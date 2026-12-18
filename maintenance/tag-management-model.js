/* TAG_MANAGEMENT_V1: 계획정비대비 > Yellow Tag 관리 · Red Tag 관리 — 계산·변환 모음(화면과 테스트가 같이 씀)
   엑셀 '[2026 계획정비] Red, Yellow Tag 추적 관리 List' 시트(BO1·BO2·TO × RED·YELLOW)와 같은 칸:
   발행번호 · TAG NO. · 기기명 및 조작내용 · 사유 · 발행(일자·상태·조작자·책임자·확인 O) · 회수(일자·상태·조작자·서명·확인 O) · 비고
   - 날짜는 'YYYY-MM-DD'로 저장하고 엑셀처럼 'YY.MM.DD'로 보여 준다.
   - 회수 확인(O)이 있으면 '회수 완료'(엑셀에서 회색 줄), 내용이 있고 회수 확인이 없으면 '미회수'. */
(function (root) {
  'use strict';

  const COLORS = Object.freeze(['yellow', 'red']);
  const COLOR_LABELS = Object.freeze({ yellow: 'Yellow Tag', red: 'Red Tag' });
  const POSITIONS = Object.freeze([
    Object.freeze({ key: 'bo1', label: 'BO1' }),
    Object.freeze({ key: 'bo2', label: 'BO2' }),
    Object.freeze({ key: 'to', label: 'TO' })
  ]);
  const TEXT_LIMITS = Object.freeze({
    no: 20, tagNo: 80, equipment: 500, reason: 300,
    issueState: 40, issueOperator: 40, issueSupervisor: 40,
    returnState: 40, returnOperator: 40, returnSigner: 40, note: 500
  });
  const DATE_FIELDS = Object.freeze(['issueDate', 'returnDate']);
  const CHECK_FIELDS = Object.freeze(['issueCheck', 'returnCheck']);
  // 표·엑셀 칸 순서(B ~ P)
  const FIELDS = Object.freeze(['no', 'tagNo', 'equipment', 'reason',
    'issueDate', 'issueState', 'issueOperator', 'issueSupervisor', 'issueCheck',
    'returnDate', 'returnState', 'returnOperator', 'returnSigner', 'returnCheck', 'note']);
  const MAX_ROWS = 1000;

  const text = value => (value === null || value === undefined) ? '' : String(value);
  const clean = (value, max) => text(value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/\s*[\r\n]+\s*/g, ' ').trim().slice(0, max);
  const pad = n => String(n).padStart(2, '0');
  const isDate = value => Object.prototype.toString.call(value) === '[object Date]';

  function isoFrom(year, month, day) {
    if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
    if (year < 2000 || year > 2099 || month < 1 || month > 12 || day < 1) return null;
    const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
    if (day > last) return null;
    return `${year}-${pad(month)}-${pad(day)}`;
  }

  function kstToday(now = new Date()) {
    const kst = new Date(now.getTime() + 9 * 3600 * 1000);
    return `${kst.getUTCFullYear()}-${pad(kst.getUTCMonth() + 1)}-${pad(kst.getUTCDate())}`;
  }

  /* 날짜 읽기: '26.04.10' · '2026.04.10' · '26.05.15.' · '26.4.11' · '26.05..10' · '2026-04-10' · '261217' · '20261217'
     · '12.17'(올해) · '1217'(올해) · Date · 엑셀 일련번호 → 'YYYY-MM-DD'. 빈칸은 '', 못 읽으면 null. */
  function parseDate(value, today = kstToday()) {
    if (value === null || value === undefined) return '';
    if (isDate(value)) {
      return Number.isNaN(value.getTime()) ? null : isoFrom(value.getUTCFullYear(), value.getUTCMonth() + 1, value.getUTCDate());
    }
    if (typeof value === 'number') {
      if (Number.isInteger(value) && value > 20000 && value < 80000) {
        const date = new Date(Date.UTC(1899, 11, 30) + value * 86400000);
        return isoFrom(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
      }
      value = String(value);
    }
    const raw = text(value).trim();
    if (!raw) return '';
    const thisYear = Number(String(today).slice(0, 4));
    const year2 = y => (y < 100 ? 2000 + y : y);
    if (/^\d+$/.test(raw)) {
      if (raw.length === 8) return isoFrom(Number(raw.slice(0, 4)), Number(raw.slice(4, 6)), Number(raw.slice(6, 8)));
      if (raw.length === 6) return isoFrom(2000 + Number(raw.slice(0, 2)), Number(raw.slice(2, 4)), Number(raw.slice(4, 6)));
      if (raw.length === 4) return isoFrom(thisYear, Number(raw.slice(0, 2)), Number(raw.slice(2, 4)));
      return null;
    }
    if (/[^\d.\-/\s년월일]/.test(raw)) return null;
    const parts = raw.split(/[^\d]+/).filter(Boolean).map(Number);
    if (parts.length === 3) return isoFrom(year2(parts[0]), parts[1], parts[2]);
    if (parts.length === 2) return isoFrom(thisYear, parts[0], parts[1]);
    return null;
  }

  function formatDate(iso) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text(iso));
    return match ? `${match[1].slice(2)}.${match[2]}.${match[3]}` : text(iso);
  }

  function isCheckMark(value) {
    if (value === true) return true;
    return /^(o|ㅇ|○|◯|v|✓|✔|y|yes)$/i.test(text(value).trim());
  }

  function createId() {
    const bytes = new Uint8Array(9);
    if (root.crypto && typeof root.crypto.getRandomValues === 'function') root.crypto.getRandomValues(bytes);
    else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    return 't' + Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  }
  const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value);

  function emptyRow(patch = {}) {
    const row = { id: createId() };
    for (const field of FIELDS) row[field] = CHECK_FIELDS.includes(field) ? false : '';
    return Object.assign(row, patch);
  }

  /* 저장할 수 있는 모양으로 다듬기(서버와 같은 규칙). 날짜가 'YYYY-MM-DD'가 아니면 빈칸. */
  function normalizeRow(source) {
    const input = source && typeof source === 'object' ? source : {};
    const row = { id: validId(input.id) ? input.id : createId() };
    for (const field of FIELDS) {
      if (CHECK_FIELDS.includes(field)) row[field] = input[field] === true;
      else if (DATE_FIELDS.includes(field)) row[field] = /^\d{4}-\d{2}-\d{2}$/.test(text(input[field])) && parseDate(input[field]) === input[field] ? input[field] : '';
      else row[field] = clean(input[field], TEXT_LIMITS[field]);
    }
    return row;
  }

  function normalizeRows(rows) {
    const seen = new Set();
    return (Array.isArray(rows) ? rows : []).slice(0, MAX_ROWS).map(normalizeRow).map(row => {
      if (seen.has(row.id)) row.id = createId();
      seen.add(row.id);
      return row;
    });
  }

  // 발행번호만 있는 줄(엑셀에 미리 번호만 매겨 둔 빈 줄)이나 확인 O만 있는 줄은 내용 없음으로 본다.
  function rowHasContent(row) {
    if (!row) return false;
    return FIELDS.some(field => field !== 'no' && !CHECK_FIELDS.includes(field) && text(row[field]).trim() !== '');
  }

  function rowStatus(row) {
    if (row && row.returnCheck === true) return 'done';
    return rowHasContent(row) ? 'open' : 'blank';
  }

  function counts(rows) {
    const result = { total: 0, open: 0, done: 0 };
    for (const row of Array.isArray(rows) ? rows : []) {
      const status = rowStatus(row);
      if (status === 'blank') continue;
      result.total += 1;
      result[status] += 1;
    }
    return result;
  }

  const SEARCH_FIELDS = ['no', 'tagNo', 'equipment', 'reason', 'issueState', 'issueOperator', 'issueSupervisor', 'returnState', 'returnOperator', 'returnSigner', 'note'];
  function matches(row, query) {
    const words = text(query).toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return true;
    const haystack = SEARCH_FIELDS.map(field => text(row[field])).concat(DATE_FIELDS.map(field => formatDate(row[field]))).join(' ').toLowerCase();
    return words.every(word => haystack.includes(word));
  }

  function nextNo(rows) {
    let max = 0;
    for (const row of Array.isArray(rows) ? rows : []) {
      const value = Number(text(row.no).trim());
      if (Number.isFinite(value) && value > max) max = Math.floor(value);
    }
    return String(max + 1);
  }

  // 회수할 때의 상태: 발행 때와 반대(Open ↔ Close, Local ↔ Remote). 모르면 빈칸.
  function oppositeState(state) {
    const value = text(state).trim().toLowerCase();
    if (!value) return '';
    if (value === 'local') return 'Remote';
    if (value === 'remote') return 'Local';
    if (value.includes('open')) return 'Close';
    if (value.includes('close')) return 'Open';
    return '';
  }

  /* [회수] 한 번에: 빈 칸만 채운다(회수일자 오늘, 상태 반대, 조작자 나) + 회수 확인 O. */
  function returnPatch(row, { today = kstToday(), name = '' } = {}) {
    const patch = { returnCheck: true };
    if (!text(row.returnDate).trim()) patch.returnDate = today;
    if (!text(row.returnState).trim()) {
      const state = oppositeState(row.issueState);
      if (state) patch.returnState = state;
    }
    if (!text(row.returnOperator).trim() && text(name).trim()) patch.returnOperator = clean(name, TEXT_LIMITS.returnOperator);
    return patch;
  }

  const same = (a, b) => JSON.stringify(a === undefined ? null : a) === JSON.stringify(b === undefined ? null : b);
  const byId = rows => new Map((Array.isArray(rows) ? rows : []).map(row => [row.id, row]));

  /* 같은 목록을 두 사람이 고쳤을 때 합치기(불러온 때 base, 내 것 mine, 서버 최신 theirs).
     칸 단위: 나만 고친 칸은 내 값, 남만 고친 칸은 남의 값, 둘 다 다르게 고친 칸은 내 값 + conflicts에 남김.
     지운 줄: 상대가 그 줄을 안 고쳤으면 지우고, 고쳤으면 남긴다. 순서는 내 순서 + 상대가 새로 넣은 줄은 뒤에. */
  function merge3(base, mine, theirs) {
    const B = byId(base), Mi = byId(mine), T = byId(theirs);
    const rows = [], conflicts = [];
    const take = row => rows.push(normalizeRow(row));
    for (const row of Array.isArray(mine) ? mine : []) {
      const b = B.get(row.id), t = T.get(row.id);
      if (!b) { take(row); continue; } // 내가 새로 넣은 줄
      if (!t) { // 상대가 지운 줄
        if (!same(row, b)) { take(row); conflicts.push({ id: row.id, no: row.no, field: '*deleted-by-other' }); }
        continue;
      }
      const merged = { id: row.id };
      for (const field of FIELDS) {
        const mineValue = row[field], baseValue = b[field], theirValue = t[field];
        if (same(mineValue, baseValue)) merged[field] = theirValue;
        else if (same(theirValue, baseValue) || same(mineValue, theirValue)) merged[field] = mineValue;
        else { merged[field] = mineValue; conflicts.push({ id: row.id, no: row.no, field }); }
      }
      take(merged);
    }
    for (const row of Array.isArray(theirs) ? theirs : []) {
      if (Mi.has(row.id)) continue;
      const b = B.get(row.id);
      if (!b) { take(row); continue; } // 상대가 새로 넣은 줄
      if (!same(row, b)) { take(row); conflicts.push({ id: row.id, no: row.no, field: '*deleted-by-me' }); } // 내가 지웠는데 상대가 고침 → 남김
    }
    return { rows, conflicts };
  }

  /* 엑셀 시트 이름 → 근무 자리·색: 'BO1 (RED)' · 'BO2 (YELLOW)' · 'TO (RED)' … */
  function sheetKey(name) {
    const match = /\b(BO\s*1|BO\s*2|TO)\b[\s\S]*?\b(RED|YELLOW)\b/i.exec(text(name));
    if (!match) return null;
    const position = match[1].replace(/\s+/g, '').toLowerCase();
    return { position, color: match[2].toLowerCase() };
  }
  const sheetName = (position, color) => `${(POSITIONS.find(item => item.key === position) || { label: position }).label} (${text(color).toUpperCase()})`;

  function cellText(value) {
    if (value === null || value === undefined) return '';
    if (isDate(value)) return parseDate(value) || '';
    if (typeof value === 'object') {
      if (Array.isArray(value.richText)) return value.richText.map(part => text(part.text)).join('');
      if ('result' in value) return cellText(value.result);
      if ('text' in value) return text(value.text);
      return '';
    }
    if (typeof value === 'number') return Number.isInteger(value) ? String(value) : String(Math.round(value * 1e6) / 1e6);
    return text(value);
  }
  const headerKey = value => cellText(value).replace(/\s+/g, '').toLowerCase();

  /* 엑셀 시트 한 장(행 배열, 칸은 A부터) → 줄 목록. 머리줄('발행번호'·'기기명')을 찾아 칸 위치를 정한다.
     번호만 있는 빈 줄은 건너뛴다. 날짜를 못 읽으면 비고 끝에 원문을 남긴다. */
  function parseMatrix(matrix, today = kstToday()) {
    const rowsIn = Array.isArray(matrix) ? matrix : [];
    let header = -1;
    for (let r = 0; r < Math.min(rowsIn.length, 40); r++) {
      const keys = (rowsIn[r] || []).map(headerKey);
      if (keys.includes('발행번호') && keys.some(key => key.includes('기기명'))) { header = r; break; }
    }
    if (header < 0) return { error: '머리줄(발행번호 · 기기명 및 조작내용)을 찾지 못했습니다.', rows: [] };
    let year = null;
    for (let r = 0; r < header; r++) {
      for (const cell of rowsIn[r] || []) {
        const match = /(20\d{2})\s*년/.exec(cellText(cell));
        if (match) { year = Number(match[1]); break; }
      }
      if (year) break;
    }
    const keys = (rowsIn[header] || []).map(headerKey);
    const find = (test, from = 0, to = keys.length) => { for (let c = from; c < to; c++) if (test(keys[c])) return c; return -1; };
    const col = {};
    col.no = find(key => key === '발행번호');
    col.tagNo = find(key => key === 'tagno.' || key === 'tagno');
    col.equipment = find(key => key.includes('기기명'));
    col.reason = find(key => key === '사유');
    col.issueDate = find(key => key === '발행일자');
    col.returnDate = find(key => key === '회수일자');
    if (col.equipment < 0 || col.issueDate < 0 || col.returnDate < 0) return { error: '칸 이름(기기명 · 발행일자 · 회수일자)을 찾지 못했습니다.', rows: [] };
    col.issueState = find(key => key === '상태', col.issueDate, col.returnDate);
    col.issueOperator = find(key => key === '조작자', col.issueDate, col.returnDate);
    col.issueSupervisor = find(key => key === '책임자', col.issueDate, col.returnDate);
    col.issueCheck = col.issueSupervisor >= 0 ? col.issueSupervisor + 1 : col.returnDate - 1;
    col.returnState = find(key => key === '상태', col.returnDate);
    col.returnOperator = find(key => key === '조작자', col.returnDate);
    col.returnSigner = find(key => key === '서명', col.returnDate);
    col.returnCheck = col.returnSigner >= 0 ? col.returnSigner + 1 : -1;
    col.note = find(key => key === '비고');
    if (col.note < 0 && col.returnCheck >= 0) col.note = col.returnCheck + 1;
    const rows = [];
    let skipped = 0;
    for (let r = header + 1; r < rowsIn.length; r++) {
      const cells = rowsIn[r] || [];
      const get = field => (col[field] >= 0 ? cells[col[field]] : null);
      const row = emptyRow();
      const extras = [];
      for (const field of FIELDS) {
        const value = get(field);
        if (CHECK_FIELDS.includes(field)) row[field] = isCheckMark(cellText(value));
        else if (DATE_FIELDS.includes(field)) {
          const iso = parseDate(isDate(value) ? value : cellText(value), today);
          if (iso === null) extras.push(`${field === 'issueDate' ? '발행일자' : '회수일자'} ${cellText(value).trim()}`);
          row[field] = iso || '';
        } else row[field] = clean(cellText(value), TEXT_LIMITS[field]);
      }
      if (extras.length) row.note = clean([row.note, `(${extras.join(', ')})`].filter(Boolean).join(' '), TEXT_LIMITS.note);
      if (!rowHasContent(row)) { if (row.no) skipped += 1; continue; }
      rows.push(row);
      if (rows.length >= MAX_ROWS) break;
    }
    return { year, rows, skipped };
  }

  /* 엑셀로 내보낼 한 줄(B ~ P). 발행번호가 숫자면 숫자로. */
  function exportCells(row) {
    const no = text(row.no).trim();
    return [/^\d+$/.test(no) ? Number(no) : no, row.tagNo, row.equipment, row.reason,
      formatDate(row.issueDate), row.issueState, row.issueOperator, row.issueSupervisor, row.issueCheck ? 'O' : '',
      formatDate(row.returnDate), row.returnState, row.returnOperator, row.returnSigner, row.returnCheck ? 'O' : '', row.note]
      .map(value => (value === undefined || value === null ? '' : value));
  }

  root.GSTagModel = Object.freeze({
    COLORS, COLOR_LABELS, POSITIONS, FIELDS, TEXT_LIMITS, DATE_FIELDS, CHECK_FIELDS, MAX_ROWS,
    kstToday, parseDate, formatDate, isCheckMark, createId, emptyRow, normalizeRow, normalizeRows,
    rowHasContent, rowStatus, counts, matches, nextNo, oppositeState, returnPatch, merge3,
    sheetKey, sheetName, cellText, parseMatrix, exportCells
  });
})(typeof globalThis === 'object' ? globalThis : this);
