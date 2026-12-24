/* 효율팀 기동/정지 계획 API (STARTUP_PLANS_V1)

   GET    /api/startup-plans?kind=startup        저장된 계획 목록(삭제 제외, 최근 수정순)
   GET    /api/startup-plans?id=N                계획 1건(기동 커브 + 유동사 입고 계획)
   POST   /api/startup-plans                     {kind, plan, requestId} 새 계획
   PUT    /api/startup-plans?id=N                {plan, expectedRevision, requestId} 수정
   DELETE /api/startup-plans?id=N&revision=R     삭제 표시(작성자 또는 최고관리자)
   GET    /api/startup-plans?id=N&history=1      저장 이력(최근 30번, 새것부터) — PLAN_HISTORY_V1
   GET    /api/startup-plans?id=N&revision=R     그 저장본의 계획(이력에서 불러오기)
   팀 표준(SITUATION_PICKER_V1, 12-24 — [새 계획]에서 상황을 고를 때 보이는 '저장한 계획을 표준으로 등록'):
   GET    /api/startup-plans?templates=startup   팀 표준 목록(계획 내용 없이)
   GET    /api/startup-plans?template=N          팀 표준 1건(등록할 때의 계획 내용)
   POST   /api/startup-plans?action=template     {sourceId, sourceRevision, situation, name, description, requestId} 저장된 계획을 그 저장본 그대로 등록
   DELETE /api/startup-plans?template=N          삭제 표시(등록한 사람 또는 최고관리자)

   규칙
   - 로그인한 직원만 사용. 저장·삭제는 같은 사이트의 PC 화면 요청만 받는다.
   - revision이 다르면 409와 서버 최신값을 돌려주고 덮어쓰지 않는다.
   - 빈 칸은 저장하지 않는다(0과 구분). 숫자가 아닌 값은 거절한다.
   - 테이블은 DB 연결마다 처음 한 번만 만든다.
   - 저장할 때마다 그 내용을 이력 테이블에 남긴다(계획마다 최근 30번). 이력 기록이 실패해도 저장은 그대로 성공한다.
     이 기능 전에 저장한 계획은 처음 고칠 때 고치기 전 내용도 함께 남긴다. */
import { authenticateEmployeeRequest } from '../_shared/employee-auth.js';

const TABLE = 'startup_shutdown_plans';
const HISTORY_TABLE = 'startup_shutdown_plan_revisions';
const TEMPLATE_TABLE = 'startup_shutdown_templates';
// 상황(SITUATION_PICKER_V1): 계획의 situation 칸과 팀 표준이 받는 key(화면 startup-plan-model.js SITUATIONS와 같음)
const SITUATION_KEYS = { startup: ['cold', 'warm', 'hot'], shutdown: ['emergency', 'planned', 'standby'] };
const TEMPLATE_LIMITS = { perKind: 60, nameChars: 40, descriptionChars: 200 };
const HISTORY_KEEP = 30;
const KINDS = ['startup', 'shutdown'];
const UNITS = ['unit1', 'unit2'];
const SERIES = ['output', 'temp', 'load1', 'load2'];
const MAX_BODY_BYTES = 131072;
const MAX_PLAN_BYTES = 98304;
const HOUR_MIN = -48;
const MAX_ARROWS = 12; // 그래프 화살표(직접 입력) 최대 개수
const HOUR_MAX = 168;
const MAX_HOURS = 120;
const MAX_SAND_ROWS = 240;
const MAX_REUSE_ROWS = 40;
const MAX_CONTACT_ROWS = 30;
const MEMO_KEYS = ['special', 'issue', 'handover', 'drivers'];
const readyDatabases = new WeakSet();

const json = (body, status = 200) => Response.json(body, {
  status,
  headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
});
const fail = (message, status, extra = {}) => json({ ok: false, message, ...extra }, status);
const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const cleanText = (value, max) => typeof value === 'string'
  ? value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, max) : null;

function validDate(value) {
  if (typeof value !== 'string' || !/^20\d{2}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}
function validDateTime(value) {
  if (typeof value !== 'string' || !/^20\d{2}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return false;
  const time = Date.parse(value + ':00Z');
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 16) === value;
}
const validClock = value => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
const finiteIn = (value, min, max) => typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
const integerIn = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
const hourKey = key => /^-?\d{1,3}$/.test(key) && integerIn(Number(key), HOUR_MIN, HOUR_MAX);
/* 상황 칸: 없거나 ''이면 없음(''), 그 종류의 key면 그대로, 아니면 null(거절) */
const situationValue = (kind, value) => value === undefined || value === null || value === '' ? '' : SITUATION_KEYS[kind].includes(value) ? value : null;

/* 칸 목록(hours): 칸을 지우거나 더한 계획만 보낸다. 오름차순 정수, 중복 없음, 처음·끝 = hourFrom·hourTo, 0시 칸 포함.
   없으면(undefined) 예전처럼 hourFrom~hourTo 전부. 형식이 틀리면 null. */
function normalizeHours(value, hourFrom, hourTo) {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length < 2 || value.length > MAX_HOURS) return null;
  for (let index = 0; index < value.length; index++) {
    if (!integerIn(value[index], HOUR_MIN, HOUR_MAX)) return null;
    if (index && value[index] <= value[index - 1]) return null;
  }
  if (value[0] !== hourFrom || value[value.length - 1] !== hourTo || !value.includes(0)) return null;
  return value.slice();
}

function hourMap(input, hourFrom, hourTo, check, hours) {
  if (input === undefined) return {};
  if (!isObject(input)) return null;
  const output = {};
  const shown = hours ? new Set(hours) : null;
  for (const [key, value] of Object.entries(input)) {
    if (!hourKey(key)) return null;
    const hour = Number(key);
    if (shown ? !shown.has(hour) : (hour < hourFrom || hour > hourTo)) continue; // 표에 없는 칸의 값은 저장하지 않는다.
    const normalized = check(value);
    if (normalized === null) return null;
    if (normalized !== '') output[String(hour)] = normalized;
  }
  return output;
}

/* 표 '일'·'시간' 칸에서 직접 고친 값(기동·정지 공통): { "hour": { date: 'YYYY-MM-DD', time: 'HH:MM' } }, 둘 중 하나만 있어도 된다.
   표에 없는 칸은 버린다. 예전 계획에는 없어서 빈 값. 형식이 틀리면 null. */
function normalizeClockEdits(input, hourFrom, hourTo, hours) {
  return hourMap(input, hourFrom, hourTo, entry => {
    if (entry === null) return '';
    if (!isObject(entry) || Object.keys(entry).some(key => !['date', 'time'].includes(key))) return null;
    const date = entry.date ?? '', time = entry.time ?? '';
    if ((date !== '' && !validDate(date)) || (time !== '' && !validClock(time))) return null;
    return date || time ? { ...(date ? { date } : {}), ...(time ? { time } : {}) } : '';
  }, hours);
}

/* 그래프 화살표(직접 입력, 기동·정지 공통): 시작 hr ~ 끝 hr 사이에 <--- 내용 ---> 를 그린다.
   예전 계획에는 없어서 빈 목록. 형식이 틀리면 null.
   색(ARROW_COLOR_V1): color = 아래 key 중 하나(없거나 ''면 기본 검정), fill = true면 그 구간을 연한 색으로 칠함.
   저장 모양은 예전과 같게 from·to·text, 색을 고른 줄만 color, 칠한 줄만 fill: true(화면 모델 arrowRow와 같음). */
