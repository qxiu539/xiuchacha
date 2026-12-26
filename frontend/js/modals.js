import {
  state,
  hooks,
  FEEDBACK_STORAGE_KEY,
  LEGACY_FEEDBACK_KEY,
  REPAIR_TERMS,
  UNIT_OPTIONS,
  CITY_TIERS,
  $,
  formatMoney,
  escapeHtml,
  showToast,
  yearsAgoISO,
  findMatchedTermKey,
  copyWithFeedback,
  isDiscountName,
} from "./state.js";
import {
  fetchReferences,
  fetchRecords,
  deleteRecordById,
  postSimulate,
  postChat,
  fetchFeedback,
  postFeedback,
  postAssess,
} from "./api.js";
import { openBigCardModal, speakText, stopSpeaking } from "./elder.js";
import { setFamilyModalTab } from "./poster.js";

// ==================== V2 模块 A：独立修换试算器 (/api/simulate) ====================

export function openSimModal() {
  if (!state.assessment) {
    showToast("请先完成一次核价");
    return;
  }
  const { decision, depreciation, replace_reference } = state.assessment;
  if (state.assessment.needs_manual_review || !depreciation || decision.total_quote_amount === null) {
    showToast("请先补齐报价金额、使用年限和买价后再试算");
    return;
  }
  const rr = replace_reference || { low: 2000, high: 4000 };
  if (!state.sim) {
    state.sim = {
      repair: Number(decision.total_quote_amount),
      age: Number(depreciation.age_years),
      years: Math.max(1, Number(depreciation.remaining_years || 1)),
      new: Math.round((rr.low + rr.high) / 2),
      recovery: 0,
      subsidy: 0,
      life: Number(depreciation.expected_life_years || 10),
    };
  }
  renderSimControls();
  $("sim-modal").classList.remove("hidden");
  runSimulation();
}

export function closeSimModal() {
  $("sim-modal").classList.add("hidden");
}

export function renderSimControls() {
  const s = state.sim;
  const controls = [
    { key: "repair", label: "维修报价（元）", max: Math.max(2000, Math.round(s.repair * 2)), min: 0, step: 10 },
    { key: "age", label: "已使用年数", max: 30, min: 0, step: 0.5 },
    { key: "years", label: "修后预计再用（年）", max: 15, min: 0.5, step: 0.5 },
    { key: "new", label: "同类新机价（元）", max: 10000, min: 100, step: 50 },
    { key: "recovery", label: "旧机回收抵扣（元）", max: 3000, min: 0, step: 50 },
    { key: "subsidy", label: "换新实际补贴（元）", max: 2000, min: 0, step: 50 },
    { key: "life", label: "新机预期寿命（年）", max: 0, min: 1, step: 0.5 },
  ];
  const grid = $("sim-controls-grid");
  grid.innerHTML = controls
    .map(
      (c) => `
      <div class="sim-control-item">
        <label for="sim-num-${c.key}">${c.label}</label>
        <input type="number" id="sim-num-${c.key}" data-sim-num="${c.key}" value="${s[c.key]}" min="${c.min}" step="${c.step}" inputmode="decimal" />
        ${
          c.max > 0
            ? `<input type="range" id="sim-rng-${c.key}" data-sim-rng="${c.key}" value="${s[c.key]}" min="${c.min}" max="${c.max}" step="${c.step}" aria-label="调整${c.label}" />`
            : ""
        }
      </div>
    `
    )
    .join("");

  grid.querySelectorAll("[data-sim-num], [data-sim-rng]").forEach((inp) => {
    inp.addEventListener("input", (e) => {
      const key = e.target.dataset.simNum || e.target.dataset.simRng;
      const val = parseFloat(e.target.value);
      if (!Number.isFinite(val) || val < 0) return;
      state.sim[key] = val;
      if (e.target.dataset.simNum && $(`sim-rng-${key}`)) $(`sim-rng-${key}`).value = val;
      if (e.target.dataset.simRng && $(`sim-num-${key}`)) $(`sim-num-${key}`).value = val;
      runSimulation();
    });
  });
}

export async function runSimulation() {
  const box = $("sim-result-box");
  const reqId = ++state.simSerial;
  const s = state.sim;
  if (!s || !state.assessment || !state.assessment.depreciation) return;

  try {
    const dep = state.assessment.depreciation;
    const purchaseDate =
      Math.abs(s.age - dep.age_years) < 0.05 ? state.assessment.item.purchase_date : yearsAgoISO(s.age);
    const { ok, data: res } = await postSimulate({
      item: {
        ...state.assessment.item,
        purchase_date: purchaseDate,
      },
      repair: s.repair,
      years: Math.max(0.1, s.years),
      new: Math.max(1, s.new),
      recovery: s.recovery,
      subsidy: s.subsidy,
      life: Math.max(0.5, s.life),
    });
    if (reqId !== state.simSerial) return;
    if (!ok) {
      box.textContent = (res && res.detail) || "请检查输入参数（回收与补贴合计不可超过新机价）";
      return;
    }

    const d = res.decision;
    const maxBar = Math.max(1, res.repair, res.replace);
    const diff = res.repair - res.replace;
    const cheaperText =
      Math.abs(diff) < 0.01
        ? "两种方案年均花费基本持平"
        : `${diff < 0 ? "维修" : "换新"}每年少花 ${formatMoney(Math.abs(diff))}`;
    const conflict = (diff > 0 && d.suggestion === "repair") || (diff < 0 && d.suggestion === "replace");
    const balanceText =
      res.balance !== null && res.balance > 0
        ? `修好后再用约 <strong class="num">${res.balance}</strong> 年，年均花费就与换新打平。`
        : "";

    box.innerHTML = `
      <div class="sim-verdict-row">
        <strong class="sim-verdict-title tone-${escapeHtml(d.suggestion)}">${escapeHtml(d.suggestion_label)}（规则 ${escapeHtml(d.rule_id)}）</strong>
        <span class="num">残值 ${formatMoney(res.dep.residual_value)} · 占比 ${d.repair_to_residual_percent}%</span>
      </div>
      <div class="sim-bars">
        <div class="sim-bar-row">
          <span>维修 / 年</span>
          <div class="sim-bar-track"><div class="sim-bar-fill is-repair" style="width:${Math.min(100, (res.repair / maxBar) * 100).toFixed(1)}%"></div></div>
          <strong class="num">${formatMoney(res.repair)}</strong>
        </div>
        <div class="sim-bar-row">
          <span>换新 / 年</span>
          <div class="sim-bar-track"><div class="sim-bar-fill is-replace" style="width:${Math.min(100, (res.replace / maxBar) * 100).toFixed(1)}%"></div></div>
          <strong class="num">${formatMoney(res.replace)}</strong>
        </div>
      </div>
      <p style="margin:0;font-size:13.5px;">${cheaperText}。扣掉回收与补贴后换新净支出 <strong class="num">${formatMoney(res.net)}</strong>。${balanceText}</p>
      ${
        conflict
          ? `<div class="sim-conflict-note">口径说明：上方结论按「维修报价占当前残值比例」触发；下方柱状图按「假设修后可用年数」平摊年均花费，可调低修后可用年数对比。</div>`
          : ""
      }
    `;
  } catch (err) {
    if (reqId === state.simSerial) {
      box.textContent = (err && err.message) || "请检查输入参数（回收与补贴合计不可超过新机价）";
    }
  }
}

