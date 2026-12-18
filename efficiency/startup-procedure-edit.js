/* PROCEDURE_EDIT_V1: 효율팀 > 기동/정지 > 절차서 — 내용 수정 · 수정 이력 · 바뀐 부분 비교 · 되돌리기 (2026-12-18)
   - 서버 /api/startup-procedures: 탭(cold · hot · shutdown · upset)마다 버전. 저장할 때마다 새 버전(내용 전체 · 누가 · 언제 · 수정 사유 · 바뀐 단계).
     버전 0 = 원본 데이터 파일(엑셀 · 번역). 되돌리기도 새 버전으로 저장되어 이력에 남는다.
   - 로그인 직원 누구나 PC에서 수정, 저장하면 바로 모두에게 반영(12-18 사용자 결정). 휴대폰은 보기만(저장본 내용은 휴대폰에도 보임).
   - [✎ 수정] → 표에서 바로 고치기: 글자 칸을 눌러 고치고, 단계·항목·줄은 작은 버튼으로 추가·삭제·위아래 이동.
     아래 막대 [↶ 되돌리기][↷ 다시 하기](Ctrl+Z · Ctrl+Y — 글 칸 안에서는 브라우저의 글자 되돌리기) [취소] [저장…](Ctrl+S)
     저장 창: 바뀐 부분(지운 글자 빨강 취소선 · 새 글자 초록) 확인 + 수정 사유(필수).
   - [수정 이력] → 버전 목록(새것부터 원본 v0까지). 고르면 그 버전에서 바뀐 부분 / 그 버전 이후 지금까지 바뀐 부분, [이 버전으로 되돌리기].
   - 동시 수정: 화면이 보고 있던 버전이 최신이 아니면 서버가 거절(409) → 먼저 저장한 사람·버전을 알려 준다(덮어쓰지 않음).
   - 보기 화면(startup-procedure.js)과는 host(그리기 도구·내용 저장소)로만 연결한다. 이 파일이 없어도 보기 화면은 그대로 동작. */
