import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { onRequestGet } from '../functions/api/ois-data-requests.js';

// MORNING_OIS_PARALLEL_V2: morningOisConcurrency=5 adds steam_status to the
// same-date morning batch. Version 1 behaviour is covered by the v1 file.
const V1_TYPES = ['water_environment', 'limestone_stock', 'turbine_gear_pinion', 'silo_level'];
const TYPES = [...V1_TYPES, 'steam_status'];
const DAY = '2026-12-17';

function fixture() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`CREATE TABLE ois_data_requests (id TEXT PRIMARY KEY, request_type TEXT, target_date TEXT, status TEXT,
    requested_by_id TEXT, requested_by_name TEXT, requested_at TEXT, started_at TEXT, completed_at TEXT,
    agent_id TEXT, result_json TEXT, error_message TEXT, expires_at TEXT, updated_at TEXT);`);
  const calls = [];
  let hook = null;
  const db = {
    prepare(sql) {
      return { values: [], bind(...values) { this.values = values; return this; },
        async first() { calls.push({ sql, method: 'first', values: this.values }); await hook?.(sql, 'first', this.values);
          return sqlite.prepare(sql).get(...this.values) || null; },
        async all() { calls.push({ sql, method: 'all', values: this.values }); await hook?.(sql, 'all', this.values);
          return { results: sqlite.prepare(sql).all(...this.values) }; },
        async run() { calls.push({ sql, method: 'run', values: this.values }); await hook?.(sql, 'run', this.values);
          return { meta: { changes: Number(sqlite.prepare(sql).run(...this.values).changes) } }; } };
    },
    async batch(statements) { return await Promise.all(statements.map(statement => statement.run())); }
  };
  function add(id, type, { day = DAY, status = 'pending', owner = '', expiresAt, requestedAt } = {}) {
    const now = new Date().toISOString();
    sqlite.prepare('INSERT INTO ois_data_requests VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(
      id, type, day, status, 'user', 'User', requestedAt || now,
      status === 'processing' ? now : null, null, owner, null, '',
      expiresAt || new Date(Date.now() + 60000).toISOString(), now);
  }
  async function get(query, { owner = 'morning-pc', headers = {} } = {}) {
    const response = await onRequestGet({
      request: new Request(`https://example.test/api/ois-data-requests?${query}`, {
        headers: { 'X-OIS-Agent-Key': 'agent-key', 'X-OIS-Agent-Id': owner, ...headers }
      }), env: { DB: db, OIS_AGENT_KEY: 'agent-key' }
    });
    return { status: response.status, body: await response.json() };
  }
  async function claim({ concurrency = '5', owner = 'morning-pc', types = TYPES } = {}) {
    const query = new URLSearchParams({ action: 'next_lanes', oisRequestTypes: types.join(','),
      excelRequestTypes: 'daily_data_excel' });
    if (concurrency !== null) query.set('morningOisConcurrency', concurrency);
    return await get(query, { owner });
  }
  async function fill(primaryRequestId, { concurrency = '5', owner = 'morning-pc', requestTypes = TYPES } = {}) {
    const query = new URLSearchParams({ action: 'morning_ois_fill', primaryRequestId,
      requestTypes: requestTypes.join(',') });
    if (concurrency !== null) query.set('morningOisConcurrency', concurrency);
    return await get(query, { owner });
  }
  return { sqlite, calls, add, claim, fill, setHook: value => hook = value,
    rows: () => sqlite.prepare('SELECT * FROM ois_data_requests ORDER BY id').all(),
    status: id => sqlite.prepare('SELECT status FROM ois_data_requests WHERE id=?').get(id)?.status,
    close: () => sqlite.close() };
}

test('concurrency 5 claims Water, Limestone, Gear, Silo and Steam of one date plus one Excel', async t => {
  const f = fixture(); t.after(f.close);
  TYPES.forEach((type, i) => f.add(`ois-${i}`, type));
  f.add('excel-1', 'daily_data_excel'); f.add('excel-2', 'daily_data_excel');
  const { status, body } = await f.claim();
  assert.equal(status, 200);
  assert.equal(body.morningOisParallelVersion, 2);
  assert.equal(body.morningOisConcurrency, 5);
  assert.deepEqual(body.items.morningOis.map(item => item.requestType), TYPES);
  assert.deepEqual(body.items.ois, body.items.morningOis[0]);
  assert.equal(body.items.excel.id, 'excel-1');
  for (const item of body.items.morningOis) {
    assert.equal(item.status, 'processing'); assert.equal(item.agentId, 'morning-pc');
    assert.equal(item.targetDate, DAY);
  }
  assert.equal(f.status('excel-2'), 'pending');
  assert.equal((await f.claim()).body.items.morningOis.length, 0, 'a repeated poll cannot claim a sixth job');
});

test('a first Steam request becomes the batch anchor instead of keeping the lane single', async t => {
  const f = fixture(); t.after(f.close);
  f.add('steam', 'steam_status'); V1_TYPES.forEach((type, i) => f.add(`ois-${i}`, type));
  const { body } = await f.claim({ types: ['steam_status', ...V1_TYPES] });
  assert.deepEqual(body.items.morningOis.map(item => item.id), ['steam', 'ois-0', 'ois-1', 'ois-2', 'ois-3']);
  assert.equal(f.rows().filter(row => row.status === 'processing').length, 5);
});

