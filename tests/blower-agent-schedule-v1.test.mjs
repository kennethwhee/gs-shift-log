import assert from 'node:assert/strict';
import test from 'node:test';
import { onRequestGet } from '../functions/api/ois-data-requests.js';
import { blowerScheduleOperations as ops } from '../functions/api/blower-history.js';
import { runBlowerScheduleStep } from '../functions/_shared/blower-agent-schedule-v1.js';
import { fixture, browserCreate, agentClaim, agent, agentComplete, historyPost, callApi, BROWSER_TOKEN, BROWSER_EMPLOYEE_NO }
  from './helpers/blower-incremental-fixture.mjs';
import schedule from '../maintenance/blower-schedule-v1.js';
import core from '../maintenance/blower-unified-refresh.js';

const TAG = '104ETH03AN602', DEVICE = '5'.repeat(64);
const MIDNIGHT = '2026-12-13T15:00:00.000Z'; // December 14 00:00 in Seoul.
const RealDate = Date;
const instant = RealDate.parse(MIDNIGHT);
const iso = ms => new RealDate(ms).toISOString();

async function setup(t, { register = true, all = false, timing } = {}) {
  let clock = instant - 30000;
  globalThis.Date = class extends RealDate {
    constructor(...args) { super(...(args.length ? args : [clock])); }
    static now() { return clock; }
  };
  t.after(() => { globalThis.Date = RealDate; });
  const { database: db, sqlite } = await fixture(TAG, true);
  t.after(() => db.close());
  sqlite.exec(`CREATE TABLE shift_logs(id TEXT PRIMARY KEY,work_date TEXT,shift TEXT,role TEXT,
    author TEXT,status TEXT,log_json TEXT,updated_at TEXT);`);
  if (!all) sqlite.prepare('UPDATE blower_history_assets SET enabled=0 WHERE tag_number<>?').run(TAG);

  async function browser(operation, extra = {}) {
    const reply = await callApi(historyPost, db, new Request('https://test.invalid/api/blower-history', {
      method: 'POST', headers: { Authorization: 'Bearer ' + BROWSER_TOKEN, 'Content-Type':'application/json' },
      body: JSON.stringify({ action: 'scheduled_refresh', operation, deviceKey: DEVICE, scheduleVersion: 2, ...extra })
    }));
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    return reply.body;
  }
  if (register) await browser('register', { expectedRevision: 0, confirmedPhysicalBco1: true, timing });
  const slot = () => sqlite.prepare('SELECT * FROM blower_schedule_slots_v1 ORDER BY slot_key DESC LIMIT 1').get();
  const queue = () => sqlite.prepare("SELECT * FROM ois_data_requests WHERE request_type='blower_runtime_probe'").all();
  const progress = () => JSON.parse(sqlite.prepare('SELECT progress FROM blower_schedule_agent_progress_v1').get()?.progress || '{}');
  const poll = async ({ key = 'multi-contract-agent-secret', type = 'blower_runtime_probe', auth = true } = {}) => {
    const background = [];
    const response = await onRequestGet({
      request: new Request('https://test.invalid/api/ois-data-requests?action=next_lanes&morningOisConcurrency=4&oisRequestTypes=water_environment&excelRequestTypes=' + type,
        { headers: { 'X-OIS-Agent-Key': key, 'X-OIS-Agent-Id': 'multi-contract-agent' } }),
      env: { DB: db, OIS_AGENT_KEY: 'multi-contract-agent-secret' },
      waitUntil(promise) { background.push(promise); }
    });
    const body = await response.json();
    await Promise.all(background);
    if (!auth) { assert.ok([401,403].includes(response.status)); assert.equal(background.length, 0); return; }
    assert.equal(response.status, 200, JSON.stringify(body));
    assert.equal(body.ok, true);
    assert.equal(background.length, Number(type === 'blower_runtime_probe'));
    return body.items.excel;
  };
  const advance = (ms = 10000) => { clock += ms; };
  const until = async (ready, limit = 40) => {
    for (let i = 0; i < limit; i++) {
      if (ready()) return;
      await poll(); advance();
    }
    assert.fail(JSON.stringify({slot: slot(), progress: progress()}));
  };
  return { db, sqlite, browser, poll, slot, queue, progress, advance, until, set: value => { clock = value; } };
}

