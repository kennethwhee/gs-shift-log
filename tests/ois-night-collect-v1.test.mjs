import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { onRequestGet as oisGet } from '../functions/api/ois-data-requests.js';
import { onRequestGet, onRequestPost } from '../functions/api/ois-night-collect.js';
import { NIGHT_ITEMS, NIGHT_USER_ID, canCollectAtNight, kstDate, nightDates, nightId, planNight, readNight, runNightCollectStep, setNightEnabled } from '../functions/_shared/ois-night-collect-v1.js';
import { hiddenExcelLaneToHold, shouldRetryOnce } from '../functions/_shared/ois-request-rules-v1.js';

// OIS_NIGHT_COLLECT_V1: 새벽 자동 수집(2026-12-25)
const load = createRequire(import.meta.url);
const view = load('../maintenance/ois-night-collect-v1.js');
const at = text => Date.parse(text + '+09:00');
const iso = text => new Date(at(text)).toISOString();
const MORNING = ['water_environment', 'limestone_stock', 'turbine_gear_pinion', 'silo_level', 'steam_status'];
const ALL = [...MORNING, 'auxiliary_materials', 'bed_ash_level'];

/* 완료·실패 기록 한 줄. steam은 생산·판매가 있는지 따로 적는다. */
const row = (request_type, target_date, when, extra = {}) => ({
  id: `${request_type}-${target_date}-${when}`, request_type, target_date, status: 'complete', requested_by_id: '1001',
  requested_at: iso(when), completed_at: iso(when), updated_at: iso(when), expires_at: iso(when), error_message: '',
  has_result: 1, has_production: 1, has_sales: 1, ...extra
});
const everything = (date, when, extra) => ALL.map(type => row(type, date, when, extra));
const plan = (rows, now, extra = {}) => planNight({ rows, now: at(now), ...extra });
const wants = result => result.next && [result.next[0].date, ...result.next.map(item => item.type)];
const state = (result, key, index = 0) => result.days[index].items.find(entry => entry.item.key === key);
const older = [...everything('2026-12-23', '2026-12-24T01:00:00'), ...everything('2026-12-22', '2026-12-23T01:00:00')];

test('밤 12시 20분부터 어제 자료를 묶음 차례로 만든다', () => {
  assert.equal(plan(older, '2026-12-25T00:19:59').next, null);
  assert.equal(state(plan(older, '2026-12-25T00:19:59'), 'water').nextAt, iso('2026-12-25T00:20:00'));
  assert.deepEqual(wants(plan(older, '2026-12-25T00:20:00')), ['2026-12-24', ...MORNING]);
  const morning = MORNING.map(type => row(type, '2026-12-24', '2026-12-25T00:21:00', { has_sales: 0 }));
  assert.deepEqual(wants(plan([...older, ...morning], '2026-12-25T00:22:00')), ['2026-12-24', 'auxiliary_materials']);
  assert.deepEqual(wants(plan([...older, ...morning, row('auxiliary_materials', '2026-12-24', '2026-12-25T00:22:30')], '2026-12-25T00:23:00')), ['2026-12-24', 'bed_ash_level']);
});

test('일곱 가지를 모두 조회할 줄 아는 회사 PC가 확인할 때만 움직인다', () => {
  assert.equal(canCollectAtNight([...ALL, 'logsheet_approval']), true);
  assert.equal(canCollectAtNight(ALL.filter(type => type !== 'steam_status')), false);
  assert.equal(canCollectAtNight(['water_environment']), false);
});

test('해가 바뀌어도 어제부터 사흘을 본다', () => {
  assert.deepEqual(nightDates(at('2027-01-01T00:20:00')), ['2026-12-31', '2026-12-30', '2026-12-29']);
  assert.deepEqual(nightDates(at('2027-03-01T23:59:00')), ['2027-02-28', '2027-02-27', '2027-02-26']);
  assert.equal(kstDate(at('2027-01-01T00:00:00')), '2027-01-01');
});

