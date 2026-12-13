/* BLOWER_SCHEDULE_V2
 * BCO1 configures the KST cadence. The Agent heartbeat drives new slots.
 * Existing browser-owned receipts retain the original recovery contract.
 * This module never creates or changes a DataPARC request or a Blower result.
 */
const VERSION = 'blower-schedule-v2';
const INTERVAL_HOURS = Object.freeze([1, 2, 3, 4, 6, 8, 12, 24]);
const DEFAULT_TIMING = Object.freeze({ intervalHours: 24, startTime: '00:00', timeZone: 'Asia/Seoul' });
const KST_MS = 9 * 60 * 60 * 1000;
// V3Q: a still-unclaimed current slot remains due until the next interval.
// Missed intervals are coalesced; no historical slot backlog is replayed.
const CREATE_WINDOW_MS = 10 * 60 * 1000;
const RESUME_WINDOW_MS = 24 * 60 * 60 * 1000;
const KEY = /^[a-f0-9]{64}$/;
const TERMINAL = ['complete', 'partial', 'failed', 'interrupted'];
const isKey = value => typeof value === 'string' && KEY.test(value);
const clockValue = value => typeof value === 'string' ? Date.parse(value) :
  value instanceof Date ? value.getTime() : Number(value);

function normalizeTiming(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== 2 || !Object.hasOwn(value, 'intervalHours') || !Object.hasOwn(value, 'startTime') ||
      !INTERVAL_HOURS.includes(value.intervalHours) || typeof value.startTime !== 'string' ||
      !/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(value.startTime)) return null;
  return { intervalHours: value.intervalHours, startTime: value.startTime, timeZone: 'Asia/Seoul' };
}
function timingFor(config) {
  if (config?.interval_hours == null && config?.start_minute == null) return { ...DEFAULT_TIMING };
  if (!INTERVAL_HOURS.includes(config?.interval_hours) || !Number.isInteger(config?.start_minute) ||
      config.start_minute < 0 || config.start_minute > 1439) throw error('invalid_stored_timing', '저장된 자동조회 시각을 확인할 수 없습니다.');
  return { intervalHours: config.interval_hours,
    startTime: String(Math.floor(config.start_minute / 60)).padStart(2, '0') + ':' + String(config.start_minute % 60).padStart(2, '0'),
    timeZone: 'Asia/Seoul' };
}
function timingMinute(timing) {
  const [hour, minute] = timing.startTime.split(':').map(Number);
  return hour * 60 + minute;
}
function slotStart(now, timing = DEFAULT_TIMING) {
  const period = timing.intervalHours * 60 * 60 * 1000;
  const offset = timingMinute(timing) * 60 * 1000;
  return Math.floor((now + KST_MS - offset) / period) * period - KST_MS + offset;
}
function slotSummary(row) {
  if (!row) return null;
  return {
    slotKey: row.slot_key, state: row.state, claimedAt: row.claimed_at,
    updatedAt: row.updated_at, targetCount: row.target_count,
    completedCount: row.completed_count, failedCount: row.failed_count
  };
}
async function digest(value) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
}
function changes(result) {
  return Number(result?.meta?.changes || 0);
}
function sameDevice(config, deviceHash) {
  return Boolean(deviceHash && config?.device_hash === deviceHash);
}
function owns(row, owner, deviceHash, runHash) {
  return Boolean(row && row.owner_id === owner && row.device_hash === deviceHash && row.run_hash === runHash);
}
async function ensureSchema(db) {
  await db.prepare(`CREATE TABLE IF NOT EXISTS blower_schedule_config_v1 (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
    device_hash TEXT NOT NULL, revision INTEGER NOT NULL CHECK (revision > 0),
    registered_by TEXT NOT NULL, updated_at TEXT NOT NULL
  )`).run();
  // A separate additive table preserves existing config rows and all receipts.
  // Absence means the new default: once daily at 00:00 KST.
  await db.prepare(`CREATE TABLE IF NOT EXISTS blower_schedule_timing_v2 (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    interval_hours INTEGER NOT NULL CHECK (interval_hours IN (1,2,3,4,6,8,12,24)),
    start_minute INTEGER NOT NULL CHECK (start_minute BETWEEN 0 AND 1439)
  )`).run();
  await db.prepare(`CREATE TABLE IF NOT EXISTS blower_schedule_slots_v1 (
    slot_key TEXT PRIMARY KEY, device_hash TEXT NOT NULL, owner_id TEXT NOT NULL,
    run_hash TEXT NOT NULL, config_revision INTEGER NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('running','complete','partial','failed','interrupted')),
    claimed_at TEXT NOT NULL, updated_at TEXT NOT NULL, batch_receipt TEXT,
    target_count INTEGER NOT NULL DEFAULT 0 CHECK (target_count BETWEEN 0 AND 1000),
    completed_count INTEGER NOT NULL DEFAULT 0 CHECK (completed_count BETWEEN 0 AND 1000),
    failed_count INTEGER NOT NULL DEFAULT 0 CHECK (failed_count BETWEEN 0 AND 1000),
    CHECK (completed_count + failed_count <= target_count)
  )`).run();
  await db.prepare(`CREATE TABLE IF NOT EXISTS blower_schedule_assertions_v1 (
    required INTEGER NOT NULL
  )`).run();
}
function loadConfig(db) {
  return db.prepare(`SELECT config.*, timing.interval_hours, timing.start_minute
    FROM blower_schedule_config_v1 AS config LEFT JOIN blower_schedule_timing_v2 AS timing
      ON timing.singleton = config.singleton WHERE config.singleton = 1`).first();
}
function loadSlot(db, key) {
  return db.prepare('SELECT * FROM blower_schedule_slots_v1 WHERE slot_key = ?').bind(key).first();
}
function error(code, message, status = 409) {
  return Object.assign(new Error(message), { code, status });
}
function validMetadata(metadata) {
  return Boolean(metadata && typeof metadata === 'object' && !Array.isArray(metadata) &&
    Object.keys(metadata).length === 3 && ['deviceKey', 'runToken', 'slotKey'].every(key => Object.hasOwn(metadata, key)) &&
    isKey(metadata.deviceKey) && isKey(metadata.runToken) &&
    typeof metadata.slotKey === 'string' && Number.isFinite(Date.parse(metadata.slotKey)) &&
    new Date(metadata.slotKey).toISOString() === metadata.slotKey);
}
function receiptValue(receipt) {
  if (!receipt || receipt.version !== 1 || !Number.isSafeInteger(receipt.requestedCount) ||
      receipt.requestedCount < 0 || receipt.requestedCount > 27 || !Array.isArray(receipt.items) ||
      !Array.isArray(receipt.upToDateTags) || receipt.items.length + receipt.upToDateTags.length !== receipt.requestedCount) {
    throw error('invalid_batch_receipt', '자동조회 요청 기록이 올바르지 않습니다.', 400);
  }
  const tags = new Set(), ids = new Set();
  const tag = value => typeof value === 'string' && /^[A-Z0-9]{1,40}$/.test(value) && !tags.has(value) && Boolean(tags.add(value));
  const items = receipt.items.map(item => {
    if (!item || typeof item.id !== 'string' || !/^[A-Za-z0-9:_-]{1,200}$/.test(item.id) || ids.has(item.id) || !tag(item.assetTag)) {
      throw error('invalid_batch_receipt', '자동조회 요청 기록이 올바르지 않습니다.', 400);
    }
    ids.add(item.id);
    return { id: item.id, assetTag: item.assetTag };
  });
  const upToDateTags = receipt.upToDateTags.map(value => {
    if (!tag(value)) throw error('invalid_batch_receipt', '자동조회 요청 기록이 올바르지 않습니다.', 400);
    return value;
  });
  return { version: 1, requestedCount: receipt.requestedCount, items, upToDateTags };
}
function readReceipt(row) {
  return row?.batch_receipt ? receiptValue(JSON.parse(row.batch_receipt)) : null;
}

