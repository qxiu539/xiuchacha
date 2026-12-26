/**
 * 修查查 V3 · 场景/上传/评估主流程、页面路由、风险与验收清单模块
 */
import {
  state,
  hooks,
  CITY_TIERS,
  $,
  formatMoney,
  escapeHtml,
  showToast,
  yearsAgoISO,
  estimateAgeYearsFromDate,
  copyWithFeedback,
  isDiscountName,
} from "./state.js";
import { parseQuoteForm, postAssess, fetchRecordDetail } from "./api.js";
import { applyElderMode, renderElderHero, stopSpeaking } from "./elder.js";
import {
  renderQuoteTable,
  refreshQuoteTableVerdicts,
  syncItemNameDatalist,
  renderQuickItemChips,
} from "./quote-table.js";
import {
  updateSpokenSourceBanner,
  stopVoiceRecording,
  clearSpokenInferred,
} from "./voice.js";

function resetTransientEvalState({ resetSpokenInferred = false } = {}) {
  state.sim = null;
  state.draftChecks = [];
  state.lastEvalRowIndexMap = [];
  if (resetSpokenInferred) {
    state.spokenInferred = { age: false, price: false };
    clearSpokenInferred();
  }
}

export function syncUrlState(hashOverride = null) {
  const basePath = state.elderMode ? "/senior" : "/";
  const hash = hashOverride !== null ? hashOverride : window.location.hash || "";
  const nextUrl = `${basePath}${hash}`;
  if (`${window.location.pathname}${window.location.hash}` !== nextUrl) {
    history.replaceState(null, "", nextUrl);
  }
}

export function switchPage(page, hashOverride = null) {
  stopSpeaking();
  stopVoiceRecording();
  if (page === "result") {
    $("upload-page").classList.add("hidden");
    $("result-page").classList.remove("hidden");
    $("mobile-sticky-bar").classList.remove("hidden");
    if (hashOverride) syncUrlState(hashOverride);
    window.scrollTo({ top: 0 });
  } else {
    $("result-page").classList.add("hidden");
    $("mobile-sticky-bar").classList.add("hidden");
    $("upload-page").classList.remove("hidden");
    syncUrlState("#upload");
    if (typeof hooks.loadRecords === "function") {
      hooks.loadRecords();
    }
    window.scrollTo({ top: 0 });
  }
}

export function updateDemoModeUI() {
  $("demo-mode-toggle").checked = state.demoMode;
  $("demo-mode-label").textContent = state.demoMode ? "演示模式" : "AI 识别";
  $("dropzone-hint").textContent = state.demoMode
    ? "支持 JPG / PNG / WebP（最大 10MB）· 离线演示仅匹配内置样图，其他图片将转为手填"
    : state.aiConfigured
    ? "支持 JPG / PNG / WebP · AI 识别已就绪（请先遮挡隐私信息），异常时自动转手填"
    : "支持 JPG / PNG / WebP · 尚未在 .env 配置模型密钥，上传后将自动降级为手填";
  const chatHint = $("chat-mode-hint");
  if (chatHint) {
    const canOnline = !state.demoMode && state.aiConfigured && !state.isDemoCase;
    chatHint.textContent = canOnline
      ? "已启用在线 AI 语气改写（发送报价摘要与对话，禁止编造金额）；异常自动回退离线模板"
      : "离线规则模板 · 结合本单参考区间与风险提示生成，断网可用";
  }
}

export function updateActivePresetButtons() {
  document.querySelectorAll("[data-quick-preset]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.quickPreset === state.activePresetId);
  });
}

export function updateRentContextBanner() {
  const banner = $("rent-context-banner");
  const textEl = $("rent-context-text");
  if (!banner || !textEl) return;
  if (state.activeScenario === "rent" && state.assessment) {
    const total = state.assessment.decision.total_quote_amount;
    const income = Number(state.rent.income) || 4000;
    const pctText =
      total != null && income > 0
        ? `，占月收入 ${((total / income) * 100).toFixed(1)}%`
        : "";
    textEl.textContent = `当前租房场景报价 ${formatMoney(total)}${pctText}（按月收入 ${formatMoney(income)} 测算）。正常使用损耗建议先联系房东确认承担方，再决定是否施工。`;
    banner.classList.remove("hidden");
  } else {
    banner.classList.add("hidden");
  }
}

export function updateCityTierUI() {
  const tier = state.cityTier && CITY_TIERS[state.cityTier] ? state.cityTier : "new_tier1";
  document.querySelectorAll("[data-city-tier]").forEach((btn) => {
    const isActive = btn.dataset.cityTier === tier;
    btn.classList.toggle("active", isActive);
    btn.setAttribute("aria-pressed", String(isActive));
  });
  const noteEl = $("city-tier-note-text");
  if (!noteEl) return;
  const info = CITY_TIERS[tier];
  if (tier !== "new_tier1" && info) {
    noteEl.textContent = `当前参考区间已按${info.label}系数估算，非独立实采价`;
    noteEl.classList.remove("hidden");
  } else {
    noteEl.textContent = "";
    noteEl.classList.add("hidden");
  }
}

// ==================== 预设与场景 ====================