// ==================== V2 模块 B：帮我砍价三语气弹窗 (/api/chat) ====================

export function openChatModal(prefillText = "") {
  if (!state.assessment) {
    showToast("请先完成一次核价");
    return;
  }
  const chatHint = $("chat-mode-hint");
  if (chatHint) {
    const canOnline = !state.demoMode && state.aiConfigured && !state.isDemoCase;
    chatHint.textContent = canOnline
      ? "已启用在线 AI 语气改写（发送报价摘要与对话，禁止编造金额）；异常自动回退离线模板"
      : "离线规则模板 · 结合本单参考区间与风险提示生成，断网可用";
  }
  renderChatHistory();
  $("chat-modal").classList.remove("hidden");
  const inp = $("chat-question-input");
  if (prefillText) inp.value = prefillText;
  inp.focus();
}

export function closeChatModal() {
  $("chat-modal").classList.add("hidden");
}

export function renderChatHistory() {
  const box = $("chat-history-box");
  if (!state.chatHistory.length) {
    box.innerHTML = `<div class="empty-chat-hint">输入师傅的原话（如“加氟就得 800 块”或“配件不包修”），或点下方快捷说辞 /「试一句」生成可直接照读的回应。</div>`;
    return;
  }
  box.innerHTML = state.chatHistory
    .map(
      (turn, idx) => `
      <article class="chat-turn">
        <div class="chat-turn-q">问：${escapeHtml(turn.text)}</div>
        <div class="chat-turn-meta">${escapeHtml(turn.mode)} · ${escapeHtml(turn.tone)} · ${escapeHtml(turn.analysis)}</div>
        <p class="chat-turn-reply">${escapeHtml(turn.reply)}</p>
        <div class="chat-turn-next">下一步建议：${escapeHtml(turn.next)}</div>
        <div class="chat-turn-actions">
          <button type="button" class="btn btn-outline btn-xs" data-chat-copy="${idx}">复制</button>
          <button type="button" class="btn btn-outline btn-xs" data-chat-speak="${idx}">朗读</button>
          <button type="button" class="btn btn-outline btn-xs" data-chat-big="${idx}">大字给师傅看</button>
          <button type="button" class="btn btn-ghost btn-xs" data-chat-again="${idx}">换语气重来</button>
        </div>
      </article>
    `
    )
    .join("");
  box.scrollTop = box.scrollHeight;

  box.querySelectorAll("[data-chat-copy]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      const turn = state.chatHistory[Number(e.currentTarget.dataset.chatCopy)];
      if (turn) copyWithFeedback(turn.reply, e.currentTarget);
    });
  });
  box.querySelectorAll("[data-chat-speak]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      const turn = state.chatHistory[Number(e.currentTarget.dataset.chatSpeak)];
      if (turn) speakText(turn.reply, state.elderMode);
    });
  });
  box.querySelectorAll("[data-chat-big]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      const turn = state.chatHistory[Number(e.currentTarget.dataset.chatBig)];
      if (turn) openBigCardModal([turn.reply]);
    });
  });
  box.querySelectorAll("[data-chat-again]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      const turn = state.chatHistory[Number(e.currentTarget.dataset.chatAgain)];
      if (turn) sendChatQuestion(turn.text);
    });
  });
}

export async function sendChatQuestion(rawText) {
  const text = String(rawText || "").trim();
  if (!text) {
    showToast("请先输入师傅的原话或你的追问");
    return;
  }
  if (!state.assessment) return;

  const sendBtn = $("btn-chat-send");
  const inp = $("chat-question-input");
  sendBtn.disabled = true;
  inp.disabled = true;

  const lines = (state.assessment.quote_items || [])
    .filter((q) => q.verdict !== "discount")
    .map((q) => {
      const risk = (state.assessment.risks || []).find((r) => (r.names || []).includes(q.name));
      return {
        name: q.name,
        amount: q.amount,
        basis: q.ref_range
          ? `${q.name}（参考 ${formatMoney(q.ref_range.low)}–${formatMoney(q.ref_range.high)}）`
          : `${q.name} · ${q.reason}`,
        ask: risk ? risk.ask : "请确认总价、人工费和保修期。",
      };
    });

  try {
    const { ok, data: res } = await postChat({
      text,
      tone: state.chatTone,
      history: state.chatHistory.slice(-4).flatMap((t) => [t.text, t.reply]),
      category: state.assessment.item.category,
      lines,
      context: [
        state.assessment.item.category,
        state.assessment.depreciation ? `${state.assessment.depreciation.age_years}年` : "",
        state.assessment.decision.reason,
      ]
        .filter(Boolean)
        .join(" · "),
      online: !state.demoMode && state.aiConfigured && !state.isDemoCase,
    });
    if (!ok) {
      showToast((res && res.detail) || "生成回复失败");
      return;
    }
    state.chatHistory.push({ text, tone: state.chatTone, ...res });
    inp.value = "";
    renderChatHistory();
  } catch (err) {
    showToast((err && err.message) || "生成回复失败，请检查本地服务");
  } finally {
    sendBtn.disabled = false;
    inp.disabled = false;
    inp.focus();
  }
}