const ARROW_COLOR_KEYS = ['red', 'orange', 'green', 'blue', 'purple'];
function normalizeArrows(value) {
  const input = value ?? [];
  if (!Array.isArray(input) || input.length > MAX_ARROWS) return null;
  const arrows = [];
  for (const row of input) {
    if (!isObject(row) || Object.keys(row).some(key => !['from', 'to', 'text', 'color', 'fill'].includes(key))) return null;
    const from = row.from ?? null, to = row.to ?? null;
    if (from !== null && !finiteIn(from, HOUR_MIN, HOUR_MAX)) return null;
    if (to !== null && !finiteIn(to, HOUR_MIN, HOUR_MAX)) return null;
    const text = row.text === undefined ? '' : cleanText(row.text, 60);
    if (text === null) return null;
    const color = row.color ?? '', fill = row.fill ?? false;
    if (color !== '' && !ARROW_COLOR_KEYS.includes(color)) return null;
    if (typeof fill !== 'boolean') return null;
    arrows.push({ from: from === null ? null : Math.round(from * 100) / 100, to: to === null ? null : Math.round(to * 100) / 100, text,
      ...(color ? { color } : {}), ...(fill ? { fill: true } : {}) });
  }
  return arrows;
}

/* 참고 사항 노란 상자(기동): [{ hour, text }]. hour를 적으면 그래프의 그 시간 작업 상자 아래에 붙는다.
   예전 계획에는 없어서 빈 목록(예전 '참고 사항' 글은 notes에 그대로). 형식이 틀리면 null. */
const MAX_NOTE_BOXES = 12;
const NOTE_BOX_CHARS = 800;
function normalizeNoteBoxes(value) {
  const input = value ?? [];
  if (!Array.isArray(input) || input.length > MAX_NOTE_BOXES) return null;
  const boxes = [];
  for (const box of input) {
    if (!isObject(box) || Object.keys(box).some(key => !['hour', 'text'].includes(key))) return null;
    const hour = box.hour ?? null;
    if (hour !== null && !finiteIn(hour, HOUR_MIN, HOUR_MAX)) return null;
    const text = box.text === undefined ? '' : cleanText(box.text, NOTE_BOX_CHARS);
    if (text === null) return null;
    boxes.push({ hour: hour === null ? null : Math.round(hour * 100) / 100, text });
  }
  return boxes;
}

/* 실제 값 항목(STARTUP_ACTUAL_V1, 12-23): 그래프에 겹칠 DataPARC TAG 목록 + 실제 시점 TAG.
   화면 GSStartupPlanModel.cleanActual과 같은 규칙. 이름·TAG가 다 빈 줄은 뺀다. 틀리면 null.
   marks.coal(12-23 V5, 연료 전환 = Coal Feeder 운전 TAG 4개까지)은 있을 때만 — 예전 저장본은 칸이 없음 */
const ACTUAL_TAG = /^[A-Z0-9][A-Z0-9_-]{1,63}$/;
const ACTUAL_LIMITS = { items: 12, itemTags: 4, markTags: 2, coalTags: 4, tags: 16, nameChars: 40, unitChars: 10 };
const ACTUAL_COLOR_KEYS = ['teal', 'pink', 'brown', 'olive', 'sky', 'red'];
function actualTagList(list, max) {
  if (!Array.isArray(list) || list.length > max) return null;
  const tags = [];
  for (const value of list) {
    if (typeof value !== 'string') return null;
    const tag = value.trim().toUpperCase();
    if (!tag) continue;
    if (!ACTUAL_TAG.test(tag)) return null;
    if (!tags.includes(tag)) tags.push(tag);
  }
  return tags;
}
export function normalizeActual(input) {
  if (!isObject(input) || Object.keys(input).some(key => !['items', 'marks'].includes(key))) return null;
  if (!Array.isArray(input.items) || input.items.length > ACTUAL_LIMITS.items) return null;
  const items = [];
  for (const row of input.items) {
    if (!isObject(row) || Object.keys(row).some(key => !['name', 'tags', 'unit', 'axis', 'series', 'color'].includes(key))) return null;
    const tags = actualTagList(row.tags ?? [], ACTUAL_LIMITS.itemTags);
    const name = row.name === undefined ? '' : cleanText(row.name, ACTUAL_LIMITS.nameChars);
    const unit = row.unit === undefined ? '' : cleanText(row.unit, ACTUAL_LIMITS.unitChars);
    if (!tags || name === null || unit === null) return null;
    if (row.axis !== undefined && row.axis !== 'left' && row.axis !== 'right') return null;
    if (row.series !== undefined && !SERIES.includes(row.series)) return null;
    if (row.color !== undefined && !ACTUAL_COLOR_KEYS.includes(row.color)) return null;
    if (!name && !tags.length) continue;
    const item = { name, tags, unit, axis: row.axis === 'left' ? 'left' : 'right' };
    if (row.series !== undefined) item.series = row.series;
    else if (row.color !== undefined) item.color = row.color;
    items.push(item);
  }
  const marksInput = input.marks ?? {};
  if (!isObject(marksInput) || Object.keys(marksInput).some(key => !['gas', 'mov', 'coal'].includes(key))) return null;
  const gas = actualTagList(marksInput.gas ?? [], ACTUAL_LIMITS.markTags), mov = actualTagList(marksInput.mov ?? [], ACTUAL_LIMITS.markTags);
  const coal = marksInput.coal === undefined ? undefined : actualTagList(marksInput.coal, ACTUAL_LIMITS.coalTags);
  if (!gas || !mov || coal === null) return null;
  const all = new Set([...items.flatMap(item => item.tags), ...gas, ...mov, ...(coal || [])]);
  if (all.size > ACTUAL_LIMITS.tags) return null;
  return { items, marks: coal === undefined ? { gas, mov } : { gas, mov, coal } };
}