export function getStoryCards() {
  const acPreset = state.presets.find((p) => p.preset_id === "ac_replace");
  return [
    {
      id: "ac_replace",
      title: "王阿姨的空调维修单",
      badge: "建议换新",
      badgeTone: "replace",
      thumb: acPreset ? acPreset.sample_image_url : "/samples/sample_ac_replace.png",
      summary: "报价 ¥1,200｜残值 ¥1,400（占比 86%）｜超参考上限 ¥500",
    },
    {
      id: "rent_student",
      title: "租房青年 · 空调维修单",
      badge: "先砍价 · 租房",
      badgeTone: "negotiate",
      thumb: "/samples/student.png",
      summary: "报价 ¥800｜上门+检测重叠｜加氟超上限 ¥250",
    },
    {
      id: "family_fridge",
      title: "相隔千里 · 帮爸妈看冰箱",
      badge: "帮爸妈核查",
      badgeTone: "normal",
      thumb: "/samples/family.png",
      summary: "7 年双门冰箱｜换压缩机+上门 ¥980｜支持生成核价长图",
    },
  ];
}

export function renderPresetDeck() {
  const list = $("preset-list");
  if (!list) return;
  list.innerHTML = "";
  getStoryCards().forEach((card) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "preset-btn";
    const statsHtml = String(card.summary || "")
      .split("｜")
      .map((part) => `<span class="preset-stat">${escapeHtml(part.trim())}</span>`)
      .join("");
    btn.innerHTML = `
      <img class="preset-thumb" src="${escapeHtml(card.thumb)}" alt="${escapeHtml(card.title)}报价单缩略图" width="56" height="70" />
      <span class="preset-body">
        <span class="preset-row-top">
          <span class="preset-name">${escapeHtml(card.title)}</span>
          <span class="tag tag-${escapeHtml(card.badgeTone)}">${escapeHtml(card.badge)}</span>
        </span>
        <span class="preset-figures">${statsHtml}</span>
      </span>
      <span class="preset-arrow" aria-hidden="true">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <polyline points="9 18 15 12 9 6"/>
        </svg>
      </span>
    `;
    btn.addEventListener("click", () => runScenario(card.id));
    list.appendChild(btn);
  });
}

export async function runScenario(scenarioId) {
  state.chatHistory = [];
  resetTransientEvalState({ resetSpokenInferred: true });
  state.activePresetId = scenarioId;
  state.isDemoCase = true;
  state.currentRecordId = null;
  updateActivePresetButtons();
  updateDemoModeUI();

  if (scenarioId === "rent_student") {
    state.activeScenario = "rent";
    state.rent = {
      ...state.rent,
      tenancy: "租住",
      ownership: "房东",
      damage: "正常使用",
      contract: "未约定",
      income: "4000",
      budget: "300",
    };
    applyParsedQuote(
      {
        raw_image_path: "/samples/student.png",
        total_amount: 800,
        warning: null,
        needs_manual_entry: false,
        items: [
          {
            name: "加氟",
            description: "制冷剂补充",
            quantity: 1,
            unit: "次",
            unit_price: 650,
            amount: 650,
            confidence: 0.96,
            confirmed: true,
          },
          {
            name: "上门费",
            description: "师傅上门费",
            quantity: 1,
            unit: "次",
            unit_price: 100,
            amount: 100,
            confidence: 0.98,
            confirmed: true,
          },
          {
            name: "检测费",
            description: "故障排查费",
            quantity: 1,
            unit: "次",
            unit_price: 50,
            amount: 50,
            confidence: 0.95,
            confirmed: true,
          },
        ],
      },
      {
        name: "小张的出租屋空调",
        category: "空调",
        purchase_date: yearsAgoISO(4),
        purchase_price: 3000,
        expected_life_years: 10,
        repair_count: 0,
        brand_model: "",
        warranty: "",
      },
      { hash: "#preset/rent_student", isDemo: true }
    );
    return;
  }

  if (scenarioId === "family_fridge") {
    state.activeScenario = "family";
    applyParsedQuote(
      {
        raw_image_path: "/samples/family.png",
        total_amount: 980,
        warning: null,
        needs_manual_entry: false,
        items: [
          {
            name: "换压缩机",
            description: "更换冰箱压缩机",
            quantity: 1,
            unit: "次",
            unit_price: 880,
            amount: 880,
            confidence: 0.96,
            confirmed: true,
          },
          {
            name: "上门费",
            description: "上门检测维修",
            quantity: 1,
            unit: "次",
            unit_price: 100,
            amount: 100,
            confidence: 0.98,
            confirmed: true,
          },
        ],
      },
      {
        name: "爸妈的双门冰箱",
        category: "冰箱",
        purchase_date: yearsAgoISO(7),
        purchase_price: 3600,
        expected_life_years: 12,
        repair_count: 0,
        brand_model: "",
        warranty: "",
      },
      { hash: "#preset/family_fridge", isDemo: true }
    );
    return;
  }

  state.activeScenario = "";
  const preset = state.presets.find((p) => p.preset_id === scenarioId);
  if (!preset) return;

  const formData = new FormData();
  formData.append("demo_mode", "true");
  formData.append("preset_id", scenarioId);

  try {
    const { ok, data: parsed } = await parseQuoteForm(formData);
    if (!ok || !parsed) {
      showToast("样例加载失败，请重试");
      return;
    }
    applyParsedQuote(parsed, preset.item, {
      hash: `#preset/${scenarioId}`,
      isDemo: true,
    });
  } catch {
    showToast("样例加载失败，请重试");
  }
}

