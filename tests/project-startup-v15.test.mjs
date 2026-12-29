// 효율팀 > 기동/정지 (STARTUP_PLANS_V1): 저장 API, 계산 모델, 화면 연결 검사
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { DatabaseSync } from 'node:sqlite';
import { onRequest, normalizePlan, normalizeShutdownPlan } from '../functions/api/startup-plans.js';

const root = new URL('../', import.meta.url);
const read = path => fs.readFileSync(new URL(path, root), 'utf8');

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
async function addUser(db, employeeNo, name, token, role = 'user') {
  db.sqlite.prepare('INSERT INTO users VALUES (?,?,?,1)').run(employeeNo, name, role);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  const hash = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
  db.sqlite.prepare('INSERT INTO shift_log_sessions VALUES (?,?,?,?)').run(hash, employeeNo, new Date(Date.now() + 3600000).toISOString(), '');
}
async function setup() {
  const db = createD1();
  await addUser(db, '1001', '이휘근', 'token-a');
  await addUser(db, '1002', '김효율', 'token-b');
  await addUser(db, '2014081', '관리자', 'token-admin');
  return db;
}
const BASE = 'https://gs-shift-log.pages.dev/api/startup-plans';
async function call(db, { method = 'GET', query = '', token = 'token-a', body, headers = {} } = {}) {
  const init = { method, headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers } };
  if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers = { 'Content-Type': 'application/json', 'X-ShiftLog-Client': 'desktop', ...init.headers };
  } else if (method !== 'GET') init.headers = { 'X-ShiftLog-Client': 'desktop', ...init.headers };
  const response = await onRequest({ request: new Request(BASE + query, init), env: { DB: db } });
  return { status: response.status, payload: await response.json() };
}
const samplePlan = () => ({
  title: '#2 BLR FBHE S/H 2-2 Start-Up Curve (Tube Rupture)', unit: 'unit2', documentDate: '2025-10-19', baseTime: '2025-10-18T14:30',
  hourFrom: -4, hourTo: 19, heating: { pivot: 550, below: 80, above: 100 },
  series: { output: { '-4': 75, '13': 170 }, temp: { '-1': 20, '0': 50, '1': 130 }, load1: { '0': 100 }, load2: { '-1': 0 } },
  events: { '-1': '#2 BLR LNG 점화', '13': 'Full Load' }, notes: '1. 일정 변동 가능',
  sand: { openingStock: 140, rows: [{ date: '2025-10-20', clock: '21:00', in: 0, use: 0, note: '기동', done: true }, { date: '2025-10-21', clock: '00:00', in: 30, use: 30, note: '신사', done: false }],
    reuse: [{ label: 'Bio 하역', count: 367, unitTon: 0.7 }],
    memo: { special: 'Bio 하역 지연 가능', issue: '', handover: '야간조 신사 2대 추가', drivers: '김기사 010-1234-5678' } }
});
let sequence = 0;
const rid = () => 'req-' + String(++sequence).padStart(4, '0') + '-0000-0000-0000';

test('startup plan API requires a signed-in session', async () => {
  const db = await setup();
  assert.equal((await call(db, { token: '' })).status, 401);
  assert.equal((await call(db, { token: 'wrong' })).status, 401);
});

test('startup plans are created, listed, read and keep empty cells distinct from zero', async () => {
  const db = await setup();
  const created = await call(db, { method: 'POST', body: { kind: 'startup', plan: samplePlan(), requestId: rid() } });
  assert.equal(created.status, 201);
  assert.equal(created.payload.item.revision, 1);
  assert.equal(created.payload.item.createdByName, '이휘근');
  assert.equal(created.payload.item.plan.series.load2['-1'], 0);
  assert.equal(created.payload.item.plan.series.load2['0'], undefined);
  const list = await call(db, { token: 'token-b', query: '?kind=startup' });
  assert.deepEqual(list.payload.items.map(item => [item.id, item.title, item.unit]), [[created.payload.item.id, samplePlan().title, 'unit2']]);
  assert.equal(list.payload.items[0].plan, undefined);
  const one = await call(db, { token: 'token-b', query: '?id=' + created.payload.item.id });
  assert.deepEqual(one.payload.item.plan.sand, samplePlan().sand);
  assert.equal((await call(db, { query: '?kind=shutdown' })).payload.items.length, 0);
});

test('a repeated create request is replayed instead of duplicated', async () => {
  const db = await setup();
  const requestId = rid();
  const first = await call(db, { method: 'POST', body: { kind: 'startup', plan: samplePlan(), requestId } });
  const second = await call(db, { method: 'POST', body: { kind: 'startup', plan: samplePlan(), requestId } });
  assert.equal(second.status, 200);
  assert.equal(second.payload.replayed, true);
  assert.equal(second.payload.item.id, first.payload.item.id);
  const changed = samplePlan(); changed.title = '다른 제목';
  assert.equal((await call(db, { method: 'POST', body: { kind: 'startup', plan: changed, requestId } })).status, 409);
  assert.equal((await call(db, { query: '?kind=startup' })).payload.items.length, 1);
});

test('updates need the current revision and never overwrite a newer save', async () => {
  const db = await setup();
  const { payload } = await call(db, { method: 'POST', body: { kind: 'startup', plan: samplePlan(), requestId: rid() } });
  const id = payload.item.id;
  const editA = samplePlan(); editA.series.temp['2'] = 210;
  const savedA = await call(db, { method: 'PUT', query: '?id=' + id, body: { plan: editA, expectedRevision: 1, requestId: rid() } });
  assert.equal(savedA.status, 200);
  assert.equal(savedA.payload.item.revision, 2);
  const editB = samplePlan(); editB.series.temp['2'] = 999;
  const stale = await call(db, { token: 'token-b', method: 'PUT', query: '?id=' + id, body: { plan: editB, expectedRevision: 1, requestId: rid() } });
  assert.equal(stale.status, 409);
  assert.equal(stale.payload.code, 'REVISION_CONFLICT');
  assert.equal(stale.payload.current.revision, 2);
  const latest = await call(db, { query: '?id=' + id });
  assert.equal(latest.payload.item.plan.series.temp['2'], 210);
  const byB = await call(db, { token: 'token-b', method: 'PUT', query: '?id=' + id, body: { plan: editB, expectedRevision: 2, requestId: rid() } });
  assert.equal(byB.payload.item.updatedByName, '김효율');
  assert.equal(byB.payload.item.createdByName, '이휘근');
});

