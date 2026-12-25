/* STARTUP_PLANS_V1: 기동 커브·유동사 입고 계획 계산(화면과 테스트가 함께 사용). */
(function (root) {
  'use strict';
  const SERIES = Object.freeze([
    // 발전량(MW): 출력물처럼 아래에서 올라오는 하늘색 막대(오른쪽 축)
    Object.freeze({ key: 'output', label: '발전량', unit: 'MW', axis: 'right', color: '#9dc3e6', bar: true }),
    Object.freeze({ key: 'temp', label: 'Cyclone Outlet Temp', unit: '℃', axis: 'left', color: '#e8a400' }),
    Object.freeze({ key: 'load1', label: '#1 Load', unit: '%', axis: 'right', color: '#8a94a6' }),
    Object.freeze({ key: 'load2', label: '#2 Load', unit: '%', axis: 'right', color: '#2f6fdf' })
  ]);
  // 승온율 기준: 550℃ 미만 40℃/h, 550℃ 이상 80℃/h (2026-12 #2호기 Start-Up Curve 기준, 계획마다 바꿀 수 있음)
  const HEATING_DEFAULTS = Object.freeze({ pivot: 550, below: 40, above: 80 });
  const LIMITS = Object.freeze({ hourMin: -48, hourMax: 168, maxHours: 120, sandRows: 240, reuseRows: 40, memoChars: 2000, arrows: 12, arrowChars: 60, noteBoxes: 12, noteChars: 800 });
  /* 유동사 입고 계획 메모 칸: 특이사항·문제사항·전달사항 */
  const MEMO_FIELDS = Object.freeze([
    Object.freeze({ key: 'special', label: '특이사항' }),
    Object.freeze({ key: 'issue', label: '문제사항' }),
    Object.freeze({ key: 'handover', label: '전달사항' })
  ]);
  /* 메모 저장 칸: 위 3개 + 기사님 연락처(drivers, 자유 메모) */
  const MEMO_KEYS = Object.freeze(['special', 'issue', 'handover', 'drivers']);
  const emptyMemo = () => ({ special: '', issue: '', handover: '', drivers: '' });
  /* 잠깐 쓰였던 연락처 표(contacts) 값을 메모 글로 옮긴다: "이름 / 업체·차량 / 전화번호 / 메모" 한 줄씩. */
  const contactsText = contacts => (Array.isArray(contacts) ? contacts : [])
    .map(row => ['name', 'company', 'phone', 'note'].map(key => String(row?.[key] || '').trim()).filter(Boolean).join(' / '))
    .filter(Boolean).join('\n');
  const isFiniteNumber = value => typeof value === 'number' && Number.isFinite(value);

  function newPlan(unit = 'unit2', today = '') {
    return {
      title: '', unit, documentDate: today, baseTime: '', hourFrom: -4, hourTo: 19,
      heating: { ...HEATING_DEFAULTS },
      // 개요(번호 붙는 줄). 주요 시점 hour: 보일러 점화·연료 전환·Tie-in(주요 작업 메모에 자동으로 들어감, 연료 전환은 유동사 화살표 기준도)
      overview: '', ignitionHour: null, fuelSwitchHour: null, tieInHour: null,
      // 그래프 화살표(직접 입력): [{ from, to, text }] → 그래프에 <--- text ---> 
      arrows: [],
      series: { output: {}, temp: {}, load1: {}, load2: {} },
      // 참고 사항 노란 상자: [{ hour, text }] — hour를 적으면 그래프의 그 시간 작업 상자 아래에 붙는다. notes는 예전 형식(빈 줄로 나눈 글)
      events: {}, notes: '', noteBoxes: [],
      sand: { openingStock: null, rows: [], reuse: [], memo: emptyMemo() }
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

  /* 표의 hour 칸 목록. 칸을 지우거나 더한 계획은 plan.hours(오름차순 정수, 0 포함)를 쓰고, 아니면 hourFrom~hourTo 전부. */
  function hours(plan) {
    if (Array.isArray(plan.hours) && plan.hours.length) return plan.hours.slice();
    const list = [];
    for (let hour = plan.hourFrom; hour <= plan.hourTo; hour++) list.push(hour);
    return list;
  }
  /* 칸 목록을 정한다: 정렬·중복 제거, hourFrom·hourTo = 처음·끝 칸. 빠진 칸이 없으면 plan.hours는 지운다(예전 형식). */
  function setHours(plan, list) {
    const sorted = [...new Set(list.map(Number).filter(Number.isInteger))].sort((a, b) => a - b);
    plan.hourFrom = sorted[0]; plan.hourTo = sorted[sorted.length - 1];
    if (sorted.length === plan.hourTo - plan.hourFrom + 1) delete plan.hours; else plan.hours = sorted;
    return plan;
  }
  /* hour → 칸 위치(0부터, 소수 가능). 칸 사이 hour는 이웃 두 칸 사이를 나누고, 처음·끝 칸 밖은 1시간 = 1칸.
     그래프는 칸마다 같은 간격으로 그린다(출력물처럼 -12, -5, -1, 0 … 칸이 띄엄띄엄이어도 나란히). */
  function hourIndex(list, hour) {
    if (!list.length) return 0;
    const last = list.length - 1;
    if (hour <= list[0]) return hour - list[0];
    if (hour >= list[last]) return last + (hour - list[last]);
    let index = 0;
    while (list[index + 1] < hour) index++;
    return index + (hour - list[index]) / (list[index + 1] - list[index]);
  }
  /* 칸 index 양옆 어느 쪽이든 칸을 지운 자리(1시간보다 벌어짐)가 있으면 true — 그래프 hour 글자를 남길 칸 */
  const hourGap = (list, index) => (index > 0 && list[index] - list[index - 1] > 1) || (index < list.length - 1 && list[index + 1] - list[index] > 1);
  /* ---------- 표 칸(hour) 지우기·더하기 (기동·정지 공통) ---------- */
  const hasHourData = (plan, hour) => Object.values(plan.series || {}).some(values => isFiniteNumber(values?.[String(hour)]))
    || String(plan.events?.[String(hour)] || '').trim() !== '' || Boolean(plan.clockEdits?.[String(hour)]);
  function dropHourData(plan, hour) {
    for (const values of Object.values(plan.series || {})) if (values) delete values[String(hour)];
    if (plan.events) delete plan.events[String(hour)];
    if (plan.clockEdits) { delete plan.clockEdits[String(hour)]; if (!Object.keys(plan.clockEdits).length) delete plan.clockEdits; }
  }
  /* 칸 하나 지우기. 0시 칸은 지우지 않고, 1hr 이후 칸은 하나 이상 남긴다. 그 칸의 값·작업 메모도 지운다. */
  function removeHour(plan, hour) {
    const list = hours(plan);
    if (!list.includes(hour)) return { ok: false, message: `${hour}hr 칸이 없습니다.` };
    if (hour === 0) return { ok: false, message: '0시 칸은 지울 수 없습니다.' };
    const next = list.filter(item => item !== hour);
    if (!next.some(item => item >= 1)) return { ok: false, message: '1hr 이후 칸이 하나는 있어야 합니다.' };
    dropHourData(plan, hour);
    setHours(plan, next);
    return { ok: true };
  }
  /* 칸 하나 더하기(범위 밖이면 그 hour 칸만 더하고 사이는 비워 둔다). */
  function addHour(plan, hour) {
    const list = hours(plan);
    if (!Number.isInteger(hour) || hour < LIMITS.hourMin || hour > LIMITS.hourMax) return { ok: false, message: `칸은 ${LIMITS.hourMin}~${LIMITS.hourMax} 사이 정수 hour로 더할 수 있습니다.` };
    if (list.includes(hour)) return { ok: false, message: `${hour}hr 칸은 이미 있습니다.` };
    if (list.length >= LIMITS.maxHours) return { ok: false, message: `칸은 최대 ${LIMITS.maxHours}개입니다.` };
    setHours(plan, [...list, hour]);
    return { ok: true };
  }
  /* 값·작업 메모가 하나도 없는 칸을 모두 지운다(0시 칸과 1hr 이후 첫 칸 하나는 남김). 지운 칸 수를 돌려준다. */
  function removeEmptyHours(plan) {
    const list = hours(plan);
    let next = list.filter(hour => hour === 0 || hasHourData(plan, hour));
    if (!next.some(hour => hour >= 1)) next = [...next, list.find(hour => hour >= 1)];
    const removed = list.length - next.length;
    if (removed) setHours(plan, next);
    return removed;
  }
  /* 표시 시간(처음~끝)을 바꿀 때의 칸 목록: 범위 안에서 지운 칸은 그대로 두고, 넓힌 쪽은 한 시간씩 칸을 더한다. */
  function rangeHours(plan, from, to) {
    const list = hours(plan);
    const next = list.filter(hour => hour >= from && hour <= to);
    for (let hour = from; hour < list[0]; hour++) next.push(hour);
    for (let hour = list[list.length - 1] + 1; hour <= to; hour++) next.push(hour);
    return [...new Set(next)].sort((a, b) => a - b);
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

  /* ---------- 표 '일'·'시간' 칸 (기동·정지 공통) ----------
     0시 기준 시각 + hour로 자동 계산하고, 칸에서 직접 고친 값(plan.clockEdits["hour"] = { date: 'YYYY-MM-DD', time: 'HH:MM' })이
     있으면 그 값을 쓴다. 날짜는 날이 바뀌는 칸과 직접 적은 칸에만 보인다(출력물처럼). */
  const dayText = date => Number(date.slice(5, 7)) + '/' + Number(date.slice(8, 10));
  function columnClocks(plan, list = hours(plan)) {
    let previousDate = '';
    return list.map(hour => {
      const auto = clock(plan.baseTime, hour);
      const edit = plan.clockEdits?.[String(hour)] || {};
      const date = edit.date || auto.value.slice(0, 10);
      const showDay = Boolean(date) && (Boolean(edit.date) || date !== previousDate);
      if (date) previousDate = date;
      return { hour, date, day: date ? dayText(date) : '', time: edit.time || auto.time, showDay,
        dayEdited: Boolean(edit.date), timeEdited: Boolean(edit.time), autoDay: auto.day, autoTime: auto.time, autoDate: auto.value.slice(0, 10) };
    });
  }
  /* ---------- 지금 시각 표시(NOW_MARKER_V1, 12-18) ----------
     시각은 모두 한국 벽시계 시각 글자 그대로 계산한다(표·0시 기준 시각과 같은 방식). wall = 한국 시각을 UTC처럼 읽은 ms. */
  const wallMs = (date, time) => /^\d{4}-\d{2}-\d{2}$/.test(String(date || '')) && /^\d{2}:\d{2}$/.test(String(time || '')) ? Date.parse(`${date}T${time}:00Z`) : Number.NaN;
  const nowWall = (now = Date.now()) => now + 9 * 3600000;
  function wallText(wall) {
    const d = new Date(wall), pad = n => String(n).padStart(2, '0');
    return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
  }
  /* 그래프 '지금' 세로선 자리: 표 칸의 날짜·시각(고친 값 그대로) 사이를 시간 비례로 나눈 칸 위치(index, 0부터 소수)와 hour.
     표 처음 칸보다 앞이거나 마지막 칸보다 뒤면 null. column = 지금이 든 칸(그 칸 시각 ≤ 지금 < 다음 칸 시각). */
  function nowColumn(plan, wall, list = hours(plan)) {
    const stamps = columnClocks(plan, list).map(c => wallMs(c.date, c.time));
    if (!Number.isFinite(wall) || stamps.length < 2 || stamps.some(value => !Number.isFinite(value))) return null;
    if (wall < stamps[0] || wall > stamps[stamps.length - 1]) return null;
    for (let index = 0; index < stamps.length - 1; index++) {
      const from = stamps[index], to = stamps[index + 1];
      if (wall < from || wall > to) continue;
      const part = to > from ? (wall - from) / (to - from) : 0;
      const column = wall === to && index + 1 === stamps.length - 1 ? index + 1 : index;
      return { index: index + part, column, hour: list[index] + (list[index + 1] - list[index]) * part, text: wallText(wall) };
    }
    return null;
  }
  /* 유동사 표 '지금' 줄: 날짜·시간이 지금 이하인 마지막 줄. 그 줄부터 다음 줄 시각까지(6시간 넘게 벌어지거나 마지막 줄이면 1시간)만 '지금'. 없으면 -1 */
  function sandNowIndex(sand, wall) {
    const rows = (sand?.rows || []).map((row, index) => ({ index, at: wallMs(row.date, row.clock) })).filter(item => Number.isFinite(item.at));
    let current = null;
    for (const item of rows) if (item.at <= wall && (!current || item.at >= current.at)) current = item;
    if (!current) return -1;
    const next = rows.reduce((min, item) => item.at > current.at ? Math.min(min, item.at) : min, Infinity);
    const end = next - current.at <= 6 * 3600000 ? next : current.at + 3600000;
    return wall < end ? current.index : -1;
  }
  /* 유동사 표 위 '지금' 한 줄(SAND_NOW_LINE_V1): 지금 줄(sandNowIndex)·그 줄 재고, 다음 줄, 다음 입고(입고 > 0, 아직 완료 안 한 줄).
     state: now(지금 줄 있음) · wait(다음 줄을 기다림 — 계획 시작 전이나 줄 사이가 길게 빈 때) · after(마지막 줄 지남). 시각이 있는 줄이 없으면 null. */
  function sandNowInfo(sand, wall) {
    const rows = (sand?.rows || []).map((row, index) => ({ row, index, at: wallMs(row.date, row.clock) })).filter(item => Number.isFinite(item.at)).sort((a, b) => a.at - b.at || a.index - b.index);
    if (!rows.length || !Number.isFinite(wall)) return null;
    const index = sandNowIndex(sand, wall), balance = sandBalance(sand);
    const next = rows.find(item => item.at > wall) || null;
    const delivery = rows.find(item => item.at >= (index >= 0 ? rows.find(r => r.index === index).at : wall) && isFiniteNumber(item.row.in) && item.row.in > 0 && !item.row.done && item.index !== index) || null;
    const pick = item => item ? { index: item.index, at: item.at, wait: (item.at - wall) / 60000, tons: isFiniteNumber(item.row.in) ? item.row.in : null } : null;
    // 다음 입고: 같은 시각의 입고(완료 안 한 것)는 합친다 — 미룬 입고가 다른 입고와 같은 시각에 따로 한 줄로 들어가므로(SAND_DELAY_V1)
    const pickDelivery = item => {
      if (!item) return null;
      const same = rows.filter(other => other.at === item.at && isFiniteNumber(other.row.in) && other.row.in > 0 && !other.row.done && other.index !== index);
      return { ...pick(item), tons: same.reduce((sum, other) => sum + other.row.in, 0), count: same.length };
    };
    if (index >= 0) return { state: 'now', index, at: rows.find(item => item.index === index).at, stock: balance.rows[index]?.stock ?? null, next: pick(next), delivery: pickDelivery(delivery) };
    if (next) return { state: 'wait', next: pick(next), delivery: pickDelivery(delivery) };
    return { state: 'after', last: pick(rows[rows.length - 1]) };
  }
  /* 입고 미루기(SAND_DELAY_V2): 늦어진 입고 줄부터 뒤의 줄 전부(입고·사용 함께, 같은 시각 줄 포함)를 N분 뒤로 — 늦어진 만큼 계획 전체가 밀린다.
     앞 줄·완료 체크한 줄·날짜/시간 없는 줄은 그대로. 고른 줄 비고 끝에 '18:30→20:30 지연'(처음 계획 시각 → 새 시각, 날이 다르면
     '12/20 23:30→12/21 01:30', 당기면 '앞당김')을 남긴다 — 여러 번 미뤄도 처음 시각은 그대로, 제자리면 지움, 60자 안으로 앞 글 줄임.
     앞당기기는 바로 앞 줄 시각 뒤까지만(순서가 뒤바뀌지 않게). 돌려줌 { moved: 옮긴 줄 수, error }
     (V1은 그 입고만 옮기고 사용은 제자리에 둬서 재고가 꼬였음 — 사용자: '미루기하면 전체가 미뤄져야') */
  const SAND_DELAY_TAIL = /\s*(?:·\s*)?(?:(\d{1,2})\/(\d{1,2}) )?(\d{2}):(\d{2})→(?:\d{1,2}\/\d{1,2} )?\d{2}:\d{2} (?:지연|앞당김)$/;
  function sandKind(note) {
    const match = String(note || '').replace(SAND_DELAY_TAIL, '').match(/신사|재이용|재사용/);
    return match ? (match[0] === '재사용' ? '재이용' : match[0]) : '';
  }
  function sandDelayNote(note, from, to) {
    let base = String(note || '').trim(), first = from;
    const match = base.match(SAND_DELAY_TAIL);
    if (match) {
      const day = new Date(from).toISOString();
      const month = match[1] ? Number(match[1]) : Number(day.slice(5, 7)), date = match[2] ? Number(match[2]) : Number(day.slice(8, 10));
      const pad = n => String(n).padStart(2, '0');
      const guess = Date.parse(`${day.slice(0, 4)}-${pad(month)}-${pad(date)}T${match[3]}:${match[4]}:00Z`);
      if (Number.isFinite(guess)) first = guess - from > 180 * 86400000 ? guess - 365 * 86400000 : guess; // 연말 → 연초로 넘어간 경우
      base = base.slice(0, match.index).trim();
    }
    if (first === to) return base;
    const a = new Date(first).toISOString(), b = new Date(to).toISOString(), same = a.slice(0, 10) === b.slice(0, 10);
    const label = text => same ? text.slice(11, 16) : `${Number(text.slice(5, 7))}/${Number(text.slice(8, 10))} ${text.slice(11, 16)}`;
    const tail = `${label(a)}→${label(b)} ${to > first ? '지연' : '앞당김'}`;
    if (!base) return tail;
    return `${base.slice(0, Math.max(0, 60 - tail.length - 3)).trim()} · ${tail}`;
  }
  /* 미루면 함께 옮겨지는 줄(고른 줄 시각 이후, 완료 안 함, 날짜·시간 있음) — 화면 미리보기용 */
  function sandDelayRows(sand, index) {
    const rows = sand?.rows || [], row = rows[index], at = row ? wallMs(row.date, row.clock) : Number.NaN;
    if (!row || row.done || isFiniteNumber(row.actual) || !Number.isFinite(at)) return [];
    return rows.filter(item => { const t = wallMs(item.date, item.clock); return !item.done && !isFiniteNumber(item.actual) && Number.isFinite(t) && t >= at; });
  }
  function delaySandFrom(sand, index, minutes) {
    const rows = sand?.rows, row = Array.isArray(rows) ? rows[index] : null, at = row ? wallMs(row.date, row.clock) : Number.NaN;
    const step = Math.round(minutes);
    if (!row || row.done || !Number.isFinite(at)) return { moved: 0, error: '날짜·시간이 있는(완료 안 한) 줄에서만 미룰 수 있습니다.' };
    if (!Number.isFinite(step) || step === 0) return { moved: 0, error: '옮길 시간을 적어 주세요(예: 2, 1.5, -1).' };
    if (step < 0) {
      const before = rows.reduce((max, item) => { const t = wallMs(item.date, item.clock); return Number.isFinite(t) && t < at ? Math.max(max, t) : max; }, Number.NEGATIVE_INFINITY);
      if (at + step * 60000 <= before) return { moved: 0, error: `바로 앞 줄(${new Date(before).toISOString().slice(11, 16)})보다 앞으로는 당길 수 없습니다.` };
    }
    const targets = sandDelayRows(sand, index);
    targets.forEach(item => {
      const next = new Date(wallMs(item.date, item.clock) + step * 60000).toISOString();
      item.date = next.slice(0, 10); item.clock = next.slice(11, 16);
    });
    row.note = sandDelayNote(row.note, at, at + step * 60000);
    return { moved: targets.length, error: '' };
  }
  /* 유동사 입고 계획 시간 옮기기(SAND_FOLLOW_BASE_V1): 0시 기준 시각을 바꾸면 같은 만큼(분) 옮긴다. 유동사 탭 '시간 옮기기'도 같은 규칙.
     그대로 두는 줄: 맨 위 기초 재고 줄(입고·사용이 처음 나오는 줄보다 위), 입고 완료 체크한 줄, 날짜·시간이 없는 줄. 옮긴 줄 수를 돌려준다. */
  const minutesBetween = (before, after) => {
    const a = Date.parse(`${before}:00Z`), b = Date.parse(`${after}:00Z`);
    return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(String(before || '')) && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(String(after || '')) && Number.isFinite(a) && Number.isFinite(b) ? Math.round((b - a) / 60000) : 0;
  };
  function shiftSandRows(sand, minutes) {
    const rows = sand?.rows || [];
    if (!Number.isFinite(minutes) || minutes === 0) return 0;
    const first = rows.findIndex(row => isFiniteNumber(row.in) || isFiniteNumber(row.use));
    let moved = 0;
    rows.forEach((row, index) => {
      const at = wallMs(row.date, row.clock);
      if (row.done || isFiniteNumber(row.actual) || (first > 0 && index < first) || !Number.isFinite(at)) return; // 완료·실측 줄은 그대로
      const next = new Date(at + minutes * 60000).toISOString();
      row.date = next.slice(0, 10); row.clock = next.slice(11, 16); moved += 1;
    });
    return moved;
  }
  /* 유동사 표를 0시 기준 시각에 묶기(SAND_ANCHOR_V1): sand.anchorTime = 유동사 줄 시간이 맞춰진 0시 기준 시각.
     0시(plan.baseTime)와 다르면 그 차이만큼 옮기고 anchorTime을 0시로 — 계획을 열 때·0시를 바꿀 때 부른다(옮긴 줄 수를 돌려줌).
     anchorTime이 없는 예전 계획(guess): 비고가 '점화'인 줄 = 커브 보일러 점화(0시 + 보일러 점화 hr, 없으면 0hr)로 보고 맞춘다.
     '점화' 줄이 없으면 지금 0시에 맞춰진 것으로 본다. 0시가 비어 있으면 아무것도 안 함(다시 채우면 anchorTime과의 차이만큼). */
  const isBaseTime = value => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(String(value || '')) && Number.isFinite(Date.parse(`${value}:00Z`));
  function sandAnchorGuess(plan) {
    const row = (plan?.sand?.rows || []).find(item => /^(#\d+\s*)?(보일러\s*)?점화/.test(String(item.note || '').trim()) && Number.isFinite(wallMs(item.date, item.clock)));
    if (!row) return '';
    const hours = isFiniteNumber(plan.ignitionHour) ? plan.ignitionHour : 0;
    return new Date(wallMs(row.date, row.clock) - hours * 3600000).toISOString().slice(0, 16);
  }
  function alignSand(plan, { guess = false } = {}) {
    const sand = plan?.sand;
    if (!sand || !isBaseTime(plan.baseTime)) return { minutes: 0, moved: 0 };
    const anchor = isBaseTime(sand.anchorTime) ? sand.anchorTime : (guess && sandAnchorGuess(plan)) || plan.baseTime;
    const minutes = minutesBetween(anchor, plan.baseTime);
    const moved = minutes ? shiftSandRows(sand, minutes) : 0;
    sand.anchorTime = plan.baseTime;
    return { minutes, moved };
  }
  /* 칸 날짜(field 'date', 'YYYY-MM-DD')·시각(field 'time', 'HH:MM') 고치기. 빈 값이면 자동으로 되돌린다.
     시각이 자동 값과 같으면 따로 두지 않는다(0시 기준 시각을 바꾸면 같이 움직이게). */
  function setClockEdit(plan, hour, field, value) {
    const key = String(hour);
    const edits = { ...(plan.clockEdits || {}) };
    const entry = { ...(edits[key] || {}) };
    if (value) entry[field] = value; else delete entry[field];
    if (field === 'time' && value === clock(plan.baseTime, hour).time) delete entry.time;
    if (entry.date || entry.time) edits[key] = entry; else delete edits[key];
    if (Object.keys(edits).length) plan.clockEdits = edits; else delete plan.clockEdits;
  }
  /* 저장 모양: 표에 있는 칸만, hour 순서, 날짜·시각 형식이 맞는 값만 */
  function canonicalClockEdits(plan, shown) {
    const output = {};
    Object.keys(plan.clockEdits || {}).filter(key => shown.has(String(Number(key)))).sort((a, b) => Number(a) - Number(b)).forEach(key => {
      const edit = plan.clockEdits[key] || {};
      const date = /^\d{4}-\d{2}-\d{2}$/.test(String(edit.date || '')) ? edit.date : '';
      const time = /^\d{2}:\d{2}$/.test(String(edit.time || '')) ? edit.time : '';
      if (date || time) output[String(Number(key))] = { ...(date ? { date } : {}), ...(time ? { time } : {}) };
    });
    return Object.keys(output).length ? { clockEdits: output } : {};
  }
  /* 승온율 초과 칸·점 빨간 표시(기본 켬). 끄면 계획에 rateMarks: false로 저장한다. */
  const rateMarksOn = plan => plan.rateMarks !== false;

  /* 시간: 키보드로 "1900" → "19:00", "900" → "09:00", "9" → "09:00", "19:30", "오후 7:00", "7:00 PM".
     빈칸은 null, 알아볼 수 없으면 false. */
  function parseClock(text) {
    let value = String(text ?? '').replace(/\s+/g, '').toUpperCase();
    if (value === '') return null;
    let half = '';
    const marker = /^(오전|오후|AM|PM)|(AM|PM)$/.exec(value);
    if (marker) {
      half = (marker[1] || marker[2]) === '오후' || (marker[1] || marker[2]) === 'PM' ? 'pm' : 'am';
      value = value.replace(/^(오전|오후|AM|PM)|(AM|PM)$/, '');
    }
    let hour, minute;
    let match = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(value);
    if (match) { hour = Number(match[1]); minute = Number(match[2]); }
    else if (/^\d{3,4}$/.test(value)) { const padded = value.padStart(4, '0'); hour = Number(padded.slice(0, 2)); minute = Number(padded.slice(2)); }
    else if (/^\d{1,2}$/.test(value)) { hour = Number(value); minute = 0; }
    else return false;
    if (half) {
      if (hour < 1 || hour > 12) return false;
      hour = half === 'pm' ? (hour % 12) + 12 : hour % 12;
    }
    if (hour > 23 || minute > 59) return false;
    return String(hour).padStart(2, '0') + ':' + String(minute).padStart(2, '0');
  }
  /* 날짜: "2025-12-20", "2025.12.20", "20251220", "12/20/2025", "12/20", "12-20", "1220", "12월 20일".
     연도가 없으면 refYear를 쓴다. 빈칸은 null, 알아볼 수 없으면 false. */
  function parseDateText(text, refYear) {
    const value = String(text ?? '').replace(/\s+/g, '').replace(/\([^)]*\)$/, '').replace(/\.$/, '');
    if (value === '') return null;
    let parts = null;
    let match;
    if ((match = /^(\d{4})[-./](\d{1,2})[-./](\d{1,2})$/.exec(value))) parts = [match[1], match[2], match[3]];
    else if ((match = /^(\d{4})(\d{2})(\d{2})$/.exec(value))) parts = [match[1], match[2], match[3]];
    else if ((match = /^(\d{1,2})[-./](\d{1,2})[-./](\d{4})$/.exec(value))) parts = [match[3], match[1], match[2]];
    else if ((match = /^(\d{1,2})[-./](\d{1,2})$/.exec(value))) parts = [refYear, match[1], match[2]];
    else if ((match = /^(\d{2})(\d{2})$/.exec(value))) parts = [refYear, match[1], match[2]];
    else if ((match = /^(?:(\d{4})년)?(\d{1,2})월(\d{1,2})일?$/.exec(value))) parts = [match[1] || refYear, match[2], match[3]];
    if (!parts || !/^\d{4}$/.test(String(parts[0]))) return false;
    const iso = `${parts[0]}-${String(parts[1]).padStart(2, '0')}-${String(parts[2]).padStart(2, '0')}`;
    const time = Date.parse(iso + 'T00:00:00Z');
    return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === iso ? iso : false;
  }
  /* 엑셀에서 붙여 넣은 일시 한 칸("2025-10-20 21:00", "10/20/2025 9:00 PM"). 시간이 없으면 clock은 ''. */
  function parseDateTimeText(text, refYear) {
    const value = String(text ?? '').trim().replace('T', ' ');
    const space = value.indexOf(' ');
    if (space < 0) { const date = parseDateText(value, refYear); return date ? { date, clock: '' } : null; }
    const date = parseDateText(value.slice(0, space), refYear);
    const clock = parseClock(value.slice(space + 1));
    return date && clock ? { date, clock } : null;
  }
  const joinDateTime = (date, clock) => date && clock ? `${date}T${clock}` : '';
  const splitDateTime = value => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(String(value || ''))
    ? { date: value.slice(0, 10), clock: value.slice(11, 16) } : { date: '', clock: '' };

  /* 승온율 기준(HEATING_ZONE_V2, 12-18): "[below]℃/h 구간 [from]℃ ~ [pivot]℃, 그 외 [above]℃/h".
     구간 시작 온도 heating.from은 고를 수 있음 — 비우면 처음부터 pivot 미만까지(예전 "550℃ 미만 40, 이상 80"과 같음).
     검사는 앞 시간 온도로: from ≤ 앞 온도 < pivot 이면 구간 승온율, 아니면 그 외 승온율. */
  const zoneStart = heating => isFiniteNumber(heating?.from) ? heating.from : null;
  const inHeatingZone = (heating, value) => value < heating.pivot && (zoneStart(heating) === null || value >= heating.from);
  const limitFor = (heating, previous) => inHeatingZone(heating, previous) ? heating.below : heating.above;
  const limitAt = (plan, hour, previous) => limitFor(plan.heating, previous);
  /* 승온율 기준 글(표 안내·그래프 범례·출력 머리): "270~550℃ 40℃/h, 그 외 80℃/h" / 시작 온도가 없으면 "550℃ 미만 40℃/h, 이상 80℃/h" */
  function heatingText(heating) {
    const temp = value => format(value, 0), rate = value => format(value);
    if (rate(heating.below) === rate(heating.above)) return `${rate(heating.below)}℃/h`; // 구간 안팎 승온율이 같으면 한 번만(DESIGN_POLISH_V1): '80℃/h'
    return zoneStart(heating) === null
      ? `${temp(heating.pivot)}℃ 미만 ${rate(heating.below)}℃/h, 이상 ${rate(heating.above)}℃/h`
      : `${temp(heating.from)}~${temp(heating.pivot)}℃ ${rate(heating.below)}℃/h, 그 외 ${rate(heating.above)}℃/h`;
  }
  /* 그래프 음영 "승온: 40℃/h 구간"(점에서 점까지) = 구간 승온율로 검사하는 칸들:
     구간 시작 온도(비우면 처음) 이상에서 오르기 시작한 점부터 구간 끝 온도(pivot)에 닿은 첫 점까지.
     예: 구간 270~550℃, 3hr 270℃ → … → 10hr 550℃ 이면 3hr ~ 10hr(설비운영팀 12-18 출력물과 같음). 시작 온도를 비우면 0hr ~ 10hr.
     아직 끝 온도에 못 미치면 마지막으로 오른 점까지. 오르는 값이 없으면 null. */
  function heatingZone(plan) {
    const heating = plan.heating, start = zoneStart(heating), temp = plan.series.temp || {};
    const recorded = hours(plan).filter(hour => isFiniteNumber(temp[String(hour)]));
    let from = null, to = null;
    for (let index = 1; index < recorded.length; index++) {
      const previous = temp[String(recorded[index - 1])], current = temp[String(recorded[index])];
      if (from === null) {
        if (previous >= heating.pivot) break; // 구간을 찾기 전에 끝 온도를 넘었으면 칠할 곳이 없음
        if (current > previous && (start === null || previous >= start)) from = recorded[index - 1];
        else continue;
      }
      if (current >= heating.pivot) { to = recorded[index]; break; } // 끝 온도에 닿은 점까지
      if (current > previous) to = recorded[index];
    }
    return from === null || to === null || to <= from ? null : { from, to, rate: heating.below };
  }
  /* 앞에 적은 온도 대비 시간당 상승폭이 기준 승온율을 넘는 시간을 찾는다.
     중간이 비어 있으면(1:00 → 8:00) 시간 수로 나눈다. 앞 값이 없으면 검사하지 않는다. */
  function rateChecks(plan) {
    const temp = plan.series.temp || {};
    const result = {};
    let previousHour = null;
    for (const hour of hours(plan)) {
      const current = temp[String(hour)];
      if (!isFiniteNumber(current)) continue;
      if (previousHour !== null) {
        const previous = temp[String(previousHour)], gap = hour - previousHour;
        const rise = (current - previous) / gap, limit = limitAt(plan, hour, previous);
        result[String(hour)] = { rise, gap, limit, over: rise > limit + 1e-9 };
      }
      previousHour = hour;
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
      if (index === 0) continue;
      const previous = temp[String(list[index - 1])]; // 바로 앞 칸(칸을 지웠으면 몇 시간 앞일 수 있음)
      if (!isFiniteNumber(previous)) continue;
      const nextIndex = list.findIndex((hour, position) => position > index && isFiniteNumber(temp[String(hour)]));
      if (nextIndex < 0) break;
      const target = temp[String(list[nextIndex])];
      const step = limitAt(plan, list[index], previous) * (list[index] - list[index - 1]); // 시간당 승온율 × 벌어진 시간
      temp[key] = target >= previous ? Math.min(previous + step, target) : Math.max(previous - step, target);
      filled++;
    }
    return { temp, filled };
  }
  /* 유동사 투입량 화살표: 유동사 입고 계획의 '사용'을 0시 기준 시각에 맞춰 hour로 바꿔 더한다.
     - 연료 전환 전: 연료 전환 hour까지 사용 합계 / - 총 투입량: 전체 사용 합계. 0시 기준 시각·날짜·시간이 없으면 계산하지 않는다. */
  function sandMarks(plan) {
    if (!plan.baseTime || !plan.sand) return [];
    const base = Date.parse(plan.baseTime + ':00Z');
    const used = sandBalance(plan.sand).rows.filter(row => row.date && row.clock && isFiniteNumber(row.used) && row.used > 0) // 실측 줄은 계산한 투입(SAND_ACTUAL_V1)
      .map(row => ({ hour: (Date.parse(`${row.date}T${row.clock}:00Z`) - base) / 3600000, use: row.used }))
      .filter(row => Number.isFinite(row.hour)).sort((a, b) => a.hour - b.hour);
    if (!used.length) return [];
    const from = used[0].hour, round = value => Math.round(value * 1000) / 1000;
    const marks = [];
    if (isFiniteNumber(plan.fuelSwitchHour)) {
      const before = used.filter(row => row.hour <= plan.fuelSwitchHour).reduce((sum, row) => sum + row.use, 0);
      if (before > 0) marks.push({ key: 'beforeSwitch', label: '연료 전환 전 유동사 투입량', from, to: plan.fuelSwitchHour, tons: round(before) });
    }
    marks.push({ key: 'total', label: '유동사 총 투입량', from, to: used[used.length - 1].hour, tons: round(used.reduce((sum, row) => sum + row.use, 0)) });
    return marks;
  }

  /* 기동 주요 시점(위쪽 칸): 적은 hour의 '주요 작업 메모'에 자동으로 들어간다(따로 적지 않아도 됨).
     같은 hour에 같은 뜻의 메모(예: '#2 보일러 점화', '보일러 연료 전환', 'Tie-in')를 이미 적었으면 자동 글자는 빼서 겹치지 않게 한다. */
  const MILESTONES = Object.freeze([
    Object.freeze({ key: 'ignitionHour', name: '보일러 점화', label: unit => `#${unit} 보일러 점화`, keyword: '점화' }),
    Object.freeze({ key: 'fuelSwitchHour', name: '연료 전환', label: () => '보일러 연료 전환', keyword: '연료전환' }),
    Object.freeze({ key: 'tieInHour', name: 'Tie-in', label: () => 'Tie-in', keyword: 'tiein' })
  ]);
  const squash = text => String(text || '').toLowerCase().replace(/[\s\-_.·]/g, '');
  /* hour → 자동으로 들어가는 글자 목록 */
  function milestoneLabels(plan) {
    const unit = plan.unit === 'unit1' ? 1 : 2, labels = new Map();
    for (const item of MILESTONES) {
      const hour = plan[item.key];
      if (!isFiniteNumber(hour)) continue;
      labels.set(hour, [...(labels.get(hour) || []), { label: item.label(unit), keyword: item.keyword }]);
    }
    return labels;
  }
  /* 그래프·인쇄에 쓰는 주요 작업: 직접 적은 메모 + 주요 시점(자동). hour 순서 [{hour, text, auto, typed}] */
  function eventEntries(plan) {
    const auto = milestoneLabels(plan), typed = new Map();
    for (const [key, value] of Object.entries(plan.events || {})) {
      const text = String(value || '').trim();
      if (text) typed.set(Number(key), text);
    }
    return [...new Set([...typed.keys(), ...auto.keys()])].sort((a, b) => a - b).map(hour => {
      const own = typed.get(hour) || '';
      const labels = (auto.get(hour) || []).filter(item => !squash(own).includes(item.keyword)).map(item => item.label);
      return { hour, text: [...labels, own].filter(Boolean).join(' · '), auto: labels, typed: own };
    }).filter(entry => entry.text);
  }

  /* 그래프 화살표 색(ARROW_COLOR_V1, 기동·정지 공통): 줄마다 color(아래 key, 기본은 칸 없음)와 fill(true면 시작~끝 hr를 연한 색으로 칠함).
     실제 색은 CSS(.is-red 등)에 있고, 서버도 같은 key만 받는다(functions/api/startup-plans.js ARROW_COLOR_KEYS). */
  const ARROW_COLORS = Object.freeze([{ key: '', name: '기본' }, { key: 'red', name: '빨강' }, { key: 'orange', name: '주황' },
    { key: 'green', name: '초록' }, { key: 'blue', name: '파랑' }, { key: 'purple', name: '보라' }]);
  const arrowColor = value => typeof value === 'string' && value && ARROW_COLORS.some(item => item.key === value) ? value : '';
  /* 저장 모양: 예전과 같게 from·to·text, 색을 고른 줄만 color, 칠한 줄만 fill: true */
  const arrowRow = (from, to, text, row) => ({ from, to, text, ...(arrowColor(row.color) ? { color: row.color } : {}), ...(row.fill === true ? { fill: true } : {}) });
  /* 그래프 화살표(직접 입력): 시작·끝 hour가 모두 있고 서로 다른 줄만, 왼쪽→오른쪽 순서로. */
  function customArrows(plan) {
    return (plan.arrows || []).filter(row => isFiniteNumber(row.from) && isFiniteNumber(row.to) && row.from !== row.to)
      .map(row => ({ from: Math.min(row.from, row.to), to: Math.max(row.from, row.to), text: String(row.text || '').trim(), color: arrowColor(row.color), fill: row.fill === true }));
  }

  /* 참고 사항 노란 상자(REF_BOXES_V1): [{ hour, text }]. hour를 적으면 그래프에서 그 시간 작업 상자 아래에 붙인다(출력물처럼).
     hour가 없거나 표시 범위 밖이면 출력물 아래 '참고 사항'에 나온다. 예전 '참고 사항'(빈 줄로 나눈 글)은 hour 없는 상자로 옮긴다. */
  const notesToBoxes = text => String(text || '').split(/\n\s*\n/).map(part => part.trim()).filter(Boolean).map(part => ({ hour: null, text: part }));
  function notePlacement(plan) {
    const list = hours(plan), first = list[0], last = list[list.length - 1];
    const boxes = (plan.noteBoxes || []).map(box => ({ hour: isFiniteNumber(box?.hour) ? box.hour : null, text: String(box?.text || '').trim() })).filter(box => box.text);
    const placed = box => box.hour !== null && box.hour >= first && box.hour <= last;
    return { anchored: boxes.filter(placed).sort((a, b) => a.hour - b.hour), loose: [...boxes.filter(box => !placed(box)), ...notesToBoxes(plan.notes)] };
  }

  /* 유동사 재고: 기초 재고 + 누적 입고 − 누적 사용. 기초 재고가 없으면 재고를 계산하지 않는다. */
  /* 재고 Balance: 재고 = 앞 줄 재고 + 입고 − 사용(위에서부터 누적, 맨 앞은 기초 재고).
     실측 재고(SAND_ACTUAL_V1, 사용자 12-20 22:37 '재고는 실제 bed material 재고를 쓰고, 입고 톤수랑 계산하면 총 sand 투입량을'):
     줄에 actual(실제 Bed Material 재고, ton)을 적으면 그 줄 재고 = 실측값, 그 줄 사용(투입) = 앞 줄 재고 + 입고 − 실측 재고
     (적어 둔 계획 사용은 그대로 보관만 — 실측을 지우면 다시 씀). 아래 줄은 실측값에서 이어서 계산한다.
     rows: { ...row, stock(그 줄 재고), used(계산에 쓴 사용), measured(실측 줄) }, totalUse = used 합.
     actual(실측이 있을 때): 마지막 실측 줄까지 { index, stock, injected(총 투입 = 기초 재고 + 입고 − 실측 재고 = 그 줄까지 used 합), totalIn(그 줄까지 입고),
     opening(기초 재고 — 없으면 첫 실측 줄부터 셈, from = 첫 실측 줄 번호) } */
  function sandBalance(sand) {
    const opening = isFiniteNumber(sand.openingStock) ? sand.openingStock : null;
    let stock = opening, totalIn = 0, totalUse = 0, first = -1, last = -1;
    const rows = (sand.rows || []).map((row, index) => {
      const incoming = isFiniteNumber(row.in) ? row.in : 0, measured = isFiniteNumber(row.actual);
      if (isFiniteNumber(row.in)) totalIn += row.in;
      let used = isFiniteNumber(row.use) ? row.use : null;
      if (measured) {
        used = stock === null ? null : Math.round((stock + incoming - row.actual) * 1000) / 1000;
        stock = row.actual;
        if (first < 0) first = index;
        last = index;
      } else if (stock !== null) stock = stock + incoming - (used ?? 0);
      if (used !== null) totalUse += used;
      return { ...row, stock, used, measured };
    });
    let actual = null;
    if (last >= 0 && (opening !== null || first < last)) {
      const from = opening !== null ? 0 : first + 1, part = rows.slice(from, last + 1);
      const sum = key => Math.round(part.reduce((total, row) => total + (isFiniteNumber(row[key]) ? row[key] : 0), 0) * 1000) / 1000;
      actual = { index: last, stock: rows[last].stock, injected: sum('used'), totalIn: sum('in'), opening, from: opening !== null ? -1 : first };
    }
    return { rows, totalIn, totalUse, closingStock: stock, actual, lastMeasured: last };
  }
  /* 실측 뒤 줄 비우기(SAND_FUTURE_BLANK_V1, 사용자 12-21 02:23 '완료·지나간 시간 이후의 사용·재고 값은 미리 넣어 두지 않아도 됨 — 오히려 헷갈림'):
     실측 줄이 하나라도 있으면 마지막 실측 줄 아래 줄은 사용·재고를 보여 주지 않는다(입고·비고·완료 체크는 그대로, 재고 칸에 실측을 적는 것은 됨).
     적어 둔 계획 사용(use)은 지우지 않고 보관 — 실측을 지우거나 복사해서 새로 하면(실측이 지워짐) 다시 보이고 계산에 쓰인다(다음 기동 계획 틀).
     합계: 사용 = 마지막 실측 줄까지 보이는 사용 합, 재고 = 마지막 실측 재고. 실측이 없으면 예전 그대로(계획 사용·예상 재고).
     돌려줌 { cut(이 줄 번호까지 보임, 실측 없으면 null), use, stock, row(마지막 실측 줄) } */
  function sandShown(balance) {
    const last = Number.isInteger(balance?.lastMeasured) ? balance.lastMeasured : -1;
    if (last < 0) return { cut: null, use: balance?.totalUse ?? 0, stock: balance?.closingStock ?? null, row: null };
    const use = Math.round(balance.rows.slice(0, last + 1).reduce((sum, row) => sum + (isFiniteNumber(row.used) ? row.used : 0), 0) * 1000) / 1000;
    return { cut: last, use, stock: balance.rows[last].stock, row: balance.rows[last] };
  }
  /* 운영정보 Bed Material 재고(BED_MATERIAL_AUTO_V1, 사용자 12-20 22:50 'Bed material 재고를 운영정보에서 자동으로'):
     OIS LOG SHEET B/M M/U BIN WEIGHT(1호기 103HDB01CW201XQ01, 2호기 203HDB01CW201XQ01)의 1시간 값으로 지난 줄의 실측 재고(actual)를 채운다.
     채우는 줄: 날짜·시간이 있고 실측이 비어 있는 줄. 입고(> 0) 줄은 완료 체크한 줄만 — 하역 중이면 무게가 덜 올라가 있다.
       맨 위 기초 재고 줄(입고·사용이 처음 나오는 줄보다 위, 시간 옮기기와 같은 규칙)은 기초 재고 칸이 맡으므로 건너뛴다.
     쓰는 정시: 입고 줄 = 줄 시각 다음 정시(13:00 입고 → 14:00, 12:30 → 13:00: 입고가 들어간 뒤 값),
       입고 없는 줄 = 줄 시각 이후 첫 정시(12:00 → 12:00, 12:30 → 13:00).
     정시 값은 약 15분 뒤 OIS에 들어오므로 '정시 + readyMinutes'가 지금(wall) 이전인 줄만.
     OIS는 하루를 1~24시(24시 = 다음날 0시)로 주므로 조회 날짜 = 정시 1시간 전의 날짜(12/21 00:00 → 12/20의 24시).
     돌려줌 [{ index, sampleAt(정시, wall ms), at('YYYY-MM-DDTHH:MM'), date(OIS 조회 날짜), hour(1~24), delivery }] */
  const BED_MATERIAL_TAGS = Object.freeze({ unit1: '103HDB01CW201XQ01', unit2: '203HDB01CW201XQ01' });
  function bedMaterialTargets(sand, wall, readyMinutes = 15) {
    const HOUR = 3600000, list = [], rows = sand?.rows || [];
    if (!Number.isFinite(wall)) return list;
    const first = rows.findIndex(row => isFiniteNumber(row.in) || isFiniteNumber(row.use));
    rows.forEach((row, index) => {
      const at = wallMs(row.date, row.clock);
      if (!Number.isFinite(at) || isFiniteNumber(row.actual) || (first > 0 && index < first)) return;
      const delivery = isFiniteNumber(row.in) && row.in > 0;
      if (delivery && !row.done) return;
      const sampleAt = delivery ? Math.floor(at / HOUR) * HOUR + HOUR : Math.ceil(at / HOUR) * HOUR;
      if (sampleAt + readyMinutes * 60000 > wall) return;
      list.push({ index, sampleAt, at: new Date(sampleAt).toISOString().slice(0, 16), date: new Date(sampleAt - HOUR).toISOString().slice(0, 10),
        hour: new Date(sampleAt).getUTCHours() || 24, delivery });
    });
    return list;
  }
  /* OIS 결과(서버가 확인한 { units: [{ unitNo, samples: [{ hour, levelTon }] }] }, 날짜별)에서 그 호기 값 표: 'YYYY-MM-DD|hour' → ton */
  function bedMaterialValues(results, unit) {
    const unitNo = unit === 'unit1' ? 1 : 2, values = new Map();
    for (const result of results || []) {
      const day = String(result?.targetDate || '');
      const found = (Array.isArray(result?.units) ? result.units : []).find(item => Number(item?.unitNo) === unitNo);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !found || String(found.tagNumber || found.tag || '').toUpperCase() !== BED_MATERIAL_TAGS[unit === 'unit1' ? 'unit1' : 'unit2']) continue;
      for (const sample of Array.isArray(found.samples) ? found.samples : []) {
        const hour = Number(sample?.hour);
        if (Number.isInteger(hour) && hour >= 1 && hour <= 24 && isFiniteNumber(sample.levelTon)) values.set(`${day}|${hour}`, sample.levelTon);
      }
    }
    return values;
  }
  /* 채우기: 지금 다시 고른 대상 줄(그사이 적은 칸·바뀐 줄은 대상에서 빠짐)에 값이 있으면 actual = 소수 1자리(영점 흔들림 −5 ~ 0은 0), actualAt = 그 정시.
     돌려줌 { filled: [{ index, value, at }], missing: [{ index, at }](그 정시 값이 OIS에 없음), pending: [{ index, at, date }](그 날짜를 아직 안 받음) } */
  function fillBedMaterial(sand, wall, values, fetchedDates) {
    const fetched = new Set(fetchedDates || []), filled = [], missing = [], pending = [];
    for (const target of bedMaterialTargets(sand, wall)) {
      if (!fetched.has(target.date)) { pending.push({ index: target.index, at: target.at, date: target.date }); continue; }
      const raw = values.get(`${target.date}|${target.hour}`);
      if (!isFiniteNumber(raw) || raw < -5) { missing.push({ index: target.index, at: target.at }); continue; }
      const row = sand.rows[target.index], value = Math.max(0, Math.round(raw * 10) / 10);
      row.actual = value; row.actualAt = target.at;
      filled.push({ index: target.index, value, at: target.at });
    }
    return { filled, missing, pending };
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
  /* 새 행의 날짜·시간: 마지막으로 날짜가 있는 행 + 1시간(시간이 없으면 같은 날짜). 행이 없으면 0시 기준 시각. */
  function nextSandTime(plan) {
    const rows = plan.sand.rows || [];
    for (let index = rows.length - 1; index >= 0; index--) {
      const { date, clock } = rows[index];
      if (date && clock) return splitDateTime(addHours(joinDateTime(date, clock), 1));
      if (date) return { date, clock: '' };
    }
    return splitDateTime(plan.baseTime);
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
    const shown = new Set(hours(plan).map(String));
    const sortHours = object => Object.fromEntries(Object.entries(object || {})
      .filter(([key, value]) => shown.has(String(Number(key))) && value !== null && value !== '' && value !== undefined)
      .sort((a, b) => Number(a[0]) - Number(b[0])));
    return {
      title: String(plan.title || '').trim(), unit: plan.unit, documentDate: plan.documentDate || '', baseTime: plan.baseTime || '',
      hourFrom: plan.hourFrom, hourTo: plan.hourTo, ...(Array.isArray(plan.hours) && plan.hours.length ? { hours: plan.hours.slice() } : {}), heating: { ...(zoneStart(plan.heating) === null ? {} : { from: plan.heating.from }), pivot: plan.heating.pivot, below: plan.heating.below, above: plan.heating.above },
      overview: String(plan.overview || '').trim(), fuelSwitchHour: isFiniteNumber(plan.fuelSwitchHour) ? plan.fuelSwitchHour : null,
      ignitionHour: isFiniteNumber(plan.ignitionHour) ? plan.ignitionHour : null, tieInHour: isFiniteNumber(plan.tieInHour) ? plan.tieInHour : null,
      arrows: (plan.arrows || []).map(row => arrowRow(isFiniteNumber(row.from) ? row.from : null, isFiniteNumber(row.to) ? row.to : null, String(row.text || '').trim(), row)),
      series: Object.fromEntries(SERIES.map(item => [item.key, sortHours(plan.series[item.key])])),
      events: Object.fromEntries(Object.entries(sortHours(plan.events)).map(([key, value]) => [key, String(value).trim()]).filter(([, value]) => value)),
      notes: String(plan.notes || '').trim(),
      noteBoxes: (plan.noteBoxes || []).map(box => ({ hour: isFiniteNumber(box.hour) ? box.hour : null, text: String(box.text || '').trim() })),
      sand: {
        ...(isBaseTime(plan.sand.anchorTime) ? { anchorTime: plan.sand.anchorTime } : {}),
        openingStock: isFiniteNumber(plan.sand.openingStock) ? plan.sand.openingStock : null,
        rows: (plan.sand.rows || []).map(row => ({ date: row.date || '', clock: row.clock || '', in: isFiniteNumber(row.in) ? row.in : null, use: isFiniteNumber(row.use) ? row.use : null, note: String(row.note || '').trim(), done: row.done === true,
          ...(isFiniteNumber(row.actual) ? { actual: row.actual, ...(isBaseTime(row.actualAt) ? { actualAt: row.actualAt } : {}) } : {}) })), // 실측 재고는 적은 줄만(SAND_ACTUAL_V1), 운영정보 값이면 그 정시(actualAt)
        reuse: (plan.sand.reuse || []).map(row => ({ label: String(row.label || '').trim(), count: isFiniteNumber(row.count) ? row.count : null, unitTon: isFiniteNumber(row.unitTon) ? row.unitTon : null })),
        memo: Object.fromEntries(MEMO_KEYS.map(key => [key, String(plan.sand.memo?.[key] || '').trim()]))
      },
      ...canonicalClockEdits(plan, shown), ...(plan.rateMarks === false ? { rateMarks: false } : {}),
      ...(plan.actual && cleanActual(plan.actual) ? { actual: cleanActual(plan.actual) } : {}), // 실제 값 항목(STARTUP_ACTUAL_V1): 고친 계획만
      ...(situationOf('startup', plan.situation) ? { situation: plan.situation } : {}) // 상황(SITUATION_PICKER_V1): 고른 계획만
    };
  }
  const same = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

  /* 예전에 저장한 계획에 없는 칸(메모·연락처)을 빈 값으로 채운다. */
  function withDefaults(plan) {
    const copy = clone(plan);
    if (copy.heating && typeof copy.heating === 'object' && zoneStart(copy.heating) === null) delete copy.heating.from; // 승온 구간 시작 온도: 비어 있으면 처음부터
    if (typeof copy.overview !== 'string') copy.overview = '';
    if (!isFiniteNumber(copy.fuelSwitchHour)) copy.fuelSwitchHour = null;
    if (!isFiniteNumber(copy.ignitionHour)) copy.ignitionHour = null;
    if (!isFiniteNumber(copy.tieInHour)) copy.tieInHour = null;
    if (!Array.isArray(copy.arrows)) copy.arrows = [];
    // 참고 사항: 예전 한 칸 글은 hour 없는 노란 상자들로 옮긴다(출력물 아래에 그대로 나옴 — hour를 적으면 그래프에 붙음)
    copy.noteBoxes = [...(Array.isArray(copy.noteBoxes) ? copy.noteBoxes : []).map(box => ({ hour: isFiniteNumber(box?.hour) ? box.hour : null, text: String(box?.text || '') })),
      ...notesToBoxes(copy.notes)];
    copy.notes = '';
    if (copy.actual !== undefined && !cleanActual(copy.actual, true)) delete copy.actual; // 실제 값 항목(STARTUP_ACTUAL_V1): 알아볼 수 없으면 기본값
    if (!situationOf('startup', copy.situation)) delete copy.situation; // 상황(SITUATION_PICKER_V1): 모르는 key는 없는 것으로
    copy.sand = { openingStock: null, rows: [], reuse: [], ...(copy.sand || {}) };
    copy.sand.memo = { ...emptyMemo(), ...(copy.sand.memo || {}) };
    if (!copy.sand.memo.drivers && copy.sand.contacts) copy.sand.memo.drivers = contactsText(copy.sand.contacts);
    delete copy.sand.contacts;
    return copy;
  }

  /* ---------------- 정지 계획(SHUTDOWN_PLANS_V2) ----------------
     기동과 같은 방식: 0시 기준 시각 + hour 칸. 0시는 보통 Boiler 정지 시각.
     값이 2시간 간격처럼 띄엄띄엄 있어도 그래프 선은 빈칸을 건너 잇는다. */
  const SHUTDOWN_SERIES = Object.freeze([
    Object.freeze({ key: 'output', label: '발전량', unit: 'MW', axis: 'right', color: '#d92d20' }),
    Object.freeze({ key: 'temp', label: 'Cyclone Out Temp', unit: '℃', axis: 'left', color: '#ed7d31', unitPrefix: true }),
    Object.freeze({ key: 'silo', label: 'Day Silo Weight', unit: 'ton', axis: 'left', color: '#7030a0', unitPrefix: true }),
    Object.freeze({ key: 'load1', label: '#1 Boiler Load', unit: '%', axis: 'right', color: '#e6007e' }),
    Object.freeze({ key: 'load2', label: '#2 Boiler Load', unit: '%', axis: 'right', color: '#00a651' })
  ]);
  const SHUTDOWN_LIMITS = Object.freeze({ bedAshRows: 240 });
  const emptyShutdownSeries = () => Object.fromEntries(SHUTDOWN_SERIES.map(item => [item.key, {}]));
  function newShutdownPlan(unit = 'unit1', today = '') {
    return {
      title: '', unit, documentDate: today, baseTime: '', hourFrom: -16, hourTo: 48,
      series: emptyShutdownSeries(), events: {}, notes: '', overview: '', arrows: [],
      bedAsh: { rows: [], surgeBin: { remaining: null, date: '', clock: '', note: '' } }
    };
  }
  /* 배출 기록 표에서 그 열에 마지막으로 적은 값(과 그 행의 날짜·시간). 없으면 null. */
  function lastRecorded(rows, key) {
    for (let index = (rows || []).length - 1; index >= 0; index--) {
      if (isFiniteNumber(rows[index][key])) return { value: rows[index][key], date: rows[index].date || '', clock: rows[index].clock || '' };
    }
    return null;
  }
  /* 배출 완료 후 최종 잔량: Surge Bin은 수기 입력, Bed Material Bin·Bed Ash Silo는 배출 기록 표의 마지막 값.
     Total = 세 값 합계(빈 값은 빼고 더함, 모두 비면 null). */
  function finalRemaining(bedAsh) {
    const surge = isFiniteNumber(bedAsh?.surgeBin?.remaining) ? bedAsh.surgeBin.remaining : null;
    const materialBin = lastRecorded(bedAsh?.rows, 'materialBin');
    const ashSilo = lastRecorded(bedAsh?.rows, 'ashSilo');
    const values = [surge, materialBin?.value, ashSilo?.value].filter(isFiniteNumber);
    return { surge, materialBin, ashSilo, total: values.length ? Math.round(values.reduce((sum, value) => sum + value, 0) * 1000) / 1000 : null };
  }
  function shutdownWithDefaults(plan) {
    const copy = clone(plan || {});
    const base = newShutdownPlan(copy.unit || 'unit1', copy.documentDate || '');
    const merged = { ...base, ...copy };
    merged.series = { ...emptyShutdownSeries(), ...(copy.series || {}) };
    merged.events = { ...(copy.events || {}) };
    merged.bedAsh = { ...base.bedAsh, ...(copy.bedAsh || {}) };
    merged.bedAsh.rows = Array.isArray(merged.bedAsh.rows) ? merged.bedAsh.rows : [];
    merged.bedAsh.surgeBin = { ...base.bedAsh.surgeBin, ...(merged.bedAsh.surgeBin || {}) };
    merged.arrows = Array.isArray(copy.arrows) ? copy.arrows : [];
    merged.overview = typeof copy.overview === 'string' ? copy.overview : '';
    if (!situationOf('shutdown', merged.situation)) delete merged.situation; // 상황(SITUATION_PICKER_V1)
    delete merged.points;
    return merged;
  }
  /* 새 행의 날짜·시간: 마지막으로 날짜·시간이 있는 행 + step시간. 없으면 빈칸. (Bed Ash 기록에 사용) */
  function nextPointTime(points, step = 1) {
    for (let index = points.length - 1; index >= 0; index--) {
      const { date, clock } = points[index];
      if (date && clock) return splitDateTime(addHours(joinDateTime(date, clock), step));
      if (date) return { date, clock: '' };
    }
    return { date: '', clock: '' };
  }
  function shutdownAxes(plan) {
    const values = keys => keys.flatMap(key => Object.values(plan.series[key] || {}));
    return {
      left: scale(values(['temp', 'silo']), 1100, [100, 200, 500, 1000, 5000, 20000]),
      right: scale(values(['output', 'load1', 'load2']), 200, [20, 50, 100, 200, 500, 1000, 5000, 20000])
    };
  }
  /* Bed Ash 배출: 배출량 누적(빈칸은 0으로 보지 않고 건너뜀) */
  function bedAshTotals(rows) {
    let total = 0, counted = 0;
    const list = (rows || []).map(row => {
      if (isFiniteNumber(row.discharged)) { total += row.discharged; counted++; }
      return { ...row, cumulative: counted ? total : null };
    });
    return { rows: list, total: counted ? total : null };
  }
  function shutdownCanonical(plan) {
    const p = shutdownWithDefaults(plan);
    const num = value => isFiniteNumber(value) ? value : null;
    const text = value => String(value || '').trim();
    const shown = new Set(hours(p).map(String));
    const inRange = object => Object.fromEntries(Object.entries(object || {})
      .filter(([key, value]) => shown.has(String(Number(key))) && value !== null && value !== '' && value !== undefined)
      .sort((a, b) => Number(a[0]) - Number(b[0])));
    // 긴급정비(EMERGENCY_CURVE_V1): 발전량·Cyclone Out Temp는 계산 값으로 저장(입력 칸이 아님), 기준 표·온도 보정은 emergency에
    const calc = emergencyCalc(p);
    const seriesOf = key => calc && (key === 'output' || key === 'temp') ? calc[key] : p.series[key];
    return {
      title: text(p.title), unit: p.unit, documentDate: p.documentDate || '', baseTime: p.baseTime || '', hourFrom: p.hourFrom, hourTo: p.hourTo,
      ...(Array.isArray(p.hours) && p.hours.length ? { hours: p.hours.slice() } : {}),
      series: Object.fromEntries(SHUTDOWN_SERIES.map(item => [item.key, inRange(seriesOf(item.key))])),
      events: Object.fromEntries(Object.entries(inRange(p.events)).map(([key, value]) => [key, text(value)]).filter(([, value]) => value)),
      notes: text(p.notes), overview: text(p.overview),
      arrows: p.arrows.map(row => arrowRow(num(row.from), num(row.to), text(row.text), row)),
      bedAsh: {
        rows: p.bedAsh.rows.map(row => ({ date: row.date || '', clock: row.clock || '', materialBin: num(row.materialBin), ashSilo: num(row.ashSilo), discharged: num(row.discharged), note: text(row.note) })),
        surgeBin: { remaining: num(p.bedAsh.surgeBin.remaining), date: p.bedAsh.surgeBin.date || '', clock: p.bedAsh.surgeBin.clock || '', note: text(p.bedAsh.surgeBin.note) }
      },
      ...canonicalClockEdits(p, shown),
      ...(calc ? { emergency: calc.settings } : {}),
      ...(situationOf('shutdown', p.situation) ? { situation: p.situation } : {}) // 상황(SITUATION_PICKER_V1)
    };
  }
  const sameShutdown = (a, b) => JSON.stringify(shutdownCanonical(a)) === JSON.stringify(shutdownCanonical(b));

  /* ---------------- 긴급정비 표준 커브(EMERGENCY_CURVE_V1, 12-23) ----------------
     엑셀 '표준_긴급정비_커브_Boiler_Shut-down_Curve.xlsm' Shut down Curve 시트의 자동 계산(사용자 12-23 17:39 '긴급정지 시 참고할 수 있는 트렌드').
     정지 계획에 emergency가 있으면 발전량·Cyclone Out Temp는 입력이 아니라 계산 값, 주요 작업은 자동 글자(직접 적은 메모는 뒤에 붙음):
     - 발전량 = Load Curve에서 두 호기 Load 평균 이하 가장 큰 Load의 발전량(엑셀 VLOOKUP 근사 일치, 빈 Load는 빼고 평균)
     - Cyclone Out Temp = 0시(정지)까지는 Load Curve에서 두 호기 중 낮은 Load의 온도, 0시 뒤는 앞 칸 온도 − 시간 × 냉각속도.
       냉각속도 = 냉각속도 표에서 앞 칸 온도 이하 가장 큰 기준 온도의 값(엑셀 LOOKUP). 가장 낮은 기준보다 낮으면 그대로(엑셀은 #N/A).
       split = 엑셀 U12 메모('냉각속도 테이블의 기준점에서 끊어주는 것이 좋음')대로 칸 사이에서 기준 온도를 지나면 냉각속도를 바꿔 계산.
       온도 보정(corrections[hour])을 적은 칸은 그 값(엑셀 15행 — 뒤 칸은 그 값에서 다시 냉각)
     - 주요 작업 = 작업 온도 표의 온도에 처음 닿은 칸(앞 칸 온도 > 작업 온도 ≥ 그 칸 온도, 엑셀 14행). 엑셀은 한 칸에 하나만 — 여기는 모두
     emergency = { cooling: [{ from, rate, note }], tasks: [{ temp, text }], loadCurve: [{ load, output, temp }], corrections: { hour: ℃ }, split } */
  const EMERGENCY_HOURS = Object.freeze([-4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 16, 20, 24, 28, 32]);
  const EMERGENCY_LIMITS = Object.freeze({ cooling: 12, tasks: 20, loadCurve: 30, noteChars: 60, taskChars: 60, tempMax: 1500, rateMax: 500, loadMax: 150, outputMax: 1000 });
  // 엑셀 기본값(BA7:BD11 냉각속도, BA25:BB31 주요작업, AV7:AY22 Load Curve — 발전량은 소수 1자리)
  const EMERGENCY_STANDARD = Object.freeze({
    cooling: [[601, 100, '안전율 고려하여 80 적용.(Max 100)'], [181, 40, '안전율 고려하여 30 적용(Max 40)'], [151, 10, '풍량 증가시켜야함.'], [101, 8, ''], [25, 5, '']]
      .map(([from, rate, note]) => Object.freeze({ from, rate, note })),
    tasks: [[700, '보일러 정지'], [320, '보일러 FBHE 맨홀 개방'], [260, '보일러 FBHE 내화벽돌 제거'], [200, '보일러 연소실 맨홀 개방'], [160, '유동사 배출 시작'], [80, '통풍 계통 정지'], [60, '보일러 연소실 내부 점검']]
      .map(([temp, text]) => Object.freeze({ temp, text })),
    loadCurve: [[0, 0, 700], [30, 30, 800], [35, 40, 815], [40, 60, 830], [45, 70, 835], [50, 80, 840], [55, 90, 845], [60, 100, 850], [65, 110.4, 855], [70, 118.9, 860],
      [75, 127.4, 865], [80, 135.9, 870], [85, 144.4, 875], [90, 152.9, 880], [95, 161.4, 880], [100, 169.9, 880]].map(([load, output, temp]) => Object.freeze({ load, output, temp }))
  });
  // 엑셀 BA14:BA20 '※ 냉각속도(기준)' — 기준 표를 고칠 때 보는 참고(그대로 옮김)
  const EMERGENCY_REFERENCES = Object.freeze([
    '850℃ → 600℃ 에서는 100℃/h(Max) 냉각, 600℃ → 180℃: 40℃/h(Max)를 준수하여 냉각 실시(내화재TA)',
    '850 → 상온까지 13시간 소요. 냉각속도 대략 61℃/h. (GS E&C Boiler Startup and Shut Down Curve for Cold/Warm/Hot Startup and Shut Down)',
    '한화에너지 군산공장. 냉각속도 기준 없음.',
    'The system should be cooled at ~ 50℃ per hour from normal operating temperature upto 250℃(Refractory Selection, Design and Its Installation In Circulating Fluid Bed Combustor, Foster Wheeler 및 Alstom 핵심 내화재 공급사)',
    'Cool down 871℃ to 24℃, 16 hours. 약 53℃/hr.(Internal Recirculation Circulating Fluidized-Bed Boilers, Babcock & Wilcox)',
    "두꺼운 내화재를 사용하는 전통적 CFB는 열충격(Thermal spalling) 방지를 위해 50℃/hr 이하의 느린 냉각 필수(Foster Wheeler's Solutions for Large Scale CFB Boiler Technology)"
  ]);
  const newEmergency = () => ({ cooling: clone(EMERGENCY_STANDARD.cooling), tasks: clone(EMERGENCY_STANDARD.tasks), loadCurve: clone(EMERGENCY_STANDARD.loadCurve), corrections: {}, split: false });
  const emergencyStopKey = unit => unit === 'unit2' ? 'load2' : 'load1';
  /* 엑셀 B2 제목: [2026년 12월 12일 긴급정비] #2호기 Boiler Shut-down Curve (정지 시간이 비면 날짜 없이).
     비상 정지 계획(STOP_CURVES_V1)으로 만든 제목 '[… 비상 정지 · Water Wall Tube Leak] #2호기 …'이면 그 이름 그대로 날짜·호기만 바꾼다 */
  function emergencyTitle(plan) {
    const base = String(plan?.baseTime || '');
    const date = /^\d{4}-\d{2}-\d{2}/.test(base) ? `${Number(base.slice(0, 4))}년 ${Number(base.slice(5, 7))}월 ${Number(base.slice(8, 10))}일 ` : '';
    const unit = `#${plan?.unit === 'unit2' ? 2 : 1}호기`, stop = stopTitleItem(plan?.title);
    if (stop) return `[${date}비상 정지 · ${stop.name}] ${unit} ${STOP_SUFFIX[stop.curve]}`;
    return `[${date}긴급정비] ${unit} Boiler Shut-down Curve`;
  }
  /* 새 긴급정비 커브: 엑셀 칸(-4 ~ 32hr), 정지 호기 Load 100·95·75·40 → 0시부터 0, 다른 호기는 처음 100 → 105(엑셀 10·11행) */
  function newEmergencyPlan(unit = 'unit2', today = '', baseTime = '') {
    const plan = newShutdownPlan(unit, today);
    plan.baseTime = baseTime || '';
    setHours(plan, EMERGENCY_HOURS.slice());
    const stop = emergencyStopKey(unit), other = stop === 'load1' ? 'load2' : 'load1', before = { '-4': 100, '-3': 95, '-2': 75, '-1': 40 };
    for (const hour of EMERGENCY_HOURS) {
      plan.series[stop][String(hour)] = hour < 0 ? before[String(hour)] : 0;
      plan.series[other][String(hour)] = hour === EMERGENCY_HOURS[0] ? 100 : 105;
    }
    plan.emergency = newEmergency();
    plan.title = emergencyTitle(plan);
    return plan;
  }
  /* emergency 저장 모양(서버 normalizeEmergency와 같은 규칙): 숫자가 빠진 줄은 빼고, 같은 기준(온도·Load)은 처음 것만, 정렬
     (냉각속도·작업은 높은 온도부터, Load Curve는 낮은 Load부터). 범위를 벗어나면 null. shown = 표에 있는 hour(문자) — 온도 보정은 그 칸만 */
  function cleanEmergency(input, shown = null) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
    const L = EMERGENCY_LIMITS;
    const inRange = (value, max, min = 0) => isFiniteNumber(value) && value >= min && value <= max;
    const textOf = (value, max) => String(value ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, max);
    const list = (rows, limit) => Array.isArray(rows) && rows.length <= limit ? rows : null;
    const cooling = list(input.cooling, L.cooling), tasks = list(input.tasks ?? [], L.tasks), curve = list(input.loadCurve, L.loadCurve);
    if (!cooling || !tasks || !curve) return null;
    const unique = (rows, key) => rows.filter((row, index) => rows.findIndex(other => other[key] === row[key]) === index);
    const out = { cooling: [], tasks: [], loadCurve: [], corrections: {}, split: input.split === true };
    for (const row of cooling) {
      if (!row || typeof row !== 'object') return null;
      if (row.from == null || row.rate == null) continue; // 막 추가한 빈 줄
      if (!inRange(row.from, L.tempMax) || !inRange(row.rate, L.rateMax)) return null;
      out.cooling.push({ from: row.from, rate: row.rate, note: textOf(row.note, L.noteChars) });
    }
    for (const row of tasks) {
      if (!row || typeof row !== 'object') return null;
      const text = textOf(row.text, L.taskChars);
      if (row.temp == null || !text) continue;
      if (!inRange(row.temp, L.tempMax)) return null;
      out.tasks.push({ temp: row.temp, text });
    }
    for (const row of curve) {
      if (!row || typeof row !== 'object') return null;
      if (row.load == null || row.output == null || row.temp == null) continue;
      if (!inRange(row.load, L.loadMax) || !inRange(row.output, L.outputMax) || !inRange(row.temp, L.tempMax)) return null;
      out.loadCurve.push({ load: row.load, output: row.output, temp: row.temp });
    }
    out.cooling = unique(out.cooling, 'from').sort((a, b) => b.from - a.from);
    out.tasks = out.tasks.map((row, index) => [row, index]).sort((a, b) => b[0].temp - a[0].temp || a[1] - b[1]).map(([row]) => row);
    out.loadCurve = unique(out.loadCurve, 'load').sort((a, b) => a.load - b.load);
    const corrections = input.corrections ?? {};
    if (!corrections || typeof corrections !== 'object' || Array.isArray(corrections)) return null;
    for (const [key, value] of Object.entries(corrections).sort((a, b) => Number(a[0]) - Number(b[0]))) {
      if (value === null || value === '' || value === undefined) continue;
      if (!/^-?\d{1,3}$/.test(key) || !inRange(value, L.tempMax)) return null;
      if (!shown || shown.has(String(Number(key)))) out.corrections[String(Number(key))] = value;
    }
    return out;
  }
  /* 앞 칸 온도 start에서 span시간 냉각. split이면 기준 온도를 지날 때 그 아래 구간 냉각속도로 바꾼다 */
  function emergencyCool(start, span, cooling, split) {
    const bands = cooling.slice().sort((a, b) => b.from - a.from);
    let index = bands.findIndex(band => start >= band.from);
    if (index < 0 || !(span > 0)) return start; // 가장 낮은 기준보다 낮으면 그대로
    if (!split) return Math.max(0, start - span * bands[index].rate);
    let value = start, left = span;
    while (left > 1e-9 && index < bands.length) {
      const band = bands[index];
      if (!(band.rate > 0)) break;
      const toEdge = (value - band.from) / band.rate;
      if (toEdge >= left) return Math.max(0, value - left * band.rate);
      value = band.from; left -= toEdge; index += 1;
    }
    return value;
  }
  /* 계산: { output, temp, corrected, tasks, schedule, settings } — emergency가 없거나 틀리면 null.
     schedule = 작업 온도 표 차례로 [{ temp, text, hour(처음 닿은 칸, 없으면 null) }] */
  function emergencyCalc(plan) {
    if (!plan?.emergency) return null;
    const list = hours(plan), settings = cleanEmergency(plan.emergency, new Set(list.map(String)));
    if (!settings) return null;
    const curve = settings.loadCurve;
    const atLoad = value => { let hit = null; for (const row of curve) if (row.load <= value + 1e-9) hit = row; return hit; };
    const output = {}, temp = {}, corrected = {};
    let previous = null, previousHour = null;
    for (const hour of list) {
      const key = String(hour);
      const loads = ['load1', 'load2'].map(name => plan.series?.[name]?.[key]).filter(isFiniteNumber);
      if (loads.length) { const row = atLoad(loads.reduce((sum, value) => sum + value, 0) / loads.length); if (row) output[key] = row.output; }
      let value = null;
      if (isFiniteNumber(settings.corrections[key])) { value = settings.corrections[key]; corrected[key] = true; }
      else if (hour <= 0 || previous === null) { if (loads.length) value = atLoad(Math.min(...loads))?.temp ?? null; }
      else value = emergencyCool(previous, hour - previousHour, settings.cooling, settings.split);
      if (isFiniteNumber(value)) { temp[key] = Math.round(value * 10) / 10; previous = value; previousHour = hour; }
    }
    const schedule = settings.tasks.map(task => ({ ...task, hour: null }));
    let before = null;
    for (const hour of list) {
      const value = temp[String(hour)];
      if (!isFiniteNumber(value)) continue;
      for (const item of schedule) if (item.hour === null && item.temp >= value && (before === null || item.temp < before)) item.hour = hour;
      before = value;
    }
    const tasks = {};
    for (const item of schedule) if (item.hour !== null) (tasks[String(item.hour)] = tasks[String(item.hour)] || []).push(item.text);
    return { output, temp, corrected, tasks, schedule, settings };
  }
  /* 화면·출력에 쓰는 계획: 긴급정비면 발전량·Cyclone Out Temp를 계산 값으로 바꾼 사본(입력한 계획은 그대로) */
  function shutdownView(plan) {
    const calc = emergencyCalc(plan);
    if (!calc) return plan;
    const view = clone(plan);
    view.series = { ...view.series, output: calc.output, temp: calc.temp };
    return view;
  }
  /* 그래프 작업 상자 글자: 긴급정비 자동 작업 + 직접 적은 메모(같은 글이면 한 번) */
  function shutdownEventTexts(plan, calc = emergencyCalc(plan)) {
    const out = {};
    for (const hour of hours(plan)) {
      const key = String(hour), auto = calc?.tasks[key] || [], memo = String(plan.events?.[key] || '').trim();
      const parts = [...auto, ...(memo && !auto.includes(memo) ? [memo] : [])];
      if (parts.length) out[key] = parts.join(' · ');
    }
    return out;
  }
  /* 실제로 작업 온도에 닿은 시각: 0시(정지) 뒤 처음으로 points 값이 작업 온도 이하가 된 분. points = [[wall, ℃]] */
  function emergencyReached(points, stopWall, tempLimit) {
    if (!Array.isArray(points) || !Number.isFinite(stopWall)) return null;
    for (const [wall, value] of points) if (wall >= stopWall && value <= tempLimit) return wall;
    return null;
  }
  /* 정지 커브 실제 값 항목: 호기 기본 곡선(Cyclone 출구 온도 좌·우 평균·발전량·#1·#2 Load) + MOV(Tie-out·Tie-in). 가스 TAG는 안 씀 */
  function shutdownActualConfig(plan) {
    const base = actualDefaults(plan?.unit);
    return { items: base.items, marks: { gas: [], mov: base.marks.mov } };
  }

  /* ---------------- 일정 밀기 (SHIFT_HOURS_V1, 기동·정지 공통) ----------------
     from hr부터(그 칸 포함) 값·작업 메모·고친 일·시간·주요 시점·노란 상자·화살표 끝과 칸을 by시간 뒤로(음수면 앞으로) 옮긴다.
     - 뒤로 밀면 빈 자리(from ~ from+by-1)는 원래 칸 간격대로 빈 칸을 둔다(원래 from 칸이 있었을 때). 0시 칸은 늘 남긴다.
     - 고친 일·시간은 보이던 날짜·시각도 같은 시간만큼 옮긴다(자동 시각과의 차이를 그대로).
     - 앞당겨 덮이는 칸(from+by ~ from-1)에 적은 값·메모가 있으면 overwrite일 때만 지우고 옮긴다(아니면 conflict).
     - 유동사 입고 계획·Bed Ash 기록(날짜·시간으로 적는 표)은 그대로 둔다.
     plan을 바로 고친다. 결과 { ok, moved } 또는 { ok: false, message, conflict?, hours? } */
  function shiftHours(plan, from, by, { overwrite = false } = {}) {
    if (!Number.isInteger(from) || from < LIMITS.hourMin || from > LIMITS.hourMax) return { ok: false, message: `밀기 시작 hour는 ${LIMITS.hourMin}~${LIMITS.hourMax} 사이 정수로 적어 주세요.` };
    if (!Number.isInteger(by) || by === 0 || Math.abs(by) > LIMITS.hourMax - LIMITS.hourMin) return { ok: false, message: '밀 시간은 0이 아닌 정수 hour로 적어 주세요. 앞당기려면 -2처럼 적습니다.' };
    const list = hours(plan);
    const moves = hour => hour >= from;
    const covered = hour => by < 0 && hour >= from + by && hour < from; // 앞당기면 덮이는 자리
    const filled = value => value !== null && value !== undefined && String(value).trim() !== '';
    const maps = [...Object.values(plan.series || {}), plan.events || {}, plan.clockEdits || {}, plan.emergency?.corrections || {}];
    const hit = new Set();
    for (const map of maps) for (const [key, value] of Object.entries(map || {})) if (covered(Number(key)) && filled(typeof value === 'object' ? (value?.date || value?.time) : value)) hit.add(Number(key));
    if (hit.size && !overwrite) {
      const hits = [...hit].sort((a, b) => a - b);
      return { ok: false, conflict: true, hours: hits, message: `앞당기면 ${hits[0]}${hits.length > 1 ? `~${hits[hits.length - 1]}` : ''}hr 칸에 적은 값·메모가 지워집니다.` };
    }
    let next = list.filter(hour => !moves(hour) && !covered(hour)).concat(list.filter(moves).map(hour => hour + by));
    if (by > 0 && list.includes(from)) { // 빈 자리는 원래 칸 간격대로(2시간 간격 표면 2시간마다)
      const index = list.indexOf(from), step = Math.max(1, index + 1 < list.length ? list[index + 1] - from : index > 0 ? from - list[index - 1] : 1);
      for (let hour = from; hour < from + by; hour += step) next.push(hour);
    }
    next = [...new Set([...next, 0])].sort((a, b) => a - b);
    if (next[0] < LIMITS.hourMin || next[next.length - 1] > LIMITS.hourMax) return { ok: false, message: `옮기면 칸이 ${LIMITS.hourMin}~${LIMITS.hourMax}hr 밖으로 나갑니다. 밀 시간을 줄이거나 끝 칸을 지운 뒤 다시 해 주세요.` };
    if (next.length > LIMITS.maxHours) return { ok: false, message: `옮기면 칸이 ${next.length}개가 되어 최대 ${LIMITS.maxHours}개를 넘습니다. 빈 칸을 지운 뒤 다시 해 주세요.` };
    if (!next.some(hour => hour >= 1)) return { ok: false, message: '1hr 이후 칸이 하나는 있어야 합니다.' };
    const marks = [...MILESTONES.map(item => plan[item.key]), ...(plan.noteBoxes || []).map(box => box?.hour), ...(plan.arrows || []).flatMap(row => [row?.from, row?.to])]
      .filter(isFiniteNumber).filter(moves).map(hour => hour + by);
    if (marks.some(hour => hour < LIMITS.hourMin || hour > LIMITS.hourMax)) return { ok: false, message: `옮기면 주요 시점·노란 상자·화살표가 ${LIMITS.hourMin}~${LIMITS.hourMax}hr 밖으로 나갑니다.` };
    const before = JSON.stringify(plan);
    let moved = 0;
    const moveMap = (map, change = (hour, value) => value) => {
      const output = {};
      for (const [key, value] of Object.entries(map || {})) {
        const hour = Number(key);
        if (!Number.isFinite(hour) || covered(hour)) continue;
        if (moves(hour)) { moved++; output[String(hour + by)] = change(hour, value); } else output[key] = value;
      }
      return output;
    };
    for (const key of Object.keys(plan.series || {})) plan.series[key] = moveMap(plan.series[key]);
    if (plan.events) plan.events = moveMap(plan.events);
    if (plan.emergency?.corrections) plan.emergency.corrections = moveMap(plan.emergency.corrections); // 긴급정비 온도 보정(EMERGENCY_CURVE_V1)도 같이
    if (plan.clockEdits) {
      const edits = moveMap(plan.clockEdits, (hour, edit) => {
        const auto = clock(plan.baseTime, hour), next = clock(plan.baseTime, hour + by);
        const date = edit?.date || auto.value.slice(0, 10), time = edit?.time || auto.time;
        let shifted = { date: edit?.date || '', time: edit?.time || '' };
        if (date && time) { const value = addHours(`${date}T${time}`, by); shifted = { date: value.slice(0, 10), time: value.slice(11, 16) }; }
        else if (time) { const minutes = ((Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5)) + by * 60) % 1440 + 1440) % 1440; shifted.time = `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`; }
        const output = {};
        if (shifted.date && shifted.date !== next.value.slice(0, 10)) output.date = shifted.date;
        if (shifted.time && shifted.time !== next.time) output.time = shifted.time;
        return output;
      });
      for (const key of Object.keys(edits)) if (!edits[key].date && !edits[key].time) delete edits[key];
      if (Object.keys(edits).length) plan.clockEdits = edits; else delete plan.clockEdits;
    }
    const shiftHour = hour => { if (isFiniteNumber(hour) && moves(hour)) { moved++; return hour + by; } return hour; };
    for (const item of MILESTONES) if (item.key in plan) plan[item.key] = shiftHour(plan[item.key]);
    (plan.noteBoxes || []).forEach(box => { if (box) box.hour = shiftHour(box.hour); });
    (plan.arrows || []).forEach(row => { if (row) { row.from = shiftHour(row.from); row.to = shiftHour(row.to); } });
    setHours(plan, next);
    if (JSON.stringify(plan) === before) return { ok: false, message: `${from}hr부터 옮길 칸이 없습니다.` };
    return { ok: true, moved };
  }

  /* 직선으로 채우기(GRID_RANGE_V1): [[hour, 값|null], …] 왼쪽→오른쪽에서 적은 값 사이 빈칸을 hour 비례로 채운다.
     소수 자리는 양 끝 값만큼(한 칸 차이가 1보다 작으면 소수 한 자리). 채운 뒤 값 배열을 돌려준다(적은 값은 그대로). */
  const decimals = value => (String(value).split('.')[1] || '').length;
  function fillLinear(points) {
    const output = points.map(([, value]) => isFiniteNumber(value) ? value : null);
    const known = points.map(([hour, value], index) => [index, hour, value]).filter(([, , value]) => isFiniteNumber(value));
    for (let k = 0; k + 1 < known.length; k++) {
      const [i0, h0, v0] = known[k], [i1, h1, v1] = known[k + 1];
      if (i1 - i0 < 2 || h1 === h0) continue;
      const digits = Math.min(2, Math.max(decimals(v0), decimals(v1), Math.abs(v1 - v0) / (h1 - h0) < 1 ? 1 : 0));
      for (let i = i0 + 1; i < i1; i++) {
        const value = v0 + (v1 - v0) * (points[i][0] - h0) / (h1 - h0);
        output[i] = Math.round(value * 10 ** digits) / 10 ** digits;
      }
    }
    return output;
  }

  /* ---------------- 되돌리기·다시 하기 (EDIT_TOOLS_V1, 기동·정지 공통) ----------------
     계획 전체를 JSON 글자로 찍어 둔다(최근 limit단계). 같은 칸에 이어서 적는 동안(2초 안)은 한 단계로 묶고,
     'drag:'로 시작하는 묶음(그래프 점 끌기)은 놓을 때까지 한 단계. 묶음 이름이 없으면(버튼 등) 언제나 새 단계.
     read(): 지금 계획 JSON, write(json): 그 계획으로 바꾸고 화면을 다시 그림(그동안 note는 무시). */
  function createHistory({ read, write, onChange = () => {}, limit = 80, now = () => Date.now() }) {
    let undoStack = [], redoStack = [], last = null, group = '', at = 0, busy = false;
    const changed = () => { try { onChange(); } catch (_) { /* 버튼 표시 실패는 기록과 무관 */ } };
    function note(nextGroup = '') {
      if (busy) return false;
      const current = read();
      if (last === null) { last = current; return false; }
      if (current === last) return false;
      const time = now();
      const keep = Boolean(nextGroup) && nextGroup === group && (nextGroup.startsWith('drag:') || time - at < 2000);
      if (!keep) { undoStack.push(last); if (undoStack.length > limit) undoStack.shift(); }
      redoStack = []; last = current; group = nextGroup; at = time;
      changed();
      return true;
    }
    function move(from, to) {
      note(); // 아직 기록하지 않은 변경이 있으면 먼저 한 단계로 남긴다
      if (!from.length) return false;
      to.push(last); last = from.pop(); group = '';
      busy = true;
      try { write(last); } finally { busy = false; }
      last = read(); // 다시 그리면서 정리된 모양을 기준으로
      changed();
      return true;
    }
    return {
      note,
      reset() { undoStack = []; redoStack = []; last = read(); group = ''; changed(); },
      rebase() { last = read(); group = ''; changed(); }, // 저장 뒤: 서버가 정리한 모양을 기준으로(이전 단계는 그대로)
      cut() { group = ''; }, // 다음 변경은 새 단계로
      undo: () => move(undoStack, redoStack),
      redo: () => move(redoStack, undoStack),
      canUndo: () => undoStack.length > 0,
      canRedo: () => redoStack.length > 0
    };
  }

  /* ---------------- 실제 값(STARTUP_ACTUAL_V1, 12-23) ----------------
     회사 PC가 DataPARC에서 읽은 1분 값으로 계획 곡선 위에 실제 곡선을 겹친다(계획 = 진한 선 그대로, 실제 = 연한 선 — 사용자 12-23 10:06).
     plan.actual = { items: [{ name, tags[], unit, axis, series?, color? }], marks: { gas: [TAG], mov: [TAG] } } — 없으면 호기 기본값.
     - series(계획 줄)에 연결한 항목은 그 계획 줄에 값이 있을 때만 그린다(계획으로 그린 곡선만). 연결 없이 추가한 항목은 늘 그린다.
     - TAG가 여럿이면 평균(Cyclone 출구 온도 좌·우).
     - 시점(actualMarks): 가스 TAG = Start-up 버너 LNG 유량(-CAL)·버너 입구 압력(CP911)으로 보일러 점화·연료전환완료,
       Main Steam Supply MOV 열림·닫힘으로 Tie-in·Tie-out. 연료 전환(시작)은 실제 시점으로 안 봄 — V5(Coal Feeder 3대째)를 운영에 올렸다가
       사용자 12-23 16:33 '연료전환완료만 넣자, 두 개 같이 있으니까 헷갈림'으로 뺌.
     시각은 모두 벽시계 ms(한국 시각을 UTC처럼 읽은 값 — 표·0시 기준 시각과 같은 계산). */
  const ACTUAL_TAG = /^[A-Za-z0-9][A-Za-z0-9_-]{1,63}$/;
  const ACTUAL_LIMITS = Object.freeze({ items: 12, itemTags: 4, markTags: 2, tags: 16, nameChars: 40, unitChars: 10 });
  const ACTUAL_SERIES = Object.freeze(['output', 'temp', 'load1', 'load2']);
  // 직접 추가한 항목 색(보라는 '지금' 표시라 뺌). 계획 줄에 연결한 항목은 그 줄 색
  const ACTUAL_COLORS = Object.freeze([
    Object.freeze({ key: 'teal', name: '청록', color: '#0f766e' }), Object.freeze({ key: 'pink', name: '분홍', color: '#be185d' }),
    Object.freeze({ key: 'brown', name: '갈색', color: '#92400e' }), Object.freeze({ key: 'olive', name: '올리브', color: '#4d7c0f' }),
    Object.freeze({ key: 'sky', name: '하늘', color: '#0369a1' }), Object.freeze({ key: 'red', name: '빨강', color: '#b91c1c' })
  ]);
  // 실제 곡선 색(그릴 때 연하게): 계획 줄과 같은 계열(발전량은 계획 막대 하늘색·#2 Load 파랑과 헷갈리지 않게 청록빛)
  const ACTUAL_SERIES_COLORS = Object.freeze({ output: '#0891b2', temp: '#d97706', load1: '#4b5563', load2: '#1d4ed8' });
  // 자주 쓰는 TAG(항목 추가 때 고르기 — 사용자 DCS Trend 화면 12-23)
  const ACTUAL_TAG_HINTS = Object.freeze([
    ['MKA10CE001-XE01_V2', 'GEN ACTIVE POWER (MW)'],
    ['104HNA60CT901XQ01', 'UNIT1 OUTLET CYCLONE(LEFT) TEMP'], ['104HNA10CT901XQ01', 'UNIT1 OUTLET CYCLONE(RIGHT) TEMP'],
    ['204HNA60CT901XQ01', 'UNIT2 OUTLET CYCLONE(LEFT) TEMP'], ['204HNA10CT901XQ01', 'UNIT2 OUTLET CYCLONE(RIGHT) TEMP'],
    ['HICUM04BLR1', 'BOILER 1 MASTER CONTROL (%)'], ['HICUM04BLR2', 'BOILER 2 MASTER CONTROL (%)'],
    ['PIC104LBA01CP201', '#1 HP 압력 (HP BYPASS STEAM PR)'], ['PIC204LBA01CP201', '#2 HP 압력 (HP BYPASS STEAM PR)'],
    ['PIC000MAN21AA210', 'IP 압력 (#1 LP STM BYP PCV)'], ['PIC000MAN22AA210', 'IP 압력 (PIC000MAN22AA210)'],
    ['104EK60CP911XQ01', 'UNIT1 BNR INLET LNG PRESS'], ['204EK60CP911XQ01', 'UNIT2 BNR INLET LNG PRESS'],
    ['104EK60CF901XQ01-CAL', '#1 START UP BNR LNG FLOW-CAL'], ['204EK60CF901XQ01-CAL', '#2 START UP BNR LNG FLOW-CAL'],
    ['106LBA01AA111XB04', '#1 MAIN STEAM SUPPLY MOV OPENED'], ['206LBA01AA111XB04', '#2 MAIN STEAM SUPPLY MOV OPENED']
  ].map(([tag, label]) => Object.freeze({ tag, label })));
  /* 가스 켜짐 기준(12/20 #2 실제 값으로 정함, 12-23 12시):
     - 유량 TAG(-CAL 등): 30 Nm3/h 초과 = 버너에 불이 붙어 가스가 흐름 → 보일러 점화
     - 압력 TAG(KKS 측정 기호 CP, 버너 입구): 불 붙기 전 배관만 가압돼도 0.06~0.09(09:17~09:46), 18:34 유량이 끊긴 뒤에도 0.04~0.58로 남아
       점화는 0.1 초과(유량 TAG가 없을 때만), 연료전환완료 = 0.02 이하(배관까지 막힘, 12/21 00:14에 0.001)
     share = 범위 안 가장 큰 값의 이 비율 이하는 꺼짐(단위와 상관없이 잔값 거름) */
  const ACTUAL_GAS_ON = Object.freeze({ flow: 30, pressureFire: 0.1, pressureGone: 0.02, share: 0.005 });
  const ACTUAL_MOV_ON = 0.5; // 열림 신호 1
  function actualDefaults(unit) {
    const n = unit === 'unit1' ? 1 : 2;
    return {
      items: [
        { name: `#${n} Cyclone Outlet Temp`, tags: [`${n}04HNA60CT901XQ01`, `${n}04HNA10CT901XQ01`], unit: '℃', axis: 'left', series: 'temp' },
        { name: '발전량', tags: ['MKA10CE001-XE01_V2'], unit: 'MW', axis: 'right', series: 'output' },
        { name: '#1 Load', tags: ['HICUM04BLR1'], unit: '%', axis: 'right', series: 'load1' },
        { name: '#2 Load', tags: ['HICUM04BLR2'], unit: '%', axis: 'right', series: 'load2' }
      ],
      marks: { gas: [`${n}04EK60CF901XQ01-CAL`, `${n}04EK60CP911XQ01`], mov: [`${n}06LBA01AA111XB04`] } // 가스 = LNG 유량 + 버너 입구 압력(12-23)
    };
  }
  const actualTagText = value => String(value ?? '').trim().toUpperCase();
  /* 저장 모양(서버 startup-plans.js normalizeActual과 같은 규칙). 틀리면 null.
     이름·TAG가 다 빈 항목(막 추가한 줄)은 저장할 때 뺀다 — 항목 설정 화면은 keepBlank로 그대로 보여 준다. */
  function cleanActual(input, keepBlank = false) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
    if (!Array.isArray(input.items) || input.items.length > ACTUAL_LIMITS.items) return null;
    const tagList = (list, max) => {
      if (!Array.isArray(list) || list.length > max) return null;
      const tags = [...new Set(list.map(actualTagText).filter(Boolean))];
      return tags.every(tag => ACTUAL_TAG.test(tag)) ? tags : null;
    };
    const items = [];
    for (const row of input.items) {
      if (!row || typeof row !== 'object') return null;
      const tags = tagList(row.tags, ACTUAL_LIMITS.itemTags);
      if (!tags) return null;
      const name = String(row.name ?? '').trim().slice(0, ACTUAL_LIMITS.nameChars);
      if (!name && !tags.length && !keepBlank) continue;
      const item = { name, tags, unit: String(row.unit ?? '').trim().slice(0, ACTUAL_LIMITS.unitChars), axis: row.axis === 'left' ? 'left' : 'right' };
      if (ACTUAL_SERIES.includes(row.series)) item.series = row.series;
      else if (ACTUAL_COLORS.some(color => color.key === row.color)) item.color = row.color;
      items.push(item);
    }
    const marksInput = input.marks && typeof input.marks === 'object' ? input.marks : {};
    const gas = tagList(marksInput.gas ?? [], ACTUAL_LIMITS.markTags), mov = tagList(marksInput.mov ?? [], ACTUAL_LIMITS.markTags);
    if (!gas || !mov) return null;
    // V5(12-23 16:1x~)의 marks.coal(Coal Feeder TAG)은 읽지 않고 저장하지도 않는다 — 그 사이 실제 값 항목을 고쳐 저장한 계획은 없음(D1 확인)
    const actual = { items, marks: { gas, mov } };
    return actualTags(actual).length <= ACTUAL_LIMITS.tags ? actual : null;
  }
  /* 쓸 항목: 계획에 저장한 것(없으면 호기 기본값) */
  function actualConfig(plan) {
    return (plan && cleanActual(plan.actual, true)) || actualDefaults(plan?.unit);
  }
  function actualTags(config) {
    return [...new Set([...config.items.flatMap(item => item.tags), ...config.marks.gas, ...config.marks.mov])];
  }
  /* MOV 열림·닫힘 TAG는 1분 값을 계단식(직전 값 유지)으로 읽는다(사이를 직선으로 이으면 열린 시각이 앞당겨짐) */
  function actualStepTags(config) {
    return [...new Set(config.marks.mov)];
  }
  function actualColor(item, index = 0) {
    if (item.series) return ACTUAL_SERIES_COLORS[item.series];
    return (ACTUAL_COLORS.find(color => color.key === item.color) || ACTUAL_COLORS[index % ACTUAL_COLORS.length]).color;
  }
  /* 그래프에 그릴 항목: 계획 줄에 연결한 항목은 그 줄에 값이 하나라도 있을 때만 */
  function actualShownItems(plan, config = actualConfig(plan)) {
    const shown = new Set(hours(plan).map(String));
    const hasPlan = key => Object.entries(plan.series?.[key] || {}).some(([hour, value]) => shown.has(String(Number(hour))) && isFiniteNumber(value));
    return config.items.map((item, index) => ({ ...item, index, color: actualColor(item, index) }))
      .filter(item => item.tags.length && (!item.series || hasPlan(item.series)));
  }
  /* 실제 값을 읽을 범위: 표 첫 칸 ~ 마지막 칸 시각(고친 날짜·시각 그대로). dates = 그 사이 날짜 중 오늘(5분 전)까지 */
  function actualWindow(plan, wall = nowWall(), list = hours(plan)) {
    const stamps = columnClocks(plan, list).map(c => wallMs(c.date, c.time));
    if (stamps.length < 2 || stamps.some(value => !Number.isFinite(value))) return null;
    const start = stamps[0], end = stamps[stamps.length - 1], ready = Math.floor((wall - 5 * 60000) / 60000) * 60000;
    const dates = [], last = Math.min(end, ready);
    for (let day = Date.UTC(new Date(start).getUTCFullYear(), new Date(start).getUTCMonth(), new Date(start).getUTCDate()); day <= last; day += 86400000) {
      dates.push(new Date(day).toISOString().slice(0, 10));
    }
    return { start, end, ready, dates };
  }
  /* 서버가 날짜별로 돌려준 1분 값을 TAG별 [벽시계 ms, 값] 목록으로 합친다(같은 분이면 나중 결과).
     parts: [{ intervalStart: 'YYYY-MM-DDTHH:MM:SS+09:00', tags: { TAG: { values: [...] } } }] */
  function actualMerge(parts) {
    const byTag = new Map();
    for (const part of parts || []) {
      const start = Date.parse(String(part?.intervalStart || '')) + 9 * 3600000;
      if (!Number.isFinite(start) || !part.tags || typeof part.tags !== 'object') continue;
      for (const [tag, entry] of Object.entries(part.tags)) {
        if (!Array.isArray(entry?.values)) continue;
        const minutes = byTag.get(tag) || new Map();
        entry.values.forEach((value, index) => { if (isFiniteNumber(value)) minutes.set(start + index * 60000, value); });
        byTag.set(tag, minutes);
      }
    }
    return Object.fromEntries([...byTag].map(([tag, minutes]) => [tag, [...minutes].sort((a, b) => a[0] - b[0])]));
  }
  /* 항목 하나의 곡선: TAG가 여럿이면 그 분에 값이 있는 TAG끼리 평균 */
  function actualItemPoints(item, data) {
    const sums = new Map();
    for (const tag of item.tags) {
      for (const [wall, value] of data?.[tag] || []) {
        const entry = sums.get(wall) || [0, 0];
        entry[0] += value; entry[1] += 1; sums.set(wall, entry);
      }
    }
    return [...sums].sort((a, b) => a[0] - b[0]).map(([wall, [sum, count]]) => [wall, sum / count]);
  }
  /* 그 시각 값: 1분 값 사이는 직선으로(앞뒤 값이 10분 넘게 떨어져 있으면 없음) */
  function actualValueAt(points, wall, maxGap = 10 * 60000) {
    if (!points?.length || !Number.isFinite(wall)) return null;
    let lo = 0, hi = points.length - 1;
    if (wall < points[0][0] || wall > points[hi][0]) return null;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (points[mid][0] <= wall) lo = mid; else hi = mid; }
    const [t0, v0] = points[lo], [t1, v1] = points[hi];
    if (t0 === wall) return v0;
    if (t1 === wall) return v1;
    if (t1 - t0 > maxGap) return null;
    return v0 + (v1 - v0) * (wall - t0) / (t1 - t0);
  }
  /* 벽시계 시각 → 그래프 칸 위치(0부터 소수). 표 첫 칸 ~ 마지막 칸 밖이면 null(nowColumn과 같은 비례) */
  function wallIndex(plan, wall, list = hours(plan), stamps = columnClocks(plan, list).map(c => wallMs(c.date, c.time))) {
    if (!Number.isFinite(wall) || stamps.length < 2 || wall < stamps[0] || wall > stamps[stamps.length - 1]) return null;
    for (let index = 0; index < stamps.length - 1; index++) {
      const from = stamps[index], to = stamps[index + 1];
      if (wall >= from && wall <= to) return index + (to > from ? (wall - from) / (to - from) : 0);
    }
    return null;
  }
  /* 실제 시점(12시 실제 압력 값을 보고 유량·압력을 나눠 씀, 사용자 12-23 16:33 연료 전환은 빼고 연료전환완료만):
     값이 빈 분(자료 없음)은 앞 상태가 이어진 것으로 본다.
     - 보일러 점화 = 유량이 생겨 5분 넘게 이어진 구간의 시작(유량 TAG가 없으면 압력 0.1 초과).
       그런 구간이 여럿이면 계획 점화 시각(anchors.ignition)에 가장 가까운 것 — 정지부터 그린 계획(12/22 #2 밸브 정비)은
       정지 직후에도 Start-up 버너에 LNG를 써서(12/22 00:13~01:12) 첫 구간이 점화가 아님(실제 점화 18:10). anchors가 없으면 첫 구간
     - 연료전환완료 = 버너 입구 압력이 0 가까이 떨어져 끝까지 30분 넘게 이어진 구간의 시작(압력 TAG가 없으면 유량), 점화 뒤만.
       (예전 V2~V4 'Coal 점화'·V5 '연료 전환'(Coal Feeder 3대째)은 연료전환완료와 같이 보이면 헷갈려서 뺌 — 사용자 12-23 15:40·16:33)
     - Tie-in = MOV 닫힘 → 열림, Tie-out = 열림 → 닫힘. 여럿이면 계획 시각(anchors.tieIn·tieOut)에 가장 가까운 것, 없으면 첫 번째.
       정지부터 그린 계획은 Tie-out(12/21 23:56)이 Tie-in(12/23 00:07)보다 먼저
     range = { start, end }(그래프 첫 칸 ~ 마지막 칸 시각)를 주면 그 밖의 값은 쓰지 않는다(그래프 끝 뒤 Tie-out 등은 안 나옴). 없으면 null
     anchors = { ignition, tieIn, tieOut }(계획 시각, 벽시계 ms — 숫자가 아니면 안 씀) */
  const isPressureTag = tag => /CP\d/.test(tag);
  const nearestTo = (list, anchor) => !list.length ? null : !Number.isFinite(anchor) ? list[0]
    : list.reduce((best, wall) => Math.abs(wall - anchor) < Math.abs(best - anchor) ? wall : best);
  function actualMarks(config, data, range = null, anchors = null) {
    const inRange = points => range ? points.filter(([wall]) => wall >= range.start && wall <= range.end) : points;
    const series = tags => tags.length ? inRange(actualItemPoints({ tags }, data)) : [];
    const runs = (points, limit) => {
      const list = [];
      for (const [wall, value] of points) {
        const state = value > limit, last = list[list.length - 1];
        if (last && last.state === state) last.to = wall; else list.push({ state, from: wall, to: wall });
      }
      return list;
    };
    const peakOf = points => points.reduce((max, [, value]) => Math.max(max, value), 0);
    const lastOff = (list, after) => {
      const last = list[list.length - 1];
      return last && !last.state && last.from > after && last.to - last.from >= 30 * 60000 && list[list.length - 2]?.state ? last.from : null;
    };
    const flowTags = config.marks.gas.filter(tag => !isPressureTag(tag)), pressTags = config.marks.gas.filter(isPressureTag);
    const fire = series(flowTags.length ? flowTags : pressTags), firePeak = peakOf(fire);
    const fireRuns = runs(fire, Math.max(flowTags.length ? ACTUAL_GAS_ON.flow : ACTUAL_GAS_ON.pressureFire, firePeak * ACTUAL_GAS_ON.share));
    const lit = fireRuns.filter((run, index) => run.state && run.to - run.from >= 5 * 60000 && index > 0 && !fireRuns[index - 1].state).map(run => run.from);
    const ignition = nearestTo(lit, anchors?.ignition);
    let fuelDone = null;
    if (ignition !== null) {
      const press = series(pressTags);
      fuelDone = pressTags.length ? lastOff(runs(press, Math.max(ACTUAL_GAS_ON.pressureGone, peakOf(press) * ACTUAL_GAS_ON.share)), ignition) : lastOff(fireRuns, ignition);
    }
    const mov = runs(series(config.marks.mov), ACTUAL_MOV_ON - 1e-9);
    const turned = open => mov.filter((run, index) => run.state === open && index > 0 && mov[index - 1].state !== open).map(run => run.from);
    return { ignition, fuelDone, tieIn: nearestTo(turned(true), anchors?.tieIn), tieOut: nearestTo(turned(false), anchors?.tieOut) };
  }
  /* 계획의 '연료전환완료' 시각: 주요 작업 메모에 '연료전환완료'(띄어 써도)를 적은 첫 hour. 없으면 null */
  function fuelDoneHour(plan) {
    const hit = Object.entries(plan?.events || {}).map(([hour, text]) => [Number(hour), String(text || '')])
      .filter(([hour, text]) => Number.isFinite(hour) && /연료\s*전환\s*완료/.test(text)).sort((a, b) => a[0] - b[0])[0];
    return hit ? hit[0] : null;
  }
  /* 실제 연료전환완료와 비교할 계획 시점 { name, hour }: 주요 작업 메모 '연료전환완료' hour, 그런 메모가 없으면 위쪽 '연료 전환' hr
     (12/22 #2 밸브 정비 계획처럼 연료 시점을 '연료 전환' 하나만 적은 계획). 둘 다 없으면 hour null */
  function fuelDonePlan(plan) {
    const done = fuelDoneHour(plan);
    if (done !== null) return { name: '연료전환완료', hour: done };
    return { name: '연료 전환', hour: isFiniteNumber(plan?.fuelSwitchHour) ? plan.fuelSwitchHour : null };
  }
  /* 계획의 Tie-out 시각: 주요 작업 메모에 'Tie-out'(대소문자·띄어쓰기·'-' 상관없이)을 적은 첫 hour. 없으면 null(12/22 계획 -19 '#2 Tie-out 및 정지') */
  function tieOutHour(plan) {
    const hit = Object.entries(plan?.events || {}).map(([hour, text]) => [Number(hour), String(text || '')])
      .filter(([hour, text]) => Number.isFinite(hour) && /tie\s*-?\s*out/i.test(text)).sort((a, b) => a[0] - b[0])[0];
    return hit ? hit[0] : null;
  }
  /* 표: 칸마다 계획 값과 그 시각 실제 값(차이 = 실제 − 계획) */
  function actualCompare(plan, item, points, list = hours(plan)) {
    return columnClocks(plan, list).map((c, index) => {
      const hour = list[index], planned = item.series ? plan.series[item.series]?.[String(hour)] : undefined;
      const actual = actualValueAt(points, wallMs(c.date, c.time));
      return { hour, plan: isFiniteNumber(planned) ? planned : null, actual,
        diff: isFiniteNumber(planned) && isFiniteNumber(actual) ? actual - planned : null };
    });
  }

  /* ---------------- 상황 고르기(SITUATION_PICKER_V1, 12-24) ----------------
     사용자 12-24 '기동·정지 때 이런 조건이면 바로 쓸 수 있게 골라서 — 지금은 나만 알고 다른 사람은 모를 것 같음':
     [새 계획] → 상황(기동 Cold·Warm·Hot / 정지 긴급정비·계획정비·재기동 대기) → 기준 커브·주요 작업이 채워진 계획.
     기준 = 기동/정지 절차서(2021-01-12) 운전 데이터(아래 PROCEDURE_POINTS: 분 → 값, Cyclone L/R은 평균, Load는 BLR Master — 차트 Load와 같은 TAG HICUM04BLR),
     엑셀 긴급정비 표준, 팀 표준(저장한 계획을 [표준으로 등록] — 서버 startup_shutdown_templates).
     절차서 값은 정시 칸에 기록 사이를 직선으로 나눠 넣는다. 기록 밖은 비움(정한 곳만: 정지 전 처음 값 유지, Full Load 뒤 유지, 꺼진 보일러 0).
     절차서는 1·2호기·터빈이 모두 서고 서는 기록이라 선택한 호기(절차서를 따르는 보일러)만 채우고 다른 호기 Load는 비운다(개요에 적음).
     계획에는 situation(상황 key)만 더 저장한다. */
  const SITUATIONS = Object.freeze({
    startup: Object.freeze([
      // 조건 = 15 CFBC Boiler 기동 운전지침서 Rev.3(2025-06-30) 3.4 · 터빈 CTO 8.a(START_CONDITION_V1에서 예전 절차서 96·56·12시간 대신)
      Object.freeze({ key: 'cold', name: 'Cold Start', sub: '정비 후 기동', when: 'Bed 350℃ 미만 · 정지 48시간 넘음 · 터빈 HP<160 또는 IP<200℃', word: 'Cold Start-Up Curve' }),
      Object.freeze({ key: 'warm', name: 'Warm Start', sub: '짧게 정지한 뒤 기동', when: 'Bed 350~650℃ · 정지 8~48시간 · 터빈 HP 160~410 / IP 200~380℃', word: 'Warm Start-Up Curve' }),
      Object.freeze({ key: 'hot', name: 'Hot Start', sub: '트립 후 재기동', when: 'Bed 650℃ 넘음 · 정지 8시간 이내 · 터빈 HP>410·IP>380℃', word: 'Hot Start-Up Curve' })
    ]),
    shutdown: Object.freeze([
      Object.freeze({ key: 'emergency', name: '긴급정비 정지', sub: '설비 이상으로 급히 세울 때', when: '정지 시간·호기만 넣으면 냉각속도 표로 온도·작업 시각 계산', word: '' }),
      Object.freeze({ key: 'planned', name: '계획정비 정지', sub: '정비 일정에 맞춰 세울 때', when: '감발 → 소화·Bottle up → 강제 냉각 → 내부 점검', word: '계획정비' }),
      Object.freeze({ key: 'standby', name: '단순 정지·재기동 대기', sub: '정비 없이 세웠다가 다시 기동', when: 'Bed 650℃ 넘을 때(8시간 이내) 재기동 = Hot, 350℃ 넘을 때 = Warm Start', word: '재기동 대기' })
    ])
  });
  const situationOf = (kind, key) => (SITUATIONS[kind === 'shutdown' ? 'shutdown' : 'startup'] || []).find(item => item.key === key) || null;
  /* 절차서 운전 기록(startup-procedure-data.js와 같은 값 — 테스트가 확인). 분은 절차서 기준 시점(기동 = Burner 점화, 정지 = 소화 & Bottle up)부터 */
  const PROCEDURE_POINTS = Object.freeze({
    cold: Object.freeze({ // 20/10/29 #2 보일러(Lead) Cold Start: Load = Lead BLR Master, 930분 Full Load는 BLR Load(Lead)
      temp: [[0, 47], [60, 104], [110, 167], [140, 235], [165, 243], [190, 281], [230, 328.5], [330, 435], [410, 554.21], [420, 537], [470, 602.5], [480, 681]],
      load: [[0, 2], [60, 3.4], [110, 6.5], [140, 8.9], [165, 10.6], [190, 11], [230, 13.1], [330, 16.8], [410, 20.8], [420, 22.2], [440, 24.4], [455, 30.1], [470, 28.3], [480, 31.6],
        [500, 28.5], [550, 28.9], [640, 55], [680, 62], [780, 64.3], [930, 96]],
      output: [[550, 0], [640, 44.8], [680, 46], [780, 70], [930, 169.6]]
    }),
    hot: Object.freeze({ // 20/10/16 #2(Lead) 운전 중 #1 보일러 트립 → #1 재기동: Load = 재기동 보일러(Lag) BLR Master, 330분 Full Load는 BLR Load(Lag)
      temp: [[0, 609.5], [30, 662.5], [70, 677.5], [100, 794]],
      load: [[70, 29.4], [100, 31], [110, 33], [120, 35], [160, 35], [200, 39], [330, 99.6]],
      output: [[120, 46.5], [160, 79.1], [200, 105.8], [330, 169.6]]
    }),
    shutdown: Object.freeze({ // Shut-down Procedure: Lag 먼저 Tie-out, Lead 소화 & Bottle up — Load = Lead BLR Master
      temp: [[-100, 775], [-20, 715], [-5, 685.5], [0, 549], [60, 505.5], [390, 343], [980, 190], [1010, 189], [1170, 167], [3480, 63]],
      load: [[-245, 86.6], [-230, 80], [-180, 90], [-160, 80], [-130, 49.1], [-129, 44], [-100, 28.6], [-20, 10.3]],
      output: [[-245, 169.6], [-230, 141], [-180, 90], [-160, 72], [-130, 40]]
    })
  });
  /* 정시 칸 값: 기록 사이는 직선, 기록과 같은 분이면 그 값. before/after: 'hold'(처음·마지막 값 유지) | 'off'(0, 0시 전 칸만) | 숫자 | 없음(비움).
     zero: [a, b] → a분 < 칸 ≤ b분은 0(터빈·보일러 정지 뒤). digits = 소수 자리 */
  function procedureValues(points, list, { before = null, after = null, zero = null, digits = 1 } = {}) {
    const out = {}, round = value => Math.round(value * 10 ** digits) / 10 ** digits;
    const first = points[0], last = points[points.length - 1];
    for (const hour of list) {
      const minute = hour * 60;
      let value = null;
      if (zero && minute > zero[0] && minute <= zero[1]) value = 0;
      else if (minute < first[0]) value = before === 'hold' ? first[1] : before === 'off' ? (hour < 0 ? 0 : null) : isFiniteNumber(before) ? before : null;
      else if (minute > last[0]) value = after === 'hold' ? last[1] : isFiniteNumber(after) ? after : null;
      else {
        const index = points.findIndex(point => point[0] >= minute);
        const [m1, v1] = points[index];
        if (m1 === minute) value = v1;
        else { const [m0, v0] = points[index - 1]; value = v0 + (v1 - v0) * (minute - m0) / (m1 - m0); }
      }
      if (value !== null) out[String(hour)] = round(value);
    }
    return out;
  }
  /* 상황별 기준(절차서) — 칸, 값 채우는 방법, 주요 작업(정시 칸, 60자 이내), 주요 시점, 개요 */
  const PROCEDURE_STANDARDS = Object.freeze({
    cold: Object.freeze({
      kind: 'startup', situation: 'cold', points: 'cold', hours: [-7, -2, -1, ...Array.from({ length: 17 }, (_, index) => index)],
      fill: { temp: { digits: 0 }, load: { before: 'off', after: 'hold' }, output: { after: 'hold' } },
      events: { '-7': '보일러 수질 개선 (2회 충배수)', '-2': 'Drum 충수', '-1': 'Draft·Ash System 기동 · Bed Material 투입 · Leak Test · Purge',
        0: 'Start-Up Burner B 점화', 1: 'Burner C·D 점화 · FBHE 챔버 유량 조절', 2: 'Burner A 점화 · Steam Line Vent Close', 3: 'Steam Line Drain Close · HP Bypass Valve',
        4: 'HP Heater #6 · LP Process Steam Service', 5: 'Condenser Vacuum-Up · LP By-Pass · SCR 기동', 6: 'Condensate Pump 추가 기동 · Limestone 투입',
        7: '연료 전환: LNG → Coal Feeder B·C·D·A', 8: 'SDA 기동 · Feed water Pump 추가 · TBN Rolling', 9: 'Synchronization', 10: 'TBN Follow Mode', 11: 'Tie-In 시작',
        13: 'Main Steam Pressure Up', 15: 'Full Load' },
      milestones: { ignitionHour: 0, fuelSwitchHour: 7, tieInHour: 11 },
      overview: ['기준: 기동/정지 절차서(2021-01-12) Cold Start-up — 20/10/29 #2 보일러(Lead) 운전 데이터',
        '1·2호기·터빈이 모두 정지한 뒤 기동하는 기록입니다 — 선택한 호기만 채우고 다른 호기 Load는 비워 두었습니다',
        'Cyclone Outlet Temp는 절차서 기록이 있는 칸(8시간, 681℃)까지 · 기록의 승온 속도는 지금 승온율 기준보다 빨라 빨간 칸으로 보입니다']
    }),
    hot: Object.freeze({
      kind: 'startup', situation: 'hot', points: 'hot', hours: [-1, 0, 1, 2, 3, 4, 5, 6],
      fill: { temp: { digits: 0 }, load: { before: 'off', after: 'hold' }, output: { after: 'hold' } },
      events: { '-1': 'MFT 발생 (보일러 트립)', 0: 'Start-Up Burner 점화(#B·C·D·A) · Coal Feeder #B 기동', 1: 'Coal 전소(연료 전환) · TBN Rolling · Synchronization',
        2: 'TBN Follow Mode · Tie-In (HP Bypass PCV Close 시작)', 3: 'Main Steam Pressure Up', 5: 'Full Load' },
      milestones: { ignitionHour: 0, fuelSwitchHour: 1, tieInHour: 2 },
      overview: ['기준: 기동/정지 절차서(2021-01-12) Hot Start-up — 20/10/16 #2(Lead) 운전 중 #1 보일러 트립 후 재기동 데이터',
        '선택한 호기 = 트립 뒤 다시 기동하는 보일러 · 다른 호기 Load는 비워 두었습니다',
        'Cyclone Outlet Temp는 절차서 기록이 있는 칸(1시간)까지입니다']
    }),
    planned: Object.freeze({
      kind: 'shutdown', situation: 'planned', points: 'shutdown', hours: [-5, -4, -3, -2, -1, 0, 1, 2, 4, 6, 8, 10, 12, 16, 19, 24, 31, 40, 48, 58],
      fill: { temp: { digits: 0 }, load: { before: 'hold', zero: [-20, 0] }, output: { before: 'hold', zero: [-130, 0] } },
      events: { '-5': 'Full Load', '-4': 'Bed Ash Cooler 기동 · Load Down (Plant Master 80%)', '-3': 'Lag Tie-Out · SDA 정지 · TBN Shut Down · Bypass 운전',
        '-2': 'Lead 부하 감발(28%) · 연료 전환 Coal → LNG', '-1': 'Burner 전소 · Limestone·SDA·SCR 정지', 0: '보일러 소화 & Bottle up',
        1: 'Condenser 진공 파괴 · MCWP 정지', 6: '보일러 강제 냉각 시작', 16: 'Combustor·FBHE Manhole 개방 · BFP·COP 정지', 19: 'Vent & Drain Valve Open (Main Steam·RH)',
        31: 'Bag Filter·Fly Ash·Draft System 정지 (유동적)', 58: 'FBHE Sand 배출·보일러 내부 점검 가능' },
      overview: ['기준: 기동/정지 절차서(2021-01-12) Shut-down Procedure — Lag 보일러 먼저 Tie-out, Lead 보일러 소화 & Bottle up',
        '선택한 호기 = 마지막에 소화하는 보일러(Lead) · 발전량은 터빈까지 정지하는 기록 · 다른 호기 Load는 비워 두었습니다',
        'Cyclone Out Temp는 절차서 기록(강제 냉각·Manhole 개방·FBHE Sand 배출 시점) 사이를 이었습니다']
    }),
    standby: Object.freeze({
      kind: 'shutdown', situation: 'standby', points: 'shutdown', hours: [-5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6],
      fill: { temp: { digits: 0 }, load: { before: 'hold', zero: [-20, 0] }, output: { before: 'hold', zero: [-130, 0] } },
      events: { '-5': 'Full Load', '-4': 'Bed Ash Cooler 기동 · Load Down (Plant Master 80%)', '-3': 'Lag Tie-Out · SDA 정지 · TBN Shut Down · Bypass 운전',
        '-2': 'Lead 부하 감발(28%) · 연료 전환 Coal → LNG', '-1': 'Burner 전소 · Limestone·SDA·SCR 정지', 0: '보일러 소화 & Bottle up', 1: 'Bottle up 보온 유지 · 재기동 대기' },
      overview: ['기준: 기동/정지 절차서(2021-01-12) Shut-down Procedure의 감발 ~ 소화 & Bottle up, 그 뒤 강제 냉각 전 자연 냉각 6시간 기록',
        '선택한 호기 = 정지하는 보일러 · 발전량은 터빈까지 정지하는 기록 · 다른 호기 Load는 비워 두었습니다'],
      notes: '재기동 조건(CFBC Boiler 기동 운전지침서 Rev.3): Bed 온도 650℃ 넘음·정지 8시간 이내 = Hot Start / 350~650℃·8~48시간 = Warm Start / 350℃ 미만·48시간 넘음 = Cold Start · 터빈은 HP·IP 메탈 온도(CTO)로 따로 봄'
    })
  });
  /* 실적 표준(HISTORY_V1) — 12-24 사용자 '기동 및 정지 커브는 24년부터 진행한 실적을 확인하여 기본 양식을 만들어 주면 돼 / 내가 준 태그번호로 확인해 보면 알 수 있을 거야'.
     2024-01 이후 교대 업무일지(BCO1·BCO2·TO·파트장)로 기동·정지를 찾고, 그 날짜의 DataPARC 1분 값(사용자 TAG)을 읽어 만든 시간별 값.
     기동: 0시 = 보일러 점화(LNG 유량 30 넘게 1시간 이상 이어진 첫 시각). 점화 → 연료전환완료(LNG 0) → Tie-in(Main Steam Supply MOV 열림) → Full Load(그 호기 Load 88%)
       각 단계를 여러 건의 중간 길이로 맞춰 늘이고 줄인 뒤 시간별 중간값(그래서 주요 시점과 커브가 맞는다).
     정지: 0시 = Tie-out(Main Steam Supply MOV 닫힘) 또는 소화 — 시간별 중간값.
     값: temp = 그 호기 Cyclone Outlet 좌·우 평균, load = 그 호기 BLR Master(HICUM04BLRn), other = 다른 호기(비면 null), output = 발전량(MKA10CE001-XE01_V2).
     값 배열은 hours와 같은 순서, null = 빈 칸. 아래 HISTORY_BEGIN~END는 실적 분석 스크립트가 만든 값(손으로 고치지 말 것) */
  // HISTORY_BEGIN
  const HISTORY_STANDARDS = Object.freeze({
    cold: Object.freeze({
      kind: "startup", situation: "cold", name: "실적 표준", detail: "2024~ 실적 5건 중간값 · 연료전환완료 7h → Tie-in 12h → Full Load 14h",
      hours: [-2, -1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16],
      temp: [42, 40, 59, 143, 224, 300, 380, 477, 517, 581, 618, 679, 702, 744, 732, 800, 845, 856, 846],
      load: [0, 0, 1, 9, 14, 19, 24, 27, 29, 26, 30, 31, 31, 35, 31, 54, 90, 95, 94],
      other: [92, 91, 93, 92, 92, 92, 92, 93, 90, 88, 88, 84, 84, 72, 70, 77, 91, 95, 94],
      output: [73, 72, 71, 73, 71, 69, 68, 68, 64, 69, 66, 62, 70, 63, 61, 113, 154, 169, 170],
      milestones: {"ignitionHour": 0, "fuelSwitchHour": 7, "tieInHour": 12},
      rateMarks: false,
      events: {
        "-2": "Drum 수세 · Coal·Bio 잔탄 제거 · 유동사(Bed Material) 투입",
        "-1": "Draft System 기동(SA·PA Fan, FBHE·Seal Pot Blower) · Purge",
        "0": "Start-Up Burner 점화 (#B → #C → #D → #A)",
        "2": "Demi → Feed Water 전환 · Burner 추가 점화",
        "4": "Main Steam 30 barg · Main Steam Drain Close",
        "6": "SCR Ammonia 기동 · Coal Feeder 기동(연료 전환 시작)",
        "7": "연료전환완료 (LNG Burner 소화)",
        "8": "SDA Atomizer 투입",
        "11": "Steam Blowing · Main Steam 응축수 Drain · Bio·유기성 최소(Tie-in 준비)",
        "12": "Tie-in (Main Steam 130 barg · 510℃)",
        "13": "Bio System 기동 · 부하 상승",
        "14": "C.C Mode 전환 · Full Load (170 MW)"
      },
      overview: [
        "기준: 2024년 이후 Cold 기동 실적 5건(DataPARC 1분 값) 시간별 중간값 — 2025-10-21 #2 · 2025-10-26 #2 · 2025-12-10 #2 · 2026-06-05 #1 · 2026-12-20 #2",
        "0시 = Start-Up Burner 점화(LNG 유량이 1시간 넘게 이어진 첫 시각) · 연료전환완료 = LNG 0 · Tie-in = Main Steam Supply MOV 열림 · Full Load = 그 호기 Load 88%",
        "실적 걸린 시간(중간값): 연료전환완료 7.3h · Tie-in 11.8h · Full Load 13.9h (빠른 실적 6.5/8.7/10.2h, 느린 실적 14.5/18.3/20.1h)",
        "다른 호기 운전 중(Load 약 90%)에 한 호기를 기동한 실적 — 다른 호기 Load·발전량도 실적 중간값입니다",
        "Cyclone 출구 승온은 실적에서 시간당 약 80℃(승온율 기준 550℃ 미만 40℃/h보다 빠름) — 승온율 초과 표시는 꺼 두었습니다(표 위 체크로 켤 수 있음)"
      ],
      cases: [{"event": "2025-10-21-cold", "unit": "unit2", "ignition": "2025-10-21 14:19", "fuelDoneH": 7.32, "tieInH": 11.77, "fullLoadH": 13.6, "stopHours": 87.5, "bed": 98}, {"event": "2025-10-26", "unit": "unit2", "ignition": "2025-10-26 06:23", "fuelDoneH": 6.67, "tieInH": 8.7, "fullLoadH": 10.2, "stopHours": 68.2, "bed": 111}, {"event": "2025-12-10-cold", "unit": "unit2", "ignition": "2025-12-10 02:21", "fuelDoneH": 6.52, "tieInH": 10.08, "fullLoadH": 13.92, "stopHours": 131.8, "bed": 63}, {"event": "2026-06-05-cold", "unit": "unit1", "ignition": "2026-06-05 02:14", "fuelDoneH": 10.77, "tieInH": 16.78, "fullLoadH": 18.28, "stopHours": 300.9, "bed": 41}, {"event": "2026-12-20-cold", "unit": "unit2", "ignition": "2026-12-20 09:47", "fuelDoneH": 14.45, "tieInH": 18.28, "fullLoadH": 20.12, "stopHours": 200.7, "bed": 75}]
    }),
    warm: Object.freeze({
      kind: "startup", situation: "warm", name: "실적 표준", detail: "2024~ 실적 2건 중간값 · 연료전환완료 3h → Tie-in 5h → Full Load 7h",
      hours: [-2, -1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
      temp: [320, 314, 277, 394, 493, 591, 649, 684, 762, 829, 840, 844],
      load: [0, 0, 2, 19, 27, 32, 28, 29, 55, 91, 94, 92],
      other: [92, 92, 92, 90, 90, 88, 78, 72, 82, 93, 94, 92],
      output: [60, 64, 67, 66, 63, 62, 60, 64, 110, 153, 170, 170],
      milestones: {"ignitionHour": 0, "fuelSwitchHour": 3, "tieInHour": 5},
      rateMarks: false,
      events: {
        "-1": "Draft System 기동 · Purge",
        "0": "Start-Up Burner 점화",
        "1": "Burner 추가 점화 · 승온",
        "2": "Coal Feeder 기동(연료 전환 시작) · Bio·유기성 정지(Tie-in 대비)",
        "3": "연료전환완료 (LNG Burner 소화)",
        "4": "Main Steam 응축수 Drain · 부하 조정(Tie-in 준비)",
        "5": "Tie-in (Main Steam 130 barg)",
        "6": "Bio System 기동 · 부하 상승",
        "7": "Full Load (170 MW)"
      },
      overview: [
        "기준: 2024년 이후 Warm 기동 실적 2건(DataPARC 1분 값) 시간별 중간값 — 2025-02-20 #1 · 2026-12-22 #2",
        "0시 = Start-Up Burner 점화(LNG 유량이 1시간 넘게 이어진 첫 시각) · 연료전환완료 = LNG 0 · Tie-in = Main Steam Supply MOV 열림 · Full Load = 그 호기 Load 88%",
        "실적 걸린 시간(중간값): 연료전환완료 3.3h · Tie-in 5.0h · Full Load 6.7h (빠른 실적 2.3/4.0/5.5h, 느린 실적 4.3/6.0/8.0h)",
        "정지 약 18시간 뒤 재기동한 실적 — 정지 시간으로는 Warm(8~48시간)이지만 Bed 온도는 점화 때 145~193℃였습니다(Bottle up 중 Bed 온도가 빨리 내려감)",
        "다른 호기 운전 중 실적 — 다른 호기 Load·발전량도 실적 중간값 · 승온율 초과 표시는 꺼 두었습니다",
        "2025-06-01·06-02 재기동은 O/H 직후 시운전 중 Plant 재기동(터빈 정지, 두 보일러 함께 기동)이라 넣지 않았습니다"
      ],
      cases: [{"event": "2025-02-20-warm", "unit": "unit1", "ignition": "2025-02-20 20:06", "fuelDoneH": 2.25, "tieInH": 4.0, "fullLoadH": 5.5, "stopHours": 18.3, "bed": 193}, {"event": "2026-12-22-warm", "unit": "unit2", "ignition": "2026-12-22 18:10", "fuelDoneH": 4.25, "tieInH": 5.95, "fullLoadH": 7.95, "stopHours": 18.2, "bed": 145}]
    }),
    hot: Object.freeze({
      kind: "startup", situation: "hot", name: "실적 표준", detail: "2024-06-10 Plant 트립 → Bottle up 3시간 뒤 재기동 실적 · Lag Tie-in 5h → Full Load 7h",
      hours: [-3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
      temp: [648, 658, 630, 529, 557, 678, 745, 742, 830, 855, 872, 873, 870],
      load: [0, 0, 0, 3, 24, 27, 30, 29, 59, 74, 92, 96, 86],
      other: [0, 0, 0, 0, 4, 21, 32, 28, 28, 34, 79, 96, 86],
      output: [0, 0, 0, 0, 0, 0, 0, 0, 41, 90, 132, 155, 154],
      milestones: {"ignitionHour": 0, "fuelSwitchHour": 2, "tieInHour": 5},
      rateMarks: false,
      events: {
        "-3": "TBN 비상정지 → Coal Feeder Trip · Draft 정지 · Bottle up",
        "0": "Lead 보일러 Start-Up Burner 점화",
        "1": "Lag 보일러 Start-Up Burner 점화",
        "2": "연료전환완료 (Lead, LNG → Coal)",
        "3": "Lead Main Steam MOV Open · TBN Start(Rolling)",
        "4": "TBN Synchro(계통 병입)",
        "5": "Lag 보일러 Tie-in",
        "7": "Full Load"
      },
      overview: [
        "기준: 2024-06-10 Plant 트립(TBN 비상정지로 보일러 2대 Coal Feeder Trip) → Bottle up 3시간 → 재기동 실적 1건(DataPARC 1분 값)",
        "선택한 호기 = 먼저 점화하는 Lead 보일러(실적 #1), 다른 호기 = 1시간 뒤 점화한 Lag 보일러(실적 #2) · 0시 = Lead Start-Up Burner 점화",
        "실적 걸린 시간: 연료전환완료 2.1h · Lead MOV Open 2.5h · TBN Synchro 4.2h · Lag Tie-in 5.3h · Full Load 약 7h",
        "점화 때 Cyclone 출구 593℃ · Bed 284℃(Bottle up 중 Bed 온도가 빨리 내려감) · 승온율 초과 표시는 꺼 두었습니다"
      ],
      cases: [{"event": "2024-06-10-hot", "unit": "unit1", "ignition": "2024-06-10 22:44", "fuelDoneH": 2.13, "tieInH": 2.48, "fullLoadH": 6.82, "stopHours": 3.3, "bed": 284}]
    }),
    emergency: Object.freeze({
      kind: "shutdown", situation: "emergency", name: "실적 표준", detail: "2024~ 실적 5건 중간값 · Tie-out 뒤 강제 냉각 · 12h 175℃ → 24h 93℃",
      hours: [-4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 16, 20, 24, 28, 32, 40, 48],
      temp: [869, 866, 871, 875, 826, 567, 519, 475, 396, 349, 307, 261, 237, 215, 197, 185, 175, 155, 126, 108, 93, 75, 64, 51, 53],
      load: [93, 93, 93, 95, 27, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      other: [93, 93, 93, 95, 94, 94, 90, 94, 94, 94, 94, 96, 94, 94, 93, 93, 91, 91, 92, 95, 95, 94, 94, 94, 92],
      output: [170, 170, 170, 170, 101, 68, 68, 71, 73, 75, 76, 70, 75, 72, 72, 71, 71, 71, 72, 75, 74, 75, 74, 75, 69],
      events: {
        "-1": "설비 이상 확인 · 정지 결정",
        "0": "Tie-out (Main Steam MOV Close) · Coal Feeder 정지 → 보일러 정지",
        "1": "강제 냉각 시작 · Bed Ash Cooler 3대 배출 · Atomizer 취외 · SCR 정지",
        "2": "Feed Water·Main Steam MOV E/Q Close · Ring Header Drain Open",
        "6": "SA·PA Fan 외기 → 내기 Damper 전환",
        "8": "FBHE Manhole 개방 · FBHE 유동사 배출 시작",
        "12": "Initial Filling Valve Open → Drum 충수·배수로 강제 냉각",
        "20": "FBHE 유동사 배출 완료 · 내부 점검(고온이면 냉각 뒤)",
        "28": "PA·SA Fan 정지 · 연소실 Bed 진공카 배출"
      },
      overview: [
        "기준: 2024년 이후 설비 이상으로 세우고 강제 냉각한 정지 실적 5건(DataPARC 1분 값) 시간별 중간값 — 2025-10-17 #2 · 2025-10-23 #2 · 2025-12-04 #2 · 2026-05-23 #1 · 2026-12-12 #2",
        "0시 = Tie-out(Main Steam Supply MOV 닫힘) · 선택한 호기 = 정지한 보일러, 다른 호기 = 계속 운전한 보일러(Load 약 95%)",
        "Cyclone 출구(중간값): 0시 826℃ → 2h 519 → 6h 307 → 12h 175 → 24h 93 → 48h 53℃",
        "정비하려고 세운 정지는 강제 냉각(Draft·Bed Ash Cooler·Drum 충수)으로 빨리 식음 — 다시 기동하려고 Bottle up으로 둔 정지는 [단순 정지·재기동 대기] 실적 표준"
      ],
      cases: [{"event": "2025-10-17-emergency", "unit": "unit2", "zero": "2025-10-17 22:48"}, {"event": "2025-10-23-emergency", "unit": "unit2", "zero": "2025-10-23 10:08"}, {"event": "2025-12-04-trip", "unit": "unit2", "zero": "2025-12-04 14:30"}, {"event": "2026-05-23-mft", "unit": "unit1", "zero": "2026-05-23 13:21"}, {"event": "2026-12-12-emergency", "unit": "unit2", "zero": "2026-12-12 01:03"}]
    }),
    planned: Object.freeze({
      kind: "shutdown", situation: "planned", name: "실적 표준", detail: "2024~ 실적 3건 중간값 · 감발 → Lag Tie-out → Lead 소화 → 강제 냉각 · 24h 126℃",
      hours: [-6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 16, 20, 24, 28, 32],
      temp: [884, 883, 882, 882, 850, 847, 682, 651, 624, 604, 585, 566, 548, 531, 515, 498, 477, 406, 353, 300, 245, 176, 126, 100, 83],
      load: [96, 94, 96, 73, 39, 47, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      other: [96, 87, 64, 19, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      output: [170, 169, 150, 80, 42, 27, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      events: {
        "-5": "Lead 보일러 전환 · TBN Follow · 부하 감발 시작",
        "-4": "Lag Coal Feeder Empty(차례로 정지)",
        "-3": "Lag Start-Up Burner 점화 · Lag Tie-out",
        "-2": "Lag 소화 · Lag Draft 정지",
        "-1": "Lead Coal Feeder Empty · Lead Start-Up Burner 점화",
        "0": "TBN Shut Down · Lead 소화 & Bottle up · SCR·Draft 정지(자연 냉각)",
        "9": "강제 냉각 시작 (Draft System 기동)",
        "12": "외기 Damper 전환 · 급수(Initial Filling)로 냉각 강화",
        "14": "Combustor·FBHE·CID Manhole 개방",
        "24": "Drum 배수·충수로 식힘 · Bed Ash 배출",
        "32": "FBHE·Seal Pot 유동사 배출 시작"
      },
      overview: [
        "기준: 2024년 이후 계획예방정비 Plant 정지 실적 3건(DataPARC 1분 값) 시간별 중간값 — 2024-04-30 #2 · 2025-05-01 #2 · 2026-04-10 #1",
        "0시 = 마지막 보일러(Lead) 소화(Start-Up Burner 끝, 버너를 못 쓴 2025년은 Load 0) · 선택한 호기 = Lead, 다른 호기 = 먼저 Tie-out한 Lag · 발전량은 터빈까지 정지",
        "부하 감발 약 5시간 → Lag Tie-out(약 -3h) → TBN Shut Down·Lead 소화(0시) → 자연 냉각 → 강제 냉각(실적 3·9·15h 뒤 Draft 기동, 중간 9h) · Cyclone 출구 0시 682℃ → 12h 353 → 24h 126 → 32h 83℃",
        "주요 작업 시각은 세 실적 업무일지 시각의 중간값입니다 — 2024년은 21:26 터빈 Trip(HPT Pressure Ratio LL) 뒤 Lead를 Bypass로 23:40까지 운전, 2025년은 Lead Start-Up Burner 점화 불가로 Coal Feeder 정지(연료 차단)로 세움"
      ],
      cases: [{"event": "2024-04-30-planned", "unit": "unit2", "zero": "2024-04-30 23:40"}, {"event": "2025-05-01-planned", "unit": "unit2", "zero": "2025-05-01 21:51"}, {"event": "2026-04-10-planned", "unit": "unit1", "zero": "2026-04-11 00:08"}]
    }),
    standby: Object.freeze({
      kind: "shutdown", situation: "standby", name: "실적 표준", detail: "2024~ 실적 2건 중간값 · 강제 냉각 없이 Bottle up · 18h 293℃에서 재기동",
      hours: [-4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18],
      temp: [852, 846, 862, 861, 757, 572, 532, 489, 466, 443, 413, 385, 365, 347, 333, 320, 331, 334, 330, 326, 322, 316, 293],
      load: [66, 67, 68, 50, 16, 5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      other: [93, 92, 93, 94, 82, 90, 90, 90, 90, 90, 90, 92, 93, 92, 93, 92, 92, 91, 92, 92, 92, 92, 92],
      output: [146, 148, 150, 139, 88, 65, 67, 67, 67, 66, 66, 61, 61, 59, 59, 61, 59, 58, 59, 60, 60, 63, 67],
      events: {
        "-2": "부하 감발",
        "0": "Tie-out · Coal Feeder 정지 → 보일러 정지 · Bottle up(강제 냉각 안 함)",
        "1": "Bottle up 보온 유지 · 재기동 대기",
        "18": "재기동 — 실적 2건 모두 약 18시간 뒤 다시 점화(Warm Start)"
      },
      notes: "재기동 조건(CFBC Boiler 기동 운전지침서 Rev.3): Bed 온도 650℃ 넘음·정지 8시간 이내 = Hot / 350~650℃·8~48시간 = Warm / 350℃ 미만·48시간 넘음 = Cold — 실적에서는 Bottle up 중 Bed 온도가 빨리 내려가(재점화 때 145~193℃) 정지 시간이 실제 기동 방식과 더 잘 맞았습니다",
      overview: [
        "기준: 2024년 이후 세운 뒤 강제 냉각 없이 Bottle up으로 두었다가 다시 기동한 실적 2건(DataPARC 1분 값) 시간별 중간값 — 2025-02-20 #1 · 2026-12-22 #2",
        "0시 = Tie-out(Main Steam Supply MOV 닫힘) · 선택한 호기 = 정지한 보일러, 다른 호기 = 계속 운전",
        "Cyclone 출구(중간값): 0시 757℃ → 6h 413 → 12h 331 → 18h 293℃ — 정지 8~48시간이면 [Warm Start] 실적 표준으로 재기동",
        "2025-05-31·06-01 정지는 O/H 직후 시운전 중 Plant 정지(터빈 정지, 두 보일러가 Load 약 30%에서 함께 정지)라 한 보일러만 세운 실적과 모양이 달라 넣지 않았습니다"
      ],
      cases: [{"event": "2025-02-20-emergency", "unit": "unit1", "zero": "2025-02-20 01:49"}, {"event": "2026-12-22-standby", "unit": "unit2", "zero": "2026-12-21 23:56"}]
    })
  });
  // HISTORY_END
  /* ---------------- 비상 정지 계획(STOP_CURVES_V1, 12-25) ----------------
     사용자 12-25 14:42 '정지 커브 계획에도 만들어서 넣어줘' — 절차서 [비상 정지 계획] 탭(startup-stop-plans-data.js)과 같은 9개 상황을
     [새 계획] → 긴급정비 정지 아래 단추로 고르면: 커브 = 상황에 맞는 실적·지침서 값, 주요 작업 = 탭의 판단·조치(칸 시각에 60자),
     화살표 = 그 구간에 지킬 것, 개요 = 근거, 참고 사항 = 확인이 필요한 것. 상황 칸은 긴급정비 정지 그대로(서버 저장 모양 그대로 — 새 칸 없음).
     커브 종류:
       cool  = 즉시 정지 + 강제 냉각: 긴급정비 정지 실적 5건 중간값(HISTORY_STANDARDS.emergency)을 -2시부터 그대로
       guide = 감발 후 표준 정지: 정지 지침서 4.3 Shut Down Procedure의 Cyclone 출구 온도(0시 800 → 2h 650 → 3h 550 → 22h 170 → 23h 150 → 27h 70℃),
               칸 사이 직선(procedureValues). 이 호기 감발 95 → 40%(4.1), 다른 호기·Tie-out 뒤 발전량은 긴급정비 실적(약 95% · 72 MW)
       trip  = Plant 트립 + Bottle up: 0시 뒤 온도 = 2024-06-10 Plant 트립 → Bottle up 실적(두 호기 Cyclone 출구 평균 1h 660 · 2h 633 · 3h 605℃,
               3.3h 뒤 재점화), 두 보일러·터빈 모두 0
       tbn   = 터빈 트립(보일러는 서지 않음): TBN 트립 실적 2건(2025-10-23 12:07 · 2025-12-10 12:05 — 보일러 1대 운전 중)의 Runback 30%·
               온도(1h 828 · 2h 810℃)·병입(1.4 · 2.2h) → 2h 병입 20 MW, 4h 170 MW(Load Up 속도는 예시)
       leak  = 회 누출(12-25 15:26 결정 — Claude에게 맡김): 정지 직후 Fan·Blower 정지 + I.D Fan 최소(음압)로 누출부터 멈춤 = 0~2h Bottle up 실적,
               2h 뒤 누출이 멎어 강제 냉각 = 긴급정비 실적(1h부터)을 2시간 늦춰 이음
     12-25 15:26 사용자 결정: 냉각 속도 = 정식 절차서(6장) — 엑셀 냉각속도 표는 안 씀 / 한 호기 표준 정지 = 4.3 온도 조건·작업 그대로(시각은 예상) /
     Coal Feeder 정지 순서 = 지침서 문구 그대로(그래프 글자는 순서 없이)
     12-25 16:27 사용자: 상황 이름은 영어로(풀어 쓰기 — short = 단추, name = 제목에 들어가는 이름, ko = 16:20~ 운영에서 쓴 한글 이름: 그 제목도 알아봄),
     튜브 누설 급수는 6장 그대로(수냉벽·FBHE 증발기 최대 급수) + FBHE 증발기는 경험상 최소 100 t/h 이상(참고 사항)
     12-25 17:08 사용자: 문헌 조사(급수량 = Drum 수위 기준 · 수위를 잃으면 급수 중단 · Fan 재기동은 베드 위 공기부터)와 첨부 압력부 목록의
     튜브 설계 온도(DESIGN TEMP.)를 튜브 누설 계획 참고 사항에
     제목: '[2026년 12월 25일 비상 정지 · Water Wall Tube Leak] #2호기 Boiler Shut-down Curve' — emergencyTitle이 이 모양을 알아보고 0시·호기를 따라간다 */
  const STOP_FULL = { temp: 880, load: 95, output: 170 }; // 전 부하 운전(실적 Cyclone 출구 약 880℃, Load 약 95%)
  const STOP_LEAK_HOLD = 2; // 회 누출: Fan을 세우고 누출이 멎기를 기다리는 시간(예 — 늦게 멎으면 [일정 밀기])
  const STOP_CURVES = Object.freeze({
    cool() {
      const spec = HISTORY_STANDARDS.emergency, from = spec.hours.indexOf(-2);
      const pick = list => Object.fromEntries(spec.hours.slice(from).map((hour, index) => [String(hour), list[from + index]]).filter(([, value]) => isFiniteNumber(value)));
      return { hours: spec.hours.slice(from), temp: pick(spec.temp), load: pick(spec.load), other: pick(spec.other), output: pick(spec.output) };
    },
    guide() {
      const list = [-3, -2, -1, 0, 1, 2, 3, 6, 9, 12, 15, 18, 22, 23, 27];
      return {
        hours: list,
        temp: procedureValues([[-120, STOP_FULL.temp], [0, 800], [120, 650], [180, 550], [1320, 170], [1380, 150], [1620, 70]], list, { before: 'hold', digits: 0 }),
        load: procedureValues([[-120, STOP_FULL.load], [-60, 40], [0, 40]], list, { before: 'hold', zero: [179, 100000], digits: 0 }),
        other: procedureValues([[0, STOP_FULL.load]], list, { before: 'hold', after: 'hold', digits: 0 }),
        output: procedureValues([[-120, STOP_FULL.output], [-60, 115], [0, 115], [60, 72]], list, { before: 'hold', after: 'hold', digits: 0 })
      };
    },
    trip() {
      const list = [-2, -1, 0, 1, 2, 3], at = values => Object.fromEntries(list.map((hour, index) => [String(hour), values[index]]));
      return { hours: list, temp: at([STOP_FULL.temp, STOP_FULL.temp, STOP_FULL.temp, 660, 633, 605]), load: at([95, 95, 0, 0, 0, 0]), other: at([95, 95, 0, 0, 0, 0]), output: at([170, 170, 0, 0, 0, 0]) };
    },
    leak() {
      const spec = HISTORY_STANDARDS.emergency, at = hour => spec.hours.indexOf(hour);
      const cool = spec.hours.filter(hour => hour >= 1).map(hour => [hour + STOP_LEAK_HOLD, spec.temp[at(hour)]]); // 강제 냉각 = 실적 1h부터를 2시간 늦춤
      const list = [-2, -1, 0, 1, 2, ...cool.map(([hour]) => hour)];
      const before = (values, after) => Object.fromEntries(list.map(hour => [String(hour), hour <= 0 ? values[at(hour)] : after]));
      return {
        hours: list,
        temp: { '-2': spec.temp[at(-2)], '-1': spec.temp[at(-1)], 0: spec.temp[at(0)], 1: 660, 2: 633, ...Object.fromEntries(cool.map(([hour, value]) => [String(hour), value])) },
        load: before(spec.load, 0), other: before(spec.other, 94), output: before(spec.output, 72) // 정지 뒤 다른 호기 약 94% · 발전량 약 72 MW(실적 중간값)
      };
    },
    tbn() {
      const list = [-2, -1, 0, 1, 2, 3, 4];
      const at = values => Object.fromEntries(list.map((hour, index) => [String(hour), values[index]]).filter(([, value]) => isFiniteNumber(value)));
      const load = [95, 95, 40, 30, 30, null, 95]; // 3h는 비움(병입 뒤 Load Up — 선은 2h·4h를 이음)
      return { hours: list, temp: at([895, 895, 890, 828, 810, null, 900]), load: at(load), other: at(load), output: at([170, 170, 0, 0, 20, null, 170]) };
    }
  });
  const STOP_SUFFIX = Object.freeze({ cool: 'Boiler Shut-down Curve', guide: 'Boiler Shut-down Curve', leak: 'Boiler Shut-down Curve', trip: 'Plant Trip Curve', tbn: 'TBN Trip Curve' });
  const stopTab = name => `판단·조치 순서 전체(누가 무엇을)는 절차서 [비상 정지 계획] 탭 '${name}'`;
  const STOP_COOLING = '냉각 속도: 정식 절차서(6장)대로 연소로를 가능한 한 빨리 500℃ 미만 — 엑셀 긴급정비 커브의 냉각속도 표(600℃까지 최대 100℃/h)는 쓰지 않음';
  const STOP_ENTRY = 'Combustor 50℃ 이하 진입 점검';
  const STOP_FEED_LEVEL = '급수량은 Drum 수위로 판단(문헌): 수위가 보이는 동안 넣어 지키고(상한 BMCR 297 t/h), 최대로 넣어도 수위가 수위계에서 사라지면 급수를 멈추고 식힘 — 과열된 튜브에 물을 넣지 않음';
  const stopFanRestart = blower => `${blower ? 'Fan·Blower가' : 'Fan이'} 멈춘 채 누설이 이어졌으면 다시 돌릴 때 S.A(베드 위)부터, 배가스 습도가 떨어진 뒤 P.A${blower ? '·FBHE Blower' : ''}(유동화) — 2019년 독일 CFB에서 노에 쌓인 물이 유동화 순간 증발해 폭발(Egan 외 2020)`;
  const stopTubeTemp = text => `튜브 설계 온도(압력부 목록 GSPC-104-HA-GAD-M-501): ${text}`;
  const STOP_COOL_BASIS = '온도·Load·발전량 = 긴급정비 정지 실적 5건(2024~) 시간별 중간값 · 0시 = 보일러 정지(연료 차단·Tie-out) · 다른 호기·터빈은 운전 유지';
  const STOP_GUIDE_BASIS = ['Cyclone 출구 온도 = 정지 지침서 4.3 표(0시 800 → 2h 650 → 3h 550 → 22h 170 → 23h 150 → 27h 70℃), 칸 사이는 직선 · 0시 = Coal Feeder 최소(감발 끝)',
    'Load: 이 호기 감발 95 → 40%(4.1), 3h Burner 소화 뒤 0 · 다른 호기 95% · Tie-out 뒤 발전량 약 72 MW = 긴급정비 정지 실적 중간값'];
  // 정지 지침서 4.3 표의 시각 작업(두 표준 정지 계획 같음) — 그래프 상자에 들어가게 짧게, 전체는 절차서 탭
  const STOP_GUIDE_EVENTS = { 2: '650℃ Feeder 정지 · Burner 점화', 3: '550℃ Burner 소화 · SCR 정지', 22: '170℃ Drum 감압 · Drain', 23: '150℃ FBHE M/H Open', 27: '70℃ Combustor M/H · 자연 냉각' };
  const STOP_GUIDE_NOTES = ["한 호기만 세울 때도 정지 지침서 4.3의 온도 조건·작업을 그대로 — 칸 시각은 예상, 실제는 Cyclone 출구 온도로 판단 · 4.3의 'Turbine 정지 후 Bypass'는 해당 호기 Tie-out → Bypass(다른 호기·터빈 운전 유지)"];
  const STOP_TRIP_NOTES = ['재기동 방식: 정지 8시간 이내·Bed 650℃ 넘음 = Hot Start(기동 지침서 Rev.3) — [기동 조건] 탭에서 확인, 기동 커브는 [새 계획] → 기동 → Hot Start 실적 표준(같은 2024-06-10 실적)',
    '전 부하에서 트립하면 처음 몇 시간 온도는 실적 곡선(Load 약 40%에서 트립)보다 높을 수 있음'];
  const STOP_STANDARDS = Object.freeze([
    { id: 'tube-ww', group: 'tube', tone: 'now', short: 'Water Wall', name: 'Water Wall Tube Leak', ko: '수냉벽 튜브 누설', curve: 'cool',
      detail: '즉시 정지 · 6장 6.2.1 · 긴급정비 실적 냉각 커브 · 500·300·150℃ 작업',
      events: { '-1': '누설 판단 · 보고 · 정지 결정', 0: 'Emergency 정지 · Tie-out', 1: 'Drum 최대 급수 · Fan·Blower 운전', 3: '연소로 500℃ 미만 확인',
        7: '300℃ 미만 → 증발기 배수', 16: '150℃ 미만 → Spiess Valve 닫음', 40: STOP_ENTRY },
      arrows: [{ from: 0, to: 3, text: '가능한 빨리 500℃ 미만 (6장)', color: 'red' }],
      overview: ["기준: 운전 매뉴얼 6장 6.2.1 · 정지 지침서 5.2 — 같은 상황: 절차서 [비상 정지 계획] 탭 'Water Wall'", STOP_COOL_BASIS,
        '주요 작업 시각 = 6장 온도 조건(500·300·150℃)에 실적 커브가 닿는 칸 — 실제는 그 온도로 판단(연소로 온도는 Cyclone 출구와 다름)'],
      notes: [STOP_COOLING, STOP_FEED_LEVEL, stopFanRestart(false), stopTubeTemp('수냉벽 상부 409℃ · 하부(Kick-out 아래)·Grate 376℃ — A210-C'), stopTab('Water Wall')] },
    { id: 'tube-fbhe-evap', group: 'tube', tone: 'now', short: 'FBHE Evaporator', name: 'FBHE Evaporator Tube Leak', ko: 'FBHE 증발기 튜브 누설', curve: 'cool',
      detail: '즉시 정지 · 6장 6.2.2 · 긴급정비 실적 냉각 커브 · Spiess Valve · FBHE 유동화',
      events: { '-1': '챔버 온도 급락 → 누설 판단', 0: 'Emergency 정지 · Spiess Valve 닫음', 1: 'FBHE Blower 운전 · 유동화',
        7: '300℃ 미만 → 증발기 배수', 16: '챔버 150℃ 미만 · Blower 트립 판단', 40: STOP_ENTRY },
      arrows: [{ from: 0, to: 16, text: 'FBHE 유동화 — 챔버 150℃↑ 동안 (6장)', color: 'orange' }],
      overview: ["기준: 운전 매뉴얼 6장 6.2.2 · 정지 지침서 5.2 — 같은 상황: 절차서 [비상 정지 계획] 탭 'FBHE Evaporator'", STOP_COOL_BASIS,
        '주요 작업 시각 = 6장 온도 조건(300·150℃)에 실적 커브가 닿는 칸 — 실제는 그 온도로 판단(FBHE 챔버 온도는 Cyclone 출구와 다름)'],
      notes: ['급수: 6장대로 MANUAL → 감압하며 Drum에 최대 급수(현장 경험상 FBHE 증발기는 최소 100 t/h 이상) — 양은 Drum 수위로 판단, 최대로 넣어도 수위가 수위계에서 사라지면 급수를 멈추고 식힘(문헌)',
        stopFanRestart(true),
        '누설이 심하고 챔버 150℃ 미만이면 FBHE Blower 트립 — 연소로로 들어간 물이 순간 증발하면 과압, 물은 회 배출구로 회와 함께 컨테이너에(6장)',
        stopTubeTemp('FBHE 증발기 389℃ — A210-C'), stopTab('FBHE Evaporator')] },
    { id: 'tube-conv', group: 'tube', tone: 'std', short: 'SH3·Reheater', name: 'SH3·Reheater Tube Leak', ko: '과열기3·재열기 튜브 누설', curve: 'guide',
      detail: '감발 후 표준 정지 · 6장 6.2.3 · 정지 지침서 4.3 시각·온도(27시간)',
      events: { '-3': '누설 판단(소음·급수 과다) · 보고', '-2': 'Lead 변경 · 감발 시작', '-1': '감발 끝 40% · Drum Level 1요소', 0: 'Coal Feeder 최소 · Tie-out',
        ...STOP_GUIDE_EVENTS },
      arrows: [{ from: -2, to: -1, text: '감발 100 → 40%', color: 'orange' }, { from: 3, to: 22, text: '통풍 최소 · Bed Ash 배출하며 냉각', color: 'blue' }],
      overview: ["기준: 운전 매뉴얼 6장 6.2.3 · 정지 지침서 4.1 감발 · 4.3 Shut Down Procedure — 절차서 [비상 정지 계획] 탭 'SH3·Reheater'", ...STOP_GUIDE_BASIS],
      notes: [...STOP_GUIDE_NOTES, stopTubeTemp('SH3 573℃(T91) · R/H 1-1 458℃(A210-A1) · R/H 1-2 519℃(T12) · R/H 2 573.2℃(T91)'), stopTab('SH3·Reheater')] },
    { id: 'tube-fbhe-sh', group: 'tube', tone: 'std', short: 'FBHE Superheater', name: 'FBHE Superheater Tube Leak', ko: 'FBHE 과열기 튜브 누설', curve: 'guide',
      detail: '감발 후 표준 정지 · 6장 6.2.4 · 정지 지침서 4.3 · FBHE 유동화(Cementing 방지)',
      events: { '-3': 'FBHE 부근 소음 → 누설 판단', '-2': 'Lead 변경 · 감발 시작', '-1': '감발 끝 40% · Drum Level 1요소', 0: 'Spiess Valve 닫음 · Tie-out',
        ...STOP_GUIDE_EVENTS },
      arrows: [{ from: -2, to: -1, text: '감발 100 → 40%', color: 'orange' }, { from: 0, to: 23, text: 'FBHE 유동화 — Cementing 방지 (6장)', color: 'orange' }],
      overview: ["기준: 운전 매뉴얼 6장 6.2.4 · 정지 지침서 4.1 감발 · 4.3 Shut Down Procedure — 절차서 [비상 정지 계획] 탭 'FBHE Superheater'", ...STOP_GUIDE_BASIS],
      notes: [...STOP_GUIDE_NOTES, stopTubeTemp('FBHE S/H 1-2 441℃ · 2-1 450℃ · 2-2 517℃ — A213-T22'), stopTab('FBHE Superheater')] },
    { id: 'tube-eco', group: 'tube', tone: 'now', short: 'Economizer', name: 'Economizer Tube Leak', ko: '절탄기 튜브 누설', curve: 'cool',
      detail: '정지 · 빠른 냉각 · 6장 6.2.5 · 긴급정비 실적 냉각 커브 · 2 bar/min 감압',
      events: { '-1': '급수 증가·SH3 온도↑ → 누설 판단', 0: '연료·석회석 차단 · Tie-out', 1: '2 bar/min 감압 · Fan·Blower 운전', 3: '연소로 500℃ 미만 확인', 40: STOP_ENTRY },
      arrows: [{ from: 0, to: 3, text: '가능한 빨리 500℃ 미만 (6장)', color: 'red' }],
      overview: ["기준: 운전 매뉴얼 6장 6.2.5 · 정지 지침서 5.2 — 같은 상황: 절차서 [비상 정지 계획] 탭 'Economizer'", STOP_COOL_BASIS,
        '주요 작업 시각 = 6장 온도 조건(500℃)에 실적 커브가 닿는 칸 — 실제는 연소로 온도로 판단'],
      notes: [STOP_COOLING, `${STOP_FEED_LEVEL} — 6장은 MANUAL 전환만`, stopTubeTemp('ECO 1-1 294℃ · ECO 1-2 318℃ · ECO 2 356℃(A210-A1) · Hanger 376℃(T12)'), stopTab('Economizer')] },
    { id: 'ash-leak', group: 'other', tone: 'now', short: 'Ash Leak', name: 'Ash Leak', ko: '회 누출', curve: 'leak',
      detail: '상당하면 즉시 정지 · 6장 6.3 · Fan 정지·ID Fan 최소로 누출을 멈춘 뒤 강제 냉각',
      events: { '-1': '회 누출 확인 · 접근 통제 · 보고', 0: 'Emergency Stop · Tie-out', 1: 'Fan·Blower 정지 · ID Fan 최소(음압)',
        2: '누출 멎음 확인 → 강제 냉각 시작', 42: 'Combustor 50℃ 이하 → 누출 부위 정비' },
      arrows: [{ from: 0, to: 2, text: 'Fan 정지 · 누출 멈춤', color: 'purple' }],
      overview: ["기준: 운전 매뉴얼 6장 6.3 · 6.1 · 정지 지침서 5.1 · 4.2.6 — 같은 상황: 절차서 [비상 정지 계획] 탭 'Ash Leak'",
        '온도: 0~2h = Fan(P.A·S.A·FBHE·Seal Pot) 정지 · I.D Fan 최소로 둔 구간(2024-06-10 Bottle up 실적), 2h 뒤 = 누출이 멎어 강제 냉각(긴급정비 정지 실적 5건 중간값을 2시간 늦춰 이음) · 다른 호기·터빈은 운전 유지',
        '누출이 늦게 멎으면 [일정 밀기]로 2h 뒤 칸을 그만큼 뒤로 — 주요 작업 시각도 같이 옮겨짐'],
      notes: ["판단(6장에 정해진 절차 없음): 유동화 공기가 만드는 양압이 누출 부위로 고온 회를 밀어내므로, 정지 직후 Fan·Blower를 세우고 I.D Fan만 최소로 돌려 음압 유지 → 누출이 멎은 것을 확인한 뒤 강제 냉각(근거: 6장 6.1 양압 경고 · 정지 지침서 4.2.6 'ID Fan 최소 유량, 나머지 Fan·Blower 정지')",
        'CFB 운전 중에는 점검하려고 Man Door·압력 탭·개구부를 열지 말 것 — 고온 가스·회 분출(6장 6.1)', stopTab('Ash Leak')] },
    { id: 'bfp-trip', group: 'other', tone: 'trip', short: 'BFP All Trip', name: 'BFP All Trip', ko: 'BFP 전부 트립', curve: 'trip',
      detail: '보일러·터빈 정지 · 6장 6.4 · Bottle up(2024-06-10 실적) · Hot 재기동',
      events: { '-1': 'BFP 1대 트립 → 예비 60초 인수', 0: 'BFP 전부 트립 → TBN 정지·Bottle up', 1: '보조 보일러 → 공정 증기 재공급', 3: 'Drum 충수 → #1 재점화(1시간 뒤 #2)' },
      arrows: [{ from: 0, to: 3, text: 'Bottle up — Drum 수위·열 보존', color: 'purple' }],
      overview: ["기준: 운전 매뉴얼 6장 6.4 · 비상모의훈련 08-22 — 절차서 [비상 정지 계획] 탭 'BFP All Trip'",
        '두 보일러·터빈 모두 정지 → Bottle up · 0시 = BFP 전부 트립 · 0시 뒤 온도 = 2024-06-10 Plant 트립 → Bottle up 실적(두 호기 Cyclone 출구 평균)',
        '재기동 칸(3h)은 같은 실적의 재점화 시각(3.3h) — 실제는 원인 제거·Drum 충수 뒤'],
      notes: [...STOP_TRIP_NOTES, stopTab('BFP All Trip')] },
    { id: 'blackout', group: 'other', tone: 'trip', short: 'Black Out', name: 'Black Out', ko: '소내 정전', curve: 'trip',
      detail: '자동 트립 · 6장 6.5 · 07-21 훈련 시각 · Bottle up 실적 · 복전 뒤 재기동',
      events: { 0: 'Black Out 트립 · EDG·HSBT 확인', 1: '보조 보일러 → 공정 증기 재공급', 2: '154 kV 복전 → BOP 재기동', 3: 'Drum 충수 → #1 재점화(2시간 뒤 #2)' },
      arrows: [{ from: 0, to: 3, text: 'Bottle up — 연소용 공기·급수 즉시 중단', color: 'purple' }],
      overview: ["기준: 운전 매뉴얼 6장 6.5 · 비상모의훈련 07-21·09-22·09-24·10-24 — 절차서 [비상 정지 계획] 탭 'Black Out'",
        '두 보일러·터빈 트립 · 0시 = Black Out · 1시간 안 작업 = 07-21 훈련 진행 시각 · 0시 뒤 온도 = 2024-06-10 Plant 트립 → Bottle up 실적',
        '복전·재기동 칸(2·3h)은 같은 실적의 재점화 시각(3.3h)에 맞춘 예시 — 실제는 154 kV 복전 뒤'],
      notes: [...STOP_TRIP_NOTES, 'UPS로 계속 동작: Drum 수위계 · PORV · ID Fan 모터 윤활유 펌프 · ICMS · BFP 윤활유 펌프 등 — 목록은 절차서 탭(6장 6.5)', stopTab('Black Out')] },
    { id: 'tbn-trip', group: 'other', tone: 'tbn', short: 'TBN Trip', name: 'TBN Trip', ko: '터빈 트립', curve: 'tbn',
      detail: '터빈 트립 · 보일러는 Runback 운전 유지 · 실적 2건 병입 1.4~2.2시간',
      events: { 0: 'TBN 트립 · 전력거래소 보고', 1: 'HRH 전환 · Runback 30~35% 안정', 2: 'TBN Reset → FSNL → 병입 20 MW', 3: '2호기 Tie-in → Load Up', 4: '165~170 MW CC Mode' },
      arrows: [{ from: 0, to: 2, text: 'Runback · HP/LP Bypass 운전(발전 0)', color: 'blue' }],
      overview: ["기준: TBN Generator Trip 비상대응운전지침서 Rev.1 · 비상모의훈련 07-28·07-30·08-31·10-29 — 절차서 [비상 정지 계획] 탭 'TBN Trip'",
        '보일러는 서지 않음 — 두 호기 Runback(훈련 47 → 35%, 실적 30%) · HP·LP Bypass 운전 · 0시 = 터빈 트립',
        '온도·Load·병입 시각 = TBN 트립 실적 2건(2025-10-23 · 2025-12-10, 보일러 1대 운전 중) — 병입 뒤 Load Up 속도는 예시'],
      notes: ['재기동 Tie-in 때 고압 공정 증기 약 2시간 중단 — 사업개발팀 사전 통보(훈련)',
        'Run Back 뒤 Air Flow 급감으로 SOx 초과 사례(훈련 08-31) — Limestone·Ammonia 투입 증가', stopTab('TBN Trip')] }
  ].map(item => Object.freeze({ ...item, arrows: Object.freeze(item.arrows.map(row => Object.freeze({ ...row }))), events: Object.freeze({ ...item.events }),
    overview: Object.freeze(item.overview.slice()), notes: Object.freeze(item.notes.slice()) })));
  const STOP_GROUPS = Object.freeze([Object.freeze({ key: 'tube', name: '보일러 튜브 누설' }), Object.freeze({ key: 'other', name: '그 밖의 정지 상황' })]);
  const stopStandard = id => STOP_STANDARDS.find(item => item.id === id) || null;
  /* 제목 '[…비상 정지 · 이름] #N호기 …'의 이름(아는 이름만) — 0시·호기를 바꿀 때 자동 제목이 따라가게 */
  function stopTitleItem(title) {
    const match = /^\[(?:\d{4}년 \d{1,2}월 \d{1,2}일 )?비상 정지 · ([^\]]+)\] #[12]호기 /.exec(String(title || '').trim());
    return match ? STOP_STANDARDS.find(item => item.name === match[1] || item.ko === match[1]) || null : null; // ko = 16:20~ 한글 이름으로 저장한 제목
  }
  /* 비상 정지 계획으로 새 정지 계획: load = 고른 호기, other = 다른 호기 */
  function stopPlan(spec, target, today, base) {
    if (!spec) return null;
    const curve = STOP_CURVES[spec.curve]();
    const plan = newShutdownPlan(target, today);
    plan.baseTime = base;
    setHours(plan, curve.hours.slice());
    const own = target === 'unit1' ? 'load1' : 'load2', other = target === 'unit1' ? 'load2' : 'load1';
    plan.series.temp = { ...curve.temp };
    plan.series[own] = { ...curve.load };
    plan.series[other] = { ...curve.other };
    plan.series.output = { ...curve.output };
    plan.events = Object.fromEntries(Object.entries(spec.events).map(([hour, text]) => [String(hour), text]));
    plan.arrows = spec.arrows.map(row => arrowRow(row.from, row.to, row.text, row));
    plan.overview = spec.overview.join('\n');
    plan.notes = spec.notes.join('\n\n');
    plan.situation = 'emergency';
    plan.title = `[비상 정지 · ${spec.name}] #${target === 'unit1' ? 1 : 2}호기 ${STOP_SUFFIX[spec.curve]}`;
    plan.title = emergencyTitle(plan); // 0시 날짜를 넣은 같은 모양
    return plan;
  }
  /* [새 계획] 창에 보이는 기준 목록(상황 카드 안 첫 줄들) */
  // 실적 표준(HISTORY_V1)을 상황 카드의 첫 줄로 — [새 계획] 창의 '추천'도 이것을 먼저 골라 둔다
  const historyItems = kind => Object.entries(HISTORY_STANDARDS).filter(([, spec]) => spec.kind === kind)
    .map(([key, spec]) => Object.freeze({ key: `history:${key}`, situation: spec.situation, name: spec.name, detail: spec.detail }));
  const STANDARDS = Object.freeze({
    startup: Object.freeze([
      ...historyItems('startup'),
      Object.freeze({ key: 'procedure:cold', situation: 'cold', name: '절차서 표준', detail: '20/10/29 #2 보일러 운전 데이터 · 0시 = Burner B 점화 · Full Load까지 15.5시간' }),
      Object.freeze({ key: 'procedure:hot', situation: 'hot', name: '절차서 표준', detail: '20/10/16 #1 보일러 트립 후 재기동 데이터 · Full Load까지 5.5시간' })
    ]),
    shutdown: Object.freeze([
      ...historyItems('shutdown'),
      Object.freeze({ key: 'excel:emergency', situation: 'emergency', name: '엑셀 표준 긴급정비 커브', detail: '정지 시간·호기만 넣으면 Cyclone 온도·발전량·주요 작업 시각 자동 계산' }),
      Object.freeze({ key: 'procedure:planned', situation: 'planned', name: '절차서 표준', detail: '감발 → 소화·Bottle up → 강제 냉각 → FBHE Sand 배출(58시간)' }),
      Object.freeze({ key: 'procedure:standby', situation: 'standby', name: '절차서 정지 구간', detail: '감발 → 소화·Bottle up, 강제 냉각 없이 6시간 · 재기동 조건 표시' }),
      // 비상 정지 계획(STOP_CURVES_V1): 긴급정비 정지 기준 목록 아래 단추 묶음(stop = 단추 이름·묶음·정지 방식 색)
      ...STOP_STANDARDS.map(item => Object.freeze({ key: `stop:${item.id}`, situation: 'emergency', name: `${item.name} 비상 정지 계획`, detail: item.detail,
        stop: Object.freeze({ short: item.short, group: item.group, tone: item.tone }) }))
    ])
  });
  /* 자동 제목: 기동 '[2026년 12월] #2호기 Cold Start-Up Curve', 계획정비 '[2026년 12월 계획정비] #2호기 Boiler Shut-down Curve',
     재기동 대기 '[2026년 12월 24일] #2호기 Boiler Shut-down Curve (재기동 대기)', 긴급정비는 emergencyTitle. 날짜 = 0시, 없으면 작성일. 상황이 없으면 '' */
  function situationTitle(kind, plan) {
    const item = situationOf(kind, plan?.situation);
    if (!item) return '';
    if (kind === 'shutdown' && item.key === 'emergency') return emergencyTitle(plan);
    const base = isBaseTime(plan.baseTime) ? plan.baseTime : /^\d{4}-\d{2}-\d{2}$/.test(String(plan.documentDate || '')) ? plan.documentDate : '';
    const month = base ? `${Number(base.slice(0, 4))}년 ${Number(base.slice(5, 7))}월` : '', unit = `#${plan.unit === 'unit1' ? 1 : 2}호기`;
    if (kind !== 'shutdown') return `${month ? `[${month}] ` : ''}${unit} ${item.word}`;
    if (item.key === 'planned') return `[${month ? month + ' ' : ''}계획정비] ${unit} Boiler Shut-down Curve`;
    return `${base ? `[${month} ${Number(base.slice(8, 10))}일] ` : ''}${unit} Boiler Shut-down Curve (${item.word})`;
  }
  /* 실적 표준으로 새 계획(HISTORY_V1): 시간별 값을 그대로 칸에 — load는 고른 호기, other는 다른 호기 줄 */
  function historyPlan(spec, target, today, base) {
    if (!spec) return null;
    const shutdown = spec.kind === 'shutdown';
    const plan = shutdown ? newShutdownPlan(target, today) : newPlan(target, today);
    plan.baseTime = base;
    setHours(plan, spec.hours.slice());
    const fill = values => Object.fromEntries((values || []).map((value, index) => [String(spec.hours[index]), value])
      .filter(([, value]) => isFiniteNumber(value)));
    const own = target === 'unit1' ? 'load1' : 'load2', other = target === 'unit1' ? 'load2' : 'load1';
    plan.series.temp = fill(spec.temp);
    plan.series[own] = fill(spec.load);
    plan.series[other] = fill(spec.other);
    plan.series.output = fill(spec.output);
    plan.events = Object.fromEntries(Object.entries(spec.events || {}).map(([hour, text]) => [String(hour), text]));
    plan.overview = (spec.overview || []).join('\n');
    if (spec.notes) plan.notes = spec.notes;
    if (!shutdown && Array.isArray(spec.noteBoxes)) plan.noteBoxes = spec.noteBoxes.map(box => ({ hour: box.hour, text: box.text }));
    if (spec.milestones) Object.assign(plan, spec.milestones);
    if (!shutdown && spec.rateMarks === false) plan.rateMarks = false;
    plan.situation = spec.situation;
    plan.title = situationTitle(spec.kind, plan);
    return plan;
  }
  /* 절차서·엑셀 기준으로 새 계획: key = 'procedure:cold' | 'procedure:hot' | 'procedure:planned' | 'procedure:standby' | 'excel:emergency' */
  function standardPlan(key, { unit = 'unit2', today = '', baseTime = '' } = {}) {
    const target = unit === 'unit1' ? 'unit1' : 'unit2', base = isBaseTime(baseTime) ? baseTime : '';
    if (key === 'excel:emergency') {
      const plan = newEmergencyPlan(target, today, base);
      plan.situation = 'emergency';
      return plan;
    }
    if (String(key || '').startsWith('history:')) return historyPlan(HISTORY_STANDARDS[String(key).slice(8)], target, today, base);
    if (String(key || '').startsWith('stop:')) return stopPlan(stopStandard(String(key).slice(5)), target, today, base); // 비상 정지 계획(STOP_CURVES_V1)
    const spec = PROCEDURE_STANDARDS[String(key || '').replace(/^procedure:/, '')];
    if (!spec || !String(key).startsWith('procedure:')) return null;
    const shutdown = spec.kind === 'shutdown', points = PROCEDURE_POINTS[spec.points];
    const plan = shutdown ? newShutdownPlan(target, today) : newPlan(target, today);
    plan.baseTime = base;
    setHours(plan, spec.hours.slice());
    const list = hours(plan);
    plan.series.temp = procedureValues(points.temp, list, spec.fill.temp);
    plan.series[target === 'unit1' ? 'load1' : 'load2'] = procedureValues(points.load, list, spec.fill.load);
    plan.series.output = procedureValues(points.output, list, spec.fill.output);
    plan.events = Object.fromEntries(Object.entries(spec.events).map(([hour, text]) => [String(hour), text]));
    plan.overview = spec.overview.join('\n');
    if (spec.notes) plan.notes = spec.notes;
    if (spec.milestones) Object.assign(plan, spec.milestones);
    plan.situation = spec.situation;
    plan.title = situationTitle(spec.kind, plan);
    return plan;
  }
  /* 상황만 정한 빈 계획(팀 표준이 아직 없는 Warm Start·재기동 대기 등) */
  function blankSituationPlan(kind, situation, { unit = 'unit2', today = '', baseTime = '' } = {}) {
    const shutdown = kind === 'shutdown', target = unit === 'unit1' ? 'unit1' : 'unit2';
    const plan = shutdown ? newShutdownPlan(target, today) : newPlan(target, today);
    plan.baseTime = isBaseTime(baseTime) ? baseTime : '';
    if (situationOf(kind, situation)) { plan.situation = situation; plan.title = situationTitle(kind, plan); }
    return plan;
  }
  /* 지난 계획 복사 제목: 앞의 [YYYY년 M월( D일)…]·#N호기를 새 날짜·호기로. 바뀐 게 없으면 ' (복사)' */
  function copyTitle(title, plan) {
    const text = String(title || '').trim();
    const base = isBaseTime(plan.baseTime) ? plan.baseTime : /^\d{4}-\d{2}-\d{2}$/.test(String(plan.documentDate || '')) ? plan.documentDate : '';
    let next = base ? text.replace(/^\[(\d{4})년 (\d{1,2})월( \d{1,2}일)?/, (all, year, month, day) =>
      `[${Number(base.slice(0, 4))}년 ${Number(base.slice(5, 7))}월${day ? ` ${Number(base.slice(8, 10))}일` : ''}`) : text;
    next = next.replace(/^(\[[^\]]*\]\s*)?#([12])호기/, (all, head = '') => `${head}#${plan.unit === 'unit1' ? 1 : 2}호기`);
    return (next === text ? `${text} (복사)` : next).trim().slice(0, 100);
  }
  /* 팀 표준·지난 계획으로 새 계획: 커브·주요 작업·개요·참고 사항·화살표·주요 시점은 그대로, 그 일에만 맞는 것은 비운다.
     - 호기가 다르면 #1·#2 Load 줄을 바꾸고(실제 값 TAG 설정도 기본으로) swapped = true — 글자 속 호기 번호는 바꾸지 않음(화면이 확인하라고 알림)
     - 날짜별로 고친 시각(clockEdits)·Bed Ash 기록·긴급정비 온도 보정은 뺌
     - 유동사 입고 계획: 0시를 주면 줄 시간을 새 0시에 맞춰 옮기고(완료·실측 표시는 지움), 0시가 없으면 줄을 뺀다. 기초 재고·재사용·특이/문제/전달 메모는 비우고 기사님 연락처만 둠
     - 제목: 상황(team)이면 자동 제목, 복사(copy)면 copyTitle. situation을 주면 그 상황(없는 key면 지움) */
  function planFromSource(source, kind, { unit, today = '', baseTime = '', situation, copy = false } = {}) {
    const shutdown = kind === 'shutdown';
    const plan = shutdown ? shutdownWithDefaults(source) : withDefaults(source);
    const sourceTitle = plan.title;
    const anchor = shutdown ? '' : (isBaseTime(plan.sand?.anchorTime) ? plan.sand.anchorTime : sandAnchorGuess(plan) || (isBaseTime(plan.baseTime) ? plan.baseTime : ''));
    const target = unit === 'unit1' || unit === 'unit2' ? unit : plan.unit;
    const swapped = target !== plan.unit;
    if (swapped) [plan.series.load1, plan.series.load2] = [plan.series.load2 || {}, plan.series.load1 || {}];
    plan.unit = target;
    plan.documentDate = today || plan.documentDate || '';
    plan.baseTime = isBaseTime(baseTime) ? baseTime : '';
    delete plan.clockEdits;
    if (situation !== undefined) { if (situationOf(kind, situation)) plan.situation = situation; else delete plan.situation; }
    else if (!situationOf(kind, plan.situation)) delete plan.situation;
    if (shutdown) {
      plan.bedAsh = { rows: [], surgeBin: { remaining: null, date: '', clock: '', note: '' } };
      if (plan.emergency) plan.emergency = { ...plan.emergency, corrections: {} };
    } else {
      if (swapped) delete plan.actual;
      const keep = Boolean(plan.baseTime && anchor);
      const rows = keep ? plan.sand.rows.map(row => { const { actual, actualAt, ...rest } = row; return { ...rest, done: false }; }) : [];
      // 새 계획은 기초 재고 줄까지 모두 같은 만큼 옮긴다(같은 계획에서 0시를 바꿀 때와 달리 지킬 실측 줄이 없음). 시간이 빈 줄은 날짜만
      const minutes = keep ? minutesBetween(anchor, plan.baseTime) : 0;
      if (minutes) rows.forEach(row => {
        const at = wallMs(row.date, row.clock || '00:00');
        if (!Number.isFinite(at)) return;
        const next = new Date(at + minutes * 60000).toISOString();
        row.date = next.slice(0, 10);
        if (row.clock) row.clock = next.slice(11, 16);
      });
      plan.sand = { ...(rows.length ? { anchorTime: plan.baseTime } : {}), openingStock: null, rows, reuse: [], memo: { ...emptyMemo(), drivers: String(plan.sand.memo?.drivers || '') } };
    }
    const auto = situationTitle(kind, plan);
    plan.title = copy || !auto ? copyTitle(sourceTitle, plan) : auto;
    return { plan, swapped };
  }
  /* 조건으로 찾기(기동): CFBC Boiler 기동 운전지침서 Rev.3 3.4 — Bed 온도가 있으면 온도로(Hot > 650 · Warm 350~650 · Cold < 350℃),
     없으면 Plant 정지 시간으로(Hot < 8 · Warm 8~48 · Cold > 48시간). 33 Trip 지침서대로 온도가 우선(START_CONDITION_V1에서 기준을 지침서로 바꿈).
     START_PICK_V1(12-24)에서 창의 '조건으로 찾기' 칸을 빼고 unitStartCondition·startReason으로 바꿈 — 이 함수는 예전 화면 파일과 같이 쓰일 때를 위해 남김 */
  function recommendStart({ stoppedHours = null, furnaceTemp = null } = {}) {
    const temp = isFiniteNumber(furnaceTemp) ? furnaceTemp : null, span = isFiniteNumber(stoppedHours) ? stoppedHours : null;
    const byTemp = boilerMode(temp), byHours = boilerModeByHours(span);
    const key = byTemp || byHours;
    const name = value => situationOf('startup', value)?.name || '';
    const tempText = temp === null ? '' : `Bed 온도 ${format(temp, 0)}℃ → ${byTemp === 'hot' ? '650℃ 넘음' : byTemp === 'warm' ? '350~650℃' : '350℃ 미만'}`;
    const hourText = span === null ? '' : `정지 ${format(span, 1)}시간 → ${byHours === 'hot' ? '8시간 이내' : byHours === 'warm' ? '8~48시간' : '48시간 넘음'}`;
    let reason = '';
    if (byTemp) reason = `${tempText} = ${name(byTemp)}${byHours && byHours !== byTemp ? ` (정지 시간으로는 ${name(byHours)} — Bed 온도 기준)` : ''}`;
    else if (byHours) reason = `${hourText} = ${name(byHours)}`;
    return { key, byTemp, byHours, reason };
  }

  /* ---------------- 기동 조건 판단(START_CONDITION_V1, 12-24) ----------------
     사용자 12-24 '현재 보일러 및 터빈 상황에 맞춰서 어떤 스타트업을 해야 하는지 제시 + 트렌드를 분석하고 앞으로 몇 시간 뒤에 스타트업 조건이 바뀌는지'.
     기준(프로젝트 문서 claude/gs-startup-condition-sources.md):
     - 보일러: 15 CFBC Boiler 기동 운전지침서 Rev.3(2025-06-30) 3.4 — Bed Material 온도 Hot > 650 · Warm 350~650 · Cold < 350℃,
       Plant 정지 시간 Hot < 8 · Warm 8~48 · Cold > 48 hr는 참고(33 Trip 지침서: 복구 기동은 Combustor 온도에 따라)
     - 터빈: CTO(Siemens BB000965) 8.a — HP·IP 메탈 온도 중 더 느린 커브를 주는 쪽. 커브 N6~N1, Run-up·100% 부하 시간은 38 기동 지침서 표
     - 추세: 정지 뒤 최근 6시간 1분 값(5분 간격)으로 T = Ta + A·e^(−t/τ)(Ta 25℃)를 ln(T − Ta) 직선으로 맞춰, 지금 식는 속도가 이어질 때
       경계 온도에 닿는 시각을 5분 간격으로 찾는다. 정지 직후 30분(정지 뒤 시간의 1/3까지)은 급히 떨어지는 구간이라 뺀다
       (12/22 #2 정지 실제 Cyclone 출구 값으로 맞춰 봄: 350℃ 아래 실제 06:43 — 04:00에 06:43, 05:00에 06:57, 06:00에 06:53으로 예측).
       식는 중이 아니면(최근 1시간 −0.3℃/h보다 덜 내려감) 예측하지 않음. R² 0.8 미만이거나 1.5시간보다 짧게 맞춘 추세는 '흔들림'으로 표시
     CONDITION_CALC_V1(12-24 18:4x 사용자 결정 — 아래 '기동 조건 계산'): 보일러 판단은 Plant 정지 시간으로 바꾸고 Bed 온도는 참고, 터빈 예측은 과거 계획정비 식는 모양으로 바꿈 */
  const CONDITION_AMBIENT = 25;
  const BOILER_LIMITS = Object.freeze({ hot: 650, warm: 350, hotHours: 8, warmHours: 48 });
  const START_MODES = Object.freeze({
    cold: Object.freeze({ key: 'cold', name: 'Cold Start', rank: 0 }), warm: Object.freeze({ key: 'warm', name: 'Warm Start', rank: 1 }),
    hot: Object.freeze({ key: 'hot', name: 'Hot Start', rank: 2 })
  });
  const slowerMode = (a, b) => !START_MODES[a] ? b : !START_MODES[b] ? a : START_MODES[a].rank <= START_MODES[b].rank ? a : b;
  const boilerMode = temp => !isFiniteNumber(temp) ? '' : temp > BOILER_LIMITS.hot ? 'hot' : temp >= BOILER_LIMITS.warm ? 'warm' : 'cold';
  const boilerModeByHours = span => !isFiniteNumber(span) ? '' : span < BOILER_LIMITS.hotHours ? 'hot' : span <= BOILER_LIMITS.warmHours ? 'warm' : 'cold';
  /* 판단 순서(느린 커브부터). N1은 HP·IP 모두 넘을 때만, 나머지 Hot = N2. 시간 = 분(Run-up = 속도 100%, full = 100% 부하, done = 완료로 봄) */
  const TURBINE_CURVES = Object.freeze([
    Object.freeze({ key: 'N6', mode: 'cold', when: 'HP 또는 IP 130℃ 미만', runup: 50, full: 180, done: 168, test: (hp, ip) => hp < 130 || ip < 130 }),
    Object.freeze({ key: 'N5', mode: 'cold', when: 'HP 160℃ 미만 또는 IP 200℃ 미만', runup: 50, full: 170, done: 155, test: (hp, ip) => hp < 160 || ip < 200 }),
    Object.freeze({ key: 'N4', mode: 'warm', when: 'HP 380℃ 미만 또는 IP 310℃ 미만', runup: 40, full: 130, done: 110, test: (hp, ip) => hp < 380 || ip < 310 }),
    Object.freeze({ key: 'N3', mode: 'warm', when: 'HP 410℃ 미만 또는 IP 380℃ 미만', runup: 26, full: 82, done: 60, test: (hp, ip) => hp < 410 || ip < 380 }),
    Object.freeze({ key: 'N1', mode: 'hot', when: 'HP 450℃·IP 400℃ 넘음', runup: 4, full: 25, done: null, test: (hp, ip) => hp > 450 && ip > 400 }),
    Object.freeze({ key: 'N2', mode: 'hot', when: 'HP 410℃·IP 380℃ 넘음', runup: 4, full: 40, done: null, test: () => true })
  ]);
  /* 없는 쪽 온도는 판단에서 뺀다(둘 다 없으면 null) */
  function turbineCurve(hp, ip) {
    if (!isFiniteNumber(hp) && !isFiniteNumber(ip)) return null;
    const h = isFiniteNumber(hp) ? hp : Infinity, i = isFiniteNumber(ip) ? ip : Infinity;
    return TURBINE_CURVES.find(curve => curve.test(h, i));
  }
  /* 기본 TAG(사용자 DCS Popup Trend 12-24 08:55): Bed = UNIT1·2 COMBUSTOR BOTTOM TEMP, 터빈 = Temperature Casing HPT·IPT(CTO·지침서·Governor 도면의 MAA10CT045·MAB10CT045).
     Cyclone 출구(Bed 값이 없을 때 대신)·Master·발전량은 실제 값 기능에서 확인된 것. IPT Casing inner·mid(MAB10CT065·070·075)는 판단에 안 씀 */
  const CONDITION_TAGS = Object.freeze({
    unit1: Object.freeze({ bed: Object.freeze(['104HHC10CT901XQ01']), cyclone: Object.freeze(['104HNA60CT901XQ01', '104HNA10CT901XQ01']), master: Object.freeze(['HICUM04BLR1']) }),
    unit2: Object.freeze({ bed: Object.freeze(['204HHC10CT901XQ01']), cyclone: Object.freeze(['204HNA60CT901XQ01', '204HNA10CT901XQ01']), master: Object.freeze(['HICUM04BLR2']) }),
    turbine: Object.freeze({ hp: Object.freeze(['MAA10CT045-XE01_V2']), ip: Object.freeze(['MAB10CT045-XE01_V2']), power: Object.freeze(['MKA10CE001-XE01_V2']) })
  });
  const CONDITION_TAG_FIELDS = Object.freeze([
    ['unit1', 'bed', '#1 Bed 온도(Combustor Bottom)'], ['unit2', 'bed', '#2 Bed 온도(Combustor Bottom)'], ['turbine', 'hp', '터빈 HP 메탈 온도(Casing HPT)'], ['turbine', 'ip', '터빈 IP 메탈 온도(Casing IPT)'],
    ['unit1', 'cyclone', '#1 Cyclone 출구 온도'], ['unit2', 'cyclone', '#2 Cyclone 출구 온도'], ['unit1', 'master', '#1 보일러 Master'], ['unit2', 'master', '#2 보일러 Master'],
    ['turbine', 'power', '발전량(MW)']
  ].map(([part, key, label]) => Object.freeze({ part, key, label })));
  /* TAG 설정 정리: 틀린 모양은 null. 비우면 기본값(Bed·HP·IP는 빈 채로 둘 수 있음) */
  function cleanConditionTags(input) {
    const out = {};
    for (const part of ['unit1', 'unit2', 'turbine']) out[part] = {};
    for (const field of CONDITION_TAG_FIELDS) {
      const raw = input?.[field.part]?.[field.key];
      const list = raw === undefined ? [...CONDITION_TAGS[field.part][field.key]] : Array.isArray(raw) ? raw : null;
      if (!list || list.length > ACTUAL_LIMITS.itemTags) return null;
      const tags = [];
      for (const value of list) {
        const tag = actualTagText(value);
        if (!tag) continue;
        if (!ACTUAL_TAG.test(tag)) return null;
        if (!tags.includes(tag)) tags.push(tag);
      }
      out[field.part][field.key] = tags;
    }
    return conditionTagList(out).length > ACTUAL_LIMITS.tags ? null : out;
  }
  const conditionTagList = tags => [...new Set(CONDITION_TAG_FIELDS.flatMap(field => tags?.[field.part]?.[field.key] || []))];
  /* 운전 여부·정지 시각: 끝 값이 on 넘으면 운전 중. 아니면 끝에서 거슬러 올라가 on 넘던 마지막 분 다음 분 = 정지 시각(기간 내내 꺼짐이면 모름) */
  function runState(points, on) {
    if (!points?.length) return { known: false, running: null, stoppedAt: null };
    if (points[points.length - 1][1] > on) {
      let index = points.length - 1;
      while (index > 0 && points[index - 1][1] > on) index -= 1;
      return { known: true, running: true, stoppedAt: null, since: index > 0 ? points[index][0] : null };
    }
    for (let index = points.length - 1; index >= 0; index -= 1) {
      if (points[index][1] > on) return { known: true, running: false, stoppedAt: points[index + 1][0], lastOn: points[index][0] };
    }
    return { known: true, running: false, stoppedAt: null, offSince: points[0][0] };
  }
  /* 최소제곱 직선 y = a + b·x 와 R² */
  function leastSquares(pairs) {
    const n = pairs.length;
    if (n < 2) return null;
    let sx = 0, sy = 0, sxx = 0, sxy = 0, syy = 0;
    for (const [x, y] of pairs) { sx += x; sy += y; sxx += x * x; sxy += x * y; syy += y * y; }
    const den = n * sxx - sx * sx;
    if (!den) return null;
    const b = (n * sxy - sx * sy) / den, a = (sy - b * sx) / n;
    const tot = syy - sy * sy / n, res = pairs.reduce((sum, [x, y]) => sum + (y - a - b * x) ** 2, 0);
    return { a, b, r2: tot > 0 ? 1 - res / tot : 1 };
  }
  /* 식는 추세. end = 마지막 값 시각, from = 정지 시각(그 앞은 안 씀) */
  function coolingFit(points, { end, from = null, windowHours = 6, ambient = CONDITION_AMBIENT } = {}) {
    if (!points?.length || !Number.isFinite(end)) return null;
    const recent = points.filter(([time]) => time <= end && time > end - 10 * 60000).map(([, value]) => value);
    const current = recent.length ? recent.reduce((sum, value) => sum + value, 0) / recent.length : null;
    const hour = points.filter(([time]) => time <= end && time >= end - 3600000 && (!Number.isFinite(from) || time >= from));
    const line = hour.length >= 10 ? leastSquares(hour.map(([time, value]) => [(time - end) / 3600000, value])) : null;
    const rate = line ? line.b : null;
    const base = { ok: false, current, rate, ambient };
    if (current === null) return { ...base, reason: '값 없음' };
    if (rate === null) return { ...base, reason: '최근 1시간 값이 모자람' };
    if (rate > -0.3) return { ...base, reason: '식는 중이 아님' };
    const start = Math.max(end - windowHours * 3600000, Number.isFinite(from) ? from : -Infinity);
    const picked = [];
    let next = start;
    for (const [time, value] of points) {
      if (time < start || time > end || value <= ambient + 5) continue;
      if (time >= next) { picked.push([(time - end) / 3600000, Math.log(value - ambient)]); next = time + 5 * 60000; }
    }
    const fit = picked.length >= 6 ? leastSquares(picked) : null;
    if (!fit || !(fit.b < 0)) return { ...base, reason: '추세를 맞추지 못함' };
    return { ok: true, current, rate, ambient, k: -fit.b, r2: fit.r2, from: start, to: end, count: picked.length, spanHours: (end - start) / 3600000 };
  }
  const fitTempAt = (fit, hoursAhead) => fit.ambient + (fit.current - fit.ambient) * Math.exp(-fit.k * hoursAhead);
  const fitShaky = fit => Boolean(fit?.ok) && (fit.r2 < 0.8 || fit.spanHours < 1.5);
  /* 추세에 쓸 시작: 정지 시각 + 30분(정지 뒤 시간의 1/3까지). 정지 시각을 모르면 null(최근 6시간) */
  const fitFrom = (stoppedAt, end) => Number.isFinite(stoppedAt) && Number.isFinite(end) ? stoppedAt + Math.min(30 * 60000, Math.max(0, end - stoppedAt) / 3) : null;
  /* 그 온도까지 몇 시간(지금보다 높으면 0, 주변 온도 이하면 닿지 않음 = null) */
  function fitHoursTo(fit, target) {
    if (!fit?.ok) return null;
    if (target >= fit.current) return 0;
    if (target <= fit.ambient) return null;
    return Math.log((fit.current - fit.ambient) / (target - fit.ambient)) / fit.k;
  }
  /* 앞으로 판단이 바뀌는 시각: evaluate(시간) → { key, ... }를 5분 간격으로 horizon까지 */
  function conditionChanges(evaluate, end, horizonHours, stepMinutes = 5) {
    const out = [];
    let previous = evaluate(0);
    for (let minute = stepMinutes; minute <= horizonHours * 60; minute += stepMinutes) {
      const now = evaluate(minute / 60);
      if (now && previous && now.key !== previous.key) out.push({ at: end + minute * 60000, hours: minute / 60, from: previous, to: now });
      previous = now;
    }
    return out;
  }
  /* 예상 곡선(그래프 점선): end부터 step분 간격, 주변 온도 + 10℃ 또는 horizon까지 */
  function projectionPoints(fit, end, horizonHours, stepMinutes = 15) {
    if (!fit?.ok) return [];
    const out = [];
    for (let minute = 0; minute <= horizonHours * 60; minute += stepMinutes) {
      const value = fitTempAt(fit, minute / 60);
      out.push([end + minute * 60000, value]);
      if (value < fit.ambient + 10) break;
    }
    return out;
  }
  /* ---------------- 기동 조건 계산(CONDITION_CALC_V1, 12-24) ----------------
     사용자 12-24 18:10 '현재 상태에서 몇 시간 뒤에 기동하면 터빈 Casing 온도와 Bed 온도를 예측해 기동 조건이 몇인지 + 몇 시간 뒤 정지했을 때
     몇 시간 뒤 기동하면 기동 조건이 뭔지'. 18:4x 사용자 결정(물음 카드 '정지 시간으로'): 보일러 기동 구분 = Plant 정지 시간(Hot < 8 · Warm 8~48 · Cold > 48시간),
     Bed(Combustor Bottom) 온도는 참고 — 2024년 이후 정지 17번 모두 Bed TAG가 정지 1시간 안에 350℃ 아래로 떨어졌고(유동이 멈추면 가라앉은 Bed 위 온도로 보임),
     업무일지 재기동 6번(트립 3·4시간 뒤 Hot, 11.7~18.3시간 뒤 Warm)은 모두 정지 시간 기준과 맞음.
     식는 모양 = 과거 실적(DataPARC 10분 평균)의 비율 r(t) = (T − 25)/(T정지 − 25) 중간값 [정지 뒤 시간, 비율]:
     - 터빈 HP·IP Casing: 계획정비 Plant 정지 3번(2024-04-30 21:30 · 2025-05-01 22:00 · 2026-04-10 23:30, 발전 2MW 이하 = 정지) 0~48시간.
       하나씩 빼고 만든 모양으로 맞춰 보면 HP 평균 ±4℃(최대 10℃) · IP 평균 ±12℃(최대 39℃ — 2024-04-30은 IP가 더 천천히 식음).
       예전 '최근 6시간 지수 추세'는 정지 6시간째에 24시간 뒤 HP를 54~61℃ 낮게 봄 → 터빈 예측은 이 모양으로 바꿈.
       48시간 넘으면 36~48시간 기울기로 연장(실제는 더 천천히 식을 수 있음 — 지침서 Turning Gear 120℃까지 약 120시간)
     - 보일러 Bed·Cyclone 출구(참고): 자연 냉각(Fan 정지) — 재기동 대기 3번 · 트립 2번 · 2025-02-20 · 계획정비 5번(강제 냉각 전까지) 0~8시간,
       넘으면 Bed τ 20시간 · Cyclone τ 29시간으로 연장. 정지 2·4·6시간째에서 4~12시간 뒤를 맞춰 보면(정지 16번) 최근 6시간 지수 추세보다 이쪽이 맞음 —
       Bed 평균 오차 29℃(추세 56℃), 재기동 대기 4번만 보면 Bed 26℃(60℃) · Cyclone 39℃(76℃). Fan을 돌려 식히면(정비) 실제가 훨씬 빨리 식음
     예측: 정지 뒤 시간 t를 알면 T(t + Δ) = 25 + (T(t) − 25)·r(t + Δ)/r(t). 모르면 흔한 정지 온도(stop)에서 지금 온도가 되는 t를 찾아 이어 감.
     식는 중이 아니면(최근 1시간 −0.3℃/h보다 덜 내려감 — 데우는 중 등) 지금 값 그대로 */
  const frozenPoints = list => Object.freeze(list.map(point => Object.freeze(point)));
  const COOLING = Object.freeze({
    hp: Object.freeze({ stop: 470, tail: 0.0207, points: frozenPoints([[0.5, 0.977], [1, 0.96], [1.5, 0.943], [2, 0.927], [3, 0.893], [4, 0.86], [5, 0.829], [6, 0.8], [7, 0.777], [8, 0.756],
      [10, 0.718], [12, 0.685], [14, 0.655], [16, 0.628], [18, 0.602], [20, 0.578], [22, 0.554], [24, 0.531], [27, 0.498], [30, 0.467], [33, 0.438], [36, 0.408], [39, 0.381], [42, 0.357], [45, 0.337], [48, 0.318]]) }),
    ip: Object.freeze({ stop: 435, tail: 0.017, points: frozenPoints([[0.5, 0.994], [1, 0.987], [1.5, 0.979], [2, 0.972], [3, 0.952], [4, 0.928], [5, 0.901], [6, 0.875], [7, 0.852], [8, 0.831],
      [10, 0.792], [12, 0.759], [14, 0.731], [16, 0.705], [18, 0.682], [20, 0.66], [22, 0.638], [24, 0.617], [27, 0.587], [30, 0.557], [33, 0.529], [36, 0.5], [39, 0.473], [42, 0.449], [45, 0.428], [48, 0.408]]) }),
    bed: Object.freeze({ stop: 800, tail: 0.05, points: frozenPoints([[0.25, 0.588], [0.5, 0.455], [1, 0.377], [1.5, 0.345], [2, 0.325], [3, 0.296], [4, 0.279], [6, 0.249], [8, 0.239]]) }),
    cyclone: Object.freeze({ stop: 820, tail: 0.035, points: frozenPoints([[0.25, 0.868], [0.5, 0.866], [1, 0.845], [1.5, 0.827], [2, 0.806], [3, 0.776], [4, 0.724], [5, 0.695], [6, 0.663], [8, 0.607]]) })
  });
  /* 정지 뒤 hours시간의 비율(0시간 = 1). 끝 점 뒤는 tail(1/h)로 지수 연장 */
  function coolRatio(kind, hours) {
    const curve = COOLING[kind];
    if (!curve || !isFiniteNumber(hours)) return null;
    if (hours <= 0) return 1;
    let previous = [0, 1];
    for (const point of curve.points) {
      if (hours <= point[0]) return previous[1] + (point[1] - previous[1]) * (hours - previous[0]) / (point[0] - previous[0]);
      previous = point;
    }
    return previous[1] * Math.exp(-curve.tail * (hours - previous[0]));
  }
  /* 그 비율이 되는 정지 뒤 시간(coolRatio를 거꾸로) */
  function coolHours(kind, ratio) {
    const curve = COOLING[kind];
    if (!curve || !isFiniteNumber(ratio)) return null;
    if (ratio >= 1) return 0;
    if (ratio <= 0) return Infinity;
    let previous = [0, 1];
    for (const point of curve.points) {
      if (ratio >= point[1]) return previous[0] + (previous[1] - ratio) / (previous[1] - point[1]) * (point[0] - previous[0]);
      previous = point;
    }
    return previous[0] + Math.log(previous[1] / ratio) / curve.tail;
  }
  /* 지금 온도 value(정지 뒤 hours시간 — 모르면 null)에서 ahead시간 뒤 온도. basis = stop(정지 뒤 시간으로) | shift(흔한 정지 온도로 시간을 찾음) */
  function coolAhead(kind, { value, hours = null, ahead = 0 } = {}) {
    const curve = COOLING[kind];
    if (!curve || !isFiniteNumber(value) || !isFiniteNumber(ahead)) return null;
    if (value <= CONDITION_AMBIENT) return { value, hours, basis: 'ambient', extrapolated: false };
    const known = isFiniteNumber(hours) && hours >= 0;
    const from = known ? hours : coolHours(kind, Math.min(1, (value - CONDITION_AMBIENT) / (curve.stop - CONDITION_AMBIENT)));
    const to = from + Math.max(0, ahead);
    return { value: CONDITION_AMBIENT + (value - CONDITION_AMBIENT) * coolRatio(kind, to) / coolRatio(kind, from), hours: to, basis: known ? 'stop' : 'shift',
      extrapolated: to > curve.points[curve.points.length - 1][0] };
  }
  const notCooling = fit => Boolean(fit) && !fit.ok && fit.reason === '식는 중이 아님';
  /* 정지한 보일러의 hoursAhead시간 뒤 온도(참고): 자연 냉각 실적 모양. 운전 중·식는 중이 아니면 지금 값 */
  function boilerTempAt(item, hoursAhead) {
    if (!item || !isFiniteNumber(item.value)) return null;
    if (item.run?.running !== false || !(hoursAhead > 0) || notCooling(item.fit)) return item.value;
    return coolAhead(item.source === 'bed' ? 'bed' : 'cyclone', { value: item.value, hours: item.stoppedHours, ahead: hoursAhead })?.value ?? null;
  }
  /* 정지한 터빈의 hoursAhead시간 뒤 HP·IP(과거 계획정비 식는 모양). 운전 중·값 없음·식는 중이 아닌 쪽은 지금 값 그대로 */
  function turbineTempsAt(turbine, hoursAhead) {
    let extrapolated = false;
    const side = key => {
      const value = turbine?.[key]?.value;
      if (!isFiniteNumber(value)) return null;
      if (turbine.run?.running !== false || !(hoursAhead > 0) || notCooling(turbine[key].fit)) return value;
      const next = coolAhead(key, { value, hours: turbine.stoppedHours, ahead: hoursAhead });
      extrapolated = extrapolated || next.extrapolated;
      return next.value;
    };
    const hp = side('hp'), ip = side('ip');
    return { hp, ip, extrapolated };
  }
  /* 예상 곡선(그래프 점선): at(시간) → 값, end부터 step분 간격, 주변 온도 + 10℃ 또는 horizon까지 */
  function predictPoints(at, end, horizonHours, stepMinutes = 15) {
    if (!isFiniteNumber(end)) return [];
    const out = [];
    for (let minute = 0; minute <= horizonHours * 60; minute += stepMinutes) {
      const value = at(minute / 60);
      if (!isFiniteNumber(value)) break;
      out.push([end + minute * 60000, value]);
      if (value < CONDITION_AMBIENT + 10) break;
    }
    return out;
  }
  const lastTime = points => points?.length ? points[points.length - 1][0] : null;
  const sourceName = source => source === 'bed' ? 'Bed' : 'Cyclone 출구';
  /* 보일러·터빈 판단 + 바뀌는 시각 + 추천. data = actualMerge(parts), wall = 지금(벽시계 ms).
     보일러 mode = 정지 시간(basis hours). 정지 시각을 모르면(분석 기간 내내 꺼짐) 기간이 48시간 넘으면 Cold, 아니면 온도로 대신(basis temp).
     changes = 판단이 바뀌는 시각(정지 8·48시간), tempChanges = 온도가 650·350℃ 아래로 가는 시각(참고) */
  function conditionReport(data, { wall = nowWall(), tags = CONDITION_TAGS, horizonHours = 168 } = {}) {
    const series = list => list?.length ? actualItemPoints({ tags: list }, data) : [];
    const boilers = ['unit1', 'unit2'].map(unit => {
      const set = tags[unit], bed = series(set.bed), cyclone = series(set.cyclone), master = series(set.master);
      const source = bed.length ? 'bed' : cyclone.length ? 'cyclone' : '';
      const temp = source === 'bed' ? bed : cyclone;
      const run = runState(master, 1);
      const end = lastTime(temp) ?? lastTime(master); // 온도 값이 없으면 Master 끝 시각(정지 시간은 그래도 셈)
      const stopped = run.known && run.running === false;
      const fit = temp.length && stopped ? coolingFit(temp, { end, from: fitFrom(run.stoppedAt, end) }) : null;
      const value = fit?.current ?? (temp.length ? actualValueAt(temp, lastTime(temp)) : null);
      const stoppedHours = run.stoppedAt !== null && end !== null ? (end - run.stoppedAt) / 3600000 : null;
      const offHours = stopped && run.stoppedAt === null && isFiniteNumber(run.offSince) && end !== null ? (end - run.offSince) / 3600000 : null; // 기간 내내 꺼짐 = 적어도 이만큼
      const byHours = boilerModeByHours(stoppedHours) || (offHours > BOILER_LIMITS.warmHours ? 'cold' : ''), byTemp = boilerMode(value);
      const basis = byHours ? 'hours' : byTemp ? 'temp' : '';
      const item = { unit, source, points: temp, end, run, fit, value, mode: byHours || byTemp, basis, byHours, byTemp, stoppedHours, offHours };
      const tempAt = hours => boilerTempAt(item, hours);
      const tempChanges = stopped && isFiniteNumber(value) && end !== null ? conditionChanges(hours => ({ key: boilerMode(tempAt(hours)) }), end, horizonHours)
        .map(change => ({ ...change, label: `${sourceName(source)} ${change.to.key === 'warm' ? BOILER_LIMITS.hot : BOILER_LIMITS.warm}℃ 아래` })) : [];
      const hourChanges = stopped && run.stoppedAt !== null && end !== null ? [[BOILER_LIMITS.hotHours, 'hot', 'warm'], [BOILER_LIMITS.warmHours, 'warm', 'cold']]
        .map(([hours, from, to]) => ({ at: run.stoppedAt + hours * 3600000, hours: (run.stoppedAt + hours * 3600000 - end) / 3600000, from: { key: from }, to: { key: to }, label: `정지 ${hours}시간` }))
        .filter(change => change.hours > 0) : [];
      item.changes = basis === 'temp' ? tempChanges : hourChanges;
      item.tempChanges = basis === 'temp' ? [] : tempChanges; // 참고(판단 아님)
      item.projection = stopped && isFiniteNumber(value) ? predictPoints(tempAt, end, 12) : [];
      return item;
    });
    const set = tags.turbine, hp = series(set.hp), ip = series(set.ip);
    const run = runState(series(set.power), 2);
    const end = Math.max(lastTime(hp) ?? -Infinity, lastTime(ip) ?? -Infinity);
    const turbineEnd = Number.isFinite(end) ? end : null;
    const stopped = run.known && run.running === false;
    const fitOf = points => turbineEnd !== null && points.length && stopped ? coolingFit(points, { end: turbineEnd, from: fitFrom(run.stoppedAt, turbineEnd) }) : null;
    const hpFit = fitOf(hp), ipFit = fitOf(ip);
    const hpValue = hpFit?.current ?? (hp.length ? actualValueAt(hp, lastTime(hp)) : null), ipValue = ipFit?.current ?? (ip.length ? actualValueAt(ip, lastTime(ip)) : null);
    const curve = turbineCurve(hpValue, ipValue);
    const turbine = { source: hp.length || ip.length ? 'metal' : '', end: turbineEnd, run, hp: { points: hp, fit: hpFit, value: hpValue }, ip: { points: ip, fit: ipFit, value: ipValue },
      curve, mode: curve?.mode || '', stoppedHours: run.stoppedAt !== null && turbineEnd !== null ? (turbineEnd - run.stoppedAt) / 3600000 : null,
      basis: stopped && curve ? (run.stoppedAt !== null ? 'stop' : 'shift') : '' };
    const temps = hours => turbineTempsAt(turbine, hours);
    const turbineChanges = stopped && curve ? conditionChanges(hours => { const at = temps(hours); return turbineCurve(at.hp, at.ip); }, turbineEnd, horizonHours) : [];
    const horizon = Math.min(horizonHours, 96, (turbineChanges.at(-1)?.hours || 12) + 12);
    turbine.changes = turbineChanges.map(change => ({ ...change, label: turbineChangeLabel(change, temps) }));
    turbine.projection = { hp: stopped && hp.length ? predictPoints(hours => temps(hours).hp, turbineEnd, horizon) : [], ip: stopped && ip.length ? predictPoints(hours => temps(hours).ip, turbineEnd, horizon) : [] };
    const ends = [...boilers.map(item => item.end), turbineEnd].filter(isFiniteNumber);
    const report = { wall, end: ends.length ? Math.max(...ends) : null, boilers, turbine };
    report.advice = conditionAdvice(report);
    return report;
  }
  /* 커브가 바뀌는 까닭: 그 시각에 어느 쪽이 경계를 지났는지 */
  /* 커브에서 다음 커브로 넘어가는 경계(그 커브의 [HP, IP] — 어느 쪽이든 아래로 가면 다음 커브) */
  const CURVE_LIMITS = Object.freeze({ N5: [130, 130], N4: [160, 200], N3: [380, 310], N2: [410, 380], N1: [450, 400] });
  function curveCrossing(fromKey, before, after) {
    const limits = CURVE_LIMITS[fromKey] || [];
    const crossed = [];
    if (isFiniteNumber(limits[0]) && isFiniteNumber(before?.hp) && isFiniteNumber(after?.hp) && before.hp >= limits[0] && after.hp < limits[0]) crossed.push(`HP ${limits[0]}℃ 아래`);
    if (isFiniteNumber(limits[1]) && isFiniteNumber(before?.ip) && isFiniteNumber(after?.ip) && before.ip >= limits[1] && after.ip < limits[1]) crossed.push(`IP ${limits[1]}℃ 아래`);
    return crossed.join(' · ');
  }
  function turbineChangeLabel(change, temps) {
    return curveCrossing(change.from.key, temps(Math.max(0, change.hours - 5 / 60)), temps(change.hours)) || `${change.from.key} → ${change.to.key}`;
  }
  /* Lead 순서: 빠른 Start-up(Hot → Warm → Cold) → 늦게 정지한 쪽 → 뜨거운 쪽 */
  const leadOrder = (a, b) => (START_MODES[b.mode]?.rank ?? -1) - (START_MODES[a.mode]?.rank ?? -1)
    || (a.hours ?? Infinity) - (b.hours ?? Infinity) || (b.temp ?? -Infinity) - (a.temp ?? -Infinity);
  /* 추천: 터빈 운전 중이면 정지 보일러(Lead 순서 첫째)를 기동해 Tie-in, 터빈도 정지면 Plant 기동 = Lead와 터빈 중 느린 쪽.
     items = [{ unit, state: running|stopped|nodata, mode, hours, temp }], turbine = { state, curve, mode }, prefer = 먼저 볼 호기 */
  function startAdvice(items, turbine, prefer = '') {
    if (!items.some(item => item.state !== 'nodata')) return { kind: 'nodata', situation: '', unit: '' };
    const stopped = items.filter(item => item.state === 'stopped' && item.mode).sort(leadOrder);
    if (!stopped.length) return { kind: 'running', situation: '', unit: '' };
    const lead = stopped.find(item => item.unit === prefer) || stopped[0];
    if (turbine.state === 'running') return { kind: 'boiler', situation: lead.mode, unit: lead.unit, boiler: lead.mode, turbine: '' };
    const overall = turbine.curve ? slowerMode(lead.mode, turbine.mode) : lead.mode;
    return { kind: 'plant', situation: overall, unit: lead.unit, boiler: lead.mode, turbine: turbine.mode || '', curve: turbine.curve?.key || '',
      limitedBy: turbine.curve && overall !== lead.mode ? 'turbine' : turbine.curve && overall !== turbine.mode ? 'boiler' : '' };
  }
  const runOf = run => !run?.known ? 'nodata' : run.running ? 'running' : 'stopped';
  function conditionAdvice(report) {
    const items = report.boilers.map(item => ({ unit: item.unit, state: runOf(item.run), mode: item.mode, hours: item.stoppedHours ?? item.offHours, temp: item.value }));
    return startAdvice(items, { state: report.turbine.run.running ? 'running' : 'stopped', curve: report.turbine.curve, mode: report.turbine.mode });
  }
  /* 상황 고르기 창(START_PICK_V1): 고른 호기를 지금 기동한다면 — conditionReport 판단을 호기 하나로.
     kind = nodata(값 없음) | running(그 보일러 운전 중) | novalue(정지했지만 온도 없음 → 정지 시간만) | boiler(터빈 운전 중 → 기동 뒤 Tie-in) | plant(터빈도 정지 → 보일러·터빈 중 느린 쪽) */
  function unitStartCondition(report, unit) {
    const boiler = report?.boilers?.find(item => item.unit === unit);
    if (!boiler || !boiler.run?.known) return { kind: 'nodata', unit, situation: '' };
    const base = { unit, boiler, hours: boiler.stoppedHours, temp: boiler.value, source: boiler.source, end: boiler.end, basis: boiler.basis };
    if (boiler.run.running) return { ...base, kind: 'running', situation: '' };
    if (!isFiniteNumber(boiler.value)) { // 온도 값이 없으면 정지 시간만
      const hours = isFiniteNumber(boiler.stoppedHours) ? boiler.stoppedHours
        : isFiniteNumber(boiler.run.stoppedAt) && isFiniteNumber(report.wall) ? Math.max(0, report.wall - boiler.run.stoppedAt) / 3600000 : null;
      return { ...base, hours, kind: 'novalue', situation: boilerModeByHours(hours) || (boiler.offHours > BOILER_LIMITS.warmHours ? 'cold' : '') };
    }
    const turbine = report.turbine, plant = Boolean(turbine?.run?.known) && turbine.run.running === false;
    const curve = plant ? turbine.curve : null;
    const situation = curve ? slowerMode(boiler.mode, curve.mode) : boiler.mode;
    return { ...base, kind: plant ? 'plant' : 'boiler', situation, boilerMode: boiler.mode, turbineMode: curve?.mode || '', curve: curve?.key || '',
      turbineKnown: Boolean(turbine?.run?.known), limitedBy: curve && situation !== boiler.mode ? 'turbine' : '' };
  }
  /* 창의 추천 까닭: '정지 8~48시간 · 터빈 N4 Warm Start → 느린 터빈 기준'. 정지 시각을 모르면 온도로 */
  function startReason(cond) {
    if (!cond?.situation) return '';
    const name = key => situationOf('startup', key)?.name || '';
    const tempRange = mode => mode === 'hot' ? '650℃ 넘음' : mode === 'warm' ? '350~650℃' : '350℃ 미만';
    const hourRange = mode => mode === 'hot' ? '8시간 이내' : mode === 'warm' ? '8~48시간' : '48시간 넘음';
    if (cond.kind === 'novalue') return `온도 값 없음 · 정지 ${hourRange(cond.situation)}`;
    const parts = [cond.basis === 'temp' ? `정지 시각 모름 · ${sourceName(cond.source)} ${tempRange(cond.boilerMode)}` : `정지 ${hourRange(cond.boilerMode)}`];
    if (cond.kind === 'plant') parts.push(cond.curve ? `터빈 ${cond.curve} ${name(cond.turbineMode)}${cond.limitedBy === 'turbine' ? ' → 느린 터빈 기준' : ''}` : '터빈 메탈 온도 없음');
    return parts.join(' · ');
  }
  /* 계산 칸(CONDITION_CALC_V1): 시각 at의 보일러 하나·터빈 */
  const CALC_MAX_HOURS = 168;
  const calcHours = value => { const number = Number(value); return isFiniteNumber(number) ? Math.min(CALC_MAX_HOURS, Math.max(0, number)) : 0; };
  function boilerForecast(item, at) {
    const base = { unit: item.unit, source: item.source };
    if (!item.run?.known) return { ...base, state: 'nodata' };
    if (item.run.running) return { ...base, state: 'running', temp: item.value };
    const hours = isFiniteNumber(item.run.stoppedAt) ? (at - item.run.stoppedAt) / 3600000 : null;
    const minHours = hours === null && isFiniteNumber(item.run.offSince) ? (at - item.run.offSince) / 3600000 : null;
    const temp = isFiniteNumber(item.end) ? boilerTempAt(item, (at - item.end) / 3600000) : null;
    const byHours = boilerModeByHours(hours) || (minHours > BOILER_LIMITS.warmHours ? 'cold' : ''), byTemp = boilerMode(temp);
    return { ...base, state: 'stopped', planned: false, hours: hours ?? minHours, known: hours !== null, temp, byHours, byTemp, mode: byHours || byTemp, basis: byHours ? 'hours' : byTemp ? 'temp' : '' };
  }
  function turbineForecast(turbine, at) {
    if (!turbine?.run?.known) return { state: 'nodata', curve: null, mode: '' };
    if (turbine.run.running) return { state: 'running', curve: null, mode: '' };
    const temps = isFiniteNumber(turbine.end) ? turbineTempsAt(turbine, (at - turbine.end) / 3600000) : { hp: null, ip: null, extrapolated: false };
    const curve = turbineCurve(temps.hp, temps.ip);
    return { state: 'stopped', planned: false, hours: isFiniteNumber(turbine.run.stoppedAt) ? (at - turbine.run.stoppedAt) / 3600000 : null,
      hp: temps.hp, ip: temps.ip, extrapolated: temps.extrapolated, curve, mode: curve?.mode || '' };
  }
  /* ① 지금(마지막 값 시각 report.end)부터 hours시간 뒤 기동하면 */
  function startForecast(report, { hours = 0 } = {}) {
    const base = report?.end;
    if (!isFiniteNumber(base)) return { kind: 'nodata', situation: '', unit: '', boilers: [], turbine: { state: 'nodata', curve: null, mode: '' } };
    const ahead = calcHours(hours), at = base + ahead * 3600000;
    const boilers = report.boilers.map(item => boilerForecast(item, at)), turbine = turbineForecast(report.turbine, at);
    return { ...startAdvice(boilers, turbine), base, at, hours: ahead, boilers, turbine }; // 추천의 boiler·turbine(글자)보다 설비 값이 뒤에
  }
  /* ② stopIn시간 뒤 정지(scope = plant | unit1 | unit2) → 정지 후 after시간 뒤 기동하면. 지금 운전 중인 설비는 지금 값에서 자연 냉각 실적 모양으로,
     이미 정지한 설비는 그 정지 시각 그대로. 보일러 하나만 세워도 남은 보일러가 없으면 터빈도 같이 섬 */
  function restartForecast(report, { stopIn = 0, after = 0, scope = 'plant' } = {}) {
    const base = report?.end;
    if (!isFiniteNumber(base)) return { kind: 'nodata', situation: '', unit: '', boilers: [], turbine: { state: 'nodata', curve: null, mode: '' } };
    const wait = calcHours(stopIn), off = calcHours(after), stopAt = base + wait * 3600000, at = stopAt + off * 3600000;
    const units = scope === 'unit1' || scope === 'unit2' ? [scope] : ['unit1', 'unit2'];
    const boilers = report.boilers.map(item => {
      if (!(item.run?.known && item.run.running && units.includes(item.unit))) return boilerForecast(item, at);
      const temp = item.source && isFiniteNumber(item.value) ? coolAhead(item.source, { value: item.value, hours: 0, ahead: off }).value : null;
      const mode = boilerModeByHours(off);
      return { unit: item.unit, source: item.source, state: 'stopped', planned: true, hours: off, known: true, temp, byHours: mode, byTemp: boilerMode(temp), mode, basis: 'hours' };
    });
    const t = report.turbine, keeps = boilers.some(item => item.state === 'running');
    let turbine;
    if (t?.run?.known && t.run.running && (units.length === 2 || !keeps)) {
      const side = key => isFiniteNumber(t[key].value) ? coolAhead(key, { value: t[key].value, hours: 0, ahead: off }) : null;
      const hp = side('hp'), ip = side('ip'), curve = turbineCurve(hp?.value ?? null, ip?.value ?? null);
      turbine = { state: 'stopped', planned: true, hours: off, hp: hp?.value ?? null, ip: ip?.value ?? null, extrapolated: Boolean(hp?.extrapolated || ip?.extrapolated), curve, mode: curve?.mode || '' };
    } else turbine = turbineForecast(t, at);
    return { ...startAdvice(boilers, turbine, units.length === 1 ? units[0] : ''), base, stopAt, at, stopIn: wait, after: off, scope: units.length === 2 ? 'plant' : units[0], boilers, turbine };
  }

  /* 값이 없을 때(정지 계산 칸) 가정하는 정격 운전 — 보일러 둘·터빈 운전, 온도 = COOLING 흔한 정지 온도(Bed 800 · HP 470 · IP 435℃) */
  function typicalReport(wall = nowWall()) {
    const run = Object.freeze({ known: true, running: true, stoppedAt: null, offSince: null });
    return { wall, end: wall, assumed: true,
      boilers: ['unit1', 'unit2'].map(unit => ({ unit, source: 'bed', value: COOLING.bed.stop, run, end: wall, fit: null, stoppedHours: null, mode: '' })),
      turbine: { run, end: wall, hp: { value: COOLING.hp.stop, fit: null }, ip: { value: COOLING.ip.stop, fit: null }, stoppedHours: null, curve: null, mode: '' } };
  }
  /* ③ 정지 시각 stopAt(벽시계 ms)에 세우면 정지 뒤 몇 시간부터 어떤 Start-up인지(CONDITION_TIMELINE_V1, 12-25 사용자 '[ ]시에 정지하면 모든 start-up 조건이
     각 몇시간 뒤에 start-up 조건인지'). restartForecast를 5분 간격으로 7일까지 돌려 바뀌는 곳을 찾음 — 보일러 정지 8·48시간, 터빈 커브(HP·IP 경계).
     report에 값이 없으면 정격 운전(typicalReport)으로 가정(assumed). stops = 그 시각에 세울 설비가 있음(이미 정지 중이면 false).
     segments = [{ situation, from, to(시간 — 마지막은 null), curves: 그 동안의 터빈 커브, reason: 바뀐 까닭 }], curves = 터빈 커브가 바뀌는 시간 */
  function stopTimeline(report, { stopAt = null, scope = 'plant', wall = nowWall(), stepMinutes = 5 } = {}) {
    const assumed = !isFiniteNumber(report?.end);
    const base = assumed ? typicalReport(wall) : report;
    const stopIn = isFiniteNumber(stopAt) ? (stopAt - base.end) / 3600000 : 0;
    const wait = Math.min(CALC_MAX_HOURS, Math.max(0, stopIn));
    const at = hours => restartForecast(base, { stopIn: wait, after: hours, scope });
    const first = at(0);
    const out = { assumed, base: base.end, stopAt: base.end + wait * 3600000, past: stopIn < 0, scope: first.scope, kind: first.kind,
      stops: Boolean(first.boilers?.some(item => item.planned) || first.turbine?.planned), segments: [], curves: [] };
    if (!out.stops || !first.situation) return out;
    let previous = first, segment = { situation: first.situation, from: 0, to: null, curves: [], reason: '' };
    out.segments.push(segment);
    const keep = result => { const key = result.turbine?.curve?.key; if (key && !segment.curves.includes(key)) segment.curves.push(key); };
    keep(first);
    if (first.turbine?.curve) out.curves.push({ key: first.turbine.curve.key, mode: first.turbine.curve.mode, from: 0, reason: '' });
    for (let minute = stepMinutes; minute <= CALC_MAX_HOURS * 60; minute += stepMinutes) {
      const hours = minute / 60, result = at(hours);
      const before = previous.turbine?.curve?.key || '', key = result.turbine?.curve?.key || '';
      const crossing = key && before && key !== before ? curveCrossing(before, previous.turbine, result.turbine) || `${before} → ${key}` : '';
      if (crossing) out.curves.push({ key, mode: result.turbine.curve.mode, from: hours, reason: `터빈 ${crossing}` });
      if (result.situation !== segment.situation) {
        const reasons = [], limit = result.boiler === 'cold' ? BOILER_LIMITS.warmHours : BOILER_LIMITS.hotHours;
        const byBoiler = result.boiler !== previous.boiler;
        if (byBoiler) reasons.push(`보일러 정지 ${limit}시간`);
        if (crossing) reasons.push(`터빈 ${crossing}`);
        const from = byBoiler && !crossing && limit >= hours - stepMinutes / 60 - 1e-9 && limit <= hours ? limit : hours; // 보일러 8·48시간은 그 시간 그대로
        segment.to = from;
        segment = { situation: result.situation, from, to: null, curves: [], reason: reasons.join(' · ') };
        out.segments.push(segment);
      }
      keep(result);
      previous = result;
    }
    return out;
  }

  root.GSStartupPlanModel = Object.freeze({
    createHistory, shiftHours, fillLinear,
    SHUTDOWN_SERIES, SHUTDOWN_LIMITS, newShutdownPlan, shutdownWithDefaults, nextPointTime, shutdownAxes,
    bedAshTotals, finalRemaining, shutdownCanonical, sameShutdown,
    EMERGENCY_HOURS, EMERGENCY_LIMITS, EMERGENCY_STANDARD, EMERGENCY_REFERENCES, newEmergency, emergencyStopKey, emergencyTitle, newEmergencyPlan, cleanEmergency,
    emergencyCool, emergencyCalc, shutdownView, shutdownEventTexts, emergencyReached, shutdownActualConfig,
    SERIES, HEATING_DEFAULTS, LIMITS, MEMO_FIELDS, withDefaults, newPlan, clone, parseNumber, format, hours, setHours, hourIndex, hourGap, hasHourData, removeHour, addHour, removeEmptyHours, rangeHours, addHours, clock,
    columnClocks, setClockEdit, rateMarksOn, nowWall, wallText, nowColumn, sandNowIndex, sandNowInfo, BED_MATERIAL_TAGS, bedMaterialTargets, bedMaterialValues, fillBedMaterial, sandShown, minutesBetween, shiftSandRows, sandKind, sandDelayNote, sandDelayRows, delaySandFrom, alignSand, sandAnchorGuess, isBaseTime, MILESTONES, milestoneLabels, eventEntries, notePlacement, notesToBoxes,
    parseClock, parseDateText, parseDateTimeText, splitDateTime, rateChecks, fillByRate, heatingZone, heatingText, sandMarks, customArrows, ARROW_COLORS, arrowColor, sandBalance, reuseTotals, nextSandTime, axes, ticks, canonical, same,
    ACTUAL_TAG, ACTUAL_LIMITS, ACTUAL_SERIES, ACTUAL_COLORS, ACTUAL_SERIES_COLORS, ACTUAL_TAG_HINTS, actualDefaults, cleanActual, actualConfig, actualTags, actualStepTags, actualColor, actualShownItems,
    actualWindow, actualMerge, actualItemPoints, actualValueAt, wallIndex, wallMs, actualMarks, fuelDoneHour, fuelDonePlan, tieOutHour, actualCompare,
    SITUATIONS, situationOf, situationTitle, PROCEDURE_POINTS, procedureValues, HISTORY_STANDARDS, STANDARDS, standardPlan, blankSituationPlan, copyTitle, planFromSource, recommendStart,
    STOP_STANDARDS, STOP_GROUPS, STOP_CURVES, stopStandard, stopTitleItem,
    CONDITION_AMBIENT, BOILER_LIMITS, START_MODES, slowerMode, boilerMode, boilerModeByHours, TURBINE_CURVES, turbineCurve, CONDITION_TAGS, CONDITION_TAG_FIELDS, cleanConditionTags, conditionTagList,
    runState, leastSquares, coolingFit, fitTempAt, fitShaky, fitFrom, fitHoursTo, conditionChanges, projectionPoints, conditionReport, conditionAdvice, unitStartCondition, startReason,
    COOLING, coolRatio, coolHours, coolAhead, boilerTempAt, turbineTempsAt, predictPoints, startAdvice, CALC_MAX_HOURS, startForecast, restartForecast,
    CURVE_LIMITS, curveCrossing, typicalReport, stopTimeline
  });
})(typeof globalThis === 'object' ? globalThis : this);