function validResult(claim, runningSeconds = 90) {
  return agent.normalizeResult({
    ...claim.probe, ok: true, observedAt: claim.probe.endAt, collectedAt: new Date().toISOString(), completedChunkCount: 1,
    startState: 'stopped', endState: 'stopped', runningSeconds, totalRunningHours: runningSeconds / 3600,
    chunks: [{ index: 1, startAt: claim.probe.startAt, endAt: claim.probe.endAt, startState: 'stopped',
      endState: 'stopped', runningSeconds, totalRunningHours: runningSeconds / 3600 }]
  }, agent.parseClaim(claim));
}

test('23:59:59 -> 00:00 KST with no session or page, one actual queue receipt and runtime apply', async t => {
  const f = await setup(t);
  f.sqlite.exec('DELETE FROM shift_log_sessions');
  f.set(instant - 1); await f.poll(); assert.equal(f.slot(), undefined);
  f.set(instant); await f.poll();
  assert.equal(f.slot()?.slot_key, MIDNIGHT);
  assert.equal(f.slot().claimed_at, MIDNIGHT);
  assert.equal(f.slot().owner_id, BROWSER_EMPLOYEE_NO);
  assert.equal(f.slot().state, 'running');
  await f.until(() => f.queue().length === 1);
  const receipt = JSON.parse(f.slot().batch_receipt);
  assert.deepEqual(receipt.items, [{ id: f.queue()[0].id, assetTag: TAG }]);
  const claim = await f.poll();
  assert.equal(claim.id, receipt.items[0].id);
  assert.equal(f.slot().state, 'running');
  const done = await agentComplete(f.db, claim.id, validResult(claim));
  assert.equal(done.status, 200, JSON.stringify(done.body));
  f.advance(); await f.poll();
  assert.equal(f.slot().state, 'complete', JSON.stringify(f.slot()));
  assert.equal(f.slot().completed_count, 1);
  assert.equal(f.sqlite.prepare('SELECT runtime_hours FROM blower_history_assets WHERE tag_number=?').get(TAG).runtime_hours, 0.025);
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM blower_schedule_agent_progress_v1').get().n, 0);
  f.advance(100000); await f.poll();
  assert.equal(f.queue().length, 1);
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM shift_log_sessions').get().n, 0);
});

test('unregistered installation, bad Agent key, non-Blower lane, disabled and inactive owner fail closed', async t => {
  const f = await setup(t, { register: false });
  await f.poll();
  assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name LIKE 'blower_schedule_%'").get().n, 0);
  await f.browser('register', { expectedRevision: 0, confirmedPhysicalBco1: true });
  f.set(instant);
  await f.poll({ key: 'invalid', auth: false });
  await f.poll({ type: 'cofiring_daily' });
  assert.equal(f.slot(), undefined);
  f.sqlite.exec('UPDATE users SET is_active=0');
  await f.poll(); assert.equal(f.slot(), undefined);
  f.sqlite.exec('UPDATE users SET is_active=1');
  await f.browser('disable', { expectedRevision: 1 });
  f.advance(60000); await f.poll(); assert.equal(f.slot(), undefined);
  assert.equal(f.queue().length, 0);
});

test('an enabled schedule configured after midnight never backfills an earlier reservation', async t => {
  const f = await setup(t, { register: false });
  f.set(instant + 1000);
  await f.browser('register', { expectedRevision: 0, confirmedPhysicalBco1: true });
  await f.poll(); assert.equal(f.slot(), undefined);
  f.advance(86400000);
  await f.poll(); assert.equal(f.slot().slot_key, iso(instant + 86400000));
});

