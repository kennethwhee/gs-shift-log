// 효율팀 > 기동/정지 > 절차서 내용 수정 (PROCEDURE_EDIT_V1, 2026-12-18): 저장 API · 버전 이력 · 되돌리기 · 바뀐 부분 비교 · 화면 연결
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { DatabaseSync } from 'node:sqlite';
import { onRequest, normalizeContent } from '../functions/api/startup-procedures.js';

const root = new URL('../', import.meta.url);
const read = path => fs.readFileSync(new URL(path, root), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));

function createD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`CREATE TABLE users (employee_no TEXT PRIMARY KEY, name TEXT, role TEXT, is_active INTEGER);
    CREATE TABLE employees (employee_no TEXT PRIMARY KEY, default_role TEXT);
    CREATE TABLE shift_log_sessions (token_hash TEXT PRIMARY KEY, employee_no TEXT, expires_at TEXT, last_used_at TEXT);`);
  return {
    sqlite,
    prepare(sql) {
      let args = [];
      const statement = {
        bind(...values) { args = values; return statement; },
        async first() { const row = sqlite.prepare(sql).get(...args); return row ? { ...row } : null; },
        async all() { return { results: sqlite.prepare(sql).all(...args).map(row => ({ ...row })) }; },
        async run() { const info = sqlite.prepare(sql).run(...args); return { meta: { changes: Number(info.changes) } }; }
      };
      return statement;
    }
  };
}
async function addUser(db, employeeNo, name, token) {
  db.sqlite.prepare('INSERT INTO users VALUES (?,?,?,1)').run(employeeNo, name, 'user');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  const hash = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
  db.sqlite.prepare('INSERT INTO shift_log_sessions VALUES (?,?,?,?)').run(hash, employeeNo, new Date(Date.now() + 3600000).toISOString(), '');
}
async function setup() {
  const db = createD1();
  await addUser(db, '1001', '이휘근', 'token-a');
  await addUser(db, '1002', '김효율', 'token-b');
  return db;
}
const BASE = 'https://gs-shift-log.pages.dev/api/startup-procedures';
async function call(db, { method = 'GET', query = '', token = 'token-a', body, headers = {} } = {}) {
  const init = { method, headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers } };
  if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers = { 'Content-Type': 'application/json', 'X-ShiftLog-Client': 'desktop', ...init.headers };
  }
  const response = await onRequest({ request: new Request(BASE + query, init), env: { DB: db } });
  return { status: response.status, payload: await response.json() };
}
let sequence = 0;
const rid = () => 'edit-' + String(++sequence).padStart(4, '0') + '-0000-0000-0000';

/* 화면 스크립트(데이터 · 보기 · 수정)를 vm에서 실행: 원본 내용과 수정 모듈 계산 함수 */
function loadScreen() {
  const sandbox = { document: { readyState: 'complete', getElementById: () => null, querySelector: () => null } };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  for (const file of ['startup-procedure-data.js', 'startup-upsets-data.js', 'startup-procedure.js', 'startup-procedure-edit.js']) vm.runInContext(read(`efficiency/${file}`), sandbox);
  const calc = sandbox.GSStartupProcedureEdit.calc;
  const original = key => plain(calc.originalContent(key, key === 'upset' ? sandbox.GSStartupUpsetData : sandbox.GSStartupProcedureData.procedures[key]));
  return { calc, original, view: sandbox.GSStartupProcedure };
}
const coldEdit = original => {
  const content = plain(original);
  content.steps[0].name = '  보일러 수질 개선 (충배수 2회)  ';
  content.steps[0].blocks[1].t = content.steps[0].blocks[1].t.replace('100mm', '150mm') + '   \n\n';
  content.steps[2].sub.push('   ', '');
  content.steps[2].data = [['ID Fan Inlet Vane', '100 %'], ['', '']];
  content.steps.splice(3, 0, { id: 'cold-nabc123', min: -45, no: '', name: 'Seal Pot Blower 사전 점검', blocks: [{ k: 'item', t: '1) Inlet Damper 개도 확인', s: ['', '- 현장 확인'] }, { k: 'note', t: '' }] });
  return content;
};