// The caller must append these statements to the SAME database.batch as all
// corresponding request inserts/reuses. A successful pre-read is not a lock.
export async function prepareScheduledBatch(database, user, metadata, now = Date.now()) {
  const owner = typeof user?.employeeNo === 'string' ? user.employeeNo.trim() : '';
  if (!owner || owner.length > 100) throw error('authentication_required', '로그인이 필요합니다.', 401);
  if (!validMetadata(metadata)) throw error('invalid_run', '자동조회 실행 정보가 올바르지 않습니다.', 400);
  await ensureSchema(database);
  const deviceHash = await digest(metadata.deviceKey), runHash = await digest(metadata.runToken);
  const config = await loadConfig(database), row = await loadSlot(database, metadata.slotKey);
  if (!config?.enabled || !sameDevice(config, deviceHash) || !owns(row, owner, deviceHash, runHash)) {
    throw error('run_not_owned', '이 로그인에서 시작한 자동조회가 아닙니다.', 403);
  }
  const clock = clockValue(now);
  const age = clock - Date.parse(row.claimed_at);
  if (!Number.isFinite(age) || age < 0 || age > CREATE_WINDOW_MS || row.state !== 'running' ||
      row.config_revision !== config.revision || row.batch_receipt !== null) {
    throw error('run_not_creatable', '이 자동조회에서 새 요청을 시작할 수 없습니다. 기존 요청 기록을 확인해 주세요.');
  }
  return Object.freeze({ slotKey: metadata.slotKey, deviceHash, runHash, owner,
    revision: config.revision, claimedAt: row.claimed_at });
}

