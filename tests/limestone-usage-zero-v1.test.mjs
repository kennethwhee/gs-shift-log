import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { onRequestGet, onRequestPost } from '../functions/api/ois-data-requests.js';
import { onRequestPost as syncReceipts } from '../functions/api/limestone-receipts.js';
import { calculateLimestoneUsage, nonnegativeLimestoneUsage } from '../functions/_shared/limestone-usage.js';

const date = '2026-12-09';
const stocks = {
  unitOne: { startStock: 300, endStock: 307 },
  unitTwo: { startStock: 344.569, endStock: 389.697 }
};

function fixture(t) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  sql.exec(`
    CREATE TABLE users(employee_no TEXT, name TEXT, role TEXT, is_active INTEGER);
    INSERT INTO users VALUES ('test', 'test', 'user', 1);
    CREATE TABLE shift_log_sessions(token_hash TEXT, employee_no TEXT, expires_at TEXT, last_used_at TEXT);
    CREATE TABLE ois_data_requests(id TEXT PRIMARY KEY, request_type TEXT, target_date TEXT,
      status TEXT, agent_id TEXT, completed_at TEXT, result_json TEXT, error_message TEXT, updated_at TEXT);
    CREATE TABLE limestone_usage_batch_items(batch_id TEXT, usage_date TEXT, ois_request_id TEXT);
    CREATE TABLE limestone_receipts(receipt_date TEXT, unit_no INTEGER, quantity_ton REAL);
    CREATE TABLE limestone_usage_records(id TEXT PRIMARY KEY, usage_date TEXT, unit_no INTEGER,
      start_stock REAL, receipt_quantity REAL, end_stock REAL, usage_quantity REAL, ois_tag TEXT,
      ois_request_id TEXT, ois_collected_at TEXT, agent_id TEXT, calculation_mode TEXT, batch_id TEXT,
      created_by_id TEXT, created_by_name TEXT, updated_by_id TEXT, updated_by_name TEXT,
      created_at TEXT, updated_at TEXT, revision INTEGER, UNIQUE(usage_date,unit_no));
  `);
  sql.prepare('INSERT INTO shift_log_sessions VALUES (?, ?, ?, ?)').run(
    createHash('sha256').update('synthetic').digest('hex'), 'test', '2099-01-01T00:00:00Z', new Date().toISOString());
  sql.prepare('INSERT INTO limestone_receipts VALUES (?,1,2.50), (?,2,88.64)').run(date,date);
  const DB = {
    prepare(query) {
      const stmt = sql.prepare(query);
      let args = [];
      return {
        bind(...values) { args = values; return this; },
        first() { return stmt.get(...args) ?? null; },
        all() { return { results: stmt.all(...args) }; },
        run() { return { meta: stmt.run(...args) }; }
      };
    }
  };
  async function call(handler, action, body, expected = 200) {
    const query = new URLSearchParams({ action, targetDate:date, startDate:date, endDate:date });
    const request = new Request('https://fixture.invalid/api/test?' + query, {
      headers: { Authorization:'Bearer synthetic', 'X-OIS-Agent-Key':'fixture', 'Content-Type':'application/json' },
      ...(body ? { method:'POST', body:JSON.stringify({ action, ...body }) } : {})
    });
    const response = await handler({ env: { DB, OIS_AGENT_KEY:'fixture' }, request });
    const json = await response.json();
    assert.equal(response.status, expected, json.message);
    return json;
  }
  function complete(kind = 'limestone_stock', result = stocks, batch = false, status = 200) {
    const requestId = crypto.randomUUID();
    sql.prepare("INSERT INTO ois_data_requests(id,request_type,target_date,status) VALUES (?,?,?,'processing')")
      .run(requestId,kind,date);
    if (batch) sql.prepare("INSERT INTO limestone_usage_batch_items VALUES ('batch-test',?,?)").run(date,requestId);
    return call(onRequestPost, 'complete', { requestId, result }, status);
  }
  return { sql, complete, get:action => call(onRequestGet,action),
    sync:() => call(syncReceipts,'sync_usage',{ usageDate:date }) };
}

test('zero floor applies to finite usage only and keeps established truncation', () => {
  assert.equal(calculateLimestoneUsage(100, 2.5, 105), 0);
  assert.equal(calculateLimestoneUsage(1, 0, 1.001), 0);
  assert.equal(calculateLimestoneUsage(0, 0, 0), 0);
  assert.equal(calculateLimestoneUsage(71.239, 0, 10), 61.23);
  assert.equal(calculateLimestoneUsage(10.12, 0, 0), 10.12);
  for (const missing of [null, undefined, NaN, Infinity, -Infinity, '']) {
    assert.equal(nonnegativeLimestoneUsage(missing), null);
    assert.equal(calculateLimestoneUsage(missing, 1, 3), null);
    assert.equal(calculateLimestoneUsage(2, missing, 3), null);
    assert.equal(calculateLimestoneUsage(2, 1, missing), null);
  }
});

