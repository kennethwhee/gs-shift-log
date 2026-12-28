/* OIS_NIGHT_COLLECT_V1 (2026-12-25) — 새벽 자동 수집
 *
 * 회사 PC가 몇 초마다 보내는 "할 일 있나요?"(next_lanes)를 시계로 쓴다. 따로 켜 둘 프로그램이 없다.
 * 1분에 한 번, 어제 자료 가운데 아직 없는 것만 조회 요청을 만들어 둔다. 그 뒤는 사람이 버튼을 누른 것과
 * 똑같이 회사 PC가 조회하고 서버가 저장한다. 지난 밤 기록은 ois_data_requests에 그대로 남는다.
 *
 * 지키는 것
 *  - 이미 받은 자료는 다시 조회하지 않는다. 사람이 고쳐 저장한 값도 그대로 둔다.
 *  - 사람이 조회하는 중이면 끝날 때까지 기다린다.
 *  - 한 번에 한 묶음만 만들고, 끝난 뒤에 다음 묶음을 만든다.
 *  - 실패하면 간격을 벌려 세 번까지만 더 해 본다. OIS가 통째로 안 되면 한 시간에 한 번만 두드린다.
 *  - 회사 PC가 꺼져 있던 밤은, 켜진 뒤 최근 3일 안에서 빠진 것을 이어서 받는다.
 *
 * 전력단가와 신북 날씨는 회사 PC가 아니라 서버가 전력거래소(EPSIS)와 기상청에서 바로 받는다.
 * 둘 다 그 날짜의 다음 날(회의일) 값이다.
 */

import { fetchEpsisSmpPrice } from '../api/smp-price.js';
import { collectWeatherForecast, getStoredWeatherForecastHistory } from '../api/weather-forecast.js';

export const NIGHT_USER_ID = 'auto-night';
export const NIGHT_USER_NAME = '자동 수집';

const MINUTE = 60000;
const DAY = 24 * 60 * MINUTE;
const KST = 9 * 60 * MINUTE;
const LOOKBACK_DAYS = 3;
const REST = 10 * MINUTE;            // 할 일이 없을 때 다시 볼 때까지
const PEOPLE_WINDOW = 30 * MINUTE;   // 이 안에 누른 사람 요청이 남아 있으면 양보한다
const PENDING_LIFE = 60 * MINUTE;    // 사람이 만든 요청과 같은 유효 시간
const START_MINUTE = 20;             // 00:20. 전일 24시 값은 00:15쯤 다 들어온다
const SETTLED_MINUTE = 15;           // 00:15 전에 받은 것은 24시 값이 빠졌을 수 있다
const WATER_MINUTE = 45;             // 00:45. 전일 원수 유입·순수 사용은 00:20~00:40에 올라온다. 날마다 다르고, 그 전에는 0이다
const SALES_MINUTE = 4 * 60 + 20;    // 04:20. 증기 판매량은 새벽 4시쯤 올라온다

const OUTAGE_COUNT = 3;              // 성공 없이 이만큼 이어서 실패하면 OIS가 안 되는 것으로 본다
const OUTAGE_REST = 60 * MINUTE;
const PC_OFF = /연동 프로그램의 응답 시간이 초과/;   // 회사 PC가 꺼진 것이지 OIS가 안 된 것이 아니다

const SMP = 'smp_price';
const WEATHER = 'weather_forecast';
const isOwn = type => type === SMP || type === WEATHER;   // 서버가 직접 받는 것
const OWN_WAIT = 20000;              // 회사 PC에 답한 뒤 서버가 더 일할 수 있는 시간(30초) 안에 끝낸다

const GAPS = [5, 60, 180];           // 실패한 뒤 다시 할 때까지(분)
/* group: 같은 번호끼리 한 번에 만든다(오전회의 다섯 가지는 회사 PC가 함께 조회한다). 0은 서버가 직접 받는다.
 * Bed Ash는 혼소율·Blower와 같은 숨김 Excel을 쓰므로 맨 뒤에 혼자 둔다.
 * until: 다음 날 이 시각이 지나면 받을 수 없다(기상청은 지난 시각의 예보를 보여 주지 않는다). */
