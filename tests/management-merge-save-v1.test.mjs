// 맨홀 개폐관리 · Logic 개선 · 작업필요사항: 두 사람이 같이 고쳐도 둘 다 남고, 화면에 있는 칸은 하나도 빠지지 않고 저장된다.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { DatabaseSync } from 'node:sqlite';
import { onRequest as manhole } from '../functions/api/manhole-management.js';
import { onRequestGet as plannedGet, onRequestPut as plannedPut } from '../functions/api/planned-maintenance.js';
import { REVISION_KEEP } from '../functions/_shared/document-revisions-v1.js';

const read = path => fs.readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));
const context = vm.createContext({}); context.globalThis = context; vm.runInContext(read('maintenance/management-merge-v1.js'), context);
const merge3 = options => plain(context.GSManagementMerge.merge3(options));

/* ---------- 합치기 ---------- */
const F = ['a', 'b'];
test('합치기: 서로 다른 줄·칸은 묻지 않고 둘 다 남는다', () => {
  const base = [{ id: '1', a: '가', b: '나' }, { id: '2', a: '', b: '' }];
  const result = merge3({ base, mine: [{ id: '1', a: '내가 고침', b: '나' }, { id: '2', a: '', b: '' }, { id: '9', a: '내 새 줄', b: '' }],
    theirs: [{ id: '1', a: '가', b: '상대가 고침' }, { id: '2', a: '상대', b: '' }, { id: '8', a: '상대 새 줄', b: '' }], fields: F });
  assert.deepEqual(result.rows, [{ id: '1', a: '내가 고침', b: '상대가 고침' }, { id: '2', a: '상대', b: '' }, { id: '9', a: '내 새 줄', b: '' }, { id: '8', a: '상대 새 줄', b: '' }]);
  assert.deepEqual(result.conflicts, []); assert.deepEqual(result.taken.sort(), ['1', '2', '8']);
});
test('합치기: 같은 칸을 다르게 고쳤을 때만 알리고, 같은 값이면 알리지 않는다', () => {
  const base = [{ id: '1', a: '처음', b: '' }];
  const different = merge3({ base, mine: [{ id: '1', a: '나', b: '' }], theirs: [{ id: '1', a: '상대', b: '' }], fields: F });
  assert.equal(different.conflicts.length, 1); assert.equal(different.conflicts[0].field, 'a'); assert.equal(different.rows[0].a, '나');
  const same = merge3({ base, mine: [{ id: '1', a: '같음 ', b: '' }], theirs: [{ id: '1', a: '같음', b: undefined }], fields: F });
  assert.equal(same.conflicts.length, 0, '끝 공백·빈칸 차이는 다른 것으로 보지 않는다');
});
test('합치기: 지운 줄은 상대가 고치지 않았으면 지우고, 고쳤으면 남긴 뒤 알린다', () => {
  const base = [{ id: '1', a: '하나', b: '' }, { id: '2', a: '둘', b: '' }];
  assert.deepEqual(merge3({ base, mine: [{ id: '2', a: '둘', b: '' }], theirs: base, fields: F }).rows.map(row => row.id), ['2']);
  const kept = merge3({ base, mine: [{ id: '2', a: '둘', b: '' }], theirs: [{ id: '1', a: '하나 고침', b: '' }, { id: '2', a: '둘', b: '' }], fields: F });
  assert.deepEqual(kept.rows.map(row => row.id), ['2', '1']); assert.equal(kept.conflicts[0].kind, 'deleted-by-me');
  const other = merge3({ base, mine: [{ id: '1', a: '내가 고침', b: '' }, base[1]], theirs: [base[1]], fields: F });
  assert.equal(other.conflicts[0].kind, 'deleted-by-other'); assert.deepEqual(other.rows.map(row => row.id), ['1', '2']);
  assert.deepEqual(merge3({ base, mine: base, theirs: [base[1]], fields: F }).rows.map(row => row.id), ['2'], '나는 안 고친 줄을 상대가 지웠으면 지워진다');
});

