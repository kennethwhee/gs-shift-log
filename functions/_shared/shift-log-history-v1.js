/* 업무일지 이전 내용 보관

   저장 · [동기화] · 삭제로 일지가 바뀌기 직전의 내용을 shift_log_history에 그대로 남긴다.
   - 내용이 그대로인 저장([동기화]를 한 번 더 누른 경우 등)은 남기지 않는다.
   - 지웠다가 다시 가져온 일지는 id와 버전이 겹칠 수 있어, 바뀐 시각까지 키로 쓴다.
   - 90일이 지난 것은 지운다.
   - 보관에 실패해도 저장은 계속한다. */

const TABLE = 'shift_log_history';
export const SHIFT_LOG_HISTORY_KEEP_DAYS = 90;

/* 저장할 때마다 바뀌는 값과, 따로 보관되는 첨부 목록은 '내용이 바뀌었는지' 비교에서 뺀다. */
const NOT_CONTENT = new Set([
  'updatedAt', 'lastModifiedBy', 'lastModifiedById', 'lastModifiedByRole', 'serverRevision', 'lastSaveId', 'writtenHereAt',
  'attachments', 'legacyAttachmentCount', 'attachmentLoadStatus', 'attachmentLoadError'
]);

const readyDatabases = new WeakSet();

function stableText(value) {
  if (Array.isArray(value)) return `[${value.map(stableText).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).filter(key => value[key] !== undefined).sort()
      .map(key => `${JSON.stringify(key)}:${stableText(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

export function sameShiftLogContent(first, second) {
  const content = log => stableText(Object.fromEntries(Object.entries(log || {}).filter(([key]) => !NOT_CONTENT.has(key))));
  return content(first) === content(second);
}

async function ensureTable(database) {
  if (readyDatabases.has(database)) return;
  await database.prepare(`CREATE TABLE IF NOT EXISTS ${TABLE} (
    log_id TEXT NOT NULL,
    revision INTEGER NOT NULL,
    work_date TEXT NOT NULL,
    shift TEXT NOT NULL,
    role TEXT NOT NULL,
    team TEXT,
    author TEXT,
    author_id TEXT,
    status TEXT,
    log_json TEXT NOT NULL,
    updated_at TEXT,
    last_modified_by TEXT,
    last_modified_by_id TEXT,
    replaced_at TEXT NOT NULL,
    replaced_by TEXT NOT NULL,
    replaced_by_id TEXT NOT NULL,
    replaced_action TEXT NOT NULL,
    PRIMARY KEY (log_id, revision, replaced_at)
  )`).run();
  await database.prepare(`CREATE INDEX IF NOT EXISTS idx_${TABLE}_replaced_at ON ${TABLE} (replaced_at)`).run();
  readyDatabases.add(database);
}

/* existingLog: 지금 서버에 있는 일지. nextLog: 새로 저장할 일지(삭제면 없음). action: save · manual_migrate · delete */
export async function recordShiftLogHistory(database, { existingLog, nextLog = null, user, action, now }) {
  try {
    if (nextLog && sameShiftLogContent(existingLog, nextLog)) return false;
    await ensureTable(database);
    const result = await database.prepare(`INSERT OR IGNORE INTO ${TABLE} (
        log_id, revision, work_date, shift, role, team, author, author_id, status, log_json, updated_at,
        last_modified_by, last_modified_by_id, replaced_at, replaced_by, replaced_by_id, replaced_action)
      SELECT id, revision, work_date, shift, role, team, author, author_id, status, log_json, updated_at,
        last_modified_by, last_modified_by_id, ?, ?, ?, ?
      FROM shift_logs WHERE id = ? AND revision = ?`)
      .bind(now, String(user?.name || ''), String(user?.employeeNo || ''), action, existingLog.id, existingLog.serverRevision).run();
    const oldest = new Date(new Date(now).getTime() - SHIFT_LOG_HISTORY_KEEP_DAYS * 86400000).toISOString();
    await database.prepare(`DELETE FROM ${TABLE} WHERE replaced_at < ?`).bind(oldest).run();
    return Number(result?.meta?.changes || 0) > 0;
  } catch (error) {
    console.error('업무일지 이전 내용 보관 실패(저장은 계속):', error instanceof Error ? error.message : 'unknown error');
    return false;
  }
}
