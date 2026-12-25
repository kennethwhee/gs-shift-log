// 계획정비대비 > Yellow Tag 관리 · Red Tag 관리 (TAG_MANAGEMENT_V1): 엑셀 칸 읽기, 날짜, 합치기, 저장 API, 메뉴·화면 연결
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { DatabaseSync } from 'node:sqlite';
import { onRequest, normalizeRows } from '../functions/api/tag-management.js';

const root = new URL('../', import.meta.url);
const read = path => fs.readFileSync(new URL(path, root), 'utf8');
function loadModel() {
  const context = { console, crypto: globalThis.crypto };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(read('maintenance/tag-management-model.js'), context);
  return context.GSTagModel;
}
const M = loadModel();
const plain = value => JSON.parse(JSON.stringify(value));

/* 엑셀 시트와 같은 모양(행 = A ~ P 칸): 1~3행 제목, 4행 머리줄, 5행부터 Tag. 번호만 있는 빈 줄, 확인 O만 있는 줄 포함 */
function sampleMatrix() {
  const blank = () => Array(16).fill(null);
  const title = blank(); title[1] = '↓↓ 2026년 계획정비 ↓↓';
  const header = [null, '발행번호', 'TAG NO.', '기기명 및 조작내용', '사유', '발행일자', '상태', '조작자', '책임자', null, '회수일자', '상태', '조작자', '서명', null, null];
  const row = (...cells) => [null, ...cells];
  return [title, blank(), blank(), header,
    row(1, null, 'Bio Rotary Feeder #A Motor', '계획정비', '2026.04.10', 'OPEN', '곽기영', '한만석', 'O', '26.05.15.', 'Close', '한동혁', '남정현', 'O', null),
    row(2, 'LAC13AA001', 'COP #C Suction Valve', 'Overhaul', '26.4.11', 'Close', '최혜민', '조용환', 'O', '26.05..10', 'Open', '최수민', '최수민', 'o', '기존 반바퀴 오픈'),
    row(127, null, '1층 Hoist 4EA (2.5층 Panel)', '2호기 Bio Emergency 배출', '26.12.17', 'Open', '최수민', '남정현', 'O', null, null, null, null, null, null),
    row(128, null, null, null, null, null, null, null, null, null, null, null, null, null, null),
    row(null, null, null, null, null, null, null, null, null, null, null, null, null, 'O', null),
    row(129, null, 'Aux. BLR #4 Stack Drain(1EA)', '보조보일러 4호기 정지 중\nManual Valve 조작 사항', '아직', 'Open', '김민중', '김광표', 'O', null, null, null, null, null, null)
  ];
}

test('the Excel sheet is read like the file: header row found, numbered blank rows skipped, O marks, dates of every written form', () => {
  const parsed = M.parseMatrix(sampleMatrix(), '2026-12-18');
  assert.equal(parsed.year, 2026);
  assert.equal(parsed.rows.length, 4, 'blank numbered row and the O-only row are not Tags');
  assert.equal(parsed.skipped, 1);
  const [first, second, third, fourth] = plain(parsed.rows);
  assert.deepEqual({ ...first, id: undefined }, { id: undefined, no: '1', tagNo: '', equipment: 'Bio Rotary Feeder #A Motor', reason: '계획정비',
    issueDate: '2026-04-10', issueState: 'OPEN', issueOperator: '곽기영', issueSupervisor: '한만석', issueCheck: true,
    returnDate: '2026-05-15', returnState: 'Close', returnOperator: '한동혁', returnSigner: '남정현', returnCheck: true, note: '' });
  assert.equal(second.tagNo, 'LAC13AA001');
  assert.equal(second.issueDate, '2026-04-11');
  assert.equal(second.returnDate, '2026-05-10', "'26.05..10' is read too");
  assert.equal(second.returnCheck, true, "small 'o' counts");
  assert.equal(second.note, '기존 반바퀴 오픈', 'column P is 비고');
  assert.equal(M.rowStatus(third), 'open');
  assert.equal(fourth.reason, '보조보일러 4호기 정지 중 Manual Valve 조작 사항', 'line breaks become spaces');
  assert.equal(fourth.issueDate, '');
  assert.match(fourth.note, /\(발행일자 아직\)$/, 'an unreadable date is kept in 비고');
  assert.deepEqual(plain(M.counts(parsed.rows)), { total: 4, open: 2, done: 2 });
  assert.deepEqual(plain(M.parseMatrix([['x'], ['y']])), { error: '머리줄(발행번호 · 기기명 및 조작내용)을 찾지 못했습니다.', rows: [] });
});

