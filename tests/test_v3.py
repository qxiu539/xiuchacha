"""V3 upgrade regression and feature tests (isolated, deterministic)."""

from __future__ import annotations

import hashlib
from io import BytesIO
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from backend import config, database, main, ocr, services, upload_utils

SAMPLES_DIR = Path(__file__).resolve().parent.parent / "samples"
_PART_KEYWORDS = ("加热管", "镁棒", "温控器", "电脑板", "门封", "风轮", "点火器")
_FRONTEND_JS_MODULES = (
    "state.js",
    "api.js",
    "quote-table.js",
    "voice.js",
    "elder.js",
    "poster.js",
    "assessment.js",
    "modals.js",
    "main.js",
)


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(database, "DB_PATH", tmp_path / "test_v3.db")
    monkeypatch.setattr(main, "UPLOADS_DIR", tmp_path / "uploads")
    services.rate_limiter.reset()
    with TestClient(main.app) as c:
        yield c
    services.rate_limiter.reset()


def _base_item(**overrides):
    item = dict(config.get_demo_presets()[0]["item"])
    item.update(overrides)
    return item


def _assess(client, rows, **extra):
    payload = dict(item=_base_item(), quote_items=rows, save_record=False)
    payload.update(extra)
    resp = client.post("/api/assess", json=payload)
    assert resp.status_code == 200, resp.text
    return resp.json()


def _make_jpeg_bytes(size: tuple[int, int], *, orientation: int | None = None) -> bytes:
    buf = BytesIO()
    img = Image.new("RGB", size, color=(40, 120, 200))
    if orientation is not None:
        exif = img.getexif()
        exif[274] = orientation
        img.save(buf, format="JPEG", exif=exif.tobytes())
    else:
        img.save(buf, format="JPEG")
    return buf.getvalue()


def _make_png_bytes(size: tuple[int, int], *, mode: str = "RGB") -> bytes:
    buf = BytesIO()
    color = (20, 90, 180, 128) if mode == "RGBA" else (20, 90, 180)
    Image.new(mode, size, color=color).save(buf, format="PNG")
    return buf.getvalue()


# 1. 上门费（修机可抵扣）正金额不翻负且匹配“上门费”；优惠项与负金额仍按 discount 翻负
def test_visit_fee_deductible_note_and_discounts(client):
    out = _assess(
        client,
        [
            dict(name="上门费（修机可抵扣）", amount=80),
            dict(name="优惠减免", amount=30),
            dict(name="立减券（满200可用）", amount=20),
        ],
    )
    by_name = {q["name"]: q for q in out["quote_items"]}
    visit = by_name["上门费（修机可抵扣）"]
    assert visit["amount"] == 80
    assert visit["matched"] is True
    assert visit["ref_range"]["matched_alias"] == "上门费"
    assert visit["verdict"] == "normal"

    assert by_name["优惠减免"]["amount"] == -30
    assert by_name["优惠减免"]["verdict"] == "discount"
    assert by_name["立减券（满200可用）"]["amount"] == -20
    assert by_name["立减券（满200可用）"]["verdict"] == "discount"
    assert out["decision"]["total_quote_amount"] == 30

    neg = _assess(
        client,
        [
            dict(name="清洗", amount=150),
            dict(name="上门费（修机可抵扣）", amount=-50),
        ],
    )
    neg_item = {q["name"]: q for q in neg["quote_items"]}["上门费（修机可抵扣）"]
    assert neg_item["verdict"] == "discount"
    assert neg_item["amount"] == -50
    assert neg["decision"]["total_quote_amount"] == 100


# 2. OCR _normalize_model_output 中 上门费（修机可抵扣）不被误翻负
def test_ocr_visit_fee_deductible_not_negated():
    parsed = ocr._normalize_model_output(
        {
            "category": "空调",
            "items": [
                dict(name="上门费（修机可抵扣）", amount=80, unit_price=80, confidence=0.95),
                dict(name="优惠减免", amount=20, unit_price=20, confidence=0.95),
                dict(name="立减券（满200可用）", amount=15, unit_price=15, confidence=0.95),
            ],
        },
        "",
    )
    by_name = {item.name: item for item in parsed.items}
    assert by_name["上门费（修机可抵扣）"].amount == 80
    assert by_name["上门费（修机可抵扣）"].unit_price == 80
    assert by_name["优惠减免"].amount == -20
    assert by_name["优惠减免"].unit_price is None
    assert by_name["立减券（满200可用）"].amount == -15