export function scheduledBatchStatements(database, guard, receipt, now = Date.now()) {
  const value = JSON.stringify(receiptValue(receipt));
  const clock = clockValue(now);
  if (!Number.isFinite(clock)) throw error('invalid_clock', '자동조회 시각을 확인할 수 없습니다.');
  const timestamp = new Date(clock).toISOString();
  const earliestClaim = new Date(clock - CREATE_WINDOW_MS).toISOString();
  const predicate = `slot_key = ? AND owner_id = ? AND device_hash = ? AND run_hash = ?
    AND config_revision = ? AND state = 'running' AND batch_receipt IS NULL
    AND claimed_at = ? AND claimed_at >= ? AND claimed_at <= ?
    AND EXISTS (SELECT 1 FROM blower_schedule_config_v1 AS config WHERE singleton = 1
      AND enabled = 1 AND config.device_hash = blower_schedule_slots_v1.device_hash
      AND revision = blower_schedule_slots_v1.config_revision)`;
  const agentCheck = guard.lease ? `
    AND EXISTS (SELECT 1 FROM blower_schedule_agent_progress_v1 AS progress
      JOIN users AS u ON u.employee_no = blower_schedule_slots_v1.owner_id AND u.is_active = 1
      WHERE progress.slot_key = blower_schedule_slots_v1.slot_key AND progress.lease = ?)
    AND NOT EXISTS (SELECT 1 FROM ois_data_requests
      WHERE request_type = 'blower_runtime_probe' AND status IN ('pending', 'processing')
        AND (expires_at IS NULL OR julianday(expires_at) IS NULL OR julianday(expires_at) >= julianday(?)))` : '';
  const bindings = [guard.slotKey, guard.owner, guard.deviceHash, guard.runHash, guard.revision,
    guard.claimedAt, earliestClaim, timestamp, ...(guard.lease ? [guard.lease, timestamp] : [])];
  return [
    // Valid batches insert zero rows; an invalid guard violates NOT NULL and
    // aborts the entire transaction before any request or receipt mutation.
    database.prepare(`/* BLOWER_SCHEDULE_BATCH_CAS_V1 */
      INSERT INTO blower_schedule_assertions_v1 (required)
      SELECT NULL WHERE NOT EXISTS (SELECT 1 FROM blower_schedule_slots_v1 WHERE ${predicate}${agentCheck})`).bind(...bindings),
    database.prepare(`UPDATE blower_schedule_slots_v1 SET batch_receipt = ?, updated_at = ?
      WHERE ${predicate}${agentCheck}`).bind(value, timestamp, ...bindings)
  ];
}

export function isScheduledBatchConflict(cause) {
  return /NOT NULL constraint failed:\s*blower_schedule_assertions_v1\.required/i.test(String(cause?.message || cause));
}
// Both runners share the same busy-queue barrier and unique KST slot.
export function claimScheduleSlot(db, slotKey, deviceHash, owner, runHash, serverNow, revision) {
  return db.prepare(`INSERT INTO blower_schedule_slots_v1
    (slot_key, device_hash, owner_id, run_hash, config_revision, state, claimed_at, updated_at)
    SELECT ?, ?, ?, ?, revision, 'running', ?, ? FROM blower_schedule_config_v1
    WHERE singleton = 1 AND enabled = 1 AND device_hash = ? AND revision = ?
      AND NOT EXISTS (SELECT 1 FROM ois_data_requests
        WHERE request_type = 'blower_runtime_probe' AND status IN ('pending', 'processing')
          AND (expires_at IS NULL OR julianday(expires_at) IS NULL OR julianday(expires_at) >= julianday(?)))
    ON CONFLICT(slot_key) DO NOTHING`)
    .bind(slotKey, deviceHash, owner, runHash, serverNow, serverNow, deviceHash, revision, serverNow).run();
}

