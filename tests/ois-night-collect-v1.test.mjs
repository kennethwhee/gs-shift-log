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
const FIRST = MORNING.filter(type => type !== 'water_environment');   // 00:20에 만드는 네 가지. 수처리는 00:45
const ALL = [...MORNING, 'auxiliary_materials', 'bed_ash_level'];
const SMP = { smpMinimum: 95.12, smpMaximum: 113.4, smpWeightedAverage: 104.49 };
const WEATHER_TABLE = `CREATE TABLE morning_meeting_weather_forecasts (forecast_date TEXT NOT NULL, forecast_hour TEXT NOT NULL, location_code TEXT NOT NULL,
  forecast_time TEXT NOT NULL DEFAULT '', location TEXT NOT NULL DEFAULT '', place_name TEXT NOT NULL DEFAULT '', latitude REAL, longitude REAL,
  condition TEXT NOT NULL, source_condition TEXT NOT NULL DEFAULT '', temperature REAL NOT NULL, minimum_temperature REAL NOT NULL, maximum_temperature REAL NOT NULL,
  humidity REAL NOT NULL, unit_json TEXT NOT NULL DEFAULT '{}', source TEXT NOT NULL DEFAULT '', source_url TEXT NOT NULL DEFAULT '', collected_at TEXT NOT NULL,
  raw_item_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL, updated_at TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (forecast_date, forecast_hour, location_code));`;

/* 완료·실패 기록 한 줄. steam은 생산·판매가, 수처리는 원수 유입이 있는지 따로 적는다. */
const row = (request_type, target_date, when, extra = {}) => ({
  id: `${request_type}-${target_date}-${when}`, request_type, target_date, status: 'complete', requested_by_id: '1001',
  requested_at: iso(when), completed_at: iso(when), updated_at: iso(when), expires_at: iso(when), error_message: '',
  has_result: 1, has_production: 1, has_sales: 1, has_inflow: 1, ...extra
});
const everything = (date, when, extra) => ALL.map(type => row(type, date, when, extra));
const plan = (rows, now, extra = {}) => planNight({ rows, now: at(now), ...extra });
const wants = result => result.next && [result.next[0].date, ...result.next.map(item => item.type)];
const state = (result, key, index = 0) => result.days[index].items.find(entry => entry.item.key === key);
const older = [...everything('2026-12-23', '2026-12-24T01:00:00'), ...everything('2026-12-22', '2026-12-23T01:00:00')];

test('밤 12시 20분부터 어제 자료를 묶음 차례로 만든다. 수처리는 12시 45분', () => {
  assert.equal(plan(older, '2026-12-25T00:19:59').next, null);
  assert.equal(state(plan(older, '2026-12-25T00:19:59'), 'limestone').nextAt, iso('2026-12-25T00:20:00'));
  assert.deepEqual(wants(plan(older, '2026-12-25T00:20:00')), ['2026-12-24', ...FIRST]);
  const morning = FIRST.map(type => row(type, '2026-12-24', '2026-12-25T00:21:00', { has_sales: 0 }));
  assert.deepEqual(wants(plan([...older, ...morning], '2026-12-25T00:22:00')), ['2026-12-24', 'auxiliary_materials']);
  const two = [...older, ...morning, row('auxiliary_materials', '2026-12-24', '2026-12-25T00:22:30')];
  assert.deepEqual(wants(plan(two, '2026-12-25T00:23:00')), ['2026-12-24', 'bed_ash_level']);
  const rest = [...two, row('bed_ash_level', '2026-12-24', '2026-12-25T00:23:40')];
  const before = plan(rest, '2026-12-25T00:44:59');
  assert.deepEqual([before.next, state(before, 'water').state, state(before, 'water').nextAt], [null, 'waiting', iso('2026-12-25T00:45:00')]);
  assert.deepEqual(wants(plan(rest, '2026-12-25T00:45:00')), ['2026-12-24', 'water_environment']);
});