# 3. 异名同服务重复收费 vs 同名收费重复出现
def test_alias_duplicate_vs_same_name_duplicate(client):
    alias_dup = _assess(
        client,
        [
            dict(name="加氟", amount=220),
            dict(name="加雪种", amount=220),
        ],
    )
    alias_risks = [r for r in alias_dup["risks"] if r["label"] == "疑似换名重复收费"]
    assert alias_risks, alias_dup["risks"]
    assert alias_risks[0]["level"] == "high"
    assert not any(r["label"] == "同名收费重复出现" for r in alias_dup["risks"])

    same_dup = _assess(
        client,
        [
            dict(name="加氟", amount=220),
            dict(name="加氟", amount=220),
        ],
    )
    assert any(r["label"] == "同名收费重复出现" for r in same_dup["risks"])
    assert not any(r["label"] == "疑似换名重复收费" for r in same_dup["risks"])


# 4. 配件型号检查同时扫描 name + description，补型号编码后消除提醒
@pytest.mark.parametrize("keyword", _PART_KEYWORDS)
def test_part_model_check_name_and_description(client, keyword):
    # 配件词出现在 name 中 -> 触发提醒
    out_name = _assess(client, [dict(name=f"更换{keyword}", amount=180)])
    assert any(r["label"] == "配件型号待确认" for r in out_name["risks"])

    # 配件词仅出现在 description 中 -> 同样触发提醒
    out_desc = _assess(
        client, [dict(name="维修项目", description=f"含新{keyword}", amount=180)]
    )
    assert any(r["label"] == "配件型号待确认" for r in out_desc["risks"])

    # 补充含 ≥3 位字母数字型号编码 -> 消除提醒
    out_with_model = _assess(
        client,
        [
            dict(
                name=f"更换{keyword}",
                description="型号 ABC123",
                amount=180,
            )
        ],
    )
    assert not any(r["label"] == "配件型号待确认" for r in out_with_model["risks"])


# 5. 铜管单位为空或“次”给出明确提示且不重复笼统风控；切为“米”后准确核价
@pytest.mark.parametrize("bad_unit", ["", "次"])
def test_copper_pipe_unit_warning_without_duplicate_generic_risk(client, bad_unit):
    out = _assess(
        client,
        [dict(name="加长铜管", unit=bad_unit, quantity=3, amount=300)],
    )
    line = out["quote_items"][0]
    assert line["matched"] is False
    assert "铜管按米计费" in line["reason"] and "米" in line["reason"]

    labels = [r["label"] for r in out["risks"]]
    assert any("铜管按米计费" in label and "米" in label for label in labels)
    assert "待核实 · 没有同口径参考价" not in labels
    assert "计价单位缺失" not in labels


def test_copper_pipe_priced_correctly_when_unit_is_meter(client):
    out = _assess(
        client,
        [dict(name="加长铜管", unit="米", quantity=3, amount=300)],
    )
    line = out["quote_items"][0]
    assert line["matched"] is True
    assert line["verdict"] == "normal"
    assert line["ref_range"]["low"] == 240
    assert line["ref_range"]["high"] == 360


# 6. 城市档位系数：new_tier1 保持旧版一致，tier1=1.15×，other=0.90×
def test_city_tier_scaling_and_disclosures(client):
    row = [dict(name="加氟", amount=250)]
    default_out = _assess(client, row)
    new_t1_out = _assess(client, row, city_tier="new_tier1")
    t1_out = _assess(client, row, city_tier="tier1")
    other_out = _assess(client, row, city_tier="other")

    base_ref = default_out["quote_items"][0]["ref_range"]
    assert new_t1_out["city_tier_factor"] == 1.0
    assert new_t1_out["quote_items"][0]["ref_range"] == base_ref
    assert "按城市档位系数估算，非独立实采价" not in new_t1_out["family_summary"]

    t1_ref = t1_out["quote_items"][0]["ref_range"]
    assert t1_out["city_tier_factor"] == 1.15
    assert t1_ref["unit_low"] == round(base_ref["unit_low"] * 1.15, 2)
    assert t1_ref["unit_high"] == round(base_ref["unit_high"] * 1.15, 2)
    assert "按城市档位系数估算，非独立实采价" in t1_ref["basis"]
    assert "按城市档位系数估算，非独立实采价" in t1_out["family_summary"]

    other_ref = other_out["quote_items"][0]["ref_range"]
    assert other_out["city_tier_factor"] == 0.9
    assert other_ref["unit_low"] == round(base_ref["unit_low"] * 0.90, 2)
    assert other_ref["unit_high"] == round(base_ref["unit_high"] * 0.90, 2)
    assert "按城市档位系数估算，非独立实采价" in other_ref["basis"]
    assert "按城市档位系数估算，非独立实采价" in other_out["family_summary"]


