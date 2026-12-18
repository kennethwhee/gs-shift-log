/* 효율팀 기동/정지 절차서 수정 API (STARTUP_PROCEDURE_EDIT_V1, 2026-12-18)

   GET /api/startup-procedures                        탭마다 지금 저장본(수정한 적 없는 탭은 빠짐 = 원본 그대로)
   GET /api/startup-procedures?doc=cold&history=1     수정 이력(새것부터, 내용 없이)
   GET /api/startup-procedures?doc=cold&revision=N    그 버전 내용(바뀐 부분 비교·되돌리기용)
   PUT /api/startup-procedures?doc=cold               {content, expectedRevision, reason, changes, restoredFrom?, requestId} 새 버전 저장

   규칙
   - 탭(doc): cold · hot · shutdown(엑셀 절차) · upset(비정상 운전, 매뉴얼 6장 번역).
   - 로그인한 직원 누구나 보기·수정, 저장하면 바로 반영(12-18 사용자 결정). 저장은 같은 사이트의 PC 화면 요청만 받는다.
   - 저장할 때마다 새 버전(1, 2, 3 …) 한 줄 — 내용 전체, 누가·언제·수정 사유·바뀐 단계. 버전은 지우지 않는다.
     버전 0 = 원본(엑셀·번역, 화면 코드의 데이터 파일). 서버에는 없다.
   - expectedRevision(화면이 보고 있던 버전)이 최신이 아니면 409와 최신 정보를 돌려주고 저장하지 않는다.
     두 사람이 같은 번호를 동시에 만들려 해도 기본키(doc_key, revision)로 하나만 들어간다.
   - 같은 requestId를 다시 보내면 같은 결과(중복 저장 없음).
   - 되돌리기 = 그 버전 내용으로 새 버전을 저장(restoredFrom 기록) → 되돌린 것도 이력에 남는다.
   - 테이블은 DB 연결마다 처음 한 번만 만든다(기존 테이블은 건드리지 않음). */
import { authenticateEmployeeRequest } from '../_shared/employee-auth.js';

const TABLE = 'startup_procedure_revisions';
const DOCS = ['cold', 'hot', 'shutdown', 'upset'];
const PROC_DOCS = ['cold', 'hot', 'shutdown'];
const MAX_BODY_BYTES = 524288;
const MAX_CONTENT_BYTES = 393216;
const MAX_HISTORY = 500;
const readyDatabases = new WeakSet();

const json = (body, status = 200) => Response.json(body, {
  status,
  headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
});
const fail = (message, status, extra = {}) => json({ ok: false, message, ...extra }, status);
const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const integerIn = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;

/* 글자 정리: 제어 문자 빼고 앞뒤 빈칸 정리. 한 줄 칸은 줄바꿈을 빈칸으로, 여러 줄 칸(점검 항목 등)은 줄바꿈 유지.
   형식이 틀리면(문자열 아님·너무 김) null → 저장 거절 */
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
function line(value, max) {
  if (typeof value !== 'string') return null;
  const text = value.replace(CONTROL, '').replace(/\r\n?|\n/g, ' ').trim();
  return text.length > max ? null : text;
}
function lines(value, max) {
  if (typeof value !== 'string') return null;
  const text = value.replace(/\r\n?/g, '\n').replace(CONTROL, '').split('\n').map(part => part.replace(/\s+$/, '')).join('\n').replace(/^\n+|\n+$/g, '').trim();
  return text.length > max ? null : text;
}
/* 글 목록: 빈 줄은 뺀다. 하나라도 형식이 틀리면 null */
function textList(value, { max = 1000, count = 60, multi = false, optional = true } = {}) {
  if (value === undefined && optional) return [];
  if (!Array.isArray(value) || value.length > count) return null;
  const out = [];
  for (const item of value) {
    const text = multi ? lines(item, max) : line(item, max);
    if (text === null) return null;
    if (text) out.push(text);
  }
  return out;
}
const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(value);