/* 화면에서 보낸 계획을 저장 형식으로 정리한다. 형식이 틀리면 null. */
export function normalizePlan(input) {
  if (!isObject(input)) return null;
  const allowed = ['title', 'unit', 'documentDate', 'baseTime', 'hourFrom', 'hourTo', 'hours', 'heating', 'series', 'events', 'notes', 'noteBoxes', 'sand', 'overview', 'fuelSwitchHour', 'ignitionHour', 'tieInHour', 'arrows', 'clockEdits', 'rateMarks', 'actual', 'situation'];
  if (Object.keys(input).some(key => !allowed.includes(key))) return null;
  const title = cleanText(input.title, 100);
  if (!title) return null;
  if (!UNITS.includes(input.unit)) return null;
  const situation = situationValue('startup', input.situation); // 상황(SITUATION_PICKER_V1): 고른 계획만
  if (situation === null) return null;
  const documentDate = input.documentDate ?? '';
  if (documentDate !== '' && !validDate(documentDate)) return null;
  const baseTime = input.baseTime ?? '';
  if (baseTime !== '' && !validDateTime(baseTime)) return null;
  const { hourFrom, hourTo } = input;
  if (!integerIn(hourFrom, HOUR_MIN, 0) || !integerIn(hourTo, 1, HOUR_MAX)) return null;
  const hours = normalizeHours(input.hours, hourFrom, hourTo);
  if (hours === null || (!hours && hourTo - hourFrom + 1 > MAX_HOURS)) return null;

  const heatingInput = input.heating ?? {};
  if (!isObject(heatingInput) || Object.keys(heatingInput).some(key => !['from', 'pivot', 'below', 'above'].includes(key))) return null;
  // 승온율 기준(HEATING_ZONE_V2): below ℃/h 구간 = from ℃ ~ pivot ℃(from은 고를 수 있음 — 없거나 null이면 처음부터), 그 외 above ℃/h
  const zoneFrom = heatingInput.from ?? null;
  const heating = zoneFrom === null ? {} : { from: zoneFrom };
  for (const [key, min, max] of [['pivot', 0, 1500], ['below', 1, 500], ['above', 1, 500]]) {
    if (!finiteIn(heatingInput[key], min, max)) return null;
    heating[key] = heatingInput[key];
  }
  if (zoneFrom !== null && (!finiteIn(zoneFrom, 0, 1500) || zoneFrom >= heating.pivot)) return null;

  const seriesInput = input.series ?? {};
  if (!isObject(seriesInput) || Object.keys(seriesInput).some(key => !SERIES.includes(key))) return null;
  const series = {};
  for (const key of SERIES) {
    const values = hourMap(seriesInput[key], hourFrom, hourTo,
      value => value === null ? '' : finiteIn(value, -100000, 100000) ? value : null, hours);
    if (!values) return null;
    series[key] = values;
  }
  const events = hourMap(input.events, hourFrom, hourTo, value => {
    if (value === null) return '';
    const text = cleanText(value, 60);
    return text === null ? null : text;
  }, hours);
  if (!events) return null;
  const notes = input.notes === undefined ? '' : cleanText(input.notes, 4000);
  if (notes === null) return null;

  const sandInput = input.sand ?? {};
  if (!isObject(sandInput) || Object.keys(sandInput).some(key => !['anchorTime', 'openingStock', 'rows', 'reuse', 'memo', 'contacts'].includes(key))) return null;
  // 유동사 줄 시간이 맞춰진 0시 기준 시각(SAND_ANCHOR_V1, 없어도 됨)
  const anchorTime = sandInput.anchorTime ?? '';
  if (anchorTime !== '' && !validDateTime(anchorTime)) return null;
  const openingStock = sandInput.openingStock ?? null;
  if (openingStock !== null && !finiteIn(openingStock, -100000, 100000)) return null;
  const rowsInput = sandInput.rows ?? [];
  const reuseInput = sandInput.reuse ?? [];
  if (!Array.isArray(rowsInput) || rowsInput.length > MAX_SAND_ROWS || !Array.isArray(reuseInput) || reuseInput.length > MAX_REUSE_ROWS) return null;
  const number = value => value === null || value === undefined ? null : finiteIn(value, -100000, 100000) ? value : undefined;
  const rows = [];
  for (const row of rowsInput) {
    // 날짜(date)·시간(clock)을 따로 저장한다. 예전 형식의 일시(time)는 날짜·시간으로 나눠 받는다.
    if (!isObject(row) || Object.keys(row).some(key => !['date', 'clock', 'time', 'in', 'use', 'note', 'done', 'actual', 'actualAt'].includes(key))) return null;
    // done: 입고 완료 체크(예전 행에는 없어서 false)
    if (row.done !== undefined && typeof row.done !== 'boolean') return null;
    let date = row.date ?? '', clock = row.clock ?? '';
    const legacy = row.time ?? '';
    if (legacy !== '') {
      if (!validDateTime(legacy) || date !== '' || clock !== '') return null;
      date = legacy.slice(0, 10); clock = legacy.slice(11, 16);
    }
    if (date !== '' && !validDate(date)) return null;
    if (clock !== '' && !validClock(clock)) return null;
    const incoming = number(row.in), use = number(row.use);
    const note = row.note === undefined ? '' : cleanText(row.note, 60);
    if (incoming === undefined || use === undefined || note === null) return null;
    // actual: 실측 재고(실제 Bed Material 재고, 0 이상). 적은 줄만 저장 — 예전 줄 모양 그대로(SAND_ACTUAL_V1)
    const actual = row.actual ?? null;
    if (actual !== null && !finiteIn(actual, 0, 100000)) return null;
    // actualAt: 운영정보(OIS B/M Bin 무게)에서 가져온 실측이면 그 정시(벽시계 'YYYY-MM-DDTHH:MM', BED_MATERIAL_AUTO_V1). 실측이 있을 때만
    const actualAt = row.actualAt ?? null;
    if (actualAt !== null && (actual === null || !validDateTime(actualAt))) return null;
    rows.push({ date, clock, in: incoming, use, note, done: row.done === true, ...(actual !== null ? { actual, ...(actualAt !== null ? { actualAt } : {}) } : {}) });
  }
  const reuse = [];
  for (const row of reuseInput) {
    if (!isObject(row) || Object.keys(row).some(key => !['label', 'count', 'unitTon'].includes(key))) return null;
    const label = row.label === undefined ? '' : cleanText(row.label, 40);
    const count = number(row.count), unitTon = number(row.unitTon);
    if (label === null || count === undefined || unitTon === undefined) return null;
    reuse.push({ label, count, unitTon });
  }
  // 특이사항·문제사항·전달사항·기사님 연락처(drivers) 메모, 각 2000자. 예전 계획에는 없어서 빈 값으로 채운다.
  const memoInput = sandInput.memo ?? {};
  if (!isObject(memoInput) || Object.keys(memoInput).some(key => !MEMO_KEYS.includes(key))) return null;
  const memo = {};
  for (const key of MEMO_KEYS) {
    const text = memoInput[key] === undefined ? '' : cleanText(memoInput[key], 2000);
    if (text === null) return null;
    memo[key] = text;
  }
  const contactsInput = sandInput.contacts ?? [];
  if (!Array.isArray(contactsInput) || contactsInput.length > MAX_CONTACT_ROWS) return null;
  const contacts = [];
  for (const row of contactsInput) {
    if (!isObject(row) || Object.keys(row).some(key => !['name', 'company', 'phone', 'note'].includes(key))) return null;
    const contact = {};
    for (const [key, max] of [['name', 40], ['company', 40], ['phone', 30], ['note', 80]]) {
      const text = row[key] === undefined ? '' : cleanText(row[key], max);
      if (text === null) return null;
      contact[key] = text;
    }
    contacts.push(contact);
  }
  // 잠깐 쓰였던 연락처 표(contacts)는 기사님 연락처 메모로 옮겨 저장한다.
  if (!memo.drivers && contacts.length) {
    memo.drivers = contacts.map(row => [row.name, row.company, row.phone, row.note].filter(Boolean).join(' / ')).filter(Boolean).join('\n').slice(0, 2000);
  }
  // 출력물 양식: 개요(번호 붙는 줄), 연료 전환 hour(유동사 투입량 화살표 기준). 예전 계획은 빈 값.
  const overview = input.overview === undefined ? '' : cleanText(input.overview, 2000);
  if (overview === null) return null;
  const fuelSwitchHour = input.fuelSwitchHour ?? null;
  if (fuelSwitchHour !== null && !integerIn(fuelSwitchHour, HOUR_MIN, HOUR_MAX)) return null;
  // 주요 시점 hour: 보일러 점화·Tie-in(연료 전환과 같은 형식). 예전 계획은 null.
  const ignitionHour = input.ignitionHour ?? null, tieInHour = input.tieInHour ?? null;
  if ((ignitionHour !== null && !integerIn(ignitionHour, HOUR_MIN, HOUR_MAX)) || (tieInHour !== null && !integerIn(tieInHour, HOUR_MIN, HOUR_MAX))) return null;
  const arrows = normalizeArrows(input.arrows);
  if (!arrows) return null;
  const noteBoxes = normalizeNoteBoxes(input.noteBoxes);
  if (!noteBoxes) return null;
  const clockEdits = normalizeClockEdits(input.clockEdits, hourFrom, hourTo, hours);
  if (!clockEdits) return null;
  // 승온율 초과 빨간 표시: 끈 계획만 false로 저장(기본 켬)
  if (input.rateMarks !== undefined && typeof input.rateMarks !== 'boolean') return null;
  // 실제 값 항목(STARTUP_ACTUAL_V1): 고친 계획만 저장(없으면 호기 기본 항목)
  const actual = input.actual === undefined ? null : normalizeActual(input.actual);
  if (input.actual !== undefined && !actual) return null;
  return {
    title, unit: input.unit, documentDate, baseTime, hourFrom, hourTo, ...(hours ? { hours } : {}), heating, series, events, notes, noteBoxes,
    sand: { ...(anchorTime ? { anchorTime } : {}), openingStock, rows, reuse, memo }, overview, fuelSwitchHour, ignitionHour, tieInHour, arrows,
    ...(Object.keys(clockEdits).length ? { clockEdits } : {}), ...(input.rateMarks === false ? { rateMarks: false } : {}),
    ...(actual ? { actual } : {}), ...(situation ? { situation } : {})
  };
}

