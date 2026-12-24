/* SHUTDOWN_PLANS_V2: 효율팀 > 기동/정지 > 정지
   - [정지 커브] 기동과 같은 방식: 0시 기준 시각 + hour 칸에 발전량·Cyclone Out Temp·Day Silo Weight·#1/#2 Boiler Load·주요 작업 입력 → 그래프
     (2시간 간격처럼 띄엄띄엄 적어도 선은 빈칸을 건너 이어 그림)
   - [Bed Ash 배출] Bed Material Bin / Bed Ash Silo Level과 배출량 기록, Bed Ash Surge Bin 최종 잔량
   - [긴급정비 커브](EMERGENCY_CURVE_V1, 12-23): 엑셀 '표준 긴급정비 커브'처럼 정지 시간·호기만 넣으면 발전량·Cyclone Out Temp·주요 작업을
     자동 계산(M.emergencyCalc). 정지 호기 Load·온도 보정·냉각속도 표·주요 작업 온도·Load Curve를 고치면 바로 다시 계산
   - 실제 값(DataPARC 1분 값, 기동과 같은 요청 startup_actual_minute): Cyclone 출구 온도·발전량·#1·#2 Load를 연하게 겹치고(계획은 점선),
     표에 실제·차이 줄, 긴급정비는 작업 온도에 실제로 닿은 시각
   - 상황 고르기(SITUATION_PICKER_V1, 12-24): [새 계획] → 긴급정비·계획정비·재기동 대기 / 팀 표준 / 지난 계획 복사(startup-shutdown.js 공통 창).
     [긴급정비 커브]는 같은 창을 긴급정비가 골라진 채로 연다. [표준으로 등록]은 저장된 계획을 팀 표준으로
   저장은 /api/startup-plans (kind=shutdown). 로그인·요청 방식은 startup-shutdown.js와 같이 쓴다. */