/* ---------- 엑셀 절차(cold · hot · shutdown) ---------- */
function normalizeTable(block) {
  const keys = Object.keys(block);
  if (keys.some(key => !['k', 'cap', 'head', 'rows'].includes(key))) return null;
  const cap = block.cap === undefined ? '' : line(block.cap, 200);
  if (cap === null || !Array.isArray(block.head) || block.head.length < 1 || block.head.length > 4) return null;
  const head = [];
  for (const row of block.head) {
    if (!Array.isArray(row) || row.length < 1 || row.length > 20) return null;
    const cells = [];
    for (const cell of row) {
      if (!Array.isArray(cell) || cell.length !== 3) return null;
      const text = line(cell[0], 200);
      if (text === null || !integerIn(cell[1], 1, 20) || !integerIn(cell[2], 1, 4)) return null;
      cells.push([text, cell[1], cell[2]]);
    }
    head.push(cells);
  }
  if (!Array.isArray(block.rows) || block.rows.length > 60) return null;
  const rows = [];
  for (const row of block.rows) {
    if (!Array.isArray(row) || row.length < 1 || row.length > 20) return null;
    const cells = row.map(cell => line(cell, 300));
    if (cells.some(cell => cell === null)) return null;
    rows.push(cells);
  }
  return { k: 'table', ...(cap ? { cap } : {}), head, rows };
}
function normalizeBlock(block) {
  if (!isObject(block)) return null;
  if (block.k === 'table') return normalizeTable(block);
  if (!['item', 'note'].includes(block.k) || Object.keys(block).some(key => !['k', 't', 's'].includes(key))) return null;
  const t = lines(block.t, 3000);
  const s = textList(block.s, { max: 1000, count: 40, multi: true });
  if (t === null || s === null) return null;
  if (!t && !s.length) return undefined; // 빈 항목은 뺀다
  return { k: block.k, t, ...(s.length ? { s } : {}) };
}
function normalizeStep(step) {
  if (!isObject(step) || Object.keys(step).some(key => !['id', 'min', 'no', 'name', 'sub', 'data', 'blocks', 'pre'].includes(key))) return null;
  if (!validId(step.id)) return null;
  const min = step.min === null || step.min === undefined ? null : step.min;
  if (min !== null && !integerIn(min, -100000, 100000)) return null;
  const no = step.no === undefined ? '' : line(step.no, 12);
  const name = line(step.name, 300);
  const sub = textList(step.sub, { max: 300, count: 40 });
  if (no === null || name === null || sub === null) return null;
  const data = [];
  if (step.data !== undefined) {
    if (!Array.isArray(step.data) || step.data.length > 80) return null;
    for (const row of step.data) {
      if (!Array.isArray(row) || row.length < 1 || row.length > 2) return null;
      const cells = row.map(cell => line(cell, 300));
      if (cells.some(cell => cell === null)) return null;
      if (cells.every(cell => !cell)) continue; // 빈 줄은 뺀다
      data.push(cells);
    }
  }
  if (!Array.isArray(step.blocks) || step.blocks.length > 100) return null;
  const blocks = [];
  for (const raw of step.blocks) {
    const block = normalizeBlock(raw);
    if (block === null) return null;
    if (block) blocks.push(block);
  }
  if (step.pre !== undefined && step.pre !== true) return null;
  if (!name && !no) return null; // 이름 없는 단계는 받지 않음
  return {
    id: step.id, min: step.pre ? null : min, no, name,
    ...(sub.length ? { sub } : {}), ...(data.length ? { data } : {}), blocks,
    ...(step.pre ? { pre: true } : {})
  };
}
export function normalizeProcedureContent(content) {
  if (!isObject(content) || Object.keys(content).some(key => !['note', 'steps'].includes(key))) return null;
  const note = textList(content.note, { max: 500, count: 10 });
  if (note === null || !Array.isArray(content.steps) || content.steps.length < 1 || content.steps.length > 200) return null;
  const ids = new Set();
  const steps = [];
  for (const raw of content.steps) {
    const step = normalizeStep(raw);
    if (!step || ids.has(step.id)) return null;
    ids.add(step.id);
    steps.push(step);
  }
  return { note, steps };
}

