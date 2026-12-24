// 업무일지 목록: 서버는 며칠씩 읽어 내보내고, 화면은 필요한 날짜만 받는다
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { onRequestGet } from '../functions/api/shift-logs.js';

const read = file => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const ROLES = ['파트장', 'TGO', 'BCO1', 'BCO2', 'TO', 'BO1', 'BO2'];
const dayAfter = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);

/* ───────── 서버 ───────── */

function server(t, { days = 12, fail = () => false } = {}) {
  const raw = new DatabaseSync(':memory:');
  raw.exec(`
    CREATE TABLE users(employee_no TEXT PRIMARY KEY,name TEXT,role TEXT,is_active INTEGER);
    CREATE TABLE employees(employee_no TEXT PRIMARY KEY,default_role TEXT,position TEXT);
    CREATE TABLE shift_log_sessions(token_hash TEXT PRIMARY KEY,employee_no TEXT,expires_at TEXT,last_used_at TEXT);
    CREATE TABLE shift_logs(id TEXT PRIMARY KEY,work_date TEXT,shift TEXT,role TEXT,team TEXT,author TEXT,
      author_id TEXT,author_role TEXT,status TEXT,log_json TEXT,revision INTEGER,created_at TEXT,updated_at TEXT,
      last_modified_by TEXT,last_modified_by_id TEXT);
    CREATE TABLE shift_log_attachments(id TEXT PRIMARY KEY,log_id TEXT,original_name TEXT,content_type TEXT,file_size INTEGER,created_at TEXT);
    CREATE TABLE legacy_logs(legacy_diary_id TEXT PRIMARY KEY,work_date TEXT,shift TEXT,role TEXT,status TEXT);
    CREATE TABLE legacy_attachments(id INTEGER PRIMARY KEY,legacy_diary_id TEXT,file_name TEXT,mime_type TEXT,file_size INTEGER,uploaded_at TEXT);
    INSERT INTO users VALUES('9100001','시험가','user',1);
    INSERT INTO employees VALUES('9100001','user','BO1');
  `);
  raw.prepare('INSERT INTO shift_log_sessions VALUES(?,?,?,?)').run(createHash('sha256').update('a').digest('hex'), '9100001', '2099-01-01', '2027-01-01');

  const add = (date, shift, role) => raw.prepare('INSERT INTO shift_logs VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(
    `${date}|${shift}|${role}`, date, shift, role, '1파트', '시험가', '9100001', 'user', '임시저장',
    JSON.stringify({ entries: [{ content: `${date} ${role} "따옴표"와 줄\n바꿈` }] }), 1, `${date}T01:00:00Z`, `${date}T02:00:00Z`, '', '');
  for (let day = 0; day < days; day += 1) {
    for (const role of [...ROLES].reverse()) for (const shift of ['DS', 'NS']) add(dayAfter('2026-12-25', -day), shift, role);
  }

  const seen = [];
  const DB = {
    prepare(sql) {
      const text = sql.replace(/\s+/g, ' ').trim();
      let args = [];
      return {
        bind(...values) { args = values; return this; },
        async first() { return raw.prepare(sql).get(...args) || null; },
        async all() {
          seen.push({ text, args });
          if (fail(text, seen)) throw new Error('D1 오류');
          return { success: true, results: raw.prepare(sql).all(...args) };
        },
        async run() { return { success: true, meta: { changes: Number(raw.prepare(sql).run(...args).changes) } }; }
      };
    }
  };
  t.mock.method(console, 'error', () => {});
  t.mock.method(console, 'warn', () => {});
  t.after(() => raw.close());
  return {
    raw, seen,
    rowReads: () => seen.filter(({ text }) => text.startsWith('SELECT * FROM shift_logs')),
    get: (query = '', token = 'a') => onRequestGet({
      env: { DB },
      request: new Request(`https://fixture.invalid/api/shift-logs${query}`, { headers: { Authorization: `Bearer ${token}` } }),
      waitUntil() {}
    })
  };
}

const keys = logs => logs.map(log => log.id);

test('전체 목록은 최근 날짜 · N/S · 보직 순서로 빠짐없이 온다', async t => {
  const s = server(t);
  const response = await s.get();
  assert.equal(response.status, 200);
  assert.match(response.headers.get('Content-Type'), /^application\/json/);
  assert.match(response.headers.get('Cache-Control'), /no-store/);

  const text = await response.text();
  const body = JSON.parse(text);
  const wanted = Array.from({ length: 12 }, (_, day) => dayAfter('2026-12-25', -day))
    .flatMap(date => ['NS', 'DS'].flatMap(shift => ROLES.map(role => `${date}|${shift}|${role}`)));
  assert.deepEqual(keys(body.logs), wanted);
  assert.equal(body.totalCount, wanted.length);
  assert.equal(body.logs[0].entries[0].content, '2026-12-25 파트장 "따옴표"와 줄\n바꿈');
  assert.equal(text, JSON.stringify({ ok: true, logs: body.logs, totalCount: body.totalCount }), '한꺼번에 만들던 때와 글자까지 같다');
});

