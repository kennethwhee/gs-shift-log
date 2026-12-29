/* STARTUP_PROCEDURE_V1: 효율팀 > 기동/정지 > 절차서(12-18 메뉴 묶기 뒤 화면 제목도 '기동/정지 절차서')
   - 탭: Cold Start · Hot Start · Shut Down. 내용은 startup-procedure-data.js(원본 엑셀 그대로)
   - 기준 시각(0분)을 넣으면 단계마다 예상 시점을 보여 준다(엑셀 '예상시점' 열과 같은 계산: 기준 시각 + 시간(분)).
   - 찾기: 글자가 든 단계만 보이고 그 글자에 표시한다.
   - 기준 시각·마지막 탭·단계 목록 펼침은 이 브라우저에만 기억(localStorage). PC·휴대폰 모두 보기.
   12-18 추가: 왼쪽 단계 목록 숨기기(TOC_TOGGLE_V1), 운전 데이터 작은 표(DATA_COMPACT_V1),
   출력 미리보기·인쇄·PDF 저장(PROC_PRINT_V1 — A4 가로 여러 장, 원본 엑셀 인쇄와 같은 방향, PC만).
   12-18 '비정상 운전' 탭(UPSETS_V1): 운전 매뉴얼 6장 운전 이상(Operation Upsets) 번역 — startup-upsets-data.js. 구분 | 증상 | 조치 사항.
   12-18 내용 수정(PROCEDURE_EDIT_V1): 로그인 직원이 PC에서 탭 내용을 고쳐 저장(/api/startup-procedures — 버전마다 누가·언제·사유, 이전 버전·원본으로 되돌리기).
   서버 저장본(최신 버전)이 있으면 화면·찾기·출력 모두 그 내용, 없으면 원본 데이터 파일 그대로. 수정·이력 화면은 startup-procedure-edit.js(host로 연결).
   12-25 '비상 정지 계획' 탭(STOP_PLANS_V1): 정상 운전 중 세워야 하는 상황(튜브 누설 5종 · 회 누출 · BFP 전부 트립 · 소내 정전 · 터빈 트립)마다
   판단 → 조치 → 정지 순서 — startup-stop-plans-data.js. 표 위 단추로 상황을 고르고, 기준 시각은 상황마다 따로. 보기 전용.
   12-30 'TBN Rolling·Tie-in·Tie-out' 탭 기록 추가(TBN_RECORDS_V1): 원본 엑셀 줄은 그대로, 이 화면에서 추가한 기록(/api/startup-tbn-records)을
   표마다 맨 위에 더해 보인다(찾기·출력 포함). 추가 창·불러오기는 startup-tbn-records.js(host.setRecords로 연결). */