export async function uploadQuoteFile(file) {
  if (!file) return;
  if (file.size > 10 * 1024 * 1024) {
    showToast("图片超过 10 MB 上限，请压缩后再上传");
    return;
  }
  const status = $("upload-status");
  status.textContent = state.demoMode
    ? `正在校验并识别「${file.name}」…`
    : `正在通过多模态模型提取「${file.name}」…`;
  status.classList.remove("hidden", "is-error");

  const formData = new FormData();
  formData.append("file", file);
  formData.append("demo_mode", state.demoMode ? "true" : "false");

  try {
    const { ok, data: parsed } = await parseQuoteForm(formData);
    if (!ok) {
      const msg =
        (parsed && parsed.detail) ||
        "图片格式或大小不符合要求，请更换清晰图片或改用手动录入";
      status.textContent = msg;
      status.classList.add("is-error");
      status.classList.remove("hidden");
      showToast(msg);
      return;
    }
    status.classList.add("hidden");
    status.classList.remove("is-error");
    state.chatHistory = [];
    resetTransientEvalState({ resetSpokenInferred: true });
    state.activeScenario = "";
    state.isDemoCase = parsed.mode === "demo";
    state.activePresetId = parsed.suggested_preset_id || null;
    updateActivePresetButtons();
    updateDemoModeUI();
    applyParsedQuote(parsed, parsed.suggested_item || null, {
      hash: "#result",
      isDemo: parsed.mode === "demo",
    });
  } catch {
    status.classList.add("hidden");
    status.classList.remove("is-error");
    showToast("识别请求失败，已转为手动录入");
    startManualEntry($("quick-category").value);
  }
}

export function applyParsedQuote(
  parsed,
  suggestedItem,
  { hash = "#result", isDemo = false } = {}
) {
  state.currentRecordId = null;
  resetTransientEvalState({ resetSpokenInferred: true });
  state.isDemoCase = Boolean(isDemo);
  state.rawImagePath = parsed.raw_image_path || "";
  state.parseWarning = parsed.warning || null;
  state.assessmentWarnings = [];
  state.declaredTotalAmount =
    parsed.total_amount !== null &&
    parsed.total_amount !== undefined &&
    Number.isFinite(Number(parsed.total_amount))
      ? Number(parsed.total_amount)
      : null;
  state.needsManualEntry = Boolean(parsed.needs_manual_entry);
  state.spokenSourceText = "";
  updateSpokenSourceBanner();

  const sItem = suggestedItem || parsed.suggested_item || null;
  const validCat =
    sItem && state.categories.includes(sItem.category) ? sItem.category : null;
  if (sItem) {
    const cat = validCat || state.item.category || "空调";
    state.item = {
      name: sItem.name || (validCat ? `家用${validCat}` : state.item.name || "家用电器"),
      category: cat,
      purchase_date:
        sItem.purchase_date ||
        (isDemo ? yearsAgoISO(4) : state.item.purchase_date || yearsAgoISO(4)),
      purchase_price:
        sItem.purchase_price !== undefined && sItem.purchase_price !== null
          ? Number(sItem.purchase_price)
          : state.item.purchase_price || 3000,
      expected_life_years: Number(
        sItem.expected_life_years || state.defaultLifeYears[cat] || 10
      ),
      repair_count: Number(sItem.repair_count || 0),
      brand_model: sItem.brand_model || "",
      warranty: sItem.warranty || "",
    };
    if (validCat && !isDemo) {
      showToast(`已自动识别品类：${validCat}`);
    }
  } else if (!state.item.purchase_date) {
    state.item.purchase_date = yearsAgoISO(4);
  }

  const items =
    Array.isArray(parsed.items) && parsed.items.length > 0
      ? parsed.items
      : [
          {
            name: "",
            description: "",
            quantity: 1,
            unit: "次",
            unit_price: null,
            amount: null,
            confidence: 0.5,
            confirmed: false,
          },
        ];

  state.expandedBasisRows.clear();
  state.quoteItems = items.map((qi) => ({
    name: qi.name ?? "",
    description: qi.description ?? "",
    quantity: Number(qi.quantity || 1),
    unit: qi.unit || "次",
    unit_price:
      qi.unit_price === null || qi.unit_price === undefined ? "" : Number(qi.unit_price),
    amount: qi.amount === null || qi.amount === undefined ? "" : Number(qi.amount),
    confidence: qi.confidence === undefined ? 1.0 : Number(qi.confidence),
    confirmed: Boolean(qi.confirmed),
    lastEdited:
      qi.amount !== null && qi.amount !== undefined ? "amount" : "unit_price",
  }));

  syncItemFormFromState();
  updateImagePreviewUI();
  updateWarningBannerUI();
  switchPage("result", hash);
  renderQuoteTable();
  triggerAssessment(false);
}

export function startManualEntry(category) {
  const defaultLife = state.defaultLifeYears[category] || 10;
  const defaultNames = {
    空调: "客厅变频空调",
    洗衣机: "阳台滚筒洗衣机",
    热水器: "卫生间热水器",
    冰箱: "厨房风冷冰箱",
    油烟机: "厨房抽油烟机",
  };
  const defaultPrices = { 空调: 3500, 洗衣机: 2500, 热水器: 1800, 冰箱: 3200, 油烟机: 2200 };

  state.chatHistory = [];
  resetTransientEvalState({ resetSpokenInferred: true });
  state.activePresetId = null;
  state.activeScenario = "";
  state.isDemoCase = false;
  updateActivePresetButtons();
  updateDemoModeUI();
  state.currentRecordId = null;
  state.rawImagePath = "";
  state.parseWarning = null;
  state.assessmentWarnings = [];
  state.declaredTotalAmount = null;
  state.needsManualEntry = false;
  state.spokenSourceText = "";
  updateSpokenSourceBanner();
  state.item = {
    name: defaultNames[category] || "家用电器",
    category,
    purchase_date: yearsAgoISO(4),
    purchase_price: defaultPrices[category] || 2500,
    expected_life_years: defaultLife,
    repair_count: 0,
    brand_model: "",
    warranty: "",
  };
  state.expandedBasisRows.clear();
  state.quoteItems = [
    {
      name: "上门费",
      description: "",
      quantity: 1,
      unit: "次",
      unit_price: 100,
      amount: 100,
      confidence: 1.0,
      confirmed: true,
      lastEdited: "unit_price",
    },
  ];

  syncItemFormFromState();
  updateImagePreviewUI();
  updateWarningBannerUI();
  switchPage("result", "#result");
  renderQuoteTable();
  triggerAssessment(false);
}