// 2026-12-26 00:20 운영: 원수 유입이 아직 안 올라온 때 받아 0(순수 사용 26)이 그대로 남았다. 전에도 00:15~00:36에 받으면 0인 날이 많았고 00:42부터는 없었다.
test('원수 유입이 0이면 아직 안 올라온 것으로 보고 다시 받는다', () => {
  const others = [...everything('2026-12-24', '2026-12-25T01:00:00'), ...everything('2026-12-23', '2026-12-24T01:00:00'),
    ...everything('2026-12-25', '2026-12-26T00:21:00', { requested_by_id: NIGHT_USER_ID }).filter(item => item.request_type !== 'water_environment')];
  const zero = (when, who = NIGHT_USER_ID) => row('water_environment', '2026-12-25', when, { requested_by_id: who, has_inflow: 0 });
  const run = (waters, now) => plan([...others, ...waters], now);

  // 운영에서 있었던 그대로: 00:20에 0을 받은 뒤 규칙이 바뀌면 아침에라도 바로 다시 받는다
  const morning = run([zero('2026-12-26T00:20:29')], '2026-12-26T07:30:00');
  assert.deepEqual([...wants(morning), morning.next[0].id], ['2026-12-25', 'water_environment', nightId('2026-12-25', 'water_environment', 2)]);

  // 직원이 00:30에 눌러 0을 받았어도 00:45에 다시 받고, 값이 들어온 것을 받았으면 그대로 둔다
  assert.equal(state(run([zero('2026-12-26T00:30:00', '1001')], '2026-12-26T00:31:00'), 'water').nextAt, iso('2026-12-26T00:45:00'));
  assert.deepEqual(wants(run([zero('2026-12-26T00:30:00', '1001')], '2026-12-26T00:45:00')), ['2026-12-25', 'water_environment']);
  assert.deepEqual([state(run([row('water_environment', '2026-12-25', '2026-12-26T00:25:00')], '2026-12-26T00:46:00'), 'water').state, run([row('water_environment', '2026-12-25', '2026-12-26T00:25:00')], '2026-12-26T00:46:00').next], ['done', null]);

  // 00:45에도 0이면 15분·1시간·3시간 뒤에 다시 보고 멈춘다
  const tries = ['2026-12-26T00:45:20', '2026-12-26T01:00:30', '2026-12-26T02:00:40', '2026-12-26T05:00:50'].map(when => zero(when));
  assert.deepEqual([run(tries.slice(0, 1), '2026-12-26T01:00:19').next, ...wants(run(tries.slice(0, 1), '2026-12-26T01:00:20'))], [null, '2026-12-25', 'water_environment']);
  const waiting = state(run(tries.slice(0, 1), '2026-12-26T00:50:00'), 'water');
  assert.deepEqual([waiting.message, view.cell('2026-12-25', waiting, true)], ['아직 OIS에 값이 없습니다.', { text: '01:00 다시', tone: 'wait' }]);
  assert.deepEqual([run(tries.slice(0, 2), '2026-12-26T02:00:29').next, ...wants(run(tries.slice(0, 2), '2026-12-26T02:00:30'))], [null, '2026-12-25', 'water_environment']);
  const last = run(tries, '2026-12-26T12:00:00');
  assert.deepEqual([last.next, state(last, 'water').state, state(last, 'water').message], [null, 'failed', '아직 OIS에 값이 없습니다.']);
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
  assert.equal(types.length, 9);
  const ids = ['2026-12-24', '2026-12-25'].flatMap(date => types.flatMap(type => [1, 2, 11].map(count => nightId(date, type, count))));
  assert.equal(new Set(ids).size, 2 * 9 * 3);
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
  const first = [...older, ...down(FIRST, '2026-12-25T00:20:10')];
  // Bed Ash는 DataPARC에서 읽으니 그대로 받고, OIS 자료(부재료 포함)는 쉰다
  assert.deepEqual(wants(plan(first, '2026-12-25T00:21:00')), ['2026-12-24', 'bed_ash_level']);
  assert.equal(plan([...first, bed], '2026-12-25T01:20:00').next, null);
  assert.equal(state(plan([...first, bed], '2026-12-25T00:30:00'), 'auxiliary').nextAt, iso('2026-12-25T01:20:10'));
  assert.deepEqual(wants(plan([...first, bed], '2026-12-25T01:20:10')), ['2026-12-24', ...MORNING]);
  const third = [...first, bed, ...down(MORNING, '2026-12-25T01:20:20'), ...down(MORNING, '2026-12-25T02:20:30')];
  assert.deepEqual(wants(plan(third, '2026-12-25T03:20:30')), ['2026-12-24', 'water_environment']);
  // 하나가 성공하면 살아난 것 — 세 시간을 기다리지 않는다
  assert.deepEqual(wants(plan([...third, row('water_environment', '2026-12-24', '2026-12-25T03:20:40', { requested_by_id: NIGHT_USER_ID })], '2026-12-25T03:21:30')), ['2026-12-24', ...FIRST]);
  // 같은 묶음에서 하나라도 성공했으면 통째로 안 되는 것이 아니다
  const partly = [...older, ...down(FIRST.slice(0, 3), '2026-12-25T00:20:10'), row('steam_status', '2026-12-24', '2026-12-25T00:20:10', { requested_by_id: NIGHT_USER_ID, has_sales: 0 })];
  assert.deepEqual(wants(plan(partly, '2026-12-25T00:21:00')), ['2026-12-24', 'auxiliary_materials']);
  // 회사 PC가 꺼져 시간이 지난 것은 OIS 탓이 아니다
  const pcOff = first.map(item => item.status === 'failed' ? { ...item, error_message: 'OIS 연동 프로그램의 응답 시간이 초과되었습니다.' } : item);
  assert.deepEqual(wants(plan(pcOff, '2026-12-25T00:25:10')), ['2026-12-24', ...FIRST]);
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
  assert.deepEqual(wants(kept), ['2026-12-24', ...FIRST.filter(type => type !== 'limestone_stock')]);
});

