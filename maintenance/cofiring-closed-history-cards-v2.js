(function(root){
  'use strict';

  if(root.__cofiringClosedHistoryMonthlyV3Installed)return;
  root.__cofiringClosedHistoryMonthlyV3Installed=true;

  const API='/api/cofiring-closed-history';
  const VERSION='COFIRING_CLOSED_HISTORY_READABLE_V1';
  const UNITS=['unit1','unit2'];
  const FUELS=['coal','bio','organic','manure'];
  const HEAT_FUELS=[...FUELS,'forest'];
  const estimates=root.CofiringEstimateV1||(typeof require==='function'?require('./cofiring-estimate-v1.js'):null);

  const number=value=>{
    if(value===null||value===undefined||typeof value==='boolean'||(typeof value==='string'&&!value.trim()))return null;
    const n=Number(value);
    return Number.isFinite(n)?n:null;
  };

  const escapeHtml=value=>String(value??'').replace(/[&<>"']/g,ch=>({
    '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
  }[ch]));

  function fmtTon(value){
    const n=number(value);
    return n===null?'—':n.toLocaleString('ko-KR',{minimumFractionDigits:2,maximumFractionDigits:2});
  }

  function fmtPct(value){
    const n=number(value);
    return n===null?'—':n.toFixed(2)+'%';
  }

  function scalar(value){
    const n=number(value);
    return n===null?'—':n.toLocaleString('ko-KR',{maximumFractionDigits:6});
  }

  function authHeaders(){
    try{
      return typeof root.getShiftLogAuthHeaders==='function'?root.getShiftLogAuthHeaders():{};
    }catch(_){return {};}
  }

  async function api(path='',options={}){
    const response=await root.fetch(API+path,{
      credentials:'same-origin',
      cache:'no-store',
      ...options,
      headers:{...authHeaders(),Accept:'application/json',...(options.headers||{})}
    });
    let payload=null;
    try{payload=await response.json();}catch(_){}
    if(!response.ok||payload?.ok!==true){
      throw new Error(payload?.message||'마감 데이터를 불러오지 못했습니다.');
    }
    return payload;
  }

  // GS_COFIRING_HYPOTHESIS_MONTHLY_V1: validated saved hypotheses join the
  // visible date table; same-day official records always take precedence.
  const PROVISIONAL_API='/api/cofiring-provisional-v12';
  function validHypothesisItem(item){
    return estimates?.validItem?.(item)===true;
  }
  async function provisionalApi(path=''){
    const response=await root.fetch(PROVISIONAL_API+path,{
      method:'GET',credentials:'same-origin',cache:'no-store',headers:{...authHeaders(),Accept:'application/json'}
    });
    let payload=null;try{payload=await response.json();}catch(_){}
    if(!response.ok||payload?.ok!==true)throw new Error(payload?.message||'추정 계산 기록을 불러오지 못했습니다.');
    return payload;
  }
  function checkedHypotheses(payload){
    if(!Array.isArray(payload?.items))throw new Error('추정 계산 목록의 응답 형식을 확인하지 못했습니다.');
    const items=payload.items.filter(validHypothesisItem);
    return {items,warning:items.length!==payload.items.length?'일부 추정 계산 기록의 날짜·구분 정보를 확인하지 못했습니다.':''};
  }
  function mergeHistoryItems(official,provisional,month){
    const merged=new Map();
    for(const item of provisional){
      if(!validHypothesisItem(item)||(month&&item.targetDate.slice(0,7)!==month))continue;
      const previous=merged.get(item.targetDate);
      if(!previous||item.revision>previous.revision)merged.set(item.targetDate,item);
    }
    for(const item of official){
      if(typeof item?.targetDate==='string'&&(!month||item.targetDate.slice(0,7)===month))merged.set(item.targetDate,item);
    }
    return [...merged.values()].sort((a,b)=>b.targetDate.localeCompare(a.targetDate));
  }
  // Keep the existing public monthly API while using the strict validator.
  function isHypothesis(item){return validHypothesisItem(item);}
  function mergeOfficialAndHypothesis(official,hypothesis){return mergeHistoryItems(official||[],hypothesis||[]);}
  function hypothesisWarning(message){
    return message?'<p class="cfh-hypothesis-warning" role="status">'+escapeHtml(message)+'</p>':'';
  }
  function mountHypothesisStyle(){
    const doc=root.document;if(!doc||doc.getElementById('gs-cofiring-hypothesis-monthly-v1'))return;
    const style=doc.createElement('style');style.id='gs-cofiring-hypothesis-monthly-v1';
    style.textContent='.cfh-hypothesis-day{background:#fff9eb}#efficiencyCofiringDraftView .cfh-readable-panel .cfh-hypothesis-day .cfh-date-meta{display:flex!important;align-items:center;justify-content:center;gap:4px;white-space:nowrap!important;line-height:1.2!important}#efficiencyCofiringDraftView .cfh-readable-panel .cfh-hypothesis-day .cfh-date-meta .cfh-hypothesis-label{display:inline-flex;align-items:center;flex:0 0 auto;margin:0;padding:1px 4px;border:1px solid #e3c379;border-radius:4px;background:#fff5d6;color:#8c5a07;font-size:10px;font-weight:600;line-height:1.2;white-space:nowrap}.cfh-hypothesis-warning{margin:8px 0;font-size:12px;line-height:1.5;color:#925e11}.cfh-hypothesis-detail-note{margin:0 0 12px;color:#8c5a07;font-size:12px;line-height:1.5}';
    doc.head?.append(style);
  }

  // COFIRING_TOTAL_HEAT_BASIS_V2_R3: read the canonical total-heat Bio ratio from the stored result.
  function unitBioRatio(unit){
    const direct=number(unit?.fuelRatios?.bio)??number(unit?.ratios?.bio);
    if(direct!==null)return direct;
    const bio=number(unit?.heats?.bio),total=number(unit?.heats?.total);
    return bio===null||total===null||total<=0?null:bio/total*100;
  }

  function combinedBioRatio(result){
    const direct=number(result?.combined?.fuelRatios?.bio)??number(result?.combined?.ratios?.bio);
    if(direct!==null)return direct;
    let bio=number(result?.combined?.heats?.bio),total=number(result?.combined?.heats?.total);
    if(bio===null){const a=number(result?.units?.unit1?.heats?.bio),b=number(result?.units?.unit2?.heats?.bio);if(a!==null&&b!==null)bio=a+b;}
    if(total===null){const a=number(result?.units?.unit1?.heats?.total),b=number(result?.units?.unit2?.heats?.total);if(a!==null&&b!==null)total=a+b;}
    return bio===null||total===null||total<=0?null:bio/total*100;
  }

  // 그날 열량(Gcal). 월합계 혼소율은 하루 비율의 평균이 아니라 한 달 열량으로 계산한다.
  function unitHeats(heats){
    if(!heats||!FUELS.every(fuel=>number(heats[fuel])!==null))return null;
    return Object.fromEntries(HEAT_FUELS.map(fuel=>[fuel,number(heats[fuel])??0]));
  }
  function unitSnapshot(result,unitKey,fallback={}){
    const unit=result?.units?.[unitKey]||{};
    const forest=number(unit?.forest?.quantity)??number(fallback?.forest),heats=unitHeats(unit?.heats)||unitHeats(fallback?.heats);
    return {
      ...(forest!==null&&forest>0?{forest}:{}),...(heats?{heats}:{}),
      coal:number(unit?.coal?.quantity)??number(fallback?.coal),
      bio:number(unit?.bio?.quantity)??number(fallback?.bio),
      organic:number(unit?.organic?.quantity)??number(fallback?.organic),
      manure:number(unit?.manure?.quantity)??number(fallback?.manure),
      bioRatio:unitBioRatio(unit)??number(fallback?.bioRatio),
      organicGroupRatio:number(unit?.fuelRatios?.organicGroup)??number(unit?.ratios?.organicGroup)??number(fallback?.organicGroupRatio),
      totalRatio:number(unit?.fuelRatios?.total)??number(unit?.ratios?.total)??number(fallback?.totalRatio)
    };
  }

  function deriveSnapshot(item){
    if(item?.recordKind==='hypothesis'){
      if(!validHypothesisItem(item))throw new Error('추정 계산 기록의 날짜·구분 정보를 확인하지 못했습니다.');
      return {
        targetDate:item.targetDate,
        unit1:unitSnapshot({},'unit1',item.summary.unit1),
        unit2:unitSnapshot({},'unit2',item.summary.unit2),
        combined:{bioRatio:item.summary.combined.bioRatio,organicGroupRatio:item.summary.combined.organicGroupRatio,totalRatio:item.summary.combined.totalRatio},
        settings:item.record?.settings||{},manual:{},capturedAt:item.savedAt,
        sourceRequestId:item.sourceRequestId,savedByName:String(item.savedByName||''),updatedAt:item.savedAt,
        hypothesis:true,isHypothesis:true,assumption:item.assumption,estimation:item.estimation,
        adjustmentApplied:!!item.adjustment,revision:item.revision
      };
    }
    const snapshot=item?.snapshot||{};
    const result=item?.effectiveResult||snapshot?.result||{};
    // COFIRING_CLOSED_MONTH_VIEW_V1: 월 목록이 혼소조정까지 반영한 값을 함께 준다. 상세를 받은 날은 상세가 우선한다.
    const fallback=item?.effective||snapshot?.summary||item?.summary||{};
    return {
      targetDate:String(item?.targetDate||snapshot?.targetDate||''),
      unit1:unitSnapshot(result,'unit1',fallback?.unit1),
      unit2:unitSnapshot(result,'unit2',fallback?.unit2),
      combined:{
        bioRatio:combinedBioRatio(result)??number(fallback?.combined?.bioRatio),
        organicGroupRatio:number(result?.combined?.fuelRatios?.organicGroup)??number(result?.combined?.ratios?.organicGroup)??number(fallback?.combined?.organicGroupRatio),
        totalRatio:number(result?.combined?.fuelRatios?.total)??number(result?.combined?.ratios?.total)??number(fallback?.combined?.totalRatio)
      },
      settings:snapshot?.settings||{},
      manual:snapshot?.manual||{},
      capturedAt:String(snapshot?.capturedAt||''),
      sourceRequestId:String(item?.sourceRequestId||snapshot?.sourceRequestId||''),
      savedByName:String(item?.savedByName||''),
      updatedAt:String(item?.updatedAt||''),
      adjustmentApplied:item?.adjustmentApplied===true||result?.adjustment?.applied===true,
      revision:item?.revision??'',
      ...(item?.receiptCheck?.label?{receiptCheck:item.receiptCheck}:{}),
      ...(item?.settingsCheck?.label?{settingsCheck:item.settingsCheck}:{})
    };
  }

  // COFIRING_CLOSED_RECEIPT_CHECK_V1: 마감 뒤 하역기록이 등록·수정된 날을 목록에서 알리고 계산일로 보낸다.
  function recloseDetail(check){
    return number(check?.nextUsage)!==null&&number(check?.closedUsage)!==null
      ?`유기성 ${fmtTon(check.closedUsage)} → ${fmtTon(check.nextUsage)} t`
      :`입고 ${fmtTon(check?.closedTons)} → ${fmtTon(check?.currentTons)} t`;
  }
  // 하역기록 변경이 먼저다. 다시 마감하면 발열량도 함께 새 값으로 계산된다.
  function recloseReason(row){
    if(row.receiptCheck)return {label:String(row.receiptCheck.label),detail:recloseDetail(row.receiptCheck)};
    if(row.settingsCheck)return {label:String(row.settingsCheck.label),detail:`종합 ${fmtPct(row.settingsCheck.closedTotal).replace(/%$/,'')} → ${fmtPct(row.settingsCheck.nextTotal)}`};
    return null;
  }
  function recloseBar(rows){
    const days=rows.filter(row=>recloseReason(row));
    if(!days.length)return '';
    return `<div class="cfh-reclose-bar" role="status"><strong>다시 마감할 날 ${days.length}일</strong>${days.map(row=>{
      const date=String(row.targetDate||''),reason=recloseReason(row);
      return `<button type="button" data-cfv15-go="${escapeHtml(date)}" title="혼소율 계산에서 이 날짜를 다시 계산해 마감합니다."><b>${escapeHtml(date.slice(5).replace('-','.'))}</b> ${escapeHtml(reason.label.replace(/^마감 뒤 /,''))} · ${escapeHtml(reason.detail)}</button>`;
    }).join('')}</div>`;
  }
  // COFIRING_CLOSED_MISSING_DAYS_V1: 지난 날짜인데 마감이 저장되지 않은 날. 누르면 그 날짜의 혼소율 계산을 연다.
  function missingBar(dates){
    const days=(Array.isArray(dates)?dates:[]).filter(date=>/^20\d{2}-\d{2}-\d{2}$/.test(String(date)));
    if(!days.length)return '';
    return `<div class="cfh-reclose-bar cfh-missing-bar" role="status"><strong>마감 없는 날 ${days.length}일</strong>${days.map(date=>`<button type="button" data-cfv15-go="${escapeHtml(date)}" title="혼소율 계산에서 이 날짜를 열어 [계산하기]를 누르면 마감이 저장됩니다."><b>${escapeHtml(date.slice(5).replace('-','.'))}</b> ${['일','월','화','수','목','금','토'][new Date(date+'T00:00:00Z').getUTCDay()]}요일 · 계산하러 가기</button>`).join('')}</div>`;
  }
  function openCalculation(date){
    const container=root.document?.querySelector?.('[data-cofiring-draft-root]');
    const input=container?.querySelector('[data-cfv7-date]');
    if(!input||!/^20\d{2}-\d{2}-\d{2}$/.test(String(date||'')))return false;
    const mode=container.querySelector('[data-cfv8-mode]');
    if(mode&&mode.value!=='daily'){mode.value='daily';mode.dispatchEvent(new Event('change',{bubbles:true}));}
    if(input.value!==date){input.value=date;input.dispatchEvent(new Event('change',{bubbles:true}));}
    else void root.__cofiringPeriodV5Controller?.refreshInputs?.();
    // 탭 순서가 바뀌어도(고형연료 관리 등이 앞에 끼어도) 이름으로 '혼소율 계산'을 연다.
    const tabs=[...container.querySelectorAll('.cfv12-tabs [data-cf-sky-label],.cfv12-tabs .cfv12-tab')];
    const calculation=tabs.find(tab=>tab.getAttribute('data-cf-sky-label')==='혼소율 계산')||
      tabs.find(tab=>String(tab.textContent||'').trim()==='혼소율 계산');
    calculation?.click?.();
    return true;
  }

  function normalizeMonth(value){
    const m=/^(20\d{2})-(\d{2})$/.exec(String(value||''));
    if(!m)return '';
    const month=Number(m[2]);
    return month>=1&&month<=12?m[1]+'-'+m[2]:'';
  }

  function koreanCurrentMonth(){
    return new Date(Date.now()+9*60*60*1000).toISOString().slice(0,7);
  }

  function shiftMonth(value,delta){
    const valid=normalizeMonth(value)||koreanCurrentMonth();
    const [y,m]=valid.split('-').map(Number);
    const d=new Date(Date.UTC(y,m-1+delta,1));
    return d.toISOString().slice(0,7);
  }

  function monthLabel(value){
    const valid=normalizeMonth(value);
    if(!valid)return '조회 월';
    const [y,m]=valid.split('-');
    return `${y}년 ${Number(m)}월`;
  }

  function dateTime(value){
    if(!value)return '—';
    const d=new Date(value);
    if(!Number.isFinite(d.getTime()))return escapeHtml(value);
    return escapeHtml(d.toLocaleString('ko-KR',{
      timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'
    }));
  }

  const NUMERIC_PATHS=[
    ['unit1','coal'],['unit1','bio'],['unit1','organic'],['unit1','manure'],['unit1','bioRatio'],['unit1','organicGroupRatio'],['unit1','totalRatio'],
    ['unit2','coal'],['unit2','bio'],['unit2','organic'],['unit2','manure'],['unit2','bioRatio'],['unit2','organicGroupRatio'],['unit2','totalRatio'],
    ['combined','bioRatio'],['combined','organicGroupRatio'],['combined','totalRatio']
  ];

  function pathValue(row,path){
    let value=row;
    for(const key of path)value=value?.[key];
    return number(value);
  }

  function averageRows(rows){
    const out={unit1:{},unit2:{},combined:{}};
    for(const path of NUMERIC_PATHS){
      const values=rows.map(row=>pathValue(row,path)).filter(v=>v!==null);
      const avg=values.length?values.reduce((a,b)=>a+b,0)/values.length:null;
      out[path[0]][path[1]]=avg;
    }
    return out;
  }

  // COFIRING_CLOSED_MONTH_TOTAL_V1: 톤은 더하고, 혼소율은 한 달 열량으로 계산한다(열량이 없는 추정 기록은 혼소율에서 뺀다).
  function totalRows(rows){
    const out={unit1:{},unit2:{},combined:{}},all=Object.fromEntries(HEAT_FUELS.map(fuel=>[fuel,0]));let days=0;
    const ratios=heats=>{
      const total=HEAT_FUELS.reduce((sum,fuel)=>sum+heats[fuel],0),part=value=>total>0?value/total*100:null;
      return {bioRatio:part(heats.bio),organicGroupRatio:part(heats.organic+heats.manure+heats.forest),totalRatio:part(total-heats.coal)};
    };
    const withHeats=rows.filter(row=>row.unit1?.heats&&row.unit2?.heats);days=withHeats.length;
    for(const key of UNITS){
      for(const fuel of HEAT_FUELS){
        const values=rows.map(row=>number(row?.[key]?.[fuel])).filter(value=>value!==null);
        if(values.length)out[key][fuel]=values.reduce((a,b)=>a+b,0);else if(fuel!=='forest')out[key][fuel]=null;
      }
      const heats=Object.fromEntries(HEAT_FUELS.map(fuel=>[fuel,withHeats.reduce((sum,row)=>sum+row[key].heats[fuel],0)]));
      for(const fuel of HEAT_FUELS)all[fuel]+=heats[fuel];
      Object.assign(out[key],ratios(heats));
    }
    out.combined=ratios(all);out.ratioDays=days;
    return out;
  }

  function settingsRows(settings){
    const labels={coal:'Coal',bio:'Bio',organic:'유기성',manure:'축분'};
    return FUELS.map(fuel=>`
      <tr>
        <th>${labels[fuel]}</th>
        <td>${scalar(settings?.unit1?.[fuel]?.calorific)}</td>
        <td>${scalar(settings?.unit1?.[fuel]?.coefficient)}</td>
        <td>${scalar(settings?.unit2?.[fuel]?.calorific)}</td>
        <td>${scalar(settings?.unit2?.[fuel]?.coefficient)}</td>
      </tr>`).join('');
  }

  function detailMarkup(item,row){
    return `
      <div class="cfh-readable-detail-head"><strong>${escapeHtml(row.targetDate)} ${row.hypothesis?'추정 계산':'마감'} 상세</strong><button type="button" data-cfh-detail-close>접기</button></div>
      ${row.hypothesis?'<p class="cfh-hypothesis-detail-note">'+escapeHtml(estimates.description(item))+'</p>':''}
      <div class="cfh-readable-detail-units">${UNITS.map((key,index)=>`
        <section class="cfh-readable-detail-unit"><h4>${index+1}호기</h4>
          <dl class="cfh-readable-detail-ratios">${[['바이오',row[key].bioRatio],['유기성·축분',row[key].organicGroupRatio],['종합 혼소율',row[key].totalRatio]].map(([label,value])=>`<div><dt>${label}</dt><dd>${fmtPct(value)}</dd></div>`).join('')}</dl>
          <dl class="cfh-readable-detail-fuels">${[...FUELS,...(number(row[key].forest)>0?['forest']:[])].map((fuel,i)=>`<div><dt>${['Coal','Bio','유기성','축분','미이용산림'][i]}</dt><dd>${fmtTon(row[key][fuel])} <small>t</small></dd></div>`).join('')}</dl>
        </section>`).join('')}</div>
      <div class="cfv15-detail-shell">
        <div class="cfv15-detail-grid">
          <section>
            <h4>${row.hypothesis?'저장 당시':'마감 당시'} 발열량 · 보정계수</h4>
            <div class="cfv15-detail-table-wrap">
              <table>
                <thead><tr><th>연료</th><th>1호기 발열량</th><th>1호기 보정</th><th>2호기 발열량</th><th>2호기 보정</th></tr></thead>
                <tbody>${settingsRows(row.settings)}</tbody>
              </table>
            </div>
          </section>
          <section>
            <h4>${row.hypothesis?'추정 계산 저장 정보':'마감 정보'}</h4>
            <dl class="cfv15-detail-meta">
              <div><dt>${row.hypothesis?'저장자':'마감자'}</dt><dd>${escapeHtml(row.savedByName||'—')}</dd></div>
              <div><dt>${row.hypothesis?'저장 시각':'마감 시각'}</dt><dd>${dateTime(row.updatedAt)}</dd></div>
              <div><dt>Revision</dt><dd>${escapeHtml(row.revision||'—')}</dd></div>
              <div><dt>스냅샷 생성</dt><dd>${dateTime(row.capturedAt)}</dd></div>
              <div class="is-wide"><dt>DataPARC 요청</dt><dd title="${escapeHtml(row.sourceRequestId)}">${escapeHtml(row.sourceRequestId||'—')}</dd></div>
            </dl>
            <div class="cfv15-detail-actions"><button type="button" data-cfv15-go="${escapeHtml(row.targetDate)}">계산일로 이동</button></div>
          </section>
        </div>
      </div>`;
  }

  function numericCells(unit,index){
    const ratios=['bioRatio','organicGroupRatio','totalRatio'];
    return `<th class="cfh-unit cfh-unit-${index+1}" scope="row">${index+1}호기</th>`+
      FUELS.map(fuel=>`<td class="cfh-value${number(unit[fuel])===0?' cfh-zero':''}">${fmtTon(unit[fuel])}${fuel==='manure'&&number(unit.forest)>0?`<small class="cfh-forest">산림 ${fmtTon(unit.forest)}</small>`:''}</td>`).join('')+
      ratios.map((key,i)=>`<td class="cfh-value${i===0?' cfh-rate-start':''}${i===2?' cfh-unit-total':''}">${fmtPct(unit[key]).replace(/%$/,'')}</td>`).join('');
  }

  function combinedCell(combined){
    return `<td class="cfh-combined" rowspan="2">
      <div class="cfh-combined-main"><span>종합</span><strong>${fmtPct(combined.totalRatio)}</strong></div>
      <div class="cfh-combined-sub"><span>Bio</span><b>${fmtPct(combined.bioRatio)}</b></div>
      <div class="cfh-combined-sub"><span>유·축</span><b>${fmtPct(combined.organicGroupRatio)}</b></div>
    </td>`;
  }

  function rowMarkup(row){
    const date=String(row.targetDate||'');
    const valid=/^20\d{2}-\d{2}-\d{2}$/.test(date);
    const weekday=valid?['일','월','화','수','목','금','토'][new Date(date+'T00:00:00Z').getUTCDay()]:'';
    const adjusted=row?.adjustmentApplied===true,hypothesis=row.hypothesis===true;
    const adjustmentMark=adjusted?'<span class="cfh-list-adjust-dot" aria-label="혼소조정 적용" title="혼소조정 적용"></span>':'';
    const viewAttribute=hypothesis?'data-cfv24-provisional-view':'data-cfv15-view';
    const reason=recloseReason(row);
    const savedTitle=hypothesis?' title="'+escapeHtml('추정 계산 · 미확정 · 저장 '+row.updatedAt)+'"':'';
    return `<tbody class="cfh-day-group${adjusted?' cfh-list-adjusted-day':''}${hypothesis?' cfh-hypothesis-day':''}" data-cfh-date="${escapeHtml(date)}" data-cfh-list-adjustment="1"${hypothesis?' data-cfv24-hypothesis="1"':''}>
      <tr data-cfv15-row="${escapeHtml(date)}">
        <th class="cfh-date" scope="rowgroup" rowspan="2" aria-label="${escapeHtml(date+(hypothesis?' · 추정 계산 · 미확정':''))}"${savedTitle}><span class="cfh-date-line"><strong>${escapeHtml(valid?date.slice(5).replace('-','.'):date)}</strong>${adjustmentMark}</span>${hypothesis?'<small class="cfh-date-meta"><span title="'+escapeHtml(weekday?weekday+'요일':'')+'">'+escapeHtml(weekday)+'</span><span class="cfh-hypothesis-label" title="추정 계산 · 미확정">추정</span></small>':'<small>'+(weekday?weekday+'요일':'')+'</small>'}${reason?`<button type="button" class="cfh-reclose-chip" data-cfv15-go="${escapeHtml(date)}" title="${escapeHtml(reason.label+' · '+reason.detail)}">다시 마감</button>`:''}${row.unverified?'<span class="cfh-unverified-chip" title="이 날짜의 상세를 읽지 못해 혼소조정 전 값을 표시합니다. [새로고침]을 눌러 주세요.">조정 전 값</span>':''}</th>
        ${numericCells(row.unit1,0)}${combinedCell(row.combined)}
        <td class="cfh-actions" rowspan="2"><button type="button" ${viewAttribute}="${escapeHtml(date)}" aria-label="${escapeHtml(date)} ${hypothesis?'추정 계산':'마감'} 상세 보기" aria-controls="cfh-readable-detail" aria-expanded="false">보기</button>${hypothesis?'':`<button type="button" class="danger" data-cfv15-delete="${escapeHtml(date)}" aria-label="${escapeHtml(date)} 마감 데이터 삭제">삭제</button>`}</td>
      </tr><tr>${numericCells(row.unit2,1)}</tr>
    </tbody>`;
  }

  function averageMarkup(rows){
    const a=averageRows(rows),t=totalRows(rows);
    return `<tfoot class="cfh-average-group">
      <tr class="cfh-month-total"><th class="cfh-date" scope="rowgroup" rowspan="2"><strong>월합계</strong><small>${rows.length}일</small></th>
        ${numericCells(t.unit1,0)}${combinedCell(t.combined)}<td class="cfh-average-label" rowspan="2">합계</td>
      </tr><tr class="cfh-month-total">${numericCells(t.unit2,1)}</tr>
      <tr><th class="cfh-date" scope="rowgroup" rowspan="2"><strong>월평균</strong><small>${rows.length}일</small></th>
        ${numericCells(a.unit1,0)}${combinedCell(a.combined)}<td class="cfh-average-label" rowspan="2">평균</td>
      </tr><tr>${numericCells(a.unit2,1)}</tr>
    </tfoot>`;
  }

  function tableMarkup(rows,month,missing=[]){
    if(!rows.length){
      return `${missingBar(missing)}<div class="cfv15-state"><strong>${escapeHtml(monthLabel(month))} 마감 데이터가 없습니다.</strong><span>마감 저장 후 날짜별 1·2호기 수치를 확인할 수 있습니다.</span></div>`;
    }
    const hypotheses=rows.filter(row=>row.hypothesis).length,excluded=rows.length-totalRows(rows).ratioDays,forest=rows.some(row=>UNITS.some(key=>number(row[key]?.forest)>0));
    return `${missingBar(missing)}${recloseBar(rows)}
      <div class="cfv15-table-wrap cfh-readable-wrap" tabindex="0" role="region" aria-label="날짜별 마감 데이터 비교 표">
        <table class="cfv15-history-table cfh-readable-table" aria-label="${escapeHtml(monthLabel(month))} 혼소율 마감 데이터">
          <colgroup><col class="cfh-date-col"><col class="cfh-unit-col"><col span="4" class="cfh-fuel-col"><col span="3" class="cfh-ratio-col"><col class="cfh-combined-col"><col class="cfh-actions-col"></colgroup>
          <thead>
            <tr>
              <th rowspan="2" scope="col">일자</th><th rowspan="2" scope="col">호기</th>
              <th colspan="4" scope="colgroup">연료 사용량 · t</th>
              <th colspan="3" scope="colgroup" class="cfh-rate-start">혼소율 · %</th>
              <th rowspan="2" scope="col" class="cfh-combined-head">1·2호기 종합</th>
              <th rowspan="2" scope="col">관리</th>
            </tr>
            <tr>
              <th scope="col">Coal</th><th scope="col">Bio</th><th scope="col">유기성</th><th scope="col">축분</th>
              <th scope="col" class="cfh-rate-start">Bio</th><th scope="col">유·축</th><th scope="col">종합</th>
            </tr>
          </thead>
          ${rows.map(rowMarkup).join('')}${averageMarkup(rows)}
        </table>
      </div><div class="cfh-readable-notes"><span>유·축 = 유기성·축분${forest?'·미이용산림':''} 혼소율 · 일별 종합: 열량 가중</span><span>월합계 혼소율: 한 달 열량으로 계산${excluded?' · 열량이 없는 '+excluded+'일 제외':''}</span><span>월평균: 저장일별 산술평균 · 누락값 제외${hypotheses?' · 추정 계산 '+hypotheses+'일 포함':''}</span></div>`;
  }

  async function mapLimit(items,limit,worker){
    const result=new Array(items.length);
    let cursor=0;
    async function run(){
      while(cursor<items.length){
        const index=cursor++;
        result[index]=await worker(items[index],index);
      }
    }
    await Promise.all(Array.from({length:Math.min(limit,items.length)},run));
    return result;
  }

  function mount(){
    const panel=root.document?.querySelector?.('.cfv12-history-panel');
    if(!panel||panel.dataset.cfv15Mounted==='1')return false;
    const head=panel.querySelector('.cfv12-history-head');
    if(!head)return false;

    mountHypothesisStyle();
    panel.dataset.cfv15Mounted='1';
    panel.classList.add('cfv15-monthly','cfh-readable-panel');

    panel.querySelector('.cfv14-history-list')?.remove();

    const toolbar=root.document.createElement('div');
    toolbar.className='cfv15-month-toolbar';
    toolbar.innerHTML=`
      <div class="cfv15-month-nav">
        <button type="button" data-cfv15-prev aria-label="이전 달">‹</button>
        <label><span>조회 월</span><input type="month" data-cfv15-month></label>
        <button type="button" data-cfv15-next aria-label="다음 달">›</button>
      </div>
      <div class="cfv15-month-status"><strong data-cfv15-month-label>조회 월</strong><span data-cfv15-count>0일 저장</span></div>`;

    const host=root.document.createElement('div');
    host.className='cfv15-history-host';
    host.setAttribute('data-cfv15-host','');
    head.after(toolbar,host);

    const monthInput=toolbar.querySelector('[data-cfv15-month]');
    const monthText=toolbar.querySelector('[data-cfv15-month-label]');
    const countText=toolbar.querySelector('[data-cfv15-count]');
    const detailCache=new Map();
    let listItems=[];
    let selectedMonth='';
    let loadEpoch=0;
// D1_READ_BUDGET_V1: de-duplicate background panel opens; explicit updates are immediate.
let lastMonthLoadAt=0;
let lastMonthLoaded="";
const MONTH_RECHECK_MIN_MS=60000;
    let openDate='';
    let provisionalWarning='';
    let missingDates=[];

    async function getDetail(item){
      const date=String(item?.targetDate||''),hypothesis=validHypothesisItem(item);
      const cacheKey=(hypothesis?'hypothesis:':'official:')+date;
      if(detailCache.has(cacheKey))return detailCache.get(cacheKey);
      const read=hypothesis?provisionalApi:api;
      const promise=read('?targetDate='+encodeURIComponent(date)).then(payload=>{
        if(payload?.item&&payload.item.targetDate!==date)throw new Error('마감 상세 자료의 날짜가 다릅니다.');
        if(hypothesis&&(!validHypothesisItem(payload?.item)||payload.item.targetDate!==date||!payload.item.record||
          payload.item.record.targetDate!==date||payload.item.record.recordKind!=='hypothesis'||
          payload.item.record.verificationStatus!=='unverified'||payload.item.record.officialClose!==false))
          throw new Error('추정 계산 상세 기록의 날짜·구분 정보를 확인하지 못했습니다.');
        return payload?.item||null;
      });
      detailCache.set(cacheKey,promise);
      try{return await promise;}catch(error){if(detailCache.get(cacheKey)===promise)detailCache.delete(cacheKey);throw error;}
    }

    function setMonth(month){
      selectedMonth=normalizeMonth(month)||koreanCurrentMonth();
      monthInput.value=selectedMonth;
      monthText.textContent=monthLabel(selectedMonth);
      void loadList({keepMonth:true});
    }

    async function loadList({keepMonth=true,force=false}={}){
const now=Date.now();
if(!force&&!selectedMonth&&lastMonthLoaded==='__initial__'&&now-lastMonthLoadAt<MONTH_RECHECK_MIN_MS)return;
if(keepMonth&&!force&&selectedMonth&&lastMonthLoaded===selectedMonth&&now-lastMonthLoadAt<MONTH_RECHECK_MIN_MS)return;
if(!selectedMonth){lastMonthLoaded='__initial__';lastMonthLoadAt=now;}
if(keepMonth&&selectedMonth){lastMonthLoaded=selectedMonth;lastMonthLoadAt=now;}
const epoch=++loadEpoch;
      detailCache.clear();provisionalWarning='';
      host.innerHTML='<div class="cfv15-state">마감 데이터 목록을 확인하는 중입니다...</div>';
      try{
        if(!keepMonth||!selectedMonth){
          const results=await Promise.allSettled([api('?limit=1'),provisionalApi('?limit=1')]);
          if(epoch!==loadEpoch)return;
          if(results[0].status==='rejected')throw results[0].reason;
          let dates=(results[0].value.items||[]).map(item=>String(item?.targetDate||''));
          if(results[1].status==='fulfilled'){
            try{dates=dates.concat(checkedHypotheses(results[1].value).items.map(item=>item.targetDate));}catch(_){}
          }
          dates=dates.filter(date=>/^20\d{2}-\d{2}-\d{2}$/.test(date)).sort().reverse();
          selectedMonth=normalizeMonth(dates[0]?.slice(0,7))||koreanCurrentMonth();
        }
        const month=selectedMonth;
        const results=await Promise.allSettled([
          api('?month='+encodeURIComponent(month)),
          provisionalApi('?month='+encodeURIComponent(month))
        ]);
        if(epoch!==loadEpoch||month!==selectedMonth)return;
        if(results[0].status==='rejected')throw results[0].reason;
        let savedHypotheses=[];
        const result=results[1];
        if(result.status==='fulfilled'){
          try{const checked=checkedHypotheses(result.value);savedHypotheses=checked.items;provisionalWarning=checked.warning;}
          catch(error){provisionalWarning='추정 계산 기록 확인 실패 · '+error.message;}
        }else provisionalWarning='추정 계산 기록 확인 실패 · '+String(result.reason?.message||'다시 조회해 주세요.');
        const payload=results[0].value;
        listItems=mergeHistoryItems(Array.isArray(payload?.items)?payload.items:[],savedHypotheses,month);
        const listed=new Set(listItems.map(item=>item.targetDate));
        missingDates=(Array.isArray(payload?.missing)?payload.missing:[]).filter(date=>!listed.has(date));
        monthInput.value=selectedMonth;monthText.textContent=monthLabel(selectedMonth);
        await renderMonth(epoch);
if(epoch===loadEpoch&&month===selectedMonth){lastMonthLoaded=month;lastMonthLoadAt=Date.now();}
      }catch(error){
        if(epoch!==loadEpoch)return;
        countText.textContent='목록 조회 실패';
        host.innerHTML=`<div class="cfv15-state is-error">${escapeHtml(error.message)}</div>`;
      }
    }

    async function renderMonth(epoch=loadEpoch){
      openDate='';
      const month=selectedMonth;
      const items=listItems.filter(item=>String(item?.targetDate||'').slice(0,7)===month);
      const hypothesisCount=items.filter(validHypothesisItem).length;
      countText.textContent=`${items.length}일 저장`+(hypothesisCount?` · 추정 ${hypothesisCount}일 포함`:'');
      monthText.textContent=monthLabel(selectedMonth);
      if(!items.length){host.innerHTML=hypothesisWarning(provisionalWarning)+tableMarkup([],selectedMonth,missingDates);return;}

      host.innerHTML=`<div class="cfv15-state"><strong>${escapeHtml(monthLabel(selectedMonth))}</strong><span>${items.length}일의 저장값을 표로 정리하는 중입니다...</span></div>`;
      const rows=await mapLimit(items,6,async item=>{
        // The verified list already contains the complete saved hypothesis summary.
        // Fetch its settings/evidence only when the operator opens its detail.
        if(validHypothesisItem(item))return deriveSnapshot(item);
        // COFIRING_CLOSED_MONTH_VIEW_V1: 목록에 조정까지 반영한 값이 있으면 날짜마다 상세를 다시 조회하지 않는다.
        if(item?.effective?.unit1&&item.effective.unit2&&item.effective.combined)return deriveSnapshot(item);
        try{
          const detail=await getDetail(item);
          return deriveSnapshot(detail||item);
        }catch(_){
          // 상세를 읽지 못한 날은 조정 전 값이라는 표시를 붙인다(조용히 다른 값으로 보이지 않게).
          return {...deriveSnapshot(item),unverified:true};
        }
      });
      if(epoch!==loadEpoch||month!==selectedMonth||month!==monthInput.value)return;
      rows.sort((a,b)=>String(b.targetDate).localeCompare(String(a.targetDate)));
      host.innerHTML=hypothesisWarning(provisionalWarning)+tableMarkup(rows,selectedMonth,missingDates);
    }

    async function toggleDetail(date){
      const row=host.querySelector(`[data-cfv15-row="${date}"]`);
      if(!row)return;
      const existing=host.querySelector('[data-cfv15-detail-row]');
      if(existing){
        const was=existing.getAttribute('data-cfv15-detail-row');
        existing.remove();
        host.querySelector(`[data-cfv15-view="${was}"],[data-cfv24-provisional-view="${was}"]`)?.setAttribute('aria-expanded','false');
        if(was===date){openDate='';return;}
      }

      const button=host.querySelector(`[data-cfv15-view="${date}"],[data-cfv24-provisional-view="${date}"]`);
      button?.setAttribute('aria-expanded','true');
      const detailRow=root.document.createElement('section');
      detailRow.className='cfh-readable-detail';
      detailRow.id='cfh-readable-detail';
      detailRow.setAttribute('data-cfv15-detail-row',date);
      detailRow.setAttribute('aria-label',date+' 마감 상세');
      detailRow.innerHTML='<div class="cfv15-state" role="status">상세 기준값을 불러오는 중입니다...</div>';
      host.append(detailRow);
      openDate=date;

      try{
        const item=listItems.find(x=>x.targetDate===date);
        const detail=await getDetail(item||{targetDate:date});
        if(openDate!==date||!detailRow.isConnected)return;
        const derived=deriveSnapshot(detail);
        detailRow.innerHTML=detailMarkup(detail,derived);
        detailRow.scrollIntoView?.({block:'nearest'});
      }catch(error){
        if(detailRow.isConnected)detailRow.innerHTML=`<div class="cfv15-state is-error" role="alert">${escapeHtml(error.message)}</div>`;
      }
    }

    async function deleteDate(date){
      if(!root.confirm?.(date+' 마감 데이터를 삭제하시겠습니까?'))return;
      try{
        const item=listItems.find(row=>row.targetDate===date);
        if(item?.recordKind==='hypothesis')throw new Error('추정 계산 기록은 공식 마감 삭제 기능을 사용하지 않습니다.');
        if(!item||!Number.isSafeInteger(item.revision)||!/^[a-f0-9]{64}$/.test(item.version||''))throw new Error('마감 목록을 새로고침하고 다시 확인해 주세요.');
        const query=new URLSearchParams({targetDate:date,expectedRevision:item.revision,expectedVersion:item.version});
        await api('?'+query.toString(),{method:'DELETE'});
        detailCache.clear();
        // 지운 날짜가 목록에 남지 않게 바로 다시 읽고, 계산 화면·상세 창에도 알린다.
        if(root.CustomEvent)root.dispatchEvent?.(new root.CustomEvent('cofiring:closed-history-changed',{detail:{targetDate:date,deleted:true}}));
        else await loadList({keepMonth:true,force:true});
      }catch(error){root.alert?.(error.message);await loadList({keepMonth:true,force:true});}
    }

    function goDate(date){openCalculation(date);}

    toolbar.addEventListener('click',event=>{
      if(event.target.closest?.('[data-cfv15-prev]'))setMonth(shiftMonth(selectedMonth,-1));
      if(event.target.closest?.('[data-cfv15-next]'))setMonth(shiftMonth(selectedMonth,1));
    });
    monthInput.addEventListener('change',()=>setMonth(monthInput.value));

    host.addEventListener('click',event=>{
      if(event.target.closest?.('[data-cfh-detail-close]')){
        const date=openDate;
        host.querySelector('[data-cfv15-detail-row]')?.remove();
        const button=host.querySelector(`[data-cfv15-view="${date}"],[data-cfv24-provisional-view="${date}"]`);
        button?.setAttribute('aria-expanded','false');
        button?.focus({preventScroll:true});
        openDate='';
        return;
      }
      const provisionalView=event.target.closest?.('[data-cfv24-provisional-view]');
      if(provisionalView){void toggleDetail(provisionalView.getAttribute('data-cfv24-provisional-view')||'');return;}
      const view=event.target.closest?.('[data-cfv15-view]');
      const del=event.target.closest?.('[data-cfv15-delete]');
      const go=event.target.closest?.('[data-cfv15-go]');
      if(view){void toggleDetail(view.getAttribute('data-cfv15-view')||'');return;}
      if(del){void deleteDate(del.getAttribute('data-cfv15-delete')||'');return;}
      if(go)goDate(go.getAttribute('data-cfv15-go')||'');
    });

    panel.querySelector('[data-cfv12-refresh]')?.addEventListener('click',()=>void loadList({keepMonth:true,force:true}));
    // 다른 탭을 보는 동안 마감·조정이 바뀌면, 다음에 이 탭을 열 때 60초 안이라도 다시 읽는다.
    function refreshAfterChange(){
      detailCache.clear();lastMonthLoaded='';
      if(!panel.hidden)void loadList({keepMonth:true,force:true});
    }
    root.addEventListener?.('cofiring:closed-history-changed',refreshAfterChange);
    // 발열량을 고치면 '다시 마감할 날'이 달라진다.
    root.addEventListener?.('cofiring:calorific-settings-saved',refreshAfterChange);

    root.addEventListener?.('cofiring:provisional-inline-updated',event=>{
      const date=event?.detail?.targetDate;
      if(typeof date==='string'&&/^20\d{2}-\d{2}-\d{2}$/.test(date)&&date.slice(0,7)===selectedMonth)refreshAfterChange();
    });

    root.addEventListener?.('cofiring:period-adjustment-changed',refreshAfterChange);

    const observer=root.MutationObserver?new root.MutationObserver(()=>{if(!panel.hidden)void loadList({keepMonth:true});}):null;
    observer?.observe(panel,{attributes:true,attributeFilter:['hidden']});

    if(!panel.hidden)void loadList({keepMonth:false});
    return true;
  }

  function boot(){
    if(mount())return;
    if(!root.document?.body||!root.MutationObserver)return;
    const observer=new root.MutationObserver(()=>{if(mount())observer.disconnect();});
    observer.observe(root.document.body,{childList:true,subtree:true});
  }

  const exported={VERSION,deriveSnapshot,averageRows,normalizeMonth,shiftMonth,unitBioRatio,combinedBioRatio,isHypothesis,mergeOfficialAndHypothesis,totalRows,rowMarkup,tableMarkup,detailMarkup,openCalculation};
  root.CofiringClosedHistoryMonthlyV3=exported;
  if(typeof module==='object'&&module.exports)module.exports=exported;

  if(root.document){
    if(root.document.readyState==='loading')root.document.addEventListener('DOMContentLoaded',boot,{once:true});
    else boot();
  }
})(typeof globalThis==='object'?globalThis:this);
// Readable table markup owns its columns, dates and average rows directly.
