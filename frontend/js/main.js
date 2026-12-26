import {
  state,
  hooks,
  ELDER_MODE_STORAGE_KEY,
  $,
  showToast,
  yearsAgoISO,
  copyWithFeedback,
} from "./state.js";
import {
  fetchPresets,
  fetchAiStatus,
  fetchReferences,
} from "./api.js";
import {
  renderQuoteTable,
  syncItemNameDatalist,
  renderQuickItemChips,
} from "./quote-table.js";
import {
  updateSpokenSourceBanner,
  clearSpokenInferred,
  updateVoiceLivePreview,
  toggleVoiceRecording,
  submitSpokenQuote,
} from "./voice.js";
import {
  applyElderMode,
  toggleElderDetails,
  buildElderSpokenScript,
  openBigCardModal,
  renderBigCard,
  closeBigCardModal,
  speakText,
  stopSpeaking,
} from "./elder.js";
import {
  setFamilyModalTab,
  downloadFamilyPoster,
} from "./poster.js";
import {
  switchPage,
  updateDemoModeUI,
  updateActivePresetButtons,
  updateCityTierUI,
  renderPresetDeck,
  runScenario,
  uploadQuoteFile,
  startManualEntry,
  syncQuickPickerHighlights,
  syncItemFormFromState,
  updateImagePreviewUI,
  updateWarningBannerUI,
  scheduleRecalculation,
  triggerAssessment,
  openRecord,
  restoreFromHash,
} from "./assessment.js";
import {
  openSimModal,
  closeSimModal,
  openChatModal,
  closeChatModal,
  sendChatQuestion,
  openRentModal,
  closeRentModal,
  updateRentAdvice,
  openGlossaryModal,
  closeGlossaryModal,
  openFamilyModal,
  closeFamilyModal,
  openReferencesModal,
  closeReferencesModal,
  loadRecords,
  syncFeedbackItemSuggestions,
  renderLocalFeedbackSummary,
  refreshFeedbackList,
  handleFeedbackSubmit,
  openCompareModal,
  closeCompareModal,
  runDualComparison,
  copyNamesToCompare,
  addCompareRow,
} from "./modals.js";

// ==================== 挂载跨模块 Hooks（保持单向 DAG） ====================

hooks.scheduleRecalculation = scheduleRecalculation;
hooks.triggerAssessment = triggerAssessment;
hooks.openGlossaryModal = openGlossaryModal;
hooks.openChatModal = openChatModal;
hooks.loadRecords = loadRecords;
hooks.refreshFeedbackList = refreshFeedbackList;
hooks.syncFeedbackItemSuggestions = syncFeedbackItemSuggestions;
hooks.switchPage = switchPage;
hooks.openRecord = openRecord;

// ==================== 局部 UI 辅助 ====================