function fixture() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`CREATE TABLE ois_data_requests (id TEXT PRIMARY KEY, request_type TEXT, target_date TEXT, status TEXT,
      requested_by_id TEXT, requested_by_name TEXT, requested_at TEXT, started_at TEXT, completed_at TEXT,
      agent_id TEXT, result_json TEXT, error_message TEXT, expires_at TEXT, updated_at TEXT);
    CREATE TABLE users (employee_no TEXT PRIMARY KEY, name TEXT, role TEXT, is_active INTEGER);
    CREATE TABLE employees (employee_no TEXT PRIMARY KEY, default_role TEXT);
    CREATE TABLE shift_log_sessions (token_hash TEXT PRIMARY KEY, employee_no TEXT, expires_at TEXT);
    CREATE TABLE morning_meeting_auto_history_overrides (target_date TEXT PRIMARY KEY, values_json TEXT NOT NULL DEFAULT '{}',
      created_by_id TEXT NOT NULL DEFAULT '', created_by_name TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL,
      updated_by_id TEXT NOT NULL DEFAULT '', updated_by_name TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1, reset_active INTEGER NOT NULL DEFAULT 0);${WEATHER_TABLE}`);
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
        JSON.stringify({ rawWaterInflow: 5910, unitOneProduction: 1, unitTwoProduction: 1, totalProduction: 2, steamSalesLowPressure: 1, steamSalesHighPressure: 1, steamSales: 2 }), when, when);
    }
  };
  /* 자동수치 기록 한 줄과 회의일 날씨 한 줄. 그 시험이 아니면 모두 받아 둔 것으로 하고 시작한다(시험이 바깥에 접속하지 않게). */
  const history = (date, values, extra = {}) => sqlite.prepare(`INSERT OR REPLACE INTO morning_meeting_auto_history_overrides
      (target_date, values_json, created_by_id, created_at, updated_by_id, updated_at, revision, reset_active) VALUES (?,?,'1001','2026-12-01T00:00:00Z','1001','2026-12-01T00:00:00Z',?,?)`)
    .run(date, JSON.stringify(values), extra.revision ?? 1, extra.reset ? 1 : 0);
  const weather = (date, temperature = 1, collectedAt = iso(date + 'T00:16:00')) => sqlite.prepare(`INSERT OR REPLACE INTO morning_meeting_weather_forecasts
      (forecast_date, forecast_hour, location_code, condition, temperature, minimum_temperature, maximum_temperature, humidity, collected_at, created_at, updated_at)
      VALUES (?, '09:00', '4165034000', '맑음', ?, -3, 3, 55, ?, ?, ?)`).run(date, temperature, collectedAt, collectedAt, collectedAt);
  for (const start of ['2026-12-15', kstDate(Date.now() - 10 * 86400000)]) for (let day = 0; day < 20; day += 1) {
    const date = kstDate(at(start + 'T12:00:00') + day * 86400000);
    history(date, SMP);
    weather(date);
  }
  const smpOf = date => sqlite.prepare('SELECT * FROM morning_meeting_auto_history_overrides WHERE target_date = ?').get(date);
  const weatherOf = date => sqlite.prepare('SELECT * FROM morning_meeting_weather_forecasts WHERE forecast_date = ?').get(date);
  return { sqlite, db, connect, insert, done, api, history, smpOf, weather, weatherOf, rows: () => sqlite.prepare('SELECT * FROM ois_data_requests ORDER BY requested_at, id').all(), close: () => sqlite.close() };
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
    FIRST.map(type => [type, '2026-12-24', 'pending', NIGHT_USER_ID, '자동 수집']).sort());
  // 다른 곳에서 같은 때 살펴도 겹쳐 만들지 않는다
  assert.equal(await runNightCollectStep(f.connect(), { now: now + 60000 }), 'running');
  assert.equal(await runNightCollectStep(f.db, { now: now + 120000 }), 'running');
  assert.equal(f.rows().length, 4);
  await setNightEnabled(f.db, false, '1002', now);
  assert.equal(await runNightCollectStep(f.db, { now: now + 180000 }), 'off');
});