// ==================== V2 模块 C：租房维修助手 ====================

export function openRentModal() {
  $("rent-tenancy").value = state.rent.tenancy;
  $("rent-ownership").value = state.rent.ownership;
  $("rent-damage").value = state.rent.damage;
  $("rent-contract").value = state.rent.contract;
  $("rent-covered").value = state.rent.covered;
  $("rent-notified").value = state.rent.notified;
  $("rent-style").value = state.rent.style;
  $("rent-income").value = state.rent.income;
  $("rent-budget").value = state.rent.budget;
  updateRentAdvice();
  $("rent-modal").classList.remove("hidden");
}

export function closeRentModal() {
  $("rent-modal").classList.add("hidden");
}

export function updateRentAdvice() {
  state.rent = {
    tenancy: $("rent-tenancy").value,
    ownership: $("rent-ownership").value,
    damage: $("rent-damage").value,
    contract: $("rent-contract").value,
    covered: $("rent-covered").value,
    notified: $("rent-notified").value,
    style: $("rent-style").value,
    income: $("rent-income").value,
    budget: $("rent-budget").value,
  };
  const a = state.rent;
  const p = state.assessment ? state.assessment.decision.total_quote_amount : null;
  const cat = state.assessment ? state.assessment.item.category : "家电";

  let conclusion = "";
  if (a.tenancy === "自有") conclusion = "自有住房，优先核对原厂或延保保修范围。";
  else if (a.ownership === "自己") conclusion = "自有购买的家电，通常需自行安排维修并承担费用。";
  else if (a.ownership !== "房东" || a.damage === "待检测") conclusion = "信息不足，建议先与房东核实家电归属及上门检测原因。";
  else if (a.damage === "可能人为") conclusion = "若确属人为损坏可能需租客承担，建议与房东共同确认检测结果后再定。";
  else if (a.contract === "租客承担") conclusion = "合同虽约定租客承担，但自然老化仍建议先与房东沟通协商分摊。";
  else conclusion = "房东配属家电正常使用损耗，通常由房东承担维修责任，建议提前沟通确认。";

  if (a.covered === "在保") conclusion += " 设备仍在保修期内，优先联系品牌官方售后。";
  if (a.notified === "还没有") conclusion += " 施工前请先发消息通知房东。";

  const prefixMap = {
    礼貌沟通: "房东您好，麻烦您帮忙看一下，",
    简洁直接: "您好，",
    正式确认: "您好，为便于双方留存记录，现同步以下家电维修事项：",
  };
  const moneyText = p !== null && p !== undefined ? `师傅目前报价 ${formatMoney(p)}` : "目前正待师傅上门检测报价";
  const msg = `${prefixMap[a.style] || ""}出租屋里的${cat}出现故障需要检修，${moneyText}。麻烦您确认一下由谁安排维修、费用如何承担以及是否需要我先垫付，谢谢！`;
  state.rentLastMessage = msg;

  const ratios = [];
  if (p !== null && Number(a.income) > 0) {
    ratios.push(`占月收入 ${((p / Number(a.income)) * 100).toFixed(1)}%`);
  }
  if (p !== null && Number(a.budget) > 0) {
    const over = p - Number(a.budget);
    ratios.push(`占维修预算 ${((p / Number(a.budget)) * 100).toFixed(1)}%${over > 0 ? `（超预算 ${formatMoney(over)}）` : ""}`);
  }

  $("rent-advice-box").innerHTML = `
    <div class="rent-conclusion">${escapeHtml(conclusion)}</div>
    ${ratios.length ? `<div class="rent-ratio-line num">${escapeHtml(ratios.join(" · "))}</div>` : ""}
    <div class="rent-msg-box">${escapeHtml(msg)}</div>
    <p class="rent-steps-note">留证四步：故障拍照留证 → 微信确认承担方与垫付方式 → 核对分项明细 → 保存收据与保修凭证（建议仅供参考，请结合租赁合同与当地规定）。</p>
  `;

  const banner = $("rent-context-banner");
  const textEl = $("rent-context-text");
  if (banner && textEl) {
    if (state.activeScenario === "rent" && state.assessment) {
      const total = state.assessment.decision.total_quote_amount;
      const income = Number(state.rent.income) || 4000;
      const pctText = total != null && income > 0 ? `，占月收入 ${((total / income) * 100).toFixed(1)}%` : "";
      textEl.textContent = `当前租房场景报价 ${formatMoney(total)}${pctText}（按月收入 ${formatMoney(income)} 测算）。正常使用损耗建议先联系房东确认承担方，再决定是否施工。`;
      banner.classList.remove("hidden");
    } else {
      banner.classList.add("hidden");
    }
  }
}

// ==================== V2 模块 D：维修术语大白话词典 ====================

export function openGlossaryModal(focusName = "") {
  const entries = Object.entries(REPAIR_TERMS);
  const matchedKey = findMatchedTermKey(focusName);
  const hl = $("glossary-highlight");
  if (matchedKey) {
    hl.innerHTML = `<div class="alert-body"><strong>${escapeHtml(matchedKey)}</strong><p>${escapeHtml(REPAIR_TERMS[matchedKey])}</p></div>`;
    hl.classList.remove("hidden");
  } else if (focusName) {
    hl.innerHTML = `<div class="alert-body"><strong>未收录「${escapeHtml(focusName)}」</strong><p>可直接请师傅用大白话说明这项做什么用、更换前后对比及计费方式。</p></div>`;
    hl.classList.remove("hidden");
  } else {
    hl.classList.add("hidden");
  }

  $("glossary-list").innerHTML = entries
    .map(
      ([k, v]) => `
      <details class="glossary-item" ${k === matchedKey ? "open" : ""}>
        <summary>${escapeHtml(k)}</summary>
        <p>${escapeHtml(v)}</p>
      </details>
    `
    )
    .join("");
  $("glossary-modal").classList.remove("hidden");
}

