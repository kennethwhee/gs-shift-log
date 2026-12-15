import { verifiedAppendBase, incrementalEvidence } from './blower-incremental.js';
import { replacementAutoCycleProof } from './blower-replacement-auto-v3.js';
import { loadCurrentReplacementRoleContext, replacementSourceHashes, replacementSourceGuard } from './blower-replacement-log-source-v3.js';

/* Reviewed Seal Pot 2A pilot. Reuse the immutable zero-window certificate
 * and append-chain checks, but verify the actual selected approved diary
 * instead of assuming an entry ID. Never infer a belt completion minute. */
export const COMPLETION_WINDOW_PREFIX = 'completion-window-recovery-v1:';
export const COMPLETION_WINDOW_TAG = '204HHL10AN611';
export const COMPLETION_WINDOW_SIGNAL = 'GSPOGE.ABB_DCS.204HHL10AN611XB04';
export const COMPLETION_WINDOW_START = '2026-12-04T00:30:00.000Z';
export const COMPLETION_WINDOW_END = '2026-12-04T15:00:00.000Z';
const RANGE_START = '2026-12-04T15:00:00.000Z';
const ORIGIN = '2026-12-03T15:00:00.000Z';
const TABLE = 'blower_completion_window_intents_v1';
const REVIEW_TABLE = 'blower_completion_window_outcomes_v1';
const CERT_TYPE = 'dataparc_completion_window_v1';
const ACTION = 'completion_window_runtime_recovery';
const MAX_SNAPSHOT_BYTES = 750000;
const EVENT_COLUMNS = ['id','tag_number','event_type','event_date','runtime_hours','issue_type','action_type','note','source_type','source_log_id','source_text','created_by_id','created_by_name','created_at','updated_at'];
const IDENTITY_COLUMNS = EVENT_COLUMNS.filter(key => !['created_by_id','created_by_name'].includes(key));
const text = value => String(value ?? '').trim();
const parse = value => { try { return JSON.parse(value); } catch { return null; } };
const instant = value => typeof value === 'string' && /(?:Z|[+-]\d\d:\d\d)$/.test(value) ? Date.parse(value) : NaN;
const sameTime = (a,b) => Number.isFinite(instant(a)) && instant(a) === instant(b);
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key,canonical(value[key])])) : value;
const encode = value => JSON.stringify(canonical(value));
const digest = async value => [...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)))].map(byte => byte.toString(16).padStart(2,'0')).join('');
const col = key => '"' + key.replace(/"/g,'""') + '"';
const condition = row => Object.keys(row).map(key => `${col(key)} IS ?`).join(' AND ');
const exists = (table,row) => ({sql:`EXISTS (SELECT 1 FROM ${table} WHERE ${condition(row)})`,values:Object.values(row)});
const insert = (db,table,row) => db.prepare(`INSERT INTO ${table} (${Object.keys(row).map(col).join(',')}) VALUES (${Object.keys(row).map(() => '?').join(',')})`).bind(...Object.values(row));
const guard = (db,id,checks) => db.prepare(`INSERT INTO blower_history_atomic_guard(id,valid) VALUES (?,CASE WHEN ${checks.map(check => '('+check.sql+')').join(' AND ')} THEN 1 ELSE 0 END)`).bind(id,...checks.flatMap(check => check.values));
const json = (body,status=200) => Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
const failure = (code,message,status=409) => Object.assign(new Error(message),{code,status});
const conflict = () => failure('BLOWER_COMPLETION_WINDOW_CONFLICT','검증 중 교체 근거·누적값·이력이 변경되었습니다. 기존 값은 유지합니다.');
const unavailable = () => failure('BLOWER_COMPLETION_WINDOW_PROOF_REQUIRED','현재 교체 원문과 보존된 RUN 구간을 연결할 수 없어 기존 값을 유지합니다.');
const errorResponse = error => json({ok:false,code:error.code || 'BLOWER_COMPLETION_WINDOW_UNAVAILABLE',message:error.message,
  ...(error.review ? {completionWindowRecoveryReview:error.review} : {})},error.status || 409);
const identity = row => Object.fromEntries(IDENTITY_COLUMNS.map(key => [key,row[key] ?? null]));
const contentText = value => text(value).replace(/\r\n?/g,'\n');

function eventsEqual(tag,rows) {
  const encoded = JSON.stringify(rows);
  return {sql:`(SELECT COUNT(*) FROM blower_history_events WHERE tag_number=?)=json_array_length(?) AND NOT EXISTS (
    SELECT 1 FROM blower_history_events e LEFT JOIN json_each(?) j ON e.id=json_extract(j.value,'$.id')
    WHERE e.tag_number=? AND (j.value IS NULL OR NOT (${EVENT_COLUMNS.map(key => `e.${col(key)} IS json_extract(j.value,'$.${key}')`).join(' AND ')})))`,values:[tag,encoded,encoded,tag]};
}

function sameCurrentOwner(asset,events,automatic) {
  if (!asset || asset.tag_number !== COMPLETION_WINDOW_TAG || asset.blower_type !== 'seal_pot' || Number(asset.enabled) !== 1 ||
      asset.cycle_start_state !== 'pending' || text(asset.cycle_started_at) ||
      !sameTime(asset.last_replacement_at,ORIGIN) || !text(asset.cycle_start_revision) || !text(asset.cycle_runtime_revision) ||
      text(asset.cycle_runtime_revision).length + COMPLETION_WINDOW_PREFIX.length > 200 ||
      automatic?.normalizationVersion !== 4 || automatic.timePrecision !== 'day' || automatic.clockKnown !== false ||
      automatic.registeredRuntimeRange !== true || automatic.rangeTrackingAllowed !== true ||
      !sameTime(automatic.rangeStartAt,RANGE_START) || automatic.completionClockConflict === true ||
      automatic.rolePrioritySourceRevoked === true || automatic.requiresRunRefresh === true ||
      automatic.rolePrioritySelection?.version !== 1 || automatic.rolePrioritySelection.selectedRole !== 'BCO2' ||
      automatic.rolePrioritySelection.selectedWorkDate !== '2026-12-04' || automatic.rolePrioritySelection.selectedShift !== 'DS' ||
      automatic.rolePrioritySelection.timePrecision !== 'day' || text(automatic.rolePrioritySelection.selectedCompletionAt) ||
      automatic.rolePrioritySelection.selectedSourceLogId !== automatic.sourceLogId ||
      !/^[a-f0-9]{64}$/.test(text(automatic.sourceSnapshotSha256))) return null;
  const active = events.filter(row => row.tag_number === asset.tag_number && row.event_type === 'replacement');
  if (active.some(row => !Number.isFinite(instant(row.event_date)) || instant(row.event_date) > instant(ORIGIN))) return null;
  const owners = active.filter(row => sameTime(row.event_date,asset.last_replacement_at));
  const owner = owners[0], sourceEvent = events.find(row => row.id === automatic.eventId);
  const source = parse(sourceEvent?.source_text), key = parse(source?.sourceKey);
  if (owners.length !== 1 || owner.id !== automatic.replacementEventId ||
      sourceEvent?.source_type !== 'shift_log_auto_v3' || sourceEvent.event_type !== 'cycle_source_reconcile' ||
      sourceEvent.created_at !== sourceEvent.updated_at || source?.schemaVersion !== 3 || source.replacementAutoV3 !== true ||
      source.normalizationVersion !== 4 || source.currentCycle !== true || source.sourceRevisionSuperseded === true ||
      source.rolePrioritySupersededBy || source.rolePrioritySourceRevoked === true ||
      source.currentLastReplacementAt !== asset.last_replacement_at || source.cycleStartRevision !== asset.cycle_start_revision ||
      source.replacementEventId !== owner.id || source.timePrecision !== 'day' ||
      source.sourceSnapshotSha256 !== automatic.sourceSnapshotSha256 || sourceEvent.source_log_id !== automatic.sourceLogId ||
      !Array.isArray(key) || key.length !== 4 || key[0] !== sourceEvent.source_log_id || key[1] !== COMPLETION_WINDOW_TAG ||
      typeof key[2] !== 'string' || !key[2].trim() || !Number.isSafeInteger(key[3]) || key[3] < 0 ||
      source.sourceKey !== automatic.rolePrioritySelection.selectedSourceKey ||
      source.rolePrioritySelection?.selectedRole !== 'BCO2' || source.rolePrioritySelection?.selectedWorkDate !== '2026-12-04' ||
      source.rolePrioritySelection?.selectedShift !== 'DS' || source.rolePrioritySelection?.timePrecision !== 'day') return null;
  const base = verifiedAppendBase(asset,events,COMPLETION_WINDOW_SIGNAL);
  const receipt = base && events.find(row => row.id === base.eventId), raw = parse(receipt?.source_text);
  if (!base || !sameTime(base.startAt,RANGE_START) || instant(base.observedAt) < instant(COMPLETION_WINDOW_END) ||
      receipt?.created_at !== receipt?.updated_at || raw?.manualOverride || raw?.replacementEdit || raw?.requiresRunRefresh ||
      raw?.signalOnlyCycle !== true || raw.expectedCycleStartState !== 'legacy' || text(raw.expectedCycleStartedAt) ||
      Number(asset.runtime_hours) !== Number(asset.cycle_runtime_hours) ||
      !sameTime(base.observedAt,asset.cycle_runtime_anchor_at) || base.state !== asset.cycle_runtime_state) return null;
  return {asset,events,automatic,owner,sourceEvent,source,base,receipt};
}

/** Eligibility advertises a specific measurement; it is not a certificate. */
export function completionWindowRecoveryCandidate(asset,events,automatic = replacementAutoCycleProof(asset,events),review = null) {
  const proof = sameCurrentOwner(asset,events,automatic);
  if (!proof) return null;
  const held = review?.version === 1 && review.mode === 'completion_window_zero' && review.status === 'source_required' &&
    review.automaticRetry === false && review.dataParcTag === COMPLETION_WINDOW_SIGNAL &&
    review.cycleStartRevision === asset.cycle_start_revision && review.runtimeRevision === asset.cycle_runtime_revision &&
    review.runtimeRequestId === proof.base.requestId && review.replacementEventId === proof.owner.id &&
    review.sourceLogId === automatic.sourceLogId && review.sourceSnapshotSha256 === automatic.sourceSnapshotSha256 &&
    review.windowStartAt === COMPLETION_WINDOW_START && review.windowEndAt === COMPLETION_WINDOW_END;
  return {version:1,eligible:!held,certificateOnly:true,startAt:COMPLETION_WINDOW_START,endAt:COMPLETION_WINDOW_END,
    windowStartAt:COMPLETION_WINDOW_START,windowEndAt:COMPLETION_WINDOW_END,dataParcTag:COMPLETION_WINDOW_SIGNAL,
    ...(held ? {sourceRequired:true,reasonCode:review.reasonCode,requestId:review.requestId} : {})};
}

/* Match only the reviewed single approved work item. Entry time may be stored
 * separately by the diary parser; it must still be present in the source. */
export function matchesSeal2aApprovedEntry(entry, sourceId, aliases = []) {
  if (!entry || typeof entry !== 'object' || Object.hasOwn(entry,'vBeltReplacement') ||
      /previous-shift/i.test(text(entry.source)) || text(entry.inheritedFromDate) ||
      (text(entry.importedFromLogId) && ![sourceId,...aliases].includes(text(entry.importedFromLogId)))) return false;
  let content = contentText(entry.content).normalize('NFKC').replace(/→/g,'->');
  content = content.replace(/^\s*\d+[.)]\s*/,'');
  const inline = /^(\d{1,2}:\d{2})\s+/.exec(content);
  const clock = text(entry.time);
  if ((clock && clock !== '09:30' && clock !== '9:30') || (inline && !['09:30','9:30'].includes(inline[1])) ||
      (!clock && !inline)) return false;
  if (inline) content = content.slice(inline[0].length);
  const lines = content.split('\n').map(line=>line.trim().replace(/[ \t]+/g,' '));
  return lines.length === 2 &&
    /^Seal Pot Blower #A\s*->\s*#B 교체운전 실시$/i.test(lines[0]) &&
    /^-\s*V-Belt 전량 교체 완료,\s*#A Standby 상태$/i.test(lines[1]);
}

