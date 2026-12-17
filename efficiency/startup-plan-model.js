/* STARTUP_PLANS_V1: 기동 커브·유동사 입고 계획 계산(화면과 테스트가 함께 사용). */
(function (root) {
  'use strict';
  const SERIES = Object.freeze([
    Object.freeze({ key: 'output', label: '발전량', unit: 'MW', axis: 'right', color: '#d92d20' }),
    Object.freeze({ key: 'temp', label: 'Cyclone Outlet Temp', unit: '℃', axis: 'left', color: '#e8a400' }),
    Object.freeze({ key: 'load1', label: '#1 Load', unit: '%', axis: 'right', color: '#8a94a6' }),
    Object.freeze({ key: 'load2', label: '#2 Load', unit: '%', axis: 'right', color: '#2f6fdf' })
  ]);
  const HEATING_DEFAULTS = Object.freeze({ pivot: 550, below: 80, above: 100 });
  const LIMITS = Object.freeze({ hourMin: -48, hourMax: 168, maxHours: 120, sandRows: 240, reuseRows: 40 });
  const isFiniteNumber = value => typeof value === 'number' && Number.isFinite(value);

  function newPlan(unit = 'unit2', today = '') {
    return {
      title: '', unit, documentDate: today, baseTime: '', hourFrom: -4, hourTo: 19,
      heating: { ...HEATING_DEFAULTS },
      series: { output: {}, temp: {}, load1: {}, load2: {} },
      events: {}, notes: '',
      sand: { openingStock: null, rows: [], reuse: [] }
    };
  }
  const clone = value => JSON.parse(JSON.stringify(value));

  /* 엑셀에서 붙여 넣은 값도 받는다: "1,234", " 80 ", "-". 빈칸·'-'은 null, 숫자가 아니면 NaN. */
  function parseNumber(text) {
    const value = String(text ?? '').replace(/[,\s]/g, '').replace(/[℃%]|MW|ton$/gi, '');
    if (value === '' || value === '-' || value === '—') return null;
    if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(value)) return Number.NaN;
    const number = Number(value);
    return Number.isFinite(number) && Math.abs(number) <= 100000 ? number : Number.NaN;
  }
  function format(value, digits = 1) {
    if (!isFiniteNumber(value)) return '';
    const rounded = Math.round(value * 10 ** digits) / 10 ** digits;
    return rounded.toLocaleString('ko-KR', { maximumFractionDigits: digits, useGrouping: false });
  }

  function hours(plan) {
    const list = [];
    for (let hour = plan.hourFrom; hour <= plan.hourTo; hour++) list.push(hour);
    return list;
  }
  /* 시각은 입력한 그대로(벽시계 시간)로 계산한다. 시간대 변환을 하지 않는다. */
  function addHours(dateTime, offset) {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(String(dateTime || ''))) return '';
    const time = Date.parse(dateTime + ':00Z');
    if (!Number.isFinite(time)) return '';
    return new Date(time + offset * 3600000).toISOString().slice(0, 16);
  }
  function clock(baseTime, hour) {
    const value = addHours(baseTime, hour);
    if (!value) return { day: '', time: '', value: '' };
    return { day: Number(value.slice(5, 7)) + '/' + Number(value.slice(8, 10)), time: value.slice(11, 16), value };
  }

  const limitFor = (heating, previous) => previous >= heating.pivot ? heating.above : heating.below;
  /* 앞 시간 온도 대비 상승폭이 기준 승온율을 넘는 시간을 찾는다. 앞 시간이 비어 있으면 검사하지 않는다. */
  function rateChecks(plan) {
    const temp = plan.series.temp || {};
    const result = {};
    for (const hour of hours(plan)) {
      const previous = temp[String(hour - 1)], current = temp[String(hour)];
      if (!isFiniteNumber(previous) || !isFiniteNumber(current) || hour - 1 < plan.hourFrom) continue;
      const rise = current - previous, limit = limitFor(plan.heating, previous);
      result[String(hour)] = { rise, limit, over: rise > limit + 1e-9 };
    }
    return result;
  }
  /* 엑셀의 "앞 칸 + 승온율" 수식처럼, 입력된 두 온도 사이의 빈칸을 승온율로 채운다.
     다음 입력 온도를 넘지 않게 맞추고, 뒤에 입력 온도가 없는 빈칸은 채우지 않는다. */
  function fillByRate(plan) {
    const temp = { ...(plan.series.temp || {}) };
    const list = hours(plan);
    let filled = 0;
    for (let index = 0; index < list.length; index++) {
      const key = String(list[index]);
      if (isFiniteNumber(temp[key])) continue;
      const previous = temp[String(list[index] - 1)];
      if (index === 0 || !isFiniteNumber(previous)) continue;
      const nextIndex = list.findIndex((hour, position) => position > index && isFiniteNumber(temp[String(hour)]));
      if (nextIndex < 0) break;
      const target = temp[String(list[nextIndex])];
      const step = limitFor(plan.heating, previous);
      temp[key] = target >= previous ? Math.min(previous + step, target) : Math.max(previous - step, target);
      filled++;
    }
    return { temp, filled };
  }

  /* 유동사 재고: 기초 재고 + 누적 입고 − 누적 사용. 기초 재고가 없으면 재고를 계산하지 않는다. */
  function sandBalance(sand) {
    let stock = isFiniteNumber(sand.openingStock) ? sand.openingStock : null;
    let totalIn = 0, totalUse = 0;
    const rows = (sand.rows || []).map(row => {
      if (isFiniteNumber(row.in)) totalIn += row.in;
      if (isFiniteNumber(row.use)) totalUse += row.use;
      if (stock !== null) stock = stock + (isFiniteNumber(row.in) ? row.in : 0) - (isFiniteNumber(row.use) ? row.use : 0);
      return { ...row, stock };
    });
    return { rows, totalIn, totalUse, closingStock: stock };
  }
  function reuseTotals(reuse) {
    let total = 0, counted = 0;
    const rows = (reuse || []).map(row => {
      const ton = isFiniteNumber(row.count) && isFiniteNumber(row.unitTon) ? row.count * row.unitTon : null;
      if (ton !== null) { total += ton; counted++; }
      return { ...row, ton };
    });
    return { rows, total: counted ? total : null };
  }
  function nextSandTime(plan) {
    const rows = plan.sand.rows || [];
    for (let index = rows.length - 1; index >= 0; index--) {
      if (rows[index].time) return addHours(rows[index].time, 1);
    }
    return plan.baseTime || '';
  }

  /* 축 눈금: 엑셀 양식처럼 둥근 간격(온도 0~900 / 100, 부하·출력 0~300 / 50)을 기본으로 하고
     값이 넘으면 같은 간격으로 늘린다. 음수 값이 있으면 0 아래로 내린다. */
  function scale(values, minimumPeak, steps) {
    const numbers = values.filter(isFiniteNumber);
    const peak = Math.max(minimumPeak, ...numbers);
    const low = Math.min(0, ...numbers);
    const step = steps.find(candidate => (peak - low) / candidate <= 12) || steps[steps.length - 1];
    return { min: Math.floor(low / step) * step, max: Math.ceil(peak / step) * step, step };
  }
  function axes(plan) {
    const left = Object.values(plan.series.temp || {});
    const right = SERIES.filter(item => item.axis === 'right').flatMap(item => Object.values(plan.series[item.key] || {}));
    return { left: scale(left, 900, [100, 200, 500, 1000, 5000, 20000]), right: scale(right, 300, [50, 100, 200, 500, 1000, 5000, 20000]) };
  }
  function ticks(axis) {
    const list = [];
    for (let value = axis.min; value <= axis.max + 1e-9; value += axis.step) list.push(Math.round(value * 1000) / 1000);
    return list;
  }

  /* 저장할 때와 같은 모양으로 정리해 변경 여부를 비교한다. */
  function canonical(plan) {
    const sortHours = object => Object.fromEntries(Object.entries(object || {})
      .filter(([key, value]) => Number(key) >= plan.hourFrom && Number(key) <= plan.hourTo && value !== null && value !== '' && value !== undefined)
      .sort((a, b) => Number(a[0]) - Number(b[0])));
    return {
      title: String(plan.title || '').trim(), unit: plan.unit, documentDate: plan.documentDate || '', baseTime: plan.baseTime || '',
      hourFrom: plan.hourFrom, hourTo: plan.hourTo, heating: { pivot: plan.heating.pivot, below: plan.heating.below, above: plan.heating.above },
      series: Object.fromEntries(SERIES.map(item => [item.key, sortHours(plan.series[item.key])])),
      events: Object.fromEntries(Object.entries(sortHours(plan.events)).map(([key, value]) => [key, String(value).trim()]).filter(([, value]) => value)),
      notes: String(plan.notes || '').trim(),
      sand: {
        openingStock: isFiniteNumber(plan.sand.openingStock) ? plan.sand.openingStock : null,
        rows: (plan.sand.rows || []).map(row => ({ time: row.time || '', in: isFiniteNumber(row.in) ? row.in : null, use: isFiniteNumber(row.use) ? row.use : null, note: String(row.note || '').trim() })),
        reuse: (plan.sand.reuse || []).map(row => ({ label: String(row.label || '').trim(), count: isFiniteNumber(row.count) ? row.count : null, unitTon: isFiniteNumber(row.unitTon) ? row.unitTon : null }))
      }
    };
  }
  const same = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

  root.GSStartupPlanModel = Object.freeze({
    SERIES, HEATING_DEFAULTS, LIMITS, newPlan, clone, parseNumber, format, hours, addHours, clock,
    rateChecks, fillByRate, sandBalance, reuseTotals, nextSandTime, axes, ticks, canonical, same
  });
})(typeof globalThis === 'object' ? globalThis : this);
