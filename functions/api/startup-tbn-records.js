/* 효율팀 > 기동/정지 > 절차서 'TBN Rolling·Tie-in·Tie-out' 탭에 더하는 실제 운전 기록 (TBN_RECORDS_V1, 2026-12-30)

   GET    /api/startup-tbn-records                    지운 것 빼고 모두(새 시점부터, 같은 시점은 #1 먼저)
   POST   /api/startup-tbn-records                    {kind, unit, at, values, auto?, requestId} 기록 하나 추가
   PUT    /api/startup-tbn-records?id=N               {kind, unit, at, values, auto?, expectedRevision} 고치기
   DELETE /api/startup-tbn-records?id=N&revision=R    지우기(줄은 남기고 deleted_at만 적음)

   규칙
   - 원본 엑셀 표(startup-reference-data.js, 2021-01-12 version 1)는 그대로 두고, 화면이 이 기록을 표 맨 위에 더해 보인다
     (12-30 사용자: 'TBN Rolling, Tie-in, Tie-out 시점의 운전 상태를 기록 — 6월 이후 기록이 없어 추가가 필요').
   - kind: rolling(1. TBN Rolling) · tiein(2. Tie-in) · tieout(3. Tie-Out). unit: Rolling은 Lead Boiler, Tie-in·Tie-out은 붙이거나 뗀 보일러(1·2).
   - at: 그 시점, KST 'YYYY-MM-DDTHH:MM'. 2021-01-01부터 지금까지(1분 여유).
   - values: 칸 이름 → 표에 보이는 글. 숫자 칸은 숫자(괄호 메모 하나까지 — 원본처럼 '7.7(Aux. BLR)')나 빈칸, 고르는 칸(Start up Mode · Curve · LP Process STM Source · HP Heater #6)은
     정해진 값이나 빈칸. 그 종류에 없는 칸은 거절. 탄종 칸은 없다(12-30 사용자: 새 기록만 비워 두기).
   - auto: DataPARC 값을 그대로 둔 칸 이름(화면이 고칠 때 표시용). 값이 빈 칸은 빼고 저장.
   - 로그인한 직원 누구나 보기·추가. 고치기·지우기는 추가한 사람이나 최고관리자. 저장은 같은 사이트의 PC 화면 요청만 받는다.
   - 같은 종류·호기·시점의 기록이 이미 있으면 409(두 번 누름·두 사람이 같이 추가 막기, 지운 것은 빼고 — 부분 유일 색인).
   - 같은 requestId로 다시 보내면 처음 결과(중복 추가 없음). 고치기는 revision이 맞을 때만(아니면 409와 지금 기록).
   - 테이블은 DB 연결마다 처음 한 번만 만든다(기존 테이블은 건드리지 않음). */
import { authenticateEmployeeRequest } from '../_shared/employee-auth.js';

const TABLE = 'startup_tbn_records';
const KINDS = ['rolling', 'tiein', 'tieout'];
const KIND_NAMES = { rolling: 'TBN Rolling', tiein: 'Tie-in', tieout: 'Tie-out' };
const NUM = 'num';
const MODE = ['Cold', 'Warm', 'Hot'];
const CURVE = ['N1', 'N2', 'N3', 'N4', 'N5', 'N6'];
const SOURCE = ['#1', '#2', '#1, #2', 'Aux. BLR'];
const HEATER = ['#1', '#2', '#1, #2'];
/* 칸(표 순서와 같음). 원본 표 머리: 1. TBN Rolling 18칸 · 2. Tie-in 12칸 · 3. Tie-Out 13칸 — '#1 : #2' 칸은 둘로 나눠 저장 */
export const TBN_FIELDS = Object.freeze({
  rolling: Object.freeze({ blr: NUM, msp: NUM, mst: NUM, flow: NUM, rhp: NUM, rht: NUM, mode: MODE, curve: CURVE, hpt: NUM, ipt: NUM,
    lpSrc: SOURCE, lpp: NUM, lpf: NUM, hpp: NUM, hpf: NUM }),
  tiein: Object.freeze({ blr1: NUM, blr2: NUM, mw: NUM, msp1: NUM, msp2: NUM, mst1: NUM, mst2: NUM, rhp1: NUM, rhp2: NUM, rht1: NUM, rht2: NUM,
    lpSrc: SOURCE, lpp: NUM, lpf: NUM, htr6: HEATER, hpf: NUM }),
  tieout: Object.freeze({ blr1: NUM, blr2: NUM, mw: NUM, flow1: NUM, flow2: NUM, msp1: NUM, msp2: NUM, mst1: NUM, mst2: NUM, rhp1: NUM, rhp2: NUM,
    rht1: NUM, rht2: NUM, htr6: HEATER, lpSrc: SOURCE, lpp: NUM, lpf: NUM, hpf: NUM })
});
const FIRST_AT = '2021-01-01T00:00';
const MAX_BODY_BYTES = 16384;
const MAX_ITEMS = 2000;
const readyDatabases = new WeakSet();

