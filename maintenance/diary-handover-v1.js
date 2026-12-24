/* 업무일지 인계 · 취합 V1 (PC · 휴대폰 공용)

   script.js와 mobile-app/mobile-runtime-v14.js의 작성창이 함께 쓴다.

   1. [이전일지 가져오기]: 인계사항 · 지시사항 · 비고를 같은 규칙으로 가져온다.
   2. 파트장 취합: 팀원 일지의 줄과 파트장 일지의 줄을 하나씩 짝지어, 파트장이 고친 글은 남긴다.
   3. 어느 일지의 어느 줄에서 왔는지를 저장하고, 일지를 다시 열 때 되살린다.
   4. 교대 시각이 지나면 첫 화면을 새 근무로 바꾸고, 어느 근무 일지를 쓸지 헷갈릴 때 묻는다. */
(function installDiaryHandover() {
  'use strict';

  if (window.GSDiaryHandover) return;

  const MEMBER_ROLES = ['TGO', 'BCO1', 'BCO2', 'TO', 'BO1', 'BO2'];
  const FULL_ROLES = ['TGO', 'BCO1', 'BCO2'];      // 일괄 취합에서 모든 줄을 가져오는 보직. 나머지는 발행 내역만
  const LEADER = '파트장';

  const text = value => String(value ?? '').replace(/\r\n?/g, '\n').trim();

  /* ───────── 줄 비교(화면과 무관한 계산) ───────── */

  const LEADING_NUMBER = /^(?:\d+\s*[.)\-:：](?!\d)\s*|[①②③④⑤⑥⑦⑧⑨⑩]\s*)/u;

  const plain = value => text(value).normalize('NFKC').replace(/[\u200B-\u200D\u2060\uFEFF]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();
  const compact = value => plain(value).replace(/ /g, '');

  function kindOf(entry) {
    const category = compact(entry?.category);
    if (category.includes('비고')) return 'remark';
    if (category === '지시사항') return 'instruction';
    return /^(TM|BM|CM)발행/.test(category) ? 'issue' : 'handover';
  }

  /* 같은 글인지 보는 글자: 구분 · TAG · 시간 · 내용. 저장하고 다시 열면서 시간이나 [TAG]의 자리가 바뀌어도 같은 값이 나온다. */
  function lineText(entry) {
    const line = typeof normalizeExistingLogEntryTime === 'function' ? normalizeExistingLogEntryTime(entry || {}) : entry;
    const kind = kindOf(line);
    const category = kind === 'remark' ? '비고' : compact(line?.category).replace(/^인계(사항)?$/, '');
    const tag = kind === 'remark' || kind === 'instruction' ? '' : compact(line?.tag).replace(/[[\]]/g, '');
    return [category, tag, plain(`${text(line?.time)} ${text(line?.content).replace(LEADING_NUMBER, '')}`)].join('|');
  }

  /* 줄마다 저장하므로 글자 대신 짧은 값으로 바꾼다. */
  function lineKey(entry) {
    let first = 0xdeadbeef, second = 0x41c6ce57;
    for (const letter of lineText(entry)) {
      const code = letter.codePointAt(0);
      first = Math.imul(first ^ code, 2654435761);
      second = Math.imul(second ^ code, 1597334677);
    }
    first = Math.imul(first ^ (first >>> 16), 2246822507) ^ Math.imul(second ^ (second >>> 13), 3266489909);
    second = Math.imul(second ^ (second >>> 16), 2246822507) ^ Math.imul(first ^ (first >>> 13), 3266489909);
    return (4294967296 * (2097151 & second) + (first >>> 0)).toString(36);
  }

  /* 가져온 뒤에 고친 줄인지. 표시가 없는 예전 줄은 알 수 없으므로 고친 줄로 본다(지우지 않는다). */
  const isEdited = entry => lineKey(entry) !== text(entry?.importedKey);

  const roleOf = entry => normalizeMemberLogRole(entry?.importedFromRole || '');
  const isCarried = entry => [entry?.inheritedSource, entry?.source].some(value => text(value).startsWith('previous-shift'));
  const isFromMember = entry => MEMBER_ROLES.includes(roleOf(entry)) && !['leader-manual', 'leader-role-manual', 'legacy-leader-own'].includes(text(entry?.source));

  const isCollected = entry => isFromMember(entry) && !isCarried(entry);       // 이번 근무 팀원 일지에서 취합한 줄

  /* mine: 작성창의 줄, previous: 앞 근무 일지에서 가져올 줄
     이미 있는 줄은 넣지 않는다. 앞 근무자가 그 뒤에 고친 줄은 새 글로 바꾸고, 나도 고쳤으면 둘 다 남긴다. */
  function planPrevious(mine, previous) {
    const entries = [...mine];
    const keys = new Map(entries.map(entry => [entry, lineKey(entry)]));
    const report = { added: 0, updated: 0, both: 0 };
    const taken = new Set();
    const take = (line, same) => {                                   // 파트장 일지에는 보직이 다른 같은 글이 있을 수 있다
      const entry = entries.find(item => !taken.has(item) && [roleOf(line), ''].includes(roleOf(item)) && same(item));
      if (entry) taken.add(entry);
      return entry;
    };

    const changed = previous
      .filter(line => !take(line, entry => entry.importedKey === line.importedKey))
      .filter(line => !take(line, entry => keys.get(entry) === line.importedKey));

    changed.forEach(line => {
      const before = line.importedFromEntryId && take(line, entry => entry.importedFromEntryId === line.importedFromEntryId);
      if (!before) {
        entries.push(line);
        report.added += 1;
      } else if (isEdited(before)) {
        entries.splice(entries.indexOf(before) + 1, 0, line);
        report.both += 1;
      } else {
        entries[entries.indexOf(before)] = { ...line, id: before.id };
        report.updated += 1;
      }
      taken.add(line);
    });

    return { entries, report };
  }

  /* mine: 파트장 작성창의 줄
     logs: [{ role, lines, scope, known }]
       lines: 팀원 일지의 모든 줄 (isRepeated: 위 보직이 같은 발행을 적어 빼는 줄)
       scope: 이번에 새로 넣어도 되는 줄
       known: 전에 가져온 적이 있는 줄(지금 없으면 파트장이 지운 것)
     restore: 파트장이 지운 줄도 다시 넣는다 */
  function planMembers(mine, logs, { restore = false } = {}) {
    const entries = [...mine];
    const report = { added: 0, updated: 0, both: 0, edited: 0, removed: 0 };
    const seen = {};
    const usedIds = new Set(entries.map(entry => text(entry.id)));
    const withId = (line, otherwise) => {                            // 줄 번호(id)는 팀원 일지와 같게 하고, 이미 쓰고 있으면 다른 값을 쓴다
      const id = usedIds.has(text(line.id)) ? otherwise : line.id;
      usedIds.add(text(id));
      return id;
    };
    const addLine = (line, at = entries.length) => entries.splice(at, 0, { ...line, id: withId(line, createLogEntryId()) });

    logs.forEach(({ role, lines, scope = lines, known = [] }) => {
      const candidates = entries.filter(entry => isFromMember(entry) && roleOf(entry) === role);
      const keys = new Map(candidates.map(entry => [entry, lineKey(entry)]));
      const wasEdited = entry => keys.get(entry) !== text(entry.importedKey);
      const pairs = new Map();                                      // 팀원 줄 → 파트장 줄
      const paired = new Set();
      const pairRest = same => lines.filter(line => !pairs.has(line)).forEach(line => {
        const entry = candidates.find(item => !paired.has(item) && same(item, line));
        if (!entry) return;
        pairs.set(line, entry);
        paired.add(entry);
      });

      pairRest((entry, line) => entry.importedKey === line.importedKey);
      pairRest((entry, line) => keys.get(entry) === line.importedKey);
      const unchanged = new Set(pairs.keys());                      // 팀원이 고치지 않은 줄
      pairRest((entry, line) => [entry.id, entry.importedFromEntryId].some(id => text(id) && [line.importedFromEntryId, line.originEntryId].includes(text(id))));

      const present = new Set();
      lines.forEach(line => {
        const entry = pairs.get(line);
        const inScope = scope.includes(line);

        if (!entry) {
          if (!inScope) return;
          if (!restore && known.includes(line.importedKey)) {
            report.removed += 1;
            return;
          }
          addLine(line);
          report.added += 1;
        } else if (unchanged.has(line)) {
          const isMine = keys.get(entry) !== line.importedKey;      // 파트장이 고친 글
          if (line.isRepeated && !isMine) {
            entries.splice(entries.indexOf(entry), 1);
            return;
          }
          const { time, category, tag, content } = entry;
          entries[entries.indexOf(entry)] = {
            ...line, time, category, tag, content,
            id: withId(line, entry.id),
            vBeltReplacement: (!isMine && window.GSDiaryVBeltConfirm?.copyNormalizedAnnotation(line, entry)) || entry.vBeltReplacement,
            excludeFromNavigatorHistory: entry.excludeFromNavigatorHistory ?? line.excludeFromNavigatorHistory
          };
          report.edited += isMine ? 1 : 0;
        } else if (wasEdited(entry)) {
          addLine(line, entries.indexOf(entry) + 1);
          report.both += 1;
        } else {
          entries[entries.indexOf(entry)] = { ...line, id: withId(line, entry.id) };
          report.updated += 1;
        }
        present.add(line.importedKey);
      });

      /* 팀원 일지에서 없어진 줄. 파트장이 고쳤거나 앞 근무에서 가져온 줄은 둔다. */
      candidates.filter(entry => !paired.has(entry) && !isCarried(entry) && !wasEdited(entry))
        .forEach(entry => { entries.splice(entries.indexOf(entry), 1); });

      seen[role] = lines.filter(line => !line.isRepeated).map(line => line.importedKey).filter(key => present.has(key) || known.includes(key));
    });

    return { entries, report, seen };
  }

  /* ───────── 가져온 줄 표시 저장 · 되살리기 ───────── */

  const SAVED_MARKS = ['importedKey', 'importedFromEntryId', 'inheritedSource'];
  const MARKS = [...SAVED_MARKS, 'source', 'importedFromAuthor', 'importedFromLogId', 'importedFromEntryIndex', 'inheritedFromDate', 'inheritedFromShift'];

  /* 저장할 때 줄에 덧붙이는 값.
     서버는 앞 근무 표시가 있는 줄을 이번 근무가 한 일(점검 완료 · 석회석 입고 등)로 세지 않는다.
     가져온 뒤 글을 고쳤거나 V-belt 교체를 확인한 줄은 이번 근무가 쓴 줄로 저장한다. */
  function marksToSave(entry) {
    const marks = Object.fromEntries(SAVED_MARKS.filter(name => text(entry?.[name])).map(name => [name, text(entry[name])]));
    if (isCarried(entry) && marks.importedKey && (isEdited(entry) || entry.vBeltReplacement?.confirmed === true)) {
      if (text(entry.source).startsWith('previous-shift')) marks.source = 'edited-handover';
      return { ...marks, importedFromLogId: '', importedFromAuthor: '', importedFromEntryIndex: null };
    }
    if (text(entry?.inheritedFromDate)) {
      marks.inheritedFromDate = text(entry.inheritedFromDate);
      marks.inheritedFromShift = text(entry.inheritedFromShift);
    }
    return marks;
  }

  /* 다시 연 일지의 줄에 저장된 표시를 되살린다. 화면에 맞게 줄을 정리하는 동안 표시가 빠지기 때문이다. */
  function restoreMarks(entries, log) {
    const saved = [log?.entries, log?.tmEntries, log?.handoverEntries, log?.instructionEntries, log?.remarkEntries]
      .flatMap(list => (Array.isArray(list) ? list : [])).filter(item => item && typeof item === 'object');

    entries.forEach(entry => {
      const source = saved.find(item => text(item.id) && text(item.id) === text(entry.id)) || saved.find(item => lineText(item) === lineText(entry));
      if (!source) return;
      MARKS.filter(name => name in source).forEach(name => { entry[name] = source[name]; });
      if (text(entry.source) === 'edited-handover') entry.source = 'previous-shift-handover';
    });
  }

  /* ───────── 안내 문구 ───────── */

  const shiftCode = shift => text(shift).toUpperCase().replace(/[\s/]/g, '');
  const shiftName = ({ date, shift }) => `${text(date).slice(5).replace('-', '/')} ${getShiftDisplayName(shift)}`;
  const isDraft = log => normalizeShiftLogApprovalStatus(log?.status) === '임시저장';

  /* 한 문장씩 줄을 바꿔 보여 주고, 문장이 많을수록 오래 둔다. */
  function notify(...sentences) {
    const lines = sentences.filter(Boolean);
    showToast(lines.join(' '), 200 + lines.length * 2000);
    const message = document.querySelector('.center-toast__message');
    if (!message) return;
    message.textContent = lines.join('\n');
    message.style.whiteSpace = 'pre-line';
  }

  /* ───────── 이전일지 가져오기 ───────── */

  const KINDS = {
    handover: { button: 'loadPreviousHandoverEntriesButton', name: '인계사항', subject: '인계사항이', topic: '인계사항은' },
    instruction: { button: 'loadPreviousInstructionEntriesButton', name: '지시사항', subject: '지시사항이', topic: '지시사항은' },
    remark: { button: 'loadPreviousRemarkEntriesButton', name: '비고', subject: '비고가', topic: '비고는' }
  };

  const readContext = () => ({
    date: text(elements.logDate?.value),
    shift: text(elements.logShift?.value).toUpperCase(),
    role: normalizeMemberLogRole(elements.logRole?.value || '')
  });

  /* 새 시스템에 저장된 일지를 먼저 보고, 없으면 예전 시스템에서 받아 둔 일지를 찾는다. */
  async function findPreviousLog({ date, shift }, role) {
    const latest = logs => logs
      .filter(log => text(log?.date) === date && shiftCode(log?.shift) === shift && normalizeMemberLogRole(log?.role) === role)
      .sort((first, second) => Number(isReadOnlyLegacyShiftLog(first)) - Number(isReadOnlyLegacyShiftLog(second)) ||
        text(second.updatedAt).localeCompare(text(first.updatedAt)))[0];
    return latest(appState.logs) || latest(await loadLegacyLogsForOperationStatusDate(date)) || null;
  }

  /* 앞 근무 일지의 줄을 이번 일지에 넣을 모양으로 바꾼다. */
  function previousLines(log, kind, context, role) {
    const lists = [[log.tmEntries, 'TM 발행'], [log.handoverEntries, '인계사항'], [log.instructionEntries, '지시사항'], [log.remarkEntries, '비고']];
    const separated = lists.flatMap(([list, category]) => (Array.isArray(list) ? list : []).map(entry => ({ ...entry, category: entry?.category || category })));
    const all = separated.length ? separated : (Array.isArray(log.entries) ? log.entries : []);
    const hasRemark = all.some(entry => kindOf(entry) === 'remark');
    const source = kind === 'remark' && !hasRemark ? convertSavedNoteToEntries(log.note, log) : all;
    const found = new Set();

    return source.filter(entry => kind === 'remark' && !hasRemark || kindOf(entry) === kind).map((raw, index) => {
      const entry = normalizeExistingLogEntryTime(kind === 'remark' ? { ...raw, category: '비고' } : raw);
      const content = text(entry.content).replace(LEADING_NUMBER, '').trim();
      const line = {
        id: createId(),
        time: text(entry.time),
        category: kind === 'handover' ? text(entry.category) || '인계사항' : KINDS[kind].name,
        tag: kind === 'handover' ? text(entry.tag).toUpperCase() : '',
        content,
        vBeltReplacement: window.GSDiaryVBeltConfirm?.resetCopiedAnnotation(entry, content),
        attachmentName: text(entry.attachmentName || entry.fileName),
        importedFromRole: role === LEADER ? (kind !== 'instruction' && roleOf(entry)) || LEADER : role,
        importedFromAuthor: text(entry.importedFromAuthor || log.author),
        importedFromLogId: text(entry.importedFromLogId || log.id),
        importedFromEntryIndex: Number.isInteger(entry.importedFromEntryIndex) ? entry.importedFromEntryIndex : index,
        importedFromEntryId: text(raw.id),
        source: kind === 'instruction' ? 'leader-manual' : 'previous-shift-handover',
        inheritedSource: `previous-shift-${kind}`,
        inheritedFromDate: context.date,
        inheritedFromShift: context.shift
      };
      if (kind === 'instruction') line.leaderTargetRole = LEADER;
      if (raw.excludeFromNavigatorHistory === true) line.excludeFromNavigatorHistory = true;
      line.importedKey = lineKey(line);
      return line;
    }).filter(line => line.content && !found.has(line.importedKey) && found.add(line.importedKey));
  }

  async function importPrevious(kind) {
    const { button: buttonId, name, subject, topic } = KINDS[kind];
    const button = document.getElementById(buttonId);
    const context = readContext();
    if (!button || button.disabled) return;
    if (kind === 'instruction' && context.role !== LEADER) {
      showToast('지시사항 이전일지 가져오기는 파트장 업무일지에서만 사용할 수 있습니다.');
      return;
    }
    const previous = context.role && getPreviousShiftContext(context.date, context.shift);
    if (!previous) {
      showToast('날짜·근무·보직 정보를 먼저 확인해 주세요.');
      return;
    }

    const label = button.textContent;
    button.disabled = true;
    button.textContent = '가져오는 중...';
    try {
      const state = await window.GSDiarySafeSave?.refreshLogs(context.date);
      if (state === 'login') return;
      const log = await findPreviousLog(previous, context.role);
      if (!elements.logEditorModal?.classList.contains('is-open')) return;
      if (JSON.stringify(readContext()) !== JSON.stringify(context)) {
        showToast('날짜·근무·보직이 변경되어 가져오기를 취소했습니다.');
        return;
      }

      const where = `${shiftName(previous)} ${context.role}`;
      const offline = state === 'failed' && OFFLINE;
      if (!log) {
        notify(`${where} 업무일지가 아직 없습니다.`, offline || '앞 근무자가 저장한 뒤 다시 눌러 주세요.');
        return;
      }

      const unfinished = isDraft(log) && '앞 근무 일지가 아직 임시저장 상태라 더 바뀔 수 있습니다.';
      const lines = previousLines(log, kind, previous, context.role);
      if (!lines.length) {
        notify(`${where} 업무일지에 ${subject} 없습니다.`, offline, unfinished);
        return;
      }

      const { entries, report } = planPrevious(appState.editorEntries, lines);
      const { added, updated, both } = report;
      if (!added && !updated && !both) {
        notify(`${where} ${topic} 이미 모두 들어 있습니다.`, offline, unfinished);
        return;
      }

      appState.editorEntries = entries;
      if (context.role === LEADER) sortImportedLogEntries();
      renderLogEntryTable();
      notify(
        added ? `${where} ${name} ${added}건을 가져왔습니다.` : `${where} ${name}에서 바뀐 내용을 가져왔습니다.`,
        updated && `앞 근무자가 고친 ${updated}건은 새 글로 바꿨습니다.`,
        both && `서로 다르게 고친 ${both}건은 둘 다 남겼습니다.`,
        offline, unfinished
      );
    } catch (error) {
      console.error(`${name} 이전일지 가져오기 실패:`, error);
      notify(`앞 근무 ${subject} 있는지 확인하지 못했습니다.`, '잠시 뒤 다시 눌러 주세요.');
    } finally {
      button.disabled = false;
      button.textContent = label;
    }
  }

  /* ───────── 파트장 취합 ───────── */

  function memberLines(log, role) {
    return getMemberLogEntriesForImport(log).map((raw, index) => {
      const entry = { ...normalizeExistingLogEntryTime(raw) };        // 휴대폰에서 쓴 글은 시간 · [TAG]가 내용 앞에 붙어 있다
      if (window.GSDiaryVBeltConfirm) entry.vBeltReplacement = window.GSDiaryVBeltConfirm.copyNormalizedAnnotation(raw, entry);
      const line = {
        ...createMemberImportedEntry(log, role, entry, index),
        source: 'member-import',
        originEntryId: text(entry.importedFromEntryId)             // 팀원도 앞 근무에서 가져온 줄이면 그 원래 줄
      };
      line.importedFromEntryId = text(line.id);
      if (text(entry.inheritedFromDate)) {
        line.inheritedFromDate = entry.inheritedFromDate;
        line.inheritedFromShift = entry.inheritedFromShift;
      }
      line.importedKey = lineKey(line);
      return line;
    });
  }

  const knownLines = role => appState.memberImportSeen?.[role] || [];

  function readMemberLogs(roles) {
    return roles.map(role => ({ role, log: findMemberLogByRole(role) })).filter(({ log }) => log)
      .map(({ role, log }) => ({ role, log, lines: memberLines(log, role), known: knownLines(role) }));
  }

  function applyMembers({ entries, seen }) {
    appState.editorEntries = entries;
    appState.memberImportSeen = { ...appState.memberImportSeen, ...seen };
    sortImportedLogEntries();
    renderLogEntryTable();
    updateMemberLogImportStatus();
  }

  const OFFLINE = '서버에 연결하지 못해 화면에 있던 일지로 확인했습니다.';

  const changesText = ({ updated, both, edited, removed }) => [
    updated && `팀원이 고친 ${updated}건을 새 글로 바꿨습니다.`,
    edited && `파트장이 고친 ${edited}건은 그대로 두었습니다.`,
    both && `서로 다르게 고친 ${both}건은 둘 다 남겼습니다.`,
    removed && `파트장이 지운 ${removed}건은 넣지 않았습니다. 보직 버튼을 누르면 다시 들어옵니다.`
  ];

  function importAllMembers(isOffline) {
    const offline = isOffline && OFFLINE;
    const logs = readMemberLogs(MEMBER_ROLES);
    if (!logs.length) {
      notify('취합할 팀원 업무일지가 아직 작성되지 않았습니다.', offline);
      return;
    }

    logs.forEach(item => { item.scope = FULL_ROLES.includes(item.role) ? item.lines : item.lines.filter(line => kindOf(line) === 'issue'); });
    const issues = logs.flatMap(item => item.scope).filter(line => kindOf(line) === 'issue');
    const kept = new Set(filterLeaderTmEntriesByRoleHierarchy(issues));
    issues.filter(line => !kept.has(line)).forEach(line => { line.isRepeated = true; });
    logs.forEach(item => { item.scope = item.scope.filter(line => !line.isRepeated); });

    /* 가져온 줄이 하나도 남아 있지 않으면 처음부터 다시 취합하는 것으로 본다. */
    const plan = planMembers(appState.editorEntries, logs, { restore: !appState.editorEntries.some(isCollected) });
    applyMembers(plan);

    const now = appState.editorEntries.filter(isCollected);
    if (!now.length) {
      notify('취합할 팀원 업무내역이 없습니다.', ...changesText(plan.report), offline);
      return;
    }
    const issueCount = now.filter(entry => kindOf(entry) === 'issue').length;
    notify(`발행 ${issueCount}건, 업무 ${now.length - issueCount}건을 취합했습니다.`, ...changesText(plan.report), offline);
  }

  /* 보직 버튼: 그 보직의 모든 줄을 가져온다. 이미 모두 있으면 뺀다. */
  async function importMember(role, isOffline) {
    const offline = isOffline && OFFLINE;
    const [item] = readMemberLogs([role]);
    if (!item) {
      notify(`${role} 업무일지가 아직 작성되지 않았습니다.`, offline);
      return;
    }
    if (!item.lines.length) {
      notify(`${role} 업무일지에 가져올 내역이 없습니다.`, offline);
      return;
    }

    const plan = planMembers(appState.editorEntries, [item], { restore: true });
    const { added, updated, both } = plan.report;
    if (added || updated || both) {
      applyMembers(plan);
      notify(added ? `${role} 업무일지 ${added}건을 가져왔습니다.` : `${role} 업무일지에서 바뀐 내용을 가져왔습니다.`, ...changesText(plan.report), offline);
      return;
    }

    const edited = plan.entries.filter(entry => isCollected(entry) && roleOf(entry) === role && isEdited(entry)).length;
    if (edited) {
      const shouldRemove = await showCompactConfirm({
        title: `${role} 내역 빼기`,
        message: `${role} 업무일지에서 가져온 내역을 모두 뺄까요?\n파트장이 고친 ${edited}건도 함께 빠집니다.`,
        confirmText: '모두 빼기', cancelText: '그대로 두기', multiline: true
      });
      if (!shouldRemove) return;
    }
    applyMembers({ entries: appState.editorEntries.filter(entry => !(isCollected(entry) && roleOf(entry) === role)), seen: { [role]: [] } });
    showToast(`${role} 업무일지 가져오기를 취소했습니다.`);
  }

  /* 보직 버튼 아래 글. kind: missing 일지 없음 · empty 내역 없음 · ready 아직 안 가져옴 · new 새 내용 있음 · done 모두 있음 */
  function memberState(role) {
    const [item] = readMemberLogs([role]);
    if (!item) return { kind: 'missing', text: '작성된 업무일지 없음' };
    const author = text(item.log.author) || role;
    if (!item.lines.length) return { kind: 'empty', text: `${author} · 등록된 내역 없음` };

    const { added, updated, both, removed } = planMembers(appState.editorEntries, [item]).report;
    if (added === item.lines.length) return { kind: 'ready', text: `${author} · 가져오기 가능 ${added}건` };
    const left = removed ? ` · 뺀 줄 ${removed}건` : '';
    if (added || updated || both) {
      const news = [added && `신규 ${added}건`, (updated || both) && `고침 ${updated + both}건`].filter(Boolean).join(' · ');
      return { kind: 'new', text: `${author} · ${news}${left}` };
    }
    return { kind: 'done', text: `${author} · 동기화 완료${left}` };
  }

  /* ───────── 교대 시각 ───────── */

  const IDLE_MS = 60000;                  // 이만큼 화면을 만지지 않았을 때만 저절로 바꾼다
  const JUST_CHANGED_MINUTES = 60;        // 교대 뒤 이 시간 안에는 앞 근무 일지를 쓰려는 것인지 묻는다
  let followedShift = null;               // 첫 화면이 '지금 근무'로 보여 주던 근무. 다른 근무로 옮겨 보고 있으면 빈 값
  let lastTouchedAt = Date.now();

  const shiftKey = ({ date, shift }) => `${date} ${shift}`;
  const shownShift = () => ({ date: formatInputDate(appState.selectedDate), shift: shiftCode(appState.selectedShift) });

  function currentShift() {
    const { date, shift } = getCurrentShiftContext();
    return { date: formatInputDate(date), shift };
  }

  function followShift() {
    if (followedShift === null) return;
    const now = currentShift(), shown = shiftKey(shownShift());
    if (shown === shiftKey(now) || shown !== followedShift) {
      followedShift = shown === shiftKey(now) ? shown : '';
      return;
    }
    const isBusy = document.querySelector('.modal-backdrop.is-open, .compact-confirm-backdrop') || !getShiftLogSessionToken();
    if (isBusy || Date.now() - lastTouchedAt < IDLE_MS) return;
    followedShift = shiftKey(now);
    void moveSelectedDateToToday();
    showToast(`교대 시각이 지나 ${shiftName(now)} 근무로 바꿨습니다.`, 3500);
  }

  function minutesSinceChange({ shift }) {
    const time = new Date();
    return (time.getHours() * 60 + time.getMinutes() - (shift === 'DS' ? 7 : 19) * 60 + 1440) % 1440;
  }

  /* 새 일지를 쓰기 직전에 부른다. 어느 근무 일지인지 분명하지 않으면 묻는다.
     반환: 고른 근무를 넣은 preset · 물을 필요가 없으면 undefined · 그만두면 null */
  async function chooseShift(preset) {
    const now = currentShift(), shown = shownShift();
    const target = { date: text(preset?.date) || shown.date, shift: shiftCode(preset?.shift) || shown.shift };
    const role = normalizeMemberLogRole(preset?.role || '');
    const isNow = shiftKey(target) === shiftKey(now);
    const isStale = !isNow && shiftKey(target) === followedShift;
    const before = getPreviousShiftContext(now.date, now.shift);
    const hasLog = context => appState.logs.some(log => shiftKey({ date: text(log?.date), shift: shiftCode(log?.shift) }) === shiftKey(context) &&
      normalizeMemberLogRole(log?.role) === role);
    const isJustChanged = isNow && role && minutesSinceChange(now) < JUST_CHANGED_MINUTES && !hasLog(before);
    if (!isStale && !isJustChanged) return undefined;

    const other = isStale ? target : before;
    const wantsNow = await showCompactConfirm({
      title: '어느 근무 업무일지를 쓸까요?',
      message: isStale
        ? `지금은 ${shiftName(now)} 근무 시간입니다.\n화면에는 아직 ${shiftName(other)} 근무가 떠 있습니다.`
        : `방금 ${shiftName(now)} 근무로 바뀌었습니다.\n${shiftName(other)} ${role} 업무일지는 아직 없습니다.`,
      confirmText: shiftName(now), cancelText: shiftName(other), dismissResult: null, multiline: true
    });
    if (wantsNow === null) return null;

    if (isStale) {
      followedShift = '';
      if (wantsNow) await moveSelectedDateToToday();
    }
    const chosen = wantsNow ? now : other;
    return { ...preset, ...chosen, team: getScheduledPart(chosen.date, chosen.shift) || preset?.team };
  }

  function startFollowing() {
    if (typeof appState === 'undefined') {                          // 화면 코드가 아직 안 온 경우
      window.setTimeout(startFollowing, 500);
      return;
    }
    followedShift = shiftKey(shownShift());
    window.setInterval(followShift, 20000);
  }

  ['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach(name => {
    window.addEventListener(name, () => { lastTouchedAt = Date.now(); }, { passive: true, capture: true });
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) followShift(); });
  document.addEventListener('DOMContentLoaded', startFollowing);

  window.GSDiaryHandover = {
    importPrevious, importAllMembers, importMember, memberState, marksToSave, restoreMarks, chooseShift,
    core: { lineText, lineKey, planPrevious, planMembers, previousLines, memberLines }
  };
})();
