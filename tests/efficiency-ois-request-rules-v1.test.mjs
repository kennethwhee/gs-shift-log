import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { onRequestGet, onRequestPost } from '../functions/api/ois-data-requests.js';
import { AUTO_RETRY_MARK, dayNotReadyMessage, fillSteamHalves, shouldRetryOnce } from '../functions/_shared/ois-request-rules-v1.js';

// OIS_REQUEST_RULES_V1 · SOLAR_DAY_ALIGN_V1: 효율팀 하루치 자료 조회 규칙(2026-12-25)
const TOKEN = 'user-token';
const kst = text => Date.parse(text + '+09:00');
const kstToday = () => new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
const addDays = (day, days) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);

function fixture() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`CREATE TABLE ois_data_requests (id TEXT PRIMARY KEY, request_type TEXT, target_date TEXT, status TEXT,
      requested_by_id TEXT, requested_by_name TEXT, requested_at TEXT, started_at TEXT, completed_at TEXT,
      agent_id TEXT, result_json TEXT, error_message TEXT, expires_at TEXT, updated_at TEXT);
    CREATE TABLE users (employee_no TEXT PRIMARY KEY, name TEXT, role TEXT, is_active INTEGER);
    CREATE TABLE shift_log_sessions (token_hash TEXT PRIMARY KEY, employee_no TEXT, expires_at TEXT, last_used_at TEXT);
    CREATE TABLE to_night_power_daily (target_date TEXT PRIMARY KEY, values_json TEXT, revision INTEGER);
    CREATE TABLE limestone_usage_batches (id TEXT PRIMARY KEY, start_date TEXT, end_date TEXT, total_days INTEGER, status TEXT,
      requested_by_id TEXT, requested_by_name TEXT, created_at TEXT, completed_at TEXT, updated_at TEXT, last_error TEXT);
    CREATE TABLE limestone_usage_batch_items (batch_id TEXT, usage_date TEXT, ois_request_id TEXT, created_at TEXT, PRIMARY KEY (batch_id, usage_date));`);
  sqlite.prepare('INSERT INTO users VALUES (?,?,?,?)').run('1001', '시험', 'user', 1);
  sqlite.prepare('INSERT INTO shift_log_sessions VALUES (?,?,?,?)').run(
    createHash('sha256').update(TOKEN).digest('hex'), '1001', new Date(Date.now() + 3600000).toISOString(), new Date().toISOString());
  const db = {
    prepare(sql) {
      return { values: [], bind(...values) { this.values = values; return this; },
        async first() { return sqlite.prepare(sql).get(...this.values) || null; },
        async all() { return { results: sqlite.prepare(sql).all(...this.values) }; },
        async run() { return { meta: { changes: Number(sqlite.prepare(sql).run(...this.values).changes) } }; } };
    },
    async batch(statements) { const out = []; for (const statement of statements) out.push(await statement.run()); return out; }
  };
  const env = { DB: db, OIS_AGENT_KEY: 'agent-key' };
  const userHeaders = { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' };
  const agentHeaders = { 'X-OIS-Agent-Key': 'agent-key', 'X-OIS-Agent-Id': 'company-pc', 'Content-Type': 'application/json' };
  const call = async (handler, url, init) => {
    const response = await handler({ request: new Request(`https://example.test/api/ois-data-requests${url}`, init), env });
    return { status: response.status, body: await response.json() };
  };
  const post = (headers, body) => call(onRequestPost, '', { method: 'POST', headers, body: JSON.stringify(body) });
  return {
    sqlite,
    user: body => post(userHeaders, body),
    agent: body => post(agentHeaders, body),
    get: params => call(onRequestGet, `?${new URLSearchParams(params)}`, { headers: userHeaders }),
    claim: () => call(onRequestGet, `?${new URLSearchParams({ action: 'next' })}`, { headers: agentHeaders }),
    row: id => sqlite.prepare('SELECT * FROM ois_data_requests WHERE id = ?').get(id),
    complete: (type, date, at, result) => sqlite.prepare(`INSERT INTO ois_data_requests VALUES (?,?,?,'complete','1001','시험',?,?,?,'pc',?,'',?,?)`)
      .run(`${type}-${date}-${at}`, type, date, at, at, at, JSON.stringify(result), at, at),
    close: () => sqlite.close()
  };
}

