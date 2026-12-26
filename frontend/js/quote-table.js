/**
 * Quote items table rendering, quick item chips, datalist autocomplete,
 * unit fixes, and precise evaluation-to-row mapping.
 */

import {
  $,
  CATEGORY_COMMON_ITEMS,
  UNIT_OPTIONS,
  escapeHtml,
  findMatchedTermKey,
  formatMoney,
  hooks,
  isDiscountName,
  showToast,
  state,
} from "./state.js";

function buildEvalRowMap(evaluatedList) {
  const map = new Map();
  if (!Array.isArray(evaluatedList) || evaluatedList.length === 0) return map;
  if (
    Array.isArray(state.lastEvalRowIndexMap) &&
    state.lastEvalRowIndexMap.length === evaluatedList.length
  ) {
    state.lastEvalRowIndexMap.forEach((origIdx, evIdx) => {
      map.set(origIdx, evaluatedList[evIdx]);
    });
  } else {
    evaluatedList.forEach((ev, idx) => {
      map.set(idx, ev);
    });
  }
  return map;
}

function getFixCopperButtonHtml(idx) {
  return `<button type="button" class="unit-fix-btn" data-fix-copper-idx="${idx}">铜管按米计费 · 点此切为「米」</button>`;
}

export function syncItemNameDatalist() {
  const dl = $("quote-item-suggestions");
  if (!dl) return;
  const cat = state.item.category || "空调";
  const seen = new Set();
  const names = [];
  const pushName = (raw) => {
    const clean = String(raw || "").trim();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    names.push(clean);
  };

  const refs = state.referencesByCategory[cat];
  if (Array.isArray(refs)) {
    const allAliases = [];
    refs.forEach((ref) => {
      const aliasStr = ref && ref.item_alias ? String(ref.item_alias) : "";
      const parts = aliasStr
        .split(/[,，]/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (parts.length > 0) {
        pushName(parts[0]);
        for (let i = 1; i < parts.length; i += 1) {
          allAliases.push(parts[i]);
        }
      }
    });
    allAliases.forEach(pushName);
  }

  const common = CATEGORY_COMMON_ITEMS[cat] || [];
  common.forEach((it) => pushName(it.name));

  dl.innerHTML = names.map((n) => `<option value="${escapeHtml(n)}"></option>`).join("");
}

export function renderQuickItemChips() {
  const container = $("quote-quick-items");
  if (!container) return;
  const cat = state.item.category || "空调";
  const items = CATEGORY_COMMON_ITEMS[cat] || [];
  container.innerHTML = "";

  items.forEach((item) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "quick-item-chip";
    btn.textContent = `+ ${item.name}`;
    btn.addEventListener("click", () => {
      const resolvedUnit = item.name.includes("铜管") ? "米" : item.unit || "次";
      const emptyIdx = state.quoteItems.findIndex(
        (qi) => String(qi.name || "").trim() === ""
      );
      let targetIdx;
      if (emptyIdx >= 0) {
        const row = state.quoteItems[emptyIdx];
        row.name = item.name;
        row.unit = resolvedUnit;
        row.confidence = 1.0;
        row.confirmed = true;
        targetIdx = emptyIdx;
      } else {
        state.quoteItems.push({
          name: item.name,
          description: "",
          quantity: 1,
          unit: resolvedUnit,
          unit_price: "",
          amount: "",
          confidence: 1.0,
          confirmed: true,
          lastEdited: "amount",
        });
        targetIdx = state.quoteItems.length - 1;
      }

      state.declaredTotalAmount = null;
      state.lastEvalRowIndexMap = [];
      renderQuoteTable();
      const amtInput = document.querySelector(
        `input[data-field="amount"][data-idx="${targetIdx}"]`
      );
      if (amtInput) amtInput.focus();
      hooks.scheduleRecalculation();
    });
    container.appendChild(btn);
  });
}