test('sheet names map to position and color; export cells are B ~ P like the file', () => {
  assert.deepEqual(plain(M.sheetKey('BO1 (RED)')), { position: 'bo1', color: 'red' });
  assert.deepEqual(plain(M.sheetKey('TO (YELLOW)')), { position: 'to', color: 'yellow' });
  assert.deepEqual(plain(M.sheetKey('bo2(yellow)')), { position: 'bo2', color: 'yellow' });
  assert.equal(M.sheetKey('Sheet1'), null);
  assert.equal(M.sheetName('bo2', 'yellow'), 'BO2 (YELLOW)');
  const [row] = M.parseMatrix(sampleMatrix(), '2026-12-18').rows;
  assert.deepEqual(plain(M.exportCells(row)), [1, '', 'Bio Rotary Feeder #A Motor', '계획정비', '26.04.10', 'OPEN', '곽기영', '한만석', 'O', '26.05.15', 'Close', '한동혁', '남정현', 'O', '']);
});

test('dates: every form in the file, typing shortcuts, and real Excel dates', () => {
  const cases = { '26.04.10': '2026-04-10', '2026.04.10': '2026-04-10', '26.05.15.': '2026-05-15', '26.4.11': '2026-04-11', '26.05..10': '2026-05-10',
    '2026-04-10': '2026-04-10', '261217': '2026-12-17', '20261217': '2026-12-17', '12.17': '2026-12-17', '1217': '2026-12-17', '': '' };
  for (const [input, expected] of Object.entries(cases)) assert.equal(M.parseDate(input, '2026-12-18'), expected, input);
  for (const bad of ['26.13.01', '26.02.30', '아직', '12', 'abc']) assert.equal(M.parseDate(bad, '2026-12-18'), null, bad);
  assert.equal(M.parseDate(new Date(Date.UTC(2026, 4, 7)), '2026-12-18'), '2026-05-07');
  assert.equal(M.parseDate(46010, '2026-12-18'), '2025-12-19', 'Excel serial number');
  assert.equal(M.formatDate('2026-12-17'), '26.12.17');
  assert.equal(M.kstToday(new Date('2026-12-17T15:30:00Z')), '2026-12-18', 'KST date');
});

test('status, search, next number and the one-click 회수', () => {
  const open = M.emptyRow({ no: '7', equipment: 'Soot Blower #16', issueState: 'Open', issueOperator: '곽기영' });
  const done = M.emptyRow({ no: '12', equipment: 'COP #C', returnCheck: true });
  const blank = M.emptyRow({ no: '13' });
  assert.equal(M.rowStatus(open), 'open');
  assert.equal(M.rowStatus(done), 'done');
  assert.equal(M.rowStatus(blank), 'blank');
  assert.equal(M.rowStatus(M.emptyRow({ issueCheck: true })), 'blank', 'an O alone is not a Tag');
  assert.equal(M.nextNo([open, done, blank, M.emptyRow({ no: 'A-3' })]), '14');
  assert.equal(M.nextNo([]), '1');
  assert.ok(M.matches(open, 'soot 곽기영'));
  assert.ok(!M.matches(open, 'soot 한만석'));
  assert.equal(M.oppositeState('OPEN'), 'Close');
  assert.equal(M.oppositeState('Crack Open'), 'Close');
  assert.equal(M.oppositeState('close'), 'Open');
  assert.equal(M.oppositeState('Local'), 'Remote');
  assert.equal(M.oppositeState('특이사항 없음'), '');
  assert.deepEqual(plain(M.returnPatch(open, { today: '2026-12-18', name: '이휘근' })),
    { returnCheck: true, returnDate: '2026-12-18', returnState: 'Close', returnOperator: '이휘근' });
  const typed = M.emptyRow({ issueState: 'Open', returnDate: '2026-12-17', returnState: 'Close', returnOperator: '최혜민' });
  assert.deepEqual(plain(M.returnPatch(typed, { today: '2026-12-18', name: '이휘근' })), { returnCheck: true }, 'typed values are kept');
});

