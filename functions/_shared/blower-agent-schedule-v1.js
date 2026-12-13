/* The authenticated Excel lane heartbeat is the clock. No user session or
 * local browser state is required. One bounded step per heartbeat, with a
 * durable cursor so that a later isolate can continue after interruption. */
import { validWindowSignal } from './blower-common-window-policy-v1.js';
import runtime from '../../maintenance/blower-unified-refresh.js';
import schedule from '../../maintenance/blower-schedule-v1.js';
import { claimScheduleSlot, slotStart, timingFor, readReceipt, CREATE_WINDOW_MS, RESUME_WINDOW_MS }
  from './blower-schedule-v1.js';

const iso = ms => new Date(ms).toISOString();
const AGENT = 'agent-v1:'; // Disjoint from every SHA-256 browser run hash.
const LEASE_MS = 45000;
const idleMinute = new WeakMap();
const minute = now => Math.floor(now / 60000);
const changed = result => Number(result?.meta?.changes) === 1;

async function scheduleState(db) {
  try {
    return await db.prepare(`SELECT c.*, t.interval_hours, t.start_minute,
      u.is_active, u.name, s.slot_key, s.state, s.run_hash
      FROM blower_schedule_config_v1 c
      LEFT JOIN blower_schedule_timing_v2 t ON t.singleton=c.singleton
      LEFT JOIN users u ON u.employee_no=c.registered_by
      LEFT JOIN blower_schedule_slots_v1 s ON s.slot_key=(
        SELECT slot_key FROM blower_schedule_slots_v1 ORDER BY slot_key DESC LIMIT 1)
      WHERE c.singleton=1`).first();
  } catch (error) {
    // Polling an installation without a BCO1 designation must not create one.
    if (/no such table:\s*(?:main\.)?blower_schedule_(config_v1|timing_v2|slots_v1)/i.test(String(error?.message))) return null;
    throw error;
  }
}

function eligible(config) {
  return config?.enabled === 1 && Number(config.is_active) === 1 &&
    Boolean(config.registered_by) && config.registered_by.length <= 100 &&
    /^[a-f0-9]{64}$/.test(config.device_hash) && Number.isSafeInteger(config.revision);
}

async function acquire(db, now) {
  if (idleMinute.get(db) === minute(now)) return null;
  const config = await scheduleState(db);
  const continuing = config?.state === 'running' && config.run_hash.startsWith(AGENT);
  let key = config?.slot_key;
  if (!continuing) {
    const start = eligible(config) ? slotStart(now, timingFor(config)) : NaN;
    if (!(start >= Date.parse(config?.updated_at)) || (key && key >= iso(start))) {
      // Aligned to a clock minute, never a rolling delay across midnight.
      idleMinute.set(db, minute(now));
      return null;
    }
    key = iso(start);
    await db.prepare(`CREATE TABLE IF NOT EXISTS blower_schedule_agent_progress_v1 (
      slot_key TEXT PRIMARY KEY, lease TEXT NOT NULL, lease_until INTEGER NOT NULL,
      progress TEXT NOT NULL)`).run();
    const claimed = await claimScheduleSlot(db, key, config.device_hash, config.registered_by,
      AGENT + crypto.randomUUID(), iso(now), config.revision);
    if (!changed(claimed)) return null;
  }

  const lease = crypto.randomUUID();
  // A new owner cannot take over while an earlier waitUntil step is live.
  const result = await db.prepare(`INSERT INTO blower_schedule_agent_progress_v1
    (slot_key,lease,lease_until,progress) SELECT slot_key,?,?,'{}' FROM blower_schedule_slots_v1
    WHERE slot_key=? AND state='running' AND run_hash LIKE 'agent-v1:%'
    ON CONFLICT(slot_key) DO UPDATE SET lease=excluded.lease,lease_until=excluded.lease_until
    WHERE blower_schedule_agent_progress_v1.lease_until <= ?`).bind(lease, now + LEASE_MS, key, now).run();
  if (!changed(result)) return null;
  const row = await db.prepare(`SELECT s.*,p.progress FROM blower_schedule_slots_v1 s
    JOIN blower_schedule_agent_progress_v1 p USING(slot_key)
    WHERE s.slot_key=? AND s.state='running' AND p.lease=?`).bind(key, lease).first();
  if (!row) return null;
  const guard = { slotKey: key, lease, deviceHash: row.device_hash, owner: row.owner_id,
    runHash: row.run_hash, revision: row.config_revision, claimedAt: row.claimed_at };
  const user = { employeeNo: row.owner_id, name: config.name, isAdmin: false, isSuperAdmin: false };
  const age = now - Date.parse(row.claimed_at);
  const allowed = eligible(config) && config.registered_by === row.owner_id &&
    config.device_hash === row.device_hash && config.revision === row.config_revision &&
    age >= 0 && age <= (row.batch_receipt ? RESUME_WINDOW_MS : CREATE_WINDOW_MS);
  return { row, guard, user, allowed, data: JSON.parse(row.progress) };
}