(function (root) {
  'use strict';
  const M = root.GSStartupPlanModel;
  if (!M || !root.document) return;
  const document = root.document;
  const API = '/api/startup-plans';
  const KIND = 'shutdown';
  const finite = value => typeof value === 'number' && Number.isFinite(value);

  function start() {
    const shared = root.GSStartupShutdown?.shared;
    const pane = shared?.panel.querySelector('[data-ssd-root]');
    if (!shared || !pane || pane.dataset.ssdBound === 'true') return Boolean(pane?.dataset.ssdBound);
    pane.dataset.ssdBound = 'true';
    build(shared, pane);
    return true;
  }
  if (!start()) root.addEventListener('gs-startup-shutdown-ready', start, { once: true });

  function build(shared, pane) {
    const { escape, timeLabel, todayKst, unitLabel, unitNo, arrowTable, arrowSection, arrowMarkers, arrowSvg, arrowFillSvg, pickArrowStyle, arrowStyleFocus, readArrowCell, plotBottom, colTools, hourHead, colCount,
      clockCells, syncClockCells, readClockCell, clockError, reportDoc, reportFoot, reportBottom, printDoc, previewDoc, savePdf, pdfName, shortDate } = shared;
    // 편집 도구(EDIT_TOOLS_V1): 되돌리기·다시 하기·복사해서 새로·Ctrl+S, 그래프 누르면 그 칸으로. 예전 기동 파일이면 없이 동작.
    const edit = shared.editTools && M.createHistory ? shared : null;
    const seriesLabel = (item, plan) => item.unitPrefix ? `#${unitNo(plan.unit)} ${item.label}` : item.label;
    // 값 글자 겹치지 않게 놓기(기동 파일의 공통 도구). 예전 기동 파일이면 원래 자리 그대로.
    const valueText = (labels, markers, Y0, Y1, obstacles = []) => shared.placeValueLabels
      ? shared.valueLabelSvg(shared.placeValueLabels(labels, { top: Y0 + 1, bottom: Y1 - 1, markers, obstacles }))
      : labels.map(label => `<text x="${label.x.toFixed(1)}" y="${(label.ay + (label.below ? 16 : label.up)).toFixed(1)}" class="${label.cls}" fill="${label.fill}">${escape(label.text)}</text>`).join('');
    pane.innerHTML = `
      <div class="ssp-toprow"><div class="ssp-planbar">
        <label class="ssp-plan-select">정지 계획<select data-ssd-list aria-label="저장된 정지 계획"></select></label>
        <div class="ssp-plan-buttons">
          <button type="button" class="ssp-new-btn" data-ssd-new title="상황(긴급정비·계획정비·단순 정지)을 고르면 기준 커브가 채워진 새 계획이 열립니다">＋ 새 계획</button>
          <button type="button" class="ssd-emerg-new" data-ssd-emergency title="엑셀 '표준 긴급정비 커브'처럼 정지 시간·호기만 넣으면&#10;Cyclone Out 온도(냉각속도 표)·발전량(Load Curve)·주요 작업 시각을 자동으로 계산합니다&#10;(새 계획 창이 긴급정비가 골라진 채로 열립니다)">긴급정비 커브</button>
          ${edit ? `<button type="button" class="ssp-phone-reload" data-ssd-reload title="최신 내용 불러오기" aria-label="최신 내용 불러오기">최신 내용 불러오기</button>
          ${edit.editTools('ssd')}` : `<button type="button" data-ssd-reload>최신 내용 불러오기</button>
          <button type="button" data-ssd-delete>삭제</button>`}
          <button type="button" class="ssp-primary" data-ssd-save>저장</button>
        </div>
      </div>
      <div class="ssp-meta" role="group" aria-label="계획 정보">
        <label class="ssp-title-field">제목<input type="text" maxlength="100" data-ssd-meta="title" placeholder="예: [2025년 5월 계획예방정비] #1·2호기 Boiler Shut-down Curve"></label>
        ${M.SITUATIONS && shared.situationOptions ? `<label class="ssp-situ-field" title="어떤 상황의 정지 계획인지(목록·팀 표준에 보임). [새 계획]에서 고른 상황이 들어갑니다">상황<select data-ssd-meta="situation"><option value="">상황 없음</option>${shared.situationOptions('shutdown')}</select></label>` : ''}
        <label class="ssp-unit-field">호기<select data-ssd-meta="unit"><option value="unit1">1호기</option><option value="unit2">2호기</option></select></label>
        <label class="ssp-date-field">작성일<input type="date" data-ssd-meta="documentDate"></label>
      </div></div>
      <div class="ssp-statusbar"><p class="ssp-status" data-ssd-status role="status" aria-live="polite"></p></div>
      <div class="ssp-sub-tabs" role="tablist" aria-label="정지 계획 항목">
        <button type="button" role="tab" data-ssd-sub="curve" aria-selected="true">정지 커브</button>
        <button type="button" role="tab" data-ssd-sub="bedash" aria-selected="false">Bed Ash 배출</button>
      </div>
      <section data-ssd-subpane="curve">
        <div class="ssp-curve-settings">
          <label title="보통 Boiler 정지 시각을 0시로 둡니다"><span data-ssd-base-text>0시 기준 시각</span><input type="datetime-local" data-ssd-meta="baseTime" step="60"></label>
          <label>표시 시간<span class="ssp-range"><input type="number" data-ssd-meta="hourFrom" min="-48" max="0" step="1" aria-label="시작 hour"><span>~</span><input type="number" data-ssd-meta="hourTo" min="1" max="168" step="1" aria-label="마지막 hour"><span>hr</span></span></label>
          <span class="ssd-emerg-badge" data-ssd-emerg-badge hidden title="발전량·Cyclone Out Temp·주요 작업은 자동 계산입니다(엑셀 표준 긴급정비 커브). 표 아래 '긴급정비 자동 계산'에서 기준을 고칩니다">긴급정비 자동 계산</span>
        </div>
        <div class="ssp-actual-bar" data-ssd-actual-bar>
          <strong class="ssp-actual-title">실제 값</strong>
          <label class="ssp-check" title="회사 PC가 DataPARC에서 읽은 1분 값을 계획 곡선 위에 겹쳐 봅니다(계획 = 점선, 실제 = 연한 실선).&#10;표에는 칸마다 실제 값과 계획과의 차이가 나옵니다."><input type="checkbox" data-ssd-actual-show checked>그래프·표에 표시</label>
          <button type="button" class="ssp-ois-fill" data-ssd-actual-fetch>DataPARC에서 가져오기</button>
          <span class="ssp-actual-status" data-ssd-actual-status role="status" aria-live="polite"></span>
        </div>
        <figure class="ssp-chart" data-ssd-chart></figure>
        <div class="ssp-grid-tools">
          <p class="ssp-hint">0시는 보통 Boiler 정지 시각입니다. 엑셀처럼 칸에 바로 입력하세요. 방향키·Enter로 이동하고, 엑셀에서 복사한 여러 칸을 붙여 넣을 수 있습니다. 2시간 간격처럼 띄엄띄엄 적어도 그래프 선은 이어집니다.</p>
          <div><label class="ssp-check"><input type="checkbox" data-ssd-labels checked>그래프 값 표시</label>
            <button type="button" data-ssd-preview title="인쇄하지 않고 A4 출력 모양(개요·참고 사항 포함)을 화면에서 봅니다">출력 미리보기</button>
            <button type="button" class="ssp-primary" data-ssd-print title="정지 커브를 A4 가로 한 장으로 인쇄합니다">인쇄</button>
            <button type="button" data-ssd-pdf title="정지 커브를 A4 가로 한 장 PDF 파일로 바로 저장합니다(인쇄 창 없이)">PDF 저장</button></div>
        </div>
        ${colTools('ssd')}
        <div class="ssp-grid-scroll"><table class="ssp-grid" data-ssd-grid></table></div>
        <section class="ssd-emerg" data-ssd-emerg hidden aria-label="긴급정비 자동 계산"></section>
        <div class="ssp-bottom">
          ${arrowSection('ssd')}
          <div class="ssp-extra-inputs">
            <label class="ssp-notes ssd-notes">개요 <small>한 줄에 하나씩 적으세요</small><textarea data-ssd-meta="overview" rows="4" maxlength="2000" placeholder="예: 정비일정 : 2026.05.02 ~ 2026.05.20&#10;#1·2호기 동시 정지, Bed Ash 배출 후 냉각"></textarea></label>
            <label class="ssp-notes ssd-notes">참고 사항<textarea data-ssd-meta="notes" rows="4" maxlength="4000" placeholder="예: 각 Boiler 정지 Interval 시간에 따라 #2호기 적용"></textarea></label>
          </div>
        </div>
      </section>
      <section data-ssd-subpane="bedash" hidden>
        <div class="ssp-sand-print"><button type="button" data-ssd-ash-preview title="인쇄하지 않고 A4 세로 출력 모양을 화면에서 봅니다">출력 미리보기</button><button type="button" class="ssp-primary" data-ssd-ash-print title="Bed Ash 배출 기록을 A4 세로로 인쇄합니다">인쇄</button><button type="button" data-ssd-ash-pdf title="Bed Ash 배출 기록을 A4 세로 PDF 파일로 바로 저장합니다(인쇄 창 없이)">PDF 저장</button></div>
        <div class="ssp-sand-layout">
          <div class="ssp-sand-main">
            <div class="ssp-section-heading"><h4>Bed Ash 배출 기록 <span data-ssd-unit-label></span></h4></div>
            <div class="ssp-grid-scroll"><table class="ssp-reuse ssd-bedash" data-ssd-bedash></table></div>
            <div class="ssp-row-buttons"><button type="button" data-ssd-bedash-add>행 추가</button><span class="ssp-hint">Bed Material Bin·Bed Ash Silo 잔량과 배출량을 적으세요. 누적 배출량은 자동으로 더하고, 마지막 기록이 오른쪽 최종 잔량으로 갑니다. 날짜는 1220, 시간은 1900처럼 입력합니다.</span></div>
          </div>
          <aside class="ssp-sand-side">
            <h4>최종 잔량 <small>배출 완료 후</small></h4>
            <div class="ssd-surge">
              <div class="ssd-final">
                <label class="ssd-final-row"><span>Bed Ash Surge Bin 최종 잔량</span><span class="ssp-unit-input"><input type="text" inputmode="decimal" data-ssd-surge="remaining" aria-label="Bed Ash Surge Bin 최종 잔량 (ton)"><span>ton</span></span></label>
                <div class="ssd-final-row ssd-final-auto"><span>Bed Material Bin 최종 잔량 <small data-ssd-final-from="materialBin"></small></span><output data-ssd-final="materialBin">—</output></div>
                <div class="ssd-final-row ssd-final-auto"><span>Bed Ash Silo 최종 잔량 <small data-ssd-final-from="ashSilo"></small></span><output data-ssd-final="ashSilo">—</output></div>
                <div class="ssd-final-row ssd-final-total"><span>Total 잔량 <small>Surge Bin + Bed Material Bin + Bed Ash Silo</small></span><strong data-ssd-final-total>—</strong></div>
              </div>
              <label>확인 날짜<input type="text" inputmode="numeric" maxlength="16" data-ssd-surge="date" placeholder="예: 0502"></label>
              <label>확인 시간<input type="text" inputmode="numeric" maxlength="10" data-ssd-surge="clock" placeholder="예: 1400"></label>
              <label class="ssd-surge-note">메모<textarea data-ssd-surge="note" rows="3" maxlength="200" placeholder="예: 배출 완료, 잔량 Level 기준 확인"></textarea></label>
            </div>
          </aside>
        </div>
      </section>`;

    const $ = name => pane.querySelector('[data-ssd-' + name + ']');
    if (shared.bindMoreMenu) shared.bindMoreMenu(pane, 'ssd'); // [더보기] 메뉴(HEADER_SIMPLE_V1)
    // 휴대폰: 작은 글씨 계획 목록(기동과 같은 모양). 예전 기동 파일이 남아 있어도 멈추지 않게 없으면 건너뜀
    const picker = shared.planPicker ? shared.planPicker($('list')) : { sync() {}, close() {} };
    const state = {
      list: [], listRequest: null, planRequest: null, saving: false, loadedOnce: false,
      current: null, plan: M.newShutdownPlan('unit1', todayKst()), saved: null,
      invalid: new Set(), pending: new Set(), message: '', messageKind: '',
      actual: { key: '', data: null, parts: [], job: null, note: '', kind: '' } // 실제 값: 서버에 남은 DataPARC 1분 값(기동과 같은 요청)
    };
    let planGen = 0; // 다른 계획을 열면 하나 늘어남 — 실제 값 가져오기가 끝났을 때 같은 계획인지 확인
    state.saved = M.shutdownWithDefaults(state.plan);
    const isDirty = () => !M.sameShutdown(state.plan, state.saved) || state.invalid.size > 0 || state.pending.size > 0;
    /* 되돌리기·다시 하기: 기동 탭과 같은 방식(정지 계획만 따로 기억) */
    let editGroup = '', editSeq = 0;
    const noHistory = { note() {}, reset() {}, rebase() {}, cut() {}, undo: () => false, redo: () => false, canUndo: () => false, canRedo: () => false };
    const history = edit ? M.createHistory({
      read: () => JSON.stringify(state.plan),
      write: json => { state.plan = JSON.parse(json); state.invalid.clear(); state.pending.clear(); renderMeta(); renderGrid(); renderEmergency(); renderArrows(); renderChart(); renderBedAsh(); renderSurge(); renderStatus(); },
      onChange: () => syncEditButtons()
    }) : noHistory;
    // 표 여러 칸 고르기(GRID_RANGE_V1, 기동 탭과 같은 방식)
    const range = edit ? edit.createGridRange({ scope: pane.querySelector('[data-ssd-subpane="curve"]'), table: () => $('grid'), bar: $('range'),
      write: pairs => writeCells(pairs), message: (text, kind = 'dirty') => setMessage(text, kind), enabled: () => !edit.isPhone() }) : { paint() {}, reset() {} };
    const visible = () => shared.modal.classList.contains('is-open') && !pane.hidden;

    /* ---------------- 상태·목록 ---------------- */
    function setMessage(message, kind = '') { state.message = message; state.messageKind = kind; renderStatus(); }
    function renderStatus() {
      history.note(editGroup); // 바뀐 내용이 있으면 되돌리기 단계로
      const dirty = isDirty();
      let text = state.message, kind = state.messageKind;
      if (!text) {
        if (!shared.signedIn()) { text = '로그인 후 사용할 수 있습니다.'; kind = 'error'; }
        else if (state.invalid.size) { text = `알아볼 수 없는 칸이 ${state.invalid.size}개 있습니다. 고친 뒤 저장해 주세요.`; kind = 'error'; }
        else if (dirty) { text = state.current ? '변경사항 있음 · 저장 전' : '새 계획 · 저장 전'; kind = 'dirty'; }
        else if (state.current) { text = `저장됨 · ${state.current.updatedByName} ${timeLabel(state.current.updatedAt)}`; kind = 'saved'; }
        else text = '새 계획을 입력하거나 저장된 계획을 선택하세요.';
      }
      $('status').textContent = text;
      $('status').dataset.state = kind;
      const busy = Boolean(state.saving || state.planRequest);
      $('save').disabled = busy || !shared.signedIn() || (!dirty && Boolean(state.current));
      $('delete').disabled = busy || !state.current;
      pane.querySelectorAll('[data-ssd-reload]').forEach(button => { button.disabled = busy || !state.current; }); // 메뉴 + 휴대폰 ↻
      $('new').disabled = busy;
      $('list').disabled = busy;
      syncEditButtons();
      picker.sync();
    }
    function syncEditButtons() {
      if (!edit) return;
      const busy = Boolean(state.saving || state.planRequest);
      $('undo').disabled = busy || !history.canUndo();
      $('redo').disabled = busy || !history.canRedo();
      $('copy').disabled = busy || !state.current;
      $('history').disabled = busy || !state.current;
      shared.syncTemplateButton?.($('template'), { busy, current: state.current, dirty: isDirty(), signedIn: shared.signedIn() });
    }
    function renderList() {
      const options = [`<option value="">${state.current ? '— 새 계획 —' : '— 새 계획 (저장 전) —'}</option>`];
      const option = shared.planOption || (item => `<option value="${escape(item.id)}">${escape([item.title, unitLabel(item.unit), item.documentDate].filter(Boolean).join(' · '))}</option>`);
      for (const item of state.list) options.push(option(item));
      if (state.current && !state.list.some(item => item.id === state.current.id)) options.push(option(state.current));
      $('list').innerHTML = options.join('');
      $('list').value = state.current ? String(state.current.id) : '';
      shared.fitPlanSelect?.($('list')); // 고른 계획은 제목만(잘리지 않게), 마우스를 올리면 전체 이름
      picker.sync();
    }
    async function loadList() {
      if (!shared.signedIn() || state.listRequest) { renderStatus(); return; }
      state.listRequest = (async () => {
        try {
          const payload = await shared.request(API + '?kind=' + KIND, { method: 'GET' });
          if (!Array.isArray(payload.items)) throw new Error('계획 목록 응답을 확인하지 못했습니다.');
          state.list = payload.items; state.loadedOnce = true; renderList();
          openLatestIfIdle();
        } catch (error) { setMessage(error.message || '계획 목록을 불러오지 못했습니다.', 'error'); }
        finally { state.listRequest = null; }
      })();
      return state.listRequest;
    }
    /* 정지 탭을 열면 가장 최근에 저장한 정지 계획을 바로 보여 준다(기동과 같은 방식). */
    function openLatestIfIdle() {
      if (!state.autoOpen) return;
      state.autoOpen = false;
      if (state.current || state.planRequest || isDirty() || !state.list.length) return;
      void openPlan(state.list[0].id);
    }
    function applyPlan(item, plan, { keepHistory = false } = {}) {
      state.current = item ? { id: item.id, revision: item.revision, title: item.title, updatedByName: item.updatedByName, updatedAt: item.updatedAt } : null;
      state.plan = M.shutdownWithDefaults(plan);
      state.saved = M.shutdownWithDefaults(plan);
      state.invalid.clear(); state.pending.clear();
      if (keepHistory) history.rebase(); else { history.reset(); range.reset(); planGen += 1; } // 저장 직후는 이어서, 다른 계획은 처음부터
      renderAll();
    }
    const freshPlan = () => M.newShutdownPlan(state.plan.unit, todayKst());
    const confirmDiscard = action => !isDirty() || root.confirm(`저장하지 않은 변경사항이 있습니다. ${action} 입력한 내용이 사라집니다. 계속할까요?`);
    async function openPlan(id) {
      if (!id) { applyPlan(null, freshPlan()); setMessage(''); return; }
      const token = {};
      state.planRequest = token; setMessage('계획을 불러오는 중…');
      try {
        const payload = await shared.request(API + '?id=' + encodeURIComponent(id), { method: 'GET' });
        if (state.planRequest !== token) return;
        if (!payload.item?.plan || payload.item.id !== Number(id) || payload.item.kind !== KIND) throw new Error('선택한 계획과 응답이 다릅니다. 다시 선택해 주세요.');
        state.planRequest = null;
        applyPlan(payload.item, payload.item.plan); setMessage('');
      } catch (error) {
        if (state.planRequest !== token) return;
        state.planRequest = null; renderList();
        setMessage(error.message || '계획을 불러오지 못했습니다.', 'error');
      }
    }
    async function save() {
      if (state.saving) return;
      if (pane.contains(document.activeElement) && document.activeElement.matches('input, textarea')) document.activeElement.blur();
      state.pending.clear();
      if (state.invalid.size) { setMessage(`알아볼 수 없는 칸이 ${state.invalid.size}개 있습니다. 고친 뒤 저장해 주세요.`, 'error'); return; }
      const plan = M.shutdownCanonical(state.plan);
      if (!plan.title) { setMessage('제목을 입력해 주세요.', 'error'); $('meta="title"').focus(); return; }
      state.saving = true; setMessage('저장 중…');
      try {
        const body = state.current ? { plan, expectedRevision: state.current.revision, requestId: shared.requestId() } : { kind: KIND, plan, requestId: shared.requestId() };
        const payload = await shared.request(state.current ? API + '?id=' + state.current.id : API, {
          method: state.current ? 'PUT' : 'POST',
          headers: { 'Content-Type': 'application/json', 'X-ShiftLog-Client': 'desktop' },
          body: JSON.stringify(body)
        });
        if (!payload.item?.plan) throw new Error('저장 결과를 확인하지 못했습니다. 최신 내용 불러오기로 확인해 주세요.');
        const { plan: savedPlan, ...summary } = payload.item;
        state.list = [summary, ...state.list.filter(item => item.id !== summary.id)];
        state.saving = false;
        applyPlan(payload.item, savedPlan, { keepHistory: true });
        setMessage(`저장했습니다 · ${summary.updatedByName} ${timeLabel(summary.updatedAt)}`, 'saved');
      } catch (error) {
        state.saving = false;
        setMessage(error.message || '저장하지 못했습니다. 입력한 내용은 그대로 있습니다.', 'error');
      }
    }
    /* ---------------- 되돌리기·다시 하기·복사해서 새로 (기동 탭과 같은 방식) ---------------- */
    function stepHistory(back) {
      if (state.saving || state.planRequest) return; // 저장·불러오는 중에는 기다린다
      const before = state.plan, focused = edit.focusKey(document.activeElement);
      if (!(back ? history.undo() : history.redo())) { setMessage(back ? '되돌릴 내용이 없습니다.' : '다시 할 내용이 없습니다.'); return; }
      editGroup = '';
      const ashChanged = JSON.stringify(before.bedAsh) !== JSON.stringify(state.plan.bedAsh);
      const onAsh = !pane.querySelector('[data-ssd-subpane="bedash"]').hidden;
      if (ashChanged !== onAsh) selectSub(ashChanged ? 'bedash' : 'curve');
      const cell = ashChanged ? null : edit.firstChangedCell(before, state.plan, M.SHUTDOWN_SERIES.map(item => item.key), 'event');
      const target = cell ? pane.querySelector(`[data-ssd-cell="${cell.key}"][data-hour="${cell.hour}"]`) : null;
      if (target) edit.revealField(target);
      else if (focused) pane.querySelector(focused)?.focus({ preventScroll: true });
      const word = back ? '되돌렸습니다' : '다시 했습니다';
      setMessage(isDirty() ? `${word} · 변경사항 있음 · 저장 전` : `${word} · 저장된 내용과 같습니다`, isDirty() ? 'dirty' : 'saved');
    }
    function copyPlan() {
      if (!state.current) return;
      if (isDirty() && !root.confirm('저장하지 않은 변경사항은 지금 계획에 저장되지 않고 복사본에만 들어갑니다. 계속할까요?')) return;
      const copy = M.shutdownWithDefaults(state.plan);
      copy.title = `${String(copy.title || '').trim()} (복사)`.trim().slice(0, 100);
      copy.documentDate = todayKst();
      state.current = null;
      state.plan = copy;
      state.saved = M.shutdownWithDefaults(M.newShutdownPlan(copy.unit, todayKst())); // 저장 전 새 계획
      state.invalid.clear(); state.pending.clear();
      history.reset();
      renderAll();
      setMessage('복사본을 만들었습니다 · 제목·0시 기준 시각을 고쳐 저장하면 새 계획으로 저장됩니다(원래 계획은 그대로).', 'dirty');
      const title = $('meta="title"');
      title.focus(); title.select();
    }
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
      renderMeta(); renderGrid(); renderArrows(); renderChart(); renderStatus();
      setMessage(`${from}hr부터 ${by > 0 ? '+' : ''}${by}hr ${by > 0 ? '밀었습니다' : '앞당겼습니다'}(값·작업 메모·화살표 함께, Bed Ash 기록은 그대로) · 저장해야 반영 · Ctrl+Z로 되돌리기`, 'dirty');
    }
    const closeHistory = edit ? edit.bindPopover($('history-pop'), $('history')) : () => {};
    async function openHistory() {
      const pop = $('history-pop');
      if (!pop.hidden) { closeHistory(); return; }
      if (!state.current) return;
      const current = state.current;
      pop.hidden = false; $('history').setAttribute('aria-expanded', 'true');
      pop.innerHTML = '<p class="ssp-history-note">이력을 불러오는 중…</p>';
      try {
        const payload = await shared.request(`${API}?id=${current.id}&history=1`, { method: 'GET' });
        if (!Array.isArray(payload.items)) throw new Error('이력 응답을 확인하지 못했습니다.');
        if (state.current?.id === current.id) pop.innerHTML = edit.historyList(payload.items, state.current.revision);
      } catch (error) {
        pop.innerHTML = `<p class="ssp-history-note is-error">${escape(error.message || '이력을 불러오지 못했습니다.')}</p>`;
      }
    }
    async function loadRevision(revision) {
      if (!state.current) return;
      const id = state.current.id;
      try {
        const payload = await shared.request(`${API}?id=${id}&revision=${revision}`, { method: 'GET' });
        if (!payload.item?.plan || state.current?.id !== id) throw new Error('저장본을 확인하지 못했습니다. 다시 열어 주세요.');
        closeHistory();
        editGroup = 'restore:' + (++editSeq);
        state.plan = M.shutdownWithDefaults(payload.item.plan);
        state.invalid.clear(); state.pending.clear();
        renderMeta(); renderGrid(); renderEmergency(); renderArrows(); renderChart(); renderBedAsh(); renderSurge(); renderStatus();
        setMessage(`v${revision}(${timeLabel(payload.item.savedAt)} ${payload.item.savedByName || ''} 저장)을 불러왔습니다 · 저장하면 이 내용으로 되돌아갑니다 · Ctrl+Z로 취소`, 'dirty');
      } catch (error) { setMessage(error.message || '저장본을 불러오지 못했습니다.', 'error'); }
    }
    async function remove() {
      if (!state.current || state.saving) return;
      if (!root.confirm(`'${state.current.title}' 계획을 삭제할까요? 목록에서 사라집니다.`)) return;
      state.saving = true; setMessage('삭제 중…');
      try {
        await shared.request(`${API}?id=${state.current.id}&revision=${state.current.revision}`, { method: 'DELETE', headers: { 'X-ShiftLog-Client': 'desktop' } });
        const id = state.current.id;
        state.list = state.list.filter(item => item.id !== id);
        state.saving = false;
        applyPlan(null, freshPlan()); setMessage('삭제했습니다.', 'saved');
      } catch (error) { state.saving = false; setMessage(error.message || '삭제하지 못했습니다.', 'error'); }
    }

    /* ---------------- 공통 입력 ---------------- */
    function markInvalid(key, input, invalid) {
      if (invalid) state.invalid.add(key); else state.invalid.delete(key);
      input.classList.toggle('is-invalid', invalid);
      input.setAttribute('aria-invalid', String(invalid));
    }
    const clearInvalid = test => [...state.invalid].filter(test).forEach(key => state.invalid.delete(key));
    /* 연도 없이 적은 날짜에 붙일 연도: 앞 칸 날짜 → 작성일 → 올해 */
    const yearFrom = (list, index) => (list.slice(0, index).reverse().find(item => item.date)?.date || state.plan.documentDate || todayKst()).slice(0, 4);
    /* 날짜·시간 칸 정리. 시간만 적으면 앞 칸 날짜를 쓰고, 앞 칸 시간보다 이르면 다음 날로 본다(23:00 다음 00:00). */
    function commitDateClock(list, index, key, input, invalidKey) {
      const item = list[index];
      if (!item) return;
      const parsed = key === 'date' ? M.parseDateText(input.value, yearFrom(list, index)) : M.parseClock(input.value);
      markInvalid(invalidKey, input, parsed === false);
      if (parsed === false) return;
      item[key] = parsed || '';
      input.value = item[key];
      if (key === 'clock' && item.clock && !item.date) {
        const previousIndex = list.slice(0, index).map(entry => Boolean(entry.date)).lastIndexOf(true);
        if (previousIndex >= 0) {
          const previous = list[previousIndex];
          item.date = previous.clock && item.clock < previous.clock ? M.addHours(`${previous.date}T00:00`, 24).slice(0, 10) : previous.date;
          return 'date-filled';
        }
      }
    }

    /* 붙여넣기 뒤: 시간은 있고 날짜가 빈 칸은 왼쪽(윗줄) 날짜를 잇고, 시간이 앞보다 이르면 다음 날로 넘긴다. */
    function fillMissingDates(list) {
      let date = '', clock = '';
      for (const item of list) {
        if (item.date) { date = item.date; clock = item.clock || ''; continue; }
        if (!item.clock || !date) continue;
        if (clock && item.clock < clock) date = M.addHours(`${date}T00:00`, 24).slice(0, 10);
        item.date = date; clock = item.clock;
      }
    }

    /* ---------------- 메타 ---------------- */
    function renderMeta() {
      pane.querySelectorAll('[data-ssd-meta]').forEach(input => {
        const value = state.plan[input.dataset.ssdMeta] ?? '';
        if (document.activeElement !== input && input.value !== String(value)) input.value = String(value);
      });
      $('unit-label').textContent = `(#${unitNo(state.plan.unit)}호기)`;
      // 긴급정비: 0시 = 정지 시간(엑셀 V2), 자동 계산 표시
      const emergency = Boolean(state.plan.emergency);
      $('base-text').textContent = emergency ? '정지 시간 (0시)' : '0시 기준 시각';
      $('emerg-badge').hidden = !emergency;
    }

    /* ---------------- 정지 커브 표 (기동과 같은 hour 칸) ---------------- */
    /* 긴급정비(EMERGENCY_CURVE_V1): 발전량·Cyclone Out Temp 줄은 계산 값(읽기 전용, 회색), 그 아래 '온도 보정' 줄(엑셀 15행),
       주요 작업 칸은 자동 작업이 흐린 글자로(직접 적은 메모는 그 뒤에 붙음) */
    const AUTO_TITLE = {
      output: '자동 계산: 두 호기 Load 평균으로 Load Curve 표의 발전량(엑셀 9행)',
      temp: '자동 계산: 0시(정지)까지는 Load Curve 온도, 그 뒤는 앞 칸 온도 − 시간 × 냉각속도(엑셀 12행).\n바꾸려면 아래 온도 보정 칸에 적으세요'
    };
    const isAuto = (calc, key) => Boolean(calc) && (key === 'output' || key === 'temp');
    function renderGrid() {
      const plan = state.plan, list = M.hours(plan), calc = M.emergencyCalc(plan), view = calc ? M.shutdownView(plan) : plan;
      const clocks = M.columnClocks(plan, list);
      const head = (label, cells, cls = '') => `<tr class="${cls}"><th scope="row">${label}</th>${cells.join('')}</tr>`;
      [...state.pending].filter(key => key.startsWith('clock:')).forEach(key => state.pending.delete(key));
      const zero = (hour, ...more) => { const cls = [hour === 0 ? 'is-zero' : '', ...more].filter(Boolean).join(' '); return cls ? ` class="${cls}"` : ''; };
      let rowIndex = 0;
      const rows = [];
      for (const item of M.SHUTDOWN_SERIES) {
        const auto = isAuto(calc, item.key), r = rowIndex++;
        rows.push(head(`${escape(seriesLabel(item, plan))} <small>${item.unit}</small>${auto ? ' <em class="ssd-auto-tag">자동</em>' : ''}`,
          list.map((hour, columnIndex) => {
            const value = view.series[item.key][String(hour)];
            const fixed = auto && item.key === 'temp' && calc.corrected[String(hour)];
            return `<td${zero(hour, auto ? 'is-auto' : '', fixed ? 'is-fixed' : '')}><input type="text" inputmode="decimal" autocomplete="off" data-ssd-cell="${item.key}" data-hour="${hour}" data-r="${r}" data-c="${columnIndex}" value="${finite(value) ? String(value) : ''}"${auto ? ` readonly title="${escape(AUTO_TITLE[item.key])}"` : ''} aria-label="${escape(seriesLabel(item, plan))} ${hour}hr${auto ? ' (자동 계산)' : ''}"></td>`;
          }), 'ssd-row-' + item.key + (auto ? ' is-auto' : '')));
        if (calc && item.key === 'temp') {
          const rc = rowIndex++;
          rows.push(head('온도 보정 <small>℃</small>', list.map((hour, columnIndex) => {
            const value = calc.settings.corrections[String(hour)];
            return `<td${zero(hour)}><input type="text" inputmode="decimal" autocomplete="off" data-ssd-corr data-hour="${hour}" data-r="${rc}" data-c="${columnIndex}" value="${finite(value) ? String(value) : ''}" title="이 칸 Cyclone Out Temp를 이 값으로 고칩니다(엑셀 '온도 보정'). 뒤 칸은 이 값에서 다시 냉각 계산 · 비우면 자동" aria-label="${hour}hr 온도 보정"></td>`;
          }), 'ssd-row-corr' + (Object.keys(calc.settings.corrections).length ? ' has-value' : '')));
        }
      }
      const re = rowIndex;
      const events = head(`주요 작업 <small>${calc ? '자동 + 메모' : '메모'}</small>`, list.map((hour, columnIndex) => {
        const memo = plan.events[String(hour)] || '', auto = calc?.tasks[String(hour)]?.join(' · ') || '';
        return `<td${zero(hour)}><input type="text" maxlength="60" autocomplete="off"${auto ? ' class="has-auto"' : ''} data-ssd-cell="event" data-hour="${hour}" data-r="${re}" data-c="${columnIndex}" value="${escape(memo)}"${auto ? ` placeholder="${escape(auto)}"` : ''} title="${escape([auto, memo].filter(Boolean).join(' · '))}" aria-label="${hour}hr 주요 작업"></td>`;
      }), 'ssp-row-events');
      $('grid').innerHTML = `<caption class="ssp-sr-only">시간별 정지 커브 입력</caption><thead>
        ${head('일', clockCells('date', clocks, 'ssd'), 'ssp-head-day')}
        ${head('시간', clockCells('time', clocks, 'ssd'), 'ssp-head-time')}
        ${head('hour', list.map(hour => hourHead(hour, 'ssd')), 'ssp-head-hour')}
        </thead><tbody>${rows.join('')}${events}</tbody>`;
      $('col-count').textContent = colCount(list);
      clearInvalid(key => key.startsWith('curve:'));
      range.paint(); // 여러 칸 고른 표시를 새 표에 다시
      paintActualRows();
    }
    /* 긴급정비: 입력(Load·온도 보정·기준 표)이 바뀌면 계산 칸·작업 글자·예상 시각만 고친다(표를 다시 그리지 않아 입력 중인 칸이 그대로) */
    function syncAutoCells() {
      const calc = M.emergencyCalc(state.plan);
      if (!calc) return;
      for (const key of ['output', 'temp']) pane.querySelectorAll(`[data-ssd-cell="${key}"]`).forEach(input => {
        const value = calc[key][input.dataset.hour];
        input.value = finite(value) ? String(value) : '';
        if (key === 'temp') input.closest('td')?.classList.toggle('is-fixed', Boolean(calc.corrected[input.dataset.hour]));
      });
      pane.querySelectorAll('[data-ssd-cell="event"]').forEach(input => {
        const auto = calc.tasks[input.dataset.hour]?.join(' · ') || '';
        input.placeholder = auto;
        input.title = [auto, input.value.trim()].filter(Boolean).join(' · ');
        input.classList.toggle('has-auto', Boolean(auto));
      });
      renderSchedule();
      paintActualRows();
    }
    function updateCurveCell(input) {
      applyCurveCell(input);
      if (state.plan.emergency) syncAutoCells();
      state.message = ''; renderChart(); renderStatus();
    }
    /* 온도 보정 칸(긴급정비): 0~1500℃, 비우면 자동 */
    function applyCorrCell(input) {
      const hour = String(input.dataset.hour), value = M.parseNumber(input.value), emergency = state.plan.emergency;
      if (!emergency) return;
      const bad = Number.isNaN(value) || (value !== null && (value < 0 || value > M.EMERGENCY_LIMITS.tempMax));
      markInvalid(`curve:corr:${hour}`, input, bad);
      if (bad) return;
      emergency.corrections = emergency.corrections || {};
      if (value === null) delete emergency.corrections[hour]; else emergency.corrections[hour] = value;
    }
    function updateCorrCell(input) {
      applyCorrCell(input);
      input.closest('tr')?.classList.toggle('has-value', Object.keys(state.plan.emergency?.corrections || {}).length > 0);
      syncAutoCells(); state.message = ''; renderChart(); renderStatus();
    }
    /* 칸 하나를 계획에 넣기(그림은 다시 그리지 않음). 계산 칸(읽기 전용)은 건너뛴다 */
    function applyCurveCell(input) {
      if (input.readOnly) return;
      if (input.matches('[data-ssd-corr]')) { applyCorrCell(input); return; }
      const key = input.dataset.ssdCell, hour = String(input.dataset.hour);
      if (key === 'event') {
        if (input.value.trim()) state.plan.events[hour] = input.value.slice(0, 60); else delete state.plan.events[hour];
        input.title = input.value;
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
      for (const [input, text] of pairs) { if (input.readOnly) continue; input.value = text; applyCurveCell(input); }
      if (state.plan.emergency) syncAutoCells();
      state.message = ''; renderChart(); renderStatus();
    }

    /* ---------------- 정지 커브 그래프 ---------------- */
    /* forPrint: 출력(인쇄·PDF·미리보기)용 — 제목·범례는 보고서 틀이 그리고, 같은 값이 이어지면 숫자를 한 번만 쓴다. */
    let dragAxes = null; // 그래프 점을 끄는 동안 축 눈금 고정(POINT_DRAG_V1)
    function chartMarkup(width, bottom, forPrint = false) {
      // 긴급정비면 발전량·Cyclone Out Temp는 계산 값(view), 작업 상자는 자동 작업 + 메모
      const source = state.plan, calc = M.emergencyCalc(source), plan = calc ? M.shutdownView(source) : source;
      const list = M.hours(plan), axes = (!forPrint && dragAxes) || M.shutdownAxes(plan), showLabels = $('labels').checked;
      const W = width, X0 = 64, X1 = W - 88, Y0 = 26, Y1 = bottom;
      const step = (X1 - X0) / list.length;
      const x = index => X0 + step * (index + 0.5);
      const yLeft = value => Y1 - (value - axes.left.min) / (axes.left.max - axes.left.min) * (Y1 - Y0);
      const yRight = value => Y1 - (value - axes.right.min) / (axes.right.max - axes.right.min) * (Y1 - Y0);
      const grid = M.ticks(axes.left).map(tick => { const y = yLeft(tick).toFixed(1);
        return `<line x1="${X0}" x2="${X1}" y1="${y}" y2="${y}" class="ssp-gridline"/><text x="${X0 - 8}" y="${y}" class="ssp-axis-left">${escape(M.format(tick, 0))}</text>`; }).join('') +
        M.ticks(axes.right).map(tick => { const y = yRight(tick).toFixed(1);
          return `<line x1="${X1}" x2="${X1 + 4}" y1="${y}" y2="${y}" class="ssp-baseline"/><text x="${X1 + 8}" y="${y}" class="ssp-axis-right">${escape(M.format(tick, 0))}</text>`; }).join('');
      const zeroIndex = list.indexOf(0);
      const zeroLine = zeroIndex >= 0 ? `<line x1="${x(zeroIndex)}" x2="${x(zeroIndex)}" y1="${Y0}" y2="${Y1}" class="ssp-zero-line"/>` : '';
      // 칸이 좁으면 hour·시각 글자를 2·3·6칸마다 하나씩만 쓴다(겹치지 않게). 0시는 항상 표시.
      const every = [1, 2, 3, 6, 12].find(n => step * n >= 34) || 12;
      const clocks = M.columnClocks(plan, list); // 표에서 고친 날짜·시각 그대로
      const dayStarts = new Set(clocks.map((c, index) => c.showDay ? index : -1).filter(index => index >= 0));
      let lastX = -Infinity;
      const xLabels = list.map((hour, index) => {
        const c = clocks[index];
        const dayLabel = dayStarts.has(index) ? c.day : '';
        // 날짜가 바뀌는 칸은 항상 쓰고, 나머지는 간격(every)마다 쓰되 이웃 글자와 30px 안쪽이면 건너뛴다(기동과 같은 방식).
        // 칸을 지운 자리 양옆도 쓰되, 0시 글자 30px 안쪽은 비운다.
        const nearDay = [...dayStarts].some(other => other !== index && Math.abs(x(other) - x(index)) < 30);
        const nearZero = zeroIndex >= 0 && index !== zeroIndex && Math.abs(x(zeroIndex) - x(index)) < 30;
        if (!dayLabel && ((hour % every !== 0 && !M.hourGap(list, index)) || nearDay || nearZero || x(index) - lastX < 30)) return '';
        lastX = x(index);
        return `<text x="${x(index).toFixed(1)}" y="${Y1 + 17}" class="ssp-axis-x">${hour}</text>${c.time ? `<text x="${x(index).toFixed(1)}" y="${Y1 + 31}" class="ssp-axis-time">${escape(c.time)}</text>` : ''}${dayLabel ? `<text x="${x(index).toFixed(1)}" y="${Y1 + 44}" class="ssp-axis-time ssd-axis-date">${escape(dayLabel)}</text>` : ''}`;
      }).join('');
      // 발전량은 기동처럼 빨간 선(마름모). 나머지 모양도 기동과 비슷하게.
      const shapes = { output: 'diamond', temp: 'square', silo: 'triangle', load1: 'circle', load2: 'circle' };
      const offsets = { output: -10, temp: -11, silo: -10, load1: -10, load2: 16 };
      const marker = (shape, cx, cy, color) => shape === 'square' ? `<rect x="${(cx - 3.6).toFixed(1)}" y="${(cy - 3.6).toFixed(1)}" width="7.2" height="7.2" fill="${color}"/>`
        : shape === 'diamond' ? `<path d="M${cx.toFixed(1)} ${(cy - 4.6).toFixed(1)}l4.6 4.6-4.6 4.6-4.6-4.6z" fill="${color}"/>`
        : shape === 'triangle' ? `<path d="M${cx.toFixed(1)} ${(cy - 4.6).toFixed(1)}l4.6 8h-9.2z" fill="${color}"/>`
        : `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="3.8" fill="${color}"/>`;
      // 값 글자는 모아 두었다가 마지막에 겹치지 않게 놓는다(VALUE_LABELS_V1, 기동과 같은 방식). 온도 → 발전량 → Silo → #2 → #1 Load 순서.
      const valueLabels = [], markers = [], rank = { temp: 0, output: 1, silo: 2, load2: 3, load1: 4 };
      const textWidth = text => [...text].reduce((sum, char) => sum + (/[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af\u4e00-\u9fff]/.test(char) ? 11.2 : /[A-Z0-9#()]/.test(char) ? 7.4 : 6.2), 0);
      // 실제 값(DataPARC): 계획 줄에 연결한 실제 곡선(연한 실선) — 실제가 있는 계획 줄은 진한 점선(기동과 같은 방식)
      const overlay = actualOverlay(plan, list, clocks, { x, yLeft, yRight, Y0, Y1, textWidth });
      const lines = M.SHUTDOWN_SERIES.map(item => {
        const y = item.axis === 'left' ? yLeft : yRight;
        // 빈칸은 건너뛰고 입력한 점끼리 잇는다(정지 커브는 2시간 간격 등으로 적는 경우가 많음).
        const points = list.map((hour, index) => [hour, index, plan.series[item.key][String(hour)]]).filter(([, , value]) => finite(value))
          .map(([hour, index, value]) => [x(index), y(value), value, hour]);
        const path = points.length > 1 ? `<polyline points="${points.map(([px, py]) => px.toFixed(1) + ',' + py.toFixed(1)).join(' ')}" fill="none" stroke="${item.color}" stroke-width="2.2" stroke-linejoin="round"${overlay.planned.has(item.key) ? ` stroke-dasharray="${PLAN_DASH}"` : ''}/>` : '';
        // 화면: 점을 누르면 그 표 칸으로(넓은 투명 원으로 누르기 쉽게). 출력은 예전 그대로.
        const open = (px, py, hour) => forPrint || !edit ? '<g>' : `<g class="ssp-goto ssp-pt" data-goto="cell:${item.key}:${hour}"><circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="9" class="ssp-hit"/>`;
        const dots = points.map(([px, py, value, hour], pointIndex) => {
          const repeat = pointIndex > 0 && value === points[pointIndex - 1][2];
          markers.push([px, py]);
          if (showLabels && value !== 0 && (!forPrint || !repeat)) {
            valueLabels.push({ x: px, ay: py, text: M.format(value), cls: 'ssp-value', fill: item.color,
              up: offsets[item.key] < 0 ? offsets[item.key] : -10, below: offsets[item.key] > 0, rank: rank[item.key] ?? 5, repeat });
          }
          return `${open(px, py, hour)}${marker(shapes[item.key], px, py, item.color)}<title>${escape(seriesLabel(item, plan))} ${hour}hr: ${escape(M.format(value, 2))}${item.unit}${forPrint || !edit ? '' : ' · 누르면 표 칸, 위아래로 끌면 값 수정'}</title></g>`;
        }).join('');
        return `<g class="ssd-series-${item.key}">${path}${dots}</g>`;
      }).join('');
      const levels = [], rowGap = forPrint ? 23 : 26; // 출력은 작업 상자 줄 간격을 조금 좁게(A4 한 장)
      const fit = text => { if (textWidth(text) <= 230) return text; let short = text; while (short.length > 1 && textWidth(short + '…') > 230) short = short.slice(0, -1); return short + '…'; };
      const eventTexts = M.shutdownEventTexts(source, calc); // 긴급정비 자동 작업 + 직접 적은 메모
      const events = list.map((hour, index) => [hour, index, String(eventTexts[String(hour)] || '').trim()]).filter(([, , text]) => text).map(([hour, index, text]) => {
        const label = fit(text), width = textWidth(label) + 14, px = x(index);
        const cx = Math.min(Math.max(px, width / 2 + 4), W - width / 2 - 4);
        let level = levels.findIndex(right => right < cx - width / 2 - 4);
        if (level < 0) { level = levels.length; levels.push(0); }
        levels[level] = cx + width / 2;
        const ty = Y1 + 62 + level * rowGap;
        const goto = !forPrint && edit; // 화면: 누르면 그 시간 주요 작업 메모 칸으로
        return `<line x1="${px.toFixed(1)}" x2="${px.toFixed(1)}" y1="${Y0}" y2="${ty - 12}" class="ssp-event-line"/>
          ${goto ? `<g class="ssp-goto" data-goto="event:${hour}">` : ''}<rect x="${(cx - width / 2).toFixed(1)}" y="${ty - 12}" width="${width.toFixed(1)}" height="20" rx="3" class="ssp-event-box"/>
          <text x="${cx.toFixed(1)}" y="${ty + 2}" class="ssp-event-text">${escape(label)}<title>${escape([clocks[index].day, clocks[index].time].filter(Boolean).join(' '))} (${hour}hr) ${escape(text)}</title></text>${goto ? '</g>' : ''}`;
      }).join('');
      // 그래프 화살표(직접 입력): 시작 hr ~ 끝 hr 사이 <--- 내용 --->
      const xHour = hour => X0 + step * (M.hourIndex(list, hour) + 0.5); // 칸을 지웠으면 이웃 칸 사이로
      // 화살표 글자가 그래프 점을 덮지 않게(기동과 같은 방식): 점 자리를 넘기고, 놓은 글자 자리는 값 숫자가 비켜 간다
      const linePoints = M.SHUTDOWN_SERIES.flatMap(item => list.map((hour, index) => [index, plan.series[item.key][String(hour)]])
        .filter(([, value]) => finite(value)).map(([index, value]) => [x(index), (item.axis === 'left' ? yLeft : yRight)(value)]));
      const arrowBoxes = [];
      const arrowMarks = arrowSvg(M.customArrows(plan), { plan, xHour, Y0, Y1, id: 'ssd-arrow', goto: forPrint || !edit ? null : edit.arrowLookup(plan), avoid: linePoints, boxes: arrowBoxes });
      const arrowZones = arrowFillSvg(M.customArrows(plan), { plan, xHour, Y0, Y1 }); // 구간 칠하기(ARROW_COLOR_V1, 기동과 같음)
      const H = Y1 + 56 + levels.length * rowGap + 10;
      const title = plan.title.trim() || '제목 없음';
      const svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${escape(title)} ${calc ? '긴급정비 커브' : '정지 커브'}">
          ${arrowMarkers('ssd-arrow')}
          <text x="4" y="14" class="ssp-axis-title-left" style="text-anchor:start">Temp(℃) / ton</text>
          <text x="${W - 4}" y="14" class="ssp-axis-title-right">Load(%) / MW</text>
          <text x="${X1 + 8}" y="${Y1 + 17}" class="ssp-axis-title-x">hr</text>
          ${arrowZones}${grid}${zeroLine}${overlay.under}<line x1="${X0}" x2="${X1}" y1="${Y1}" y2="${Y1}" class="ssp-baseline"/><line x1="${X1}" x2="${X1}" y1="${Y0}" y2="${Y1}" class="ssp-gridline"/>${xLabels}${arrowMarks}${events}${lines}${overlay.over}${valueText(valueLabels, markers, Y0, Y1, [...arrowBoxes, ...overlay.boxes])}
        </svg>`;
      if (forPrint) return svg;
      return `<figcaption><strong>${escape(title)}</strong>${plan.documentDate ? `<span>${escape(plan.documentDate)}</span>` : ''}</figcaption>
        <div class="ssp-legend">${legendHtml(source)}</div>
        ${svg}`;
    }
    function renderChart() {
      const measured = Math.floor(($('chart').clientWidth || 0) - 24);
      $('chart').innerHTML = chartMarkup(measured >= 700 ? measured : 1100, plotBottom()); // 휴대폰은 낮게
      checkActualKey(); // 범위(정지 시간·칸)·호기가 바뀌었으면 서버에 남은 실제 값을 다시 읽는다
    }
    /* 범례: 긴급정비는 값이 있는 줄만(Day Silo Weight 빈 줄은 뺌) + 실제 값을 그렸으면 '계획 ---- / 실제 ━' */
    function legendItems(plan) {
      const calc = M.emergencyCalc(plan), view = calc ? M.shutdownView(plan) : plan;
      return M.SHUTDOWN_SERIES.filter(item => !calc || Object.values(view.series[item.key] || {}).some(finite));
    }
    function legendHtml(plan) {
      return legendItems(plan).map(item => `<span><i style="background:${item.color}"></i>${escape(seriesLabel(item, plan))}</span>`).join('') + actualLegend(plan);
    }

    /* ---------------- 실제 값(DataPARC 1분 값 — 기동 STARTUP_ACTUAL_V1과 같은 요청·서버 값) ----------------
       - 계획을 열거나 범위(정지 시간·칸)·호기가 바뀌면 서버에 남은 값만 읽는다(GET — 회사 PC 일 없음, 휴대폰도 보임)
       - [DataPARC에서 가져오기](PC·로그인): 표 첫 칸 ~ 마지막 칸 날짜마다 요청 → 회사 PC 처리 → 다시 읽어 그림
       - 항목은 호기 기본값(Cyclone 출구 온도 좌·우 평균, 발전량, #1·#2 Load) + MOV(Tie-out·Tie-in) — M.shutdownActualConfig */
    const OIS_REQUEST_API = '/api/ois-data-requests', ACTUAL_POLL_MS = 4000, ACTUAL_WAIT_MS = 10 * 60000;
    const ACTUAL_OPACITY = '.42', PLAN_DASH = '6 4'; // 실제 곡선(연하게), 실제가 있는 계획 줄(진한 점선) — 기동과 같음
    const waitMs = ms => new Promise(resolve => root.setTimeout(resolve, ms));
    const dayLabel = date => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
    const signed = (value, digits) => { // 보이는 자리에서 0이면 ±0
      const shown = Math.round(Math.abs(value) * 10 ** digits) / 10 ** digits;
      return shown === 0 ? '±0' : `${value > 0 ? '+' : '−'}${M.format(shown, digits)}`;
    };
    let actualSeq = 0, actualFetchSeq = 0, actualTimer = 0;
    const actualActive = item => item?.status === 'pending' || item?.status === 'processing';
    const actualOn = () => Boolean($('actual-show')?.checked && state.actual.data);
    const seriesOf = key => M.SHUTDOWN_SERIES.find(item => item.key === key);
    function actualKeyOf(plan) {
      const window = M.actualWindow(plan);
      return window ? `${window.dates.join(',')}|${M.actualTags(M.shutdownActualConfig(plan)).join(',')}` : '';
    }
    function actualNote(text, kind = '') { state.actual.note = text || ''; state.actual.kind = kind; paintActualBar(); }
    function paintActualBar() {
      const status = $('actual-status'), button = $('actual-fetch');
      if (status) { status.textContent = state.actual.note; status.dataset.state = state.actual.kind; status.hidden = !state.actual.note; }
      if (button) {
        const busy = Boolean(state.actual.job);
        button.disabled = busy || !shared.signedIn() || shared.isPhone();
        button.textContent = busy ? '가져오는 중…' : 'DataPARC에서 가져오기';
        button.title = '표 첫 칸 ~ 마지막 칸 시각의 실제 값을 회사 PC가 DataPARC 1분 값으로 읽어 옵니다(날짜마다 약 1분).\n이미 읽어 둔 지난 날짜는 다시 읽지 않고, 오늘은 10분 넘게 지난 값이면 새로 읽습니다.';
      }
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
      if (!parts.length) return ['아직 가져온 실제 값이 없습니다' + (shared.isPhone() ? ' — PC에서 가져올 수 있습니다.' : ' — [DataPARC에서 가져오기]를 누르세요.'), 'info'];
      const ok = new Set(), failed = new Map();
      for (const part of parts) for (const [tag, entry] of Object.entries(part.tags || {})) {
        if (entry?.status === 'ok') ok.add(tag); else if (!ok.has(tag)) failed.set(tag, entry?.failure || '값 없음');
      }
      const missingDates = window.dates.filter(date => !parts.some(part => part.date === date));
      const bad = tags.filter(tag => !ok.has(tag));
      const last = parts.map(part => String(part.collectedAt || '')).filter(Boolean).sort().pop();
      const notes = [`DataPARC 1분 값${last ? ` · ${M.wallText(Date.parse(last) + 9 * 3600000)}에 읽음` : ''}`];
      if (missingDates.length) notes.push(`${missingDates.map(dayLabel).join(', ')} 값 없음`);
      if (bad.length) notes.push(`못 읽은 TAG ${bad.map(tag => `${tag}${failed.get(tag) ? `(${failed.get(tag)})` : ''}`).join(', ')}`);
      return [notes.join(' · '), missingDates.length || bad.length ? 'warn' : 'done'];
    }
    function afterActual() { renderChart(); paintActualRows(); renderSchedule(); }
    async function loadActualSaved() {
      const plan = state.plan, window = M.actualWindow(plan), tags = M.actualTags(M.shutdownActualConfig(plan)), seq = ++actualSeq;
      if (!window || !window.dates.length || !tags.length || !shared.signedIn()) {
        state.actual.parts = []; state.actual.data = null;
        actualNote(!window || !shared.signedIn() ? '' : '정지 시간이 아직 오지 않았습니다 — 지난 시각부터 실제 값을 볼 수 있습니다.', 'info');
        afterActual(); return;
      }
      try {
        const query = new URLSearchParams({ action: 'startup_actual', dates: window.dates.join(','), tags: tags.join(',') });
        const payload = await shared.request(`${OIS_REQUEST_API}?${query}`);
        if (seq !== actualSeq) return;
        state.actual.parts = Array.isArray(payload.parts) ? payload.parts : [];
        state.actual.data = state.actual.parts.length ? M.actualMerge(state.actual.parts) : null;
        const [text, kind] = actualCoverage(window, tags);
        if (!state.actual.job) actualNote(text, kind);
      } catch (error) {
        if (seq !== actualSeq) return;
        if (!state.actual.job) actualNote(`저장된 실제 값을 읽지 못했습니다: ${error.message}`, 'error');
      }
      afterActual();
    }
    async function fetchActual() {
      if (state.actual.job || shared.isPhone() || !shared.signedIn()) return;
      const plan = state.plan, window = M.actualWindow(plan), config = M.shutdownActualConfig(plan), tags = M.actualTags(config), stepTags = M.actualStepTags(config);
      if (!window) { actualNote(`${plan.emergency ? '정지 시간' : '0시 기준 시각'}을 먼저 적어 주세요.`, 'error'); return; }
      if (!window.dates.length) { actualNote('정지 시간이 아직 오지 않았습니다 — 지난 시각부터 가져올 수 있습니다.', 'info'); return; }
      const gen = planGen, seq = ++actualFetchSeq, started = Date.now();
      state.actual.job = { seq }; paintActualBar();
      try {
        actualNote(`실제 값 요청 · ${window.dates.map(dayLabel).join(', ')} · TAG ${tags.length}개`, 'busy');
        const jobs = [];
        for (const date of window.dates) { // 날짜마다 한 건. 서버가 이미 읽어 둔 결과(같은 TAG, 지난 날짜)는 그대로 돌려준다
          const payload = await shared.request(OIS_REQUEST_API, { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ requestType: 'startup_actual_minute', targetDate: date, tags, stepTags, forceRefresh: false }) });
          if (!payload.item?.id) throw new Error('요청 번호를 받지 못했습니다.');
          jobs.push({ date, item: payload.item });
        }
        while (jobs.some(job => actualActive(job.item)) && Date.now() - started < ACTUAL_WAIT_MS && seq === actualFetchSeq && gen === planGen) {
          const waiting = jobs.filter(job => actualActive(job.item)), claimed = waiting.some(job => job.item.status === 'processing');
          actualNote(`실제 값 ${claimed ? 'DataPARC 조회 중' : '회사 PC 대기'} · ${waiting.map(job => dayLabel(job.date)).join(', ')} · ${Math.round((Date.now() - started) / 1000)}초`, 'busy');
          await waitMs(ACTUAL_POLL_MS);
          for (const job of waiting) {
            try { job.item = (await shared.request(`${OIS_REQUEST_API}?id=${encodeURIComponent(job.item.id)}&compact=1`)).item || job.item; }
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
    /* 실제 곡선(정지 줄 색, 연하게) + MOV 닫힘·열림(Tie-out·Tie-in) 연한 세로선과 아래쪽 글자. planned = 실제를 그린 계획 줄 */
    function actualOverlay(plan, list, clocks, { x, yLeft, yRight, Y0, Y1, textWidth }) {
      const none = { planned: new Set(), under: '', over: '', boxes: [] };
      if (!actualOn()) return none;
      const config = M.shutdownActualConfig(plan), stamps = clocks.map(c => M.wallMs(c.date, c.time));
      const xWall = wall => { const index = M.wallIndex(plan, wall, list, stamps); return index === null ? null : x(index); };
      const planned = new Set(), paths = [];
      for (const item of M.actualShownItems(plan, config)) {
        const series = seriesOf(item.series), y = (series?.axis || item.axis) === 'left' ? yLeft : yRight;
        let d = '', lastX = 0, lastY = 0, lastWall = null, open = false;
        for (const [wall, value] of M.actualItemPoints(item, state.actual.data)) {
          const px = xWall(wall);
          if (px === null) { open = false; continue; }
          const py = Math.min(Math.max(y(value), Y0 - 2), Y1 + 2);
          if (!open || wall - lastWall > 10 * 60000) { d += `M${px.toFixed(1)} ${py.toFixed(1)}`; open = true; lastX = px; lastY = py; } // 10분 넘게 빈 곳은 끊는다
          else if (Math.abs(px - lastX) >= 0.8 || Math.abs(py - lastY) >= 1.2) { d += `L${px.toFixed(1)} ${py.toFixed(1)}`; lastX = px; lastY = py; }
          lastWall = wall;
        }
        if (!d) continue;
        if (item.series) planned.add(item.series);
        paths.push(`<path d="${d}" fill="none" stroke="${series?.color || item.color}" stroke-width="2.6" stroke-opacity="${ACTUAL_OPACITY}" stroke-linejoin="round" stroke-linecap="round" class="ssp-actual-line"><title>${escape(`실제 ${series ? seriesLabel(series, plan) : item.name} (${item.tags.join(' · ')})`)}</title></path>`);
      }
      // Tie-out·Tie-in(Main Steam Supply MOV 닫힘·열림): 여럿이면 주요 작업 메모 'Tie-out' hr에 가장 가까운 것
      const window = M.actualWindow(plan), tieOutHour = M.tieOutHour(plan);
      const tieClock = finite(tieOutHour) ? M.columnClocks(plan, [tieOutHour])[0] : null;
      const marks = M.actualMarks(config, state.actual.data, window ? { start: window.start, end: window.end } : null,
        { tieOut: tieClock ? M.wallMs(tieClock.date, tieClock.time) : Number.NaN });
      const lines = [], labels = [], boxes = [];
      let lastRight = -Infinity, lift = 0;
      for (const [wall, name, color] of [[marks.tieOut, 'Tie-out', '#475569'], [marks.tieIn, 'Tie-in', '#2563eb']].filter(([wall]) => finite(wall)).sort((a, b) => a[0] - b[0])) {
        const px = xWall(wall);
        if (px === null) continue;
        lines.push(`<line x1="${px.toFixed(1)}" x2="${px.toFixed(1)}" y1="${Y0}" y2="${Y1}" stroke="${color}" stroke-width="1.6" opacity=".45" class="ssp-actual-mark-line"/>`);
        const label = `실제 ${name} ${M.wallText(wall).slice(-5)}`, width = textWidth(label) * 0.86 + 10;
        lift = px - width / 2 < lastRight + 4 ? lift + 1 : 0;
        lastRight = px + width / 2;
        const ly = Y1 - 6 - lift * 17;
        boxes.push({ l: px - width / 2, r: px + width / 2, t: ly - 11, b: ly + 4 });
        labels.push(`<g class="ssp-actual-mark"><rect x="${(px - width / 2).toFixed(1)}" y="${(ly - 11).toFixed(1)}" width="${width.toFixed(1)}" height="15" rx="3" fill="#fff" stroke="${color}" stroke-width=".9"/><text x="${px.toFixed(1)}" y="${ly.toFixed(1)}" fill="${color}" class="ssp-actual-mark-text">${escape(label)}</text><title>${escape(`실제 ${name} ${M.wallText(wall)} (Main Steam Supply MOV ${name === 'Tie-out' ? '닫힘' : '열림'})`)}</title></g>`);
      }
      return { planned, under: lines.join(''), over: paths.join('') + labels.join(''), boxes };
    }
    function actualLegend(plan) {
      if (!actualOn()) return '';
      const view = M.shutdownView(plan), window = M.actualWindow(view);
      const drawn = window && M.actualShownItems(view, M.shutdownActualConfig(view))
        .some(item => M.actualItemPoints(item, state.actual.data).some(([wall]) => wall >= window.start && wall <= window.end));
      // 선 모양은 CSS로(휴대폰 그래프는 svg 너비를 고정하므로 범례 안에 svg를 쓰지 않음): 계획 진한 점선 · 실제 연한 선
      return drawn ? '<span class="ssp-legend-actual"><span><i class="ssp-legend-plan-line" aria-hidden="true"></i>계획</span><span><i class="ssp-legend-actual-line" aria-hidden="true"></i>실제</span></span>' : '';
    }
    /* 표: 계획 줄 아래 '실제' 줄(값 + 차이). 입력 칸이 없어 표 이동·고르기와 상관없다 */
    function paintActualRows() {
      const table = $('grid');
      if (!table) return;
      table.querySelectorAll('tr.ssp-row-actual').forEach(row => row.remove());
      if (!actualOn()) return;
      const plan = M.shutdownView(state.plan), list = M.hours(plan), clocks = M.columnClocks(plan, list);
      for (const item of M.actualShownItems(plan, M.shutdownActualConfig(plan))) {
        const series = seriesOf(item.series);
        const cells = M.actualCompare(plan, item, M.actualItemPoints(item, state.actual.data), list);
        if (!series || !cells.some(cell => finite(cell.actual))) continue;
        const digits = item.unit === '℃' ? 0 : 1, row = document.createElement('tr');
        row.className = `ssp-row-actual is-${item.series}`;
        row.innerHTML = `<th scope="row" title="${escape(`실제 ${seriesLabel(series, plan)} · ${item.tags.join(', ')}${item.tags.length > 1 ? ' 평균' : ''}`)}"><span class="ssp-actual-swatch" style="background:${series.color}"></span>실제 <small>${escape(item.unit)}</small></th>` +
          cells.map((cell, index) => {
            const cls = [cell.hour === 0 ? 'is-zero' : '', 'ssp-actual-cell'].filter(Boolean).join(' ');
            if (!finite(cell.actual)) return `<td class="${cls}"></td>`;
            const at = [clocks[index].day, clocks[index].time].filter(Boolean).join(' ');
            const title = `${at} 실제 ${M.format(cell.actual, digits)}${item.unit}${finite(cell.plan) ? ` · 계획 ${M.format(cell.plan, digits)} · 차이 ${signed(cell.diff, digits)}` : ''}`;
            const text = finite(cell.diff) ? signed(cell.diff, digits) : '';
            const diff = text ? `<span class="ssp-actual-diff${text === '±0' ? '' : cell.diff > 0 ? ' is-up' : ' is-down'}">${text}</span>` : '';
            return `<td class="${cls}" title="${escape(title)}"><span class="ssp-actual-value">${escape(M.format(cell.actual, digits))}</span>${diff}</td>`;
          }).join('');
        const anchor = table.querySelector(`tbody tr.ssd-row-${item.series}`);
        if (anchor) anchor.after(row); else table.tBodies[0]?.append(row);
      }
    }

    /* ---------------- 긴급정비 자동 계산 칸(EMERGENCY_CURVE_V1) ----------------
       주요 작업 예상 시각(실제 값이 있으면 실제로 그 온도에 닿은 시각), 냉각속도 표(+ 기준 온도에서 끊어 계산), 주요 작업 온도, Load Curve,
       엑셀 '※ 냉각속도(기준)' 참고 메모. 휴대폰은 예상 시각·참고만(보기 전용) */
    const EMERG_TABLES = {
      cooling: { limit: M.EMERGENCY_LIMITS.cooling, fields: [['from', '기준 온도', '℃ 이상', M.EMERGENCY_LIMITS.tempMax], ['rate', '냉각속도', '℃/h', M.EMERGENCY_LIMITS.rateMax], ['note', '비고', '', 0]], blank: () => ({ from: null, rate: null, note: '' }) },
      tasks: { limit: M.EMERGENCY_LIMITS.tasks, fields: [['temp', '온도', '℃', M.EMERGENCY_LIMITS.tempMax], ['text', '주요 작업', '', 0]], blank: () => ({ temp: null, text: '' }) },
      loadCurve: { limit: M.EMERGENCY_LIMITS.loadCurve, fields: [['load', 'Load', '%', M.EMERGENCY_LIMITS.loadMax], ['output', '발전량', 'MW', M.EMERGENCY_LIMITS.outputMax], ['temp', 'Cyclone Out', '℃', M.EMERGENCY_LIMITS.tempMax]], blank: () => ({ load: null, output: null, temp: null }) }
    };
    const hoursText = value => M.format(value, Math.abs(value) < 10 ? 1 : 0);
    /* 주요 작업 예상 시각: 화면 = 세로 표(온도·작업·계획·실제), 출력 = 엑셀 VBA 카드처럼 작업마다 한 칸인 가로 표(날짜·시각·hr) */
    function scheduleHtml(strip = false) {
      const plan = state.plan, calc = M.emergencyCalc(plan);
      if (!calc) return '';
      const list = M.hours(plan), clocks = M.columnClocks(plan, list), zero = list.indexOf(0);
      const stopWall = zero >= 0 ? M.wallMs(clocks[zero].date, clocks[zero].time) : Number.NaN;
      const view = M.shutdownView(plan);
      const tempItem = actualOn() ? M.actualShownItems(view, M.shutdownActualConfig(view)).find(item => item.series === 'temp') : null;
      const points = tempItem ? M.actualItemPoints(tempItem, state.actual.data) : null;
      const items = calc.schedule.map(item => {
        const index = item.hour === null ? -1 : list.indexOf(item.hour);
        const at = index >= 0 ? [clocks[index].day, clocks[index].time].filter(Boolean).join(' ') : '';
        const planned = index >= 0 ? `${escape(at || '시각 없음')} <small>(${item.hour}hr)</small>` : '<span class="ssd-muted">표 범위 밖</span>';
        const reached = points ? M.emergencyReached(points, stopWall, item.temp) : null;
        const actual = reached !== null ? `${escape(M.wallText(reached))} <small>(${hoursText((reached - stopWall) / 3600000)}hr)</small>` : '<span class="ssd-muted">아직</span>';
        return { temp: `${escape(M.format(item.temp, 0))}℃`, text: escape(item.text), planned, actual, first: item.hour === 0 };
      });
      if (strip) {
        if (!items.length) return '';
        const row = (label, key) => `<tr><th scope="row">${label}</th>${items.map(item => `<td${item.first ? ' class="is-first"' : ''}>${item[key]}</td>`).join('')}</tr>`;
        return `<table class="ssd-emerg-strip"><tbody>${row('주요 작업', 'text')}${row('온도', 'temp')}${row('계획 예상 시각', 'planned')}${points ? row('실제 도달', 'actual') : ''}</tbody></table>`;
      }
      const rows = items.map(item => `<tr${item.first ? ' class="is-first"' : ''}><td class="n">${item.temp}</td><td>${item.text}</td><td>${item.planned}</td>${points ? `<td>${item.actual}</td>` : ''}</tr>`).join('');
      return `<table class="ssd-emerg-schedule"><thead><tr><th>온도</th><th>주요 작업</th><th>계획 <small>예상 시각</small></th>${points ? '<th>실제 <small>그 온도에 닿은 시각</small></th>' : ''}</tr></thead>
        <tbody>${rows || '<tr><td colspan="4" class="ssd-muted">주요 작업 온도 표가 비어 있습니다.</td></tr>'}</tbody></table>`;
    }
    function renderSchedule() {
      const box = pane.querySelector('[data-ssd-emerg-schedule]');
      if (box) box.innerHTML = scheduleHtml();
    }
    function emergTable(name, rows, extra = '') {
      const spec = EMERG_TABLES[name];
      const head = spec.fields.map(([, label, unit]) => `<th>${escape(label)}${unit ? ` <small>${escape(unit)}</small>` : ''}</th>`).join('');
      const body = rows.map((row, index) => `<tr>${spec.fields.map(([field, label, unit]) => {
        const value = row[field], text = typeof value === 'number' ? String(value) : (value ?? '');
        const numeric = field !== 'note' && field !== 'text';
        return `<td><input type="text" ${numeric ? 'inputmode="decimal"' : `maxlength="${M.EMERGENCY_LIMITS.noteChars}"`} autocomplete="off" data-ssd-emerg-field="${name}:${field}" data-index="${index}" value="${escape(text)}" aria-label="${escape(`${label} ${index + 1}행${unit ? ` (${unit})` : ''}`)}"></td>`;
      }).join('')}<td class="ssp-row-action"><button type="button" data-ssd-emerg-remove="${name}:${index}" title="이 줄 지우기" aria-label="${index + 1}행 지우기">×</button></td></tr>`).join('');
      return `<table class="ssd-emerg-table is-${name}"><thead><tr>${head}<th><span class="ssp-sr-only">지우기</span></th></tr></thead><tbody>${body || `<tr><td colspan="${spec.fields.length + 1}" class="ssd-muted">줄이 없습니다 — [줄 추가]</td></tr>`}</tbody></table>
        <div class="ssd-emerg-row-tools"><button type="button" data-ssd-emerg-add="${name}"${rows.length >= spec.limit ? ' disabled' : ''}>줄 추가</button>${extra}</div>`;
    }
    function renderEmergency() {
      const box = $('emerg'), emergency = state.plan.emergency;
      box.hidden = !emergency;
      if (!emergency) { box.innerHTML = ''; return; }
      clearInvalid(key => key.startsWith('emerg:'));
      box.innerHTML = `<div class="ssd-emerg-head"><h4>긴급정비 자동 계산 <small>엑셀 '표준 긴급정비 커브'와 같은 계산 · 기준을 고치면 그래프·표가 바로 바뀜 · [저장]으로 계획과 함께 남음</small></h4>
          <div class="ssd-emerg-actions"><button type="button" data-ssd-emerg-reset title="냉각속도 표·주요 작업 온도·Load Curve를 엑셀 표준값으로 되돌립니다(온도 보정·Load는 그대로)">표준값으로</button>
            <button type="button" data-ssd-emerg-off title="지금 계산된 발전량·온도·주요 작업을 표에 남기고 자동 계산을 끕니다(그 뒤로는 직접 고침)">자동 계산 끄기</button></div></div>
        <div class="ssd-emerg-grid">
          <div class="ssd-emerg-card is-schedule"><h5>주요 작업 예상 시각 <small>계획 온도가 작업 온도에 처음 닿는 칸(엑셀 '주요 작업 내용')</small></h5><div data-ssd-emerg-schedule>${scheduleHtml()}</div></div>
          <div class="ssd-emerg-card ssd-emerg-edit is-cooling"><h5>냉각속도 표 <small>앞 칸 온도가 기준 이상이면 그 냉각속도(엑셀 LOOKUP)</small></h5>
            ${emergTable('cooling', emergency.cooling || [], `<label class="ssp-check" title="엑셀 메모(냉각속도 테이블의 기준점에서 끊어주는 것이 좋음)처럼, 칸 사이에서 기준 온도를 지나면 그 아래 냉각속도로 바꿔 계산합니다.&#10;끄면 엑셀과 같은 계산(앞 칸 온도의 냉각속도로 칸 끝까지)"><input type="checkbox" data-ssd-emerg-split${emergency.split ? ' checked' : ''}>기준 온도에서 끊어 계산</label>`)}</div>
          <div class="ssd-emerg-card ssd-emerg-edit is-tasks"><h5>주요 작업 온도 <small>계획 온도가 이 온도 이하가 되는 첫 칸에 작업 표시</small></h5>${emergTable('tasks', emergency.tasks || [])}</div>
          <div class="ssd-emerg-card ssd-emerg-edit is-load"><h5>Load Curve <small>Load 이하 가장 큰 줄: 발전량(두 호기 평균), Cyclone Out(낮은 Load)</small></h5>${emergTable('loadCurve', emergency.loadCurve || [])}</div>
          <div class="ssd-emerg-card is-ref"><h5>※ 냉각속도(기준) <small>엑셀 참고 메모</small></h5>
            <table class="ssd-emerg-max"><tbody><tr><th>850 → 600℃</th><td>100℃/h</td></tr><tr><th>600 → 180℃</th><td>40℃/h</td></tr></tbody></table>
            <ul>${M.EMERGENCY_REFERENCES.map(text => `<li>${escape(text)}</li>`).join('')}</ul></div>
        </div>`;
    }
    /* 기준 표 칸 하나: 숫자 칸은 범위를 넘거나 숫자가 아니면 빨간 칸(저장 막음), 글 칸은 60자 */
    function updateEmergField(input) {
      const emergency = state.plan.emergency;
      if (!emergency) return;
      const [name, field] = input.dataset.ssdEmergField.split(':'), index = Number(input.dataset.index);
      const spec = EMERG_TABLES[name], row = emergency[name]?.[index];
      if (!spec || !row) return;
      const max = spec.fields.find(([key]) => key === field)?.[3] ?? 0;
      if (field === 'note' || field === 'text') row[field] = input.value.slice(0, M.EMERGENCY_LIMITS.noteChars);
      else {
        const value = M.parseNumber(input.value), bad = Number.isNaN(value) || (value !== null && (value < 0 || value > max));
        markInvalid(`emerg:${name}:${field}:${index}`, input, bad);
        if (!bad) row[field] = value;
      }
      syncAutoCells(); state.message = ''; renderChart(); renderStatus();
    }
    function emergencyChanged(message) {
      renderEmergency(); syncAutoCells(); renderChart(); renderStatus();
      if (message) setMessage(message, 'dirty');
    }
    /* 새 긴급정비 커브: 엑셀 칸(-4 ~ 32hr)·Load·기준 표 그대로, 정지 시간을 넣으면 제목·시각이 따라온다.
       상황 고르기 창이 있으면 그 창을 긴급정비가 골라진 채로 연다(정지 시간·호기를 창에서 바로 — SITUATION_PICKER_V1) */
    function newEmergency(button) {
      if (shared.situationDialog && M.standardPlan) { openSituation(button, 'std:excel:emergency'); return; }
      if (!confirmDiscard('긴급정비 커브를 새로 만들면')) return;
      applyPlan(null, M.newEmergencyPlan(state.plan.unit || 'unit2', todayKst(), ''));
      setMessage(EMERGENCY_MADE, 'dirty');
      $('meta="baseTime"').focus();
    }
    const EMERGENCY_MADE = '긴급정비 커브: 정지 시간(0시)과 호기를 넣으면 Cyclone Out 온도·발전량·주요 작업 시각이 자동으로 계산됩니다 · 정지 호기 Load·온도 보정·기준 표도 고칠 수 있습니다';
    /* [새 계획] → 상황 고르기 창(기동 탭과 같은 창). 만든 계획은 '저장 전' */
    function openSituation(button, preselect = '') {
      if (!shared.situationDialog || !M.standardPlan) { // 예전 기동 파일이면 원래처럼 빈 계획
        if (!confirmDiscard('새 계획을 열면')) return;
        applyPlan(null, freshPlan()); setMessage(''); $('meta="title"').focus();
        return;
      }
      shared.situationDialog({ kind: KIND, unit: state.plan.unit, list: state.list, request: shared.request, preselect, returnFocus: button, onCreate: (plan, info) => {
        if (!confirmDiscard('새 계획을 만들면')) return false;
        state.autoOpen = false;
        applyPlan(null, plan);
        state.saved = M.shutdownWithDefaults(M.newShutdownPlan(plan.unit, todayKst())); // 저장 전 새 계획
        const emergency = Boolean(plan.emergency) && info.source === 'standard';
        setMessage(emergency ? `${EMERGENCY_MADE}${info.baseTime ? '' : ' · 정지 시간(0시)부터 넣으세요'}` : shared.situationMade(plan, info), 'dirty');
        root.setTimeout(() => { const field = emergency && !info.baseTime ? $('meta="baseTime"') : $('meta="title"'); field?.focus(); if (!emergency) field?.select(); }, 0);
      } });
    }
    function openTemplate(button) {
      if (!state.current || isDirty() || !shared.templateDialog) return;
      shared.templateDialog({ kind: KIND, current: state.current, plan: state.plan, request: shared.request, requestId: shared.requestId, returnFocus: button,
        onDone: item => setMessage(`팀 표준 '${item?.name || ''}'(으)로 등록했습니다 · [새 계획]에서 '${shared.situationName(item?.situation)}'을(를) 고르면 모두가 볼 수 있습니다`, 'saved') });
    }
    /* 자동 계산 끄기: 계산된 발전량·온도·작업 글자를 표에 남기고 emergency를 뺀다(그 뒤는 보통 정지 커브처럼 직접 고침) */
    function emergencyOff() {
      const calc = M.emergencyCalc(state.plan);
      if (!calc || !root.confirm('자동 계산을 끄면 지금 계산된 발전량·Cyclone Out Temp·주요 작업이 표에 그대로 남고, 그 뒤로는 직접 고칩니다. 끌까요?')) return;
      const plan = state.plan;
      plan.series.output = { ...calc.output }; plan.series.temp = { ...calc.temp };
      plan.events = { ...M.shutdownEventTexts(plan, calc) };
      delete plan.emergency;
      clearInvalid(key => key.startsWith('emerg:') || key.startsWith('curve:corr:'));
      renderMeta(); renderGrid(); renderEmergency(); renderChart(); renderStatus();
      setMessage('자동 계산을 껐습니다 · 계산 값은 표에 남았습니다 · 저장해야 반영 · Ctrl+Z로 되돌리기', 'dirty');
    }

    /* ---------------- 출력(인쇄·PDF 저장·미리보기): 기동과 같은 보고서 모양 ----------------
       정지 커브: A4 가로 한 장 — 제목, 범례, 그래프, 개요·참고 사항, 작성/출력 정보.
       Bed Ash 배출: A4 세로(길면 여러 장) — 요약, 배출 기록 표, 최종 잔량, 메모. */
    function curvePrintHtml() {
      const plan = state.plan, emergency = Boolean(M.emergencyCalc(plan)), title = plan.title.trim() || (emergency ? '긴급정비 커브' : '정지 커브');
      const sub = [unitLabel(plan.unit), plan.documentDate && `작성일 ${plan.documentDate}`,
        plan.baseTime && `${emergency ? '정지 시간' : '0시 기준(Boiler 정지)'} ${plan.baseTime.replace('T', ' ')}`].filter(Boolean).join(' · ');
      const legend = legendHtml(plan);
      // 긴급정비: 그래프 아래 주요 작업 예상 시각 표(엑셀 VBA '주요 작업 내용 삽입' 카드처럼 날짜·시각·hr·작업)
      const strip = emergency ? scheduleHtml(true) : '';
      const schedule = strip ? `<div class="ssd-report-schedule"><h2 class="ssp-report-title">주요 작업 예상 시각</h2>${strip}</div>` : '';
      const bottom = schedule + reportBottom(plan);
      const svg = chartMarkup(1060, bottom ? 296 : 370, true); // A4 가로 한 장에 들어가게
      const body = `<div class="ssp ssp-report">
        <header class="ssp-report-head"><div><p class="ssp-report-kicker is-shutdown">정지 커브</p><h1>${escape(title)}</h1><p>${escape(sub)}</p></div></header>
        <div class="ssp-report-legend">${legend}</div>
        <figure class="ssp-chart ssp-report-chart">${svg}</figure>
        ${bottom}
        ${reportFoot(state.current)}
      </div>`;
      return reportDoc(title, 'landscape', body);
    }
    function ashPrintHtml() {
      const plan = state.plan, ash = plan.bedAsh, surge = ash.surgeBin, unit = unitLabel(plan.unit);
      const totals = M.bedAshTotals(ash.rows), final = M.finalRemaining(ash);
      const num = (value, digits = 2) => finite(value) ? escape(M.format(value, digits)) : '';
      const at = (date, clock) => [shortDate(date) || date || '', clock || ''].filter(Boolean).join(' ');
      const cards = [['배출 합계', num(totals.total), 'ton'], ['배출 기록', totals.rows.length ? String(totals.rows.length) : '', '건'],
        ['Surge Bin 잔량', num(surge.remaining), 'ton'], ['Material Bin 잔량', final.materialBin ? num(final.materialBin.value) : '', 'ton'],
        ['Ash Silo 잔량', final.ashSilo ? num(final.ashSilo.value) : '', 'ton'], ['Total 잔량', num(final.total), 'ton']];
      const sub = [plan.title.trim(), plan.documentDate && `작성일 ${plan.documentDate}`].filter(Boolean).join(' · ');
      const sub2 = plan.baseTime ? `0시 기준(Boiler 정지) ${plan.baseTime.replace('T', ' ')}` : '';
      const rows = totals.rows.length ? totals.rows.map(row => `<tr><td>${escape(shortDate(row.date) || row.date || '')}</td><td class="c">${escape(row.clock || '')}</td><td class="n">${num(row.materialBin)}</td><td class="n">${num(row.ashSilo)}</td><td class="n">${num(row.discharged)}</td><td class="n b">${row.cumulative === null ? '' : num(row.cumulative)}</td><td>${escape(row.note || '')}</td></tr>`).join('')
        : '<tr><td colspan="7" class="c muted">배출 기록이 없습니다.</td></tr>';
      const finals = [['Bed Ash Surge Bin', surge.remaining, surge.date || surge.clock ? `수기 입력 · 확인 ${at(surge.date, surge.clock)}` : '수기 입력'],
        ['Bed Material Bin', final.materialBin?.value, final.materialBin ? `배출 기록 마지막 값 · ${at(final.materialBin.date, final.materialBin.clock)}` : '배출 기록에 값 없음'],
        ['Bed Ash Silo', final.ashSilo?.value, final.ashSilo ? `배출 기록 마지막 값 · ${at(final.ashSilo.date, final.ashSilo.clock)}` : '배출 기록에 값 없음']];
      const note = String(surge.note || '').trim();
      const body = `<div class="ssp ssp-report ssp-report-portrait">
        <header class="ssp-report-head"><div><p class="ssp-report-kicker is-shutdown">Bed Ash 배출</p><h1>#${unitNo(plan.unit)}호기 Bed Ash 배출 기록</h1>${sub ? `<p>${escape(sub)}</p>` : ''}${sub2 ? `<p>${escape(sub2)}</p>` : ''}</div></header>
        <div class="ssp-report-cards">${cards.map(([label, value, unitText]) => `<div><span>${escape(label)}</span><strong>${value || '—'}${value && unitText ? `<small>${unitText}</small>` : ''}</strong></div>`).join('')}</div>
        <h2 class="ssp-report-title">Bed Ash 배출 기록 <small>${escape(unit)} · 누적 배출 = 위에서부터 배출량 합계</small></h2>
        <table class="ssp-report-table ssp-report-ash"><thead><tr><th>날짜</th><th class="c">시간</th><th class="n">Bed Material Bin <small>ton</small></th><th class="n">Bed Ash Silo <small>ton</small></th><th class="n">배출량 <small>ton</small></th><th class="n">누적 배출 <small>ton</small></th><th>비고</th></tr></thead>
          <tbody>${rows}</tbody>
          <tfoot><tr><th colspan="4">합계</th><td class="n b">${num(totals.total)}</td><td></td><td></td></tr></tfoot></table>
        <h2 class="ssp-report-title">최종 잔량 <small>배출 완료 후 · Total = Surge Bin + Bed Material Bin + Bed Ash Silo</small></h2>
        <table class="ssp-report-table ssp-report-final"><thead><tr><th>구분</th><th class="n">잔량 <small>ton</small></th><th>기준</th></tr></thead>
          <tbody>${finals.map(([label, value, basis]) => `<tr><td>${escape(label)}</td><td class="n b">${num(value) || '—'}</td><td class="muted">${escape(basis)}</td></tr>`).join('')}</tbody>
          <tfoot><tr><th>Total 잔량</th><td class="n b">${num(final.total) || '—'}</td><td></td></tr></tfoot></table>
        ${note ? `<h2 class="ssp-report-title">메모</h2><div class="ssp-report-memos is-single"><div class="ssp-report-box"><p>${escape(note).replace(/\n/g, '<br>')}</p></div></div>` : ''}
        ${reportFoot(state.current)}
      </div>`;
      return reportDoc(`#${unitNo(plan.unit)}호기 Bed Ash 배출 기록`, 'portrait', body);
    }
    const curvePdfName = () => pdfName(state.plan.title.trim() || '정지 커브');
    const ashPdfName = () => pdfName(`${state.plan.title.trim() ? state.plan.title.trim() + ' - ' : `#${unitNo(state.plan.unit)}호기 `}Bed Ash 배출`);
    const pdfError = message => setMessage(message, 'error');
    function openPreview(kind = 'curve') {
      const portrait = kind === 'bedash';
      previewDoc(portrait ? ashPrintHtml() : curvePrintHtml(), { portrait, filename: portrait ? ashPdfName() : curvePdfName(), onError: pdfError,
        returnFocus: pane.querySelector(portrait ? '[data-ssd-ash-preview]' : '[data-ssd-preview]') });
    }

    /* ---------------- Bed Ash 배출 ---------------- */
    function renderBedAsh() {
      const totals = M.bedAshTotals(state.plan.bedAsh.rows);
      const cell = (row, index, key, column, attrs, label) => `<td><input type="text" autocomplete="off" ${attrs} data-ssd-ash="${key}" data-index="${index}" data-r="${index}" data-c="${column}" value="${escape(finite(row[key]) ? String(row[key]) : (typeof row[key] === 'string' ? row[key] : ''))}" aria-label="${index + 1}행 ${label}"></td>`;
      const rows = totals.rows.map((row, index) => `<tr>
        ${cell(row, index, 'date', 0, 'inputmode="numeric" maxlength="16" placeholder="1220"', '날짜')}
        ${cell(row, index, 'clock', 1, 'inputmode="numeric" maxlength="10" placeholder="1900"', '시간')}
        ${cell(row, index, 'materialBin', 2, 'inputmode="decimal"', 'Bed Material Bin Level')}
        ${cell(row, index, 'ashSilo', 3, 'inputmode="decimal"', 'Bed Ash Silo Level')}
        ${cell(row, index, 'discharged', 4, 'inputmode="decimal"', '배출량(ton)')}
        <td class="ssp-stock" data-ssd-cumulative="${index}">${row.cumulative === null ? '—' : escape(M.format(row.cumulative, 2))}</td>
        ${cell(row, index, 'note', 5, 'maxlength="60"', '비고')}
        <td class="ssp-row-action"><button type="button" data-ssd-bedash-remove="${index}" aria-label="${index + 1}행 삭제" title="행 삭제">×</button></td></tr>`).join('');
      $('bedash').innerHTML = `<caption class="ssp-sr-only">Bed Ash 배출 기록</caption>
        <thead><tr><th scope="col">날짜</th><th scope="col">시간</th><th scope="col"><span class="ssd-head-long">Bed </span>Material<span class="ssd-head-long"> Bin</span><br><small>ton</small></th><th scope="col"><span class="ssd-head-long">Bed Ash </span>Silo<br><small>ton</small></th><th scope="col">배출량 <small>ton</small></th><th scope="col">누적 배출 <small>ton</small></th><th scope="col">비고</th><th scope="col"><span class="ssp-sr-only">삭제</span></th></tr></thead>
        <tbody>${rows || '<tr><td colspan="8" class="ssp-empty-row">행 추가를 눌러 배출 기록을 시작하세요.</td></tr>'}</tbody>
        <tfoot><tr><th scope="row" colspan="4">합계</th><td data-ssd-ash-total>${totals.total === null ? '' : escape(M.format(totals.total, 2))}</td><td></td><td colspan="2"></td></tr></tfoot>`;
      clearInvalid(key => key.startsWith('ash:'));
      [...state.pending].filter(key => key.startsWith('ash:')).forEach(key => state.pending.delete(key));
    }
    function renderAshTotals() {
      const totals = M.bedAshTotals(state.plan.bedAsh.rows);
      totals.rows.forEach((row, index) => { const cell = pane.querySelector(`[data-ssd-cumulative="${index}"]`); if (cell) cell.textContent = row.cumulative === null ? '—' : M.format(row.cumulative, 2); });
      const total = pane.querySelector('[data-ssd-ash-total]');
      if (total) total.textContent = totals.total === null ? '' : M.format(totals.total, 2);
      renderFinalTotal();
    }
    function updateAshCell(input, committing) {
      const index = Number(input.dataset.index), key = input.dataset.ssdAsh, row = state.plan.bedAsh.rows[index];
      if (!row) return;
      if (key === 'date' || key === 'clock') {
        if (!committing) { state.pending.add(`ash:${key}:${index}`); state.message = ''; renderStatus(); return; }
        state.pending.delete(`ash:${key}:${index}`);
        if (commitDateClock(state.plan.bedAsh.rows, index, key, input, `ash:${key}:${index}`) === 'date-filled') {
          const dateInput = pane.querySelector(`[data-ssd-ash="date"][data-index="${index}"]`);
          if (dateInput) { dateInput.value = row.date; markInvalid(`ash:date:${index}`, dateInput, false); }
        }
      } else if (key === 'note') row.note = input.value.slice(0, 60);
      else {
        const value = M.parseNumber(input.value);
        markInvalid(`ash:${key}:${index}`, input, Number.isNaN(value));
        if (!Number.isNaN(value)) row[key] = value;
      }
      state.message = ''; renderAshTotals(); renderStatus();
    }
    function renderSurge() {
      const surge = state.plan.bedAsh.surgeBin;
      pane.querySelectorAll('[data-ssd-surge]').forEach(input => {
        if (document.activeElement === input) return;
        const value = surge[input.dataset.ssdSurge];
        input.value = finite(value) ? String(value) : (value || '');
        markInvalid(`surge:${input.dataset.ssdSurge}`, input, false);
      });
      renderFinalTotal();
    }
    /* Bed Material Bin·Bed Ash Silo는 왼쪽 배출 기록 표의 마지막 값, Surge Bin은 수기 입력. */
    function renderFinalTotal() {
      const final = M.finalRemaining(state.plan.bedAsh);
      for (const key of ['materialBin', 'ashSilo']) {
        const item = final[key];
        $(`final="${key}"`).textContent = item ? `${M.format(item.value, 2)} ton` : '—';
        $(`final-from="${key}"`).textContent = item ? `표 마지막 기록${item.clock ? ' ' + (item.date ? `${Number(item.date.slice(5, 7))}/${Number(item.date.slice(8, 10))} ` : '') + item.clock : ''}` : '표에 기록 없음';
      }
      $('final-total').textContent = final.total === null ? '—' : `${M.format(final.total, 2)} ton`;
    }
    function updateSurge(input, committing) {
      const key = input.dataset.ssdSurge, surge = state.plan.bedAsh.surgeBin;
      if (key === 'note') surge.note = input.value.slice(0, 200);
      else if (key === 'remaining') {
        const value = M.parseNumber(input.value);
        markInvalid('surge:remaining', input, Number.isNaN(value));
        if (!Number.isNaN(value)) surge.remaining = value;
        renderFinalTotal();
      } else {
        if (!committing) { state.pending.add(`surge:${key}`); state.message = ''; renderStatus(); return; }
        state.pending.delete(`surge:${key}`);
        const parsed = key === 'date' ? M.parseDateText(input.value, (state.plan.documentDate || todayKst()).slice(0, 4)) : M.parseClock(input.value);
        markInvalid(`surge:${key}`, input, parsed === false);
        if (parsed !== false) { surge[key] = parsed || ''; input.value = surge[key]; }
      }
      state.message = ''; renderStatus();
    }

    function renderArrows() { $('arrows').innerHTML = arrowTable(state.plan.arrows, 'ssd'); }
    /* 표 칸 지우기·더하기(기동과 같은 방식) */
    function afterColumns(message) {
      clearInvalid(key => key.startsWith('curve:'));
      renderMeta(); renderGrid(); renderSchedule(); renderChart(); renderStatus();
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
    function updateArrowCell(input) {
      const key = input.dataset.ssdArrowField, ok = readArrowCell(state.plan, input, key);
      markInvalid(`arrow:${key}:${input.dataset.index}`, input, !ok);
      if (!ok) { setMessage(`화살표 hour는 ${M.LIMITS.hourMin}~${M.LIMITS.hourMax} 사이 숫자로 적어 주세요.`, 'error'); return; }
      state.message = ''; renderChart(); renderStatus();
    }
    /* 표 '일'·'시간' 칸: 칸을 벗어날 때 읽는다(기동과 같은 방식) */
    function commitClockCell(input) {
      const kind = input.dataset.ssdClock, hour = input.dataset.hour;
      state.pending.delete(`clock:${kind}:${hour}`);
      const ok = readClockCell(state.plan, input, 'ssd');
      markInvalid(`curve:clock:${kind}:${hour}`, input, !ok);
      if (!ok) { setMessage(clockError(kind), 'error'); return; }
      syncClockCells($('grid'), state.plan, 'ssd');
      state.message = ''; renderSchedule(); renderChart(); renderStatus();
    }
    function renderAll() { renderList(); renderMeta(); renderGrid(); renderEmergency(); renderArrows(); renderChart(); renderBedAsh(); renderSurge(); paintActualBar(); renderStatus(); }

    /* ---------------- 이벤트 ---------------- */
    pane.addEventListener('input', event => {
      const input = event.target;
      if (input.matches('[data-ssd-meta="title"]')) { state.plan.title = input.value; state.message = ''; renderChart(); renderStatus(); }
      else if (input.matches('[data-ssd-meta="notes"]')) { state.plan.notes = input.value; state.message = ''; renderStatus(); }
      else if (input.matches('[data-ssd-meta="overview"]')) { state.plan.overview = input.value.slice(0, 2000); state.message = ''; renderStatus(); }
      else if (input.matches('[data-ssd-cell]')) updateCurveCell(input);
      else if (input.matches('[data-ssd-corr]')) updateCorrCell(input); // 긴급정비 온도 보정
      else if (input.matches('[data-ssd-emerg-field]')) updateEmergField(input); // 긴급정비 기준 표
      else if (input.matches('[data-ssd-clock]')) { state.pending.add(`clock:${input.dataset.ssdClock}:${input.dataset.hour}`); state.message = ''; renderStatus(); }
      else if (input.matches('[data-ssd-ash]')) updateAshCell(input, false);
      else if (input.matches('[data-ssd-surge]')) updateSurge(input, false);
      else if (input.matches('[data-ssd-arrow-field]')) updateArrowCell(input);
    });
    /* 긴급정비 제목은 정지 시간·호기를 따라간다(엑셀 B2) — 직접 고친 제목은 그대로.
       상황으로 만든 계획(SITUATION_PICKER_V1: 계획정비·재기동 대기)도 자동 제목 그대로면 같이 따라간다 */
    const autoTitle = () => M.situationTitle?.(KIND, state.plan) || (state.plan.emergency ? M.emergencyTitle(state.plan) : '');
    function followEmergencyTitle(before) {
      const next = autoTitle();
      if (!next) return;
      const title = String(state.plan.title || '').trim();
      if (!title || title === before) state.plan.title = next;
    }
    pane.addEventListener('change', event => {
      const input = event.target;
      if (input.matches('[data-ssd-clock]')) { commitClockCell(input); return; }
      if (input.matches('select[data-ssd-arrow-color]') && pickArrowStyle(state.plan, input, 'ssd')) { // 화살표 색(ARROW_COLOR_V1)
        renderArrows(); renderChart(); renderStatus(); arrowStyleFocus(pane, input, 'ssd'); return;
      }
      if (input.matches('[data-ssd-meta="hourFrom"], [data-ssd-meta="hourTo"]')) {
        const from = Math.trunc(Number($('meta="hourFrom"').value)), to = Math.trunc(Number($('meta="hourTo"').value));
        const next = Number.isFinite(from) && Number.isFinite(to) ? M.rangeHours(state.plan, from, to) : [];
        if (!Number.isFinite(from) || !Number.isFinite(to) || from < M.LIMITS.hourMin || from > 0 || to < 1 || to > M.LIMITS.hourMax || next.length > M.LIMITS.maxHours) {
          setMessage(`표시 시간은 ${M.LIMITS.hourMin}~0 시작, 1~${M.LIMITS.hourMax} 끝, 최대 ${M.LIMITS.maxHours}칸입니다.`, 'error');
          renderMeta(); return;
        }
        const shown = new Set(next);
        const outside = M.SHUTDOWN_SERIES.some(item => Object.keys(state.plan.series[item.key]).some(key => !shown.has(Number(key)))) ||
          Object.keys(state.plan.events).some(key => !shown.has(Number(key)));
        if (outside && !root.confirm('범위 밖으로 나가는 칸의 값은 저장할 때 지워집니다. 계속할까요?')) { renderMeta(); return; }
        M.setHours(state.plan, next); // 범위 안에서 지운 칸은 그대로, 넓힌 쪽은 한 시간씩 칸을 더함
        setMessage(''); renderGrid(); renderSchedule(); renderChart(); renderStatus();
      }
      else if (input.matches('[data-ssd-meta="baseTime"]')) {
        const before = autoTitle();
        state.plan.baseTime = input.value || '';
        followEmergencyTitle(before);
        renderMeta(); renderGrid(); renderSchedule(); renderChart(); renderStatus();
      }
      else if (input.matches('[data-ssd-ash="date"], [data-ssd-ash="clock"]')) updateAshCell(input, true);
      else if (input.matches('[data-ssd-surge="date"], [data-ssd-surge="clock"]')) updateSurge(input, true);
      else if (input.matches('[data-ssd-meta="unit"]')) {
        const before = autoTitle(), unit = input.value === 'unit2' ? 'unit2' : 'unit1';
        // 긴급정비: 정지 호기를 바꾸면 Load 두 줄도 바꾼다(엑셀은 10행 = 정지 호기, 11행 = 다른 호기). 상황으로 만든 계획도 Load가 '정지하는 보일러' 기준이라 같이
        const swap = Boolean(state.plan.emergency || state.plan.situation) && unit !== state.plan.unit;
        if (swap) [state.plan.series.load1, state.plan.series.load2] = [state.plan.series.load2 || {}, state.plan.series.load1 || {}];
        state.plan.unit = unit;
        followEmergencyTitle(before);
        if (swap && !state.plan.emergency) { state.message = '호기를 바꿔 #1·#2 Load 줄도 바꿨습니다 · 저장 전 · Ctrl+Z로 되돌리기'; state.messageKind = 'dirty'; }
        renderMeta(); renderGrid(); renderSchedule(); renderChart(); renderStatus();
      }
      else if (input.matches('[data-ssd-meta="situation"]')) {
        const before = autoTitle();
        if (M.situationOf?.(KIND, input.value)) state.plan.situation = input.value; else delete state.plan.situation;
        followEmergencyTitle(before);
        state.message = ''; renderMeta(); renderChart(); renderStatus();
      }
      else if (input.matches('[data-ssd-meta="documentDate"]')) { state.plan.documentDate = input.value || ''; renderChart(); renderStatus(); }
      else if (input.matches('[data-ssd-labels]')) renderChart();
      else if (input.matches('[data-ssd-actual-show]')) { renderChart(); paintActualRows(); renderSchedule(); }
      else if (input.matches('[data-ssd-emerg-split]') && state.plan.emergency) {
        state.plan.emergency.split = input.checked;
        syncAutoCells(); renderChart(); renderStatus();
        setMessage(input.checked ? '기준 온도에서 끊어 계산합니다(엑셀 메모 방식) · 저장 전' : '엑셀과 같은 계산으로 돌렸습니다 · 저장 전', 'dirty');
      }
    });
    pane.addEventListener('click', event => {
      const button = event.target.closest('button');
      if (!button || !pane.contains(button) || button.disabled) return;
      if (button.dataset.ssdSub) selectSub(button.dataset.ssdSub);
      else if (button.hasAttribute('data-ssd-undo')) stepHistory(true);
      else if (button.hasAttribute('data-ssd-redo')) stepHistory(false);
      else if (button.hasAttribute('data-ssd-copy')) copyPlan();
      else if (button.hasAttribute('data-ssd-history')) void openHistory();
      else if (button.hasAttribute('data-ssd-shift')) shiftSchedule();
      else if (button.hasAttribute('data-ssd-print')) printDoc(curvePrintHtml());
      else if (button.hasAttribute('data-ssd-preview')) openPreview('curve');
      else if (button.hasAttribute('data-ssd-pdf')) void savePdf(curvePrintHtml(), { filename: curvePdfName(), button, onError: pdfError });
      else if (button.hasAttribute('data-ssd-ash-print')) printDoc(ashPrintHtml());
      else if (button.hasAttribute('data-ssd-ash-preview')) openPreview('bedash');
      else if (button.hasAttribute('data-ssd-ash-pdf')) void savePdf(ashPrintHtml(), { portrait: true, filename: ashPdfName(), button, onError: pdfError });
      else if (button.hasAttribute('data-ssd-save')) void save();
      else if (button.hasAttribute('data-ssd-delete')) void remove();
      else if (button.hasAttribute('data-ssd-new')) openSituation(button);
      else if (button.hasAttribute('data-ssd-template')) openTemplate(button);
      else if (button.hasAttribute('data-ssd-emergency')) newEmergency(button);
      else if (button.hasAttribute('data-ssd-actual-fetch')) void fetchActual();
      else if (button.dataset.ssdEmergAdd && state.plan.emergency) {
        const name = button.dataset.ssdEmergAdd, spec = EMERG_TABLES[name], rows = state.plan.emergency[name] = state.plan.emergency[name] || [];
        if (!spec || rows.length >= spec.limit) return;
        rows.push(spec.blank()); renderEmergency(); renderStatus();
        pane.querySelector(`[data-ssd-emerg-field="${name}:${spec.fields[0][0]}"][data-index="${rows.length - 1}"]`)?.focus();
      } else if (button.dataset.ssdEmergRemove && state.plan.emergency) {
        const [name, index] = button.dataset.ssdEmergRemove.split(':');
        state.plan.emergency[name]?.splice(Number(index), 1);
        emergencyChanged();
      } else if (button.hasAttribute('data-ssd-emerg-reset') && state.plan.emergency) {
        if (!root.confirm('냉각속도 표·주요 작업 온도·Load Curve를 엑셀 표준값으로 되돌릴까요? (온도 보정·Load 입력은 그대로)')) return;
        const standard = M.newEmergency();
        Object.assign(state.plan.emergency, { cooling: standard.cooling, tasks: standard.tasks, loadCurve: standard.loadCurve, split: false });
        emergencyChanged('기준 표를 엑셀 표준값으로 되돌렸습니다 · 저장해야 반영 · Ctrl+Z로 되돌리기');
      } else if (button.hasAttribute('data-ssd-emerg-off')) emergencyOff();
      else if (button.hasAttribute('data-ssd-reload')) {
        if (state.current && confirmDiscard('최신 내용을 불러오면')) { void openPlan(state.current.id); void loadList(); }
      } else if (button.hasAttribute('data-ssd-bedash-add')) {
        if (state.plan.bedAsh.rows.length >= M.SHUTDOWN_LIMITS.bedAshRows) { setMessage(`Bed Ash 기록은 최대 ${M.SHUTDOWN_LIMITS.bedAshRows}행입니다.`, 'error'); return; }
        state.plan.bedAsh.rows.push({ ...M.nextPointTime(state.plan.bedAsh.rows, 1), materialBin: null, ashSilo: null, discharged: null, note: '' });
        renderBedAsh(); renderStatus();
        const last = state.plan.bedAsh.rows.length - 1;
        pane.querySelector(`[data-ssd-ash="${state.plan.bedAsh.rows[last].date ? 'materialBin' : 'date'}"][data-index="${last}"]`)?.focus();
      } else if (button.dataset.ssdColRemove !== undefined) {
        removeColumn(Number(button.dataset.ssdColRemove));
      } else if (button.hasAttribute('data-ssd-col-add')) {
        addColumn();
      } else if (button.hasAttribute('data-ssd-col-empty')) {
        removeEmptyColumns();
      } else if (button.hasAttribute('data-ssd-arrow-add')) {
        if (state.plan.arrows.length >= M.LIMITS.arrows) { setMessage(`그래프 화살표는 최대 ${M.LIMITS.arrows}개입니다.`, 'error'); return; }
        state.plan.arrows.push({ from: null, to: null, text: '' }); renderArrows(); renderStatus();
        pane.querySelector(`[data-ssd-arrow-field="from"][data-index="${state.plan.arrows.length - 1}"]`)?.focus();
      } else if (button.dataset.ssdArrowRemove !== undefined) {
        state.plan.arrows.splice(Number(button.dataset.ssdArrowRemove), 1); clearInvalid(key => key.startsWith('arrow:'));
        renderArrows(); renderChart(); renderStatus();
      } else if (pickArrowStyle(state.plan, button, 'ssd')) { // 화살표 색·구간 칠하기(ARROW_COLOR_V1)
        renderArrows(); renderChart(); renderStatus(); arrowStyleFocus(pane, button, 'ssd');
      } else if (button.dataset.ssdBedashRemove !== undefined) {
        state.plan.bedAsh.rows.splice(Number(button.dataset.ssdBedashRemove), 1);
        renderBedAsh(); renderStatus();
      }
    });
    $('list').addEventListener('change', event => {
      const id = event.target.value;
      if (!confirmDiscard('다른 계획을 열면')) { renderList(); return; }
      void openPlan(id ? Number(id) : null);
    });
    function selectSub(sub) {
      const value = sub === 'bedash' ? 'bedash' : 'curve';
      pane.querySelectorAll('[data-ssd-sub]').forEach(button => button.setAttribute('aria-selected', String(button.dataset.ssdSub === value)));
      pane.querySelectorAll('[data-ssd-subpane]').forEach(section => { section.hidden = section.dataset.ssdSubpane !== value; });
    }

    /* 엑셀식 이동: 방향키·Enter */
    const cellAt = (table, r, c) => table.querySelector(`input[data-r="${r}"][data-c="${c}"]`);
    function move(input, dr, dc) {
      const table = input.closest('table');
      const next = cellAt(table, Number(input.dataset.r) + dr, Number(input.dataset.c) + dc);
      if (!next) return false;
      next.focus(); next.select?.(); return true;
    }
    pane.addEventListener('keydown', event => {
      const input = event.target;
      if (event.key === 'Enter' && input.matches?.('[data-ssd-col-hour]')) { event.preventDefault(); addColumn(); return; }
      if (!input.matches?.('table input[data-r]') || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
      const all = input.value.length > 0 && input.selectionStart === 0 && input.selectionEnd === input.value.length;
      const atStart = all || (input.selectionStart === 0 && input.selectionEnd === 0);
      const atEnd = all || (input.selectionStart === input.value.length && input.selectionEnd === input.value.length);
      let handled = false;
      if (event.key === 'Enter') handled = move(input, event.shiftKey ? -1 : 1, 0) || true;
      else if (event.key === 'ArrowDown') handled = move(input, 1, 0);
      else if (event.key === 'ArrowUp') handled = move(input, -1, 0);
      else if (event.key === 'ArrowRight' && atEnd) handled = move(input, 0, 1);
      else if (event.key === 'ArrowLeft' && atStart) handled = move(input, 0, -1);
      if (handled) event.preventDefault();
    });
    /* 엑셀 붙여넣기: 정지 커브는 가로(열=시점), 모자라면 열을 늘린다. 날짜 칸에 "2025-05-01 22:00"이 오면 날짜·시간으로 나눈다. */
    pane.addEventListener('paste', event => {
      const input = event.target;
      if (!input.matches?.('table input[data-r]')) return;
      const text = event.clipboardData?.getData('text/plain') || '';
      if (!/[\t\n]/.test(text.replace(/\r?\n$/, ''))) return;
      event.preventDefault();
      const matrix = text.replace(/\r/g, '').replace(/\n$/, '').split('\n').map(line => line.split('\t'));
      const r0 = Number(input.dataset.r), c0 = Number(input.dataset.c);
      let rejected = 0;
      if (input.matches('[data-ssd-cell], [data-ssd-clock], [data-ssd-corr]')) {
        let skipped = 0, clockTouched = false;
        const table = input.closest('table');
        matrix.forEach((cells, dr) => cells.forEach((value, dc) => {
          const target = cellAt(table, r0 + dr, c0 + dc);
          if (!target) { if (value.trim()) skipped++; return; }
          if (target.readOnly) return; // 긴급정비 계산 칸은 건너뜀
          target.value = value.trim();
          if (target.matches('[data-ssd-clock]')) { // 일·시간 칸
            clockTouched = true;
            markInvalid(`curve:clock:${target.dataset.ssdClock}:${target.dataset.hour}`, target, !readClockCell(state.plan, target, 'ssd'));
          } else if (target.matches('[data-ssd-corr]')) updateCorrCell(target);
          else updateCurveCell(target);
        }));
        if (clockTouched) { syncClockCells(table, state.plan, 'ssd', true); renderChart(); renderStatus(); }
        rejected = state.invalid.size;
        if (skipped) { setMessage(`붙여 넣었습니다. 표 범위를 벗어난 ${skipped}칸은 넣지 않았습니다. 표시 시간을 늘려 주세요.`, 'dirty'); return; }
      } else if (input.matches('[data-ssd-ash]')) {
        const keys = ['date', 'clock', 'materialBin', 'ashSilo', 'discharged', 'note'];
        const needed = r0 + matrix.length - state.plan.bedAsh.rows.length;
        for (let i = 0; i < needed && state.plan.bedAsh.rows.length < M.SHUTDOWN_LIMITS.bedAshRows; i++) {
          state.plan.bedAsh.rows.push({ ...M.nextPointTime(state.plan.bedAsh.rows, 1), materialBin: null, ashSilo: null, discharged: null, note: '' });
        }
        matrix.forEach((cells, dr) => {
          const index = r0 + dr, row = state.plan.bedAsh.rows[index];
          if (!row) return;
          let values = cells, start = c0;
          if (c0 === 0) { const both = M.parseDateTimeText(cells[0], yearFrom(state.plan.bedAsh.rows, index)); if (both?.clock) values = [both.date, both.clock, ...cells.slice(1)]; }
          values.forEach((value, dc) => {
            const key = keys[start + dc], textValue = String(value).trim();
            if (!key || !textValue) return;
            if (key === 'date') { const date = M.parseDateText(textValue, yearFrom(state.plan.bedAsh.rows, index)); if (date) row.date = date; else rejected++; }
            else if (key === 'clock') { const clock = M.parseClock(textValue); if (clock) row.clock = clock; else rejected++; }
            else if (key === 'note') row.note = textValue.slice(0, 60);
            else { const number = M.parseNumber(textValue); if (Number.isNaN(number)) rejected++; else row[key] = number; }
          });
        });
        fillMissingDates(state.plan.bedAsh.rows);
        renderBedAsh();
      } else return;
      setMessage(`붙여 넣었습니다.${rejected ? ` 알아볼 수 없는 값 ${rejected}칸은 넣지 않았습니다.` : ''}`, rejected ? 'dirty' : '');
    });

    /* 되돌리기 단계 묶기·단축키·그래프 누르기(기동 탭과 같은 방식) */
    if (edit) {
      pane.addEventListener('input', event => { if (event.isTrusted) editGroup = 'type:' + edit.focusKey(event.target); }, true);
      pane.addEventListener('change', () => { editGroup = 'change:' + (++editSeq); history.cut(); }, true);
      pane.addEventListener('click', () => { editGroup = 'click:' + (++editSeq); }, true);
      pane.addEventListener('paste', () => { editGroup = 'paste:' + (++editSeq); }, true);
      edit.bindEditKeys(pane, {
        active: () => visible() && !edit.isPhone(),
        undo: () => stepHistory(true), redo: () => stepHistory(false),
        save: () => { if (!$('save').disabled) void save(); }
      });
      // 점 → 표 칸, 작업 상자 → 주요 작업 메모 칸, 화살표 → 그래프 화살표 줄
      $('chart').addEventListener('click', event => {
        const [kind, a, b] = String(event.target.closest?.('[data-goto]')?.dataset.goto || '').split(':');
        const el = kind === 'cell' ? pane.querySelector(`[data-ssd-cell="${a}"][data-hour="${b}"]`)
          : kind === 'event' ? pane.querySelector(`[data-ssd-cell="event"][data-hour="${a}"]`)
          : kind === 'arrow' ? pane.querySelector(`[data-ssd-arrow-field="text"][data-index="${a}"]`) : null;
        if (kind && !edit.revealField(el)) setMessage('그 값을 적는 칸이 표에 없습니다. 표시 시간과 칸을 확인해 주세요.');
      });
      // 그래프 점을 위아래로 끌어 값 고치기(PC 마우스): 온도는 5℃, 나머지는 1 단위
      let chartFrame = 0;
      const redrawSoon = () => { if (!chartFrame) chartFrame = root.requestAnimationFrame(() => { chartFrame = 0; renderChart(); }); };
      edit.bindPointDrag($('chart'), {
        enabled: () => !edit.isPhone() && !state.saving && !state.planRequest,
        begin(key, hour) {
          const item = M.SHUTDOWN_SERIES.find(entry => entry.key === key);
          if (!item || !$(`cell="${key}"][data-hour="${hour}"`)) return null;
          if (isAuto(M.emergencyCalc(state.plan), key)) return null; // 긴급정비 계산 줄은 끌어서 고치지 않음(온도 보정 칸에)
          const axes = M.shutdownAxes(state.plan);
          return { axes, axis: axes[item.axis], Y0: 26, Y1: plotBottom(), step: key === 'temp' ? 5 : 1, item, from: state.plan.series[key][String(hour)], group: 'drag:' + (++editSeq) };
        },
        move(drag, value) {
          dragAxes = drag.axes;
          const hour = String(drag.hour);
          if (state.plan.series[drag.key][hour] === value) return;
          state.plan.series[drag.key][hour] = value;
          const input = $(`cell="${drag.key}"][data-hour="${hour}"`);
          if (input) { input.value = String(value); markInvalid(`curve:${drag.key}:${hour}`, input, false); }
          editGroup = drag.group;
          state.message = `${seriesLabel(drag.item, state.plan)} ${hour}hr: ${M.format(drag.from)} → ${M.format(value)}${drag.item.unit} (놓으면 적용)`; state.messageKind = 'dirty';
          redrawSoon(); renderStatus();
        },
        end(drag) {
          dragAxes = null; history.cut();
          if (chartFrame) { root.cancelAnimationFrame(chartFrame); chartFrame = 0; }
          if (state.plan.emergency) syncAutoCells(); // 정지 호기 Load를 끌어 고치면 계산 칸도
          renderChart();
          const value = state.plan.series[drag.key][String(drag.hour)];
          setMessage(value === drag.from ? '값이 그대로입니다.' : `${seriesLabel(drag.item, state.plan)} ${drag.hour}hr을 ${M.format(drag.from)} → ${M.format(value)}${drag.item.unit}로 바꿨습니다 · 저장해야 반영 · Ctrl+Z로 되돌리기`, value === drag.from ? '' : 'dirty');
        }
      });
      // 일정 밀기: 적은 hour부터 값·작업 메모·화살표와 칸을 함께 옮긴다(Bed Ash 기록은 그대로)
      let lastCellHour = null;
      pane.addEventListener('focusin', event => {
        const input = event.target;
        if (input.matches?.('[data-ssd-cell]')) lastCellHour = Number(input.dataset.hour);
        if (input.matches?.('[data-ssd-shift-from]') && input.value === '' && Number.isInteger(lastCellHour)) { input.value = String(lastCellHour); input.select(); }
      });
      pane.addEventListener('keydown', event => {
        if (event.key === 'Enter' && event.target.matches?.('[data-ssd-shift-from], [data-ssd-shift-by]')) { event.preventDefault(); shiftSchedule(); }
      });
      // 저장 이력: 고르면 그 저장본을 '저장 전'으로 불러온다
      $('history-pop').addEventListener('click', event => {
        const button = event.target.closest?.('[data-history-load]');
        if (button) void loadRevision(Number(button.dataset.historyLoad));
      });
    }

    let chartWidth = 0;
    if (root.ResizeObserver) new root.ResizeObserver(() => {
      const width = $('chart').clientWidth;
      if (width && Math.abs(width - chartWidth) > 4) { chartWidth = width; renderChart(); }
    }).observe($('chart'));
    root.addEventListener('gs-startup-shutdown-top', event => {
      if (event.detail !== 'shutdown') return;
      renderStatus();
      if (visible()) { state.autoOpen = true; void loadList(); }
    });
    root.addEventListener('beforeunload', event => { if (isDirty()) { event.preventDefault(); event.returnValue = ''; } });
    root.GSShutdownPlan = Object.freeze({ isDirty });
    renderAll();
  }
})(typeof globalThis === 'object' ? globalThis : this);