async function currentSources(database,proof,options) {
  const {logs,coverageIssues} = await loadCurrentReplacementRoleContext(database,{workDate:'2026-12-04',shift:'DS'},options);
  if (coverageIssues.length) throw failure('BLOWER_COMPLETION_WINDOW_SOURCE_COVERAGE','승인 원문과 삭제 여부를 모두 확인할 수 없어 기존 값을 유지합니다.');
  const key = parse(proof.source.sourceKey);
  const rows = logs.filter(row=>row.id === proof.automatic.sourceLogId);
  if (rows.length !== 1 || !Array.isArray(key) || key.length !== 4) throw failure('BLOWER_COMPLETION_WINDOW_SOURCE_CHANGED','현재 선택한 승인 교체 원문이 확인되지 않습니다.');
  const row = rows[0], log = parse(row.log_json);
  if (row.role !== 'BCO2' || row.work_date !== '2026-12-04' || !['DS','DAY'].includes(row.shift) || row.status !== '결재완료' ||
      !['shift_logs','legacy_logs'].includes(row.sourceTable) || key[0] !== row.id || key[1] !== COMPLETION_WINDOW_TAG)
    throw failure('BLOWER_COMPLETION_WINDOW_SOURCE_CHANGED','검토한 BCO2 주간 교체 원문과 일치하지 않습니다.');
  // Canonical entry ID is the one already bound to the selected fact. Reject
  // ambiguous mirrors, rather than looking for another entry with the same words.
  const entries = ['entries','handoverEntries','tmEntries','remarkEntries'].flatMap(name=>Array.isArray(log?.[name])?log[name].filter(entry=>entry?.id===key[2]):[]);
  if (!entries.length || entries.some(entry=>!matchesSeal2aApprovedEntry(entry,row.id,row.sourceAliases||[])))
    throw failure('BLOWER_COMPLETION_WINDOW_SOURCE_CHANGED','09:30 교체운전과 동일 항목의 V-Belt 전량 교체 완료 기록을 확인하지 못했습니다.');
  const hashes = await replacementSourceHashes(row);
  if (hashes.sourceSnapshotSha256 !== proof.automatic.sourceSnapshotSha256)
    throw failure('BLOWER_COMPLETION_WINDOW_SOURCE_CHANGED','현재 교체 기준과 승인 원문 또는 보직 문맥이 변경되었습니다.');
  const aliases = [...new Set(logs.flatMap(item=>[item.id,...(item.sourceAliases||[])]))].sort();
  const excluded = {sql:`NOT EXISTS (SELECT 1 FROM blower_history_candidates WHERE tag_number=? AND status='excluded' AND detected_type='replacement' AND source_log_id IN (SELECT value FROM json_each(?)))`,values:[COMPLETION_WINDOW_TAG,JSON.stringify(aliases)]};
  if (!(await database.prepare(`SELECT CASE WHEN ${excluded.sql} THEN 1 ELSE 0 END AS valid`).bind(...excluded.values).first())?.valid)
    throw failure('BLOWER_COMPLETION_WINDOW_SOURCE_EXCLUDED','해당 교체 작업에 제외 처리한 근거가 있어 자동 검증하지 않았습니다.');
  // replacementSourceGuard includes the role-priority context snapshot, not
  // merely the displayed excerpt. The ordinary atomic checks remain intact.
  return {identities:[{sourceLogId:row.id,sourceReceiptId:row.receiptId,sourceSnapshotSha256:hashes.sourceSnapshotSha256}],
    guards:[replacementSourceGuard(row),excluded]};
}