test('saving over someone else: different cells merge, same cell keeps mine and is reported, deletions follow the rules', () => {
  const a = M.emptyRow({ id: 'a', no: '1', equipment: 'A', note: '' });
  const b = M.emptyRow({ id: 'b', no: '2', equipment: 'B' });
  const c = M.emptyRow({ id: 'c', no: '3', equipment: 'C' });
  const d = M.emptyRow({ id: 'd', no: '4', equipment: 'D' });
  const base = [a, b, c, d];
  const mine = [{ ...a, returnCheck: true, returnDate: '2026-12-18' }, { ...b, note: '내 메모' }, { ...d, note: '내가 고침' }, M.emptyRow({ id: 'm', no: '5', equipment: '내가 추가' })];
  const theirs = [{ ...a, note: '남 메모' }, { ...b, note: '남 메모' }, { ...c, reason: '남이 고침' }, M.emptyRow({ id: 't', no: '6', equipment: '남이 추가' })];
  const { rows, conflicts } = M.merge3(base, mine, theirs);
  const byId = Object.fromEntries(rows.map(row => [row.id, row]));
  assert.deepEqual(plain(rows.map(row => row.id)), ['a', 'b', 'd', 'm', 'c', 't']);
  assert.equal(byId.a.returnCheck, true, 'my 회수 kept');
  assert.equal(byId.a.note, '남 메모', 'their note kept');
  assert.equal(byId.b.note, '내 메모', 'same cell: mine');
  assert.equal(byId.c.reason, '남이 고침', 'I deleted c but they edited it: kept');
  assert.equal(byId.d.note, '내가 고침', 'they deleted d but I edited it: kept');
  assert.deepEqual(plain(conflicts.map(item => [item.id, item.field])), [['b', 'note'], ['d', '*deleted-by-other'], ['c', '*deleted-by-me']]);
  const quiet = M.merge3(base, [a, b, c], [a, b, c, d]);
  assert.deepEqual(plain(quiet.rows.map(row => row.id)), ['a', 'b', 'c'], 'untouched row I deleted goes away');
  assert.equal(quiet.conflicts.length, 0);
});

/* ---------------- 저장 API ---------------- */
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
const BASE = 'https://gs-shift-log.pages.dev/api/tag-management';
async function call(db, { method = 'GET', query = '', token = 'token-a', body, headers = {} } = {}) {
  const init = { method, headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers } };
  if (body !== undefined) { init.body = JSON.stringify(body); init.headers['Content-Type'] = 'application/json'; }
  const response = await onRequest({ request: new Request(BASE + query, init), env: { DB: db } });
  return { status: response.status, payload: await response.json() };
}
const tag = (id, extra = {}) => ({ id, no: id.replace(/\D/g, '') || '1', equipment: 'Bio Rotary Feeder ' + id, reason: '계획정비', issueDate: '2026-04-10', issueState: 'Open',
  issueOperator: '곽기영', issueSupervisor: '한만석', issueCheck: true, returnDate: '', returnState: '', returnOperator: '', returnSigner: '', returnCheck: false, note: '', ...extra });