test('이미 받은 자료는 다시 받지 않는다. 값이 덜 들어온 때(00:15 전)에 받은 것은 다시 받는다', () => {
  assert.equal(plan([...older, ...everything('2026-12-24', '2026-12-25T00:16:00')], '2026-12-25T00:20:00').next, null);
  const early = plan([...older, ...everything('2026-12-24', '2026-12-25T00:16:00').filter(item => item.request_type !== 'auxiliary_materials'),
    row('auxiliary_materials', '2026-12-24', '2026-12-25T00:04:51')], '2026-12-25T00:20:00');
  assert.deepEqual(wants(early), ['2026-12-24', 'auxiliary_materials']);
});

test('증기 판매는 새벽 4시 20분에 한 번 더 받는다', () => {
  const night = everything('2026-12-24', '2026-12-25T00:21:00', { has_sales: 0, requested_by_id: NIGHT_USER_ID });
  const before = plan([...older, ...night], '2026-12-25T04:19:00');
  assert.equal(before.next, null);
  assert.deepEqual([state(before, 'steamProduction').state, state(before, 'steamSales').state, state(before, 'steamSales').nextAt, state(before, 'steamSales').tries],
    ['done', 'waiting', iso('2026-12-25T04:20:00'), undefined]);
  assert.deepEqual(wants(plan([...older, ...night], '2026-12-25T04:20:00')), ['2026-12-24', 'steam_status']);
  // 4시 20분에도 없으면 30분 뒤에 다시
  const none = row('steam_status', '2026-12-24', '2026-12-25T04:20:30', { has_sales: 0, requested_by_id: NIGHT_USER_ID });
  assert.equal(state(plan([...older, ...night, none], '2026-12-25T04:50:00'), 'steamSales').state, 'waiting');
  assert.deepEqual(wants(plan([...older, ...night, none], '2026-12-25T04:50:30')), ['2026-12-24', 'steam_status']);
  assert.equal(plan([...older, ...night, none, row('steam_status', '2026-12-24', '2026-12-25T04:51:00', { requested_by_id: NIGHT_USER_ID })], '2026-12-25T05:00:00').next, null);
});

test('실패하면 5분·1시간·3시간 뒤에 다시 해 보고 멈춘다. 다음 날부터는 밤마다 한 번만', () => {
  const fail = when => row('silo_level', '2026-12-24', when, { status: 'failed', requested_by_id: NIGHT_USER_ID, has_result: 0, error_message: '24시 값을 읽지 못했습니다.' });
  const rest = [...older, ...everything('2026-12-24', '2026-12-25T00:21:00').filter(item => item.request_type !== 'silo_level')];
  const tries = ['2026-12-25T00:20:30', '2026-12-25T00:26:00', '2026-12-25T01:26:30', '2026-12-25T04:27:00'];
  const run = (count, now) => plan([...rest, ...tries.slice(0, count).map(fail)], now);
  assert.equal(run(1, '2026-12-25T00:25:00').next, null);
  assert.deepEqual(wants(run(1, '2026-12-25T00:25:30')), ['2026-12-24', 'silo_level']);
  assert.equal(run(1, '2026-12-25T00:25:30').next[0].id, '20261224-0004-4000-8000-000000000002');
  assert.equal(run(2, '2026-12-25T01:25:59').next, null);
  assert.deepEqual(wants(run(3, '2026-12-25T04:26:30')), ['2026-12-24', 'silo_level']);
  const done = state(run(4, '2026-12-25T23:00:00'), 'silo');
  assert.deepEqual([done.state, done.tries, done.message], ['failed', 4, '24시 값을 읽지 못했습니다.']);

  const next = rows => plan([...rows, ...everything('2026-12-25', '2026-12-26T00:21:00')], '2026-12-26T00:30:00');
  assert.deepEqual(wants(next([...rest, ...tries.map(fail)])), ['2026-12-24', 'silo_level']);
  assert.equal(next([...rest, ...tries.map(fail), fail('2026-12-26T00:22:00')]).next, null);
  assert.equal(state(next([...rest, ...tries.map(fail), fail('2026-12-26T00:22:00')]), 'silo', 1).tries, 5);
});