export async function loadReviewedCompletionWindowCandidate(database,asset,events,review,options={}) {
  const proof = await completionReviewContext(database,asset,events,options);
  return proof ? completionWindowRecoveryCandidate(asset,events,proof.automatic,review) : null;
}


export async function loadCompletionWindowRecoveryProof(database,asset,options={}) {
  const now = options.now === undefined ? new Date() : options.now;
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) throw unavailable();
  const loaded = await database.prepare('SELECT * FROM blower_history_events WHERE tag_number=? ORDER BY id LIMIT 2001').bind(COMPLETION_WINDOW_TAG).all();
  const events = loaded.results;
  if (!Array.isArray(events) || events.length > 2000) throw failure('BLOWER_COMPLETION_WINDOW_HISTORY_LIMIT','검증할 이력이 허용 범위를 초과하여 기존 값을 유지합니다.');
  const proof = sameCurrentOwner(asset,events,replacementAutoCycleProof(asset,events));
  if (!proof || instant(proof.base.observedAt) > now.getTime()) throw unavailable();
  const sources = await currentSources(database,proof,{...options,now});
  const snapshot = {version:1,asset,events,startAt:COMPLETION_WINDOW_START,endAt:COMPLETION_WINDOW_END,
    dataParcTag:COMPLETION_WINDOW_SIGNAL,baseEventId:proof.base.eventId,sourceEventId:proof.sourceEvent.id,
    replacementEventId:proof.owner.id,sources:sources.identities};
  const snapshotJson = encode(snapshot);
  if (new TextEncoder().encode(snapshotJson).length > MAX_SNAPSHOT_BYTES) throw failure('BLOWER_COMPLETION_WINDOW_HISTORY_LIMIT','검증 감사자료가 허용 크기를 초과하여 기존 값을 유지합니다.');
  const result = {...proof,startAt:COMPLETION_WINDOW_START,endAt:COMPLETION_WINDOW_END,dataParcTag:COMPLETION_WINDOW_SIGNAL,
    windowStartAt:COMPLETION_WINDOW_START,windowEndAt:COMPLETION_WINDOW_END,sources,snapshot,snapshotJson,snapshotSha256:await digest(snapshotJson),
    guards:[exists('blower_history_assets',asset),eventsEqual(COMPLETION_WINDOW_TAG,events),...sources.guards]};
  if (options.allowCompletedReview !== true) {
    const negative = await completionReviewForProof(database,result,{...options,now});
    if (negative) throw Object.assign(failure('BLOWER_COMPLETION_WINDOW_SOURCE_REQUIRED',
      '같은 교체 작업 구간을 이미 검증했으나 연속 정지를 입증하지 못했습니다. 실제 완료시각 확인이 필요하며 기존 RUN은 이어서 조회합니다.'),{review:publicCompletionReview(result,negative)});
  }
  return result;
}

export function validateCompletionWindowRecoveryView(body,proof) {
  if (!body || body.completionWindowRecovery !== true ||
      [body.incrementalRefresh,body.requireIncrementalAppend,body.limestoneTrackingOnly,body.rolePriorityRecovery,
        body.confirmedGapRecovery,body.requireFirstRunStart,body.registeredRangeRecovery,
        body.appendBoundaryRecovery].some(value => value !== undefined && value !== false))
    throw failure('BLOWER_COMPLETION_WINDOW_MODE_INVALID','교체 작업 구간 검증의 조회 종류가 일치하지 않습니다.',400);
  const asset = proof.asset;
  const expected = {expectedLastReplacementAt:text(asset.last_replacement_at),expectedCycleStartState:text(asset.cycle_start_state),
    expectedCycleStartedAt:text(asset.cycle_started_at),expectedCycleStartRevision:text(asset.cycle_start_revision),expectedCycleRuntimeRevision:text(asset.cycle_runtime_revision)};
  if (body.assetTag !== COMPLETION_WINDOW_TAG || body.dataParcTag !== COMPLETION_WINDOW_SIGNAL ||
      Object.entries(expected).some(([key,value]) => typeof body[key] !== 'string' || body[key] !== value) ||
      body.startAt !== undefined && !sameTime(body.startAt,proof.startAt) ||
      body.endAt !== undefined && !sameTime(body.endAt,proof.endAt)) throw conflict();
}

export async function ensureCompletionWindowSchema(database) {
  await database.prepare('CREATE TABLE IF NOT EXISTS blower_history_atomic_guard (id TEXT PRIMARY KEY NOT NULL,valid INTEGER NOT NULL CHECK(valid=1))').run();
  await database.prepare(`CREATE TABLE IF NOT EXISTS ${TABLE} (
    request_id TEXT PRIMARY KEY NOT NULL,version INTEGER NOT NULL CHECK(version=1),asset_tag TEXT NOT NULL,
    start_at TEXT NOT NULL,end_at TEXT NOT NULL,snapshot_sha256 TEXT NOT NULL,snapshot_json TEXT NOT NULL,created_at TEXT NOT NULL
  )`).run();
  await ensureCompletionReviewSchema(database);
}
export async function loadCompletionWindowIntent(database,requestId) {
  try { return await database.prepare(`SELECT * FROM ${TABLE} WHERE request_id=?`).bind(requestId).first(); }
  catch(error) { if (/no such table:.*blower_completion_window_intents_v1/i.test(String(error?.message || error))) return null; throw error; }
}
export function completionWindowQueueStatements(database,proof,requestId,createdAt) {
  if (!text(requestId) || requestId.length > 200 || !Number.isFinite(instant(createdAt))) throw conflict();
  const id = crypto.randomUUID();
  const row = {request_id:requestId,version:1,asset_tag:COMPLETION_WINDOW_TAG,start_at:proof.startAt,end_at:proof.endAt,
    snapshot_sha256:proof.snapshotSha256,snapshot_json:proof.snapshotJson,created_at:createdAt};
  return {before:[guard(database,id,proof.guards)],after:[insert(database,TABLE,row),database.prepare('DELETE FROM blower_history_atomic_guard WHERE id=?').bind(id)]};
}
export async function validCompletionWindowReuse(database,requestId,proof) {
  const row = await loadCompletionWindowIntent(database,requestId);
  return !!row && row.version === 1 && row.asset_tag === COMPLETION_WINDOW_TAG && row.start_at === proof.startAt && row.end_at === proof.endAt &&
    row.snapshot_sha256 === proof.snapshotSha256 && row.snapshot_json === proof.snapshotJson;
}

function zeroWindow(probe,raw) {
  return probe?.assetTag === COMPLETION_WINDOW_TAG && probe.dataParcTag === COMPLETION_WINDOW_SIGNAL &&
    sameTime(probe.startAt,COMPLETION_WINDOW_START) && sameTime(probe.endAt,COMPLETION_WINDOW_END) &&
    sameTime(probe.observedAt,COMPLETION_WINDOW_END) && probe.startState === 'stopped' && probe.endState === 'stopped' &&
    probe.runningSeconds === 0 && probe.runtimeHours === 0 && raw.totalRunningHours === 0 && !raw.incremental &&
    raw.chunkCount === 1 && raw.completedChunkCount === 1 && Array.isArray(raw.chunks) && raw.chunks.length === 1 &&
    raw.chunks.every(chunk => sameTime(chunk.startAt,COMPLETION_WINDOW_START) && sameTime(chunk.endAt,COMPLETION_WINDOW_END) &&
      chunk.startState === 'stopped' && chunk.endState === 'stopped' && chunk.runningSeconds === 0 && chunk.totalRunningHours === 0);
}