test('수처리 결과의 원수 유입이 0이거나 비어 있으면 다시 만들고, 값이 있으면 만들지 않는다', async t => {
  for (const [inflow, made] of [[0, 'created'], [null, 'created'], ['0', 'created'], [5910, 'idle'], [2761.5, 'idle']]) {
    const f = fixture(); t.after(f.close);
    const now = at('2026-12-25T00:45:05');
    await setNightEnabled(f.db, true, '1002', at('2026-12-24T20:00:00'));
    f.done(nightDates(now), iso('2026-12-25T00:21:00'), () => false);
    f.sqlite.prepare("UPDATE ois_data_requests SET result_json = json_set(result_json, '$.rawWaterInflow', ?, '$.pureWaterUsage', 26) WHERE request_type = 'water_environment' AND target_date = '2026-12-24'").run(inflow);
    assert.equal(await runNightCollectStep(f.db, { now }), made, `원수 유입 ${inflow}`);
    assert.deepEqual(f.rows().filter(item => item.status === 'pending').map(item => [item.request_type, item.target_date]), made === 'created' ? [['water_environment', '2026-12-24']] : []);
  }
});

test('두 곳이 똑같은 순간에 만들려 해도 한 번만 들어간다', async t => {
  const f = fixture(); t.after(f.close);
  const now = at('2026-12-25T00:20:05');
  await setNightEnabled(f.db, true, '1002', now - 60000);
  const done = await Promise.all([f.connect(), f.connect(), f.connect()].map(db => runNightCollectStep(db, { now })));
  assert.ok(done.includes('created'), done.join());
  assert.equal(f.rows().length, 4);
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

/* ---- 전력단가 ---- */
const price = date => ({ sourceDate: date, minimum: 95.12, maximum: 113.4, weightedAverage: 104.49, source: '한국전력거래소 EPSIS' });
/* 전력단가만 남은 밤. asked에는 전력거래소에 물어본 날짜가 쌓인다. */
async function smpNight(f, now) {
  await setNightEnabled(f.db, true, '1002', at('2026-12-24T20:00:00'));
  f.done(nightDates(now), iso('2026-12-25T01:00:00'), () => false);
  f.sqlite.exec("DELETE FROM morning_meeting_auto_history_overrides WHERE target_date = '2026-12-24'");
  const asked = [];
  const step = (minutes, answer = price, db = f.db) => runNightCollectStep(db, { now: now + minutes * 60000, read: { smp_price: async date => { asked.push(date); return answer(date); } } });
  const smp = async minutes => (await readNight(f.db, now + minutes * 60000)).days[0].items.find(entry => entry.key === 'smp');
  return { asked, step, smp, logs: () => f.rows().filter(row => row.request_type === 'smp_price') };
}

test('전력단가는 서버가 바로 받아 자동수치 기록의 그 날짜 줄에 넣는다(값은 다음 날 단가)', async t => {
  const f = fixture(); t.after(f.close);
  const { asked, step, smp, logs } = await smpNight(f, at('2026-12-25T09:00:00'));
  await step(0);
  assert.deepEqual(asked, ['2026-12-25']);
  const saved = f.smpOf('2026-12-24');
  assert.deepEqual([JSON.parse(saved.values_json), saved.revision, saved.created_by_id, saved.updated_by_name], [SMP, 1, NIGHT_USER_ID, '자동 수집']);
  const [log] = logs();
  assert.deepEqual([log.id, log.target_date, log.status, log.agent_id, JSON.parse(log.result_json).smpDate], [nightId('2026-12-24', 'smp_price', 1), '2026-12-24', 'complete', 'server', '2026-12-25']);
  const done = await smp(1);
  assert.deepEqual([done.state, done.auto, done.at], ['done', true, iso('2026-12-25T09:00:00')]);
  assert.equal(await step(1), 'idle');
  assert.equal(asked.length, 1, '받은 뒤에는 다시 묻지 않는다');
});

test('태양광이 먼저 저장된 줄에는 전력단가만 더한다. 두 곳에서 같은 때 돌아도 한 번만 바뀐다', async t => {
  const f = fixture(); t.after(f.close);
  const now = at('2026-12-25T09:00:00');
  const { asked, step, logs } = await smpNight(f, now);
  f.history('2026-12-24', { powerSolar: 223.4, powerSolarMonthly: 3091, smpNote: null }, { revision: 3 });
  await Promise.all([step(0), step(0, price, f.connect())]);
  assert.equal(asked.length, 2);
  assert.deepEqual([JSON.parse(f.smpOf('2026-12-24').values_json), f.smpOf('2026-12-24').revision, logs().length], [{ powerSolar: 223.4, powerSolarMonthly: 3091, smpNote: null, ...SMP }, 4, 1]);
});

test('사람이 넣었거나 지운 전력단가, 비워 둔 날은 건드리지 않는다', async t => {
  const f = fixture(); t.after(f.close);
  const { asked, step, smp } = await smpNight(f, at('2026-12-25T09:00:00'));
  for (const [values, extra, state] of [
    [{ smpMinimum: 90, smpMaximum: 120, smpWeightedAverage: 100 }, {}, 'done'],
    [{ smpMinimum: null, smpMaximum: null, smpWeightedAverage: null }, {}, 'done'],
    [{}, { reset: true }, 'skipped']]) {
    f.history('2026-12-24', values, { ...extra, revision: 5 });
    assert.equal((await smp(0)).state, state);
    assert.equal(await step(0, price, f.connect()), 'idle');
    assert.deepEqual([asked.length, JSON.parse(f.smpOf('2026-12-24').values_json), f.smpOf('2026-12-24').revision], [0, values, 5]);
  }
  // 받아 오는 사이에 사람이 먼저 저장했으면 그 값이 남는다
  f.sqlite.exec("DELETE FROM morning_meeting_auto_history_overrides WHERE target_date = '2026-12-24'");
  await step(30, date => { f.history('2026-12-24', { smpMinimum: 90, smpMaximum: 120, smpWeightedAverage: 100 }); return price(date); });
  assert.deepEqual([asked.length, JSON.parse(f.smpOf('2026-12-24').values_json).smpMaximum], [1, 120]);
});

test('전력단가가 아직 없거나 전력거래소가 답하지 않으면 간격을 두고 다시 묻는다', async t => {
  const f = fixture(); t.after(f.close);
  const { asked, step, smp, logs } = await smpNight(f, at('2026-12-25T09:00:00'));
  await step(0, () => null);
  const waiting = await smp(1);
  assert.deepEqual([waiting.state, waiting.nextAt, waiting.message], ['waiting', iso('2026-12-25T09:05:00'), '12/25 단가가 아직 올라오지 않았습니다.']);
  assert.equal(f.smpOf('2026-12-24'), undefined);
  assert.equal(await step(4), 'idle');
  assert.equal(asked.length, 1);
  await step(5, () => { throw new Error('EPSIS 화면 응답 오류 (503)'); });
  assert.deepEqual([(await smp(6)).message, (await smp(6)).nextAt], ['전력거래소에서 받지 못했습니다. (EPSIS 화면 응답 오류 (503))', iso('2026-12-25T10:05:00')]);
  await step(65);
  assert.deepEqual([(await smp(66)).state, logs().map(row => row.status)], ['done', ['failed', 'failed', 'complete']]);

  // 답이 오지 않으면 20초에 끊는다
  f.sqlite.exec("DELETE FROM ois_data_requests WHERE request_type = 'smp_price'; DELETE FROM morning_meeting_auto_history_overrides WHERE target_date = '2026-12-24'");
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const hung = step(90, () => new Promise(() => {}));
  for (let turn = 0; turn < 50; turn += 1) await Promise.resolve();
  t.mock.timers.tick(20000);
  await hung;
  assert.match((await smp(91)).message, /응답 시간 초과/);
});

test('전력단가는 회사 PC 일을 기다리지 않고, 못 받아도 회사 PC 조회에 영향을 주지 않는다', async t => {
  const f = fixture(); t.after(f.close);
  const now = at('2026-12-25T00:20:05');
  const { asked, step } = await smpNight(f, now);
  f.sqlite.exec("DELETE FROM ois_data_requests WHERE target_date = '2026-12-24'");
  assert.equal(await step(0, () => { throw new Error('막힘'); }), 'created');
  assert.deepEqual([asked.length, f.rows().filter(row => row.status === 'pending').length], [1, 4]);
  assert.equal(await step(5), 'running');
  assert.equal(f.smpOf('2026-12-24').updated_by_id, NIGHT_USER_ID, '회사 PC가 조회하는 동안에도 받는다');

  const failed = when => row('smp_price', '2026-12-24', when, { status: 'failed', requested_by_id: NIGHT_USER_ID, has_result: 0, error_message: '막힘' });
  const rows = [...older, ...['2026-12-25T00:20:05', '2026-12-25T00:25:10', '2026-12-25T01:25:10'].map(failed)];
  assert.deepEqual(wants(plan(rows, '2026-12-25T01:26:00')), ['2026-12-24', ...MORNING], '전력단가가 세 번 실패해도 OIS가 안 되는 것으로 보지 않는다');
});

/* ---- 신북 날씨 ---- 날씨누리 응답(rawDailyItems)을 흉내 내어 진짜 읽기·저장 코드를 그대로 지나가게 한다. */
const hours = (first, last = 24) => Array.from({ length: last - first + 1 }, (_, index) => ({ time: `${String((first + index) % 24).padStart(2, '0')}시`, weatherText: '맑음', temp: String(first + index - 20), reh: '55' }));
const forecastPage = days => `<script>const rawDailyItems = ${JSON.stringify(days.map(([date, items]) => ({ date, items, tmnText: '-15℃', tmxText: '-7℃' })))};</script>`;
/* 날씨만 남은 밤. asked에는 기상청에 물어본 주소가 쌓인다. */
async function weatherNight(t, f, now, answer = () => forecastPage([['2026-12-25', hours(1)], ['2026-12-26', hours(1)]])) {
  await setNightEnabled(f.db, true, '1002', at('2026-12-24T20:00:00'));
  f.done(nightDates(now), iso('2026-12-25T00:16:00'), () => false);
  f.sqlite.exec("DELETE FROM morning_meeting_weather_forecasts WHERE forecast_date = '2026-12-25'");
  const asked = [];
  const site = { answer };
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(new URL(url).host, 'www.weather.go.kr');
    asked.push(String(url));
    const body = site.answer();
    return body instanceof Response ? body : new Response(body);
  });
  const step = (minutes, db = f.db) => runNightCollectStep(db, { now: now + minutes * 60000 });
  const weather = async minutes => (await readNight(f.db, now + minutes * 60000)).days[0].items.find(entry => entry.key === 'weather');
  return { asked, site, step, weather, logs: () => f.rows().filter(row => row.request_type === 'weather_forecast') };
}

