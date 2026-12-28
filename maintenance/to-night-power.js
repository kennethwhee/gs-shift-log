/* STRUCTURE V17 TO POWER RENDER CORE R3 START */
/* Pure Morning Meeting power-card renderer extracted from script.js.
 * No fetch, auth, storage, DB, workbook, Agent or Excel ownership lives here.
 * Reviewed original block SHA256 (LF-normalized): 8bd09c6e384e25e2afaa788a5d8a50c84a45cd51a325ee0293b67b34f7db3400
 */
(function installGSToNightPowerRenderCore(global){
  if(!global) return;
  const version='20260927-structure-v17-r3';
  if(global.GSToNightPowerRenderCore?.version===version) return;
  function renderDailyPower(input){
    if(!input||typeof input!=='object') throw new TypeError('TO power render input is required.');
    const {
      elements,
      hideValues,
      formatAmount,
      solarDailyGeneration,
      solarMonthlyCumulative,
      solarYearlyCumulative,
      generatorEcmsGen1,
      ismartReception,
      epowerTransmission
    }=input;
    if(!elements||typeof elements!=='object') throw new TypeError('TO power render elements are required.');
    if(typeof formatAmount!=='function') throw new TypeError('TO power formatAmount is required.');

        if (
          elements.solarDailyGeneration
        ) {
          elements.solarDailyGeneration.textContent =
            hideValues
              ? "-"
              : formatAmount(
                  solarDailyGeneration,
                  "kWh"
                );
        }


        if (
          elements.solarMonthlyCumulative
        ) {
          elements.solarMonthlyCumulative.textContent =
            hideValues
              ? "-"
              : formatAmount(
                  solarMonthlyCumulative,
                  "kWh"
                );
        }


        if (
          elements.solarYearlyCumulative
        ) {
          elements.solarYearlyCumulative.textContent =
            hideValues
              ? "-"
              : formatAmount(
                  solarYearlyCumulative,
                  "kWh"
                );
        }


        if (
          elements.generatorEcmsGen1
        ) {
          elements.generatorEcmsGen1.textContent =
            hideValues
              ? "-"
              : formatAmount(
                  generatorEcmsGen1,
                  "kWh"
                );
        }


        if (
          elements.ismartReception
        ) {
          elements.ismartReception.textContent =
            hideValues
              ? "-"
              : formatAmount(
                  ismartReception,
                  "kWh"
                );
        }


        if (
          elements.epowerTransmission
        ) {
          elements.epowerTransmission.textContent =
            hideValues
              ? "-"
              : formatAmount(
                  epowerTransmission,
                  "kWh"
                );
        }
  }
  const api=Object.freeze({version,renderDailyPower,reviewedBlockSha256:'8bd09c6e384e25e2afaa788a5d8a50c84a45cd51a325ee0293b67b34f7db3400'});
  Object.defineProperty(global,'GSToNightPowerRenderCore',{configurable:true,enumerable:false,writable:false,value:api});
})(typeof window!=='undefined'?window:globalThis);
/* STRUCTURE V17 TO POWER RENDER CORE R3 END */

/* Night TO power entry + read-only morning-meeting provider. No Excel/Agent call.
 * R5: keep the last confirmed date/session-scoped manual record through legacy
 * synchronization, background refresh and transient errors. Never POST from sync.
 * Server-derived solar month/year cumulative values follow TO daily solar input and
 * are read-only overlays for Morning Meeting / final workbook output.
 */