/* 정지 계획(SHUTDOWN_PLANS_V2): 기동과 같은 0시 기준 시각 + hour 칸, Bed Ash 배출 기록, Surge Bin 최종 잔량.
   잠깐 쓰였던 시점 목록(points, V1)으로 저장된 계획은 첫 날짜·시간을 0시로 삼아 hour 칸으로 옮긴다. */
const MAX_BED_ASH_ROWS = 240;
const SHUTDOWN_SERIES = ['output', 'temp', 'silo', 'load1', 'load2'];
function pointsToHours(points) {
  if (!Array.isArray(points)) return null;
  const timed = points.filter(point => isObject(point) && validDate(point.date) && validClock(point.clock));
  const base = timed[0] ? `${timed[0].date}T${timed[0].clock}` : '';
  const series = Object.fromEntries(SHUTDOWN_SERIES.map(key => [key, {}]));
  const events = {};
  let last = 0;
  for (const point of timed) {
    const hour = Math.round((Date.parse(`${point.date}T${point.clock}:00Z`) - Date.parse(`${base}:00Z`)) / 3600000);
    if (!Number.isFinite(hour) || hour < 0 || hour > HOUR_MAX) continue;
    last = Math.max(last, hour);
    for (const key of SHUTDOWN_SERIES) if (typeof point[key] === 'number' && Number.isFinite(point[key])) series[key][String(hour)] = point[key];
    if (typeof point.event === 'string' && point.event.trim()) events[String(hour)] = point.event;
  }
  return { baseTime: base, hourFrom: 0, hourTo: Math.min(Math.max(last, 1), MAX_HOURS - 1), series, events };
}
/* 긴급정비 표준 커브(EMERGENCY_CURVE_V1, 12-23 — 엑셀 '표준_긴급정비_커브'): 화면 cleanEmergency(startup-plan-model.js)와 같은 규칙.
   cooling = 냉각속도 표 [{ from(℃ 이상), rate(℃/h), note }], tasks = 주요 작업 온도 [{ temp, text }], loadCurve = [{ load(%), output(MW), temp(℃) }],
   corrections = 온도 보정 { hour: ℃ }(표에 있는 칸만), split = 기준 온도에서 끊어 계산.
   숫자가 빠진 줄은 빼고, 같은 기준(온도·Load)은 처음 것만, 정렬(냉각속도·작업은 높은 온도부터, Load Curve는 낮은 Load부터). 범위·모양이 틀리면 null */
