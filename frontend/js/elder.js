/**
 * 修查查 V3 · 长辈大字版、大字给师傅看与悬浮语音朗读模块
 */
import {
  state,
  hooks,
  ELDER_MODE_STORAGE_KEY,
  $,
  formatMoney,
  escapeHtml,
  showToast,
} from "./state.js";

function fallbackSyncUrlState() {
  const basePath = state.elderMode ? "/senior" : "/";
  const hash = window.location.hash || "";
  const nextUrl = `${basePath}${hash}`;
  if (`${window.location.pathname}${window.location.hash}` !== nextUrl) {
    history.replaceState(null, "", nextUrl);
  }
}

export function applyElderMode(
  enabled,
  { persist = true, toast = false, syncUrl = true } = {}
) {
  state.elderMode = Boolean(enabled);
  document.body.classList.toggle("elder-mode", state.elderMode);
  const btn = $("btn-elder-mode");
  if (btn) btn.setAttribute("aria-pressed", String(state.elderMode));
  const lbl = $("elder-mode-label");
  if (lbl) lbl.textContent = state.elderMode ? "已开长辈版" : "长辈大字版";
  const lblMobile = $("elder-mode-label-mobile");
  if (lblMobile) lblMobile.textContent = state.elderMode ? "已开长辈" : "长辈版";

  if (state.elderMode) {
    state.elderShowDetails = false;
    const rp = $("result-page");
    if (rp) rp.classList.remove("elder-show-details");
    const toggleBtn = $("btn-elder-toggle-details");
    if (toggleBtn) {
      toggleBtn.setAttribute("aria-expanded", "false");
      toggleBtn.textContent = "展开查看 / 修改具体项目和买价";
    }
  }
  if (persist) {
    try {
      localStorage.setItem(ELDER_MODE_STORAGE_KEY, state.elderMode ? "1" : "0");
    } catch {
      // ignore storage errors
    }
  }
  if (syncUrl) {
    if (typeof hooks.syncUrlState === "function") {
      hooks.syncUrlState();
    } else {
      fallbackSyncUrlState();
    }
  }
  if (toast) {
    showToast(
      state.elderMode
        ? "已开启长辈大字版：字号放大，一屏直看核心结论"
        : "已切回标准专业版"
    );
  }
}

export function toggleElderDetails() {
  state.elderShowDetails = !state.elderShowDetails;
  const rp = $("result-page");
  if (rp) rp.classList.toggle("elder-show-details", state.elderShowDetails);
  const btn = $("btn-elder-toggle-details");
  if (btn) {
    btn.setAttribute("aria-expanded", String(state.elderShowDetails));
    btn.textContent = state.elderShowDetails
      ? "收起明细，回到大字结论"
      : "展开查看 / 修改具体项目和买价";
  }
  if (state.elderShowDetails) {
    const qs = $("quote-section");
    if (qs) qs.scrollIntoView({ behavior: "smooth", block: "start" });
  }
}

export function buildElderSpokenScript(data) {
  const { item, decision, depreciation, quote_items } = data;
  if (decision.suggestion === "pending" || !depreciation) {
    return `您好，这张${item.category}报价单还有几项没看清或没填全。${decision.reason}`;
  }

  const total = Math.round(Number(decision.total_quote_amount || 0));
  const residual = Math.round(Number(depreciation.residual_value || 0));
  const overpay = Math.round(Number(decision.estimated_overpay || 0));
  const flagged = (quote_items || []).filter((qi) => qi.verdict === "suspicious");
  const isRepairWithOverpay = decision.suggestion === "repair" && overpay > 0;

  const labelMap = {
    replace: "建议直接换新，不要再修了",
    negotiate: "先跟师傅砍价，谈下来再修",
    repair: isRepairWithOverpay
      ? `总体划算可以修，但其中有项目比参考价高出大概 ${overpay} 块钱，建议先砍价再修`
      : "价格比较合适，可以放心修",
  };
  const verdictSpoken = labelMap[decision.suggestion] || decision.suggestion_label;

  const parts = [
    `您好，修查查帮您核完价了。结论是：${verdictSpoken}。`,
    `师傅一共报了 ${total} 块钱，您这台${item.category}现在大概还值 ${residual} 块钱，维修费占了残值的 ${decision.repair_to_residual_percent}%。`,
  ];

  if (overpay > 0) {
    const itemNames = flagged.map((f) => f.name).slice(0, 2).join("和");
    if (isRepairWithOverpay) {
      if (itemNames) {
        parts.push(`偏高项目主要是${itemNames}。`);
      }
    } else {
      parts.push(
        itemNames
          ? `其中${itemNames}比参考价偏高，一共高出大概 ${overpay} 块钱。`
          : `其中有项目比参考价高出大概 ${overpay} 块钱。`
      );
    }
  }

  if (decision.suggestion !== "repair" || overpay > 0) {
    parts.push(
      "建议您先别急着付钱，可以先跟师傅说：师傅您稍等，这电器是孩子买的，他让我先把报价发他看一眼，您先别拆机。"
    );
  } else {
    parts.push("修完记得当场通电试一下，没问题再付款。");
  }
  return parts.join("");
}

