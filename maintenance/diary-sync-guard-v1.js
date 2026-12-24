/* [동기화]가 GS Shift Log에서 쓴 일지를 바꾸지 않게 하기 V1 (PC · 휴대폰 공용)

   서버(functions/_shared/diary-sync-guard-v1.js)가 같은 기준으로 막는다. 여기서는
   1. 보직 선택창에서 여기서 쓴 일지가 있는 보직을 고를 수 없게 하고, 왜 그런지 보여 준다.
   2. 확인창과 결과 안내에 넣을 글을 만든다.
   [동기화] 버튼을 없앨 때 이 파일도 함께 뺀다. */
(function installDiarySyncGuard() {
  'use strict';

  if (window.GSDiarySyncGuard) return;

  const text = value => String(value ?? '').trim();

  /* 직접 쓴 일지이거나, 가져온 뒤 여기서 고치거나 결재한 일지인지(서버와 같은 기준) */
  const isWrittenHere = log => Boolean(log) && !isReadOnlyLegacyShiftLog(log) &&
    (!text(log.legacyDiaryId || log.legacy_diary_id) || Boolean(text(log.writtenHereAt)));

  /* 그 날짜·근무에서 [동기화]가 그대로 두는 보직(화면 순서) */
  function keptRoles({ workDate, currentShift }) {
    const kept = new Set(appState.logs
      .filter(log => text(log?.date) === workDate && text(log?.shift).toUpperCase() === currentShift && isWrittenHere(log))
      .map(log => normalizeMemberLogRole(log.role)));
    return CURRENT_SHIFT_LEGACY_SYNC_ROLES.filter(role => kept.has(role));
  }

  /* ───────── 보직 선택창 ───────── */

  function noteElement(modal) {
    let note = modal.querySelector('.diary-sync-kept-note');
    if (!note) {
      note = document.createElement('p');
      note.className = 'diary-sync-kept-note';
      modal.querySelector('.current-shift-sync-role-list').after(note);
    }
    return note;
  }

  function mark(context) {
    const { modal, roleInputs, confirmButton, selectAllButton } = getCurrentShiftSyncRoleModalElements();
    const kept = keptRoles(context);

    roleInputs.forEach(input => {
      const keep = kept.includes(normalizeMemberLogRole(input.value));
      const label = input.closest('label');
      if (keep) input.checked = false;
      else if (input.disabled) input.checked = true;                       // 그 사이 지워진 일지는 다시 가져올 수 있다
      input.disabled = keep;
      label.classList.toggle('is-kept', keep);
      label.querySelector('.diary-sync-kept-tag')?.remove();
      if (keep) label.insertAdjacentHTML('beforeend', '<em class="diary-sync-kept-tag">여기서 쓴 일지</em>');
    });

    const note = noteElement(modal);
    note.hidden = !kept.length;
    note.textContent = kept.length
      ? 'GS Shift Log에서 쓰거나 고친 일지는 바뀌지 않습니다. 이전일지 내용으로 바꾸려면 그 일지를 먼저 삭제해 주세요.'
      : '';
    confirmButton.disabled = kept.length === roleInputs.length;
    selectAllButton.disabled = confirmButton.disabled;
  }

  /* 창을 연 뒤 지금 화면의 목록으로 먼저 표시하고, 서버에서 새로 받아 다시 표시한다. */
  async function openPicker(context) {
    mark(context);
    await window.GSDiarySafeSave?.refreshLogs(context.workDate);
    const { modal } = getCurrentShiftSyncRoleModalElements();
    const now = getCurrentShiftLegacySyncContext();
    if (!modal.hidden && now?.workDate === context.workDate && now?.currentShift === context.currentShift) mark(context);
  }

  /* ───────── 안내 글 ───────── */

  const confirmLines = kept => (kept.length
    ? [`그대로 두는 보직: ${kept.join(', ')}`, '(GS Shift Log에서 쓰거나 고친 일지)', '']
    : []);

  /* 결과 안내: 두 문장이면 더 오래 보여 준다. */
  function showResult(message, kept) {
    if (!kept.length) { showToast(message); return; }
    const order = CURRENT_SHIFT_LEGACY_SYNC_ROLES.filter(role => kept.includes(role));
    showToast(`${message}. 여기서 쓴 ${order.join('·')} 일지는 그대로 두었습니다.`, 5000);
  }

  window.GSDiarySyncGuard = Object.freeze({ isWrittenHere, keptRoles, openPicker, confirmLines, showResult });
})();