export const NIGHT_ITEMS = Object.freeze([
  { key: 'water', type: 'water_environment', label: '수처리', from: WATER_MINUTE, group: 1, gaps: [15, 60, 180] },
  { key: 'limestone', type: 'limestone_stock', label: '석회석', from: START_MINUTE, group: 1, gaps: GAPS },
  { key: 'gear', type: 'turbine_gear_pinion', label: 'Gear / Pinion', from: START_MINUTE, group: 1, gaps: GAPS },
  { key: 'silo', type: 'silo_level', label: 'Silo Level', from: START_MINUTE, group: 1, gaps: GAPS },
  { key: 'smp', type: SMP, label: '전력단가', from: START_MINUTE, group: 0, gaps: GAPS },
  { key: 'weather', type: WEATHER, label: '신북 날씨', from: START_MINUTE, until: 12 * 60, group: 0, gaps: GAPS },
  { key: 'steamProduction', type: 'steam_status', label: '증기 생산', from: START_MINUTE, group: 1, gaps: GAPS },
  { key: 'steamSales', type: 'steam_status', label: '증기 판매', from: SALES_MINUTE, group: 1, gaps: [30, 60, 120] },
  { key: 'auxiliary', type: 'auxiliary_materials', label: '부재료', from: START_MINUTE, group: 2, gaps: GAPS },
  { key: 'bedAsh', type: 'bed_ash_level', label: 'Bed Ash', from: START_MINUTE, group: 3, gaps: GAPS }
].map(Object.freeze));

/* 요청 번호에 넣는 자료 번호. 한 번 정한 것은 바꾸지 않는다. */
const TYPE_NO = Object.freeze({ water_environment: 1, limestone_stock: 2, turbine_gear_pinion: 3, silo_level: 4, steam_status: 5, auxiliary_materials: 6, bed_ash_level: 7, [SMP]: 8, [WEATHER]: 9 });
const TYPES = Object.keys(TYPE_NO);
/* 요청 번호는 날짜·자료·몇 번째인지로 정한다. 같은 순간에 두 번 만들어도 한 번만 들어간다.
 * 회사 PC의 Silo 전달 프로그램이 UUID 모양이 아닌 번호를 거절하므로, 사람이 누른 요청과 같은 모양으로 만든다. */
export const nightId = (date, type, count) =>
  `${date.replaceAll('-', '')}-${String(TYPE_NO[type]).padStart(4, '0')}-4000-8000-${String(count).padStart(12, '0')}`;
/* 일곱 가지를 모두 조회할 줄 아는 회사 PC가 확인할 때만 움직인다. */
export const canCollectAtNight = requestTypes => TYPES.every(type => isOwn(type) || requestTypes.includes(type));
const ACTIVE = new Set(['pending', 'processing']);

const iso = ms => new Date(ms).toISOString();
const time = value => Date.parse(value || '');
const shiftDay = (date, days) => new Date(Date.parse(date + 'T00:00:00Z') + days * DAY).toISOString().slice(0, 10);
const midnight = date => Date.parse(date + 'T00:00:00+09:00');
export const kstDate = ms => new Date(ms + KST).toISOString().slice(0, 10);
export const nightDates = now => Array.from({ length: LOOKBACK_DAYS }, (_, index) => shiftDay(kstDate(now), -1 - index));

const isAuto = row => row.requested_by_id === NIGHT_USER_ID;
const isLive = (row, now) => ACTIVE.has(row.status) && time(row.expires_at) >= now;
const isStale = (row, now) => ACTIVE.has(row.status) && !(time(row.expires_at) >= now);

