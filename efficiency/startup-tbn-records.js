/* TBN_RECORDS_V1: 효율팀 > 기동/정지 > 절차서 'TBN Rolling·Tie-in·Tie-out' 탭 — 기록 추가 (2026-12-30)
   - 12-30 03:31 사용자: 'TBN Rolling Tie-in, Tie out 시점의 운전 상태를 기록하려고 하는 거야. 6월 이후의 기록이 없어 추가가 필요해'(탄종은 없어도 됨).
     답(질문 카드): 기록 추가 + 자동 채움 · 탄종은 새 기록만 비워 두기.
   - 머리 [+ 기록 추가](PC · 로그인) → 창: 종류(TBN Rolling · Tie-in · Tie-out) · 호기 · 시점(분) → [DataPARC에서 채우기] → 확인·고쳐서 [저장].
     저장 = /api/startup-tbn-records(D1). 원본 엑셀 줄은 그대로, 추가한 기록은 그 표 맨 위(새 시점부터 · 초록 줄).
     추가한 사람·최고관리자는 줄을 눌러 고치기·지우기. 휴대폰은 보기만.
   - 값: 회사 PC가 DataPARC에서 그 날짜 1분 값을 읽는다(기동 CURVE 실제 값과 같은 요청 startup_actual_minute — 이미 읽어 둔 TAG는 서버가 그대로 돌려줌).
     그 분의 값을 표 모양으로 반올림(Steam Flow · Main Steam 압력 · 온도는 정수, 그 밖은 소수 한 자리). 유량 · Master · 발전량의 음수(정지 중 잔값)는 0.
     TBN Rolling의 Curve는 TBN Casing HP · IP 온도로(모델 turbineCurve — 기동 조건 판단과 같은 기준), Start up Mode는 그 Curve의 구분.
     LP Process STM Source · HP Heater #6은 직접 고른다.
   - TAG: BLR Master HICUM04BLRn · Steam Flow n06LBA01CF901-CAL · Main Steam 압력 PICn04LBA01CP201(HP Bypass, 12-23 사용자) ·
     사용자 DCS Popup Trend(12-30 03:46): Main Steam 온도 n06LBA01CT901XQ01 · RH(IP Steam Inlet) 압력 n06LBB10CP901XQ01 · 온도 n06LBB10CT201XQ01 ·
     LP Process STM 압력 000LBG20CP901XQ01 · 유량 LP_TOTAL · HP Process STM 압력 000LBG30CP201XQ01 · 유량 HP_TOTAL_CONVERT ·
     발전량 MKA10CE001-XE01_V2 · TBN Casing MAA10CT045-XE01_V2 · MAB10CT045-XE01_V2. Rolling은 Lead 보일러 TAG.
   TBN_RECORDS_V2(12-30 05시): LP·HP Process STM Flow는 직접 입력 — DCS 계산 TAG LP_TOTAL · HP_TOTAL_CONVERT는 DataPARC에 없음
     (회사 PC 조회 'RAW_SHAPE' 실패 3번, 05:03 사용자 'LP HP 사용량은 이거 밖에 없어'). 채우기 TAG에서 빼서 이미 읽은 날짜는 회사 PC 요청 없이 바로 채움. */