const EMERGENCY_LIMITS = { cooling: 12, tasks: 20, loadCurve: 30, noteChars: 60, taskChars: 60, tempMax: 1500, rateMax: 500, loadMax: 150, outputMax: 1000 };
export function normalizeEmergency(input, hourFrom, hourTo, hours) {
  if (!isObject(input) || Object.keys(input).some(key => !['cooling', 'tasks', 'loadCurve', 'corrections', 'split'].includes(key))) return null;
  const L = EMERGENCY_LIMITS;
  const list = (rows, limit) => Array.isArray(rows) && rows.length <= limit ? rows : null;
  const cooling = list(input.cooling, L.cooling), tasks = list(input.tasks ?? [], L.tasks), curve = list(input.loadCurve, L.loadCurve);
  if (!cooling || !tasks || !curve || (input.split !== undefined && typeof input.split !== 'boolean')) return null;
  const blank = value => value === null || value === undefined;
  const keysOk = (row, keys) => isObject(row) && Object.keys(row).every(key => keys.includes(key));
  const out = { cooling: [], tasks: [], loadCurve: [], corrections: {}, split: input.split === true };
  for (const row of cooling) {
    if (!keysOk(row, ['from', 'rate', 'note'])) return null;
    if (blank(row.from) || blank(row.rate)) continue; // 막 추가한 빈 줄
    const note = row.note === undefined ? '' : cleanText(row.note, L.noteChars);
    if (!finiteIn(row.from, 0, L.tempMax) || !finiteIn(row.rate, 0, L.rateMax) || note === null) return null;
    out.cooling.push({ from: row.from, rate: row.rate, note });
  }
  for (const row of tasks) {
    if (!keysOk(row, ['temp', 'text'])) return null;
    const text = row.text === undefined ? '' : cleanText(row.text, L.taskChars);
    if (text === null) return null;
    if (blank(row.temp) || !text) continue;
    if (!finiteIn(row.temp, 0, L.tempMax)) return null;
    out.tasks.push({ temp: row.temp, text });
  }
  for (const row of curve) {
    if (!keysOk(row, ['load', 'output', 'temp'])) return null;
    if (blank(row.load) || blank(row.output) || blank(row.temp)) continue;
    if (!finiteIn(row.load, 0, L.loadMax) || !finiteIn(row.output, 0, L.outputMax) || !finiteIn(row.temp, 0, L.tempMax)) return null;
    out.loadCurve.push({ load: row.load, output: row.output, temp: row.temp });
  }
  const unique = (rows, key) => rows.filter((row, index) => rows.findIndex(other => other[key] === row[key]) === index);
  out.cooling = unique(out.cooling, 'from').sort((a, b) => b.from - a.from);
  out.tasks = out.tasks.map((row, index) => [row, index]).sort((a, b) => b[0].temp - a[0].temp || a[1] - b[1]).map(([row]) => row);
  out.loadCurve = unique(out.loadCurve, 'load').sort((a, b) => a.load - b.load);
  const corrections = hourMap(input.corrections, hourFrom, hourTo, value => value === null || value === '' ? '' : finiteIn(value, 0, L.tempMax) ? value : null, hours);
  if (!corrections) return null;
  out.corrections = Object.fromEntries(Object.entries(corrections).sort((a, b) => Number(a[0]) - Number(b[0])));
  return out;
}
export function normalizeShutdownPlan(source) {
  if (!isObject(source)) return null;
  let input = source;
  if (source.points !== undefined) {
    if (source.series !== undefined || source.events !== undefined) return null;
    const converted = pointsToHours(source.points);
    if (!converted) return null;
    const { points, ...rest } = source;
    input = { ...rest, ...converted };
  }
  const allowed = ['title', 'unit', 'documentDate', 'baseTime', 'hourFrom', 'hourTo', 'hours', 'series', 'events', 'notes', 'bedAsh', 'arrows', 'overview', 'clockEdits', 'emergency', 'situation'];
  if (Object.keys(input).some(key => !allowed.includes(key))) return null;
  const title = cleanText(input.title, 100);
  if (!title || !UNITS.includes(input.unit)) return null;
  const situation = situationValue('shutdown', input.situation); // 상황(SITUATION_PICKER_V1)
  if (situation === null) return null;
  const documentDate = input.documentDate ?? '';
  if (documentDate !== '' && !validDate(documentDate)) return null;
  const baseTime = input.baseTime ?? '';
  if (baseTime !== '' && !validDateTime(baseTime)) return null;
  const hourFrom = input.hourFrom ?? -16, hourTo = input.hourTo ?? 48;
  if (!integerIn(hourFrom, HOUR_MIN, 0) || !integerIn(hourTo, 1, HOUR_MAX)) return null;
  const hours = normalizeHours(input.hours, hourFrom, hourTo);
  if (hours === null || (!hours && hourTo - hourFrom + 1 > MAX_HOURS)) return null;
  const seriesInput = input.series ?? {};
  if (!isObject(seriesInput) || Object.keys(seriesInput).some(key => !SHUTDOWN_SERIES.includes(key))) return null;
  const series = {};
  for (const key of SHUTDOWN_SERIES) {
    const values = hourMap(seriesInput[key], hourFrom, hourTo, value => value === null ? '' : finiteIn(value, -100000, 100000) ? value : null, hours);
    if (!values) return null;
    series[key] = values;
  }
  const events = hourMap(input.events, hourFrom, hourTo, value => {
    if (value === null) return '';
    const text = cleanText(value, 60);
    return text === null ? null : text;
  }, hours);
  if (!events) return null;
  const notes = input.notes === undefined ? '' : cleanText(input.notes, 4000);
  if (notes === null) return null;

  const number = value => value === null || value === undefined ? null : finiteIn(value, -100000, 100000) ? value : undefined;
  const dateOk = value => value === '' || validDate(value);
  const clockOk = value => value === '' || validClock(value);
  const bedAshInput = input.bedAsh ?? {};
  if (!isObject(bedAshInput) || Object.keys(bedAshInput).some(key => !['rows', 'surgeBin'].includes(key))) return null;
  const rowsInput = bedAshInput.rows ?? [];
  if (!Array.isArray(rowsInput) || rowsInput.length > MAX_BED_ASH_ROWS) return null;
  const rows = [];
  for (const row of rowsInput) {
    if (!isObject(row) || Object.keys(row).some(key => !['date', 'clock', 'materialBin', 'ashSilo', 'discharged', 'note'].includes(key))) return null;
    const date = row.date ?? '', clock = row.clock ?? '';
    if (!dateOk(date) || !clockOk(clock)) return null;
    const materialBin = number(row.materialBin), ashSilo = number(row.ashSilo), discharged = number(row.discharged);
    const note = row.note === undefined ? '' : cleanText(row.note, 60);
    if (materialBin === undefined || ashSilo === undefined || discharged === undefined || note === null) return null;
    rows.push({ date, clock, materialBin, ashSilo, discharged, note });
  }
  const surgeInput = bedAshInput.surgeBin ?? {};
  // Surge Bin 최종 잔량(ton)은 수기 입력. Bed Material Bin·Bed Ash Silo 잔량과 Total은 화면이 배출 기록 표에서 계산한다.
  if (!isObject(surgeInput) || Object.keys(surgeInput).some(key => !['remaining', 'date', 'clock', 'note'].includes(key))) return null;
  const remaining = number(surgeInput.remaining);
  const surgeDate = surgeInput.date ?? '', surgeClock = surgeInput.clock ?? '';
  const surgeNote = surgeInput.note === undefined ? '' : cleanText(surgeInput.note, 200);
  if (remaining === undefined || !dateOk(surgeDate) || !clockOk(surgeClock) || surgeNote === null) return null;
  const arrows = normalizeArrows(input.arrows);
  if (!arrows) return null;
  // 개요(정지): 예전 계획은 빈 값.
  const overview = input.overview === undefined ? '' : cleanText(input.overview, 2000);
  if (overview === null) return null;
  const clockEdits = normalizeClockEdits(input.clockEdits, hourFrom, hourTo, hours);
  if (!clockEdits) return null;
  // 긴급정비 자동 계산(EMERGENCY_CURVE_V1): 있을 때만. 발전량·Cyclone Out Temp는 화면이 계산한 값을 series에 그대로 받는다
  const emergency = input.emergency === undefined ? undefined : normalizeEmergency(input.emergency, hourFrom, hourTo, hours);
  if (emergency === null) return null;
  return {
    title, unit: input.unit, documentDate, baseTime, hourFrom, hourTo, ...(hours ? { hours } : {}), series, events, notes, overview,
    bedAsh: { rows, surgeBin: { remaining, date: surgeDate, clock: surgeClock, note: surgeNote } }, arrows,
    ...(Object.keys(clockEdits).length ? { clockEdits } : {}),
    ...(emergency ? { emergency } : {}), ...(situation ? { situation } : {})
  };
}
const normalizeFor = (kind, plan) => kind === 'shutdown' ? normalizeShutdownPlan(plan) : normalizePlan(plan);

async function ensureTable(db) {
  if (readyDatabases.has(db)) return;
  await db.prepare(`CREATE TABLE IF NOT EXISTS ${TABLE} (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    unit TEXT NOT NULL,
    document_date TEXT NOT NULL DEFAULT '',
    plan_json TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1,
    create_request_id TEXT NOT NULL UNIQUE,
    last_request_id TEXT NOT NULL,
    created_by_id TEXT NOT NULL,
    created_by_name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_by_id TEXT NOT NULL,
    updated_by_name TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT,
    deleted_by_id TEXT
  )`).run();
  await db.prepare(`CREATE INDEX IF NOT EXISTS idx_${TABLE}_kind_updated ON ${TABLE}(kind, deleted_at, updated_at DESC)`).run();
  await db.prepare(`CREATE TABLE IF NOT EXISTS ${HISTORY_TABLE} (
    plan_id INTEGER NOT NULL,
    revision INTEGER NOT NULL,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    plan_json TEXT NOT NULL,
    saved_by_id TEXT NOT NULL,
    saved_by_name TEXT NOT NULL,
    saved_at TEXT NOT NULL,
    PRIMARY KEY (plan_id, revision)
  )`).run();
  // 팀 표준(SITUATION_PICKER_V1): 등록할 때의 계획 내용을 그대로 둔다(원래 계획을 고치거나 지워도 표준은 그대로)
  await db.prepare(`CREATE TABLE IF NOT EXISTS ${TEMPLATE_TABLE} (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,
    situation TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    unit TEXT NOT NULL,
    source_plan_id INTEGER,
    source_revision INTEGER,
    source_title TEXT NOT NULL DEFAULT '',
    plan_json TEXT NOT NULL,
    create_request_id TEXT NOT NULL UNIQUE,
    created_by_id TEXT NOT NULL,
    created_by_name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    deleted_at TEXT,
    deleted_by_id TEXT
  )`).run();
  await db.prepare(`CREATE INDEX IF NOT EXISTS idx_${TEMPLATE_TABLE}_kind ON ${TEMPLATE_TABLE}(kind, deleted_at, created_at DESC)`).run();
  readyDatabases.add(db);
}

