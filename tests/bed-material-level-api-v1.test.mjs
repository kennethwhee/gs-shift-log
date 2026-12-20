import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { onRequestGet, onRequestPost } from '../functions/api/ois-data-requests.js';

// BED_MATERIAL_AUTO_V1: 유동사 입고 계획의 Bed Material 재고(B/M M/U BIN WEIGHT 1시간 값) 요청.
// 화면이 날짜별로 요청 → 회사 PC Agent가 OIS 1시간 값을 보냄 → 서버가 TAG·시각·값 범위를 확인해 저장.
const TOKEN = 'user-token';
const TAGS = { 1: '103HDB01CW201XQ01', 2: '203HDB01CW201XQ01' };
const kstToday = () => new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
const addDays = (day, days) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);

function fixture() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`CREATE TABLE ois_data_requests (id TEXT PRIMARY KEY, request_type TEXT, target_date TEXT, status TEXT,
      requested_by_id TEXT, requested_by_name TEXT, requested_at TEXT, started_at TEXT, completed_at TEXT,
      agent_id TEXT, result_json TEXT, error_message TEXT, expires_at TEXT, updated_at TEXT);
    CREATE TABLE users (employee_no TEXT PRIMARY KEY, name TEXT, role TEXT, is_active INTEGER);
    CREATE TABLE shift_log_sessions (token_hash TEXT PRIMARY KEY, employee_no TEXT, expires_at TEXT, last_used_at TEXT);`);
  sqlite.prepare('INSERT INTO users VALUES (?,?,?,?)').run('1001', '이휘근', 'user', 1);
  sqlite.prepare('INSERT INTO shift_log_sessions VALUES (?,?,?,?)').run(
    createHash('sha256').update(TOKEN).digest('hex'), '1001', new Date(Date.now() + 3600000).toISOString(), new Date().toISOString());
  const db = {
    prepare(sql) {
      return { values: [], bind(...values) { this.values = values; return this; },
        async first() { return sqlite.prepare(sql).get(...this.values) || null; },
        async all() { return { results: sqlite.prepare(sql).all(...this.values) }; },
        async run() { return { meta: { changes: Number(sqlite.prepare(sql).run(...this.values).changes) } }; } };
    },
    async batch(statements) { return await Promise.all(statements.map(statement => statement.run())); }
  };
  const env = { DB: db, OIS_AGENT_KEY: 'agent-key' };
  const userHeaders = { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' };
  const agentHeaders = { 'X-OIS-Agent-Key': 'agent-key', 'X-OIS-Agent-Id': 'company-pc', 'Content-Type': 'application/json' };
  const call = async (handler, url, init) => {
    const response = await handler({ request: new Request(`https://example.test/api/ois-data-requests${url}`, init), env });
    return { status: response.status, body: await response.json() };
  };
  return {
    sqlite,
    create: body => call(onRequestPost, '', { method: 'POST', headers: userHeaders, body: JSON.stringify(body) }),
    read: id => call(onRequestGet, `?id=${encodeURIComponent(id)}`, { headers: userHeaders }),
    claim: types => call(onRequestGet, `?${new URLSearchParams({ action: 'next_lanes', oisRequestTypes: types.join(','), excelRequestTypes: 'daily_data_excel', morningOisConcurrency: '5' })}`, { headers: agentHeaders }),
    complete: (requestId, result) => call(onRequestPost, '', { method: 'POST', headers: agentHeaders, body: JSON.stringify({ action: 'complete', requestId, result }) }),
    close: () => sqlite.close()
  };
}
const sample = (day, hour, levelTon) => ({ hour, levelTon,
  sampledAt: new Date(Date.parse(`${day}T00:00:00+09:00`) + hour * 3600000 + 9 * 3600000).toISOString().slice(0, 19) + '+09:00' });
const result = (day, samples1, samples2, extra = {}) => ({ source: 'OIS TAG Log Direct API', targetDate: day,
  collectedAt: new Date().toISOString(), ...extra,
  units: [{ unitNo: 1, tag: TAGS[1], tagNumber: TAGS[1], samples: samples1 }, { unitNo: 2, tag: TAGS[2], tagNumber: TAGS[2], samples: samples2 }] });

