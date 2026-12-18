/* TAG_MANAGEMENT_V1: 계획정비대비 > Yellow Tag 관리 · Red Tag 관리 화면
   - 주소: /maintenance/tag-management?type=yellow|red[&sheet=bo1|bo2|to][&year=2026]
   - 엑셀과 같은 칸. 근무 자리(BO1 · BO2 · TO) 탭마다 따로 저장(version). 같은 목록을 남이 먼저 저장했으면 칸 단위로 합쳐 다시 저장.
   - PC: 칸에 바로 입력(Enter 아래 칸, Shift+Enter 위 칸, 엑셀에서 여러 칸 붙여넣기), [회수] 한 번에, Ctrl+S 저장.
   - 휴대폰: 카드로 보기만.
   - 엑셀 업로드: 원래 파일(BO1 · BO2 · TO × RED · YELLOW 시트)을 그대로 읽어 그 연도 목록을 바꿔 저장(덮어쓴 내용은 서버 이력에 남음).
   - 엑셀 다운로드: 이 연도 6개 시트를 원래 엑셀 모양으로. */
(function () {
  'use strict';
  const M = window.GSTagModel;
  const G = window.GSManagement;
  if (!M || !G) return;

  const API = '/api/tag-management';
  const EXCELJS_URL = 'https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js';
  const phone = window.matchMedia('(max-width: 768px)');
  const params = new URLSearchParams(window.location.search);
  const POSITION_KEYS = M.POSITIONS.map(item => item.key);

  // 표 칸(엑셀 B ~ P와 같은 순서)
  const COLUMNS = [
    { field: 'no', label: '발행번호', width: 60, kind: 'text', cls: 'tgm-no' },
    { field: 'tagNo', label: 'TAG NO.', width: 110, kind: 'text' },
    { field: 'equipment', label: '기기명 및 조작내용', width: 0, kind: 'text', cls: 'tgm-equipment is-left' },
    { field: 'reason', label: '사유', width: 150, kind: 'text', cls: 'is-left' },
    { field: 'issueDate', label: '발행일자', width: 80, kind: 'date', group: 'issue', cls: 'is-group-start' },
    { field: 'issueState', label: '상태', width: 72, kind: 'state', group: 'issue' },
    { field: 'issueOperator', label: '조작자', width: 66, kind: 'text', group: 'issue' },
    { field: 'issueSupervisor', label: '책임자', width: 66, kind: 'text', group: 'issue' },
    { field: 'issueCheck', label: '확인', width: 40, kind: 'check', group: 'issue' },
    { field: 'returnDate', label: '회수일자', width: 80, kind: 'date', group: 'return', cls: 'is-group-start' },
    { field: 'returnState', label: '상태', width: 72, kind: 'state', group: 'return' },
    { field: 'returnOperator', label: '조작자', width: 66, kind: 'text', group: 'return' },
    { field: 'returnSigner', label: '서명', width: 66, kind: 'text', group: 'return' },
    { field: 'returnCheck', label: '확인', width: 40, kind: 'check', group: 'return', cls: 'is-group-end' },
    { field: 'note', label: '비고', width: 150, kind: 'text', cls: 'is-left' }
  ];
  const FIELD_ORDER = COLUMNS.map(col => col.field);
  const LABELS = Object.fromEntries(COLUMNS.map(col => [col.field, (col.group === 'issue' ? '발행 ' : col.group === 'return' ? '회수 ' : '') + col.label]));

  const kstYear = () => Number(M.kstToday().slice(0, 4));
  const state = {
    color: params.get('type') === 'red' ? 'red' : 'yellow',
    year: /^20\d{2}$/.test(params.get('year') || '') ? Number(params.get('year')) : null,
    sheet: POSITION_KEYS.includes(params.get('sheet')) ? params.get('sheet') : 'bo1',
    filter: 'all',
    query: '',
    canWrite: false,
    loading: false,
    loaded: false,
    years: [],
    docs: {},
    invalid: new Map() // `${position}|${rowId}|${field}` → 날짜 칸에 친 글자(못 읽음)
  };

  const $ = id => document.getElementById(id);
  const el = {
    root: $('tagManagementRoot'), title: $('tgmTitle'), subtitle: $('tgmSubtitle'), warning: $('tgmAuthWarning'),
    upload: $('tgmUploadButton'), download: $('tgmDownloadButton'), save: $('tgmSaveButton'), reload: $('tgmReloadButton'), add: $('tgmAddButton'),
    year: $('tgmYearSelect'), search: $('tgmSearch'), sheetTabs: $('tgmSheetTabs'), dot: $('tgmStatusDot'), context: $('tgmContext'),
    status: $('tgmStatusText'), modifier: $('tgmModifier'), filters: $('tgmFilters'), tableWrap: $('tgmTableWrap'), table: $('tgmTable'),
    head: $('tgmHead'), body: $('tgmBody'), cards: $('tgmCards'), empty: $('tgmEmpty'), file: $('tgmFileInput')
  };
  const esc = value => G.escapeHtml(value === undefined || value === null ? '' : String(value));
  const toast = (message, type = 'info') => G.showToast(message, type);
  const clone = value => JSON.parse(JSON.stringify(value));
  const editable = () => state.canWrite && !phone.matches && !state.loading;
  const labelOf = key => (M.POSITIONS.find(item => item.key === key) || { label: key }).label;
  const activeDoc = () => state.docs[state.sheet];
  const invalidKey = (position, rowId, field) => `${position}|${rowId}|${field}`;
  const isDirty = () => POSITION_KEYS.some(key => state.docs[key]?.dirty) || state.invalid.size > 0;

  function emptyDoc() {
    return { version: 0, rows: [], base: [], updatedAt: '', updatedByName: '', dirty: false };
  }
  function docFromItem(item) {
    const rows = M.normalizeRows(item?.rows);
    return { version: Number(item?.version || 0), rows, base: clone(rows), updatedAt: item?.updatedAt || '', updatedByName: item?.updatedByName || '', dirty: false };
  }

  function syncUrl() {
    const url = new URL(window.location.href);
    url.searchParams.set('type', state.color);
    url.searchParams.set('sheet', state.sheet);
    if (state.year) url.searchParams.set('year', String(state.year));
    window.history.replaceState(window.history.state, '', url.pathname + url.search);
  }

  function formatTime(iso) {
    const time = Date.parse(iso || '');
    if (!Number.isFinite(time)) return '';
    return new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(time));
  }

  /* ---------- 불러오기 ---------- */
  async function fetchColor(color, year) {
    const url = new URL(API, window.location.origin);
    url.searchParams.set('color', color);
    if (year) url.searchParams.set('year', String(year));
    const response = await fetch(url, { method: 'GET', headers: G.getAuthHeaders(), cache: 'no-store' });
    const data = await G.parseJsonResponse(response);
    if (!response.ok || !data.ok) {
      const error = new Error(data.message || 'Tag 목록을 불러오지 못했습니다.');
      error.status = response.status;
      throw error;
    }
    return data;
  }

  async function load() {
    setLoading(true, '불러오는 중');
    try {
      const data = await fetchColor(state.color, state.year);
      state.year = Number(data.year);
      state.years = Array.isArray(data.years) ? data.years.map(Number) : [];
      state.canWrite = data.permissions?.canWrite === true;
      state.docs = Object.fromEntries(POSITION_KEYS.map(key => [key, docFromItem(data.items?.[key])]));
      state.invalid.clear();
      state.loaded = true;
      el.warning.hidden = true;
      syncUrl();
    } catch (error) {
      state.loaded = false;
      state.canWrite = false;
      state.docs = Object.fromEntries(POSITION_KEYS.map(key => [key, emptyDoc()]));
      el.warning.hidden = false;
      el.warning.textContent = error.status === 401
        ? '로그인이 필요합니다. 업무일지에서 로그인한 뒤 이 화면을 열어 주세요.'
        : (error.message || 'Tag 목록을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.');
    } finally {
      setLoading(false);
      render();
    }
  }

  /* ---------- 화면 그리기 ---------- */
  function setLoading(loading, message = '') {
    state.loading = loading;
    if (loading && message) el.status.textContent = message;
    el.tableWrap.inert = loading;
    syncButtons();
  }

  function syncButtons() {
    const can = editable() && state.loaded;
    el.save.disabled = !can || !isDirty();
    el.add.disabled = !can;
    el.upload.disabled = !can;
    el.download.disabled = !state.loaded || state.loading;
    el.reload.disabled = state.loading;
    el.year.disabled = state.loading;
  }

  function visibleRows() {
    const doc = activeDoc();
    if (!doc) return [];
    return doc.rows.filter(row => {
      const status = M.rowStatus(row);
      if (state.filter === 'open' && status !== 'open') return false;
      if (state.filter === 'done' && status !== 'done') return false;
      return M.matches(row, state.query);
    });
  }

  function renderChrome() {
    const label = M.COLOR_LABELS[state.color];
    el.root.dataset.tgmColor = state.color;
    document.title = `${label} 관리 - GS Shift Log`;
    el.title.textContent = `${label} 관리`;
    el.subtitle.textContent = `${state.year ? state.year + '년 ' : ''}계획정비 · Tag 추적 관리`;
    for (const button of el.root.querySelectorAll('[data-tgm-color]')) {
      if (button === el.root) continue;
      const active = button.dataset.tgmColor === state.color;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-selected', String(active));
    }
    const years = new Set([...state.years, kstYear(), kstYear() + 1]);
    if (state.year) years.add(state.year);
    const sorted = [...years].filter(Number.isInteger).sort((a, b) => a - b);
    el.year.innerHTML = sorted.map(year => `<option value="${year}"${year === state.year ? ' selected' : ''}>${year}</option>`).join('');
    el.sheetTabs.innerHTML = M.POSITIONS.map(({ key, label: name }) => {
      const doc = state.docs[key] || emptyDoc();
      const open = M.counts(doc.rows).open;
      const active = key === state.sheet;
      return `<button type="button" class="tgm-sheet-tab${active ? ' is-active' : ''}" role="tab" aria-selected="${active}" data-tgm-sheet="${key}"
        title="${esc(name)} · 미회수 ${open}건">${esc(name)}<span class="tgm-tab-count${open ? '' : ' is-zero'}">미회수 ${open}</span>${doc.dirty ? '<span class="tgm-tab-dirty" aria-label="저장 안 됨"></span>' : ''}</button>`;
    }).join('');
  }

  function renderMeta() {
    const doc = activeDoc() || emptyDoc();
    const count = M.counts(doc.rows);
    el.context.textContent = `${state.year || ''}년 · ${M.COLOR_LABELS[state.color]} · ${labelOf(state.sheet)}`;
    const dirty = doc.dirty || [...state.invalid.keys()].some(key => key.startsWith(state.sheet + '|'));
    el.dot.classList.toggle('is-dirty', dirty);
    el.dot.classList.toggle('is-saved', !dirty && doc.version > 0);
    if (!state.loading) {
      el.status.textContent = !state.loaded ? '불러오지 못함' : dirty ? '저장 안 됨' : doc.version > 0 ? `저장됨 · v${doc.version}` : '아직 저장한 내용 없음';
    }
    el.modifier.textContent = doc.updatedByName ? `최종 수정 ${doc.updatedByName} · ${formatTime(doc.updatedAt)}` : '';
    const numbers = { all: count.total, open: count.open, done: count.done };
    for (const button of el.filters.querySelectorAll('[data-tgm-filter]')) {
      button.setAttribute('aria-pressed', String(button.dataset.tgmFilter === state.filter));
      button.querySelector('b').textContent = String(numbers[button.dataset.tgmFilter]);
    }
    syncButtons();
  }

  function headHtml() {
    const top = [];
    for (let index = 0; index < COLUMNS.length; index++) {
      const col = COLUMNS[index];
      if (!col.group) top.push(`<th rowspan="2" class="${col.cls?.includes('is-group') ? col.cls : ''}">${esc(col.label)}</th>`);
      else if (index === 0 || COLUMNS[index - 1].group !== col.group) {
        const span = COLUMNS.filter(item => item.group === col.group).length;
        top.push(`<th colspan="${span}" class="tgm-group is-group-start${col.group === 'return' ? ' is-group-end' : ''}">${col.group === 'issue' ? '발행' : '회수'}</th>`);
      }
    }
    top.push('<th rowspan="2" aria-label="줄 도구"></th>');
    const second = COLUMNS.filter(col => col.group).map(col => `<th class="${col.cls || ''}">${esc(col.label)}</th>`).join('');
    return `<tr>${top.join('')}</tr><tr>${second}</tr>`;
  }

  function colgroupHtml() {
    return COLUMNS.map(col => (col.width ? `<col style="width:${col.width}px">` : '<col>')).join('') + '<col style="width:92px">';
  }

  function cellHtml(row, col, canEdit) {
    const cls = col.cls ? ` class="${col.cls}"` : '';
    const label = `${row.no ? row.no + '번 ' : ''}${LABELS[col.field]}`;
    if (col.kind === 'check') {
      return `<td${cls}><button type="button" class="tgm-check" data-tgm-field="${col.field}" aria-pressed="${row[col.field] === true}"
        aria-label="${esc(label)}" title="${esc(LABELS[col.field])} (누르면 O 표시)"${canEdit ? '' : ' disabled'}>O</button></td>`;
    }
    const raw = state.invalid.get(invalidKey(state.sheet, row.id, col.field));
    const value = col.kind === 'date' ? (raw !== undefined ? raw : M.formatDate(row[col.field])) : row[col.field];
    const attrs = [
      `data-tgm-field="${col.field}"`, `value="${esc(value)}"`, `aria-label="${esc(label)}"`, 'autocomplete="off"', 'spellcheck="false"',
      col.kind === 'date' ? 'placeholder="YY.MM.DD" inputmode="numeric" maxlength="12"' : `maxlength="${M.TEXT_LIMITS[col.field]}"`,
      col.kind === 'state' ? 'list="tgmStateOptions"' : '',
      raw !== undefined ? 'aria-invalid="true" title="날짜를 읽지 못했습니다 (예: 26.12.18)"' : (String(value).length > 8 ? `title="${esc(value)}"` : ''),
      canEdit ? '' : 'readonly'
    ].filter(Boolean).join(' ');
    return `<td${cls}><input ${attrs}></td>`;
  }

  function actionsHtml(row, canEdit) {
    if (!canEdit) return '';
    const status = M.rowStatus(row);
    return `${status === 'open' ? `<button type="button" class="tgm-return" data-tgm-action="return" title="회수일자 오늘 · 상태 반대 · 조작자 나 · 확인 O (빈 칸만 채움)">회수</button>` : ''}<button type="button" class="tgm-delete" data-tgm-action="delete" aria-label="${esc(row.no || '')} 줄 지우기" title="이 줄 지우기">×</button>`;
  }

  function rowHtml(row, canEdit) {
    return `<tr data-tgm-row="${esc(row.id)}" class="is-${M.rowStatus(row)}">${COLUMNS.map(col => cellHtml(row, col, canEdit)).join('')}<td class="tgm-act">${actionsHtml(row, canEdit)}</td></tr>`;
  }

  function line(label, value) {
    return value ? `<div class="tgm-card-line"><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>` : '';
  }
  function cardHtml(row) {
    const status = M.rowStatus(row);
    const issue = [M.formatDate(row.issueDate), row.issueState, [row.issueOperator, row.issueSupervisor].filter(Boolean).join(' / ')].filter(Boolean).join(' · ');
    const back = [M.formatDate(row.returnDate), row.returnState, [row.returnOperator, row.returnSigner].filter(Boolean).join(' / ')].filter(Boolean).join(' · ');
    return `<article class="tgm-card is-${status}">
      <header>${row.no ? `<span class="tgm-card-no">${esc(row.no)}</span>` : ''}<strong>${esc(row.equipment || row.tagNo || '(기기명 없음)')}</strong>
        <span class="tgm-chip is-${status === 'done' ? 'done' : 'open'}">${status === 'done' ? '회수 완료' : '미회수'}</span></header>
      <dl>${line('TAG NO.', row.tagNo)}${line('사유', row.reason)}
        <div class="tgm-card-line"><dt>발행</dt><dd>${esc(issue || '—')}${row.issueCheck ? ' ✓' : ''}</dd></div>
        <div class="tgm-card-line"><dt>회수</dt><dd>${back ? esc(back) + (row.returnCheck ? ' ✓' : '') : '<span class="tgm-muted">—</span>'}</dd></div>
        ${line('비고', row.note)}</dl>
    </article>`;
  }

  function renderBody() {
    const rows = visibleRows();
    const doc = activeDoc();
    const total = doc ? doc.rows.length : 0;
    el.empty.hidden = rows.length > 0 || !state.loaded;
    if (!rows.length) {
      el.empty.textContent = total === 0
        ? (editable() ? '아직 Tag가 없습니다. [+ Tag 추가]로 넣거나 [엑셀 업로드]로 엑셀 파일을 불러오세요.' : '아직 Tag가 없습니다.')
        : '조건에 맞는 Tag가 없습니다.';
    }
    if (phone.matches) {
      el.body.innerHTML = '';
      el.cards.innerHTML = rows.map(cardHtml).join('');
      return;
    }
    el.cards.innerHTML = '';
    const canEdit = editable();
    let colgroup = el.table.querySelector('colgroup');
    if (!colgroup) {
      colgroup = document.createElement('colgroup');
      el.table.prepend(colgroup);
    }
    colgroup.innerHTML = colgroupHtml();
    el.head.innerHTML = headHtml();
    el.body.innerHTML = rows.map(row => rowHtml(row, canEdit)).join('');
  }

  function render() {
    renderChrome();
    renderMeta();
    renderBody();
  }

  function rowElement(rowId) {
    return [...el.body.querySelectorAll('tr[data-tgm-row]')].find(tr => tr.dataset.tgmRow === rowId) || null;
  }
  function findRow(rowId) {
    return activeDoc()?.rows.find(row => row.id === rowId) || null;
  }

  // 줄 하나만 다시 그리기(입력 중인 칸 초점은 다른 줄이라 그대로)
  function refreshRow(row, focusField = null) {
    const tr = rowElement(row.id);
    if (!tr) return;
    const template = document.createElement('tbody');
    template.innerHTML = rowHtml(row, editable());
    const next = template.firstElementChild;
    tr.replaceWith(next);
    if (focusField) {
      const control = next.querySelector(`[data-tgm-field="${focusField}"]`);
      control?.focus();
      if (control?.tagName === 'INPUT') control.setSelectionRange(control.value.length, control.value.length);
    }
  }

  function markDirty(position = state.sheet) {
    const doc = state.docs[position];
    if (doc) doc.dirty = true;
    renderChrome();
    renderMeta();
  }

  /* ---------- 칸 입력 ---------- */
  function setField(row, field, value, position = state.sheet) {
    const key = invalidKey(position, row.id, field);
    if (M.CHECK_FIELDS.includes(field)) {
      row[field] = typeof value === 'boolean' ? value : M.isCheckMark(value);
      return;
    }
    if (M.DATE_FIELDS.includes(field)) {
      const iso = M.parseDate(String(value ?? ''));
      if (iso === null) state.invalid.set(key, String(value));
      else {
        state.invalid.delete(key);
        row[field] = iso;
      }
      return;
    }
    row[field] = String(value ?? '').replace(/[\r\n]+/g, ' ').slice(0, M.TEXT_LIMITS[field]);
  }

  // 줄 상태(빈 줄 · 미회수 · 회수 완료)만 맞춘다: 줄 class와 끝 칸 버튼. 입력 칸은 다시 그리지 않는다(한글 입력이 끊기지 않게).
  function syncRowState(row) {
    const tr = rowElement(row.id);
    if (!tr) return;
    const status = `is-${M.rowStatus(row)}`;
    if (tr.className === status) return;
    tr.className = status;
    const act = tr.querySelector('td.tgm-act');
    if (act) act.innerHTML = actionsHtml(row, editable());
  }

  function handleInput(event) {
    const input = event.target.closest('input[data-tgm-field]');
    if (!input || !editable()) return;
    const row = findRow(input.closest('tr')?.dataset.tgmRow);
    if (!row) return;
    const field = input.dataset.tgmField;
    if (M.DATE_FIELDS.includes(field)) { // 날짜는 칸을 벗어날 때(또는 저장 직전에) 읽는다
      markDirty();
      return;
    }
    setField(row, field, input.value);
    markDirty();
    syncRowState(row);
  }

  function handleChange(event) {
    const input = event.target.closest('input[data-tgm-field]');
    if (!input || !editable()) return;
    const row = findRow(input.closest('tr')?.dataset.tgmRow);
    const field = input.dataset.tgmField;
    if (!row || !M.DATE_FIELDS.includes(field)) return;
    setField(row, field, input.value);
    const key = invalidKey(state.sheet, row.id, field);
    if (state.invalid.has(key)) {
      input.setAttribute('aria-invalid', 'true');
      input.title = '날짜를 읽지 못했습니다 (예: 26.12.18)';
    } else {
      input.removeAttribute('aria-invalid');
      input.removeAttribute('title');
      input.value = M.formatDate(row[field]);
    }
    markDirty();
    syncRowState(row);
  }

  function handleClick(event) {
    const target = event.target.closest('button');
    if (!target || !editable()) return;
    const tr = target.closest('tr[data-tgm-row]');
    const row = findRow(tr?.dataset.tgmRow);
    if (!row) return;
    if (target.classList.contains('tgm-check')) {
      const field = target.dataset.tgmField;
      setField(row, field, !(row[field] === true));
      markDirty();
      refreshRow(row);
      rowElement(row.id)?.querySelector(`.tgm-check[data-tgm-field="${field}"]`)?.focus();
      return;
    }
    if (target.dataset.tgmAction === 'return') {
      Object.assign(row, M.returnPatch(row, { today: M.kstToday(), name: G.getUserName() }));
      for (const field of M.DATE_FIELDS) state.invalid.delete(invalidKey(state.sheet, row.id, field));
      markDirty();
      if (state.filter === 'open') renderBody();
      else refreshRow(row);
      toast(`${row.no ? row.no + '번 ' : ''}회수로 표시했습니다. 저장해야 반영됩니다.`, 'success');
      return;
    }
    if (target.dataset.tgmAction === 'delete') {
      const name = [row.no ? row.no + '번' : '', row.equipment].filter(Boolean).join(' ') || '이 줄';
      if (M.rowHasContent(row) && !window.confirm(`${name}을(를) 목록에서 지울까요? (저장해야 반영됩니다)`)) return;
      const doc = activeDoc();
      doc.rows = doc.rows.filter(item => item.id !== row.id);
      for (const field of M.DATE_FIELDS) state.invalid.delete(invalidKey(state.sheet, row.id, field));
      markDirty();
      renderBody();
    }
  }

  // Enter = 아래 칸, Shift+Enter = 위 칸(같은 칸 이름). 한글 입력 중에는 건드리지 않는다.
  function handleKeydown(event) {
    if (event.key !== 'Enter' || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    const control = event.target.closest('[data-tgm-field]');
    const tr = control?.closest('tr[data-tgm-row]');
    if (!control || !tr) return;
    if (control.classList.contains('tgm-check')) return; // 확인 칸은 Enter = 누르기
    event.preventDefault();
    if (control.tagName === 'INPUT' && M.DATE_FIELDS.includes(control.dataset.tgmField)) control.dispatchEvent(new Event('change', { bubbles: true }));
    const next = event.shiftKey ? tr.previousElementSibling : tr.nextElementSibling;
    const target = next?.querySelector(`[data-tgm-field="${control.dataset.tgmField}"]`);
    if (target) {
      target.focus();
      if (target.select) target.select();
    }
  }

  // 엑셀에서 여러 칸을 복사해 붙여넣기: 지금 칸부터 오른쪽·아래로(보이는 줄 순서), 모자라면 줄을 더한다.
  function handlePaste(event) {
    const input = event.target.closest('input[data-tgm-field]');
    if (!input || !editable()) return;
    const textData = event.clipboardData?.getData('text/plain') || '';
    const trimmed = textData.replace(/\r/g, '').replace(/\n+$/, '');
    if (!/[\t\n]/.test(trimmed)) return;
    event.preventDefault();
    const grid = trimmed.split('\n').map(lineText => lineText.split('\t'));
    const doc = activeDoc();
    const visible = visibleRows();
    const startRow = visible.findIndex(row => row.id === input.closest('tr').dataset.tgmRow);
    const startField = FIELD_ORDER.indexOf(input.dataset.tgmField);
    if (startRow < 0 || startField < 0) return;
    grid.forEach((cells, i) => {
      let row = visible[startRow + i];
      if (!row) {
        row = M.emptyRow();
        doc.rows.push(row);
      }
      cells.forEach((value, j) => {
        const field = FIELD_ORDER[startField + j];
        if (field) setField(row, field, value.trim());
      });
    });
    markDirty();
    renderBody();
    toast(`${grid.length}줄 × ${Math.max(...grid.map(cells => cells.length))}칸을 붙여넣었습니다.`, 'success');
  }

  function addRow() {
    if (!editable()) return;
    const doc = activeDoc();
    const row = M.emptyRow({
      no: M.nextNo(doc.rows),
      issueDate: M.kstToday(),
      issueState: state.color === 'red' ? 'Open' : '',
      issueOperator: String(G.getUserName() || '').slice(0, M.TEXT_LIMITS.issueOperator)
    });
    doc.rows.push(row);
    state.filter = 'all';
    state.query = '';
    el.search.value = '';
    markDirty();
    renderBody();
    const tr = rowElement(row.id);
    tr?.scrollIntoView({ block: 'center' });
    tr?.querySelector('[data-tgm-field="equipment"]')?.focus();
  }

  /* ---------- 저장(목록마다, 겹치면 칸 단위로 합쳐 다시) ---------- */
  async function putList(body) {
    const response = await fetch(API, {
      method: 'PUT',
      headers: G.getAuthHeaders({ 'Content-Type': 'application/json; charset=utf-8' }),
      body: JSON.stringify(body),
      cache: 'no-store'
    });
    const data = await G.parseJsonResponse(response);
    return { response, data };
  }

  async function saveDoc(position) {
    const doc = state.docs[position];
    let rows = doc.rows.map(M.normalizeRow).filter(M.rowHasContent);
    for (let attempt = 0; attempt < 3; attempt++) {
      const { response, data } = await putList({ year: state.year, color: state.color, position, version: doc.version, rows });
      if (response.ok && data.ok) {
        const saved = docFromItem(data.item);
        state.docs[position] = saved;
        return;
      }
      if (response.status === 409 && data.code === 'VERSION_CONFLICT' && data.item) {
        const theirs = M.normalizeRows(data.item.rows);
        const merged = M.merge3(doc.base, rows, theirs);
        rows = merged.rows;
        doc.rows = clone(rows);
        doc.base = clone(theirs);
        doc.version = Number(data.item.version || 0);
        if (merged.conflicts.length) {
          const numbers = [...new Set(merged.conflicts.map(item => item.no).filter(Boolean))].slice(0, 6);
          toast(`${labelOf(position)}: ${data.item.updatedByName || '다른 분'}님도 같은 칸을 고쳐서 내 값으로 저장합니다${numbers.length ? ` (${numbers.join(', ')}번)` : ''}.`, 'info');
        }
        continue;
      }
      throw new Error(`${labelOf(position)}: ${data.message || '저장하지 못했습니다.'}`);
    }
    throw new Error(`${labelOf(position)}: 다른 저장과 계속 겹칩니다. 다시 불러온 뒤 저장해 주세요.`);
  }

  async function save() {
    if (!editable() || !state.loaded) return;
    const active = document.activeElement;
    if (active?.matches?.('input[data-tgm-field]') && M.DATE_FIELDS.includes(active.dataset.tgmField)) {
      active.dispatchEvent(new Event('change', { bubbles: true }));
    }
    if (state.invalid.size) {
      const [key] = state.invalid.keys();
      const [position, rowId, field] = key.split('|');
      if (position !== state.sheet) {
        state.sheet = position;
        render();
      }
      rowElement(rowId)?.querySelector(`[data-tgm-field="${field}"]`)?.focus();
      toast('날짜를 읽지 못한 칸(빨간 칸)이 있습니다. 26.12.18처럼 고친 뒤 저장해 주세요.', 'error');
      return;
    }
    const dirty = POSITION_KEYS.filter(key => state.docs[key]?.dirty);
    if (!dirty.length) return;
    setLoading(true, '저장 중');
    try {
      for (const position of dirty) await saveDoc(position);
      toast(dirty.length > 1 ? `${dirty.map(labelOf).join(' · ')} 목록을 저장했습니다.` : `${labelOf(dirty[0])} 목록을 저장했습니다.`, 'success');
    } catch (error) {
      toast(error.message || '저장하지 못했습니다.', 'error');
    } finally {
      setLoading(false);
      render();
    }
  }

  /* ---------- 엑셀 ---------- */
  let excelJsPromise = null;
  function loadExcelJs() {
    if (window.ExcelJS) return Promise.resolve(window.ExcelJS);
    if (!excelJsPromise) {
      excelJsPromise = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = EXCELJS_URL;
        script.async = true;
        script.onload = () => (window.ExcelJS ? resolve(window.ExcelJS) : reject(new Error('엑셀 도구를 불러오지 못했습니다.')));
        script.onerror = () => {
          excelJsPromise = null;
          reject(new Error('엑셀 도구를 불러오지 못했습니다. 인터넷 연결을 확인해 주세요.'));
        };
        document.head.append(script);
      });
    }
    return excelJsPromise;
  }

  function sheetMatrix(worksheet) {
    const rows = [];
    const last = Math.min(worksheet.rowCount || 0, 5000);
    for (let r = 1; r <= last; r++) {
      const row = worksheet.getRow(r);
      const cells = [];
      for (let c = 1; c <= 20; c++) cells.push(row.getCell(c).value);
      rows.push(cells);
    }
    return rows;
  }

  async function importExcel(file) {
    if (!file || !editable()) return;
    if (isDirty() && !window.confirm('저장하지 않은 내용이 있습니다. 엑셀을 불러오면 그 내용은 사라집니다. 계속할까요?')) return;
    setLoading(true, '엑셀 읽는 중');
    let found = [];
    try {
      const ExcelJS = await loadExcelJs();
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(await file.arrayBuffer());
      const seen = new Set();
      workbook.eachSheet(worksheet => {
        const key = M.sheetKey(worksheet.name);
        if (!key || seen.has(`${key.color}|${key.position}`)) return;
        const parsed = M.parseMatrix(sheetMatrix(worksheet));
        if (parsed.error) return;
        seen.add(`${key.color}|${key.position}`);
        found.push({ ...key, name: worksheet.name, year: parsed.year, rows: parsed.rows });
      });
    } catch (error) {
      setLoading(false);
      toast(error.message || '엑셀 파일을 읽지 못했습니다.', 'error');
      return;
    }
    setLoading(false);
    if (!found.length) {
      toast("'BO1 (RED)' · 'TO (YELLOW)' 같은 이름의 시트를 찾지 못했습니다.", 'error');
      return;
    }
    const year = found.find(item => item.year)?.year || state.year;
    const summary = M.COLORS.slice().reverse().map(color => {
      const parts = found.filter(item => item.color === color).map(item => `${labelOf(item.position)} ${item.rows.length}건(미회수 ${M.counts(item.rows).open})`);
      return parts.length ? `${color.toUpperCase()}: ${parts.join(' · ')}` : '';
    }).filter(Boolean).join('\n');
    if (!window.confirm(`${year}년 Tag 목록을 엑셀 내용으로 바꿉니다.\n\n${summary}\n\n서버에 있는 ${year}년 같은 시트 목록은 덮어씁니다(덮어쓴 내용은 서버 이력에 남습니다). 계속할까요?`)) return;
    setLoading(true, '엑셀 내용 저장 중');
    try {
      for (const color of M.COLORS) {
        const sheets = found.filter(item => item.color === color);
        if (!sheets.length) continue;
        const current = await fetchColor(color, year);
        for (const sheet of sheets) {
          const { response, data } = await putList({ year, color, position: sheet.position, version: Number(current.items?.[sheet.position]?.version || 0), rows: sheet.rows });
          if (!response.ok || !data.ok) throw new Error(`${sheet.name}: ${data.message || '저장하지 못했습니다.'}`);
        }
      }
      toast(`엑셀 ${found.length}개 시트를 ${year}년 목록으로 저장했습니다.`, 'success');
    } catch (error) {
      toast(error.message || '엑셀 내용을 저장하지 못했습니다.', 'error');
    } finally {
      setLoading(false);
      state.year = year;
      await load();
    }
  }

  const WIDTHS = { A: 3.1, B: 11, C: 16, D: 49, E: 30.6, F: 13.1, G: 10, H: 10, I: 10, J: 5.6, K: 13.1, L: 10, M: 10, N: 10, O: 5.6, P: 16.6 };
  const HEADERS = ['발행번호', 'TAG NO.', '기기명 및 조작내용', '사유', '발행일자', '상태', '조작자', '책임자', '', '회수일자', '상태', '조작자', '서명', '', ''];
  const LETTERS = 'BCDEFGHIJKLMNOP'.split('');

  function addSheet(workbook, position, color, rows) {
    const tint = color === 'red' ? 'FFFBE2D5' : 'FFFFF2CC';
    const worksheet = workbook.addWorksheet(M.sheetName(position, color), {
      properties: { tabColor: { argb: color === 'red' ? 'FFFF0000' : 'FFFFC000' } },
      views: [{ showGridLines: false }]
    });
    worksheet.columns = Object.entries(WIDTHS).map(([key, width]) => ({ key, width }));
    const last = color === 'yellow' ? 'P' : 'O';
    const thin = { style: 'thin', color: { argb: 'FF7F7F7F' } };
    const medium = { style: 'medium', color: { argb: 'FF000000' } };
    worksheet.mergeCells(`B1:${last}3`);
    const title = worksheet.getCell('B1');
    title.value = `↓↓ ${state.year}년 계획정비 ↓↓`;
    title.font = { name: 'Arial', size: 48, bold: true };
    title.alignment = { horizontal: 'center', vertical: 'middle' };
    title.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: tint } };
    title.border = { top: medium, left: medium, bottom: medium, right: medium };
    for (const r of [1, 2, 3, 4]) worksheet.getRow(r).height = 30;
    HEADERS.forEach((label, index) => {
      const letter = LETTERS[index];
      if (letter === 'P' && color !== 'yellow') return;
      const cell = worksheet.getCell(`${letter}4`);
      cell.value = label || null;
      cell.font = { name: 'Arial', size: 11 };
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: tint } };
      cell.border = { top: thin, left: thin, bottom: medium, right: thin };
    });
    const content = rows.filter(M.rowHasContent);
    content.forEach((row, index) => {
      const r = 5 + index;
      const values = M.exportCells(row);
      worksheet.getRow(r).height = 30;
      values.forEach((value, column) => {
        const letter = LETTERS[column];
        if (letter === 'P' && color !== 'yellow' && !value) return;
        const cell = worksheet.getCell(`${letter}${r}`);
        cell.value = value === '' ? null : value;
        cell.font = { name: 'Arial', size: 11, bold: letter === 'J' || letter === 'O' };
        cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: letter === 'D' || letter === 'E' || letter === 'P' };
        cell.border = { top: thin, left: letter === 'B' || letter === 'F' || letter === 'K' ? medium : thin, bottom: thin, right: thin };
      });
    });
    if (content.length) {
      worksheet.addConditionalFormatting({
        ref: `B5:${last}${4 + content.length}`,
        rules: [{ type: 'expression', priority: 1, formulae: ['$O5="O"'], style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: 'FFBFBFBF' } } } }]
      });
    }
  }

  async function exportExcel() {
    if (!state.loaded) return;
    if (isDirty() && !window.confirm('저장하지 않은 내용은 엑셀에 들어가지 않습니다. 그대로 내려받을까요? (먼저 저장하려면 [취소])')) return;
    setLoading(true, '엑셀 만드는 중');
    try {
      const ExcelJS = await loadExcelJs();
      const lists = {};
      for (const color of M.COLORS) lists[color] = (await fetchColor(color, state.year)).items || {};
      const workbook = new ExcelJS.Workbook();
      workbook.creator = 'GS Shift Log';
      workbook.created = new Date();
      for (const { key } of M.POSITIONS) {
        for (const color of ['red', 'yellow']) addSheet(workbook, key, color, M.normalizeRows(lists[color][key]?.rows));
      }
      const buffer = await workbook.xlsx.writeBuffer();
      const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${state.year} 계획정비 Red Yellow Tag 추적 관리 List.xlsx`;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch (error) {
      toast(error.message || '엑셀을 만들지 못했습니다.', 'error');
    } finally {
      setLoading(false);
      renderMeta();
    }
  }

  /* ---------- 연결 ---------- */
  function confirmLeave() {
    return !isDirty() || window.confirm('저장하지 않은 내용이 있습니다. 버리고 이동할까요?');
  }

  function bindEvents() {
    el.body.addEventListener('input', handleInput);
    el.body.addEventListener('change', handleChange);
    el.body.addEventListener('click', handleClick);
    el.body.addEventListener('keydown', handleKeydown);
    el.body.addEventListener('paste', handlePaste);
    el.save.addEventListener('click', save);
    el.add.addEventListener('click', addRow);
    el.reload.addEventListener('click', () => { if (confirmLeave()) void load(); });
    el.upload.addEventListener('click', () => { el.file.value = ''; el.file.click(); });
    el.file.addEventListener('change', () => { const [file] = el.file.files || []; if (file) void importExcel(file); });
    el.download.addEventListener('click', () => void exportExcel());
    el.year.addEventListener('change', () => {
      const year = Number(el.year.value);
      if (year === state.year) return;
      if (!confirmLeave()) { el.year.value = String(state.year); return; }
      state.year = year;
      void load();
    });
    el.root.querySelector('.tgm-color-tabs').addEventListener('click', event => {
      const button = event.target.closest('[data-tgm-color]');
      if (!button || button.dataset.tgmColor === state.color || !confirmLeave()) return;
      state.color = button.dataset.tgmColor;
      state.filter = 'all';
      void load();
    });
    el.sheetTabs.addEventListener('click', event => {
      const button = event.target.closest('[data-tgm-sheet]');
      if (!button || button.dataset.tgmSheet === state.sheet) return;
      state.sheet = button.dataset.tgmSheet;
      syncUrl();
      render();
    });
    el.filters.addEventListener('click', event => {
      const button = event.target.closest('[data-tgm-filter]');
      if (!button) return;
      state.filter = button.dataset.tgmFilter;
      renderMeta();
      renderBody();
    });
    let searchTimer = 0;
    el.search.addEventListener('input', () => {
      window.clearTimeout(searchTimer);
      searchTimer = window.setTimeout(() => { state.query = el.search.value; renderBody(); }, 150);
    });
    document.addEventListener('keydown', event => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && (event.code === 'KeyS' || event.key === 's' || event.key === 'S')) {
        event.preventDefault();
        void save();
      }
    });
    window.addEventListener('beforeunload', event => {
      if (!isDirty()) return;
      event.preventDefault();
      event.returnValue = '';
    });
    phone.addEventListener?.('change', () => render());
  }

  bindEvents();
  render();
  void load();
  window.GSTagManagement = Object.freeze({ state, render, save, load }); // 확인용
})();
