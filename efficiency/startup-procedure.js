/* STARTUP_PROCEDURE_V1: 효율팀 > 기동/정지 절차
   - 탭: Cold Start · Hot Start · Shut Down. 내용은 startup-procedure-data.js(원본 엑셀 그대로)
   - 기준 시각(0분)을 넣으면 단계마다 예상 시점을 보여 준다(엑셀 '예상시점' 열과 같은 계산: 기준 시각 + 시간(분)).
   - 찾기: 글자가 든 단계만 보이고 그 글자에 표시한다.
   - 서버에 저장하지 않는다. 기준 시각·마지막 탭은 이 브라우저에만 기억(localStorage). PC·휴대폰 모두 보기. */
(function (root) {
  'use strict';
  const DATA = root.GSStartupProcedureData;
  const document = root.document;
  if (!DATA || !document) return;
  const VIEW = 'startup-procedure';
  const STORE = 'gsShiftLog.startupProcedure.v1';
  const KEYS = ['cold', 'hot', 'shutdown'];
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const DAYS = ['일', '월', '화', '수', '목', '금', '토'];

  /* 기준 시각 'YYYY-MM-DDTHH:MM'(이 화면에서 적은 그대로의 한국 시각)에 분을 더한 시각. 시간대와 상관없이 글자 그대로 계산한다. */
  function parseBase(text) {
    const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(String(text || ''));
    if (!m) return null;
    const ms = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
    const d = new Date(ms);
    return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] ? ms : null;
  }
  function clockAt(base, minutes) {
    if (base === null || typeof minutes !== 'number') return null;
    const d = new Date(base + minutes * 60000);
    const pad = n => String(n).padStart(2, '0');
    return { date: `${d.getUTCMonth() + 1}/${d.getUTCDate()}`, day: DAYS[d.getUTCDay()], time: `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}` };
  }
  function nowText() {
    const d = new Date(Date.now() + 9 * 3600000);
    return d.toISOString().slice(0, 16);
  }
  const hourText = minutes => {
    if (typeof minutes !== 'number' || Math.abs(minutes) < 60) return '';
    const value = Math.round(minutes / 6) / 10;
    return `${value}hr`;
  };
  function readStore() {
    try { const value = JSON.parse(root.localStorage?.getItem(STORE) || '{}'); return value && typeof value === 'object' ? value : {}; }
    catch { return {}; }
  }
  function writeStore(value) {
    try { root.localStorage?.setItem(STORE, JSON.stringify(value)); } catch { /* 저장 공간을 못 쓰면 이번 화면에서만 기억 */ }
  }

  /* 찾기: 글자를 HTML로 바꾸면서 찾는 글자에 <mark>를 씌운다(대소문자 구분 없음). */
  function marker(query) {
    const q = String(query || '').trim();
    if (!q) return text => escape(text);
    const pattern = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    return text => {
      const source = String(text ?? '');
      let out = '', last = 0;
      source.replace(pattern, (hit, index) => { out += escape(source.slice(last, index)) + `<mark>${escape(hit)}</mark>`; last = index + hit.length; return hit; });
      return out + escape(source.slice(last));
    };
  }
  function stepText(step) {
    const parts = [step.no ? `${step.no}. ${step.name}` : step.name, ...(step.sub || [])];
    (step.data || []).forEach(item => parts.push(item.join(' : ')));
    (step.blocks || []).forEach(block => {
      if (block.k === 'table') {
        if (block.cap) parts.push(block.cap);
        block.head.forEach(row => row.forEach(cell => parts.push(cell[0])));
        block.rows.forEach(row => parts.push(row.join(' ')));
      } else parts.push(block.t, ...(block.s || []));
    });
    return parts.join('\n').toLowerCase();
  }

  /* '1) 내용' → 번호와 내용을 나눠 번호 뒤로 줄이 맞게 한다. */
  function numbered(text, hl, cls) {
    const m = /^(\d+\)|[⑴⑵⑶⑷⑸⑹⑺⑻⑼]|-|→|※)\s*([\s\S]*)$/.exec(text);
    if (!m) return `<div class="${cls}"><span class="spr-mark"></span><span>${hl(text)}</span></div>`;
    const mark = m[1] === '-' ? '·' : m[1];
    return `<div class="${cls}"><span class="spr-mark">${escape(mark)}</span><span>${hl(m[2])}</span></div>`;
  }
  function tableHtml(block, hl) {
    const head = block.head.map(row => `<tr>${row.map(([text, colspan, rowspan]) => `<th${colspan > 1 ? ` colspan="${colspan}"` : ''}${rowspan > 1 ? ` rowspan="${rowspan}"` : ''}>${hl(text)}</th>`).join('')}</tr>`).join('');
    const body = block.rows.map(row => `<tr>${row.map((cell, index) => index === 0 ? `<th scope="row">${hl(cell)}</th>` : `<td>${hl(cell)}</td>`).join('')}</tr>`).join('');
    return `<div class="spr-table-wrap"><table class="spr-mini-table">${block.cap ? `<caption>${hl(block.cap)}</caption>` : ''}<thead>${head}</thead><tbody>${body}</tbody></table></div>`;
  }
  function blocksHtml(blocks, hl) {
    return blocks.map(block => {
      if (block.k === 'table') return tableHtml(block, hl);
      const subs = (block.s || []).map(line => numbered(line, hl, 'spr-sub')).join('');
      if (block.k === 'note') return `<div class="spr-note">${numbered(block.t, hl, 'spr-line')}${subs}</div>`;
      return `<div class="spr-item">${numbered(block.t, hl, 'spr-line')}${subs}</div>`;
    }).join('');
  }
  function dataHtml(data, hl) {
    if (!data?.length) return '<p class="spr-none">N/A</p>';
    return `<dl class="spr-data">${data.map(item => item.length > 1
      ? `<div><dt>${hl(item[0])}</dt><dd>${hl(item[1])}</dd></div>`
      : `<div class="is-text"><dd>${hl(item[0])}</dd></div>`).join('')}</dl>`;
  }

  let controller = null;
  root.GSStartupProcedure = {
    selectView: view => controller?.selectView(view),
    calc: Object.freeze({ parseBase, clockAt, hourText, stepText, marker }) // 계산 확인용(테스트)
  };

  function init() {
    const panel = document.getElementById('efficiencyStartupProcedureView');
    const modal = document.getElementById('efficiencyTeamModal');
    if (!panel || !modal || panel.dataset.sprBound === 'true') return;
    panel.dataset.sprBound = 'true';
    const saved = readStore();
    const state = {
      key: KEYS.includes(saved.tab) ? saved.tab : 'cold',
      base: Object.fromEntries(KEYS.map(key => [key, typeof saved.base?.[key] === 'string' && parseBase(saved.base[key]) !== null ? saved.base[key] : ''])),
      query: ''
    };
    const remember = () => writeStore({ tab: state.key, base: state.base });
    const texts = Object.fromEntries(KEYS.map(key => [key, DATA.procedures[key].steps.map(stepText)]));

    panel.innerHTML = `<div class="spr">
      <header class="spr-heading"><h3>기동/정지 절차</h3>
        <div class="spr-tabs" role="tablist" aria-label="절차 구분">
          ${KEYS.map(key => `<button type="button" role="tab" data-spr-tab="${key}" aria-selected="false">${escape(DATA.procedures[key].tab)}</button>`).join('')}
        </div>
        <span class="spr-source" title="원본 파일: ${escape(DATA.source.file)}">원본 엑셀 ${escape(DATA.source.date)} · ${escape(DATA.source.version)}</span>
      </header>
      <div class="spr-toolbar">
        <div class="spr-base">
          <label class="spr-base-field"><span data-spr-base-label></span>
            <span class="spr-base-box"><span class="spr-base-text" data-spr-base-text aria-hidden="true"></span><input type="datetime-local" step="60" data-spr-base aria-describedby="sprBaseHint"></span></label>
          <button type="button" data-spr-now title="지금 시각을 기준 시각으로">지금</button>
          <button type="button" data-spr-clear title="기준 시각 지우기">지우기</button>
          <span class="spr-hint" id="sprBaseHint">기준 시각을 넣으면 단계마다 예상 시점이 나옵니다(엑셀 '예상시점'과 같은 계산). 이 브라우저에만 기억합니다.</span>
        </div>
        <label class="spr-find"><span class="spr-sr-only">절차에서 찾기</span><input type="search" data-spr-find placeholder="찾기 (예: Spiess)" autocomplete="off"></label>
        <span class="spr-find-count" data-spr-find-count role="status" aria-live="polite"></span>
      </div>
      <div class="spr-body">
        <nav class="spr-toc" aria-label="단계 목록" data-spr-toc></nav>
        <div class="spr-main">
          <table class="spr-table" data-spr-table>
            <caption class="spr-sr-only" data-spr-caption></caption>
            <colgroup><col class="spr-col-time"><col class="spr-col-step"><col class="spr-col-data"><col class="spr-col-items"></colgroup>
            <thead><tr><th scope="col">시간(분)<small data-spr-time-head></small></th><th scope="col">주요 운전 절차</th><th scope="col">운전 데이터 <small>(참고)</small></th><th scope="col">점검 및 조작 사항</th></tr></thead>
            <tbody data-spr-steps></tbody>
          </table>
          <p class="spr-empty" data-spr-empty hidden>찾는 글자가 든 단계가 없습니다.</p>
          <footer class="spr-foot" data-spr-foot></footer>
        </div>
      </div>
    </div>`;
    const $ = selector => panel.querySelector(selector);
    const baseInput = $('[data-spr-base]');
    const findInput = $('[data-spr-find]');

    function renderTabs() {
      panel.querySelectorAll('[data-spr-tab]').forEach(button => {
        const on = button.dataset.sprTab === state.key;
        button.setAttribute('aria-selected', String(on));
        button.tabIndex = on ? 0 : -1;
      });
      panel.querySelector('.spr').dataset.sprKind = state.key;
    }
    function renderBase() {
      const proc = DATA.procedures[state.key];
      $('[data-spr-base-label]').textContent = `기준 시각 (0분 = ${proc.baseLabel})`;
      if (document.activeElement !== baseInput) baseInput.value = state.base[state.key];
      const base = parseBase(state.base[state.key]);
      const c = clockAt(base, 0);
      $('[data-spr-base-text]').textContent = c ? `${c.date}(${c.day}) ${c.time}` : '날짜·시각 선택';
      $('[data-spr-base-text]').classList.toggle('is-empty', !c);
      $('[data-spr-time-head]').textContent = base === null ? '' : ' · 예상 시점';
      $('[data-spr-clear]').disabled = base === null;
    }
    function renderSteps() {
      const proc = DATA.procedures[state.key];
      const base = parseBase(state.base[state.key]);
      const query = state.query.trim().toLowerCase();
      const hl = marker(state.query);
      let shown = 0;
      $('[data-spr-caption]').textContent = `${proc.title} 단계별 절차`;
      $('[data-spr-steps]').innerHTML = proc.steps.map((step, index) => {
        if (query && !texts[state.key][index].includes(query)) return '';
        shown += 1;
        const c = clockAt(base, step.min);
        const hr = hourText(step.min);
        const time = step.pre
          ? '<span class="spr-pre-tag">시작 전</span>'
          : `<strong class="spr-min">${step.min}<small>분</small></strong>${hr ? `<span class="spr-hr">(${hr})</span>` : ''}${step.min === 0 ? '<span class="spr-zero-tag">기준</span>' : ''}`;
        const clock = c ? `<time class="spr-clock"><span>${c.date}(${c.day})</span><b>${c.time}</b></time>` : '';
        const sub = (step.sub || []).map(line => `<li>${hl(line)}</li>`).join('');
        return `<tr id="spr-${state.key}-${index}" class="spr-step${step.min === 0 ? ' is-zero' : ''}${step.pre ? ' is-pre' : ''}">
          <td class="spr-time">${time}${clock}</td>
          <th scope="row" class="spr-name"><span class="spr-name-line">${step.no ? `<span class="spr-no">${escape(step.no)}</span>` : ''}<span>${hl(step.name)}</span></span>${sub ? `<ul class="spr-step-sub">${sub}</ul>` : ''}</th>
          <td class="spr-datacell">${step.data?.length ? `<details class="spr-data-fold"><summary>운전 데이터 ${step.data.length}개</summary>${dataHtml(step.data, hl)}</details><div class="spr-data-full">${dataHtml(step.data, hl)}</div>` : dataHtml(step.data, hl)}</td>
          <td class="spr-items">${blocksHtml(step.blocks, hl)}</td>
        </tr>`;
      }).join('');
      // 찾는 중에는 휴대폰에서도 운전 데이터를 펼쳐 둔다(찾은 글자가 접힌 칸에 숨지 않게)
      if (query) panel.querySelectorAll('.spr-data-fold').forEach(fold => { fold.open = true; });
      $('[data-spr-empty]').hidden = shown > 0;
      $('[data-spr-find-count]').textContent = query ? `${shown}개 단계` : '';
      const zero = clockAt(base, 0);
      $('[data-spr-toc]').innerHTML = `<ol>${proc.steps.map((step, index) => {
        const hide = query && !texts[state.key][index].includes(query);
        const c = clockAt(base, step.min);
        // 기준 시각과 날짜가 다르면(정지 절차는 58시간까지) 날짜도 함께 보인다
        const clock = c ? `${c.date !== zero.date ? `<small>${c.date}</small>` : ''}${c.time}` : '';
        return `<li${hide ? ' class="is-dim"' : ''}><a href="#spr-${state.key}-${index}" data-spr-jump="${index}"${step.min === 0 ? ' class="is-zero"' : ''}>
          <span class="spr-toc-min">${step.pre ? '—' : step.min}</span><span class="spr-toc-name" title="${escape(step.no ? `${step.no}. ${step.name}` : step.name)}">${step.no ? `${escape(step.no)}. ` : ''}${escape(step.name)}</span>${clock ? `<span class="spr-toc-clock">${clock}</span>` : ''}</a></li>`;
      }).join('')}</ol>`;
      $('[data-spr-foot]').innerHTML = `${proc.note.map(line => `<p>※ Note · ${escape(line)}</p>`).join('')}
        <p>원본: ${escape(DATA.source.file)} · ${escape(proc.title)} 시트. 운전 데이터는 원본 작성 당시 실제 운전 값(참고용)입니다.</p>`;
    }
    function render() { renderTabs(); renderBase(); renderSteps(); }

    panel.addEventListener('click', event => {
      const tab = event.target.closest('[data-spr-tab]');
      if (tab) {
        state.key = tab.dataset.sprTab;
        remember(); render();
        panel.scrollTop = 0;
        return;
      }
      if (event.target.closest('[data-spr-now]')) {
        state.base[state.key] = nowText();
        remember(); renderBase(); renderSteps();
        return;
      }
      if (event.target.closest('[data-spr-clear]')) {
        state.base[state.key] = '';
        remember(); renderBase(); renderSteps();
        return;
      }
      const jump = event.target.closest('[data-spr-jump]');
      if (jump) {
        event.preventDefault();
        const row = panel.querySelector(`#spr-${state.key}-${jump.dataset.sprJump}`);
        if (row) {
          row.scrollIntoView({ block: 'start', behavior: 'smooth' });
          row.classList.remove('is-flash'); void row.offsetWidth; row.classList.add('is-flash');
        }
      }
    });
    panel.addEventListener('keydown', event => {
      const tab = event.target.closest('[data-spr-tab]');
      if (!tab || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const index = KEYS.indexOf(tab.dataset.sprTab);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? KEYS.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + KEYS.length) % KEYS.length;
      state.key = KEYS[next];
      remember(); render();
      panel.querySelector(`[data-spr-tab="${state.key}"]`)?.focus();
    });
    baseInput.addEventListener('change', () => {
      const value = baseInput.value;
      state.base[state.key] = parseBase(value) === null ? '' : value;
      remember(); renderBase(); renderSteps();
    });
    let findTimer = 0;
    findInput.addEventListener('input', () => {
      root.clearTimeout(findTimer);
      findTimer = root.setTimeout(() => { state.query = findInput.value; renderSteps(); }, 150);
    });

    controller = {
      selectView(view) {
        // 절차 화면에서도 효율팀 창을 브라우저 크기에 맞게 넓힌다(기동/정지 CURVE와 같은 방식). 다른 메뉴로 가면 원래 크기.
        if (view === VIEW) modal.dataset.sprWide = 'true'; else delete modal.dataset.sprWide;
        if (view === VIEW) render();
      }
    };
    render();
    if (!panel.hidden) controller.selectView(VIEW);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})(typeof globalThis === 'object' ? globalThis : this);
