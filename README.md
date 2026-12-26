# 修查查 · XiuChaCha（V3.0）

**修前查一查，少花冤枉钱。** 一张维修单可以用两种方式读：标准模式逐项对价格、试算修换成本与双单横向对比；长辈模式先看总价与下一步，再听问题、给师傅看大字或生成家庭核价长图。

## 现在开始

- **Windows**：双击同目录「启动项目.cmd」（退出请双击「停止项目.cmd」）。
- **macOS / Linux**：运行 `./run.sh` 或 `.venv/bin/python -m uvicorn backend.main:app --host 127.0.0.1 --port 8000`。
- **Docker Compose**：

```bash
docker compose up -d --build
```

启动后打开 [标准模式](http://127.0.0.1:8000/standard) 或 [长辈大字版](http://127.0.0.1:8000/senior)（根地址 `/` 记住上一次选择）。

现场演示请直接点首页右侧「王阿姨的空调维修单」→「帮我砍价 / 问师傅」→「试一句」，再进入「算算修还是换」拖动维修价（1200 → 700 → 400），切到顶栏「长辈大字版」体验一屏大字结论、体面回绝话术、「放大问题给师傅看」与「发核价大图给孩子看」。

首页右侧同时提供「租房青年 · 空调维修单」「相隔千里 · 帮爸妈看冰箱」「洗衣机建议修」「字迹模糊手写单」共 5 个一键体验场景。只有明确点击案例或上传与内置样例完全一致的图片才会使用预置结果，其他真实报价单可切换 AI 识别、口头报价或手动录入。模拟单默认不写入历史记录。

## 新电脑安装

需要 Python 3.10 以上，建议 3.12 / 3.13。解压源码后，在项目目录运行：

```powershell
py -3.13 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m pytest -q
.\启动项目.cmd
```

也可运行 `python -m uvicorn backend.main:app --host 127.0.0.1 --port 8000`，用 Ctrl+C 停止。默认仅允许本机 `localhost / 127.0.0.1` 访问；如需局域网手机真机扫码演示，可在 `.env` 中配置 `ALLOW_LAN_ACCESS=true`（或指定 `ALLOWED_HOSTS`）并以 `--host 0.0.0.0` 启动。

## Docker 部署

仓库已提供 `Dockerfile`（基于 `python:3.12-slim`，内置 `/api/health` 健康检查）、`.dockerignore` 与 `docker-compose.yml`：

1. 可选：复制 `.env.example` 为 `.env`，按需修改 `PORT`、`DEMO_MODE`、`ALLOWED_HOSTS`、`OCR_MAX_EDGE`、`RATE_LIMIT_*` 或填写 AI 密钥。
2. 执行 `docker compose up -d --build` 启动单容器服务 `xiuchacha`。
3. 持久化目录挂载：`./data:/app/data`（SQLite 数据库，通过 `REPAIR_DB_PATH=/app/data/repair_advisor.db` 指定）与 `./uploads:/app/backend/uploads`（上传原图）。
4. 停止服务：`docker compose down`。

## V3.0 核心升级

- **后端核价、风控与服务加固**：
  - 优惠括号防误判、`price_id` 换名重复收费检出、铜管单位专属提示、扩充配件型号检查。
  - 可选城市档位系数：`tier1`（一线城市 1.15×）/ `new_tier1`（新一线/省会 1.0× 基准）/ `other`（其他地区 0.90×），界面与备注中均明示为「按城市档位系数估算，非独立实采价」。
  - OCR 识别 `quantity=None` 时不误降置信度；在线送检前自动执行 EXIF 方向纠偏与最长边缩放（默认 `OCR_MAX_EDGE=1600`）。
  - 新增 `GET /api/ai/status` 脱敏配置探测（支持 `?probe=true` 轻量连通性检查）；新增 `GET /api/feedback` 统计查询闭环；SQLite 升级至 v2 迁移（补齐 `brand_model`、`warranty` 等字段）。
  - `/api/chat` 启用已核验数字白名单校验与 6 类高频说辞离线库，在线改写不会篡改金额与结论。
  - 内存滑动窗口限流（`RATE_LIMIT_ENABLED`、`RATE_LIMIT_OCR_PER_MIN`、`RATE_LIMIT_CHAT_PER_MIN`）与 `X-Client-Token` 匿名会话隔离。
- **前端零构建原生 ES Modules（9 模块）**：
  - 由 `frontend/js/` 下 `state.js`、`api.js`、`quote-table.js`、`voice.js`、`elder.js`、`poster.js`、`assessment.js`、`modals.js`、`main.js` 组成，已移除旧单文件 `frontend/app.js`。
  - 长辈版 R3 超标文案修正、空行防错位、草稿验收清单不丢、修换试算器实时同步。
  - 核价长图排版防重叠，补充风险提示、待核实项与城市档位标注。
  - 按品类联想与快捷芯片、口头报价混合数词与优惠解析、同设备双报价单横向对比、实测反馈查询展示。
- **测试与验证**：**85/85 pytest 全部通过**（原 44 项回归 + 新增 `tests/test_v3.py` 41 项）；桌面（`1280×900`）、窄屏（`768×800`）与手机长辈版（`390×844`）真实浏览器端到端巡检全部通过（控制台 0 error、网络请求全 200、0 横向溢出）。

## 可选的真实识图和议价

1. 停止服务。已有 `.env` 请保留。首次安装若没有 `.env`，复制 `.env.example` 为 `.env`。
2. 在本机编辑 `.env`，填写 `OPENAI_API_KEY` 或 `GEMINI_API_KEY`，去掉所用行前的 `#`。两者都有时优先使用 OpenAI。按服务商提供的可用型号填写 `OPENAI_VISION_MODEL` 与 `OPENAI_CHAT_MODEL`，或 `GEMINI_VISION_MODEL` 与 `GEMINI_CHAT_MODEL`。兼容服务可以填写 `OPENAI_BASE_URL`，接口须支持图像输入和 JSON 输出。
3. 重启，在顶栏关闭「演示模式」切换至「AI 识别」。若要默认开启，可设 `DEMO_MODE=false`。密钥只保存在后端；可通过 `GET /api/ai/status` 查看脱敏状态（`?probe=true` 主动探测连通性）。
4. 使用脱敏图片确认识别，并核对原件。在线识图发送缩放纠偏后的图片，在线议价发送报价上下文和最近的对话，可能计费。使用真实单据才走在线议价，模拟单始终离线。网络或模型异常时可继续手填或使用模板。
5. 语音朗读取决于设备语音包。口述依赖浏览器授权和语音服务，可能联网。口述时每个项目说一次金额，多个项目间停顿，务必核对转写结果。

## 数据与限制

- 45 条参考价整理自公开平台标准价目，含五类家电，均按演示参考展示；城市档位系数（1.15× / 1.0× / 0.90×）仅作估算参考，非独立实采价。差额为折前分项超出参考上限的正差之和，不能视为实际节省金额。
- 残值按直线折旧估算，30% 和 60% 为产品启发式阈值。修后寿命是情景假设。故障、收费性质及租赁责任请核对检测结果、服务约定、合同和当地规定。
- SQLite 默认位于 `backend/repair_advisor.db`（Docker 下为 `/app/data/repair_advisor.db`，可通过 `REPAIR_DB_PATH` 覆盖）。正式报告须主动点「保存记录」。旧记录按原日期重建分项，不可复原的低置信度零金额显示待核对。重新评估后另存。
- 原图存在 `backend/uploads`。删除历史时清理无其他引用的对应原图。未关联记录的临时原图在超过 24 小时后的下一次启动时清理。
- **客观限制**：尚未进行公网环境实测；无账号密码认证体系（仅提供 `X-Client-Token` 匿名会话隔离与内存滑动窗口限流），不宜直接对公网裸露开放；在线多模态 API 需自备密钥实测；参考价与城市档位均为演示参考，不构成官方或市场实采报价。
- 用户反馈单独写入 `feedback`。预算、收入不入库，未保存表单在当前标签页会话中暂存。模式偏好和已保存记录的验收勾选保留在浏览器本机。
- 不要分发 `.env`、数据库、上传目录或本机虚拟环境。架构与验证说明见 [spec.md](spec.md)。
