/* 업무일지 작성 안전장치 V1 (PC · 휴대폰 공용)

   script.js와 mobile-app/mobile-runtime-v14.js의 작성창이 함께 쓴다.
   저장 기준(창을 연 때의 버전)은 두 파일이 직접 지키고, 여기서는 다음을 맡는다.

   1. 작성창을 열거나 취합하기 직전에 그 날과 전날 일지를 서버에서 새로 받는다.
   2. 저장하지 않은 글을 이 기기에 보관했다가 같은 일지를 열면 되살린다.
   3. 다른 사람이 먼저 저장했으면 쓴 글을 지우지 않고 저장된 일지에 합쳐 보여 준다.
   4. [+] 칸에 쓰고 추가하지 않은 글이 있으면 저장 전에 알려 준다. */
(function installDiarySafeSave() {
  'use strict';

  if (window.GSDiarySafeSave) return;

  const STORE = 'gsShiftLog.editorDraft';
  const KEEP_DAYS = 7;       // 보관 기간
  const OFFER_HOURS = 48;    // 화면을 열었을 때 이어 쓸지 먼저 묻는 기간
  const KEEP_EVERY_MS = 1500;
  const REFRESH_TIMEOUT_MS = 6000;

  const text = value => String(value ?? '').replace(/\r\n?/g, '\n').trim();
  const clone = value => (value === undefined ? null : JSON.parse(JSON.stringify(value)));
  const newId = () => (window.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`);

  /* ───────── 합치기(화면과 무관한 계산) ───────── */

  /* 같은 줄인지: 보직 · 구분 · 시간 · TAG · 내용 */
  const entryKey = entry => [entry?.importedFromRole, entry?.category, entry?.time, entry?.tag, entry?.content]
    .map(value => text(value).replace(/[ \t]+/g, ' ')).join('||');

  const entryState = entry => JSON.stringify([entryKey(entry), entry?.excludeFromNavigatorHistory === true, entry?.vBeltReplacement ?? null]);

  const findEntry = (list, entry) => list.find(item => text(item?.id) && text(item.id) === text(entry?.id)) ||
    list.find(item => entryKey(item) === entryKey(entry)) || null;

  /* base: 쓰기 시작할 때의 줄, mine: 내가 쓴 줄, theirs: 지금 저장돼 있는 줄 */
  function mergeEntries(base, mine, theirs) {
    const entries = [...theirs];
    const report = { added: 0, changed: 0, removed: 0, both: 0 };

    mine.forEach(entry => {
      const before = findEntry(base, entry);
      if (before && entryState(before) === entryState(entry)) return;         // 내가 손대지 않은 줄은 저장된 쪽을 따른다

      const saved = findEntry(theirs, entry);
      if (saved && (entryState(saved) === entryState(entry) || (!before && entryKey(saved) === entryKey(entry)))) return; // 이미 저장돼 있다

      if (saved && before && entryState(before) === entryState(saved)) {       // 나만 고친 줄
        entries[entries.indexOf(saved)] = { ...saved, ...entry, id: saved.id || entry.id };
        report.changed += 1;
      } else if (saved) {                                                     // 두 사람이 다르게 고친 줄은 둘 다 남긴다
        entries.splice(entries.indexOf(saved) + 1, 0, { ...entry, id: newId() });
        report.both += 1;
      } else {
        entries.push(entry);
        report[before ? 'changed' : 'added'] += 1;
      }
    });

    base.forEach(before => {                                                  // 내가 지운 줄(그 사이 고쳐지지 않은 것만)
      if (findEntry(mine, before)) return;
      const saved = findEntry(theirs, before);
      if (saved && entries.includes(saved) && entryState(saved) === entryState(before)) {
        entries.splice(entries.indexOf(saved), 1);
        report.removed += 1;
      }
    });

    return { entries, report };
  }

  /* 운전현황 비교: 설비별 목록이면 이름 · 상태 · 내용, 아니면 글 */
  function operationKey(status) {
    const items = status?.operationItems || [];
    return items.length ? JSON.stringify(items.map(item => [text(item.name), text(item.type), text(item.content)])) : text(status?.content);
  }

  /* 반환: 'mine' 내 값을 쓴다 · 'saved' 저장된 값을 쓴다 · 'both' 둘 다 고쳐서 저장된 값을 두고 내 값을 알려 준다 */
  function mergeOperation(base, mine, theirs) {
    const [before, my, saved] = [base, mine, theirs].map(operationKey);
    if (!my || my === before || my === saved) return 'saved';
    return saved === before ? 'mine' : 'both';
  }

  /* ───────── 이 기기에 보관 ───────── */

  const keyOf = (owner, { date, shift, role }) => [STORE, owner, date, shift, role].join('||');

  function readDraft(key) {
    try {
      const draft = JSON.parse(localStorage.getItem(key) || 'null');
      return draft?.v === 1 && Array.isArray(draft.entries) && Array.isArray(draft.base?.entries) ? { ...draft, key } : null;
    } catch {
      return null;
    }
  }

  function writeDraft(key, draft) {
    try {
      localStorage.setItem(key, JSON.stringify(draft));
    } catch (error) {
      console.warn('쓰던 업무일지 글을 이 기기에 보관하지 못했습니다:', error);
    }
  }

  function removeDraft(key) {
    try {
      if (key) localStorage.removeItem(key);
    } catch { /* 저장소를 못 쓰는 브라우저 */ }
  }

  function allDrafts() {
    try {
      return Object.keys(localStorage).filter(key => key.startsWith(`${STORE}||`)).map(key => readDraft(key) || { key, savedAt: '' });
    } catch {
      return [];
    }
  }

  /* 작성창이 열려 있는 동안 표를 잡아 둔다. 새 탭은 이 표를 보고 이어 쓸지 묻지 않는다. */
  const lockName = owner => `${STORE}||${owner}`;

  function holdLock(owner) {
    let release;
    const ended = new Promise(resolve => { release = resolve; });
    navigator.locks?.request(lockName(owner), { mode: 'shared' }, () => ended).catch(() => {});
    return release;
  }

  async function isWritingInAnotherTab(owner) {
    const locks = await navigator.locks?.query().catch(() => null);
    return Boolean(locks?.held?.some(lock => lock.name === lockName(owner)));
  }

  /* ───────── 작성창 상태 ───────── */

  let session = null;        // 열려 있는 작성창: { owner, key, kept, base, unconfirmedSaveIds, signature, timer, release }
  let opening = null;        // 여는 중(두 번 눌러도 한 번만 연다)
  let reopenDraft = null;    // 다시 열면서 합칠 글
  let conflictOpen = false;
  let leaving = false;       // 로그인 화면으로 옮기는 중

  const isOpen = () => elements.logEditorModal?.classList.contains('is-open') === true;
  const isExistingLog = () => Boolean(logEditorBase);
  const me = () => getCurrentShiftLogUserIdentity().employeeNo;

  const readIdentity = () => ({
    date: text(elements.logDate?.value),
    shift: text(elements.logShift?.value).toUpperCase(),
    role: normalizeMemberLogRole(elements.logRole?.value || '')
  });

  /* 파트장 운전현황은 팀원 일지에서 취합하므로 보관하지 않는다.
     새 일지는 앞 근무에서 이어받은 값 그대로면 '내가 쓴 값'이 아니다. */
  function readOperation(role) {
    if (role === '파트장') return null;
    const shown = hasPendingOperationStatusEdit() ? readOperationStatusEditor() : null;
    const status = shown?.content ? shown : appState.currentOperationStatus;
    return status && (isExistingLog() || status.updatedAt) ? clone(status) : null;
  }

  const quickAddRows = () => [...document.querySelectorAll('#logEditorModal .leader-role-quick-add-row')]
    .filter(row => text(row.querySelector('.leader-role-quick-add-content')?.value));

  function readEditor() {
    const identity = readIdentity();
    return {
      ...identity,
      team: text(elements.logTeam?.value),
      isSubstitute: elements.logIsSubstitute?.checked === true,
      entries: clone(Array.isArray(appState.editorEntries) ? appState.editorEntries : []),
      operation: readOperation(identity.role),
      memberImportSeen: identity.role === '파트장' ? clone(appState.memberImportSeen || {}) : undefined,
      pending: [
        ...(diaryContextEntryDrafts?.exportPending?.() || []),
        ...quickAddRows().map(row => ({
          type: 'quick',
          role: row.dataset.leaderRole,
          time: text(row.querySelector('.leader-role-quick-add-time')?.value),
          content: text(row.querySelector('.leader-role-quick-add-content')?.value)
        }))
      ]
    };
  }

  const contentState = state => JSON.stringify([state.entries.map(entryState), operationKey(state.operation), state.isSubstitute, state.pending]);

  const hasUnsaved = () => Boolean(session && isOpen() && contentState(readEditor()) !== contentState(session.base));

  function buildDraft(state = readEditor()) {
    return { v: 1, savedAt: new Date().toISOString(), owner: session.owner, base: session.base, unconfirmedSaveIds: session.unconfirmedSaveIds, ...state };
  }

  /* 이 창이 보관한 글만 지운다. 잠긴 일지라 아직 못 되살린 글이나 다른 탭의 글은 건드리지 않는다. */
  function forget() {
    if (session.kept) removeDraft(session.key);
    session.kept = false;
  }

  /* 바뀐 글이 있으면 보관하고, 저장된 내용과 같아지면 보관한 것을 지운다. */
  function keep({ force = false } = {}) {
    if (!session || !isOpen()) return;
    const state = readEditor();
    const signature = JSON.stringify([state.date, state.shift, state.role, contentState(state)]);
    if (!force && signature === session.signature) return;
    session.signature = signature;

    const key = keyOf(session.owner, state);
    if (session.key !== key) forget();
    session.key = key;

    if (contentState(state) === contentState(session.base)) {
      forget();
    } else {
      writeDraft(key, buildDraft(state));
      session.kept = true;
    }
  }

  function endSession() {
    if (session) {
      window.clearInterval(session.timer);
      session.release();
    }
    session = null;
    hideNotice();
  }

  /* 지금 화면을 기준으로 삼는다. 버전은 작성창이 저장 기준으로 잡은 일지(logEditorBase)에서 읽는다. */
  const currentBase = (state = readEditor()) => ({
    ...state, pending: [], id: logEditorBase?.id || '', revision: logEditorBase?.revision || 0
  });

  function startSession() {
    endSession();
    const owner = me();
    session = {
      owner, key: '', kept: false, base: currentBase(), unconfirmedSaveIds: [], signature: '',
      timer: window.setInterval(keep, KEEP_EVERY_MS), release: holdLock(owner)
    };
  }

  /* ───────── 서버에서 새로 받기 ───────── */

  function addDays(date, days) {
    const value = new Date(`${date}T00:00:00`);
    value.setDate(value.getDate() + days);
    return formatInputDate(value);
  }

  /* 그 날과 전날 일지를 다시 받아 화면 목록을 바꾼다.
     반환: 'fresh' 새로 받음 · 'failed' 연결 실패(가진 목록으로 계속) · 'login' 로그인 만료 */
  async function refreshLogs(date) {
    const to = text(date);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(to) || !getShiftLogSessionToken()) return 'failed';
    const from = addDays(to, -1);
    const slowNotice = window.setTimeout(() => showToast('최신 업무일지를 확인하는 중입니다.', 2500), 900);

    try {
      const logs = await Promise.race([
        loadSharedShiftLogsFromServer(`?from=${from}&to=${to}`),
        new Promise((resolve, reject) => { window.setTimeout(() => reject(new Error('timeout')), REFRESH_TIMEOUT_MS); })
      ]);
      const received = new Set(logs.map(getShiftLogGroupKey));
      appState.logs = [
        ...logs,
        ...appState.logs.filter(log => (isReadOnlyLegacyShiftLog(log)
          ? !received.has(getShiftLogGroupKey(log))
          : text(log.date) < from || text(log.date) > to))
      ];
      renderLogTable();
      updateShiftMemberCardStates();
      return 'fresh';
    } catch (error) {
      if (error?.status === 401) return 'login';
      console.warn('최신 업무일지를 받지 못해 가진 목록으로 계속합니다:', error);
      return 'failed';
    } finally {
      window.clearTimeout(slowNotice);
    }
  }

  function findLog({ id = '', date, shift, role }) {
    const sameWork = appState.logs.filter(log => text(log?.date) === text(date) && text(log?.shift).toUpperCase() === text(shift).toUpperCase() &&
      normalizeMemberLogRole(log?.role) === normalizeMemberLogRole(role));
    return appState.logs.find(log => text(id) && text(log?.id) === text(id)) ||
      sameWork.find(log => !isReadOnlyLegacyShiftLog(log)) || sameWork[0] || null;
  }

  /* ───────── 안내 문구 ───────── */

  const shiftName = ({ date, shift }) => `${text(date).slice(5).replace('-', '/')} ${getShiftDisplayName(shift)}`;

  function timeText(value) {
    const full = formatDateTime(value);                       // 2026-12-24 14:32
    return full.slice(0, 10) === formatInputDate(new Date()) ? full.slice(11) : full.slice(5).replace('-', '/');
  }

  const savedBy = log => text(log?.lastModifiedBy || log?.author) || '다른 사용자';
  const savedAt = log => (text(log?.updatedAt) ? `${timeText(log.updatedAt)}에 ` : '');

  function hideNotice() {
    document.getElementById('diarySafeNotice')?.remove();
  }

  /* 작성창 맨 위 안내줄: kind는 restore · merge · exists */
  function showNotice({ kind, lines, detail = '', button, action }) {
    hideNotice();
    const notice = document.createElement('div');
    notice.id = 'diarySafeNotice';
    notice.className = 'diary-safe-notice';
    notice.dataset.kind = kind;
    notice.setAttribute('role', 'status');

    const body = document.createElement('div');
    body.className = 'diary-safe-notice__text';
    lines.filter(Boolean).forEach((line, index) => {
      const row = document.createElement(index ? 'span' : 'strong');
      row.textContent = line;
      body.appendChild(row);
    });
    if (detail) {
      const mine = document.createElement('pre');
      mine.textContent = detail;
      body.appendChild(mine);
    }
    notice.appendChild(body);

    const control = document.createElement('button');
    control.type = 'button';
    control.textContent = button;
    control.dataset.memberRequestLockExempt = 'true';
    control.addEventListener('click', () => void action());
    notice.appendChild(control);

    elements.logEditorForm.prepend(notice);
    const toTop = () => { elements.logEditorModal.querySelector('.modal-body')?.scrollTo(0, 0); };
    toTop();
    void settle().then(toTop);                                // 되살린 [+] 칸으로 화면이 내려간 경우
  }

  /* 새 일지를 쓰는데 같은 날짜·근무·보직 일지가 이미 있으면 미리 알려 준다. */
  function noticeExistingLog() {
    if (!session || isExistingLog()) return;
    const existing = findLog(readIdentity());
    const shown = document.getElementById('diarySafeNotice');
    if (!existing) {
      if (shown?.dataset.kind === 'exists') hideNotice();
      return;
    }
    showNotice({
      kind: 'exists',
      lines: [`${shiftName(existing)} ${existing.role} 업무일지가 이미 있습니다.`, `${savedBy(existing)} 님이 ${savedAt(existing)}저장했습니다.`],
      button: '저장된 업무일지 열기',
      action: async () => {
        const latest = findLog(readIdentity()) || existing;
        if (hasUnsaved()) {
          await resolveConflict(latest);
          return;
        }
        closeLogEditor();
        openLogDetail(latest);
      }
    });
  }

  /* ───────── 되살리기 · 합치기 ───────── */

  function restorePending(pending) {
    const list = Array.isArray(pending) ? pending : [];
    diaryContextEntryDrafts?.restorePending?.(list.filter(item => item.type !== 'quick'));

    list.filter(item => item.type === 'quick').forEach(item => {
      document.querySelector(`#logEditorModal [data-role-group="${item.role}"] .leader-role-quick-add-button`)?.click();
      const row = document.querySelector(`#logEditorModal .leader-role-quick-add-row[data-leader-role="${item.role}"]`);
      if (!row) return;
      row.querySelector('.leader-role-quick-add-time').value = item.time;
      row.querySelector('.leader-role-quick-add-content').value = item.content;
    });
  }

  /* 서버 일지로 채운 작성창에 쓰던 글을 얹는다. */
  async function applyDraft(draft, latest, kind) {
    const saved = readEditor();
    const isMySave = Boolean(latest?.lastSaveId) && (draft.unconfirmedSaveIds || []).includes(latest.lastSaveId);
    const base = isMySave ? saved : draft.base;                 // 응답을 못 받은 내 저장이면 그 저장이 기준이다
    const merged = mergeEntries(base.entries, draft.entries, saved.entries);
    const operation = mergeOperation(base.operation, draft.operation, saved.operation);

    appState.editorEntries = merged.entries;
    if (draft.memberImportSeen) appState.memberImportSeen = { ...appState.memberImportSeen, ...draft.memberImportSeen };
    if (operation === 'mine') {
      appState.currentOperationStatus = { ...draft.operation, updatedAt: draft.operation.updatedAt || draft.savedAt };
      renderOperationStatusCard();
    }
    if (elements.logIsSubstitute && draft.isSubstitute !== base.isSubstitute) elements.logIsSubstitute.checked = draft.isSubstitute;
    if (merged.report.added || merged.report.both || merged.report.changed) sortImportedLogEntries();
    renderLogEntryTable();
    if (saved.role === '파트장') updateMemberLogImportStatus();
    if (draft.pending?.length) {
      await settle();                                           // 표를 다시 그린 뒤에 생기는 [+] 버튼을 기다린다
      if (!session || !isOpen()) return;
      restorePending(draft.pending);
    }

    if (contentState(readEditor()) === contentState(saved) && operation !== 'both') {
      removeDraft(keyOf(session.owner, saved));                 // 이미 모두 저장돼 있다
      return;
    }

    const { added, changed, removed, both } = merged.report;
    const what = [
      added && `새 줄 ${added}`, (changed || both) && `고친 줄 ${changed + both}`, removed && `지운 줄 ${removed}`,
      operation === 'mine' && '운전현황', draft.pending?.length && '쓰던 칸'
    ].filter(Boolean).join(' · ');
    const savedAfterDraft = Boolean(latest) && !isMySave && (text(latest.id) !== text(draft.base.id) || Number(latest.serverRevision) !== Number(draft.base.revision));

    showNotice({
      kind,
      lines: [
        kind === 'merge'
          ? `${savedBy(latest)} 님이 ${savedAt(latest)}저장한 업무일지에 내가 쓴 글을 합쳤습니다.`
          : `저장하지 않은 글을 되살렸습니다. (${timeText(draft.savedAt)}까지 쓴 내용)`,
        kind !== 'merge' && savedAfterDraft && `그 뒤 ${savedBy(latest)} 님이 ${savedAt(latest)}저장한 내용에 합쳤습니다.`,
        what && `내가 쓴 글: ${what}`,
        both && `같은 줄을 서로 다르게 고친 ${both}건은 둘 다 남겼습니다.`,
        '확인한 뒤 [임시저장]을 눌러 주세요.',
        operation === 'both' && '운전현황은 둘 다 고쳐서 저장된 값으로 두었습니다. 내가 적은 값:'
      ],
      detail: operation === 'both' ? text(draft.operation.content) : '',
      button: '내가 쓴 글 버리기',
      action: discardMine
    });
    keep({ force: true });
  }

  async function discardMine() {
    const shouldDiscard = await showCompactConfirm({
      title: '내가 쓴 글 버리기',
      message: '저장하지 않은 내 글을 버리고 저장된 업무일지만 볼까요? 버린 글은 다시 불러올 수 없습니다.',
      confirmText: '버리기',
      cancelText: '그대로 두기'
    });
    if (!shouldDiscard || !session) return;

    const state = readEditor();
    removeDraft(session.key);
    removeDraft(keyOf(session.owner, state));
    endSession();
    diaryContextEntryDrafts?.clear?.();
    const log = findLog(state);
    await openLogEditor(log, log ? null : { date: state.date, shift: state.shift, role: state.role, team: state.team, isMyDraft: true });
  }

  /* 저장된 일지를 다시 열고 지금 쓴 글을 합친다. 고른 첨부파일도 유지한다. */
  async function reopenWithMine(log) {
    const files = [...(elements.logAttachments?.files || [])];
    reopenDraft = buildDraft();
    await openLogEditor(log);

    if (files.length && isOpen()) {
      const transfer = new DataTransfer();
      files.forEach(file => transfer.items.add(file));
      elements.logAttachments.files = transfer.files;
      renderAttachmentList();
    }
  }

  async function resolveConflict(latest) {
    if (!session || (conflictOpen && document.querySelector('.compact-confirm-backdrop'))) return;
    conflictOpen = true;
    try {
      keep({ force: true });
      const status = normalizeShiftLogApprovalStatus(latest.status);

      if (!canCurrentUserEditShiftLog(latest)) {
        await showCompactConfirm({
          title: '저장하지 못했습니다',
          message: `${latest.role} 업무일지가 이미 ${status} 상태라 지금은 저장할 수 없습니다.\n쓴 글은 이 기기에 보관했습니다.\n\n결재취소 뒤 [수정]을 누르면 쓴 글을 합쳐서 보여 드립니다.`,
          confirmText: '확인', singleButton: true, multiline: true
        });
        return;
      }

      const who = text(latest.lastModifiedById) === text(me()) ? '다른 화면에서 내가' : `${savedBy(latest)} 님이`;
      const shouldMerge = await showCompactConfirm({
        title: '먼저 저장된 업무일지가 있습니다',
        message: `${latest.role} 업무일지를 ${who} ${savedAt(latest)}먼저 저장했습니다.\n지금 쓴 글은 아직 저장되지 않았습니다.\n\n저장된 업무일지에 내가 쓴 글을 합쳐서 볼까요?`,
        confirmText: '합쳐서 보기', cancelText: '그대로 두기', multiline: true
      });
      if (shouldMerge && session) await reopenWithMine(latest);
    } finally {
      conflictOpen = false;
    }
  }

  /* ───────── 작성창 열기 ───────── */

  /* 원래 열기 코드가 화면을 다 그린 뒤까지 기다린다. */
  async function settle() {
    await new Promise(resolve => window.setTimeout(resolve, 0));
    await Promise.race([
      new Promise(resolve => window.requestAnimationFrame(() => window.requestAnimationFrame(resolve))),
      new Promise(resolve => window.setTimeout(resolve, 200))
    ]);
  }

  async function openLatest(openEditor, log, preset) {
    const mine = reopenDraft;
    reopenDraft = null;
    let target = log;

    if (!log || !isReadOnlyLegacyShiftLog(log)) {
      let date = text(log?.date || preset?.date) || formatInputDate(appState.selectedDate);
      let state = await refreshLogs(date);
      if (state === 'login') return null;

      if (!log && !preset?.isMyDraft) {
        const chosen = await window.GSDiaryHandover?.chooseShift(preset);
        if (chosen === null) return null;                       // 어느 근무를 쓸지 고르지 않음
        preset = chosen || preset;
        if (chosen && chosen.date !== date) {
          date = chosen.date;
          state = await refreshLogs(date);
          if (state === 'login') return null;
        }
      }

      if (state === 'fresh' && log) {
        target = findLog(log);
        if (!target) {
          showToast('이 업무일지는 서버에 없습니다. 목록을 새로 불러왔습니다.', 3500);
          return null;
        }
      } else if (!log && preset?.role) {
        const existing = findLog({ date, shift: preset.shift || appState.selectedShift, role: preset.role });
        if (existing) {
          if (isOpen()) closeLogEditor();
          openLogDetail(existing);
          showToast('이미 저장된 업무일지가 있어 불러왔습니다.', 2600);
          return null;
        }
      }
    }

    endSession();
    await openEditor(target, preset);
    if (!isOpen()) return null;

    await settle();
    if (!isOpen()) return null;
    markLogEditorAsSaved();
    startSession();

    /* 결재요청·결재완료 일지는 잠겨 있으므로, 결재취소 뒤 다시 열 때 되살린다. */
    const opened = logEditorBase && findLog(logEditorBase);
    const isLocked = Boolean(opened) && ['결재요청', '결재완료'].includes(normalizeShiftLogApprovalStatus(opened.status));
    const draft = mine || (isLocked ? null : readDraft(keyOf(session.owner, readIdentity())));
    if (draft) await applyDraft(draft, opened, mine ? 'merge' : 'restore');
    if (!document.getElementById('diarySafeNotice')) noticeExistingLog();
    return target;
  }

  function open(openEditor, log = null, preset = null) {
    if (!opening) opening = openLatest(openEditor, log, preset).finally(() => { opening = null; });
    return opening;
  }

  /* ───────── 저장 ───────── */

  function saving() {
    if (!session) return null;
    const state = readEditor();
    return {
      saveId: newId(),
      unconfirmedSaveIds: [...session.unconfirmedSaveIds],
      state: { ...state, pending: [], operation: state.role === '파트장' ? null : clone(appState.currentOperationStatus) }
    };
  }

  function saved(ticket) {
    if (!session) return;
    session.base = currentBase(ticket?.state);
    session.unconfirmedSaveIds = [];
    session.signature = '';
    hideNotice();
    keep();
  }

  function saveUnconfirmed(ticket) {
    if (!session || !ticket) return;
    session.unconfirmedSaveIds = [...session.unconfirmedSaveIds, ticket.saveId].slice(-10);
    keep({ force: true });
  }

  function closed() {
    if (!session) return;
    forget();
    endSession();
  }

  /* 추가하지 않은 글이 있으면 저장·결재 전에 그 칸으로 데려간다. */
  function blockSave() {
    const quickRow = quickAddRows()[0];
    if (quickRow) {
      showToast(`${quickRow.dataset.leaderRole} 업무 추가 칸에서 [추가] 또는 ×를 누른 뒤 다시 시도해 주세요.`, 3000);
      quickRow.querySelector('.leader-role-quick-add-content').focus();
      return true;
    }
    return diaryContextEntryDrafts?.blockSave?.() === true;
  }

  /* ───────── 로그인 · 화면 시작 ───────── */

  function keepNow() {
    keep({ force: true });
    leaving = isMobileShiftLogAppRoute();
  }

  async function resumeDraft(draft) {
    if (await refreshLogs(draft.date) === 'login') return;
    const log = findLog(draft);
    await openLogEditor(log, log ? null : { date: draft.date, shift: draft.shift, role: draft.role, team: draft.team, isMyDraft: true });
  }

  /* 화면이 준비되고 다른 창이 없을 때 한 번만 묻는다. */
  function offerDraft(owner, retries = 30) {
    window.setTimeout(async () => {
      const limit = Date.now() - OFFER_HOURS * 3600000;
      const draft = allDrafts().filter(item => item.owner === owner && !item.offered && Date.parse(item.savedAt) > limit)
        .sort((first, second) => second.savedAt.localeCompare(first.savedAt))[0];
      if (!draft || me() !== owner) return;

      const isBusy = document.documentElement.classList.contains('mobile-app-boot-v13') || opening ||
        document.querySelector('.modal-backdrop.is-open, .compact-confirm-backdrop');
      if (isBusy) {
        if (retries > 0) offerDraft(owner, retries - 1);
        return;
      }

      if (await isWritingInAnotherTab(owner)) return;
      const { key, ...stored } = draft;
      writeDraft(key, { ...stored, offered: true });
      const shouldResume = await showCompactConfirm({
        title: '저장하지 않은 업무일지 글이 있습니다',
        message: `${shiftName(draft)} ${draft.role} · ${timeText(draft.savedAt)}까지 쓴 글입니다.\n이어서 쓸까요?\n\n[나중에]를 눌러도 그 업무일지의 작성·수정 창을 열면 되살아납니다.`,
        confirmText: '이어 쓰기', cancelText: '나중에', multiline: true
      });
      if (shouldResume) await resumeDraft(draft);
    }, 1200);
  }

  function appOpened(employeeNo) {
    const owner = text(employeeNo);
    if (session && session.owner !== owner) {                   // 다른 사람이 로그인하면 앞 사람 글은 보관만 하고 닫는다
      keep({ force: true });
      endSession();
      if (isOpen()) closeLogEditor();
    }
    const oldest = Date.now() - KEEP_DAYS * 86400000;
    allDrafts().filter(draft => !(Date.parse(draft.savedAt) > oldest)).forEach(draft => removeDraft(draft.key));
    if (owner) offerDraft(owner);
  }

  /* ───────── 화면 연결 ───────── */

  const SAVE_BUTTONS = '#saveDraftButton, #requestApprovalButton, #leaderDraftSaveButton, #leaderApprovalCompleteButton';

  document.addEventListener('click', event => {
    const button = event.target instanceof Element ? event.target.closest('button') : null;
    if (!button?.matches(SAVE_BUTTONS) || button.dataset.memberApprovalAction === 'cancel' || !blockSave()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);

  document.addEventListener('submit', event => {
    if (event.target?.id !== 'logEditorForm' || !blockSave()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);

  document.addEventListener('change', async event => {
    if (!['logDate', 'logShift', 'logRole'].includes(event.target?.id) || !session || isExistingLog()) return;
    const identity = JSON.stringify(readIdentity());
    const state = await refreshLogs(readIdentity().date);
    if (state === 'login' || !session || isExistingLog() || identity !== JSON.stringify(readIdentity())) return;
    if (!appState.currentOperationStatus?.updatedAt) await refreshOperationStatusForCurrentRole();
    noticeExistingLog();
  });

  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') keep(); });
  window.addEventListener('pagehide', () => keep({ force: true }));
  window.addEventListener('beforeunload', event => {
    if (leaving || !session || !isOpen()) return;
    if (hasUnsaved() || elements.logAttachments?.files?.length) {
      event.preventDefault();
      event.returnValue = '';
    }
  });

  window.GSDiarySafeSave = Object.freeze({
    open, refreshLogs, resolveConflict, hasUnsaved, saving, saved, saveUnconfirmed, closed, keepNow, appOpened,
    core: Object.freeze({ mergeEntries, mergeOperation })
  });
})();