/* 그 날짜 값이 다 들어온 뒤에 받은 완료 결과인가 */
function hasValue(item, row, settledAt) {
  if (row.status !== 'complete' || Number(row.has_result) !== 1 || !(time(row.completed_at) >= settledAt)) return false;
  // 원수 유입이 0이면 아직 안 올라온 것이다. 하루 유입이 정말 0인 날은 없었다(2026-12-26 00:20에 0을 받아 둔 일).
  if (item.key === 'water') return Number(row.has_inflow) === 1;
  if (item.key === 'steamProduction') return Number(row.has_production) === 1;
  if (item.key === 'steamSales') return Number(row.has_sales) === 1;
  // BED_ASH_REVIEW_V1: 1분 자료를 못 받아 시간별 자료로 대신 받은 날은 1분 자료를 다시 받는다(12/27).
  // 시간별 자료는 그동안 화면에 쓰인다. 옛 줄(has_minute 없음)은 받은 것으로 본다.
  if (item.key === 'bedAsh') return row.has_minute === undefined || row.has_minute === null || Number(row.has_minute) === 1;
  return true;
}

/* OIS가 살아 있는가: 마지막으로 성공한 조회를 만든 때(okAt)와, 통째로 안 될 때 쉬는 시각(restUntil).
 * Bed Ash는 DataPARC에서, 전력단가와 날씨는 바깥에서 읽으므로 따로 본다. */
const fromOis = type => type !== 'bed_ash_level' && !isOwn(type);
function pulseOf(rows) {
  const ois = rows.filter(row => fromOis(row.request_type));
  const okAt = Math.max(0, ...ois.filter(row => row.status === 'complete').map(row => time(row.requested_at)));
  const failed = ois.filter(row => isAuto(row) && row.status === 'failed' && time(row.requested_at) > okAt && !PC_OFF.test(row.error_message));
  return { okAt, restUntil: failed.length >= OUTAGE_COUNT ? Math.max(...failed.map(row => time(row.completed_at))) + OUTAGE_REST : 0 };
}

/* 한 가지 자료의 지금 상태: done · running · skipped · waiting · failed · missed · due */
function stateOf(item, date, { rows, saved, resets, now, since, pulse }) {
  const mine = rows.filter(row => row.target_date === date && row.request_type === item.type)
    .sort((a, b) => a.requested_at < b.requested_at ? -1 : 1);
  const dayEnd = midnight(date) + DAY;
  const got = mine.filter(row => hasValue(item, row, dayEnd + SETTLED_MINUTE * MINUTE))
    .sort((a, b) => time(a.completed_at) - time(b.completed_at))[0];
  if (got) return { state: 'done', at: got.completed_at, auto: isAuto(got) };
  // 조회 기록은 없어도 값이 저장돼 있으면(엑셀로 올렸거나 직접 고친 날) 덮어쓰지 않는다.
  const kept = saved.find(row => row.type === item.type && row.date === date);
  const done = kept && { state: 'done', at: kept.at, auto: false };
  // 다만 전날 미리 받아 둔 날씨는 밤에 새 예보로 바꾼다. 새로 못 받으면 있던 것을 그대로 쓴다.
  if (done && !(item.until && time(kept.at) < dayEnd)) return done;
  const live = mine.find(row => isLive(row, now));
  if (live) return { state: 'running', at: live.requested_at, auto: isAuto(live) };
  if (item.group <= 1 && resets.includes(date)) return { state: 'skipped' };

  const today = midnight(kstDate(now));
  const due = Math.max(dayEnd + item.from * MINUTE, today + START_MINUTE * MINUTE);
  const auto = mine.filter(isAuto);
  const tries = auto.filter(row => time(row.requested_at) >= Math.max(due, since));
  // 지난 밤에 이미 해 본 날짜는 밤마다 한 번씩만 더 해 본다.
  const limit = auto.some(row => time(row.requested_at) < today) ? 1 : item.gaps.length + 1;
  const last = auto.at(-1);
  const known = last ? { tries: auto.length, message: last.status === 'failed' ? last.error_message
    : item.key === 'bedAsh' && last.status === 'complete' ? '1분 자료를 못 받아 시간별 자료로 대신 받았습니다.' : '아직 OIS에 값이 없습니다.' } : {};
  const lastCall = item.until ? dayEnd + item.until * MINUTE : Infinity;
  if (now >= lastCall && !last) return done || { state: 'missed', message: '낮 12시가 지나 받을 수 없습니다.' };
  if (now < due) return { state: 'waiting', nextAt: iso(due) };
  if (now >= lastCall || tries.length >= limit) return done || { state: 'failed', ...known };
  let nextAt = fromOis(item.type) ? pulse.restUntil : 0;
  if (last && tries.length) {
    // 내가 실패한 뒤에 다른 자료가 성공했으면 OIS는 살아 있으니 짧게 기다린다.
    const gap = !isOwn(item.type) && pulse.okAt > time(last.requested_at) ? item.gaps[0] : item.gaps[tries.length - 1];
    nextAt = Math.max(nextAt, time(last.completed_at || last.updated_at) + gap * MINUTE);
  }
  if (nextAt >= lastCall) return done || { state: 'failed', ...known };
  return now < nextAt ? { state: 'waiting', nextAt: iso(nextAt), ...known } : { state: 'due', ...known };
}

