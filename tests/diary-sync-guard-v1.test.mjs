// [동기화]가 GS Shift Log에서 쓴 일지를 바꾸지 않는지: 서버 규칙 · 보직 선택창 · PC/휴대폰 연결
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { onRequestPost, onRequestDelete } from '../functions/api/shift-logs.js';
import { isWrittenHere } from '../functions/_shared/diary-sync-guard-v1.js';

const read = file => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const hash = value => createHash('sha256').update(value).digest('hex');
const line = (id, content) => ({ id, category: '인계사항', time: '', tag: '', content });
const diary = (extra = {}) => ({ id: 'diary-1', date: '2027-01-01', shift: 'DS', role: 'BO1', team: '3파트', status: '임시저장', entries: [line('e1', '직접 쓴 줄')], ...extra });
const imported = (content = '예전 시스템 글', extra = {}) => diary({ id: 'legacy-OLD#1', legacyDiaryId: 'OLD#1', author: '예전작성', status: '임시저장', entries: [line('l1', content)], ...extra });

function server(t) {
  const raw = new DatabaseSync(':memory:');
  raw.exec(`
    CREATE TABLE users(employee_no TEXT PRIMARY KEY,name TEXT,role TEXT,is_active INTEGER);
    CREATE TABLE employees(employee_no TEXT PRIMARY KEY,default_role TEXT,position TEXT);
    CREATE TABLE shift_log_sessions(token_hash TEXT PRIMARY KEY,employee_no TEXT,expires_at TEXT,last_used_at TEXT);
    CREATE TABLE shift_logs(id TEXT PRIMARY KEY,work_date TEXT,shift TEXT,role TEXT,team TEXT,author TEXT,
      author_id TEXT,author_role TEXT,status TEXT,log_json TEXT,revision INTEGER,created_at TEXT,updated_at TEXT,
      last_modified_by TEXT,last_modified_by_id TEXT);
    CREATE TABLE shift_log_attachments(id TEXT PRIMARY KEY,log_id TEXT);
    CREATE TABLE legacy_logs(legacy_diary_id TEXT PRIMARY KEY,work_date TEXT,shift TEXT,role TEXT,status TEXT);
    CREATE TABLE legacy_attachments(id INTEGER PRIMARY KEY,legacy_diary_id TEXT);
    INSERT INTO legacy_logs VALUES('OLD#1','2027-01-01','DS','BO1','작성중');
  `);
  for (const [token, id, name, role] of [['a', '9100001', '시험가', 'user'], ['b', '9100002', '시험나', 'user'], ['admin', '9100003', '시험관리', 'super_admin']]) {
    raw.prepare('INSERT INTO users VALUES(?,?,?,1)').run(id, name, role);
    raw.prepare('INSERT INTO employees VALUES(?,?,?)').run(id, 'user', 'BO1');
    raw.prepare('INSERT INTO shift_log_sessions VALUES(?,?,?,?)').run(hash(token), id, '2099-01-01', '2027-01-01');
  }
  const DB = {
    prepare(sql) {
      let args = [];
      return {
        bind(...values) { args = values; return this; },
        async first() { return raw.prepare(sql).get(...args) || null; },
        async all() { return { success: true, results: raw.prepare(sql).all(...args) }; },
        async run() { const done = raw.prepare(sql).run(...args); return { success: true, meta: { changes: Number(done.changes) } }; }
      };
    },
    async batch(list) { const out = []; for (const statement of list) out.push(await statement.run()); return out; }
  };
  const pending = [];
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('시험에서는 밖으로 나가지 않는다'); });
  t.mock.method(console, 'error', () => {});
  t.mock.method(console, 'log', () => {});
  t.after(async () => { await Promise.allSettled(pending); raw.close(); });
  const call = async (handler, path, method, token, body) => {
    const response = await handler({
      env: { DB },
      request: new Request(`https://fixture.invalid/api/${path}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body) }),
      waitUntil: promise => pending.push(promise)
    });
    await Promise.allSettled(pending);
    return { status: response.status, body: await response.json() };
  };
  const row = () => { const found = raw.prepare('SELECT * FROM shift_logs').get(); return found && { ...found, log: JSON.parse(found.log_json) }; };
  return {
    raw, row,
    send: (log, action = 'save', token = 'a') => call(onRequestPost, 'shift-logs', 'POST', token, { action, log, expectedRevision: action === 'manual_migrate' ? 0 : log.serverRevision || 0 }),
    sync: (log, token = 'b') => call(onRequestPost, 'shift-logs', 'POST', token, { action: 'manual_migrate', log, expectedRevision: 0 }),
    remove: () => call(onRequestDelete, `shift-logs?id=${encodeURIComponent(row().id)}&revision=${row().revision}`, 'DELETE', 'admin', {}),
    lines: () => row()?.log.entries.map(entry => entry.content),
    history: () => { try { return raw.prepare('SELECT COUNT(*) AS n FROM shift_log_history').get().n; } catch { return 0; } }
  };
}

/* ───────── 서버 ───────── */

test('직접 쓴 일지는 [동기화]로 바뀌지 않는다', async t => {
  const s = server(t);
  await s.send(diary());
  const before = s.row();
  const synced = await s.sync(imported());
  assert.equal(synced.status, 409);
  assert.equal(synced.body.conflict, true, '새로고침하지 않은 옛 화면도 지금 일지를 받아 그대로 보여 준다');
  assert.match(synced.body.message, /직접 쓴 업무일지라 그대로 두었습니다/);
  assert.deepEqual(synced.body.currentLog.entries.map(entry => entry.content), ['직접 쓴 줄']);
  assert.deepEqual(s.row(), before);
  assert.equal(s.history(), 0);
});

test('직접 쓰고 결재까지 한 일지도 그대로다', async t => {
  const s = server(t);
  await s.send(diary());
  await s.send({ ...s.row().log, serverRevision: s.row().revision }, 'request');
  await s.send({ ...s.row().log, serverRevision: s.row().revision }, 'approve', 'admin');
  const before = s.row();
  assert.equal(before.status, '결재완료');
  assert.equal((await s.sync(imported('바꿀 글', { status: '결재완료' }))).status, 409);
  assert.deepEqual(s.row(), before);
});

test('가져온 그대로인 일지는 예전 시스템의 새 내용으로 바뀐다', async t => {
  const s = server(t);
  assert.equal((await s.sync(imported())).status, 201);
  assert.equal((await s.sync(imported('예전 시스템에서 늦게 고친 글'))).status, 200);
  assert.deepEqual(s.lines(), ['예전 시스템에서 늦게 고친 글']);
  assert.equal(s.row().log.writtenHereAt, undefined);
  assert.equal(s.history(), 1, '바뀌기 전 내용은 보관한다');
});

test('가져온 뒤 여기서 고친 일지는 그대로다', async t => {
  for (const keepsLink of [true, false]) {                           // 작성창은 legacyDiaryId를 보내지 않는다
    const s = server(t);
    await s.sync(imported());
    const { legacyDiaryId, ...rest } = s.row().log;
    const saved = await s.send({ ...rest, ...(keepsLink ? { legacyDiaryId } : {}), serverRevision: s.row().revision, entries: [line('l1', '예전 시스템 글'), line('n1', '여기서 덧붙인 줄')] });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal((await s.sync(imported('바꿀 글'))).status, 409);
    assert.deepEqual(s.lines(), ['예전 시스템 글', '여기서 덧붙인 줄']);
  }
});

test('가져온 뒤 여기서 결재한 일지는 그대로다', async t => {
  const s = server(t);
  await s.sync(imported());
  assert.equal((await s.send({ ...s.row().log, serverRevision: s.row().revision }, 'request', 'admin')).status, 200);
  assert.ok(s.row().log.legacyDiaryId, '결재만 하면 예전 시스템 번호가 남아 있어 따로 표시해야 한다');
  assert.equal((await s.sync(imported('바꿀 글'))).status, 409);
  assert.equal(s.row().status, '결재요청');
});

test('손댄 표시는 서버만 붙이고 뗀다', async t => {
  const s = server(t);
  await s.sync(imported('예전 시스템 글', { writtenHereAt: '2027-01-01T00:00:00.000Z' }));
  assert.equal(s.row().log.writtenHereAt, undefined, '가져올 때 보낸 표시는 버린다');
  await s.send({ ...s.row().log, serverRevision: s.row().revision, entries: [line('l1', '고친 글')] });
  const first = s.row().log.writtenHereAt;
  assert.ok(first);
  await new Promise(resolve => setTimeout(resolve, 3));
  await s.send({ ...s.row().log, writtenHereAt: '', serverRevision: s.row().revision, entries: [line('l1', '다시 고친 글')] });
  assert.equal(s.row().log.writtenHereAt, first, '처음 손댄 시각을 지울 수 없고 저장할 때마다 바뀌지도 않는다');
  const kept = s.history();
  await s.send({ ...s.row().log, serverRevision: s.row().revision });
  assert.equal(s.history(), kept, '내용이 그대로인 저장은 이전 내용 보관에 쌓이지 않는다');
});

test('일지를 지운 뒤에는 다시 가져올 수 있다', async t => {
  const s = server(t);
  await s.send(diary());
  assert.equal((await s.remove()).status, 200);
  assert.equal((await s.sync(imported())).status, 201);
  assert.deepEqual(s.lines(), ['예전 시스템 글']);
});

test('날짜를 열 때 저절로 가져오는 것은 있는 일지를 바꾸지 않는다', async t => {
  const s = server(t);
  await s.send(diary());
  assert.equal((await s.send(imported('저절로'), 'migrate', 'admin')).status, 409);
  assert.deepEqual(s.lines(), ['직접 쓴 줄']);
});

/* ───────── 보직 선택창 ───────── */

const MODULE = read('maintenance/diary-sync-guard-v1.js');
const ROLES = ['파트장', 'TGO', 'BCO1', 'BCO2', 'TO', 'BO1', 'BO2'];

function element(value = '') {
  const classes = new Set();
  return {
    value, checked: true, disabled: false, hidden: false, textContent: '', tags: [], children: {},
    classList: { toggle: (name, on) => { classes[on ? 'add' : 'delete'](name); }, contains: name => classes.has(name) },
    closest() { return this.label; }, after(node) { this.next = node; },
    insertAdjacentHTML(_, html) { this.tags.push(html); },
    querySelector(selector) {
      if (selector === '.diary-sync-kept-tag') return this.tags.length ? { remove: () => { this.tags.length = 0; } } : null;
      if (selector === '.diary-sync-kept-note') return this.list?.next || null;
      return selector === '.current-shift-sync-role-list' ? this.list : null;
    }
  };
}

function picker(logs, { refresh = async () => 'fresh' } = {}) {
  const modal = element(), confirmButton = element(), selectAllButton = element(), toasts = [];
  modal.list = element();
  const roleInputs = ROLES.map(role => { const input = element(role); input.label = element(); return input; });
  const box = {
    console, appState: { logs }, CURRENT_SHIFT_LEGACY_SYNC_ROLES: ROLES,
    document: { createElement: () => element() },
    normalizeMemberLogRole: value => value,
    isReadOnlyLegacyShiftLog: log => log?.source === 'legacy',
    getCurrentShiftSyncRoleModalElements: () => ({ modal, roleInputs, confirmButton, selectAllButton }),
    getCurrentShiftLegacySyncContext: () => box.now,
    showToast: (...args) => toasts.push(args),
    now: { workDate: '2027-01-01', currentShift: 'DS' }
  };
  box.window = box;
  box.GSDiarySafeSave = { refreshLogs: date => refresh(date, box) };
  vm.createContext(box);
  vm.runInContext(MODULE, box);
  return { box, modal, confirmButton, selectAllButton, toasts, inputs: roleInputs, guard: box.GSDiarySyncGuard, open: () => box.GSDiarySyncGuard.openPicker(box.now), view: () => roleInputs.map(input => `${input.value}${input.disabled ? '-' : input.checked ? '+' : ''}`).join(' ') };
}
const shared = (role, extra = {}) => ({ id: role, date: '2027-01-01', shift: 'DS', role, source: 'shared-d1', ...extra });

test('여기서 쓴 일지가 있는 보직만 고를 수 없고 까닭을 보여 준다', async () => {
  const p = picker([shared('BO1'), shared('TGO', { legacyDiaryId: 'x' }), shared('TO', { legacyDiaryId: 'y', writtenHereAt: '2027-01-01T00:00:00Z' }), { ...shared('BCO1'), source: 'legacy' }, shared('BO2', { shift: 'NS' }), shared('BCO2', { date: '2026-12-31' })]);
  await p.open();
  assert.equal(p.view(), '파트장+ TGO+ BCO1+ BCO2+ TO- BO1- BO2+');
  assert.match(p.modal.list.next.textContent, /바뀌지 않습니다/);
  assert.equal(p.modal.list.next.hidden, false);
  assert.equal(p.confirmButton.disabled, false);
  assert.deepEqual([...p.guard.confirmLines(p.guard.keptRoles(p.box.now))].slice(0, 1), ['그대로 두는 보직: TO, BO1']);
});

test('창을 연 뒤 서버에서 새로 받은 일지로 다시 표시하고, 지운 일지는 다시 고를 수 있다', async () => {
  let turn = 0;
  const p = picker([shared('BO1')], { refresh: async (date, box) => { box.appState.logs = turn++ ? [] : [shared('BO1'), shared('BO2')]; } });
  await p.open();
  assert.equal(p.view(), '파트장+ TGO+ BCO1+ BCO2+ TO+ BO1- BO2-');
  p.inputs[1].checked = false;                                       // 사용자가 뺀 보직은 그대로 둔다
  await p.open();
  assert.equal(p.view(), '파트장+ TGO BCO1+ BCO2+ TO+ BO1+ BO2+');
  assert.equal(p.modal.list.next.hidden, true);
  assert.ok(p.inputs.every(input => !input.label.tags.length));
});

test('일곱 보직을 모두 여기서 썼으면 가져오기를 누를 수 없다', async () => {
  const p = picker(ROLES.map(role => shared(role)));
  await p.open();
  assert.equal(p.confirmButton.disabled, true);
  assert.equal(p.selectAllButton.disabled, true);
});

test('결과 안내에 그대로 둔 보직을 화면 순서로 적는다', () => {
  const p = picker([]);
  p.guard.showResult('2027-01-01 D/S 동기화 완료 · 가져온 일지 5건', ['BO2', '파트장']);
  p.guard.showResult('2027-01-01 D/S 동기화 완료 · 가져온 일지 7건', []);
  assert.deepEqual(p.toasts, [['2027-01-01 D/S 동기화 완료 · 가져온 일지 5건. 여기서 쓴 파트장·BO2 일지는 그대로 두었습니다.', 5000], ['2027-01-01 D/S 동기화 완료 · 가져온 일지 7건']]);
});

test('화면과 서버가 같은 기준으로 가린다', () => {
  const { guard } = picker([]);
  for (const log of [{}, { legacyDiaryId: '' }, { legacyDiaryId: 'x' }, { legacy_diary_id: 'x' }, { legacyDiaryId: 'x', writtenHereAt: '' }, { legacyDiaryId: 'x', writtenHereAt: '2027' }, null]) {
    assert.equal(guard.isWrittenHere(log), isWrittenHere(log), JSON.stringify(log));
  }
});

/* ───────── PC · 휴대폰 연결 ───────── */

const compact = text => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, '').replace(/,(?=[)}\]])/g, '');

for (const [name, html, runtime, source] of [
  ['PC', read('index.html'), 'src="script.js?', compact(read('script.js'))],
  ['휴대폰', read('mobile-app/index.html'), 'src="/mobile-app/mobile-runtime-v14.js?', compact(read('mobile-app/mobile-runtime-v14.js'))]
]) {
  test(`${name}: 선택창 · 실행 · 결과 안내가 공용 파일을 쓴다`, () => {
    const at = html.indexOf('<script src="/maintenance/diary-sync-guard-v1.js?v=');
    assert.ok(at > html.indexOf('/maintenance/diary-safe-save-v1.js?v=') && at < html.indexOf(runtime));
    for (const use of ['GSDiarySyncGuard?.openPicker(', 'GSDiarySyncGuard?.keptRoles(', 'GSDiarySyncGuard?.confirmLines(', 'GSDiarySyncGuard?.isWrittenHere(', 'GSDiarySyncGuard.showResult(']) assert.ok(source.includes(use), use);
    assert.ok(!source.includes('이전일지원본내용으로덮어씁니다'));
  });
  test(`${name}: 직전 근무 일지가 아직 없으면 어느 보직이든 앞선 일지의 운전현황에서 시작한다`, () => {
    assert.match(source, /awaitgetPreviousShiftOperationStatus\(currentRole,currentDate,currentShift\)\|\|findOperationStatusForShift\(currentRole,currentDate,currentShift,\{includeCurrentShift:(false|!1)\}\)/);
  });
}