export function renderElderHero(data) {
  const hero = $("elder-verdict-hero");
  if (!hero || !data) return;
  const { item, decision, depreciation, quote_items } = data;

  hero.classList.remove("tone-replace", "tone-negotiate", "tone-repair", "tone-pending");
  hero.classList.add(`tone-${decision.suggestion}`);

  const totalText = formatMoney(decision.total_quote_amount);
  const residualText = depreciation ? formatMoney(depreciation.residual_value) : "待补资料";
  const overpayVal = Number(decision.estimated_overpay || 0);
  const overpayText =
    overpayVal > 0 ? `，其中偏贵项超出参考上限约 ${formatMoney(overpayVal)}` : "";
  const isRepairWithOverpay = decision.suggestion === "repair" && overpayVal > 0;

  const badgeMap = {
    replace: "高价预警 · 不建议修",
    negotiate: "报价偏高 · 先砍价",
    repair: isRepairWithOverpay ? "可以修 · 有单项偏贵" : "价格合理 · 可以修",
    pending: "信息待确认",
  };
  const headlineMap = {
    replace: "建议直接换新",
    negotiate: "先砍价再决定修",
    repair: isRepairWithOverpay ? "可以修，先砍价" : "可以放心修",
    pending: "先补齐信息再决定",
  };

  $("elder-verdict-badge").textContent = badgeMap[decision.suggestion] || "核查结论";
  $("elder-device-name").textContent = depreciation
    ? `${item.category} · 已用约 ${depreciation.age_years} 年`
    : `${item.category} · 待补使用年限`;
  $("elder-verdict-word").textContent =
    headlineMap[decision.suggestion] || decision.suggestion_label;

  let plainSummary = "";
  if (decision.suggestion === "pending" || !depreciation) {
    plainSummary = decision.reason;
  } else if (decision.suggestion === "replace") {
    plainSummary = `师傅报 ${totalText}，这台${item.category}现在大概只值 ${residualText}（维修费占了 ${decision.repair_to_residual_percent}%）${overpayText}，修起来不划算。`;
  } else if (decision.suggestion === "negotiate") {
    plainSummary = `师傅报 ${totalText}，这台${item.category}大概还值 ${residualText}（占比 ${decision.repair_to_residual_percent}%）${overpayText}，建议把价格谈下来再修。`;
  } else if (isRepairWithOverpay) {
    plainSummary = `总体划算可以修，但其中有项目比参考价高出约 ${formatMoney(overpayVal)}，先砍价再修（师傅报 ${totalText}，这台${item.category}大概还值 ${residualText}，占比 ${decision.repair_to_residual_percent}%）。`;
  } else {
    plainSummary = `师傅报 ${totalText}，这台${item.category}大概还值 ${residualText}（占比 ${decision.repair_to_residual_percent}%），价格在参考范围内，可以修。`;
  }
  $("elder-plain-summary").textContent = plainSummary;

  $("elder-kpi-quote").textContent = totalText;
  $("elder-kpi-residual").textContent = residualText;
  $("elder-kpi-overpay").textContent = overpayVal > 0 ? formatMoney(overpayVal) : "未超参考上限";
  $("elder-kpi-overpay-box").classList.toggle("has-overpay", overpayVal > 0);

  const calmBox = $("elder-calm-box");
  const showCalm = decision.suggestion !== "repair" || overpayVal > 0;
  if (calmBox) calmBox.classList.toggle("hidden", !showCalm);

  const flagged = (quote_items || []).filter((qi) => qi.verdict === "suspicious");
  const abBox = $("elder-abnormal-box");
  const abList = $("elder-abnormal-list");
  if (abBox && abList) {
    if (flagged.length > 0) {
      abList.innerHTML = flagged
        .map((qi) => {
          const refRange = qi.ref_range
            ? `常见价 ${formatMoney(qi.ref_range.low)}–${formatMoney(qi.ref_range.high)}`
            : "偏高";
          const over = Number(qi.overpay || 0) > 0 ? `，高出约 ${formatMoney(qi.overpay)}` : "";
          return `<li><strong>${escapeHtml(qi.name)}</strong>：师傅报 <strong class="num">${formatMoney(qi.amount)}</strong>（${refRange}${over}）</li>`;
        })
        .join("");
      abBox.classList.remove("hidden");
    } else {
      abList.innerHTML = "";
      abBox.classList.add("hidden");
    }
  }
}

