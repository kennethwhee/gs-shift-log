"use strict";

/*
  MORNING MEETING STEAM OIS SOURCE OWNER V2

  Steam card source ownership:
  - Sales: OIS > LOG SHEET > daily steam sales (8Bar / 34Bar / subtotal, TON)
  - Production: OIS > LOG SHEET query > BCO1/BCO2 MAIN STM FLOW 01~24 sum
  - New Daily DATA Excel reads are disabled; already-saved legacy values may remain visible until OIS succeeds.
*/
(function installMorningMeetingSteamOisSourceOwnerV2() {
  if (window.__morningMeetingSteamOisSourceOwnerV2Installed === true) return;
  window.__morningMeetingSteamOisSourceOwnerV2Installed = true;

  const API_URL = "/api/ois-data-requests";
  const BUTTON_ID = "efficiencyMorningMeetingAutoSteamRefreshButton";
  const PANEL_ID = "efficiencyMorningMeetingWaterPanel";
  const CARD_ID = "efficiencyMorningMeetingAutoSteamCard";
  const DATE_ID = "efficiencyMorningMeetingAutoSteamDate";
  const STATUS_ID = "efficiencyMorningMeetingAutoSteamStatus";
  const POLL_INTERVAL = 1500;
  const MAXIMUM_WAIT = 5 * 60 * 1000;

  const VALUE_IDS = {
    steamSalesLowPressure: "efficiencyMorningMeetingAutoDailySteamSalesLowPressure",
    steamSalesHighPressure: "efficiencyMorningMeetingAutoDailySteamSalesHighPressure",
    steamSales: "efficiencyMorningMeetingAutoSteamSales",
    unitOneProduction: "efficiencyMorningMeetingAutoSteamProductionUnitOne",
    unitTwoProduction: "efficiencyMorningMeetingAutoSteamProductionUnitTwo",
    totalProduction: "efficiencyMorningMeetingAutoSteamProductionTotal"
  };

  let phase = "idle";
  let lastResult = null;
  let syncing = false;
  let activePromise = null;

  const text = value => String(value ?? "").trim();

  function sharedState() {
    if (!window.efficiencyMorningMeetingUploadState ||
        typeof window.efficiencyMorningMeetingUploadState !== "object") {
      window.efficiencyMorningMeetingUploadState = {};
    }
    return window.efficiencyMorningMeetingUploadState;
  }

  function isDate(value) {
    return /^\d{4}-\d{2}-\d{2}$/.test(text(value));
  }

  function dateFromText(value) {
    return text(value).match(/\d{4}-\d{2}-\d{2}/)?.[0] || "";
  }

  function resolveTargetDate() {
    const panel = document.getElementById(PANEL_ID);
    const cardDate = document.getElementById(DATE_ID);
    const state =
      window.efficiencyMorningMeetingUploadState &&
      typeof window.efficiencyMorningMeetingUploadState === "object"
        ? window.efficiencyMorningMeetingUploadState
        : {};

    const candidates = [
      panel?.dataset?.morningMeetingAutoBaseDate,
      state?.shiftPart?.reportDate,
      state?.shiftPart?.loadedDate,
      panel?.dataset?.steamStatusTargetDate,
      dateFromText(cardDate?.textContent),
      dateFromText(document.getElementById("efficiencyMorningMeetingWaterDate")?.textContent),
      dateFromText(document.getElementById("efficiencyMorningMeetingShiftDate")?.textContent)
    ];

    return candidates.map(text).find(isDate) || "";
  }

  function headers(extra = {}) {
    if (typeof window.getShiftLogAuthHeaders === "function") {
      return window.getShiftLogAuthHeaders(extra);
    }
    if (typeof getShiftLogAuthHeaders === "function") {
      return getShiftLogAuthHeaders(extra);
    }
    return { Accept: "application/json", ...extra };
  }

  async function readResponse(response, fallback) {
    const responseText = await response.text();
    let data = {};
    if (responseText.trim()) {
      try {
        data = JSON.parse(responseText);
      } catch (_) {
        throw new Error("OIS 증기 조회 서버 응답 형식이 올바르지 않습니다.");
      }
    }
    if (!response.ok || data.ok === false) {
      throw new Error(
        data.message || data.error || fallback ||
        `OIS 증기 조회 요청에 실패했습니다. (HTTP ${response.status})`
      );
    }
    return data;
  }

  async function createRequest(targetDate, options = {}) {
    const response = await fetch(API_URL, {
      method: "POST",
      headers: headers({ "Content-Type": "application/json" }),
      cache: "no-store",
      body: JSON.stringify({
        requestType: "steam_status",
        targetDate,
        forceRefresh: options.forceRefresh === true
      })
    });

    const data = await readResponse(
      response,
      "OIS 증기 생산·판매 조회 요청을 만들지 못했습니다."
    );

    const item = data.item || {};
    const requestType = text(item.requestType || item.request_type)
      .toLowerCase()
      .replace(/[\s-]+/g, "_");

    if (requestType && requestType !== "steam_status") {
      throw new Error(
        `증기 조회 요청이 ${requestType}(으)로 저장되었습니다. steam_status가 필요합니다.`
      );
    }

    const id = text(item.id || data.id);
    if (!id) throw new Error("OIS 증기 조회 요청 ID를 확인하지 못했습니다.");
    return id;
  }

  async function getRequest(id) {
    const url = new URL(API_URL, window.location.origin);
    url.searchParams.set("id", id);
    url.searchParams.set("_", String(Date.now()));

    const response = await fetch(url.toString(), {
      method: "GET",
      headers: headers(),
      cache: "no-store"
    });

    return await readResponse(
      response,
      "OIS 증기 조회 상태를 확인하지 못했습니다."
    );
  }

  function wait(milliseconds) {
    return new Promise(resolve => window.setTimeout(resolve, milliseconds));
  }

  function cancellationError() {
    const error = new Error("기준일 또는 로그인 상태가 변경되어 이전 증기 조회 대기를 중단했습니다.");
    error.code = "STEAM_QUERY_CANCELLED";
    return error;
  }

  function validateRequestIdentity(item, id, targetDate) {
    if (!item || text(item.id) !== id) throw new Error("OIS 증기 조회 요청 ID가 일치하지 않습니다.");
    const requestType = text(item.requestType || item.request_type || item.result?.requestType || item.result?.sourceRequestType)
      .toLowerCase().replace(/[\s-]+/g, "_");
    const requestDate = text(item.targetDate || item.target_date || item.result?.targetDate || item.result?.sourceDate);
    if (requestType !== "steam_status" || requestDate !== targetDate) {
      throw new Error("OIS 증기 조회 요청 종류 또는 기준일이 일치하지 않습니다.");
    }
    for (const value of [item.result?.targetDate, item.result?.sourceDate]) {
      if (text(value) && text(value) !== targetDate) throw new Error("OIS 증기 결과의 기준일이 일치하지 않습니다.");
    }
    return item;
  }

  async function waitForCompletion(id, targetDate, isCurrent) {
    const assertCurrent = () => { if (!isCurrent()) throw cancellationError(); };
    assertCurrent();
    // Share ID polling with water/limestone/turbine/Silo. This changes only
    // status reads; it neither starts another Agent job nor parallelizes OIS.
    if (typeof window.waitForSharedOisRequestCompletion === "function") {
      let identityError = null;
      const item = await window.waitForSharedOisRequestCompletion(id, {
        maximumWaitMs: MAXIMUM_WAIT,
        isCancelled: () => !isCurrent() || Boolean(identityError),
        notFoundMessage: "OIS 증기 조회 요청을 찾지 못했습니다.",
        timeoutMessage: "OIS 증기 생산·판매 조회 응답 시간이 초과되었습니다.",
        failureMessage: value => text(value?.errorMessage || value?.error_message) || "OIS 증기 생산·판매 조회에 실패했습니다.",
        onUpdate: value => {
          if (!isCurrent()) return;
          try { validateRequestIdentity(value, id, targetDate); } catch (error) { identityError = error; return; }
          applySourceOwnership();
        }
      });
      assertCurrent();
      if (identityError) throw identityError;
      if (!item) throw cancellationError();
      validateRequestIdentity(item, id, targetDate);
      if (text(item.status).toLowerCase() !== "complete") throw new Error("OIS 증기 조회가 완료되지 않았습니다.");
      return item;
    }

    const startedAt = Date.now();
    while (Date.now() - startedAt < MAXIMUM_WAIT) {
      assertCurrent();
      const data = await getRequest(id);
      assertCurrent();
      const item = validateRequestIdentity(data.item, id, targetDate);

      const status = text(item.status).toLowerCase();
      if (status === "complete") return item;
      if (status === "failed") {
        throw new Error(
          text(item.errorMessage || item.error_message) ||
          "OIS 증기 생산·판매 조회에 실패했습니다."
        );
      }
      await wait(POLL_INTERVAL);
    }
    throw new Error("OIS 증기 생산·판매 조회 응답 시간이 초과되었습니다.");
  }

  function requireNumber(result, key, label) {
    const value = Number(result?.[key]);
    if (!Number.isFinite(value)) {
      throw new Error(`${label} 값을 확인하지 못했습니다.`);
    }
    return value;
  }


  /* MORNING_STEAM_COAL_ZERO_V1
   * The server sets a unit's steam to 0 when that unit burned no coal on the
   * date (혼소율). Show it with a small chip in the row (the card keeps its
   * height), and while 혼소율 is not computed yet ask the server again so the
   * card switches without a manual reload.
   */
  const COAL_CHIP_CLASS = "morning-steam-coal-chip";
  const COAL_REFRESH_MS = 60 * 1000;
  const COAL_REFRESH_LIMIT = 120;
  const COAL_REFRESH_RECENT_DAYS = 7;
  let coalRefreshTimer = 0;
  let coalRefreshDate = "";
  let coalRefreshCount = 0;
  let coalRefreshing = false;

  function coalRuleOf(source) {
    const rule = source?.steamCoalRule;
    return rule && typeof rule === "object" && !Array.isArray(rule) ? rule : null;
  }

  function isCoalPending(result) {
    return result?.productionComplete === true && coalRuleOf(result)?.status === "pending";
  }

  function isRecentSteamDate(targetDate) {
    const today = new Date(Date.now() + 9 * 60 * 60 * 1000);
    today.setUTCDate(today.getUTCDate() - COAL_REFRESH_RECENT_DAYS);
    return isDate(targetDate) && targetDate >= today.toISOString().slice(0, 10);
  }

  function coalChipState(result) {
    if (result?.productionComplete !== true) return null;
    const rule = coalRuleOf(result);
    if (!rule) return null;
    const chips = {};
    if (rule.status === "pending") {
      if (!isRecentSteamDate(text(result.sourceDate || result.targetDate))) {
        return { chips, title: "석탄 사용량 자료가 없어 OIS 증기 합계를 그대로 표시합니다." };
      }
      chips.totalProduction = {
        kind: "pending",
        text: "석탄 확인 전",
        title: "혼소율 계산 전입니다. 계산되면 석탄을 쓰지 않은 호기의 증기 생산량은 0으로 바뀝니다."
      };
      return { chips, title: chips.totalProduction.title };
    }
    const titles = [];
    for (const [key, unitKey, label] of [
      ["unitOneProduction", "unit1", "1호기"],
      ["unitTwoProduction", "unit2", "2호기"]
    ]) {
      const unit = rule.units?.[unitKey];
      const raw = Number(unit?.rawProduction);
      const rawText = Number.isFinite(raw) ? formatTon(raw) : "-";
      if (unit?.zeroed === true) {
        const title = `${label} 혼소율 석탄 0 → 증기 0 (OIS 합계 ${rawText})`;
        chips[key] = { kind: "applied", text: "석탄 0", title };
        titles.push(title);
      } else if (unit?.check === true) {
        const title = `${label} 혼소율 석탄 0인데 OIS 증기 ${rawText} · 0으로 바꾸지 않음, 혼소율 확인 필요`;
        chips[key] = { kind: "check", text: "석탄 0 확인", title };
        titles.push(title);
      }
    }
    return titles.length ? { chips, title: titles.join(" / ") } : null;
  }

  function ensureCoalChipStyle() {
    if (document.getElementById(COAL_CHIP_CLASS + "-style")) return;
    const style = document.createElement("style");
    style.id = COAL_CHIP_CLASS + "-style";
    style.textContent =
      `.${COAL_CHIP_CLASS}{flex:0 0 auto;padding:1px 6px;border-radius:9px;background:#eef2f7;` +
      `color:#52637a;font-size:9px;font-style:normal;font-weight:800;line-height:1.5;white-space:nowrap;}` +
      `.${COAL_CHIP_CLASS}[data-kind="pending"]{background:#fef3c7;color:#a16207;}` +
      `.${COAL_CHIP_CLASS}[data-kind="check"]{background:#fee2e2;color:#b91c1c;}` +
      `.${COAL_CHIP_CLASS}[hidden]{display:none;}`;
    (document.head || document.documentElement).appendChild(style);
  }

  /* STEAM_SALES_TIME_V1 (2026-12-25)
   * 판매량(8Bar·34Bar)은 다음 날 새벽 4시쯤에야 OIS에 올라온다(02:40까지 없음, 04:06부터 있음).
   * 새벽 1시 조회에서는 늘 빈칸이라, 언제 다시 누르면 되는지 카드에 알려 준다. 스스로 다시 조회하지는 않는다. */
  function salesChipState(result, now = Date.now()) {
    // MORNING_CHECKS_V1: OIS 값이 튄 날(12/26 고압 31,730 t)은 그대로 쓰지 말고 확인하게 한다.
    // 카드에서 직접 고친 뒤에는 고친 값으로 본다.
    const edited = document.getElementById(VALUE_IDS.steamSales)?.dataset?.morningCardOverride === "true";
    const odd = result?.salesComplete === true && !edited ? window.morningMeetingChecks?.steamWarning?.(result) : "";
    if (odd) return { kind: "check", text: "값 확인", title: `${odd} 이 카드의 [수정]에서 맞는 값으로 고쳐 주세요.` };
    if (result?.productionComplete !== true || result?.salesComplete === true) return null;
    const date = text(result.sourceDate || result.targetDate);
    const readyAt = Date.parse(date + "T04:00:00+09:00") + 86400000;
    if (!Number.isFinite(readyAt)) return null;
    return now < readyAt
      ? { kind: "pending", text: "새벽 4시쯤 올라옴",
        title: "판매량은 보통 다음 날 새벽 4시쯤 OIS에 올라옵니다. 그 뒤 이 카드의 ↻를 누르면 생산량은 그대로 두고 판매량이 채워집니다." }
      : { kind: "pending", text: "↻ 누르면 채워짐",
        title: "조회할 때는 판매량이 OIS에 없었습니다. 지금은 올라와 있을 시간이니 이 카드의 ↻를 눌러 주세요. 생산량은 그대로 유지됩니다." };
  }

  function renderCoalChips(state) {
    for (const key of ["unitOneProduction", "unitTwoProduction", "totalProduction", "steamSales"]) {
      const value = document.getElementById(VALUE_IDS[key]);
      const row = value?.parentElement;
      if (!row) continue;
      let chip = Array.from(row.children).find(child => child.classList?.contains(COAL_CHIP_CLASS)) || null;
      // A saved manual value owns the field; the coal chip describes OIS values only.
      const wanted = value.dataset?.morningCardOverride === "true" ? null : (state?.chips?.[key] || null);
      if (!wanted) {
        if (chip && !chip.hidden) chip.hidden = true;
        continue;
      }
      if (!chip) {
        ensureCoalChipStyle();
        chip = document.createElement("em");
        chip.className = COAL_CHIP_CLASS;
        row.insertBefore(chip, value);
      }
      if (chip.hidden) chip.hidden = false;
      if (chip.dataset.kind !== wanted.kind) chip.dataset.kind = wanted.kind;
      if (chip.title !== wanted.title) chip.title = wanted.title;
      setTextIfDifferent(chip, wanted.text);
    }
  }

  function clearCoalRefresh() {
    if (coalRefreshTimer) window.clearTimeout(coalRefreshTimer);
    coalRefreshTimer = 0;
  }

  function scheduleCoalRefresh() {
    const targetDate = resolveTargetDate();
    if (!isCoalPending(lastResult) || !targetDate || lastResult.sourceDate !== targetDate ||
        !isRecentSteamDate(targetDate)) {
      clearCoalRefresh();
      return;
    }
    if (coalRefreshDate !== targetDate) {
      clearCoalRefresh();
      coalRefreshDate = targetDate;
      coalRefreshCount = 0;
    }
    if (coalRefreshTimer || coalRefreshCount >= COAL_REFRESH_LIMIT) return;
    coalRefreshTimer = window.setTimeout(() => {
      coalRefreshTimer = 0;
      void refreshCoalRule("timer");
    }, COAL_REFRESH_MS);
  }

  async function refreshCoalRule(reason) {
    const targetDate = resolveTargetDate();
    if (coalRefreshing || activePromise || !isCoalPending(lastResult) ||
        !targetDate || lastResult.sourceDate !== targetDate) return;
    if (reason === "timer" && document.visibilityState === "hidden") {
      scheduleCoalRefresh();
      return;
    }
    coalRefreshing = true;
    coalRefreshCount += 1;
    try {
      const history = await loadStoredSteamResult(targetDate);
      if (activePromise || resolveTargetDate() !== targetDate || !isCoalPending(lastResult)) return;
      if (history?.productionComplete === true && !isCoalPending(history)) {
        const merged = mergeSteamResults(history, lastResult, targetDate) || history;
        commitOisState(merged, isCompleteSteamResult(merged) ? "complete" : "partial");
        dispatchSteamLoaded(lastResult);
        console.log("오전회의 증기 석탄 기준 반영:", coalRuleOf(lastResult));
      }
    } catch (error) {
      console.warn("오전회의 증기 석탄 기준 재확인 실패:", error);
    } finally {
      coalRefreshing = false;
      scheduleCoalRefresh();
    }
  }


function normalizeResult(item, expectedDate) {
    /* MORNING_MEETING_STEAM_SPLIT_NORMALIZE_V14 */
    const raw =
      item?.result && typeof item.result === "object" && !Array.isArray(item.result)
        ? item.result
        : {};

    const sourceDate = text(
      raw.sourceDate || raw.targetDate || item.targetDate || item.target_date
    );
    if (sourceDate && sourceDate !== expectedDate) {
      throw new Error(
        "OIS 증기 조회 날짜가 다릅니다. 요청 " + expectedDate + " / 결과 " + sourceDate
      );
    }

    const readOptionalNumber = (...keys) => {
      for (const key of keys) {
        const candidate = raw?.[key];
        if (candidate === null || candidate === undefined || text(candidate) === "") continue;
        const value = Number(String(candidate).replaceAll(",", ""));
        if (Number.isFinite(value)) return value;
      }
      return null;
    };

    const steamSalesLowPressure = readOptionalNumber("steamSalesLowPressure", "steam_sales_low_pressure");
    const steamSalesHighPressure = readOptionalNumber("steamSalesHighPressure", "steam_sales_high_pressure");
    const steamSales = readOptionalNumber("steamSales", "steam_sales");
    const unitOneProduction = readOptionalNumber("unitOneProduction", "unit_one_production");
    const unitTwoProduction = readOptionalNumber("unitTwoProduction", "unit_two_production");
    const totalProduction = readOptionalNumber("totalProduction", "total_production");

    let productionComplete =
      raw.productionComplete === true ||
      [unitOneProduction, unitTwoProduction, totalProduction].every(value => value !== null);
    let salesComplete =
      raw.salesComplete === true ||
      [steamSalesLowPressure, steamSalesHighPressure, steamSales].every(value => value !== null);

    let productionError = text(raw.productionError || raw.production_error);
    let salesError = text(raw.salesError || raw.sales_error);
    const round3 = value => Math.round(Number(value) * 1000) / 1000;

    if (productionComplete) {
      if ([unitOneProduction, unitTwoProduction, totalProduction].some(value => value === null)) {
        productionComplete = false;
        productionError = productionError || "증기 생산량 일부 값을 확인하지 못했습니다.";
      } else if (Math.abs(round3(unitOneProduction + unitTwoProduction) - round3(totalProduction)) > 0.05) {
        productionComplete = false;
        productionError = productionError || "1호기 + 2호기와 총 증기 생산량이 일치하지 않습니다.";
      }
    }

    if (salesComplete) {
      if ([steamSalesLowPressure, steamSalesHighPressure, steamSales].some(value => value === null)) {
        salesComplete = false;
        salesError = salesError || "증기 판매량 일부 값을 확인하지 못했습니다.";
      } else if (Math.abs(round3(steamSalesLowPressure + steamSalesHighPressure) - round3(steamSales)) > 0.05) {
        salesComplete = false;
        salesError = salesError || "저압 + 고압과 총 증기 판매량이 일치하지 않습니다.";
      }
    }

    if (!productionComplete && !salesComplete) {
      throw new Error(
        [productionError, salesError].filter(Boolean).join(" / ") ||
        "증기 생산량과 판매량을 모두 확인하지 못했습니다."
      );
    }

    const salesRate =
      productionComplete && salesComplete && totalProduction > 0
        ? round3(steamSales / totalProduction * 100)
        : null;

    return {
      targetDate: expectedDate,
      sourceDate: sourceDate || expectedDate,
      steamSalesLowPressure,
      steamSalesHighPressure,
      steamSales,
      unitOneProduction,
      unitTwoProduction,
      totalProduction,
      salesRate,
      productionComplete,
      salesComplete,
      complete: productionComplete && salesComplete,
      productionError,
      salesError,
      productionSource: text(raw.productionSource || raw.production_source),
      salesSource: text(raw.salesSource || raw.sales_source),
      source: text(raw.source) || "OIS",
      requestId: text(item.id),
      steamCoalRule: coalRuleOf(raw)
    };
  }

  /* MORNING_MEETING_STEAM_SAVED_REUSE_V4 */
  function isCompleteSteamResult(result) {
    return Boolean(
      result &&
      result.productionComplete === true &&
      result.salesComplete === true &&
      result.complete === true
    );
  }

  function hasAnyCompleteSteamSide(result) {
    return Boolean(
      result &&
      (result.productionComplete === true || result.salesComplete === true)
    );
  }

  function mergeSteamResults(preferred, fallback, targetDate) {
    const preferredProduction = preferred?.productionComplete === true ? preferred : null;
    const fallbackProduction = fallback?.productionComplete === true ? fallback : null;
    const preferredSales = preferred?.salesComplete === true ? preferred : null;
    const fallbackSales = fallback?.salesComplete === true ? fallback : null;
    const production = preferredProduction || fallbackProduction;
    const sales = preferredSales || fallbackSales;

    if (!production && !sales) return null;

    const round3 = value => Math.round(Number(value) * 1000) / 1000;
    const unitOneProduction = production?.unitOneProduction ?? null;
    const unitTwoProduction = production?.unitTwoProduction ?? null;
    const totalProduction = production?.totalProduction ?? null;
    const steamSalesLowPressure = sales?.steamSalesLowPressure ?? null;
    const steamSalesHighPressure = sales?.steamSalesHighPressure ?? null;
    const steamSales = sales?.steamSales ?? null;
    const productionComplete = Boolean(production);
    const salesComplete = Boolean(sales);
    const complete = productionComplete && salesComplete;

    return {
      targetDate,
      sourceDate: targetDate,
      steamSalesLowPressure,
      steamSalesHighPressure,
      steamSales,
      unitOneProduction,
      unitTwoProduction,
      totalProduction,
      salesRate:
        complete && Number(totalProduction) > 0
          ? round3(Number(steamSales) / Number(totalProduction) * 100)
          : null,
      productionComplete,
      salesComplete,
      complete,
      productionError: productionComplete ? "" : text(preferred?.productionError || fallback?.productionError),
      salesError: salesComplete ? "" : text(preferred?.salesError || fallback?.salesError),
      productionSource: text(production?.productionSource),
      salesSource: text(sales?.salesSource),
      source: complete ? "저장 기록 + OIS" : text(preferred?.source || fallback?.source) || "저장 기록 / OIS",
      requestId: text(preferred?.requestId || fallback?.requestId),
      restoredProduction: Boolean(!preferredProduction && fallbackProduction),
      restoredSales: Boolean(!preferredSales && fallbackSales),
      steamCoalRule: coalRuleOf(production)
    };
  }

  function steamHistoryTimestamp(item) {
    const candidates = [item?.completedAt, item?.updatedAt, item?.createdAt, item?.result?.collectedAt];
    for (const candidate of candidates) {
      const value = Date.parse(String(candidate || ""));
      if (Number.isFinite(value)) return value;
    }
    return 0;
  }

  async function loadStoredSteamResult(targetDate) {
    const url = new URL(API_URL, window.location.origin);
    url.searchParams.set("action", "completed_history");
    url.searchParams.set("startDate", targetDate);
    url.searchParams.set("endDate", targetDate);
    url.searchParams.set("_", String(Date.now()));

    const response = await fetch(url.toString(), {
      method: "GET",
      headers: headers(),
      cache: "no-store"
    });
    const data = await readResponse(response, "저장된 증기 조회 기록을 확인하지 못했습니다.");
    const items = Array.isArray(data.items) ? data.items : [];
    const steamItems = items
      .filter(item => {
        const requestType = text(item?.requestType || item?.sourceRequestType);
        const itemDate = text(item?.targetDate || item?.result?.targetDate || item?.result?.sourceDate);
        const status = text(item?.status).toLowerCase();
        return requestType === "steam_status" && itemDate === targetDate && status === "complete" &&
          item?.result && typeof item.result === "object" && !Array.isArray(item.result);
      })
      .sort((a,b) => steamHistoryTimestamp(b) - steamHistoryTimestamp(a));

    let merged = null;
    for (const item of steamItems) {
      let normalized = null;
      try {
        normalized = normalizeResult(item, targetDate);
      } catch (_) {
        continue;
      }
      merged = mergeSteamResults(merged, normalized, targetDate) || normalized;
      if (isCompleteSteamResult(merged)) break;
    }
    return merged;
  }

  function dispatchSteamLoaded(result) {
    window.__morningMeetingSteamOisProbeLastResult = result;
    document.dispatchEvent(
      new CustomEvent("morningMeetingSteamOisProbeLoaded", { detail: result })
    );
    document.dispatchEvent(
      new CustomEvent("efficiencyMorningMeetingSteamStatusLoaded", { detail: result })
    );
  }

  function formatTon(value) {
    return `${Number(value).toLocaleString("ko-KR", {
      minimumFractionDigits: 0,
      maximumFractionDigits: 3
    })} ton`;
  }

  function setTextIfDifferent(element, value) {
    if (element && element.textContent !== value) element.textContent = value;
  }


function statusText() {
    /* MORNING_MEETING_STEAM_SPLIT_STATUS_V14 */
    if (phase === "loading") return "OIS 조회중";
    if (phase === "complete") return "조회 완료";
    if (phase === "partial") return "OIS 일부 완료";
    if (phase === "error") return "OIS 실패";
    return "OIS 대기";
  }

  /* MORNING_MEETING_STEAM_COMPLETE_BADGE_R8 */
  function applyStatusBadgeState(element) {
    if (!element) return;

    element.classList.add(
      "efficiency-morning-meeting-auto-card__badge"
    );

    element.classList.remove(
      "is-loading",
      "is-complete",
      "is-error"
    );

    if (phase === "loading") {
      element.classList.add("is-loading");
    } else if (phase === "complete") {
      element.classList.add("is-complete");
    } else if (phase === "error") {
      element.classList.add("is-error");
    }
  }

  function hasLegacySavedSteamValues(saved) {
    if (!saved || typeof saved !== "object") return false;
    return Object.keys(VALUE_IDS).some(key => {
      const raw = saved[key];
      if (raw === null || raw === undefined || text(raw) === "") return false;
      const numeric = Number(String(raw).replaceAll(",", ""));
      return Number.isFinite(numeric);
    });
  }

  function legacySavedSteamFallbackOwns(targetDate) {
    if (!targetDate) return false;
    const card = document.getElementById(CARD_ID);
    const dateElement = document.getElementById(DATE_ID);
    const shownDate = dateFromText(dateElement?.textContent);
    if (
      card?.dataset?.legacySavedFallback === "true" &&
      (!shownDate || shownDate === targetDate)
    ) {
      return true;
    }

    const fallback = window.morningMeetingLegacySavedDailyData;
    if (!fallback || typeof fallback.peek !== "function") return false;
    try {
      return hasLegacySavedSteamValues(fallback.peek(targetDate));
    } catch {
      return false;
    }
  }

  function preserveLegacySavedSteamFallback(targetDate) {
    if (!legacySavedSteamFallbackOwns(targetDate)) return false;

    const fallback = window.morningMeetingLegacySavedDailyData;
    try {
      fallback?.render?.(targetDate);
    } catch (error) {
      console.warn("오전회의 증기 기존 저장값 표시 유지 실패:", error);
    }

    const statusElement = document.getElementById(STATUS_ID);
    if (statusElement) {
      statusElement.dataset.steamOisSource = "true";
      statusElement.dataset.steamOisPhase = phase;
    }

    const button = document.getElementById(BUTTON_ID);
    if (button) {
      button.title = phase === "loading"
        ? "OIS 재조회 중 · 기존 저장값 유지"
        : "OIS에서 증기 생산·판매 재조회 · 기존 저장값 유지";
      button.setAttribute("aria-label", button.title);
      button.dataset.steamSource = "ois";
      button.disabled = phase === "loading";
    }

    return true;
  }


function applySourceOwnership() {
    /* MORNING_MEETING_STEAM_SPLIT_RENDER_V14 */
    if (syncing) return;
    syncing = true;
    try {
      const card = document.getElementById(CARD_ID);
      if (!card) return;

      const targetDate = resolveTargetDate();
      if (lastResult && targetDate && lastResult.sourceDate !== targetDate) {
        lastResult = null;
        phase = "idle";
      }
      const selectedDateDeleted = Boolean(
        targetDate && (
          window.isMorningMeetingSelectedDateResetActive?.(targetDate) === true ||
          window.morningMeetingQuerySources?.resetState?.(targetDate)?.active === true
        )
      );
      if (selectedDateDeleted) {
        card.dataset.steamSource = "ois";
        if (targetDate) card.dataset.steamSourceDate = targetDate;
        const dateElement = document.getElementById(DATE_ID);
        setTextIfDifferent(dateElement, targetDate ? targetDate + " · OIS" : "OIS");
        const statusElement = document.getElementById(STATUS_ID);
        if (statusElement) {
          setTextIfDifferent(statusElement, "조회 대기");
          statusElement.classList.remove("is-loading", "is-complete", "is-error");
          statusElement.dataset.steamOisSource = "true";
          statusElement.dataset.steamOisPhase = "idle";
        }
        for (const id of Object.values(VALUE_IDS)) {
          setTextIfDifferent(document.getElementById(id), "-");
        }
        const button = document.getElementById(BUTTON_ID);
        if (button) {
          button.disabled = true;
          button.title = "자료삭제 상태입니다. 전체조회 또는 재조회로 다시 구성해 주세요.";
          button.setAttribute("aria-label", button.title);
        }
        card.title = targetDate + " 자료삭제 상태 · OIS 원본은 삭제되지 않았습니다.";
        renderCoalChips(null);
        return;
      }

      const currentOisOwns = Boolean(
        lastResult && (!targetDate || lastResult.sourceDate === targetDate)
      );
      if (!currentOisOwns) renderCoalChips(null);
      if (!currentOisOwns && preserveLegacySavedSteamFallback(targetDate)) return;

      card.dataset.steamSource = "ois";
      if (targetDate) card.dataset.steamSourceDate = targetDate;
      if (lastResult) {
        card.dataset.steamProductionStatus = lastResult.productionComplete ? "complete" : "error";
        card.dataset.steamSalesStatus = lastResult.salesComplete ? "complete" : "error";
      } else {
        delete card.dataset.steamProductionStatus;
        delete card.dataset.steamSalesStatus;
      }

      const dateElement = document.getElementById(DATE_ID);
      setTextIfDifferent(dateElement, targetDate ? targetDate + " · OIS" : "OIS");

      const statusElement = document.getElementById(STATUS_ID);
      if (statusElement) {
        setTextIfDifferent(statusElement, statusText());
        applyStatusBadgeState(statusElement);
        statusElement.dataset.steamOisSource = "true";
        statusElement.dataset.steamOisPhase = phase;
      }

      const button = document.getElementById(BUTTON_ID);
      if (button) {
        button.title = phase === "partial"
          ? "OIS 일부 조회 완료 · 실패 항목 재조회"
          : "OIS에서 증기 생산량·판매량 재조회";
        button.setAttribute("aria-label", button.title);
        button.dataset.steamSource = "ois";
        button.disabled = phase === "loading";
      }

      const validNumber = value => {
        if (value === null || value === undefined || text(value) === "") return null;
        const numeric = Number(String(value).replaceAll(",", ""));
        return Number.isFinite(numeric) ? numeric : null;
      };
      const salesKeys = new Set([
        "steamSalesLowPressure",
        "steamSalesHighPressure",
        "steamSales"
      ]);
      const productionKeys = new Set([
        "unitOneProduction",
        "unitTwoProduction",
        "totalProduction"
      ]);

      for (const [key, id] of Object.entries(VALUE_IDS)) {
        const element = document.getElementById(id);
        if (!element) continue;

        /* GS_MORNING_CARD_OVERRIDE_V3_STEAM_OWNERSHIP
         * A saved Morning Meeting override owns the visible field until
         * the user explicitly restores the card to the OIS source.
         */
        if (element.dataset?.morningCardOverride === "true") continue;

        const sideReady =
          salesKeys.has(key)
            ? lastResult?.salesComplete === true
            : productionKeys.has(key)
              ? lastResult?.productionComplete === true
              : false;
        const numeric = sideReady ? validNumber(lastResult?.[key]) : null;
        setTextIfDifferent(element, numeric === null ? "-" : formatTon(numeric));
      }

      const coalState = coalChipState(lastResult);
      const salesChip = salesChipState(lastResult);
      renderCoalChips(salesChip ? { ...coalState, chips: { ...coalState?.chips, steamSales: salesChip } } : coalState);
      const errors = [
        text(lastResult?.productionError),
        text(lastResult?.salesError),
        text(coalState?.title)
      ].filter(Boolean);
      card.title = errors.length
        ? errors.join(" / ")
        : (targetDate ? targetDate + " OIS 증기 생산량·판매량 독립 조회" : "OIS 증기 생산량·판매량 독립 조회");
    } finally {
      syncing = false;
    }
  }



  function commitOisState(result, nextPhase, error = null) {
    const state = sharedState();
    const panel = document.getElementById(PANEL_ID);
    const targetDate = resolveTargetDate();
    phase = nextPhase;

    if (result && typeof result === "object") {
      lastResult = {
        ...result,
        requestType: "steam_status",
        sourceRequestType: "steam_status"
      };
      state.steamStatus = { ...lastResult };
      delete state.steamStatusError;
    } else if (nextPhase === "error") {
      lastResult = null;
      state.steamStatusError = error instanceof Error ? error.message : text(error);
    } else if (nextPhase === "loading") {
      lastResult = null;
      delete state.steamStatusError;
    }

    if (panel) {
      panel.dataset.steamStatusStatus = nextPhase;
      if (targetDate) panel.dataset.steamStatusTargetDate = targetDate;
      if (lastResult?.requestId) panel.dataset.steamStatusRequestId = lastResult.requestId;
    }
    applySourceOwnership();
    scheduleCoalRefresh();
  }


function adoptStoredSteamResult(detail) {
    /* MORNING_MEETING_STEAM_SPLIT_ADOPT_V14 */
    const targetDate = resolveTargetDate();
    const sourceType = text(detail?.requestType || detail?.sourceRequestType);
    const sourceDate = text(detail?.sourceDate || detail?.targetDate);
    if (sourceType !== "steam_status" || !targetDate || sourceDate !== targetDate) return false;
    try {
      const normalized = normalizeResult(
        { id: detail?.requestId, targetDate, result: detail },
        targetDate
      );
      commitOisState(normalized, normalized.complete ? "complete" : "partial");
      return true;
    } catch (error) {
      console.warn("저장된 증기 OIS 결과 복원 실패:", error);
      return false;
    }
  }


async function run(button, options = {}) {
    /* MORNING_MEETING_STEAM_SAVED_REUSE_V4 */
    if (activePromise) return await activePromise;

    activePromise = (async () => {
      const targetDate = resolveTargetDate();
      if (!targetDate) {
        throw new Error("오전회의 증기 조회 기준일을 확인하지 못했습니다.");
      }

      const authorization = () => {
        const currentHeaders = headers();
        return text(currentHeaders.Authorization || currentHeaders.authorization);
      };
      const initialAuthorization = authorization();
      const isCurrent = () => resolveTargetDate() === targetDate && authorization() === initialAuthorization;
      const assertCurrent = () => { if (!isCurrent()) throw cancellationError(); };
      if (text(options.targetDate) && text(options.targetDate) !== targetDate) throw cancellationError();

      const forceRefresh = options.forceRefresh === true;
      const ignoreSaved = options.ignoreSaved === true;
      const silent = options.silent === true;
      let stored = null;

      if (!ignoreSaved) {
        const inMemory =
          lastResult && lastResult.sourceDate === targetDate && hasAnyCompleteSteamSide(lastResult)
            ? lastResult
            : sharedState().steamStatus;
        if (inMemory && text(inMemory.sourceDate || inMemory.targetDate) === targetDate) {
          try {
            stored = normalizeResult(
              { id: inMemory.requestId, targetDate, result: inMemory },
              targetDate
            );
          } catch (_) {
            stored = null;
          }
        }

        if (!isCompleteSteamResult(stored) || isCoalPending(stored)) {
          try {
            const history = await loadStoredSteamResult(targetDate);
            assertCurrent();
            stored = isCoalPending(stored) && history?.productionComplete === true && !isCoalPending(history)
              ? (mergeSteamResults(history, stored, targetDate) || history)
              : (mergeSteamResults(stored, history, targetDate) || stored || history);
          } catch (error) {
            console.warn("저장된 증기 조회 기록 확인 실패:", error);
          }
        }

        assertCurrent();

        if (hasAnyCompleteSteamSide(stored)) {
          commitOisState(stored, isCompleteSteamResult(stored) ? "complete" : "partial");
          dispatchSteamLoaded(lastResult);
        }

        if (isCompleteSteamResult(stored) && !forceRefresh) {
          console.log("오전회의 증기 저장 기록 사용 · 신규 OIS 조회 생략:", lastResult);
          return lastResult;
        }
      }

      if (!stored) commitOisState(null, "loading");
      else phase = "loading";
      applySourceOwnership();

      try {
        const id = await createRequest(targetDate, { forceRefresh: true });
        assertCurrent();
        const item = await waitForCompletion(id, targetDate, isCurrent);
        assertCurrent();
        const fresh = normalizeResult(item, targetDate);
        const merged = ignoreSaved
          ? fresh
          : (mergeSteamResults(fresh, stored, targetDate) || fresh);
        const nextPhase = isCompleteSteamResult(merged) ? "complete" : "partial";
        commitOisState(merged, nextPhase);
        dispatchSteamLoaded(lastResult);

        console.log(
          isCompleteSteamResult(merged)
            ? "오전회의 증기 생산량·판매량 조회 완료:"
            : "오전회의 증기 일부 조회 완료 · 저장 기록과 병합:",
          lastResult
        );
        return lastResult;
      } catch (error) {
        if (error?.code === "STEAM_QUERY_CANCELLED" || !isCurrent()) {
          // Do not publish an old result/error or restore old-date fallback
          // over a newly selected date. Release only this run's loading badge.
          const panel = document.getElementById(PANEL_ID);
          if (phase === "loading" && panel?.dataset.steamStatusTargetDate === targetDate) {
            phase = "idle";
            panel.dataset.steamStatusStatus = "idle";
          }
          throw cancellationError();
        }
        if (!ignoreSaved && hasAnyCompleteSteamSide(stored)) {
          const partial = {
            ...stored,
            productionError:
              stored.productionComplete === true
                ? ""
                : (text(stored.productionError) || text(error?.message)),
            salesError:
              stored.salesComplete === true
                ? ""
                : (text(stored.salesError) || text(error?.message)),
            complete: false
          };
          commitOisState(partial, "partial");
          dispatchSteamLoaded(lastResult);
          console.warn("증기 신규 조회 실패 · 저장된 완료 항목 유지:", error);
          if (!silent) {
            window.alert?.(
              "저장된 증기 값은 유지했습니다.\n" +
              (error instanceof Error ? error.message : "미수신 항목 재조회에 실패했습니다.")
            );
          }
          return lastResult;
        }

        commitOisState(null, "error", error);
        console.error("오전회의 증기 생산량·판매량 OIS 조회 실패:", error);
        if (!silent) {
          window.alert?.(
            error instanceof Error
              ? error.message
              : "OIS 증기 생산량·판매량 조회에 실패했습니다."
          );
        }
        throw error;
      } finally {
        if (button) button.disabled = false;
      }
    })();

    try {
      return await activePromise;
    } finally {
      activePromise = null;
      applySourceOwnership();
    }
  }

  function initializeOwnership() {
    const stored = sharedState().steamStatus;
    if (stored) adoptStoredSteamResult(stored);
    applySourceOwnership();
  }
  /* GS_SELECTED_DATE_DELETE_V8_RESET_REPAINT */
  document.addEventListener("morningMeetingResetStateChanged", applySourceOwnership);
  // 카드에서 고치거나 되돌리면 '값 확인' 표시도 맞춘다.
  document.addEventListener("morningMeetingCardOverrideChanged", applySourceOwnership);
  document.addEventListener("morningMeetingCardOverridesLoaded", applySourceOwnership);
  // 혼소율 modules send these on window (cofiring:*) or on document; listen on both.
  const onCofiringChanged = event => {
    const eventDate = text(event?.detail?.targetDate);
    if (eventDate && eventDate !== resolveTargetDate()) return;
    void refreshCoalRule("cofiring");
  };
  for (const eventName of [
    "morningMeetingClosedCofiringChanged",
    "cofiring:closed-history-changed",
    "cofiring:estimate-calculated",
    "cofiring:provisional-inline-updated"
  ]) {
    window.addEventListener(eventName, onCofiringChanged);
    document.addEventListener(eventName, onCofiringChanged);
  }
  document.addEventListener(
    "efficiencyMorningMeetingSteamStatusLoaded",
    event => {
      if (event?.detail === lastResult) return;
      adoptStoredSteamResult(event?.detail);
    }
  );

  document.addEventListener(
    "click",
    event => {
      const target =
        event.target instanceof Element
          ? event.target.closest(`#${BUTTON_ID}`)
          : null;
      if (!target) return;

      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      void run(target, {
        userInitiated: true,
        forceRefresh: true,
        ignoreSaved: false,
        silent: false,
        requireComplete: false
      }).catch(() => {});
    },
    true
  );

  /* MORNING_MEETING_STEAM_DATE_NAV_PINGPONG_FIX_V1_R3
   *
   * Selected-date restore must own the visible saved Steam snapshot without
   * being overwritten again by every text mutation inside the Steam card.
   *
   * Keep source ownership synchronization for:
   * - selected Morning Meeting date attribute changes
   * - Steam target/status date attribute changes
   * - the Steam card itself being inserted/removed/replaced
   *
   * Ignore text/child mutations inside the already-mounted Steam card.
   */
  let sourceOwnershipSyncQueued =
    false;


  function scheduleSourceOwnershipSync() {
    if (
      sourceOwnershipSyncQueued
    ) {
      return;
    }


    sourceOwnershipSyncQueued =
      true;


    const runSync =
      () => {
        sourceOwnershipSyncQueued =
          false;

        applySourceOwnership();
      };


    if (
      typeof window.queueMicrotask ===
        "function"
    ) {
      window.queueMicrotask(
        runSync
      );

      return;
    }


    Promise
      .resolve()
      .then(
        runSync
      );
  }


  function nodeContainsSteamCard(
    node
  ) {
    if (
      !(node instanceof Element)
    ) {
      return false;
    }


    if (
      node.id ===
      CARD_ID
    ) {
      return true;
    }


    return Boolean(
      node.querySelector?.(
        `#${CARD_ID}`
      )
    );
  }


  function mutationTouchesSteamCardStructure(
    mutation
  ) {
    if (
      !mutation ||
      mutation.type !==
        "childList"
    ) {
      return false;
    }


    const currentCard =
      document.getElementById(
        CARD_ID
      );


    /*
      textContent writes inside the mounted card produce childList mutations.
      Those are display updates, not a reason to re-run source ownership.
    */
    if (
      currentCard &&
      mutation.target instanceof Node &&
      currentCard.contains(
        mutation.target
      )
    ) {
      return false;
    }


    const changedNodes = [
      ...mutation.addedNodes,
      ...mutation.removedNodes
    ];


    return changedNodes.some(
      nodeContainsSteamCard
    );
  }


  const observer =
    new MutationObserver(
      mutationList => {
        const shouldSync =
          mutationList.some(
            mutation => {
              if (
                mutation.type ===
                  "attributes"
              ) {
                return true;
              }


              return mutationTouchesSteamCardStructure(
                mutation
              );
            }
          );


        if (
          shouldSync
        ) {
          scheduleSourceOwnershipSync();
        }
      }
    );


  observer.observe(
    document.documentElement,
    {
      childList:
        true,

      subtree:
        true,

      attributes:
        true,

      attributeFilter: [
        "data-morning-meeting-auto-base-date",
        "data-steam-status-target-date"
      ]
    }
  );

  window.getEfficiencyMorningMeetingSteamOisValues = () => {
    const targetDate = resolveTargetDate();
    return lastResult && (!targetDate || lastResult.sourceDate === targetDate)
      ? { ...lastResult }
      : null;
  };
  window.isEfficiencyMorningMeetingSteamOisBusy = () => Boolean(activePromise);

  window.loadEfficiencyMorningMeetingSteamOis = async options => {
    const normalizedOptions = options && typeof options === "object" ? options : {};
    const result = await run(document.getElementById(BUTTON_ID), normalizedOptions);
    if (normalizedOptions.requireComplete === true && !isCompleteSteamResult(result)) {
      throw new Error("증기 생산량·판매량 중 미수신 항목이 남아 있습니다. 저장값은 유지하며 미수신 항목 재조회가 필요합니다.");
    }
    return result;
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initializeOwnership, {
      once: true
    });
  } else {
    initializeOwnership();
  }
})();