function stopVoiceIfListening() {
  if (state.isListening && state.voiceRecognition) {
    try {
      state.voiceRecognition.stop();
    } catch {
      // ignore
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
}

function setEntryTab(tab) {
  const tabs = ["upload", "voice", "manual"];
  const activeTab = tabs.includes(tab) ? tab : "upload";
  tabs.forEach((t) => {
    const isActive = t === activeTab;
    const btn = $(`tab-${t}`);
    const panel = $(`panel-${t}`);
    if (btn) {
      btn.classList.toggle("active", isActive);
      btn.setAttribute("aria-selected", String(isActive));
    }
    if (panel) panel.classList.toggle("hidden", !isActive);
  });
  if (activeTab !== "voice") stopVoiceIfListening();
}

function focusItemSectionPrice() {
  if (state.elderMode && !state.elderShowDetails) {
    toggleElderDetails();
  }
  const section = $("item-section");
  if (section) section.scrollIntoView({ behavior: "smooth", block: "start" });
  const priceInput = $("item-price");
  if (priceInput) {
    setTimeout(() => {
      priceInput.focus({ preventScroll: true });
      priceInput.select?.();
    }, 180);
  }
}

function groupReferencesByCategory(rows) {
  const grouped = {};
  (Array.isArray(rows) ? rows : []).forEach((r) => {
    if (!r || !r.category) return;
    if (!grouped[r.category]) grouped[r.category] = [];
    grouped[r.category].push(r);
  });
  return grouped;
}

// ==================== 事件绑定 ====================

function bindEvents() {
  $("brand-home").addEventListener("click", () => switchPage("upload"));
  $("btn-back-upload").addEventListener("click", () => switchPage("upload"));

  $("btn-save-record").addEventListener("click", () => triggerAssessment(true));

  // 顶栏与首页工具入口
  $("btn-open-rent-nav").addEventListener("click", openRentModal);
  $("btn-home-rent").addEventListener("click", openRentModal);
  $("btn-open-rent-banner").addEventListener("click", openRentModal);
  $("btn-open-glossary-nav").addEventListener("click", () => openGlossaryModal(""));
  $("btn-home-glossary").addEventListener("click", () => openGlossaryModal(""));
  $("btn-home-senior-help").addEventListener("click", () => {
    speakText("您好，欢迎使用修查查。有维修报价单请点拍照查单；师傅口头报价可以点说一句；也可以直接点右边案例先看效果。", true);
  });

  // 长辈模式
  $("btn-elder-mode").addEventListener("click", () => {
    applyElderMode(!state.elderMode, { persist: true, toast: true, syncUrl: true });
  });
  $("btn-elder-toggle-details").addEventListener("click", toggleElderDetails);
  $("btn-elder-speak").addEventListener("click", () => {
    if (state.assessment) speakText(buildElderSpokenScript(state.assessment), true);
  });
  $("btn-elder-bigcard").addEventListener("click", () => openBigCardModal());
  $("btn-elder-poster").addEventListener("click", () => {
    openFamilyModal();
    setFamilyModalTab("poster");
  });
  $("btn-elder-sim").addEventListener("click", openSimModal);

  // 录入 Tabs 与口头报价
  $("tab-upload").addEventListener("click", () => setEntryTab("upload"));
  $("tab-voice").addEventListener("click", () => setEntryTab("voice"));
  $("tab-manual").addEventListener("click", () => setEntryTab("manual"));
  $("btn-voice-record").addEventListener("click", toggleVoiceRecording);
  $("voice-transcript").addEventListener("input", updateVoiceLivePreview);
  $("btn-voice-submit").addEventListener("click", () => {
    submitSpokenQuote(() => {
      updateActivePresetButtons();
      updateDemoModeUI();
      syncItemFormFromState();
      updateImagePreviewUI();
      updateWarningBannerUI();
      updateSpokenSourceBanner();
      renderQuoteTable();
    });
  });
  document.querySelectorAll("[data-voice-sample]").forEach((btn) => {
    btn.addEventListener("click", () => {
      $("voice-transcript").value = btn.dataset.voiceSample || "";
      $("voice-status").classList.add("hidden");
      updateVoiceLivePreview();
    });
  });
  $("btn-re-speak").addEventListener("click", () => {
    switchPage("upload");
    setEntryTab("voice");
    $("voice-transcript").focus();
  });

  // 补填口头报价推断的年限/买价
  const fixInferredBtn = $("btn-fix-spoken-inferred");
  if (fixInferredBtn) fixInferredBtn.addEventListener("click", focusItemSectionPrice);
  const depInferredBadge = $("dep-inferred-badge");
  if (depInferredBadge) depInferredBadge.addEventListener("click", focusItemSectionPrice);

  $("demo-mode-toggle").addEventListener("change", (e) => {
    state.demoMode = e.target.checked;
    updateDemoModeUI();
    showToast(state.demoMode ? "已切到演示模式" : state.aiConfigured ? "已切到 AI 识别模式" : "未配置模型密钥，上传将降级为手填");
  });

  // 城市档位切换
  document.querySelectorAll("[data-city-tier]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tier = btn.dataset.cityTier;
      if (!tier || state.cityTier === tier) return;
      state.cityTier = tier;
      state.sim = null;
      updateCityTierUI();
      scheduleRecalculation();
    });
  });

  // 首页次级案例按钮
  $("btn-sample-washer").addEventListener("click", () => runScenario("washer_repair"));
  $("btn-sample-blurry").addEventListener("click", () => runScenario("blurry_quote"));

  // 拖拽上传
  const dropzone = $("dropzone");
  const fileInput = $("quote-file-input");
  const cameraInput = $("quote-camera-input");
  fileInput.addEventListener("change", (e) => {
    if (e.target.files && e.target.files[0]) {
      uploadQuoteFile(e.target.files[0]);
      fileInput.value = "";
    }
  });
  if (cameraInput) {
    cameraInput.addEventListener("change", (e) => {
      if (e.target.files && e.target.files[0]) {
        uploadQuoteFile(e.target.files[0]);
        cameraInput.value = "";
      }
    });
  }
  dropzone.addEventListener("dragover", (e) => {
    e.preventDefault();
    dropzone.classList.add("dragover");
  });
  dropzone.addEventListener("dragleave", () => dropzone.classList.remove("dragover"));
  dropzone.addEventListener("drop", (e) => {
    e.preventDefault();
    dropzone.classList.remove("dragover");
    if (e.dataTransfer.files && e.dataTransfer.files[0]) uploadQuoteFile(e.dataTransfer.files[0]);
  });

  $("btn-manual-start").addEventListener("click", () => startManualEntry($("quick-category").value));
  $("btn-refresh-records").addEventListener("click", loadRecords);

  document.querySelectorAll("[data-quick-preset]").forEach((btn) => {
    btn.addEventListener("click", () => runScenario(btn.dataset.quickPreset));
  });

  $("btn-toggle-image").addEventListener("click", () => $("raw-image-panel").classList.toggle("hidden"));
  $("btn-close-image").addEventListener("click", () => $("raw-image-panel").classList.add("hidden"));

  $("btn-switch-manual-clean").addEventListener("click", () => {
    state.parseWarning = null;
    state.assessmentWarnings = [];
    state.declaredTotalAmount = null;
    state.needsManualEntry = false;
    state.quoteItems = state.quoteItems.map((qi) => ({
      ...qi,
      name: qi.name.replace(/（模糊）|\(模糊\)/g, "").trim() || "维修项目",
      description: "",
      confidence: 1.0,
      confirmed: true,
    }));
    updateWarningBannerUI();
    renderQuoteTable();
    const firstAmt = document.querySelector('#quote-items-tbody input[data-field="amount"]');
    if (firstAmt) firstAmt.focus();
    showToast("已切换为手动录入，请填写金额");
  });

  $("btn-add-line-item").addEventListener("click", () => {
    state.declaredTotalAmount = null;
    state.quoteItems.push({
      name: "",
      description: "",
      quantity: 1,
      unit: "次",
      unit_price: "",
      amount: "",
      confidence: 1.0,
      confirmed: true,
      lastEdited: "unit_price",
    });
    renderQuoteTable();
    const inputs = document.querySelectorAll('#quote-items-tbody input[data-field="name"]');
    if (inputs.length) inputs[inputs.length - 1].focus();
  });

  $("btn-add-discount-item").addEventListener("click", () => {
    state.declaredTotalAmount = null;
    state.quoteItems.push({
      name: "优惠减免",
      description: "整单优惠",
      quantity: 1,
      unit: "次",
      unit_price: "",
      amount: -50,
      confidence: 1.0,
      confirmed: true,
      lastEdited: "amount",
    });
    renderQuoteTable();
    scheduleRecalculation();
  });

  $("feedback-form").addEventListener("submit", handleFeedbackSubmit);

  // 物品信息
  $("item-category").addEventListener("change", (e) => {
    const cat = e.target.value;
    state.item.category = cat;
    const defaultLife = state.defaultLifeYears[cat] || 10;
    state.item.expected_life_years = defaultLife;
    $("item-life").value = defaultLife;
    syncItemNameDatalist();
    renderQuickItemChips();
    refreshFeedbackList();
    scheduleRecalculation();
  });
  $("item-name").addEventListener("input", (e) => {
    state.item.name = e.target.value;
    scheduleRecalculation();
  });
  $("item-price").addEventListener("input", (e) => {
    state.item.purchase_price = e.target.value === "" ? "" : parseFloat(e.target.value);
    clearSpokenInferred("price");
    syncQuickPickerHighlights();
    scheduleRecalculation();
  });
  document.querySelectorAll("[data-set-price]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const val = parseFloat(btn.dataset.setPrice);
      state.item.purchase_price = val;
      $("item-price").value = val;
      clearSpokenInferred("price");
      syncQuickPickerHighlights();
      scheduleRecalculation();
    });
  });
  $("item-date").addEventListener("change", (e) => {
    state.item.purchase_date = e.target.value;
    clearSpokenInferred("age");
    syncQuickPickerHighlights();
    scheduleRecalculation();
  });
  $("item-life").addEventListener("input", (e) => {
    state.item.expected_life_years = e.target.value === "" ? "" : parseFloat(e.target.value);
    scheduleRecalculation();
  });
  $("item-repairs").addEventListener("input", (e) => {
    state.item.repair_count = parseInt(e.target.value || "0", 10);
    scheduleRecalculation();
  });
  $("item-brand-model").addEventListener("input", (e) => {
    state.item.brand_model = e.target.value;
    scheduleRecalculation();
  });
  $("item-warranty").addEventListener("input", (e) => {
    state.item.warranty = e.target.value;
    scheduleRecalculation();
  });

  document.querySelectorAll("[data-set-age]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const yrs = parseFloat(btn.dataset.setAge);
      state.item.purchase_date = yearsAgoISO(yrs);
      $("item-date").value = state.item.purchase_date;
      clearSpokenInferred("age");
      syncQuickPickerHighlights(yrs);
      scheduleRecalculation();
    });
  });

  // 结论卡工具栏与话术区
  $("btn-open-sim-modal").addEventListener("click", openSimModal);
  $("btn-open-chat-modal").addEventListener("click", () => openChatModal());
  $("btn-open-family-modal").addEventListener("click", openFamilyModal);
  const openCompareBtn = $("btn-open-compare-modal");
  if (openCompareBtn) openCompareBtn.addEventListener("click", openCompareModal);
  $("btn-read-conclusion").addEventListener("click", () => {
    if (state.assessment) speakText(buildElderSpokenScript(state.assessment), state.elderMode);
  });
  $("btn-open-bigcard").addEventListener("click", () => openBigCardModal());
  $("btn-copy-all-scripts").addEventListener("click", () => {
    if (!state.assessment) return;
    const all = (state.assessment.negotiate_questions || []).map((q, idx) => `${idx + 1}. ${q}`).join("\n");
    copyWithFeedback(all, null);
  });

  // 参考价目表弹窗
  $("btn-open-references").addEventListener("click", openReferencesModal);
  $("btn-close-references").addEventListener("click", closeReferencesModal);
  $("ref-modal-backdrop").addEventListener("click", closeReferencesModal);

  // 家人摘要与核价长图弹窗
  $("msb-share-btn").addEventListener("click", openFamilyModal);
  const jumpDecision = () => $("decision-section").scrollIntoView({ behavior: "smooth", block: "start" });
  $("msb-jump-decision").addEventListener("click", jumpDecision);
  $("msb-jump-decision").addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      jumpDecision();
    }
  });
  $("tab-family-text").addEventListener("click", () => setFamilyModalTab("text"));
  $("tab-family-poster").addEventListener("click", () => setFamilyModalTab("poster"));
  $("btn-generate-poster").addEventListener("click", () => setFamilyModalTab("poster"));
  $("btn-download-poster").addEventListener("click", downloadFamilyPoster);
  $("btn-close-family-modal").addEventListener("click", closeFamilyModal);
  $("family-modal-backdrop").addEventListener("click", closeFamilyModal);
  $("btn-speak-summary").addEventListener("click", () => {
    speakText($("family-summary-text").textContent || "", state.elderMode);
  });
  $("btn-copy-family-summary").addEventListener("click", () => {
    copyWithFeedback($("family-summary-text").textContent || "", $("btn-copy-family-summary"));
  });

  // 修换试算器弹窗
  $("btn-close-sim-modal").addEventListener("click", closeSimModal);
  $("sim-modal-backdrop").addEventListener("click", closeSimModal);
  $("btn-sim-restore").addEventListener("click", () => {
    state.sim = null;
    openSimModal();
  });

  // 帮我砍价弹窗
  $("btn-close-chat-modal").addEventListener("click", closeChatModal);
  $("chat-modal-backdrop").addEventListener("click", closeChatModal);
  document.querySelectorAll("[data-chat-tone]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.chatTone = btn.dataset.chatTone;
      document.querySelectorAll("[data-chat-tone]").forEach((b) => {
        b.classList.toggle("active", b.dataset.chatTone === state.chatTone);
      });
    });
  });
  document.querySelectorAll("#chat-excuse-chips [data-chat-excuse]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const excuse = btn.dataset.chatExcuse || "";
      const inp = $("chat-question-input");
      if (inp) inp.value = excuse;
      sendChatQuestion(excuse);
    });
  });
  $("btn-chat-send").addEventListener("click", () => sendChatQuestion($("chat-question-input").value));
  $("chat-question-input").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      sendChatQuestion($("chat-question-input").value);
    }
  });
  $("btn-chat-try").addEventListener("click", () => {
    const firstItem = state.assessment && state.assessment.quote_items[0] ? state.assessment.quote_items[0].name : "加氟";
    sendChatQuestion(`师傅说${firstItem}就得这个价，我该怎么问？`);
  });

  // 租房助手弹窗
  $("btn-close-rent-modal").addEventListener("click", closeRentModal);
  $("rent-modal-backdrop").addEventListener("click", closeRentModal);
  $("rent-form-grid").querySelectorAll("select, input").forEach((el) => {
    el.addEventListener("input", updateRentAdvice);
    el.addEventListener("change", updateRentAdvice);
  });
  $("btn-copy-rent-msg").addEventListener("click", () => {
    copyWithFeedback(state.rentLastMessage, $("btn-copy-rent-msg"));
  });
  $("btn-rent-start-case").addEventListener("click", () => {
    closeRentModal();
    runScenario("rent_student");
  });

  // 术语词典弹窗
  $("btn-close-glossary-modal").addEventListener("click", closeGlossaryModal);
  $("glossary-modal-backdrop").addEventListener("click", closeGlossaryModal);

  // 大字卡弹窗
  $("btn-close-bigcard").addEventListener("click", closeBigCardModal);
  $("bigcard-modal-backdrop").addEventListener("click", closeBigCardModal);
  $("btn-bigcard-speak").addEventListener("click", () => {
    speakText(state.bigCardQuestions[state.bigCardIndex] || "", true);
  });
  $("btn-bigcard-next").addEventListener("click", () => {
    if (!state.bigCardQuestions.length) return;
    state.bigCardIndex = (state.bigCardIndex + 1) % state.bigCardQuestions.length;
    renderBigCard();
  });

  // 同设备双报价单横向对比弹窗
  const closeCmpBtn = $("btn-close-compare-modal");
  if (closeCmpBtn) closeCmpBtn.addEventListener("click", closeCompareModal);
  const cmpBackdrop = $("compare-modal-backdrop");
  if (cmpBackdrop) cmpBackdrop.addEventListener("click", closeCompareModal);
  const cmpCopyBtn = $("btn-compare-copy-names");
  if (cmpCopyBtn) cmpCopyBtn.addEventListener("click", copyNamesToCompare);
  const cmpAddBtn = $("btn-compare-add-row");
  if (cmpAddBtn) cmpAddBtn.addEventListener("click", addCompareRow);
  const cmpRunBtn = $("btn-compare-run");
  if (cmpRunBtn) cmpRunBtn.addEventListener("click", runDualComparison);

  // 悬浮朗读条
  $("btn-tts-pause").addEventListener("click", () => {
    if (!("speechSynthesis" in window)) return;
    if (window.speechSynthesis.paused) {
      window.speechSynthesis.resume();
      $("btn-tts-pause").textContent = "暂停";
    } else {
      window.speechSynthesis.pause();
      $("btn-tts-pause").textContent = "继续";
    }
  });
  $("btn-tts-repeat").addEventListener("click", () => speakText(state.ttsText, state.ttsSlow));
  $("btn-tts-speed").addEventListener("click", () => speakText(state.ttsText, !state.ttsSlow));
  $("btn-tts-stop").addEventListener("click", stopSpeaking);

  // ESC 键关闭所有弹窗
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      [
        "family-modal",
        "references-modal",
        "sim-modal",
        "chat-modal",
        "rent-modal",
        "glossary-modal",
        "bigcard-modal",
        "compare-modal",
      ].forEach((id) => {
        const el = $(id);
        if (el) el.classList.add("hidden");
      });
    }
  });

  window.addEventListener("hashchange", restoreFromHash);
}