async function save(db, job, state) {
  const { guard, data } = job;
  const { target = 0, completed = 0, failed = 0 } = data;
  const args = [guard.slotKey, guard.lease];
  await db.batch([
    db.prepare(`UPDATE blower_schedule_slots_v1 SET state=?,target_count=?,completed_count=?,
      failed_count=?,updated_at=? WHERE slot_key=? AND state='running' AND run_hash=?
      AND EXISTS (SELECT 1 FROM blower_schedule_agent_progress_v1 WHERE slot_key=? AND lease=?)`)
      .bind(state, target, completed, failed, iso(Date.now()), guard.slotKey, guard.runHash, ...args),
    state === 'running'
      ? db.prepare(`UPDATE blower_schedule_agent_progress_v1 SET lease='',lease_until=0,progress=?
          WHERE slot_key=? AND lease=?`).bind(JSON.stringify(data), ...args)
      : db.prepare('DELETE FROM blower_schedule_agent_progress_v1 WHERE slot_key=? AND lease=?').bind(...args)
  ]);
}

function outcome(data) {
  if (!data.target || data.failed === data.target) return 'failed';
  return data.completed === data.target && data.logsComplete ? 'complete' : 'partial';
}

async function payload(response) {
  const body = await response.json();
  if (!response.ok || body?.ok !== true) throw Object.assign(new Error('Blower schedule step rejected'),
    { code: body?.code, status: response.status });
  return body;
}

async function advanceLogs(db, ops, job) {
  const { data, user } = job;
  const phase = data.phase || 'replacement';
  // The incremental log reader stores its own source receipts. Keep its
  // snapshot window across polls and never silently declare a backlog complete.
  const page = await payload(await ops.logs(db, user, {
    action: 'latest_logs_step', incrementalLogs: true, phase, limit: 2,
    window: data.window || null, autoApplyConfirmedReplacements: phase === 'replacement'
  }));
  if (page.version !== 'bounded-logs-v1' || page.phase !== phase || !page.window ||
      typeof page.done !== 'boolean' || page.incrementalLogs !== true) throw new Error('Invalid log step');
  data.window = page.window;
  data.logsComplete = page.done && phase === 'operation';
  data.phase = page.done && phase === 'replacement' ? 'operation' : phase;
  if (data.logsComplete || Date.now() - Date.parse(job.guard.claimedAt) >= 120000) {
    Object.assign(data, { phase: 'plan', cursor: '', requests: [], target: 0, completed: 0, failed: 0 });
  }
  return 'running';
}

async function advancePlan(db, ops, job) {
  const { data, user } = job;
  const page = await payload(await ops.page(db, user, data.cursor, 2));
  if (page.version !== 'blower-refresh-state-page-v1' || page.permissions?.canWrite !== true ||
      page.user?.employeeNo !== user.employeeNo || !Array.isArray(page.assets) || page.assets.length > 2 ||
      typeof page.done !== 'boolean' || !Number.isFinite(Date.parse(page.generatedAt)) ||
      page.assets.some((a, i) => !a || typeof a.tagNumber !== 'string' ||
        a.tagNumber <= (i ? page.assets[i-1].tagNumber : data.cursor) ||
        typeof a.hasUnverifiedDataParcHistory !== 'boolean' || !Object.hasOwn(a, 'dataParcRuntimeBasis')) ||
      (page.done ? page.nextCursor !== null : !page.assets.length || page.nextCursor !== page.assets.at(-1).tagNumber)) {
    throw new Error('Invalid Blower planning page');
  }
  const plan = await schedule.planScheduleAssets(runtime, page, async () => ({
    ok: true, version: 'limestone-run-ledger-v1', items: await ops.tracking(db)
  }));
  if (data.target + plan.targetCount > 27) throw new Error('Unexpected Blower asset count');
  // A fresh Limestone baseline can use the normal initial interval only
  // if no previous measured history needs protection. Never force a rebuild.
  const safeTasks = plan.tasks.filter(task => !task.limestoneAutoRebuild ||
    (!task.asset.dataParcRuntimeBasis && !task.asset.hasUnverifiedDataParcHistory));
  data.requests.push(...runtime.scheduledRequests(safeTasks));
  data.target += plan.targetCount;
  data.completed += plan.skipped.filter(item => item.status === 'complete').length;
  data.failed += plan.skipped.filter(item => item.status === 'failed').length;
  data.cursor = page.nextCursor;
  if (page.done) {
    if (!data.requests.length) return outcome(data);
    data.phase = 'create';
  }
  return 'running';
}