export function buildRangeCellHtml(ev, amountVal, idx, qi = null) {
  const qiName = qi ? String(qi.name || "") : "";
  if (qi && qiName.includes("铜管") && qi.unit !== "米") {
    return getFixCopperButtonHtml(idx);
  }
  if (ev && ev.verdict === "discount") {
    return `<span class="tag tag-discount">整单优惠抵扣</span>`;
  }
  if (!ev || !ev.matched || !ev.ref_range) {
    if (ev && ev.reason && String(ev.reason).includes("铜管")) {
      return getFixCopperButtonHtml(idx);
    }
    return `<span class="tag tag-unknown">待核实</span>`;
  }

  const { low, high, matched_alias, basis, updated_at } = ev.ref_range;
  const amt = Number(amountVal || 0);
  const scaleMax = Math.max(high * 1.45, amt * 1.08, 1);
  const leftPct = Math.max(0, Math.min(96, (low / scaleMax) * 100));
  const widthPct = Math.max(8, Math.min(100 - leftPct, ((high - low) / scaleMax) * 100));
  const dotPct = Math.max(2, Math.min(98, (amt / scaleMax) * 100));
  const dotClass = ev.verdict === "suspicious" ? "is-suspicious" : "is-normal";
  const isExpanded = state.expandedBasisRows.has(idx);

  return `
    <div class="range-cell" title="${escapeHtml(basis)}（更新：${escapeHtml(updated_at)}）">
      <div class="range-numbers">
        <span class="range-span num">${formatMoney(low)}–${formatMoney(high)}</span>
        <span class="range-meta-right">
          <span class="range-alias">${escapeHtml(matched_alias)}</span>
          <button type="button" class="basis-toggle-btn" data-toggle-basis="${idx}" aria-expanded="${isExpanded ? "true" : "false"}">依据</button>
        </span>
      </div>
      <div class="range-meter" aria-hidden="true">
        <div class="range-band" style="left: ${leftPct.toFixed(1)}%; width: ${widthPct.toFixed(1)}%;"></div>
        ${amt > 0 ? `<div class="range-dot ${dotClass}" style="left: ${dotPct.toFixed(1)}%;"></div>` : ""}
      </div>
      <div class="range-basis-detail ${isExpanded ? "" : "hidden"}">
        ${escapeHtml(basis)}（更新：${escapeHtml(updated_at)} · 演示参考）
      </div>
    </div>
  `;
}

export function buildVerdictCellHtml(qi, ev, idx) {
  if (String(qi.name || "").trim() === "") {
    return `<div class="verdict-stack"><span class="tag tag-neutral">待填项目</span></div>`;
  }

  const isMissing = qi.amount === "" || qi.amount === null || Number.isNaN(Number(qi.amount));
  const lowConf = Number(qi.confidence) < 0.7;
  const unconfirmed = lowConf && !qi.confirmed;
  let html = "";

  if (isMissing) {
    html += `<span class="tag tag-warning">待补录金额</span>`;
  } else if (ev && ev.verdict === "discount") {
    html += `<span class="tag tag-discount">抵扣整单</span>`;
  } else if (ev && ev.amount_mismatch) {
    html += `<span class="tag tag-warning">单价×量不符</span>`;
  } else if (unconfirmed) {
    html += `<span class="tag tag-warning">低置信待确认</span>`;
  } else if (ev) {
    if (ev.verdict === "suspicious") {
      html += `<span class="tag tag-replace num">偏高 +${formatMoney(ev.overpay)}</span>`;
    } else if (ev.verdict === "normal") {
      html += `<span class="tag tag-normal">${Number(qi.amount) === 0 ? "免费待核" : "区间正常"}</span>`;
    } else {
      html += `<span class="tag tag-unknown">待核实</span>`;
    }
  } else {
    html += `<span class="tag tag-neutral">待评估</span>`;
  }

  if (lowConf) {
    html += `
      <label class="confirm-check-inline">
        <input type="checkbox" data-confirm-idx="${idx}" ${qi.confirmed ? "checked" : ""} />
        <span>${qi.confirmed ? "已核对" : `核对(${Math.round(Number(qi.confidence) * 100)}%)`}</span>
      </label>
    `;
  }
  return `<div class="verdict-stack">${html}</div>`;
}

export function bindBasisToggleButtons(scopeEl) {
  if (!scopeEl) return;
  scopeEl.querySelectorAll("[data-toggle-basis]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      const idx = Number(e.currentTarget.dataset.toggleBasis);
      const cell = e.currentTarget.closest(".range-cell");
      const detail = cell ? cell.querySelector(".range-basis-detail") : null;
      if (!detail) return;
      const willOpen = detail.classList.contains("hidden");
      detail.classList.toggle("hidden", !willOpen);
      e.currentTarget.setAttribute("aria-expanded", willOpen ? "true" : "false");
      if (willOpen) state.expandedBasisRows.add(idx);
      else state.expandedBasisRows.delete(idx);
    });
  });
}

