/**
 * 修查查 V3 · 微信核价长图 PNG 渲染与导出模块
 */
import { state, $, formatMoney, showToast } from "./state.js";

function wrapCanvasText(ctx, text, maxWidth) {
  const lines = [];
  const closingPunct = new Set("，。、！？：；））」』》】%");
  const paragraphs = String(text || "").split("\n");

  for (const para of paragraphs) {
    const tokens = para.match(/[¥￥]?[0-9A-Za-z]+(?:[.,–—-][¥￥]?[0-9A-Za-z]+)*%?|./g) || [];
    let current = "";
    for (const tok of tokens) {
      const test = current + tok;
      if (ctx.measureText(test).width > maxWidth && current.length > 0) {
        if (closingPunct.has(tok)) {
          lines.push(current + tok);
          current = "";
        } else {
          lines.push(current);
          current = tok.trimStart();
        }
      } else {
        current = test;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function renderFamilyPoster(data) {
  const W = 750;
  const PAD = 36;
  const INNER = W - PAD * 2;
  const SCALE = 2;
  const fontSans = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';
  const fontMono = 'ui-monospace, "SF Mono", Menlo, monospace';

  const { decision, depreciation, quote_items, negotiate_questions, item } = data;
  const coverage = data.coverage || {};
  const suspicious = (quote_items || []).filter(
    (qi) => qi.verdict === "suspicious" && qi.ref_range
  );
  const unverified = Math.max(
    0,
    Number(coverage.count || 0) - Number(coverage.matched || 0)
  );
  const extraRisks = (Array.isArray(data.risks) ? data.risks : [])
    .filter((r) => {
      const label = String(r?.label || "");
      return (
        label &&
        !label.startsWith("高于参考上限") &&
        !label.startsWith("待核实 · 没有同口径参考价")
      );
    })
    .slice(0, 4);
  const questions = (negotiate_questions || []).slice(0, 3);

  const cityTier = data.city_tier || "new_tier1";
  const cityTierLabel = data.city_tier_label || "新一线/省会（1.0× 基准）";
  const isNonDefaultCity = Boolean(cityTier && cityTier !== "new_tier1");

  const toneColors = {
    replace: { fg: "#c82829", bg: "#fdf2f2", border: "#f3c4c4" },
    negotiate: { fg: "#b45309", bg: "#fef9eb", border: "#f3d796" },
    repair: { fg: "#0d7a56", bg: "#eefbf5", border: "#b4e4cf" },
    pending: { fg: "#525866", bg: "#f2f3f5", border: "#d9dce2" },
  };
  const tone = toneColors[decision.suggestion] || toneColors.pending;

  // Pre-measure layouts for accurate height
  const scratch = document.createElement("canvas");
  const mctx = scratch.getContext("2d");

  const todayStr = new Date().toLocaleDateString("zh-CN");
  const agePart = depreciation ? ` · 约用 ${depreciation.age_years} 年` : "";
  const headerSubText = `${item.name}（${item.category}${agePart}） · ${cityTierLabel} · ${todayStr}`;
  mctx.font = `500 18px ${fontSans}`;
  const headerSubLines = wrapCanvasText(mctx, headerSubText, INNER);
  const headerH = headerSubLines.length > 1 ? 82 + headerSubLines.length * 26 + 20 : 128;

  mctx.font = `500 22px ${fontSans}`;
  const reasonLines = wrapCanvasText(mctx, decision.reason, INNER - 56);
  const questionBlocks = questions.map((q, idx) =>
    wrapCanvasText(mctx, `${idx + 1}. ${q}`, INNER - 48)
  );

  // Measure suspicious item rows (upgrade 1: wrap to 2+ lines when long)
  const itemRowMaxW = INNER - 80;
  const suspiciousLayouts = suspicious.map((qi) => {
    const priceText = `报 ${formatMoney(qi.amount)}（参考 ${formatMoney(qi.ref_range.low)}–${formatMoney(qi.ref_range.high)} · 高 ${formatMoney(qi.overpay)}）`;
    mctx.font = `700 22px ${fontSans}`;
    const nameW = mctx.measureText(String(qi.name || "")).width;
    mctx.font = `700 20px ${fontMono}`;
    const priceW = mctx.measureText(priceText).width;
    const isStacked = nameW + priceW + 24 > itemRowMaxW;
    if (!isStacked) {
      return { qi, priceText, isStacked: false, rowH: 52 };
    }
    mctx.font = `700 22px ${fontSans}`;
    const nameLines = wrapCanvasText(mctx, qi.name, itemRowMaxW);
    mctx.font = `700 19px ${fontMono}`;
    const priceLines = wrapCanvasText(mctx, priceText, itemRowMaxW);
    const rowH = 16 + nameLines.length * 28 + 8 + priceLines.length * 26 + 14;
    return { qi, priceText, isStacked: true, nameLines, priceLines, rowH };
  });

  // Measure unverified note (upgrade 2)
  const unverifiedText =
    unverified > 0
      ? `另含 ${unverified} 项待核实项目（无同口径参考价，不计入超标额）`
      : "";
  mctx.font = `500 18px ${fontSans}`;
  const unverifiedLines = unverifiedText
    ? wrapCanvasText(mctx, unverifiedText, INNER - 48)
    : [];
  const unverifiedBlockH = unverifiedLines.length
    ? 10 + unverifiedLines.length * 26
    : 0;

  // Measure extra risks block (upgrade 3)
  const riskLayouts = extraRisks.map((r) => {
    const names = (r.names || []).filter(Boolean).join("、");
    const titleText = names ? `${r.label}（${names}）` : String(r.label || "");
    const askText = r.ask ? `建议问法：${r.ask}` : "";
    mctx.font = `700 20px ${fontSans}`;
    const titleLines = wrapCanvasText(mctx, titleText, INNER - 80);
    mctx.font = `500 18px ${fontSans}`;
    const askLines = askText ? wrapCanvasText(mctx, askText, INNER - 80) : [];
    const blockH =
      14 + titleLines.length * 26 + (askLines.length ? 6 + askLines.length * 24 : 0) + 14;
    return { titleLines, askLines, blockH };
  });

  // Compute total height
  let totalH = headerH + 24;

  const verdictCardH = 136 + reasonLines.length * 32 + 122;
  totalH += verdictCardH + 22;

  const susRowsH = suspiciousLayouts.reduce((sum, l) => sum + l.rowH + 12, 0);
  const overpayCardH =
    suspiciousLayouts.length > 0
      ? 78 + susRowsH + unverifiedBlockH + 12
      : 72 + unverifiedBlockH + 16;
  totalH += overpayCardH + 22;

  const riskCardH = riskLayouts.length
    ? 72 + riskLayouts.reduce((sum, r) => sum + r.blockH + 10, 0) + 14
    : 0;
  if (riskCardH > 0) {
    totalH += riskCardH + 22;
  }

  const qTextH = questionBlocks.reduce((acc, lines) => acc + lines.length * 32 + 18, 0);
  const qCardH = 74 + Math.max(40, qTextH) + 16;
  const footerH = isNonDefaultCity ? 104 : 84;
  totalH += qCardH + footerH;

  // Create canvas
  const canvas = document.createElement("canvas");
  canvas.width = W * SCALE;
  canvas.height = totalH * SCALE;
  const ctx = canvas.getContext("2d");
  ctx.scale(SCALE, SCALE);

  ctx.fillStyle = "#f7f7f5";
  ctx.fillRect(0, 0, W, totalH);

  // Header
  ctx.fillStyle = "#0f514e";
  ctx.fillRect(0, 0, W, headerH);
  ctx.fillStyle = "#ffffff";
  ctx.font = `700 32px ${fontSans}`;
  ctx.fillText(`${state.isDemoCase ? "[模拟] " : ""}修查查 · 家电维修核价单`, PAD, 56);
  ctx.fillStyle = "#cce6e4";
  ctx.font = `500 18px ${fontSans}`;
  let hy = 94;
  headerSubLines.forEach((line) => {
    ctx.fillText(line, PAD, hy);
    hy += 26;
  });

  let y = headerH + 24;

  // 1. Verdict card
  drawRoundedRect(ctx, PAD, y, INNER, verdictCardH, 16);
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  ctx.strokeStyle = tone.border;
  ctx.lineWidth = 2;
  ctx.stroke();

  drawRoundedRect(ctx, PAD, y, 8, verdictCardH, 4);
  ctx.fillStyle = tone.fg;
  ctx.fill();

  ctx.fillStyle = "#71767f";
  ctx.font = `600 18px ${fontSans}`;
  ctx.fillText("综合核价结论", PAD + 28, y + 40);

  ctx.fillStyle = tone.fg;
  ctx.font = `700 40px ${fontSans}`;
  ctx.fillText(decision.suggestion_label, PAD + 28, y + 96);

  ctx.textAlign = "right";
  ctx.fillStyle = "#71767f";
  ctx.font = `600 18px ${fontSans}`;
  ctx.fillText("维修报价占残值", W - PAD - 24, y + 40);
  ctx.fillStyle = tone.fg;
  ctx.font = `700 42px ${fontMono}`;
  ctx.fillText(
    depreciation && decision.suggestion !== "pending"
      ? `${decision.repair_to_residual_percent}%`
      : "--",
    W - PAD - 24,
    y + 96
  );
  ctx.textAlign = "left";

  ctx.fillStyle = "#111315";
  ctx.font = `500 22px ${fontSans}`;
  let ry = y + 136;
  reasonLines.forEach((line) => {
    ctx.fillText(line, PAD + 28, ry);
    ry += 32;
  });

  const kpiY = ry + 14;
  const kpiGap = 12;
  const kpiW = (INNER - 56 - kpiGap * 3) / 4;
  const kpis = [
    { label: "维修报价", val: formatMoney(decision.total_quote_amount), danger: false },
    {
      label: "估算残值",
      val: depreciation ? formatMoney(depreciation.residual_value) : "待补",
      danger: false,
    },
    {
      label: "占残值比",
      val:
        depreciation && decision.suggestion !== "pending"
          ? `${decision.repair_to_residual_percent}%`
          : "--",
      danger: false,
    },
    {
      label: "超参考上限",
      val: formatMoney(decision.estimated_overpay, "¥0"),
      danger: decision.estimated_overpay > 0,
    },
  ];
  kpis.forEach((k, i) => {
    const kx = PAD + 28 + i * (kpiW + kpiGap);
    drawRoundedRect(ctx, kx, kpiY, kpiW, 84, 10);
    ctx.fillStyle = k.danger ? "#fdf2f2" : "#f7f7f5";
    ctx.fill();
    ctx.strokeStyle = k.danger ? "#f3c4c4" : "#e5e5df";
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = k.danger ? "#c82829" : "#71767f";
    ctx.font = `600 17px ${fontSans}`;
    ctx.fillText(k.label, kx + 14, kpiY + 30);

    ctx.fillStyle = k.danger ? "#c82829" : "#111315";
    ctx.font = `700 24px ${fontMono}`;
    ctx.fillText(k.val, kx + 14, kpiY + 66);
  });

  y += verdictCardH + 22;

  // 2. Overpriced items & unverified count
  drawRoundedRect(ctx, PAD, y, INNER, overpayCardH, 16);
  ctx.fillStyle = suspiciousLayouts.length > 0 ? "#fdf2f2" : "#eefbf5";
  ctx.fill();
  ctx.strokeStyle = suspiciousLayouts.length > 0 ? "#f3c4c4" : "#b4e4cf";
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = suspiciousLayouts.length > 0 ? "#c82829" : "#0d7a56";
  ctx.font = `700 24px ${fontSans}`;
  ctx.fillText(
    suspiciousLayouts.length > 0
      ? `偏高收费明细（折前超参考上限 ${formatMoney(decision.estimated_overpay)}）`
      : "已核价项目未发现明显高于参考区间",
    PAD + 24,
    y + 46
  );

  let iy = y + 78;
  suspiciousLayouts.forEach((layout) => {
    const { qi, priceText, isStacked, nameLines, priceLines, rowH } = layout;
    drawRoundedRect(ctx, PAD + 24, iy, INNER - 48, rowH, 8);
    ctx.fillStyle = "#ffffff";
    ctx.fill();

    if (!isStacked) {
      ctx.fillStyle = "#111315";
      ctx.font = `700 22px ${fontSans}`;
      ctx.fillText(qi.name, PAD + 40, iy + 34);

      ctx.textAlign = "right";
      ctx.fillStyle = "#c82829";
      ctx.font = `700 20px ${fontMono}`;
      ctx.fillText(priceText, W - PAD - 40, iy + 34);
      ctx.textAlign = "left";
    } else {
      let lineY = iy + 36;
      ctx.fillStyle = "#111315";
      ctx.font = `700 22px ${fontSans}`;
      nameLines.forEach((line) => {
        ctx.fillText(line, PAD + 40, lineY);
        lineY += 28;
      });
      lineY += 2;
      ctx.textAlign = "right";
      ctx.fillStyle = "#c82829";
      ctx.font = `700 19px ${fontMono}`;
      priceLines.forEach((line) => {
        ctx.fillText(line, W - PAD - 40, lineY);
        lineY += 26;
      });
      ctx.textAlign = "left";
    }

    iy += rowH + 12;
  });

  if (unverifiedLines.length > 0) {
    let uy = suspiciousLayouts.length > 0 ? iy + 18 : y + 82;
    ctx.fillStyle = "#525866";
    ctx.font = `500 18px ${fontSans}`;
    unverifiedLines.forEach((line) => {
      ctx.fillText(line, PAD + 24, uy);
      uy += 26;
    });
  }

  y += overpayCardH + 22;

  // 3. Hidden / duplicate charge alerts (upgrade 3)
  if (riskLayouts.length > 0) {
    drawRoundedRect(ctx, PAD, y, INNER, riskCardH, 16);
    ctx.fillStyle = "#fef9eb";
    ctx.fill();
    ctx.strokeStyle = "#f3d796";
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = "#92400e";
    ctx.font = `700 23px ${fontSans}`;
    ctx.fillText("隐性 / 重复收费提醒", PAD + 24, y + 44);

    let riy = y + 66;
    riskLayouts.forEach((rl) => {
      drawRoundedRect(ctx, PAD + 24, riy, INNER - 48, rl.blockH, 8);
      ctx.fillStyle = "#fffdf7";
      ctx.fill();
      ctx.strokeStyle = "#f5e3b3";
      ctx.lineWidth = 1;
      ctx.stroke();

      let ty = riy + 32;
      ctx.fillStyle = "#92400e";
      ctx.font = `700 20px ${fontSans}`;
      rl.titleLines.forEach((line) => {
        ctx.fillText(line, PAD + 40, ty);
        ty += 26;
      });

      if (rl.askLines.length > 0) {
        ty += 2;
        ctx.fillStyle = "#525866";
        ctx.font = `500 18px ${fontSans}`;
        rl.askLines.forEach((line) => {
          ctx.fillText(line, PAD + 40, ty);
          ty += 24;
        });
      }
      riy += rl.blockH + 10;
    });

    y += riskCardH + 22;
  }

  // 4. Questions
  drawRoundedRect(ctx, PAD, y, INNER, qCardH, 16);
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  ctx.strokeStyle = "#e5e5df";
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = "#0f514e";
  ctx.font = `700 24px ${fontSans}`;
  ctx.fillText("可以直接照着这么问师傅", PAD + 24, y + 44);

  let qy = y + 84;
  ctx.fillStyle = "#111315";
  ctx.font = `500 22px ${fontSans}`;
  questionBlocks.forEach((lines) => {
    lines.forEach((line) => {
      ctx.fillText(line, PAD + 24, qy);
      qy += 32;
    });
    qy += 18;
  });

  // Footer
  ctx.fillStyle = "#71767f";
  ctx.font = `500 17px ${fontSans}`;
  ctx.textAlign = "center";
  if (isNonDefaultCity) {
    ctx.fillText(
      "修查查 · 依据《家用电器安全使用年限》与本地演示参考价估算，仅供参考",
      W / 2,
      totalH - 54
    );
    ctx.fillStyle = "#92400e";
    ctx.font = `500 16px ${fontSans}`;
    ctx.fillText(
      `按城市档位系数估算（${cityTierLabel}），非独立实采价`,
      W / 2,
      totalH - 26
    );
  } else {
    ctx.fillText(
      "修查查 · 依据《家用电器安全使用年限》与本地演示参考价估算，仅供参考",
      W / 2,
      totalH - 34
    );
  }
  ctx.textAlign = "left";

  return canvas.toDataURL("image/png");
}

export function setFamilyModalTab(mode) {
  const isPoster = mode === "poster";
  const tabText = $("tab-family-text");
  const tabPoster = $("tab-family-poster");
  if (tabText) {
    tabText.classList.toggle("active", !isPoster);
    tabText.setAttribute("aria-selected", String(!isPoster));
  }
  if (tabPoster) {
    tabPoster.classList.toggle("active", isPoster);
    tabPoster.setAttribute("aria-selected", String(isPoster));
  }

  const textPane = $("family-text-pane");
  const posterPane = $("family-poster-pane");
  if (textPane) textPane.classList.toggle("hidden", isPoster);
  if (posterPane) posterPane.classList.toggle("hidden", !isPoster);

  const btnGen = $("btn-generate-poster");
  const btnDown = $("btn-download-poster");
  const btnCopy = $("btn-copy-family-summary");
  if (btnGen) btnGen.classList.toggle("hidden", isPoster);
  if (btnDown) btnDown.classList.toggle("hidden", !isPoster);
  if (btnCopy) btnCopy.classList.toggle("hidden", isPoster);

  if (isPoster && state.assessment) {
    state.lastPosterDataUrl = renderFamilyPoster(state.assessment);
    const img = $("family-poster-img");
    if (img) img.src = state.lastPosterDataUrl;
  }
}

export function downloadFamilyPoster() {
  if (!state.lastPosterDataUrl && state.assessment) {
    state.lastPosterDataUrl = renderFamilyPoster(state.assessment);
  }
  if (!state.lastPosterDataUrl) return;
  const link = document.createElement("a");
  const cat = state.assessment ? state.assessment.item.category : "家电";
  const verdict = state.assessment ? state.assessment.decision.suggestion_label : "核价";
  link.download = `修查查_${cat}_${verdict}.png`;
  link.href = state.lastPosterDataUrl;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  showToast("核价长图已开始保存");
}
