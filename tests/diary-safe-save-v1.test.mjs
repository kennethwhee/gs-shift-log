// 업무일지 작성 안전장치: 서버 저장 규칙 · 이전 내용 보관 · 합치기 · PC/휴대폰 연결
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { onRequestPost, onRequestDelete } from '../functions/api/shift-logs.js';
import { recordShiftLogHistory, sameShiftLogContent } from '../functions/_shared/shift-log-history-v1.js';

const read = file => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const hash = value => createHash('sha256').update(value).digest('hex');
const line = (id, content, extra = {}) => ({ id, category: '인계사항', time: '', tag: '', content, ...extra });
const diary = (extra = {}) => ({ id: 'diary-1', date: '2026-12-24', shift: 'DS', role: 'BO1', team: '3파트', status: '임시저장', entries: [line('e1', '첫 줄')], ...extra });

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
  `);
  for (const [token, id, name, role] of [['a', '9100001', '시험가', 'user'], ['b', '9100002', '시험나', 'user'], ['admin', '9100003', '시험관리', 'super_admin']]) {
    raw.prepare('INSERT INTO users VALUES(?,?,?,1)').run(id, name, role);
    raw.prepare('INSERT INTO employees VALUES(?,?,?)').run(id, 'user', 'BO1');
    raw.prepare('INSERT INTO shift_log_sessions VALUES(?,?,?,?)').run(hash(token), id, '2099-01-01', '2026-12-24');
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
  t.mock.method(console, 'error', () => {});   // 석회석·점검 자동 처리 표가 없어 나오는 기록은 이 시험과 상관없다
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
  return {
    raw, DB,
    save: (log, { token = 'a', revision = log.serverRevision || 0, action = 'save', ...extra } = {}) => call(onRequestPost, 'shift-logs', 'POST', token, { action, log, expectedRevision: revision, ...extra }),
    remove: (id, revision, token = 'a') => call(onRequestDelete, `shift-logs?id=${id}&revision=${revision}`, 'DELETE', token, {}),
    lines: (id = 'diary-1') => { const row = raw.prepare('SELECT log_json FROM shift_logs WHERE id=?').get(id); return row && JSON.parse(row.log_json).entries.map(entry => entry.content); },
    history: () => { try { return raw.prepare('SELECT * FROM shift_log_history ORDER BY rowid').all().map(row => ({ ...row, lines: JSON.parse(row.log_json).entries.map(entry => entry.content) })); } catch { return []; } }
  };
}

/* ───────── 서버 ───────── */

test('창을 연 때보다 새 버전이 있으면 저장을 거절하고, 저장된 내용은 그대로다', async t => {
  const s = server(t);
  const first = await s.save(diary(), { saveId: 'a-1' });
  assert.equal(first.status, 201);
  const other = await s.save({ ...diary({ id: 'diary-2' }), entries: [line('x', '나중 사람이 새로 쓴 글')] }, { token: 'b', saveId: 'b-1' });
  assert.equal(other.status, 409);
  assert.equal(other.body.currentLog.id, 'diary-1');
  assert.deepEqual(s.lines(), ['첫 줄']);
  assert.deepEqual(s.history(), []);
});

test('응답을 못 받은 내 저장을 다시 보내면 이어서 저장하고, 그 사이 다른 사람이 저장했으면 거절한다', async t => {
  const s = server(t);
  await s.save(diary(), { saveId: 'a-1' });
  const retry = await s.save(diary({ entries: [line('e1', '첫 줄'), line('e2', '더 쓴 줄')] }), { revision: 0, saveId: 'a-2', unconfirmedSaveIds: ['a-1'] });
  assert.equal(retry.status, 200, JSON.stringify(retry.body));
  assert.deepEqual(s.lines(), ['첫 줄', '더 쓴 줄']);
  assert.equal(retry.body.log.lastSaveId, 'a-2');

  const b = await s.save({ ...retry.body.log, entries: [line('e1', '나가 고침')] }, { token: 'b', saveId: 'b-1' });
  assert.equal(b.status, 200);
  const late = await s.save(diary({ entries: [line('e1', '옛 화면 글')] }), { revision: 1, saveId: 'a-3', unconfirmedSaveIds: ['a-1', 'a-2'] });
  assert.equal(late.status, 409);
  assert.deepEqual(s.lines(), ['나가 고침']);
});

test('저장 식별값이 없거나 이상하면 재시도로 보지 않는다', async t => {
  const s = server(t);
  await s.save(diary());
  for (const unconfirmedSaveIds of [[''], [null], 'x', [{}], ['<script>'], undefined]) {
    assert.equal((await s.save(diary({ entries: [line('e1', '덮기')] }), { revision: 0, unconfirmedSaveIds })).status, 409);
  }
  assert.deepEqual(s.lines(), ['첫 줄']);
});

for (const [name, change] of [['작성일을', { date: '2026-12-23' }], ['근무를', { shift: 'NS' }], ['보직을', { role: 'BO2' }]]) {
  test(`저장된 일지의 ${name} 바꿔 저장하면 거절한다`, async t => {
    const s = server(t);
    const first = await s.save(diary());
    const moved = await s.save({ ...first.body.log, ...change, entries: [line('e1', '다른 날 내용')] });
    assert.equal(moved.status, 400);
    assert.match(moved.body.message, /작성일·근무·보직은 바꿀 수 없습니다/);
    assert.deepEqual(s.lines(), ['첫 줄']);
  });
}

test('내용이 바뀌는 저장·동기화·삭제 직전의 일지를 남기고, 그대로인 저장은 남기지 않는다', async t => {
  const s = server(t);
  let log = (await s.save(diary(), { saveId: 'a-1' })).body.log;
  log = (await s.save({ ...log, entries: [line('e1', '둘째 판')] }, { saveId: 'a-2' })).body.log;
  log = (await s.save(log, { saveId: 'a-3' })).body.log;                                              // 바뀐 것 없음
  assert.deepEqual(s.history().map(row => [row.revision, row.lines, row.replaced_action, row.replaced_by]), [[1, ['첫 줄'], 'save', '시험가']]);

  // 예전에 가져온 그대로인 일지만 [동기화]로 바뀐다(직접 쓴 일지는 tests/diary-sync-guard-v1.test.mjs)
  s.raw.prepare("UPDATE shift_logs SET log_json=json_set(json_remove(log_json,'$.writtenHereAt'),'$.legacyDiaryId','POCHEON#1')").run();
  const synced = await s.save({ ...log, legacyDiaryId: 'POCHEON#1', entries: [line('l1', '예전 시스템 글')] }, { token: 'b', action: 'manual_migrate' });
  assert.equal(synced.status, 200, JSON.stringify(synced.body));
  assert.deepEqual(s.history().at(-1).lines, ['둘째 판']);
  assert.equal(s.history().at(-1).replaced_action, 'manual_migrate');
  assert.equal(s.history().at(-1).replaced_by, '시험나');

  const { id, revision } = s.raw.prepare('SELECT id, revision FROM shift_logs').get();
  const removed = await s.remove(id, revision, 'admin');
  assert.equal(removed.status, 200, JSON.stringify(removed.body));
  assert.equal(s.lines(), undefined);
  assert.deepEqual(s.history().at(-1).lines, ['예전 시스템 글']);
  assert.equal(s.history().at(-1).replaced_action, 'delete');
  assert.equal(s.history().length, 3);

  // 지운 뒤 같은 id로 다시 만든 일지도 예전 기록을 덮지 않는다
  const again = (await s.save({ ...diary(), id })).body.log;
  assert.equal(again.serverRevision, 1);
  await new Promise(resolve => setTimeout(resolve, 3));
  await s.save({ ...again, entries: [line('e1', '다시 만든 일지')] });
  assert.equal(s.history().length, 4);
  assert.ok(s.history().some(row => row.lines[0] === '첫 줄' && row.replaced_by === '시험가'));
});

test('90일이 지난 이전 내용은 지운다', async t => {
  const s = server(t);
  let log = (await s.save(diary())).body.log;
  const user = { name: '시험가', employeeNo: '9100001' };
  await recordShiftLogHistory(s.DB, { existingLog: log, nextLog: { ...log, entries: [] }, user, action: 'save', now: '2026-01-01T00:00:00.000Z' });
  assert.equal(s.history().length, 1);
  log = (await s.save({ ...log, entries: [line('e1', '새 내용')] })).body.log;
  const [row] = s.history();
  assert.equal(s.history().length, 1);
  assert.notEqual(row.replaced_at, '2026-01-01T00:00:00.000Z');
});

test('이전 내용 보관에 실패해도 저장은 된다', async t => {
  const s = server(t);
  const log = (await s.save(diary())).body.log;
  s.raw.exec('CREATE VIEW shift_log_history AS SELECT 1 AS broken');
  const saved = await s.save({ ...log, entries: [line('e1', '그래도 저장')] });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual(s.lines(), ['그래도 저장']);
});

test('저장한 사람·시각·버전만 다르면 같은 내용이다', () => {
  const log = diary({ updatedAt: '1', serverRevision: 1, lastSaveId: 'a', lastModifiedBy: '가', attachments: [] });
  assert.equal(sameShiftLogContent(log, { ...log, updatedAt: '2', serverRevision: 2, lastSaveId: 'b', lastModifiedBy: '나', attachments: [{ id: 1 }] }), true);
  assert.equal(sameShiftLogContent(log, { ...log, status: '결재요청' }), false);
  assert.equal(sameShiftLogContent(log, { ...log, operationStatus: '정지' }), false);
});

/* ───────── 합치기 ───────── */

function core() {
  const window = { addEventListener() {}, crypto: { randomUUID: () => 'new-id' } };
  vm.runInNewContext(read('maintenance/diary-safe-save-v1.js'), { window, document: { addEventListener() {} }, console, JSON });
  return window.GSDiarySafeSave.core;
}
const texts = merged => Array.from(merged.entries, entry => entry.content);

test('저장된 줄과 내가 쓴 줄을 모두 남긴다', () => {
  const { mergeEntries } = core();
  const merged = mergeEntries([], [line('m1', '내 줄')], [line('t1', '먼저 저장된 줄')]);
  assert.deepEqual(texts(merged), ['먼저 저장된 줄', '내 줄']);
  assert.deepEqual({ ...merged.report }, { added: 1, changed: 0, removed: 0, both: 0 });
});

test('내가 손대지 않은 줄은 저장된 쪽을 따르고, 나만 고친 줄은 내 것을 쓴다', () => {
  const { mergeEntries } = core();
  const base = [line('1', '하나'), line('2', '둘'), line('3', '셋')];
  const merged = mergeEntries(base, [line('1', '하나'), line('2', '둘(내가 고침)'), line('3', '셋')], [line('1', '하나(상대가 고침)'), line('2', '둘'), line('3', '셋'), line('4', '넷')]);
  assert.deepEqual(texts(merged), ['하나(상대가 고침)', '둘(내가 고침)', '셋', '넷']);
  assert.equal(merged.report.changed, 1);
});

test('같은 줄을 서로 다르게 고치면 둘 다 남긴다', () => {
  const { mergeEntries } = core();
  const merged = mergeEntries([line('1', '원래')], [line('1', '내 글')], [line('1', '상대 글')]);
  assert.deepEqual(texts(merged), ['상대 글', '내 글']);
  assert.notEqual(merged.entries[0].id, merged.entries[1].id);
  assert.equal(merged.report.both, 1);
});

test('내가 지운 줄은 그 사이 고쳐지지 않았을 때만 지운다', () => {
  const { mergeEntries } = core();
  const base = [line('1', '지울 줄'), line('2', '고쳐진 줄')];
  const merged = mergeEntries(base, [], [line('1', '지울 줄'), line('2', '고쳐진 줄(상대)')]);
  assert.deepEqual(texts(merged), ['고쳐진 줄(상대)']);
  assert.equal(merged.report.removed, 1);
});

test('이미 저장된 같은 줄은 두 번 넣지 않는다(다시 저장·다시 불러오기)', () => {
  const { mergeEntries } = core();
  const mine = [line('m1', '같은 글', { time: '10:00' }), line('m2', '새 글')];
  const merged = mergeEntries([], mine, [line('t9', '같은  글', { time: '10:00' })]);
  assert.deepEqual(texts(merged), ['같은  글', '새 글']);
  assert.deepEqual(texts(mergeEntries([], mine, mine)), ['같은 글', '새 글']);
  assert.equal(mergeEntries([line('1', '지움')], [], []).report.removed, 0);
});

test('운전현황은 나만 고쳤을 때만 내 값을 쓴다', () => {
  const { mergeOperation } = core();
  const value = content => ({ content, operationItems: [{ name: '2호기 주보일러', type: 'normal', content }] });
  assert.equal(mergeOperation(value('운전'), value('정지'), value('운전')), 'mine');
  assert.equal(mergeOperation(value('운전'), value('운전'), value('정지')), 'saved');
  assert.equal(mergeOperation(value('운전'), value('정지'), value('정지')), 'saved');
  assert.equal(mergeOperation(value('운전'), value('정지'), value('기동 중')), 'both');
  assert.equal(mergeOperation(null, null, value('정지')), 'saved', '파트장 일지는 운전현황을 보관하지 않는다');
});

/* ───────── PC · 휴대폰 연결 ───────── */

const pc = read('script.js'), mobile = read('mobile-app/mobile-runtime-v14.js');
const handover = read('maintenance/diary-handover-v1.js');
const pcHtml = read('index.html'), mobileHtml = read('mobile-app/index.html');
const compact = text => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, '').replace(/,(?=[)}\]])/g, '');

test('안전장치 파일을 작성창 코드보다 먼저 불러온다', () => {
  for (const [html, runtime] of [[pcHtml, 'src="script.js?'], [mobileHtml, 'src="/mobile-app/mobile-runtime-v14.js?']]) {
    assert.match(html, /<link rel="stylesheet" href="\/maintenance\/diary-safe-save-v1\.css\?v=/);
    const at = html.indexOf('<script src="/maintenance/diary-safe-save-v1.js?v=');
    assert.ok(at > 0 && at < html.indexOf(runtime));
  }
  assert.match(pcHtml, /diary-safe-save-v1\.js\?v=[^"]+" defer>/, 'script.js도 defer라 순서가 지켜진다');
});

for (const [name, source] of [['PC', compact(pc)], ['휴대폰', compact(mobile)]]) {
  test(`${name}: 저장은 창을 연 때의 버전을 기준으로 하고, 충돌해도 창을 닫지 않는다`, () => {
    assert.ok(source.includes('letlogEditorBase=null;'));
    const conflict = source.slice(source.indexOf('functionhandleShiftLogConflict('));
    assert.match(conflict.slice(0, 1500), /GSDiarySafeSave\??\.resolveConflict\(/);
    assert.ok(source.includes('GSDiarySafeSave.open(') && source.includes('GSDiarySafeSave?.saving()') && source.includes('GSDiarySafeSave?.saved(') && source.includes('GSDiarySafeSave?.keepNow()'));
  });
  test(`${name}: 운전현황을 이 기기에 따로 저장한 값에서 읽지 않는다`, () => {
    assert.ok(!source.includes('gsShiftLog.operationStatus'));
    assert.ok(source.includes('functionfindOperationStatusForShift('));
  });
  test(`${name}: 추가하지 않은 [+] 칸의 글을 보관하고 되살린다`, () => {
    assert.match(source, /diaryContextEntryDrafts=\{hasPending:.*?,clear:.*?,blockSave:.*?,exportPending:.*?,restorePending:/);
  });
  test(`${name}: 4.5층 · 10:20처럼 숫자가 이어지는 글의 앞 숫자를 떼지 않는다`, () => {
    const rules = [...`${name === 'PC' ? pc : mobile}\n${handover}`.matchAll(/\/\^(?:\\s\*)?\(\?:\\d\+\\s\*\[\.\)\\-:：?\](\(\?!\\d\))?\\s\*\|\[①②③④⑤⑥⑦⑧⑨⑩\]\\s\*\)\/u?/g)];
    assert.equal(rules.length, 6);
    for (const [rule, guard] of rules) {
      assert.ok(guard, rule);
      const pattern = new RegExp(rule.slice(1, rule.lastIndexOf('/')), 'u');
      for (const text of ['4.5층 배관', '10.22 목요일', '22.9kV', '2-1 Conveyor']) assert.equal(text.replace(pattern, ''), text);
      for (const text of ['1. 점검', '2) 점검', '3- 점검', '④점검']) assert.equal(text.replace(pattern, ''), '점검');
    }
  });
}

test('PC [결재요청]은 확인창을 거치는 연결 하나만 있다', () => {
  assert.ok(!compact(pc).includes('bindClick(elements.requestApprovalButton'));
  assert.match(compact(pc), /if\(document\.readyState!=="complete"\)\{document\.addEventListener\("DOMContentLoaded",scheduleMemberDraftBeforeApprovalRequestFlow,/);
});

test('휴대폰 실행 파일 주소는 세 곳이 같다', () => {
  const urls = [...mobileHtml.matchAll(/\/mobile-app\/mobile-runtime-v14\.js\?[^"]+/g)].map(match => match[0].replaceAll('&amp;', '&'));
  assert.equal(urls.length, 3);
  assert.equal(new Set(urls).size, 1);
});

test('PC 상세보기 [결재요청]은 다른 연결이 끝난 뒤에 묶는다', () => {
  assert.match(compact(pc), /if\(document\.readyState!=="complete"\)\{document\.addEventListener\("DOMContentLoaded",startDetailRequestApprovalFinal,/);
});