/* 지금 저장된 내용을 이력에 남긴다(같은 revision은 한 번만). 계획마다 최근 HISTORY_KEEP번만 둔다.
   이력은 덤이므로 실패해도 저장 응답은 바꾸지 않는다. */
async function recordRevision(db, id) {
  try {
    await db.prepare(`INSERT OR IGNORE INTO ${HISTORY_TABLE}(plan_id, revision, kind, title, plan_json, saved_by_id, saved_by_name, saved_at)
      SELECT id, revision, kind, title, plan_json, updated_by_id, updated_by_name, updated_at FROM ${TABLE} WHERE id = ? AND deleted_at IS NULL`).bind(id).run();
    await db.prepare(`DELETE FROM ${HISTORY_TABLE} WHERE plan_id = ? AND revision NOT IN
      (SELECT revision FROM ${HISTORY_TABLE} WHERE plan_id = ? ORDER BY revision DESC LIMIT ${HISTORY_KEEP})`).bind(id, id).run();
  } catch (error) {
    console.error('startup plan history failed:', error instanceof Error ? error.message : 'unknown error');
  }
}
const historyItem = row => ({ revision: Number(row.revision), title: row.title, savedByName: row.saved_by_name, savedAt: row.saved_at });

function summary(row) {
  return {
    id: Number(row.id), kind: row.kind, title: row.title, unit: row.unit, documentDate: row.document_date || '',
    revision: Number(row.revision), createdById: row.created_by_id, createdByName: row.created_by_name, createdAt: row.created_at,
    updatedByName: row.updated_by_name, updatedAt: row.updated_at,
    ...(SITUATION_KEYS[row.kind]?.includes(row.situation) ? { situation: row.situation } : {}) // 목록에서 상황 이름을 보여 줌(SITUATION_PICKER_V1)
  };
}
function detail(row) {
  let plan = null;
  try { plan = normalizeFor(row.kind, JSON.parse(row.plan_json)); } catch { plan = null; }
  return plan ? { ...summary(row), plan } : null;
}
async function userName(db, employeeNo) {
  const row = await db.prepare('SELECT name FROM users WHERE employee_no = ? LIMIT 1').bind(employeeNo).first();
  return String(row?.name || '').trim() || employeeNo;
}
const parseId = value => /^\d{1,12}$/.test(String(value || '')) ? Number(value) : null;
const validRequestId = value => typeof value === 'string' && /^[A-Za-z0-9-]{16,64}$/.test(value);

function writeGuard(request) {
  const origin = request.headers.get('Origin');
  if (origin && origin !== new URL(request.url).origin) return fail('같은 업무일지 화면에서 저장해 주세요.', 403);
  if (request.headers.get('X-ShiftLog-Client') !== 'desktop' || /Android|iPhone|iPad|iPod|Mobile/i.test(request.headers.get('User-Agent') || '')) {
    return fail('기동/정지 계획은 PC 화면에서 저장할 수 있습니다.', 403);
  }
  return null;
}
async function readBody(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type') || '')) return { error: fail('JSON 형식으로 보내 주세요.', 415) };
  if (Number(request.headers.get('Content-Length') || 0) > MAX_BODY_BYTES) return { error: fail('저장 내용이 너무 큽니다.', 413) };
  const raw = await request.text();
  if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) return { error: fail('저장 내용이 너무 큽니다.', 413) };
  try { return { body: JSON.parse(raw) }; } catch { return { error: fail('저장 요청 형식이 올바르지 않습니다.', 400) }; }
}
function planJson(plan) {
  const text = JSON.stringify(plan);
  return new TextEncoder().encode(text).length > MAX_PLAN_BYTES ? null : text;
}
const findLive = (db, id) => db.prepare(`SELECT * FROM ${TABLE} WHERE id = ? AND deleted_at IS NULL LIMIT 1`).bind(id).first();

async function handleGet(context) {
  const db = context.env.DB;
  await ensureTable(db);
  const params = new URL(context.request.url).searchParams;
  if (params.has('id')) {
    const id = parseId(params.get('id'));
    if (!id) return fail('계획 번호를 확인해 주세요.', 400);
    const row = await findLive(db, id);
    if (!row) return fail('계획을 찾을 수 없습니다. 삭제되었을 수 있습니다.', 404);
    if (params.has('history')) {
      // 새것부터. 이 기능 전에 저장하고 아직 고치지 않은 계획은 지금 저장본만 보인다.
      const result = await db.prepare(`SELECT revision, title, saved_by_name, saved_at FROM ${HISTORY_TABLE} WHERE plan_id = ? ORDER BY revision DESC LIMIT ${HISTORY_KEEP}`).bind(id).all();
      const items = (result?.results || []).map(historyItem);
      if (!items.some(item => item.revision === Number(row.revision))) {
        items.unshift({ revision: Number(row.revision), title: row.title, savedByName: row.updated_by_name, savedAt: row.updated_at });
      }
      return json({ ok: true, id, revision: Number(row.revision), items });
    }
    if (params.has('revision')) {
      const revision = Number(params.get('revision'));
      if (!integerIn(revision, 1, 1e9)) return fail('저장본 번호를 확인해 주세요.', 400);
      const saved = revision === Number(row.revision)
        ? { revision: row.revision, kind: row.kind, title: row.title, plan_json: row.plan_json, saved_by_name: row.updated_by_name, saved_at: row.updated_at }
        : await db.prepare(`SELECT * FROM ${HISTORY_TABLE} WHERE plan_id = ? AND revision = ? LIMIT 1`).bind(id, revision).first();
      if (!saved) return fail('그 저장본을 찾을 수 없습니다. 오래된 이력은 최근 30번만 남습니다.', 404);
      let plan = null;
      try { plan = normalizeFor(row.kind, JSON.parse(saved.plan_json)); } catch { plan = null; }
      if (!plan) return fail('저장본 형식을 읽지 못했습니다.', 500);
      return json({ ok: true, item: { id, kind: row.kind, ...historyItem(saved), plan } });
    }
    const item = detail(row);
    if (!item) return fail('저장된 계획 형식을 읽지 못했습니다.', 500);
    return json({ ok: true, item });
  }
  if (params.has('template')) return getTemplate(db, params.get('template'));
  if (params.has('templates')) return listTemplates(db, params.get('templates'));
  const kind = params.get('kind') || 'startup';
  if (!KINDS.includes(kind)) return fail('계획 종류를 확인해 주세요.', 400);
  const result = await db.prepare(`SELECT id, kind, title, unit, document_date, revision, created_by_id, created_by_name, created_at, updated_by_name, updated_at,
      json_extract(plan_json, '$.situation') AS situation
    FROM ${TABLE} WHERE kind = ? AND deleted_at IS NULL ORDER BY updated_at DESC, id DESC LIMIT 300`).bind(kind).all();
  return json({ ok: true, kind, items: (result?.results || []).map(summary) });
}