function bindCopperFixButtons(scopeEl) {
  if (!scopeEl) return;
  scopeEl.querySelectorAll("[data-fix-copper-idx]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      const idx = Number(e.currentTarget.dataset.fixCopperIdx);
      const qi = state.quoteItems[idx];
      if (!qi) return;
      qi.unit = "米";
      const sel = scopeEl.querySelector(`select[data-field="unit"][data-idx="${idx}"]`);
      if (sel) sel.value = "米";
      renderQuoteTable();
      hooks.scheduleRecalculation();
    });
  });
}

export function applyQuantityChange(idx, nextQty) {
  const row = state.quoteItems[idx];
  if (!row) return;
  state.declaredTotalAmount = null;
  row.quantity = Number.isFinite(nextQty) && nextQty > 0 ? nextQty : 1;
  const qtyInput = document.querySelector(`input[data-field="quantity"][data-idx="${idx}"]`);
  if (qtyInput && Number(qtyInput.value) !== row.quantity) {
    qtyInput.value = row.quantity;
  }

  if (!isDiscountName(row.name, row.amount)) {
    if (row.lastEdited === "amount" && row.amount !== "" && Number.isFinite(Number(row.amount))) {
      row.unit_price = Number((Number(row.amount) / row.quantity).toFixed(2));
      const unitInput = document.querySelector(`input[data-field="unit_price"][data-idx="${idx}"]`);
      if (unitInput) unitInput.value = row.unit_price;
    } else if (row.unit_price !== "" && Number.isFinite(Number(row.unit_price))) {
      row.amount = Number((row.quantity * Number(row.unit_price)).toFixed(2));
      const amtInput = document.querySelector(`input[data-field="amount"][data-idx="${idx}"]`);
      if (amtInput) amtInput.value = row.amount;
    }
  }
  hooks.scheduleRecalculation();
}

function handleQuoteCellInput(e) {
  const idx = Number(e.target.dataset.idx);
  const field = e.target.dataset.field;
  const val = e.target.value;
  const row = state.quoteItems[idx];
  if (!row) return;

  if (field === "name" || field === "description") {
    row[field] = val;
    if (field === "name") {
      e.target.classList.remove("input-error");
      if (isDiscountName(val, row.amount) && row.amount !== "" && Number(row.amount) > 0) {
        row.amount = -Math.abs(Number(row.amount));
        row.unit_price = "";
      }
    }
  } else if (field === "quantity") {
    const q = parseFloat(val);
    applyQuantityChange(idx, Number.isFinite(q) && q > 0 ? q : 1);
    return;
  } else if (field === "unit_price") {
    state.declaredTotalAmount = null;
    row.lastEdited = "unit_price";
    row.unit_price = val === "" ? "" : parseFloat(val);
    if (val !== "" && Number.isFinite(Number(val))) {
      row.amount = Number((Number(row.quantity || 1) * Number(val)).toFixed(2));
      row.confidence = 1.0;
      row.confirmed = true;
      const amtInput = document.querySelector(`input[data-field="amount"][data-idx="${idx}"]`);
      if (amtInput) {
        amtInput.value = row.amount;
        amtInput.classList.remove("is-missing");
      }
      e.target.classList.remove("is-missing");
    }
  } else if (field === "amount") {
    state.declaredTotalAmount = null;
    row.lastEdited = "amount";
    row.amount = val === "" ? "" : parseFloat(val);
    if (val !== "" && Number.isFinite(Number(val))) {
      row.confidence = 1.0;
      row.confirmed = true;
      if (!isDiscountName(row.name, val)) {
        const qty = Number(row.quantity || 1);
        row.unit_price = qty > 0 && Number(val) >= 0 ? Number((Number(val) / qty).toFixed(2)) : "";
        const unitInput = document.querySelector(`input[data-field="unit_price"][data-idx="${idx}"]`);
        if (unitInput) {
          unitInput.value = row.unit_price;
          unitInput.classList.remove("is-missing");
        }
      }
      e.target.classList.remove("is-missing");
    }
  }

  hooks.scheduleRecalculation();
}