test('writes are refused from phones and from other sites', async () => {
  const db = await setup();
  const phone = await call(db, { method: 'POST', body: { kind: 'startup', plan: samplePlan(), requestId: rid() }, headers: { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile' } });
  assert.equal(phone.status, 403);
  const foreign = await call(db, { method: 'POST', body: { kind: 'startup', plan: samplePlan(), requestId: rid() }, headers: { Origin: 'https://example.com' } });
  assert.equal(foreign.status, 403);
  const noClient = await call(db, { method: 'POST', body: { kind: 'startup', plan: samplePlan(), requestId: rid() }, headers: { 'X-ShiftLog-Client': 'mobile' } });
  assert.equal(noClient.status, 403);
});

test('invalid plans are rejected and values outside the hour range are dropped', () => {
  const plan = samplePlan();
  assert.equal(normalizePlan({ ...plan, title: '  ' }), null);
  assert.equal(normalizePlan({ ...plan, unit: 'unit3' }), null);
  assert.equal(normalizePlan({ ...plan, hourFrom: 1 }), null);
  assert.equal(normalizePlan({ ...plan, hourFrom: -48, hourTo: 100 }), null, 'more than 120 columns');
  assert.equal(normalizePlan({ ...plan, series: { ...plan.series, temp: { '0': '50' } } }), null, 'numbers must be numbers');
  assert.equal(normalizePlan({ ...plan, series: { ...plan.series, temp: { '0': Number.NaN } } }), null);
  assert.equal(normalizePlan({ ...plan, baseTime: '2025-02-30T10:00' }), null);
  assert.equal(normalizePlan({ ...plan, extra: 1 }), null);
  assert.equal(normalizePlan({ ...plan, sand: { ...plan.sand, rows: [{ time: '', in: 'x', use: null, note: '' }] } }), null);
  const trimmed = normalizePlan({ ...plan, hourTo: 5 });
  assert.deepEqual(trimmed.series.output, { '-4': 75 });
  assert.deepEqual(trimmed.events, { '-1': '#2 BLR LNG 점화' });
});

test('only the author or a super administrator can delete, and deleted plans leave the list', async () => {
  const db = await setup();
  const { payload } = await call(db, { method: 'POST', body: { kind: 'startup', plan: samplePlan(), requestId: rid() } });
  const id = payload.item.id;
  const other = await call(db, { token: 'token-b', method: 'DELETE', query: `?id=${id}&revision=1` });
  assert.equal(other.status, 403);
  const stale = await call(db, { method: 'DELETE', query: `?id=${id}&revision=9` });
  assert.equal(stale.status, 409);
  const admin = await call(db, { token: 'token-admin', method: 'DELETE', query: `?id=${id}&revision=1` });
  assert.equal(admin.payload.deleted, true);
  assert.equal((await call(db, { query: '?kind=startup' })).payload.items.length, 0);
  assert.equal((await call(db, { query: '?id=' + id })).status, 404);
  const row = db.sqlite.prepare('SELECT deleted_by_id, plan_json FROM startup_shutdown_plans WHERE id = ?').get(id);
  assert.equal(row.deleted_by_id, '2014081');
  assert.ok(row.plan_json.length > 0, 'deleted plans are kept for recovery');
});

function loadModel() {
  const context = { console };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(read('efficiency/startup-plan-model.js'), context);
  return context.GSStartupPlanModel;
}

test('model reproduces the Excel heating formula and checks the heating rate', () => {
  const M = loadModel();
  const plan = M.newPlan('unit2', '2025-10-19');
  plan.heating = { pivot: 550, below: 80, above: 100 }; // 2025-10 양식의 기준으로 계산식 확인
  plan.series.temp = { '-1': 20, '0': 50, '7': 550, '8': 550, '9': 650 };
  const { temp, filled } = M.fillByRate(plan);
  assert.equal(filled, 6);
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(hour => temp[String(hour)]), [130, 210, 290, 370, 450, 530]);
  plan.series.temp = temp;
  const checks = M.rateChecks(plan);
  assert.equal(checks['1'].rise, 80);
  assert.equal(checks['1'].over, false);
  assert.equal(checks['9'].limit, 100, '550 and above uses the upper rate');
  assert.equal(checks['9'].over, false);
  plan.series.temp['7'] = 650;
  assert.equal(M.rateChecks(plan)['7'].over, true, '530 -> 650 exceeds 80/h');
  assert.equal(M.rateChecks(plan)['-4'], undefined, 'no check without a previous value');
});

test('model keeps blanks, parses pasted Excel numbers and balances sand stock', () => {
  const M = loadModel();
  assert.equal(M.parseNumber(''), null);
  assert.equal(M.parseNumber(' - '), null);
  assert.equal(M.parseNumber('1,234.5'), 1234.5);
  assert.equal(M.parseNumber('0'), 0);
  assert.ok(Number.isNaN(M.parseNumber('abc')));
  const balance = M.sandBalance({ openingStock: 140, rows: [{ in: 0, use: 0 }, { in: 30, use: 30 }, { in: 30, use: null }, { in: null, use: 50 }] });
  assert.deepEqual(Array.from(balance.rows, row => row.stock), [140, 140, 170, 120]);
  assert.equal(balance.totalIn, 60);
  assert.equal(balance.totalUse, 80);
  assert.equal(M.sandBalance({ openingStock: null, rows: [{ in: 30, use: 0 }] }).rows[0].stock, null, 'no opening stock, no computed stock');
  const reuse = M.reuseTotals([{ count: 367, unitTon: 0.7 }, { count: 105, unitTon: 0.5 }, { count: null, unitTon: 30 }]);
  assert.ok(Math.abs(reuse.total - 309.4) < 1e-9);
  assert.equal(reuse.rows[2].ton, null);
  assert.equal(M.addHours('2025-10-18T14:30', 10), '2025-10-19T00:30');
  assert.deepEqual({ ...M.clock('2025-10-18T14:30', -4) }, { day: '10/18', time: '10:30', value: '2025-10-18T10:30' });
});

test('model axes follow the Excel template and widen for larger values', () => {
  const M = loadModel();
  const plan = M.newPlan();
  assert.deepEqual({ ...M.axes(plan).left }, { min: 0, max: 900, step: 100 });
  assert.deepEqual({ ...M.axes(plan).right }, { min: 0, max: 300, step: 50 });
  plan.series.temp = { '0': 960 };
  plan.series.output = { '0': 340 };
  assert.equal(M.axes(plan).left.max, 1000);
  assert.equal(M.axes(plan).right.max, 350);
  const a = M.newPlan(); const b = M.clone(a);
  b.series.temp['30'] = 100; // 범위 밖 값은 비교에서 제외
  assert.equal(M.same(a, b), true);
  b.series.temp['3'] = 100;
  assert.equal(M.same(a, b), false);
});

test('efficiency menu shows the startup/shutdown view and loads its files', () => {
  const html = read('index.html');
  const script = read('script.js');
  assert.match(html, /id="efficiencyStartupShutdownTab"[\s\S]*?data-efficiency-tab="startup-shutdown"/);
  assert.match(html, /id="efficiencyStartupShutdownView"\s+data-efficiency-view="startup-shutdown"/);
  const model = html.indexOf('/efficiency/startup-plan-model.js');
  const view = html.indexOf('/efficiency/startup-shutdown.js');
  assert.ok(model > 0 && view > model, 'model loads before the view');
  assert.match(html, /\/efficiency\/startup-shutdown\.css/);
  assert.match(script, /"startup-shutdown",/);
  assert.match(script, /window\.GSStartupShutdown\?\.selectView\(selectedView\);/);
  // 휴대폰에서도 메뉴에 보이고(보기 전용), 저장 버튼은 숨긴다.
  const css = read('efficiency/startup-shutdown.css');
  assert.doesNotMatch(css, /#efficiencyStartupShutdownTab \{ display: none !important; \}/);
  assert.match(css, /max-width: 768px\)[\s\S]*\[data-ssp-save\][\s\S]*display: none !important;/);
  const view_ = read('efficiency/startup-shutdown.js');
  assert.match(view_, /'X-ShiftLog-Client': 'desktop'/);
  assert.match(view_, /data-ssp-sub="curve"[\s\S]*data-ssp-sub="sand"/);
  assert.match(view_, /data-ssp-top="startup"[\s\S]*data-ssp-top="shutdown"/);
});

test('the efficiency window widens only while the startup/shutdown view is open', () => {
  const view = read('efficiency/startup-shutdown.js');
  const css = read('efficiency/startup-shutdown.css');
  assert.match(view, /if \(view === VIEW\) modal\.dataset\.sspWide = 'true'; else delete modal\.dataset\.sspWide;/);
  assert.ok(view.indexOf('modal.dataset.sspWide') < view.indexOf("if (view !== VIEW || !visible()) return;"), 'size is reset even while the window is closed');
  assert.match(css, /min-width: 769px\)[\s\S]*\[data-ssp-wide="true"\] \.efficiency-team-panel \{[^}]*width: calc\(100vw - 16px\) !important;/);
  assert.match(view, /new root\.ResizeObserver/, 'the chart is redrawn at the new width');
  assert.match(view, /chartMarkup\(measured >= 700 \? measured : 1100, plotBottom\(\)\)/, 'the plot area is about 410px tall');
  assert.match(view, /const plotBottom = \(\) => isPhone\(\) \? 360 : 440;/, 'phones draw a lower chart');
  assert.match(read('index.html'), /startup-shutdown\.js\?v=\d{8}-v\d+/);
});

test('bed sand rows keep date and time separately and accept the old combined format', () => {
  const plan = samplePlan();
  const legacy = normalizePlan({ ...plan, sand: { ...plan.sand, rows: [{ time: '2025-10-20T21:00', in: 30, use: null, note: '' }] } });
  assert.deepEqual(legacy.sand.rows, [{ date: '2025-10-20', clock: '21:00', in: 30, use: null, note: '', done: false }]);
  const partial = normalizePlan({ ...plan, sand: { ...plan.sand, rows: [{ date: '2025-10-20', clock: '', in: null, use: null, note: '' }, { date: '', clock: '07:00', in: 5, use: null, note: '' }] } });
  assert.deepEqual(partial.sand.rows.map(row => [row.date, row.clock]), [['2025-10-20', ''], ['', '07:00']]);
  const bad = rows => normalizePlan({ ...plan, sand: { ...plan.sand, rows } });
  assert.equal(bad([{ date: '2025-10-20', clock: '24:00', in: null, use: null, note: '' }]), null);
  assert.equal(bad([{ date: '2025-02-30', clock: '', in: null, use: null, note: '' }]), null);
  assert.equal(bad([{ date: '2025-10-20', clock: '1900', in: null, use: null, note: '' }]), null, 'the screen sends 19:00, not 1900');
  assert.equal(bad([{ time: '2025-10-20T21:00', date: '2025-10-20', in: null, use: null, note: '' }]), null);
});

test('typed times and dates are read like the operators write them', () => {
  const M = loadModel();
  const clocks = { '1900': '19:00', '900': '09:00', '0030': '00:30', '9': '09:00', '19': '19:00', '19:30': '19:30', '7:05': '07:05',
    '21:00:00': '21:00', '오후 7:00': '19:00', '오전 12:30': '00:30', '7:00 PM': '19:00', '12:00 AM': '00:00' };
  for (const [text, expected] of Object.entries(clocks)) assert.equal(M.parseClock(text), expected, text);
  for (const text of ['2400', '1960', '25', 'abc', '19-00', '오후 13:00']) assert.equal(M.parseClock(text), false, text);
  assert.equal(M.parseClock('  '), null);
  const dates = { '1220': '2025-12-20', '12/20': '2025-12-20', '12-20': '2025-12-20', '1.5': '2025-01-05', '2026-01-03': '2026-01-03',
    '2026.1.3': '2026-01-03', '20260103': '2026-01-03', '12/20/2025': '2025-12-20', '12월 20일': '2025-12-20', '2026년 1월 3일': '2026-01-03', '12/20(토)': '2025-12-20' };
  for (const [text, expected] of Object.entries(dates)) assert.equal(M.parseDateText(text, '2025'), expected, text);
  for (const text of ['1332', '0230', '2/30', 'abc', '2025-13-01']) assert.equal(M.parseDateText(text, '2025'), false, text);
  assert.deepEqual({ ...M.parseDateTimeText('2025-10-20 21:00', '2025') }, { date: '2025-10-20', clock: '21:00' });
  assert.deepEqual({ ...M.parseDateTimeText('10/20/2025 9:00 PM', '2025') }, { date: '2025-10-20', clock: '21:00' });
  assert.deepEqual({ ...M.parseDateTimeText('2025-10-20', '2025') }, { date: '2025-10-20', clock: '' });
  const plan = M.newPlan(); plan.baseTime = '2025-10-18T14:30';
  assert.deepEqual({ ...M.nextSandTime(plan) }, { date: '2025-10-18', clock: '14:30' });
  plan.sand.rows = [{ date: '2025-10-20', clock: '23:00' }];
  assert.deepEqual({ ...M.nextSandTime(plan) }, { date: '2025-10-21', clock: '00:00' }, 'next hour crosses midnight');
  plan.sand.rows.push({ date: '2025-10-22', clock: '' });
  assert.deepEqual({ ...M.nextSandTime(plan) }, { date: '2025-10-22', clock: '' });
});

test('the sand table shows a date column before a typed time column', () => {
  const view = read('efficiency/startup-shutdown.js');
  assert.match(view, /<th scope="col">날짜<\/th><th scope="col">시간<\/th><th scope="col">입고/);
  assert.match(view, /data-ssp-sand-field="date"[^>]*data-c="0"/);
  assert.match(view, /data-ssp-sand-field="clock"[^>]*data-c="1"/);
  assert.doesNotMatch(view, /datetime-local[^`]*data-ssp-sand-field/, 'no date-time picker in the sand table');
  assert.match(read('index.html'), /startup-plan-model\.js\?v=\d{8}-v\d+/);
});

test('bed sand plans keep memos, including the driver contacts memo, and older plans get empty ones', () => {
  const plan = samplePlan();
  const saved = normalizePlan(plan);
  assert.deepEqual(saved.sand.memo, plan.sand.memo);
  assert.equal('contacts' in saved.sand, false);
  const { memo, ...olderSand } = plan.sand;
  assert.deepEqual(normalizePlan({ ...plan, sand: olderSand }).sand.memo, { special: '', issue: '', handover: '', drivers: '' });
  // A plan saved with the short-lived contact table keeps its numbers as memo text.
  const table = normalizePlan({ ...plan, sand: { ...olderSand, contacts: [
    { name: '김기사', company: '신사 운송 12가3456', phone: '010-1234-5678', note: '오전만 가능' }, { name: '박기사', company: '', phone: '010-9999-0000', note: '' }] } });
  assert.equal(table.sand.memo.drivers, '김기사 / 신사 운송 12가3456 / 010-1234-5678 / 오전만 가능\n박기사 / 010-9999-0000');
  assert.equal('contacts' in table.sand, false);
  const bad = sand => normalizePlan({ ...plan, sand: { ...plan.sand, ...sand } });
  assert.equal(bad({ memo: { other: 'x' } }), null);
  assert.equal(bad({ contacts: [{ name: '김', email: 'x' }] }), null);
  assert.equal(normalizePlan({ ...plan, sand: { ...plan.sand, memo: { drivers: 'x'.repeat(2100) } } }).sand.memo.drivers.length, 2000);
  const M = loadModel();
  const filled = M.withDefaults({ ...M.newPlan(), sand: { openingStock: 10, rows: [], reuse: [], contacts: [{ name: '김기사', phone: '010-1' }] } });
  assert.deepEqual({ ...filled.sand.memo }, { special: '', issue: '', handover: '', drivers: '김기사 / 010-1' });
  assert.equal('contacts' in filled.sand, false);
  assert.equal(M.same(filled, M.withDefaults(filled)), true);
  const changed = M.clone(filled); changed.sand.memo.drivers += '\n박기사';
  assert.equal(M.same(filled, changed), false, 'driver memo edits count as changes');
});

test('the sand screen has equal-width columns, a memo area and a driver contacts memo', () => {
  const view = read('efficiency/startup-shutdown.js');
  const css = read('efficiency/startup-shutdown.css');
  assert.match(css, /\.ssp-sand thead th:nth-child\(n\+2\):nth-child\(-n\+6\) \{ width: 14%; \}/);
  assert.match(view, /data-ssp-memo="\$\{field\.key\}"/);
  assert.match(view, /<textarea data-ssp-memo="drivers"/);
  assert.doesNotMatch(view, /data-ssp-contacts|data-ssp-contact-field/, 'the contact table is gone');
});

test('bed sand rows can be ticked as received, shown in green with a done count', () => {
  const plan = samplePlan();
  assert.deepEqual(normalizePlan(plan).sand.rows.map(row => row.done), [true, false]);
  assert.equal(normalizePlan({ ...plan, sand: { ...plan.sand, rows: [{ date: '', clock: '', in: 1, use: null, note: '', done: 'yes' }] } }), null);
  const M = loadModel();
  const a = M.withDefaults(plan); const b = M.clone(a);
  b.sand.rows[1].done = true;
  assert.equal(M.same(a, b), false, 'ticking a row is a change to save');
  const view = read('efficiency/startup-shutdown.js');
  const css = read('efficiency/startup-shutdown.css');
  assert.match(view, /<th scope="col" title="입고 완료(?: — 누르면 바로 저장)?">완료<\/th><th scope="col">날짜<\/th>/);
  assert.match(view, /data-ssp-sand-done data-index="\$\{index\}"/);
  assert.match(view, /badge\.textContent = `완료 \$\{done\}\/\$\{rows\.length\}`/);
  assert.match(css, /\.ssp-sand tr\.is-done td \{ background: #ecfdf3; \}/);
  assert.match(css, /\.ssp-sand thead th:nth-child\(n\+2\):nth-child\(-n\+6\) \{ width: 14%; \}/);
});

const shutdownSample = () => ({
  title: '[2025년 5월 계획예방정비] #1·2호기 Boiler Shut-down Curve', unit: 'unit1', documentDate: '2025-05-01',
  baseTime: '2025-05-01T22:00', hourFrom: -16, hourTo: 48,
  series: { output: { '-15': 169, '0': 40, '2': 0 }, temp: { '-15': 880, '0': 680, '2': 660, '48': 70 }, silo: { '-15': 410, '0': 0 }, load1: { '-15': 100, '0': 0 }, load2: { '-15': 100, '0': 45 } },
  events: { '-15': 'Day silo 410t', '0': '#1 Boiler 정지' }, notes: 'Interval 1~2hr',
  bedAsh: { rows: [{ date: '2025-05-02', clock: '08:00', materialBin: 65, ashSilo: 20, discharged: null, note: '' }, { date: '2025-05-02', clock: '10:00', materialBin: 58, ashSilo: 35, discharged: 14.5, note: '1차' }],
    surgeBin: { remaining: 3.5, date: '2025-05-02', clock: '16:00', note: '배출 완료' } }
});

test('shutdown plans are saved, listed and updated separately from startup plans', async () => {
  const db = await setup();
  const created = await call(db, { method: 'POST', body: { kind: 'shutdown', plan: shutdownSample(), requestId: rid() } });
  assert.equal(created.status, 201);
  assert.equal(created.payload.item.kind, 'shutdown');
  assert.deepEqual(created.payload.item.plan, { ...shutdownSample(), overview: '', arrows: [] });
  assert.equal((await call(db, { query: '?kind=shutdown' })).payload.items.length, 1);
  assert.equal((await call(db, { query: '?kind=startup' })).payload.items.length, 0);
  const id = created.payload.item.id;
  const edit = shutdownSample(); edit.bedAsh.surgeBin.remaining = 2.8;
  const saved = await call(db, { method: 'PUT', query: '?id=' + id, body: { plan: edit, expectedRevision: 1, requestId: rid() } });
  assert.equal(saved.status, 200);
  assert.equal(saved.payload.item.plan.bedAsh.surgeBin.remaining, 2.8);
  // A startup-shaped plan cannot overwrite a shutdown plan.
  assert.equal((await call(db, { method: 'PUT', query: '?id=' + id, body: { plan: samplePlan(), expectedRevision: 2, requestId: rid() } })).status, 400);
  assert.equal((await call(db, { method: 'POST', body: { kind: 'shutdown', plan: samplePlan(), requestId: rid() } })).status, 400);
});

test('shutdown plan values are checked, and the short-lived time-point format is converted to hours', () => {
  const plan = shutdownSample();
  assert.ok(normalizeShutdownPlan(plan));
  const bad = change => normalizeShutdownPlan({ ...plan, ...change });
  assert.equal(bad({ title: '' }), null);
  assert.equal(bad({ series: { ...plan.series, temp: { '0': '680' } } }), null);
  assert.equal(bad({ series: { ...plan.series, other: {} } }), null);
  assert.equal(bad({ hourFrom: -48, hourTo: 100 }), null, 'more than 120 columns');
  assert.equal(bad({ bedAsh: { ...plan.bedAsh, surgeBin: { remaining: 'x' } } }), null);
  assert.equal(bad({ bedAsh: { ...plan.bedAsh, rows: [{ date: '2025-02-30' }] } }), null);
  assert.deepEqual(normalizeShutdownPlan({ ...plan, hourFrom: -1, hourTo: 1 }).series.temp, { '0': 680 }, 'values outside the range are dropped');
  const minimal = normalizeShutdownPlan({ title: '정지', unit: 'unit2' });
  assert.equal(minimal.hourFrom, -16); assert.equal(minimal.hourTo, 48);
  assert.deepEqual(minimal.bedAsh, { rows: [], surgeBin: { remaining: null, date: '', clock: '', note: '' } });
  assert.equal(bad({ bedAsh: { ...plan.bedAsh, surgeBin: { ...plan.bedAsh.surgeBin, ashSilo: 40 } } }), null, 'bin and silo remainders come from the table, not the surge box');
  const legacy = normalizeShutdownPlan({ title: '정지', unit: 'unit1', points: [
    { date: '2025-05-01', clock: '22:00', output: 40, temp: 680, silo: 0, load1: 0, load2: 45, event: '#1 정지' },
    { date: '2025-05-02', clock: '02:00', output: 0, temp: 620, silo: null, load1: 0, load2: 0, event: '' },
    { date: '', clock: '', temp: 1 }] });
  assert.equal(legacy.baseTime, '2025-05-01T22:00');
  assert.deepEqual(legacy.series.temp, { '0': 680, '4': 620 });
  assert.deepEqual(legacy.events, { '0': '#1 정지' });
  assert.equal(legacy.hourFrom, 0); assert.equal(legacy.hourTo, 4);
  assert.equal(normalizeShutdownPlan({ title: '정지', unit: 'unit1', points: [], series: {} }), null);
});

test('shutdown model: axes, discharge totals, next row time and change detection', () => {
  const M = loadModel();
  assert.deepEqual({ ...M.nextPointTime([{ date: '2025-05-01', clock: '23:00' }], 1) }, { date: '2025-05-02', clock: '00:00' });
  assert.deepEqual({ ...M.nextPointTime([], 1) }, { date: '', clock: '' });
  const plan = M.shutdownWithDefaults(shutdownSample());
  assert.deepEqual({ ...M.shutdownAxes(plan).left }, { min: 0, max: 1100, step: 100 });
  assert.deepEqual({ ...M.shutdownAxes(plan).right }, { min: 0, max: 200, step: 20 });
  const totals = M.bedAshTotals([{ discharged: null }, { discharged: 14.5 }, { discharged: 16 }]);
  assert.deepEqual(Array.from(totals.rows, row => row.cumulative), [null, 14.5, 30.5]);
  assert.equal(totals.total, 30.5);
  const final = M.finalRemaining(plan.bedAsh);
  assert.equal(final.materialBin.value, 58, 'last Bed Material Bin value in the table');
  assert.equal(final.ashSilo.clock, '10:00');
  assert.equal(final.total, 3.5 + 58 + 35, 'Total = typed Surge Bin + last Bin + last Silo');
  assert.equal(M.finalRemaining({ rows: [{ materialBin: 50, ashSilo: 20 }, { materialBin: null, ashSilo: 25 }], surgeBin: { remaining: null } }).total, 75, 'each column uses its own last value; blank surge is skipped');
  assert.equal(M.finalRemaining({ rows: [], surgeBin: { remaining: null } }).total, null);
  assert.equal(M.sameShutdown(plan, M.shutdownWithDefaults(shutdownSample())), true);
  const changed = M.clone(plan); changed.series.temp['4'] = 620;
  assert.equal(M.sameShutdown(plan, changed), false);
  const outside = M.clone(plan); outside.series.temp['60'] = 1;
  assert.equal(M.sameShutdown(plan, outside), true, 'values outside the hour range do not count');
});

test('the shutdown tab works like startup: base time, hour range, hour grid and a bed ash tab', () => {
  const html = read('index.html');
  const view = read('efficiency/shutdown-plan.js');
  const startup = read('efficiency/startup-shutdown.js');
  assert.ok(html.indexOf('/efficiency/startup-shutdown.js') < html.indexOf('/efficiency/shutdown-plan.js?v='), 'shutdown loads after the startup screen');
  assert.match(startup, /<section data-ssp-pane="shutdown" data-ssd-root hidden><\/section>/);
  assert.match(startup, /input\.closest\('\[data-ssd-root\]'\)/, 'startup keyboard/paste handlers skip the shutdown tab');
  assert.match(view, /data-ssd-meta="baseTime"[\s\S]*data-ssd-meta="hourFrom"[\s\S]*data-ssd-meta="hourTo"/);
  assert.match(view, /head\('일', clockCells\('date', clocks, 'ssd'\), 'ssp-head-day'\)/);
  assert.match(view, /data-ssd-sub="curve"[\s\S]*data-ssd-sub="bedash"/);
  assert.match(view, /Bed Ash Surge Bin/);
  assert.match(view, /const KIND = 'shutdown';/);
  assert.doesNotMatch(view, /유동사 입고|data-ssd-add-point/, 'no bed sand tab and no time-point columns');
  assert.doesNotMatch(view, /bars|barWidth/, '발전량 is a line like the startup curve, not bars');
  const M = loadModel();
  assert.equal(M.SHUTDOWN_SERIES[0].color, '#d92d20', 'shutdown 발전량 stays a red line, as the user asked');
});

test('startup plans keep an overview and the fuel switch hour like the printed sheet', async () => {
  const plan = { ...samplePlan(), overview: '정비일정 : 2026.12.12 ~ 2026.12.16', fuelSwitchHour: 9 };
  const saved = normalizePlan(plan);
  assert.equal(saved.overview, '정비일정 : 2026.12.12 ~ 2026.12.16');
  assert.equal(saved.fuelSwitchHour, 9);
  const older = normalizePlan(samplePlan());
  assert.deepEqual([older.overview, older.fuelSwitchHour], ['', null], 'older plans get empty values');
  assert.equal(normalizePlan({ ...plan, fuelSwitchHour: 9.5 }), null);
  assert.equal(normalizePlan({ ...plan, zones: [] }), null, 'no separate zone list: the 550 below/above rates decide');
  const db = await setup();
  const created = await call(db, { method: 'POST', body: { kind: 'startup', plan, requestId: rid() } });
  assert.equal(created.status, 201);
  assert.equal(created.payload.item.plan.fuelSwitchHour, 9);
});

test('heating rate: 40℃/h below 550℃ and 80℃/h from 550℃, gaps joined per hour, shading from the climb to the point at 550℃', () => {
  const M = loadModel();
  const plan = M.newPlan('unit2', '2026-12-12');
  assert.deepEqual({ ...plan.heating }, { pivot: 550, below: 40, above: 80 }, 'new plans start with 40 / 80');
  plan.hourFrom = -12; plan.hourTo = 22;
  plan.series.temp = { '-12': 30, '-5': 30, '0': 30, '1': 70, '2': 110, '3': 150, '6': 270, '13': 550, '14': 630, '15': 710, '16': 800 };
  const checks = M.rateChecks(plan);
  assert.equal(checks['-5'].gap, 7, 'gap between 1:00 and 8:00');
  assert.equal(checks['1'].limit, 40);
  assert.equal(checks['1'].over, false);
  assert.equal(checks['6'].rise, 40, '(270 - 150) / 3 hours');
  assert.equal(checks['13'].rise, 40, '(550 - 270) / 7 hours');
  assert.equal(checks['14'].limit, 80, 'from 550℃ the rate is 80℃/h');
  assert.equal(checks['14'].over, false);
  assert.equal(checks['16'].over, true, '710 -> 800 is 90℃/h');
  const zone = M.heatingZone(plan);
  assert.deepEqual([zone.from, zone.to, zone.rate], [0, 13, 40], 'shaded point to point: start of the climb to the point that reaches 550℃ (HEATING_ZONE_V2)');
  const curve = { ...plan, series: { ...plan.series, temp: { '-1': 30, '0': 30, '1': 110, '2': 190, '3': 270, '4': 310, '5': 350, '6': 390, '7': 430, '8': 470, '9': 510, '10': 550, '11': 630 } } };
  assert.deepEqual([M.heatingZone(curve).from, M.heatingZone(curve).to], [0, 10], 'no start temperature: 0hr ~ 10hr (the 510 → 550 step is still checked at 40℃/h)');
  plan.series.temp = { '0': 30, '1': 70 };
  assert.deepEqual([M.heatingZone(plan).from, M.heatingZone(plan).to], [0, 1], 'not yet at 550℃: until the last rise');
  plan.series.temp = { '0': 30, '1': 30 };
  assert.equal(M.heatingZone(plan), null, 'no climb, no shading');
  const filled = M.fillByRate({ ...plan, series: { ...plan.series, temp: { '3': 270, '8': 470 } } }).temp;
  assert.deepEqual([4, 5, 6, 7].map(hour => filled[String(hour)]), [310, 350, 390, 430], 'filling below 550℃ climbs 40℃/h');
});

test('heating zone by temperature (HEATING_ZONE_V2): 40℃/h from 270℃ to 550℃, 80℃/h elsewhere', () => {
  const M = loadModel();
  const view = read('efficiency/startup-shutdown.js');
  const plan = M.newPlan('unit2', '2026-12-18');
  plan.title = '#2 BLR FBHE SH 2-2 Start-Up Curve';
  assert.equal('from' in plan.heating, false, 'new plans keep the old rule until a start temperature is typed');
  plan.hours = [-13, -5, -1, ...Array.from({ length: 23 }, (_, i) => i)]; plan.hourFrom = -13; plan.hourTo = 22;
  const temps = [30, 30, 30, 30, 110, 190, 270, 310, 350, 390, 430, 470, 510, 550, 630, 710, 790, 830, 830, 780, 780, 820, 840, 850, 850, 850];
  plan.series.temp = Object.fromEntries(plan.hours.map((hour, index) => [String(hour), temps[index]]));
  assert.equal(M.heatingText(plan.heating), '550℃ 미만 40℃/h, 이상 80℃/h');
  assert.deepEqual(['1', '2', '3'].map(hour => M.rateChecks(plan)[hour].over), [true, true, true], 'without a start temperature 30 → 270 at 80℃/h is over 40');
  plan.heating.from = 270;
  assert.equal(M.heatingText(plan.heating), '270~550℃ 40℃/h, 그 외 80℃/h');
  assert.equal(M.heatingText({ ...plan.heating, below: 80 }), '80℃/h', 'same rate inside and outside the zone is written once (DESIGN_POLISH_V1)');
  assert.equal(M.heatingText({ below: 80, pivot: 550, above: 80 }), '80℃/h');
  const checks = M.rateChecks(plan);
  assert.equal(Object.values(checks).some(check => check.over), false, 'the 2026-12-18 curve has no rate excess');
  assert.deepEqual([checks['1'].limit, checks['3'].limit, checks['4'].limit, checks['10'].limit, checks['11'].limit], [80, 80, 40, 40, 80], 'the previous hour temperature decides: below 270 and from 550 are 80℃/h');
  assert.deepEqual({ ...M.heatingZone(plan) }, { from: 3, to: 10, rate: 40 }, 'shaded 3hr (270℃, 00:00) ~ 10hr (550℃, 07:00) like the printed curve');
  plan.heating.from = 300;
  assert.deepEqual([M.heatingZone(plan).from, M.heatingZone(plan).to], [4, 10], 'between two points the zone starts at the first point at or above the start temperature');
  assert.equal(M.rateChecks(plan)['4'].limit, 80, '270 → 310 starts below 300℃');
  plan.heating.from = 270;
  const filled = M.fillByRate({ ...plan, series: { ...plan.series, temp: { '0': 30, '3': 270, '4': 310, '8': 470 } } }).temp;
  assert.deepEqual([1, 2, 5, 6, 7].map(hour => filled[String(hour)]), [110, 190, 350, 390, 430], 'filling uses 80℃/h below 270℃ and 40℃/h inside the zone');
  assert.deepEqual({ ...M.canonical(plan).heating }, { from: 270, pivot: 550, below: 40, above: 80 });
  const without = M.clone(plan); delete without.heating.from;
  assert.equal(M.same(plan, without), false, 'typing a start temperature is a change to save');
  assert.deepEqual({ ...M.canonical(without).heating }, { pivot: 550, below: 40, above: 80 }, 'old plans keep the same saved shape');
  assert.equal('from' in M.withDefaults({ ...without, heating: { ...without.heating, from: null } }).heating, false);
  const saved = normalizePlan(M.canonical(plan));
  assert.deepEqual(saved.heating, { from: 270, pivot: 550, below: 40, above: 80 }, 'the API keeps the start temperature');
  assert.deepEqual(normalizePlan({ ...M.canonical(plan), heating: { from: null, pivot: 550, below: 40, above: 80 } }).heating, { pivot: 550, below: 40, above: 80 }, 'null start = from the beginning');
  assert.equal(normalizePlan({ ...M.canonical(plan), heating: { from: 550, pivot: 550, below: 40, above: 80 } }), null, 'start must be below the end');
  assert.equal(normalizePlan({ ...M.canonical(plan), heating: { from: -1, pivot: 550, below: 40, above: 80 } }), null);
  assert.equal(normalizePlan({ ...M.canonical(plan), heating: { from: '270', pivot: 550, below: 40, above: 80 } }), null);
  assert.equal(normalizePlan({ ...M.canonical(plan), heating: { start: 270, pivot: 550, below: 40, above: 80 } }), null, 'unknown keys are refused');
  assert.match(view, /data-ssp-heating="from"[^>]*placeholder="처음"/, 'the start temperature can be left empty');
  assert.match(view, /data-ssp-heating="below"[^>]*>℃\/h 구간<\/span>/);
  assert.match(view, /그 외 <input type="number" data-ssp-heating="above"/);
  assert.match(view, /M\.heatingText\(plan\.heating\)/, 'legend and printout use the same rule text');
});

test('milestone columns (MILESTONE_COLUMNS_V1): 보일러 점화 · 연료 전환 · Tie-in hour columns are tinted in the curve table', () => {
  const view = read('efficiency/startup-shutdown.js'), css = read('efficiency/startup-shutdown.css'), shutdown = read('efficiency/shutdown-plan.js');
  assert.match(view, /const MILESTONE_CLASS = Object\.freeze\(\{ ignitionHour: 'is-ignition', fuelSwitchHour: 'is-fuel', tieInHour: 'is-tiein' \}\);/);
  assert.match(view, /function milestoneColumns\(plan\) \{[\s\S]*?for \(const item of M\.MILESTONES\)[\s\S]*?!marks\.has\(hour\)/, 'one colour per hour, in milestone order');
  assert.match(view, /clocks = M\.columnClocks\(plan, list\), marks = milestoneColumns\(plan\);/);
  assert.equal((view.match(/<td\$\{columnAttr\(hour, marks\)\}><input/g) || []).length, 2, 'value rows and the work memo row');
  assert.match(view, /clockCells\('date', clocks, 'ssp', marks\)[\s\S]*?clockCells\('time', clocks, 'ssp', marks\)[\s\S]*?hourHead\(hour, 'ssp', marks\)/, 'date, time and hour headers too');
  assert.match(view, /title="\$\{escape\(marks\.get\(hour\)\.label\)\}"/, 'the hour header names the milestone');
  assert.match(shutdown, /hourHead\(hour, 'ssd'\)/, 'shutdown tables keep only the 0 column colour');
  assert.match(css, /\.ssp-grid \.is-ignition:not\(\.is-sel\) \{ background: #fff4ec !important; \}/, '보일러 점화 keeps the 0시 colour');
  assert.match(css, /\.ssp-grid \.is-fuel:not\(\.is-sel\) \{ background: #fdf3d3 !important; \}/);
  assert.match(css, /\.ssp-grid \.is-tiein:not\(\.is-sel\) \{ background: #e8f0ff !important; \}/);
  assert.doesNotMatch(css, /\.ssp-head-hour th\.is-(?:ignition|fuel|tiein) \{ box-shadow/, 'no dark strips above the hour cells (12-18 사용자 요청) — only the light column colours');
});

test('now marker (NOW_MARKER_V1): the curve chart, the table time cell and the sand row follow the Korean wall clock', () => {
  const M = loadModel();
  const plan = M.newPlan('unit2', '2026-12-18');
  plan.baseTime = '2026-12-19T21:00'; plan.hours = [-13, -5, -1, ...Array.from({ length: 23 }, (_, i) => i)]; plan.hourFrom = -13; plan.hourTo = 22;
  const wall = text => Date.parse(text + ':00Z');
  assert.equal(M.nowWall(Date.parse('2026-12-19T13:20:00Z')), wall('2026-12-19T22:20'), 'Korean time = UTC + 9 hours');
  assert.equal(M.wallText(wall('2026-12-19T22:20')), '12/19 22:20');
  assert.deepEqual({ ...M.nowColumn(plan, wall('2026-12-19T22:20')) }, { index: 3 + 1 + 1 / 3, column: 4, hour: 1 + 1 / 3, text: '12/19 22:20' }, '22:20 is a third of the way from 22:00 (1hr) to 23:00 (2hr)');
  assert.deepEqual([M.nowColumn(plan, wall('2026-12-19T15:00')).column, M.nowColumn(plan, wall('2026-12-19T15:00')).hour], [0, -6], 'between the -13 (08:00) and -5 (16:00) columns');
  assert.equal(M.nowColumn(plan, wall('2026-12-19T07:59')), null, 'before the first column: no line');
  assert.equal(M.nowColumn(plan, wall('2026-12-20T19:01')), null, 'after the last column: no line');
  assert.equal(M.nowColumn(plan, wall('2026-12-20T19:00')).column, 25, 'the last column itself');
  plan.clockEdits = { '2': { time: '23:30' } };
  assert.equal(M.nowColumn(plan, wall('2026-12-19T23:15')).column, 4, 'edited column times are used (23:30 column starts later)');
  delete plan.clockEdits;
  const sand = { rows: [['2026-12-14', '00:00'], ['2026-12-19', '21:00'], ['2026-12-19', '22:00'], ['2026-12-19', '23:00'], ['', ''], ['2026-12-20', '01:00']].map(([date, clock]) => ({ date, clock })) };
  const at = text => M.sandNowIndex(sand, wall(text));
  assert.deepEqual([at('2026-12-18T15:50'), at('2026-12-19T21:59'), at('2026-12-19T22:20'), at('2026-12-20T00:30'), at('2026-12-20T01:59'), at('2026-12-20T02:00'), at('2026-12-14T00:30')],
    [-1, 1, 2, 3, 5, -1, 0], 'the row whose hour holds now; a long gap or the last row counts one hour; blank rows are skipped');
  const view = read('efficiency/startup-shutdown.js'), css = read('efficiency/startup-shutdown.css');
  assert.match(view, /const now = forPrint \? null : M\.nowColumn\(plan, M\.nowWall\(\), list\);/, 'screen only — never on the printout or PDF');
  assert.match(view, /\$\{nowPill\}\n        <\/svg>`;/, 'the pill is drawn last, on top (the line goes under the labels: NOW_LANE_V1)');
  assert.match(view, /function paintNowGrid\(\)[\s\S]*?input\[data-ssp-clock="time"\]\[data-c="\$\{now\.column\}"\]/);
  assert.match(view, /function paintNowSand\(\)[\s\S]*?M\.sandNowIndex\(state\.plan\.sand, (?:M\.nowWall\(\)|wall)\)/);
  assert.match(view, /function startNowClock\(\)[\s\S]*?if \(document\.hidden \|\| !visible\(\)\) return;[\s\S]*?if \(!dragAxes && state\.top === 'startup' && state\.sub === 'curve'\) renderChart\(\);[\s\S]*?root\.setInterval\(tick, 15000\);/, 'every minute while shown, not while a point is dragged');
  assert.match(css, /\.ssp-chart \.ssp-now-line \{ stroke: #7c3aed;/);
  assert.match(css, /\.ssp-sand tbody tr\.is-now > td:nth-child\(3\)::after \{ content: '지금';/);
});

test('sand plan (SAND_READABLE_V1 · SAND_NOW_LINE_V1 · DONE_AUTOSAVE_V1 · SAVE_BAR_V1): readable rows, a now line, 완료 saves at once, a save bar follows', () => {
  const M = loadModel();
  const wall = text => Date.parse(text + ':00Z');
  const rows = [['2026-12-14', '00:00', null, null], ['2026-12-19', '21:00', null, 25], ['2026-12-19', '22:00', 30, 15], ['2026-12-19', '23:00', null, 15], ['2026-12-20', '00:00', null, 15], ['2026-12-20', '01:00', 30, 25]]
    .map(([date, clock, inc, use]) => ({ date, clock, in: inc, use, note: '', done: false }));
  const sand = { openingStock: 155, rows, reuse: [], memo: {} };
  const before = M.sandNowInfo(sand, wall('2026-12-18T16:32'));
  assert.deepEqual([before.state, before.next.index, Math.round(before.next.wait), before.delivery.index, before.delivery.tons], ['wait', 1, 1708, 2, 30], 'before the plan: next row 12/19 21:00 in 28h28m, first delivery 22:00 30톤');
  const now = M.sandNowInfo(sand, wall('2026-12-19T22:20'));
  assert.deepEqual([now.state, now.index, now.stock, now.delivery.index, Math.round(now.delivery.wait)], ['now', 2, 145, 5, 160], '22:20: the 22:00 row, stock 145, next delivery 01:00 in 2h40m');
  rows[5].done = true;
  assert.equal(M.sandNowInfo(sand, wall('2026-12-19T22:20')).delivery, null, 'a delivery already checked done is not "next"');
  assert.deepEqual([M.sandNowInfo(sand, wall('2026-12-20T03:00')).state, M.sandNowInfo({ rows: [] }, wall('2026-12-20T03:00'))], ['after', null]);
  const view = read('efficiency/startup-shutdown.js'), css = read('efficiency/startup-shutdown.css');
  assert.match(view, /function paintSandRows\(\)[\s\S]*?'is-day-start'[\s\S]*?'is-same-day'[\s\S]*?const hasIn = finite\(row\.in\) && row\.in > 0;\n        tr\.classList\.toggle\('has-in', hasIn\);/);
  assert.match(view, /function renderSandTotals\(\) \{\n      paintSandRows\(\);/, 'repainted after every edit');
  assert.match(view, /<td class="ssp-in-cell"><input type="text" inputmode="decimal" data-ssp-sand-field="in"/);
  assert.match(view, /<p class="ssp-now-status" data-ssp-sand-now role="status" aria-live="polite" hidden><\/p>/, 'not .ssp-now-line (the chart line uses that)');
  assert.match(view, /info\.state === 'wait' \? ` · 다음 줄 <b>\$\{escape\(at\(info\.next\)\)\}<\/b>까지/);
  assert.match(view, /const nowTag = !plan\.baseTime \|\| now \|\| wall > lastAt \? '' : `<span class="ssp-legend-now">/, 'the curve shows 지금 at the end of the legend row only before the chart (CHART_HEAD_V2 — a finished plan shows none, DESIGN_POLISH_V1)');
  assert.doesNotMatch(view, /그래프 끝 지남/, 'no 지금 tag after the chart ends');
  assert.match(view, /<span class="ssp-legend-rate">승온: \$\{escape\(M\.heatingText\(plan\.heating\)\)\}<\/span>\$\{nowTag\}<\/div>\n        \$\{svg\}`;/, 'two rows: title, legend (no third 지금 row; the 실제 시점 summary row is gone — DESIGN_POLISH_V1 puts the plan gap on the chart labels)');
  assert.match(css, /\.ssp-legend \.ssp-legend-now \{/);
  assert.match(view, /autoSaveDone\(Number\(input\.dataset\.index\), row\.done\)/, '완료 saves right away');
  assert.match(view, /function autoSaveDone\(index, done\) \{\n      if \(!state\.current \|\| !signedIn\(\) \|\| isPhone\(\)\) return;/, 'only a saved plan on a signed-in PC');
  assert.match(view, /if \(state\.saving\) \{ state\.saveAgain = note; return; \}/);
  assert.match(view, /const again = state\.saveAgain; state\.saveAgain = null;\n        if \(again && isDirty\(\)\) void save\(\{ note: again \}\);/, 'a click during saving is saved right after');
  assert.match(view, /const bar = state\.saving \? 'saving' : dirty \? \(kind === 'error' \? 'error' : 'dirty'\) : state\.savedNote \? 'saved' : '';\n      const barKind = signedIn\(\) && !isPhone\(\) \? bar : '';/, 'save bar: dirty / saving / saved / error, PC and signed in only');
  assert.match(view, /if \(note \|\| !M\.same\(state\.plan, plan\) \|\| state\.pending\.size \|\| state\.invalid\.size\) \{\n          state\.current = currentOf\(payload\.item\);\n          state\.saved = M\.withDefaults\(savedPlan\);/, 'edits made while saving are kept, not overwritten by the saved copy');
  assert.match(view, /button\.hasAttribute\('data-ssp-save'\) \|\| button\.hasAttribute\('data-ssp-savebar-save'\)/);
  assert.match(css, /\.ssp-savebar \{ position: sticky; bottom: -16px;/, 'flush with the bottom of the scrolling view (its padding is 16px)');
  assert.match(css, /\.ssp-savebar\[data-state="saved"\] \.ssp-savebar-text::before \{ content: '✓';/);
  assert.match(css, /\.ssp-sand tbody tr\.has-in:not\(\.is-done\) > td\.ssp-in-cell \{ background: #e8f0ff; \}/);
  assert.match(view, /tr\.classList\.toggle\('is-reuse', hasIn && \/재이용\|재사용\/\.test\(row\.note \|\| ''\)\)/, '재이용 rows get their own color');
  assert.match(css, /\.ssp-sand tbody tr\.has-in\.is-reuse:not\(\.is-done\) > td\.ssp-in-cell \{ background: #ffedd5; \}/);
  assert.match(css, /\.ssp \.ssp-sand tbody :is\(input\[data-ssp-sand-field="in"\], input\[data-ssp-sand-field="use"\]\), \.ssp-sand tbody td\.ssp-stock, \.ssp-sand tfoot td\[data-ssp-total\] \{ font-size: 15\.5px; \}/, 'ton numbers a bit bigger');
});

test('sand plan follows the 0시 base time (SAND_FOLLOW_BASE_V1): same shift, opening-stock and done rows stay, manual 시간 옮기기', () => {
  const M = loadModel();
  assert.equal(M.minutesBetween('2026-12-19T21:00', '2026-12-20T12:00'), 900);
  assert.equal(M.minutesBetween('2026-12-19T21:00', '2026-12-19T20:30'), -30);
  assert.deepEqual([M.minutesBetween('', '2026-12-20T12:00'), M.minutesBetween('2026-12-19T21:00', '')], [0, 0]);
  const rows = [['2026-12-14', '00:00', null, null, false], ['2026-12-19', '21:00', null, 25, false], ['2026-12-19', '22:00', 30, 15, true], ['2026-12-20', '16:00', null, null, false], ['', '', null, null, false], ['2026-12-31', '23:30', null, 5, false]]
    .map(([date, clock, inc, use, done]) => ({ date, clock, in: inc, use, note: '', done }));
  const sand = { openingStock: 155, rows, reuse: [], memo: {} };
  const times = () => rows.map(row => `${row.date} ${row.clock}`.trim());
  assert.equal(M.shiftSandRows(sand, 900), 3, 'moves 21:00, 16:00 and 12/31 23:30');
  assert.deepEqual(times(), ['2026-12-14 00:00', '2026-12-20 12:00', '2026-12-19 22:00', '2026-12-21 07:00', '', '2027-01-01 14:30'], 'opening-stock row (above the first 입고·사용), done row and empty row stay');
  assert.equal(M.shiftSandRows(sand, -900), 3);
  assert.deepEqual(times(), ['2026-12-14 00:00', '2026-12-19 21:00', '2026-12-19 22:00', '2026-12-20 16:00', '', '2026-12-31 23:30'], 'and back');
  assert.equal(M.shiftSandRows(sand, 0), 0);
  assert.equal(M.shiftSandRows({ rows: [{ date: '2026-12-20', clock: '01:00', in: null, use: null }] }, 60), 1, 'no 입고·사용 anywhere: every row with a time moves');
  const view = read('efficiency/startup-shutdown.js'), css = read('efficiency/startup-shutdown.css');
  assert.match(view, /state\.plan\.baseTime = input\.value \|\| '';\n(?:        announceBase\(\);\n)?        const aligned = M\.alignSand\(state\.plan\);/, 'base time change moves the sand rows in the same edit (one undo step)');
  assert.doesNotMatch(view, /baseBefore/, 'the sand anchor remembers the 0시 instead');
  assert.match(view, /<input type="text" inputmode="decimal" data-ssp-sand-shift placeholder="예: \+15"/);
  assert.match(view, /button\.hasAttribute\('data-ssp-sand-shift-apply'\)\) shiftSandByInput\(\);/);
  assert.match(view, /input\.matches\?\.\('\[data-ssp-sand-shift\]'\)\) \{ event\.preventDefault\(\); shiftSandByInput\(\); return; \}/, 'Enter applies');
  assert.match(css, /#efficiencyStartupShutdownView \.ssp \.ssp-sand-shift \{ display: none !important; \}/, 'phones are view-only');
});

test('sand table is tied to the 0시 (SAND_ANCHOR_V1): plans opened later line up too, old plans by their 점화 row', () => {
  const M = loadModel();
  const make = () => ({ baseTime: '2026-12-20T12:00', ignitionHour: 0, sand: { openingStock: 155, reuse: [], memo: {}, rows: [
    ['2026-12-14', '00:00', null, null, ''], ['2026-12-19', '21:00', null, 25, '점화'], ['2026-12-19', '22:00', 30, 15, '신사'], ['2026-12-20', '16:00', null, null, '']]
    .map(([date, clock, inc, use, note]) => ({ date, clock, in: inc, use, note, done: false })) } });
  const times = plan => plan.sand.rows.map(row => `${row.date} ${row.clock}`);
  // 1번 계획처럼 0시만 먼저 바뀌어 저장된 예전 계획: '점화' 줄(12/19 21:00) = 보일러 점화로 보고 0시(12/20 12:00)에 맞춤
  let plan = make();
  assert.equal(M.sandAnchorGuess(plan), '2026-12-19T21:00');
  assert.deepEqual({ ...M.alignSand(plan, { guess: true }) }, { minutes: 900, moved: 3 });
  assert.deepEqual(times(plan), ['2026-12-14 00:00', '2026-12-20 12:00', '2026-12-20 13:00', '2026-12-21 07:00']);
  assert.equal(plan.sand.anchorTime, '2026-12-20T12:00');
  assert.deepEqual({ ...M.alignSand(plan, { guess: true }) }, { minutes: 0, moved: 0 }, 'opening again changes nothing');
  plan.baseTime = '';
  assert.deepEqual({ ...M.alignSand(plan) }, { minutes: 0, moved: 0 }, 'empty 0시: wait');
  plan.baseTime = '2026-12-20T14:00';
  assert.equal(M.alignSand(plan).minutes, 120, 'refilled: the whole change from the anchor');
  assert.equal(plan.sand.rows[1].clock, '14:00');
  // 기준이 없고 guess도 안 하면(새 계획에서 0시를 처음 적을 때) 지금 0시에 맞춰진 것으로
  plan = make();
  assert.deepEqual({ ...M.alignSand(plan) }, { minutes: 0, moved: 0 });
  assert.equal(plan.sand.anchorTime, '2026-12-20T12:00');
  plan = make(); plan.ignitionHour = 2;
  assert.equal(M.sandAnchorGuess(plan), '2026-12-19T19:00', '점화 row = 0시 + 보일러 점화 hr');
  plan = make(); plan.sand.rows[1].note = '#4 Aux. BLR 점화';
  assert.equal(M.sandAnchorGuess(plan), '', 'another boiler is not the ignition row');
  plan = make(); plan.sand.rows[1].note = '#2 보일러 점화';
  assert.equal(M.sandAnchorGuess(plan), '2026-12-19T21:00');
  // 저장: canonical·API가 anchorTime을 남김(형식이 틀리면 거절)
  const base = { ...M.canonical(M.withDefaults(M.newPlan('unit2', '2026-12-18'))), title: '앵커 시험' };
  assert.equal(M.canonical(M.withDefaults({ ...base, sand: { ...base.sand, anchorTime: '2026-12-20T12:00' } })).sand.anchorTime, '2026-12-20T12:00');
  assert.equal('anchorTime' in M.canonical(M.withDefaults(base)).sand, false);
  assert.equal(normalizePlan({ ...base, sand: { ...base.sand, anchorTime: '2026-12-20T12:00' } }).sand.anchorTime, '2026-12-20T12:00');
  assert.equal(normalizePlan({ ...base, sand: { ...base.sand, anchorTime: '2026-12-20 12:00' } }), null);
  assert.equal('anchorTime' in normalizePlan(base).sand, false);
  const view = read('efficiency/startup-shutdown.js');
  assert.match(view, /const aligned = M\.alignSand\(state\.plan, \{ guess: true \}\);\n      state\.saved = M\.withDefaults\(plan\);\n      if \(!aligned\.moved \|\| isPhone\(\)\) M\.alignSand\(state\.saved, \{ guess: true \}\);/, 'opening a plan lines the sand table up; only a real move is unsaved (PC)');
  assert.match(view, /const aligned = applyPlan\(payload\.item, payload\.item\.plan\);\n[^\n]*\n        if \(aligned\.moved && !isPhone\(\) && signedIn\(\)\) void save\(\{ note: \{ index: -1, text: alignText\(aligned, true, true\), fail: '유동사 시간 맞춤을 저장하지 못했습니다' \} \}\);\n        else if \(aligned\.moved && !isPhone\(\)\) setMessage\(alignText\(aligned, true\), 'dirty'\); else setMessage\(''\);/, 'lined up on open → saved at once on a signed-in PC (SAND_ANCHOR_SAVE_V1)');
  assert.match(view, /const aligned = M\.alignSand\(state\.plan, \{ guess: true \}\); \/\/ 예전 저장본도/, 'history restore too');
});

test('bed sand injection arrows add the 사용 column before the fuel switch and in total', () => {
  const M = loadModel();
  const plan = M.newPlan('unit2');
  plan.baseTime = '2026-12-20T13:00';
  plan.sand.rows = [
    { date: '2026-12-20', clock: '10:00', in: 100, use: 100 }, { date: '2026-12-20', clock: '16:00', in: null, use: 100 },
    { date: '2026-12-20', clock: '20:00', in: null, use: 45 }, { date: '2026-12-21', clock: '02:00', in: null, use: 50 },
    { date: '', clock: '', in: null, use: 999 }];
  const plain = value => JSON.parse(JSON.stringify(value)); // vm 안에서 만든 배열을 비교용으로 바꾼다
  assert.deepEqual(plain(M.sandMarks(plan).map(mark => [mark.key, mark.tons, mark.from, mark.to])), [['total', 295, -3, 13]], 'no fuel switch hour, total only');
  plan.fuelSwitchHour = 9;
  assert.deepEqual(plain(M.sandMarks(plan).map(mark => [mark.key, mark.tons])), [['beforeSwitch', 245], ['total', 295]]);
  plan.baseTime = '';
  assert.deepEqual(plain(M.sandMarks(plan)), [], 'needs the 0시 기준 시각 to place rows in hours');
});

test('the startup chart keeps its design, adds the 40℃/h shading and sand arrows, and prints on A4 landscape', () => {
  const view = read('efficiency/startup-shutdown.js');
  const M = loadModel();
  assert.equal(M.SERIES[0].bar, true, '발전량(MW) is a light-blue bar rising from the bottom');
  assert.equal(M.SERIES[0].color, '#9dc3e6');
  assert.match(view, /class="ssp-zone"/);
  assert.match(view, /class="ssp-sand-arrow\$\{tone\}"/);
  assert.match(view, /class="ssp-sand-edge\$\{tone\}"/, 'dotted vertical lines mark where the sand arrows start and end');
  assert.match(view, /function reportBottom\(plan\) \{[\s\S]*?<h2>※ 개요<\/h2>[\s\S]*?<h2>※ 참고 사항<\/h2>[\s\S]*?class="ssp-report-note"/, 'yellow notes and the overview appear only on the printout');
  assert.match(view, /function printHtml\(\)[\s\S]*?const bottom = reportBottom\(plan\);[\s\S]*?class="ssp ssp-report ssp-report-curve"[\s\S]*?\$\{bottom\}/);
  assert.match(view, /@page \{ size: A4 \$\{orientation\};/);
  assert.match(view, /return reportDoc\(title, 'landscape', body\);/, 'the curve prints on A4 landscape');
  assert.match(view, /data-ssp-print/);
  assert.match(view, /data-ssp-meta="fuelSwitchHour"/);
  assert.match(view, /M\.heatingZone\(plan\)/, 'the 40℃/h shading comes from the 550 below/above rates');
  assert.match(view, /const left = xHour\(heat\.from\), right = xHour\(heat\.to\);/, 'shading starts and ends exactly at the points');
  assert.doesNotMatch(view, /data-ssp-zone/, 'no separate zone table');
});

test('mobile app shows 기동/정지 in the 4 x 2 efficiency menu, with CURVE · 절차서 under it', () => {
  const html = read('mobile-app/index.html');
  const runtime = read('mobile-app/mobile-runtime-v14.js');
  assert.match(html, /id="efficiencyStartupShutdownTab"[\s\S]*?data-efficiency-tab="startup-shutdown"/);
  assert.match(html, /id="efficiencyStartupShutdownView"\s+data-efficiency-view="startup-shutdown"/);
  const model = html.indexOf('/efficiency/startup-plan-model.js'), view = html.indexOf('/efficiency/startup-shutdown.js');
  assert.ok(model > 0 && view > model, 'model loads before the view');
  assert.match(runtime, /"smp-dispatch","startup-shutdown","startup-procedure"\]\);const normalizedView/);
  assert.match(runtime, /window\.GSStartupShutdown\?\.selectView\(selectedView\);window\.GSStartupProcedure\?\.selectView\(selectedView\)\}/);
  assert.match(read('maintenance/efficiency-mobile-menu-v1.css'), /:not\(#efficiencyStartupShutdownTab\)/);
  const menu = read('efficiency/mobile-menu-compact.css');
  assert.match(menu, /grid-template-columns: repeat\(4, minmax\(0, 1fr\)\)/);
  assert.match(menu, /#efficiencyStartupMenuButton \{ order: 8 !important; \}/);
  assert.match(menu, /#efficiencyStartupShutdownTab \{ order: 9 !important; \}/);
  assert.match(menu, /#efficiencyStartupProcedureTab \{ order: 10 !important; \}/);
});

test('graph arrows typed on the PC are saved and drawn between their hours', () => {
  const plan = samplePlan();
  const saved = normalizePlan({ ...plan, arrows: [{ from: 0, to: 9, text: ' 연료 전환 전 Bed 형성 ' }, { from: 14.5, to: null, text: '' }] });
  assert.deepEqual(saved.arrows, [{ from: 0, to: 9, text: '연료 전환 전 Bed 형성' }, { from: 14.5, to: null, text: '' }]);
  assert.deepEqual(normalizePlan(plan).arrows, [], 'older plans have no arrows');
  assert.equal(normalizePlan({ ...plan, arrows: [{ from: 0, to: 500, text: 'x' }] }), null, 'hour out of range');
  assert.equal(normalizePlan({ ...plan, arrows: [{ from: 0, to: 1, text: 'x'.repeat(61) }] }).arrows[0].text.length, 60, 'text is cut at 60 characters');
  assert.equal(normalizePlan({ ...plan, arrows: Array.from({ length: 13 }, () => ({ from: 0, to: 1, text: '' })) }), null, 'at most 12 arrows');
  assert.equal(normalizePlan({ ...plan, arrows: [{ from: 0, to: 1, width: 2 }] }), null, 'unknown fields');
  const M = loadModel();
  const plain = value => JSON.parse(JSON.stringify(value));
  assert.deepEqual(plain(M.customArrows({ arrows: [{ from: 9, to: 0, text: ' a ' }, { from: 1, to: 1, text: 'same hour' }, { from: null, to: 2, text: 'blank' }] })),
    [{ from: 0, to: 9, text: 'a', color: '', fill: false }]);
  const base = M.newPlan('unit2', '2026-12-17');
  assert.deepEqual(plain(base.arrows), []);
  assert.equal(M.same(base, { ...base, arrows: [{ from: 0, to: 9, text: 'a' }] }), false, 'adding an arrow is an unsaved change');
  const view = read('efficiency/startup-shutdown.js');
  assert.match(view, /\.\.\.M\.customArrows\(plan\)/, 'typed arrows are drawn after the sand arrows');
  assert.match(view, /data-ssp-arrow-add/);
});

test('화살표 색 (ARROW_COLOR_V1): each graph arrow can take a color and shade its hour range, saved in the same shape on both sides', () => {
  const plan = samplePlan(), M = loadModel();
  const plain = value => JSON.parse(JSON.stringify(value));
  const rows = [{ from: 0, to: 14, text: '총 투입량', color: 'blue' }, { from: 0, to: 9, text: '연료 전환 전', color: 'orange', fill: true },
    { from: 14, to: 15, text: 'Steam Blowing', color: '', fill: false }, { from: 3, to: 5, text: '칠하기만', fill: true }];
  const saved = normalizePlan({ ...plan, arrows: rows }).arrows;
  assert.deepEqual(saved, [{ from: 0, to: 14, text: '총 투입량', color: 'blue' }, { from: 0, to: 9, text: '연료 전환 전', color: 'orange', fill: true },
    { from: 14, to: 15, text: 'Steam Blowing' }, { from: 3, to: 5, text: '칠하기만', fill: true }], 'default color and no shading keep the old saved shape');
  assert.equal(normalizePlan({ ...plan, arrows: [{ from: 0, to: 1, color: 'pink' }] }), null, 'only the six colors');
  assert.equal(normalizePlan({ ...plan, arrows: [{ from: 0, to: 1, color: '#ff0000' }] }), null, 'no free CSS colors');
  assert.equal(normalizePlan({ ...plan, arrows: [{ from: 0, to: 1, fill: 'yes' }] }), null);
  assert.deepEqual(normalizeShutdownPlan({ ...shutdownSample(), arrows: [{ from: -2, to: 6, text: 'Bed Ash', color: 'red', fill: true }] }).arrows, [{ from: -2, to: 6, text: 'Bed Ash', color: 'red', fill: true }]);
  // 화면 모델의 저장 모양 = 서버 저장 모양(저장 뒤 '저장 전'으로 잘못 보이지 않게)
  const base = M.withDefaults({ ...M.newPlan('unit2', '2026-12-20'), arrows: rows });
  assert.equal(JSON.stringify(M.canonical(base).arrows), JSON.stringify(saved));
  assert.equal(M.same(base, { ...base, arrows: plain(saved) }), true, 'a saved plan reopened is not an unsaved change');
  assert.equal(M.same(base, { ...base, arrows: plain(saved).map((row, i) => i ? row : { ...row, color: 'green' }) }), false, 'changing a color is an unsaved change');
  const sd = M.newShutdownPlan('unit1', '2026-12-20');
  assert.equal(M.sameShutdown({ ...sd, arrows: [{ from: 0, to: 4, text: 'a' }] }, { ...sd, arrows: [{ from: 0, to: 4, text: 'a', fill: true }] }), false);
  assert.deepEqual(plain(M.customArrows({ arrows: [{ from: 9, to: 0, text: 'a', color: 'purple', fill: true }, { from: 1, to: 2, text: 'b', color: 'pink' }] })),
    [{ from: 0, to: 9, text: 'a', color: 'purple', fill: true }, { from: 1, to: 2, text: 'b', color: '', fill: false }], 'unknown colors draw in the default color');
  assert.deepEqual(plain(M.ARROW_COLORS.map(item => item.key)), ['', 'red', 'orange', 'green', 'blue', 'purple']);
  assert.deepEqual(plain(M.ARROW_COLORS.map(item => item.name)), ['기본', '빨강', '주황', '초록', '파랑', '보라']);
  assert.match(read('functions/api/startup-plans.js'), /const ARROW_COLOR_KEYS = \['red', 'orange', 'green', 'blue', 'purple'\];/, 'the server accepts the same colors');

  const view = read('efficiency/startup-shutdown.js'), shut = read('efficiency/shutdown-plan.js'), css = read('efficiency/startup-shutdown.css');
  // 표: 눌러서 아래로 펼치는 색 목록(사용자 12-20 21:53 — 점을 한 줄로 늘어놓지 말고) + [칠하기], 줄 왼쪽 색 띠, 빈 표는 5칸
  assert.match(view, /<th scope="col">색 <small>· 구간 칠하기<\/small><\/th>/);
  assert.match(view, /\$\{arrowStyleCell\(row, index, prefix\)\}/);
  assert.match(view, /<select class="ssp-arrow-color\$\{tone\}" data-\$\{prefix\}-arrow-color="\$\{index\}" aria-label="\$\{index \+ 1\}번 화살표 색"/);
  assert.match(view, /`<option value="\$\{item\.key\}"\$\{item\.key \? ` class="is-\$\{item\.key\}"` : ''\}\$\{item\.key === color \? ' selected' : ''\}>● \$\{escape\(item\.name\)\}<\/option>`/);
  assert.doesNotMatch(view, /ssp-swatch/, 'no row of color dots');
  assert.match(view, /class="ssp-arrow-fill\$\{tone\}" data-\$\{prefix\}-arrow-fill="\$\{index\}" aria-pressed="\$\{fill\}"/);
  assert.match(view, /<tr class="ssp-arrow-row\$\{M\.arrowColor\(row\.color\)/);
  assert.match(view, /'<tr><td colspan="5" class="ssp-empty-row">그래프에 표시할 구간이 있으면 화살표를 추가하세요\.<\/td><\/tr>'/);
  // 고르기(change)·[칠하기](click): 기동·정지 같은 함수, 한 번 = 되돌리기 한 단계, 기본·칠하기 끔은 칸을 지움
  assert.match(view, /const color = M\.arrowColor\(el\.value\);\n      if \(color\) row\.color = color; else delete row\.color;/);
  assert.match(view, /if \(input\.matches\('select\[data-ssp-arrow-color\]'\) && pickArrowStyle\(state\.plan, input, 'ssp'\)\) \{[^\n]*\n        renderArrows\(\); renderChart\(\); renderStatus\(\); arrowStyleFocus\(panel, input, 'ssp'\); return;/);
  assert.match(shut, /if \(input\.matches\('select\[data-ssd-arrow-color\]'\) && pickArrowStyle\(state\.plan, input, 'ssd'\)\) \{[^\n]*\n        renderArrows\(\); renderChart\(\); renderStatus\(\); arrowStyleFocus\(pane, input, 'ssd'\); return;/);
  assert.match(view, /\} else if \(row\.fill === true\) delete row\.fill;\n    else row\.fill = true;/);
  assert.match(view, /\} else if \(pickArrowStyle\(state\.plan, button, 'ssp'\)\) \{[^\n]*\n        renderArrows\(\); renderChart\(\); renderStatus\(\); arrowStyleFocus\(panel, button, 'ssp'\);/);
  assert.match(shut, /\} else if \(pickArrowStyle\(state\.plan, button, 'ssd'\)\) \{[^\n]*\n        renderArrows\(\); renderChart\(\); renderStatus\(\); arrowStyleFocus\(pane, button, 'ssd'\);/);
  // 그래프: 색 class, 색마다 화살촉, 양 끝 점선 색, 칠하기는 승온 구간 바로 뒤(눈금선 아래) — 기동·정지·출력·PDF 같음
  assert.match(view, /class="ssp-sand-arrow\$\{tone\}" marker-start="url\(#\$\{id\}-start\$\{sfx\}\)" marker-end="url\(#\$\{id\}-end\$\{sfx\}\)"/);
  assert.match(view, /class="ssp-sand-label\$\{tone\}"/);
  assert.match(view, /const arrowMarkers = id => `<defs>\$\{M\.ARROW_COLORS\.map\(/);
  assert.match(view, /\$\{zones\}\$\{arrowZones\}\$\{grid\}/);
  assert.match(shut, /\$\{arrowZones\}\$\{grid\}/);
  assert.match(view, /class="ssp-arrow-zone\$\{mark\.color \? ' is-' \+ mark\.color : ''\}"/);
  // 색은 CSS 한 곳(여섯 줄), 휴대폰은 색 칸 숨김
  for (const key of ['red', 'orange', 'green', 'blue', 'purple']) assert.match(css, new RegExp(`\\.is-${key}:is\\(\\.ssp-arrow-row, \\.ssp-arrow-fill, \\.ssp-arrow-color, \\.ssp-sand-arrow, \\.ssp-sand-label, \\.ssp-sand-edge, \\.ssp-arrow-head, \\.ssp-arrow-zone, option\\) \\{ --arrow: #`));
  assert.match(css, /\.ssp-arrow-color option \{ color: var\(--arrow-text\); background: #fff; font-weight: 700; \}/, 'each choice in the list is written in its own color');
  assert.match(css, /\.ssp-chart \.ssp-arrow-zone \{ fill: var\(--arrow-zone\); fill-opacity: \.13; \}/);
  assert.match(css, /\.ssp-arrow-table :is\(th, td\):nth-child\(4\) \{ display: none; \}/);
  assert.match(css, /\.ssp-arrow-table thead th:nth-child\(5\) \{ width: 0; padding: 0; \}/);
});

test('shutdown plans keep graph arrows too and draw them on the shutdown curve', () => {
  const plan = shutdownSample();
  assert.deepEqual(normalizeShutdownPlan(plan).arrows, [], 'older shutdown plans have no arrows');
  assert.deepEqual(normalizeShutdownPlan({ ...plan, arrows: [{ from: -2, to: 6, text: 'Bed Ash 배출' }] }).arrows, [{ from: -2, to: 6, text: 'Bed Ash 배출' }]);
  assert.equal(normalizeShutdownPlan({ ...plan, arrows: [{ from: -2, to: 999 }] }), null);
  const M = loadModel();
  const base = M.newShutdownPlan('unit1', '2026-12-17');
  assert.deepEqual(JSON.parse(JSON.stringify(M.shutdownWithDefaults({ ...base, arrows: undefined }).arrows)), []);
  assert.equal(M.sameShutdown(base, { ...base, arrows: [{ from: 0, to: 4, text: 'a' }] }), false, 'adding an arrow is an unsaved change');
  const view = read('efficiency/shutdown-plan.js');
  assert.match(view, /arrowSvg\(M\.customArrows\(plan\)/);
  assert.match(view, /\$\{arrowSection\('ssd'\)\}[\s\S]*data-ssd-meta="notes"/, 'arrows sit beside the notes');
  assert.match(read('efficiency/startup-shutdown.js'), /\$\{arrowSection\('ssp'\)\}\s*<div class="ssp-extra-inputs">/, 'startup: arrows beside 개요 and 참고 사항');
});

test('shutdown plans have an overview next to the graph arrows', () => {
  const plan = shutdownSample();
  assert.equal(normalizeShutdownPlan(plan).overview, '', 'older shutdown plans get an empty overview');
  assert.equal(normalizeShutdownPlan({ ...plan, overview: ' 정비일정 : 2026.05.02 ~ 05.20 ' }).overview, '정비일정 : 2026.05.02 ~ 05.20');
  assert.equal(normalizeShutdownPlan({ ...plan, overview: 3 }), null);
  const M = loadModel();
  const base = M.newShutdownPlan('unit1', '2026-12-17');
  assert.equal(M.sameShutdown(base, { ...base, overview: '정비일정' }), false);
  assert.match(read('efficiency/shutdown-plan.js'), /data-ssd-meta="overview"[\s\S]*data-ssd-meta="notes"/, '개요 above 참고 사항');
});

test('today SMP shows on one line on phones', () => {
  const css = read('efficiency/smp-today.css');
  assert.match(css, /max-width: 600px\)[\s\S]*\.smp-today-summary \{ display: grid; grid-template-columns: auto minmax\(0, 1fr\) auto;/);
  assert.match(css, /#smpTodaySummary \.smp-today-review \{ grid-column: 3; grid-row: 1;/);
  for (const page of ['index.html', 'mobile-app/index.html']) assert.match(read(page), /smp-today\.css\?v=20261217-v9/);
});

test('the startup curve has a print preview that shows the A4 sheet without printing', () => {
  const view = read('efficiency/startup-shutdown.js');
  assert.match(view, /data-ssp-preview[^>]*>출력 미리보기<\/button>\s*<button type="button" class="ssp-primary" data-ssp-print/);
  assert.match(view, /const html = portrait \? sandPrintHtml\(\) : printHtml\(\);/);
  assert.match(view, /frame\.srcdoc = html\.replace/, 'the preview uses the same page as printing');
  assert.match(view, /else if \(event\.target\.closest\('\[data-preview-print\]'\)\) printDoc\(html\);/);
  assert.match(view, /event\.key === 'Escape'/);
  assert.match(read('efficiency/startup-shutdown.css'), /\[data-ssd-arrow-remove\], \[data-ssp-preview\]\) \{ display: none !important; \}/, 'hidden on phones');
});

test('phones get a very compact, read-only startup/shutdown view', () => {
  const css = read('efficiency/startup-shutdown.css');
  const phone = css.slice(css.indexOf('STARTUP_MOBILE_V3'));
  assert.ok(phone.length > 0 && /max-width: 768px/.test(phone));
  assert.match(phone, /\.ssp-heading h3 \{ display: none; \}/, 'the 기동/정지 title is already in the menu');
  assert.match(phone, /\.ssp-meta \{ display: none !important; \}/, 'title, unit and date are already in the plan list and chart title');
  assert.match(read('efficiency/shutdown-plan.js'), /const nearDay = /, 'shutdown hour labels do not pile up next to a date label');
  assert.match(phone, /-webkit-appearance: none; appearance: none; display: flex; align-items: center; width: 100% !important; min-width: 0 !important;/, 'iPhone date boxes stay inside their cell, value centered (display:block puts it at the top on iPhone)');
  assert.doesNotMatch(phone, /input\[type="datetime-local"\]\) \{[^}]*display: block/);
  assert.match(phone, /\.ssp-plan-select select \{[^}]*font-size: 16px !important;/, 'no iPhone zoom when picking a plan');
  assert.match(phone, /\.ssp-heating \{ display: none !important; \}/, 'the heating rule is in the chart legend');
  assert.match(phone, /:has\(textarea:placeholder-shown\) \{ display: none !important; \}/, 'empty memo boxes are hidden');
  assert.match(phone, /::placeholder \{ color: transparent !important; \}/);
  const view = read('efficiency/startup-shutdown.js');
  assert.match(view, /area\.readOnly = isPhone\(\)/, 'memo boxes are read-only on phones but can be scrolled');
  assert.match(read('efficiency/shutdown-plan.js'), /chartMarkup\(measured >= 700 \? measured : 1100, plotBottom\(\)\)/);
});

test('bed ash table headers read Material / Silo on phones and stay full on PC', () => {
  const view = read('efficiency/shutdown-plan.js');
  assert.match(view, /<span class="ssd-head-long">Bed <\/span>Material<span class="ssd-head-long"> Bin<\/span>/);
  assert.match(view, /<span class="ssd-head-long">Bed Ash <\/span>Silo/);
  const css = read('efficiency/startup-shutdown.css');
  const phone = css.slice(css.indexOf('STARTUP_MOBILE_V3'));
  assert.match(phone, /\.ssd-bedash \.ssd-head-long \{ display: none; \}/);
  assert.doesNotMatch(css.slice(0, css.indexOf('STARTUP_MOBILE_V3')), /ssd-head-long/, 'PC keeps Bed Material Bin / Bed Ash Silo');
});

test('opening startup/shutdown shows the most recently saved plan without choosing it', () => {
  const view = read('efficiency/startup-shutdown.js');
  assert.match(view, /function openLatestIfIdle\(\) \{[\s\S]*?if \(state\.current \|\| state\.planRequest \|\| isDirty\(\) \|\| !state\.list\.length\) return;\s*void openPlan\(state\.list\[0\]\.id\);/);
  assert.match(view, /renderList\(\);\s*openLatestIfIdle\(\);/, 'after the list arrives');
  assert.match(view, /state\.autoOpen = true;\s*void loadList\(\);/, 'each time the view is opened');
  const shutdown = read('efficiency/shutdown-plan.js');
  assert.match(shutdown, /renderList\(\);\s*openLatestIfIdle\(\);/);
  assert.match(shutdown, /if \(visible\(\)\) \{ state\.autoOpen = true; void loadList\(\); \}/);
  assert.match(read('functions/api/startup-plans.js'), /ORDER BY updated_at DESC, id DESC/, 'the list is newest first');
});

test('hour columns can be removed and added like the printed sheet (-12, -5, -1, 0 …)', () => {
  const M = loadModel();
  const plan = JSON.parse(JSON.stringify({ ...M.createPlan?.('unit2') ?? {}, ...samplePlan(), hourFrom: -12, hourTo: 3,
    series: { output: { '-12': 85, '-5': 85, '-1': 85, '0': 85, '1': 85 }, temp: { '-12': 30, '-5': 30, '-1': 30, '0': 30, '1': 110, '3': 270 }, load1: {}, load2: {} },
    events: { '-12': '점화 준비' } }));
  assert.deepEqual([...M.hours(plan)], Array.from({ length: 16 }, (_, index) => index - 12), 'old plans: every hour from hourFrom to hourTo');
  // 빈 칸 지우기: 값·작업 메모가 없는 칸만, 0시 칸은 남긴다
  assert.equal(M.removeEmptyHours(plan), 10);
  assert.deepEqual([...M.hours(plan)], [-12, -5, -1, 0, 1, 3]);
  assert.deepEqual([...plan.hours], [-12, -5, -1, 0, 1, 3]);
  assert.equal(M.hourGap(plan.hours, 1), true, '-5 sits next to removed columns');
  assert.equal(M.hourGap(plan.hours, 3), false, '0 has neighbours -1 and 1');
  // 칸 위치: 지운 칸 사이는 이웃 두 칸 사이를 나눈다
  assert.equal(M.hourIndex(plan.hours, -8.5), 0.5);
  assert.equal(M.hourIndex(plan.hours, 0), 3);
  assert.equal(M.hourIndex(plan.hours, 2), 4.5);
  assert.equal(M.hourIndex(plan.hours, 3.5), 5.5, 'outside the last column 1 hour = 1 column');
  // 0시 칸은 지울 수 없고, 1hr 이후 칸은 하나 이상 남긴다
  assert.equal(M.removeHour(plan, 0).ok, false);
  assert.equal(M.removeHour(plan, 1).ok, true);
  assert.equal(plan.series.output['1'], undefined, 'the values of a removed column go with it');
  assert.equal(M.removeHour(plan, 3).ok, false);
  assert.equal(M.addHour(plan, 2).ok, true);
  assert.equal(M.addHour(plan, 2).ok, false, 'no duplicate column');
  assert.equal(M.addHour(plan, 1.5).ok, false, 'whole hours only');
  assert.deepEqual([...M.hours(plan)], [-12, -5, -1, 0, 2, 3]);
  // 처음·끝 칸 밖 칸을 더하면 표시 시간도 넓어진다
  assert.equal(M.addHour(plan, 22).ok, true);
  assert.equal(plan.hourTo, 22);
  assert.deepEqual([...M.hours(plan)], [-12, -5, -1, 0, 2, 3, 22]);
  // 표시 시간을 바꾸면 범위 안에서 지운 칸은 그대로, 넓힌 쪽만 한 시간씩
  assert.deepEqual([...M.rangeHours(plan, -14, 22)], [-14, -13, -12, -5, -1, 0, 2, 3, 22]);
  // 빠진 칸이 없게 되면 예전 형식(hours 없음)으로 돌아간다
  M.setHours(plan, [-2, -1, 0, 1, 2]);
  assert.equal(plan.hours, undefined);
  assert.equal(plan.hourFrom, -2); assert.equal(plan.hourTo, 2);
});

test('rate fill measures from the previous column when columns were removed', () => {
  const M = loadModel();
  const plan = { ...samplePlan(), hourFrom: -5, hourTo: 3, hours: [-5, -1, 0, 1, 2, 3], heating: { pivot: 550, below: 40, above: 100 },
    series: { output: {}, temp: { '-5': 30, '3': 400 }, load1: {}, load2: {} }, events: {} };
  const { temp, filled } = M.fillByRate(plan);
  assert.equal(filled, 4);
  assert.equal(temp['-1'], 30 + 40 * 4, '4 hours after -5');
  assert.equal(temp['0'], 230);
  assert.equal(temp['2'], 310);
  const checks = M.rateChecks({ ...plan, series: { ...plan.series, temp } });
  assert.equal(checks['-1'].gap, 4, 'the rate check divides by the real hours between columns');
});

test('the API keeps an explicit column list and drops values of removed columns', () => {
  const plan = { ...samplePlan(), hourFrom: -4, hourTo: 19, hours: [-4, -1, 0, 1, 13, 19] };
  const saved = normalizePlan(plan);
  assert.deepEqual(saved.hours, [-4, -1, 0, 1, 13, 19]);
  assert.equal(saved.series.output['-4'], 75);
  assert.equal(saved.series.temp['0'], 50);
  assert.equal(saved.series.output['13'], 170);
  assert.equal(normalizePlan(samplePlan()).hours, undefined, 'plans without removed columns stay as before');
  assert.equal(normalizePlan({ ...plan, hours: [-4, -1, 1, 19] }), null, 'the 0 column stays');
  assert.equal(normalizePlan({ ...plan, hours: [-4, 0, -1, 19] }), null, 'ascending');
  assert.equal(normalizePlan({ ...plan, hours: [-3, -1, 0, 19] }), null, 'first column = hourFrom');
  assert.equal(normalizePlan({ ...plan, hours: [-4, 0, 0, 19] }), null, 'no duplicates');
  const dropped = normalizePlan({ ...plan, hours: [-4, 0, 1, 19] });
  assert.equal(dropped.series.temp['-1'], undefined, 'values in a removed column are not saved');
  assert.equal(dropped.events['-1'], undefined);
  // 띄엄띄엄이면 hourFrom~hourTo가 넓어도 칸 수만 센다
  const wide = Array.from({ length: 60 }, (_, index) => index - 20).filter(hour => hour <= 0 || hour % 3 === 0);
  wide.push(160);
  const longPlan = { ...samplePlan(), hourFrom: -20, hourTo: 160, hours: wide, series: {}, events: {} };
  assert.deepEqual(normalizePlan(longPlan).hours, wide);
  const shutdown = normalizeShutdownPlan({ ...shutdownSample(), hours: [-16, -15, 0, 2, 48] });
  assert.deepEqual(shutdown.hours, [-16, -15, 0, 2, 48]);
  assert.equal(shutdown.series.temp['48'], 70);
  assert.equal(normalizeShutdownPlan({ ...shutdownSample(), hours: [-16, -15, 2, 48] }), null);
});

test('both screens show × on hour headers and column tools on PC only', () => {
  for (const [file, prefix] of [['efficiency/startup-shutdown.js', 'ssp'], ['efficiency/shutdown-plan.js', 'ssd']]) {
    const view = read(file);
    assert.match(view, new RegExp(`head\\('hour', list\\.map\\(hour => hourHead\\(hour, '${prefix}'(?:, marks)?\\)\\)`), `${file}: × on hour headers`);
    assert.match(view, new RegExp(`\\$\\{colTools\\('${prefix}'\\)\\}`), `${file}: column tools above the table`);
    assert.match(view, /M\.hasHourData\(state\.plan, hour\) && !root\.confirm\(/, `${file}: asks before removing a column with values`);
    assert.match(view, /const xHour = hour => X0 \+ step \* \(M\.hourIndex\(list, hour\) \+ 0\.5\)/, `${file}: arrows and zones follow the columns`);
    assert.match(view, /M\.setHours\(state\.plan, next\)/, `${file}: the range keeps removed columns`);
    assert.match(view, /M\.hourGap\(list, index\)/, `${file}: hour labels next to removed columns`);
  }
  assert.match(read('efficiency/startup-shutdown.js'), /data-\$\{prefix\}-col-remove="\$\{hour\}"/);
  assert.match(read('efficiency/startup-shutdown.js'), /hour === 0 \? ''/, 'no × on the 0 column');
  const css = read('efficiency/startup-shutdown.css');
  const phone = css.slice(css.indexOf('STARTUP_MOBILE_V3'));
  assert.match(phone, /\.ssp :is\(\.ssp-col-tools, \.ssp-col-remove\) \{ display: none !important; \}/, 'phones are read-only');
  assert.doesNotMatch(phone, /ssp-rate-toggle\) \{ display: none/, 'the rate mark switch is on phones too');
});

test('the 일 and 시간 rows fill in from the 0시 time and can be edited per column', () => {
  const M = loadModel();
  const plan = { ...samplePlan(), baseTime: '2026-12-20T13:00', hourFrom: -12, hourTo: 12, series: { output: {}, temp: { '1': 110 }, load1: {}, load2: {} }, events: {} };
  let clocks = M.columnClocks(plan);
  const days = list => JSON.parse(JSON.stringify(list.filter(c => c.showDay).map(c => [c.hour, c.day])));
  assert.deepEqual(days(clocks), [[-12, '12/20'], [11, '12/21']], 'dates only where the day changes');
  assert.equal(clocks[0].time, '01:00');
  M.setClockEdit(plan, -12, 'time', '01:30');
  M.setClockEdit(plan, 10, 'date', '2026-12-21');
  M.setClockEdit(plan, 0, 'time', '13:00');
  assert.deepEqual(JSON.parse(JSON.stringify(plan.clockEdits)), { '-12': { time: '01:30' }, '10': { date: '2026-12-21' } }, 'a time equal to the automatic one is not kept');
  clocks = M.columnClocks(plan);
  assert.equal(clocks[0].time, '01:30'); assert.equal(clocks[0].timeEdited, true); assert.equal(clocks[0].autoTime, '01:00');
  assert.deepEqual(days(clocks), [[-12, '12/20'], [10, '12/21']], 'an edited date moves the day change');
  assert.deepEqual(JSON.parse(JSON.stringify(M.canonical(plan).clockEdits)), { '10': { date: '2026-12-21' }, '-12': { time: '01:30' } });
  assert.equal(M.same(plan, { ...plan, clockEdits: undefined }), false, 'editing a date or time is a change to save');
  M.removeHour(plan, 10);
  assert.equal(plan.clockEdits['10'], undefined, 'removing a column drops its edited date and time');
  M.setClockEdit(plan, -12, 'time', '');
  assert.equal(plan.clockEdits, undefined, 'clearing the cell goes back to the automatic value');
  assert.equal('clockEdits' in M.canonical(plan), false, 'plans without edits keep their old shape');
});

test('the API keeps edited dates and times and the rate mark setting', () => {
  const plan = { ...samplePlan(), clockEdits: { '-4': { time: '06:30' }, '13': { date: '2025-10-19', time: '04:00' }, '40': { time: '01:00' } }, rateMarks: false };
  const saved = normalizePlan(plan);
  assert.deepEqual(saved.clockEdits, { '13': { date: '2025-10-19', time: '04:00' }, '-4': { time: '06:30' } }, 'columns outside the table are dropped');
  assert.equal(saved.rateMarks, false);
  assert.equal('rateMarks' in normalizePlan({ ...samplePlan(), rateMarks: true }), false, 'marks on is the default and is not stored');
  assert.equal('clockEdits' in normalizePlan(samplePlan()), false);
  assert.equal(normalizePlan({ ...samplePlan(), clockEdits: { '1': { time: '25:00' } } }), null);
  assert.equal(normalizePlan({ ...samplePlan(), clockEdits: { '1': { date: '2025-02-30' } } }), null);
  assert.equal(normalizePlan({ ...samplePlan(), clockEdits: { '1': { day: '12/21' } } }), null);
  assert.equal(normalizePlan({ ...samplePlan(), rateMarks: 'off' }), null);
  const shutdown = normalizeShutdownPlan({ ...shutdownSample(), clockEdits: { '0': { date: '2025-05-02', time: '22:30' } } });
  assert.deepEqual(shutdown.clockEdits, { '0': { date: '2025-05-02', time: '22:30' } });
  assert.equal(normalizeShutdownPlan({ ...shutdownSample(), rateMarks: false }), null, 'shutdown plans have no heating rate check');
});

test('both screens draw editable 일·시간 cells and use them in the chart; the rate marks can be turned off', () => {
  const view = read('efficiency/startup-shutdown.js');
  const shutdown = read('efficiency/shutdown-plan.js');
  for (const [source, prefix] of [[view, 'ssp'], [shutdown, 'ssd']]) {
    assert.match(source, new RegExp(`head\\('일', clockCells\\('date', clocks, '${prefix}'(?:, marks)?\\), 'ssp-head-day'\\)`));
    assert.match(source, new RegExp(`head\\('시간', clockCells\\('time', clocks, '${prefix}'(?:, marks)?\\), 'ssp-head-time'\\)`));
    assert.match(source, /const clocks = M\.columnClocks\(plan, list\); \/\/ 표에서 고친 날짜·시각 그대로/, 'chart labels follow edited dates and times');
    assert.match(source, new RegExp(`readClockCell\\(state\\.plan, input, '${prefix}'\\)`));
  }
  assert.match(view, /data-\$\{prefix\}-clock="\$\{kind\}" data-hour="\$\{c\.hour\}" data-r="\$\{kind === 'date' \? -2 : -1\}"/, 'arrow keys reach the 일·시간 rows');
  assert.match(view, /<input type="checkbox" data-ssp-rate-marks checked>승온율 초과 표시/);
  assert.match(view, /if \(input\.checked\) delete state\.plan\.rateMarks; else state\.plan\.rateMarks = false;/);
  assert.match(view, /input\.classList\.toggle\('is-over', isOver && marks\)/);
  assert.match(view, /const checks = marksOn\(\) \? M\.rateChecks\(plan\) : \{\};/, 'no red rings in the chart or print when off');
  assert.match(view, /if \(isPhone\(\)\) \{ setPhoneRateMarks\(input\.checked\); renderRates\(\); renderChart\(\); return; \}/, 'phones remember it on the phone (saving is PC only)');
  assert.match(view, /function marksOn\(\) \{ return isPhone\(\) && phoneRateMarks !== null \? phoneRateMarks : M\.rateMarksOn\(state\.plan\); \}/);
  assert.ok(view.indexOf('let phoneRateMarks') < view.indexOf('function renderMeta'), 'declared before the first render');
  const css = read('efficiency/startup-shutdown.css');
  assert.match(css, /\.ssp \.ssp-grid thead \.ssp-clock-cell input\.is-edited \{ color: #1d4ed8; font-weight: 700; \}/);
});

test('phones can scroll the 기동/정지 and SMP views up and down', () => {
  const startup = read('efficiency/startup-shutdown.css');
  const phone = startup.slice(startup.indexOf('STARTUP_MOBILE_V3'));
  assert.match(phone, /#efficiencyStartupShutdownView\.is-active \{ display: block !important; padding: 0 6px 14px !important; overflow-x: hidden !important; overflow-y: auto !important;/);
  const smp = read('efficiency/smp-dispatch.css');
  const smpPhone = smp.slice(smp.indexOf('SMP_DISPATCH_MOBILE_V2'));
  assert.ok(smpPhone.length > 0);
  assert.match(smpPhone, /html body #efficiencyTeamModal #efficiencySmpDispatchView\.is-active \{ display: block !important;[^}]*overflow-y: auto !important;/);
  // 효율팀 휴대폰 공통 규칙이 overflow:hidden을 건다: 위 규칙이 이기려면 id가 둘인 선택자여야 한다
  assert.match(read('mobile-app/mobile-style-v13.css'), /#efficiencyTeamModal \.efficiency-team-view\.is-active\{display:flex!important;[^}]*overflow:hidden!important\}/);
});

test('the SMP view is compact on phones', () => {
  const view = read('efficiency/smp-dispatch.js');
  assert.match(view, /<a class="smp-source-mini" data-smp-source-mini /, 'a small source link next to the date');
  assert.match(view, /\$\('source'\)\.href = \$\('source-mini'\)\.href = /);
  assert.match(view, /<span class="smp-hour-end">~\$\{M\.clock\(\(index \+ 1\) \* 60\)\}<\/span>/, 'phones show only the start time');
  const css = read('efficiency/smp-dispatch.css');
  const phone = css.slice(css.indexOf('SMP_DISPATCH_MOBILE_V2'));
  assert.match(phone, /#efficiencySmpDispatchView \.smp-heading \{ display: none; \}/);
  assert.match(phone, /#efficiencySmpDispatchView \.smp-hourly-grid \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\); gap: 5px; \}/, 'the two half-day tables sit side by side');
  assert.match(phone, /#efficiencySmpDispatchView :is\(\.smp-long, \.smp-hour-end\) \{ display: none; \}/);
  assert.match(phone, /\.smp-date-label input \{[^}]*font-size: 16px;/, 'no iPhone zoom on the date box');
  assert.match(css.slice(0, css.indexOf('SMP_DISPATCH_MOBILE_V2')), /\.smp-source-mini, \.smp-date-text \{ display: none; \}/, 'PC keeps the 단가 출처 heading link and the normal date box');
  assert.match(view, /<span class="smp-date-text" data-smp-date-text aria-hidden="true">/, 'phones show a small date text over the real date box');
  assert.match(phone, /\.smp-date-label input \{ position: absolute; inset: 0; z-index: 1;[^}]*opacity: 0; font-size: 16px;/, 'the real date box stays 16px and opens the picker');
  for (const page of ['index.html', 'mobile-app/index.html']) {
    assert.match(read(page), /smp-dispatch\.css\?v=20261229-v11/);
    assert.match(read(page), /smp-dispatch\.js\?v=20261229-v12/);
  }
});

test('보일러 점화 (red), 연료 전환 (orange) and Tie-in (blue) draw dashed lines on the startup chart', () => {
  const view = read('efficiency/startup-shutdown.js');
  assert.match(view, /\[\['ignitionHour', '보일러 점화', 'ignition'\], \['fuelSwitchHour', '연료 전환', 'fuel'\], \['tieInHour', 'Tie-in', 'tiein'\]\]/);
  assert.match(view, /class="ssp-mark-line is-\$\{mark\.kind\}"\/>`;/);
  assert.match(view, /<text x="\$\{fx\.toFixed\(1\)\}" y="\$\{ly\}" class="ssp-mark-label is-\$\{mark\.kind\}">/);
  assert.match(view, /\$\{zeroLine\}\$\{milestoneLines\}/, 'drawn on screen and in the print');
  const css = read('efficiency/startup-shutdown.css');
  assert.match(css, /\.ssp-chart \.ssp-mark-line\.is-ignition \{ stroke: #dc2626; \}/);
  assert.match(css, /\.ssp-chart \.ssp-mark-line\.is-fuel \{ stroke: #b45309; \}/);
  assert.match(css, /\.ssp-chart \.ssp-mark-line\.is-tiein \{ stroke: #2563eb; \}/);
});

test('실측 재고 (SAND_ACTUAL_V1): the actual Bed Material stock typed in a row replaces the computed stock, its usage becomes the injected amount, and the total injection is opening + deliveries − measured stock', () => {
  const M = loadModel(), plan = samplePlan();
  const plain = value => JSON.parse(JSON.stringify(value));
  const r = (clock, value, use, extra = {}) => ({ date: '2026-12-20', clock, in: value, use, note: '', done: true, ...extra });
  // 사진(12-20 22:37) 표: 기초 155, 17:30까지 입고 97·계획 사용 245 → 계산 재고 37
  const sand = { openingStock: 155, rows: [r('09:30', null, 25), r('10:30', 40, 15), r('11:30', null, 15), r('12:30', null, 15), r('13:30', 27, 25), r('14:30', null, 30), r('15:30', null, 30), r('16:30', 30, 30), r('17:30', null, 30), r('22:30', 40, 10), r('23:30', null, 10, { done: false })] };
  const plan0 = M.sandBalance(sand);
  assert.equal(plan0.actual, null, 'no measurement, no measured total');
  assert.deepEqual([plan0.rows[8].stock, plan0.totalUse, plan0.closingStock], [37, 235, 57]);
  sand.rows[9].actual = 60;
  const one = M.sandBalance(sand);
  assert.deepEqual(plain([one.rows[9].stock, one.rows[9].used, one.rows[9].use, one.rows[9].measured]), [60, 17, 10, true], 'stock = measured, usage = 37 + 40 − 60, the planned 10 is kept');
  assert.equal(one.rows[10].stock, 50, 'rows below continue from the measured stock');
  assert.deepEqual(plain(one.actual), { index: 9, stock: 60, injected: 232, totalIn: 137, opening: 155, from: -1 }, 'total injection = 155 + 137 − 60');
  sand.rows[8].actual = 35; // 한 줄 더 재도 총 투입은 같고 줄마다 나뉜다
  const two = M.sandBalance(sand);
  assert.deepEqual(plain([two.rows[8].used, two.rows[9].used, two.actual.injected]), [32, 15, 232]);
  assert.equal(M.sandBalance({ ...sand, rows: sand.rows.map((row, i) => i === 9 ? { ...row, actual: 90 } : row) }).rows[9].used, -15, 'stock rising more than deliveries shows as negative usage');
  const noOpening = M.sandBalance({ openingStock: null, rows: [r('09:00', null, 5, { actual: 100 }), r('10:00', 30, 10), r('11:00', null, 10, { actual: 105 })] });
  assert.deepEqual(plain([noOpening.rows[0].used, noOpening.actual.injected, noOpening.actual.from]), [null, 25, 0], 'without an opening stock the total counts from the first measurement');
  assert.equal(M.sandBalance({ openingStock: null, rows: [r('09:00', null, 5, { actual: 100 })] }).actual, null);
  // 연료 전환 전 투입·총 투입(출력 카드)도 실측으로 계산한 사용
  assert.equal(M.sandMarks({ baseTime: '2026-12-20T09:30', fuelSwitchHour: 9, sand }).find(mark => mark.key === 'beforeSwitch').tons, 217);
  // 저장 모양: 실측을 적은 줄만 actual(서버·화면 같음), 0 이상, 예전 줄은 그대로
  const saved = normalizePlan({ ...plan, sand: { openingStock: 155, rows: [{ date: '2026-12-20', clock: '22:30', in: 40, use: 10, note: '', done: true, actual: 60 }, { date: '2026-12-20', clock: '23:30', in: null, use: 10, note: '' }], reuse: [] } }).sand.rows;
  assert.deepEqual(saved, [{ date: '2026-12-20', clock: '22:30', in: 40, use: 10, note: '', done: true, actual: 60 }, { date: '2026-12-20', clock: '23:30', in: null, use: 10, note: '', done: false }]);
  for (const bad of [-1, '60', 100001]) assert.equal(normalizePlan({ ...plan, sand: { openingStock: 155, rows: [{ actual: bad }], reuse: [] } }), null, `actual ${bad} is refused`);
  const shaped = M.withDefaults({ ...M.newPlan('unit2', '2026-12-20'), sand: { openingStock: 155, rows: saved, reuse: [] } });
  assert.equal(JSON.stringify(M.canonical(shaped).sand.rows), JSON.stringify(saved), 'the screen saves the same shape as the server');
  // 실측 줄은 완료 줄처럼 시간 옮기기·미루기에서 그대로(그 시각에 잰 값)
  const moving = { openingStock: 155, rows: [r('22:30', 40, 10, { done: false, actual: 60 }), r('23:30', 30, 10, { done: false })] };
  assert.equal(M.shiftSandRows(moving, 60), 1);
  assert.deepEqual([moving.rows[0].clock, moving.rows[1].clock], ['22:30', '00:30']);
  assert.equal(M.sandDelayRows(moving, 0).length, 0);

  const view = read('efficiency/startup-shutdown.js'), css = read('efficiency/startup-shutdown.css');
  // 재고 칸 = 입력(비우면 계산값), 실측 줄의 사용 칸은 계산한 투입(읽기 전용), 총 투입은 제목 옆 배지·합계 아래 줄
  assert.match(view, /<td class="ssp-stock" data-ssp-stock="\$\{index\}"><input type="text" inputmode="decimal" autocomplete="off" data-ssp-sand-field="actual" data-index="\$\{index\}" data-r="\$\{index\}" data-c="4" value="\$\{row\.measured \? String\(row\.actual\) : ''\}"/);
  assert.match(view, /input\.placeholder = row\.measured \|\| later \? '' : finite\(row\.stock\) \? M\.format\(row\.stock, 2\) : '—';/);
  assert.match(view, /use\.readOnly = row\.measured \|\| later;\n      use\.classList\.toggle\('is-derived', row\.measured\);/);
  assert.match(view, /else if \(wasDerived \|\| wasLater\) \{ use\.value = finite\(row\.use\) \? String\(row\.use\) : ''; use\.title = ''; \}/, 'clearing the measurement brings the planned usage back');
  assert.match(view, /else if \(key === 'actual'\) \{ \/\/ 실측 재고: 0 이상 숫자, 비우면 계산값으로\n        const value = M\.parseNumber\(input\.value\), bad = Number\.isNaN\(value\) \|\| \(value !== null && value < 0\);/);
  assert.match(view, /badge\.textContent = info \? `실측 총 투입 \$\{M\.format\(info\.injected, 1\)\}톤` : '';/);
  assert.match(view, /<tr class="ssp-actual-row" data-ssp-actual-row hidden><th scope="row" colspan="3">실측 기준 총 투입<\/th><td colspan="5" data-ssp-actual-total><\/td><\/tr>/);
  assert.match(view, /paintActualTotal\(balance\);\n      paintNowSand\(\);/, 'the now line updates while typing');
  assert.match(view, /\$\{info\.measuredAt \? `\(\$\{escape\(info\.measuredAt\)\}\)` : current && finite\(current\.actual\) \? '\(실측\)' : ''\}/);
  // 붙여넣기: 재고 칸부터면 실측, 앞 칸부터 여러 열이면 엑셀 계산값이라 무시
  assert.match(view, /\} else if \(column === 4\) \{\n              if \(c0 !== 4\) \{ if \(text\) stockSkipped = true; return; \}/);
  assert.match(view, /const delayable = row => Boolean\(row\) && finite\(row\.in\) && row\.in > 0 && !row\.done && !finite\(row\.actual\) && /);
  // 출력: 사용은 계산에 쓴 값, 실측 표시, 카드·표 아래 식
  assert.match(view, /<td class="n\$\{row\.measured \? ' is-derived' : ''\}">\$\{num\(row\.used\)\}<\/td><td class="n b\$\{row\.measured \? ' is-actual' : ''\}">\$\{row\.measured \? `<small>\$\{[^`]*\? `운영 \$\{escape\(row\.actualAt\.slice\(11, 16\)\)\}` : '실측'\}<\/small>` : ''\}\$\{num\(row\.stock\)\}<\/td>/);
  assert.match(view, /\.\.\.\(balance\.actual \? \[\['실측 총 투입', num\(balance\.actual\.injected\), 'ton'\]\] : \[\]\)/);
  assert.match(view, /<tr class="ssp-report-actual"><th colspan="\$\{showHr \? 4 : 3\}">실측 기준 총 투입<\/th>/);
  assert.match(css, /\.ssp \.ssp-sand tbody td\.ssp-stock input::placeholder \{ color: #0f5132; opacity: 1; font-weight: 650; \}/, 'computed stock still looks like before');
  assert.match(css, /\.ssp \.ssp-sand tbody td\.ssp-stock\.is-actual::before \{ content: '실측';/);
});

test('운영정보 재고 (BED_MATERIAL_AUTO_V1): past empty stock cells are filled from the OIS B/M M/U BIN WEIGHT hourly value — deliveries only once done, at the next full hour', () => {
  const M = loadModel(), plan = samplePlan();
  const plain = value => JSON.parse(JSON.stringify(value));
  const r = (date, clock, value, use, extra = {}) => ({ date, clock, in: value, use, note: '', done: false, ...extra });
  assert.deepEqual(plain(M.BED_MATERIAL_TAGS), { unit1: '103HDB01CW201XQ01', unit2: '203HDB01CW201XQ01' });
  const sand = { openingStock: 155, rows: [
    r('2026-12-14', '00:00', null, null), // 맨 위 기초 재고 줄: 건너뜀(기초 재고 칸이 맡음)
    r('2026-12-20', '12:00', null, 0), // 입고 없는 줄: 그 정시
    r('2026-12-20', '13:00', 25, 10, { done: true }), // 입고 완료: 다음 정시 14:00
    r('2026-12-20', '14:30', 25, 10, { done: true }), // 15:00
    r('2026-12-20', '16:00', 25, 10), // 완료 안 한 입고: 하역 중일 수 있어 건너뜀
    r('2026-12-20', '17:30', null, 12), // 18:00
    r('2026-12-20', '23:30', 25, 12, { done: true }), // 다음날 0시 = OIS 12/20의 24시
    r('2026-12-21', '00:00', null, 12), // 0시 값이 들어온 지 15분이 안 됨(지금 00:10)
    r('2026-12-20', '18:30', null, 12, { actual: 50 }), // 적은 칸은 그대로
    r('', '19:00', null, 12) ] };
  const wall = Date.parse('2026-12-21T00:16:00Z');
  assert.deepEqual(plain(M.bedMaterialTargets(sand, wall).map(t => [t.index, t.at, t.date, t.hour])),
    [[1, '2026-12-20T12:00', '2026-12-20', 12], [2, '2026-12-20T14:00', '2026-12-20', 14], [3, '2026-12-20T15:00', '2026-12-20', 15],
      [5, '2026-12-20T18:00', '2026-12-20', 18], [6, '2026-12-21T00:00', '2026-12-20', 24], [7, '2026-12-21T00:00', '2026-12-20', 24]]);
  assert.equal(M.bedMaterialTargets(sand, Date.parse('2026-12-21T00:10:00Z')).length, 4, 'the 0시 value counts only 15 minutes after the hour');
  // 서버 결과(날짜별) → 계획 호기 값만, TAG가 다르면 쓰지 않음
  const result = { targetDate: '2026-12-20', collectedAt: '2026-12-20T15:20:00.000Z', units: [
    { unitNo: 1, tagNumber: '103HDB01CW201XQ01', samples: [{ hour: 12, levelTon: 1 }] },
    { unitNo: 2, tagNumber: '203HDB01CW201XQ01', samples: [{ hour: 12, levelTon: 150.04 }, { hour: 14, levelTon: 171.26 }, { hour: 15, levelTon: -0.3 }, { hour: 24, levelTon: 99.95 }] }] };
  const values = M.bedMaterialValues([result], 'unit2');
  assert.deepEqual(plain([...values]), [['2026-12-20|12', 150.04], ['2026-12-20|14', 171.26], ['2026-12-20|15', -0.3], ['2026-12-20|24', 99.95]]);
  assert.equal(M.bedMaterialValues([{ ...result, units: [{ ...result.units[1], tagNumber: '104HDC01CW101XQ01' }] }], 'unit2').size, 0);
  const outcome = M.fillBedMaterial(sand, wall, values, ['2026-12-20']);
  assert.deepEqual(plain(outcome), { filled: [{ index: 1, value: 150, at: '2026-12-20T12:00' }, { index: 2, value: 171.3, at: '2026-12-20T14:00' },
    { index: 3, value: 0, at: '2026-12-20T15:00' }, { index: 6, value: 100, at: '2026-12-21T00:00' }, { index: 7, value: 100, at: '2026-12-21T00:00' }],
    missing: [{ index: 5, at: '2026-12-20T18:00' }], pending: [] },
    'one decimal, the empty-bin zero wobble becomes 0, an hour OIS lacks is reported');
  assert.deepEqual(plain(sand.rows.map(row => [row.actual ?? null, row.actualAt ?? null])), [[null, null], [150, '2026-12-20T12:00'], [171.3, '2026-12-20T14:00'], [0, '2026-12-20T15:00'],
    [null, null], [null, null], [100, '2026-12-21T00:00'], [100, '2026-12-21T00:00'], [50, null], [null, null]]);
  assert.equal(M.fillBedMaterial({ rows: [r('2026-12-20', '12:00', null, null)] }, wall, values, []).pending.length, 1, 'a date not fetched yet is left for later');
  // 계산은 SAND_ACTUAL_V1 그대로: 13:00 입고 줄 사용 = 150 + 25 − 171.3
  assert.equal(M.sandBalance(sand).rows[2].used, 3.7);
  // 저장 모양: actualAt은 실측이 있을 때만, 화면·서버 같음
  const rows = [{ date: '2026-12-20', clock: '13:00', in: 25, use: 10, note: '', done: true, actual: 171.3, actualAt: '2026-12-20T14:00' },
    { date: '2026-12-20', clock: '18:30', in: null, use: 12, note: '', done: false, actual: 50 }];
  const saved = normalizePlan({ ...plan, sand: { openingStock: 155, rows, reuse: [] } }).sand.rows;
  assert.deepEqual(saved, rows);
  for (const bad of [{ actualAt: '2026-12-20T14:00' }, { actual: 5, actualAt: '2026-12-20 14:00' }, { actual: 5, actualAt: '2026-02-30T14:00' }]) {
    assert.equal(normalizePlan({ ...plan, sand: { openingStock: 155, rows: [bad], reuse: [] } }), null, JSON.stringify(bad));
  }
  const shaped = M.withDefaults({ ...M.newPlan('unit2', '2026-12-20'), sand: { openingStock: 155, rows: saved, reuse: [] } });
  assert.equal(JSON.stringify(M.canonical(shaped).sand.rows), JSON.stringify(saved));

  const view = read('efficiency/startup-shutdown.js'), css = read('efficiency/startup-shutdown.css'), api = read('functions/api/ois-data-requests.js');
  // [운영정보 재고]: PC만, 날짜마다 bed_material_level 요청 → 4초마다 확인(최대 5분) → 빈 칸만 채움, 되돌리기 한 번, 저장은 [저장]
  assert.match(view, /<button type="button" class="ssp-ois-fill" data-ssp-sand-ois>운영정보 재고<\/button>/);
  assert.match(view, /<p class="ssp-ois-status" data-ssp-ois-status role="status" aria-live="polite" hidden><\/p>/);
  assert.match(view, /body: JSON\.stringify\(\{ requestType: 'bed_material_level', targetDate: date, forceRefresh \}\)/);
  assert.match(view, /const BM_POLL_MS = 4000, BM_WAIT_MS = 5 \* 60000;/);
  assert.match(view, /editGroup = 'ois:' \+ \(\+\+editSeq\); history\.cut\(\);/);
  assert.match(view, /const outcome = M\.fillBedMaterial\(state\.plan\.sand, M\.nowWall\(\), values, done\.map\(job => job\.date\)\);/);
  assert.match(view, /if \(gen !== planGen\) \{ oisStatus\('다른 계획을 열어서 운영정보 재고를 채우지 않았습니다\.', 'error'\); return; \}/);
  assert.match(view, /button\.disabled = busy \|\| !signedIn\(\) \|\| isPhone\(\);/);
  // 직접 적거나 붙여 넣으면 운영정보 시각을 지운다, 표에는 '운영 14:00'
  assert.match(view, /if \(!bad\) \{ delete row\.actualAt; if \(value === null\) delete row\.actual; else row\.actual = value; \}/);
  assert.match(view, /else \{ delete row\.actualAt; if \(number === null\) delete row\.actual; else row\.actual = number; \}/);
  assert.match(view, /if \(ois\) cell\.dataset\.tag = `운영 \$\{row\.actualAt\.slice\(11, 16\)\}`; else delete cell\.dataset\.tag;/);
  assert.match(css, /\.ssp \.ssp-sand tbody td\.ssp-stock\.is-actual\.is-ois::before \{ content: attr\(data-tag\); \}/);
  assert.match(css, /#efficiencyStartupShutdownView \.ssp \.ssp-ois-fill \{ display: none !important; \}/, 'phones only view');
  // 서버: 새 요청 유형, OIS 차선, 미래 날짜 거절
  assert.match(api, /"bed_ash_level",\n  \/\/ BED_MATERIAL_AUTO_V1[^\n]*\n  "bed_material_level",/);
  assert.match(api, /"bed_ash_level",\n  "bed_material_level",\n  "auxiliary_materials",/);
  assert.match(api, /tagNumber: "103HDB01CW201XQ01"[\s\S]{0,200}tagNumber: "203HDB01CW201XQ01"/);
});

test('실측 뒤 줄 비우기 (SAND_FUTURE_BLANK_V1): once a stock is measured, rows below the last measurement show no planned use or projected stock; totals follow the measurement', () => {
  const M = loadModel();
  const plain = value => JSON.parse(JSON.stringify(value));
  const r = (date, clock, value, use, extra = {}) => ({ date, clock, in: value, use, note: '', done: false, ...extra });
  const sand = { openingStock: 155, rows: [
    r('2026-12-20', '12:00', null, 0, { actual: 152, actualAt: '2026-12-20T12:00' }),
    r('2026-12-20', '13:00', 25, 10, { done: true, actual: 131.6, actualAt: '2026-12-20T14:00' }),
    r('2026-12-20', '14:30', 25, 30),
    r('2026-12-20', '16:00', 30, 10),
    r('2026-12-20', '17:30', null, 20) ] };
  // 계획 단계(실측 없음): 예전 그대로 계획 사용 합·마지막 예상 재고
  const planOnly = { ...sand, rows: sand.rows.map(({ actual, actualAt, ...row }) => row) };
  assert.deepEqual(plain(M.sandShown(M.sandBalance(planOnly))), { cut: null, use: 70, stock: 165, row: null });
  // 실측 2줄: 셋째 줄부터 비움, 사용 합 = 실측까지 투입(155 + 25 − 131.6), 재고 = 마지막 실측
  const balance = M.sandBalance(sand), shown = M.sandShown(balance);
  assert.equal(balance.lastMeasured, 1);
  assert.deepEqual(plain([shown.cut, shown.use, shown.stock, shown.row.actualAt]), [1, 48.4, 131.6, '2026-12-20T14:00']);
  assert.equal(balance.totalUse, 108.4, 'the model still keeps the planned use below (for copies and charts)');
  assert.deepEqual(plain(sand.rows.slice(2).map(row => row.use)), [30, 10, 20], 'planned use stays in the data');
  // 화면: 실측 뒤 줄은 사용 칸 비운 읽기 전용, 재고 칸은 계산값 없이(실측은 적을 수 있음), 합계는 '현재'
  const view = read('efficiency/startup-shutdown.js'), css = read('efficiency/startup-shutdown.css');
  assert.match(view, /paintStockCell\(row, index, index \? balance\.rows\[index - 1\]\.stock : state\.plan\.sand\.openingStock, shown\.cut !== null && index > shown\.cut\)\);/);
  assert.match(view, /input\.placeholder = row\.measured \|\| later \? '' : finite\(row\.stock\) \? M\.format\(row\.stock, 2\) : '—';/);
  assert.match(view, /use\.readOnly = row\.measured \|\| later;/);
  assert.match(view, /\} else if \(later\) \{\n\s+use\.value = '';/);
  assert.match(view, /\} else if \(wasDerived \|\| wasLater\) \{ use\.value = finite\(row\.use\) \? String\(row\.use\) : ''; use\.title = ''; \}/, 'the planned use comes back when the measurement is removed');
  assert.match(view, /set\('use', balance\.rows\.length \? shown\.use : null\);\n\s+set\('stock', shown\.stock, shown\.cut !== null \? '현재 ' : '최종 '\);/);
  // 인쇄도 같은 규칙
  assert.match(view, /if \(cut !== null && index > cut\) row = \{ \.\.\.row, used: null, stock: null \};/);
  assert.match(view, /\[cut !== null \? '현재 재고' : '최종 재고', num\(shown\.stock\), 'ton'\]/);
  assert.match(css, /\.ssp \.ssp-sand tbody input\.is-later \{ background: transparent; cursor: default; \}/);
});

test('입고 미루기 (SAND_DELAY_V2): a late delivery pushes its row and every later row (deliveries and usage) by the same time, so the balance never tangles', () => {
  const M = loadModel();
  const r = (date, clock, value, use, note = '') => ({ date, clock, in: value, use, note, done: false });
  const base = () => ({ openingStock: 155, rows: [r('2026-12-14', '00:00', null, null), r('2026-12-20', '16:30', 30, 30, '신사'), r('2026-12-20', '17:30', null, 30), r('2026-12-20', '18:30', 30, 30, '신사'), r('2026-12-20', '19:30', null, 10), r('2026-12-20', '20:30', 30, 10, '신사'), r('2026-12-20', '21:30', null, 10), r('2026-12-20', '22:30', 30, 10, '재이용'), r('2026-12-21', '00:30', 30, null, '재이용')] });
  const view = sand => M.sandBalance(sand).rows.map(row => `${row.date.slice(5)} ${row.clock}|${row.in ?? ''}|${row.use ?? ''}|${row.stock}|${row.note}`);
  // 3번째 신사(18:30) 2시간 지연: 18:30부터 뒤 6줄이 입고·사용 모두 +2시간, 앞 줄은 그대로, 재고는 마이너스 없이 그대로 이어짐
  const one = base();
  assert.equal(M.sandDelayRows(one, 3).length, 6);
  assert.deepEqual(JSON.parse(JSON.stringify(M.delaySandFrom(one, 3, 120))), { moved: 6, error: '' }); // vm 안 객체라 JSON으로 비교
  assert.deepEqual(view(one), ['12-14 00:00|||155|', '12-20 16:30|30|30|155|신사', '12-20 17:30||30|125|', '12-20 20:30|30|30|125|신사 · 18:30→20:30 지연', '12-20 21:30||10|115|', '12-20 22:30|30|10|135|신사', '12-20 23:30||10|125|', '12-21 00:30|30|10|145|재이용', '12-21 02:30|30||175|재이용']);
  assert.ok(M.sandBalance(one).rows.every(row => row.stock >= 0), 'no shortage appears just because a truck is late');
  // 또 미루면 처음 계획 시각은 그대로, 바로 앞 줄보다 앞으로는 못 당김, 제자리로 오면 표시를 지움
  assert.equal(M.delaySandFrom(one, 3, 30).error, '');
  assert.equal(one.rows[3].note, '신사 · 18:30→21:00 지연');
  assert.match(M.delaySandFrom(one, 3, -240).error, /바로 앞 줄\(17:30\)보다 앞으로는/);
  assert.equal(M.delaySandFrom(one, 3, -150).error, '');
  assert.deepEqual(view(one), view(base()), 'back to the original plan');
  // 완료 체크한 줄·날짜 없는 줄은 그대로, 완료한 줄에서는 못 미룸
  const done = base(); done.rows[5].done = true; done.rows.push(r('', '', null, null, '메모'));
  M.delaySandFrom(done, 3, 60);
  assert.equal(done.rows[5].clock, '20:30'); assert.equal(done.rows[6].clock, '22:30'); assert.equal(done.rows[9].clock, '');
  assert.match(M.delaySandFrom(done, 5, 60).error, /완료 안 한/);
  // 자정 넘김·긴 비고
  const night = base(); M.delaySandFrom(night, 5, 240);
  assert.equal(night.rows[5].note, '신사 · 12/20 20:30→12/21 00:30 지연');
  const long = base(); long.rows[3].note = '신사 (절반 넣고 Leak 되어 1호기 이동) 아주 긴 메모를 끝까지 적어 본 경우';
  M.delaySandFrom(long, 3, 90);
  assert.ok(long.rows[3].note.length <= 60 && long.rows[3].note.endsWith('18:30→20:00 지연'), 'note stays within the 60 characters the server keeps');
  assert.equal(M.sandKind('재사용 · 00:30→03:00 지연'), '재이용');
  assert.equal(typeof M.delaySandDelivery, 'undefined', 'the V1 "this delivery only" move is gone');
});

test('입고 미루기 (SAND_DELAY_V2): [미루기] on open delivery rows, a one-line editor that pushes the rest of the plan, saved at once like the done check, PC only', () => {
  const view = read('efficiency/startup-shutdown.js'), css = read('efficiency/startup-shutdown.css');
  assert.match(view, /data-ssp-sand-delay="\$\{index\}"[^>]*\$\{delayable\(row\) \? '' : ' hidden'\}>미루기<\/button><button type="button" data-ssp-sand-remove=/);
  assert.match(view, /const delayable = row => Boolean\(row\) && finite\(row\.in\) && row\.in > 0 && !row\.done/);
  assert.match(view, /if \(delay\) delay\.hidden = !delayable\(row\);/, 'the button follows typing and the done check');
  assert.match(view, /row\.done = input\.checked; input\.closest\('tr'\)\.classList\.toggle\('is-done', row\.done\); paintSandRows\(\);/);
  assert.match(view, /<b>\$\{escape\(delayLabel\(row\)\)\}<\/b><span>부터 \$\{count\}줄 모두<\/span>/);
  assert.match(view, /이 줄부터 아래 줄이 입고·사용 모두 같은 시간만큼 밀립니다/);
  assert.match(view, /data-ssp-delay-hours value="1"/);
  assert.doesNotMatch(view, /data-ssp-delay-follow|delaySandDelivery|sandDelayTargets/, 'no more "this delivery only" option');
  assert.match(view, /editGroup = 'delay:' \+ \(\+\+editSeq\); history\.cut\(\);/, 'one undo step');
  assert.match(view, /const result = M\.delaySandFrom\(state\.plan\.sand, index, minutes\);/);
  assert.match(view, /const note = \{ index, text: `\$\{text\} 저장했습니다`, fail: '입고 미루기를 저장하지 못했습니다' \};/);
  assert.match(view, /if \(event\.key === 'Enter'\) \{ event\.preventDefault\(\); event\.stopPropagation\(\); applyDelay\(\); \}/);
  assert.match(view, /tr\.classList\.toggle\('is-delayed', delayed\);/);
  assert.match(view, /\$\{info\.delivery\.count > 1 \? `\(\$\{info\.delivery\.count\}건\)` : ''\}/, 'next delivery still adds up same-time deliveries');
  assert.match(css, /\.ssp-sand thead th:nth-child\(8\) \{ width: 92px; \}/);
  assert.match(css, /\.ssp :is\(\.ssp-delay-btn, \.ssp-delay-row\) \{ display: none !important; \}/, 'phones only look');
  assert.doesNotMatch(css, /\.ssp-delay-follow/);
});

test('지금 (NOW_LANE_V1): the now pill has its own top lane, so it never covers 보일러 점화·연료 전환·Tie-in, and the line runs under the labels', () => {
  const view = read('efficiency/startup-shutdown.js'), css = read('efficiency/startup-shutdown.css');
  assert.match(view, /const NOW_LANE = 18;/);
  assert.match(view, /const now = forPrint \? null : M\.nowColumn\(plan, M\.nowWall\(\), list\);\n      const lane = now \? NOW_LANE : 0;\n      const W = width, X0 = 64, X1 = W - 88;/, 'the lane is added only while now is on the chart (never on the printout)');
  assert.match(view, /const Y0 = 26 \+ lane \+ actualLane;/, 'the actual-moment lane (CURVE_TIDY_V1) sits under the now lane');
  assert.match(view, /const Y1 = \(maxHeight \? [^\n]*: plotBottom\) \+ lane \+ actualLane;/, 'the plot keeps its height; the whole chart moves down by the lanes');
  assert.match(view, /const nowX = now \? x\(now\.index\) : 0, nowTop = 4;/, 'the pill always sits in the top lane');
  assert.doesNotMatch(view, /const inside = markXs/, 'no more dropping into the plot near a milestone');
  assert.match(view, /y="\$\{Y0 - 12\}" class="ssp-axis-title-left">Temp\(℃\)<\/text>/, 'axis titles stay right above the plot');
  assert.match(view, /\$\{bars\}\$\{nowLine\}\$\{zoneLabel\}\$\{markLabels\.join\(''\)\}\$\{actualView\.pills\}\$\{xLabels\}/, 'line over the bars, under the zone, milestone and actual-moment labels');
  assert.match(view, /const back = ly === Y0 - 8 \? \(w => `<rect x="\$\{\(fx - w \/ 2\)\.toFixed\(1\)\}" y="\$\{Y0 - 19\}" width="\$\{w\.toFixed\(1\)\}" height="15" fill="#fff"\/>`\)\(textWidth\(mark\.label\) \+ 4\) : '';/, 'a white box behind top-row milestone labels cuts the purple line there');
  assert.match(view, /data-y0="\$\{Y0\}" data-y1="\$\{Y1\}"/);
  assert.match(view, /Y0: Number\(svg\?\.dataset\.y0\) \|\| 26, Y1: Number\(svg\?\.dataset\.y1\) \|\| plotBottom\(\)/, 'dragging a point uses the plot as drawn');
  assert.match(css, /\.ssp-chart \.ssp-zone-label \{[^}]*paint-order: stroke; stroke: #fceaef; stroke-width: 3px; \}/);
});

test('보일러 점화·연료 전환·Tie-in hours fill the 주요 작업 메모 without typing them twice', () => {
  const M = loadModel();
  const plan = M.withDefaults({ ...samplePlan(), unit: 'unit2', events: { '-12': '보일러 수세 3~4회', '0': '#2 보일러 점화', '9': '보일러 연료 전환', '16': 'Tie-in', '8': 'MS Pr. 30bar NRV' } });
  assert.deepEqual([plan.ignitionHour, plan.tieInHour], [null, null], 'plans saved before have none');
  const texts = target => JSON.parse(JSON.stringify(M.eventEntries(target).map(entry => [entry.hour, entry.text])));
  plan.ignitionHour = 0; plan.fuelSwitchHour = 9; plan.tieInHour = 16;
  assert.deepEqual(texts(plan), [[-12, '보일러 수세 3~4회'], [0, '#2 보일러 점화'], [8, 'MS Pr. 30bar NRV'], [9, '보일러 연료 전환'], [16, 'Tie-in']], 'memos already typed are not doubled');
  plan.events = { '8': 'MS Pr. 30bar NRV' };
  assert.deepEqual(texts(plan), [[0, '#2 보일러 점화'], [8, 'MS Pr. 30bar NRV'], [9, '보일러 연료 전환'], [16, 'Tie-in']], 'filled in automatically');
  plan.fuelSwitchHour = 8;
  assert.deepEqual(texts(plan)[1], [8, '보일러 연료 전환 · MS Pr. 30bar NRV'], 'shares the box with a memo at the same hour');
  assert.equal(M.eventEntries({ ...plan, unit: 'unit1' })[0].text, '#1 보일러 점화');
  const canon = M.canonical(plan);
  assert.deepEqual([canon.ignitionHour, canon.fuelSwitchHour, canon.tieInHour], [0, 8, 16]);
  assert.equal(M.same(plan, { ...plan, tieInHour: null }), false, 'a change to save');
});

test('the API keeps the 보일러 점화 and Tie-in hours', () => {
  const saved = normalizePlan({ ...samplePlan(), ignitionHour: 0, fuelSwitchHour: 9, tieInHour: 16 });
  assert.deepEqual([saved.ignitionHour, saved.fuelSwitchHour, saved.tieInHour], [0, 9, 16]);
  const older = normalizePlan(samplePlan());
  assert.deepEqual([older.ignitionHour, older.tieInHour], [null, null]);
  assert.equal(normalizePlan({ ...samplePlan(), tieInHour: 16.5 }), null);
  assert.equal(normalizePlan({ ...samplePlan(), ignitionHour: 500 }), null);
});

test('the startup screen has 보일러 점화 / 연료 전환 / Tie-in boxes and shows them as 주요 작업', () => {
  const view = read('efficiency/startup-shutdown.js');
  for (const key of ['ignitionHour', 'fuelSwitchHour', 'tieInHour']) assert.match(view, new RegExp(`data-ssp-meta="${key}"`));
  assert.match(view, /<div class="ssp-milestones"/);
  assert.match(view, /placeholder="\$\{escape\(auto\)\}" class="has-auto"/, 'the memo cell shows the automatic text until something is typed');
  assert.match(view, /const events = M\.eventEntries\(plan\)/, 'chart and print boxes come from memos + milestones');
  assert.match(view, /px = xHour\(hour\)/, 'a milestone between columns is drawn between them');
  const css = read('efficiency/startup-shutdown.css');
  const phone = css.slice(css.indexOf('STARTUP_MOBILE_V3'));
  // 휴대폰: 0시 기준 시각 · 표시 시간 · 보일러 점화 · 연료 전환 · Tie-in 한 줄(좁은 화면이면 주요 시점 세 칸만 다음 줄)
  assert.match(phone, /\.ssp-curve-settings \{ display: flex; flex-wrap: wrap; align-items: flex-end; gap: 3px 5px;/);
  assert.match(phone, /\.ssp \.ssp-curve-settings > label:first-child \{ flex: 1 1 112px; min-width: 112px; \}/, 'the date box keeps room for 2026. 12. 20. 13:00');
  assert.match(phone, /\.ssp-milestones \{ display: flex; flex: none; align-items: flex-end; gap: 0 5px; \}/);
  assert.match(phone, /\.ssp-range input \{ width: 32px !important;/);
  assert.match(phone, /\.ssp-row-events input\.has-auto::placeholder \{ color: #b45309 !important; \}/, 'visible on phones too');
});

test('printouts are report-style: curve on one A4 landscape page, sand plan on A4 portrait', () => {
  const view = read('efficiency/startup-shutdown.js');
  const css = read('efficiency/startup-shutdown.css');
  // 기동 커브 보고서: 제목 아래 굵은 선, 점화·연료 전환·Tie-in 시각 표, 범례 한 줄, 맨 아래 작성/출력 정보
  assert.match(view, /class="ssp-report-head"[\s\S]*?\$\{markTable\}/);
  assert.match(view, /const REPORT_MARKS = \[\['ignitionHour', '보일러 점화', 'ignition'\], \['fuelSwitchHour', '연료 전환', 'fuel'\], \['tieInHour', 'Tie-in', 'tiein'\]\];/);
  assert.match(view, /class="ssp-report-legend"/);
  assert.match(view, /function reportFoot\(current\)[\s\S]*?GS Shift Log · 출력/);
  assert.match(view, /if \(forPrint\) return svg;/, 'the printout draws its own title and legend above the chart');
  // 출력에서는 같은 값이 이어지면 숫자를 한 번만(#1 Load 100 100 100 … 반복 없음)
  // (12-18부터 값 글자는 모아서 겹치지 않게 놓는다 — VALUE_LABELS_V1. 출력은 반복 값을 빼는 규칙 그대로)
  assert.match(view, /const repeat = previous !== null && value === previous; previous = value;/);
  assert.match(view, /if \(showLabels && value !== 0 && \(!once \|\| !repeat\)\) valueLabels\.push\(\{ x: left \+ width \/ 2, ay: top,/);
  assert.match(view, /const once = forPrint \|\| actualView\.planned\.size > 0 \|\| Boolean\(outputActual\);/, 'printed, or compared with actual values (CURVE_TIDY_V1)');
  assert.match(view, /const repeat = !over && pointIndex > 0 && value === points\[pointIndex - 1\]\[2\];/, 'an over-rate point is always labelled');
  // A4 가로 한 장: 넘치면 조금 줄인다(최소 80%)
  assert.match(view, /const ONE_PAGE_H = 730;/);
  assert.match(view, /report\.style\.zoom = String\(Math\.max\(0\.8, /);
  assert.match(view, /frame\.onload = \(\) => \{\s*const win = frame\.contentWindow;\s*try \{ fitOnePage\(frame\.contentDocument\); \}/, 'printing fits the same way as the preview');
  // 유동사 입고 계획: 요약 카드, 재고 Balance 표, 물량 계산, 메모 — A4 세로, 길면 표 머리글이 다음 장에도
  assert.match(view, /data-ssp-sand-preview[^>]*>출력 미리보기<\/button><button type="button" class="ssp-primary" data-ssp-sand-print/);
  assert.match(view, /button\.hasAttribute\('data-ssp-sand-print'\)[\s\S]*?printDoc\(sandPrintHtml\(\)\)[\s\S]*?button\.hasAttribute\('data-ssp-sand-preview'\)[\s\S]*?openPreview\('sand'\)/);
  assert.match(view, /return reportDoc\(`#\$\{unitNo\(plan\.unit\)\}호기 유동사 입고 계획`, 'portrait', body\);/);
  for (const label of ['기초 재고', '입고 합계', '사용(투입) 합계', '최종 재고', '입고 완료']) assert.ok(view.includes(`'${label}'`), label);
  assert.match(view, /class="ssp-report-table ssp-report-balance"/);
  assert.match(view, /class="ssp-report-memos"/);
  assert.match(css, /\.ssp-report-table thead \{ display: table-header-group; \}/);
  assert.match(css, /\.ssp\.ssp-report \{ width: 1060px;[^}]*'Malgun Gothic'/, 'Windows PCs print with Malgun Gothic when Pretendard is not installed');
  assert.match(css, /\.ssp\.ssp-report\.ssp-report-portrait \{ width: 718px; \}/);
  assert.match(css, /#efficiencyStartupShutdownView \.ssp \.ssp-sand-print \{ display: none !important; \}/, 'printing is on the PC');
  for (const page of ['index.html', 'mobile-app/index.html']) {
    assert.match(read(page), /\/efficiency\/startup-shutdown\.css\?v=20261229-v69/);
    assert.match(read(page), /\/efficiency\/startup-shutdown\.js\?v=20261229-v69/);
    assert.match(read(page), /\/efficiency\/startup-plan-model\.js\?v=20261225-v49/);
  }
});

test('phones pick a plan from a compact list; plan labels have no author name', () => {
  const view = read('efficiency/startup-shutdown.js');
  const shutdown = read('efficiency/shutdown-plan.js');
  const css = read('efficiency/startup-shutdown.css');
  const phone = css.slice(css.indexOf('STARTUP_MOBILE_V3'));
  // 목록 한 줄 = 제목 · 호기 · 작성일 (이름 없음)
  for (const source of [view, shutdown]) {
    assert.doesNotMatch(source, /\(\$\{escape\(item\.updatedByName\)\}\)<\/option>/, 'no (작성자) in the plan list');
    assert.match(source, /picker\.sync\(\);\s*\}/, 'the compact list follows the select');
  }
  assert.match(view, /function planOption\(item\) \{[\s\S]*?data-title="\$\{escape\(title\)\}" data-meta="\$\{escape\(meta\)\}"/);
  assert.match(view, /const picker = planPicker\(\$\('list'\)\);/);
  assert.match(shutdown, /const picker = shared\.planPicker \? shared\.planPicker\(\$\('list'\)\)/);
  assert.match(view, /shared = Object\.freeze\(\{[^}]*planPicker, planOption,/);
  // 고르면 원래 select의 change를 그대로 일으킨다(저장 안 한 내용 확인 등 같은 동작)
  assert.match(view, /select\.value = item\.dataset\.value;\s*select\.dispatchEvent\(new Event\('change', \{ bubbles: true \}\)\);/);
  assert.match(view, /filter\(option => option\.value\); \/\/ '새 계획'은 휴대폰에서 쓸 일이 없어 뺀다/);
  // PC는 원래 select, 휴대폰은 작은 글씨 목록
  assert.match(css, /^\.ssp-pick \{ display: none; \}/m);
  assert.match(phone, /\.ssp \.ssp-planbar \.ssp-plan-select \{ display: none !important; \}/);
  assert.match(phone, /\.ssp \.ssp-pick-button \{[^}]*font-size: 12px !important;/);
  assert.match(phone, /\.ssp \.ssp-pick-item b \{[^}]*font-size: 12px;/);
  assert.match(phone, /\.ssp \.ssp-pick-list\[hidden\] \{ display: none !important; \}/);
  assert.match(phone, /\.ssp-chart figcaption \{[^}]*font-size: 12px; \}/, 'chart title a little smaller on phones');
  for (const page of ['index.html', 'mobile-app/index.html']) assert.match(read(page), /\/efficiency\/shutdown-plan\.js\?v=20261224-v20/);
});

test('PDF 저장 saves an A4 PDF file directly (no print dialog) for the curve, sand plan, shutdown curve and Bed Ash', () => {
  const view = read('efficiency/startup-shutdown.js');
  const shutdown = read('efficiency/shutdown-plan.js');
  const css = read('efficiency/startup-shutdown.css');
  // 같은 사이트에 둔 도구(MIT): 처음 누를 때만 불러온다
  const jspdf = read('efficiency/vendor/jspdf.umd.min.js'), h2c = read('efficiency/vendor/html2canvas.min.js');
  assert.match(jspdf.slice(0, 300), /jsPDF - PDF Document creation from JavaScript\s*\*\s*Version 4\.2\.1/);
  assert.match(h2c.slice(0, 200), /html2canvas 1\.4\.1[\s\S]*Released under MIT License/);
  assert.doesNotMatch(jspdf.slice(-300) + h2c.slice(-300), /sourceMappingURL/, 'no missing .map requests');
  assert.match(view, /const PDF_TOOLS = \{ canvas: '\/efficiency\/vendor\/html2canvas\.min\.js', pdf: '\/efficiency\/vendor\/jspdf\.umd\.min\.js' \};/);
  assert.match(view, /const PDF_PAGE = \{ landscape: \{ w: 297, h: 210, margin: 8 \}, portrait: \{ w: 210, h: 297, margin: 10 \} \};/, 'same paper and margins as printing');
  // 인쇄와 같은 보고서 → 그래프(SVG) 색·글씨를 적어 넣고 그림으로 → 쪽 나누기(표 머리글 반복) → jsPDF로 바로 내려받기
  assert.match(view, /async function savePdf\(html, \{ portrait = false, filename = '출력\.pdf', button = null, onError = null \} = \{\}\)/);
  assert.match(view, /await flattenSvgs\(report, PDF_SCALE\);[\s\S]*?await loadTool\(PDF_TOOLS\.canvas, doc\);[\s\S]*?win\.html2canvas\(report, \{ scale: PDF_SCALE/);
  assert.match(view, /const SVG_PROPS = \['fill', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-dasharray'/);
  assert.match(view, /const fit = portrait \? 1 : Math\.min\(1, Math\.max\(0\.8, boxH \/ rect\.height\)\);/, 'curves stay on one landscape page like printing');
  assert.match(view, /const table = tables\.find\(item => end > item\.headBottom \+ 0\.5 && end < item\.bottom - 0\.5\);\s*head = table \? \[table\.headTop, table\.headBottom\] : null;/, 'table header repeats on the next page');
  assert.match(view, /new root\.jspdf\.jsPDF\(\{ orientation, unit: 'mm', format: 'a4', compress: true \}\)/);
  assert.match(view, /pdf\.text\(`\$\{index \+ 1\} \/ \$\{pages\.length\}`/, 'page numbers when more than one page');
  assert.match(view, /pdf\.save\(filename\);/);
  assert.match(view, /button\.textContent = 'PDF 만드는 중…';/);
  // 파일 이름 = 계획 제목(Windows에서 못 쓰는 글자만 뺌)
  const pdfName = new Function(`${view.match(/function pdfName\(name\) \{[\s\S]*?\n  \}/)[0]}; return pdfName;`)();
  assert.equal(pdfName('[2026년 12월] #2호기 BLR FBHE SH 2-2 Start-Up Curve'), '[2026년 12월] #2호기 BLR FBHE SH 2-2 Start-Up Curve.pdf');
  assert.equal(pdfName('A/B: "C" <D>|'), 'A B C D.pdf');
  assert.equal(pdfName('   '), '출력.pdf');
  // 버튼: [출력 미리보기] [인쇄] [PDF 저장] — 기동 커브, 유동사 입고 계획, 정지 커브, Bed Ash 배출, 미리보기 창
  assert.match(view, /data-ssp-print title="A4 가로 한 장으로 인쇄합니다">인쇄<\/button>\s*<button type="button" data-ssp-pdf[^>]*>PDF 저장<\/button>/);
  assert.match(view, /data-ssp-sand-print[^>]*>인쇄<\/button><button type="button" data-ssp-sand-pdf[^>]*>PDF 저장<\/button>/);
  assert.match(view, /<button type="button" class="ssp-primary" data-preview-print>인쇄<\/button><button type="button" data-preview-pdf>PDF 저장<\/button>/);
  assert.match(view, /button\.hasAttribute\('data-ssp-pdf'\)\) \{\s*void savePdf\(printHtml\(\), \{ filename: curvePdfName\(\)/);
  assert.match(view, /button\.hasAttribute\('data-ssp-sand-pdf'\)\) \{\s*void savePdf\(sandPrintHtml\(\), \{ portrait: true, filename: sandPdfName\(\)/);
  assert.doesNotMatch(view + shutdown, />인쇄 \/ PDF</, 'printing and PDF are separate buttons now');
  assert.match(shutdown, /data-ssd-preview[^>]*>출력 미리보기<\/button>\s*<button type="button" class="ssp-primary" data-ssd-print[^>]*>인쇄<\/button>\s*<button type="button" data-ssd-pdf[^>]*>PDF 저장<\/button>/);
  assert.match(shutdown, /<section data-ssd-subpane="bedash" hidden>\s*<div class="ssp-sand-print"><button type="button" data-ssd-ash-preview[^>]*>출력 미리보기<\/button><button type="button" class="ssp-primary" data-ssd-ash-print[^>]*>인쇄<\/button><button type="button" data-ssd-ash-pdf[^>]*>PDF 저장<\/button><\/div>/);
  for (const [attr, call] of [['data-ssd-print', 'printDoc\\(curvePrintHtml\\(\\)\\)'], ['data-ssd-preview', "openPreview\\('curve'\\)"], ['data-ssd-pdf', 'void savePdf\\(curvePrintHtml\\(\\), \\{ filename: curvePdfName\\(\\)'],
    ['data-ssd-ash-print', 'printDoc\\(ashPrintHtml\\(\\)\\)'], ['data-ssd-ash-preview', "openPreview\\('bedash'\\)"], ['data-ssd-ash-pdf', 'void savePdf\\(ashPrintHtml\\(\\), \\{ portrait: true, filename: ashPdfName\\(\\)']]) {
    assert.match(shutdown, new RegExp(`button\\.hasAttribute\\('${attr}'\\)\\) ${call}`), attr);
  }
  // 정지 보고서: 커브 A4 가로 한 장, Bed Ash A4 세로(요약·배출 기록·최종 잔량·메모)
  assert.match(view, /shared = Object\.freeze\(\{[^}]*reportDoc, reportFoot, reportBottom, printDoc, previewDoc, savePdf, pdfName, kstText, shortDate,/);
  assert.match(shutdown, /function curvePrintHtml\(\)[\s\S]*?chartMarkup\(1060, bottom \? 296 : 370, true\)[\s\S]*?class="ssp-report-kicker is-shutdown">정지 커브<[\s\S]*?return reportDoc\(title, 'landscape', body\);/);
  assert.match(shutdown, /function ashPrintHtml\(\)[\s\S]*?Bed Ash 배출 기록<\/h1>[\s\S]*?class="ssp-report-cards"[\s\S]*?class="ssp-report-table ssp-report-ash"[\s\S]*?최종 잔량 <small>[\s\S]*?class="ssp-report-table ssp-report-final"[\s\S]*?return reportDoc\(`#\$\{unitNo\(plan\.unit\)\}호기 Bed Ash 배출 기록`, 'portrait', body\);/);
  assert.match(shutdown, /function chartMarkup\(width, bottom, forPrint = false\)[\s\S]*?const repeat = pointIndex > 0 && value === points\[pointIndex - 1\]\[2\];[\s\S]*?\(!forPrint \|\| !repeat\)[\s\S]*?if \(forPrint\) return svg;/, 'printed shutdown chart writes a repeated value once');
  assert.match(css, /\.ssp-report-kicker\.is-shutdown \{ color: #b91c1c; \}/);
  assert.match(css, /#efficiencyStartupShutdownView \.ssp :is\(\[data-ssp-pdf\], \[data-ssd-preview\], \[data-ssd-print\], \[data-ssd-pdf\]\) \{ display: none !important; \}/, 'printing and PDF are on the PC');
});

test('참고 사항 yellow boxes sit under the work box at their hour (like the printed curve); 개요 stays at the bottom', () => {
  const M = loadModel();
  const plain = value => JSON.parse(JSON.stringify(value));
  // 예전 계획: 한 칸 글(빈 줄로 나눔) → hour 없는 노란 상자들(출력물 아래에 그대로)
  const legacy = M.withDefaults({ ...M.newPlan('unit2', '2026-12-12'), notes: '1. NRV 확인\n2. Limestone 확인\n\n※ 250톤 이상\n\n1. CC 0.2 이하', noteBoxes: undefined });
  assert.deepEqual(plain(legacy.noteBoxes), [{ hour: null, text: '1. NRV 확인\n2. Limestone 확인' }, { hour: null, text: '※ 250톤 이상' }, { hour: null, text: '1. CC 0.2 이하' }]);
  assert.equal(legacy.notes, '');
  assert.equal(M.same(legacy, M.withDefaults(legacy)), true, 'converting again changes nothing');
  // hour를 적으면 그래프의 그 시간 아래(anchored), 표시 범위 밖·hour 없음은 출력물 아래(loose)
  const plan = { ...legacy, hourFrom: -12, hourTo: 22, noteBoxes: [{ hour: 9, text: '※ 250톤 이상' }, { hour: 0, text: '1. NRV 확인' }, { hour: null, text: '공통 메모' }, { hour: 40, text: '범위 밖' }, { hour: 13, text: '   ' }] };
  const placed = M.notePlacement(plan);
  assert.deepEqual(plain(placed.anchored.map(box => [box.hour, box.text])), [[0, '1. NRV 확인'], [9, '※ 250톤 이상']], 'sorted by hour, empty boxes skipped');
  assert.deepEqual(plain(placed.loose.map(box => box.text)), ['공통 메모', '범위 밖']);
  assert.equal(M.same(plan, { ...plan, noteBoxes: plan.noteBoxes.map((box, index) => index ? box : { ...box, hour: 10 }) }), false, 'changing an hour is a change to save');
  assert.equal(M.LIMITS.noteBoxes, 12);
  // 저장 API: [{ hour, text }] 최대 12개, hour는 -48~168, 줄바꿈 유지
  const base = { ...samplePlan(), notes: '' };
  assert.deepEqual(normalizePlan({ ...base, noteBoxes: [{ hour: 0, text: '1. NRV\n2. FBHE' }, { hour: null, text: '' }] }).noteBoxes, [{ hour: 0, text: '1. NRV\n2. FBHE' }, { hour: null, text: '' }]);
  assert.deepEqual(normalizePlan(base).noteBoxes, [], 'older plans have no boxes');
  assert.equal(normalizePlan({ ...base, noteBoxes: [{ hour: 500, text: 'x' }] }), null);
  assert.equal(normalizePlan({ ...base, noteBoxes: [{ hour: 0, text: 'x', color: 'red' }] }), null);
  assert.equal(normalizePlan({ ...base, noteBoxes: Array.from({ length: 13 }, () => ({ hour: null, text: 'x' })) }), null);
  // 화면: 상자마다 hr + 내용, 그 시간(날짜·시각·작업)이 옆에 보임
  const view = read('efficiency/startup-shutdown.js'), css = read('efficiency/startup-shutdown.css');
  assert.doesNotMatch(view, /data-ssp-meta="notes"/, 'the single 참고 사항 box became yellow boxes with an hour');
  assert.match(view, /<section class="ssp-refs" data-ssp-ref-section[\s\S]*?data-ssp-ref-add>상자 추가<\/button>/);
  assert.match(view, /data-ssp-ref-hour data-index="\$\{index\}"[\s\S]*?data-ssp-ref-when="\$\{index\}"[\s\S]*?data-ssp-ref-remove="\$\{index\}"[\s\S]*?<textarea data-ssp-ref-text/);
  assert.match(view, /const work = M\.eventEntries\(plan\)\.find\(entry => entry\.hour === hour\)\?\.text;/, 'shows which work box the note points to');
  assert.match(view, /노란 상자 hour는 \$\{M\.LIMITS\.hourMin\}~\$\{M\.LIMITS\.hourMax\} 사이 정수로/);
  // 그래프: 작업 상자 아래 노란 상자 + 점선 화살표, 화살표는 다른 작업 상자 뒤를 지나지 않게
  assert.match(view, /const refs = forPrint \? packRefsRow\(M\.notePlacement\(plan\)\.anchored, xHour, W, REF_MODES\.print\)\n\s+: layoutRefs\(M\.notePlacement\(plan\)\.anchored, xHour, W, REF_MODES\[isPhone\(\) \? 'phone' : 'screen'\]\);/);
  assert.match(view, /const blockers = eventRects\.filter\(item => item\.level > rect\.level\);/);
  assert.match(view, /\$\{sandMarks\}\$\{refArrows\}\$\{eventMarks\}\$\{refBoxes\}\$\{actualView\.paths\}\$\{actualView\.hits\}\$\{lines\}/, 'arrows go behind the work boxes');
  assert.match(view, /class="ssp-ref-box"[\s\S]*?class="ssp-ref-edge"[\s\S]*?class="ssp-ref-text"/);
  // 출력: 그래프(노란 상자 포함)를 A4 한 장에 맞추고, 아래칸은 개요 + hour 없는 참고 사항만
  // CURVE_PRINT_FOCUS_V1: 출력은 아래칸을 작게 어림하고(두 단 개요) 남는 높이를 그래프에 준다
  assert.match(view, /chartMarkup\(1060, 520, true, 730 - 74 - 22 - reportBottomHeight\(plan, true\)\)/);
  assert.match(view, /const Y1 = \(maxHeight \? Math\.min\(plotBottom, Math\.max\(forPrint \? 290 : 230, Math\.floor\(maxHeight - below - actualLane\)\)\) : plotBottom\) \+ lane \+ actualLane;/);
  assert.match(view, /const notes = Array\.isArray\(plan\.noteBoxes\) \? M\.notePlacement\(plan\)\.loose\.map\(box => box\.text\)/);
  assert.match(css, /\.ssp-chart \.ssp-ref-box \{ fill: #fff8d6;/);
  // 입력 칸은 은은하게: 흰 카드 + 왼쪽 연한 노란 띠·작은 노란 표시만(그래프·출력의 상자만 노랗게)
  assert.match(css, /\.ssp-ref-card \{[^}]*border-left: 3px solid #f0d27a;[^}]*background: #fff; \}/);
  assert.match(css, /\.ssp-ref-head label::before \{ content: ""; width: 9px; height: 9px;/);
  assert.doesNotMatch(css, /\.ssp-ref-card \{[^}]*background: #fff8d6/);
  assert.match(css, /\.ssp-chart \.ssp-ref-arrow \{ fill: none; stroke: #475467; stroke-width: 1\.2; stroke-dasharray: 2 3; \}/);
  // 휴대폰: 보기만(추가·삭제 숨김, 빈 상자 숨김)
  assert.match(css, /:is\(\[data-ssp-ref-add\], \[data-ssp-ref-remove\], \.ssp-ref-empty\) \{ display: none !important; \}/);
  assert.match(view, /const readOnly = isPhone\(\) \? ' readonly' : '';/);
});

// 노란 상자 배치 함수들(글자 폭 어림 refEm·refMeasure + layoutRefs + packRefsRow)을 꺼내 따로 돌린다
const refSource = view => [/  const refEm = [^\n]*\n/, /  function refMeasure\(mode\) \{[\s\S]*?\n  \}\n/,
  /  function layoutRefs\(notes, xHour, W, mode\) \{[\s\S]*?\n  \}\n/, /  function packRefsRow\(notes, xHour, W, mode\) \{[\s\S]*?\n  \}\n/].map(re => view.match(re)[0]).join('');

test('yellow boxes are placed next to their hour without overlapping, wider when there is room', () => {
  const view = read('efficiency/startup-shutdown.js');
  const src = refSource(view);
  const { layoutRefs } = new Function(`${src}; return { layoutRefs };`)();
  const mode = { font: 9.5, line: 12.5, min: 140, pref: 200, max: 300 };
  const xHour = hour => 64 + 26.5 * (hour + 15.5); // 1060px, 칸 26.5px
  const long = '1. NRV 후단 Drain Manual Valve Open 상태 확인\n2. FBHE SH 2-2 용접 작업에 따라 기동 중 Drain Valve 100% Open 하여 내부 이물질 충분히 배출';
  const { boxes, rows } = layoutRefs([{ hour: 0, text: long }, { hour: 9, text: '※ 참고사항(연료전환 전 유동사 250톤 이상 필요)' }, { hour: 13, text: '1. #1 Main Steam CC. 0.2uS/cm 이하 (조건)' }], xHour, 1060, mode);
  assert.equal(rows.length, 1, 'one row like the printed curve');
  boxes.forEach((box, index) => {
    assert.ok(box.left >= 4 && box.left + box.width <= 1056, 'inside the chart');
    assert.ok(box.width >= mode.min && box.width <= mode.max);
    if (index) assert.ok(box.left >= boxes[index - 1].left + boxes[index - 1].width + 8, 'no overlap');
  });
  assert.ok(boxes[0].left <= xHour(0) && xHour(0) <= boxes[0].left + boxes[0].width, 'first box starts at its hour');
  assert.ok(boxes[0].lines.length >= 3, 'long text wraps into lines');
  assert.ok(boxes[0].lines.every(line => line.length > 0));
  // 너무 많으면 다음 줄로
  const crowded = layoutRefs(Array.from({ length: 6 }, (_, index) => ({ hour: index, text: '가나다라마바사 아자차카타파하 '.repeat(3) })), xHour, 1060, mode);
  assert.ok(crowded.rows.length >= 2);
  assert.ok(crowded.boxes.every(box => box.left >= 4 && box.left + box.width <= 1056));
});

test('기동 커브 출력은 그래프 중심 (CURVE_PRINT_FOCUS_V1): one-row compact yellow boxes, small work boxes, taller axis, compact header and two-column 개요', () => {
  const view = read('efficiency/startup-shutdown.js'), css = read('efficiency/startup-shutdown.css');
  const { packRefsRow } = new Function(`${refSource(view)}; return { packRefsRow };`)();
  const mode = { font: 8.5, line: 10.6, min: 150, pref: 270, max: 400, rowMin: 110 };
  const xHour = hour => 64 + 908 / 28 * (hour + 13.5); // 1060px 그래프, 28칸
  // 사용자 '(복사1)' 계획의 노란 상자 다섯 개(0·1·9·19·19hr) → 한 줄, 겹침 없이, 시간 순서대로
  const notes = [
    { hour: 0, text: '1. NRV 후단 Drain Manual Valve Open 상태 확인\n2. FBHE SH 2-2 용접 작업에 따라 기동 중 Drain Valve 100% Open 하여 내부 이물질 충분히 배출\n3. Limestone 투입 이상 유무 사전 확인 요망\n4. Bed Material Rotary Feeder 막힘 여부 사전 확인' },
    { hour: 1, text: '★ 시간별 수질측정 수처리팀에 요청' },
    { hour: 9, text: '※ 참고사항(연료전환 전 유동사 250톤 이상 필요, 완전 Empty 기준)\n- \'26/6 1호기 Eva. 연료 전환 전까지 16hr 동안 280ton 노내 투입' },
    { hour: 19, text: '1. #1 Main Steam CC. 0.2uS/cm 이하 (조건)\n2. Tie-in 시 Main Steam Supply Bypass MOV 현장 조작하여 내부 응축수 잔존 여부 확인' },
    { hour: 19, text: '보조보일러 기동 여부는 사업개발팀 협의 후 확정 예정\n[차단 예정 시간]\n고압 09:00~17:00\n저압 11:00~15:00' }];
  const { boxes, rows } = packRefsRow(notes, xHour, 1060, mode);
  assert.equal(rows.length, 1, 'all yellow boxes in one row');
  assert.deepEqual(boxes.map(box => box.hour), [0, 1, 9, 19, 19]);
  boxes.forEach((box, index) => {
    assert.ok(box.left >= 4 && box.left + box.width <= 1056, 'inside the chart');
    assert.ok(box.width >= mode.rowMin && box.width <= mode.max);
    if (index) assert.ok(box.left >= boxes[index - 1].left + boxes[index - 1].width + 8, 'no overlap');
  });
  assert.ok(rows[0] <= 80, `one compact row (${rows[0]}px) instead of the old two rows`);
  assert.ok(boxes[0].left <= xHour(0), 'the first box starts at its hour');
  assert.ok(boxes[1].width < boxes[0].width, 'a short note keeps its one-line width; long notes share the rest');
  // 가장 좁은 폭으로도 한 줄에 안 되면(최대 12개) 시간 순서대로 번갈아 두 줄 — 줄마다 겹침 없이, 시간 순서대로
  const many = Array.from({ length: 12 }, (_, index) => ({ hour: index * 2 - 4, text: '가나다라마바사 아자차카타파하 '.repeat(3) }));
  const crowded = packRefsRow(many, xHour, 1060, mode);
  assert.equal(crowded.rows.length, 2);
  assert.equal(crowded.boxes.length, 12);
  [0, 1].forEach(row => {
    const inRow = crowded.boxes.filter(box => box.row === row);
    assert.deepEqual(inRow.map(box => box.hour), many.filter((note, index) => index % 2 === row).map(note => note.hour), 'alternate notes, in hour order');
    inRow.forEach((box, index) => {
      assert.ok(box.left >= 4 && box.left + box.width <= 1056 && box.width >= mode.rowMin);
      if (index) assert.ok(box.left >= inRow[index - 1].left + inRow[index - 1].width + 8, 'no overlap');
    });
    assert.equal(crowded.rows[row], Math.max(...inRow.map(box => box.height)));
  });
  assert.deepEqual(packRefsRow([], xHour, 1060, mode).rows, []);
  // 그래프 그리기: 출력만 작은 작업 상자(9.5px·16·줄 18), 화면은 그대로(11px·20·줄 26), 출력 축 높이는 290 아래로 안 줄임, 한도 520
  assert.match(view, /const EV = forPrint \? \{ top: 56, gap: 18, h: 16, up: 9, base: 2\.2, font: 9\.5, pad: 12 \} : \{ top: 62, gap: 26, h: 20, up: 12, base: 2, font: 11, pad: 14 \};/);
  assert.match(view, /const REF_MODES = \{ print: \{ font: 8\.5, line: 10\.6, min: 150, pref: 270, max: 400, rowMin: 110 \}, screen: \{ font: 11, line: 14\.5, min: 170, pref: 230, max: 340 \}/);
  assert.match(view, /Math\.max\(forPrint \? 290 : 230, Math\.floor\(maxHeight - below - actualLane\)\)/);
  assert.match(view, /const below = refs\.rows\.length \? EV\.top \+ 12 \+ levels\.length \* rowGap \+ refRows : EV\.top - 4 \+ levels\.length \* rowGap;/);
  assert.match(view, /const svg = chartMarkup\(1060, 520, true, 730 - 74 - 22 - reportBottomHeight\(plan, true\)\);/);
  assert.match(view, /<text x="\$\{cx\.toFixed\(1\)\}" y="\$\{ty \+ EV\.base\}" class="ssp-event-text"\$\{forPrint \? ` style="font-size:\$\{EV\.font\}px"` : ''\}>/);
  // 보고서 틀: 머리·범례·개요·작성 줄 작게, 개요만 있으면 두 단(기동 커브 출력만)
  assert.match(css, /\.ssp-report\.ssp-report-curve \.ssp-report-head h1 \{ font-size: 15\.5px; line-height: 1\.25; \}/);
  assert.match(css, /\.ssp-report\.ssp-report-curve \.ssp-report-bottom\.is-single \.ssp-report-box ol \{ columns: 2; column-gap: 30px; \}/);
  assert.match(css, /\.ssp-report\.ssp-report-curve \.ssp-report-box ol \{ padding-left: 16px; font-size: 9\.5px; line-height: 1\.4; \}/);
  assert.match(css, /\.ssp-report\.ssp-report-curve \.ssp-report-foot \{ margin-top: 4px; padding-top: 2px; font-size: 8\.5px; \}/);
  // 아래칸 높이 어림: 개요 네 줄(두 단) ≈ 두 줄 높이
  const bottomSrc = [/  const refEm = [^\n]*\n/, /  function reportBottomParts\(plan\) \{[\s\S]*?\n  \}\n/, /  function reportBottomHeight\(plan, compact = false\) \{[\s\S]*?\n  \}\n/].map(re => view.match(re)[0]).join('');
  const reportBottomHeight = new Function('M', `${bottomSrc}; return reportBottomHeight;`)({ notePlacement: () => ({ loose: [] }) });
  const plan = { noteBoxes: [], overview: '정비일정 : 2026.12.12 ~ 2026.12.19\n정비내용 : #2 BLR FBHE S/H 2-2 Tube 교체\n#2 Steam Blowing 실시(BLR Load : 60%, Main Steam Pr: 80barg, Temp: 500℃, Flow: 약 160t/h)\n저압·고압 수용가 공급 시 : 고압보조보일러 기동' };
  const compact = reportBottomHeight(plan, true), old = reportBottomHeight(plan);
  assert.ok(compact >= 45 && compact <= 56, `two-column 개요 ≈ 2 lines (${compact}px)`);
  assert.ok(old > compact + 30, 'smaller than the old one-column estimate');
});