test('그날 자료는 다음 날 00:15부터 — 안내 문구', () => {
  const now = kst('2026-12-25T00:14:59');
  assert.equal(dayNotReadyMessage('2026-12-25', now), '오늘(12/25) 자료는 아직 없습니다. 하루치 값은 밤 12시가 지나야 나옵니다. 어제(12/24) 날짜로 조회해 주세요.');
  assert.match(dayNotReadyMessage('2026-12-26', now), /아직 오지 않은 날짜/);
  assert.match(dayNotReadyMessage('2026-12-24', now), /^어제\(12\/24\) 값은 보통 밤 12시 15분쯤 다 들어옵니다/);
  assert.equal(dayNotReadyMessage('2026-12-24', kst('2026-12-25T00:15:00')), '');
  assert.equal(dayNotReadyMessage('2026-12-23', now), '');
  assert.match(dayNotReadyMessage('2027-01-01', kst('2027-01-01T09:00:00')), /어제\(12\/31\) 날짜로/);
});

test('오늘 날짜는 OIS에 요청을 만들지 않고, 지난 날짜는 그대로 만든다', async t => {
  const f = fixture(); t.after(f.close);
  for (const requestType of ['limestone_stock', 'silo_level', 'steam_status', 'water_environment']) {
    const blocked = await f.user({ requestType, targetDate: kstToday(), forceRefresh: true });
    assert.equal(blocked.status, 400, requestType);
    assert.equal(blocked.body.code, 'OIS_DAY_NOT_READY');
    const created = await f.user({ requestType, targetDate: addDays(kstToday(), -2), forceRefresh: true });
    assert.equal(created.status, 201, JSON.stringify(created.body));
  }
  const batch = await f.user({ action: 'create_usage_batch', startDate: addDays(kstToday(), -3), endDate: kstToday() });
  assert.equal(batch.status, 400);
  assert.equal(batch.body.code, 'OIS_DAY_NOT_READY');
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) c FROM ois_data_requests').get().c, 4);
  // 시간별 자료는 당일도 그대로 조회한다.
  assert.equal((await f.user({ requestType: 'bed_ash_level', targetDate: kstToday(), forceRefresh: true })).status, 201);
});

test('화면이 잠깐 어긋난 실패는 한 번만 다시 대기시키고, 두 번째 실패는 실패로 끝낸다', async t => {
  const f = fixture(); t.after(f.close);
  const day = addDays(kstToday(), -2);
  const { body: { item } } = await f.user({ requestType: 'limestone_stock', targetDate: day, forceRefresh: true });
  const mark = () => f.sqlite.prepare("UPDATE ois_data_requests SET status='processing', started_at='x', agent_id='company-pc' WHERE id=?").run(item.id);
  mark();
  const first = await f.agent({ action: 'fail', requestId: item.id, errorMessage: 'LOG SHEET 메뉴 조회 실패: response.text: Protocol error (Network.getResponseBody): No resource with given identifier found' });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.retried, true);
  assert.equal(f.row(item.id).status, 'pending');
  assert.equal(f.row(item.id).started_at, null);
  assert.equal(f.row(item.id).agent_id, '');
  assert.ok(f.row(item.id).error_message.startsWith(AUTO_RETRY_MARK));
  assert.ok(Date.parse(f.row(item.id).expires_at) > Date.now() + 50 * 60000);
  mark();
  const second = await f.agent({ action: 'fail', requestId: item.id, errorMessage: 'Protocol error (Network.getResponseBody)' });
  assert.equal(second.body.retried, undefined);
  assert.equal(f.row(item.id).status, 'failed');
  assert.equal(f.row(item.id).error_message, 'Protocol error (Network.getResponseBody)');
});