/* 최근 3일의 상태와 지금 만들 묶음. 저장·조회는 하지 않는다.
 * since: 마지막으로 켠 시각. 껐다 켜면 못 받은 것을 처음부터 다시 해 본다. */
export function planNight({ rows, saved = [], resets = [], now, since = 0 }) {
  const pulse = pulseOf(rows);
  const days = nightDates(now).map(date => ({
    date,
    items: NIGHT_ITEMS.map(item => ({ item, ...stateOf(item, date, { rows, saved, resets, now, since, pulse }) }))
  }));
  const idFor = (type, date) => nightId(date, type, rows.filter(row => isAuto(row) && row.request_type === type && row.target_date === date).length + 1);
  const isDue = entry => entry.state === 'due' && entry.item.group > 0;
  const day = days.find(value => value.items.some(isDue));
  let next = null;
  if (day) {
    const due = day.items.filter(isDue);
    const group = Math.min(...due.map(entry => entry.item.group));
    const types = [...new Set(due.filter(entry => entry.item.group === group).map(entry => entry.item.type))];
    next = types.map(type => ({ type, date: day.date, id: idFor(type, day.date) }));
  }
  const own = days.flatMap(({ date, items }) => items.filter(entry => entry.state === 'due' && isOwn(entry.item.type))
    .map(({ item: { type } }) => ({ type, date, id: idFor(type, date) })))[0] || null;
  const waits = days.flatMap(value => value.items).filter(entry => entry.state === 'waiting').map(entry => time(entry.nextAt));
  return { days, next, own, wakeAt: Math.min(now + REST, ...waits) };
}

/* ---- 저장된 것 읽기 ---- */
async function orNothing(reading) {
  try {
    return await reading;
  } catch (error) {
    if (/no such table/i.test(String(error?.message))) return [];
    throw error;
  }
}
const all = statement => orNothing(statement.all().then(result => Array.isArray(result?.results) ? result.results : []));

const marks = list => list.map(() => '?').join(',');
const steamHas = keys => `CASE WHEN request_type = 'steam_status' AND status = 'complete' AND json_valid(result_json)
  THEN ${keys.map(key => `json_extract(result_json, '$.${key}') IS NOT NULL`).join(' AND ')} ELSE 0 END`;
const hasInflow = `CASE WHEN request_type = 'water_environment' AND status = 'complete' AND json_valid(result_json)
  THEN CAST(COALESCE(json_extract(result_json, '$.rawWaterInflow'), 0) AS REAL) <> 0 ELSE 0 END`;
// BED_ASH_REVIEW_V1: Bed Ash를 1분 자료로 받았는가(시간별로 대신 받으면 precisionFailure가 붙는다)
const hasMinute = `CASE WHEN request_type = 'bed_ash_level' AND status = 'complete' AND json_valid(result_json)
  THEN json_extract(result_json, '$.precisionFailure') IS NULL ELSE 1 END`;