test('custom minute settings, multi-day offline catch-up, concurrent heartbeats and browser race', async t => {
  const f = await setup(t, { timing: { startTime: '00:23', intervalHours: 24 } });
  f.set(instant + 22 * 60000 + 59000);
  await f.poll(); assert.equal(f.slot(), undefined);
  const expected = instant + 3 * 86400000 + 23 * 60000;
  f.set(expected + 2 * 3600000);
  await Promise.all([f.poll(), f.poll(), f.poll()]);
  assert.equal(f.slot().slot_key, iso(expected));
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM blower_schedule_slots_v1').get().n, 1);
  f.sqlite.prepare("UPDATE shift_log_sessions SET expires_at=?").run(iso(expected + 86400000));
  const claimed = await f.browser('claim', { expectedRevision: 1, runToken: 'a'.repeat(64), slotKey: iso(expected) });
  assert.equal(claimed.acquired, false);
  await f.until(() => f.slot() && f.progress().phase === 'create');
  await Promise.all([f.poll(),f.poll()]);
  assert.equal(f.queue().length, 1);
  assert.equal(JSON.parse(f.slot().batch_receipt).requestedCount, 1);
});

test('a manual request holds the reservation without consuming it, then the Agent retries', async t => {
  const f = await setup(t); f.set(instant);
  f.sqlite.prepare(`INSERT INTO ois_data_requests
    (id,request_type,target_date,status,requested_by_id,requested_by_name,requested_at,expires_at,updated_at)
    VALUES('manual','blower_runtime_probe','2026-12-14','processing','operator','operator',?,?,?)`)
    .run(MIDNIGHT, iso(instant + 300000), MIDNIGHT);
  await f.poll(); assert.equal(f.slot(), undefined);
  f.sqlite.exec("UPDATE ois_data_requests SET status='failed' WHERE id='manual'");
  f.advance(); await f.poll();
  assert.equal(f.slot().state, 'running'); assert.equal(f.slot().slot_key, MIDNIGHT);
  assert.equal(f.queue().length, 1);
});

test('a live old tab receipt stays under its original ownership', async t => {
  const f = await setup(t); f.set(instant);
  const claim = await f.browser('claim', { expectedRevision: 1, slotKey: MIDNIGHT, runToken: '1'.repeat(64) });
  assert.equal(claim.acquired, true);
  const previous = f.slot();
  await f.poll(); f.advance(); await f.poll();
  assert.deepEqual(f.slot(), previous);
  assert.equal(f.queue().length, 0);
});

test('all 27 planning records survive separate polls, blocked assets retain their saved value', async t => {
  const f = await setup(t, { all: true });
  f.set(instant);
  await f.until(() => f.queue().length > 0 || f.slot()?.state === 'failed');
  assert.equal(f.slot().target_count, 27);
  assert.equal(f.queue().length, 1);
  assert.equal(f.progress().phase, 'create');
  const claim = await f.poll();
  assert.equal(claim.probe.assetTag, TAG);
  const done = await agentComplete(f.db, claim.id, validResult(claim));
  assert.equal(done.status, 200, JSON.stringify(done.body));
  await f.poll();
  assert.equal(f.slot().state, 'partial');
  assert.equal(f.slot().completed_count, 1);
  assert.equal(f.slot().target_count, 27);
  assert.equal(f.slot().failed_count, 0);
});

test('a settings change during planning stops the job, no new queries or later replay', async t => {
  const f = await setup(t); f.set(instant);
  await f.until(() => f.slot() && f.progress().phase === 'create');
  await f.browser('disable', { expectedRevision: 1 });
  await f.poll();
  assert.equal(f.slot().state, 'interrupted');
  assert.equal(f.queue().length, 0);
  f.advance(86400000); await f.poll();
  assert.equal(f.slot().state, 'interrupted');
});

test('a revoked owner at queue commit aborts the transaction including the schedule receipt', async t => {
  const f = await setup(t); f.set(instant);
  await f.until(() => f.slot() && f.progress().phase === 'create');
  const batch = f.db.batch.bind(f.db);
  f.db.batch = statements => {
    if (statements.some(s => s.sql.includes('BLOWER_SCHEDULE_BATCH_CAS_V1'))) f.sqlite.exec('UPDATE users SET is_active=0');
    return batch(statements);
  };
  await f.poll(); await f.poll();
  assert.equal(f.slot().batch_receipt, null); assert.equal(f.queue().length, 0);
  assert.equal(f.slot().state, 'interrupted');
});