test('신북 날씨는 서버가 바로 받아 회의일(다음 날) 날씨로 저장한다', async t => {
  const f = fixture(); t.after(f.close);
  f.sqlite.exec('DROP TABLE morning_meeting_weather_forecasts'); f.sqlite.exec(WEATHER_TABLE);
  const { asked, step, weather, logs } = await weatherNight(t, f, at('2026-12-25T00:20:05'));
  await step(0);
  assert.equal(asked.length, 1);
  const saved = f.weatherOf('2026-12-25');
  assert.deepEqual([saved.forecast_hour, saved.forecast_time, saved.location, saved.condition, saved.temperature, saved.minimum_temperature, saved.maximum_temperature, saved.humidity, saved.revision],
    ['09:00', '2026-12-25T09:00:00+09:00', '경기 포천시 신북면', '맑음', -11, -15, -7, 55, 1]);
  const [log] = logs();
  assert.deepEqual([log.id, log.target_date, log.status, log.agent_id, JSON.parse(log.result_json).weatherDate, JSON.parse(log.result_json).temperature],
    [nightId('2026-12-24', 'weather_forecast', 1), '2026-12-24', 'complete', 'server', '2026-12-25', -11]);
  const done = await weather(1);
  assert.deepEqual([done.state, done.auto, done.at], ['done', true, iso('2026-12-25T00:20:05')]);
  assert.equal(await step(1), 'idle');
  assert.equal(asked.length, 1, '받은 뒤에는 다시 묻지 않는다');
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM morning_meeting_weather_forecasts').get().n, 1, '지난 날의 날씨는 지어내지 않는다');
});