export function closeGlossaryModal() {
  $("glossary-modal").classList.add("hidden");
}

// ==================== 家人摘要与核价长图弹窗 ====================

export function openFamilyModal() {
  if (!state.assessment || !state.assessment.family_summary) {
    showToast("请先完成一次核价评估");
    return;
  }
  $("family-summary-text").textContent = state.assessment.family_summary;
  const speakBtn = $("btn-speak-summary");
  if (speakBtn) speakBtn.classList.toggle("hidden", !("speechSynthesis" in window));
  stopSpeaking();
  setFamilyModalTab("text");
  $("family-modal").classList.remove("hidden");
  $("btn-copy-family-summary").focus();
}

export function closeFamilyModal() {
  stopSpeaking();
  $("family-modal").classList.add("hidden");
}

// ==================== 参考价目表弹窗 ====================

export async function openReferencesModal() {
  $("references-modal").classList.remove("hidden");
  renderRefFilters();
  await loadReferencesTable(state.refFilter === "全部" ? "" : state.refFilter);
  $("btn-close-references").focus();
}

export function closeReferencesModal() {
  $("references-modal").classList.add("hidden");
}

export function renderRefFilters() {
  const bar = $("ref-filter-bar");
  bar.innerHTML = "";
  ["全部", ...state.categories].forEach((cat) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.role = "tab";
    btn.setAttribute("aria-selected", state.refFilter === cat ? "true" : "false");
    btn.className = `filter-tab ${state.refFilter === cat ? "active" : ""}`;
    btn.textContent = cat;
    btn.addEventListener("click", () => {
      state.refFilter = cat;
      renderRefFilters();
      loadReferencesTable(cat === "全部" ? "" : cat);
    });
    bar.appendChild(btn);
  });
}

export async function loadReferencesTable(category) {
  const tbody = $("ref-table-tbody");
  const subtitle = $("ref-modal-subtitle");
  tbody.innerHTML = `<tr><td colspan="5">正在加载参考价目表…</td></tr>`;

  const tierKey = state.cityTier && CITY_TIERS[state.cityTier] ? state.cityTier : "new_tier1";
  const tierInfo = CITY_TIERS[tierKey] || { factor: 1.0, label: "新一线/省会（1.0× 基准）" };
  const isScaled = tierKey !== "new_tier1" && tierInfo.factor !== 1;

  if (subtitle) {
    subtitle.textContent = isScaled
      ? `当前按「${tierInfo.label}」系数 ×${tierInfo.factor} 估算显示（由新一线基准区间等比缩放，非独立实采价）`
      : "共 45 条演示参考价，逐条标注计价单位、含工时范围与更新日期，未独立核实";
  }

  try {
    const rows = await fetchReferences(category || "");
    tbody.innerHTML = rows
      .map((r) => {
        const low = isScaled ? Math.round(Number(r.low) * tierInfo.factor) : r.low;
        const high = isScaled ? Math.round(Number(r.high) * tierInfo.factor) : r.high;
        const scaledHint = isScaled
          ? `<div class="alias-sub">基准 ${formatMoney(r.low)}–${formatMoney(r.high)} · 按档位估算</div>`
          : "";
        return `
          <tr>
            <td><span class="tag tag-neutral">${escapeHtml(r.category)}</span></td>
            <td>
              <strong>${escapeHtml(r.item_alias.split(",")[0])}</strong>
              <div class="alias-sub">匹配别名：${escapeHtml(r.item_alias)}</div>
            </td>
            <td class="col-num num">
              <strong>${formatMoney(low)}–${formatMoney(high)}</strong>
              <div class="alias-sub">/ ${escapeHtml(r.unit || "次")}</div>
              ${scaledHint}
            </td>
            <td>
              <div>${escapeHtml(r.basis)}</div>
              <div class="alias-sub">${escapeHtml(r.scope || "")} · ${escapeHtml(r.status || "演示参考")}</div>
            </td>
            <td class="num">${escapeHtml(r.updated_at)}</td>
          </tr>`;
      })
      .join("");
  } catch {
    tbody.innerHTML = `<tr><td colspan="5">参考价目表加载失败</td></tr>`;
  }
}

// ==================== 历史记录 ====================