/* ---------- 서버 ---------- */
async function fixture() {
  const sqlite = new DatabaseSync(':memory:');
  const DB = {
    prepare(sql) { return { values: [], bind(...values) { this.values = values; return this; },
      async run() { return { meta: { changes: Number(sqlite.prepare(sql).run(...this.values).changes) } }; },
      async all() { return { results: sqlite.prepare(sql).all(...this.values) }; }, async first() { return sqlite.prepare(sql).get(...this.values) || null; } }; },
    async batch(list) { const out = []; for (const item of list) out.push(await item.run()); return out; }
  };
  sqlite.exec('CREATE TABLE users(employee_no TEXT PRIMARY KEY,name TEXT,role TEXT,is_active INTEGER); CREATE TABLE shift_log_sessions(token_hash TEXT PRIMARY KEY,employee_no TEXT,expires_at TEXT,last_used_at TEXT);');
  for (const [no, name] of [['1', '시험가'], ['2', '시험나']]) {
    sqlite.prepare('INSERT INTO users VALUES(?,?,?,1)').run(no, name, 'user');
    sqlite.prepare('INSERT INTO shift_log_sessions VALUES(?,?,?,NULL)').run(Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('t' + no))).toString('hex'), no, '2099-01-01T00:00:00Z');
  }
  const call = async (handler, method, path, who, body) => {
    const response = await handler({ env: { DB }, request: new Request('https://x.test' + path, { method, headers: { ...(who ? { Authorization: 'Bearer t' + who } : {}), 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }) });
    return { status: response.status, body: await response.json() };
  };
  return { sqlite,
    manhole: (who, version, rows, unit = '1') => call(manhole, 'PUT', '/api/manhole-management', who, { unit, version, content: { rows } }),
    readManhole: (who, unit = '1') => call(manhole, 'GET', '/api/manhole-management?unit=' + unit, who),
    planned: (who, type, version, rows) => call(plannedPut, 'PUT', '/api/planned-maintenance', who, { year: 2027, unit: '1', type, version, rows }),
    readPlanned: (who, type) => call(plannedGet, 'GET', `/api/planned-maintenance?year=2027&unit=1&type=${type}`, who) };
}

test('맨홀: 저장한 적이 없으면 상태를 지어내지 않고, 모르는 상태는 빈칸으로 저장한다', async () => {
  const h = await fixture();
  assert.deepEqual((await h.readManhole('1', '2')).body.content, { rows: [] });
  await h.manhole('1', 0, [{ no: 1, status: 'open' }, { no: 2, status: '' }, { no: 3, status: '이상한 값' }], '2');
  assert.deepEqual((await h.readManhole('1', '2')).body.content.rows.map(row => row.status), ['open', '', '']);
  assert.equal((await h.readManhole(null)).status, 401);
});
test('맨홀: 먼저 저장한 사람이 있으면 덮어쓰지 않고 서버 최신 내용을 같이 돌려준다', async () => {
  const h = await fixture();
  await h.manhole('1', 0, [{ no: 1, status: 'close' }]);
  await h.manhole('1', 1, [{ no: 1, status: 'open', changeDate: '2026-12-25', note: '점검' }]);
  const late = await h.manhole('2', 1, [{ no: 1, status: 'close' }, { no: 2, status: 'open' }]);
  assert.equal(late.status, 409); assert.equal(late.body.current.version, 2); assert.equal(late.body.current.lastModifiedBy, '시험가');
  assert.deepEqual(late.body.current.content.rows, [{ no: 1, status: 'open', changeDate: '2026-12-25', note: '점검' }]);
  const first = await h.manhole('2', 0, [{ no: 1, status: 'close' }]); assert.equal(first.status, 409); assert.equal(first.body.current.version, 2, '처음 저장이라고 보내도 이미 있으면 덮어쓰지 않는다');
});
test('맨홀 · 계획정비: 덮어쓰기 전 내용을 누가 언제 저장했는지와 함께 최근 것만 남긴다', async () => {
  const h = await fixture();
  for (let version = 0; version < REVISION_KEEP + 5; version++) assert.equal((await h.manhole(version % 2 ? '2' : '1', version, [{ no: 1, status: version % 2 ? 'open' : 'close' }])).status, 200);
  const kept = h.sqlite.prepare('SELECT * FROM manhole_management_revisions ORDER BY version').all();
  assert.equal(kept.length, REVISION_KEEP); assert.equal(kept.at(-1).version, REVISION_KEEP + 4); assert.ok(kept.every(row => ['시험가', '시험나'].includes(row.saved_by_name) && row.saved_at && JSON.parse(row.content_json).rows.length === 1));
  await h.planned('1', 'work', 0, [{ id: 'pmv2-work-blr1-1', equipmentName: '처음' }]); await h.planned('2', 'work', 1, []);
  assert.equal(JSON.parse(h.sqlite.prepare('SELECT content_json c FROM planned_maintenance_revisions').get().c).rows[0].equipmentName, '처음', '지운 줄도 이전 내용에 남는다');
});
test('이전 내용 보관이 실패해도 저장은 된다', async () => {
  const h = await fixture(), error = console.error; console.error = () => {};
  try {
    h.sqlite.exec('CREATE VIEW manhole_management_revisions AS SELECT 1 AS x');
    await h.manhole('1', 0, [{ no: 1, status: 'close' }]); assert.equal((await h.manhole('1', 1, [{ no: 1, status: 'open' }])).body.version, 2);
  } finally { console.error = error; }
});

