/* TO night-duty daily electricity. All four values are kWh, not kW/MWh.
 * Separate additive tables; no writes to shift logs, OIS results or closing data.
 * R5 adds read-only solar month/year cumulative derivation for Morning Meeting:
 * TO daily solar has priority; pre-feature auto-history is used only as the
 * historical baseline/fallback. Cumulative values are derived, never persisted
 * into the TO table, so legacy synchronization still cannot clear manual input.
 */
import { addDays as shiftDay, cumulativeFromOfficial, missingDays, officialCumulatives, toDailyMap } from '../_shared/solar-day-align-v1.js';
const FIELDS = Object.freeze(['generatorEcmsGen1', 'ismartReception', 'epowerTransmission', 'solarDailyGeneration']);
const CAPABILITIES = Object.freeze({partialValues: true, clearFields: true});
const INPUT_POSITIONS = Object.freeze(['TO', 'BCO1', 'BCO2', 'TGO']);
const TABLE = 'to_night_power_daily';
const AUDIT = 'to_night_power_audit';
const HISTORY = 'morning_meeting_auto_history_overrides';
const CARD = 'morning_meeting_card_overrides';
const MAX_VALUE = 1e12;
const MAX_CUMULATIVE = MAX_VALUE * 366;
const response = (body, status = 200) => Response.json(body, {status, headers: {
  'Cache-Control': 'no-store, no-cache, must-revalidate', 'X-Content-Type-Options': 'nosniff'
}});
class InputError extends Error {
  constructor(message, status = 400, code = 'INVALID_INPUT') { super(message); this.status = status; this.code = code; }
}
const validDate = value => typeof value === 'string' && /^20\d{2}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value + 'T00:00:00Z')) && new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value;
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const validDailyNumber = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= MAX_VALUE;
const validValues = value => isObject(value) && Object.keys(value).length === FIELDS.length &&
  FIELDS.every(key => Object.hasOwn(value, key) && (value[key] === null || validDailyNumber(value[key]))) &&
  FIELDS.some(key => validDailyNumber(value[key]));
const validRevision = value => Number.isSafeInteger(value) && value >= 0;
const storedNumber = (value, maximum = MAX_CUMULATIVE) =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= maximum ? value : null;
const roundEnergy = value => Math.round((value + Number.EPSILON) * 1e6) / 1e6;
const addDays = (date, amount) => {
  const value = new Date(date + 'T00:00:00Z');
  value.setUTCDate(value.getUTCDate() + amount);
  return value.toISOString().slice(0, 10);
};
const periodStart = (date, kind) => kind === 'monthly' ? date.slice(0, 7) + '-01' : date.slice(0, 4) + '-01-01';

