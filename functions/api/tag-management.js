/* 계획정비대비 > Yellow Tag 관리 · Red Tag 관리 API (TAG_MANAGEMENT_V1)

   GET /api/tag-management?color=yellow[&year=2026]   그 색의 BO1 · BO2 · TO 목록. year가 없으면 저장된 가장 최근 연도(없으면 올해)
   PUT /api/tag-management                            {year, color, position, version, rows} 목록 하나를 통째로 저장

   규칙
   - 로그인한 직원만 보기·저장(공유 링크 조회 없음). 저장은 같은 사이트에서 보낸 요청만 받는다.
   - 목록(연도 · 색 · 근무 자리 BO1/BO2/TO)마다 version. 다르면 409와 서버 최신 목록을 돌려주고 덮어쓰지 않는다
     (화면이 칸 단위로 합쳐 다시 저장한다).
   - 덮어쓰기 전 내용을 이력 테이블에 남긴다(목록마다 최근 20번). 이력 기록이 실패해도 저장은 그대로 성공한다.
   - 줄: 발행번호 · TAG NO. · 기기명 및 조작내용 · 사유 · 발행(일자·상태·조작자·책임자·확인) · 회수(일자·상태·조작자·서명·확인) · 비고.
     날짜는 'YYYY-MM-DD' 또는 빈칸, 확인은 true/false, 모르는 칸은 버린다. 내용 없는 줄(번호·확인만)은 저장하지 않는다. 목록마다 최대 1000줄. */
import { authenticateEmployeeRequest } from '../_shared/employee-auth.js';

const LISTS = 'tag_management_lists';
const HISTORY = 'tag_management_revisions';
const HISTORY_KEEP = 20;
const COLORS = ['yellow', 'red'];
const POSITIONS = ['bo1', 'bo2', 'to'];
const MAX_ROWS = 1000;
const MAX_BODY_BYTES = 1048576;
const TEXT_LIMITS = {
  no: 20, tagNo: 80, equipment: 500, reason: 300,
  issueState: 40, issueOperator: 40, issueSupervisor: 40,
  returnState: 40, returnOperator: 40, returnSigner: 40, note: 500
};
const DATE_FIELDS = { issueDate: '발행일자', returnDate: '회수일자' };
const CHECK_FIELDS = ['issueCheck', 'returnCheck'];
const BODY_KEYS = ['year', 'color', 'position', 'version', 'rows'];
const readyDatabases = new WeakSet();

const json = (body, status = 200) => Response.json(body, {
  status,
  headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
});
const fail = (message, status, extra = {}) => json({ ok: false, message, ...extra }, status);
const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const integerIn = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
const cleanText = (value, max) => typeof value === 'string'
  ? value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/\s*[\r\n]+\s*/g, ' ').trim().slice(0, max)
  : (typeof value === 'number' && Number.isFinite(value) ? String(value).slice(0, max) : '');
const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value);
const newId = () => 't' + crypto.randomUUID().replace(/-/g, '').slice(0, 18);