test('요청 번호는 회사 PC가 받는 모양이고 서로 겹치지 않는다', async t => {
  const types = [...new Set(NIGHT_ITEMS.map(item => item.type))];
  const ids = ['2026-12-24', '2026-12-25'].flatMap(date => types.flatMap(type => [1, 2, 11].map(count => nightId(date, type, count))));
  assert.equal(new Set(ids).size, 2 * 7 * 3);
  for (const id of ids) assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);

  // 2026-12-25 11:52 운영: 회사 PC의 진짜 Silo 전달 코드가 다른 모양의 번호를 거절했다.
  const { deliverSiloResultV1 } = load('../local-tools/ois-agent/silo-result-delivery-v1.cjs');
  const directory = mkdtempSync(join(tmpdir(), 'silo-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const result = { targetDate: '2026-12-24', bioSilo: 17 };
  const deliver = requestId => deliverSiloResultV1({ requestId, result, agentId: 'pc', directory, log() {}, wait: async () => {},
    request: async ({ body }) => ({ ok: true, item: { id: body.requestId, requestType: 'silo_level', status: 'complete', targetDate: '2026-12-24', agentId: 'pc', result: body.result } }) });
  const id = plan([...older, ...everything('2026-12-24', '2026-12-25T00:21:00').filter(item => item.request_type !== 'silo_level')], '2026-12-25T00:22:00').next[0].id;
  assert.equal((await deliver(id)).item.id, id);
  await assert.rejects(deliver('night-20261224-silo_level-1'), /Invalid SILO request ID/);
});

test('껐다 켜면 못 받은 것을 기다리지 않고 다시 해 본다', async t => {
  const f = fixture(); t.after(f.close);
  const fail = when => row('silo_level', '2026-12-24', when, { status: 'failed', requested_by_id: NIGHT_USER_ID, has_result: 0, error_message: '24시 값을 읽지 못했습니다.' });
  const rows = [...older, ...everything('2026-12-24', '2026-12-25T00:21:00').filter(item => item.request_type !== 'silo_level'),
    ...['2026-12-25T00:20:30', '2026-12-25T00:26:00', '2026-12-25T01:26:30', '2026-12-25T04:27:00'].map(fail)];
  assert.equal(plan(rows, '2026-12-25T09:00:00').next, null);
  const again = plan(rows, '2026-12-25T09:00:00', { since: at('2026-12-25T08:59:30') });
  assert.deepEqual([...wants(again), again.next[0].id], ['2026-12-24', 'silo_level', nightId('2026-12-24', 'silo_level', 5)]);
  // 켠 뒤에 또 실패하면 다시 간격을 두고 기다린다
  assert.equal(plan([...rows, fail('2026-12-25T09:00:30')], '2026-12-25T09:05:00', { since: at('2026-12-25T08:59:30') }).next, null);

  // 서버: 두 번 실패해 한 시간을 기다리던 것도 껐다 켜면 다음에 살필 때 바로 만든다
  const now = at('2026-12-25T09:00:00');
  const step = minutes => runNightCollectStep(f.db, { now: now + minutes * 60000 });
  await setNightEnabled(f.db, true, '1002', at('2026-12-24T20:00:00'));
  f.done(nightDates(now), iso('2026-12-25T01:00:00'), (type, date) => type === 'bed_ash_level' && date === '2026-12-24');
  for (const [count, minutes] of [[1, 8], [2, 2]]) f.insert(nightId('2026-12-24', 'bed_ash_level', count), 'bed_ash_level', '2026-12-24', 'failed', NIGHT_USER_ID, now - minutes * 60000);
  assert.equal(await step(0), 'idle');
  assert.equal(await step(10), 'idle');
  await setNightEnabled(f.db, false, '1002', now + 11 * 60000);
  await setNightEnabled(f.db, true, '1002', now + 12 * 60000);
  assert.equal(await step(20), 'created');
  assert.deepEqual(f.rows().filter(item => item.status === 'pending').map(item => item.id), [nightId('2026-12-24', 'bed_ash_level', 3)]);
});

test('OIS가 통째로 안 되면 한 시간에 한 번만 두드리고, 살아나면 곧 이어서 받는다', () => {
  const down = (types, when) => types.map(type => row(type, '2026-12-24', when, { status: 'failed', requested_by_id: NIGHT_USER_ID, has_result: 0, error_message: 'net::ERR_CONNECTION_REFUSED' }));
  const bed = row('bed_ash_level', '2026-12-24', '2026-12-25T00:21:30', { requested_by_id: NIGHT_USER_ID });
  const first = [...older, ...down(MORNING, '2026-12-25T00:20:10')];
  // Bed Ash는 DataPARC에서 읽으니 그대로 받고, OIS 자료(부재료 포함)는 쉰다
  assert.deepEqual(wants(plan(first, '2026-12-25T00:21:00')), ['2026-12-24', 'bed_ash_level']);
  assert.equal(plan([...first, bed], '2026-12-25T01:20:00').next, null);
  assert.equal(state(plan([...first, bed], '2026-12-25T00:30:00'), 'auxiliary').nextAt, iso('2026-12-25T01:20:10'));
  assert.deepEqual(wants(plan([...first, bed], '2026-12-25T01:20:10')), ['2026-12-24', ...MORNING]);
  const third = [...first, bed, ...down(MORNING, '2026-12-25T01:20:20'), ...down(MORNING, '2026-12-25T02:20:30')];
  assert.deepEqual(wants(plan(third, '2026-12-25T03:20:30')), ['2026-12-24', 'auxiliary_materials']);
  // 부재료가 성공하면 살아난 것 — 세 시간을 기다리지 않는다
  assert.deepEqual(wants(plan([...third, row('auxiliary_materials', '2026-12-24', '2026-12-25T03:20:40', { requested_by_id: NIGHT_USER_ID })], '2026-12-25T03:21:30')), ['2026-12-24', ...MORNING]);
  // 같은 묶음에서 하나라도 성공했으면 통째로 안 되는 것이 아니다
  const partly = [...older, ...down(MORNING.slice(0, 4), '2026-12-25T00:20:10'), row('steam_status', '2026-12-24', '2026-12-25T00:20:10', { requested_by_id: NIGHT_USER_ID, has_sales: 0 })];
  assert.deepEqual(wants(plan(partly, '2026-12-25T00:21:00')), ['2026-12-24', 'auxiliary_materials']);
  // 회사 PC가 꺼져 시간이 지난 것은 OIS 탓이 아니다
  const pcOff = first.map(item => item.status === 'failed' ? { ...item, error_message: 'OIS 연동 프로그램의 응답 시간이 초과되었습니다.' } : item);
  assert.deepEqual(wants(plan(pcOff, '2026-12-25T00:25:10')), ['2026-12-24', ...MORNING]);
});

test('회사 PC가 꺼져 있던 밤은 켜진 뒤 이어서 받는다', () => {
  // 이틀 밤이 통째로 빠졌다가 아침 6시에 켜짐: 어제부터, 시간이 지난 증기 판매까지 한 번에
  const result = plan(everything('2026-12-28', '2026-12-29T00:21:00'), '2026-12-31T06:00:00');
  assert.deepEqual(wants(result), ['2026-12-30', ...MORNING]);
  assert.deepEqual(wants(plan([...everything('2026-12-28', '2026-12-29T00:21:00'), ...everything('2026-12-30', '2026-12-31T06:01:00')], '2026-12-31T06:02:00')), ['2026-12-29', ...MORNING]);
});

test('사람이 비워 둔 날과 직접 저장한 값은 건드리지 않는다', () => {
  assert.deepEqual(wants(plan(older, '2026-12-25T00:20:00', { resets: ['2026-12-24'] })), ['2026-12-24', 'auxiliary_materials']);
  assert.equal(state(plan(older, '2026-12-25T00:20:00', { resets: ['2026-12-24'] }), 'limestone').state, 'skipped');
  const saved = [{ type: 'limestone_stock', date: '2026-12-24', at: iso('2026-12-25T00:10:00') }, { type: 'auxiliary_materials', date: '2026-12-24', at: iso('2026-12-25T00:10:00') }];
  const kept = plan(older, '2026-12-25T00:20:00', { saved });
  assert.deepEqual([state(kept, 'limestone').state, state(kept, 'auxiliary').state, state(kept, 'auxiliary').auto], ['done', 'done', false]);
  assert.deepEqual(wants(kept), ['2026-12-24', ...MORNING.filter(type => type !== 'limestone_stock')]);
});

function fixture() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`CREATE TABLE ois_data_requests (id TEXT PRIMARY KEY, request_type TEXT, target_date TEXT, status TEXT,
      requested_by_id TEXT, requested_by_name TEXT, requested_at TEXT, started_at TEXT, completed_at TEXT,
      agent_id TEXT, result_json TEXT, error_message TEXT, expires_at TEXT, updated_at TEXT);
    CREATE TABLE users (employee_no TEXT PRIMARY KEY, name TEXT, role TEXT, is_active INTEGER);
    CREATE TABLE employees (employee_no TEXT PRIMARY KEY, default_role TEXT);
    CREATE TABLE shift_log_sessions (token_hash TEXT PRIMARY KEY, employee_no TEXT, expires_at TEXT);`);
  for (const [no, role] of [['1001', 'user'], ['1002', 'super_admin']]) {
    sqlite.prepare('INSERT INTO users VALUES (?,?,?,1)').run(no, '시험', role);
    sqlite.prepare('INSERT INTO shift_log_sessions VALUES (?,?,?)').run(createHash('sha256').update('token-' + no).digest('hex'), no, '2099-01-01T00:00:00Z');
  }
  // 서버가 여러 곳에서 동시에 도는 것처럼 같은 자료를 보는 DB를 따로 만든다.
  const connect = () => ({
    prepare(sql) {
      return { values: [], bind(...values) { this.values = values; return this; },
        async first() { return sqlite.prepare(sql).get(...this.values) || null; },
        async all() { return { results: sqlite.prepare(sql).all(...this.values) }; },
        async run() { return { meta: { changes: Number(sqlite.prepare(sql).run(...this.values).changes) } }; } };
    },
    async batch(statements) { const out = []; for (const statement of statements) out.push(await statement.run()); return out; }
  });
  const db = connect();
  const insert = (id, type, date, status, who, when, extra = {}) => sqlite.prepare(`INSERT INTO ois_data_requests
      (id, request_type, target_date, status, requested_by_id, requested_at, agent_id, error_message, expires_at, updated_at) VALUES (?,?,?,?,?,?,'','',?,?)`)
    .run(id, type, date, status, who, new Date(when).toISOString(), new Date(extra.expires ?? when + 3600000).toISOString(), new Date(when).toISOString());
  const api = async (method, employeeNo, body) => {
    const response = await (method === 'GET' ? onRequestGet : onRequestPost)({ env: { DB: db }, request: new Request('https://example.test/api/ois-night-collect',
      { method, headers: employeeNo ? { Authorization: `Bearer token-${employeeNo}` } : {}, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }) });
    return { status: response.status, body: await response.json() };
  };
  /* 여러 날짜의 자료를 모두 받은 것으로 둔다. except가 참인 것만 비운다. */
  const done = (dates, when, except) => {
    for (const date of dates) for (const type of ALL) if (!except(type, date)) {
      sqlite.prepare(`INSERT INTO ois_data_requests VALUES (?,?,?,'complete','1001','시험',?,?,?,'pc',?,'',?,?)`).run(`${type}-${date}`, type, date, when, when, when,
        JSON.stringify({ unitOneProduction: 1, unitTwoProduction: 1, totalProduction: 2, steamSalesLowPressure: 1, steamSalesHighPressure: 1, steamSales: 2 }), when, when);
    }
  };
  return { sqlite, db, connect, insert, done, api, rows: () => sqlite.prepare('SELECT * FROM ois_data_requests ORDER BY requested_at, id').all(), close: () => sqlite.close() };
}