function bindQuoteTableEvents(tbody) {
  tbody.querySelectorAll("input:not([type='checkbox'])").forEach((input) => {
    input.addEventListener("input", handleQuoteCellInput);
  });
  tbody.querySelectorAll("select[data-field='unit']").forEach((sel) => {
    sel.addEventListener("change", (e) => {
      const idx = Number(e.target.dataset.idx);
      if (!state.quoteItems[idx]) return;
      state.quoteItems[idx].unit = e.target.value;
      hooks.scheduleRecalculation();
    });
  });
  tbody.querySelectorAll("[data-confirm-idx]").forEach((cb) => {
    cb.addEventListener("change", (e) => {
      const idx = Number(e.target.dataset.confirmIdx);
      if (!state.quoteItems[idx]) return;
      state.quoteItems[idx].confirmed = e.target.checked;
      hooks.scheduleRecalculation();
    });
  });
  tbody.querySelectorAll("[data-term-name]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      hooks.openGlossaryModal(e.currentTarget.dataset.termName);
    });
  });
  tbody.querySelectorAll("[data-qty-delta]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      const idx = Number(e.currentTarget.dataset.qtyIdx);
      const delta = Number(e.currentTarget.dataset.qtyDelta);
      const row = state.quoteItems[idx];
      if (!row) return;
      const nextQty = Math.max(0.5, Math.round((Number(row.quantity || 1) + delta) * 10) / 10);
      applyQuantityChange(idx, nextQty);
    });
  });
  tbody.querySelectorAll("[data-remove-idx]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      const idx = Number(e.currentTarget.dataset.removeIdx);
      if (state.quoteItems.length <= 1) {
        showToast("至少保留一项报价明细");
        return;
      }
      state.quoteItems.splice(idx, 1);
      state.declaredTotalAmount = null;
      state.expandedBasisRows.clear();
      state.lastEvalRowIndexMap = [];
      renderQuoteTable();
      hooks.scheduleRecalculation();
    });
  });
  bindBasisToggleButtons(tbody);
  bindCopperFixButtons(tbody);
}

