(function(root){
  'use strict';
  // SOLID_FUEL_RECEIPT_LINK_V1
  const core=root.CofiringCore||(typeof require==='function'?require('./cofiring-core.js'):null);
  const liveApi=root.CofiringLive;
  const inventoryCorrectionApi=root.CofiringInventoryCorrectionUI;
  const communicationWarning=root.CofiringCommunicationWarningV2;
  const calculationBasisApi=root.CofiringCalculationBasisV1||(typeof require==='function'?require('./cofiring-calculation-basis-v1.js'):null);
  const sharedScenario=root.CofiringSharedScenarioV7;
  const settingsApi=root.CofiringCalculationSettingsStorage;
  const manualApi=root.CofiringPeriodManualStorage;
  const ratioApi=root.CofiringAllocationRatioStorage;
  const adjustmentApi=root.CofiringPeriodAdjustmentV56||(typeof require==='function'?require('./cofiring-period-adjustment-v56.js'):null);
  const deadlineTargetApi=root.CofiringDeadlineTargetV1||(typeof require==='function'?require('./cofiring-deadline-target-v1.js'):null);
  const bioTonnageApi=root.CofiringBioTonnageV1;
  const FUEL_LABEL={coal:'Coal',bio:'Bio',organic:'유기성',manure:'축분',forest:'미이용산림'};
  const FUEL_KEYS=['coal','organic','bio','manure','forest'];
  const UNITS=['unit1','unit2'];
  const escapeHtml=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const num=(v,p=2)=>typeof v==='number'&&Number.isFinite(v)?v.toLocaleString('ko-KR',{minimumFractionDigits:p,maximumFractionDigits:p}):'—';
  // COFIRING_TON_INPUT_2DP_V3
  function tonInput2(value){if(value==null||value==='')return '';const n=Number(value);return Number.isFinite(n)?n.toFixed(2):String(value);}
  const pct=v=>typeof v==='number'&&Number.isFinite(v)?v.toFixed(2)+'%':'—';
  const sum=values=>values.every(v=>typeof v==='number'&&Number.isFinite(v))?values.reduce((a,b)=>a+b,0):null;
  // COFIRING_TOTAL_HEAT_BASIS_V2_R3: legacy helper names retained for callers; values now use total fuel heat.
  function coalBioHeat(unit){const total=unit?.heats?.total;return typeof total==='number'&&Number.isFinite(total)?total:null;}
  // COFIRING_IDLE_UNIT_READY_V1: complete source values with zero use of every fuel.
  function idleUnit(unit){const zero=value=>typeof value==='number'&&value===0;return !!unit&&unit.coal?.complete===true&&unit.bio?.complete===true&&['coal','bio','organic','manure'].every(fuel=>zero(unit[fuel]?.quantity))&&(unit.forest==null||zero(unit.forest.quantity));}
  function coalBioRatio(unit){const direct=unit?.fuelRatios?.bio??unit?.ratios?.bio;if(typeof direct==='number'&&Number.isFinite(direct))return direct;const total=coalBioHeat(unit),bio=unit?.heats?.bio;return total!==null&&total>0&&typeof bio==='number'&&Number.isFinite(bio)?bio/total*100:null;}
  function combinedCoalBio(result){const total=result?.combined?.heats?.total,direct=result?.combined?.fuelRatios?.bio??result?.combined?.ratios?.bio,bio=result?.combined?.heats?.bio;const heat=typeof total==='number'&&Number.isFinite(total)?total:null;const ratio=typeof direct==='number'&&Number.isFinite(direct)?direct:heat!==null&&heat>0&&typeof bio==='number'&&Number.isFinite(bio)?bio/heat*100:null;return {heat,ratio};}
  // COFIRING_CALCULATION_BASIS_V1: classify the original source without changing
  // adjusted quantities, detailed quality warnings, or any save/close decision.
  function calculationBasisFor(result,container){
    let source=result;
    if(result?.adjustment?.applied===true){
      const state=container?.__cfvAdjustedComparisonState;
      if(!state?.active||state.adjusted!==result||!state.base||
         !['startLocal','endLocal','stepUnit','stepValue'].every(key=>state.base.period?.[key]===result.period?.[key]))return null;
      source=state.base;
    }
    try{return calculationBasisApi?.describe?.(source)||null;}catch(_){return null;}
  }
  function cachedReference(state,spec){
    const item=state?.item,report=item?.result?.report,base=report?.reference,reference=base?{...base,organicInventoryReady:report?.organicInventoryReady===true,organicInventory:report?.organicInventory||null,organicInventorySamples:report?.organicInventorySamples||null}:null;
    if(!state?.authenticated||!state.canQuery||!item?.saved||!reference||item.active||item.loading||item.submitting||item.error)return null;
    if(item.result.requestId!==item.saved.id||reference.kind!=='cofiring_period_summary_v1')return null;
    for(const key of ['startLocal','endLocal','stepUnit','stepValue'])if(state.period?.[key]!==spec?.[key]||reference[key]!==spec?.[key])return null;
    return reference;
  }
  function liveRequestPresentation(state,{conflictRetrying=false}={}){
    const item=state?.item,active=item?.active;
    const busy=!!(item?.submitting||item?.loading||conflictRetrying);
    const failure=!active&&item?.lastAttempt?.status==='failed'?item.lastAttempt:null;
    const buttonText=!state?.authenticated?'로그인 필요':conflictRetrying?'이전 조회 대기...':item?.submitting?'요청 등록 중...':active?'상태 확인':item?.loading?'상태 확인 중...':'계산하기';
    const labels={starting:'조회 환경 준비 중',reading:'DataPARC 계산 중',cleanup:'조회용 Excel 정리 중',uploading:'결과 저장 중'};
    const details={starting:'회사 PC에서 조회 환경과 DataPARC 연결을 준비하고 있습니다.',reading:'선택 기간의 사용량과 데이터 품질을 확인하고 있습니다.',cleanup:'조회에 사용한 Excel의 종료를 확인하고 있습니다.',uploading:'검증된 조회 결과를 서버에 저장하고 있습니다.'};
    const fallbackLabel=active?.status==='processing'?'DataPARC 작업 중':'';
    const phase=active?.status==='processing'&&Object.hasOwn(labels,active.progress?.phase)?active.progress.phase:null;
    return {busy,buttonText,failureMessage:failure?(String(failure.errorMessage||'').trim()||'DataPARC 조회에 실패했습니다.'):'',progressLabel:phase?labels[phase]:fallbackLabel,progressMessage:active?.status==='processing'?`${phase?details[phase]:'DataPARC 조회·Excel 정리 작업이 진행 중입니다.'} 서버에 저장 결과가 도착하면 숫자가 자동 표시됩니다. 아직 계산 완료가 아닙니다.`:''};
  }
  function authHeaders(){return typeof root.getShiftLogAuthHeaders==='function'?root.getShiftLogAuthHeaders():{};}
  function isMobile(){try{return /^\/mobile(?:\/|$)/i.test(root.location?.pathname||'')||/Android|iPhone|iPad|iPod|Mobile/i.test(root.navigator?.userAgent||'')||(root.navigator?.platform==='MacIntel'&&Number(root.navigator?.maxTouchPoints)>0)||(typeof root.isShiftLogMobileView==='function'?root.isShiftLogMobileView():!!root.matchMedia?.('(max-width: 768px)').matches);}catch(_){return true;}}
  function defaultCalculationDate(now=Date.now()){return new Date(now+9*3600000).toISOString().slice(0,10);}
  function dailySpec(targetDate){const day=core.dailyRange(targetDate);if(targetDate<'2021-01-01')throw new Error('2021년 1월 1일 이후의 계산일을 선택해 주세요.');return core.periodRange(day.start.slice(0,16),day.end.slice(0,16),'minute',1);}
  function queryMode(container){return container.querySelector('[data-cfv8-mode]')?.value==='period'?'period':'daily';}
  function customSpec(start,end){
    if(!/^20\d\d-\d\d-\d\dT\d\d:\d\d$/.test(start)||!/^20\d\d-\d\d-\d\dT\d\d:\d\d$/.test(end)||start<'2021-01-01T00:00')throw new Error('2021년 이후의 시작·종료 날짜와 시간을 선택해 주세요.');
    const p=core.periodRange(start,end,'minute',1);
    if(new Date(p.startMs+32400000).toISOString().slice(0,16)!==start||new Date(p.endMs+32400000).toISOString().slice(0,16)!==end)throw new Error('시작·종료 날짜와 시간을 확인해 주세요.');
    return p;
  }
  function currentDaySpec(now=Date.now()){const end=new Date(now+32400000-60000).toISOString().slice(0,16),date=new Date(now+32400000).toISOString().slice(0,10);return customSpec(date+'T00:00',end);}
  const dailySelections=new WeakMap();
  const statusRefreshers=new WeakMap();
  // COFIRING_DAILY_CUMULATIVE_V4
  function dailySelectionSpec(targetDate,now=Date.now()){
    const full=dailySpec(targetDate),today=defaultCalculationDate(now);
    if(targetDate<today)return full;
    if(targetDate===today&&now>=full.startMs+120000)return currentDaySpec(now);
    return customSpec(targetDate+'T00:00',targetDate+'T00:01');
  }
  function captureDailySelection(container,now=Date.now()){
    const date=container.querySelector('[data-cfv7-date]')?.value||'';
    const period=dailySelectionSpec(date,now);dailySelections.set(container,{date,period});return period;
  }
  function periodSpec(container){
    if(queryMode(container)==='period')return customSpec(container.querySelector('[data-cfv8-start]')?.value||'',container.querySelector('[data-cfv8-end]')?.value||'');
    const date=container.querySelector('[data-cfv7-date]')?.value||'',selected=dailySelections.get(container);
    return selected?.date===date?selected.period:captureDailySelection(container);
  }
  function availabilityFor(p,now,daily){
    const readyAt=Date.parse(p.queryEnd),ready=now>=readyAt;
    return {ready,readyAt,period:p,message:ready?'':daily&&p.durationHours<24?`${p.targetDate} 00:02 이후 해당일 00시부터 현재까지 누적 혼소율을 계산할 수 있습니다.`:`${p.queryEnd.slice(0,16).replace('T',' ')} 이후 조회할 수 있습니다. 완료된 시간까지 선택해 주세요.`};
  }
  // COFIRING_PAST_DAY_STATE_V1: 자정 전에 계산해 둔 화면이 날짜를 넘긴 경우. 하루 전체 결과가 아니므로 '계산 완료'로 보이지 않게 한다.
  function partialPastDay(container,period,now=Date.now()){
    return queryMode(container)==='daily'&&!!period&&period.durationHours<24&&String(period.startLocal||'').slice(0,10)<defaultCalculationDate(now);
  }
  function dayAvailability(targetDate,now=Date.now()){try{return availabilityFor(dailySelectionSpec(targetDate,now),now,true);}catch(e){return {ready:false,readyAt:null,period:null,message:e.message};}}
  function selectedAvailability(container,now=Date.now()){
    try{return availabilityFor(periodSpec(container),now,queryMode(container)==='daily');}catch(e){return {ready:false,readyAt:null,period:null,message:e.message};}
  }
  function updateModeControls(container){const daily=queryMode(container)==='daily';const date=container.querySelector('[data-cfv8-daily-fields]'),period=container.querySelector('[data-cfv8-period-fields]');if(date)date.hidden=!daily;if(period)period.hidden=daily;}
  // COFIRING_RESULTS_TARGET_V1: an operator's browser preference, not shared plant settings.
  const BIO_TARGET_KEY='gs-shift-log.cofiring.bio-target-percent.v1';
  const bioTargets=new WeakMap();
  const targetPercentFor=container=>bioTargets.get(container)??25;
  function parseBioTarget(value){
    const text=String(value??'').trim(),n=Number(text);
    return /^(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/.test(text)&&Number.isFinite(n)&&n>=0.01&&n<=99.99?n:null;
  }
  function storedBioTarget(){
    try{return parseBioTarget(root.localStorage?.getItem(BIO_TARGET_KEY))??25;}catch(_){return 25;}
  }
  function paintBioTarget(container){
    const value=targetPercentFor(container);
    for(const el of container.querySelectorAll('[data-cfv-target-label]'))el.textContent=value+'%';
  }
  function markup(){
    const date=defaultCalculationDate(),d=dailySelectionSpec(date);let partial;try{partial=currentDaySpec();}catch(_){partial=d;}
    return `<div class="cfv-query-overlay" data-cfv-query-overlay role="status" aria-live="polite" aria-atomic="true" hidden>
      <div class="cfv-query-overlay__card">
        <span class="cfv-query-overlay__spinner" aria-hidden="true"></span>
        <strong class="cfv-query-overlay__title">혼소율을 조회 중입니다</strong>
        <p data-cfv-query-overlay-phase>필요한 자료를 불러오고 있어요</p>
        <span data-cfv-query-overlay-elapsed aria-hidden="true">경과 00:00</span>
      </div>
    </div><div class="cfv5-sheet">
      <div class="cfv5-title-row">
        <div class="cfv5-title-copy"><span class="cfv5-eyebrow">FUEL OPERATIONS</span><h2>혼소율 분석</h2></div>
        <button type="button" class="cfv5-version" data-cfv-target-open aria-label="Bio 목표 비율 수정, 1·2호기 공통" aria-controls="cfv-dark-target-editor">Bio 목표 <strong data-cfv-target-label>25%</strong><span aria-hidden="true">✎</span></button>
      </div>

      <div class="cfv5-query-box cfv-toolbar-v1">
        <div class="cfv8-query-mode"><strong class="cfv-query-title">계산 조건</strong><label>계산 방식<select data-cfv8-mode><option value="daily" selected>일별 계산</option><option value="period">시간 · 기간 지정</option></select></label></div>
        <div class="cfv5-query-grid">
          <label data-cfv8-daily-fields>혼소율 계산일<input data-cfv7-date type="date" min="2021-01-01" value="${date}"></label>
          <div class="cfv8-period-fields" data-cfv8-period-fields hidden><label>계산 시작<input data-cfv8-start type="datetime-local" min="2021-01-01T00:00" step="60" value="${partial.startLocal}"></label><label>계산 종료<input data-cfv8-end type="datetime-local" min="2021-01-01T00:01" step="60" value="${partial.endLocal}"></label><button type="button" data-cfv8-today>오늘 00시~현재</button></div>
          <div class="cfv7-daily-range"><span>자동 조회 범위 · 한국 시간</span><output data-cfv7-daily-window>${d.startLocal.replace('T',' ')} ~ ${d.queryEnd.slice(0,16).replace('T',' ')}</output></div>
          <div class="cfv5-query-actions">
            <button type="button" class="cfv5-get" data-cfv5-query>계산하기</button>
            <button type="button" class="cfv5-requery" data-cfv5-requery>재조회</button>
          </div>
        </div>
        <div class="cfv11-status-row"><p data-cfv11-status-line role="status" aria-live="polite">저장 결과 확인 중</p><details class="cfv-toolbar-guide" data-cfv-toolbar-guide><summary>계산 기준</summary><div class="cfv-toolbar-guide-body"><p><strong>오늘:</strong> 00:00부터 현재까지 누적 계산합니다.</p><p><strong>지난 날짜:</strong> 선택일 00:00부터 다음 날 00:01까지 조회합니다.</p><p><strong>시간 · 기간 지정:</strong> 선택한 시작·종료 시각으로 계산하며, 종료 누적값 확인을 위해 다음 1분까지 조회합니다.</p><p>자동 조회 범위는 한국 시간 기준입니다.</p></div></details><span class="cfv-close-state" data-cfv-close-state role="status" aria-live="polite" hidden></span><details class="cfv11-status-details" data-cfv11-status-details><summary>상세</summary><div class="cfv11-status-body">
        <div class="cfv5-query-meta"><span data-cfv5-range>—</span><span class="cfv56-query-state"><em data-cfv56-prep>조회 준비 대기</em><strong data-cfv5-live-state>조회 전</strong></span></div>
        <span class="cfv6-data-source" data-cfv6-data-source>저장된 조회 결과가 있으면 바로 계산합니다.</span>
        <span class="cfv6-data-source" data-cfv7-click-timing hidden aria-live="off"></span>
        <span class="cfv6-data-source" data-cfv7-stage-timing hidden style="white-space:pre-line" aria-live="off"></span>
        <p data-cfv5-status>날짜를 선택한 뒤 [계산하기]를 누르세요. 오늘은 00:00부터 현재 완료분까지, 지난 날짜는 다음 날 00:01 경계까지 조회합니다.</p>
        </div></details></div>
      </div>

      <div class="cfv52-manual-panel">
        <div class="cfv52-manual-head">
          <div><strong>유기성 고형연료 · 축분 입고량·사용량</strong><span data-cfv15-organic-usage>선택기간 누적량 · 빈칸=0t로 계산 · 유기성 자동사용량 대기</span></div>
          <div class="cfv52-manual-actions"><div class="cfv14-receipt-inline" aria-label="입고량 입력"><strong>입고량</strong><span class="cfv14-receipt-auto" data-cfv14-receipt-source>입고기록 자동</span><label><span class="cfv14-receipt-label">유기성</span><span class="cfv14-receipt-field"><input class="cfv14-receipt-input" type="text" inputmode="decimal" data-cfv5-receipt="organic" placeholder="0"><small>ton</small></span></label><label><span class="cfv14-receipt-label">축분</span><span class="cfv14-receipt-field"><input class="cfv14-receipt-input" type="text" inputmode="decimal" data-cfv5-receipt="manure" placeholder="0"><small>ton</small></span></label></div><span data-cfv5-manual-state>저장값 없음</span><button type="button" data-cfv5-manual-edit aria-pressed="false" title="입고량 2개와 1·2호기 사용량 6개를 수정합니다.">수정</button><button type="button" data-cfv5-manual-revert disabled title="저장 전 변경을 취소하고 수정 직전 값으로 되돌립니다.">원복</button><button type="button" data-cfv5-manual-save title="유기성 고형연료와 축분의 입고량·사용량을 함께 저장합니다.">저장</button></div>
          <div class="cfv-ratio-controls" style="display:flex;flex-wrap:wrap;gap:10px;padding:4px 0;align-items:center;flex:1 1 520px;min-width:0">
          <label>유기성 1호기 배분비 <input type="number" min="0" max="100" step="1" value="50" data-cfv-ratio="organic" style="width:68px"> % <span data-cfv-ratio-other="organic">2호기 50%</span></label>
          <button type="button" data-cfv-ratio-organic-apply hidden>배분비대로 다시 나누기</button>
          <label>축분 1호기 배분비 <input type="number" min="0" max="100" step="1" value="50" data-cfv-ratio="manure" style="width:68px"> % <span data-cfv-ratio-other="manure">2호기 50%</span></label>
          <button type="button" data-cfv-ratio-manure-apply title="현재 입력된 축분 총 사용량을 비율대로 다시 나눕니다. 저장 버튼으로 확정하세요.">축분 사용량 배분 적용</button>
          <small><b data-cfv-ratio-source></b>배분비는 날짜별로 서버에 저장되며, 저장 안 한 날짜는 앞 날짜 값을 이어받습니다. 유기성은 배분비를 바꾸면 바로 나눠 저장하고, 축분은 수정 → 배분 적용 후 저장합니다.</small>
        </div>
        </div>
        <div class="cfv52-manual-grid">
          ${UNITS.map((unit,i)=>`<fieldset class="cfv52-manual-unit"><legend><span class="cfv52-unit-dot" aria-hidden="true"></span>${i+1}호기</legend><label><span>유기성</span><div class="cfv13-manual-input-unit">${manualInput(unit,'organic',null,false)}<small>ton</small></div></label><label><span>축분</span><div class="cfv13-manual-input-unit">${manualInput(unit,'manure',null,false)}<small>ton</small></div></label><label><span>미이용산림</span><div class="cfv13-manual-input-unit">${manualInput(unit,'forest',null,false)}<small>ton</small></div></label></fieldset>`).join('')}
        </div>
      </div>

      <details class="cfv-inventory-optional" data-cfv-inventory-optional hidden><summary>유기성 재고 확인 상세 · 필요 시 펼치기</summary><section class="cfv-inventory-correction" data-cfv-inventory-correction aria-label="미확인 재고 상세 및 보완" hidden></section></details>

      <section class="cfv-results-dark" aria-label="혼소율 계산 결과">
      <div class="cfv-communication-warning" data-cfv-communication-warning role="status" aria-live="polite" hidden></div>
      <div class="cfv52-summary-head">
        <div class="cfv52-summary-title"><strong>주요 계산값</strong><span class="cfv6-summary-caption">선택기간 · 보정계수 적용</span></div>
        <div class="cfv56-summary-actions"><span data-cfv-results-time></span><span data-cfv52-summary-note>DataPARC 조회 전</span><button type="button" data-cfv56-adjust disabled>혼소 조정</button><button type="button" data-cfv56-active-reset hidden title="적용 중인 혼소 조정을 취소하고 원본값으로 되돌립니다.">원복</button></div>
      </div>
      <div data-cfv-target-home>
      <div class="cfv-target-control" id="cfv-dark-target-editor" data-cfv-target-control role="group" aria-label="Bio 목표 수정, 1·2호기 공통" hidden>
        <label class="cfv-target-field" for="cfv-bio-target-input" title="1·2호기 공통 · 이 브라우저에 저장">Bio 목표</label>
        <div class="cfv-target-entry">
          <span class="cfv-target-number"><input id="cfv-bio-target-input" type="text" inputmode="decimal" autocomplete="off" spellcheck="false" value="25" data-cfv-target-input aria-label="Bio 목표 비율, 퍼센트" aria-describedby="cfv-bio-target-feedback" title="0.01%부터 99.99%까지 입력할 수 있습니다."><span aria-hidden="true">%</span></span>
          <button type="button" data-cfv-target-apply aria-label="1·2호기 Bio 목표 적용" title="두 호기에 적용 · Enter">✓</button>
          <button type="button" data-cfv-target-cancel aria-label="목표 수정 취소" title="취소 · Esc">×</button>
        </div>
      </div>
      </div>
      <div class="cfv-summary-loading" data-cfv-summary-loading role="status" aria-live="polite" aria-atomic="true" hidden>
        <span class="cfv-summary-loading-spinner" aria-hidden="true"></span>
        <strong data-cfv-summary-loading-title>결과를 준비하고 있습니다</strong>
        <span data-cfv-summary-loading-message>잠시만 기다려 주세요. 준비가 끝나면 결과가 자동으로 표시됩니다.</span>
      </div>
      <div class="cfv52-summary-grid" data-cfv52-summary-grid>${summaryPlaceholder()}</div>
      <p class="cfv-target-feedback" id="cfv-bio-target-feedback" data-cfv-target-feedback role="status" aria-live="polite"></p>

      <details class="cfv6-target-basis"><summary>마감까지 Bio <span data-cfv-target-label>25%</span> 필요 투입량 계산 기준</summary><p>해당일 00:00부터 조회한 누적 Coal·Bio·유기성·축분 사용량을 기준으로, 다음 날 00:01에 Bio 열량이 전체 연료 열량의 목표 비율이 되도록 환산합니다. 남은 시간의 Coal·유기성·축분 투입량은 조회 구간의 시간당 평균이 유지된다고 추정합니다.</p><p>마감 예상 비Bio 열량 = 마감 예상 Coal·유기성·축분 열량의 합. 추가 Bio 필요량은 Bio 열량 ÷ 전체 연료 열량이 목표비율이 되도록 역산한 뒤 누적 Bio를 뺍니다. 목표비율은 % 단위이며, 추가 필요량이 음수이면 0t로 표시합니다. 이를 남은 시간으로 나누어 Bio t/h를 표시하며, 보정 전 계측 투입량도 함께 환산합니다.</p><p>오늘 날짜의 <strong>일별 계산</strong>은 00:00부터 현재까지의 혼소율과 마감 목표를 함께 확인합니다. 00시부터 시작하지 않은 구간이나 여러 날의 결과는 하루 누적량이 없어 목표를 계산하지 않습니다. 자료 기준 시각 이후의 실제 사용량은 새 조회에서 반영됩니다. 혼소 조정을 적용하면 조정된 표시값 기준입니다.</p></details>

      </section>
      <details class="cfv52-fold">
        <summary><span>발열량 · 보정계수 설정</span><small>연료별 계산 기준 관리</small></summary>
        <div class="cfv5-basis-wrap">
          <div class="cfv5-basis-title">#1 / #2 기준 발열량(Net Calorific Value) · 보정계수</div>
          <table class="cfv5-basis-table"><thead><tr><th>연료</th><th colspan="2">1호기</th><th colspan="2">2호기</th></tr><tr><th></th><th>발열량<br><small>kcal/kg</small></th><th>보정계수</th><th>발열량<br><small>kcal/kg</small></th><th>보정계수</th></tr></thead><tbody>
          ${FUEL_KEYS.map(f=>`<tr><th>${FUEL_LABEL[f]}</th>${UNITS.map(u=>`<td class="cfv5-input-yellow"><input type="number" min="1" max="50000" step="any" data-cfv5-calorific="${u}:${f}"></td><td class="cfv5-input-blue"><input type="number" min="0.000001" max="100" step="any" data-cfv5-coefficient="${u}:${f}"></td>`).join('')}</tr>`).join('')}
          </tbody></table>
          <div class="cfv5-basis-actions"><button type="button" data-cfv5-settings-save>발열량/보정계수 저장</button><span data-cfv5-settings-state>기본값</span></div>
        </div>
      </details>

      <details class="cfv52-fold cfv52-detail">
        <summary><span>상세 계산표 보기</span><small>계측량 · 보정계수 · 실사용량 · 열량</small></summary>
        <div class="cfv5-section-label">Coal &amp; Bio-SRF 상세</div>
        <div class="cfv5-table-scroll"><table class="cfv5-grid cfv5-coal-bio"><colgroup class="cfv5-detail-cols"><col class="cfv5-col-unit"><col span="2" class="cfv5-col-qty"><col class="cfv5-col-factor"><col span="2" class="cfv5-col-qty"><col class="cfv5-col-heat"><col span="2" class="cfv5-col-qty"><col class="cfv5-col-factor"><col span="2" class="cfv5-col-qty"><col class="cfv5-col-heat"><col class="cfv5-col-total"><col class="cfv5-col-ratio"></colgroup><thead>
          <tr><th rowspan="3">설비구분</th><th colspan="6" class="cfv5-head-coal">Coal</th><th colspan="6" class="cfv5-head-bio">Bio-SRF</th><th colspan="2" class="cfv5-head-ratio">혼소율 산정</th></tr>
          <tr><th colspan="2">계측 사용량</th><th rowspan="2">계측기<br>보정계수</th><th colspan="2">실 사용량</th><th rowspan="2">투입열량<br>(Gcal)</th><th colspan="2">계측 사용량</th><th rowspan="2">계측기<br>보정계수</th><th colspan="2">실 사용량</th><th rowspan="2">투입열량<br>(Gcal)</th><th rowspan="2">총열량</th><th rowspan="2">혼소율</th></tr>
          <tr><th>기간(t)</th><th>평균(t/h)</th><th>기간(t)</th><th>평균(t/h)</th><th>기간(t)</th><th>평균(t/h)</th><th>기간(t)</th><th>평균(t/h)</th></tr>
        </thead><tbody data-cfv5-main-body>${rowsPlaceholder(3,15)}</tbody></table></div>

        <div class="cfv5-section-label">유기성 고형연료 · 축분 상세</div>
        <div class="cfv5-table-scroll"><table class="cfv5-grid cfv5-organic"><colgroup class="cfv5-detail-cols"><col class="cfv5-col-unit"><col span="2" class="cfv5-col-qty"><col class="cfv5-col-factor"><col span="2" class="cfv5-col-qty"><col class="cfv5-col-heat"><col span="2" class="cfv5-col-qty"><col class="cfv5-col-factor"><col span="2" class="cfv5-col-qty"><col class="cfv5-col-heat"><col class="cfv5-col-total"><col class="cfv5-col-ratio"></colgroup><thead>
          <tr><th rowspan="3">설비구분</th><th colspan="6" class="cfv5-head-organic">유기성 고형연료</th><th colspan="6" class="cfv5-head-manure">축분</th><th colspan="2" class="cfv5-head-ratio">혼소율 산정</th></tr>
          <tr><th colspan="2">사용량</th><th rowspan="2">보정계수</th><th colspan="2">실 사용량</th><th rowspan="2">투입열량<br>(Gcal)</th><th colspan="2">사용량</th><th rowspan="2">보정계수</th><th colspan="2">실 사용량</th><th rowspan="2">투입열량<br>(Gcal)</th><th rowspan="2">총열량</th><th rowspan="2">혼소율</th></tr>
          <tr><th>기간(t)</th><th>평균(t/h)</th><th>기간(t)</th><th>평균(t/h)</th><th>기간(t)</th><th>평균(t/h)</th><th>기간(t)</th><th>평균(t/h)</th></tr>
        </thead><tbody data-cfv5-organic-body>${manualRowsPlaceholder()}</tbody></table></div>
      </details>

      <details class="cfv5-warnings" data-cfv5-warning-box hidden><summary>자료 확인 내용</summary><ul data-cfv5-warnings></ul></details>
      <p class="cfv5-foot"><strong>계산 기준</strong> 바이오·유기성 및 축분·종합 혼소율은 모두 Coal+Bio+유기성+축분 전체 연료 열량 기준입니다. 필수 연료 자료가 확정되지 않으면 목표 혼소율을 임의의 0값으로 계산하지 않습니다.</p>
    </div>`;
  }
  function summaryPlaceholder(targetPercent=25){
    const cards=UNITS.map((unit,i)=>`<article class="cfv52-card" data-cfv52-unit="${unit}"><header><div class="cfv52-unit-title"><span class="cfv52-unit-number" aria-hidden="true">0${i+1}</span><div><strong>${i+1}호기</strong></div></div><span class="cfv52-card-status is-waiting">조회 전</span></header><div class="cfv52-metrics">
      ${summaryMetric('바이오 혼소율',null,{ratio:true})}
      ${summaryMetric('유기성 · 축분<br>미이용산림',null,{ratio:true})}
      ${summaryMetric('종합 혼소율',null,{ratio:true,emphasis:true})}
      </div>${fuelUsageMarkup(null)}${targetReferenceMarkup({targetPercent},{unit})}</article>`);
    cards.push(`<article class="cfv52-card cfv52-card-total"><header><strong>1·2호기 종합 혼소율</strong><span>열량 가중 기준</span></header><div class="cfv52-total-ratios">${summaryMetric('바이오 혼소율',null,{ratio:true})}${summaryMetric('유기성 · 축분 · 미이용산림 혼소율',null,{ratio:true})}${summaryMetric('종합 혼소율',null,{ratio:true,emphasis:true})}</div></article>`);
    return cards.join('');
  }
  function targetReferenceMarkup(reference,{open=false,unit='unit1'}={}){
    const ready=reference?.ready===true,closed=reference?.status==='closed';
    const goal=escapeHtml(reference?.targetPercent??25);
    const basis=reference?.dataAsOfLocal?.replace('T',' '),deadline=reference?.deadlineLocal?.replace('T',' ');
    const deadlineShort=deadline?deadline.slice(5):'다음 날 00:01';
    const message=reference?.message||'오늘 누적 조회 후 표시';
    // '마감'은 마감 저장에만 쓴다. 하루가 끝난 날짜는 '조회일 종료', 자정 전 자료만 있으면 하루 전체가 아니라고 알린다.
    const partial=closed&&reference.remainingHours*60>1.5;
    const state=closed?'조회일 종료':reference?.status==='invalid_input'?'입력 기준 확인 필요':ready?'':'당일 누적 조회 필요';
    const warning=reference?.status==='above_target'?`추가 Bio 없이 마감 예상 ${pct(reference.projectedRatioPercent)}`:'';
    return `<section class="cfv6-target cfv8-deadline-target cfv10-target${ready?'':' is-unavailable'}" data-cfv6-target>
      <div class="cfv10-target-head"><div class="cfv-target-inline" data-cfv-target-slot="${unit}"><button type="button" class="cfv-dark-target-edit" data-cfv-target-edit="${unit}" aria-expanded="false" aria-controls="cfv-dark-target-editor" aria-label="Bio ${goal}% 목표 수정, 1·2호기 공통" title="1·2호기 공통 · 이 브라우저에 저장"><span class="cfv6-target-label">Bio 목표 <b>${goal}%</b></span><span class="cfv-dark-edit-icon" aria-hidden="true">✎</span></button></div><span class="cfv10-target-deadline"${closed?' hidden':''}>마감까지 필요 투입량</span></div>
      <div class="cfv10-target-main"><strong class="cfv10-target-value" data-cfv6-target-bio>${ready?num(reference.targetBioTonPerHour):closed?'조회일 종료':'—'}${ready?' <small>t/h</small>':''}</strong></div>
      <p class="cfv10-target-warning" role="status">${warning?escapeHtml(warning):ready?escapeHtml(deadlineShort)+' 마감 기준':escapeHtml(partial?reference.dataAsOfLocal.slice(11)+'까지 자료 · 하루 전체 아님':closed?'추가 투입 목표 없음':message||state)}</p>
      ${ready?`<details class="cfv10-target-details" data-cfv10-target-details${open?' open':''}><summary>계산 근거</summary><div class="cfv10-target-detail-body"><p data-cfv8-target-basis>자료 ${escapeHtml(basis)} → 마감 ${escapeHtml(deadline)} · ${num(reference.remainingHours,2)}시간 기준</p><dl><div><dt>조회 Bio 평균</dt><dd><b data-cfv6-current-bio>${num(reference.currentBioTonPerHour)} t/h</b></dd></div><div><dt>추가 Bio 필요량</dt><dd data-cfv6-target-delta>${num(reference.additionalBioTon)} t</dd></div><div><dt>Coal 유지 추정</dt><dd><b data-cfv6-target-coal>${num(reference.coalTonPerHour)} t/h</b></dd></div><div><dt>유기성 유지 추정</dt><dd><b>${num(reference.organicTonPerHour)} t/h</b></dd></div><div><dt>축분 유지 추정</dt><dd><b>${num(reference.manureTonPerHour)} t/h</b></dd></div><div><dt>Bio 계측 투입 환산</dt><dd><b data-cfv8-target-measured>${num(reference.targetMeasuredBioTonPerHour)} t/h</b></dd></div></dl><p class="cfv8-target-note" data-cfv8-target-note>자료 이후 ${num(reference.lagHours*60,1)}분 경과 · 현재 구간을 다시 [계산하기]로 조회하면 최신 자료로 갱신합니다.</p></div></details>`:''}
    </section>`;
  }
  function fuelUsageMarkup(unit,scenario=null,estimated=false,calculationBasis=null,unitKey=''){
    return `<section class="cfv10-fuels" aria-label="연료 실사용량"><div class="cfv10-fuels-head"><strong>연료 실사용량</strong><span>누적 · 보정 적용</span></div><div class="cfv52-fuel-grid cfv10-fuel-grid">${['coal','bio','organic','manure','forest'].map(f=>{const value=unit?.[f]?.quantity,ready=typeof value==='number'&&Number.isFinite(value),hypothesis=f==='organic'&&ready&&(estimated||scenario?.kind==='cross-day-shared-what-if-v7'&&scenario?.verified===false),gap=calculationBasis?.affected?.find(row=>row.unit===unitKey&&row.fuel===f);return `<div class="cfv10-fuel cfv10-fuel-${f}${ready?'':' is-unavailable'}${hypothesis?' cfv18-hypothesis-organic':''}${gap?' cfv-quality-gap-fuel':''}" data-cfv10-fuel="${f}"${gap?' title="'+escapeHtml('원본 누적계 기준 · 품질 공백 최대 '+gap.maxGapSeconds.toFixed(1)+'초')+'"':''}><span class="cfv10-fuel-label">${FUEL_LABEL[f]}${hypothesis?' <em class="cfv18-assumption-label">(추정)</em>':gap?' <em class="cfv-quality-gap-label">품질 공백</em>':''}</span><strong class="cfv10-fuel-value">${ready?(hypothesis?'≈':'')+num(Math.max(0,value)):'—'}${ready?' <small>t</small>':''}</strong>${!ready&&f==='organic'&&scenario?.verified===false&&Number.isFinite(scenario?.unitTons)?'<span class="cfv10-fuel-scenario" title="Storage B의 기간 최솟값을 종료 재고로 추정한 참고 계산입니다. 실제 00:00 재고가 아닙니다.">추정 ≈'+num(scenario.unitTons,2)+'t</span>':''}</div>`;}).join('')}</div></section>`;
  }
  function rowsPlaceholder(count,cols){return Array.from({length:count},(_,i)=>`<tr><th>${i<2?i+1+'호기':'계'}</th>${Array.from({length:cols-1},()=>'<td>—</td>').join('')}</tr>`).join('');}
  function manualRowsPlaceholder(){return `<tr data-cfv5-manual-row="unit1"><th>1호기</th>${Array.from({length:14},()=>'<td>—</td>').join('')}</tr><tr data-cfv5-manual-row="unit2"><th>2호기</th>${Array.from({length:14},()=>'<td>—</td>').join('')}</tr><tr data-cfv5-manual-row="sum"><th>계</th>${Array.from({length:14},()=>'<td>—</td>').join('')}</tr>`;}
  function readSettings(container){const output={unit1:{},unit2:{}};for(const fuel of FUEL_KEYS){const c=Number(container.querySelector(`[data-cfv5-calorific="unit1:${fuel}"]`)?.value),f=Number(container.querySelector(`[data-cfv5-coefficient="unit1:${fuel}"]`)?.value);if(fuel==='forest'&&!c)continue;if(!Number.isFinite(c)||c<=0||c>50000||!Number.isFinite(f)||f<=0||f>100)throw new Error(`${FUEL_LABEL[fuel]} 발열량·보정계수를 확인해 주세요.`);output.unit1[fuel]={calorific:c,coefficient:f};output.unit2[fuel]={calorific:c,coefficient:f};}return output;}
  function writeSettings(container,settings){if(!settings)return;for(const fuel of FUEL_KEYS){const s=settings?.unit1?.[fuel]||settings?.unit2?.[fuel];for(const unit of UNITS){const c=container.querySelector(`[data-cfv5-calorific="${unit}:${fuel}"]`),f=container.querySelector(`[data-cfv5-coefficient="${unit}:${fuel}"]`);if(c)c.value=s?String(s.calorific):'';if(f)f.value=Number(s?.coefficient??1).toFixed(2);}}}
  function readManual(container){
    const out={unit1:{},unit2:{},receipts:{organic:null,manure:null}};
    if(container.dataset.cfvUsageInputMode==='manual')out.inputMode='manual';
    for(const unit of UNITS){
      for(const fuel of ['organic','manure','forest']){
        out[unit][fuel]=manualApi.parseValue(container.querySelector(`[data-cfv5-manual="${unit}:${fuel}"]`)?.value??'');
      }
    }
    for(const fuel of ['organic','manure']){
      out.receipts[fuel]=manualApi.parseValue(container.querySelector(`[data-cfv5-receipt="${fuel}"]`)?.value??'');
    }
    // COFIRING_DIRECT_BLANK_ZERO_V2
    // In direct/manual mode the UI displays blank quantities as 0. Treat those blanks
    // as numeric zero for validation and saving, while keeping automatic mode unchanged.
    if(out.inputMode==='manual'){
      for(const unit of UNITS){
        for(const fuel of ['organic','manure']){
          if(out[unit][fuel]===null)out[unit][fuel]=0;
        }
      }
      for(const fuel of ['organic','manure']){
        if(out.receipts[fuel]===null)out.receipts[fuel]=0;
      }
    }
    return out;
  }
  function manualForCalculation(values){const out={unit1:{},unit2:{}};for(const unit of UNITS)for(const fuel of ['organic','manure','forest']){if(fuel==='forest' && !Object.hasOwn(values?.[unit]??{},fuel))continue;const value=values?.[unit]?.[fuel];out[unit][fuel]=typeof value==='number'&&Number.isFinite(value)?value:0;}return out;}
  function writeManual(container,values){
    container.dataset.cfvUsageInputMode=values?.inputMode==='manual'?'manual':'auto';
    if(values?.inputMode==='manual')for(const input of container.querySelectorAll('[data-cfv5-receipt]'))delete input.dataset.cfv14Auto;
    for(const unit of UNITS){
      for(const fuel of ['organic','manure','forest']){
        const input=container.querySelector(`[data-cfv5-manual="${unit}:${fuel}"]`);
        if(input)input.value=tonInput2(values?.[unit]?.[fuel]);
      }
    }
    if(values&&Object.hasOwn(values,'receipts')){
      for(const fuel of ['organic','manure']){
        const input=container.querySelector(`[data-cfv5-receipt="${fuel}"]`);
        if(input&&input.dataset.cfv14Auto!=='1')input.value=tonInput2(values?.receipts?.[fuel]);
      }
    }
  }
  function average(q,hours){return typeof q==='number'&&Number.isFinite(q)&&hours>0?q/hours:null;}
  function coefficientCell(values){const a=values[0],b=values[1];return typeof a==='number'&&typeof b==='number'&&Math.abs(a-b)<1e-12?num(a,4):'—';}
  function renderMain(container,result){const body=container.querySelector('[data-cfv5-main-body]');if(!body)return;const hours=result?.period?.durationHours||0,rows=[];
    for(const [i,unit] of UNITS.entries()){
      const u=result?.units?.[unit];if(!u){rows.push(`<tr><th>${i+1}호기</th>${Array.from({length:14},()=>'<td>—</td>').join('')}</tr>`);continue;}
      rows.push(`<tr><th>${i+1}호기</th><td class="cfv5-measured">${num(u.coal.measuredQuantity)}</td><td>${num(average(u.coal.measuredQuantity,hours))}</td><td class="cfv5-factor">${num(u.coal.coefficient,4)}</td><td class="cfv5-actual">${num(u.coal.quantity)}</td><td>${num(u.coal.averageTonPerHour)}</td><td>${num(u.heats.coal,1)}</td><td class="cfv5-measured">${num(u.bio.measuredQuantity)}</td><td>${num(average(u.bio.measuredQuantity,hours))}</td><td class="cfv5-factor">${num(u.bio.coefficient,4)}</td><td class="cfv5-actual">${num(u.bio.quantity)}</td><td>${num(u.bio.averageTonPerHour)}</td><td>${num(u.heats.bio,1)}</td><td>${num(coalBioHeat(u),1)}</td><td class="cfv5-ratio">${pct(coalBioRatio(u))}</td></tr>`);
    }
    const one=result?.units?.unit1,two=result?.units?.unit2;
    rows.push(`<tr class="cfv5-sum"><th>계</th><td>${num(sum([one?.coal?.measuredQuantity,two?.coal?.measuredQuantity]))}</td><td>${num(sum([average(one?.coal?.measuredQuantity,hours),average(two?.coal?.measuredQuantity,hours)]))}</td><td>${coefficientCell([one?.coal?.coefficient,two?.coal?.coefficient])}</td><td class="cfv5-actual">${num(sum([one?.coal?.quantity,two?.coal?.quantity]))}</td><td>${num(sum([one?.coal?.averageTonPerHour,two?.coal?.averageTonPerHour]))}</td><td>${num(result?.combined?.heats?.coal,1)}</td><td>${num(sum([one?.bio?.measuredQuantity,two?.bio?.measuredQuantity]))}</td><td>${num(sum([average(one?.bio?.measuredQuantity,hours),average(two?.bio?.measuredQuantity,hours)]))}</td><td>${coefficientCell([one?.bio?.coefficient,two?.bio?.coefficient])}</td><td class="cfv5-actual">${num(sum([one?.bio?.quantity,two?.bio?.quantity]))}</td><td>${num(sum([one?.bio?.averageTonPerHour,two?.bio?.averageTonPerHour]))}</td><td>${num(result?.combined?.heats?.bio,1)}</td><td>${num(combinedCoalBio(result).heat,1)}</td><td class="cfv5-ratio">${pct(combinedCoalBio(result).ratio)}</td></tr>`);body.innerHTML=rows.join('');
  }
  function manualInput(unit,fuel,value,disabled){return `<input class="cfv5-manual-input" type="text" inputmode="decimal" data-cfv5-manual="${unit}:${fuel}" value="${value==null?'':escapeHtml(value)}" placeholder="0" ${disabled?'disabled':''}>`;}
  function renderOrganic(container,result,manualValues){
    const body=container.querySelector('[data-cfv5-organic-body]');if(!body)return;const hours=result?.period?.durationHours||safeHours(container),rows=[];
    for(const [i,unit] of UNITS.entries()){
      const u=result?.units?.[unit],ov=manualValues?.[unit]?.organic,mv=manualValues?.[unit]?.manure;
      rows.push(`<tr><th>${i+1}호기</th><td class="cfv5-measured">${num(ov)}</td><td>${num(average(ov,hours))}</td><td class="cfv5-factor">${num(u?.organic?.coefficient??settingFactor(container,unit,'organic'),4)}</td><td class="cfv5-actual">${num(u?.organic?.quantity)}</td><td>${num(u?.organic?.averageTonPerHour)}</td><td>${num(u?.heats?.organic,1)}</td><td class="cfv5-measured">${num(mv)}</td><td>${num(average(mv,hours))}</td><td class="cfv5-factor">${num(u?.manure?.coefficient??settingFactor(container,unit,'manure'),4)}</td><td class="cfv5-actual">${num(u?.manure?.quantity)}</td><td>${num(u?.manure?.averageTonPerHour)}</td><td>${num(u?.heats?.manure,1)}</td><td>${num(u?.heats?.total,1)}</td><td class="cfv5-ratio">${pct(u?.fuelRatios?.organicGroup)}</td></tr>`);
    }
    const one=result?.units?.unit1,two=result?.units?.unit2;
    rows.push(`<tr class="cfv5-sum"><th>계</th><td>${num(sum([manualValues?.unit1?.organic,manualValues?.unit2?.organic]))}</td><td>${num(sum([average(manualValues?.unit1?.organic,hours),average(manualValues?.unit2?.organic,hours)]))}</td><td>${coefficientCell([one?.organic?.coefficient??settingFactor(container,'unit1','organic'),two?.organic?.coefficient??settingFactor(container,'unit2','organic')])}</td><td class="cfv5-actual">${num(sum([one?.organic?.quantity,two?.organic?.quantity]))}</td><td>${num(sum([one?.organic?.averageTonPerHour,two?.organic?.averageTonPerHour]))}</td><td>${num(result?.combined?.heats?.organic,1)}</td><td>${num(sum([manualValues?.unit1?.manure,manualValues?.unit2?.manure]))}</td><td>${num(sum([average(manualValues?.unit1?.manure,hours),average(manualValues?.unit2?.manure,hours)]))}</td><td>${coefficientCell([one?.manure?.coefficient??settingFactor(container,'unit1','manure'),two?.manure?.coefficient??settingFactor(container,'unit2','manure')])}</td><td class="cfv5-actual">${num(sum([one?.manure?.quantity,two?.manure?.quantity]))}</td><td>${num(sum([one?.manure?.averageTonPerHour,two?.manure?.averageTonPerHour]))}</td><td>${num(result?.combined?.heats?.manure,1)}</td><td>${num(result?.combined?.heats?.total,1)}</td><td class="cfv5-ratio">${pct(result?.combined?.fuelRatios?.organicGroup)}</td></tr>`);body.innerHTML=rows.join('');
  }
  function summaryMetric(label,value,{digits=2,suffix='',ratio=false,emphasis=false}={}){
    const ready=typeof value==='number'&&Number.isFinite(value);
    const shown=ready?(ratio?value.toFixed(2)+'<small>%</small>':num(value,digits)+(suffix?' '+suffix:'')):'—';
    return `<div class="cfv52-metric${ratio?' cfv52-metric-ratio':''}${emphasis?' cfv52-metric-emphasis':''}"><span>${label}</span><strong>${shown}</strong></div>`;
  }
  function renderSummaryOriginal(container,result,manualValues,targetError=''){
    const host=container.querySelector('[data-cfv52-summary-grid]'),note=container.querySelector('[data-cfv52-summary-note]');if(!host)return;
    const targetPercent=targetPercentFor(container);
    // Preview one shared 00:00 assumption in the cards ONLY. The authoritative
    // lastResult, displayResult, adjustment and closure inputs stay untouched.
    // GS_COFIRING_ESTIMATE_AUTOSAVE_V1: use the same unrounded estimate as saving.
    const estimate=root.CofiringEstimateV1?.projection?.(result)||null;
    const projected=estimate?.result||sharedScenario?.project?.(result)||null;
    if(projected)result=projected;
    const isHypothesis=!!estimate||!!result?.hypothesisDisplay;
    const pendingHypothesis=result?.hypothesisDisplay?.kind==='pending';
    // Keep the shared editor and its draft/focus alive when results refresh.
    const restoreEditor=retainBioTargetEditor(container);
    const time=container.querySelector('[data-cfv-results-time]');
    if(time)time.textContent=result?.period?.endLocal?result.period.endLocal.replaceAll('-','.').replace('T',' · ')+' 기준':'';
    if(!result){host.innerHTML=summaryPlaceholder(targetPercent);restoreEditor();if(note)note.textContent='DataPARC 조회 전';return;}
    const cards=[],calculationBasis=calculationBasisFor(result,container),partial=partialPastDay(container,result.period);
    for(const [i,unit] of UNITS.entries()){
      const u=result?.units?.[unit],manualComplete=!!(u?.organic?.complete&&u?.manure?.complete),bioReady=coalBioRatio(u)!==null,provisional=result.organicUsage?.provisionalZero===true||result.organicUsage?.provisional===true;
      const unitGap=!isHypothesis&&calculationBasis?.affected?.some(row=>row.unit===unit);
      cards.push(`<article class="cfv52-card${isHypothesis?' cfv17-hypothesis-card':''}${unitGap?' cfv-quality-gap-card':''}" data-cfv52-unit="${unit}"><header><div class="cfv52-unit-title"><span class="cfv52-unit-number" aria-hidden="true">0${i+1}</span><div><strong>${i+1}호기</strong></div></div><span class="cfv52-card-status${manualComplete&&bioReady&&!provisional&&!partial?'':' is-waiting'}${unitGap?' cfv-quality-gap-status':''}"${unitGap?' title="'+escapeHtml(calculationBasis.calculationLabel)+'"':''}>${isHypothesis?(pendingHypothesis?'추정 계산 보류':'추정 계산 · 미확정'):result.organicUsage?.provisional?'추정 재고 · 임시 계산':provisional?'유기성 0t 임시 표시':manualComplete&&bioReady&&partial?escapeHtml(result.period.endLocal.slice(11)+'까지 · 하루 전체 아님'):manualComplete&&bioReady?(unitGap?'<span class="cfv-basis-chip">누적계 계산</span><span class="cfv-quality-chip">품질 공백</span>':calculationBasis?.calculationLabel||'계산 완료'):bioReady&&result?.organicUsage?.code==='ORGANIC_BOUNDARY_CORRECTION_REQUIRED'?'Coal·Bio 완료 · 유기성 미확인':bioReady?'종합 계산 대기':u?.coal?.complete&&u?.bio?.complete?'사용량 확인 · 재고 보완 필요':'조회값 확인'}</span></header><div class="cfv52-metrics">
        ${summaryMetric('바이오 혼소율',coalBioRatio(u),{ratio:true})}
        ${summaryMetric('유기성 · 축분<br>미이용산림',u?.fuelRatios?.organicGroup,{ratio:true})}
        ${summaryMetric('종합 혼소율',u?.fuelRatios?.total,{ratio:true,emphasis:true})}
      </div>${fuelUsageMarkup(u,result.organicUsage?.scenario,isHypothesis&&!pendingHypothesis,isHypothesis?null:calculationBasis,unit)}${targetReferenceMarkup(targetError?{status:'invalid_input',ready:false,message:targetError,targetPercent}:deadlineTargetApi?{...deadlineTargetApi.forUnit(u,result.period,{targetPercent}),ratioPercent:coalBioRatio(u)}:{targetPercent},{unit,open:host.querySelector?.('[data-cfv52-unit="'+unit+'"]')?.querySelector?.('[data-cfv10-target-details]')?.open===true})}</article>`);
    }
    cards.push(`<article class="cfv52-card cfv52-card-total${isHypothesis?' cfv17-hypothesis-card':''}"><header><strong>1·2호기 종합 혼소율</strong><span>${isHypothesis?'추정 계산 · 미확정':'열량 가중 기준'}</span></header><div class="cfv52-total-ratios">
      ${summaryMetric('바이오 혼소율',combinedCoalBio(result).ratio,{ratio:true})}
      ${summaryMetric('유기성 · 축분 · 미이용산림 혼소율',result?.combined?.fuelRatios?.organicGroup,{ratio:true})}
      ${summaryMetric('종합 혼소율',result?.combined?.ratios?.total,{ratio:true,emphasis:true})}
    </div></article>`);
    host.innerHTML=cards.join('');
    restoreEditor();
    if(note)note.textContent=isHypothesis?(pendingHypothesis?'추정 계산 보류':'추정 계산 · 미확정'):result?.organicUsage?.code==='ORGANIC_BOUNDARY_CORRECTION_REQUIRED'&&result?.organicUsage?.ok!==true?'Coal·Bio 완료 · 유기성 재고 미확인':partial?'하루 전체 결과가 아닙니다':calculationBasis?.displayLabel||(result?.warnings?.length?'자료 확인 필요':'계산 완료');
  }

  // COFIRING_ADJUSTED_COMPARISON_CARDS_V4
  function cfvAdjustmentNumber(value){
    const number=Number(value);return Number.isFinite(number)?number:null;
  }
  function cfvAdjustmentDelta(beforeValue,afterValue,{ratio=false,unit=''}={}){
    const before=cfvAdjustmentNumber(beforeValue),after=cfvAdjustmentNumber(afterValue);
    if(before===null||after===null)return null;
    const delta=after-before;if(Math.abs(delta)<0.005)return null;
    return {delta,up:delta>0,text:(delta>0?'+':'')+num(delta,2)+(ratio?'%p':unit?' '+unit:'')};
  }
  function cfvAppendAdjustmentDelta(target,beforeValue,afterValue,options={}){
    const change=cfvAdjustmentDelta(beforeValue,afterValue,options);if(!target||!change)return;
    const badge=root.document.createElement('span');
    badge.className='cfv-adjustment-delta '+(change.up?'is-up':'is-down');
    badge.textContent=(change.up?'▲ ':'▼ ')+change.text;
    badge.setAttribute('aria-label','원본 대비 '+change.text);
    target.appendChild(badge);
  }
  function cfvDecorateOriginalCard(card,unitIndex){
    if(!card)return card;
    card.classList.add('cfv-adjustment-original-card');
    card.dataset.adjustmentKind='original';
    const titleWrap=card.querySelector('.cfv52-unit-title > div');
    if(titleWrap&&!titleWrap.querySelector('.cfv-original-kind')){
      titleWrap.classList.add('cfv-original-unit-heading');
      const badge=root.document.createElement('span');badge.className='cfv-original-kind';badge.textContent='원본';titleWrap.appendChild(badge);
    }
    card.dataset.adjustmentUnitLabel=(unitIndex+1)+'호기 원본';
    return card;
  }
  function cfvDecorateAdjustedCard(card,unitIndex,beforeUnit,afterUnit){
    if(!card)return card;
    card.classList.add('cfv-adjustment-card');
    card.dataset.adjustmentKind='adjusted';
    card.dataset.adjustmentLabel=(unitIndex+1)+'호기 원본 → 혼소조정';
    card.querySelectorAll('[data-cfv6-target], .cfv8-deadline-target, .cfv10-target').forEach(node=>node.remove());
    const titleWrap=card.querySelector('.cfv52-unit-title > div');
    if(titleWrap){
      titleWrap.classList.add('cfv-adjustment-unit-heading');
      if(!titleWrap.querySelector('.cfv-adjustment-kind')){
        const badge=root.document.createElement('span');badge.className='cfv-adjustment-kind';badge.textContent='혼소조정';titleWrap.appendChild(badge);
      }
    }
    const header=card.querySelector('header');
    if(header&&!header.querySelector('.cfv-adjustment-applied')){
      const status=header.querySelector('.cfv52-card-status');
      const wrap=root.document.createElement('div');wrap.className='cfv-adjustment-header-status';
      const applied=root.document.createElement('span');applied.className='cfv-adjustment-applied';applied.textContent='혼소조정 적용';
      if(status){status.replaceWith(wrap);wrap.append(applied,status);}else{wrap.append(applied);header.appendChild(wrap);}
    }
    // 카드의 혼소율 순서(바이오 · 유기성 묶음 · 종합)로 짝을 맞춘다. 표시 이름이 바뀌어도 변화량이 빠지지 않는다.
    const ratiosOf=unit=>[coalBioRatio(unit),unit?.fuelRatios?.organicGroup,unit?.fuelRatios?.total];
    const beforeRatios=ratiosOf(beforeUnit),afterRatios=ratiosOf(afterUnit);
    card.querySelectorAll('.cfv52-metric').forEach((metric,index)=>cfvAppendAdjustmentDelta(metric.querySelector('strong'),beforeRatios[index],afterRatios[index],{ratio:true}));
    FUEL_KEYS.forEach(fuel=>{
      const fuelBox=card.querySelector('[data-cfv10-fuel="'+fuel+'"]');
      const value=fuelBox?.querySelector('.cfv10-fuel-value')||fuelBox?.querySelector('strong');
      cfvAppendAdjustmentDelta(value,beforeUnit?.[fuel]?.quantity,afterUnit?.[fuel]?.quantity,{unit:'t'});
    });
    return card;
  }
  // COFIRING_ADJUSTED_TOTAL_CARD_V1: 혼소조정 중에는 종합도 조정값(마감·오전회의와 같은 값)을 크게, 원본은 옆에 작게 보여 준다.
  function cfvDecorateAdjustedTotal(card,base,adjusted){
    if(!card)return card;
    card.classList.add('cfv-adjustment-total');card.dataset.adjustmentKind='adjusted-total';
    const basis=card.querySelector('header > span');if(basis)basis.textContent='혼소조정 적용 · 열량 가중 기준';
    const ratiosOf=result=>[combinedCoalBio(result).ratio,result?.combined?.fuelRatios?.organicGroup,result?.combined?.fuelRatios?.total];
    const before=ratiosOf(base),after=ratiosOf(adjusted);
    card.querySelectorAll('.cfv52-metric').forEach((metric,index)=>{
      const change=cfvAdjustmentDelta(before[index],after[index],{ratio:true});
      const note=root.document.createElement('small');note.className='cfv-adjustment-total-original'+(change?'':' is-same');
      note.textContent=change?'원본 '+pct(before[index])+' '+(change.up?'▲ ':'▼ ')+change.text:'원본과 같음';
      metric.appendChild(note);
    });
    return card;
  }
  function renderSummary(container,result,manualValues,targetError=''){
    const state=container?.__cfvAdjustedComparisonState;
    let restoreTonnage=()=>{};try{restoreTonnage=bioTonnageApi?.retain?.(container)||restoreTonnage;}catch(_){}
    const paintTonnage=()=>{
      let selectedPeriod=null;try{selectedPeriod=periodSpec(container);}catch(_){}
      // Use the unprojected source and decorate original cards after comparison cloning.
      const source=result&&state?.active&&state.base&&state.adjusted?state.base:result;
      try{bioTonnageApi?.render?.(container,source,{selectedPeriod,targetError});}catch(_){}
      try{restoreTonnage();}catch(_){}
    };
    if(!result||!state?.active||!state.base||!state.adjusted){
      if(!result&&container)container.__cfvAdjustedComparisonState={active:false,base:null,adjusted:null};
      renderSummaryOriginal(container,result,manualValues,targetError);paintTonnage();return;
    }
    const host=container.querySelector('[data-cfv52-summary-grid]');
    if(!host||!root.document?.createElement){renderSummaryOriginal(container,state.base,manualValues,targetError);paintTonnage();return;}

    renderSummaryOriginal(container,state.base,manualValues,targetError);
    const originalChildren=[...host.children];
    const originalCards=originalChildren.filter(node=>node.matches?.('[data-cfv52-unit]')).slice(0,UNITS.length).map((node,index)=>cfvDecorateOriginalCard(node.cloneNode(true),index));

    renderSummaryOriginal(container,state.adjusted,manualValues,targetError);
    const adjustedChildren=[...host.children].filter(node=>node.matches?.('[data-cfv52-unit]')).slice(0,UNITS.length);
    const trailingCards=[...host.children].filter(node=>!node.matches?.('[data-cfv52-unit]')).map(node=>cfvDecorateAdjustedTotal(node.cloneNode(true),state.base,state.adjusted));
    const adjustedCards=adjustedChildren.map((node,index)=>{
      const unit=UNITS[index];
      return cfvDecorateAdjustedCard(node.cloneNode(true),index,state.base?.units?.[unit],state.adjusted?.units?.[unit]);
    });

    host.replaceChildren(...originalCards,...adjustedCards,...trailingCards);
    const note=container.querySelector('[data-cfv52-summary-note]');if(note)note.textContent=calculationBasisFor(state.adjusted,container)?'혼소 조정 적용 · 누적계 기준 · 품질 공백 포함':'혼소 조정 적용';
    paintTonnage();
  }

  function retainBioTargetEditor(container){
    const editor=container.querySelector('[data-cfv-target-control]');
    const active=root.document?.activeElement,focused=editor?.contains?.(active)?active:null;
    if(editor)container.querySelector('[data-cfv-target-home]')?.appendChild?.(editor);
    return ()=>{
      if(!editor||editor.hidden)return;
      const unit=editor.dataset.unit,slot=container.querySelector('[data-cfv-target-slot="'+unit+'"]');
      if(!slot){editor.hidden=true;return;}
      slot.appendChild?.(editor);
      container.querySelector('[data-cfv-target-edit="'+unit+'"]')?.setAttribute?.('aria-expanded','true');
      focused?.focus?.({preventScroll:true});
    };
  }
  function safeHours(container){try{return periodSpec(container).durationHours;}catch(_){return 0;}}
  function settingFactor(container,unit,fuel){const n=Number(container.querySelector(`[data-cfv5-coefficient="unit1:${fuel}"]`)?.value);return Number.isFinite(n)?n:null;}
  // COFIRING_CENTERED_LOADING_V1: mirror presentation only; keep the final-ready guard intact.
  function updateSummaryLoading(container,text,tone=''){
    const panel=container.querySelector('[data-cfv-summary-loading]');if(!panel)return;
    panel.hidden=!container.classList.contains('cfv-summary-final-layout-pending');
    if(typeof text!=='string')return;
    const error=tone==='error',working=tone==='working';
    panel.dataset.tone=error?'error':working?'working':'preparing';
    const title=container.querySelector('[data-cfv-summary-loading-title]');
    const message=container.querySelector('[data-cfv-summary-loading-message]');
    const titleText=error?'자료를 확인해 주세요':working?'계산 중입니다':'결과를 준비하고 있습니다';
    const messageText=error?(text||'상단의 상태와 상세 안내를 확인해 주세요.'):'잠시만 기다려 주세요. 준비가 끝나면 결과가 자동으로 표시됩니다.';
    if(title&&title.textContent!==titleText)title.textContent=titleText;
    if(message&&message.textContent!==messageText)message.textContent=messageText;
  }
  function setStatus(container,text,tone=''){const el=container.querySelector('[data-cfv5-status]');if(el){el.textContent=text;el.dataset.tone=tone;}updateSummaryLoading(container,text,tone);statusRefreshers.get(container)?.();}
  function updateRange(container){updateModeControls(container);try{const p=periodSpec(container);container.querySelector('[data-cfv5-range]').textContent=queryMode(container)==='daily'?(p.durationHours<24?`${p.targetDate} 현재까지 누적 · 자료 기준 ${p.endLocal.slice(11)} · 계산하기로 현재까지 갱신`:`${p.targetDate} 하루 혼소율 · 24시간 기준`):`선택 기간 ${num(p.durationHours,2)}시간 · 1분 기준 · 종료 누적값 확인을 위해 다음 1분까지 조회`;const out=container.querySelector('[data-cfv7-daily-window]');if(out)out.textContent=`${p.startLocal.replace('T',' ')} ~ ${p.queryEnd.slice(0,16).replace('T',' ')}`;return p;}catch(e){container.querySelector('[data-cfv5-range]').textContent=e.message;const out=container.querySelector('[data-cfv7-daily-window]');if(out)out.textContent=queryMode(container)==='daily'?'계산일을 선택해 주세요.':'시작·종료 날짜와 시간을 확인해 주세요.';return null;}}
  function renderWarnings(container,result){const box=container.querySelector('[data-cfv5-warning-box]'),list=container.querySelector('[data-cfv5-warnings]'),warnings=result?.warnings||[];box.hidden=!warnings.length;list.innerHTML=warnings.map(w=>`<li>${escapeHtml(w)}</li>`).join('');}
  // COFIRING_ACTIVE_ADJUSTMENT_REVERT_WHITE_BOLD_RUNTIME_V3
  function ensureActiveResetWhiteBoldRuntimeV3(){
    const id='cfv-active-reset-white-bold-runtime-v3';
    if(!root.document||root.document.getElementById(id))return;
    const style=root.document.createElement('style');
    style.id=id;
    style.textContent=[
      '#efficiencyCofiringDraftView .cofiring-period-v5 .cfv56-summary-actions [data-cfv56-active-reset]{min-width:78px!important;border-color:#a7c9ec!important;background:#fff!important;color:#2f6fae!important;font-weight:800!important;box-shadow:0 1px 3px #152d4010!important}',
      '#efficiencyCofiringDraftView .cofiring-period-v5 .cfv56-summary-actions [data-cfv56-active-reset]:hover:not(:disabled){border-color:#86b4e2!important;background:#f8fbff!important;color:#245f9c!important;font-weight:800!important;box-shadow:0 2px 5px #4f8fd210!important}',
      '#efficiencyCofiringDraftView .cofiring-period-v5 .cfv56-summary-actions [data-cfv56-active-reset]:active:not(:disabled){border-color:#76a8da!important;background:#f2f7fc!important;color:#1f568d!important;font-weight:800!important;box-shadow:0 1px 2px #4f8fd20e!important}'
    ].join('');
    (root.document.head||root.document.documentElement).appendChild(style);
  }
  function mount(container){
    ensureActiveResetWhiteBoldRuntimeV3();
    if(!container||container.dataset.cofiringV5Mounted==='true')return null;container.dataset.cofiringV5Mounted='true';container.classList.add('cofiring-period-v5','cfv7-daily-date','cfv10-summary-ui','cfv11-status-ui');container.innerHTML=markup();
    bioTargets.set(container,storedBioTarget());
    const targetInput=container.querySelector('[data-cfv-target-input]');
    const targetEditor=container.querySelector('[data-cfv-target-control]');
    if(targetInput)targetInput.value=String(targetPercentFor(container));
    paintBioTarget(container);
    const mobile=isMobile();if(!mobile){try{cfvSummaryLayoutPending(queryMode(container)==='daily');}catch(_){cfvSummaryLayoutPending(false);}}let reference=null,lastResult=null,displayResult=null,periodGeneration=0,settingsDirty=false,manualDirty=false,manualTouched=false,disposed=false,fastPrepTimer=null,fastPrepGeneration=0,inputRecalcTimer=null,adjustmentActive=false,conflictRetrying=false,selectedStoreKey='';
    let clickTiming=null,clickToken=null,clickContext=null,clickBusy=false,renderedRequestId=null,estimatedSnapshot=null,dayBoundaryTimer=null,deadlineRefreshTimer=null,selectionEpoch=0,deadlineInputError='',pendingDailyDraft=null,restoringSaved=false,refreshingInputs=false;
    // COFIRING_QUERY_OVERLAY_V2: reuse the guarded click lifecycle and its clock.
    const queryOverlay=container.querySelector('[data-cfv-query-overlay]');
    const queryOverlayPhase=container.querySelector('[data-cfv-query-overlay-phase]');
    const queryOverlayElapsed=container.querySelector('[data-cfv-query-overlay-elapsed]');
    const queryOverlayHost=container.closest?.('#efficiencyCofiringDraftView')?.parentElement;
    // Keep the layer in the visible workspace, outside the scrolling document.
    if(queryOverlay&&queryOverlayHost?.classList.contains('efficiency-team-workspace'))queryOverlayHost.appendChild(queryOverlay);
    function paintQueryOverlay(s){
      if(!queryOverlay)return;
      const showing=clickIsCurrent()&&['running','finishing'].includes(s.status);
      queryOverlay.hidden=!showing;
      container.classList.toggle('cfv-query-overlay-active',showing);
      container.setAttribute('aria-busy',String(showing));
      if(!showing)return;
      const phase=s.status==='finishing'?'계산 결과를 화면에 표시하고 있어요':s.phase||'필요한 자료를 불러오고 있어요';
      if(queryOverlayPhase&&queryOverlayPhase.textContent!==phase)queryOverlayPhase.textContent=phase;
      const seconds=Math.max(0,Math.floor((s.elapsedMs||0)/1000));
      const elapsed=`경과 ${String(Math.floor(seconds/60)).padStart(2,'0')}:${String(seconds%60).padStart(2,'0')}`;
      if(queryOverlayElapsed&&queryOverlayElapsed.textContent!==elapsed)queryOverlayElapsed.textContent=elapsed;
    }
    // The editing transaction is separate from the persisted manual/automatic mode.
    let usageEditSnapshot=null;
    // 저장된 사용량은 날짜를 고를 때와 저장 버전이 바뀔 때만 칸에 쓴다. 같은 버전을 다시 읽었다고
    // 마감에서 복원한 축분·미이용산림 값을 빈칸으로 되돌리면 다시 마감할 때 그 값이 빠진다.
    let manualPaintedRevision=null;
    const ratioPercent=fuel=>{
      const input=container.querySelector('[data-cfv-ratio="'+fuel+'"]');
      const value=Number(input?.value);
      return input&&input.value.trim()!==''&&Number.isFinite(value)&&value>=0&&value<=100?value:null;
    };
    function ratioLabel(fuel){const ratio=ratioPercent(fuel);return ratio===null?'비율 확인 필요':ratio+':'+(100-ratio);}
    // COFIRING_ALLOCATION_RATIO_V1: the day's shares come from the server. A daily
    // edit is saved for that date (later unsaved dates inherit it); a period
    // calculation starts from its first day's share and keeps edits on this screen.
    let ratioDirty=false,ratioSaveTimer=null;
    const otherShare=value=>'2호기 '+Math.round((100-value)*100)/100+'%';
    function writeRatio(fuel,value){
      const input=container.querySelector('[data-cfv-ratio="'+fuel+'"]');if(input)input.value=String(value);
      const other=container.querySelector('[data-cfv-ratio-other="'+fuel+'"]');if(other)other.textContent=otherShare(value);
    }
    function ratioSourceText(s,daily){
      if(s.loading)return ['배분비 불러오는 중',''];
      if(s.error)return [s.error,'error'];
      if(!daily){return [(s.source==='saved'?s.effectiveDate+' 배분비':'기본 50:50')+' · 기간 계산은 이 화면에서만 바뀝니다',''];}
      if(ratioDirty)return s.saving?['배분비 저장 중','']:s.saveError?['배분비 저장 실패 · '+s.saveError,'error']:['배분비 수정됨 · 저장 대기',''];
      if(s.source==='saved'&&s.effectiveDate===s.targetDate)return ['이 날짜 저장값'+(s.updatedByName?' · '+s.updatedByName:''),''];
      if(s.source==='saved')return [s.effectiveDate+' 저장값 이어받음',''];
      return ['저장값 없음 · 기본 50:50',''];
    }
    function paintRatio(){
      if(!ratios)return;
      const s=ratios.state(),daily=queryMode(container)==='daily';let changed=false;
      if(s.loaded&&!ratioDirty){
        for(const fuel of ['organic','manure']){
          const input=container.querySelector('[data-cfv-ratio="'+fuel+'"]');
          if(input&&(String(input.value??'').trim()===''||Number(input.value)!==s[fuel])){writeRatio(fuel,s[fuel]);changed=true;}
        }
      }
      for(const fuel of ['organic','manure']){const input=container.querySelector('[data-cfv-ratio="'+fuel+'"]');if(input)input.disabled=mobile||s.loading;}
      const label=container.querySelector('[data-cfv-ratio-source]');
      if(label){const [text,tone]=ratioSourceText(s,daily);label.textContent=text?text+' · ':'';label.dataset.tone=tone;if(label.style)label.style.color=tone==='error'?'#b42318':'';}
      if(changed&&reference&&storesReady()){updateOrganicInventoryUsage();calculate();}
    }
    function clearRatioSave(){if(ratioSaveTimer){root.clearTimeout?.(ratioSaveTimer);ratioSaveTimer=null;}}
    function scheduleRatioSave(delay=700){clearRatioSave();if(!ratios||queryMode(container)!=='daily')return;ratioSaveTimer=root.setTimeout?.(()=>{ratioSaveTimer=null;void saveRatioNow();},delay)||null;}
    function flushRatioSave(){clearRatioSave();if(ratioDirty)void saveRatioNow();}
    // COFIRING_MANUAL_ORGANIC_SPLIT_V1: 사용량이 '직접 입력'인 날도 유기성 배분비를 바꾸면 지금
    // 총사용량을 새 비율로 바로 나눈다(총량은 그대로). 일별 화면은 비율과 함께 저장하고,
    // [수정] 중이거나 기간 계산이면 [저장]으로 확정한다. 저장 전에는 마감에 쓰지 않는다.
    let organicSplitPending=false;
    const manualUsageMode=()=>container.dataset.cfvUsageInputMode==='manual';
    function organicSplit(){
      const ratio=ratioPercent('organic');
      if(ratio===null||!manualUsageMode())return null;
      const inputs=UNITS.map(unit=>container.querySelector('[data-cfv5-manual="'+unit+':organic"]'));
      const now=inputs.map(input=>Number(String(input?.value??'').trim()||0));
      if(inputs.some(input=>!input)||now.some(value=>!Number.isFinite(value)||value<0))return null;
      const total=Math.round((now[0]+now[1])*100)/100,one=Math.round(total*ratio)/100;
      const next=[one,Math.round((total-one)*100)/100];
      return {inputs,total,next,same:next.every((value,i)=>Math.abs(value-now[i])<0.015)};
    }
    function applyOrganicSplit(){
      const state=manual?.state(),split=organicSplit();
      if(!split||split.same||mobile||!state?.canEdit||!state.loaded||state.loading||state.saving)return false;
      split.inputs.forEach((input,i)=>{input.value=split.next[i].toFixed(2);});
      manualDirty=true;manualTouched=true;
      const label=container.querySelector('[data-cfv5-manual-state]');
      if(label)label.textContent='유기성 '+ratioLabel('organic')+' 배분 · '+(usageEditSnapshot||queryMode(container)!=='daily'?'미저장':'저장 대기');
      return true;
    }
    function paintOrganicSplit(blocked){
      const button=container.querySelector('[data-cfv-ratio-organic-apply]');if(!button)return;
      const split=mobile?null:organicSplit();
      button.hidden=!split||split.same;button.disabled=blocked;
      if(!button.hidden)button.title='유기성 총 '+num(split.total,2)+'t을 1호기 '+num(split.next[0],2)+'t · 2호기 '+num(split.next[1],2)+'t으로 나눕니다.';
    }
    async function saveOrganicSplit(){
      if(!organicSplitPending)return true;
      if(usageEditSnapshot||!manualUsageMode()||queryMode(container)!=='daily')return false;
      const key=selectedStoreKey,moved=()=>disposed||selectedStoreKey!==key;
      // [저장]을 먼저 눌러 저장 중이면 끝난 뒤에 나눈다.
      for(let i=0;i<40&&manual?.state().saving;i++){await new Promise(done=>root.setTimeout?.(done,250));if(moved())return false;}
      applyOrganicSplit();
      const ratio=ratioPercent('organic'),values=readManual(container),saved=manual.state().values;
      const stored=saved?.inputMode==='manual'&&UNITS.every(unit=>Math.abs(values[unit].organic-Number(saved[unit]?.organic))<0.005);
      if(!stored){
        validateOrganicAllocationBeforeSave(values);
        if(!await manual.save(values)||moved())return false;
      }
      if(ratioPercent('organic')===ratio)organicSplitPending=false;
      if(usageEditSnapshot)return true;
      manualDirty=false;manualTouched=false;paintManual(true);if(reference)calculate();
      return true;
    }
    function notifyAllocationSaved(date){
      if(root.CustomEvent)container.dispatchEvent?.(new root.CustomEvent('cofiring:allocation-ratio-saved',{detail:{targetDate:date}}));
    }
    async function saveRatioNow(){
      if(!ratios||!ratioDirty||queryMode(container)!=='daily')return false;
      const organic=ratioPercent('organic'),manure=ratioPercent('manure');
      if(organic===null||manure===null){paintRatio();return false;}
      const s=ratios.state();
      if(!s.loaded||s.loading||!s.canEdit){paintRatio();return false;}
      if(s.saving){scheduleRatioSave(300);return false;}
      // 다시 나눈 사용량도 같은 때 보낸다: 바로 다른 날짜로 옮겨도 비율만 저장되지 않는다.
      const split=saveOrganicSplit().catch(error=>{setStatus(container,error.message,'error');return false;});
      const date=s.targetDate,ok=await ratios.save({organic,manure});
      await split;
      if(disposed)return false;
      const now=ratios.state();
      if(now.targetDate!==date)return ok;
      if(!ok){paintRatio();return false;}
      // An edit typed while saving keeps the screen dirty and is saved next.
      if(ratioPercent('organic')!==now.organic||ratioPercent('manure')!==now.manure){scheduleRatioSave(300);paintRatio();return true;}
      ratioDirty=false;paintRatio();notifyAllocationSaved(date);
      return true;
    }
    async function refreshRatio(){if(!ratios||ratioDirty||disposed)return;await ratios.load({force:true});paintRatio();}

    for(const fuel of ['organic','manure']){
      const input=container.querySelector('[data-cfv-ratio="'+fuel+'"]');
      input?.addEventListener('input',()=>{
        const ratio=ratioPercent(fuel),other=container.querySelector('[data-cfv-ratio-other="'+fuel+'"]');
        if(other)other.textContent=ratio===null?'0~100 입력':otherShare(ratio);
        if(ratios){ratioDirty=true;if(ratioPercent('organic')!==null&&ratioPercent('manure')!==null)scheduleRatioSave();else clearRatioSave();paintRatio();}
        if(fuel==='organic'&&ratio!==null){
          if(manualUsageMode()){organicSplitPending=true;applyOrganicSplit();}
          updateOrganicInventoryUsage();if(reference&&storesReady())calculate();
        }
      });
      input?.addEventListener('change',()=>{if(ratioDirty)flushRatioSave();});
    }
    container.querySelector('[data-cfv-ratio-organic-apply]')?.addEventListener('click',async()=>{
      const date=ratios?.state().targetDate;
      organicSplitPending=true;
      if(!applyOrganicSplit()){organicSplitPending=false;return;}
      updateOrganicInventoryUsage();if(reference&&storesReady())calculate();
      if(usageEditSnapshot||queryMode(container)!=='daily')return;
      if(ratioDirty){flushRatioSave();return;}
      try{if(await saveOrganicSplit()&&date===ratios?.state().targetDate)notifyAllocationSaved(date);}
      catch(error){setStatus(container,error.message,'error');}
    });
    container.querySelector('[data-cfv-ratio-manure-apply]')?.addEventListener('click',()=>{
      const ratio=ratioPercent('manure');
      if(ratio===null){setStatus(container,'축분 배분비는 0~100%로 입력하세요.','error');return;}
      const state=manual?.state();
      if(mobile||!state?.canEdit||!state.loaded||state.loading||state.saving||!usageEditSnapshot){setStatus(container,'먼저 사용량 수정 버튼을 누른 뒤 축분 배분을 적용하세요.','error');return;}
      const a=container.querySelector('[data-cfv5-manual="unit1:manure"]'),b=container.querySelector('[data-cfv5-manual="unit2:manure"]');
      const x=String(a?.value??'').trim(),y=String(b?.value??'').trim();
      if(!a||!b||[x,y].some(v=>v!==''&&(!Number.isFinite(Number(v))||Number(v)<0))){setStatus(container,'축분 사용량을 확인하세요.','error');return;}
      const total=Number(x||0)+Number(y||0),one=Math.round(total*ratio/100*10000)/10000;
      a.value=one.toFixed(4);b.value=(Math.round((total-one)*10000)/10000).toFixed(4);
      manualDirty=true;manualTouched=true;
      const label=container.querySelector('[data-cfv5-manual-state]');if(label)label.textContent='축분 '+ratioLabel('manure')+' 배분 · 미저장';
      if(reference&&storesReady())calculate();
    });
    const usageFields=()=>[...container.querySelectorAll('[data-cfv5-manual],[data-cfv5-receipt]')];
    function paintUsageEditor(blocked){
      const editing=!!usageEditSnapshot;
      container.dataset.cfvUsageEditing=String(editing);
      const edit=container.querySelector('[data-cfv5-manual-edit]');
      if(edit){edit.disabled=blocked||editing;edit.setAttribute('aria-pressed',String(editing));}
      const revert=container.querySelector('[data-cfv5-manual-revert]');
      if(revert)revert.disabled=blocked||!editing;
      for(const input of usageFields()){
        input.readOnly=!editing;input.setAttribute('aria-readonly',String(!editing));
      }
    }
    // COFIRING_MORNING_MEETING_ORGANIC_AUTOFILL_V1
    // COFIRING_ORGANIC_SOURCE_DECOUPLE_V1
    const COFIRING_EXTERNAL_ORGANIC_AUTOFILL_ENABLED=false;
    let morningOrganicSelection='',morningCardObserver=null,morningCardObserved=null,morningCardBindTimer=null,morningCardBindAttempts=0;
    const morningOrganicTouched=new Set(),morningOrganicAuto=new Map();
    const settings=settingsApi?.create({getHeaders:authHeaders,canEdit:()=>!isMobile(),onChange:()=>paintSettings()})||null;
    const manual=manualApi?.create({getHeaders:authHeaders,canEdit:()=>!isMobile(),onChange:()=>paintManual()})||null;
    const ratios=ratioApi?.create({getHeaders:authHeaders,canEdit:()=>!isMobile(),onChange:()=>paintRatio()})||null;
    const live=liveApi?.createPeriod({getHeaders:authHeaders,canQuery:()=>!isMobile()&&selectedDayAvailability().ready,isVisible:()=>visible(),onChange:s=>paintLive(s),onTiming:event=>{if(!clickToken||!clickIsCurrent())return;if(event.name==='request_accepted')clickTiming?.acceptRequest(clickToken,event.requestId);clickTiming?.mark(clickToken,event.name,event.requestId);},onResult:r=>{if(!sameSelectedPeriod(r?.report?.reference)||!selectedDayAvailability().ready)return;reference={...r.report.reference,organicInventoryReady:r.report.organicInventoryReady===true,organicInventory:r.report.organicInventory||null,organicInventorySamples:r.report.organicInventorySamples||null};updateOrganicInventoryUsage();if(storesReady())calculate();}})||null;
    clickTiming=root.CofiringClickTimingV1?.create({isCurrent:()=>clickIsCurrent(),onChange:s=>paintClickTiming(s)});
    function clickIsCurrent(){try{return !!clickContext&&!disposed&&visible()&&clickContext.epoch===selectionEpoch&&clickContext.spec===JSON.stringify(currentSpec())&&clickContext.auth===String(authHeaders().Authorization||authHeaders().authorization||'');}catch(_){return false;}}
    // SOLID_FUEL_RECEIPT_LINK_V1
    let receiptSyncGeneration=0,receiptSyncState={status:'idle',signature:'',value:null},organicUsageState=null;
    const inventoryCorrections=inventoryCorrectionApi?.create({host:container.querySelector('[data-cfv-inventory-correction]'),getHeaders:authHeaders,canEdit:()=>!mobile,onChange:()=>{if(disposed)return;if(reference&&storesReady())calculate();else updateOrganicInventoryUsage();}})||null;
    function receiptSource(text,tone=''){const el=container.querySelector('[data-cfv14-receipt-source]');if(el){el.textContent=text;el.dataset.tone=tone;}}
    function resetReceiptAuto(){for(const input of container.querySelectorAll('[data-cfv5-receipt]')){delete input.dataset.cfv14Auto;input.readOnly=false;input.removeAttribute('aria-readonly');}}
    function setReceiptAutoValues(receipts){for(const fuel of ['organic','manure']){const input=container.querySelector(`[data-cfv5-receipt="${fuel}"]`);if(!input)continue;const value=receipts?.[fuel];if(typeof value!=='number'||!Number.isFinite(value)||value<0)throw new Error('입고량 응답을 확인해 주세요.');input.value=tonInput2(value);input.dataset.cfv14Auto='1';input.readOnly=true;input.setAttribute('aria-readonly','true');}}
    // total·note는 카드 제목 옆의 큰 총사용량 표시(cofiring-usage-layout-v1.js)가 읽는다.
    function organicUsageSource(text,tone='',total=null,note=''){
      const el=container.querySelector('[data-cfv15-organic-usage]');
      if(!el)return;
      if(total===null){delete el.dataset.total;delete el.dataset.note;}
      else{el.dataset.total=num(total,2);el.dataset.note=note;}
      el.textContent=text;el.dataset.tone=tone;
    }

    // COFIRING_ORGANIC_BOUNDARY_DETAIL_V3
    function renderOrganicBoundaryDetail(
      inventory,
      usage,
      startTotal,
      receipt,
      endTotal,
      unit1,
      unit2,
      allocationOk,
      {rawUsage=usage,provisionalZero=false,message=''}={}
    ){
      const el=container.querySelector(
        '[data-cfv15-organic-usage]'
      );

      if(!el)return;

      const samples=
        Array.isArray(inventory?.samples)
          ?inventory.samples
          :[];

      const byKey=
        new Map(
          samples.map(item=>[
            String(item?.key||''),
            item||{}
          ])
        );

      const fmtTime=value=>{
        const text=
          String(value||'');

        const match=
          /^20\d{2}-(\d{2})-(\d{2})T(\d{2}:\d{2}:\d{2})/.exec(
            text
          );

        return match
          ?match[1]+'/'+match[2]+' '+match[3]
          :'-';
      };

      const row=(key,label)=>{
        const boundaryTime=side=>{const boundary=inventory?.boundaries?.[side]?.[key];return boundary?.source==='operator'?(boundary.boundaryLocal.replace('T',' ')+' · '+(boundary.correction?.method==='estimated'?'추정':'확정')+' 보완'):fmtTime(byKey.get(key)?.[side+'Time']);};
        const sample=
          byKey.get(key)||{};

        const startValue=
          Number(
            inventory?.start?.[key]
          );

        const endValue=
          Number(
            inventory?.end?.[key]
          );

        return (
          '<div class="cfv16-organic-row">'+
            '<b>'+label+'</b>'+

            '<span>'+
              '<strong>'+
                num(startValue,3)+'t'+
              '</strong>'+
              '<small>'+
                escapeHtml(
                  boundaryTime('start')
                )+
              '</small>'+
            '</span>'+

            '<span>'+
              '<strong>'+
                num(endValue,3)+'t'+
              '</strong>'+
              '<small>'+
                escapeHtml(
                  boundaryTime('end')
                )+
              '</small>'+
            '</span>'+
          '</div>'
        );
      };

      el.dataset.tone=
        allocationOk&&!provisionalZero
          ?'ready'
          :'working';

      el.innerHTML=
        '<div class="cfv16-organic-main">'+
          '<strong>유기성 총 '+
            num(usage,provisionalZero?2:3)+'t'+(provisionalZero?' · 임시 표시':'')+
          '</strong>'+
          ' · 1호기 <b>'+
            num(unit1,provisionalZero?2:4)+'t'+
          '</b>'+
          ' / 2호기 <b>'+
            num(unit2,provisionalZero?2:4)+'t'+
          '</b>'+
          ' · '+ratioLabel('organic')+' 자동배분'+
        '</div>'+

        '<div class="cfv16-organic-calc">'+
          '계산: 시작재고 '+
          '<b>'+num(startTotal,3)+'t</b>'+
          ' + 입고 '+
          '<b>'+num(receipt,3)+'t</b>'+
          ' - 종료재고 '+
          '<b>'+num(endTotal,3)+'t</b>'+
          ' = <strong>'+
            num(rawUsage,3)+'t'+
          '</strong>'+
        '</div>'+
        (provisionalZero?'<p class="cfv16-organic-warning" role="status">'+escapeHtml(message)+'</p>':'')+

        '<details class="cfv16-organic-detail">'+
          '<summary>A/B/Day 상세</summary>'+

          '<div class="cfv16-organic-box">'+

            '<div class="cfv16-organic-head">'+
              '<b>구분</b>'+
              '<span>시작재고</span>'+
              '<span>종료재고</span>'+
            '</div>'+

            row(
              'organicStorageSiloA',
              'Storage A'
            )+

            row(
              'organicStorageSiloB',
              'Storage B'
            )+

            row(
              'organicDaySilo',
              'Day Silo'
            )+

            '<div class="cfv16-organic-total">'+
              '<b>합계</b>'+
              '<span><strong>'+
                num(startTotal,3)+'t'+
              '</strong></span>'+
              '<span><strong>'+
                num(endTotal,3)+'t'+
              '</strong></span>'+
            '</div>'+

            '<div class="cfv16-organic-equation">'+
              '사용량 = '+
              num(startTotal,3)+
              ' + '+
              num(receipt,3)+
              ' - '+
              num(endTotal,3)+
              ' = <strong>'+
                num(rawUsage,3)+'t'+
              '</strong>'+
            '</div>'+
          '</div>'+
        '</details>';
      // Keep complete calculation provenance for inspection but show it
      // only after the operator expands '계산 근거 보기'.
      const detailed=el.innerHTML;
      el.innerHTML='<span class="cfv17-brief">유기성 총 '+num(usage,2)+'t · 호기별 '+num(unit1,2)+'t'+(inventory?.basis==='provisional_dataparc_period_boundary'?' · 추정 계산 · 미확정':'')+'</span>'+
        '<details class="cfv17-organic-math"><summary>계산 근거 보기</summary>'+detailed+'</details>';
    }

    function updateOrganicInventoryUsage(){
      let spec=null;try{spec=currentSpec();}catch(_){}
      const state=manual?.state();
      const direct=container.dataset.cfvUsageInputMode==='manual';
      inventoryCorrections?.setContext(spec,direct?null:reference);
      const blocked=mobile||!state?.canEdit||!state.loaded||state.loading||state.saving;
      paintUsageEditor(blocked);
      if(direct){
        resetReceiptAuto();
        for(const input of usageFields())input.placeholder='0';
        paintUsageEditor(blocked);
        let values=null;try{values=readManual(container);}catch(_){}
        const total=core.organicManualUsage(values,spec);organicUsageState=total;
        receiptSource('직접 입력','manual');
        organicUsageSource(total.ok?'유기성 총 '+num(total.usage,3)+'t · 직접 입력':total.message,total.ok?'manual':'error',total.ok?total.usage:null,'직접 입력');
        paintOrganicSplit(blocked);
        const save=container.querySelector('[data-cfv5-manual-save]');if(save)save.disabled=blocked||!total.ok;
        return total;
      }
      paintOrganicSplit(blocked);
      if(!state?.loaded||state.loading){
        organicUsageState={ok:false,message:'저장된 사용량 확인 중'};
        const save=container.querySelector('[data-cfv5-manual-save]');if(save)save.disabled=true;
        return organicUsageState;
      }
      const receiptInput=container.querySelector('[data-cfv5-receipt="organic"]');
      const rawReceipt=String(receiptInput?.value??'').trim();
      const signature=spec?JSON.stringify({startLocal:spec.startLocal,endLocal:spec.endLocal}):'';
      const daily=queryMode(container)==='daily';
      const receipt=daily?(receiptSyncState.status==='ready'&&receiptSyncState.signature===signature?receiptSyncState.value:null):
        rawReceipt===''?null:Number(rawReceipt);
      // COFIRING_ORGANIC_PROVISIONAL_CURRENT_DAY_V1: only today's incomplete daily balance may display a provisional zero.
      const today=defaultCalculationDate();
      const allowProvisionalZero=daily&&spec?.startLocal===today+'T00:00'&&spec?.endLocal?.slice(0,10)===today;
      const ratio=ratioPercent('organic');
      if(ratio===null){organicUsageState={ok:false,message:'유기성 배분비는 0~100%로 입력하세요.'};const save=container.querySelector('[data-cfv5-manual-save]');if(save)save.disabled=true;return organicUsageState;}
      const total=inventoryCorrections?inventoryCorrections.usage(receipt,{allowProvisionalZero}):core.organicInventoryUsage(reference,receipt,spec,{allowProvisionalZero,unit1Percent:ratio});
      // Keep corrected inventory totals and quality flags; redistribute only the confirmed total.
      if(total?.ok&&inventoryCorrections){
        const unit1=Math.round((total.usage*ratio/100)*10000)/10000;
        const unit2=Math.round((total.usage-unit1)*10000)/10000;
        total.allocation={...total.allocation,unit1,unit2,ok:Number.isFinite(unit1)&&Number.isFinite(unit2)};
      }
      // V7 overrides the older 23-day reference-only preview only when
      // no shared-boundary scenario is available. Never modify official usage.
      if(!total?.scenario&&total?.code==='ORGANIC_BOUNDARY_CORRECTION_REQUIRED'){
        total.scenario=root.CofiringOrganicScenarioV5?.scenario?.(reference,receipt,spec)||null;
      }
      organicUsageState=total;
      let autoChanged=false;
      for(const unit of UNITS){
        const input=container.querySelector('[data-cfv5-manual="'+unit+':organic"]');
        if(!input)continue;
        input.readOnly=true;input.setAttribute('aria-readonly','true');
        input.placeholder=total.scenario?'추정 계산':total.sharedScenarioPending?'공통 추정 확인 중':total.ok?'0':'확인 필요';
        const value=total.scenario||total.sharedScenarioPending?'':total.ok?total.allocation[unit].toFixed(2):'';
        if(String(input.value??'')!==value){
          // Display precision alone must not turn a saved value into an unsaved edit.
          if(String(input.value??'').trim()===''||Number(input.value)!==Number(value))autoChanged=true;
          input.value=value;
        }
      }
      if(total.scenario?.kind==='cross-day-shared-what-if-v7'){
        const s=total.scenario,detail=container.querySelector('[data-cfv15-organic-usage]');
        organicUsageSource('추정 계산 · 유기성 총 ≈'+num(s.total,2)+'t · 호기당 ≈'+num(s.unitTons,2)+'t · 확정 마감 불가 · 별도 저장','working');
        if(detail){detail.innerHTML='<span>추정 계산 · 유기성 총 ≈'+num(s.total,2)+'t · 호기당 ≈'+num(s.unitTons,2)+'t · 실측 미확정 · 별도 저장</span>'+
          '<details class="cfv17-organic-math"><summary>계산 근거 보기</summary><p>추정 Storage B(10/24 00:00): '+num(s.assumedStorageBTons,3)+'t · 시작 '+num(s.startTotal,3)+'t + 입고 '+num(s.receipt,3)+'t − 종료 '+num(s.endTotal,3)+'t = '+num(s.total,3)+'t</p><p>10/23 DataPARC 기간 최솟값을 자정 재고로 추정한 결과입니다. 실제 측정값이 아니며, 입고·하역 기록과 이송 이력 확인이 필요합니다.</p></details>';detail.dataset.tone='working';}
        const save=container.querySelector('[data-cfv5-manual-save]');if(save)save.disabled=true;
        return total;
      }
      if(total.sharedScenarioPending){
        organicUsageSource(total.sharedScenarioReason||'동일 시각 Storage B 추정 근거 확인 필요 · 기존 1일 추정 사용량 미적용','working');
        const save=container.querySelector('[data-cfv5-manual-save]');if(save)save.disabled=true;
        return total;
      }
      if(!total.ok){
        const missingBoundary=total.code==='ORGANIC_BOUNDARY_CORRECTION_REQUIRED';
        const hypothesis=total.scenario;
        organicUsageSource(hypothesis
          ?'추정 계산: 유기성 총 ≈'+num(hypothesis.total,2)+'t · 호기당 ≈'+num(hypothesis.unitTons,2)+'t · Storage B 기간 최솟값을 종료 재고로 추정(확정 사용량 아님 · 저장 불가)'
          :total.message+(reference?' · 이전 저장 사용량은 계산에서 제외':''),reference?(missingBoundary?'working':'error'):'');
        const save=container.querySelector('[data-cfv5-manual-save]');if(save)save.disabled=true;
        return total;
      }
      if(autoChanged)manualDirty=true;
      const label=container.querySelector('[data-cfv5-manual-state]');
      if((autoChanged||total.provisionalZero||total.provisional)&&label&&!manual?.state()?.saving)label.textContent=total.provisional?'추정 계산 · 미확정 · 저장 상태 확인 필요':total.provisionalZero?'유기성 0t 임시 표시 · 저장 불가':'유기성 '+ratioLabel('organic')+' 자동배분';
      const save=container.querySelector('[data-cfv5-manual-save]');
      if(save)save.disabled=blocked||total.provisionalZero===true||total.provisional===true;
      const {startTotal,endTotal,usage}=total;
      const {unit1,unit2,ok:allocationOk}=total.allocation;
      organicUsageSource('유기성 총 '+num(usage,3)+'t · 1호기 '+num(unit1,4)+'t / 2호기 '+num(unit2,4)+'t · '+ratioLabel('organic')+' 자동배분','ready',usage);
      renderOrganicBoundaryDetail(total.inventory||reference.organicInventory,usage,startTotal,receipt,endTotal,unit1,unit2,allocationOk,total);
      if(total.corrections?.length||total.autoEstimates?.length){const detail=container.querySelector('[data-cfv15-organic-usage]');if(detail){detail.dataset.tone=total.provisional?'working':'ready';detail.innerHTML='<strong>'+(total.provisional?'추정 계산 · 미확정 · 저장 상태 확인 필요':'확정 재고 보완 적용')+'</strong><span> · 원본 품질은 보완값과 구분해 유지됩니다.</span>'+detail.innerHTML;}}
      return total;
    }
    function paintOrganicCalculationState(){
      if(organicUsageState?.scenario?.kind==='cross-day-shared-what-if-v7'){prepLabel('추정 계산 · 미확정','working');setStatus(container,'공통 Storage B 재고 추정으로 계산했습니다. 추정 기록 저장 상태를 확인해 주세요. 실측 마감이 아니며 입고량·이송 내역 재확인이 필요합니다.','working');return true;}
      if(organicUsageState?.sharedScenarioPending){prepLabel('추정 계산 보류','working');setStatus(container,organicUsageState.sharedScenarioReason||'같은 00:00 재고의 교차 검증이 완료되지 않았습니다.','working');return true;}
      if(organicUsageState?.provisional){
        prepLabel('추정 계산 · 미확정','working');
        setStatus(container,'추정 재고로 계산한 결과입니다. 완료된 일별 계산은 추정값으로 자동 저장됩니다. 저장 안내에서 완료 여부를 확인해 주세요.','working');
        return true;
      }
      if(organicUsageState?.provisionalZero){
        prepLabel('계산 완료 · 유기성 0t 임시 표시','working');
        setStatus(container,organicUsageState.message,'working');
        return true;
      }
      if(organicUsageState?.ok!==true){
        const missingBoundary=organicUsageState?.code==='ORGANIC_BOUNDARY_CORRECTION_REQUIRED';
        prepLabel(missingBoundary?'Coal·Bio 완료 · 유기성 재고 미확인':'유기성 자료 확인 필요',missingBoundary?'working':'error');
        setStatus(container,missingBoundary?'Coal·Bio 시작·종료 누적값은 계산됐습니다. 유기성(Storage B) 종료 재고가 없어 유기성 사용량과 종합혼소율은 확정할 수 없습니다. 기존 계측 결과는 보존됩니다.':organicUsageState?.message||'유기성 원본 재고 확인이 필요합니다.',missingBoundary?'working':'error');
        return true;
      }
      return false;
    }
    function validateOrganicAllocationBeforeSave(values){
        if(values?.inputMode==='manual'){
          const total=core.organicManualUsage(values,currentSpec());
          if(!total.ok)throw new Error(total.message);
          return true;
        }
        const total=updateOrganicInventoryUsage();
        if(!total?.ok)throw new Error(total?.message||'유기성 자동사용량을 확인한 뒤 저장해 주세요.');
        if(total.scenario||total.sharedScenarioPending)throw new Error('공통 재고 추정값을 사용한 계산은 저장·마감할 수 없습니다. 실제 재고를 확인해 주세요.');
        if(total.provisional)throw new Error('추정 재고를 사용한 임시 계산은 저장·마감할 수 없습니다. 근거를 확인하고 확정값으로 보완해 주세요.');
        if(total.provisionalZero)throw new Error(total.message+' 임시 표시값은 저장·마감할 수 없습니다. 입고량과 재고수지를 확인한 뒤 다시 계산해 주세요.');

        values.unit1.organic=total.allocation.unit1;
        values.unit2.organic=total.allocation.unit2;
        const one=Number(values?.unit1?.organic??0);
        const two=Number(values?.unit2?.organic??0);

        if(
          !Number.isFinite(one) ||
          one<0 ||
          !Number.isFinite(two) ||
          two<0
        ){
          throw new Error('유기성 1·2호기 배분량을 0 이상의 숫자로 입력해 주세요.');
        }

        const allocated=one+two;
        const diff=total.usage-allocated;

        if(Math.abs(diff)>0.01||Math.abs(one-total.allocation.unit1)>0.000001||Math.abs(two-total.allocation.unit2)>0.000001){
          throw new Error(
            `유기성 호기별 배분 합계가 총 사용량과 일치해야 합니다. `+
            `총 ${total.usage.toFixed(3)}t / `+
            `현재 ${allocated.toFixed(3)}t / `+
            `차이 ${Math.abs(diff).toFixed(3)}t`
          );
        }

        return true;
      }

      async function syncReceiptTotals(){
      const generation=++receiptSyncGeneration;receiptSyncState={status:'loading',signature:'',value:null};
      if(container.dataset.cfvUsageInputMode==='manual'){resetReceiptAuto();updateOrganicInventoryUsage();return true;}
      if(queryMode(container)!=='daily'){resetReceiptAuto();receiptSource('기간 지정 · 수기','manual');updateOrganicInventoryUsage();paintManual();return false;}
      let p;try{p=periodSpec(container);}catch(_){resetReceiptAuto();receiptSource('조회 기간 확인 필요','error');updateOrganicInventoryUsage();return false;}
      const date=container.querySelector('[data-cfv7-date]')?.value||'',epoch=selectionEpoch,auth=String(authHeaders().Authorization||authHeaders().authorization||'');
      const specSignature=JSON.stringify({startLocal:p.startLocal,endLocal:p.endLocal});
      if(!date||!auth){resetReceiptAuto();receiptSource(auth?'날짜 선택 필요':'로그인 필요','error');updateOrganicInventoryUsage();return false;}
      for(const input of container.querySelectorAll('[data-cfv5-receipt]')){input.readOnly=true;input.setAttribute('aria-readonly','true');}
      receiptSource('입고기록 확인 중','working');updateOrganicInventoryUsage();if(reference&&storesReady())calculate();
      try{
        const query=new URLSearchParams({receiptStart:p.startLocal,receiptEnd:p.endLocal});
        const response=await root.fetch(`/api/solid-fuel-trouble?${query.toString()}`,{method:'GET',credentials:'same-origin',cache:'no-store',headers:{...authHeaders(),Accept:'application/json'}});
        let payload=null;try{payload=await response.json();}catch(_){}
        if(!response.ok||payload?.ok!==true)throw new Error(payload?.message||'입고기록을 불러오지 못했습니다.');
        let current;try{const cp=periodSpec(container);current=JSON.stringify({startLocal:cp.startLocal,endLocal:cp.endLocal});}catch(_){current='';}
        if(disposed||container.dataset.cfvUsageInputMode==='manual'||generation!==receiptSyncGeneration||epoch!==selectionEpoch||queryMode(container)!=='daily'||container.querySelector('[data-cfv7-date]')?.value!==date||current!==specSignature||String(authHeaders().Authorization||authHeaders().authorization||'')!==auth)return false;
        if(payload.receiptStart!==p.startLocal||payload.receiptEnd!==p.endLocal||payload.source!=='solid-fuel-unloading'||payload.basis!=='completed-unloading-departure')throw new Error('입고량 조회 범위가 다릅니다.');
        setReceiptAutoValues(payload.receipts);receiptSyncState={status:'ready',signature:specSignature,value:payload.receipts.organic};
        const oc=Number(payload.counts?.organic||0),mc=Number(payload.counts?.manure||0);
        // SOLID_FUEL_MISSING_DEPARTURE_V1: 출고 시각이 없어 입고량에서 빠진 차가 있으면 '입고량' 옆에 알린다.
        const omitted=[['유기성',payload.missingDeparture?.organic],['축분',payload.missingDeparture?.manure]].filter(([,item])=>Number(item?.count)>0).map(([label,item])=>`${label} ${Number(item.count)}대(${num(Number(item.tons)||0,2)}t)`);
        if(omitted.length)receiptSource(`출고 시각이 없어 빠진 차: ${omitted.join(' · ')} · 고형연료 관리에서 확인한 뒤 다시 계산해 주세요.`,'error');
        else receiptSource(`입고기록 자동 · 완료 하역 기준 · 유기성 ${oc}건 · 축분 ${mc}건`,'ready');
        updateOrganicInventoryUsage();
        if(reference&&storesReady())calculate();
        return true;
      }catch(error){
        if(disposed||container.dataset.cfvUsageInputMode==='manual'||generation!==receiptSyncGeneration||epoch!==selectionEpoch)return false;
        receiptSyncState={status:'error',signature:specSignature,value:null};
        receiptSource('입고량 확인 실패 · 다시 조회해 주세요','error');updateOrganicInventoryUsage();if(reference&&storesReady())calculate();
        return false;
      }
    }
    function paintClickTiming(s){paintQueryOverlay(s);const stageEl=container.querySelector('[data-cfv7-stage-timing]');if(stageEl){stageEl.hidden=!clickIsCurrent()||s.status!=='complete'||!s.details?.length;stageEl.textContent=stageEl.hidden?'':s.details.map(row=>`${row.label}: ${row.seconds.toFixed(2)}초`).join('\n')+'\n※ 포함·잔여 구간이 있어 항목을 모두 더하면 전체 시간과 다릅니다.';}const el=container.querySelector('[data-cfv7-click-timing]');if(!el)return;if(!clickIsCurrent()){el.hidden=true;el.textContent='';return;}el.hidden=s.status==='idle';const seconds=(s.elapsedMs/1000).toFixed(1);const label=s.mode==='resume_existing'?'상태 확인부터':'계산 시간';if(s.status==='complete'){const source=s.source==='saved_recalculate'?'저장값 재계산':s.source==='resume_existing'?'진행 중 조회 결과':'새 DataPARC 결과';const pcSeconds=Number.isFinite(s.agentSeconds)?s.agentSeconds:s.controllerSeconds;const pcLabel=Number.isFinite(s.agentSeconds)?'회사 PC':'조회·정리';const backend=s.source==='new_query'&&Number.isFinite(pcSeconds)?` · ${pcLabel} ${pcSeconds.toFixed(1)}초${Number.isFinite(s.querySeconds)?` (DataPARC ${s.querySeconds.toFixed(1)}초 포함)`:''}`:'';el.textContent=`${label} ${seconds}초 · ${source}${backend}`;}else if(s.status==='failed')el.textContent=`${label} ${seconds}초 · 완료되지 않음`;else if(s.status==='cancelled')el.textContent=`${label} ${seconds}초 · 측정 중단`;else el.textContent=`${label} ${seconds}초 · ${s.phase||'결과 확인 중'}`;refreshStatusLine();}
    function refreshStatusLine(){
      const line=container.querySelector('[data-cfv11-status-line]');if(!line||disposed)return;
      paintCloseState();
      const state=live?.state(),item=state?.item,active=item?.active,availability=selectedDayAvailability();
      const failure=!!(!active&&item?.lastAttempt?.status==='failed'),hasResult=!!displayResult;
      const timing=clickTiming?.state(),timingCurrent=clickIsCurrent(),parts=[];let tone='';
      if(!state?.authenticated){parts.push('로그인 필요');tone='error';}
      else if(!availability.ready){parts.push(availability.message);tone='idle';}
      else if(deadlineInputError){parts.push('입력값 확인 필요');tone='error';}
      else if([settings,manual].some(store=>store?.state()?.error)){parts.push('계산 기준 확인 실패 · 상세 확인');tone='error';}
      else if(restoringSaved){parts.push('저장 결과 확인 중');tone='idle';}
      else if(item?.submitting||active){parts.push(item?.submitting?'조회 요청 중':active.status==='pending'?'회사 PC 대기 중':liveRequestPresentation(state).progressLabel||'조회 중');tone='working';}
      else if(item?.error||failure){parts.push(hasResult?'조회 실패 · 이전 결과 표시':'조회 실패 · 상세 확인');tone='error';}
      else if(hasResult&&organicUsageState?.ok!==true){const missingBoundary=organicUsageState?.code==='ORGANIC_BOUNDARY_CORRECTION_REQUIRED';parts.push(missingBoundary?'Coal·Bio 계산 완료 · 유기성 재고 미확인':'유기성 자료 확인 필요');tone=missingBoundary?'working':'error';}
      else if(hasResult&&organicUsageState?.provisional){parts.push('추정 재고 · 임시 계산');tone='working';}
      else if(hasResult&&organicUsageState?.provisionalZero){parts.push('계산 완료 · 유기성 0t 임시 표시');tone='working';}
      else if(container.querySelector('[data-cfv5-status]')?.dataset.tone==='error'){parts.push('확인 필요 · 상세 확인');tone='error';}
      else if(hasResult&&partialPastDay(container,displayResult.period)){parts.push('하루 전체 결과가 아닙니다');tone='notice';}
      else if(hasResult){parts.push(calculationBasisFor(displayResult,container)?.displayLabel||(displayResult.warnings?.length?'계산 완료 · 자료 확인 필요':'계산 완료'));tone='success';}
      else if(item?.loading){parts.push('저장 결과 확인 중');tone='idle';}
      else{parts.push('저장 결과 없음 · 계산하기를 누르세요');tone='idle';}
      if(hasResult&&state?.authenticated){const p=displayResult.period;parts.push(queryMode(container)==='daily'&&p.durationHours===24?'하루 전체':p.endLocal.slice(0,10)===defaultCalculationDate()?`${p.endLocal.slice(11)} 기준`:`${p.endLocal.replace('T',' ')} 기준`);}
      if(timingCurrent&&timing&&['running','finishing','complete','failed'].includes(timing.status))parts.push(`${(timing.elapsedMs/1000).toFixed(1)}초`);
      line.textContent=parts.join(' · ');line.dataset.tone=tone;
    }
    function startClickTiming(mode){if(!clickTiming)return null;const old=clickTiming.state(),s=live.state();if(mode==='resume_existing'&&['running','finishing'].includes(old.status)&&clickIsCurrent()&&s.item?.active?.id===old.expectedRequestId)return clickToken;clickContext={epoch:selectionEpoch,spec:JSON.stringify(currentSpec()),auth:String(authHeaders().Authorization||authHeaders().authorization||'')};clickToken=clickTiming.start({mode,period:currentSpec(),previousRequestId:s.item?.saved?.id||null,activeRequestId:s.item?.active?.id||null});return clickToken;}
    function finishClickTiming(){if(refreshingInputs||!clickTiming||!clickToken||!clickIsCurrent())return;const s=live.state(),item=s.item,id=item?.saved?.id;if(!id||id!==renderedRequestId||!displayResult||!cachedReference(s,currentSpec())||!storesReady())return;const state=clickTiming.state(),r=item.result.report;clickTiming.finish(clickToken,{requestId:id,source:state.mode==='resume_existing'?'resume_existing':state.expectedRequestId?'new_query':'saved_recalculate',querySeconds:r.queryElapsedSeconds,workerSeconds:r.workerElapsedSeconds,controllerSeconds:r.timing?.controllerElapsedSeconds,reportTiming:r.timing,saved:item.saved},()=>clickIsCurrent()&&renderedRequestId===id&&live.state().item?.saved?.id===id&&!!cachedReference(live.state(),currentSpec())&&storesReady());}
    function acceptClickRequest(token){const item=live.state().item,request=item?.active||item?.lastAttempt;if(request?.status==='failed'||(item?.error&&!item.active)){clickTiming?.fail(token,'조회 실패');return;}if(request?.id&&['pending','processing','complete'].includes(request.status))clickTiming?.acceptRequest(token,request.id);else clickTiming?.fail(token,'요청 상태 확인 실패');finishClickTiming();}
    function visible(){return !container.closest?.('[hidden], [aria-hidden="true"]');}
    function currentSpec(){const p=periodSpec(container);return {startLocal:p.startLocal,endLocal:p.endLocal,stepUnit:p.stepUnit,stepValue:p.stepValue};}
    function selectedDayAvailability(){return selectedAvailability(container);}
    function sameSelectedPeriod(spec){try{const selected=currentSpec();return ['startLocal','endLocal','stepUnit','stepValue'].every(k=>spec?.[k]===selected[k]);}catch(_){return false;}}
    function clearDayBoundary(){if(dayBoundaryTimer!==null){root.clearTimeout?.(dayBoundaryTimer);dayBoundaryTimer=null;}}
    function showDayUnavailable(){
      const a=selectedDayAvailability();if(a.ready)return false;live?.pause();updateRange(container);
      const daily=queryMode(container)==='daily',waiting=a.period?'자료 대기':(daily?'날짜 선택':'기간 확인');
      prepLabel(a.period?'조회 가능 시각 대기':waiting);setStatus(container,a.message,'');
      const state=container.querySelector('[data-cfv5-live-state]');if(state)state.textContent=waiting;
      const source=container.querySelector('[data-cfv6-data-source]');if(source)source.textContent=daily?'오늘은 00:00부터 현재까지 누적, 지난 날짜는 00:00부터 다음 날 00:01까지 계산합니다.':'완료된 시간의 선택 구간을 기준으로 계산합니다.';
      const query=container.querySelector('[data-cfv5-query]');query.disabled=true;query.textContent=waiting;container.querySelector('[data-cfv5-requery]').disabled=true;
      for(const el of container.querySelectorAll('[data-cfv5-calorific],[data-cfv5-coefficient],[data-cfv5-manual],[data-cfv5-receipt],[data-cfv5-settings-save],[data-cfv5-manual-save],[data-cfv5-manual-edit],[data-cfv5-manual-revert],[data-cfv56-adjust]'))el.disabled=true;
      const settingsState=container.querySelector('[data-cfv5-settings-state]'),manualState=container.querySelector('[data-cfv5-manual-state]');if(settingsState)settingsState.textContent='조회 범위 확인 대기';if(manualState)manualState.textContent='조회 범위 확인 대기';
      if(a.readyAt!==null&&dayBoundaryTimer===null&&!disposed&&visible()&&root.setTimeout){dayBoundaryTimer=root.setTimeout(()=>{dayBoundaryTimer=null;if(!disposed&&visible())void periodChanged();},Math.min(2147483000,Math.max(50,a.readyAt-Date.now()+10)));}return true;
    }
    function clearDeadlineRefresh(){if(deadlineRefreshTimer!==null){root.clearTimeout?.(deadlineRefreshTimer);deadlineRefreshTimer=null;}}
    function scheduleDeadlineRefresh(){
      clearDeadlineRefresh();if(disposed||!visible()||!displayResult||!deadlineTargetApi||deadlineInputError)return;
      const targets=UNITS.map(unit=>deadlineTargetApi.forUnit(displayResult.units[unit],displayResult.period,{targetPercent:targetPercentFor(container)})).filter(t=>t.ready),deadline=Math.min(...targets.map(t=>t.deadlineMs));
      if(!Number.isFinite(deadline)||deadline<=Date.now())return;
      deadlineRefreshTimer=root.setTimeout?.(()=>{deadlineRefreshTimer=null;if(disposed||!visible()||!displayResult)return;renderSummary(container,displayResult,currentManualFromFields(),deadlineInputError);refreshStatusLine();scheduleDeadlineRefresh();},Math.min(60000,Math.max(20,deadline-Date.now()+10)));
    }
    function setBioTargetEditor(unit,open){
      if(disposed||!targetEditor)return;
      const slot=UNITS.includes(unit)?container.querySelector('[data-cfv-target-slot="'+unit+'"]'):null;
      const visible=!!(open&&slot);
      for(const button of container.querySelectorAll('[data-cfv-target-edit]'))button.setAttribute('aria-expanded',String(visible&&button.getAttribute('data-cfv-target-edit')===unit));
      targetEditor.hidden=!visible;
      targetInput.value=String(targetPercentFor(container));
      targetInput.setAttribute?.('aria-invalid','false');
      const feedback=container.querySelector('[data-cfv-target-feedback]');if(feedback)feedback.textContent='';
      if(visible){targetEditor.dataset.unit=unit;slot.appendChild?.(targetEditor);targetInput.focus?.({preventScroll:true});targetInput.select?.();}
      else{delete targetEditor.dataset.unit;container.querySelector('[data-cfv-target-home]')?.appendChild?.(targetEditor);container.querySelector('[data-cfv-target-edit="'+unit+'"]')?.focus?.({preventScroll:true});}
    }
    container.addEventListener('click',event=>{
      if(event.target.closest?.('[data-cfv-target-open]')){
        container.querySelector('.cf-sky-tab-v3[data-cf-sky-index="0"][aria-selected="false"]')?.click?.();
        setBioTargetEditor('unit1',true);
        targetEditor?.scrollIntoView?.({block:'nearest'});
        return;
      }
      const button=event.target.closest?.('[data-cfv-target-edit]');if(!button)return;
      const unit=button.getAttribute('data-cfv-target-edit');
      setBioTargetEditor(unit,targetEditor?.hidden||targetEditor?.dataset.unit!==unit);
    });
    container.querySelector('[data-cfv-target-cancel]')?.addEventListener('click',()=>setBioTargetEditor(targetEditor?.dataset.unit,false));
    function applyBioTarget(){
      if(disposed)return;
      const editedUnit=targetEditor?.dataset.unit;
      const feedback=container.querySelector('[data-cfv-target-feedback]'),value=parseBioTarget(targetInput?.value);
      if(value===null){
        targetInput?.setAttribute?.('aria-invalid','true');
        if(feedback){feedback.dataset.tone='error';feedback.textContent='0.01~99.99%를 소수 둘째 자리까지 입력해 주세요. 현재 목표 '+targetPercentFor(container)+'%를 유지합니다.';}
        targetInput?.focus?.();return;
      }
      flushInputRecalc();
      bioTargets.set(container,value);targetInput.value=String(value);targetInput.setAttribute?.('aria-invalid','false');
      let saved=false;try{if(root.localStorage){root.localStorage.setItem(BIO_TARGET_KEY,String(value));saved=true;}}catch(_){}
      paintBioTarget(container);
      renderSummary(container,displayResult||lastResult,currentManualFromFields(),deadlineInputError);
      if(adjustmentActive){const note=container.querySelector('[data-cfv52-summary-note]');if(note)note.textContent='혼소 조정 적용';}
      scheduleDeadlineRefresh();
      if(editedUnit)setBioTargetEditor(editedUnit,false);
      if(feedback){feedback.dataset.tone='';feedback.textContent=value+'% 적용'+(saved?'':' · 이번 화면에서만 유지');}
    }
    container.querySelector('[data-cfv-target-apply]')?.addEventListener('click',applyBioTarget);
    targetInput?.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();applyBioTarget();}else if(event.key==='Escape'){event.preventDefault();setBioTargetEditor(targetEditor?.dataset.unit,false);}});
    targetInput?.addEventListener('input',()=>{
      if(disposed)return;
      targetInput.setAttribute?.('aria-invalid','false');
      const feedback=container.querySelector('[data-cfv-target-feedback]');
      if(feedback){feedback.dataset.tone='';feedback.textContent='적용 전 · 현재 목표 '+targetPercentFor(container)+'%';}
    });
    function prepLabel(text,tone=''){// COFIRING_ADJUSTED_COMPARISON_RESTORE_ATOMIC_RELEASE_V6_R3_R9
      const cfvPrepText=String(text||'');if(!mobile&&/조회 준비 불가|로그인 필요|저장값 확인 실패/.test(cfvPrepText))cfvSummaryLayoutPending(false);const el=container.querySelector('[data-cfv56-prep]');if(el){el.textContent=text;el.dataset.tone=tone;}if(tone==='error')updateSummaryLoading(container,cfvPrepText,tone);}
    function renderDisplay(result,{adjusted=false}={}){
      // COFIRING_ADJUSTED_COMPARISON_STATE_V4
      container.__cfvAdjustedComparisonState = adjusted
        ? { active: true, base: lastResult || null, adjusted: result || null }
        : { active: false, base: result || lastResult || null, adjusted: null };displayResult=result;const manualValues=readManual(container);/* CFV6 DETAIL RESULT BRIDGE R2 */container.__cfv6DetailPayload={result,manualValues};if(root.CustomEvent)container.dispatchEvent(new root.CustomEvent('cfv6-detail-result',{detail:container.__cfv6DetailPayload}));renderMain(container,result);renderOrganic(container,result,manualValues);renderSummary(container,result,manualValues,deadlineInputError);cfvSummaryLayoutMaybeReveal(result,adjusted);renderWarnings(container,result);communicationWarning?.render?.(container.querySelector('[data-cfv-communication-warning]'),reference,organicUsageState);scheduleDeadlineRefresh();adjustmentActive=!!adjusted;const b=container.querySelector('[data-cfv56-adjust]');if(b){b.disabled=!lastResult||mobile||organicUsageState?.ok!==true||organicUsageState?.provisional===true||organicUsageState?.provisionalZero===true||!!organicUsageState?.scenario||!!organicUsageState?.sharedScenarioPending;b.classList.toggle('is-active',adjustmentActive);b.textContent=adjustmentActive?'혼소조정 적용 중':'혼소 조정';}const activeResetButton=container.querySelector('[data-cfv56-active-reset]');if(activeResetButton){activeResetButton.hidden=!adjustmentActive;activeResetButton.disabled=!adjustmentActive||mobile;activeResetButton.setAttribute('aria-hidden',String(!adjustmentActive));}const note=container.querySelector('[data-cfv52-summary-note]');if(note&&adjusted)note.textContent=calculationBasisFor(result,container)?'혼소 조정 적용 · 누적계 기준 · 품질 공백 포함':'혼소 조정 적용';}
    // COFIRING_ADJUSTED_COMPARISON_RESTORE_FLASH_FIX_V6_R3_R4
    function cfvSummaryLayoutPending(active){
      if(mobile)return;
      container.classList.toggle('cfv-summary-final-layout-pending',!!active);
      updateSummaryLoading(container,active?'':undefined);
    }
    // COFIRING_ADJUSTED_COMPARISON_RESTORE_FINAL_READY_V6_R3_R6
    function cfvSummaryLayoutFinalReady(result,adjusted){
      // COFIRING_ADJUSTED_COMPARISON_RESTORE_FINAL_METRICS_V6_R3_R7
      if(adjusted)return true;
      if(!result?.units)return false;
      // V4 R4: the result has already been rendered at this point. Never keep
      // a calculation spinner on top of partial, source-validated fuel cards
      // just because the organic Storage B midnight boundary is unavailable.
      // renderSummaryOriginal() independently renders unavailable figures as —.
      // The verified-inventory requirement for adjustment/save/close is unchanged.
      if(organicUsageState?.scenario||organicUsageState?.sharedScenarioPending)return true;
      if(organicUsageState?.code==='ORGANIC_BOUNDARY_CORRECTION_REQUIRED'&&organicUsageState?.ok!==true){
        return true;
      }
      return UNITS.every(unit=>{
        const u=result.units?.[unit];
        // COFIRING_IDLE_UNIT_READY_V1: a unit that burned no fuel at all in the
        // period (stopped) has no ratio to wait for; its card shows — instead.
        if(idleUnit(u))return true;
        const ratios=u?.fuelRatios||{};
        return coalBioRatio(u)!==null
          && Number.isFinite(Number(ratios.organicGroup))
          && Number.isFinite(Number(ratios.total))
          && Number.isFinite(Number(u?.organic?.quantity))
          && Number.isFinite(Number(u?.manure?.quantity));
      });
    }
    function cfvSummaryLayoutMaybeReveal(result,adjusted){
      if(mobile)return;
      if(cfvSummaryLayoutFinalReady(result,adjusted))cfvSummaryLayoutPending(false);
    }
    function adjustmentContext(){if(organicUsageState?.scenario||organicUsageState?.sharedScenarioPending)throw new Error('공통 재고 추정 계산에서는 혼소 조정을 저장할 수 없습니다. 실제 재고를 확인해 주세요.');if(organicUsageState?.ok!==true)throw new Error('유기성 재고가 확인되지 않아 혼소 조정은 적용·저장할 수 없습니다. Coal·Bio 사용량은 표시합니다.');if(organicUsageState?.provisional)throw new Error('추정 재고 임시 계산에서는 혼소 조정을 저장할 수 없습니다. 재고 확인 후 진행해 주세요.');if(organicUsageState?.provisionalZero)throw new Error('유기성 사용량 0t 임시 표시 상태에서는 혼소 조정을 저장할 수 없습니다. 입고량·재고수지 확인 후 진행해 주세요.');return {result:lastResult,settings:readSettings(container),spec:currentSpec()};}
    function notifyPeriodAdjustmentChanged(){
      try{
        const changedSpec=currentSpec();
        const detail={start:changedSpec?.startLocal||'',end:changedSpec?.endLocal||''};
        if(typeof root.CustomEvent==='function'){
          root.dispatchEvent?.(new root.CustomEvent('cofiring:period-adjustment-changed',{detail}));
        }else if(typeof root.Event==='function'){
          root.dispatchEvent?.(new root.Event('cofiring:period-adjustment-changed'));
        }
      }catch(_){}
    }
    let adjuster=null,adjustmentSync=null;
    function scheduleFastPrep(delay=900){if(fastPrepTimer){root.clearTimeout?.(fastPrepTimer);fastPrepTimer=null;}const epoch=++fastPrepGeneration;restoringSaved=false;if(disposed||mobile||!visible()||!live){cfvSummaryLayoutPending(false);return;}prepLabel('고속 준비 예약');fastPrepTimer=root.setTimeout?.(()=>{fastPrepTimer=null;void fastPrepare(epoch);},delay);}
    // Automatic balance refreshes are unsaved values, not operator edits. Only
    // an operator edit may block restoring a successful result after a failed query.
    async function restoreLatestDaily(epoch){
      const date=container.querySelector('[data-cfv7-date]')?.value||'',item=live?.state()?.item;
      if(!live?.readLatestDaily||queryMode(container)!=='daily'||date!==defaultCalculationDate()||reference||displayResult||item?.active||item?.submitting||manualTouched||settingsDirty||clickBusy)return true;
      const auth=String(authHeaders().Authorization||authHeaders().authorization||''),selection=selectionEpoch;
      const current=()=>!disposed&&visible()&&epoch===fastPrepGeneration&&selection===selectionEpoch&&!clickBusy&&!manualTouched&&!settingsDirty&&queryMode(container)==='daily'&&container.querySelector('[data-cfv7-date]')?.value===date&&date===defaultCalculationDate()&&String(authHeaders().Authorization||authHeaders().authorization||'')===auth;
      if(!auth)return true;
      restoringSaved=true;refreshStatusLine();
      try{
        const saved=await live.readLatestDaily(date);if(!current())return false;
        if(saved){
          const p=customSpec(saved.period.startLocal,saved.period.endLocal);
          // The live reader validates the report; the UI also keeps its date/range contract explicit.
          if(p.startLocal!==date+'T00:00'||p.stepUnit!=='minute'||p.stepValue!==1||Date.parse(p.queryEnd)>Date.now()||p.endMs>dailySpec(date).endMs)throw new Error('저장된 오늘 누적 결과의 범위를 확인하지 못했습니다.');
          dailySelections.set(container,{date,period:p});clickTiming?.cancel('저장 결과 복원');if(clickTiming)paintClickTiming(clickTiming.state());updateRange(container);live.select(currentSpec());
          const loaded=await selectStores();if(!current()||!loaded)return false;
        }
        return true;
      }finally{if(epoch===fastPrepGeneration){restoringSaved=false;refreshStatusLine();}}
    }
    async function fastPrepare(epoch){
      if(disposed||epoch!==fastPrepGeneration||mobile||!visible()||!live)return;if(showDayUnavailable()){cfvSummaryLayoutPending(false);return;}
      try{
        prepLabel('저장값 확인','working');if(!await restoreLatestDaily(epoch))return;
        if(disposed||epoch!==fastPrepGeneration||!visible()||clickBusy)return;
        live.select(currentSpec());await live.load({force:true});if(disposed||epoch!==fastPrepGeneration||!visible())return;
        const s=live.state();if(liveRequestPresentation(s).failureMessage){paintLive(s);return;}
        if(s.item?.saved&&reference){prepLabel(storesReady()?'즉시 계산 가능':'입력 기준 확인 중',storesReady()?'ready':'working');return;}
        if(s.item?.active){prepLabel('동일기간 조회 진행중','working');return;}
        if(!s.canQuery){prepLabel(s.authenticated?'조회 준비 불가':'로그인 필요',s.authenticated?'':'error');return;}
        prepLabel('조회 준비 완료','ready');setStatus(container,'저장된 결과가 없습니다. [계산하기]를 누르면 표시된 범위로 조회합니다.','');/* COFIRING_R9_EXPLICIT_NO_RESULT_RELEASE */cfvSummaryLayoutPending(false);
      }catch(e){if(!disposed&&epoch===fastPrepGeneration){prepLabel('저장값 확인 실패','error');setStatus(container,e.message||'저장값 확인 실패','error');const line=container.querySelector('[data-cfv11-status-line]');if(line){line.textContent='저장 결과 확인 실패 · 상세 확인';line.dataset.tone='error';}}}
    }
    function waitMs(ms){return new Promise(resolve=>{if(root.setTimeout)root.setTimeout(resolve,ms);else resolve();});}
    async function queryWithBusyRetry({force=false,maxRetries=20}={}){
      const epoch=selectionEpoch,signature=JSON.stringify(currentSpec()),authKey=String(authHeaders().Authorization||authHeaders().authorization||'');let attempt=0;conflictRetrying=true;paintLive(live.state());
      try{
        while(!disposed&&epoch===selectionEpoch&&visible()&&selectedDayAvailability().ready&&JSON.stringify(currentSpec())===signature&&String(authHeaders().Authorization||authHeaders().authorization||'')===authKey){
          const ok=await live.query({explicit:true,force}),state=live.state();
          if(ok||state.item?.active||(!force&&state.item?.saved))return true;
          const message=String(state.item?.error||'');
          if(!/같은 시작일의 다른 혼소율 기간 조회/.test(message)||attempt>=maxRetries)return false;
          attempt+=1;prepLabel('이전 조회 정리 대기','working');
          setStatus(container,`이전 자동 준비 조회가 아직 종료되지 않았습니다. 종료되는 즉시 현재 기간으로 자동 재시도합니다. (${attempt}/${maxRetries})`,'working');
          await waitMs(3000);
          if(disposed||epoch!==selectionEpoch||!visible()||JSON.stringify(currentSpec())!==signature||String(authHeaders().Authorization||authHeaders().authorization||'')!==authKey)return false;
          live.select(currentSpec());
        }
        return false;
      }finally{conflictRetrying=false;paintLive(live.state());}
    }
    function storeKey(){const p=periodSpec(container),h=authHeaders();return JSON.stringify([p.startLocal,p.endLocal,h.Authorization||h.authorization||'']);}
    function storesReady(){return [settings,manual].every(store=>{const s=store?.state();return !!s?.loaded&&!s.loading&&!s.saving&&!s.error;})&&(!ratios||(s=>!!s.loaded&&!s.loading&&!s.error)(ratios.state()));}
    // COFIRING_CLOSE_STATE_V1: 지난 날짜를 열면 그날 마감이 저장돼 있는지, 지금 계산값과 같은지 상태 줄에 알린다(읽기 전용).
    let closeState={date:'',ready:false,item:null},closeStateGeneration=0;
    function closeDate(){
      const date=String(container.querySelector('[data-cfv7-date]')?.value||'');
      return queryMode(container)==='daily'&&/^20\d{2}-\d{2}-\d{2}$/.test(date)&&date<defaultCalculationDate()?date:'';
    }
    async function loadCloseState(){
      const date=closeDate(),generation=++closeStateGeneration;
      if(!date||!String(authHeaders().Authorization||authHeaders().authorization||'')){closeState={date:'',ready:false,item:null};paintCloseState();return null;}
      if(closeState.date!==date)closeState={date,ready:false,item:null};
      let item=null,ready=false;
      try{
        const response=await root.fetch('/api/cofiring-closed-history?targetDate='+encodeURIComponent(date),{method:'GET',credentials:'same-origin',cache:'no-store',headers:{...authHeaders(),Accept:'application/json'}});
        const payload=await response.json();
        if(response.ok&&payload?.ok===true){item=payload.item||null;ready=true;}
      }catch(_){}
      if(disposed||generation!==closeStateGeneration)return null;
      closeState={date,ready,item};paintCloseState();
      return item;
    }
    // 조정 전 값끼리 비교한다. 혼소조정은 마감과 화면이 같은 저장값을 쓰므로 비교에서 뺀다.
    function closeDifference(item){
      const snapshot=item?.snapshot,base=item?.effectiveOriginalResult||snapshot?.originalResult||(snapshot?.result?.adjustment?.applied===true?null:snapshot?.result);
      if(!base||!lastResult||lastResult.period?.durationHours!==24||organicUsageState?.ok!==true)return null;
      const total=value=>value?.fuelRatios?.total;
      for(const [label,before,after] of [['종합',total(base.combined),total(lastResult.combined)],['1호기',total(base.units?.unit1),total(lastResult.units?.unit1)],['2호기',total(base.units?.unit2),total(lastResult.units?.unit2)]])
        if(typeof before==='number'&&typeof after==='number'&&Math.abs(before-after)>=0.005)return {label,before,after};
      return null;
    }
    function paintCloseState(){
      const el=container.querySelector('[data-cfv-close-state]');if(!el)return;
      const date=closeDate();let text='',tone='';
      // 화면을 켜 둔 채 자정을 넘기면 '오늘'이던 날짜가 지난 날짜가 된다. 그때 한 번 마감 여부를 확인한다.
      if(date&&closeState.date!==date&&displayResult&&partialPastDay(container,displayResult.period))void loadCloseState();
      if(date&&closeState.date===date&&closeState.ready&&!refreshingInputs&&!live?.state()?.item?.active){
        const item=closeState.item,difference=item?closeDifference(item):null;
        if(!item){text='마감 전'+(mobile?'':' · 계산하기를 누르면 마감도 저장됩니다');tone='open';}
        else if(difference){text='마감 저장 뒤 값이 바뀜 · '+difference.label+(adjustmentActive?'(조정 전) ':' ')+pct(difference.before)+' → '+pct(difference.after)+(mobile?'':' · 계산하기를 누르면 다시 마감됩니다');tone='changed';}
        else{
          const saved=new Date(item.updatedAt||''),when=Number.isFinite(saved.getTime())?new Date(saved.getTime()+9*3600000).toISOString().slice(5,16).replace('-','.').replace('T',' '):'';
          text='마감 저장됨 · 종합 '+pct((item.effectiveResult||item.snapshot?.result)?.combined?.fuelRatios?.total)+(when?' · '+when:'')+(item.savedByName?' '+item.savedByName:'');tone='done';
        }
      }
      if(el.textContent!==text)el.textContent=text;
      el.hidden=!text;el.dataset.tone=tone;
    }
    const closeStateHandler=event=>{const date=event?.detail?.targetDate;if(!disposed&&(!date||date===closeDate()))void loadCloseState();};
    root.addEventListener?.('cofiring:closed-history-changed',closeStateHandler);
    root.addEventListener?.('cofiring:period-adjustment-changed',closeStateHandler);
    // COFIRING_CLOSED_MANUAL_RESTORE_V1
    async function restoreClosedManualSnapshot(closedItem=null){
      /*
        Explicit manual-usage storage remains authoritative.
        Closed snapshot is used only when that period has
        no separately saved manual revision.
      */
      if(
        queryMode(container)!=='daily' ||
        manualDirty ||
        !manual
      ){
        return false;
      }

      const manualState=manual.state?.();

      if(
        !manualState?.loaded ||
        manualState.loading ||
        manualState.saving ||
        manualState.error
      ){
        return false;
      }

      if(Number(manualState.revision)>0){
        return false;
      }

      const date=String(
        container.querySelector(
          '[data-cfv7-date]'
        )?.value||''
      );

      if(!/^20\d{2}-\d{2}-\d{2}$/.test(date)){
        return false;
      }

      /*
        Today's calculation must remain live/current.
        Closed-snapshot restoration is only for past dates.
      */
      if(date>=defaultCalculationDate()){
        return false;
      }

      const selectedSpec=currentSpec();

      // selectStores()가 같은 날짜로 읽어 온 마감 응답을 쓴다(COFIRING_CLOSE_STATE_V1).
      if(!closedItem?.snapshot||closedItem.targetDate!==date){
        return false;
      }

      const snapshot=closedItem.snapshot;

      /*
        Never apply a snapshot from another date/period.
      */
      if(
        snapshot.targetDate!==date ||
        snapshot.period?.startLocal!==selectedSpec.startLocal ||
        snapshot.period?.endLocal!==selectedSpec.endLocal ||
        snapshot.period?.stepUnit!==selectedSpec.stepUnit ||
        Number(snapshot.period?.stepValue)!==
          Number(selectedSpec.stepValue)
      ){
        return false;
      }

      /*
        Old/current closed snapshots may hold the finalized
        quantity in slightly different places.

        Priority:
        1) snapshot.manual
        2) snapshot.summary
        3) snapshot.result.units.*.*.quantity

        This also recovers a finalized closed result even if
        the operator did not separately press [사용량 저장].
      */
      function closedQuantity(unit,fuel){
        const candidates=[
          snapshot?.manual?.[unit]?.[fuel],
          snapshot?.summary?.[unit]?.[fuel],
          snapshot?.result?.units?.[unit]?.[fuel]?.quantity
        ];

        for(const raw of candidates){
          if(
            raw===null ||
            raw===undefined ||
            String(raw).trim()===''
          ){
            continue;
          }

          const value=Number(raw);

          if(
            Number.isFinite(value) &&
            value>=0
          ){
            return value;
          }
        }

        return null;
      }

      const restored={
        unit1:{
          organic:closedQuantity('unit1','organic'),
          forest:closedQuantity('unit1','forest'), manure:closedQuantity('unit1','manure')
        },
        unit2:{
          organic:closedQuantity('unit2','organic'),
          forest:closedQuantity('unit2','forest'), manure:closedQuantity('unit2','manure')
        }
      };

      const quantities=[
        restored.unit1.organic,
        restored.unit1.manure,
        restored.unit2.organic,
        restored.unit2.manure
      ];

      /*
        Require at least one finalized numeric quantity.
        0 is valid and must be restored.
      */
      if(
        !quantities.some(
          value=>
            typeof value==='number' &&
            Number.isFinite(value)
        )
      ){
        return false;
      }

      if(snapshot.manual?.inputMode==='manual'){restored.inputMode='manual';restored.receipts=snapshot.manual.receipts;}
      writeManual(
        container,
        restored
      );

      /*
        Closed data is finalized data.
        Prevent the Morning Meeting organic draft from
        overwriting the restored finalized organic values.
      */
      for(const unit of UNITS){
        const key=`${unit}:organic`;

        morningOrganicTouched.add(key);
        morningOrganicAuto.delete(key);
      }

      const label=container.querySelector(
        '[data-cfv5-manual-state]'
      );

      if(label){
        label.textContent='마감 데이터 복원';
      }

      const values=currentManualFromFields();

      renderOrganic(
        container,
        displayResult||lastResult,
        values
      );

      renderSummary(
        container,
        displayResult||lastResult,
        values,
        deadlineInputError
      );

      return true;
    }
    async function selectStores({force=false}={}){
      if(showDayUnavailable())return false;
      const p=periodSpec(container),next=storeKey();
      if(next!==selectedStoreKey){
        const draft=pendingDailyDraft?.signature===JSON.stringify(currentSpec())&&pendingDailyDraft.auth===String(authHeaders().Authorization||authHeaders().authorization||'')?pendingDailyDraft:null;pendingDailyDraft=null;
        usageEditSnapshot=draft?.usageEditSnapshot||null;
        selectedStoreKey=next;manualPaintedRevision=null;periodGeneration++;reference=null;lastResult=null;displayResult=null;adjustmentActive=false;settingsDirty=!!draft?.settings;manualDirty=!!draft?.manual;manualTouched=!!draft?.manualTouched;
        settings?.select(p.targetDate);manual?.select(p.startLocal,p.endLocal);clearRatioSave();ratioDirty=false;organicSplitPending=!!draft?.organicSplit;ratios?.select(p.targetDate);resetReceiptAuto();writeManual(container,manualApi.blank());
        if(draft?.manual)container.dataset.cfvUsageInputMode=draft.inputMode==='manual'?'manual':'auto';
        for(const [selector,value] of [...(draft?.manual||[]),...(draft?.settings||[])]){const input=container.querySelector(selector);if(input)input.value=value;}
      }
      const epoch=periodGeneration,manualRevision=manual?.state().loaded?manual.state().revision:null;live?.select(currentSpec());
      const [,,,closedItem]=await Promise.all([settings?.load({force})||true,manual?.load({force})||true,ratios?.load({force})||true,loadCloseState()]);
      if(disposed||epoch!==periodGeneration||next!==storeKey())return false;
      // 다른 PC에서 저장한 사용량은 이 화면의 자동 계산값보다 우선한다(직접 고치는 중이면 그대로 둔다).
      if(manualRevision!==null&&!manualTouched&&!usageEditSnapshot&&manual.state().revision!==manualRevision)manualDirty=false;
      paintSettings();paintManual();paintRatio();const closedManualRestored=await restoreClosedManualSnapshot(closedItem);if(!closedManualRestored)applyMorningMeetingOrganicDraft({recalculate:false});await syncReceiptTotals();if(disposed||epoch!==periodGeneration||next!==storeKey())return false;if(!storesReady()){prepLabel('입력 기준 확인 필요','error');setStatus(container,settings?.state()?.error||manual?.state()?.error||ratios?.state()?.error||'발열량과 사용량 저장 상태를 확인하고 있습니다.','error');return false;}if(reference)calculate();return true;
    }
    function paintSettings(force=false){if(!settings||showDayUnavailable())return;const s=settings.state(),state=container.querySelector('[data-cfv5-settings-state]');if((force||!settingsDirty)&&s.loaded)writeSettings(container,s.settings);if(state)state.textContent=s.error?s.error:s.saving?'저장 중...':s.loading?'불러오는 중...':settingsDirty?'수정됨 · 미저장':s.source==='saved'?`${s.effectiveDate} 적용값${s.updatedByName?' · '+s.updatedByName:''}`:'기본값';for(const el of container.querySelectorAll('[data-cfv5-calorific],[data-cfv5-coefficient]'))el.disabled=mobile||s.saving;container.querySelector('[data-cfv5-settings-save]').disabled=mobile||!s.canEdit||s.saving;}
    function currentManualFromFields(){try{return readManual(container);}catch(_){return manual?.state().values||manualApi.blank();}}
    function paintManual(force=false){if(!manual||showDayUnavailable())return;const s=manual.state(),label=container.querySelector('[data-cfv5-manual-state]');if((force||(!manualDirty&&!usageEditSnapshot&&manualPaintedRevision!==s.revision))&&s.loaded){writeManual(container,s.values);manualPaintedRevision=s.revision;}if(label)label.textContent=s.error?s.error:s.saving?'저장 중...':s.loading?'불러오는 중...':usageEditSnapshot?'수정 중 · 저장 전':manualDirty?'수정됨 · 미저장':s.revision?`저장 v${s.revision}${s.updatedByName?' · '+s.updatedByName:''}`:'저장값 없음';container.querySelector('[data-cfv5-manual-save]').disabled=mobile||!s.canEdit||s.saving;for(const el of container.querySelectorAll('[data-cfv5-manual],[data-cfv5-receipt]'))el.disabled=mobile||!s.canEdit||!s.loaded||s.loading||s.saving;updateOrganicInventoryUsage();const values=currentManualFromFields();renderOrganic(container,displayResult||lastResult,values);renderSummary(container,displayResult||lastResult,values,deadlineInputError);bindManualInputs();}
    function morningOrganicSelectionKey(){
      return queryMode(container)==='daily'?(container.querySelector('[data-cfv7-date]')?.value||''):'';
    }
    function syncMorningOrganicSelection(){
      const next=morningOrganicSelectionKey();
      if(next!==morningOrganicSelection){morningOrganicSelection=next;morningOrganicTouched.clear();morningOrganicAuto.clear();}
      return next;
    }
    function parseMorningMeetingOrganicValue(id){
      const text=String(root.document?.getElementById?.(id)?.textContent||'').replace(/,/g,'').trim();
      if(!text||text==='-'||text==='—')return null;
      const match=text.match(/-?\d+(?:\.\d+)?/);
      if(!match)return null;
      const value=Number(match[0]);
      return Number.isFinite(value)&&value>=0?value:null;
    }
    function morningMeetingOrganicSource(){
      const targetDate=syncMorningOrganicSelection();
      if(!targetDate)return null;
      const cardDateText=String(root.document?.getElementById?.('efficiencyMorningMeetingCofiringDate')?.textContent||'');
      const cardDate=cardDateText.match(/20\d\d-\d\d-\d\d/)?.[0]||'';
      if(cardDate!==targetDate)return null;
      const values={
        unit1:parseMorningMeetingOrganicValue('efficiencyMorningMeetingCofiringUnit1OrganicInput'),
        unit2:parseMorningMeetingOrganicValue('efficiencyMorningMeetingCofiringUnit2OrganicInput')
      };
      return values.unit1===null&&values.unit2===null?null:{targetDate,values};
    }
    function applyMorningMeetingOrganicDraft({recalculate=true}={}){if(!COFIRING_EXTERNAL_ORGANIC_AUTOFILL_ENABLED)return false;
      if(disposed||!manual)return false;
      const source=morningMeetingOrganicSource();
      if(!source)return false;
      let currentKey='';try{currentKey=storeKey();}catch(_){return false;}
      if(selectedStoreKey!==currentKey)return false;
      const state=manual.state();
      if(!state?.loaded||state.loading||state.saving||state.error)return false;
      let changed=false,hasAuto=false;
      for(const unit of UNITS){
        const value=source.values[unit];
        if(typeof value!=='number'||!Number.isFinite(value))continue;
        const key=`${unit}:organic`,input=container.querySelector(`[data-cfv5-manual="${key}"]`);
        if(!input||morningOrganicTouched.has(key))continue;
        const next=String(value),current=String(input.value??'').trim(),previous=morningOrganicAuto.get(key);
        if(previous!==undefined&&current!==String(previous)&&current!==''){morningOrganicTouched.add(key);morningOrganicAuto.delete(key);continue;}
        if(current!==next){input.value=next;changed=true;}
        morningOrganicAuto.set(key,next);hasAuto=true;
      }
      if(!changed)return false;
      manualDirty=true;
      const label=container.querySelector('[data-cfv5-manual-state]');if(label)label.textContent=hasAuto?'오전회의자료 자동입력 · 미저장':'수정됨 · 미저장';
      const values=currentManualFromFields();renderOrganic(container,displayResult||lastResult,values);renderSummary(container,displayResult||lastResult,values,deadlineInputError);
      if(recalculate&&reference&&storesReady())calculate();
      return true;
    }
    function bindMorningMeetingOrganicObserver(){if(!COFIRING_EXTERNAL_ORGANIC_AUTOFILL_ENABLED)return;
      if(disposed||!root.document||!root.MutationObserver)return;
      const card=root.document.getElementById('efficiencyMorningMeetingAutoCofiringCard');
      if(!card){
        if(morningCardBindAttempts>=40||morningCardBindTimer!==null)return;
        morningCardBindAttempts++;
        morningCardBindTimer=root.setTimeout?.(()=>{morningCardBindTimer=null;bindMorningMeetingOrganicObserver();},250)??null;
        return;
      }
      morningCardBindAttempts=0;
      if(card===morningCardObserved&&morningCardObserver){applyMorningMeetingOrganicDraft();return;}
      morningCardObserver?.disconnect();morningCardObserved=card;
      morningCardObserver=new root.MutationObserver(()=>{applyMorningMeetingOrganicDraft();});
      morningCardObserver.observe(card,{subtree:true,childList:true,characterData:true});
      applyMorningMeetingOrganicDraft();
    }

    // COFIRING_INPUT_RECALC_DEBOUNCE_V1
    function clearInputRecalc(){
      if(inputRecalcTimer!==null){
        root.clearTimeout?.(inputRecalcTimer);
        inputRecalcTimer=null;
      }
    }
    function scheduleInputRecalc(){
      clearInputRecalc();
      if(container.dataset.cfvUsageInputMode==='manual')updateOrganicInventoryUsage();
      if(!reference||!storesReady())return;
      inputRecalcTimer=root.setTimeout?.(()=>{
        inputRecalcTimer=null;
        if(disposed||!reference||!storesReady())return;
        calculate();
      },250)??null;
    }
    function flushInputRecalc(){
      if(inputRecalcTimer===null)return false;
      clearInputRecalc();
      if(disposed||!reference||!storesReady())return false;
      calculate();
      return true;
    }
    function bindManualInputs(){for(const el of container.querySelectorAll('[data-cfv5-manual],[data-cfv5-receipt]'))if(el.dataset.cfv5Bound!=='1'){el.dataset.cfv5Bound='1';el.addEventListener('input',()=>{if(el.readOnly||!usageEditSnapshot)return;const manualKey=el.getAttribute('data-cfv5-manual')||'';if(/^unit[12]:organic$/.test(manualKey)){morningOrganicTouched.add(manualKey);morningOrganicAuto.delete(manualKey);}manualDirty=true;manualTouched=true;const label=container.querySelector('[data-cfv5-manual-state]');if(label)label.textContent='수정됨 · 미저장';scheduleInputRecalc();});el.addEventListener('change',()=>{flushInputRecalc();});el.addEventListener('keydown',event=>{if(event.key==='Enter')flushInputRecalc();});}}
    // COFIRING_MANUAL_PROGRAMMATIC_RECALC_V1
    container.addEventListener('cofiring:manual-recalculate',()=>{clearInputRecalc();if(reference)calculate();});
    function paintLive(s){
      if(showDayUnavailable()||!sameSelectedPeriod(s?.period))return;
      const item=s?.item,state=container.querySelector('[data-cfv5-live-state]'),active=item?.active,queryButton=container.querySelector('[data-cfv5-query]');
      const presentation=liveRequestPresentation(s,{conflictRetrying}),hardBusy=presentation.busy,failureMessage=presentation.failureMessage,requery=container.querySelector('[data-cfv5-requery]');
      try{bioTonnageApi?.setQueryState?.(container,{busy:hardBusy||!!active,failed:!!item?.error||!!failureMessage,authenticated:s?.authenticated===true});}catch(_){}
      queryButton.disabled=mobile||!s?.canQuery||hardBusy;
      queryButton.textContent=presentation.buttonText;
      if(requery)requery.disabled=mobile||!s?.canQuery||!item?.saved||hardBusy||!!active;
      const qualityGapSaved=!!(item?.saved&&reference?.summaries?.some?.(x=>x?.dataComplete===false));
      const stateText=!s?.authenticated?'로그인 필요':item?.error?item.error:item?.submitting?'요청 등록 중':active?.status==='pending'?'Agent 대기':active?.status==='processing'?presentation.progressLabel:failureMessage?(item?.saved&&reference?'재조회 실패 · 저장값 유지':'조회 실패'):item?.saved&&reference?(!organicUsageState?.ok?'유기성 자료 확인 필요':organicUsageState.provisional?'추정 재고 · 임시 계산':organicUsageState.provisionalZero?'유기성 0t 임시 표시':qualityGapSaved?'경계값 계산 · 품질 공백':'계산 완료'):item?.saved?'결과 확인 중':'저장결과 없음';
      if(state)state.textContent=stateText;
      if(clickTiming&&clickToken&&clickIsCurrent()){
        clickTiming.phase(clickToken,item?.submitting?'요청 등록 중':active?.status==='pending'?'회사 PC 대기':active?.status==='processing'?(presentation.progressLabel||'조회 중'):item?.loading?'결과 확인 중':'화면 반영 중');
        const expected=clickTiming.state().expectedRequestId;
        if(!s?.authenticated)clickTiming.cancel('로그인 상태 변경');
        else if(item?.statusStopped&&item?.error&&!item.loading)clickTiming.fail(clickToken,'조회 상태 확인 중단');
        else if(!active&&expected&&item?.lastAttempt?.id===expected&&item.lastAttempt.status==='failed')clickTiming.fail(clickToken,'조회 실패');
        finishClickTiming();
      }
      const source=container.querySelector('[data-cfv6-data-source]');
      if(source){const completed=s?.item?.result?.report?.completedAtUtc,date=completed?new Date(completed):null;
        const basis=(()=>{try{const p=currentSpec(),start=String(p?.startLocal||''),end=String(p?.endLocal||''),m=end.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);if(!m)return '자료 기준 확인 필요';const d=new Date(Date.UTC(Number(m[1]),Number(m[2])-1,Number(m[3]),Number(m[4]),Number(m[5]))),pad=n=>String(n).padStart(2,'0'),dateText=`${d.getUTCFullYear()}-${pad(d.getUTCMonth()+1)}-${pad(d.getUTCDate())}`,timeText=`${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;return dateText!==start.slice(0,10)&&timeText==='00:00'?'자료 기준 하루 전체':`자료 기준 ${timeText}`;}catch(_){return '자료 기준 확인 필요';}})();
        source.textContent=date&&Number.isFinite(date.getTime())?`저장된 DataPARC 결과 사용 · ${basis} · 조회 완료 ${date.toLocaleString('ko-KR',{timeZone:'Asia/Seoul',hour12:false})} KST${active?' · 최신조회 진행 중':failureMessage?' · 최근 조회 실패':''}`:active?'새 DataPARC 결과를 기다리고 있습니다.':failureMessage?'DataPARC 조회에 실패했습니다. 저장된 결과가 아직 없습니다.':'저장된 DataPARC 결과가 아직 없습니다.';
      }

      if(!s?.authenticated){prepLabel('로그인 필요','error');setStatus(container,'로그인 세션이 만료되었습니다. 다시 로그인하면 고속 준비와 계산을 다시 시작할 수 있습니다.','error');}
      else if(item?.error)setStatus(container,item.error,'error');
      else if(item?.submitting)setStatus(container,'기간 조회 요청을 등록하고 있습니다. 아직 계산 전입니다.','working');
      else if(active?.status==='pending')setStatus(container,'회사 PC Agent 대기 중입니다. 아직 계산 전입니다.','working');
      else if(active?.status==='processing')setStatus(container,presentation.progressMessage,'working');
      else if(failureMessage){prepLabel(item?.saved&&reference?'재조회 실패 · 저장값 유지':'조회 실패','error');setStatus(container,`${failureMessage} ${item?.saved&&reference?'이전 저장 결과를 표시합니다. 새 조회는 [재조회]를 눌러주세요.':'[계산하기]를 누르면 새 조회를 요청합니다.'}`,'error');}
      else if(item?.saved&&reference&&(!organicUsageState?.ok||organicUsageState.provisionalZero||organicUsageState.provisional))paintOrganicCalculationState();
      else if(item?.saved&&reference)setStatus(container,qualityGapSaved?'DataPARC 중간 품질 공백이 있어도 시작·종료 누적 경계가 정상인 사용량은 표시합니다. [자료 확인 내용]에서 품질 공백 시간을 확인해 주세요.':lastResult?.warnings?.length?'저장값으로 혼소율을 계산했습니다. 빈칸 축분은 0t로 계산하며 자료 품질 경고는 [자료 확인 내용]에서 확인해 주세요.':'저장된 DataPARC 결과를 불러와 혼소율 계산까지 완료했습니다. 빈칸 축분은 0t로 계산됩니다.','success');
      else if(!item?.saved)setStatus(container,'저장된 결과가 없습니다. [계산하기]를 누르면 현재 표시 기간으로 조회합니다.','');
    }
    function analyze(){if(!reference)return null;const p=periodSpec(container),setting=readSettings(container),mv=manualForCalculation(readManual(container)),calorifics={unit1:{},unit2:{}},coefficients={unit1:{},unit2:{}};for(const u of UNITS){mv[u].organic=organicUsageState?.ok?organicUsageState.allocation[u]:null;if(organicUsageState?.scenario||organicUsageState?.sharedScenarioPending)mv[u].organic=null;for(const fuel of FUEL_KEYS){if(!setting[u][fuel])continue;calorifics[u][fuel]=setting[u][fuel].calorific;coefficients[u][fuel]=setting[u][fuel].coefficient;}
      if(mv[u].forest>0&&!setting[u].forest)throw new Error('미이용산림 발열량이 없습니다. [발열량/보정계수] 탭의 [발열량 조정]에서 미이용산림 값을 먼저 저장해 주세요.');}const result=core.analyzePeriodSummary(reference,{startLocal:p.startLocal,endLocal:p.endLocal,calorifics,coefficients,organic:{start:p.start,end:p.end,unit1:mv.unit1.organic,unit2:mv.unit2.organic},forest:{start:p.start,end:p.end,unit1:mv.unit1.forest,unit2:mv.unit2.forest},manure:{start:p.start,end:p.end,unit1:mv.unit1.manure,unit2:mv.unit2.manure}});result.organicUsage=organicUsageState;if(!organicUsageState?.ok||organicUsageState.provisionalZero||organicUsageState.provisional)result.warnings.push(organicUsageState?.provisional?'추정 계산 · 미확정 · 저장 상태 확인 필요':organicUsageState?.message||'유기성 재고 확인 필요');return result;}
    function calculate(){
      try{
        estimatedSnapshot=null;updateOrganicInventoryUsage();lastResult=analyze();if(!lastResult)return null;deadlineInputError='';
        let shown=lastResult,adjusted=false;
        if(adjuster&&organicUsageState?.ok===true&&!organicUsageState.provisional&&!organicUsageState.provisionalZero){try{const stored=(!organicUsageState?.scenario&&!organicUsageState?.sharedScenarioPending)?adjuster.resolve(lastResult,readSettings(container),currentSpec()):null;if(stored?.ok){shown=stored.result;adjusted=true;}}catch(_){}}
        renderDisplay(shown,{adjusted});
        renderedRequestId=live?.state()?.item?.saved?.id||null;
        estimatedSnapshot={result:lastResult,settings:readSettings(container),manual:readManual(container),
          sourceRequestId:renderedRequestId,reference,organicUsage:organicUsageState};
        try{if(root.CustomEvent)root.dispatchEvent?.(new root.CustomEvent('cofiring:estimate-calculated',{detail:{targetDate:currentSpec()?.startLocal?.slice(0,10)}}));}catch(_){}
        const refreshing=!!live?.state()?.item?.active;prepLabel(refreshing?'저장값 재계산':'계산 완료',refreshing?'working':'ready');
        setStatus(container,refreshing?'저장된 결과와 현재 입력값으로 재계산했습니다. 최신 DataPARC 조회는 진행 중입니다.':adjusted?'선택 기간 혼소율 계산과 저장된 혼소 조정을 적용했습니다.':lastResult.warnings?.length?'혼소율을 계산했습니다. 자료 품질 경고는 [자료 확인 내용]에서 확인해 주세요. 빈칸 축분은 0t로 계산됩니다.':'선택 기간 혼소율 계산이 완료되었습니다. 빈칸 축분은 0t로 계산됩니다.','success');
        paintOrganicCalculationState();
        // Refresh only the persisted adjustment; never issue another DataPARC query.
        void adjustmentSync?.refresh(); // even partial inventory must preserve the shared sync lifecycle; application remains suspended
        finishClickTiming();return shown;
      }catch(e){estimatedSnapshot=null;deadlineInputError=e.message||'계산 입력값을 확인해 주세요.';clearDeadlineRefresh();renderSummary(container,displayResult||lastResult,currentManualFromFields(),deadlineInputError);clickTiming?.fail(clickToken,'계산 오류');setStatus(container,deadlineInputError,'error');return null;}
    }
    // COFIRING_FRESH_INPUTS_V1: 하역기록·발열량·사용량·배분비·재고 보완을 서버에서 다시 읽는다.
    // 화면을 열어 둔 사이 다른 PC에서 등록하거나 고친 값이 빠진 채 계산되거나 마감되지 않게 한다.
    async function refreshStoredInputs(){
      if(refreshingInputs)return false;
      const epoch=selectionEpoch;refreshingInputs=true;
      try{
        inventoryCorrections?.setContext(currentSpec(),reference);
        const [ready]=await Promise.all([selectStores({force:true}),inventoryCorrections?.refresh({force:true})]);
        return ready===true&&!disposed&&epoch===selectionEpoch;
      }finally{refreshingInputs=false;}
    }
    // [마감 저장]처럼 계산하기를 거치지 않는 동작도 저장 직전에 같은 값을 쓰게 한다.
    async function refreshInputs(){
      if(disposed||clickBusy||!reference||selectedStoreKey!==storeKey())return false;
      if(!await refreshStoredInputs())return false;
      calculate();return true;
    }
    // COFIRING_SETTINGS_RELOAD_V1: 발열량을 저장·수정·삭제하면 지금 보는 날짜에 적용되는 값만 다시 읽어 계산한다.
    // 저장한 값을 칸에 바로 써 넣으면 적용 시작일과 상관없는 날짜까지 그 값으로 계산되고 마감된다.
    async function reloadSettings(){
      if(disposed||!settings)return false;
      const key=selectedStoreKey;
      if(settings.state().loading)await settings.load();
      const ok=await settings.load({force:true});
      if(disposed||key!==selectedStoreKey)return false;
      if(ok){settingsDirty=false;paintSettings(true);if(reference&&storesReady())calculate();}
      else setStatus(container,settings.state().error||'발열량을 다시 불러오지 못했습니다.','error');
      return ok;
    }
    const settingsSavedHandler=()=>{
      void reloadSettings().then(ok=>{if(!ok||disposed)return;try{if(root.CustomEvent)root.dispatchEvent?.(new root.CustomEvent('cofiring:calculation-settings-refreshed'));}catch(_){}});
    };
    root.addEventListener?.('cofiring:calorific-settings-saved',settingsSavedHandler);
    async function periodChanged({deferReads=false,draft=null,capturedAt=Date.now()}={}){
      flushRatioSave();
      if(!mobile){try{cfvSummaryLayoutPending(queryMode(container)==='daily');}catch(_){cfvSummaryLayoutPending(false);}}
      clearInputRecalc();restoringSaved=false;usageEditSnapshot=null;pendingDailyDraft=draft;try{if(queryMode(container)==='daily')captureDailySelection(container,capturedAt);}catch(_){}
      selectionEpoch++;receiptSyncGeneration++;receiptSyncState={status:'idle',signature:'',value:null};organicUsageState=null;deadlineInputError='';clearDayBoundary();clearDeadlineRefresh();live?.pause();selectedStoreKey='';resetReceiptAuto();writeManual(container,manualApi.blank());
      clickTiming?.cancel('기간 변경');if(clickTiming)paintClickTiming(clickTiming.state());renderedRequestId=null;estimatedSnapshot=null;
      fastPrepGeneration++;if(fastPrepTimer){root.clearTimeout?.(fastPrepTimer);fastPrepTimer=null;}reference=null;lastResult=null;displayResult=null;adjustmentActive=false;updateOrganicInventoryUsage();renderMain(container,null);renderOrganic(container,null,currentManualFromFields());renderSummary(container,null,currentManualFromFields());updateRange(container);renderWarnings(container,null);communicationWarning?.render?.(container.querySelector('[data-cfv-communication-warning]'),null,null);const ab=container.querySelector('[data-cfv56-adjust]');if(ab){ab.disabled=true;ab.classList.remove('is-active');ab.textContent='혼소 조정';}const arb=container.querySelector('[data-cfv56-active-reset]');if(arb){arb.hidden=true;arb.disabled=true;arb.setAttribute('aria-hidden','true');}
      try{const a=selectedDayAvailability();if(a.period)live?.select(currentSpec());if(showDayUnavailable()){cfvSummaryLayoutPending(false);return;}if(deferReads)return;const pending=selectStores();setStatus(container,queryMode(container)==='daily'?'오늘은 00:00부터 현재까지 누적, 지난 날짜는 00:00부터 다음 날 00:01까지 계산합니다. [계산하기]를 눌러주세요.':'조회 기간이 변경되었습니다. [계산하기]를 누르면 표시한 기간으로 계산합니다.','');scheduleFastPrep(0);await pending;}catch(e){setStatus(container,e.message,'error');}
    }
    function refreshDailyForClick(){
      if(queryMode(container)!=='daily')return;
      const item=live?.state()?.item;if(item?.active||item?.submitting)return;
      const capturedAt=Date.now(),date=container.querySelector('[data-cfv7-date]')?.value||'',next=dailySelectionSpec(date,capturedAt),old=currentSpec();
      const spec={startLocal:next.startLocal,endLocal:next.endLocal,stepUnit:next.stepUnit,stepValue:next.stepValue};
      if(JSON.stringify(old)===JSON.stringify(spec))return;
      const inputDraft=(attribute)=>Array.from(container.querySelectorAll('['+attribute+']')).map(el=>['['+attribute+'="'+el.getAttribute(attribute)+'"]',el.value]);
      const sameDay=old.startLocal===spec.startLocal&&selectedStoreKey===storeKey(),draft={signature:JSON.stringify(spec),auth:String(authHeaders().Authorization||authHeaders().authorization||''),manual:null,settings:null};
      if(sameDay&&(manualDirty||container.dataset.cfvUsageInputMode==='manual')){draft.manual=[...inputDraft('data-cfv5-manual'),...inputDraft('data-cfv5-receipt')];draft.inputMode=container.dataset.cfvUsageInputMode;draft.usageEditSnapshot=usageEditSnapshot;draft.manualTouched=manualTouched;draft.organicSplit=organicSplitPending;}
      if(sameDay&&settingsDirty)draft.settings=[...inputDraft('data-cfv5-calorific'),...inputDraft('data-cfv5-coefficient')];
      // Reset synchronously and defer all reads until the click timer is started.
      void periodChanged({deferReads:true,draft,capturedAt});
    }
    for(const el of container.querySelectorAll('[data-cfv7-date],[data-cfv8-mode],[data-cfv8-start],[data-cfv8-end]'))el.addEventListener('change',periodChanged);
    container.querySelector('[data-cfv8-today]').addEventListener('click',async()=>{try{const p=currentDaySpec();container.querySelector('[data-cfv8-mode]').value='period';container.querySelector('[data-cfv8-start]').value=p.startLocal;container.querySelector('[data-cfv8-end]').value=p.endLocal;await periodChanged();}catch(_){setStatus(container,'오늘 누적 조회는 한국 시간 00:02 이후 사용할 수 있습니다.','');}});
    for(const el of container.querySelectorAll('[data-cfv5-calorific],[data-cfv5-coefficient]')){
      el.addEventListener('input',()=>{settingsDirty=true;paintSettings();scheduleInputRecalc();});
      el.addEventListener('change',()=>{flushInputRecalc();});
      el.addEventListener('keydown',event=>{if(event.key==='Enter')flushInputRecalc();});
    }
    container.querySelector('[data-cfv5-settings-save]').addEventListener('click',async()=>{try{const values=readSettings(container);const ok=await settings.save(values);if(ok){settingsDirty=false;paintSettings(true);if(reference)calculate();}}catch(e){setStatus(container,e.message,'error');}});
    container.querySelector('[data-cfv5-manual-edit]').addEventListener('click',()=>{
      const state=manual?.state();
      if(mobile||!state?.canEdit||!state.loaded||state.loading||state.saving||usageEditSnapshot)return;
      clearInputRecalc();receiptSyncGeneration++;
      usageEditSnapshot={
        mode:container.dataset.cfvUsageInputMode||'auto',dirty:manualDirty,touched:manualTouched,split:organicSplitPending,
        fields:usageFields().map(input=>({
          selector:input.hasAttribute('data-cfv5-manual')?'[data-cfv5-manual="'+input.getAttribute('data-cfv5-manual')+'"]':'[data-cfv5-receipt="'+input.getAttribute('data-cfv5-receipt')+'"]',
          value:input.value,auto:input.dataset.cfv14Auto
        })),
        receipt:{...receiptSyncState},
        receiptText:container.querySelector('[data-cfv14-receipt-source]')?.textContent||'',
        receiptTone:container.querySelector('[data-cfv14-receipt-source]')?.dataset.tone||''
      };
      container.dataset.cfvUsageInputMode='manual';manualDirty=true;manualTouched=true;
      resetReceiptAuto();paintManual();
      container.querySelector('[data-cfv5-receipt="organic"]')?.focus?.();
    });
    container.querySelector('[data-cfv5-manual-revert]').addEventListener('click',async()=>{
      const state=manual?.state(),snapshot=usageEditSnapshot;
      if(!snapshot||mobile||!state?.canEdit||state.loading||state.saving)return;
      clearInputRecalc();receiptSyncGeneration++;
      usageEditSnapshot=null;manualDirty=snapshot.dirty;manualTouched=snapshot.touched;organicSplitPending=snapshot.split===true;
      container.dataset.cfvUsageInputMode=snapshot.mode;
      receiptSyncState={...snapshot.receipt};
      for(const field of snapshot.fields){
        const input=container.querySelector(field.selector);if(!input)continue;
        input.value=field.value;
        if(field.auto===undefined)delete input.dataset.cfv14Auto;else input.dataset.cfv14Auto=field.auto;
      }
      receiptSource(snapshot.receiptText,snapshot.receiptTone);
      // Re-render without replacing the captured values with older saved values.
      const originalDirty=manualDirty;manualDirty=true;paintManual();manualDirty=originalDirty;
      if(reference&&storesReady())calculate();
      const label=container.querySelector('[data-cfv5-manual-state]');
      if(label)label.textContent=manualDirty?'수정 전 값으로 원복 · 미저장':'수정 전 값으로 원복';
      // An automatic receipt request invalidated by Edit needs a fresh read on cancel.
      if(snapshot.mode==='auto'&&receiptSyncState.status!=='ready')await syncReceiptTotals();
    });
    container.querySelector('[data-cfv5-manual-save]').addEventListener('click',async()=>{
      try{
        if(ratioPercent('organic')===null||ratioPercent('manure')===null)throw new Error('배분비는 0~100%로 입력하세요.');
        clearInputRecalc();
        if (usageEditSnapshot?.mode === 'auto') {
          const changed = usageEditSnapshot.fields.filter(field => container.querySelector(field.selector)?.value !== field.value);
          if (changed.length && changed.every(field => field.selector.endsWith(':forest"]'))) {
            container.dataset.cfvUsageInputMode = 'auto';
          }
        }
        updateOrganicInventoryUsage();
        const values=readManual(container);validateOrganicAllocationBeforeSave(values);
        const ok=await manual.save(values);
        if(ok){
          // 다시 나눈 사용량은 여기서 확정되므로, 미뤄 둔 지난 날짜 마감을 이어서 갱신한다.
          organicSplitPending=false;
          usageEditSnapshot=null;manualDirty=false;manualTouched=false;paintManual(true);if(reference)calculate();
          // 배분비가 저장 대기 중이면 그 저장이 끝날 때 한 번만 알린다.
          if(!ratioDirty&&queryMode(container)==='daily')notifyAllocationSaved(ratios?.state().targetDate);
        }
      }catch(e){setStatus(container,e.message,'error');}
    });
    container.querySelector('[data-cfv5-query]').addEventListener('click',async()=>{if(clickBusy)return;clickBusy=true;fastPrepGeneration++;restoringSaved=false;if(fastPrepTimer){root.clearTimeout?.(fastPrepTimer);fastPrepTimer=null;}let token=null;try{
      refreshDailyForClick();if(showDayUnavailable()){cfvSummaryLayoutPending(false);return;}
      const epoch=selectionEpoch,spec=currentSpec(),authKey=String(authHeaders().Authorization||authHeaders().authorization||''),signature=JSON.stringify(spec),stillSelected=()=>!disposed&&epoch===selectionEpoch&&visible()&&JSON.stringify(currentSpec())===signature&&String(authHeaders().Authorization||authHeaders().authorization||'')===authKey;
      token=startClickTiming(live.state().item?.active?'resume_existing':'calculate');live.select(spec);const cached=cachedReference(live.state(),spec);
      if(cached&&!live.state().item?.active&&selectedStoreKey===storeKey()){
        reference=cached;
        const ready=await refreshStoredInputs();if(!stillSelected())return;
        if(!ready){clickTiming?.fail(token,'계산 기준 확인 실패');return;}
        updateOrganicInventoryUsage();const result=calculate();
        if(result&&organicUsageState?.ok&&!organicUsageState.provisionalZero&&!organicUsageState.provisional)setStatus(container,'저장된 DataPARC 결과와 현재 입력값으로 즉시 재계산했습니다. 최신 데이터 조회는 [재조회]를 사용하세요.','success');
        return;
      }
      setStatus(container,'저장된 기간 결과를 먼저 확인하고 있습니다.','working');
      // 새로 조회할 때도 화면을 연 뒤에 바뀐 하역기록·발열량을 함께 다시 읽는다(COFIRING_FRESH_INPUTS_V1).
      const storesTask=selectStores({force:true}),resultTask=live.load({force:true});
      const [storesLoaded,loaded]=await Promise.all([storesTask,resultTask]);
      if(!stillSelected())return;
      if(!storesLoaded){clickTiming?.fail(token,'계산 기준 확인 실패');return;}
      let liveState=live.state();
      if(liveState.item?.saved&&reference&&!liveState.item?.active){calculate();return;}
      if(liveState.item?.active){clickTiming?.acceptRequest(token,liveState.item.active.id);setStatus(container,'같은 기간의 DataPARC 요청 상태를 다시 확인했습니다. Agent 대기/작업 중이면 완료 후 자동 계산합니다.','working');return;}
      if(!loaded&&liveState.item?.error){clickTiming?.fail(token,'결과 확인 실패');setStatus(container,liveState.item.error,'error');return;}
      setStatus(container,'저장된 결과가 없어 현재 표시 기간으로 DataPARC 조회를 시작합니다. 완료되면 자동 계산합니다.','working');
      clickTiming?.requireRequest(token);
      const ok=await queryWithBusyRetry({force:false});liveState=live.state();
      if(!stillSelected())return;
      if(ok||liveState.item?.active){acceptClickRequest(token);}
      else{clickTiming?.fail(token,'조회 요청 확인 실패');if(!liveState.item?.saved)setStatus(container,liveState.item?.error||'기간 조회 요청을 시작하지 못했습니다. 로그인 상태와 조회 기간을 확인해 주세요.','error');}
    }catch(e){clickTiming?.fail(token,'조회 오류');setStatus(container,e.message,'error');}finally{clickBusy=false;}});
    container.querySelector('[data-cfv5-requery]').addEventListener('click',async()=>{if(clickBusy)return;clickBusy=true;fastPrepGeneration++;restoringSaved=false;if(fastPrepTimer){root.clearTimeout?.(fastPrepTimer);fastPrepTimer=null;}let token=null;try{if(!root.confirm||root.confirm('표시된 기간을 다시 조회하시겠습니까? 오늘 일별 계산은 현재까지로 갱신합니다.')){
      refreshDailyForClick();if(showDayUnavailable()){cfvSummaryLayoutPending(false);return;}
      const epoch=selectionEpoch,spec=currentSpec(),authKey=String(authHeaders().Authorization||authHeaders().authorization||''),signature=JSON.stringify(spec),stillSelected=()=>!disposed&&epoch===selectionEpoch&&visible()&&JSON.stringify(currentSpec())===signature&&String(authHeaders().Authorization||authHeaders().authorization||'')===authKey;
      token=startClickTiming('forced_requery');clickTiming?.requireRequest(token);setStatus(container,'같은 기간을 다시 조회하도록 요청하고 있습니다.','working');
      if(!await selectStores({force:true})){clickTiming?.fail(token,'계산 기준 확인 실패');return;}if(!stillSelected())return;live.select(spec);const ok=await queryWithBusyRetry({force:true});if(!stillSelected())return;const liveState=live.state();
      if(ok||liveState.item?.active)acceptClickRequest(token);else{clickTiming?.fail(token,'재조회 요청 확인 실패');setStatus(container,liveState.item?.error||'재조회 요청을 시작하지 못했습니다.','error');}
    }}catch(e){clickTiming?.fail(token,'재조회 오류');setStatus(container,e.message,'error');}finally{clickBusy=false;}});
    adjuster=adjustmentApi?.create({container,getHeaders:authHeaders,getContext:adjustmentContext,onMessage:m=>setStatus(container,m,'error'),onApply:(result)=>{renderDisplay(result,{adjusted:true});notifyPeriodAdjustmentChanged();if(paintOrganicCalculationState())return;setStatus(container,'혼소 조정값을 선택기간 계산 화면에 적용했습니다. 원본 DataPARC 저장값은 변경하지 않습니다.','success');},onReset:()=>{if(lastResult){renderDisplay(lastResult,{adjusted:false});notifyPeriodAdjustmentChanged();if(paintOrganicCalculationState())return;setStatus(container,'혼소 조정을 원복했습니다. DataPARC 원본 계산값을 표시합니다.','success');}}})||null;
    // COFIRING_BIDIRECTIONAL_ADJUSTMENT_CONSUMER_V2
    adjustmentSync=root.CofiringSharedAdjustmentSyncV2?.createCalculatorSync({
      getHeaders:authHeaders,isVisible:visible,
      getContext:()=>({result:lastResult,settings:readSettings(container),spec:currentSpec(),
        identity:String(authHeaders().Authorization||authHeaders().authorization||''),
        suspended:disposed||settingsDirty||manualTouched||!!usageEditSnapshot}),
      onResult:(result,state)=>{
        if(organicUsageState?.ok!==true||organicUsageState?.provisional===true||organicUsageState?.provisionalZero===true)return; // never apply adjusted total to unconfirmed organic data
        renderDisplay(result,state);
        if(paintOrganicCalculationState())return;
        setStatus(container,state.adjusted?'공용 혼소조정값을 반영했습니다. 오전회의와 같은 기간의 저장값을 사용합니다.':'공용 혼소조정 원복 상태를 반영했습니다. 원본 계산값을 표시합니다.','success');
      },
      onDeferred:()=>{if(organicUsageState?.ok!==true||organicUsageState?.provisional===true||organicUsageState?.provisionalZero===true)return;setStatus(container,'편집 중인 입력값을 보호하기 위해 혼소조정 동기화를 보류했습니다. 입력값 저장·원복 후 다시 확인합니다.','');},
      onError:e=>{if(organicUsageState?.ok!==true||organicUsageState?.provisional===true||organicUsageState?.provisionalZero===true)return;setStatus(container,'공용 혼소조정 조회 실패 · 현재 표시값 유지: '+(e?.message||'다시 조회해 주세요.'),'error');}
    })||null;
    const adjustButton=container.querySelector('[data-cfv56-adjust]');if(adjustButton){adjustButton.disabled=true;adjustButton.addEventListener('click',()=>{try{Promise.resolve(adjuster?.open()).catch(e=>setStatus(container,e.message,'error'));}catch(e){setStatus(container,e.message,'error');}});}
    // COFIRING_ACTIVE_ADJUSTMENT_REVERT_V1
    const activeResetButton=container.querySelector('[data-cfv56-active-reset]');
    if(activeResetButton){
      activeResetButton.hidden=true;
      activeResetButton.setAttribute('aria-hidden','true');
      activeResetButton.addEventListener('click',async()=>{
        if(!adjustmentActive||activeResetButton.disabled)return;
        const confirmed=typeof root.confirm==='function'
          ? root.confirm('적용 중인 혼소 조정을 원복할까요?\nDataPARC 원본 계산값으로 돌아갑니다.')
          : true;
        if(!confirmed)return;
        const previousText=activeResetButton.textContent||'원복';
        activeResetButton.disabled=true;
        activeResetButton.textContent='원복 중...';
        try{
          if(typeof adjuster?.resetApplied!=='function')throw new Error('혼소 조정 원복 기능을 불러오지 못했습니다. 새로고침 후 다시 시도해 주세요.');
          await adjuster.resetApplied();
        }catch(e){
          setStatus(container,e?.message||'혼소 조정을 원복하지 못했습니다. 기존 조정값을 유지합니다.','error');
        }finally{
          activeResetButton.textContent=previousText;
          activeResetButton.hidden=!adjustmentActive;
          activeResetButton.disabled=!adjustmentActive||mobile;
          activeResetButton.setAttribute('aria-hidden',String(!adjustmentActive));
        }
      });
    }
    const observer=root.MutationObserver?new root.MutationObserver(()=>{if(visible()){if(showDayUnavailable()){cfvSummaryLayoutPending(false);return;}if(selectedStoreKey!==storeKey())void periodChanged();else{void adjustmentSync?.refresh({force:true});void inventoryCorrections?.refresh({force:true});void refreshRatio();if(displayResult)renderSummary(container,displayResult,currentManualFromFields(),deadlineInputError);void syncReceiptTotals();scheduleDeadlineRefresh();scheduleFastPrep(0);}}else{bioTonnageApi?.suspend?.(container);cfvSummaryLayoutPending(false);restoringSaved=false;clearDayBoundary();clearDeadlineRefresh();clickTiming?.cancel('화면 닫힘');fastPrepGeneration++;if(fastPrepTimer){root.clearTimeout?.(fastPrepTimer);fastPrepTimer=null;}live?.pause();}}):null;const view=container.closest?.('[data-efficiency-view]'),modal=root.document?.getElementById?.('efficiencyTeamModal');for(const node of [view,modal])if(node&&observer)observer.observe(node,{attributes:true,attributeFilter:['hidden','aria-hidden']});
    const receiptMessageHandler=event=>{if(event.origin!==root.location?.origin||event.data?.type!=='solid-fuel:receipt-changed')return;if(queryMode(container)==='daily')void syncReceiptTotals();void inventoryCorrections?.refresh({force:true});};
    root.addEventListener?.('message',receiptMessageHandler);
    statusRefreshers.set(container,refreshStatusLine);
    updateRange(container);writeSettings(container,settings?.defaults?.()||{unit1:{coal:{calorific:5868,coefficient:1},bio:{calorific:3237,coefficient:1},organic:{calorific:3487,coefficient:1},manure:{calorific:3487,coefficient:1}},unit2:{coal:{calorific:5868,coefficient:1},bio:{calorific:3237,coefficient:1},organic:{calorific:3487,coefficient:1},manure:{calorific:3487,coefficient:1}}});const initialManual=manualApi?.blank?.()||{unit1:{organic:null,manure:null},unit2:{organic:null,manure:null}};renderMain(container,null);renderOrganic(container,null,initialManual);renderSummary(container,null,initialManual);bindManualInputs();bindMorningMeetingOrganicObserver();selectStores().catch(e=>setStatus(container,e.message,'error'));scheduleFastPrep(0);
    return {calculate,periodChanged,settings,manual,live,getResult:()=>lastResult,getDisplayResult:()=>displayResult,
      getEstimateSnapshot:()=>estimatedSnapshot?{...estimatedSnapshot,displayResult}:null,
      applyProvisionalAdjustment:(candidate)=>{
        const actual=root.CofiringEstimateV1?.projection?.(lastResult),incoming=root.CofiringEstimateV1?.projection?.(candidate);
        if(!actual||!incoming||!candidate?.units||
          !UNITS.every(u=>FUEL_KEYS.every(f=>typeof candidate.units[u]?.[f]?.quantity==='number'&&Number.isFinite(candidate.units[u][f].quantity)&&candidate.units[u][f].quantity>=0))||
          !Number.isFinite(candidate?.combined?.fuelRatios?.total))return false;
        if(JSON.stringify(actual.estimation)!==JSON.stringify(incoming.estimation))return false;
        renderDisplay(candidate,{adjusted:false});
        return true;
      },getSnapshotInputs:()=>{if(clickBusy||refreshingInputs)throw new Error('계산이 끝난 뒤 마감 저장해 주세요.');if(deadlineInputError)throw new Error(deadlineInputError);const values=readManual(container);if(ratios&&values?.inputMode!=='manual'&&queryMode(container)==='daily'){const r=ratios.state();if(ratioDirty||!r.loaded||r.loading||r.saving||r.error||r.saveError)throw new Error('유기성 배분비 저장을 확인한 뒤 마감합니다.');}if(organicSplitPending)throw new Error('다시 나눈 유기성 사용량을 저장한 뒤 마감합니다.');validateOrganicAllocationBeforeSave(values);return {settings:readSettings(container),manual:values,sourceRequestId:renderedRequestId,organicCorrections:organicUsageState?.corrections||[],organicUnit1Percent:values?.inputMode==='manual'?null:ratioPercent('organic')};},getSpec:currentSpec,refreshInputs,dispose(){root.removeEventListener?.('cofiring:closed-history-changed',closeStateHandler);root.removeEventListener?.('cofiring:period-adjustment-changed',closeStateHandler);root.removeEventListener?.('cofiring:calorific-settings-saved',settingsSavedHandler);clearRatioSave();ratios?.dispose();bioTonnageApi?.dispose?.(container);inventoryCorrections?.dispose();adjustmentSync?.dispose?.();statusRefreshers.delete(container);root.removeEventListener?.('message',receiptMessageHandler);receiptSyncGeneration++;clearInputRecalc();clearDayBoundary();clearDeadlineRefresh();clickTiming?.dispose();paintQueryOverlay({status:"idle"});queryOverlay?.remove?.();disposed=true;fastPrepGeneration++;if(fastPrepTimer)root.clearTimeout?.(fastPrepTimer);observer?.disconnect();morningCardObserver?.disconnect();if(morningCardBindTimer!==null)root.clearTimeout?.(morningCardBindTimer);adjuster?.dispose?.();settings?.dispose();manual?.dispose();live?.dispose();}};
  }
  root.CofiringPeriodV5={mount,periodSpec,dailySpec,dailySelectionSpec,dayAvailability,defaultCalculationDate,queryMode,customSpec,currentDaySpec,selectedAvailability,targetReferenceMarkup,fuelUsageMarkup,markup,readSettings,readManual,manualForCalculation,coalBioHeat,coalBioRatio,idleUnit,combinedCoalBio,cachedReference,liveRequestPresentation};if(typeof module==='object'&&module.exports)module.exports=root.CofiringPeriodV5;
  if(root.document){const init=()=>{const container=root.document.querySelector('[data-cofiring-draft-root]');if(container)root.__cofiringPeriodV5Controller=mount(container);};if(root.document.readyState==='loading')root.document.addEventListener('DOMContentLoaded',init,{once:true});else init();}
})(typeof globalThis==='object'?globalThis:this);
/* ===== COFIRING_BASIS_DETAIL_COMPACT_V10 ===== */
(function () {
  'use strict';
  if (typeof document === 'undefined') return;

  let queued = false;

  function cellText(cell) {
    return String(cell?.textContent || '').trim() || '—';
  }

  function makeCell(tag, text, className) {
    const cell = document.createElement(tag);
    if (className) {
      cell.className = className;
    }
    cell.textContent = text;
    return cell;
  }

  function makePairCell(periodValue, averageValue) {
    const td = document.createElement('td');
    td.className = 'cfv10-detail-pair';

    const period = document.createElement('span');
    const periodLabel = document.createElement('small');
    const periodStrong = document.createElement('strong');

    periodLabel.textContent = '기간';
    periodStrong.textContent = periodValue;

    period.append(periodLabel, periodStrong);

    const average = document.createElement('span');
    const averageLabel = document.createElement('small');
    const averageStrong = document.createElement('strong');

    averageLabel.textContent = '평균';
    averageStrong.textContent = averageValue;

    average.append(averageLabel, averageStrong);

    td.append(period, average);
    return td;
  }

  function addCompactColgroup(table) {
    if (table.querySelector(':scope > colgroup.cfv10-detail-cols')) {
      return;
    }

    const group = document.createElement('colgroup');
    group.className = 'cfv10-detail-cols';

    const widths = [
      '7%',
      '10%',
      '7%',
      '10%',
      '8%',
      '10%',
      '7%',
      '10%',
      '8%',
      '11.5%',
      '11.5%'
    ];

    widths.forEach(function (width) {
      const col = document.createElement('col');
      col.style.width = width;
      group.appendChild(col);
    });

    table.insertBefore(group, table.firstChild);
  }

  function compactRow(row) {
    const cells = Array.from(row.children || []);

    /*
      Original detailed calculation row:
      0 unit
      1 measured period
      2 measured average
      3 factor
      4 actual period
      5 actual average
      6 heat
      7 measured period
      8 measured average
      9 factor
      10 actual period
      11 actual average
      12 heat
      13 total heat
      14 ratio
    */
    if (cells.length !== 15) {
      return false;
    }

    const values = cells.map(cellText);

    row.replaceChildren();

    row.appendChild(
      makeCell('th', values[0])
    );

    row.appendChild(
      makePairCell(values[1], values[2])
    );

    row.appendChild(
      makeCell('td', values[3], 'cfv10-detail-factor')
    );

    row.appendChild(
      makePairCell(values[4], values[5])
    );

    row.appendChild(
      makeCell('td', values[6], 'cfv10-detail-heat')
    );

    row.appendChild(
      makePairCell(values[7], values[8])
    );

    row.appendChild(
      makeCell('td', values[9], 'cfv10-detail-factor')
    );

    row.appendChild(
      makePairCell(values[10], values[11])
    );

    row.appendChild(
      makeCell('td', values[12], 'cfv10-detail-heat')
    );

    row.appendChild(
      makeCell('td', values[13], 'cfv10-detail-total-heat')
    );

    row.appendChild(
      makeCell('td', values[14], 'cfv10-detail-ratio')
    );

    return true;
  }

  function installDetailHeader(table, type) {
    if (table.dataset.cfv10DetailHeader === '1') {
      return;
    }

    table.dataset.cfv10DetailHeader = '1';
    table.classList.add('cfv10-detail-compact');

    addCompactColgroup(table);

    const thead = table.querySelector('thead');
    if (!thead) {
      return;
    }

    if (type === 'coalBio') {
      thead.innerHTML = `
        <tr>
          <th rowspan="2">설비</th>
          <th colspan="4" class="cfv5-head-coal">Coal</th>
          <th colspan="4" class="cfv5-head-bio">Bio-SRF</th>
          <th colspan="2" class="cfv5-head-ratio">혼소율 산정</th>
        </tr>
        <tr>
          <th>계측량<br><small>기간 / 평균</small></th>
          <th>보정</th>
          <th>실사용량<br><small>기간 / 평균</small></th>
          <th>열량<br><small>Gcal</small></th>

          <th>계측량<br><small>기간 / 평균</small></th>
          <th>보정</th>
          <th>실사용량<br><small>기간 / 평균</small></th>
          <th>열량<br><small>Gcal</small></th>

          <th>전체<br>열량</th>
          <th>Bio<br>혼소율</th>
        </tr>
      `;
    } else {
      thead.innerHTML = `
        <tr>
          <th rowspan="2">설비</th>
          <th colspan="4" class="cfv5-head-organic">유기성 고형연료</th>
          <th colspan="4" class="cfv5-head-manure">축분</th>
          <th colspan="2" class="cfv5-head-ratio">혼소율 산정</th>
        </tr>
        <tr>
          <th>사용량<br><small>기간 / 평균</small></th>
          <th>보정</th>
          <th>실사용량<br><small>기간 / 평균</small></th>
          <th>열량<br><small>Gcal</small></th>

          <th>사용량<br><small>기간 / 평균</small></th>
          <th>보정</th>
          <th>실사용량<br><small>기간 / 평균</small></th>
          <th>열량<br><small>Gcal</small></th>

          <th>총 열량</th>
          <th>혼소율</th>
        </tr>
      `;
    }
  }

  function compactDetailTable(table, type) {
    if (!table) {
      return;
    }

    installDetailHeader(table, type);

    table
      .querySelectorAll('tbody tr')
      .forEach(compactRow);
  }

  function compactBasis(root) {
    const table = root.querySelector('.cfv5-basis-table');

    if (
      !table ||
      table.dataset.cfv10CommonBasis === '1'
    ) {
      return;
    }

    table.dataset.cfv10CommonBasis = '1';
    table.classList.add('cfv10-common-basis');

    const wrap = table.closest('.cfv5-basis-wrap');
    if (wrap) {
      wrap.classList.add('cfv10-common-basis-wrap');

      const title = wrap.querySelector('.cfv5-basis-title');
      if (title) {
        title.textContent =
          '공통 연료 발열량(Net Calorific Value) · 보정계수 · 1·2호기 동일 적용';
      }
    }

    const rows = table.tHead?.rows;

    if (rows?.[0]) {
      const cells = rows[0].cells;

      if (cells[1]) {
        cells[1].textContent = '공통 기준';
        cells[1].colSpan = 2;
      }

      if (cells[2]) {
        cells[2].hidden = true;
      }
    }

    if (rows?.[1]) {
      if (rows[1].cells[3]) {
        rows[1].cells[3].hidden = true;
      }

      if (rows[1].cells[4]) {
        rows[1].cells[4].hidden = true;
      }
    }

    table
      .querySelectorAll('tbody tr')
      .forEach(function (row) {
        if (row.cells[3]) {
          row.cells[3].hidden = true;
        }

        if (row.cells[4]) {
          row.cells[4].hidden = true;
        }
      });
  }

  function apply() {
    queued = false;

    const root =
      document.querySelector('[data-cofiring-draft-root]');

    if (!root) {
      return;
    }

    compactBasis(root);

    compactDetailTable(
      root.querySelector('.cfv5-coal-bio'),
      'coalBio'
    );

    compactDetailTable(
      root.querySelector('.cfv5-organic'),
      'organic'
    );
  }

  function schedule() {
    if (queued) {
      return;
    }

    queued = true;

    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(apply);
    } else {
      setTimeout(apply, 0);
    }
  }

  function start() {
    apply();

    const root =
      document.querySelector('[data-cofiring-draft-root]');

    if (
      !root ||
      typeof MutationObserver !== 'function'
    ) {
      return;
    }

    new MutationObserver(schedule)
      .observe(root, {
        childList: true,
        subtree: true
      });
  }

  if (document.readyState === 'loading') {
    document.addEventListener(
      'DOMContentLoaded',
      start,
      { once: true }
    );
  } else {
    start();
  }
})();
/* ===== /COFIRING_BASIS_DETAIL_COMPACT_V10 ===== */

/* COFIRING_MANUAL_INPUT_UNIT_LAYOUT_V13 */

/* ===== COFIRING_TOP_TAB_REDESIGN_V14 ===== */
(() => {
  'use strict';
  if (typeof document === 'undefined') return;

  const configs = [
    {
      match: '혼소율 계산',
      label: '혼소율 계산',
      kind: 'calculation'
    },
    {
      match: '고형연료 관리',
      label: '고형연료 관리',
      kind: 'solid'
    },
    {
      match: '마감 데이터',
      label: '마감 데이터',
      kind: 'closed'
    },
    {
      match: '발열량/보정계수',
      label: '발열량/보정계수',
      kind: 'calorific'
    }
  ];

  function normalize(value) {
    return String(value || '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function decorate() {
    const tabs = document.querySelector(
      '#efficiencyCofiringDraftView .cfv12-tabs'
    );

    if (!(tabs instanceof HTMLElement)) {
      return false;
    }

    const buttons = Array.from(
      tabs.children
    ).filter(
      element =>
        element instanceof HTMLButtonElement
    );

    let found = 0;

    configs.forEach(config => {
      const button = buttons.find(
        candidate =>
          normalize(candidate.textContent)
            .includes(config.match)
      );

      if (!(button instanceof HTMLButtonElement)) {
        return;
      }

      found += 1;

      button.classList.add('cfv14-tab');

      button.dataset.cfv14Kind =
        config.kind;

      button.setAttribute(
        'aria-label',
        config.label
      );

      if (
        button.dataset.cfv14Label !==
        '1'
      ) {
        /*
          마감 데이터의 기존 count badge는
          기능 보존을 위해 다시 붙인다.
        */
        const preserved = Array.from(
          button.children
        ).filter(
          child =>
            child.classList?.contains(
              'cfv12-history-count'
            )
        );

        const label =
          document.createElement('span');

        label.className =
          'cfv14-tab-label';

        label.textContent =
          config.label;

        button.replaceChildren(label);

        preserved.forEach(
          child => button.appendChild(child)
        );

        button.dataset.cfv14Label = '1';
      }
    });

    if (found === 4) {
      tabs.classList.add(
        'cfv14-tabs'
      );

      return true;
    }

    return false;
  }

  function start() {
    if (decorate()) {
      return;
    }

    if (
      typeof MutationObserver !==
      'function'
    ) {
      return;
    }

    const observer =
      new MutationObserver(() => {
        if (decorate()) {
          observer.disconnect();
        }
      });

    observer.observe(
      document.body,
      {
        childList: true,
        subtree: true
      }
    );

    setTimeout(() => {
      decorate();

      observer.disconnect();
    }, 5000);
  }

  if (
    document.readyState ===
    'loading'
  ) {
    document.addEventListener(
      'DOMContentLoaded',
      start,
      { once: true }
    );
  }
  else {
    start();
  }
})();
/* ===== /COFIRING_TOP_TAB_REDESIGN_V14 ===== */