const readRows = (db, dates) => all(db.prepare(`
  SELECT id, request_type, target_date, status, requested_by_id, requested_at, completed_at, updated_at, expires_at,
    substr(error_message, 1, 200) AS error_message, result_json IS NOT NULL AS has_result,
    ${steamHas(['unitOneProduction', 'unitTwoProduction', 'totalProduction'])} AS has_production,
    ${steamHas(['steamSalesLowPressure', 'steamSalesHighPressure', 'steamSales'])} AS has_sales,
    ${hasInflow} AS has_inflow,
    ${hasMinute} AS has_minute
  FROM ois_data_requests
  WHERE request_type IN (${marks(TYPES)}) AND target_date IN (${marks(dates)})
`).bind(...TYPES, ...dates));

/* 1·2호기 값이 다 저장된 날짜(석회석 사용량, 부재료) */
const readSaved = async (db, dates) => (await Promise.all([
  all(db.prepare(`
    SELECT 'limestone_stock' AS type, usage_date AS date, MAX(updated_at) AS at FROM limestone_usage_records
    WHERE usage_date IN (${marks(dates)}) GROUP BY usage_date HAVING COUNT(DISTINCT unit_no) >= 2
  `).bind(...dates)),
  all(db.prepare(`
    SELECT 'auxiliary_materials' AS type, record_date AS date, MAX(updated_at) AS at FROM auxiliary_material_daily
    WHERE record_date IN (${marks(dates)}) AND is_complete = 1 GROUP BY record_date HAVING COUNT(DISTINCT unit_no) >= 2
  `).bind(...dates))
])).flat();

/* 자동수치 기록의 그 날짜 줄: 사람이 일부러 비워 둔 날인지, 전력단가 칸이 있는지(직접 지운 빈칸도 있는 것으로 본다) */
const SMP_KEYS = ['smpMinimum', 'smpMaximum', 'smpWeightedAverage'];
const noSmpYet = `CASE WHEN json_valid(values_json) THEN ${SMP_KEYS.map(key => `json_type(values_json, '$.${key}') IS NULL`).join(' AND ')} ELSE 0 END`;
const readHistory = (db, dates) => all(db.prepare(`
  SELECT target_date AS date, updated_at AS at, reset_active, NOT (${noSmpYet}) AS has_smp
  FROM morning_meeting_auto_history_overrides WHERE target_date IN (${marks(dates)})
`).bind(...dates));

/* 저장된 회의일 날씨. 그 전날 줄의 것으로 본다. */
const readWeather = async (db, dates) => (await orNothing(getStoredWeatherForecastHistory(db, shiftDay(dates.at(-1), 1), shiftDay(dates[0], 1))))
  .map(item => ({ type: WEATHER, date: shiftDay(item.sourceDate, -1), at: item.collectedAt }));

async function readDays(db, now) {
  const dates = nightDates(now);
  const [rows, saved, history, weather] = await Promise.all([readRows(db, dates), readSaved(db, dates), readHistory(db, dates), readWeather(db, dates)]);
  return {
    rows,
    saved: [...saved, ...weather, ...history.filter(row => Number(row.has_smp) === 1).map(row => ({ type: SMP, date: row.date, at: row.at }))],
    resets: history.filter(row => Number(row.reset_active) === 1).map(row => row.date)
  };
}

const readSettings = async db => (await all(db.prepare(
  'SELECT enabled, updated_at, agent_seen_at FROM ois_night_collect_settings_v1 WHERE singleton = 1'
)))[0] || null;

const readPeople = (db, now) => all(db.prepare(`
  SELECT id FROM ois_data_requests
  WHERE status IN ('pending', 'processing') AND requested_at >= ? AND expires_at >= ? AND requested_by_id <> ?
  LIMIT 1
`).bind(iso(now - PEOPLE_WINDOW), iso(now), NIGHT_USER_ID));