test('API: login required; empty lists start at version 0 for this year; saving creates and then bumps the version', async () => {
  const db = createD1();
  await addUser(db, '1001', '이휘근', 'token-a');
  assert.equal((await call(db, { query: '?color=yellow', token: '' })).status, 401);
  assert.equal((await call(db, { query: '?color=green' })).status, 400);
  const empty = await call(db, { query: '?color=yellow&year=2026' });
  assert.equal(empty.status, 200);
  assert.deepEqual(Object.keys(empty.payload.items), ['bo1', 'bo2', 'to']);
  assert.equal(empty.payload.items.bo1.version, 0);
  assert.deepEqual(empty.payload.items.to.rows, []);
  const first = await call(db, { method: 'PUT', body: { year: 2026, color: 'yellow', position: 'bo1', version: 0, rows: [tag('t1'), tag('t2', { returnCheck: true, returnDate: '2026-05-15' })] } });
  assert.equal(first.status, 200);
  assert.equal(first.payload.item.version, 1);
  assert.equal(first.payload.item.updatedByName, '이휘근');
  const second = await call(db, { method: 'PUT', body: { year: 2026, color: 'yellow', position: 'bo1', version: 1, rows: [tag('t1', { returnCheck: true })] } });
  assert.equal(second.payload.item.version, 2);
  assert.equal(second.payload.item.rows.length, 1);
  const latest = await call(db, { query: '?color=yellow' });
  assert.equal(latest.payload.year, 2026, 'without year: the latest year that has lists');
  assert.deepEqual(latest.payload.years, [2026]);
  assert.equal(latest.payload.items.bo1.rows[0].returnCheck, true);
  const red = await call(db, { query: '?color=red&year=2026' });
  assert.equal(red.payload.items.bo1.version, 0, 'Red and Yellow are separate lists');
});

test('API: a stale version gets 409 with the latest list and changes nothing; the overwritten list is kept in history', async () => {
  const db = createD1();
  await addUser(db, '1001', '이휘근', 'token-a');
  await addUser(db, '1002', '최수민', 'token-b');
  await call(db, { method: 'PUT', body: { year: 2026, color: 'red', position: 'to', version: 0, rows: [tag('t1')] } });
  await call(db, { method: 'PUT', token: 'token-b', body: { year: 2026, color: 'red', position: 'to', version: 1, rows: [tag('t1', { note: '최수민 메모' })] } });
  const stale = await call(db, { method: 'PUT', body: { year: 2026, color: 'red', position: 'to', version: 1, rows: [tag('t1', { returnCheck: true })] } });
  assert.equal(stale.status, 409);
  assert.equal(stale.payload.code, 'VERSION_CONFLICT');
  assert.equal(stale.payload.item.version, 2);
  assert.equal(stale.payload.item.rows[0].note, '최수민 메모');
  assert.match(stale.payload.message, /최수민님이 먼저 저장/);
  const createRace = await call(db, { method: 'PUT', body: { year: 2026, color: 'red', position: 'to', version: 0, rows: [] } });
  assert.equal(createRace.status, 409, 'creating a list that already exists is a conflict');
  const history = db.sqlite.prepare('SELECT version, saved_by_name FROM tag_management_revisions ORDER BY version').all().map(row => ({ ...row }));
  assert.deepEqual(history, [{ version: 1, saved_by_name: '이휘근' }]);
  for (let version = 2; version < 25; version++) {
    await call(db, { method: 'PUT', body: { year: 2026, color: 'red', position: 'to', version, rows: [tag('t1', { note: 'v' + version })] } });
  }
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS n FROM tag_management_revisions').get().n, 20, 'keeps the latest 20');
});