/* ---------- 비정상 운전(upset) ---------- */
function normalizeUpsetBlock(block) {
  if (!isObject(block)) return null;
  const keys = Object.keys(block);
  if (block.k === 'p') {
    if (keys.some(key => !['k', 't'].includes(key))) return null;
    const t = lines(block.t, 3000);
    return t === null ? null : t ? { k: 'p', t } : undefined;
  }
  if (block.k === 'h') {
    if (keys.some(key => !['k', 't', 'en'].includes(key))) return null;
    const t = line(block.t, 200), en = block.en === undefined ? '' : line(block.en, 200);
    return t === null || en === null ? null : t ? { k: 'h', t, ...(en ? { en } : {}) } : undefined;
  }
  if (block.k === 'ul') {
    if (keys.some(key => !['k', 'items'].includes(key))) return null;
    const items = textList(block.items, { max: 2000, count: 60, multi: true, optional: false });
    return items === null ? null : items.length ? { k: 'ul', items } : undefined;
  }
  if (block.k === 'lists') {
    if (keys.some(key => !['k', 'lists'].includes(key)) || !Array.isArray(block.lists) || block.lists.length > 6) return null;
    const lists = [];
    for (const list of block.lists) {
      if (!isObject(list) || Object.keys(list).some(key => !['head', 'items'].includes(key))) return null;
      const head = line(list.head, 200), items = textList(list.items, { max: 1000, count: 60, multi: true, optional: false });
      if (head === null || items === null) return null;
      if (head || items.length) lists.push({ head, items });
    }
    return lists.length ? { k: 'lists', lists } : undefined;
  }
  return null;
}
function normalizeSection(section) {
  if (!isObject(section) || Object.keys(section).some(key => !['id', 'no', 'title', 'en', 'group', 'body', 'symptoms', 'actions'].includes(key))) return null;
  if (!validId(section.id)) return null;
  const no = section.no === undefined ? '' : line(section.no, 20);
  const title = line(section.title, 300);
  const en = section.en === undefined ? '' : line(section.en, 300);
  if (no === null || title === null || en === null || (!title && !no)) return null;
  if (section.group !== undefined && section.group !== true) return null;
  let body = [];
  if (section.body !== undefined) {
    if (!Array.isArray(section.body) || section.body.length > 60) return null;
    for (const raw of section.body) {
      const block = normalizeUpsetBlock(raw);
      if (block === null) return null;
      if (block) body.push(block);
    }
  }
  let symptoms = null;
  if (section.symptoms !== undefined) {
    if (!isObject(section.symptoms) || Object.keys(section.symptoms).some(key => !['head', 'items'].includes(key))) return null;
    const head = section.symptoms.head === undefined ? '' : line(section.symptoms.head, 300);
    const items = textList(section.symptoms.items, { max: 2000, count: 60, multi: true });
    if (head === null || items === null) return null;
    symptoms = { head, items };
  }
  let actions = null;
  if (section.actions !== undefined) {
    actions = textList(section.actions, { max: 2000, count: 60, multi: true, optional: false });
    if (actions === null) return null;
  }
  return {
    id: section.id, no, title, ...(en ? { en } : {}), ...(section.group ? { group: true } : {}),
    ...(body.length ? { body } : {}),
    ...(symptoms || actions ? { symptoms: symptoms || { head: '', items: [] }, actions: actions || [] } : {})
  };
}
export function normalizeUpsetContent(content) {
  if (!isObject(content) || Object.keys(content).some(key => !['notes', 'sections'].includes(key))) return null;
  const notes = textList(content.notes, { max: 1000, count: 30 });
  if (notes === null || !Array.isArray(content.sections) || content.sections.length < 1 || content.sections.length > 100) return null;
  const ids = new Set();
  const sections = [];
  for (const raw of content.sections) {
    const section = normalizeSection(raw);
    if (!section || ids.has(section.id)) return null;
    ids.add(section.id);
    sections.push(section);
  }
  return { notes, sections };
}
export const normalizeContent = (doc, content) => PROC_DOCS.includes(doc) ? normalizeProcedureContent(content) : normalizeUpsetContent(content);

/* 바뀐 단계 요약(화면이 계산해 보냄, 이력 목록에 보이는 용도): [{id, name, type}] */
function normalizeChanges(value) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 300) return null;
  const out = [];
  for (const item of value) {
    if (!isObject(item) || !validId(item.id) || !['edit', 'add', 'remove', 'move'].includes(item.type)) return null;
    const name = line(item.name ?? '', 160);
    if (name === null) return null;
    out.push({ id: item.id, name, type: item.type });
  }
  return out;
}