test('lost batch response, failed checkpoint and lost apply acknowledgement recover without duplicating runtime', async t => {
  const f = await setup(t); f.set(instant);
  await f.until(() => f.slot() && f.progress().phase === 'create');
  const batch = f.db.batch.bind(f.db);
  let lost = 0;
  f.db.batch = async statements => {
    if (lost === 1 && statements.some(s => s.sql.includes('UPDATE blower_schedule_agent_progress_v1'))) {
      lost++; throw new Error('interrupted progress');
    }
    const answer = await batch(statements);
    if (lost === 0 && statements.some(s => s.sql.includes('BLOWER_SCHEDULE_BATCH_CAS_V1'))) {
      lost++; throw new Error('interrupted create acknowledgment');
    }
    return answer;
  };
  await f.poll();
  assert.equal(lost, 2);
  const id = f.queue()[0].id;
  assert.equal(JSON.parse(f.slot().batch_receipt).items[0].id, id);
  const claim = await f.poll();
  assert.equal(claim.id, id);
  const done = await agentComplete(f.db, id, validResult(claim));
  assert.equal(done.status, 200);
  f.advance(50000);
  const detail = async () => ({ ...claim, status: 'complete', requestedById: BROWSER_EMPLOYEE_NO });
  await runBlowerScheduleStep(f.db, { ...ops, detail, async apply(...args) {
    const applied = await ops.apply(...args);
    assert.equal(applied.status, 200);
    throw new Error('lost receipt acknowledgement');
  } });
  assert.equal(f.slot().state, 'running');
  const saved = f.sqlite.prepare('SELECT cycle_runtime_revision, runtime_hours FROM blower_history_assets WHERE tag_number=?').get(TAG);
  assert.equal(saved.runtime_hours, 0.025);
  f.advance(); await f.poll();
  assert.equal(f.slot().state, 'complete');
  assert.deepEqual(f.sqlite.prepare('SELECT cycle_runtime_revision, runtime_hours FROM blower_history_assets WHERE tag_number=?').get(TAG), saved);
  assert.equal(f.queue().length, 1);
});

test('open BCO1 browser checks the server status but never creates its own Agent-managed job', async t => {
  const f = await setup(t);
  f.set(instant);
  const calls = [];
  const storage = new Map([[schedule.DEVICE_KEY, DEVICE]]);
  const controller = schedule.createController({
    core, identity: () => ({ employeeNo: BROWSER_EMPLOYEE_NO, token: BROWSER_TOKEN }),
    storage: { getItem: key => storage.get(key) || null, setItem: (key,value) => storage.set(key,value),
      removeItem: key => storage.delete(key) },
    clock: Date.now, monotonicNow: () => Date.now() - instant, locks: { request() { throw Error('No lock expected'); } },
    api: async ({ body }) => { calls.push(body.operation); return f.browser(body.operation); }
  });
  await controller.tick();
  assert.equal(controller.snapshot().status?.agentDriven, true);
  assert.deepEqual(calls, ['status']);
  assert.equal(f.slot(), undefined);
  await f.poll();
  f.advance(30001); await controller.tick();
  assert.deepEqual(calls, ['status','status']);
  assert.equal(controller.snapshot().status.latestSlot.state, 'running');
  assert.equal(storage.size, 1);
});