/* ---- 서버가 직접 받는 것 ---- 그 날짜 줄에는 다음 날(회의일) 전력단가와 날씨가 들어간다. */
const SOURCES = Object.freeze({
  [SMP]: {
    place: '전력거래소', none: '단가가 아직 올라오지 않았습니다.',
    read: meetingDate => fetchEpsisSmpPrice(meetingDate),
    keep: ({ minimum, maximum, weightedAverage, source = '' }, smpDate) => ({ smpDate, minimum, maximum, weightedAverage, source })
  },
  [WEATHER]: {
    place: '기상청', none: '오전 날씨를 찾지 못했습니다.',
    read: (meetingDate, db) => collectWeatherForecast(db, meetingDate),   // 날씨 표에 저장까지 한다
    keep: ({ forecastTime, condition, temperature, minimumTemperature, maximumTemperature, humidity, source = '' }, weatherDate) =>
      ({ weatherDate, forecastTime, condition, temperature, minimumTemperature, maximumTemperature, humidity, source })
  }
});

async function inTime(reading) {
  let timer;
  const limit = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('응답 시간 초과')), OWN_WAIT); });
  try {
    return await Promise.race([reading, limit]);
  } finally {
    clearTimeout(timer);
  }
}

/* 자동수치 기록의 그 날짜 줄에 전력단가를 넣는다. 그 사이에 사람이 넣었거나 비워 둔 날이면 바꾸지 않는다. */
const saveSmp = (db, date, price, at) => db.prepare(`
  INSERT INTO morning_meeting_auto_history_overrides (target_date, values_json, created_by_id, created_by_name, created_at,
    updated_by_id, updated_by_name, updated_at, revision)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
  ON CONFLICT(target_date) DO UPDATE SET values_json = json_patch(values_json, excluded.values_json),
    updated_by_id = excluded.updated_by_id, updated_by_name = excluded.updated_by_name, updated_at = excluded.updated_at, revision = revision + 1
  WHERE reset_active = 0 AND ${noSmpYet}
`).bind(date, JSON.stringify({ smpMinimum: price.minimum, smpMaximum: price.maximum, smpWeightedAverage: price.weightedAverage }),
  NIGHT_USER_ID, NIGHT_USER_NAME, at, NIGHT_USER_ID, NIGHT_USER_NAME, at);

async function collectOwn(db, { id, type, date }, now, reader) {
  const { place, none, read, keep } = SOURCES[type];
  const meetingDate = shiftDay(date, 1);
  const at = iso(now);
  let value = null;
  let message = '';
  try {
    value = await inTime((reader || read)(meetingDate, db));
    if (!value) message = `${Number(meetingDate.slice(5, 7))}/${Number(meetingDate.slice(8))} ${none}`;
  } catch (error) {
    message = `${place}에서 받지 못했습니다. (${error?.name === 'AbortError' ? '응답 시간 초과' : String(error?.message || error).slice(0, 100)})`;
  }
  // 기록은 회사 PC 조회와 같은 표에 남긴다.
  await db.batch([
    ...(value && type === SMP ? [saveSmp(db, date, value, at)] : []),
    db.prepare(`
      INSERT INTO ois_data_requests (id, request_type, target_date, status, requested_by_id, requested_by_name,
        requested_at, started_at, completed_at, agent_id, result_json, error_message, expires_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'server', ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING
    `).bind(id, type, date, value ? 'complete' : 'failed', NIGHT_USER_ID, NIGHT_USER_NAME, at, at, at,
      value && JSON.stringify({ targetDate: date, ...keep(value, meetingDate) }), message, at, at)
  ]);
}

/* ---- 회사 PC가 확인할 때마다 한 걸음 ---- */
const sleeping = new WeakMap();      // DB마다 다음에 볼 시각