function success(requestId,asset,replayed) {
  return json({ok:true,applied:!replayed,replayed,completionWindowRecovery:true,certificateOnly:true,requestId,
    assetTag:COMPLETION_WINDOW_TAG,dataParcTag:COMPLETION_WINDOW_SIGNAL,runtimeHours:Number(asset.cycle_runtime_hours),
    observedAt:asset.cycle_runtime_anchor_at,verifiedWindowStartAt:COMPLETION_WINDOW_START,verifiedWindowEndAt:COMPLETION_WINDOW_END,
    message:replayed ? '이미 반영한 정지 구간 검증입니다. 현재 누적값은 그대로 유지합니다.'
      : '교체 작업의 불확실 구간 전체가 RUN 0임을 확인했습니다. 기존 누적시간과 실제 교체시각 미기록 상태를 보존했습니다.'});
}

async function replayState(database,requestId,rawHash) {
  const auditId = COMPLETION_WINDOW_PREFIX + requestId, eventId = 'completion-window-v1:' + requestId;
  const result = await database.prepare(`SELECT r.request_type,r.status,r.result_json,a.id AS audit_id,a.action_type AS audit_action,
    a.tag_number AS audit_tag,a.after_json AS after_json,
    ${EVENT_COLUMNS.map(key => `e.${col(key)} AS ${col('event_'+key)}`).join(',')}
    FROM ois_data_requests r LEFT JOIN blower_history_asset_history a ON a.id=?
    LEFT JOIN blower_history_events e ON e.id=? OR (e.source_type=? AND e.source_log_id=r.id) WHERE r.id=?`)
    .bind(auditId,eventId,CERT_TYPE,requestId).all();
  const rows = result.results || [], row = rows[0];
  const events = rows.filter(item => item.event_id).map(item => Object.fromEntries(EVENT_COLUMNS.map(key => [key,item['event_'+key]])));
  const after = parse(row?.after_json);
  if (!row?.audit_id && !events.length) return {present:false,valid:false};
  return {present:true,valid:row?.request_type === 'blower_runtime_probe' && row.status === 'complete' &&
    typeof row.result_json === 'string' && await digest(row.result_json) === rawHash && row.audit_action === ACTION &&
    row.audit_tag === COMPLETION_WINDOW_TAG && after?.version === 1 && after.rawResultSha256 === rawHash &&
    after.requestId === requestId && events.length === 1 && EVENT_COLUMNS.every(key => events[0][key] === after.certificate?.[key])};
}

export async function applyCompletionWindowRecovery(database,user,body,adapters={}) {
  const requestId = text(body?.requestId), actor = text(user?.employeeNo);
  if (!actor) return json({ok:false,code:'BLOWER_COMPLETION_WINDOW_LOGIN_REQUIRED',message:'로그인이 필요합니다.'},401);
  if (!requestId || requestId.length > 200) return json({ok:false,code:'BLOWER_COMPLETION_WINDOW_REQUEST_REQUIRED',message:'검증할 조회 요청을 확인해 주세요.'},400);
  const request = await database.prepare('SELECT id,request_type,status,target_date,requested_by_id,result_json,completed_at FROM ois_data_requests WHERE id=?').bind(requestId).first();
  if (!request) return json({ok:false,code:'BLOWER_COMPLETION_WINDOW_REQUEST_NOT_FOUND',message:'정지 구간 조회를 찾지 못했습니다.'},404);
  if (request.requested_by_id !== actor && user.isSuperAdmin !== true) return json({ok:false,code:'BLOWER_COMPLETION_WINDOW_FORBIDDEN',message:'본인이 요청한 조회만 반영할 수 있습니다.'},403);
  if (request.request_type !== 'blower_runtime_probe' || request.status !== 'complete')
    return json({ok:false,code:'BLOWER_COMPLETION_WINDOW_NOT_COMPLETE',message:'정지 구간 조회가 완료된 뒤 검증할 수 있습니다.'},409);
  try {
    const intent = await adapters.loadRuntimeIntent(database,requestId), recovery = await loadCompletionWindowIntent(database,requestId);
    const snapshot = parse(recovery?.snapshot_json), original = snapshot?.asset, raw = parse(request.result_json);
    if (!recovery || recovery.version !== 1 || recovery.asset_tag !== COMPLETION_WINDOW_TAG ||
        typeof recovery.snapshot_json !== 'string' || new TextEncoder().encode(recovery.snapshot_json).length > MAX_SNAPSHOT_BYTES ||
        recovery.snapshot_sha256 !== await digest(recovery.snapshot_json) || snapshot?.version !== 1 ||
        original?.tag_number !== COMPLETION_WINDOW_TAG || original.cycle_start_state !== 'pending' || text(original.cycle_started_at) ||
        recovery.start_at !== COMPLETION_WINDOW_START || recovery.end_at !== COMPLETION_WINDOW_END ||
        snapshot.startAt !== recovery.start_at || snapshot.endAt !== recovery.end_at || snapshot.dataParcTag !== COMPLETION_WINDOW_SIGNAL ||
        !intent || !String(intent.reuse_key || '').startsWith(COMPLETION_WINDOW_PREFIX) || !raw ||
        raw.assetTag !== COMPLETION_WINDOW_TAG || raw.dataParcTag !== COMPLETION_WINDOW_SIGNAL ||
        !sameTime(raw.startAt,recovery.start_at) || !sameTime(raw.endAt,recovery.end_at) ||
        raw.expectedLastReplacementAt !== original.last_replacement_at || raw.expectedCycleStartState !== 'legacy' || raw.expectedCycleStartedAt ||
        raw.expectedCycleStartRevision !== 'signal-only-v1:'+original.cycle_start_revision ||
        raw.expectedCycleRuntimeRevision !== COMPLETION_WINDOW_PREFIX+original.cycle_runtime_revision ||
        request.target_date !== `v1|${COMPLETION_WINDOW_TAG}|${raw.startAt}|${raw.endAt}`) throw conflict();
    // The historical observation endpoint is intentional and fixed by the
    // source-pinned request. Only the historical age check is omitted. Raw
    // protocol/chunk validation and a separate fresh collection check remain.
    const validation = adapters.normalizeProbe(request.result_json,requestId,adapters.now,{skipFreshness:true});
    if (validation.error) return json({ok:false,code:validation.code,message:validation.error},400);
    const probe = validation.result;
    if (!adapters.matchesRuntimeIntent(intent,probe)) throw conflict();
    const rawHash = await digest(request.result_json);
    const replay = await replayState(database,requestId,rawHash);
    if (replay.present) {
      if (!replay.valid) throw failure('BLOWER_COMPLETION_WINDOW_IDEMPOTENCY_CONFLICT','같은 검증 요청의 반영 근거가 변경되어 다시 처리하지 않았습니다.');
      const current = await database.prepare('SELECT * FROM blower_history_assets WHERE tag_number=?').bind(COMPLETION_WINDOW_TAG).first();
      return success(requestId,current || original,true);
    }
    const nowDate = adapters.now instanceof Date ? adapters.now : new Date(), nowMs = nowDate.getTime();
    if (!Number.isFinite(nowMs) || [probe.collectedAt,request.completed_at,recovery.created_at].some(stamp =>
      !Number.isFinite(instant(stamp)) || instant(stamp) > nowMs+5*60000) ||
      [probe.collectedAt,request.completed_at].some(stamp => instant(stamp) < nowMs-15*60000) ||
      instant(probe.collectedAt) < instant(recovery.created_at)-5*60000 ||
      instant(request.completed_at) < instant(probe.collectedAt)-5*60000)
      throw failure('BLOWER_COMPLETION_WINDOW_COLLECTION_STALE','새로 수집한 정지 구간 결과의 시각을 확인할 수 없습니다. 기존 값을 유지합니다.');
    const asset = await database.prepare('SELECT * FROM blower_history_assets WHERE tag_number=?').bind(COMPLETION_WINDOW_TAG).first();
    const proof = await loadCompletionWindowRecoveryProof(database,asset,{now:nowDate,allowCompletedReview:true});
    if (proof.snapshotJson !== recovery.snapshot_json || proof.snapshotSha256 !== recovery.snapshot_sha256) throw conflict();
    if (!zeroWindow(probe,raw)) {
      const review = await persistCompletionWindowRecoveryReview(database,asset,proof.events,{now:nowDate,requestId});
      throw Object.assign(failure('BLOWER_COMPLETION_WINDOW_NOT_ZERO',review?.reasonCode === 'RUN_OBSERVED'
        ? `교체 작업의 불확실 구간에서 RUN ${review.runningSeconds}초가 확인되었습니다. 실제 완료시각 확인이 필요하며 기존 누적시간은 유지합니다.`
        : '교체 작업의 불확실 구간에서 연속 정지를 입증하지 못했습니다. 누적값은 유지하며 실제 교체 완료시각 확인이 필요합니다.'),{review});
    }
    const now = nowDate.toISOString(), auditId = COMPLETION_WINDOW_PREFIX+requestId;
    const metadata = {version:1,kind:'completion_window_zero',requestId,auditId,completionClockKnown:false,
      durationEquivalent:true,windowStartAt:COMPLETION_WINDOW_START,windowEndAt:COMPLETION_WINDOW_END,
      runningSeconds:0,tagNumber:COMPLETION_WINDOW_TAG,dataParcTag:COMPLETION_WINDOW_SIGNAL,
      lastReplacementAt:asset.last_replacement_at,cycleStartRevision:asset.cycle_start_revision,
      baseEventId:proof.base.eventId,baseEventSha256:await digest(encode(identity(proof.receipt))),
      replacementEventId:proof.owner.id,replacementEventSha256:await digest(encode(identity(proof.owner))),
      sourceEventId:proof.sourceEvent.id,sourceEventSha256:await digest(encode(identity(proof.sourceEvent))),
      sources:proof.sources.identities,rawResultSha256:rawHash,
      sourceText:'교체 완료시각은 미기록입니다. 작업 구간 전체의 RUN 0을 검증하여 보존된 누적시간이 교체 이후 누적과 같음을 확인했습니다.'};
    const sourceText = JSON.stringify(metadata);
    if (sourceText.length > 2000) throw failure('BLOWER_COMPLETION_WINDOW_EVIDENCE_LIMIT','정지 구간 감사자료가 허용 길이를 초과하여 기존 값을 유지합니다.');
    const certificate = {id:'completion-window-v1:'+requestId,tag_number:COMPLETION_WINDOW_TAG,event_type:'cycle_source_reconcile',event_date:now,
      runtime_hours:0,issue_type:'교체 작업 구간 검증',action_type:'RUN 0 구간 확인',note:metadata.sourceText,
      source_type:CERT_TYPE,source_log_id:requestId,source_text:sourceText,created_by_id:actor,created_by_name:text(user.name),created_at:now,updated_at:now};
    const audit = {id:auditId,action_type:ACTION,tag_number:COMPLETION_WINDOW_TAG,before_json:recovery.snapshot_json,
      after_json:JSON.stringify({version:1,requestId,rawResultSha256:rawHash,certificateOnly:true,asset,certificate,
        zeroEvidence:{startAt:probe.startAt,endAt:probe.endAt,startState:probe.startState,endState:probe.endState,
          runningSeconds:0,collectedAt:probe.collectedAt,completedAt:request.completed_at}}),
      change_note:'교체 작업 구간 RUN 0 검증 · 교체 완료시각 미상 유지 · 기존 날짜/누적/원본 이력 보존',
      changed_by_id:actor,changed_by_name:text(user.name),changed_at:now};
    const ids = [crypto.randomUUID(),crypto.randomUUID()];
    try {
      await database.batch([
        guard(database,ids[0],[...proof.guards,exists('ois_data_requests',request),exists('blower_runtime_probe_intents_v5',intent),exists(TABLE,recovery)]),
        insert(database,'blower_history_asset_history',audit),insert(database,'blower_history_events',certificate),
        guard(database,ids[1],[exists('blower_history_assets',asset),eventsEqual(COMPLETION_WINDOW_TAG,[...proof.events,certificate]),exists('blower_history_asset_history',audit)]),
        database.prepare('DELETE FROM blower_history_atomic_guard WHERE id IN (?,?)').bind(...ids)
      ]);
    } catch(error) {
      if (!/CHECK constraint failed|UNIQUE constraint failed/i.test(String(error?.message || error))) throw error;
      const concurrent = await replayState(database,requestId,rawHash);
      if (concurrent.valid) return success(requestId,asset,true);
      if (concurrent.present) throw failure('BLOWER_COMPLETION_WINDOW_IDEMPOTENCY_CONFLICT','같은 검증 요청의 반영 근거가 변경되어 다시 처리하지 않았습니다.');
      throw conflict();
    }
    return success(requestId,asset,false);
  } catch(error) { if (error?.code && error?.status) return errorResponse(error); throw error; }
}