(function (root) {
  'use strict';
  const document = root.document;
  const API = '/api/startup-tbn-records';
  const OIS = '/api/ois-data-requests';
  const POLL_MS = 4000, WAIT_MS = 15 * 60 * 1000, RELOAD_MS = 15000;
  const KINDS = Object.freeze(['rolling', 'tiein', 'tieout']); // 원본 표 순서(1. TBN Rolling · 2. Tie-in · 3. Tie-Out)
  const KIND_NAME = Object.freeze({ rolling: 'TBN Rolling', tiein: 'Tie-in', tieout: 'Tie-out' });
  const UNIT_LABEL = Object.freeze({ rolling: 'Lead Boiler', tiein: 'Tie-in 호기', tieout: 'Tie-out 호기' });
  /* TAG(n = 호기) */
  const TAGS = Object.freeze({
    blr: n => `HICUM04BLR${n}`, // BOILER n MASTER CONTROL (%)
    flow: n => `${n}06LBA01CF901-CAL`, // MAIN STM FLOW(오전회의 증기생산량과 같은 TAG)
    msp: n => `PIC${n}04LBA01CP201`, // HP BYPASS STEAM PR = 그 보일러 Main Steam 압력
    mst: n => `${n}06LBA01CT901XQ01`, // UNITn MAIN STEAM TEMP
    rhp: n => `${n}06LBB10CP901XQ01`, // IP STEAM INLET PRESS
    rht: n => `${n}06LBB10CT201XQ01`, // IP STEAM INLET TEMP
    mw: () => 'MKA10CE001-XE01_V2', // GEN ACTIVE POWER
    hpt: () => 'MAA10CT045-XE01_V2', // Temperature Casing HPT
    ipt: () => 'MAB10CT045-XE01_V2', // Temperature Casing IPT
    lpp: () => '000LBG20CP901XQ01', // LP PROCESS STM HDR PRESS
    hpp: () => '000LBG30CP201XQ01' // HP PROCESS STM HDR PRESS
  });
  /* DataPARC에 없는 칸(직접 입력): DCS Popup Trend에만 있는 계산 TAG */
  const MANUAL = Object.freeze({ lpf: 'DataPARC에 없음 — DCS LP_TOTAL 값을 직접 넣으세요', hpf: 'DataPARC에 없음 — DCS HP_TOTAL_CONVERT 값을 직접 넣으세요' });
  const DP = Object.freeze({ blr: 1, mw: 1, flow: 0, msp: 0, mst: 0, rhp: 1, rht: 0, hpt: 0, ipt: 0, lpp: 1, lpf: 1, hpp: 1, hpf: 1 });
  const NON_NEGATIVE = new Set(['blr', 'mw', 'flow', 'lpf', 'hpf']);
  const CHOICES = Object.freeze({ mode: ['Cold', 'Warm', 'Hot'], curve: ['N1', 'N2', 'N3', 'N4', 'N5', 'N6'], lpSrc: ['#1', '#2', '#1, #2', 'Aux. BLR'], htr6: ['#1', '#2', '#1, #2'] });
  /* 저장 칸(서버 TBN_FIELDS와 같은 순서) */
  const FIELDS = Object.freeze({
    rolling: ['blr', 'msp', 'mst', 'flow', 'rhp', 'rht', 'mode', 'curve', 'hpt', 'ipt', 'lpSrc', 'lpp', 'lpf', 'hpp', 'hpf'],
    tiein: ['blr1', 'blr2', 'mw', 'msp1', 'msp2', 'mst1', 'mst2', 'rhp1', 'rhp2', 'rht1', 'rht2', 'lpSrc', 'lpp', 'lpf', 'htr6', 'hpf'],
    tieout: ['blr1', 'blr2', 'mw', 'flow1', 'flow2', 'msp1', 'msp2', 'mst1', 'mst2', 'rhp1', 'rhp2', 'rht1', 'rht2', 'htr6', 'lpSrc', 'lpp', 'lpf', 'hpf']
  });
  /* 표 칸(원본 표 머리 순서 · 1. TBN Rolling 18칸 · 2. Tie-in 12칸 · 3. Tie-Out 13칸): date = 날짜(+시각), coal = 탄종(빈칸), unit = Lead Boiler, 둘 = '#1 : #2' */
  const COLUMNS = Object.freeze({
    rolling: [['date'], ['coal'], ['unit'], ['blr'], ['msp'], ['mst'], ['flow'], ['rhp'], ['rht'], ['mode'], ['curve'], ['hpt'], ['ipt'], ['lpSrc'], ['lpp'], ['lpf'], ['hpp'], ['hpf']],
    tiein: [['date'], ['blr1', 'blr2'], ['mw'], ['msp1', 'msp2'], ['mst1', 'mst2'], ['rhp1', 'rhp2'], ['rht1', 'rht2'], ['lpSrc'], ['lpp'], ['lpf'], ['htr6'], ['hpf']],
    tieout: [['date'], ['blr1', 'blr2'], ['mw'], ['flow1', 'flow2'], ['msp1', 'msp2'], ['mst1', 'mst2'], ['rhp1', 'rhp2'], ['rht1', 'rht2'], ['htr6'], ['lpSrc'], ['lpp'], ['lpf'], ['hpf']]
  });
  const LABELS = Object.freeze({
    blr: ['BLR Master', '%'], mw: ['Output', 'MW'], flow: ['Steam Flow', 't/h'], msp: ['Main Steam Pr.', 'barg'], mst: ['Main Steam Temp.', '℃'],
    rhp: ['RH Pr.', 'barg'], rht: ['RH Temp.', '℃'], hpt: ['TBN Casing HP', '℃'], ipt: ['TBN Casing IP', '℃'],
    lpp: ['LP Process STM Pr.', 'barg'], lpf: ['LP Process STM Flow', 't/h'], hpp: ['HP Process STM Pr.', 'barg'], hpf: ['HP Process STM Flow', 't/h'],
    mode: ['Start up Mode', ''], curve: ['Curve', ''], lpSrc: ['LP Process STM Source', ''], htr6: ['HP Heater #6', '']
  });
  /* 창 칸 배치: 한 줄에 둘(Tie-in · Tie-out의 보일러 칸은 #1 : #2), wide = 한 줄 전체 */
  const LAYOUT = Object.freeze({
    rolling: [['blr', 'flow'], ['msp', 'mst'], ['rhp', 'rht'], ['hpt', 'ipt'], ['curve', 'mode'], ['lpSrc*'], ['lpp', 'lpf'], ['hpp', 'hpf']],
    tiein: [['blr', 'mw'], ['msp', 'mst'], ['rhp', 'rht'], ['lpSrc*'], ['lpp', 'lpf'], ['htr6', 'hpf']],
    tieout: [['blr', 'mw'], ['flow', 'hpf'], ['msp', 'mst'], ['rhp', 'rht'], ['lpSrc*'], ['lpp', 'lpf'], ['htr6']]
  });
  const PAIRED = Object.freeze({ rolling: [], tiein: ['blr', 'msp', 'mst', 'rhp', 'rht'], tieout: ['blr', 'flow', 'msp', 'mst', 'rhp', 'rht'] });
  const FIRST_AT = '2021-01-01T00:00';
  const NUMBER = /^(-?\d{1,6}(?:\.\d{1,3})?)\s*(?:\(\s*([^()]{1,12}?)\s*\))?$/; // 숫자 + 괄호 메모 하나까지(원본 표 '7.7(Aux. BLR)' — 서버와 같은 규칙)

  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const kstMinute = (now = Date.now()) => new Date(now + 9 * 3600000).toISOString().slice(0, 16);
  const kstText = iso => { const ms = Date.parse(iso || ''); return Number.isFinite(ms) ? new Date(ms + 9 * 3600000).toISOString().slice(0, 16).replace('T', ' ') : ''; };
  const baseOf = key => key.replace(/[12]$/, '');
  const choiceOf = key => CHOICES[key] || null;
  /* 시점(서버 validAt과 같은 규칙): 'YYYY-MM-DDTHH:MM' 한국 시각, 2021-01-01부터 지금+1분까지 */
  function validAt(value, now = Date.now()) {
    if (typeof value !== 'string' || !/^20\d{2}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return false;
    const time = Date.parse(value + ':00Z');
    if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 16) !== value) return false;
    return value >= FIRST_AT && value <= kstMinute(now + 60000);
  }
  /* 칸의 TAG: Tie-in · Tie-out은 칸 이름 끝 숫자가 호기, Rolling은 Lead 보일러(unit) */
  function tagOf(kind, unit, key) {
    const match = /^([a-z]+)([12])$/i.exec(key);
    const make = TAGS[match ? match[1] : key];
    return make ? make(match ? Number(match[2]) : unit) : '';
  }
  const tagsFor = (kind, unit) => [...new Set(FIELDS[kind].map(key => tagOf(kind, unit, key)).filter(Boolean))];
  /* DataPARC 값 → 표 글: 칸마다 자릿수, 유량·Master·발전량 음수는 0 */
  function shown(key, value) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return '';
    const base = baseOf(key);
    const number = NON_NEGATIVE.has(base) && value < 0 ? 0 : value;
    const text = String(Number(number.toFixed(DP[base] ?? 1)));
    return text === '-0' ? '0' : text;
  }
  /* 저장된 1분 값(part: 그 날짜 0시부터 1분마다)에서 그 분의 값 */
  function valueAt(part, tag, at) {
    const entry = part?.tags?.[tag];
    if (entry?.status !== 'ok' || !Array.isArray(entry.values)) return null;
    const minute = Number(at.slice(11, 13)) * 60 + Number(at.slice(14, 16));
    const value = entry.values[minute];
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
  }
  /* 채우기: 그 종류·호기·시점의 칸 값(DataPARC) + Rolling의 Curve·Start up Mode(Casing 온도). 값 없는 칸은 missing */
  function fillValues(kind, unit, at, part, model = root.GSStartupPlanModel) {
    const values = {}, missing = [], raw = {};
    for (const key of FIELDS[kind]) {
      const tag = tagOf(kind, unit, key);
      if (!tag) continue;
      const value = valueAt(part, tag, at);
      if (value === null) { missing.push(key); continue; }
      raw[key] = value; values[key] = shown(key, value);
    }
    if (kind === 'rolling' && (raw.hpt !== undefined || raw.ipt !== undefined)) {
      const curve = model?.turbineCurve?.(raw.hpt ?? null, raw.ipt ?? null);
      if (curve?.key) { values.curve = curve.key; values.mode = { cold: 'Cold', warm: 'Warm', hot: 'Hot' }[curve.mode] || ''; }
    }
    return { values, missing };
  }
  /* 표 칸 글(줄 하나) */
  function cellTexts(item) {
    const value = key => item.values?.[key] || '';
    return COLUMNS[item.kind].map(keys => {
      const [first] = keys;
      if (first === 'date') return item.at.replace('T', ' ');
      if (first === 'coal') return '';
      if (first === 'unit') return `#${item.unit}`;
      if (keys.length === 2) return value(keys[0]) || value(keys[1]) ? `${value(keys[0]) || '-'} : ${value(keys[1]) || '-'}` : '-';
      return value(first) || '-';
    });
  }
  const rowText = item => `${cellTexts(item).join(' ')}${item.kind === 'rolling' ? '' : ` #${item.unit}`}`.toLowerCase();
  const byNewest = (a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.unit - b.unit || b.id - a.id);
  const calc = Object.freeze({ KINDS, FIELDS, COLUMNS, TAGS, MANUAL, LAYOUT, validAt, tagOf, tagsFor, shown, valueAt, fillValues, cellTexts, rowText, byNewest });

  /* ---------------- 화면 연결 ---------------- */
  let attached = false;
  function attach(host) {
    if (attached || !host?.panel || !host.setRecords || !document) return;
    attached = true;
    const { panel, $, state } = host;
    const isPhone = () => Boolean(root.matchMedia?.('(max-width: 768px)').matches);
    const authHeaders = (extra = {}) => {
      try { return typeof root.getShiftLogAuthHeaders === 'function' ? root.getShiftLogAuthHeaders(extra) : { Accept: 'application/json', ...extra }; }
      catch (_) { return { Accept: 'application/json', ...extra }; }
    };
    const signedIn = () => /^Bearer\s+\S+/i.test(String(authHeaders().Authorization || ''));
    function me() {
      try {
        const user = JSON.parse(root.localStorage?.getItem('gsShiftLog.currentUser') || 'null') || {};
        const employeeNo = String(user.employeeNo || user.employee_no || '').trim();
        const roles = [user.accountRole, user.account_role, user.role].map(value => String(value || '').trim().toLowerCase().replace(/[\s-]+/g, '_'));
        const admin = employeeNo === '2014081' || user.isSuperAdmin === true || roles.some(role => ['super_admin', 'superadmin', '최고관리자'].includes(role));
        return { employeeNo, admin }; // 화면 표시용 — 실제 권한은 서버가 다시 확인
      } catch (_) { return { employeeNo: '', admin: false }; }
    }
    const canAdd = () => signedIn() && !isPhone();
    const canEdit = item => canAdd() && (me().admin || (Boolean(item.createdById) && item.createdById === me().employeeNo));
    const requestId = () => root.crypto?.randomUUID ? root.crypto.randomUUID()
      : Array.from(root.crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
    const waitMs = ms => new Promise(resolve => root.setTimeout(resolve, ms));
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

    /* 추가한 기록 목록: 탭을 열 때(15초 안에 다시 열면 건너뜀) · 저장 뒤 */
    const list = { items: [], loadedAt: 0, loading: null, message: '', messageTimer: 0, flashId: 0 };
    const itemsOf = kind => list.items.filter(item => item.kind === kind);
    const visible = () => !panel.hidden && state.key === 'records';
    function repaint() { if (visible()) { host.renderTabs(); host.renderSteps(); } }
    function load(force = false) {
      if (!signedIn()) return Promise.resolve(false);
      if (list.loading) return list.loading;
      if (!force && Date.now() - list.loadedAt < RELOAD_MS) return Promise.resolve(true);
      list.loading = (async () => {
        try {
          const payload = await request(API);
          list.items = (Array.isArray(payload.items) ? payload.items : []).filter(item => KINDS.includes(item?.kind)).sort(byNewest);
          list.loadedAt = Date.now();
          repaint();
          return true;
        } catch (error) {
          root.console?.warn?.('TBN 기록을 불러오지 못했습니다:', error?.message || error);
          return false;
        } finally { list.loading = null; }
      })();
      return list.loading;
    }
    function flash(text) {
      list.message = text;
      root.clearTimeout(list.messageTimer);
      list.messageTimer = root.setTimeout(() => { list.message = ''; if (visible()) $('[data-spr-rec-slot]').innerHTML = slotHtml(); }, 8000);
    }
    function slotHtml() {
      if (!canAdd()) return '';
      return `<button type="button" class="tbn-add" data-tbn-add title="TBN Rolling · Tie-in · Tie-out 시점의 운전 값을 표에 한 줄 더합니다. DataPARC 1분 값으로 채울 수 있습니다.">+ 기록 추가</button>${list.message ? `<span class="spr-ed-msg" role="status">${escape(list.message)}</span>` : ''}`;
    }
    function rowsHtml(index, hl, { report = false, query = '' } = {}) {
      const kind = KINDS[index];
      return itemsOf(kind).filter(item => !query || rowText(item).includes(query)).map(item => {
        const cells = cellTexts(item), editable = !report && canEdit(item);
        const edited = item.updatedAt && item.updatedAt !== item.createdAt ? ` · ${item.updatedByName} ${kstText(item.updatedAt)} 고침` : '';
        const title = `${item.createdByName} ${kstText(item.createdAt)} 추가${edited}${editable ? ' — 눌러서 고치기' : ''}`;
        const [date, time] = cells[0].split(' ');
        const when = `<td class="spr-ref-when">${hl(date)} <b>${hl(time)}</b>${kind === 'rolling' ? '' : ` <span class="spr-ref-unit">${hl(`#${item.unit}`)}</span>`}${editable ? '<span class="spr-ref-pen" aria-hidden="true">✎</span>' : ''}</td>`;
        const attrs = report ? '' : ` data-tbn-id="${item.id}" title="${escape(title)}"${editable ? ' tabindex="0"' : ''}${list.flashId === item.id ? ' data-tbn-flash' : ''}`;
        return `<tr class="spr-ref-added${editable ? ' is-editable' : ''}"${attrs}>${when}${cells.slice(1).map(text => `<td>${hl(text)}</td>`).join('')}</tr>`;
      }).join('');
    }

    /* ---------------- 추가·고치기 창 ---------------- */
    const parts = new Map(); // 날짜 → 저장된 1분 값(TAG 합침)
    const asked = new Map(); // 날짜 → 서버에 물어본 TAG(저장된 값 읽기)
    function keepPart(part) {
      if (!part?.date) return;
      const old = parts.get(part.date) || { date: part.date, tags: {}, intervalEnd: '' };
      for (const [tag, entry] of Object.entries(part.tags || {})) if (entry?.status === 'ok' || !old.tags[tag]) old.tags[tag] = entry;
      if (String(part.intervalEnd || '') > old.intervalEnd) old.intervalEnd = String(part.intervalEnd || '');
      parts.set(part.date, old);
    }
    async function readSaved(date, tags) {
      const query = new URLSearchParams({ action: 'startup_actual', dates: date, tags: tags.join(',') });
      const payload = await request(`${OIS}?${query}`);
      (payload.parts || []).forEach(keepPart);
      const seen = asked.get(date) || new Set();
      tags.forEach(tag => seen.add(tag));
      asked.set(date, seen);
      return parts.get(date) || null;
    }
    let dialog = null;
    function closeDialog() {
      if (!dialog) return;
      dialog.closed = true;
      document.removeEventListener('keydown', dialog.onKey, true);
      dialog.layer.remove();
      const back = dialog.returnFocus;
      dialog = null;
      if (back?.isConnected) back.focus?.({ preventScroll: true });
    }
    function openEditor({ record = null, returnFocus = null } = {}) {
      if (!canAdd()) return;
      closeDialog();
      const st = {
        record, kind: record?.kind || 'tiein', unit: record?.unit || 2, at: record?.at || '',
        values: { ...(record?.values || {}) }, auto: new Set(record?.auto || []), requestId: requestId(),
        note: '', tone: '', busy: false, fillSeq: 0, saving: false, confirmDelete: false, error: '', bad: new Set(), closed: false
      };
      const layer = document.createElement('div');
      layer.className = 'spr spr-dialog tbn-dialog';
      layer.dataset.sprKind = 'records';
      layer.setAttribute('role', 'dialog'); layer.setAttribute('aria-modal', 'true');
      layer.setAttribute('aria-label', record ? 'TBN 기록 고치기' : 'TBN 기록 추가');
      layer.innerHTML = `<div class="spr-dialog-box tbn-box">
        <header class="spr-dialog-head"><strong>${record ? 'TBN 기록 고치기' : 'TBN 기록 추가'}</strong><span data-tbn-sub></span><button type="button" data-dlg-close>닫기</button></header>
        <div class="spr-dialog-body tbn-body">
          <div class="tbn-pick">
            <div class="tbn-line"><span class="tbn-cap">종류</span><div class="tbn-seg" role="radiogroup" aria-label="종류" data-tbn-kinds></div></div>
            <div class="tbn-line"><span class="tbn-cap" data-tbn-unit-cap></span><div class="tbn-seg" role="radiogroup" data-tbn-units></div>
              <span class="tbn-cap tbn-cap-at">시점</span><input type="datetime-local" step="60" data-tbn-at aria-label="시점(날짜·시각)"><button type="button" class="tbn-mini" data-tbn-now title="지금 시각">지금</button></div>
            <div class="tbn-line tbn-fill-line"><button type="button" class="tbn-fill" data-tbn-fill>DataPARC에서 채우기</button><span class="tbn-note" data-tbn-note role="status" aria-live="polite"></span></div>
          </div>
          <div class="tbn-grid" data-tbn-grid></div>
        </div>
        <footer class="spr-dialog-foot">
          <div class="spr-dialog-error" data-dlg-error role="alert" hidden></div>
          <div class="tbn-foot"><span class="tbn-left" data-tbn-left></span><span class="tbn-legend"><i></i>파란 칸 = DataPARC 값</span>
            <span class="spr-dialog-actions"><button type="button" data-dlg-close>취소</button><button type="button" class="spr-primary" data-tbn-save>${record ? '고친 내용 저장' : '저장'}</button></span></div>
        </footer>
      </div>`;
      const q = selector => layer.querySelector(selector);
      const onKey = event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeDialog(); } };
      document.addEventListener('keydown', onKey, true);
      document.body.appendChild(layer);
      dialog = { layer, onKey, returnFocus, st, closed: false };
      const live = () => dialog?.st === st;

      function paintPick() {
        q('[data-tbn-sub]').textContent = record
          ? `${record.createdByName} ${kstText(record.createdAt)} 추가${record.updatedAt && record.updatedAt !== record.createdAt ? ` · ${record.updatedByName} ${kstText(record.updatedAt)} 고침` : ''}`
          : '표 맨 위에 한 줄 더합니다 · 탄종 칸은 비워 둡니다';
        q('[data-tbn-kinds]').innerHTML = KINDS.map(kind => `<button type="button" role="radio" aria-checked="${kind === st.kind}" data-tbn-kind="${kind}">${KIND_NAME[kind]}</button>`).join('');
        q('[data-tbn-unit-cap]').textContent = UNIT_LABEL[st.kind];
        q('[data-tbn-units]').setAttribute('aria-label', UNIT_LABEL[st.kind]);
        q('[data-tbn-units]').innerHTML = [1, 2].map(unit => `<button type="button" role="radio" aria-checked="${unit === st.unit}" data-tbn-unit="${unit}">#${unit}</button>`).join('');
        const input = q('[data-tbn-at]');
        input.min = FIRST_AT; input.max = kstMinute();
        if (document.activeElement !== input) input.value = st.at;
        input.classList.toggle('is-bad', st.bad.has('at'));
        paintFill();
      }
      function paintFill() {
        const button = q('[data-tbn-fill]');
        button.disabled = st.busy || !validAt(st.at);
        button.textContent = st.busy ? '채우는 중…' : 'DataPARC에서 채우기';
        const note = q('[data-tbn-note]');
        note.textContent = st.note || (validAt(st.at) ? '누르면 회사 PC가 그 날짜 DataPARC 1분 값을 읽어 채웁니다(약 2분 · 이미 읽은 날짜는 바로)' : '시점(날짜·시각)을 먼저 고르세요');
        note.className = `tbn-note${st.tone ? ` is-${st.tone}` : ''}`;
      }
      function control(key) {
        const choices = choiceOf(key);
        if (choices) {
          return `<div class="tbn-chips" role="radiogroup" aria-label="${escape(LABELS[key][0])}">${choices.map(value => `<button type="button" role="radio" aria-checked="${st.values[key] === value}" class="${st.values[key] === value && st.auto.has(key) ? 'is-auto' : ''}" data-tbn-choice="${key}" data-value="${escape(value)}">${escape(value)}</button>`).join('')}</div>`;
        }
        const input = name => {
          const tag = tagOf(st.kind, st.unit, name);
          const auto = st.auto.has(name) && st.values[name];
          const tip = `${tag ? `TAG ${tag}` : MANUAL[name] || '직접 입력'}${auto ? ' · DataPARC 값(고치면 직접 입력)' : ''}`;
          return `<input type="text" inputmode="decimal" autocomplete="off" class="tbn-num${auto ? ' is-auto' : ''}${st.bad.has(name) ? ' is-bad' : ''}" data-tbn-key="${name}" value="${escape(st.values[name] || '')}" placeholder="${/[12]$/.test(name) ? `#${name.slice(-1)}` : MANUAL[name] ? '직접' : '-'}" title="${escape(tip)}" aria-label="${escape(`${LABELS[baseOf(name)][0]}${/[12]$/.test(name) ? ` #${name.slice(-1)}` : ''}`)}">`;
        };
        const unit = LABELS[key][1] ? `<span class="tbn-unit">${escape(LABELS[key][1])}</span>` : '';
        return PAIRED[st.kind].includes(key) ? `<span class="tbn-pair">${input(`${key}1`)}<b>:</b>${input(`${key}2`)}</span>${unit}` : `${input(key)}${unit}`;
      }
      function paintGrid() {
        const hint = key => key === 'curve' || key === 'mode' ? '<small>Casing 온도로 계산</small>' : PAIRED[st.kind].includes(key) ? '<small>#1 : #2</small>' : '';
        q('[data-tbn-grid]').innerHTML = LAYOUT[st.kind].map(row => row.map(name => {
          const wide = name.endsWith('*'), key = name.replace('*', '');
          return `<div class="tbn-item${wide ? ' is-wide' : ''}"><span class="tbn-label">${escape(LABELS[key][0])}${hint(key)}</span><span class="tbn-ctl">${control(key)}</span></div>`;
        }).join('') + (row.length === 1 && !row[0].endsWith('*') ? '<div class="tbn-item is-empty" aria-hidden="true"></div>' : '')).join('');
      }
      function paintFoot() {
        const left = q('[data-tbn-left]');
        left.innerHTML = !record ? '' : st.confirmDelete
          ? `<span class="tbn-confirm">이 기록을 지울까요?</span><button type="button" class="tbn-danger" data-tbn-delete-yes>지우기</button><button type="button" data-tbn-delete-no>그대로 두기</button>`
          : '<button type="button" class="tbn-danger-quiet" data-tbn-delete>기록 지우기</button>';
        const error = q('[data-dlg-error]');
        error.hidden = !st.error; error.textContent = st.error;
        q('[data-tbn-save]').disabled = st.saving;
      }
      const setNote = (text, tone = '') => { st.note = text; st.tone = tone; if (live()) paintFill(); };
      /* 채운 값 넣기: 빈 칸 · DataPARC 칸은 새 값으로(값이 없으면 예전 DataPARC 값은 비움), 직접 넣은 칸(값 있고 DataPARC 표시 없음)은 그대로 */
      const manual = key => Boolean(String(st.values[key] || '').trim()) && !st.auto.has(key);
      function applyPart() {
        const part = parts.get(st.at.slice(0, 10)) || null;
        const { values, missing } = fillValues(st.kind, st.unit, st.at, part);
        let filled = 0;
        for (const key of FIELDS[st.kind]) {
          if (manual(key)) continue;
          if (Object.prototype.hasOwnProperty.call(values, key)) { st.values[key] = values[key]; st.auto.add(key); filled += 1; }
          else if (st.auto.has(key)) { st.values[key] = ''; st.auto.delete(key); }
        }
        return { filled, missing: missing.filter(key => !manual(key)) };
      }
      function doneNote(result) {
        const missingTags = [...new Set(result.missing.map(key => tagOf(st.kind, st.unit, key)))];
        const clock = `${st.at.slice(5, 10).replace('-', '/')} ${st.at.slice(11)}`;
        if (!result.filled) return [`${clock} 값이 없습니다${missingTags.length ? ` — 못 읽은 TAG ${missingTags.join(', ')}` : ''}`, 'warn'];
        return [`✓ ${clock} DataPARC 값으로 ${result.filled}칸 채움${missingTags.length ? ` · 값 없는 TAG ${missingTags.join(', ')}` : ''} — 확인하고 저장하세요`, missingTags.length ? 'warn' : 'done'];
      }
      async function fill() {
        if (st.busy || !validAt(st.at)) return;
        const date = st.at.slice(0, 10), tags = tagsFor(st.kind, st.unit), seq = ++st.fillSeq;
        const still = () => live() && seq === st.fillSeq;
        st.busy = true; setNote('저장된 값 확인 중…', 'busy');
        try {
          await readSaved(date, tags);
          if (!still()) return;
          let result = applyPart();
          paintGrid();
          if (result.missing.length) {
            const today = kstMinute().slice(0, 10), part = parts.get(date);
            const stale = date === today && String(part?.intervalEnd || '').slice(0, 16) < st.at;
            const started = Date.now();
            const payload = await request(OIS, { method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ requestType: 'startup_actual_minute', targetDate: date, tags, stepTags: [], forceRefresh: stale }) });
            let item = payload.item;
            if (!item?.id) throw new Error('요청 번호를 받지 못했습니다.');
            const active = () => item.status === 'pending' || item.status === 'processing';
            while (active() && Date.now() - started < WAIT_MS && still()) {
              const seconds = Math.round((Date.now() - started) / 1000);
              setNote(`${item.status === 'processing' ? 'DataPARC 조회 중' : '회사 PC 대기'} · ${seconds >= 60 ? `${Math.floor(seconds / 60)}분 ${String(seconds % 60).padStart(2, '0')}초` : `${seconds}초`} — 창을 닫아도 회사 PC는 계속 읽습니다`, 'busy');
              await waitMs(POLL_MS);
              try { item = (await request(`${OIS}?id=${encodeURIComponent(item.id)}&compact=1`)).item || item; }
              catch (error) { if (error.status === 401) throw error; } // 잠깐 끊긴 것은 다음 확인에서 다시
            }
            if (!still()) return;
            if (active()) { setNote('회사 PC가 15분 안에 읽지 못했습니다. 잠시 뒤 다시 눌러 주세요.', 'warn'); return; }
            if (item.status !== 'complete') { setNote(`DataPARC 값을 읽지 못했습니다: ${item.errorMessage || '실패'}`, 'error'); return; }
            await readSaved(date, tags);
            if (!still()) return;
            result = applyPart();
            paintGrid();
          }
          setNote(...doneNote(result));
        } catch (error) {
          if (still()) setNote(`값을 가져오지 못했습니다: ${error.message}`, 'error');
        } finally {
          if (live() && seq === st.fillSeq) { st.busy = false; paintFill(); }
        }
      }
      /* 종류·호기·시점을 바꾸면: 이미 읽은 날짜면 저장된 값으로 바로 다시 채우고(새 종류에 필요한 TAG는 서버에 저장된 값만 더 물어봄 — 회사 PC 요청 없음),
         아니면 DataPARC 칸을 비운다(다른 시점 값이 남지 않게) */
      async function softFill(seq) {
        const date = st.at.slice(0, 10), tags = tagsFor(st.kind, st.unit), seen = asked.get(date) || new Set();
        if (tags.some(tag => !seen.has(tag))) { try { await readSaved(date, tags); } catch (_) { /* 못 읽으면 있는 값으로 */ } }
        if (!live() || seq !== st.fillSeq) return;
        const result = applyPart();
        paintGrid();
        setNote(...doneNote(result));
      }
      function refill() {
        const seq = ++st.fillSeq; st.busy = false;
        for (const key of [...st.auto]) if (!FIELDS[st.kind].includes(key)) st.auto.delete(key);
        if (validAt(st.at) && asked.has(st.at.slice(0, 10))) {
          applyPart();
          void softFill(seq);
        } else {
          for (const key of [...st.auto]) { st.values[key] = ''; st.auto.delete(key); }
          setNote('');
        }
        paintPick(); paintGrid();
      }
      function validate() {
        st.bad.clear();
        const problems = [];
        if (!validAt(st.at)) { st.bad.add('at'); problems.push('시점(2021-01-01부터 지금까지, 분 단위)'); }
        for (const key of FIELDS[st.kind]) {
          if (choiceOf(key)) continue;
          const text = String(st.values[key] || '').trim();
          if (text && text !== '-' && !NUMBER.test(text.replace(/^\+/, ''))) {
            st.bad.add(key);
            problems.push(`${LABELS[baseOf(key)][0]}${/[12]$/.test(key) ? ` #${key.slice(-1)}` : ''}`);
          }
        }
        return problems;
      }
      const body = () => {
        const values = {};
        for (const key of FIELDS[st.kind]) { const text = String(st.values[key] || '').trim(); values[key] = text === '-' ? '' : text; }
        return { kind: st.kind, unit: st.unit, at: st.at, values, auto: FIELDS[st.kind].filter(key => st.auto.has(key) && values[key] !== '') };
      };
      async function save() {
        if (st.saving) return;
        const problems = validate();
        paintPick(); paintGrid();
        if (problems.length) { st.error = `확인해 주세요: ${problems.join(', ')} — 숫자 칸에는 숫자(뒤에 괄호 메모 하나, 예: 7.7(Aux. BLR))만 넣을 수 있습니다.`; paintFoot(); return; }
        st.saving = true; st.error = ''; paintFoot();
        try {
          const payload = record
            ? await request(`${API}?id=${record.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-ShiftLog-Client': 'desktop' }, body: JSON.stringify({ ...body(), expectedRevision: record.revision }) })
            : await request(API, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-ShiftLog-Client': 'desktop' }, body: JSON.stringify({ ...body(), requestId: st.requestId }) });
          const saved = payload.item;
          if (saved) { list.items = [...list.items.filter(item => item.id !== saved.id), saved].sort(byNewest); list.flashId = saved.id; }
          flash(`✓ ${saved ? `${saved.at.replace('T', ' ')} #${saved.unit} ${KIND_NAME[saved.kind]}` : ''} 기록을 ${record ? '고쳤' : '추가했'}습니다`);
          closeDialog();
          repaint();
          const row = panel.querySelector(`tr[data-tbn-id="${saved?.id}"]`);
          if (row) { row.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
          root.setTimeout(() => { list.flashId = 0; }, 2500); // 방금 저장한 줄 잠깐 표시
          void load(true);
        } catch (error) {
          if (!live()) return;
          st.saving = false;
          st.error = error.message;
          paintFoot();
        }
      }
      async function remove() {
        if (!record || st.saving) return;
        st.saving = true; st.error = ''; paintFoot();
        try {
          await request(`${API}?id=${record.id}&revision=${record.revision}`, { method: 'DELETE', headers: { 'X-ShiftLog-Client': 'desktop' } });
          list.items = list.items.filter(item => item.id !== record.id);
          flash(`${record.at.replace('T', ' ')} #${record.unit} ${KIND_NAME[record.kind]} 기록을 지웠습니다`);
          closeDialog();
          repaint();
          void load(true);
        } catch (error) {
          if (!live()) return;
          st.saving = false; st.confirmDelete = false; st.error = error.message;
          paintFoot();
        }
      }

      layer.addEventListener('click', event => {
        if (event.target === layer || event.target.closest('[data-dlg-close]')) { closeDialog(); return; }
        const kind = event.target.closest('[data-tbn-kind]');
        if (kind && kind.dataset.tbnKind !== st.kind) { st.kind = kind.dataset.tbnKind; refill(); return; }
        const unit = event.target.closest('[data-tbn-unit]');
        if (unit && Number(unit.dataset.tbnUnit) !== st.unit) { st.unit = Number(unit.dataset.tbnUnit); refill(); return; }
        if (event.target.closest('[data-tbn-now]')) { st.at = kstMinute(); q('[data-tbn-at]').value = st.at; refill(); return; }
        if (event.target.closest('[data-tbn-fill]')) { void fill(); return; }
        const choice = event.target.closest('[data-tbn-choice]');
        if (choice) {
          const key = choice.dataset.tbnChoice, value = choice.dataset.value;
          st.values[key] = st.values[key] === value ? '' : value; // 다시 누르면 비움
          st.auto.delete(key);
          paintGrid();
          layer.querySelector(`[data-tbn-choice="${key}"][data-value="${CSS.escape(value)}"]`)?.focus();
          return;
        }
        if (event.target.closest('[data-tbn-save]')) { void save(); return; }
        if (event.target.closest('[data-tbn-delete]')) { st.confirmDelete = true; paintFoot(); layer.querySelector('[data-tbn-delete-no]')?.focus(); return; }
        if (event.target.closest('[data-tbn-delete-no]')) { st.confirmDelete = false; paintFoot(); return; }
        if (event.target.closest('[data-tbn-delete-yes]')) void remove();
      });
      layer.addEventListener('input', event => {
        const input = event.target.closest('[data-tbn-key]');
        if (!input) return;
        const key = input.dataset.tbnKey;
        st.values[key] = input.value;
        if (st.auto.delete(key) || st.bad.delete(key)) { input.classList.remove('is-auto', 'is-bad'); input.title = `${tagOf(st.kind, st.unit, key) ? `TAG ${tagOf(st.kind, st.unit, key)}` : MANUAL[key] || '직접 입력'}`; }
      });
      layer.addEventListener('change', event => {
        if (!event.target.matches('[data-tbn-at]')) return;
        const value = event.target.value;
        if (value === st.at) return;
        st.at = value; st.bad.delete('at');
        refill();
      });
      paintPick(); paintGrid(); paintFoot();
      if (record && validAt(record.at)) setNote('DataPARC에서 채우기를 누르면 이 시점 값으로 다시 채웁니다(직접 넣은 칸은 그대로)');
      (record ? q('[data-tbn-save]') : q('[data-tbn-at]'))?.focus();
    }

    panel.addEventListener('click', event => {
      const add = event.target.closest('[data-tbn-add]');
      if (add) { openEditor({ returnFocus: add }); return; }
      const row = event.target.closest('tr[data-tbn-id].is-editable');
      if (row) {
        const item = list.items.find(entry => String(entry.id) === row.dataset.tbnId);
        if (item) openEditor({ record: item, returnFocus: row });
      }
    });
    panel.addEventListener('keydown', event => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      const row = event.target.closest?.('tr[data-tbn-id].is-editable');
      if (!row || event.target !== row) return;
      event.preventDefault();
      const item = list.items.find(entry => String(entry.id) === row.dataset.tbnId);
      if (item) openEditor({ record: item, returnFocus: row });
    });

    host.setRecords(Object.freeze({
      count: index => itemsOf(KINDS[index]).length,
      total: () => list.items.length,
      rowsHtml,
      matches: (index, query) => itemsOf(KINDS[index]).filter(item => rowText(item).includes(query)).length,
      text: index => itemsOf(KINDS[index]).map(rowText).join(' '),
      slotHtml,
      sourceNote: () => list.items.length ? ` · 추가 기록 ${list.items.length}건` : '',
      onTab: key => { if (key === 'records') void load(); }
    }));
    if (visible()) { host.renderTabs(); host.renderSteps(); }
    root.GSStartupTbnRecords.open = options => openEditor(options); // 확인용
  }

  root.GSStartupTbnRecords = { attach, calc };
  if (root.GSStartupProcedure?.host) attach(root.GSStartupProcedure.host); // 보기 모듈이 먼저 실행됐으면 지금 연결
})(typeof globalThis === 'object' ? globalThis : this);