test('켜기 전에는 아무것도 하지 않고, 켜면 1분에 한 걸음씩만 만든다', async t => {
  const f = fixture(); t.after(f.close);
  const now = at('2026-12-25T00:20:05');
  assert.equal(await runNightCollectStep(f.db, { now }), 'off');
  assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name='ois_night_collect_settings_v1'").get().n, 0, '켜기 전에는 표도 만들지 않는다');
  await setNightEnabled(f.db, true, '1002', now);
  assert.equal(await runNightCollectStep(f.db, { now: now + 5000 }), 'asleep');
  assert.equal(await runNightCollectStep(f.db, { now: now + 60000 }), 'created');
  assert.deepEqual(f.rows().map(item => [item.request_type, item.target_date, item.status, item.requested_by_id, item.requested_by_name]).sort(),
    MORNING.map(type => [type, '2026-12-24', 'pending', NIGHT_USER_ID, '자동 수집']).sort());
  // 다른 곳에서 같은 때 살펴도 겹쳐 만들지 않는다
  assert.equal(await runNightCollectStep(f.connect(), { now: now + 60000 }), 'running');
  assert.equal(await runNightCollectStep(f.db, { now: now + 120000 }), 'running');
  assert.equal(f.rows().length, 5);
  await setNightEnabled(f.db, false, '1002', now);
  assert.equal(await runNightCollectStep(f.db, { now: now + 180000 }), 'off');
});