/* Every descendant must be a real immutable, contiguous append. An equal
 * counter, a new full query or a manual boundary cannot borrow this proof. */
function descendantOf(proof,baseEventId) {
  const byId = new Map(proof.events.map(row => [row.id,row]));
  let row = proof.receipt;
  const seen = new Set();
  // Rows are already loaded for normal append provenance. Bound the walk by
  // their unique IDs rather than expiring a valid certificate after N appends.
  while (row && !seen.has(row.id)) {
    seen.add(row.id);
    if (row.id === baseEventId) return row;
    const source = parse(row.source_text), link = incrementalEvidence(source);
    const previous = link && byId.get(link.baseEventId), old = parse(previous?.source_text);
    if (!source || !link || !previous || source.schemaVersion !== 1 || source.requestType !== 'blower_runtime_probe' ||
        old?.schemaVersion !== 1 || old.requestType !== 'blower_runtime_probe' ||
        row.id !== 'dataparc_runtime:'+source.requestId || row.source_log_id !== source.requestId ||
        previous.tag_number !== COMPLETION_WINDOW_TAG ||
        previous.event_type !== 'runtime_correction' || previous.source_type !== 'dataparc_runtime' ||
        previous.created_at !== previous.updated_at || row.created_at !== row.updated_at ||
        source.manualOverride || old?.manualOverride || source.replacementEdit || old?.replacementEdit ||
        source.requiresRunRefresh || old?.requiresRunRefresh || source.assetTag !== COMPLETION_WINDOW_TAG ||
        source.dataParcTag !== COMPLETION_WINDOW_SIGNAL || old?.assetTag !== source.assetTag || old.dataParcTag !== source.dataParcTag ||
        previous.id !== 'dataparc_runtime:'+old.requestId || previous.source_log_id !== old.requestId ||
        old.expectedLastReplacementAt !== source.expectedLastReplacementAt || old.expectedCycleStartRevision !== source.expectedCycleStartRevision ||
        old.expectedCycleStartState !== 'legacy' || old.expectedCycleStartedAt || old.signalOnlyCycle !== true ||
        !sameTime(previous.event_date,link.baseObservedAt) || !sameTime(old.observedAt || old.endAt,link.baseObservedAt) ||
        old.endState !== source.startState || !sameTime(link.coverageStartAt,RANGE_START)) return null;
    const oldLink = incrementalEvidence(old);
    const oldSeconds = oldLink?.totalRunningSeconds ?? old.runningSeconds;
    if (old.incremental && !oldLink || !sameTime(oldLink?.coverageStartAt || old.startAt,RANGE_START) ||
        !Number.isSafeInteger(oldSeconds) || oldSeconds !== link.baseRunningSeconds ||
        Math.abs(Number(previous.runtime_hours)-oldSeconds/3600) > 0.000001 ||
        Math.abs(Number(row.runtime_hours)-link.totalRunningSeconds/3600) > 0.000001 ||
        !Number.isSafeInteger(source.runningSeconds) || source.runningSeconds < 0 ||
        source.runningSeconds > (instant(source.observedAt || source.endAt)-instant(source.startAt))/1000) return null;
    row = previous;
  }
  return null;
}