// ==================== 表单同步与提示 ====================

export function syncQuickPickerHighlights(ageYears = null) {
  const price = Number(state.item.purchase_price);
  document.querySelectorAll("[data-set-price]").forEach((btn) => {
    btn.classList.toggle(
      "active",
      Number.isFinite(price) && price > 0 && Number(btn.dataset.setPrice) === price
    );
  });

  const resolvedAge =
    ageYears !== null && Number.isFinite(ageYears)
      ? ageYears
      : estimateAgeYearsFromDate(state.item.purchase_date);

  const hint = $("age-picked-hint");
  if (resolvedAge !== null && Number.isFinite(resolvedAge)) {
    const rounded = Math.round(resolvedAge);
    if (hint) hint.textContent = `当前按约 ${resolvedAge} 年估算`;
    document.querySelectorAll("[data-set-age]").forEach((btn) => {
      const target = Number(btn.dataset.setAge);
      const match = target === 10 ? rounded >= 10 : Math.abs(resolvedAge - target) <= 0.4;
      btn.classList.toggle("active", match);
    });
  } else {
    if (hint) hint.textContent = "未填写（仅核对单项参考价）";
    document.querySelectorAll("[data-set-age]").forEach((btn) => {
      btn.classList.remove("active");
    });
  }
}

export function syncItemFormFromState() {
  $("item-category").value = state.item.category;
  $("item-name").value = state.item.name || "";
  $("item-price").value = state.item.purchase_price ?? "";
  $("item-date").value = state.item.purchase_date || "";
  $("item-life").value = state.item.expected_life_years ?? "";
  $("item-repairs").value = state.item.repair_count ?? 0;
  if ($("item-brand-model")) $("item-brand-model").value = state.item.brand_model || "";
  if ($("item-warranty")) $("item-warranty").value = state.item.warranty || "";
  syncQuickPickerHighlights();
}

export function updateImagePreviewUI() {
  const toggleBtn = $("btn-toggle-image");
  const panel = $("raw-image-panel");
  const img = $("raw-image-preview");
  if (state.rawImagePath) {
    toggleBtn.classList.remove("hidden");
    img.src = state.rawImagePath;
    panel.classList.toggle("hidden", !state.needsManualEntry);
  } else {
    toggleBtn.classList.add("hidden");
    panel.classList.add("hidden");
    img.src = "";
  }
}

export function updateWarningBannerUI() {
  const banner = $("parse-warning-banner");
  const msgs = [];
  if (state.parseWarning) msgs.push(state.parseWarning);
  if (state.assessmentWarnings.length) msgs.push(...state.assessmentWarnings);
  const unique = [...new Set(msgs)];
  if (unique.length > 0 || state.needsManualEntry) {
    $("parse-warning-text").textContent =
      unique.join(" ") || "检测到部分项目置信度偏低或金额为空，请核对高亮行并勾选确认。";
    banner.classList.remove("hidden");
  } else {
    banner.classList.add("hidden");
  }
}

export function updateValidationState(issues) {
  const banner = $("input-validation-banner");
  const textEl = $("input-validation-text");
  const decisionCard = $("decision-section");
  const stalePill = $("verdict-stale-pill");

  const hasAnyName = state.quoteItems.some(
    (qi) => String(qi.name || "").trim().length > 0
  );
  document
    .querySelectorAll('#quote-items-tbody input[data-field="name"]')
    .forEach((inp) => {
      inp.classList.toggle("input-error", !hasAnyName);
    });

  if (issues.length > 0) {
    textEl.textContent = issues.join("；") + "。补全后将立即重算。";
    banner.classList.remove("hidden");
    decisionCard.classList.add("is-stale");
    stalePill.classList.remove("hidden");
    return false;
  }

  banner.classList.add("hidden");
  decisionCard.classList.remove("is-stale");
  stalePill.classList.add("hidden");
  return true;
}

export function scheduleRecalculation() {
  state.sim = null;
  clearTimeout(state.recalcTimer);
  state.recalcTimer = setTimeout(() => triggerAssessment(false), 220);
}

