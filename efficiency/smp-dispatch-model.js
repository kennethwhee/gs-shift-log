/* SMP economic comparison. Shared by the browser and offline Node tests. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.GSSmpDispatchModel = api;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';
  const DEFAULTS = Object.freeze({ cost: 46.98, fullOutput: 169.9, loadPercent: 60, downMinutes: 50, upMinutes: 60 });
  function validDate(value) {
    return typeof value === 'string' && /^20\d{2}-\d{2}-\d{2}$/.test(value) &&
      Number.isFinite(Date.parse(value + 'T00:00:00Z')) && new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value;
  }
  function shiftDate(date, days) {
    return validDate(date) ? new Date(Date.parse(date + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10) : '';
  }
  function numeric(value) {
    if (value === null || value === undefined || typeof value === 'boolean' || String(value).trim() === '') return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  function parameters(input) {
    const p = Object.fromEntries(Object.keys(DEFAULTS).map(key => [key, numeric(input?.[key])]));
    if (Object.values(p).some(v => v === null)) throw new Error('생산원가와 운전조건을 모두 입력해 주세요.');
    if (p.cost < 0 || p.cost > 10000) throw new Error('생산원가는 0~10,000원/kWh 범위로 입력해 주세요.');
    if (p.fullOutput <= 0 || p.fullOutput > 10000) throw new Error('정상 발전출력은 0 초과, 10,000MW 이하로 입력해 주세요.');
    if (p.loadPercent <= 0 || p.loadPercent >= 100) throw new Error('감발 부하는 0% 초과, 100% 미만으로 입력해 주세요.');
    if (![p.downMinutes, p.upMinutes].every(n => Number.isInteger(n) && n >= 1 && n <= 120)) {
      throw new Error('감발·증발 소요시간은 1~120분의 정수로 입력해 주세요.');
    }
    return p;
  }
  function clock(minute) {
    if (!Number.isInteger(minute) || minute < 0 || minute > 1440) return '—';
    return String(Math.floor(minute / 60)).padStart(2, '0') + ':' + String(minute % 60).padStart(2, '0');
  }
  function calculate(hourly, input) {
    const p = parameters(input);
    if (!Array.isArray(hourly) || hourly.length !== 24) throw new Error('24시간 SMP가 모두 있어야 계산할 수 있습니다.');
    const prices = hourly.map(numeric);
    if (prices.some(v => v === null)) throw new Error('비어 있는 SMP가 있어 계산을 보류합니다.');
    const deltaMW = p.fullOutput * (1 - p.loadPercent / 100);
    const sum = new Float64Array(1441), moment = new Float64Array(1441);
    for (let m = 0; m < 1440; m++) {
      const margin = p.cost - prices[Math.floor(m / 60)];
      sum[m + 1] = sum[m] + margin;
      moment[m + 1] = moment[m] + margin * (m + 0.5);
    }
    // Exact integration of a linear MW ramp against hourly, piecewise constant prices.
    const area = (start, end, slope, intercept) => 1000 / 60 *
      (slope * (moment[end] - moment[start]) + intercept * (sum[end] - sum[start]));
    const blocks = [];
    for (let hour = 0; hour < 24; hour++) {
      if (prices[hour] >= p.cost) continue;
      const first = hour;
      while (hour + 1 < 24 && prices[hour + 1] < p.cost) hour++;
      const start = first * 60, end = (hour + 1) * 60;
      blocks.push({ start, end, minimum: Math.min(...prices.slice(first, hour + 1)),
        theoreticalSavings: deltaMW * 1000 / 60 * (sum[end] - sum[start]), candidates: [], best: null });
    }
    let previous = Array.from({ length: 1441 }, () => ({ savings: 0, plans: [] }));
    for (let index = 0; index < blocks.length; index++) {
      const block = blocks[index], next = previous.slice();
      const earliest = Math.max(0, block.start - p.downMinutes, blocks[index - 1]?.end || 0);
      const latestEnd = blocks[index + 1]?.start ?? 1440;
      for (let downStart = earliest; downStart <= block.start; downStart++) {
        const downEnd = downStart + p.downMinutes;
        const downGain = area(downStart, downEnd, deltaMW / p.downMinutes, -deltaMW * downStart / p.downMinutes);
        for (let upStart = Math.max(block.end - p.upMinutes, downEnd); upStart <= block.end; upStart++) {
          const upEnd = upStart + p.upMinutes;
          if (upEnd > latestEnd) continue;
          const savings = downGain + area(downEnd, upStart, 0, deltaMW) +
            area(upStart, upEnd, -deltaMW / p.upMinutes, deltaMW * upEnd / p.upMinutes);
          const plan = { index, downStart, downEnd, upStart, upEnd, savings,
            transitionLoss: block.theoreticalSavings - savings,
            reducedEnergy: deltaMW * ((p.downMinutes + p.upMinutes) / 2 + upStart - downEnd) / 60 };
          if (!block.best || savings > block.best.savings + 1e-6) block.best = plan;
          if (savings <= 1e-6) continue;
          const savingsTogether = previous[downStart].savings + savings;
          if (savingsTogether > next[upEnd].savings + 1e-6) {
            next[upEnd] = { savings: savingsTogether, plans: [...previous[downStart].plans, plan] };
          }
        }
      }
      // Permit skipping a block and prevent overlapping ramps between adjacent blocks.
      for (let minute = 1; minute <= 1440; minute++) {
        if (next[minute - 1].savings > next[minute].savings + 1e-6) next[minute] = next[minute - 1];
      }
      previous = next;
    }
    const selected = previous[1440];
    return {
      parameters: p, deltaMW, reducedOutput: p.fullOutput - deltaMW,
      belowCostHours: prices.filter(price => price < p.cost).length,
      savings: selected.savings, reducedEnergy: selected.plans.reduce((n, plan) => n + plan.reducedEnergy, 0),
      blocks: blocks.map(({ candidates, ...block }, index) => ({ ...block,
        selected: selected.plans.find(plan => plan.index === index) || null }))
    };
  }
  return { DEFAULTS, validDate, shiftDate, numeric, parameters, calculate, clock };
});