test('all 27 verified bases create one incremental batch and apply one matching receipt per asset', async t => {
  const f = await setup(t, { all: true });
  const start = iso(instant - 3 * 86400000);
  f.set(instant - 3600000);
  f.sqlite.prepare(`UPDATE blower_history_assets SET last_replacement_at=?, cycle_start_state='legacy',
    cycle_started_at=NULL,cycle_start_revision='',cycle_runtime_revision='baseline-'||tag_number,
    cycle_runtime_hours=0,cycle_runtime_state='stopped',runtime_hours=0,is_running=0`).run(start);
  const tags = f.sqlite.prepare('SELECT tag_number FROM blower_history_assets WHERE enabled=1').all();
  assert.equal(tags.length, 27);
  for (const {tag_number: tag} of tags) {
    const signal = tag === TAG ? 'GSPOGE.ABB_DCS.003ETH03AN602XB04' : 'GSPOGE.ABB_DCS.' + tag + 'XB04';
    const created = await browserCreate(f.db, {
      action: 'create_blower_runtime_probe', unifiedRefresh: true, incrementalRefresh: true,
      requireIncrementalAppend: false, assetTag: tag, dataParcTag: signal, confirmRunSignal: true,
      startAt: start, expectedLastReplacementAt: start, expectedCycleStartState: 'legacy',
      expectedCycleStartedAt: '', expectedCycleStartRevision: '', expectedCycleRuntimeRevision: 'baseline-' + tag
    });
    assert.equal(created.status, 201, tag + ' ' + JSON.stringify(created.body));
    const claim = (await agentClaim(f.db)).body.items.excel;
    const done = await agentComplete(f.db, claim.id, validResult(claim,0));
    assert.equal(done.status, 200, tag + ' ' + JSON.stringify(done.body));
    const applied = await callApi(historyPost, f.db, new Request('https://test.invalid/api/blower-history', {
      method: 'POST', headers: { Authorization: 'Bearer ' + BROWSER_TOKEN, 'Content-Type':'application/json' },
      body: JSON.stringify({ action:'dataparc_runtime_sync', requestId:claim.id })
    }));
    assert.equal(applied.status, 200, tag + ' ' + JSON.stringify(applied.body));
  }
  f.sqlite.exec('DELETE FROM shift_log_sessions');
  f.set(instant);
  await f.until(() => f.slot()?.batch_receipt || f.slot()?.state === 'failed');
  assert.equal(f.slot().state, 'running', JSON.stringify(f.slot()));
  const receipt = JSON.parse(f.slot().batch_receipt);
  assert.equal(receipt.requestedCount, 27, JSON.stringify(receipt));
  assert.equal(receipt.items.length, 27);
  assert.equal(new Set(receipt.items.map(row => row.id.slice(0,45))).size, 1);
  const primary = await f.poll();
  const rest = await callApi(onRequestGet, f.db, new Request(
    'https://test.invalid/api/ois-data-requests?action=next_blower_batch&limit=26',
    { headers: { 'X-OIS-Agent-Key': 'multi-contract-agent-secret', 'X-OIS-Agent-Id': 'multi-contract-agent' } }));
  assert.equal(rest.status, 200, JSON.stringify(rest.body));
  const claims = [primary, ...rest.body.items];
  assert.deepEqual(claims.map(c=>c.id).sort(),receipt.items.map(r=>r.id).sort());
  for (const claim of claims) {
    assert.equal(Date.parse(claim.probe.startAt), instant - 3600000, claim.probe.assetTag);
    const done = await agentComplete(f.db, claim.id, validResult(claim,0));
    assert.equal(done.status, 200, JSON.stringify(done.body));
  }
  await f.until(() => f.slot().state !== 'running');
  assert.equal(f.slot().state, 'complete', JSON.stringify(f.slot()));
  assert.equal(f.slot().completed_count, 27);
  assert.equal(f.queue().length, 54);
  assert.equal(f.sqlite.prepare("SELECT COUNT(DISTINCT tag_number) n FROM blower_history_events WHERE source_log_id LIKE 'brb1_%'").get().n, 27);
});

test('no Blower page can seize an Agent reservation from an updated server, including cached tabs', async t => {
  const f = await setup(t);
  f.set(instant);
  const state = await f.browser('status');
  assert.equal(state.dueSlotAt, null);
  assert.equal(state.agentDueSlotAt, MIDNIGHT);
  await f.poll();
  const active = await f.browser('status');
  assert.equal(active.agentDueSlotAt, null);
  assert.equal(active.latestSlot.state, 'running');
});