test('한 번에 5일치까지만 읽는다', async t => {
  const s = server(t, { days: 23 });
  assert.equal((await (await s.get()).json()).totalCount, 23 * 14);
  assert.equal(s.rowReads().length, 5);
  for (const { text, args } of s.rowReads()) {
    assert.match(text, /work_date >= \? AND work_date <= \?/);
    assert.ok(args[1] <= dayAfter(args[0], 4), args.join());
  }
});

test('받는 쪽이 다 받기 전에는 두 묶음까지만 미리 읽고, 그만두면 더 읽지 않는다', async t => {
  const s = server(t, { days: 60 });
  const reader = (await s.get()).body.getReader();
  await reader.read();
  await new Promise(resolve => setTimeout(resolve, 30));
  const early = s.rowReads().length;
  assert.ok(early <= 4, `${early}번 읽음`);
  await reader.cancel();
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.ok(s.rowReads().length <= early + 1);
});

test('기간 · 날짜 · 근무 조건이 맞는 것만 온다', async t => {
  const s = server(t);
  const ids = async query => keys((await (await s.get(query)).json()).logs);
  assert.deepEqual([...new Set((await ids('?from=2026-12-20&to=2026-12-22')).map(id => id.slice(0, 10)))], ['2026-12-22', '2026-12-21', '2026-12-20']);
  assert.equal((await ids('?from=2026-12-24')).length, 28);
  assert.equal((await ids('?to=2026-12-15')).length, 28);
  assert.equal((await ids('?shift=NS')).length, 12 * 7);
  assert.deepEqual(await ids('?date=2026-12-23&shift=DS'), ROLES.map(role => `2026-12-23|DS|${role}`));
  assert.equal((await ids('?date=2026-12-23&from=2026-12-01&to=2026-12-31')).length, 14, '날짜 하나를 물으면 기간은 보지 않는다');
  assert.deepEqual(await (await s.get('?date=2030-01-01')).json(), { ok: true, logs: [], totalCount: 0 });
  assert.deepEqual(await (await s.get('?from=2030-01-01')).json(), { ok: true, logs: [], totalCount: 0 });
  assert.equal((await s.get('?from=2026-13-40')).status, 400);
  assert.equal((await s.get('', 'x')).status, 401);
});

test('날짜 하나를 묻는 요청은 예전처럼 일지를 한 번만 읽는다', async t => {
  const s = server(t);
  await (await s.get('?date=2026-12-23&shift=DS')).json();
  assert.equal(s.seen.filter(({ text }) => text.includes('FROM shift_logs')).length, 1);
});

test('첨부파일이 제자리에 붙고, 첨부 조회가 안 돼도 일지는 온다', async t => {
  const s = server(t);
  s.raw.exec("INSERT INTO shift_log_attachments VALUES('f1','2026-12-14|DS|TO','사진.jpg','image/jpeg',10,'2026-12-14')");
  const logs = (await (await s.get()).json()).logs;
  assert.deepEqual(logs.filter(log => log.attachments.length).map(log => [log.id, log.attachments[0].fileName || log.attachments[0].name]), [['2026-12-14|DS|TO', '사진.jpg']]);

  const broken = server(t, { fail: text => text.includes('FROM shift_log_attachments') });
  const body = await (await broken.get()).json();
  assert.equal(body.totalCount, 12 * 14);
  assert.ok(body.logs.every(log => log.attachmentLoadStatus === 'partial'));
});

test('처음부터 못 읽으면 오류로 답하고, 보내는 중에 못 읽으면 끊긴 목록이 온다', async t => {
  assert.equal((await server(t, { fail: text => text.startsWith('SELECT DISTINCT') }).get()).status, 500);
  assert.equal((await server(t, { fail: text => text.startsWith('SELECT * FROM shift_logs') }).get()).status, 500);

  const halfway = server(t, { days: 40, fail: (text, seen) => text.startsWith('SELECT * FROM shift_logs') && seen.filter(call => call.text === text).length === 5 });
  const response = await halfway.get();
  assert.equal(response.status, 200);
  await assert.rejects(response.json(), '빠진 목록이 온전한 목록처럼 읽히면 안 된다');
});

/* ───────── 화면 (PC · 휴대폰 같은 코드) ───────── */