/** Current source revalidation is read-only, including after ordinary appends. */
export async function loadCompletionWindowProjection(database,asset,events,options={}) {
  if (asset?.tag_number !== COMPLETION_WINDOW_TAG) return null;
  const certificates = events.filter(row => row.tag_number === COMPLETION_WINDOW_TAG && row.source_type === CERT_TYPE && row.event_type === 'cycle_source_reconcile');
  if (!certificates.length) return null;
  const proof = sameCurrentOwner(asset,events,replacementAutoCycleProof(asset,events));
  const now = options.now === undefined ? new Date() : options.now;
  if (!proof || !(now instanceof Date) || !Number.isFinite(now.getTime()) || instant(proof.base.observedAt) > now.getTime()) return null;
  const certificate = certificates.sort((a,b) => text(b.created_at).localeCompare(text(a.created_at)) || text(b.id).localeCompare(text(a.id)))[0];
  const meta = parse(certificate.source_text);
  if (certificate.created_at !== certificate.updated_at || meta?.version !== 1 || meta.kind !== 'completion_window_zero' ||
      meta.completionClockKnown !== false || meta.durationEquivalent !== true || meta.runningSeconds !== 0 ||
      meta.tagNumber !== COMPLETION_WINDOW_TAG || meta.dataParcTag !== COMPLETION_WINDOW_SIGNAL ||
      meta.lastReplacementAt !== asset.last_replacement_at || meta.cycleStartRevision !== asset.cycle_start_revision ||
      meta.windowStartAt !== COMPLETION_WINDOW_START || meta.windowEndAt !== COMPLETION_WINDOW_END ||
      certificate.id !== 'completion-window-v1:'+meta.requestId || certificate.source_log_id !== meta.requestId ||
      meta.auditId !== COMPLETION_WINDOW_PREFIX+meta.requestId || meta.replacementEventId !== proof.owner.id ||
      meta.sourceEventId !== proof.sourceEvent.id) return null;
  const base = descendantOf(proof,meta.baseEventId);
  if (!base || meta.baseEventSha256 !== await digest(encode(identity(base))) ||
      meta.replacementEventSha256 !== await digest(encode(identity(proof.owner))) ||
      meta.sourceEventSha256 !== await digest(encode(identity(proof.sourceEvent)))) return null;
  const audit = await database.prepare('SELECT * FROM blower_history_asset_history WHERE id=?').bind(meta.auditId).first();
  const after = parse(audit?.after_json), zero = after?.zeroEvidence;
  if (audit?.action_type !== ACTION || audit.tag_number !== COMPLETION_WINDOW_TAG || after?.version !== 1 ||
      after.requestId !== meta.requestId || after.rawResultSha256 !== meta.rawResultSha256 ||
      after.certificateOnly !== true || !zero || zero.runningSeconds !== 0 || zero.startState !== 'stopped' || zero.endState !== 'stopped' ||
      !sameTime(zero.startAt,COMPLETION_WINDOW_START) || !sameTime(zero.endAt,COMPLETION_WINDOW_END) ||
      IDENTITY_COLUMNS.some(key => certificate[key] !== after.certificate?.[key])) return null;
  try {
    const sources = await currentSources(database,proof,options);
    if (encode(meta.sources) !== encode(sources.identities)) return null;
  } catch(error) { if (error?.code && error?.status) return null; throw error; }
  return {version:1,kind:'completion_window_zero',durationVerified:true,completionClockKnown:false,certificateOnly:true,
    windowStartAt:COMPLETION_WINDOW_START,windowEndAt:COMPLETION_WINDOW_END,certificateEventId:certificate.id,
    requestId:meta.requestId,runtimeRequestId:proof.base.requestId,runtimeRevision:asset.cycle_runtime_revision,
    baseEventId:meta.baseEventId,cycleStartRevision:asset.cycle_start_revision,dataParcTag:COMPLETION_WINDOW_SIGNAL,
    sourceLogId:proof.automatic.sourceLogId,sourceSnapshotSha256:proof.automatic.sourceSnapshotSha256,
    verifiedAt:certificate.created_at};
}

const REVIEW_REQUEST_COLUMNS = ['id','request_type','status','target_date','requested_by_id','requested_at','completed_at','result_json'];
const REVIEW_INTENT_COLUMNS = ['request_id','reuse_key','schema_version','asset_tag','dataparc_tag','window_start','window_end','chunk_days','chunk_count',
  'expected_last_replacement_at','expected_cycle_start_state','expected_cycle_started_at','expected_cycle_start_revision','expected_cycle_runtime_revision','created_at','updated_at'];
const REVIEW_RECOVERY_COLUMNS = ['request_id','version','asset_tag','start_at','end_at','snapshot_sha256','snapshot_json','created_at'];
const REVIEW_LIMIT = MAX_SNAPSHOT_BYTES + 24000;
const missingReviewTables = error => /no such table:.*(?:blower_completion_window_(?:intents|outcomes)_v1|blower_runtime_probe_intents_v5|ois_data_requests)/i.test(String(error?.message || error));
const asSqlJson = (alias,keys) => `json_object(${keys.map(key => `'${key}',${alias}.${col(key)}`).join(',')})`;

async function ensureCompletionReviewSchema(database) {
  await database.prepare(`CREATE TABLE IF NOT EXISTS ${REVIEW_TABLE} (
    request_id TEXT PRIMARY KEY NOT NULL,version INTEGER NOT NULL CHECK(version=1),asset_tag TEXT NOT NULL,
    proof_fingerprint TEXT NOT NULL,outcome_sha256 TEXT NOT NULL,outcome_json TEXT NOT NULL,recorded_at TEXT NOT NULL
  )`).run();
  await database.prepare(`CREATE INDEX IF NOT EXISTS idx_blower_completion_window_outcomes_v1_asset
    ON ${REVIEW_TABLE}(asset_tag,recorded_at DESC,request_id)`).run();
}

