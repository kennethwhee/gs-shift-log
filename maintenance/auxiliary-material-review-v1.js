/* =========================================================
  AUXILIARY_REVIEW_V1 (2026-12-29) · 부재료 월별 관리 검토 반영 · PC 표만

  1. Slurry 밀도 고정값: 화면을 열 때 서버가 보내는 저장값(fixedDensitySettings)을 읽는다.
     예전에는 저장 버튼을 눌렀을 때만 읽어서 시작일 칸이 오늘 날짜로 보였다.
     값이나 시작일을 바꿔 저장할 때는 무엇이 바뀌는지 확인창으로 묻는다.
  2. 손으로 고친 값(서버 manual_fields_json): 칸 오른쪽 위에 표시하고,
     [다시 조회]·[빠진 날 채우기]가 그 값을 OIS 값으로 바꾸기 전에 묻는다.
  3. 정지일: 그날 SOx 평균이 1ppm 미만인 호기는 정지로 보고 흐리게 + 비고에 'N호기 정지',
     음수는 0으로 표시, 월 평균에서 뺀다.
  4. 월 평균 줄의 Limestone 입고량은 비우고 '월 합계' 줄(입고량·사용량)을 더한다.
  5. 화면 정리: [새로고침](= 월 저장자료 보기) 숨김, [재조회] → [다시 조회],
     '27건' 숨김, 엑셀 등록·기존 엑셀 자료·Slurry 고정값은 [설정]을 눌렀을 때만.

  script.js는 고치지 않고, script.js가 만든 함수(전역)를 감싼다. 엑셀 다운로드 파일은 그대로.
========================================================= */
(function installAuxiliaryReviewV1(root) {
  "use strict";

  const STOP_SOX_PPM = 1;
  const UNITS = [1, 2];
  const UNIT_CLASS = { 1: "is-unit-one", 2: "is-unit-two" };

  /* 표의 칸 class ↔ 자료 이름. 소수 자리는 원래 표와 같다. */
  const FIELDS = [
    { key: "soxPpm", cssClass: "is-sox", label: "SOx", decimals: 2 },
    { key: "limestoneUsageTpd", cssClass: "is-limestone-usage", label: "Limestone 사용량", decimals: 2 },
    { key: "limestoneReceiptTon", cssClass: "is-limestone-receipt", label: "Limestone 입고량", decimals: 2 },
    { key: "limePowderTpd", cssClass: "is-lime-powder", label: "Lime Powder", decimals: 2 },
    { key: "limeSlurryFlowM3h", cssClass: "is-slurry-flow", label: "Lime Slurry 유량", decimals: 3 },
    { key: "limeSlurryDensityKgm3", cssClass: "is-density", label: "Slurry 밀도", decimals: 1 },
    { key: "noxPpm", cssClass: "is-nox", label: "NOx", decimals: 2 },
    { key: "ammoniaM3d", cssClass: "is-ammonia", label: "Ammonia 일사용량", decimals: 3 }
  ];
  const FIELD_BY_KEY = Object.fromEntries(FIELDS.map(field => [field.key, field]));

  const toNumber = value => {
    if (value === null || value === undefined || String(value).trim() === "") return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  };

  /* ---------------- 계산 (화면과 시험이 같이 씀) ---------------- */

  function isStoppedDay(item) {
    const sox = toNumber(item?.soxPpm);
    return sox !== null && sox < STOP_SOX_PPM;
  }

  /* 운전한 날만, 0과 빈칸은 빼고 평균(예전 규칙에서 정지일만 더 뺌) */
  function runningAverage(items, unitNo, key) {
    const values = (Array.isArray(items) ? items : [])
      .filter(item => Number(item?.unitNo) === unitNo && !isStoppedDay(item))
      .map(item => toNumber(item?.[key]))
      .filter(value => value !== null && value !== 0);
    if (values.length < 1) return null;
    return values.reduce((total, value) => total + value, 0) / values.length;
  }

  /* 월 합계: 입고량은 모든 날, 사용량은 음수를 0으로(표에 보이는 값과 같게) */
  function monthTotals(items, unitNo) {
    let receipt = 0, usage = 0, receiptCount = 0, usageCount = 0;
    (Array.isArray(items) ? items : [])
      .filter(item => Number(item?.unitNo) === unitNo)
      .forEach(item => {
        const received = toNumber(item?.limestoneReceiptTon);
        const used = toNumber(item?.limestoneUsageTpd);
        if (received !== null) { receipt += received; receiptCount++; }
        if (used !== null) { usage += Math.max(0, used); usageCount++; }
      });
    return { receipt: receiptCount ? receipt : null, usage: usageCount ? usage : null };
  }

  function stoppedUnits(items, recordDate) {
    return UNITS.filter(unitNo => (Array.isArray(items) ? items : [])
      .some(item => item?.recordDate === recordDate && Number(item?.unitNo) === unitNo && isStoppedDay(item)));
  }

  function manualFieldList(items, dates) {
    const wanted = new Set(dates);
    const list = [];
    (Array.isArray(items) ? items : []).forEach(item => {
      if (!wanted.has(item?.recordDate)) return;
      Object.keys(item?.manualFields || {}).forEach(key => {
        if (FIELD_BY_KEY[key]) list.push({ recordDate: item.recordDate, unitNo: Number(item.unitNo), key, label: FIELD_BY_KEY[key].label, ...item.manualFields[key] });
      });
    });
    return list.sort((a, b) => a.recordDate.localeCompare(b.recordDate) || a.unitNo - b.unitNo);
  }

  function describeManual(list) {
    const groups = new Map();
    list.forEach(entry => {
      const name = `${Number(entry.recordDate.slice(5, 7))}/${Number(entry.recordDate.slice(8, 10))} ${entry.unitNo}호기`;
      groups.set(name, [...(groups.get(name) || []), entry.label]);
    });
    return [...groups].map(([name, labels]) => `${name} ${labels.join(", ")}`).join("\n");
  }

  /* "2026-12-28T15:32:53Z" → "12/29 00:32" (한국 시각) */
  function kstStamp(iso) {
    const time = Date.parse(String(iso || ""));
    if (!Number.isFinite(time)) return "";
    const kst = new Date(time + 9 * 3600000).toISOString();
    return `${Number(kst.slice(5, 7))}/${Number(kst.slice(8, 10))} ${kst.slice(11, 16)}`;
  }

  function formatNumber(value, decimals) {
    if (value === null || value === undefined || !Number.isFinite(Number(value))) return "-";
    return Number(value).toLocaleString("ko-KR", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  }

  function densityChanges(current, next) {
    const changes = [];
    const currentDate = current.find(setting => setting)?.effectiveFrom || "";
    if (currentDate !== next.effectiveFrom) {
      changes.push(`적용 시작일 ${currentDate || "없음"} → ${next.effectiveFrom || "없음"}`);
    }
    UNITS.forEach((unitNo, index) => {
      const before = toNumber(current[index]?.densityKgm3);
      const after = toNumber(next.densities[index]);
      if (before === null || after === null || Math.abs(before - after) > 0.00001) {
        changes.push(`${unitNo}호기 ${before === null ? "없음" : formatNumber(before, 1)} → ${after === null ? "없음" : formatNumber(after, 1)} kg/m³`);
      }
    });
    return changes;
  }

  const model = { STOP_SOX_PPM, kstStamp, isStoppedDay, runningAverage, monthTotals, stoppedUnits, manualFieldList, describeManual, densityChanges, formatNumber };
  root.GSAuxiliaryReviewV1 = model;

  const document = root.document;
  if (!document || typeof root.renderAuxiliaryMaterialHistory !== "function") return;

  const state = () => {
    try { return auxiliaryMaterialHistoryState; } catch { return null; } // eslint-disable-line no-undef
  };
  const items = () => (Array.isArray(state()?.items) ? state().items : []);
  const isEditing = () => {
    try { return auxiliaryMaterialValueEditState?.isEditing === true; } catch { return false; } // eslint-disable-line no-undef
  };

  /* ---------------- 1. 밀도 고정값 읽기 ---------------- */
  const originalReadJson = root.readAuxiliaryMaterialJsonResponse;
  if (typeof originalReadJson === "function") {
    root.readAuxiliaryMaterialJsonResponse = async function readWithDensitySettings(...args) {
      const result = await originalReadJson.apply(this, args);
      if (Array.isArray(result?.fixedDensitySettings) && state()) {
        state().fixedDensitySettings = result.fixedDensitySettings;
      }
      return result;
    };
  }

  /* ---------------- 2~4. 표 다듬기 ---------------- */
  function decorateTable() {
    const body = document.getElementById("auxiliaryMaterialTableBody");
    if (!body) return;
    const all = items();
    const byKey = new Map(all.map(item => [`${item.recordDate}:${Number(item.unitNo)}`, item]));
    const editing = isEditing();

    body.querySelectorAll("tr[data-record-date]").forEach(row => {
      const recordDate = row.dataset.recordDate;
      const stopped = [];
      UNITS.forEach(unitNo => {
        const item = byKey.get(`${recordDate}:${unitNo}`);
        if (!item) return;
        // 입고량은 정지일에도 실제로 들어온 양이라 흐리게 하지 않는다.
        const unitCells = [...row.querySelectorAll(`td.${UNIT_CLASS[unitNo]}:not(.is-limestone-receipt)`)];
        if (isStoppedDay(item)) {
          stopped.push(unitNo);
          unitCells.forEach(cell => {
            cell.classList.add("is-stopped-unit");
            if (editing || cell.querySelector("input")) return;
            const text = cell.textContent.trim();
            if (/^-\d/.test(text)) {
              const decimals = (text.split(".")[1] || "").length;
              cell.textContent = formatNumber(0, decimals);
              cell.title = `${unitNo}호기 정지 중 값 ${text} → 0으로 표시`;
            } else if (!cell.title) {
              cell.title = `${unitNo}호기 정지 (그날 SOx 평균 ${formatNumber(item.soxPpm, 2)} ppm) · 월 평균에서 뺌`;
            }
          });
        }
        Object.entries(item.manualFields || {}).forEach(([key, entry]) => {
          const field = FIELD_BY_KEY[key];
          const cell = field && row.querySelector(`td.${field.cssClass}.${UNIT_CLASS[unitNo]}`);
          if (!cell) return;
          cell.classList.add("is-manual-value");
          const when = kstStamp(entry?.at);
          cell.title = `손으로 고친 값${entry?.by ? ` · ${entry.by}` : ""}${when ? ` ${when}` : ""} · [다시 조회]하면 OIS 값으로 바뀜`;
        });
      });
      row.dataset.stoppedUnits = stopped.join(",");
      const remarks = row.querySelector("td.is-remarks");
      remarks?.querySelectorAll(".aux-stop-tag").forEach(tag => tag.remove());
      if (remarks && stopped.length && !editing && !remarks.querySelector("input, textarea")) {
        if (remarks.textContent.trim() === "-") remarks.textContent = "";
        stopped.forEach(unitNo => {
          const tag = document.createElement("span");
          tag.className = "aux-stop-tag";
          tag.textContent = `${unitNo}호기 정지`;
          remarks.prepend(tag);
        });
      }
    });

    const averageRow = body.querySelector("tr.auxiliary-material-average-row");
    if (!averageRow) return;
    const dateCell = averageRow.querySelector("td.is-date");
    if (dateCell) {
      dateCell.title = `운전한 날만 평균 · 그날 SOx 평균이 ${STOP_SOX_PPM}ppm 미만이면 정지로 보고 뺌 · 0인 값도 뺌`;
    }
    UNITS.forEach(unitNo => {
      FIELDS.forEach(field => {
        const cell = averageRow.querySelector(`td.${field.cssClass}.${UNIT_CLASS[unitNo]}`);
        if (!cell) return;
        if (field.key === "limestoneReceiptTon") {
          cell.innerHTML = '<span class="aux-total-hint">합계 ↓</span>';
          cell.title = "입고량은 평균 대신 아래 월 합계를 봅니다.";
          return;
        }
        cell.innerHTML = `<strong>${formatNumber(runningAverage(all, unitNo, field.key), field.decimals)}</strong>`;
      });
    });

    body.querySelectorAll("tr.aux-total-row").forEach(row => row.remove());
    const totalRow = document.createElement("tr");
    totalRow.className = "auxiliary-material-average-row aux-total-row";
    const cells = ['<td class="is-date" title="Limestone 입고량·사용량을 모두 더한 값(정지일 포함)"><strong>월 합계</strong></td>'];
    UNITS.forEach(unitNo => {
      const totals = monthTotals(all, unitNo);
      FIELDS.forEach(field => {
        const value = field.key === "limestoneReceiptTon" ? totals.receipt
          : field.key === "limestoneUsageTpd" ? totals.usage : undefined;
        cells.push(`<td class="${field.cssClass} ${UNIT_CLASS[unitNo]} auxiliary-material-average-cell">${value === undefined ? "" : `<strong>${formatNumber(value, 2)}</strong>`}</td>`);
      });
    });
    cells.push('<td class="is-remarks"></td>');
    totalRow.innerHTML = cells.join("");
    averageRow.after(totalRow);
  }

  const previousRender = root.renderAuxiliaryMaterialHistory;
  root.renderAuxiliaryMaterialHistory = function renderAuxiliaryHistoryReviewed(...args) {
    const result = previousRender.apply(this, args);
    try { decorateTable(); } catch (error) { console.error("부재료 표 다듬기 실패:", error); }
    return result;
  };

  /* ---------------- 5. 도구줄 ---------------- */
  const REQUERY_ID = "requeryAuxiliaryMaterialOisButton";
  const SETTINGS_ID = "auxiliaryMaterialSettingsToggle";
  const VIEW_OPEN_CLASS = "aux-settings-open";

  function relabelRequery() {
    const button = document.getElementById(REQUERY_ID);
    if (!button) return;
    const text = button.textContent.trim();
    if (text === "[재조회]") button.textContent = "다시 조회";
    else if (/^\[재조회 중/.test(text)) button.textContent = "다시 조회 중…";
    button.title = "OIS 기준일 하루를 OIS에서 다시 받아 저장된 값을 바꿉니다.";
  }

  function ensureToolbar() {
    const view = document.getElementById("efficiencyAuxiliaryMaterialsView");
    const actions = view?.querySelector(".auxiliary-material-pc-action-controls");
    if (!view || !actions) return false;
    relabelRequery();
    const requery = document.getElementById(REQUERY_ID);
    if (requery && requery.dataset.auxReviewObserved !== "true") {
      requery.dataset.auxReviewObserved = "true";
      new MutationObserver(relabelRequery).observe(requery, { childList: true, characterData: true, subtree: true });
    }
    const density = view.querySelector(".auxiliary-material-density-setting");
    if (density && !density.title) {
      density.title = "Slurry 밀도 고정값 (kg/m³) · 적용 시작일 이후 OIS 자료와 Lime Powder 계산에 사용";
    }
    if (!document.getElementById(SETTINGS_ID)) {
      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.id = SETTINGS_ID;
      toggle.setAttribute("aria-expanded", "false");
      toggle.title = "엑셀 등록(2026-08-09까지 옛 자료 옮기기)·Slurry 밀도 고정값";
      toggle.textContent = "설정";
      toggle.addEventListener("click", () => {
        const open = !view.classList.contains(VIEW_OPEN_CLASS);
        view.classList.toggle(VIEW_OPEN_CLASS, open);
        toggle.setAttribute("aria-expanded", String(open));
      });
      const folder = document.getElementById("auxiliaryExcelFolderControls");
      if (folder && folder.parentElement === actions) folder.after(toggle);
      else actions.append(toggle);
    }
    return true;
  }

  const originalSetStatus = root.setAuxiliaryMaterialStatus;
  if (typeof originalSetStatus === "function") {
    root.setAuxiliaryMaterialStatus = function setStatusReviewed(message, ...rest) {
      const text = String(message ?? "").replace(
        /저장자료를 유지한 상태로 OIS 강제 재조회를 시작합니다\./,
        "OIS에서 다시 받는 중입니다. 다 받으면 저장된 값을 새 값으로 바꾸고, 실패하면 지금 값을 그대로 둡니다."
      );
      return originalSetStatus.call(this, text, ...rest);
    };
  }

  /* ---------------- 확인창 (밀도 고정값 · 다시 조회 · 빠진 날 채우기) ---------------- */
  const ask = options => (typeof root.showCompactConfirm === "function"
    ? root.showCompactConfirm({ confirmText: "계속", cancelText: "취소", multiline: true, ...options })
    : Promise.resolve(root.confirm(`${options.title}\n\n${options.message}`)));

  async function manualForDates(dates) {
    const loaded = items();
    const loadedDates = new Set(loaded.map(item => item.recordDate));
    if (dates.every(date => loadedDates.has(date))) return manualFieldList(loaded, dates);
    try {
      const sorted = [...dates].sort();
      const query = new URLSearchParams({ action: "materials_history", startDate: sorted[0], endDate: sorted[sorted.length - 1], _: String(Date.now()) });
      const headers = typeof root.getShiftLogAuthHeaders === "function" ? root.getShiftLogAuthHeaders() : { Accept: "application/json" };
      const response = await root.fetch(`/api/ois-data-requests?${query}`, { method: "GET", headers, cache: "no-store" });
      const result = await response.json();
      return manualFieldList(Array.isArray(result?.items) ? result.items : [], dates);
    } catch {
      return [];
    }
  }

  function missingDatesFromButton(button) {
    // 버튼 제목: "12/20, 12/21 외 3일 · …" → 화면 표의 빠진 날 줄에서 날짜를 읽는다.
    const rows = [...document.querySelectorAll("#auxiliaryMaterialTableBody tr.is-missing-day[data-record-date]")];
    return rows.map(row => row.dataset.recordDate).filter(Boolean);
  }

  async function confirmDensity() {
    const current = UNITS.map(unitNo => (state()?.fixedDensitySettings || []).find(setting => Number(setting?.unitNo) === unitNo) || null);
    const next = {
      effectiveFrom: document.getElementById("auxiliaryMaterialDensityEffectiveDate")?.value || "",
      densities: [
        document.getElementById("auxiliaryMaterialUnitOneFixedDensity")?.value,
        document.getElementById("auxiliaryMaterialUnitTwoFixedDensity")?.value
      ]
    };
    const changes = densityChanges(current, next);
    if (!changes.length) {
      if (typeof root.setAuxiliaryMaterialFixedDensityStatus === "function") {
        root.setAuxiliaryMaterialFixedDensityStatus("바뀐 내용이 없어 저장하지 않았습니다.", "idle");
      }
      return false;
    }
    const later = current[0]?.effectiveFrom && next.effectiveFrom > current[0].effectiveFrom;
    return ask({
      title: "Slurry 밀도 고정값을 바꿀까요?",
      message: `${changes.join("\n")}\n\n시작일부터의 날짜를 OIS에서 다시 받을 때 이 값으로 Lime Powder를 계산합니다. 이미 저장된 값은 그대로입니다.` +
        (later ? `\n시작일을 늦추면 ${current[0].effectiveFrom}~그 전날을 다시 받을 때는 OIS 측정 밀도를 씁니다.` : ""),
      confirmText: "바꾸기"
    });
  }

  async function confirmOverwrite(dates, actionLabel) {
    const list = await manualForDates(dates);
    if (!list.length) return true;
    return ask({
      title: `손으로 고친 값 ${list.length}개가 바뀝니다`,
      message: `${describeManual(list)}\n\n${actionLabel}하면 이 값들이 OIS 값으로 바뀝니다. 계속할까요?`,
      confirmText: actionLabel
    });
  }

  const GUARDED = ["#saveAuxiliaryMaterialFixedDensityButton", `#${REQUERY_ID}`, "#auxiliaryMaterialMissingDaysButton"].join(",");
  document.addEventListener("click", event => {
    const button = event.target?.closest?.(GUARDED);
    if (!button || button.disabled) return;
    if (button.dataset.auxReviewApproved === "true") {
      delete button.dataset.auxReviewApproved;
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    if (button.dataset.auxReviewAsking === "true") return;
    button.dataset.auxReviewAsking = "true";
    (async () => {
      let approved = false;
      if (button.id === "saveAuxiliaryMaterialFixedDensityButton") approved = await confirmDensity();
      else if (button.id === REQUERY_ID) {
        const date = document.getElementById("auxiliaryMaterialQueryDate")?.value || "";
        const periodMode = document.getElementById("auxiliaryMaterialPeriodMode")?.checked;
        approved = periodMode || !/^\d{4}-\d{2}-\d{2}$/.test(date) ? true : await confirmOverwrite([date], "다시 조회");
      } else approved = await confirmOverwrite(missingDatesFromButton(button), "채우기");
      if (approved && !button.disabled) {
        button.dataset.auxReviewApproved = "true";
        button.click();
      }
    })().finally(() => { delete button.dataset.auxReviewAsking; });
  }, true);

  /* ---------------- 시작 ---------------- */
  function start() {
    let tries = 0;
    const timer = root.setInterval(() => {
      if (ensureToolbar() || ++tries > 120) root.clearInterval(timer);
    }, 500);
    ensureToolbar();
    if (document.querySelector("#auxiliaryMaterialTableBody tr[data-record-date]")) decorateTable();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
})(typeof window !== "undefined" ? window : globalThis);
