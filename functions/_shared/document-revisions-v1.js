/* DOCUMENT_REVISIONS_V1: 맨홀 개폐관리 · 계획정비(Logic 개선 · 작업필요사항) 문서를 덮어쓰기 전에 이전 내용을 남긴다.
   - 문서마다 최근 REVISION_KEEP번(누가 · 언제 저장한 내용이었는지 포함). 화면에는 나오지 않고, 잘못 지웠을 때 되살리는 데 쓴다.
   - 이력 기록이 실패해도 저장은 그대로 성공한다. */
export const REVISION_KEEP = 30;
const HISTORY_OF = Object.freeze({
  manhole_management_documents: 'manhole_management_revisions',
  planned_maintenance_documents: 'planned_maintenance_revisions'
});
const ready = new WeakMap();

async function ensureHistory(db, history) {
  const known = ready.get(db) || new Set();
  if (known.has(history)) return;
  await db.prepare(`CREATE TABLE IF NOT EXISTS ${history} (
    document_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    content_json TEXT NOT NULL,
    saved_by_id TEXT NOT NULL,
    saved_by_name TEXT NOT NULL,
    saved_at TEXT NOT NULL,
    PRIMARY KEY (document_id, version)
  )`).run();
  known.add(history);
  ready.set(db, known);
}

export async function recordDocumentRevision(db, documents, documentId) {
  const history = HISTORY_OF[documents];
  if (!history || !documentId) return;
  try {
    await ensureHistory(db, history);
    await db.prepare(`INSERT OR IGNORE INTO ${history}(document_id, version, content_json, saved_by_id, saved_by_name, saved_at)
      SELECT id, version, content_json, last_modified_by_id, last_modified_by_name, updated_at FROM ${documents} WHERE id = ?`)
      .bind(documentId).run();
    await db.prepare(`DELETE FROM ${history} WHERE document_id = ? AND version NOT IN
      (SELECT version FROM ${history} WHERE document_id = ? ORDER BY version DESC LIMIT ${REVISION_KEEP})`)
      .bind(documentId, documentId).run();
  } catch (error) {
    console.error('document history failed:', error instanceof Error ? error.message : 'unknown error');
  }
}