(function (root) {
  'use strict';
  const DATA = root.GSStartupProcedureData;
  const document = root.document;
  if (!DATA || !document) return;
  const VIEW = 'startup-procedure';
  const STORE = 'gsShiftLog.startupProcedure.v1';
  const UPSET = root.GSStartupUpsetData; // '비정상 운전' 탭 내용(없으면 탭도 없음)
  const REF = root.GSStartupReferenceData; // 참고 탭(REF_TABS_V1): 원본 엑셀 'BLR & TBN Condition'·'TBN Rolling, Tie-in, Tie-out 조건' 시트(없으면 탭도 없음)
  // '비상 정지 계획' 탭(STOP_PLANS_V1, 12-25): 정상 운전 중 세워야 하는 상황마다 판단 → 조치 → 정지 순서(startup-stop-plans-data.js, 없으면 탭도 없음)
  const STOP = root.GSStartupStopPlanData;
  const PROC_KEYS = ['cold', 'hot', 'shutdown'];
  const LINK_KEYS = ['cold', 'hot']; // CURVE 기동 계획 0시(보일러 점화)를 따라가는 탭(PROC_BASE_LINK_V1)
  const REF_KEYS = REF ? ['cond', 'records'] : [];
  const KEYS = [...PROC_KEYS, ...REF_KEYS, ...(UPSET ? ['upset'] : []), ...(STOP ? ['stop'] : [])];
  const isRef = key => REF_KEYS.includes(key);
  const UPSET_TAB = '비정상 운전';
  const STOP_TAB = '비상 정지 계획';
  const tabName = key => key === 'stop' ? STOP_TAB : key === 'upset' ? UPSET_TAB : isRef(key) ? REF.docs[key].tab : DATA.procedures[key].tab;
  /* 비상 정지 계획(STOP_PLANS_V1): 고른 상황(계획) — 화면(init)이 이 브라우저에 기억한 상황으로 바꾼다.
     계획 하나 = 절차 탭과 같은 단계 모양(시간 · 단계 · 확인 값 · 조치 사항)이라 표·기준 시각·지금 단계·출력을 같이 쓴다. 보기 전용(수정·이력 없음) */
  const STOP_PLANS = STOP ? STOP.plans : [];
  let stopId = STOP_PLANS[0]?.id || '';
  const stopPlan = (id = stopId) => STOP_PLANS.find(plan => plan.id === id) || STOP_PLANS[0] || null;
  const stopProc = plan => plan ? { tab: STOP_TAB, title: plan.title, baseLabel: plan.baseLabel, note: [], steps: plan.steps } : null;
  /* 내용(PROCEDURE_EDIT_V1): 서버 저장본(최신 버전)이 있으면 그것, 없으면 원본 데이터 파일. 저장본은 수정 모듈이 불러와 넣는다(host.setSaved). */
  const savedDocs = {}; // key → { revision, savedByName, savedAt, reason, content }
  const zeroName = steps => steps.find(step => step.min === 0 && !step.pre)?.name || '';
  function procOf(key) {
    if (key === 'stop') return stopProc(stopPlan());
    const proc = DATA.procedures[key];
    const content = savedDocs[key]?.content;
    return content ? { ...proc, note: content.note, steps: content.steps, baseLabel: zeroName(content.steps) || proc.baseLabel } : proc;
  }
  const upsetOf = () => savedDocs.upset?.content ? { ...UPSET, sections: savedDocs.upset.content.sections, notes: savedDocs.upset.content.notes } : UPSET;
  const savedOf = key => savedDocs[key] || null;
  /* 추가한 TBN 기록(TBN_RECORDS_V1): startup-tbn-records.js가 연결되면
     { count(index), total(), rowsHtml(index, hl, {report, query}), matches(index, query), text(index), slotHtml(), sourceNote(), onTab(key) } */
  let records = null;
  const recordsOn = key => key === 'records' && Boolean(records);
  /* 저장 시각(ISO) → 한국 시각 'YYYY-MM-DD HH:MM' */
  const kstText = iso => { const ms = Date.parse(iso || ''); return Number.isFinite(ms) ? new Date(ms + 9 * 3600000).toISOString().slice(0, 16).replace('T', ' ') : ''; };
  const savedLabel = info => `수정본 v${info.revision} · ${kstText(info.savedAt)} ${info.savedByName}`;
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
  /* 지금 단계(NOW_MARKER_V1, 12-18): 기준 시각이 있으면 예상 시점이 지금 이하인 마지막 단계(시작 전 단계는 시간이 없어 뺌).
     첫 단계 전이면 before(남은 분), 마지막 단계 뒤 2시간이 지나면 done. wall = 지금 한국 시각을 UTC처럼 읽은 ms(기준 시각과 같은 방식). */
  const nowWall = (now = Date.now()) => now + 9 * 3600000;
  function nowStep(steps, base, wall) {
    if (base === null || !Number.isFinite(wall)) return null;
    const minutes = (wall - base) / 60000;
    const timed = steps.map((step, index) => ({ step, index })).filter(item => !item.step.pre && typeof item.step.min === 'number');
    if (!timed.length) return null;
    let at = -1;
    timed.forEach((item, position) => { if (item.step.min <= minutes) at = position; });
    if (at < 0) return { state: 'before', minutes, next: timed[0], wait: timed[0].step.min - minutes };
    const current = timed[at], next = timed[at + 1] || null;
    if (!next && minutes - current.step.min > 120) return { state: 'done', minutes };
    return { state: 'now', minutes, index: current.index, step: current.step, next, wait: next ? next.step.min - minutes : null, past: timed.slice(0, at).map(item => item.index) };
  }
  /* 남은 시간 글: 25분 · 1시간 40분 · 2일 3시간(분은 올림) */
  function waitText(minutes) {
    const total = Math.max(0, Math.ceil(minutes - 1e-9));
    const days = Math.floor(total / 1440), hours = Math.floor((total % 1440) / 60), mins = total % 60;
    if (days) return `${days}일${hours ? ` ${hours}시간` : ''}`;
    if (hours) return `${hours}시간${mins ? ` ${mins}분` : ''}`;
    return `${mins}분`;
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
  function numbered(text, hl, cls, src = '') {
    const tail = src ? `<small class="spr-src">${hl(src)}</small>` : ''; // 비상 정지 계획: 줄 끝 작은 회색 글 = 근거(6장 · 정지 지침서 · 훈련 …)
    const m = /^(\d+\)|[⑴⑵⑶⑷⑸⑹⑺⑻⑼]|-|→|※)\s*([\s\S]*)$/.exec(text);
    if (!m) return `<div class="${cls}"><span class="spr-mark"></span><span>${hl(text)}${tail}</span></div>`;
    const mark = m[1] === '-' ? '·' : m[1];
    return `<div class="${cls}"><span class="spr-mark">${escape(mark)}</span><span>${hl(m[2])}${tail}</span></div>`;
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
      if (block.k === 'note') return `<div class="spr-note">${numbered(block.t, hl, 'spr-line', block.src)}${subs}</div>`;
      return `<div class="spr-item">${numbered(block.t, hl, 'spr-line', block.src)}${subs}</div>`;
    }).join('');
  }

  /* 운전 데이터(DATA_COMPACT_V1 → DATA_TABLE_V2): 두 칸 표 — 왼쪽 칸 이름 | 오른쪽 칸 수치(숫자 + 단위, 둘 다 왼쪽 정렬).
     - 이름 끝 괄호 '(L/R)'·'(Lead / Lag)'는 괄호를 떼고 작은 회색 글자로(빈칸만 줄임). 칸에 안 들어가면 글씨를 줄여 한 줄(fitDataRows).
     - 값은 숫자(굵게)와 바로 뒤 단위(작은 회색)로 나눈다. 숫자 사이 '/'는 옅게. 수치 칸도 왼쪽 정렬(12-18 사용자 요청).
     - 둘로 나눌 수 없는 값(12.5%, Flow : 28000Nm3/h · 67 bar / 416 ℃)은 글자 그대로. 단위만 적힌 칸(bar)도 그대로. */
  function splitLabel(text) {
    const source = String(text ?? '').trim();
    const m = /^(.*?\S)\s*\(([^()]*)\)$/.exec(source);
    return m ? { name: m[1], qual: m[2].trim().replace(/\s*\/\s*/g, '/') } : { name: source, qual: '' };
  }
  const NUMBER = '[-+]?\\d[\\d,]*(?:\\.\\d+)?';
  const VALUE_RE = new RegExp(`^(${NUMBER}(?:\\s*/\\s*${NUMBER})*)\\s*([^\\d\\s,:/][^\\s,:]{0,9})?$`);
  const UNIT_RE = /^[^\d\s,:/][^\s,:]{0,9}$/;
  function splitValue(text) {
    const source = String(text ?? '').trim();
    const m = VALUE_RE.exec(source);
    if (m) return { nums: m[1].split(/\s*\/\s*/), unit: m[2] || '' };
    if (UNIT_RE.test(source)) return { nums: [], unit: source };
    return { text: source };
  }
  function dataHtml(data, hl, empty = 'N/A') {
    if (!data?.length) return empty ? `<p class="spr-none">${escape(empty)}</p>` : ''; // 비상 정지 계획은 확인 값이 없으면 빈칸
    const rows = data.map(item => {
      if (item.length < 2) return `<div class="is-note"><dd>${hl(item[0])}</dd></div>`;
      const label = splitLabel(item[0]), value = splitValue(item[1]);
      const name = `<dt><span>${hl(label.name)}${label.qual ? `<small>${hl(label.qual)}</small>` : ''}</span></dt>`;
      if (value.text !== undefined) return `<div class="is-text">${name}<dd><b>${hl(value.text)}</b></dd></div>`;
      return `<div>${name}<dd><b>${value.nums.map(num => hl(num)).join('<i>/</i>')}</b>${value.unit ? `<span>${hl(value.unit)}</span>` : ''}</dd></div>`;
    }).join('');
    return `<dl class="spr-dt">${rows}</dl>`;
  }
  /* 운전 데이터 한 줄 맞춤(DATA_FIT_V1, 12-18 사용자 요청 "두 줄로 넘어가지 않게 글씨 조정"):
     칸마다 한 줄에 안 들어가면 그 칸 글씨만 줄인다 — 먼저 오른쪽 수치 칸, 다음 왼쪽 이름 칸(L/R 같은 구분도 같이).
     최소 크기(min)로도 안 되는 줄만 두 줄(글자를 자르지 않음).
     안 보이는 칸(접힌 휴대폰 칸 등)은 건너뛰고, 화면이 그려지거나 칸 폭이 바뀔 때·출력 문서를 만들 때 다시 잰다.
     스크립트가 돌지 않으면(.is-fit 없음) 예전처럼 줄을 바꿔 다 보인다. */
  function fitDataRows(scope, { min = 8 } = {}) {
    if (!scope) return;
    const doc = scope.ownerDocument, view = doc.defaultView;
    const range = doc.createRange();
    const textWidth = element => { range.selectNodeContents(element); return range.getBoundingClientRect().width; };
    const inner = element => { const cs = view.getComputedStyle(element); return element.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight); };
    const rows = [];
    scope.querySelectorAll('.spr-dt').forEach(list => {
      if (!list.getClientRects().length) return;
      list.classList.add('is-fit');
      list.querySelectorAll(':scope > div:not(.is-note)').forEach(row => {
        row.classList.remove('is-wrap');
        [...row.children].forEach(cell => cell.style.removeProperty('font-size'));
        rows.push(row);
      });
    });
    // 칸: 이름 = <dt>(글자는 안쪽 span), 수치 = <dd>(숫자 + 단위)
    const cell = (row, kind) => {
      const box = kind === 'name' ? row.firstElementChild : row.lastElementChild;
      const text = kind === 'name' ? box.firstElementChild : box;
      return { box, text, over: () => textWidth(text) - inner(box) };
    };
    const shrink = kind => {
      const left = [];
      let pending = rows;
      for (let round = 0; round < 8 && pending.length; round += 1) {
        // 모두 잰 다음 한꺼번에 바꾼다(줄마다 다시 그리지 않게)
        const plan = pending.map(row => {
          const { box, text, over } = cell(row, kind);
          const excess = over();
          if (excess <= 0.5) return null;
          const width = textWidth(text), size = parseFloat(view.getComputedStyle(box).fontSize);
          const next = Math.max(min, Math.floor(size * Math.min((width - excess) / width, round ? 0.97 : 1) * 4) / 4);
          return { row, box, next, stuck: next >= size };
        }).filter(Boolean);
        plan.forEach(({ box, next, stuck }) => { if (!stuck) box.style.fontSize = `${next}px`; });
        left.push(...plan.filter(item => item.stuck).map(item => item.row));
        pending = plan.filter(item => !item.stuck).map(item => item.row);
      }
      return left.concat(pending);
    };
    const stuckValues = shrink('value'); // 1) 오른쪽 수치 칸
    const stuckNames = shrink('name'); // 2) 왼쪽 이름 칸(수치 칸 폭이 정해진 다음)
    new Set([...stuckValues, ...stuckNames]).forEach(row => row.classList.add('is-wrap'));
  }
  /* 출력 문서(iframe)를 그리기 전에: 글꼴이 준비되면 운전 데이터를 한 줄로 맞춘다 */
  async function fitReport(doc) {
    try { if (doc.fonts?.ready) await doc.fonts.ready; } catch (_) { /* 글꼴을 못 기다려도 그대로 */ }
    fitDataRows(doc.querySelector('.spr-report'), { min: 7 });
  }

  /* 표 한 줄(화면·출력 같이 씀). 화면은 휴대폰에서 접는 운전 데이터 칸과 단계 목록 이동용 id를 더한다. */
  function stepRow(step, index, base, hl, { key = '', report = false, empty = 'N/A' } = {}) {
    const c = clockAt(base, step.min);
    const hr = hourText(step.min);
    // 비상 정지 계획(STOP_PLANS_V1): at = 분 대신 보이는 시점 글(판단 · 정지 직후 · 복전 뒤 …), est = 실적·훈련으로 잡은 예상 분('약')
    const time = step.at
      ? `<span class="spr-pre-tag spr-at-tag">${escape(step.at)}</span>`
      : step.pre
        ? '<span class="spr-pre-tag">시작 전</span>'
        : `<strong class="spr-min">${step.est ? '<small class="spr-est">약 </small>' : ''}${step.min}<small>분</small></strong>${hr ? `<span class="spr-hr">(${hr})</span>` : ''}${step.min === 0 ? '<span class="spr-zero-tag">기준</span>' : ''}`;
    const clock = c ? `<time class="spr-clock"><span>${c.date}(${c.day})</span><b>${step.est ? '약 ' : ''}${c.time}</b></time>` : '';
    const sub = (step.sub || []).map(line => `<li>${hl(line)}</li>`).join('');
    const data = step.data?.length && !report
      ? `<details class="spr-data-fold"><summary>${empty ? '운전 데이터' : '확인 값'} ${step.data.length}개</summary>${dataHtml(step.data, hl)}</details><div class="spr-data-full">${dataHtml(step.data, hl)}</div>`
      : dataHtml(step.data, hl, empty);
    return `<tr${report ? '' : ` id="spr-${key}-${index}"`} class="spr-step${step.min === 0 ? ' is-zero' : ''}${step.pre ? ' is-pre' : ''}${step.at && !step.pre ? ' is-at' : ''}">
          <td class="spr-time">${time}${clock}</td>
          <th scope="row" class="spr-name"><span class="spr-name-line">${step.no ? `<span class="spr-no">${escape(step.no)}</span>` : ''}<span>${hl(step.name)}</span></span>${sub ? `<ul class="spr-step-sub">${sub}</ul>` : ''}</th>
          <td class="spr-datacell">${data}</td>
          <td class="spr-items">${blocksHtml(step.blocks, hl)}</td>
        </tr>`;
  }

  /* ---------------- 비정상 운전(UPSETS_V1): 운전 매뉴얼 6장 운전 이상(Operation Upsets) 번역 ----------------
     표 = 구분 | 증상 | 조치 사항. 튜브 손상(6.2.1 ~ 6.2.5)은 증상·조치 두 칸,
     나머지(6.1 일반 사항, 6.2 머리말, 6.3 ~ 6.5)는 두 칸을 합쳐 번역본의 글·목록 그대로. */
  function upsetText(section) {
    const parts = [section.no, section.title, section.en];
    (section.body || []).forEach(block => {
      parts.push(block.t, block.en, ...(block.items || []));
      (block.lists || []).forEach(list => parts.push(list.head, ...list.items));
    });
    if (section.symptoms) parts.push(section.symptoms.head, ...section.symptoms.items);
    parts.push(...(section.actions || []));
    return parts.filter(Boolean).join('\n').toLowerCase();
  }
  const upsetList = (items, hl) => `<ul class="spr-up-list">${items.map(item => `<li>${hl(item)}</li>`).join('')}</ul>`;
  function upsetBody(body, hl) {
    return body.map(block => {
      if (block.k === 'p') return `<p class="spr-up-p">${hl(block.t)}</p>`;
      if (block.k === 'ul') return upsetList(block.items, hl);
      if (block.k === 'h') return `<h4 class="spr-up-h">${hl(block.t)}${block.en ? `<small>${hl(block.en)}</small>` : ''}</h4>`;
      if (block.k === 'lists') return `<div class="spr-up-lists">${block.lists.map(list => `<section><h5>${hl(list.head)}</h5>${upsetList(list.items, hl)}</section>`).join('')}</div>`;
      return '';
    }).join('');
  }
  function upsetRow(section, index, hl, { report = false } = {}) {
    const name = `<th scope="row" class="spr-up-name"><span class="spr-up-no">${escape(section.no)}</span><span class="spr-up-title">${hl(section.title)}${section.en ? `<small>${hl(section.en)}</small>` : ''}</span></th>`;
    const attrs = `${report ? '' : ` id="spr-upset-${index}"`} class="spr-step spr-up-row${section.group ? ' is-group' : ''}"`;
    if (!section.symptoms) return `<tr${attrs}>${name}<td class="spr-up-body" colspan="2">${upsetBody(section.body || [], hl)}</td></tr>`;
    return `<tr${attrs}>${name}
          <td class="spr-up-sym" data-label="증상">${section.symptoms.head ? `<p class="spr-up-lead">${hl(section.symptoms.head)}</p>` : ''}${upsetList(section.symptoms.items, hl)}</td>
          <td class="spr-up-act" data-label="조치 사항">${upsetList(section.actions, hl)}</td>
        </tr>`;
  }
  /* 표 머리(화면·출력 같이 씀) */
  const UPSET_HEAD = `<colgroup><col class="spr-up-col-name"><col class="spr-up-col-sym"><col class="spr-up-col-act"></colgroup>
          <thead><tr><th scope="col">구분</th><th scope="col">증상</th><th scope="col">조치 사항</th></tr></thead>`;
  const procHead = base => `<colgroup><col class="spr-col-time"><col class="spr-col-step"><col class="spr-col-data"><col class="spr-col-items"></colgroup>
          <thead><tr><th scope="col">시간(분)${base === null ? '' : '<small> · 예상 시점</small>'}</th><th scope="col">주요 운전 절차</th><th scope="col">운전 데이터 <small>(참고)</small></th><th scope="col">점검 및 조작 사항</th></tr></thead>`;
  const upsetSourceText = () => `${UPSET.source.scope} · 번역 ${UPSET.source.translated} · ${UPSET.source.note}`;
  /* 비상 정지 계획 표 머리·아래 글(화면·출력 같이 씀): 칸은 절차 탭과 같고 이름만 계획에 맞게 */
  const stopHead = base => `<colgroup><col class="spr-col-time"><col class="spr-col-step"><col class="spr-col-data"><col class="spr-col-items"></colgroup>
          <thead><tr><th scope="col">시점${base === null ? '' : '<small> · 예상 시점</small>'}</th><th scope="col">단계</th><th scope="col">판단 · 확인 값</th><th scope="col">조치 사항 <small>(작은 글 = 근거)</small></th></tr></thead>`;
  function stopFootHtml(plan) {
    if (!STOP || !plan) return '';
    const docs = STOP.source.docs.map(([short, name]) => `<b>${escape(short)}</b> ${escape(name)}`).join(' · ');
    return `<p>※ ${escape(plan.timeNote)}</p>
        <p>근거: ${docs}</p>
        <p>${escape(STOP.source.roles)}</p>
        <p>고른 기준: ${escape(STOP.source.scope)} — 이 탭에서 뺀 훈련: ${STOP.source.left.map(line => escape(line)).join(' / ')}</p>
        <p>${escape(STOP.source.status)} ${escape(STOP.source.made)} — 현장 적용 전 설비운영팀 검토가 필요합니다.</p>`;
  }

  /* ---------------- 출력(PROC_PRINT_V1): A4 가로 여러 장 — 인쇄, 미리보기, PDF 저장 ----------------
     원본 엑셀 절차 시트도 A4 가로로 인쇄한다. 표 머리글은 장마다 다시(인쇄는 브라우저가, PDF는 직접),
     단계(표 한 줄)는 될 수 있으면 장 사이에서 끊지 않는다. 기동/정지 CURVE의 출력과 같은 그림·PDF 도구(같은 사이트 vendor)를 쓴다. */
  /* 참고 탭 표(REF_TABS_V1): 엑셀 병합 칸 그대로 rowspan·colspan, 칸 안 줄바꿈은 <br>. 보기 전용(수정·이력 없음) */
  const refText = cell => typeof cell === 'string' ? cell : cell.t;
  const refRowText = row => row.map(refText).join(' ').toLowerCase();
  const refMerged = table => table.rows.some(row => row.some(cell => typeof cell === 'object' && cell.r > 1));
  const refCell = (cell, tag, hl) => {
    const cs = typeof cell === 'object' && cell.c > 1 ? cell.c : 1, rs = typeof cell === 'object' && cell.r > 1 ? cell.r : 1;
    return `<${tag}${cs > 1 ? ` colspan="${cs}"` : ''}${rs > 1 ? ` rowspan="${rs}"` : ''}>${String(refText(cell)).split('\n').map(line => hl(line)).join('<br>')}</${tag}>`;
  };
  function refTableHtml(key, table, index, { hl = escape, rows = table.rows, report = false, query = '' } = {}) {
    const added = recordsOn(key) ? records.count(index) : 0; // TBN_RECORDS_V1: 추가한 기록은 표 맨 위(새 시점부터)
    const addedRows = added ? records.rowsHtml(index, hl, { report, query }) : '';
    return `<section class="spr-ref-section" id="spr-${key}-${index}">
      <h4 class="spr-ref-title">${escape(table.title)}${report ? '' : ` <small>${table.rows.length}줄${added ? ` · <b class="spr-ref-addn">추가 ${added}줄</b>` : ''}</small>`}</h4>
      <div class="spr-ref-scroll"><table class="spr-ref-table">
        <thead>${table.head.map(row => `<tr>${row.map(cell => refCell(cell, 'th', escape)).join('')}</tr>`).join('')}</thead>
        <tbody>${addedRows}${rows.map(row => `<tr>${row.map(cell => refCell(cell, 'td', hl)).join('')}</tr>`).join('')}</tbody>
      </table></div></section>`;
  }
  const refSub = key => key === 'records' ? '지난 기동 때 실제 운전 값(참고용)' : '보일러 기동 조건 · 승온율 · 터빈 Rolling 조건';
  const PAGE = { w: 297, h: 210, margin: 8 }; // mm, 인쇄(@page)와 PDF가 같은 여백
  const PX_MM = 25.4 / 96;
  const BOX_W = (PAGE.w - PAGE.margin * 2) / PX_MM, BOX_H = (PAGE.h - PAGE.margin * 2) / PX_MM; // 내용 칸(px): 약 1062 × 733
  const PDF_SCALE = 2.5, PDF_QUALITY = 0.9; // 한 장씩 2.5배(약 240dpi)로 그린다 — 작은 글씨도 선명하고, 9장짜리 Cold Start도 파일이 너무 커지지 않게
  const PDF_TOOLS = { canvas: '/efficiency/vendor/html2canvas.min.js', pdf: '/efficiency/vendor/jspdf.umd.min.js' };
  const kstNow = () => new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 16).replace('T', ' ');
  function baseLongText(text) {
    const base = parseBase(text);
    if (base === null) return '';
    const c = clockAt(base, 0);
    return `${text.slice(0, 10)} (${c.day}) ${c.time}`;
  }
  function reportShell(key, { title, kicker, h1, sub, source, head, rows, foot }) {
    const css = document.querySelector('link[href*="/efficiency/startup-procedure.css"]')?.href || '/efficiency/startup-procedure.css';
    return `<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><title>${escape(title)}</title>
      <link rel="stylesheet" href="${escape(css)}">
      <style>@page { size: A4 landscape; margin: ${PAGE.margin}mm; } html, body { margin: 0; background: #fff; }
        * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }</style></head>
      <body><div class="spr spr-report" data-spr-kind="${escape(key)}">
        <header class="spr-report-head">
          <div><p class="spr-report-kicker">${kicker}</p><h1>${h1}</h1>
            <p>${sub}</p></div>
          <p class="spr-report-source">${source}</p>
        </header>
        <table class="spr-table"${key === 'upset' ? ' data-kind="upset"' : ''}>
          ${head}
          <tbody>${rows}</tbody>
        </table>
        <footer class="spr-report-foot">${foot}</footer>
      </div></body></html>`;
  }
  function refReportHtml(key) {
    const doc = REF.docs[key];
    const css = document.querySelector('link[href*="/efficiency/startup-procedure.css"]')?.href || '/efficiency/startup-procedure.css';
    return `<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><title>${escape(`기동/정지 절차서 - ${doc.sheet}`)}</title>
      <link rel="stylesheet" href="${escape(css)}">
      <style>@page { size: A4 landscape; margin: ${PAGE.margin}mm; } html, body { margin: 0; background: #fff; }
        * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }</style></head>
      <body><div class="spr spr-report" data-spr-kind="${escape(key)}">
        <header class="spr-report-head">
          <div><p class="spr-report-kicker">기동/정지 절차서 · ${escape(doc.tab)}</p><h1>${escape(doc.sheet)}</h1>
            <p>${escape(refSub(key))}</p></div>
          <p class="spr-report-source">원본 ${escape(REF.source.file)}<br>${escape(REF.source.date)} · ${escape(REF.source.version)} · '${escape(doc.sheet)}' 시트</p>
        </header>
        ${doc.tables.map((table, index) => refTableHtml(key, table, index, { report: true })).join('')}
        <footer class="spr-report-foot"><p class="spr-report-meta"><span>${recordsOn(key) && records.total() ? `원본 엑셀 시트(참고용) + GS Shift Log에서 추가한 기록 ${records.total()}건(표마다 맨 위)` : '원본 엑셀 시트 그대로(참고용)'}</span><span>GS Shift Log · 출력 ${escape(kstNow())}</span></p></footer>
      </div></body></html>`;
  }
  function reportHtml(key, baseValue) {
    if (isRef(key)) return refReportHtml(key);
    const hl = marker('');
    const meta = note => `<p class="spr-report-meta"><span>${escape(note)}</span><span>GS Shift Log · 출력 ${escape(kstNow())}</span></p>`;
    const info = savedOf(key);
    const edited = info ? `<br>${escape(savedLabel(info))}` : ''; // 고친 내용을 원본처럼 보이지 않게
    if (key === 'upset') {
      const upset = upsetOf();
      return reportShell(key, {
        title: `기동/정지 절차서 - ${UPSET_TAB}`,
        kicker: `기동/정지 절차서 · ${UPSET_TAB}`,
        h1: `${escape(UPSET.source.title)} <small>${escape(UPSET.source.en)}</small>`,
        sub: escape(upsetSourceText()),
        source: `원본 ${escape(UPSET.source.file)}${edited}`,
        head: UPSET_HEAD,
        rows: upset.sections.map((section, index) => upsetRow(section, index, hl, { report: true })).join(''),
        foot: `${upset.notes.length ? `<p class="spr-report-notes-title">번역 메모</p>${upset.notes.map(line => `<p>· ${escape(line)}</p>`).join('')}` : ''}${meta('운전 매뉴얼 6장 운전 이상(Operation Upsets) 한국어 번역 — 참고용')}`
      });
    }
    if (key === 'stop') {
      const plan = stopPlan();
      const base = parseBase(baseValue);
      return reportShell(key, {
        title: `기동/정지 절차서 - ${STOP_TAB} - ${plan.name}`,
        kicker: `기동/정지 절차서 · ${STOP_TAB}`,
        h1: `${escape(plan.title)} <span class="spr-stop-mode is-${escape(plan.tone)}">${escape(plan.mode)}</span>`,
        sub: `이럴 때: ${escape(plan.when)}<br>0분 = ${escape(plan.baseLabel)}${base === null ? '' : ` · 기준 시각 <b>${escape(baseLongText(baseValue))}</b> · 시간 아래 날짜·시각은 예상 시점`}`,
        source: `근거 ${escape(plan.ref)}<br>${escape(STOP.source.status)} · ${escape(STOP.source.made)}`,
        head: stopHead(base),
        rows: plan.steps.map((step, index) => stepRow(step, index, base, hl, { report: true, empty: '' })).join(''),
        foot: `${stopFootHtml(plan)}${meta('비상 정지 계획 — 비정상 운전 절차서·정지 지침서·비상모의훈련을 모은 초안')}`
      });
    }
    const proc = procOf(key);
    const base = parseBase(baseValue);
    return reportShell(key, {
      title: `기동/정지 절차서 - ${proc.tab}`,
      kicker: `기동/정지 절차서 · ${escape(proc.tab)}`,
      h1: escape(proc.title),
      sub: `0분 = ${escape(proc.baseLabel)}${base === null ? '' : ` · 기준 시각 <b>${escape(baseLongText(baseValue))}</b> · 시간 아래 날짜·시각은 예상 시점`}`,
      source: `원본 ${escape(DATA.source.file)}<br>${escape(DATA.source.date)} · ${escape(DATA.source.version)}${edited}`,
      head: procHead(base),
      rows: proc.steps.map((step, index) => stepRow(step, index, base, hl, { report: true })).join(''),
      foot: `${proc.note.map(line => `<p>※ Note · ${escape(line)}</p>`).join('')}${meta('운전 데이터는 원본 작성 당시 실제 운전 값(참고용)입니다.')}`
    });
  }
  /* 파일 이름: '기동정지 절차서 - Cold Start'(+ 기준 날짜). Windows에서 못 쓰는 '/'는 뺀다. */
  function pdfName(key, baseValue) {
    if (key === 'upset') return `기동정지 절차서 - ${UPSET_TAB}.pdf`;
    if (key === 'stop') {
      const day = parseBase(baseValue) === null ? '' : ` ${baseValue.slice(0, 10)}`;
      return `기동정지 절차서 - ${STOP_TAB} - ${stopPlan().name.replace(/[\\/:*?"<>|]/g, '')}${day}.pdf`;
    }
    if (isRef(key)) return `기동정지 절차서 - ${REF.docs[key].sheet.replace(/[\\/:*?"<>|]/g, '')}.pdf`;
    const date = parseBase(baseValue) === null ? '' : ` ${baseValue.slice(0, 10)}`;
    return `기동정지 절차서 - ${DATA.procedures[key].tab}${date}.pdf`;
  }
  /* 쪽 나누기: 표 줄(단계)·머리·꼬리가 끝나는 곳에서만 끊는다. 한 단계가 한 장보다 길면 그 자리에서 자른다.
     표 중간에서 넘어가면 다음 장 맨 위에 표 머리글을 다시 놓는다(head). 결과는 출력 내용 맨 위에서 잰 px. */
  function pageBreaks(report, pageH) {
    const top0 = report.getBoundingClientRect().top, total = report.getBoundingClientRect().height;
    const bottom = element => element.getBoundingClientRect().bottom - top0;
    const points = new Set([total]);
    report.querySelectorAll('.spr-table > tbody > tr, .spr-ref-table > tbody > tr, .spr-report-foot > *').forEach(element => points.add(bottom(element)));
    [...report.children].forEach(element => { if (!element.matches('.spr-report-head')) points.add(bottom(element)); });
    const sorted = [...points].filter(value => value > 0).sort((a, b) => a - b);
    // 표마다 머리글 범위와 끝(참고 탭은 표가 여럿): 장이 표 중간에서 끝나면 그 표 머리글을 다음 장 맨 위에
    const tables = [...report.querySelectorAll('.spr-table, .spr-ref-table')].map(table => {
      const box = table.tHead?.getBoundingClientRect();
      return box ? { head: [box.top - top0, box.bottom - top0], bottom: bottom(table) } : null;
    }).filter(Boolean);
    const pages = [];
    let top = 0, repeat = null;
    while (top < total - 0.5 && pages.length < 100) {
      const room = pageH - (repeat ? repeat[1] - repeat[0] : 0);
      if (top + room >= total - 0.5) { pages.push({ top, bottom: total, head: repeat }); break; }
      const fits = sorted.filter(value => value > top + 8 && value <= top + room);
      const end = fits.length ? fits[fits.length - 1] : top + room;
      pages.push({ top, bottom: end, head: repeat });
      repeat = tables.find(table => end > table.head[1] + 0.5 && end < table.bottom - 0.5)?.head || null;
      top = end;
    }
    return pages;
  }
  function printDoc(html) {
    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
    frame.onload = () => {
      const win = frame.contentWindow;
      win.addEventListener('afterprint', () => root.setTimeout(() => frame.remove(), 1000), { once: true });
      fitReport(frame.contentDocument).catch(() => null).then(() => root.setTimeout(() => { win.focus(); win.print(); }, 300)); // 스타일·글꼴이 적용될 시간
    };
    frame.srcdoc = html;
    document.body.appendChild(frame);
  }
  const toolLoads = new Map();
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
  let pdfBusy = false;
  async function savePdf(html, { filename, button = null } = {}) {
    if (pdfBusy) return;
    pdfBusy = true;
    const label = button ? button.textContent : '';
    if (button) { button.disabled = true; button.textContent = 'PDF 만드는 중…'; }
    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true'); frame.tabIndex = -1;
    frame.style.cssText = `position:fixed;left:-${Math.ceil(BOX_W) + 400}px;top:0;width:${Math.ceil(BOX_W) + 40}px;height:${Math.ceil(BOX_H)}px;border:0;opacity:0;pointer-events:none;`;
    try {
      if (!root.jspdf?.jsPDF) await loadTool(PDF_TOOLS.pdf);
      const loaded = new Promise(resolve => frame.addEventListener('load', resolve, { once: true }));
      frame.srcdoc = html;
      document.body.appendChild(frame);
      await loaded;
      const doc = frame.contentDocument, win = frame.contentWindow;
      await fitReport(doc);
      const report = doc.querySelector('.spr-report');
      if (!report) throw new Error('출력할 내용이 없습니다.');
      frame.style.height = `${Math.ceil(doc.documentElement.scrollHeight) + 20}px`; // 전체가 펼쳐진 채로 그리게
      await loadTool(PDF_TOOLS.canvas, doc);
      const rect = report.getBoundingClientRect();
      const pages = pageBreaks(report, BOX_H);
      // 한 장씩 그린다(내용 맨 위에서 y px, 높이 h px). 출력 내용은 문서 왼쪽 위(0, 0)에 있다.
      const shot = (y, h) => win.html2canvas(report, { scale: PDF_SCALE, backgroundColor: '#ffffff', logging: false, useCORS: true,
        x: 0, y: Math.round(y), width: Math.ceil(rect.width), height: Math.max(1, Math.round(h)),
        windowWidth: doc.documentElement.scrollWidth, windowHeight: doc.documentElement.scrollHeight });
      const pdf = new root.jspdf.jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4', compress: true });
      pdf.setProperties({ title: doc.title, creator: 'GS Shift Log' });
      let headShot = null;
      for (const [index, part] of pages.entries()) {
        if (part.head && !headShot) headShot = await shot(part.head[0], part.head[1] - part.head[0]);
        const body = await shot(part.top, part.bottom - part.top);
        const top = part.head ? headShot : null;
        const sheet = document.createElement('canvas');
        sheet.width = body.width; sheet.height = body.height + (top ? top.height : 0);
        const ctx = sheet.getContext('2d');
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, sheet.width, sheet.height);
        if (top) ctx.drawImage(top, 0, 0);
        ctx.drawImage(body, 0, top ? top.height : 0);
        if (index) pdf.addPage('a4', 'landscape');
        const wMm = sheet.width / PDF_SCALE * PX_MM, hMm = sheet.height / PDF_SCALE * PX_MM;
        pdf.addImage(sheet.toDataURL('image/jpeg', PDF_QUALITY), 'JPEG', (PAGE.w - wMm) / 2, PAGE.margin, wMm, hMm);
        if (pages.length > 1) {
          pdf.setFontSize(8); pdf.setTextColor(123, 135, 153);
          pdf.text(`${index + 1} / ${pages.length}`, PAGE.w - PAGE.margin, PAGE.h - 3.5, { align: 'right' });
        }
      }
      pdf.save(filename);
    } catch (error) {
      root.alert(error?.message || 'PDF를 만들지 못했습니다.');
    } finally {
      frame.remove();
      if (button) { button.disabled = false; button.textContent = label; }
      pdfBusy = false;
    }
  }
  /* 출력 미리보기: A4 가로 종이를 화면에 띄운다(긴 절차는 아래로 이어지고, 장이 나뉘는 곳에 점선과 쪽 번호). [인쇄] [PDF 저장] [닫기] */
  function previewDoc(html, { filename, returnFocus = null } = {}) {
    document.getElementById('sprPreview')?.remove();
    const PAGE_W = Math.round(PAGE.w / PX_MM), PAD = Math.round(PAGE.margin / PX_MM); // 1123px, 30px
    const layer = document.createElement('div');
    layer.id = 'sprPreview'; layer.className = 'spr-preview';
    layer.setAttribute('role', 'dialog'); layer.setAttribute('aria-modal', 'true'); layer.setAttribute('aria-label', '출력 미리보기');
    layer.innerHTML = `<div class="spr-preview-bar"><strong>출력 미리보기</strong><span data-preview-info>A4 가로 · 인쇄·PDF와 같은 모양</span>
        <button type="button" class="spr-primary" data-preview-print>인쇄</button><button type="button" data-preview-pdf>PDF 저장</button><button type="button" data-preview-close>닫기</button></div>
      <div class="spr-preview-stage"><div class="spr-preview-paper"><iframe title="출력 미리보기" tabindex="-1"></iframe></div></div>`;
    const frame = layer.querySelector('iframe'), paper = layer.querySelector('.spr-preview-paper'), stage = layer.querySelector('.spr-preview-stage');
    let contentH = Math.round(PAGE.h / PX_MM);
    frame.style.width = `${PAGE_W}px`; frame.style.height = `${contentH}px`;
    frame.srcdoc = html.replace('</style>', ` body { padding: ${PAD}px; box-sizing: border-box; }</style>`); // 용지 여백도 그린다
    const fit = () => {
      const scale = Math.min(1, (stage.clientWidth - 32) / PAGE_W);
      frame.style.transform = `scale(${scale})`;
      paper.style.width = `${Math.round(PAGE_W * scale)}px`; paper.style.height = `${Math.round(contentH * scale)}px`;
    };
    frame.addEventListener('load', async () => {
      try {
        const doc = frame.contentDocument, report = doc.querySelector('.spr-report');
        await fitReport(doc);
        const pages = pageBreaks(report, BOX_H);
        pages.slice(0, -1).forEach((part, index) => {
          const cut = doc.createElement('div');
          cut.className = 'spr-page-cut'; cut.style.top = `${part.bottom}px`;
          cut.innerHTML = `<span>${index + 1}쪽 끝 · ${index + 2}쪽은 표 머리글부터</span>`;
          report.appendChild(cut);
        });
        layer.querySelector('[data-preview-info]').textContent = `A4 가로 ${pages.length}장 · 점선 = 장 나뉨(PDF 그대로, 인쇄는 브라우저에 따라 조금 다를 수 있음)`;
        contentH = Math.max(contentH, doc.documentElement.scrollHeight); frame.style.height = `${contentH}px`;
      } catch (_) { /* 못 재면 한 장 크기 */ }
      fit();
    });
    const close = () => { root.removeEventListener('resize', fit); document.removeEventListener('keydown', onKey, true); layer.remove(); returnFocus?.focus(); };
    const onKey = event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); } };
    layer.addEventListener('click', event => {
      if (event.target === layer || event.target.closest('[data-preview-close]')) close();
      else if (event.target.closest('[data-preview-print]')) printDoc(html);
      else if (event.target.closest('[data-preview-pdf]')) void savePdf(html, { filename, button: event.target.closest('[data-preview-pdf]') });
    });
    root.addEventListener('resize', fit); document.addEventListener('keydown', onKey, true);
    document.body.appendChild(layer); fit();
    layer.querySelector('[data-preview-close]').focus();
  }

  let controller = null;
  root.GSStartupProcedure = {
    selectView: view => controller?.selectView(view),
    host: null, // 화면이 준비되면 수정 모듈이 쓰는 연결(PROCEDURE_EDIT_V1)
    calc: Object.freeze({ parseBase, clockAt, hourText, stepText, marker, splitLabel, splitValue, dataHtml, fitDataRows, reportHtml, pdfName, nowStep, waitText, refTableHtml, KEYS }) // 계산 확인용(테스트)
  };

  function init() {
    const panel = document.getElementById('efficiencyStartupProcedureView');
    const modal = document.getElementById('efficiencyTeamModal');
    if (!panel || !modal || panel.dataset.sprBound === 'true') return;
    panel.dataset.sprBound = 'true';
    const saved = readStore();
    // 비상 정지 계획(STOP_PLANS_V1): 고른 상황과 상황마다의 기준 시각(= 그 상황이 생긴 시각)도 이 브라우저에 기억 — 기준 시각 칸 이름은 'stop:<상황>'
    if (STOP_PLANS.some(plan => plan.id === saved.stop)) stopId = saved.stop;
    const baseKey = key => key === 'stop' ? `stop:${stopId}` : key;
    const BASE_KEYS = [...KEYS.filter(key => key !== 'stop'), ...STOP_PLANS.map(plan => `stop:${plan.id}`)];
    const state = {
      key: KEYS.includes(saved.tab) ? saved.tab : 'cold',
      base: Object.fromEntries(BASE_KEYS.map(key => [key, typeof saved.base?.[key] === 'string' && parseBase(saved.base[key]) !== null ? saved.base[key] : ''])),
      // 단계 목록: 처음엔 숨김(TOC_DEFAULT_HIDDEN_V1, 12-18 사용자 요청). 사용자가 펼치면 이 브라우저에 기억(tocOpen).
      // 예전 'toc' 값은 보지 않는다 — 그때는 기본이 '보임'이라 대부분 true로 저장돼 있다.
      toc: saved.tocOpen === true,
      follow: saved.follow !== false, // 지금 단계 자동 따라가기(NOW_MARKER_V1): 기본 켬, 끄면 이 브라우저에 기억
      // CURVE 0시 연동(PROC_BASE_LINK_V1): Cold·Hot Start 기준 시각 = CURVE 기동 계획의 보일러 점화 시각. 기본 켬, 직접 고치면 그 탭만 꺼짐
      link: Object.fromEntries(LINK_KEYS.map(key => [key, saved.link?.[key] !== false])),
      query: ''
    };
    const remember = () => writeStore({ tab: state.key, base: state.base, tocOpen: state.toc, follow: state.follow, link: state.link, ...(STOP ? { stop: stopId } : {}) });
    /* CURVE 0시 → 기준 시각: 지금 열린 기동 계획(startup-shutdown.js)의 0시 + 보일러 점화 hr(없으면 0hr) */
    function curveZero() {
      const live = root.GSStartupShutdown?.startupBase?.();
      const zero = live ? parseBase(live.baseTime) : null;
      if (zero === null) return null;
      const hours = typeof live.ignitionHour === 'number' && Number.isFinite(live.ignitionHour) ? live.ignitionHour : 0;
      return { value: new Date(zero + hours * 3600000).toISOString().slice(0, 16), zero: live.baseTime, hours, title: live.title };
    }
    const linked = key => LINK_KEYS.includes(key) && state.link[key] ? curveZero() : null;
    /* 탭의 기준 시각: 연동이면 CURVE 0시, 아니면 이 화면에서 적은 값 */
    const baseOf = key => linked(key)?.value ?? state.base[baseKey(key)] ?? '';
    // 찾기용 글자(소문자): 내용이 바뀌면(저장본을 불러오거나 저장하면) 다시 만든다
    const textCache = new Map();
    function textsOf(key) {
      const list = key === 'upset' ? upsetOf().sections : procOf(key).steps;
      const hit = textCache.get(key);
      if (hit?.list === list) return hit.texts;
      const texts = list.map(key === 'upset' ? upsetText : stepText);
      textCache.set(key, { list, texts });
      return texts;
    }
    let editor = null; // 수정 모듈(startup-procedure-edit.js)이 연결되면 채워진다
    const chevron = dir => `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="${dir === 'left' ? 'M10 3.5 5.5 8l4.5 4.5' : 'M6 3.5 10.5 8 6 12.5'}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

    panel.innerHTML = `<div class="spr">
      <header class="spr-heading"><h3>기동/정지 절차서</h3>
        <div class="spr-tabs" role="tablist" aria-label="절차 구분">
          ${KEYS.map(key => `<button type="button" role="tab" data-spr-tab="${key}" aria-selected="false">${tabName(key).split('·').map((part, index, all) => `<span>${escape(part)}${index < all.length - 1 ? '·' : ''}</span>`).join('')}</button>`).join('')}
        </div>
        <div class="spr-actions">
          <div class="spr-rec-slot" data-spr-rec-slot></div>
          <div class="spr-edit-slot" data-spr-edit-slot></div>
          <div class="spr-print" role="group" aria-label="출력">
          <button type="button" data-spr-preview>출력 미리보기</button>
          <button type="button" class="spr-primary" data-spr-print>인쇄</button>
          <button type="button" data-spr-pdf>PDF 저장</button>
          </div>
        </div>
      </header>
      <div class="spr-toolbar" data-spr-toolbar>
        <div class="spr-base">
          <label class="spr-base-field"><span data-spr-base-label></span>
            <span class="spr-base-box"><span class="spr-base-text" data-spr-base-text aria-hidden="true"></span><input type="datetime-local" step="60" data-spr-base aria-describedby="sprBaseHint"></span></label>
          <button type="button" data-spr-now title="지금 시각을 기준 시각으로">지금</button>
          <button type="button" data-spr-clear title="기준 시각 지우기">지우기</button>
          <label class="spr-link" data-spr-link-box hidden><input type="checkbox" data-spr-link> CURVE 0시 연동</label>
        </div>
        <div class="spr-status">
          <span class="spr-now" data-spr-now-box hidden>
            <span class="spr-now-text" data-spr-now-text role="status" aria-live="polite"></span>
            <button type="button" data-spr-goto-now title="지금 진행 중인 단계로 이동">지금 단계로</button>
            <label class="spr-follow" title="예상 시점이 되어 단계가 바뀌면 그 단계로 화면을 옮깁니다"><input type="checkbox" data-spr-follow> 자동 따라가기</label>
          </span>
          <span class="spr-hint" id="sprBaseHint">기준 시각을 넣으면 단계마다 예상 시점이 나옵니다(엑셀 '예상시점'과 같은 계산). 이 브라우저에만 기억합니다.</span>
        </div>
        <div class="spr-find-box">
          <span class="spr-find-count" data-spr-find-count role="status" aria-live="polite"></span>
          <label class="spr-find"><span class="spr-sr-only">절차에서 찾기</span><input type="search" data-spr-find placeholder="찾기 (예: Spiess)" autocomplete="off"></label>
        </div>
        <span class="spr-source" data-spr-source></span>
      </div>
      <div class="spr-body" data-spr-body>
        <button type="button" class="spr-toc-rail" data-spr-toc-toggle aria-controls="sprToc" aria-expanded="true" title="단계 목록 보이기">${chevron('right')}<span data-spr-toc-label>단계 목록</span></button>
        <nav class="spr-toc" id="sprToc" aria-label="단계 목록">
          <div class="spr-toc-head"><span data-spr-toc-label>단계 목록</span><button type="button" data-spr-toc-toggle aria-controls="sprToc" aria-expanded="true" title="단계 목록 숨기기 — 표를 넓게">${chevron('left')}숨기기</button></div>
          <div data-spr-toc></div>
        </nav>
        <div class="spr-main">
          <section class="spr-stop" data-spr-stop hidden aria-label="${STOP_TAB} — 상황 고르기">
            <div class="spr-stop-pick" data-spr-stop-pick></div>
            <div class="spr-stop-head" data-spr-stop-head></div>
          </section>
          <table class="spr-table" data-spr-table></table>
          <div class="spr-ref" data-spr-ref hidden></div>
          <p class="spr-empty" data-spr-empty hidden></p>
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
      const upset = state.key === 'upset', ref = isRef(state.key), stop = state.key === 'stop';
      const source = $('[data-spr-source]');
      const info = savedOf(state.key);
      const file = upset ? UPSET.source.file : DATA.source.file;
      if (stop) { // 비상 정지 계획(STOP_PLANS_V1): 근거 문서를 모은 초안 · 보기 전용
        source.textContent = `${STOP.source.status} · ${STOP.source.made}`;
        source.title = `근거\n${STOP.source.docs.map(([short, name]) => `${short} = ${name}`).join('\n')}`;
      } else {
        source.textContent = info ? savedLabel(info) : upset ? `매뉴얼 6장 번역 ${UPSET.source.translated}` : `원본 엑셀 ${DATA.source.date} · ${DATA.source.version}${recordsOn(state.key) ? records.sourceNote() : ref ? ' · 보기 전용' : ''}`;
        source.title = info ? `수정 사유: ${info.reason}\n원본 파일: ${file}` : `원본 파일: ${file}${ref ? `\n시트: ${REF.docs[state.key].sheet}` : ''}`;
      }
      source.classList.toggle('is-edited', Boolean(info) && !stop);
      $('[data-spr-rec-slot]').innerHTML = recordsOn(state.key) ? records.slotHtml() : ''; // TBN_RECORDS_V1: [+ 기록 추가]
      records?.onTab(state.key);
      // 목록 이름: 절차 탭은 '단계 목록', 비정상 운전은 '항목 목록'(펼친 목록 머리·접힌 세로 막대·버튼 설명 모두)
      const listName = upset ? '항목 목록' : ref ? '표 목록' : '단계 목록';
      panel.querySelectorAll('[data-spr-toc-label]').forEach(label => { label.textContent = listName; });
      $('#sprToc').setAttribute('aria-label', listName);
      $('.spr-toc-rail').title = `${listName} 보이기`;
      $('.spr-toc-head [data-spr-toc-toggle]').title = `${listName} 숨기기 — 표를 넓게`;
      findInput.placeholder = upset ? '찾기 (예: Drum 수위)' : ref ? (state.key === 'records' ? '찾기 (예: Salek, N2)' : '찾기 (예: N6)') : stop ? '찾기 (예: Spiess, BFP)' : '찾기 (예: Spiess)';
    }
    function renderToc() {
      $('[data-spr-body]').classList.toggle('is-toc-hidden', !state.toc);
      panel.querySelectorAll('[data-spr-toc-toggle]').forEach(button => button.setAttribute('aria-expanded', String(state.toc)));
    }
    function renderBase() {
      // 비정상 운전은 시간 순서가 없는 내용이라 기준 시각 칸을 숨긴다
      $('.spr-base').hidden = state.key === 'upset' || isRef(state.key); // 참고 탭(REF_TABS_V1)도 시간 순서가 없어 숨김
      // 도구줄 두 줄(TOOLBAR_TIDY_V1): 기준 시각이 없는 탭은 한 줄 [찾기] … [원본/수정본]
      $('[data-spr-toolbar]').classList.toggle('is-plain', state.key === 'upset' || isRef(state.key));
      if (state.key === 'upset' || isRef(state.key)) return;
      const proc = procOf(state.key);
      $('[data-spr-base-label]').innerHTML = `기준 시각 <small>(0분 = ${escape(proc.baseLabel)})</small>`;
      $('#sprBaseHint').textContent = state.key === 'stop'
        ? '상황이 생긴 시각(0분)을 넣으면 단계마다 예상 시점이 나옵니다. 상황마다 이 브라우저에만 기억합니다.'
        : "기준 시각을 넣으면 단계마다 예상 시점이 나옵니다(엑셀 '예상시점'과 같은 계산). 이 브라우저에만 기억합니다.";
      if (document.activeElement !== baseInput) baseInput.value = baseOf(state.key);
      const base = parseBase(baseOf(state.key));
      // CURVE 0시 연동 체크: Cold·Hot에서 CURVE에 0시가 있는 기동 계획이 열려 있을 때
      const zero = LINK_KEYS.includes(state.key) ? curveZero() : null, on = Boolean(zero && state.link[state.key]);
      $('[data-spr-link-box]').hidden = !zero;
      $('[data-spr-link]').checked = on;
      $('[data-spr-link-box]').classList.toggle('is-on', on);
      $('[data-spr-link-box]').title = zero ? `CURVE '${zero.title || '기동 계획'}'의 보일러 점화 시각(0시 ${zero.zero.replace('T', ' ')}${zero.hours ? ` + ${zero.hours}hr` : ''})을 기준 시각으로 씁니다. 기준 시각을 직접 바꾸면 이 탭은 연동이 꺼집니다.` : '';
      const c = clockAt(base, 0);
      $('[data-spr-base-text]').textContent = c ? `${c.date}(${c.day}) ${c.time}` : '날짜·시각 선택';
      $('[data-spr-base-text]').classList.toggle('is-empty', !c);
      $('[data-spr-clear]').disabled = base === null;
    }
    /* 왼쪽 목록(화면·수정 중 같이 씀): 찾는 글자가 없는 줄은 흐리게 */
    function tocHtml(key, list, { query = '', texts = null } = {}) {
      const dim = index => Boolean(query && texts && !texts[index].includes(query));
      if (isRef(key)) {
        return `<ol>${list.map((table, index) => `<li${dim(index) ? ' class="is-dim"' : ''}><a href="#spr-${key}-${index}" data-spr-jump="${index}">
          <span class="spr-toc-min">${table.rows.length + (recordsOn(key) ? records.count(index) : 0)}</span><span class="spr-toc-name" title="${escape(table.title)}">${escape(table.title)}</span></a></li>`).join('')}</ol>`;
      }
      if (key === 'upset') {
        return `<ol>${list.map((section, index) => `<li${dim(index) ? ' class="is-dim"' : ''}><a href="#spr-upset-${index}" data-spr-jump="${index}"${section.group ? ' class="is-group"' : ''}>
          <span class="spr-toc-min">${escape(section.no)}</span><span class="spr-toc-name" title="${escape(`${section.no} ${section.title}`)}">${escape(section.title || '(제목 없음)')}</span></a></li>`).join('')}</ol>`;
      }
      const base = parseBase(baseOf(key));
      const zero = clockAt(base, 0);
      return `<ol>${list.map((step, index) => {
        const c = clockAt(base, step.min);
        // 기준 시각과 날짜가 다르면(정지 절차는 58시간까지) 날짜도 함께 보인다
        const clock = c ? `${c.date !== zero.date ? `<small>${c.date}</small>` : ''}${c.time}` : '';
        return `<li${dim(index) ? ' class="is-dim"' : ''}><a href="#spr-${key}-${index}" data-spr-jump="${index}"${step.min === 0 ? ' class="is-zero"' : ''}>
          <span class="spr-toc-min">${step.pre || step.at ? '—' : escape(step.min ?? '')}</span><span class="spr-toc-name" title="${escape(step.no ? `${step.no}. ${step.name}` : step.name)}">${step.no ? `${escape(step.no)}. ` : ''}${escape(step.name || '(이름 없음)')}</span>${clock ? `<span class="spr-toc-clock">${clock}</span>` : ''}</a></li>`;
      }).join('')}</ol>`;
    }
    function renderUpsets(query, hl) {
      let shown = 0;
      const upset = upsetOf();
      const texts = textsOf('upset');
      const rows = upset.sections.map((section, index) => {
        if (query && !texts[index].includes(query)) return '';
        shown += 1;
        return upsetRow(section, index, hl);
      }).join('');
      const table = $('[data-spr-table]');
      table.dataset.kind = 'upset';
      table.innerHTML = `<caption class="spr-sr-only">${UPSET_TAB}(운전 이상) — 증상과 조치 사항</caption>${UPSET_HEAD}<tbody data-spr-steps>${rows}</tbody>`;
      $('[data-spr-empty]').textContent = '찾는 글자가 든 항목이 없습니다.';
      $('[data-spr-empty]').hidden = shown > 0;
      $('[data-spr-find-count]').textContent = query ? `${shown}개 항목` : '';
      $('[data-spr-toc]').innerHTML = tocHtml('upset', upset.sections, { query, texts });
      $('[data-spr-foot]').innerHTML = `<p>원본: ${escape(UPSET.source.file)} · ${escape(upsetSourceText())}</p>
        ${upset.notes.length ? `<details class="spr-notes"><summary>번역 메모 ${upset.notes.length}개</summary>${upset.notes.map(line => `<p>· ${escape(line)}</p>`).join('')}</details>` : ''}`;
    }
    /* 참고 탭(REF_TABS_V1): 표 제목·머리·몸. 찾기는 줄 단위(줄 병합이 있는 표는 표 전체를 보이고 글자만 표시) */
    function renderRef(query, hl) {
      const doc = REF.docs[state.key];
      let matched = 0;
      const sections = doc.tables.map((table, index) => {
        const texts = table.rows.map(refRowText);
        const extra = query && recordsOn(state.key) ? records.matches(index, query) : 0; // 추가한 기록 중 찾는 글자가 든 줄(TBN_RECORDS_V1)
        const hits = query ? texts.filter(text => text.includes(query)).length + extra : table.rows.length;
        if (query) matched += hits;
        if (query && !hits) return '';
        const rows = query && !refMerged(table) ? table.rows.filter((row, i) => texts[i].includes(query)) : table.rows;
        return refTableHtml(state.key, table, index, { hl, rows, query });
      }).join('');
      const addedNote = recordsOn(state.key) && records.total() ? `원본 엑셀 시트 + 추가 기록 ${records.total()}건(표마다 맨 위)` : '원본 엑셀 시트 그대로';
      $('[data-spr-ref]').innerHTML = `<h3 class="spr-ref-heading">${escape(doc.sheet)} <small>${escape(refSub(state.key))} · ${addedNote}</small></h3>${sections}`;
      $('[data-spr-empty]').textContent = '찾는 글자가 든 줄이 없습니다.';
      $('[data-spr-empty]').hidden = !query || matched > 0;
      $('[data-spr-find-count]').textContent = query ? `${matched}줄` : '';
      $('[data-spr-toc]').innerHTML = tocHtml(state.key, doc.tables, { query, texts: doc.tables.map((table, index) => `${table.rows.map(refRowText).join(' ')}${recordsOn(state.key) ? ` ${records.text(index)}` : ''}`) });
      $('[data-spr-foot]').innerHTML = recordsOn(state.key)
        ? `<p>원본: ${escape(REF.source.file)} · '${escape(doc.sheet)}' 시트(보기 전용). 표 맨 위 초록 줄은 이 화면에서 추가한 기록입니다(PC에서 눌러 고치기 — 추가한 사람·최고관리자).</p>`
        : `<p>원본: ${escape(REF.source.file)} · '${escape(doc.sheet)}' 시트. 이 탭은 보기 전용입니다.</p>`;
    }
    /* 비상 정지 계획(STOP_PLANS_V1): 표 위 상황 고르기(묶음마다 단추) + 고른 상황 머리(제목 · 정지 방식 · 근거 · 이럴 때 · 시점 기준).
       찾는 중이면 찾는 글자가 없는 상황 단추는 흐리게(다른 상황에서 찾을 수 있게) */
    const stopHits = new Map();
    function stopHas(plan, query) {
      const cacheKey = `${plan.id}\n${query}`;
      if (!stopHits.has(cacheKey)) stopHits.set(cacheKey, plan.steps.some(step => stepText(step).includes(query)));
      return stopHits.get(cacheKey);
    }
    function renderStop(query) {
      const box = $('[data-spr-stop]');
      box.hidden = state.key !== 'stop' || editor?.editing === state.key;
      if (box.hidden) return;
      const plan = stopPlan();
      $('[data-spr-stop-pick]').innerHTML = STOP.groups.map(group => `<div class="spr-stop-group" role="group" aria-label="${escape(group.name)}">
            <span class="spr-stop-gname">${escape(group.name)}</span>
            <div class="spr-stop-chips">${STOP_PLANS.filter(item => item.group === group.key).map(item => `<button type="button" class="spr-stop-chip is-${escape(item.tone)}${query && !stopHas(item, query) ? ' is-dim' : ''}" data-spr-stop-id="${escape(item.id)}" aria-pressed="${item.id === plan.id}" title="${escape(`${item.title} — ${item.mode}`)}">${escape(item.name)}</button>`).join('')}</div>
          </div>`).join('');
      $('[data-spr-stop-head]').innerHTML = `<div class="spr-stop-title"><h4>${escape(plan.title)}</h4><span class="spr-stop-mode is-${escape(plan.tone)}">${escape(plan.mode)}</span><span class="spr-stop-ref">근거 ${escape(plan.ref)}</span></div>
          <p class="spr-stop-when"><b>이럴 때</b><span>${escape(plan.when)}</span></p>
          <p class="spr-stop-time"><b>시점</b><span>0분 = ${escape(plan.baseLabel)} · ${escape(plan.timeNote)}</span></p>`;
    }
    function renderSteps() { drawSteps(); paintNow(); }
    /* 지금 단계(NOW_MARKER_V1): 표의 그 단계 줄(보라 띠 + '지금'), 지난 단계 시각은 흐리게, 단계 목록에도 표시, 도구줄에 '지금 22:20 · 2. Draft System 기동 진행 중 · 다음 단계까지 25분'.
       수정 중·비정상 운전·기준 시각 없음이면 숨긴다. follow: 1분 시계가 부를 때 — 단계가 바뀌었고 '자동 따라가기'면 그 줄로 화면을 옮긴다. */
    let lastNow = null;
    function paintNow({ follow = false } = {}) {
      const table = $('[data-spr-table]'), toc = $('[data-spr-toc]');
      table.querySelectorAll('.spr-step.is-now, .spr-step.is-past').forEach(row => row.classList.remove('is-now', 'is-past'));
      table.querySelectorAll('.spr-now-chip, .spr-now-next').forEach(chip => chip.remove());
      toc.querySelectorAll('a.is-now').forEach(link => link.classList.remove('is-now'));
      const base = state.key === 'upset' || isRef(state.key) ? null : parseBase(baseOf(state.key));
      const wall = nowWall(), info = base === null || editor?.editing === state.key ? null : nowStep(procOf(state.key).steps, base, wall);
      $('[data-spr-now-box]').hidden = !info;
      $('#sprBaseHint').hidden = Boolean(info) || state.key === 'upset' || isRef(state.key); // 안내 글은 도구줄 둘째 줄(TOOLBAR_TIDY_V1) — 기준 시각이 없는 탭은 숨김
      $('[data-spr-follow]').checked = state.follow;
      if (!info) { lastNow = null; return; }
      const clock = clockAt(wall, 0), label = step => step.no ? `${step.no}. ${step.name}` : step.name;
      const head = `지금 ${clock.date}(${clock.day}) ${clock.time}`;
      $('[data-spr-now-text]').textContent = info.state === 'before' ? `${head} · 시작 전 — 첫 단계까지 ${waitText(info.wait)}`
        : info.state === 'done' ? `${head} · 모든 단계의 예상 시점이 지났습니다`
        : `${head} · ${label(info.step)} 진행 중${info.next ? ` · 다음 단계까지 ${waitText(info.wait)}` : ''}`;
      $('[data-spr-goto-now]').hidden = info.state !== 'now';
      if (info.state !== 'now') { lastNow = null; return; }
      const row = panel.querySelector(`#spr-${state.key}-${info.index}`);
      if (row) {
        row.classList.add('is-now');
        row.querySelector('.spr-time')?.insertAdjacentHTML('beforeend', `<span class="spr-now-chip">지금</span>${info.next ? `<span class="spr-now-next">다음 ${escape(waitText(info.wait))} 후</span>` : ''}`);
      }
      info.past.forEach(index => panel.querySelector(`#spr-${state.key}-${index}`)?.classList.add('is-past'));
      toc.querySelector(`a[data-spr-jump="${info.index}"]`)?.classList.add('is-now');
      const moved = lastNow && lastNow.key === state.key && lastNow.index !== info.index;
      lastNow = { key: state.key, index: info.index };
      if (follow && moved && state.follow && row) row.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }
    function drawSteps() {
      const query = state.query.trim().toLowerCase();
      const hl = marker(state.query);
      const ref = isRef(state.key);
      $('[data-spr-table]').hidden = ref; $('[data-spr-ref]').hidden = !ref;
      renderStop(query);
      if (ref) { renderRef(query, hl); return; }
      if (editor?.editing === state.key) { editor.renderTable(); refit(); return; } // 수정 중인 탭은 수정 화면이 그린다
      if (state.key === 'upset') { renderUpsets(query, hl); refit(); return; }
      const proc = procOf(state.key);
      const texts = textsOf(state.key);
      const base = parseBase(baseOf(state.key));
      let shown = 0;
      const rows = proc.steps.map((step, index) => {
        if (query && !texts[index].includes(query)) return '';
        shown += 1;
        return stepRow(step, index, base, hl, { key: state.key, ...(state.key === 'stop' ? { empty: '' } : {}) });
      }).join('');
      const table = $('[data-spr-table]');
      const stop = state.key === 'stop';
      if (stop) table.dataset.kind = 'stop'; else delete table.dataset.kind;
      table.innerHTML = `<caption class="spr-sr-only">${escape(proc.title)} ${stop ? '정지 계획' : '단계별 절차'}</caption>${stop ? stopHead(base) : procHead(base)}<tbody data-spr-steps>${rows}</tbody>`;
      $('[data-spr-empty]').textContent = stop && query && STOP_PLANS.some(item => item !== stopPlan() && stopHas(item, query))
        ? '이 상황에는 찾는 글자가 없습니다 — 진하게 보이는 다른 상황 단추를 눌러 보세요.'
        : '찾는 글자가 든 단계가 없습니다.';
      // 찾는 중에는 휴대폰에서도 운전 데이터를 펼쳐 둔다(찾은 글자가 접힌 칸에 숨지 않게)
      if (query) panel.querySelectorAll('.spr-data-fold').forEach(fold => { fold.open = true; });
      $('[data-spr-empty]').hidden = shown > 0;
      $('[data-spr-find-count]').textContent = query ? `${shown}개 단계` : '';
      $('[data-spr-toc]').innerHTML = tocHtml(state.key, proc.steps, { query, texts });
      $('[data-spr-foot]').innerHTML = stop ? stopFootHtml(stopPlan()) : `${proc.note.map(line => `<p>※ Note · ${escape(line)}</p>`).join('')}
        <p>원본: ${escape(DATA.source.file)} · ${escape(proc.title)} 시트. 운전 데이터는 원본 작성 당시 실제 운전 값(참고용)입니다.</p>`;
      refit();
    }
    function render() { renderTabs(); renderToc(); renderBase(); renderSteps(); }
    // 운전 데이터 한 줄 맞춤(DATA_FIT_V1): 표를 새로 그리면 다음 그리기 때, 표 폭이 바뀌면(창 크기·단계 목록 숨김·화면 열림) 다시
    let fitFrame = 0;
    function refit() {
      root.cancelAnimationFrame?.(fitFrame);
      fitFrame = (root.requestAnimationFrame || (fn => root.setTimeout(fn, 16)))(() => fitDataRows($('[data-spr-table]')));
    }
    if (root.ResizeObserver) {
      let lastWidth = -1;
      new root.ResizeObserver(entries => {
        const width = Math.round(entries[entries.length - 1].contentRect.width);
        if (width !== lastWidth) { lastWidth = width; refit(); }
      }).observe($('[data-spr-table]'));
    }
    panel.addEventListener('toggle', event => { if (event.target.matches?.('.spr-data-fold') && event.target.open) fitDataRows(event.target); }, true);
    document.fonts?.ready?.then(refit).catch?.(() => null);

    panel.addEventListener('click', event => {
      const tab = event.target.closest('[data-spr-tab]');
      if (tab) {
        if (tab.dataset.sprTab !== state.key && editor && !editor.canLeave()) return; // 저장하지 않은 수정이 있으면 묻는다
        state.key = tab.dataset.sprTab;
        remember(); render();
        panel.scrollTop = 0;
        return;
      }
      const stopChip = event.target.closest('[data-spr-stop-id]'); // 비상 정지 계획: 상황 고르기
      if (stopChip) {
        if (stopChip.dataset.sprStopId !== stopId) {
          stopId = stopChip.dataset.sprStopId;
          remember(); renderBase(); renderSteps();
          panel.querySelector(`[data-spr-stop-id="${stopId}"]`)?.focus();
        }
        return;
      }
      if (event.target.closest('[data-spr-toc-toggle]')) {
        state.toc = !state.toc;
        remember(); renderToc();
        // 누른 단추는 사라지므로 반대쪽 단추로 초점을 옮긴다
        (state.toc ? $('.spr-toc-head [data-spr-toc-toggle]') : $('.spr-toc-rail'))?.focus();
        return;
      }
      // 출력: 지금 탭(Cold·Hot·Shut Down)의 모든 단계를 찾기와 상관없이, 기준 시각이 있으면 예상 시점도
      const previewButton = event.target.closest('[data-spr-preview]');
      if (previewButton) {
        previewDoc(reportHtml(state.key, baseOf(state.key)), { filename: pdfName(state.key, baseOf(state.key)), returnFocus: previewButton });
        return;
      }
      if (event.target.closest('[data-spr-print]')) {
        printDoc(reportHtml(state.key, baseOf(state.key)));
        return;
      }
      const pdfButton = event.target.closest('[data-spr-pdf]');
      if (pdfButton) {
        void savePdf(reportHtml(state.key, baseOf(state.key)), { filename: pdfName(state.key, baseOf(state.key)), button: pdfButton });
        return;
      }
      if (event.target.closest('[data-spr-goto-now]')) {
        const row = panel.querySelector(`#spr-${state.key}-${lastNow?.key === state.key ? lastNow.index : -1}`);
        if (row) {
          row.scrollIntoView({ block: 'start', behavior: 'smooth' });
          row.classList.remove('is-flash'); void row.offsetWidth; row.classList.add('is-flash');
        }
        return;
      }
      if (event.target.closest('[data-spr-now]')) {
        state.base[baseKey(state.key)] = nowText();
        if (LINK_KEYS.includes(state.key)) state.link[state.key] = false;
        remember(); renderBase(); renderSteps();
        return;
      }
      if (event.target.closest('[data-spr-clear]')) {
        state.base[baseKey(state.key)] = '';
        if (LINK_KEYS.includes(state.key)) state.link[state.key] = false;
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
      if (KEYS[next] !== state.key && editor && !editor.canLeave()) return;
      state.key = KEYS[next];
      remember(); render();
      panel.querySelector(`[data-spr-tab="${state.key}"]`)?.focus();
    });
    $('[data-spr-follow]').addEventListener('change', event => { state.follow = event.target.checked; remember(); });
    /* 1분마다(화면이 보일 때만) 지금 단계를 다시 — 단계가 바뀌면 '자동 따라가기'로 그 줄로 */
    let nowMinute = '';
    const nowTick = () => {
      if (document.hidden || panel.hidden || !modal.classList.contains('is-open')) return;
      const minute = String(Math.floor(nowWall() / 60000));
      if (minute === nowMinute) return;
      nowMinute = minute;
      paintNow({ follow: true });
    };
    root.setInterval(nowTick, 15000);
    document.addEventListener('visibilitychange', nowTick);
    baseInput.addEventListener('change', () => {
      const value = baseInput.value;
      if (value === baseOf(state.key)) return;
      state.base[baseKey(state.key)] = parseBase(value) === null ? '' : value;
      if (LINK_KEYS.includes(state.key)) state.link[state.key] = false; // 직접 적으면 이 탭은 CURVE 0시 연동을 끈다
      remember(); renderBase(); renderSteps();
    });
    $('[data-spr-link]').addEventListener('change', event => {
      state.link[state.key] = event.target.checked;
      remember(); renderBase(); renderSteps();
    });
    // CURVE에서 계획을 열거나 0시·보일러 점화 hr를 바꾸면(같은 페이지) 기준 시각을 다시
    root.addEventListener('gs-startup-base', () => { if (!panel.hidden && LINK_KEYS.includes(state.key)) { renderBase(); renderSteps(); } });
    let findTimer = 0;
    findInput.addEventListener('input', () => {
      root.clearTimeout(findTimer);
      findTimer = root.setTimeout(() => { state.query = findInput.value; renderSteps(); }, 150);
    });

    controller = {
      selectView(view) {
        // 절차 화면에서도 효율팀 창을 브라우저 크기에 맞게 넓힌다(기동/정지 CURVE와 같은 방식). 다른 메뉴로 가면 원래 크기.
        if (view === VIEW) modal.dataset.sprWide = 'true'; else delete modal.dataset.sprWide;
        if (view === VIEW) { render(); editor?.onShow(); } // 수정 모듈: 서버 저장본(최신 버전)을 다시 불러온다
        if (view === VIEW) root.GSStartupShutdown?.ensureStartupPlan?.(); // CURVE 계획이 아직 안 열렸으면 가장 최근 계획을 열어 0시를 받는다
      }
    };
    /* 수정 모듈(PROCEDURE_EDIT_V1)과의 연결: 화면 그리기 도구와 내용 저장소를 넘긴다.
       수정 모듈 파일이 없거나 늦게 실행돼도 보기 화면은 원본·저장본 그대로 동작한다. */
    const host = Object.freeze({
      panel, modal, $, state, KEYS, PROC_KEYS, VIEW, UPSET_TAB, tabName, escape, marker, parseBase, clockAt, hourText,
      stepRow, upsetRow, upsetBody, upsetList, procHead, UPSET_HEAD, dataHtml, blocksHtml, upsetSourceText, tocHtml, kstText,
      original: key => key === 'upset' ? UPSET : isRef(key) ? REF.docs[key] : key === 'stop' ? null : DATA.procedures[key], // 원본 데이터 파일(버전 0) — 비상 정지 계획은 보기 전용
      sourceLabel: key => key === 'upset' ? `원본: 매뉴얼 6장 번역 ${UPSET.source.translated} (${UPSET.source.file})` : `원본 엑셀 ${DATA.source.date} · ${DATA.source.version} (${DATA.source.file})`,
      procOf, upsetOf, savedOf,
      setSaved(key, item) { if (item) savedDocs[key] = item; else delete savedDocs[key]; textCache.delete(key); },
      render, renderTabs, renderSteps, refit,
      setEditor(value) { editor = value; },
      REF, isRef,
      setRecords(value) { records = value; } // TBN_RECORDS_V1(startup-tbn-records.js)
    });
    root.GSStartupProcedure.host = host;
    render();
    if (!panel.hidden) controller.selectView(VIEW);
    root.GSStartupProcedureEdit?.attach(host); // 수정 모듈이 먼저 실행됐으면 지금 연결(아니면 수정 모듈이 실행될 때 host를 찾아 연결)
    root.GSStartupTbnRecords?.attach(host); // TBN 기록 추가 모듈도 같은 방식
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})(typeof globalThis === 'object' ? globalThis : this);