const json = (body, status = 200) => Response.json(body, {
  status,
  headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
});
const fail = (message, status, extra = {}) => json({ ok: false, message, ...extra }, status);
const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const integerIn = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
const validRequestId = value => typeof value === 'string' && /^[A-Za-z0-9-]{16,64}$/.test(value);
const parseId = value => /^[1-9]\d{0,9}$/.test(String(value ?? '')) ? Number(value) : 0;
function parseJson(text, fallback) {
  try { return JSON.parse(text); } catch { return fallback; }
}
const kstMinute = (now = Date.now()) => new Date(now + 9 * 3600000).toISOString().slice(0, 16);

/* 시점: 'YYYY-MM-DDTHH:MM'(KST), 실제 있는 날짜·시각, 2021-01-01부터 지금+1분까지 */
export function validAt(value, now = Date.now()) {
  if (typeof value !== 'string' || !/^20\d{2}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return false;
  const time = Date.parse(value + ':00Z');
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 16) !== value) return false;
  return value >= FIRST_AT && value <= kstMinute(now + 60000);
}

/* 숫자 칸: 빈칸 또는 숫자(정수 6자리·소수 3자리까지), 뒤에 괄호 메모 하나까지(원본 표처럼 '7.7(Aux. BLR)', 12자).
   '-'·'－'는 빈칸. 앞뒤 0은 정리('07.50' → '7.5') */
const NUMBER_NOTE = /^(-?\d{1,6}(?:\.\d{1,3})?)\s*(?:\(\s*([^()]{1,12}?)\s*\))?$/;
function numberText(value) {
  if (typeof value === 'number') value = Number.isFinite(value) ? String(value) : null;
  if (typeof value !== 'string') return null;
  const text = value.replace(/[\u0000-\u001f\u007f]/g, '').trim().replace(/^[+]/, '');
  if (text === '' || text === '-' || text === '－') return '';
  const match = NUMBER_NOTE.exec(text);
  if (!match) return null;
  const number = Number(match[1]);
  const base = Object.is(number, -0) ? '0' : String(number);
  return match[2] ? `${base}(${match[2].trim()})` : base;
}

/* 값 정리: 그 종류의 칸만, 형식이 틀리면 null(저장 거절). 없는 칸은 빈칸 */
export function normalizeValues(kind, input) {
  const fields = TBN_FIELDS[kind];
  if (!fields || !isObject(input)) return null;
  if (Object.keys(input).some(key => !Object.prototype.hasOwnProperty.call(fields, key))) return null;
  const out = {};
  for (const [key, rule] of Object.entries(fields)) {
    const raw = input[key];
    if (raw === undefined || raw === null) { out[key] = ''; continue; }
    if (rule === NUM) {
      const text = numberText(raw);
      if (text === null) return null;
      out[key] = text;
    } else {
      if (typeof raw !== 'string') return null;
      const text = raw.trim();
      if (text !== '' && !rule.includes(text)) return null;
      out[key] = text;
    }
  }
  return out;
}
/* DataPARC 값 그대로인 칸: 그 종류의 칸 중 값이 있는 것만(순서·중복 정리) */
export function normalizeAuto(kind, input, values) {
  if (input === undefined || input === null) return [];
  const fields = TBN_FIELDS[kind];
  if (!fields || !Array.isArray(input) || input.length > Object.keys(fields).length * 2) return null;
  if (input.some(key => typeof key !== 'string' || !Object.prototype.hasOwnProperty.call(fields, key))) return null;
  return Object.keys(fields).filter(key => input.includes(key) && values[key] !== '');
}