export async function triggerAssessment(saveRecord = false) {
  state.sim = null;
  const rowIndexMap = [];
  const validItems = [];

  state.quoteItems.forEach((qi, origIdx) => {
    const name = String(qi.name || "").trim();
    if (!name.length) return;
    rowIndexMap.push(origIdx);

    const isDisc = isDiscountName(name);
    let amount =
      qi.amount === "" || qi.amount === null || Number.isNaN(Number(qi.amount))
        ? null
        : Number(qi.amount);
    if (isDisc && amount !== null) amount = -Math.abs(amount);
    const unitPrice =
      isDisc ||
      qi.unit_price === "" ||
      qi.unit_price === null ||
      Number.isNaN(Number(qi.unit_price))
        ? null
        : Math.max(0, Number(qi.unit_price));

    validItems.push({
      name,
      description: String(qi.description || "").trim(),
      quantity: Number(qi.quantity) > 0 ? Number(qi.quantity) : 1,
      unit: String(qi.unit || "次").slice(0, 8),
      unit_price: unitPrice,
      amount,
      confidence: Number.isFinite(Number(qi.confidence)) ? Number(qi.confidence) : 1.0,
      confirmed: Boolean(qi.confirmed),
    });
  });

  const issues = [];
  if (validItems.length === 0) issues.push("请至少填写一项「收费项目名称」");
  const badNeg = validItems.find(
    (qi) => qi.amount !== null && qi.amount < 0 && !isDiscountName(qi.name)
  );
  if (badNeg) {
    issues.push(`「${badNeg.name}」为负金额，请将名称改为含「优惠/减免」或改为正数`);
  }

  if (!updateValidationState(issues)) {
    return;
  }

  const rawPrice = state.item.purchase_price;
  const purchasePrice =
    rawPrice !== "" &&
    rawPrice !== null &&
    Number.isFinite(Number(rawPrice)) &&
    Number(rawPrice) > 0
      ? Number(rawPrice)
      : null;
  const rawLife = state.item.expected_life_years;
  const expectedLife =
    rawLife !== "" &&
    rawLife !== null &&
    Number.isFinite(Number(rawLife)) &&
    Number(rawLife) > 0
      ? Number(rawLife)
      : null;

  const prevRecordId = state.currentRecordId;
  const payload = {
    item: {
      name:
        String(state.item.name || state.item.category || "家用电器").trim() ||
        "家用电器",
      category: state.item.category,
      purchase_date: state.item.purchase_date || null,
      purchase_price: purchasePrice,
      expected_life_years: expectedLife,
      repair_count: Math.max(0, parseInt(state.item.repair_count || 0, 10) || 0),
      brand_model: String(state.item.brand_model || "").trim(),
      warranty: String(state.item.warranty || "").trim(),
    },
    quote_items: validItems,
    total_amount: state.declaredTotalAmount,
    raw_image_path: state.rawImagePath,
    city_tier: state.cityTier,
    demo: state.isDemoCase,
    save_record: Boolean(saveRecord && !state.isDemoCase),
    record_id: saveRecord && !state.isDemoCase ? state.currentRecordId : null,
  };

  const reqId = ++state.assessSerial;
  try {
    const { ok, data } = await postAssess(payload);
    if (!ok) {
      showToast(
        data && typeof data.detail === "string"
          ? data.detail
          : "核价计算失败，请检查输入"
      );
      return;
    }
    if (reqId !== state.assessSerial) return;

    state.lastEvalRowIndexMap = rowIndexMap;
    state.assessment = data;
    state.assessmentWarnings = data.warnings || [];
    updateWarningBannerUI();

    if (data.record_id) {
      if (!prevRecordId && Array.isArray(state.draftChecks) && state.draftChecks.length > 0) {
        try {
          localStorage.setItem(
            `xiuchacha_checks_${data.record_id}`,
            JSON.stringify(state.draftChecks)
          );
        } catch {
          // ignore storage errors
        }
        state.draftChecks = [];
      }
      state.currentRecordId = data.record_id;
      syncUrlState(`#record/${data.record_id}`);
      if (saveRecord) showToast(`已保存为记录 #${data.record_id}`);
    } else if (saveRecord && data.needs_manual_review) {
      showToast("当前还有待补齐或待确认项，核对完成后才能保存");
    }

    renderAssessment(data);
    refreshQuoteTableVerdicts(data);
  } catch (err) {
    showToast(
      err && typeof err.message === "string" && err.message && err.name !== "TypeError"
        ? err.message
        : "评估计算失败，请检查本地服务是否运行"
    );
  }
}

// ==================== 评估结果与风险渲染 ====================

export function renderRisksSection(data) {
  const section = $("risks-section");
  const list = $("risks-list");
  const badge = $("risks-count-badge");
  const risks = Array.isArray(data.risks) ? data.risks : [];

  if (!risks.length) {
    section.classList.add("hidden");
    list.innerHTML = "";
    return;
  }

  section.classList.remove("hidden");
  badge.textContent = `${risks.length} 条提醒`;
  list.innerHTML = risks
    .map((r, idx) => {
      const names = (r.names || []).filter(Boolean).join("、") || data.item.category;
      const amtPart =
        r.amount !== null && r.amount !== undefined ? ` · ${formatMoney(r.amount)}` : "";
      const levelCls =
        r.level === "high"
          ? "level-high"
          : r.level === "unknown"
          ? "level-unknown"
          : "level-check";
      return `
        <article class="risk-card ${levelCls}">
          <div class="risk-card-body">
            <div class="risk-card-meta num">${escapeHtml(names)}${amtPart}</div>
            <h3 class="risk-card-title">${escapeHtml(r.label)}</h3>
            <p class="risk-card-ask">建议问法：${escapeHtml(r.ask)}</p>
          </div>
          <button type="button" class="btn btn-outline btn-xs" data-ask-risk="${idx}">去问师傅</button>
        </article>
      `;
    })
    .join("");

  list.querySelectorAll("[data-ask-risk]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      const r = risks[Number(e.currentTarget.dataset.askRisk)];
      if (r && typeof hooks.openChatModal === "function") {
        hooks.openChatModal(r.ask);
      }
    });
  });
}