test('직원이 그날 받은 날씨와 비워 둔 날은 그대로 둔다', async t => {
  const f = fixture(); t.after(f.close);
  const { asked, step, weather } = await weatherNight(t, f, at('2026-12-25T00:20:05'));
  f.weather('2026-12-25', 7, iso('2026-12-25T00:11:00'));
  assert.deepEqual([(await weather(0)).state, (await weather(0)).auto, view.cell('2026-12-24', await weather(0), true)], ['done', false, { text: '00:11', tone: 'user' }]);
  assert.equal(await step(0), 'idle');
  assert.deepEqual([asked.length, f.weatherOf('2026-12-25').temperature, f.weatherOf('2026-12-25').revision], [0, 7, 1]);
  f.sqlite.exec("DELETE FROM morning_meeting_weather_forecasts WHERE forecast_date = '2026-12-25'");
  f.history('2026-12-24', {}, { reset: true });
  assert.equal((await weather(10)).state, 'skipped');
  assert.equal(await step(10), 'idle');
  assert.equal(asked.length, 0);
});

test('전날 미리 받아 둔 날씨는 밤에 새 예보로 바꾸고, 못 받으면 있던 것을 쓴다', async t => {
  const f = fixture(); t.after(f.close);
  const { asked, site, step, weather } = await weatherNight(t, f, at('2026-12-25T00:20:05'), () => new Response('', { status: 503 }));
  f.weather('2026-12-25', 7, iso('2026-12-24T20:30:00'));
  f.weather('2026-12-24', 5, iso('2026-12-23T20:30:00'));
  assert.deepEqual([(await weather(-5)).state, (await weather(-5)).nextAt], ['waiting', iso('2026-12-25T00:20:00')]);
  for (const minutes of [0, 5, 65, 245]) await step(minutes, f.connect());
  assert.deepEqual([asked.length, await weather(246), f.weatherOf('2026-12-25').temperature],
    [4, { key: 'weather', label: '신북 날씨', state: 'done', at: iso('2026-12-24T20:30:00'), auto: false }, 7]);
  // 지난 날의 것은 언제 받았든 그대로 둔다
  assert.equal((await readNight(f.db, at('2026-12-25T00:25:00'))).days[1].items.find(entry => entry.key === 'weather').at, iso('2026-12-23T20:30:00'));

  f.sqlite.exec("DELETE FROM ois_data_requests WHERE request_type = 'weather_forecast'");
  site.answer = () => forecastPage([['2026-12-25', hours(1)]]);
  await step(300, f.connect());
  assert.deepEqual([asked.length, f.weatherOf('2026-12-25').temperature, f.weatherOf('2026-12-25').revision, (await weather(301)).auto], [5, -11, 2, true]);
});

