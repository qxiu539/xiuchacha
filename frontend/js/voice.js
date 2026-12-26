/**
 * Voice recognition and spoken Chinese quote parsing.
 * Imports only ./state.js to keep the ES module dependency DAG acyclic.
 */

import {
  $,
  UNIT_OPTIONS,
  escapeHtml,
  formatMoney,
  hooks,
  showToast,
  state,
  yearsAgoISO,
} from "./state.js";

function buildInferredBadgeText() {
  const { age, price } = state.spokenInferred || {};
  if (age && price) return "年限/买价暂按常见值估算，点此修改更准确";
  if (age) return "年限暂按常见值估算，点此修改更准确";
  if (price) return "买价暂按常见值估算，点此修改更准确";
  return "";
}

export function updateSpokenSourceBanner() {
  const banner = $("spoken-source-banner");
  const textEl = $("spoken-source-text");
  const fixBtn = $("btn-fix-spoken-inferred");
  const badgeEl = $("dep-inferred-badge");
  const hasInferred = Boolean(
    state.spokenSourceText &&
      state.spokenInferred &&
      (state.spokenInferred.age || state.spokenInferred.price)
  );

  if (banner && textEl) {
    if (state.spokenSourceText) {
      textEl.textContent = `原话：“${state.spokenSourceText}”。如有出入，下方数字都能直接点着修改。`;
      banner.classList.remove("hidden");
    } else {
      banner.classList.add("hidden");
    }
  }

  if (fixBtn) {
    fixBtn.classList.toggle("hidden", !hasInferred);
  }

  if (badgeEl) {
    if (hasInferred) {
      badgeEl.textContent = buildInferredBadgeText();
      badgeEl.classList.remove("hidden");
    } else {
      badgeEl.classList.add("hidden");
    }
  }
}

export function clearSpokenInferred(field = "all") {
  if (!state.spokenInferred) {
    state.spokenInferred = { age: false, price: false };
  }
  if (field === "age") {
    state.spokenInferred.age = false;
  } else if (field === "price") {
    state.spokenInferred.price = false;
  } else if (field === "all") {
    state.spokenInferred.age = false;
    state.spokenInferred.price = false;
  }
  updateSpokenSourceBanner();
}

export function chineseNumToArabic(str) {
  const digitMap = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  const unitMap = { 十: 10, 百: 100, 千: 1000, 万: 10000 };
  if (/^\d+(?:\.\d+)?$/.test(str)) return Number(str);
  if (str === "半") return 0.5;
  let total = 0;
  let current = 0;
  let lastUnit = 1;
  let hasUnit = false;
  for (let i = 0; i < str.length; i += 1) {
    const ch = str[i];
    if (ch in digitMap) {
      current = digitMap[ch];
    } else if (ch in unitMap) {
      hasUnit = true;
      const unit = unitMap[ch];
      if (current === 0 && unit === 10 && total === 0) current = 1;
      total += current * unit;
      current = 0;
      lastUnit = unit;
    }
  }
  if (current > 0) {
    if (hasUnit && lastUnit >= 100 && !str.includes("零")) total += current * (lastUnit / 10);
    else total += current;
  }
  return total;
}

export function normalizeChineseNumbers(raw) {
  let text = String(raw || "");
  text = text.replace(/([一二两三四五六七八九十])年半/g, (_, n) => `${chineseNumToArabic(n) + 0.5}年`);
  text = text.replace(/半年/g, "0.5年");

  // Mixed Arabic + Chinese shorthand (e.g. 1万2 -> 12000, 3千5 -> 3500, 3百5 -> 350)
  text = text.replace(/(\d+)\s*万\s*(\d)(?!\d|[千百十])/g, (_, a, b) =>
    String(Number(a) * 10000 + Number(b) * 1000)
  );
  text = text.replace(/(\d+)\s*千\s*(\d)(?!\d|[百十])/g, (_, a, b) =>
    String(Number(a) * 1000 + Number(b) * 100)
  );
  text = text.replace(/(\d+)\s*百\s*(\d)(?!\d|十)/g, (_, a, b) =>
    String(Number(a) * 100 + Number(b) * 10)
  );

  text = text.replace(/(\d+(?:\.\d+)?)\s*万/g, (_, n) =>
    String(Math.round(Number(n) * 10000 * 100) / 100)
  );
  text = text.replace(/(\d+(?:\.\d+)?)\s*千/g, (_, n) =>
    String(Math.round(Number(n) * 1000 * 100) / 100)
  );
  text = text.replace(/(\d+(?:\.\d+)?)\s*百/g, (_, n) =>
    String(Math.round(Number(n) * 100 * 100) / 100)
  );

  // Pure Chinese numerals
  text = text.replace(
    /([一二两三四五六七八九十百千万零〇]+)(?=\s*(?:块钱?|元|买|购|入|收|年|米|个|套|根|压|斤|组|片|台|左右|多|上下|[，,、。；;\s]|$))/g,
    (match) => {
      if (match.length === 1 && !/[一二两三四五六七八九十]/.test(match)) return match;
      const val = chineseNumToArabic(match);
      return val > 0 ? String(val) : match;
    }
  );
  return text;
}