export { slotStart, timingFor, readReceipt, CREATE_WINDOW_MS, RESUME_WINDOW_MS };

async function statusData(db, config, deviceHash, now) {
  const timing = timingFor(config);
  const latest = await db.prepare('SELECT * FROM blower_schedule_slots_v1 ORDER BY slot_key DESC LIMIT 1').first();
  const currentStart = slotStart(now, timing);
  const currentKey = new Date(currentStart).toISOString();
  const effectiveAt = Date.parse(config?.updated_at || '');
  const eligible = config?.enabled === 1 && sameDevice(config, deviceHash) &&
    Number.isFinite(effectiveAt) && currentStart >= effectiveAt;
  const current = eligible ? await loadSlot(db, currentKey) : null;
  return {
    enabled: config?.enabled === 1, revision: config?.revision || 0,
    ...(config?.enabled === 1 ? { agentDriven: true, agentDueSlotAt: eligible && !current ? currentKey : null } : {}),
    thisDevice: sameDevice(config, deviceHash),
    timing, nextSlotAt: new Date(currentStart + timing.intervalHours * 60 * 60 * 1000).toISOString(),
    // Returning null here keeps cached V3Q tabs from consuming a new slot
    // just before a user closes the tab. Old owned receipts can still finish.
    dueSlotAt: null,
    latestSlot: slotSummary(latest)
  };
}