async function applyResult(db, ops, job, expected) {
  const { user } = job;
  const item = await ops.detail(db, expected.id);
  if (item?.id !== expected.id || item.requestType !== 'blower_runtime_probe' ||
      item.requestedById !== user.employeeNo || item.probe?.requestId !== expected.id ||
      item.probe?.assetTag !== expected.assetTag) throw new Error('Invalid stored request');
  if (item.status === 'failed') return false;
  if (item.status !== 'complete') throw new Error('Blower result unavailable');
  const recovery = schedule.scheduledRecoveryPlan(expected, item, validWindowSignal);
  const applied = await payload(await ops.apply(db, user, recovery?.body || {
    action: item.probe.limestoneTrackingOnly === true ? 'limestone_run_track_apply' : 'dataparc_runtime_sync',
    requestId: expected.id
  }));
  if (recovery) schedule.verifyRecoveryApplied(applied, { ...expected, recovery });
  return true;
}

async function advanceReceipt(db, ops, job) {
  const { data, row } = job;
  const receipt = readReceipt(row);
  if (data.phase === 'create') {
    // This also handles a lost response after atomic queue + receipt commit.
    const tags = new Set(data.requests.map(request => request.assetTag));
    if (receipt.requestedCount !== tags.size || receipt.items.some(item => !tags.has(item.assetTag)) ||
        receipt.upToDateTags.some(tag => !tags.has(tag))) throw new Error('Blower receipt mismatch');
    const count = await db.prepare(`SELECT COUNT(*) AS n FROM json_each(?) e
      JOIN ois_data_requests q ON q.id=json_extract(e.value,'$.id')
      JOIN blower_runtime_probe_intents_v5 i ON i.request_id=q.id
      WHERE q.request_type='blower_runtime_probe' AND q.requested_by_id=?
        AND i.asset_tag=json_extract(e.value,'$.assetTag')`)
      .bind(JSON.stringify(receipt.items), job.user.employeeNo).first();
    if (Number(count?.n) !== receipt.items.length) throw new Error('Stored Blower identity mismatch');
    data.completed += receipt.upToDateTags.length;
    data.phase = 'apply';
    data.index = 0;
    delete data.requests;
  }
  if (data.phase !== 'apply' || !Number.isSafeInteger(data.index)) throw new Error('Invalid result cursor');
  const expected = receipt.items[data.index];
  if (!expected) return outcome(data);
  const status = await db.prepare(`SELECT status,expires_at FROM ois_data_requests
    WHERE id=? AND request_type='blower_runtime_probe' AND requested_by_id=?`)
    .bind(expected.id, job.user.employeeNo).first();
  if (['pending','processing'].includes(status?.status) && Date.parse(status.expires_at) >= Date.now()) return 'running';
  try {
    if (['pending','processing'].includes(status?.status)) data.failed++;
    else if (await applyResult(db, ops, job, expected)) data.completed++;
    else data.failed++;
  } catch (error) {
    if ([401,403].includes(error.status)) return 'interrupted';
    // A retry always uses the same durable id. Apply handlers verify previous
    // commits so a lost acknowledgement cannot add the same runtime twice.
    if ((!error.status || error.status >= 500 || error.status === 429) && (data.retries || 0) < 2) throw error;
    data.failed++;
  }
  data.index++;
  return data.index === receipt.items.length ? outcome(data) : 'running';
}

async function step(db, ops, job) {
  const { data, guard, row, user } = job;
  if (!job.allowed) return 'interrupted';
  if (row.batch_receipt) return advanceReceipt(db, ops, job);
  if (data.phase === 'plan') return advancePlan(db, ops, job);
  if (data.phase === 'create') {
    // A manual run could have started during planning. The transaction
    // checks again before committing its unique receipt and queue rows.
    const busy = await db.prepare(`SELECT 1 FROM ois_data_requests WHERE request_type='blower_runtime_probe'
      AND status IN ('pending','processing') AND (julianday(expires_at) IS NULL OR julianday(expires_at)>=julianday(?))
      LIMIT 1`).bind(iso(Date.now())).first();
    if (!busy) await payload(await ops.create(user, guard, data.requests));
    return 'running';
  }
  return advanceLogs(db, ops, job);
}

export async function runBlowerScheduleStep(db, ops) {
  const job = await acquire(db, Date.now());
  if (!job) return;
  let state;
  try {
    state = await step(db, ops, job);
    job.data.retries = 0;
  } catch (error) {
    job.data.retries = (job.data.retries || 0) + 1;
    // Never turn an uncertain queue commit into a failed slot without
    // first re-reading its durable server receipt.
    if (job.data.phase === 'create' && !job.row.batch_receipt) {
      const accepted = await db.prepare('SELECT batch_receipt FROM blower_schedule_slots_v1 WHERE slot_key=?')
        .bind(job.guard.slotKey).first();
      if (accepted?.batch_receipt) job.data.retries = 0;
    }
    state = job.data.retries >= 3 ? (job.data.completed ? 'partial' : 'failed') : 'running';
    console.error('Blower Agent schedule', job.data.phase || 'replacement', Number(error.status) || 0,
      String(error.code || 'step_error').slice(0, 80));
  }
  await save(db, job, state);
}
