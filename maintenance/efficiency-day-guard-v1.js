/* EFFICIENCY_DAY_GUARD_V1 (2026-12-25)
 * 하루치 OIS 자료(석회석·수처리·Silo·증기·부재료)는 밤 12시가 지나야 나온다.
 * 오늘 날짜로 조회 버튼을 누르면 OIS에 보내기 전에 "어제 자료를 조회할까요?"를 묻는다.
 *   [어제 자료 조회] → 날짜만 어제로 바꾸고, 누른 버튼을 그대로 이어서 실행한다.
 *   [취소]           → 아무것도 하지 않는다.
 * 조회를 스스로 시작하거나 다시 하지 않는다. 사람이 누른 클릭(isTrusted)만 확인한다.
 */
(function installEfficiencyDayGuardV1(global) {
  "use strict";

  const READY_MINUTE = 15;
  const pad = value => String(value).padStart(2, "0");
  const iso = date => [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join("-");
  const isIso = value => /^\d{4}-\d{2}-\d{2}$/.test(String(value || ""));
  const label = value => `${Number(value.slice(5, 7))}/${Number(value.slice(8, 10))}`;

  function shift(value, days) {
    const date = new Date(`${value}T12:00:00`);
    date.setDate(date.getDate() + days);
    return iso(date);
  }

  /* 누른 날짜와 지금 시각으로 무엇을 물을지 정한다. 물을 것이 없으면 null. */
  function question({ start, end, early = false }, now = new Date()) {
    if (!isIso(end)) return null;
    const today = iso(now);
    const yesterday = shift(today, -1);
    if (end >= today) {
      const title = end > today ? `${label(end)}은 아직 오지 않은 날짜입니다` : `오늘(${label(today)}) 자료는 아직 없습니다`;
      const ready = "하루치 값은 밤 12시가 지나야 나옵니다.";
      return isIso(start) && start < today && start !== end
        ? { useDate: yesterday, title, message: `${ready}\n어제까지(${label(start)} ~ ${label(yesterday)})만 조회할까요?`, confirmText: "어제까지 조회" }
        : { useDate: yesterday, title, message: `${ready}\n어제(${label(yesterday)}) 자료를 조회할까요?`, confirmText: "어제 자료 조회" };
    }
    if (early && end === yesterday && now.getHours() === 0 && now.getMinutes() < READY_MINUTE) {
      return {
        useDate: "",
        title: `어제(${label(yesterday)}) 값이 다 안 들어왔을 수 있습니다`,
        message: `보통 밤 12시 ${READY_MINUTE}분쯤 다 들어옵니다.\n지금 조회하면 일부가 빠질 수 있습니다. 그래도 조회할까요?`,
        confirmText: "그래도 조회"
      };
    }
    return null;
  }

  const api = Object.freeze({ version: "20261225-v1", question, shift });
  if (typeof module === "object" && module.exports) { module.exports = api; return; }
  if (!global.document || global.GSEfficiencyDayGuard) return;
  global.GSEfficiencyDayGuard = api;

  const doc = global.document;
  const byId = id => doc.getElementById(id);
  const valueOf = id => String(byId(id)?.value || "").trim();

  function changeDate(id, value) {
    const input = byId(id);
    if (!input) return;
    input.value = value;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }

  /* 오전회의: 자동 수치 기준일. 주말 기간을 쓰는 중이면 기간은 그대로 두고 기준일만 바꾼다. */
  const meeting = early => ({
    early,
    end: () => String(byId("efficiencyMorningMeetingWaterPanel")?.dataset.morningMeetingAutoBaseDate || ""),
    set(value) {
      let weekend = false;
      try { weekend = global.getEfficiencyMorningMeetingWeekendMode?.()?.enabled === true; } catch { weekend = false; }
      if (weekend) global.setEfficiencyMorningMeetingAutoBaseDate?.(value, { load: false });
      else global.setEfficiencyMorningMeetingWorkDate?.(value, { loadAuto: false });
    }
  });
  const isPeriod = () => byId("auxiliaryMaterialPeriodMode")?.checked === true;
  const materials = {
    early: true,
    start: () => isPeriod() ? valueOf("auxiliaryMaterialStartDate") : "",
    end: () => valueOf(isPeriod() ? "auxiliaryMaterialEndDate" : "auxiliaryMaterialQueryDate"),
    set(value) { changeDate(isPeriod() ? "auxiliaryMaterialEndDate" : "auxiliaryMaterialQueryDate", value); }
  };
  const limestone = { end: () => valueOf("limestoneUsageDate"), set: value => changeDate("limestoneUsageDate", value) };

  const GUARDED = {
    morningMeetingAllQueryButton: meeting(true),
    morningMeetingRequeryButton: meeting(true),
    "efficiencyMorningMeetingAutoRetry-water": meeting(false),
    "efficiencyMorningMeetingAutoRetry-limestone": meeting(false),
    "efficiencyMorningMeetingAutoRetry-silo-level": meeting(false),
    efficiencyMorningMeetingAutoSteamRefreshButton: meeting(false),
    loadLimestoneUsageOisButton: limestone,
    queryAuxiliaryMaterialOisButton: materials,
    requeryAuxiliaryMaterialOisButton: materials
  };
  // Silo는 카드가 합쳐져 있어 따로 만든 버튼(id 없음)을 쓴다.
  const specFor = button => GUARDED[button.id] ||
    (button.classList.contains("efficiency-morning-meeting-turbine-silo-merge__query") ? GUARDED["efficiencyMorningMeetingAutoRetry-silo-level"] : null);

  let asking = false;
  async function ask(button, spec, item) {
    asking = true;
    try {
      const approved = await global.showCompactConfirm({
        title: item.title, message: item.message, confirmText: item.confirmText, cancelText: "취소", multiline: true
      });
      if (!approved) return;
      if (item.useDate) {
        spec.set(item.useDate);
        // 날짜가 바뀌며 저장자료를 먼저 읽을 시간을 준다.
        await new Promise(resolve => global.setTimeout(resolve, 300));
      }
      if (button.isConnected && !button.disabled) button.click();
    } finally {
      asking = false;
    }
  }

  // window에서 가장 먼저 받아, 물어보는 동안 원래 조회가 시작되지 않게 한다.
  global.addEventListener("click", event => {
    if (!event.isTrusted) return;
    const button = event.target?.closest?.("button");
    const spec = button && !button.disabled ? specFor(button) : null;
    if (!spec || typeof global.showCompactConfirm !== "function") return;
    const item = question({ start: spec.start?.() || "", end: spec.end(), early: spec.early === true });
    if (!item) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!asking) void ask(button, spec, item);
  }, true);
})(typeof window !== "undefined" ? window : globalThis);
