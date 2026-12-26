/**
 * Shared application state, constants, hooks, and pure utility helpers.
 * Zero internal dependencies (leaf node of the ES module DAG).
 */

export const FEEDBACK_STORAGE_KEY = "xiuchacha_price_feedback_v2";
export const LEGACY_FEEDBACK_KEY = "mingjiadan_price_feedback_v1";
export const ELDER_MODE_STORAGE_KEY = "xiuchacha_elder_mode_v2";
export const CLIENT_TOKEN_KEY = "xiuchacha_client_token_v3";

export const REPAIR_TERMS = {
  加氟: "补充搬运热量的制冷剂。制冷变差有多种原因，先问检漏结果、型号和用量。",
  制冷剂: "输送热量的介质。制冷变差时，先问是否泄漏、需补多少。",
  压缩机: "推动制冷剂循环的核心部件。不开机不一定是它损坏，请看启动和电流检测结果。",
  电容: "帮助电机启动或运转的小零件。启动困难时，可请师傅展示容量检测值。",
  主控板: "控制各部件运行的电路板。程序异常时应先排除供电和接线问题，请核对板号。",
  主板: "控制各部件运行的电路板（又称电脑板）。更换前请确认供电与接线正常，并核对型号。",
  排水泵: "把积水抽走的小泵。不排水也可能是堵塞，请先确认排水管是否畅通。",
  打压检漏: "用压力变化检查管路是否泄漏。请问漏点在哪里、保压多久、补漏是否另算。",
  高空作业费: "室外危险位置作业的附加费用。请核实楼层、实际作业位置和收费标准。",
  高空作业: "室外危险位置作业的附加费用。请核实楼层、实际作业位置和收费标准。",
  传感器: "测量温度或水位的小部件。读数异常时请先检查线束，再核对检测值。",
  蒸发器: "吸收热量的换热部件。制冷弱或结霜时，请确认清洗能否解决。",
  冷凝器: "排出热量的换热部件。散热差时先确认积灰或通风情况，询问更换依据。",
  排水阀: "控制排水通道开关的零件。漏水或排不出水时，请确认有无异物堵塞。",
};

export const UNIT_OPTIONS = ["次", "米", "件", "台", "个", "套"];

export const CITY_TIERS = {
  tier1: { label: "一线城市", shortLabel: "一线", factor: 1.15 },
  new_tier1: { label: "新一线/省会", shortLabel: "新一线", factor: 1.0 },
  other: { label: "二三线及其他", shortLabel: "二三线", factor: 0.9 },
};

export const CATEGORY_COMMON_ITEMS = {
  空调: [
    { name: "加氟", unit: "次" },
    { name: "上门费", unit: "次" },
    { name: "高空作业", unit: "次" },
    { name: "清洗", unit: "次" },
    { name: "换电容", unit: "次" },
    { name: "铜管", unit: "米" },
  ],
  洗衣机: [
    { name: "上门费", unit: "次" },
    { name: "换排水阀", unit: "次" },
    { name: "清洗", unit: "次" },
    { name: "换门封圈", unit: "次" },
    { name: "换电脑板", unit: "次" },
    { name: "换电机", unit: "次" },
  ],
  热水器: [
    { name: "上门费", unit: "次" },
    { name: "清洗内胆", unit: "次" },
    { name: "换镁棒", unit: "次" },
    { name: "换加热管", unit: "次" },
    { name: "换温控器", unit: "次" },
    { name: "换安全阀", unit: "次" },
  ],
  冰箱: [
    { name: "上门费", unit: "次" },
    { name: "加氟", unit: "次" },
    { name: "换温控器", unit: "次" },
    { name: "换门封条", unit: "次" },
    { name: "换启动器", unit: "次" },
    { name: "换压缩机", unit: "次" },
  ],
  油烟机: [
    { name: "上门费", unit: "次" },
    { name: "清洗", unit: "次" },
    { name: "换电机", unit: "次" },
    { name: "换开关", unit: "次" },
    { name: "换电容", unit: "次" },
    { name: "换烟管", unit: "次" },
  ],
};