# 7. OCR quantity=None 或缺省时保持高置信度 0.96 且 quantity=1.0
@pytest.mark.parametrize("raw_item", [
    dict(name="上门费", amount=80, quantity=None, confidence=0.96),
    dict(name="上门费", amount=80, confidence=0.96),
])
def test_ocr_missing_quantity_keeps_high_confidence(raw_item):
    parsed = ocr._normalize_model_output({"category": "空调", "items": [raw_item]}, "")
    item = parsed.items[0]
    assert item.quantity == 1.0
    assert item.confidence == 0.96
    assert parsed.needs_manual_entry is False


# 8. OCR 非法负数、零或乱码数量降置信度至 0.5 并触发 needs_manual_entry=True
@pytest.mark.parametrize("bad_qty", [-2, 0, "若干"])
def test_ocr_invalid_quantity_lowers_confidence(bad_qty):
    parsed = ocr._normalize_model_output(
        {
            "category": "空调",
            "items": [dict(name="加氟", quantity=bad_qty, amount=260, confidence=0.96)],
        },
        "",
    )
    item = parsed.items[0]
    assert item.quantity == 1.0
    assert item.confidence == 0.5
    assert parsed.needs_manual_entry is True


# 9. 上传带 EXIF Orientation=6 的 JPEG，落盘图片宽高自动互换纠偏
def test_upload_exif_orientation_6_transposed(client, tmp_path):
    raw_jpeg = _make_jpeg_bytes((120, 60), orientation=6)
    resp = client.post(
        "/api/quote/parse",
        files={"file": ("rotated.jpg", raw_jpeg, "image/jpeg")},
        data={"demo_mode": True},
    )
    assert resp.status_code == 200, resp.text
    saved_rel = resp.json()["raw_image_path"]
    assert saved_rel.startswith("/uploads/")
    saved_file = tmp_path / "uploads" / Path(saved_rel).name
    assert saved_file.exists()
    with Image.open(saved_file) as img:
        assert img.size == (60, 120)
        assert img.getexif().get(274) in (None, 1)


# 10. prepare_image_for_ocr 大图缩放压缩（RGB->JPEG，RGBA->PNG）与小图原样返回
def test_prepare_image_for_ocr_resizing_and_passthrough():
    big_rgb = _make_jpeg_bytes((2400, 1200))
    out_rgb, mime_rgb = upload_utils.prepare_image_for_ocr(big_rgb, "image/png")
    assert mime_rgb == "image/jpeg"
    with Image.open(BytesIO(out_rgb)) as img:
        assert img.format == "JPEG"
        assert img.size == (1600, 800)

    big_rgba = _make_png_bytes((2000, 1000), mode="RGBA")
    out_rgba, mime_rgba = upload_utils.prepare_image_for_ocr(big_rgba, "image/png")
    assert mime_rgba == "image/png"
    with Image.open(BytesIO(out_rgba)) as img:
        assert img.format == "PNG"
        assert img.size == (1600, 800)

    small_png = _make_png_bytes((800, 600), mode="RGB")
    out_small, mime_small = upload_utils.prepare_image_for_ocr(small_png, "image/png")
    assert out_small == small_png
    assert mime_small == "image/png"