export function parseSpokenQuote(rawText) {
  const original = String(rawText || "").trim();
  if (!original) return { ok: false, reason: "请先说出或输入师傅的口头报价" };
  const text = normalizeChineseNumbers(original);

  const categoryRules = [
    { cat: "空调", re: /空调|挂机|柜机|加氟|雪种|制冷剂|冷媒|压缩机|外机|铜管/ },
    { cat: "洗衣机", re: /洗衣机|滚筒|波轮|排水泵|排水阀|门封圈|内筒|脱水/ },
    { cat: "热水器", re: /热水器|镁棒|加热管|发热管|内胆|点火器|混水阀|安全阀|水流传感器/ },
    { cat: "冰箱", re: /冰箱|冰柜|冷柜|门封条|化霜|制冷系统/ },
    { cat: "油烟机", re: /油烟机|抽油烟机|烟机|叶轮|风轮|止逆阀|止回阀/ },
  ];
  let category = "空调";
  let categoryMatched = false;
  for (const rule of categoryRules) {
    if (rule.re.test(text)) {
      category = rule.cat;
      categoryMatched = true;
      break;
    }
  }

  const defaultPrices = { 空调: 3500, 洗衣机: 2500, 热水器: 1800, 冰箱: 3200, 油烟机: 2200 };
  const defaultNames = {
    空调: "家用空调",
    洗衣机: "家用洗衣机",
    热水器: "家用热水器",
    冰箱: "家用冰箱",
    油烟机: "厨房油烟机",
  };

  let working = text;
  let ageYears = 4;
  let inferredAge = true;
  const ageMatch = working.match(
    /(?:已经?|大概|大约|差不多)?(?:用了|使用|买了|买来|用了快|快)\s*(\d+(?:\.\d+)?)\s*年(?:多|左右)?/
  );
  if (ageMatch) {
    const parsedAge = parseFloat(ageMatch[1]);
    if (Number.isFinite(parsedAge) && parsedAge > 0 && parsedAge <= 30) {
      ageYears = parsedAge;
      inferredAge = false;
    }
    working = working.replace(ageMatch[0], "，");
  }

  let purchasePrice = defaultPrices[category] || 2500;
  let inferredPrice = true;
  for (const re of [
    /(?:当年|原价|买的时候|买成|花了|购入|新机|买价)\s*(?:大概|大约|差不多|花了)?\s*(\d+(?:\.\d+)?)\s*(?:块钱?|元)?(?:买的|购入|入手)?/,
    /(\d+(?:\.\d+)?)\s*(?:块钱?|元)?\s*(?:买的|购入|入手)/,
  ]) {
    const m = working.match(re);
    if (m) {
      const val = parseFloat(m[1]);
      if (Number.isFinite(val) && val >= 200) {
        purchasePrice = val;
        inferredPrice = false;
        working = working.replace(m[0], "，");
        break;
      }
    }
  }

  const splitAfterMaster = working.split(/师傅(?:口头)?(?:说|报|报价|开口|要价|让|收)?[：:，,\s]*/);
  const itemSource = splitAfterMaster.length > 1 ? splitAfterMaster.slice(1).join("，") : working;
  const rawSegments = itemSource
    .split(/[，,、。；;！!\n]+|(?:以及|加上|再加|还有|另外|再加上)/)
    .map((s) => s.trim())
    .filter(Boolean);

  const items = [];
  let fallbackTotal = null;

  rawSegments.forEach((seg) => {
    if (/^(?:修|家里|我家|我这台)?(?:空调|洗衣机|热水器|冰箱|油烟机)$/.test(seg)) return;

    const isDiscountSeg =
      /(?:优惠|少收|减免|立减|抹零|便宜了|打了折)/.test(seg) ||
      (/抵扣/.test(seg) && !/可抵扣/.test(seg));

    if (isDiscountSeg) {
      const discMatches = [...seg.matchAll(/(\d+(?:\.\d+)?)\s*(?:块钱?|元)?/g)];
      if (discMatches.length > 0) {
        const lastDisc = discMatches[discMatches.length - 1];
        const discAmount = parseFloat(lastDisc[1]);
        if (Number.isFinite(discAmount) && discAmount > 0) {
          items.push({
            name: "优惠减免",
            description: seg,
            quantity: 1,
            unit: "次",
            unit_price: "",
            amount: -Math.abs(discAmount),
            confidence: 1.0,
            confirmed: true,
            lastEdited: "amount",
          });
          return;
        }
      }
    }

    const isSummaryTotal = /^(?:一共|总共|合计|总计|共要|总共要|一共要|全部|总价)/.test(seg);
    let quantity = 1;
    let unit = "次";
    let unitNote = "";
    let cleanedSeg = seg;
    const qtyMatch = cleanedSeg.match(/(\d+(?:\.\d+)?)\s*(米|个|套|根|件|台)/);
    if (qtyMatch) {
      const qVal = parseFloat(qtyMatch[1]);
      if (Number.isFinite(qVal) && qVal > 0 && qVal <= 50) {
        quantity = qVal;
        unit = UNIT_OPTIONS.includes(qtyMatch[2]) ? qtyMatch[2] : "次";
        unitNote = `${qVal}${qtyMatch[2]}`;
        cleanedSeg = cleanedSeg.replace(qtyMatch[0], " ");
      }
    }

    const numMatches = [...cleanedSeg.matchAll(/(\d+(?:\.\d+)?)\s*(?:块钱?|元)?/g)];
    if (numMatches.length === 0) return;
    const lastNum = numMatches[numMatches.length - 1];
    const amount = parseFloat(lastNum[1]);
    if (!Number.isFinite(amount) || amount <= 0) return;

    if (isSummaryTotal) {
      fallbackTotal = amount;
      return;
    }

    let namePart = cleanedSeg
      .slice(0, lastNum.index)
      .replace(/(?:收了?|要了?|报了?|报价|大约|大概|差不多|一共|总共|¥|￥|是|为|价格|费用)$/g, "")
      .replace(/^(?:师傅口头说|师傅说|他说|说要|需要|帮我|给我|还有|再|把|修|家里|我家|这台)/g, "")
      .replace(/^(?:空调|洗衣机|热水器|冰箱|油烟机)(?:要|说|需要)?/, "")
      .trim();

    if (!namePart) namePart = "维修项目";
    items.push({
      name: namePart,
      description: unitNote ? `口头报价 · ${unitNote}` : "口头报价",
      quantity,
      unit,
      unit_price: Math.round((amount / quantity) * 100) / 100,
      amount,
      confidence: 1.0,
      confirmed: true,
      lastEdited: "amount",
    });
  });

  const hasPositiveItem = items.some((it) => Number(it.amount) > 0);
  if (!hasPositiveItem && fallbackTotal) {
    items.unshift({
      name: "综合维修报价",
      description: "师傅口头总报价",
      quantity: 1,
      unit: "次",
      unit_price: fallbackTotal,
      amount: fallbackTotal,
      confidence: 0.9,
      confirmed: true,
      lastEdited: "amount",
    });
  }

  if (items.length === 0) {
    return { ok: false, reason: "还没听出具体金额，例如可以说「换主板800、加氟300」" };
  }

  const rawSum = items.reduce((sum, it) => sum + Number(it.amount || 0), 0);
  const totalAmount = Math.max(0, Math.round(rawSum * 100) / 100);
  return {
    ok: true,
    category,
    categoryMatched,
    itemName: defaultNames[category] || "家用电器",
    ageYears,
    inferredAge,
    purchasePrice,
    inferredPrice,
    items,
    totalAmount,
  };
}