async function handlePost(context, user) {
  const guard = writeGuard(context.request);
  if (guard) return guard;
  const { body, error } = await readBody(context.request);
  if (error) return error;
  if (!isObject(body) || Object.keys(body).some(key => !['kind', 'plan', 'requestId'].includes(key)) ||
      !KINDS.includes(body.kind) || !validRequestId(body.requestId)) return fail('계획 종류와 저장 정보를 확인해 주세요.', 400);
  const plan = normalizeFor(body.kind, body.plan);
  if (!plan) return fail('제목·호기와 입력값 형식을 확인해 주세요.', 400);
  const text = planJson(plan);
  if (!text) return fail('저장 내용이 너무 큽니다.', 413);
  const db = context.env.DB;
  await ensureTable(db);
  const repeated = await db.prepare(`SELECT * FROM ${TABLE} WHERE create_request_id = ? LIMIT 1`).bind(body.requestId).first();
  if (repeated) {
    if (repeated.created_by_id !== user.employeeNo || repeated.plan_json !== text || repeated.kind !== body.kind) {
      return fail('이미 다른 내용으로 처리된 저장 요청입니다.', 409, { code: 'REQUEST_CONFLICT' });
    }
    return json({ ok: true, item: detail(repeated), replayed: true });
  }
  const name = await userName(db, user.employeeNo);
  const at = new Date().toISOString();
  await db.prepare(`INSERT INTO ${TABLE}(kind, title, unit, document_date, plan_json, revision, create_request_id, last_request_id,
      created_by_id, created_by_name, created_at, updated_by_id, updated_by_name, updated_at)
    VALUES(?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(body.kind, plan.title, plan.unit, plan.documentDate, text, body.requestId, body.requestId,
      user.employeeNo, name, at, user.employeeNo, name, at).run();
  const saved = await db.prepare(`SELECT * FROM ${TABLE} WHERE create_request_id = ? LIMIT 1`).bind(body.requestId).first();
  if (!saved) return fail('저장 완료를 확인하지 못했습니다.', 500);
  await recordRevision(db, Number(saved.id));
  return json({ ok: true, item: detail(saved), replayed: false }, 201);
}

async function handlePut(context, user) {
  const guard = writeGuard(context.request);
  if (guard) return guard;
  const id = parseId(new URL(context.request.url).searchParams.get('id'));
  if (!id) return fail('계획 번호를 확인해 주세요.', 400);
  const { body, error } = await readBody(context.request);
  if (error) return error;
  if (!isObject(body) || Object.keys(body).some(key => !['plan', 'expectedRevision', 'requestId'].includes(key)) ||
      !integerIn(body.expectedRevision, 1, 1e9) || !validRequestId(body.requestId)) return fail('저장 정보를 확인해 주세요.', 400);
  const db = context.env.DB;
  await ensureTable(db);
  const current = await findLive(db, id);
  if (!current) return fail('계획을 찾을 수 없습니다. 삭제되었을 수 있습니다.', 404);
  // 기동·정지 계획은 형식이 달라서, 저장된 계획의 종류에 맞춰 검사한다.
  const plan = normalizeFor(current.kind, body.plan);
  if (!plan) return fail('제목·호기와 입력값 형식을 확인해 주세요.', 400);
  const text = planJson(plan);
  if (!text) return fail('저장 내용이 너무 큽니다.', 413);
  if (current.last_request_id === body.requestId) {
    if (current.plan_json !== text || current.updated_by_id !== user.employeeNo) {
      return fail('이미 다른 내용으로 처리된 저장 요청입니다.', 409, { code: 'REQUEST_CONFLICT' });
    }
    return json({ ok: true, item: detail(current), replayed: true });
  }
  if (Number(current.revision) !== body.expectedRevision) {
    return fail(`${current.updated_by_name}님이 먼저 저장한 내용이 있습니다. 최신 내용을 불러온 뒤 다시 입력해 주세요.`, 409,
      { code: 'REVISION_CONFLICT', current: summary(current) });
  }
  const name = await userName(db, user.employeeNo);
  const at = new Date().toISOString();
  await recordRevision(db, id); // 고치기 전 내용(이 기능 전에 저장한 계획도 되돌릴 수 있게)
  const result = await db.prepare(`UPDATE ${TABLE} SET title = ?, unit = ?, document_date = ?, plan_json = ?, revision = revision + 1,
      last_request_id = ?, updated_by_id = ?, updated_by_name = ?, updated_at = ?
    WHERE id = ? AND revision = ? AND deleted_at IS NULL`)
    .bind(plan.title, plan.unit, plan.documentDate, text, body.requestId, user.employeeNo, name, at, id, body.expectedRevision).run();
  if (Number(result?.meta?.changes) !== 1) {
    const latest = await findLive(db, id);
    return fail('다른 저장과 겹쳤습니다. 최신 내용을 불러온 뒤 다시 입력해 주세요.', 409,
      { code: 'REVISION_CONFLICT', current: latest ? summary(latest) : null });
  }
  const saved = await findLive(db, id);
  if (!saved || Number(saved.revision) !== body.expectedRevision + 1) return fail('저장 완료를 확인하지 못했습니다.', 500);
  await recordRevision(db, id);
  return json({ ok: true, item: detail(saved), replayed: false });
}

async function handleDelete(context, user) {
  const guard = writeGuard(context.request);
  if (guard) return guard;
  const params = new URL(context.request.url).searchParams;
  const id = parseId(params.get('id'));
  const revision = Number(params.get('revision'));
  if (!id || !integerIn(revision, 1, 1e9)) return fail('삭제할 계획을 확인해 주세요.', 400);
  const db = context.env.DB;
  await ensureTable(db);
  const current = await findLive(db, id);
  if (!current) return json({ ok: true, id, deleted: false });
  if (current.created_by_id !== user.employeeNo && !user.isSuperAdmin) {
    return fail(`작성자(${current.created_by_name})나 최고관리자만 삭제할 수 있습니다.`, 403);
  }
  if (Number(current.revision) !== revision) {
    return fail('삭제 전에 다른 저장이 있었습니다. 최신 내용을 확인한 뒤 다시 삭제해 주세요.', 409,
      { code: 'REVISION_CONFLICT', current: summary(current) });
  }
  const at = new Date().toISOString();
  const result = await db.prepare(`UPDATE ${TABLE} SET deleted_at = ?, deleted_by_id = ? WHERE id = ? AND revision = ? AND deleted_at IS NULL`)
    .bind(at, user.employeeNo, id, revision).run();
  if (Number(result?.meta?.changes) !== 1) return fail('삭제 전에 다른 저장이 있었습니다. 다시 확인해 주세요.', 409, { code: 'REVISION_CONFLICT' });
  return json({ ok: true, id, deleted: true });
}

/* ---------------- 팀 표준(SITUATION_PICKER_V1) ---------------- */
function templateSummary(row) {
  return {
    id: Number(row.id), kind: row.kind, situation: row.situation, name: row.name, description: row.description || '', unit: row.unit,
    sourcePlanId: row.source_plan_id === null || row.source_plan_id === undefined ? null : Number(row.source_plan_id),
    sourceRevision: row.source_revision === null || row.source_revision === undefined ? null : Number(row.source_revision),
    sourceTitle: row.source_title || '', createdById: row.created_by_id, createdByName: row.created_by_name, createdAt: row.created_at
  };
}
async function listTemplates(db, kind) {
  if (!KINDS.includes(kind)) return fail('계획 종류를 확인해 주세요.', 400);
  const result = await db.prepare(`SELECT id, kind, situation, name, description, unit, source_plan_id, source_revision, source_title, created_by_id, created_by_name, created_at
    FROM ${TEMPLATE_TABLE} WHERE kind = ? AND deleted_at IS NULL ORDER BY created_at DESC, id DESC LIMIT ${TEMPLATE_LIMITS.perKind}`).bind(kind).all();
  return json({ ok: true, kind, items: (result?.results || []).map(templateSummary) });
}
async function getTemplate(db, value) {
  const id = parseId(value);
  if (!id) return fail('표준 번호를 확인해 주세요.', 400);
  const row = await db.prepare(`SELECT * FROM ${TEMPLATE_TABLE} WHERE id = ? AND deleted_at IS NULL LIMIT 1`).bind(id).first();
  if (!row) return fail('팀 표준을 찾을 수 없습니다. 삭제되었을 수 있습니다.', 404);
  let plan = null;
  try { plan = normalizeFor(row.kind, JSON.parse(row.plan_json)); } catch { plan = null; }
  if (!plan) return fail('팀 표준 형식을 읽지 못했습니다.', 500);
  return json({ ok: true, item: { ...templateSummary(row), plan } });
}
/* 저장된 계획을 팀 표준으로: 화면에 열린 저장본(sourceRevision)과 서버 최신 저장본이 같을 때만(그 사이 다른 사람이 저장했으면 409).
   같은 저장본·같은 상황은 한 번만. 기동·정지마다 TEMPLATE_LIMITS.perKind개까지 */
async function handleTemplatePost(context, user) {
  const guard = writeGuard(context.request);
  if (guard) return guard;
  const { body, error } = await readBody(context.request);
  if (error) return error;
  if (!isObject(body) || Object.keys(body).some(key => !['sourceId', 'sourceRevision', 'situation', 'name', 'description', 'requestId'].includes(key)) ||
      !integerIn(body.sourceId, 1, 1e12) || !integerIn(body.sourceRevision, 1, 1e9) || !validRequestId(body.requestId)) return fail('등록할 계획과 저장 정보를 확인해 주세요.', 400);
  const name = cleanText(body.name, TEMPLATE_LIMITS.nameChars);
  const description = body.description === undefined ? '' : cleanText(body.description, TEMPLATE_LIMITS.descriptionChars);
  if (!name) return fail(`표준 이름을 적어 주세요(${TEMPLATE_LIMITS.nameChars}자 이내).`, 400);
  if (description === null || typeof body.situation !== 'string') return fail('상황과 설명을 확인해 주세요.', 400);
  const db = context.env.DB;
  await ensureTable(db);
  const repeated = await db.prepare(`SELECT * FROM ${TEMPLATE_TABLE} WHERE create_request_id = ? LIMIT 1`).bind(body.requestId).first();
  if (repeated) {
    if (repeated.created_by_id !== user.employeeNo || Number(repeated.source_plan_id) !== body.sourceId || Number(repeated.source_revision) !== body.sourceRevision ||
        repeated.situation !== body.situation || repeated.name !== name || (repeated.description || '') !== description) {
      return fail('이미 다른 내용으로 처리된 등록 요청입니다.', 409, { code: 'REQUEST_CONFLICT' });
    }
    return json({ ok: true, item: templateSummary(repeated), replayed: true });
  }
  const source = await findLive(db, body.sourceId);
  if (!source) return fail('계획을 찾을 수 없습니다. 삭제되었을 수 있습니다.', 404);
  if (!SITUATION_KEYS[source.kind]?.includes(body.situation)) return fail('상황을 골라 주세요.', 400);
  if (Number(source.revision) !== body.sourceRevision) {
    return fail(`${source.updated_by_name}님이 그 사이 다시 저장했습니다. 최신 내용을 불러온 뒤 등록해 주세요.`, 409, { code: 'REVISION_CONFLICT', current: summary(source) });
  }
  let plan = null;
  try { plan = normalizeFor(source.kind, JSON.parse(source.plan_json)); } catch { plan = null; }
  if (!plan) return fail('저장된 계획 형식을 읽지 못했습니다.', 500);
  const text = planJson({ ...plan, situation: body.situation });
  if (!text) return fail('저장 내용이 너무 큽니다.', 413);
  const same = await db.prepare(`SELECT name FROM ${TEMPLATE_TABLE} WHERE source_plan_id = ? AND source_revision = ? AND situation = ? AND deleted_at IS NULL LIMIT 1`)
    .bind(body.sourceId, body.sourceRevision, body.situation).first();
  if (same) return fail(`이 저장본은 이미 '${same.name}'(으)로 등록되어 있습니다.`, 409, { code: 'TEMPLATE_EXISTS' });
  const count = await db.prepare(`SELECT COUNT(*) AS n FROM ${TEMPLATE_TABLE} WHERE kind = ? AND deleted_at IS NULL`).bind(source.kind).first();
  if (Number(count?.n || 0) >= TEMPLATE_LIMITS.perKind) {
    return fail(`팀 표준은 기동·정지마다 ${TEMPLATE_LIMITS.perKind}개까지입니다. 안 쓰는 표준을 지운 뒤 등록해 주세요.`, 400);
  }
  const by = await userName(db, user.employeeNo);
  const at = new Date().toISOString();
  await db.prepare(`INSERT INTO ${TEMPLATE_TABLE}(kind, situation, name, description, unit, source_plan_id, source_revision, source_title, plan_json,
      create_request_id, created_by_id, created_by_name, created_at)
    VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(source.kind, body.situation, name, description, plan.unit, body.sourceId, body.sourceRevision, source.title, text,
      body.requestId, user.employeeNo, by, at).run();
  const saved = await db.prepare(`SELECT * FROM ${TEMPLATE_TABLE} WHERE create_request_id = ? LIMIT 1`).bind(body.requestId).first();
  if (!saved) return fail('등록 완료를 확인하지 못했습니다.', 500);
  return json({ ok: true, item: templateSummary(saved), replayed: false }, 201);
}
async function handleTemplateDelete(context, user) {
  const guard = writeGuard(context.request);
  if (guard) return guard;
  const id = parseId(new URL(context.request.url).searchParams.get('template'));
  if (!id) return fail('지울 표준을 확인해 주세요.', 400);
  const db = context.env.DB;
  await ensureTable(db);
  const row = await db.prepare(`SELECT * FROM ${TEMPLATE_TABLE} WHERE id = ? AND deleted_at IS NULL LIMIT 1`).bind(id).first();
  if (!row) return json({ ok: true, id, deleted: false });
  if (row.created_by_id !== user.employeeNo && !user.isSuperAdmin) {
    return fail(`등록한 사람(${row.created_by_name})이나 최고관리자만 지울 수 있습니다.`, 403);
  }
  const result = await db.prepare(`UPDATE ${TEMPLATE_TABLE} SET deleted_at = ?, deleted_by_id = ? WHERE id = ? AND deleted_at IS NULL`)
    .bind(new Date().toISOString(), user.employeeNo, id).run();
  return json({ ok: true, id, deleted: Number(result?.meta?.changes) === 1 });
}

async function route(context) {
  const auth = await authenticateEmployeeRequest(context);
  if (auth.error) return auth.error;
  const method = context.request.method;
  const params = new URL(context.request.url).searchParams;
  if (method === 'GET') return handleGet(context);
  if (method === 'POST') return params.get('action') === 'template' ? handleTemplatePost(context, auth.user) : handlePost(context, auth.user);
  if (method === 'PUT') return handlePut(context, auth.user);
  if (method === 'DELETE') return params.has('template') ? handleTemplateDelete(context, auth.user) : handleDelete(context, auth.user);
  return fail('지원하지 않는 요청 방식입니다.', 405);
}

export async function onRequest(context) {
  if (!context.env?.DB) return fail('D1 바인딩 DB가 등록되지 않았습니다.', 503);
  try {
    return await route(context);
  } catch (error) {
    console.error('startup plans failed:', error instanceof Error ? error.message : 'unknown error');
    return fail('기동/정지 계획을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.', 500);
  }
}