export function renderAssessment(data) {
  const { decision, depreciation, replace_reference, coverage, quote_items } = data;
  const isPending = decision.suggestion === "pending" || !depreciation;

  // 顶栏保存状态与显式保存按钮
  const saveBadge = $("save-status-badge");
  const saveBtn = $("btn-save-record");
  if (state.isDemoCase) {
    saveBadge.textContent = "模拟场景（不写入历史）";
    saveBadge.classList.remove("saved");
    saveBtn.classList.add("hidden");
  } else if (data.record_id) {
    saveBadge.textContent = `已保存记录 #${data.record_id}`;
    saveBadge.classList.add("saved");
    saveBtn.textContent = "更新记录";
    saveBtn.classList.toggle("hidden", Boolean(data.needs_manual_review));
  } else {
    saveBadge.textContent = data.needs_manual_review ? "待核对后可保存" : "实时核价 · 未保存";
    saveBadge.classList.remove("saved");
    saveBtn.textContent = "保存记录";
    saveBtn.classList.toggle("hidden", Boolean(data.needs_manual_review));
  }

  updateRentContextBanner();

  // 报价汇总 + 核价覆盖率
  $("quote-total-display").textContent = formatMoney(decision.total_quote_amount);
  $("quote-overpay-display").textContent = formatMoney(decision.estimated_overpay, "¥0");
  $("overpay-summary-box").classList.toggle("has-overpay", decision.estimated_overpay > 0);

  const covEl = $("coverage-summary-text");
  if (covEl && coverage && typeof coverage.count === "number") {
    const moneyPart =
      coverage.money !== null && coverage.money !== undefined && coverage.matched > 0
        ? `（覆盖 ${coverage.money}% 收费金额）`
        : "";
    const unm = coverage.count - coverage.matched;
    const tail =
      unm > 0
        ? `；其余 ${unm} 项标为「待核实」，不编造参考区间。`
        : "；各项均已匹配本地参考价。";
    covEl.textContent = `已核价 ${coverage.matched} / ${coverage.count} 项${moneyPart}${tail}`;
  }
  const discEl = $("discount-note-text");
  const hasDiscount = (quote_items || []).some((q) => q.verdict === "discount");
  if (discEl) {
    discEl.textContent = "注：折前超参考上限按优惠前单项计算，优惠项仅抵扣整单实付。";
    discEl.classList.toggle("hidden", !hasDiscount);
  }

  // 收费疑点卡片
  renderRisksSection(data);

  // 残值卡（兼容 depreciation 为 null）
  if (depreciation) {
    $("dep-age").textContent = `${depreciation.age_years} 年`;
    $("dep-residual").textContent = formatMoney(depreciation.residual_value);
    $("dep-remaining").textContent = `${depreciation.remaining_years} 年`;
    syncQuickPickerHighlights(depreciation.age_years);
    const lifePct = Math.min(
      100,
      Math.round((depreciation.age_years / depreciation.expected_life_years) * 100)
    );
    $("dep-bar-fill").style.width = `${lifePct}%`;
    $("dep-bar-text").textContent = `${depreciation.age_years} / ${depreciation.expected_life_years} 年`;
  } else {
    $("dep-age").textContent = "待填写";
    $("dep-residual").textContent = "待补资料";
    $("dep-remaining").textContent = "--";
    syncQuickPickerHighlights(null);
    $("dep-bar-fill").style.width = "0%";
    $("dep-bar-text").textContent = "补填年限与买价后估算";
  }

  // 结论卡
  const card = $("decision-section");
  card.classList.remove("tone-replace", "tone-negotiate", "tone-repair", "tone-pending");
  card.classList.add(`tone-${decision.suggestion}`);

  $("decision-label").textContent = decision.suggestion_label;
  $("decision-rule-id").textContent =
    decision.rule_id === "WAIT" ? "待确认" : `规则 ${decision.rule_id}`;
  $("decision-percent").textContent = isPending
    ? "--"
    : `${decision.repair_to_residual_percent}%`;
  $("decision-reason").textContent = decision.reason;

  const historyWarnBox = $("repair-history-warning");
  const multiRepairRisk = (data.risks || []).find((r) =>
    String(r.label || "").includes("多次维修")
  );
  if (multiRepairRisk || Number(data.item.repair_count || 0) >= 2) {
    $("repair-history-warning-text").textContent = `该设备已有 ${data.item.repair_count || 2} 次维修记录，建议先核实是否同一原因返修及能否免收重复费用。`;
    historyWarnBox.classList.remove("hidden");
  } else {
    historyWarnBox.classList.add("hidden");
  }

  $("kpi-quote").textContent = formatMoney(decision.total_quote_amount);
  $("kpi-residual").textContent = depreciation
    ? formatMoney(depreciation.residual_value)
    : "待补资料";
  $("kpi-percent").textContent = isPending ? "--" : `${decision.repair_to_residual_percent}%`;
  $("kpi-overpay").textContent = formatMoney(decision.estimated_overpay, "¥0");
  $("kpi-overpay-card").classList.toggle("has-overpay", decision.estimated_overpay > 0);

  // 手机端底部悬浮栏
  const msb = $("mobile-sticky-bar");
  msb.classList.remove("tone-replace", "tone-negotiate", "tone-repair", "tone-pending");
  msb.classList.add(`tone-${decision.suggestion}`);
  $("msb-verdict").textContent = decision.suggestion_label;
  $("msb-ratio").textContent = isPending ? "待核" : `${decision.repair_to_residual_percent}%`;
  const overpayPart =
    decision.estimated_overpay > 0
      ? ` · 超标 ${formatMoney(decision.estimated_overpay)}`
      : "";
  $("msb-sub").textContent = `报价 ${formatMoney(decision.total_quote_amount)} · 残值 ${depreciation ? formatMoney(depreciation.residual_value) : "待补"}${overpayPart}`;

  // 标尺指针
  const clampedPct = isPending
    ? 0
    : Math.max(0, Math.min(100, decision.repair_to_residual_percent));
  $("gauge-marker").style.left = `${clampedPct}%`;
  $("gauge-marker-label").textContent = isPending
    ? "待核"
    : `${decision.repair_to_residual_percent}%`;

  const refBar = $("replace-ref-bar");
  if (replace_reference && depreciation && decision.annual_replace_cost_low !== null) {
    refBar.innerHTML = `
      <strong>换新成本参考：</strong>${escapeHtml(replace_reference.note)}
      <strong class="num">${formatMoney(replace_reference.low)}–${formatMoney(replace_reference.high)}</strong>，
      按预期寿命 <span class="num">${depreciation.expected_life_years}</span> 年折算，换新年均约
      <strong class="num">${formatMoney(decision.annual_replace_cost_low)}–${formatMoney(decision.annual_replace_cost_high)} / 年</strong>。
    `;
    refBar.classList.remove("hidden");
  } else if (replace_reference) {
    refBar.innerHTML = `<strong>同品类新机参考：</strong>${escapeHtml(replace_reference.note)} <strong class="num">${formatMoney(replace_reference.low)}–${formatMoney(replace_reference.high)}</strong>。`;
    refBar.classList.remove("hidden");
  } else {
    refBar.classList.add("hidden");
  }

  renderVerdictBasisDetails(data);
  renderElderHero(data);

  // 话术区
  const abnormalList = $("abnormal-scripts-list");
  abnormalList.innerHTML = "";
  const abnormalScripts = data.abnormal_item_scripts || [];
  if (abnormalScripts.length === 0) {
    abnormalList.innerHTML = `<li class="dialogue-card"><span>当前没有超出参考上限或风险提示项目，可结合下方常规问题与师傅确认细节。</span></li>`;
  } else {
    abnormalScripts.forEach((text) =>
      abnormalList.appendChild(createDialogueCard(text, true))
    );
  }

  const conclusionList = $("conclusion-scripts-list");
  conclusionList.innerHTML = "";
  const conclusionScripts = (data.negotiate_questions || []).slice(abnormalScripts.length);
  conclusionScripts.forEach((text) =>
    conclusionList.appendChild(createDialogueCard(text, false))
  );

  // 验收清单（已保存按记录 ID 持久化；未保存使用内存 state.draftChecks）
  $("checklist-title").textContent = `${data.item.category}现场验收清单`;
  const checklistEl = $("acceptance-checklist");
  checklistEl.innerHTML = "";
  const checklist = data.acceptance_checklist || [];
  const savedChecks = loadSavedChecklist(data.record_id);
  checklist.forEach((itemText, idx) => {
    const isChecked = Boolean(savedChecks[idx]);
    const li = document.createElement("li");
    if (isChecked) li.classList.add("checked");
    li.innerHTML = `
      <label>
        <input type="checkbox" data-check-idx="${idx}" ${isChecked ? "checked" : ""} />
        <span>${escapeHtml(itemText)}</span>
      </label>
    `;
    const cb = li.querySelector("input");
    cb.addEventListener("change", () => {
      li.classList.toggle("checked", cb.checked);
      updateChecklistProgress();
      saveChecklistState(data.record_id);
    });
    checklistEl.appendChild(li);
  });
  updateChecklistProgress();

  // V3 联动刷新
  syncItemNameDatalist();
  renderQuickItemChips();
  updateCityTierUI();
  if (typeof hooks.syncFeedbackItemSuggestions === "function") {
    hooks.syncFeedbackItemSuggestions(data);
  }
  if (typeof hooks.refreshFeedbackList === "function") {
    hooks.refreshFeedbackList();
  }
}