async function ensureTable(db) {
  if (readyDatabases.has(db)) return;
  await db.prepare(`CREATE TABLE IF NOT EXISTS ${TABLE} (
    doc_key TEXT NOT NULL,
    revision INTEGER NOT NULL,
    content_json TEXT NOT NULL,
    reason TEXT NOT NULL,
    changes_json TEXT NOT NULL DEFAULT '[]',
    restored_from INTEGER,
    request_id TEXT NOT NULL UNIQUE,
    saved_by_id TEXT NOT NULL,
    saved_by_name TEXT NOT NULL,
    saved_at TEXT NOT NULL,
    PRIMARY KEY (doc_key, revision)
  )`).run();
  readyDatabases.add(db);
}
async function userName(db, employeeNo) {
  const row = await db.prepare('SELECT name FROM users WHERE employee_no = ? LIMIT 1').bind(employeeNo).first();
  return String(row?.name || '').trim() || employeeNo;
}
const validRequestId = value => typeof value === 'string' && /^[A-Za-z0-9-]{16,64}$/.test(value);
function parseJson(text, fallback) {
  try { return JSON.parse(text); } catch { return fallback; }
}
const meta = row => ({
  revision: Number(row.revision), savedByName: row.saved_by_name, savedAt: row.saved_at, reason: row.reason,
  restoredFrom: row.restored_from === null || row.restored_from === undefined ? null : Number(row.restored_from)
});
function full(row) {
  const content = normalizeContent(row.doc_key, parseJson(row.content_json, null));
  return content ? { doc: row.doc_key, ...meta(row), changes: parseJson(row.changes_json, []), content } : null;
}
const latestRow = (db, doc) => db.prepare(`SELECT * FROM ${TABLE} WHERE doc_key = ? ORDER BY revision DESC LIMIT 1`).bind(doc).first();