test('procedure edit API: signed-in staff only; saving is from the same site on a PC', async () => {
  const db = await setup();
  assert.equal((await call(db, { token: '' })).status, 401);
  const empty = await call(db);
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.payload.docs, {}, 'nothing saved yet → every tab shows the original');
  const { original } = loadScreen();
  const body = { content: original('hot'), expectedRevision: 0, reason: '테스트', requestId: rid() };
  assert.equal((await call(db, { method: 'PUT', query: '?doc=hot', body, headers: { 'X-ShiftLog-Client': 'mobile' } })).status, 403);
  assert.equal((await call(db, { method: 'PUT', query: '?doc=hot', body, headers: { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148' } })).status, 403);
  assert.equal((await call(db, { method: 'PUT', query: '?doc=hot', body, headers: { Origin: 'https://evil.example' } })).status, 403);
  assert.equal((await call(db, { method: 'PUT', query: '?doc=warm', body })).status, 400, 'only cold · hot · shutdown · upset');
  assert.equal((await call(db, { method: 'DELETE', query: '?doc=hot' })).status, 405, 'versions are never deleted');
});

test('saving makes a new version with who, when, why and which steps — content is tidied the same way as the screen', async () => {
  const db = await setup();
  const { calc, original } = loadScreen();
  const content = coldEdit(original('cold'));
  const items = calc.diffDocs('cold', original('cold'), calc.normalizeDoc('cold', content));
  const saved = await call(db, { method: 'PUT', query: '?doc=cold', body: { content, expectedRevision: 0, reason: ' Drum Level 150mm ', changes: plain(calc.changeList(items)), requestId: rid() } });
  assert.equal(saved.status, 201);
  const item = saved.payload.item;
  assert.equal(item.revision, 1);
  assert.equal(item.savedByName, '이휘근');
  assert.equal(item.reason, 'Drum Level 150mm');
  assert.equal(item.restoredFrom, null);
  assert.deepEqual(item.changes.map(change => change.type), ['edit', 'edit', 'add']);
  assert.equal(item.content.steps[0].name, '보일러 수질 개선 (충배수 2회)', 'trimmed');
  assert.match(item.content.steps[0].blocks[1].t, /150mm[^\n]*\n보일러 배수[\s\S]*가능 시\)$/, 'trailing blank lines dropped, inner line break kept');
  assert.deepEqual(item.content.steps[2].data, [['ID Fan Inlet Vane', '100 %']], 'empty data rows dropped');
  assert.equal(item.content.steps[2].sub.length, 5, 'empty lines dropped');
  assert.deepEqual(item.content.steps[3].blocks, [{ k: 'item', t: '1) Inlet Damper 개도 확인', s: ['- 현장 확인'] }], 'empty note dropped');
  // 화면의 정리 규칙 = 서버의 정리 규칙(바뀐 곳 계산이 어긋나지 않게)
  assert.deepEqual(plain(calc.normalizeDoc('cold', content)), item.content);
  const all = await call(db, { token: 'token-b' });
  assert.equal(all.payload.docs.cold.revision, 1);
  assert.deepEqual(all.payload.docs.cold.content, item.content);
  assert.equal(all.payload.docs.hot, undefined);
});

test('a stale version is refused (409) instead of overwriting; the same request is saved once; empty reasons and no-change saves are refused', async () => {
  const db = await setup();
  const { original } = loadScreen();
  const first = original('shutdown');
  first.steps[0].name += ' (1)';
  const id = rid();
  const a = await call(db, { method: 'PUT', query: '?doc=shutdown', body: { content: first, expectedRevision: 0, reason: '첫 수정', requestId: id } });
  assert.equal(a.status, 201);
  const again = await call(db, { method: 'PUT', query: '?doc=shutdown', body: { content: first, expectedRevision: 0, reason: '첫 수정', requestId: id } });
  assert.equal(again.status, 200);
  assert.equal(again.payload.repeated, true);
  assert.equal(again.payload.item.revision, 1);
  const reused = await call(db, { method: 'PUT', query: '?doc=shutdown', body: { content: original('shutdown'), expectedRevision: 0, reason: '다른 내용', requestId: id } });
  assert.equal(reused.status, 409);
  assert.equal(reused.payload.code, 'REQUEST_REUSED');
  const second = plain(first);
  second.steps[1].name += ' (김효율)';
  const stale = await call(db, { token: 'token-b', method: 'PUT', query: '?doc=shutdown', body: { content: second, expectedRevision: 0, reason: '늦은 저장', requestId: rid() } });
  assert.equal(stale.status, 409);
  assert.equal(stale.payload.code, 'REVISION_CONFLICT');
  assert.equal(stale.payload.latest.revision, 1);
  assert.equal(stale.payload.latest.savedByName, '이휘근');
  assert.match(stale.payload.message, /이휘근님이 먼저 저장한 버전\(v1\)/);
  assert.equal((await call(db, { method: 'PUT', query: '?doc=shutdown', body: { content: second, expectedRevision: 1, reason: '   ', requestId: rid() } })).status, 400, 'reason required');
  const same = await call(db, { method: 'PUT', query: '?doc=shutdown', body: { content: first, expectedRevision: 1, reason: '그대로', requestId: rid() } });
  assert.equal(same.status, 400);
  assert.equal(same.payload.code, 'NO_CHANGE');
  const count = db.sqlite.prepare("SELECT COUNT(*) AS n FROM startup_procedure_revisions WHERE doc_key = 'shutdown'").get().n;
  assert.equal(Number(count), 1, 'nothing else was written');
});

test('malformed content is refused: unknown fields, duplicate step ids, nameless steps, wrong block kinds, over-long text', async () => {
  const db = await setup();
  const { original } = loadScreen();
  const bad = [];
  const extra = original('hot'); extra.steps[1].color = 'red'; bad.push(extra);
  const duplicate = original('hot'); duplicate.steps[2].id = duplicate.steps[1].id; bad.push(duplicate);
  const nameless = original('hot'); nameless.steps[2].name = ''; nameless.steps[2].no = ''; bad.push(nameless);
  const kind = original('hot'); kind.steps[1].blocks[0].k = 'script'; bad.push(kind);
  const long = original('hot'); long.steps[1].name = 'x'.repeat(301); bad.push(long);
  const none = original('hot'); none.steps = []; bad.push(none);
  for (const content of bad) {
    const result = await call(db, { method: 'PUT', query: '?doc=hot', body: { content, expectedRevision: 0, reason: '형식 시험', requestId: rid() } });
    assert.equal(result.status, 400, JSON.stringify(result.payload));
  }
  const upsetWrong = await call(db, { method: 'PUT', query: '?doc=upset', body: { content: original('hot'), expectedRevision: 0, reason: '형식', requestId: rid() } });
  assert.equal(upsetWrong.status, 400, 'each tab keeps its own shape');
});

test('history lists every version newest first; any version (and the original v0) can be restored, and the restore is itself a new version', async () => {
  const db = await setup();
  const { original } = loadScreen();
  const v1 = original('upset');
  v1.sections[2].symptoms.items[0] = v1.sections[2].symptoms.items[0].replace('10 t/h', '8 t/h');
  await call(db, { method: 'PUT', query: '?doc=upset', body: { content: v1, expectedRevision: 0, reason: '8 t/h', changes: [{ id: 'upset-2', name: '6.2.1 CFB 증발기 수냉벽 튜브 손상', type: 'edit' }], requestId: rid() } });
  const v2 = plain(v1);
  v2.sections[2].actions.push('교대 근무자에게 알리고 일지에 기록한다.');
  await call(db, { token: 'token-b', method: 'PUT', query: '?doc=upset', body: { content: v2, expectedRevision: 1, reason: '보고 추가', requestId: rid() } });
  const history = await call(db, { query: '?doc=upset&history=1' });
  assert.equal(history.status, 200);
  assert.equal(history.payload.revision, 2);
  assert.deepEqual(history.payload.items.map(item => [item.revision, item.savedByName, item.reason]), [[2, '김효율', '보고 추가'], [1, '이휘근', '8 t/h']]);
  assert.deepEqual(history.payload.items[1].changes, [{ id: 'upset-2', name: '6.2.1 CFB 증발기 수냉벽 튜브 손상', type: 'edit' }]);
  assert.equal(history.payload.items[0].content, undefined, 'the list carries no content');
  const one = await call(db, { query: '?doc=upset&revision=1' });
  assert.deepEqual(one.payload.item.content, plain(v1));
  assert.equal((await call(db, { query: '?doc=upset&revision=9' })).status, 404);
  // 원본(v0)으로 되돌리기 = v3
  const restored = await call(db, { method: 'PUT', query: '?doc=upset', body: { content: original('upset'), expectedRevision: 2, reason: '원본으로 되돌림', restoredFrom: 0, requestId: rid() } });
  assert.equal(restored.status, 200);
  assert.equal(restored.payload.item.revision, 3);
  assert.equal(restored.payload.item.restoredFrom, 0);
  assert.deepEqual(restored.payload.item.content, original('upset'));
  const bad = await call(db, { method: 'PUT', query: '?doc=upset', body: { content: v1, expectedRevision: 3, reason: '미래 버전', restoredFrom: 7, requestId: rid() } });
  assert.equal(bad.status, 400, 'restoredFrom must be an existing earlier version');
});

test('the four originals (v0) pass the server rules unchanged, and the screen and server tidy content identically', () => {
  const { calc, original } = loadScreen();
  for (const key of ['cold', 'hot', 'shutdown', 'upset']) {
    const content = original(key);
    assert.deepEqual(plain(normalizeContent(key, content)), content, `${key}: original survives a save round trip`);
    const ids = (content.steps || content.sections).map(item => item.id);
    assert.equal(new Set(ids).size, ids.length);
    assert.equal(ids[0], `${key}-0`, 'original steps are numbered by position');
  }
  const messy = coldEdit(original('cold'));
  assert.deepEqual(plain(calc.normalizeDoc('cold', messy)), plain(normalizeContent('cold', messy)));
  const upset = original('upset');
  upset.sections[9].body.push({ k: 'p', t: '  \n ' }, { k: 'ul', items: ['', ' 새 줄 '] });
  upset.sections[0].en = ' General ';
  assert.deepEqual(plain(calc.normalizeDoc('upset', upset)), plain(normalizeContent('upset', upset)));
  // 수정 중 이름 없는 단계: 화면은 남겨 두고 저장 전에 알려 주며, 서버는 받지 않는다
  const nameless = original('hot');
  nameless.steps[3].name = ''; nameless.steps[3].no = '';
  assert.ok(calc.normalizeDoc('hot', nameless));
  assert.deepEqual(plain(calc.validate('hot', calc.normalizeDoc('hot', nameless))), [{ path: 'steps/3/name', message: '4번째 단계에 이름이 없습니다.' }]);
  assert.equal(normalizeContent('hot', nameless), null);
});

test('comparison: steps are matched by id — added, removed, moved and edited steps, with word-level marks for edited lines', () => {
  const { calc, original } = loadScreen();
  const before = original('hot');
  const after = plain(before);
  after.steps[1].name = after.steps[1].name + ' 확인';
  const [moved] = after.steps.splice(5, 1);
  after.steps.splice(2, 0, moved);
  after.steps.splice(8, 1); // 지우기
  after.steps.push({ id: 'hot-nzz1', min: 400, no: '10', name: '새 단계', blocks: [{ k: 'item', t: '1) 확인' }] });
  const blocks = after.steps[3].blocks; // 같은 단계 안에서 항목 자리만 바꾸기
  [blocks[0], blocks[1]] = [blocks[1], blocks[0]];
  const items = calc.diffDocs('hot', before, calc.normalizeDoc('hot', after));
  assert.deepEqual(plain(items.map(item => [item.type, item.id])), [['edit', 'hot-1'], ['move', 'hot-5'], ['edit', 'hot-2'], ['remove', 'hot-8'], ['add', 'hot-nzz1']]);
  assert.deepEqual(plain(items[0].lines.map(line => line.op)), ['mod']);
  assert.ok(items[2].lines.some(line => line.op === 'move'), 'a block that only changed place is shown once as moved');
  assert.ok(items[2].lines.every(line => line.op !== 'del'));
  const html = calc.textDiffHtml('Drum Level 100mm까지', 'Drum Level 150mm까지');
  assert.equal(html, 'Drum Level <del>100</del><ins>150</ins>mm까지');
  assert.equal(calc.textDiffHtml('<b>', '<i>'), '&lt;<del>b</del><ins>i</ins>&gt;', 'escaped');
  assert.deepEqual(plain(calc.changeList(items)).map(change => change.type), ['edit', 'move', 'edit', 'remove', 'add']);
  assert.equal(calc.countText(items), '수정 2 · 추가 1 · 삭제 1 · 순서 1');
  assert.deepEqual(plain(calc.diffDocs('hot', before, before)), [], 'same content → nothing');
  const notes = plain(before); notes.note = ['새 Note'];
  assert.deepEqual(plain(calc.diffDocs('hot', before, notes)).map(item => [item.id, item.name]), [['doc-notes', '맨 아래 Note']]);
});

test('excel-style sheet: every tab becomes rows like the original Excel sheet and comes back unchanged', () => {
  const { calc, original } = loadScreen();
  let n = 0;
  const makeId = () => `new-${n += 1}`;
  for (const key of ['cold', 'hot', 'shutdown', 'upset']) {
    const doc = original(key);
    const sheets = calc.docToSheets(key, doc);
    const back = calc.sheetsToDoc(key, sheets, makeId);
    assert.deepEqual(plain(calc.normalizeDoc(key, back.content)), doc, `${key}: opening the sheet and saving without typing changes nothing`);
    assert.equal(back.invalid.length, 0);
    assert.equal(back.starts.length, (doc.steps || doc.sections).length);
    assert.equal(n, 0, 'existing steps keep their ids');
    // every step (item) ends with one empty row — the place to type a new line, like the blank row between steps in Excel
    const blocks = calc.blocksOf(sheets.main);
    assert.equal(blocks.length, (doc.steps || doc.sections).length);
    for (const block of blocks) assert.ok(plain(sheets.main[block.end].c).every(cell => cell === ''), `${key} block ends with a blank row`);
  }
  const cold = calc.docToSheets('cold', original('cold')).main;
  assert.deepEqual(plain(cold[0].c), ['-420', '보일러 수질 개선', '', '', '※ Water Volume(Total : 130.2m3)']);
  assert.deepEqual(plain(cold[1].c), ['', '(보일러 2회 충배수)', '', '', '   - Eco 1 to Drum inlet : 49.9m3 / Drum : 27.1m3 / Combustor : 41.5m3 / Evaporator : 11.7m3']);
  assert.match(cold[2].c[4], /^1\) 보일러 충수[^\n]*\n보일러 배수/, 'a two-line item stays one cell (Alt+Enter line break)');
  assert.ok(cold.some(row => row.c[1] === '1. Draft System 사전점검'), 'step number and name share the procedure cell like the Excel sheet');
  const hot = calc.docToSheets('hot', original('hot')).main;
  assert.equal(hot[0].c[0], '시작 전');
  assert.ok(hot.some(row => row.m.table), 'tables are kept as locked cells');
  const upset = calc.docToSheets('upset', original('upset')).main;
  assert.ok(upset.some(row => row.c[2] === '■ 소내 정전 대비 사항 (Provisions for Station Blackout)'));
  assert.ok(upset.some(row => row.c[2] === '▶ UPS(무정전 전원) 연결'));
});

test('excel-style sheet: typing rules — time starts a step, "N. name", ※ note box, leading spaces make a sub line, empty rows vanish', () => {
  const { calc } = loadScreen();
  const row = (...cells) => ({ c: cells, m: {} });
  const rows = [
    { c: ['-30', '2. Bag Filter 기동', 'Bed Temp', '440 ℃', '1) Bag Filter Auto Mode 전환'], m: { id: 'cold-5' } },
    row('', '1) Bag Filter System', 'Memo only', '', '   - 현장 확인'),
    row('', '', '', '', ''),
    row('', '', '', '', '※ 주의 사항'),
    row('', '', '', '', '  ⑴ 상자 안 줄'),
    row('', '', '', '', '2) 다음 항목\n둘째 줄'),
    row('', '', '', '', ''),
    row('시작 전', 'MFT 발생', '', '', ''),
    row('45분', '새 단계', '', '', '1) 확인'),
    row('abc', '잘못된 시간', '', '', ''),
    row('', '', '', '', '')
  ];
  const result = calc.sheetsToDoc('cold', { main: rows, notes: [row('Note 한 줄'), row('')] }, () => 'cold-new');
  assert.deepEqual(plain(result.starts), [0, 7, 8, 9]);
  assert.deepEqual(plain(result.invalid), [{ r: 9, c: 0 }]);
  const [first, pre, added, bad] = plain(result.content.steps);
  assert.deepEqual(first, {
    id: 'cold-5', min: -30, no: '2', name: 'Bag Filter 기동', sub: ['1) Bag Filter System'], data: [['Bed Temp', '440 ℃'], ['Memo only']],
    blocks: [{ k: 'item', t: '1) Bag Filter Auto Mode 전환', s: ['- 현장 확인'] }, { k: 'note', t: '※ 주의 사항', s: ['⑴ 상자 안 줄'] }, { k: 'item', t: '2) 다음 항목\n둘째 줄' }]
  });
  assert.deepEqual(pre, { id: 'cold-new', min: null, no: '', name: 'MFT 발생', blocks: [], pre: true });
  assert.equal(added.min, 45);
  assert.equal(bad.min, null);
  assert.deepEqual(plain(result.content.note), ['Note 한 줄']);
  assert.deepEqual(plain(calc.readTime('\u2212420')), { min: -420 });
  assert.deepEqual(plain(calc.readTime('시작전')), { pre: true, min: null });
  // a row whose time is cleared stays a step when it was one (the id), so clearing a time never merges steps by surprise
  const kept = calc.sheetsToDoc('cold', { main: [{ c: ['', 'Drum 충수', '', '', ''], m: { id: 'cold-1' } }], notes: [] }, () => 'x');
  assert.deepEqual(plain(kept.content.steps.map(step => [step.id, step.min])), [['cold-1', null]]);
  // upset: number starts an item, second title row = English title, first symptom row = lead sentence, bullets optional
  const upset = calc.sheetsToDoc('upset', { main: [
    { c: ['6.9', '새 항목', '이런 증상이 나타난다.', '• 보고한다.'], m: {} },
    { c: ['', 'New Item', '• 증상 하나', ''], m: {} },
    { c: ['', '', '증상 둘', '기록한다.'], m: {} }
  ], notes: [] }, () => 'upset-new');
  assert.deepEqual(plain(upset.content.sections), [{ id: 'upset-new', no: '6.9', title: '새 항목', en: 'New Item', symptoms: { head: '이런 증상이 나타난다.', items: ['증상 하나', '증상 둘'] }, actions: ['보고한다.', '기록한다.'] }]);
  assert.deepEqual(plain(calc.readBody(['문단', '• 목록', '■ 소제목 (Sub Title)', '▶ 상자', '• 상자 줄', '▶ 둘째 상자'])), [
    { k: 'p', t: '문단' }, { k: 'ul', items: ['목록'] }, { k: 'h', t: '소제목', en: 'Sub Title' }, { k: 'lists', lists: [{ head: '상자', items: ['상자 줄'] }, { head: '둘째 상자', items: [] }] }
  ]);
});

test('excel-style sheet: copy and paste speak the Excel clipboard format (tabs, line breaks, quotes)', () => {
  const { calc } = loadScreen();
  const matrix = [['SPB Air Pr.', '3500 mmH2O'], ['두 줄\n칸', '따옴표 "A"'], ['', '탭\t있음']];
  const text = calc.toTsv(matrix);
  assert.equal(text, 'SPB Air Pr.\t3500 mmH2O\r\n"두 줄\n칸"\t"따옴표 ""A"""\r\n\t"탭\t있음"');
  assert.deepEqual(plain(calc.fromTsv(text)), matrix);
  assert.deepEqual(plain(calc.fromTsv('a\tb\r\nc\td\r\n')), [['a', 'b'], ['c', 'd']], 'Excel adds a line break at the end');
  assert.deepEqual(plain(calc.fromTsv('   - 들여쓴 줄')), [['   - 들여쓴 줄']], 'leading spaces from Excel are kept (they make a sub line)');
  assert.deepEqual(plain(calc.fromTsv('')), []);
});

test('comparison: a line added in the middle of a numbered list shows as one new line, not as every line below it rewritten', () => {
  const { calc } = loadScreen();
  const lines = (label, ...texts) => texts.map(text => ({ label, text }));
  const before = lines('점검·조작', '1) ID Fan Lube Oil Pump 기동', '2) SDA Inlet Damper Open', '3) ID Fan Inlet Vane Open 100%', '4) SA, PA Inlet/Outlet Damper Open', '5) SA, PA Inlet Guide Vane Open 100%', '6) Bag Filter Outlet Damper Open', '7) Spiess V/V 5% Open 유지');
  const after = [...lines('점검·조작', '1) ID Fan Lube Oil Pump 기동', '2) SDA Inlet Damper Open', '3) SDA Outlet Damper Open 확인'), ...lines('※ 주의', '※ Seal Pot 압력 확인 후 진행'),
    ...lines('점검·조작', '4) ID Fan Inlet Vane Open 90%', '5) SA, PA Inlet/Outlet Damper Open', '6) SA, PA Inlet Guide Vane Open 100%', '7) Bag Filter Outlet Damper Open', '8) Spiess V/V 5% Open 유지')];
  assert.deepEqual(plain(calc.lineDiff(before, after)), [
    { op: 'ins', label: '점검·조작', text: '3) SDA Outlet Damper Open 확인' },
    { op: 'ins', label: '※ 주의', text: '※ Seal Pot 압력 확인 후 진행' },
    { op: 'mod', label: '점검·조작', before: '3) ID Fan Inlet Vane Open 100%', after: '4) ID Fan Inlet Vane Open 90%' },
    { op: 'renum', label: '번호', text: '줄을 넣거나 지워서 번호만 다시 매긴 줄 4개 (5) ~ 8))' }
  ]);
  assert.match(calc.diffHtml([{ id: 'x', type: 'edit', name: 'x', lines: calc.lineDiff(before, after) }]), /<span class="spr-diff-renum">줄을 넣거나 지워서 번호만 다시 매긴 줄 4개/);
  // a number changed by hand is still shown
  assert.deepEqual(plain(calc.lineDiff(lines('점검·조작', '1) a b c', '2) x y z'), lines('점검·조작', '1) a b c', '5) x y z'))), [{ op: 'mod', label: '점검·조작', before: '2) x y z', after: '5) x y z' }]);
  // one line rewritten in place → one changed line; several lines → only similar lines are paired
  assert.deepEqual(plain(calc.lineDiff(lines('점검·조작', '1) 보일러 충수 확인'), lines('점검·조작', '1) 완전히 다른 내용'))).map(line => line.op), ['mod']);
  assert.deepEqual(plain(calc.lineDiff(lines('점검·조작', '1) 보일러 충수 확인', '2) Drum Level 확인'), lines('점검·조작', '1) 완전히 다른 내용', '2) Drum Level 150mm 확인'))).map(line => line.op), ['del', 'ins', 'mod']);
});

test('edit mode is an Excel-like sheet: click a cell and type, keyboard and mouse like Excel (no form boxes)', () => {
  const editJs = read('efficiency/startup-procedure-edit.js');
  const css = read('efficiency/startup-procedure.css');
  assert.match(editJs, /EXCEL_EDIT_V3/);
  assert.doesNotMatch(editJs, /contenteditable/, 'no in-place rich text editing any more');
  assert.doesNotMatch(editJs, /INLINE_EDIT_V2|numberedToNote|data-ed-menu/, 'the previous click-the-text editor is gone');
  assert.match(editJs, /input\.className = 'spr-xl-input'/, 'one hidden text box over the selected cell takes the typing');
  assert.match(editJs, /input\.addEventListener\('compositionstart'/, 'Korean typing starts editing the cell right away');
  assert.match(editJs, /event\.isComposing \|\| event\.keyCode === 229/, 'keys are left to the Korean input method while composing');
  assert.match(editJs, /if \(key === 'Enter' && event\.altKey\) \{ event\.preventDefault\(\); insertNewline\(\); return; \}/, 'Alt+Enter = line break inside the cell');
  assert.match(editJs, /if \(key === 'Enter'\) \{ event\.preventDefault\(\); commitEdit\(\); move\(event\.shiftKey \? -1 : 1, 0\); return; \}/, 'Enter = next cell down');
  assert.match(editJs, /if \(key === 'Tab'\) \{ event\.preventDefault\(\); commitEdit\(\); move\(0, event\.shiftKey \? -1 : 1, \{ wrap: true \}\); return; \}/, 'Tab = next cell right');
  assert.match(editJs, /if \(key === 'F2'\) \{ event\.preventDefault\(\); beginEdit\('edit'\); return; \}/);
  assert.match(editJs, /if \(key === 'Delete'\) \{ event\.preventDefault\(\); clearRange\(\); return; \}/);
  assert.match(editJs, /input\.addEventListener\('paste'/);
  assert.match(editJs, /input\.addEventListener\('copy'/);
  assert.match(editJs, /panel\.addEventListener\('contextmenu'/, 'right click: insert or delete rows');
  assert.match(editJs, /if \(key === 'Escape'\) event\.stopPropagation\(\);/, 'Esc cancels the cell, never closes the window');
  assert.match(css, /\.spr \.spr-table\.spr-xl td\.is-active \{ outline: 2px solid #217346; outline-offset: -2px; \}/, 'selected cell in Excel green');
  assert.match(css, /\.spr \.spr-xl-input\.is-editing \{ opacity: 1;/);
  assert.doesNotMatch(css, /\.spr-ed-rowtools|\.spr-ed-text|\.spr-ed-boxes|\.spr-ed-menu-btn|\.spr-ed-ghost/, 'old editor styles removed');
});

test('screen wiring: edit module loads after the view on PC and phone, PC-only buttons, version badge, saved content shown everywhere', () => {
  for (const page of ['index.html', 'mobile-app/index.html']) {
    const html = read(page);
    const view = html.indexOf('/efficiency/startup-procedure.js?v=20261225-v8');
    const edit = html.indexOf('/efficiency/startup-procedure-edit.js?v=20261218-v2');
    assert.ok(view > 0 && edit > view, `${page}: edit module after the view`);
    assert.match(html, /\/efficiency\/startup-procedure\.css\?v=20261225-v10"/);
  }
  const viewJs = read('efficiency/startup-procedure.js');
  const editJs = read('efficiency/startup-procedure-edit.js');
  const css = read('efficiency/startup-procedure.css');
  assert.match(viewJs, /if \(editor\?\.editing === state\.key\) \{ editor\.renderTable\(\); refit\(\); return; \}/, 'the tab being edited is drawn by the editor');
  assert.match(viewJs, /if \(tab\.dataset\.sprTab !== state\.key && editor && !editor\.canLeave\(\)\) return;/, 'unsaved edits are not lost by switching tabs');
  assert.match(viewJs, /root\.GSStartupProcedureEdit\?\.attach\(host\);/);
  assert.match(editJs, /if \(root\.GSStartupProcedure\?\.host\) attach\(root\.GSStartupProcedure\.host\);/, 'attaches whichever script runs first');
  assert.match(viewJs, /const edited = info \? `<br>\$\{escape\(savedLabel\(info\)\)\}` : '';/, 'printouts of edited content say which version');
  assert.match(editJs, /method: 'PUT', headers: \{ 'Content-Type': 'application\/json', 'X-ShiftLog-Client': 'desktop' \}/);
  assert.match(editJs, /root\.addEventListener\('beforeunload'/);
  assert.match(css, /#efficiencyStartupProcedureView \.spr-actions,\s*html body #efficiencyTeamModal #efficiencyStartupProcedureView \.spr-edit-slot,\s*html body #efficiencyTeamModal #efficiencyStartupProcedureView \.spr-ed-bar \{ display: none !important; \}/, 'phones only view');
  assert.match(css, /\.spr-ed-bar \{ position: sticky; bottom: 0;/);
  assert.match(css, /\.spr-diff del \{[^}]*text-decoration: line-through;/);
  // 보기 모듈 안의 계산은 그대로(저장본이 없으면 원본)
  const { view } = loadScreen();
  assert.match(view.calc.reportHtml('cold', ''), /원본 GSPOGE_Start-Up_Procedure_20210112 \(version 1\)\.xlsx/);
});
