/* [동기화]가 바꾸면 안 되는 업무일지 가리기

   GS Shift Log에 직접 쓴 일지와, 예전 시스템에서 가져온 뒤 여기서 고치거나 결재한 일지는
   [동기화]를 눌러도 그대로 둔다. 가져온 그대로인 일지만 예전 시스템의 새 내용으로 바꾼다.

   - 가져온 일지에는 legacyDiaryId가 있다. 작성창에서 저장하면 이 값이 빠진다.
   - 결재만 한 일지에는 이 값이 남으므로, 여기서 처음 손댄 시각(writtenHereAt)을 따로 적는다.
   화면(maintenance/diary-sync-guard-v1.js)도 같은 기준으로 보직 선택창에 표시한다. */

const text = value => String(value ?? '').trim();

export function isWrittenHere(log) {
  if (!log) return false;
  return !text(log.legacyDiaryId || log.legacy_diary_id) || Boolean(text(log.writtenHereAt));
}

/* 처음 손댄 시각만 남긴다(저장할 때마다 바뀌면 내용이 그대로여도 이전 내용 보관에 쌓인다). */
export function markWrittenHere(log, existingLog, now) {
  log.writtenHereAt = text(existingLog?.writtenHereAt) || now;
  return log;
}

export function clearWrittenHere(log) {
  delete log.writtenHereAt;
  return log;
}