test('기상청이 답하지 않으면 간격을 두고 다시 묻고, 회사 PC 조회에는 영향을 주지 않는다', async t => {
  const f = fixture(); t.after(f.close);
  const now = at('2026-12-25T00:20:05');
  const { asked, site, step, weather, logs } = await weatherNight(t, f, now, () => new Response('', { status: 503 }));
  f.sqlite.exec("DELETE FROM ois_data_requests WHERE target_date = '2026-12-24'");
  assert.equal(await step(0), 'created', '회사 PC가 할 일은 그대로 만든다');
  assert.deepEqual([(await weather(1)).state, (await weather(1)).nextAt, (await weather(1)).message], ['waiting', iso('2026-12-25T00:25:05'), '기상청에서 받지 못했습니다. (날씨누리 응답 오류 (503))']);
  site.answer = () => '<html></html>';
  await step(5);
  // 그 뒤에 OIS 조회가 성공해도 날씨는 제 간격을 지킨다
  f.sqlite.prepare("UPDATE ois_data_requests SET status = 'complete', requested_at = ?, completed_at = ?, result_json = '{}' WHERE status = 'pending'").run(iso('2026-12-25T00:26:00'), iso('2026-12-25T00:27:00'));
  assert.deepEqual([asked.length, (await weather(31)).message, (await weather(31)).nextAt], [2, '12/25 오전 날씨를 찾지 못했습니다.', iso('2026-12-25T01:25:05')]);
  site.answer = () => forecastPage([['2026-12-25', hours(2)]]);
  await step(65);
  assert.deepEqual([(await weather(66)).state, logs().map(row => row.status), f.weatherOf('2026-12-25').temperature], ['done', ['failed', 'failed', 'complete'], -11]);

  const failed = when => row('weather_forecast', '2026-12-24', when, { status: 'failed', requested_by_id: NIGHT_USER_ID, has_result: 0, error_message: '막힘' });
  const rows = [...older, ...['2026-12-25T00:20:05', '2026-12-25T00:25:10', '2026-12-25T01:25:10'].map(failed)];
  assert.deepEqual(wants(plan(rows, '2026-12-25T01:26:00')), ['2026-12-24', ...MORNING], '날씨가 세 번 실패해도 OIS가 안 되는 것으로 보지 않는다');
});

test('전력단가와 날씨는 한 걸음에 하나씩 받는다', async t => {
  const f = fixture(); t.after(f.close);
  const now = at('2026-12-25T00:20:05');
  const { asked, logs } = await weatherNight(t, f, now);
  f.sqlite.exec("DELETE FROM morning_meeting_auto_history_overrides WHERE target_date = '2026-12-24'");
  const step = minutes => runNightCollectStep(f.db, { now: now + minutes * 60000, read: { smp_price: async date => price(date) } });
  await step(0);
  assert.deepEqual([JSON.parse(f.smpOf('2026-12-24').values_json), asked.length], [SMP, 0]);
  await step(1);
  assert.deepEqual([logs().length, asked.length, f.weatherOf('2026-12-25').condition], [1, 1, '맑음']);
  assert.equal(await step(2), 'idle');
});