// 화면이 쓰는 시트·칸 목록을 화면 코드에서 그대로 읽는다. 화면에 칸을 새로 넣고 서버에 안 넣으면 여기서 걸린다.
function screenSheets() {
  const source = read('maintenance/planned-maintenance.js'), start = source.indexOf('  const SHEETS = {'), end = source.indexOf('  const state = {');
  assert.ok(start > 0 && end > start);
  return vm.runInNewContext(`(() => { ${source.slice(start, end)}\n return SHEETS; })()`);
}
test('계획정비: 열 개 시트의 모든 칸이 저장하고 다시 불러와도 그대로다', async () => {
  const h = await fixture(), sheets = plain(screenSheets());
  assert.deepEqual([sheets.logic.length, sheets.work.length], [5, 5]);
  for (const type of ['logic', 'work']) {
    const rows = sheets[type].map((sheet, index) => Object.fromEntries([['id', `pmv2-${sheet.key}-${index}`], ...sheet.columns.map(col => [col.field, col.type === 'date' ? '2026-12-25' : col.field === 'category' ? '기계' : `${sheet.name} ${col.field}`])]));
    assert.equal((await h.planned('1', type, 0, rows)).status, 200);
    const saved = (await h.readPlanned('1', type)).body.item.rows;
    rows.forEach((row, index) => { for (const [field, value] of Object.entries(row)) assert.equal(saved[index][field], value, `${sheets[type][index].name} · ${field} 칸이 저장되지 않음`); });
  }
  assert.ok(sheets.logic.find(sheet => sheet.name === 'DCS').columns.some(col => col.field === 'part4') && sheets.logic.find(sheet => sheet.name === 'Aux. BLR').columns.some(col => col.field === 'workContent'));
});
test('계획정비: 409는 언제나 서버 최신 내용을 같이 돌려준다', async () => {
  const h = await fixture(); await h.planned('1', 'logic', 0, [{ id: 'pmv2-logic-dcs-1', equipmentName: 'A', tag: 'T1' }]);
  for (const version of [0, 5]) { const late = await h.planned('2', 'logic', version, []); assert.equal(late.status, 409); assert.equal(late.body.item.version, 1); assert.equal(late.body.item.rows[0].tag, 'T1'); }
});
test('두 화면 모두 합치기 도구를 화면 코드보다 먼저 불러온다', () => {
  for (const [page, script] of [['manhole-management', 'manhole-management.js?v='], ['planned-maintenance', 'planned-maintenance.js?v=']]) {
    const html = read(`maintenance/${page}.html`); assert.ok(html.indexOf('management-merge-v1.js?v=') > 0 && html.indexOf('management-merge-v1.js?v=') < html.indexOf(script), page);
  }
});
