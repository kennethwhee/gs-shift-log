/* MORNING_BOILER_AUTO_LOAD_V1 (2026-12-29)
 * 오전회의 기준일을 열면 1·2호기 온도가 바로 보이게 한다.
 *   - 저장된 값은 전처럼 morning-meeting-boiler-d1-snapshot-v3.js가 먼저 보여 준다.
 *   - 저장된 값이 없거나 한 호기만 읽힌 날은 그날 N/S 일지를 읽어 채운다. [BO1·BO2 일지 재조회]를 누르지 않아도 된다.
 *     12개가 모두 있으면 기존 저장 기능이 서버에 남겨 다음부터는 바로 나온다.
 *   - 업무내용 기준일과 다른 날짜로 옮겨 읽은 온도는 날짜 표시가 없어 저장되지 않았다. 읽은 날짜를 적어 저장되게 한다.
 *   - N/S 일지는 D/S 일지를 이어받아 시작한다. 이른 새벽에 저장된 온도가 그대로 굳지 않게,
 *     다음 날 낮 12시까지는 열 때마다 일지를 다시 보고 바뀐 값이면 새로 저장한다. 지난 날짜의 저장값은 바꾸지 않는다.
 *     이때 D/S 일지의 온도도 읽어 두어, 아직 D/S 값 그대로면 카드 아래 줄에 알려 준다(morning-meeting-checks-v1.js).
 * 이 사이트에 저장된 일지만 읽는다(회사 PC 조회 아님). 직접 고친 값과 자료삭제한 날은 건드리지 않는다. */