/* 이름이 같은 함수가 여러 번 나오면 마지막 것이 실제로 쓰인다. */
function lastFunction(source, name) {
  const start = source.lastIndexOf(`function ${name}(`);
  assert.notEqual(start, -1, name);
  const end = (from, open, close) => {
    let depth = 0;
    for (let at = from; ; at += 1) {
      if (source[at] === open) depth += 1;
      else if (source[at] === close && (depth -= 1) === 0) return at + 1;
    }
  };
  const bodyAt = source.indexOf('{', end(source.indexOf('(', start), '(', ')'));
  return (/async\s+$/.test(source.slice(0, start)) ? 'async ' : '') + source.slice(start, end(bodyAt, '{', '}'));
}

function page(source, { logs = [], server: answer = () => [] } = {}) {
  const calls = [], toasts = [];
  const box = {
    console: { log() {}, error() {}, warn() {} }, URLSearchParams, calls, toasts,
    appState: { selectedDate: new Date('2027-01-03T00:00:00'), logs },
    localLogs: [], token: 'a', status: 0,
    formatInputDate: date => [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(part => String(part).padStart(2, '0')).join('-'),
    getShiftLogSessionToken: () => box.token,
    getShiftLogGroupKey: log => `${log.date}|${log.shift}|${log.role}`,
    isReadOnlyLegacyShiftLog: log => log.source === 'legacy',
    readLocalShiftLogsForMigration: () => box.localLogs,
    migrateLocalShiftLogsToServer: async list => ({ logs: list, completed: true }),
    loadLegacyLogsForSelectedDate: async () => { calls.push('예전'); },
    renderLogTable: () => { calls.push('그리기'); }, updateShiftMemberCardStates() {},
    showToast: message => toasts.push(message),
    loadSharedShiftLogsFromServer: async (query = '') => {
      calls.push(query || '(전체)');
      if (box.status) throw Object.assign(new Error('실패'), { status: box.status });
      return answer(query);
    },
    ShiftLogApiError: class extends Error {},
    runSearchBeforeSharedSync: async () => { calls.push('찾기'); },
    elements: { searchForm: { elements: { startDate: { value: '' }, endDate: { value: '' } } } }
  };
  vm.createContext(box);
  for (const name of ['getSharedShiftLogRange', 'loadSharedShiftLogsInRange', 'replaceSharedShiftLogsInRange', 'refreshSharedShiftLogsInState', 'loadLogs', 'refreshLogsAfterMove', 'runSearch']) {
    vm.runInContext(lastFunction(source, name), box);
  }
  return box;
}

const log = (date, content = '', extra = {}) => ({ id: `${date}|DS|TO`, date, shift: 'DS', role: 'TO', content, ...extra });
const plain = value => JSON.parse(JSON.stringify(value));

for (const [name, source, html] of [
  ['PC', read('script.js'), read('index.html')],
  ['휴대폰', read('mobile-app/mobile-runtime-v14.js'), read('mobile-app/index.html')]
]) {
  test(`${name}: 보고 있는 날짜의 7일 전부터 다음 날까지만 받는다`, async () => {
    const p = page(source);
    assert.deepEqual(plain(p.getSharedShiftLogRange()), { from: '2026-12-27', to: '2027-01-04' });
    assert.deepEqual(plain(p.getSharedShiftLogRange('2026-12-31T00:00:00')), { from: '2026-12-24', to: '2027-01-01' });
    assert.equal(p.formatInputDate(p.appState.selectedDate), '2027-01-03', '보고 있는 날짜는 바뀌지 않는다');
    await p.refreshSharedShiftLogsInState();
    assert.deepEqual(p.calls, ['?from=2026-12-27&to=2027-01-04']);
  });

  test(`${name}: 받은 날짜만 바꾸고 다른 날짜와 순서는 그대로 둔다`, async () => {
    const legacy = log('2027-01-02', '예전 시스템', { source: 'legacy' }), other = log('2026-11-11', '예전 시스템', { source: 'legacy' });
    const p = page(source, {
      logs: [log('2027-01-09'), log('2027-01-03', '옛 글'), log('2027-01-02', '지워진 일지'), log('2026-12-20'), legacy, other],
      server: () => [log('2027-01-03', '새 글'), log('2026-12-30', '새로 생긴 일지')]
    });
    await p.refreshSharedShiftLogsInState();
    assert.deepEqual(p.appState.logs.map(item => `${item.date} ${item.content}`.trim()),
      ['2027-01-09', '2027-01-03 새 글', '2026-12-30 새로 생긴 일지', '2026-12-20', '2027-01-02 예전 시스템', '2026-11-11 예전 시스템']);

    const q = page(source, { logs: [legacy, other], server: () => [log('2027-01-02', '공용')] });
    await q.refreshSharedShiftLogsInState();
    assert.deepEqual(q.appState.logs.map(item => item.content), ['공용', '예전 시스템'], '공용 일지로 받은 날은 예전 시스템 사본을 뺀다');
  });

  test(`${name}: 못 받으면 가진 목록을 그대로 두고 알려 준다`, async () => {
    const p = page(source, { logs: [log('2027-01-03', '가진 글')] });
    p.status = 500;
    await p.refreshLogsAfterMove();
    assert.deepEqual(p.appState.logs.map(item => item.content), ['가진 글']);
    assert.match(p.toasts.join(), /최신 업무일지를 불러오지 못했습니다/);
    p.toasts.length = 0;
    p.status = 401;
    await p.refreshLogsAfterMove();
    assert.deepEqual(p.toasts, [], '로그인이 만료되면 로그인 화면이 대신 알린다');
  });

  test(`${name}: 첫 화면도 앞뒤 며칠만 받고, 브라우저에 남은 옛 일지를 옮길 때만 전체와 견준다`, async () => {
    const p = page(source, { server: () => [log('2027-01-03')] });
    await p.loadLogs();
    assert.deepEqual(p.calls, ['?from=2026-12-27&to=2027-01-04']);
    assert.equal(p.appState.logs.length, 1);
    p.localLogs = [log('2026-08-01')];
    p.calls.length = 0;
    await p.loadLogs();
    assert.deepEqual(p.calls, ['(전체)']);
  });

  test(`${name}: [조회]는 조회 기간을 받아서 찾는다`, async () => {
    const p = page(source);
    const { startDate, endDate } = p.elements.searchForm.elements;
    Object.assign(startDate, { value: '2026-10-01' }); Object.assign(endDate, { value: '2026-12-31' });
    await p.runSearch();
    assert.deepEqual(p.calls, ['?from=2026-10-01&to=2026-12-31', '찾기']);

    p.calls.length = 0;
    p.status = 500;
    await p.runSearch();
    assert.deepEqual(p.calls, ['?from=2026-10-01&to=2026-12-31'], '빠진 채로 찾아 "결과 없음"을 보이지 않는다');
    assert.match(p.toasts.join(), /다시 조회해 주세요/);

    p.status = 0;
    for (const [from, to] of [['', '2026-12-31'], ['2026-12-31', '2026-10-01']]) {
      p.calls.length = 0;
      startDate.value = from; endDate.value = to;
      await p.runSearch();
      assert.deepEqual(p.calls, ['찾기'], '기간이 잘못됐으면 받지 않고 기존 안내로 넘긴다');
    }
  });

  test(`${name}: 전체를 받는 곳은 옛 일지를 옮길 때 한 곳뿐이다`, () => {
    const everywhere = source.match(/loadSharedShiftLogsFromServer\(\s*\)/g) || [];
    assert.equal(everywhere.length, 1);
    assert.ok(lastFunction(source, 'loadLogs').includes(everywhere[0]));
    assert.match(html, /diaryList=20261225-v1/);
  });
}

test('휴대폰: 첫 목록이 늦게 와도 그 사이 옮긴 날짜의 일지를 지우지 않는다', async () => {
  const p = page(read('mobile-app/mobile-runtime-v14.js'), { logs: [log('2027-01-02', '옮긴 날짜의 일지')] });
  let arrive;
  Object.assign(p, {
    state: {}, setStatus() {}, withTimeout: promise => promise,
    getSelectedDateIso: () => p.formatInputDate(p.appState.selectedDate),
    createSelectedDateQuery: () => `?from=${p.getSelectedDateIso()}&to=${p.getSelectedDateIso()}`,
    originalLoadSharedShiftLogsFromServer: () => new Promise(resolve => { arrive = resolve; })
  });
  vm.runInContext(lastFunction(read('mobile-app/mobile-startup.js'), 'loadCurrentDateSharedLogs'), p);
  const first = p.loadCurrentDateSharedLogs();
  p.appState.selectedDate = new Date('2027-01-02T00:00:00');
  arrive([log('2027-01-03', '첫 목록')]);
  await first;
  assert.deepEqual(p.appState.logs.map(item => item.content), ['첫 목록', '옮긴 날짜의 일지']);
});

test('작성창을 열 때도 같은 기간을 새로 받는다', () => {
  const source = read('maintenance/diary-safe-save-v1.js');
  assert.match(source, /const range = getSharedShiftLogRange\(`\$\{day\}T00:00:00`\);/);
  assert.match(source, /loadSharedShiftLogsInRange\(range\)/);
  assert.match(source, /replaceSharedShiftLogsInRange\(logs, range\);/);
});