(function (root) {
  'use strict';
  const document = root.document;
  if (!document) return;
  const API = '/api/startup-procedures';
  const PROC_KEYS = ['cold', 'hot', 'shutdown'];
  const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
  const integerIn = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
  const clone = value => JSON.parse(JSON.stringify(value));
  const plainEscape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* ---------------- 내용 정리: 서버(functions/api/startup-procedures.js normalizeContent)와 같은 규칙 ----------------
     같아야 '바뀐 곳' 계산과 서버 저장 결과가 어긋나지 않는다(테스트로 확인).
     다른 점 하나: 이름 없는 단계·제목 없는 항목도 여기서는 남긴다(저장 전 확인 validate()가 알려 줌, 서버는 거절). */
  const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
  function line(value, max) {
    if (typeof value !== 'string') return null;
    const text = value.replace(CONTROL, '').replace(/\r\n?|\n/g, ' ').trim();
    return text.length > max ? null : text;
  }
  function lines(value, max) {
    if (typeof value !== 'string') return null;
    const text = value.replace(/\r\n?/g, '\n').replace(CONTROL, '').split('\n').map(part => part.replace(/\s+$/, '')).join('\n').replace(/^\n+|\n+$/g, '').trim();
    return text.length > max ? null : text;
  }
  function textList(value, { max = 1000, count = 60, multi = false, optional = true } = {}) {
    if (value === undefined && optional) return [];
    if (!Array.isArray(value) || value.length > count) return null;
    const out = [];
    for (const item of value) {
      const text = multi ? lines(item, max) : line(item, max);
      if (text === null) return null;
      if (text) out.push(text);
    }
    return out;
  }
  const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(value);
  function normalizeTable(block) {
    if (Object.keys(block).some(key => !['k', 'cap', 'head', 'rows'].includes(key))) return null;
    const cap = block.cap === undefined ? '' : line(block.cap, 200);
    if (cap === null || !Array.isArray(block.head) || block.head.length < 1 || block.head.length > 4) return null;
    const head = [];
    for (const row of block.head) {
      if (!Array.isArray(row) || row.length < 1 || row.length > 20) return null;
      const cells = [];
      for (const cell of row) {
        if (!Array.isArray(cell) || cell.length !== 3) return null;
        const text = line(cell[0], 200);
        if (text === null || !integerIn(cell[1], 1, 20) || !integerIn(cell[2], 1, 4)) return null;
        cells.push([text, cell[1], cell[2]]);
      }
      head.push(cells);
    }
    if (!Array.isArray(block.rows) || block.rows.length > 60) return null;
    const rows = [];
    for (const row of block.rows) {
      if (!Array.isArray(row) || row.length < 1 || row.length > 20) return null;
      const cells = row.map(cell => line(cell, 300));
      if (cells.some(cell => cell === null)) return null;
      rows.push(cells);
    }
    return { k: 'table', ...(cap ? { cap } : {}), head, rows };
  }
  function normalizeBlock(block) {
    if (!isObject(block)) return null;
    if (block.k === 'table') return normalizeTable(block);
    if (!['item', 'note'].includes(block.k) || Object.keys(block).some(key => !['k', 't', 's'].includes(key))) return null;
    const t = lines(block.t, 3000);
    const s = textList(block.s, { max: 1000, count: 40, multi: true });
    if (t === null || s === null) return null;
    if (!t && !s.length) return undefined;
    return { k: block.k, t, ...(s.length ? { s } : {}) };
  }
  function normalizeStep(step) {
    if (!isObject(step) || Object.keys(step).some(key => !['id', 'min', 'no', 'name', 'sub', 'data', 'blocks', 'pre'].includes(key))) return null;
    if (!validId(step.id)) return null;
    const min = step.min === null || step.min === undefined ? null : step.min;
    if (min !== null && !integerIn(min, -100000, 100000)) return null;
    const no = step.no === undefined ? '' : line(step.no, 12);
    const name = line(step.name, 300);
    const sub = textList(step.sub, { max: 300, count: 40 });
    if (no === null || name === null || sub === null) return null;
    const data = [];
    if (step.data !== undefined) {
      if (!Array.isArray(step.data) || step.data.length > 80) return null;
      for (const row of step.data) {
        if (!Array.isArray(row) || row.length < 1 || row.length > 2) return null;
        const cells = row.map(cell => line(cell, 300));
        if (cells.some(cell => cell === null)) return null;
        if (cells.every(cell => !cell)) continue;
        data.push(cells);
      }
    }
    if (!Array.isArray(step.blocks) || step.blocks.length > 100) return null;
    const blocks = [];
    for (const raw of step.blocks) {
      const block = normalizeBlock(raw);
      if (block === null) return null;
      if (block) blocks.push(block);
    }
    if (step.pre !== undefined && step.pre !== true) return null;
    return {
      id: step.id, min: step.pre ? null : min, no, name,
      ...(sub.length ? { sub } : {}), ...(data.length ? { data } : {}), blocks,
      ...(step.pre ? { pre: true } : {})
    };
  }
  function normalizeProcedureContent(content) {
    if (!isObject(content) || Object.keys(content).some(key => !['note', 'steps'].includes(key))) return null;
    const note = textList(content.note, { max: 500, count: 10 });
    if (note === null || !Array.isArray(content.steps) || content.steps.length < 1 || content.steps.length > 200) return null;
    const ids = new Set();
    const steps = [];
    for (const raw of content.steps) {
      const step = normalizeStep(raw);
      if (!step || ids.has(step.id)) return null;
      ids.add(step.id);
      steps.push(step);
    }
    return { note, steps };
  }
  function normalizeUpsetBlock(block) {
    if (!isObject(block)) return null;
    const keys = Object.keys(block);
    if (block.k === 'p') {
      if (keys.some(key => !['k', 't'].includes(key))) return null;
      const t = lines(block.t, 3000);
      return t === null ? null : t ? { k: 'p', t } : undefined;
    }
    if (block.k === 'h') {
      if (keys.some(key => !['k', 't', 'en'].includes(key))) return null;
      const t = line(block.t, 200), en = block.en === undefined ? '' : line(block.en, 200);
      return t === null || en === null ? null : t ? { k: 'h', t, ...(en ? { en } : {}) } : undefined;
    }
    if (block.k === 'ul') {
      if (keys.some(key => !['k', 'items'].includes(key))) return null;
      const items = textList(block.items, { max: 2000, count: 60, multi: true, optional: false });
      return items === null ? null : items.length ? { k: 'ul', items } : undefined;
    }
    if (block.k === 'lists') {
      if (keys.some(key => !['k', 'lists'].includes(key)) || !Array.isArray(block.lists) || block.lists.length > 6) return null;
      const out = [];
      for (const list of block.lists) {
        if (!isObject(list) || Object.keys(list).some(key => !['head', 'items'].includes(key))) return null;
        const head = line(list.head, 200), items = textList(list.items, { max: 1000, count: 60, multi: true, optional: false });
        if (head === null || items === null) return null;
        if (head || items.length) out.push({ head, items });
      }
      return out.length ? { k: 'lists', lists: out } : undefined;
    }
    return null;
  }
  function normalizeSection(section) {
    if (!isObject(section) || Object.keys(section).some(key => !['id', 'no', 'title', 'en', 'group', 'body', 'symptoms', 'actions'].includes(key))) return null;
    if (!validId(section.id)) return null;
    const no = section.no === undefined ? '' : line(section.no, 20);
    const title = line(section.title, 300);
    const en = section.en === undefined ? '' : line(section.en, 300);
    if (no === null || title === null || en === null) return null;
    if (section.group !== undefined && section.group !== true) return null;
    const body = [];
    if (section.body !== undefined) {
      if (!Array.isArray(section.body) || section.body.length > 60) return null;
      for (const raw of section.body) {
        const block = normalizeUpsetBlock(raw);
        if (block === null) return null;
        if (block) body.push(block);
      }
    }
    let symptoms = null;
    if (section.symptoms !== undefined) {
      if (!isObject(section.symptoms) || Object.keys(section.symptoms).some(key => !['head', 'items'].includes(key))) return null;
      const head = section.symptoms.head === undefined ? '' : line(section.symptoms.head, 300);
      const items = textList(section.symptoms.items, { max: 2000, count: 60, multi: true });
      if (head === null || items === null) return null;
      symptoms = { head, items };
    }
    let actions = null;
    if (section.actions !== undefined) {
      actions = textList(section.actions, { max: 2000, count: 60, multi: true, optional: false });
      if (actions === null) return null;
    }
    return {
      id: section.id, no, title, ...(en ? { en } : {}), ...(section.group ? { group: true } : {}),
      ...(body.length ? { body } : {}),
      ...(symptoms || actions ? { symptoms: symptoms || { head: '', items: [] }, actions: actions || [] } : {})
    };
  }
  function normalizeUpsetContent(content) {
    if (!isObject(content) || Object.keys(content).some(key => !['notes', 'sections'].includes(key))) return null;
    const notes = textList(content.notes, { max: 1000, count: 30 });
    if (notes === null || !Array.isArray(content.sections) || content.sections.length < 1 || content.sections.length > 100) return null;
    const ids = new Set();
    const sections = [];
    for (const raw of content.sections) {
      const section = normalizeSection(raw);
      if (!section || ids.has(section.id)) return null;
      ids.add(section.id);
      sections.push(section);
    }
    return { notes, sections };
  }
  const normalizeDoc = (key, content) => PROC_KEYS.includes(key) ? normalizeProcedureContent(content) : normalizeUpsetContent(content);

  /* 원본(버전 0) = 데이터 파일 내용에 단계 id를 붙인 것(cold-0, cold-1 …, upset-0 …). id로 버전 사이 같은 단계를 찾는다. */
  function originalContent(key, original) {
    if (key === 'upset') return normalizeUpsetContent({ notes: [...(original.notes || [])], sections: original.sections.map((section, index) => ({ id: `upset-${index}`, ...section })) });
    return normalizeProcedureContent({ note: [...(original.note || [])], steps: original.steps.map((step, index) => ({ id: `${key}-${index}`, ...step })) });
  }
  /* 저장 전 확인: 이름 없는 단계 · 제목 없는 항목 → [{ path, message }] */
  function validate(key, content) {
    const problems = [];
    if (key === 'upset') {
      content.sections.forEach((section, index) => {
        if (!String(section.title || '').trim() && !String(section.no || '').trim()) problems.push({ path: `sections/${index}/title`, message: `${index + 1}번째 항목에 제목이 없습니다.` });
      });
    } else {
      content.steps.forEach((step, index) => {
        if (!String(step.name || '').trim() && !String(step.no || '').trim()) problems.push({ path: `steps/${index}/name`, message: `${index + 1}번째 단계에 이름이 없습니다.` });
      });
    }
    return problems;
  }

  /* ---------------- 바뀐 부분 비교(가장 긴 공통 부분 LCS) ----------------
     단계(id)끼리 짝지어 추가 · 삭제 · 순서 바뀜 · 수정을 찾고, 수정된 단계는 줄 단위로, 고친 줄은 낱말 단위로 비교한다. */
  function lcsOps(a, b, same) {
    const n = a.length, m = b.length;
    let start = 0;
    while (start < n && start < m && same(a[start], b[start])) start += 1;
    let endA = n, endB = m;
    while (endA > start && endB > start && same(a[endA - 1], b[endB - 1])) { endA -= 1; endB -= 1; }
    const ops = [];
    for (let i = 0; i < start; i += 1) ops.push({ op: 'eq', a: i, b: i });
    const rowsA = endA - start, rowsB = endB - start;
    if (rowsA * rowsB > 400000) { // 너무 길면 통째로 바뀐 것으로
      for (let i = start; i < endA; i += 1) ops.push({ op: 'del', a: i });
      for (let j = start; j < endB; j += 1) ops.push({ op: 'ins', b: j });
    } else if (rowsA || rowsB) {
      const width = rowsB + 1;
      const table = new Uint32Array((rowsA + 1) * width);
      for (let i = rowsA - 1; i >= 0; i -= 1) {
        for (let j = rowsB - 1; j >= 0; j -= 1) {
          table[i * width + j] = same(a[start + i], b[start + j]) ? table[(i + 1) * width + j + 1] + 1 : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
        }
      }
      let i = 0, j = 0;
      while (i < rowsA && j < rowsB) {
        if (same(a[start + i], b[start + j])) { ops.push({ op: 'eq', a: start + i, b: start + j }); i += 1; j += 1; }
        else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) { ops.push({ op: 'del', a: start + i }); i += 1; }
        else { ops.push({ op: 'ins', b: start + j }); j += 1; }
      }
      for (; i < rowsA; i += 1) ops.push({ op: 'del', a: start + i });
      for (; j < rowsB; j += 1) ops.push({ op: 'ins', b: start + j });
    }
    for (let k = 0; k < n - endA; k += 1) ops.push({ op: 'eq', a: endA + k, b: endB + k });
    return ops;
  }
  const TOKEN = /\d+(?:[.,:]\d+)*|[A-Za-z]+|[가-힣]+|\s+|[^\s]/g;
  /* 한 줄 안에서 바뀐 낱말: 지운 것 <del>, 새것 <ins> */
  function textDiffHtml(before, after, escape = plainEscape) {
    const a = String(before ?? '').match(TOKEN) || [], b = String(after ?? '').match(TOKEN) || [];
    let html = '', dels = '', inss = '';
    const flush = () => { if (dels) html += `<del>${escape(dels)}</del>`; if (inss) html += `<ins>${escape(inss)}</ins>`; dels = ''; inss = ''; };
    for (const op of lcsOps(a, b, (x, y) => x === y)) {
      if (op.op === 'eq') { flush(); html += escape(a[op.a]); }
      else if (op.op === 'del') dels += a[op.a];
      else inss += b[op.b];
    }
    flush();
    return html;
  }
  /* 비교용 줄(이름표 + 글): 엑셀 절차 단계 */
  function stepLines(step) {
    const out = [{ label: '시간', text: step.pre ? '시작 전' : `${step.min ?? ''}분` }, { label: '절차', text: `${step.no ? `${step.no}. ` : ''}${step.name}` }];
    (step.sub || []).forEach(text => out.push({ label: '절차 아래', text }));
    (step.data || []).forEach(row => out.push({ label: '운전 데이터', text: row.length < 2 ? row[0] : `${row[0]} : ${row[1]}` }));
    (step.blocks || []).forEach(block => {
      if (block.k === 'table') {
        if (block.cap) out.push({ label: '표 제목', text: block.cap });
        block.rows.forEach(row => out.push({ label: '표', text: row.join(' | ') }));
        return;
      }
      out.push({ label: block.k === 'note' ? '※ 주의' : '점검·조작', text: block.t });
      (block.s || []).forEach(text => out.push({ label: '└ 아래 줄', text }));
    });
    return out;
  }
  /* 비교용 줄: 비정상 운전 항목 */
  function sectionLines(section) {
    const out = [{ label: '구분', text: `${section.no || ''} ${section.title || ''}`.trim() }];
    if (section.en) out.push({ label: '영문', text: section.en });
    (section.body || []).forEach(block => {
      if (block.k === 'p') out.push({ label: '본문', text: block.t });
      else if (block.k === 'h') out.push({ label: '소제목', text: block.en ? `${block.t} (${block.en})` : block.t });
      else if (block.k === 'ul') block.items.forEach(text => out.push({ label: '· 목록', text }));
      else if (block.k === 'lists') block.lists.forEach(list => { out.push({ label: '상자', text: list.head }); list.items.forEach(text => out.push({ label: '· 상자 목록', text })); });
    });
    if (section.symptoms) {
      if (section.symptoms.head) out.push({ label: '증상 안내', text: section.symptoms.head });
      section.symptoms.items.forEach(text => out.push({ label: '증상', text }));
      (section.actions || []).forEach(text => out.push({ label: '조치', text }));
    }
    return out;
  }
  function itemName(key, item) {
    if (key === 'upset') return `${item.no || ''} ${item.title || ''}`.trim() || '(제목 없음)';
    const time = item.pre ? '시작 전 · ' : Number.isInteger(item.min) ? `${item.min}분 · ` : '';
    return `${time}${item.no ? `${item.no}. ` : ''}${item.name || '(이름 없음)'}`;
  }
  /* 줄 비교: 지운 줄 · 새 줄 · 고친 줄(같은 이름표끼리 짝 → 낱말 비교) */
  function lineDiff(before, after) {
    const key = item => `${item.label}\u0000${item.text}`;
    const out = [];
    let dels = [], inss = [];
    const flush = () => {
      const used = new Set();
      dels.forEach(del => {
        const index = inss.findIndex((ins, i) => !used.has(i) && ins.label === del.label);
        if (index >= 0) { used.add(index); out.push({ op: 'mod', label: del.label, before: del.text, after: inss[index].text }); }
        else out.push({ op: 'del', label: del.label, text: del.text });
      });
      inss.forEach((ins, i) => { if (!used.has(i)) out.push({ op: 'ins', label: ins.label, text: ins.text }); });
      dels = []; inss = [];
    };
    for (const op of lcsOps(before, after, (x, y) => key(x) === key(y))) {
      if (op.op === 'eq') flush();
      else if (op.op === 'del') dels.push(before[op.a]);
      else inss.push(after[op.b]);
    }
    flush();
    // 같은 글이 한쪽에서 지워지고 다른 쪽에 생겼으면 = 자리만 옮김 → 새 자리에 한 번만
    const moved = new Set();
    out.forEach((entry, index) => {
      if (entry.op !== 'del') return;
      const target = out.findIndex((other, j) => other.op === 'ins' && !moved.has(j) && other.label === entry.label && other.text === entry.text);
      if (target >= 0) { moved.add(target); moved.add(index); out[target] = { op: 'move', label: entry.label, text: entry.text }; }
    });
    return out.filter((entry, index) => !(moved.has(index) && entry.op === 'del'));
  }
  /* 두 버전 비교 → [{ id, type: edit|add|remove|move, name, lines }] (나중 버전 순서, 지운 단계는 원래 자리) */
  function diffDocs(key, before, after) {
    const listKey = key === 'upset' ? 'sections' : 'steps';
    const linesOf = key === 'upset' ? sectionLines : stepLines;
    const a = before?.[listKey] || [], b = after?.[listKey] || [];
    const aIndex = new Map(a.map((item, index) => [item.id, index]));
    const bIndex = new Map(b.map((item, index) => [item.id, index]));
    const commonA = a.filter(item => bIndex.has(item.id)).map(item => item.id);
    const commonB = b.filter(item => aIndex.has(item.id)).map(item => item.id);
    const inOrder = new Set(lcsOps(commonA, commonB, (x, y) => x === y).filter(op => op.op === 'eq').map(op => commonA[op.a]));
    const items = [];
    b.forEach((item, index) => {
      if (!aIndex.has(item.id)) { items.push({ id: item.id, type: 'add', pos: index, name: itemName(key, item), lines: linesOf(item).map(entry => ({ op: 'ins', ...entry })) }); return; }
      const old = a[aIndex.get(item.id)];
      const changed = JSON.stringify(old) !== JSON.stringify(item);
      const moved = !inOrder.has(item.id);
      if (!changed && !moved) return;
      items.push({ id: item.id, type: changed ? 'edit' : 'move', moved, pos: index, name: itemName(key, item), lines: changed ? lineDiff(linesOf(old), linesOf(item)) : [] });
    });
    a.forEach((item, index) => {
      if (bIndex.has(item.id)) return;
      let prev = index - 1;
      while (prev >= 0 && !bIndex.has(a[prev].id)) prev -= 1;
      items.push({ id: item.id, type: 'remove', pos: (prev >= 0 ? bIndex.get(a[prev].id) : -1) + 0.5 + index / 1e6, name: itemName(key, item), lines: linesOf(item).map(entry => ({ op: 'del', ...entry })) });
    });
    items.sort((x, y) => x.pos - y.pos);
    // 맨 아래 Note(엑셀 절차) · 번역 메모(비정상 운전)
    const noteKey = key === 'upset' ? 'notes' : 'note';
    const label = key === 'upset' ? '번역 메모' : '맨 아래 Note';
    const na = (before?.[noteKey] || []).map(text => ({ label, text })), nb = (after?.[noteKey] || []).map(text => ({ label, text }));
    if (JSON.stringify(na) !== JSON.stringify(nb)) items.push({ id: 'doc-notes', type: 'edit', pos: Infinity, name: label, lines: lineDiff(na, nb) });
    return items;
  }
  /* 서버에 보내는 바뀐 단계 요약(이력 목록에 보임) */
  const changeList = items => items.map(item => ({ id: item.id, name: String(item.name).slice(0, 160), type: item.type }));
  const TYPE_LABEL = { edit: '수정', add: '추가', remove: '삭제', move: '순서 바뀜' };
  function countText(items) {
    const count = { edit: 0, add: 0, remove: 0, move: 0 };
    items.forEach(item => { count[item.type] = (count[item.type] || 0) + 1; });
    return [['edit', '수정'], ['add', '추가'], ['remove', '삭제'], ['move', '순서']].filter(([type]) => count[type]).map(([type, word]) => `${word} ${count[type]}`).join(' · ') || '바뀐 곳 없음';
  }
  function diffHtml(items, escape = plainEscape) {
    if (!items.length) return '<p class="spr-diff-none">바뀐 부분이 없습니다.</p>';
    return items.map(item => `<article class="spr-diff-card is-${item.type}">
        <header><span class="spr-diff-tag">${TYPE_LABEL[item.type]}</span><strong>${escape(item.name)}</strong>${item.type === 'edit' && item.moved ? '<span class="spr-diff-tag is-move">순서 바뀜</span>' : ''}</header>
        ${item.lines.length ? `<dl class="spr-diff-lines">${item.lines.map(entry => `<div class="is-${entry.op}"><dt>${escape(entry.label)}</dt><dd>${entry.op === 'mod' ? textDiffHtml(entry.before, entry.after, escape)
          : entry.op === 'ins' ? `<ins>${escape(entry.text)}</ins>` : entry.op === 'move' ? `<span class="spr-diff-moved">자리 옮김</span>${escape(entry.text)}` : `<del>${escape(entry.text)}</del>`}</dd></div>`).join('')}</dl>` : '<p class="spr-diff-move">내용은 같고 순서만 바뀌었습니다.</p>'}
      </article>`).join('');
  }

  /* ---------------- 화면 연결 ---------------- */
  let attached = false;
  function attach(host) {
    if (attached || !host?.panel) return;
    attached = true;
    const { panel, $, state, escape } = host;
    const findInput = $('[data-spr-find]');
    const slot = $('[data-spr-edit-slot]');
    const isPhone = () => Boolean(root.matchMedia?.('(max-width: 768px)').matches);
    const authHeaders = (extra = {}) => {
      try { return typeof root.getShiftLogAuthHeaders === 'function' ? root.getShiftLogAuthHeaders(extra) : { Accept: 'application/json', ...extra }; }
      catch (_) { return { Accept: 'application/json', ...extra }; }
    };
    const signedIn = () => /^Bearer\s+\S+/i.test(String(authHeaders().Authorization || ''));
    const requestId = () => root.crypto?.randomUUID ? root.crypto.randomUUID()
      : Array.from(root.crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
    async function request(url, init = {}) {
      const response = await root.fetch(url, { ...init, headers: authHeaders(init.headers || {}), credentials: 'same-origin', cache: 'no-store' });
      let payload = null;
      try { payload = await response.json(); } catch (_) { payload = null; }
      if (!response.ok || payload?.ok !== true) {
        const error = new Error(payload?.message || '서버 응답을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.');
        error.status = response.status; error.payload = payload;
        throw error;
      }
      return payload;
    }

    const label = key => host.tabName(key);
    const originals = {};
    const originalOf = key => originals[key] || (originals[key] = originalContent(key, host.original(key)));
    const revisionNow = key => host.savedOf(key)?.revision || 0;
    const contentNow = key => host.savedOf(key)?.content || originalOf(key);
    const revisions = new Map(); // 'cold:3' → 그 버전 내용(한 번 불러오면 기억, 버전은 바뀌지 않으므로)
    async function contentAt(key, revision) {
      if (revision === 0) return originalOf(key);
      const saved = host.savedOf(key);
      if (saved?.revision === revision) return saved.content;
      const cacheKey = `${key}:${revision}`;
      if (!revisions.has(cacheKey)) {
        const payload = await request(`${API}?doc=${encodeURIComponent(key)}&revision=${revision}`);
        revisions.set(cacheKey, payload.item.content);
      }
      return revisions.get(cacheKey);
    }

    /* 서버 저장본(탭마다 최신 버전) 불러오기: 화면을 열 때마다(15초 안에 다시 열면 건너뜀), 수정을 시작할 때는 꼭.
       못 불러오면 원본(또는 마지막으로 불러온 저장본) 그대로 보인다. */
    let lastLoad = 0, loading = null;
    function loadDocs(force = false) {
      if (!signedIn()) return Promise.resolve(false);
      if (loading) return loading;
      if (!force && Date.now() - lastLoad < 15000) return Promise.resolve(true);
      loading = (async () => {
        try {
          const payload = await request(API);
          let changed = false;
          for (const key of host.KEYS) {
            const item = payload.docs?.[key] || null;
            if ((host.savedOf(key)?.revision || 0) !== (item?.revision || 0)) changed = true;
            host.setSaved(key, item);
          }
          lastLoad = Date.now();
          if (changed) { if (edit.key) host.renderTabs(); else host.render(); }
          return true;
        } catch (error) {
          root.console?.warn?.('기동/정지 절차서 저장본을 불러오지 못했습니다:', error?.message || error);
          return false;
        } finally { loading = null; }
      })();
      return loading;
    }

    /* ---------------- 수정 상태 ---------------- */
    const edit = { key: null, baseRevision: 0, base: null, draft: null, past: [], future: [], group: '', groupAt: 0, invalid: new Set(), raw: new Map(), message: '' };
    const draftNow = () => normalizeDoc(edit.key, edit.draft);
    const isDirty = () => Boolean(edit.key) && (edit.invalid.size > 0 || JSON.stringify(draftNow()) !== JSON.stringify(edit.base));
    // 되돌리기 단계: 바꾸기 직전 내용을 쌓는다. 한 칸에 이어서 친 글자(2초 안)는 한 단계.
    function note(group = '') {
      const now = Date.now();
      if (group && group === edit.group && now - edit.groupAt < 2000) { edit.groupAt = now; return; }
      edit.past.push(JSON.stringify(edit.draft));
      if (edit.past.length > 100) edit.past.shift();
      edit.future = [];
      edit.group = group; edit.groupAt = now;
    }
    function undo() {
      if (!edit.past.length) return;
      edit.future.push(JSON.stringify(edit.draft));
      edit.draft = JSON.parse(edit.past.pop());
      edit.group = ''; edit.invalid.clear(); edit.raw.clear();
      rerender();
    }
    function redo() {
      if (!edit.future.length) return;
      edit.past.push(JSON.stringify(edit.draft));
      edit.draft = JSON.parse(edit.future.pop());
      edit.group = ''; edit.invalid.clear(); edit.raw.clear();
      rerender();
    }

    /* 경로('steps/3/blocks/0/t')로 내용 읽고 쓰기 */
    const pathParts = path => String(path).split('/').filter(Boolean).map(part => /^\d+$/.test(part) ? Number(part) : part);
    const getAt = (target, path) => pathParts(path).reduce((value, part) => value === null || value === undefined ? undefined : value[part], target);
    function parentOf(path) {
      const parts = pathParts(path);
      const last = parts.pop();
      const parentPath = parts.join('/');
      return { parent: parts.length ? getAt(edit.draft, parentPath) : edit.draft, last, parentPath };
    }
    function arrayAt(path) {
      const { parent, last } = parentOf(path);
      if (!Array.isArray(parent[last])) parent[last] = [];
      return parent[last];
    }
    function setAt(path, value) {
      const { parent, last } = parentOf(path);
      if (parent !== null && typeof parent === 'object') parent[last] = value;
    }
    function newId(key) {
      const used = new Set((edit.draft.steps || edit.draft.sections || []).map(item => item.id));
      let id = '';
      do { id = `${key}-n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`; } while (used.has(id));
      return id;
    }
    function template(tpl) {
      const key = edit.key;
      if (tpl === 'line') return '';
      if (tpl === 'data') return ['', ''];
      if (tpl === 'item') return { k: 'item', t: '' };
      if (tpl === 'note') return { k: 'note', t: '' };
      if (/^row\d{1,2}$/.test(tpl)) return Array.from({ length: Number(tpl.slice(3)) }, () => '');
      if (tpl === 'step') return { id: newId(key), min: 0, no: '', name: '', blocks: [{ k: 'item', t: '' }] };
      if (tpl === 'section-sym') return { id: newId(key), no: '', title: '', symptoms: { head: '', items: [''] }, actions: [''] };
      if (tpl === 'section-text') return { id: newId(key), no: '', title: '', body: [{ k: 'p', t: '' }] };
      if (tpl === 'p') return { k: 'p', t: '' };
      if (tpl === 'ul') return { k: 'ul', items: [''] };
      if (tpl === 'h') return { k: 'h', t: '', en: '' };
      if (tpl === 'box') return { head: '', items: [''] };
      return null;
    }
    const prevMin = (steps, at) => { for (let i = at - 1; i >= 0; i -= 1) if (!steps[i].pre && Number.isInteger(steps[i].min)) return steps[i].min; return 0; };

    /* ---------------- 수정 화면 그리기(표에서 바로 고치기) ---------------- */
    const field = (path, value, { multi = false, cls = '', placeholder = '', name = '' } = {}) =>
      `<textarea class="spr-ed-text${cls ? ` ${cls}` : ''}" data-path="${path}"${multi ? ' data-multi="1"' : ''} rows="1" spellcheck="false" placeholder="${escape(placeholder)}"${name ? ` aria-label="${escape(name)}"` : ''}>${escape(value ?? '')}</textarea>`;
    const tool = (act, path, text, title, extra = '') => `<button type="button" class="spr-ed-btn" data-ed="${act}" data-path="${path}" title="${escape(title)}" aria-label="${escape(title)}"${extra}>${text}</button>`;
    const addButton = (path, tpl, text, at) => `<button type="button" class="spr-ed-add" data-ed="ins" data-path="${path}" data-tpl="${tpl}"${at === undefined ? '' : ` data-at="${at}"`}>${text}</button>`;
    function lineList(path, list, { placeholder = '', add = '+ 줄', multi = false, name = '' } = {}) {
      return `<div class="spr-ed-lines" data-list="${path}">${(list || []).map((text, index) => `<div class="spr-ed-line">${field(`${path}/${index}`, text, { multi, placeholder, name })}${tool('del', `${path}/${index}`, '×', '이 줄 지우기')}</div>`).join('')}${addButton(path, 'line', add)}</div>`;
    }
    const moveTools = (path, index, count) => `${tool('up', path, '↑', '위로', index === 0 ? ' disabled' : '')}${tool('down', path, '↓', '아래로', index === count - 1 ? ' disabled' : '')}${tool('del', path, '×', '지우기', ' data-danger="1"')}`;
    function blockEditor(block, path, index, count) {
      if (block.k === 'table') {
        const cols = Math.max(1, ...block.rows.map(row => row.length), ...block.head.map(row => row.reduce((sum, cell) => sum + cell[1], 0)));
        const head = block.head.map(row => `<tr>${row.map(([text, colspan, rowspan]) => `<th${colspan > 1 ? ` colspan="${colspan}"` : ''}${rowspan > 1 ? ` rowspan="${rowspan}"` : ''}>${escape(text)}</th>`).join('')}<th class="spr-ed-cellx"></th></tr>`).join('');
        const rows = block.rows.map((row, r) => `<tr>${row.map((cell, c) => `<td>${field(`${path}/rows/${r}/${c}`, cell, { name: '표 칸' })}</td>`).join('')}<td class="spr-ed-cellx">${tool('del', `${path}/rows/${r}`, '×', '이 표 줄 지우기')}</td></tr>`).join('');
        return `<div class="spr-ed-block is-table"><div class="spr-ed-blockbar"><span class="spr-ed-kind">표</span>${moveTools(path, index, count)}</div>
          ${field(`${path}/cap`, block.cap || '', { placeholder: '표 제목(없어도 됨)', name: '표 제목' })}
          <div class="spr-table-wrap"><table class="spr-mini-table"><thead>${head}</thead><tbody>${rows}</tbody></table></div>${addButton(`${path}/rows`, `row${cols}`, '+ 표 줄')}</div>`;
      }
      const note = block.k === 'note';
      return `<div class="spr-ed-block ${note ? 'is-note' : 'is-item'}"><div class="spr-ed-blockbar">${tool('kind', path, note ? '※ 주의' : '항목', note ? '보통 항목으로 바꾸기' : '※ 주의 상자로 바꾸기', ' data-kind="1"')}${moveTools(path, index, count)}</div>
        ${field(`${path}/t`, block.t, { multi: true, placeholder: note ? '※ 주의 내용' : '내용 (예: 1) ID Fan Lube Oil Pump 기동)', name: note ? '주의 내용' : '점검·조작 내용' })}
        ${lineList(`${path}/s`, block.s, { placeholder: '- 아래 줄', add: '+ 아래 줄', name: '아래 줄' })}</div>`;
    }
    function stepEditor(step, index, steps) {
      const p = `steps/${index}`;
      const before = (() => { for (let i = index - 1; i >= 0; i -= 1) if (!steps[i].pre && Number.isInteger(steps[i].min)) return steps[i].min; return null; })();
      const orderWarn = !step.pre && before !== null && Number.isInteger(step.min) && step.min < before;
      const invalid = edit.invalid.has(`${p}/min`);
      const hr = host.hourText(step.min);
      const time = step.pre ? '<span class="spr-pre-tag">시작 전</span>'
        : `<label class="spr-ed-min${invalid ? ' is-invalid' : ''}"><input type="text" inputmode="numeric" data-path="${p}/min" value="${escape(edit.raw.get(`${p}/min`) ?? step.min ?? '')}" aria-label="시간(분)"${invalid ? ' aria-invalid="true"' : ''}><span>분</span></label>${hr ? `<span class="spr-hr">(${hr})</span>` : ''}${orderWarn ? '<span class="spr-ed-order" title="앞 단계보다 시간이 빠릅니다. 순서를 확인해 주세요.">순서 확인</span>' : ''}`;
      const tools = `<div class="spr-ed-rowtools">${tool('up', p, '↑', '이 단계를 위로', index === 0 ? ' disabled' : '')}${tool('down', p, '↓', '이 단계를 아래로', index === steps.length - 1 ? ' disabled' : '')}${tool('ins', 'steps', '＋', '아래에 새 단계', ` data-tpl="step" data-at="${index + 1}"`)}${tool('del', p, '×', '이 단계 지우기', ' data-danger="1"')}</div>`;
      const data = `<div class="spr-ed-datalist">${(step.data || []).map((row, r) => row.length < 2
        ? `<div class="spr-ed-data is-note">${field(`${p}/data/${r}/0`, row[0], { placeholder: '메모 줄', name: '운전 데이터 메모' })}${tool('del', `${p}/data/${r}`, '×', '이 데이터 줄 지우기')}</div>`
        : `<div class="spr-ed-data">${field(`${p}/data/${r}/0`, row[0], { placeholder: '이름', name: '운전 데이터 이름' })}${field(`${p}/data/${r}/1`, row[1], { placeholder: '수치', name: '수치' })}${tool('del', `${p}/data/${r}`, '×', '이 데이터 줄 지우기')}</div>`).join('')}${addButton(`${p}/data`, 'data', '+ 데이터')}</div>`;
      const blocks = `${(step.blocks || []).map((block, b) => blockEditor(block, `${p}/blocks/${b}`, b, step.blocks.length)).join('')}<div class="spr-ed-adds">${addButton(`${p}/blocks`, 'item', '+ 항목')}${addButton(`${p}/blocks`, 'note', '+ ※ 주의')}</div>`;
      return `<tr id="spr-${edit.key}-${index}" class="spr-step spr-ed-row${step.min === 0 ? ' is-zero' : ''}${step.pre ? ' is-pre' : ''}${orderWarn ? ' is-order-warn' : ''}">
          <td class="spr-time">${time}${tools}</td>
          <th scope="row" class="spr-name"><div class="spr-ed-name">${field(`${p}/no`, step.no, { cls: 'spr-ed-no', placeholder: '번호', name: '단계 번호' })}${field(`${p}/name`, step.name, { cls: 'is-strong', placeholder: '단계 이름', name: '단계 이름' })}</div>
            ${lineList(`${p}/sub`, step.sub, { placeholder: '절차 아래 줄', add: '+ 아래 줄', name: '절차 아래 줄' })}</th>
          <td class="spr-datacell">${data}</td>
          <td class="spr-items">${blocks}</td>
        </tr>`;
    }
    function upsetBlockEditor(block, path, index, count) {
      const kind = { p: '문단', ul: '목록', h: '소제목', lists: '상자' }[block.k] || block.k;
      let inner = '';
      if (block.k === 'p') inner = field(`${path}/t`, block.t, { multi: true, placeholder: '문단 내용', name: '문단' });
      else if (block.k === 'h') inner = `${field(`${path}/t`, block.t, { cls: 'is-strong', placeholder: '소제목', name: '소제목' })}${field(`${path}/en`, block.en || '', { cls: 'is-en', placeholder: '영문(없어도 됨)', name: '소제목 영문' })}`;
      else if (block.k === 'ul') inner = lineList(`${path}/items`, block.items, { multi: true, placeholder: '목록 줄', add: '+ 목록 줄', name: '목록 줄' });
      else if (block.k === 'lists') {
        inner = `<div class="spr-ed-boxes">${block.lists.map((list, l) => `<section>${field(`${path}/lists/${l}/head`, list.head, { cls: 'is-strong', placeholder: '상자 제목', name: '상자 제목' })}
          ${lineList(`${path}/lists/${l}/items`, list.items, { multi: true, placeholder: '상자 목록 줄', add: '+ 줄', name: '상자 목록 줄' })}${tool('del', `${path}/lists/${l}`, '상자 지우기', '이 상자 지우기')}</section>`).join('')}</div>${addButton(`${path}/lists`, 'box', '+ 상자')}`;
      }
      return `<div class="spr-ed-block is-${block.k}"><div class="spr-ed-blockbar"><span class="spr-ed-kind">${kind}</span>${moveTools(path, index, count)}</div>${inner}</div>`;
    }
    function sectionEditor(section, index, sections) {
      const p = `sections/${index}`;
      const tools = `<div class="spr-ed-rowtools">${tool('up', p, '↑', '이 항목을 위로', index === 0 ? ' disabled' : '')}${tool('down', p, '↓', '이 항목을 아래로', index === sections.length - 1 ? ' disabled' : '')}${tool('ins', 'sections', '＋', section.symptoms ? '아래에 새 증상·조치 항목' : '아래에 새 글 항목', ` data-tpl="${section.symptoms ? 'section-sym' : 'section-text'}" data-at="${index + 1}"`)}${tool('del', p, '×', '이 항목 지우기', ' data-danger="1"')}</div>`;
      const name = `<th scope="row" class="spr-up-name">${tools}<div class="spr-ed-name">${field(`${p}/no`, section.no, { cls: 'spr-ed-no', placeholder: '번호', name: '번호' })}${field(`${p}/title`, section.title, { cls: 'is-strong', placeholder: '제목', name: '제목' })}</div>${field(`${p}/en`, section.en || '', { cls: 'is-en', placeholder: '영문 제목(없어도 됨)', name: '영문 제목' })}</th>`;
      const attrs = ` id="spr-upset-${index}" class="spr-step spr-up-row spr-ed-row${section.group ? ' is-group' : ''}"`;
      if (section.symptoms) {
        return `<tr${attrs}>${name}
          <td class="spr-up-sym" data-label="증상">${field(`${p}/symptoms/head`, section.symptoms.head, { placeholder: '증상 안내 글(없어도 됨)', name: '증상 안내' })}${lineList(`${p}/symptoms/items`, section.symptoms.items, { multi: true, placeholder: '증상', add: '+ 증상', name: '증상' })}</td>
          <td class="spr-up-act" data-label="조치 사항">${lineList(`${p}/actions`, section.actions, { multi: true, placeholder: '조치 사항', add: '+ 조치', name: '조치 사항' })}</td></tr>`;
      }
      const body = section.body || [];
      return `<tr${attrs}>${name}<td class="spr-up-body" colspan="2">${body.map((block, b) => upsetBlockEditor(block, `${p}/body/${b}`, b, body.length)).join('')}
          <div class="spr-ed-adds">${addButton(`${p}/body`, 'p', '+ 문단')}${addButton(`${p}/body`, 'ul', '+ 목록')}${addButton(`${p}/body`, 'h', '+ 소제목')}</div></td></tr>`;
    }
    const notesEditor = (path, list, title) => `<div class="spr-ed-notes"><p class="spr-ed-notes-title">${escape(title)}</p>${lineList(path, list, { multi: true, placeholder: title, add: `+ ${title} 줄`, name: title })}</div>`;
    // 글 칸 높이를 내용에 맞춘다(field-sizing을 모르는 브라우저만)
    const autoSize = !root.CSS?.supports?.('field-sizing', 'content');
    function fitField(element) { if (autoSize && element?.tagName === 'TEXTAREA') { element.style.height = 'auto'; element.style.height = `${element.scrollHeight + 2}px`; } }
    function fitFields(scope) {
      if (!autoSize || !scope) return;
      const fields = [...scope.querySelectorAll('textarea.spr-ed-text')];
      fields.forEach(element => { element.style.height = 'auto'; });
      const heights = fields.map(element => element.scrollHeight); // 모두 잰 다음 한꺼번에 바꾼다
      fields.forEach((element, index) => { element.style.height = `${heights[index] + 2}px`; });
    }
    function renderTable() {
      const key = edit.key, draft = edit.draft;
      const table = $('[data-spr-table]');
      if (key === 'upset') {
        table.dataset.kind = 'upset';
        table.innerHTML = `<caption class="spr-sr-only">${escape(host.UPSET_TAB)} 수정</caption>${host.UPSET_HEAD}<tbody data-spr-steps>${draft.sections.map((section, index) => sectionEditor(section, index, draft.sections)).join('')}</tbody>`;
        $('[data-spr-toc]').innerHTML = host.tocHtml('upset', draft.sections);
        $('[data-spr-foot]').innerHTML = notesEditor('notes', draft.notes, '번역 메모');
      } else {
        delete table.dataset.kind;
        table.innerHTML = `<caption class="spr-sr-only">${escape(label(key))} 수정</caption>${host.procHead(null)}<tbody data-spr-steps>${draft.steps.map((step, index) => stepEditor(step, index, draft.steps)).join('')}</tbody>`;
        $('[data-spr-toc]').innerHTML = host.tocHtml(key, draft.steps);
        $('[data-spr-foot]').innerHTML = notesEditor('note', draft.note, '맨 아래 Note');
      }
      $('[data-spr-empty]').hidden = true;
      $('[data-spr-find-count]').textContent = '';
      fitFields(table); fitFields($('[data-spr-foot]'));
      renderBar();
    }

    /* 머리 단추: [✎ 수정] [수정 이력] (PC만, 휴대폰은 CSS로 숨김) */
    function renderSlot() {
      const editing = Boolean(edit.key);
      panel.querySelector('.spr').classList.toggle('is-editing', editing);
      slot.innerHTML = editing
        ? `<span class="spr-ed-flag">✎ ${escape(label(edit.key))} 수정 중</span>`
        : `<button type="button" data-ed-open title="이 탭 내용을 표에서 바로 고칩니다. 저장하면 버전이 남고 언제든 되돌릴 수 있습니다.">✎ 수정</button>
           <button type="button" data-ed-history title="누가·언제·왜 고쳤는지, 바뀐 부분 비교, 이전 버전·원본으로 되돌리기">수정 이력</button>${edit.message ? `<span class="spr-ed-msg" role="status">${escape(edit.message)}</span>` : ''}`;
      if (findInput) {
        findInput.disabled = editing;
        if (editing) findInput.placeholder = '수정 중에는 찾기를 쓰지 않습니다';
      }
    }
    let messageTimer = 0;
    function flashMessage(text) {
      edit.message = text; renderSlot();
      root.clearTimeout(messageTimer);
      messageTimer = root.setTimeout(() => { edit.message = ''; if (!edit.key) renderSlot(); }, 8000);
    }

    /* 아래 막대(수정 중에만, 화면 아래에 붙어 있음) */
    const bar = document.createElement('div');
    bar.className = 'spr-ed-bar'; bar.hidden = true;
    bar.setAttribute('role', 'region'); bar.setAttribute('aria-label', '수정 도구');
    $('.spr-main')?.appendChild(bar);
    let barNotice = '';
    function renderBar() {
      if (!edit.key) { bar.hidden = true; return; }
      bar.hidden = false;
      const next = draftNow();
      const items = next ? diffDocs(edit.key, edit.base, next) : [];
      bar.innerHTML = `<span class="spr-ed-bar-title"><b>✎ ${escape(label(edit.key))} 수정 중</b><small>v${edit.baseRevision}${edit.baseRevision ? '' : '(원본)'} 기준 · 글자 칸을 눌러 고치고, 단계 왼쪽 버튼으로 옮기기·추가·지우기</small></span>
        <span class="spr-ed-count${items.length ? ' is-dirty' : ''}" title="${escape(countText(items))}">${items.length ? `바뀐 곳 ${items.length}개` : '아직 바뀐 곳 없음'}</span>
        ${edit.invalid.size ? `<span class="spr-ed-warn">숫자가 아닌 시간 칸 ${edit.invalid.size}개</span>` : ''}
        ${barNotice ? `<span class="spr-ed-warn" role="alert">${escape(barNotice)}</span>` : ''}
        <span class="spr-ed-bar-gap"></span>
        <button type="button" data-ed-undo${edit.past.length ? '' : ' disabled'} title="되돌리기 (Ctrl+Z)">↶ 되돌리기</button>
        <button type="button" data-ed-redo${edit.future.length ? '' : ' disabled'} title="다시 하기 (Ctrl+Y)">↷ 다시 하기</button>
        <button type="button" data-ed-cancel>취소</button>
        <button type="button" class="spr-primary" data-ed-save${items.length || edit.invalid.size ? '' : ' disabled'} title="저장 (Ctrl+S)">저장…</button>`;
    }
    let barTimer = 0;
    const scheduleBar = () => { root.clearTimeout(barTimer); barTimer = root.setTimeout(renderBar, 250); };

    function focusUnder(prefix) {
      const target = [...panel.querySelectorAll('textarea[data-path], input[data-path]')].find(element => element.dataset.path === prefix || element.dataset.path.startsWith(`${prefix}/`));
      if (!target) return false;
      target.focus({ preventScroll: true });
      target.scrollIntoView?.({ block: 'nearest' });
      return true;
    }
    function rerender({ focus = null, button = null } = {}) {
      const top = panel.scrollTop;
      const active = document.activeElement?.closest?.('[data-path]');
      const activePath = active && panel.contains(active) && active.matches('textarea, input') ? active.dataset.path : '';
      host.renderSteps();
      panel.scrollTop = top;
      if (button && panel.querySelector(button)) panel.querySelector(button).focus({ preventScroll: true });
      else if (focus) focusUnder(focus);
      else if (activePath) panel.querySelector(`[data-path="${activePath}"]`)?.focus({ preventScroll: true });
    }

    /* ---------------- 수정 시작 · 끝 ---------------- */
    async function start() {
      if (isPhone() || edit.key) return;
      if (!signedIn()) { root.alert('로그인 후 수정할 수 있습니다.'); return; }
      const key = state.key;
      edit.message = '최신 내용을 확인하는 중…'; renderSlot();
      const fresh = await loadDocs(true);
      edit.message = '';
      if (state.key !== key || edit.key) { renderSlot(); return; }
      if (!fresh) { renderSlot(); root.alert('서버에서 최신 내용을 확인하지 못했습니다. 잠시 후 다시 눌러 주세요.'); return; }
      edit.key = key;
      edit.baseRevision = revisionNow(key);
      edit.base = contentNow(key);
      edit.draft = clone(edit.base);
      edit.past = []; edit.future = []; edit.group = ''; edit.invalid.clear(); edit.raw.clear(); barNotice = '';
      state.query = '';
      if (findInput) findInput.value = '';
      renderSlot();
      host.render();
    }
    function stop() {
      edit.key = null; edit.base = null; edit.draft = null; edit.past = []; edit.future = []; edit.invalid.clear(); edit.raw.clear(); barNotice = '';
      bar.hidden = true;
      if (findInput) findInput.disabled = false;
      renderSlot();
      host.render();
    }
    function cancel() {
      if (isDirty() && !root.confirm('고친 내용을 저장하지 않고 수정을 끝낼까요?')) return;
      stop();
    }
    function canLeave() {
      if (!edit.key) return true;
      if (isDirty() && !root.confirm('저장하지 않은 수정이 있습니다. 버리고 다른 탭으로 갈까요?')) return false;
      edit.key = null; // stop()과 같지만 다시 그리기는 탭을 바꾼 쪽에서
      edit.base = null; edit.draft = null; edit.past = []; edit.future = []; edit.invalid.clear(); edit.raw.clear(); barNotice = '';
      bar.hidden = true;
      if (findInput) findInput.disabled = false;
      renderSlot();
      return true;
    }
    root.addEventListener('beforeunload', event => { if (isDirty()) { event.preventDefault(); event.returnValue = ''; } });

    /* 단추: 추가 · 지우기 · 위아래 · 항목↔주의 */
    function act(control) {
      const kind = control.dataset.ed, path = control.dataset.path;
      if (!edit.key || !path || control.disabled) return;
      note();
      let focus = null, button = null;
      if (kind === 'ins') {
        const list = arrayAt(path);
        const at = control.dataset.at === undefined ? list.length : Math.max(0, Math.min(Number(control.dataset.at), list.length));
        const value = template(control.dataset.tpl);
        if (value === null) { edit.past.pop(); return; }
        if (control.dataset.tpl === 'step') value.min = prevMin(list, at);
        list.splice(at, 0, value);
        focus = `${path}/${at}`;
      } else if (kind === 'del') {
        const { parent, last, parentPath } = parentOf(path);
        if (!Array.isArray(parent)) { edit.past.pop(); return; }
        if (/^(steps|sections)$/.test(parentPath) && parent.length <= 1) { edit.past.pop(); root.alert('마지막 하나는 지울 수 없습니다.'); return; }
        parent.splice(last, 1);
        focus = parent.length ? `${parentPath}/${Math.min(last, parent.length - 1)}` : parentPath;
      } else if (kind === 'up' || kind === 'down') {
        const { parent, last, parentPath } = parentOf(path);
        const to = kind === 'up' ? last - 1 : last + 1;
        if (!Array.isArray(parent) || to < 0 || to >= parent.length) { edit.past.pop(); return; }
        [parent[last], parent[to]] = [parent[to], parent[last]];
        button = `[data-ed="${kind}"][data-path="${parentPath}/${to}"]`; // 같은 단추를 계속 누르면 계속 옮겨지게
      } else if (kind === 'kind') {
        const block = getAt(edit.draft, path);
        if (!block) { edit.past.pop(); return; }
        block.k = block.k === 'note' ? 'item' : 'note';
        button = `[data-ed="kind"][data-path="${path}"]`;
      } else { edit.past.pop(); return; }
      edit.group = ''; edit.invalid.clear(); edit.raw.clear(); barNotice = '';
      rerender({ focus, button });
    }

    /* ---------------- 저장(사유 + 바뀐 부분 확인) · 되돌리기 ---------------- */
    let dialog = null;
    function closeDialog() {
      if (!dialog) return;
      document.removeEventListener('keydown', dialog.onKey, true);
      dialog.layer.remove();
      const back = dialog.returnFocus;
      dialog = null;
      back?.focus?.({ preventScroll: true });
    }
    function openDialog({ key, title, html, wide = false, returnFocus = null }) {
      closeDialog();
      const layer = document.createElement('div');
      layer.className = `spr spr-dialog${wide ? ' is-wide' : ''}`;
      layer.dataset.sprKind = key;
      layer.setAttribute('role', 'dialog'); layer.setAttribute('aria-modal', 'true'); layer.setAttribute('aria-label', title);
      layer.innerHTML = `<div class="spr-dialog-box">${html}</div>`;
      const onKey = event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeDialog(); } };
      document.addEventListener('keydown', onKey, true);
      layer.addEventListener('click', event => { if (event.target === layer || event.target.closest('[data-dlg-close]')) closeDialog(); });
      document.body.appendChild(layer);
      dialog = { layer, onKey, returnFocus };
      return layer;
    }
    /* 저장 창: 바뀐 부분 + 수정 사유(필수). restoredFrom이 있으면 되돌리기 저장. */
    function saveDialog({ key, from, content, items, reason = '', restoredFrom = null, returnFocus = null }) {
      const restore = restoredFrom !== null;
      const title = restore ? `${label(key)} — ${restoredFrom ? `v${restoredFrom}` : '원본'}으로 되돌리기` : `${label(key)} 수정 저장`;
      const layer = openDialog({ key, title, returnFocus, html: `
        <header class="spr-dialog-head"><strong>${escape(title)}</strong><span>v${from} → v${from + 1} · ${escape(countText(items))}</span><button type="button" data-dlg-close>닫기</button></header>
        <div class="spr-dialog-body">${restore ? `<p class="spr-dialog-lead">지금(v${from}) 내용이 아래처럼 바뀝니다. 되돌린 것도 새 버전(v${from + 1})으로 이력에 남습니다.</p>` : ''}<div class="spr-diff">${diffHtml(items, escape)}</div></div>
        <footer class="spr-dialog-foot">
          <label class="spr-dialog-reason"><span>수정 사유 <b>필수</b></span><textarea data-dlg-reason maxlength="300" rows="2" placeholder="예: Drum Level 기준 변경 — 설비운영팀 검토 결과">${escape(reason)}</textarea></label>
          <div class="spr-dialog-error" data-dlg-error role="alert" hidden></div>
          <div class="spr-dialog-actions"><button type="button" data-dlg-close>${restore ? '취소' : '계속 고치기'}</button><button type="button" class="spr-primary" data-dlg-save>${restore ? '되돌리기 저장' : '저장'}</button></div>
        </footer>` });
      const reasonInput = layer.querySelector('[data-dlg-reason]');
      const errorBox = layer.querySelector('[data-dlg-error]');
      const saveButton = layer.querySelector('[data-dlg-save]');
      const id = requestId(); // 같은 창에서 다시 누르면 같은 요청 번호(서버가 두 번 저장하지 않음)
      const showError = html => { errorBox.innerHTML = html; errorBox.hidden = false; };
      reasonInput.focus();
      if (reason) reasonInput.select();
      layer.addEventListener('click', async event => {
        if (event.target.closest('[data-dlg-reload]')) {
          closeDialog();
          if (edit.key) stop();
          await loadDocs(true);
          host.render();
          return;
        }
        if (event.target.closest('[data-dlg-history]')) { closeDialog(); void openHistory(key); return; }
        if (!event.target.closest('[data-dlg-save]') || saveButton.disabled) return;
        const why = reasonInput.value.trim();
        if (!why) { showError('수정 사유를 적어 주세요. 이력에 남아 다른 사람이 왜 바뀌었는지 알 수 있습니다.'); reasonInput.focus(); return; }
        saveButton.disabled = true; saveButton.textContent = '저장하는 중…'; errorBox.hidden = true;
        try {
          const body = { content, expectedRevision: from, reason: why, changes: changeList(items), requestId: id, ...(restore ? { restoredFrom } : {}) };
          const payload = await request(`${API}?doc=${encodeURIComponent(key)}`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-ShiftLog-Client': 'desktop' }, body: JSON.stringify(body)
          });
          const item = payload.item;
          host.setSaved(key, item);
          revisions.set(`${key}:${item.revision}`, item.content);
          closeDialog();
          if (edit.key === key) stop(); else host.render();
          flashMessage(`${label(key)} v${item.revision} 저장됨 · ${item.savedByName}`);
        } catch (error) {
          saveButton.disabled = false; saveButton.textContent = restore ? '되돌리기 저장' : '저장';
          if (error.status === 409 && error.payload?.code === 'REVISION_CONFLICT') {
            showError(`${escape(error.message)}<span class="spr-dialog-error-actions"><button type="button" data-dlg-history>먼저 저장된 내용 보기</button>${edit.key ? '<button type="button" data-dlg-reload>내 수정 버리고 최신 불러오기</button>' : '<button type="button" data-dlg-reload>최신 불러오기</button>'}</span>`);
          } else showError(escape(error.message || '저장하지 못했습니다.'));
        }
      });
    }
    function openSave(returnFocus = null) {
      if (!edit.key) return;
      const key = edit.key;
      if (edit.invalid.size) {
        barNotice = '시간(분) 칸에는 숫자만 적어 주세요(예: -50, 120).';
        renderBar();
        panel.querySelector(`[data-path="${[...edit.invalid][0]}"]`)?.focus();
        return;
      }
      const next = draftNow();
      if (!next) { barNotice = '내용 형식을 확인하지 못했습니다. 너무 긴 글이 있는지 확인해 주세요.'; renderBar(); return; }
      const problems = validate(key, next);
      if (problems.length) {
        barNotice = problems[0].message;
        renderBar();
        // 빈 단계는 정리 뒤 번호라 원래 칸과 같다(단계·항목은 지우지 않으므로)
        focusUnder(problems[0].path);
        return;
      }
      const items = diffDocs(key, edit.base, next);
      if (!items.length) { barNotice = '바뀐 곳이 없습니다.'; renderBar(); return; }
      barNotice = '';
      renderBar();
      saveDialog({ key, from: edit.baseRevision, content: next, items, returnFocus });
    }

    /* ---------------- 수정 이력: 버전 목록 · 바뀐 부분 · 되돌리기 ---------------- */
    async function openHistory(key, returnFocus = null) {
      if (isPhone()) return;
      if (!signedIn()) { root.alert('로그인 후 볼 수 있습니다.'); return; }
      const layer = openDialog({ key, wide: true, title: `${label(key)} 수정 이력`, returnFocus, html: `
        <header class="spr-dialog-head"><strong>${escape(label(key))} 수정 이력</strong><span data-hist-info>불러오는 중…</span><button type="button" data-dlg-close>닫기</button></header>
        <div class="spr-hist"><ol class="spr-hist-list" data-hist-list></ol><section class="spr-hist-view" data-hist-view><p class="spr-diff-none">불러오는 중…</p></section></div>` });
      let items;
      try {
        const payload = await request(`${API}?doc=${encodeURIComponent(key)}&history=1`);
        items = payload.items || [];
      } catch (error) {
        layer.querySelector('[data-hist-view]').innerHTML = `<p class="spr-dialog-error">${escape(error.message)}</p>`;
        layer.querySelector('[data-hist-info]').textContent = '';
        return;
      }
      if (!dialog || dialog.layer !== layer) return;
      const latest = items[0]?.revision || 0;
      const versions = [...items, { revision: 0, original: true, reason: host.sourceLabel(key), changes: [] }];
      layer.querySelector('[data-hist-info]').textContent = latest ? `지금 v${latest} · 수정 ${items.length}번` : '아직 수정한 적 없음 — 지금 내용 = 원본';
      const list = layer.querySelector('[data-hist-list]');
      list.innerHTML = versions.map(version => {
        const counts = { edit: 0, add: 0, remove: 0, move: 0 };
        (version.changes || []).forEach(change => { counts[change.type] = (counts[change.type] || 0) + 1; });
        const summary = version.original ? '' : [['edit', '수정'], ['add', '추가'], ['remove', '삭제'], ['move', '순서']].filter(([type]) => counts[type]).map(([type, word]) => `${word} ${counts[type]}`).join(' · ');
        return `<li><button type="button" data-hist-rev="${version.revision}">
          <span class="spr-hist-top"><b>v${version.revision}</b>${version.revision === latest ? '<em>지금</em>' : ''}${version.original ? '<em class="is-orig">원본</em>' : ''}<span>${version.original ? '' : escape(host.kstText(version.savedAt))}</span></span>
          ${version.original ? '' : `<span class="spr-hist-who">${escape(version.savedByName)}${version.restoredFrom !== null && version.restoredFrom !== undefined ? ` · v${version.restoredFrom}으로 되돌림` : ''}</span>`}
          <span class="spr-hist-why">${escape(version.reason)}</span>${summary ? `<span class="spr-hist-sum">${escape(summary)}</span>` : ''}</button></li>`;
      }).join('');
      const view = layer.querySelector('[data-hist-view]');
      let current = latest, mode = 'step';
      async function show(revision) {
        current = revision;
        list.querySelectorAll('[data-hist-rev]').forEach(button => button.setAttribute('aria-current', String(Number(button.dataset.histRev) === revision)));
        const first = revision === 0;
        const useMode = first ? 'now' : mode;
        view.innerHTML = '<p class="spr-diff-none">비교하는 중…</p>';
        try {
          const before = useMode === 'step' ? await contentAt(key, revision - 1) : await contentAt(key, revision);
          const after = useMode === 'step' ? await contentAt(key, revision) : await contentAt(key, latest);
          if (!dialog || dialog.layer !== layer || current !== revision) return;
          const diff = diffDocs(key, before, after);
          const heading = useMode === 'step' ? `v${revision}에서 바뀐 부분 <small>v${revision - 1}${revision - 1 ? '' : '(원본)'} → v${revision}</small>`
            : revision === latest ? '지금이 이 버전입니다' : `v${revision}${first ? '(원본)' : ''} 이후 지금까지 바뀐 부분 <small>v${revision} → v${latest}</small>`;
          const canRestore = revision !== latest;
          view.innerHTML = `<div class="spr-hist-head"><strong>${heading}</strong>
              ${first ? '' : `<span class="spr-hist-mode" role="group" aria-label="비교 방법"><button type="button" data-hist-mode="step" aria-pressed="${useMode === 'step'}">이 버전에서 바뀐 것</button><button type="button" data-hist-mode="now" aria-pressed="${useMode === 'now'}">지금과 비교</button></span>`}
              ${canRestore ? `<button type="button" class="spr-primary" data-hist-restore${edit.key ? ' disabled title="수정 중에는 되돌릴 수 없습니다. 수정을 끝낸 뒤 눌러 주세요."' : ''}>${first ? '원본으로 되돌리기' : `v${revision}으로 되돌리기`}</button>` : ''}</div>
            <div class="spr-diff">${diff.length ? diffHtml(diff, escape) : `<p class="spr-diff-none">${useMode === 'now' && revision === latest ? '지금 내용과 같습니다.' : '바뀐 부분이 없습니다.'}</p>`}</div>`;
        } catch (error) {
          if (current === revision) view.innerHTML = `<p class="spr-dialog-error">${escape(error.message)}</p>`;
        }
      }
      layer.addEventListener('click', async event => {
        const pick = event.target.closest('[data-hist-rev]');
        if (pick) { void show(Number(pick.dataset.histRev)); return; }
        const modeButton = event.target.closest('[data-hist-mode]');
        if (modeButton) { mode = modeButton.dataset.histMode; void show(current); return; }
        const restoreButton = event.target.closest('[data-hist-restore]');
        if (restoreButton && !restoreButton.disabled) {
          restoreButton.disabled = true;
          try {
            const target = await contentAt(key, current);
            const now = await contentAt(key, latest);
            const diff = diffDocs(key, now, target);
            if (!diff.length) { root.alert('지금 내용과 같아서 되돌릴 것이 없습니다.'); restoreButton.disabled = false; return; }
            saveDialog({ key, from: latest, content: clone(target), items: diff, restoredFrom: current, reason: current ? `v${current}으로 되돌림` : '원본으로 되돌림', returnFocus });
          } catch (error) { restoreButton.disabled = false; root.alert(error.message); }
        }
      });
      void show(latest);
      list.querySelector(`[data-hist-rev="${latest}"]`)?.focus();
    }

    /* ---------------- 이벤트 ---------------- */
    panel.addEventListener('click', event => {
      const control = event.target.closest('[data-ed-open], [data-ed-history], [data-ed-undo], [data-ed-redo], [data-ed-cancel], [data-ed-save], [data-ed]');
      if (!control || !panel.contains(control)) return;
      if (control.matches('[data-ed-open]')) { void start(); return; }
      if (control.matches('[data-ed-history]')) { void openHistory(state.key, control); return; }
      if (control.matches('[data-ed-undo]')) { undo(); return; }
      if (control.matches('[data-ed-redo]')) { redo(); return; }
      if (control.matches('[data-ed-cancel]')) { cancel(); return; }
      if (control.matches('[data-ed-save]')) { openSave(control); return; }
      act(control);
    });
    panel.addEventListener('input', event => {
      if (!edit.key) return;
      const element = event.target.closest?.('[data-path]');
      if (!element || !panel.contains(element) || !element.matches('textarea, input')) return;
      const path = element.dataset.path;
      if (/\/min$/.test(path)) {
        const raw = element.value.trim();
        const box = element.closest('.spr-ed-min');
        if (/^-?\d{1,6}$/.test(raw)) {
          note(`text:${path}`);
          setAt(path, Number(raw));
          edit.invalid.delete(path); edit.raw.delete(path);
          element.removeAttribute('aria-invalid'); box?.classList.remove('is-invalid');
        } else {
          edit.invalid.add(path); edit.raw.set(path, element.value);
          element.setAttribute('aria-invalid', 'true'); box?.classList.add('is-invalid');
        }
        scheduleBar();
        return;
      }
      note(`text:${path}`);
      setAt(path, element.value);
      fitField(element);
      scheduleBar();
    });
    // 칸에서 나오면 왼쪽 목록(시간·번호·이름)과 그 줄의 시간(hr)만 새로 그린다 — 표 전체를 다시 그리면 누른 칸의 초점이 사라지므로
    panel.addEventListener('change', event => {
      if (!edit.key) return;
      const element = event.target.closest?.('[data-path]');
      if (!element || !/^(steps|sections)\/\d+\/(min|no|name|title)$/.test(element.dataset.path)) return;
      $('[data-spr-toc]').innerHTML = host.tocHtml(edit.key, edit.key === 'upset' ? edit.draft.sections : edit.draft.steps);
      if (/\/min$/.test(element.dataset.path) && !edit.invalid.has(element.dataset.path)) {
        const cell = element.closest('.spr-time');
        const step = getAt(edit.draft, element.dataset.path.replace(/\/min$/, ''));
        const hr = host.hourText(step?.min);
        let span = cell?.querySelector('.spr-hr');
        if (cell && hr && !span) { span = document.createElement('span'); span.className = 'spr-hr'; cell.querySelector('.spr-ed-min')?.after(span); }
        if (span) { if (hr) span.textContent = `(${hr})`; else span.remove(); }
      }
    });
    panel.addEventListener('keydown', event => {
      if (!edit.key) return;
      const mod = event.ctrlKey || event.metaKey;
      if (mod && !event.altKey && event.code === 'KeyS') { event.preventDefault(); openSave(); return; }
      const inField = Boolean(event.target.matches?.('textarea, input'));
      if (mod && !event.altKey && !inField) {
        if (event.code === 'KeyZ' && !event.shiftKey) { event.preventDefault(); undo(); return; }
        if (event.code === 'KeyY' || (event.code === 'KeyZ' && event.shiftKey)) { event.preventDefault(); redo(); return; }
      }
      // 한 줄 칸에서 Enter: 목록 줄이면 바로 아래에 새 줄, 아니면 줄바꿈을 막는다(한글 조합 중은 그대로)
      if (event.key === 'Enter' && !event.shiftKey && !mod && event.target.tagName === 'TEXTAREA' && !event.target.dataset.multi && !event.isComposing && event.keyCode !== 229) {
        event.preventDefault();
        const path = event.target.dataset.path || '';
        const match = /^(.*)\/(\d+)$/.exec(path);
        const list = event.target.closest('.spr-ed-lines');
        if (match && list && list.dataset.list === match[1]) {
          note();
          arrayAt(match[1]).splice(Number(match[2]) + 1, 0, '');
          edit.group = '';
          rerender({ focus: `${match[1]}/${Number(match[2]) + 1}` });
        }
      }
    });

    host.setEditor({
      get editing() { return edit.key; },
      renderTable,
      canLeave,
      onShow() { void loadDocs(false); }
    });
    renderSlot();
    if (!panel.hidden) void loadDocs(false);
  }

  root.GSStartupProcedureEdit = Object.freeze({
    attach,
    calc: Object.freeze({ normalizeDoc, originalContent, validate, diffDocs, changeList, countText, diffHtml, textDiffHtml, stepLines, sectionLines }) // 계산 확인용(테스트)
  });
  // 보기 화면이 먼저 준비됐으면 바로 연결(아니면 보기 화면이 준비될 때 attach를 부른다)
  if (root.GSStartupProcedure?.host) attach(root.GSStartupProcedure.host);
})(typeof globalThis === 'object' ? globalThis : this);