function writeGuard(request) {
  const origin = request.headers.get('Origin');
  if (origin && origin !== new URL(request.url).origin) return fail('같은 업무일지 화면에서 저장해 주세요.', 403);
  if (request.headers.get('X-ShiftLog-Client') !== 'desktop' || /Android|iPhone|iPad|iPod|Mobile/i.test(request.headers.get('User-Agent') || '')) {
    return fail('절차서 수정은 PC 화면에서 할 수 있습니다.', 403);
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

async function handleGet(context) {
  const db = context.env.DB;
  await ensureTable(db);
  const params = new URL(context.request.url).searchParams;
  if (!params.has('doc')) {
    // 탭마다 최신 버전 하나씩
    const result = await db.prepare(`SELECT r.* FROM ${TABLE} r
      INNER JOIN (SELECT doc_key, MAX(revision) AS revision FROM ${TABLE} GROUP BY doc_key) m
        ON m.doc_key = r.doc_key AND m.revision = r.revision`).all();
    const docs = {};
    for (const row of result?.results || []) {
      if (!DOCS.includes(row.doc_key)) continue;
      const item = full(row);
      if (item) docs[row.doc_key] = item;
    }
    return json({ ok: true, docs });
  }
  const doc = params.get('doc');
  if (!DOCS.includes(doc)) return fail('절차서 탭을 확인해 주세요.', 400);
  if (params.has('history')) {
    const result = await db.prepare(`SELECT doc_key, revision, reason, changes_json, restored_from, saved_by_name, saved_at
      FROM ${TABLE} WHERE doc_key = ? ORDER BY revision DESC LIMIT ${MAX_HISTORY}`).bind(doc).all();
    const items = (result?.results || []).map(row => ({ ...meta(row), changes: parseJson(row.changes_json, []) }));
    return json({ ok: true, doc, revision: items[0]?.revision || 0, items });
  }
  if (params.has('revision')) {
    const revision = Number(params.get('revision'));
    if (!integerIn(revision, 1, 1e9)) return fail('버전 번호를 확인해 주세요.', 400);
    const row = await db.prepare(`SELECT * FROM ${TABLE} WHERE doc_key = ? AND revision = ? LIMIT 1`).bind(doc, revision).first();
    if (!row) return fail('그 버전을 찾을 수 없습니다.', 404);
    const item = full(row);
    if (!item) return fail('저장된 버전 형식을 읽지 못했습니다.', 500);
    return json({ ok: true, item });
  }
  const row = await latestRow(db, doc);
  return json({ ok: true, item: row ? full(row) : null });
}

async function handlePut(context, user) {
  const guard = writeGuard(context.request);
  if (guard) return guard;
  const doc = new URL(context.request.url).searchParams.get('doc');
  if (!DOCS.includes(doc)) return fail('절차서 탭을 확인해 주세요.', 400);
  const { body, error } = await readBody(context.request);
  if (error) return error;
  if (!isObject(body) || Object.keys(body).some(key => !['content', 'expectedRevision', 'reason', 'changes', 'restoredFrom', 'requestId'].includes(key)) ||
      !integerIn(body.expectedRevision, 0, 1e9) || !validRequestId(body.requestId)) return fail('저장 정보를 확인해 주세요.', 400);
  const reason = line(body.reason, 300);
  if (!reason) return fail('수정 사유를 적어 주세요.', 400);
  const restoredFrom = body.restoredFrom === undefined || body.restoredFrom === null ? null : body.restoredFrom;
  if (restoredFrom !== null && !integerIn(restoredFrom, 0, body.expectedRevision)) return fail('되돌릴 버전 번호를 확인해 주세요.', 400);
  const changes = normalizeChanges(body.changes);
  if (changes === null) return fail('바뀐 단계 정보를 확인해 주세요.', 400);
  const content = normalizeContent(doc, body.content);
  if (!content) return fail('절차서 내용 형식을 확인해 주세요. 이름 없는 단계나 너무 긴 글이 있을 수 있습니다.', 400);
  const text = JSON.stringify(content);
  if (new TextEncoder().encode(text).length > MAX_CONTENT_BYTES) return fail('절차서 내용이 너무 큽니다.', 413);
  const db = context.env.DB;
  await ensureTable(db);
  const name = await userName(db, user.employeeNo);

  // 같은 요청을 다시 보낸 경우: 처음 저장한 결과 그대로
  const repeated = await db.prepare(`SELECT * FROM ${TABLE} WHERE request_id = ? LIMIT 1`).bind(body.requestId).first();
  if (repeated) {
    if (repeated.doc_key !== doc || repeated.saved_by_id !== user.employeeNo || repeated.content_json !== text) {
      return fail('이미 처리된 저장 요청과 내용이 다릅니다. 화면을 새로 고친 뒤 다시 저장해 주세요.', 409, { code: 'REQUEST_REUSED' });
    }
    return json({ ok: true, repeated: true, item: full(repeated) });
  }
  const latest = await latestRow(db, doc);
  const current = latest ? Number(latest.revision) : 0;
  const conflict = () => fail(latest
    ? `${latest.saved_by_name}님이 먼저 저장한 버전(v${current})이 있습니다. 최신 내용을 불러온 뒤 다시 고쳐 주세요.`
    : '다른 사람이 먼저 저장했습니다. 최신 내용을 불러온 뒤 다시 고쳐 주세요.', 409, { code: 'REVISION_CONFLICT', latest: latest ? meta(latest) : null });
  if (body.expectedRevision !== current) return conflict();
  if (latest && latest.content_json === text) return fail('지금 버전과 바뀐 내용이 없습니다.', 400, { code: 'NO_CHANGE' });
  const at = new Date().toISOString();
  try {
    await db.prepare(`INSERT INTO ${TABLE}(doc_key, revision, content_json, reason, changes_json, restored_from, request_id, saved_by_id, saved_by_name, saved_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(doc, current + 1, text, reason, JSON.stringify(changes), restoredFrom, body.requestId, user.employeeNo, name, at).run();
  } catch (error) {
    // 같은 번호를 다른 사람이 먼저 만든 경우(기본키) 또는 같은 요청 번호가 겹친 경우
    if (/UNIQUE|PRIMARY|constraint/i.test(error instanceof Error ? error.message : '')) {
      const now = await latestRow(db, doc);
      return fail(now ? `${now.saved_by_name}님이 방금 저장했습니다(v${now.revision}). 최신 내용을 불러온 뒤 다시 고쳐 주세요.` : '저장이 겹쳤습니다. 다시 시도해 주세요.',
        409, { code: 'REVISION_CONFLICT', latest: now ? meta(now) : null });
    }
    throw error;
  }
  const saved = await db.prepare(`SELECT * FROM ${TABLE} WHERE doc_key = ? AND revision = ? LIMIT 1`).bind(doc, current + 1).first();
  return json({ ok: true, item: full(saved) }, current ? 200 : 201);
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
    console.error('startup procedures failed:', error instanceof Error ? error.message : 'unknown error');
    return fail('절차서 수정 내용을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.', 500);
  }
}