export async function openRecord(recordId) {
  try {
    const { ok, data } = await fetchRecordDetail(recordId);
    if (!ok || !data) {
      showToast("未找到该评估记录");
      switchPage("upload");
      return;
    }
    state.chatHistory = [];
    resetTransientEvalState({ resetSpokenInferred: true });
    state.activePresetId = null;
    state.activeScenario = "";
    state.isDemoCase = false;
    updateActivePresetButtons();
    updateDemoModeUI();
    state.currentRecordId = data.record_id;
    state.cityTier = data.city_tier || "new_tier1";
    updateCityTierUI();
    state.rawImagePath = data.raw_image_path || "";
    state.parseWarning = null;
    state.declaredTotalAmount = data.declared_total_amount;
    state.assessmentWarnings = data.warnings || [];
    state.needsManualEntry = false;
    state.spokenSourceText = "";
    updateSpokenSourceBanner();
    state.item = {
      brand_model: "",
      warranty: "",
      ...data.item,
    };
    state.quoteItems = data.quote_items.map((qi) => ({
      name: qi.name,
      description: qi.description,
      quantity: qi.quantity,
      unit: qi.unit || "次",
      unit_price: qi.unit_price ?? "",
      amount: qi.amount ?? "",
      confidence: qi.confidence,
      confirmed: Boolean(qi.confirmed),
      lastEdited: "amount",
    }));
    state.lastEvalRowIndexMap = state.quoteItems.map((_, idx) => idx);
    state.assessment = data;

    syncItemFormFromState();
    updateImagePreviewUI();
    updateWarningBannerUI();
    switchPage("result", `#record/${recordId}`);
    renderQuoteTable();
    renderAssessment(data);
  } catch {
    showToast("打开历史记录失败");
  }
}