/* 회사 PC가 조회할 것: 앞의 일이 끝났으면 다음 묶음의 요청을 만들어 둔다. */
async function askCompanyPc(db, { rows, people, next, now, expire }) {
  if (rows.some(row => isStale(row, now))) {
    // 회사 PC가 꺼져 끝나지 못한 요청(사람이 누른 것 포함). 실패로 정리한 뒤 다음 1분에 다시 본다.
    await expire?.(db);
    return 'expired';
  }
  if (people.length) return 'people';
  if (rows.some(row => isAuto(row) && isLive(row, now))) return 'running';
  if (!next) return 'idle';
  await db.batch(next.map(({ id, type, date }) => db.prepare(`
    INSERT INTO ois_data_requests (id, request_type, target_date, status, requested_by_id, requested_by_name,
      requested_at, started_at, completed_at, agent_id, result_json, error_message, expires_at, updated_at)
    SELECT ?, ?, ?, 'pending', ?, ?, ?, NULL, NULL, '', NULL, '', ?, ?
    WHERE NOT EXISTS (SELECT 1 FROM ois_data_requests
      WHERE request_type = ? AND target_date = ? AND status IN ('pending', 'processing') AND expires_at >= ?)
    ON CONFLICT(id) DO NOTHING
  `).bind(id, type, date, NIGHT_USER_ID, NIGHT_USER_NAME, iso(now), iso(now + PENDING_LIFE), iso(now), type, date, iso(now))));
  return 'created';
}

export async function runNightCollectStep(db, { now = Date.now(), expire = null, read = {} } = {}) {
  const until = sleeping.get(db);
  if (until > now && until - now <= REST) return 'asleep';
  sleeping.set(db, (Math.floor(now / MINUTE) + 1) * MINUTE);

  const settings = await readSettings(db);
  if (Number(settings?.enabled) !== 1) return 'off';
  if (!(time(settings.agent_seen_at) > now - 5 * MINUTE)) {
    await db.prepare('UPDATE ois_night_collect_settings_v1 SET agent_seen_at = ? WHERE singleton = 1').bind(iso(now)).run();
  }
  const [found, people] = await Promise.all([readDays(db, now), readPeople(db, now)]);
  const { next, own, wakeAt } = planNight({ ...found, now, since: time(settings.updated_at) || 0 });
  const state = await askCompanyPc(db, { rows: found.rows, people, next, now, expire });
  // 전력단가와 날씨는 회사 PC와 관계없으므로 앞의 일을 기다리지 않는다. 한 걸음에 하나씩 받는다.
  if (own) await collectOwn(db, own, now, read[own.type]);
  else if (state === 'idle') sleeping.set(db, wakeAt);
  return state;
}

/* ---- 화면에 보여 줄 것 ---- */
export async function readNight(db, now = Date.now()) {
  const [settings, found] = await Promise.all([readSettings(db), readDays(db, now)]);
  const { days } = planNight({ ...found, now, since: time(settings?.updated_at) || 0 });
  return {
    enabled: Number(settings?.enabled) === 1,
    changedAt: settings?.updated_at || '',
    agentSeenAt: settings?.agent_seen_at || '',
    now: iso(now),
    days: days.map(day => ({
      date: day.date,
      items: day.items.map(({ item, ...state }) => ({ key: item.key, label: item.label, ...state }))
    }))
  };
}

export async function setNightEnabled(db, enabled, employeeNo, now = Date.now()) {
  await db.prepare(`CREATE TABLE IF NOT EXISTS ois_night_collect_settings_v1 (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
    updated_by TEXT NOT NULL, updated_at TEXT NOT NULL,
    agent_seen_at TEXT NOT NULL DEFAULT '')`).run();
  await db.prepare(`INSERT INTO ois_night_collect_settings_v1 (singleton, enabled, updated_by, updated_at) VALUES (1, ?, ?, ?)
    ON CONFLICT(singleton) DO UPDATE SET enabled = excluded.enabled, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
    .bind(enabled ? 1 : 0, employeeNo, iso(now)).run();
}