test('값이 없어서 난 실패와 다른 자료는 다시 조회하지 않는다', () => {
  const row = (request_type, error_message = '') => ({ request_type, status: 'processing', error_message });
  assert.equal(shouldRetryOnce(row('auxiliary_materials'), 'response.text: Protocol error'), true);
  assert.equal(shouldRetryOnce(row('limestone_stock'), '2026-12-24 24시 재고값을 찾지 못했습니다.'), false);
  assert.equal(shouldRetryOnce(row('water_environment'), 'Protocol error'), false);
  assert.equal(shouldRetryOnce(row('limestone_stock', `${AUTO_RETRY_MARK} · x`), 'Protocol error'), false);
  assert.equal(shouldRetryOnce({ ...row('limestone_stock'), status: 'complete' }, 'Protocol error'), false);
  assert.equal(shouldRetryOnce(null, 'Protocol error'), false);
});

const production = { unitOneProduction: 6644.001, unitTwoProduction: 18.59, totalProduction: 6662.591, productionSource: 'LOG SHEET', productionCollectedAt: 'p', unitOne: { unit: 1 }, unitTwo: { unit: 2 }, productionComplete: true };
const sales = { steamSalesLowPressure: 557.2, steamSalesHighPressure: 50.2, steamSales: 607.4, averageSteamSales: 25.308, salesSource: '일별', salesCollectedAt: 's', salesComplete: true };
const none = { unitOneProduction: null, unitTwoProduction: null, totalProduction: null, unitOne: null, unitTwo: null, steamSalesLowPressure: null, steamSalesHighPressure: null, steamSales: null, averageSteamSales: null, salesRate: null, complete: false };

test('증기: 나중 조회에서 빠진 생산량을 앞선 완료 결과에서 이어 쓴다', () => {
  const later = { ...none, ...sales, productionComplete: false, productionError: 'OIS LOG SHEET 조회 화면이 열리지 않았습니다.', targetDate: '2026-12-14' };
  const earlier = { ...none, ...production, salesComplete: false, salesError: '행을 찾지 못했습니다.', targetDate: '2026-12-14' };
  const joined = fillSteamHalves(later, earlier);
  assert.equal(joined.totalProduction, 6662.591);
  assert.equal(joined.steamSales, 607.4);
  assert.equal(joined.complete, true);
  assert.equal(joined.salesRate, 9.117);
  assert.equal(joined.productionError, '');
  assert.deepEqual(joined.unitOne, { unit: 1 });
  assert.equal(fillSteamHalves(joined, { ...none, ...production, totalProduction: 1 }), joined, '다 찬 결과는 건드리지 않는다');
  const zero = fillSteamHalves({ ...none, ...sales, steamSalesHighPressure: 0, steamSales: 557.2 }, earlier);
  assert.equal(zero.steamSalesHighPressure, 0, '실제 0은 빈값이 아니다');
  assert.equal(fillSteamHalves(later, { ...none }), later, '앞선 결과에도 없으면 비워 둔다');
});

test('증기: 저장 이력 API가 같은 날짜의 두 결과를 합쳐 돌려준다', async t => {
  const f = fixture(); t.after(f.close);
  f.complete('steam_status', '2026-12-14', '2026-12-14T16:06:19Z', { ...none, ...production, targetDate: '2026-12-14' });
  f.complete('steam_status', '2026-12-14', '2026-12-15T22:26:04Z', { ...none, ...sales, targetDate: '2026-12-14' });
  f.complete('steam_status', '2026-12-15', '2026-12-15T16:06:19Z', { ...none, ...production, targetDate: '2026-12-15' });
  const { status, body } = await f.get({ action: 'completed_history', startDate: '2026-12-14', endDate: '2026-12-15' });
  assert.equal(status, 200, JSON.stringify(body));
  assert.equal(body.items.length, 2);
  const joined = body.items.find(item => item.targetDate === '2026-12-14').result;
  assert.deepEqual([joined.totalProduction, joined.steamSales, joined.complete], [6662.591, 607.4, true]);
  assert.equal(body.items.find(item => item.targetDate === '2026-12-15').result.steamSales, null, '다른 날짜 값은 가져오지 않는다');
});

