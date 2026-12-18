/* PROCEDURE_EDIT_V1: 효율팀 > 기동/정지 > 절차서 — 내용 수정 · 수정 이력 · 바뀐 부분 비교 · 되돌리기 (2026-12-18)
   - 서버 /api/startup-procedures: 탭(cold · hot · shutdown · upset)마다 버전. 저장할 때마다 새 버전(내용 전체 · 누가 · 언제 · 수정 사유 · 바뀐 단계).
     버전 0 = 원본 데이터 파일(엑셀 · 번역). 되돌리기도 새 버전으로 저장되어 이력에 남는다.
   - 로그인 직원 누구나 PC에서 수정, 저장하면 바로 모두에게 반영(12-18 사용자 결정). 휴대폰은 보기만(저장본 내용은 휴대폰에도 보임).
   - [✎ 수정] → 표가 원본 엑셀 시트처럼 바뀐다(EXCEL_EDIT_V3, 12-18 사용자 요청 "엑셀 시트에서 입력하는 것처럼"): 한 줄 = 한 행, 칸을 눌러 바로 입력,
     Enter 아래 칸 · Tab 오른쪽 칸 · Alt+Enter 칸 안 줄바꿈 · 더블클릭/F2 이어서 고치기 · Delete 지우기 · Ctrl+C/V(엑셀과 주고받기) · 오른쪽 클릭 행 넣기·지우기.
     아래 막대 [↶ 되돌리기][↷ 다시 하기](Ctrl+Z · Ctrl+Y) [취소] [저장…](Ctrl+S)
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
  /* 줄 비교: 지운 줄 · 새 줄 · 고친 줄(같은 이름표 + 비슷한 글끼리 짝 → 낱말 비교) · 자리 옮긴 줄 · 번호만 바뀐 줄.
     줄을 넣거나 지우면 아래 번호가 다시 매겨지므로, 번호(1)·⑴)만 다른 줄은 같은 줄로 맞춘다. */
  const looseLine = text => { const marker = markerOf(text); return marker && marker.n ? `${marker.kind}#${String(text).slice(marker.length)}` : String(text ?? ''); };
  const bodyOf = text => { const marker = markerOf(text); return String(text ?? '').slice(marker ? marker.length : 0); };
  function similarity(x, y) {
    const a = (bodyOf(x).match(TOKEN) || []).filter(token => token.trim());
    const b = (bodyOf(y).match(TOKEN) || []).filter(token => token.trim());
    if (!a.length || !b.length) return 0;
    const same = lcsOps(a, b, (p, q) => p === q).filter(op => op.op === 'eq').length;
    return (2 * same) / (a.length + b.length);
  }
  function lineDiff(before, after) {
    const key = item => `${item.label}\u0000${looseLine(item.text)}`;
    const out = [];
    let dels = [], inss = [];
    const flush = () => {
      const pairOf = new Map(); // 새 줄 자리 → 짝지은 지운 줄
      const single = dels.length === 1 && inss.length === 1; // 한 줄을 통째로 고쳐 쓴 것
      dels.forEach(del => {
        let best = -1, score = single ? -1 : 0.34; // 여러 줄이 바뀐 곳은 낱말이 1/3 넘게 같은 줄끼리만 '고친 줄'
        inss.forEach((ins, i) => {
          if (pairOf.has(i) || ins.label !== del.label) return;
          const value = similarity(del.text, ins.text);
          if (value > score) { score = value; best = i; }
        });
        if (best >= 0) pairOf.set(best, del);
        else out.push({ op: 'del', label: del.label, text: del.text });
      });
      inss.forEach((ins, i) => out.push(pairOf.has(i) ? { op: 'mod', label: ins.label, before: pairOf.get(i).text, after: ins.text } : { op: 'ins', label: ins.label, text: ins.text }));
      dels = []; inss = [];
    };
    for (const op of lcsOps(before, after, (x, y) => key(x) === key(y))) {
      if (op.op === 'eq') {
        flush();
        if (before[op.a].text !== after[op.b].text) out.push({ op: 'mod', label: after[op.b].label, before: before[op.a].text, after: after[op.b].text, renumbered: true });
      } else if (op.op === 'del') dels.push(before[op.a]);
      else inss.push(after[op.b]);
    }
    flush();
    // 같은 글이 한쪽에서 지워지고 다른 쪽에 생겼으면 = 자리만 옮김 → 새 자리에 한 번만
    const moved = new Set();
    out.forEach((entry, index) => {
      if (entry.op !== 'del') return;
      const target = out.findIndex((other, j) => other.op === 'ins' && !moved.has(j) && other.label === entry.label && looseLine(other.text) === looseLine(entry.text));
      if (target >= 0) { moved.add(target); moved.add(index); out[target] = { op: 'move', label: entry.label, text: out[target].text }; }
    });
    const lines = out.filter((entry, index) => !(moved.has(index) && entry.op === 'del'));
    // 번호만 바뀐 줄이 3줄 이상이면(줄을 넣거나 지워서 다시 매김) 한 줄로 줄여서 알린다
    const renumbered = lines.filter(entry => entry.renumbered);
    if (renumbered.length < 3) return lines.map(({ renumbered: _, ...entry }) => entry);
    const first = markerOf(renumbered[0].after), last = markerOf(renumbered[renumbered.length - 1].after);
    const range = first && last ? ` (${prefixFor(first, first.n)} ~ ${prefixFor(last, last.n)})` : '';
    return [...lines.filter(entry => !entry.renumbered), { op: 'renum', label: '번호', text: `줄을 넣거나 지워서 번호만 다시 매긴 줄 ${renumbered.length}개${range}` }];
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
          : entry.op === 'ins' ? `<ins>${escape(entry.text)}</ins>` : entry.op === 'move' ? `<span class="spr-diff-moved">자리 옮김</span>${escape(entry.text)}`
          : entry.op === 'renum' ? `<span class="spr-diff-renum">${escape(entry.text)}</span>` : `<del>${escape(entry.text)}</del>`}</dd></div>`).join('')}</dl>` : '<p class="spr-diff-move">내용은 같고 순서만 바뀌었습니다.</p>'}
      </article>`).join('');
  }

  /* ---------------- 줄 머리 번호(비교용): '1) ' · '⑴ ' · '- ' · '→ ' · '· ' ----------------
     줄을 넣거나 지워서 아래 번호만 다시 매긴 줄은 저장 창 비교에서 한 줄로 줄여 알린다(lineDiff). */
  const CIRCLED = '⑴⑵⑶⑷⑸⑹⑺⑻⑼⑽⑾⑿⒀⒁⒂⒃⒄⒅⒆⒇';
  function markerOf(text) {
    const value = String(text ?? '');
    let m = /^(\d{1,3})(\)[ \t]?)/.exec(value);
    if (m) return { kind: 'num', n: Number(m[1]), tail: m[2], length: m[0].length };
    m = /^([\u2474-\u2487])([ \t]?)/.exec(value);
    if (m) return { kind: 'circ', n: CIRCLED.indexOf(m[1]) + 1, tail: m[2], length: m[0].length };
    m = /^(-|→|·)([ \t]?)/.exec(value);
    if (m) return { kind: m[1], n: 0, tail: m[2], length: m[0].length };
    return null;
  }
  const prefixFor = (marker, n) => !marker ? '' : marker.kind === 'num' ? `${n})` : marker.kind === 'circ' ? CIRCLED[Math.max(1, Math.min(n, CIRCLED.length)) - 1] : marker.kind;

  /* ---------------- 엑셀처럼 고치기(EXCEL_EDIT_V3, 12-18 사용자 요청 "엑셀 시트에서 입력하는 것처럼") : 내용 ↔ 표 칸 ----------------
     원본 엑셀 시트와 같은 모양: 한 줄 = 한 행, 단계 하나 = 여러 행, 칸 하나 = 글 한 덩어리(Alt+Enter로 칸 안 줄바꿈).
     엑셀 절차(cold · hot · shutdown): [시간(분) | 주요 운전 절차 | 운전 데이터 | 수치 | 점검 및 조작 사항]
       - 시간 칸에 숫자(또는 '시작 전')가 있는 행부터 새 단계. 단계 첫 행의 절차 칸 = '번호. 이름'(예: 1. Draft System 사전점검), 그 아래 행 = 절차 아래 줄.
       - 점검 칸: ※로 시작 → 노란 주의 상자 / 앞에 빈칸 → 바로 위 항목(상자)의 아래 줄 / 그 밖 → 점검 항목. 표는 잠긴 칸 하나(여기서는 고치지 않음).
     비정상 운전: [번호 | 구분(첫 행 제목 · 둘째 행 영문) | 증상(첫 행 안내 문장 · 다음 행부터 증상) | 조치 사항]
       - 번호 칸에 글이 있는 행부터 새 항목. 본문 항목(6.1 일반 사항 등)은 증상 칸에 본문: '• ' 목록 · '■ ' 소제목(영문은 괄호) · '▶ ' 상자 제목(그 아래 '• '는 상자 목록). 본문 항목의 조치 칸은 잠김.
     행 메모(m): id(단계·항목 첫 행 — 버전 사이 같은 단계를 찾는 데 씀, 시간 칸을 비워도 단계는 그대로), table(잠긴 표), kind·group·body(비정상 운전).
     단계(항목)마다 맨 아래에 빈 행 하나를 둔다(엑셀의 단계 사이 빈 줄 — 새 줄을 쓰는 자리). 빈 행은 저장할 때 빠진다. */
  const PRE_WORD = '시작 전';
  const SUB_INDENT = '   ';
  const PROC_COLS = Object.freeze([
    { key: 'time', label: '시간(분)' }, { key: 'proc', label: '주요 운전 절차' }, { key: 'dname', label: '운전 데이터 (참고)' },
    { key: 'dval', label: '수치' }, { key: 'check', label: '점검 및 조작 사항' }
  ]);
  const UPSET_COLS = Object.freeze([{ key: 'no', label: '번호' }, { key: 'title', label: '구분' }, { key: 'sym', label: '증상' }, { key: 'act', label: '조치 사항' }]);
  const NOTE_COLS = Object.freeze([{ key: 'note', label: '맨 아래 Note' }]);
  const UPSET_NOTE_COLS = Object.freeze([{ key: 'note', label: '번역 메모' }]);
  const colsFor = (key, sheet = 'main') => sheet === 'notes' ? (key === 'upset' ? UPSET_NOTE_COLS : NOTE_COLS) : key === 'upset' ? UPSET_COLS : PROC_COLS;
  const cellText = (row, c) => String(row?.c?.[c] ?? '');
  const blankRow = width => ({ c: Array.from({ length: width }, () => ''), m: {} });
  const isBlankRow = row => !row.m.id && !row.m.table && row.c.every(cell => !String(cell ?? '').trim());
  const opensBlock = row => Boolean(row.m.id) || Boolean(cellText(row, 0).trim());
  /* 행 → 묶음(단계·항목): 저장 계산과 화면 그리기가 같은 규칙을 쓴다. 첫 묶음 앞에 글이 있는 행이 있으면 그 행부터 묶음(시간 없는 단계). */
  function blocksOf(rows) {
    const blocks = [];
    let current = null;
    rows.forEach((row, r) => {
      if (opensBlock(row) || (!current && !isBlankRow(row))) { current = { start: r, end: r }; blocks.push(current); }
      else if (current) current.end = r;
    });
    return blocks;
  }
  /* 엑셀 절차 → 행 */
  function procToRows(doc) {
    const rows = [];
    for (const step of doc.steps) {
      const proc = [step.no ? `${step.no}. ${step.name}` : step.name, ...(step.sub || [])];
      const data = step.data || [];
      const check = [];
      for (const block of step.blocks || []) {
        if (block.k === 'table') { check.push({ table: block }); continue; }
        check.push({ text: block.t });
        (block.s || []).forEach(line => check.push({ text: SUB_INDENT + line }));
      }
      const count = Math.max(proc.length, data.length, check.length) + 1;
      for (let i = 0; i < count; i += 1) {
        const time = i ? '' : step.pre ? PRE_WORD : Number.isInteger(step.min) ? String(step.min) : '';
        const m = i ? {} : { id: step.id };
        if (check[i]?.table) m.table = clone(check[i].table);
        rows.push({ c: [time, proc[i] ?? '', data[i]?.[0] ?? '', data[i]?.[1] ?? '', check[i]?.text ?? ''], m });
      }
    }
    return rows;
  }
  /* 시간 칸: 숫자(-420 · +30 · 30분) · '시작 전' · 빈칸. 그 밖은 잘못된 칸 */
  function readTime(text) {
    const value = String(text ?? '').trim().replace(/\u2212/g, '-');
    if (!value) return { min: null };
    if (/^시작\s*전$/.test(value)) return { pre: true, min: null };
    const m = /^([+-]?\d{1,6})\s*(?:분)?$/.exec(value);
    return m ? { min: Number(m[1]) } : { bad: true };
  }
  const STEP_NAME = /^(\d{1,3}(?:-\d{1,2})?)\.(?:\s+|$)([\s\S]*)$/;
  /* 행 → 엑셀 절차. starts[i] = i번째 단계의 첫 행, invalid = 잘못된 시간 칸 */
  function rowsToProc(rows, makeId) {
    const steps = [], starts = [], invalid = [];
    for (const { start, end } of blocksOf(rows)) {
      const first = rows[start];
      const time = readTime(cellText(first, 0));
      if (time.bad) invalid.push({ r: start, c: 0 });
      const head = cellText(first, 1).trim();
      const named = STEP_NAME.exec(head);
      const step = { id: first.m.id || makeId(), min: time.pre ? null : time.min ?? null, no: named ? named[1] : '', name: named ? named[2].trim() : head, sub: [], data: [], blocks: [] };
      if (time.pre) step.pre = true;
      let last = null;
      for (let r = start; r <= end; r += 1) {
        const row = rows[r];
        if (r > start && cellText(row, 1).trim()) step.sub.push(cellText(row, 1).trim());
        const name = cellText(row, 2).trim(), value = cellText(row, 3).trim();
        if (name || value) step.data.push(value ? [name, value] : [name]);
        if (row.m.table) { step.blocks.push(clone(row.m.table)); last = null; }
        const text = cellText(row, 4).replace(/\r\n?/g, '\n');
        if (!text.trim()) continue;
        if (/^\s/.test(text) && last) { (last.s || (last.s = [])).push(text.trim()); continue; }
        const t = text.trim();
        last = { k: t.startsWith('※') ? 'note' : 'item', t };
        step.blocks.push(last);
      }
      if (!step.sub.length) delete step.sub;
      if (!step.data.length) delete step.data;
      steps.push(step); starts.push(start);
    }
    return { content: { steps }, starts, invalid };
  }
  /* 비정상 운전 본문 ↔ 줄 */
  function bodyLines(body) {
    const out = [];
    for (const block of body || []) {
      if (block.k === 'p') out.push(block.t);
      else if (block.k === 'ul') block.items.forEach(item => out.push(`• ${item}`));
      else if (block.k === 'h') out.push(`■ ${block.t}${block.en ? ` (${block.en})` : ''}`);
      else if (block.k === 'lists') block.lists.forEach(list => { out.push(`▶ ${list.head}`); list.items.forEach(item => out.push(`• ${item}`)); });
    }
    return out;
  }
  function readBody(lines) {
    const body = [];
    let last = null, box = null, m;
    for (const raw of lines) {
      const text = String(raw ?? '').trim();
      if (!text) continue;
      if ((m = /^▶\s*([\s\S]*)$/.exec(text))) {
        if (!last || last.k !== 'lists' || !box) { last = { k: 'lists', lists: [] }; body.push(last); }
        box = { head: m[1].trim(), items: [] };
        last.lists.push(box);
      } else if ((m = /^[•·]\s*([\s\S]*)$/.exec(text))) {
        if (box) box.items.push(m[1].trim());
        else {
          if (!last || last.k !== 'ul') { last = { k: 'ul', items: [] }; body.push(last); }
          last.items.push(m[1].trim());
        }
      } else if ((m = /^■\s*([\s\S]*?)\s*(?:\(([^()]*)\))?$/.exec(text))) {
        last = { k: 'h', t: m[1].trim(), ...(m[2] && m[2].trim() ? { en: m[2].trim() } : {}) }; body.push(last); box = null;
      } else { last = { k: 'p', t: text }; body.push(last); box = null; }
    }
    return body;
  }
  /* 비정상 운전 → 행 */
  function upsetToRows(doc) {
    const rows = [];
    for (const section of doc.sections) {
      const kind = section.symptoms || !section.body?.length ? 'sym' : 'body';
      const titles = [section.title, section.en || ''];
      const left = kind === 'sym' ? [section.symptoms?.head || '', ...(section.symptoms?.items || [])] : bodyLines(section.body);
      const right = kind === 'sym' ? section.actions || [] : [];
      if (kind === 'sym' && !section.symptoms) left.length = 0;
      const count = Math.max(2, left.length, right.length) + 1;
      for (let i = 0; i < count; i += 1) {
        const m = i ? {} : { id: section.id, kind, ...(section.group ? { group: true } : {}), ...(kind === 'sym' && section.body?.length ? { body: clone(section.body) } : {}) };
        rows.push({ c: [i ? '' : section.no || '', titles[i] ?? '', left[i] ?? '', right[i] ?? ''], m });
      }
    }
    return rows;
  }
  const unbullet = text => String(text ?? '').replace(/^\s*[•·]\s*/, '').trim();
  /* 행 → 비정상 운전 */
  function rowsToUpset(rows, makeId) {
    const sections = [], starts = [];
    for (const { start, end } of blocksOf(rows)) {
      const first = rows[start];
      const part = c => rows.slice(start, end + 1).map(row => cellText(row, c));
      const titles = part(1), left = part(2), right = part(3);
      const en = titles.slice(1).map(text => text.trim()).filter(Boolean).join(' ');
      const section = { id: first.m.id || makeId(), no: cellText(first, 0).trim(), title: titles[0].trim() };
      if (en) section.en = en;
      if (first.m.group) section.group = true;
      if (first.m.kind === 'body') {
        const body = readBody(left);
        if (body.length) section.body = body;
      } else {
        if (first.m.body?.length) section.body = clone(first.m.body);
        const head = left[0].trim();
        const items = left.slice(1).map(unbullet).filter(Boolean);
        const actions = right.map(unbullet).filter(Boolean);
        if (head || items.length || actions.length) { section.symptoms = { head, items }; section.actions = actions; }
      }
      sections.push(section); starts.push(start);
    }
    return { content: { sections }, starts, invalid: [] };
  }
  /* 맨 아래 Note · 번역 메모: 한 행 = 한 줄 */
  const listToRows = list => [...(list || []).map(text => ({ c: [text], m: {} })), blankRow(1)];
  const rowsToList = rows => rows.map(row => cellText(row, 0).trim()).filter(Boolean);
  function docToSheets(key, doc) {
    return key === 'upset' ? { main: upsetToRows(doc), notes: listToRows(doc.notes) } : { main: procToRows(doc), notes: listToRows(doc.note) };
  }
  function sheetsToDoc(key, sheets, makeId) {
    if (key === 'upset') {
      const result = rowsToUpset(sheets.main, makeId);
      return { ...result, content: { notes: rowsToList(sheets.notes), sections: result.content.sections } };
    }
    const result = rowsToProc(sheets.main, makeId);
    return { ...result, content: { note: rowsToList(sheets.notes), steps: result.content.steps } };
  }
  /* 엑셀 클립보드(탭 · 줄바꿈, 칸 안에 줄바꿈·탭·따옴표가 있으면 "…") */
  function toTsv(matrix) {
    return matrix.map(row => row.map(cell => {
      const text = String(cell ?? '');
      return /[\t\n\r"]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    }).join('\t')).join('\r\n');
  }
  function fromTsv(text) {
    const source = String(text ?? '').replace(/\r\n?/g, '\n');
    const rows = [];
    let row = [], cell = '', quoted = false, fresh = true;
    for (let i = 0; i < source.length; i += 1) {
      const ch = source[i];
      if (quoted) {
        if (ch === '"') { if (source[i + 1] === '"') { cell += '"'; i += 1; } else quoted = false; }
        else cell += ch;
        continue;
      }
      if (ch === '"' && fresh) { quoted = true; fresh = false; continue; }
      if (ch === '\t') { row.push(cell); cell = ''; fresh = true; continue; }
      if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; fresh = true; continue; }
      cell += ch; fresh = false;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows;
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
    const edit = { key: null, baseRevision: 0, base: null, rows: [], noteRows: [], past: [], future: [], message: '' };
    let idSeq = 0;
    function makeId() {
      const used = new Set(edit.rows.map(row => row.m.id).filter(Boolean));
      let id = '';
      do { idSeq += 1; id = `${edit.key}-n${Date.now().toString(36)}${idSeq.toString(36)}`; } while (used.has(id));
      return id;
    }
    const sheetsNow = () => ({ main: edit.rows, notes: edit.noteRows });
    // 표 → 내용(정리 전): 새 단계 id는 부를 때마다 새로 만든다(저장할 때 한 번만 쓰므로 괜찮음)
    const draftResult = () => sheetsToDoc(edit.key, sheetsNow(), makeId);
    const draftNow = () => normalizeDoc(edit.key, draftResult().content);
    const isDirty = () => {
      if (!edit.key) return false;
      const result = draftResult();
      return result.invalid.length > 0 || JSON.stringify(normalizeDoc(edit.key, result.content)) !== JSON.stringify(edit.base);
    };

    /* ---------------- 엑셀처럼 표(EXCEL_EDIT_V3) ---------------- */
    const cur = { sheet: 'main', r: 0, c: 0, ar: 0, ac: 0, editing: false, mode: '', original: '' };
    const rowsOf = sheet => sheet === 'notes' ? edit.noteRows : edit.rows;
    const colsOf = sheet => colsFor(edit.key, sheet);
    const tableOf = sheet => sheet === 'notes' ? $('[data-spr-foot] table[data-xl="notes"]') : $('[data-spr-table]');
    const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
    const range = () => ({ r1: Math.min(cur.r, cur.ar), r2: Math.max(cur.r, cur.ar), c1: Math.min(cur.c, cur.ac), c2: Math.max(cur.c, cur.ac) });
    const cellAt = (sheet, r, c) => tableOf(sheet)?.tBodies[0]?.rows[r]?.cells[c + 1] || null;
    const blockAt = (rows, r) => blocksOf(rows).find(block => r >= block.start && r <= block.end) || null;
    // 잠긴 칸: 표(엑셀 절차의 점검 칸) · 본문 항목의 조치 칸(비정상 운전)
    function isLocked(sheet, r, c) {
      if (sheet !== 'main') return false;
      const row = edit.rows[r];
      if (!row) return true;
      if (edit.key !== 'upset') return c === 4 && Boolean(row.m.table);
      if (c !== 3) return false;
      const block = blockAt(edit.rows, r);
      return Boolean(block) && edit.rows[block.start].m.kind === 'body';
    }
    // 묶음(단계·항목)마다 맨 아래 빈 행 하나 — 새 줄을 쓰는 자리(엑셀의 단계 사이 빈 줄)
    function tidy() {
      const rows = edit.rows, width = colsOf('main').length;
      const blocks = blocksOf(rows);
      for (let i = blocks.length - 1; i >= 0; i -= 1) {
        const end = blocks[i].end;
        if (!isBlankRow(rows[end])) rows.splice(end + 1, 0, blankRow(width));
      }
      if (!rows.length) rows.push(blankRow(width));
      if (!edit.noteRows.length || !isBlankRow(edit.noteRows[edit.noteRows.length - 1])) edit.noteRows.push(blankRow(1));
    }

    // 되돌리기: 바꾸기 직전 표와 고른 칸을 쌓는다(엑셀처럼 칸 하나 고칠 때마다 한 단계)
    const snapshot = () => JSON.stringify({ rows: edit.rows, notes: edit.noteRows, sel: { sheet: cur.sheet, r: cur.r, c: cur.c } });
    function note() {
      edit.past.push(snapshot());
      if (edit.past.length > 100) edit.past.shift();
      edit.future = [];
    }
    function restore(text) {
      const saved = JSON.parse(text);
      edit.rows = saved.rows; edit.noteRows = saved.notes;
      cur.sheet = saved.sel.sheet; cur.r = cur.ar = saved.sel.r; cur.c = cur.ac = saved.sel.c;
      clampSelection();
      renderSheets(); scheduleBar(); focusInput();
    }
    function undo() {
      closeMenu();
      if (cur.editing) commitEdit();
      if (!edit.past.length) return;
      edit.future.push(snapshot());
      restore(edit.past.pop());
    }
    function redo() {
      closeMenu();
      if (cur.editing) commitEdit();
      if (!edit.future.length) return;
      edit.past.push(snapshot());
      restore(edit.future.pop());
    }
    /* 내용 바꾸기(한 번 = 되돌리기 한 단계). mutate()가 { sheet, row, c, row2, c2 }를 돌려주면 그 칸(범위)을 고른다(행은 행 객체). */
    function change(mutate) {
      note();
      const rows = rowsOf(cur.sheet);
      const keep = { row: rows[cur.r], anchor: rows[cur.ar] };
      const target = mutate() || null;
      tidy();
      if (target) {
        cur.sheet = target.sheet || cur.sheet;
        const now = rowsOf(cur.sheet);
        cur.r = Math.max(0, now.indexOf(target.row)); cur.c = target.c ?? cur.c;
        cur.ar = target.row2 ? Math.max(0, now.indexOf(target.row2)) : cur.r; cur.ac = target.c2 ?? cur.c;
      } else {
        const now = rowsOf(cur.sheet);
        const r = now.indexOf(keep.row), a = now.indexOf(keep.anchor);
        if (r >= 0) cur.r = r;
        if (a >= 0) cur.ar = a;
      }
      clampSelection();
      renderSheets();
      scheduleBar();
    }
    function clampSelection() {
      if (!rowsOf(cur.sheet).length) cur.sheet = 'main';
      const last = rowsOf(cur.sheet).length - 1, width = colsOf(cur.sheet).length - 1;
      cur.r = clamp(cur.r, 0, last); cur.ar = clamp(cur.ar, 0, last);
      cur.c = clamp(cur.c, 0, width); cur.ac = clamp(cur.ac, 0, width);
    }

    /* 그리기 */
    function cellHtml(sheet, rows, r, c, info) {
      const text = cellText(rows[r], c);
      const classes = [];
      let ph = '', html = escape(text);
      if (sheet === 'main' && edit.key !== 'upset') {
        if (c === 0) { classes.push('is-time'); if (info.first) classes.push('is-key'); if (info.badTime) classes.push('is-invalid'); }
        else if (c === 1) { if (info.first) { classes.push('is-key'); ph = '번호. 단계 이름'; } else if (text.trim()) classes.push('is-sub'); }
        else if (c === 3) classes.push('is-val');
        else if (c === 4) {
          const table = rows[r].m.table;
          if (table) {
            classes.push('is-locked', 'is-table');
            html = `<span class="spr-xl-tag">표</span>${escape(table.cap || '표')}<small>표는 이 화면에서 고치지 않습니다 · 행을 지우면 표도 지워집니다</small>`;
          } else if (text.trim().startsWith('※')) classes.push('is-note');
          else if (/^\s/.test(text) && text.trim()) classes.push('is-indent');
        }
      } else if (sheet === 'main') {
        if (c === 0) { classes.push('is-no'); if (info.first) classes.push('is-key'); }
        else if (c === 1) { if (info.first) { classes.push('is-key'); ph = '제목'; } else if (info.offset === 1) { classes.push('is-en'); ph = '영문 제목'; } }
        else if (c === 2) {
          const value = text.trim();
          if (info.kind === 'sym') { if (info.offset === 0) { classes.push('is-lead'); ph = '증상 앞 안내 문장(없어도 됨)'; } else if (value) classes.push('is-bullet'); }
          else if (value.startsWith('■')) classes.push('is-h');
          else if (value.startsWith('▶')) classes.push('is-box');
        } else if (c === 3) {
          if (info.kind === 'body') { classes.push('is-locked'); if (info.offset === 0) ph = '본문 항목은 증상 칸에 씁니다'; }
          else if (text.trim()) classes.push('is-bullet');
        }
      }
      return `<td${classes.length ? ` class="${classes.join(' ')}"` : ''}${ph ? ` data-ph="${escape(ph)}"` : ''}>${html}</td>`;
    }
    function renderSheet(sheet) {
      const table = tableOf(sheet);
      if (!table) return;
      const rows = rowsOf(sheet), cols = colsOf(sheet);
      const blocks = sheet === 'main' ? blocksOf(rows) : [];
      const owner = new Array(rows.length).fill(-1);
      blocks.forEach((block, index) => { for (let r = block.start; r <= block.end; r += 1) owner[r] = index; });
      const bad = new Set(sheet === 'main' && edit.key !== 'upset' ? draftResult().invalid.map(item => item.r) : []);
      const body = rows.map((row, r) => {
        const index = owner[r], block = blocks[index];
        const info = { first: Boolean(block) && block.start === r, offset: block ? r - block.start : -1, kind: block ? rows[block.start].m.kind || 'sym' : '', badTime: bad.has(r) };
        const attrs = info.first ? ` id="spr-${edit.key}-${index}" class="is-start${index === 0 ? ' is-top' : ''}"` : '';
        return `<tr${attrs}><th scope="row" class="spr-xl-rn">${r + 1}</th>${cols.map((col, c) => cellHtml(sheet, rows, r, c, info)).join('')}</tr>`;
      }).join('');
      table.innerHTML = `<colgroup><col class="spr-xl-col-rn">${cols.map(col => `<col class="spr-xl-col-${col.key}">`).join('')}</colgroup>
        <thead><tr><th scope="col" class="spr-xl-corner" title="표 전체 고르기"><span class="spr-sr-only">행 번호</span></th>${cols.map(col => `<th scope="col">${escape(col.label)}</th>`).join('')}</tr></thead>
        <tbody>${body}</tbody>`;
    }
    function renderSheets() {
      renderSheet('main');
      renderSheet('notes');
      painted = [];
      paint();
    }
    let painted = [];
    function paint() {
      painted.forEach(element => element.classList.remove('is-sel', 'is-active', 'is-hl'));
      painted = [];
      const table = tableOf(cur.sheet);
      if (!edit.key || !table) { input.hidden = true; return; }
      const { r1, r2, c1, c2 } = range();
      const body = table.tBodies[0];
      for (let r = r1; r <= r2; r += 1) {
        const row = body?.rows[r];
        if (!row) continue;
        row.cells[0].classList.add('is-hl'); painted.push(row.cells[0]);
        if (r1 === r2 && c1 === c2) continue;
        for (let c = c1; c <= c2; c += 1) { const cell = row.cells[c + 1]; if (cell) { cell.classList.add('is-sel'); painted.push(cell); } }
      }
      const head = table.tHead?.rows[0];
      for (let c = c1; c <= c2; c += 1) { const th = head?.cells[c + 1]; if (th) { th.classList.add('is-hl'); painted.push(th); } }
      const active = cellAt(cur.sheet, cur.r, cur.c);
      if (active) { active.classList.add('is-active'); painted.push(active); }
      placeInput();
    }

    /* 칸 글쓰기 상자: 고른 칸 위에 늘 있는 보이지 않는 글상자(키보드·한글 입력·복사·붙여넣기를 받음).
       글자를 치면(한글 조합 시작 포함) 그 칸을 새 글로 바꾸며 고치기, 더블클릭·F2는 있던 글에 이어서 고치기 — 엑셀과 같다. */
    const input = document.createElement('textarea');
    input.className = 'spr-xl-input';
    input.rows = 1; input.spellcheck = false; input.wrap = 'soft';
    input.setAttribute('autocomplete', 'off'); input.setAttribute('aria-label', '고른 칸');
    input.hidden = true;
    function placeInput() {
      const main = $('.spr-main');
      const cell = cellAt(cur.sheet, cur.r, cur.c);
      if (!edit.key || !main || !cell) { input.hidden = true; return; }
      if (input.parentElement !== main) main.appendChild(input);
      input.hidden = false;
      const box = main.getBoundingClientRect(), rect = cell.getBoundingClientRect();
      input.style.left = `${rect.left - box.left}px`;
      input.style.top = `${rect.top - box.top}px`;
      input.style.width = `${rect.width}px`;
      input.style.height = `${rect.height}px`;
      if (cur.editing) grow(rect.height);
    }
    function grow(min = cellAt(cur.sheet, cur.r, cur.c)?.getBoundingClientRect().height || 24) {
      input.style.height = 'auto';
      input.style.height = `${Math.max(min, input.scrollHeight + 2)}px`;
    }
    const focusInput = () => { if (edit.key && document.activeElement !== input) input.focus({ preventScroll: true }); };
    // 고른 칸이 보이게(위 고정 머리글 · 아래 수정 막대에 가리지 않게)
    function reveal() {
      const cell = cellAt(cur.sheet, cur.r, cur.c);
      if (!cell) return;
      const view = panel.getBoundingClientRect(), rect = cell.getBoundingClientRect();
      const head = cur.sheet === 'main' ? tableOf('main')?.tHead?.getBoundingClientRect().height || 0 : 0;
      const top = Math.max(view.top, 0) + head + 4;
      const bottom = Math.min(view.bottom, root.innerHeight) - (bar.hidden ? 0 : bar.getBoundingClientRect().height + 16);
      if (rect.top < top) panel.scrollTop -= top - rect.top;
      else if (rect.bottom > bottom) panel.scrollTop += Math.min(rect.bottom - bottom, rect.top - top);
      placeInput();
    }
    function select(sheet, r, c, { extend = false, keepFocus = false } = {}) {
      if (cur.editing) commitEdit();
      if (sheet !== cur.sheet) extend = false;
      cur.sheet = sheet;
      const rows = rowsOf(sheet), width = colsOf(sheet).length;
      cur.r = clamp(r, 0, rows.length - 1); cur.c = clamp(c, 0, width - 1);
      if (!extend) { cur.ar = cur.r; cur.ac = cur.c; }
      paint(); reveal();
      if (!keepFocus) focusInput();
    }
    function move(dr, dc, { extend = false, wrap = false } = {}) {
      const rows = rowsOf(cur.sheet), width = colsOf(cur.sheet).length;
      let r = cur.r + dr, c = cur.c + dc;
      if (wrap && c >= width) { c = 0; r += 1; }
      if (wrap && c < 0) { c = width - 1; r -= 1; }
      if (!extend && r >= rows.length && cur.sheet === 'main') return select('notes', 0, 0);
      if (!extend && r < 0 && cur.sheet === 'notes') return select('main', edit.rows.length - 1, edit.key === 'upset' ? 2 : 4);
      select(cur.sheet, r, c, { extend });
    }
    function selectRows(sheet, r1, r2) {
      select(sheet, r2, colsOf(sheet).length - 1);
      cur.ar = clamp(r1, 0, rowsOf(sheet).length - 1); cur.ac = 0;
      paint();
    }
    // 열 전체 · 표 전체 고르기(화면은 움직이지 않음)
    function selectBox(sheet, r1, c1, r2, c2) {
      if (cur.editing) commitEdit();
      cur.sheet = sheet;
      const last = rowsOf(sheet).length - 1, width = colsOf(sheet).length - 1;
      cur.ar = clamp(r1, 0, last); cur.ac = clamp(c1, 0, width);
      cur.r = clamp(r2, 0, last); cur.c = clamp(c2, 0, width);
      paint(); focusInput();
    }

    /* 고치기 시작 · 끝 */
    let noticeTimer = 0;
    function cellNotice(text) {
      barNotice = text; renderBar();
      root.clearTimeout(noticeTimer);
      noticeTimer = root.setTimeout(() => { if (barNotice === text) { barNotice = ''; renderBar(); } }, 4000);
    }
    const lockedText = () => edit.key === 'upset' ? '본문 항목(6.1 일반 사항 등)은 증상 칸에 씁니다. 조치 칸은 비워 둡니다.' : '표는 이 화면에서 고치지 않습니다. 행을 지우면 표도 지워집니다.';
    function beginEdit(mode, { keep = false, value = null } = {}) {
      const row = rowsOf(cur.sheet)[cur.r];
      if (!row) return false;
      if (isLocked(cur.sheet, cur.r, cur.c)) { cellNotice(lockedText()); return false; }
      cur.editing = true; cur.mode = mode;
      cur.original = cellText(row, cur.c);
      cur.ar = cur.r; cur.ac = cur.c;
      if (!keep) input.value = value ?? cur.original;
      input.classList.add('is-editing');
      paint();
      if (mode === 'edit' && !keep) { const end = input.value.length; input.setSelectionRange(end, end); }
      reveal();
      return true;
    }
    function commitEdit() {
      if (!cur.editing) return false;
      const value = input.value.replace(/\r\n?/g, '\n');
      cur.editing = false; cur.mode = '';
      input.classList.remove('is-editing');
      input.value = '';
      if (value === cur.original) { paint(); return true; }
      const sheet = cur.sheet, r = cur.r, c = cur.c;
      change(() => { rowsOf(sheet)[r].c[c] = value; });
      return true;
    }
    function cancelEdit() {
      if (!cur.editing) return;
      cur.editing = false; cur.mode = '';
      input.classList.remove('is-editing');
      input.value = '';
      paint();
    }
    function insertNewline() {
      const start = input.selectionStart, end = input.selectionEnd;
      input.setRangeText('\n', start, end, 'end');
      grow();
    }

    /* 범위: 지우기 · 복사 · 붙여넣기(엑셀과 서로 주고받기) */
    function rangeValues() {
      const { r1, r2, c1, c2 } = range();
      const rows = rowsOf(cur.sheet);
      const out = [];
      for (let r = r1; r <= r2; r += 1) { const line = []; for (let c = c1; c <= c2; c += 1) line.push(isLocked(cur.sheet, r, c) ? '' : cellText(rows[r], c)); out.push(line); }
      return out;
    }
    function clearRange() {
      const { r1, r2, c1, c2 } = range();
      const sheet = cur.sheet, rows = rowsOf(sheet);
      let any = false;
      for (let r = r1; r <= r2; r += 1) for (let c = c1; c <= c2; c += 1) if (!isLocked(sheet, r, c) && cellText(rows[r], c)) any = true;
      if (!any) return;
      change(() => { for (let r = r1; r <= r2; r += 1) for (let c = c1; c <= c2; c += 1) if (!isLocked(sheet, r, c)) rows[r].c[c] = ''; });
    }
    function pasteText(text) {
      const matrix = fromTsv(text);
      if (!matrix.length) return;
      const sheet = cur.sheet, width = colsOf(sheet).length;
      const { r1, r2, c1, c2 } = range();
      if (matrix.length === 1 && matrix[0].length === 1 && (r2 > r1 || c2 > c1)) {
        const rows = rowsOf(sheet);
        change(() => { for (let r = r1; r <= r2; r += 1) for (let c = c1; c <= c2; c += 1) if (!isLocked(sheet, r, c)) rows[r].c[c] = matrix[0][0]; });
        return;
      }
      const tall = matrix.length, wide = Math.min(width - c1, Math.max(...matrix.map(line => line.length)));
      change(() => {
        const rows = rowsOf(sheet);
        while (rows.length < r1 + tall) rows.push(blankRow(width));
        matrix.forEach((line, i) => line.forEach((value, j) => {
          const c = c1 + j;
          if (c < width && !isLocked(sheet, r1 + i, c)) rows[r1 + i].c[c] = value;
        }));
        return { sheet, row: rows[r1 + tall - 1], c: c1 + Math.max(0, wide - 1), row2: rows[r1], c2: c1 };
      });
    }

    /* 행 넣기 · 지우기 · 단계(항목) 옮기기 */
    const WORD = () => edit.key === 'upset' ? '항목' : '단계';
    function insertRows(where) {
      const { r1, r2 } = range();
      const sheet = cur.sheet, width = colsOf(sheet).length, count = r2 - r1 + 1;
      const at = where === 'above' ? r1 : r2 + 1;
      change(() => {
        const rows = rowsOf(sheet);
        const fresh = Array.from({ length: count }, () => blankRow(width));
        rows.splice(at, 0, ...fresh);
        return { sheet, row: fresh[0], c: cur.c };
      });
    }
    function deleteRows() {
      const { r1, r2 } = range();
      const sheet = cur.sheet, rows = rowsOf(sheet);
      if (sheet === 'main') {
        const blocks = blocksOf(rows);
        const cuts = blocks.some(block => block.start >= r1 && block.start <= r2 && block.end > r2);
        if (cuts && !root.confirm(`고른 행에 ${WORD()}의 첫 행(시간·이름)이 들어 있습니다. 지우면 그 ${WORD()}의 남은 줄은 바로 위 ${WORD()}에 붙습니다. 지울까요?\n(${WORD()}을 통째로 지우려면 오른쪽 클릭 → '이 ${WORD()} 통째로 지우기')`)) return;
      }
      change(() => {
        rows.splice(r1, r2 - r1 + 1);
        if (!rows.length) rows.push(blankRow(colsOf(sheet).length));
        return { sheet, row: rows[Math.min(r1, rows.length - 1)], c: cur.c };
      });
    }
    function moveBlock(direction) {
      const rows = edit.rows, blocks = blocksOf(rows);
      const index = blocks.findIndex(block => cur.r >= block.start && cur.r <= block.end);
      const other = index + direction;
      if (cur.sheet !== 'main' || index < 0 || other < 0 || other >= blocks.length) return;
      const offset = cur.r - blocks[index].start, c = cur.c;
      change(() => {
        const a = blocks[Math.min(index, other)], b = blocks[Math.max(index, other)];
        const upper = rows.slice(a.start, a.end + 1), lower = rows.slice(b.start, b.end + 1);
        rows.splice(a.start, b.end - a.start + 1, ...lower, ...rows.slice(a.end + 1, b.start), ...upper);
        const moved = direction < 0 ? lower : upper;
        return { sheet: 'main', row: moved[Math.min(offset, moved.length - 1)], c };
      });
      flashRows();
    }
    function newBlockBelow() {
      const rows = edit.rows;
      const block = cur.sheet === 'main' ? blockAt(rows, cur.r) : null;
      const at = cur.sheet === 'main' && block ? block.end + 1 : rows.length;
      change(() => {
        const row = blankRow(colsOf('main').length);
        row.m.id = makeId();
        if (edit.key === 'upset') row.m.kind = 'sym';
        rows.splice(at, 0, row);
        return { sheet: 'main', row, c: 0 };
      });
    }
    function deleteBlock() {
      const block = cur.sheet === 'main' ? blockAt(edit.rows, cur.r) : null;
      if (!block) return;
      change(() => {
        edit.rows.splice(block.start, block.end - block.start + 1);
        if (!edit.rows.length) edit.rows.push(blankRow(colsOf('main').length));
        return { sheet: 'main', row: edit.rows[Math.min(block.start, edit.rows.length - 1)], c: cur.c };
      });
    }
    function flashRows() {
      const row = tableOf('main')?.tBodies[0]?.rows[cur.r];
      const block = blockAt(edit.rows, cur.r);
      if (!row || !block) return;
      const body = tableOf('main').tBodies[0];
      for (let r = block.start; r <= block.end; r += 1) { const tr = body.rows[r]; tr.classList.remove('is-flash'); void tr.offsetWidth; tr.classList.add('is-flash'); }
    }

    /* 오른쪽 클릭 메뉴 */
    let menu = null;
    function closeMenu() {
      if (!menu) return;
      document.removeEventListener('mousedown', menu.onDown, true);
      document.removeEventListener('keydown', menu.onKey, true);
      menu.layer.remove();
      menu = null;
    }
    function openMenu(x, y) {
      closeMenu();
      const { r1, r2 } = range();
      const count = r2 - r1 + 1;
      const main = cur.sheet === 'main';
      const blocks = main ? blocksOf(edit.rows) : [];
      const index = blocks.findIndex(block => cur.r >= block.start && cur.r <= block.end);
      const word = WORD();
      const entries = [
        ['above', `위에 행 넣기${count > 1 ? ` (${count}행)` : ''}`], ['below', `아래에 행 넣기${count > 1 ? ` (${count}행)` : ''}`],
        ['delete-rows', `행 지우기${count > 1 ? ` (${count}행)` : ''}`, false, true], ['clear', '내용 지우기 (Delete)'],
        ...(main ? [null, ['new-block', `아래에 새 ${word}`], ['block-up', `이 ${word} 위로 옮기기`, index <= 0], ['block-down', `이 ${word} 아래로 옮기기`, index < 0 || index >= blocks.length - 1],
          ['delete-block', `이 ${word} 통째로 지우기`, index < 0 || blocks.length <= 1, true]] : [])
      ];
      const layer = document.createElement('div');
      layer.className = 'spr spr-ed-menu spr-xl-menu';
      layer.setAttribute('role', 'menu');
      layer.innerHTML = entries.map(entry => entry ? `<button type="button" role="menuitem" data-xl-act="${entry[0]}"${entry[2] ? ' disabled' : ''}${entry[3] ? ' data-danger="1"' : ''}>${escape(entry[1])}</button>` : '<hr>').join('')
        + '<p class="spr-xl-menu-tip">복사 Ctrl+C · 붙여넣기 Ctrl+V (엑셀에서 복사한 것도)</p>';
      document.body.appendChild(layer);
      const width = layer.offsetWidth, height = layer.offsetHeight;
      layer.style.left = `${Math.max(8, Math.min(root.innerWidth - width - 8, x))}px`;
      layer.style.top = `${Math.max(8, y + height > root.innerHeight - 8 ? y - height : y)}px`;
      const onDown = event => { if (!layer.contains(event.target)) closeMenu(); };
      const onKey = event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeMenu(); focusInput(); } };
      document.addEventListener('mousedown', onDown, true);
      document.addEventListener('keydown', onKey, true);
      layer.addEventListener('click', event => {
        const item = event.target.closest('[data-xl-act]');
        if (!item || item.disabled) return;
        closeMenu();
        const act = item.dataset.xlAct;
        if (act === 'above' || act === 'below') insertRows(act);
        else if (act === 'delete-rows') deleteRows();
        else if (act === 'clear') clearRange();
        else if (act === 'new-block') newBlockBelow();
        else if (act === 'block-up') moveBlock(-1);
        else if (act === 'block-down') moveBlock(1);
        else if (act === 'delete-block') deleteBlock();
        focusInput();
      });
      menu = { layer, onDown, onKey };
    }

    /* 수정 화면: 보기 표 자리에 엑셀처럼 표 */
    const hint = document.createElement('div');
    hint.className = 'spr-xl-hint';
    function hintHtml(key) {
      const common = '<b>엑셀처럼 고치기</b> 칸을 누르고 바로 입력 · <kbd>Enter</kbd> 아래 칸 · <kbd>Tab</kbd> 오른쪽 칸 · <kbd>Alt</kbd>+<kbd>Enter</kbd> 칸 안 줄바꿈 · 더블클릭(<kbd>F2</kbd>) 이어서 고치기 · <kbd>Delete</kbd> 지우기 · <kbd>Ctrl</kbd>+<kbd>C</kbd>/<kbd>V</kbd> 복사·붙여넣기(엑셀과 주고받기) · <kbd>Ctrl</kbd>+<kbd>Z</kbd> 되돌리기 · 오른쪽 클릭: 행 넣기·지우기';
      const rules = key === 'upset'
        ? '번호 칸에 번호를 쓰면 새 항목 · 구분: 첫 행 제목, 둘째 행 영문 · 증상: 첫 행 안내 문장, 다음 행부터 증상 · 본문 항목: <code>• </code>목록 <code>■ </code>소제목 <code>▶ </code>상자'
        : '시간 칸에 숫자를 쓰면 그 행부터 새 단계 · 절차 칸 첫 행 <code>1. 이름</code> · 점검 칸: <code>※</code>로 시작하면 노란 주의 상자, 앞에 빈칸을 두면 위 항목의 아래 줄';
      return `<p>${common}</p><p>${rules}</p>`;
    }
    function renderTable() {
      const key = edit.key;
      const table = $('[data-spr-table]');
      const main = $('.spr-main');
      table.classList.add('spr-xl');
      table.dataset.xl = 'main';
      if (key === 'upset') table.dataset.kind = 'upset'; else delete table.dataset.kind;
      hint.innerHTML = hintHtml(key);
      if (hint.parentElement !== main) main.insertBefore(hint, table);
      $('[data-spr-foot]').innerHTML = `<table class="spr-table spr-xl spr-xl-notes" data-xl="notes"></table><p class="spr-xl-source">${escape(host.sourceLabel(key))}</p>`;
      $('[data-spr-empty]').hidden = true;
      $('[data-spr-find-count]').textContent = '';
      renderSheets();
      renderBar();
    }
    function leaveTable() {
      const table = $('[data-spr-table]');
      table.classList.remove('spr-xl');
      delete table.dataset.xl;
      hint.remove();
      input.remove();
      cur.editing = false; input.value = ''; input.classList.remove('is-editing');
      painted = [];
    }

    /* 머리 단추: [✎ 수정] [수정 이력] (PC만, 휴대폰은 CSS로 숨김) */
    function renderSlot() {
      const editing = Boolean(edit.key);
      panel.querySelector('.spr').classList.toggle('is-editing', editing);
      slot.innerHTML = editing
        ? `<span class="spr-ed-flag">✎ ${escape(label(edit.key))} 수정 중</span>`
        : `<button type="button" data-ed-open title="이 탭 내용을 엑셀처럼 표에서 고칩니다. 저장하면 버전이 남고 언제든 되돌릴 수 있습니다.">✎ 수정</button>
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
      const result = draftResult();
      const next = normalizeDoc(edit.key, result.content);
      const items = next ? diffDocs(edit.key, edit.base, next) : [];
      bar.innerHTML = `<span class="spr-ed-bar-title"><b>✎ ${escape(label(edit.key))} 수정 중</b><small>v${edit.baseRevision}${edit.baseRevision ? '' : '(원본)'} 기준 · 엑셀처럼 칸을 눌러 입력 · 오른쪽 클릭: 행 넣기·지우기</small></span>
        <span class="spr-ed-count${items.length ? ' is-dirty' : ''}" title="${escape(countText(items))}">${items.length ? `바뀐 곳 ${items.length}개` : '아직 바뀐 곳 없음'}</span>
        ${result.invalid.length ? `<span class="spr-ed-warn">잘못된 시간 칸 ${result.invalid.length}개</span>` : ''}
        ${barNotice ? `<span class="spr-ed-warn" role="alert">${escape(barNotice)}</span>` : ''}
        <span class="spr-ed-bar-actions">
          <button type="button" data-ed-undo${edit.past.length ? '' : ' disabled'} title="되돌리기 (Ctrl+Z)">↶ 되돌리기</button>
          <button type="button" data-ed-redo${edit.future.length ? '' : ' disabled'} title="다시 하기 (Ctrl+Y)">↷ 다시 하기</button>
          <button type="button" data-ed-cancel>취소</button>
          <button type="button" class="spr-primary" data-ed-save${items.length || result.invalid.length ? '' : ' disabled'} title="저장 (Ctrl+S)">저장…</button>
        </span>`;
      // 왼쪽 단계 목록도 지금 표대로
      const list = edit.key === 'upset' ? result.content.sections : result.content.steps;
      $('[data-spr-toc]').innerHTML = host.tocHtml(edit.key, list);
      placeInput();
    }
    let barTimer = 0;
    const scheduleBar = () => { root.clearTimeout(barTimer); barTimer = root.setTimeout(renderBar, 200); };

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
      const sheets = docToSheets(key, edit.base);
      edit.rows = sheets.main; edit.noteRows = sheets.notes;
      edit.past = []; edit.future = []; barNotice = '';
      Object.assign(cur, { sheet: 'main', r: 0, c: 1, ar: 0, ac: 1, editing: false, mode: '', original: '' });
      state.query = '';
      if (findInput) findInput.value = '';
      renderSlot();
      host.render();
      panel.scrollTop = 0;
      focusInput();
    }
    function finish() {
      closeMenu();
      leaveTable();
      edit.key = null; edit.base = null; edit.rows = []; edit.noteRows = []; edit.past = []; edit.future = []; barNotice = '';
      bar.hidden = true;
      if (findInput) findInput.disabled = false;
      renderSlot();
    }
    function stop() { finish(); host.render(); }
    function cancel() {
      if (cur.editing) commitEdit();
      if (isDirty() && !root.confirm('고친 내용을 저장하지 않고 수정을 끝낼까요?')) return;
      stop();
    }
    function canLeave() {
      if (!edit.key) return true;
      if (cur.editing) commitEdit();
      if (isDirty() && !root.confirm('저장하지 않은 수정이 있습니다. 버리고 다른 탭으로 갈까요?')) return false;
      finish(); // 다시 그리기는 탭을 바꾼 쪽에서
      return true;
    }
    root.addEventListener('beforeunload', event => { if (edit.key && (cur.editing || isDirty())) { event.preventDefault(); event.returnValue = ''; } });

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
      if (cur.editing) commitEdit();
      const key = edit.key;
      const result = draftResult();
      if (result.invalid.length) {
        barNotice = '시간 칸에는 숫자(예: -50, 120)나 "시작 전"만 적어 주세요.';
        renderBar();
        select('main', result.invalid[0].r, result.invalid[0].c);
        return;
      }
      const next = normalizeDoc(key, result.content);
      if (!next) { barNotice = '내용 형식을 확인하지 못했습니다. 너무 긴 글(단계 이름 300자, 점검 칸 3,000자 넘음)이 있는지 확인해 주세요.'; renderBar(); return; }
      const problems = validate(key, next);
      if (problems.length) {
        barNotice = problems[0].message;
        renderBar();
        const index = Number((/^(?:steps|sections)\/(\d+)\//.exec(problems[0].path) || [])[1]);
        if (Number.isInteger(index) && result.starts[index] !== undefined) select('main', result.starts[index], 1);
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
      const control = event.target.closest('[data-ed-open], [data-ed-history], [data-ed-undo], [data-ed-redo], [data-ed-cancel], [data-ed-save]');
      if (!control || !panel.contains(control)) return;
      if (control.matches('[data-ed-open]')) { void start(); return; }
      if (control.matches('[data-ed-history]')) { void openHistory(state.key, control); return; }
      if (!edit.key) return;
      if (control.matches('[data-ed-undo]')) { undo(); return; }
      if (control.matches('[data-ed-redo]')) { redo(); return; }
      if (control.matches('[data-ed-cancel]')) { cancel(); return; }
      if (control.matches('[data-ed-save]')) openSave(control);
    });

    /* 마우스: 칸 고르기(끌면 범위) · 행 번호(행 전체) · 머리글(열 전체) · 더블클릭(이어서 고치기) · 오른쪽 클릭(메뉴) */
    let drag = null;
    const hitCell = target => {
      const table = target?.closest?.('table[data-xl]');
      const cell = target?.closest?.('td, th');
      if (!table || !cell || !table.contains(cell) || !panel.contains(table)) return null;
      const sheet = table.dataset.xl;
      const section = cell.parentElement.parentElement.tagName;
      return { sheet, head: section === 'THEAD', r: cell.parentElement.sectionRowIndex, c: cell.cellIndex - 1 };
    };
    panel.addEventListener('mousedown', event => {
      if (!edit.key) return;
      const hit = hitCell(event.target);
      if (!hit) return;
      const width = colsOf(hit.sheet).length, last = rowsOf(hit.sheet).length - 1;
      if (event.button === 2) { // 오른쪽 단추: 고른 범위 밖이면 그 칸(행)을 고른다 — 메뉴는 contextmenu에서
        const { r1, r2, c1, c2 } = range();
        const inside = hit.sheet === cur.sheet && !hit.head && hit.r >= r1 && hit.r <= r2 && (hit.c < 0 || (hit.c >= c1 && hit.c <= c2));
        if (!inside && !hit.head) { if (hit.c < 0) selectBox(hit.sheet, hit.r, 0, hit.r, width - 1); else select(hit.sheet, hit.r, hit.c); }
        return;
      }
      if (event.button !== 0) return;
      event.preventDefault();
      closeMenu();
      if (hit.head) { // 머리글: 열 전체(왼쪽 위 빈칸 = 표 전체)
        if (hit.c < 0) selectBox(hit.sheet, 0, 0, last, width - 1);
        else selectBox(hit.sheet, 0, event.shiftKey && cur.sheet === hit.sheet ? cur.ac : hit.c, last, hit.c);
        drag = { sheet: hit.sheet, mode: 'col' };
        return;
      }
      if (hit.c < 0) { // 행 번호: 행 전체
        const from = event.shiftKey && cur.sheet === hit.sheet ? cur.ar : hit.r;
        selectBox(hit.sheet, from, 0, hit.r, width - 1);
        reveal();
        drag = { sheet: hit.sheet, mode: 'row' };
        return;
      }
      select(hit.sheet, hit.r, hit.c, { extend: event.shiftKey && cur.sheet === hit.sheet });
      drag = { sheet: hit.sheet, mode: 'cell' };
    });
    panel.addEventListener('mousemove', event => {
      if (!drag) return;
      if (!(event.buttons & 1)) { drag = null; return; }
      const hit = hitCell(event.target);
      if (!hit || hit.sheet !== drag.sheet || hit.head) return;
      if (drag.mode === 'row') { cur.r = hit.r; cur.c = colsOf(drag.sheet).length - 1; }
      else if (drag.mode === 'col') { cur.c = Math.max(0, hit.c); }
      else if (hit.c >= 0) { cur.r = hit.r; cur.c = hit.c; }
      paint();
    });
    document.addEventListener('mouseup', () => { drag = null; });
    panel.addEventListener('dblclick', event => {
      if (!edit.key) return;
      const hit = hitCell(event.target);
      if (!hit || hit.head || hit.c < 0) return;
      event.preventDefault();
      if (hit.sheet !== cur.sheet || hit.r !== cur.r || hit.c !== cur.c) select(hit.sheet, hit.r, hit.c);
      if (beginEdit('edit')) focusInput();
    });
    panel.addEventListener('contextmenu', event => {
      if (!edit.key) return;
      const hit = hitCell(event.target);
      if (!hit || hit.head) return;
      event.preventDefault();
      if (cur.editing) commitEdit();
      openMenu(event.clientX, event.clientY);
    });

    /* 키보드(고른 칸 글상자) */
    input.addEventListener('keydown', event => {
      if (!edit.key) return;
      if (event.isComposing || event.keyCode === 229) { // 한글 조합 중은 입력기가 처리(Tab은 다른 단추로 넘어가지 않게만, Esc는 창이 닫히지 않게)
        if (event.key === 'Tab') event.preventDefault();
        if (event.key === 'Escape') event.stopPropagation();
        return;
      }
      const key = event.key;
      const mod = event.ctrlKey || event.metaKey;
      if (key === 'Escape') event.stopPropagation(); // 창이 닫히지 않게(Esc = 고치기 취소)
      if (mod && !event.altKey && event.code === 'KeyS') { event.preventDefault(); if (cur.editing) commitEdit(); openSave(); return; }
      if (cur.editing) {
        if (key === 'Enter' && event.altKey) { event.preventDefault(); insertNewline(); return; }
        if (key === 'Enter') { event.preventDefault(); commitEdit(); move(event.shiftKey ? -1 : 1, 0); return; }
        if (key === 'Tab') { event.preventDefault(); commitEdit(); move(0, event.shiftKey ? -1 : 1, { wrap: true }); return; }
        if (key === 'Escape') { event.preventDefault(); cancelEdit(); return; }
        if (cur.mode === 'enter' && !mod && !event.shiftKey && !event.altKey && /^Arrow(Up|Down|Left|Right)$/.test(key)) {
          // 글자를 쳐서 시작한 고치기: 화살표 = 저장하고 옆 칸으로(엑셀과 같음). 더블클릭·F2로 시작했으면 칸 안에서 커서 이동
          event.preventDefault(); commitEdit();
          move(key === 'ArrowUp' ? -1 : key === 'ArrowDown' ? 1 : 0, key === 'ArrowLeft' ? -1 : key === 'ArrowRight' ? 1 : 0);
        }
        return;
      }
      if (mod && !event.altKey) {
        if (event.code === 'KeyZ') { event.preventDefault(); if (event.shiftKey) redo(); else undo(); return; }
        if (event.code === 'KeyY') { event.preventDefault(); redo(); return; }
        if (event.code === 'KeyA') { event.preventDefault(); selectBox(cur.sheet, 0, 0, rowsOf(cur.sheet).length - 1, colsOf(cur.sheet).length - 1); return; }
        if (key === 'Home') { event.preventDefault(); select(cur.sheet, 0, 0); return; }
        if (key === 'End') { event.preventDefault(); select(cur.sheet, rowsOf(cur.sheet).length - 1, colsOf(cur.sheet).length - 1); return; }
        if (/^Arrow/.test(key)) {
          event.preventDefault();
          const r = key === 'ArrowUp' ? 0 : key === 'ArrowDown' ? rowsOf(cur.sheet).length - 1 : cur.r;
          const c = key === 'ArrowLeft' ? 0 : key === 'ArrowRight' ? colsOf(cur.sheet).length - 1 : cur.c;
          select(cur.sheet, r, c, { extend: event.shiftKey });
        }
        return; // Ctrl+C · X · V 는 copy · cut · paste 이벤트로
      }
      const step = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[key];
      if (step) { event.preventDefault(); move(step[0], step[1], { extend: event.shiftKey }); return; }
      if (key === 'Tab') { event.preventDefault(); move(0, event.shiftKey ? -1 : 1, { wrap: true }); return; }
      if (key === 'Enter') { event.preventDefault(); move(event.shiftKey ? -1 : 1, 0); return; }
      if (key === 'F2') { event.preventDefault(); beginEdit('edit'); return; }
      if (key === 'Delete') { event.preventDefault(); clearRange(); return; }
      if (key === 'Backspace') { event.preventDefault(); if (beginEdit('enter', { value: '' })) grow(); return; }
      if (key === 'Home') { event.preventDefault(); select(cur.sheet, cur.r, 0, { extend: event.shiftKey }); return; }
      if (key === 'End') { event.preventDefault(); select(cur.sheet, cur.r, colsOf(cur.sheet).length - 1, { extend: event.shiftKey }); return; }
      if (key === 'PageDown' || key === 'PageUp') { event.preventDefault(); move(key === 'PageDown' ? 15 : -15, 0, { extend: event.shiftKey }); return; }
      if (key === 'Escape') { event.preventDefault(); cur.ar = cur.r; cur.ac = cur.c; paint(); }
    });
    // 고른 칸에서 글자를 치면(한글 조합 시작 포함) 그 칸을 새 글로 고치기 시작
    input.addEventListener('compositionstart', () => {
      if (!edit.key || cur.editing) return;
      if (!beginEdit('enter', { keep: true })) input.dataset.locked = '1';
    });
    input.addEventListener('compositionend', () => {
      if (input.dataset.locked !== '1') return;
      delete input.dataset.locked;
      root.setTimeout(() => { if (!cur.editing) input.value = ''; }, 0);
    });
    input.addEventListener('input', event => {
      if (!edit.key) return;
      if (cur.editing) { grow(); return; }
      if (event.isComposing || input.dataset.locked === '1') return;
      if (!input.value) return;
      if (!beginEdit('enter', { keep: true })) { input.value = ''; return; }
      grow();
    });
    // 다른 곳을 누르면 고치던 칸은 저장(엑셀과 같음). 다른 창으로 갔다 오는 것은 그대로
    input.addEventListener('blur', () => {
      if (!cur.editing) return;
      root.setTimeout(() => {
        if (!cur.editing || document.activeElement === input || !document.hasFocus()) return;
        commitEdit();
      }, 0);
    });
    input.addEventListener('copy', event => {
      if (!edit.key || cur.editing) return;
      event.preventDefault();
      event.clipboardData?.setData('text/plain', toTsv(rangeValues()));
    });
    input.addEventListener('cut', event => {
      if (!edit.key || cur.editing) return;
      event.preventDefault();
      event.clipboardData?.setData('text/plain', toTsv(rangeValues()));
      clearRange();
    });
    input.addEventListener('paste', event => {
      if (!edit.key || cur.editing) return; // 고치는 중에는 칸 안에 글자 그대로
      event.preventDefault();
      pasteText(event.clipboardData?.getData('text/plain') || '');
    });
    input.addEventListener('drop', event => event.preventDefault());
    root.addEventListener('resize', () => { closeMenu(); if (edit.key) placeInput(); });
    panel.addEventListener('scroll', closeMenu, { passive: true });
    // 표 폭이 바뀌면(단계 목록 숨기기 등) 글상자 자리도 다시
    if (root.ResizeObserver) new root.ResizeObserver(() => { if (edit.key) placeInput(); }).observe(panel);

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
    calc: Object.freeze({ normalizeDoc, originalContent, validate, diffDocs, lineDiff, changeList, countText, diffHtml, textDiffHtml, stepLines, sectionLines, markerOf,
      docToSheets, sheetsToDoc, blocksOf, readTime, readBody, bodyLines, toTsv, fromTsv, colsFor }) // 계산 확인용(테스트)
  });
  // 보기 화면이 먼저 준비됐으면 바로 연결(아니면 보기 화면이 준비될 때 attach를 부른다)
  if (root.GSStartupProcedure?.host) attach(root.GSStartupProcedure.host);
})(typeof globalThis === 'object' ? globalThis : this);