test('version 1 polls still leave Steam outside the batch on the new server', async t => {
  const f = fixture(); t.after(f.close);
  TYPES.forEach((type, i) => f.add(`ois-${i}`, type));
  const { body } = await f.claim({ concurrency: '4' });
  assert.equal(body.morningOisParallelVersion, 1); assert.equal(body.morningOisConcurrency, 4);
  assert.deepEqual(body.items.morningOis.map(item => item.requestType), V1_TYPES);
  assert.equal(f.status('ois-4'), 'pending');
});

test('concurrency 5 never crosses dates, duplicates a type or adds another OIS collector', async t => {
  const f = fixture(); t.after(f.close);
  f.add('water-a', TYPES[0]); f.add('water-b', TYPES[0]);
  f.add('steam-other-date', 'steam_status', { day: '2026-12-16' });
  f.add('gear', TYPES[2]); f.add('bed-ash', 'bed_ash_level'); f.add('steam', 'steam_status');
  const { body } = await f.claim({ types: [...TYPES, 'bed_ash_level'] });
  assert.deepEqual(body.items.morningOis.map(item => item.id), ['water-a', 'gear', 'steam']);
  for (const id of ['water-b', 'steam-other-date', 'bed-ash']) assert.equal(f.status(id), 'pending', id);
});

test('an incompatible active OIS job still blocks concurrency-5 claims', async t => {
  const f = fixture(); t.after(f.close);
  f.add('active-bed-ash', 'bed_ash_level', { status: 'processing', owner: 'morning-pc' });
  TYPES.forEach((type, i) => f.add(`ois-${i}`, type)); f.add('excel', 'daily_data_excel');
  const { body } = await f.claim();
  assert.equal(body.items.ois, null); assert.deepEqual(body.items.morningOis, []);
  assert.equal(body.items.excel.id, 'excel');
});

test('an active Steam job of the same date can be extended by a version 2 fill only', async t => {
  const f = fixture(); t.after(f.close);
  f.add('steam', 'steam_status');
  const first = await f.claim();
  assert.deepEqual(first.body.items.morningOis.map(item => item.id), ['steam']);
  V1_TYPES.forEach((type, i) => f.add(`late-${i}`, type));
  const legacy = await f.fill('steam', { concurrency: null, requestTypes: V1_TYPES });
  assert.equal(legacy.status, 409); assert.equal(legacy.body.code, 'MORNING_OIS_PRIMARY_NOT_LIVE');
  const { status, body } = await f.fill('steam');
  assert.equal(status, 200);
  assert.equal(body.morningOisParallelVersion, 2); assert.equal(body.morningOisConcurrency, 5);
  assert.deepEqual(body.items.morningOis.map(item => item.id), ['late-0', 'late-1', 'late-2', 'late-3']);
  assert.equal(f.rows().filter(row => row.status === 'processing').length, 5);
});

test('a version 2 fill adds late Steam beside a running Water anchor', async t => {
  const f = fixture(); t.after(f.close);
  f.add('water', TYPES[0]);
  assert.deepEqual((await f.claim()).body.items.morningOis.map(item => item.id), ['water']);
  f.add('steam', 'steam_status'); f.add('steam-old', 'steam_status', { day: '2026-12-16' });
  const legacy = await f.fill('water', { concurrency: null, requestTypes: ['limestone_stock', 'steam_status'] });
  assert.equal(legacy.status, 400, 'version 1 fill keeps rejecting steam_status');
  const { body } = await f.fill('water', { requestTypes: ['steam_status'] });
  assert.deepEqual(body.items.morningOis.map(item => item.id), ['steam']);
  assert.equal(f.status('steam-old'), 'pending');
});

test('simultaneous concurrency-5 polls and fills never exceed five jobs or repeat a type', async t => {
  const f = fixture(); t.after(f.close);
  TYPES.forEach((type, i) => { f.add(`ois-${i}-a`, type); f.add(`ois-${i}-b`, type); });
  const responses = await Promise.all([f.claim(), f.claim(), f.claim()]);
  const claimed = responses.flatMap(response => response.body.items.morningOis);
  assert.equal(claimed.length, 5); assert.equal(new Set(claimed.map(item => item.requestType)).size, 5);
  const anchor = claimed[0].id;
  const fills = await Promise.all([f.fill(anchor), f.fill(anchor)]);
  assert.deepEqual(fills.flatMap(response => response.body.items.morningOis), []);
  assert.equal(f.rows().filter(row => row.status === 'processing').length, 5);
});

test('restart guard prevents concurrency-5 claims and fills', async t => {
  const f = fixture(); t.after(f.close);
  f.add('water', TYPES[0]);
  const { body } = await f.claim();
  assert.deepEqual(body.items.morningOis.map(item => item.id), ['water']);
  f.add('restart', 'cofiring_restart_guard', { status: 'guard', owner: 'morning-pc' });
  f.add('steam', 'steam_status'); f.add('silo', 'silo_level');
  assert.deepEqual((await f.fill('water')).body.items.morningOis, []);
  assert.equal(f.status('steam'), 'pending'); assert.equal(f.status('silo'), 'pending');
});

test('invalid fill concurrency values fail before any queue read', async t => {
  const f = fixture(); t.after(f.close);
  f.add('water', TYPES[0]); await f.claim();
  const before = f.calls.length;
  for (const concurrency of ['', '3', '6', '05', 'five']) {
    const { status, body } = await f.fill('water', { concurrency });
    assert.equal(status, 400, concurrency); assert.equal(body.code, 'MORNING_OIS_FILL_CONCURRENCY_INVALID');
  }
  assert.equal(f.calls.length, before);
});