async function authenticate(context) {
  if (!context?.env?.DB) throw new InputError('서버 DB 연결을 확인해 주세요.', 500, 'DATABASE_UNAVAILABLE');
  const match = (context.request.headers.get('Authorization') || '').match(/^Bearer\s+(\S+)$/i);
  if (!match) throw new InputError('로그인이 필요합니다.', 401, 'LOGIN_REQUIRED');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(match[1]));
  const tokenHash = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
  const user = await context.env.DB.prepare(`SELECT session.employee_no, session.expires_at,
    user.name, user.role, user.is_active, employee.position, employee.is_allowed
    FROM shift_log_sessions AS session
    INNER JOIN users AS user ON user.employee_no = session.employee_no
    LEFT JOIN employees AS employee ON employee.employee_no = session.employee_no
    WHERE session.token_hash = ? LIMIT 1`).bind(tokenHash).first();
  if (!user || Number(user.is_active) !== 1 || !Number.isFinite(Date.parse(user.expires_at)) ||
      Date.parse(user.expires_at) <= Date.now()) {
    throw new InputError('로그인 세션이 만료되었습니다. 다시 로그인해 주세요.', 401, 'SESSION_EXPIRED');
  }
  return {...user, employee_no: String(user.employee_no).trim(), tokenHash};
}
function isRegisteredPowerEditor(user) {
  return Boolean(user && Number(user.is_allowed) === 1 && INPUT_POSITIONS.includes(String(user.position || '').trim().toUpperCase()));
}
function accountAuthority(user) {
  return isRegisteredPowerEditor(user)
    ? {id: `employee-position:${user.employee_no}`, revision: 1, author: String(user.name || '')}
    : null;
}
function itemFromRow(row, date) {
  if (!row) return null;
  const values = JSON.parse(row.values_json);
  if (row.target_date !== date || !validValues(values) || !validRevision(row.revision) || row.revision < 1) {
    throw new Error('Invalid stored TO power record');
  }
  return {targetDate: date, shift: 'NS', role: 'TO', unit: 'kWh', values, revision: row.revision,
    sourceLogId: row.source_log_id, updatedBy: row.updated_by_name, updatedAt: row.updated_at};
}
async function tableExists(db, name = TABLE) {
  return Boolean(await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").bind(name).first());
}
function historyValues(row) {
  if (!row) return {};
  try {
    const values = JSON.parse(row.values_json || '{}');
    return isObject(values) ? values : {};
  } catch { return {}; }
}
function solarFromToRow(row) {
  try {
    const values = JSON.parse(row.values_json || '{}');
    return validValues(values) ? storedNumber(values.solarDailyGeneration, MAX_VALUE) : null;
  } catch { return null; }
}
function deriveOneCumulative(date, kind, toRows, historyRows) {
  const start = periodStart(date, kind);
  const cumulativeKey = kind === 'monthly' ? 'powerSolarMonthly' : 'powerSolarYearly';
  const toMap = new Map();
  for (const row of toRows) {
    const daily = solarFromToRow(row);
    if (validDate(row?.target_date) && daily !== null) toMap.set(row.target_date, daily);
  }
  if (!toMap.has(date)) return null;
  const historyMap = new Map();
  for (const row of historyRows) {
    if (validDate(row?.target_date)) historyMap.set(row.target_date, historyValues(row));
  }
  const toDates = [...toMap.keys()].filter(value => value >= start && value <= date).sort();
  if (!toDates.length) return null;
  const firstTo = toDates[0];

  // Primary path: take the exact cumulative immediately before TO takeover,
  // then replay every day with TO daily values taking priority over history.
  let total = null;
  let cursor = firstTo;
  if (firstTo === start) total = 0;
  else total = storedNumber(historyMap.get(addDays(firstTo, -1))?.[cumulativeKey]);
  if (total !== null) {
    let complete = true;
    while (cursor <= date) {
      const daily = toMap.has(cursor)
        ? toMap.get(cursor)
        : storedNumber(historyMap.get(cursor)?.powerSolar, MAX_VALUE);
      if (daily === null) { complete = false; break; }
      total = roundEnergy(total + daily);
      cursor = addDays(cursor, 1);
    }
    if (complete && storedNumber(total) !== null) return total;
  }

  // Fallback: if the existing target cumulative is available, correct it only
  // for dates where TO explicitly replaced the old daily solar value. This
  // safely retains days not represented by TO rows.
  const targetHistory = historyMap.get(date);
  let corrected = storedNumber(targetHistory?.[cumulativeKey]);
  if (corrected !== null) {
    for (const toDate of toDates) {
      const historicalDaily = storedNumber(historyMap.get(toDate)?.powerSolar, MAX_VALUE);
      if (historicalDaily === null) return null;
      corrected = roundEnergy(corrected + toMap.get(toDate) - historicalDaily);
      if (storedNumber(corrected) === null) return null;
    }
    return corrected;
  }
  return null;
}
// SOLAR_DAY_ALIGN_V1: 최종 엑셀·카드에 확정한 누적이 있으면 거기서 이어서 센다.
// 하루 밀려 저장된 줄은 본래 날짜로 읽는다. 확정값이 없으면 예전처럼 TO 일일 합으로 센다.
async function loadSolarSources(db, yearStart, date) {
  const from = shiftDay(yearStart, -1), to = shiftDay(date, 1);
  const read = async (table, columns, extra = '') => await tableExists(db, table)
    ? (await db.prepare(`SELECT ${columns} FROM ${table}
        WHERE target_date >= ? AND target_date <= ?${extra} ORDER BY target_date ASC`).bind(from, to).all()).results || []
    : [];
  const [toRows, historyRows, cardRows] = await Promise.all([
    read(TABLE, 'target_date, values_json'),
    read(HISTORY, '*'),
    read(CARD, 'target_date, values_json, is_active, updated_at', " AND card_key = 'power'")
  ]);
  const toDaily = toDailyMap(toRows);
  const inYear = row => row.target_date >= yearStart && row.target_date <= date;
  return {toDaily, official: officialCumulatives(historyRows, cardRows, toDaily),
    toRows: toRows.filter(inYear), historyRows: historyRows.filter(inYear)};
}
async function solarFields(db, date, item) {
  if (!item) return {solarCumulative: null, solarBasis: null, solarMissing: null};
  const {toDaily, official, toRows, historyRows} = await loadSolarSources(db, periodStart(date, 'yearly'), date);
  const derive = kind => {
    if (!toDaily.has(date)) return {total: null, from: null};
    const continued = cumulativeFromOfficial(date, kind, toDaily, official);
    const total = storedNumber(continued ? roundEnergy(continued.total) : null);
    return total !== null ? {total, from: continued.from}
      : {total: deriveOneCumulative(date, kind, toRows, historyRows), from: null};
  };
  const monthly = derive('monthly'), yearly = derive('yearly');
  // SOLAR_MISSING_DAYS_V1: 그날 값은 있는데 누적이 없으면, 어느 날이 비어서인지 함께 알려 준다.
  const missing = (kind, total) => total === null && toDaily.has(date) ? missingDays(date, kind, toDaily, official) : [];
  // solarBasis: 어느 날의 확정 누적에서 이어 센 값인지(없으면 null = TO 일일 합).
  return {solarCumulative: {monthly: monthly.total, yearly: yearly.total},
    solarBasis: {monthlyFrom: monthly.from, yearlyFrom: yearly.from},
    solarMissing: {monthly: missing('monthly', monthly.total), yearly: missing('yearly', yearly.total)}};
}
async function ensureSchema(db) {
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS ${TABLE} (
      target_date TEXT PRIMARY KEY, values_json TEXT NOT NULL,
      revision INTEGER NOT NULL CHECK (revision >= 1), source_log_id TEXT NOT NULL,
      source_log_revision INTEGER NOT NULL, created_by_id TEXT NOT NULL, created_by_name TEXT NOT NULL,
      created_at TEXT NOT NULL, updated_by_id TEXT NOT NULL, updated_by_name TEXT NOT NULL, updated_at TEXT NOT NULL
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS ${AUDIT} (
      target_date TEXT NOT NULL, revision INTEGER NOT NULL, values_json TEXT NOT NULL,
      source_log_id TEXT NOT NULL, source_log_revision INTEGER NOT NULL,
      updated_by_id TEXT NOT NULL, updated_by_name TEXT NOT NULL, updated_at TEXT NOT NULL,
      PRIMARY KEY (target_date, revision)
    )`)
  ]);
}
function handleError(error) {
  if (error instanceof InputError) return response({ok: false, code: error.code, message: error.message}, error.status);
  console.error('[to-night-power]', error?.name || 'Error', error?.message || 'Database error');
  return response({ok: false, code: 'POWER_SERVER_ERROR', message: '전력 자료를 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.'}, 500);
}
export async function onRequestGet(context) {
  try {
    const user = await authenticate(context), db = context.env.DB;
    const date = new URL(context.request.url).searchParams.get('date');
    if (!validDate(date)) throw new InputError('올바른 실적 기준일을 선택해 주세요.');
    const authority = accountAuthority(user);
    const row = await tableExists(db) ? await db.prepare(`SELECT * FROM ${TABLE} WHERE target_date = ?`).bind(date).first() : null;
    const item = itemFromRow(row, date);
    return response({ok: true, capabilities: CAPABILITIES, targetDate: date, shift: 'NS', role: 'TO', unit: 'kWh',
      canEdit: Boolean(authority), sourceLog: authority, item, ...await solarFields(db, date, item)});
  } catch (error) { return handleError(error); }
}
export async function onRequestPost(context) {
  try {
    const user = await authenticate(context), db = context.env.DB;
    const origin = context.request.headers.get('Origin');
    if (origin && origin !== new URL(context.request.url).origin) throw new InputError('같은 사이트에서 입력해 주세요.', 403);
    if (!(context.request.headers.get('Content-Type') || '').toLowerCase().startsWith('application/json')) {
      throw new InputError('JSON 입력 형식이 필요합니다.', 415);
    }
    const text = await context.request.text();
    if (new TextEncoder().encode(text).byteLength > 8192) throw new InputError('입력 내용이 너무 큽니다.', 413);
    let body;
    try { body = JSON.parse(text); } catch { throw new InputError('입력 내용을 읽지 못했습니다.'); }
    const allowed = ['targetDate', 'shift', 'role', 'values', 'expectedRevision', 'sourceLogId', 'sourceLogRevision', 'clearFields'];
    if (!isObject(body) || Object.keys(body).some(key => !allowed.includes(key))) throw new InputError('허용되지 않은 입력 항목입니다.');
    if (body.shift !== 'NS' || body.role !== 'TO') throw new InputError('야간(N/S) TO 전력 실적만 입력할 수 있습니다.', 403, 'NIGHT_TO_ONLY');
    if (!validDate(body.targetDate)) throw new InputError('실적 기준일을 확인해 주세요.');
    if (!validValues(body.values)) throw new InputError('한 항목 이상을 0 이상인 kWh 숫자로 입력해 주세요. 미확인 항목은 비워 둘 수 있습니다.');
    const clearFields = Object.hasOwn(body, 'clearFields') ? body.clearFields : [];
    if (!Array.isArray(clearFields) || clearFields.length > FIELDS.length || new Set(clearFields).size !== clearFields.length ||
        clearFields.some(key => !FIELDS.includes(key) || body.values[key] !== null)) {
      throw new InputError('미입력으로 변경할 항목을 확인해 주세요. 해당 입력칸을 비운 뒤 다시 저장해 주세요.');
    }
    if (!validRevision(body.expectedRevision) || !validRevision(body.sourceLogRevision) ||
        body.sourceLogRevision < 1 || typeof body.sourceLogId !== 'string' || !body.sourceLogId) {
      throw new InputError('자료 버전을 확인해 주세요. 입력창을 다시 열어 주세요.');
    }
    const date = body.targetDate, authority = accountAuthority(user);
    if (!authority) throw new InputError('직원 정보의 보직이 TO·BCO1·BCO2·TGO인 계정만 N/S 전력 실적을 입력·수정할 수 있습니다.', 403, 'TO_POSITION_REQUIRED');
    if (authority.id !== body.sourceLogId || authority.revision !== body.sourceLogRevision) {
      throw new InputError('전력 입력 보직 정보가 변경되었습니다. 입력값을 확인한 뒤 저장자료를 다시 불러와 주세요.', 409, 'TO_POSITION_CHANGED');
    }
    const exists = await tableExists(db);
    const previous = exists ? await db.prepare(`SELECT * FROM ${TABLE} WHERE target_date = ?`).bind(date).first() : null;
    if (Number(previous?.revision || 0) !== body.expectedRevision) {
      throw new InputError('다른 입력으로 자료가 변경되었습니다. 현재 입력값을 보관한 뒤 저장자료를 다시 불러와 주세요.', 409, 'POWER_REVISION_CONFLICT');
    }
    // A null from older clients still preserves the saved number. Only an
    // explicit clearFields entry changes a saved number to unknown. Read the
    // prior snapshot after authority/revision checks; the transactional guard
    // below prevents a concurrent save being overwritten.
    const previousItem = itemFromRow(previous, date);
    const values = Object.fromEntries(FIELDS.map(key => [key,
      clearFields.includes(key) ? null : body.values[key] ?? previousItem?.values[key] ?? null]));
    await ensureSchema(db);
    const now = new Date().toISOString(), json = JSON.stringify(values);
    // Recheck the session, registered input position and power revision IN the write
    // transaction. 업무일지 synchronization has no authority over this record.
    // Invalid JSON deliberately aborts/rolls back the batch on any conflict.
    const guard = db.prepare(`SELECT json(CASE WHEN
      COALESCE((SELECT revision FROM ${TABLE} WHERE target_date = ?), 0) = ?
      AND EXISTS (SELECT 1 FROM shift_log_sessions AS s
        INNER JOIN users AS u ON u.employee_no = s.employee_no
        INNER JOIN employees AS e ON e.employee_no = s.employee_no
        WHERE s.token_hash = ? AND s.employee_no = ? AND u.is_active = 1 AND e.is_allowed = 1
          AND UPPER(TRIM(e.position)) IN (${INPUT_POSITIONS.map(() => '?').join(', ')}) AND julianday(s.expires_at) > julianday(?))
      THEN 'true' ELSE 'TO_POWER_CONFLICT' END) AS allowed`)
      .bind(date, body.expectedRevision, user.tokenHash, user.employee_no, ...INPUT_POSITIONS, now);
    const upsert = db.prepare(`INSERT INTO ${TABLE}
      (target_date, values_json, revision, source_log_id, source_log_revision,
       created_by_id, created_by_name, created_at, updated_by_id, updated_by_name, updated_at)
      VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(target_date) DO UPDATE SET values_json = excluded.values_json,
        revision = ${TABLE}.revision + 1, source_log_id = excluded.source_log_id,
        source_log_revision = excluded.source_log_revision, updated_by_id = excluded.updated_by_id,
        updated_by_name = excluded.updated_by_name, updated_at = excluded.updated_at`)
      .bind(date, json, authority.id, authority.revision, user.employee_no, String(user.name || ''), now,
        user.employee_no, String(user.name || ''), now);
    const audit = db.prepare(`INSERT INTO ${AUDIT}
      (target_date, revision, values_json, source_log_id, source_log_revision, updated_by_id, updated_by_name, updated_at)
      SELECT target_date, revision, values_json, source_log_id, source_log_revision, updated_by_id, updated_by_name, updated_at
      FROM ${TABLE} WHERE target_date = ?`).bind(date);
    let results;
    try { results = await db.batch([guard, upsert, audit, db.prepare(`SELECT * FROM ${TABLE} WHERE target_date = ?`).bind(date)]); }
    catch (error) {
      if (/malformed JSON/i.test(String(error?.message || '') + ' ' + String(error?.cause?.message || ''))) {
        throw new InputError('전력 입력 보직 또는 저장자료가 변경되었습니다. 입력값을 보관한 뒤 저장자료를 다시 불러와 주세요.', 409, 'POWER_WRITE_CONFLICT');
      }
      throw error;
    }
    const item = itemFromRow(results[3]?.results?.[0], date);
    if (!item) throw new Error('Saved power record missing');
    return response({ok: true, capabilities: CAPABILITIES, targetDate: date, shift: 'NS', role: 'TO', unit: 'kWh', canEdit: true,
      sourceLog: authority, item, ...await solarFields(db, date, item)});
  } catch (error) { return handleError(error); }
}