# 11. GET /api/ai/status 脱敏校验：无 Key、OpenAI 自定义 BASE_URL、Gemini
def test_ai_status_sanitized(client, monkeypatch):
    for var in (
        "OPENAI_API_KEY",
        "OPENAI_BASE_URL",
        "OPENAI_MODEL",
        "OPENAI_VISION_MODEL",
        "OPENAI_CHAT_MODEL",
        "GEMINI_API_KEY",
        "GEMINI_MODEL",
        "GEMINI_VISION_MODEL",
        "GEMINI_CHAT_MODEL",
    ):
        monkeypatch.delenv(var, raising=False)

    # 无 Key
    r0 = client.get("/api/ai/status")
    assert r0.status_code == 200
    d0 = r0.json()
    assert d0["configured"] is False
    assert d0["provider"] is None

    # OpenAI 自定义 OPENAI_BASE_URL（含测试密钥字符串）
    secret_openai = "sk-test-secret-openai-value-98765"
    custom_url = "https://proxy.example.internal/v1?token=secret-param-xyz"
    monkeypatch.setenv("OPENAI_API_KEY", secret_openai)
    monkeypatch.setenv("OPENAI_BASE_URL", custom_url)
    r1 = client.get("/api/ai/status")
    assert r1.status_code == 200
    assert secret_openai not in r1.text
    assert "secret-param-xyz" not in r1.text
    assert custom_url not in r1.text
    d1 = r1.json()
    assert d1["configured"] is True
    assert d1["provider"] == "openai"
    assert d1["custom_base_url"] is True
    assert d1["base_url_host"] == "proxy.example.internal"

    # Gemini
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    monkeypatch.delenv("OPENAI_BASE_URL", raising=False)
    secret_gemini = "AIzaSyTestSecretGeminiValue54321"
    monkeypatch.setenv("GEMINI_API_KEY", secret_gemini)
    r2 = client.get("/api/ai/status")
    assert r2.status_code == 200
    assert secret_gemini not in r2.text
    d2 = r2.json()
    assert d2["configured"] is True
    assert d2["provider"] == "gemini"
    assert d2["custom_base_url"] is False


# 12. POST /api/feedback + GET /api/feedback 筛选与统计闭环
def test_feedback_post_and_get_stats_loop(client):
    entries = [
        dict(
            category="空调",
            city="杭州",
            project="加氟",
            quoted=400,
            actual=260,
            result="已砍价",
            warranty="半年",
        ),
        dict(
            category="空调",
            city="杭州",
            project="挂机加氟",
            quoted=500,
            actual=300,
            result="已砍价",
            warranty="一年",
        ),
        dict(
            category="空调",
            city="杭州",
            project="加氟",
            quoted=600,
            actual=400,
            result="正常付费",
            warranty="半年",
        ),
        dict(
            category="洗衣机",
            city="上海",
            project="换排水阀",
            quoted=300,
            actual=180,
            result="已修",
            warranty="3个月",
        ),
    ]
    for entry in entries:
        res = client.post("/api/feedback", json=entry)
        assert res.status_code == 200 and res.json() == {"saved": True}

    filtered = client.get(
        "/api/feedback", params={"category": "空调", "project": "加氟", "city": "杭州"}
    )
    assert filtered.status_code == 200
    body = filtered.json()
    assert body["notice"] == "用户自报样本，不覆盖基准参考价"
    assert body["stats"] == {
        "count": 3,
        "avg_actual": 320.0,
        "median_actual": 300.0,
        "min_actual": 260.0,
        "max_actual": 400.0,
        "avg_quoted": 500.0,
    }
    assert len(body["items"]) == 3


# 13. /api/chat 在线校验放行准确引用 lines 与 context 中已核验数字的回答
def test_chat_online_allows_verified_numbers(client, monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "sk-mock")

    async def fake_complete(_prompt):
        return (
            "师傅，这笔报价 500 元高于参考区间 200-400元，"
            "目前维修费已占残值 42%，能再拆解一下明细吗？"
        )

    monkeypatch.setattr(services, "complete", fake_complete)
    payload = dict(
        text="加氟怎么谈价",
        tone="专业核实",
        category="空调",
        lines=[dict(name="加氟", amount=500, ref_range=dict(low=200, high=400))],
        context="当前报价占估算残值 42%",
        online=True,
    )
    resp = client.post("/api/chat", json=payload)
    assert resp.status_code == 200
    body = resp.json()
    assert body["mode"] == "AI 生成"
    assert "500" in body["reply"] and "200-400" in body["reply"] and "42%" in body["reply"]