test('API: rows are checked and cleaned; other sites and bad bodies are refused', async () => {
  const db = createD1();
  await addUser(db, '1001', '이휘근', 'token-a');
  const cleaned = normalizeRows([
    { ...tag('bad id!'), extra: 'x', equipment: '  Valve\n#A  ', issueCheck: 'O', no: 127 },
    { id: 'blank', no: '128', issueCheck: true },
    tag('t1'), tag('t1')
  ]);
  assert.equal(cleaned.rows.length, 3, 'number/O-only row is dropped');
  assert.match(cleaned.rows[0].id, /^t[0-9a-f]{18}$/);
  assert.equal(cleaned.rows[0].equipment, 'Valve #A');
  assert.equal(cleaned.rows[0].issueCheck, false, 'only true counts');
  assert.equal(cleaned.rows[0].no, '127');
  assert.equal('extra' in cleaned.rows[0], false);
  assert.notEqual(cleaned.rows[1].id, cleaned.rows[2].id, 'duplicate ids are renamed');
  assert.match(normalizeRows([tag('t1', { returnDate: '26.12.18' })]).error, /1번째 줄 회수일자/);
  assert.match(normalizeRows(Array.from({ length: 1001 }, (_, i) => tag('t' + i))).error, /1000줄/);
  const body = { year: 2026, color: 'yellow', position: 'bo1', version: 0, rows: [] };
  assert.equal((await call(db, { method: 'PUT', body, headers: { Origin: 'https://evil.example' } })).status, 403);
  assert.equal((await call(db, { method: 'PUT', body: { ...body, position: 'bo3' } })).status, 400);
  assert.equal((await call(db, { method: 'PUT', body: { ...body, year: 1999 } })).status, 400);
  assert.equal((await call(db, { method: 'PUT', body: { ...body, sneaky: 1 } })).status, 400);
  assert.equal((await call(db, { method: 'PUT', body: { ...body, rows: [tag('t1', { issueDate: 'x' })] } })).status, 400);
  assert.equal((await call(db, { method: 'DELETE' })).status, 405);
  const raw = await onRequest({ request: new Request(BASE, { method: 'PUT', headers: { Authorization: 'Bearer token-a', 'Content-Type': 'text/plain' }, body: '{}' }), env: { DB: db } });
  assert.equal(raw.status, 415);
});

/* ---------------- 메뉴 · 화면 연결 ---------------- */
test('menu: 계획정비대비 > 태그 관리 (folded) > Yellow Tag · Red Tag, right after 맨홀 개폐관리 (PC and phone)', () => {
  for (const page of ['index.html', 'mobile-app/index.html']) {
    const html = read(page);
    const panel = html.slice(html.indexOf('id="plannedMaintenanceHeaderSubmenuPanel"'));
    const manhole = panel.indexOf('id="manholeManagementHeaderButton"'), toggle = panel.indexOf('id="tagManagementHeaderButton"');
    const group = panel.indexOf('id="tagManagementHeaderSubmenuPanel"'), yellow = panel.indexOf('id="yellowTagHeaderButton"'), red = panel.indexOf('id="redTagHeaderButton"');
    const groupEnd = panel.indexOf('</div>', group), panelEnd = panel.indexOf('</div>', groupEnd + 6);
    assert.ok(manhole > 0 && toggle > manhole && group > toggle && yellow > group && red > yellow && red < groupEnd && groupEnd < panelEnd,
      `${page}: 맨홀 개폐관리 → 태그 관리 → (Yellow Tag, Red Tag) inside the 계획정비대비 panel`);
    assert.match(panel, /<button\s+type="button"\s+class="header-more-subitem header-more-subitem--toggle"\s+id="tagManagementHeaderButton"\s+role="menuitem"\s+aria-haspopup="true"\s+aria-expanded="false"\s+aria-controls="tagManagementHeaderSubmenuPanel"/);
    assert.match(panel.slice(toggle, group), />태그 관리</);
    assert.match(panel, /id="tagManagementHeaderSubmenuPanel"\s+role="group"\s+aria-label="태그 관리 소메뉴"\s+hidden\s*>/, 'folded at first');
    assert.match(panel, /id="yellowTagHeaderButton"\s+href="\/maintenance\/tag-management\?type=yellow"\s+data-shift-log-target="\/maintenance\/tag-management\?type=yellow"/);
    assert.match(panel, /id="redTagHeaderButton"\s+href="\/maintenance\/tag-management\?type=red"\s+data-shift-log-target="\/maintenance\/tag-management\?type=red"/);
    assert.match(panel.slice(yellow, red), />\s*Yellow Tag\s*<\/a>/);
    assert.match(panel.slice(red, groupEnd), />\s*Red Tag\s*<\/a>/);
    assert.match(html, /\/maintenance\/shift-log-navigation\.js/, `${page}: the shared navigation handles data-shift-log-target`);
    assert.match(html, /<link rel="stylesheet" href="\/assets\/header-tag-menu-v1\.css\?v=20261225-v2">/);
    assert.match(html, /<script src="\/assets\/header-tag-menu-v1\.js\?v=20261218-v1" defer><\/script>/);
  }
});