export function openBigCardModal(customQuestions = null) {
  let list = Array.isArray(customQuestions) && customQuestions.length ? customQuestions : [];
  if (!list.length && state.assessment) {
    list = (state.assessment.negotiate_questions || []).slice(0, 4);
  }
  if (!list.length) {
    list = ["师傅，麻烦把材料费和人工费分开写清楚，再告诉我保修多久好吗？"];
  }
  state.bigCardQuestions = list;
  state.bigCardIndex = 0;
  renderBigCard();
  const modal = $("bigcard-modal");
  if (modal) modal.classList.remove("hidden");
}

export function renderBigCard() {
  const total = state.bigCardQuestions.length;
  const text = state.bigCardQuestions[state.bigCardIndex] || "";
  const counter = $("bigcard-counter");
  if (counter) counter.textContent = `第 ${state.bigCardIndex + 1} / ${total} 句`;
  const textEl = $("bigcard-text");
  if (textEl) textEl.textContent = text;
  const nextBtn = $("btn-bigcard-next");
  if (nextBtn) nextBtn.classList.toggle("hidden", total <= 1);
}

export function closeBigCardModal() {
  const modal = $("bigcard-modal");
  if (modal) modal.classList.add("hidden");
}

export function stopSpeaking() {
  if ("speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
  const player = $("tts-player");
  if (player) player.classList.add("hidden");
  const label = $("btn-speak-label");
  if (label) label.textContent = "语音朗读";
  const elderLabel = $("btn-elder-speak-label");
  if (elderLabel) elderLabel.textContent = "大声读给我听";
}

export function speakText(text, slow = false) {
  if (!("speechSynthesis" in window)) {
    showToast("当前浏览器暂不支持语音朗读，请直接阅读大字文字");
    return;
  }
  const clean = String(text || "").trim();
  if (!clean) return;
  window.speechSynthesis.cancel();
  state.ttsText = clean;
  state.ttsSlow = Boolean(slow);

  const utter = new SpeechSynthesisUtterance(clean.replaceAll("¥", "人民币"));
  utter.lang = "zh-CN";
  utter.rate = state.ttsSlow ? 0.76 : 0.96;

  const player = $("tts-player");
  const statusLbl = $("tts-status-label");
  const pauseBtn = $("btn-tts-pause");
  const speedBtn = $("btn-tts-speed");
  if (statusLbl) statusLbl.textContent = state.ttsSlow ? "慢速朗读中" : "正在朗读";
  if (pauseBtn) pauseBtn.textContent = "暂停";
  if (speedBtn) speedBtn.textContent = state.ttsSlow ? "正常语速" : "慢速";
  if (player) player.classList.remove("hidden");

  utter.onend = () => {
    if (!window.speechSynthesis.speaking) stopSpeaking();
  };
  utter.onerror = (e) => {
    if (!["interrupted", "canceled"].includes(e.error)) {
      stopSpeaking();
    }
  };
  window.speechSynthesis.speak(utter);
}