// Historical classification is deliberately narrower than a generic RUN read.
// Only this one complete fixed window is accepted, with exact per-chunk sums,
// the original immutable mode/wire identity and sane collection chronology.
// Age alone does not erase a negative observation. This function can NEVER
// issue a positive certificate or update a counter from old raw data.
function historicalWindowResult(evidence,original,now) {
  const {request,intent,recovery} = evidence;
  const raw = parse(request?.result_json), chunk = raw?.chunks?.[0];
  const seconds = (instant(COMPLETION_WINDOW_END)-instant(COMPLETION_WINDOW_START))/1000;
  const states = value => ['running','stopped'].includes(value);
  const hours = (value,running) => typeof value === 'number' && Number.isFinite(value) && value >= 0 &&
    Math.abs(value-Math.round(running/3600*1e6)/1e6) <= 0.000001 + Number.EPSILON;
  if (!raw || request?.request_type !== 'blower_runtime_probe' || request.status !== 'complete' ||
      typeof request.id !== 'string' || !request.id || request.id.length > 200 || !text(request.requested_by_id) ||
      typeof request.result_json !== 'string' || request.result_json.length > 24000 ||
      raw.schemaVersion !== 1 || raw.requestType !== 'blower_runtime_probe' || raw.requestId !== request.id ||
      raw.ok !== true || raw.readOnly !== true || raw.incremental || raw.signalOnlyCycle ||
      raw.assetTag !== COMPLETION_WINDOW_TAG || raw.dataParcTag !== COMPLETION_WINDOW_SIGNAL ||
      !sameTime(raw.startAt,COMPLETION_WINDOW_START) || !sameTime(raw.endAt,COMPLETION_WINDOW_END) ||
      !sameTime(raw.observedAt,COMPLETION_WINDOW_END) || raw.chunkDays !== 31 || raw.chunkCount !== 1 || raw.completedChunkCount !== 1 ||
      !Array.isArray(raw.chunks) || raw.chunks.length !== 1 || !chunk || chunk.index !== 1 ||
      chunk.startAt !== raw.startAt || chunk.endAt !== raw.endAt || chunk.startState !== raw.startState || chunk.endState !== raw.endState ||
      !states(raw.startState) || !states(raw.endState) || !Number.isSafeInteger(raw.runningSeconds) ||
      raw.runningSeconds < 0 || raw.runningSeconds > seconds || chunk.runningSeconds !== raw.runningSeconds ||
      !hours(raw.totalRunningHours,raw.runningSeconds) || !hours(chunk.totalRunningHours,raw.runningSeconds) ||
      Object.hasOwn(raw,'currentState') && raw.currentState !== raw.endState ||
      Object.hasOwn(raw,'isRunning') && raw.isRunning !== (raw.endState === 'running') ||
      raw.expectedLastReplacementAt !== original.last_replacement_at || raw.expectedCycleStartState !== 'legacy' || raw.expectedCycleStartedAt !== '' ||
      raw.expectedCycleStartRevision !== 'signal-only-v1:'+original.cycle_start_revision ||
      raw.expectedCycleRuntimeRevision !== COMPLETION_WINDOW_PREFIX+original.cycle_runtime_revision ||
      request.target_date !== `v1|${COMPLETION_WINDOW_TAG}|${raw.startAt}|${raw.endAt}` ||
      !intent || intent.request_id !== request.id || intent.schema_version !== 1 ||
      !String(intent.reuse_key || '').startsWith(COMPLETION_WINDOW_PREFIX) || intent.asset_tag !== COMPLETION_WINDOW_TAG ||
      intent.dataparc_tag !== COMPLETION_WINDOW_SIGNAL || intent.window_start !== raw.startAt || intent.window_end !== raw.endAt ||
      intent.chunk_days !== 31 || intent.chunk_count !== 1 || intent.expected_last_replacement_at !== raw.expectedLastReplacementAt ||
      intent.expected_cycle_start_state !== raw.expectedCycleStartState || intent.expected_cycle_started_at !== raw.expectedCycleStartedAt ||
      intent.expected_cycle_start_revision !== raw.expectedCycleStartRevision || intent.expected_cycle_runtime_revision !== raw.expectedCycleRuntimeRevision)
    return null;
  const stamps = [request.requested_at,request.completed_at,raw.collectedAt,recovery.created_at,intent.created_at];
  if (stamps.some(stamp => !Number.isFinite(instant(stamp)) || instant(stamp)>now.getTime()+5*60000) ||
      instant(raw.collectedAt)<instant(COMPLETION_WINDOW_END) ||
      instant(raw.collectedAt)<Math.max(instant(request.requested_at),instant(recovery.created_at),instant(intent.created_at))-5*60000 ||
      instant(request.completed_at)<instant(raw.collectedAt)-5*60000) return null;
  const zero = raw.runningSeconds === 0 && raw.totalRunningHours === 0 && chunk.totalRunningHours === 0 &&
    raw.startState === 'stopped' && raw.endState === 'stopped';
  return {raw,reasonCode:zero ? '' : raw.runningSeconds > 0 ? 'RUN_OBSERVED' : 'CONTINUOUS_STOP_UNPROVEN'};
}

async function reviewEvidenceForCurrentProof(proof,evidence,now) {
  const recovery = evidence?.recovery;
  if (!recovery || recovery.version !== 1 || recovery.asset_tag !== COMPLETION_WINDOW_TAG ||
      recovery.start_at !== COMPLETION_WINDOW_START || recovery.end_at !== COMPLETION_WINDOW_END ||
      typeof recovery.snapshot_json !== 'string' || new TextEncoder().encode(recovery.snapshot_json).length > MAX_SNAPSHOT_BYTES ||
      recovery.snapshot_sha256 !== await digest(recovery.snapshot_json) || recovery.request_id !== evidence.request?.id ||
      !Number.isFinite(instant(recovery.created_at))) return null;
  const snapshot = parse(recovery.snapshot_json), original = snapshot?.asset;
  if (snapshot?.version !== 1 || snapshot.startAt !== COMPLETION_WINDOW_START || snapshot.endAt !== COMPLETION_WINDOW_END ||
      snapshot.dataParcTag !== COMPLETION_WINDOW_SIGNAL || !original || !Array.isArray(snapshot.events) || snapshot.events.length > 2000 ||
      original.last_replacement_at !== proof.asset.last_replacement_at || original.cycle_start_revision !== proof.asset.cycle_start_revision ||
      snapshot.replacementEventId !== proof.owner.id || snapshot.sourceEventId !== proof.sourceEvent.id ||
      encode(snapshot.sources) !== encode(proof.sources.identities)) return null;
  const historical = sameCurrentOwner(original,snapshot.events,replacementAutoCycleProof(original,snapshot.events));
  if (!historical || snapshot.baseEventId !== historical.base.eventId ||
      instant(historical.base.observedAt)>instant(recovery.created_at) ||
      encode(identity(historical.owner)) !== encode(identity(proof.owner)) ||
      encode(identity(historical.sourceEvent)) !== encode(identity(proof.sourceEvent))) return null;
  const base = descendantOf(proof,historical.base.eventId);
  if (!base || encode(identity(base)) !== encode(identity(historical.receipt))) return null;
  const result = historicalWindowResult(evidence,original,now);
  if (!result) return null;
  const binding = {version:1,mode:'completion_window_zero',assetTag:COMPLETION_WINDOW_TAG,dataParcTag:COMPLETION_WINDOW_SIGNAL,
    lastReplacementAt:original.last_replacement_at,cycleStartRevision:original.cycle_start_revision,
    windowStartAt:COMPLETION_WINDOW_START,windowEndAt:COMPLETION_WINDOW_END,replacementEventId:proof.owner.id,
    replacementEventSha256:await digest(encode(identity(proof.owner))),sourceEventId:proof.sourceEvent.id,
    sourceEventSha256:await digest(encode(identity(proof.sourceEvent))),sources:proof.sources.identities,
    baseEventId:historical.base.eventId,baseEventSha256:await digest(encode(identity(base)))};
  return {...result,evidence,baseEventId:historical.base.eventId,proofFingerprint:await digest(encode(binding))};
}