test('두 곳이 똑같은 순간에 만들려 해도 한 번만 들어간다', async t => {
  const f = fixture(); t.after(f.close);
  const now = at('2026-12-25T00:20:05');
  await setNightEnabled(f.db, true, '1002', now - 60000);
  const done = await Promise.all([f.connect(), f.connect(), f.connect()].map(db => runNightCollectStep(db, { now })));
  assert.ok(done.includes('created'), done.join());
  assert.equal(f.rows().length, 5);
});

test('사람이 조회하는 동안에는 기다리고, 오래 남은 요청은 기다리지 않는다', async t => {
  const f = fixture(); t.after(f.close);
  const now = at('2026-12-25T00:20:05');
  await setNightEnabled(f.db, true, '1002', now - 60000);
  f.insert('person', 'cofiring_period', '2026-12-24', 'processing', '1001', now - 60000);
  assert.equal(await runNightCollectStep(f.db, { now }), 'people');
  f.sqlite.exec("UPDATE ois_data_requests SET status='complete' WHERE id='person'");
  f.insert('old', 'logsheet_approval', '2024-01-01', 'pending', '1001', now - 40 * 60000, { expires: now + 3 * 86400000 });
  assert.equal(await runNightCollectStep(f.db, { now: now + 60000 }), 'created');
});