test('menu script: 태그 관리 opens and closes its group, and folds again when 계획정비대비 closes', () => {
  const make = () => ({
    hidden: false, dataset: {}, attrs: {}, listeners: {},
    setAttribute(key, value) { this.attrs[key] = String(value); },
    getAttribute(key) { return this.attrs[key] ?? null; },
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  });
  const toggle = make(), group = make(), parent = make();
  const observers = [];
  const byId = { tagManagementHeaderButton: toggle, tagManagementHeaderSubmenuPanel: group, plannedMaintenanceHeaderSubmenuPanel: parent };
  const context = {
    document: { readyState: 'complete', getElementById: id => byId[id] || null },
    MutationObserver: class { constructor(callback) { this.callback = callback; observers.push(this); } observe(target, options) { this.target = target; this.options = options; } }
  };
  vm.createContext(context);
  vm.runInContext(read('assets/header-tag-menu-v1.js'), context);
  let stopped = 0;
  const click = () => toggle.listeners.click.forEach(fn => fn({ preventDefault() {}, stopPropagation() { stopped++; } }));
  assert.equal(group.hidden, true, 'folded at first');
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  click();
  assert.equal(group.hidden, false);
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  assert.equal(stopped, 1, 'the click stays inside the menu');
  click();
  assert.equal(group.hidden, true);
  click();
  parent.hidden = true;
  observers[0].callback([]);
  assert.equal(group.hidden, true, 'closing 계획정비대비 (or the whole menu) folds 태그 관리 again');
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(observers[0].target, parent);
  assert.deepEqual(plain(observers[0].options), { attributes: true, attributeFilter: ['hidden'] });
  vm.runInContext(read('assets/header-tag-menu-v1.js'), context);
  assert.equal(toggle.listeners.click.length, 1, 'binds once');
});

test('page: model loads before the page script; the table follows the Excel columns; phones only view', () => {
  const html = read('maintenance/tag-management.html');
  const model = html.indexOf('tag-management-model.js'), page = html.indexOf('tag-management.js?');
  assert.ok(model > 0 && page > model);
  assert.ok(html.indexOf('management-common.js') < page);
  for (const id of ['tgmSaveButton', 'tgmUploadButton', 'tgmDownloadButton', 'tgmYearSelect', 'tgmSheetTabs', 'tgmFilters', 'tgmBody', 'tgmCards', 'tgmFileInput']) {
    assert.match(html, new RegExp(`id="${id}"`), id);
  }
  assert.match(html, /data-shift-log-return/);
  const view = read('maintenance/tag-management.js');
  const labels = [...view.matchAll(/\{ field: '(\w+)', label: '([^']+)'/g)].map(match => `${match[1]}:${match[2]}`);
  assert.deepEqual(labels, ['no:발행번호', 'tagNo:TAG NO.', 'equipment:기기명 및 조작내용', 'reason:사유', 'issueDate:발행일자', 'issueState:상태', 'issueOperator:조작자',
    'issueSupervisor:책임자', 'issueCheck:확인', 'returnDate:회수일자', 'returnState:상태', 'returnOperator:조작자', 'returnSigner:서명', 'returnCheck:확인', 'note:비고']);
  assert.deepEqual(plain(M.FIELDS), labels.map(item => item.split(':')[0]), 'model and table use the same column order');
  assert.match(view, /const editable = \(\) => state\.canWrite && !phone\.matches && !state\.loading;/);
  assert.match(view, /const EXCELJS_URL = 'https:\/\/cdn\.jsdelivr\.net\/npm\/exceljs@4\.4\.0\/dist\/exceljs\.min\.js';/, 'same Excel tool as 계획정비 pages, loaded only when used');
  assert.doesNotMatch(html, /exceljs/, 'not loaded with the page');
  const css = read('maintenance/tag-management.css');
  assert.match(css, /\.tgm-table tr\.is-done td \{ background: var\(--tgm-done\);/, 'returned rows grey like the Excel');
  assert.match(css, /@media screen and \(max-width: 768px\) \{\s+\.tgm-pc-only \{ display: none !important; \}/);
});