export async function loadRecords() {
  const container = $("records-list");
  try {
    const records = await fetchRecords();
    if (!records.length) {
      container.innerHTML = `<div class="empty-ledger">还没有评估记录。点上方任意样例单体验，或上传/录入真实报价单后保存留档。</div>`;
      return;
    }
    container.innerHTML = "";
    records.forEach((rec) => {
      const item = document.createElement("div");
      item.className = "record-item";
      const isConfirming = state.pendingDeleteId === rec.id;

      item.innerHTML = `
        <button type="button" class="record-open-btn" data-open-id="${rec.id}">
          <span class="record-title-line">
            <span class="record-name">${escapeHtml(rec.item_name)}</span>
            <span class="tag tag-neutral">${escapeHtml(rec.category)}</span>
            <span class="tag tag-${escapeHtml(rec.suggestion)}">${escapeHtml(rec.suggestion_label)}</span>
            <span class="rule-chip num">${escapeHtml(rec.rule_id)}</span>
          </span>
          <span class="record-sub-line num">
            报价 ${formatMoney(rec.total_amount)} · 残值 ${formatMoney(rec.residual_value)}（${rec.repair_to_residual_percent}%）${
              rec.estimated_overpay > 0 ? ` · 超标 ${formatMoney(rec.estimated_overpay)}` : ""
            } · ${escapeHtml(rec.created_at)}
          </span>
        </button>
        <div class="record-actions">
          ${
            isConfirming
              ? `<button type="button" class="btn-delete-confirm" data-confirm-delete="${rec.id}">确认删除</button>`
              : `<button type="button" class="btn-icon" data-arm-delete="${rec.id}" aria-label="删除「${escapeHtml(rec.item_name)}」记录">
                   <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                     <polyline points="3 6 5 6 21 6"/>
                     <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>
                     <path d="M10 11v6"/><path d="M14 11v6"/>
                     <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>
                   </svg>
                 </button>`
          }
        </div>
      `;

      item.querySelector("[data-open-id]").addEventListener("click", () => {
        if (hooks.openRecord) hooks.openRecord(rec.id);
      });
      const armBtn = item.querySelector("[data-arm-delete]");
      if (armBtn) {
        armBtn.addEventListener("click", () => {
          state.pendingDeleteId = rec.id;
          clearTimeout(state.pendingDeleteTimer);
          state.pendingDeleteTimer = setTimeout(() => {
            state.pendingDeleteId = null;
            loadRecords();
          }, 3500);
          loadRecords();
        });
      }
      const confirmBtn = item.querySelector("[data-confirm-delete]");
      if (confirmBtn) {
        confirmBtn.addEventListener("click", async () => {
          state.pendingDeleteId = null;
          clearTimeout(state.pendingDeleteTimer);
          await deleteRecordById(rec.id);
          localStorage.removeItem(`xiuchacha_checks_${rec.id}`);
          showToast("记录及独占原图已清理");
          loadRecords();
        });
      }

      container.appendChild(item);
    });
  } catch {
    container.innerHTML = `<div class="empty-ledger">无法读取历史记录，请刷新重试。</div>`;
  }
}

// ==================== 行情反馈闭环 (/api/feedback) ====================

export function syncFeedbackItemSuggestions(data) {
  const dl = $("fb-item-suggestions");
  const input = $("fb-item-name");
  if (!dl || !input) return;
  const names = (data.quote_items || []).map((qi) => qi.name).filter(Boolean);
  dl.innerHTML = names.map((n) => `<option value="${escapeHtml(n)}"></option>`).join("");
  if (!input.value && names.length > 0) {
    input.value = names.slice(0, 2).join("、");
  }
}