test('회사 PC가 꺼져 남은 요청은 실패로 정리한 뒤 다시 만든다', async t => {
  const f = fixture(); t.after(f.close);
  const now = at('2026-12-25T02:00:00');
  await setNightEnabled(f.db, true, '1002', at('2026-12-24T20:00:00'));
  f.insert(nightId('2026-12-24', 'silo_level', 1), 'silo_level', '2026-12-24', 'processing', NIGHT_USER_ID, at('2026-12-25T00:20:00'));
  let cleaned = 0;
  const expire = async () => { cleaned += 1; f.sqlite.prepare("UPDATE ois_data_requests SET status='failed', completed_at=?, error_message='시간 초과' WHERE status='processing'").run(new Date(now).toISOString()); };
  assert.equal(await runNightCollectStep(f.db, { now, expire }), 'expired');
  assert.equal(cleaned, 1);
  assert.equal(await runNightCollectStep(f.db, { now: now + 60000, expire }), 'created');
  assert.ok(!f.rows().some(item => item.id === nightId('2026-12-24', 'silo_level', 2)), '실패한 것은 5분 뒤에 다시');

  // 회사 PC가 꺼졌을 때 사람이 눌러 두고 간 요청이 남아 있어도 막히지 않는다
  f.sqlite.exec('DELETE FROM ois_data_requests');
  f.insert('left', 'steam_status', '2026-12-24', 'pending', '1001', at('2026-12-24T22:30:00'));
  assert.equal(await runNightCollectStep(f.db, { now: now + 120000, expire: async () => f.sqlite.exec("UPDATE ois_data_requests SET status='failed' WHERE id='left'") }), 'expired');
  assert.equal(await runNightCollectStep(f.db, { now: now + 180000 }), 'created');
  assert.ok(f.rows().some(item => item.id === nightId('2026-12-24', 'steam_status', 1)));
});

test('상태는 누구나 보고, 켜고 끄기는 최고관리자만 한다', async t => {
  const f = fixture(); t.after(f.close);
  assert.equal((await f.api('GET', '')).status, 401);
  const seen = await f.api('GET', '1001');
  assert.deepEqual([seen.status, seen.body.enabled, seen.body.canEdit, seen.body.days.length, seen.body.days[0].items.length], [200, false, false, 3, 8]);
  assert.equal((await f.api('POST', '1001', { enabled: true })).status, 403);
  assert.equal((await f.api('POST', '1002', { enabled: 'yes' })).status, 400);
  assert.equal((await f.api('GET', '1001')).body.enabled, false);
  const on = await f.api('POST', '1002', { enabled: true });
  assert.deepEqual([on.status, on.body.enabled, on.body.canEdit], [200, true, true]);
  assert.equal((await f.api('GET', '1001')).body.enabled, true);
  assert.equal((await f.api('POST', '1002', { enabled: false })).body.enabled, false);
  assert.equal(f.rows().length, 0, '켜고 끄는 것만으로 조회를 만들지 않는다');
});