async function ensureTable(db) {
  if (readyDatabases.has(db)) return;
  await db.prepare(`CREATE TABLE IF NOT EXISTS ${TABLE} (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,
    unit INTEGER NOT NULL,
    at TEXT NOT NULL,
    values_json TEXT NOT NULL,
    auto_json TEXT NOT NULL DEFAULT '[]',
    revision INTEGER NOT NULL DEFAULT 1,
    create_request_id TEXT NOT NULL UNIQUE,
    created_by_id TEXT NOT NULL,
    created_by_name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_by_id TEXT NOT NULL,
    updated_by_name TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT,
    deleted_by_id TEXT
  )`).run();
  await db.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS idx_${TABLE}_live_point ON ${TABLE} (kind, unit, at) WHERE deleted_at IS NULL`).run();
  readyDatabases.add(db);
}
async function userName(db, employeeNo) {
  const row = await db.prepare('SELECT name FROM users WHERE employee_no = ? LIMIT 1').bind(employeeNo).first();
  return String(row?.name || '').trim() || employeeNo;
}
function item(row) {
  const kind = KINDS.includes(row.kind) ? row.kind : null;
  const values = kind ? normalizeValues(kind, parseJson(row.values_json, null)) : null;
  if (!kind || !values) return null;
  const auto = normalizeAuto(kind, parseJson(row.auto_json, []), values) || [];
  return {
    id: Number(row.id), kind, unit: Number(row.unit), at: row.at, values, auto, revision: Number(row.revision),
    createdById: row.created_by_id, createdByName: row.created_by_name, createdAt: row.created_at,
    updatedByName: row.updated_by_name, updatedAt: row.updated_at
  };
}
const findLive = (db, id) => db.prepare(`SELECT * FROM ${TABLE} WHERE id = ? AND deleted_at IS NULL LIMIT 1`).bind(id).first();
const findPoint = (db, kind, unit, at) => db.prepare(`SELECT * FROM ${TABLE} WHERE kind = ? AND unit = ? AND at = ? AND deleted_at IS NULL LIMIT 1`).bind(kind, unit, at).first();
const pointText = (kind, unit, at) => `${at.replace('T', ' ')} #${unit} ${KIND_NAMES[kind]}`;
const duplicate = row => fail(`${pointText(row.kind, Number(row.unit), row.at)} 기록이 이미 있습니다(${row.created_by_name}). 그 줄을 눌러 고쳐 주세요.`, 409,
  { code: 'DUPLICATE', item: item(row) });
const uniqueError = error => /UNIQUE|constraint/i.test(error instanceof Error ? error.message : '');

function writeGuard(request) {
  const origin = request.headers.get('Origin');
  if (origin && origin !== new URL(request.url).origin) return fail('같은 업무일지 화면에서 저장해 주세요.', 403);
  if (request.headers.get('X-ShiftLog-Client') !== 'desktop' || /Android|iPhone|iPad|iPod|Mobile/i.test(request.headers.get('User-Agent') || '')) {
    return fail('TBN 기록 추가·수정은 PC 화면에서 할 수 있습니다.', 403);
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
/* 추가·고치기 공통: 종류·호기·시점·값 검사 */
function parseRecord(body, allowed) {
  if (!isObject(body) || Object.keys(body).some(key => !allowed.includes(key))) return { error: fail('저장 정보를 확인해 주세요.', 400) };
  if (!KINDS.includes(body.kind)) return { error: fail('종류(TBN Rolling · Tie-in · Tie-out)를 골라 주세요.', 400) };
  if (!integerIn(body.unit, 1, 2)) return { error: fail('호기(#1 · #2)를 골라 주세요.', 400) };
  if (!validAt(body.at)) return { error: fail('시점을 확인해 주세요. 2021-01-01부터 지금까지의 날짜·시각(분)입니다.', 400) };
  const values = normalizeValues(body.kind, body.values);
  if (!values) return { error: fail('값 칸을 확인해 주세요. 숫자 칸에는 숫자만, 고르는 칸에는 정해진 값만 넣을 수 있습니다.', 400) };
  const auto = normalizeAuto(body.kind, body.auto, values);
  if (!auto) return { error: fail('DataPARC 표시 정보를 확인해 주세요.', 400) };
  return { record: { kind: body.kind, unit: body.unit, at: body.at, values, auto } };
}

async function handleGet(context) {
  const db = context.env.DB;
  await ensureTable(db);
  const result = await db.prepare(`SELECT * FROM ${TABLE} WHERE deleted_at IS NULL ORDER BY at DESC, unit ASC, id DESC LIMIT ${MAX_ITEMS}`).all();
  return json({ ok: true, items: (result?.results || []).map(item).filter(Boolean) });
}

async function handlePost(context, user) {
  const guard = writeGuard(context.request);
  if (guard) return guard;
  const { body, error } = await readBody(context.request);
  if (error) return error;
  if (!isObject(body) || !validRequestId(body.requestId)) return fail('저장 정보를 확인해 주세요.', 400);
  const parsed = parseRecord(body, ['kind', 'unit', 'at', 'values', 'auto', 'requestId']);
  if (parsed.error) return parsed.error;
  const { kind, unit, at, values, auto } = parsed.record;
  const db = context.env.DB;
  await ensureTable(db);
  const valuesJson = JSON.stringify(values);
  // 같은 요청을 다시 보낸 경우: 처음 결과 그대로
  const repeated = await db.prepare(`SELECT * FROM ${TABLE} WHERE create_request_id = ? LIMIT 1`).bind(body.requestId).first();
  if (repeated) {
    if (repeated.created_by_id !== user.employeeNo || repeated.kind !== kind || Number(repeated.unit) !== unit || repeated.at !== at) {
      return fail('이미 처리된 저장 요청과 내용이 다릅니다. 화면을 새로 고친 뒤 다시 저장해 주세요.', 409, { code: 'REQUEST_REUSED' });
    }
    return json({ ok: true, item: item(repeated), replayed: true });
  }
  const same = await findPoint(db, kind, unit, at);
  if (same) return duplicate(same);
  const name = await userName(db, user.employeeNo);
  const now = new Date().toISOString();
  try {
    await db.prepare(`INSERT INTO ${TABLE} (kind, unit, at, values_json, auto_json, revision, create_request_id,
        created_by_id, created_by_name, created_at, updated_by_id, updated_by_name, updated_at)
      VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(kind, unit, at, valuesJson, JSON.stringify(auto), body.requestId, user.employeeNo, name, now, user.employeeNo, name, now).run();
  } catch (failure) {
    if (!uniqueError(failure)) throw failure;
    const again = await db.prepare(`SELECT * FROM ${TABLE} WHERE create_request_id = ? LIMIT 1`).bind(body.requestId).first();
    if (again) return json({ ok: true, item: item(again), replayed: true });
    const other = await findPoint(db, kind, unit, at);
    if (other) return duplicate(other);
    throw failure;
  }
  const saved = await db.prepare(`SELECT * FROM ${TABLE} WHERE create_request_id = ? LIMIT 1`).bind(body.requestId).first();
  if (!saved) return fail('저장 완료를 확인하지 못했습니다.', 500);
  return json({ ok: true, item: item(saved), replayed: false }, 201);
}

async function handlePut(context, user) {
  const guard = writeGuard(context.request);
  if (guard) return guard;
  const id = parseId(new URL(context.request.url).searchParams.get('id'));
  if (!id) return fail('고칠 기록을 확인해 주세요.', 400);
  const { body, error } = await readBody(context.request);
  if (error) return error;
  if (!isObject(body) || !integerIn(body.expectedRevision, 1, 1e9)) return fail('저장 정보를 확인해 주세요.', 400);
  const parsed = parseRecord(body, ['kind', 'unit', 'at', 'values', 'auto', 'expectedRevision']);
  if (parsed.error) return parsed.error;
  const { kind, unit, at, values, auto } = parsed.record;
  const db = context.env.DB;
  await ensureTable(db);
  const current = await findLive(db, id);
  if (!current) return fail('그 기록이 없습니다(이미 지워졌을 수 있습니다). 화면을 새로 고쳐 주세요.', 404);
  if (current.created_by_id !== user.employeeNo && !user.isSuperAdmin) {
    return fail(`추가한 사람(${current.created_by_name})이나 최고관리자만 고칠 수 있습니다.`, 403);
  }
  if (Number(current.revision) !== body.expectedRevision) {
    return fail(`${current.updated_by_name}님이 먼저 고친 내용이 있습니다. 화면을 새로 고친 뒤 다시 고쳐 주세요.`, 409, { code: 'REVISION_CONFLICT', item: item(current) });
  }
  const same = await findPoint(db, kind, unit, at);
  if (same && Number(same.id) !== id) return duplicate(same);
  const valuesJson = JSON.stringify(values), autoJson = JSON.stringify(auto);
  if (current.kind === kind && Number(current.unit) === unit && current.at === at && current.values_json === valuesJson && current.auto_json === autoJson) {
    return json({ ok: true, item: item(current), unchanged: true });
  }
  const name = await userName(db, user.employeeNo);
  let result;
  try {
    result = await db.prepare(`UPDATE ${TABLE} SET kind = ?, unit = ?, at = ?, values_json = ?, auto_json = ?, revision = revision + 1,
        updated_by_id = ?, updated_by_name = ?, updated_at = ?
      WHERE id = ? AND revision = ? AND deleted_at IS NULL`)
      .bind(kind, unit, at, valuesJson, autoJson, user.employeeNo, name, new Date().toISOString(), id, body.expectedRevision).run();
  } catch (failure) {
    if (!uniqueError(failure)) throw failure;
    const other = await findPoint(db, kind, unit, at);
    if (other && Number(other.id) !== id) return duplicate(other);
    throw failure;
  }
  if (Number(result?.meta?.changes) !== 1) {
    const now = await findLive(db, id);
    return fail('저장 전에 다른 수정이 있었습니다. 화면을 새로 고친 뒤 다시 고쳐 주세요.', 409, { code: 'REVISION_CONFLICT', item: now ? item(now) : null });
  }
  return json({ ok: true, item: item(await findLive(db, id)) });
}

async function handleDelete(context, user) {
  const guard = writeGuard(context.request);
  if (guard) return guard;
  const params = new URL(context.request.url).searchParams;
  const id = parseId(params.get('id'));
  const revision = Number(params.get('revision'));
  if (!id || !integerIn(revision, 1, 1e9)) return fail('지울 기록을 확인해 주세요.', 400);
  const db = context.env.DB;
  await ensureTable(db);
  const current = await findLive(db, id);
  if (!current) return json({ ok: true, id, deleted: false });
  if (current.created_by_id !== user.employeeNo && !user.isSuperAdmin) {
    return fail(`추가한 사람(${current.created_by_name})이나 최고관리자만 지울 수 있습니다.`, 403);
  }
  if (Number(current.revision) !== revision) {
    return fail('지우기 전에 다른 수정이 있었습니다. 화면을 새로 고친 뒤 다시 확인해 주세요.', 409, { code: 'REVISION_CONFLICT', item: item(current) });
  }
  const result = await db.prepare(`UPDATE ${TABLE} SET deleted_at = ?, deleted_by_id = ? WHERE id = ? AND revision = ? AND deleted_at IS NULL`)
    .bind(new Date().toISOString(), user.employeeNo, id, revision).run();
  if (Number(result?.meta?.changes) !== 1) return fail('지우기 전에 다른 수정이 있었습니다. 다시 확인해 주세요.', 409, { code: 'REVISION_CONFLICT' });
  return json({ ok: true, id, deleted: true });
}

async function route(context) {
  const auth = await authenticateEmployeeRequest(context);
  if (auth.error) return auth.error;
  const method = context.request.method;
  if (method === 'GET') return handleGet(context);
  if (method === 'POST') return handlePost(context, auth.user);
  if (method === 'PUT') return handlePut(context, auth.user);
  if (method === 'DELETE') return handleDelete(context, auth.user);
  return fail('지원하지 않는 요청 방식입니다.', 405);
}

export async function onRequest(context) {
  if (!context.env?.DB) return fail('D1 바인딩 DB가 등록되지 않았습니다.', 503);
  try {
    return await route(context);
  } catch (error) {
    console.error('startup tbn records failed:', error instanceof Error ? error.message : 'unknown error');
    return fail('TBN 기록을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.', 500);
  }
}