export function updateVoiceLivePreview() {
  const textarea = $("voice-transcript");
  const preview = $("voice-live-preview");
  if (!textarea || !preview) return;
  const raw = textarea.value.trim();
  if (!raw) {
    preview.classList.add("hidden");
    preview.innerHTML = "";
    return;
  }
  const parsed = parseSpokenQuote(raw);
  preview.classList.remove("hidden");
  if (!parsed.ok) {
    preview.innerHTML = `<span>${escapeHtml(parsed.reason)}</span>`;
    return;
  }

  const priceHint = parsed.inferredPrice
    ? `按常见价 ${formatMoney(parsed.purchasePrice)} 估算`
    : `买价 ${formatMoney(parsed.purchasePrice)}`;
  const ageHint = parsed.inferredAge ? `暂按 ${parsed.ageYears} 年估算` : `已用 ${parsed.ageYears} 年`;
  const discountCount = parsed.items.filter((it) => Number(it.amount) < 0).length;
  const discountChip =
    discountCount > 0
      ? `<span class="voice-preview-chip">含 ${discountCount} 项优惠</span>`
      : "";
  const inferredChip =
    parsed.inferredAge || parsed.inferredPrice
      ? `<span class="voice-preview-chip">含估算值，可核价页修改</span>`
      : "";

  preview.innerHTML = `
    <span>已听懂：</span>
    <span class="voice-preview-chip">${escapeHtml(parsed.category)}</span>
    <span class="voice-preview-chip">${escapeHtml(ageHint)}</span>
    <span class="voice-preview-chip">${escapeHtml(priceHint)}</span>
    <span class="voice-preview-chip num">${parsed.items.length} 项 · 合计 ${formatMoney(parsed.totalAmount)}</span>
    ${discountChip}
    ${inferredChip}
  `;
}