export const state = {
  demoMode: true,
  aiConfigured: false,
  elderMode: false,
  elderShowDetails: false,
  isDemoCase: false,
  activeScenario: "",
  spokenSourceText: "",
  voiceRecognition: null,
  isListening: false,
  categories: ["空调", "洗衣机", "热水器", "冰箱", "油烟机"],
  defaultLifeYears: { 空调: 10, 洗衣机: 10, 热水器: 8, 冰箱: 12, 油烟机: 8 },
  presets: [],
  activePresetId: null,
  currentRecordId: null,
  rawImagePath: "",
  parseWarning: null,
  assessmentWarnings: [],
  declaredTotalAmount: null,
  needsManualEntry: false,
  expandedBasisRows: new Set(),
  lastPosterDataUrl: "",
  item: {
    name: "客厅 1.5 匹变频空调",
    category: "空调",
    purchase_date: "",
    purchase_price: 3500,
    expected_life_years: 10,
    repair_count: 0,
    brand_model: "",
    warranty: "",
  },
  quoteItems: [],
  assessment: null,
  assessSerial: 0,
  recalcTimer: null,
  refFilter: "全部",
  pendingDeleteId: null,
  pendingDeleteTimer: null,
  // V2 modules state
  sim: null,
  simSerial: 0,
  chatTone: "礼貌询问",
  chatHistory: [],
  rent: {
    tenancy: "租住",
    ownership: "不清楚",
    damage: "待检测",
    contract: "不清楚",
    covered: "不清楚",
    notified: "还没有",
    style: "礼貌沟通",
    income: "",
    budget: "",
  },
  rentLastMessage: "",
  bigCardQuestions: [],
  bigCardIndex: 0,
  ttsText: "",
  ttsSlow: false,
  // V3 modules state
  cityTier: "new_tier1",
  draftChecks: [],
  lastEvalRowIndexMap: [],
  referencesByCategory: {},
  spokenInferred: { age: false, price: false },
  aiStatus: null,
  compareItems: [],
  compareAssessment: null,
};

export const hooks = {
  scheduleRecalculation: () => {},
  triggerAssessment: () => {},
  openGlossaryModal: () => {},
  openChatModal: () => {},
  loadRecords: () => {},
  refreshFeedbackList: () => {},
  switchPage: () => {},
};

export const $ = (id) => document.getElementById(id);

const moneyFmt = new Intl.NumberFormat("zh-CN", {
  maximumFractionDigits: 2,
});

export function formatMoney(num, emptyText = "待补齐") {
  if (num === null || num === undefined || num === "" || Number.isNaN(Number(num))) {
    return emptyText;
  }
  const val = Number(num);
  if (val < 0) return `-¥${moneyFmt.format(Math.abs(val))}`;
  return `¥${moneyFmt.format(val)}`;
}

export function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function showToast(msg) {
  const el = $("toast");
  if (!el) return;
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(el._timer);
  el._timer = setTimeout(() => el.classList.add("hidden"), 2500);
}

export function yearsAgoISO(years) {
  const now = new Date();
  const days = Math.round(years * 365.25);
  const d = new Date(now.getTime() - days * 86400 * 1000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function estimateAgeYearsFromDate(isoDate) {
  if (!isoDate) return null;
  const dt = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(dt.getTime())) return null;
  const days = Math.max(0, (Date.now() - dt.getTime()) / 86400000);
  return Math.round((days / 365.25) * 10) / 10;
}

export function findMatchedTermKey(name) {
  const n = String(name || "");
  if (!n) return null;
  return Object.keys(REPAIR_TERMS).find((k) => n.includes(k) || k.includes(n)) || null;
}

export async function copyWithFeedback(text, btn) {
  try {
    await navigator.clipboard.writeText(text);
    if (btn) {
      const orig = btn.textContent;
      btn.textContent = "已复制";
      btn.classList.add("copied");
      setTimeout(() => {
        btn.textContent = orig;
        btn.classList.remove("copied");
      }, 1600);
    }
    showToast("已复制到剪贴板");
  } catch {
    showToast("复制失败，请手动选中文本");
  }
}

const CLIENT_TOKEN_RE = /^[A-Za-z0-9_-]{4,64}$/;

function generateClientToken() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `xcc_${crypto.randomUUID().replace(/-/g, "").slice(0, 24)}`;
  }
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    const bytes = new Uint8Array(12);
    crypto.getRandomValues(bytes);
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    return `xcc_${hex}`;
  }
  const rand = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
  return `xcc_${rand}`.slice(0, 64);
}

export function getClientToken() {
  try {
    const existing = localStorage.getItem(CLIENT_TOKEN_KEY);
    if (existing && CLIENT_TOKEN_RE.test(existing)) {
      return existing;
    }
    const token = generateClientToken();
    localStorage.setItem(CLIENT_TOKEN_KEY, token);
    return token;
  } catch {
    return generateClientToken();
  }
}

export function isDiscountName(name, amount = null) {
  const raw = String(name || "").trim();
  const base = raw.replace(/[（(][^（）()]*[）)]/g, "").trim() || raw;
  if (amount !== null && amount !== undefined && amount !== "" && Number(amount) < 0) return true;
  return /优惠|减免|折扣|抵扣|立减|满减/.test(base);
}