(function installMorningMeetingBoilerAutoLoad(root) {
  'use strict';

  const VERSION = '20261229-v1';
  const VIEW_ID = 'efficiencyMorningMeetingView';
  const PANEL_ID = 'efficiencyMorningMeetingWaterPanel';
  const SETTLE_MS = 350;        // 날짜를 빠르게 넘길 때는 멈춘 날짜만 읽는다
  const SAVED_WAIT_MS = 6000;   // 저장값을 받는 중이면 여기까지 기다린다
  const AGAIN_MS = 30000;       // 같은 날짜를 다시 읽는 간격

  const isTemperature = value => {
    const text = String(value ?? '').replaceAll(',', '').replace(/℃|°C/gi, '').trim();
    return text !== '' && Number.isFinite(Number(text));
  };
  const list = temperatures => ['unitOne', 'unitTwo'].flatMap(unit => {
    const source = temperatures?.[unit];
    return [source?.fbheLeft, source?.fbheRight, ...['A', 'B', 'C', 'D'].map(wall => source?.wallScrew?.[wall])];
  });
  const count = temperatures => list(temperatures).filter(isTemperature).length;
  const same = (left, right) => {
    const a = list(left), b = list(right);
    return a.every((value, index) => isTemperature(value) === isTemperature(b[index]) &&
      (!isTemperature(value) || Number(value) === Number(b[index])));
  };
  const dateOf = temperatures => String(temperatures?.snapshotTargetDate || temperatures?.reportDate || '').trim();
  const belongs = (temperatures, date) => Boolean(temperatures) && (!dateOf(temperatures) || dateOf(temperatures) === date);
  // 그 날짜의 N/S 근무가 끝난 날 낮 12시(한국 시각)까지는 일지가 아직 바뀔 수 있다.
  const stillOpen = (date, now) => now < Date.parse(date + 'T12:00:00+09:00') + 86400000;

  function shouldRead({date, shown, deleted, temperatures, lastReadAt = 0, now}) {
    if (!/^20\d{2}-\d{2}-\d{2}$/.test(date || '') || !shown || deleted || now - lastReadAt < AGAIN_MS) return false;
    if (!belongs(temperatures, date)) return true;
    if (temperatures.userEdited === true) return false;
    return count(temperatures) < 12 || stillOpen(date, now);
  }
  // 이미 12개가 보이면 12개를 모두 읽었을 때만 바꾼다. 아니면 읽은 것이 더 많거나 다를 때 바꾼다.
  function shouldApply(current, next, date) {
    if (!count(next) || (belongs(current, date) && current.userEdited === true)) return false;
    if (!belongs(current, date) || !count(current)) return true;
    return !same(current, next) && count(next) >= count(current);
  }

  if (typeof module === 'object' && module.exports) module.exports = {shouldRead, shouldApply, stillOpen, count};
  if (!root?.document || root.morningMeetingBoilerAutoLoad) return;

  const doc = root.document, lastRead = new Map();
  let timer = 0, waitUntil = 0, reading = false;

  const state = () => root.efficiencyMorningMeetingUploadState || {};
  const saved = () => root.morningMeetingBoilerD1Snapshot;
  const target = () => String(saved()?.targetDate?.() || '');
  const shown = () => {
    const view = doc.getElementById(VIEW_ID);
    return Boolean(view && !doc.hidden && !view.hidden && view.getClientRects().length > 0);
  };
  const deleted = date => root.isMorningMeetingSelectedDateResetActive?.(date) === true ||
    root.morningMeetingQuerySources?.resetState?.(date)?.active === true;
  const manualReading = () => doc.getElementById('reloadEfficiencyMorningMeetingBoilerLogsButton')?.disabled === true;
  const wanted = date => shouldRead({date, shown: shown(), deleted: deleted(date), temperatures: state().boilerTemperatures,
    lastReadAt: lastRead.get(date), now: Date.now()});

  function apply(date, next) {
    state().boilerTemperatures = {...next, snapshotTargetDate: date};
    for (const name of ['renderEfficiencyMorningMeetingBoilerTemperatures', 'renderEfficiencyMorningMeetingAutoPreview',
      'updateEfficiencyMorningMeetingCreateButton']) {
      try { root[name]?.(); } catch (error) { console.warn('오전회의 온도 표시 실패:', name, error); }
    }
    // [BO1·BO2 일지 재조회]와 같은 신호. 저장 기능이 이 신호를 받아 서버에 남긴다.
    doc.dispatchEvent(new CustomEvent('efficiencyMorningMeetingShiftLogsLoaded',
      {detail: {temperatureOnly: true, preserveSelection: true, reportDate: date, automatic: true}}));
  }

  // 아직 바뀔 수 있는 날만. [자료 분석]이 이미 읽어 둔 것이 있으면 다시 읽지 않는다.
  async function readDay(date) {
    if (!stillOpen(date, Date.now()) || !count(state().boilerTemperatures) || !state().shiftPart ||
        state().shiftPart.boilerDay?.reportDate === date) return;
    const day = await root.readEfficiencyMorningMeetingBoilerTemperatures(date, 'DS');
    if (target() !== date || !state().shiftPart || state().shiftPart.boilerDay?.reportDate === date) return;
    state().shiftPart.boilerDay = day;
    root.morningMeetingChecks?.renderBoiler?.();
  }

  async function read(date) {
    reading = true;
    lastRead.set(date, Date.now());
    try {
      const next = await root.readEfficiencyMorningMeetingBoilerTemperatures(date);
      if (target() !== date || deleted(date) || manualReading()) return;
      if (shouldApply(state().boilerTemperatures, next, date)) {
        // 그사이 다른 PC에서 직접 고쳐 저장했을 수 있다. 저장값을 한 번 더 보고, 고친 값이면 그대로 둔다.
        await saved()?.load?.(date);
        if (target() !== date) return;
        if (shouldApply(state().boilerTemperatures, next, date)) apply(date, next);
      }
      await readDay(date).catch(error => console.warn(`오전회의 BO1·BO2 온도 ${date} D/S 일지 읽기 실패:`, error));
    } catch (error) {
      lastRead.delete(date);
      console.warn(`오전회의 BO1·BO2 온도 ${date} 일지 자동 읽기 실패:`, error);
    } finally {
      reading = false;
      if (target() !== date) schedule();
    }
  }

  function check() {
    timer = 0;
    const date = target();
    if (reading || manualReading() || !wanted(date) ||
        typeof root.readEfficiencyMorningMeetingBoilerTemperatures !== 'function') return;
    if (saved()?.state?.().loadingDate === date && Date.now() < waitUntil) { timer = root.setTimeout(check, 150); return; }
    void read(date);
  }

  function schedule() {
    if (timer) root.clearTimeout(timer);
    waitUntil = Date.now() + SAVED_WAIT_MS;
    timer = root.setTimeout(check, SETTLE_MS);
  }

  // [BO1·BO2 일지 재조회]로 읽은 값에도 날짜를 적는다. 저장은 이 신호 뒤 0.2초에 이루어진다.
  function markDate(event) {
    const date = event?.detail?.temperatureOnly === true ? String(event.detail.reportDate || '') : '';
    const temperatures = state().boilerTemperatures;
    if (date && temperatures && !temperatures.snapshotTargetDate && temperatures.reportDate === date) temperatures.snapshotTargetDate = date;
  }

  function initialize() {
    const view = doc.getElementById(VIEW_ID), panel = doc.getElementById(PANEL_ID);
    doc.addEventListener('efficiencyMorningMeetingShiftLogsLoaded', markDate);
    if (panel) new MutationObserver(schedule).observe(panel,
      {attributes: true, attributeFilter: ['data-morning-meeting-auto-base-date']});
    if (view) {
      let was = shown();
      new MutationObserver(() => {
        const now = shown();
        if (now && !was) schedule();
        was = now;
      }).observe(view, {attributes: true, attributeFilter: ['hidden', 'class', 'style', 'aria-hidden']});
    }
    const modal = doc.getElementById('efficiencyTeamModal');
    if (modal) new MutationObserver(() => { if (shown()) schedule(); })
      .observe(modal, {attributes: true, attributeFilter: ['hidden', 'class', 'style', 'aria-hidden', 'open']});
    root.addEventListener('focus', schedule);
    doc.addEventListener('visibilitychange', () => { if (!doc.hidden) schedule(); });
    schedule();
  }

  root.morningMeetingBoilerAutoLoad = Object.freeze({version: VERSION, check: schedule});
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', initialize, {once: true}); else initialize();
})(typeof window === 'object' ? window : null);