export async function handleBlowerSchedule(context, user, body) {
  const now = Date.now();
  const serverNow = new Date(now).toISOString();
  const reply = (data, status = 200) => new Response(JSON.stringify({ version: VERSION, serverNow, ...data }), {
    status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  });
  const fail = (code, message, status = 400) => reply({ ok: false, code, message }, status);
  const owner = typeof user?.employeeNo === 'string' ? user.employeeNo.trim() : '';
  if (!owner || owner.length > 100) return fail('authentication_required', '로그인이 필요합니다.', 401);
  if (String(context.request?.headers?.get('X-GS-Client-Mode') || '').trim().toLowerCase() === 'mobile-monitoring') {
    return fail('mobile_read_only', '자동조회 설정은 PC에서만 사용할 수 있습니다.', 403);
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return fail('invalid_body', '요청 형식이 올바르지 않습니다.');
  const operation = body.operation;
  if (!['status', 'register', 'configure', 'disable', 'claim', 'check', 'finish'].includes(operation)) {
    return fail('invalid_operation', '자동조회 작업이 올바르지 않습니다.');
  }
  // A cached V1 browser must not consume a slot using its former four-hour clock.
  // Owned receipt recovery remains valid after deployment and configuration changes.
  if (['register', 'configure', 'disable', 'claim'].includes(operation) && body.scheduleVersion !== 2) {
    return fail('client_update_required', '자동조회 설정이 업데이트됐습니다. Ctrl+F5로 새로고침해 주세요.', 409);
  }
  const requestedTiming = body.timing === undefined ? null : normalizeTiming(body.timing);
  if ((body.timing !== undefined && !requestedTiming) || (operation === 'configure' && !requestedTiming) ||
      (body.timing !== undefined && !['register', 'configure'].includes(operation))) {
    return fail('invalid_timing', '조회 주기와 한국시간 기준 실행 시각을 확인해 주세요.');
  }
  if ((operation !== 'status' || body.deviceKey !== undefined) && !isKey(body.deviceKey)) {
    return fail('invalid_device_key', '이 PC의 자동조회 등록 정보가 올바르지 않습니다.');
  }
  if (['register', 'configure', 'disable', 'claim'].includes(operation) &&
      (!Number.isSafeInteger(body.expectedRevision) || body.expectedRevision < 0 || body.expectedRevision >= Number.MAX_SAFE_INTEGER)) {
    return fail('invalid_revision', '자동조회 설정 버전을 다시 확인해 주세요.');
  }
  if (operation === 'register' && body.confirmedPhysicalBco1 !== true) {
    return fail('physical_bco1_confirmation_required', '현재 PC가 BCO1 컴퓨터인지 확인해 주세요.');
  }
  if (['claim', 'check', 'finish'].includes(operation) &&
      (!isKey(body.runToken) || typeof body.slotKey !== 'string' ||
       !Number.isFinite(Date.parse(body.slotKey)) || new Date(body.slotKey).toISOString() !== body.slotKey)) {
    return fail('invalid_run', '자동조회 실행 정보가 올바르지 않습니다.');
  }
  if (operation === 'check' && !['create', 'resume'].includes(body.purpose)) {
    return fail('invalid_purpose', '자동조회 확인 목적이 올바르지 않습니다.');
  }
  if (operation === 'finish') {
    const counts = [body.targetCount, body.completedCount, body.failedCount];
    if (!TERMINAL.includes(body.status) || counts.some(v => !Number.isSafeInteger(v) || v < 0 || v > 1000) ||
        body.completedCount + body.failedCount > body.targetCount ||
        (body.status === 'complete' && (body.completedCount !== body.targetCount || body.failedCount !== 0))) {
      return fail('invalid_result', '자동조회 완료 건수가 올바르지 않습니다.');
    }
  }

  try {
    const db = context.env?.DB;
    if (!db) return fail('storage_unavailable', '자동조회 상태를 확인할 수 없습니다. 잠시 후 다시 시도해 주세요.', 503);
    const deviceHash = body.deviceKey ? await digest(body.deviceKey) : '';
    const runHash = body.runToken ? await digest(body.runToken) : '';
    await ensureSchema(db);
    let config = await loadConfig(db);
    if (operation === 'status') return reply({ ok: true, ...await statusData(db, config, deviceHash, now) });

    if (['register', 'configure', 'disable'].includes(operation)) {
      if (operation === 'configure' && !sameDevice(config, deviceHash)) {
        return fail('device_not_designated', '등록된 BCO1 PC에서 자동조회 시간을 설정해 주세요.', 403);
      }
      if (operation === 'disable' && !sameDevice(config, deviceHash) && user.isSuperAdmin !== true) {
        return fail('device_not_designated', '등록된 BCO1 PC에서 자동조회를 해제해 주세요.', 403);
      }
      if (operation === 'disable') {
        const result = await db.prepare(`UPDATE blower_schedule_config_v1 SET enabled = 0, revision = revision + 1,
          updated_at = ? WHERE singleton = 1 AND revision = ? AND (device_hash = ? OR ? = 1)`)
          .bind(serverNow, body.expectedRevision, deviceHash, user.isSuperAdmin === true ? 1 : 0).run();
        if (changes(result) !== 1) return fail('configuration_changed', '자동조회 설정이 변경됐습니다. 현재 설정을 다시 확인해 주세요.', 409);
      } else {
        const timing = requestedTiming || timingFor(config);
        const first = operation === 'register' && body.expectedRevision === 0;
        const predicate = first ? 'NOT EXISTS (SELECT 1 FROM blower_schedule_config_v1 WHERE singleton = 1)' :
          `EXISTS (SELECT 1 FROM blower_schedule_config_v1 WHERE singleton = 1 AND revision = ?${operation === 'configure' ? ' AND device_hash = ?' : ''})`;
        const guardArgs = first ? [] : [body.expectedRevision, ...(operation === 'configure' ? [deviceHash] : [])];
        const guard = db.prepare(`/* BLOWER_SCHEDULE_SETTINGS_CAS_V2 */
          INSERT INTO blower_schedule_assertions_v1 (required) SELECT NULL WHERE NOT (${predicate})`).bind(...guardArgs);
        const update = first ? db.prepare(`INSERT INTO blower_schedule_config_v1
          (singleton, enabled, device_hash, revision, registered_by, updated_at) VALUES (1,1,?,1,?,?)`)
          .bind(deviceHash, owner, serverNow) : operation === 'register' ?
          db.prepare(`UPDATE blower_schedule_config_v1 SET enabled = 1, device_hash = ?, revision = revision + 1,
            registered_by = ?, updated_at = ? WHERE singleton = 1 AND revision = ?`)
            .bind(deviceHash, owner, serverNow, body.expectedRevision) :
          db.prepare(`UPDATE blower_schedule_config_v1 SET revision = revision + 1, updated_at = ?
            WHERE singleton = 1 AND revision = ? AND device_hash = ?`)
            .bind(serverNow, body.expectedRevision, deviceHash);
        try {
          await db.batch([guard, update,
            db.prepare(`INSERT INTO blower_schedule_timing_v2(singleton,interval_hours,start_minute) VALUES(1,?,?)
              ON CONFLICT(singleton) DO UPDATE SET interval_hours=excluded.interval_hours,start_minute=excluded.start_minute`)
              .bind(timing.intervalHours, timingMinute(timing))]);
        } catch (cause) {
          if (isScheduledBatchConflict(cause)) return fail('configuration_changed', '자동조회 설정이 변경됐습니다. 현재 설정을 다시 확인해 주세요.', 409);
          throw cause;
        }
      }
      config = await loadConfig(db);
      return reply({ ok: true, ...await statusData(db, config, deviceHash, now) });
    }

    // Finishing an already authorized request is allowed after the scheduler is
    // disabled/replaced. It cannot authorize another query or alter query data.
    if (operation !== 'finish' && (!config?.enabled || !sameDevice(config, deviceHash))) {
      return fail('device_not_designated', '이 PC는 자동조회가 켜진 BCO1 PC가 아닙니다.', 403);
    }
    if (operation === 'claim') {
      if (body.expectedRevision !== config.revision) return fail('configuration_changed', '자동조회 설정이 변경됐습니다. 현재 설정을 다시 확인해 주세요.', 409);
      const start = slotStart(now, timingFor(config));
      const effectiveAt = Date.parse(config.updated_at);
      if (body.slotKey !== new Date(start).toISOString() || now < start ||
          !Number.isFinite(effectiveAt) || start < effectiveAt) {
        return fail('outside_slot_window', '지정된 자동조회 시작 시간이 아닙니다.', 409);
      }
      // A single SQL statement checks the current designation, revision, main
      // request queue and durable slot uniqueness at the insertion boundary.
      // Missing/inaccessible request storage is an error, never an idle queue.
      const result = await claimScheduleSlot(db, body.slotKey, deviceHash, owner, runHash, serverNow, config.revision);
      if (changes(result) === 1) return reply({ ok: true, acquired: true, slotKey: body.slotKey, claimedAt: serverNow });
      const current = await loadConfig(db);
      if (!current?.enabled || !sameDevice(current, deviceHash) || current.revision !== config.revision) {
        return fail('configuration_changed', '자동조회 설정이 변경됐습니다. 현재 설정을 다시 확인해 주세요.', 409);
      }
      const existing = await loadSlot(db, body.slotKey);
      if (existing) return reply({ ok: true, acquired: false, code: 'slot_already_claimed', slotKey: body.slotKey });
      return fail('blower_busy', 'Blower 조회가 진행 중이어서 이번 자동조회 시작을 보류합니다.', 409);
    }

    let row = await loadSlot(db, body.slotKey);
    if (!row && operation === 'check') return fail('run_not_found', '이 자동조회 실행 기록이 없습니다.', 404);
    if (!owns(row, owner, deviceHash, runHash)) return fail('run_not_owned', '이 로그인에서 시작한 자동조회가 아닙니다.', 403);
    if (operation === 'check') {
      const age = now - Date.parse(row.claimed_at);
      const maxAge = body.purpose === 'create' ? CREATE_WINDOW_MS : RESUME_WINDOW_MS;
      if (!Number.isFinite(age) || age < 0 || age > maxAge) return fail('run_expired', '자동조회 실행 확인 시간이 지났습니다.', 409);
      if (body.purpose === 'create' && (row.state !== 'running' || row.config_revision !== config.revision || row.batch_receipt !== null)) {
        return fail('run_not_creatable', '이 자동조회에서 새 요청을 시작할 수 없습니다.', 409);
      }
      return reply({ ok: true, allowed: true, purpose: body.purpose, ...slotSummary(row), batchReceipt: readReceipt(row) });
    }

    if (row.state === 'running') {
      await db.prepare(`UPDATE blower_schedule_slots_v1 SET state = ?, target_count = ?, completed_count = ?,
        failed_count = ?, updated_at = ? WHERE slot_key = ? AND owner_id = ? AND device_hash = ?
        AND run_hash = ? AND state = 'running'`)
        .bind(body.status, body.targetCount, body.completedCount, body.failedCount, serverNow,
          body.slotKey, owner, deviceHash, runHash).run();
      row = await loadSlot(db, body.slotKey);
    }
    if (!owns(row, owner, deviceHash, runHash) || row.state !== body.status || row.target_count !== body.targetCount ||
        row.completed_count !== body.completedCount || row.failed_count !== body.failedCount) {
      return fail('result_already_recorded', '이미 기록된 자동조회 완료 상태와 다릅니다.', 409);
    }
    return reply({ ok: true, ...slotSummary(row) });
  } catch {
    return fail('storage_unavailable', '자동조회 상태를 확인할 수 없습니다. 잠시 후 다시 시도해 주세요.', 503);
  }
}

export const __blowerScheduleTest = Object.freeze({ slotStart, normalizeTiming, timingFor, DEFAULT_TIMING, INTERVAL_HOURS, CREATE_WINDOW_MS, RESUME_WINDOW_MS });