async function completionReviewForProof(database,proof,options={}) {
  const now = options.now === undefined ? new Date() : options.now;
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) return null;
  const requestId = text(options.requestId);
  let stored=[],queued=[];
  try { stored=(await database.prepare(`SELECT * FROM ${REVIEW_TABLE} WHERE asset_tag=?${requestId?' AND request_id=?':''}
    ORDER BY recorded_at DESC,request_id DESC LIMIT 8`).bind(COMPLETION_WINDOW_TAG,...(requestId?[requestId]:[])).all()).results || []; }
  catch(error) { if(!missingReviewTables(error)) throw error; }
  try { queued=(await database.prepare(`SELECT ${asSqlJson('c',REVIEW_RECOVERY_COLUMNS)} AS recovery_json,
      ${asSqlJson('r',REVIEW_REQUEST_COLUMNS)} AS request_json,${asSqlJson('i',REVIEW_INTENT_COLUMNS)} AS intent_json
    FROM ${TABLE} c JOIN ois_data_requests r ON r.id=c.request_id
    JOIN blower_runtime_probe_intents_v5 i ON i.request_id=c.request_id
    WHERE c.asset_tag=? AND c.version=1 AND c.start_at=? AND c.end_at=? AND r.status='complete'
      ${requestId?' AND c.request_id=?':''}
    ORDER BY r.completed_at DESC,r.id DESC LIMIT 8`).bind(COMPLETION_WINDOW_TAG,COMPLETION_WINDOW_START,COMPLETION_WINDOW_END,
      ...(requestId?[requestId]:[])).all()).results || []; }
  catch(error) { if(!missingReviewTables(error)) throw error; }
  const candidates=[];
  for(const row of stored) {
    if(row.version !== 1 || row.asset_tag !== COMPLETION_WINDOW_TAG || !Number.isFinite(instant(row.recorded_at)) ||
        typeof row.outcome_json !== 'string' || new TextEncoder().encode(row.outcome_json).length > REVIEW_LIMIT ||
        row.outcome_sha256 !== await digest(row.outcome_json)) continue;
    const parsed = parse(row.outcome_json);
    if(parsed?.version !== 1 || parsed.kind !== 'completion_window_negative' || !parsed.evidence ||
        row.request_id !== parsed.evidence.request?.id || row.proof_fingerprint !== parsed.proofFingerprint) continue;
    candidates.push({evidence:parsed.evidence,record:row,recordReason:parsed.reasonCode});
  }
  for(const row of queued) candidates.push({evidence:{request:parse(row.request_json),intent:parse(row.intent_json),recovery:parse(row.recovery_json)}});
  candidates.sort((a,b)=>instant(b.evidence.request?.completed_at)-instant(a.evidence.request?.completed_at) ||
    text(b.evidence.request?.id).localeCompare(text(a.evidence.request?.id)) || Number(Boolean(b.record))-Number(Boolean(a.record)));
  for(const candidate of candidates) {
    const result = await reviewEvidenceForCurrentProof(proof,candidate.evidence,now);
    if(!result) continue;
    if(candidate.record && (candidate.record.proof_fingerprint !== result.proofFingerprint || candidate.recordReason !== result.reasonCode)) continue;
    // A later valid zero query does not produce an old-data success. It only
    // prevents an older negative outcome from overriding newer evidence.
    if(!result.reasonCode) return null;
    return {...result,record:candidate.record || null};
  }
  return null;
}

async function completionReviewContext(database,asset,events,options={},fullRows=false) {
  if(asset?.tag_number !== COMPLETION_WINDOW_TAG) return null;
  const now = options.now === undefined ? new Date() : options.now;
  if(!(now instanceof Date) || !Number.isFinite(now.getTime())) return null;
  if(!Array.isArray(events) || fullRows && events.some(row=>EVENT_COLUMNS.some(key=>!Object.hasOwn(row,key)))) {
    const result=await database.prepare('SELECT * FROM blower_history_events WHERE tag_number=? ORDER BY id LIMIT 2001').bind(COMPLETION_WINDOW_TAG).all();
    if(!Array.isArray(result.results) || result.results.length>2000) return null;
    events=result.results;
  }
  const proof=sameCurrentOwner(asset,events,replacementAutoCycleProof(asset,events));
  if(!proof || instant(proof.base.observedAt)>now.getTime()) return null;
  try { const sources=await currentSources(database,proof,{...options,now});return {...proof,sources}; }
  catch(error) { if(error?.code && error?.status) return null;throw error; }
}

function publicCompletionReview(proof,result) {
  const raw=result.raw,request=result.evidence.request;
  return {version:1,mode:'completion_window_zero',status:'source_required',automaticRetry:false,
    reasonCode:result.reasonCode,requestId:request.id,windowStartAt:COMPLETION_WINDOW_START,windowEndAt:COMPLETION_WINDOW_END,
    runningSeconds:raw.runningSeconds,startState:raw.startState,endState:raw.endState,
    collectedAt:raw.collectedAt,completedAt:request.completed_at,
    dataParcTag:COMPLETION_WINDOW_SIGNAL,cycleStartRevision:proof.asset.cycle_start_revision,
    runtimeRevision:proof.asset.cycle_runtime_revision,runtimeRequestId:proof.base.requestId,
    baseEventId:result.baseEventId,replacementEventId:proof.owner.id,sourceLogId:proof.automatic.sourceLogId,
    sourceSnapshotSha256:proof.automatic.sourceSnapshotSha256,proofFingerprint:result.proofFingerprint};
}

/** Pure read projection, including a completed R3 request with no R4 outcome. */
export async function loadCompletionWindowRecoveryReview(database,asset,events,options={}) {
  const proof=await completionReviewContext(database,asset,events,options);
  if(!proof) return null;
  const result=await completionReviewForProof(database,proof,options);
  return result ? publicCompletionReview(proof,result) : null;
}

/** Authorized mutation only. Persist the negative evidence, never the counter.
 * Passing no events loads the complete rows required by the atomic guard.
 * Ordinary append may call this before its own commit: the outcome is bound to
 * the original base and remains valid through only its proven descendants.
 */
export async function persistCompletionWindowRecoveryReview(database,asset,events,options={}) {
  const proof=await completionReviewContext(database,asset,events,options,true);
  if(!proof) return null;
  const result=await completionReviewForProof(database,proof,options);
  if(!result) return null;
  if(result.record) return publicCompletionReview(proof,result);
  const now=options.now === undefined ? new Date() : options.now;
  const outcome=encode({version:1,kind:'completion_window_negative',reasonCode:result.reasonCode,
    proofFingerprint:result.proofFingerprint,evidence:result.evidence});
  if(new TextEncoder().encode(outcome).length>REVIEW_LIMIT) return null;
  await ensureCompletionReviewSchema(database);
  await database.prepare('CREATE TABLE IF NOT EXISTS blower_history_atomic_guard (id TEXT PRIMARY KEY NOT NULL,valid INTEGER NOT NULL CHECK(valid=1))').run();
  const row={request_id:result.evidence.request.id,version:1,asset_tag:COMPLETION_WINDOW_TAG,
    proof_fingerprint:result.proofFingerprint,outcome_sha256:await digest(outcome),outcome_json:outcome,recorded_at:now.toISOString()};
  const guards=[exists('blower_history_assets',asset),eventsEqual(COMPLETION_WINDOW_TAG,proof.events),...proof.sources.guards];
  const ids=[crypto.randomUUID(),crypto.randomUUID()];
  try {
    await database.batch([
      guard(database,ids[0],[...guards,exists('ois_data_requests',result.evidence.request),
        exists('blower_runtime_probe_intents_v5',result.evidence.intent),exists(TABLE,result.evidence.recovery)]),
      insert(database,REVIEW_TABLE,row),
      guard(database,ids[1],[...guards,exists(REVIEW_TABLE,row)]),
      database.prepare('DELETE FROM blower_history_atomic_guard WHERE id IN (?,?)').bind(...ids)
    ]);
  } catch(error) {
    if(!/CHECK constraint failed|UNIQUE constraint failed/i.test(String(error?.message || error))) throw error;
    const saved=await database.prepare(`SELECT * FROM ${REVIEW_TABLE} WHERE request_id=?`).bind(row.request_id).first();
    if(saved?.outcome_sha256 !== row.outcome_sha256 || saved?.outcome_json !== row.outcome_json) throw conflict();
    // A concurrent identical insert is idempotent only while the source and
    // current descendant still own that observation. A source race must not
    // be mistaken for a harmless unique-key collision.
    const current=await database.prepare('SELECT * FROM blower_history_assets WHERE tag_number=?').bind(COMPLETION_WINDOW_TAG).first();
    const currentProof=await completionReviewContext(database,current,undefined,options,true);
    const currentResult=currentProof && await completionReviewForProof(database,currentProof,options);
    if(!currentResult || currentResult.proofFingerprint !== result.proofFingerprint) throw conflict();
    return publicCompletionReview(currentProof,currentResult);
  }
  return publicCompletionReview(proof,result);
}