export function renderQuoteTable() {
  const tbody = $("quote-items-tbody");
  if (!tbody) return;
  tbody.innerHTML = "";
  const evaluatedList = state.assessment ? state.assessment.quote_items || [] : [];
  const evalByRowIdx = buildEvalRowMap(evaluatedList);

  state.quoteItems.forEach((qi, idx) => {
    const isEmptyName = String(qi.name || "").trim() === "";
    const ev = isEmptyName ? null : evalByRowIdx.get(idx) || null;
    const isMissing = qi.amount === "" || qi.amount === null || Number.isNaN(Number(qi.amount));
    const isDiscount = isDiscountName(qi.name, qi.amount) || (ev && ev.verdict === "discount");
    const isLowConf = (Number(qi.confidence) < 0.7 && !qi.confirmed) || isMissing;
    const isSuspicious = ev && ev.verdict === "suspicious";
    const termKey = findMatchedTermKey(qi.name);
    const unitList = [...new Set([...UNIT_OPTIONS, qi.unit].filter(Boolean))];

    const tr = document.createElement("tr");
    if (isDiscount) tr.classList.add("row-discount");
    else if (isSuspicious) tr.classList.add("row-suspicious");
    else if (isLowConf && !isEmptyName) tr.classList.add("row-low-conf");

    tr.innerHTML = `
      <td data-col="name">
        <div class="name-cell-wrap">
          <input type="text" class="cell-input" aria-label="收费项目名称" list="quote-item-suggestions" data-field="name" data-idx="${idx}" value="${escapeHtml(qi.name)}" placeholder="输入项目名…" autocomplete="off" />
          ${termKey ? `<button type="button" class="term-help-btn" data-term-name="${escapeHtml(qi.name)}" title="查看「${escapeHtml(termKey)}」大白话解释">?</button>` : ""}
        </div>
      </td>
      <td data-col="desc">
        <input type="text" class="cell-input" aria-label="备注说明" data-field="description" data-idx="${idx}" value="${escapeHtml(qi.description)}" placeholder="可选备注…" autocomplete="off" />
      </td>
      <td data-col="qty">
        <div class="qty-unit-wrap">
          <div class="qty-stepper">
            <button type="button" class="qty-step-btn" data-qty-idx="${idx}" data-qty-delta="-1" aria-label="减少数量">−</button>
            <input type="number" class="cell-input is-num" aria-label="数量" min="0.5" step="0.5" inputmode="decimal" data-field="quantity" data-idx="${idx}" value="${qi.quantity}" autocomplete="off" />
            <button type="button" class="qty-step-btn" data-qty-idx="${idx}" data-qty-delta="1" aria-label="增加数量">+</button>
          </div>
          <select class="unit-mini-select" aria-label="计价单位" data-field="unit" data-idx="${idx}">
            ${unitList.map((u) => `<option value="${escapeHtml(u)}" ${u === (qi.unit || "次") ? "selected" : ""}>${escapeHtml(u)}</option>`).join("")}
          </select>
        </div>
      </td>
      <td data-col="unit">
        <input type="number" class="cell-input is-num ${isMissing ? "is-missing" : ""}" aria-label="单价" min="0" step="10" inputmode="decimal" data-field="unit_price" data-idx="${idx}" value="${qi.unit_price}" placeholder="${isDiscount ? "—" : "待填"}" ${isDiscount ? "disabled" : ""} autocomplete="off" />
      </td>
      <td data-col="amount">
        <input type="number" class="cell-input is-num ${isMissing ? "is-missing" : ""}" aria-label="金额" ${isDiscount ? "" : 'min="0"'} step="10" inputmode="decimal" data-field="amount" data-idx="${idx}" value="${qi.amount}" placeholder="待补录" autocomplete="off" />
      </td>
      <td data-col="range">${buildRangeCellHtml(ev, qi.amount, idx, qi)}</td>
      <td data-col="verdict">${buildVerdictCellHtml(qi, ev, idx)}</td>
      <td data-col="remove">
        <button type="button" class="btn-icon" data-remove-idx="${idx}" aria-label="删除「${escapeHtml(qi.name || "此报价项")}」">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <line x1="18" y1="6" x2="6" y2="18"/>
            <line x1="6" y1="6" x2="18" y2="18"/>
          </svg>
        </button>
      </td>
    `;
    tbody.appendChild(tr);
  });

  bindQuoteTableEvents(tbody);
}

export function refreshQuoteTableVerdicts(data) {
  const tbody = $("quote-items-tbody");
  if (!tbody) return;
  const rows = tbody.querySelectorAll("tr");
  const evaluatedList = (data && data.quote_items) || [];
  const evalByRowIdx = buildEvalRowMap(evaluatedList);

  rows.forEach((tr, idx) => {
    const qi = state.quoteItems[idx];
    if (!qi) return;

    const isEmptyName = String(qi.name || "").trim() === "";
    const ev = isEmptyName ? null : evalByRowIdx.get(idx) || null;
    const isMissing = qi.amount === "" || qi.amount === null || Number.isNaN(Number(qi.amount));
    const isDiscount = Boolean(ev && ev.verdict === "discount");
    const isLowConf = (Number(qi.confidence) < 0.7 && !qi.confirmed) || isMissing;

    tr.classList.toggle("row-discount", isDiscount);
    tr.classList.toggle("row-suspicious", !isDiscount && Boolean(ev && ev.verdict === "suspicious"));
    tr.classList.toggle(
      "row-low-conf",
      !isEmptyName && !isDiscount && !(ev && ev.verdict === "suspicious") && isLowConf
    );

    const cells = tr.querySelectorAll("td");
    if (cells.length >= 7) {
      cells[5].innerHTML = buildRangeCellHtml(ev, qi.amount, idx, qi);
      cells[6].innerHTML = buildVerdictCellHtml(qi, ev, idx);
    }
  });

  bindBasisToggleButtons(tbody);
  tbody.querySelectorAll("[data-confirm-idx]").forEach((cb) => {
    cb.addEventListener("change", (e) => {
      const idx = Number(e.target.dataset.confirmIdx);
      if (!state.quoteItems[idx]) return;
      state.quoteItems[idx].confirmed = e.target.checked;
      hooks.scheduleRecalculation();
    });
  });
  bindCopperFixButtons(tbody);
}