function loadLocalFeedbacks() {
  try {
    const raw = localStorage.getItem(FEEDBACK_STORAGE_KEY) || localStorage.getItem(LEGACY_FEEDBACK_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveLocalFeedback(entry) {
  const list = loadLocalFeedbacks();
  list.unshift(entry);
  const trimmed = list.slice(0, 30);
  try {
    localStorage.setItem(FEEDBACK_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // ignore
  }
  return trimmed;
}

export function renderLocalFeedbackSummary() {
  const list = loadLocalFeedbacks();
  const badge = $("feedback-count-badge");
  if (badge) badge.textContent = `已记录 ${list.length} 条`;
  const statsBar = $("feedback-stats-bar");
  if (statsBar && list.length === 0) {
    statsBar.classList.add("hidden");
    statsBar.innerHTML = "";
  }
  const container = $("feedback-recent-list");
  if (!container) return;
  if (list.length === 0) {
    container.classList.add("hidden");
    container.innerHTML = "";
    return;
  }
  container.classList.remove("hidden");
  container.innerHTML = list
    .slice(0, 4)
    .map(
      (fb) => `
      <div class="feedback-recent-item">
        <span><strong>${escapeHtml(fb.category)} · ${escapeHtml(fb.project || fb.item_name)}</strong>${fb.city ? `（${escapeHtml(fb.city)}）` : ""}</span>
        <span class="num">实付 ${formatMoney(fb.actual ?? fb.actual_amount)} · ${fb.synced ? "已入库" : "本地暂存"}</span>
      </div>`
    )
    .join("");
}

export async function refreshFeedbackList() {
  const badge = $("feedback-count-badge");
  const statsBar = $("feedback-stats-bar");
  const container = $("feedback-recent-list");
  const category = state.item.category || "";

  try {
    const res = await fetchFeedback({ category, limit: 8 });
    const stats = (res && res.stats) || {};
    const items = Array.isArray(res && res.items) ? res.items : [];
    const count = Number(stats.count || 0);
    const notice = (res && res.notice) || "用户自报样本，不覆盖基准参考价";

    if (badge) {
      badge.textContent = category ? `${category}样本 ${count} 条` : `已记录 ${count} 条`;
    }

    if (statsBar) {
      if (count > 0) {
        statsBar.innerHTML = `
          <div class="fb-stat-pill"><span>样本数</span><strong class="num">${count} 条</strong></div>
          <div class="fb-stat-pill"><span>实付均值</span><strong class="num">${formatMoney(stats.avg_actual, "--")}</strong></div>
          <div class="fb-stat-pill"><span>实付中位数</span><strong class="num">${formatMoney(stats.median_actual, "--")}</strong></div>
          <span class="fb-stat-notice">${escapeHtml(notice)}</span>
        `;
        statsBar.classList.remove("hidden");
      } else {
        statsBar.classList.add("hidden");
        statsBar.innerHTML = "";
      }
    }

    if (container) {
      if (items.length > 0) {
        container.classList.remove("hidden");
        container.innerHTML = items
          .map(
            (fb) => `
            <div class="feedback-recent-item">
              <span><strong>${escapeHtml(fb.category)} · ${escapeHtml(fb.project)}</strong>${fb.city ? `（${escapeHtml(fb.city)}）` : ""}${fb.result ? ` · ${escapeHtml(fb.result)}` : ""}${fb.warranty ? ` · 保修${escapeHtml(fb.warranty)}` : ""}</span>
              <span class="num">实付 ${formatMoney(fb.actual)}${fb.quoted !== null && fb.quoted !== undefined ? ` / 报 ${formatMoney(fb.quoted)}` : ""}</span>
            </div>`
          )
          .join("");
      } else {
        // 接口为空时兼容展示浏览器本地暂存
        const localList = loadLocalFeedbacks();
        if (localList.length > 0) {
          container.classList.remove("hidden");
          container.innerHTML = localList
            .slice(0, 4)
            .map(
              (fb) => `
              <div class="feedback-recent-item">
                <span><strong>${escapeHtml(fb.category)} · ${escapeHtml(fb.project || fb.item_name)}</strong>${fb.city ? `（${escapeHtml(fb.city)}）` : ""}</span>
                <span class="num">实付 ${formatMoney(fb.actual ?? fb.actual_amount)} · ${fb.synced ? "已入库" : "本地暂存"}</span>
              </div>`
            )
            .join("");
        } else {
          container.classList.add("hidden");
          container.innerHTML = "";
        }
      }
    }
  } catch {
    renderLocalFeedbackSummary();
  }
}

export async function handleFeedbackSubmit(e) {
  e.preventDefault();
  const project = String($("fb-item-name").value || "").trim();
  const city = String($("fb-city").value || "").trim();
  const actual = parseFloat($("fb-amount").value);
  const result = String($("fb-result").value || "").trim();
  const warranty = String($("fb-warranty").value || "").trim();
  const statusEl = $("feedback-status");

  if (!project || !Number.isFinite(actual) || actual < 0) {
    statusEl.textContent = "请填写维修项目和有效的实际成交金额（免费填 0）。";
    statusEl.classList.remove("hidden");
    return;
  }

  const quoted =
    state.assessment && state.assessment.decision.total_quote_amount !== null
      ? Number(state.assessment.decision.total_quote_amount)
      : actual;

  const payload = {
    category: state.item.category,
    city,
    project,
    quoted: Math.max(0, quoted),
    actual,
    result,
    warranty,
  };

  try {
    const { ok, status } = await postFeedback(payload);
    if (!ok) throw new Error(`HTTP ${status}`);
    saveLocalFeedback({ ...payload, synced: true, created_at: new Date().toLocaleDateString("zh-CN") });
    statusEl.textContent = "已提交并保存到本机 SQLite 反馈库，感谢贡献真实成交样本。";
    statusEl.classList.remove("hidden");
    $("fb-amount").value = "";
    $("fb-result").value = "";
    $("fb-warranty").value = "";
    showToast("实测成交价已入库");
    await refreshFeedbackList();
  } catch {
    saveLocalFeedback({ ...payload, synced: false, created_at: new Date().toLocaleDateString("zh-CN") });
    renderLocalFeedbackSummary();
    statusEl.textContent = "提交接口暂时不可用，已在本机浏览器暂存。";
    statusEl.classList.remove("hidden");
    showToast("已本地暂存");
  }
}

// ==================== V3 新增：同设备双报价单横向对比 ====================

function buildDefaultCompareItems() {
  const rows = (state.quoteItems || [])
    .filter((qi) => String(qi.name || "").trim() && !isDiscountName(qi.name))
    .map((qi) => ({
      name: String(qi.name).trim(),
      quantity: Number(qi.quantity) > 0 ? Number(qi.quantity) : 1,
      unit: qi.unit || "次",
      amount: "",
    }));
  if (rows.length === 0) {
    return [{ name: "", quantity: 1, unit: "次", amount: "" }];
  }
  return rows;
}

export function copyNamesToCompare() {
  state.compareItems = buildDefaultCompareItems();
  renderCompareTable();
  const firstAmt = document.querySelector('#compare-tbody input[data-cmp-field="amount"]');
  if (firstAmt) firstAmt.focus();
  showToast("已复用当前 A 店项目名称");
}

export function addCompareRow() {
  if (!Array.isArray(state.compareItems)) state.compareItems = [];
  state.compareItems.push({ name: "", quantity: 1, unit: "次", amount: "" });
  renderCompareTable();
  const names = document.querySelectorAll('#compare-tbody input[data-cmp-field="name"]');
  if (names.length) names[names.length - 1].focus();
}

export function openCompareModal() {
  if (!state.assessment) {
    showToast("请先完成一次核价评估");
    return;
  }
  state.compareItems = buildDefaultCompareItems();

  const summary = $("compare-device-summary");
  if (summary) {
    const { item, depreciation } = state.assessment;
    const tierInfo = CITY_TIERS[state.cityTier] || CITY_TIERS.new_tier1 || { label: "新一线/省会" };
    const residualText = depreciation ? formatMoney(depreciation.residual_value) : "待补资料";
    const ageText = depreciation ? `已用约 ${depreciation.age_years} 年` : "年限待补";
    summary.innerHTML = `
      <span class="compare-dev-pill"><strong>${escapeHtml(item.name || item.category)}</strong>（${escapeHtml(item.category)} · ${escapeHtml(ageText)}）</span>
      <span class="compare-dev-pill num">估算残值：<strong>${residualText}</strong></span>
      <span class="compare-dev-pill">城市档位：<strong>${escapeHtml(tierInfo.label)}</strong></span>
    `;
  }

  renderCompareTable();

  const resultGrid = $("compare-result-grid");
  if (resultGrid) {
    resultGrid.innerHTML = "";
    resultGrid.classList.add("hidden");
  }

  $("compare-modal").classList.remove("hidden");
  const firstAmt = document.querySelector('#compare-tbody input[data-cmp-field="amount"]');
  if (firstAmt) firstAmt.focus();
}

export function closeCompareModal() {
  $("compare-modal").classList.add("hidden");
}

export function renderCompareTable() {
  const tbody = $("compare-tbody");
  if (!tbody) return;
  const rows = Array.isArray(state.compareItems) && state.compareItems.length
    ? state.compareItems
    : [{ name: "", quantity: 1, unit: "次", amount: "" }];
  state.compareItems = rows;

  tbody.innerHTML = rows
    .map((row, idx) => {
      const unitList = [...new Set([...UNIT_OPTIONS, row.unit].filter(Boolean))];
      return `
        <tr>
          <td>
            <input type="text" class="cell-input" list="quote-item-suggestions" data-cmp-field="name" data-cmp-idx="${idx}" value="${escapeHtml(row.name)}" placeholder="输入 B 店项目名…" autocomplete="off" />
          </td>
          <td class="col-num">
            <input type="number" class="cell-input is-num" min="0.5" step="0.5" inputmode="decimal" data-cmp-field="quantity" data-cmp-idx="${idx}" value="${row.quantity}" autocomplete="off" />
          </td>
          <td>
            <select class="unit-mini-select compare-unit-select" data-cmp-field="unit" data-cmp-idx="${idx}" aria-label="B 店项目单位">
              ${unitList.map((u) => `<option value="${escapeHtml(u)}" ${u === (row.unit || "次") ? "selected" : ""}>${escapeHtml(u)}</option>`).join("")}
            </select>
          </td>
          <td class="col-num">
            <input type="number" class="cell-input is-num" step="10" inputmode="decimal" data-cmp-field="amount" data-cmp-idx="${idx}" value="${row.amount}" placeholder="填写金额" autocomplete="off" />
          </td>
          <td>
            <button type="button" class="btn-icon" data-cmp-remove="${idx}" aria-label="删除 B 店第 ${idx + 1} 项">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <line x1="18" y1="6" x2="6" y2="18"/>
                <line x1="6" y1="6" x2="18" y2="18"/>
              </svg>
            </button>
          </td>
        </tr>
      `;
    })
    .join("");

  tbody.querySelectorAll("[data-cmp-field]").forEach((el) => {
    const evt = el.tagName === "SELECT" ? "change" : "input";
    el.addEventListener(evt, (e) => {
      const idx = Number(e.target.dataset.cmpIdx);
      const field = e.target.dataset.cmpField;
      const target = state.compareItems[idx];
      if (!target) return;
      if (field === "quantity") {
        const q = parseFloat(e.target.value);
        target.quantity = Number.isFinite(q) && q > 0 ? q : 1;
      } else if (field === "amount") {
        target.amount = e.target.value === "" ? "" : parseFloat(e.target.value);
      } else {
        target[field] = e.target.value;
      }
    });
  });

  tbody.querySelectorAll("[data-cmp-remove]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      const idx = Number(e.currentTarget.dataset.cmpRemove);
      if (state.compareItems.length <= 1) {
        showToast("至少保留一项 B 店明细");
        return;
      }
      state.compareItems.splice(idx, 1);
      renderCompareTable();
    });
  });
}

function buildCompareCardHtml(title, data, otherTotal, isWinner) {
  const { decision, depreciation, risks = [], quote_items = [] } = data;
  const total = Number(decision.total_quote_amount ?? 0);
  const overpay = Number(decision.estimated_overpay ?? 0);
  const isPending = decision.suggestion === "pending" || !depreciation;
  const pctText = isPending ? "--" : `${decision.repair_to_residual_percent}%`;
  const diff = total - otherTotal;
  const diffText =
    otherTotal === null || !Number.isFinite(diff)
      ? ""
      : Math.abs(diff) < 0.01
      ? "两家总价持平"
      : diff < 0
      ? `比另一家低 ${formatMoney(Math.abs(diff))}`
      : `比另一家高 ${formatMoney(Math.abs(diff))}`;
  const diffClass = diff < -0.01 ? "is-cheaper" : diff > 0.01 ? "is-pricier" : "";

  const topRisks = risks.slice(0, 2);
  const risksHtml = topRisks.length
    ? `<ul class="compare-risk-list">${topRisks.map((r) => `<li>${escapeHtml(r.label)}</li>`).join("")}</ul>`
    : `<div class="compare-no-risk">未检测到明显风控疑点</div>`;

  const linesHtml = quote_items
    .map(
      (qi) => `
      <div class="compare-line-item">
        <span>${escapeHtml(qi.name)}</span>
        <span class="num">${formatMoney(qi.amount)}${qi.verdict === "suspicious" ? ' <em class="cmp-high">偏高</em>' : ""}</span>
      </div>`
    )
    .join("");

  return `
    <article class="compare-card ${isWinner ? "is-winner" : ""}">
      <div class="compare-card-head">
        <div>
          <div class="compare-card-title">
            <strong>${escapeHtml(title)}</strong>
            ${isWinner ? `<span class="tag tag-repair">相对更优</span>` : ""}
          </div>
          <span class="tag tag-${escapeHtml(decision.suggestion)}">${escapeHtml(decision.suggestion_label)}（${escapeHtml(decision.rule_id)}）</span>
        </div>
        <div class="compare-card-total">
          <strong class="num">${formatMoney(decision.total_quote_amount)}</strong>
          ${diffText ? `<span class="compare-diff ${diffClass}">${escapeHtml(diffText)}</span>` : ""}
        </div>
      </div>

      <div class="compare-stats">
        <div><span>折前超参考上限</span><strong class="num ${overpay > 0 ? "is-danger" : ""}">${formatMoney(overpay, "¥0")}</strong></div>
        <div><span>占残值比</span><strong class="num">${pctText}</strong></div>
        <div><span>风控疑点</span><strong class="num">${risks.length} 条</strong></div>
      </div>

      <div class="compare-risk-box">
        <div class="compare-sub-title">主要风险提醒</div>
        ${risksHtml}
      </div>

      <div class="compare-lines-box">
        <div class="compare-sub-title">明细概览</div>
        ${linesHtml}
      </div>
    </article>
  `;
}

export async function runDualComparison() {
  if (!state.assessment) {
    showToast("请先完成一次 A 店核价");
    return;
  }

  const validB = (state.compareItems || [])
    .filter((it) => String(it.name || "").trim().length > 0 && it.amount !== "" && it.amount !== null && Number.isFinite(Number(it.amount)))
    .map((it) => {
      const name = String(it.name).trim();
      const isDisc = isDiscountName(name);
      const rawAmt = Number(it.amount);
      const amount = isDisc ? -Math.abs(rawAmt) : rawAmt;
      const qty = Number(it.quantity) > 0 ? Number(it.quantity) : 1;
      return {
        name,
        description: "",
        quantity: qty,
        unit: String(it.unit || "次").slice(0, 8),
        unit_price: isDisc ? null : Math.max(0, Number((amount / qty).toFixed(2))),
        amount,
        confidence: 1.0,
        confirmed: true,
      };
    });

  if (validB.length === 0) {
    showToast("请至少填写一项 B 店项目名称与金额");
    return;
  }

  const badNeg = validB.find((qi) => qi.amount < 0 && !isDiscountName(qi.name));
  if (badNeg) {
    showToast(`「${badNeg.name}」为负金额，请将名称改为含「优惠/减免」或改为正数`);
    return;
  }

  const rawPrice = state.item.purchase_price;
  const purchasePrice =
    rawPrice !== "" && rawPrice !== null && Number.isFinite(Number(rawPrice)) && Number(rawPrice) > 0
      ? Number(rawPrice)
      : null;
  const rawLife = state.item.expected_life_years;
  const expectedLife =
    rawLife !== "" && rawLife !== null && Number.isFinite(Number(rawLife)) && Number(rawLife) > 0
      ? Number(rawLife)
      : null;

  const payloadItem = {
    name: String(state.item.name || state.item.category || "家用电器").trim() || "家用电器",
    category: state.item.category,
    purchase_date: state.item.purchase_date || null,
    purchase_price: purchasePrice,
    expected_life_years: expectedLife,
    repair_count: Math.max(0, parseInt(state.item.repair_count || 0, 10) || 0),
    brand_model: String(state.item.brand_model || "").trim(),
    warranty: String(state.item.warranty || "").trim(),
  };

  const runBtn = $("btn-compare-run");
  runBtn.disabled = true;
  runBtn.textContent = "正在对比…";

  try {
    const { ok, data: resB } = await postAssess({
      item: payloadItem,
      quote_items: validB,
      city_tier: state.cityTier,
      demo: true,
      save_record: false,
    });
    if (!ok) {
      showToast((resB && resB.detail) || "对比计算失败，请检查 B 店输入");
      return;
    }

    const a = state.assessment;
    const b = resB;
    const aTotal = a.decision.total_quote_amount;
    const bTotal = b.decision.total_quote_amount;
    const aOverpay = Number(a.decision.estimated_overpay || 0);
    const bOverpay = Number(b.decision.estimated_overpay || 0);
    const aRisks = (a.risks || []).length;
    const bRisks = (b.risks || []).length;

    let winner = null;
    let bannerText = "";

    const bothValid = aTotal !== null && bTotal !== null;
    if (a.decision.suggestion === "replace" && b.decision.suggestion === "replace") {
      bannerText = "两家报价均已触发「建议换新」阈值；若确实要修，请重点核实低价方案的配件来源与质保期，同时建议对比新机补贴价格。";
    } else if (bothValid && aTotal < bTotal && aRisks <= bRisks) {
      winner = "A";
      bannerText = `当前 A 店总价更低（省 ${formatMoney(bTotal - aTotal)}）且风险疑点不多于 B 店（${aRisks} 条 vs ${bRisks} 条），相对更优。`;
    } else if (bothValid && bTotal < aTotal && bRisks <= aRisks) {
      winner = "B";
      bannerText = `备选 B 店总价更低（省 ${formatMoney(aTotal - bTotal)}）且风险疑点不多于 A 店（${bRisks} 条 vs ${aRisks} 条），相对更优。`;
    } else if (bothValid && Math.abs(aTotal - bTotal) < 0.01) {
      if (aRisks < bRisks) {
        winner = "A";
        bannerText = `两家总价持平（${formatMoney(aTotal)}），但 A 店风控疑点更少（${aRisks} 条 vs ${bRisks} 条），建议优先核实 A 店。`;
      } else if (bRisks < aRisks) {
        winner = "B";
        bannerText = `两家总价持平（${formatMoney(bTotal)}），但 B 店风控疑点更少（${bRisks} 条 vs ${aRisks} 条），建议优先核实 B 店。`;
      } else {
        bannerText = `两家总价与疑点数持平（${formatMoney(aTotal)} · ${aRisks} 条提醒），可重点对比谁的质保期更长、旧件是否退还。`;
      }
    } else if (bothValid) {
      const cheaper = aTotal < bTotal ? "A 店" : "B 店";
      const safer = aRisks < bRisks ? "A 店" : "B 店";
      bannerText = `${cheaper}总价更低（差价 ${formatMoney(Math.abs(aTotal - bTotal))}），但${safer}风控疑点更少（${aRisks} 条 vs ${bRisks} 条）；建议先问清高风险项再做最终决定。`;
    } else {
      bannerText = "请先补齐 A 店待录金额，以便完成精确差价对比。";
    }

    if (aOverpay > 0 && bOverpay > 0) {
      bannerText += ` 注意：两家均存在超参考上限项目（A 店超 ${formatMoney(aOverpay)}，B 店超 ${formatMoney(bOverpay)}），建议继续议价。`;
    }

    const resultGrid = $("compare-result-grid");
    resultGrid.innerHTML = `
      <div class="compare-verdict-banner">${escapeHtml(bannerText)}</div>
      <div class="compare-grid">
        ${buildCompareCardHtml("当前 A 店报价", a, bTotal, winner === "A")}
        ${buildCompareCardHtml("备选 B 店报价", b, aTotal, winner === "B")}
      </div>
    `;
    resultGrid.classList.remove("hidden");
    resultGrid.scrollIntoView({ behavior: "smooth", block: "nearest" });
  } catch (err) {
    showToast((err && err.message) || "对比计算失败，请检查 B 店输入");
  } finally {
    runBtn.disabled = false;
    runBtn.textContent = "立即并排对比";
  }
}