test('a past date is created, claimed by an Agent that lists the type and stored after the checks', async t => {
  const f = fixture(); t.after(f.close);
  const day = addDays(kstToday(), -2);
  const created = await f.create({ requestType: 'bed_material_level', targetDate: day, forceRefresh: true });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.equal(created.body.item.status, 'pending');
  assert.equal((await f.claim(['bed_ash_level'])).body.items.ois, null, 'an Agent that does not list the type never claims it');
  const claimed = await f.claim(['water_environment', 'bed_material_level']);
  assert.equal(claimed.status, 200, JSON.stringify(claimed.body));
  assert.equal(claimed.body.items.ois.requestType, 'bed_material_level');
  assert.equal(claimed.body.items.ois.targetDate, day);
  const done = await f.complete(created.body.item.id, result(day,
    [sample(day, 1, 60.4), sample(day, 13, 85.25), sample(day, 24, 72), { hour: 14, levelTon: 'abc' }, { hour: 15, levelTon: 4000 }, { hour: 25, levelTon: 10 }],
    [sample(day, 23, -0.4)]));
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(done.body.message, 'OIS Bed Material 시간별 재고를 저장했습니다.');
  const read = await f.read(created.body.item.id);
  assert.equal(read.body.item.status, 'complete');
  const stored = read.body.item.result;
  assert.equal(stored.targetDate, day);
  assert.equal(stored.sampleIntervalSeconds, 3600);
  assert.deepEqual(stored.units.map(unit => [unit.unitNo, unit.tagNumber, unit.sampleCount]), [[1, TAGS[1], 3], [2, TAGS[2], 1]]);
  assert.deepEqual(stored.units[0].samples.map(item => [item.hour, item.levelTon, item.sampledAt.slice(0, 16)]),
    [[1, 60.4, `${day}T01:00`], [13, 85.25, `${day}T13:00`], [24, 72, `${addDays(day, 1)}T00:00`]],
    '24시는 다음날 0시, 글자·1000톤 넘는 값·25시는 버림');
  assert.equal(stored.units[1].samples[0].levelTon, -0.4, '영점 흔들림 정도의 작은 음수는 그대로 둔다(화면이 0으로)');
});

test('future dates are refused, today is allowed, a reused complete result comes back without a new job', async t => {
  const f = fixture(); t.after(f.close);
  const future = await f.create({ requestType: 'bed_material_level', targetDate: addDays(kstToday(), 1) });
  assert.equal(future.status, 400);
  assert.match(future.body.message, /오늘까지/);
  const today = await f.create({ requestType: 'bed_material_level', targetDate: kstToday(), forceRefresh: true });
  assert.equal(today.status, 201);
  const again = await f.create({ requestType: 'bed_material_level', targetDate: kstToday(), forceRefresh: true });
  assert.equal(again.body.reused, true, 'the same date that is still pending is shared');
  assert.equal(again.body.item.id, today.body.item.id);
  const day = addDays(kstToday(), -3);
  const first = await f.create({ requestType: 'bed_material_level', targetDate: day });
  await f.claim(['bed_material_level']);
  assert.equal((await f.complete(first.body.item.id, result(day, [sample(day, 5, 40)], []))).status, 200);
  const cached = await f.create({ requestType: 'bed_material_level', targetDate: day });
  assert.equal(cached.body.reused, true);
  assert.equal(cached.body.item.status, 'complete');
  assert.equal(cached.body.item.result.units[0].samples[0].levelTon, 40);
});

test('wrong tags, a wrong date, no value at all or not-yet-final hours are rejected or dropped', async t => {
  const f = fixture(); t.after(f.close);
  const day = addDays(kstToday(), -1);
  const created = await f.create({ requestType: 'bed_material_level', targetDate: day, forceRefresh: true });
  await f.claim(['bed_material_level']);
  const id = created.body.item.id;
  const wrongTag = result(day, [sample(day, 3, 50)], []);
  wrongTag.units[0].tagNumber = wrongTag.units[0].tag = '104HDC01CW101XQ01';
  assert.match((await f.complete(id, wrongTag)).body.message, /1호기 Bed Material TAG/);
  assert.match((await f.complete(id, result(addDays(day, -1), [sample(day, 3, 50)], []))).body.message, /날짜가 요청 날짜와 다릅니다/);
  assert.match((await f.complete(id, result(day, [], []))).body.message, /아직 없습니다/);
  // 수집 시각보다 5분 안쪽(아직 확정 안 된 시간)의 값은 버린다
  const collectedAt = new Date(Date.parse(`${day}T10:03:00+09:00`)).toISOString();
  const early = await f.complete(id, result(day, [sample(day, 9, 70), sample(day, 10, 71)], [], { collectedAt }));
  assert.equal(early.status, 200, JSON.stringify(early.body));
  const stored = (await f.read(id)).body.item.result;
  assert.deepEqual(stored.units[0].samples.map(item => item.hour), [9]);
  assert.equal(f.sqlite.prepare('SELECT status FROM ois_data_requests WHERE id=?').get(id).status, 'complete');
});
