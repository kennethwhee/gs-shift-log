"use strict";

/* [FBHE-VIBRATION-SHADOW-V1] */
/* [FBHE-OPERATIONS-CONTROL-V1] */
(() => {
  const API_URL = "/api/blower-history";
  const OIS_REQUEST_API_URL = "/api/ois-data-requests";
  const AUTH_STORAGE_KEY = "gsShiftLog.currentUser";
  const AVERAGE_PERIOD_STORAGE_KEY = "gsShiftLog.blowerHistory.averagePeriod";
  const FBHE_OIS_REPORT_CACHE_KEY = "gsShiftLog.blowerHistory.fbheOisReportCache.v1";
  const FBHE_OIS_LAST_RANGE_KEY = "gsShiftLog.blowerHistory.fbheOisLastRange.v1";
  const FBHE_OIS_LEGACY_MIGRATION_KEY = "gsShiftLog.blowerHistory.fbheOisLegacyMigration.v1";
  const MOBILE_MONITORING_QUERY = "(max-width: 700px), (max-width: 1024px) and (hover: none) and (pointer: coarse)";
  const DATAPARC_RUNTIME_PILOT_TAG = "104ETH03AN602";
  const DATAPARC_RUNTIME_ASSET_TAGS = new Set([
    "104ETH03AN601", "104ETH03AN602",
    "104ETG30AN601", "104ETG30AN602", "204ETG30AN601", "204ETG30AN602",
    "104SDF01AN001", "104SDF01AN002", "204SDF01AN001", "204SDF01AN002",
    "204LMDF01AN001",
  "104HHL60AP611", "104HHL60AP621", "104HHL60AP631",
  "204HHL60AP611", "204HHL60AP621", "204HHL60AP631",
  "104HHL10AN611", "104HHL10AN621", "104HHL10AN631",
  "204HHL10AN611", "204HHL10AN621", "204HHL10AN631",
"103HRJ01AN601", "103HRJ01AN602", "203HRJ01AN601", "203HRJ01AN602"
  ]);
  const DATAPARC_RUNTIME_KNOWN_SOURCE = "GSPOGE.ABB_DCS.003ETH03AN602XB04";

  function isDataParcRuntimeAsset(asset) {
    return DATAPARC_RUNTIME_ASSET_TAGS.has(String(asset?.tagNumber || "").trim().toUpperCase());
  }

  function isDataParcRunSignalTag(tag) {
    return typeof tag === "string" && tag.length <= 200 &&
      /^GSPOGE\.ABB_DCS\.[A-Z0-9][A-Z0-9._-]*$/.test(tag);
  }

  function savedDataParcRunSignal(asset) {
    if (asset?.tagNumber === DATAPARC_RUNTIME_PILOT_TAG) return DATAPARC_RUNTIME_KNOWN_SOURCE;
    const saved = String(asset?.dataParcTag || "").trim();
    return isDataParcRuntimeAsset(asset) && isDataParcRunSignalTag(saved) && saved !== DATAPARC_RUNTIME_KNOWN_SOURCE ? saved : "";
  }

  // The legacy cycle anchor can represent a confirmed first startup. Keep that
  // explicit provenance visible instead of inventing a V-Belt replacement.
  function isInitialStartupBasis(asset) {
    return asset?.tagNumber === "204LMDF01AN001" && asset.cycleBasisKind === "initial_startup" &&
      Number.isFinite(Date.parse(asset.initialStartedAt || "")) &&
      Date.parse(asset.initialStartedAt) === Date.parse(asset.lastReplacementAt || "");
  }

  function cycleReferenceLabel(asset, short = false) {
    if ((window.BlowerUnifiedRefresh?.verifiedCompletionWindow?.(asset) || (window.BlowerUnifiedRefresh?.verifiedFbhe1bStandby?.(asset) || window.BlowerUnifiedRefresh?.verifiedFbhe2cStandby?.(asset) || window.BlowerUnifiedRefresh?.verifiedFbhe1aRuntime?.(asset))) || (window.BlowerUnifiedRefresh?.verifiedLimestone2aFirstRun?.(asset) || window.BlowerUnifiedRefresh?.verifiedLimestone1bFirstRun?.(asset))) return "교체일";
    if (window.BlowerUnifiedRefresh?.rolePriorityReview?.(asset)) return "상위 보직 교체 기준";
    if (asset?.replacementAutoCycle?.normalizationVersion === 4 && asset.replacementAutoCycle.registeredRuntimeRange === true) return "RUN 조회기준";
    return isInitialStartupBasis(asset) ? "최초 기동" : short ? "최근 교체" : "최근 V-Belt 교체";
  }

  function cycleReferenceDisplay(asset) {
    if ((window.BlowerUnifiedRefresh?.verifiedCompletionWindow?.(asset) || (window.BlowerUnifiedRefresh?.verifiedFbhe1bStandby?.(asset) || window.BlowerUnifiedRefresh?.verifiedFbhe2cStandby?.(asset) || window.BlowerUnifiedRefresh?.verifiedFbhe1aRuntime?.(asset))) || (window.BlowerUnifiedRefresh?.verifiedLimestone2aFirstRun?.(asset) || window.BlowerUnifiedRefresh?.verifiedLimestone1bFirstRun?.(asset))) return formatDate(asset.lastReplacementAt);
    const priority = window.BlowerUnifiedRefresh?.rolePriorityReview?.(asset);
    if (priority) return priority.selected.timePrecision === "minute"
      ? formatKstDateTimeDisplay(priority.selected.selectedCompletionAt)
      : `${priority.selected.selectedWorkDate} · 완료 시각 미기록`;
    const confirmedAt = asset?.replacementAutoCycle?.confirmedReplacementAt;
    if (asset?.replacementAutoCycle?.clockKnown === true && asset.replacementAutoCycle.completionClockConflict !== true && Number.isFinite(Date.parse(confirmedAt || "")))
      return formatKstDateTimeDisplay(confirmedAt);
    if (asset?.replacementAutoCycle?.normalizationVersion === 4 && asset.replacementAutoCycle.registeredRuntimeRange === true)
      return formatKstDateTimeDisplay(asset.dataParcRuntimeBasis?.startAt || asset.replacementAutoCycle.rangeStartAt || asset.lastReplacementAt);
    return isInitialStartupBasis(asset) ? formatKstDateTimeDisplay(asset.initialStartedAt) : formatDate(asset.lastReplacementAt);
  }

  function initialStartupEvidence(asset) {
    if (!isInitialStartupBasis(asset)) return null;
    return getAssetEvents(asset.tagNumber).find(event => event.eventType === "startup" &&
      event.sourceType === "initial_startup_confirmed" &&
      Date.parse(event.eventDate) === Date.parse(asset.initialStartedAt)) || null;
  }

  const state = {
    data: null,
    activeType: "all",
    statusFilter: "all",
    overviewFilter: "all",
    overviewFilterType: "",
    overviewResolutionOpen: false,
    diagnosticToolsVisible: false,
    diagnosticToolsSession: "",
    historyAssetTag: "",
    historyDrawnLocked: false,
    subview: "overview",
    busy: false,
    assetsDrawnLocked: false,
    backfillRunning: false,
    auditRunning: false,
    operationSyncCompleted: false,
    assetManagerAutoName: true,
    serverClockOffsetMs: 0,
    runtimeEditOriginalDate: "",
    replacementEditSnapshot: null,
    historyEventEditSnapshot: null,
    historyDeleteSnapshot: null,
    historyDeleteToken: "",
    historyDeleteSubmitting: false,
    vibrationReport: null,
    vibrationReportRangeKey: "",
    vibrationPolling: false,
    vibrationPollRequestIds: [],
    vibrationPreset: "cycle",
    unifiedRefreshBusy: false,
    unifiedRefreshToken: "",
    unifiedRefreshClientMode: "",
    unifiedRefreshResults: [],
    limestoneRunPreviews: Object.create(null), // Session-only RUN observations; never a V-Belt total.
    unifiedRefreshProgressPct: 0,
    unifiedRefreshProgressText: "통합조회 대기",
    unifiedRefreshProgressTarget: 0,
    unifiedRefreshProgressProcessed: 0,
    unifiedLogResume: null,
    unifiedLogResumeOwner: "",
    unifiedRuntimeResume: null,
    unifiedRuntimeResumeOwner: "",
    unifiedFeedbackDismissed: false,
    dataparcRuntimeBusy: false,
    dataparcConfirmedGapRecovery: null,
    dataparcRolePriorityRecovery: null,
    dataparcRuntimeTag: "",
    dataparcRuntimeStatus: ""
  };

  const elements = {};
  let dataLoadSequence = 0;
  let dataMutationVersion = 0;
  let pendingDataMutations = 0;
  let blockingDataLoad = 0;
  let actionBusy = false;

  function byId(id) {
    return document.getElementById(id);
  }

  function cacheElements() {
    [
      "authNotice",
      "managementMenu",
      "managementCandidateBadge",
      "advancedManagementTools",
      "diagnosticToolsToggle",
      "historyRecoveryTools",
      "historicalBackfillNotice",
      "overviewBackfillCallout",
      "overviewBackfillTitle",
      "overviewBackfillSummary",
      "overviewBackfillButton",
      "typeTabs",
      "candidateCountBadge",
      "statusFilters",
      "visibleAssetCount",
      "settingsSummary",
      "settingsUpdated",
      "assetManagerButton",
      "settingsButton",
      "missingTagsNotice",
      "averagePanel",
      "averageHeadline",
      "averageSubline",
      "averagePeriodValue",
      "averagePeriodUnit",
      "averageMetrics",
      "averageAssets",
      "vibrationShadowPanel",
      "vibrationHeadline",
      "vibrationStartDate",
      "vibrationEndDate",
      "vibrationQueryButton",
      "vibrationRequeryButton",
      "vibrationApplyButton",
      "vibrationStatus",
      "vibrationMetrics",
      "vibrationTableWrap",
      "vibrationBody",
      "vibrationEmpty",
      "activeTypeTitle",
      "assetGroups",
      "historyFilter",
      "historyBody",
      "historyEmpty",
      "scanDays",
      "scanButton",
      "historicalBackfillButton",
      "candidateList",
      "candidateEmpty",
      "auditHistoryButton",
      "overviewRefreshPanel", "overviewLatestQueryAt", "overviewLatestQueryDetail",
      "refreshButton", "overviewRefreshPercent", "overviewRefreshProgressText", "overviewRefreshProgressTrack", "overviewRefreshProgressBar",
      "unifiedRefreshStatus", "unifiedRefreshText", "unifiedRefreshDetails", "unifiedRefreshSummary", "unifiedRefreshList",
      "blowerQueryOverlay", "blowerQueryPhase", "blowerQueryElapsed", "blowerQueryProgress",
      "blowerQueryDismiss", "unifiedRefreshResume",
      "unifiedRefreshDiagnostics", "unifiedRefreshDiagnosticText",
      "overviewRefreshInlineStatus", "overviewRefreshCount", "overviewRefreshElapsed", "overviewRefreshButtonLabel",
      "historyRuntimeQueryButton",
      "dataparcRuntimeDialog",
      "dataparcRuntimeForm",
      "dataparcRuntimeDialogTag",
      "dataparcRuntimeDialogAsset",
      "dataparcRuntimeStartAt",
      "dataparcRuntimeSourceSettings",
      "dataparcRuntimeSourceTag",
      "dataparcRuntimeSourceSummary",
      "dataparcRuntimeSourceHelp",
      "dataparcRuntimeConfirmSignal",
      "dataparcRuntimeConfirmField",
      "dataparcRuntimeMinimum",
      "dataparcRuntimePreviousBasis",
      "dataparcRuntimeRangeWarning",
      "dataparcRuntimeSubmitButton",
      "recordDialog",
      "recordForm",
      "recordMode",
      "recordTag",
      "candidateId",
      "recordEventId",
      "recordExpectedEventUpdatedAt",
      "runtimeEditResetToPending",
      "recordDialogEyebrow",
      "recordDialogTitle",
      "recordAssetLabel",
      "recordDateLabel",
      "recordDate",
      "issueTypeField",
      "issueType",
      "actionTypeField",
      "actionType",
      "replacementRunningField",
      "replacementRunning",
      "replacementStartupAtField",
      "replacementStartupAt",
      "runtimeHoursField",
      "runtimeHours",
      "runtimeStateField",
      "runtimeState",
      "runtimeStateLabel",
      "runtimeCycleSummary",
      "runtimeEditPendingField",
      "runtimeEditPendingButton",
      "recordNoteLabel",
      "recordNote",
      "candidateSourcePreview",
      "recordSaveButton",
      "settingsDialog",
      "settingsForm",
      "settingsDialogTitle",
      "cycleDays",
      "warningDays",
      "criticalDays",
      "clearSettingsButton",
      "assetManagerDialog",
      "assetManagerForm",
      "assetManagerDialogTitle",
      "assetManagerDialogIntro",
      "assetManagerTarget",
      "assetManagerUpdated",
      "assetManagerMode",
      "assetOriginalTag",
      "assetExpectedUpdatedAt",
      "assetBlowerType",
      "assetUnitNo",
      "assetGroup",
      "assetGroupField",
      "assetPositionLabel",
      "assetDisplayName",
      "assetTagNumber",
      "assetTagHelp",
      "assetSortOrder",
      "assetEnabled",
      "assetChangeNote",
      "assetManagerHelp",
      "assetManagerSaveButton",
      "replacementEditDialog",
      "replacementEditForm",
      "replacementEditAsset",
      "replacementEditDate",
      "replacementEditIssueType",
      "replacementEditOperation",
      "replacementEditPreserveOption",
      "replacementEditStartupField",
      "replacementEditStartupAt",
      "replacementEditStoppedField",
      "replacementEditStoppedAt",
      "replacementEditNote",
      "replacementEditPreview",
      "replacementEditError",
      "replacementEditSaveButton",
      "historyEventEditDialog",
      "historyEventEditForm",
      "historyEventEditAsset",
      "historyEventEditSource",
      "historyEventEditType",
      "historyEventEditDate",
      "historyEventEditRuntime",
      "historyEventEditIssue",
      "historyEventEditAction",
      "historyEventEditNote",
      "historyEventEditReason",
      "historyEventEditError",
      "historyEventEditSave",
      "historyDeleteDialog",
      "historyDeleteForm",
      "historyDeleteAsset",
      "historyDeleteTarget",
      "historyDeletePreview",
      "historyDeleteReason",
      "historyDeleteError",
      "historyDeleteConfirm",
      "historyDeleteCancel",
      "historyDialog",
      "historyDialogTitle",
      "historyDialogAsset",
      "historyCycleSummary",
      "historyRuntimeStateButton",
      "historyRuntimeCorrectionButton",
      "limestoneBasisButton", "limestoneBasisDialog", "limestoneBasisForm",
      "limestoneBasisAsset", "limestoneBasisPrevious", "limestoneBasisAt",
      "limestoneBasisEvidence", "limestoneBasisError", "limestoneBasisSave",
      "assetHistoryList",
      "toast"
    ].forEach(id => {
      elements[id] = byId(id);
    });
  }

  function escapeHtml(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function getCurrentUser() {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);

    if (!raw) return null;

    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }

  function getSessionToken() {
    const user = getCurrentUser();
    return String(user?.sessionToken || user?.session_token || "").trim();
  }

  function getAuthHeaders(extra = {}, unifiedRefresh = false) {
    const token = getSessionToken();

    return {
      Accept: "application/json",
      // An explicitly started desktop query keeps its mode when DevTools or
      // window resizing changes layout. Session/permission guards remain live.
      "X-GS-Client-Mode": unifiedRefresh && state.unifiedRefreshBusy && state.unifiedRefreshClientMode === "desktop"
        ? "desktop" : isMobileMonitoringView() ? "mobile-monitoring" : "desktop",
      ...extra,
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    };
  }

  function hasAuthenticatedWriteAccess(data = state.data) {
    if (!data) return false;

    const explicitPermission = data?.permissions?.canWrite;
    return typeof explicitPermission === "boolean"
      ? explicitPermission
      : Boolean(data.user);
  }

  function isPublicMonitoringView() {
    return Boolean(state.data) && !hasAuthenticatedWriteAccess();
  }

  function isMobileMonitoringView() {
    return Boolean(window.matchMedia?.(MOBILE_MONITORING_QUERY).matches);
  }

  function stopMobileMutation(event) {
    if (isMobileMonitoringView()) {
      event?.preventDefault?.();
      showToast("모바일에서는 현황과 이력 조회만 가능합니다.");
      return true;
    }

    if (hasAuthenticatedWriteAccess()) return false;

    event?.preventDefault?.();
    showToast("공유 조회에서는 변경할 수 없습니다.");
    return true;
  }

  function applyPublicMonitoringMode() {
    const publicMonitoring = isPublicMonitoringView();
    document.body.classList.toggle("public-monitoring", publicMonitoring);

    if (!publicMonitoring) return;

    if (state.subview === "detect") switchSubview("overview");
    if (elements.recordDialog?.open) elements.recordDialog.close();
    if (elements.replacementEditDialog?.open) elements.replacementEditDialog.close();
    if (elements.historyEventEditDialog?.open) elements.historyEventEditDialog.close();
    state.historyEventEditSnapshot = null;
    if (elements.historyDeleteDialog?.open) elements.historyDeleteDialog.close();
    state.historyDeleteSnapshot = null;
    state.historyDeleteToken = "";
    if (elements.dataparcRuntimeDialog?.open) elements.dataparcRuntimeDialog.close();
    if (elements.settingsDialog?.open) elements.settingsDialog.close();
    if (elements.assetManagerDialog?.open) elements.assetManagerDialog.close();

    elements.candidateCountBadge.hidden = true;
    elements.candidateList.replaceChildren();
    elements.candidateEmpty.hidden = true;
    elements.overviewBackfillCallout.hidden = true;
    elements.historicalBackfillNotice.hidden = true;
  }

  function applyMobileMonitoringMode() {
    const mobile = isMobileMonitoringView();
    document.body.classList.toggle("mobile-monitoring", mobile);

    if (!mobile) return;

    if (state.subview === "detect") switchSubview("overview");
    if (elements.recordDialog?.open) elements.recordDialog.close();
    if (elements.replacementEditDialog?.open) elements.replacementEditDialog.close();
    if (elements.historyEventEditDialog?.open) elements.historyEventEditDialog.close();
    state.historyEventEditSnapshot = null;
    if (elements.historyDeleteDialog?.open) elements.historyDeleteDialog.close();
    state.historyDeleteSnapshot = null;
    state.historyDeleteToken = "";
    if (elements.dataparcRuntimeDialog?.open) elements.dataparcRuntimeDialog.close();
    if (elements.settingsDialog?.open) elements.settingsDialog.close();
    if (elements.assetManagerDialog?.open) elements.assetManagerDialog.close();
  }

  function parseRetryAfterMs(value) {
    const text = String(value || "").trim();
    if (!text) return 0;

    const seconds = Number(text);
    if (Number.isFinite(seconds)) {
      return Math.max(0, Math.round(seconds * 1000));
    }

    const retryAt = new Date(text);
    return Number.isNaN(retryAt.getTime())
      ? 0
      : Math.max(0, retryAt.getTime() - Date.now());
  }

  function waitForMilliseconds(milliseconds) {
    return new Promise(resolve => {
      window.setTimeout(resolve, Math.max(0, Number(milliseconds) || 0));
    });
  }

  async function apiRequest(options = {}) {
    const changesHistory = (options.method || "GET") !== "GET" &&
      (options.url || API_URL) === API_URL &&
      options.body?.action !== "history_event_delete_preview" &&
      hasAuthenticatedWriteAccess();
    if (!changesHistory) return sendApiRequest(options);

    // A read begun before or during a write must never repaint its old snapshot.
    // Keep this invalidation even when the response is lost after a commit.
    dataMutationVersion += 1;
    pendingDataMutations += 1;
    blockingDataLoad = 0;
    renderBusyState();
    try {
      return await sendApiRequest(options);
    } finally {
      dataMutationVersion += 1;
      pendingDataMutations -= 1;
      renderBusyState();
    }
  }

  async function sendApiRequest(options = {}) {
    if (options.unifiedRefresh === true) assertUnifiedRefreshWritable();
    const method = options.method || "GET";

    if (method !== "GET" && !hasAuthenticatedWriteAccess()) {
      throw new Error("공유 조회에서는 변경할 수 없습니다.");
    }

    const timeoutMs = Math.max(0, Number(options.timeoutMs) || (options.unifiedRefresh === true ? 30000 : 0));
    const controller = timeoutMs > 0 && typeof AbortController !== "undefined"
      ? new AbortController()
      : null;
    let timeoutId = null;
    let response;
    let text;

    try {
      // Bound both headers and the response body. The deadline still releases
      // the UI if an old browser/transport cannot honour AbortController.
      const read = async () => {
        const received = await fetch(options.url || API_URL, {
          method,
          headers: getAuthHeaders(
            options.body ? { "Content-Type": "application/json; charset=utf-8" } : {},
            options.unifiedRefresh === true
          ),
          cache: "no-store",
          body: options.body ? JSON.stringify(options.body) : undefined,
          ...(controller ? { signal: controller.signal } : {})
        });
        return { response: received, text: await received.text() };
      };
      const deadline = timeoutMs > 0 ? new Promise((_, reject) => {
        timeoutId = window.setTimeout(() => {
          const timeout = new Error("서버 응답 시간이 초과되었습니다.");
          timeout.name = "AbortError";
          reject(timeout);
          controller?.abort();
        }, timeoutMs);
      }) : null;
      const received = await (deadline ? Promise.race([read(), deadline]) : read());
      response = received.response;
      text = received.text;
    } catch (cause) {
      const timedOut = cause?.name === "AbortError" && timeoutMs > 0;
      const error = new Error(timedOut ? "서버 응답 시간이 초과되었습니다." : "서버에 연결할 수 없습니다.");
      error.status = timedOut ? 504 : 0;
      error.code = timedOut ? "REQUEST_TIMEOUT" : "NETWORK_ERROR";
      error.retryable = true;
      error.cause = cause;
      throw error;
    } finally {
      if (timeoutId !== null) window.clearTimeout(timeoutId);
    }

    if (options.unifiedRefresh === true) assertUnifiedRefreshWritable();
    let result = {};
    let invalidJson = false;

    if (text.trim()) {
      try {
        result = JSON.parse(text);
        if (!result || typeof result !== "object" || Array.isArray(result)) { result = {}; invalidJson = true; }
      } catch {
        invalidJson = true;
      }
    }

    if (!response.ok || result.ok === false) {
      // Cloudflare RFC 9457 responses use title/detail/error_code, not message.
      const cfProblem = result.cloudflare_error === true;
      const safeText = value => {
        const text = typeof value === "string" ? value : "";
        const token = getSessionToken();
        return (token ? text.replaceAll(token, "[인증정보 숨김]") : text).replace(/[\u0000-\u001f]/g, " ").slice(0, 600);
      };
      const headerCode = response.headers.get("CF-Error-Type") || "";
      const cfCode = headerCode || (cfProblem ? String(result.error_code || "") : "") ||
        (invalidJson ? text.match(/(?:error\s*code\s*:?|error\s*)\s*(1[0-9]{3})\b/i)?.[1] || "" : "");
      const error = new Error(safeText(result.message) || (cfProblem ? safeText(result.title) : "") || `요청 실패 (HTTP ${response.status})`);
      error.status = response.status;
      error.cloudflareCode = /^(?:1[0-9]{3}|5[0-9]{2})$/.test(cfCode) ? cfCode : "";
      error.code = safeText(result.code).slice(0, 120) || (error.cloudflareCode ? "CLOUDFLARE_" + error.cloudflareCode : "HTTP_ERROR");
      if (error.code === "SILO_BASIS_STORAGE_FAILED" &&
          ["LOOKUP", "LOAD_PROOF", "VALIDATE_PREFIX", "BUILD_CERTIFICATE", "DERIVE_APPEND_BASE", "ATOMIC_BATCH", "REPLAY_CHECK"].includes(result.diagnostic?.stage) &&
          ["UNKNOWN", "D1_CONSTRAINT", "D1_QUERY_LIMIT", "D1_QUERY_INVALID", "D1_REQUEST_LIMIT", "D1_CAPACITY_LIMIT", "D1_TIMEOUT", "D1_BUSY", "D1_UNAVAILABLE"].includes(result.diagnostic?.reason)) {
        error.diagnostic = { stage: result.diagnostic.stage, reason: result.diagnostic.reason };
      }
      error.retryable = result.retryable === false ? false : result.retryable === true || [429, 502, 503, 504].includes(response.status);
      error.retryAfterMs = parseRetryAfterMs(response.headers.get("Retry-After"));
      if (!error.retryAfterMs && cfProblem && Number.isFinite(result.retry_after) && result.retry_after >= 0) error.retryAfterMs = Math.min(30000, result.retry_after * 1000);
      error.cfRay = safeText(response.headers.get("CF-Ray") || (cfProblem ? result.ray_id || result.instance : ""));
      error.responseKind = !text.trim() ? "empty" : invalidJson ? (/^\s*</.test(text) ? "HTML" : "text") : "JSON";
      error.serverDetail = cfProblem ? safeText(result.detail) : "";
      error.serverCategory = cfProblem ? safeText(result.error_category) : "";
      // Pass only the typed server candidate for this exact failed request.
      // The shared runner and server still revalidate before a full requery.
      const boundary = result.boundaryRecovery;
      const boundaryText = value => typeof value === "string" && value.length > 0 && value.length <= 200 &&
        !/[\u0000-\u0020]/.test(value);
      const boundaryInstant = value => boundaryText(value) && /(?:Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value));
      if (error.code === "DATAPARC_APPEND_BOUNDARY_CHANGED" && boundary?.version === 1 && boundary.eligible === true &&
          boundaryText(boundary.requestId) && boundary.requestId === options.body?.requestId &&
          boundaryText(boundary.assetTag) && /^[A-Z0-9]+$/.test(boundary.assetTag) && boundary.assetTag.length <= 40 &&
          boundaryText(boundary.dataParcTag) && /^GSPOGE\.ABB_DCS\.[A-Z0-9][A-Z0-9._-]*$/.test(boundary.dataParcTag) &&
          boundaryInstant(boundary.startAt) && boundaryInstant(boundary.endAt) &&
          Date.parse(boundary.startAt) < Date.parse(boundary.endAt) &&
          Date.parse(boundary.endAt) - Date.parse(boundary.startAt) <= 366 * 86400000) {
        error.boundaryRecovery = Object.freeze({ version: 1, eligible: true, requestId: boundary.requestId,
          assetTag: boundary.assetTag, dataParcTag: boundary.dataParcTag, startAt: boundary.startAt, endAt: boundary.endAt });
      }
      error.payload = result;
      throw error;
    }

    if (invalidJson) {
      throw new Error("서버 응답 형식을 확인할 수 없습니다.");
    }

    return result;
  }

  function buildAdaptiveRetryLimits(currentLimit, defaults) {
    const normalizedCurrent = Math.floor(Number(currentLimit) || 0);
    if (normalizedCurrent <= 0) return [...defaults];

    const limits = [normalizedCurrent];

    for (const value of defaults) {
      const normalizedValue = Math.floor(Number(value) || 0);
      if (normalizedValue > 0 && normalizedValue < normalizedCurrent) {
        limits.push(normalizedValue);
      }
    }

    const fallback = limits[limits.length - 1] || normalizedCurrent;
    while (limits.length < defaults.length) limits.push(fallback);
    return limits.slice(0, defaults.length);
  }

  async function requestHistoricalAuditStep(cursor, onRetry, tuning = {}) {
    const fallbackWaits = [1200, 2400, 4800, 8000];
    const adaptiveLimits = buildAdaptiveRetryLimits(
      tuning.analysisLimit,
      [null, 2, 1, 1, 1]
    );
    const adaptiveScanLimits = buildAdaptiveRetryLimits(
      tuning.scanLimit,
      [null, 25, 10, 5, 1]
    );

    for (let attempt = 0; attempt <= fallbackWaits.length; attempt += 1) {
      try {
        const result = await apiRequest({
          method: "POST",
          body: {
            action: "historical_audit_step",
            cursor,
            analysisLimit: adaptiveLimits[attempt],
            scanLimit: adaptiveScanLimits[attempt]
          }
        });
        tuning.analysisLimit = adaptiveLimits[attempt];
        tuning.scanLimit = adaptiveScanLimits[attempt];
        return result;
      } catch (error) {
        const retryable = error?.retryable === true ||
          [0, 429, 502, 503, 504].includes(Number(error?.status));

        if (!retryable || attempt >= fallbackWaits.length) {
          throw error;
        }

        const waitMs = Math.min(
          15000,
          Math.max(250, Number(error?.retryAfterMs) || fallbackWaits[attempt])
        );
        const retryInfo = {
          attempt: attempt + 1,
          maxAttempts: fallbackWaits.length,
          waitMs,
          nextAnalysisLimit: adaptiveLimits[attempt + 1],
          nextScanLimit: adaptiveScanLimits[attempt + 1],
          status: Number(error?.status) || 0,
          code: String(error?.code || ""),
          cfRay: String(error?.cfRay || ""),
          message: String(error?.message || ""),
          diagnostics: isPlainObject(error?.payload?.diagnostics)
            ? error.payload.diagnostics
            : null
        };

        if (typeof onRetry === "function") onRetry(retryInfo);
        await waitForMilliseconds(waitMs);
      }
    }

    throw new Error("누락 진단 재시도 횟수를 초과했습니다.");
  }

  function showToast(message, type = "info") {
    if (!elements.toast) return;

    elements.toast.textContent = String(message || "");
    elements.toast.classList.toggle("error", type === "error");
    elements.toast.hidden = false;

    clearTimeout(showToast.timer);
    showToast.timer = window.setTimeout(() => {
      elements.toast.hidden = true;
    }, 3300);
  }

  function isPlainObject(value) {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
  }

  function mergeAuditSummary(current = {}, incoming = {}) {
    const output = isPlainObject(current) ? { ...current } : {};

    if (!isPlainObject(incoming)) return output;

    for (const [key, value] of Object.entries(incoming)) {
      if (["__proto__", "prototype", "constructor"].includes(key)) continue;

      const previous = output[key];

      if (typeof value === "number" && Number.isFinite(value)) {
        output[key] = (typeof previous === "number" && Number.isFinite(previous) ? previous : 0) + value;
      } else if (Array.isArray(value)) {
        output[key] = [
          ...(Array.isArray(previous) ? previous : []),
          ...value
        ];
      } else if (isPlainObject(value)) {
        output[key] = mergeAuditSummary(isPlainObject(previous) ? previous : {}, value);
      } else if (value !== undefined) {
        output[key] = value;
      }
    }

    return output;
  }

  function downloadAuditJson(payload, filename) {
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json;charset=utf-8"
    });
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement("a");

    anchor.href = objectUrl;
    anchor.download = filename;
    anchor.hidden = true;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();

    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  }

  function currentServerDate() {
    return new Date(Date.now() + Number(state.serverClockOffsetMs || 0));
  }

  function formatKstDateInput(date = currentServerDate()) {
    const parts = new Intl.DateTimeFormat("ko-KR", {
      timeZone: "Asia/Seoul",
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).formatToParts(date);

    const values = Object.fromEntries(
      parts.filter(part => part.type !== "literal").map(part => [part.type, part.value])
    );

    return `${values.year}-${values.month}-${values.day}`;
  }

  function formatKstDateTimeInput(date = currentServerDate()) {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Seoul",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23"
    }).formatToParts(date);
    const values = Object.fromEntries(
      parts.filter(part => part.type !== "literal").map(part => [part.type, part.value])
    );
    return `${values.year}-${values.month}-${values.day}T${values.hour}:${values.minute}`;
  }

  function kstDateTimeInputToIso(value) {
    const text = String(value || "").trim();
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(text)) return "";
    const parsed = new Date(`${text.length === 16 ? `${text}:00` : text}+09:00`);
    return Number.isNaN(parsed.getTime()) ? "" : parsed.toISOString();
  }

  function formatKstDateTimeDisplay(value) {
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return "-";
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Seoul",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23"
    }).formatToParts(parsed);
    const values = Object.fromEntries(
      parts.filter(part => part.type !== "literal").map(part => [part.type, part.value])
    );
    return `${values.year}-${values.month}-${values.day} ${values.hour}:${values.minute}`;
  }

  function formatKstDownloadTimestamp(date = new Date()) {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Seoul",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23"
    }).formatToParts(date);
    const values = Object.fromEntries(
      parts.filter(part => part.type !== "literal").map(part => [part.type, part.value])
    );

    return `${values.year}${values.month}${values.day}-${values.hour}${values.minute}${values.second}`;
  }

  function formatDate(value) {
    const text = String(value || "").trim();
    if (!text) return "-";

    if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
      return text;
    }

    const parsed = new Date(text);
    if (Number.isNaN(parsed.getTime())) return "-";
    return formatKstDateInput(parsed);
  }

  function roundHours(value) {
    const numberValue = Number(value);
    return Number.isFinite(numberValue) ? Math.max(0, numberValue) : 0;
  }

  function formatHours(value) {
    const hours = roundHours(value);
    return `${hours.toLocaleString("ko-KR", { maximumFractionDigits: 1 })}h`;
  }

  function formatDaysHours(value) {
    const hours = Math.max(0, roundHours(value));
    const days = Math.floor(hours / 24);
    const remainingHours = Math.floor(hours % 24);
    return `${days}일 ${remainingHours}시간`;
  }

  function formatCompactDaysHours(value) {
    const hours = Math.max(0, roundHours(value));
    const days = Math.floor(hours / 24);
    const remainingHours = Math.floor(hours % 24);
    return `${days}일·${remainingHours}h`;
  }

  function addDaysToDate(value, days) {
    const text = formatDate(value);
    const safeDays = Number(days);

    if (text === "-" || !Number.isFinite(safeDays)) return "-";

    const [year, month, day] = text.split("-").map(Number);
    if (![year, month, day].every(Number.isFinite)) return "-";

    const date = new Date(Date.UTC(year, month - 1, day));
    date.setUTCDate(date.getUTCDate() + Math.round(safeDays));
    return date.toISOString().slice(0, 10);
  }

  function formatRemainingDday(nextReplacementAt, now = new Date()) {
    const dueDate = formatDate(nextReplacementAt);
    const today = formatKstDateInput(now);
    if (dueDate === "-") return "기준 미설정";

    const [dueYear, dueMonth, dueDay] = dueDate.split("-").map(Number);
    const [todayYear, todayMonth, todayDay] = today.split("-").map(Number);
    const dueUtc = Date.UTC(dueYear, dueMonth - 1, dueDay);
    const todayUtc = Date.UTC(todayYear, todayMonth - 1, todayDay);
    const dayDifference = Math.round((dueUtc - todayUtc) / 86400000);

    if (!Number.isFinite(dayDifference)) return "기준 미설정";
    if (dayDifference === 0) return "D-DAY";
    return dayDifference > 0 ? `D-${dayDifference}` : `D+${Math.abs(dayDifference)}`;
  }

  function formatOperatingDday(remainingHours) {
    const hours = Number(remainingHours);
    if (!Number.isFinite(hours)) return "기준 미설정";
    if (Math.abs(hours) < 24) return "D-DAY";

    const days = Math.ceil(Math.abs(hours) / 24);
    return hours > 0 ? `D-${days}` : `D+${days}`;
  }

  function projectedOperatingDueDate(remainingHours, now = new Date()) {
    if (remainingHours === null || remainingHours === undefined || remainingHours === "") return "-";
    const hours = Number(remainingHours);
    if (!Number.isFinite(hours)) return "-";
    if (hours <= 0) return formatKstDateInput(now);
    return formatKstDateInput(new Date(now.getTime() + hours * 3600000));
  }

  function formatSignedRemaining(asset) {
    const coverage = typeof commonRunCoverage === "function" ? commonRunCoverage(asset) : null;
    if (coverage) return coverage.warning;
    if (!asset.lastReplacementAt) return "확정된 V-Belt 교체 이력이 없습니다.";
    if (asset.cycleStartState === "pending" && asset.runRuntime?.verified !== true)
      return isDataParcRuntimeAsset(asset) ? "RUN 조회 후 주기 계산" : "기동 등록 전 · 주기 계산 대기";
    if (asset.severity === "unset") return "교체주기 설정 필요";
    if (asset.cycleRuntimeState === "unknown") return "운전시간 확인 필요 · 기간조회 또는 누적시간 직접 보정";

    const remaining = Number(asset.remainingHours);

    if (!Number.isFinite(remaining)) return "-";

    if (remaining <= 0) {
      return `기준 ${formatDaysHours(Math.abs(remaining))} 초과`;
    }

    return `잔여 ${formatDaysHours(remaining)}`;
  }

  function severityLabel(severity) {
    return {
      normal: "정상",
      warning: "교체 예정",
      critical: "교체 임박",
      overdue: "교체주기 초과",
      deferred: "기계팀 확인 · 교체 유예",
      startup_pending: "기동 대기",
      runtime_unknown: "기준·구간 확인",
      unset: "교체주기 미설정",
      unknown: "교체일 미확인"
    }[severity] || "확인 필요";
  }

  // Acknowledgment is separate from the raw overdue severity and RUN proof.
  function activeMechanicalCheck(asset) {
    const p=asset?.mechanicalCheck;
    const eligible=asset?.severity==='overdue' && !asset.measurementRequired && !asset.cycleSourceReview && p?.version===1 && p.active===true && p.decision==='confirm';
    if(!eligible)return false;
    if(p.mode==='recorded')return !p.recheckDay && Number.isFinite(Date.parse(p.checkedAt));
    // Existing dated V1 approvals keep their original expiry, even across a mixed deployment.
    return /^\d{4}-\d{2}-\d{2}$/.test(p.recheckDay||'') && p.recheckDay>formatKstDateInput(currentServerDate());
  }
  function mechanicalCheckCard(asset, compact = false) {
    if (!asset || !['overdue','deferred'].includes(displaySeverity(asset))) return '';
    const active=activeMechanicalCheck(asset), p=asset.mechanicalCheck;
    const canWrite=hasAuthenticatedWriteAccess()&&!isMobileMonitoringView()&&Boolean(asset.cycleStartRevision)&&Boolean(asset.lastReplacementAt);
    const tag=escapeHtml(asset.tagNumber);
    const stamp=p?.inspectionDay|| (p?.checkedAt?formatKstDateTimeDisplay(p.checkedAt).slice(0,10):'');
    const detail=active?`${stamp} 점검 완료${p?.registeredBy?` · 등록 ${p.registeredBy}`:''}${p?.recheckDay?` · 기존 유예 기한 ${p.recheckDay}`:''}`:'V-Belt 교체주기 초과 · 실제 기계팀 점검 및 계속 사용 확인 후 체크';
    const status=active?`${stamp.slice(5).replace('-','/')}${compact?'':' 점검 완료'}`:'주기 초과';
    if(!canWrite)return active?`<div class="mechanical-check is-deferred" title="${escapeHtml(detail)}"><strong>✓ 기계팀 확인</strong><small>${escapeHtml(status)}</small></div>`:'';
    return `<div class="mechanical-check${active?' is-deferred':''}" data-mechanical-panel="${tag}" title="${escapeHtml(detail)}"><label class="mechanical-check-label"><input type="checkbox" data-mechanical-check="${tag}" aria-label="${tag} 기계팀 확인" ${active?'checked':''} ${state.busy||state.unifiedRefreshBusy?'disabled':''}><strong>기계팀 확인</strong></label>${active?`<button type="button" class="mechanical-date-edit" data-mechanical-edit="${tag}" aria-label="${tag} 실제 점검일 변경" title="클릭하여 실제 점검일 변경" ${state.busy||state.unifiedRefreshBusy?'disabled':''}>${escapeHtml(status)} <span aria-hidden="true">✎</span></button>`:compact?'':`<small>${escapeHtml(status)}</small>`}</div>`;
  }
  function openMechanicalDateEditor(button) {
    const tag=button.dataset.mechanicalEdit,asset=findAsset(tag);
    if(!asset||!activeMechanicalCheck(asset)||state.busy||state.unifiedRefreshBusy||!hasAuthenticatedWriteAccess()||isMobileMonitoringView())return;
    const panel=button.closest('[data-mechanical-panel]');
    if(!panel)return;
    const day=asset.mechanicalCheck.inspectionDay||formatKstDateTimeDisplay(asset.mechanicalCheck.checkedAt).slice(0,10);
    const anchor=Date.parse(asset.lastReplacementAt);
    const min=Number.isFinite(anchor)?formatKstDateInput(new Date(anchor)):'';
    const wrapper=document.createElement('span');wrapper.className='mechanical-date-editor';
    wrapper.innerHTML=`<input type="date" data-mechanical-inspection-date aria-label="실제 점검일" value="${escapeHtml(day)}" min="${escapeHtml(min)}" max="${escapeHtml(formatKstDateInput(currentServerDate()))}"><button type="button" data-mechanical-save="${escapeHtml(tag)}">저장</button><button type="button" data-mechanical-cancel aria-label="점검일 변경 취소">×</button>`;
    button.replaceWith(wrapper);wrapper.querySelector('input')?.focus();
  }
  async function changeMechanicalCheck(input, inspectionDay) {
    const edit=inspectionDay!==undefined;
    const tag=input.dataset.mechanicalCheck||input.dataset.mechanicalSave, asset=findAsset(tag), checked=edit?true:input.checked, wasActive=activeMechanicalCheck(asset);
    // Revert the transient input immediately: no optimistic alarm suppression.
    if(!edit)input.checked=wasActive;
    if (!asset||state.busy||state.unifiedRefreshBusy||!hasAuthenticatedWriteAccess()||isMobileMonitoringView()||(edit?!wasActive:checked===wasActive)) return;
    if(edit){
      const anchor=Date.parse(asset.lastReplacementAt),today=formatKstDateInput(currentServerDate());
      if(!/^\d{4}-\d{2}-\d{2}$/.test(inspectionDay)||inspectionDay>today||!Number.isFinite(anchor)||inspectionDay<formatKstDateInput(new Date(anchor))){showToast('현재 교체 기준일 이후, 오늘까지의 실제 점검일을 선택해 주세요.','warning');return;}
      if(inspectionDay===(asset.mechanicalCheck.inspectionDay||formatKstDateTimeDisplay(asset.mechanicalCheck.checkedAt).slice(0,10))){renderAll();return;}
    }
    const setting=state.data?.settings?.[asset.blowerType];
    if(!setting){showToast('교체주기 설정을 확인하지 못했습니다.','warning');return;}
    input.disabled=true;setBusy(true);
    try{
      const result=await apiRequest({method:'POST',body:{action:'mechanical_check',tagNumber:tag,checked,...(edit?{inspectionDay,editInspectionDay:true}:{}),expectedCycleRevision:asset.cycleStartRevision,expectedReplacementAt:asset.lastReplacementAt,expectedRecordId:asset.mechanicalCheck?.recordId||'',expectedSettingUpdatedAt:setting.updatedAt||''}});
      if(result?.ok!==true)throw Error(result?.message||'점검 등록 결과를 확인하지 못했습니다.');
      await loadData({silent:true,syncOperations:false,strict:true});
      showToast(result.message);
    }catch(error){
      // A lost response may follow a successful write. Read back, never retry the write.
      try{await loadData({silent:true,syncOperations:false,strict:true});}catch(_){}
      showToast(error.message||'점검 저장 결과를 확인하지 못했습니다. 다시 조회해 주세요.','error');
    }finally{setBusy(false);input.disabled=false;renderAll();}
  }

  function displaySeverity(asset) {
    if (typeof commonRunCoverage === "function" && commonRunCoverage(asset)) return "runtime_unknown";
    if (!asset?.lastReplacementAt) return "unknown";
    if (isAssetAwaitingBackfill(asset)) return "unknown";
    if (typeof activeMechanicalCheck === "function" && activeMechanicalCheck(asset)) return "deferred";
    return ["normal", "warning", "critical", "overdue", "startup_pending", "runtime_unknown", "unset"].includes(asset.severity)
      ? asset.severity
      : "normal";
  }

  function eventLabel(type) {
    return {
      replacement: "V-Belt 교체",
      cycle_source_reconcile: "교체 근거 정정",
      basis_confirmation: "교체 기준 확정",
      startup: "기동",
      operation_start: "재기동",
      operation_stop: "정지",
      problem: "문제발생",
      runtime_correction: "운전시간 보정",
      note: "메모"
    }[type] || type;
  }

  function getTypeDefinition(type = state.activeType) {
    if (type === "all") return { key: "all", label: "전체 Blower 현황", important: true };
    return state.data?.types?.find(item => item.key === type) || null;
  }

  function getActiveSetting() {
    if (state.activeType === "all") return null;
    return state.data?.settings?.[state.activeType] || null;
  }

  function getActiveAssets() {
    const assets = state.data?.assets || [];
    return state.activeType === "all" ? assets : assets.filter(asset => asset.blowerType === state.activeType);
  }

  function getActiveMissingSlots() {
    const slots = state.data?.missingSlots || [];
    return state.activeType === "all" ? slots : slots.filter(slot => slot.blowerType === state.activeType);
  }

  function renderTypeTabs() {
    if (!elements.typeTabs || !state.data) return;

    const compactLabels = {
      all: "전체",
      fbhe: "FBHE",
      seal_pot: "Seal Pot",
      organic_fuel: "유기성",
      flyash_bag: "BAG",
      flyash_silo: "SILO",
      limestone: "Limestone"
    };

    const displayLabels = {
      all: "전체 현황",
      fbhe: "FBHE Blower", seal_pot: "Seal Pot Blower", organic_fuel: "유기성 Blower",
      flyash_bag: "Fly Ash Bag Filter", flyash_silo: "Fly Ash Silo",
      limestone: "Limestone Blower"
    };
    const types = [{ key: "all", label: "전체 Blower 현황", important: true }, ...(state.data.types || [])];
    elements.typeTabs.innerHTML = types
      .map(type => {
        const active = type.key === state.activeType;
        const typeAssets = type.key === "all"
          ? (state.data.assets || [])
          : (state.data.assets || []).filter(asset => asset.blowerType === type.key);
        const typeAlerts = typeAssets.filter(
          asset => ["warning", "critical", "overdue"].includes(displaySeverity(asset))
        ).length;
        const alertLabel = typeAlerts > 0 ? `교체주기 알림 ${typeAlerts}건` : "";
        const accessibleLabel = alertLabel ? `${type.label}, ${alertLabel}` : type.label;

        return `
          <button
            type="button"
            class="type-tab${active ? " is-active" : ""}${type.important ? " is-important" : ""}${typeAlerts > 0 ? " has-alert" : ""}"
            data-type="${escapeHtml(type.key)}"
            aria-label="${escapeHtml(accessibleLabel)}"
            title="${escapeHtml(accessibleLabel)}"
            aria-pressed="${active ? "true" : "false"}"
            ${active ? 'aria-current="page"' : ""}
          >
            <span class="type-label-full">${escapeHtml(displayLabels[type.key] || type.label)}</span>
            <span class="type-label-compact">${escapeHtml(compactLabels[type.key] || type.label)}</span>
            ${typeAlerts > 0 ? `<span class="type-alert-count" aria-hidden="true">${typeAlerts}</span>` : ""}
          </button>
        `;
      })
      .join("");
  }

  function renderStatusFilters() {
    if (state.activeType === "all" && window.BlowerRuntimeAssessment) {
      const toolbar = elements.statusFilters.closest?.(".status-toolbar");
      if (toolbar) toolbar.hidden = true;
      elements.statusFilters.innerHTML = "";
      return;
    }
    const assets = getActiveAssets();
    const missingSlots = getActiveMissingSlots();
    const counts = assets.reduce((result, asset) => {
      const severity = displaySeverity(asset);
      result[severity] = (result[severity] || 0) + 1;
      return result;
    }, { unknown: missingSlots.length });
    const definitions = [
      ["all", "전체", assets.length + missingSlots.length],
      ["normal", "정상", counts.normal || 0],
      ["warning", "교체 예정", counts.warning || 0],
      ["critical", "교체 임박", counts.critical || 0],
      ["overdue", "주기 초과", counts.overdue || 0],
      ["deferred", "교체 유예", counts.deferred || 0],
      ["startup_pending", "기동 대기", counts.startup_pending || 0],
      ["runtime_unknown", "기준·구간 확인", counts.runtime_unknown || 0],
      ["unknown", "교체일 미확인", counts.unknown || 0],
      ["unset", "교체주기 미설정", counts.unset || 0]
    ];

    const visibleDefinitions = definitions.filter(([key, , count]) => (
      key === "all" || state.statusFilter === key ||
      count > 0 && !(count === assets.length + missingSlots.length && ["normal", "unset"].includes(key))
    ));
    const toolbar = elements.statusFilters.closest?.(".status-toolbar");
    if (toolbar) toolbar.hidden = visibleDefinitions.length === 1;
    elements.statusFilters.innerHTML = visibleDefinitions
      .map(([key, label, count]) => `
        <button
          type="button"
          class="status-filter ${escapeHtml(key)}${state.statusFilter === key ? " is-active" : ""}"
          data-status-filter="${escapeHtml(key)}"
          aria-pressed="${state.statusFilter === key ? "true" : "false"}"
        >
          <span>${escapeHtml(label)}</span>
          <strong>${Number(count).toLocaleString("ko-KR")}</strong>
        </button>
      `)
      .join("");
  }

  function renderSettings() {
    const type = getTypeDefinition();
    const setting = getActiveSetting();
    const canManage = hasAuthenticatedWriteAccess() && !isMobileMonitoringView();
    const settingsStrip = elements.settingsSummary?.closest?.(".settings-strip");
    const allMode = state.activeType === "all";

    elements.activeTypeTitle.textContent = type?.label || "Blower";
    if (settingsStrip) settingsStrip.hidden = allMode;
    elements.settingsButton.hidden = !canManage || allMode;
    elements.assetManagerButton.hidden = !canManage || !state.data?.user?.isSuperAdmin;
    if (allMode) {
      elements.settingsSummary.textContent = "";
      elements.settingsUpdated.textContent = "";
      return;
    }

    elements.settingsSummary.textContent = Number(setting?.cycleDays) > 0
      ? `누적 ${Number(setting.cycleDays).toLocaleString("ko-KR")}일 · 예정 ${Number(setting.warningDays)}일 / 임박 ${Number(setting.criticalDays)}일 전`
      : "교체주기 미설정";
    elements.settingsSummary.title = setting?.updatedAt
      ? `최근 변경 ${formatDate(setting.updatedAt)}${setting.updatedByName ? ` · ${setting.updatedByName}` : ""}`
      : "누적 운전시간을 기준으로 교체주기를 계산합니다.";
    elements.settingsUpdated.textContent = isPublicMonitoringView()
      ? "공유 조회" : isMobileMonitoringView() ? "조회 전용" : "";
  }

  function diagnosticToolsAvailable() {
    return hasAuthenticatedWriteAccess() && !isMobileMonitoringView() &&
      state.data?.user?.isSuperAdmin === true && Boolean(getSessionToken());
  }

  function diagnosticToolsEnabled() {
    return state.diagnosticToolsVisible === true && diagnosticToolsAvailable() &&
      state.diagnosticToolsSession === getSessionToken();
  }

  function setDiagnosticToolsVisible(visible) {
    state.diagnosticToolsVisible = visible === true && diagnosticToolsAvailable();
    state.diagnosticToolsSession = state.diagnosticToolsVisible ? getSessionToken() : "";
    renderHeaderActions();
    if (state.diagnosticToolsVisible && elements.historyDialog?.open && state.historyAssetTag) {
      elements.historyDialog.close();
      openAssetHistory(state.historyAssetTag);
    }
  }

  function renderHeaderActions() {
    const canManage = hasAuthenticatedWriteAccess() && !isMobileMonitoringView();
    const canDiagnose = canManage && Boolean(state.data?.user?.isSuperAdmin);
    elements.auditHistoryButton.hidden = !canDiagnose;
    if (elements.managementMenu) {
      elements.managementMenu.hidden = !canManage;
      if (!canManage) elements.managementMenu.open = false;
    }
    if (elements.advancedManagementTools) elements.advancedManagementTools.hidden = !canDiagnose;
    const diagnosticsVisible = diagnosticToolsEnabled();
    if (!diagnosticsVisible) {
      state.diagnosticToolsVisible = false;
      state.diagnosticToolsSession = "";
    }
    if (elements.diagnosticToolsToggle) {
      elements.diagnosticToolsToggle.checked = diagnosticsVisible;
      elements.diagnosticToolsToggle.disabled = !diagnosticToolsAvailable();
    }
    if (elements.historyRecoveryTools) {
      elements.historyRecoveryTools.hidden = !diagnosticsVisible;
      if (!diagnosticsVisible) elements.historyRecoveryTools.replaceChildren();
    }
    window.BlowerR9Signal?.setDiagnosticsVisible(diagnosticsVisible, state.data);
  }

  function renderMissingTags() {
    const missing = (state.data?.missingTags || []).filter(item =>
      (state.activeType === "all" || item.blowerType === state.activeType) && !item.identityPending
    );

    if (missing.length === 0) {
      elements.missingTagsNotice.hidden = true;
      elements.missingTagsNotice.textContent = "";
      return;
    }

    elements.missingTagsNotice.hidden = false;
    const hasIdentityPending = missing.some(item => item.identityPending);
    elements.missingTagsNotice.innerHTML = `
      <strong>TAG 확인 대기</strong>
      <span>${missing.map(item => {
        const unitLabel = item.groupLabel
          || (item.unitNo === "shared" ? "공용" : `#${item.unitNo}호기`);
        return `${escapeHtml(unitLabel)} ${item.missingCount}대`;
      }).join(" · ")}</span>
      <small>${hasIdentityPending
        ? "축분 Blower는 정확한 TAG와 호기를 확인한 뒤 교체주기·이력을 연동합니다."
        : "정확한 전체 TAG가 업무일지에서 확인되면 자동 등록됩니다."}</small>
    `;
  }

  function getRawAssetEvents(tagNumber) {
    return (state.data?.events || []).filter(event => event.tagNumber === tagNumber);
  }

  function getLatestDataParcRuntimeBasis(tagNumber) {
    const asset = findAsset(tagNumber);
    if (asset?.dataParcRuntimeBasis) return asset.dataParcRuntimeBasis;
    const replacementTime = new Date(asset?.lastReplacementAt || "").getTime();
    const cycleStartState = String(asset?.cycleStartState || "legacy").trim();
    const cycleStartRevision = String(asset?.cycleStartRevision || "").trim();
    const explicitCycleStartTime = cycleStartState === "started"
      ? new Date(asset?.cycleStoredStartedAt || asset?.cycleStartedAt || "").getTime() : NaN;
    if (!asset || !Number.isFinite(replacementTime)) {
      return null;
    }

    const events = getRawAssetEvents(tagNumber)
      .filter(event => (
        event.eventType === "runtime_correction" &&
        event.sourceType === "dataparc_runtime"
      ))
      .sort((left, right) => {
        const leftTime = new Date(left.eventDate || left.createdAt || 0).getTime();
        const rightTime = new Date(right.eventDate || right.createdAt || 0).getTime();
        return rightTime - leftTime;
      });

    for (const event of events) {
      try {
        const source = JSON.parse(String(event.sourceText || ""));
        const startAt = String(source?.startAt || "").trim();
        const observedAt = String(source?.observedAt || source?.endAt || "").trim();
        const startTime = new Date(startAt).getTime();
        const observedTime = new Date(observedAt).getTime();
        const eventTime = new Date(event.eventDate || event.createdAt || "").getTime();
        const expectedReplacementTime = new Date(source?.expectedLastReplacementAt || "").getTime();

        // The start revision distinguishes different replacement cycles at the same time.
        // Runtime revisions change after every sync and cannot identify the replacement cycle.
        if (
          !Number.isFinite(startTime) ||
          !Number.isFinite(observedTime) ||
          !Number.isFinite(eventTime) ||
          startTime < replacementTime ||
          (Number.isFinite(explicitCycleStartTime) && startTime < explicitCycleStartTime) ||
          Boolean(event.updatedAt && event.createdAt && event.updatedAt !== event.createdAt) ||
          observedTime < startTime ||
          eventTime < replacementTime ||
          expectedReplacementTime !== replacementTime ||
          String(source?.expectedCycleStartState || "").trim() !== cycleStartState ||
          typeof source?.expectedCycleStartRevision !== "string" ||
          source.expectedCycleStartRevision.trim() !== cycleStartRevision
        ) {
          continue;
        }

        if (
          cycleStartState === "started" &&
          new Date(source?.expectedCycleStartedAt || "").getTime() !==
            new Date(asset.cycleStartedAt || "").getTime()
        ) {
          continue;
        }

        return { startAt, observedAt, event };
      } catch {
      }
    }

    return null;
  }

  // The retained number is measured within this receipt, not a certified whole-cycle total.
  function commonRunCoverage(asset) {
    if ((window.BlowerUnifiedRefresh?.verifiedCompletionWindow?.(asset) || (window.BlowerUnifiedRefresh?.verifiedFbhe1bStandby?.(asset) || window.BlowerUnifiedRefresh?.verifiedFbhe2cStandby?.(asset) || window.BlowerUnifiedRefresh?.verifiedFbhe1aRuntime?.(asset))) || (window.BlowerUnifiedRefresh?.verifiedLimestone2aFirstRun?.(asset) || window.BlowerUnifiedRefresh?.verifiedLimestone1bFirstRun?.(asset))) return null;
    const automatic = asset?.replacementAutoCycle;
    const rolePriority = window.BlowerUnifiedRefresh?.rolePriorityReview?.(asset) || null;
    const rangeTracking = window.BlowerUnifiedRefresh?.replacementRangeTracking?.(asset) === true;
    const registeredRuntimeRange = automatic?.schemaVersion === 3 && automatic.normalizationVersion === 4 && automatic.registeredRuntimeRange === true;
    if (automatic?.schemaVersion === 3 && automatic.requiresRunRefresh === true && !rangeTracking) return null;
    const automaticClockUnknown = automatic?.schemaVersion === 3 && automatic.clockKnown !== true && automatic.registeredBaseline !== true;
    const basis = asset?.dataParcRuntimeBasis || (asset?.tagNumber ? getLatestDataParcRuntimeBasis(asset.tagNumber) : null);
    const sourceReview = asset?.cycleSourceReview;
    const replacementClockConfirmed = sourceReview?.code === "CONFIRMED_REPLACEMENT_RUN_GAP" &&
      sourceReview.cycleBasisConfirmed === true && automatic?.clockKnown === true && automatic.completionClockConflict !== true &&
      Number.isFinite(Date.parse(automatic.confirmedReplacementAt || ""));
    if (basis?.coverageComplete !== false && !sourceReview && !automaticClockUnknown && !rangeTracking && !registeredRuntimeRange && !rolePriority) return null;
    const storedHours = asset.cycleElapsedHours ?? asset.runtimeHours;
    const stale = basis?.runtimeHours !== null && basis?.runtimeHours !== undefined && basis?.runtimeHours !== "" &&
        storedHours !== null && storedHours !== undefined && storedHours !== "" &&
        Number.isFinite(Number(basis.runtimeHours)) && Number.isFinite(Number(storedHours)) &&
        Math.abs(Number(basis.runtimeHours) - Number(storedHours)) > 0.000001;
    if (stale && !sourceReview && !rangeTracking && !registeredRuntimeRange && !rolePriority) return null;
    const manual = asset.runRuntime?.verified === true && asset.runRuntime.source === "manual";
    const pendingRange = rangeTracking && automatic.requiresRunRefresh === true;
    const selectedHours = pendingRange ? null : stale || manual ? storedHours : basis?.runtimeHours ?? storedHours;
    const hours = selectedHours === null || selectedHours === undefined ||
      typeof selectedHours === "string" && selectedHours.trim() === "" ||
      typeof selectedHours === "boolean" ? NaN : Number(selectedHours);
    const runState = pendingRange ? "unknown" : [asset.runRuntime?.state, asset.cycleRuntimeState].find(value => ["running", "stopped"].includes(value)) || "unknown";
    return { basis: stale ? null : basis, sourceReview, rangeTracking, registeredRuntimeRange, replacementClockConfirmed, rolePriority,
      automaticRecovery: window.BlowerUnifiedRefresh?.runtimeRecoveryPlan?.(asset, state.data?.generatedAt || currentServerDate().toISOString()) || null,
      completionClockConflict: automatic?.completionClockConflict === true,
      rangeStartAt: rangeTracking ? automatic.rangeStartAt : "",
      automaticReplacement: automaticClockUnknown && !rangeTracking && !registeredRuntimeRange && !rolePriority,
      state: runState, stateLabel: pendingRange ? "RUN 조회 대기" : runState === "running" ? "기동중" : runState === "stopped" ? "정지중" : "확인 필요",
      hours: Number.isFinite(hours) && hours >= 0 ? hours : null,
      runtime: Number.isFinite(hours) && hours >= 0
        ? `${hours.toLocaleString("ko-KR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}시간` : pendingRange ? "RUN 조회 대기" : "확인 필요",
      warning: rolePriority ? rolePriority.label : replacementClockConfirmed ? "일부 기간 RUN 누적 · 교체 시각 확인 완료 · 누락 구간 확인 필요"
        : rangeTracking ? pendingRange ? "교체 기록 자동반영 · 확인 구간 RUN 조회 대기" : "확인 구간 RUN 누적 · 교체 기록 이후 확인된 RUN · 완료 시각 미기록"
        : registeredRuntimeRange ? "확인 구간 누적 · RUN 조회기준 · 실제 교체 기준 미확정"
        : automaticClockUnknown ? "교체 자동반영 완료 · 완료 시각 미기록 · 새 벨트 RUN 기준 확인 필요" : sourceReview ? "확인 구간 누적 · 교체 기준 확인 필요" : "일부 기간 RUN 누적 · 교체 기준 확인 필요" };
  }

  function commonRunCoverageNotice(coverage) {
    if (!coverage) return "";
    if (coverage.automaticRecovery) {
      const recovery = coverage.automaticRecovery;
      const action = recovery.recoveryMode === "role_priority" ? "선택한 교체 완료시각부터 다시 계산합니다."
        : recovery.recoveryMode === "confirmed_gap" ? "확정된 교체 완료시각부터 앞쪽 누락 구간을 함께 조회합니다."
          : recovery.recoveryMode === "seal_first_run" ? "등록 기준 이후의 앞 구간과 실제 최초 기동을 확인합니다."
            : recovery.recoveryMode === "seal_registered_range" ? "등록 기준부터 전체 구간을 확인합니다. 실제 최초 기동시각을 확정하는 조회는 아닙니다."
              : recovery.recoveryMode === "append_boundary_full" ? "연결 상태 불일치가 확인된 저장 구간 전체를 한 번 다시 검증합니다."
                : "교체 완료 가능 구간 내내 정지했는지 검증합니다. 실제 완료시각은 미기록으로 유지합니다.";
      return `<div class="run-history-note" data-run-coverage="partial"${coverage.rolePriority ? ' data-role-priority-selection="true"' : ""}>
        <strong>${escapeHtml(coverage.warning)}</strong><small>보완 조회 시작 ${escapeHtml(formatKstDateTimeDisplay(recovery.startAt))}</small>
        <small>${escapeHtml(action)} 전체 최신화에서 근거와 결과를 검증해 보완합니다. 성공한 결과가 저장되기 전까지 기존 조회값을 유지합니다.</small></div>`;
    }
    if (coverage.rolePriority) {
      const { selected, label } = coverage.rolePriority;
      const completion = selected.timePrecision === "minute" ? formatKstDateTimeDisplay(selected.selectedCompletionAt)
        : `${selected.selectedWorkDate} · 완료 시각 미기록`;
      return `<div class="run-history-note" data-run-coverage="partial" data-role-priority-selection="true"><strong>${escapeHtml(label)}</strong><small>선택 근거 ${escapeHtml(selected.selectedRole)} 업무일지 · ${escapeHtml(completion)}</small><small>기존 RUN 등록 기준 ${escapeHtml(formatKstDateTimeDisplay(selected.registeredReplacementAt))}</small><small>근거 업무일지 ${escapeHtml(selected.selectedSourceLogId)}</small>${coverage.basis?.startAt && coverage.basis?.observedAt ? `<small>보존된 조회구간 ${escapeHtml(formatKstDateTimeDisplay(coverage.basis.startAt))} → ${escapeHtml(formatKstDateTimeDisplay(coverage.basis.observedAt))}</small>` : ""}<small>${selected.timePrecision === "minute" ? "상위 보직 완료시각을 선택했습니다. 기존 조회값과 원본 이력은 보존하며, 선택된 기준으로 RUN을 다시 측정하기 전에는 새 기준의 전체 누적시간으로 확정하지 않습니다. 이어조회는 기존 조회구간만 연장합니다." : "상위 보직 업무일지를 선택했지만 완료 시각은 기록되지 않았습니다. 하위 보직의 시각을 대신 사용하지 않으며, 기존 조회값과 원본 이력은 보존합니다."}</small></div>`;
    }
    const required = coverage.basis?.requiredStartAt;
    return `<div class="run-history-note" data-run-coverage="partial"><strong>${escapeHtml(coverage.warning)}</strong>${coverage.sourceReview?.message ? `<small>${escapeHtml(coverage.sourceReview.message)}</small>` : ""}${required && !coverage.automaticReplacement ? `<small>${coverage.replacementClockConfirmed ? "교체 완료" : coverage.registeredRuntimeRange ? "RUN 조회기준" : coverage.rangeTracking ? "기록된 교체일" : "등록 기준"} ${escapeHtml(coverage.rangeTracking ? formatDate(required) : formatKstDateTimeDisplay(required))}</small>` : ""}${coverage.rangeStartAt ? `<small>확인 구간 시작 ${escapeHtml(formatKstDateTimeDisplay(coverage.rangeStartAt))} · 교체 완료시각 아님</small>` : ""}${coverage.replacementClockConfirmed && required && coverage.basis?.startAt ? `<small>미조회 앞 구간 ${escapeHtml(formatKstDateTimeDisplay(required))} → ${escapeHtml(formatKstDateTimeDisplay(coverage.basis.startAt))}</small>` : ""}<small>${coverage.replacementClockConfirmed ? "교체 완료시각은 확인됐습니다. 앞쪽 미조회 구간을 추정하거나 현재 조회값에 더하지 않으며, 전체 벨트 누적으로 확정하지 않습니다. 검증된 조회구간은 마지막 성공 이후를 이어서 확인합니다." : coverage.rangeTracking ? "기록된 교체일 이후의 확인 구간에서 RUN=1만 합산합니다. 조회 시작은 실제 교체 완료시각이 아니며 전체 벨트 누적·교체주기로 확정하지 않습니다. 검증된 구간은 마지막 성공 이후를 이어서 확인합니다." : coverage.automaticReplacement ? "교체 사실은 자동 반영했으며 기존 조회구간 누적은 보존합니다. 완료 시각 확인 전에는 새 벨트 RUN 계산을 시작하지 않습니다." : "조회된 구간의 RUN=1만 합산합니다. 교체 기준 확인 전에는 전체 Cycle 누적·주기 계산으로 확정하지 않습니다. 검증된 조회구간은 마지막 성공 이후를 이어서 확인합니다."}</small></div>`;
  }

  function shouldHideAutomaticData(backfill = state.data?.backfill) {
    return !hasCanonicalBackfill(backfill) && !backfill?.requiresCatchUp;
  }

  function getVisibleEvents() {
    const events = state.data?.events || [];
    return shouldHideAutomaticData()
      ? events.filter(event => !isShiftLogEvent(event) || event.replacementAutoV3 === true || event.sourceType === "shift_log_auto_v3")
      : events;
  }

  function getAssetEvents(tagNumber) {
    return getVisibleEvents().filter(event => event.tagNumber === tagNumber);
  }

  function getLatestReplacementEvent(asset, includeHiddenAutomatic = false) {
    const sourceEvents = includeHiddenAutomatic
      ? getRawAssetEvents(asset.tagNumber)
      : getAssetEvents(asset.tagNumber);
    const replacements = sourceEvents
      .filter(event => event.eventType === "replacement");
    const replacementDate = formatDate(asset.lastReplacementAt);

    return replacements.find(event => formatDate(event.eventDate) === replacementDate)
      || replacements[0]
      || null;
  }

  function requiresInitialBackfill(backfill = state.data?.backfill) {
    if (!backfill) return true;
    return backfill.hasRun === false || backfill.requiresInitialRebuild === true;
  }

  function hasCanonicalBackfill(backfill = state.data?.backfill) {
    return Boolean(backfill?.hasRun && backfill.status === "complete");
  }

  function isAssetAwaitingBackfill(asset) {
    if (asset?.replacementAutoCycle?.schemaVersion === 3) return false;
    if (isInitialStartupBasis(asset)) return false;
    if (!shouldHideAutomaticData()) return false;

    const latestRecordedReplacement = asset?.lastReplacementAt
      ? getLatestReplacementEvent(asset, true)
      : null;

    return !latestRecordedReplacement || isShiftLogEvent(latestRecordedReplacement);
  }

  function isShiftLogEvent(event) {
    return [
      "shift_log_auto",
      "shift_log_auto_v3",
      "shift_log_history_auto",
      "shift_log_history_v12",
      "shift_log_history_v13",
      "shift_log_operation_auto"
    ].includes(event?.sourceType);
  }

  function evidenceSourceMeta(event) {
    if (!event) {
      return { label: "근거 미연결", className: "other" };
    }

    const sourceType = String(event?.sourceType || "").trim();

    if (sourceType === "shift_log_history_v13") {
      return { label: "업무일지", className: "v13" };
    }
    if (sourceType === "shift_log_history_v12") {
      return { label: "업무일지", className: "v12" };
    }
    if (sourceType === "shift_log_history_auto") {
      return { label: "과거 업무일지", className: "history" };
    }
    if (sourceType === "shift_log_auto_v3") return { label: "업무일지 교체 자동반영", className: "auto" };
    if (sourceType === "shift_log_auto") {
      return { label: "업무일지 자동감지", className: "auto" };
    }
    if (sourceType === "shift_log_operation_auto") {
      return { label: "업무일지 교체운전", className: "auto" };
    }
    if (sourceType === "ois_runtime_refresh") return { label: "OIS 최신화", className: "dataparc" };
    if (sourceType === "dataparc_runtime") {
      return { label: "DataPARC 조회", className: "dataparc" };
    }
    if (sourceType === "initial_startup_confirmed") {
      return { label: "확인된 최초 기동", className: "manual" };
    }
    if (sourceType === "manual") {
      return { label: "수동 등록", className: "manual" };
    }

    return {
      label: "등록 이력",
      className: "other"
    };
  }

  function emptyEvidenceMessage(event) {
    if (!event) {
      return "최근 교체 이력과 연결된 등록 근거가 없습니다.";
    }

    if (isShiftLogEvent(event)) {
      return "업무일지 기반 교체 이력이지만 이 이벤트에는 원문 근거가 저장되지 않았습니다.";
    }

    if (event.sourceType === "manual") {
      return "수동 등록 시 작업내용(비고)이 입력되지 않았습니다.";
    }

    return "등록 이력은 확인되지만 원문 근거가 저장되지 않았습니다.";
  }

  function fullEvidenceText(event) {
    if (!event) return "";

    const raw = isShiftLogEvent(event)
      ? event.sourceText
      : event.sourceType === "manual"
        ? event.note
        : (event.note || event.sourceText);

    return String(raw || "")
      .replace(/\s*\n\s*/g, " · ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function readableEvidence(event) {
    const fullText = fullEvidenceText(event);
    if (!fullText) return "";

    if (isShiftLogEvent(event)) {
      return fullText.length > 240
        ? `${fullText.slice(0, 237).trim()}…`
        : fullText;
    }

    const raw = fullText
      .replace(/legacy-entry-[^|\s]+/gi, " ")
      .replace(/\s+/g, " ")
      .trim();

    const fragments = raw
      .split(/\s*\|\s*|\s*\n\s*/)
      .map(fragment => fragment.trim())
      .filter(Boolean)
      .filter(fragment => !/^\d{3}[A-Z0-9]{7,}$/i.test(fragment))
      .filter(fragment => !/^(?:BCO[12]|BO[12]|TGO|TO|TM\s*발행)$/i.test(fragment));
    const replacementFragment = fragments.find(fragment => {
      const hasBelt = /(?:v[\s\/-]?belt|vbelt|belt|v[\s\/-]?벨트|v벨트|벨트)/i.test(fragment);
      const hasNewBeltInstall = (
        /(?:v[\s\/-]?belt|vbelt|belt|v[\s\/-]?벨트|v벨트|벨트).{0,40}(?:신품|new)?.{0,16}(?:취부|설치|장착).{0,16}(?:완료|실시|함|하였|했)/i.test(fragment)
        || /(?:신품|new).{0,16}(?:v[\s\/-]?belt|vbelt|belt|v[\s\/-]?벨트|v벨트|벨트).{0,16}(?:취부|설치|장착).{0,16}(?:완료|실시|함|하였|했)/i.test(fragment)
      );
      const hasCompletion = (
        /(?:교체|교환)\s*(?:작업\s*)?(?:완료|실시|시행|함|하였|했|하여)/i.test(fragment)
        || /\breplaced\b|replacement\s+completed?/i.test(fragment)
        || hasNewBeltInstall
      );
      const hasHardExclusion = (
        /(?:교체\s*운전|교체\s*(?:중|미실시|미완료|보류|취소|불가)|미교체|완료\s*(?:여부|미확인|실패|불가)|하지\s*못|못\s*(?:함|했)|안\s*(?:됨|함|했)|not\s+replaced|replacement\s+cancelled?)/i.test(fragment)
      );
      const hasUnresolvedPlan = (
        /(?:요청|예정|계획|필요|검토|관찰|감시|요망|tm\s*발행)/i.test(fragment)
        && !hasCompletion
      );
      const isBeltWork = hasBelt && (/(?:교체|교환|replace)/i.test(fragment) || hasNewBeltInstall);
      return isBeltWork && hasCompletion && !hasHardExclusion && !hasUnresolvedPlan;
    });

    const text = replacementFragment || fragments.join(" · ") || raw;

    return text.length > 240 ? `${text.slice(0, 237).trim()}…` : text;
  }

  /* LIMESTONE_SAFE_CHECKPOINT_DISPLAY_V3I: preserve last-known belt-cycle hours; RUN ledger remains separate. */
  const LIMESTONE_DISPUTED_RUN_TAGS = new Set(['103HRJ01AN602', '203HRJ01AN601', '203HRJ01AN602']);
  function isLimestoneDisputedAsset(asset) {
    if (asset?.blowerType !== 'limestone' || !LIMESTONE_DISPUTED_RUN_TAGS.has(String(asset.tagNumber || ''))) return false;
    if (asset.limestoneAutoApply === true) return false;
    if (typeof asset.limestoneRunDisputed === 'boolean') return asset.limestoneRunDisputed;
    // An older server cannot certify a disputed cycle. Keep its previous checkpoint.
    return asset.limestoneBasisConfirmed !== true;
  }

  function verifiedLimestoneRunDisplay(asset) {
    const tag = String(asset?.tagNumber || '');
    if (typeof isLimestoneDisputedAsset === 'function' ? !isLimestoneDisputedAsset(asset) : asset.limestoneAutoApply === true || asset.limestoneBasisConfirmed === true || asset.limestoneRunDisputed === false) return null;
    const entries = state.data?.limestoneRunTracking;
    if (!Array.isArray(entries)) return null;
    const entry = entries.find(item => item?.tagNumber === tag);
    if (!entry || entry.dataParcTag !== `GSPOGE.ABB_DCS.${tag}XB04` ||
        !Number.isSafeInteger(entry.totalRunningSeconds) || entry.totalRunningSeconds < 0 ||
        !Number.isSafeInteger(entry.segmentCount) || entry.segmentCount < 1 ||
        !['running', 'stopped'].includes(entry.endState) ||
        String(entry.cycleStartRevision || '') !== String(asset.cycleStartRevision || '')) return null;
    const begin = Date.parse(entry.coverageStartAt || '');
    const end = Date.parse(entry.observedAt || '');
    const replacement = Date.parse(asset.lastReplacementAt || '');
    const savedReplacement = Date.parse(entry.lastReplacementAt || '');
    if (![begin, end, replacement, savedReplacement].every(Number.isFinite) ||
        replacement !== savedReplacement || begin < replacement || end <= begin ||
        entry.totalRunningSeconds * 1000 > end - begin + 2000) return null;
    return {
      runtime: `${(entry.totalRunningSeconds / 3600).toLocaleString('ko-KR', {
        minimumFractionDigits: 1, maximumFractionDigits: 1
      })}시간`,
      state: entry.endState,
      stateLabel: entry.endState === 'running' ? '기동중' : '정지중',
      basis: { startAt: entry.coverageStartAt, observedAt: entry.observedAt },
      source: entry
    };
  }

  function replacementAutoDateText(asset) {
    const proof = asset?.replacementAutoCycle;
    return proof?.clockKnown === true
      ? formatKstDateTimeDisplay(proof.requiredStartAt || asset.lastReplacementAt)
      : `${formatDate(asset?.lastReplacementAt)} · 완료 시각 미기록`;
  }

  function renderAssetCard(asset, setting) {
    const partialCoverage = typeof commonRunCoverage === "function" ? commonRunCoverage(asset) : null;
    const coverageStatus = partialCoverage ? compactRunCoverageStatus(partialCoverage) : null;
    const manualRuntime = asset.runRuntime?.verified === true && asset.runRuntime.source === "manual";
    // The disputed belt-cycle total stays provisional even if a RUN ledger is temporarily unavailable.
    const disputedLimestone = typeof isLimestoneDisputedAsset === 'function' ? isLimestoneDisputedAsset(asset) : asset?.blowerType === 'limestone' && asset.limestoneAutoApply !== true && asset.limestoneBasisConfirmed !== true && typeof LIMESTONE_DISPUTED_RUN_TAGS !== 'undefined' && LIMESTONE_DISPUTED_RUN_TAGS.has(String(asset.tagNumber || ''));
    // Tests/legacy isolated renderers may execute only this function body.
    // The complete page always provides the validated helper above.
    const verifiedLimestone = typeof verifiedLimestoneRunDisplay === 'function' ? verifiedLimestoneRunDisplay(asset) : null;
    const runView = window.BlowerUnifiedRefresh?.fbheSealRunView(asset, getLatestDataParcRuntimeBasis(asset.tagNumber));
    // Fail closed during a mixed deployment; never display the legacy value as a RUN measurement.
    if (runView && !runView.verified && !runView.pending && !partialCoverage) asset = { ...asset,
      measurementRequired: true, cycleElapsedHours: null, severity: "runtime_unknown" };
    const intermittent = asset.blowerType === "organic_fuel" || asset.assetGroup === "manure";
    const cycleDays = Number(setting?.cycleDays);
    const cycleElapsedHours = roundHours(asset.cycleElapsedHours);
    const replacementEvent = isInitialStartupBasis(asset) ? initialStartupEvidence(asset)
      : asset.lastReplacementAt ? getLatestReplacementEvent(asset) : null;
    const awaitingBackfill = isAssetAwaitingBackfill(asset);
    const confirmed = Boolean(asset.lastReplacementAt) && !awaitingBackfill;
    const cycleStartState = String(asset.cycleStartState || "legacy");
    const startupPending = confirmed && cycleStartState === "pending" && !(window.BlowerUnifiedRefresh?.verifiedLimestone2aFirstRun?.(asset) || window.BlowerUnifiedRefresh?.verifiedLimestone1bFirstRun?.(asset));
    const effectiveStartupPending = startupPending && !runView?.verified && !partialCoverage;
    const actualStarted = confirmed && cycleStartState === "started" && Boolean(asset.cycleStartedAt);
    const cycleRuntimeTracked = confirmed && !effectiveStartupPending && Boolean(asset.cycleRuntimeTracked);
    const runtimeUnknown = confirmed && (asset.cycleRuntimeState === "unknown" || asset.measurementRequired === true ||
      (intermittent && asset.cycleElapsedHours === null && !effectiveStartupPending));
    const operationKnown = !runtimeUnknown && cycleRuntimeTracked && asset.operationState !== "unknown" && asset.cycleRuntimeState !== "unknown";
    const operationRunning = operationKnown && Boolean(asset.isRunning);
    const operationState = runView?.automaticReplacement && runView.clockUnknown ? "unknown" : verifiedLimestone ? verifiedLimestone.state : intermittent ? "measured" : confirmed
      ? (effectiveStartupPending ? "startup_pending" : ((runView?.verified || runView?.rangeTracking || runView?.registeredRuntimeRange) && ["running", "stopped"].includes(runView.state) ? runView.state : (operationKnown ? (operationRunning ? "running" : "stopped") : "unknown")))
      : "unconfirmed";
    const operationStateLabel = verifiedLimestone?.stateLabel || runView?.stateLabel || {
      running: "기동중",
      stopped: "정지중",
      startup_pending: "기동 대기",
      unknown: "상태 미확인",
      unconfirmed: awaitingBackfill ? "재구성 대기" : "교체일 미확인"
    }[operationState];
    const cycleAnchorAt = actualStarted ? asset.cycleStartedAt : (effectiveStartupPending ? "" : asset.lastReplacementAt);
    const severity = displaySeverity(asset);
    const evidence = readableEvidence(replacementEvent);
    const fullEvidence = fullEvidenceText(replacementEvent);
    const evidenceMeta = evidenceSourceMeta(replacementEvent);
    const cycleHours = !partialCoverage && !runView?.automaticReplacement && !intermittent && cycleDays > 0 ? cycleDays * 24 : null;
    const rawProgress = cycleHours ? (cycleElapsedHours / cycleHours) * 100 : 0;
    const progress = Math.max(0, Math.min(100, rawProgress));
    const nextReplacementAt = !cycleHours || runtimeUnknown
      ? "-"
      : cycleRuntimeTracked
        ? (operationRunning ? projectedOperatingDueDate(asset.remainingHours, runView?.measuredAt ? new Date(runView.measuredAt) : currentServerDate()) : "재기동 후 산정")
        : (cycleAnchorAt ? addDaysToDate(cycleAnchorAt, cycleDays) : "-");
    const remainingLabel = cycleHours && !effectiveStartupPending && !runtimeUnknown
      ? (cycleRuntimeTracked
        ? formatOperatingDday(asset.remainingHours)
        : formatRemainingDday(nextReplacementAt))
      : "-";
    const remainingDetail = partialCoverage ? partialCoverage.warning : cycleHours ? formatSignedRemaining(asset) : "교체주기 미설정";
    const evidenceText = fullEvidence || (isInitialStartupBasis(asset)
      ? `${cycleReferenceDisplay(asset)} 최초 기동을 RUN 조회 시작 기준으로 사용합니다.`
      : emptyEvidenceMessage(replacementEvent));
    const cardPosition = formatCardPosition(asset);
    const unitAttribute = ["1", "2", "shared"].includes(String(asset.unitNo || ""))
      ? ` data-unit="${escapeHtml(asset.unitNo)}"`
      : "";
    const cycleBasisLabel = cycleHours
      ? (cycleRuntimeTracked
        ? `${cycleHours.toLocaleString("ko-KR")}h`
        : `${cycleDays.toLocaleString("ko-KR")}일`)
      : "미설정";
    const isDataparcRuntimeAsset = isDataParcRuntimeAsset(asset);
    const dataparcRuntimeBasis = isDataparcRuntimeAsset ? getLatestDataParcRuntimeBasis(asset.tagNumber) : null;
    const transition = typeof verifiedRunTransition === 'function' ? verifiedRunTransition(asset, runView?.basis || dataparcRuntimeBasis) : null;
    const firstRunPeriod = typeof sealPotFirstRunPeriod === 'function' ? sealPotFirstRunPeriod(asset, runView?.basis) : '';
    const maintenance = typeof stopMaintenanceText === 'function' ? stopMaintenanceText(asset) : '';
    const preview = state.limestoneRunPreviews?.[asset.tagNumber];
    // The old parallel tracking strip is intentionally hidden: the card now
    // displays the proven RUN hours in the single primary metric.
    const trackingDetail = '';
    const previewDetail = disputedLimestone && !verifiedLimestone && preview?.previewOnly === true && ['running','stopped'].includes(preview.previewState)
      ? `<div class="dataparc-runtime-row" data-limestone-run-preview="true"><div class="dataparc-runtime-basis"><span>최근 RUN 확인 · 누적 미반영</span><strong>${escapeHtml(preview.previewState === 'running' ? 'RUN=1 · 기동' : 'RUN=0 · 정지')} · ${escapeHtml(formatKstDateTimeDisplay(preview.previewObservedAt))}</strong><small>조회 구간 ${escapeHtml(formatKstDateTimeDisplay(preview.previewStartAt))} → ${escapeHtml(formatKstDateTimeDisplay(preview.previewObservedAt))} · RUN=1 합 ${escapeHtml(Number(preview.previewHours).toFixed(1))}h · 실제 교체시각 확인 전 누적시간에 더하지 않음</small></div></div>`
      : '';
    // The saved V-Belt checkpoint and its own observed interval must remain paired.
    // A newer RUN ledger observation cannot certify the entire belt-cycle total.
    const dataparcRuntimeBasisLine = runView
      ? `<div class="dataparc-runtime-row run-source-row" data-run-source="${escapeHtml(asset.runRuntime?.source || "unverified")}">
          <div class="dataparc-runtime-basis">
            <span>${runView.automaticReplacement ? "교체 자동반영" : manualRuntime ? "수동 보정 기준시각" : firstRunPeriod ? "RUN 누적 기간" : "데이터 조회 기간"}</span>
            ${runView.automaticReplacement ? `<strong>${escapeHtml(replacementAutoDateText(asset))}</strong>` : runView.basis ? `<strong>${escapeHtml(firstRunPeriod || `${formatKstDateTimeDisplay(runView.basis.startAt)} → ${formatKstDateTimeDisplay(runView.basis.observedAt)}`)}</strong>`
              : runView.manual ? `<strong>${escapeHtml(formatKstDateTimeDisplay(runView.measuredAt))} 기준</strong>` : ""}
            ${partialCoverage ? "" : `<small title="${escapeHtml(runView.message)}">${escapeHtml(runView.automaticReplacement ? runView.clockUnknown ? "완료 시각 미기록" : "RUN 조회 대기" : runView.message)}</small>`}
          </div>
          <div class="run-source-mobile"><span>${runView.automaticReplacement ? "교체 자동반영" : manualRuntime ? "수동 보정 기준시각" : firstRunPeriod ? "RUN 누적 기간" : "데이터 조회 기간"}</span><small>${escapeHtml(runView.automaticReplacement ? replacementAutoDateText(asset) : firstRunPeriod || (runView.basis ? `${formatKstDateTimeDisplay(runView.basis.startAt).slice(5)} → ${formatKstDateTimeDisplay(runView.basis.observedAt).slice(5)}` : runView.manual && !asset.dataParcTag ? "RUN 연결 필요" : runView.measuredAt ? `${formatKstDateTimeDisplay(runView.measuredAt).slice(5)} 기준` : "이력에서 확인"))}</small></div>
        </div>`
      : dataparcRuntimeBasis
      ? `<div class="dataparc-runtime-row">
          <div class="dataparc-runtime-basis" title="${escapeHtml(dataparcRuntimeBasis ? "데이터 조회로 확인한 기동 구간의 합계입니다. 모든 Blower는 마지막 조회 이후 시간을 자동으로 더하지 않습니다." : "조회할 시작일시를 선택해 실제 누적 운전시간을 확인합니다.")}">
            <span>데이터 조회 기간</span>
            ${dataparcRuntimeBasis ? `<strong>${escapeHtml(formatKstDateTimeDisplay(dataparcRuntimeBasis.startAt))} → ${escapeHtml(formatKstDateTimeDisplay(dataparcRuntimeBasis.observedAt))}</strong>` : `<small>기간을 선택해 조회</small>`}
          </div>
        </div>`
      : "";
    const cyclePrimaryLabel = manualRuntime ? "수동 보정 누적" : partialCoverage ? partialCoverage.rangeTracking ? "확인 구간 RUN 누적" : partialCoverage.automaticReplacement || partialCoverage.sourceReview || partialCoverage.registeredRuntimeRange ? "확인 구간 누적" : "일부 기간 RUN 누적" : disputedLimestone ? "이전 저장 누적" : isDataparcRuntimeAsset && !effectiveStartupPending ? "누적 기동시간" : effectiveStartupPending
      ? "주기 상태"
      : (cycleRuntimeTracked ? "누적 운전" : (actualStarted ? "기동 경과" : "교체 경과"));
    const cyclePrimaryMobileLabel = manualRuntime ? "수동 보정" : partialCoverage ? partialCoverage.rangeTracking ? "확인 구간 RUN" : partialCoverage.automaticReplacement || partialCoverage.sourceReview || partialCoverage.registeredRuntimeRange ? "확인 구간" : "일부 기간 RUN" : disputedLimestone ? "이전 누적" : isDataparcRuntimeAsset && !effectiveStartupPending ? "누적 기동" : effectiveStartupPending
      ? "상태"
      : (cycleRuntimeTracked ? "누적" : (actualStarted ? "기동" : "교체"));
    const measuredLabel = `${(effectiveStartupPending ? 0 : cycleElapsedHours).toLocaleString("ko-KR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}시간`;
    const cyclePrimaryValue = partialCoverage ? partialCoverage.runtime : disputedLimestone ? allOverviewOperation(asset).runtime : runView ? runView.primary : runtimeUnknown ? "최신화 필요" : intermittent ? measuredLabel : effectiveStartupPending ? "기동 대기" : formatDaysHours(cycleElapsedHours);
    const cyclePrimaryMobileValue = partialCoverage ? partialCoverage.runtime : disputedLimestone ? allOverviewOperation(asset).runtime : runView ? runView.primary : runtimeUnknown ? "최신화 필요" : intermittent ? measuredLabel : effectiveStartupPending ? "기동 대기" : formatCompactDaysHours(cycleElapsedHours);

    return `
      <article class="asset-card" data-severity="${escapeHtml(severity)}" data-operation-state="${escapeHtml(operationState)}" data-tag="${escapeHtml(asset.tagNumber)}"${unitAttribute}${runView ? ` data-run-view="${runView.verified ? "verified" : "unverified"}"` : ""}${disputedLimestone ? ' data-limestone-display="previous-checkpoint"' : ''}>
        <div class="asset-card-header">
          <div class="asset-identity">
            <strong class="asset-position" data-mobile-position="${escapeHtml(String(asset.positionLabel || "").trim() || cardPosition)}">${escapeHtml(cardPosition)}</strong>
            <span class="asset-tag">${escapeHtml(asset.tagNumber)}</span>${asset.limestoneAutoApply === true && asset.limestoneBasisReviewRequired === true ? '<small data-limestone-saved-basis="true">저장된 교체 기준으로 계산</small>' : ''}
          </div>
          ${intermittent ? "" : `<div class="asset-status-group">
            <span class="operation-pill ${escapeHtml(operationState)}">${escapeHtml(operationStateLabel)}</span>
          </div>`}
        </div>

        ${dataparcRuntimeBasisLine}
        ${transition ? `<div class="run-history-note" data-run-transition="true"><strong>${escapeHtml(transition.label)}</strong><small>${escapeHtml(transition.period)}</small></div>` : ""}
        ${maintenance ? `<div class="run-history-note" data-stop-maintenance="true"><strong>${escapeHtml(maintenance)}</strong></div>` : ""}
        ${coverageStatus ? `<div class="run-history-note" data-run-coverage="partial" data-run-basis-status="${escapeHtml(coverageStatus.key)}" title="${escapeHtml(partialCoverage.warning)}"><strong>${escapeHtml(coverageStatus.label)}</strong></div>` : ""}
        ${trackingDetail}
        ${previewDetail}

        ${confirmed ? `
          <div class="cycle-overview${effectiveStartupPending ? " is-startup-pending" : ""}${!cycleHours ? " is-policy-unset" : ""}" title="${escapeHtml(remainingDetail)}">
            <div class="cycle-primary-metric">
              <span data-mobile-label="${escapeHtml(cyclePrimaryMobileLabel)}">${escapeHtml(cyclePrimaryLabel)}</span>
              <strong data-mobile-value="${escapeHtml(cyclePrimaryMobileValue)}">${escapeHtml(cyclePrimaryValue)}</strong>
            </div>
            ${cycleHours && !disputedLimestone ? `<div class="cycle-deadline-metric ${escapeHtml(severity)}">
              <span>${["warning", "critical", "overdue"].includes(severity) ? escapeHtml(severityLabel(severity)) : (cycleRuntimeTracked && !operationRunning && !runtimeUnknown ? "D-day · 정지" : "D-day")}</span>
              <strong>${escapeHtml(remainingLabel)}</strong>
            </div>
            <div class="cycle-usage-metric ${escapeHtml(severity)}">
              <span>주기 사용</span>
              <strong>${cycleHours && !effectiveStartupPending && !runtimeUnknown ? `${Math.round(rawProgress).toLocaleString("ko-KR")}%` : "-"}</strong>
            </div>` : ""}
          </div>

          ${cycleHours && !disputedLimestone && !effectiveStartupPending && !runtimeUnknown ? `
            <div class="cycle-progress-block">
              <div
                class="progress-track"
                role="progressbar"
                aria-label="교체주기 진행률"
                aria-valuemin="0"
                aria-valuemax="100"
                aria-valuenow="${Math.round(progress)}"
              >
                <div class="progress-bar" style="width:${progress.toFixed(2)}%"></div>
              </div>
            </div>
          ` : (effectiveStartupPending && cycleHours ? `<div class="cycle-progress-block is-placeholder" aria-hidden="true"><div class="progress-track"></div></div>` : "")}

          ${intermittent ? `<div class="cycle-date-line"><span><em>${escapeHtml(cycleReferenceLabel(asset, true))}</em><strong>${escapeHtml(cycleReferenceDisplay(asset))}</strong></span></div>` : runView ? `
            <div class="cycle-date-line run-cycle-date"><span><em>${partialCoverage?.rolePriority ? "상위 보직 교체 기준" : partialCoverage?.replacementClockConfirmed ? "최근 V-Belt 교체" : partialCoverage?.registeredRuntimeRange ? "RUN 조회기준" : runView.automaticReplacement ? "교체 자동반영" : partialCoverage?.sourceReview ? "등록기준 · 교체 기준 확인 필요" : "최근 교체"}</em><strong>${escapeHtml(cycleReferenceDisplay(asset))}</strong></span>
              ${cycleHours ? `<span title="조회 시점부터 연속 운전한다고 가정한 예상일입니다."><em>예상</em><strong>${escapeHtml(nextReplacementAt)}</strong></span><small>기준 ${cycleBasisLabel}</small>` : ""}
            </div>` : actualStarted || startupPending ? `
            <div class="cycle-date-line${startupPending ? " is-startup-pending" : " has-cycle-start"}">
              <span><em>교체</em><strong>${escapeHtml(formatDate(asset.lastReplacementAt))}</strong></span>
              <b aria-hidden="true">→</b>
              <span><em>기동</em><strong>${startupPending ? "미등록" : escapeHtml(formatDate(asset.cycleStartedAt))}</strong></span>
              ${startupPending || !cycleHours ? "" : `<b aria-hidden="true">→</b><span><em>${cycleRuntimeTracked ? "예상" : "예정"}</em><strong>${escapeHtml(nextReplacementAt)}</strong></span>`}
              ${cycleHours ? `<small>기준 ${cycleBasisLabel}</small>` : ""}
            </div>
          ` : `
            <div class="cycle-date-line">
              <span><em>최근 교체</em><strong>${escapeHtml(formatDate(asset.lastReplacementAt))}</strong></span>
              ${cycleHours ? `<b aria-hidden="true">→</b><span><em>${cycleRuntimeTracked ? "예상" : "예정"}</em><strong>${escapeHtml(nextReplacementAt)}</strong></span><small>기준 ${cycleBasisLabel}</small>` : ""}
            </div>
          `}

          <details class="asset-evidence${evidence ? "" : " is-empty"}">
            <summary class="evidence-heading">
              <span>${partialCoverage?.rolePriority ? "기존 등록 근거 · 원본 보존" : runView?.automaticReplacement ? "교체 자동반영 근거" : partialCoverage?.replacementClockConfirmed ? "교체 완료 근거 · 누락 구간 확인 필요" : partialCoverage?.sourceReview ? "등록 기준 근거 · 교체 기준 확인 필요" : isInitialStartupBasis(asset) ? "최초 기동 등록 근거" : "교체 등록 근거"}</span>
              <em class="evidence-source-badge ${escapeHtml(evidenceMeta.className)}">${escapeHtml(evidenceMeta.label)}</em>
            </summary>
            <p>${escapeHtml(evidenceText)}</p>
            ${partialCoverage ? commonRunCoverageNotice(partialCoverage) : ""}
          </details>
        ` : awaitingBackfill ? `
          <div class="unknown-cycle is-rebuild-pending">
            <strong>자동 이력 재확인 중</strong>
            <p>V13 업무일지 문맥 복구 후 교체일과 경과시간을 표시합니다.</p>
            <small>수동 등록 이력은 재구성과 관계없이 유지됩니다.</small>
          </div>
        ` : `
          <div class="unknown-cycle">
            <strong>최근 교체일 없음</strong>
            <p>확정된 V-Belt 교체 이력이 아직 없습니다.</p>
            <small>검토 대기에서 확인하거나 직접 등록할 수 있습니다.</small>
          </div>
        `}

        ${typeof mechanicalCheckCard === "function" ? mechanicalCheckCard(asset) : ""}
        <div class="asset-actions">
          <button type="button" class="asset-action ${confirmed ? "" : "primary"}" data-mobile-write data-asset-action="replacement" data-tag="${escapeHtml(asset.tagNumber)}">V-Belt 교체 등록</button>
          <button type="button" class="asset-action" data-asset-action="history" data-tag="${escapeHtml(asset.tagNumber)}" aria-label="${escapeHtml(`${cardPosition} 이력 보기`)}">이력 보기</button>
        </div>
      </article>
    `;
  }

  function formatCardPosition(item) {
    const position = String(item?.positionLabel || "").trim();
    const unitNo = String(item?.unitNo || "").trim();

    if (unitNo === "shared") return position ? `1·2호기 공용 · ${position}` : "1·2호기 공용";
    if (/^[12]$/.test(unitNo)) return position ? `#${unitNo}호기 · ${position}` : `#${unitNo}호기`;
    return position || String(item?.displayName || "Blower").trim();
  }

  function unitDisplayRank(unitNo) {
    return ({ "1": 1, "2": 2, shared: 3 })[String(unitNo || "")] || 9;
  }

  function positionDisplayRank(positionLabel) {
    const value = String(positionLabel || "").trim().replace(/^#/, "").toUpperCase();
    if (/^[A-Z]$/.test(value)) return value.charCodeAt(0) - 64;
    if (/^\d+$/.test(value)) return Number(value);
    return 99;
  }

  function compareAssetDisplayEntries(left, right) {
    const leftItem = left.item;
    const rightItem = right.item;
    const unitDifference = unitDisplayRank(leftItem.unitNo) - unitDisplayRank(rightItem.unitNo);
    if (unitDifference !== 0) return unitDifference;

    if (left.kind === "asset" && right.kind === "asset") {
      const managedSortDifference = Number(leftItem.sortOrder || 0) - Number(rightItem.sortOrder || 0);
      if (managedSortDifference !== 0) return managedSortDifference;
    }

    const positionDifference = positionDisplayRank(leftItem.positionLabel) - positionDisplayRank(rightItem.positionLabel);
    if (positionDifference !== 0) return positionDifference;

    const sortDifference = Number(leftItem.sortOrder || 0) - Number(rightItem.sortOrder || 0);
    if (sortDifference !== 0) return sortDifference;
    return String(leftItem.tagNumber || leftItem.slotKey || "").localeCompare(String(rightItem.tagNumber || rightItem.slotKey || ""));
  }

  function unifiedGroupLabel(items) {
    const units = new Set(items.map(item => String(item?.unitNo || "")).filter(Boolean));
    if (units.has("1") && units.has("2")) return "#1 · #2호기";
    if (units.has("1")) return "#1호기";
    if (units.has("2")) return "#2호기";
    if (units.has("shared")) return "#1 · #2호기 공용";
    return "Blower";
  }

  function usesUnitRows(blowerType) {
    return ["fbhe", "seal_pot", "limestone"].includes(String(blowerType || ""));
  }

  function unitRowLabel(unitNo, items) {
    if (String(unitNo) === "1") return "#1호기";
    if (String(unitNo) === "2") return "#2호기";
    if (String(unitNo) === "shared") return "#1 · #2호기 공용";
    return unifiedGroupLabel(items);
  }

  function renderDisplayEntry(entry, setting) {
    return entry.kind === "asset"
      ? renderAssetCard(entry.item, setting)
      : renderMissingAssetCard(entry.item);
  }

  function renderMissingAssetCard(slot) {
    const identityPending = Boolean(slot.identityPending);
    const positionLabel = identityPending ? (slot.displayName || "축분 Blower") : formatCardPosition(slot);
    const tagLabel = identityPending ? "TAG · 호기 확인 대기" : "TAG 자동확인 대기";
    const note = identityPending
      ? "정확한 TAG와 호기가 확인되면 교체주기와 이력을 연동합니다."
      : "정확한 전체 TAG가 업무일지에서 확인되면 설비 카드로 자동 전환됩니다.";
    const unitAttribute = !identityPending && ["1", "2", "shared"].includes(String(slot.unitNo || ""))
      ? ` data-unit="${escapeHtml(slot.unitNo)}"`
      : "";

    return `
      <article class="asset-card is-placeholder${identityPending ? " is-identity-pending" : ""}" data-severity="unknown"${unitAttribute}>
        <div class="asset-card-header">
          <div class="asset-identity">
            <strong class="asset-position" data-mobile-position="${escapeHtml(String(slot.positionLabel || "").trim() || positionLabel)}">${escapeHtml(positionLabel)}</strong>
            <span class="asset-tag">${escapeHtml(tagLabel)}</span>
          </div>
          <span class="status-pill unknown">TAG 미확인</span>
        </div>

        <div class="placeholder-note">
          ${escapeHtml(note)}
        </div>
      </article>
    `;
  }

  function buildAssetSectionsHtml(assets, missingSlots, setting, statusFilter = "all") {
    const visibleAssets = assets
      .filter(asset => statusFilter === "all" || displaySeverity(asset) === statusFilter)
      .map(item => ({ kind: "asset", item }));
    const visibleGroupedAssets = visibleAssets
      .filter(entry => String(entry.item?.assetGroup || "") === "manure")
      .sort(compareAssetDisplayEntries);
    const visibleStandardAssets = visibleAssets
      .filter(entry => String(entry.item?.assetGroup || "") !== "manure");
    const visibleStandardSlots = missingSlots
      .filter(slot => !slot.identityPending && ["all", "unknown"].includes(statusFilter))
      .map(item => ({ kind: "missing", item }));
    const visiblePendingSlots = missingSlots
      .filter(slot => slot.identityPending && ["all", "unknown"].includes(statusFilter))
      .slice()
      .sort((left, right) => String(left.slotKey || "").localeCompare(String(right.slotKey || "")));
    const standardEntries = [...visibleStandardAssets, ...visibleStandardSlots].sort(compareAssetDisplayEntries);
    const sections = [];

    if (standardEntries.length > 0) {
      const inventoryItems = [
        ...assets,
        ...missingSlots.filter(slot => !slot.identityPending)
      ];
      const blowerType = inventoryItems.find(item => item?.blowerType)?.blowerType || state.activeType;

      if (usesUnitRows(blowerType)) {
        const unitSections = [];
        const entriesByUnit = new Map();
        for (const entry of standardEntries) {
          const unitNo = String(entry.item?.unitNo || "other");
          if (!entriesByUnit.has(unitNo)) entriesByUnit.set(unitNo, []);
          entriesByUnit.get(unitNo).push(entry);
        }

        const orderedUnitKeys = ["1", "2", "shared"];
        for (const unitNo of entriesByUnit.keys()) {
          if (!orderedUnitKeys.includes(unitNo)) orderedUnitKeys.push(unitNo);
        }

        for (const unitNo of orderedUnitKeys) {
          const unitEntries = entriesByUnit.get(unitNo) || [];
          if (unitEntries.length === 0) continue;
          const unitItems = unitEntries.map(entry => entry.item);
          const cards = unitEntries.map(entry => renderDisplayEntry(entry, setting)).join("");

          unitSections.push(`
            <section class="unit-group is-unit-assets" data-unit-group="${escapeHtml(unitNo)}">
              <h3 class="unit-heading">${escapeHtml(unitRowLabel(unitNo, unitItems))} <span>${unitEntries.length}대</span></h3>
              <div class="asset-grid is-unit-grid">${cards}</div>
            </section>
          `);
        }
        sections.push(blowerType === "limestone"
          ? `<div class="limestone-unit-layout">${unitSections.join("")}</div>`
          : unitSections.join(""));
      } else {
        const entriesByUnit = new Map();
        for (const entry of standardEntries) {
          const unitNo = String(entry.item?.unitNo || "other");
          if (!entriesByUnit.has(unitNo)) entriesByUnit.set(unitNo, []);
          entriesByUnit.get(unitNo).push(entry);
        }

        const orderedUnitKeys = ["1", "2", "shared"];
        for (const unitNo of entriesByUnit.keys()) {
          if (!orderedUnitKeys.includes(unitNo)) orderedUnitKeys.push(unitNo);
        }

        const unitRows = orderedUnitKeys
          .map(unitNo => {
            const unitEntries = entriesByUnit.get(unitNo) || [];
            if (unitEntries.length === 0) return "";
            return `
              <div class="asset-unit-row" data-unit-row="${escapeHtml(unitNo)}">
                ${unitEntries.map(entry => renderDisplayEntry(entry, setting)).join("")}
              </div>
            `;
          })
          .join("");

        sections.push(`
          <section class="unit-group is-unified-assets"${blowerType === "flyash_bag" ? ' data-blower-type="flyash_bag"' : ""}>
            <h3 class="unit-heading">${escapeHtml(unifiedGroupLabel(inventoryItems))} <span>${standardEntries.length}대</span></h3>
            <div class="asset-grid is-unified-grid">${unitRows}</div>
          </section>
        `);
      }
    }

    if (visibleGroupedAssets.length > 0) {
      sections.push(`
        <section class="unit-group is-pending-assets is-managed-group-assets" data-asset-group="manure">
          <h3 class="unit-heading">축분 Blower <span>${visibleGroupedAssets.length}대</span></h3>
          <div class="asset-grid is-pending-grid is-managed-group-grid">${visibleGroupedAssets.map(entry => renderDisplayEntry(entry, setting)).join("")}</div>
        </section>
      `);
    }

    if (visiblePendingSlots.length > 0) {
      const pendingLabel = visiblePendingSlots[0].groupLabel || "TAG 확인 대기";
      sections.push(`
        <section class="unit-group is-pending-assets">
          <h3 class="unit-heading">${escapeHtml(pendingLabel)} <span>${visiblePendingSlots.length}대</span></h3>
          <div class="asset-grid is-pending-grid">${visiblePendingSlots.map(renderMissingAssetCard).join("")}</div>
        </section>
      `);
    }

    return sections.join("");
  }

  function allOverviewOperation(asset) {
    const intermittent = asset.blowerType === "organic_fuel" || asset.assetGroup === "manure";
    const coverage = typeof commonRunCoverage === "function" ? commonRunCoverage(asset) : null;
    if (coverage) return { state: coverage.automaticReplacement ? "unknown" : coverage.state,
      label: coverage.automaticReplacement ? "완료 시각 미기록" : coverage.stateLabel,
      runtime: coverage.runtime, basis: coverage.basis, intermittent };
    const runView = window.BlowerUnifiedRefresh?.fbheSealRunView(asset, getLatestDataParcRuntimeBasis(asset.tagNumber));
    if (runView) {
      return {
        state: runView.state || "unknown",
        label: runView.stateLabel || "확인 필요",
        runtime: runView.primary || "최신화 필요",
        basis: runView.basis || getLatestDataParcRuntimeBasis(asset.tagNumber),
        intermittent
      };
    }

    const awaitingBackfill = isAssetAwaitingBackfill(asset);
    const basis = getLatestDataParcRuntimeBasis(asset.tagNumber);
    const hours = Number(asset.cycleElapsedHours);
    const runtime = asset.lastReplacementAt && !awaitingBackfill && Number.isFinite(hours) && asset.measurementRequired !== true
      ? `${hours.toLocaleString("ko-KR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}시간`
      : asset.lastReplacementAt && !awaitingBackfill ? "최신화 필요" : "교체일 미확인";
    if (!asset.lastReplacementAt || awaitingBackfill) return { state: "unconfirmed", label: "교체일 미확인", runtime, basis, intermittent };
    if (String(asset.cycleStartState || "") === "pending") return { state: "startup_pending", label: "기동 대기", runtime, basis, intermittent };
    if (asset.cycleRuntimeState === "unknown" || asset.measurementRequired === true) return { state: "unknown", label: "확인 필요", runtime, basis, intermittent };

    // DataPARC measured-only assets still have a valid RUN 1/0 end-state at the
    // end of the latest query. Do not hide that state behind "조회값 반영".
    // Organic/manure Blowers remain marked as intermittent operating equipment,
    // while their latest queried RUN state is shown separately as 기동중/정지중.
    const runningNow = asset.cycleRuntimeState === "running" || (asset.cycleRuntimeState !== "stopped" && asset.isRunning === true);
    return { state: runningNow ? "running" : "stopped", label: runningNow ? "기동중" : "정지중", runtime, basis, intermittent };
  }

  function allOverviewBasisText(basis) {
    if (!basis?.startAt || !basis?.observedAt) return "조회 이력 없음";
    return `${formatKstDateTimeDisplay(basis.startAt)} → ${formatKstDateTimeDisplay(basis.observedAt)}`;
  }

  function verifiedRunTransition(asset, basis) {
    const runtime = asset.runRuntime;
    const start = Date.parse(basis?.startAt);
    const observed = Date.parse(basis?.observedAt);
    const transition = Date.parse(basis?.trailingStateStartedAt);
    if (runtime?.verified !== true || runtime.source !== 'dataparc' ||
        observed !== Date.parse(runtime.measuredAt) || !(start < transition && transition < observed)) return null;
    const date = formatKstDateTimeDisplay(basis.trailingStateStartedAt);
    if (runtime.state === 'running') return { label: '최근 연속 기동 구간', period: `${date} → ${formatKstDateTimeDisplay(basis.observedAt)}` };
    if (runtime.state === 'stopped') return { label: '최근 RUN 정지 시각', period: date };
    return null;
  }

  function sealPotFirstRunBasis(asset) {
    const tag = asset?.tagNumber;
    const basis = asset?.dataParcRuntimeBasis;
    const origin = Date.parse('2026-05-11T00:00:00+09:00');
    if (!/^204HHL10AN(?:611|631)$/.test(tag) || asset.blowerType !== 'seal_pot' || asset.cycleStartState !== 'legacy' ||
        Date.parse(asset.lastReplacementAt) !== origin || Date.parse(basis?.requiredStartAt) !== origin ||
        !(Date.parse(basis?.startAt) >= origin) || basis?.dataParcTag !== `GSPOGE.ABB_DCS.${tag}XB04` ||
        asset.runRuntime?.verified !== true || asset.runRuntime.source !== 'dataparc' ||
        Date.parse(asset.runRuntime.measuredAt) !== Date.parse(basis?.observedAt)) return null;
    return basis;
  }

  function sealPotFirstRunPeriod(asset, basis) {
    if (!basis || basis !== sealPotFirstRunBasis(asset) || basis.coverageComplete !== true) return '';
    const start = Date.parse(basis.firstRunStartedAt), end = Date.parse(basis.observedAt);
    if (!(Date.parse(basis.startAt) < start && start < end)) return '';
    const exactStart = `${formatKstDateTimeDisplay(start)}:${String(new Date(start).getUTCSeconds()).padStart(2, '0')}`;
    return `${exactStart} → ${formatKstDateTimeDisplay(end)}`;
  }

  function runCoverageGap(basis) {
    const required = Date.parse(basis?.requiredStartAt), measured = Date.parse(basis?.startAt);
    return basis?.coverageComplete === false && required < measured
      ? `등록 기준과 조회 시작 사이 ${formatKstDateTimeDisplay(basis.requiredStartAt)} → ${formatKstDateTimeDisplay(basis.startAt)} 미조회`
      : '';
  }

  function stopMaintenanceText(asset) {
    const note = asset.stopMaintenance;
    const action = note?.kind === 'oil_fill_pipe' ? '오일 주입구 연결 파이프 교체'
      : note?.kind === 'oil_change' ? '오일 교체 완료' : '';
    return action && asset.runRuntime?.state === 'stopped' && /^\d{4}-\d{2}-\d{2}$/.test(note.workDate)
      ? `${note.workDate.slice(5).replace('-', '/')} 업무일지 · ${action} · V-Belt 누적 유지` : '';
  }

  function compactRunCoverageStatus(coverage) {
    if (!coverage) return null;
    if (coverage.rolePriority) return { key: coverage.rolePriority.key, label: coverage.rolePriority.label };
    if (coverage.completionClockConflict) return { key: "completion-time-conflict", label: "교체 시각 불일치" };
    if (coverage.replacementClockConfirmed) return { key: "leading-gap", label: "누적 구간 확인" };
    if (coverage.rangeTracking || coverage.automaticReplacement) return { key: "completion-time-missing", label: "완료 시각 미기록" };
    if (coverage.sourceReview || coverage.registeredRuntimeRange) return { key: "replacement-basis-review", label: "교체 기준 확인" };
    return { key: "coverage-gap", label: "누적 구간 확인" };
  }

  // The overview shares one presentation assessment for its values, review
  // filters and counts. It never changes the saved runtime or its receipt.
  function overviewManualTimestamp(asset) {
    const evidence = asset.runtimeCoverageEvidence;
    if (evidence?.version !== 1 && asset.runRuntime?.verified === true && asset.runRuntime.source === "manual" &&
        Number.isFinite(Date.parse(asset.runRuntime.measuredAt || ""))) return asset.runRuntime.measuredAt;
    const stored = asset.cycleElapsedHours ?? asset.runtimeHours;
    const ownerAt = asset.runRuntime?.measuredAt || asset.runtimeMeasuredAt || asset.cycleRuntimeAnchorAt;
    return evidence?.version === 1 && evidence.source === "manual" && evidence.measurementVerified === true &&
      stored !== null && stored !== undefined && typeof stored !== "boolean" &&
      !(typeof stored === "string" && !stored.trim()) && typeof evidence.hours === "number" &&
      Number.isFinite(Number(stored)) && Math.abs(evidence.hours - Number(stored)) <= 0.000001 &&
      Number.isFinite(Date.parse(evidence.observedAt || "")) && Date.parse(evidence.observedAt) === Date.parse(ownerAt || "")
      ? evidence.observedAt : "";
  }

  function allOverviewRuntimeAssessment(asset, view = allOverviewOperation(asset), referenceObservedAt = null) {
    const assessor = window.BlowerRuntimeAssessment;
    if (!assessor?.assess) return null;
    const coverage = commonRunCoverage(asset);
    const basis = asset.dataParcRuntimeBasis || view.basis;
    const manualAt = overviewManualTimestamp(asset);
    const manual = Boolean(manualAt);
    const rawHours = manual ? asset.cycleElapsedHours ?? asset.runtimeHours
      : coverage ? coverage.hours : asset.cycleElapsedHours ?? asset.runtimeHours;
    const hours = rawHours === null || rawHours === undefined || typeof rawHours === "boolean" ||
      typeof rawHours === "string" && !rawHours.trim() ? null
      : Number.isFinite(Number(rawHours)) && Number(rawHours) >= 0 ? Number(rawHours) : null;
    const evidence = asset.runtimeCoverageEvidence;
    const ownerAt = asset.runRuntime?.measuredAt || asset.runtimeMeasuredAt || asset.cycleRuntimeAnchorAt;
    const linkedEvidence = evidence?.version === 1 && evidence.source === "dataparc" &&
      evidence.measurementVerified === true && hours !== null && typeof evidence.hours === "number" &&
      Math.abs(evidence.hours - hours) <= 0.000001 && typeof evidence.requestId === "string" &&
      evidence.requestId.length > 0 && evidence.requestId === basis?.requestId &&
      Number.isFinite(Date.parse(evidence.observedAt || "")) &&
      Date.parse(evidence.observedAt) === Date.parse(basis?.observedAt || "") &&
      (!ownerAt || Date.parse(evidence.observedAt) === Date.parse(ownerAt)) &&
      (!asset.runRuntime || asset.runRuntime.verified === true && asset.runRuntime.source === "dataparc");
    const measuredBasis = linkedEvidence ? evidence : view.basis;
    let review = compactRunCoverageStatus(coverage);
    const explicitReview = Boolean(coverage?.sourceReview || coverage?.rolePriority || coverage?.completionClockConflict ||
      coverage?.automaticReplacement || coverage?.rangeTracking || coverage?.registeredRuntimeRange);
    if (linkedEvidence && review?.key === "coverage-gap" && !explicitReview &&
        evidence.wholeCycleVerified === true) review = null;
    else if (linkedEvidence && review?.key === "coverage-gap" && evidence.coverageComplete === true &&
        evidence.missingLeadingSeconds === 0 && evidence.cycleBasisConfirmed !== true) {
      review = { key: "replacement-basis-review", label: "교체 기준 확인" };
    }
    // An independent Limestone RUN ledger does not certify the old belt
    // checkpoint. Keep that physical-basis review even on an older API that
    // supplies dates without canonical coverage evidence, or after a manual
    // correction that establishes only a value, not a replacement boundary.
    if (!review && isLimestoneDisputedAsset(asset) && !(window.BlowerUnifiedRefresh?.verifiedLimestone2aFirstRun?.(asset) || window.BlowerUnifiedRefresh?.verifiedLimestone1bFirstRun?.(asset))) {
      review = { key: "replacement-basis-review", label: "교체 기준 확인" };
    }
    const pending = asset.replacementAutoCycle?.requiresRunRefresh === true || hours === null ||
      asset.measurementRequired === true && asset.runRuntime?.verified !== true;
    // A canonical rejection must not be promoted again by legacy date-only or
    // family-specific fallback projections. Those fallbacks serve older APIs.
    const measured = !manual && (linkedEvidence || evidence?.version !== 1 &&
      (asset.runRuntime?.verified === true && asset.runRuntime.source === "dataparc" ||
        !review && !pending && isDataParcRuntimeAsset(asset) && measuredBasis?.startAt && measuredBasis?.observedAt));
    const canManage = hasAuthenticatedWriteAccess() && !isMobileMonitoringView() &&
      !state.busy && !state.unifiedRefreshBusy && !state.dataparcRuntimeBusy && !state.backfillRunning;
    let action = { key: "history", label: "근거 보기", available: true };
    if (canManage) {
      const firstRun = sealPotFirstRunBasis(asset);
      if (review?.key === "role-priority-run-rebuild" && rolePriorityRecoveryProof(asset)) {
        action = { key: "selected_basis_recovery", label: "선택 기준으로 다시 계산", available: true };
      } else if (review && firstRun && !sealPotFirstRunPeriod(asset, firstRun)) {
        action = { key: "seal_pot_first_run", label: "실제 기동 기준 확인", available: true };
      } else if (review && confirmedGapRecoveryProof(asset)) {
        action = { key: "confirmed_gap_recovery", label: "누락 구간 보완", available: true };
      } else if (review?.key === "replacement-basis-review" && asset.blowerType === "limestone" &&
          LIMESTONE_DISPUTED_RUN_TAGS.has(asset.tagNumber)) {
        action = { key: "limestone_basis_confirm", label: "교체 기준 확인", available: true };
      } else if (pending && asset.lastReplacementAt && isDataParcRuntimeAsset(asset)) {
        action = { key: "runtime_query", label: "조회 기준 확인", available: true };
      }
    }
    const trackedRun = manual ? null : verifiedLimestoneRunDisplay(asset);
    return assessor.assess({
      tagNumber: asset.tagNumber, enabled: asset.enabled, hours,
      provenance: manual ? "manual" : measured ? "measured" : hours !== null ? "retained" : "unknown",
      pending, wholeCycleVerified: linkedEvidence && evidence.wholeCycleVerified === true,
      durationEquivalent: linkedEvidence && Boolean((window.BlowerUnifiedRefresh?.verifiedCompletionWindow?.(asset) || (window.BlowerUnifiedRefresh?.verifiedFbhe1bStandby?.(asset) || window.BlowerUnifiedRefresh?.verifiedFbhe2cStandby?.(asset) || window.BlowerUnifiedRefresh?.verifiedFbhe1aRuntime?.(asset))) || (window.BlowerUnifiedRefresh?.verifiedLimestone2aFirstRun?.(asset) || window.BlowerUnifiedRefresh?.verifiedLimestone1bFirstRun?.(asset))),
      coverage: manual ? { complete: null, startAt: null, observedAt: null, requiredStartAt: null, missingLeadingSeconds: null } : {
        complete: linkedEvidence ? evidence.coverageComplete : measuredBasis?.coverageComplete,
        startAt: measuredBasis?.startAt, observedAt: measuredBasis?.observedAt,
        requiredStartAt: measuredBasis?.requiredStartAt,
        missingLeadingSeconds: linkedEvidence ? evidence.missingLeadingSeconds : null
      },
      review, action,
      operation: { state: manual ? asset.runRuntime?.state || asset.cycleRuntimeState : trackedRun?.state || view.state,
        intermittent: view.intermittent,
        observedAt: manualAt || trackedRun?.basis?.observedAt || ownerAt || view.basis?.observedAt },
      referenceObservedAt: referenceObservedAt || allOverviewQueryStats().latest?.observedAt
    });
  }

  function overviewSeparateRunObservedAt(assessment) {
    const operation = assessment?.operation;
    return assessment?.scope !== "manual" && ["running", "stopped"].includes(operation?.state) &&
      operation.observedAt && Date.parse(operation.observedAt) !== Date.parse(assessment.coverage?.observedAt || "")
      ? operation.observedAt : "";
  }

  function matchesOverviewFilter(asset, assessment, filter = state.overviewFilter || "all", type = state.overviewFilterType || "") {
    if (type && asset.blowerType !== type) return false;
    if (!assessment) return true;
    if (!assessment.enabled) return false;
    if (filter === "review") return assessment.requiresReview;
    if (["basis", "range", "measurement"].includes(filter)) return assessment.requiresReview && assessment.reviewGroup === filter;
    if (filter === "query") return Boolean(window.BlowerResolutionGuide?.currentQueryResult?.(asset, state.unifiedRefreshResults));
    if (filter === "behind") return assessment.freshness.state === "behind";
    if (filter === "running" || filter === "stopped") return !assessment.operation.intermittent && assessment.operation.state === filter;
    if (filter === "intermittent") return assessment.operation.intermittent;
    if (filter === "deferred") return displaySeverity(asset) === "deferred";
    if (filter === "alerts") return ["warning", "critical", "overdue"].includes(displaySeverity(asset));
    return true;
  }

  /* OVERVIEW_CYCLE_USAGE_V1: 전체 현황 카드의 '주기 사용' = 누적 운전시간 ÷ 교체주기. 설비별 탭 카드와 같은 값이고,
     간헐운전(유기성·축분)도 교체주기를 정해 두었으면 보인다. 확인이 필요한 누적값은 0%가 아니라 '-'로 둔다. */
  function overviewCycleUsage(asset) {
    const cycleDays = Number(state.data?.settings?.[asset?.blowerType]?.cycleDays);
    if (!(cycleDays > 0)) return { percent: null, label: "미설정", title: "교체주기를 설정하면 표시합니다." };
    const hours = asset.cycleElapsedHours;
    const runView = window.BlowerUnifiedRefresh?.fbheSealRunView?.(asset, getLatestDataParcRuntimeBasis(asset.tagNumber));
    if (typeof hours !== "number" || !Number.isFinite(hours) || hours < 0 || (runView && !runView.verified) ||
        asset.measurementRequired === true || asset.cycleRuntimeState === "unknown" || isLimestoneDisputedAsset(asset) ||
        ["unknown", "runtime_unknown", "startup_pending"].includes(displaySeverity(asset))) {
      return { percent: null, label: "-", title: "누적 운전시간을 확인한 뒤 표시합니다." };
    }
    const percent = hours / (cycleDays * 24) * 100;
    return { percent, label: `${Math.round(percent).toLocaleString("ko-KR")}%`,
      title: `누적 ${hours.toLocaleString("ko-KR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}시간 / 교체주기 ${cycleDays.toLocaleString("ko-KR")}일(${(cycleDays * 24).toLocaleString("ko-KR")}시간)` };
  }

  function overviewCycleUsageRow(usage) {
    const track = usage.percent === null ? "" : `<span class="overview-cycle-track" aria-hidden="true"><span style="width:${Math.min(100, usage.percent).toFixed(1)}%"></span></span>`;
    return `<span class="overview-cycle-usage${usage.percent === null ? " is-empty" : ""}" title="${escapeHtml(usage.title)}"><small>주기 사용</small>${track}<strong>${escapeHtml(usage.label)}</strong></span>`;
  }

  function renderRuntimeAssessmentOverviewCard(asset, info) {
    const { assessment, view, position, replacement, severity, disputedLimestone, transition, maintenance, partialCoverage, preview } = info;
    const operation = assessment.operation;
    const operationState = operation.intermittent ? "intermittent" : operation.state;
    const operationLabel = operation.state === "running" ? "기동중" : operation.state === "stopped" ? "정지중" : "상태 미확인";
    const completionWindow = window.BlowerUnifiedRefresh?.verifiedCompletionWindow?.(asset);
    const limestoneFirstRun = (window.BlowerUnifiedRefresh?.verifiedLimestone2aFirstRun?.(asset) || window.BlowerUnifiedRefresh?.verifiedLimestone1bFirstRun?.(asset));
    const standbyProof = (window.BlowerUnifiedRefresh?.verifiedFbhe1bStandby?.(asset) || window.BlowerUnifiedRefresh?.verifiedFbhe2cStandby?.(asset));
    const runtimeProof = window.BlowerUnifiedRefresh?.verifiedFbhe1aRuntime?.(asset);
    const referenceLabel = completionWindow || limestoneFirstRun || standbyProof || runtimeProof ? "교체일" : isInitialStartupBasis(asset) ? "최초 기동" : partialCoverage?.registeredRuntimeRange ? "조회 기준" : "교체 기준";
    const referenceValue = replacement.split(" · ")[0];
    const manual = assessment.scope === "manual";
    const startText = manual ? formatKstDateTimeDisplay(overviewManualTimestamp(asset))
      : assessment.coverage.startAt ? formatKstDateTimeDisplay(assessment.coverage.startAt) : "조회 전";
    const observedText = manual ? "직접 입력값" : assessment.coverage.observedAt
      ? formatKstDateTimeDisplay(assessment.coverage.observedAt) : "조회 전";
    const behind = assessment.freshness.state === "behind";
    const resolutionGuide = blowerResolutionGuide(asset, assessment);
    const queryResult = resolutionGuide?.queryResult;
    const shortMaintenance = maintenance ? maintenance.replace(/^.*?업무일지 · /, "") : "";
    const shortTransition = transition ? `${operation.state === "stopped" ? "최근 정지" : "최근 연속 기동"} ${transition.period.split(" → ")[0]}` : "";
    const note = resolutionGuide?.failure?.title || assessment.reasonLabel ||
      (runtimeProof || standbyProof || limestoneFirstRun || completionWindow ? "교체 후 누적 검증 완료" : behind ? "다른 설비보다 이전 조회값" : shortMaintenance || shortTransition || "");
    const separateRunAt = overviewSeparateRunObservedAt(assessment);
    const previewAt = !manual && preview ? preview.previewObservedAt : "";
    const separateRunNote = previewAt
      ? `최근 RUN 확인 ${preview.previewState === "running" ? "기동중" : "정지중"} · ${formatKstDateTimeDisplay(previewAt)} · 누적 미반영`
      : separateRunAt ? `최근 RUN 확인 ${formatKstDateTimeDisplay(separateRunAt)} · 누적 미반영` : "";
    const separateRunAttributes = previewAt ? ' data-limestone-run-preview="true"'
      : ` data-operation-observed-at="${escapeHtml(separateRunAt)}"${disputedLimestone ? ' data-limestone-run-asof="true"' : ''}`;
    const noteTitle = [resolutionGuide?.failure?.detail, assessment.reasonLabel, maintenance,
      transition ? `${transition.label} ${transition.period}` : "", separateRunNote].filter(Boolean).join(" · ");
    const exactPeriod = manual ? `수동 보정 기준시각 ${startText}` : `데이터 조회 기간 ${startText} → ${observedText}`;
    const runtimeText = assessment.hours === null ? "조회 대기"
      : `${assessment.hours.toLocaleString("ko-KR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}시간`;
    const resolutionAction = queryResult || resolutionGuide?.windowReview ||
      ["freshness"].includes(resolutionGuide?.kind) || ["seal_registered_range", "append_boundary_full"].includes(resolutionGuide?.recoveryMode);
    const actionLabel = resolutionAction ? queryResult ? "조회 결과 보기" : resolutionGuide?.kind === "freshness" ? "반영 시각 확인" : "확인 방법"
      : assessment.nextActionKey === "history" && !assessment.requiresReview ? "이력 보기" : assessment.nextActionLabel;
    const cycleUsage = typeof overviewCycleUsage === "function" ? overviewCycleUsage(asset) : null;
    return `<article class="all-overview-card-shell${operation.state === "stopped" ? " is-stopped" : ""}${operation.state === "running" ? " is-running" : ""}" data-overview-layout="compact" data-severity="${escapeHtml(severity)}"${cycleUsage ? ' data-cycle-usage="true"' : ""} data-runtime-review="${assessment.requiresReview ? "true" : "false"}" data-runtime-scope="${escapeHtml(assessment.scope)}">
      <button type="button" class="all-overview-card is-assessed" data-asset-action="history" data-tag="${escapeHtml(asset.tagNumber)}"
        data-severity="${escapeHtml(severity)}" data-operation-state="${escapeHtml(operationState)}" data-operation-mode="${operation.intermittent ? "intermittent" : "standard"}"
        ${disputedLimestone ? 'data-limestone-display="previous-checkpoint"' : ''} aria-label="${escapeHtml(`${position} 상세 이력 보기`)}">
        <span class="all-overview-card-head">
          <span class="all-overview-identity"><strong>${escapeHtml(position)}</strong><small>${escapeHtml(asset.tagNumber)}</small></span>
          <span class="all-overview-status-badges">${operation.intermittent
            ? '<span class="operation-mode-pill intermittent">간헐운전</span>' : ''}${!operation.intermittent || operation.state === "stopped"
            ? `<span class="operation-pill ${escapeHtml(operation.state)}">${escapeHtml(operationLabel)}</span>` : ''}</span>
        </span>
        <span class="overview-runtime-heading"><small>누적 운전시간</small><span class="overview-runtime-scope" data-scope="${escapeHtml(assessment.scope)}">${escapeHtml(assessment.scopeLabel)}</span></span>
        <strong class="overview-runtime-value${assessment.scope === "pending" ? " is-pending" : ""}">${escapeHtml(runtimeText)}</strong>
        ${cycleUsage ? overviewCycleUsageRow(cycleUsage) : ""}
        <span class="overview-fact-row overview-reference" title="${escapeHtml(`${referenceLabel} ${replacement}`)}"><small>${escapeHtml(referenceLabel)}</small><strong>${escapeHtml(referenceValue)}</strong></span>
        <span class="overview-query-facts" aria-label="${escapeHtml(exactPeriod)}" title="${escapeHtml(exactPeriod)}">
          <span class="overview-fact-row"><small>${manual ? "보정 시각" : "조회 시작"}</small><strong>${escapeHtml(startText)}</strong></span>
          <span class="overview-fact-row" data-freshness="${escapeHtml(assessment.freshness.state)}"><small>${manual ? "입력 방식" : "반영 시각"}</small><strong>${escapeHtml(observedText)}</strong>${behind ? '<em title="다른 설비의 가장 최근 조회 종료시각보다 앞선 값입니다. 조회 실패를 뜻하지 않습니다.">이전</em>' : ""}</span>
        </span>
        <span class="overview-card-note"${assessment.requiresReview ? ` data-run-coverage="partial" data-run-basis-status="${escapeHtml(assessment.reasonKey)}"` : ""}${queryResult ? ` data-query-result="${escapeHtml(queryResult.status)}"` : ""} title="${escapeHtml(noteTitle)}">${note ? escapeHtml(note) : '<span aria-hidden="true">&nbsp;</span>'}${separateRunNote ? `<small class="overview-run-asof"${separateRunAttributes}>${escapeHtml(separateRunNote)}</small>` : ""}</span>
      </button>
      <div class="overview-card-footer">
      ${typeof mechanicalCheckCard === "function" ? mechanicalCheckCard(asset, true) : ""}
      <button type="button" class="overview-next-action" data-asset-action="overview_review" data-tag="${escapeHtml(asset.tagNumber)}" data-overview-next="${escapeHtml(assessment.nextActionKey)}"
        aria-label="${escapeHtml(`${position} ${actionLabel}`)}"><span>${escapeHtml(actionLabel)}</span><span aria-hidden="true">→</span></button>
      </div>
    </article>`;
  }

  function openOverviewAssessmentAction(tagNumber) {
    const asset = findAsset(tagNumber);
    if (!asset) return;
    const assessment = allOverviewRuntimeAssessment(asset);
    const guide = blowerResolutionGuide(asset, assessment);
    if (guide?.queryResult || guide?.windowReview || guide?.kind === "freshness" ||
        ["seal_registered_range", "append_boundary_full"].includes(guide?.recoveryMode)) { openAssetHistory(tagNumber); return; }
    if (!assessment || assessment.nextActionKey === "history") { openAssetHistory(tagNumber); return; }
    // Re-evaluate the existing permission and proof helpers at click time.
    if (!hasAuthenticatedWriteAccess() || isMobileMonitoringView() || state.busy || state.unifiedRefreshBusy ||
        state.dataparcRuntimeBusy || state.backfillRunning) { openAssetHistory(tagNumber); return; }
    if (assessment.nextActionKey === "selected_basis_recovery" && rolePriorityRecoveryProof(asset)) {
      openDataParcRuntimeDialog(tagNumber, { rolePriority: true });
      return;
    }
    if (assessment.nextActionKey === "confirmed_gap_recovery" && confirmedGapRecoveryProof(asset)) {
      openDataParcRuntimeDialog(tagNumber, { confirmedGap: true });
      return;
    }
    if (assessment.nextActionKey === "limestone_basis_confirm") { openLimestoneBasisDialog(tagNumber); return; }
    if (assessment.nextActionKey === "runtime_query") { openDataParcRuntimeDialog(tagNumber); return; }
    // The first-run workflow starts a query from its explicit history button.
    // Opening an overview card only opens and focuses that existing workflow.
    openAssetHistory(tagNumber);
    if (assessment.nextActionKey === "seal_pot_first_run") {
      const button = elements.historyCycleSummary.querySelector?.('[data-history-action="seal_pot_first_run"]');
      button?.scrollIntoView?.({ block: "nearest" });
      button?.focus?.();
    }
  }

  function blowerResolutionGuide(asset, assessment = allOverviewRuntimeAssessment(asset)) {
    const guide = window.BlowerResolutionGuide;
    if (!guide?.describe || !asset || !assessment) return null;
    const now = state.data?.generatedAt || currentServerDate().toISOString();
    const recovery = window.BlowerUnifiedRefresh?.runtimeRecoveryPlan?.(asset, now) || null;
    return guide.describe(asset, assessment, { recovery, events: getRawAssetEvents(asset.tagNumber), results: state.unifiedRefreshResults });
  }

  function blowerResolutionAccess() {
    if (!hasAuthenticatedWriteAccess()) return { writable: false, message: "조회 전용 화면입니다. 회사 PC에서 로그인한 뒤 전체 최신화를 실행해 주세요." };
    if (isMobileMonitoringView()) return { writable: false, message: "모바일은 조회 전용입니다. 회사 PC에서 보완 조회를 실행해 주세요." };
    if (state.busy || state.unifiedRefreshBusy || state.dataparcRuntimeBusy || state.backfillRunning || state.auditRunning)
      return { writable: false, message: "현재 작업이 끝나면 보완 조회를 실행할 수 있습니다." };
    return { writable: true, message: "기존 전체 최신화에서 보완 대상과 나머지 설비를 함께 확인합니다." };
  }

  function blowerResolutionActionAccess(guide) {
    const access = blowerResolutionAccess();
    if (!access.writable || !guide || !["refresh", "resume"].includes(guide.action)) return { ...access, writable: false };
    if (guide.action === "resume") {
      const rows = state.unifiedRuntimeResume?.createdBatch?.results;
      const resumable = guide.queryResult?.requestId && Array.isArray(rows) && rows.some(row =>
        row?.assetTag === guide.tagNumber && row.item?.id === guide.queryResult.requestId);
      if (!resumable) return { writable: false,
        message: "현재 탭에 이어 확인할 요청 정보가 없습니다. 원래 조회를 실행한 화면에서 접수된 결과를 확인해 주세요." };
    }
    return access;
  }

  async function runBlowerResolutionRefresh(tagNumber = "") {
    if (!blowerResolutionAccess().writable) return false;
    const assets = tagNumber ? [findAsset(tagNumber)] : state.data?.assets || [];
    // Re-read the current canonical assessment and current plan at click time.
    // Opening the guide or changing the filter never creates a RUN request.
    const actionable = assets.some(asset => {
      if (!asset) return false;
      const guide = blowerResolutionGuide(asset);
      return guide && blowerResolutionActionAccess(guide).writable;
    });
    if (!actionable) return false;
    if (elements.historyDialog?.open) elements.historyDialog.close();
    await refreshAllBlowers();
    return true;
  }

  function renderBlowerResolutionCenter(assets, assessments, missingSlots = []) {
    if (!window.BlowerResolutionGuide?.summarize) return "";
    const guides = assets.map(asset => blowerResolutionGuide(asset, assessments.get(asset.tagNumber))).filter(Boolean);
    const summary = window.BlowerResolutionGuide.summarize(guides, missingSlots.length);
    const access = blowerResolutionAccess();
    const counts = [["누적 근거 확인", summary.requiresReview], ["최신 반영 확인", summary.latest]]
      .filter(([, count]) => count > 0).map(([label, count]) => `${label} ${count}대`).join(" · ");
    const actionGuides = guides.filter(guide => ["refresh", "resume"].includes(guide.action));
    const actionAccess = actionGuides.map(blowerResolutionActionAccess);
    const canRun = actionAccess.some(item => item.writable);
    const actionMessage = access.writable ? actionAccess.find(item => !item.writable)?.message || access.message : access.message;
    const actionLabel = actionGuides.length && actionGuides.every(guide => guide.action === "resume")
      ? "조회 결과 다시 확인" : summary.automatic ? "전체 최신화로 보완" : "전체 최신화";
    const rows = guides.map(guide => `<li class="blower-resolution-row" data-resolution-kind="${escapeHtml(guide.kind)}">
      <div><strong>${escapeHtml(guide.name)}</strong><small>${escapeHtml(guide.tagNumber)}</small></div>
      <p><span>${escapeHtml(guide.kindLabel)}</span>${escapeHtml(guide.title)}${guide.queryResult && guide.kind !== "query"
        ? `<small>${escapeHtml(guide.failure.title)}</small>` : ""}${guide.behind
        ? `<small>저장된 조회 종료 ${escapeHtml(formatKstDateTimeDisplay(guide.measuredEndAt))}</small>` : ""}</p>
      <button type="button" class="button" data-resolution-action="open" data-tag="${escapeHtml(guide.tagNumber)}"
        aria-label="${escapeHtml(`${guide.name} 확인 방법`)}">확인 방법<span aria-hidden="true"> →</span></button>
    </li>`).join("");
    const generated = Number.isFinite(Date.parse(state.data?.generatedAt || ""))
      ? `${formatKstDateTimeDisplay(state.data.generatedAt)}에 불러온 저장값 기준` : "현재 불러온 저장값 기준";
    return `<section class="blower-resolution-center" aria-label="확인 항목 해결 안내">
      <button type="button" class="blower-resolution-toggle" data-resolution-action="toggle"
        aria-expanded="${state.overviewResolutionOpen ? "true" : "false"}" aria-controls="blowerResolutionItems">
        <strong>확인할 설비 <b>${summary.total}대</b></strong><span>${escapeHtml(counts || "확인할 항목 없음")}</span>
        <em>${state.overviewResolutionOpen ? "접기" : "확인 방법 보기"}</em>
      </button>
      <div id="blowerResolutionItems" class="blower-resolution-items"${state.overviewResolutionOpen ? "" : " hidden"}>
        <div class="blower-resolution-toolbar"><p>${escapeHtml(generated)}<small>${summary.overlap
          ? `두 확인사항이 겹치는 ${summary.overlap}대는 한 번만 표시합니다.` : "누적 근거와 최신 반영 상태를 구분해 표시합니다."}</small></p>
          ${actionGuides.length ? `<button type="button" class="button primary" data-mobile-write data-resolution-action="refresh"${canRun ? "" : " disabled"}>${escapeHtml(actionLabel)}</button>` : ""}</div>
        ${summary.automatic ? `<p class="blower-resolution-plan">보완 검증 가능 ${summary.automatic}대 · 저장된 검증 결과로 해소 여부를 확인합니다.</p>` : ""}
        ${summary.failed || summary.waiting ? `<p class="blower-resolution-query-count">${summary.failed ? `최근 조회 미반영 ${summary.failed}대` : ""}${summary.failed && summary.waiting ? " · " : ""}${summary.waiting ? `결과 확인 대기 ${summary.waiting}대` : ""}</p>` : ""}
        ${actionGuides.length ? `<p class="blower-resolution-access">${escapeHtml(actionMessage)}</p>` : ""}
        ${rows ? `<ul class="blower-resolution-list">${rows}</ul>` : ""}
        ${missingSlots.length ? `<p class="blower-resolution-missing">TAG 연결이 필요한 ${missingSlots.length}대는 설비 등록 정보를 확인해 주세요.</p>` : ""}
        ${summary.total === 0 ? '<p class="blower-resolution-complete">현재 저장된 값에 남아 있는 확인 항목이 없습니다.</p>' : ""}
      </div>
    </section>`;
  }

  function renderBlowerResolutionHistoryGuide(guide) {
    if (!guide) return "";
    const access = blowerResolutionActionAccess(guide), source = guide.source;
    const context = [source.workDate, source.shift, source.role].filter(Boolean).join(" · ");
    const action = ["refresh", "resume"].includes(guide.action);
    const actionLabel = guide.action === "resume" ? "조회 결과 다시 확인" : guide.kind === "automatic" ? "전체 최신화로 보완" : "전체 최신화";
    const result = guide.queryResult, review = guide.windowReview;
    const stage = { create: "요청 접수", query: "자료 조회", apply: "저장 전 검증" }[result?.failureStage];
    const queryPeriod = result?.startAt && result?.endAt
      ? `${formatKstDateTimeDisplay(result.startAt)} → ${formatKstDateTimeDisplay(result.endAt)}` : "";
    const longSource = source.excerpt.length > 240 || source.excerpt.split(/\r?\n/).length > 3;
    const quote = !source.excerpt ? '<p>상세 이력과 원래 업무일지에서 작업 내용을 확인해 주세요.</p>'
      : longSource ? `<details class="blower-resolution-source-quote"><summary>긴 원문 발췌 보기</summary><p>${escapeHtml(source.excerpt)}</p></details>`
        : `<p>${escapeHtml(source.excerpt)}</p>`;
    return `<section class="blower-resolution-guide" data-resolution-kind="${escapeHtml(guide.kind)}" aria-label="이 설비의 확인 방법">
      <header><strong>해결할 항목</strong><span>${escapeHtml(guide.kindLabel)}</span></header>
      <h4>${escapeHtml(guide.title)}</h4><p>${escapeHtml(guide.detail)}</p>
      ${result ? `<div class="blower-resolution-result" data-query-result="${escapeHtml(result.status)}">
        ${guide.kind !== "query" ? `<strong>${escapeHtml(guide.failure.title)}</strong>` : ""}
        ${result.completedAt ? `<small>조회 결과 시각 ${escapeHtml(formatKstDateTimeDisplay(result.completedAt))}</small>` : ""}
        ${queryPeriod ? `<small>요청 구간 ${escapeHtml(queryPeriod)}</small>` : ""}
        <details><summary>조회 오류 정보${stage ? ` · ${escapeHtml(stage)}` : ""}</summary>
          ${result.errorCode ? `<code>${escapeHtml(result.errorCode)}</code>` : ""}${result.message ? `<p>${escapeHtml(result.message)}</p>` : ""}</details></div>` : ""}
      ${guide.requiresReview && !["query", "freshness"].includes(guide.kind)
        ? `<div class="blower-resolution-source"><span>${escapeHtml(source.label)}</span>${context ? `<strong>${escapeHtml(context)}</strong>` : ""}${quote}</div>` : ""}
      ${review ? `<p class="blower-resolution-query" data-completion-window-review="true">검토한 작업 구간
        <strong>${escapeHtml(formatKstDateTimeDisplay(review.windowStartAt))} → ${escapeHtml(formatKstDateTimeDisplay(review.windowEndAt))}</strong>
        ${review.reasonCode === "RUN_OBSERVED" ? `<small>확인된 RUN ${escapeHtml(String(review.runningSeconds))}초</small>` : ""}</p>` : ""}
      ${guide.behind || result ? `<p class="blower-resolution-last">현재 저장된 조회 종료 <strong>${escapeHtml(formatKstDateTimeDisplay(guide.measuredEndAt))}</strong></p>` : ""}
      ${guide.queryStartAt ? `<p class="blower-resolution-query">검증 조회 시작 <strong>${escapeHtml(formatKstDateTimeDisplay(guide.queryStartAt))}</strong></p>` : ""}
      ${guide.steps.length ? `<ol>${guide.steps.map(step => `<li>${escapeHtml(step)}</li>`).join("")}</ol>` : ""}
      <p class="blower-resolution-next">${escapeHtml(guide.nextStep)}</p>
      ${action ? `<footer><button type="button" class="button primary" data-mobile-write data-history-action="resolution_refresh"${access.writable ? "" : " disabled"}>${escapeHtml(actionLabel)}</button><small>${escapeHtml(access.message)}</small></footer>` : ""}
    </section>`;
  }

  function renderCompletionWindowProof(asset) {
    const proof = window.BlowerUnifiedRefresh?.verifiedCompletionWindow?.(asset);
    if (!proof) return "";
    return `<div class="run-history-note completion-window-proof" data-completion-window-proof="true"><strong>교체 후 누적시간 검증 완료</strong>
      <small>정지 확인 구간 ${escapeHtml(formatKstDateTimeDisplay(proof.windowStartAt))} → ${escapeHtml(formatKstDateTimeDisplay(proof.windowEndAt))}</small>
      <span>이 구간 내내 정지한 것을 확인해 교체 후 누적시간을 검증했습니다. 실제 교체 완료시각은 미기록입니다.</span></div>`;
  }

  function renderAllOverviewCard(asset, runtimeAssessment = null) {
    const partialCoverage = typeof commonRunCoverage === "function" ? commonRunCoverage(asset) : null;
    const coverageStatus = compactRunCoverageStatus(partialCoverage);
    const manualRuntime = asset.runRuntime?.verified === true && asset.runRuntime.source === "manual";
    const automaticReplacement = asset.replacementAutoCycle?.schemaVersion === 3 && !partialCoverage?.rolePriority && !partialCoverage?.registeredRuntimeRange && (asset.replacementAutoCycle.requiresRunRefresh === true ||
      asset.replacementAutoCycle.clockKnown !== true && asset.replacementAutoCycle.registeredBaseline !== true && !partialCoverage?.rangeTracking);
    const disputedLimestone = typeof isLimestoneDisputedAsset === 'function' ? isLimestoneDisputedAsset(asset) : asset?.blowerType === 'limestone' && asset.limestoneAutoApply !== true && asset.limestoneBasisConfirmed !== true && typeof LIMESTONE_DISPUTED_RUN_TAGS !== 'undefined' && LIMESTONE_DISPUTED_RUN_TAGS.has(String(asset.tagNumber || ''));
    const trackedRun = verifiedLimestoneRunDisplay(asset);
    const underlyingView = allOverviewOperation(asset);
    // Only the current RUN state is from the latest ledger. The large number and
    // displayed period must BOTH remain from the same previous V-Belt checkpoint.
    const view = trackedRun ? { ...underlyingView, state: trackedRun.state,
      label: trackedRun.stateLabel } : underlyingView;
    const transition = typeof verifiedRunTransition === 'function' ? verifiedRunTransition(asset, view.basis) : null;
    const firstRunPeriod = typeof sealPotFirstRunPeriod === 'function' ? sealPotFirstRunPeriod(asset, view.basis) : '';
    const gap = typeof runCoverageGap === 'function' ? runCoverageGap(partialCoverage?.basis) : '';
    const maintenance = typeof stopMaintenanceText === 'function' ? stopMaintenanceText(asset) : '';
    const severity = displaySeverity(asset);
    const position = formatCardPosition(asset);
    const replacement = asset.lastReplacementAt && !isAssetAwaitingBackfill(asset)
      ? automaticReplacement
        ? replacementAutoDateText(asset) : cycleReferenceDisplay(asset) : "미확인";
    const intermittentInstantState = view.intermittent && ["running", "stopped"].includes(view.state);
    const overviewOperationState = intermittentInstantState ? "intermittent" : view.state;
    const showOperationStateBadge = !intermittentInstantState;
    const preview = state.limestoneRunPreviews?.[asset.tagNumber];
    // V3-K UI: latest observed RUN time is informative only. It must never
    // replace or extend the prior verified whole-cycle cumulative checkpoint.
    const latestRunAsOf = disputedLimestone && trackedRun
      ? `<small class="limestone-run-asof" data-limestone-run-asof="true" title="최근 RUN 신호의 별도 검증 종료시각입니다. 이전 누적시간·교체 기준 및 기존 측정 범위는 갱신되지 않았습니다.">최근 RUN 확인 ${escapeHtml(formatKstDateTimeDisplay(trackedRun.basis.observedAt))} · 누적 미반영</small>`
      : '';
    // Never draw a second counter under the compact overview card.
    const trackingLine = '';
    const previewLine = disputedLimestone && !trackedRun && preview?.previewOnly === true && ['running','stopped'].includes(preview.previewState)
      ? `<span class="all-overview-query-period" data-limestone-run-preview="true"><small>최근 RUN 확인 (누적 미반영)</small><strong>${escapeHtml(preview.previewState === 'running' ? 'RUN=1 · 기동' : 'RUN=0 · 정지')} · ${escapeHtml(formatKstDateTimeDisplay(preview.previewObservedAt))} · 구간 ${escapeHtml(Number(preview.previewHours).toFixed(1))}h</strong></span>`
      : '';
    const assessment = runtimeAssessment || allOverviewRuntimeAssessment(asset, view);
    if (assessment) return renderRuntimeAssessmentOverviewCard(asset, {
      assessment, view, position, replacement, severity, disputedLimestone, transition, maintenance, partialCoverage,
      preview: disputedLimestone && !trackedRun && preview?.previewOnly === true &&
        ["running", "stopped"].includes(preview.previewState) && typeof preview.previewObservedAt === "string" &&
        /(?:Z|[+-]\d{2}:\d{2})$/.test(preview.previewObservedAt) && Number.isFinite(Date.parse(preview.previewObservedAt))
        ? preview : null
    });
    const checkCard = typeof mechanicalCheckCard === "function" ? mechanicalCheckCard(asset, true) : "";
    return `<article class="all-overview-card-shell${view.state === "stopped" ? " is-stopped" : ""}${view.state === "running" ? " is-running" : ""}" data-overview-layout="compact" data-severity="${escapeHtml(severity)}">
      <button type="button" class="all-overview-card" data-asset-action="history" data-tag="${escapeHtml(asset.tagNumber)}"
        data-severity="${escapeHtml(severity)}" data-operation-state="${escapeHtml(overviewOperationState)}" data-operation-mode="${view.intermittent ? "intermittent" : "standard"}"${disputedLimestone ? ' data-limestone-display="previous-checkpoint"' : ''}
        aria-label="${escapeHtml(`${position} 이력 보기`)}">
        <span class="all-overview-card-head">
          <span class="all-overview-identity"><strong>${escapeHtml(position)}</strong><small>${escapeHtml(asset.tagNumber)}</small>${asset.limestoneAutoApply === true && asset.limestoneBasisReviewRequired === true ? '<small data-limestone-saved-basis="true" title="현재 저장된 교체 기준부터 실제 RUN을 계산합니다. 실제 교체 완료시각이 새로 확정된 것은 아닙니다.">저장된 교체 기준으로 계산</small>' : ''}${disputedLimestone ? '<small title="표시된 큰 숫자는 이전 저장 누적값이며, 최신 RUN 추적 누적과 합산하지 않았습니다. 정확한 V-Belt 교체시각 확인 후 재산정이 필요합니다.">이전 저장값 · 교체 기준 확인 필요</small>' : asset.limestoneSignalCandidate && !asset.dataParcRuntimeBasis ? `<small title="${escapeHtml(asset.limestoneSignalCandidate)} / RUN=1·0 신호 실측 확인 전">RUN 신호 확인 대기</small>` : ""}${latestRunAsOf}</span>
          <span class="all-overview-status-badges">
            ${view.intermittent ? '<span class="operation-mode-pill intermittent">간헐운전</span>' : ''}
            ${showOperationStateBadge ? `<span class="operation-pill ${escapeHtml(view.state)}">${escapeHtml(view.label)}</span>` : ''}
          </span>
        </span>
        <span class="all-overview-metrics">
          <span><small>${manualRuntime ? '수동 보정 누적' : partialCoverage?.rangeTracking ? '확인 구간 RUN 누적' : automaticReplacement ? asset.replacementAutoCycle.requiresRunRefresh === true ? '교체 자동반영' : '확인 구간 누적' : partialCoverage ? partialCoverage.automaticReplacement || partialCoverage.sourceReview || partialCoverage.registeredRuntimeRange ? '확인 구간 누적' : '일부 기간 RUN 누적' : disputedLimestone ? '이전 저장 누적' : '누적 기동시간'}</small><strong>${escapeHtml(view.runtime)}</strong></span>
          <span><small>${partialCoverage?.rolePriority ? '상위 보직 교체 기준' : partialCoverage?.replacementClockConfirmed ? '최근 V-Belt 교체' : partialCoverage?.registeredRuntimeRange ? 'RUN 조회기준' : automaticReplacement ? '교체 자동반영' : partialCoverage?.rangeTracking ? '교체일' : partialCoverage?.sourceReview ? '등록기준' : escapeHtml(cycleReferenceLabel(asset))}</small><strong>${escapeHtml(replacement)}</strong></span>
        </span>
        <span class="all-overview-query-period">
          <small>${manualRuntime ? "수동 보정 기준시각" : firstRunPeriod ? "RUN 누적 기간" : transition ? "V-Belt 누적 조회 기간" : "데이터 조회 기간"}</small>
          <strong>${escapeHtml(manualRuntime ? formatKstDateTimeDisplay(asset.runRuntime.measuredAt) : firstRunPeriod || allOverviewBasisText(view.basis))}</strong>
        </span>
        ${transition ? `<span class="all-overview-query-period" data-run-transition="true"><small>${escapeHtml(transition.label)}</small><strong>${escapeHtml(transition.period)}</strong></span>` : ""}
        ${maintenance ? `<span class="all-overview-query-period" data-stop-maintenance="true"><strong>${escapeHtml(maintenance)}</strong></span>` : ""}
        ${coverageStatus ? `<span class="all-overview-query-period" data-run-coverage="partial" data-run-basis-status="${escapeHtml(coverageStatus.key)}" title="${escapeHtml([partialCoverage.warning, gap].filter(Boolean).join(' · '))}"><strong>${escapeHtml(coverageStatus.label)}</strong></span>` : ""}
        ${trackingLine}
        ${previewLine}
      </button>
      <div class="overview-card-footer">${checkCard}<button type="button" class="overview-next-action" data-asset-action="history" data-tag="${escapeHtml(asset.tagNumber)}" aria-label="${escapeHtml(`${position} 이력 보기`)}"><span>이력 보기</span><span aria-hidden="true">→</span></button></div>
    </article>`;
  }

  function renderAllOverviewMissingCard(slot) {
    const position = slot.identityPending ? (slot.displayName || "축분 Blower") : formatCardPosition(slot);
    return `
      <article class="all-overview-card is-placeholder" data-severity="unknown" data-operation-state="unknown">
        <span class="all-overview-card-head">
          <span class="all-overview-identity"><strong>${escapeHtml(position)}</strong><small>TAG 확인 대기</small></span>
          <span class="operation-pill unknown">확인 필요</span>
        </span>
        <span class="all-overview-missing">정확한 TAG 확인 후 현황과 이력이 연결됩니다.</span>
      </article>`;
  }

  function renderAllOverviewDashboard(assets, missingSlots) {
    const assessmentEnabled = Boolean(window.BlowerRuntimeAssessment?.assess);
    if (assessmentEnabled) assets = assets.filter(asset => asset.enabled !== false && asset.enabled !== 0);
    const referenceObservedAt = assessmentEnabled ? allOverviewQueryStats().latest?.observedAt : null;
    const assessments = new Map(assessmentEnabled ? assets.map(asset =>
      [asset.tagNumber, allOverviewRuntimeAssessment(asset, allOverviewOperation(asset), referenceObservedAt)]) : []);
    const filteredAssets = assets.filter(asset => (state.statusFilter === "all" || displaySeverity(asset) === state.statusFilter) &&
      (!assessmentEnabled || matchesOverviewFilter(asset, assessments.get(asset.tagNumber))));
    const filteredMissing = ["all", "unknown"].includes(state.statusFilter) &&
      (!assessmentEnabled || ["all", "review", "measurement"].includes(state.overviewFilter || "all"))
      ? missingSlots.filter(slot => !assessmentEnabled || !state.overviewFilterType || slot.blowerType === state.overviewFilterType) : [];
    const types = state.data?.types || [];
    const operationViews = assets.map(allOverviewOperation);
    // Intermittent organic/manure Blowers have their own operating-mode bucket.
    // Their instantaneous RUN 1/0 end-state must not appear as a dashboard 기동중/정지중 status.
    const running = operationViews.filter(view => !view.intermittent && view.state === "running").length;
    const stopped = operationViews.filter(view => !view.intermittent && view.state === "stopped").length;
    const needsCheck = assets.filter((asset, index) =>
      (typeof commonRunCoverage === "function" && commonRunCoverage(asset)) ||
      ["unknown", "unconfirmed", "startup_pending"].includes(operationViews[index].state)
    ).length + missingSlots.length;
    const intermittentCount = assets.filter(asset => asset.blowerType === "organic_fuel" || asset.assetGroup === "manure").length;
    const replacementAlerts = assets.filter(asset => ["warning", "critical", "overdue"].includes(displaySeverity(asset))).length;
    const deferredCount = assets.filter(asset => displaySeverity(asset) === "deferred").length;
    let summary = `
      <section class="all-overview-summary" aria-label="전체 Blower 요약">
        <div><span>전체</span><strong>${(assets.length + missingSlots.length).toLocaleString("ko-KR")}대</strong></div>
        <div><span>현재 기동</span><strong>${running.toLocaleString("ko-KR")}대</strong></div>
        <div><span>현재 정지</span><strong>${stopped.toLocaleString("ko-KR")}대</strong></div>
        <div title="유기성 고형연료 및 축분 Blower처럼 운전 특성상 기동·정지를 반복하는 설비입니다. 간헐운전 대상은 현재 기동/정지 표시와 집계에서 제외합니다."><span>간헐운전 대상</span><strong>${intermittentCount.toLocaleString("ko-KR")}대</strong></div>
        <div><span>확인 필요</span><strong>${needsCheck.toLocaleString("ko-KR")}대</strong></div>
        <div><span>교체 알림</span><strong>${replacementAlerts.toLocaleString("ko-KR")}대</strong>${deferredCount ? `<small>교체 유예 ${deferredCount}대</small>` : ""}</div>
      </section>`;
    if (assessmentEnabled) {
      const counts = window.BlowerRuntimeAssessment.summarize([...assessments.values()]);
      const queryCount = assets.filter(asset => window.BlowerResolutionGuide?.currentQueryResult?.(asset, state.unifiedRefreshResults)).length;
      const filter = state.overviewFilter || "all";
      const summaryButton = (key, label, count, title = "") => `<button type="button" class="overview-count-filter${filter === key && !state.overviewFilterType ? " is-active" : ""}"
        data-overview-filter="${escapeHtml(key)}" aria-pressed="${filter === key && !state.overviewFilterType ? "true" : "false"}"${title ? ` title="${escapeHtml(title)}"` : ""}><span>${escapeHtml(label)}</span><strong>${count.toLocaleString("ko-KR")}대</strong></button>`;
      const reviewButtons = [["deferred", "교체 유예", deferredCount], ["basis", "교체 기준", counts.basisReview], ["range", "조회 구간", counts.rangeReview],
        ["measurement", "조회 필요", counts.measurementReview + missingSlots.length], ["query", "조회 결과 확인", queryCount],
        ["behind", "조회 시각 차이", counts.behind]]
        .filter(([key, , count]) => count > 0 || filter === key)
        .map(([key, label, count]) => `<button type="button" class="overview-review-filter${filter === key && !state.overviewFilterType ? " is-active" : ""}" data-overview-filter="${key}" aria-pressed="${filter === key && !state.overviewFilterType ? "true" : "false"}">${label}<strong>${count}대</strong></button>`).join("");
      const filteredNote = filter !== "all" || state.overviewFilterType
        ? `<span class="overview-filter-result">${filteredAssets.length + filteredMissing.length} / ${assets.length + missingSlots.length}대 표시</span>` : "";
      summary = `<section class="all-overview-summary is-assessed" aria-label="전체 Blower 요약 및 필터">
        ${summaryButton("all", "전체", counts.total + missingSlots.length)}
        ${summaryButton("running", "기동", counts.running, "각 카드의 RUN 확인 시각 기준입니다.")}
        ${summaryButton("stopped", "정지", counts.stopped, "각 카드의 RUN 확인 시각 기준입니다.")}
        ${summaryButton("intermittent", "간헐운전", counts.intermittent, "유기성·축분 Blower의 운전 특성입니다. 기동·정지 집계와 구분합니다.")}
        ${summaryButton("review", "확인 필요", counts.requiresReview + missingSlots.length, "교체 기준·조회 구간·측정 근거를 확인할 설비입니다. 조회 시각 차이는 별도로 표시합니다.")}
        ${summaryButton("alerts", "교체 알림", replacementAlerts)}
      </section><div class="overview-assessment-context"><div class="overview-review-filters">${reviewButtons}${filteredNote}</div><small>누적 반영 시각과 RUN 확인 시각이 다르면 카드에 따로 표시합니다.</small></div>`;
    }
    const unitGroupMeta = (item, blowerType) => {
      const groupKey = String(item?.assetGroup || item?.groupKey || "").trim().toLowerCase();
      const unitNo = String(item?.unitNo || "").trim().toLowerCase();
      if (groupKey === "manure") return { key: "manure", label: "축분", kind: "manure", rank: 30 };
      if (blowerType === "flyash_silo" || unitNo === "shared") {
        return { key: "shared", label: "1·2호기 공용", kind: "shared", rank: 40 };
      }
      if (unitNo === "1") return { key: "unit-1", label: "1호기", kind: "unit-1", rank: 10 };
      if (unitNo === "2") return { key: "unit-2", label: "2호기", kind: "unit-2", rank: 20 };
      return { key: "other", label: "기타", kind: "other", rank: 90 };
    };

    const groups = types.map(type => {
      const typeAssets = filteredAssets
        .filter(asset => asset.blowerType === type.key)
        .slice().sort((left, right) => compareAssetDisplayEntries({ kind: "asset", item: left }, { kind: "asset", item: right }));
      const typeMissing = filteredMissing.filter(slot => slot.blowerType === type.key);
      const total = typeAssets.length + typeMissing.length;
      if (!total) return "";

      const unitGroups = new Map();
      const addEntry = (kind, item) => {
        const meta = unitGroupMeta(item, type.key);
        if (!unitGroups.has(meta.key)) unitGroups.set(meta.key, { meta, entries: [] });
        unitGroups.get(meta.key).entries.push({ kind, item });
      };
      typeAssets.forEach(item => addEntry("asset", item));
      typeMissing.forEach(item => addEntry("missing", item));

      const unitPanels = [...unitGroups.values()]
        .sort((left, right) => left.meta.rank - right.meta.rank)
        .map(({ meta, entries }) => {
          entries.sort(compareAssetDisplayEntries);
          const cardCountClass = Math.max(1, Math.min(3, entries.length));
          return `
            <section class="all-overview-unit-panel" data-unit-kind="${escapeHtml(meta.kind)}">
              <header class="all-overview-unit-header">
                <strong>${escapeHtml(meta.label)}</strong>
                <span>${entries.length.toLocaleString("ko-KR")}대</span>
              </header>
              <div class="all-overview-unit-card-grid" data-card-count="${cardCountClass}">
                ${entries.map(entry => entry.kind === "asset"
                  ? renderAllOverviewCard(entry.item, assessments.get(entry.item.tagNumber))
                  : renderAllOverviewMissingCard(entry.item)).join("")}
              </div>
            </section>`;
        }).join("");

      const typeReviewCount = assessmentEnabled ? assets.filter(asset => asset.blowerType === type.key && assessments.get(asset.tagNumber)?.requiresReview).length
        + missingSlots.filter(slot => slot.blowerType === type.key).length : 0;
      const typeReviewButton = typeReviewCount ? `<button type="button" class="overview-group-review" data-overview-filter="review" data-overview-filter-type="${escapeHtml(type.key)}">확인 ${typeReviewCount}대</button>` : "";
      return `
        <section class="all-overview-group" data-overview-type="${escapeHtml(type.key)}">
          <header><h3>${escapeHtml(type.label)}</h3><span class="overview-group-count">${typeReviewButton}<span>${total.toLocaleString("ko-KR")}대</span></span></header>
          <div class="all-overview-unit-layout" data-unit-count="${unitGroups.size}">
            ${unitPanels}
          </div>
        </section>`;
    }).join("");
    const resolutionCenter = assessmentEnabled ? renderBlowerResolutionCenter(assets, assessments, missingSlots) : "";
    return `<div class="all-overview-dashboard${assessmentEnabled ? " has-runtime-assessment" : ""}">${summary}${resolutionCenter}${groups || '<div class="empty-state compact">선택한 상태의 Blower가 없습니다.</div>'}</div>`;
  }

  function allOverviewQueryStats() {
    const rows = (state.data?.assets || []).map(asset => {
      if (window.BlowerRuntimeAssessment && (asset.enabled === false || asset.enabled === 0 || overviewManualTimestamp(asset))) return null;
      const basis = getLatestDataParcRuntimeBasis(asset.tagNumber);
      const observedAt = String(basis?.observedAt || "").trim();
      const observedTime = Date.parse(observedAt);
      return Number.isFinite(observedTime) ? { asset, basis, observedAt, observedTime } : null;
    }).filter(Boolean);
    rows.sort((left, right) => left.observedTime - right.observedTime);
    return {
      queriedCount: rows.length,
      latestCount: rows.length ? rows.filter(row => row.observedTime === rows[rows.length - 1].observedTime).length : 0,
      latest: rows[rows.length - 1] || null,
      oldest: rows[0] || null
    };
  }

  /* BLOWER_QUERY_FEEDBACK_V1: one stable viewport status, details kept out of layout. */
  // Only accepted request IDs and their original cycle snapshots are retained.
  // No session token or runtime result is written to sessionStorage.
  function saveUnifiedRuntimeResume(value) {
    state.unifiedRuntimeResume = value;
    state.unifiedRuntimeResumeOwner = value ? getSessionToken() : "";
    try {
      const key = "gsShiftLog.blowerRuntimeResume.v4";
      const owner = String(state.data?.user?.employeeNo || "");
      if (!value) window.sessionStorage?.removeItem(key);
      else if (owner) window.sessionStorage?.setItem(key, JSON.stringify({ owner, checkpoint: value }));
    } catch (_) { /* The current tab can still resume if storage is unavailable. */ }
    if (elements.unifiedRefreshResume) elements.unifiedRefreshResume.hidden = !value;
  }
  function restoreUnifiedRuntimeResume() {
    const token = getSessionToken();
    if (state.unifiedRuntimeResume && state.unifiedRuntimeResumeOwner === token) return;
    state.unifiedRuntimeResume = null;
    state.unifiedRuntimeResumeOwner = "";
    try {
      const raw = window.sessionStorage?.getItem("gsShiftLog.blowerRuntimeResume.v4");
      if (!raw || raw.length > 131072 || !hasAuthenticatedWriteAccess()) return;
      const saved = JSON.parse(raw), value = saved?.checkpoint;
      const owner = String(state.data?.user?.employeeNo || "");
      if (!owner || saved.owner !== owner || value?.version !== 1 || !Array.isArray(value.tasks) ||
          !value.tasks.length || value.tasks.length > 27 || !Array.isArray(value.createdBatch?.results) ||
          value.createdBatch.results.length !== value.tasks.length ||
          value.tasks.some(task => !task?.snapshot?.tagNumber || !task.asset?.displayName)) return;
      // A stored success is never trusted: reread server status and use the
      // server's idempotent apply operation for every accepted request.
      saveUnifiedRuntimeResume({ ...value, outcomes: [] });
    } catch (_) {}
  }
  let unifiedFeedbackTimer = null;
  let unifiedFeedbackStartedAt = 0;
  function unifiedRefreshPhaseLabel(phase) {
    if (phase === "업무일지") return "교체 이력을 확인하고 있습니다";
    if (phase === "조회 계획") return "조회 기준을 확인하고 있습니다";
    if (phase === "DataPARC 일괄 조회") return "운전시간을 조회하고 있습니다";
    if (phase === "결과 확인") return "조회 결과를 확인하고 있습니다";
    return "필요한 자료를 준비하고 있습니다";
  }
  function setUnifiedRefreshPhase(phase) {
    state.unifiedRefreshPhase = phase;
    if (elements.blowerQueryProgress) elements.blowerQueryProgress.hidden = phase !== "업무일지";
    const label = unifiedRefreshPhaseLabel(phase);
    if (elements.blowerQueryPhase && elements.blowerQueryPhase.textContent !== label) elements.blowerQueryPhase.textContent = label;
    if (typeof renderInlineRefreshStatus === 'function') renderInlineRefreshStatus();
  }
  function renderUnifiedLogProgress(value) {
    state.unifiedRefreshLogCounts = {
      replacement: Math.max(0, Math.floor(Number(value?.scannedReplacementLogs) || 0)),
      operation: Math.max(0, Math.floor(Number(value?.scannedOperationLogs) || 0))
    };
    if (typeof renderInlineRefreshStatus === 'function') renderInlineRefreshStatus();
    if (!elements.blowerQueryProgress) return;
    const count = key => Math.max(0, Math.floor(Number(value?.[key]) || 0)).toLocaleString("ko-KR");
    elements.blowerQueryProgress.textContent = `교체 ${count("scannedReplacementLogs")}건 · 운전 ${count("scannedOperationLogs")}건 확인`;
  }
  function inlineRefreshResults() {
    const byTag = new Map();
    for (const item of state.unifiedRefreshResults || []) {
      if (item && typeof item.tagNumber === 'string' && item.tagNumber &&
          ['complete', 'failed', 'waiting', 'skipped'].includes(item.status)) byTag.set(item.tagNumber, item);
    }
    return [...byTag.values()];
  }
  function inlineRefreshKeptResult(result) {
    if (result?.recoveryMode === 'completion_window_zero') return false;
    if (result?.unchanged === true) return true;
    let replayed = false, applied = false;
    for (const item of Object.values(state.unifiedRefreshAppliedRequests || {})) {
      if (!item || item.previewOnly || item.certificateOnly || item.tagNumber !== result?.tagNumber) continue;
      replayed = replayed || item.replayed === true;
      applied = applied || item.applied === true;
    }
    return replayed && !applied;
  }
  function inlineRefreshApplied() {
    const byTag = new Map();
    for (const item of Object.values(state.unifiedRefreshAppliedRequests || {})) {
      if (!item || item.previewOnly || item.certificateOnly || !item.tagNumber) continue;
      const prior = byTag.get(item.tagNumber);
      byTag.set(item.tagNumber, { ...item, applied: item.applied === true || prior?.applied === true });
    }
    return [...byTag.values()].filter(item => item.applied === true).length;
  }
  function renderInlineRefreshStatus() {
    const host = elements.overviewRefreshInlineStatus;
    if (!host) return;
    host.hidden = false;
    const results = inlineRefreshResults();
    const target = Math.max(0, Math.floor(Number(state.unifiedRefreshProgressTarget) || 0));
    const applied = inlineRefreshApplied();
    const outcome = state.unifiedRefreshInlineOutcome || (state.unifiedRefreshBusy ? 'running' : 'idle');
    const running = state.unifiedRefreshBusy && outcome === 'running';
    let visual = running ? 'running' : outcome;
    let label = '조회 대기', count = '';
    const counts = {
      applied: results.filter(item => item.status === 'complete' && !inlineRefreshKeptResult(item) && !item.previewOnly && item.recoveryMode !== 'completion_window_zero').length,
      kept: results.filter(item => item.status === 'complete' && inlineRefreshKeptResult(item) && !item.previewOnly).length,
      preview: results.filter(item => item.status === 'complete' && item.previewOnly).length,
      certificate: results.filter(item => item.status === 'complete' && item.recoveryMode === 'completion_window_zero').length,
      waiting: results.filter(item => item.status === 'waiting').length,
      failed: results.filter(item => item.status === 'failed').length,
      skipped: results.filter(item => item.status === 'skipped').length
    };
    const missing = Math.max(0, target - results.length);
    if (running) {
      label = { '업무일지': '교체 이력 확인 중', '조회 계획': '조회 기준 확인 중',
        'DataPARC 일괄 조회': '운전시간 조회 중', '결과 확인': '결과 확인 중' }[state.unifiedRefreshPhase] || '조회 준비 중';
      // Batch calculations often finish together. A live denominator or zero
      // counter looks stalled even when the worker is active; show phase/time
      // only, and retain observations for the terminal factual result below.
      count = '';
    } else if (outcome !== 'idle' && state.unifiedRefreshRuntimePlanned === false) {
      // No runtime plan exists yet: these assets have not failed a RUN query.
      // Show source-analysis progress rather than inventing 27 missing results.
      label = state.unifiedRefreshPhase === '조회 계획' ? '조회 기준 확인 중단'
        : visual === 'failed' ? '교체 원문 확인 중단' : '교체 원문 확인 대기';
      const scanned = Math.max(0, Number(state.unifiedRefreshLogCounts?.replacement) ||
        Number(state.unifiedLogResume?.totals?.scannedReplacementLogs) || 0);
      count = `교체 원문 ${scanned.toLocaleString('ko-KR')}건 확인 · RUN 요청 전`;
    } else if (outcome !== 'idle') {
      const incomplete = counts.waiting + counts.failed + counts.skipped + missing;
      if (outcome === 'complete' && incomplete) visual = 'partial';
      label = visual === 'failed' ? (state.unifiedRefreshPhase === '결과 확인' && applied > 0
          ? '저장 반영 · 화면 갱신 실패' : '조회 중단')
        : counts.waiting ? '조회 결과 확인 대기' : visual === 'partial' ? '부분 완료'
        : target === 0 ? '조회 대상 없음' : '조회 완료';
      const parts = [];
      const reflected = Math.max(applied, counts.applied);
      if (reflected || !results.length) parts.push(`반영 ${reflected}대`);
      if (counts.kept) parts.push(`유지 ${counts.kept}대`);
      if (counts.preview) parts.push(`RUN 확인 ${counts.preview}대`);
      if (counts.certificate) parts.push(`근거 검증 ${counts.certificate}대${results.some(item => item.status === 'complete' && item.completionFollowupInitialRequestId) ? " · 기본 RUN 반영 후 검증 포함" : " · 반영 시각 유지"}`);
      if (counts.waiting) parts.push(`대기 ${counts.waiting}대`);
      if (counts.failed) parts.push(`실패 ${counts.failed}대`);
      if (counts.skipped) parts.push(`보류 ${counts.skipped}대`);
      if (missing) parts.push(`미확인 ${missing}대`);
      count = parts.join(' · ');
    }
    host.dataset.state = visual;
    if (elements.overviewRefreshProgressText && elements.overviewRefreshProgressText.textContent !== label) elements.overviewRefreshProgressText.textContent = label;
    if (elements.overviewRefreshCount) {
      if (elements.overviewRefreshCount.textContent !== count) elements.overviewRefreshCount.textContent = count;
      elements.overviewRefreshCount.hidden = !count;
    }
    if (elements.overviewRefreshElapsed) {
      const seconds = Math.max(0, Math.floor(Number(state.unifiedRefreshElapsedSeconds) || 0));
      elements.overviewRefreshElapsed.hidden = outcome === 'idle';
      elements.overviewRefreshElapsed.textContent = `경과 ${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
    }
  }
  function observeUnifiedRefreshStatuses(items) {
    try {
      const byId = new Map();
      for (const item of Array.isArray(items) ? items : []) {
        if (item && typeof item.id === 'string' && item.id &&
            ['pending', 'processing', 'complete', 'failed'].includes(item.status)) byId.set(item.id, item);
      }
      state.unifiedRefreshQueryStatuses = [...byId.values()];
      renderInlineRefreshStatus();
    } catch (_) { /* Presentation cannot invalidate a successful request. */ }
  }
  function observeUnifiedRefreshApply(options, result) {
    try {
      const body = options?.body, action = body?.action;
      if (!['dataparc_runtime_sync', 'limestone_run_track_apply', 'apply_role_priority_runtime_recovery', 'apply_completion_window_runtime_recovery'].includes(action) || result?.ok !== true ||
          typeof body.requestId !== 'string' || !body.requestId ||
          (result.requestId && result.requestId !== body.requestId) ||
          (result.applied !== true && result.replayed !== true) ||
          (action === 'apply_completion_window_runtime_recovery' && result.certificateOnly !== true)) return;
      const tagNumber = String(result.assetTag || result.tagNumber || '');
      if (!tagNumber) return;
      if (!state.unifiedRefreshAppliedRequests) state.unifiedRefreshAppliedRequests = Object.create(null);
      const prior = state.unifiedRefreshAppliedRequests[body.requestId];
      state.unifiedRefreshAppliedRequests[body.requestId] = {
        tagNumber, applied: prior?.applied === true || result.applied === true,
        replayed: result.replayed === true, previewOnly: action === 'limestone_run_track_apply',
        certificateOnly: action === 'apply_completion_window_runtime_recovery'
      };
      renderInlineRefreshStatus();
    } catch (_) { /* Presentation cannot turn a committed write into failure. */ }
  }

  function startUnifiedRefreshFeedback() {
    renderUnifiedLogProgress(null);
    if (unifiedFeedbackTimer !== null) window.clearInterval(unifiedFeedbackTimer);
    unifiedFeedbackStartedAt = performance.now();
    state.unifiedFeedbackDismissed = false;
    const tick = () => {
      const seconds = Math.max(0, Math.floor((performance.now() - unifiedFeedbackStartedAt) / 1000));
      if (elements.blowerQueryElapsed) elements.blowerQueryElapsed.textContent = `경과 ${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
      state.unifiedRefreshElapsedSeconds = seconds;
      if (elements.overviewRefreshElapsed) {
        elements.overviewRefreshElapsed.textContent = `경과 ${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
      }
    };
    tick();
    unifiedFeedbackTimer = window.setInterval(tick, 1000);
    if (elements.blowerQueryOverlay) elements.blowerQueryOverlay.hidden = true;
    document.body.classList.remove("blower-query-active");
    if (elements.unifiedRefreshDiagnostics) { elements.unifiedRefreshDiagnostics.hidden = true; elements.unifiedRefreshDiagnostics.open = false; }
    if (elements.unifiedRefreshDiagnosticText) elements.unifiedRefreshDiagnosticText.textContent = "";
    setUnifiedRefreshPhase("업무일지");
  }
  function dismissUnifiedRefreshFeedback() {
    state.unifiedFeedbackDismissed = true;
    if (elements.blowerQueryOverlay) elements.blowerQueryOverlay.hidden = true;
    document.body.classList.remove("blower-query-active");
    if (elements.unifiedRefreshStatus) elements.unifiedRefreshStatus.hidden = false;
    if (typeof renderInlineRefreshStatus === 'function') renderInlineRefreshStatus();
  }
  function finishUnifiedRefreshFeedback() {
    if (unifiedFeedbackTimer !== null) window.clearInterval(unifiedFeedbackTimer);
    unifiedFeedbackTimer = null;
    if (elements.blowerQueryOverlay) elements.blowerQueryOverlay.hidden = true;
    document.body.classList.remove("blower-query-active");
  }
  function renderUnifiedRefreshOutcome(status, message, details) {
    state.unifiedRefreshInlineOutcome = status;
    if (elements.unifiedRefreshText) elements.unifiedRefreshText.textContent = message;
    if (elements.unifiedRefreshStatus) { elements.unifiedRefreshStatus.hidden = false; elements.unifiedRefreshStatus.dataset.state = status; }
    if (elements.unifiedRefreshDiagnosticText) elements.unifiedRefreshDiagnosticText.textContent = String(details || "");
    if (elements.unifiedRefreshDiagnostics) { elements.unifiedRefreshDiagnostics.hidden = !details; elements.unifiedRefreshDiagnostics.open = status === 'failed' && Boolean(details); }
    if (typeof renderInlineRefreshStatus === 'function') renderInlineRefreshStatus();
  }
  async function initializeConfirmedManureRun(io, logResult) {
    if (logResult?.complete !== true) return null;
    const asset = (state.data?.assets || []).find(item => item.tagNumber === "204LMDF01AN001");
    if (!asset || asset.enabled === false || asset.enabled === 0 || asset.lastReplacementAt) return null;
    io.assertWritable();
    io.progress("축분 Blower 최초 기동 기준 확인 중");
    const result = await io.api({ method: "POST", body: { action: "initialize_manure_run", unifiedRefresh: true } });
    io.assertWritable();
    if (result?.ok !== true || result.tagNumber !== asset.tagNumber ||
        !["initialized", "already_initialized", "existing_cycle"].includes(result.disposition)) {
      throw new Error("축분 Blower 최초 기동 기준의 저장 결과를 확인하지 못했습니다. 새로고침 후 확인해 주세요.");
    }
    return result;
  }
  // A completed source scan can change ownership after the displayed cards
  // were loaded. Use the fully validated planning read for this run only;
  // never replace the display payload with the smaller planning projection.
  function createUnifiedRuntimeAssetResolver() {
    let planning = null;
    const displayedData = state.data, displayedAssets = displayedData?.assets || [];
    const displayed = new Map(displayedAssets.map(asset => [asset.tagNumber,
      { asset, fingerprint: JSON.stringify(asset) }]));
    return {
      adopt(assets) {
        planning = new Map(assets.map(asset => [asset.tagNumber, asset]));
      },
      current(tagNumber) {
        const current = (state.data?.assets || []).find(asset => asset.tagNumber === tagNumber) || null;
        if (!planning || state.data !== displayedData || state.data?.assets !== displayedAssets) return current;
        const baseline = displayed.get(tagNumber);
        // A later reload, edit or deletion wins over the captured plan. The
        // server still checks the request's exact cycle/revision at create/apply.
        if (!baseline || current !== baseline.asset || JSON.stringify(current) !== baseline.fingerprint) return current;
        return planning.get(tagNumber) || null;
      }
    };
  }
  async function readUnifiedRefreshPlan(core, io) {
    let cursor = "", snapshot = null;
    const deadline = Date.now() + 60000;
    const assets = [], seen = new Set();
    for (let pageIndex = 0; pageIndex < 64; pageIndex++) {
      const page = await core.readWithRetry(() => io.api({
        url: API_URL + "?action=refresh_state_page&limit=2&cursor=" + encodeURIComponent(cursor), timeoutMs: Math.max(1, Math.min(20000, deadline - Date.now()))
      }), io, "조회 기준 확인", { deadline });
      assertUnifiedRefreshWritable();
      if (!hasAuthenticatedWriteAccess(page)) {
        const error = new Error("로그인 또는 조회 권한이 변경되었습니다."); error.status = 403; throw error;
      }
      if (page?.ok !== true || page.version !== "blower-refresh-state-page-v1" ||
          !Array.isArray(page.assets) || page.assets.length > 2 || typeof page.done !== "boolean" ||
          !Number.isFinite(Date.parse(page.generatedAt || "")) ||
          page.assets.some(asset => !asset || typeof asset.tagNumber !== "string" || asset.tagNumber <= cursor ||
            typeof asset.hasUnverifiedDataParcHistory !== "boolean" || !Object.prototype.hasOwnProperty.call(asset, "dataParcRuntimeBasis")) ||
          page.assets.some((asset, i) => seen.has(asset.tagNumber) || (i > 0 && asset.tagNumber <= page.assets[i - 1].tagNumber)) ||
          (!page.done && (!page.assets.length || page.nextCursor !== page.assets.at(-1).tagNumber)) ||
          (page.done && page.nextCursor !== null)) {
        const error = new Error("최신 조회 기준을 확인할 수 없습니다. 새로고침 후 다시 조회해 주세요."); error.code = "INVALID_REFRESH_STATE"; throw error;
      }
      for (const asset of page.assets) { seen.add(asset.tagNumber); assets.push(asset); }
      if (page.done) { snapshot = { ...page, assets }; break; }
      cursor = page.nextCursor;
    }
    if (!snapshot) {
      const error = new Error("조회 기준의 이어보기 한도를 초과했습니다. 기존 값은 유지합니다."); error.code = "INVALID_REFRESH_STATE"; throw error;
    }
    // No cached browser basis may replace an explicitly empty server basis.
    const basis = new Map(snapshot.assets.map(asset => [asset.tagNumber, asset.dataParcRuntimeBasis]));
    const freshReplacement = asset => Boolean(core.freshReplacementQuery?.(asset, new Date(snapshot.generatedAt)));
    // V3-F: the three disputed Limestone assets may run a bounded, read-only
    // RUN probe even when the server does not trust their old cumulative basis.
    const isPreviewCandidate = asset => !freshReplacement(asset) && (typeof isLimestoneDisputedAsset === 'function'
      ? isLimestoneDisputedAsset(asset) : asset.blowerType === 'limestone' && asset.limestoneAutoApply !== true && asset.limestoneBasisConfirmed !== true && asset.limestoneRunDisputed !== false &&
        ['103HRJ01AN602', '203HRJ01AN601', '203HRJ01AN602'].includes(asset.tagNumber));
    // V3-G R2: Only held Limestone assets need the separate ledger read.
    // Do not inject this API call into the ordinary 24-asset refresh path:
    // it changes accepted-request timing and error/resume semantics.
    // When the held assets ARE present, fetch the fresh server-owned ledger
    // rather than trusting an old browser snapshot. Final apply still uses
    // the D1 compare-and-swap guard to prevent duplicate/overlapping RUN.
    let tracked = new Map(), ledgerWarning = '';
    if (snapshot.assets.some(isPreviewCandidate)) {
      try {
        const ledger = await core.readWithRetry(() => io.api({
          url: API_URL + '?action=limestone_run_tracking', timeoutMs: Math.max(1, Math.min(20000, deadline - Date.now()))
        }), io, '저장된 Limestone RUN 추적 기준 확인', { deadline });
        if (ledger?.ok !== true || ledger.version !== 'limestone-run-ledger-v1' ||
            !Array.isArray(ledger.items) || ledger.items.length > 3 ||
            ledger.items.some(item => !item || !['103HRJ01AN602','203HRJ01AN601','203HRJ01AN602'].includes(item.tagNumber)) ||
            new Set(ledger.items.map(item => item.tagNumber)).size !== ledger.items.length) {
          throw new Error('Limestone RUN 저장 기준을 검증할 수 없습니다. 기존 값은 유지합니다.');
        }
        tracked = new Map(ledger.items.map(item => [item.tagNumber, item]));
      } catch (cause) {
        // A Limestone-specific ledger outage must not stop the other
        // twenty-four already-protected runtime updates. Fail closed for
        // only those three assets, unless access/identity was revoked.
        if ([401, 403].includes(Number(cause?.status || 0)) ||
            cause?.code === 'WRITE_ACCESS_CHANGED' || cause?.code === 'READ_DEADLINE') throw cause;
        ledgerWarning = 'RUN 추적 저장 기준 확인 실패 · 기존 누적시간 유지 · 이번 조회 보류';
      }
    }
    const automaticSavedBaseline = asset => asset.blowerType === 'limestone' && asset.limestoneAutoApply === true &&
      ['103HRJ01AN602', '203HRJ01AN601', '203HRJ01AN602'].includes(asset.tagNumber);
    const blocked = snapshot.assets.filter(asset =>
      (asset.hasUnverifiedDataParcHistory && !isPreviewCandidate(asset) && !automaticSavedBaseline(asset) && !freshReplacement(asset)) ||
      (ledgerWarning && isPreviewCandidate(asset)));
    const planned = core.plan(snapshot.assets.filter(asset =>
      (!asset.hasUnverifiedDataParcHistory || isPreviewCandidate(asset) || automaticSavedBaseline(asset) || freshReplacement(asset)) &&
      !(ledgerWarning && isPreviewCandidate(asset))),
      new Date(snapshot.generatedAt), tag => basis.get(tag) || null,
      tag => tracked.get(tag) || null);
    planned.skipped.push(...blocked.map(asset => ({ tagNumber: asset.tagNumber,
      displayName: asset.displayName || asset.tagNumber, status: "skipped",
      message: ledgerWarning && isPreviewCandidate(asset) ? ledgerWarning :
        "기존 조회값 보호 · 증분 이어조회 기준 확인 필요 · 전체 재조회하지 않음" })));
    planned.targetCount += blocked.length;
    // Publish atomically only after every page, permission and plan guard passes.
    io.runtimePlanningAssets?.(snapshot.assets);
    return planned;
  }

  function updateOverviewRefreshProgress(percent = state.unifiedRefreshProgressPct, text = state.unifiedRefreshProgressText) {
    const numeric = Number(percent);
    const safe = Number.isFinite(numeric) ? Math.max(0, Math.min(100, Math.floor(numeric))) : 0;
    state.unifiedRefreshProgressPct = safe;
    state.unifiedRefreshProgressText = String(text || (state.unifiedRefreshBusy ? "통합조회 중" : "통합조회 대기"));
    if (elements.overviewRefreshPercent) { elements.overviewRefreshPercent.hidden = true; elements.overviewRefreshPercent.textContent = ""; }
    if (elements.overviewRefreshProgressTrack) {
      elements.overviewRefreshProgressTrack.setAttribute("aria-hidden", "true");
      for (const name of ["role", "aria-valuenow", "aria-valuemin", "aria-valuemax", "aria-valuetext"]) elements.overviewRefreshProgressTrack.removeAttribute(name);
    }
    if (elements.overviewRefreshProgressBar) elements.overviewRefreshProgressBar.style.width = "";
    if (typeof renderInlineRefreshStatus === 'function') renderInlineRefreshStatus();
    if (elements.overviewRefreshButtonLabel) {
      const buttonText = state.unifiedRefreshBusy ? "조회 중…" : "전체 최신화";
      if (elements.overviewRefreshButtonLabel.textContent !== buttonText) elements.overviewRefreshButtonLabel.textContent = buttonText;
    }
    if (elements.refreshButton) {
      elements.refreshButton.classList.toggle("is-spinning", state.unifiedRefreshBusy);
      elements.refreshButton.setAttribute("aria-label", state.unifiedRefreshBusy
        ? "전체 최신화 조회 중"
        : "전체 최신화");
      elements.refreshButton.title = state.unifiedRefreshBusy
        ? "Blower 조회 중"
        : "전체 Blower를 저장된 마지막 조회시각 이후부터 통합조회";
    }
  }

  function setOverviewRefreshProcessed(processed, target, text) {
    const safeTarget = Math.max(0, Number(target) || 0);
    const safeProcessed = Math.max(0, Math.min(safeTarget, Number(processed) || 0));
    state.unifiedRefreshProgressTarget = safeTarget;
    state.unifiedRefreshProgressProcessed = safeProcessed;
    const percent = safeTarget > 0 ? Math.floor((safeProcessed / safeTarget) * 100) : 0;
    updateOverviewRefreshProgress(percent, text || `${safeProcessed}/${safeTarget}대 처리`);
  }

  function renderOverviewRefreshPanel() {
    if (!elements.overviewRefreshPanel) return;
    const allMode = state.activeType === "all";
    elements.overviewRefreshPanel.hidden = !allMode;
    if (!allMode) return;

    const stats = allOverviewQueryStats();
    elements.overviewLatestQueryAt.textContent = stats.latest
      ? formatKstDateTimeDisplay(stats.latest.observedAt)
      : "조회 이력 없음";
    let detail = stats.queriedCount
      ? `저장된 조회 결과 ${stats.queriedCount.toLocaleString("ko-KR")}대 · 마지막 성공 이후를 이어 조회하고, 근거가 확인된 기준·누락 구간은 함께 보완합니다.`
      : "저장된 조회 결과가 없습니다. 등록 기준과 근거를 확인한 뒤 운전시간을 조회합니다.";
    if (stats.oldest && stats.latest && stats.latest.observedTime - stats.oldest.observedTime >= 60000) {
      detail += ` · 가장 오래된 조회 ${formatKstDateTimeDisplay(stats.oldest.observedAt)}`;
    }
    if (window.BlowerRuntimeAssessment && stats.queriedCount) {
      const earlier = stats.queriedCount - stats.latestCount;
      detail = `조회 이력 ${stats.queriedCount}대 · 같은 종료시각 ${stats.latestCount}대` +
        (earlier ? ` · 이전 조회 ${earlier}대 (${formatKstDateTimeDisplay(stats.oldest.observedAt)})` : " · 전체 시각 일치") +
        " · 전체 최신화는 이어조회와 근거가 확인된 기준·누락 구간 보완을 함께 실행합니다.";
    }
    const queryResults = (state.data?.assets || []).map(asset =>
      window.BlowerResolutionGuide?.currentQueryResult?.(asset, state.unifiedRefreshResults)).filter(Boolean);
    const failed = queryResults.filter(result => result.status === "failed").length;
    const waiting = queryResults.filter(result => result.status === "waiting").length;
    if (failed || waiting) detail += ` · 최근 조회 결과: ${[failed ? `미반영 ${failed}대` : "",
      waiting ? `확인 대기 ${waiting}대` : ""].filter(Boolean).join(" · ")} (조회 상세에서 확인)`;
    elements.overviewLatestQueryDetail.textContent = detail;
    updateOverviewRefreshProgress();
  }

  function renderAssets() {
    const activeAssets = getActiveAssets();
    const assets = state.activeType === "all" && window.BlowerRuntimeAssessment
      ? activeAssets.filter(asset => asset.enabled !== false && asset.enabled !== 0) : activeAssets;
    const missingSlots = getActiveMissingSlots();
    const setting = getActiveSetting();
    const html = state.activeType === "all"
      ? renderAllOverviewDashboard(assets, missingSlots)
      : buildAssetSectionsHtml(assets, missingSlots, setting, state.statusFilter);

    const total = assets.length + missingSlots.length;
    const overviewFiltered = state.activeType === "all" && window.BlowerRuntimeAssessment &&
      (state.overviewFilter !== "all" || state.overviewFilterType);
    const visible = overviewFiltered
      ? assets.filter(asset => matchesOverviewFilter(asset, allOverviewRuntimeAssessment(asset))).length +
        (["all", "review", "measurement"].includes(state.overviewFilter) ? missingSlots.filter(slot =>
          !state.overviewFilterType || slot.blowerType === state.overviewFilterType).length : 0)
      : state.statusFilter === "all"
      ? total
      : assets.filter(asset => displaySeverity(asset) === state.statusFilter).length
        + (state.statusFilter === "unknown" ? missingSlots.length : 0);

    elements.visibleAssetCount.hidden = state.statusFilter === "all" && !overviewFiltered;
    elements.visibleAssetCount.textContent = state.statusFilter === "all" && !overviewFiltered
      ? ""
      : `${visible.toLocaleString("ko-KR")} / ${total.toLocaleString("ko-KR")}대`;
    elements.assetGroups.innerHTML = html || `
      <div class="empty-state compact">선택한 상태의 Blower가 없습니다.</div>
    `;
    state.assetsDrawnLocked = state.busy || state.unifiedRefreshBusy;
  }

  function readAveragePeriod() {
    let saved = null;
    try {
      saved = JSON.parse(localStorage.getItem(AVERAGE_PERIOD_STORAGE_KEY) || "null");
    } catch {
      saved = null;
    }

    const value = Math.max(1, Math.min(120, Number(saved?.value || elements.averagePeriodValue?.value || 12) || 12));
    const unit = saved?.unit === "years" ? "years" : "months";
    return { value: Math.round(value), unit };
  }

  function applySavedAveragePeriod() {
    if (!elements.averagePeriodValue || !elements.averagePeriodUnit) return;
    const period = readAveragePeriod();
    elements.averagePeriodValue.value = String(period.value);
    elements.averagePeriodUnit.value = period.unit;
  }

  function saveAveragePeriod() {
    if (!elements.averagePeriodValue || !elements.averagePeriodUnit) return;
    const value = Math.max(1, Math.min(120, Number(elements.averagePeriodValue.value) || 1));
    const unit = elements.averagePeriodUnit.value === "years" ? "years" : "months";
    elements.averagePeriodValue.value = String(Math.round(value));
    localStorage.setItem(AVERAGE_PERIOD_STORAGE_KEY, JSON.stringify({ value: Math.round(value), unit }));
  }

  function getAverageWindowStart(period) {
    const start = new Date();
    if (period.unit === "years") {
      start.setFullYear(start.getFullYear() - period.value);
    } else {
      start.setMonth(start.getMonth() - period.value);
    }
    return start;
  }

  // 같은 교체를 직접 등록과 업무일지 자동 등록으로 두 번 적은 것은 한 번으로 센다.
  // 이 통계에만 쓰며 저장된 이력·교체 기준·누적시간은 바꾸지 않는다.
  function mergeRepeatedReplacements(replacements) {
    const kstDay = date => Math.floor((date.getTime() + 9 * 3600000) / 86400000);
    const merged = [];
    for (const item of replacements) {
      const day = kstDay(item.parsed), same = merged.at(-1);
      if (same && day - same.firstDay <= 1) {
        same.event = item.event;
        same.parsed = item.parsed;
        same.repeats += 1;
      } else merged.push({ event: item.event, parsed: item.parsed, firstDay: day, repeats: 0 });
    }
    return merged;
  }

  function buildReplacementIntervals() {
    const period = readAveragePeriod();
    const windowStart = getAverageWindowStart(period);
    const now = new Date();
    const grouped = new Map();

    for (const event of getVisibleEvents()) {
      if (event.blowerType !== state.activeType || event.eventType !== "replacement") continue;
      const parsed = new Date(event.eventDate);
      if (Number.isNaN(parsed.getTime())) continue;
      if (!grouped.has(event.tagNumber)) grouped.set(event.tagNumber, []);
      grouped.get(event.tagNumber).push({ event, parsed });
    }

    const intervals = [];
    const perAsset = new Map();
    let repeatedCount = 0;

    for (const [tagNumber, recorded] of grouped.entries()) {
      recorded.sort((a, b) => a.parsed - b.parsed);
      const replacements = mergeRepeatedReplacements(recorded);
      repeatedCount += replacements.reduce((sum, item) =>
        sum + (item.parsed >= windowStart && item.parsed <= now ? item.repeats : 0), 0);
      for (let index = 1; index < replacements.length; index += 1) {
        const previous = replacements[index - 1];
        const current = replacements[index];
        if (current.parsed < windowStart || current.parsed > now) continue;
        const days = (current.parsed.getTime() - previous.parsed.getTime()) / 86400000;
        if (!(days > 0 && days < 3650)) continue;

        const item = {
          tagNumber,
          days,
          from: previous.event.eventDate,
          to: current.event.eventDate
        };
        intervals.push(item);
        if (!perAsset.has(tagNumber)) perAsset.set(tagNumber, []);
        perAsset.get(tagNumber).push(item);
      }
    }

    return { period, windowStart, intervals, perAsset, repeatedCount };
  }

  function averageOf(values) {
    if (!values.length) return null;
    return values.reduce((sum, value) => sum + value, 0) / values.length;
  }

  function formatAverageDays(value) {
    return Number.isFinite(value)
      ? `${value.toLocaleString("ko-KR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}일`
      : "-";
  }

  function renderAverageStats() {
    if (!elements.averageHeadline || !elements.averageMetrics || !elements.averageAssets) return;
    if (state.activeType === "all") {
      elements.averagePanel.hidden = true;
      return;
    }

    const { period, intervals, perAsset, repeatedCount } = buildReplacementIntervals();
    const periodLabel = `최근 ${period.value}${period.unit === "years" ? "년" : "개월"}`;
    if (elements.averageSubline) {
      elements.averageSubline.textContent = "등록된 V-Belt 교체일 사이의 달력 일수입니다. 이력에 빠진 교체가 있으면 실제와 다를 수 있습니다." +
        (repeatedCount ? ` 하루 안에 두 번 적힌 교체 ${repeatedCount}건은 한 번으로 셌습니다.` : "");
    }
    const days = intervals.map(item => item.days);
    const average = averageOf(days);

    if (!days.length) {
      elements.averagePanel.hidden = true;
      elements.averageHeadline.textContent = `${periodLabel} · 계산 가능한 연속 교체 이력 없음`;
      elements.averageMetrics.innerHTML = `
        <div class="average-metric"><span>평균</span><strong>-</strong></div>
        <div class="average-metric"><span>표본</span><strong>0회</strong></div>
        <div class="average-metric"><span>최단</span><strong>-</strong></div>
        <div class="average-metric"><span>최장</span><strong>-</strong></div>
      `;
    } else {
      elements.averagePanel.hidden = false;
      elements.averageHeadline.textContent = `${periodLabel} · 평균 ${formatAverageDays(average)}`;
      elements.averageMetrics.innerHTML = `
        <div class="average-metric primary"><span>평균 V-Belt 교체주기</span><strong>${escapeHtml(formatAverageDays(average))}</strong></div>
        <div class="average-metric"><span>표본</span><strong>${days.length.toLocaleString("ko-KR")}회</strong></div>
        <div class="average-metric"><span>최단</span><strong>${escapeHtml(formatAverageDays(Math.min(...days)))}</strong></div>
        <div class="average-metric"><span>최장</span><strong>${escapeHtml(formatAverageDays(Math.max(...days)))}</strong></div>
      `;
    }

    const assets = getActiveAssets()
      .slice()
      .sort((a, b) => Number(a.sortOrder) - Number(b.sortOrder));

    elements.averageAssets.innerHTML = assets
      .map(asset => {
        const assetIntervals = perAsset.get(asset.tagNumber) || [];
        const assetAverage = averageOf(assetIntervals.map(item => item.days));
        return `
          <div class="average-asset-row">
            <span><strong>${escapeHtml(asset.unitNo === "shared" ? "공용" : `#${asset.unitNo}호기`)} ${escapeHtml(asset.positionLabel)}</strong><small>${escapeHtml(asset.tagNumber)}</small></span>
            <strong>${escapeHtml(formatAverageDays(assetAverage))}</strong>
            <em>${assetIntervals.length}회</em>
          </div>
        `;
      })
      .join("");
  }

  function historySourceLabel(event) {
    if (event?.sourceType === "limestone_basis_confirmed") return "교체 기준 확인";
    return evidenceSourceMeta(event).label;
  }

  function historyEventDateDisplay(event) {
    if (event?.replacementAutoV3 === true && event.eventType === "replacement") {
      return event.sourceTimePrecision === "day"
        ? `${formatDate(event.eventDate)} · 완료 시각 미기록`
        : formatKstDateTimeDisplay(event.eventDate);
    }
    return ["startup", "operation_start", "operation_stop", "runtime_correction"].includes(event?.eventType)
      ? formatKstDateTimeDisplay(event.eventDate) : formatDate(event.eventDate);
  }

  function historyRuntimeLabel(event) {
    if (window.BlowerUnifiedRefresh?.fbheSealRunAsset({ tagNumber: event?.tagNumber })) {
      try { if (JSON.parse(event.sourceText || "{}").requiresRunRefresh) return "RUN 재조회 필요"; } catch { /* plain text */ }
    }
    if (isShiftLogEvent(event)) {
      return Number(event.runtimeHours) > 0
        ? `약 ${formatHours(event.runtimeHours)}`
        : "-";
    }

    return formatHours(event.runtimeHours);
  }

  function displayEventContent(event) {
    if (event?.sourceType === "dataparc_runtime") {
      try {
        const source = JSON.parse(String(event.sourceText || ""));
        const startAt = String(source?.startAt || "").trim();
        const observedAt = String(source?.observedAt || source?.endAt || "").trim();
        if (startAt && observedAt && Number.isFinite(Date.parse(startAt)) && Number.isFinite(Date.parse(observedAt))) {
          const runtimeHours = Number(event.runtimeHours);
          return `조회 ${formatKstDateTimeDisplay(startAt)} ~ ${formatKstDateTimeDisplay(observedAt)}${Number.isFinite(runtimeHours) && runtimeHours >= 0 ? ` · 누적 ${formatDaysHours(runtimeHours)}` : ""}`;
        }
      } catch {
      }
      // Keep older notes readable when their structured source is unavailable.
      return String(event.note || "DataPARC 운전시간 조회").replace(
        /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})/g,
        instant => Number.isFinite(Date.parse(instant)) ? formatKstDateTimeDisplay(instant) : instant
      );
    }

    if (event?.eventType !== "replacement") {
      return event?.note || event?.sourceText || "-";
    }

    const evidence = fullEvidenceText(event);
    if (evidence) return evidence;
    return emptyEvidenceMessage(event);
  }

  function renderHistory() {
    const filter = elements.historyFilter?.value || "replacement";
    const events = getVisibleEvents().filter(event => {
      if (state.activeType !== "all" && event.blowerType !== state.activeType) return false;
      return filter === "all" ||
        event.eventType === filter ||
        (filter === "operation" && ["operation_start", "operation_stop"].includes(event.eventType));
    });

    elements.historyEmpty.hidden = events.length > 0;
    elements.historyEmpty.textContent = shouldHideAutomaticData()
      ? "초기 재구성 완료 전에는 수동 등록 이력만 표시합니다."
      : filter === "all" ? "등록된 이력이 없습니다."
      : "이 종류의 이력이 없습니다. 위에서 '전체 관리 이력'을 고르면 다른 기록을 볼 수 있습니다.";
    const renderHistoryRow = event => `
        <tr>
          <td>${escapeHtml(typeof historyEventDateDisplay === "function" ? historyEventDateDisplay(event) : ["startup", "operation_start", "operation_stop", "runtime_correction"].includes(event.eventType) ? formatKstDateTimeDisplay(event.eventDate) : formatDate(event.eventDate))}</td>
          <td>
            <strong>${escapeHtml(event.displayName || event.positionLabel)}</strong><br>
            <span class="history-tag">${escapeHtml(event.tagNumber)}</span>
          </td>
          <td><span class="event-badge ${escapeHtml(event.eventType)}">${escapeHtml(eventLabel(event.eventType))}</span></td>
          <td>${escapeHtml(historyRuntimeLabel(event))}</td>
          <td>${escapeHtml(event.issueType || "-")}</td>
          <td>${escapeHtml(event.actionType || "-")}</td>
          <td>${escapeHtml(displayEventContent(event))}</td>
          <td>${escapeHtml(historySourceLabel(event))}${event.createdByName ? `<br><small>${escapeHtml(event.createdByName)}</small>` : ""}</td>
        </tr>
      `;
    elements.historyBody.innerHTML = typeof window.BlowerHistoryTimeline?.renderHistoryTable === "function"
      ? window.BlowerHistoryTimeline.renderHistoryTable(events, { renderRow: renderHistoryRow, formatDateTime: formatKstDateTimeDisplay, columnCount: 8 })
      : events.map(renderHistoryRow).join("");
  }

  function openAssetHistory(tagNumber) {
    const asset = findAsset(tagNumber);
    if (!asset || !elements.historyDialog) return;

    state.historyAssetTag = tagNumber;
    state.historyDrawnLocked = state.busy || state.unifiedRefreshBusy || state.dataparcRuntimeBusy;
    const partialCoverage = commonRunCoverage(asset);
    const overviewView = allOverviewOperation(asset);
    const runtimeAssessment = allOverviewRuntimeAssessment(asset, overviewView);
    const resolutionGuide = blowerResolutionGuide(asset, runtimeAssessment);
    const savedCoverageStatus = compactRunCoverageStatus(partialCoverage);
    const differentCoverageAssessment = Boolean(runtimeAssessment && partialCoverage &&
      (!runtimeAssessment.requiresReview || runtimeAssessment.reasonKey !== savedCoverageStatus?.key));
    const severity = displaySeverity(asset);
    const awaitingBackfill = isAssetAwaitingBackfill(asset);
    const cycleStartState = String(asset.cycleStartState || "legacy");
    const startupPending = cycleStartState === "pending" &&
      !(asset.tagNumber === "203HRJ01AN601" && String(asset.cycleStartRevision || "").startsWith("lime2a-first-run-v1:")) &&
      !(asset.tagNumber === "103HRJ01AN602" && String(asset.cycleStartRevision || "").startsWith("lime1b-first-run-v1:"));
    const actualStarted = cycleStartState === "started" && Boolean(asset.cycleStartedAt);
    const events = getAssetEvents(tagNumber)
      .filter(event => ["replacement", "startup", "operation_start", "operation_stop", "runtime_correction", "problem", "basis_confirmation", "cycle_source_reconcile"].includes(event.eventType));
    const latestRuntimeEvent = latestExplicitRuntimeEvent(asset);
    const runView = window.BlowerUnifiedRefresh?.fbheSealRunView(asset, getLatestDataParcRuntimeBasis(tagNumber));
    const trackedRun = verifiedLimestoneRunDisplay(asset);
    const disputedLimestone = typeof isLimestoneDisputedAsset === 'function' ? isLimestoneDisputedAsset(asset) : asset?.blowerType === 'limestone' && asset.limestoneAutoApply !== true && asset.limestoneBasisConfirmed !== true && typeof LIMESTONE_DISPUTED_RUN_TAGS !== 'undefined' && LIMESTONE_DISPUTED_RUN_TAGS.has(String(asset.tagNumber || ''));

    elements.historyDialogTitle.textContent = `${asset.positionLabel} 이력`;
    elements.historyDialogAsset.textContent = `${asset.displayName} · ${asset.tagNumber}`;
    elements.historyCycleSummary.innerHTML = asset.lastReplacementAt && !awaitingBackfill
      ? `
        <span class="status-pill ${escapeHtml(severity)}">${escapeHtml(severityLabel(severity))}</span>
        <div><span>${partialCoverage?.rolePriority ? "상위 보직 교체 기준" : partialCoverage?.replacementClockConfirmed ? "최근 V-Belt 교체" : partialCoverage?.registeredRuntimeRange ? "RUN 조회기준" : runView?.automaticReplacement ? "교체 자동반영" : partialCoverage?.rangeTracking ? "교체일 · 완료 시각 미기록" : partialCoverage?.sourceReview ? "등록기준 · 교체 기준 확인 필요" : escapeHtml(cycleReferenceLabel(asset))}</span><strong>${escapeHtml(cycleReferenceDisplay(asset))}</strong></div>
        ${runView ? `<div><span>확인 상태</span><strong>${escapeHtml(runView.stateLabel)}</strong></div>` : asset.runtimeAccumulationMode === "measured_only" || asset.blowerType === "organic_fuel" ? "" : `<div><span>현재 운전상태</span><strong>${startupPending ? "기동 대기" : asset.cycleRuntimeState === "unknown" ? "확인 필요" : asset.isRunning ? "기동중" : "정지중"}</strong></div>`}
        <div><span>${partialCoverage ? partialCoverage.rangeTracking ? "확인 구간 RUN 누적" : partialCoverage.automaticReplacement || partialCoverage.sourceReview || partialCoverage.registeredRuntimeRange ? "확인 구간 누적" : "일부 기간 RUN 누적" : disputedLimestone ? "이전 저장 누적" : runView || asset.blowerType === "organic_fuel" ? "누적 기동시간" : "누적 운전시간"}</span><strong>${partialCoverage ? escapeHtml(partialCoverage.runtime) : disputedLimestone ? escapeHtml(allOverviewOperation(asset).runtime) : runView ? escapeHtml(runView.primary) : startupPending ? "0시간" : asset.cycleRuntimeState === "unknown" || asset.measurementRequired ? "최신화 필요" : escapeHtml(formatDaysHours(asset.cycleElapsedHours))}</strong></div>
      `
      : awaitingBackfill
        ? `
        <span class="status-pill unknown">재구성 대기</span>
        <div class="history-unknown"><strong>자동 이력을 다시 확인하고 있습니다.</strong><span>재구성 완료 후 확정된 교체일과 경과시간을 표시합니다.</span></div>
      `
        : `
        <span class="status-pill unknown">교체일 미확인</span>
        <div class="history-unknown"><strong>확정된 V-Belt 교체 이력이 없습니다.</strong><span>검토 대기 후보를 확인하거나 최초 이력을 직접 등록해 주세요.</span></div>
      `;

    if (runtimeAssessment && asset.lastReplacementAt && !awaitingBackfill) {
      const manualAt = overviewManualTimestamp(asset);
      const period = manualAt ? formatKstDateTimeDisplay(manualAt)
        : runtimeAssessment.coverage.startAt && runtimeAssessment.coverage.observedAt
          ? `${formatKstDateTimeDisplay(runtimeAssessment.coverage.startAt)} → ${formatKstDateTimeDisplay(runtimeAssessment.coverage.observedAt)}` : "조회 이력 없음";
      const operation = runtimeAssessment.operation;
      const stateLabel = operation.state === "running" ? "기동중" : operation.state === "stopped" ? "정지중" : "미확인";
      const operationText = `${manualAt ? "기록 상태" : "최근 RUN 상태"} ${stateLabel}` +
        (operation.observedAt ? ` · ${formatKstDateTimeDisplay(operation.observedAt)}` : "") +
        (overviewSeparateRunObservedAt(runtimeAssessment) ? " · 누적 미반영" : "");
      const runtimeText = runtimeAssessment.hours === null ? "조회 대기"
        : `${runtimeAssessment.hours.toLocaleString("ko-KR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}시간`;
      const policyAlert = ["warning", "critical", "overdue"].includes(severity);
      elements.historyCycleSummary.innerHTML = `
        <span class="status-pill ${runtimeAssessment.requiresReview ? "runtime_unknown" : policyAlert ? escapeHtml(severity) : "unset"}" data-runtime-assessment="${escapeHtml(runtimeAssessment.scope)}">${escapeHtml(runtimeAssessment.reasonLabel || (policyAlert ? severityLabel(severity) : runtimeAssessment.scopeLabel))}</span>
        <div><span>${(window.BlowerUnifiedRefresh?.verifiedCompletionWindow?.(asset) || (window.BlowerUnifiedRefresh?.verifiedFbhe1bStandby?.(asset) || window.BlowerUnifiedRefresh?.verifiedFbhe2cStandby?.(asset) || window.BlowerUnifiedRefresh?.verifiedFbhe1aRuntime?.(asset))) || (window.BlowerUnifiedRefresh?.verifiedLimestone2aFirstRun?.(asset) || window.BlowerUnifiedRefresh?.verifiedLimestone1bFirstRun?.(asset)) ? "교체일 · 완료시각 미기록" : isInitialStartupBasis(asset) ? "최초 기동" : partialCoverage?.registeredRuntimeRange ? "조회 기준" : "교체 기준"}</span><strong>${escapeHtml(cycleReferenceDisplay(asset))}</strong></div>
        <div><span>누적 범위</span><strong>${escapeHtml(runtimeAssessment.scopeLabel)}</strong></div>
        <div><span>누적 운전시간</span><strong>${escapeHtml(runtimeText)}</strong></div>
        <div class="run-history-note" data-runtime-assessment-period="true"><strong>${manualAt ? "보정 시각" : "데이터 조회 기간"}</strong><small>${escapeHtml(period)}</small><span>${escapeHtml(operationText)}</span>${runtimeAssessment.freshness.state === "behind" ? '<span>다른 설비의 최신 조회와 반영 시각이 다릅니다.</span>' : ""}</div>`;
    }
    const legacyHours = asset.runRuntime?.legacyStoredHours;
    const runSourceMessage = differentCoverageAssessment ? runtimeAssessment.reasonLabel || "현재 누적의 측정 근거입니다."
      : partialCoverage?.replacementClockConfirmed ? partialCoverage.warning : runView?.message;
    const runSourceNote = runView && asset.lastReplacementAt
      ? `<div class="run-history-note"><strong>${escapeHtml(runView.sourceLabel)}</strong>${runView.automaticReplacement ? `<small>${escapeHtml(replacementAutoDateText(asset))}</small>` : runView.basis ? `<small>${escapeHtml(formatKstDateTimeDisplay(runView.basis.startAt))} → ${escapeHtml(formatKstDateTimeDisplay(runView.basis.observedAt))}</small>` : runView.manual ? `<small>${escapeHtml(formatKstDateTimeDisplay(runView.measuredAt))} 기준</small>` : ""}<span>${escapeHtml(runSourceMessage)}</span>${!runView.verified && !runView.pending && !runView.partial && Number.isFinite(legacyHours) ? `<small>기존 저장값 ${Number(legacyHours).toLocaleString("ko-KR", { maximumFractionDigits: 1 })}시간은 RUN 확인값이 아닙니다. 원본 이력과 변경 기록은 보존됩니다.</small>` : ""}</div>` : "";
    elements.historyCycleSummary.innerHTML += renderCompletionWindowProof(asset);
    elements.historyCycleSummary.innerHTML += renderBlowerResolutionHistoryGuide(resolutionGuide);
    if (partialCoverage) {
      const notice = commonRunCoverageNotice(partialCoverage) + (resolutionGuide ? runSourceNote : "");
      elements.historyCycleSummary.innerHTML += differentCoverageAssessment || resolutionGuide
        ? `<details class="runtime-source-details"><summary>기존 저장 구간 정보</summary><small>저장된 조회 기준과 검토 정보를 보존합니다. 현재 누적 범위는 상단의 측정 근거를 기준으로 표시합니다.</small>${notice}</details>`
        : notice;
    }
    const transition = verifiedRunTransition(asset, runView?.basis || getLatestDataParcRuntimeBasis(asset.tagNumber));
    const maintenance = stopMaintenanceText(asset);
    const firstRunBasis = sealPotFirstRunBasis(asset);
    const firstRunPeriod = sealPotFirstRunPeriod(asset, firstRunBasis);
    if (firstRunPeriod) {
      elements.historyCycleSummary.innerHTML += `<div class="run-history-note"><strong>확인된 기동부터 RUN 누적</strong><small>${escapeHtml(firstRunPeriod)}</small><small>검증 조회 기간 ${escapeHtml(allOverviewBasisText(firstRunBasis))}</small></div>`;
    } else if (firstRunBasis && !resolutionGuide && hasAuthenticatedWriteAccess() && !isMobileMonitoringView()) {
      elements.historyCycleSummary.innerHTML += `<div class="run-history-note"><strong>실제 기동 기준 확인</strong><small>5월 11일 00:00부터 RUN 신호를 다시 읽습니다. 앞 구간이 정지이고 첫 기동이 확인되면 새 기준으로 저장합니다.</small><button type="button" class="button" data-mobile-write data-history-action="seal_pot_first_run" ${state.busy || state.unifiedRefreshBusy || state.dataparcRuntimeBusy ? "disabled" : ""}>실제 기동 기준 확인</button></div>`;
    }
    if (transition) elements.historyCycleSummary.innerHTML += `<div class="run-history-note" data-run-transition="true"><strong>${escapeHtml(transition.label)}</strong><small>${escapeHtml(transition.period)}</small></div>`;
    if (maintenance) elements.historyCycleSummary.innerHTML += `<div class="run-history-note" data-stop-maintenance="true"><strong>${escapeHtml(maintenance)}</strong></div>`;
    const selectedBasisRecovery = rolePriorityRecoveryProof(asset);
    if (selectedBasisRecovery && !resolutionGuide && hasAuthenticatedWriteAccess() && !isMobileMonitoringView()) {
      elements.historyCycleSummary.innerHTML += `<div class="run-history-note" data-selected-basis-recovery="true"><strong>선택한 교체시각으로 다시 계산 가능</strong><small>${escapeHtml(formatKstDateTimeDisplay(selectedBasisRecovery.startAt))}부터 RUN을 다시 측정합니다. 근거와 결과가 검증되면 교체 기준과 누적시간을 함께 갱신합니다.</small><button type="button" class="button" data-mobile-write data-history-action="selected_basis_recovery" ${state.busy || state.unifiedRefreshBusy || state.dataparcRuntimeBusy || state.backfillRunning ? "disabled" : ""}>선택 기준으로 다시 계산</button></div>`;
    }
    if (!resolutionGuide && confirmedGapRecoveryProof(asset) && hasAuthenticatedWriteAccess() && !isMobileMonitoringView()) {
      elements.historyCycleSummary.innerHTML += `<div class="run-history-note" data-confirmed-gap-recovery="true"><strong>확정된 교체시각부터 보완 조회 가능</strong><small>교체시각부터 현재까지 RUN을 다시 측정합니다. 성공하면 새 측정값으로 갱신하며 기존 조회 이력은 남습니다.</small><button type="button" class="button" data-mobile-write data-history-action="confirmed_gap_recovery" ${state.busy || state.unifiedRefreshBusy || state.dataparcRuntimeBusy ? "disabled" : ""}>누적 구간 보완 조회</button></div>`;
    }
    if (trackedRun) {
      const originalHours = Number(asset.cycleElapsedHours);
      elements.historyCycleSummary.innerHTML += `<div class="run-history-note" data-limestone-run-audit="true">
        <strong>DataPARC RUN 검증구간 누적: ${escapeHtml(trackedRun.runtime)}</strong>
        <small>${escapeHtml(allOverviewBasisText(trackedRun.basis))} · ${escapeHtml(String(trackedRun.source.segmentCount))}개 저장 구간</small>
        <span>기존 V-Belt 이력 누적: ${Number.isFinite(originalHours) && originalHours >= 0 ? escapeHtml(`${originalHours.toLocaleString('ko-KR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}시간`) : '확인 필요'} (별도 보존)</span>
        <small>기존 V-Belt 누적은 최신 검증 RUN 누적과 서로 다른 기간·기준의 기록입니다. 실제 교체시각과 미조회 구간을 확인하기 전까지 합산하거나 전체 누적시간으로 확정하지 않습니다. 주기 사용률과 교체 알림에도 합산값을 사용하지 않습니다.</small>
      </div>`;
    }
    if (!(resolutionGuide && partialCoverage)) elements.historyCycleSummary.innerHTML += runSourceNote;
    if (elements.limestoneBasisButton) {
      const allowed = hasAuthenticatedWriteAccess() && !isMobileMonitoringView() &&
        asset.blowerType === 'limestone' && LIMESTONE_DISPUTED_RUN_TAGS.has(asset.tagNumber) &&
        !(asset.tagNumber === "203HRJ01AN601" && String(asset.cycleStartRevision || "").startsWith("lime2a-first-run-v1:")) &&
      !(asset.tagNumber === "103HRJ01AN602" && String(asset.cycleStartRevision || "").startsWith("lime1b-first-run-v1:"));
      elements.limestoneBasisButton.hidden = !allowed;
      elements.limestoneBasisButton.textContent = asset.limestoneAutoApply === true || asset.limestoneBasisConfirmed === true ? '교체 기준 정정' : '교체 기준 확정';
      elements.limestoneBasisButton.disabled = state.busy || state.unifiedRefreshBusy || state.dataparcRuntimeBusy;
    }
    if (elements.historyRuntimeQueryButton) {
      const allowed = hasAuthenticatedWriteAccess() && !isMobileMonitoringView() &&
        (isDataParcRuntimeAsset(asset) || ["fbhe", "seal_pot"].includes(asset.blowerType));
      elements.historyRuntimeQueryButton.hidden = !allowed;
      elements.historyRuntimeQueryButton.disabled = !allowed || state.unifiedRefreshBusy;
    }

    if (elements.historyRuntimeStateButton) {
      const canManageRuntime = hasAuthenticatedWriteAccess() && Boolean(asset.lastReplacementAt) && !awaitingBackfill && asset.cycleRuntimeState !== "unknown";
      elements.historyRuntimeStateButton.hidden = !canManageRuntime;
      elements.historyRuntimeStateButton.disabled = !canManageRuntime;
      if (canManageRuntime) {
        const nextAction = startupPending ? "startup" : "runtime_state_add";
        elements.historyRuntimeStateButton.dataset.historyAction = nextAction;
        elements.historyRuntimeStateButton.dataset.targetState = startupPending || !asset.isRunning ? "running" : "stopped";
        elements.historyRuntimeStateButton.textContent = startupPending || !asset.isRunning
          ? "기동 이력 추가"
          : "정지 이력 추가";
      }
    }

    if (elements.historyRuntimeCorrectionButton) {
      const canCorrectRuntime = hasAuthenticatedWriteAccess() && Boolean(asset.lastReplacementAt) && !awaitingBackfill && !startupPending &&
        !(asset.tagNumber === "104ETH03AN602" && String(asset.cycleStartRevision || "").startsWith("silo-prefix-basis-v1:")) &&
        !(asset.tagNumber === "203HRJ01AN601" && String(asset.cycleStartRevision || "").startsWith("lime2a-first-run-v1:")) &&
      !(asset.tagNumber === "103HRJ01AN602" && String(asset.cycleStartRevision || "").startsWith("lime1b-first-run-v1:")) &&
        !(asset.tagNumber === "104HHL60AP611" && String(asset.cycleStartRevision || "").startsWith("fbhe1a-runtime-v1:"));
      elements.historyRuntimeCorrectionButton.hidden = !canCorrectRuntime;
      elements.historyRuntimeCorrectionButton.disabled = !canCorrectRuntime;
    }

    const renderAssetHistoryEvent = event => {
          const content = displayEventContent(event) || "등록 내용 없음";
          const detail = [event.issueType, event.actionType].filter(Boolean).join(" → ");
          const editableEvent = canEditAnyHistoryEvent(asset, event);
          const deletableEvent = canDeleteManualHistoryEvent(asset, event);
          const edited = Boolean(event.updatedAt && event.createdAt && event.updatedAt !== event.createdAt);

          return `
            <article class="asset-history-item">
              <div class="asset-history-date">${escapeHtml(typeof historyEventDateDisplay === "function" ? historyEventDateDisplay(event) : ["startup", "operation_start", "operation_stop", "runtime_correction"].includes(event.eventType) ? formatKstDateTimeDisplay(event.eventDate) : formatDate(event.eventDate))}</div>
              <div class="asset-history-content">
                <div class="asset-history-heading">
                  <span class="event-badge ${escapeHtml(event.eventType)}">${escapeHtml(eventLabel(event.eventType))}</span>
                  ${detail ? `<strong>${escapeHtml(detail)}</strong>` : ""}
                  ${edited ? `<span class="event-edited">수정됨</span>` : ""}
                  ${(editableEvent || deletableEvent) ? `<span class="asset-history-actions">
                    ${editableEvent ? `<button type="button" class="button asset-history-edit" data-mobile-write data-history-action="history_event_edit" data-event-id="${escapeHtml(event.id)}" ${state.busy || state.dataparcRuntimeBusy ? "disabled" : ""}>수정</button>` : ""}
                    ${deletableEvent ? `<button type="button" class="button asset-history-delete" data-mobile-write data-history-action="history_event_delete" data-event-id="${escapeHtml(event.id)}" aria-label="${escapeHtml(eventLabel(event.eventType))} 이력 삭제" ${state.busy || state.dataparcRuntimeBusy ? "disabled" : ""}>삭제</button>` : ""}
                  </span>` : ""}
                </div>
                <p>${escapeHtml(content)}</p>
                <small>${escapeHtml(historySourceLabel(event))}${event.createdByName ? ` · ${escapeHtml(event.createdByName)}` : ""}${Number(event.runtimeHours) > 0 ? ` · 당시 ${escapeHtml(historyRuntimeLabel(event))}` : ""}</small>
              </div>
            </article>
          `;
    };
    elements.assetHistoryList.innerHTML = events.length
      ? typeof window.BlowerHistoryTimeline?.renderAssetTimeline === "function"
        ? window.BlowerHistoryTimeline.renderAssetTimeline(events, { renderEvent: renderAssetHistoryEvent, formatDateTime: formatKstDateTimeDisplay })
        : events.map(renderAssetHistoryEvent).join("")
      : `<div class="empty-state compact">등록된 이력이 없습니다.</div>`;

    if (elements.historyRecoveryTools) {
      elements.historyRecoveryTools.replaceChildren();
      elements.historyRecoveryTools.hidden = !diagnosticToolsEnabled();
    }
    if (!diagnosticToolsEnabled()) {
      if (!elements.historyDialog.open) elements.historyDialog.showModal();
      return;
    }
    window.BlowerSiloBasisRecovery?.mount({
      container: elements.historyRecoveryTools, asset, document,
      getAsset: () => findAsset(tagNumber),
      canWrite: () => hasAuthenticatedWriteAccess() && state.data?.permissions?.canAdmin === true,
      isMobile: isMobileMonitoringView,
      session: getSessionToken,
      storage: { getItem: key => window.sessionStorage.getItem(key),
        setItem: (key, value) => window.sessionStorage.setItem(key, value) },
      nonce: () => window.crypto.randomUUID(),
      isBusy: () => state.busy || state.unifiedRefreshBusy || state.dataparcRuntimeBusy || state.backfillRunning,
      setBusy: value => { state.dataparcRuntimeBusy = value; setBusy(value); },
      api: apiRequest,
      reload: async view => {
        await loadData({ silent: true, syncOperations: false, strict: true });
        const saved = findAsset(tagNumber);
        return window.BlowerSiloBasisRecovery.verifyReadback(saved, view);
      }
    });
    window.BlowerLimestone2aFirstRun?.mount({
      container: elements.historyRecoveryTools, asset, document,
      getAsset: () => findAsset(tagNumber),
      canWrite: () => hasAuthenticatedWriteAccess() && state.data?.permissions?.canAdmin === true,
      isMobile: isMobileMonitoringView, session: getSessionToken,
      storage: { getItem: key => window.sessionStorage.getItem(key), setItem: (key, value) => window.sessionStorage.setItem(key, value) },
      isBusy: () => state.busy || state.unifiedRefreshBusy || state.dataparcRuntimeBusy || state.backfillRunning,
      setBusy: value => { state.dataparcRuntimeBusy = value; setBusy(value); }, api: apiRequest,
      reload: async view => {
        await loadData({ silent: true, syncOperations: false, strict: true });
        return window.BlowerLimestone2aFirstRun.verifyReadback(findAsset(tagNumber), view);
      }
    });
    window.BlowerLimestone1bFirstRun?.mount({
      container: elements.historyRecoveryTools, asset, document,
      getAsset: () => findAsset(tagNumber),
      canWrite: () => hasAuthenticatedWriteAccess() && state.data?.permissions?.canAdmin === true,
      isMobile: isMobileMonitoringView, session: getSessionToken,
      storage: { getItem: key => window.sessionStorage.getItem(key), setItem: (key, value) => window.sessionStorage.setItem(key, value) },
      nonce: () => window.crypto.randomUUID(),
      isBusy: () => state.busy || state.unifiedRefreshBusy || state.dataparcRuntimeBusy || state.backfillRunning,
      setBusy: value => { state.dataparcRuntimeBusy = value; setBusy(value); }, api: apiRequest,
      reload: async view => {
        await loadData({ silent: true, syncOperations: false, strict: true });
        return window.BlowerLimestone1bFirstRun.verifyReadback(findAsset(tagNumber), view);
      }
    });
    window.BlowerFbhe1bStandby?.mount({
      container: elements.historyRecoveryTools, asset, document,
      getAsset: () => findAsset(tagNumber),
      canWrite: () => hasAuthenticatedWriteAccess() && state.data?.permissions?.canAdmin === true,
      isMobile: isMobileMonitoringView, session: getSessionToken,
      storage: { getItem: key => window.sessionStorage.getItem(key), setItem: (key, value) => window.sessionStorage.setItem(key, value) },
      isBusy: () => state.busy || state.unifiedRefreshBusy || state.dataparcRuntimeBusy || state.backfillRunning,
      setBusy: value => { state.dataparcRuntimeBusy = value; setBusy(value); }, api: apiRequest,
      reload: async view => {
        await loadData({ silent: true, syncOperations: false, strict: true });
        return window.BlowerFbhe1bStandby.verifyReadback(findAsset(tagNumber), view);
      }
    });
    window.BlowerFbhe2cStandby?.mount({
      container: elements.historyRecoveryTools, asset, document,
      getAsset: () => findAsset(tagNumber),
      canWrite: () => hasAuthenticatedWriteAccess() && state.data?.permissions?.canAdmin === true,
      isMobile: isMobileMonitoringView, session: getSessionToken,
      storage: { getItem: key => window.sessionStorage.getItem(key), setItem: (key, value) => window.sessionStorage.setItem(key, value) },
      isBusy: () => state.busy || state.unifiedRefreshBusy || state.dataparcRuntimeBusy || state.backfillRunning,
      setBusy: value => { state.dataparcRuntimeBusy = value; setBusy(value); }, api: apiRequest,
      reload: async view => {
        await loadData({ silent: true, syncOperations: false, strict: true });
        return window.BlowerFbhe2cStandby.verifyReadback(findAsset(tagNumber), view);
      }
    });
    window.BlowerFbhe1aRuntime?.mount({
      container: elements.historyRecoveryTools, asset, document,
      getAsset: () => findAsset(tagNumber),
      canWrite: () => hasAuthenticatedWriteAccess() && state.data?.permissions?.canAdmin === true,
      isMobile: isMobileMonitoringView, session: getSessionToken,
      storage: { getItem: key => window.sessionStorage.getItem(key), setItem: (key, value) => window.sessionStorage.setItem(key, value) },
      nonce: () => window.crypto.randomUUID(),
      isBusy: () => state.busy || state.unifiedRefreshBusy || state.dataparcRuntimeBusy || state.backfillRunning,
      setBusy: value => { state.dataparcRuntimeBusy = value; setBusy(value); }, api: apiRequest,
      reload: async view => {
        await loadData({ silent: true, syncOperations: false, strict: true });
        return window.BlowerFbhe1aRuntime.verifyReadback(findAsset(tagNumber), view);
      }
    });
    if (elements.historyDialog?.open) return;
    elements.historyDialog.showModal();
  }

  /* LOCKED_HISTORY_REDRAW_V1
   * 전체 최신화·조회·저장이 도는 동안 연 이력 창은 [수정]·[삭제]·[조회 기준·상세]가 잠긴 채 그려진다.
   * 끝나면 창을 연 채로 한 번 다시 그려 버튼을 풀고 새 값을 보여 준다. 펼친 목록과 읽던 줄은 그대로 둔다. */
  function redrawLockedHistory() {
    const dialog = elements.historyDialog;
    if (!state.historyDrawnLocked || !dialog?.open || state.busy || state.unifiedRefreshBusy || state.dataparcRuntimeBusy) return;
    const body = dialog.querySelector?.(".dialog-body");
    const folds = () => Array.from(dialog.querySelectorAll?.("details") || []);
    const place = box => ({ top: box.scrollTop, height: box.scrollHeight });
    // 새 줄은 위에 붙으므로 늘어난 높이만큼 함께 내린다. 맨 위를 보던 중이면 맨 위에 둔다.
    const restore = (box, before) => { if (before.top > 0) box.scrollTop = before.top + box.scrollHeight - before.height; };
    const bodyPlace = body && place(body);
    const lists = new Map(folds().map(item => [item.className, { open: item.open,
      focused: item.firstElementChild === document.activeElement, place: place(item.lastElementChild) }]));
    openAssetHistory(state.historyAssetTag);
    for (const item of folds()) {
      const before = lists.get(item.className);
      if (!before) continue;
      item.open = before.open;
      if (before.focused) item.firstElementChild.focus({ preventScroll: true });
      restore(item.lastElementChild, before.place);
    }
    if (body) restore(body, bodyPlace);
  }

  function openLimestoneBasisDialog(tagNumber) {
    if (stopMobileMutation() || !hasAuthenticatedWriteAccess() || state.busy || state.unifiedRefreshBusy || state.dataparcRuntimeBusy) return;
    const asset = findAsset(tagNumber);
    if (!asset || asset.blowerType !== 'limestone' || !LIMESTONE_DISPUTED_RUN_TAGS.has(tagNumber) || !elements.limestoneBasisDialog) return;
    if (asset.tagNumber === "203HRJ01AN601" && String(asset.cycleStartRevision || "").startsWith("lime2a-first-run-v1:") ||
        asset.tagNumber === "103HRJ01AN602" && String(asset.cycleStartRevision || "").startsWith("lime1b-first-run-v1:")) return;
    state.limestoneBasisSnapshot = Object.freeze({
      tagNumber, expectedLastReplacementAt: String(asset.lastReplacementAt || ''),
      expectedCycleStartRevision: String(asset.cycleStartRevision || ''),
      expectedCycleRuntimeRevision: String(asset.cycleRuntimeRevision || '')
    });
    elements.limestoneBasisAsset.textContent = `${asset.displayName} · ${tagNumber}`;
    elements.limestoneBasisPrevious.textContent = `현재 저장 기준: ${formatKstDateTimeDisplay(asset.lastReplacementAt)}${asset.limestoneBasisConfirmed === true ? '' : ' (미확정)'}`;
    elements.limestoneBasisAt.value = '';
    elements.limestoneBasisAt.max = formatKstDateTimeInput();
    elements.limestoneBasisEvidence.value = '';
    elements.limestoneBasisError.hidden = true;
    elements.limestoneBasisSave.disabled = false;
    elements.historyDialog.close();
    elements.limestoneBasisDialog.showModal();
    elements.limestoneBasisAt.focus();
  }

  async function saveLimestoneBasis(event) {
    event.preventDefault();
    if (stopMobileMutation(event) || !hasAuthenticatedWriteAccess() || state.busy || state.unifiedRefreshBusy || state.dataparcRuntimeBusy) return;
    const saved = state.limestoneBasisSnapshot;
    if (!saved || !elements.limestoneBasisDialog.open) return;
    elements.limestoneBasisError.hidden = true;
    let replacementAt, evidence;
    try {
      replacementAt = replacementEditTimestamp(elements.limestoneBasisAt.value);
      evidence = elements.limestoneBasisEvidence.value.trim();
      if (!replacementAt || new Date(replacementAt) > currentServerDate()) throw new Error('실제 교체 완료일시를 한국시간으로 입력해 주세요.');
      if (evidence.length < 10) throw new Error('교체 완료를 확인한 기록이나 현장 확인 근거를 10자 이상 입력해 주세요.');
    } catch (error) {
      elements.limestoneBasisError.textContent = error.message;
      elements.limestoneBasisError.hidden = false;
      return;
    }
    setBusy(true);
    elements.limestoneBasisSave.disabled = true;
    try {
      const result = await apiRequest({ method: 'POST', body: {
        action: 'limestone_basis_confirm', ...saved, replacementAt, evidence
      }});
      if (result?.ok !== true || result.limestoneBasisConfirmed !== true || result.requiresFullRunRefresh !== true) throw new Error('교체 기준 저장 응답을 확인하지 못했습니다. 다시 조회해 주세요.');
      elements.limestoneBasisDialog.close();
      state.limestoneBasisSnapshot = null;
      await loadData({ silent: true, syncOperations: false });
      showToast('교체 기준을 확정했습니다. [전체 최신화]를 누르면 확정 시각부터 RUN을 다시 계산합니다.');
      openAssetHistory(saved.tagNumber);
    } catch (error) {
      elements.limestoneBasisError.textContent = error.message || '교체 기준을 저장하지 못했습니다.';
      elements.limestoneBasisError.hidden = false;
    } finally {
      elements.limestoneBasisSave.disabled = false;
      setBusy(false);
    }
  }

  // [BLOWER-HISTORY-OPEN-EDIT-V1]
  function historyEditDateInput(value) {
    const date = new Date(value || "");
    return Number.isNaN(date.getTime()) ? "" : formatKstDateTimeInput(date);
  }

  function openHistoryEventEditDialog(tagNumber, eventId) {
    if (stopMobileMutation() || state.busy || state.dataparcRuntimeBusy) return;
    const asset = findAsset(tagNumber), event = findEvent(eventId);
    if (!canEditAnyHistoryEvent(asset, event) || !elements.historyEventEditDialog) return;
    const snapshot = Object.freeze({ tagNumber, eventId,
      expectedEventUpdatedAt: event.updatedAt,
      expectedLastReplacementAt: asset.lastReplacementAt || "",
      expectedCycleStartRevision: String(asset.cycleStartRevision || ""),
      expectedCycleRuntimeRevision: String(asset.cycleRuntimeRevision || "") });
    state.historyEventEditSnapshot = snapshot;
    elements.historyEventEditAsset.textContent = `${asset.displayName} · ${asset.tagNumber}`;
    elements.historyEventEditSource.textContent = `${eventLabel(event.eventType)} · ${historySourceLabel(event)}${event.sourceLogId ? ` · 원본 ${event.sourceLogId}` : ""}`;
    elements.historyEventEditType.value = ["replacement", "startup", "operation_start", "operation_stop", "runtime_correction", "problem", "basis_confirmation"].includes(event.eventType) ? event.eventType : "problem";
    elements.historyEventEditType.disabled = asset.tagNumber === "104ETH03AN602" &&
      String(asset.cycleStartRevision || "").startsWith("silo-prefix-basis-v1:") ||
      asset.tagNumber === "203HRJ01AN601" && String(asset.cycleStartRevision || "").startsWith("lime2a-first-run-v1:") ||
      asset.tagNumber === "103HRJ01AN602" && String(asset.cycleStartRevision || "").startsWith("lime1b-first-run-v1:") ||
      asset.tagNumber === "104HHL60AP611" && String(asset.cycleStartRevision || "").startsWith("fbhe1a-runtime-v1:");
    elements.historyEventEditType.title = elements.historyEventEditType.disabled
      ? "복구한 측정 근거를 유지하기 위해 이력 종류는 변경할 수 없습니다." : "";
    elements.historyEventEditDate.value = historyEditDateInput(event.eventDate);
    elements.historyEventEditDate.max = formatKstDateTimeInput();
    elements.historyEventEditRuntime.value = Number.isFinite(Number(event.runtimeHours)) ? String(Number(event.runtimeHours)) : "0";
    elements.historyEventEditIssue.value = event.issueType || "";
    elements.historyEventEditAction.value = event.actionType || "";
    elements.historyEventEditNote.value = event.note || "";
    elements.historyEventEditReason.value = "이력 내용 정정";
    elements.historyEventEditError.hidden = true;
    elements.historyEventEditSave.disabled = false;
    elements.historyDialog.close();
    elements.historyEventEditDialog.showModal();
    elements.historyEventEditDate.focus();
  }

  async function submitHistoryEventEdit(event) {
    event.preventDefault();
    if (stopMobileMutation(event) || state.busy || state.dataparcRuntimeBusy) return;
    const snapshot = state.historyEventEditSnapshot;
    if (!snapshot || !elements.historyEventEditDialog.open) return;
    const eventDate = kstDateTimeInputToIso(elements.historyEventEditDate.value);
    const runtimeHours = Number(elements.historyEventEditRuntime.value);
    if (!eventDate) { elements.historyEventEditError.textContent = "이력 일시를 확인해 주세요."; elements.historyEventEditError.hidden = false; return; }
    if (!Number.isFinite(runtimeHours) || runtimeHours < 0) { elements.historyEventEditError.textContent = "누적 기동시간은 0 이상 숫자로 입력해 주세요."; elements.historyEventEditError.hidden = false; return; }
    elements.historyEventEditError.hidden = true;
    elements.historyEventEditSave.disabled = true;
    setBusy(true);
    let reopenTag = "";
    let saved = false;
    try {
      const result = await apiRequest({ method: "POST", body: { action: "history_event_edit", ...snapshot,
        eventType: elements.historyEventEditType.value, eventDate, runtimeHours, issueType: elements.historyEventEditIssue.value,
        actionType: elements.historyEventEditAction.value, note: elements.historyEventEditNote.value,
        changeNote: elements.historyEventEditReason.value } });
      saved = true;
      elements.historyEventEditDialog.close();
      state.historyEventEditSnapshot = null;
      showToast(result.message || "이력을 수정했습니다.");
      await loadData({ silent: true, syncOperations: false, strict: true });
      reopenTag = snapshot.tagNumber;
    } catch (error) {
      if (saved) {
        const message = "이력 수정은 완료됐지만 최신 이력을 다시 조회하지 못했습니다. 새로고침 후 확인해 주세요.";
        elements.authNotice.textContent = message;
        elements.authNotice.dataset.state = "error";
        elements.authNotice.hidden = false;
        showToast(message, "error");
      } else {
        elements.historyEventEditError.textContent = error.message || "이력을 수정하지 못했습니다.";
        elements.historyEventEditError.hidden = false;
      }
    } finally {
      elements.historyEventEditSave.disabled = false;
      setBusy(false);
    }
    if (reopenTag) openAssetHistory(reopenTag);
  }
  // [/BLOWER-HISTORY-OPEN-EDIT-V1]

  // [BLOWER-MANUAL-HISTORY-DELETE-V1]
  function canEditAnyHistoryEvent(asset, event) {
    return Boolean(hasAuthenticatedWriteAccess() && !isMobileMonitoringView() && asset && event &&
      event.sourceType !== "dataparc_silo_basis_v1" && !String(event.id || "").startsWith("dataparc_silo_basis:") &&
      event.sourceType !== "dataparc_limestone2a_first_run_v1" && !String(event.id || "").startsWith("dataparc_limestone2a_first_run:") &&
      event.sourceType !== "dataparc_fbhe1a_runtime_v1" && !String(event.id || "").startsWith("dataparc_fbhe1a_runtime:") &&
      event.sourceType !== "dataparc_limestone1b_first_run_v1" && !String(event.id || "").startsWith("dataparc_limestone1b_first_run:") &&
      !(asset.tagNumber === "104ETH03AN602" && String(asset.cycleStartRevision || "").startsWith("silo-prefix-basis-v1:") &&
        ["replacement", "startup", "operation_start", "operation_stop", "runtime_correction"].includes(event.eventType)) &&
      !(asset.tagNumber === "203HRJ01AN601" && String(asset.cycleStartRevision || "").startsWith("lime2a-first-run-v1:") &&
        ["replacement", "startup", "operation_start", "operation_stop", "runtime_correction"].includes(event.eventType)) &&
      !(asset.tagNumber === "103HRJ01AN602" && String(asset.cycleStartRevision || "").startsWith("lime1b-first-run-v1:") &&
        ["replacement", "startup", "operation_start", "operation_stop", "runtime_correction"].includes(event.eventType)) &&
      !(asset.tagNumber === "104HHL60AP611" && String(asset.cycleStartRevision || "").startsWith("fbhe1a-runtime-v1:") &&
        ["replacement", "startup", "operation_start", "operation_stop", "runtime_correction"].includes(event.eventType)) &&
      event.sourceType !== "initial_startup_confirmed" && event.sourceType !== "limestone_basis_confirmed" &&
      (!isInitialStartupBasis(asset) || event.eventType === "problem") &&
      event.tagNumber === asset.tagNumber && event.id && event.updatedAt);
  }

  function canDeleteManualHistoryEvent(asset, event) {
    return canEditAnyHistoryEvent(asset, event);
  }

  async function openHistoryDeleteDialog(tagNumber, eventId) {
    if (stopMobileMutation() || state.busy || state.dataparcRuntimeBusy) return;
    const asset = findAsset(tagNumber), event = findEvent(eventId);
    if (!canDeleteManualHistoryEvent(asset, event)) return;
    const snapshot = Object.freeze({ tagNumber, eventId, expectedEventUpdatedAt: event.updatedAt,
      expectedLastReplacementAt: asset.lastReplacementAt || "", expectedCycleStartRevision: String(asset.cycleStartRevision || ""),
      expectedCycleRuntimeRevision: String(asset.cycleRuntimeRevision || "") });
    state.historyDeleteSnapshot = snapshot;
    state.historyDeleteToken = "";
    elements.historyDeleteAsset.textContent = `${asset.displayName} · ${asset.tagNumber}`;
    elements.historyDeleteTarget.textContent = `${formatKstDateTimeDisplay(event.eventDate)} · ${eventLabel(event.eventType)}${event.note ? ` · ${event.note}` : ""}`;
    elements.historyDeletePreview.textContent = "삭제 후 교체일·운전상태·누적시간을 확인하고 있습니다.";
    elements.historyDeleteError.hidden = true;
    elements.historyDeleteConfirm.disabled = true;
    elements.historyDeleteReason.value = "잘못 등록한 이력";
    elements.historyDialog.close();
    elements.historyDeleteDialog.showModal();
    elements.historyDeleteCancel.focus();
    try {
      const result = await apiRequest({ method: "POST", body: { action: "history_event_delete_preview", ...snapshot } });
      if (state.historyDeleteSnapshot !== snapshot || !elements.historyDeleteDialog.open ||
          !canDeleteManualHistoryEvent(findAsset(tagNumber), findEvent(eventId))) return;
      if (!result.preview || !/^[a-f0-9]{64}$/.test(result.previewToken || "")) throw new Error("삭제 결과를 확인하지 못했습니다. 이력을 다시 열어 주세요.");
      const p = result.preview;
      const operation = { unknown: "확인 필요", startup_pending: "기동 대기", running: "기동중", stopped: "정지중" }[p.operationState] || "확인 필요";
      const hours = p.runtimeHours === null || p.runtimeHours === undefined ? "확인 필요"
        : `${Number(p.runtimeHours).toLocaleString("ko-KR", { maximumFractionDigits: 1 })}시간`;
      elements.historyDeletePreview.textContent = `${p.detail}\n\n교체일: ${p.lastReplacementAt ? formatDate(p.lastReplacementAt) : "미등록"}\n운전상태: ${operation}\n누적 운전시간: ${hours}${p.operationState === "running" ? (window.BlowerUnifiedRefresh?.fbheSealRunAsset(asset) ? " (마지막 확인값 · 다음 RUN 최신화 때 갱신)" : " (기동중 · 계속 누적)") : ""}\n기준시각: ${formatKstDateTimeDisplay(p.asOf)}`;
      state.historyDeleteToken = result.previewToken;
      elements.historyDeleteConfirm.disabled = false;
    } catch (error) {
      if (state.historyDeleteSnapshot !== snapshot || !elements.historyDeleteDialog.open) return;
      elements.historyDeletePreview.textContent = "이 항목은 현재 삭제할 수 없습니다.";
      elements.historyDeleteError.textContent = error.message || "삭제 결과 확인 중 오류가 발생했습니다.";
      elements.historyDeleteError.hidden = false;
      elements.historyDeleteConfirm.disabled = true;
    }
  }

  async function submitHistoryDelete(event) {
    event.preventDefault();
    if (stopMobileMutation() || state.busy || state.dataparcRuntimeBusy) return;
    const snapshot = state.historyDeleteSnapshot, token = state.historyDeleteToken;
    if (!snapshot || !token || !elements.historyDeleteDialog.open ||
        !canDeleteManualHistoryEvent(findAsset(snapshot.tagNumber), findEvent(snapshot.eventId))) return;
    elements.historyDeleteError.hidden = true;
    elements.historyDeleteConfirm.disabled = true;
    state.historyDeleteSubmitting = true;
    setBusy(true);
    let saved = false;
    let reopenTag = "";
    try {
      const result = await apiRequest({ method: "POST", body: { action: "history_event_delete", ...snapshot,
        previewToken: token, confirmDelete: true, changeNote: elements.historyDeleteReason.value.trim() } });
      saved = true;
      state.historyDeleteSnapshot = null;
      state.historyDeleteToken = "";
      elements.historyDeleteDialog.close();
      showToast(result.message || "이력을 삭제했습니다.");
      await loadData({ silent: true, syncOperations: false, strict: true });
      reopenTag = snapshot.tagNumber;
    } catch (error) {
      if (saved) {
        showToast("삭제는 완료됐지만 화면을 새로 불러오지 못했습니다. 새로고침해 주세요.", "error");
      } else {
        state.historyDeleteToken = ""; // a new preview is required after ANY failed commit
        elements.historyDeleteError.textContent = `${error.message || "삭제하지 못했습니다."} 이력을 다시 열어 확인해 주세요.`;
        elements.historyDeleteError.hidden = false;
      }
    } finally {
      state.historyDeleteSubmitting = false;
      setBusy(false);
      elements.historyDeleteConfirm.disabled = true;
    }
    if (reopenTag) openAssetHistory(reopenTag);
  }
  // [/BLOWER-MANUAL-HISTORY-DELETE-V1]

  function replacementEventTime(value) {
    const text = String(value || "").trim();
    return Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(text) ? `${text}T00:00:00+09:00` : text);
  }

  function canEditManualReplacement(asset, event) {
    if (!hasAuthenticatedWriteAccess() || isMobileMonitoringView() || !asset || !event) return false;
    const replacementTime = replacementEventTime(asset.lastReplacementAt);
    const latestReplacement = getRawAssetEvents(asset.tagNumber)
      .filter(item => item.eventType === "replacement" && Number.isFinite(replacementEventTime(item.eventDate)))
      .sort((left, right) =>
        replacementEventTime(right.eventDate) - replacementEventTime(left.eventDate) ||
        String(right.createdAt || "").localeCompare(String(left.createdAt || "")) ||
        String(right.id || "").localeCompare(String(left.id || ""))
      )[0];
    return Boolean(
      event.id && event.updatedAt && event.eventType === "replacement" && event.sourceType === "manual" &&
      event.tagNumber === asset.tagNumber && !isAssetAwaitingBackfill(asset) &&
      latestReplacement?.id === event.id &&
      Number.isFinite(replacementTime) && replacementEventTime(event.eventDate) === replacementTime
    );
  }

  function replacementEditTimestamp(value, original = "") {
    const input = String(value || "").trim();
    const iso = kstDateTimeInputToIso(input);
    if (!iso || formatKstDateTimeInput(new Date(iso)) !== input.slice(0, 16)) return "";
    // A minute-only control must not silently truncate the recorded seconds.
    if (original && Number.isFinite(replacementEventTime(original)) &&
        formatKstDateTimeInput(new Date(replacementEventTime(original))) === input) return original;
    return iso;
  }

  function updateReplacementEditFields() {
    const snapshot = state.replacementEditSnapshot;
    if (!snapshot) return;
    const mode = elements.replacementEditOperation.value;
    const active = mode === "running" || mode === "stopped";
    elements.replacementEditStartupField.hidden = !active;
    elements.replacementEditStartupAt.required = active;
    elements.replacementEditStoppedField.hidden = mode !== "stopped";
    elements.replacementEditStoppedAt.required = mode === "stopped";
    elements.replacementEditError.hidden = true;
    const changedDate = elements.replacementEditDate.value !== snapshot.originalDateInput;
    const preview = mode === "preserve"
      ? changedDate && snapshot.originalCycleStartState !== "pending"
        ? "교체일을 바꾸려면 운전상태와 실제 기동·정지일시를 선택해 주세요."
        : "현재 운전상태와 누적시간을 유지합니다."
      : mode === "pending"
        ? "기동 대기 · 누적 0시간으로 바로잡습니다."
        : window.BlowerUnifiedRefresh?.fbheSealRunAsset(findAsset(snapshot.tagNumber))
          ? "교체·기동·정지 시각만 수정합니다. 누적시간은 교체일부터 RUN=1인 구간을 최신화해 확정하며, 입력한 기간 전체를 운전시간으로 더하지 않습니다."
          : "입력한 기동~정지(현재) 기간 전체를 운전시간으로 계산합니다. 중간 정지가 있으면 저장 후 DataPARC를 재조회해 주세요.";
    elements.replacementEditPreview.textContent = preview;
  }

  function openReplacementEditDialog(tagNumber, eventId) {
    if (stopMobileMutation() || state.busy || state.dataparcRuntimeBusy) return;
    const asset = findAsset(tagNumber);
    const event = findEvent(eventId);
    if (!canEditManualReplacement(asset, event)) {
      showToast("현재 교체주기의 최신 수동 교체 이력만 수정할 수 있습니다.", "error");
      return;
    }
    // Guard values belong to the dialog-open snapshot, never to a later refresh.
    state.replacementEditSnapshot = Object.freeze({
      tagNumber,
      eventId: event.id,
      expectedEventUpdatedAt: event.updatedAt,
      expectedLastReplacementAt: asset.lastReplacementAt,
      expectedCycleStartRevision: String(asset.cycleStartRevision || ""),
      expectedCycleRuntimeRevision: String(asset.cycleRuntimeRevision || ""),
      originalEventDate: event.eventDate,
      originalDateInput: formatDate(event.eventDate),
      originalCycleStartState: String(asset.cycleStartState || "legacy"),
      originalStartupAt: asset.cycleStartState === "started" ? String(asset.cycleStartedAt || "") : "",
      // Runtime anchors can be observation times, so they do not prove an actual stop.
      originalStoppedAt: ""
    });
    const snapshot = state.replacementEditSnapshot;
    elements.replacementEditAsset.textContent = `${asset.displayName} · ${asset.tagNumber}`;
    elements.replacementEditDate.value = snapshot.originalDateInput;
    elements.replacementEditDate.max = formatKstDateInput();
    elements.replacementEditIssueType.value = event.issueType || "기타";
    elements.replacementEditOperation.value = "preserve";
    const currentOperation = asset.cycleStartState === "pending" ? "기동 대기"
      : asset.operationState === "unknown" ? "상태 미확인" : asset.isRunning ? "기동중" : "정지중";
    elements.replacementEditPreserveOption.textContent = `현재 상태 유지 · ${currentOperation}`;
    elements.replacementEditStartupAt.value = Number.isFinite(replacementEventTime(snapshot.originalStartupAt))
      ? formatKstDateTimeInput(new Date(snapshot.originalStartupAt)) : "";
    elements.replacementEditStoppedAt.value = Number.isFinite(replacementEventTime(snapshot.originalStoppedAt))
      ? formatKstDateTimeInput(new Date(snapshot.originalStoppedAt)) : "";
    elements.replacementEditStartupAt.max = formatKstDateTimeInput();
    elements.replacementEditStoppedAt.max = formatKstDateTimeInput();
    elements.replacementEditNote.value = event.note || "";
    elements.replacementEditSaveButton.disabled = false;
    updateReplacementEditFields();
    elements.historyDialog.close();
    elements.replacementEditDialog.showModal();
    elements.replacementEditOperation.focus();
  }

  async function saveReplacementEdit(event) {
    event.preventDefault();
    if (stopMobileMutation(event) || state.busy || state.dataparcRuntimeBusy) return;
    const snapshot = state.replacementEditSnapshot;
    if (!snapshot || !elements.replacementEditDialog.open) return;
    elements.replacementEditError.hidden = true;
    let body;
    try {
      const inputDate = elements.replacementEditDate.value;
      const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(inputDate)
        ? replacementEditTimestamp(`${inputDate}T00:00`) : "";
      if (!parsedDate || new Date(parsedDate) > currentServerDate()) throw new Error("교체일을 확인해 주세요.");
      const dateUnchanged = inputDate === snapshot.originalDateInput;
      const eventDate = dateUnchanged && String(snapshot.originalEventDate).includes("T")
        ? snapshot.originalEventDate : parsedDate;
      const operationMode = elements.replacementEditOperation.value;
      if (!["preserve", "pending", "running", "stopped"].includes(operationMode)) throw new Error("운전상태를 선택해 주세요.");
      if (operationMode === "preserve" && !dateUnchanged && snapshot.originalCycleStartState !== "pending") {
        throw new Error("교체일을 바꾸려면 운전상태와 실제 기동·정지일시를 선택해 주세요.");
      }
      const active = operationMode === "running" || operationMode === "stopped";
      const startupAt = active ? replacementEditTimestamp(elements.replacementEditStartupAt.value, snapshot.originalStartupAt) : "";
      const stoppedAt = operationMode === "stopped" ? replacementEditTimestamp(elements.replacementEditStoppedAt.value, snapshot.originalStoppedAt) : "";
      if (active && (!startupAt || replacementEventTime(startupAt) < replacementEventTime(eventDate) || new Date(startupAt) > currentServerDate())) {
        throw new Error("실제 기동일시는 교체 이후부터 현재까지 선택해 주세요.");
      }
      if (operationMode === "stopped" && (!stoppedAt || replacementEventTime(stoppedAt) < replacementEventTime(startupAt) || new Date(stoppedAt) > currentServerDate())) {
        throw new Error("실제 정지일시는 기동 이후부터 현재까지 선택해 주세요.");
      }
      body = {
        action: "replacement_event_edit",
        tagNumber: snapshot.tagNumber,
        eventId: snapshot.eventId,
        eventDate,
        issueType: elements.replacementEditIssueType.value,
        note: elements.replacementEditNote.value,
        operationMode,
        startupAt,
        stoppedAt,
        expectedEventUpdatedAt: snapshot.expectedEventUpdatedAt,
        expectedLastReplacementAt: snapshot.expectedLastReplacementAt,
        expectedCycleStartRevision: snapshot.expectedCycleStartRevision,
        expectedCycleRuntimeRevision: snapshot.expectedCycleRuntimeRevision
      };
    } catch (error) {
      elements.replacementEditError.textContent = error.message;
      elements.replacementEditError.hidden = false;
      return;
    }
    setBusy(true);
    elements.replacementEditSaveButton.disabled = true;
    try {
      const result = await apiRequest({ method: "POST", body });
      elements.replacementEditDialog.close();
      state.replacementEditSnapshot = null;
      showToast(result.message || "교체 이력을 수정했습니다.");
      await loadData({ silent: true, syncOperations: false });
      openAssetHistory(snapshot.tagNumber);
    } catch (error) {
      elements.replacementEditError.textContent = error.message || "수정하지 못했습니다. 입력 내용을 확인해 주세요.";
      elements.replacementEditError.hidden = false;
    } finally {
      elements.replacementEditSaveButton.disabled = false;
      setBusy(false);
    }
  }

  function renderCandidates() {
    if (shouldHideAutomaticData()) {
      elements.candidateCountBadge.hidden = true;
      if (elements.managementCandidateBadge) elements.managementCandidateBadge.hidden = true;
      elements.candidateEmpty.hidden = true;
      elements.candidateList.innerHTML = `
        <div class="candidate-rebuild-lock">
          <strong>과거 교체 이력 복구를 먼저 완료해 주세요.</strong>
          <span>기존 자동감지 후보는 재구성 완료 후 새 기준으로 다시 표시됩니다. 수동 등록 이력은 영향을 받지 않습니다.</span>
        </div>
      `;
      return;
    }

    const allCandidates = (state.data?.candidates || [])
      .filter(candidate => candidate.detectedType === "replacement");
    const candidates = state.activeType === "all"
      ? allCandidates
      : allCandidates.filter(candidate => candidate.blowerType === state.activeType);

    elements.candidateCountBadge.hidden = candidates.length === 0;
    elements.candidateCountBadge.textContent = String(candidates.length);
    if (elements.managementCandidateBadge) {
      elements.managementCandidateBadge.hidden = candidates.length === 0;
      elements.managementCandidateBadge.textContent = String(candidates.length);
      elements.managementCandidateBadge.setAttribute("aria-label", `업무일지 검토 ${candidates.length}건`);
    }
    elements.candidateEmpty.hidden = candidates.length > 0;

    elements.candidateList.innerHTML = candidates
      .map(candidate => `
        <article class="candidate-card">
          <div class="candidate-asset">
            <strong>${escapeHtml(candidate.displayName || candidate.positionLabel)}</strong>
            <span>${escapeHtml(candidate.tagNumber)}</span>
          </div>
          <div class="candidate-source">
            <div class="candidate-meta">
              ${escapeHtml(formatDate(candidate.detectedDate))} · ${escapeHtml(candidate.sourceShift || "-")} · ${escapeHtml(candidate.sourceRole || "-")} · ${escapeHtml(candidate.sourceAuthor || "-")}
              · V-Belt 교체 감지
            </div>
            <p>${escapeHtml(candidate.sourceText)}</p>
          </div>
          <div class="candidate-actions">
            <button type="button" class="button primary" data-mobile-write data-candidate-action="confirm" data-id="${escapeHtml(candidate.id)}">확인/수정</button>
            <button type="button" class="button secondary" data-mobile-write data-candidate-action="exclude" data-id="${escapeHtml(candidate.id)}">제외</button>
          </div>
        </article>
      `)
      .join("");
  }

  function renderBackfillStatus(backfill = state.data?.backfill) {
    const notice = elements.historicalBackfillNotice;
    if (!notice) return;
    const recovery = state.data?.recoveryV12 || null;
    const recoveryStatus = String(recovery?.status || "pending");
    const complete = recoveryStatus === "complete";
    const blocked = recoveryStatus === "blocked";
    const started = Boolean(recovery?.hasRun) || !["", "pending"].includes(recoveryStatus);
    const canRecover = hasAuthenticatedWriteAccess() && Boolean(state.data?.user?.isSuperAdmin) && !isMobileMonitoringView();
    const needed = !complete || state.backfillRunning;
    const count = Number(recovery?.stagedEvents || 0).toLocaleString("ko-KR");
    elements.historicalBackfillButton.hidden = !canRecover || !needed;
    elements.overviewBackfillButton.hidden = !canRecover || !needed;
    elements.overviewBackfillCallout.hidden = !needed;
    elements.overviewBackfillCallout.classList.toggle("is-catchup", false);
    notice.hidden = !needed;
    if (!needed) { notice.textContent = ""; return; }
    const title = state.backfillRunning ? "교체 이력 복구 중" : blocked ? "교체 이력 복구 확인" : "과거 교체 이력 복구";
    const summary = state.backfillRunning ? `확정 ${count}건 · 원문을 확인하고 있습니다.`
      : blocked ? (recovery?.message || "복구 결과를 확인해 주세요. 기존 이력은 보존됩니다.")
      : canRecover ? "업무일지에 기록된 V-Belt 교체 이력을 확인합니다."
      : "관리자가 과거 교체 이력을 확인하고 있습니다.";
    elements.overviewBackfillTitle.textContent = title;
    elements.overviewBackfillSummary.textContent = summary;
    const buttonLabel = state.backfillRunning ? "복구 중…" : blocked ? "진단 결과 확인" : started ? "이어서 복구" : "교체 이력 복구";
    elements.overviewBackfillButton.textContent = buttonLabel;
    elements.historicalBackfillButton.textContent = buttonLabel;
    notice.dataset.state = state.backfillRunning ? "running" : "required";
    notice.textContent = `${title} · ${summary}`;
  }


  /* =======================================================
    [FBHE-VIBRATION-SHADOW-V1]
    OIS 진동값 조회·표시

    실제 기동·정지, 누적시간, V-Belt Cycle은 변경하지 않는다.
  ======================================================= */

  /* =======================================================
    [FBHE-OIS-RUNTIME-ANALYSIS-V2]
    기간 OIS 진동 → 기동/정지 구간 → 누적 운전시간 Shadow 분석
  ======================================================= */

  function maximumFbheVibrationDate() {
    return formatKstDateInput(currentServerDate());
  }

  function addFbheVibrationDays(value, days) {
    const text = String(value || "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return "";
    const parsed = new Date(`${text}T00:00:00+09:00`);
    if (Number.isNaN(parsed.getTime())) return "";
    parsed.setUTCDate(parsed.getUTCDate() + Number(days || 0));
    return formatKstDateInput(parsed);
  }

  function countFbheVibrationDays(startDate, endDate) {
    const start = new Date(`${startDate}T00:00:00+09:00`);
    const end = new Date(`${endDate}T00:00:00+09:00`);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) return 0;
    return Math.floor((end.getTime() - start.getTime()) / 86400000) + 1;
  }

  function defaultFbheVibrationRange() {
    const endDate = maximumFbheVibrationDate();
    const replacementDates = (state.data?.assets || [])
      .filter(asset => asset.blowerType === "fbhe" && asset.lastReplacementAt)
      .map(asset => formatDate(asset.lastReplacementAt))
      .filter(value => /^\d{4}-\d{2}-\d{2}$/.test(value))
      .sort();
    const earliestReplacement = replacementDates[0] || "";
    const fallbackStart = addFbheVibrationDays(endDate, -29);
    const oneYearStart = addFbheVibrationDays(endDate, -364);
    const startDate = earliestReplacement && earliestReplacement >= oneYearStart
      ? earliestReplacement
      : (earliestReplacement ? oneYearStart : fallbackStart);

    return {
      startDate,
      endDate,
      preset: "cycle"
    };
  }

  function selectedFbheVibrationRange() {
    const startDate = String(elements.vibrationStartDate.value || "").trim();
    const endDate = String(elements.vibrationEndDate.value || "").trim();
    const dayCount = countFbheVibrationDays(startDate, endDate);
    return {
      startDate,
      endDate,
      dayCount,
      key: startDate && endDate ? `${startDate}~${endDate}` : ""
    };
  }

  function readFbheOisReportCache() {
    try {
      const parsed =
        JSON.parse(
          localStorage.getItem(
            FBHE_OIS_REPORT_CACHE_KEY
          ) ||
          "{}"
        );

      return (
        parsed &&
        typeof parsed === "object"
      )
        ? parsed
        : {};
    } catch {
      return {};
    }
  }


  function writeFbheOisReportCache(cache) {
    try {
      localStorage.setItem(
        FBHE_OIS_REPORT_CACHE_KEY,
        JSON.stringify(cache)
      );

      return true;
    } catch (error) {
      console.warn(
        "FBHE OIS result cache save failed:",
        error
      );

      return false;
    }
  }


  function isCompleteFbheVibrationReport(report) {
    if (
      !report ||
      !Array.isArray(
        report.assets
      ) ||
      report.assets.length <
        1
    ) {
      return false;
    }

    const queue =
      report.queue ||
      {};

    const activeCount =
      Number(
        queue.pendingCount ||
        0
      ) +
      Number(
        queue.processingCount ||
        0
      );

    const failedCount =
      Number(
        queue.failedCount ||
        0
      ) +
      Number(
        queue.missingCount ||
        0
      );

    const chunkCount =
      Number(
        queue.chunkCount ||
        0
      );

    const completeCount =
      Number(
        queue.completeCount ||
        0
      );

    return (
      activeCount ===
        0 &&
      failedCount ===
        0 &&
      (
        chunkCount <
          1 ||
        completeCount >=
          chunkCount
      )
    );
  }


  function inferFbheVibrationPresetForRange(
    startDate,
    endDate
  ) {
    if (
      endDate !==
      maximumFbheVibrationDate()
    ) {
      return "custom";
    }

    const presets = [
      "7",
      "30",
      "90",
      "180",
      "365"
    ];

    for (
      const preset of
      presets
    ) {
      const days =
        Number(preset);

      if (
        startDate ===
        addFbheVibrationDays(
          endDate,
          -(days - 1)
        )
      ) {
        return preset;
      }
    }

    const cycle =
      defaultFbheVibrationRange();

    if (
      cycle.startDate ===
      startDate &&
      cycle.endDate ===
      endDate
    ) {
      return "cycle";
    }

    if (
      startDate ===
      `${endDate.slice(0, 7)}-01`
    ) {
      return "month";
    }

    return "custom";
  }


  function rememberFbheVibrationRange(
    range,
    preset = state.vibrationPreset
  ) {
    if (
      !range?.startDate ||
      !range?.endDate ||
      range.dayCount <
        1 ||
      range.dayCount >
        366
    ) {
      return;
    }

    try {
      localStorage.setItem(
        FBHE_OIS_LAST_RANGE_KEY,
        JSON.stringify({
          startDate:
            range.startDate,
          endDate:
            range.endDate,
          preset:
            String(
              preset ||
              "custom"
            ),
          savedAt:
            new Date()
              .toISOString()
        })
      );
    } catch (error) {
      console.warn(
        "FBHE OIS last range save failed:",
        error
      );
    }
  }


  function cacheFbheVibrationReport(
    report,
    preset = state.vibrationPreset
  ) {
    if (
      !isCompleteFbheVibrationReport(
        report
      )
    ) {
      return false;
    }

    const startDate =
      String(
        report.startDate ||
        ""
      );

    const endDate =
      String(
        report.endDate ||
        ""
      );

    const key =
      startDate &&
      endDate
        ? `${startDate}~${endDate}`
        : "";

    if (!key) {
      return false;
    }

    const cache =
      readFbheOisReportCache();

    const entries =
      cache.entries &&
      typeof cache.entries ===
        "object"
        ? cache.entries
        : {};

    entries[key] = {
      savedAt:
        new Date()
          .toISOString(),
      preset:
        String(
          preset ||
          inferFbheVibrationPresetForRange(
            startDate,
            endDate
          )
        ),
      report
    };

    const sortedKeys =
      Object.keys(
        entries
      )
        .sort(
          (left, right) =>
            String(
              entries[right]
                ?.savedAt ||
              ""
            ).localeCompare(
              String(
                entries[left]
                  ?.savedAt ||
                ""
              )
            )
        );

    const trimmedEntries =
      Object.fromEntries(
        sortedKeys
          .slice(
            0,
            4
          )
          .map(
            keyValue => [
              keyValue,
              entries[keyValue]
            ]
          )
      );

    const nextCache = {
      version:
        1,
      entries:
        trimmedEntries
    };

    let saved =
      writeFbheOisReportCache(
        nextCache
      );

    if (!saved) {
      const newest =
        sortedKeys[0];

      saved =
        writeFbheOisReportCache({
          version:
            1,
          entries:
            newest
              ? {
                  [newest]:
                    entries[newest]
                }
              : {}
        });
    }

    rememberFbheVibrationRange(
      {
        startDate,
        endDate,
        dayCount:
          countFbheVibrationDays(
            startDate,
            endDate
          )
      },
      preset
    );

    return saved;
  }


  function restoreCachedFbheVibrationReport(
    startDate,
    endDate
  ) {
    const key =
      startDate &&
      endDate
        ? `${startDate}~${endDate}`
        : "";

    if (!key) {
      return false;
    }

    const cache =
      readFbheOisReportCache();

    const entry =
      cache.entries?.[key];

    const report =
      entry?.report;

    if (
      !isCompleteFbheVibrationReport(
        report
      ) ||
      report.startDate !==
        startDate ||
      report.endDate !==
        endDate
    ) {
      return false;
    }

    state.vibrationReport =
      report;

    state.vibrationReportRangeKey =
      key;

    state.vibrationPreset =
      String(
        entry.preset ||
        inferFbheVibrationPresetForRange(
          startDate,
          endDate
        )
      );

    return true;
  }


  function restoreLastFbheVibrationRange() {
    try {
      const item =
        JSON.parse(
          localStorage.getItem(
            FBHE_OIS_LAST_RANGE_KEY
          ) ||
          "null"
        );

      const startDate =
        String(
          item?.startDate ||
          ""
        );

      const endDate =
        String(
          item?.endDate ||
          ""
        );

      const dayCount =
        countFbheVibrationDays(
          startDate,
          endDate
        );

      if (
        dayCount <
          1 ||
        dayCount >
          366 ||
        endDate >
          maximumFbheVibrationDate()
      ) {
        return false;
      }

      elements
        .vibrationStartDate
        .value =
          startDate;

      elements
        .vibrationEndDate
        .value =
          endDate;

      state.vibrationPreset =
        String(
          item?.preset ||
          inferFbheVibrationPresetForRange(
            startDate,
            endDate
          )
        );

      restoreCachedFbheVibrationReport(
        startDate,
        endDate
      );

      state.vibrationReportRangeKey =
        `${startDate}~${endDate}`;

      updateFbheVibrationPresetButtons();

      return true;
    } catch {
      return false;
    }
  }


  function tryRestoreCachedReportForSelectedRange() {
    const range =
      selectedFbheVibrationRange();

    const restored =
      restoreCachedFbheVibrationReport(
        range.startDate,
        range.endDate
      );

    if (restored) {
      rememberFbheVibrationRange(
        range,
        state.vibrationPreset
      );

      renderFbheVibrationShadow();
    }

    return restored;
  }


  async function migrateLegacySavedOneYearAnalysis() {
    if (
      localStorage.getItem(
        FBHE_OIS_LEGACY_MIGRATION_KEY
      ) ===
        "done"
    ) {
      return false;
    }

    localStorage.setItem(
      FBHE_OIS_LEGACY_MIGRATION_KEY,
      "done"
    );

    const originalRange =
      selectedFbheVibrationRange();

    const originalPreset =
      state.vibrationPreset;

    const endDate =
      maximumFbheVibrationDate();

    const startDate =
      addFbheVibrationDays(
        endDate,
        -364
      );

    elements
      .vibrationStartDate
      .value =
        startDate;

    elements
      .vibrationEndDate
      .value =
        endDate;

    state.vibrationPreset =
      "365";

    state.vibrationReport =
      null;

    state.vibrationReportRangeKey =
      `${startDate}~${endDate}`;

    updateFbheVibrationPresetButtons();
    renderFbheVibrationShadow();

    try {
      elements
        .vibrationStatus
        .dataset
        .state =
          "running";

      elements
        .vibrationStatus
        .textContent =
          "기존에 저장된 1년 OIS 조회내역을 불러오고 있습니다. OIS 재조회는 하지 않습니다.";

      const report =
        await loadFbheVibrationShadowReport({
          silent:
            true
        });

      if (
        isCompleteFbheVibrationReport(
          report
        )
      ) {
        cacheFbheVibrationReport(
          report,
          "365"
        );

        showToast(
          "기존 1년 OIS 조회내역을 복원했습니다."
        );

        return true;
      }
    } catch (error) {
      console.info(
        "Legacy saved one-year OIS analysis was not available:",
        error
      );
    }

    elements
      .vibrationStartDate
      .value =
        originalRange.startDate;

    elements
      .vibrationEndDate
      .value =
        originalRange.endDate;

    state.vibrationPreset =
      originalPreset;

    state.vibrationReport =
      null;

    state.vibrationReportRangeKey =
      originalRange.key;

    updateFbheVibrationPresetButtons();
    renderFbheVibrationShadow();

    return false;
  }


  function updateFbheVibrationPresetButtons() {
    document.querySelectorAll("[data-vibration-preset]").forEach(button => {
      button.classList.toggle("is-active", button.dataset.vibrationPreset === state.vibrationPreset);
    });
  }

  function applyFbheVibrationPreset(preset) {
    const endDate = maximumFbheVibrationDate();
    let startDate = "";

    if (preset === "cycle") {
      const range = defaultFbheVibrationRange();
      startDate = range.startDate;
    } else if (preset === "month") {
      startDate = `${endDate.slice(0, 7)}-01`;
    } else {
      const days = Number(preset);
      if (!Number.isFinite(days) || days < 1) return;
      startDate = addFbheVibrationDays(endDate, -(days - 1));
    }

    elements.vibrationStartDate.value = startDate;
    elements.vibrationEndDate.value = endDate;
    state.vibrationPreset = String(preset);
    state.vibrationReport = null;
    state.vibrationReportRangeKey = `${startDate}~${endDate}`;

    restoreCachedFbheVibrationReport(
      startDate,
      endDate
    );

    updateFbheVibrationPresetButtons();
    renderFbheVibrationShadow();
  }

  function canUseFbheVibrationShadow() {
    return Boolean(
      hasAuthenticatedWriteAccess() &&
      state.activeType === "fbhe" &&
      !isMobileMonitoringView() &&
      !isPublicMonitoringView()
    );
  }

  function fbheVibrationStateLabel(stateValue) {
    return ({
      running: "운전",
      stopped: "정지",
      anomaly: "전달 이상",
      unknown: "판정보류"
    })[stateValue] || "판정보류";
  }

  function fbheVibrationManualStateLabel(stateValue) {
    return ({
      running: "운전중",
      stopped: "정지",
      unknown: "이력 없음"
    })[stateValue] || "이력 없음";
  }

  function formatFbheVibrationValue(value) {
    if (value === null || value === undefined || value === "") return "-";
    const numberValue = Number(value);
    if (!Number.isFinite(numberValue)) return "-";
    return numberValue.toLocaleString("ko-KR", { maximumFractionDigits: 4 });
  }

  function formatFbheRuntimeHours(value) {
    const numberValue = Number(value);
    if (!Number.isFinite(numberValue)) return "-";
    if (numberValue >= 24) return formatDaysHours(numberValue);
    return `${Math.max(0, numberValue).toLocaleString("ko-KR", { maximumFractionDigits: 1 })}시간`;
  }

  function formatFbheSignedHours(value) {
    const numberValue = Number(value);
    if (!Number.isFinite(numberValue)) return "-";
    const sign = numberValue > 0 ? "+" : numberValue < 0 ? "-" : "±";
    return `${sign}${Math.abs(numberValue).toLocaleString("ko-KR", { maximumFractionDigits: 1 })}h`;
  }

  function formatFbheDateTimeShort(value) {
    if (!value) return "-";
    const text = formatKstDateTimeDisplay(value);
    return text === "-" ? "-" : text.replace(/^\d{4}-/, "");
  }

  function buildFbheVibrationQueueSummary(items = []) {
    const count = status => items.filter(item => item.status === status).length;
    const failedCount = count("failed") + count("expired");
    return {
      chunkCount: items.length,
      completeCount: count("complete"),
      pendingCount: count("pending"),
      processingCount: count("processing"),
      failedCount,
      missingCount: count("missing"),
      status: count("processing") > 0
        ? "processing"
        : count("pending") > 0
          ? "pending"
          : failedCount > 0
            ? "partial_failed"
            : items.length > 0 && count("complete") === items.length
              ? "complete"
              : "partial",
      items
    };
  }


  /* [FBHE-OIS-CALCULATED-APPLY-V8] */
  function finiteFbheApplyNumber(value) {
    if (
      value === null ||
      value === undefined ||
      String(value).trim() === ""
    ) {
      return null;
    }

    const numberValue = Number(value);
    return Number.isFinite(numberValue)
      ? numberValue
      : null;
  }

  function firstFbheOisRunningAtAfterReplacement(reportAsset) {
    const replacementAt = new Date(
      reportAsset?.lastReplacementAt || ""
    );

    if (Number.isNaN(replacementAt.getTime())) {
      return "";
    }

    const segments = Array.isArray(
      reportAsset?.runtime?.segments
    )
      ? reportAsset.runtime.segments
      : [];

    for (const segment of segments) {
      if (String(segment?.state || "") !== "running") {
        continue;
      }

      const startAt = new Date(segment.startAt);
      const endAt = new Date(segment.endAt);

      if (
        Number.isNaN(startAt.getTime()) ||
        Number.isNaN(endAt.getTime()) ||
        endAt <= replacementAt
      ) {
        continue;
      }

      return new Date(
        Math.max(
          startAt.getTime(),
          replacementAt.getTime()
        )
      ).toISOString();
    }

    return "";
  }

  function buildFbheOisApplyPlan(
    reportAsset,
    report = state.vibrationReport
  ) {
    const tagNumber = String(
      reportAsset?.tagNumber || ""
    )
      .trim()
      .toUpperCase();

    const currentAsset = findAsset(tagNumber);
    const runtime = reportAsset?.runtime || {};
    const queue = report?.queue || {};
    const chunkCount = Number(queue.chunkCount || 0);
    const completeCount = Number(queue.completeCount || 0);
    const failedCount =
      Number(queue.failedCount || 0) +
      Number(queue.missingCount || 0);

    const oisState = String(
      runtime.oisState ||
      reportAsset?.shadowState ||
      "unknown"
    );

    const cycleRuntimeHours =
      finiteFbheApplyNumber(
        runtime.cycleRuntimeHours
      );

    const registeredRuntimeHours =
      finiteFbheApplyNumber(
        runtime.registeredCycleRuntimeHours
      );

    const cycleCoveragePct =
      Number(runtime.cycleCoveragePct || 0);

    const rangeCoveragePct =
      Number(runtime.rangeCoveragePct || 0);

    const latestSampleAt = String(
      reportAsset?.latestSampleAt || ""
    );

    const latestSampleDate =
      new Date(latestSampleAt);

    const now =
      currentServerDate();

    const latestAgeHours =
      Number.isNaN(
        latestSampleDate.getTime()
      )
        ? Number.POSITIVE_INFINITY
        : (
            now.getTime() -
            latestSampleDate.getTime()
          ) /
          3600000;

    const startupPending =
      String(
        currentAsset?.cycleStartState ||
        "legacy"
      ) === "pending";

    const currentRunning =
      Boolean(
        currentAsset?.isRunning
      );

    const stateDecided =
      [
        "running",
        "stopped"
      ].includes(
        oisState
      );

    const stateFresh =
      latestAgeHours >= -0.1 &&
      latestAgeHours <= 3;

    const stateEligible =
      stateDecided &&
      stateFresh;

    const targetRunning =
      stateDecided
        ? oisState === "running"
        : currentRunning;

    const firstRunningAt =
      firstFbheOisRunningAtAfterReplacement(
        reportAsset
      );

    const requiresStartupCandidate =
      startupPending &&
      (
        (cycleRuntimeHours || 0) > 0.01 ||
        (
          stateEligible &&
          targetRunning
        )
      );

    let commonReason = "";

    if (
      !currentAsset ||
      currentAsset.blowerType !== "fbhe"
    ) {
      commonReason =
        "현재 FBHE 설비정보가 없습니다.";
    } else if (
      chunkCount < 1 ||
      completeCount !== chunkCount ||
      failedCount > 0
    ) {
      commonReason =
        "선택기간 OIS 구간을 모두 완료한 뒤 적용할 수 있습니다.";
    } else if (
      !currentAsset.lastReplacementAt
    ) {
      commonReason =
        "확정된 V-Belt 교체일이 없습니다.";
    } else if (
      runtime.cycleRangeComplete !== true
    ) {
      commonReason =
        "선택기간이 최근 V-Belt 교체일부터 현재까지를 모두 포함하지 않습니다.";
    } else if (
      cycleRuntimeHours === null ||
      cycleRuntimeHours < 0
    ) {
      commonReason =
        "교체 후 OIS 누적시간을 계산하지 못했습니다.";
    } else if (
      rangeCoveragePct < 95 ||
      cycleCoveragePct < 95
    ) {
      commonReason =
        "OIS 판정률이 95% 미만입니다.";
    } else if (
      !startupPending &&
      !String(
        currentAsset.cycleRuntimeRevision ||
        ""
      )
    ) {
      commonReason =
        "현재 Cycle revision을 확인할 수 없습니다.";
    }

    let runtimeReason =
      commonReason;

    if (
      !runtimeReason &&
      requiresStartupCandidate &&
      !stateEligible
    ) {
      runtimeReason =
        "기동 대기 Cycle은 현재 OIS 상태가 확정된 최신 자료가 있어야 시작할 수 있습니다.";
    } else if (
      !runtimeReason &&
      requiresStartupCandidate &&
      !firstRunningAt
    ) {
      runtimeReason =
        "교체 후 첫 기동시각을 OIS 운전구간에서 찾지 못했습니다.";
    }

    let stateReason =
      commonReason;

    if (
      !stateReason &&
      !stateDecided
    ) {
      stateReason =
        "현재 OIS 상태가 판정보류입니다.";
    } else if (
      !stateReason &&
      !stateFresh
    ) {
      stateReason =
        "최신 OIS 진동값이 3시간 이내 자료가 아닙니다.";
    } else if (
      !stateReason &&
      requiresStartupCandidate &&
      !firstRunningAt
    ) {
      stateReason =
        "교체 후 첫 기동시각을 OIS 운전구간에서 찾지 못했습니다.";
    }

    const runtimeDifferenceHours =
      registeredRuntimeHours === null ||
      cycleRuntimeHours === null
        ? null
        : cycleRuntimeHours -
          registeredRuntimeHours;

    const needsRuntimeCorrection =
      !startupPending &&
      (
        registeredRuntimeHours === null ||
        Math.abs(
          runtimeDifferenceHours || 0
        ) > 0.05
      );

    const runtimeHasChanges =
      Boolean(
        requiresStartupCandidate ||
        needsRuntimeCorrection
      );

    const requiresStartup =
      Boolean(
        requiresStartupCandidate &&
        !runtimeReason
      );

    const runtimeApplicable =
      Boolean(
        runtimeHasChanges &&
        !runtimeReason
      );

    const needsStateChange =
      stateDecided &&
      (
        startupPending
          ? (
              requiresStartupCandidate &&
              !targetRunning
            )
          : currentRunning !==
            targetRunning
      );

    const stateApplicable =
      Boolean(
        needsStateChange &&
        !stateReason &&
        (
          !startupPending ||
          runtimeApplicable
        )
      );

    const hasChanges =
      Boolean(
        runtimeHasChanges ||
        needsStateChange
      );

    const hasApplicableChanges =
      Boolean(
        runtimeApplicable ||
        stateApplicable
      );

    let reason = "";

    if (!hasChanges) {
      reason =
        startupPending
          ? "기동 대기·누적 0시간이 OIS 계산과 일치합니다."
          : "현재 카드 상태와 누적시간이 OIS 계산과 일치합니다.";
    } else if (
      !hasApplicableChanges
    ) {
      reason =
        runtimeHasChanges &&
        runtimeReason
          ? runtimeReason
          : stateReason ||
            "적용 가능한 OIS 계산값이 없습니다.";
    } else if (
      runtimeApplicable &&
      !stateApplicable &&
      stateReason
    ) {
      reason =
        "누적시간 적용 가능 · " +
        stateReason +
        " 현재 카드 상태는 유지합니다.";
    }

    return {
      tagNumber,
      displayName:
        reportAsset?.displayName ||
        currentAsset?.displayName ||
        tagNumber,
      currentAsset,
      reportAsset,
      runtime,
      oisState,
      targetRunning,
      currentRunning,
      cycleRuntimeHours,
      registeredRuntimeHours,
      runtimeDifferenceHours,
      rangeCoveragePct,
      cycleCoveragePct,
      latestSampleAt,
      latestAgeHours,
      startupPending,
      stateDecided,
      stateFresh,
      stateEligible,
      requiresStartupCandidate,
      requiresStartup,
      firstRunningAt,
      needsRuntimeCorrection,
      runtimeHasChanges,
      runtimeApplicable,
      runtimeReason,
      needsStateChange,
      stateApplicable,
      stateReason,
      hasChanges,
      hasApplicableChanges,
      eligible:
        hasApplicableChanges ||
        !hasChanges,
      reason
    };
  }

  function formatFbheOisApplyPlanLine(plan) {
    const beforeState =
      plan.startupPending
        ? "기동 대기"
        : (
            plan.currentRunning
              ? "운전"
              : "정지"
          );

    const beforeRuntime =
      plan.registeredRuntimeHours === null
        ? "-"
        : formatFbheRuntimeHours(
            plan.registeredRuntimeHours
          );

    const afterState =
      plan.targetRunning
        ? "운전"
        : "정지";

    const afterRuntime =
      formatFbheRuntimeHours(
        plan.cycleRuntimeHours
      );

    const changes = [];

    if (
      plan.runtimeApplicable
    ) {
      changes.push(
        "누적 " +
        beforeRuntime +
        " → " +
        afterRuntime
      );
    }

    if (
      plan.stateApplicable
    ) {
      changes.push(
        "상태 " +
        beforeState +
        " → " +
        afterState
      );
    } else if (
      plan.runtimeApplicable &&
      plan.stateReason
    ) {
      changes.push(
        "상태 유지 · " +
        plan.stateReason
      );
    }

    return (
      plan.displayName +
      " : " +
      (
        changes.join(" · ") ||
        plan.reason ||
        "변경 없음"
      )
    );
  }

  async function applyFbheOisPlanMutations(plan) {
    const range =
      selectedFbheVibrationRange();

    if (
      plan.requiresStartup &&
      plan.runtimeApplicable
    ) {
      const current =
        findAsset(
          plan.tagNumber
        );

      if (
        !current ||
        String(
          current.cycleStartState ||
          ""
        ) !== "pending"
      ) {
        throw new Error(
          plan.displayName +
          "의 기동 대기 상태가 변경되었습니다. 새로고침 후 다시 적용해 주세요."
        );
      }

      await apiRequest({
        method: "POST",
        body: {
          action: "startup",
          tagNumber:
            plan.tagNumber,
          eventDate:
            plan.firstRunningAt,
          expectedLastReplacementAt:
            current.lastReplacementAt,
          note:
            "OIS 진동 계산 적용 · 교체 후 첫 운전구간 감지"
        }
      });

      await loadData({
        silent: true,
        syncOperations: false
      });
    }

    let current =
      findAsset(
        plan.tagNumber
      );

    if (!current) {
      throw new Error(
        plan.displayName +
        "의 최신 카드 상태를 불러오지 못했습니다."
      );
    }

    if (
      plan.runtimeApplicable
    ) {
      if (
        String(
          current.cycleStartState ||
          ""
        ) === "pending"
      ) {
        throw new Error(
          plan.displayName +
          "의 Cycle이 아직 기동 대기 상태입니다."
        );
      }

      const stateNote =
        plan.stateApplicable
          ? (
              plan.targetRunning
                ? "OIS 운전"
                : "OIS 정지"
            )
          : "현재 카드 상태 유지";

      const note =
        "OIS 진동 누적시간 적용 · " +
        range.startDate +
        "~" +
        range.endDate +
        " · " +
        stateNote +
        " · 누적 " +
        Number(
          plan.cycleRuntimeHours
        ).toFixed(2) +
        "h · Cycle 판정률 " +
        Number(
          plan.cycleCoveragePct
        ).toFixed(1) +
        "%";

      await apiRequest({
        method: "POST",
        body: {
          action: "runtime",
          tagNumber:
            plan.tagNumber,
          runtimeHours:
            plan.cycleRuntimeHours,
          expectedCycleRuntimeRevision:
            current.cycleRuntimeRevision ||
            "",
          note
        }
      });

      await loadData({
        silent: true,
        syncOperations: false
      });

      current =
        findAsset(
          plan.tagNumber
        );

      if (!current) {
        throw new Error(
          plan.displayName +
          "의 누적시간 적용 후 상태를 불러오지 못했습니다."
        );
      }
    }

    if (
      plan.stateApplicable &&
      Boolean(
        current.isRunning
      ) !==
        plan.targetRunning
    ) {
      await apiRequest({
        method: "POST",
        body: {
          action: "runtime_state",
          tagNumber:
            plan.tagNumber,
          eventDate:
            currentServerDate()
              .toISOString(),
          isRunning:
            plan.targetRunning,
          expectedCycleRuntimeRevision:
            current.cycleRuntimeRevision ||
            "",
          note:
            "OIS 진동 계산 적용 · 현재 상태 " +
            (
              plan.targetRunning
                ? "운전"
                : "정지"
            )
        }
      });

      await loadData({
        silent: true,
        syncOperations: false
      });
    }
  }

  async function applyFbheOisCalculatedResults() {
    if (
      stopMobileMutation() ||
      state.busy ||
      state.vibrationPolling ||
      state.vibrationApplying
    ) {
      return;
    }

    const report =
      state.vibrationReport;

    const selected =
      selectedFbheVibrationRange();

    if (
      !report ||
      report.startDate !==
        selected.startDate ||
      report.endDate !==
        selected.endDate
    ) {
      showToast(
        "현재 선택기간의 OIS 계산 결과를 먼저 조회해 주세요.",
        "error"
      );
      return;
    }

    const plans =
      (
        report.assets || []
      ).map(
        asset =>
          buildFbheOisApplyPlan(
            asset,
            report
          )
      );

    const blocked =
      plans.filter(
        plan =>
          plan.hasChanges &&
          !plan.hasApplicableChanges
      );

    const changed =
      plans.filter(
        plan =>
          plan.hasApplicableChanges
      );

    const runtimePlans =
      changed.filter(
        plan =>
          plan.runtimeApplicable
      );

    const statePlans =
      changed.filter(
        plan =>
          plan.stateApplicable
      );

    if (
      changed.length === 0
    ) {
      showToast(
        blocked[0]?.reason ||
        "현재 적용 가능한 OIS 계산값이 없습니다."
      );
      return;
    }

    const preview =
      changed
        .map(
          formatFbheOisApplyPlanLine
        )
        .join("\n");

    const excludedText =
      blocked.length > 0
        ? (
            "\n\n적용 제외 " +
            blocked.length +
            "대:\n" +
            blocked
              .map(
                plan =>
                  plan.displayName +
                  " · " +
                  plan.reason
              )
              .join("\n")
          )
        : "";

    const stateHoldCount =
      changed.filter(
        plan =>
          plan.runtimeApplicable &&
          !plan.stateApplicable &&
          Boolean(
            plan.stateReason
          )
      ).length;

    const confirmed =
      window.confirm(
        "OIS 진동 계산 결과 중 적용 가능한 값만 실제 카드에 반영합니다.\n\n" +
        preview +
        excludedText +
        (
          stateHoldCount > 0
            ? (
                "\n\n현재 OIS 상태가 판정보류이거나 최신성이 부족한 " +
                stateHoldCount +
                "대는 누적시간만 반영하고 기존 카드의 기동·정지 상태를 유지합니다."
              )
            : ""
        ) +
        "\n\n교체일·교체주기는 변경하지 않습니다. 누적시간 보정과 필요한 기동·정지 변경은 기존 이력에 기록됩니다.\n\n계속할까요?"
      );

    if (!confirmed) {
      return;
    }

    state.vibrationApplying =
      true;

    setBusy(
      true
    );

    renderFbheVibrationShadow();

    const failures = [];

    let runtimeAppliedCount = 0;
    let stateAppliedCount = 0;

    try {
      for (
        let index = 0;
        index <
          changed.length;
        index += 1
      ) {
        const plan =
          changed[index];

        elements.vibrationStatus.dataset.state =
          "running";

        elements.vibrationStatus.textContent =
          "OIS 계산값 적용 중 · " +
          (index + 1) +
          "/" +
          changed.length +
          " · " +
          plan.displayName;

        try {
          await applyFbheOisPlanMutations(
            plan
          );

          if (
            plan.runtimeApplicable
          ) {
            runtimeAppliedCount += 1;
          }

          if (
            plan.stateApplicable
          ) {
            stateAppliedCount += 1;
          }
        } catch (error) {
          failures.push({
            displayName:
              plan.displayName,
            message:
              error?.message ||
              "적용 실패"
          });

          console.error(
            "FBHE OIS 계산값 적용 실패:",
            plan,
            error
          );
        }
      }

      await loadData({
        silent: true,
        syncOperations: false
      });

      await loadFbheVibrationShadowReport({
        silent: true
      }).catch(
        error => {
          console.warn(
            "FBHE OIS 적용 후 재분석 실패:",
            error
          );
        }
      );

      const appliedSummary =
        "누적시간 " +
        runtimeAppliedCount +
        "대 · 상태 " +
        stateAppliedCount +
        "대";

      if (
        failures.length > 0
      ) {
        showToast(
          "OIS 계산값 적용 · " +
          appliedSummary +
          " · 실패 " +
          failures.length +
          "대. 새로고침 후 다시 확인해 주세요.",
          "error"
        );
      } else {
        showToast(
          "OIS 계산값 적용 완료 · " +
          appliedSummary
        );
      }
    } finally {
      state.vibrationApplying =
        false;

      setBusy(
        false
      );

      renderFbheVibrationShadow();
    }
  }

  function renderFbheVibrationShadow() {
    const allowed = canUseFbheVibrationShadow();
    elements.vibrationShadowPanel.hidden = !allowed;

    if (elements.vibrationQueryButton) {
      elements.vibrationQueryButton.hidden = true;
    }
    if (elements.vibrationApplyButton) {
      elements.vibrationApplyButton.hidden = true;
      elements.vibrationApplyButton.disabled = true;
    }
    if (!allowed) return;

    if (!elements.vibrationStartDate.value || !elements.vibrationEndDate.value) {
      const range = defaultFbheVibrationRange();
      elements.vibrationStartDate.value = range.startDate;
      elements.vibrationEndDate.value = range.endDate;
      state.vibrationPreset = range.preset;
    }

    updateFbheVibrationPresetButtons();
    const selected = selectedFbheVibrationRange();
    const report = state.vibrationReport;
    const reportMatchesRange = report && report.startDate === selected.startDate && report.endDate === selected.endDate;

    elements.vibrationQueryButton.disabled = false;
    elements.vibrationQueryButton.textContent = "조회하기";

    const vibrationRunButton =
      document.getElementById("vibrationRunButton");

    if (vibrationRunButton instanceof HTMLButtonElement) {
      vibrationRunButton.disabled =
        state.vibrationPolling ||
        state.busy;

      vibrationRunButton.textContent =
        state.vibrationPolling
          ? (
              state.vibrationClientAnalysis
                ? "분석 중..."
                : "조회 중..."
            )
          : "OIS 조회";
    }

    elements.vibrationRequeryButton.disabled =
      state.vibrationPolling ||
      state.busy;

    elements.vibrationRequeryButton.textContent = "전체 재조회";

    if (!reportMatchesRange) {
      elements.vibrationHeadline.textContent = `현재상태·기동/정지·누적시간 분석 대기 · ${selected.dayCount || 0}일`;
      elements.vibrationStatus.dataset.state = "idle";
      elements.vibrationStatus.textContent = selected.dayCount > 366
        ? "한 번에 최대 1년(366일)까지 조회할 수 있습니다."
        : `${selected.startDate || "시작일"} ~ ${selected.endDate || "종료일"} 기간의 저장자료를 불러오거나 OIS에서 새로 조회할 수 있습니다.`;
      elements.vibrationMetrics.hidden = true;
      elements.vibrationMetrics.replaceChildren();
      elements.vibrationTableWrap.hidden = true;
      elements.vibrationBody.replaceChildren();
      elements.vibrationEmpty.hidden = false;
      return;
    }

    const queue = report.queue || {};
    const chunkCount = Number(queue.chunkCount || 0);
    const completeCount = Number(queue.completeCount || 0);
    const activeCount = Number(queue.pendingCount || 0) + Number(queue.processingCount || 0);
    const failedCount = Number(queue.failedCount || 0);

    if (activeCount > 0) {
      elements.vibrationHeadline.textContent = `OIS 기간 수집 중 · ${completeCount}/${chunkCount}구간 완료`;
      elements.vibrationStatus.dataset.state = "running";
      elements.vibrationStatus.textContent = Number(queue.processingCount || 0) > 0
        ? `회사 PC OIS Agent가 31일 단위 진동자료를 수집하고 있습니다. 완료 ${completeCount} · 처리 중 ${Number(queue.processingCount || 0)} · 대기 ${Number(queue.pendingCount || 0)}`
        : `OIS Agent 처리 대기 중입니다. 완료 ${completeCount} · 대기 ${Number(queue.pendingCount || 0)}`;
      elements.vibrationMetrics.hidden = true;
      elements.vibrationTableWrap.hidden = true;
      elements.vibrationEmpty.hidden = true;
      return;
    }

    const assets = Array.isArray(report.assets) ? report.assets : [];
    const applyPlans = assets.map(asset =>
      buildFbheOisApplyPlan(
        asset,
        report
      )
    );

    const applicablePlans =
      applyPlans.filter(
        plan =>
          plan.hasApplicableChanges
      );

    const runtimeApplyCount =
      applicablePlans.filter(
        plan =>
          plan.runtimeApplicable
      ).length;

    const stateApplyCount =
      applicablePlans.filter(
        plan =>
          plan.stateApplicable
      ).length;

    const applyChangeCount =
      applicablePlans.length;

    const applyBlockedCount =
      applyPlans.filter(
        plan =>
          plan.hasChanges &&
          !plan.hasApplicableChanges
      ).length;

    const stateHoldCount =
      applyPlans.filter(
        plan =>
          plan.runtimeApplicable &&
          !plan.stateApplicable &&
          Boolean(
            plan.stateReason
          )
      ).length;

    if (elements.vibrationApplyButton) {
      elements.vibrationApplyButton.hidden = false;

      elements.vibrationApplyButton.disabled =
        state.busy ||
        state.vibrationPolling ||
        state.vibrationApplying ||
        applyChangeCount < 1;

      elements.vibrationApplyButton.textContent =
        state.vibrationApplying
          ? "OIS 계산값 적용 중..."
          : runtimeApplyCount > 0 &&
              stateApplyCount === 0
            ? "누적시간 적용 " +
              runtimeApplyCount +
              "대"
            : applyChangeCount > 0
              ? "OIS 계산값 적용 " +
                applyChangeCount +
                "대"
              : "적용 가능한 계산값 없음";

      elements.vibrationApplyButton.title =
        stateHoldCount > 0
          ? (
              "누적시간 " +
              runtimeApplyCount +
              "대는 적용할 수 있습니다. 현재상태 판정보류 또는 최신성 미충족 " +
              stateHoldCount +
              "대는 기존 카드의 기동·정지 상태를 유지합니다."
            )
          : applyBlockedCount > 0
            ? (
                "검증 조건 미충족 " +
                applyBlockedCount +
                "대는 제외됩니다."
              )
            : "검증된 누적시간과 현재상태 변경만 실제 카드에 반영합니다.";
    }

    if (assets.length === 0) {
      elements.vibrationHeadline.textContent = failedCount > 0
        ? "OIS 기간조회 실패 · 자동 반영 없음"
        : "저장자료 없음 · 자동 반영 없음";
      elements.vibrationStatus.dataset.state = failedCount > 0 ? "error" : "idle";
      elements.vibrationStatus.textContent = failedCount > 0
        ? `${failedCount}개 구간 조회에 실패했습니다. OIS 이어조회를 실행하세요.`
        : "이 기간의 FBHE 진동 분석자료가 아직 없습니다.";
      elements.vibrationMetrics.hidden = true;
      elements.vibrationTableWrap.hidden = true;
      elements.vibrationEmpty.hidden = false;
      return;
    }

    const summary = report.summary || {};
    const averageCoveragePct = Number(summary.averageCoveragePct || 0);
    elements.vibrationHeadline.textContent = [
      `${selected.startDate} ~ ${selected.endDate}`,
      `${selected.dayCount}일`,
      `OIS 상태 ${Number(summary.shadowDecidedCount || 0)}/6대`,
      runtimeApplyCount > 0
        ? `누적시간 적용 가능 ${runtimeApplyCount}대`
        : stateApplyCount > 0
          ? `상태 적용 가능 ${stateApplyCount}대`
          : "적용 가능한 계산값 없음"
    ].join(" · ");

    const warnings = [];
    if (failedCount > 0) warnings.push(`구간 실패 ${failedCount}개`);
    if (Number(summary.mismatchCount || 0) > 0) warnings.push(`카드상태 불일치 ${Number(summary.mismatchCount)}대`);
    if (Number(summary.anomalyCount || 0) > 0) warnings.push(`동력전달 이상 후보 ${Number(summary.anomalyCount)}건`);
    if (averageCoveragePct < 90) warnings.push(`평균 판정률 ${averageCoveragePct.toFixed(1)}%`);

    elements.vibrationStatus.dataset.state =
      warnings.length > 0
        ? "warning"
        : "complete";

    const stateDeferredCount =
      applyPlans.filter(
        plan =>
          !plan.stateEligible
      ).length;

    const applyMessage =
      runtimeApplyCount > 0
        ? (
            "OIS 누적시간 " +
            runtimeApplyCount +
            "대 적용 가능" +
            (
              stateDeferredCount > 0
                ? (
                    " · 현재상태 판정보류/최신성 미충족 " +
                    stateDeferredCount +
                    "대는 카드 상태 유지"
                  )
                : ""
            )
          )
        : stateApplyCount > 0
          ? (
              "OIS 현재상태 " +
              stateApplyCount +
              "대 적용 가능"
            )
          : "현재 적용 가능한 계산값이 없습니다.";

    elements.vibrationStatus.textContent =
      [
        warnings.length > 0
          ? warnings.join(" · ")
          : "",
        applyMessage
      ]
        .filter(Boolean)
        .join(" · ");

    const metrics = [
      ["OIS 구간", `${Number(summary.completeChunkCount || 0)}/${Number(summary.chunkCount || 0)}`],
      ["상태 판정", `${Number(summary.shadowDecidedCount || 0)}/6대`],
      ["평균 판정률", `${averageCoveragePct.toLocaleString("ko-KR", { maximumFractionDigits: 1 })}%`],
      ["기동·정지 전환", `${Number(summary.transitionCount || 0)}건`]
    ];
    elements.vibrationMetrics.innerHTML = metrics.map(([label, value]) => `
      <div class="vibration-shadow-metric">
        <span>${escapeHtml(label)}</span>
        <strong>${escapeHtml(value)}</strong>
      </div>
    `).join("");
    elements.vibrationMetrics.hidden = false;

    const rows = assets.map(asset => {
      const runtime = asset.runtime || {};
      const oisState = runtime.oisState || asset.shadowState || "unknown";
      const stateClass = oisState === "running" ? "running" : oisState === "stopped" ? "stopped" : "unknown";
      const rangeCoverage = Number(runtime.rangeCoveragePct || 0);
      const cycleCoverage = Number(runtime.cycleCoveragePct || 0);
      const cycleRuntime = Number(runtime.cycleRuntimeHours);
      const registeredRuntime = Number(runtime.registeredCycleRuntimeHours);
      const runtimeDifference = Number(runtime.runtimeDifferenceHours);
      const hasCycleRuntime = Number.isFinite(cycleRuntime);
      const hasRegisteredRuntime = Number.isFinite(registeredRuntime);
      const latestSample = asset.latestSampleAt ? formatFbheDateTimeShort(asset.latestSampleAt) : "-";
      const cycleNote = !asset.lastReplacementAt
        ? "교체일 없음"
        : runtime.cycleRangeComplete === false
          ? "선택기간이 교체일보다 늦어 일부만 계산"
          : `판정률 ${cycleCoverage.toLocaleString("ko-KR", { maximumFractionDigits: 1 })}%`;
      const differenceText = hasCycleRuntime && hasRegisteredRuntime
        ? `등록 ${formatFbheRuntimeHours(registeredRuntime)} · 차이 ${formatFbheSignedHours(runtimeDifference)}`
        : (hasRegisteredRuntime ? `등록 ${formatFbheRuntimeHours(registeredRuntime)}` : "등록 누적 없음");
      const rowClasses = [
        asset.comparison === "mismatch" ? "mismatch" : "",
        Number(asset.anomalyCount || 0) > 0 ? "anomaly" : ""
      ].filter(Boolean).join(" ");

      return `
        <tr class="${rowClasses}">
          <td>
            <strong>${escapeHtml(asset.displayName || asset.tagNumber)}</strong>
            <small>${escapeHtml(asset.tagNumber || "-")}</small>
          </td>
          <td>
            <span class="vibration-shadow-pill ${stateClass}">${escapeHtml(fbheVibrationStateLabel(oisState))}</span>
            <small>현재 카드 ${escapeHtml(fbheVibrationManualStateLabel(asset.currentCardState))}</small>
          </td>
          <td>
            <strong>${escapeHtml(formatFbheRuntimeHours(runtime.rangeRunningHours))}</strong>
            <small>판정률 ${rangeCoverage.toLocaleString("ko-KR", { maximumFractionDigits: 1 })}% · 미판정 ${escapeHtml(formatFbheRuntimeHours(runtime.rangeUnknownHours))}</small>
          </td>
          <td>
            <strong>${escapeHtml(hasCycleRuntime ? formatFbheRuntimeHours(cycleRuntime) : "-")}</strong>
            <small>${escapeHtml(cycleNote)}</small>
            <small>${escapeHtml(differenceText)}</small>
          </td>
          <td>
            <small><b>기동</b> ${escapeHtml(formatFbheDateTimeShort(runtime.latestStartAt))}</small>
            <small><b>정지</b> ${escapeHtml(formatFbheDateTimeShort(runtime.latestStopAt))}</small>
          </td>
          <td>
            <strong>${Number(asset.successfulSensorCount || 0)}/4 TAG</strong>
            <small>${Number(asset.samplePointCount || 0).toLocaleString("ko-KR")}시간점 · 최신 ${escapeHtml(latestSample)}</small>
          </td>
        </tr>
      `;
    }).join("");

    elements.vibrationBody.innerHTML = rows;
    elements.vibrationTableWrap.hidden = rows.length === 0;
    elements.vibrationEmpty.hidden = rows.length > 0;
  }


  /* [FBHE-OIS-CHUNK-ANALYSIS-V5] */
  function buildFbheVibrationAnalysisChunks(startDate, endDate) {
    const chunks = [];
    let cursor = startDate;
    let guard = 0;

    while (
      cursor &&
      cursor <= endDate &&
      guard < 12
    ) {
      const candidateEnd =
        addFbheVibrationDays(
          cursor,
          30
        );
      const chunkEnd =
        candidateEnd &&
        candidateEnd < endDate
          ? candidateEnd
          : endDate;

      chunks.push({
        startDate: cursor,
        endDate: chunkEnd,
        dayCount:
          countFbheVibrationDays(
            cursor,
            chunkEnd
          )
      });

      cursor =
        addFbheVibrationDays(
          chunkEnd,
          1
        );
      guard += 1;
    }

    return chunks;
  }

  function finiteFbheReportNumber(value) {
    if (
      value === null ||
      value === undefined ||
      value === ""
    ) {
      return null;
    }

    const numberValue =
      Number(value);

    return Number.isFinite(numberValue)
      ? numberValue
      : null;
  }

  function roundFbheReportNumber(
    value,
    digits = 3
  ) {
    const numberValue =
      finiteFbheReportNumber(value);

    if (numberValue === null) {
      return null;
    }

    const factor =
      10 ** Math.max(
        0,
        Number(digits) || 0
      );

    return (
      Math.round(
        numberValue *
        factor
      ) /
      factor
    );
  }

  function latestFbheReportDateTime(
    values
  ) {
    return (values || [])
      .filter(Boolean)
      .sort(
        (left, right) =>
          String(left).localeCompare(
            String(right)
          )
      )
      .at(-1) || "";
  }

  function mergeFbheRuntimeSegmentsClient(
    segments
  ) {
    const output = [];

    for (
      const segment of
      (segments || [])
        .filter(Boolean)
        .sort(
          (left, right) =>
            String(left.startAt || "")
              .localeCompare(
                String(right.startAt || "")
              )
        )
    ) {
      const state =
        String(segment.state || "");
      const startAt =
        String(segment.startAt || "");
      const endAt =
        String(segment.endAt || "");

      if (
        !state ||
        !startAt ||
        !endAt ||
        new Date(endAt) <=
          new Date(startAt)
      ) {
        continue;
      }

      const previous =
        output.at(-1);

      if (
        previous &&
        previous.state === state &&
        previous.endAt === startAt
      ) {
        previous.endAt = endAt;
        previous.hours =
          roundFbheReportNumber(
            (
              new Date(endAt).getTime() -
              new Date(
                previous.startAt
              ).getTime()
            ) /
            3600000,
            3
          );
        continue;
      }

      output.push({
        state,
        startAt,
        endAt,
        hours:
          roundFbheReportNumber(
            finiteFbheReportNumber(
              segment.hours
            ) ??
            (
              (
                new Date(
                  endAt
                ).getTime() -
                new Date(
                  startAt
                ).getTime()
              ) /
              3600000
            ),
            3
          )
      });
    }

    return output;
  }

  function firstFbheDefiniteRuntimeState(
    segments
  ) {
    const segment =
      (segments || []).find(
        item =>
          ["running", "stopped"]
            .includes(
              String(
                item?.state ||
                ""
              )
            )
      );

    return segment
      ? {
          state:
            String(segment.state),
          at:
            String(
              segment.startAt ||
              ""
            )
        }
      : null;
  }

  function lastFbheDefiniteRuntimeState(
    segments
  ) {
    const safe =
      [...(segments || [])]
        .reverse();

    const segment =
      safe.find(
        item =>
          ["running", "stopped"]
            .includes(
              String(
                item?.state ||
                ""
              )
            )
      );

    return segment
      ? {
          state:
            String(segment.state),
          at:
            String(
              segment.endAt ||
              segment.startAt ||
              ""
            )
        }
      : null;
  }

  function aggregateFbheVibrationChunkReports(
    reports,
    range,
    analysisErrors = []
  ) {
    const orderedReports =
      (reports || [])
        .filter(
          report =>
            report &&
            report.ok !== false
        )
        .sort(
          (left, right) =>
            String(
              left.startDate ||
              ""
            ).localeCompare(
              String(
                right.startDate ||
                ""
              )
            )
        );

    const queueItems = [];

    for (
      const report of
      orderedReports
    ) {
      const items =
        Array.isArray(
          report?.queue?.items
        )
          ? report.queue.items
          : [];

      if (items.length > 0) {
        queueItems.push(
          ...items
        );
      }
    }

    for (
      const failed of
      analysisErrors || []
    ) {
      queueItems.push({
        id: "",
        targetDate:
          `${failed.startDate || ""}~${failed.endDate || ""}`,
        status:
          "failed",
        requestedAt: "",
        startedAt: "",
        completedAt: "",
        errorMessage:
          failed.message ||
          "저장자료 구간 분석 실패",
        expiresAt: "",
        updatedAt: ""
      });
    }

    const queue =
      buildFbheVibrationQueueSummary(
        queueItems
      );

    const selectedChunks =
      buildFbheVibrationAnalysisChunks(
        range.startDate,
        range.endDate
      );

    queue.chunkCount =
      selectedChunks.length;

    const assetMap =
      new Map();

    for (
      const report of
      orderedReports
    ) {
      for (
        const asset of
        Array.isArray(
          report.assets
        )
          ? report.assets
          : []
      ) {
        const tagNumber =
          String(
            asset?.tagNumber ||
            ""
          ).toUpperCase();

        if (!tagNumber) {
          continue;
        }

        if (
          !assetMap.has(
            tagNumber
          )
        ) {
          assetMap.set(
            tagNumber,
            []
          );
        }

        assetMap
          .get(tagNumber)
          .push({
            report,
            asset
          });
      }
    }

    const assets = [];

    for (
      const [
        tagNumber,
        parts
      ] of assetMap
    ) {
      const orderedParts =
        [...parts].sort(
          (left, right) =>
            String(
              left.report.startDate ||
              ""
            ).localeCompare(
              String(
                right.report.startDate ||
                ""
              )
            )
        );

      const latestPart =
        orderedParts.at(-1);
      const latestAsset =
        latestPart?.asset || {};
      const runtimes =
        orderedParts
          .map(
            part =>
              part.asset?.runtime ||
              null
          )
          .filter(Boolean);

      const sumRuntime =
        field =>
          roundFbheReportNumber(
            runtimes.reduce(
              (sum, runtime) => {
                const value =
                  finiteFbheReportNumber(
                    runtime?.[field]
                  );

                return (
                  sum +
                  (
                    value === null
                      ? 0
                      : value
                  )
                );
              },
              0
            ),
            3
          ) || 0;

      const rangeRunningHours =
        sumRuntime(
          "rangeRunningHours"
        );
      const rangeStoppedHours =
        sumRuntime(
          "rangeStoppedHours"
        );
      const rangeAnomalyHours =
        sumRuntime(
          "rangeAnomalyHours"
        );
      const rangeUnknownHours =
        sumRuntime(
          "rangeUnknownHours"
        );
      const rangeTotalHours =
        sumRuntime(
          "rangeTotalHours"
        );

      const classifiedHours =
        rangeRunningHours +
        rangeStoppedHours;

      const rangeCoveragePct =
        rangeTotalHours > 0
          ? roundFbheReportNumber(
              (
                classifiedHours /
                rangeTotalHours
              ) *
              100,
              1
            ) || 0
          : 0;

      const cycleWindowHours =
        sumRuntime(
          "cycleWindowHours"
        );

      const cycleRuntimeValues =
        runtimes
          .map(
            runtime =>
              finiteFbheReportNumber(
                runtime
                  ?.cycleRuntimeHours
              )
          )
          .filter(
            value =>
              value !== null
          );

      const cycleCoverageValues =
        runtimes
          .map(
            runtime =>
              finiteFbheReportNumber(
                runtime
                  ?.cycleCoverageHours
              )
          )
          .filter(
            value =>
              value !== null
          );

      const cycleRuntimeHours =
        cycleRuntimeValues.length > 0
          ? roundFbheReportNumber(
              cycleRuntimeValues.reduce(
                (sum, value) =>
                  sum + value,
                0
              ),
              3
            )
          : null;

      const cycleCoverageHours =
        cycleCoverageValues.length > 0
          ? roundFbheReportNumber(
              cycleCoverageValues.reduce(
                (sum, value) =>
                  sum + value,
                0
              ),
              3
            )
          : null;

      const cycleCoveragePct =
        cycleWindowHours > 0 &&
        cycleCoverageHours !== null
          ? roundFbheReportNumber(
              (
                cycleCoverageHours /
                cycleWindowHours
              ) *
              100,
              1
            ) || 0
          : 0;

      const cycleStartAt =
        runtimes
          .map(
            runtime =>
              String(
                runtime
                  ?.cycleStartAt ||
                ""
              )
          )
          .find(Boolean) || "";

      const rangeStartAt =
        new Date(
          `${range.startDate}T00:00:00+09:00`
        );

      const cycleStartDate =
        new Date(
          cycleStartAt
        );

      const cycleRangeComplete =
        Boolean(
          cycleStartAt
        ) &&
        !Number.isNaN(
          rangeStartAt.getTime()
        ) &&
        !Number.isNaN(
          cycleStartDate.getTime()
        )
          ? cycleStartDate >=
            rangeStartAt
          : false;

      const registeredRuntime =
        [...runtimes]
          .reverse()
          .map(
            runtime =>
              finiteFbheReportNumber(
                runtime
                  ?.registeredCycleRuntimeHours
              )
          )
          .find(
            value =>
              value !== null
          );

      const runtimeDifferenceHours =
        cycleRuntimeHours !== null &&
        registeredRuntime !==
          undefined &&
        registeredRuntime !== null
          ? roundFbheReportNumber(
              cycleRuntimeHours -
              registeredRuntime,
              3
            )
          : null;

      const combinedSegments =
        mergeFbheRuntimeSegmentsClient(
          runtimes.flatMap(
            runtime =>
              Array.isArray(
                runtime?.segments
              )
                ? runtime.segments
                : []
          )
        );

      let transitionCount =
        runtimes.reduce(
          (sum, runtime) =>
            sum +
            Number(
              runtime
                ?.transitionCount ||
              0
            ),
          0
        );

      const boundaryTransitions = [];
      let previousDefinite = null;

      for (
        const part of
        orderedParts
      ) {
        const runtime =
          part.asset?.runtime ||
          {};
        const segments =
          Array.isArray(
            runtime.segments
          )
            ? runtime.segments
            : [];

        const first =
          firstFbheDefiniteRuntimeState(
            segments
          );
        const last =
          lastFbheDefiniteRuntimeState(
            segments
          );

        if (
          previousDefinite &&
          first &&
          previousDefinite.state !==
            first.state
        ) {
          transitionCount += 1;

          boundaryTransitions.push({
            type:
              first.state ===
              "running"
                ? "start"
                : "stop",
            estimatedAt:
              first.at ||
              part.report
                ?.analysis
                ?.startAt ||
              "",
            method:
              "chunk_boundary",
            confidence:
              "estimated"
          });
        }

        if (last) {
          previousDefinite =
            last;
        }
      }

      const latestStartAt =
        latestFbheReportDateTime(
          [
            ...runtimes.map(
              runtime =>
                runtime
                  ?.latestStartAt
            ),
            ...boundaryTransitions
              .filter(
                item =>
                  item.type ===
                  "start"
              )
              .map(
                item =>
                  item.estimatedAt
              )
          ]
        );

      const latestStopAt =
        latestFbheReportDateTime(
          [
            ...runtimes.map(
              runtime =>
                runtime
                  ?.latestStopAt
            ),
            ...boundaryTransitions
              .filter(
                item =>
                  item.type ===
                  "stop"
              )
              .map(
                item =>
                  item.estimatedAt
              )
          ]
        );

      const combinedTransitions =
        [
          ...orderedParts.flatMap(
            part =>
              Array.isArray(
                part.asset
                  ?.transitions
              )
                ? part.asset
                    .transitions
                : []
          ),
          ...boundaryTransitions
        ]
          .filter(
            item =>
              item &&
              item.type &&
              item.estimatedAt
          )
          .filter(
            (
              item,
              index,
              array
            ) =>
              array.findIndex(
                candidate =>
                  candidate.type ===
                    item.type &&
                  candidate
                    .estimatedAt ===
                    item.estimatedAt
              ) === index
          )
          .sort(
            (left, right) =>
              String(
                left.estimatedAt
              ).localeCompare(
                String(
                  right.estimatedAt
                )
              )
          );

      const latestSampleAt =
        latestFbheReportDateTime(
          orderedParts.map(
            part =>
              part.asset
                ?.latestSampleAt
          )
        );

      const latestSamplePart =
        [...orderedParts]
          .reverse()
          .find(
            part =>
              part.asset
                ?.latestSampleAt ===
              latestSampleAt
          ) ||
        latestPart;

      const latestRuntime =
        latestPart?.asset
          ?.runtime || {};

      assets.push({
        ...latestAsset,
        tagNumber,
        lastReplacementAt:
          latestAsset
            .lastReplacementAt ||
          cycleStartAt,
        successfulSensorCount:
          Math.max(
            0,
            ...orderedParts.map(
              part =>
                Number(
                  part.asset
                    ?.successfulSensorCount ||
                  0
                )
            )
          ),
        failedSensorCount:
          Number(
            latestAsset
              ?.failedSensorCount ||
            0
          ),
        failedSensors:
          Array.isArray(
            latestAsset
              ?.failedSensors
          )
            ? latestAsset
                .failedSensors
            : [],
        samplePointCount:
          orderedParts.reduce(
            (sum, part) =>
              sum +
              Number(
                part.asset
                  ?.samplePointCount ||
                0
              ),
            0
          ),
        latestSampleAt,
        latest:
          latestSamplePart
            ?.asset
            ?.latest ||
          latestAsset.latest ||
          null,
        cluster:
          latestAsset.cluster ||
          null,
        runtime: {
          ...latestRuntime,
          rangeRunningHours,
          rangeStoppedHours,
          rangeAnomalyHours,
          rangeUnknownHours,
          rangeCoveragePct,
          rangeTotalHours,
          oisState:
            latestRuntime
              ?.oisState ||
            latestAsset
              ?.shadowState ||
            "unknown",
          latestStartAt,
          latestStopAt,
          transitionCount,
          segments:
            combinedSegments
              .slice(-500),
          cycleStartAt,
          cycleWindowStartAt:
            runtimes
              .map(
                runtime =>
                  String(
                    runtime
                      ?.cycleWindowStartAt ||
                    ""
                  )
              )
              .find(Boolean) ||
            "",
          cycleWindowHours,
          cycleRuntimeHours,
          cycleCoverageHours,
          cycleCoveragePct,
          cycleRangeComplete,
          registeredCycleRuntimeHours:
            registeredRuntime ===
              undefined
              ? null
              : registeredRuntime,
          runtimeDifferenceHours
        },
        transitions:
          combinedTransitions
            .slice(-1000),
        unrecordedTransitionCount:
          orderedParts.reduce(
            (sum, part) =>
              sum +
              Number(
                part.asset
                  ?.unrecordedTransitionCount ||
                0
              ),
            0
          ),
        anomalyCount:
          orderedParts.reduce(
            (sum, part) =>
              sum +
              Number(
                part.asset
                  ?.anomalyCount ||
                0
              ),
            0
          )
      });
    }

    assets.sort(
      (left, right) => {
        const unitOrder =
          String(
            left.unitNo ||
            ""
          ).localeCompare(
            String(
              right.unitNo ||
              ""
            )
          );

        if (unitOrder !== 0) {
          return unitOrder;
        }

        return String(
          left.positionLabel ||
          left.tagNumber ||
          ""
        ).localeCompare(
          String(
            right.positionLabel ||
            right.tagNumber ||
            ""
          )
        );
      }
    );

    const coverageValues =
      assets
        .map(
          asset =>
            finiteFbheReportNumber(
              asset.runtime
                ?.rangeCoveragePct
            )
        )
        .filter(
          value =>
            value !== null
        );

    const sourceReports =
      orderedReports
        .map(
          report =>
            report.source ||
            null
        )
        .filter(Boolean);

    const summary = {
      assetCount:
        assets.length,
      shadowDecidedCount:
        assets.filter(
          asset =>
            (
              asset.runtime
                ?.oisState ||
              asset.shadowState ||
              "unknown"
            ) !== "unknown"
        ).length,
      matchCount:
        assets.filter(
          asset =>
            asset.comparison ===
            "match"
        ).length,
      mismatchCount:
        assets.filter(
          asset =>
            asset.comparison ===
            "mismatch"
        ).length,
      unknownCount:
        assets.filter(
          asset =>
            (
              asset.runtime
                ?.oisState ||
              asset.shadowState ||
              "unknown"
            ) === "unknown"
        ).length,
      transitionCount:
        assets.reduce(
          (sum, asset) =>
            sum +
            Number(
              asset.runtime
                ?.transitionCount ||
              0
            ),
          0
        ),
      unrecordedTransitionCount:
        assets.reduce(
          (sum, asset) =>
            sum +
            Number(
              asset
                .unrecordedTransitionCount ||
              0
            ),
          0
        ),
      anomalyCount:
        assets.reduce(
          (sum, asset) =>
            sum +
            Number(
              asset.anomalyCount ||
              0
            ),
          0
        ),
      successfulSensorChunkCount:
        sourceReports.reduce(
          (sum, source) =>
            sum +
            Number(
              source
                ?.successfulSensorChunkCount ||
              0
            ),
          0
        ),
      failedSensorChunkCount:
        sourceReports.reduce(
          (sum, source) =>
            sum +
            Number(
              source
                ?.failedSensorChunkCount ||
              0
            ),
          0
        ),
      averageCoveragePct:
        coverageValues.length > 0
          ? roundFbheReportNumber(
              coverageValues.reduce(
                (sum, value) =>
                  sum + value,
                0
              ) /
              coverageValues.length,
              1
            ) || 0
          : 0,
      completeChunkCount:
        Number(
          queue.completeCount ||
          0
        ),
      chunkCount:
        selectedChunks.length,
      analyzedChunkCount:
        orderedReports.length,
      analysisFailedChunkCount:
        analysisErrors.length
    };

    return {
      ok: true,
      startDate:
        range.startDate,
      endDate:
        range.endDate,
      dayCount:
        range.dayCount,
      queue,
      automaticApply: false,
      actualStateChanged: false,
      runtimeChanged: false,
      cycleChanged: false,
      source: {
        source:
          "OIS TAG Log Direct API · 31일 구간별 분석",
        collectedAt:
          latestFbheReportDateTime(
            sourceReports.map(
              source =>
                source
                  ?.collectedAt
            )
          ),
        outputIntervalHours: 1,
        requestedSensorCountPerChunk:
          24,
        successfulSensorChunkCount:
          summary
            .successfulSensorChunkCount,
        failedSensorChunkCount:
          summary
            .failedSensorChunkCount
      },
      analysis: {
        startAt:
          orderedReports[0]
            ?.analysis
            ?.startAt ||
          "",
        endAt:
          orderedReports.at(-1)
            ?.analysis
            ?.endAt ||
          "",
        readOnly: true,
        runtimeUnit: "hour",
        transitionEstimate:
          "hourly_midpoint",
        mode:
          "client_chunk_merge",
        analyzedChunkCount:
          orderedReports.length,
        failedChunkCount:
          analysisErrors.length
      },
      assets,
      summary
    };
  }


/* [FBHE-OIS-SAVED-SLICE-ANALYSIS-V6] */
  function buildFbheSavedAnalysisSlices(
    startDate,
    endDate,
    maximumDays = 7
  ) {
    const output = [];
    let cursor =
      startDate;
    let guard = 0;

    const safeMaximumDays =
      Math.max(
        1,
        Math.min(
          7,
          Number(
            maximumDays
          ) || 7
        )
      );

    while (
      cursor &&
      cursor <= endDate &&
      guard < 64
    ) {
      const candidateEnd =
        addFbheVibrationDays(
          cursor,
          safeMaximumDays - 1
        );

      const sliceEnd =
        candidateEnd &&
        candidateEnd < endDate
          ? candidateEnd
          : endDate;

      output.push({
        startDate:
          cursor,
        endDate:
          sliceEnd,
        dayCount:
          countFbheVibrationDays(
            cursor,
            sliceEnd
          )
      });

      cursor =
        addFbheVibrationDays(
          sliceEnd,
          1
        );

      guard += 1;
    }

    return output;
  }

  function splitFbheSavedAnalysisSlice(
    slice
  ) {
    const dayCount =
      countFbheVibrationDays(
        slice.startDate,
        slice.endDate
      );

    if (dayCount <= 1) {
      return [
        slice
      ];
    }

    const leftDays =
      Math.max(
        1,
        Math.floor(
          dayCount / 2
        )
      );

    const leftEnd =
      addFbheVibrationDays(
        slice.startDate,
        leftDays - 1
      );

    const rightStart =
      addFbheVibrationDays(
        leftEnd,
        1
      );

    return [
      {
        startDate:
          slice.startDate,
        endDate:
          leftEnd,
        dayCount:
          countFbheVibrationDays(
            slice.startDate,
            leftEnd
          )
      },
      {
        startDate:
          rightStart,
        endDate:
          slice.endDate,
        dayCount:
          countFbheVibrationDays(
            rightStart,
            slice.endDate
          )
      }
    ];
  }

  async function requestFbheSavedSliceAnalysis(
    sourceChunk,
    slice
  ) {
    const waits =
      [0, 700, 1800];

    let lastError =
      null;

    for (
      let attempt = 0;
      attempt < waits.length;
      attempt += 1
    ) {
      if (
        waits[attempt] > 0
      ) {
        await waitForMilliseconds(
          waits[attempt]
        );
      }

      try {
        const report =
          await apiRequest({
            url:
              API_URL +
              "?action=vibration_shadow" +
              "&startDate=" +
              encodeURIComponent(
                slice.startDate
              ) +
              "&endDate=" +
              encodeURIComponent(
                slice.endDate
              ) +
              "&sourceTargetDate=" +
              encodeURIComponent(
                sourceChunk.targetDate
              ),
            timeoutMs:
              20000
          });

        if (
          Number(
            report
              ?.queue
              ?.completeCount ||
            0
          ) < 1
        ) {
          const missingError =
            new Error(
              "저장된 OIS 원본 구간(" +
              sourceChunk.startDate +
              " ~ " +
              sourceChunk.endDate +
              ")을 찾지 못했습니다."
            );

          missingError.code =
            "FBHE_SAVED_SOURCE_MISSING";
          missingError.retryable =
            false;

          throw missingError;
        }

        return report;
      } catch (error) {
        lastError =
          error;

        const retryable =
          error?.retryable ===
            true ||
          [0, 429, 502, 503, 504]
            .includes(
              Number(
                error?.status
              )
            );

        if (
          !retryable ||
          attempt >=
            waits.length - 1
        ) {
          throw error;
        }
      }
    }

    throw (
      lastError ||
      new Error(
        "FBHE 저장자료 세부 분석에 실패했습니다."
      )
    );
  }

  async function analyzeFbheSavedSourceChunk(
    sourceChunk,
    sourceIndex,
    sourceCount
  ) {
    const pending =
      buildFbheSavedAnalysisSlices(
        sourceChunk.startDate,
        sourceChunk.endDate,
        7
      );

    const reports = [];
    const errors = [];

    let index = 0;

    while (
      index < pending.length
    ) {
      const slice =
        pending[index];

      elements.vibrationHeadline
        .textContent =
          "저장자료 세부 분석 중 · " +
          (sourceIndex + 1) +
          "/" +
          sourceCount +
          " · " +
          (index + 1) +
          "/" +
          pending.length;

      elements.vibrationStatus
        .dataset.state =
          "running";

      elements.vibrationStatus
        .textContent =
          "OIS 재조회 없이 저장된 " +
          sourceChunk.startDate +
          " ~ " +
          sourceChunk.endDate +
          " 원본에서 " +
          slice.startDate +
          " ~ " +
          slice.endDate +
          " 구간을 분석하고 있습니다.";

      if (
        elements
          .vibrationQueryButton
      ) {
        elements
          .vibrationQueryButton
          .textContent =
            "저장자료 분석 중...";
      }

      try {
        const report =
          await requestFbheSavedSliceAnalysis(
            sourceChunk,
            slice
          );

        reports.push(
          report
        );

        index += 1;
      } catch (error) {
        const retryable =
          error?.retryable ===
            true ||
          [0, 429, 502, 503, 504]
            .includes(
              Number(
                error?.status
              )
            );

        if (
          retryable &&
          slice.dayCount > 1
        ) {
          const smaller =
            splitFbheSavedAnalysisSlice(
              slice
            );

          pending.splice(
            index,
            1,
            ...smaller
          );

          continue;
        }

        errors.push({
          sourceTargetDate:
            sourceChunk.targetDate,
          sourceStartDate:
            sourceChunk.startDate,
          sourceEndDate:
            sourceChunk.endDate,
          ...slice,
          message:
            error?.message ||
            "저장자료 세부 분석 실패"
        });

        index += 1;
      }
    }

    return {
      reports,
      errors
    };
  }

  async function requestFbheSavedChunkAnalysis(
    chunk
  ) {
    return await requestFbheSavedSliceAnalysis(
      {
        ...chunk,
        targetDate:
          chunk.targetDate ||
          (
            chunk.startDate +
            "~" +
            chunk.endDate
          )
      },
      chunk
    );
  }



  /* [FBHE-OIS-BROWSER-RAW-ANALYSIS-V7] */
  const FBHE_BROWSER_SENSOR_ROLES_V7 =
    Object.freeze([
      "blower_de",
      "blower_nde",
      "motor_de",
      "motor_nde"
    ]);

  const FBHE_BROWSER_RUN_MIN_V7 =
    1.0;

  const FBHE_BROWSER_STOP_MAX_V7 =
    0.5;

  const FBHE_BROWSER_RUNTIME_GAP_MS_V7 =
    90 * 60 * 1000;

  function finiteFbheBrowserNumberV7(
    value
  ) {
    if (
      value === null ||
      value === undefined ||
      String(value).trim() === ""
    ) {
      return null;
    }

    const numberValue =
      Number(value);

    return Number.isFinite(
      numberValue
    )
      ? Math.abs(
          numberValue
        )
      : null;
  }

  function roundFbheBrowserNumberV7(
    value,
    digits = 3
  ) {
    const numberValue =
      finiteFbheBrowserNumberV7(
        value
      );

    if (
      numberValue === null
    ) {
      return null;
    }

    const factor =
      10 **
      Math.max(
        0,
        Number(digits) || 0
      );

    return (
      Math.round(
        numberValue *
        factor
      ) /
      factor
    );
  }

  function medianFbheBrowserV7(
    values
  ) {
    const numbers =
      (values || [])
        .map(
          finiteFbheBrowserNumberV7
        )
        .filter(
          value =>
            value !== null
        )
        .sort(
          (left, right) =>
            left - right
        );

    if (
      numbers.length === 0
    ) {
      return null;
    }

    const middle =
      Math.floor(
        numbers.length / 2
      );

    return (
      numbers.length % 2 === 1
        ? numbers[middle]
        : (
            numbers[
              middle - 1
            ] +
            numbers[middle]
          ) /
          2
    );
  }

  function normalizeFbheBrowserDateTimeV7(
    value
  ) {
    const parsed =
      new Date(
        value || 0
      );

    return Number.isNaN(
      parsed.getTime()
    )
      ? ""
      : parsed.toISOString();
  }

  function buildFbheBrowserBoundsV7(
    startDate,
    endDate
  ) {
    const startAt =
      new Date(
        `${startDate}T00:00:00+09:00`
      );

    const nextDate =
      addFbheVibrationDays(
        endDate,
        1
      );

    const endExclusive =
      new Date(
        `${nextDate}T00:00:00+09:00`
      );

    const now =
      currentServerDate();

    const endAt =
      endExclusive > now
        ? now
        : endExclusive;

    return {
      startAt,
      endAt
    };
  }

  function normalizeFbheBrowserSensorV7(
    sensor,
    bounds
  ) {
    const role =
      String(
        sensor?.role ||
        ""
      )
        .trim()
        .toLowerCase();

    if (
      !FBHE_BROWSER_SENSOR_ROLES_V7
        .includes(
          role
        )
    ) {
      return null;
    }

    const sampleMap =
      new Map();

    for (
      const sample of
      Array.isArray(
        sensor?.samples
      )
        ? sensor.samples
        : []
    ) {
      const sampledAt =
        normalizeFbheBrowserDateTimeV7(
          sample?.sampledAt ||
          sample?.sampled_at
        );

      const value =
        finiteFbheBrowserNumberV7(
          sample?.value
        );

      if (
        !sampledAt ||
        value === null
      ) {
        continue;
      }

      const sampleTime =
        new Date(
          sampledAt
        ).getTime();

      if (
        bounds &&
        (
          sampleTime <
            bounds.startAt
              .getTime() ||
          sampleTime >
            bounds.endAt
              .getTime()
        )
      ) {
        continue;
      }

      sampleMap.set(
        sampledAt,
        {
          sampledAt,
          value
        }
      );
    }

    const samples =
      [...sampleMap.values()]
        .sort(
          (left, right) =>
            left.sampledAt
              .localeCompare(
                right.sampledAt
              )
        );

    return {
      role,
      label:
        String(
          sensor?.label ||
          role
        ),
      tag:
        String(
          sensor?.tag ||
          ""
        ),
      itemName:
        String(
          sensor?.itemName ||
          sensor?.item_name ||
          ""
        ),
      unit:
        String(
          sensor?.unit ||
          ""
        ),
      samples,
      sampleCount:
        samples.length,
      error:
        String(
          sensor?.error ||
          ""
        )
    };
  }

  function buildFbheBrowserPointsV7(
    rawAsset,
    bounds
  ) {
    const sensors =
      (
        Array.isArray(
          rawAsset?.sensors
        )
          ? rawAsset.sensors
          : []
      )
        .map(
          sensor =>
            normalizeFbheBrowserSensorV7(
              sensor,
              bounds
            )
        )
        .filter(Boolean);

    const sampleMaps =
      new Map(
        sensors.map(
          sensor => [
            sensor.role,
            new Map(
              sensor.samples.map(
                sample => [
                  sample.sampledAt,
                  sample.value
                ]
              )
            )
          ]
        )
      );

    const sampledAtSet =
      new Set();

    for (
      const sensor of sensors
    ) {
      for (
        const sample of
        sensor.samples
      ) {
        sampledAtSet.add(
          sample.sampledAt
        );
      }
    }

    const points =
      [...sampledAtSet]
        .sort()
        .map(
          sampledAt => {
            const values =
              Object.fromEntries(
                FBHE_BROWSER_SENSOR_ROLES_V7
                  .map(
                    role => [
                      role,
                      sampleMaps
                        .get(role)
                        ?.get(
                          sampledAt
                        ) ??
                        null
                    ]
                  )
              );

            const blowerValues =
              [
                values.blower_de,
                values.blower_nde
              ]
                .filter(
                  value =>
                    value !== null
                );

            const motorValues =
              [
                values.motor_de,
                values.motor_nde
              ]
                .filter(
                  value =>
                    value !== null
                );

            const allValues =
              [
                ...blowerValues,
                ...motorValues
              ];

            const blowerIndex =
              medianFbheBrowserV7(
                blowerValues
              );

            const motorIndex =
              medianFbheBrowserV7(
                motorValues
              );

            const combinedIndex =
              blowerIndex !== null &&
              motorIndex !== null
                ? Math.sqrt(
                    Math.max(
                      0,
                      blowerIndex *
                      motorIndex
                    )
                  )
                : medianFbheBrowserV7(
                    allValues
                  );

            return {
              sampledAt,
              values,
              validSensorCount:
                allValues.length,
              blowerIndex,
              motorIndex,
              combinedIndex
            };
          }
        );

    return {
      sensors,
      points
    };
  }

  function findFbheBrowserClusterV7(
    points
  ) {
    const values =
      (points || [])
        .map(
          point =>
            finiteFbheBrowserNumberV7(
              point?.combinedIndex
            )
        )
        .filter(
          value =>
            value !== null
        )
        .sort(
          (left, right) =>
            left - right
        );

    if (
      values.length < 8
    ) {
      return null;
    }

    const clusterSize =
      Math.max(
        3,
        Math.floor(
          values.length *
          0.25
        )
      );

    const lowerValues =
      values.slice(
        0,
        clusterSize
      );

    const upperValues =
      values.slice(
        -clusterSize
      );

    const lowerMedian =
      medianFbheBrowserV7(
        lowerValues
      );

    const upperMedian =
      medianFbheBrowserV7(
        upperValues
      );

    if (
      lowerMedian === null ||
      upperMedian === null ||
      upperMedian <=
        lowerMedian
    ) {
      return null;
    }

    const separationRatio =
      lowerMedian <= 1e-9
        ? (
            upperMedian >
            1e-9
              ? Number.POSITIVE_INFINITY
              : 1
          )
        : (
            upperMedian /
            lowerMedian
          );

    if (
      separationRatio < 2.5
    ) {
      return null;
    }

    const threshold =
      lowerMedian <= 1e-9
        ? upperMedian *
          0.25
        : Math.sqrt(
            lowerMedian *
            upperMedian
          );

    return {
      threshold,
      lowerMedian,
      upperMedian,
      separationRatio,
      lowerCount:
        lowerValues.length,
      upperCount:
        upperValues.length
    };
  }

  function absoluteFbheBrowserClassV7(
    point
  ) {
    if (
      !point ||
      point.blowerIndex === null ||
      point.motorIndex === null
    ) {
      return "unknown";
    }

    if (
      point.motorIndex >=
        FBHE_BROWSER_RUN_MIN_V7 &&
      point.blowerIndex <=
        FBHE_BROWSER_STOP_MAX_V7
    ) {
      return "drive_anomaly";
    }

    if (
      point.blowerIndex >=
        FBHE_BROWSER_RUN_MIN_V7 &&
      point.motorIndex >=
        FBHE_BROWSER_RUN_MIN_V7
    ) {
      return "high";
    }

    if (
      point.blowerIndex <=
        FBHE_BROWSER_STOP_MAX_V7 &&
      point.motorIndex <=
        FBHE_BROWSER_STOP_MAX_V7
    ) {
      return "low";
    }

    return "unknown";
  }

  function classifyFbheBrowserPointV7(
    point,
    cluster
  ) {
    const absoluteClass =
      absoluteFbheBrowserClassV7(
        point
      );

    if (
      absoluteClass !==
      "unknown"
    ) {
      return absoluteClass;
    }

    if (
      !point ||
      point.blowerIndex === null ||
      point.motorIndex === null ||
      !cluster ||
      point.combinedIndex === null
    ) {
      return "unknown";
    }

    if (
      point.motorIndex >
        cluster.threshold &&
      point.blowerIndex <=
        cluster.threshold &&
      point.motorIndex >=
        Math.max(
          point.blowerIndex * 3,
          cluster.threshold
        )
    ) {
      return "drive_anomaly";
    }

    return (
      point.combinedIndex <=
      cluster.threshold
        ? "low"
        : "high"
    );
  }

  function runtimeFbheBrowserStateV7(
    point,
    cluster
  ) {
    if (!point) {
      return "unknown";
    }

    const validValues =
      Object.values(
        point.values ||
        {}
      )
        .filter(
          value =>
            value !== null &&
            Number.isFinite(
              Number(value)
            )
        );

    if (
      point.validSensorCount >= 3 &&
      validValues.length >= 3 &&
      validValues.every(
        value =>
          Math.abs(
            Number(value)
          ) <= 1e-9
      )
    ) {
      return "stopped";
    }

    const classified =
      classifyFbheBrowserPointV7(
        point,
        cluster
      );

    if (
      classified === "high"
    ) {
      return "running";
    }

    if (
      classified === "low"
    ) {
      return "stopped";
    }

    if (
      classified ===
      "drive_anomaly"
    ) {
      return "anomaly";
    }

    return "unknown";
  }

  function stabilizeFbheBrowserStatesV7(
    points,
    cluster
  ) {
    const states =
      (points || []).map(
        point =>
          runtimeFbheBrowserStateV7(
            point,
            cluster
          )
      );

    const output =
      [...states];

    for (
      let index = 1;
      index <
        states.length - 1;
      index += 1
    ) {
      const previous =
        states[
          index - 1
        ];

      const current =
        states[index];

      const next =
        states[
          index + 1
        ];

      const previousAt =
        new Date(
          points[
            index - 1
          ]?.sampledAt ||
          0
        ).getTime();

      const nextAt =
        new Date(
          points[
            index + 1
          ]?.sampledAt ||
          0
        ).getTime();

      const localSpan =
        nextAt -
        previousAt;

      if (
        !Number.isFinite(
          localSpan
        ) ||
        localSpan >
          2 *
          FBHE_BROWSER_RUNTIME_GAP_MS_V7
      ) {
        continue;
      }

      if (
        [
          "running",
          "stopped"
        ].includes(
          previous
        ) &&
        previous === next &&
        current !== previous &&
        current !== "anomaly"
      ) {
        output[index] =
          previous;
      }
    }

    return output;
  }

  function appendFbheBrowserSegmentV7(
    segments,
    stateValue,
    startAtValue,
    endAtValue
  ) {
    const startAt =
      startAtValue instanceof
      Date
        ? startAtValue
        : new Date(
            startAtValue
          );

    const endAt =
      endAtValue instanceof
      Date
        ? endAtValue
        : new Date(
            endAtValue
          );

    if (
      Number.isNaN(
        startAt.getTime()
      ) ||
      Number.isNaN(
        endAt.getTime()
      ) ||
      endAt <= startAt
    ) {
      return;
    }

    const startText =
      startAt.toISOString();

    const endText =
      endAt.toISOString();

    const previous =
      segments.at(-1);

    if (
      previous &&
      previous.state ===
        stateValue &&
      previous.endAt ===
        startText
    ) {
      previous.endAt =
        endText;

      previous.hours =
        roundFbheBrowserNumberV7(
          (
            new Date(
              previous.endAt
            ).getTime() -
            new Date(
              previous.startAt
            ).getTime()
          ) /
          3600000,
          3
        );

      return;
    }

    segments.push({
      state:
        stateValue,
      startAt:
        startText,
      endAt:
        endText,
      hours:
        roundFbheBrowserNumberV7(
          (
            endAt.getTime() -
            startAt.getTime()
          ) /
          3600000,
          3
        )
    });
  }

  function buildFbheBrowserRuntimeV7(
    points,
    cluster,
    startAt,
    endAt
  ) {
    const safePoints =
      (points || [])
        .filter(
          point => {
            const time =
              new Date(
                point?.sampledAt ||
                0
              ).getTime();

            return (
              Number.isFinite(
                time
              ) &&
              time >=
                startAt.getTime() &&
              time <=
                endAt.getTime()
            );
          }
        )
        .sort(
          (left, right) =>
            left.sampledAt
              .localeCompare(
                right.sampledAt
              )
        );

    const segments = [];

    const totalHours =
      Math.max(
        0,
        (
          endAt.getTime() -
          startAt.getTime()
        ) /
        3600000
      );

    if (
      safePoints.length === 0
    ) {
      return {
        segments,
        runningHours: 0,
        stoppedHours: 0,
        anomalyHours: 0,
        unknownHours:
          roundFbheBrowserNumberV7(
            totalHours,
            3
          ) || 0,
        totalHours:
          roundFbheBrowserNumberV7(
            totalHours,
            3
          ) || 0,
        coveragePct: 0,
        currentState:
          "unknown",
        lastStartAt: "",
        lastStopAt: "",
        transitions: []
      };
    }

    const states =
      stabilizeFbheBrowserStatesV7(
        safePoints,
        cluster
      );

    const pointTimes =
      safePoints.map(
        point =>
          new Date(
            point.sampledAt
          )
      );

    const firstTime =
      pointTimes[0];

    const firstState =
      states[0];

    const leadingGap =
      firstTime.getTime() -
      startAt.getTime();

    appendFbheBrowserSegmentV7(
      segments,
      (
        leadingGap >= 0 &&
        leadingGap <=
          FBHE_BROWSER_RUNTIME_GAP_MS_V7 &&
        [
          "running",
          "stopped",
          "anomaly"
        ].includes(
          firstState
        )
      )
        ? firstState
        : "unknown",
      startAt,
      firstTime
    );

    for (
      let index = 0;
      index <
        safePoints.length - 1;
      index += 1
    ) {
      const leftTime =
        pointTimes[index];

      const rightTime =
        pointTimes[
          index + 1
        ];

      const gapMs =
        rightTime.getTime() -
        leftTime.getTime();

      const leftState =
        states[index];

      const rightState =
        states[
          index + 1
        ];

      if (
        !Number.isFinite(
          gapMs
        ) ||
        gapMs <= 0
      ) {
        continue;
      }

      if (
        gapMs >
        FBHE_BROWSER_RUNTIME_GAP_MS_V7
      ) {
        appendFbheBrowserSegmentV7(
          segments,
          "unknown",
          leftTime,
          rightTime
        );
        continue;
      }

      if (
        leftState ===
          rightState &&
        [
          "running",
          "stopped",
          "anomaly"
        ].includes(
          leftState
        )
      ) {
        appendFbheBrowserSegmentV7(
          segments,
          leftState,
          leftTime,
          rightTime
        );
        continue;
      }

      if (
        [
          "running",
          "stopped"
        ].includes(
          leftState
        ) &&
        [
          "running",
          "stopped"
        ].includes(
          rightState
        )
      ) {
        const midpoint =
          new Date(
            (
              leftTime.getTime() +
              rightTime.getTime()
            ) /
            2
          );

        appendFbheBrowserSegmentV7(
          segments,
          leftState,
          leftTime,
          midpoint
        );

        appendFbheBrowserSegmentV7(
          segments,
          rightState,
          midpoint,
          rightTime
        );

        continue;
      }

      if (
        leftState ===
          "anomaly" ||
        rightState ===
          "anomaly"
      ) {
        appendFbheBrowserSegmentV7(
          segments,
          "anomaly",
          leftTime,
          rightTime
        );
        continue;
      }

      appendFbheBrowserSegmentV7(
        segments,
        "unknown",
        leftTime,
        rightTime
      );
    }

    const lastTime =
      pointTimes.at(-1);

    const lastState =
      states.at(-1);

    const trailingGap =
      endAt.getTime() -
      lastTime.getTime();

    appendFbheBrowserSegmentV7(
      segments,
      (
        trailingGap >= 0 &&
        trailingGap <=
          FBHE_BROWSER_RUNTIME_GAP_MS_V7 &&
        [
          "running",
          "stopped",
          "anomaly"
        ].includes(
          lastState
        )
      )
        ? lastState
        : "unknown",
      lastTime,
      endAt
    );

    const totals = {
      running: 0,
      stopped: 0,
      anomaly: 0,
      unknown: 0
    };

    for (
      const segment of
      segments
    ) {
      totals[
        segment.state
      ] =
        (
          totals[
            segment.state
          ] ||
          0
        ) +
        Number(
          segment.hours ||
          0
        );
    }

    const transitions = [];

    for (
      let index = 1;
      index <
        segments.length;
      index += 1
    ) {
      const previous =
        segments[
          index - 1
        ];

      const current =
        segments[index];

      if (
        [
          "running",
          "stopped"
        ].includes(
          previous.state
        ) &&
        [
          "running",
          "stopped"
        ].includes(
          current.state
        ) &&
        previous.state !==
          current.state
      ) {
        transitions.push({
          type:
            current.state ===
            "running"
              ? "start"
              : "stop",
          estimatedAt:
            current.startAt,
          method:
            "browser_hourly_runtime",
          confidence:
            "high"
        });
      }
    }

    const classifiedHours =
      totals.running +
      totals.stopped;

    const latestSegment =
      segments.at(-1);

    const currentState =
      latestSegment &&
      [
        "running",
        "stopped"
      ].includes(
        latestSegment.state
      ) &&
      latestSegment.endAt ===
        endAt.toISOString()
        ? latestSegment.state
        : "unknown";

    return {
      segments,
      runningHours:
        roundFbheBrowserNumberV7(
          totals.running,
          3
        ) || 0,
      stoppedHours:
        roundFbheBrowserNumberV7(
          totals.stopped,
          3
        ) || 0,
      anomalyHours:
        roundFbheBrowserNumberV7(
          totals.anomaly,
          3
        ) || 0,
      unknownHours:
        roundFbheBrowserNumberV7(
          totals.unknown,
          3
        ) || 0,
      totalHours:
        roundFbheBrowserNumberV7(
          totalHours,
          3
        ) || 0,
      coveragePct:
        totalHours > 0
          ? (
              roundFbheBrowserNumberV7(
                (
                  classifiedHours /
                  totalHours
                ) *
                100,
                1
              ) || 0
            )
          : 0,
      currentState,
      lastStartAt:
        transitions
          .filter(
            item =>
              item.type ===
              "start"
          )
          .at(-1)
          ?.estimatedAt ||
        "",
      lastStopAt:
        transitions
          .filter(
            item =>
              item.type ===
              "stop"
          )
          .at(-1)
          ?.estimatedAt ||
        "",
      transitions
    };
  }

  function sumFbheBrowserSegmentHoursV7(
    segments,
    stateValue,
    startAt,
    endAt
  ) {
    let total = 0;

    for (
      const segment of
      segments || []
    ) {
      if (
        segment.state !==
        stateValue
      ) {
        continue;
      }

      const segmentStart =
        new Date(
          segment.startAt
        );

      const segmentEnd =
        new Date(
          segment.endAt
        );

      const clippedStart =
        segmentStart >
        startAt
          ? segmentStart
          : startAt;

      const clippedEnd =
        segmentEnd <
        endAt
          ? segmentEnd
          : endAt;

      if (
        clippedEnd >
        clippedStart
      ) {
        total +=
          (
            clippedEnd.getTime() -
            clippedStart.getTime()
          ) /
          3600000;
      }
    }

    return (
      roundFbheBrowserNumberV7(
        total,
        3
      ) || 0
    );
  }

  function analyzeFbheRawAssetV7(
    rawAsset,
    assetState,
    sourceChunk
  ) {
    const bounds =
      buildFbheBrowserBoundsV7(
        sourceChunk.startDate,
        sourceChunk.endDate
      );

    const normalized =
      buildFbheBrowserPointsV7(
        rawAsset || {},
        bounds
      );

    const cluster =
      findFbheBrowserClusterV7(
        normalized.points
      );

    const runtime =
      buildFbheBrowserRuntimeV7(
        normalized.points,
        cluster,
        bounds.startAt,
        bounds.endAt
      );

    const latestPoint =
      normalized.points.at(-1) ||
      null;

    const latestClass =
      classifyFbheBrowserPointV7(
        latestPoint,
        cluster
      );

    const shadowState =
      latestClass === "high"
        ? "running"
        : latestClass === "low"
          ? "stopped"
          : runtime.currentState;

    const currentCardState =
      assetState?.isRunning ===
        true
        ? "running"
        : "stopped";

    const comparison =
      ![
        "running",
        "stopped"
      ].includes(
        shadowState
      )
        ? "unknown"
        : shadowState ===
            currentCardState
          ? "match"
          : "mismatch";

    const replacementText =
      String(
        assetState
          ?.lastReplacementAt ||
        ""
      );

    const replacementAt =
      new Date(
        replacementText
      );

    const hasReplacement =
      Boolean(
        replacementText
      ) &&
      !Number.isNaN(
        replacementAt.getTime()
      );

    const cycleWindowStartAt =
      hasReplacement &&
      replacementAt <
        bounds.endAt
        ? (
            replacementAt >
            bounds.startAt
              ? replacementAt
              : bounds.startAt
          )
        : null;

    const cycleWindowEndAt =
      cycleWindowStartAt
        ? bounds.endAt
        : null;

    const cycleWindowHours =
      cycleWindowStartAt &&
      cycleWindowEndAt &&
      cycleWindowEndAt >
        cycleWindowStartAt
        ? (
            cycleWindowEndAt
              .getTime() -
            cycleWindowStartAt
              .getTime()
          ) /
          3600000
        : 0;

    const cycleRuntimeHours =
      cycleWindowStartAt &&
      cycleWindowEndAt
        ? sumFbheBrowserSegmentHoursV7(
            runtime.segments,
            "running",
            cycleWindowStartAt,
            cycleWindowEndAt
          )
        : null;

    const cycleCoverageHours =
      cycleWindowStartAt &&
      cycleWindowEndAt
        ? (
            sumFbheBrowserSegmentHoursV7(
              runtime.segments,
              "running",
              cycleWindowStartAt,
              cycleWindowEndAt
            ) +
            sumFbheBrowserSegmentHoursV7(
              runtime.segments,
              "stopped",
              cycleWindowStartAt,
              cycleWindowEndAt
            )
          )
        : null;

    const cycleCoveragePct =
      cycleWindowHours > 0 &&
      cycleCoverageHours !==
        null
        ? (
            roundFbheBrowserNumberV7(
              (
                cycleCoverageHours /
                cycleWindowHours
              ) *
              100,
              1
            ) || 0
          )
        : 0;

    const registeredRuntime =
      finiteFbheReportNumber(
        assetState
          ?.cycleElapsedHours
      );

    const runtimeDifferenceHours =
      cycleRuntimeHours !==
        null &&
      registeredRuntime !==
        null
        ? roundFbheReportNumber(
            cycleRuntimeHours -
            registeredRuntime,
            3
          )
        : null;

    const sensorByRole =
      new Map(
        normalized.sensors.map(
          sensor => [
            sensor.role,
            sensor
          ]
        )
      );

    const failedSensors =
      FBHE_BROWSER_SENSOR_ROLES_V7
        .filter(
          role =>
            Number(
              sensorByRole
                .get(role)
                ?.sampleCount ||
              0
            ) === 0
        )
        .map(
          role => ({
            role,
            tag:
              String(
                sensorByRole
                  .get(role)
                  ?.tag ||
                ""
              ),
            error:
              String(
                sensorByRole
                  .get(role)
                  ?.error ||
                "TAG 응답 없음"
              )
          })
        );

    const units =
      [
        ...new Set(
          normalized.sensors
            .map(
              sensor =>
                sensor.unit
            )
            .filter(Boolean)
        )
      ];

    const anomalyCount =
      runtime.segments.filter(
        segment =>
          segment.state ===
          "anomaly"
      ).length;

    return {
      tagNumber:
        String(
          assetState
            ?.tagNumber ||
          rawAsset
            ?.assetTag ||
          rawAsset
            ?.tagNumber ||
          ""
        ),
      displayName:
        String(
          assetState
            ?.displayName ||
          rawAsset
            ?.displayName ||
          ""
        ),
      unitNo:
        String(
          assetState
            ?.unitNo ||
          rawAsset
            ?.unitNo ||
          ""
        ),
      positionLabel:
        String(
          assetState
            ?.positionLabel ||
          rawAsset
            ?.positionLabel ||
          ""
        ),
      lastReplacementAt:
        replacementText,
      currentCardState,
      manualState:
        currentCardState,
      shadowState,
      shadowReason:
        shadowState ===
          "running"
          ? "브라우저에서 저장 RAW 진동값의 Blower/Motor 운전 기준을 확인했습니다."
          : shadowState ===
              "stopped"
            ? "브라우저에서 저장 RAW 진동값의 Blower/Motor 정지 기준을 확인했습니다."
            : "저장 RAW 진동값의 현재 상태를 확정하지 못했습니다.",
      signalState:
        latestClass ===
          "drive_anomaly"
          ? "drive_anomaly"
          : latestPoint
            ? "vibration_present"
            : "insufficient",
      comparison,
      successfulSensorCount:
        FBHE_BROWSER_SENSOR_ROLES_V7
          .filter(
            role =>
              Number(
                sensorByRole
                  .get(role)
                  ?.sampleCount ||
                0
              ) > 0
          )
          .length,
      failedSensorCount:
        failedSensors.length,
      failedSensors,
      samplePointCount:
        normalized.points.length,
      latestSampleAt:
        latestPoint
          ?.sampledAt ||
        "",
      latest:
        latestPoint
          ? {
              blowerIndex:
                roundFbheBrowserNumberV7(
                  latestPoint
                    .blowerIndex,
                  4
                ),
              motorIndex:
                roundFbheBrowserNumberV7(
                  latestPoint
                    .motorIndex,
                  4
                ),
              combinedIndex:
                roundFbheBrowserNumberV7(
                  latestPoint
                    .combinedIndex,
                  4
                ),
              validSensorCount:
                latestPoint
                  .validSensorCount,
              values:
                Object.fromEntries(
                  Object.entries(
                    latestPoint.values
                  ).map(
                    ([
                      key,
                      value
                    ]) => [
                      key,
                      roundFbheBrowserNumberV7(
                        value,
                        4
                      )
                    ]
                  )
                ),
              unit:
                units.length === 1
                  ? units[0]
                  : ""
            }
          : null,
      cluster:
        cluster
          ? {
              threshold:
                roundFbheBrowserNumberV7(
                  cluster.threshold,
                  4
                ),
              lowerMedian:
                roundFbheBrowserNumberV7(
                  cluster.lowerMedian,
                  4
                ),
              upperMedian:
                roundFbheBrowserNumberV7(
                  cluster.upperMedian,
                  4
                ),
              separationRatio:
                roundFbheBrowserNumberV7(
                  cluster
                    .separationRatio,
                  2
                ),
              lowerCount:
                cluster.lowerCount,
              upperCount:
                cluster.upperCount
            }
          : null,
      runtime: {
        rangeRunningHours:
          runtime.runningHours,
        rangeStoppedHours:
          runtime.stoppedHours,
        rangeAnomalyHours:
          runtime.anomalyHours,
        rangeUnknownHours:
          runtime.unknownHours,
        rangeCoveragePct:
          runtime.coveragePct,
        rangeTotalHours:
          runtime.totalHours,
        oisState:
          runtime.currentState,
        latestStartAt:
          runtime.lastStartAt,
        latestStopAt:
          runtime.lastStopAt,
        transitionCount:
          runtime.transitions.length,
        segments:
          runtime.segments
            .slice(-500),
        cycleStartAt:
          hasReplacement
            ? replacementAt
                .toISOString()
            : "",
        cycleWindowStartAt:
          cycleWindowStartAt
            ? cycleWindowStartAt
                .toISOString()
            : "",
        cycleWindowHours:
          roundFbheReportNumber(
            cycleWindowHours,
            3
          ) || 0,
        cycleRuntimeHours,
        cycleCoverageHours:
          cycleCoverageHours ===
            null
            ? null
            : roundFbheReportNumber(
                cycleCoverageHours,
                3
              ),
        cycleCoveragePct,
        cycleRangeComplete:
          hasReplacement
            ? replacementAt >=
              bounds.startAt
            : false,
        registeredCycleRuntimeHours:
          registeredRuntime,
        runtimeDifferenceHours
      },
      transitions:
        runtime.transitions,
      unrecordedTransitionCount:
        0,
      anomalyCount
    };
  }

  function analyzeFbheRawChunkV7(
    rawResult,
    sourceChunk
  ) {
    const rawAssets =
      Array.isArray(
        rawResult?.assets
      )
        ? rawResult.assets
        : [];

    const rawByTag =
      new Map(
        rawAssets.map(
          rawAsset => [
            String(
              rawAsset
                ?.assetTag ||
              rawAsset
                ?.tagNumber ||
              ""
            )
              .trim()
              .toUpperCase(),
            rawAsset
          ]
        )
      );

    const assetStates =
      (
        state.data?.assets ||
        []
      )
        .filter(
          asset =>
            asset.blowerType ===
            "fbhe"
        )
        .sort(
          (left, right) =>
            Number(
              left.sortOrder ||
              0
            ) -
            Number(
              right.sortOrder ||
              0
            )
        );

    const assets =
      assetStates.map(
        assetState => {
          const tagNumber =
            String(
              assetState
                ?.tagNumber ||
              ""
            )
              .trim()
              .toUpperCase();

          return analyzeFbheRawAssetV7(
            rawByTag.get(
              tagNumber
            ) ||
            {
              assetTag:
                tagNumber,
              sensors: []
            },
            assetState,
            sourceChunk
          );
        }
      );

    const coverageValues =
      assets
        .map(
          asset =>
            finiteFbheReportNumber(
              asset.runtime
                ?.rangeCoveragePct
            )
        )
        .filter(
          value =>
            value !== null
        );

    const summary = {
      assetCount:
        assets.length,
      shadowDecidedCount:
        assets.filter(
          asset =>
            [
              "running",
              "stopped"
            ].includes(
              asset.runtime
                ?.oisState ||
              asset.shadowState
            )
        ).length,
      matchCount:
        assets.filter(
          asset =>
            asset.comparison ===
            "match"
        ).length,
      mismatchCount:
        assets.filter(
          asset =>
            asset.comparison ===
            "mismatch"
        ).length,
      unknownCount:
        assets.filter(
          asset =>
            ![
              "running",
              "stopped"
            ].includes(
              asset.runtime
                ?.oisState ||
              asset.shadowState
            )
        ).length,
      transitionCount:
        assets.reduce(
          (sum, asset) =>
            sum +
            Number(
              asset.runtime
                ?.transitionCount ||
              0
            ),
          0
        ),
      unrecordedTransitionCount:
        0,
      anomalyCount:
        assets.reduce(
          (sum, asset) =>
            sum +
            Number(
              asset.anomalyCount ||
              0
            ),
          0
        ),
      successfulSensorChunkCount:
        Number(
          rawResult
            ?.successfulSensorCount ||
          0
        ),
      failedSensorChunkCount:
        Number(
          rawResult
            ?.failedSensorCount ||
          0
        ),
      averageCoveragePct:
        coverageValues.length > 0
          ? (
              roundFbheReportNumber(
                coverageValues.reduce(
                  (sum, value) =>
                    sum + value,
                  0
                ) /
                coverageValues.length,
                1
              ) || 0
            )
          : 0,
      completeChunkCount: 1,
      chunkCount: 1
    };

    const bounds =
      buildFbheBrowserBoundsV7(
        sourceChunk.startDate,
        sourceChunk.endDate
      );

    return {
      ok: true,
      startDate:
        sourceChunk.startDate,
      endDate:
        sourceChunk.endDate,
      dayCount:
        sourceChunk.dayCount,
      queue: {
        status:
          "complete",
        chunkCount: 1,
        completeCount: 1,
        pendingCount: 0,
        processingCount: 0,
        failedCount: 0,
        missingCount: 0,
        items: [
          {
            id: "",
            targetDate:
              sourceChunk.targetDate,
            status:
              "complete",
            requestedAt: "",
            startedAt: "",
            completedAt:
              String(
                rawResult
                  ?.collectedAt ||
                ""
              ),
            errorMessage: "",
            expiresAt: "",
            updatedAt: ""
          }
        ]
      },
      automaticApply: false,
      actualStateChanged: false,
      runtimeChanged: false,
      cycleChanged: false,
      source: {
        source:
          "OIS TAG Log Direct API · Browser RAW 분석",
        collectedAt:
          String(
            rawResult
              ?.collectedAt ||
            ""
          ),
        outputIntervalHours:
          Number(
            rawResult
              ?.outputIntervalHours ||
            1
          ),
        requestedSensorCountPerChunk:
          Number(
            rawResult
              ?.requestedSensorCount ||
            24
          ),
        successfulSensorChunkCount:
          Number(
            rawResult
              ?.successfulSensorCount ||
            0
          ),
        failedSensorChunkCount:
          Number(
            rawResult
              ?.failedSensorCount ||
            0
          )
      },
      analysis: {
        startAt:
          bounds.startAt
            .toISOString(),
        endAt:
          bounds.endAt
            .toISOString(),
        readOnly: true,
        runtimeUnit:
          "hour",
        transitionEstimate:
          "hourly_midpoint",
        mode:
          "browser_raw_chunk"
      },
      assets,
      summary
    };
  }

  async function requestFbheRawSourceV7(
    sourceChunk
  ) {
    return await apiRequest({
      url:
        API_URL +
        "?action=vibration_raw" +
        "&targetDate=" +
        encodeURIComponent(
          sourceChunk.targetDate
        ) + (sourceChunk.requestId ? "&requestId=" + encodeURIComponent(sourceChunk.requestId) : ""),
      timeoutMs:
        30000
    });
  }


  async function loadFbheVibrationShadowReport(
    options = {}
  ) {
    if (
      !canUseFbheVibrationShadow() && !(options.unified === true && state.unifiedRefreshBusy && hasAuthenticatedWriteAccess() && !isMobileMonitoringView())
    ) {
      return null;
    }

    const range =
      selectedFbheVibrationRange();

    if (
      range.dayCount < 1 ||
      range.dayCount > 366
    ) {
      return null;
    }

    state.vibrationClientAnalysis =
      true;

    try {
      const sourceChunks =
        buildFbheVibrationAnalysisChunks(
          range.startDate,
          range.endDate
        ).map(
          chunk => ({
            ...chunk,
            requestId: (options.requestItems || []).find(item => item.targetDate === chunk.startDate + "~" + chunk.endDate)?.id || "",
            targetDate:
              chunk.startDate +
              "~" +
              chunk.endDate
          })
        );

      const reports = [];
      const analysisErrors = [];

      if (options.unified && sourceChunks.some(chunk => !chunk.requestId)) throw new Error("FBHE 원본 요청 ID가 누락되었습니다.");

      for (
        let index = 0;
        index <
          sourceChunks.length;
        index += 1
      ) {
        const sourceChunk =
          sourceChunks[index];

        elements.vibrationHeadline
          .textContent =
            "브라우저 저장 RAW 분석 중 · " +
            (index + 1) +
            "/" +
            sourceChunks.length;

        elements.vibrationStatus
          .dataset.state =
            "running";

        elements.vibrationStatus
          .textContent =
            "Cloudflare에서 분석하지 않고 저장된 " +
            sourceChunk.startDate +
            " ~ " +
            sourceChunk.endDate +
            " OIS 원본을 이 PC 브라우저에서 계산하고 있습니다.";

        if (
          elements
            .vibrationQueryButton
        ) {
          elements
            .vibrationQueryButton
            .textContent =
              "저장자료 분석 중...";
        }

        try {
          const rawResult =
            await requestFbheRawSourceV7(
              sourceChunk
            );

          reports.push(
            analyzeFbheRawChunkV7(
              rawResult,
              sourceChunk
            )
          );
        } catch (error) {
          analysisErrors.push({
            ...sourceChunk,
            message:
              error?.message ||
              "저장 RAW 원본을 불러오지 못했습니다."
          });

          console.warn(
            "FBHE browser RAW analysis source failed:",
            sourceChunk,
            error
          );
        }

        await waitForMilliseconds(
          20
        );
      }

      if (
        reports.length === 0
      ) {
        throw new Error(
          analysisErrors[0]
            ?.message ||
          "저장된 FBHE OIS 원본을 브라우저에서 분석하지 못했습니다."
        );
      }

      const report =
        aggregateFbheVibrationChunkReports(
          reports,
          range,
          analysisErrors
        );

      if (
        report.analysis
      ) {
        report.analysis.mode =
          "browser_raw_merge";

        report.analysis.rawChunkCount =
          reports.length;

        report.analysis.failedRawChunkCount =
          analysisErrors.length;
      }

      if (
        report.summary
      ) {
        report.summary.chunkCount =
          sourceChunks.length;

        report.summary.completeChunkCount =
          reports.length;

        report.summary.analysisFailedChunkCount =
          analysisErrors.length;
      }

      if (
        report.queue
      ) {
        report.queue.chunkCount =
          sourceChunks.length;

        report.queue.completeCount =
          reports.length;

        report.queue.failedCount =
          analysisErrors.length;

        report.queue.missingCount =
          analysisErrors.length;

        report.queue.pendingCount =
          0;

        report.queue.processingCount =
          0;

        report.queue.status =
          analysisErrors.length === 0
            ? "complete"
            : reports.length > 0
              ? "partial_failed"
              : "failed";
      }

      const finalTargetDate =
        sourceChunks
          .at(-1)
          ?.targetDate ||
        "";

      const finalSourceAvailable =
        reports.some(
          chunkReport =>
            chunkReport
              ?.queue
              ?.items
              ?.some(
                item =>
                  item.targetDate ===
                  finalTargetDate &&
                  item.status ===
                  "complete"
              )
        );

      if (
        !finalSourceAvailable
      ) {
        for (
          const asset of
          report.assets ||
          []
        ) {
          asset.shadowState =
            "unknown";

          if (
            asset.runtime
          ) {
            asset.runtime.oisState =
              "unknown";
          }
        }

        if (
          report.summary
        ) {
          report.summary.shadowDecidedCount =
            0;

          report.summary.unknownCount =
            Number(
              report.summary.assetCount ||
              6
            );
        }
      }

      state.vibrationReport =
        report;

      state.vibrationReportRangeKey =
        range.key;

      cacheFbheVibrationReport(
        report,
        state.vibrationPreset
      );

      renderFbheVibrationShadow();

      if (
        analysisErrors.length > 0 &&
        !options.silent
      ) {
        showToast(
          "저장 RAW " +
          reports.length +
          "/" +
          sourceChunks.length +
          "구간을 브라우저에서 계산했습니다. 누락 " +
          analysisErrors.length +
          "구간은 OIS 이어조회로 보완할 수 있습니다.",
          "error"
        );
      }

      return report;
    } catch (error) {
      if (
        !options.silent
      ) {
        showToast(
          error.message ||
          "FBHE 저장 RAW 브라우저 분석에 실패했습니다.",
          "error"
        );
      }

      throw error;
    } finally {
      state.vibrationClientAnalysis =
        false;
    }
  }

  /* [FBHE-OIS-RESUME-TIMEOUT-V4-R3] */
  async function cancelFbheVibrationRequests(requestIds, reason) {
    const ids = [...new Set((requestIds || []).filter(Boolean))];
    if (ids.length === 0) return null;
    return await apiRequest({
      url: OIS_REQUEST_API_URL,
      method: "POST",
      body: {
        action: "cancel_fbhe_vibration_batch",
        requestIds: ids,
        reason: reason ||
          "FBHE OIS 기간조회가 5분간 진행되지 않아 자동 종료했습니다."
      }
    });
  }

  async function pollFbheVibrationRequests(requestIds, range, initialItems = []) {
    const uniqueIds = [...new Set((requestIds || []).filter(Boolean))];
    if (uniqueIds.length === 0) return [];
    if (uniqueIds.length > 12) {
      throw new Error("FBHE 진동 요청 구간이 12개를 초과했습니다.");
    }

    const itemMap = new Map(initialItems.map(item => [item.id, item]));
    const maximumAttempts = 2400;
    const noProgressTimeoutMs = 5 * 60 * 1000;
    let lastFingerprint = "";
    let lastProgressAt = Date.now();

    for (let attempt = 0; attempt < maximumAttempts; attempt += 1) {
      const result = await apiRequest({
        url: `${OIS_REQUEST_API_URL}?action=status_batch&compact=1&ids=${encodeURIComponent(uniqueIds.join(","))}`
      });

      for (const item of result.items || []) itemMap.set(item.id, item);
      const items = [...itemMap.values()];
      const fingerprint = items
        .map(item => `${item.id}:${item.status}:${item.completedAt || ""}:${item.updatedAt || ""}`)
        .sort()
        .join("|");

      if (!lastFingerprint || fingerprint !== lastFingerprint) {
        lastFingerprint = fingerprint;
        lastProgressAt = Date.now();
      }

      state.vibrationReport = {
        ok: true,
        startDate: range.startDate,
        endDate: range.endDate,
        dayCount: range.dayCount,
        queue: buildFbheVibrationQueueSummary(items),
        automaticApply: false,
        assets: [],
        summary: {}
      };
      renderFbheVibrationShadow();

      const active = items.filter(
        item => ["pending", "processing"].includes(item.status)
      );
      if (active.length === 0) return items;

      if (Date.now() - lastProgressAt >= noProgressTimeoutMs) {
        const activeIds = active.map(item => item.id).filter(Boolean);
        await cancelFbheVibrationRequests(
          activeIds,
          "FBHE OIS 기간조회가 5분간 진행되지 않아 자동 종료했습니다."
        ).catch(error => {
          console.warn("FBHE OIS auto-stop failed:", error);
        });

        const timeoutError = new Error(
          "5분간 진행이 없어 FBHE OIS 조회를 자동 종료했습니다. 이미 완료된 구간은 보존되며, 다음 OIS 이어조회에서 미완료 구간만 다시 조회합니다."
        );
        timeoutError.code = "FBHE_NO_PROGRESS_AUTO_STOP";
        throw timeoutError;
      }

      await waitForMilliseconds(3000);
    }

    throw new Error(
      "FBHE OIS 조회가 최대 대기시간을 초과했습니다. 완료된 구간은 그대로 보존됩니다."
    );
  }

  function hasCompletedFbheVibrationReportForSelectedRange() {
    const range = selectedFbheVibrationRange();
    const report = state.vibrationReport;

    if (
      !report ||
      report.startDate !== range.startDate ||
      report.endDate !== range.endDate
    ) {
      return false;
    }

    const assets = Array.isArray(report.assets)
      ? report.assets
      : [];

    if (assets.length < 1) {
      return false;
    }

    const queue = report.queue || {};
    const chunkCount = Number(queue.chunkCount || 0);
    const completeCount = Number(queue.completeCount || 0);
    const activeCount =
      Number(queue.pendingCount || 0) +
      Number(queue.processingCount || 0);
    const failedCount =
      Number(queue.failedCount || 0) +
      Number(queue.missingCount || 0);

    return (
      activeCount === 0 &&
      failedCount === 0 &&
      (
        chunkCount < 1 ||
        completeCount >= chunkCount
      )
    );
  }


  async function handleFbheVibrationQuery() {
    if (
      !canUseFbheVibrationShadow()
    ) {
      return;
    }

    elements
      .vibrationShadowPanel
      .open =
        true;

    if (
      hasCompletedFbheVibrationReportForSelectedRange()
    ) {
      renderFbheVibrationShadow();
      return;
    }

    if (
      restoreLastFbheVibrationRange()
    ) {
      if (
        hasCompletedFbheVibrationReportForSelectedRange()
      ) {
        renderFbheVibrationShadow();
        return;
      }
    }

    if (
      tryRestoreCachedReportForSelectedRange()
    ) {
      return;
    }

    renderFbheVibrationShadow();

    await migrateLegacySavedOneYearAnalysis();

    renderFbheVibrationShadow();
  }


  function closeFbheVibrationQueryWindow() {
    elements.vibrationShadowPanel.open = false;
  }


  async function handleFbheVibrationRun() {
    if (
      stopMobileMutation() ||
      !canUseFbheVibrationShadow() ||
      state.vibrationPolling
    ) {
      return;
    }

    if (
      hasCompletedFbheVibrationReportForSelectedRange()
    ) {
      renderFbheVibrationShadow();

      showToast(
        "현재 기간은 이미 조회된 계산 결과를 사용합니다."
      );

      return;
    }

    await requestFbheVibrationShadow(false);
  }


  async function requestFbheVibrationShadow(forceRefresh = false) {
    if (stopMobileMutation() || !canUseFbheVibrationShadow() || state.vibrationPolling) return;

    if (
      forceRefresh &&
      !window.confirm(
        "선택한 FBHE OIS 기간을 처음부터 전체 재조회합니다.\n\n기존 완료자료는 삭제하지 않으며 새 완료자료가 생기면 최신값으로 사용합니다. 계속할까요?"
      )
    ) {
      return;
    }
    const range = selectedFbheVibrationRange();

    if (range.dayCount < 1) {
      showToast("FBHE 진동 조회 시작일과 종료일을 확인해 주세요.", "error");
      return;
    }
    if (range.dayCount > 366) {
      showToast("FBHE 진동은 한 번에 최대 1년(366일)까지 조회할 수 있습니다.", "error");
      return;
    }
    if (range.endDate > maximumFbheVibrationDate()) {
      showToast("미래 날짜의 FBHE 진동은 조회할 수 없습니다.", "error");
      return;
    }

    state.vibrationPolling = true;
    state.vibrationReportRangeKey = range.key;
    renderFbheVibrationShadow();

    try {
      const created = await apiRequest({
        url: OIS_REQUEST_API_URL,
        method: "POST",
        body: {
          action: "create_fbhe_vibration_batch",
          startDate: range.startDate,
          endDate: range.endDate,
          forceRefresh
        }
      });
      const items = Array.isArray(created.items) ? created.items : [];
      state.vibrationPollRequestIds = items.map(item => item.id).filter(Boolean);
      state.vibrationReport = {
        ok: true,
        startDate: range.startDate,
        endDate: range.endDate,
        dayCount: range.dayCount,
        queue: buildFbheVibrationQueueSummary(items),
        automaticApply: false,
        assets: [],
        summary: {}
      };
      renderFbheVibrationShadow();

      const activeIds = items
        .filter(item => ["pending", "processing"].includes(item.status))
        .map(item => item.id)
        .filter(Boolean);

      if (activeIds.length > 0) {
        await pollFbheVibrationRequests(activeIds, range, items);
      }

      await loadFbheVibrationShadowReport();
      showToast(forceRefresh
        ? `FBHE OIS 진동 ${range.dayCount}일을 다시 수집해 운전시간을 분석했습니다.`
        : `FBHE OIS 진동 ${range.dayCount}일의 운전시간 분석을 완료했습니다.`);
    } catch (error) {
      showToast(error.message || "FBHE OIS 기간조회에 실패했습니다.", "error");
      await loadFbheVibrationShadowReport({ silent: true }).catch(() => null);
    } finally {
      state.vibrationPolling = false;
      state.vibrationPollRequestIds = [];
      renderFbheVibrationShadow();
    }
  }

  function renderAll() {
    if (!state.data) return;

    renderHeaderActions();
    renderTypeTabs();
    renderStatusFilters();
    renderSettings();
    renderOverviewRefreshPanel();
    renderFbheVibrationShadow();
    renderAverageStats();
    renderMissingTags();
    renderAssets();
    renderHistory();

    if (hasAuthenticatedWriteAccess()) {
      renderCandidates();
      renderBackfillStatus();
    }

    applyPublicMonitoringMode();
    applyMobileMonitoringMode();
  }

  function setBusy(isBusy) {
    actionBusy = Boolean(isBusy);
    renderBusyState();
  }

  function renderBusyState() {
    state.busy = actionBusy || blockingDataLoad !== 0 || pendingDataMutations > 0;
    const locked = isMobileMonitoringView() || !hasAuthenticatedWriteAccess() || state.busy || state.unifiedRefreshBusy;
    elements.refreshButton.disabled = locked;
    if (elements.unifiedRefreshResume) {
      const logResume = state.unifiedLogResume?.replacementAutoVersion === 3;
      elements.unifiedRefreshResume.hidden = !state.unifiedRuntimeResume && !logResume;
      elements.unifiedRefreshResume.textContent = state.unifiedRuntimeResume ? "조회 결과 다시 확인" : "업무일지 이어서 확인";
      elements.unifiedRefreshResume.disabled = elements.refreshButton.disabled;
    }
    const writeBlocked = !hasAuthenticatedWriteAccess();
    elements.scanButton.disabled = writeBlocked || state.busy || shouldHideAutomaticData();
    elements.historicalBackfillButton.disabled = writeBlocked || state.busy || state.backfillRunning;
    elements.overviewBackfillButton.disabled = writeBlocked || state.busy || state.backfillRunning;
    elements.auditHistoryButton.disabled = writeBlocked || state.busy || state.backfillRunning || state.auditRunning;
    elements.assetManagerButton.disabled = writeBlocked || state.busy;
    if (elements.vibrationQueryButton) elements.vibrationQueryButton.disabled = writeBlocked || state.busy || state.vibrationPolling;
    if (elements.vibrationRequeryButton) elements.vibrationRequeryButton.disabled = writeBlocked || state.busy || state.vibrationPolling;
    if (elements.vibrationApplyButton) elements.vibrationApplyButton.disabled =
      writeBlocked ||
      state.busy ||
      state.vibrationPolling ||
      state.vibrationApplying;
    /* LOCKED_CARD_REDRAW_V1
     * '기계팀 확인'과 날짜 수정(✎)은 그릴 때의 잠금 상태로 굳어, 불러오거나 저장하는 동안 그리면 끝난 뒤에도 회색으로 남았다.
     * 잠금이 바뀔 때마다 칸을 맞추고, 잠긴 채 그린 카드는 풀릴 때 한 번 다시 그려 안내 버튼 이름까지 맞춘다. */
    elements.assetGroups?.querySelectorAll?.("[data-mechanical-check], [data-mechanical-edit], [data-mechanical-save]")
      .forEach(control => { control.disabled = locked; });
    if (!locked && state.assetsDrawnLocked) renderAssets();
    if (!locked) redrawLockedHistory();
  }

  async function syncOperationChanges(days = 14) {
    if (
      isMobileMonitoringView() ||
      !hasAuthenticatedWriteAccess() ||
      state.busy && !state.data
    ) {
      return null;
    }

    return apiRequest({
      method: "POST",
      timeoutMs: 30000,
      body: {
        action: "operation_sync",
        days
      }
    });
  }

  async function loadData(options = {}) {
    const discardLoad = () => {
      if (options.strict) {
        const error = new Error("조회 중 데이터가 변경되었습니다. 다시 조회해 주세요.");
        error.code = "READ_SUPERSEDED";
        error.retryable = true;
        throw error;
      }
      return false;
    };
    // A background refresh skipped during a write must not cancel the caller
    // that will read back that write after it completes.
    if (pendingDataMutations > 0) return discardLoad();
    const sequence = ++dataLoadSequence;
    const sessionToken = getSessionToken();
    let readVersion = dataMutationVersion;
    const blocksControls = !options.silent || blockingDataLoad !== 0;
    if (blocksControls) {
      blockingDataLoad = sequence;
      renderBusyState();
    }
    const ownsLoad = () => sequence === dataLoadSequence && sessionToken === getSessionToken();
    const isCurrentLoad = () => ownsLoad() && readVersion === dataMutationVersion && pendingDataMutations === 0;

    try {
      if (!isCurrentLoad()) return discardLoad();
      let data = await apiRequest({ timeoutMs: Number(options.timeoutMs) || 20000 });
      if (!isCurrentLoad()) return discardLoad();
      const applyServerClock = payload => {
        const serverGeneratedAt = Date.parse(payload?.generatedAt || "");
        state.serverClockOffsetMs = Number.isFinite(serverGeneratedAt)
          ? serverGeneratedAt - Date.now()
          : 0;
      };

      applyServerClock(data);
      state.data = data;

      const shouldSyncOperations = (
        options.forceOperationSync === true && options.syncOperations !== false &&
        hasAuthenticatedWriteAccess(data) &&
        !isMobileMonitoringView() &&
        (options.forceOperationSync === true || !state.operationSyncCompleted)
      );
      let operationSyncResult = null;

      if (shouldSyncOperations) {
        try {
          operationSyncResult = await syncOperationChanges(14);
          if (!ownsLoad()) return discardLoad();
          state.operationSyncCompleted = true;
        } catch (syncError) {
          if (!ownsLoad()) return discardLoad();
          console.warn("업무일지 교체운전 자동 동기화 실패:", syncError);
          if (options.forceOperationSync) {
            showToast(syncError.message || "교체운전 자동 동기화에 실패했습니다.", "error");
          }
        }
        // Even a failed response may follow a committed write. Read it back;
        // do not render the pre-sync snapshot or automatically repeat the write.
        readVersion = dataMutationVersion;
        if (!isCurrentLoad()) return discardLoad();
        if (blocksControls) {
          blockingDataLoad = sequence;
          renderBusyState();
        }
        data = await apiRequest({ timeoutMs: Number(options.timeoutMs) || 20000 });
        if (!isCurrentLoad()) return discardLoad();
        applyServerClock(data);
        state.data = data;
      }

      if (hasAuthenticatedWriteAccess(data)) {
        elements.authNotice.hidden = true;
        elements.authNotice.removeAttribute("data-state");
      } else {
        elements.authNotice.hidden = false;
        elements.authNotice.dataset.state = "public";
        elements.authNotice.textContent = "공유 조회 전용 · 변경하려면 업무일지에서 로그인해 주세요.";
      }

      if (state.activeType !== "all" && !(data.types || []).some(type => type.key === state.activeType)) {
        state.activeType = "all";
      }

      renderAll();

      if (Number(operationSyncResult?.appliedStateChanges || 0) > 0) {
        showToast(operationSyncResult.message || "업무일지 교체운전을 자동 반영했습니다.");
      }
      return true;
    } catch (error) {
      if (!isCurrentLoad()) return discardLoad();
      if (options.strict) throw error;
      console.error("Blower 이력 데이터 조회 실패:", error);
      elements.authNotice.hidden = false;
      elements.authNotice.textContent = error.message || "Blower 이력을 불러오지 못했습니다.";
      showToast(error.message || "데이터를 불러오지 못했습니다.", "error");
    } finally {
      if (blockingDataLoad === sequence) {
        blockingDataLoad = 0;
        renderBusyState();
      }
    }
  }

  function switchType(type) {
    if (type !== "all" && !state.data?.types?.some(item => item.key === type)) return;
    state.activeType = type;
    state.statusFilter = "all";
    renderAll();
  }

  function switchSubview(subview) {
    if (subview === "detect" && (isMobileMonitoringView() || isPublicMonitoringView())) {
      subview = "overview";
    }
    state.subview = subview;
    if (elements.managementMenu) elements.managementMenu.open = false;

    document.querySelectorAll(".sub-tab").forEach(button => {
      const active = button.dataset.subview === subview;
      button.classList.toggle("is-active", active);
      if (active) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });

    document.querySelectorAll("[data-subview-panel]").forEach(panel => {
      const active = panel.dataset.subviewPanel === subview;
      panel.hidden = !active;
      panel.classList.toggle("is-active", active);
    });
  }

  function findAsset(tag) {
    return (state.data?.assets || []).find(asset => asset.tagNumber === tag) || null;
  }

  function explicitRuntimeEvents(asset) {
    const replacementAt = new Date(asset?.lastReplacementAt);
    return getAssetEvents(asset?.tagNumber)
      .filter(event => ["startup", "operation_start", "operation_stop", "runtime_correction"].includes(event.eventType))
      .map(event => ({ event, parsed: new Date(event.eventDate) }))
      .filter(item => !Number.isNaN(item.parsed.getTime()))
      .filter(item => Number.isNaN(replacementAt.getTime()) || item.parsed >= replacementAt)
      .sort((left, right) => {
        const timeDifference = right.parsed.getTime() - left.parsed.getTime();
        if (timeDifference !== 0) return timeDifference;
        return String(right.event.createdAt || "").localeCompare(String(left.event.createdAt || ""));
      });
  }

  function latestExplicitRuntimeEvent(asset) {
    return explicitRuntimeEvents(asset)[0]?.event || null;
  }

  function latestExplicitRuntimeBoundary(asset) {
    const event = latestExplicitRuntimeEvent(asset);
    const parsed = new Date(event?.eventDate);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  function previousExplicitRuntimeEvent(asset, selectedEvent) {
    const events = explicitRuntimeEvents(asset);
    const selectedIndex = events.findIndex(item => item.event.id === selectedEvent?.id);
    return selectedIndex >= 0 ? (events[selectedIndex + 1]?.event || null) : null;
  }

  function previousExplicitRuntimeEvents(asset, selectedEvent) {
    const events = explicitRuntimeEvents(asset);
    const selectedIndex = events.findIndex(item => item.event.id === selectedEvent?.id);
    return selectedIndex >= 0 ? events.slice(selectedIndex + 1).map(item => item.event) : [];
  }

  function findEvent(eventId) {
    return (state.data?.events || []).find(event => event.id === eventId) || null;
  }

  function runtimeEventState(event) {
    if (["startup", "operation_start"].includes(event?.eventType)) return "running";
    if (event?.eventType === "operation_stop") return "stopped";
    if (event?.eventType !== "runtime_correction") return "";
    return /(?:정지|stop)/i.test(String(event.actionType || "")) ? "stopped" : "running";
  }

  function resetRecordDialogVisibility() {
    const dateField = elements.recordDate?.closest(".field");
    if (dateField) dateField.hidden = false;
    elements.recordDate.type = "date";
    elements.recordDate.min = "";
    elements.recordDate.max = "";
    elements.recordDate.disabled = false;
    elements.recordEventId.value = "";
    elements.recordExpectedEventUpdatedAt.value = "";
    elements.runtimeEditResetToPending.value = "";
    state.runtimeEditOriginalDate = "";
    elements.issueTypeField.hidden = false;
    elements.actionTypeField.hidden = false;
    elements.replacementRunningField.hidden = true;
    elements.replacementStartupAtField.hidden = true;
    elements.replacementStartupAt.required = false;
    elements.runtimeHoursField.hidden = true;
    elements.runtimeStateField.hidden = true;
    elements.runtimeStateLabel.textContent = "변경할 운전상태";
    elements.runtimeCycleSummary.hidden = true;
    elements.runtimeCycleSummary.innerHTML = "";
    elements.runtimeEditPendingField.hidden = true;
    elements.runtimeEditPendingField.classList.remove("is-selected");
    elements.runtimeEditPendingButton.textContent = "교체 당시부터 정지 · 0시간";
    elements.recordNoteLabel.textContent = "비고 / 작업내용";
    elements.recordSaveButton.textContent = "저장";
    elements.candidateSourcePreview.hidden = true;
  }

  function canResetRuntimeEventToPending(asset, event) {
    const eventAt = new Date(event?.eventDate);
    const anchorAt = new Date(asset?.cycleRuntimeAnchorAt);
    const eventHours = Number(event?.runtimeHours);
    const cycleHours = Number(asset?.cycleElapsedHours);
    return Boolean(
      asset &&
      event?.eventType === "operation_stop" &&
      String(event.sourceType || "") === "manual" &&
      String(asset.cycleStartState || "legacy") !== "pending" &&
      asset.isRunning === false &&
      latestExplicitRuntimeEvent(asset)?.id === event.id &&
      !Number.isNaN(eventAt.getTime()) &&
      !Number.isNaN(anchorAt.getTime()) &&
      eventAt.getTime() === anchorAt.getTime() &&
      Number.isFinite(eventHours) &&
      Number.isFinite(cycleHours) &&
      Math.abs(eventHours - cycleHours) <= 0.05
    );
  }

  function canInferRuntimeEventPendingByDate(asset, event) {
    return Boolean(
      canResetRuntimeEventToPending(asset, event) &&
      String(asset?.cycleStartState || "legacy") === "legacy" &&
      previousExplicitRuntimeEvents(asset, event).length === 0
    );
  }

  function runtimeEditMinimumAt(asset, event) {
    const previous = previousExplicitRuntimeEvent(asset, event);
    if (previous) return new Date(previous.eventDate);
    const replacementAt = new Date(asset?.lastReplacementAt);
    if (
      event?.eventType === "operation_start" &&
      String(asset?.cycleStartState || "legacy") === "started" &&
      Math.abs(Number(event.runtimeHours || 0)) < 0.000001
    ) {
      return Number.isNaN(replacementAt.getTime()) ? null : replacementAt;
    }
    const cycleStartedAt = new Date(asset?.cycleStartedAt);
    if (String(asset?.cycleStartState || "legacy") === "started" && !Number.isNaN(cycleStartedAt.getTime())) {
      return cycleStartedAt;
    }
    return Number.isNaN(replacementAt.getTime()) ? null : replacementAt;
  }

  function updateRuntimeEditPreview() {
    if (elements.recordMode.value !== "runtime_state_edit") return;
    const asset = findAsset(elements.recordTag.value);
    const editedEvent = findEvent(elements.recordEventId.value);
    if (!asset || !editedEvent) return;

    const resetToPending = elements.runtimeEditResetToPending.value === "true";
    const editedAt = new Date(kstDateTimeInputToIso(elements.recordDate.value));
    const replacementAt = new Date(asset.lastReplacementAt);
    const previous = previousExplicitRuntimeEvent(asset, editedEvent);
    const restorePending = resetToPending || (
      canInferRuntimeEventPendingByDate(asset, editedEvent) &&
      (!Number.isNaN(editedAt.getTime()) && !Number.isNaN(replacementAt.getTime()) && editedAt <= replacementAt)
    );
    let previewHtml;

    if (restorePending) {
      previewHtml = `
        <span>수정 후</span>
        <strong>기동 대기 · 누적 0시간</strong>
        <small>${escapeHtml(formatDate(asset.lastReplacementAt))} 교체 후 아직 기동하지 않은 상태로 반영합니다.</small>
        <small>D-day·사용률·알림은 다음 기동 등록 전까지 계산하지 않습니다.</small>
      `;
    } else if (Number.isNaN(editedAt.getTime())) {
      previewHtml = `<span>수정 후</span><strong>시각을 확인해 주세요.</strong>`;
    } else if (window.BlowerUnifiedRefresh?.fbheSealRunAsset(asset)) {
      previewHtml = `
        <span>수정 후</span>
        <strong>${editedEvent.eventType === "operation_start" ? "수동 기동시각" : "수동 정지시각"} 수정 · RUN 재조회 필요</strong>
        <small>운전 이력 시각만 수정하며, 수정한 시각부터 현재까지를 기동시간으로 더하지 않습니다.</small>
        <small>기존 저장값은 보존하고, 누적 기동시간은 [최신화]의 RUN 1/0 조회 후 확정합니다.</small>
      `;
    } else if (editedEvent.eventType === "operation_start") {
      const baseHours = Number(editedEvent.runtimeHours || 0);
      const previewHours = Math.max(0, baseHours + ((currentServerDate().getTime() - editedAt.getTime()) / 3600000));
      previewHtml = `
        <span>수정 후</span>
        <strong>운전중 · 현재 누적 ${escapeHtml(formatDaysHours(previewHours))}</strong>
        <small>수정한 재기동시각부터 현재까지 Cycle 계산을 이어갑니다.</small>
      `;
    } else {
      const baseAt = previous
        ? new Date(previous.eventDate)
        : runtimeEditMinimumAt(asset, editedEvent);
      const baseHours = previous ? Number(previous.runtimeHours || 0) : 0;
      const previewHours = baseAt && !Number.isNaN(baseAt.getTime())
        ? Math.max(0, baseHours + ((editedAt.getTime() - baseAt.getTime()) / 3600000))
        : 0;
      previewHtml = `
        <span>수정 후</span>
        <strong>정지 · 누적 ${escapeHtml(formatDaysHours(previewHours))}</strong>
        <small>입력한 시각에서 Cycle 경과·D-day·사용률·알림을 고정합니다.</small>
      `;
    }

    elements.runtimeCycleSummary.hidden = false;
    elements.runtimeCycleSummary.innerHTML = `
      <span>현재 기록</span>
      <strong>${escapeHtml(formatKstDateTimeDisplay(editedEvent.eventDate))} · ${escapeHtml(eventLabel(editedEvent.eventType))} · 당시 ${escapeHtml(formatDaysHours(editedEvent.runtimeHours))}</strong>
      ${previewHtml}
      <small>기존 값과 수정자·수정일은 감사이력에 보존됩니다.</small>
    `;
  }

  function toggleRuntimeEditStartupPending() {
    if (elements.recordMode.value !== "runtime_state_edit") return;
    const asset = findAsset(elements.recordTag.value);
    const selected = elements.runtimeEditResetToPending.value !== "true";
    elements.runtimeEditResetToPending.value = selected ? "true" : "";
    elements.runtimeEditPendingField.classList.toggle("is-selected", selected);
    elements.runtimeEditPendingButton.textContent = selected
      ? "선택됨 · 교체 당시부터 정지"
      : "교체 당시부터 정지 · 0시간";
    elements.recordDate.disabled = selected;
    elements.recordDate.value = selected
      ? formatKstDateTimeInput(new Date(asset?.lastReplacementAt))
      : state.runtimeEditOriginalDate;
    updateRuntimeEditPreview();
  }

  async function resetRuntimeEventToStartupPending(tagNumber, eventId, event) {
    if (stopMobileMutation(event)) return;
    if (state.busy) return;

    const asset = findAsset(tagNumber);
    const editedEvent = findEvent(eventId);
    if (!asset || !editedEvent || !canResetRuntimeEventToPending(asset, editedEvent)) {
      showToast("최신 정지 이력 또는 현재 Cycle이 변경되었습니다. 새로고침 후 다시 확인해 주세요.", "error");
      return;
    }

    const previousBoundaries = previousExplicitRuntimeEvents(asset, editedEvent);
    const hasRunningBoundary = previousBoundaries.some(boundary => runtimeEventState(boundary) === "running");
    const warning = hasRunningBoundary
      ? "\n\n이전 기동·재기동 또는 운전중 보정 기록이 있습니다. 해당 기록은 감사이력에 보존하지만 현재 Cycle 기준에서는 제외합니다."
      : "";
    const confirmed = window.confirm(
      `${formatDate(asset.lastReplacementAt)} V-Belt 교체 후 한 번도 기동하지 않은 상태로 정정합니다.\n\n` +
      `현재: ${formatKstDateTimeDisplay(editedEvent.eventDate)} 정지 · 누적 ${formatDaysHours(editedEvent.runtimeHours)}\n` +
      "변경: 기동 대기 · 누적 0시간\n\n" +
      "교체일과 등록 근거는 유지되며 다음 실제 기동부터 다시 계산합니다." +
      warning +
      "\n\n계속할까요?"
    );
    if (!confirmed) return;

    setBusy(true);
    elements.historyDialog.close();
    try {
      const result = await apiRequest({
        method: "POST",
        body: {
          action: "runtime_event_edit",
          tagNumber,
          eventId: editedEvent.id,
          eventDate: editedEvent.eventDate,
          resetToStartupPending: true,
          confirmRuntimeBoundaryOverride: true,
          expectedEventUpdatedAt: editedEvent.updatedAt || "",
          expectedCycleRuntimeRevision: asset.cycleRuntimeRevision || "",
          expectedLastReplacementAt: asset.lastReplacementAt || "",
          changeNote: "교체 후 미기동 상태로 0시간 복원",
          note: editedEvent.note || ""
        }
      });
      showToast(result.message || "기동 대기·누적 0시간으로 정정했습니다.");
      await loadData({ silent: true });
      openAssetHistory(tagNumber);
    } catch (error) {
      console.error("Blower 미기동·0시간 복원 실패:", error);
      showToast(error.message || "0시간으로 복원하지 못했습니다.", "error");
      openAssetHistory(tagNumber);
    } finally {
      setBusy(false);
    }
  }

  async function toggleAssetOperation(tagNumber, button = null) {
    if (stopMobileMutation()) return;
    if (state.busy) return;

    const asset = findAsset(tagNumber);
    if (!asset || !asset.lastReplacementAt) {
      showToast("먼저 V-Belt 교체 이력을 등록해 주세요.", "error");
      return;
    }

    const startupPending = String(asset.cycleStartState || "legacy") === "pending" &&
      !(asset.tagNumber === "203HRJ01AN601" && String(asset.cycleStartRevision || "").startsWith("lime2a-first-run-v1:")) &&
      !(asset.tagNumber === "103HRJ01AN602" && String(asset.cycleStartRevision || "").startsWith("lime1b-first-run-v1:"));
    const targetRunning = startupPending || !asset.isRunning;
    const eventDate = currentServerDate().toISOString();
    const body = startupPending
      ? {
          action: "startup",
          tagNumber,
          eventDate,
          expectedLastReplacementAt: asset.lastReplacementAt,
          note: "카드에서 직접 기동"
        }
      : {
          action: "runtime_state",
          tagNumber,
          eventDate,
          isRunning: targetRunning,
          expectedCycleRuntimeRevision: asset.cycleRuntimeRevision || "",
          note: targetRunning ? "카드에서 직접 기동" : "카드에서 직접 정지"
        };

    setBusy(true);
    if (button) button.disabled = true;

    try {
      const result = await apiRequest({ method: "POST", body });
      showToast(result.message || (targetRunning ? "기동했습니다." : "정지했습니다."));
      state.operationSyncCompleted = true;
      await loadData({ silent: true, syncOperations: false });
    } catch (error) {
      console.error("Blower 기동·정지 저장 실패:", error);
      showToast(error.message || "기동·정지 상태를 변경하지 못했습니다.", "error");
    } finally {
      if (button) button.disabled = false;
      setBusy(false);
    }
  }

  function setDataparcRuntimeStatus(tagNumber, statusText) {
    state.dataparcRuntimeTag = String(tagNumber || "");
    state.dataparcRuntimeStatus = String(statusText || "");
    renderAssets();
  }

  async function waitForDataparcRuntimeProbe(requestId, assetTag = DATAPARC_RUNTIME_PILOT_TAG) {
    const deadline = Date.now() + (2 * 60 * 60 * 1000);
    const retryWaits = [1000, 2000, 4000, 8000];
    let consecutiveFailures = 0;

    while (Date.now() < deadline) {
      let payload;
      try {
        payload = await apiRequest({
          method: "GET",
          url: `${OIS_REQUEST_API_URL}?action=status_batch&compact=1&ids=${encodeURIComponent(requestId)}&_=${Date.now()}`,
          timeoutMs: Math.min(20000, Math.max(1, deadline - Date.now()))
        });
        consecutiveFailures = 0;
      } catch (error) {
        const retryable = [0, 429, 502, 503, 504].includes(Number(error?.status));
        if (!retryable || consecutiveFailures >= retryWaits.length) throw error;
        const remainingMs = deadline - Date.now();
        if (remainingMs <= 0) break;
        const waitMs = Math.min(
          remainingMs,
          30000,
          Math.max(retryWaits[consecutiveFailures], Number(error?.retryAfterMs) || 0)
        );
        consecutiveFailures += 1;
        setDataparcRuntimeStatus(assetTag, "재연결 중");
        await waitForMilliseconds(waitMs);
        continue;
      }
      const item = (Array.isArray(payload.items) ? payload.items : [])
        .find(candidate => String(candidate?.id || "") === requestId);

      if (!item) {
        throw new Error("DataPARC 조회 요청 상태를 찾지 못했습니다.");
      }

      if (item.status === "complete") return item;
      if (item.status === "failed") {
        throw new Error(item.errorMessage || "회사 PC에서 DataPARC 조회를 완료하지 못했습니다.");
      }

      setDataparcRuntimeStatus(
        assetTag,
        item.status === "processing" ? "계산 중" : "대기 중"
      );
      await waitForMilliseconds(Math.min(3000, Math.max(0, deadline - Date.now())));
    }

    throw new Error("DataPARC 조회 대기시간이 초과되었습니다. 회사 PC Agent 상태를 확인해 주세요.");
  }

  async function syncDataParcBlowerRuntime(tagNumber, requestedStartAt = "", signalOptions = {}) {
    if (stopMobileMutation() || state.dataparcRuntimeBusy) return;

    const normalizedTag = String(tagNumber || "").trim().toUpperCase();
    if (!DATAPARC_RUNTIME_ASSET_TAGS.has(normalizedTag)) {
      showToast("DataPARC 기간조회 대상 설비를 확인해 주세요.", "error");
      return;
    }
    const dataParcTag = normalizedTag === DATAPARC_RUNTIME_PILOT_TAG
      ? DATAPARC_RUNTIME_KNOWN_SOURCE : String(signalOptions.dataParcTag || "").trim();
    if (!isDataParcRunSignalTag(dataParcTag) ||
      (normalizedTag !== DATAPARC_RUNTIME_PILOT_TAG && (signalOptions.confirmRunSignal !== true || dataParcTag === DATAPARC_RUNTIME_KNOWN_SOURCE))) {
      showToast("이 설비의 DataPARC RUN TAG와 1=기동 · 0=정지 신호를 확인해 주세요.", "error");
      return;
    }

    state.dataparcRuntimeBusy = true;
    setDataparcRuntimeStatus(normalizedTag, "요청 중");

    try {
      const recovery = signalOptions.confirmedGapRecovery;
      const roleRecovery = signalOptions.rolePriorityRecovery;
      if (roleRecovery && (recovery || signalOptions.requireFirstRunStart === true)) {
        throw new Error("교체 기준 보완과 다른 조회를 함께 요청할 수 없습니다.");
      }
      if (roleRecovery) {
        if (roleRecovery.proof.tagNumber !== normalizedTag || roleRecovery.proof.dataParcTag !== dataParcTag ||
            Date.parse(requestedStartAt) !== Date.parse(roleRecovery.proof.startAt)) {
          throw new Error("다시 계산할 설비·신호·교체시각이 변경됐습니다.");
        }
        await verifyFreshRolePriorityRecovery(roleRecovery.proof, roleRecovery.owner);
      }
      if (recovery) {
        if (recovery.proof.tagNumber !== normalizedTag || recovery.proof.dataParcTag !== dataParcTag ||
            Date.parse(requestedStartAt) !== Date.parse(recovery.proof.startAt)) {
          throw new Error("보완 조회의 설비·신호·교체시각이 변경됐습니다.");
        }
        await verifyFreshConfirmedGapRecovery(recovery.proof, recovery.owner);
      }
      const createBody = {
        action: "create_blower_runtime_probe"
      };
      if (normalizedTag !== DATAPARC_RUNTIME_PILOT_TAG) {
        createBody.assetTag = normalizedTag;
        createBody.dataParcTag = dataParcTag;
        createBody.confirmRunSignal = true;
      }
      const normalizedStartAt = String(requestedStartAt || "").trim();
      if (normalizedStartAt) createBody.startAt = normalizedStartAt;
      if (recovery) Object.assign(createBody, {
        unifiedRefresh: true, incrementalRefresh: false, requireIncrementalAppend: false,
        expectedLastReplacementAt: recovery.proof.lastReplacementAt,
        expectedCycleStartState: recovery.proof.cycleStartState,
        expectedCycleStartedAt: recovery.proof.cycleStartedAt,
        expectedCycleStartRevision: recovery.proof.cycleStartRevision,
        expectedCycleRuntimeRevision: recovery.proof.cycleRuntimeRevision
      });
      if (roleRecovery) Object.assign(createBody, {
        rolePriorityRecovery: true, selectedCompletionAt: roleRecovery.proof.startAt,
        unifiedRefresh: true, incrementalRefresh: false, requireIncrementalAppend: false,
        expectedLastReplacementAt: roleRecovery.proof.lastReplacementAt,
        expectedCycleStartState: roleRecovery.proof.cycleStartState,
        expectedCycleStartedAt: roleRecovery.proof.cycleStartedAt,
        expectedCycleStartRevision: roleRecovery.proof.cycleStartRevision,
        expectedCycleRuntimeRevision: roleRecovery.proof.cycleRuntimeRevision
      });

      const created = await apiRequest({
        method: "POST",
        url: OIS_REQUEST_API_URL,
        body: createBody
      });
      const requestId = String(
        created?.item?.id ||
        created?.items?.[0]?.id ||
        created?.requestId ||
        ""
      ).trim();

      if (!requestId) {
        throw new Error("DataPARC 조회 요청 ID를 받지 못했습니다.");
      }

      setDataparcRuntimeStatus(normalizedTag, "대기 중");
      await waitForDataparcRuntimeProbe(requestId, normalizedTag);
      if (recovery) await verifyFreshConfirmedGapRecovery(recovery.proof, recovery.owner);
      if (roleRecovery) await verifyFreshRolePriorityRecovery(roleRecovery.proof, roleRecovery.owner);
      if (signalOptions.requireFirstRunStart === true) {
        const completed = await apiRequest({ method: "GET",
          url: `${OIS_REQUEST_API_URL}?action=status_batch&ids=${encodeURIComponent(requestId)}&_=${Date.now()}` });
        const result = completed?.items?.find(item => item.id === requestId && item.status === "complete")?.result;
        const first = Date.parse(result?.firstRunStartedAt);
        if (result?.assetTag !== normalizedTag || result.dataParcTag !== dataParcTag ||
            Date.parse(result.startAt) !== Date.parse(requestedStartAt) ||
            !(Date.parse(requestedStartAt) < first && first < Date.parse(result.observedAt))) {
          throw new Error("첫 RUN 전환을 확인하지 못했습니다. 기존 누적시간과 조회 기준을 유지했습니다.");
        }
      }
      setDataparcRuntimeStatus(normalizedTag, "저장 중");

      const applied = await apiRequest({
        method: "POST",
        body: {
          action: roleRecovery ? "apply_role_priority_runtime_recovery" : "dataparc_runtime_sync",
          requestId,
          ...(signalOptions.requireFirstRunStart === true ? { requireFirstRunStart: true } : {})
        }
      });

      state.operationSyncCompleted = true;
      await loadData({ silent: true, syncOperations: false });
      showToast(applied.message || "DataPARC 누적 운전시간과 현재 상태를 저장했습니다.");
    } catch (error) {
      console.error("DataPARC Blower 운전시간 동기화 실패:", error);
      showToast(error.message || "DataPARC 운전시간을 저장하지 못했습니다.", "error");
    } finally {
      state.dataparcRuntimeBusy = false;
      state.dataparcRuntimeTag = "";
      state.dataparcRuntimeStatus = "";
      renderAssets();
      if (typeof redrawLockedHistory === "function") redrawLockedHistory();
    }
  }

  // A partial measured interval is not enough to authorize a full-cycle query.
  // This first recovery path is limited to Bag Filter clocks independently
  // reconciled by the server from approved, minute-precision completion proof.
  function confirmedGapRecoveryProof(asset) {
    const basis = asset?.dataParcRuntimeBasis;
    const automatic = asset?.replacementAutoCycle;
    const coverage = asset ? commonRunCoverage(asset) : null;
    const clock = Date.parse(automatic?.confirmedReplacementAt || "");
    const start = Date.parse(basis?.startAt || "");
    const end = Date.parse(basis?.observedAt || "");
    const storedHours = asset?.cycleElapsedHours ?? asset?.runtimeHours;
    if (asset?.blowerType !== "flyash_bag" || asset.enabled === false || asset.enabled === 0 ||
        !isDataParcRuntimeAsset(asset) || asset.hasUnverifiedDataParcHistory !== false ||
        !coverage?.replacementClockConfirmed || !coverage.basis ||
        automatic?.timePrecision !== "minute" || automatic.completionClockConflict === true ||
        basis?.coverageComplete !== false || basis.cycleBasisConfirmed !== true || basis.appendReady !== true ||
        basis.confirmedGapRecoveryEligible !== true ||
        !Number.isFinite(clock) || clock % 60000 !== 0 || !(clock < start && start < end) ||
        clock !== Date.parse(basis.requiredStartAt || "") || clock !== Date.parse(asset.actualLastReplacementAt || "") ||
        clock !== Date.parse(asset.lastReplacementAt || "") ||
        !["legacy", "started"].includes(asset.cycleStartState) ||
        !String(asset.cycleStartRevision || "").trim() || !String(asset.cycleRuntimeRevision || "").trim() ||
        !String(basis.requestId || "").trim() || !isDataParcRunSignalTag(basis.dataParcTag) ||
        basis.dataParcTag !== asset.dataParcTag ||
        !Number.isSafeInteger(basis.runningSeconds) || basis.runningSeconds < 0 ||
        !Number.isFinite(basis.runtimeHours) || Math.abs(basis.runtimeHours * 3600 - basis.runningSeconds) > 2 ||
        !Number.isFinite(storedHours) || Math.abs(storedHours - basis.runtimeHours) > 0.000001) return null;
    return {
      tagNumber: asset.tagNumber, dataParcTag: basis.dataParcTag,
      startAt: automatic.confirmedReplacementAt, lastReplacementAt: asset.lastReplacementAt,
      cycleStartState: asset.cycleStartState,
      cycleStartedAt: String(asset.cycleStoredStartedAt ?? asset.cycleStartedAt ?? ""),
      cycleStartRevision: asset.cycleStartRevision, cycleRuntimeRevision: asset.cycleRuntimeRevision,
      previousRequestId: basis.requestId, previousStartAt: basis.startAt, previousObservedAt: basis.observedAt,
      previousRunningSeconds: basis.runningSeconds,
      clockEventId: String(automatic.confirmedClockEventId || automatic.eventId || ""),
      clockSourceHash: String(automatic.confirmedClockSourceSnapshotSha256 || automatic.sourceSnapshotSha256 || "")
    };
  }

  function rolePriorityRecoveryProof(asset) {
    const automatic = asset?.replacementAutoCycle;
    const selected = window.BlowerUnifiedRefresh?.rolePriorityReview(asset)?.selected;
    const basis = asset?.dataParcRuntimeBasis;
    const storedHours = asset?.cycleElapsedHours ?? asset?.runtimeHours;
    const target = Date.parse(selected?.selectedCompletionAt || "");
    const prior = Date.parse(asset?.lastReplacementAt || "");
    const observed = Date.parse(basis?.observedAt || "");
    if (asset?.tagNumber !== "103HRJ01AN601" || asset.blowerType !== "limestone" ||
        asset.enabled === false || asset.enabled === 0 || !["legacy", "pending"].includes(asset.cycleStartState) ||
        String(asset.cycleStoredStartedAt ?? asset.cycleStartedAt ?? "").trim() ||
        automatic?.rolePriorityRecoveryEligible !== true || automatic.rolePrioritySourceRevoked === true ||
        selected?.timePrecision !== "minute" || selected.requiredRebuild !== true ||
        asset.hasUnverifiedDataParcHistory !== false || basis?.appendReady !== true ||
        !Number.isFinite(target) || target % 60000 !== 0 || !(prior < target && target < observed) ||
        Date.parse(basis.startAt || "") !== prior || basis.dataParcTag !== asset.dataParcTag ||
        !isDataParcRunSignalTag(basis.dataParcTag) || !String(basis.requestId || "").trim() ||
        !String(asset.cycleStartRevision || "").trim() || !String(asset.cycleRuntimeRevision || "").trim() ||
        !Number.isSafeInteger(basis.runningSeconds) || basis.runningSeconds < 0 ||
        !Number.isFinite(basis.runtimeHours) || Math.abs(basis.runtimeHours * 3600 - basis.runningSeconds) > 2 ||
        !Number.isFinite(storedHours) || Math.abs(storedHours - basis.runtimeHours) > 0.000001) return null;
    return {
      tagNumber: asset.tagNumber, dataParcTag: basis.dataParcTag, startAt: selected.selectedCompletionAt,
      lastReplacementAt: asset.lastReplacementAt, cycleStartState: asset.cycleStartState,
      cycleStartedAt: String(asset.cycleStoredStartedAt ?? asset.cycleStartedAt ?? ""),
      cycleStartRevision: asset.cycleStartRevision, cycleRuntimeRevision: asset.cycleRuntimeRevision,
      previousRequestId: basis.requestId, previousStartAt: basis.startAt,
      previousObservedAt: basis.observedAt, previousRunningSeconds: basis.runningSeconds,
      selectedRole: selected.selectedRole, selectedSourceLogId: selected.selectedSourceLogId,
      selectedSourceKey: selected.selectedSourceKey,
      selectedSourceSnapshotSha256: selected.selectedSourceSnapshotSha256
    };
  }

  async function verifyFreshConfirmedGapRecovery(proof, owner) {
    return verifyFreshRuntimeRecovery(proof, owner, confirmedGapRecoveryProof);
  }

  async function verifyFreshRolePriorityRecovery(proof, owner) {
    return verifyFreshRuntimeRecovery(proof, owner, rolePriorityRecoveryProof);
  }

  async function verifyFreshRuntimeRecovery(proof, owner, currentProof) {
    const assertOwner = () => {
      if (!owner || getSessionToken() !== owner || !hasAuthenticatedWriteAccess() || isMobileMonitoringView() ||
          state.busy || state.unifiedRefreshBusy || state.backfillRunning ||
          JSON.stringify(currentProof(findAsset(proof.tagNumber))) !== JSON.stringify(proof)) {
        throw new Error("조회 기준 또는 로그인 상태가 변경됐습니다. 새로고침 후 보완 조회를 다시 열어 주세요.");
      }
    };
    assertOwner();
    // Start at a known predecessor, then follow the server's sorted page cursor.
    // This avoids re-reading all 27 assets for a single recovery.
    let cursor = (state.data.assets || []).map(a => a.tagNumber).filter(tag => tag < proof.tagNumber).sort().at(-1) || "";
    for (let pageIndex = 0; pageIndex < 64; pageIndex++) {
      const page = await apiRequest({ url: API_URL + "?action=refresh_state_page&limit=2&cursor=" + encodeURIComponent(cursor), timeoutMs: 20000 });
      assertOwner();
      if (page?.ok !== true || page.version !== "blower-refresh-state-page-v1" || page.permissions?.canWrite !== true ||
          !Array.isArray(page.assets) || page.assets.length > 2 || typeof page.done !== "boolean" ||
          !Number.isFinite(Date.parse(page.generatedAt || "")) ||
          page.assets.some((a, i) => !a || typeof a.tagNumber !== "string" || a.tagNumber <= cursor ||
            (i > 0 && a.tagNumber <= page.assets[i - 1].tagNumber)) ||
          (page.done ? page.nextCursor !== null : !page.assets.length || page.nextCursor !== page.assets.at(-1).tagNumber)) {
        throw new Error("서버의 최신 교체 기준과 권한을 확인하지 못했습니다. 기존 값은 유지합니다.");
      }
      const asset = page.assets.find(a => a.tagNumber === proof.tagNumber);
      if (asset) {
        if (JSON.stringify(currentProof(asset)) !== JSON.stringify(proof)) {
          throw new Error("서버의 교체 기준 또는 누적값이 변경됐습니다. 새로고침 후 보완 조회를 다시 열어 주세요.");
        }
        return;
      }
      if (page.done || page.assets.some(a => a.tagNumber > proof.tagNumber)) break;
      cursor = page.nextCursor;
    }
    throw new Error("보완 조회 대상 설비를 확인하지 못했습니다. 기존 값은 유지합니다.");
  }

  function openDataParcRuntimeDialog(tagNumber, options = {}) {
    if (stopMobileMutation() || state.dataparcRuntimeBusy) return;

    const normalizedTag = String(tagNumber || "").trim().toUpperCase();
    const asset = findAsset(normalizedTag);
    const roleRecovery = options.rolePriority === true ? rolePriorityRecoveryProof(asset) : null;
    const recovery = options.rolePriority === true ? roleRecovery
      : options.confirmedGap === true ? confirmedGapRecoveryProof(asset) : null;
    state.dataparcConfirmedGapRecovery = null;
    state.dataparcRolePriorityRecovery = null;
    if ((options.confirmedGap === true || options.rolePriority === true) &&
        (options.confirmedGap === true && options.rolePriority === true || !recovery || !hasAuthenticatedWriteAccess() ||
        state.busy || state.unifiedRefreshBusy || state.backfillRunning || !getSessionToken())) {
      showToast("교체시각의 근거와 보완 조회 조건을 확인할 수 없습니다.", "error");
      return;
    }

    if (
      !isDataParcRuntimeAsset(asset) ||
      !asset ||
      !asset.lastReplacementAt
    ) {
      showToast("DataPARC 기간조회 대상 설비를 확인할 수 없습니다.", "error");
      return;
    }

    const replacementDate = new Date(asset.lastReplacementAt);
    const replacementMinuteCeiling = Number.isNaN(replacementDate.getTime())
      ? null
      : new Date(
          Math.ceil(replacementDate.getTime() / 60000) * 60000
        );
    const explicitStartDate = String(asset.cycleStartState || "") === "started" && asset.cycleStoredStartedAt
      ? new Date(asset.cycleStoredStartedAt) : null;
    const minimumDate = explicitStartDate && !Number.isNaN(explicitStartDate.getTime()) && replacementMinuteCeiling
      ? new Date(Math.max(replacementMinuteCeiling.getTime(), Math.ceil(explicitStartDate.getTime() / 60000) * 60000))
      : replacementMinuteCeiling;
    const minimumInput = recovery ? formatKstDateTimeInput(new Date(recovery.startAt))
      : minimumDate ? formatKstDateTimeInput(minimumDate) : "";
    const previousBasis = getLatestDataParcRuntimeBasis(normalizedTag);
    const previousBasisDate = previousBasis
      ? new Date(previousBasis.startAt)
      : null;
    const previousInput = previousBasisDate && !Number.isNaN(previousBasisDate.getTime())
      ? formatKstDateTimeInput(previousBasisDate)
      : "";

    elements.dataparcRuntimeDialogTag.value = normalizedTag;
    elements.dataparcRuntimeDialogAsset.textContent =
      `${asset.displayName} · ${asset.tagNumber}`;
    elements.dataparcRuntimeStartAt.value = recovery ? minimumInput : previousInput || minimumInput;
    elements.dataparcRuntimeStartAt.readOnly = Boolean(recovery);
    elements.dataparcRuntimeStartAt.min = minimumInput;
    elements.dataparcRuntimeStartAt.max = formatKstDateTimeInput();
    elements.dataparcRuntimeMinimum.textContent = minimumInput
      ? `현재 ${isInitialStartupBasis(asset) ? "최초 기동" : "V-Belt 교체"} 이후(${formatKstDateTimeDisplay(asset.lastReplacementAt)})의 시각만 선택할 수 있습니다.`
      : "현재 V-Belt 교체 이후의 시각을 선택해 주세요.";
    elements.dataparcRuntimePreviousBasis.hidden = !previousBasis;
    elements.dataparcRuntimePreviousBasis.textContent = previousBasis
      ? `최근 조회: ${formatKstDateTimeDisplay(previousBasis.startAt)} → ${formatKstDateTimeDisplay(previousBasis.observedAt)}${previousBasis.coverageComplete === false ? " · 일부 기간 RUN 누적 · 교체 기준 확인 필요" : ""}`
      : "";

    const savedSignal = savedDataParcRunSignal(asset);
    const fixedSignal = normalizedTag === DATAPARC_RUNTIME_PILOT_TAG;
    elements.dataparcRuntimeSourceTag.value = savedSignal;
    elements.dataparcRuntimeSourceTag.readOnly = fixedSignal || Boolean(recovery);
    elements.dataparcRuntimeSourceTag.dataset.savedSignal = savedSignal;
    elements.dataparcRuntimeSourceSummary.textContent = savedSignal ? "운전 신호 설정 · 연결됨" : "운전 신호 설정 · 최초 1회";
    elements.dataparcRuntimeSourceSettings.open = !savedSignal;
    elements.dataparcRuntimeConfirmSignal.checked = Boolean(savedSignal);
    elements.dataparcRuntimeConfirmSignal.disabled = Boolean(recovery);
    elements.dataparcRuntimeConfirmField.hidden = fixedSignal;
    if (elements.dataparcRuntimeRangeWarning) {
      elements.dataparcRuntimeRangeWarning.textContent = roleRecovery
        ? "선택한 교체 완료시각부터 RUN을 다시 측정합니다. 근거와 결과가 검증되면 교체 기준과 누적시간을 함께 갱신합니다."
        : "선택한 시각 이후의 RUN 누적시간과 현재 상태를 갱신합니다. V-Belt 교체일은 유지됩니다.";
    }
    elements.dataparcRuntimeSourceHelp.textContent = previousBasis?.coverageComplete === false || asset.cycleSourceReview
      ? "저장된 조회구간을 표시합니다. [최신화]로 마지막 성공 이후 RUN을 이어서 확인하며, 교체 기준 확인 전에는 전체 Cycle 누적으로 확정하지 않습니다."
      : fixedSignal
      ? "Silo #B에서 확인된 운전 신호입니다."
      : isInitialStartupBasis(asset)
        ? "확인된 최초 기동 시각부터 실제 RUN=1 구간만 합산합니다. 최초 조회에 성공하면 통합조회에서 마지막 성공 시각 이후를 이어서 조회합니다."
      : window.BlowerUnifiedRefresh?.fbheSealRunAsset(asset)
        ? "현재 설비 TAG는 이력의 식별번호입니다. 임의로 AP/AN 또는 XB04를 바꾸지 말고 실제 1=기동·0=정지 RUN 전체 TAG를 입력해 주세요. 첫 조회는 확인된 실제 기동일이 있으면 그 시각부터, 없으면 교체일부터 RUN=1 구간만 합산합니다. 성공 후에는 [최신화]만 사용합니다."
        : "DataPARC에서 해당 설비의 RUN 신호 전체 TAG를 복사해 주세요. 조회·저장에 성공하면 다음부터 자동 입력됩니다.";
    if (recovery) {
      if (roleRecovery) state.dataparcRolePriorityRecovery = { proof: recovery, owner: getSessionToken() };
      else state.dataparcConfirmedGapRecovery = { proof: recovery, owner: getSessionToken() };
      elements.dataparcRuntimeMinimum.textContent = `${roleRecovery ? "업무일지에서 선택한 교체 완료" : "확정된 교체 완료"} ${formatKstDateTimeDisplay(recovery.startAt)}부터 현재까지 다시 측정합니다.`;
      elements.dataparcRuntimePreviousBasis.textContent = `기존 측정 구간: ${formatKstDateTimeDisplay(recovery.previousStartAt)} → ${formatKstDateTimeDisplay(recovery.previousObservedAt)}`;
      elements.dataparcRuntimeSourceHelp.textContent = roleRecovery
        ? "선택한 완료시각부터 RUN을 다시 측정합니다. 업무일지 근거와 새 결과가 모두 검증된 뒤 교체 기준과 누적시간을 함께 갱신합니다. 조회 중에는 기존 값이 유지되며, 변경 전 이력은 보존됩니다."
        : "누락 구간을 포함한 전체 기간의 RUN을 다시 측정합니다. 새 결과가 검증되면 누적값을 갱신합니다. 기존 값에 중복해서 더하지 않으며, 조회 실패 시 기존 값과 이력은 유지합니다.";
    }
    elements.dataparcRuntimeDialog.showModal();
    window.setTimeout(() => (savedSignal ? elements.dataparcRuntimeStartAt : elements.dataparcRuntimeSourceTag).focus(), 0);
  }

  async function submitDataParcRuntimeRange(event) {
    event?.preventDefault?.();
    if (stopMobileMutation(event) || state.dataparcRuntimeBusy) return;

    const tagNumber = String(elements.dataparcRuntimeDialogTag.value || "").trim().toUpperCase();
    const startAt = kstDateTimeInputToIso(elements.dataparcRuntimeStartAt.value);
    const confirmedGapRecovery = state.dataparcConfirmedGapRecovery;
    const rolePriorityRecovery = state.dataparcRolePriorityRecovery;
    const selectedRecovery = rolePriorityRecovery || confirmedGapRecovery;
    const currentProof = !selectedRecovery ? null
      : rolePriorityRecovery ? rolePriorityRecoveryProof : confirmedGapRecoveryProof;
    if (selectedRecovery && (rolePriorityRecovery && confirmedGapRecovery || selectedRecovery.owner !== getSessionToken() ||
        !hasAuthenticatedWriteAccess() || state.busy || state.unifiedRefreshBusy || state.backfillRunning ||
        JSON.stringify(currentProof(findAsset(tagNumber))) !== JSON.stringify(selectedRecovery.proof) ||
        Date.parse(startAt) !== Date.parse(selectedRecovery.proof.startAt) ||
        elements.dataparcRuntimeSourceTag.value !== selectedRecovery.proof.dataParcTag)) {
      showToast("보완 조회 기준이 변경됐습니다. 새로고침 후 다시 열어 주세요.", "error");
      return;
    }

    if (!startAt) {
      showToast("계획정비 이후 DataPARC 조회 시작일시를 선택해 주세요.", "error");
      elements.dataparcRuntimeStartAt.focus();
      return;
    }

    const asset = findAsset(tagNumber);
    const replacementTime = new Date(asset?.lastReplacementAt || "").getTime();
    const selectedTime = new Date(startAt).getTime();
    if (
      !Number.isFinite(selectedTime) ||
      (
        Number.isFinite(replacementTime) &&
        selectedTime < replacementTime
      )
    ) {
      showToast(`DataPARC 조회 시작은 현재 ${isInitialStartupBasis(asset) ? "최초 기동" : "V-Belt 교체"} 이후로 선택해 주세요.`, "error");
      elements.dataparcRuntimeStartAt.focus();
      return;
    }

    if (!isDataParcRuntimeAsset(asset) || !Number.isFinite(replacementTime)) {
      showToast("현재 V-Belt 교체일을 확인한 후 조회해 주세요.", "error");
      return;
    }
    const dataParcTag = tagNumber === DATAPARC_RUNTIME_PILOT_TAG
      ? DATAPARC_RUNTIME_KNOWN_SOURCE : String(elements.dataparcRuntimeSourceTag.value || "").trim();
    if (!isDataParcRunSignalTag(dataParcTag)) {
      elements.dataparcRuntimeSourceSettings.open = true;
      showToast("GSPOGE.ABB_DCS.로 시작하는 실제 RUN TAG 전체를 입력해 주세요.", "error");
      elements.dataparcRuntimeSourceTag.focus();
      return;
    }
    if (tagNumber !== DATAPARC_RUNTIME_PILOT_TAG && dataParcTag === DATAPARC_RUNTIME_KNOWN_SOURCE) {
      elements.dataparcRuntimeSourceSettings.open = true;
      showToast("이 신호는 Silo #B 전용입니다. 선택한 설비의 RUN TAG를 입력해 주세요.", "error");
      elements.dataparcRuntimeSourceTag.focus();
      return;
    }
    if (tagNumber !== DATAPARC_RUNTIME_PILOT_TAG && !elements.dataparcRuntimeConfirmSignal.checked) {
      elements.dataparcRuntimeSourceSettings.open = true;
      showToast("해당 설비의 1=기동 · 0=정지 신호인지 확인해 주세요.", "error");
      elements.dataparcRuntimeConfirmSignal.focus();
      return;
    }
    elements.dataparcRuntimeDialog.close();
    state.dataparcConfirmedGapRecovery = null;
    state.dataparcRolePriorityRecovery = null;
    await syncDataParcBlowerRuntime(tagNumber, startAt, { dataParcTag, confirmRunSignal: true, confirmedGapRecovery, rolePriorityRecovery });
  }

  function openRecordDialog(mode, tagNumber, candidate = null) {
    if (stopMobileMutation()) return;
    const asset = findAsset(tagNumber);
    if (!asset || !elements.recordDialog) return;
    if (mode === "runtime" && (asset.tagNumber === "104ETH03AN602" &&
        String(asset.cycleStartRevision || "").startsWith("silo-prefix-basis-v1:") ||
        asset.tagNumber === "203HRJ01AN601" && String(asset.cycleStartRevision || "").startsWith("lime2a-first-run-v1:") ||
        asset.tagNumber === "103HRJ01AN602" && String(asset.cycleStartRevision || "").startsWith("lime1b-first-run-v1:") ||
        asset.tagNumber === "104HHL60AP611" && String(asset.cycleStartRevision || "").startsWith("fbhe1a-runtime-v1:"))) {
      showToast("검증된 누적시간은 RUN 최신화로 갱신합니다.", "error");
      return;
    }

    resetRecordDialogVisibility();

    elements.recordMode.value = mode;
    elements.recordTag.value = tagNumber;
    elements.candidateId.value = candidate?.id || "";
    elements.recordDate.value = formatDate(candidate?.detectedDate) !== "-"
      ? formatDate(candidate.detectedDate)
      : formatKstDateInput();
    elements.recordNote.value = "";
    elements.recordAssetLabel.textContent = `${asset.displayName} · ${asset.tagNumber}`;

    if (mode === "replacement") {
      elements.recordDialogEyebrow.textContent = "REPLACEMENT";
      elements.recordDialogTitle.textContent = "V-Belt 교체 등록";
      elements.recordDateLabel.textContent = "V-Belt 교체일";
      elements.issueType.value = "정기주기";
      elements.actionType.value = "V-Belt 교체";
      elements.actionTypeField.hidden = true;
      elements.replacementRunningField.hidden = false;
      elements.replacementRunning.checked = false;
      elements.replacementStartupAt.value = formatKstDateTimeInput();
    }

    if (mode === "startup") {
      elements.recordDialogEyebrow.textContent = "CYCLE START";
      elements.recordDialogTitle.textContent = "실제 기동 등록";
      elements.recordDateLabel.textContent = "실제 기동일시";
      elements.recordDate.type = "datetime-local";
      elements.recordDate.value = formatKstDateTimeInput();
      const replacementAt = new Date(asset.lastReplacementAt);
      const runtimeAnchorAt = new Date(asset.cycleRuntimeAnchorAt);
      const explicitBoundaryAt = latestExplicitRuntimeBoundary(asset);
      const minimumStartupAt = [replacementAt, runtimeAnchorAt, explicitBoundaryAt]
        .filter(value => !Number.isNaN(value.getTime()))
        .sort((left, right) => right.getTime() - left.getTime())[0];
      elements.recordDate.min = !minimumStartupAt
        ? ""
        : formatKstDateTimeInput(minimumStartupAt);
      elements.recordDate.max = formatKstDateTimeInput();
      elements.issueTypeField.hidden = true;
      elements.actionTypeField.hidden = true;
    }

    if (mode === "problem") {
      elements.recordDialogEyebrow.textContent = "PROBLEM";
      elements.recordDialogTitle.textContent = "문제 발생 등록";
      elements.recordDateLabel.textContent = "발생일";
      elements.issueType.value = "기타";
      elements.actionType.value = "확인";
    }

    if (mode === "runtime") {
      elements.recordDialogEyebrow.textContent = "RUNTIME CORRECTION";
      elements.recordDialogTitle.textContent = "누적시간 직접 보정";
      elements.recordDate.closest(".field").hidden = true;
      elements.issueTypeField.hidden = true;
      elements.actionTypeField.hidden = true;
      elements.runtimeHoursField.hidden = false;
      const unknownRuntime = asset.cycleRuntimeState === "unknown";
      elements.runtimeStateField.hidden = !unknownRuntime;
      elements.runtimeHours.value = unknownRuntime ? "" : roundHours(asset.cycleElapsedHours ?? asset.runtimeHours).toFixed(1);
      elements.runtimeState.value = unknownRuntime ? "" : asset.isRunning ? "running" : "stopped";
      if (unknownRuntime) {
        elements.runtimeCycleSummary.hidden = false;
        elements.runtimeCycleSummary.textContent = "삭제 후 운전시간을 확인할 근거가 부족합니다. 확인한 누적시간과 현재 운전상태를 함께 입력하세요.";
      }
    }

    if (mode === "runtime_state") {
      const targetRunning = candidate?.targetState === "running";
      const explicitBoundary = latestExplicitRuntimeBoundary(asset);
      const replacementAt = new Date(asset.lastReplacementAt);
      const startedAt = new Date(asset.cycleStartedAt);
      const minimumAt = explicitBoundary || (
        targetRunning
          ? new Date(asset.cycleRuntimeAnchorAt)
          : (String(asset.cycleStartState || "legacy") === "started" ? startedAt : null)
      );
      elements.recordDialogEyebrow.textContent = targetRunning ? "OPERATION START" : "OPERATION STOP";
      elements.recordDialogTitle.textContent = targetRunning ? "재기동 등록" : "정지 등록";
      elements.recordDateLabel.textContent = targetRunning ? "실제 재기동일시 (한국시간)" : "실제 정지일시 (한국시간)";
      elements.recordDate.type = "datetime-local";
      elements.recordDate.value = formatKstDateTimeInput();
      elements.recordDate.min = minimumAt && !Number.isNaN(minimumAt.getTime())
        ? formatKstDateTimeInput(minimumAt)
        : "";
      elements.recordDate.max = formatKstDateTimeInput();
      elements.issueTypeField.hidden = true;
      elements.actionTypeField.hidden = true;
      elements.runtimeStateField.hidden = true;
      elements.runtimeState.value = targetRunning ? "running" : "stopped";
      elements.runtimeCycleSummary.hidden = false;
      elements.runtimeCycleSummary.innerHTML = `
        <span>현재</span>
        <strong>${asset.isRunning ? "운전중" : "정지"} · 누적 ${escapeHtml(formatDaysHours(asset.cycleElapsedHours))}</strong>
        <small>${targetRunning
          ? "등록한 시각부터 정지 전 누적시간에 이어서 계산합니다."
          : "등록한 시각에 Cycle 경과·D-day·사용률·알림을 모두 고정합니다."}</small>
        <small>모든 입력·표시는 한국시간(KST) 기준입니다.</small>
        ${!targetRunning && String(asset.cycleStartState || "legacy") === "legacy" && !explicitBoundary
          ? `<small>최근 교체 전부터 정지였다면 실제 정지시각을 그대로 입력하세요. 현재 Cycle은 기동 대기·0시간으로 바로잡습니다.</small>`
          : minimumAt && !Number.isNaN(minimumAt.getTime())
            ? `<small>입력 가능: ${escapeHtml(formatKstDateTimeDisplay(minimumAt))} 이후</small>`
            : !Number.isNaN(replacementAt.getTime())
              ? `<small>최근 교체: ${escapeHtml(formatKstDateTimeDisplay(replacementAt))}</small>`
              : ""}
      `;
    }

    if (mode === "runtime_state_edit") {
      const editedEvent = candidate;
      const latestEvent = latestExplicitRuntimeEvent(asset);
      const expectedState = editedEvent?.eventType === "operation_stop" ? "stopped" : "running";
      const currentState = asset.isRunning ? "running" : "stopped";

      if (
        !editedEvent ||
        latestEvent?.id !== editedEvent.id ||
        !["operation_start", "operation_stop"].includes(editedEvent.eventType) ||
        editedEvent.sourceType !== "manual" ||
        String(asset.cycleStartState || "legacy") === "pending" ||
        expectedState !== currentState
      ) {
        showToast("현재 Cycle의 최신 수동 정지·재기동 이력만 수정할 수 있습니다.", "error");
        return;
      }

      const resetAvailable = canResetRuntimeEventToPending(asset, editedEvent);
      const resetShortcutAvailable = resetAvailable && previousExplicitRuntimeEvents(asset, editedEvent).length === 0;
      const dateInferenceAvailable = canInferRuntimeEventPendingByDate(asset, editedEvent);
      const minimumAt = runtimeEditMinimumAt(asset, editedEvent);
      const originalValue = formatKstDateTimeInput(new Date(editedEvent.eventDate));
      elements.recordEventId.value = editedEvent.id;
      elements.recordExpectedEventUpdatedAt.value = editedEvent.updatedAt || "";
      elements.recordDialogEyebrow.textContent = "OPERATION HISTORY EDIT";
      elements.recordDialogTitle.textContent = editedEvent.eventType === "operation_stop"
        ? "정지일시 수정"
        : "재기동일시 수정";
      elements.recordDateLabel.textContent = editedEvent.eventType === "operation_stop"
        ? "실제 정지일시 (한국시간)"
        : "실제 재기동일시 (한국시간)";
      elements.recordDate.type = "datetime-local";
      elements.recordDate.value = originalValue;
      elements.recordDate.min = dateInferenceAvailable
        ? ""
        : (minimumAt && !Number.isNaN(minimumAt.getTime()) ? formatKstDateTimeInput(minimumAt) : "");
      elements.recordDate.max = formatKstDateTimeInput();
      elements.issueTypeField.hidden = true;
      elements.actionTypeField.hidden = true;
      elements.runtimeStateField.hidden = true;
      elements.runtimeEditPendingField.hidden = !resetShortcutAvailable;
      elements.recordNoteLabel.textContent = "비고 / 수정 사유";
      elements.recordNote.value = editedEvent.note || "";
      elements.recordSaveButton.textContent = "수정 저장";
      state.runtimeEditOriginalDate = originalValue;
      updateRuntimeEditPreview();
    }

    if (mode === "candidate") {
      const replacement = candidate?.detectedType === "replacement";
      elements.recordDialogEyebrow.textContent = "AUTO DETECTION REVIEW";
      elements.recordDialogTitle.textContent = replacement ? "V-Belt 교체 감지 확인" : "문제 감지 확인";
      elements.recordDateLabel.textContent = replacement ? "V-Belt 교체일" : "발생일";
      elements.issueType.value = candidate?.issueType || (replacement ? "정기주기" : "기타");
      elements.actionType.value = candidate?.actionType || (replacement ? "V-Belt 교체" : "확인");
      elements.replacementRunningField.hidden = !replacement;
      elements.replacementRunning.checked = false;
      elements.replacementStartupAt.value = formatKstDateTimeInput();
      elements.candidateSourcePreview.hidden = false;
      elements.candidateSourcePreview.innerHTML = `
        <strong>업무일지 원문</strong><br>
        ${escapeHtml(candidate?.sourceText || "")}
      `;
    }

    elements.recordDialog.showModal();
  }

  function openSettingsDialog() {
    if (stopMobileMutation()) return;
    if (!hasAuthenticatedWriteAccess()) return;

    const type = getTypeDefinition();
    const setting = getActiveSetting();

    elements.settingsDialogTitle.textContent = `${type?.label || "Blower"} 교체주기 설정`;
    elements.cycleDays.value = setting?.cycleDays ?? "";
    elements.warningDays.value = setting?.warningDays ?? "";
    elements.criticalDays.value = setting?.criticalDays ?? "";
    elements.settingsDialog.showModal();
  }

  function assetTypeLabel(typeKey) {
    return state.data?.types?.find(type => type.key === typeKey)?.label || typeKey || "Blower";
  }

  function assetUnitLabel(unitNo) {
    if (unitNo === "1") return "#1호기";
    if (unitNo === "2") return "#2호기";
    if (unitNo === "shared") return "1·2호기 공용";
    return unitNo || "호기 미설정";
  }

  function suggestAssetDisplayName() {
    if (elements.assetManagerMode.value !== "create" || !state.assetManagerAutoName) return;
    const typeLabel = assetTypeLabel(elements.assetBlowerType.value);
    const unitLabel = elements.assetUnitNo.value === "shared"
      ? ""
      : `${assetUnitLabel(elements.assetUnitNo.value)} `;
    const groupLabel = elements.assetGroup.value === "manure" ? "축분 " : "";
    const position = elements.assetPositionLabel.value.trim();
    elements.assetDisplayName.value = `${unitLabel}${groupLabel}${typeLabel}${position ? ` ${position}` : ""}`.trim();
  }

  function syncAssetGroupOptions() {
    const manureOption = elements.assetGroup.querySelector('option[value="manure"]');
    const organic = elements.assetBlowerType.value === "organic_fuel";
    if (manureOption) manureOption.disabled = !organic;
    if (!organic && elements.assetGroup.value === "manure") elements.assetGroup.value = "";

    if (elements.assetManagerMode.value === "create" && elements.assetBlowerType.value === "flyash_silo") {
      elements.assetUnitNo.value = "shared";
    }

    syncAssetManagerVisibility();
    suggestAssetDisplayName();
  }

  function syncAssetManagerVisibility() {
    const createMode = elements.assetManagerMode.value === "create";
    const organicCreate = createMode && elements.assetBlowerType.value === "organic_fuel";

    elements.assetManagerDialog.dataset.mode = createMode ? "create" : "update";
    elements.assetManagerDialog.querySelectorAll(".asset-manager-create-only").forEach(field => {
      field.hidden = !createMode;
    });
    elements.assetGroupField.hidden = !organicCreate;

    if (createMode && !organicCreate) elements.assetGroup.value = "";

    elements.assetManagerDialogTitle.textContent = createMode ? "새 Blower 추가" : "Blower 정보 수정";
    elements.assetManagerDialogIntro.textContent = createMode
      ? "새 설비의 식별정보를 한 번 등록합니다. 등록 후 TAG와 위치는 잠깁니다."
      : "설비명·표시 순서·사용 상태만 간단히 관리합니다.";
    elements.assetManagerSaveButton.textContent = createMode ? "추가" : "저장";
    elements.assetManagerHelp.innerHTML = createMode
      ? "TAG·종류·호기·위치는 기존 이력 연결을 위해 추가 후 변경할 수 없습니다."
      : "TAG·종류·호기·그룹·위치는 그대로 보호됩니다. 사용 중지해도 기존 교체이력과 운전기록은 보존됩니다.";
  }

  function nextAssetSortOrder(blowerType) {
    const orders = (state.data?.assetCatalog || [])
      .filter(asset => asset.blowerType === blowerType)
      .map(asset => Number(asset.sortOrder || 0))
      .filter(Number.isFinite);
    return orders.length > 0 ? Math.min(9999, Math.max(...orders) + 1) : 1;
  }

  function populateAssetManagerTargets(selectedTag = "__new__") {
    const catalog = [...(state.data?.assetCatalog || [])].sort((left, right) => (
      Number(left.sortOrder || 0) - Number(right.sortOrder || 0) || String(left.tagNumber).localeCompare(String(right.tagNumber))
    ));
    const typeKeys = [state.activeType, ...(state.data?.types || []).map(type => type.key)]
      .filter(key => key !== "all")
      .filter((key, index, all) => all.indexOf(key) === index);
    elements.assetManagerTarget.innerHTML = [
      '<option value="__new__">＋ 새 Blower 추가</option>',
      ...typeKeys.map(key => {
        const assets = catalog.filter(asset => asset.blowerType === key);
        if (!assets.length) return "";
        return `<optgroup label="${escapeHtml(assetTypeLabel(key))}">${assets.map(asset => (
          `<option value="${escapeHtml(asset.tagNumber)}">${escapeHtml(assetUnitLabel(asset.unitNo))} · ${escapeHtml(asset.positionLabel)} · ${escapeHtml(asset.tagNumber)}${asset.enabled ? "" : " · 사용 중지"}</option>`
        )).join("")}</optgroup>`;
      })
    ].join("");
    elements.assetManagerTarget.value = catalog.some(asset => asset.tagNumber === selectedTag) ? selectedTag : "__new__";
  }

  function fillAssetManagerForm(tagNumber = "__new__") {
    const asset = (state.data?.assetCatalog || []).find(item => item.tagNumber === tagNumber) || null;
    elements.assetChangeNote.value = "";

    if (!asset) {
      state.assetManagerAutoName = true;
      elements.assetManagerMode.value = "create";
      elements.assetOriginalTag.value = "";
      elements.assetExpectedUpdatedAt.value = "";
      elements.assetBlowerType.disabled = false;
      elements.assetUnitNo.disabled = false;
      elements.assetGroup.disabled = false;
      const managerType = state.activeType === "all" ? (state.data?.types?.[0]?.key || "fbhe") : state.activeType;
      elements.assetBlowerType.value = managerType;
      elements.assetUnitNo.value = managerType === "flyash_silo" ? "shared" : "1";
      elements.assetGroup.value = "";
      elements.assetPositionLabel.value = "";
      elements.assetPositionLabel.readOnly = false;
      elements.assetPositionLabel.classList.remove("is-readonly");
      elements.assetDisplayName.value = "";
      elements.assetTagNumber.value = "";
      elements.assetTagNumber.readOnly = false;
      elements.assetTagNumber.classList.remove("is-readonly");
      elements.assetSortOrder.value = String(nextAssetSortOrder(elements.assetBlowerType.value));
      elements.assetEnabled.checked = true;
      elements.assetTagHelp.textContent = "TAG는 추가 후 교체이력 연결 보호를 위해 변경할 수 없습니다.";
      elements.assetManagerUpdated.textContent = "새 Blower는 가짜 교체일이나 운전시간 없이 추가됩니다.";
      syncAssetGroupOptions();
      return;
    }

    state.assetManagerAutoName = false;
    elements.assetManagerMode.value = "update";
    elements.assetOriginalTag.value = asset.tagNumber;
    elements.assetExpectedUpdatedAt.value = asset.updatedAt;
    elements.assetBlowerType.value = asset.blowerType;
    elements.assetUnitNo.value = asset.unitNo;
    elements.assetGroup.value = asset.assetGroup || "";
    elements.assetBlowerType.disabled = true;
    elements.assetUnitNo.disabled = true;
    elements.assetGroup.disabled = true;
    elements.assetPositionLabel.value = asset.positionLabel;
    elements.assetPositionLabel.readOnly = true;
    elements.assetPositionLabel.classList.add("is-readonly");
    elements.assetDisplayName.value = asset.displayName;
    elements.assetTagNumber.value = asset.tagNumber;
    elements.assetTagNumber.readOnly = true;
    elements.assetTagNumber.classList.add("is-readonly");
    elements.assetSortOrder.value = String(asset.sortOrder || 0);
    elements.assetEnabled.checked = Boolean(asset.enabled);
    elements.assetTagHelp.textContent = "기존 TAG·종류·호기·그룹·위치는 이력 보호를 위해 변경할 수 없습니다.";
    elements.assetManagerUpdated.textContent = asset.updatedAt
      ? `최근 변경 ${formatDate(asset.updatedAt)}${asset.lastModifiedByName ? ` · ${asset.lastModifiedByName}` : ""}`
      : "기존 설비정보 수정";
    syncAssetGroupOptions();
  }

  function openAssetManagerDialog() {
    if (stopMobileMutation()) return;
    if (!state.data?.user?.isSuperAdmin || !elements.assetManagerDialog) return;

    elements.assetBlowerType.innerHTML = (state.data.types || [])
      .map(type => `<option value="${escapeHtml(type.key)}">${escapeHtml(type.label)}</option>`)
      .join("");
    const managerType = state.activeType === "all" ? (state.data?.types?.[0]?.key || "fbhe") : state.activeType;
    const activeCatalog = (state.data?.assetCatalog || [])
      .filter(asset => asset.blowerType === managerType)
      .sort((left, right) => {
        if (Boolean(left.enabled) !== Boolean(right.enabled)) return left.enabled ? -1 : 1;
        const sortDifference = Number(left.sortOrder || 0) - Number(right.sortOrder || 0);
        return sortDifference || String(left.tagNumber).localeCompare(String(right.tagNumber));
      });
    const initialTag = activeCatalog[0]?.tagNumber || "__new__";
    populateAssetManagerTargets(initialTag);
    fillAssetManagerForm(initialTag);
    elements.assetManagerDialog.showModal();
  }

  function assetIdentityChanged(current, body) {
    if (!current) return false;
    return current.enabled && !body.enabled;
  }

  async function saveManagedAsset(event) {
    event.preventDefault();
    if (stopMobileMutation(event)) return;
    if (state.busy || !state.data?.user?.isSuperAdmin) return;

    const mode = elements.assetManagerMode.value;
    const current = (state.data?.assetCatalog || [])
      .find(asset => asset.tagNumber === elements.assetOriginalTag.value) || null;
    const body = {
      action: "asset_save",
      mode,
      originalTag: elements.assetOriginalTag.value,
      expectedUpdatedAt: elements.assetExpectedUpdatedAt.value,
      tagNumber: mode === "update" ? current?.tagNumber || "" : elements.assetTagNumber.value.trim().toUpperCase(),
      blowerType: mode === "update" ? current?.blowerType || "" : elements.assetBlowerType.value,
      unitNo: mode === "update" ? current?.unitNo || "" : elements.assetUnitNo.value,
      assetGroup: mode === "update" ? current?.assetGroup || "" : elements.assetGroup.value,
      positionLabel: mode === "update" ? current?.positionLabel || "" : elements.assetPositionLabel.value.trim(),
      displayName: elements.assetDisplayName.value.trim(),
      sortOrder: Number(elements.assetSortOrder.value),
      enabled: elements.assetEnabled.checked,
      changeNote: elements.assetChangeNote.value.trim()
    };

    if (assetIdentityChanged(current, body)) {
      const confirmed = window.confirm("이 Blower를 사용 중지하면 현황과 알림에서 제외됩니다. 기존 이력은 보존됩니다. 저장할까요?");
      if (!confirmed) return;
    }

    setBusy(true);
    elements.assetManagerSaveButton.disabled = true;

    try {
      const result = await apiRequest({ method: "POST", body });
      state.activeType = body.blowerType;
      elements.assetManagerDialog.close();
      showToast(result.message || "Blower 정보를 저장했습니다.");
      await loadData({ silent: true });
    } catch (error) {
      showToast(error.message || "Blower 정보를 저장하지 못했습니다.", "error");
      if (error?.code === "ASSET_EDIT_CONFLICT") {
        await loadData({ silent: true });
        populateAssetManagerTargets(body.originalTag);
        fillAssetManagerForm(body.originalTag);
      }
    } finally {
      elements.assetManagerSaveButton.disabled = false;
      setBusy(false);
    }
  }

  async function saveRecord(event) {
    event.preventDefault();
    if (stopMobileMutation(event)) return;
    if (state.busy) return;

    const mode = elements.recordMode.value;
    const tagNumber = elements.recordTag.value;
    setBusy(true);
    elements.recordSaveButton.disabled = true;

    try {
      let body;

      if (mode === "replacement") {
        body = {
          action: "replacement",
          tagNumber,
          eventDate: elements.recordDate.value,
          issueType: elements.issueType.value,
          actionType: "V-Belt 교체",
          startImmediately: elements.replacementRunning.checked,
          startupAt: elements.replacementRunning.checked ? kstDateTimeInputToIso(elements.replacementStartupAt.value) : "",
          note: elements.recordNote.value
        };
      } else if (mode === "startup") {
        const asset = findAsset(tagNumber);
        body = {
          action: "startup",
          tagNumber,
          eventDate: kstDateTimeInputToIso(elements.recordDate.value),
          expectedLastReplacementAt: asset?.lastReplacementAt || "",
          note: elements.recordNote.value
        };
      } else if (mode === "problem") {
        body = {
          action: "problem",
          tagNumber,
          eventDate: elements.recordDate.value,
          issueType: elements.issueType.value,
          actionType: elements.actionType.value,
          note: elements.recordNote.value
        };
      } else if (mode === "runtime") {
        if (findAsset(tagNumber)?.cycleRuntimeState === "unknown" &&
            (!elements.runtimeHours.value.trim() || !["running", "stopped"].includes(elements.runtimeState.value))) {
          throw new Error("확인한 누적시간과 현재 운전상태를 함께 입력해 주세요.");
        }
        body = {
          action: "runtime",
          tagNumber,
          runtimeHours: Number(elements.runtimeHours.value),
          isRunning: elements.runtimeState.value === "running",
          expectedCycleRuntimeRevision: findAsset(tagNumber)?.cycleRuntimeRevision || "",
          note: elements.recordNote.value
        };
      } else if (mode === "runtime_state") {
        const asset = findAsset(tagNumber);
        const targetRunning = elements.runtimeState.value === "running";
        const eventDate = kstDateTimeInputToIso(elements.recordDate.value);
        const eventAt = new Date(eventDate);
        const replacementAt = new Date(asset?.lastReplacementAt);
        const beforeReplacement = !targetRunning &&
          !Number.isNaN(eventAt.getTime()) &&
          !Number.isNaN(replacementAt.getTime()) &&
          eventAt < replacementAt;
        let initialCycleCorrection = false;

        if (beforeReplacement) {
          initialCycleCorrection = window.confirm(
            "입력한 정지시각은 최근 V-Belt 교체 전입니다.\n\n교체 당시 이미 정지 중이었던 것으로 반영하면 현재 V-Belt Cycle은 기동 대기·누적 0시간이 됩니다. 계속할까요?"
          );
          if (!initialCycleCorrection) return;
        }

        body = {
          action: "runtime_state",
          tagNumber,
          eventDate,
          isRunning: targetRunning,
          initialCycleCorrection,
          expectedCycleRuntimeRevision: asset?.cycleRuntimeRevision || "",
          note: elements.recordNote.value
        };
      } else if (mode === "runtime_state_edit") {
        const asset = findAsset(tagNumber);
        const editedEvent = findEvent(elements.recordEventId.value);
        const correctionAt = new Date(kstDateTimeInputToIso(elements.recordDate.value));
        const replacementAt = new Date(asset?.lastReplacementAt);
        const resetToStartupPending = elements.runtimeEditResetToPending.value === "true";
        const requiresZeroHourConfirmation = (
          resetToStartupPending ||
          (
            canInferRuntimeEventPendingByDate(asset, editedEvent) &&
            !Number.isNaN(correctionAt.getTime()) &&
            !Number.isNaN(replacementAt.getTime()) &&
            correctionAt <= replacementAt
          )
        );

        if (!asset || !editedEvent) {
          throw new Error("수정할 운전상태 이력을 찾을 수 없습니다.");
        }

        if (requiresZeroHourConfirmation) {
          const confirmed = window.confirm(
            "이 Blower는 최근 V-Belt 교체 당시부터 정지 상태였던 것으로 바로잡습니다.\n\n현재 Cycle은 기동 대기·누적 0시간이 되고, 다음 기동 등록 전까지 D-day·사용률·알림을 계산하지 않습니다. 계속할까요?"
          );
          if (!confirmed) return;
        }

        body = {
          action: "runtime_event_edit",
          tagNumber,
          eventId: editedEvent.id,
          eventDate: kstDateTimeInputToIso(elements.recordDate.value),
          resetToStartupPending,
          confirmRuntimeBoundaryOverride: resetToStartupPending,
          expectedEventUpdatedAt: elements.recordExpectedEventUpdatedAt.value,
          expectedCycleRuntimeRevision: asset.cycleRuntimeRevision || "",
          expectedLastReplacementAt: asset.lastReplacementAt || "",
          changeNote: elements.recordNote.value || "운전상태 이력 시각 수정",
          note: elements.recordNote.value
        };
      } else if (mode === "candidate") {
        body = {
          action: "candidate_review",
          id: elements.candidateId.value,
          decision: "confirm",
          eventDate: elements.recordDate.value,
          issueType: elements.issueType.value,
          actionType: elements.actionType.value,
          startImmediately: elements.replacementRunning.checked,
          startupAt: elements.replacementRunning.checked ? kstDateTimeInputToIso(elements.replacementStartupAt.value) : "",
          note: elements.recordNote.value
        };
      } else {
        throw new Error("등록 종류를 확인할 수 없습니다.");
      }

      const result = await apiRequest({ method: "POST", body });
      elements.recordDialog.close();
      showToast(result.message || "저장했습니다.");
      await loadData({ silent: true });
      if (mode === "runtime_state_edit") openAssetHistory(tagNumber);
    } catch (error) {
      console.error("Blower 이력 저장 실패:", error);
      showToast(error.message || "저장하지 못했습니다.", "error");
    } finally {
      elements.recordSaveButton.disabled = false;
      setBusy(false);
    }
  }

  async function saveSettings(event, clear = false) {
    event?.preventDefault?.();
    if (stopMobileMutation(event)) return;
    if (state.busy) return;

    const cycleDays = clear ? null : (elements.cycleDays.value === "" ? null : Number(elements.cycleDays.value));
    const warningDays = clear ? null : (elements.warningDays.value === "" ? null : Number(elements.warningDays.value));
    const criticalDays = clear ? null : (elements.criticalDays.value === "" ? null : Number(elements.criticalDays.value));

    setBusy(true);

    try {
      const result = await apiRequest({
        method: "POST",
        body: {
          action: "settings",
          blowerType: state.activeType,
          cycleDays,
          warningDays,
          criticalDays
        }
      });

      elements.settingsDialog.close();
      showToast(result.message || "교체주기를 저장했습니다.");
      await loadData({ silent: true });
    } catch (error) {
      showToast(error.message || "교체주기를 저장하지 못했습니다.", "error");
    } finally {
      setBusy(false);
    }
  }

  async function downloadRecoveryV12Audits() {
    const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "");
    const files = [
      ["confirmed", `blower-vbelt-v13-confirmed-${stamp}.json`],
      ["review", `blower-vbelt-v13-review-${stamp}.json`],
      ["unmatched", `blower-vbelt-v13-unmatched-${stamp}.json`]
    ];

    for (const [category, filename] of files) {
      const payload = await apiRequest({
        method: "POST",
        body: { action: "historical_recovery_v12_export", category }
      });
      downloadAuditJson(payload, filename);
      await waitForMilliseconds(180);
    }
  }

  async function requestRecoveryV12Step() {
    const waits = [1000, 2000, 4000, 8000];
    for (let attempt = 0; attempt <= waits.length; attempt += 1) {
      try {
        return await apiRequest({
          method: "POST",
          body: { action: "historical_recovery_v12_step" },
          timeoutMs: 20000
        });
      } catch (error) {
        const retryable = error?.retryable === true || [0, 429, 502, 503, 504].includes(Number(error?.status));
        if (!retryable || attempt >= waits.length) throw error;
        const waitMs = Math.min(15000, Math.max(300, Number(error?.retryAfterMs) || waits[attempt]));
        showToast(`V13 원문 조회 재시도 ${attempt + 1}/${waits.length}`);
        await waitForMilliseconds(waitMs);
      }
    }
    throw new Error("V13 재시도 횟수를 초과했습니다.");
  }

  async function runHistoricalBackfill() {
    if (stopMobileMutation()) return;
    if (
      state.busy
      || state.backfillRunning
      || !hasAuthenticatedWriteAccess()
      || !state.data?.user?.isSuperAdmin
    ) return;

    const recovery = state.data?.recoveryV12 || null;
    if (recovery?.status === "complete") {
      renderBackfillStatus(state.data?.backfill);
      showToast("V13 업무일지 문맥 복구가 이미 완료되어 있습니다.");
      return;
    }
    if (recovery?.status === "blocked") {
      showToast(recovery.message || "V13 문맥 검증이 안전 차단되었습니다. 감사자료를 확인해 주세요.", "error");
      try { await downloadRecoveryV12Audits(); } catch (auditError) { console.error(auditError); }
      return;
    }

    state.backfillRunning = true;
    elements.historicalBackfillButton.disabled = true;
    elements.historicalBackfillButton.textContent = "V13 검증·복구 중...";
    elements.overviewBackfillButton.disabled = true;
    elements.overviewBackfillButton.textContent = "V13 검증·복구 중...";
    elements.scanButton.disabled = true;
    elements.refreshButton.disabled = true;
    elements.auditHistoryButton.disabled = true;
    renderBackfillStatus(state.data?.backfill);
    let lastResult = null;

    try {
      let productiveSteps = 0;
      const recoveryStartedAt = Date.now();
      while (productiveSteps < 2000 && Date.now() - recoveryStartedAt < 30 * 60 * 1000) {
        lastResult = await requestRecoveryV12Step();
        const recovery = lastResult?.recovery;
        if (recovery) {
          const staged = Number(recovery.stagedEvents || 0).toLocaleString("ko-KR");
          const scanned = Number(recovery.scannedRows || 0).toLocaleString("ko-KR");
          const sourceLabel = recovery.sourceTable === "legacy_logs" ? "과거 업무일지" : "신규 업무일지";
          const cursor = Number(recovery.cursorRowId || 0).toLocaleString("ko-KR");
          elements.historicalBackfillNotice.hidden = false;
          elements.historicalBackfillNotice.dataset.state = recovery.status === "complete" ? "complete" : "running";
          elements.historicalBackfillNotice.textContent = `V13 ${recovery.status} · 확정 ${staged}건 · 원문 ${scanned}건 확인 · ${sourceLabel} #${cursor}`;
        }
        if (lastResult?.busy) {
          await waitForMilliseconds(700);
          continue;
        }
        productiveSteps += 1;
        if (lastResult.done) break;
        await waitForMilliseconds(30);
      }
      if (!lastResult?.done && productiveSteps >= 2000) {
        throw new Error("V13 자동 진행 한도에 도달했습니다. 현재 진행상태는 저장되어 있으며 다시 누르면 이어서 진행합니다.");
      }

      await loadData({ silent: true });

      if (lastResult?.done && lastResult?.applied) {
        showToast(`V13 업무일지 교체 이력 ${Number(lastResult?.recovery?.stagedEvents || 0).toLocaleString("ko-KR")}건 복구를 완료했습니다.`);
        try {
          await downloadRecoveryV12Audits();
        } catch (auditError) {
          console.error("V13 감사자료 내려받기 실패:", auditError);
          showToast("복구는 완료됐지만 감사자료 자동 내려받기에 실패했습니다.", "error");
        }
      } else if (lastResult?.busy) {
        showToast(lastResult.message || "다른 V13 복구 작업이 진행 중입니다.");
      } else {
        showToast(lastResult?.message || "V13 문맥 검증 진행상태를 저장했습니다.");
      }
    } catch (error) {
      console.error("Blower V13 문맥 복구 실패:", error);
      if (error?.payload?.blocked || error?.payload?.recovery?.status === "blocked") {
        try { await downloadRecoveryV12Audits(); } catch (auditError) { console.error(auditError); }
        showToast(error.message || "V13 문맥 검증이 안전 차단되었습니다. 기존 저장값은 유지됩니다.", "error");
      } else {
        showToast(error.message || "V13 업무일지 문맥 복구에 실패했습니다.", "error");
      }
      await loadData({ silent: true });
    } finally {
      state.backfillRunning = false;
      elements.historicalBackfillButton.disabled = state.busy;
      elements.historicalBackfillButton.textContent = "업무일지 이력 복구 V13";
      elements.overviewBackfillButton.disabled = state.busy;
      elements.overviewBackfillButton.textContent = "업무일지 이력 복구 V13";
      elements.scanButton.disabled = state.busy || shouldHideAutomaticData();
      elements.refreshButton.disabled = state.busy || state.unifiedRefreshBusy;
      elements.auditHistoryButton.disabled = state.busy || state.auditRunning;
      renderBackfillStatus();
    }
  }

  async function downloadHistoricalAudit() {
    if (stopMobileMutation()) return;
    if (
      state.busy
      || state.backfillRunning
      || state.auditRunning
      || !hasAuthenticatedWriteAccess()
      || !state.data?.user?.isSuperAdmin
    ) return;

    const startedAt = new Date().toISOString();
    const records = [];
    const apiDiagnostics = [];
    const batches = [];
    const retryEvents = [];
    const recordKeys = new Set();
    const visitedCursors = new Set();
    const auditTuning = {
      analysisLimit: null,
      scanLimit: null
    };
    let aggregateSummary = {};
    let cursor = null;
    let completed = false;
    let scannedRows = 0;

    state.auditRunning = true;
    setBusy(true);
    elements.auditHistoryButton.classList.add("is-running");
    elements.auditHistoryButton.textContent = "진단 중 · 0건";

    try {
      for (let batchIndex = 1; batchIndex <= 5000; batchIndex += 1) {
        const requestedCursor = cursor;
        const result = await requestHistoricalAuditStep(cursor, retry => {
          retryEvents.push({
            ...retry,
            cursor: requestedCursor
          });
          const waitSeconds = Math.max(1, Math.ceil(retry.waitMs / 1000));
          elements.auditHistoryButton.textContent =
            `서버 혼잡 · ${waitSeconds}초 후 재시도 (${retry.attempt}/${retry.maxAttempts})`;
        }, auditTuning);
        const batchRecords = Array.isArray(result.records) ? result.records : [];
        const batchSummary = isPlainObject(result.summary) ? result.summary : {};
        const batchScannedRows = Math.max(0, Number(result.scannedRows) || 0);
        let receivedRecords = 0;

        for (const record of batchRecords) {
          const recordKey = String(record?.key || JSON.stringify(record));
          if (recordKeys.has(recordKey)) continue;
          recordKeys.add(recordKey);
          records.push(record);
          receivedRecords += 1;
        }
        scannedRows += batchScannedRows;
        aggregateSummary = mergeAuditSummary(aggregateSummary, batchSummary);

        if (Array.isArray(result.diagnostics)) {
          apiDiagnostics.push(...result.diagnostics);
        } else if (result.diagnostics !== undefined && result.diagnostics !== null) {
          apiDiagnostics.push(result.diagnostics);
        }

        batches.push({
          batch: batchIndex,
          cursor: requestedCursor,
          scannedRows: batchScannedRows,
          analyzedRows: Math.max(0, Number(result.analyzedRows) || 0),
          receivedRecords,
          done: result.done === true,
          summary: batchSummary
        });
        elements.auditHistoryButton.textContent = `진단 중 · ${scannedRows.toLocaleString("ko-KR")}건`;

        if (result.done === true) {
          completed = true;
          break;
        }

        const nextCursor = result.nextCursor;
        const cursorKey = JSON.stringify(nextCursor ?? null);

        if (nextCursor === undefined || nextCursor === null || visitedCursors.has(cursorKey)) {
          throw new Error("누락 진단의 다음 조회 위치를 확인할 수 없습니다.");
        }

        visitedCursors.add(cursorKey);
        cursor = nextCursor;
        await waitForMilliseconds(250);
      }

      if (!completed) {
        throw new Error("누락 진단 조회 범위를 초과했습니다. 잠시 후 다시 시도해 주세요.");
      }

      const generatedAt = new Date().toISOString();
      const filename = `blower-vbelt-audit-${formatKstDownloadTimestamp()}.json`;
      const payload = {
        version: "v11-r2",
        generatedAt,
        summary: aggregateSummary,
        records,
        diagnostics: {
          readOnly: true,
          startedAt,
          completedAt: generatedAt,
          batchCount: batches.length,
          scannedRowCount: scannedRows,
          recordCount: records.length,
          finalTuning: auditTuning,
          retries: retryEvents,
          batches,
          api: apiDiagnostics
        }
      };

      downloadAuditJson(payload, filename);
      showToast(`누락 진단 ${records.length.toLocaleString("ko-KR")}건을 내려받았습니다.`);
    } catch (error) {
      console.error("Blower 누락 이력 진단 실패:", error);
      const failedAt = new Date().toISOString();
      const filename = `blower-vbelt-audit-partial-${formatKstDownloadTimestamp()}.json`;
      const payload = {
        version: "v11-r2",
        partial: true,
        generatedAt: failedAt,
        summary: aggregateSummary,
        records,
        diagnostics: {
          readOnly: true,
          startedAt,
          failedAt,
          failedCursor: cursor,
          batchCount: batches.length,
          scannedRowCount: scannedRows,
          recordCount: records.length,
          finalTuning: auditTuning,
          retries: retryEvents,
          batches,
          api: apiDiagnostics,
          error: {
            message: String(error?.message || "누락 진단 파일을 만들지 못했습니다."),
            status: Number(error?.status) || 0,
            code: String(error?.code || ""),
            cfRay: String(error?.cfRay || ""),
            diagnostics: isPlainObject(error?.payload?.diagnostics)
              ? error.payload.diagnostics
              : null
          }
        }
      };

      downloadAuditJson(payload, filename);
      showToast(
        `${error?.message || "누락 진단에 실패했습니다."} 부분 진단 파일을 내려받았습니다.`, "error"
      );
    } finally {
      state.auditRunning = false;
      elements.auditHistoryButton.classList.remove("is-running");
      elements.auditHistoryButton.textContent = "누락 진단";
      setBusy(false);
    }
  }

  async function scanShiftLogs() {
    if (stopMobileMutation()) return;
    if (state.busy || state.unifiedRefreshBusy) return;
    elements.scanButton.textContent = "교체 반영 및 조회 중...";
    try {
      // One controller owns approval analysis, the new Cycle snapshot and RUN requests.
      await refreshAllBlowers();
    } finally {
      elements.scanButton.textContent = "업무일지 분석";
    }
  }

  async function excludeCandidate(id) {
    if (stopMobileMutation()) return;
    if (state.busy) return;
    setBusy(true);

    try {
      const result = await apiRequest({
        method: "POST",
        body: {
          action: "candidate_review",
          id,
          decision: "exclude"
        }
      });

      showToast(result.message || "후보에서 제외했습니다.");
      await loadData({ silent: true });
    } catch (error) {
      showToast(error.message || "후보 제외에 실패했습니다.", "error");
    } finally {
      setBusy(false);
    }
  }

  /* BLOWER_UNIFIED_REFRESH_V1 */
  function renderUnifiedRefreshProgress(text, results = state.unifiedRefreshResults || []) {
    if (!elements.unifiedRefreshStatus) return;
    elements.unifiedRefreshStatus.hidden = results.length === 0;
    elements.unifiedRefreshText.textContent = state.unifiedRefreshBusy
      ? `${unifiedRefreshPhaseLabel(state.unifiedRefreshPhase)} · 저장된 이력을 볼 수 있습니다.` : text;
    elements.unifiedRefreshDetails.hidden = results.length === 0;
    /* BLOWER_RESULT_REASON_SPLIT_V1: intentional guards are not runtime failures. */
    const complete = results.filter(x => x.status === "complete").length;
    const failed = results.filter(x => x.status === "failed").length;
    const skipped = results.filter(x => x.status === "skipped").length;
    const waiting = results.filter(x => x.status === "waiting").length;
    const previews = results.filter(x => x.status === 'complete' && x.previewOnly === true).length;
    const certificates = results.filter(x => x.status === 'complete' && x.recoveryMode === 'completion_window_zero').length;
    const combinedCertificates = results.filter(x => x.status === 'complete' && x.recoveryMode === 'completion_window_zero' && x.completionFollowupInitialRequestId).length;
    const recovered = results.filter(x => x.status === 'complete' && x.recoveryApplied === true &&
      ['role_priority', 'confirmed_gap', 'seal_first_run', 'seal_registered_range', 'completion_window_zero', 'append_boundary_full'].includes(x.recoveryMode)).length;
    const partialContinued = window.BlowerRuntimeAssessment && Array.isArray(state.data?.assets)
      ? state.data.assets.filter(asset => asset.enabled !== false && asset.enabled !== 0 &&
          allOverviewRuntimeAssessment(asset)?.requiresReview === true).length
      : results.filter(x => x.status === 'complete' && x.partialRange === true).length;
    const unchanged = results.filter(x => x.status === "complete" && (typeof inlineRefreshKeptResult === "function" ? inlineRefreshKeptResult(x) : x.unchanged === true) && x.previewOnly !== true && x.recoveryMode !== 'completion_window_zero').length;
    elements.unifiedRefreshSummary.textContent = `통합조회 결과 · 반영 ${complete - unchanged - previews - certificates + combinedCertificates}대${recovered ? ` · 보완 반영 ${recovered}대` : ""}${certificates ? ` · 근거 검증 ${certificates}대${combinedCertificates ? `(${combinedCertificates}대 기본 RUN 반영 후 검증)` : "(누적값·반영 시각 유지)"}` : ""}${previews ? ` · RUN 확인(누적 미반영) ${previews}대` : ""}${unchanged ? ` · 유지 ${unchanged}대` : ""}${partialContinued ? ` · 기준·구간 확인 ${partialContinued}대` : ""}${waiting ? ` · 확인 대기 ${waiting}대` : ""}${skipped || partialContinued ? ` · 조회 보류 ${skipped}대` : ""}${failed ? ` · 실패 ${failed}대` : ""}`;
    // Presentation only: keep the original result array, requests, and receipts intact.
    // Surface true failures above protected skipped assets, with stable order inside groups.
    const priority = { failed: 0, waiting: 1, skipped: 2, complete: 3 };
    const displayResults = [...results].sort((a, b) => (priority[a.status] ?? 4) - (priority[b.status] ?? 4));
    elements.unifiedRefreshList.innerHTML = displayResults.map(item => {
      const failure = window.BlowerResolutionGuide?.queryFailure?.(item);
      const stage = { create: "요청 접수", query: "자료 조회", apply: "저장 전 검증" }[item.failureStage];
      const period = item.startAt && item.endAt && Number.isFinite(Date.parse(item.startAt)) && Number.isFinite(Date.parse(item.endAt))
        ? `${formatKstDateTimeDisplay(item.startAt)} → ${formatKstDateTimeDisplay(item.endAt)}` : "";
      return `<div class="unified-refresh-result" data-result="${escapeHtml(item.status)}">
      <strong>${escapeHtml(item.displayName || item.tagNumber)}<small class="refresh-result-tag">${escapeHtml(item.tagNumber || "")}</small></strong><span>${failure ? `<b class="refresh-result-reason">${escapeHtml(failure.title)}</b>` : ""}${escapeHtml(item.message)}${failure && (period || item.errorCode)
        ? `<details class="refresh-result-error"><summary>조회 오류 정보${stage ? ` · ${escapeHtml(stage)}` : ""}</summary>${period ? `<small>요청 구간 ${escapeHtml(period)}</small>` : ""}${item.errorCode ? `<code>${escapeHtml(item.errorCode)}</code>` : ""}</details>` : ""}</span></div>`;
    }).join("");
  }

  function assertUnifiedRefreshWritable() {
    if (!state.unifiedRefreshBusy || state.unifiedRefreshClientMode !== "desktop" || !hasAuthenticatedWriteAccess() ||
        !getSessionToken() || getSessionToken() !== state.unifiedRefreshToken) {
      const error = new Error("로그인 또는 조회 권한이 변경되어 최신화를 중단했습니다. 완료된 값은 유지합니다.");
      error.status = 403; error.code = "WRITE_ACCESS_CHANGED"; throw error;
    }
  }

  async function refreshAllBlowers() {
    if (state.busy || state.unifiedRefreshBusy || state.dataparcRuntimeBusy || state.vibrationPolling || state.vibrationApplying) return;
    // Public/mobile readers only reload stored results. Opening the page never starts Excel.
    if (isMobileMonitoringView() || !hasAuthenticatedWriteAccess()) {
      await loadData({ syncOperations: false }); return;
    }
    const run = async () => {
      if (state.busy || state.unifiedRefreshBusy) return;
      // Recheck admission after acquiring the cross-tab lock. Mobile/public
      // views may read saved results but cannot start a desktop query.
      if (isMobileMonitoringView() || !hasAuthenticatedWriteAccess()) { await loadData({ syncOperations: false }); return; }
      restoreUnifiedRuntimeResume();
      const runtimeResume = state.unifiedRuntimeResume;
      state.unifiedRefreshClientMode = "desktop";
      state.unifiedRefreshBusy = true;
      state.unifiedRefreshToken = getSessionToken();
      state.unifiedRefreshResults = [];
      state.unifiedRefreshInlineOutcome = 'running';
      state.unifiedRefreshQueryStatuses = [];
      state.unifiedRefreshAppliedRequests = Object.create(null);
      state.unifiedRefreshLogCounts = null;
      state.unifiedRefreshRequestedCount = 0;
      state.unifiedRefreshRuntimePlanned = false;
      state.unifiedRefreshElapsedSeconds = 0;
      state.limestoneRunPreviews = Object.create(null);
      state.unifiedRefreshProgressPct = 0;
      state.unifiedRefreshProgressTarget = (state.data?.assets || []).filter(asset => asset.enabled !== false && asset.enabled !== 0).length;
      state.unifiedRefreshProgressProcessed = 0;
      state.unifiedRefreshProgressText = "통합조회 준비 중";
      setBusy(true);
      elements.refreshButton.setAttribute("aria-busy", "true");
      updateOverviewRefreshProgress(0, "통합조회 준비 중");
      if (elements.unifiedRefreshStatus) elements.unifiedRefreshStatus.dataset.state = "running";
      const core = window.BlowerUnifiedRefresh;
      let phase = "업무일지", stopped = false, partial = false, logNote = "", v3LogStarted = false;
      const progress = text => {
        setUnifiedRefreshPhase(phase);
        if (phase === "DataPARC 일괄 조회" && elements.blowerQueryProgress) {
          elements.blowerQueryProgress.hidden = false;
          elements.blowerQueryProgress.textContent = String(text || "").slice(0, 80);
        }
        renderUnifiedRefreshProgress(`${phase} · ${text}`);
        updateOverviewRefreshProgress(state.unifiedRefreshProgressPct, text);
      };
      // Resume only in this page/session, never trust a persisted browser checkpoint.
      if (state.unifiedLogResumeOwner !== state.unifiedRefreshToken ||
          (state.unifiedLogResume?.window && Date.now() - Date.parse(state.unifiedLogResume.window.snapshotAt) > 23 * 3600000)) {
        state.unifiedLogResume = null;
      }
      state.unifiedLogResumeOwner = state.unifiedRefreshToken;
      const runtimeAssets = createUnifiedRuntimeAssetResolver();
      const io = { runtimeResume, currentAssetFor: tagNumber => runtimeAssets.current(tagNumber),
        runtimePlanningAssets: assets => runtimeAssets.adopt(assets), runtimeCheckpoint: value => saveUnifiedRuntimeResume(value ? {
          ...value, logNote, logPartial: partial,
          skipped: state.unifiedRefreshResults.filter(item => item.status === "skipped" || item.unchanged === true),
          targetCount: state.unifiedRefreshProgressTarget
        } : null), api: async options => {
          assertUnifiedRefreshWritable();
          const result = await apiRequest({ ...options, unifiedRefresh: true });
          observeUnifiedRefreshApply(options, result);
          return result;
        }, onStatuses: observeUnifiedRefreshStatuses, assertWritable: assertUnifiedRefreshWritable, progress, logProgress: renderUnifiedLogProgress,
        checkpoint: value => { state.unifiedLogResume = value; },
        reload: () => core.readWithRetry(() => loadData({ silent: true, syncOperations: false, strict: true, timeoutMs: 20000 }), io) };
      // All exit paths share the same committed-state read, including a rejected
      // read. A later catch must never issue a second full payload request.
      let committedReadPromise = null;
      const readCommittedOnce = () => {
        if (!committedReadPromise) committedReadPromise = (async () => {
          await io.reload();
          return state.data;
        })();
        return committedReadPromise;
      };
      try {
        startUnifiedRefreshFeedback();
        if (!core) throw new Error("통합조회 모듈이 없습니다. Ctrl+F5 후 다시 확인해 주세요.");
        assertUnifiedRefreshWritable();
        let planned;
        if (runtimeResume) {
          // Do not rescan logs or create a new plan before reconciling accepted
          // IDs: either could change the original cycle or queue ownership.
          partial = runtimeResume.logPartial === true;
          logNote = runtimeResume.logNote || "이전 조회 요청의 결과를 확인했습니다.";
          planned = { tasks: runtimeResume.tasks, skipped: runtimeResume.skipped || [],
            targetCount: runtimeResume.targetCount || runtimeResume.tasks.length };
        } else {
          progress("새로 등록·수정된 업무일지에서 V-Belt 교체 확인 중 · 기존 DataPARC 조회값 유지 · 확정 교체는 Cycle 0시간으로 반영 후 DataPARC 조회");
          // Preserve V13 candidate review, without parsing 365 days in a single request.
          v3LogStarted = true;
          const logResult = await core.refreshLogsForRuntime(io, { resume: state.unifiedLogResume,
            replacementAutoVersion: 3, ...(state.data?.replacementNormalizationVersion === 4
              ? { normalizationVersion: 4, autoContinue: true } : {}) });
          partial = !logResult.complete;
          state.operationSyncCompleted = logResult.complete;
          const replacements = logResult.totals || {};
          const replacementSummary = `교체 자동반영 ${Number(replacements.autoAppliedReplacementCount || 0)}건 · 확정 근거 반영 ${Number(replacements.autoConfirmedReplacementCount || 0)}건 · 근거 정정 ${Number(replacements.autoCorrectedReplacementCount || 0)}건 · 오귀속 철회 ${Number(replacements.autoRetractedReplacementCount || 0)}건 · 과거 이력 ${Number(replacements.autoHistoricalReplacementCount || 0)}건 · 기존 이력 연결 ${Number(replacements.autoLinkedReplacementCount || 0)}건`;
          logNote = logResult.complete
            ? `업무일지 신규·변경분 확인 · ${replacementSummary} · 교체운전 ${Number(replacements.appliedStateChanges || 0)}건`
            : `업무일지 확인 미완료 · ${replacementSummary} · ${logResult.warning}`;
          if (logResult.runtimeAllowed === false) {
            await readCommittedOnce();
            partial = true;
            renderUnifiedRefreshProgress(`교체 기록 확인 미완료 · RUN 조회 보류 · ${logNote}`);
            renderUnifiedRefreshOutcome("partial", "교체 원문 자동 이어처리 한도에 도달했습니다. 완료된 위치는 보존했으며 RUN 요청은 시작하지 않았습니다.", logNote);
            showToast("교체 원문 확인 대기 · 처리 위치 보존 · RUN 요청 전", "warning");
            return;
          }
          const initialManure = await initializeConfirmedManureRun(io, logResult);
          if (initialManure?.initialized === true) logNote += " · 축분 최초 기동 기준 등록";
          phase = "조회 계획";
          setUnifiedRefreshPhase(phase);
          planned = await readUnifiedRefreshPlan(core, io);
        }
        state.unifiedRefreshRuntimePlanned = true;
        state.unifiedRefreshRequestedCount = planned.tasks.length;
        state.unifiedRefreshResults.push(...planned.skipped);
        setOverviewRefreshProcessed(state.unifiedRefreshResults.length, planned.targetCount,
          planned.tasks.length ? `증분조회 시작 · ${state.unifiedRefreshResults.length}/${planned.targetCount}대 처리` : "새 조회 구간 확인 완료");
        if (planned.tasks.length) {
          assertUnifiedRefreshWritable();
          phase = "DataPARC 일괄 조회";
          const incrementalCount = planned.tasks.filter(task => task.incremental).length;
          const repairCount = planned.tasks.filter(task => task.kind === 'dataparc_repair').length;
          const initialCount = planned.tasks.length - incrementalCount - repairCount;
          progress(`이어조회 ${incrementalCount}대${repairCount ? ` · 기준·구간 보완 ${repairCount}대` : ""}${initialCount ? ` · 최초 조회 ${initialCount}대` : ""} 요청 일괄 전달 · 검증 완료 전 기존 저장값 유지`);
          try {
            const batchResults = await (core.executeDataParcBatchWithCompletionWindow
              ? core.executeDataParcBatchWithCompletionWindow(planned.tasks, io, () => readUnifiedRefreshPlan(core, io))
              : core.executeDataParcBatch(planned.tasks, io));
            state.unifiedRefreshResults.push(...batchResults);
            for (const result of batchResults) {
              if (result.previewOnly === true && result.status === 'complete') {
                state.limestoneRunPreviews[result.tagNumber] = result;
              }
            }
          } catch (e) {
            if ([401,403].includes(Number(e.status)) || e.code === "CREATE_RESULT_UNCONFIRMED") throw e;
            state.unifiedRefreshResults.push(...planned.tasks.map(task => ({
              tagNumber: task.asset.tagNumber,
              displayName: task.asset.displayName,
              status: "failed",
              dataParcTag: task.dataParcTag,
              cycleSnapshot: { ...task.snapshot },
              recoveryMode: task.recoveryMode || "",
              startAt: task.queryStartAt || task.startAt || "",
              endAt: task.endAt || "",
              errorCode: typeof e.code === "string" ? e.code : "",
              message: core.errorLabel(e) + " · 기존 값 유지"
            })));
          }
          setOverviewRefreshProcessed(state.unifiedRefreshResults.filter(item => item.status !== "waiting").length, planned.targetCount,
            `${state.unifiedRefreshResults.length}/${planned.targetCount}대 처리 · 일괄 조회 결과 반영`);
          renderUnifiedRefreshProgress(`${phase} · ${state.unifiedRefreshResults.length}/${planned.targetCount}대 처리`);
        }
        phase = "결과 확인";
        setUnifiedRefreshPhase(phase);
        // Read the committed Cycle and RUN results exactly once. The former
        // in-branch read was immediately followed by this identical full
        // payload read and added an avoidable render/API round trip.
        await readCommittedOnce();
        const counts = inlineRefreshResults();
        const missingCount = Math.max(0, planned.targetCount - counts.length);
        const failures = counts.filter(x => x.status !== "complete").length + missingCount;
        const waitingCount = counts.filter(x => x.status === "waiting").length;
        const failedCount = counts.filter(x => x.status === "failed").length;
        const skippedCount = counts.filter(x => x.status === "skipped").length;
        const issueSummary = [skippedCount ? `조회 보류 ${skippedCount}대` : "", failedCount ? `실패 ${failedCount}대` : "", missingCount ? `미확인 ${missingCount}대` : ""].filter(Boolean).join(" · ");
        const previewCount = counts.filter(x => x.status === 'complete' && x.previewOnly === true).length;
        const certificateCount = counts.filter(x => x.status === 'complete' && x.recoveryMode === 'completion_window_zero').length;
        const combinedCertificateCount = counts.filter(x => x.status === 'complete' && x.recoveryMode === 'completion_window_zero' && x.completionFollowupInitialRequestId).length;
        const unchanged = counts.filter(x => x.status === "complete" && inlineRefreshKeptResult(x) && x.previewOnly !== true).length;
        const completion = `${formatKstDateTimeDisplay(currentServerDate().toISOString())} · 반영 ${counts.filter(x => x.status === "complete").length - unchanged - previewCount - certificateCount + combinedCertificateCount}대${certificateCount ? ` · 근거 검증 ${certificateCount}대${combinedCertificateCount ? `(${combinedCertificateCount}대 기본 RUN 반영 후 검증)` : "(누적값·반영 시각 유지)"}` : ""}${previewCount ? ` · RUN 확인 ${previewCount}대(누적 미반영)` : ""}${unchanged ? ` · 유지 ${unchanged}대` : ""} / 전체 ${planned.targetCount}대`;
        partial = partial || failures > 0;
        setOverviewRefreshProcessed(counts.filter(x => x.status !== "waiting").length, planned.targetCount, waitingCount ? "조회 결과 확인 대기" : partial ? "부분 완료 · 결과 확인" : "통합조회 완료");
        renderUnifiedRefreshProgress(`${partial ? "부분 통합조회" : "통합조회 완료"} · ${completion} · ${logNote}${issueSummary ? ` · ${issueSummary}` : ""}`);
        renderUnifiedRefreshOutcome(partial ? "partial" : "complete",
          waitingCount ? `${waitingCount}대의 결과를 기다리고 있습니다. 저장된 이력을 보면서 ‘조회 결과 다시 확인’을 눌러 주세요.`
            : failedCount ? "일부 설비 조회에 실패했습니다. 상세 결과의 실패 항목을 먼저 확인해 주세요."
            : skippedCount ? "교체 기준 등의 근거가 미확정인 설비는 조회를 보류했습니다. 기존 값은 유지됩니다."
            : partial ? "업무일지 확인이 완료되지 않았습니다. 상세 결과를 확인해 주세요."
            : "Blower 조회가 완료됐습니다.",
          `${completion}\n${logNote}${issueSummary ? "\n" + issueSummary + " · 상세 결과를 확인해 주세요." : ""}`);
        showToast(waitingCount ? "조회 결과 확인 대기 · 기존 이력은 확인할 수 있습니다."
          : failedCount ? "실패 설비가 있습니다. 상세 결과 맨 위를 확인해 주세요."
          : skippedCount ? "근거 미확정 설비 조회 보류 · 기존 값 유지"
          : partial ? "업무일지 확인 미완료 · 상세 결과 확인" : "전체 Blower 통합조회를 완료했습니다.");
      } catch (e) {
        stopped = true;
        if (v3LogStarted && phase === "업무일지" && ![401, 403].includes(Number(e.status)) && e.code !== "WRITE_ACCESS_CHANGED") {
          try { await readCommittedOnce(); } catch (_) { /* Preserve the original analysis error. */ }
        }
        const detail = core?.errorLabel ? core.errorLabel(e) : (e.message || "연결 오류");
        updateOverviewRefreshProgress(state.unifiedRefreshProgressPct, `중단 · ${phase}`);
        renderUnifiedRefreshProgress(`통합조회 중단 · ${phase} · ${detail}${logNote ? ` · ${logNote}` : ""}`);
        const summary = e.code === "CREATE_RESULT_UNCONFIRMED"
          ? "조회 요청의 접수 결과를 확인하지 못했습니다. 회사 PC에서 이미 처리 중일 수 있습니다. 자동 재요청은 하지 않았습니다."
          : e.code === "WRITE_ACCESS_CHANGED" || ([401, 403].includes(Number(e.status)) && !e.cloudflareCode)
          ? "로그인 상태 또는 조회 권한이 변경되어 중단됐습니다. 업무일지에서 로그인 상태를 확인해 주세요."
          : e.cloudflareCode === "1102"
          ? "서버 처리 한도를 초과해 조회가 중단됐습니다. 조회 상세의 오류 내용을 확인해 주세요."
          : e.cloudflareCode
          ? `서버에서 요청을 처리하지 못했습니다 (Cloudflare ${e.cloudflareCode}). 조회 상세를 확인해 주세요.`
          : [502, 503, 504].includes(Number(e.status))
          ? `서버 응답 오류로 조회하지 못했습니다 (HTTP ${Number(e.status)}). 기존 조회 결과를 표시합니다.`
          : "조회가 완료되지 않았습니다. 기존 조회 결과를 표시합니다.";
        renderUnifiedRefreshOutcome("failed", summary,
          `${phase} · ${detail}\n${logNote}${e.responseKind ? "\n응답 형식: " + e.responseKind : ""}${e.cloudflareCode ? "\nCloudflare 코드: " + e.cloudflareCode : ""}${e.serverCategory ? "\n서버 분류: " + e.serverCategory : ""}${e.serverDetail ? "\n서버 설명: " + e.serverDetail : ""}`);
        showToast(summary, "error");
        // The bounded read already exhausted retries. Keep the visible snapshot;
        // an extra full read here used to overwrite the useful failure notice.
      } finally {
        finishUnifiedRefreshFeedback();
        state.unifiedRefreshInlineOutcome = stopped ? "failed" : partial ? "partial" : "complete";
        state.unifiedRefreshBusy = false;
        state.unifiedRefreshToken = "";
        state.unifiedRefreshClientMode = "";
        elements.refreshButton.removeAttribute("aria-busy");
        setBusy(false);
        if (elements.unifiedRefreshStatus) elements.unifiedRefreshStatus.dataset.state = stopped ? "failed" : partial ? "partial" : "complete";
        if (!stopped && !partial && state.unifiedRefreshProgressTarget > 0) {
          updateOverviewRefreshProgress(100, "통합조회 완료");
        } else {
          updateOverviewRefreshProgress(state.unifiedRefreshProgressPct,
            stopped ? state.unifiedRefreshProgressText : partial ? "부분 완료 · 결과 확인" : state.unifiedRefreshProgressText);
        }
        renderAssets();
        renderOverviewRefreshPanel();
      }
    };
    if (navigator.locks?.request) {
      await navigator.locks.request("gsShiftLog.blower-unified-refresh", { ifAvailable: true }, async lock => {
        if (!lock) { showToast("다른 탭에서 Blower 통합조회를 진행 중입니다."); return; }
        await run();
      });
    } else await run();
  }

  async function refreshFbheForUnified(task, items, io) {
    const core = window.BlowerUnifiedRefresh;
    await io.reload();
    elements.vibrationStartDate.value = task.startDate;
    elements.vibrationEndDate.value = task.endDate;
    const report = await loadFbheVibrationShadowReport({ silent: true, unified: true, requestItems: items });
    if (!report || !Array.isArray(report.assets)) throw new Error("FBHE 분석 결과가 없습니다.");
    const observedAt = currentServerDate().toISOString();
    const results = [];
    for (const target of task.assets) {
      io.assertWritable();
      try {
        const current = findAsset(target.tagNumber);
        const reportAsset = report.assets.find(a => a.tagNumber === target.tagNumber);
        if (!reportAsset || !core.sameCycle(current, task.snapshots.find(a => a.tagNumber === target.tagNumber))) {
          throw new Error("조회 중 교체·운전 이력이 변경되었거나 분석자료가 없습니다.");
        }
        const plan = buildFbheOisApplyPlan(reportAsset, report);
        const body = core.oisBody(task, items, current, plan, observedAt);
        const applied = await apiRequest({ method: "POST", body });
        results.push({ tagNumber: target.tagNumber, displayName: target.displayName, status: "complete", message: applied.message });
      } catch (e) {
        if ([401,403].includes(Number(e.status))) throw e;
        results.push({ tagNumber: target.tagNumber, displayName: target.displayName, status: "failed", message: e.message });
      }
      await io.reload();
    }
    return results;
  }

  function bindEvents() {
    document.addEventListener("click", event => {
      if (state.unifiedRefreshBusy && event.target.closest?.("[data-mobile-write]")) {
        event.preventDefault(); event.stopImmediatePropagation();
        showToast("최신화 중에는 이력을 변경할 수 없습니다. 완료 후 수정해 주세요.");
      }
    }, true);
    window.addEventListener("gs-blower-schedule-complete", () => {
      if (!state.busy && !state.unifiedRefreshBusy && !state.dataparcRuntimeBusy && !document.querySelector("dialog[open]")) {
        loadData({ silent: true, syncOperations: false }).catch(() => null);
      }
    });
    window.addEventListener?.("beforeunload", event => {
      if (state.unifiedRefreshBusy) { event.preventDefault(); event.returnValue = ""; }
    });
    window.addEventListener?.("storage", event => {
      if (event.key === AUTH_STORAGE_KEY || event.key === null) renderHeaderActions();
    });
    window.addEventListener?.("focus", () => renderHeaderActions());
    elements.diagnosticToolsToggle?.addEventListener("change", () => {
      setDiagnosticToolsVisible(elements.diagnosticToolsToggle.checked);
    });
    elements.managementMenu?.addEventListener("click", event => {
      if (event.target.closest("button")) elements.managementMenu.open = false;
    });
    document.addEventListener("click", event => {
      if (elements.managementMenu?.open && !elements.managementMenu.contains(event.target)) elements.managementMenu.open = false;
    });
    document.addEventListener("keydown", event => {
      if (event.key === "Escape" && elements.managementMenu?.open) {
        elements.managementMenu.open = false;
        elements.managementMenu.querySelector("summary")?.focus();
      }
    });
    elements.typeTabs.addEventListener("click", event => {
      const button = event.target.closest("[data-type]");
      if (button) switchType(button.dataset.type);
    });

    elements.statusFilters.addEventListener("click", event => {
      const button = event.target.closest("[data-status-filter]");
      if (!button) return;
      state.statusFilter = button.dataset.statusFilter || "all";
      state.overviewFilter = "all";
      state.overviewFilterType = "";
      renderStatusFilters();
      renderAssets();
    });

    document.querySelectorAll(".sub-tab").forEach(button => {
      button.addEventListener("click", () => switchSubview(button.dataset.subview));
    });

    elements.assetGroups.addEventListener("change", event => {
      const input=event.target.closest?.("[data-mechanical-check]");
      if(input)void changeMechanicalCheck(input);
    });
    // Re-enable alerts at the KST date boundary without RUN queries or writes.
    // Isolated read-only render/event adapters may not provide browser timers.
    if (typeof window.setInterval === "function") {
      let mechanicalDisplayDay=formatKstDateInput(currentServerDate());
      window.setInterval(()=>{
        const today=formatKstDateInput(currentServerDate());
        if(today!==mechanicalDisplayDay&&!state.busy&&state.data){mechanicalDisplayDay=today;renderAll();}
      },60000);
    }
    elements.assetGroups.addEventListener("click", event => {
      const edit=event.target.closest?.('[data-mechanical-edit]');
      if(edit){openMechanicalDateEditor(edit);return;}
      const save=event.target.closest?.('[data-mechanical-save]');
      if(save){const date=save.closest('.mechanical-date-editor')?.querySelector('[data-mechanical-inspection-date]');if(date?.reportValidity())void changeMechanicalCheck(save,date.value);return;}
      if(event.target.closest?.('[data-mechanical-cancel]')){renderAll();return;}
      const resolutionAction = event.target.closest("[data-resolution-action]");
      if (resolutionAction) {
        const action = resolutionAction.dataset.resolutionAction;
        if (action === "toggle") {
          state.overviewResolutionOpen = !state.overviewResolutionOpen;
          renderAssets();
        } else if (action === "open") openAssetHistory(resolutionAction.dataset.tag);
        else if (action === "refresh") void runBlowerResolutionRefresh();
        return;
      }
      const overviewFilter = event.target.closest("[data-overview-filter]");
      if (overviewFilter?.dataset.overviewFilter) {
        const filter = overviewFilter.dataset.overviewFilter;
        if (!["all", "running", "stopped", "intermittent", "review", "alerts", "deferred", "basis", "range", "measurement", "query", "behind"].includes(filter)) return;
        state.overviewFilter = filter;
        state.overviewFilterType = overviewFilter.dataset.overviewFilterType || "";
        state.statusFilter = "all";
        renderStatusFilters();
        renderAssets();
        return;
      }
      const button = event.target.closest("[data-asset-action]");
      if (!button) return;
      if (button.dataset.assetAction === "overview_review") {
        openOverviewAssessmentAction(button.dataset.tag);
        return;
      }
      if (button.dataset.assetAction === "history") {
        openAssetHistory(button.dataset.tag);
        return;
      }
      if (button.dataset.assetAction === "operation_toggle") {
        toggleAssetOperation(button.dataset.tag, button);
        return;
      }
      if (button.dataset.assetAction === "dataparc_runtime_probe") {
        openDataParcRuntimeDialog(button.dataset.tag);
        return;
      }
      openRecordDialog(
        button.dataset.assetAction,
        button.dataset.tag,
        button.dataset.assetAction === "runtime_state"
          ? { targetState: button.dataset.targetState }
          : null
      );
    });

    elements.historyDialog.addEventListener("click", event => {
      const button = event.target.closest("[data-history-action]");
      if (!button || !state.historyAssetTag) return;
      const action = button.dataset.historyAction;
      const tagNumber = state.historyAssetTag;
      if (action === "resolution_refresh") {
        void runBlowerResolutionRefresh(tagNumber);
        return;
      }
      if (action === "seal_pot_first_run") {
        const basis = sealPotFirstRunBasis(findAsset(tagNumber));
        if (!basis || !hasAuthenticatedWriteAccess() || stopMobileMutation(event) ||
            state.busy || state.unifiedRefreshBusy || state.backfillRunning || state.dataparcRuntimeBusy) return;
        elements.historyDialog.close();
        void syncDataParcBlowerRuntime(tagNumber, basis.requiredStartAt, {
          dataParcTag: basis.dataParcTag, confirmRunSignal: true, requireFirstRunStart: true
        });
        return;
      }
      if (action === "selected_basis_recovery") {
        elements.historyDialog.close();
        openDataParcRuntimeDialog(tagNumber, { rolePriority: true });
        return;
      }
      if (action === "confirmed_gap_recovery") {
        elements.historyDialog.close();
        openDataParcRuntimeDialog(tagNumber, { confirmedGap: true });
        return;
      }
      if (action === 'limestone_basis_confirm') {
        openLimestoneBasisDialog(tagNumber);
        return;
      }
      if (action === "runtime_query_settings") {
        elements.historyDialog.close();
        const asset = findAsset(tagNumber);
        if (isDataParcRuntimeAsset(asset)) openDataParcRuntimeDialog(tagNumber);
        else showToast("이 설비는 RUN TAG 연결 대상이 아닙니다.", "error");
        return;
      }
      if (action === "history_event_edit") {
        openHistoryEventEditDialog(tagNumber, button.dataset.eventId);
        return;
      }
      if (action === "history_event_delete") {
        openHistoryDeleteDialog(tagNumber, button.dataset.eventId);
        return;
      }
      if (action === "replacement_event_edit") {
        openReplacementEditDialog(tagNumber, button.dataset.eventId);
        return;
      }
      if (action === "runtime_state_edit") {
        const editedEvent = findEvent(button.dataset.eventId);
        if (!editedEvent) {
          showToast("수정할 운전상태 이력을 찾을 수 없습니다.", "error");
          return;
        }
        elements.historyDialog.close();
        openRecordDialog(action, tagNumber, editedEvent);
        return;
      }
      if (action === "runtime_state_add") {
        const targetState = button.dataset.targetState === "running" ? "running" : "stopped";
        elements.historyDialog.close();
        openRecordDialog("runtime_state", tagNumber, { targetState });
        return;
      }
      if (action === "startup") {
        elements.historyDialog.close();
        openRecordDialog("startup", tagNumber);
        return;
      }
      elements.historyDialog.close();
      openRecordDialog(action, tagNumber);
    });

    elements.historyFilter.addEventListener("change", renderHistory);

    elements.averagePeriodValue.addEventListener("change", () => {
      saveAveragePeriod();
      renderAverageStats();
    });
    elements.averagePeriodUnit.addEventListener("change", () => {
      saveAveragePeriod();
      renderAverageStats();
    });
    elements.settingsButton.addEventListener("click", openSettingsDialog);
    elements.assetManagerButton.addEventListener("click", openAssetManagerDialog);
    elements.auditHistoryButton.addEventListener("click", downloadHistoricalAudit);
    elements.limestoneBasisForm?.addEventListener("submit", saveLimestoneBasis);
    elements.refreshButton.addEventListener("click", refreshAllBlowers);
    elements.unifiedRefreshResume?.addEventListener("click", refreshAllBlowers);
    elements.blowerQueryDismiss?.addEventListener("click", dismissUnifiedRefreshFeedback);
    elements.vibrationQueryButton.addEventListener("click", handleFbheVibrationQuery);

    const vibrationRunButton =
      document.getElementById("vibrationRunButton");

    if (vibrationRunButton instanceof HTMLButtonElement) {
      vibrationRunButton.addEventListener("click", handleFbheVibrationRun);
    }

    const vibrationQueryCloseButton =
      document.getElementById("vibrationQueryCloseButton");

    if (vibrationQueryCloseButton instanceof HTMLButtonElement) {
      vibrationQueryCloseButton.addEventListener(
        "click",
        closeFbheVibrationQueryWindow
      );
    }

    elements.vibrationShadowPanel.addEventListener("click", event => {
      if (event.target === elements.vibrationShadowPanel) {
        closeFbheVibrationQueryWindow();
      }
    });

    document.addEventListener("keydown", event => {
      if (
        event.key === "Escape" &&
        elements.vibrationShadowPanel.open
      ) {
        closeFbheVibrationQueryWindow();
      }
    });

    elements.vibrationRequeryButton.addEventListener("click", () => requestFbheVibrationShadow(true));
    elements.vibrationApplyButton.addEventListener("click", applyFbheOisCalculatedResults);
    document.querySelectorAll("[data-vibration-preset]").forEach(button => {
      button.addEventListener("click", () => applyFbheVibrationPreset(button.dataset.vibrationPreset));
    });
    const handleVibrationRangeChange = () => {
      state.vibrationPreset = "custom";
      state.vibrationReport = null;
      state.vibrationReportRangeKey = selectedFbheVibrationRange().key;

      tryRestoreCachedReportForSelectedRange();

      updateFbheVibrationPresetButtons();
      renderFbheVibrationShadow();
    };
    elements.vibrationStartDate.addEventListener("change", handleVibrationRangeChange);
    elements.vibrationEndDate.addEventListener("change", handleVibrationRangeChange);
    elements.vibrationShadowPanel.addEventListener("toggle", () => {
      renderFbheVibrationShadow();
    });
    elements.scanButton.addEventListener("click", scanShiftLogs);
    elements.historicalBackfillButton.addEventListener("click", runHistoricalBackfill);
    elements.overviewBackfillButton.addEventListener("click", runHistoricalBackfill);

    elements.candidateList.addEventListener("click", event => {
      const button = event.target.closest("[data-candidate-action]");
      if (!button) return;

      const candidate = (state.data?.candidates || []).find(item => item.id === button.dataset.id);
      if (!candidate) return;

      if (button.dataset.candidateAction === "exclude") {
        excludeCandidate(candidate.id);
        return;
      }

      openRecordDialog("candidate", candidate.tagNumber, candidate);
    });

    elements.dataparcRuntimeSourceTag.addEventListener("input", () => {
      const unchanged = elements.dataparcRuntimeSourceTag.value.trim() === elements.dataparcRuntimeSourceTag.dataset.savedSignal;
      elements.dataparcRuntimeConfirmSignal.checked = unchanged && Boolean(elements.dataparcRuntimeSourceTag.dataset.savedSignal);
      elements.dataparcRuntimeSourceSummary.textContent = unchanged && elements.dataparcRuntimeConfirmSignal.checked
        ? "운전 신호 설정 · 연결됨" : "운전 신호 설정 · 확인 필요";
    });
    elements.dataparcRuntimeForm.addEventListener("submit", submitDataParcRuntimeRange);
    elements.historyEventEditForm.addEventListener("submit", submitHistoryEventEdit);
    elements.historyEventEditDialog.addEventListener("close", () => { state.historyEventEditSnapshot = null; });
    elements.historyDeleteForm.addEventListener("submit", submitHistoryDelete);
    elements.historyDeleteDialog.addEventListener("close", () => {
      state.historyDeleteSnapshot = null;
      state.historyDeleteToken = "";
    });
    elements.historyDeleteDialog.addEventListener("cancel", event => {
      if (state.historyDeleteSubmitting) event.preventDefault();
    });
    elements.replacementEditForm.addEventListener("submit", saveReplacementEdit);
    elements.replacementEditOperation.addEventListener("change", updateReplacementEditFields);
    elements.replacementEditDate.addEventListener("change", updateReplacementEditFields);
    elements.recordForm.addEventListener("submit", saveRecord);
    elements.runtimeEditPendingButton.addEventListener("click", toggleRuntimeEditStartupPending);
    elements.recordDate.addEventListener("input", updateRuntimeEditPreview);
    elements.recordDate.addEventListener("change", updateRuntimeEditPreview);
    elements.replacementRunning.addEventListener("change", () => {
      elements.replacementStartupAtField.hidden = !elements.replacementRunning.checked;
      elements.replacementStartupAt.required = elements.replacementRunning.checked;
      if (elements.replacementRunning.checked && !elements.replacementStartupAt.value) {
        elements.replacementStartupAt.value = formatKstDateTimeInput();
      }
    });
    elements.settingsForm.addEventListener("submit", saveSettings);
    elements.assetManagerForm.addEventListener("submit", saveManagedAsset);
    elements.assetManagerTarget.addEventListener("change", () => {
      fillAssetManagerForm(elements.assetManagerTarget.value);
    });
    elements.assetBlowerType.addEventListener("change", () => {
      if (elements.assetManagerMode.value === "create") {
        elements.assetSortOrder.value = String(nextAssetSortOrder(elements.assetBlowerType.value));
      }
      syncAssetGroupOptions();
    });
    elements.assetUnitNo.addEventListener("change", suggestAssetDisplayName);
    elements.assetGroup.addEventListener("change", suggestAssetDisplayName);
    elements.assetPositionLabel.addEventListener("input", suggestAssetDisplayName);
    elements.assetDisplayName.addEventListener("input", () => {
      if (elements.assetManagerMode.value === "create") state.assetManagerAutoName = false;
    });
    elements.clearSettingsButton.addEventListener("click", () => saveSettings(null, true));

    document.addEventListener("click", event => {
      const button = event.target.closest("[data-close-dialog]");
      if (!button) return;
      const dialog = byId(button.dataset.closeDialog);
      if (dialog === elements.historyDeleteDialog && state.historyDeleteSubmitting) return;
      dialog?.close();
    });

  }

  async function initialize() {
    cacheElements();
    window.BlowerUnifiedRefresh?.register("fbhe", refreshFbheForUnified);
    elements.vibrationStartDate.max = maximumFbheVibrationDate();
    elements.vibrationEndDate.max = maximumFbheVibrationDate();
    applySavedAveragePeriod();
    bindEvents();
    applyMobileMonitoringMode();

    const mobileMedia = window.matchMedia?.(MOBILE_MONITORING_QUERY);
    const handleMobileModeChange = () => {
      if (state.data) renderAll();
      else applyMobileMonitoringMode();
    };
    if (mobileMedia?.addEventListener) mobileMedia.addEventListener("change", handleMobileModeChange);
    else mobileMedia?.addListener?.(handleMobileModeChange);

    switchSubview("overview");
    await loadData();
    restoreUnifiedRuntimeResume();
    if (state.unifiedRuntimeResume && hasAuthenticatedWriteAccess() && !isMobileMonitoringView()) {
      renderUnifiedRefreshOutcome("partial", "이전에 접수된 조회가 있습니다. ‘조회 결과 다시 확인’으로 이어서 확인해 주세요.", "");
      renderBusyState();
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initialize, { once: true });
  } else {
    initialize();
  }
})();

/* FBHE_OIS_RUNTIME_STATE_SPLIT_V1 */

/* FBHE_OIS_EXPLICIT_QUERY_COMPACT_V1 */

/* FBHE_OIS_QUERY_WINDOW_V862 */

/* FBHE_OIS_RESULT_CACHE_V863 */

/* GS_BLOWER_204SDF01AN002_BOUNDARY_RECOVERY_V1
 * One-asset, operator-initiated, verified full-cycle recovery for a documented
 * DataPARC append-state boundary mismatch. Does NOT bypass server 409 guards.
 * No automatic query and no automatic apply. Existing receipts retained.
 */
;(function (root) {
  'use strict';
  const MARKER = 'GSBlowerBoundaryRecoveryV1';
  if (root[MARKER]) return;
  const TAG = '204SDF01AN002';
  const PREVIOUS_TAG = '204SDF01AN001';
  const STORAGE_KEY = 'gsShiftLog.boundaryRecovery.204SDF01AN002.v1';
  const SESSION_KEY = 'gsShiftLog.currentUser';
  const API = '/api/ois-data-requests';
  const HISTORY = '/api/blower-history';
  const MAX_TOTAL_MINUTES = 20;
  const MAX_GAP_SECONDS = 15 * 60;
  let busy = false;
  let controls = null;
  const time = value => Date.parse(value || '');
  const secondsValid = number => Number.isSafeInteger(number) && number >= 0;
  const safeHours = n => (Number(n) / 3600).toLocaleString('ko-KR', { maximumFractionDigits: 4, minimumFractionDigits: 4 });
  const delay = ms => new Promise(resolve => root.setTimeout(resolve, ms));
  function fail(message, code = 'RECOVERY_GUARD') {
    return Object.assign(new Error(message), { code });
  }
  function getToken() {
    let user;
    try { user = JSON.parse(root.localStorage?.getItem(SESSION_KEY) || 'null'); } catch { user = null; }
    const token = String(user?.sessionToken || user?.session_token || '').trim();
    if (!token || token.length > 8192) throw fail('로그인한 PC 화면에서만 복구할 수 있습니다.', 'AUTH_REQUIRED');
    return token;
  }
  async function api(method, url, body) {
    const headers = {
      Accept: 'application/json', Authorization: 'Bearer ' + getToken(),
      'X-GS-Client-Mode': 'desktop', ...(body ? { 'Content-Type': 'application/json; charset=utf-8' } : {})
    };
    let response;
    try { response = await root.fetch(url, {
      method, credentials: 'same-origin', cache: 'no-store', headers,
      ...(body ? { body: JSON.stringify(body) } : {})
    }); } catch { throw fail('서버 연결을 확인하지 못했습니다. 기존 요청을 자동 재생성하지 않습니다.', 'NETWORK_UNCERTAIN'); }
    let data;
    try { data = await response.json(); } catch { throw fail('서버 응답 형식을 확인할 수 없습니다.', 'INVALID_RESPONSE'); }
    if (!response.ok || data?.ok !== true) {
      throw fail(String(data?.message || '서버 요청 실패').slice(0, 350), String(data?.code || response.status));
    }
    return data;
  }
  function modeAllowed() {
    const media = root.matchMedia?.('(max-width: 700px), (max-width: 1024px) and (hover: none) and (pointer: coarse)');
    if (media?.matches) throw fail('모바일에서는 RUN 복구를 실행할 수 없습니다.', 'READ_ONLY_MOBILE');
    if (root.document?.querySelector('[aria-label="전체 Blower 조회 중"]')) {
      throw fail('전체 Blower 조회가 진행 중입니다. 완료 후 복구를 시작해 주세요.', 'PARALLEL_REFRESH');
    }
  }
  async function readTarget() {
    const params = new URLSearchParams({ action: 'refresh_state_page', cursor: PREVIOUS_TAG, limit: '2' });
    const data = await api('GET', HISTORY + '?' + params);
    if (data.version !== 'blower-refresh-state-page-v1' || data.permissions?.canWrite !== true || !Array.isArray(data.assets)) {
      throw fail('최신 조회 기준 또는 로그인된 쓰기 권한을 확인할 수 없습니다.', 'READ_PERMISSION');
    }
    const target = data.assets.find(item => item?.tagNumber === TAG);
    if (!target || target.enabled === false || target.enabled === 0) {
      throw fail('대상 설비의 등록·사용 상태를 확인할 수 없습니다.', 'TARGET_MISSING');
    }
    return target;
  }
  function proofOf(asset) {
    if (!asset || asset.tagNumber !== TAG || asset.blowerType !== 'organic_fuel' || String(asset.unitNo) !== '2') {
      throw fail('설비 식별 정보가 예상과 다릅니다.', 'WRONG_ASSET');
    }
    const base = asset.dataParcRuntimeBasis;
    if (!base || base.coverageComplete === false || base.appendReady !== true || asset.hasUnverifiedDataParcHistory === true) {
      throw fail('서버에서 이전 DataPARC 누적 기준을 검증하지 못했습니다. 기존 값은 유지합니다.', 'UNVERIFIED_BASE');
    }
    if (!secondsValid(Number(base.runningSeconds)) || !Number.isFinite(Number(base.runtimeHours)) ||
        Math.abs(Number(base.runtimeHours) * 3600 - Number(base.runningSeconds)) > 2 ||
        !Number.isFinite(time(base.startAt)) || !Number.isFinite(time(base.observedAt)) ||
        !Number.isFinite(time(asset.lastReplacementAt)) || time(base.startAt) < time(asset.lastReplacementAt) ||
        time(base.observedAt) <= time(base.startAt) ||
        time(base.startAt) > Date.now() || !/^GSPOGE\.ABB_DCS\.[A-Z0-9._-]+$/.test(String(base.dataParcTag || '')) ||
        base.dataParcTag !== asset.dataParcTag || !String(asset.cycleRuntimeRevision || '') ||
        !['legacy','started'].includes(asset.cycleStartState)) {
      throw fail('확정된 교체·기동·원본 RUN 기준이 맞지 않습니다.', 'BASE_CONFLICT');
    }
    if (Number.isFinite(Number(asset.cycleRuntimeHours)) &&
        Math.abs(Number(asset.cycleRuntimeHours) - Number(base.runtimeHours)) > 0.000001) {
      throw fail('설비 저장 누적시간과 DataPARC 영수증의 누적시간이 다릅니다.', 'HOURS_CONFLICT');
    }
    return Object.freeze({
      tagNumber: TAG, dataParcTag: base.dataParcTag,
      lastReplacementAt: String(asset.lastReplacementAt),
      cycleStartState: String(asset.cycleStartState),
      cycleStartedAt: String(asset.cycleStoredStartedAt ?? asset.cycleStartedAt ?? ''),
      cycleStartRevision: String(asset.cycleStartRevision || ''),
      cycleRuntimeRevision: String(asset.cycleRuntimeRevision),
      baseRequestId: String(base.requestId),
      startAt: String(base.startAt), observedAt: String(base.observedAt),
      runningSeconds: Number(base.runningSeconds), runtimeHours: Number(base.runtimeHours)
    });
  }
  function sameProof(a, b) {
    return !!a && !!b && Object.keys(a).every(key => b[key] === a[key]) &&
      Object.keys(b).every(key => a[key] === b[key]);
  }
  function bodyFor(proof, incremental) {
    return {
      action: 'create_blower_runtime_probe', unifiedRefresh: true,
      incrementalRefresh: incremental === true, requireIncrementalAppend: incremental === true,
      assetTag: TAG, dataParcTag: proof.dataParcTag, confirmRunSignal: true,
      startAt: proof.startAt, expectedLastReplacementAt: proof.lastReplacementAt,
      expectedCycleStartState: proof.cycleStartState, expectedCycleStartedAt: proof.cycleStartedAt,
      expectedCycleStartRevision: proof.cycleStartRevision,
      expectedCycleRuntimeRevision: proof.cycleRuntimeRevision
    };
  }
  function verifiedProbe(item, requestId, proof, expectedStartAt) {
    if (!item || item.id !== requestId || item.status !== 'complete' || item.requestType !== 'blower_runtime_probe') {
      throw fail('DataPARC 완료 요청의 ID와 상태를 확인하지 못했습니다.', 'NOT_COMPLETE');
    }
    const r = item.result;
    if (!r || r.schemaVersion !== 1 || r.ok !== true || r.readOnly !== true ||
        r.assetTag !== TAG || r.dataParcTag !== proof.dataParcTag || r.requestId !== requestId ||
        time(r.startAt) !== time(expectedStartAt) || !Number.isFinite(time(r.endAt)) ||
        time(r.endAt) !== time(r.observedAt) || time(r.endAt) <= time(r.startAt) ||
        !secondsValid(r.runningSeconds) || !Number.isFinite(r.totalRunningHours) ||
        Math.abs(r.runningSeconds - r.totalRunningHours * 3600) > 2 ||
        !Number.isInteger(r.chunkCount) || r.chunkCount < 1 || r.completedChunkCount !== r.chunkCount ||
        !Array.isArray(r.chunks) || r.chunks.length !== r.chunkCount ||
        !['running','stopped'].includes(r.startState) || !['running','stopped'].includes(r.endState)) {
      throw fail('DataPARC 원본의 TAG·기간·RUN 초·분할구간 중 일치하지 않는 항목이 있습니다.', 'INVALID_RUN_PROOF');
    }
    return r;
  }
  function compareRecovery(proof, delta, full) {
    if (!proof || !delta || !full || delta.assetTag !== TAG || full.assetTag !== TAG ||
        delta.dataParcTag !== proof.dataParcTag || full.dataParcTag !== proof.dataParcTag ||
        time(delta.startAt) !== time(proof.observedAt) || time(full.startAt) !== time(proof.startAt)) {
      return { ok: false, reason: '조회 시작·종료 기준 또는 TAG가 다릅니다.' };
    }
    const gapSeconds = (time(full.observedAt) - time(delta.observedAt)) / 1000;
    if (!Number.isFinite(gapSeconds) || gapSeconds < 0 || gapSeconds > MAX_GAP_SECONDS) {
      return { ok: false, reason: '두 독립 측정의 종료시각 간격이 너무 큽니다. 다시 비교해야 합니다.' };
    }
    if (!secondsValid(proof.runningSeconds) || !secondsValid(delta.runningSeconds) || !secondsValid(full.runningSeconds)) {
      return { ok: false, reason: '누적 RUN 초 값이 올바르지 않습니다.' };
    }
    const expected = proof.runningSeconds + delta.runningSeconds;
    if (!Number.isSafeInteger(expected) ||
        full.runningSeconds < expected - 2 || full.runningSeconds > expected + Math.ceil(gapSeconds) + 2) {
      return { ok: false, reason: '이전 누적 + 이후 구간 RUN 초와 전체 Cycle 재측정 RUN 초가 일치하지 않습니다.',
        previousSeconds: proof.runningSeconds, deltaSeconds: delta.runningSeconds,
        fullSeconds: full.runningSeconds, gapSeconds };
    }
    if (full.runningSeconds < proof.runningSeconds - 2) {
      return { ok: false, reason: '전체 재계산 값이 기존 누적보다 작아 자동 반영할 수 없습니다.' };
    }
    return { ok: true, previousSeconds: proof.runningSeconds,
      deltaSeconds: delta.runningSeconds, fullSeconds: full.runningSeconds,
      gapSeconds, deltaEndAt: delta.observedAt, fullEndAt: full.observedAt };
  }
  function restore() {
    try {
      const record = JSON.parse(root.sessionStorage?.getItem(STORAGE_KEY) || 'null');
      return record?.version === 1 && record?.tagNumber === TAG && record?.proof &&
        typeof record.phase === 'string' &&
        Number.isFinite(record.startedAt) && (Date.now() - record.startedAt) < 2 * 60 * 60 * 1000
        ? record : null;
    } catch { return null; }
  }
  function store(record) {
    root.sessionStorage?.setItem(STORAGE_KEY, JSON.stringify(record));
  }
  function clearRecord() { root.sessionStorage?.removeItem(STORAGE_KEY); }
  function report(message, detail = '') {
    if (controls) {
      controls.status.textContent = message;
      controls.detail.textContent = detail;
    }
    root.console?.info?.('[Blower Boundary Recovery]', message, detail);
  }
  async function queue(proof, incremental, record) {
    const phase = incremental ? 'delta' : 'full';
    let requestId = incremental ? record.deltaId : record.fullId;
    if (!requestId) {
      report(incremental ? '1/2 마지막 성공 이후 RUN 재조회 요청' : '2/2 현재 Cycle 전체 RUN 재측정 요청');
      const response = await api('POST', API, bodyFor(proof, incremental));
      const item = response.item;
      if (!item?.id || item.requestType !== 'blower_runtime_probe' || item.probe?.assetTag !== TAG ||
          !['pending','processing','complete'].includes(item.status)) {
        throw fail('접수 결과를 확인하지 못했습니다. 중복 요청은 자동 생성하지 않습니다.', 'CREATE_UNCERTAIN');
      }
      requestId = item.id;
      if (incremental) record.deltaId = requestId;
      else record.fullId = requestId;
      record.phase = phase;
      store(record);
    }
    return waitRequest(requestId, proof, incremental ? proof.observedAt : proof.startAt);
  }
  async function waitRequest(requestId, proof, expectedStartAt) {
    const start = Date.now();
    for (let polls = 0; polls < 180; polls++) {
      if (Date.now() - start > MAX_TOTAL_MINUTES * 60 * 1000) {
        throw fail('조회가 진행 중일 수 있습니다. 새 요청을 만들지 말고 같은 화면에서 이어서 확인하세요.', 'POLL_TIMEOUT');
      }
      if (root.document?.hidden) { await delay(10000); continue; }
      const response = await api('GET', API + '?id=' + encodeURIComponent(requestId));
      const item = response.item;
      if (!item || item.id !== requestId || item.requestType !== 'blower_runtime_probe') {
        throw fail('서버에서 해당 RUN 요청 ID를 찾지 못했습니다.', 'REQUEST_MISSING');
      }
      if (item.status === 'complete') return verifiedProbe(item, requestId, proof, expectedStartAt);
      if (item.status === 'failed') throw fail('회사 PC DataPARC 조회 실패: ' + String(item.errorMessage || '').slice(0, 200), 'PROBE_FAILED');
      if (!['pending','processing'].includes(item.status)) throw fail('알 수 없는 조회 상태입니다.', 'UNKNOWN_STATUS');
      report('DataPARC ' + (expectedStartAt === proof.observedAt ? '이후 구간' : '전체 Cycle') + ' 조회 중 · ' + item.status,
        '요청 ID: ' + requestId + ' · 이 단계에서는 기존 누적시간을 수정하지 않습니다.');
      await delay(polls < 8 ? 2500 : 8000);
    }
    throw fail('조회 확인 시간 초과 · 기존 요청 ID로 이어서 확인해 주세요.', 'POLL_LIMIT');
  }
  async function run() {
    if (busy) return;
    busy = true;
    if (controls) controls.button.disabled = true;
    try {
      modeAllowed();
      const asset = await readTarget();
      const proof = proofOf(asset);
      let record = restore();
      if (record?.phase === 'apply_attempted') {
        if (proof.baseRequestId === record.fullId) {
          clearRecord(); report('이미 전체 RUN 재측정이 저장되어 있습니다.'); return;
        }
        throw fail('저장 응답이 불확실합니다. 재저장하지 말고 최신 이력과 요청 ID를 확인해 주세요: ' + record.fullId, 'APPLY_UNCERTAIN');
      }
      if (record && !sameProof(record.proof, proof)) {
        throw fail('이전 복구 요청 이후 Cycle 또는 누적시간이 변경됐습니다. 자동 진행하지 않습니다.', 'PROOF_CHANGED');
      }
      if (!record) {
        if (typeof root.confirm !== 'function' || !root.confirm(
          '#2 유기성 고형연료 Blower #B (' + TAG + ')만 경계 RUN을 검증합니다.\n' +
          '기존 ' + safeHours(proof.runningSeconds) + '시간은 유지됩니다.\n' +
          'DataPARC 읽기 전용 요청 2건을 순차 생성합니다. 계속할까요?')) return;
        record = {version:1,tagNumber:TAG,proof,phase:'begin',deltaId:'',fullId:'',startedAt:Date.now()};
        store(record);
      }
      const delta = await queue(proof, true, record);
      const afterDelta = proofOf(await readTarget());
      if (!sameProof(afterDelta, proof)) throw fail('이후 구간 조회 중 기존 누적·교체 기준이 변경됐습니다.', 'CYCLE_CHANGED');
      const full = await queue(proof, false, record);
      const evidence = compareRecovery(proof, delta, full);
      if (!evidence.ok) {
        report('RUN 정합성 확인 실패 · 저장하지 않았습니다.', JSON.stringify(evidence, null, 2));
        throw fail(evidence.reason, 'MEASUREMENT_MISMATCH');
      }
      report('RUN 정합성 검증 통과 · 최종 저장 승인 대기',
        '기존: ' + safeHours(evidence.previousSeconds) + 'h\n이후: ' + safeHours(evidence.deltaSeconds) +
        'h\n전체 재계산: ' + safeHours(evidence.fullSeconds) + 'h\n측정 종료 차이: ' +
        evidence.gapSeconds.toFixed(0) + '초\n대상: ' + TAG + ' 한 대');
      const freshProof = proofOf(await readTarget());
      if (!sameProof(freshProof, proof)) throw fail('최종 적용 전 Cycle·이력이 바뀌었습니다. 저장하지 않습니다.', 'CYCLE_CHANGED');
      if (typeof root.prompt !== 'function' || root.prompt(
        '기존 기록을 유지하면서 ' + TAG + '의 새 전체 RUN 재측정 결과만 반영합니다.\n' +
        '기존 ' + safeHours(proof.runningSeconds) + 'h → 전체 ' + safeHours(full.runningSeconds) +
        'h\n본인이 직접 승인하려면 APPLY ' + TAG + ' 입력:', '') !== 'APPLY ' + TAG) {
        report('운영자 승인 취소 · 새 측정 결과는 저장하지 않았습니다.', '이전 누적값 ' + safeHours(proof.runningSeconds) + '시간 유지');
        return;
      }
      record.phase = 'apply_attempted';
      store(record); // an uncertain POST is never replayed automatically.
      report('검증된 전체 RUN 결과를 단일 설비에 반영하는 중', '요청 ID: ' + record.fullId);
      const applied = await api('POST', HISTORY, { action:'dataparc_runtime_sync', requestId:record.fullId });
      if (applied.requestId !== record.fullId || applied.assetTag !== TAG || !Number.isFinite(applied.runtimeHours) ||
          Math.abs(applied.runtimeHours * 3600 - full.runningSeconds) > 2) {
        throw fail('적용 응답을 확인하지 못했습니다. 다시 저장하지 말고 이력을 확인해 주세요.', 'APPLY_RESPONSE_UNCERTAIN');
      }
      const post = await readTarget();
      const newBasis = post.dataParcRuntimeBasis;
      if (!newBasis || newBasis.requestId !== record.fullId ||
          Math.abs(Number(newBasis.runningSeconds) - full.runningSeconds) > 2) {
        throw fail('서버 저장 응답은 성공했지만 최종 이력 재확인은 실패했습니다. 재저장하지 마세요.', 'POST_VERIFY_UNCERTAIN');
      }
      clearRecord();
      report('복구 완료 · ' + TAG + ' 한 대의 전체 RUN 검증값만 반영',
        '기존 ' + safeHours(proof.runningSeconds) + 'h → 검증된 ' + safeHours(full.runningSeconds) +
        'h\n이전 이력은 삭제하지 않았습니다. Blower 현황을 새로고침해 주세요.');
    } catch (error) {
      report('RUN 경계 복구 중단 · 기존 누적시간 보호',
        String(error?.code || 'ERROR') + ': ' + String(error?.message || '알 수 없는 오류').slice(0, 350));
    } finally {
      busy = false;
      if (controls) controls.button.disabled = false;
    }
  }
  // V3-K UI cleanup: retire the standalone 204SDF01AN002 recovery banner.
  // Keep the existing guarded recovery contract available for an explicitly
  // authorized maintenance workflow; NEVER attach a main-page button,
  // initiate a DataPARC probe, or write to D1 during page initialization.
  root[MARKER] = Object.freeze({ TAG, proofOf, sameProof, bodyFor, verifiedProbe, compareRecovery, run, version: 1 });
})(typeof window !== 'undefined' ? window : globalThis);
