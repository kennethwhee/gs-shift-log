import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { onRequestGet, onRequestPost } from '../functions/api/ois-data-requests.js';

// MORNING_STEAM_COAL_ZERO_V1: a unit that burned no coal on the date (혼소율)
// produced no steam, whatever the OIS MAIN STM FLOW false indication sums to.
const TOKEN = 'steam-coal-zero-test-token';

function fixture({ closedTable = true } = {}) {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    CREATE TABLE users (employee_no TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL, is_active INTEGER NOT NULL);
    CREATE TABLE shift_log_sessions (token_hash TEXT PRIMARY KEY, employee_no TEXT NOT NULL, expires_at TEXT NOT NULL, last_used_at TEXT NOT NULL);
    CREATE TABLE ois_data_requests (id TEXT PRIMARY KEY, request_type TEXT NOT NULL, target_date TEXT NOT NULL, status TEXT NOT NULL,
      requested_by_id TEXT NOT NULL DEFAULT '', requested_by_name TEXT NOT NULL DEFAULT '', requested_at TEXT NOT NULL DEFAULT '',
      started_at TEXT, completed_at TEXT, agent_id TEXT, result_json TEXT, error_message TEXT, expires_at TEXT, updated_at TEXT NOT NULL DEFAULT '');
  `);
  if (closedTable) {
    sqlite.exec(`CREATE TABLE cofiring_closed_snapshots (target_date TEXT PRIMARY KEY, revision INTEGER, source_request_id TEXT,
      summary_json TEXT, snapshot_json TEXT, saved_by_id TEXT, saved_by_name TEXT, created_at TEXT, updated_at TEXT);`);
  }
  sqlite.prepare('INSERT INTO users VALUES (?,?,?,?)').run('operator-1', '시험 사용자', 'user', 1);
  sqlite.prepare('INSERT INTO shift_log_sessions VALUES (?,?,?,?)').run(
    createHash('sha256').update(TOKEN).digest('hex'), 'operator-1', '2099-01-01T00:00:00.000Z', '2026-12-18T00:00:00.000Z');
  const calls = [];
  const db = {
    prepare(sql) {
      return { values: [], bind(...values) { this.values = values; return this; },
        async first() { calls.push(sql); return sqlite.prepare(sql).get(...this.values) || null; },
        async all() { calls.push(sql); return { results: sqlite.prepare(sql).all(...this.values) }; },
        async run() { calls.push(sql); return { meta: { changes: Number(sqlite.prepare(sql).run(...this.values).changes) } }; } };
    },
    async batch(statements) { return await Promise.all(statements.map(statement => statement.run())); }
  };
  const hourly = perHour => Array.from({ length: 24 }, (_, i) => ({ hour: String(i + 1).padStart(2, '0'), field: 'hd_' + String(i + 1).padStart(2, '0'), value: perHour }));
  function steam(id, day, { unitOne = 6609.885, unitTwo = 21.939, sales = 766.83, completedAt = `${day}T22:11:59.733Z`,
    productionComplete = true, salesComplete = true } = {}) {
    const total = Math.round((unitOne + unitTwo) * 1000) / 1000;
    const result = { source: 'OIS split steam collectors', targetDate: day, sourceDate: day,
      unitOneProduction: productionComplete ? unitOne : null, unitTwoProduction: productionComplete ? unitTwo : null,
      totalProduction: productionComplete ? total : null,
      steamSalesLowPressure: salesComplete ? 100 : null, steamSalesHighPressure: salesComplete ? sales - 100 : null,
      steamSales: salesComplete ? sales : null,
      salesRate: productionComplete && salesComplete ? Math.round(sales / total * 100 * 1000) / 1000 : null,
      productionComplete, salesComplete, complete: productionComplete && salesComplete,
      productionError: productionComplete ? '' : '1호기 MAIN STM FLOW 응답을 받지 못했습니다.', salesError: '',
      unitOne: { unit: 1, hourlyValues: hourly(unitOne / 24), productionTotal: unitOne },
      unitTwo: { unit: 2, hourlyValues: hourly(unitTwo / 24), productionTotal: unitTwo } };
    sqlite.prepare(`INSERT INTO ois_data_requests (id, request_type, target_date, status, requested_at, completed_at, result_json, updated_at)
      VALUES (?, 'steam_status', ?, 'complete', ?, ?, ?, ?)`).run(id, day, completedAt, completedAt, JSON.stringify(result), completedAt);
  }
  function closed(day, unit1, unit2) {
    sqlite.prepare('INSERT INTO cofiring_closed_snapshots (target_date, revision, summary_json, updated_at) VALUES (?,?,?,?)')
      .run(day, 1, JSON.stringify({ unit1: { coal: unit1, bio: 300 }, unit2: { coal: unit2, bio: 0 } }), `${day}T23:00:00.000Z`);
  }
  function period(id, day, unit1, unit2, { start = `${day}T00:00`, end, completedAt = `${day}T23:30:00.000Z` } = {}) {
    const next = new Date(`${day}T00:00:00Z`); next.setUTCDate(next.getUTCDate() + 1);
    const result = { kind: 'cofiring_period_live_result', request: { startLocal: start, endLocal: end || `${next.toISOString().slice(0, 10)}T00:00` },
      report: { unitUsage: { unit1: { coal: unit1, bio: 1 }, unit2: { coal: unit2, bio: 0 } } } };
    sqlite.prepare(`INSERT INTO ois_data_requests (id, request_type, target_date, status, requested_at, completed_at, result_json, updated_at)
      VALUES (?, 'cofiring_period', ?, 'complete', ?, ?, ?, ?)`).run(id, day, completedAt, completedAt, JSON.stringify(result), completedAt);
  }
  async function get(parameters) {
    const url = new URL('https://shift.test/api/ois-data-requests');
    for (const [key, value] of Object.entries(parameters)) {
      for (const item of [].concat(value)) url.searchParams.append(key, item);
    }
    const response = await onRequestGet({ request: new Request(url, { headers: { Authorization: `Bearer ${TOKEN}` } }), env: { DB: db } });
    return { status: response.status, body: await response.json() };
  }
  async function post(body) {
    const response = await onRequestPost({ request: new Request('https://shift.test/api/ois-data-requests', {
      method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    }), env: { DB: db } });
    return { status: response.status, body: await response.json() };
  }
  const history = async (startDate, endDate = startDate) =>
    (await get({ action: 'completed_history', startDate, endDate })).body.items.filter(item => item.requestType === 'steam_status');
  const stored = id => JSON.parse(sqlite.prepare('SELECT result_json FROM ois_data_requests WHERE id=?').get(id).result_json);
  return { sqlite, calls, steam, closed, period, get, post, history, stored, close: () => sqlite.close() };
}

test('a closed 혼소율 day without coal zeroes that unit and recomputes the total and sales rate', async t => {
  const f = fixture(); t.after(f.close);
  f.steam('s17', '2026-12-17'); f.closed('2026-12-17', 575.379, 0);
  const [item] = await f.history('2026-12-17');
  const result = item.result;
  assert.equal(result.unitTwoProduction, 0);
  assert.equal(result.unitOneProduction, 6609.885);
  assert.equal(result.totalProduction, 6609.885);
  assert.equal(result.salesRate, Math.round(766.83 / 6609.885 * 100 * 1000) / 1000);
  assert.equal(result.steamCoalRule.status, 'applied');
  assert.equal(result.steamCoalRule.source, 'closed');
  assert.deepEqual(result.steamCoalRule.units.unit2, { coal: 0, rawProduction: 21.939, production: 0, zeroed: true, check: false });
  assert.equal(result.steamCoalRule.units.unit1.zeroed, false);
  assert.equal(result.steamCoalRule.rawTotalProduction, 6631.824);
  assert.equal(result.unitTwo.productionTotal, 21.939, 'OIS hourly data is kept as read');
  assert.equal(result.unitTwo.hourlyValues.length, 24);
  assert.equal(f.stored('s17').unitTwoProduction, 21.939, 'the stored result is never rewritten');
});

test('a day with any coal keeps the OIS sum, including the trip day', async t => {
  const f = fixture(); t.after(f.close);
  f.steam('s12', '2026-12-12', { unitOne: 6587.828, unitTwo: 59.655 }); f.closed('2026-12-12', 500.4, 25.953);
  f.steam('s11', '2026-12-11', { unitOne: 6485.922, unitTwo: 6438.708 }); f.closed('2026-12-11', 566.957, 626.287);
  const items = await f.history('2026-12-11', '2026-12-12');
  for (const item of items) {
    assert.equal(item.result.steamCoalRule.status, 'applied');
    assert.equal(item.result.steamCoalRule.units.unit2.zeroed, false);
  }
  assert.equal(items.find(item => item.targetDate === '2026-12-12').result.unitTwoProduction, 59.655);
  assert.equal(items.find(item => item.targetDate === '2026-12-11').result.totalProduction, 12924.63);
});

test('without a closed day the latest full-day cofiring_period is used; partial days never count', async t => {
  const f = fixture(); t.after(f.close);
  f.steam('s16', '2026-12-16', { unitTwo: 21.319 });
  f.period('p-old', '2026-12-16', 599, 3, { completedAt: '2026-12-16T23:00:00.000Z' });
  f.period('p-new', '2026-12-16', 599.76, 0, { completedAt: '2026-12-17T22:11:11.000Z' });
  f.steam('s18', '2026-12-18', { unitTwo: 15.1 });
  f.period('p-partial', '2026-12-18', 200, 0, { end: '2026-12-18T07:43' });
  const items = await f.history('2026-12-16', '2026-12-18');
  const day16 = items.find(item => item.targetDate === '2026-12-16').result;
  assert.equal(day16.unitTwoProduction, 0);
  assert.equal(day16.steamCoalRule.source, 'period');
  assert.equal(day16.steamCoalRule.sourceRequestId, 'p-new');
  const day18 = items.find(item => item.targetDate === '2026-12-18').result;
  assert.equal(day18.steamCoalRule.status, 'pending');
  assert.equal(day18.unitTwoProduction, 15.1);
});

test('a closed day wins over a later period run of the same date', async t => {
  const f = fixture(); t.after(f.close);
  f.steam('s15', '2026-12-15', { unitTwo: 20.363 });
  f.closed('2026-12-15', 588.26, 0);
  f.period('p15', '2026-12-15', 588.26, 4.2, { completedAt: '2026-12-18T01:00:00.000Z' });
  const [item] = await f.history('2026-12-15');
  assert.equal(item.result.steamCoalRule.source, 'closed');
  assert.equal(item.result.unitTwoProduction, 0);
});

test('no coal figure yet leaves the OIS values and marks the result pending', async t => {
  const f = fixture(); t.after(f.close);
  f.steam('s17', '2026-12-17');
  const [item] = await f.history('2026-12-17');
  assert.equal(item.result.unitTwoProduction, 21.939);
  assert.equal(item.result.totalProduction, 6631.824);
  assert.equal(item.result.steamCoalRule.status, 'pending');
});

test('coal 0 with 1,000 t or more of steam is flagged instead of zeroed', async t => {
  const f = fixture(); t.after(f.close);
  f.steam('s10', '2026-12-10', { unitOne: 6484.351, unitTwo: 6475.551 }); f.closed('2026-12-10', 572.36, 0);
  const [item] = await f.history('2026-12-10');
  assert.equal(item.result.unitTwoProduction, 6475.551);
  assert.equal(item.result.steamCoalRule.status, 'check');
  assert.equal(item.result.steamCoalRule.units.unit2.check, true);
  assert.equal(item.result.steamCoalRule.units.unit2.zeroed, false);
});

test('both units without coal give a zero total and no sales rate', async t => {
  const f = fixture(); t.after(f.close);
  f.steam('s20', '2026-12-20', { unitOne: 18.2, unitTwo: 21.1, sales: 0 }); f.closed('2026-12-20', 0, 0);
  const [item] = await f.history('2026-12-20');
  assert.equal(item.result.totalProduction, 0);
  assert.equal(item.result.salesRate, null);
});

test('an incomplete production side is left alone', async t => {
  const f = fixture(); t.after(f.close);
  f.steam('s14', '2026-12-14', { productionComplete: false }); f.closed('2026-12-14', 563.85, 0);
  const [item] = await f.history('2026-12-14');
  assert.equal(item.result.steamCoalRule, undefined);
  assert.equal(item.result.unitTwoProduction, null);
});

test('?id= and status_batch reads return the same adjusted values', async t => {
  const f = fixture(); t.after(f.close);
  f.steam('s17', '2026-12-17'); f.closed('2026-12-17', 575.379, 0);
  const single = await f.get({ id: 's17' });
  assert.equal(single.status, 200);
  assert.equal(single.body.item.result.unitTwoProduction, 0);
  const batch = await f.get({ action: 'status_batch', ids: 's17' });
  assert.equal(batch.status, 200);
  assert.equal(batch.body.items[0].result.unitTwoProduction, 0);
  assert.equal(batch.body.items[0].result.steamCoalRule.status, 'applied');
});

test('other request types are never touched', async t => {
  const f = fixture(); t.after(f.close);
  f.closed('2026-12-17', 575.379, 0);
  f.sqlite.prepare(`INSERT INTO ois_data_requests (id, request_type, target_date, status, requested_at, completed_at, result_json, updated_at)
    VALUES ('w17', 'water_environment', '2026-12-17', 'complete', 'x', '2026-12-17T22:00:00Z', ?, 'x')`)
    .run(JSON.stringify({ unitTwoProduction: 5, productionComplete: true, unitOneProduction: 1 }));
  const single = await f.get({ id: 'w17' });
  assert.equal(single.body.item.result.unitTwoProduction, 5);
  assert.equal(single.body.item.result.steamCoalRule, undefined);
});

test('a database without closed 혼소율 days still answers from period runs', async t => {
  const f = fixture({ closedTable: false }); t.after(f.close);
  f.steam('s17', '2026-12-17'); f.period('p17', '2026-12-17', 575.379, 0);
  const [item] = await f.history('2026-12-17');
  assert.equal(item.result.unitTwoProduction, 0);
  assert.equal(item.result.steamCoalRule.source, 'period');
});

test('a long history range reads coal in bounded chunks', async t => {
  const f = fixture(); t.after(f.close);
  const day = offset => { const d = new Date('2026-08-01T00:00:00Z'); d.setUTCDate(d.getUTCDate() + offset); return d.toISOString().slice(0, 10); };
  for (let offset = 0; offset < 120; offset += 1) { f.steam('s' + offset, day(offset)); if (offset % 2) f.closed(day(offset), 500, 0); }
  const items = await f.history(day(0), day(119));
  assert.equal(items.length, 120);
  assert.equal(items.filter(item => item.result.unitTwoProduction === 0).length, 60);
  assert.ok(f.calls.filter(sql => /FROM cofiring_closed_snapshots/.test(sql)).length <= 2);
});

test('a reused completed steam request is returned with the same adjusted values', async t => {
  const f = fixture(); t.after(f.close);
  f.steam('s17', '2026-12-17'); f.closed('2026-12-17', 575.379, 0);
  const reused = await f.post({ requestType: 'steam_status', targetDate: '2026-12-17', forceRefresh: false });
  assert.equal(reused.status, 200, JSON.stringify(reused.body));
  assert.equal(reused.body.reused, true);
  assert.equal(reused.body.item.id, 's17');
  assert.equal(reused.body.item.result.unitTwoProduction, 0);
  assert.equal(reused.body.item.result.steamCoalRule.status, 'applied');
});