test('날씨는 회의일 낮 12시까지만 받는다', async t => {
  const f = fixture(); t.after(f.close);
  // 회사 PC가 11시 50분에 켜졌다: 09시가 지났으므로 12시 예보를 받고 그 시각을 남긴다
  const { asked, site, step, weather } = await weatherNight(t, f, at('2026-12-25T11:50:00'), () => forecastPage([['2026-12-25', hours(12)]]));
  await step(0);
  assert.deepEqual([asked.length, f.weatherOf('2026-12-25').forecast_time], [1, '2026-12-25T12:00:00+09:00']);

  // 12시가 지나 켜졌으면 묻지 않는다. 지난 날도 마찬가지다
  f.sqlite.exec("DELETE FROM morning_meeting_weather_forecasts; DELETE FROM ois_data_requests WHERE request_type = 'weather_forecast'");
  assert.equal(await step(10), 'idle');
  assert.deepEqual([asked.length, (await weather(10)).state, (await weather(10)).message], [1, 'missed', '낮 12시가 지나 받을 수 없습니다.']);
  assert.deepEqual((await readNight(f.db, at('2026-12-25T09:00:00'))).days.map(day => day.items.find(entry => entry.key === 'weather').state), ['due', 'missed', 'missed']);

  // 오전에 해 보다 못 받은 날은 이유가 남고, 12시를 넘길 다음 번은 기다리지 않는다
  site.answer = () => { throw new Error('막힘'); };
  const early = minutes => runNightCollectStep(f.connect(), { now: at('2026-12-25T11:30:00') + minutes * 60000 });
  await early(0);
  assert.equal((await weather(-19)).state, 'waiting');
  await early(5);
  for (const minutes of [-14, 10]) assert.deepEqual([(await weather(minutes)).state, (await weather(minutes)).tries, (await weather(minutes)).message], ['failed', 2, '기상청에서 받지 못했습니다. (막힘)']);
});

test('상태는 누구나 보고, 켜고 끄기는 최고관리자만 한다', async t => {
  const f = fixture(); t.after(f.close);
  assert.equal((await f.api('GET', '')).status, 401);
  const seen = await f.api('GET', '1001');
  assert.deepEqual([seen.status, seen.body.enabled, seen.body.canEdit, seen.body.days.length, seen.body.days[0].items.length], [200, false, false, 3, 10]);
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
  f.sqlite.exec('DELETE FROM morning_meeting_auto_history_overrides; DELETE FROM morning_meeting_weather_forecasts');
  const night = await read('2026-12-25T00:16:00');
  const item = key => night.days[0].items.find(entry => entry.key === key);
  assert.deepEqual(night.days[0].items.map(entry => entry.label), ['수처리', '석회석', 'Gear / Pinion', 'Silo Level', '전력단가', '신북 날씨', '증기 생산', '증기 판매', '부재료', 'Bed Ash']);
  assert.deepEqual(view.summary(night), { text: '새벽 자동 수집 · 12/24 10개 중 0개 받음', tone: 'wait' });
  assert.deepEqual(view.cell('2026-12-24', item('water'), true), { text: '00:45 예정', tone: 'wait' });
  assert.deepEqual(view.cell('2026-12-24', item('limestone'), true), { text: '00:20 예정', tone: 'wait' });
  assert.deepEqual(view.cell('2026-12-24', item('smp'), true), { text: '00:20 예정', tone: 'wait' });
  assert.deepEqual(view.cell('2026-12-24', item('weather'), true), { text: '00:20 예정', tone: 'wait' });
  // 지난 날씨는 받을 수 없다: 흐린 글씨로만 적고 안내 줄은 붙이지 않는다
  const past = night.days[1].items.find(entry => entry.key === 'weather');
  assert.deepEqual([past.state, view.cell('2026-12-23', past, true), view.cell('2026-12-23', past, false).text], ['missed', { text: '못 받음', tone: 'none' }, '-']);
  assert.deepEqual(view.notes(night), []);
  assert.deepEqual(view.cell('2026-12-24', item('steamSales'), true), { text: '04:20 예정', tone: 'wait' });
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
  // 회사 PC가 오전 내내 꺼져 있던 날의 날씨
  const noon = { ...night, now: iso('2026-12-25T00:20:00'), days: [{ date: '2026-12-24', items: [{ key: 'weather', label: '신북 날씨', state: 'missed', message: '낮 12시가 지나 받을 수 없습니다.' }, failed.days[0].items[1]] }] };
  assert.deepEqual([view.summary(noon), view.notes(noon).map(line => line.text)], [{ text: '새벽 자동 수집 · 12/24 1개 못 받음', tone: 'fail' }, ['12/24 신북 날씨: 낮 12시가 지나 받을 수 없습니다.']]);
});