test('태양광: 하루 밀려 저장된 값은 그 날짜로 돌려주지 않고, 저장 자료는 그대로 둔다', async t => {
  const f = fixture(); t.after(f.close);
  const to = (date, solarDailyGeneration) => f.sqlite.prepare('INSERT INTO to_night_power_daily VALUES (?,?,1)').run(date, JSON.stringify({ solarDailyGeneration }));
  to('2026-12-16', 80); to('2026-12-17', 77.7); to('2026-12-18', 171.4); to('2026-12-19', 210);
  const range = { action: 'morning_meeting_auto_history_overrides', startDate: '2026-12-17', endDate: '2026-12-19' };
  await f.get(range); // 표 준비
  const save = (targetDate, expectedRevision, values) => f.user({ action: 'save_morning_meeting_auto_history_override', targetDate, expectedRevision, values });
  assert.equal((await save('2026-12-18', 0, { powerSolar: 77.7, powerSolarMonthly: 2000, powerSolarYearly: 123000, smpMinimum: 60 })).status, 200);
  assert.equal((await save('2026-12-19', 0, { powerSolar: 210, powerSolarMonthly: 2381.4, powerSolarYearly: 123381.4 })).status, 200);

  const items = async params => Object.fromEntries((await f.get(params)).body.items.map(item => [item.targetDate, item.values]));
  let values = await items(range);
  assert.deepEqual(values['2026-12-18'], { smpMinimum: 60 }, '12-17 값인 태양광만 빼고 나머지는 그대로');
  assert.equal(values['2026-12-19'].powerSolar, 210);
  const history = await f.get({ action: 'completed_history', startDate: '2026-12-17', endDate: '2026-12-19' });
  assert.deepEqual(history.body.overrides.find(item => item.targetDate === '2026-12-18').values, { smpMinimum: 60 });
  const stored = () => JSON.parse(f.sqlite.prepare("SELECT values_json FROM morning_meeting_auto_history_overrides WHERE target_date='2026-12-18'").get().values_json);
  assert.equal(stored().powerSolar, 77.7, '저장된 줄은 지우지 않는다');

  // 다른 항목만 고치면 밀린 값(전날 확정 누적)은 남겨 두고, 태양광을 새로 저장하면 섞이지 않는다.
  await save('2026-12-18', 1, { smpMaximum: 90 });
  assert.equal(stored().powerSolarMonthly, 2000);
  const saved = await save('2026-12-18', 2, { powerSolar: 171.4 });
  assert.deepEqual(saved.body.item.values, { smpMinimum: 60, smpMaximum: 90, powerSolar: 171.4 });
  assert.deepEqual(stored(), { smpMinimum: 60, smpMaximum: 90, powerSolar: 171.4 });
});

test('석회석 기간 계산: 화면을 닫아 상태만 남은 지난 작업은 새로 계산한다', async t => {
  const f = fixture(); t.after(f.close);
  const range = { action: 'create_usage_batch', startDate: addDays(kstToday(), -3), endDate: addDays(kstToday(), -3) };
  const first = await f.user(range);
  assert.equal(first.status, 201, JSON.stringify(first.body));
  assert.equal((await f.user(range)).body.reused, true, '진행 중이면 그대로 이어 본다');
  f.sqlite.prepare("UPDATE ois_data_requests SET status='failed' WHERE request_type='limestone_stock'").run();
  const again = await f.user(range);
  assert.equal(again.status, 201);
  assert.equal(again.body.reused, false);
  assert.notEqual(again.body.batch.id, first.body.batch.id);
});
