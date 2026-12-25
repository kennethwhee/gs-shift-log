/* STARTUP_PLANS_V1: 효율팀 > 기동/정지 > CURVE (12-18: 메뉴 '기동/정지'를 누르면 소메뉴 CURVE · 절차서가 펼쳐짐, 절차서는 startup-procedure.js)
   - 기동: 계획 선택·저장, [기동 커브](엑셀식 입력 → 그래프) / [유동사 입고 계획](재고 Balance)
   - 정지: 준비 중
   저장은 PC 화면에서만(/api/startup-plans). 모바일 메뉴에는 표시하지 않는다. */
(function (root) {
  'use strict';
  const M = root.GSStartupPlanModel;
  if (!M || !root.document) return;
  const document = root.document;
  const API = '/api/startup-plans';
  const VIEW = 'startup-shutdown';
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const finite = value => typeof value === 'number' && Number.isFinite(value);
  const todayKst = () => new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
  const unitLabel = unit => unit === 'unit1' ? '1호기' : '2호기';
  const unitNo = unit => unit === 'unit1' ? '1' : '2';
  const seriesLabel = (item, plan) => item.key === 'temp' ? `#${unitNo(plan.unit)} ${item.label}` : item.label;
  const timeLabel = iso => {
    const time = new Date(iso);
    return Number.isFinite(time.getTime()) ? time.toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', hour12: false, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
  };
  /* 그래프 '유동사 투입량' 화살표(유동사 입고 계획의 '사용' 합계 — 연료 전환 전·총 투입량): 12-18 사용자 요청으로 뺌(SAND_MARKS_OFF).
     계산(M.sandMarks)과 유동사 입고 계획 출력의 '연료 전환 전 투입' 요약은 그대로. 다시 쓰려면 true로 바꾸고 체크 칸을 되살린다. */
  const SHOW_SAND_MARKS = false;
  const MEMO_PLACEHOLDERS = { special: '예: Bio 하역 지연 가능', issue: '예: #2 Sand Silo 레벨계 이상', handover: '예: 야간조 신사 차량 2대 추가 입고 예정', drivers: '예: 김기사 (신사 운송, 12가3456) 010-1234-5678 / 오전만 가능' };
  /* 그래프 화살표(직접 입력, 기동·정지 공통). prefix: 'ssp'(기동) / 'ssd'(정지) */
  const arrowTable = (rows, prefix) => `<caption class="ssp-sr-only">그래프 화살표</caption>
        <thead><tr><th scope="col">시작 <small>hr</small></th><th scope="col">끝 <small>hr</small></th><th scope="col">내용</th><th scope="col">색 <small>· 구간 칠하기</small></th><th scope="col"><span class="ssp-sr-only">삭제</span></th></tr></thead>
        <tbody>${rows.map((row, index) => `<tr class="ssp-arrow-row${M.arrowColor(row.color) ? ' is-' + M.arrowColor(row.color) : ''}">
          <td><input type="text" inputmode="decimal" data-${prefix}-arrow-field="from" data-index="${index}" value="${finite(row.from) ? String(row.from) : ''}" placeholder="예: 0" aria-label="${index + 1}번 화살표 시작 hour"></td>
          <td><input type="text" inputmode="decimal" data-${prefix}-arrow-field="to" data-index="${index}" value="${finite(row.to) ? String(row.to) : ''}" placeholder="예: 9" aria-label="${index + 1}번 화살표 끝 hour"></td>
          <td><input type="text" maxlength="${M.LIMITS.arrowChars}" data-${prefix}-arrow-field="text" data-index="${index}" value="${escape(row.text || '')}" placeholder="${prefix === 'ssd' ? '예: Bed Ash 배출' : '예: 연료 전환 전 Bed 형성'}" aria-label="${index + 1}번 화살표 내용"></td>
          ${arrowStyleCell(row, index, prefix)}
          <td class="ssp-row-action"><button type="button" data-${prefix}-arrow-remove="${index}" aria-label="${index + 1}번 화살표 삭제" title="삭제">×</button></td></tr>`).join('') ||
          '<tr><td colspan="5" class="ssp-empty-row">그래프에 표시할 구간이 있으면 화살표를 추가하세요.</td></tr>'}</tbody>`;
  /* 화살표 색(ARROW_COLOR_V1): 색 칸(눌러서 아래로 펼치는 목록 ● 기본·빨강·주황·초록·파랑·보라)에서 고르면 그래프 화살표·글자·양 끝 점선이 그 색,
     [칠하기]는 시작~끝 hr 구간을 연한 같은 색으로(다시 누르면 지움). 저장은 다른 칸처럼 [저장]으로. 휴대폰은 이 칸을 숨김(보기 전용 — 그래프에 색은 보임) */
  function arrowStyleCell(row, index, prefix) {
    const color = M.arrowColor(row.color), fill = row.fill === true, tone = color ? ' is-' + color : '';
    return `<td class="ssp-arrow-style"><div class="ssp-arrow-pick">
            <select class="ssp-arrow-color${tone}" data-${prefix}-arrow-color="${index}" aria-label="${index + 1}번 화살표 색" title="화살표 색">${M.ARROW_COLORS.map(item =>
              `<option value="${item.key}"${item.key ? ` class="is-${item.key}"` : ''}${item.key === color ? ' selected' : ''}>● ${escape(item.name)}</option>`).join('')}</select>
            <button type="button" class="ssp-arrow-fill${tone}" data-${prefix}-arrow-fill="${index}" aria-pressed="${fill}" title="시작~끝 hr 구간을 연한 색으로 칠합니다(다시 누르면 지움)"><i aria-hidden="true"></i>칠하기</button></div></td>`;
  }
  /* 색 목록을 고르거나(change) [칠하기]를 누르면(click) 그 줄에 적는다(기동·정지 공통). 처리했으면 true. 기본·칠하기 끔은 칸을 지워 예전 저장 모양 그대로 */
  function pickArrowStyle(plan, el, prefix) {
    const colorAt = el.getAttribute(`data-${prefix}-arrow-color`), fillAt = el.getAttribute(`data-${prefix}-arrow-fill`);
    if (colorAt === null && fillAt === null) return false;
    const row = (plan.arrows || [])[Number(colorAt ?? fillAt)];
    if (!row) return true;
    if (colorAt !== null) {
      const color = M.arrowColor(el.value);
      if (color) row.color = color; else delete row.color;
    } else if (row.fill === true) delete row.fill;
    else row.fill = true;
    return true;
  }
  /* 다시 그린 표에서 방금 쓴 색 목록·[칠하기]에 초점을 돌려준다(키보드로 고를 때) */
  const arrowStyleFocus = (scope, el, prefix) => {
    const colorAt = el.getAttribute(`data-${prefix}-arrow-color`);
    scope.querySelector(colorAt !== null ? `[data-${prefix}-arrow-color="${colorAt}"]` : `[data-${prefix}-arrow-fill="${el.getAttribute(`data-${prefix}-arrow-fill`)}"]`)?.focus();
  };
  const arrowSection = prefix => `<section class="ssp-arrows" aria-label="그래프 화살표">
            <div class="ssp-section-heading"><h4>그래프 화살표 <small>시작·끝 hour와 내용을 적으면 그래프에 &lt;--- 내용 ---&gt; 로 그려집니다</small></h4>
              <button type="button" data-${prefix}-arrow-add>화살표 추가</button></div>
            <div class="ssp-grid-scroll"><table class="ssp-reuse ssp-arrow-table" data-${prefix}-arrows></table></div>
          </section>`;
  const arrowMarkers = id => `<defs>${M.ARROW_COLORS.map(({ key }) => { // 색마다 화살촉(기본은 예전 id 그대로)
    const sfx = key ? '-' + key : '', cls = `ssp-arrow-head${key ? ' is-' + key : ''}`;
    return `<marker id="${id}-end${sfx}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" class="${cls}" fill="#475467"/></marker>
            <marker id="${id}-start${sfx}" viewBox="0 0 10 10" refX="1" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M10 0L0 5L10 10z" class="${cls}" fill="#475467"/></marker>`;
  }).join('')}</defs>`;
  /* 표 칸(hour) 지우기·더하기 도구(기동·정지 공통). 칸은 hour 머리글의 × 로 지우고, hour를 적어 더한다. */
  const colTools = prefix => `<div class="ssp-col-tools">
            <span class="ssp-col-count" data-${prefix}-col-count></span>
            <label class="ssp-col-add">칸 추가<input type="number" data-${prefix}-col-hour min="-48" max="168" step="1" placeholder="hr" aria-label="더할 칸 hour"><span>hr</span></label>
            <button type="button" data-${prefix}-col-add>추가</button>
            <button type="button" data-${prefix}-col-empty title="값과 작업 메모가 없는 칸을 모두 지웁니다(0시 칸은 남김)">빈 칸 지우기</button>
            <span class="ssp-col-sep" aria-hidden="true"></span>
            <label class="ssp-col-add ssp-shift" title="적은 hour부터 값·작업 메모·주요 시점·노란 상자·화살표를 함께 옮깁니다(칸도 같이). 앞당기려면 -2처럼 적습니다.">일정 밀기<input type="number" data-${prefix}-shift-from min="-48" max="168" step="1" placeholder="hr" aria-label="밀기 시작 hour"><span>hr부터</span><input type="number" data-${prefix}-shift-by min="-216" max="216" step="1" placeholder="+2" aria-label="밀 시간(hr), 앞당기면 -2처럼"><span>hr</span></label>
            <button type="button" data-${prefix}-shift>밀기</button>
            <span class="ssp-range-tools" data-${prefix}-range hidden><b data-range-count></b>
              <button type="button" data-range-act="same" title="고른 줄마다 맨 왼쪽 값을 오른쪽 칸에 모두 넣습니다">왼쪽 값으로 채우기</button>
              <button type="button" data-range-act="line" title="적은 값 사이 빈칸을 hour에 비례해 직선으로 채웁니다(숫자 줄만)">직선으로 채우기</button>
              <button type="button" data-range-act="clear" title="고른 칸을 모두 비웁니다(Delete)">지우기</button>
              <button type="button" data-range-act="copy" title="엑셀에 붙여 넣을 수 있게 복사합니다(Ctrl+C)">복사</button></span>
            <span class="ssp-hint">hour 머리글의 × 로 칸 지우기 · 일·시간 칸은 눌러서 고칠 수 있습니다(고친 값은 파란 글씨, 지우면 자동) · 끌거나 Shift+방향키로 여러 칸을 고릅니다.</span>
          </div>`;
  /* 표 칸 class: 0시 칸(is-zero) + 주요 시점 칸 색(MILESTONE_COLUMNS_V1, 기동만 — marks = hour → { cls, label }) */
  const columnClass = (hour, marks) => [hour === 0 ? 'is-zero' : '', marks?.get(hour)?.cls || ''].filter(Boolean).join(' ');
  const columnAttr = (hour, marks) => { const cls = columnClass(hour, marks); return cls ? ` class="${cls}"` : ''; };
  const hourHead = (hour, prefix, marks = null) => `<th scope="col"${columnAttr(hour, marks)}${marks?.get(hour) ? ` title="${escape(marks.get(hour).label)}"` : ''}><span class="ssp-col-hour">${hour}</span>${hour === 0 ? ''
    : `<button type="button" class="ssp-col-remove" data-${prefix}-col-remove="${hour}" title="${hour}hr 칸 지우기" aria-label="${hour}hr 칸 지우기">×</button>`}</th>`;
  const colCount = list => `${list.length}칸 · ${list[0]} ~ ${list[list.length - 1]}hr`;

  /* 표 '일'·'시간' 칸(기동·정지 공통): 0시 기준 시각으로 자동 입력되고, 칸을 눌러 직접 고칠 수 있다.
     고친 칸은 파란 글씨, 지우면 자동 값으로 돌아간다. 날짜는 날이 바뀌는 칸과 직접 적은 칸에만 보인다. */
  const clockValue = (kind, c) => kind === 'date' ? (c.showDay ? c.day : '') : c.time;
  const clockEdited = (kind, c) => kind === 'date' ? c.dayEdited : c.timeEdited;
  const clockTitle = (kind, c) => clockEdited(kind, c)
    ? `직접 고친 ${kind === 'date' ? '날짜' : '시각'} · 자동: ${(kind === 'date' ? c.autoDay : c.autoTime) || '없음'} (지우면 자동으로 돌아갑니다)`
    : kind === 'date' ? '날짜를 적으면 이 칸에 표시합니다. 예: 12/21' : '시각을 고칠 수 있습니다. 예: 0830 → 08:30';
  const clockCells = (kind, clocks, prefix, marks = null) => clocks.map((c, index) => `<td class="${['ssp-clock-cell', columnClass(c.hour, marks)].filter(Boolean).join(' ')}"><input type="text" autocomplete="off" maxlength="12" data-${prefix}-clock="${kind}" data-hour="${c.hour}" data-r="${kind === 'date' ? -2 : -1}" data-c="${index}"${clockEdited(kind, c) ? ' class="is-edited"' : ''} value="${escape(clockValue(kind, c))}" title="${escape(clockTitle(kind, c))}" aria-label="${c.hour}hr ${kind === 'date' ? '날짜' : '시각'}"></td>`);
  /* 고친 뒤에는 표를 다시 그리지 않고(입력 위치 유지) 일·시간 칸의 값·색만 맞춘다. 알아볼 수 없는 칸은 적은 글자 그대로 둔다. */
  function syncClockCells(table, plan, prefix, force = false) {
    const clocks = M.columnClocks(plan);
    table.querySelectorAll(`input[data-${prefix}-clock]`).forEach(input => {
      const c = clocks[Number(input.dataset.c)], kind = input.getAttribute(`data-${prefix}-clock`);
      if (!c) return;
      if ((force || document.activeElement !== input) && !input.classList.contains('is-invalid')) input.value = clockValue(kind, c);
      input.classList.toggle('is-edited', clockEdited(kind, c));
      input.title = clockTitle(kind, c);
    });
  }
  /* 일·시간 칸 한 칸 읽기: 맞으면 plan을 고치고 true, 알아볼 수 없으면 false. 빈칸은 자동 값으로. */
  function readClockCell(plan, input, prefix) {
    const kind = input.getAttribute(`data-${prefix}-clock`), hour = Number(input.dataset.hour), text = input.value.trim();
    if (kind === 'time') {
      const value = M.parseClock(text);
      if (value === false) return false;
      M.setClockEdit(plan, hour, 'time', value || '');
      return true;
    }
    if (text === '') { M.setClockEdit(plan, hour, 'date', ''); return true; }
    const c = M.columnClocks(plan).find(item => item.hour === hour);
    const year = Number(String(c?.autoDate || plan.baseTime || plan.documentDate || todayKst()).slice(0, 4));
    const value = M.parseDateText(text, year);
    if (!value) return false;
    M.setClockEdit(plan, hour, 'date', value);
    return true;
  }
  const clockError = kind => kind === 'date' ? '날짜는 12/21, 2026-12-21처럼 적어 주세요. 지우면 자동 날짜로 돌아갑니다.'
    : '시각은 08:30, 0830처럼 적어 주세요. 지우면 자동 시각으로 돌아갑니다.';

  /* 화살표들을 위에서부터 한 줄씩 쌓아 그린다. 양 끝에는 위아래 수직 점선(같은 자리는 한 번만).
     goto(화면만): 화살표 → 그 화살표를 적은 줄('arrow:번호'). 누르기 쉽게 굵은 투명 선을 겹친다. */
  /* avoid(ARROW_LEVELS_V1): 그래프 점 [[x, y]] — 화살표 글자가 점을 덮는 줄은 건너뛰고 다음 줄에 놓는다(차례는 그대로 위→아래).
     boxes: 넘기면 놓은 글자 자리 { l, r, t, b }를 채워 준다(값 숫자가 비켜 가게). */
  const arrowTextWidth = text => [...String(text)].reduce((sum, char) => sum + (/[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af]/.test(char) ? 12.5 : /\s/.test(char) ? 3.6 : /[A-Z0-9#()]/.test(char) ? 8.3 : 7), 0);
  function arrowSvg(marks, { plan, xHour, Y0, Y1, id, goto = null, avoid = [], boxes = null }) {
    const edges = new Map(); // x → 색 class(ARROW_COLOR_V1)
    let level = -1;
    const arrows = marks.map(mark => {
      const from = Math.max(mark.from, plan.hourFrom - 0.5), to = Math.min(mark.to, plan.hourTo + 0.5);
      if (to <= from) return '';
      const left = xHour(from), right = xHour(to), cx = (left + right) / 2, half = mark.text ? arrowTextWidth(mark.text) / 2 + 3 : 0;
      const covers = y => Boolean(half) && avoid.some(([px, py]) => px > cx - half - 5 && px < cx + half + 5 && py > y - 23 && py < y + 4);
      let next = level + 1;
      while (Y0 + 46 + next * 30 <= Y1 - 20 && covers(Y0 + 46 + next * 30)) next++;
      if (Y0 + 46 + next * 30 > Y1 - 20) next = level + 1; // 빈 줄이 없으면 예전처럼 바로 다음 줄
      level = next;
      const y = Y0 + 46 + level * 30;
      if (boxes && half) boxes.push({ l: cx - half, r: cx + half, t: y - 19, b: y - 1 });
      const tone = mark.color ? ' is-' + mark.color : '', sfx = mark.color ? '-' + mark.color : '';
      for (const px of [left.toFixed(1), right.toFixed(1)]) if (!edges.has(px)) edges.set(px, tone);
      const spec = goto ? goto(mark) : '';
      const svg = `<line x1="${left.toFixed(1)}" x2="${right.toFixed(1)}" y1="${y}" y2="${y}" class="ssp-sand-arrow${tone}" marker-start="url(#${id}-start${sfx})" marker-end="url(#${id}-end${sfx})"/>
          ${mark.text ? `<text x="${((left + right) / 2).toFixed(1)}" y="${y - 6}" class="ssp-sand-label${tone}">${escape(mark.text)}</text>` : ''}`;
      return spec ? `<g class="ssp-goto" data-goto="${spec}"><line x1="${left.toFixed(1)}" x2="${right.toFixed(1)}" y1="${y - 5}" y2="${y - 5}" class="ssp-hit-line"/>${svg}</g>` : svg;
    }).join('');
    return [...edges].map(([px, tone]) => `<line x1="${px}" x2="${px}" y1="${Y0}" y2="${Y1}" class="ssp-sand-edge${tone}"/>`).join('') + arrows;
  }
  /* 화살표 구간 칠하기(ARROW_COLOR_V1): [칠하기]를 켠 화살표는 시작~끝 hr를 그래프 위에서 아래까지 연한 색으로(승온 구간처럼 맨 뒤에) */
  function arrowFillSvg(marks, { plan, xHour, Y0, Y1 }) {
    return marks.filter(mark => mark.fill).map(mark => {
      const from = Math.max(mark.from, plan.hourFrom - 0.5), to = Math.min(mark.to, plan.hourTo + 0.5);
      if (to <= from) return '';
      const left = xHour(from), right = xHour(to);
      return `<rect x="${left.toFixed(1)}" y="${Y0}" width="${(right - left).toFixed(1)}" height="${Y1 - Y0}" class="ssp-arrow-zone${mark.color ? ' is-' + mark.color : ''}"/>`;
    }).join('');
  }
  /* 그래프 화살표 → 표의 몇 번째 줄인지(customArrows는 순서·모양을 정리해 돌려주므로 시작·끝·내용으로 찾는다). 유동사 화살표는 없음. */
  function arrowLookup(plan) {
    const used = new Set();
    return mark => {
      if (!mark || 'tons' in mark) return '';
      const index = (plan.arrows || []).findIndex((row, i) => !used.has(i) && finite(row.from) && finite(row.to) &&
        Math.min(row.from, row.to) === mark.from && Math.max(row.from, row.to) === mark.to && String(row.text || '').trim() === mark.text);
      if (index < 0) return '';
      used.add(index);
      return 'arrow:' + index;
    };
  }

  /* 그래프 값 글자 놓기(VALUE_LABELS_V1, 기동·정지 공통): 값 글자끼리, 그리고 점과 겹치지 않게 위·아래로 번갈아 비켜 놓는다.
     - 값이 바뀌는 글자(처음 값·바뀐 값)를 먼저, 온도 → 그다음 순서(rank)로 놓고, 자리가 없으면 더 멀리라도 놓는다.
     - 앞 점과 같은 값이 이어지는 글자(repeat)는 원래 자리나 바로 반대쪽이 비어 있을 때만 보인다(옆 점에 같은 숫자가 있으므로).
     labels [{ x, ay(점 또는 막대 위 y), text, cls, fill, up?(위쪽 기본 거리, 음수), bar?, below?, rank, repeat }], markers [[x, y]]
     → 놓은 글자만 { …, y(글자 기준선) }. 글자 상자는 11px 숫자 기준(폭 = 글자 수 × 6.4, 높이 10.5). */
  function placeValueLabels(labels, { top, bottom, markers = [], obstacles = [] }) {
    const taken = [...markers.map(([mx, my]) => ({ l: mx - 4.5, r: mx + 4.5, t: my - 4.5, b: my + 4.5 })), ...obstacles];
    const overlap = (a, b) => Math.max(0, Math.min(a.r, b.r) - Math.max(a.l, b.l)) * Math.max(0, Math.min(a.b, b.b) - Math.max(a.t, b.t));
    const order = labels.map((label, index) => ({ label, index }))
      .sort((a, b) => (Number(a.label.repeat) - Number(b.label.repeat)) || (a.label.rank - b.label.rank) || (a.index - b.index));
    const placed = [];
    for (const { label } of order) {
      const half = [...String(label.text)].length * 3.2 + 1.5, up = label.up ?? -10;
      // 막대 글자는 막대 위 → 막대 윗부분 안쪽 → 더 위 순서(막대와 떨어져 다른 점 글자처럼 보이지 않게)
      const steps = label.bar ? [-4, 14, -16, 26, -28, -40] : label.below ? [16, up, 28, up - 12, 40, up - 24] : [up, 18, up - 12, 30, up - 24, 42];
      let best = null;
      for (const step of label.repeat ? steps.slice(0, 2) : steps) {
        const y = label.ay + step;
        const box = { l: label.x - half, r: label.x + half, t: y - 9, b: y + 1.5 };
        if (box.t < top || box.b > bottom) continue;
        const cost = taken.reduce((sum, other) => sum + overlap(box, other), 0);
        if (!best || cost < best.cost) best = { y, box, cost };
        if (cost === 0) break;
      }
      if (label.repeat && (!best || best.cost > 0)) continue; // 같은 값이 이어지는 글자는 자리가 없으면 뺀다
      if (!best) { const y = Math.min(Math.max(label.ay + up, top + 9), bottom - 1.5); best = { y, box: { l: label.x - half, r: label.x + half, t: y - 9, b: y + 1.5 } }; }
      taken.push(best.box);
      placed.push({ ...label, y: best.y });
    }
    return placed;
  }
  const valueLabelSvg = labels => labels.map(label => `<text x="${label.x.toFixed(1)}" y="${label.y.toFixed(1)}" class="${label.cls}" fill="${label.fill}">${escape(label.text)}</text>`).join('');

  /* 그래프 노란 상자(notePlacement.anchored 순서) → 참고 사항 상자 번호(plan.noteBoxes). 같은 hour·글이면 앞에서부터. */
  function refLookup(plan, anchored) {
    const used = new Set();
    return anchored.map(note => {
      const index = (plan.noteBoxes || []).findIndex((box, i) => !used.has(i) && (finite(box?.hour) ? box.hour : null) === note.hour && String(box?.text || '').trim() === note.text);
      if (index >= 0) used.add(index);
      return index;
    });
  }

  /* ---------------- 편집 도구(EDIT_TOOLS_V1, 기동·정지 공통) ----------------
     상태 줄 오른쪽: 되돌리기·다시 하기·복사해서 새로. 단축키 Ctrl+Z, Ctrl+Y(Ctrl+Shift+Z), Ctrl+S.
     그래프의 점·막대·작업 상자·노란 상자·화살표·주요 시점 글자를 누르면 그 값을 적는 칸으로 간다. */
  /* 계획 줄 오른쪽 도구(HEADER_SIMPLE_V1, 12-24 사용자 '여기가 너무 복잡스럽고 처음 이용하는 사람 기준에서 어려울 것 같아 · 정지도 마찬가지'):
     되돌리기·다시 하기는 작은 아이콘, 자주 쓰지 않는 일(최신 내용 불러오기·복사해서 새로·표준으로 등록·저장 이력·삭제)은 [더보기] 메뉴 안에 설명과 함께. */
  const editTools = prefix => `<div class="ssp-edit-tools" role="group" aria-label="편집 도구">
            <button type="button" class="ssp-icon-btn" data-${prefix}-undo title="되돌리기 (Ctrl+Z)" aria-label="되돌리기" aria-keyshortcuts="Control+Z">↶</button>
            <button type="button" class="ssp-icon-btn" data-${prefix}-redo title="다시 하기 (Ctrl+Y)" aria-label="다시 하기" aria-keyshortcuts="Control+Y">↷</button>
            <div class="ssp-more">
              <button type="button" class="ssp-more-btn" data-${prefix}-more aria-haspopup="true" aria-expanded="false" aria-controls="${prefix}MoreMenu">더보기</button>
              <div class="ssp-more-menu" id="${prefix}MoreMenu" data-${prefix}-more-menu role="menu" aria-label="계획 더보기" hidden>
                <button type="button" role="menuitem" data-${prefix}-reload title="서버에 저장된 이 계획을 다시 읽습니다(다른 사람이 고친 내용 포함)"><b>최신 내용 불러오기</b><small>다른 사람이 고친 내용까지 다시 읽기</small></button>
                <button type="button" role="menuitem" data-${prefix}-copy title="지금 계획을 복사해 새 계획으로 엽니다. 제목·0시 기준 시각을 고쳐 저장하면 새 계획이 되고, 원래 계획은 그대로 남습니다."><b>복사해서 새로</b><small>이 계획을 바탕으로 새 계획 만들기</small></button>
                <button type="button" role="menuitem" class="ssp-template-btn" data-${prefix}-template title="저장된 이 계획을 팀 표준으로 등록합니다. 다른 사람도 [새 계획]에서 상황을 고르면 바로 씁니다." aria-haspopup="dialog"><b>표준으로 등록</b><small>[새 계획]에서 팀이 바로 쓰게</small></button>
                <button type="button" role="menuitem" data-${prefix}-history title="저장할 때마다 남는 이력을 보고, 예전 저장본을 불러옵니다" aria-haspopup="dialog" aria-expanded="false"><b>저장 이력</b><small>예전 저장본 보기·불러오기</small></button>
                <button type="button" role="menuitem" class="ssp-danger" data-${prefix}-delete title="이 계획을 지웁니다"><b>삭제</b><small>이 계획 지우기</small></button>
              </div>
            </div>
            <div class="ssp-history-pop" data-${prefix}-history-pop role="dialog" aria-label="저장 이력" hidden></div>
          </div>`;
  /* 저장 이력(PLAN_HISTORY_V1) 목록: 새것부터. 지금 저장본은 표시만, 나머지는 [불러오기] */
  const historyList = (items, current) => `<p class="ssp-history-note">저장할 때마다 남습니다(최근 30번). 불러오면 '저장 전'으로 열리고, 저장해야 그 내용으로 되돌아갑니다.</p>
          <ol class="ssp-history-list">${items.map(item => `<li${item.revision === current ? ' class="is-current"' : ''}><span class="ssp-history-rev">v${item.revision}</span>
            <span class="ssp-history-when">${escape(timeLabel(item.savedAt))}</span><span class="ssp-history-who">${escape(item.savedByName || '')}</span>
            ${item.revision === current ? '<em>지금 저장본</em>' : `<button type="button" data-history-load="${item.revision}">불러오기</button>`}</li>`).join('')}</ol>`;
  /* 이력 창: 밖을 누르거나 Esc면 닫는다 */
  /* [더보기] 메뉴(HEADER_SIMPLE_V1): 누르면 열고, 메뉴 안 단추를 누르거나 밖을 누르거나 Esc면 닫는다 */
  function bindMoreMenu(root, prefix) {
    const button = root.querySelector(`[data-${prefix}-more]`), menu = root.querySelector(`[data-${prefix}-more-menu]`);
    if (!button || !menu || button.dataset.moreBound === 'true') return;
    button.dataset.moreBound = 'true';
    const set = open => { menu.hidden = !open; button.setAttribute('aria-expanded', open ? 'true' : 'false'); };
    button.addEventListener('click', () => set(menu.hidden));
    menu.addEventListener('click', event => { if (event.target.closest('button')) set(false); });
    document.addEventListener('pointerdown', event => { if (!menu.hidden && !menu.contains(event.target) && !button.contains(event.target)) set(false); }, true);
    // Esc는 이 메뉴만 닫는다(ESC_LAYER_V1): 먼저 받아(capture) 멈춰야 효율팀 창의 Esc(document)까지 가지 않는다
    document.addEventListener('keydown', event => { if (event.key === 'Escape' && !menu.hidden) { event.preventDefault(); event.stopPropagation(); set(false); button.focus(); } }, true);
  }
  /* 접힌 '승온율·주요 시점' 옆 한 줄 요약(HEADER_SIMPLE_V1): 예) 승온율 550℃까지 40℃/h · 그 외 80℃/h · 점화 0hr · 연료 전환 3hr · Tie-in 5hr */
  function advSummary(plan) {
    const heating = plan?.heating || {};
    const zone = finite(heating.below) && finite(heating.pivot)
      ? heating.above === heating.below ? `승온율 ${heating.below}℃/h` // 구간 안팎이 같으면 한 번만(DESIGN_POLISH_V1)
        : `승온율 ${finite(heating.from) ? `${heating.from}~${heating.pivot}℃` : `${heating.pivot}℃까지`} ${heating.below}℃/h${finite(heating.above) ? ` · 그 외 ${heating.above}℃/h` : ''}` : '';
    const marks = [['ignitionHour', '점화'], ['fuelSwitchHour', '연료 전환'], ['tieInHour', 'Tie-in']]
      .filter(([key]) => finite(plan?.[key])).map(([key, name]) => `${name} ${plan[key]}hr`);
    return [zone, ...marks].filter(Boolean).join(' · ') || '정하지 않음';
  }
  function bindPopover(pop, button) {
    const close = () => { pop.hidden = true; button.setAttribute('aria-expanded', 'false'); };
    document.addEventListener('pointerdown', event => { if (!pop.hidden && !pop.contains(event.target) && !button.contains(event.target)) close(); }, true);
    // Esc는 이 창만 닫는다(ESC_LAYER_V1). [저장 이력]이 닫힌 [더보기] 메뉴 안에 있으면 [더보기]로 돌아간다
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || pop.hidden) return;
      event.preventDefault(); event.stopPropagation(); close();
      (button.closest('[hidden]') ? button.closest('.ssp-more')?.querySelector('.ssp-more-btn') : button)?.focus();
    }, true);
    return close;
  }
  /* 칸을 다시 그려도 같은 칸을 찾을 수 있게 data- 속성으로 고른다(되돌리기 뒤 커서 자리, 입력 묶음 이름) */
  function focusKey(el) {
    if (!el?.attributes || !el.matches?.('input, textarea, select, button')) return '';
    const attrs = [...el.attributes].filter(attr => attr.name.startsWith('data-'));
    return attrs.length ? el.tagName.toLowerCase() + attrs.map(attr => `[${attr.name}="${String(attr.value).replace(/["\\]/g, '\\$&')}"]`).join('') : '';
  }
  /* 되돌리기로 바뀐 표의 첫 칸(왼쪽부터): { key, hour } — key는 값 줄 이름 또는 작업 메모 칸 이름(eventKey) */
  function firstChangedCell(before, after, keys, eventKey) {
    const same = (a, b) => (a ?? null) === (b ?? null);
    for (const hour of M.hours(after)) {
      for (const key of keys) if (!same(before.series?.[key]?.[String(hour)], after.series?.[key]?.[String(hour)])) return { key, hour };
      if (String(before.events?.[String(hour)] || '') !== String(after.events?.[String(hour)] || '')) return { key: eventKey, hour };
    }
    return null;
  }
  /* 그래프에서 누른 곳 → 그 값을 적는 칸: 보이게 굴리고(표는 가로로도) 커서를 두고 잠깐 노랗게 표시.
     휴대폰은 키보드가 뜨지 않게 표시만 한다. */
  function revealField(el) {
    if (!el) return false;
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' });
    if (!isPhone()) {
      el.focus({ preventScroll: true });
      if (el.matches('textarea, input[type="text"]')) el.select?.();
    }
    const mark = el.closest('.ssp-ref-card') || el;
    mark.classList.remove('is-flash'); void mark.offsetWidth; mark.classList.add('is-flash');
    root.setTimeout(() => mark.classList.remove('is-flash'), 2300); // 굴러가는 동안 끝나지 않게 넉넉히
    return true;
  }
  /* Ctrl+Z·Ctrl+Y·Ctrl+S: 그 화면(기동 또는 정지)이 보일 때만. 표 밖의 글 칸(제목·개요·참고 사항·메모·화살표 글)은
     브라우저 되돌리기(쓰던 글자 단위)를 그대로 쓴다. 한글 입력 중에도 같은 자리 키로 알아본다. */
  function bindEditKeys(pane, { active, undo, redo, save }) {
    document.addEventListener('keydown', event => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.isComposing || event.defaultPrevented || !active()) return;
      const target = event.target;
      if (!(target === document.body || target === document.documentElement || pane.contains(target))) return;
      const key = ({ KeyZ: 'z', KeyY: 'y', KeyS: 's' })[event.code] || String(event.key || '').toLowerCase();
      const ownText = Boolean(target.matches?.('textarea, input[type="text"]:not([data-r])'));
      if (key === 's') { event.preventDefault(); save(); }
      else if (key === 'z' && !event.shiftKey) { if (ownText) return; event.preventDefault(); undo(); }
      else if (key === 'y' || (key === 'z' && event.shiftKey)) { if (ownText) return; event.preventDefault(); redo(); }
    });
  }
  /* ---------------- 표 여러 칸 고르기 (GRID_RANGE_V1, 기동·정지 공통, PC) ----------------
     끌기·Shift+클릭·Shift+방향키로 고른다. Delete 지우기, Ctrl+C·Ctrl+X 복사·잘라내기(엑셀과 주고받기),
     값 하나를 붙여 넣으면 고른 칸 모두에, Ctrl+Enter는 지금 칸 값을 고른 칸 모두에, Esc로 고르기 끝.
     도구: 왼쪽 값으로 채우기 · 직선으로 채우기(적은 값 사이 빈칸을 hour 비례로) · 지우기 · 복사.
     write([[칸, 글자], …]): 표·계획에 넣고 그림은 한 번만 다시 그린다(되돌리기 한 단계). */
  function createGridRange({ scope, table, bar, write, message, enabled }) {
    let anchor = null, focus = null, dragging = false, holding = false;
    const isCell = el => Boolean(el?.matches?.('input[data-r][data-c]')) && Number(el.dataset.r) >= 0 && Boolean(table()?.contains(el));
    const at = (r, c) => table()?.querySelector(`input[data-r="${r}"][data-c="${c}"]`) || null;
    const pos = el => ({ r: Number(el.dataset.r), c: Number(el.dataset.c) });
    const box = () => anchor && focus ? { r0: Math.min(anchor.r, focus.r), r1: Math.max(anchor.r, focus.r), c0: Math.min(anchor.c, focus.c), c1: Math.max(anchor.c, focus.c) } : null;
    const multi = () => { const b = box(); return Boolean(b) && (b.r1 > b.r0 || b.c1 > b.c0); };
    const rows = () => {
      const b = box(), list = [];
      if (!b) return list;
      for (let r = b.r0; r <= b.r1; r++) { const row = []; for (let c = b.c0; c <= b.c1; c++) { const el = at(r, c); if (el) row.push(el); } if (row.length) list.push(row); }
      return list;
    };
    const count = () => rows().reduce((sum, row) => sum + row.length, 0);
    function paint() {
      const chosen = new Set(multi() ? rows().flat() : []);
      table()?.querySelectorAll('td.is-sel').forEach(td => { if (!chosen.has(td.querySelector('input'))) td.classList.remove('is-sel'); });
      chosen.forEach(el => el.parentElement.classList.add('is-sel'));
      bar.hidden = !chosen.size;
      scope.classList.toggle('has-range', chosen.size > 0); // 고르는 동안 메모 칸은 넓게 펼치지 않음(고른 칸이 가려지지 않게)
      if (chosen.size) bar.querySelector('[data-range-count]').textContent = `${chosen.size}칸 고름`;
    }
    const collapse = el => { anchor = focus = el && isCell(el) ? pos(el) : null; paint(); };
    const keep = () => { const el = anchor && at(anchor.r, anchor.c); if (el) { holding = true; el.focus({ preventScroll: true }); holding = false; } };
    function extend(dr, dc) {
      const next = { r: focus.r + dr, c: focus.c + dc };
      const el = at(next.r, next.c);
      if (!el) return;
      focus = next; paint();
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    const tsv = () => rows().map(row => row.map(el => el.value.replace(/[\t\n]/g, ' ')).join('\t')).join('\n');
    function clear() { const pairs = rows().flat().filter(el => el.value !== '').map(el => [el, '']); if (pairs.length) write(pairs); return pairs.length; }
    function fillAll(text) { const pairs = rows().flat().filter(el => el.value !== text).map(el => [el, text]); if (pairs.length) write(pairs); return pairs.length; }
    function fillSame() {
      const pairs = [];
      for (const row of rows()) {
        const start = row.findIndex(el => el.value.trim() !== ''); // 맨 왼쪽 값(비었으면 처음 적힌 값)
        if (start < 0) continue;
        row.slice(start + 1).forEach(el => { if (el.value !== row[start].value) pairs.push([el, row[start].value]); });
      }
      if (pairs.length) write(pairs);
      return pairs.length;
    }
    function fillLine() {
      const pairs = [];
      for (const row of rows()) {
        if (!row[0].matches('[inputmode="decimal"]')) continue; // 글 줄(주요 작업 메모)은 건너뜀
        const values = row.map(el => M.parseNumber(el.value));
        if (values.some(value => Number.isNaN(value))) continue;
        const filled = M.fillLinear(row.map((el, index) => [Number(el.dataset.hour), values[index]]));
        row.forEach((el, index) => { if (values[index] === null && filled[index] !== null) pairs.push([el, String(filled[index])]); });
      }
      if (pairs.length) write(pairs);
      return pairs.length;
    }
    async function copyOut() {
      const text = tsv(), n = count();
      try { await root.navigator.clipboard.writeText(text); message(`${n}칸을 복사했습니다 · 엑셀에 그대로 붙여 넣을 수 있습니다.`); }
      catch (_) {
        const area = document.createElement('textarea');
        area.value = text; area.style.cssText = 'position:fixed;left:-9999px;opacity:0';
        document.body.append(area); area.select();
        let ok = false;
        try { ok = document.execCommand('copy'); } catch (__) { ok = false; }
        area.remove();
        message(ok ? `${n}칸을 복사했습니다 · 엑셀에 그대로 붙여 넣을 수 있습니다.` : '복사하지 못했습니다. 칸을 고른 채로 Ctrl+C를 눌러 주세요.', ok ? '' : 'error');
      }
      keep();
    }
    scope.addEventListener('mousedown', event => {
      if (!enabled() || event.button !== 0 || !isCell(event.target)) return;
      if (event.shiftKey && anchor) { event.preventDefault(); focus = pos(event.target); paint(); return; } // Shift+클릭: 지금 칸은 그대로
      dragging = true; // 이 칸으로 커서가 오면서(focusin) 새로 고르기 시작
    });
    scope.addEventListener('mouseover', event => {
      if (!dragging || !(event.buttons & 1) || !anchor || !isCell(event.target)) return;
      const next = pos(event.target);
      if (next.r !== focus.r || next.c !== focus.c) { focus = next; paint(); }
    });
    document.addEventListener('mouseup', () => { dragging = false; });
    scope.addEventListener('focusin', event => { if (!holding && isCell(event.target)) collapse(event.target); });
    scope.addEventListener('keydown', event => {
      const el = event.target;
      if (!enabled() || !isCell(el) || event.isComposing || event.altKey) return;
      const key = event.key, ctrl = event.ctrlKey || event.metaKey;
      if (event.shiftKey && !ctrl && /^Arrow(Up|Down|Left|Right)$/.test(key)) {
        const dr = key === 'ArrowDown' ? 1 : key === 'ArrowUp' ? -1 : 0, dc = key === 'ArrowRight' ? 1 : key === 'ArrowLeft' ? -1 : 0;
        const whole = el.value.length === 0 || (el.selectionStart === 0 && el.selectionEnd === el.value.length);
        const edge = dc < 0 ? el.selectionStart === 0 && el.selectionEnd === 0 : el.selectionStart === el.value.length && el.selectionEnd === el.value.length;
        // 숫자 칸은 늘 칸 고르기. 글 칸(주요 작업 메모)은 글자 끝에 있거나 전체를 골랐을 때만(칸 안 글자 고르기는 그대로)
        if (dc && !multi() && !el.matches('[inputmode="decimal"]') && !whole && !edge) return;
        event.preventDefault(); event.stopPropagation();
        if (!anchor) collapse(el);
        extend(dr, dc);
        return;
      }
      if (!multi()) return;
      if (key === 'Escape') { event.preventDefault(); event.stopPropagation(); collapse(el); }
      else if ((key === 'Delete' || key === 'Backspace') && !ctrl) {
        event.preventDefault(); event.stopPropagation();
        const n = clear(); message(n ? `고른 칸 ${n}개를 지웠습니다 · Ctrl+Z로 되돌리기` : '지울 값이 없습니다.');
      } else if (key === 'Enter' && ctrl) {
        event.preventDefault(); event.stopPropagation();
        const n = fillAll(el.value); message(n ? `고른 칸에 '${el.value}'을(를) 넣었습니다 · Ctrl+Z로 되돌리기` : '이미 모두 같은 값입니다.');
      }
    }, true);
    scope.addEventListener('copy', event => {
      if (!multi() || !isCell(event.target) || !event.clipboardData) return;
      event.preventDefault(); event.clipboardData.setData('text/plain', tsv());
      message(`${count()}칸을 복사했습니다 · 엑셀에 그대로 붙여 넣을 수 있습니다.`);
    }, true);
    scope.addEventListener('cut', event => {
      if (!multi() || !isCell(event.target) || !event.clipboardData) return;
      event.preventDefault(); event.clipboardData.setData('text/plain', tsv());
      const n = clear(); message(`${n}칸을 잘라냈습니다 · Ctrl+Z로 되돌리기`);
    }, true);
    scope.addEventListener('paste', event => {
      if (!multi() || !isCell(event.target)) return;
      const text = event.clipboardData?.getData('text/plain') || '';
      if (/[\t\n]/.test(text.replace(/\r?\n$/, ''))) return; // 여러 칸 붙여넣기는 원래대로(지금 칸부터)
      event.preventDefault(); event.stopPropagation();
      const value = text.trim(), n = fillAll(value);
      message(n ? `고른 칸에 '${value}'을(를) 넣었습니다 · Ctrl+Z로 되돌리기` : '이미 모두 같은 값입니다.');
    }, true);
    bar.addEventListener('click', event => {
      const act = event.target.closest?.('[data-range-act]')?.dataset.rangeAct;
      if (!act || !multi()) return;
      if (act === 'copy') { void copyOut(); return; }
      const n = act === 'same' ? fillSame() : act === 'line' ? fillLine() : clear();
      message(n ? `${n}칸을 ${act === 'clear' ? '지웠습니다' : '채웠습니다'} · Ctrl+Z로 되돌리기`
        : act === 'line' ? '채울 빈칸이 없습니다. 고른 줄에 양 끝 값을 먼저 적어 주세요.' : act === 'same' ? '채울 칸이 없습니다.' : '지울 값이 없습니다.');
      keep();
    });
    return { paint, reset: () => collapse(null), multi };
  }

  /* ---------------- 그래프 점 끌어서 값 고치기 (POINT_DRAG_V1, PC 마우스) ----------------
     점·막대(data-goto="cell:…")를 위아래로 끌면 그 칸 값이 바뀐다. 3px 안쪽이면 누르기(그 칸으로 이동)로 본다.
     begin(key, hour) → { axis, Y0, Y1, step } 또는 null, move(drag, 값), end(drag). 끄는 동안 축은 begin 때 그대로. */
  function bindPointDrag(chart, { enabled, begin, move, end }) {
    let drag = null, swallow = false;
    chart.addEventListener('pointerdown', event => {
      if (!enabled() || event.button !== 0 || event.pointerType === 'touch') return;
      const [kind, key, hour] = String(event.target.closest?.('[data-goto]')?.dataset.goto || '').split(':');
      if (kind !== 'cell') return;
      const info = begin(key, Number(hour));
      if (!info) return;
      drag = { ...info, key, hour: Number(hour), id: event.pointerId, startY: event.clientY, moved: false };
      event.preventDefault(); // 끄는 동안 글자가 골라지지 않게
    });
    chart.addEventListener('pointermove', event => {
      if (!drag || event.pointerId !== drag.id) return;
      if (!drag.moved) {
        if (Math.abs(event.clientY - drag.startY) < 3) return;
        drag.moved = true;
        try { chart.setPointerCapture(event.pointerId); } catch (_) { /* 그래도 그림 위에서는 따라감 */ }
        chart.classList.add('is-dragging');
      }
      const svg = chart.querySelector('svg'), matrix = svg?.getScreenCTM?.();
      if (!matrix) return;
      const y = new root.DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse()).y;
      const { min, max } = drag.axis;
      const raw = min + (drag.Y1 - y) / (drag.Y1 - drag.Y0) * (max - min);
      move(drag, Math.min(max, Math.max(min, Math.round(raw / drag.step) * drag.step)));
    });
    const finish = event => {
      if (!drag || event.pointerId !== drag.id) return;
      const done = drag;
      drag = null;
      chart.classList.remove('is-dragging');
      try { chart.releasePointerCapture(event.pointerId); } catch (_) { /* 이미 풀림 */ }
      if (done.moved) { swallow = true; root.setTimeout(() => { swallow = false; }, 0); end(done); }
    };
    chart.addEventListener('pointerup', finish);
    chart.addEventListener('pointercancel', finish);
    chart.addEventListener('click', event => { if (swallow) { swallow = false; event.stopImmediatePropagation(); } }, true); // 끈 뒤에는 칸 이동 안 함
  }

  /* 주요 작업 메모 칸: 누르면 넓게 펼쳐 긴 글도 보며 고친다(PC). 오른쪽 끝 칸은 왼쪽으로 펼친다. 기동·정지 표 모두. */
  const WIDE_MEMO = 300;
  function bindWideMemo(panel) {
    panel.addEventListener('focusin', event => {
      const input = event.target;
      if (!input.matches?.('.ssp-row-events input')) return;
      const scroller = input.closest('.ssp-grid-scroll'), cell = input.parentElement;
      if (!scroller || !cell) return;
      const room = scroller.getBoundingClientRect().right - cell.getBoundingClientRect().left;
      cell.classList.toggle('is-wide-left', room < WIDE_MEMO + 6);
    });
  }
  /* 화살표 칸 입력: 맞으면 plan.arrows를 고치고 true, 틀리면 false */
  function readArrowCell(plan, input, key) {
    const row = plan.arrows[Number(input.dataset.index)];
    if (!row) return true;
    if (key === 'text') { row.text = input.value.slice(0, M.LIMITS.arrowChars); return true; }
    const value = M.parseNumber(input.value);
    if (Number.isNaN(value) || (value !== null && (value < M.LIMITS.hourMin || value > M.LIMITS.hourMax))) return false;
    row[key] = value === null ? null : Math.round(value * 100) / 100;
    return true;
  }

  /* 휴대폰(768px 이하)은 보기 전용 화면: 그래프를 낮게 그리고, 메모 칸은 읽기 전용(손가락으로 내용을 넘겨 볼 수 있게) */
  const phoneQuery = root.matchMedia ? root.matchMedia('(max-width: 768px)') : null;
  const isPhone = () => Boolean(phoneQuery?.matches);

  /* 휴대폰 계획 고르기(기동·정지 공통, SSP_PICK_V1): 아이폰 기본 선택 창은 글씨가 크고 길게 줄바꿈되어
     작은 글씨 목록을 따로 띄운다. 값은 원래 select에 그대로 두고, 고르면 select의 change를 일으켜 PC와 같은 동작을 한다.
     PC에서는 이 목록을 숨기고 원래 select를 쓴다. */
  function planPicker(select) {
    const box = document.createElement('div');
    box.className = 'ssp-pick';
    box.innerHTML = '<button type="button" class="ssp-pick-button" aria-haspopup="listbox" aria-expanded="false"><span></span></button><div class="ssp-pick-list" role="listbox" hidden></div>';
    select.closest('.ssp-plan-select').after(box);
    const button = box.firstElementChild, text = button.firstElementChild, list = box.lastElementChild;
    const name = select.getAttribute('aria-label') || '계획 선택';
    button.setAttribute('aria-label', name); list.setAttribute('aria-label', name);
    const outside = event => { if (!box.contains(event.target)) close(); };
    const onKey = event => { if (event.key === 'Escape') { event.stopPropagation(); close(); button.focus(); } };
    function close() {
      if (list.hidden) return;
      list.hidden = true; box.classList.remove('is-open'); button.setAttribute('aria-expanded', 'false');
      document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', onKey, true);
    }
    function open() {
      const options = [...select.options].filter(option => option.value); // '새 계획'은 휴대폰에서 쓸 일이 없어 뺀다
      list.innerHTML = options.length ? options.map(option => `<button type="button" class="ssp-pick-item" role="option" data-value="${escape(option.value)}" aria-selected="${option.selected}">`
        + `<b>${escape(option.dataset.title || option.textContent)}</b>${option.dataset.meta ? `<small>${escape(option.dataset.meta)}</small>` : ''}</button>`).join('')
        : '<p class="ssp-pick-empty">저장된 계획이 없습니다. 계획은 PC에서 만듭니다.</p>';
      list.hidden = false; box.classList.add('is-open'); button.setAttribute('aria-expanded', 'true');
      document.addEventListener('pointerdown', outside, true); document.addEventListener('keydown', onKey, true);
    }
    button.addEventListener('click', () => { if (list.hidden) open(); else close(); });
    list.addEventListener('click', event => {
      const item = event.target.closest('.ssp-pick-item');
      if (!item) return;
      close();
      if (select.value === item.dataset.value) return;
      select.value = item.dataset.value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    function sync() {
      const option = select.selectedOptions?.[0] || select.options[select.selectedIndex];
      text.textContent = option ? (option.dataset.title || option.textContent) : '';
      button.disabled = select.disabled;
      if (select.disabled) close();
    }
    sync();
    return { sync, close };
  }
  /* 계획 목록 한 줄: 제목 · 상황 · 호기 · 작성일 (작성자 이름은 넣지 않음 — 열린 계획의 작성자는 상태 줄에 나온다).
     상황(SITUATION_PICKER_V1)은 고른 계획만 — 'Cold Start'처럼 다른 사람도 어떤 상황의 계획인지 알게 */
  function planOption(item) {
    const title = String(item.title || '').trim() || '제목 없음';
    const meta = [situationName(item.situation), item.unit && unitLabel(item.unit), item.documentDate].filter(Boolean).join(' · '); // 막 저장한 계획(목록에 아직 없음)은 제목만
    return `<option value="${escape(item.id)}" data-title="${escape(title)}" data-meta="${escape(meta)}">${escape([title, meta].filter(Boolean).join(' · '))}</option>`;
  }
  /* PC 계획 목록 칸(PLAN_SELECT_SMALL_V1): 고른 계획은 제목만 보인다(호기·작성일은 바로 옆 칸에 있으므로 잘리지 않게).
     펼친 목록의 다른 계획은 '제목 · 호기 · 작성일' 그대로, 마우스를 올리면 전체 이름. 휴대폰 목록(planPicker)은 data-로 따로 그린다. */
  function fitPlanSelect(select) {
    for (const option of select.options) {
      if (!option.dataset.title) continue;
      const label = option.selected ? option.dataset.title : [option.dataset.title, option.dataset.meta].filter(Boolean).join(' · ');
      if (option.textContent !== label) option.textContent = label;
    }
    const chosen = select.selectedOptions[0];
    select.title = chosen?.dataset.title ? [chosen.dataset.title, chosen.dataset.meta].filter(Boolean).join(' · ') : '';
  }
  /* ---------------- 상황 고르기(SITUATION_PICKER_V1, 12-24, 기동·정지 공통) ----------------
     사용자 12-24 '기동 및 정지 할 때 이런 조건 때 바로바로 쓸 수 있게 선택해서 — 지금은 나만 알고 다른 사람들은 모를 것 같은 느낌':
     [새 계획]을 누르면 '어떤 상황인가요?' 창. 상황 카드마다 조건과 기준 — 절차서·엑셀 표준, 팀 표준(저장한 계획을 [표준으로 등록]한 것, 모두에게 보임),
     표준이 없으면 빈 계획. 아래 '지난 계획 복사'·'빈 계획(상황 없이)'. 호기·0시를 정하고 [만들기](옵션을 두 번 눌러도 됨).
     기동은 맨 위 '지금 조건'(아래 START_PICK_V1)으로 맞는 카드에 '추천'. 휴대폰은 보기 전용이라 [새 계획]이 없다.
     START_PICK_V1(12-24 12:12 사용자 '현재 기준에서의 조건을 보고 자동으로 스타트업이 선택이 되고 재차 확인하며 만드는 것'), 기동만:
     창을 열면 기동 조건 탭(startup-condition.js)의 판단(저장된 DataPARC 값, GET)으로 — 호기 = 정지한 보일러(둘 다면 더 뜨거운 쪽),
     그 호기의 정지 시간·온도, 터빈도 서 있으면 터빈 커브까지(M.unitStartCondition) → 추천 카드의 첫 기준을 골라 둔다(직접 고르면 그대로).
     12:33 사용자 '정지 후 [ ]시간 · Bed 온도 [ ] 칸은 필요 없지 않나' → 손으로 넣던 '조건으로 찾기' 칸을 빼고 '지금 조건' 줄 아래에 추천과 그 까닭만 보인다.
     [다음 →] → 확인 단계(고른 것 · 호기 · 0시 · 지금 조건과 같은지/다른지, 다르면 [추천대로 바꾸기]) → [이대로 만들기]. Esc·[← 다시 고르기] = 고르기로
     PICKER_TIDY_V1(12-24 17:21 사용자 '위 아래 정리정돈이 안 되어 보여'): 왼쪽 이름 칸에 줄을 맞춘 한 장 —
     지금 조건 / 상황(타일 3개) / 기준(고른 상황의 실적·절차서·엑셀·팀 표준 목록) / 다른 방법(지난 계획 복사·빈 계획) / 호기·0시, 아래 [취소][다음 →].
     타일을 누르면 그 상황의 첫 기준까지 골라져 예전처럼 한 번에 된다(name="situ-kind"는 화면용, 만들 것은 그대로 name="situ") */
  const situationName = key => [...(M.SITUATIONS?.startup || []), ...(M.SITUATIONS?.shutdown || [])].find(item => item.key === key)?.name || '';
  const situationOptions = kind => (M.SITUATIONS?.[kind] || []).map(item => `<option value="${item.key}">${escape(item.name)}</option>`).join('');
  const monthDay = iso => { const time = Date.parse(iso); if (!Number.isFinite(time)) return ''; const day = new Date(time + 9 * 3600000); return `${day.getUTCMonth() + 1}/${day.getUTCDate()}`; };
  /* 창 틀(상황 고르기·표준 등록 공통): 화면 위에 띄우고 Esc·×·[취소]로 닫는다(바깥을 눌러도 닫히지 않음 — 적던 내용이 사라지지 않게). 닫으면 연 단추로 초점 */
  function openLayer(html, { label, small = false, returnFocus = null, onEscape = null, onClose = null } = {}) {
    document.getElementById('sspSituation')?.sspClose?.();
    const layer = document.createElement('div');
    layer.id = 'sspSituation'; layer.className = 'ssp ssp-situ-layer';
    layer.setAttribute('role', 'dialog'); layer.setAttribute('aria-modal', 'true'); layer.setAttribute('aria-label', label);
    layer.innerHTML = `<form class="ssp-situ-box${small ? ' is-small' : ''}" novalidate>${html}</form>`;
    const onKey = event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); if (!onEscape?.()) close(); } }; // onEscape가 true면 창이 처리(START_PICK_V1 확인 단계 → 고르기)
    function close() {
      if (!layer.isConnected) return;
      document.removeEventListener('keydown', onKey, true);
      layer.remove();
      onClose?.();
      if (returnFocus?.isConnected) returnFocus.focus();
    }
    layer.sspClose = close;
    layer.addEventListener('click', event => { if (event.target.closest('[data-situ-close]')) close(); });
    document.addEventListener('keydown', onKey, true);
    document.body.appendChild(layer);
    return { layer, form: layer.firstElementChild, close };
  }
  const showLayerError = (box, message) => { box.textContent = message || ''; box.hidden = !message; };
  function situationDialog({ kind, unit = 'unit2', list = [], request, preselect = '', returnFocus = null, hint = null, onCreate }) {
    const shutdown = kind === 'shutdown', group = shutdown ? 'shutdown' : 'startup';
    const items = M.SITUATIONS[group], standards = M.STANDARDS[group];
    let templates = null, templateError = '', busy = false, reco = '', picked = false; // picked: 직접 고른 뒤에는 '추천'이 고른 것을 바꾸지 않음
    // START_PICK_V1: 확인 단계 · 기동 조건 탭 판단(snapshot) · 고른 호기의 지금 조건 · 사용자가 호기를 바꿨는지 · 처음에 정지한 호기로 맞췄는지
    let confirming = false, condition = null, current = null, unitTouched = false, unitMoved = false;
    let gate = ''; // CHECK_FIRST_V1: '' | 'ask'(확인할까요?) | 'checking'(회사 PC가 읽는 중) | 'failed'(확인 못 함)
    const C = shutdown ? null : root.GSStartupCondition;
    const word = shutdown ? '정지' : '기동';
    const finder = shutdown ? '' : `<div class="ssp-situ-row ssp-situ-finder" role="group" aria-label="지금 조건" aria-live="polite">
            <span class="ssp-situ-label">지금 조건</span>
            <div class="ssp-situ-now-box">
              <div class="ssp-situ-now-main"><p class="ssp-situ-now" data-situ-now><span data-situ-now-text>지금 조건을 읽는 중…</span></p><p class="ssp-situ-reco" data-situ-reco></p></div>
              <div class="ssp-situ-now-side"><small data-situ-now-time></small><button type="button" class="ssp-situ-refresh" data-situ-refresh hidden>지금 조건 확인</button></div>
            </div>
          </div>`;
    const copyText = item => [item.title, situationName(item.situation), unitLabel(item.unit), item.documentDate].filter(Boolean).join(' · ');
    const PICK_TITLE = `새 ${word} 계획 — 어떤 상황인가요?`, PICK_SUB = '상황과 기준을 고르면 커브와 주요 작업이 채워진 계획이 열립니다. 이번 일에 맞게 고친 뒤 [저장]하세요.';
    const { form, close } = openLayer(`
        <header class="ssp-situ-head"><div><h3>${PICK_TITLE}</h3>
          <p>${PICK_SUB}</p></div>
          <button type="button" class="ssp-situ-x" data-situ-close aria-label="닫기" title="닫기 (Esc)">×</button></header>
        ${shutdown ? '' : '<section class="ssp-situ-gate" data-situ-gate hidden aria-live="polite" aria-label="지금 조건 확인"></section>'}
        <div class="ssp-situ-rows">
          ${finder}
          <div class="ssp-situ-row"><span class="ssp-situ-label" id="sspSituKindLabel">상황</span>
            <div class="ssp-situ-cards" data-situ-cards role="radiogroup" aria-labelledby="sspSituKindLabel"></div></div>
          <div class="ssp-situ-row"><span class="ssp-situ-label">기준</span>
            <div class="ssp-situ-bases" data-situ-bases></div></div>
          <div class="ssp-situ-row"><span class="ssp-situ-label">다른 방법</span>
            <div class="ssp-situ-more">
              <label class="ssp-situ-opt is-copy" title="저장된 계획을 새 호기·0시로 복사합니다"><input type="radio" name="situ" value="copy"${list.length ? '' : ' disabled'}><b>지난 계획 복사</b></label>
              <select data-situ-copy aria-label="복사할 ${word} 계획"${list.length ? '' : ' disabled'}>${list.length ? list.map(item => `<option value="${escape(item.id)}">${escape(copyText(item))}</option>`).join('') : '<option value="">저장된 계획이 없습니다</option>'}</select>
              <label class="ssp-situ-opt is-plain"><input type="radio" name="situ" value="blank:"><b>빈 계획</b><small>상황 없이 처음부터</small></label>
            </div></div>
          <div class="ssp-situ-row"><span class="ssp-situ-label">호기·0시</span>
            <div class="ssp-situ-made">
              <label>호기<select data-situ-unit><option value="unit1"${unit === 'unit1' ? ' selected' : ''}>1호기</option><option value="unit2"${unit === 'unit1' ? '' : ' selected'}>2호기</option></select></label>
              <label>보일러 ${shutdown ? '정지' : '점화'} (0시)<input type="datetime-local" step="60" data-situ-base></label>
              <span class="ssp-situ-hint">0시는 비워 두고 나중에 적어도 됩니다</span>
            </div></div>
        </div>
        <section class="ssp-situ-confirm" data-situ-confirm hidden aria-label="만들기 전 확인"></section>
        <p class="ssp-situ-error" data-situ-error role="alert" hidden></p>
        <footer class="ssp-situ-foot">
          <span class="ssp-situ-actions"><button type="button" class="ssp-situ-skip" data-situ-skip hidden>확인 없이 고르기</button><button type="button" class="ssp-situ-back" data-situ-back hidden>← 다시 고르기</button><button type="button" data-situ-close>취소</button><button type="submit" class="ssp-primary" data-situ-create disabled>${shutdown ? '만들기' : '다음 →'}</button></span>
        </footer>`, { label: `새 ${word} 계획 — 상황 고르기`, returnFocus,
      onEscape: () => { if (!confirming) return false; backToPick(); return true; }, onClose: () => root.removeEventListener('gs-startup-condition-change', onConditionChange) });
    const $ = name => form.querySelector(`[data-situ-${name}]`);
    const radios = () => [...form.querySelectorAll('input[name="situ"]')];
    const chosen = () => radios().find(input => input.checked)?.value || '';
    const check = value => { const input = radios().find(item => item.value === value && !item.disabled); if (input) input.checked = true; return Boolean(input); };
    const tiles = () => [...form.querySelectorAll('input[name="situ-kind"]')];
    const firstBasis = key => form.querySelector(`[data-situ-basis="${key}"] input[name="situ"]:not(:disabled)`); // 상황 타일을 누르면 골라지는 기준(목록 첫 줄)
    function teamRows(key) {
      if (templates === null) return '<p class="ssp-situ-none">팀 표준을 불러오는 중…</p>';
      return templates.filter(item => item.situation === key).map(item => `<div class="ssp-situ-opt is-team">
              <label><input type="radio" name="situ" value="tpl:${escape(item.id)}"><b><i>팀 표준</i>${escape(item.name)}</b>
                <small>${escape([item.description, `${unitLabel(item.unit)} 계획`, `${item.createdByName || ''} ${monthDay(item.createdAt)} 등록`.trim()].filter(Boolean).join(' · '))}</small></label>
              <button type="button" class="ssp-situ-del" data-situ-tpl-delete="${escape(item.id)}" title="이 팀 표준 지우기 (등록한 사람·최고관리자)" aria-label="팀 표준 ${escape(item.name)} 지우기">×</button></div>`).join('');
    }
    /* 비상 정지 계획(STOP_CURVES_V1, 정지만): 긴급정비 정지 기준 아래 단추 묶음 — 절차서 [비상 정지 계획] 탭과 같은 9개 상황·이름·점 색.
       단추도 name="situ" 라디오라 고르기·만들기·두 번 누르기는 다른 기준과 같다. 고른 단추의 설명은 묶음 아래 한 줄 */
    const STOP_HINT = '단추를 고르면 그 상황의 커브·주요 작업·근거가 채워진 계획이 열립니다.';
    function stopChips(list) {
      if (!list.length) return '';
      const groups = M.STOP_GROUPS || [];
      return `<div class="ssp-situ-stop" role="group" aria-label="비상 정지 계획">
              <p class="ssp-situ-stop-head"><b>비상 정지 계획</b><small>절차서 [비상 정지 계획] 탭과 같은 9개 상황 — 판단·조치 순서가 주요 작업으로</small></p>
              ${groups.map(group => {
                const chips = list.filter(std => std.stop.group === group.key);
                return chips.length ? `<div class="ssp-situ-stop-group"><span class="ssp-situ-stop-gname">${escape(group.name)}</span><span class="ssp-situ-stop-chips">${chips.map(std => `<label class="ssp-situ-stop-chip is-${escape(std.stop.tone)}" title="${escape(`${std.name} — ${std.detail}`)}"><input type="radio" name="situ" value="std:${std.key}"><span>${escape(std.stop.short)}</span></label>`).join('')}</span></div>` : '';
              }).join('')}
              <p class="ssp-situ-stop-detail" data-situ-stop-detail>${STOP_HINT}</p>
            </div>`;
    }
    function renderCards() {
      const keep = chosen(), keepKind = tiles().find(input => input.checked)?.value || '';
      $('cards').innerHTML = items.map(item => `<label class="ssp-situ-card is-${item.key}" data-situ-card="${item.key}">
            <input type="radio" name="situ-kind" value="${item.key}" aria-label="${escape(item.name)} · ${escape(item.sub)}">
            <span class="ssp-situ-name"><b>${escape(item.name)}</b><em class="ssp-situ-badge" hidden>추천</em></span>
            <span class="ssp-situ-sub">${escape(item.sub)}</span>
            <span class="ssp-situ-when">${escape(item.when)}</span></label>`).join('');
      $('bases').innerHTML = `<p class="ssp-situ-bases-empty" data-situ-bases-empty>위에서 상황을 고르면 그 상황에 쓸 기준이 여기 나옵니다.</p>${items.map(item => {
        const own = standards.filter(std => std.situation === item.key);
        const team = templates ? templates.filter(row => row.situation === item.key) : [];
        return `<div class="ssp-situ-basis is-${item.key}" data-situ-basis="${item.key}" role="radiogroup" aria-label="${escape(item.name)} 기준" hidden>
              ${own.filter(std => !std.stop).map(std => `<label class="ssp-situ-opt"><input type="radio" name="situ" value="std:${std.key}"><b>${escape(std.name)}</b><small>${escape(std.detail)}</small></label>`).join('')}
              ${stopChips(own.filter(std => std.stop))}
              ${teamRows(item.key)}
              ${!own.length && templates !== null && !team.length ? '<p class="ssp-situ-none">아직 팀 표준이 없습니다. 이 상황으로 만든 계획을 저장한 뒤 [표준으로 등록]하면 다음부터 여기 나옵니다.</p>' : ''}
              ${!own.length ? `<label class="ssp-situ-opt is-blank"><input type="radio" name="situ" value="blank:${item.key}"><b>빈 계획으로 시작</b><small>${escape(item.name)} 상황만 표시</small></label>` : ''}
            </div>`;
      }).join('')}`;
      if (keep) check(keep);
      if (!chosen() && keepKind) tiles().forEach(input => { input.checked = input.value === keepKind; });
      paint();
    }
    /* 고른 기준 → 그 상황 타일, 지난 계획 복사·빈 계획(상황 없이) → 타일 없음. 기준이 아직 없으면 타일은 그대로 */
    function syncKind() {
      const holder = radios().find(input => input.checked)?.closest('[data-situ-basis]');
      if (holder) tiles().forEach(input => { input.checked = input.value === holder.dataset.situBasis; });
      else if (chosen()) tiles().forEach(input => { input.checked = false; });
      return tiles().find(input => input.checked)?.value || '';
    }
    function paint() {
      const value = chosen(), kindKey = syncKind();
      form.querySelectorAll('[data-situ-card]').forEach(card => {
        card.classList.toggle('is-chosen', card.dataset.situCard === kindKey);
        card.classList.toggle('is-reco', card.dataset.situCard === reco);
        card.querySelector('.ssp-situ-badge').hidden = card.dataset.situCard !== reco;
      });
      form.querySelectorAll('[data-situ-basis]').forEach(box => { box.hidden = box.dataset.situBasis !== kindKey; });
      $('bases-empty').hidden = Boolean(kindKey);
      $('bases-empty').textContent = value === 'copy' ? '지난 계획을 복사해 만듭니다 — 기준은 고르지 않아도 됩니다.'
        : value === 'blank:' ? '상황 없이 빈 계획으로 만듭니다.' : '위에서 상황을 고르면 그 상황에 쓸 기준이 여기 나옵니다.';
      form.querySelectorAll('.ssp-situ-opt, .ssp-situ-stop-chip').forEach(opt => opt.classList.toggle('is-on', Boolean(opt.querySelector('input:checked'))));
      const stopDetail = $('stop-detail'); // 비상 정지 계획: 고른 단추의 이름·설명(아니면 안내)
      if (stopDetail) {
        const std = value.startsWith('std:stop:') ? standards.find(item => item.key === value.slice(4)) : null;
        stopDetail.innerHTML = std ? `<b>${escape(std.name)}</b> ${escape(std.detail)}` : STOP_HINT;
        stopDetail.classList.toggle('is-on', Boolean(std));
      }
      $('create').disabled = busy || !value || (value === 'copy' && !$('copy').value);
      $('create').textContent = busy ? '만드는 중…' : shutdown ? '만들기' : confirming ? '이대로 만들기' : '다음 →';
    }
    /* 상황 타일 → 그 상황의 첫 기준(이미 그 상황의 기준을 골랐으면 그대로) */
    function pickKind(key) {
      const holder = radios().find(input => input.checked)?.closest('[data-situ-basis]');
      if (holder?.dataset.situBasis === key) return;
      const first = firstBasis(key);
      radios().forEach(input => { input.checked = input === first; });
      tiles().forEach(input => { input.checked = input.value === key; });
    }
    function recommend() {
      reco = current?.situation && M.situationOf('startup', current.situation) ? current.situation : '';
      // 직접 고르기 전에는 추천 상황 타일과 그 첫 기준을 골라 둔다(호기·값이 바뀌면 따라 바뀜, 추천이 없어지면 풂)
      if (!picked) {
        const first = reco ? firstBasis(reco) : null;
        radios().forEach(input => { input.checked = input === first; });
        if (!first) tiles().forEach(input => { input.checked = false; });
      }
      paint();
    }
    async function create() {
      const value = chosen();
      if (!value || busy) return;
      const target = $('unit').value === 'unit1' ? 'unit1' : 'unit2', baseTime = $('base').value || '', today = todayKst();
      busy = true; paint(); showLayerError($('error'), '');
      try {
        let plan = null, info = { kind, unit: target, baseTime };
        if (value.startsWith('std:')) {
          const key = value.slice(4), std = standards.find(item => item.key === key);
          plan = M.standardPlan(key, { unit: target, today, baseTime });
          info = { ...info, source: 'standard', key, name: std?.name || '' };
        } else if (value.startsWith('tpl:')) {
          const payload = await request(`${API}?template=${encodeURIComponent(value.slice(4))}`, { method: 'GET' });
          if (!payload.item?.plan || payload.item.kind !== kind) throw new Error('팀 표준 응답을 확인하지 못했습니다. 다시 골라 주세요.');
          const made = M.planFromSource(payload.item.plan, kind, { unit: target, today, baseTime, situation: payload.item.situation });
          plan = made.plan; info = { ...info, source: 'template', name: payload.item.name, swapped: made.swapped };
        } else if (value === 'copy') {
          const id = $('copy').value;
          const payload = await request(`${API}?id=${encodeURIComponent(id)}`, { method: 'GET' });
          if (!payload.item?.plan || String(payload.item.id) !== String(id) || payload.item.kind !== kind) throw new Error('복사할 계획 응답을 확인하지 못했습니다. 다시 골라 주세요.');
          const made = M.planFromSource(payload.item.plan, kind, { unit: target, today, baseTime, copy: true });
          plan = made.plan; info = { ...info, source: 'copy', name: payload.item.title, swapped: made.swapped };
        } else if (value.startsWith('blank:')) {
          plan = M.blankSituationPlan(kind, value.slice(6), { unit: target, today, baseTime });
          info = { ...info, source: 'blank' };
        }
        if (!plan) throw new Error('계획을 만들지 못했습니다. 다시 골라 주세요.');
        busy = false;
        if (onCreate(plan, info) === false) paint(); else close();
      } catch (error) {
        busy = false; paint();
        showLayerError($('error'), error.message || '계획을 만들지 못했습니다. 잠시 후 다시 시도해 주세요.');
      }
    }
    /* ---------------- 지금 조건(START_PICK_V1, 기동만) — 기동 조건 탭 판단(저장된 DataPARC 값)으로 골라 두기 ---------------- */
    const spanText = hours => !finite(hours) ? '' : hours < 1 ? `${Math.max(1, Math.round(hours * 60))}분` : hours < 48 ? `${M.format(hours, 1)}시간` : `${Math.floor(hours / 24)}일 ${Math.round(hours % 24)}시간`;
    const tempText = value => finite(value) ? `${M.format(value, 0)}℃` : '—';
    const unitNo = unit => unit === 'unit1' ? '#1' : '#2';
    function conditionHtml(cond, report, { mark = true } = {}) { // mark: '정지한 호기로 맞춤' 표시(확인 단계 문장에는 안 붙임)
      const advice = report.advice;
      if (advice?.kind === 'running') return '#1·#2 보일러 모두 운전 중 — 지금은 기동할 보일러가 없어 골라 두지 않았습니다. 계획할 상황을 직접 고르세요.';
      if (!cond || cond.kind === 'nodata') return `${unitNo(cond?.unit)} 보일러 값이 없습니다 — 계획할 상황을 직접 고르세요.`;
      const who = `${unitNo(cond.unit)} 보일러`;
      if (cond.kind === 'running') {
        const other = advice?.unit && advice.unit !== cond.unit ? ` (지금 정지한 보일러: ${unitNo(advice.unit)})` : '';
        return `${who} 운전 중 — 이 호기는 지금 조건으로 정할 수 없습니다${other}. 계획할 상황을 직접 고르세요.`;
      }
      const stopped = finite(cond.hours) ? `정지 ${spanText(cond.hours)}째` : '정지(분석 기간 전부터)';
      const moved = unitMoved && mark ? ' <small class="ssp-situ-moved">정지한 호기로 맞춤</small>' : '';
      if (cond.kind === 'novalue') return `${who} ${escape(stopped)} · 온도 값 없음(정지 시간으로 판단)${moved}`;
      const t = report.turbine;
      const turbine = cond.kind === 'plant'
        ? cond.curve ? `터빈도 정지 · HP ${tempText(t.hp.value)} / IP ${tempText(t.ip.value)} → ${cond.curve}` : '터빈도 정지 · 메탈 온도 없음'
        : cond.turbineKnown ? '터빈 운전 중 → 기동 뒤 Tie-in' : '터빈 상태 모름';
      return `${who} ${escape(stopped)} · ${cond.source === 'bed' ? 'Bed' : 'Cyclone 출구'} ${escape(tempText(cond.temp))}${cond.source === 'cyclone' ? ' <small>(Bed 값 없음 — 대신)</small>' : ''} · ${escape(turbine)}${moved}`;
    }
    function latestEnd(report) {
      const ends = [...report.boilers.map(item => item.end), report.turbine.end].filter(finite);
      return ends.length ? Math.max(...ends) : null;
    }
    function paintNow(loading = false) {
      const box = form.querySelector('.ssp-situ-finder');
      if (!box || box.hidden) return;
      const text = $('now-text'), time = $('now-time'), refresh = $('refresh'), recoBox = $('reco'), report = condition?.report || null;
      refresh.hidden = !(C?.fetch && condition?.canFetch);
      refresh.disabled = Boolean(condition?.busy);
      refresh.textContent = condition?.busy ? '확인 중…' : '지금 조건 확인';
      refresh.title = '회사 PC가 DataPARC에서 지금 값을 읽어 옵니다(날짜마다 약 1~2분) — [기동 조건] 탭의 [DataPARC에서 가져오기]와 같습니다';
      box.classList.remove('is-stale', 'is-empty');
      recoBox.innerHTML = '';
      if (loading) { text.textContent = '지금 조건을 읽는 중…'; time.textContent = ''; return; }
      if (!report) {
        box.classList.add('is-empty');
        text.textContent = condition?.canFetch === false ? '로그인하면 저장된 DataPARC 값으로 골라 둡니다.' : '저장된 DataPARC 값이 없습니다 — [새로 가져오기]를 누르면 지금 조건으로 골라 둡니다.';
        time.textContent = condition?.busy ? condition.note : '';
        return;
      }
      text.innerHTML = conditionHtml(current, report);
      const recoItem = M.situationOf('startup', reco);
      if (recoItem) recoBox.innerHTML = `→ <span class="ssp-situ-chip is-${recoItem.key}">${escape(recoItem.name)}</span> 추천 <small>${escape(M.startReason(current))}</small>`;
      const end = latestEnd(report), behind = finite(end) ? (M.nowWall() - end) / 3600000 : null;
      time.textContent = condition.busy ? condition.note : finite(end) ? `값 기준 ${M.wallText(end)}${behind > 0.5 ? ` · ${spanText(behind)} 전 값` : ''}` : '';
      box.classList.toggle('is-stale', !condition.busy && behind > 0.5);
    }
    function applyUnitCondition() {
      const report = condition?.report || null;
      current = report ? M.unitStartCondition(report, $('unit').value) : null;
      recommend();
      paintNow();
    }
    /* 판단이 새로 오면(창을 연 때·[새로 가져오기]가 끝난 때): 처음 한 번만 호기를 정지한 보일러로 */
    function applySnapshot(snap, first = false) {
      const fresh = first || snap?.report !== condition?.report;
      condition = snap || null;
      const advice = condition?.report?.advice;
      if (first && !unitTouched && (advice?.kind === 'boiler' || advice?.kind === 'plant') && advice.unit && $('unit').value !== advice.unit) {
        $('unit').value = advice.unit; unitMoved = true;
      }
      if (fresh) applyUnitCondition(); else paintNow();
      if (confirming) renderConfirm();
    }
    function onConditionChange(event) {
      if (!form.isConnected) return;
      applySnapshot(event.detail);
      if (gate === 'checking' && !event.detail?.busy) root.setTimeout(finishCheck, 0); // 마지막 판단(analyse)까지 끝난 뒤에 본다
      else paintGate();
    }
    function startCondition(firstFocus) {
      paintNow(true);
      Promise.resolve(C.latest()).then(snap => {
        if (!form.isConnected) return;
        applySnapshot(snap, true);
        root.addEventListener('gs-startup-condition-change', onConditionChange); // 그 뒤 바뀌면([지금 조건 확인] 진행·끝) 따라감 — 창을 닫으면 onClose가 뺌
        if (!picked && needsCheck(snap)) { setGate(snap.busy ? 'checking' : 'ask'); (snap.busy ? $('skip') : $('check'))?.focus(); return; } // CHECK_FIRST_V1
        const selected = form.querySelector('input[name="situ-kind"]:checked');
        if (selected && !picked && document.activeElement === firstFocus) selected.focus(); // 아직 아무것도 안 눌렀으면 골라 둔 상황 타일로
      }).catch(() => { if (form.isConnected) { condition = null; paintNow(); } });
    }

    /* ---------------- 먼저 지금 조건 확인(CHECK_FIRST_V1, 기동만) ----------------
       사용자 12-24 17:50 '새 계획을 입력하려는데 현재 기동 조건을 알 수 없어서 확인을 한번 하고 갈 수 있게':
       저장된 DataPARC 값이 30분 넘게 지났거나 없으면 고르기 전에 이 칸만 보인다. [지금 조건 확인하기] = 회사 PC가 DataPARC에서 읽음
       ([기동 조건] 탭 [DataPARC에서 가져오기]와 같음 — 회사 PC 일은 누를 때만). 끝나면 고르기로 넘어가 지금 조건으로 골라 둔다.
       [확인 없이 고르기]·[기다리지 않고 고르기]로 건너뛰어도 되고, 확인 단계에도 오래된 값이면 [지금 조건 확인]이 있다 */
    const behindHours = report => { const end = report ? latestEnd(report) : null; return finite(end) ? (M.nowWall() - end) / 3600000 : null; };
    const isFresh = report => { const hours = behindHours(report); return hours !== null && hours <= 0.5; }; // null(값 없음)은 '오래됨'
    const needsCheck = snap => Boolean(C?.fetch && snap?.canFetch) && !isFresh(snap.report);
    const focusPick = () => (form.querySelector('input[name="situ-kind"]:checked') || form.querySelector('input[name="situ-kind"]') || $('unit')).focus();
    function setGate(next) {
      gate = next;
      form.classList.toggle('is-gate', Boolean(gate));
      $('gate').hidden = !gate; $('skip').hidden = !gate;
      const [title, sub] = headText();
      if (gate) { title.textContent = `새 ${word} 계획 — 먼저 지금 조건을 확인할까요?`; sub.textContent = '보일러·터빈이 지금 어떤 상태인지 알아야 Cold·Warm·Hot 중 맞는 Start-up을 골라 둘 수 있습니다.'; }
      else if (!confirming) { title.textContent = PICK_TITLE; sub.textContent = PICK_SUB; }
      paintGate(); paint();
    }
    function paintGate() {
      if (!gate) return;
      const box = $('gate'), report = condition?.report || null, behind = behindHours(report), end = report ? latestEnd(report) : null;
      const age = !report ? '저장된 DataPARC 값이 없습니다'
        : finite(behind) ? `저장된 값이 ${escape(spanText(behind))} 전 값입니다 <small>(값 기준 ${escape(M.wallText(end))})</small>` : '저장된 값의 시각을 알 수 없습니다';
      const was = report && report.advice?.kind !== 'nodata' ? `<p class="ssp-situ-gate-was">그 값으로는 ${conditionHtml(current, report, { mark: false })}</p>` : '';
      const help = '회사 PC가 DataPARC에서 오늘 값을 읽어 옵니다(약 1~2분, [기동 조건] 탭의 [DataPARC에서 가져오기]와 같음)';
      box.classList.toggle('is-busy', gate === 'checking');
      box.innerHTML = gate === 'checking'
        ? `<p class="ssp-situ-gate-head">지금 조건을 확인하는 중…</p>
          <p class="ssp-situ-gate-note">${escape(condition?.busy && condition?.note ? condition.note : '회사 PC에 요청하는 중')}</p>
          <p class="ssp-situ-gate-help">${help}. 기다리지 않고 골라도 되고, 끝나면 지금 조건이 바로 반영됩니다.</p>`
        : `<p class="ssp-situ-gate-head">⚠ ${gate === 'failed' ? '지금 조건을 확인하지 못했습니다' : age}</p>
          ${gate === 'failed' ? `${condition?.note ? `<p class="ssp-situ-gate-note">${escape(condition.note)}</p>` : ''}<p class="ssp-situ-gate-was">${age}</p>` : was}
          <div class="ssp-situ-gate-actions"><button type="button" class="ssp-primary" data-situ-check>${gate === 'failed' ? '다시 확인하기' : '지금 조건 확인하기'}</button><small>${help}</small></div>`;
      $('skip').textContent = gate === 'checking' ? '기다리지 않고 고르기' : '확인 없이 고르기';
    }
    async function runCheck() {
      if (!C?.fetch) return;
      setGate('checking');
      try { await C.fetch(); } catch (_) { /* 상태 글(note)이 알려 줌 */ }
      finishCheck();
    }
    function finishCheck() {
      if (gate !== 'checking' || !form.isConnected) return;
      const snap = C.snapshot();
      if (snap.busy) return; // 다른 곳([기동 조건] 탭)에서 읽는 중 — 끝나면 이벤트로 다시
      applySnapshot(snap);
      if (isFresh(snap.report)) { setGate(''); focusPick(); } // 새 값 → 고르기(지금 조건으로 골라 둠)
      else { setGate('failed'); $('check')?.focus(); }
    }

    /* ---------------- 확인 단계(START_PICK_V1, 기동만): 고른 것 · 호기 · 0시 · 지금 조건과 같은지 ---------------- */
    function chosenInfo() {
      const value = chosen();
      if (value.startsWith('std:')) { const std = standards.find(item => item.key === value.slice(4)); return { situation: std?.situation || '', name: std?.name || '', detail: std?.detail || '' }; }
      if (value.startsWith('tpl:')) {
        const item = (templates || []).find(row => String(row.id) === value.slice(4));
        return { situation: item?.situation || '', name: item ? `팀 표준 '${item.name}'` : '팀 표준',
          detail: item ? [item.description, `${unitLabel(item.unit)} 계획`, `${item.createdByName || ''} ${monthDay(item.createdAt)} 등록`.trim()].filter(Boolean).join(' · ') : '' };
      }
      if (value === 'copy') { const item = list.find(row => String(row.id) === String($('copy').value)); return { situation: item?.situation || '', name: '지난 계획 복사', detail: item?.title || '' }; }
      if (value.startsWith('blank:')) {
        const key = value.slice(6);
        return { situation: key, name: key ? '빈 계획으로 시작' : '빈 계획', detail: key ? `${situationName(key)} 상황만 표시 — 커브·주요 작업은 직접 채웁니다` : '상황 없이 처음부터' };
      }
      return { situation: '', name: '', detail: '' };
    }
    /* 확인 단계에서도 값이 30분 넘게 지났으면(또는 없으면) 알림 + [지금 조건 확인](CHECK_FIRST_V1) */
    function staleNote(report) {
      if (isFresh(report)) return '';
      const behind = behindHours(report);
      const can = Boolean(C?.fetch && condition?.canFetch);
      const text = condition?.busy ? `지금 조건을 확인하는 중… <small>${escape(condition.note || '')}</small>`
        : !finite(behind) ? '저장된 DataPARC 값이 없어 지금 조건을 모릅니다.' : `⚠ ${escape(spanText(behind))} 전 값으로 판단했습니다 — 지금과 다를 수 있습니다.`;
      return `<p class="ssp-situ-check-stale">${text}${can ? ` <button type="button" class="ssp-situ-refresh" data-situ-refresh${condition?.busy ? ' disabled' : ''}>${condition?.busy ? '확인 중…' : '지금 조건 확인'}</button>` : ''}</p>`;
    }
    function renderConfirm() {
      const info = chosenInfo(), unit = $('unit').value, base = $('base').value;
      const item = M.situationOf('startup', info.situation), recoItem = M.situationOf('startup', reco);
      const report = condition?.report || null;
      const verdict = !recoItem || !item ? 'none' : item.key === recoItem.key ? 'ok' : 'warn';
      const end = report ? latestEnd(report) : null;
      const basis = !recoItem || !report ? ''
        : `<b>지금 조건</b> ${conditionHtml(current, report, { mark: false })} → <b>${escape(recoItem.name)}</b> <small>(${escape([M.startReason(current), finite(end) ? `값 기준 ${M.wallText(end)}` : ''].filter(Boolean).join(' · '))})</small>`;
      const why = !info.situation ? '상황 없이 만드는 계획입니다.'
        : !report ? '저장된 DataPARC 값이 없어 지금 조건과 비교하지 못했습니다. 계획하는 상황이 맞는지 직접 확인하세요.'
          : current?.kind === 'running' || report.advice?.kind === 'running' ? conditionHtml(current, report, { mark: false })
            : '지금 조건으로 정할 수 없어 비교하지 못했습니다. 계획하는 상황이 맞는지 직접 확인하세요.';
      const head = verdict === 'ok' ? '✓ 지금 조건과 같습니다' : verdict === 'warn' ? '⚠ 지금 조건과 다릅니다' : 'ⓘ 지금 조건과 비교하지 못했습니다';
      $('confirm').innerHTML = `<div class="ssp-situ-sum">
          <p class="ssp-situ-sum-title">${item ? `<span class="ssp-situ-chip is-${item.key}">${escape(item.name)}</span>` : '<span class="ssp-situ-chip">상황 없음</span>'}<b>${escape(info.name)}</b></p>
          ${info.detail ? `<p class="ssp-situ-sum-detail">${escape(info.detail)}</p>` : ''}
          <dl class="ssp-situ-sum-grid"><div><dt>호기</dt><dd>${escape(unitLabel(unit))}</dd></div>
            <div><dt>보일러 점화 (0시)</dt><dd>${base ? escape(M.wallText(Date.parse(base + ':00Z'))) : '<span class="ssp-situ-sum-empty">비어 있음 — 나중에 적어도 됩니다</span>'}</dd></div></dl>
        </div>
        <div class="ssp-situ-check is-${verdict}" role="status">
          <p class="ssp-situ-check-head">${head}</p>
          <p>${verdict === 'none' ? why : basis}</p>
          ${staleNote(report)}
          ${verdict === 'warn' ? `<p>고른 상황은 <b>${escape(item.name)}</b>입니다. 맞는지 확인하세요.</p><button type="button" class="ssp-situ-follow" data-situ-follow>추천대로 ${escape(recoItem.name)}로 바꾸기</button>` : ''}
        </div>`;
      $('create').classList.toggle('is-warn', verdict === 'warn');
    }
    const headText = () => [form.querySelector('.ssp-situ-head h3'), form.querySelector('.ssp-situ-head p')];
    function enterConfirm() {
      if (shutdown || busy || gate || !chosen() || $('create').disabled) return;
      confirming = true;
      picked = true; // 확인 단계까지 온 기준은 사용자가 고른 것 — 그 뒤 [지금 조건 확인]으로 새 값이 와도 바꾸지 않고 '다릅니다'로 알림(CHECK_FIRST_V1)
      form.classList.add('is-confirm');
      $('confirm').hidden = false; $('back').hidden = false;
      const [title, sub] = headText();
      title.textContent = `새 ${word} 계획 — 이대로 만들까요?`;
      sub.textContent = '고른 내용과 지금 조건을 확인한 뒤 [이대로 만들기]를 누르세요. 바꾸려면 [← 다시 고르기](Esc).';
      renderConfirm(); paint();
      $('create').focus();
    }
    function backToPick() {
      confirming = false;
      form.classList.remove('is-confirm');
      $('confirm').hidden = true; $('back').hidden = true;
      $('create').classList.remove('is-warn');
      const [title, sub] = headText();
      title.textContent = PICK_TITLE;
      sub.textContent = PICK_SUB;
      paint();
      (form.querySelector('input[name="situ"]:checked') || form.querySelector('input[name="situ-kind"]') || $('unit')).focus();
    }
    async function removeTemplate(id) {
      const item = (templates || []).find(row => String(row.id) === String(id));
      if (!item || !root.confirm(`팀 표준 '${item.name}'을(를) 지울까요? 다른 사람의 [새 계획] 창에서도 사라집니다(원래 계획은 그대로).`)) return;
      try {
        await request(`${API}?template=${encodeURIComponent(id)}`, { method: 'DELETE', headers: { 'X-ShiftLog-Client': 'desktop' } });
        templates = templates.filter(row => String(row.id) !== String(id));
        renderCards();
      } catch (error) { showLayerError($('error'), error.message || '팀 표준을 지우지 못했습니다.'); }
    }
    form.addEventListener('change', event => {
      if (event.target.matches('[data-situ-copy]')) { check('copy'); picked = true; }
      if (event.target.matches('input[name="situ"]')) picked = true;
      if (event.target.matches('input[name="situ-kind"]')) { pickKind(event.target.value); picked = true; } // 상황 타일(PICKER_TIDY_V1)
      if (!shutdown && event.target.matches('[data-situ-unit]')) { // 호기를 바꾸면 그 호기의 지금 조건으로 다시(START_PICK_V1)
        unitTouched = true; unitMoved = false;
        if (condition) applyUnitCondition();
      }
      paint();
    });
    form.addEventListener('click', event => {
      const remove = event.target.closest('[data-situ-tpl-delete]');
      if (remove) { event.preventDefault(); void removeTemplate(remove.dataset.situTplDelete); return; }
      if (event.target.closest('[data-situ-back]')) { event.preventDefault(); backToPick(); return; }
      if (event.target.closest('[data-situ-refresh]')) { event.preventDefault(); void C?.fetch?.(); return; }
      if (event.target.closest('[data-situ-check]')) { event.preventDefault(); void runCheck(); return; } // CHECK_FIRST_V1
      if (event.target.closest('[data-situ-skip]')) { event.preventDefault(); setGate(''); focusPick(); return; }
      if (event.target.closest('[data-situ-follow]')) { // 확인 단계에서 추천대로 바꾸기
        event.preventDefault();
        const first = reco ? firstBasis(reco) : null;
        if (first) { first.checked = true; picked = true; paint(); renderConfirm(); $('create').focus(); }
      }
    });
    form.addEventListener('dblclick', event => {
      if (confirming || !event.target.closest('.ssp-situ-opt, .ssp-situ-card, .ssp-situ-stop-chip') || !chosen() || $('create').disabled) return;
      if (shutdown) void create(); else enterConfirm();
    });
    form.addEventListener('submit', event => { event.preventDefault(); if (shutdown || confirming) void create(); else enterConfirm(); });
    renderCards();
    if (preselect && check(preselect)) { picked = true; paint(); $('base').focus(); }
    else if (C?.latest) { // 지금 조건으로 골라 두기(START_PICK_V1) — 기동 조건 탭에서 연 경우도 같은 판단
      const firstFocus = form.querySelector('input[name="situ-kind"]') || $('unit');
      firstFocus.focus();
      startCondition(firstFocus);
    } else if (hint?.situation && !shutdown) { // 예전 기동 조건 파일(판단 API 없음)에서 연 경우: 넘겨받은 판단으로 골라 둠
      reco = M.situationOf('startup', hint.situation) ? hint.situation : '';
      $('now-text').textContent = hint.reason || '';
      const first = reco ? firstBasis(reco) : null;
      if (first) first.checked = true;
      paint();
      (form.querySelector('input[name="situ-kind"]:checked') || $('unit')).focus();
    } else {
      if (!shutdown) form.querySelector('.ssp-situ-finder').hidden = true; // 판단할 값이 없으면 상자를 숨기고 카드 조건으로 직접 고름
      (form.querySelector('input[name="situ-kind"]') || $('unit')).focus();
    }
    request(`${API}?templates=${group}`, { method: 'GET' }).then(payload => {
      templates = Array.isArray(payload.items) ? payload.items : [];
    }).catch(error => {
      templates = []; templateError = error.message || '';
    }).finally(() => {
      if (!form.isConnected) return;
      renderCards();
      if (!shutdown && !picked && !confirming && reco) recommend(); // 팀 표준이 오면 추천 카드의 첫 기준으로 다시(직접 고르기 전만)
      if (templateError) showLayerError($('error'), `팀 표준을 불러오지 못했습니다(${templateError}). 절차서 표준·지난 계획 복사는 쓸 수 있습니다.`);
    });
    return { close };
  }
  /* 저장된 계획을 팀 표준으로(SITUATION_PICKER_V1): 지금 저장본 그대로 등록 — 상황·이름·언제 쓰나요. 원래 계획은 그대로 */
  function templateDialog({ kind, current, plan, request, requestId, returnFocus = null, onDone }) {
    const shutdown = kind === 'shutdown', items = M.SITUATIONS[shutdown ? 'shutdown' : 'startup'];
    const name = String(plan.title || '').replace(/^\[[^\]]*\]\s*/, '').trim().slice(0, 40);
    const { form, close } = openLayer(`
        <header class="ssp-situ-head"><div><h3>팀 표준으로 등록</h3>
          <p>지금 저장본(v${escape(current.revision)})을 그대로 팀 표준으로 둡니다. 다른 사람도 [새 계획]에서 이 상황을 고르면 바로 씁니다. 원래 계획은 그대로입니다.</p></div>
          <button type="button" class="ssp-situ-x" data-situ-close aria-label="닫기" title="닫기 (Esc)">×</button></header>
        <div class="ssp-situ-fields">
          <label>상황<select data-tpl-situation><option value="">— 고르세요 —</option>${items.map(item => `<option value="${item.key}"${item.key === plan.situation ? ' selected' : ''}>${escape(item.name)} · ${escape(item.sub)}</option>`).join('')}</select></label>
          <label>이름 <small>40자 이내 · [새 계획] 창에 보이는 이름</small><input type="text" maxlength="40" autocomplete="off" data-tpl-name value="${escape(name)}"></label>
          <label>언제 쓰나요 <small>200자 이내</small><textarea rows="3" maxlength="200" data-tpl-description placeholder="${shutdown ? '예: 보일러 1대만 정지하고 다른 호기는 운전할 때' : '예: FBHE Tube 교체처럼 1주일 정비 뒤 기동, 다른 호기는 운전 중일 때'}"></textarea></label>
        </div>
        <p class="ssp-situ-error" data-tpl-error role="alert" hidden></p>
        <footer class="ssp-situ-foot"><span class="ssp-situ-hint">등록한 표준은 [새 계획] 창의 상황 카드에 '팀 표준'으로 보입니다</span>
          <span class="ssp-situ-actions"><button type="button" data-situ-close>취소</button><button type="submit" class="ssp-primary" data-tpl-save>등록</button></span></footer>`,
      { label: '팀 표준으로 등록', small: true, returnFocus });
    const $ = name => form.querySelector(`[data-tpl-${name}]`);
    let busy = false;
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (busy) return;
      const situation = $('situation').value, title = $('name').value.trim(), description = $('description').value.trim();
      if (!situation) { showLayerError($('error'), '어떤 상황의 표준인지 골라 주세요.'); $('situation').focus(); return; }
      if (!title) { showLayerError($('error'), '이름을 적어 주세요.'); $('name').focus(); return; }
      busy = true; $('save').disabled = true; $('save').textContent = '등록 중…'; showLayerError($('error'), '');
      try {
        const payload = await request(`${API}?action=template`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'X-ShiftLog-Client': 'desktop' },
          body: JSON.stringify({ sourceId: current.id, sourceRevision: current.revision, situation, name: title, description, requestId: requestId() })
        });
        close();
        onDone?.(payload.item);
      } catch (error) {
        busy = false; $('save').disabled = false; $('save').textContent = '등록';
        showLayerError($('error'), error.message || '등록하지 못했습니다. 잠시 후 다시 시도해 주세요.');
      }
    });
    ($('situation').value ? $('name') : $('situation')).focus();
    return { close };
  }
  /* [표준으로 등록] 단추: 저장한 계획(고친 내용 없음)·로그인·PC일 때만. 이유는 단추 설명에 */
  function syncTemplateButton(button, { busy, current, dirty, signedIn }) {
    if (!button) return;
    button.hidden = !M.SITUATIONS;
    button.disabled = busy || !current || dirty || !signedIn || isPhone();
    button.title = !current ? '저장한 계획만 팀 표준으로 등록할 수 있습니다'
      : dirty ? '먼저 [저장]한 뒤 등록하세요 — 저장본 그대로 등록됩니다'
        : '저장된 이 계획을 팀 표준으로 등록합니다. 다른 사람도 [새 계획]에서 상황을 고르면 바로 씁니다.';
  }
  /* [만들기] 뒤 상태 줄 글: 무엇으로 만들었는지 + 할 일 */
  function situationMade(plan, info) {
    const name = situationName(plan.situation);
    const head = info.source === 'standard' ? `${name ? name + ' ' : ''}${info.name}(으)로 새 계획을 만들었습니다`
      : info.source === 'template' ? `팀 표준 '${info.name}'(으)로 새 계획을 만들었습니다`
        : info.source === 'copy' ? `'${info.name}'을(를) 복사해 새 계획을 만들었습니다`
          : `${name ? '빈 ' + name + ' 계획' : '빈 계획'}을 만들었습니다`;
    const tail = [info.swapped ? '호기가 달라 #1·#2 Load 줄을 바꿨습니다(주요 작업·개요 글의 호기 번호는 확인하세요)' : '',
      info.baseTime ? '' : '0시 기준 시각을 넣으면 칸마다 날짜·시각이 채워집니다', '제목·내용을 확인하고 [저장]하세요'];
    return [head, ...tail].filter(Boolean).join(' · ');
  }
  const plotBottom = () => isPhone() ? 360 : 440;

  /* ---------------- 출력 공통(기동·정지): 보고서 틀, 인쇄, 미리보기, PDF 저장 ---------------- */
  const kstText = iso => { const time = Date.parse(iso); return Number.isFinite(time) ? new Date(time + 9 * 3600000).toISOString().slice(0, 16).replace('T', ' ') : ''; };
  const dayOfWeek = date => /^\d{4}-\d{2}-\d{2}$/.test(String(date || '')) ? '일월화수목금토'[new Date(date + 'T00:00:00Z').getUTCDay()] : '';
  const shortDate = date => /^\d{4}-\d{2}-\d{2}$/.test(String(date || '')) ? `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))} (${dayOfWeek(date)})` : '';
  /* 실측 기준 총 투입 식(SAND_ACTUAL_V1): '기초 재고 155 + 입고 137 − 실측 재고 60(12/20 (일) 22:30)' — 화면·출력 공통 */
  function sandActualFormula(info, sand) {
    const at = index => {
      const row = sand.rows[index];
      if (!row) return '';
      if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(String(row.actualAt || ''))) return `${shortDate(row.actualAt.slice(0, 10))} ${row.actualAt.slice(11, 16)} 운영정보`;
      return [row.date && shortDate(row.date), row.clock].filter(Boolean).join(' ') || `${index + 1}행`;
    };
    const head = info.from < 0 ? `기초 재고 ${M.format(info.opening, 2)}` : `첫 실측 재고 ${M.format(sand.rows[info.from]?.actual, 2)}(${at(info.from)})`;
    return `${head} + 입고 ${M.format(info.totalIn, 2)} − 실측 재고 ${M.format(info.stock, 2)}(${at(info.index)})`;
  }
  function reportFoot(current) {
    const who = current ? `작성 ${escape(current.updatedByName || current.createdByName || '')} · 최종 수정 ${escape(kstText(current.updatedAt))}` : '저장 전 계획';
    return `<footer class="ssp-report-foot"><span>${who}</span><span>GS Shift Log · 출력 ${escape(kstText(new Date().toISOString()))}</span></footer>`;
  }
  function reportDoc(title, orientation, body) {
    const css = document.querySelector('link[href*="/efficiency/startup-shutdown.css"]')?.href || '/efficiency/startup-shutdown.css';
    const margin = orientation === 'portrait' ? '10mm' : '8mm';
    return `<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><title>${escape(title)}</title>
        <link rel="stylesheet" href="${escape(css)}">
        <style>@page { size: A4 ${orientation}; margin: ${margin}; } html, body { margin: 0; background: #fff; }
          * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }</style></head>
        <body>${body}</body></html>`;
  }
  /* 노란 참고 사항 상자 배치(REF_BOXES_V1): 각 상자를 그 시간 화살표 근처(상자 왼쪽 = 화살표 − 24)에 두고,
     다음 상자 자리까지 폭을 쓰며 줄을 바꾼다(최소~최대 폭). 앞 상자와 겹치면 오른쪽으로 밀고, 그래프 끝을 넘으면 다음 줄로. */
  const refEm = char => /[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af\u4e00-\u9fff\u203b]/.test(char) ? 1 : /[A-Z0-9#%&@]/.test(char) ? 0.64 : /[a-z]/.test(char) ? 0.54 : /\s/.test(char) ? 0.3 : 0.45;
  function refMeasure(mode) {
    const width = text => [...text].reduce((sum, char) => sum + refEm(char) * mode.font, 0);
    const wrap = (text, max) => text.split('\n').flatMap(paragraph => {
      const lines = [];
      let line = '';
      for (const token of paragraph.split(/(\s+)/).filter(Boolean)) {
        if (width(line + token) <= max) { line += token; continue; }
        if (line.trim()) lines.push(line.trimEnd());
        line = /^\s+$/.test(token) ? '' : token;
        while (width(line) > max) { // 아주 긴 낱말은 글자 단위로 자른다
          let cut = line.length - 1;
          while (cut > 1 && width(line.slice(0, cut)) > max) cut--;
          lines.push(line.slice(0, cut)); line = line.slice(cut);
        }
      }
      if (line.trim() || !lines.length) lines.push(line.trimEnd());
      return lines;
    });
    return { width, wrap };
  }
  function layoutRefs(notes, xHour, W, mode) {
    const { width, wrap } = refMeasure(mode);
    const PAD = 19; // 왼쪽 띠·안쪽 여백
    const boxes = [], rows = [];
    let row = 0, right = -Infinity;
    notes.forEach((note, index) => {
      const ax = xHour(note.hour);
      const nextLeft = index + 1 < notes.length ? xHour(notes[index + 1].hour) - 32 : W - 4;
      const later = (notes.length - index - 1) * (mode.min + 8); // 뒤 상자들이 최소 폭으로 들어갈 자리
      const roomAt = left => Math.min(mode.max, Math.max(mode.min, nextLeft - left, Math.min(mode.pref, W - 4 - later - left)), W - 4 - left);
      let left = Math.max(ax - 24, right + 8, 4), room = roomAt(left);
      if (room < mode.min && right > -Infinity) { row += 1; right = -Infinity; left = Math.max(ax - 24, 4); room = roomAt(left); }
      if (room < mode.min) { room = mode.min; left = Math.max(4, W - 4 - room); }
      const lines = wrap(note.text, room - PAD);
      const boxWidth = Math.min(room, Math.max(96, ...lines.map(line => width(line) + PAD)));
      const height = Math.round(lines.length * mode.line + 10);
      boxes.push({ hour: note.hour, ax, left, width: boxWidth, lines, height, row });
      rows[row] = Math.max(rows[row] || 0, height);
      right = left + boxWidth;
    });
    return { boxes, rows, mode };
  }
  /* 출력(CURVE_PRINT_FOCUS_V1): 노란 상자를 되도록 한 줄에 놓는다 — 시간 순서대로 왼쪽부터, 짧은 글은 한 줄 폭 그대로,
     긴 글끼리 남는 폭을 고르게 나눠(같은 상한) 가장 긴 상자의 줄 수를 줄인다. 상자 왼쪽은 되도록 그 시간 화살표 − 24.
     가장 좁은 폭(rowMin)으로도 한 줄에 다 안 들어가면 시간 순서대로 번갈아(1·3·5… / 2·4·6…) 줄을 나눠, 줄마다 같은 방식으로 놓는다. */
  function packRefsRow(notes, xHour, W, mode) {
    if (!notes.length) return { boxes: [], rows: [], mode };
    const { width, wrap } = refMeasure(mode);
    const PAD = 19, GAP = 8, MIN = mode.rowMin;
    const count = Math.ceil(notes.length / Math.max(1, Math.floor((W - 8 + GAP) / (MIN + GAP))));
    const boxes = [], rows = [];
    for (let row = 0; row < count; row++) {
      const items = notes.filter((note, index) => index % count === row);
      const avail = W - 8 - GAP * (items.length - 1);
      const natural = items.map(note => Math.min(mode.max, Math.max(96, ...note.text.split('\n').map(line => width(line) + PAD))));
      const total = cap => natural.reduce((sum, value) => sum + Math.max(MIN, Math.min(value, cap)), 0);
      let cap = mode.max;
      if (total(cap) > avail) {
        let lo = MIN, hi = mode.max;
        for (let step = 0; step < 30; step++) { const mid = (lo + hi) / 2; if (total(mid) <= avail) lo = mid; else hi = mid; }
        cap = lo;
      }
      const widths = natural.map(value => Math.floor(Math.max(MIN, Math.min(value, cap))));
      let right = 4 - GAP;
      const placed = items.map((note, index) => {
        const rest = widths.slice(index).reduce((sum, value) => sum + value, 0) + GAP * (items.length - 1 - index);
        const ax = xHour(note.hour), left = Math.max(right + GAP, Math.min(ax - 24, W - 4 - rest));
        const lines = wrap(note.text, widths[index] - PAD);
        right = left + widths[index];
        return { hour: note.hour, ax, left, width: widths[index], lines, height: Math.round(lines.length * mode.line + 10), row };
      });
      boxes.push(...placed);
      rows.push(Math.max(...placed.map(box => box.height)));
    }
    return { boxes, rows, mode };
  }
  /* 커브 보고서 아래칸: 개요(줄마다 번호) | 참고 사항(hour를 적지 않은 노란 상자). 둘 다 비면 없음.
     기동은 hour를 적은 노란 상자를 그래프의 그 시간 아래에 그리므로 여기에는 나머지만. 정지는 예전처럼 빈 줄로 나눈 글. */
  function reportBottomParts(plan) {
    const notes = Array.isArray(plan.noteBoxes) ? M.notePlacement(plan).loose.map(box => box.text)
      : String(plan.notes || '').split(/\n\s*\n/).map(text => text.trim()).filter(Boolean);
    const overview = String(plan.overview || '').split('\n').map(line => line.replace(/^\s*\d+[.)]\s*/, '').trim()).filter(Boolean);
    return { notes, overview };
  }
  /* 아래칸 높이 어림(px): 출력에서 그래프 높이를 정할 때 쓴다(실제로 넘치면 인쇄·PDF가 조금 줄여 한 장에 맞춤) */
  function reportBottomHeight(plan, compact = false) {
    const { notes, overview } = reportBottomParts(plan);
    if (!notes.length && !overview.length) return 0;
    const wide = !notes.length || !overview.length;
    const lines = (text, chars) => text.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / chars)), 0);
    if (compact) { // 기동 커브 출력(CURVE_PRINT_FOCUS_V1): 글자 9.5px·줄 13.3, 개요만 있으면 두 단
      const rows = (text, px) => text.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil([...line].reduce((w, char) => w + refEm(char) * 9.5, 0) / px)), 0);
      const overviewCol = wide ? 480 : 380, noteCol = wide ? 1020 / Math.min(notes.length, 3) - 26 : 590 / Math.min(notes.length, 3) - 26;
      const overviewH = overview.length ? 22 + Math.ceil(overview.reduce((sum, line) => sum + rows(line, overviewCol), 0) / (wide ? 2 : 1)) * 13.3 : 0;
      const notesH = notes.length ? 30 + Math.max(...notes.map(text => rows(text, noteCol))) * 13.3 : 0;
      return Math.ceil(Math.max(overviewH, notesH)) + 4;
    }
    const overviewH = overview.length ? 30 + overview.reduce((sum, line) => sum + lines(line, wide ? 150 : 58), 0) * 15.5 : 0;
    const notesH = notes.length ? 42 + Math.max(...notes.map(text => lines(text, wide ? 48 : 30))) * 15.5 : 0;
    return Math.max(overviewH, notesH) + 6;
  }
  function reportBottom(plan) {
    const { notes, overview } = reportBottomParts(plan);
    if (!notes.length && !overview.length) return '';
    return `<section class="ssp-report-bottom${notes.length && overview.length ? '' : ' is-single'}">
          ${overview.length ? `<div class="ssp-report-box"><h2>※ 개요</h2><ol>${overview.map(line => `<li>${escape(line)}</li>`).join('')}</ol></div>` : ''}
          ${notes.length ? `<div class="ssp-report-box"><h2>※ 참고 사항</h2><div class="ssp-report-notes" style="grid-template-columns: repeat(${Math.min(notes.length, 3)}, minmax(0, 1fr))">${notes.map(text => `<div class="ssp-report-note">${escape(text).replace(/\n/g, '<br>')}</div>`).join('')}</div></div>` : ''}
        </section>`;
  }
  /* 커브(가로)는 A4 한 장: 참고 사항이 길거나 PC 글꼴이 커서 넘치면 전체를 조금 줄인다(최소 80%, 그보다 길면 다음 장으로). */
  const ONE_PAGE_H = 730; // A4 가로 210mm − 위아래 여백 8mm = 194mm ≈ 733px
  function fitOnePage(doc) {
    const report = doc?.querySelector('.ssp-report:not(.ssp-report-portrait)');
    if (!report) return;
    report.style.zoom = '';
    const height = report.getBoundingClientRect().height;
    if (height > ONE_PAGE_H) report.style.zoom = String(Math.max(0.8, Math.floor(ONE_PAGE_H / height * 1000) / 1000));
  }
  function printDoc(html) {
    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
    frame.onload = () => {
      const win = frame.contentWindow;
      try { fitOnePage(frame.contentDocument); } catch (_) { /* 못 재면 그대로 */ }
      const done = () => root.setTimeout(() => frame.remove(), 1000);
      win.addEventListener('afterprint', done, { once: true });
      root.setTimeout(() => { win.focus(); win.print(); }, 300); // 스타일이 적용될 시간을 준다
    };
    frame.srcdoc = html;
    document.body.appendChild(frame);
  }
  /* 출력 미리보기: 인쇄하지 않고 A4 모양을 화면 위에 띄운다(가로 한 장 / 세로 — 길면 아래로 이어짐). [인쇄] [PDF 저장] [닫기] */
  function previewDoc(html, { portrait = false, filename = '출력.pdf', returnFocus = null, onError = null } = {}) {
    document.getElementById('sspPreview')?.remove();
    const PAGE_W = portrait ? 794 : 1123, PAGE_H = portrait ? 1123 : 794; // A4(96dpi)
    const layer = document.createElement('div');
    layer.id = 'sspPreview'; layer.className = 'ssp-preview';
    layer.setAttribute('role', 'dialog'); layer.setAttribute('aria-modal', 'true'); layer.setAttribute('aria-label', '출력 미리보기');
    layer.innerHTML = `<div class="ssp-preview-bar"><strong>출력 미리보기</strong><span>${portrait ? 'A4 세로 · 길면 여러 장' : 'A4 가로 한 장'} · 인쇄·PDF와 같은 모양</span>
          <button type="button" class="ssp-primary" data-preview-print>인쇄</button><button type="button" data-preview-pdf>PDF 저장</button><button type="button" data-preview-close>닫기</button></div>
        <div class="ssp-preview-stage"><div class="ssp-preview-paper"><iframe title="출력 미리보기" tabindex="-1"></iframe></div></div>`;
    const frame = layer.querySelector('iframe'), paper = layer.querySelector('.ssp-preview-paper'), stage = layer.querySelector('.ssp-preview-stage');
    frame.style.width = `${PAGE_W}px`; frame.style.height = `${PAGE_H}px`;
    let contentH = PAGE_H;
    // 미리보기에서는 용지 여백도 화면에 그린다.
    frame.srcdoc = html.replace('</style>', ` body { padding: ${portrait ? '38px' : '30px'}; box-sizing: border-box; }</style>`);
    const fit = () => {
      const scale = Math.min(1, (stage.clientWidth - 32) / PAGE_W, (stage.clientHeight - 32) / PAGE_H);
      frame.style.transform = `scale(${scale})`;
      paper.style.width = `${Math.round(PAGE_W * scale)}px`; paper.style.height = `${Math.round(contentH * scale)}px`;
    };
    frame.addEventListener('load', () => {
      try {
        fitOnePage(frame.contentDocument);
        contentH = Math.max(PAGE_H, frame.contentDocument.documentElement.scrollHeight); frame.style.height = `${contentH}px`;
      } catch (_) { /* 높이를 못 재면 한 장 크기 */ }
      fit();
    });
    const close = () => { root.removeEventListener('resize', fit); document.removeEventListener('keydown', onKey, true); layer.remove(); returnFocus?.focus(); };
    const onKey = event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); } };
    layer.addEventListener('click', event => {
      if (event.target === layer || event.target.closest('[data-preview-close]')) close();
      else if (event.target.closest('[data-preview-print]')) printDoc(html);
      else if (event.target.closest('[data-preview-pdf]')) void savePdf(html, { portrait, filename, button: event.target.closest('[data-preview-pdf]'), onError });
    });
    root.addEventListener('resize', fit); document.addEventListener('keydown', onKey, true);
    document.body.appendChild(layer); fit();
    layer.querySelector('[data-preview-close]').focus();
  }

  /* PDF 저장(SSP_PDF_V1): 인쇄와 같은 보고서를 보이지 않는 칸에 그린 뒤 그림(JPEG)으로 바꿔 A4 PDF 파일로 바로 내려받는다.
     인쇄 창을 거치지 않는다. 그림 도구(html2canvas 1.4.1)·PDF 도구(jsPDF 4.2.1)는 처음 누를 때만 이 사이트에서 불러온다(MIT). */
  const PDF_TOOLS = { canvas: '/efficiency/vendor/html2canvas.min.js', pdf: '/efficiency/vendor/jspdf.umd.min.js' };
  const PDF_PAGE = { landscape: { w: 297, h: 210, margin: 8 }, portrait: { w: 210, h: 297, margin: 10 } }; // mm, 인쇄(@page)와 같은 여백
  const PX_MM = 25.4 / 96, PDF_SCALE = 3; // 화면 1px = 0.2646mm, 3배로 그려 작은 글씨도 선명하게
  const toolLoads = new Map();
  let pdfBusy = false;
  function loadTool(src, doc = document) {
    if (doc === document && toolLoads.has(src)) return toolLoads.get(src);
    const promise = new Promise((resolve, reject) => {
      const script = doc.createElement('script');
      script.src = src;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error("PDF 도구를 불러오지 못했습니다. 잠시 뒤 다시 누르거나 [인쇄]에서 'PDF로 저장'을 골라 주세요."));
      doc.head.appendChild(script);
    });
    if (doc === document) { toolLoads.set(src, promise); promise.catch(() => toolLoads.delete(src)); }
    return promise;
  }
  /* 파일 이름: 계획 제목 그대로(Windows에서 못 쓰는 글자만 뺌) */
  function pdfName(name) {
    const clean = String(name || '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120).trim();
    return `${clean || '출력'}.pdf`;
  }
  /* 그래프(SVG)는 색·글씨를 화면 CSS로 정하므로, 그림으로 바꾸기 전에 계산된 값을 직접 적고 고해상도 그림으로 바꿔 끼운다. */
  const SVG_PROPS = ['fill', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-dasharray', 'stroke-opacity', 'stroke-linejoin', 'stroke-linecap',
    'opacity', 'font-family', 'font-size', 'font-weight', 'font-style', 'text-anchor', 'dominant-baseline', 'paint-order', 'visibility'];
  async function flattenSvgs(scope, scale) {
    const doc = scope.ownerDocument, win = doc.defaultView;
    for (const svg of [...scope.querySelectorAll('svg')]) {
      const box = svg.getBoundingClientRect();
      if (!box.width || !box.height) continue;
      const copy = svg.cloneNode(true);
      const from = [svg, ...svg.querySelectorAll('*')], to = [copy, ...copy.querySelectorAll('*')];
      from.forEach((element, index) => {
        const style = win.getComputedStyle(element);
        to[index].setAttribute('style', SVG_PROPS.map(name => `${name}:${style.getPropertyValue(name)}`).join(';'));
      });
      copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      copy.setAttribute('width', String(Math.round(box.width * scale)));
      copy.setAttribute('height', String(Math.round(box.height * scale)));
      const image = new win.Image();
      await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = () => reject(new Error('그래프를 그림으로 바꾸지 못했습니다.')); image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new win.XMLSerializer().serializeToString(copy)); });
      const canvas = doc.createElement('canvas');
      canvas.width = Math.round(box.width * scale); canvas.height = Math.round(box.height * scale);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      const flat = doc.createElement('img');
      flat.alt = svg.getAttribute('aria-label') || '';
      flat.style.cssText = `display:block;width:${box.width}px;height:${box.height}px;`;
      await new Promise(resolve => { flat.onload = resolve; flat.onerror = resolve; flat.src = canvas.toDataURL('image/png'); });
      svg.replaceWith(flat);
    }
  }
  /* 쪽 나누기: 표의 줄·큰 덩어리·나란한 메모 상자 줄이 끝나는 곳에서만 끊는다(제목만 남기지 않음).
     표 중간에서 넘어가면 다음 쪽 맨 위에 표 머리글을 다시 그린다(인쇄와 같게). */
  function pdfPages(report, pageH) {
    const base = report.getBoundingClientRect().top, total = report.getBoundingClientRect().height;
    const bottom = element => element.getBoundingClientRect().bottom - base;
    const points = new Set([total]);
    report.querySelectorAll('tbody tr, tfoot tr').forEach(row => points.add(bottom(row)));
    [...report.children].forEach(element => { if (!element.matches('.ssp-report-title')) points.add(bottom(element)); });
    report.querySelectorAll(':scope > .ssp-report-memos').forEach(grid => {
      const rows = new Map();
      [...grid.children].forEach(box => { const top = Math.round(box.getBoundingClientRect().top); rows.set(top, Math.max(rows.get(top) || 0, bottom(box))); });
      rows.forEach(value => points.add(value));
    });
    const sorted = [...points].filter(value => value > 0).sort((a, b) => a - b);
    const tables = [...report.querySelectorAll('table')].filter(table => table.tHead).map(table => {
      const head = table.tHead.getBoundingClientRect();
      return { headTop: head.top - base, headBottom: head.bottom - base, bottom: bottom(table) };
    });
    const pages = [];
    let top = 0, head = null;
    while (top < total - 0.5 && pages.length < 60) {
      const room = pageH - (head ? head[1] - head[0] : 0);
      if (top + room >= total - 0.5) { pages.push({ top, bottom: total, head }); break; }
      const fits = sorted.filter(value => value > top + 8 && value <= top + room);
      const end = fits.length ? fits[fits.length - 1] : top + room;
      pages.push({ top, bottom: end, head });
      const table = tables.find(item => end > item.headBottom + 0.5 && end < item.bottom - 0.5);
      head = table ? [table.headTop, table.headBottom] : null;
      top = end;
    }
    return pages;
  }
  async function savePdf(html, { portrait = false, filename = '출력.pdf', button = null, onError = null } = {}) {
    if (pdfBusy) return;
    pdfBusy = true;
    const label = button ? button.textContent : '';
    if (button) { button.disabled = true; button.textContent = 'PDF 만드는 중…'; }
    const page = portrait ? PDF_PAGE.portrait : PDF_PAGE.landscape, orientation = portrait ? 'portrait' : 'landscape';
    const boxW = (page.w - page.margin * 2) / PX_MM, boxH = (page.h - page.margin * 2) / PX_MM; // 내용이 들어갈 칸(px)
    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true'); frame.tabIndex = -1;
    frame.style.cssText = `position:fixed;left:-${Math.ceil(boxW) + 400}px;top:0;width:${Math.ceil(boxW) + 40}px;height:${Math.ceil(boxH)}px;border:0;opacity:0;pointer-events:none;`;
    try {
      await loadTool(PDF_TOOLS.pdf);
      const loaded = new Promise(resolve => frame.addEventListener('load', resolve, { once: true }));
      frame.srcdoc = html;
      document.body.appendChild(frame);
      await loaded;
      const doc = frame.contentDocument, win = frame.contentWindow;
      if (doc.fonts?.ready) await doc.fonts.ready;
      const report = doc.querySelector('.ssp-report');
      if (!report) throw new Error('출력할 내용이 없습니다.');
      await flattenSvgs(report, PDF_SCALE);
      frame.style.height = `${Math.ceil(doc.documentElement.scrollHeight) + 20}px`;
      await loadTool(PDF_TOOLS.canvas, doc);
      const rect = report.getBoundingClientRect();
      // 커브(가로)는 한 장: 넘치면 인쇄처럼 줄인다(최소 80%, 그보다 길면 다음 장으로). 세로 표는 여러 장.
      const fit = portrait ? 1 : Math.min(1, Math.max(0.8, boxH / rect.height));
      const canvas = await win.html2canvas(report, { scale: PDF_SCALE, backgroundColor: '#ffffff', logging: false, useCORS: true,
        windowWidth: doc.documentElement.scrollWidth, windowHeight: doc.documentElement.scrollHeight });
      const pages = pdfPages(report, boxH / fit);
      const pdf = new root.jspdf.jsPDF({ orientation, unit: 'mm', format: 'a4', compress: true });
      pdf.setProperties({ title: doc.title || filename.replace(/\.pdf$/, ''), creator: 'GS Shift Log' });
      const S = canvas.width / rect.width; // 실제 배율
      pages.forEach((part, index) => {
        const headH = part.head ? part.head[1] - part.head[0] : 0, bodyH = part.bottom - part.top;
        const sheet = document.createElement('canvas');
        sheet.width = canvas.width; sheet.height = Math.max(1, Math.round((headH + bodyH) * S));
        const ctx = sheet.getContext('2d');
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, sheet.width, sheet.height);
        if (part.head) ctx.drawImage(canvas, 0, Math.round(part.head[0] * S), canvas.width, Math.round(headH * S), 0, 0, canvas.width, Math.round(headH * S));
        const sy = Math.round(part.top * S), sh = Math.min(canvas.height - sy, Math.round(bodyH * S));
        if (sh > 0) ctx.drawImage(canvas, 0, sy, canvas.width, sh, 0, Math.round(headH * S), canvas.width, sh);
        if (index) pdf.addPage('a4', orientation);
        const wMm = rect.width * PX_MM * fit, hMm = (headH + bodyH) * PX_MM * fit;
        pdf.addImage(sheet.toDataURL('image/jpeg', 0.92), 'JPEG', (page.w - wMm) / 2, page.margin, wMm, hMm);
        if (pages.length > 1) { pdf.setFontSize(8); pdf.setTextColor(123, 135, 153); pdf.text(`${index + 1} / ${pages.length}`, page.w - page.margin, page.h - 4, { align: 'right' }); }
      });
      pdf.save(filename);
    } catch (error) {
      const message = error?.message || 'PDF를 만들지 못했습니다.';
      if (onError) onError(message); else root.alert(message);
    } finally {
      frame.remove();
      if (button) { button.disabled = false; button.textContent = label; }
      pdfBusy = false;
    }
  }

  let controller = null;
  root.GSStartupShutdown = {
    selectView: view => { syncStartupMenu(view); controller?.selectView(view); },
    isDirty: () => Boolean(controller?.isDirty())
  };

  /* STARTUP_MENU_GROUP_V2 (12-18 10:53): 효율팀 메뉴 '기동/정지'는 소메뉴 CURVE · 절차서를 접었다 폈다 하는 버튼.
     처음엔 접힘. 누르면 소메뉴가 나오고 다시 누르면 접힌다(누르기만으로는 화면이 바뀌지 않음 — 소메뉴를 눌러야 그 화면).
     효율팀 창을 새로 열면(화면 선택 없음) 다시 접히고, 다른 길로 CURVE·절차서 화면이 열리면 펼쳐서 보여 준다.
     보이기·숨기기와 선택 표시는 CSS가 맡는다(aria-expanded, :has). */
  const STARTUP_MENU_VIEWS = Object.freeze(['startup-shutdown', 'startup-procedure']);
  const startupMenuButton = () => document.getElementById('efficiencyStartupMenuButton');
  function setStartupMenuOpen(open) {
    startupMenuButton()?.setAttribute('aria-expanded', open ? 'true' : 'false');
  }
  function syncStartupMenu(view) {
    if (view === '') setStartupMenuOpen(false);
    else if (STARTUP_MENU_VIEWS.includes(view)) setStartupMenuOpen(true);
  }
  function bindStartupMenu() {
    const parent = startupMenuButton();
    if (!parent || parent.dataset.startupMenuBound === 'true') return;
    parent.dataset.startupMenuBound = 'true';
    if (parent.getAttribute('aria-expanded') !== 'true') setStartupMenuOpen(false);
    parent.addEventListener('click', () => setStartupMenuOpen(parent.getAttribute('aria-expanded') !== 'true'));
  }

  function init() {
    const panel = document.getElementById('efficiencyStartupShutdownView');
    const modal = document.getElementById('efficiencyTeamModal');
    if (!panel || !modal || panel.dataset.sspBound === 'true') return;
    panel.dataset.sspBound = 'true';
    panel.innerHTML = `<div class="ssp">
      <header class="ssp-heading"><h3>기동/정지 CURVE</h3>
        <div class="ssp-top-tabs" role="tablist" aria-label="기동/정지 구분">
          <button type="button" role="tab" data-ssp-top="startup" aria-selected="true">기동</button>
          <button type="button" role="tab" data-ssp-top="shutdown" aria-selected="false">정지</button>
          ${M.conditionReport ? '<button type="button" role="tab" data-ssp-top="condition" aria-selected="false" title="지금 보일러·터빈 상태로 어떤 Start-up인지, 몇 시간 뒤 조건이 바뀌는지">기동 조건</button>' : ''}
        </div></header>
      <section data-ssp-pane="startup">
        <div class="ssp-toprow"><div class="ssp-planbar">
          <label class="ssp-plan-select">기동 계획<select data-ssp-list aria-label="저장된 기동 계획"></select></label>
          <div class="ssp-plan-buttons">
            <button type="button" class="ssp-new-btn" data-ssp-new title="상황(Cold·Warm·Hot)을 고르면 기준 커브가 채워진 새 계획이 열립니다">＋ 새 계획</button>
            <button type="button" class="ssp-phone-reload" data-ssp-reload title="최신 내용 불러오기" aria-label="최신 내용 불러오기">최신 내용 불러오기</button>
            ${editTools('ssp')}
            <button type="button" class="ssp-primary" data-ssp-save>저장</button>
          </div>
        </div>
        <div class="ssp-meta" role="group" aria-label="계획 정보">
          <label class="ssp-title-field">제목<input type="text" maxlength="100" data-ssp-meta="title" placeholder="예: #2 BLR FBHE S/H 2-2 Start-Up Curve (Tube Rupture)"></label>
          ${M.SITUATIONS ? `<label class="ssp-situ-field" title="어떤 상황의 기동 계획인지(목록·팀 표준에 보임). [새 계획]에서 고른 상황이 들어갑니다">상황<select data-ssp-meta="situation"><option value="">상황 없음</option>${situationOptions('startup')}</select></label>` : ''}
          <label class="ssp-unit-field">호기<select data-ssp-meta="unit"><option value="unit1">1호기</option><option value="unit2">2호기</option></select></label>
          <label class="ssp-date-field">작성일<input type="date" data-ssp-meta="documentDate"></label>
        </div></div>
        <div class="ssp-statusbar"><p class="ssp-status" data-ssp-status role="status" aria-live="polite"></p></div>
        <div class="ssp-sub-tabs" role="tablist" aria-label="기동 계획 항목">
          <button type="button" role="tab" data-ssp-sub="curve" aria-selected="true">기동 커브</button>
          <button type="button" role="tab" data-ssp-sub="sand" aria-selected="false">유동사 입고 계획</button>
        </div>
        <section data-ssp-subpane="curve">
          <div class="ssp-curve-settings" data-ssp-curve-settings>
            <label title="보통 보일러 점화 시각을 0시로 둡니다">0시 기준 시각<input type="datetime-local" data-ssp-meta="baseTime" step="60"></label>
            <label title="그래프·표에 보일 hour 범위(0시 기준)">표시 시간<span class="ssp-range"><input type="number" data-ssp-meta="hourFrom" min="-48" max="0" step="1" aria-label="시작 hour"><span>~</span><input type="number" data-ssp-meta="hourTo" min="1" max="168" step="1" aria-label="마지막 hour"><span>hr</span></span></label>
            <button type="button" class="ssp-adv-toggle" data-ssp-adv-toggle aria-expanded="false" aria-controls="sspAdvSettings" title="승온율 기준과 보일러 점화·연료 전환·Tie-in hour를 고칩니다">승온율·주요 시점</button>
            <span class="ssp-adv-summary" data-ssp-adv-summary></span>
            <div class="ssp-adv" id="sspAdvSettings" data-ssp-adv>
            <fieldset class="ssp-heating" title="구간 승온율은 앞 시간 온도가 시작 온도 이상 · 끝 온도 미만일 때 적용합니다. 시작 온도를 비우면 처음부터 끝 온도까지입니다."><legend>승온율 기준 (Cyclone Outlet Temp)</legend>
              <span><input type="number" data-ssp-heating="below" min="1" max="500" step="1" aria-label="구간 승온율">℃/h 구간</span>
              <span class="ssp-heating-range"><input type="number" data-ssp-heating="from" min="0" max="1500" step="1" placeholder="처음" aria-label="구간 시작 온도(비우면 처음부터)">℃ ~ <input type="number" data-ssp-heating="pivot" min="0" max="1500" step="1" aria-label="구간 끝 온도">℃</span>
              <span class="ssp-heating-else">그 외 <input type="number" data-ssp-heating="above" min="1" max="500" step="1" aria-label="구간 밖 승온율">℃/h</span>
            </fieldset>
            <div class="ssp-milestones" title="적은 hour의 '주요 작업 메모'에 자동으로 들어갑니다(따로 적지 않아도 됨)">
              <label>보일러 점화<span class="ssp-range"><input type="number" data-ssp-meta="ignitionHour" min="-48" max="168" step="1" placeholder="예: 0" aria-label="보일러 점화 hour"><span>hr</span></span></label>
              <label title="이 hour에 그래프 세로 점선 '연료 전환'도 그립니다. 유동사 입고 계획 출력의 '연료 전환 전 투입' 합계도 이 hour까지 더합니다">연료 전환<span class="ssp-range"><input type="number" data-ssp-meta="fuelSwitchHour" min="-48" max="168" step="1" placeholder="예: 9" aria-label="연료 전환 hour"><span>hr</span></span></label>
              <label>Tie-in<span class="ssp-range"><input type="number" data-ssp-meta="tieInHour" min="-48" max="168" step="1" placeholder="예: 16" aria-label="Tie-in hour"><span>hr</span></span></label>
            </div>
            </div>
          </div>
          <div class="ssp-actual-bar" data-ssp-actual-bar>
            <strong class="ssp-actual-title">실제 값</strong>
            <label class="ssp-check" title="회사 PC가 DataPARC에서 읽은 1분 값을 계획 곡선 위에 겹쳐 봅니다(계획 = 점선, 실제 = 실선). 표에는 칸마다 실제 값과 계획과의 차이가 나옵니다."><input type="checkbox" data-ssp-actual-show checked>그래프·표에 표시</label>
            <button type="button" class="ssp-ois-fill" data-ssp-actual-fetch>DataPARC에서 가져오기</button>
            <button type="button" data-ssp-actual-edit aria-expanded="false" aria-controls="sspActualEditor">항목 설정</button>
            <span class="ssp-actual-status" data-ssp-actual-status role="status" aria-live="polite"></span>
          </div>
          <section class="ssp-actual-editor" id="sspActualEditor" data-ssp-actual-editor hidden aria-label="실제 값 항목"></section>
          <figure class="ssp-chart" data-ssp-chart></figure>
          <div class="ssp-grid-tools">
            <p class="ssp-hint">엑셀처럼 칸에 바로 입력하세요. 방향키·Enter로 이동하고, 엑셀에서 복사한 여러 칸을 붙여 넣을 수 있습니다. 1:00·8:00·12:00처럼 띄엄띄엄 적어도 선은 이어집니다.</p>
            <div><label class="ssp-check"><input type="checkbox" data-ssp-labels checked>그래프 값 표시</label>
              <label class="ssp-check ssp-rate-toggle" title="끄면 승온율을 넘는 칸과 그래프 점을 빨간색으로 표시하지 않습니다. PC는 계획과 함께 저장되고 인쇄에도 적용됩니다. 휴대폰은 그 휴대폰에만 적용됩니다."><input type="checkbox" data-ssp-rate-marks checked>승온율 초과 표시</label>
              <button type="button" data-ssp-fill title="입력한 두 온도 사이 빈칸을 승온율 기준으로 채웁니다">승온율로 빈칸 채우기</button>
              <button type="button" data-ssp-preview title="인쇄하지 않고 A4 출력 모양(노란 참고 사항 상자·개요 포함)을 화면에서 봅니다">출력 미리보기</button>
              <button type="button" class="ssp-primary" data-ssp-print title="A4 가로 한 장으로 인쇄합니다">인쇄</button>
              <button type="button" data-ssp-pdf title="A4 가로 한 장 PDF 파일로 바로 저장합니다(인쇄 창 없이)">PDF 저장</button></div>
          </div>
          ${colTools('ssp')}
          <div class="ssp-grid-scroll"><table class="ssp-grid" data-ssp-grid></table></div>
          <p class="ssp-rate-note" data-ssp-rate-note></p>
          <div class="ssp-bottom">
          ${arrowSection('ssp')}
          <div class="ssp-extra-inputs">
            <label class="ssp-notes">개요 <small>한 줄에 하나씩, 인쇄하면 번호가 붙습니다</small><textarea data-ssp-meta="overview" rows="4" maxlength="2000" placeholder="정비일정 : 2026.12.12 ~ 2026.12.16&#10;#2 Steam Blowing 실시(BLR Load 60%, Main Steam Pr. 80barg)&#10;저압·고압 수용가 공급 : 고압보조보일러 기동"></textarea></label>
            <section class="ssp-refs" data-ssp-ref-section aria-label="참고 사항(노란 상자)">
              <div class="ssp-section-heading"><h4>참고 사항 <small>노란 상자 · hr를 적으면 그래프에서 그 시간 작업 상자 아래에 붙습니다</small></h4><button type="button" data-ssp-ref-add>상자 추가</button></div>
              <div class="ssp-ref-list" data-ssp-ref-list></div>
            </section>
          </div>
          </div>
        </section>
        <section data-ssp-subpane="sand" hidden>
          <div class="ssp-sand-print"><button type="button" data-ssp-sand-preview title="인쇄하지 않고 A4 세로 출력 모양을 화면에서 봅니다">출력 미리보기</button><button type="button" class="ssp-primary" data-ssp-sand-print title="유동사 입고 계획을 A4 세로로 인쇄합니다">인쇄</button><button type="button" data-ssp-sand-pdf title="유동사 입고 계획을 A4 세로 PDF 파일로 바로 저장합니다(인쇄 창 없이)">PDF 저장</button></div>
          <div class="ssp-sand-layout">
            <div class="ssp-sand-main">
              <div class="ssp-section-heading"><h4>유동사 재고 Balance <span data-ssp-sand-unit></span> <span class="ssp-done-count" data-ssp-done-count hidden></span> <span class="ssp-injected" data-ssp-injected hidden></span></h4>
                <div class="ssp-sand-tools"><span class="ssp-sand-shift" title="입고·사용 시간을 한꺼번에 옮깁니다(앞당기면 -). 0시 기준 시각을 바꾸면 자동으로 옮겨집니다. 기초 재고 줄·완료한 줄은 그대로.">
                  <label>시간 옮기기<input type="text" inputmode="decimal" data-ssp-sand-shift placeholder="예: +15" maxlength="7" aria-label="유동사 입고 계획을 옮길 시간(앞당기면 -)"></label><span>시간</span><button type="button" data-ssp-sand-shift-apply>옮기기</button></span>
                <button type="button" class="ssp-ois-fill" data-ssp-sand-ois>운영정보 재고</button>
                <label class="ssp-opening">기초 재고<span class="ssp-unit-input"><input type="text" inputmode="decimal" data-ssp-opening aria-label="기초 재고 (ton)"><span>ton</span></span></label></div></div>
              <p class="ssp-now-status" data-ssp-sand-now role="status" aria-live="polite" hidden></p>
              <p class="ssp-ois-status" data-ssp-ois-status role="status" aria-live="polite" hidden></p>
              <div class="ssp-grid-scroll"><table class="ssp-sand" data-ssp-sand></table></div>
              <div class="ssp-row-buttons"><button type="button" data-ssp-sand-add>행 추가</button><span class="ssp-hint">완료 체크는 누르면 바로 저장됩니다. 날짜는 1220 → 12월 20일, 시간은 1900 → 19:00처럼 숫자로 입력하세요. 재고 = 기초 재고 + 입고 − 사용 (위에서부터 누적). 재고 칸에 실제 Bed Material 재고를 적으면 그 값(실측)을 쓰고, 그 줄 사용(투입)은 '앞 줄 재고 + 입고 − 실측 재고'로 계산합니다. 새 행은 앞 행 + 1시간으로 시작합니다.</span></div>
              <section class="ssp-memo" aria-label="특이사항·문제사항·전달사항">
                <h4>메모</h4>
                <div class="ssp-memo-grid">${M.MEMO_FIELDS.map(field => `<label>${field.label}<textarea data-ssp-memo="${field.key}" rows="5" maxlength="${M.LIMITS.memoChars}" placeholder="${MEMO_PLACEHOLDERS[field.key]}"></textarea></label>`).join('')}</div>
              </section>
            </div>
            <aside class="ssp-sand-side">
              <h4>물량 계산 <small>재이용·신사 입고</small></h4>
              <div class="ssp-grid-scroll"><table class="ssp-reuse" data-ssp-reuse></table></div>
              <div class="ssp-row-buttons"><button type="button" data-ssp-reuse-add>행 추가</button></div>
              <p class="ssp-hint">물량 = 수량 × 단위중량. 예: Bio 하역 367EA × 0.7ton, 신사 차량 10대 × 30ton</p>
              <label class="ssp-memo-field ssp-side-gap"><span>기사님 연락처 <small>이름·업체·차량·전화번호·메모</small></span>
                <textarea data-ssp-memo="drivers" rows="6" maxlength="${M.LIMITS.memoChars}" placeholder="${MEMO_PLACEHOLDERS.drivers}"></textarea></label>
            </aside>
          </div>
        </section>
        <div class="ssp-savebar" data-ssp-savebar role="status" aria-live="polite" hidden><span class="ssp-savebar-text" data-ssp-savebar-text>저장하지 않은 변경이 있습니다</span>
          <button type="button" class="ssp-primary" data-ssp-savebar-save title="Ctrl+S">저장</button></div>
      </section>
      <section data-ssp-pane="shutdown" data-ssd-root hidden></section>
      <section data-ssp-pane="condition" data-ssc-root hidden></section>
    </div>`;

    const $ = name => panel.querySelector('[data-ssp-' + name + ']');
    /* HEADER_SIMPLE_V1: [더보기] 메뉴, 승온율·주요 시점 접기(처음엔 접음 — 펴 두면 이 PC가 기억) */
    bindMoreMenu(panel, 'ssp');
    const ADV_OPEN_KEY = 'gsShiftLog.startup.advOpen';
    function setAdvOpen(open, remember = true) {
      $('curve-settings').classList.toggle('is-adv-open', open);
      $('adv-toggle').setAttribute('aria-expanded', open ? 'true' : 'false');
      if (remember) { try { localStorage.setItem(ADV_OPEN_KEY, open ? '1' : '0'); } catch { /* 기억 못 해도 화면은 그대로 */ } }
    }
    let advOpen = false;
    try { advOpen = localStorage.getItem(ADV_OPEN_KEY) === '1'; } catch { /* 기본은 접힘 */ }
    setAdvOpen(advOpen, false);
    const picker = planPicker($('list'));
    const state = {
      top: 'startup', sub: 'curve', list: [], listLoaded: false, listRequest: null, planRequest: null, saving: false,
      current: null, plan: M.newPlan('unit2', todayKst()), saved: null, invalid: new Set(), pending: new Set(), message: '', messageKind: '',
      saveAgain: null, // 입고 완료 바로 저장 중에 또 눌렀으면 끝난 뒤 한 번 더(DONE_AUTOSAVE_V1)
      bm: null, // 운영정보 Bed Material 재고를 가져오는 중(BED_MATERIAL_AUTO_V1)
      actual: { key: '', data: null, parts: [], job: null, note: '', kind: '' }, // 실제 값(STARTUP_ACTUAL_V1): 서버에 남은 DataPARC 1분 값
      savedNote: '' // 방금 저장한 내용(저장 막대에 4초)
    };
    state.saved = M.clone(state.plan);
    /* 되돌리기·다시 하기(EDIT_TOOLS_V1): 계획 전체를 단계별로 기억한다. 입력 묶음 이름(editGroup)은 아래 이벤트에서 정한다. */
    let editGroup = '', editSeq = 0, planGen = 0;
    const history = M.createHistory({
      read: () => JSON.stringify(state.plan),
      write: json => { state.plan = JSON.parse(json); state.invalid.clear(); state.pending.clear(); renderCurve(); renderSand(); },
      onChange: () => syncEditButtons()
    });
    const visible = () => modal.classList.contains('is-open') && !panel.hidden;
    // 표 여러 칸 고르기(GRID_RANGE_V1): 기동 커브 표만(정지 표는 shutdown-plan.js)
    const range = createGridRange({ scope: panel.querySelector('[data-ssp-subpane="curve"]'), table: () => $('grid'), bar: $('range'),
      write: pairs => writeCells(pairs), message: (text, kind = 'dirty') => setMessage(text, kind), enabled: () => !isPhone() });
    const authHeaders = (extra = {}) => {
      try { return typeof root.getShiftLogAuthHeaders === 'function' ? root.getShiftLogAuthHeaders(extra) : { Accept: 'application/json', ...extra }; }
      catch (_) { return { Accept: 'application/json', ...extra }; }
    };
    const signedIn = () => /^Bearer\s+\S+/i.test(String(authHeaders().Authorization || ''));
    const isDirty = () => !M.same(state.plan, state.saved) || state.invalid.size > 0 || state.pending.size > 0;
    /* 승온율 초과 빨간 표시: PC는 계획에 저장(rateMarks), 휴대폰은 저장할 수 없으므로 이 휴대폰에만 기억한다.
       휴대폰에서 고른 적이 없으면 계획(PC에서 저장한 값)을 따른다. */
    const PHONE_RATE_KEY = 'gsShiftLog.startup.rateMarksPhone';
    let phoneRateMarks = null;
    try { const saved = root.localStorage?.getItem(PHONE_RATE_KEY); phoneRateMarks = saved === 'on' ? true : saved === 'off' ? false : null; } catch (_) { phoneRateMarks = null; }
    const requestId = () => root.crypto?.randomUUID ? root.crypto.randomUUID()
      : Array.from(root.crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');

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

    /* ---------------- 상태 표시 ---------------- */
    function setMessage(message, kind = '') { state.message = message; state.messageKind = kind; renderStatus(); }
    function renderStatus() {
      history.note(editGroup); // 바뀐 내용이 있으면 되돌리기 단계로 남긴다(모든 입력이 여기를 지난다)
      const advText = $('adv-summary');
      if (advText) advText.textContent = advSummary(state.plan);
      const dirty = isDirty();
      let text = state.message;
      let kind = state.messageKind;
      if (!text) {
        if (!signedIn()) { text = '로그인 후 사용할 수 있습니다.'; kind = 'error'; }
        else if (state.invalid.size) { text = `알아볼 수 없는 칸(빨간 칸)이 ${state.invalid.size}개 있습니다. 고친 뒤 저장해 주세요.`; kind = 'error'; }
        else if (dirty) { text = state.current ? '변경사항 있음 · 저장 전' : '새 계획 · 저장 전'; kind = 'dirty'; }
        else if (state.current) { text = `저장됨 · ${state.current.updatedByName} ${timeLabel(state.current.updatedAt)}`; kind = 'saved'; }
        else text = '새 계획을 입력하거나 저장된 계획을 선택하세요.';
      }
      $('status').textContent = text;
      $('status').dataset.state = kind;
      const busy = Boolean(state.saving || state.planRequest);
      $('save').disabled = busy || !signedIn() || (!dirty && Boolean(state.current));
      /* 저장 막대(SAVE_BAR_V1): 화면 아래에 붙어 따라오는 저장 상태(PC, 로그인). 위쪽 저장 단추와 같은 동작.
         고친 내용 있음 [저장] → 저장 중… → ✓ 저장됨(4초 뒤 사라짐) / 저장 못 함 [다시 저장] */
      const bar = state.saving ? 'saving' : dirty ? (kind === 'error' ? 'error' : 'dirty') : state.savedNote ? 'saved' : '';
      const barKind = signedIn() && !isPhone() ? bar : '';
      $('savebar').hidden = !barKind;
      $('savebar').dataset.state = barKind;
      $('savebar-text').textContent = { saving: '저장 중…', dirty: '저장하지 않은 변경이 있습니다', saved: state.savedNote, error: text }[barKind] || '';
      $('savebar-save').hidden = barKind === 'saving' || barKind === 'saved';
      $('savebar-save').textContent = barKind === 'error' ? '다시 저장' : '저장';
      $('savebar-save').disabled = busy;
      $('delete').disabled = busy || !state.current;
      panel.querySelectorAll('[data-ssp-reload]').forEach(button => { button.disabled = busy || !state.current; }); // 메뉴 + 휴대폰 ↻
      $('new').disabled = busy;
      $('list').disabled = busy;
      syncEditButtons();
      syncOisButton();
      picker.sync();
      panel.toggleAttribute('aria-busy', busy);
    }
    function syncEditButtons() {
      const busy = Boolean(state.saving || state.planRequest);
      $('undo').disabled = busy || !history.canUndo();
      $('redo').disabled = busy || !history.canRedo();
      $('copy').disabled = busy || !state.current;
      $('history').disabled = busy || !state.current;
      syncTemplateButton($('template'), { busy, current: state.current, dirty: isDirty(), signedIn: signedIn() });
    }

    /* ---------------- 목록 ---------------- */
    function renderList() {
      const select = $('list');
      const options = [`<option value="">${state.current ? '— 새 계획 —' : '— 새 계획 (저장 전) —'}</option>`];
      for (const item of state.list) options.push(planOption(item));
      if (state.current && !state.list.some(item => item.id === state.current.id)) options.push(planOption(state.current));
      select.innerHTML = options.join('');
      select.value = state.current ? String(state.current.id) : '';
      fitPlanSelect(select); // 고른 계획은 제목만(잘리지 않게), 마우스를 올리면 전체 이름
      picker.sync();
    }
    async function loadList() {
      if (!signedIn() || state.listRequest) { renderStatus(); return; }
      state.listRequest = (async () => {
        try {
          const payload = await request(API + '?kind=startup', { method: 'GET' });
          if (!Array.isArray(payload.items)) throw new Error('계획 목록 응답을 확인하지 못했습니다.');
          state.list = payload.items; state.listLoaded = true;
          renderList();
          openLatestIfIdle();
        } catch (error) {
          setMessage(error.message || '계획 목록을 불러오지 못했습니다.', 'error');
        } finally { state.listRequest = null; }
      })();
      return state.listRequest;
    }

    /* 화면을 열면 가장 최근에 저장한 계획을 바로 보여 준다(목록은 최근 수정 순).
       이미 열어 둔 계획이 있거나 입력 중인 내용이 있으면 그대로 둔다. '새 계획'을 누른 뒤에는 화면을 다시 열 때까지 열지 않는다. */
    function openLatestIfIdle() {
      if (!state.autoOpen) return;
      state.autoOpen = false;
      if (state.current || state.planRequest || isDirty() || !state.list.length) return;
      void openPlan(state.list[0].id);
    }

    /* ---------------- 계획 열기 ---------------- */
    /* keepHistory: 저장 직후처럼 같은 계획을 이어서 고칠 때는 되돌리기 단계를 남긴다(다른 계획·새 계획은 처음부터). */
    const currentOf = item => item ? { id: item.id, revision: item.revision, title: item.title, createdById: item.createdById, createdByName: item.createdByName, updatedByName: item.updatedByName, updatedAt: item.updatedAt } : null;
    function applyPlan(item, plan, { keepHistory = false } = {}) {
      if (!keepHistory) planGen += 1; // 운영정보 재고 채우기가 끝났을 때 같은 계획인지 확인(BED_MATERIAL_AUTO_V1)
      state.current = currentOf(item);
      state.plan = M.withDefaults(plan);
      // 유동사 표를 0시 기준 시각에 맞춘다(SAND_ANCHOR_V1). 옮긴 줄이 있으면 '저장 전'으로(PC에서 저장), 기준만 적은 거면 저장된 것과 같게.
      const aligned = M.alignSand(state.plan, { guess: true });
      state.saved = M.withDefaults(plan);
      if (!aligned.moved || isPhone()) M.alignSand(state.saved, { guess: true });
      state.invalid.clear();
      state.pending.clear();
      if (keepHistory) history.rebase(); else { history.reset(); range.reset(); }
      renderAll();
      announceBase();
      return aligned;
    }
    /* 절차서 기준 시각 연동(PROC_BASE_LINK_V1): 0시·보일러 점화 hr가 바뀌거나 계획을 열면 절차서에 알린다 */
    const announceBase = () => root.dispatchEvent(new CustomEvent('gs-startup-base'));
    /* 유동사 표를 0시에 맞춰 옮겼을 때 알림(SAND_ANCHOR_V1) */
    function alignText({ minutes, moved }, opened, saved = false) {
      const base = state.plan.baseTime, when = `${Number(base.slice(5, 7))}/${Number(base.slice(8, 10))} ${base.slice(11, 16)}`;
      const verb = minutes > 0 ? (saved ? '늦춰 저장했습니다' : '늦췄습니다') : (saved ? '앞당겨 저장했습니다' : '앞당겼습니다');
      return `${opened ? `0시 기준 시각(${when})에 맞춰 유동사 입고 계획 시간을` : '유동사 입고 계획 시간도'} ${spanLabel(minutes)} ${verb}(${moved}줄 · 기초 재고·완료 줄은 그대로)${saved ? '' : ' · 저장 전'}`;
    }
    function confirmDiscard(action) {
      if (!isDirty()) return true;
      return root.confirm(`저장하지 않은 변경사항이 있습니다. ${action} 입력한 내용이 사라집니다. 계속할까요?`);
    }
    /* 상황 제목(SITUATION_PICKER_V1): 자동 제목 그대로면 0시·호기·상황을 바꿀 때 따라간다(직접 고친 제목은 그대로) */
    const autoTitle = () => M.situationTitle?.('startup', state.plan) || '';
    function followTitle(before) {
      const title = String(state.plan.title || '').trim(), next = autoTitle();
      if (next && (!title || title === before)) state.plan.title = next;
    }
    /* [새 계획] → 상황 고르기 창. 만든 계획은 '저장 전'(나가려 하면 확인).
       options(기동 조건 탭 START_CONDITION_V1): unit = 추천 호기, hint = { situation, reason, hours, temp } — 지금은 창이 GSStartupCondition으로 직접 판단(hint는 예전 파일용) */
    function openSituation(button, options = {}) {
      if (!M.standardPlan) { // 예전 모델 파일이 남아 있으면 원래처럼 빈 계획
        if (!confirmDiscard('새 계획을 열면')) return;
        applyPlan(null, M.newPlan(state.plan.unit, todayKst())); setMessage('');
        panel.querySelector('[data-ssp-meta="title"]').focus();
        return;
      }
      situationDialog({ kind: 'startup', unit: options.unit || state.plan.unit, list: state.list, request, returnFocus: button, hint: options.hint || null, onCreate: (plan, info) => {
        if (!confirmDiscard('새 계획을 만들면')) return false;
        state.autoOpen = false;
        applyPlan(null, plan);
        state.saved = M.withDefaults(M.newPlan(plan.unit, todayKst())); // 저장 전 새 계획
        setMessage(situationMade(plan, info), 'dirty');
        root.setTimeout(() => { const title = panel.querySelector('[data-ssp-meta="title"]'); title?.focus(); title?.select(); }, 0);
      } });
    }
    function openTemplate(button) {
      if (!state.current || isDirty()) return;
      templateDialog({ kind: 'startup', current: state.current, plan: state.plan, request, requestId, returnFocus: button,
        onDone: item => setMessage(`팀 표준 '${item?.name || ''}'(으)로 등록했습니다 · [새 계획]에서 '${situationName(item?.situation)}'을(를) 고르면 모두가 볼 수 있습니다`, 'saved') });
    }
    async function openPlan(id) {
      if (!id) { applyPlan(null, M.newPlan(state.plan.unit, todayKst())); setMessage(''); return; }
      const controllerToken = {};
      state.planRequest = controllerToken; renderStatus();
      setMessage('계획을 불러오는 중…');
      try {
        const payload = await request(API + '?id=' + encodeURIComponent(id), { method: 'GET' });
        if (state.planRequest !== controllerToken) return;
        if (!payload.item?.plan || payload.item.id !== Number(id)) throw new Error('선택한 계획과 응답이 다릅니다. 다시 선택해 주세요.');
        state.planRequest = null;
        const aligned = applyPlan(payload.item, payload.item.plan);
        // 유동사 표를 0시에 맞춰 옮겼으면 PC(로그인)는 바로 저장한다(SAND_ANCHOR_SAVE_V1) — '저장 전'으로 남아 매번 저장을 누르지 않게
        if (aligned.moved && !isPhone() && signedIn()) void save({ note: { index: -1, text: alignText(aligned, true, true), fail: '유동사 시간 맞춤을 저장하지 못했습니다' } });
        else if (aligned.moved && !isPhone()) setMessage(alignText(aligned, true), 'dirty'); else setMessage('');
      } catch (error) {
        if (state.planRequest !== controllerToken) return;
        state.planRequest = null;
        renderList();
        setMessage(error.message || '계획을 불러오지 못했습니다.', 'error');
      }
    }

    /* ---------------- 저장·삭제 ---------------- */
    /* 입고 완료 체크는 누르면 바로 저장(DONE_AUTOSAVE_V1): 저장된 계획 + PC + 로그인일 때. 다른 고친 내용이 있으면 함께 저장된다.
       저장 중에 또 누르면 끝난 뒤 한 번 더 저장. 새 계획(제목 등을 아직 저장 안 함)은 저장 단추·저장 막대로. */
    function autoSaveDone(index, done) {
      if (!state.current || !signedIn() || isPhone()) return;
      const row = state.plan.sand.rows[index] || {}, day = /^\d{4}-\d{2}-\d{2}$/.test(row.date || '') ? `${Number(row.date.slice(5, 7))}/${Number(row.date.slice(8, 10))} ` : '';
      const note = { index, text: `${day}${row.clock ? row.clock + ' ' : ''}${done ? '입고 완료를 저장했습니다' : '입고 완료 해제를 저장했습니다'}` };
      if (state.saving) { state.saveAgain = note; return; }
      void save({ note });
    }
    async function save({ note = null } = {}) {
      if (state.saving) return;
      // 입력 중인 날짜·시간 칸이 있으면 먼저 정리한다(blur 때 change가 먼저 실행됨).
      if (panel.contains(document.activeElement) && document.activeElement.matches('input')) document.activeElement.blur();
      state.pending.clear();
      if (state.invalid.size) { setMessage(`알아볼 수 없는 칸(빨간 칸)이 ${state.invalid.size}개 있습니다. 고친 뒤 저장해 주세요.`, 'error'); return; }
      const plan = M.canonical(state.plan);
      if (!plan.title) { setMessage('제목을 입력해 주세요.', 'error'); panel.querySelector('[data-ssp-meta="title"]').focus(); return; }
      state.saving = true; setMessage('저장 중…');
      try {
        const body = state.current
          ? { plan, expectedRevision: state.current.revision, requestId: requestId() }
          : { kind: 'startup', plan, requestId: requestId() };
        const url = state.current ? API + '?id=' + state.current.id : API;
        const payload = await request(url, {
          method: state.current ? 'PUT' : 'POST',
          headers: { 'Content-Type': 'application/json', 'X-ShiftLog-Client': 'desktop' },
          body: JSON.stringify(body)
        });
        if (!payload.item?.plan) throw new Error('저장 결과를 확인하지 못했습니다. 최신 내용 불러오기로 확인해 주세요.');
        const { plan: savedPlan, ...summary } = payload.item;
        state.list = [summary, ...state.list.filter(item => item.id !== summary.id)];
        state.saving = false;
        /* 저장하는 사이에 고친 내용(또 누른 완료 체크, 입력 중인 칸)은 지우지 않는다: 저장된 기준(revision·saved)만 바꾸고 화면은 그대로.
           완료 바로 저장도 화면을 다시 그리지 않는다(입력하던 칸·스크롤 그대로). 그 밖에는 서버가 정리한 모양으로 다시 그린다. */
        if (note || !M.same(state.plan, plan) || state.pending.size || state.invalid.size) {
          state.current = currentOf(payload.item);
          state.saved = M.withDefaults(savedPlan);
          renderList();
        } else applyPlan(payload.item, savedPlan, { keepHistory: true });
        const done = `${note?.text || '저장했습니다'} · ${summary.updatedByName} ${timeLabel(summary.updatedAt)}`;
        flashSaved(done);
        if (isDirty()) setMessage(`${done} · 그 뒤에 고친 내용은 저장 전`, 'dirty'); // 저장하는 사이에 고친 칸이 있으면
        else setMessage(done, 'saved');
        if (note) flashSandRow(note.index); // 바로 저장한 완료 줄을 잠깐 초록으로
        const again = state.saveAgain; state.saveAgain = null;
        if (again && isDirty()) void save({ note: again });
      } catch (error) {
        state.saving = false; state.saveAgain = null;
        setMessage(`${note ? `${note.fail || '입고 완료를 저장하지 못했습니다'} — ` : ''}${error.message || '저장하지 못했습니다. 입력한 내용은 그대로 있습니다.'}`, 'error');
      }
    }
    let savedTimer = 0;
    function flashSaved(text) {
      state.savedNote = text;
      root.clearTimeout(savedTimer);
      savedTimer = root.setTimeout(() => { state.savedNote = ''; renderStatus(); }, 4000);
    }
    function flashSandRow(index) {
      const row = $('sand').querySelector(`tbody tr[data-index="${index}"]`);
      if (!row) return;
      row.classList.remove('is-saved-flash'); void row.offsetWidth; row.classList.add('is-saved-flash');
    }
    /* Ctrl+S: 저장 버튼을 누를 수 있을 때만(변경사항이 없거나 저장 중이면 그대로) */
    function saveByKey() { if (!$('save').disabled) void save(); }

    /* ---------------- 되돌리기·다시 하기·복사해서 새로 (EDIT_TOOLS_V1) ---------------- */
    function stepHistory(back) {
      if (state.saving || state.planRequest) return; // 저장·불러오는 중에는 기다린다
      const before = state.plan, focused = focusKey(document.activeElement);
      if (!(back ? history.undo() : history.redo())) { setMessage(back ? '되돌릴 내용이 없습니다.' : '다시 할 내용이 없습니다.'); return; }
      editGroup = '';
      // 바뀐 곳을 보여 준다: 유동사 계획이 바뀌었으면 그 탭, 표 값이면 그 칸(노랗게 표시), 아니면 커서를 있던 칸에 둔다.
      const sandChanged = JSON.stringify(before.sand) !== JSON.stringify(state.plan.sand);
      if (sandChanged !== (state.sub === 'sand')) selectSub(sandChanged ? 'sand' : 'curve');
      const cell = sandChanged ? null : firstChangedCell(before, state.plan, M.SERIES.map(item => item.key), 'events');
      const target = cell ? panel.querySelector(`[data-ssp-cell="${cell.key}"][data-hour="${cell.hour}"]`) : null;
      if (target) revealField(target);
      else if (focused) panel.querySelector(focused)?.focus({ preventScroll: true });
      const word = back ? '되돌렸습니다' : '다시 했습니다';
      setMessage(isDirty() ? `${word} · 변경사항 있음 · 저장 전` : `${word} · 저장된 내용과 같습니다`, isDirty() ? 'dirty' : 'saved');
    }
    function copyPlan() {
      if (!state.current) return;
      if (isDirty() && !root.confirm('저장하지 않은 변경사항은 지금 계획에 저장되지 않고 복사본에만 들어갑니다. 계속할까요?')) return;
      const copy = M.clone(state.plan);
      copy.title = `${String(copy.title || '').trim()} (복사)`.trim().slice(0, 100);
      copy.documentDate = todayKst();
      (copy.sand?.rows || []).forEach(row => { row.done = false; delete row.actual; delete row.actualAt; }); // 입고 완료 표시·실측 재고(운영정보 시각 포함)는 새 계획에서 다시
      state.current = null;
      state.plan = M.withDefaults(copy);
      state.saved = M.withDefaults(M.newPlan(copy.unit, todayKst())); // 저장 전 새 계획
      state.invalid.clear(); state.pending.clear();
      history.reset();
      renderAll();
      setMessage('복사본을 만들었습니다 · 제목·0시 기준 시각을 고쳐 저장하면 새 계획으로 저장됩니다(원래 계획은 그대로).', 'dirty');
      const title = panel.querySelector('[data-ssp-meta="title"]');
      title.focus(); title.select();
    }
    async function remove() {
      if (!state.current || state.saving) return;
      if (!root.confirm(`'${state.current.title}' 계획을 삭제할까요? 목록에서 사라집니다.`)) return;
      state.saving = true; setMessage('삭제 중…');
      try {
        await request(`${API}?id=${state.current.id}&revision=${state.current.revision}`, { method: 'DELETE', headers: { 'X-ShiftLog-Client': 'desktop' } });
        const id = state.current.id;
        state.list = state.list.filter(item => item.id !== id);
        state.saving = false;
        applyPlan(null, M.newPlan(state.plan.unit, todayKst()));
        setMessage('삭제했습니다.', 'saved');
      } catch (error) {
        state.saving = false;
        setMessage(error.message || '삭제하지 못했습니다.', 'error');
      }
    }

    /* ---------------- 메타·설정 입력 ---------------- */
    function renderMeta() {
      const plan = state.plan;
      panel.querySelectorAll('[data-ssp-meta]').forEach(input => {
        const key = input.dataset.sspMeta;
        const value = plan[key] ?? '';
        if (input.value !== String(value)) input.value = String(value);
      });
      panel.querySelectorAll('[data-ssp-heating]').forEach(input => { const value = plan.heating[input.dataset.sspHeating]; input.value = finite(value) ? String(value) : ''; });
      $('rate-marks').checked = marksOn();
      $('sand-unit').textContent = `(#${unitNo(plan.unit)}호기)`;
    }
    panel.addEventListener('change', event => {
      const input = event.target;
      if (input.matches('[data-ssp-clock]')) { commitClockCell(input); return; }
      if (input.matches('select[data-ssp-arrow-color]') && pickArrowStyle(state.plan, input, 'ssp')) { // 화살표 색(ARROW_COLOR_V1)
        renderArrows(); renderChart(); renderStatus(); arrowStyleFocus(panel, input, 'ssp'); return;
      }
      if (input.closest('.ssp-delay')) { updateDelayPreview(); return; } // 입고 미루기 입력(SAND_DELAY_V1)
      if (input.matches('[data-ssp-sand-done]')) {
        const row = state.plan.sand.rows[Number(input.dataset.index)];
        if (row) { row.done = input.checked; input.closest('tr').classList.toggle('is-done', row.done); paintSandRows(); renderDoneCount(); paintNowSand(); state.message = ''; renderStatus(); autoSaveDone(Number(input.dataset.index), row.done); }
        return;
      }
      if (input.matches('[data-ssp-sand-field="date"], [data-ssp-sand-field="clock"]')) {
        state.pending.delete(`${input.dataset.sspSandField}:${input.dataset.index}`);
        updateSandCell(input); return;
      }
      if (input.matches('[data-ssp-meta="hourFrom"], [data-ssp-meta="hourTo"]')) {
        const from = Math.trunc(Number(panel.querySelector('[data-ssp-meta="hourFrom"]').value));
        const to = Math.trunc(Number(panel.querySelector('[data-ssp-meta="hourTo"]').value));
        const next = Number.isFinite(from) && Number.isFinite(to) ? M.rangeHours(state.plan, from, to) : [];
        if (!Number.isFinite(from) || !Number.isFinite(to) || from < M.LIMITS.hourMin || from > 0 || to < 1 || to > M.LIMITS.hourMax || next.length > M.LIMITS.maxHours) {
          setMessage(`표시 시간은 ${M.LIMITS.hourMin}~0 시작, 1~${M.LIMITS.hourMax} 끝, 최대 ${M.LIMITS.maxHours}칸입니다.`, 'error');
          renderMeta(); return;
        }
        const shown = new Set(next);
        const outside = M.SERIES.some(item => Object.keys(state.plan.series[item.key]).some(key => !shown.has(Number(key)))) ||
          Object.keys(state.plan.events).some(key => !shown.has(Number(key)));
        if (outside && !root.confirm('범위 밖으로 나가는 칸의 값은 저장할 때 지워집니다. 계속할까요?')) { renderMeta(); return; }
        M.setHours(state.plan, next); // 범위 안에서 지운 칸은 그대로, 넓힌 쪽은 한 시간씩 칸을 더함
        clearInvalid(key => key.startsWith('curve:'));
        setMessage(''); renderCurve();
      } else if (input.matches('[data-ssp-meta="unit"]')) {
        /* 상황으로 만든 계획(SITUATION_PICKER_V1)은 Load 줄이 '기동하는 보일러' 기준이라 호기를 바꾸면 #1·#2 Load도 바꾼다(긴급정비 커브와 같음) */
        const before = autoTitle(), unit = input.value === 'unit1' ? 'unit1' : 'unit2';
        const swap = Boolean(state.plan.situation) && unit !== state.plan.unit;
        if (swap) [state.plan.series.load1, state.plan.series.load2] = [state.plan.series.load2 || {}, state.plan.series.load1 || {}];
        state.plan.unit = unit;
        followTitle(before);
        if (swap) { state.message = '호기를 바꿔 #1·#2 Load 줄도 바꿨습니다 · 저장 전 · Ctrl+Z로 되돌리기'; state.messageKind = 'dirty'; }
        renderMeta(); renderCurve(); renderStatus();
      } else if (input.matches('[data-ssp-meta="situation"]')) {
        const before = autoTitle();
        if (M.situationOf?.('startup', input.value)) state.plan.situation = input.value; else delete state.plan.situation;
        followTitle(before);
        state.message = ''; renderMeta(); renderChart(); renderStatus();
      } else if (input.matches('[data-ssp-meta="baseTime"]')) {
        /* SAND_FOLLOW_BASE_V1 · SAND_ANCHOR_V1: 0시 기준 시각을 바꾸면 유동사 입고 계획 시간도 같은 만큼 옮긴다(되돌리기 한 번에 같이).
           유동사 표가 맞춰진 0시(sand.anchorTime)와의 차이만큼 — 날짜 칸을 고치다 잠깐 비어도 다시 채울 때 맞춰짐. 기초 재고 줄·완료한 줄은 그대로. */
        const before = autoTitle();
        state.plan.baseTime = input.value || '';
        announceBase();
        const aligned = M.alignSand(state.plan);
        followTitle(before); renderMeta(); // 상황 자동 제목은 0시 달을 따라감(SITUATION_PICKER_V1)
        state.message = aligned.moved ? alignText(aligned, false) : '';
        state.messageKind = aligned.moved ? 'dirty' : '';
        if (aligned.moved) renderSand();
        renderGrid(); renderChart(); renderStatus();
      } else if (input.matches('[data-ssp-meta="documentDate"]')) {
        state.plan.documentDate = input.value || ''; renderChart(); renderStatus();
      } else if (input.matches('[data-ssp-heating]')) {
        // 승온율 기준(HEATING_ZONE_V2): [구간 승온율]℃/h 구간 [시작]℃ ~ [끝]℃, 그 외 [승온율]℃/h — 시작 온도만 비울 수 있음(처음부터)
        const heating = state.plan.heating, key = input.dataset.sspHeating, text = input.value.trim(), value = Number(text);
        if (key === 'from' && text === '') { delete heating.from; setMessage(''); renderRates(); renderChart(); renderStatus(); return; }
        const temperature = key === 'from' || key === 'pivot', [min, max] = temperature ? [0, 1500] : [1, 500];
        const bad = text === '' || !Number.isFinite(value) || value < min || value > max;
        const reversed = !bad && ((key === 'from' && value >= heating.pivot) || (key === 'pivot' && finite(heating.from) && value <= heating.from));
        if (bad || reversed) {
          setMessage(reversed ? `승온 구간은 낮은 온도 ~ 높은 온도로 적어 주세요(예: 270 ~ 550℃).`
            : temperature ? '승온 구간 온도는 0~1500℃입니다.' : '승온율은 1~500℃/h입니다.', 'error');
          input.value = finite(heating[key]) ? String(heating[key]) : ''; return;
        }
        heating[key] = value; setMessage(''); renderRates(); renderChart(); renderStatus();
      } else if (input.matches('[data-ssp-rate-marks]')) {
        if (isPhone()) { setPhoneRateMarks(input.checked); renderRates(); renderChart(); return; } // 휴대폰: 이 휴대폰 화면에만
        if (input.checked) delete state.plan.rateMarks; else state.plan.rateMarks = false; // PC: 기본은 켬, 끈 계획만 false로 저장
        state.message = ''; renderRates(); renderChart(); renderStatus();
      } else if (input.matches('[data-ssp-labels]')) renderChart();
      else if (input.matches('[data-ssp-ref-hour]')) {
        const box = state.plan.noteBoxes[Number(input.dataset.index)];
        if (!box) return;
        const value = input.value.trim() === '' ? null : Number(input.value);
        if (value !== null && (!Number.isInteger(value) || value < M.LIMITS.hourMin || value > M.LIMITS.hourMax)) {
          setMessage(`노란 상자 hour는 ${M.LIMITS.hourMin}~${M.LIMITS.hourMax} 사이 정수로 적어 주세요. 비우면 출력물 아래에 나옵니다.`, 'error');
          input.value = finite(box.hour) ? String(box.hour) : ''; return;
        }
        box.hour = value; setMessage(''); renderChart(); renderStatus();
      } else if (input.matches('[data-ssp-meta="ignitionHour"], [data-ssp-meta="fuelSwitchHour"], [data-ssp-meta="tieInHour"]')) {
        // 주요 시점 hour: 적은 hour의 주요 작업 메모(표·그래프)에 자동으로 들어간다
        const key = input.dataset.sspMeta, name = M.MILESTONES.find(item => item.key === key)?.name || key;
        const value = input.value.trim() === '' ? null : Number(input.value);
        if (value !== null && (!Number.isInteger(value) || value < M.LIMITS.hourMin || value > M.LIMITS.hourMax)) {
          setMessage(`${name}은 ${M.LIMITS.hourMin}~${M.LIMITS.hourMax} 사이 정수 hour로 적어 주세요.`, 'error'); renderMeta(); return;
        }
        state.plan[key] = value;
        if (key === 'ignitionHour') announceBase();
        setMessage(value !== null && !M.hours(state.plan).includes(value) ? `${name} ${value}hr 칸이 표에 없어 그래프에만 표시됩니다. 칸 추가로 넣을 수 있습니다.` : '');
        renderGrid(); renderChart(); renderStatus();
      }
    });
    panel.addEventListener('input', event => {
      const input = event.target;
      if (input.matches('[data-ssp-meta="title"]')) { state.plan.title = input.value; state.message = ''; renderChart(); renderStatus(); }
      else if (input.matches('[data-ssp-ref-text]')) {
        const box = state.plan.noteBoxes[Number(input.dataset.index)];
        if (box) { box.text = input.value.slice(0, M.LIMITS.noteChars); state.message = ''; renderChart(); renderStatus(); }
      }
      else if (input.matches('[data-ssp-meta="overview"]')) { state.plan.overview = input.value.slice(0, 2000); state.message = ''; renderChart(); renderStatus(); }
      else if (input.matches('[data-ssp-cell]')) updateCurveCell(input);
      else if (input.matches('[data-ssp-clock]')) {
        // 일·시간은 칸을 벗어날 때 읽는다. 그 전까지는 '변경사항 있음'으로만 표시.
        state.pending.add(`clock:${input.dataset.sspClock}:${input.dataset.hour}`); state.message = ''; renderStatus();
      }
      else if (input.matches('[data-ssp-sand-field="date"], [data-ssp-sand-field="clock"]')) {
        // 날짜·시간은 칸을 벗어날 때 정리한다. 그 전까지는 '변경사항 있음'으로만 표시.
        state.pending.add(`${input.dataset.sspSandField}:${input.dataset.index}`); state.message = ''; renderStatus();
      }
      else if (input.matches('[data-ssp-sand-field]')) updateSandCell(input);
      else if (input.matches('[data-ssp-reuse-field]')) updateReuseCell(input);
      else if (input.matches('[data-ssp-arrow-field]')) updateArrowCell(input);
      else if (input.matches('[data-ssp-memo]')) { state.plan.sand.memo[input.dataset.sspMemo] = input.value.slice(0, M.LIMITS.memoChars); state.message = ''; renderStatus(); }
      else if (input.matches('[data-ssp-opening]')) {
        const value = M.parseNumber(input.value);
        markInvalid('opening', input, Number.isNaN(value));
        if (!Number.isNaN(value)) state.plan.sand.openingStock = value;
        state.message = ''; renderSandTotals(); renderStatus();
      }
    });

    function markInvalid(key, input, invalid) {
      if (invalid) state.invalid.add(key); else state.invalid.delete(key);
      input.classList.toggle('is-invalid', invalid);
      input.setAttribute('aria-invalid', String(invalid));
    }
    function clearInvalid(test) { [...state.invalid].filter(test).forEach(key => state.invalid.delete(key)); }
    function setPhoneRateMarks(on) {
      phoneRateMarks = on;
      try { root.localStorage?.setItem(PHONE_RATE_KEY, on ? 'on' : 'off'); } catch (_) { /* 저장이 막혀도 지금 화면에는 적용 */ }
    }
    function marksOn() { return isPhone() && phoneRateMarks !== null ? phoneRateMarks : M.rateMarksOn(state.plan); }
    function commitClockCell(input) {
      const kind = input.dataset.sspClock, hour = input.dataset.hour;
      state.pending.delete(`clock:${kind}:${hour}`);
      const ok = readClockCell(state.plan, input, 'ssp');
      markInvalid(`curve:clock:${kind}:${hour}`, input, !ok);
      if (!ok) { setMessage(clockError(kind), 'error'); return; }
      syncClockCells($('grid'), state.plan, 'ssp');
      state.message = ''; renderChart(); renderStatus();
    }

    /* ---------------- 기동 커브 표 ---------------- */
    /* 주요 시점 칸 색(MILESTONE_COLUMNS_V1, 12-18): 보일러 점화(0시 칸과 같은 살구색)·연료 전환(연한 노랑)·Tie-in(연한 파랑) hour 칸 전체.
       hour 머리글 위에는 그래프 세로 점선과 같은 색 띠. 같은 hour에 둘 이상이면 앞의 것. */
    const MILESTONE_CLASS = Object.freeze({ ignitionHour: 'is-ignition', fuelSwitchHour: 'is-fuel', tieInHour: 'is-tiein' });
    function milestoneColumns(plan) {
      const marks = new Map(), unit = plan.unit === 'unit1' ? 1 : 2;
      for (const item of M.MILESTONES) {
        const hour = plan[item.key];
        if (finite(hour) && !marks.has(hour)) marks.set(hour, { cls: MILESTONE_CLASS[item.key], label: item.label(unit) });
      }
      return marks;
    }
    function renderGrid() {
      const plan = state.plan, list = M.hours(plan);
      const clocks = M.columnClocks(plan, list), marks = milestoneColumns(plan);
      const head = (label, cells, cls = '') => `<tr class="${cls}"><th scope="row">${label}</th>${cells.join('')}</tr>`;
      clearInvalid(key => key.startsWith('curve:')); // 표를 계획 값으로 다시 그리므로 알아볼 수 없던 칸 표시도 지운다
      [...state.pending].filter(key => key.startsWith('clock:')).forEach(key => state.pending.delete(key));
      const rows = M.SERIES.map((item, rowIndex) => head(
        `${escape(seriesLabel(item, plan))} <small>${item.unit}</small>`,
        list.map((hour, columnIndex) => {
          const value = plan.series[item.key][String(hour)];
          return `<td${columnAttr(hour, marks)}><input type="text" inputmode="decimal" autocomplete="off" data-ssp-cell="${item.key}" data-hour="${hour}" data-r="${rowIndex}" data-c="${columnIndex}" value="${finite(value) ? String(value) : ''}" aria-label="${escape(seriesLabel(item, plan))} ${hour}hr"></td>`;
        }), 'ssp-row-' + item.key));
      const autoLabels = M.milestoneLabels(plan); // 보일러 점화·연료 전환·Tie-in(위쪽 칸)
      const events = head('주요 작업 <small>메모</small>', list.map((hour, columnIndex) => {
        const typed = plan.events[String(hour)] || '', auto = (autoLabels.get(hour) || []).map(item => item.label).join(' · ');
        return `<td${columnAttr(hour, marks)}><input type="text" maxlength="60" autocomplete="off" data-ssp-cell="events" data-hour="${hour}" data-r="${M.SERIES.length}" data-c="${columnIndex}" value="${escape(typed)}"${auto ? ` placeholder="${escape(auto)}" class="has-auto"` : ''} title="${escape(eventTitle(auto, typed))}" aria-label="${hour}hr 주요 작업"></td>`;
      }), 'ssp-row-events');
      $('grid').innerHTML = `<caption class="ssp-sr-only">시간별 발전량·온도·부하 입력</caption><thead>
        ${head('일', clockCells('date', clocks, 'ssp', marks), 'ssp-head-day')}
        ${head('시간', clockCells('time', clocks, 'ssp', marks), 'ssp-head-time')}
        ${head('hour', list.map(hour => hourHead(hour, 'ssp', marks)), 'ssp-head-hour')}
        </thead><tbody>${rows.join('')}${events}</tbody>`;
      $('col-count').textContent = colCount(list);
      renderRates();
      range.paint(); // 여러 칸 고른 표시를 새 표에 다시
      paintNowGrid();
      paintActualRows();
    }
    /* 지금 시각(NOW_MARKER_V1): 표는 지금이 든 칸의 '시간' 글자를 보라 동그라미로, 유동사 표는 지금 줄을 연한 보라 + '지금'. */
    function paintNowGrid() {
      const grid = $('grid'), now = M.nowColumn(state.plan, M.nowWall());
      grid.querySelectorAll('.is-now').forEach(cell => { cell.classList.remove('is-now'); cell.removeAttribute('data-now'); });
      const cell = now ? grid.querySelector(`input[data-ssp-clock="time"][data-c="${now.column}"]`)?.closest('td') : null;
      if (cell) { cell.classList.add('is-now'); cell.dataset.now = `지금 ${now.text}`; }
    }
    function paintNowSand() {
      const table = $('sand'), wall = M.nowWall(), index = M.sandNowIndex(state.plan.sand, wall);
      table.querySelectorAll('tr.is-now').forEach(row => { row.classList.remove('is-now'); row.removeAttribute('title'); });
      const row = index >= 0 ? table.querySelector(`tbody tr[data-index="${index}"]`) : null;
      if (row) { row.classList.add('is-now'); row.title = `지금 ${M.wallText(wall)}`; }
      // 표 위 한 줄(SAND_NOW_LINE_V1): 계획 시작 전에도 '지금'과 다음 줄·다음 입고까지 남은 시간이 보이게
      const line = $('sand-now'), info = M.sandNowInfo(state.plan.sand, wall);
      line.hidden = !info;
      if (!info) return;
      const at = item => wallLabel(item.at), tons = value => `${M.format(value, 1)}톤`;
      const delivery = info.delivery ? ` · 다음 입고 <b>${escape(at(info.delivery))}</b> ${escape(tons(info.delivery.tons))}${info.delivery.count > 1 ? `(${info.delivery.count}건)` : ''} (${escape(waitLabel(info.delivery.wait))} 후)` : ''; // 같은 시각 입고는 합쳐서(SAND_DELAY_V1)
      const current = info.state === 'now' ? state.plan.sand.rows[info.index] : null;
      const shown = M.sandShown(M.sandBalance(state.plan.sand));
      if (info.state === 'now' && shown.cut !== null && info.index > shown.cut) { // 실측 뒤 줄이면 예상 재고 대신 마지막 실측(SAND_FUTURE_BLANK_V1)
        info.stock = shown.stock;
        info.measuredAt = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(String(shown.row.actualAt || '')) ? `운영 ${shown.row.actualAt.slice(11, 16)}` : `실측 ${shown.row.clock || ''}`.trim();
      }
      line.innerHTML = `<span class="ssp-now-dot"></span><b>지금 ${escape(wallLabel(wall))}</b>` + (
        info.state === 'now' ? ` · <b>${escape(at(info))}</b> 줄${finite(info.stock) ? ` · 재고 ${escape(tons(info.stock))}${info.measuredAt ? `(${escape(info.measuredAt)})` : current && finite(current.actual) ? '(실측)' : ''}` : ''}${current && finite(current.in) && current.in > 0 && !current.done ? ` · 이 시간 입고 ${escape(tons(current.in))}(완료 체크 전)` : ''}${delivery}`
        : info.state === 'wait' ? ` · 다음 줄 <b>${escape(at(info.next))}</b>까지 ${escape(waitLabel(info.next.wait))}${delivery}`
        : ` · 마지막 줄(${escape(at(info.last))})이 지났습니다`);
    }
    const DAYS = ['일', '월', '화', '수', '목', '금', '토'];
    /* 벽시계 ms → '12/19(토) 22:20' */
    function wallLabel(wall) {
      const d = new Date(wall), pad = n => String(n).padStart(2, '0');
      return `${d.getUTCMonth() + 1}/${d.getUTCDate()}(${DAYS[d.getUTCDay()]}) ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
    }
    /* 남은 시간: 25분 · 2시간 40분 · 1일 4시간(분은 올림) */
    function waitLabel(minutes) {
      const total = Math.max(0, Math.ceil(minutes - 1e-9)), days = Math.floor(total / 1440), hours = Math.floor((total % 1440) / 60), mins = total % 60;
      if (days) return `${days}일${hours ? ` ${hours}시간` : ''}`;
      if (hours) return `${hours}시간${mins ? ` ${mins}분` : ''}`;
      return `${mins}분`;
    }
    /* 1분마다(창이 보일 때만): 그래프 지금 선을 옮기고 표·유동사 표의 지금 칸·줄을 다시. 점을 끄는 중에는 그래프를 다시 그리지 않는다. */
    function startNowClock() {
      let minute = '';
      const tick = () => {
        if (document.hidden || !visible()) return;
        const text = M.wallText(M.nowWall());
        if (text === minute) return;
        minute = text;
        if (!dragAxes && state.top === 'startup' && state.sub === 'curve') renderChart();
        paintNowGrid(); paintNowSand();
      };
      root.setInterval(tick, 15000);
      document.addEventListener('visibilitychange', tick);
    }
    // 주요 작업 칸 설명: 자동(위쪽 칸) 글자와 직접 적은 메모
    function eventTitle(auto, typed) { return [auto && `자동(위쪽 칸): ${auto}`, typed].filter(Boolean).join(' / '); }
    function updateCurveCell(input) {
      applyCurveCell(input);
      if (input.dataset.sspCell === 'temp') renderRates();
      state.message = '';
      renderChart(); renderStatus();
    }
    /* 칸 하나를 계획에 넣기(그림은 다시 그리지 않음) */
    function applyCurveCell(input) {
      const key = input.dataset.sspCell, hour = String(input.dataset.hour);
      if (key === 'events') {
        const text = input.value.trim();
        if (text) state.plan.events[hour] = input.value.slice(0, 60); else delete state.plan.events[hour];
        input.title = eventTitle(input.placeholder, input.value);
      } else {
        const value = M.parseNumber(input.value);
        markInvalid(`curve:${key}:${hour}`, input, Number.isNaN(value));
        if (value === null) delete state.plan.series[key][hour];
        else if (!Number.isNaN(value)) state.plan.series[key][hour] = value;
      }
    }
    /* 여러 칸 한꺼번에(고른 칸 지우기·채우기·붙여넣기): 되돌리기 한 단계, 그림은 한 번만 */
    function writeCells(pairs) {
      editGroup = 'range:' + (++editSeq);
      for (const [input, text] of pairs) { input.value = text; applyCurveCell(input); }
      renderRates(); state.message = ''; renderChart(); renderStatus();
    }
    function renderRates() {
      const checks = M.rateChecks(state.plan), marks = marksOn();
      let over = 0;
      panel.querySelectorAll('[data-ssp-cell="temp"]').forEach(input => {
        const check = checks[input.dataset.hour];
        const isOver = Boolean(check?.over);
        if (isOver) over++;
        input.classList.toggle('is-over', isOver && marks);
        input.title = check ? `앞 값 대비 시간당 ${check.rise > 0 ? '+' : ''}${M.format(check.rise)}℃${check.gap > 1 ? ` (${check.gap}시간 평균)` : ''} (기준 ${M.format(check.limit)}℃/h)` : '';
      });
      const rule = escape(M.heatingText(state.plan.heating));
      $('rate-note').innerHTML = !marks
        ? `승온율 초과 빨간 표시를 껐습니다${over ? `(초과 ${over}곳)` : ''} · 기준: ${rule}. 다시 보려면 '승온율 초과 표시'를 켜세요.`
        : over
        ? `<strong>승온율 초과 ${over}곳</strong> · 기준: ${rule} (앞 시간 온도 기준). 빨간 칸에 마우스를 올리면 상승폭이 보입니다.`
        : `승온율 기준: ${rule}. 초과하는 칸은 빨간색으로 표시합니다.`;
      $('rate-note').dataset.over = String(marks && over > 0);
    }

    /* ---------------- 그래프 ----------------
       화면과 인쇄가 같은 그림을 쓴다. width: 그릴 폭(px), plotBottom: 그래프 아래쪽 y(높이). */
    /* 노란 참고 사항 상자 글자 크기·폭: 출력(A4), PC 화면, 휴대폰(그래프를 줄여 보여 주므로 크게 그림) */
    // CURVE_PRINT_FOCUS_V1(사용자 12-21 05:50 '그래프가 중심, 글씨는 컴팩트하게'): 출력은 글자를 줄이고 상자를 넓혀 줄 수를 줄인다
    const REF_MODES = { print: { font: 8.5, line: 10.6, min: 150, pref: 270, max: 400, rowMin: 110 }, screen: { font: 11, line: 14.5, min: 170, pref: 230, max: 340 }, phone: { font: 16, line: 21, min: 250, pref: 330, max: 440 } };
    /* maxHeight(출력): 그래프 전체 높이 한도. 작업 상자·노란 상자가 많으면 그래프(축) 높이를 줄여 A4 한 장에 맞춘다. */
    let dragAxes = null; // 그래프 점을 끄는 동안 축 눈금 고정(POINT_DRAG_V1)
    /* 지금 글자 줄(NOW_LANE_V1): 지금이 그래프 안에 있으면 맨 위에 이 높이만큼 줄을 더 두고 '지금 12/20 16:24'는 그 줄에만 쓴다.
       바로 아래 줄의 보일러 점화·연료 전환·Tie-in 글자와 줄이 달라 지나가도 가리지 않는다. 그래프(축) 높이는 그대로, 그림만 그만큼 길어진다. */
    const NOW_LANE = 18;
    /* ---------------- 실제 값 그리기(STARTUP_ACTUAL_V1, 12-23) ----------------
       회사 PC가 DataPARC에서 읽은 1분 값. 계획 곡선은 진한 점선, 실제 곡선은 그 시각 자리에 연한 실선(사용자 12-23 10:06 '계획 선이 진하고 실제 선이 연하게', 11:53 '원계획은 점선으로').
       발전량은 막대끼리(11:53 'MW는 같은 그래프 형식으로' → 12:54 막대 안 선택): 칸마다 계획 막대(왼쪽 절반) + 그 시각 실제 발전량 막대(오른쪽 절반, 연한 청록).
       실제 값을 안 그리면 예전처럼 칸 폭 그대로 하늘색 막대.
       계획 줄에 연결한 항목은 그 줄에 계획 값이 있을 때만(계획으로 그린 곡선만), 직접 추가한 항목은 늘.
       실제 시점(M.actualMarks, 그래프 범위 안만): LNG 유량으로 보일러 점화, 버너 입구 압력(가스 0)으로 연료전환완료, MOV 열림·닫힘으로 Tie-in·Tie-out.
       실제 연료 전환(시작)은 안 그림(사용자 12-23 16:33 '연료전환완료만 넣자, 두 개 같이 있으니까 헷갈림') — 계획의 '연료 전환' 세로 점선은 그대로.
       같은 일이 여럿이면 계획 시각에 가장 가까운 것(정지부터 그린 계획: 정지 직후 버너 LNG는 점화가 아님, Tie-out이 Tie-in보다 먼저 — 12/22 #2 밸브 정비).
       계획과 비교: 보일러 점화 ↔ 위쪽 '보일러 점화' hr(비었으면 비교 안 함 — 가장 가까운 구간을 고를 때만 0시), 연료전환완료 ↔ 주요 작업 메모 '연료전환완료' hr
       (그런 메모가 없으면 위쪽 '연료 전환' hr, M.fuelDonePlan), Tie-in ↔ 'Tie-in' hr, Tie-out ↔ 주요 작업 메모 'Tie-out' hr.
       요약 줄·그래프 글자는 시각 순서. 화면·출력 같은 그림. */
    const ACTUAL_MARK_STYLE = Object.freeze([
      Object.freeze({ key: 'ignition', name: '보일러 점화', color: '#dc2626', planOf: plan => ({ name: '보일러 점화', hour: plan.ignitionHour }) }),
      Object.freeze({ key: 'fuelDone', name: '연료전환완료', color: '#7c2d12', planOf: plan => M.fuelDonePlan(plan) }),
      Object.freeze({ key: 'tieIn', name: 'Tie-in', color: '#2563eb', planOf: plan => ({ name: 'Tie-in', hour: plan.tieInHour }) }),
      Object.freeze({ key: 'tieOut', name: 'Tie-out', color: '#475569', planOf: plan => ({ name: 'Tie-out', hour: M.tieOutHour(plan) }) })
    ]);
    const ACTUAL_LINE_OPACITY = '.28'; // 실제 곡선(연하게 — 12-25 사용자 '실제선은 조금 더 안 보이는 방향으로' A안: .42 → .28, 굵기 2.6 → 2). 계획 선은 진한 점선
    const PLAN_DASH = '6 4'; // 실제 곡선이 있는 계획 선
    const ACTUAL_OUTPUT_BAR = Object.freeze({ color: '#0891b2', opacity: '.3' }); // 실제 발전량 막대(연한 청록 — 계획 하늘색 막대·#2 Load 파랑과 구별). 12-25 실제 곡선을 연하게 한 만큼 .42 → .3(계획 막대보다 연하게)
    const ACTUAL_GAP_TONE = Object.freeze({ early: ['#eff6ff', '#1d4ed8'], late: ['#fff1e6', '#c2410c'], on: ['#f1f5f9', '#475569'] }); // 차이 배지 [바탕, 글자]: 빠름 파랑 · 늦음 주황 · 계획대로 회색
    /* CURVE_TIDY_V1(사용자 12-25 07:36 '계획선이랑 실제선이랑 정신없어 보임 · 실제 --- 글자가 선이랑 겹쳐서 안 보이는 것도 있어') — 실제 값을 겹쳐 그릴 때만:
       - 실제 시점 글자는 그래프 안에서 빼서 '실제 보일러 점화 18:10'처럼 맨 위 주요 시점 글자 줄 바로 위 한 줄에 둔다(ACTUAL_ROW, 겹치면 한 줄 더).
         계획 비교(빠름·늦음)는 그래프 위 요약 줄과 마우스로. 세로 실선은 그 글자 아래에서 그래프 바닥까지(그래프 안 선·점을 가리지 않음)
       - 실제 곡선은 계획 선 아래에 그린다(계획 점선·점·값 숫자가 위로 또렷이). 투명 대신 같은 연한 색이라 실제 곡선끼리 겹쳐도 진해지지 않는다
       - 계획 값 숫자는 같은 값이 이어지면 처음과 바뀌는 곳에만(출력과 같은 규칙 — 100·67이 줄줄이 붙지 않게), 계획 점은 작게(PLAN_DOT) */
    const ACTUAL_ROW = 18;
    const PLAN_DOT = 0.72;
    const tint = (color, amount) => { // '#rrggbb'를 흰색과 섞은 연한 색(투명도 ACTUAL_LINE_OPACITY로 흰 바탕에 그린 것과 같은 색)
      const hex = /^#([0-9a-f]{6})$/i.exec(String(color || ''));
      if (!hex) return null;
      const n = parseInt(hex[1], 16), mix = c => Math.round(c * amount + 255 * (1 - amount));
      return `#${[n >> 16 & 255, n >> 8 & 255, n & 255].map(c => mix(c).toString(16).padStart(2, '0')).join('')}`;
    };
    const actualDigits = item => item.unit === '℃' ? 0 : 1;
    const signed = (value, digits) => { // 보이는 자리에서 0이면 ±0
      const shown = Math.round(Math.abs(value) * 10 ** digits) / 10 ** digits;
      return shown === 0 ? '±0' : `${value > 0 ? '+' : '−'}${M.format(shown, digits)}`;
    };
    const actualOn = () => Boolean($('actual-show')?.checked && state.actual.data);
    /* 실제 발전량 막대를 그리는지 — 범례 '실제 발전량' 칩용(출력 범례는 그래프보다 먼저 만든다) */
    function outputBars(plan) {
      if (!actualOn()) return false;
      const window = M.actualWindow(plan), item = M.actualShownItems(plan).find(row => row.series === 'output');
      return Boolean(item && window && M.actualItemPoints(item, state.actual.data).some(([wall]) => wall >= window.start && wall <= window.end));
    }
    function actualPlanWall(plan, hour) {
      const c = M.columnClocks(plan, [hour])[0];
      return c ? M.wallMs(c.date, c.time) : Number.NaN;
    }
    /* 실제 시점 목록 — 그래프 범위(표 첫 칸 ~ 마지막 칸) 안 시점만. 그래프 위 요약 줄에는 '보일러 점화 12/22 18:10 [50분 빠름]'처럼
       이름·시각·차이만(CURVE_TIDY_V1 — 사용자 12-25 08:09 '여기가 뭔가 정리가 필요해 보이는데'): 줄 머리 '실제 시점' 하나, 날짜는 앞 시점과 바뀔 때만.
       예전 전체 글 '실제 보일러 점화 12/22 18:10 (계획 19:00 · 50분 빠름)'은 text — 마우스(title)와 그래프 '실제 보일러 점화 18:10' 글자 title. */
    function actualSummary(plan) {
      if (!actualOn()) return [];
      const window = M.actualWindow(plan);
      const planWall = hour => finite(hour) ? actualPlanWall(plan, hour) : Number.NaN;
      const anchors = { ignition: planWall(finite(plan.ignitionHour) ? plan.ignitionHour : 0), tieIn: planWall(plan.tieInHour), tieOut: planWall(M.tieOutHour(plan)) };
      const marks = M.actualMarks(M.actualConfig(plan), state.actual.data, window ? { start: window.start, end: window.end } : null, anchors);
      return ACTUAL_MARK_STYLE.filter(style => finite(marks[style.key])).sort((a, b) => marks[a.key] - marks[b.key]).map(style => {
        const wall = marks[style.key], { name: planName, hour } = style.planOf(plan), planned = finite(hour) ? actualPlanWall(plan, hour) : Number.NaN;
        const gap = Number.isFinite(planned) ? Math.round((wall - planned) / 60000) : null;
        const gapText = gap === null ? '' : Math.abs(gap) < 1 ? '계획대로' : `${waitLabel(Math.abs(gap))} ${gap > 0 ? '늦음' : '빠름'}`;
        const text = `실제 ${style.name} ${M.wallText(wall)}${gap === null ? '' : ` (계획 ${M.wallText(planned).slice(-5)} · ${gapText})`}`;
        const tip = gap === null ? text : `${text} — 계획 '${planName}' ${hour}hr ${M.wallText(planned)}`; // 그래프 글자에 마우스를 올리면
        return { ...style, wall, gap, gapText, text, tip };
      });
    }
    function actualLegend(plan) {
      if (!actualOn()) return '';
      const extra = (outputBars(plan) ? `<span class="ssp-legend-actual-item is-bar"><i style="background:${ACTUAL_OUTPUT_BAR.color}"></i>실제 발전량</span>` : '') +
        M.actualShownItems(plan).filter(item => !item.series && M.actualItemPoints(item, state.actual.data).length)
        .map(item => `<span class="ssp-legend-actual-item"><i style="background:${item.color}"></i>실제 ${escape(item.name)}</span>`).join('');
      // 선 모양은 CSS로(휴대폰 그래프는 .ssp-chart svg 너비를 700px로 고정하므로 범례 안에 svg를 쓰지 않음): 계획 진한 선 · 실제 연한 선
      return `<span class="ssp-legend-actual"><span><i class="ssp-legend-plan-line" aria-hidden="true"></i>계획</span><span><i class="ssp-legend-actual-line" aria-hidden="true"></i>실제</span></span>${extra}`;
    }
    /* 실제 시점 글자 상자 폭(CSS .ssp-actual-mark-text: 굵게 10.5px — 화면·출력 같은 크기): 이 PC 글꼴 그대로 canvas로 잰다(+5% — svg 글자가 조금 더 넓게 그려짐).
       PC마다 글꼴(Pretendard · 맑은 고딕 …)이 달라도 상자가 글자에 맞는다. 못 재면(시험 등) 어림셈. 좌우 여백 6px씩. */
    const ACTUAL_PILL_FAMILY = "Pretendard, 'Noto Sans KR', sans-serif";
    let actualPillCanvas;
    function actualTextWidth(text, size) {
      try {
        if (actualPillCanvas === undefined) actualPillCanvas = document.createElement('canvas').getContext?.('2d') || null;
        if (actualPillCanvas) {
          actualPillCanvas.font = `700 ${size}px ${ACTUAL_PILL_FAMILY}`;
          const width = actualPillCanvas.measureText(text).width;
          if (finite(width) && width > 0) return width * 1.05;
        }
      } catch (error) { actualPillCanvas = null; }
      return [...text].reduce((sum, char) => sum + (/[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af\u4e00-\u9fff]/.test(char) ? 9.8 : /[0-9A-Z#]/.test(char) ? 6.6 : /[ :.\-ilj']/.test(char) ? 3.6 : 6.2), 0) * size / 10.5;
    }
    const actualPillWidth = label => actualTextWidth(label, 10.5) + 12; // '실제 보일러 점화 18:10'(굵게 10.5px, 좌우 6px씩)
    const actualBadgeWidth = gap => actualTextWidth(gap, 9.5) + 10; // 오른쪽 차이 배지 '50분 빠름'(굵게 9.5px, 좌우 5px씩)
    /* 실제 시점 글자 자리(CURVE_TIDY_V1 → 12-25 08:42 사용자 그림 '그냥 이렇게'): '실제 보일러 점화 18:10'처럼 이름 + 시각을
       맨 위 주요 시점 글자 줄(보일러 점화 · 연료 전환 · Tie-in) 바로 위 한 줄(row 1)에 모아 둔다 — 실제 글자끼리 한 줄로 가지런히, 계획 글자와는 안 겹침.
       제 시각 자리(세로선 바로 위)가 먼저. 앞 글자와 겹치면 세로선이 글자 밑에서 곧게 내려가는 만큼만 비키고, 그래도 안 되면 그 위 한 줄(row 2),
       두 줄 다 없으면 상자 끝에서 SHIFT까지 더 비키고 세로선을 글자 밑에서 꺾는다. rows = 쓴 줄 수(1 또는 2) — 그만큼 그래프를 내린다(chartMarkup).
       (07:58 '여기 너무 복잡하지 않음?'은 범례·요약 줄 얘기였음 — 08:09. 잠깐 '실제 18:10'만 두었던 것을 되돌림) */
    function actualPillLayout(plan, list, clocks, { x, X0, X1, pillWidth, badgeWidth }) {
      if (!actualOn()) return { items: [], rows: 0 };
      const stamps = clocks.map(c => M.wallMs(c.date, c.time)), taken = { 1: [], 2: [] }, items = [], GAP = 4, SHIFT = 44;
      const clamp = (value, width) => Math.min(Math.max(value, X0 + width / 2), X1 - width / 2); // 그래프 밖(X0 ~ X1)으로 나가지 않게
      const spot = (row, px, width, limit) => { // 겹치지 않는 가장 가까운 가운데 자리(없으면 undefined)
        const free = cx => taken[row].every(([l, r]) => cx + width / 2 + GAP <= l + 1e-6 || cx - width / 2 - GAP >= r - 1e-6); // 바로 옆 자리(경계)는 소수 오차로 떨어지지 않게
        return [clamp(px, width), ...taken[row].flatMap(([l, r]) => [clamp(l - GAP - width / 2, width), clamp(r + GAP + width / 2, width)])]
          .filter(cx => free(cx) && Math.abs(cx - px) <= limit).sort((a, b) => Math.abs(a - px) - Math.abs(b - px))[0];
      };
      let rows = 0;
      for (const mark of actualSummary(plan)) {
        const index = M.wallIndex(plan, mark.wall, list, stamps);
        if (index === null) continue;
        const px = x(index), label = `실제 ${mark.name} ${M.wallText(mark.wall).slice(-5)}`, badge = mark.gapText || '';
        const main = pillWidth(label), width = main + (badge ? badgeWidth(badge) : 0); // 계획과 비교한 차이는 상자 오른쪽 배지로(DESIGN_POLISH_V1)
        // 세로선이 글자 밑에서 곧게 내려가는 자리 먼저(row 1 → row 2), 없으면 꺾이는 자리(상자 끝에서 SHIFT까지), 그래도 없으면 row 2 어디든
        const straight = width / 2 - 3;
        const [row, cx] = [[1, straight], [2, straight], [1, straight + SHIFT], [2, straight + SHIFT], [2, Infinity]].map(([r, limit]) => [r, spot(r, px, width, limit)])
          .find(([, value]) => value !== undefined) || [2, clamp(px, width)];
        taken[row].push([cx - width / 2, cx + width / 2]);
        rows = Math.max(rows, row);
        items.push({ mark, px, cx, width, row, label, main, badge });
      }
      return { items, rows };
    }
    function actualOverlay(plan, list, clocks, { x, yLeft, yRight, Y0, Y1, forPrint, pills }) {
      const none = { planned: new Set(), outputPoints: null, under: '', paths: '', hits: '', pills: '' };
      if (!actualOn()) return none;
      const config = M.actualConfig(plan), stamps = clocks.map(c => M.wallMs(c.date, c.time));
      const xWall = wall => { const index = M.wallIndex(plan, wall, list, stamps); return index === null ? null : x(index); };
      const planned = new Set(), paths = [], hits = []; // planned: 실제 곡선을 그린 계획 줄(계획은 진한 점선)
      let outputPoints = null; // 실제 발전량은 선 대신 막대(그래프 막대 그리는 곳에서 칸마다)
      M.actualShownItems(plan, config).forEach(item => {
        const points = M.actualItemPoints(item, state.actual.data);
        if (item.series === 'output') { if (points.some(([wall]) => xWall(wall) !== null)) outputPoints = points; return; }
        const y = item.axis === 'left' ? yLeft : yRight;
        let d = '', lastX = 0, lastY = 0, lastWall = null, open = false;
        for (const [wall, value] of points) {
          const px = xWall(wall);
          if (px === null) { open = false; continue; }
          const py = Math.min(Math.max(y(value), Y0 - 2), Y1 + 2);
          if (!open || wall - lastWall > 10 * 60000) { d += `M${px.toFixed(1)} ${py.toFixed(1)}`; open = true; lastX = px; lastY = py; } // 10분 넘게 빈 곳은 끊는다
          else if (Math.abs(px - lastX) >= 0.8 || Math.abs(py - lastY) >= 1.2) { d += `L${px.toFixed(1)} ${py.toFixed(1)}`; lastX = px; lastY = py; }
          lastWall = wall;
        }
        if (!d) return;
        if (item.series) planned.add(item.series);
        const light = tint(item.color, Number(ACTUAL_LINE_OPACITY)); // 같은 연한 색(겹쳐도 안 진해짐). 색 글자가 #rrggbb가 아니면 예전처럼 투명도로
        const stroke = light ? `stroke="${light}"` : `stroke="${item.color}" stroke-opacity="${ACTUAL_LINE_OPACITY}"`;
        paths.push(`<path d="${d}" fill="none" ${stroke} stroke-width="2" stroke-linejoin="round" stroke-linecap="round" class="ssp-actual-line"><title>${escape(`실제 ${item.name} (${item.tags.join(' · ')})`)}</title></path>`);
        if (forPrint) return;
        // 화면: 칸마다 마우스를 올리면 실제·계획·차이
        const digits = actualDigits(item);
        M.actualCompare(plan, item, points, list).forEach((cell, index) => {
          if (!finite(cell.actual)) return;
          const at = [clocks[index].day, clocks[index].time].filter(Boolean).join(' ');
          const text = `${at} (${cell.hour}hr) ${item.name}: 실제 ${M.format(cell.actual, digits)}${item.unit}${finite(cell.plan) ? ` · 계획 ${M.format(cell.plan, digits)} · 차이 ${signed(cell.diff, digits)}` : ''}`;
          hits.push(`<circle cx="${x(index).toFixed(1)}" cy="${y(cell.actual).toFixed(1)}" r="7" class="ssp-actual-hit"><title>${escape(text)}</title></circle>`);
        });
      });
      // 실제 시점(CURVE_TIDY_V1): '실제 보일러 점화 18:10' 글자는 맨 위 주요 시점 글자 줄 바로 위 한 줄(actualPillLayout — 자리가 없으면 그 위 한 줄),
      // 연한 세로 실선은 글자 아래에서 그래프 바닥까지(계획 글자 줄은 글자 흰 바탕 뒤로 지나감). 글자를 옆으로 비킨 경우엔 글자 밑에서 꺾어 제 시각 자리로 내려간다. 계획 비교는 위 요약 줄과 마우스(title)로.
      const lines = [], labels = [];
      for (const { mark, px, cx, width, row, label, main = width, badge = '' } of pills.items) {
        const top = Y0 - 19 - row * ACTUAL_ROW, bottom = top + 15, left = cx - width / 2;
        const d = px >= left + 3 && px <= left + width - 3 ? `M${px.toFixed(1)} ${bottom}V${Y1}` : `M${cx.toFixed(1)} ${bottom}V${bottom + 3}H${px.toFixed(1)}V${Y1}`;
        lines.push(`<path d="${d}" fill="none" stroke="${mark.color}" stroke-width="1.4" opacity=".35" class="ssp-actual-mark-line"/>`);
        const [bg, fg] = ACTUAL_GAP_TONE[mark.gap > 0 ? 'late' : mark.gap < 0 ? 'early' : 'on'], gapWidth = width - main - 2;
        const gapBox = badge ? `<rect x="${(left + main).toFixed(1)}" y="${top + 2}" width="${gapWidth.toFixed(1)}" height="11" rx="2" fill="${bg}"/><text x="${(left + main + gapWidth / 2).toFixed(1)}" y="${top + 10.7}" style="fill:${fg}" class="ssp-actual-mark-gap">${escape(badge)}</text>` : '';
        labels.push(`<g class="ssp-actual-mark"><rect x="${left.toFixed(1)}" y="${top}" width="${width.toFixed(1)}" height="15" rx="3" fill="#fff" stroke="${mark.color}" stroke-width=".9"/><text x="${(left + main / 2).toFixed(1)}" y="${top + 11}" fill="${mark.color}" class="ssp-actual-mark-text">${escape(label)}</text>${gapBox}<title>${escape(mark.tip || mark.text)}</title></g>`);
      }
      return { planned, outputPoints, under: lines.join(''), paths: paths.join(''), hits: hits.join(''), pills: labels.join('') };
    }
    function chartMarkup(width, plotBottom = 440, forPrint = false, maxHeight = 0) {
      const plan = state.plan, list = M.hours(plan), axes = (!forPrint && dragAxes) || M.axes(plan), showLabels = $('labels').checked;
      // 지금 시각(NOW_MARKER_V1, 화면만 — 출력·PDF에는 없음): 그래프 범위 안이면 지금 글자 줄만큼 그래프를 내린다
      const now = forPrint ? null : M.nowColumn(plan, M.nowWall(), list);
      const lane = now ? NOW_LANE : 0;
      const W = width, X0 = 64, X1 = W - 88;
      const step = (X1 - X0) / list.length;
      const x = index => X0 + step * (index + 0.5);
      const xHour = hour => X0 + step * (M.hourIndex(list, hour) + 0.5); // 칸을 지웠으면 이웃 칸 사이로
      const clocks = M.columnClocks(plan, list); // 표에서 고친 날짜·시각 그대로
      // ---- 그래프 아래를 먼저 배치한다(주요 작업 상자 줄 수, 노란 참고 사항 상자): 출력은 이 높이를 빼고 그래프 높이를 정한다 ----
      // 작업 상자 모양: 화면 그대로(글자 11px·상자 20·줄 26), 출력은 그래프 중심으로 작게(CURVE_PRINT_FOCUS_V1 — 글자 9.5px·상자 16·줄 18)
      const EV = forPrint ? { top: 56, gap: 18, h: 16, up: 9, base: 2.2, font: 9.5, pad: 12 } : { top: 62, gap: 26, h: 20, up: 12, base: 2, font: 11, pad: 14 };
      const rowGap = EV.gap;
      const levels = [];
      const textWidth = text => [...text].reduce((sum, char) => sum + (/[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af\u4e00-\u9fff]/.test(char) ? 11.2 : /[A-Z0-9#()]/.test(char) ? 7.4 : 6.2), 0) * EV.font / 11;
      // 주요 시점(보일러 점화·연료 전환·Tie-in) 글자: 이웃 글자와 66px 안이고 앞 글자가 맨 위 줄이면 그래프 안쪽 한 줄 아래로(top = false)
      const milestones = [['ignitionHour', '보일러 점화', 'ignition'], ['fuelSwitchHour', '연료 전환', 'fuel'], ['tieInHour', 'Tie-in', 'tiein']]
        .map(([key, label, kind]) => ({ key, hour: plan[key], label, kind }))
        .filter(mark => finite(mark.hour) && mark.hour >= list[0] && mark.hour <= list[list.length - 1])
        .sort((a, b) => a.hour - b.hour);
      milestones.reduce((last, mark) => {
        mark.fx = xHour(mark.hour);
        mark.top = !(mark.fx - last.fx < 66 && last.top);
        return mark;
      }, { fx: -Infinity, top: false });
      // 실제 시점 글자('실제 보일러 점화 18:10', CURVE_TIDY_V1): 맨 위 주요 시점 글자 줄 바로 위 한 줄(겹치면 그 위 한 줄 더) — 그만큼 그래프를 내린다
      const pills = actualPillLayout(plan, list, clocks, { x, X0, X1, pillWidth: actualPillWidth, badgeWidth: actualBadgeWidth });
      const actualLane = pills.rows * ACTUAL_ROW;
      const Y0 = 26 + lane + actualLane;
      const fitMax = 230 * EV.font / 11;
      const fit = text => {
        if (textWidth(text) <= fitMax) return text;
        let short = text;
        while (short.length > 1 && textWidth(short + '…') > fitMax) short = short.slice(0, -1);
        return short + '…';
      };
      // 주요 작업: 직접 적은 메모 + 위쪽 칸의 보일러 점화·연료 전환·Tie-in(자동). 표에 없는 hour도 칸 사이에 그린다
      const events = M.eventEntries(plan).filter(entry => entry.hour >= list[0] && entry.hour <= list[list.length - 1]).map(({ hour, text }) => {
        const index = list.indexOf(hour), c = index >= 0 ? clocks[index] : M.clock(plan.baseTime, hour);
        const label = fit(text), px = xHour(hour), width = textWidth(label) + EV.pad;
        const cx = Math.min(Math.max(px, width / 2 + 4), W - width / 2 - 4);
        let level = levels.findIndex(right => right < cx - width / 2 - 4);
        if (level < 0) { level = levels.length; levels.push(0); }
        levels[level] = cx + width / 2;
        return { hour, text, c, label, px, width, cx, level };
      });
      const refs = forPrint ? packRefsRow(M.notePlacement(plan).anchored, xHour, W, REF_MODES.print)
        : layoutRefs(M.notePlacement(plan).anchored, xHour, W, REF_MODES[isPhone() ? 'phone' : 'screen']);
      const refRows = refs.rows.length ? refs.rows.reduce((sum, height) => sum + height, 0) + (refs.rows.length - 1) * 10 : 0;
      const below = refs.rows.length ? EV.top + 12 + levels.length * rowGap + refRows : EV.top - 4 + levels.length * rowGap; // x축 아래(시간 글자·작업 상자·노란 상자)
      // 출력: 그래프(축)가 먼저 — 글자가 많아도 축 높이는 290 아래로 줄이지 않는다(넘치면 보고서 전체를 조금 줄여 한 장에)
      const Y1 = (maxHeight ? Math.min(plotBottom, Math.max(forPrint ? 290 : 230, Math.floor(maxHeight - below - actualLane))) : plotBottom) + lane + actualLane; // 지금 줄·실제 시점 글자 줄이 있으면 그래프를 통째로 그만큼 아래로
      const yLeft = value => Y1 - (value - axes.left.min) / (axes.left.max - axes.left.min) * (Y1 - Y0);
      const yRight = value => Y1 - (value - axes.right.min) / (axes.right.max - axes.right.min) * (Y1 - Y0);
      const checks = marksOn() ? M.rateChecks(plan) : {}; // 초과 표시를 끄면 빨간 동그라미·글자도 없음
      const grid = M.ticks(axes.left).map(tick => {
        const y = yLeft(tick).toFixed(1);
        return `<line x1="${X0}" x2="${X1}" y1="${y}" y2="${y}" class="ssp-gridline"/><text x="${X0 - 8}" y="${y}" class="ssp-axis-left">${escape(M.format(tick, 0))}</text>`;
      }).join('') + M.ticks(axes.right).map(tick =>
        `<line x1="${X1}" x2="${X1 + 4}" y1="${yRight(tick).toFixed(1)}" y2="${yRight(tick).toFixed(1)}" class="ssp-baseline"/><text x="${X1 + 8}" y="${yRight(tick).toFixed(1)}" class="ssp-axis-right">${escape(M.format(tick, 0))}</text>`).join('');
      const zeroIndex = list.indexOf(0);
      const zeroLine = zeroIndex >= 0 ? `<line x1="${x(zeroIndex)}" x2="${x(zeroIndex)}" y1="${Y0}" y2="${Y1}" class="ssp-zero-line"/>` : '';
      // 주요 시점 세로 점선 + 글자(그래프 위 여백): 위쪽 칸에 적은 hour — 보일러 점화 빨강, 연료 전환 주황, Tie-in 파랑.
      // 이웃 글자와 가까우면 글자를 그래프 안쪽 한 줄 아래로 내린다.
      // 점선은 막대 아래, 글자는 지금 보라 선 위에 따로 그린다(NOW_LANE_V1). 맨 위 줄 글자는 흰 바탕을 깔아 보라 선이 글자 자리에서 끊긴다.
      // 글자 줄(맨 위 · 안쪽)은 Y0을 정하기 전에 milestones에서 정해 두었다(실제 시점 글자가 같은 줄에서 이 글자를 피함, CURVE_TIDY_V1)
      const markLabels = [];
      const milestoneLines = milestones
        .map(mark => {
          const fx = mark.fx, ly = mark.top ? Y0 - 8 : Y0 + 10;
          const back = ly === Y0 - 8 ? (w => `<rect x="${(fx - w / 2).toFixed(1)}" y="${Y0 - 19}" width="${w.toFixed(1)}" height="15" fill="#fff"/>`)(textWidth(mark.label) + 4) : '';
          const label = `${back}<text x="${fx.toFixed(1)}" y="${ly}" class="ssp-mark-label is-${mark.kind}">${mark.label}</text>`;
          markLabels.push(forPrint ? label : `<g class="ssp-goto" data-goto="meta:${mark.key}">${label}</g>`);
          const line = `<line x1="${fx.toFixed(1)}" x2="${fx.toFixed(1)}" y1="${Y0 - 4}" y2="${Y1}" class="ssp-mark-line is-${mark.kind}"/>`;
          return forPrint ? line : `<g class="ssp-goto" data-goto="meta:${mark.key}">${line}</g>`; // 화면: 누르면 위쪽 주요 시점 칸으로
        }).join('');
      // 지금 시각(NOW_MARKER_V1 · NOW_LANE_V1): 표 칸 날짜·시각 사이를 시간 비례로 나눈 자리에 보라 세로선 + '지금 12/20 16:24'.
      // 글자는 맨 위 자기 줄(NOW_LANE)에만 — 보일러 점화·연료 전환·Tie-in 글자 줄과 겹치지 않고, 그래프 안으로 내려가지도 않는다.
      // 선은 막대 위·글자 아래(값 숫자·화살표 글자·구간 글자·주요 시점 글자가 선 위에 보임), 글자 알약은 맨 위. 1분마다 다시 그린다(startNowClock).
      const nowX = now ? x(now.index) : 0, nowTop = 4;
      const nowLine = now ? `<line x1="${nowX.toFixed(1)}" x2="${nowX.toFixed(1)}" y1="${nowTop + 17}" y2="${Y1}" class="ssp-now-line"/>` : '';
      const nowPill = now ? (() => {
        const label = `지금 ${now.text}`, width = textWidth(label) + 10;
        const cx = Math.min(Math.max(nowX, X0 + width / 2), X1 - width / 2);
        return `<g class="ssp-now"><rect x="${(cx - width / 2).toFixed(1)}" y="${nowTop}" width="${width.toFixed(1)}" height="17" rx="8.5" class="ssp-now-pill"/>
          <text x="${cx.toFixed(1)}" y="${nowTop + 12.5}" class="ssp-now-text">${escape(label)}</text><title>지금 ${escape(now.text)} (${escape(M.format(now.hour, 1))}hr)</title></g>`;
      })() : '';
      // 칸이 좁으면 hour·시각 글자를 건너뛰어 쓴다. 날짜가 바뀌는 곳은 날짜도 쓴다(출력물처럼).
      const every = [1, 2, 3, 6, 12].find(n => step * n >= 34) || 12;
      const dayStarts = new Set(clocks.map((c, index) => c.showDay ? index : -1).filter(index => index >= 0));
      let lastX = -Infinity;
      const xLabels = list.map((hour, index) => {
        const c = clocks[index];
        const dayLabel = dayStarts.has(index) ? c.day : '';
        // 날짜가 바뀌는 칸은 항상 쓰고, 나머지는 간격(every)마다 쓰되 이웃 글자와 30px 안쪽이면 건너뛴다.
        // 칸을 지운 자리 양옆(-12 · -5 · -1처럼 띄엄띄엄)도 쓰되, 0시 글자 30px 안쪽은 비운다.
        const nearDay = [...dayStarts].some(other => other !== index && Math.abs(x(other) - x(index)) < 30);
        const nearZero = zeroIndex >= 0 && index !== zeroIndex && Math.abs(x(zeroIndex) - x(index)) < 30;
        if (!dayLabel && ((hour % every !== 0 && !M.hourGap(list, index)) || nearDay || nearZero || x(index) - lastX < 30)) return '';
        lastX = x(index);
        return `<text x="${x(index).toFixed(1)}" y="${Y1 + 17}" class="ssp-axis-x">${hour}</text>${c.time ? `<text x="${x(index).toFixed(1)}" y="${Y1 + 31}" class="ssp-axis-time">${escape(c.time)}</text>` : ''}${dayLabel ? `<text x="${x(index).toFixed(1)}" y="${Y1 + 44}" class="ssp-axis-time ssp-axis-date">${escape(dayLabel)}</text>` : ''}`;
      }).join('');
      // 승온 구간(HEATING_ZONE_V2): 구간 시작 온도(비우면 처음) 이상에서 오르기 시작한 점부터 끝 온도(550℃)에 닿은 점까지 — 점에서 점까지만 음영 + "승온: 40℃/h 구간"
      const heat = M.heatingZone(plan);
      let zoneLabel = ''; // 구간 글자는 지금 보라 선 위에 따로 그린다(NOW_LANE_V1)
      const zones = heat ? (() => {
        const left = xHour(heat.from), right = xHour(heat.to);
        zoneLabel = `<text x="${((left + right) / 2).toFixed(1)}" y="${Y0 + 16}" class="ssp-zone-label">승온: ${escape(M.format(heat.rate))}℃/h 구간</text>`;
        return `<rect x="${left.toFixed(1)}" y="${Y0}" width="${(right - left).toFixed(1)}" height="${Y1 - Y0}" class="ssp-zone"/>`;
      })() : '';
      // 유동사 투입량 화살표(유동사 입고 계획의 '사용' 합계) — 지금은 그리지 않음(SHOW_SAND_MARKS = false, 12-18)
      // 화살표 양 끝에는 위에서 아래까지 수직 점선을 그어 어디서 어디까지인지 보이게 한다(같은 자리는 한 번만).
      // 그 아래에는 '그래프 화살표'에 직접 적은 내용(시작 hr ~ 끝 hr)을 같은 모양으로 이어서 그린다.
      const arrowMarks = [
        ...(SHOW_SAND_MARKS ? M.sandMarks(plan).map(mark => ({ ...mark, text: `${mark.label}: ${M.format(mark.tons, 1)}톤` })) : []),
        ...M.customArrows(plan)
      ];
      // 화살표 글자가 선 그래프 점을 덮지 않게(ARROW_LEVELS_V1): 점 자리를 먼저 구해 넘기고, 놓은 글자 자리는 값 숫자가 비켜 간다
      const linePoints = M.SERIES.filter(item => !item.bar).flatMap(item => list.map((hour, index) => [index, plan.series[item.key][String(hour)]])
        .filter(([, value]) => finite(value)).map(([index, value]) => [x(index), (item.axis === 'left' ? yLeft : yRight)(value)]));
      const arrowBoxes = [];
      const sandMarks = arrowSvg(arrowMarks, { plan, xHour, Y0, Y1, id: 'ssp-arrow', goto: forPrint ? null : arrowLookup(plan), avoid: linePoints, boxes: arrowBoxes });
      const arrowZones = arrowFillSvg(arrowMarks, { plan, xHour, Y0, Y1 }); // 구간 칠하기(ARROW_COLOR_V1)
      const marker = (shape, cx, cy, color, size = 1) => { // size: 실제와 비교할 때 계획 점은 작게(PLAN_DOT, CURVE_TIDY_V1)
        const r = +(3.6 * size).toFixed(2), t = +(4.6 * size).toFixed(2), h = +(8 * size).toFixed(2), d = +(7.2 * size).toFixed(2), b = +(9.2 * size).toFixed(2);
        if (shape === 'square') return `<rect x="${(cx - r).toFixed(1)}" y="${(cy - r).toFixed(1)}" width="${d}" height="${d}" fill="${color}"/>`;
        if (shape === 'diamond') return `<path d="M${cx.toFixed(1)} ${(cy - t).toFixed(1)}l${t} ${t}-${t} ${t}-${t}-${t}z" fill="${color}"/>`;
        if (shape === 'triangle') return `<path d="M${cx.toFixed(1)} ${(cy - t).toFixed(1)}l${t} ${h}h-${b}z" fill="${color}"/>`;
        return `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${r}" fill="${color}"/>`;
      };
      // 모양은 예전 그대로: 발전량 빨간 마름모 선, 온도 네모, #1 Load 네모, #2 Load 세모
      const shapes = { output: 'diamond', temp: 'square', load1: 'square', load2: 'triangle' };
      const labelOffset = { temp: -11, output: -10, load1: -10, load2: 16 };
      // 발전량: 오른쪽 축 막대
      const barWidth = Math.max(4, Math.min(28, step * 0.6));
      // 출력(보고용)과 실제 값을 겹쳐 볼 때(CURVE_TIDY_V1)는 같은 값이 이어지면 숫자를 처음과 값이 바뀌는 곳에만 쓴다(85·100이 줄줄이 겹치지 않게).
      // 값 글자는 모아 두었다가 마지막에 겹치지 않게 놓는다(VALUE_LABELS_V1). 온도 → 발전량 → #2 Load → #1 Load 순서로 자리를 잡는다.
      const valueLabels = [], markers = [], rank = { temp: 0, output: 1, load2: 2, load1: 3 };
      const actualView = actualOverlay(plan, list, clocks, { x, yLeft, yRight, Y0, Y1, forPrint, pills }); // 실제 값(STARTUP_ACTUAL_V1)
      const outputActual = actualView.outputPoints; // 실제 발전량이 있으면 칸마다 계획 막대(왼쪽 절반) + 실제 막대(오른쪽 절반)
      const once = forPrint || actualView.planned.size > 0 || Boolean(outputActual); // 같은 값 숫자는 한 번만
      const bars = M.SERIES.filter(item => item.bar).map(item => { let previous = null; return list.map((hour, index) => {
        const value = plan.series[item.key][String(hour)];
        if (!finite(value)) return ''; // 계획 막대가 있는 칸만(실제도)
        const repeat = previous !== null && value === previous; previous = value;
        const top = yRight(Math.max(value, 0)), base = yRight(0), paired = item.key === 'output' && outputActual;
        const width = paired ? barWidth / 2 : barWidth, left = x(index) - barWidth / 2;
        if (showLabels && value !== 0 && (!once || !repeat)) valueLabels.push({ x: left + width / 2, ay: top, text: M.format(value), cls: 'ssp-value ssp-bar-value', fill: '#2e75b6', bar: true, rank: rank[item.key] ?? 5, repeat });
        let actualBar = '';
        const actual = paired ? M.actualValueAt(outputActual, M.wallMs(clocks[index].date, clocks[index].time)) : null;
        if (finite(actual)) {
          const at = [clocks[index].day, clocks[index].time].filter(Boolean).join(' '), atop = yRight(Math.max(actual, 0));
          const tip = `${at} (${hour}hr) 발전량: 실제 ${M.format(actual, 1)}MW · 계획 ${M.format(value, 1)} · 차이 ${signed(actual - value, 1)}`;
          actualBar = `<rect x="${x(index).toFixed(1)}" y="${Math.min(atop, base).toFixed(1)}" width="${width.toFixed(1)}" height="${Math.abs(base - atop).toFixed(1)}" fill="${ACTUAL_OUTPUT_BAR.color}" opacity="${ACTUAL_OUTPUT_BAR.opacity}" class="ssp-actual-bar"><title>${escape(tip)}</title></rect>`;
        }
        return actualBar + `<rect x="${left.toFixed(1)}" y="${Math.min(top, base).toFixed(1)}" width="${width.toFixed(1)}" height="${Math.abs(base - top).toFixed(1)}" fill="${item.color}" opacity=".85"${forPrint ? '' : ` class="ssp-goto" data-goto="cell:${item.key}:${hour}"`}><title>${escape(item.label)} ${hour}hr: ${escape(M.format(value, 2))}${item.unit}${forPrint ? '' : ' · 누르면 표 칸, 위아래로 끌면 값 수정'}</title></rect>`;
      }).join(''); }).join('');
      // 선: 빈칸은 건너뛰고 적은 값끼리 잇는다(1:00 → 8:00 → 12:00 → 매시간).
      const lines = M.SERIES.filter(item => !item.bar).map(item => {
        const y = item.axis === 'left' ? yLeft : yRight;
        const points = list.map((hour, index) => [hour, index, plan.series[item.key][String(hour)]]).filter(([, , value]) => finite(value))
          .map(([hour, index, value]) => [x(index), y(value), value, hour]);
        const planned = actualView.planned.has(item.key), color = item.color; // 실제 곡선이 있으면 계획은 진한 점선
        const path = points.length > 1 ? `<polyline points="${points.map(([px, py]) => px.toFixed(1) + ',' + py.toFixed(1)).join(' ')}" fill="none" stroke="${color}" stroke-width="2.2" stroke-linejoin="round"${planned ? ` stroke-dasharray="${PLAN_DASH}"` : ''}/>` : '';
        const dots = points.map(([px, py, value, hour], pointIndex) => {
          const over = item.key === 'temp' && checks[String(hour)]?.over;
          const repeat = !over && pointIndex > 0 && value === points[pointIndex - 1][2];
          markers.push([px, py]);
          if (showLabels && value !== 0 && (!once || !repeat)) {
            valueLabels.push({ x: px, ay: py, text: M.format(value), cls: `ssp-value${over ? ' is-over' : ''}`, fill: over ? '#b42318' : color,
              up: labelOffset[item.key] < 0 ? labelOffset[item.key] : -10, below: labelOffset[item.key] > 0, rank: rank[item.key] ?? 5, repeat });
          }
          const hit = forPrint ? '' : `<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="9" class="ssp-hit"/>`; // 화면: 누르기 쉽게 넓은 투명 원
          return `<g${forPrint ? '' : ` class="ssp-goto ssp-pt" data-goto="cell:${item.key}:${hour}"`}>${hit}${over ? `<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="8" class="ssp-over-ring"/>` : ''}${marker(shapes[item.key], px, py, color, planned ? PLAN_DOT : 1)}
            <title>${escape(seriesLabel(item, plan))} ${hour}hr: ${escape(M.format(value, 2))}${item.unit}${over ? ' (승온율 초과)' : ''}${forPrint ? '' : ' · 누르면 표 칸, 위아래로 끌면 값 수정'}</title></g>`;
        }).join('');
        return `<g class="ssp-series-${item.key}">${path}${dots}</g>`;
      }).join('');
      // 주요 작업 상자: 예전 모양 그대로(그래프 아래 한 줄 상자, 겹치면 아래 줄로). 날짜·시각·hour는 마우스를 올리면 보인다.
      const eventTop = Y1 + EV.top;
      const eventMarks = events.map(({ hour, text, c, label, px, width, cx, level }) => {
        const ty = eventTop + level * rowGap;
        return `<line x1="${px.toFixed(1)}" x2="${px.toFixed(1)}" y1="${Y0}" y2="${ty - EV.up}" class="ssp-event-line"/>
          ${forPrint ? '' : `<g class="ssp-goto" data-goto="event:${hour}">`}<rect x="${(cx - width / 2).toFixed(1)}" y="${ty - EV.up}" width="${width.toFixed(1)}" height="${EV.h}" rx="3" class="ssp-event-box"/>
          <text x="${cx.toFixed(1)}" y="${ty + EV.base}" class="ssp-event-text"${forPrint ? ` style="font-size:${EV.font}px"` : ''}>${escape(label)}<title>${escape([c.day, c.time].filter(Boolean).join(' '))} (${hour}hr) ${escape(text)}</title></text>${forPrint ? '' : '</g>'}`;
      }).join('');
      // 노란 참고 사항 상자(REF_BOXES_V1): 작업 상자 아래 줄에 두고, 점선 화살표로 그 시간 작업 상자를 가리킨다(출력물처럼).
      // 화살표를 작업 상자보다 먼저 그려, 다른 상자와 겹치는 부분은 상자 뒤로 지나가게 한다.
      const refTop = eventTop + levels.length * rowGap + 8, rowTops = [];
      refs.rows.reduce((top, height) => { rowTops.push(top); return top + height + 10; }, refTop);
      const eventRects = events.map(event => ({ hour: event.hour, left: event.cx - event.width / 2, right: event.cx + event.width / 2, level: event.level }));
      const refArrows = refs.boxes.map(box => {
        const top = rowTops[box.row], rect = eventRects.find(item => item.hour === box.hour);
        let tx = box.ax, ty = Y1 + (forPrint ? 47 : 51);
        if (rect) {
          // 그 시간 작업 상자 아래 가운데 쪽을 가리키되, 더 아래 줄에 있는 다른 작업 상자 뒤를 지나지 않는 자리를 고른다
          ty = eventTop + rect.level * rowGap + EV.h - EV.up + 3;
          const blockers = eventRects.filter(item => item.level > rect.level);
          const free = value => !blockers.some(item => value > item.left - 4 && value < item.right + 4);
          const lo = rect.left + 6, hi = rect.right - 6, want = Math.min(Math.max(box.ax, lo), hi);
          const spots = [want, ...blockers.flatMap(item => [item.left - 5, item.right + 5])].filter(value => value >= lo && value <= hi && free(value));
          tx = spots.length ? spots.reduce((best, value) => Math.abs(value - want) < Math.abs(best - want) ? value : best) : want;
        }
        const bx = Math.min(Math.max(tx, box.left + 10), box.left + box.width - 10);
        const d = Math.abs(bx - tx) < 0.5 ? `M${tx.toFixed(1)} ${top} V${ty.toFixed(1)}` : `M${bx.toFixed(1)} ${top} V${top - 8} H${tx.toFixed(1)} V${ty.toFixed(1)}`;
        return `<path d="${d}" class="ssp-ref-arrow" marker-end="url(#ssp-arrow-end)"/>`;
      }).join('');
      const refIndex = forPrint ? [] : refLookup(plan, M.notePlacement(plan).anchored); // 화면: 누르면 그 노란 상자 입력 칸으로
      const refBoxes = refs.boxes.map((box, boxIndex) => {
        const top = rowTops[box.row], first = top + 5 + refs.mode.line * 0.8;
        const goto = refIndex[boxIndex] >= 0 ? ` data-goto="ref:${refIndex[boxIndex]}"` : '';
        return `<g class="ssp-ref${goto ? ' ssp-goto' : ''}"${goto}><rect x="${box.left.toFixed(1)}" y="${top}" width="${box.width.toFixed(1)}" height="${box.height}" rx="2" class="ssp-ref-box"/><rect x="${(box.left + 0.5).toFixed(1)}" y="${top + 0.5}" width="3" height="${box.height - 1}" class="ssp-ref-edge"/>
          <text class="ssp-ref-text" style="font-size:${refs.mode.font}px">${box.lines.map((line, index) => `<tspan x="${(box.left + 10).toFixed(1)}" y="${(first + index * refs.mode.line).toFixed(1)}">${escape(line)}</tspan>`).join('')}</text><title>${escape(`${box.hour}hr 참고 사항`)}</title></g>`;
      }).join('');
      const H = Y1 + below;
      const title = plan.title.trim() || '제목 없음';
      const legend = M.SERIES.map(item => `<span><i style="background:${item.color}${item.bar ? ';height:10px' : ''}"></i>${escape(seriesLabel(item, plan))}</span>`).join('');
      // 그리는 순서(NOW_LANE_V1): 구간·눈금·점선 → 막대 → 지금 보라 선 → 구간 글자·주요 시점 글자·실제 시점 글자 → 화살표·작업 상자 → 실제 곡선(마우스 자리 포함) → 계획 선·점(끌기가 실제 자리보다 먼저) → 값 숫자 → 지금 글자 알약(맨 위)
      const svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${escape(title)} 기동 커브" data-y0="${Y0}" data-y1="${Y1}">
          ${arrowMarkers('ssp-arrow')}
          <text x="${X0 - 8}" y="${Y0 - 12}" class="ssp-axis-title-left">Temp(℃)</text>
          <text x="${W - 4}" y="${Y0 - 12}" class="ssp-axis-title-right">Load(%) / MW</text>
          <text x="${X1 + 8}" y="${Y1 + 17}" class="ssp-axis-title-x">hr</text>
          ${zones}${arrowZones}${grid}${zeroLine}${milestoneLines}${actualView.under}<line x1="${X0}" x2="${X1}" y1="${Y1}" y2="${Y1}" class="ssp-baseline"/><line x1="${X1}" x2="${X1}" y1="${Y0}" y2="${Y1}" class="ssp-gridline"/>${bars}${nowLine}${zoneLabel}${markLabels.join('')}${actualView.pills}${xLabels}${sandMarks}${refArrows}${eventMarks}${refBoxes}${actualView.paths}${actualView.hits}${lines}${valueLabelSvg(placeValueLabels(valueLabels, { top: Y0 + 1, bottom: Y1 - 1, markers, obstacles: arrowBoxes }))}${nowPill}
        </svg>`;
      if (forPrint) return svg; // 출력: 제목·범례·개요·참고 사항은 보고서 틀(printHtml)이 그린다
      /* 지금(CHART_HEAD_V2): 제목·범례 두 줄로. 그래프 범위 안이면 보라 선이 알려 주므로 따로 안 쓰고,
         그래프 시작 전일 때만 범례 줄 끝에 작게 '● 지금 12/18(금) 17:46 · 0시까지 1일 18시간'(DESIGN_POLISH_V1: 그래프 끝이 지난 계획은 안 보임) */
      const wall = M.nowWall(), first = clocks[0], last = clocks[clocks.length - 1];
      const firstAt = Date.parse(`${first.date}T${first.time}:00Z`), lastAt = Date.parse(`${last.date}T${last.time}:00Z`), zeroAt = plan.baseTime ? Date.parse(plan.baseTime + ':00Z') : Number.NaN;
      const nowTag = !plan.baseTime || now || wall > lastAt ? '' : `<span class="ssp-legend-now"><span class="ssp-now-dot"></span>지금 ${escape(wallLabel(wall))}${wall < firstAt && wall < zeroAt ? ` · 0시까지 ${escape(waitLabel((zeroAt - wall) / 60000))}` : ''}</span>`; // 그래프 끝이 지난 계획(실적 보기)은 안 보임(DESIGN_POLISH_V1)
      return `<figcaption><strong>${escape(title)}</strong>${plan.documentDate ? `<span>${escape(plan.documentDate)}</span>` : ''}</figcaption>
        <div class="ssp-legend">${legend}${actualLegend(plan)}<span class="ssp-legend-rate">승온: ${escape(M.heatingText(plan.heating))}</span>${nowTag}</div>
        ${svg}`;
    }
    function renderChart() {
      // 그래프는 실제 화면 폭으로 그린다(창을 넓히면 글자는 그대로, 시간 간격만 넓어짐). 숨겨져 폭을 모르면 1100.
      const measured = Math.floor(($('chart').clientWidth || 0) - 24);
      $('chart').innerHTML = chartMarkup(measured >= 700 ? measured : 1100, plotBottom());
      syncRefWhen();
      checkActualKey(); // 계획 범위·TAG가 바뀌었으면 서버에 남은 실제 값을 다시 읽는다(STARTUP_ACTUAL_V1)
    }
    /* ---------------- 출력(인쇄·PDF 저장·미리보기): 보고용으로 정리한 A4 ----------------
       기동 커브: A4 가로 한 장 — 제목·주요 시점 표, 범례, 그래프, 개요·참고 사항, 작성/출력 정보.
       유동사 입고 계획: A4 세로(길면 여러 장) — 요약, 재고 Balance 표, 물량 계산, 메모.
       보고서 틀·인쇄·미리보기·PDF 저장 도구는 정지 탭과 함께 쓰도록 맨 위(모듈)에 있다. */
    const REPORT_MARKS = [['ignitionHour', '보일러 점화', 'ignition'], ['fuelSwitchHour', '연료 전환', 'fuel'], ['tieInHour', 'Tie-in', 'tiein']];
    function markTime(plan, hour) {
      const c = M.columnClocks(plan).find(item => item.hour === hour) || M.clock(plan.baseTime, hour);
      return [c.day, c.time].filter(Boolean).join(' ');
    }
    function printHtml() {
      const plan = state.plan, title = plan.title.trim() || '기동 커브';
      const sub = [unitLabel(plan.unit), plan.documentDate && `작성일 ${plan.documentDate}`, plan.baseTime && `0시 기준 ${plan.baseTime.replace('T', ' ')}`].filter(Boolean).join(' · ');
      const marks = REPORT_MARKS.filter(([key]) => finite(plan[key]));
      const markTable = marks.length ? `<table class="ssp-report-marks"><tr>${marks.map(([, name, kind]) => `<th class="is-${kind}"><i></i>${name}</th>`).join('')}</tr>
          <tr>${marks.map(([key]) => `<td><b>${escape(String(plan[key]))}hr</b> ${escape(markTime(plan, plan[key]))}</td>`).join('')}</tr></table>` : '';
      const legend = M.SERIES.map(item => `<span><i style="background:${item.color}${item.bar ? ';height:9px' : ''}"></i>${escape(seriesLabel(item, plan))}</span>`).join('');
      const rule = `승온 기준 ${escape(M.heatingText(plan.heating))}`;
      const bottom = reportBottom(plan);
      // A4 가로 한 장(내용 약 730px): 제목·범례(약 74)·작성 정보(약 22)·아래칸(개요 등)을 빼고 그래프(노란 상자 포함)를 맞춘다.
      // CURVE_PRINT_FOCUS_V1: 그래프 축 높이 한도 296/370 → 520(글자는 작게, 남는 자리는 그래프로)
      const svg = chartMarkup(1060, 520, true, 730 - 74 - 22 - reportBottomHeight(plan, true));
      const body = `<div class="ssp ssp-report ssp-report-curve">
        <header class="ssp-report-head"><div><p class="ssp-report-kicker">기동 커브</p><h1>${escape(title)}</h1><p>${escape(sub)}</p></div>${markTable}</header>
        <div class="ssp-report-legend">${legend}${actualLegend(plan)}<span class="ssp-report-rule">${rule}</span></div>
        <figure class="ssp-chart ssp-report-chart">${svg}</figure>
        ${bottom}
        ${reportFoot(state.current)}
      </div>`;
      return reportDoc(title, 'landscape', body);
    }
    function sandPrintHtml() {
      const plan = state.plan, sand = plan.sand, unit = unitLabel(plan.unit);
      const balance = M.sandBalance(sand), reuse = M.reuseTotals(sand.reuse || []), shown = M.sandShown(balance), cut = shown.cut;
      const base = plan.baseTime ? Date.parse(plan.baseTime + ':00Z') : NaN, showHr = Number.isFinite(base);
      const hourOf = row => showHr && row.date && row.clock ? (Date.parse(`${row.date}T${row.clock}:00Z`) - base) / 3600000 : null;
      const num = (value, digits = 1) => finite(value) ? escape(M.format(value, digits)) : '';
      const done = (sand.rows || []).filter(row => row.done).length, total = (sand.rows || []).length;
      const before = M.sandMarks(plan).find(mark => mark.key === 'beforeSwitch');
      const cards = [['기초 재고', num(sand.openingStock), 'ton'], ['입고 합계', num(balance.totalIn), 'ton'], ['사용(투입) 합계', num(shown.use), 'ton'],
        [cut !== null ? '현재 재고' : '최종 재고', num(shown.stock), 'ton'], ...(before ? [[`연료 전환 전 투입(~${plan.fuelSwitchHour}hr)`, num(before.tons), 'ton']] : []),
        ...(balance.actual ? [['실측 총 투입', num(balance.actual.injected), 'ton']] : []), ['입고 완료', total ? `${done} / ${total}` : '', '']]; // 실측 시각·식은 표 아래 줄에
      const sub = [plan.title.trim(), plan.documentDate && `작성일 ${plan.documentDate}`].filter(Boolean).join(' · ');
      const sub2 = [plan.baseTime && `0시 기준(보일러 점화) ${plan.baseTime.replace('T', ' ')}`,
        ...REPORT_MARKS.filter(([key]) => key !== 'ignitionHour' && finite(plan[key])).map(([key, name]) => `${name} ${plan[key]}hr (${markTime(plan, plan[key])})`)].filter(Boolean).join(' · ');
      const rows = balance.rows.length ? balance.rows.map((row, index) => {
        const hour = hourOf(row);
        if (cut !== null && index > cut) row = { ...row, used: null, stock: null }; // 실측 뒤 줄은 사용·재고 비움(SAND_FUTURE_BLANK_V1)
        return `<tr${row.done ? ' class="is-done"' : ''}><td class="c">${row.done ? '✓' : ''}</td><td>${escape(shortDate(row.date))}</td><td class="c">${escape(row.clock || '')}</td>${showHr ? `<td class="c muted">${hour === null ? '' : escape(M.format(hour, 1))}</td>` : ''}<td class="n">${num(row.in)}</td><td class="n${row.measured ? ' is-derived' : ''}">${num(row.used)}</td><td class="n b${row.measured ? ' is-actual' : ''}">${row.measured ? `<small>${/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(String(row.actualAt || '')) ? `운영 ${escape(row.actualAt.slice(11, 16))}` : '실측'}</small>` : ''}${num(row.stock)}</td><td>${escape(row.note || '')}</td></tr>`;
      }).join('') : `<tr><td colspan="${showHr ? 8 : 7}" class="c muted">입고 계획 행이 없습니다.</td></tr>`;
      const reuseRows = reuse.rows.filter(row => row.label || finite(row.count) || finite(row.unitTon));
      const memos = [...M.MEMO_FIELDS.map(field => [field.label, sand.memo?.[field.key]]), ['기사님 연락처', sand.memo?.drivers]].filter(([, text]) => String(text || '').trim());
      const body = `<div class="ssp ssp-report ssp-report-portrait">
        <header class="ssp-report-head"><div><p class="ssp-report-kicker">유동사 입고 계획</p><h1>#${unitNo(plan.unit)}호기 유동사 입고 계획</h1><p>${escape(sub)}</p>${sub2 ? `<p>${escape(sub2)}</p>` : ''}</div></header>
        <div class="ssp-report-cards">${cards.map(([label, value, unitText]) => `<div><span>${escape(label)}</span><strong>${value || '—'}${value && unitText ? `<small>${unitText}</small>` : ''}</strong></div>`).join('')}</div>
        <h2 class="ssp-report-title">유동사 재고 Balance <small>${escape(unit)} · 재고 = 기초 재고 + 입고 − 사용(위에서부터 누적)${balance.actual ? ' · 실측 = 실제 Bed Material 재고, 그 줄 사용 = 앞 줄 재고 + 입고 − 실측' : ''}</small></h2>
        <table class="ssp-report-table ssp-report-balance"><thead><tr><th class="c">완료</th><th>날짜</th><th class="c">시간</th>${showHr ? '<th class="c">hr</th>' : ''}<th class="n">입고 <small>ton</small></th><th class="n">사용 <small>ton</small></th><th class="n">재고 <small>ton</small></th><th>비고</th></tr></thead>
          <tbody>${rows}</tbody>
          <tfoot><tr><th colspan="${showHr ? 4 : 3}">합계</th><td class="n">${num(balance.totalIn)}</td><td class="n">${num(shown.use)}</td><td class="n b">${cut !== null && finite(shown.stock) ? '<small>현재</small> ' : ''}${num(shown.stock)}</td><td></td></tr>${balance.actual ? `
            <tr class="ssp-report-actual"><th colspan="${showHr ? 4 : 3}">실측 기준 총 투입</th><td class="n b">${num(balance.actual.injected)}</td><td colspan="3">= ${escape(sandActualFormula(balance.actual, sand))}</td></tr>` : ''}</tfoot></table>
        ${reuseRows.length ? `<h2 class="ssp-report-title">물량 계산 <small>재이용·신사 입고 · 물량 = 수량 × 단위중량</small></h2>
          <table class="ssp-report-table ssp-report-reuse"><thead><tr><th>구분</th><th class="n">수량 <small>EA·대</small></th><th class="n">단위중량 <small>ton</small></th><th class="n">물량 <small>ton</small></th></tr></thead>
          <tbody>${reuseRows.map(row => `<tr><td>${escape(row.label || '')}</td><td class="n">${num(row.count, 2)}</td><td class="n">${num(row.unitTon, 3)}</td><td class="n b">${num(row.ton)}</td></tr>`).join('')}</tbody>
          <tfoot><tr><th colspan="3">합계</th><td class="n b">${num(reuse.total)}</td></tr></tfoot></table>` : ''}
        ${memos.length ? `<h2 class="ssp-report-title">메모</h2><div class="ssp-report-memos">${memos.map(([label, text]) => `<div class="ssp-report-box"><h3>${escape(label)}</h3><p>${escape(String(text).trim()).replace(/\n/g, '<br>')}</p></div>`).join('')}</div>` : ''}
        ${reportFoot(state.current)}
      </div>`;
      return reportDoc(`#${unitNo(plan.unit)}호기 유동사 입고 계획`, 'portrait', body);
    }
    function printChart() { printDoc(printHtml()); }
    const curvePdfName = () => pdfName(state.plan.title.trim() || '기동 커브');
    const sandPdfName = () => pdfName(`${state.plan.title.trim() ? state.plan.title.trim() + ' - ' : `#${unitNo(state.plan.unit)}호기 `}유동사 입고 계획`);
    const pdfError = message => setMessage(message, 'error');

    /* 출력 미리보기: 인쇄하지 않고 A4 모양을 화면 위에 띄운다(기동 커브 가로 한 장, 유동사 입고 계획 세로 — 길면 아래로 이어짐). */
    function openPreview(kind = 'curve') {
      const portrait = kind === 'sand';
      const html = portrait ? sandPrintHtml() : printHtml();
      previewDoc(html, { portrait, filename: portrait ? sandPdfName() : curvePdfName(), onError: pdfError,
        returnFocus: panel.querySelector(portrait ? '[data-ssp-sand-preview]' : '[data-ssp-preview]') });
    }

    /* ---------------- 표 칸 지우기·더하기 ---------------- */
    function afterColumns(message) {
      clearInvalid(key => key.startsWith('curve:'));
      renderCurve();
      setMessage(message, 'dirty');
    }
    function removeColumn(hour) {
      if (M.hasHourData(state.plan, hour) && !root.confirm(`${hour}hr 칸에 적은 값과 작업 메모도 함께 지워집니다. 지울까요?`)) return;
      const result = M.removeHour(state.plan, hour);
      if (!result.ok) { setMessage(result.message, 'error'); return; }
      afterColumns(`${hour}hr 칸을 지웠습니다. 저장해야 반영됩니다.`);
    }
    function addColumn() {
      const input = $('col-hour');
      const hour = input.value.trim() === '' ? Number.NaN : Number(input.value);
      const result = M.addHour(state.plan, hour);
      if (!result.ok) { setMessage(result.message, 'error'); input.focus(); return; }
      input.value = '';
      afterColumns(`${hour}hr 칸을 더했습니다. 저장해야 반영됩니다.`);
    }
    function removeEmptyColumns() {
      const removed = M.removeEmptyHours(state.plan);
      if (!removed) { setMessage('지울 빈 칸이 없습니다.'); return; }
      afterColumns(`빈 칸 ${removed}개를 지웠습니다. 저장해야 반영됩니다.`);
    }

    function renderCurve() { renderMeta(); renderGrid(); renderArrows(); renderRefs(); renderChart(); renderStatus(); renderActualEditor(); paintActualBar(); }

    /* ---------------- 참고 사항 노란 상자(입력) ---------------- */
    // 상자마다 hr를 적으면 그 시간(날짜·시각·작업)이 옆에 보이고, 그래프에서 그 시간 작업 상자 아래에 붙는다.
    function refWhen(hour) {
      if (!finite(hour)) return 'hr를 비우면 출력물 아래 참고 사항에 나옵니다';
      const plan = state.plan, list = M.hours(plan);
      if (hour < list[0] || hour > list[list.length - 1]) return '표시 시간 밖 · 출력물 아래에 나옵니다';
      const index = list.indexOf(hour), c = index >= 0 ? M.columnClocks(plan, list)[index] : M.clock(plan.baseTime, hour);
      const work = M.eventEntries(plan).find(entry => entry.hour === hour)?.text;
      return [[c.day, c.time].filter(Boolean).join(' '), work].filter(Boolean).join(' · ') || `${hour}hr`;
    }
    function syncRefWhen() {
      panel.querySelectorAll('[data-ssp-ref-when]').forEach(span => { span.textContent = span.title = refWhen(state.plan.noteBoxes[Number(span.dataset.sspRefWhen)]?.hour); });
    }
    function renderRefs() {
      const boxes = state.plan.noteBoxes || (state.plan.noteBoxes = []);
      const readOnly = isPhone() ? ' readonly' : '';
      $('ref-list').innerHTML = boxes.map((box, index) => `<div class="ssp-ref-card">
          <div class="ssp-ref-head"><label>hr<input type="number" data-ssp-ref-hour data-index="${index}" min="${M.LIMITS.hourMin}" max="${M.LIMITS.hourMax}" step="1" value="${finite(box.hour) ? box.hour : ''}" aria-label="${index + 1}번 노란 상자 hour"></label>
            <span class="ssp-ref-when" data-ssp-ref-when="${index}" title="${escape(refWhen(box.hour))}">${escape(refWhen(box.hour))}</span>
            <button type="button" data-ssp-ref-remove="${index}" aria-label="${index + 1}번 노란 상자 삭제" title="삭제">×</button></div>
          <textarea data-ssp-ref-text data-index="${index}" rows="4" maxlength="${M.LIMITS.noteChars}"${readOnly} aria-label="${index + 1}번 노란 상자 내용" placeholder="예: 1. NRV 후단 Drain Manual Valve Open 상태 확인&#10;2. Limestone 투입 이상 유무 사전 확인 요망">${escape(box.text || '')}</textarea>
        </div>`).join('') || '<p class="ssp-ref-empty">상자 추가를 누르고 hr와 내용을 적으면, 그래프에서 그 시간 작업 상자 아래에 노란 상자로 붙습니다.</p>';
      $('ref-section').classList.toggle('is-empty', !boxes.some(box => String(box.text || '').trim()));
    }


    /* ---------------- 유동사 입고 계획 ---------------- */
    function renderSand() {
      const sand = state.plan.sand, balance = M.sandBalance(sand);
      // 표를 다시 그리면 저장된 값만 보이므로, 표 안의 '알아볼 수 없는 값' 표시와 입력 중 표시는 지운다(기초 재고 칸은 유지).
      clearInvalid(key => key.startsWith('sand:') || key.startsWith('reuse:'));
      state.pending.clear();
      const opening = $('opening');
      if (document.activeElement !== opening) opening.value = finite(sand.openingStock) ? String(sand.openingStock) : '';
      const rows = balance.rows.map((row, index) => `<tr data-index="${index}"${row.done ? ' class="is-done"' : ''}>
        <td class="ssp-done-cell"><input type="checkbox" data-ssp-sand-done data-index="${index}"${row.done ? ' checked' : ''} title="입고 완료" aria-label="${index + 1}행 입고 완료"></td>
        <td><input type="text" inputmode="numeric" autocomplete="off" maxlength="16" data-ssp-sand-field="date" data-index="${index}" data-r="${index}" data-c="0" value="${escape(row.date)}" placeholder="예: 1220" title="1220, 12/20, 2025-12-20 처럼 입력" aria-label="${index + 1}행 날짜"></td>
        <td><input type="text" inputmode="numeric" autocomplete="off" maxlength="10" data-ssp-sand-field="clock" data-index="${index}" data-r="${index}" data-c="1" value="${escape(row.clock)}" placeholder="예: 1900" title="1900 → 19:00, 900 → 09:00" aria-label="${index + 1}행 시간"></td>
        <td class="ssp-in-cell"><input type="text" inputmode="decimal" data-ssp-sand-field="in" data-index="${index}" data-r="${index}" data-c="2" value="${finite(row.in) ? String(row.in) : ''}" aria-label="${index + 1}행 입고(ton)"></td>
        <td><input type="text" inputmode="decimal" data-ssp-sand-field="use" data-index="${index}" data-r="${index}" data-c="3" value="${row.measured ? '' : finite(row.use) ? String(row.use) : ''}" aria-label="${index + 1}행 사용(ton)"></td>
        <td class="ssp-stock" data-ssp-stock="${index}"><input type="text" inputmode="decimal" autocomplete="off" data-ssp-sand-field="actual" data-index="${index}" data-r="${index}" data-c="4" value="${row.measured ? String(row.actual) : ''}" aria-label="${index + 1}행 재고(ton) — 실제 Bed Material 재고를 적으면 실측, 비우면 계산값" title="비우면 계산값(앞 줄 재고 + 입고 − 사용). 실제 Bed Material 재고를 적으면 그 값(실측)을 쓰고, 이 줄 사용(투입)은 자동 계산"></td>
        <td><input type="text" maxlength="60" data-ssp-sand-field="note" data-index="${index}" data-r="${index}" data-c="5" value="${escape(row.note)}" aria-label="${index + 1}행 비고"></td>
        <td class="ssp-row-action"><button type="button" class="ssp-delay-btn" data-ssp-sand-delay="${index}" aria-label="${index + 1}행 입고 미루기" title="입고가 늦어지면 이 줄부터 뒤의 입고·사용을 모두 몇 시간 뒤로 미룹니다"${delayable(row) ? '' : ' hidden'}>미루기</button><button type="button" data-ssp-sand-remove="${index}" aria-label="${index + 1}행 삭제" title="행 삭제">×</button></td></tr>`).join('');
      $('sand').innerHTML = `<caption class="ssp-sr-only">유동사 입고·사용·재고</caption>
        <thead><tr><th scope="col" title="입고 완료 — 누르면 바로 저장">완료</th><th scope="col">날짜</th><th scope="col">시간</th><th scope="col">입고 <small>ton</small></th><th scope="col">사용 <small>ton</small></th><th scope="col" title="비우면 계산값. 실제 Bed Material 재고를 적으면 실측(SAND_ACTUAL_V1)">재고 <small>ton<span class="ssp-actual-hint"> · 실측 입력</span></small></th><th scope="col">비고</th><th scope="col"><span class="ssp-sr-only">삭제</span></th></tr></thead>
        <tbody>${rows || '<tr><td colspan="8" class="ssp-empty-row">행 추가를 눌러 입력을 시작하세요.</td></tr>'}</tbody>
        <tfoot><tr><th scope="row" colspan="3">합계</th><td data-ssp-total="in"></td><td data-ssp-total="use"></td><td data-ssp-total="stock"></td><td colspan="2"></td></tr>
          <tr class="ssp-actual-row" data-ssp-actual-row hidden><th scope="row" colspan="3">실측 기준 총 투입</th><td colspan="5" data-ssp-actual-total></td></tr></tfoot>`;
      renderSandTotals();
      renderDoneCount();
      renderReuse();
      renderMemo();
      paintNowSand();
    }
    /* 입고 완료 체크한 행 수: 제목 옆에 "완료 2/5" */
    function renderDoneCount() {
      const rows = state.plan.sand.rows, done = rows.filter(row => row.done).length;
      const badge = $('done-count');
      badge.hidden = rows.length === 0;
      badge.textContent = `완료 ${done}/${rows.length}`;
      badge.classList.toggle('is-all', rows.length > 0 && done === rows.length);
    }
    /* ---------------- 입고 미루기(SAND_DELAY_V2) ----------------
       입고가 늦어지면 그 줄 [미루기] → 줄 아래에 '12/20(일) 18:30 신사 30톤부터 7줄 모두 [2]시간 뒤로 → 20:30부터 · [미루기][취소]'.
       그 줄과 뒤의 줄이 입고·사용 모두 같은 시간만큼 밀린다(M.delaySandFrom — 앞 줄·완료 줄은 그대로). 비고 끝에 '18:30→20:30 지연'.
       저장된 계획 + PC + 로그인이면 완료 체크처럼 바로 저장, 아니면 '저장 전'. 되돌리기 한 번에 취소.
       (V1은 그 입고만 옮기고 사용은 제자리에 둬서 재고가 꼬였음 — 사용자 12-20 21:01 '미루기하면 전체가 미뤄져야') */
    const delayable = row => Boolean(row) && finite(row.in) && row.in > 0 && !row.done && !finite(row.actual) && /^\d{4}-\d{2}-\d{2}$/.test(row.date || '') && /^\d{2}:\d{2}$/.test(row.clock || '');
    function delayMinutes(text) {
      const value = String(text || '').trim().replace(/\s*(시간|h|hr)$/i, '');
      const clock = value.match(/^([+-]?)(\d{1,2}):([0-5]\d)$/);
      const minutes = clock ? (Number(clock[2]) * 60 + Number(clock[3])) * (clock[1] === '-' ? -1 : 1)
        : /^[+-]?\d+(\.\d+)?$/.test(value) ? Math.round(Number(value) * 60) : Number.NaN;
      return Number.isFinite(minutes) && minutes !== 0 && Math.abs(minutes) <= 72 * 60 ? minutes : Number.NaN;
    }
    const rowWall = row => Date.parse(`${row.date}T${row.clock}:00Z`);
    function delayLabel(row) { return `${wallLabel(rowWall(row))} ${M.sandKind(row.note) || '입고'} ${M.format(row.in, 1)}톤`; }
    function closeDelay(refocus = false) {
      const box = $('sand').querySelector('.ssp-delay-row');
      if (!box) return;
      const index = box.dataset.sspDelayRow;
      box.remove();
      if (refocus) $('sand').querySelector(`[data-ssp-sand-delay="${index}"]`)?.focus();
    }
    function openDelay(index) {
      closeDelay();
      const row = state.plan.sand.rows[index], tr = $('sand').querySelector(`tbody tr[data-index="${index}"]`);
      if (!delayable(row) || !tr) return;
      const count = M.sandDelayRows(state.plan.sand, index).length;
      const box = document.createElement('tr');
      box.className = 'ssp-delay-row'; box.dataset.sspDelayRow = String(index);
      box.innerHTML = `<td colspan="8"><div class="ssp-delay" role="group" aria-label="입고 미루기">
          <b>${escape(delayLabel(row))}</b><span>부터 ${count}줄 모두</span>
          <input type="text" inputmode="decimal" autocomplete="off" maxlength="6" data-ssp-delay-hours value="1" aria-label="미룰 시간" title="2 → 2시간 뒤 · 1.5 또는 1:30 → 1시간 30분 · -1 → 1시간 앞으로">
          <span>시간 뒤로</span><span class="ssp-delay-to" data-ssp-delay-to></span>
          <button type="button" class="is-primary" data-ssp-delay-apply>미루기</button><button type="button" data-ssp-delay-cancel>취소</button>
          <small>이 줄부터 아래 줄이 입고·사용 모두 같은 시간만큼 밀립니다. 위 줄·완료한 줄은 그대로이고, 비고 끝에 '${escape(row.clock)}→새 시각 지연'이 남습니다.</small>
        </div></td>`;
      tr.after(box);
      updateDelayPreview();
      const input = box.querySelector('[data-ssp-delay-hours]');
      input.focus(); input.select();
    }
    function updateDelayPreview() {
      const box = $('sand').querySelector('.ssp-delay-row');
      if (!box) return;
      const row = state.plan.sand.rows[Number(box.dataset.sspDelayRow)];
      const minutes = delayMinutes(box.querySelector('[data-ssp-delay-hours]').value);
      box.querySelector('.ssp-delay').classList.toggle('is-invalid', !Number.isFinite(minutes));
      const to = box.querySelector('[data-ssp-delay-to]');
      if (!row || !Number.isFinite(minutes)) { to.textContent = '— 예: 2, 1.5, 1:30, -1'; return; }
      const next = wallLabel(rowWall(row) + minutes * 60000), same = next.slice(0, -6) === wallLabel(rowWall(row)).slice(0, -6); // 같은 날이면 시각만
      to.textContent = `→ ${same ? next.slice(-5) : next}부터 (${spanLabel(minutes)} ${minutes > 0 ? '지연' : '앞당김'})`;
    }
    /* ---------------- 운영정보 Bed Material 재고(BED_MATERIAL_AUTO_V1, 사용자 12-20 22:50) ----------------
       [운영정보 재고] → 채울 줄(M.bedMaterialTargets)의 OIS 조회 날짜마다 요청 → 서버에 그 시각까지 받은 결과가 있으면 바로 쓰고,
       없으면 회사 PC Agent가 OIS LOG SHEET B/M M/U BIN WEIGHT 1시간 값을 가져올 때까지 4초마다 확인(최대 5분) →
       빈 실측 칸을 채운다(그사이 적은 칸은 그대로, 되돌리기 한 번에 취소). 저장은 [저장]. PC·로그인만. */
    const OIS_REQUEST_API = '/api/ois-data-requests';
    const BM_POLL_MS = 4000, BM_WAIT_MS = 5 * 60000;
    let bmSeq = 0;
    const waitMs = ms => new Promise(resolve => root.setTimeout(resolve, ms));
    const dayLabel = date => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
    const bmTag = () => M.BED_MATERIAL_TAGS[state.plan.unit === 'unit1' ? 'unit1' : 'unit2'];
    const bmActive = item => item?.status === 'pending' || item?.status === 'processing';
    function oisStatus(text, kind = '') {
      const box = $('ois-status');
      if (!box) return;
      box.hidden = !text; box.textContent = text || ''; box.dataset.state = kind;
    }
    function syncOisButton() {
      const button = $('sand-ois');
      if (!button) return;
      const busy = Boolean(state.bm);
      button.disabled = busy || !signedIn() || isPhone();
      button.textContent = busy ? '가져오는 중…' : '운영정보 재고';
      button.title = `OIS LOG SHEET #${unitNo(state.plan.unit)} B/M M/U BIN WEIGHT(${bmTag()})의 1시간 값으로 지난 줄의 빈 재고 칸을 실측으로 채웁니다.\n`
        + '입고 줄은 완료 체크한 줄만, 그 시각 다음 정시 값(13:00 입고 → 14:00, 12:30 → 13:00). 입고 없는 줄은 그 시각 정시 값(12:00 → 12:00).\n'
        + '이미 적은 칸은 그대로 두고, 저장은 [저장]으로 합니다.';
    }
    // 완료된 결과가 이 표에 필요한 시각을 다 담았는지: 그 시각 값이 있거나, 그 시각 1시간 뒤에 받은 결과(그때도 없으면 OIS에 없는 값)
    function bmCovers(item, need, unit) {
      if (item?.status !== 'complete') return false;
      const values = M.bedMaterialValues([item.result], unit), collected = Date.parse(item.result?.collectedAt || '');
      return need.every(target => values.has(`${target.date}|${target.hour}`) || (Number.isFinite(collected) && collected >= target.sampleAt - 8 * 3600000));
    }
    async function bmCreate(date, forceRefresh) {
      const payload = await request(OIS_REQUEST_API, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestType: 'bed_material_level', targetDate: date, forceRefresh }) });
      if (!payload.item?.id) throw new Error('OIS 요청 번호를 받지 못했습니다.');
      return payload.item;
    }
    async function fillFromOis() {
      if (state.bm || isPhone() || !signedIn()) return;
      const unit = state.plan.unit, gen = planGen, seq = ++bmSeq;
      const targets = M.bedMaterialTargets(state.plan.sand, M.nowWall());
      if (!targets.length) {
        oisStatus('채울 칸이 없습니다 — 지난 시각의 빈 재고 칸만 채웁니다(입고 줄은 완료 체크한 줄만, 정시 값은 15분 뒤부터).', 'info');
        return;
      }
      const dates = [...new Set(targets.map(target => target.date))].sort();
      state.bm = { seq }; syncOisButton();
      const started = Date.now();
      try {
        oisStatus(`운영정보 Bed Material 재고 요청 · ${dates.map(dayLabel).join(', ')}`, 'busy');
        const jobs = [];
        for (const date of dates) { // 날짜마다 한 건(보통 1~3개). 서버는 같은 날짜의 진행 중 요청을 하나로 합친다
          const need = targets.filter(target => target.date === date);
          let item = await bmCreate(date, false);
          if (item.status === 'complete' && !bmCovers(item, need, unit)) item = await bmCreate(date, true); // 그 뒤 시각이 필요하면 새로
          jobs.push({ date, item });
        }
        while (jobs.some(job => bmActive(job.item)) && Date.now() - started < BM_WAIT_MS && seq === bmSeq && gen === planGen) {
          const waiting = jobs.filter(job => bmActive(job.item));
          const claimed = waiting.some(job => job.item.status === 'processing');
          oisStatus(`운영정보 Bed Material 재고 ${claimed ? '조회 중' : '회사 PC 대기'} · ${waiting.map(job => dayLabel(job.date)).join(', ')} · ${Math.round((Date.now() - started) / 1000)}초`, 'busy');
          await waitMs(BM_POLL_MS);
          for (const job of waiting) {
            try { job.item = (await request(`${OIS_REQUEST_API}?id=${encodeURIComponent(job.item.id)}`)).item || job.item; }
            catch (error) { if (error.status === 401) throw error; } // 잠깐 끊긴 것은 다음 확인에서 다시
          }
        }
        if (seq !== bmSeq) return;
        if (gen !== planGen) { oisStatus('다른 계획을 열어서 운영정보 재고를 채우지 않았습니다.', 'error'); return; }
        const done = jobs.filter(job => job.item?.status === 'complete');
        const values = M.bedMaterialValues(done.map(job => job.item.result), state.plan.unit);
        editGroup = 'ois:' + (++editSeq); history.cut(); // 되돌리기 한 번에 취소되게
        const outcome = M.fillBedMaterial(state.plan.sand, M.nowWall(), values, done.map(job => job.date));
        if (outcome.filled.length) { renderSand(); outcome.filled.forEach(item => flashSandRow(item.index)); }
        const late = jobs.filter(job => bmActive(job.item)), failed = jobs.filter(job => !bmActive(job.item) && job.item?.status !== 'complete');
        const parts = [];
        if (outcome.filled.length) parts.push(`재고 ${outcome.filled.length}칸을 채웠습니다(#${unitNo(state.plan.unit)} B/M Bin 정시 값)`);
        if (outcome.missing.length) parts.push(`OIS에 값이 없는 시각 ${outcome.missing.length}개(${outcome.missing.map(item => `${dayLabel(item.at)} ${item.at.slice(11, 16)}`).join(', ')})`);
        if (late.length) parts.push(`${late.map(job => dayLabel(job.date)).join(', ')}은 회사 PC가 5분 안에 처리하지 못했습니다 — 회사 PC Agent가 켜져 있는지 확인 후 다시 눌러 주세요`);
        if (failed.length) parts.push(failed.map(job => `${dayLabel(job.date)} ${job.item?.errorMessage || job.item?.status || '실패'}`).join(' · '));
        oisStatus(parts.join(' · ') || '채울 칸이 없습니다.', outcome.filled.length ? (late.length || failed.length || outcome.missing.length ? 'warn' : 'done') : 'error');
        if (outcome.filled.length) setMessage(`운영정보 재고 ${outcome.filled.length}칸을 채웠습니다 · 저장 전`, 'dirty');
        else renderStatus();
      } catch (error) {
        if (seq === bmSeq) oisStatus(`운영정보 재고를 가져오지 못했습니다: ${error.message}`, 'error');
      } finally {
        if (seq === bmSeq) { state.bm = null; syncOisButton(); }
      }
    }

    /* ---------------- 실제 값(STARTUP_ACTUAL_V1, 12-23) ----------------
       회사 PC Agent가 DataPARC에서 날짜별 1분 값을 읽어 서버에 남긴다(요청 startup_actual_minute, Excel 차선).
       - 계획을 열거나 범위(0시·칸·시각)·TAG가 바뀌면 서버에 남은 값만 읽는다(GET — 회사 PC 일 없음, 휴대폰도 보임)
       - [DataPARC에서 가져오기](PC·로그인): 표 첫 칸 ~ 마지막 칸 날짜마다 요청 → 회사 PC 처리 → 다시 읽어 그림
       - 항목 설정: 이름·TAG(쉼표 = 평균)·단위·축·계획 줄, 시점 TAG(LNG 유량·MOV). 계획과 함께 [저장]으로 남는다 */
    const ACTUAL_POLL_MS = 4000, ACTUAL_WAIT_MS = 10 * 60000;
    let actualSeq = 0, actualFetchSeq = 0, actualTimer = 0;
    const actualActive = item => item?.status === 'pending' || item?.status === 'processing';
    function actualKeyOf(plan) {
      const window = M.actualWindow(plan);
      return window ? `${window.dates.join(',')}|${M.actualTags(M.actualConfig(plan)).join(',')}` : '';
    }
    function actualNote(text, kind = '') { state.actual.note = text || ''; state.actual.kind = kind; paintActualBar(); }
    function paintActualBar() {
      const status = $('actual-status'), button = $('actual-fetch'), edit = $('actual-edit');
      if (status) { status.textContent = state.actual.note; status.dataset.state = state.actual.kind; status.hidden = !state.actual.note; }
      if (button) {
        const busy = Boolean(state.actual.job);
        button.disabled = busy || !signedIn() || isPhone();
        button.textContent = busy ? '가져오는 중…' : 'DataPARC에서 가져오기';
        button.title = '표 첫 칸 ~ 마지막 칸 시각의 실제 값을 회사 PC가 DataPARC 1분 값으로 읽어 옵니다(날짜마다 약 1분).\n이미 읽어 둔 지난 날짜는 다시 읽지 않고, 오늘은 10분 넘게 지난 값이면 새로 읽습니다.';
      }
      if (edit) edit.hidden = isPhone();
    }
    function checkActualKey() {
      const key = actualKeyOf(state.plan);
      if (key === state.actual.key) return;
      state.actual.key = key;
      root.clearTimeout(actualTimer);
      actualTimer = root.setTimeout(() => { void loadActualSaved(); }, 400);
    }
    function actualCoverage(window, tags) {
      const parts = state.actual.parts;
      if (!parts.length) return ['아직 가져온 실제 값이 없습니다' + (isPhone() ? ' — PC에서 가져올 수 있습니다.' : ' — [DataPARC에서 가져오기]를 누르세요.'), 'info'];
      const ok = new Set(), failed = new Map();
      for (const part of parts) for (const [tag, entry] of Object.entries(part.tags || {})) {
        if (entry?.status === 'ok') ok.add(tag); else if (!ok.has(tag)) failed.set(tag, entry?.failure || '값 없음');
      }
      const missingDates = window.dates.filter(date => !parts.some(part => part.date === date));
      const bad = tags.filter(tag => !ok.has(tag));
      const last = parts.map(part => String(part.collectedAt || '')).filter(Boolean).sort().pop();
      const lastText = last ? ` · ${M.wallText(Date.parse(last) + 9 * 3600000)}에 읽음` : '';
      const notes = [`DataPARC 1분 값${lastText}`];
      if (missingDates.length) notes.push(`${missingDates.map(dayLabel).join(', ')} 값 없음`);
      if (bad.length) notes.push(`못 읽은 TAG ${bad.map(tag => `${tag}${failed.get(tag) ? `(${failed.get(tag)})` : ''}`).join(', ')}`);
      return [notes.join(' · '), missingDates.length || bad.length ? 'warn' : 'done'];
    }
    async function loadActualSaved() {
      const plan = state.plan, window = M.actualWindow(plan), tags = M.actualTags(M.actualConfig(plan)), seq = ++actualSeq;
      if (!window || !window.dates.length || !tags.length || !signedIn()) {
        state.actual.parts = []; state.actual.data = null;
        actualNote(!window || !signedIn() ? '' : !tags.length ? '항목 설정에 TAG가 없습니다.' : '계획 시각이 아직 오지 않았습니다 — 지난 시각부터 실제 값을 볼 수 있습니다.', 'info');
        renderChart(); paintActualRows(); return;
      }
      try {
        const query = new URLSearchParams({ action: 'startup_actual', dates: window.dates.join(','), tags: tags.join(',') });
        const payload = await request(`${OIS_REQUEST_API}?${query}`);
        if (seq !== actualSeq) return;
        state.actual.parts = Array.isArray(payload.parts) ? payload.parts : [];
        state.actual.data = state.actual.parts.length ? M.actualMerge(state.actual.parts) : null;
        const [text, kind] = actualCoverage(window, tags);
        if (!state.actual.job) actualNote(text, kind);
      } catch (error) {
        if (seq !== actualSeq) return;
        if (!state.actual.job) actualNote(`저장된 실제 값을 읽지 못했습니다: ${error.message}`, 'error');
      }
      renderChart(); paintActualRows();
    }
    async function fetchActual() {
      if (state.actual.job || isPhone() || !signedIn()) return;
      const plan = state.plan, window = M.actualWindow(plan), config = M.actualConfig(plan), tags = M.actualTags(config), stepTags = M.actualStepTags(config);
      if (!window) { actualNote('0시 기준 시각과 표 칸 시각을 먼저 적어 주세요.', 'error'); return; }
      if (!window.dates.length) { actualNote('계획 시각이 아직 오지 않았습니다 — 지난 시각부터 가져올 수 있습니다.', 'info'); return; }
      if (!tags.length) { actualNote('항목 설정에 TAG가 없습니다.', 'error'); return; }
      const gen = planGen, seq = ++actualFetchSeq, started = Date.now();
      state.actual.job = { seq }; paintActualBar();
      try {
        actualNote(`실제 값 요청 · ${window.dates.map(dayLabel).join(', ')} · TAG ${tags.length}개`, 'busy');
        const jobs = [];
        for (const date of window.dates) { // 날짜마다 한 건. 서버가 이미 읽어 둔 결과(같은 TAG, 지난 날짜)는 그대로 돌려준다
          const payload = await request(OIS_REQUEST_API, { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ requestType: 'startup_actual_minute', targetDate: date, tags, stepTags, forceRefresh: false }) });
          if (!payload.item?.id) throw new Error('요청 번호를 받지 못했습니다.');
          jobs.push({ date, item: payload.item });
        }
        while (jobs.some(job => actualActive(job.item)) && Date.now() - started < ACTUAL_WAIT_MS && seq === actualFetchSeq && gen === planGen) {
          const waiting = jobs.filter(job => actualActive(job.item)), claimed = waiting.some(job => job.item.status === 'processing');
          actualNote(`실제 값 ${claimed ? 'DataPARC 조회 중' : '회사 PC 대기'} · ${waiting.map(job => dayLabel(job.date)).join(', ')} · ${Math.round((Date.now() - started) / 1000)}초`, 'busy');
          await waitMs(ACTUAL_POLL_MS);
          for (const job of waiting) {
            try { job.item = (await request(`${OIS_REQUEST_API}?id=${encodeURIComponent(job.item.id)}&compact=1`)).item || job.item; }
            catch (error) { if (error.status === 401) throw error; } // 잠깐 끊긴 것은 다음 확인에서 다시
          }
        }
        if (seq !== actualFetchSeq) return;
        if (gen !== planGen) { actualNote('다른 계획을 열어서 실제 값 가져오기를 멈췄습니다.', 'error'); return; }
        const late = jobs.filter(job => actualActive(job.item)), failed = jobs.filter(job => !actualActive(job.item) && job.item?.status !== 'complete');
        state.actual.job = null;
        await loadActualSaved();
        const problems = [
          ...late.map(job => `${dayLabel(job.date)} 회사 PC가 10분 안에 처리하지 못함`),
          ...failed.map(job => `${dayLabel(job.date)} ${job.item?.errorMessage || '실패'}`)
        ];
        if (problems.length) actualNote(`${state.actual.note ? state.actual.note + ' · ' : ''}${problems.join(' · ')}`, 'warn');
      } catch (error) {
        if (seq === actualFetchSeq) actualNote(`실제 값을 가져오지 못했습니다: ${error.message}`, 'error');
      } finally {
        if (seq === actualFetchSeq) { state.actual.job = null; paintActualBar(); }
      }
    }
    /* 표: 계획 줄 아래 '실제' 줄(값 + 차이), 직접 추가한 항목은 주요 작업 줄 위. 입력 칸이 없어 표 이동·고르기와 상관없다 */
    function paintActualRows() {
      const table = $('grid');
      if (!table) return;
      table.querySelectorAll('tr.ssp-row-actual').forEach(row => row.remove());
      if (!actualOn()) return;
      const plan = state.plan, list = M.hours(plan), clocks = M.columnClocks(plan, list), marks = milestoneColumns(plan);
      for (const item of M.actualShownItems(plan)) {
        const points = M.actualItemPoints(item, state.actual.data);
        const cells = M.actualCompare(plan, item, points, list);
        if (!cells.some(cell => finite(cell.actual))) continue;
        const digits = actualDigits(item), row = document.createElement('tr');
        row.className = 'ssp-row-actual' + (item.series ? ` is-${item.series}` : ' is-extra');
        row.innerHTML = `<th scope="row" title="${escape(`실제 ${item.name} · ${item.tags.join(', ')}${item.tags.length > 1 ? ' 평균' : ''}`)}"><span class="ssp-actual-swatch" style="background:${item.color}"></span>실제${item.series ? '' : ` ${escape(item.name)}`} <small>${escape(item.unit)}</small></th>` +
          cells.map((cell, index) => {
            const cls = [columnClass(cell.hour, marks), 'ssp-actual-cell'].filter(Boolean).join(' ');
            if (!finite(cell.actual)) return `<td class="${cls}"></td>`;
            const at = [clocks[index].day, clocks[index].time].filter(Boolean).join(' ');
            const title = `${at} 실제 ${M.format(cell.actual, digits)}${item.unit}${finite(cell.plan) ? ` · 계획 ${M.format(cell.plan, digits)} · 차이 ${signed(cell.diff, digits)}` : ''}`;
            const text = finite(cell.diff) ? signed(cell.diff, digits) : '';
            const diff = text ? `<span class="ssp-actual-diff${text === '±0' ? '' : cell.diff > 0 ? ' is-up' : ' is-down'}">${text}</span>` : '';
            return `<td class="${cls}" title="${escape(title)}"><span class="ssp-actual-value">${escape(M.format(cell.actual, digits))}</span>${diff}</td>`;
          }).join('');
        const anchor = item.series ? table.querySelector(`tbody tr.ssp-row-${item.series}`) : null;
        const events = table.querySelector('tbody tr.ssp-row-events');
        if (anchor) {
          let after = anchor; // 같은 계획 줄의 실제 줄이 여럿이면 차례로
          while (after.nextElementSibling?.classList.contains('ssp-row-actual') && after.nextElementSibling.classList.contains(`is-${item.series}`)) after = after.nextElementSibling;
          after.after(row);
        } else if (events) events.before(row);
        else table.tBodies[0]?.append(row);
      }
    }
    /* 항목 설정(PC): 계획에 actual이 없으면 호기 기본값을 복사해 고친다. TAG는 칸을 벗어날 때 확인(틀리면 빨간 칸 + 저장 막음) */
    function editableActual() {
      if (!state.plan.actual) state.plan.actual = M.clone(M.actualConfig(state.plan));
      return state.plan.actual;
    }
    function actualTagsFrom(text) { return [...new Set(String(text || '').split(/[\s,;]+/).map(tag => tag.trim().toUpperCase()).filter(Boolean))]; }
    function renderActualEditor() {
      const box = $('actual-editor');
      if (!box || box.hidden) return;
      const config = M.actualConfig(state.plan), seriesName = key => seriesLabel(M.SERIES.find(item => item.key === key), state.plan);
      const seriesOptions = value => `<option value=""${value ? '' : ' selected'}>없음(실제만)</option>` +
        M.ACTUAL_SERIES.map(key => `<option value="${key}"${value === key ? ' selected' : ''}>${escape(seriesName(key))}</option>`).join('');
      const colorOptions = value => M.ACTUAL_COLORS.map(color => `<option value="${color.key}"${value === color.key ? ' selected' : ''} style="color:${color.color}">● ${color.name}</option>`).join('');
      const rows = config.items.map((item, index) => `<tr data-index="${index}">
          <td><input type="text" maxlength="${M.ACTUAL_LIMITS.nameChars}" data-ssp-actual-field="name" data-index="${index}" value="${escape(item.name)}" placeholder="예: #2 HP 압력" aria-label="${index + 1}번 항목 이름"></td>
          <td><input type="text" data-ssp-actual-field="tags" data-index="${index}" value="${escape(item.tags.join(', '))}" list="sspActualTagHints" placeholder="예: PIC204LBA01CP201" spellcheck="false" aria-label="${index + 1}번 항목 TAG"></td>
          <td><input type="text" maxlength="${M.ACTUAL_LIMITS.unitChars}" data-ssp-actual-field="unit" data-index="${index}" value="${escape(item.unit)}" placeholder="bar" aria-label="${index + 1}번 항목 단위"></td>
          <td><select data-ssp-actual-field="axis" data-index="${index}" aria-label="${index + 1}번 항목 축"><option value="left"${item.axis === 'left' ? ' selected' : ''}>왼쪽 (℃)</option><option value="right"${item.axis === 'right' ? ' selected' : ''}>오른쪽 (% · MW)</option></select></td>
          <td class="ssp-actual-link"><select data-ssp-actual-field="series" data-index="${index}" aria-label="${index + 1}번 항목 계획 줄">${seriesOptions(item.series || '')}</select>${item.series ? '' : `<select data-ssp-actual-field="color" data-index="${index}" aria-label="${index + 1}번 항목 색">${colorOptions(item.color || M.ACTUAL_COLORS[index % M.ACTUAL_COLORS.length].key)}</select>`}</td>
          <td><button type="button" class="ssp-actual-remove" data-ssp-actual-remove="${index}" title="이 항목 지우기" aria-label="${index + 1}번 항목 지우기">×</button></td></tr>`).join('');
      const mark = kind => escape((config.marks[kind] || []).join(', '));
      box.innerHTML = `<div class="ssp-actual-editor-head"><h4>실제 값 항목 <small>계획 줄에 연결한 항목은 그 줄에 계획 값이 있을 때만 그립니다 · TAG를 여러 개 적으면 평균(쉼표로 나눔) · 고친 뒤 [저장]</small></h4>
          <div><button type="button" data-ssp-actual-add${config.items.length >= M.ACTUAL_LIMITS.items ? ' disabled' : ''}>항목 추가</button><button type="button" data-ssp-actual-reset title="${escape(unitLabel(state.plan.unit))} 기본 항목으로 되돌립니다">기본값으로</button></div></div>
        <table class="ssp-actual-items"><thead><tr><th>이름</th><th>DataPARC TAG</th><th>단위</th><th>축</th><th>계획 줄 · 색</th><th></th></tr></thead><tbody>${rows || '<tr><td colspan="6" class="ssp-actual-empty">항목이 없습니다 — [항목 추가]</td></tr>'}</tbody></table>
        <div class="ssp-actual-marks"><span class="ssp-actual-marks-title">실제 시점 TAG</span>
          <label title="쉼표로 두 TAG — LNG 유량(-CAL): 생긴 시각 = 보일러 점화 / 버너 입구 압력(CP911): 0으로 떨어진 시각(가스 투입 끝) = 연료전환완료">보일러 점화·연료전환완료 <small>LNG 유량, 버너 압력</small><input type="text" data-ssp-actual-mark="gas" value="${mark('gas')}" list="sspActualTagHints" spellcheck="false" aria-label="보일러 점화·연료전환완료 TAG"></label>
          <label title="Main Steam Supply MOV가 열린 시각 = Tie-in, 닫힌 시각 = Tie-out">Tie-in·Tie-out <small>MOV 열림·닫힘</small><input type="text" data-ssp-actual-mark="mov" value="${mark('mov')}" list="sspActualTagHints" spellcheck="false" aria-label="Tie-in·Tie-out TAG"></label></div>
        <datalist id="sspActualTagHints">${M.ACTUAL_TAG_HINTS.map(hint => `<option value="${escape(hint.tag)}">${escape(hint.label)}</option>`).join('')}</datalist>`;
    }
    function toggleActualEditor(open = $('actual-editor').hidden) {
      const box = $('actual-editor'), button = $('actual-edit');
      box.hidden = !open || isPhone();
      button.setAttribute('aria-expanded', String(!box.hidden));
      button.classList.toggle('is-open', !box.hidden);
      renderActualEditor();
    }
    function actualEdited(text) {
      state.message = text || ''; state.messageKind = text ? 'dirty' : '';
      renderChart(); paintActualRows(); renderStatus();
    }
    function commitActualField(input) {
      const index = Number(input.dataset.index), field = input.dataset.sspActualField, mark = input.dataset.sspActualMark;
      if (field === 'tags' || mark) {
        const tags = actualTagsFrom(input.value), max = mark ? M.ACTUAL_LIMITS.markTags : M.ACTUAL_LIMITS.itemTags;
        const config = M.clone(editableActual());
        if (mark) config.marks[mark] = tags; else if (config.items[index]) config.items[index].tags = tags;
        const bad = tags.find(tag => !M.ACTUAL_TAG.test(tag));
        const problem = bad ? `TAG '${bad}'를 알아볼 수 없습니다(영문·숫자·-·_만)` : tags.length > max ? `TAG는 ${mark ? '시점마다' : '항목마다'} ${max}개까지입니다`
          : M.actualTags(config).length > M.ACTUAL_LIMITS.tags ? `TAG는 모두 ${M.ACTUAL_LIMITS.tags}개까지입니다` : '';
        markInvalid(`actual:${mark || field}:${mark ? 0 : index}`, input, Boolean(problem));
        if (problem) { input.title = problem; setMessage(problem, 'error'); return; }
        input.title = '';
        state.plan.actual = config;
        input.value = tags.join(', ');
        actualEdited('실제 값 TAG를 바꿨습니다 · 저장 전 · [DataPARC에서 가져오기]로 새 TAG 값을 읽습니다');
        return;
      }
      const item = editableActual().items[index];
      if (!item) return;
      if (field === 'name') item.name = input.value.slice(0, M.ACTUAL_LIMITS.nameChars);
      else if (field === 'unit') item.unit = input.value.slice(0, M.ACTUAL_LIMITS.unitChars);
      else if (field === 'axis') item.axis = input.value === 'left' ? 'left' : 'right';
      else if (field === 'series') {
        if (M.ACTUAL_SERIES.includes(input.value)) { item.series = input.value; delete item.color; }
        else { delete item.series; item.color = M.ACTUAL_COLORS[index % M.ACTUAL_COLORS.length].key; }
        renderActualEditor();
      } else if (field === 'color') item.color = input.value;
      actualEdited('실제 값 항목을 바꿨습니다 · 저장 전');
    }
    function addActualItem() {
      const config = editableActual();
      if (config.items.length >= M.ACTUAL_LIMITS.items) return;
      const used = new Set(config.items.map(item => item.color).filter(Boolean));
      config.items.push({ name: '', tags: [], unit: '', axis: 'right', color: (M.ACTUAL_COLORS.find(color => !used.has(color.key)) || M.ACTUAL_COLORS[0]).key });
      renderActualEditor();
      panel.querySelector(`[data-ssp-actual-field="name"][data-index="${config.items.length - 1}"]`)?.focus();
      actualEdited('실제 값 항목을 추가했습니다 · 이름·TAG를 적고 저장하세요');
    }
    function removeActualItem(index) {
      const config = editableActual(), item = config.items[index];
      if (!item) return;
      config.items.splice(index, 1);
      clearInvalid(key => key.startsWith('actual:'));
      renderActualEditor();
      actualEdited(`실제 값 항목 '${item.name || '이름 없음'}'을 지웠습니다 · 저장 전 · Ctrl+Z로 되돌리기`);
    }
    function resetActual() {
      delete state.plan.actual;
      clearInvalid(key => key.startsWith('actual:'));
      renderActualEditor();
      actualEdited(`실제 값 항목을 ${unitLabel(state.plan.unit)} 기본값으로 되돌렸습니다 · 저장 전`);
    }
    function applyDelay() {
      const box = $('sand').querySelector('.ssp-delay-row');
      if (!box) return;
      const index = Number(box.dataset.sspDelayRow), row = state.plan.sand.rows[index];
      const input = box.querySelector('[data-ssp-delay-hours]'), minutes = delayMinutes(input.value);
      if (!delayable(row)) { closeDelay(); setMessage('입고가 있는(완료 안 한) 줄에서만 미룰 수 있습니다.', 'error'); return; }
      if (!Number.isFinite(minutes)) { setMessage('미룰 시간을 적어 주세요(예: 2 → 2시간 뒤, 1.5 또는 1:30, -1 → 1시간 앞 · 최대 72시간).', 'error'); input.focus(); input.select(); return; }
      const label = delayLabel(row), moving = M.sandDelayRows(state.plan.sand, index);
      editGroup = 'delay:' + (++editSeq); history.cut(); // 되돌리기 한 번에 취소되게
      const result = M.delaySandFrom(state.plan.sand, index, minutes);
      if (result.error) { setMessage(result.error, 'error'); input.focus(); input.select(); return; }
      clearInvalid(key => key.startsWith('sand:')); state.pending.clear();
      renderSand();
      const rows = state.plan.sand.rows;
      moving.forEach(item => flashSandRow(rows.indexOf(item)));
      $('sand').querySelector(`tbody tr[data-index="${index}"]`)?.scrollIntoView({ block: 'nearest' });
      const text = `${label}부터 ${result.moved}줄을 ${spanLabel(minutes)} ${minutes > 0 ? '미뤄' : '당겨'}`;
      if (state.current && signedIn() && !isPhone()) {
        const note = { index, text: `${text} 저장했습니다`, fail: '입고 미루기를 저장하지 못했습니다' };
        if (state.saving) state.saveAgain = note; else void save({ note });
      } else setMessage(`${text} 두었습니다 · 저장 전`, 'dirty');
    }
    function renderMemo() {
      panel.querySelectorAll('[data-ssp-memo]').forEach(area => {
        if (document.activeElement !== area) area.value = state.plan.sand.memo[area.dataset.sspMemo] || '';
      });
    }
    /* 유동사 탭 '시간 옮기기 [±N]시간'(SAND_FOLLOW_BASE_V1): 0시 기준 시각과 따로 입고·사용 시간을 옮길 때(예전에 0시만 바꾼 계획 맞추기 등) */
    function shiftSandByInput() {
      const input = $('sand-shift'), text = input.value.trim().replace(/\s*(시간|h|hr)$/i, ''), hours = Number(text);
      if (!/^[+-]?\d+(\.\d+)?$/.test(text) || !hours || Math.abs(hours) > 240) { setMessage('옮길 시간을 숫자로 적어 주세요(예: +15, -2, 1.5 · 최대 240시간).', 'error'); input.focus(); return; }
      const minutes = Math.round(hours * 60), moved = M.shiftSandRows(state.plan.sand, minutes);
      if (!moved) { setMessage('옮길 줄이 없습니다(기초 재고 줄·완료한 줄은 그대로 둡니다).', 'error'); return; }
      input.value = '';
      renderSand();
      setMessage(`유동사 입고 계획 시간을 ${spanLabel(minutes)} ${minutes > 0 ? '늦췄습니다' : '앞당겼습니다'}(${moved}줄 · 기초 재고·완료 줄은 그대로) · 저장 전`, 'dirty');
    }
    /* 분 → '15시간' · '1시간 30분' · '30분' */
    function spanLabel(minutes) {
      const total = Math.abs(Math.round(minutes)), hours = Math.floor(total / 60), mins = total % 60;
      return hours ? `${hours}시간${mins ? ` ${mins}분` : ''}` : `${mins}분`;
    }
    /* 읽기 쉽게(SAND_READABLE_V1): 날짜가 바뀌는 줄은 날짜 진하게 + 위에 굵은 줄, 같은 날 줄은 날짜 흐리게,
       입고가 있는 줄은 입고 칸 파랑(비고가 재이용이면 주황) */
    function paintSandRows() {
      let previous = null;
      state.plan.sand.rows.forEach((row, index) => {
        const tr = $('sand').querySelector(`tbody tr[data-index="${index}"]`);
        if (!tr) return;
        const date = row.date || '';
        tr.classList.toggle('is-day-start', Boolean(date) && date !== previous);
        tr.classList.toggle('is-same-day', Boolean(date) && date === previous);
        const hasIn = finite(row.in) && row.in > 0;
        tr.classList.toggle('has-in', hasIn);
        tr.classList.toggle('is-reuse', hasIn && /재이용|재사용/.test(row.note || '')); // 비고가 재이용이면 주황(신사 등 그 밖의 입고는 파랑)
        // 입고 미루기(SAND_DELAY_V1·V2): 미룰 수 있는 줄에만 [미루기], 비고에 '18:30→20:30 지연'이 있으면 시간 글자 주황
        const delay = tr.querySelector('[data-ssp-sand-delay]');
        if (delay) delay.hidden = !delayable(row);
        const delayed = /\d{2}:\d{2} (지연|앞당김)$/.test(row.note || '');
        tr.classList.toggle('is-delayed', delayed);
        const clock = tr.querySelector('[data-ssp-sand-field="clock"]');
        if (clock) clock.title = delayed ? `처음 계획에서 옮긴 입고 — ${row.note.slice(row.note.lastIndexOf('·') + 1).trim()}` : '1900 → 19:00, 900 → 09:00';
        if (date) previous = date;
      });
    }
    function renderSandTotals() {
      paintSandRows();
      const balance = M.sandBalance(state.plan.sand), shown = M.sandShown(balance);
      // 실측 뒤 줄(SAND_FUTURE_BLANK_V1): 마지막 실측 줄 아래는 사용·재고를 비움(계획 사용은 보관만)
      balance.rows.forEach((row, index) => paintStockCell(row, index, index ? balance.rows[index - 1].stock : state.plan.sand.openingStock, shown.cut !== null && index > shown.cut));
      paintActualTotal(balance);
      paintNowSand(); // 표 위 '지금' 줄의 재고도 바로(실측을 적으면 '재고 60톤(실측)')
      const set = (key, value, prefix = '') => { const cell = panel.querySelector(`[data-ssp-total="${key}"]`); if (cell) cell.textContent = value === null ? '' : prefix + M.format(value, 2); };
      set('in', balance.rows.length ? balance.totalIn : null);
      set('use', balance.rows.length ? shown.use : null);
      set('stock', shown.stock, shown.cut !== null ? '현재 ' : '최종 ');
      const stockTotal = panel.querySelector('[data-ssp-total="stock"]');
      if (stockTotal) stockTotal.title = shown.cut !== null ? `마지막 실측 재고(${sandMeasuredAt(shown.row)}) — 그 아래 줄은 실측이 들어오면 채워집니다` : '마지막 줄까지 계산한 재고';
    }
    /* 실측 재고(SAND_ACTUAL_V1): 재고 칸은 입력 — 비우면 계산값(앞 줄 재고 + 입고 − 사용)을 예전 글자처럼 보이고, 실제 Bed Material 재고를 적으면
       그 값(실측, 청록 + '실측')을 쓴다. 실측 줄의 사용 칸은 '앞 줄 재고 + 입고 − 실측 재고'로 계산한 투입량(읽기 전용, 기울임) — 적어 둔 계획 사용은 보관만 */
    // 실측 줄의 시각 글자: 운영정보 값이면 그 정시, 직접 적은 값이면 그 줄 날짜·시간
    function sandMeasuredAt(row) {
      if (!row) return '';
      if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(String(row.actualAt || ''))) return `${shortDate(row.actualAt.slice(0, 10))} ${row.actualAt.slice(11, 16)} 운영정보`;
      return [row.date && shortDate(row.date), row.clock].filter(Boolean).join(' ');
    }
    function paintStockCell(row, index, before, later = false) {
      const cell = panel.querySelector(`[data-ssp-stock="${index}"]`), input = cell?.querySelector('input');
      if (!cell || !input) return;
      cell.classList.toggle('is-negative', !later && finite(row.stock) && row.stock < 0);
      cell.classList.toggle('is-actual', row.measured);
      cell.classList.toggle('is-later', later);
      // 운영정보에서 가져온 실측(BED_MATERIAL_AUTO_V1): 표에 그 정시('운영 14:00'), 마우스를 올리면 TAG·날짜
      const ois = row.measured && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(String(row.actualAt || ''));
      cell.classList.toggle('is-ois', ois);
      if (ois) cell.dataset.tag = `운영 ${row.actualAt.slice(11, 16)}`; else delete cell.dataset.tag;
      input.title = ois ? `운영정보 #${unitNo(state.plan.unit)} B/M M/U BIN WEIGHT ${shortDate(row.actualAt.slice(0, 10))} ${row.actualAt.slice(11, 16)} 값 (${M.BED_MATERIAL_TAGS[state.plan.unit === 'unit1' ? 'unit1' : 'unit2']}) — 고쳐 적으면 직접 잰 실측으로 바뀝니다`
        : '비우면 계산값(앞 줄 재고 + 입고 − 사용). 실제 Bed Material 재고를 적으면 그 값(실측)을 쓰고, 이 줄 사용(투입)은 자동 계산';
      input.placeholder = row.measured || later ? '' : finite(row.stock) ? M.format(row.stock, 2) : '—';
      if (later) input.title = '실측 뒤 줄 — 운영정보 값이 들어오면 채워집니다(실제 재고를 직접 적어도 됩니다)';
      const use = panel.querySelector(`[data-ssp-sand-field="use"][data-index="${index}"]`);
      if (!use) return;
      const wasDerived = use.classList.contains('is-derived'), wasLater = use.classList.contains('is-later');
      use.readOnly = row.measured || later;
      use.classList.toggle('is-derived', row.measured);
      use.classList.toggle('is-later', later);
      use.classList.toggle('is-negative', row.measured && finite(row.used) && row.used < 0);
      if (row.measured) {
        use.value = finite(row.used) ? M.format(row.used, 2) : '';
        use.title = !finite(row.used) ? '기초 재고가 없어 이 줄 투입량은 계산할 수 없습니다'
          : `실측 재고로 계산한 투입량 = 앞 줄 재고 ${M.format(before, 2)} + 입고 ${M.format(finite(row.in) ? row.in : 0, 2)} − 실측 재고 ${M.format(row.actual, 2)}`
            + (row.used < 0 ? ' — 재고가 입고보다 더 늘었습니다. 입고 톤수나 실측값을 확인하세요' : '') + (finite(row.use) ? ` (적어 둔 계획 사용 ${M.format(row.use, 2)}톤)` : '');
      } else if (later) {
        use.value = '';
        use.title = `실측 뒤 줄 — 사용(투입)은 실측이 들어오면 계산됩니다${finite(row.use) ? ` (적어 둔 계획 사용 ${M.format(row.use, 2)}톤은 보관 — 실측을 지우거나 복사해서 새로 하면 다시 보임)` : ''}`;
      } else if (wasDerived || wasLater) { use.value = finite(row.use) ? String(row.use) : ''; use.title = ''; }
    }
    /* 실측 기준 총 투입량: 기초 재고 + 입고 − 마지막 실측 재고(= 그 줄까지 사용 합). 제목 옆 배지 + 합계 아래 줄.
       기초 재고가 없으면 첫 실측 재고부터 셈(첫 실측 + 그 뒤 입고 − 마지막 실측) */
    function paintActualTotal(balance) {
      const info = balance.actual, badge = $('injected'), row = panel.querySelector('[data-ssp-actual-row]'), cell = panel.querySelector('[data-ssp-actual-total]');
      const formula = info ? sandActualFormula(info, state.plan.sand) : '';
      if (badge) {
        badge.hidden = !info;
        badge.textContent = info ? `실측 총 투입 ${M.format(info.injected, 1)}톤` : '';
        badge.title = info ? `${formula} = ${M.format(info.injected, 2)}톤` : '';
      }
      if (row) row.hidden = !info;
      if (cell) cell.innerHTML = info ? `<b>${escape(M.format(info.injected, 2))}</b> <small>ton</small> <span>= ${escape(formula)}</span>` : '';
    }
    function updateSandCell(input) {
      const index = Number(input.dataset.index), key = input.dataset.sspSandField, row = state.plan.sand.rows[index];
      if (!row) return;
      if (key === 'date' || key === 'clock') {
        // 칸을 벗어날 때(Enter·Tab·클릭) 정리한다: 1900 → 19:00, 1220 → 2025-12-20.
        const parsed = key === 'date' ? M.parseDateText(input.value, sandYear(index)) : M.parseClock(input.value);
        markInvalid(`sand:${index}:${key}`, input, parsed === false);
        if (parsed === false) { renderStatus(); return; }
        row[key] = parsed || '';
        input.value = row[key];
        // 시간만 적고 날짜가 비어 있으면 윗줄 날짜를 이어 쓴다.
        if (key === 'clock' && row.clock && !row.date) {
          const previous = state.plan.sand.rows.slice(0, index).reverse().find(item => item.date);
          if (previous) {
            row.date = previous.date;
            const dateInput = panel.querySelector(`[data-ssp-sand-field="date"][data-index="${index}"]`);
            if (dateInput) { dateInput.value = row.date; markInvalid(`sand:${index}:date`, dateInput, false); }
          }
        }
      }
      else if (key === 'note') row.note = input.value.slice(0, 60);
      else if (key === 'actual') { // 실측 재고: 0 이상 숫자, 비우면 계산값으로
        const value = M.parseNumber(input.value), bad = Number.isNaN(value) || (value !== null && value < 0);
        markInvalid(`sand:${index}:actual`, input, bad);
        if (!bad) { delete row.actualAt; if (value === null) delete row.actual; else row.actual = value; } // 직접 적으면 운영정보 시각은 지움
      } else {
        const value = M.parseNumber(input.value);
        markInvalid(`sand:${index}:${key}`, input, Number.isNaN(value));
        if (!Number.isNaN(value)) row[key] = value;
      }
      state.message = ''; renderSandTotals(); renderStatus();
    }
    /* 연도 없이 적은 날짜(1220)에 붙일 연도: 윗줄 날짜 → 0시 기준 시각 → 작성일 → 올해. */
    function sandYear(index) {
      const previous = state.plan.sand.rows.slice(0, index).reverse().find(item => item.date);
      const source = previous?.date || state.plan.baseTime || state.plan.documentDate || todayKst();
      return source.slice(0, 4);
    }
    function addSandRow(values = {}) {
      if (state.plan.sand.rows.length >= M.LIMITS.sandRows) { setMessage(`유동사 표는 최대 ${M.LIMITS.sandRows}행입니다.`, 'error'); return false; }
      state.plan.sand.rows.push({ ...M.nextSandTime(state.plan), in: null, use: null, note: '', done: false, ...values });
      return true;
    }
    /* 그래프 화살표(직접 입력): 시작 hr, 끝 hr, 내용 */
    function renderArrows() {
      $('arrows').innerHTML = arrowTable(state.plan.arrows || (state.plan.arrows = []), 'ssp');
    }
    function updateArrowCell(input) {
      const key = input.dataset.sspArrowField, ok = readArrowCell(state.plan, input, key);
      markInvalid(`arrow:${key}:${input.dataset.index}`, input, !ok);
      if (!ok) { setMessage(`화살표 hour는 ${M.LIMITS.hourMin}~${M.LIMITS.hourMax} 사이 숫자로 적어 주세요.`, 'error'); return; }
      state.message = ''; renderChart(); renderStatus();
    }
    function renderReuse() {
      const totals = M.reuseTotals(state.plan.sand.reuse);
      $('reuse').innerHTML = `<caption class="ssp-sr-only">재이용·신사 입고 물량 계산</caption>
        <thead><tr><th scope="col">구분</th><th scope="col">수량 <small>EA·대</small></th><th scope="col">단위중량 <small>ton</small></th><th scope="col">물량 <small>ton</small></th><th scope="col"><span class="ssp-sr-only">삭제</span></th></tr></thead>
        <tbody>${totals.rows.map((row, index) => `<tr>
          <td><input type="text" maxlength="40" data-ssp-reuse-field="label" data-index="${index}" data-r="${index}" data-c="0" value="${escape(row.label)}" aria-label="${index + 1}행 구분"></td>
          <td><input type="text" inputmode="decimal" data-ssp-reuse-field="count" data-index="${index}" data-r="${index}" data-c="1" value="${finite(row.count) ? String(row.count) : ''}" aria-label="${index + 1}행 수량"></td>
          <td><input type="text" inputmode="decimal" data-ssp-reuse-field="unitTon" data-index="${index}" data-r="${index}" data-c="2" value="${finite(row.unitTon) ? String(row.unitTon) : ''}" aria-label="${index + 1}행 단위중량"></td>
          <td class="ssp-stock" data-ssp-reuse-ton="${index}">${row.ton === null ? '—' : escape(M.format(row.ton, 2))}</td>
          <td class="ssp-row-action"><button type="button" data-ssp-reuse-remove="${index}" aria-label="${index + 1}행 삭제" title="행 삭제">×</button></td></tr>`).join('') ||
          '<tr><td colspan="5" class="ssp-empty-row">필요할 때 행을 추가하세요.</td></tr>'}</tbody>
        <tfoot><tr><th scope="row" colspan="3">합계</th><td data-ssp-reuse-total>${totals.total === null ? '' : escape(M.format(totals.total, 2))}</td><td></td></tr></tfoot>`;
    }
    function updateReuseCell(input) {
      const index = Number(input.dataset.index), key = input.dataset.sspReuseField, row = state.plan.sand.reuse[index];
      if (!row) return;
      if (key === 'label') row.label = input.value.slice(0, 40);
      else {
        const value = M.parseNumber(input.value);
        markInvalid(`reuse:${index}:${key}`, input, Number.isNaN(value));
        if (!Number.isNaN(value)) row[key] = value;
      }
      const totals = M.reuseTotals(state.plan.sand.reuse);
      const cell = panel.querySelector(`[data-ssp-reuse-ton="${index}"]`);
      if (cell) cell.textContent = totals.rows[index].ton === null ? '—' : M.format(totals.rows[index].ton, 2);
      panel.querySelector('[data-ssp-reuse-total]').textContent = totals.total === null ? '' : M.format(totals.total, 2);
      state.message = ''; renderStatus();
    }

    /* ---------------- 엑셀식 이동·붙여넣기 ---------------- */
    const cellAt = (table, r, c) => table.querySelector(`input[data-r="${r}"][data-c="${c}"]`);
    function move(input, dr, dc) {
      const table = input.closest('table');
      let r = Number(input.dataset.r), c = Number(input.dataset.c);
      // 세로 이동은 한 칸, 가로 이동은 자동 계산 칸(재고 등)을 건너뛴다.
      for (let step = 0; step < 3; step++) {
        r += dr; c += dc;
        const next = cellAt(table, r, c);
        if (next) { next.focus(); if (next.type !== 'datetime-local') next.select?.(); return true; }
        if (dr) return false;
      }
      return false;
    }
    panel.addEventListener('keydown', event => {
      const input = event.target;
      if (event.key === 'Enter' && input.matches?.('[data-ssp-col-hour]')) { event.preventDefault(); addColumn(); return; }
      if (event.key === 'Enter' && !event.isComposing && input.matches?.('[data-ssp-sand-shift]')) { event.preventDefault(); shiftSandByInput(); return; }
      if (!input.matches?.('table input[data-r]') || input.closest('[data-ssd-root]') || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
      const dateTime = input.type === 'datetime-local';
      const allSelected = !dateTime && input.value.length > 0 && input.selectionStart === 0 && input.selectionEnd === input.value.length;
      const atStart = !dateTime && (allSelected || (input.selectionStart === 0 && input.selectionEnd === 0));
      const atEnd = !dateTime && (allSelected || (input.selectionStart === input.value.length && input.selectionEnd === input.value.length));
      let handled = false;
      if (event.key === 'Enter') handled = move(input, event.shiftKey ? -1 : 1, 0) || true;
      else if (event.key === 'ArrowDown' && !dateTime) handled = move(input, 1, 0);
      else if (event.key === 'ArrowUp' && !dateTime) handled = move(input, -1, 0);
      else if (event.key === 'ArrowRight' && atEnd) handled = move(input, 0, 1);
      else if (event.key === 'ArrowLeft' && atStart) handled = move(input, 0, -1);
      if (handled) event.preventDefault();
    });
    // 일·시간 칸은 누르면 글자 전체를 골라 둔다(엑셀처럼 바로 덮어쓰기). 기동·정지 두 탭 모두.
    panel.addEventListener('focusin', event => {
      const input = event.target;
      if (input.matches?.('[data-ssp-clock], [data-ssd-clock]')) root.requestAnimationFrame(() => { if (document.activeElement === input) input.select(); });
    });
    panel.addEventListener('paste', event => {
      const input = event.target;
      if (!input.matches?.('table input[data-r]') || input.closest('[data-ssd-root]')) return; // 정지 탭은 shutdown-plan.js가 처리
      const text = event.clipboardData?.getData('text/plain') || '';
      if (!/[\t\n]/.test(text.replace(/\r?\n$/, ''))) return; // 한 칸 붙여넣기는 기본 동작
      event.preventDefault();
      const matrix = text.replace(/\r/g, '').replace(/\n$/, '').split('\n').map(line => line.split('\t'));
      const table = input.closest('table'), r0 = Number(input.dataset.r), c0 = Number(input.dataset.c);
      const isSand = table.matches('[data-ssp-sand]');
      if (isSand) {
        const needed = r0 + matrix.length - state.plan.sand.rows.length;
        for (let i = 0; i < needed; i++) if (!addSandRow()) break;
        // 열: 0 날짜, 1 시간, 2 입고, 3 사용, 4 재고(재고 칸부터 붙이면 실측 재고, 앞 칸부터 여러 열이면 엑셀 계산값이라 무시), 5 비고.
        // 날짜 칸에 "2025-10-20 21:00"처럼 일시가 한 칸으로 붙어 오면(예전 엑셀 양식) 날짜·시간으로 나눈다.
        let rejected = 0, stockSkipped = false;
        matrix.forEach((cells, dr) => {
          const index = r0 + dr, row = state.plan.sand.rows[index];
          if (!row) return;
          let values = cells, start = c0;
          if (c0 === 0) {
            const combined = M.parseDateTimeText(cells[0], sandYear(index));
            if (combined?.clock) { values = [combined.date, combined.clock, ...cells.slice(1)]; start = 0; }
          }
          values.forEach((value, dc) => {
            const column = start + dc, text = String(value).trim();
            if (column === 0 || column === 1) {
              if (!text) return;
              const parsed = column === 0 ? M.parseDateText(text, sandYear(index)) : M.parseClock(text);
              if (parsed) row[column === 0 ? 'date' : 'clock'] = parsed; else rejected++;
            } else if (column === 2 || column === 3) {
              const number = M.parseNumber(text);
              if (Number.isNaN(number)) rejected++; else row[column === 2 ? 'in' : 'use'] = number;
            } else if (column === 4) {
              if (c0 !== 4) { if (text) stockSkipped = true; return; }
              const number = M.parseNumber(text);
              if (Number.isNaN(number) || (number !== null && number < 0)) rejected++; else { delete row.actualAt; if (number === null) delete row.actual; else row.actual = number; }
            } else if (column === 5) row.note = text.slice(0, 60);
          });
        });
        state.pending.clear();
        clearInvalid(key => key.startsWith('sand:'));
        renderSand(); renderStatus();
        setMessage(`${matrix.length}행을 붙여 넣었습니다.${stockSkipped ? ' 재고 열은 자동 계산값을 사용합니다(실측 재고는 재고 칸부터 붙여 넣으세요).' : c0 === 4 ? ' 재고 칸 값은 실측 재고로 넣었습니다.' : ''}${rejected ? ` 알아볼 수 없는 값 ${rejected}칸은 넣지 않았습니다.` : ''}`, rejected ? 'dirty' : '');
        return;
      }
      let skipped = 0, written = 0, clockRejected = 0, clockTouched = false;
      matrix.forEach((cells, dr) => cells.forEach((value, dc) => {
        const target = cellAt(table, r0 + dr, c0 + dc);
        if (!target) { if (value.trim()) skipped++; return; }
        target.value = value.trim(); written++;
        if (target.matches('[data-ssp-clock]')) { // 일·시간 칸
          clockTouched = true;
          const ok = readClockCell(state.plan, target, 'ssp');
          markInvalid(`curve:clock:${target.dataset.sspClock}:${target.dataset.hour}`, target, !ok);
          if (!ok) clockRejected++;
        } else target.dispatchEvent(new Event('input', { bubbles: true }));
      }));
      if (clockTouched) { syncClockCells(table, state.plan, 'ssp', true); renderChart(); renderStatus(); }
      setMessage(`${written}칸을 붙여 넣었습니다.${skipped ? ` 표 범위를 벗어난 ${skipped}칸은 넣지 않았습니다. 표시 시간을 늘려 주세요.` : ''}${clockRejected ? ` 알아볼 수 없는 날짜·시각 ${clockRejected}칸은 빨간색으로 남겼습니다.` : ''}`, skipped || clockRejected ? 'dirty' : '');
    });

    /* ---------------- 버튼 ---------------- */
    panel.addEventListener('click', event => {
      const button = event.target.closest('button');
      if (!button || !panel.contains(button) || button.disabled) return;
      if (button.dataset.sspTop) selectTop(button.dataset.sspTop);
      else if (button.dataset.sspSub) selectSub(button.dataset.sspSub);
      else if (button.hasAttribute('data-ssp-adv-toggle')) setAdvOpen(!$('curve-settings').classList.contains('is-adv-open'));
      else if (button.hasAttribute('data-ssp-undo')) stepHistory(true);
      else if (button.hasAttribute('data-ssp-redo')) stepHistory(false);
      else if (button.hasAttribute('data-ssp-copy')) copyPlan();
      else if (button.hasAttribute('data-ssp-history')) void openHistory();
      else if (button.hasAttribute('data-ssp-shift')) shiftSchedule();
      else if (button.hasAttribute('data-ssp-save') || button.hasAttribute('data-ssp-savebar-save')) void save();
      else if (button.hasAttribute('data-ssp-sand-shift-apply')) shiftSandByInput();
      else if (button.hasAttribute('data-ssp-delete')) void remove();
      else if (button.hasAttribute('data-ssp-new')) openSituation(button);
      else if (button.hasAttribute('data-ssp-template')) openTemplate(button);
      else if (button.hasAttribute('data-ssp-reload')) {
        if (state.current && confirmDiscard('최신 내용을 불러오면')) { void openPlan(state.current.id); void loadList(); }
      } else if (button.hasAttribute('data-ssp-fill')) {
        const { temp, filled } = M.fillByRate(state.plan);
        if (!filled) { setMessage('채울 빈칸이 없습니다. 시작 온도와 목표 온도를 먼저 입력하세요.'); return; }
        state.plan.series.temp = temp; clearInvalid(key => key.startsWith('curve:temp:'));
        renderGrid(); renderChart(); setMessage(`온도 빈칸 ${filled}개를 승온율로 채웠습니다. 저장 전에 확인해 주세요.`, 'dirty');
      } else if (button.hasAttribute('data-ssp-print')) {
        printChart();
      } else if (button.hasAttribute('data-ssp-pdf')) {
        void savePdf(printHtml(), { filename: curvePdfName(), button, onError: pdfError });
      } else if (button.hasAttribute('data-ssp-preview')) {
        openPreview('curve');
      } else if (button.hasAttribute('data-ssp-sand-print')) {
        printDoc(sandPrintHtml());
      } else if (button.hasAttribute('data-ssp-sand-pdf')) {
        void savePdf(sandPrintHtml(), { portrait: true, filename: sandPdfName(), button, onError: pdfError });
      } else if (button.hasAttribute('data-ssp-sand-preview')) {
        openPreview('sand');
      } else if (button.hasAttribute('data-ssp-sand-add')) {
        if (addSandRow()) {
          renderSand(); renderStatus();
          const last = state.plan.sand.rows.length - 1;
          panel.querySelector(`[data-ssp-sand-field="${state.plan.sand.rows[last].date ? 'in' : 'date'}"][data-index="${last}"]`)?.focus();
        }
      } else if (button.hasAttribute('data-ssp-sand-ois')) {
        void fillFromOis();
      } else if (button.dataset.sspSandDelay !== undefined) {
        openDelay(Number(button.dataset.sspSandDelay));
      } else if (button.hasAttribute('data-ssp-delay-apply')) {
        applyDelay();
      } else if (button.hasAttribute('data-ssp-delay-cancel')) {
        closeDelay(true);
      } else if (button.dataset.sspSandRemove !== undefined) {
        const index = Number(button.dataset.sspSandRemove);
        state.plan.sand.rows.splice(index, 1); clearInvalid(key => key.startsWith('sand:')); state.pending.clear();
        renderSand(); renderStatus();
      } else if (button.dataset.sspColRemove !== undefined) {
        removeColumn(Number(button.dataset.sspColRemove));
      } else if (button.hasAttribute('data-ssp-col-add')) {
        addColumn();
      } else if (button.hasAttribute('data-ssp-col-empty')) {
        removeEmptyColumns();
      } else if (button.hasAttribute('data-ssp-ref-add')) {
        const boxes = state.plan.noteBoxes || (state.plan.noteBoxes = []);
        if (boxes.length >= M.LIMITS.noteBoxes) { setMessage(`노란 상자는 최대 ${M.LIMITS.noteBoxes}개입니다.`, 'error'); return; }
        boxes.push({ hour: null, text: '' }); renderRefs(); renderStatus();
        panel.querySelector(`[data-ssp-ref-hour][data-index="${boxes.length - 1}"]`)?.focus();
      } else if (button.dataset.sspRefRemove !== undefined) {
        const index = Number(button.dataset.sspRefRemove), box = state.plan.noteBoxes[index];
        if (box && String(box.text || '').trim() && !root.confirm('이 노란 상자를 지울까요? 저장해야 반영됩니다.')) return;
        state.plan.noteBoxes.splice(index, 1); renderRefs(); renderChart(); renderStatus();
      } else if (button.hasAttribute('data-ssp-arrow-add')) {
        const rows = state.plan.arrows || (state.plan.arrows = []);
        if (rows.length >= M.LIMITS.arrows) { setMessage(`그래프 화살표는 최대 ${M.LIMITS.arrows}개입니다.`, 'error'); return; }
        rows.push({ from: null, to: null, text: '' }); renderArrows(); renderStatus();
        panel.querySelector(`[data-ssp-arrow-field="from"][data-index="${rows.length - 1}"]`)?.focus();
      } else if (button.dataset.sspArrowRemove !== undefined) {
        state.plan.arrows.splice(Number(button.dataset.sspArrowRemove), 1); clearInvalid(key => key.startsWith('arrow:'));
        renderArrows(); renderChart(); renderStatus();
      } else if (pickArrowStyle(state.plan, button, 'ssp')) { // 화살표 색·구간 칠하기(ARROW_COLOR_V1)
        renderArrows(); renderChart(); renderStatus(); arrowStyleFocus(panel, button, 'ssp');
      } else if (button.hasAttribute('data-ssp-reuse-add')) {
        if (state.plan.sand.reuse.length >= M.LIMITS.reuseRows) { setMessage(`물량 계산은 최대 ${M.LIMITS.reuseRows}행입니다.`, 'error'); return; }
        state.plan.sand.reuse.push({ label: '', count: null, unitTon: null }); renderReuse(); renderStatus();
        panel.querySelector(`[data-ssp-reuse-field="label"][data-index="${state.plan.sand.reuse.length - 1}"]`)?.focus();
      } else if (button.dataset.sspReuseRemove !== undefined) {
        state.plan.sand.reuse.splice(Number(button.dataset.sspReuseRemove), 1); clearInvalid(key => key.startsWith('reuse:'));
        renderReuse(); renderStatus();
      }
    });
    panel.addEventListener('keydown', event => { // 입고 미루기 입력 줄(SAND_DELAY_V1)
      if (!event.target.closest?.('.ssp-delay') || event.isComposing) return;
      if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); applyDelay(); }
      else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeDelay(true); }
    }, true);
    panel.addEventListener('input', event => { if (event.target.matches?.('[data-ssp-delay-hours]')) updateDelayPreview(); });
    $('list').addEventListener('change', event => {
      const id = event.target.value;
      if (!confirmDiscard('다른 계획을 열면')) { renderList(); return; }
      void openPlan(id ? Number(id) : null);
    });

    /* 되돌리기 단계 묶기(EDIT_TOOLS_V1): 한 칸에 이어 적는 글자는 한 단계, 버튼·붙여넣기·칸 벗어남(change)은 한 번에 한 단계.
       붙여넣기가 칸마다 일으키는 input(isTrusted=false)은 붙여넣기 묶음 그대로 둔다. 정지 탭은 shutdown-plan.js가 따로 기억한다. */
    const ownPane = target => !target.closest?.('[data-ssd-root]');
    panel.addEventListener('input', event => { if (event.isTrusted && ownPane(event.target)) editGroup = 'type:' + focusKey(event.target); }, true);
    panel.addEventListener('change', event => { if (ownPane(event.target)) { editGroup = 'change:' + (++editSeq); history.cut(); } }, true);
    panel.addEventListener('click', event => { if (ownPane(event.target)) editGroup = 'click:' + (++editSeq); }, true);
    panel.addEventListener('paste', event => { if (ownPane(event.target)) editGroup = 'paste:' + (++editSeq); }, true);
    bindEditKeys(panel.querySelector('[data-ssp-pane="startup"]'), {
      active: () => visible() && state.top === 'startup' && !isPhone(),
      undo: () => stepHistory(true), redo: () => stepHistory(false), save: saveByKey
    });
    bindWideMemo(panel);
    /* 실제 값(STARTUP_ACTUAL_V1): 표시 체크·가져오기·항목 설정 */
    $('actual-show').addEventListener('change', () => { renderChart(); paintActualRows(); });
    $('actual-fetch').addEventListener('click', () => { void fetchActual(); });
    $('actual-edit').addEventListener('click', () => toggleActualEditor());
    $('actual-editor').addEventListener('change', event => {
      if (event.target.matches?.('[data-ssp-actual-field], [data-ssp-actual-mark]')) { state.pending.delete('actual-tags'); commitActualField(event.target); }
    });
    $('actual-editor').addEventListener('input', event => {
      const input = event.target;
      if (input.matches?.('[data-ssp-actual-field="name"], [data-ssp-actual-field="unit"]')) commitActualField(input);
      else if (input.matches?.('[data-ssp-actual-field="tags"], [data-ssp-actual-mark]')) { state.pending.add('actual-tags'); state.message = ''; renderStatus(); } // TAG는 칸을 벗어날 때 확인
    });
    $('actual-editor').addEventListener('click', event => {
      const button = event.target.closest?.('button');
      if (!button) return;
      if (button.matches('[data-ssp-actual-add]')) addActualItem();
      else if (button.matches('[data-ssp-actual-remove]')) removeActualItem(Number(button.dataset.sspActualRemove));
      else if (button.matches('[data-ssp-actual-reset]')) resetActual();
    });
    /* 그래프를 누르면 그 값을 적는 칸으로: 점·막대 → 표 칸, 작업 상자 → 주요 작업 메모(자동 글자만이면 위쪽 주요 시점 칸),
       노란 상자 → 참고 사항 상자, 화살표 → 그래프 화살표 줄, 주요 시점 글자 → 위쪽 칸 */
    function goTo(spec) {
      const [kind, a, b] = String(spec || '').split(':');
      let el = null;
      if (kind === 'cell') el = panel.querySelector(`[data-ssp-cell="${a}"][data-hour="${b}"]`);
      else if (kind === 'event') {
        const memo = panel.querySelector(`[data-ssp-cell="events"][data-hour="${a}"]`);
        const milestone = M.MILESTONES.find(item => state.plan[item.key] === Number(a));
        el = String(state.plan.events[a] || '').trim() || !milestone ? memo : panel.querySelector(`[data-ssp-meta="${milestone.key}"]`);
        el = el || memo;
      } else if (kind === 'ref') el = panel.querySelector(`[data-ssp-ref-text][data-index="${a}"]`);
      else if (kind === 'arrow') el = panel.querySelector(`[data-ssp-arrow-field="text"][data-index="${a}"]`);
      else if (kind === 'meta') el = panel.querySelector(`[data-ssp-meta="${a}"]`);
      if (!revealField(el)) setMessage('그 값을 적는 칸이 표에 없습니다. 표시 시간과 칸을 확인해 주세요.');
    }
    $('chart').addEventListener('click', event => {
      const target = event.target.closest?.('[data-goto]');
      if (target) goTo(target.dataset.goto);
    });
    /* 그래프 점·막대를 위아래로 끌어 값 고치기(PC 마우스): 온도는 5℃, 나머지는 1 단위. 놓을 때까지 되돌리기 한 단계. */
    let chartFrame = 0;
    const redrawSoon = () => { if (!chartFrame) chartFrame = root.requestAnimationFrame(() => { chartFrame = 0; renderChart(); }); };
    bindPointDrag($('chart'), {
      enabled: () => !isPhone() && !state.saving && !state.planRequest,
      begin(key, hour) {
        const item = M.SERIES.find(entry => entry.key === key);
        if (!item || !$(`cell="${key}"][data-hour="${hour}"`)) return null; // 표에 칸이 있을 때만
        const axes = M.axes(state.plan); // 누른 때 눈금(끄는 동안 고정)
        const svg = $('chart').querySelector('svg'); // 지금 줄(NOW_LANE_V1)이 있으면 그래프가 그만큼 아래 — 그린 그대로의 위·아래를 쓴다
        return { axes, axis: axes[item.axis], Y0: Number(svg?.dataset.y0) || 26, Y1: Number(svg?.dataset.y1) || plotBottom(), step: key === 'temp' ? 5 : 1, item, from: state.plan.series[key][String(hour)], group: 'drag:' + (++editSeq) };
      },
      move(drag, value) {
        dragAxes = drag.axes;
        const hour = String(drag.hour);
        if (state.plan.series[drag.key][hour] === value) return;
        state.plan.series[drag.key][hour] = value;
        const input = $(`cell="${drag.key}"][data-hour="${hour}"`);
        if (input) { input.value = String(value); markInvalid(`curve:${drag.key}:${hour}`, input, false); }
        if (drag.key === 'temp') renderRates();
        editGroup = drag.group;
        state.message = `${seriesLabel(drag.item, state.plan)} ${hour}hr: ${M.format(drag.from)} → ${M.format(value)}${drag.item.unit} (놓으면 적용)`; state.messageKind = 'dirty';
        redrawSoon(); renderStatus();
      },
      end(drag) {
        dragAxes = null; history.cut();
        if (chartFrame) { root.cancelAnimationFrame(chartFrame); chartFrame = 0; }
        renderChart();
        const value = state.plan.series[drag.key][String(drag.hour)];
        setMessage(value === drag.from ? '값이 그대로입니다.' : `${seriesLabel(drag.item, state.plan)} ${drag.hour}hr을 ${M.format(drag.from)} → ${M.format(value)}${drag.item.unit}로 바꿨습니다 · 저장해야 반영 · Ctrl+Z로 되돌리기`, value === drag.from ? '' : 'dirty');
      }
    });

    /* 일정 밀기(SHIFT_HOURS_V1): 적은 hour부터 값·작업 메모·주요 시점·노란 상자·화살표와 칸을 함께 옮긴다. */
    let lastCellHour = null;
    panel.addEventListener('focusin', event => { if (event.target.matches?.('[data-ssp-cell]')) lastCellHour = Number(event.target.dataset.hour); });
    function shiftSchedule() {
      const fromInput = $('shift-from'), byInput = $('shift-by');
      const from = fromInput.value.trim() === '' ? Number.NaN : Number(fromInput.value);
      const by = byInput.value.trim() === '' ? Number.NaN : Number(byInput.value);
      let result = M.shiftHours(state.plan, from, by);
      if (!result.ok && result.conflict) {
        if (!root.confirm(`${result.message} 계속할까요?`)) return;
        result = M.shiftHours(state.plan, from, by, { overwrite: true });
      }
      if (!result.ok) { setMessage(result.message, 'error'); (Number.isInteger(from) ? byInput : fromInput).focus(); return; }
      editGroup = 'shift:' + (++editSeq);
      clearInvalid(key => key.startsWith('curve:') || key.startsWith('arrow:'));
      renderCurve();
      setMessage(`${from}hr부터 ${by > 0 ? '+' : ''}${by}hr ${by > 0 ? '밀었습니다' : '앞당겼습니다'}(값·작업 메모·주요 시점·노란 상자·화살표 함께, 유동사 입고 계획은 그대로) · 저장해야 반영 · Ctrl+Z로 되돌리기`, 'dirty');
    }
    panel.addEventListener('focusin', event => {
      const input = event.target;
      if (input.matches?.('[data-ssp-shift-from]') && input.value === '' && Number.isInteger(lastCellHour)) { input.value = String(lastCellHour); input.select(); }
    });
    panel.addEventListener('keydown', event => {
      if (event.key === 'Enter' && event.target.matches?.('[data-ssp-shift-from], [data-ssp-shift-by]')) { event.preventDefault(); shiftSchedule(); }
    });

    /* 저장 이력(PLAN_HISTORY_V1): 저장할 때마다 남는 저장본. 불러오면 '저장 전'으로 열리고 저장해야 그 내용이 된다. */
    const closeHistory = bindPopover($('history-pop'), $('history'));
    async function openHistory() {
      const pop = $('history-pop');
      if (!pop.hidden) { closeHistory(); return; }
      if (!state.current) return;
      const current = state.current;
      pop.hidden = false; $('history').setAttribute('aria-expanded', 'true');
      pop.innerHTML = '<p class="ssp-history-note">이력을 불러오는 중…</p>';
      try {
        const payload = await request(`${API}?id=${current.id}&history=1`, { method: 'GET' });
        if (!Array.isArray(payload.items)) throw new Error('이력 응답을 확인하지 못했습니다.');
        if (state.current?.id === current.id) pop.innerHTML = historyList(payload.items, state.current.revision);
      } catch (error) {
        pop.innerHTML = `<p class="ssp-history-note is-error">${escape(error.message || '이력을 불러오지 못했습니다.')}</p>`;
      }
    }
    async function loadRevision(revision) {
      if (!state.current) return;
      const id = state.current.id;
      try {
        const payload = await request(`${API}?id=${id}&revision=${revision}`, { method: 'GET' });
        if (!payload.item?.plan || state.current?.id !== id) throw new Error('저장본을 확인하지 못했습니다. 다시 열어 주세요.');
        closeHistory();
        editGroup = 'restore:' + (++editSeq);
        state.plan = M.withDefaults(payload.item.plan);
        const aligned = M.alignSand(state.plan, { guess: true }); // 예전 저장본도 유동사 표를 그 0시에 맞춰서
        state.invalid.clear(); state.pending.clear();
        renderCurve(); renderSand();
        setMessage(`v${revision}(${timeLabel(payload.item.savedAt)} ${payload.item.savedByName || ''} 저장)을 불러왔습니다${aligned.moved ? ` · ${alignText(aligned, true).replace(/ · 저장 전$/, '')}` : ''} · 저장하면 이 내용으로 되돌아갑니다 · Ctrl+Z로 취소`, 'dirty');
      } catch (error) { setMessage(error.message || '저장본을 불러오지 못했습니다.', 'error'); }
    }
    $('history-pop').addEventListener('click', event => {
      const button = event.target.closest?.('[data-history-load]');
      if (button) void loadRevision(Number(button.dataset.historyLoad));
    });

    function selectTop(top) {
      state.top = ['shutdown', 'condition'].includes(top) ? top : 'startup'; // 기동 조건(START_CONDITION_V1)은 startup-condition.js
      panel.querySelectorAll('[data-ssp-top]').forEach(button => button.setAttribute('aria-selected', String(button.dataset.sspTop === state.top)));
      panel.querySelectorAll('[data-ssp-pane]').forEach(pane => { pane.hidden = pane.dataset.sspPane !== state.top; });
      root.dispatchEvent(new CustomEvent('gs-startup-shutdown-top', { detail: state.top }));
    }
    function selectSub(sub) {
      state.sub = sub === 'sand' ? 'sand' : 'curve';
      panel.querySelectorAll('[data-ssp-sub]').forEach(button => button.setAttribute('aria-selected', String(button.dataset.sspSub === state.sub)));
      panel.querySelectorAll('[data-ssp-subpane]').forEach(pane => { pane.hidden = pane.dataset.sspSubpane !== state.sub; });
      if (state.sub === 'curve') renderChart(); // 숨어 있던 동안 폭을 몰라 다시 그린다(유동사 투입량 화살표를 다시 켜면 그 값도)
    }
    function renderAll() { renderList(); renderCurve(); renderSand(); }

    root.addEventListener('beforeunload', event => {
      if (!isDirty()) return;
      event.preventDefault(); event.returnValue = '';
    });
    // 정지 탭(shutdown-plan.js)이 같은 로그인·요청 방식을 쓰도록 넘겨준다.
    root.GSStartupShutdown.shared = Object.freeze({ panel, modal, request, authHeaders, signedIn, escape, timeLabel, todayKst, unitLabel, unitNo, requestId, planPicker, planOption,
      reportDoc, reportFoot, reportBottom, printDoc, previewDoc, savePdf, pdfName, kstText, shortDate,
      arrowTable, arrowSection, arrowMarkers, arrowSvg, arrowFillSvg, pickArrowStyle, arrowStyleFocus, readArrowCell, isPhone, plotBottom, colTools, hourHead, colCount,
      clockCells, syncClockCells, readClockCell, clockError,
      editTools, bindMoreMenu, focusKey, firstChangedCell, revealField, bindEditKeys, arrowLookup, historyList, bindPopover, createGridRange, bindPointDrag,
      placeValueLabels, valueLabelSvg, fitPlanSelect,
      situationDialog, templateDialog, situationMade, situationName, situationOptions, syncTemplateButton });
    // 휴대폰: 메모·개요·참고 사항 칸은 읽기 전용(키보드가 뜨지 않고, 긴 내용은 손가락으로 넘겨 봄). 정지 탭 칸도 포함.
    const syncPhoneReadOnly = () => panel.querySelectorAll('textarea').forEach(area => { area.readOnly = isPhone(); });
    phoneQuery?.addEventListener?.('change', () => { syncPhoneReadOnly(); renderChart(); });
    /* 절차서(startup-procedure.js)가 CURVE 0시를 기준 시각으로 쓰도록(PROC_BASE_LINK_V1):
       startupBase() = 지금 열린 기동 계획의 0시·보일러 점화 hr(없으면 null), ensureStartupPlan() = 열린 계획이 없으면 가장 최근 계획을 연다 */
    /* 기동 조건 탭(startup-condition.js)이 추천 상황으로 상황 고르기 창을 열 때 */
    root.GSStartupShutdown.openStartupSituation = ({ unit, hint, returnFocus } = {}) => {
      selectTop('startup');
      openSituation(returnFocus || null, { unit, hint });
    };
    root.GSStartupShutdown.startupBase = () => M.isBaseTime?.(state.plan.baseTime) ? Object.freeze({
      baseTime: state.plan.baseTime, ignitionHour: finite(state.plan.ignitionHour) ? state.plan.ignitionHour : null,
      title: state.plan.title || '', id: state.current?.id ?? null }) : null;
    root.GSStartupShutdown.ensureStartupPlan = () => {
      if (!signedIn() || state.current || state.planRequest || isDirty()) return;
      state.autoOpen = true;
      void loadList();
    };
    root.dispatchEvent(new CustomEvent('gs-startup-shutdown-ready'));
    root.GSStartupShutdown.printHtml = printHtml; // 인쇄 화면 확인용
    controller = {
      isDirty,
      selectView(view) {
        // 기동/정지 화면에서만 효율팀 창을 브라우저 크기에 맞게 넓힌다. 다른 메뉴로 가면 원래 크기.
        if (view === VIEW) modal.dataset.sspWide = 'true'; else delete modal.dataset.sspWide;
        if (view === VIEW) syncPhoneReadOnly();
        if (view !== VIEW || !visible()) return;
        renderStatus();
        state.autoOpen = true;
        void loadList();
        // 정지 탭을 보던 채로 다시 열었으면 정지 목록도 새로 받아 최근 계획을 연다.
        if (state.top !== 'startup') root.dispatchEvent(new CustomEvent('gs-startup-shutdown-top', { detail: state.top }));
      }
    };
    renderAll();
    startNowClock();
    // 창 크기가 바뀌거나 숨겨져 있던 화면이 보이게 되면 그래프를 새 폭으로 다시 그린다.
    let chartWidth = 0;
    if (root.ResizeObserver) new root.ResizeObserver(() => {
      const width = $('chart').clientWidth;
      if (width && Math.abs(width - chartWidth) > 4) { chartWidth = width; renderChart(); }
    }).observe($('chart'));
    if (visible()) controller.selectView(VIEW);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => { bindStartupMenu(); init(); }, { once: true });
  else { bindStartupMenu(); init(); }
})(typeof globalThis === 'object' ? globalThis : this);