// ==================== 应用初始化 ====================

async function init() {
  bindEvents();

  const path = window.location.pathname;
  if (path === "/senior") {
    applyElderMode(true, { persist: true, toast: false, syncUrl: false });
  } else if (path === "/standard") {
    applyElderMode(false, { persist: true, toast: false, syncUrl: false });
  } else {
    try {
      if (localStorage.getItem(ELDER_MODE_STORAGE_KEY) === "1") {
        applyElderMode(true, { persist: false, toast: false, syncUrl: false });
      }
    } catch {
      // ignore
    }
  }

  renderLocalFeedbackSummary();

  const [presetsRes, aiStatusRes, refsRes] = await Promise.allSettled([
    fetchPresets(),
    fetchAiStatus(),
    fetchReferences(""),
  ]);

  if (presetsRes.status === "fulfilled" && presetsRes.value) {
    const data = presetsRes.value;
    state.demoMode = Boolean(data.demo_mode_default);
    state.aiConfigured = Boolean(data.ai);
    state.categories = data.categories || state.categories;
    state.defaultLifeYears = data.default_life_years || state.defaultLifeYears;
    state.presets = data.presets || [];
  } else {
    showToast("加载样例失败，请检查本地服务是否已启动");
  }

  if (aiStatusRes.status === "fulfilled" && aiStatusRes.value) {
    const ai = aiStatusRes.value;
    if (typeof ai.configured === "boolean") {
      state.aiConfigured = ai.configured;
    } else if (typeof ai.ai === "boolean") {
      state.aiConfigured = ai.ai;
    }
    state.aiStatus = ai;
  }

  if (refsRes.status === "fulfilled" && Array.isArray(refsRes.value)) {
    state.referencesByCategory = groupReferencesByCategory(refsRes.value);
    syncItemNameDatalist();
    renderQuickItemChips();
  }

  updateDemoModeUI();
  renderPresetDeck();
  updateCityTierUI();
  await restoreFromHash();
}

init();