export async function restoreFromHash() {
  const hash = window.location.hash || "";
  if (hash.startsWith("#preset/")) {
    const pid = hash.slice("#preset/".length);
    if (
      ["ac_replace", "washer_repair", "blurry_quote", "rent_student", "family_fridge"].includes(
        pid
      )
    ) {
      await runScenario(pid);
      return;
    }
  } else if (hash.startsWith("#record/")) {
    const rid = parseInt(hash.slice("#record/".length), 10);
    if (Number.isFinite(rid) && rid > 0) {
      await openRecord(rid);
      return;
    }
  }
  switchPage("upload");
}

export function loadSavedChecklist(recordId) {
  if (!recordId) {
    return Array.isArray(state.draftChecks) ? state.draftChecks : [];
  }
  try {
    const raw = localStorage.getItem(`xiuchacha_checks_${recordId}`);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveChecklistState(recordId) {
  const listEl = $("acceptance-checklist");
  if (!listEl) return;
  const boxes = Array.from(listEl.querySelectorAll("input[type='checkbox']")).map(
    (b) => b.checked
  );
  if (!recordId) {
    state.draftChecks = boxes;
    return;
  }
  try {
    localStorage.setItem(`xiuchacha_checks_${recordId}`, JSON.stringify(boxes));
  } catch {
    // ignore storage errors
  }
}

export function updateChecklistProgress() {
  const listEl = $("acceptance-checklist");
  if (!listEl) return;
  const boxes = listEl.querySelectorAll("input[type='checkbox']");
  const total = boxes.length;
  const checked = Array.from(boxes).filter((b) => b.checked).length;
  $("checklist-progress").textContent = `${checked} / ${total}`;
  $("checklist-bar-fill").style.width =
    total > 0 ? `${Math.round((checked / total) * 100)}%` : "0%";
}

export function renderVerdictBasisDetails(data) {
  const body = $("verdict-basis-body");
  if (!body) return;
  const { decision, depreciation, quote_items } = data;
  const rules = [
    { id: "R1", text: "R1：报价 ≥ 残值 60% → 建议换新" },
    { id: "R2", text: "R2：剩余寿命 < 2 年且报价 > 残值 30% → 建议换新" },
    { id: "R3", text: "R3：报价 ≤ 残值 30% 且剩余寿命 ≥ 2 年 → 建议修" },
    { id: "R4", text: "R4：其余区间 → 先砍价再修（压到残值 30% 内）" },
  ];
  const matchedItems = (quote_items || []).filter((qi) => qi.matched && qi.ref_range);
  const sourcesHtml = matchedItems.length
    ? `<ul class="basis-sources-list">${matchedItems
        .map(
          (qi) =>
            `<li><strong>${escapeHtml(qi.name)}</strong>（参考 ${formatMoney(qi.ref_range.low)}–${formatMoney(
              qi.ref_range.high
            )}）：${escapeHtml(qi.ref_range.basis)}（更新：${escapeHtml(qi.ref_range.updated_at)}）</li>`
        )
        .join("")}</ul>`
    : `<div>当前未命中本地参考价条目，所有未收录项目均按「待核实」处理，不编造区间。</div>`;

  const depHtml = depreciation
    ? `<div class="num">当前估算残值 = ${formatMoney(depreciation.purchase_price)} × max(0.1, 1 − ${depreciation.age_years} ÷ ${depreciation.expected_life_years}) = <strong>${formatMoney(depreciation.residual_value)}</strong>（剩余预期寿命 ${depreciation.remaining_years} 年）</div>`
    : `<div>补充购买日期和原价后，按直线折旧公式计算当前估算残值。</div>`;

  body.innerHTML = `
    <div>
      <div class="basis-block-title">1. 直线折旧计算与行业寿命标准</div>
      ${depHtml}
      <div>默认预期寿命参考中国家用电器协会《家用电器安全使用年限》团体标准。</div>
    </div>
    <div>
      <div class="basis-block-title">2. 四条固定决策规则（当前状态：${escapeHtml(decision.rule_id)}）</div>
      <div class="basis-rules-grid">
        ${rules
          .map(
            (r) =>
              `<div class="basis-rule-pill ${r.id === decision.rule_id ? "is-active" : ""}">${escapeHtml(r.text)}</div>`
          )
          .join("")}
      </div>
    </div>
    <div>
      <div class="basis-block-title">3. 本次命中的参考价出处（演示参考）</div>
      ${sourcesHtml}
    </div>
  `;
}

export function createDialogueCard(text, isAbnormal) {
  const li = document.createElement("li");
  li.className = isAbnormal ? "dialogue-card is-abnormal" : "dialogue-card";
  const span = document.createElement("span");
  span.textContent = text;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "copy-mini";
  btn.textContent = "复制";
  btn.addEventListener("click", () => copyWithFeedback(text, btn));
  li.appendChild(span);
  li.appendChild(btn);
  return li;
}

// 注册 hooks 供 elder.js 等模块安全调用，避免循环依赖
hooks.syncUrlState = syncUrlState;
hooks.applyElderMode = applyElderMode;