export function stopVoiceRecording() {
  if (state.voiceRecognition) {
    try {
      state.voiceRecognition.stop();
    } catch {
      // ignore
    }
  }
  state.isListening = false;
  const btn = $("btn-voice-record");
  if (btn) {
    btn.classList.remove("is-listening");
    btn.setAttribute("aria-pressed", "false");
  }
  const lbl = $("voice-record-label");
  if (lbl) lbl.textContent = "点一下开始说话";
}

export function toggleVoiceRecording() {
  const statusEl = $("voice-status");
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRec) {
    if (statusEl) {
      statusEl.textContent = "当前浏览器暂不支持麦克风语音识别，可点下方示例或直接打字输入。";
      statusEl.classList.remove("hidden");
    }
    return;
  }
  if (state.isListening) {
    stopVoiceRecording();
    return;
  }
  if (statusEl) statusEl.classList.add("hidden");
  try {
    const rec = new SpeechRec();
    rec.lang = "zh-CN";
    rec.interimResults = true;
    rec.continuous = false;
    state.voiceRecognition = rec;
    state.isListening = true;
    const btn = $("btn-voice-record");
    if (btn) {
      btn.classList.add("is-listening");
      btn.setAttribute("aria-pressed", "true");
    }
    const lbl = $("voice-record-label");
    if (lbl) lbl.textContent = "正在听您说… 说完点一下停止";

    const textarea = $("voice-transcript");
    const baseText = textarea ? textarea.value.trim() : "";
    rec.onresult = (event) => {
      let spoken = "";
      for (let i = 0; i < event.results.length; i += 1) spoken += event.results[i][0].transcript;
      if (textarea) {
        textarea.value = baseText ? `${baseText}，${spoken}` : spoken;
      }
      updateVoiceLivePreview();
    };
    rec.onerror = (event) => {
      stopVoiceRecording();
      if (statusEl) {
        statusEl.textContent =
          event.error === "not-allowed"
            ? "未开启麦克风权限，可直接打字或点下方示例体验。"
            : "刚才没听清，可再点一次重说或直接打字。";
        statusEl.classList.remove("hidden");
      }
    };
    rec.onend = () => {
      stopVoiceRecording();
      updateVoiceLivePreview();
    };
    rec.start();
  } catch {
    stopVoiceRecording();
  }
}

/**
 * Apply spoken quote transcript to shared state and navigate to assessment.
 * Optional `onApply(parsed)` callback lets main.js sync form/table/warning UI
 * without introducing a circular import from voice.js.
 */
export function submitSpokenQuote(onApply) {
  stopVoiceRecording();
  const textarea = $("voice-transcript");
  const raw = ((textarea && textarea.value) || "").trim();
  const parsed = parseSpokenQuote(raw);
  const statusEl = $("voice-status");
  if (!parsed.ok) {
    if (statusEl) {
      statusEl.textContent = parsed.reason;
      statusEl.classList.remove("hidden");
    }
    showToast(parsed.reason);
    return;
  }
  if (statusEl) statusEl.classList.add("hidden");

  const defaultLife = state.defaultLifeYears[parsed.category] || 10;
  state.chatHistory = [];
  state.sim = null;
  state.draftChecks = [];
  state.lastEvalRowIndexMap = [];
  state.activePresetId = null;
  state.activeScenario = "";
  state.isDemoCase = false;
  state.currentRecordId = null;
  state.rawImagePath = "";
  state.parseWarning = null;
  state.assessmentWarnings = [];
  state.declaredTotalAmount = null;
  state.needsManualEntry = false;
  state.spokenSourceText = raw;
  state.spokenInferred = { age: Boolean(parsed.inferredAge), price: Boolean(parsed.inferredPrice) };

  state.item = {
    name: parsed.itemName,
    category: parsed.category,
    purchase_date: yearsAgoISO(parsed.ageYears),
    purchase_price: parsed.purchasePrice,
    expected_life_years: defaultLife,
    repair_count: 0,
    brand_model: "",
    warranty: "",
  };
  state.expandedBasisRows.clear();
  state.quoteItems = parsed.items;

  updateSpokenSourceBanner();
  if (typeof onApply === "function") {
    onApply(parsed);
  }
  hooks.switchPage("result", "#result");
  hooks.triggerAssessment(false);
  showToast(`已从口头报价提取 ${parsed.items.length} 项明细`);
}