test('a newly registered Limestone baseline does not reject other devices in the same batch', async t => {
  const f = await setup(t);
  f.sqlite.prepare(`UPDATE blower_history_assets SET enabled=1,last_replacement_at=?,cycle_start_state='legacy',
    cycle_started_at=NULL,cycle_start_revision='',cycle_runtime_revision='fixture-fresh',
    cycle_runtime_hours=0,runtime_hours=0,is_running=0 WHERE tag_number='203HRJ01AN601'`)
    .run(iso(instant - 86400000));
  f.set(instant);
  await f.until(() => f.slot()?.batch_receipt || f.slot()?.state === 'failed');
  assert.equal(f.slot().state, 'running', JSON.stringify(f.slot()));
  assert.equal(f.queue().length, 2);
  assert.deepEqual(JSON.parse(f.slot().batch_receipt).items.map(i=>i.assetTag).sort(), [TAG,'203HRJ01AN601']);
});

test('a changed request tag cannot apply a different result or enqueue a second batch', async t => {
  const f = await setup(t); f.set(instant);
  await f.until(() => f.slot()?.batch_receipt);
  f.sqlite.exec("UPDATE blower_runtime_probe_intents_v5 SET asset_tag='104ETH03AN601',dataparc_tag='GSPOGE.ABB_DCS.TEST_601'");
  for (let i = 0; i < 3; i++) { await runBlowerScheduleStep(f.db, ops); f.advance(); }
  assert.equal(f.slot().state, 'failed');
  assert.equal(f.queue().length, 1);
  assert.equal(f.sqlite.prepare('SELECT runtime_hours FROM blower_history_assets WHERE tag_number=?').get(TAG).runtime_hours, 77);
});

test('a failed Agent result is reported as a failure without changing the previous hours', async t => {
  const f = await setup(t); f.set(instant);
  await f.until(() => f.queue().length === 1);
  f.sqlite.exec("UPDATE ois_data_requests SET status='failed'");
  await f.poll(); f.advance(120000); await f.poll();
  assert.equal(f.slot().state, 'failed'); assert.equal(f.slot().failed_count, 1);
  assert.equal(f.queue().length, 1);
  assert.equal(f.sqlite.prepare('SELECT runtime_hours FROM blower_history_assets WHERE tag_number=?').get(TAG).runtime_hours, 77);
});

test('scheduled result routing preserves the fixed Seal and common zero-window apply path', async () => {
  const {validWindowSignal} = await import('../functions/_shared/blower-common-window-policy-v1.js');
  const {scheduledRuntimeRecoveryMetadata} = await import('../functions/_shared/blower-scheduled-recovery-v1.js');
  for (const [tag,version] of [['204HHL10AN611',1],['104HHL60AP611',2]]) {
    const prefix = 'completion-window-recovery-v'+version+':';
    const row = {request_id:'test-'+tag,asset_tag:tag,schema_version:1,dataparc_tag:'GSPOGE.ABB_DCS.'+tag+'XB04',
      window_start: iso(instant-3600000), window_end: MIDNIGHT, expected_last_replacement_at:iso(instant-86400000),
      expected_cycle_start_state:'legacy',expected_cycle_started_at:'',expected_cycle_start_revision:'signal-only-v1:r1',
      expected_cycle_runtime_revision:prefix+'saved', reuse_key:prefix+'signal-only-v1:'+'a'.repeat(64)};
    const expected = {id:row.request_id,assetTag:tag};
    const item = {id:row.request_id,status:'complete',requestType:'blower_runtime_probe',
      targetDate:['v1',tag,row.window_start,row.window_end].join('|'),
      probe:{...scheduledRuntimeRecoveryMetadata(row),requestId:row.request_id,assetTag:tag,schemaVersion:1,readOnly:true,
        requestType:'blower_runtime_probe',dataParcTag:row.dataparc_tag,startAt:row.window_start,endAt:row.window_end,
        expectedCycleRuntimeRevision:row.expected_cycle_runtime_revision}};
    const recovery = schedule.scheduledRecoveryPlan(expected,item,validWindowSignal);
    assert.deepEqual(recovery.body,{action:'apply_completion_window_runtime_recovery',requestId:row.request_id});
    item.probe.dataParcTag = 'GSPOGE.ABB_DCS.WRONG';
    assert.throws(() => schedule.scheduledRecoveryPlan(expected,item,validWindowSignal));
  }
});