# 14. /api/chat 在线校验拦截新编造金额（含仅来自 x.text 的数字）与禁用词
@pytest.mark.parametrize(
    "reply_text",
    [
        "师傅，这个最多只能收 999 元。",
        "师傅，您说的 888 元明显太贵了。",
        "这家店明显涉嫌诈骗，别付钱。",
        "我可以确诊是主板坏了。",
        "你这台机器已经彻底报废。",
    ],
)
def test_chat_online_blocks_unverified_numbers_and_forbidden_words(
    client, monkeypatch, reply_text
):
    monkeypatch.setenv("OPENAI_API_KEY", "sk-mock")

    async def fake_complete(_prompt):
        return reply_text

    monkeypatch.setattr(services, "complete", fake_complete)
    payload = dict(
        text="师傅说要收888元怎么办",
        tone="礼貌询问",
        category="空调",
        lines=[dict(name="加氟", amount=300, ref_range=dict(low=200, high=400))],
        context="已核验金额 300 元",
        online=True,
    )
    resp = client.post("/api/chat", json=payload)
    assert resp.status_code == 200
    body = resp.json()
    assert body["mode"] != "AI 生成"
    assert "离线" in body["mode"]


# 15. /api/chat 离线应答覆盖 6 类高频说辞，三种语气互不相同
@pytest.mark.parametrize(
    "phrase,must_contain",
    [
        ("不加氟不制冷", "制冷剂"),
        ("原厂件就是这个价", None),
        ("拆开不修要收拆机费", None),
        ("不换压缩机修不好", None),
        ("高空费必须按层另加", None),
        ("保修口头承诺不写收据", None),
    ],
)
def test_chat_offline_covers_six_objections_and_distinct_tones(
    client, phrase, must_contain
):
    tones = ("礼貌询问", "专业核实", "坚定议价")
    replies = []
    for tone in tones:
        resp = client.post(
            "/api/chat",
            json=dict(text=phrase, tone=tone, category="空调", lines=[], online=False),
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["mode"] == "离线话术"
        reply = body["reply"]
        if must_contain:
            assert must_contain in reply
        replies.append(reply)
    assert len(set(replies)) == 3


# 16. 滑动窗口限流器：RATE_LIMIT_ENABLED=true 上限为 2，第 3 次返回 429 + Retry-After
def test_rate_limiter_chat_and_ocr(client, monkeypatch):
    monkeypatch.setenv("RATE_LIMIT_ENABLED", "true")
    monkeypatch.setenv("RATE_LIMIT_CHAT_PER_MIN", "2")
    monkeypatch.setenv("RATE_LIMIT_OCR_PER_MIN", "2")
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    services.rate_limiter.reset()
    try:
        headers = {"X-Client-Token": "rate-limit-user-1"}
        chat_payload = dict(
            text="加氟怎么问", tone="礼貌询问", category="空调", lines=[], online=True
        )
        assert client.post("/api/chat", json=chat_payload, headers=headers).status_code == 200
        assert client.post("/api/chat", json=chat_payload, headers=headers).status_code == 200
        blocked_chat = client.post("/api/chat", json=chat_payload, headers=headers)
        assert blocked_chat.status_code == 429
        assert int(blocked_chat.headers["Retry-After"]) >= 1

        png_bytes = _make_png_bytes((60, 60))
        for _ in range(2):
            ok_ocr = client.post(
                "/api/quote/parse",
                files={"file": ("q.png", png_bytes, "image/png")},
                data={"demo_mode": False},
                headers=headers,
            )
            assert ok_ocr.status_code == 200
        blocked_ocr = client.post(
            "/api/quote/parse",
            files={"file": ("q.png", png_bytes, "image/png")},
            data={"demo_mode": False},
            headers=headers,
        )
        assert blocked_ocr.status_code == 429
        assert int(blocked_ocr.headers["Retry-After"]) >= 1
    finally:
        services.rate_limiter.reset()


# 17. X-Client-Token 多用户隔离、无头单机全量可见、非法 token 返回 400
def test_client_token_isolation_and_validation(client):
    token_a = {"X-Client-Token": "client-alpha-0001"}
    token_b = {"X-Client-Token": "client-bravo-0002"}

    saved = client.post(
        "/api/assess",
        json=dict(
            item=_base_item(),
            quote_items=[dict(name="加氟", amount=280)],
            save_record=True,
        ),
        headers=token_a,
    )
    assert saved.status_code == 200
    rid = saved.json()["record_id"]
    assert rid is not None

    # A 可见
    assert any(r["id"] == rid for r in client.get("/api/records", headers=token_a).json())
    assert client.get(f"/api/records/{rid}", headers=token_a).status_code == 200

    # B 在列表/详情/原地更新/删除均隔离
    assert client.get("/api/records", headers=token_b).json() == []
    assert client.get(f"/api/records/{rid}", headers=token_b).status_code == 404
    upd_b = client.post(
        "/api/assess",
        json=dict(
            item=_base_item(),
            quote_items=[dict(name="加氟", amount=200)],
            save_record=True,
            record_id=rid,
        ),
        headers=token_b,
    )
    assert upd_b.status_code == 404
    assert client.delete(f"/api/records/{rid}", headers=token_b).status_code == 404

    # 不传头保持单机全量可见
    assert any(r["id"] == rid for r in client.get("/api/records").json())

    # 非法 token 返回 400
    for bad in ("ab", "bad token!", "../secret"):
        assert (
            client.get("/api/records", headers={"X-Client-Token": bad}).status_code
            == 400
        )


# 18. 数据库从 v1 无损幂等迁移至 user_version == 2，并持久化新字段
def test_db_v1_to_v2_migration_idempotent_and_persists_new_fields(tmp_path):
    db_path = tmp_path / "legacy_v1.db"
    conn = database.get_connection(db_path)
    try:
        conn.executescript(
            """
            CREATE TABLE items (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                category TEXT NOT NULL,
                purchase_date TEXT NOT NULL,
                purchase_price REAL NOT NULL,
                expected_life_years REAL NOT NULL,
                repair_count INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            );
            CREATE TABLE quotes (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                raw_image_path TEXT NOT NULL DEFAULT '',
                total_amount REAL NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE TABLE quote_line_items (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                quote_id INTEGER NOT NULL,
                name TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                quantity REAL NOT NULL DEFAULT 1,
                unit_price REAL NOT NULL DEFAULT 0,
                amount REAL NOT NULL DEFAULT 0,
                confidence REAL NOT NULL DEFAULT 1.0,
                FOREIGN KEY (quote_id) REFERENCES quotes(id) ON DELETE CASCADE
            );
            CREATE TABLE reference_prices (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                category TEXT NOT NULL,
                item_alias TEXT NOT NULL,
                low REAL NOT NULL,
                high REAL NOT NULL,
                basis TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE TABLE assessments (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                item_id INTEGER NOT NULL,
                quote_id INTEGER NOT NULL,
                suggestion TEXT NOT NULL,
                repair_to_residual_ratio REAL NOT NULL,
                rule_id TEXT NOT NULL,
                reason TEXT NOT NULL,
                estimated_overpay REAL NOT NULL DEFAULT 0,
                age_years REAL NOT NULL DEFAULT 0,
                residual_value REAL NOT NULL DEFAULT 0,
                remaining_years REAL NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                assessment_snapshot_json TEXT,
                FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE CASCADE,
                FOREIGN KEY (quote_id) REFERENCES quotes(id) ON DELETE CASCADE
            );
            INSERT INTO items (name, category, purchase_date, purchase_price, expected_life_years, repair_count, created_at)
                VALUES ('客厅旧空调', '空调', '2022-05-01', 3000, 10, 0, '2025-05-01 10:00:00');
            INSERT INTO quotes (raw_image_path, total_amount, created_at)
                VALUES ('', 260, '2025-05-01 10:00:00');
            INSERT INTO quote_line_items (quote_id, name, description, quantity, unit_price, amount, confidence)
                VALUES (1, '加氟', '', 1, 260, 260, 0.95);
            INSERT INTO assessments (item_id, quote_id, suggestion, repair_to_residual_ratio, rule_id, reason, created_at)
                VALUES (1, 1, 'repair', 0.12, 'R3', '旧记录', '2025-05-01 10:00:00');
            PRAGMA user_version = 1;
            """
        )
        conn.commit()
    finally:
        conn.close()

    # 连续两次 init_db 必须幂等
    database.init_db(db_path)
    database.init_db(db_path)

    conn = database.get_connection(db_path)
    try:
        version = conn.execute("PRAGMA user_version").fetchone()[0]
        assert version == 2

        item_cols = {r["name"] for r in conn.execute("PRAGMA table_info(items)")}
        li_cols = {r["name"] for r in conn.execute("PRAGMA table_info(quote_line_items)")}
        a_cols = {r["name"] for r in conn.execute("PRAGMA table_info(assessments)")}
        a_idx = {r["name"] for r in conn.execute("PRAGMA index_list(assessments)")}

        assert {"brand_model", "warranty"}.issubset(item_cols)
        assert {"unit", "confirmed"}.issubset(li_cols)
        assert "client_token" in a_cols
        assert "idx_assessments_client_token" in a_idx
    finally:
        conn.close()

    legacy = database.get_record_raw(1, db_path=db_path)
    assert legacy is not None
    assert legacy["item"]["name"] == "客厅旧空调"
    assert legacy["item"]["brand_model"] == ""
    assert legacy["item"]["warranty"] == ""
    assert legacy["quote_items"][0]["unit"] == ""
    assert legacy["quote_items"][0]["confirmed"] is False

    new_id, _ = database.save_assessment_record(
        item_data=dict(
            name="卧室新空调",
            category="空调",
            purchase_date="2024-06-01",
            purchase_price=3200,
            expected_life_years=10,
            repair_count=1,
            brand_model="KFR-35GW",
            warranty="整机六年",
        ),
        raw_image_path="",
        total_amount=300,
        quote_items=[
            dict(
                name="加长铜管",
                description="原装保温",
                quantity=3,
                unit="米",
                unit_price=100,
                amount=300,
                confidence=0.92,
                confirmed=True,
            )
        ],
        decision=dict(
            suggestion="repair",
            repair_to_residual_ratio=0.1,
            rule_id="R3",
            reason="维修划算",
            estimated_overpay=0,
        ),
        depreciation=dict(age_years=1.5, residual_value=2720, remaining_years=8.5),
        client_token="v2-user-token",
        db_path=db_path,
    )
    loaded = database.get_record_raw(new_id, client_token="v2-user-token", db_path=db_path)
    assert loaded is not None
    assert loaded["item"]["brand_model"] == "KFR-35GW"
    assert loaded["item"]["warranty"] == "整机六年"
    assert loaded["quote_items"][0]["unit"] == "米"
    assert loaded["quote_items"][0]["confirmed"] is True
    assert loaded["client_token"] == "v2-user-token"


# 19. 前端静态资源校验：9 个 ES 模块均 200，旧 app.js 404，入口页含 module 引用
def test_frontend_es_modules_and_routes(client):
    for mod in _FRONTEND_JS_MODULES:
        res = client.get(f"/static/js/{mod}")
        assert res.status_code == 200, f"/static/js/{mod} returned {res.status_code}"

    assert client.get("/static/app.js").status_code == 404

    for route in ("/", "/standard", "/senior"):
        res = client.get(route)
        assert res.status_code == 200
        assert 'type="module"' in res.text
        assert "/static/js/main.js" in res.text


# 20. 同设备双报价单对比（demo=True, save_record=False）返回独立结果且不污染历史记录
def test_dual_quote_comparison_isolated_from_records(client):
    item = _base_item()
    quote_a = _assess(
        client,
        [dict(name="加氟", amount=280), dict(name="上门费", amount=50)],
        item=item,
        demo=True,
        save_record=False,
    )
    quote_b = _assess(
        client,
        [dict(name="加氟", amount=520), dict(name="上门费", amount=150)],
        item=item,
        demo=True,
        save_record=False,
    )
    assert quote_a["record_id"] is None and quote_b["record_id"] is None
    assert quote_a["decision"]["total_quote_amount"] == 330
    assert quote_b["decision"]["total_quote_amount"] == 670
    assert quote_b["decision"]["estimated_overpay"] > quote_a["decision"]["estimated_overpay"]
    assert client.get("/api/records").json() == []


# 21. （加分校验）samples/*.png 经 normalize_exif_orientation 后 SHA-256 保持 100% 不变
def test_sample_pngs_sha256_unchanged_after_exif_normalization():
    sample_files = sorted(SAMPLES_DIR.glob("*.png"))
    assert sample_files, "Expected sample PNG files under samples/"
    for path in sample_files:
        raw = path.read_bytes()
        normalized = upload_utils.normalize_exif_orientation(raw, "PNG")
        assert (
            hashlib.sha256(normalized).hexdigest()
            == hashlib.sha256(raw).hexdigest()
        ), f"SHA-256 changed for {path.name}"