for (const batch of [false, true]) {
  test((batch ? 'batch' : 'single') + ' floors each unit before storage, materials sync and totals', async t => {
    const f = fixture(t);
    const result = await f.complete('limestone_stock', stocks, batch);
    assert.deepEqual(result.usageRecords.map(r => r.usageQuantity), [0, 43.51]);
    assert.equal(result.usageRecords[0].calculationMode, batch ? 'batch' : 'single');
    const row = f.sql.prepare('SELECT * FROM limestone_usage_records WHERE unit_no=1').get();
    assert.deepEqual([row.start_stock,row.receipt_quantity,row.end_stock,row.usage_quantity],[300,2.5,307,0]);
    assert.deepEqual(f.sql.prepare('SELECT * FROM auxiliary_material_daily ORDER BY unit_no').all()
      .map(r=>r.limestone_usage_tpd),[0,43.51]);
    const daily = await f.get('usage_records');
    assert.equal(daily.hasSavedResult,true);
    assert.deepEqual(daily.summary,{unitOneUsage:0,unitTwoUsage:43.51,totalUsage:43.51});
  });
}

test('receipt resync recovers positive use, then zero; manual unit is untouched', async t => {
  const f = fixture(t);
  await f.complete();
  f.sql.exec("UPDATE limestone_usage_records SET calculation_mode='manual' WHERE unit_no=2");
  f.sql.exec('UPDATE limestone_receipts SET quantity_ton=14.25');
  const positive = await f.sync();
  assert.equal(positive.manualProtectedCount,1);
  assert.equal(positive.results[0].usageQuantity,7.25);
  f.sql.exec('DELETE FROM limestone_receipts');
  const zero = await f.sync();
  assert.equal(zero.results[0].usageQuantity,0);
  assert.equal((await f.get('usage_records')).summary.totalUsage,43.51);
  assert.deepEqual((await f.get('materials_history')).items.map(r=>r.limestoneUsageTpd),[0,43.51]);
});

test('legacy negative records read as zero before history totals without rewriting stored rows', async t => {
  const f = fixture(t);
  await f.complete();
  f.sql.exec('UPDATE limestone_usage_records SET usage_quantity=-4.5 WHERE unit_no=1');
  f.sql.exec('UPDATE auxiliary_material_daily SET limestone_usage_tpd=-4.5, nox_ppm=-0.25 WHERE unit_no=1');
  const history = await f.get('usage_history');
  assert.equal(history.items[0].unitOneUsage,0);
  assert.equal(history.items[0].unitOne.usageQuantity,0);
  assert.equal(history.items[0].totalUsage,43.51);
  assert.equal(history.summary.totalUsage,43.51);
  assert.equal((await f.get('usage_records')).summary.totalUsage,43.51);
  const material = (await f.get('materials_history')).items[0];
  assert.equal(material.limestoneUsageTpd,0);
  assert.equal(material.noxPpm,-0.25);
  assert.equal(f.sql.prepare('SELECT usage_quantity FROM limestone_usage_records WHERE unit_no=1').get().usage_quantity,-4.5);
  assert.equal(f.sql.prepare('SELECT limestone_usage_tpd FROM auxiliary_material_daily WHERE unit_no=1').get().limestone_usage_tpd,-4.5);
});

test('auxiliary collection uses the same floor and retains stock readings', async t => {
  const f = fixture(t);
  const result = await f.complete('auxiliary_materials',stocks);
  assert.deepEqual(result.auxiliaryMaterialRecords.map(r=>r.limestoneUsageTpd),[0,43.51]);
  const row = f.sql.prepare('SELECT * FROM auxiliary_material_daily WHERE unit_no=1').get();
  assert.deepEqual([row.limestone_start_stock,row.limestone_receipt_ton,row.limestone_end_stock,row.limestone_usage_tpd],
    [300,2.5,307,0]);
});

test('missing measurements do not turn into zero or a completed day', async t => {
  const f = fixture(t);
  await f.complete('limestone_stock',{...stocks,unitOne:{startStock:null,endStock:307}},false,400);
  assert.equal(f.sql.prepare('SELECT COUNT(*) AS n FROM limestone_usage_records').get().n,0);
  await f.complete();
  f.sql.exec('UPDATE limestone_usage_records SET usage_quantity=NULL,start_stock=NULL WHERE unit_no=1');
  assert.equal((await f.sync()).results[0].reason,'stock_missing');
  const daily = await f.get('usage_records');
  assert.equal(daily.hasSavedResult,false);
  assert.equal(daily.summary.unitOneUsage,null);
  assert.equal(daily.summary.totalUsage,null);
  const history = await f.get('usage_history');
  assert.equal(history.items[0].status,'partial');
  assert.equal(history.items[0].unitOneUsage,null);
});