(function (root) {
  'use strict';
  const FIELDS = Object.freeze([
    ['generatorEcmsGen1', '발전량', 'GeneratorEcmsGen1'],
    ['ismartReception', '수전량', 'IsmartReception'],
    ['epowerTransmission', '송전량', 'EpowerTransmission'],
    ['solarDailyGeneration', '태양광 발전량', 'SolarGeneration']
  ]);
  // TO_NIGHT_POWER_EXCEL_ORDER_V1_R3
  // Excel top-to-bottom source order: solar -> generation -> reception -> transmission.
  const FORM_FIELDS = Object.freeze([
    FIELDS.find(([key]) => key === 'solarDailyGeneration'),
    FIELDS.find(([key]) => key === 'generatorEcmsGen1'),
    FIELDS.find(([key]) => key === 'ismartReception'),
    FIELDS.find(([key]) => key === 'epowerTransmission')
  ]);
  const API = '/api/to-night-power', PREFIX = 'efficiencyMorningMeetingAutoDaily';
  const dateValid = value => typeof value === 'string' && /^20\d{2}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value + 'T00:00:00Z')) && new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value;
  const validNumber = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1e12;
  const validCumulative = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 366e12;
  const enteredCount = values => FIELDS.filter(([key]) => validNumber(values?.[key])).length;
  const inputHelp = '단위 kWh · 수전량을 몰라도 빈칸으로 저장할 수 있습니다. 실제 0일 때만 0을 입력하세요. 저장된 숫자를 지우고 저장하면 미입력으로 변경됩니다.';
  function parseInput(value) {
    const text = String(value ?? '').trim();
    if (!text) return null;
    if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(text)) {
      throw new Error('0 이상의 숫자를 입력해 주세요. 쉼표는 천 단위로만 사용할 수 있습니다.');
    }
    const number = Number(text.replaceAll(',', ''));
    if (!validNumber(number)) throw new Error('입력 가능한 숫자 범위를 확인해 주세요.');
    return number;
  }
  // POWER_INPUT_CHECK_V1 (2026-12-25): 9/25~12/24 91일 동안 송전량은 발전량의 74~88%였다.
  // 벗어난 이틀(10/2 발전 40,592,584 · 12/14 송전 346,697)은 자릿수를 잘못 넣은 것으로 보인다. 막지 않고 묻기만 한다.
  function powerWarning(values) {
    const made = values?.generatorEcmsGen1, sent = values?.epowerTransmission;
    if (validNumber(made) && made > 0 && made < 20000) return `발전량이 ${made.toLocaleString('ko-KR')} kWh입니다. MWh로 적지 않았는지 확인해 주세요.`;
    if (!validNumber(made) || !validNumber(sent) || made === 0) return '';
    const percent = Math.round(sent / made * 1000) / 10;
    return percent >= 60 && percent <= 95 ? '' : `송전량이 발전량의 ${percent}%입니다(보통 74~88%).`;
  }
  function normalizePayload(payload, date) {
    if (!dateValid(date) || payload?.ok !== true || payload.targetDate !== date ||
        payload.shift !== 'NS' || payload.role !== 'TO' || payload.unit !== 'kWh' ||
        typeof payload.canEdit !== 'boolean' || !Object.hasOwn(payload, 'item')) {
      throw new Error('전력 응답의 날짜·근무·단위를 확인하지 못했습니다.');
    }
    const duty = payload.sourceLog;
    if (duty !== null && (!duty || typeof duty.id !== 'string' || !duty.id || !Number.isSafeInteger(duty.revision) || duty.revision < 1)) {
      throw new Error('전력 입력 권한 정보를 확인하지 못했습니다.');
    }
    if (payload.canEdit && !duty) throw new Error('전력 입력 담당자를 확인하지 못했습니다.');
    if (Object.hasOwn(payload, 'capabilities') && (!payload.capabilities ||
        typeof payload.capabilities !== 'object' || Array.isArray(payload.capabilities) ||
        typeof payload.capabilities.partialValues !== 'boolean' || typeof payload.capabilities.clearFields !== 'boolean')) {
      throw new Error('전력 저장 기능 정보를 확인하지 못했습니다. 새로고침 후 다시 시도해 주세요.');
    }
    const item = payload.item;
    if (item !== null && (!item || item.targetDate !== date || item.shift !== 'NS' || item.role !== 'TO' || item.unit !== 'kWh' ||
        !Number.isSafeInteger(item.revision) || item.revision < 1 || !item.values || Array.isArray(item.values) ||
        FIELDS.some(([key]) => !Object.hasOwn(item.values, key) || (item.values[key] !== null && !validNumber(item.values[key]))) ||
        enteredCount(item.values) === 0)) {
      throw new Error('저장된 전력 자료를 확인하지 못했습니다.');
    }
    const solarCumulative = payload.solarCumulative;
    if (item === null) {
      if (solarCumulative !== null) throw new Error('저장되지 않은 날짜에 태양광 누적값이 포함되어 있습니다.');
    } else if (!solarCumulative || typeof solarCumulative !== 'object' || Array.isArray(solarCumulative) ||
        !Object.hasOwn(solarCumulative, 'monthly') || !Object.hasOwn(solarCumulative, 'yearly') ||
        (solarCumulative.monthly !== null && !validCumulative(solarCumulative.monthly)) ||
        (solarCumulative.yearly !== null && !validCumulative(solarCumulative.yearly))) {
      throw new Error('태양광 누적 자료를 확인하지 못했습니다.');
    }
    if (item && item.values.solarDailyGeneration === null &&
        (solarCumulative.monthly !== null || solarCumulative.yearly !== null)) {
      throw new Error('태양광 발전량 미입력 날짜의 누적 자료를 확인하지 못했습니다.');
    }
    return {...payload,
      item: item === null ? null : {...item, values: Object.fromEntries(FIELDS.map(([key]) => [key, item.values[key]]))},
      solarCumulative: item === null ? null : {monthly: solarCumulative.monthly, yearly: solarCumulative.yearly}};
  }
  function acceptRefresh(previous, incoming, date) {
    const next = normalizePayload(incoming, date);
    if (!previous?.item) return next;
    const prior = normalizePayload(previous, date);
    // This feature has no delete endpoint: a missing row or an older revision is
    // not an instruction to erase a previously confirmed manual record.
    if (!next.item) throw new Error('저장된 TO 전력 자료가 재조회 응답에서 누락되었습니다. 마지막 저장값을 유지합니다.');
    if (next.item.revision < prior.item.revision) throw new Error('이전 버전의 TO 전력 응답입니다. 마지막 저장값을 유지합니다.');
    if (next.item.revision === prior.item.revision && FIELDS.some(([key]) => next.item.values[key] !== prior.item.values[key])) {
      throw new Error('TO 전력 저장 버전과 값이 일치하지 않습니다. 마지막 저장값을 유지합니다.');
    }
    return next;
  }
  function mergeValues(dailyData, payload, date, suppressed = false) {
    const source = dailyData && typeof dailyData === 'object' ? {...dailyData} : {};
    if (suppressed || !payload?.item) return source;
    const result = normalizePayload(payload, date);
    return {...source, ...result.item.values,
      powerGeneration: result.item.values.generatorEcmsGen1,
      electricityReceived: result.item.values.ismartReception,
      electricityTransmitted: result.item.values.epowerTransmission,
      solarDaily: result.item.values.solarDailyGeneration,
      ...(result.item.values.solarDailyGeneration === null
        ? {solarMonthlyCumulative: null, solarYearlyCumulative: null, solarCumulative: null}
        : {
          ...(validCumulative(result.solarCumulative?.monthly) ? {solarMonthlyCumulative: result.solarCumulative.monthly} : {}),
          ...(validCumulative(result.solarCumulative?.yearly) ? {solarYearlyCumulative: result.solarCumulative.yearly} : {})
        })};
  }
  /* SOLAR_MISSING_DAYS_V1 (2026-12-29)
   * 태양광 누적은 앞의 확정 누적에 하루하루를 더해 만든다. 중간에 비어 있는 날이 있으면 '-'가 되는데,
   * 까닭이 보이지 않아 오늘 값을 넣고도 왜 없는지 알 수 없었다. 비어 있는 날짜를 카드에 적어 준다.
   * 기준이 되는 누적이 아예 없는 옛 날짜(한 달 넘게 빠짐)는 알려 줘도 채울 수 없어 표시하지 않는다. */
  function solarMissingNote(payload, kind) {
    const list = payload?.solarMissing?.[kind];
    const days = validNumber(payload?.item?.values?.solarDailyGeneration) && !validCumulative(payload.solarCumulative?.[kind]) && Array.isArray(list)
      ? list.filter(dateValid) : [];
    if (!days.length || days.length > 31) return null;
    const short = date => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
    return {text: days.length === 1 ? `${short(days[0])} 미입력` : `${short(days[0])} 등 ${days.length}일 미입력`,
      title: `${days.slice(0, 10).map(short).join(', ')} 태양광 발전량이 비어 있어 누적을 이어 세지 못했습니다. ` +
        `업무일지에서 그 날짜의 야간(N/S)을 열고 TO 전력 입력에 넣으면 바로 나옵니다.`};
  }
  if (typeof module === 'object' && module.exports) module.exports = {FIELDS, dateValid, parseInput, powerWarning, normalizePayload, acceptRefresh, mergeValues, solarMissingNote};
  if (!root?.document || root.toNightPower) return;
  const doc = root.document, cache = new Map(), pending = new Map();
  let session = '', generation = 0, selectionStamp = '', uiQueued = false, meetingQueued = false;
  let meetingSelectionStamp = '';
  let dialog = null, form = null, message = null, modalState = null, busy = false;
  const byId = id => doc.getElementById(id);
  const setText = (element, value) => { if (element && element.textContent !== value) element.textContent = value; };
  const setHidden = (element, value) => { if (element && element.hidden !== value) element.hidden = value; };
  const prettyDate = date => date.replaceAll('-', '.');
  function authHeaders() {
    const headers = new Headers(typeof root.getShiftLogAuthHeaders === 'function' ? root.getShiftLogAuthHeaders() : {});
    if (!headers.get('Authorization') && typeof getShiftLogSessionToken === 'function') {
      const token = getShiftLogSessionToken();
      if (token) headers.set('Authorization', 'Bearer ' + token);
    }
    headers.set('Accept', 'application/json');
    return headers;
  }
  function checkSession() {
    const current = authHeaders().get('Authorization') || '';
    if (current !== session) {
      for (const request of pending.values()) request.controller.abort();
      cache.clear(); pending.clear(); generation++; session = current; selectionStamp = ''; meetingSelectionStamp = '';
      if (dialog?.open) { dialog.close(); form.reset(); modalState = null; }
      for (const button of doc.querySelectorAll('[data-to-night-power-button]')) setHidden(button, true);
    }
    return current;
  }
  function selectedDuty() {
    try {
      if (typeof appState === 'undefined') return {date: '', shift: ''};
      const date = typeof formatInputDate === 'function' ? formatInputDate(appState.selectedDate) : '';
      const shift = String(appState.selectedShift || '');
      const logs = (Array.isArray(appState.logs) ? appState.logs : []).filter(log =>
        log.date === date && log.shift === 'NS' && String(log.role || '').toUpperCase() === 'TO');
      const stamp = logs.map(log => [log.id, log.revision, log.authorId, log.updatedAt].join(':')).sort().join('|');
      return {date, shift, stamp};
    } catch { return {date: '', shift: ''}; }
  }
  function targetDate() {
    const panelDate = byId('efficiencyMorningMeetingWaterPanel')?.dataset.morningMeetingAutoBaseDate;
    if (dateValid(panelDate)) return panelDate;
    const selected = root.morningMeetingClosedCofiring?.targetDate?.();
    if (dateValid(selected)) return selected;
    return '';
  }
  function blocked(date) {
    return root.isMorningMeetingSelectedDateResetActive?.(date) === true ||
      root.morningMeetingQuerySources?.resetState?.(date)?.active === true;
  }
  async function request(date, options = {}) {
    const headers = authHeaders();
    if (!headers.get('Authorization')) throw new Error('로그인 상태를 확인해 주세요.');
    const controller = options.controller || new AbortController();
    const timer = root.setTimeout(() => controller.abort(), 15000);
    try {
      if (options.body) headers.set('Content-Type', 'application/json');
      const response = await root.fetch(API + (options.body ? '' : '?date=' + encodeURIComponent(date)), {
        method: options.body ? 'POST' : 'GET', headers, credentials: 'same-origin', cache: 'no-store',
        signal: controller.signal, ...(options.body ? {body: JSON.stringify(options.body)} : {})
      });
      const raw = await response.text();
      if (raw.length > 100000) throw new Error('전력 서버 응답이 너무 큽니다.');
      let data;
      try { data = JSON.parse(raw); } catch { throw new Error('전력 서버 응답을 읽지 못했습니다.'); }
      if (!response.ok || data.ok === false) {
        const error = new Error(data.message || '전력 자료 조회·저장에 실패했습니다.');
        error.status = response.status; throw error;
      }
      return normalizePayload(data, date);
    } catch (error) {
      if (error.name === 'AbortError') throw new Error('전력 요청 시간이 초과되었거나 취소되었습니다. 다시 시도해 주세요.');
      throw error;
    } finally { root.clearTimeout(timer); }
  }
  function load(date, force = false) {
    checkSession();
    if (!dateValid(date) || !session) return Promise.reject(new Error('날짜 또는 로그인 상태를 확인해 주세요.'));
    if (pending.has(date)) return pending.get(date).promise;
    const entry = cache.get(date);
    if (!force && entry?.status === 'ready' && Date.now() - entry.at < 30000) return Promise.resolve(entry.payload);
    const ownGeneration = generation, ownSession = session, controller = new AbortController();
    const previous = entry?.payload?.item ? entry.payload : null;
    cache.set(date, {status: 'loading', ...(previous ? {payload: previous, at: entry.at} : {})});
    queueUI();
    const job = {controller, promise: null};
    job.promise = request(date, {controller}).then(payload => {
      checkSession();
      if (generation !== ownGeneration || session !== ownSession || pending.get(date) !== job) {
        throw new Error('로그인 또는 조회 상태가 변경되었습니다.');
      }
      const accepted = acceptRefresh(previous, payload, date);
      cache.set(date, {status: 'ready', payload: accepted, at: Date.now()});
      return accepted;
    }).catch(error => {
      if (generation === ownGeneration && pending.get(date) === job) {
        // Never retain protected values after the server rejects authentication.
        const retain = previous && error.status !== 401 && error.status !== 403;
        cache.set(date, {status: 'error', error: error.message,
          ...(retain ? {payload: previous, at: entry.at} : {})});
      }
      throw error;
    }).finally(() => {
      if (pending.get(date) === job) pending.delete(date);
      queueUI(); redrawMeeting();
    });
    pending.set(date, job);
    return job.promise;
  }
  function queueUI() {
    if (uiQueued) return;
    uiQueued = true; queueMicrotask(() => { uiQueued = false; syncCard(); });
  }
  function paintInputButton(button, entry, eligible) {
    // TO_POWER_DUTY_VISIBLE_V1: availability and saved status are independent
    // of edit permission. An unsuccessful read must leave an explicit retry.
    const ready = eligible && entry?.status === 'ready';
    const checking = eligible && (!entry || entry.status === 'loading');
    const failed = eligible && entry?.status === 'error';
    const payload = eligible ? entry?.payload : null;
    const editable = ready && entry.payload?.canEdit === true;
    const readOnly = payload?.canEdit === false;
    const count = enteredCount(payload?.item?.values);
    const complete = count === FIELDS.length;
    const savedStatus = complete ? '✓ 입력 완료' : `일부 입력 ${count}/4`;
    setHidden(button, !eligible);
    button.disabled = checking;
    button.classList.toggle('is-readonly', readOnly);
    button.classList.toggle('is-pending', Boolean(payload) && !complete);
    button.classList.toggle('is-complete', complete);
    button.classList.toggle('is-checking', checking);
    button.classList.toggle('is-error', failed);
    if (checking) button.setAttribute('aria-busy', 'true');
    else button.removeAttribute('aria-busy');
    if (failed) {
      setText(button, count > 0
        ? `마지막 저장 · ${savedStatus} · 확인 실패 · 재시도`
        : '전력 확인 실패 · 재시도');
      button.title = (entry.error || '전력 저장자료를 확인하지 못했습니다.') + (count > 0
        ? ' 마지막 확인된 저장값입니다. 클릭하여 권한과 최신 저장자료를 다시 확인해 주세요.'
        : ' 클릭하여 권한과 저장자료를 다시 확인해 주세요.');
    } else if (checking && count > 0) {
      setText(button, `마지막 저장 · ${savedStatus} · 확인 중…`);
      button.title = '마지막 확인된 저장값입니다. 권한과 최신 전력 입력 여부를 다시 확인하고 있습니다.';
    } else if (checking) {
      setText(button, '확인 중…');
      button.title = '저장된 전력 입력 여부를 확인하고 있습니다.';
    } else if (complete) {
      setText(button, '✓ 입력 완료');
      button.title = editable
        ? '전력 입력 완료 · 클릭하여 저장값 확인/수정'
        : 'TO 전력 입력 완료 · 클릭하여 저장값 확인 (읽기 전용)';
    } else if (count > 0) {
      setText(button, `일부 입력 ${count}/4`);
      button.title = editable
        ? `전력 ${count}/4개 항목 저장 · 클릭하여 미입력 항목 추가`
        : `TO 전력 ${count}/4개 항목 저장 · 클릭하여 저장값 확인 (읽기 전용)`;
    } else if (ready && readOnly) {
      setText(button, '전력 미입력');
      button.title = 'TO 전력 입력 대기 중 · 클릭하여 확인 (읽기 전용)';
    } else if (ready) {
      setText(button, '전력 입력');
      button.title = 'N/S TO 전력 실적 입력 (kWh)';
    }
  }
  function syncCard() {
    checkSession();
    const selected = selectedDuty();
    const stamp = [session, selected.date, selected.shift, selected.stamp].join('||');
    const changed = stamp !== selectionStamp;
    selectionStamp = stamp;
    const eligible = selected.shift === 'NS' && dateValid(selected.date) && Boolean(session);
    if (changed && eligible) void load(selected.date, true).catch(() => {});
    const entry = cache.get(selected.date);
    for (const card of doc.querySelectorAll('#shiftMemberGrid .shift-member-card')) {
      if (String(card.dataset.role || '').toUpperCase() !== 'TO') continue;
      let button = card.querySelector('[data-to-night-power-button]');
      if (!button) {
        button = doc.createElement('button'); button.type = 'button'; button.textContent = '전력 입력';
        button.className = 'to-night-power-button'; button.dataset.toNightPowerButton = 'true'; button.hidden = true;
        button.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); void openDialog(); });
        button.addEventListener('keydown', event => { event.stopPropagation(); });
        card.classList.add('has-to-night-power'); card.appendChild(button);
      }
      paintInputButton(button, entry, eligible);
    }
  }
  function say(text, error = false) {
    setText(message, text); message?.classList.toggle('is-error', error);
  }
  function setBusy(value) {
    busy = value;
    if (!form) return;
    for (const input of form.querySelectorAll('input, button')) input.disabled = value;
    setText(byId('toNightPowerSave'), value ? '처리 중…' : '저장');
  }
  function makeDialog() {
    if (dialog) return;
    dialog = doc.createElement('dialog'); dialog.id = 'toNightPowerDialog'; dialog.className = 'to-night-power-dialog';
    dialog.setAttribute('aria-labelledby', 'toNightPowerTitle');
    dialog.innerHTML = `<form novalidate>
      <header><div><span class="to-night-power-eyebrow">N/S · TO</span><h2 id="toNightPowerTitle">전력 실적 입력</h2></div>
        <button type="button" data-close aria-label="입력창 닫기" class="to-night-power-close">×</button></header>
      <div class="to-night-power-date"><span>실적 기준일</span><strong id="toNightPowerDate"></strong></div>
      <p class="to-night-power-help">${inputHelp}</p>
      <div class="to-night-power-fields">${FORM_FIELDS.map(([key, label]) => `<label for="toNightPower-${key}">${label}
        <span class="to-night-power-input"><input id="toNightPower-${key}" name="${key}" type="text" inputmode="decimal"
          autocomplete="off" maxlength="32" placeholder="미입력" aria-describedby="toNightPowerMessage"><span>kWh</span></span></label>`).join('')}</div>
      <p id="toNightPowerMessage" class="to-night-power-message" role="status" aria-live="polite"></p>
      <footer><button type="button" id="toNightPowerReload">저장자료 다시 불러오기</button>
        <div><button type="button" data-close>취소</button><button type="submit" id="toNightPowerSave">저장</button></div></footer>
    </form>`;
    form = dialog.querySelector('form'); doc.body.appendChild(dialog); message = byId('toNightPowerMessage');
    for (const button of dialog.querySelectorAll('[data-close]')) button.addEventListener('click', closeDialog);
    dialog.addEventListener('cancel', event => { event.preventDefault(); closeDialog(); });
    form.addEventListener('submit', event => { event.preventDefault(); void save(); });
    form.addEventListener('input', event => event.target.removeAttribute('aria-invalid'));
    byId('toNightPowerReload').addEventListener('click', () => {
      if (busy) return;
      if (root.confirm('현재 입력 중인 값은 저장되지 않고 서버의 저장값으로 바뀝니다. 다시 불러오시겠습니까?')) void fillDialog();
    });
  }
  function closeDialog() {
    if (busy) return;
    if (modalState && isDirty() && !root.confirm('저장하지 않은 전력 입력값을 닫으시겠습니까?')) return;
    dialog.close(); modalState = null; form.reset();
  }
  function isDirty() {
    if (!modalState?.baseline) return false;
    return FORM_FIELDS.some(([key]) => form.elements.namedItem(key).value !== modalState.baseline[key]);
  }
  async function openDialog() {
    checkSession(); const selected = selectedDuty();
    if (selected.shift !== 'NS' || !dateValid(selected.date)) return;
    makeDialog(); if (dialog.open) return;
    modalState = {date: selected.date, session, payload: null, baseline: null}; form.reset();
    setText(byId('toNightPowerDate'), prettyDate(selected.date)); dialog.showModal();
    await fillDialog();
  }
  async function fillDialog() {
    const state = modalState;
    if (!state || busy) return;
    // TO_POWER_READONLY_CLEAN_VIEW_V2
    const reloadButton = Array.from(dialog.querySelectorAll('button')).find(button =>
      /저장자료.*불러오기/.test(String(button.textContent || '').replace(/\s+/g, ' ').trim())
    );
    if (reloadButton) reloadButton.hidden = true;
    setBusy(true); say('저장자료와 전력 입력 권한을 확인하고 있습니다.');
    try {
      const payload = await load(state.date, true);
      if (state !== modalState || state.session !== checkSession()) return;
      state.payload = payload; state.baseline = {};
      const editable = payload.canEdit === true;
      setText(byId('toNightPowerTitle'), editable ? '전력 실적 입력' : '전력 실적 확인');
      setText(dialog.querySelector('.to-night-power-help'), editable
        ? inputHelp
        : '읽기 전용 · N/S 전력 실적은 TO·BCO1·BCO2·TGO 보직에서 입력할 수 있습니다.');
      for (const [key] of FORM_FIELDS) {
        const input = form.elements.namedItem(key);
        const value = String(payload.item?.values[key] ?? '');
        input.value = value;
        input.readOnly = !editable;
        if (editable) input.removeAttribute('aria-readonly');
        else input.setAttribute('aria-readonly', 'true');
        input.removeAttribute('aria-invalid');
        state.baseline[key] = value;
      }
      say(payload.item
        ? editable
          ? `저장자료를 불러왔습니다. 입력자: ${payload.item.updatedBy || '담당자'}`
          : `저장자료를 읽기 전용으로 불러왔습니다. 입력자: ${payload.item.updatedBy || '담당자'}`
        : editable
          ? '확인된 항목을 하나 이상 입력해 주세요. 미확인 값은 빈칸으로, 실제 사용량이 없으면 0으로 입력해 주세요.'
          : '저장된 전력 자료가 없습니다. 담당자 입력 대기 중입니다.');
    } catch (error) { if (state === modalState) { state.payload = null; say(error.message, true); } }
    finally {
      setBusy(false);
      if (state === modalState) {
        const canEdit = state.payload?.canEdit === true;
        const saveButton = byId('toNightPowerSave');
        if (saveButton) { saveButton.hidden = !canEdit; saveButton.disabled = !canEdit; }
        if (reloadButton) reloadButton.hidden = !canEdit;
        const footerClose = dialog.querySelector('footer [data-close]');
        if (footerClose) setText(footerClose, canEdit ? '취소' : '닫기');
        if (canEdit) form.elements.namedItem(FORM_FIELDS[0][0]).focus();
      }
    }
  }
  async function save() {
    if (busy || !modalState?.payload?.canEdit) return;
    const state = modalState;
    if (state.session !== checkSession()) return;
    const selected = selectedDuty();
    if (selected.shift !== 'NS' || selected.date !== state.date) { say('선택한 근무가 바뀌었습니다. 입력창을 닫고 해당 N/S 카드에서 다시 열어 주세요.', true); return; }
    const values = {};
    for (const [key, label] of FORM_FIELDS) {
      const input = form.elements.namedItem(key);
      try { values[key] = parseInput(input.value); }
      catch (error) { input.setAttribute('aria-invalid', 'true'); input.focus(); say(`${label}: ${error.message}`, true); return; }
    }
    if (enteredCount(values) === 0) {
      say('확인된 항목을 하나 이상 입력해 주세요. 빈칸만으로는 저장할 수 없습니다.', true);
      form.elements.namedItem(FORM_FIELDS[0][0]).focus();
      return;
    }
    // Only an explicit edit from a loaded number (including 0) to blank clears a
    // saved value. Unknown blanks retain the partial-save V1 request contract.
    const clearFields = FORM_FIELDS.filter(([key]) => values[key] === null &&
      validNumber(state.payload.item?.values[key])).map(([key]) => key);
    if (clearFields.length && state.payload.capabilities?.clearFields !== true) {
      say('저장된 숫자를 미입력으로 바꾸는 기능이 아직 서버에 반영되지 않았습니다. 현재 입력값은 유지됩니다. 웹 배포 완료 후 새로고침하고 다시 입력해 주세요.', true);
      return;
    }
    const warning = powerWarning(values);
    if (warning && typeof root.confirm === 'function' &&
        !root.confirm(`${warning}\n숫자의 자릿수를 확인해 주세요. 그대로 저장할까요?`)) {
      say('저장하지 않았습니다. 숫자를 확인한 뒤 다시 저장해 주세요.', true);
      form.elements.namedItem('generatorEcmsGen1').focus();
      return;
    }
    setBusy(true); say('저장하고 있습니다.');
    try {
      const payload = await request(state.date, {body: {targetDate: state.date, shift: 'NS', role: 'TO', values,
        ...(clearFields.length ? {clearFields} : {}),
        expectedRevision: state.payload.item?.revision || 0, sourceLogId: state.payload.sourceLog.id,
        sourceLogRevision: state.payload.sourceLog.revision}});
      if (state !== modalState || state.session !== checkSession()) return;
      // A prior GET must never overwrite a successful save.
      pending.get(state.date)?.controller.abort(); pending.delete(state.date);
      cache.set(state.date, {status: 'ready', payload, at: Date.now()});
      dialog.close(); modalState = null; form.reset(); queueUI(); redrawMeeting();
    } catch (error) {
      if (state === modalState) {
        say(error.message + ' 현재 입력값은 그대로 유지됩니다.', true);
        if (error.status === 403 || error.status === 409) {
          state.payload.canEdit = false;
          const previous = cache.get(state.date);
          cache.set(state.date, {status: 'error', error: error.message,
            ...(previous?.payload?.item ? {payload: previous.payload, at: previous.at} : {})});
          queueUI(); redrawMeeting();
        }
      }
    } finally {
      setBusy(false);
      if (state === modalState) byId('toNightPowerSave').disabled = !state.payload?.canEdit;
    }
  }
  function redrawMeeting() {
    if (meetingQueued) return;
    meetingQueued = true;
    queueMicrotask(() => {
      meetingQueued = false;
      const date = targetDate();
      if ((!dateValid(date) || !blocked(date)) && typeof root.renderEfficiencyMorningMeetingSteamStatus === 'function') {
        root.renderEfficiencyMorningMeetingSteamStatus();
      }
      renderMeeting();
    });
  }
  function renderSolarCumulative(payload) {
    const cumulative = payload?.solarCumulative;
    for (const [key, suffix] of [['monthly', 'Monthly'], ['yearly', 'Yearly']]) {
      const value = cumulative?.[key];
      const element = byId('efficiencyMorningMeetingAutoSolar' + suffix + 'Cumulative');
      setText(element,
        validCumulative(value) ? value.toLocaleString('ko-KR', {maximumFractionDigits: 6}) + ' kWh' : '-');
      if (!validCumulative(value) && element?.dataset) {
        delete element.dataset.rawValue;
        delete element.dataset.morningCardOverride;
      }
    }
  }
  const SOLAR_CHIP = 'to-solar-missing-chip';
  function renderSolarMissing() {
    const date = targetDate(), payload = session && dateValid(date) && !blocked(date) ? cache.get(date)?.payload : null;
    for (const [kind, suffix] of [['monthly', 'Monthly'], ['yearly', 'Yearly']]) {
      const value = byId('efficiencyMorningMeetingAutoSolar' + suffix + 'Cumulative'), row = value?.parentElement;
      if (!row) continue;
      const note = solarMissingNote(payload, kind);
      let chip = Array.from(row.children).find(child => child.classList.contains(SOLAR_CHIP));
      if (!note) { if (chip && !chip.hidden) chip.hidden = true; continue; }
      if (!byId(SOLAR_CHIP + '-style')) {
        const style = doc.createElement('style');
        style.id = SOLAR_CHIP + '-style';
        // 증기 카드의 '새벽 4시쯤 올라옴'과 같은 모양. 누적을 카드에서 직접 고쳐 넣은 날은 숨긴다.
        style.textContent = `.${SOLAR_CHIP}{flex:0 0 auto;margin-left:auto;margin-right:6px;padding:1px 6px;border-radius:9px;background:#fef3c7;color:#a16207;` +
          `font-size:9px;font-style:normal;font-weight:800;line-height:1.5;white-space:nowrap;}` +
          `.${SOLAR_CHIP}[hidden],.${SOLAR_CHIP}:has(+ [data-morning-card-override="true"]){display:none;}`;
        doc.head.appendChild(style);
      }
      if (!chip) {
        chip = doc.createElement('em');
        chip.className = SOLAR_CHIP;
        row.insertBefore(chip, value);
      }
      if (chip.hidden) chip.hidden = false;
      if (chip.title !== note.title) chip.title = note.title;
      setText(chip, note.text);
    }
  }
  function renderDailyValues(payload) {
    for (const [key, , suffix] of FIELDS) {
      const value = payload.item.values[key], element = byId(PREFIX + suffix);
      setText(element, validNumber(value) ? value.toLocaleString('ko-KR', {maximumFractionDigits: 6}) + ' kWh' : '-');
      if (value === null && element?.dataset) {
        delete element.dataset.rawValue;
        delete element.dataset.morningCardOverride;
      }
    }
  }
  function renderMeeting() {
    drawMeeting();
    renderSolarMissing();
  }
  function drawMeeting() {
    checkSession();
    const card = byId(PREFIX + 'PowerCard'), date = targetDate();
    if (!card || !dateValid(date)) return;
    const status = byId(PREFIX + 'PowerStatus');
    const badge = (text, state) => {
      setText(status, text);
      for (const value of ['loading', 'complete', 'error']) status?.classList.toggle('is-' + value, state === value);
    };

    const hasVisibleD1Values = () =>
      [...FIELDS.map(([, , suffix]) => PREFIX + suffix),
        'efficiencyMorningMeetingAutoSolarMonthlyCumulative',
        'efficiencyMorningMeetingAutoSolarYearlyCumulative'].some(id => {
        const text = String(byId(id)?.textContent || '').trim();
        return text !== '' && text !== '-' && /\d/.test(text);
      });
    const visibleDailyCount = () => FIELDS.filter(([, , suffix]) => {
      const text = String(byId(PREFIX + suffix)?.textContent || '').trim();
      return text !== '' && text !== '-' && /\d/.test(text);
    }).length;
    const savedBadge = label => {
      const count = visibleDailyCount();
      badge(count > 0 && count < FIELDS.length ? `${label} · 일부 입력 ${count}/4` : label,
        count === FIELDS.length ? 'complete' : 'idle');
    };

    const clearVisiblePowerValues = () => {
      for (const id of [...FIELDS.map(([, , suffix]) => PREFIX + suffix),
        'efficiencyMorningMeetingAutoSolarMonthlyCumulative', 'efficiencyMorningMeetingAutoSolarYearlyCumulative']) {
        const element = byId(id);
        setText(element, '-');
        if (element?.dataset) {
          delete element.dataset.rawValue;
          delete element.dataset.morningCardOverride;
        }
      }
    };

    // MORNING_POWER_DATE_SYNC_V1: the header is relabelled by the common date
    // renderer, so retain the date that actually owns the six displayed values.
    // Strict same-date D1 fallback renders also stamp this card.
    const displayedDate = card.dataset.toPowerDate ||
      String(byId(PREFIX + 'PowerDate')?.textContent || '').match(/20\d{2}-\d{2}-\d{2}/)?.[0];
    if (displayedDate !== date) clearVisiblePowerValues();
    card.dataset.toPowerDate = date;

    if (blocked(date)) {
      meetingSelectionStamp = '';
      clearVisiblePowerValues();
      setText(byId(PREFIX + 'PowerDate'), date);
      badge('조회 대기', 'idle');
      card.title = date + ' 자료삭제 상태 · TO 원본 입력은 유지됩니다.';
      return;
    }

    // Reading a saved TO row is independent of OIS/Excel collection. Fetch once
    // per visible meeting selection, sharing pending work with the TO input UI.
    // Same-date confirmed/D1 values stay visible while that read is in flight.
    const view = byId('efficiencyMorningMeetingView');
    const visible = !view || (!view.hidden && view.getClientRects().length > 0);
    const stamp = [session, date].join('||');
    if (session && visible && stamp !== meetingSelectionStamp) {
      meetingSelectionStamp = stamp;
      void load(date, true).catch(() => {});
    }
    let entry = cache.get(date);

    if (session && entry?.payload?.item && entry.status !== 'ready') {
      renderDailyValues(entry.payload);
      renderSolarCumulative(entry.payload);
      setText(byId(PREFIX + 'PowerDate'), date);
      badge(entry.status === 'error' ? '재조회 실패 · 마지막 저장값 유지' : '재확인 중 · 마지막 저장값 유지', entry.status === 'error' ? 'error' : 'loading');
      card.title = `${date} N/S TO · ${entry.payload.item.updatedBy || '담당자'} · ${entry.payload.item.updatedAt || ''} · 마지막 저장값 (재확인 전)` + (entry.error ? ` · ${entry.error}` : '');
      return;
    }

    if (!session || !entry || entry.status === 'loading' || entry.status === 'error') {
      const hasExisting = hasVisibleD1Values();

      setText(byId(PREFIX + 'PowerDate'), date);

      if (!session) {
        if (hasExisting) savedBadge('저장값'); else badge('로그인 필요', 'idle');
        card.title = hasExisting
          ? `${date} 오전회의 저장값 · 로그인 후 TO 원본 확인 가능`
          : `${date} 로그인 후 TO 원본 확인 가능`;
        return;
      }

      if (!entry) {
        if (hasExisting) savedBadge('저장값'); else badge('조회 대기', 'idle');
        card.title = hasExisting
          ? `${date} 오전회의 D1 저장값 · 전력 카드 진입 시 TO 원본 확인`
          : `${date} 오전회의 저장값 없음 · 전력 카드 진입 시 TO 원본 확인`;
        return;
      }

      if (entry.status === 'loading') {
        badge(hasExisting ? 'TO 확인 중 · 화면값 유지' : 'TO 확인 중', 'loading');
        card.title = hasExisting
          ? `${date} TO 원본 확인 중 · 현재 오전회의 저장값 유지`
          : `${date} TO 원본 확인 중`;
        return;
      }

      badge(hasExisting ? '재조회 실패 · 화면값 유지' : 'TO 전력 재조회 필요', 'error');
      card.title = entry.error || `${date} TO 전력 재조회가 필요합니다.`;
      return;
    }

    if (entry.payload.item) {
      renderDailyValues(entry.payload);
      renderSolarCumulative(entry.payload);
      setText(byId(PREFIX + 'PowerDate'), date);
      const count = enteredCount(entry.payload.item.values);
      badge(count === FIELDS.length ? 'TO 입력 완료' : `TO 일부 입력 ${count}/4`, count === FIELDS.length ? 'complete' : 'idle');
      card.title = `${date} N/S TO · ${entry.payload.item.updatedBy || '담당자'} · ${entry.payload.item.updatedAt || ''} · kWh`;
    } else {
      // A missing TO record does not delete an independent same-date saved card.
      const visibleDate = String(byId(PREFIX + 'PowerDate')?.textContent || '')
        .match(/20\d{2}-\d{2}-\d{2}/)?.[0];
      if (visibleDate === date && hasVisibleD1Values()) {
        setText(byId(PREFIX + 'PowerDate'), date + ' · 기존 저장값');
        savedBadge('기존 저장값');
        card.title = `${date} 저장값 유지 · TO 원본 없음 · 최종 엑셀에 표시값 반영`;
        return;
      }
      clearVisiblePowerValues();
      setText(byId(PREFIX + 'PowerDate'), date);
      badge('TO 미입력', 'idle');
      card.title = `${date} N/S TO · 저장된 전력 원본 없음`;
    }
  }
  async function refreshMeeting(options = {}) {
    const date = targetDate(); if (!dateValid(date)) return null;
    const allowBlockedRebuild = options.allowBlockedRebuild === true;
    if (blocked(date) && !allowBlockedRebuild) { redrawMeeting(); return null; }
    checkSession();
    meetingSelectionStamp = [session, date].join('||');
    try {
      const payload = await load(date, true);
      return payload;
    } catch {
      return null;
    }
  }
  async function ensureForWorkbook(date) {
    if (!dateValid(date)) throw new Error('최종 엑셀 전력 실적 기준일을 확인해 주세요.');
    if (blocked(date)) return;
    await load(date, true);
    if (targetDate() !== date) throw new Error('전력 조회 중 기준일이 바뀌었습니다. 선택일을 확인하고 다시 생성해 주세요.');
  }
  function valuesForWorkbook(dailyData, options = {}) {
    const date = options.targetDate || targetDate();
    if (options.suppressClosedValues || blocked(date)) return dailyData || {};
    checkSession(); const entry = cache.get(date);
    if (entry?.status !== 'ready') throw new Error('TO 전력 저장자료를 확인하지 못했습니다. 전력 카드에서 재조회 후 다시 생성해 주세요.');
    return mergeValues(dailyData, entry.payload, date);
  }
  root.toNightPower = {version: '20261019-partial-input-v2', inputWarning: powerWarning, targetDate, renderMeeting, refreshMeeting, ensureForWorkbook, valuesForWorkbook,
    // 최종 엑셀 누락 안내에 덧붙일 글(예: '12/27 미입력')
    solarMissingText: (key, date) => solarMissingNote(cache.get(date)?.payload, {solarMonthlyCumulative: 'monthly', solarYearlyCumulative: 'yearly'}[key])?.text || '',
    refreshDuty: () => { selectionStamp = ''; queueUI(); }};
  function init() {
    // GS_SELECTED_DATE_DELETE_V8_TO_RESET_REPAINT
    doc.addEventListener('morningMeetingResetStateChanged', redrawMeeting);
    const original = root.updateShiftMemberCardStates;
    if (typeof original === 'function') root.updateShiftMemberCardStates = function (...args) {
      const result = original.apply(this, args); queueUI(); return result;
    };
    const clearUser = root.clearCurrentUser;
    if (typeof clearUser === 'function') root.clearCurrentUser = function (...args) {
      const result = clearUser.apply(this, args); checkSession(); queueUI(); redrawMeeting(); return result;
    };
    const grid = byId('shiftMemberGrid');
    if (grid) new MutationObserver(queueUI).observe(grid, {childList: true, subtree: true});
    const panel = byId('efficiencyMorningMeetingWaterPanel');
    if (panel) new MutationObserver(() => redrawMeeting()).observe(panel,
      {attributes: true, attributeFilter: ['data-morning-meeting-auto-base-date']});
    root.addEventListener('storage', event => {
      if (event.key === 'gsShiftLog.currentUser') { checkSession(); queueUI(); redrawMeeting(); }
    });
    root.addEventListener('focus', () => { selectionStamp = ''; meetingSelectionStamp = ''; queueUI(); redrawMeeting(); });
    // The existing app dispatches this non-bubbling event on document.
    doc.addEventListener('efficiencyMorningMeetingSteamStatusLoaded', () => { redrawMeeting(); });
    const meetingView = byId('efficiencyMorningMeetingView');
    if (meetingView) {
      let wasVisible = !meetingView.hidden && meetingView.getClientRects().length > 0;
      new MutationObserver(() => {
        const visible = !meetingView.hidden && meetingView.getClientRects().length > 0;
        if (!visible) meetingSelectionStamp = '';
        if (visible && !wasVisible) { meetingSelectionStamp = ''; redrawMeeting(); }
        wasVisible = visible;
      }).observe(meetingView, {attributes: true, attributeFilter: ['hidden', 'class', 'style', 'aria-hidden']});
    }
    queueUI(); redrawMeeting();
  }
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', init, {once: true}); else init();
})(typeof window === 'object' ? window : null);