test('회사 PC가 확인하면 자동 수집이 한 걸음 나아가고, 다음 확인 때 함께 내준다', async t => {
  const f = fixture(); t.after(f.close);
  await setNightEnabled(f.db, true, '1002', Date.now() - 60000);
  // 사흘 자료를 모두 받은 것으로 두고 그저께 Bed Ash만 비운다(시험하는 시각과 관계없이 같은 결과).
  const dates = nightDates(Date.now());
  f.done(dates, new Date().toISOString(), (type, date) => date === dates[1] && type === 'bed_ash_level');
  const poll = async () => {
    const waits = [];
    const response = await oisGet({ env: { DB: f.db, OIS_AGENT_KEY: 'agent-key' }, waitUntil: promise => waits.push(promise),
      request: new Request(`https://example.test/api/ois-data-requests?${new URLSearchParams({ action: 'next_lanes', oisRequestTypes: ALL.join(), excelRequestTypes: 'daily_data_excel' })}`,
        { headers: { 'X-OIS-Agent-Key': 'agent-key', 'X-OIS-Agent-Id': 'pc' } }) });
    const body = await response.json(); await Promise.all(waits); return body;
  };
  const first = await poll();
  assert.equal(first.items.ois, null);
  const made = f.rows().filter(item => item.requested_by_id === NIGHT_USER_ID);
  // 00:00~00:20에는 아직 만들지 않는다.
  const minute = new Date(Date.now() + 9 * 3600000).getUTCHours() * 60 + new Date().getUTCMinutes();
  if (minute < 20) { assert.equal(made.length, 0); return; }
  const second = (await poll()).items.ois;
  assert.ok(made.length >= 1 && made.every(item => item.request_type === second.requestType), JSON.stringify(made));
  assert.equal(second.requestedByName, '자동 수집');
});

test('Bed Ash와 혼소율은 같은 순간에 내주지 않는다(2026-12-18 06:52)', async t => {
  const f = fixture(); t.after(f.close);
  const now = Date.now();
  const claim = async () => {
    const query = new URLSearchParams({ action: 'next_lanes', morningOisConcurrency: '5', oisRequestTypes: ALL.join(), excelRequestTypes: 'cofiring_period,open_final_excel_folder' });
    const response = await oisGet({ env: { DB: f.db, OIS_AGENT_KEY: 'agent-key' },
      request: new Request(`https://example.test/api/ois-data-requests?${query}`, { headers: { 'X-OIS-Agent-Key': 'agent-key', 'X-OIS-Agent-Id': 'pc' } }) });
    const { items } = await response.json();
    return [items.ois?.id || null, items.excel?.id || null];
  };
  const finish = () => f.sqlite.exec("UPDATE ois_data_requests SET status='complete' WHERE status='processing'");
  f.insert('bed', 'bed_ash_level', '2026-12-17', 'pending', '1001', now - 2000);
  f.insert('cofiring', 'cofiring_period', '2026-12-17', 'pending', '1001', now - 1000);
  assert.deepEqual(await claim(), ['bed', null], '먼저 누른 Bed Ash부터');
  finish();
  assert.deepEqual(await claim(), [null, 'cofiring'], '끝난 뒤 혼소율');
  finish();
  // 미룬 줄에서는 겹치지 않는 다른 일을 찾아 놀리지 않는다.
  f.insert('bed2', 'bed_ash_level', '2026-12-16', 'pending', '1001', now - 1000);
  f.insert('cofiring2', 'cofiring_period', '2026-12-16', 'pending', '1001', now - 2000);
  f.insert('stock', 'limestone_stock', '2026-12-16', 'pending', '1001', now - 500);
  assert.deepEqual(await claim(), ['stock', 'cofiring2']);
  finish();
  assert.deepEqual(await claim(), ['bed2', null]);
  finish();
  f.insert('bed3', 'bed_ash_level', '2026-12-15', 'pending', '1001', now);
  f.insert('folder', 'open_final_excel_folder', '2026-12-15', 'pending', '1001', now);
  assert.deepEqual(await claim(), ['bed3', 'folder'], '숨김 Excel을 쓰지 않는 일은 함께');

  const pair = (first, second, who = '1001') => ({ ois: { request_type: 'bed_ash_level', requested_at: first, requested_by_id: who }, excel: { request_type: 'cofiring_period', requested_at: second } });
  const automatic = item => item.requested_by_id === NIGHT_USER_ID;
  assert.equal(hiddenExcelLaneToHold(pair('1', '2'), automatic), 'excel');
  assert.equal(hiddenExcelLaneToHold(pair('2', '1'), automatic), 'ois');
  assert.equal(hiddenExcelLaneToHold(pair('1', '2', NIGHT_USER_ID), automatic), 'ois', '자동 수집은 사람보다 뒤');
  assert.equal(hiddenExcelLaneToHold({ ois: null, excel: { request_type: 'cofiring_period' } }), '');
});

