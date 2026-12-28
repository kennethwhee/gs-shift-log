/* Today's official SMP, shared read cache and economic alert. No operational writes. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) { module.exports = factory(require('./smp-dispatch-model.js')); return; }
  if (root.GSSmpDispatchModel && root.document) root.GSSmpToday = factory(root.GSSmpDispatchModel).install(root);
})(typeof globalThis === 'object' ? globalThis : this, function (M) {
  'use strict';
  const SETTINGS_KEY = 'gs:smp-dispatch:settings:v3';
  const todayKey = (now = Date.now()) => new Date(now + 9 * 3600000).toISOString().slice(0, 10);
  function validateDay(payload, date) {
    const item = payload?.item;
    if (!M.validDate(date) || payload?.ok !== true || payload.date !== date || payload.region !== 'land' ||
      item?.targetDate !== date || !['available', 'partial', 'unpublished'].includes(item.state) ||
      !(item.sourceDate === date || (item.state === 'unpublished' && item.sourceDate === null)) ||
      !Array.isArray(item.hourly) || item.hourly.length !== 24 ||
      item.hourly.some(value => value !== null && (typeof value !== 'number' || !Number.isFinite(value)))) {
      throw new Error('선택한 날짜의 공식 SMP 응답을 확인하지 못했습니다.');
    }
    if (item.state === 'available' && (item.hourly.some(value => value === null) ||
      ![item.maximum, item.minimum, item.weightedAverage].every(value => typeof value === 'number' && Number.isFinite(value)) ||
      Math.abs(item.maximum - Math.max(...item.hourly)) > 0.011 || Math.abs(item.minimum - Math.min(...item.hourly)) > 0.011 ||
      item.weightedAverage < item.minimum - 0.011 || item.weightedAverage > item.maximum + 0.011)) {
      throw new Error('공식 24시간 SMP와 최대·최소·가중평균을 확인하지 못했습니다.');
    }
    return payload;
  }
  function describeToday(payload, date, input) {
    validateDay(payload, date);
    const view = { date, state: payload.item.state, plans: [], savings: 0, parameters: null, error: '' };
    if (view.state !== 'available') return view;
    Object.assign(view, { maximum: payload.item.maximum, minimum: payload.item.minimum, weightedAverage: payload.item.weightedAverage });
    try {
      view.parameters = M.parameters(input);
      const calculation = M.calculate(payload.item.hourly, view.parameters);
      view.plans = calculation.blocks.filter(block => block.selected).map(block => block.selected);
      view.savings = calculation.savings;
    } catch (error) { view.error = error.message; }
    return view;
  }
  /* 끝난 감발은 알림에서 뺀다: 정상출력으로 돌아올 시각이 지나면 그 구간은 더 권하지 않는다. */
  const remainingPlans = (plans, minute) => plans.filter(plan => plan.upEnd > minute);
  const minuteOfDay = (now = Date.now()) => { const time = new Date(now + 9 * 3600000).toISOString(); return Number(time.slice(11, 13)) * 60 + Number(time.slice(14, 16)); };
  function createPriceClient(fetcher, now = Date.now) {
    const cache = new Map(), pending = new Map();
    function read(date, options = {}) {
      if (!M.validDate(date)) return Promise.reject(new Error('SMP 조회 날짜를 확인해 주세요.'));
      if (pending.has(date)) return pending.get(date);
      const cached = cache.get(date);
      if (!options.refresh && cached && now() - cached.at < (cached.payload.item.state === 'available' ? 120000 : 30000)) return Promise.resolve(cached.payload);
      const task = (async () => {
        const response = await fetcher('/api/smp-hourly?date=' + encodeURIComponent(date) + (options.refresh ? '&fresh=1' : ''), {
          method: 'GET', headers: { Accept: 'application/json' }, credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(35000)
        });
        const payload = await response.json();
        if (!response.ok || payload?.ok !== true) throw new Error(payload?.message || '공식 SMP를 불러오지 못했습니다.');
        validateDay(payload, date);
        cache.delete(date); cache.set(date, { payload, at: now() });
        while (cache.size > 4) cache.delete(cache.keys().next().value);
        return payload;
      })().catch(error => { cache.delete(date); throw error; }).finally(() => { pending.delete(date); });
      pending.set(date, task);
      return task;
    }
    return { read };
  }
  function install(root) {
    const document = root.document;
    const client = createPriceClient(root.fetch.bind(root));
    const state = { date: '', payload: null, loadedAt: 0, pending: null, override: undefined, failed: false };
    let strip, alert;
    const $ = id => document.getElementById(id);
    const text = (node, value) => { const next = String(value); if (node && node.textContent !== next) node.textContent = next; };
    const hidden = (node, value) => { if (node && node.hidden !== value) node.hidden = value; };
    const format = (value, digits = 2) => typeof value === 'number' && Number.isFinite(value) ? value.toLocaleString('ko-KR', { minimumFractionDigits: digits, maximumFractionDigits: digits }) : '—';
    const allowed = () => { const shell = $('appShell'); return Boolean(shell && !shell.hidden && shell.getAttribute('aria-hidden') !== 'true' && $('statusView')?.classList.contains('is-active')); };
    function parameters() {
      if (state.override !== undefined) return state.override;
      try { const saved = root.localStorage?.getItem(SETTINGS_KEY); return saved ? M.parameters(JSON.parse(saved)) : M.DEFAULTS; }
      catch (_) { return null; }
    }
    function clearForDate(date) {
      if (state.date === date) return;
      state.date = date; state.payload = null; state.loadedAt = 0; state.failed = false;
      hidden(alert, true);
    }
    function render() {
      if (!strip || !alert) return;
      clearForDate(todayKey());
      text($('smpTodayDate'), state.date.slice(5).replace('-', '.'));
      let view;
      try { if (state.payload) view = describeToday(state.payload, state.date, parameters()); } catch (_) { view = null; }
      for (const [id, key] of [['smpTodayMaximum', 'maximum'], ['smpTodayMinimum', 'minimum'], ['smpTodayAverage', 'weightedAverage']]) text($(id), format(view?.[key]));
      const message = state.failed ? '단가 조회 실패' : !view ? '조회 중' : view.state !== 'available' ? '공식 단가 공개 대기' : view.error ? '운전조건 확인 필요' : '';
      text($('smpTodayState'), message); hidden($('smpTodayState'), !message);
      const plans = remainingPlans(view?.plans || [], minuteOfDay()), savings = plans.reduce((sum, plan) => sum + plan.savings, 0);
      const show = allowed() && view?.state === 'available' && plans.length > 0 && savings > 0;
      if (show) {
        const first = plans[0];
        const title = `금일 감발 검토 ${plans.length}구간`;
        const time = `${M.clock(first.downStart)}~${M.clock(first.upEnd)}${plans.length > 1 ? ` 외 ${plans.length - 1}구간` : ''}`;
        const gain = `예상 이익 ${format(savings, 0)}원`;
        text($('smpTodayMainAlertText'), title); text($('smpTodayMainAlertTime'), time); text($('smpTodayMainAlertGain'), gain);
        const identity = JSON.stringify([state.date, view.parameters, view.plans.map(plan => [plan.downStart, plan.downEnd, plan.upStart, plan.upEnd]), Math.round(view.savings)]);
        if (alert.dataset.mainFloatingIdentity !== identity) alert.dataset.mainFloatingIdentity = identity;
        const label = `${state.date} ${title}, ${time}, ${gain}. 오늘 SMP 감발 검토 열기`;
        if (alert.getAttribute('aria-label') !== label) alert.setAttribute('aria-label', label);
      }
      hidden(alert, !show);
    }
    async function readDay(date, options) {
      let payload;
      try { payload = await client.read(date, options); }
      catch (error) {
        if (date === todayKey() && allowed()) { clearForDate(date); state.payload = null; state.failed = true; state.loadedAt = Date.now(); render(); }
        throw error;
      }
      if (date === todayKey() && allowed()) {
        clearForDate(date); state.payload = payload; state.loadedAt = Date.now(); state.failed = false; render();
      }
      return payload;
    }
    async function refresh(force = false) {
      clearForDate(todayKey());
      if (!allowed()) { hidden(alert, true); return; }
      render();
      if (document.visibilityState === 'hidden' || state.pending || (!force && state.loadedAt && Date.now() - state.loadedAt < 300000)) return;
      const date = state.date;
      const task = readDay(date, { refresh: force }); state.pending = task;
      try { await task; }
      catch (_) { if (date === todayKey() && allowed()) { state.payload = null; state.failed = true; state.loadedAt = Date.now(); render(); } }
      finally { if (state.pending === task) state.pending = null; }
    }
    function openToday() {
      if (typeof root.openEfficiencyTeamModal !== 'function' || typeof root.switchEfficiencyTeamView !== 'function') return;
      root.GSSmpDispatch?.selectDate(todayKey());
      root.openEfficiencyTeamModal();
      root.switchEfficiencyTeamView('smp-dispatch');
    }
    function setConditions(input) {
      try { state.override = M.parameters(input); } catch (_) { state.override = null; }
      render();
    }
    function init() {
      const section = document.querySelector('#statusView .shift-status-section');
      if (!section || $('smpTodaySummary')) return;
      strip = document.createElement('div'); strip.id = 'smpTodaySummary'; strip.className = 'smp-today-summary';
      strip.setAttribute('aria-label', '금일 육지 SMP 최대·최소·가중평균');
      strip.innerHTML = `<div class="smp-today-heading"><span class="smp-today-symbol" aria-hidden="true">SMP</span><strong>금일 SMP</strong><span id="smpTodayDate"></span></div>
        <div class="smp-today-metrics"><span>최대 <strong id="smpTodayMaximum">—</strong></span><span>최소 <strong id="smpTodayMinimum">—</strong></span><span class="smp-today-average">가중평균 <strong id="smpTodayAverage">—</strong></span><small>원/kWh</small></div>
        <span class="smp-today-state" id="smpTodayState" role="status" aria-live="polite">조회 중</span><button type="button" class="smp-today-review">감발 검토</button>`;
      strip.querySelector('button').addEventListener('click', openToday); section.appendChild(strip);
      alert = document.createElement('button'); alert.type = 'button'; alert.id = 'smpTodayMainAlert'; alert.className = 'smp-today-alert is-recommend'; alert.hidden = true;
      alert.innerHTML = `<span class="smp-today-alert-category">SMP 감발 검토</span><strong id="smpTodayMainAlertText"></strong><span class="smp-today-alert-details"><span id="smpTodayMainAlertTime"></span><strong id="smpTodayMainAlertGain"></strong></span><span class="smp-today-sr-only" id="smpTodayMainAlertCount">1</span>`;
      alert.addEventListener('click', openToday);
      const list = $('mainNotificationRailList') || $('mainNotificationRail') || section;
      list.insertBefore(alert, list.firstChild);
      const observer = new MutationObserver(() => { void refresh(); });
      for (const node of [$('appShell'), $('statusView')]) if (node) observer.observe(node, { attributes: true, attributeFilter: ['hidden', 'aria-hidden', 'class'] });
      root.addEventListener('focus', () => { void refresh(); });
      document.addEventListener('visibilitychange', () => { void refresh(); });
      root.addEventListener('storage', event => { if (event.key === SETTINGS_KEY || event.key === null) { state.override = undefined; render(); } });
      root.setInterval(() => { void refresh(); }, 60000);
      void refresh();
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true }); else init();
    return { readDay, openToday, setConditions, refresh };
  }
  return { SETTINGS_KEY, todayKey, minuteOfDay, validateDay, describeToday, remainingPlans, createPriceClient, install };
});