function validDate(value) {
  if (value === '') return true;
  if (typeof value !== 'string' || !/^20\d{2}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

function kstYear() {
  return new Date(Date.now() + 9 * 3600 * 1000).getUTCFullYear();
}

/* 줄 검사·다듬기. 날짜 형식이 틀리면 거절(화면이 먼저 막는다). */
export function normalizeRows(rows) {
  if (!Array.isArray(rows)) return { error: '저장할 줄 목록이 없습니다.' };
  if (rows.length > MAX_ROWS) return { error: `Tag는 목록마다 ${MAX_ROWS}줄까지 저장할 수 있습니다.` };
  const seen = new Set();
  const result = [];
  for (let index = 0; index < rows.length; index++) {
    const source = rows[index];
    if (!isObject(source)) return { error: `${index + 1}번째 줄 형식이 올바르지 않습니다.` };
    let id = validId(source.id) ? source.id : newId();
    if (seen.has(id)) id = newId();
    seen.add(id);
    const row = { id };
    for (const [field, max] of Object.entries(TEXT_LIMITS)) row[field] = cleanText(source[field], max);
    for (const [field, label] of Object.entries(DATE_FIELDS)) {
      const value = source[field] === undefined || source[field] === null ? '' : source[field];
      if (!validDate(value)) return { error: `${index + 1}번째 줄 ${label} 형식이 올바르지 않습니다.` };
      row[field] = value;
    }
    for (const field of CHECK_FIELDS) row[field] = source[field] === true;
    const hasContent = Object.keys(TEXT_LIMITS).some(field => field !== 'no' && row[field] !== '') ||
      Object.keys(DATE_FIELDS).some(field => row[field] !== '');
    if (hasContent) result.push(row);
  }
  return { rows: result };
}

async function ensureTables(db) {
  if (readyDatabases.has(db)) return;
  await db.prepare(`CREATE TABLE IF NOT EXISTS ${LISTS} (
    plan_year INTEGER NOT NULL,
    tag_color TEXT NOT NULL,
    position TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    rows_json TEXT NOT NULL,
    updated_by_id TEXT NOT NULL,
    updated_by_name TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (plan_year, tag_color, position)
  )`).run();
  await db.prepare(`CREATE TABLE IF NOT EXISTS ${HISTORY} (
    plan_year INTEGER NOT NULL,
    tag_color TEXT NOT NULL,
    position TEXT NOT NULL,
    version INTEGER NOT NULL,
    rows_json TEXT NOT NULL,
    saved_by_id TEXT NOT NULL,
    saved_by_name TEXT NOT NULL,
    saved_at TEXT NOT NULL,
    PRIMARY KEY (plan_year, tag_color, position, version)
  )`).run();
  readyDatabases.add(db);
}

function itemOf(row, position) {
  let rows = [];
  if (row) {
    try {
      const parsed = JSON.parse(row.rows_json);
      rows = Array.isArray(parsed) ? parsed : [];
    } catch {
      rows = [];
    }
  }
  return {
    position,
    version: row ? Number(row.version) : 0,
    rows,
    updatedAt: row ? row.updated_at : '',
    updatedByName: row ? row.updated_by_name : ''
  };
}

const findList = (db, year, color, position) => db.prepare(
  `SELECT * FROM ${LISTS} WHERE plan_year = ? AND tag_color = ? AND position = ? LIMIT 1`
).bind(year, color, position).first();

async function userName(db, employeeNo) {
  const row = await db.prepare('SELECT name FROM users WHERE employee_no = ? LIMIT 1').bind(employeeNo).first();
  return String(row?.name || '').trim() || employeeNo;
}

/* 덮어쓰기 전 내용을 이력에 남긴다(같은 version은 한 번만, 목록마다 최근 HISTORY_KEEP번). 실패해도 저장은 계속. */
async function recordRevision(db, year, color, position) {
  try {
    await db.prepare(`INSERT OR IGNORE INTO ${HISTORY}(plan_year, tag_color, position, version, rows_json, saved_by_id, saved_by_name, saved_at)
      SELECT plan_year, tag_color, position, version, rows_json, updated_by_id, updated_by_name, updated_at FROM ${LISTS}
      WHERE plan_year = ? AND tag_color = ? AND position = ?`).bind(year, color, position).run();
    await db.prepare(`DELETE FROM ${HISTORY} WHERE plan_year = ? AND tag_color = ? AND position = ? AND version NOT IN
      (SELECT version FROM ${HISTORY} WHERE plan_year = ? AND tag_color = ? AND position = ? ORDER BY version DESC LIMIT ${HISTORY_KEEP})`)
      .bind(year, color, position, year, color, position).run();
  } catch (error) {
    console.error('tag history failed:', error instanceof Error ? error.message : 'unknown error');
  }
}

async function handleGet(context) {
  const db = context.env.DB;
  await ensureTables(db);
  const params = new URL(context.request.url).searchParams;
  const color = params.get('color');
  if (!COLORS.includes(color)) return fail('Tag 색(Yellow/Red)을 확인해 주세요.', 400);
  const yearList = await db.prepare(`SELECT DISTINCT plan_year AS year FROM ${LISTS} ORDER BY plan_year`).all();
  const years = (yearList?.results || []).map(row => Number(row.year)).filter(year => integerIn(year, 2000, 2099));
  let year;
  if (params.has('year')) {
    year = Number(params.get('year'));
    if (!integerIn(year, 2000, 2099)) return fail('연도를 확인해 주세요.', 400);
  } else {
    year = years.length ? years[years.length - 1] : kstYear();
  }
  const found = await db.prepare(`SELECT * FROM ${LISTS} WHERE plan_year = ? AND tag_color = ?`).bind(year, color).all();
  const byPosition = new Map((found?.results || []).map(row => [row.position, row]));
  const items = Object.fromEntries(POSITIONS.map(position => [position, itemOf(byPosition.get(position), position)]));
  return json({ ok: true, year, color, years, items, permissions: { canWrite: true } });
}

function writeGuard(request) {
  const origin = request.headers.get('Origin');
  if (origin && origin !== new URL(request.url).origin) return fail('같은 업무일지 화면에서 저장해 주세요.', 403);
  return null;
}

async function readBody(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type') || '')) return { error: fail('JSON 형식으로 보내 주세요.', 415) };
  if (Number(request.headers.get('Content-Length') || 0) > MAX_BODY_BYTES) return { error: fail('저장 내용이 너무 큽니다.', 413) };
  const raw = await request.text();
  if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) return { error: fail('저장 내용이 너무 큽니다.', 413) };
  try {
    return { body: JSON.parse(raw) };
  } catch {
    return { error: fail('저장 요청 형식이 올바르지 않습니다.', 400) };
  }
}

async function conflict(db, year, color, position) {
  const latest = await findList(db, year, color, position);
  return fail(`${latest?.updated_by_name || '다른 분'}님이 먼저 저장한 내용이 있습니다.`, 409,
    { code: 'VERSION_CONFLICT', item: itemOf(latest, position) });
}

async function handlePut(context, user) {
  const guard = writeGuard(context.request);
  if (guard) return guard;
  const { body, error } = await readBody(context.request);
  if (error) return error;
  if (!isObject(body) || Object.keys(body).some(key => !BODY_KEYS.includes(key)) ||
      !integerIn(body.year, 2000, 2099) || !COLORS.includes(body.color) || !POSITIONS.includes(body.position) ||
      !integerIn(body.version, 0, 1e9)) {
    return fail('저장 정보(연도 · 색 · 근무 자리 · 버전)를 확인해 주세요.', 400);
  }
  const normalized = normalizeRows(body.rows);
  if (normalized.error) return fail(normalized.error, 400);
  const rowsJson = JSON.stringify(normalized.rows);
  if (new TextEncoder().encode(rowsJson).length > MAX_BODY_BYTES) return fail('저장 내용이 너무 큽니다.', 413);
  const db = context.env.DB;
  await ensureTables(db);
  const { year, color, position, version } = body;
  const current = await findList(db, year, color, position);
  if ((current ? Number(current.version) : 0) !== version) return conflict(db, year, color, position);
  const name = await userName(db, user.employeeNo);
  const at = new Date().toISOString();
  let result;
  if (current) {
    await recordRevision(db, year, color, position);
    result = await db.prepare(`UPDATE ${LISTS} SET version = version + 1, rows_json = ?, updated_by_id = ?, updated_by_name = ?, updated_at = ?
      WHERE plan_year = ? AND tag_color = ? AND position = ? AND version = ?`)
      .bind(rowsJson, user.employeeNo, name, at, year, color, position, version).run();
  } else {
    result = await db.prepare(`INSERT OR IGNORE INTO ${LISTS}(plan_year, tag_color, position, version, rows_json, updated_by_id, updated_by_name, updated_at)
      VALUES (?, ?, ?, 1, ?, ?, ?, ?)`).bind(year, color, position, rowsJson, user.employeeNo, name, at).run();
  }
  if (Number(result?.meta?.changes) !== 1) return conflict(db, year, color, position);
  const saved = await findList(db, year, color, position);
  if (!saved || Number(saved.version) !== version + 1) return fail('저장 완료를 확인하지 못했습니다.', 500);
  return json({ ok: true, item: itemOf(saved, position) });
}

async function route(context) {
  const auth = await authenticateEmployeeRequest(context);
  if (auth.error) return auth.error;
  const method = context.request.method;
  if (method === 'GET') return handleGet(context);
  if (method === 'PUT') return handlePut(context, auth.user);
  return fail('지원하지 않는 요청 방식입니다.', 405);
}

export async function onRequest(context) {
  if (!context.env?.DB) return fail('D1 바인딩 DB가 등록되지 않았습니다.', 503);
  try {
    return await route(context);
  } catch (error) {
    console.error('tag management failed:', error instanceof Error ? error.message : 'unknown error');
    return fail('Tag 목록을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.', 500);
  }
}