test('부재료 첫 조회가 응답을 못 받으면 한 번 더 한다', () => {
  const item = { request_type: 'auxiliary_materials', status: 'processing', error_message: '' };
  assert.equal(shouldRetryOnce(item, '1호기 부재료 LOG SHEET 응답을 받지 못했습니다.'), true);
  assert.equal(shouldRetryOnce(item, 'OIS LOG SHEET 조회 화면이 열리지 않았습니다.'), true);
  assert.equal(shouldRetryOnce(item, '페이지 주소가 막혀 있습니다.'), false);
});

test('화면 글자: 한 줄 요약, 칸, 안내', async t => {
  const f = fixture(); t.after(f.close);
  const read = async now => readNight(f.db, at(now));
  assert.equal(view.summary(await read('2026-12-25T09:00:00')).text, '새벽 자동 수집 꺼짐');
  await setNightEnabled(f.db, true, '1002', at('2026-12-24T20:00:00'));
  f.sqlite.prepare("UPDATE ois_night_collect_settings_v1 SET agent_seen_at=?").run(iso('2026-12-25T00:15:00'));
  const night = await read('2026-12-25T00:16:00');
  assert.deepEqual(view.summary(night), { text: '새벽 자동 수집 · 12/24 8개 중 0개 받음', tone: 'wait' });
  assert.deepEqual(view.cell('2026-12-24', night.days[0].items[0], true), { text: '00:20 예정', tone: 'wait' });
  assert.deepEqual(view.cell('2026-12-24', night.days[0].items[5], true), { text: '04:20 예정', tone: 'wait' });
  assert.deepEqual(view.cell('2026-12-24', { state: 'done', at: iso('2026-12-25T00:21:00'), auto: true }, true), { text: '00:21', tone: 'done' });
  assert.deepEqual(view.cell('2026-12-24', { state: 'done', at: iso('2026-12-27T08:05:00'), auto: false }, true), { text: '12/27 08:05', tone: 'user' });
  assert.deepEqual(view.cell('2026-12-24', { state: 'waiting', nextAt: iso('2026-12-25T00:26:00'), tries: 1, message: 'x' }, true), { text: '00:26 다시', tone: 'wait' });
  assert.deepEqual(view.cell('2026-12-24', { state: 'due' }, false), { text: '-', tone: 'none' });

  const lost = await read('2026-12-25T07:00:00');
  assert.equal(view.summary(lost).text, '새벽 자동 수집 · 회사 PC 연결 안 됨');
  assert.match(view.notes(lost)[0].text, /^회사 PC 연결이 12\/25 00:15부터 끊겼습니다\./);
  const failed = { ...night, days: [{ date: '2026-12-24', items: [{ key: 'silo', label: 'Silo Level', state: 'failed', tries: 4, message: '24시 값을 읽지 못했습니다.' }, { state: 'done', at: night.now, auto: true }] }] };
  assert.deepEqual(view.summary(failed), { text: '새벽 자동 수집 · 12/24 1개 못 받음', tone: 'fail' });
  assert.equal(view.notes(failed)[0].text, '12/24 Silo Level: 24시 값을 읽지 못했습니다. (4번 조회)');
  assert.equal(view.summary({ ...failed, days: [{ date: '2026-12-24', items: [failed.days[0].items[1], { state: 'skipped' }] }] }).text, '새벽 자동 수집 · 12/24 다 받음');
});
