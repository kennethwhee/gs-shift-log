(function(root){
  'use strict';

  if(root.__cofiringClosedHistoryFinalDetailV1Installed)return;
  root.__cofiringClosedHistoryFinalDetailV1Installed=true;

  const API='/api/cofiring-closed-history';
  const PANEL_SELECTOR='#efficiencyCofiringDraftView .cfv12-history-panel';
  const VERSION='COFIRING_CLOSED_HISTORY_FINAL_DETAIL_V1';
  const FUELS=['coal','bio','organic','manure'];
  const FUEL_LABEL={coal:'Coal',bio:'Bio',organic:'유기성',manure:'축분',forest:'미이용산림'};
  // 미이용산림은 쓴 날만 줄을 보여 준다.
  const fuelsOf=(...views)=>views.some(view=>number(view?.forest)>0)?[...FUELS,'forest']:FUELS;
  const markerCache=new Map();

  let drawer=null;
  let content=null;
  let currentDate='';
  let opener=null;
  let requestEpoch=0;
  let markerEpoch=0;
  let hostObserver=null;
  let markerTimer=null;

  const number=value=>{
    if(value===null||value===undefined||typeof value==='boolean'||(typeof value==='string'&&!value.trim()))return null;
    const n=Number(value);
    return Number.isFinite(n)?n:null;
  };

  const esc=value=>String(value??'').replace(/[&<>"']/g,ch=>({
    '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
  }[ch]));

  const fmtTon=value=>{
    const n=number(value);
    return n===null?'—':n.toLocaleString('ko-KR',{minimumFractionDigits:2,maximumFractionDigits:2});
  };

  const fmtPct=value=>{
    const n=number(value);
    return n===null?'—':n.toFixed(2)+'%';
  };

  const fmtScalar=value=>{
    const n=number(value);
    return n===null?'—':n.toLocaleString('ko-KR',{maximumFractionDigits:6});
  };

  function authHeaders(){
    try{
      return typeof root.getShiftLogAuthHeaders==='function'?root.getShiftLogAuthHeaders():{};
    }catch(_){
      return {};
    }
  }

  async function api(path=''){
    const response=await root.fetch(API+path,{
      credentials:'same-origin',
      cache:'no-store',
      headers:{...authHeaders(),Accept:'application/json'}
    });
    let payload=null;
    try{payload=await response.json();}catch(_){}
    if(!response.ok||payload?.ok!==true){
      throw new Error(payload?.message||'마감 데이터를 불러오지 못했습니다.');
    }
    return payload;
  }

  // COFIRING_TOTAL_HEAT_BASIS_V2_R3: 목록·계산 화면과 같이 전체 연료 열량 기준의 바이오 혼소율을 쓴다.
  // (예전 식 Bio÷(Coal+Bio)를 쓰면 바이오 + 유기성·축분이 종합과 맞지 않는다.)
  function bioRatio(value){
    const direct=number(value?.fuelRatios?.bio)??number(value?.ratios?.bio);
    if(direct!==null)return direct;
    const bio=number(value?.heats?.bio),total=number(value?.heats?.total);
    return bio===null||total===null||total<=0?null:bio/total*100;
  }

  function unitView(result,key){
    const unit=result?.units?.[key]||{};
    return {
      coal:number(unit?.coal?.quantity),
      bio:number(unit?.bio?.quantity),
      organic:number(unit?.organic?.quantity),
      manure:number(unit?.manure?.quantity),
      ...(number(unit?.forest?.quantity)>0?{forest:number(unit.forest.quantity)}:{}),
      bioRatio:bioRatio(unit),
      organicGroupRatio:number(unit?.fuelRatios?.organicGroup)??number(unit?.ratios?.organic),
      totalRatio:number(unit?.fuelRatios?.total)??number(unit?.ratios?.total)
    };
  }

  function combinedView(result){
    const sum=fuel=>{const a=number(result?.units?.unit1?.heats?.[fuel]),b=number(result?.units?.unit2?.heats?.[fuel]);return a===null||b===null?null:a+b;};
    return {
      bioRatio:bioRatio(result?.combined)??bioRatio({heats:{bio:sum('bio'),total:sum('total')}}),
      organicGroupRatio:number(result?.combined?.fuelRatios?.organicGroup)??number(result?.combined?.ratios?.organic),
      totalRatio:number(result?.combined?.fuelRatios?.total)??number(result?.combined?.ratios?.total)
    };
  }

  function resultView(result){
    return {
      unit1:unitView(result,'unit1'),
      unit2:unitView(result,'unit2'),
      combined:combinedView(result)
    };
  }

  function localDateTime(value){
    if(!value)return '—';
    const d=new Date(value);
    if(!Number.isFinite(d.getTime()))return esc(value);
    return esc(d.toLocaleString('ko-KR',{
      timeZone:'Asia/Seoul',
      year:'numeric',
      month:'2-digit',
      day:'2-digit',
      hour:'2-digit',
      minute:'2-digit'
    }));
  }

  function dateHeading(date){
    const valid=/^20\d{2}-\d{2}-\d{2}$/.test(String(date||''));
    if(!valid)return esc(date);
    const weekday=['일','월','화','수','목','금','토'][new Date(date+'T00:00:00Z').getUTCDay()];
    return `${esc(date.replaceAll('-','.'))} <small>(${weekday}요일)</small>`;
  }

  function periodLabel(period){
    const start=String(period?.startLocal||'');
    const end=String(period?.endLocal||'');
    if(!start||!end)return '—';
    const s=start.slice(11,16)||start;
    const e=end.slice(11,16)||end;
    const next=start.slice(0,10)!==end.slice(0,10);
    return `${esc(s)} ~ ${next?'익일 ':''}${esc(e)}`;
  }

  function delta(value,unit=''){
    const n=number(value);
    if(n===null)return '<span class="cfh-final-delta is-zero">—</span>';
    if(Math.abs(n)<0.0000005)return `<span class="cfh-final-delta is-zero">0.00${unit}</span>`;
    const up=n>0;
    return `<span class="cfh-final-delta ${up?'is-up':'is-down'}">${up?'+':''}${n.toFixed(2)}${unit} ${up?'▲':'▼'}</span>`;
  }

  function ratioCard(view,label,kind){
    return `
      <section class="cfh-final-ratio-card ${kind}">
        <span class="cfh-final-ratio-tag">${esc(label)}</span>
        <div class="cfh-final-ratio-main"><span>종합 혼소율</span><strong>${fmtPct(view.totalRatio)}</strong></div>
        <dl>
          <div><dt>바이오 혼소율</dt><dd>${fmtPct(view.bioRatio)}</dd></div>
          <div><dt>유기성·축분 혼소율</dt><dd>${fmtPct(view.organicGroupRatio)}</dd></div>
        </dl>
      </section>`;
  }

  function fuelCompare(original,final,inventoryCorrected=false){
    return `
      <div class="cfh-final-fuel-table" role="table" aria-label="연료 실사용량 비교">
        <div class="cfh-final-fuel-head" role="row">
          <strong role="columnheader">연료 실사용량 (t)</strong>
          <span role="columnheader">${inventoryCorrected?'재고 보완 계산':'원본'}</span>
          <span aria-hidden="true"></span>
          <span role="columnheader">혼소조정 후</span>
          <span role="columnheader">증감</span>
        </div>
        ${fuelsOf(original,final).map(fuel=>{
          const before=number(original?.[fuel])??(fuel==='forest'?0:null);
          const after=number(final?.[fuel])??(fuel==='forest'?0:null);
          const diff=before===null||after===null?null:after-before;
          return `<div class="cfh-final-fuel-row" role="row">
            <span role="cell">${FUEL_LABEL[fuel]}</span>
            <b role="cell">${fmtTon(before)}</b>
            <span class="cfh-final-fuel-arrow" aria-hidden="true">→</span>
            <b role="cell">${fmtTon(after)}</b>
            <span role="cell">${delta(diff)}</span>
          </div>`;
        }).join('')}
      </div>`;
  }

  function fuelSingle(final){
    return `
      <div class="cfh-final-fuel-single" role="table" aria-label="연료 실사용량">
        <div class="cfh-final-fuel-single-head" role="row">
          <strong role="columnheader">연료 실사용량 (t)</strong><span role="columnheader">최종값</span>
        </div>
        ${fuelsOf(final).map(fuel=>`<div class="cfh-final-fuel-single-row" role="row">
          <span role="cell">${FUEL_LABEL[fuel]}</span><b role="cell">${fmtTon(final?.[fuel])}</b>
        </div>`).join('')}
      </div>`;
  }

  function compareUnit(index,original,final,inventoryCorrected=false){
    const totalBefore=number(original?.totalRatio);
    const totalAfter=number(final?.totalRatio);
    const bioBefore=number(original?.bioRatio);
    const bioAfter=number(final?.bioRatio);
    return `
      <section class="cfh-final-unit-block">
        <header><strong><span>0${index}</span> ${index}호기</strong><em>● 마감 완료</em></header>
        <div class="cfh-final-compare-cards">
          ${ratioCard(original,inventoryCorrected?'재고 보완 계산 (조정 전)':'원본 (계산값)','is-original')}
          <div class="cfh-final-big-arrow" aria-hidden="true">→</div>
          <section class="cfh-final-ratio-card is-adjusted">
            <span class="cfh-final-ratio-tag">혼소조정 후 (최종 마감)</span>
            <div class="cfh-final-ratio-main">
              <span>종합 혼소율</span>
              <strong>${fmtPct(final.totalRatio)}</strong>
              ${delta(totalBefore===null||totalAfter===null?null:totalAfter-totalBefore,'%p')}
            </div>
            <dl>
              <div><dt>바이오 혼소율</dt><dd>${fmtPct(final.bioRatio)} ${delta(bioBefore===null||bioAfter===null?null:bioAfter-bioBefore,'%p')}</dd></div>
              <div><dt>유기성·축분 혼소율</dt><dd>${fmtPct(final.organicGroupRatio)}</dd></div>
            </dl>
          </section>
        </div>
        ${fuelCompare(original,final,inventoryCorrected)}
      </section>`;
  }

  function singleUnit(index,final,inventoryCorrected=false){
    return `
      <section class="cfh-final-unit-block is-single">
        <header><strong><span>0${index}</span> ${index}호기</strong><em>● 마감 완료</em></header>
        <div class="cfh-final-single-grid">
          <section class="cfh-final-ratio-card is-final">
            <span class="cfh-final-ratio-tag">${inventoryCorrected?'최종 마감 (재고 보완 적용)':'최종 마감 (원본과 동일)'}</span>
            <div class="cfh-final-ratio-main"><span>종합 혼소율</span><strong>${fmtPct(final.totalRatio)}</strong></div>
            <dl>
              <div><dt>바이오 혼소율</dt><dd>${fmtPct(final.bioRatio)}</dd></div>
              <div><dt>유기성·축분 혼소율</dt><dd>${fmtPct(final.organicGroupRatio)}</dd></div>
            </dl>
          </section>
          ${fuelSingle(final)}
        </div>
      </section>`;
  }

  function combinedStrip(original,final,adjusted){
    if(adjusted&&original){
      const entries=[
        ['종합',original.totalRatio,final.totalRatio],
        ['Bio',original.bioRatio,final.bioRatio],
        ['유·축',original.organicGroupRatio,final.organicGroupRatio]
      ];
      return `<section class="cfh-final-combined">
        <strong>1·2호기 종합</strong>
        ${entries.map(([label,a,b])=>`<div><span>${label}</span><b>${fmtPct(b)}</b><small>원본 ${fmtPct(a)}</small>${delta(number(a)===null||number(b)===null?null:number(b)-number(a),'%p')}</div>`).join('')}
      </section>`;
    }
    return `<section class="cfh-final-combined">
      <strong>1·2호기 종합</strong>
      <div><span>종합</span><b>${fmtPct(final.totalRatio)}</b></div>
      <div><span>Bio</span><b>${fmtPct(final.bioRatio)}</b></div>
      <div><span>유·축</span><b>${fmtPct(final.organicGroupRatio)}</b></div>
    </section>`;
  }

  function settingsMarkup(settings){
    return `
      <section class="cfh-final-info-card">
        <h3>마감 당시 발열량 · 보정계수</h3>
        <div class="cfh-final-settings-wrap">
          <table>
            <thead><tr><th>연료</th><th>1호기 발열량</th><th>1호기 보정</th><th>2호기 발열량</th><th>2호기 보정</th></tr></thead>
            <tbody>${(settings?.unit1?.forest||settings?.unit2?.forest?[...FUELS,'forest']:FUELS).map(fuel=>`<tr>
              <th>${FUEL_LABEL[fuel]}</th>
              <td>${fmtScalar(settings?.unit1?.[fuel]?.calorific)}</td>
              <td>${fmtScalar(settings?.unit1?.[fuel]?.coefficient)}</td>
              <td>${fmtScalar(settings?.unit2?.[fuel]?.calorific)}</td>
              <td>${fmtScalar(settings?.unit2?.[fuel]?.coefficient)}</td>
            </tr>`).join('')}</tbody>
          </table>
        </div>
      </section>`;
  }

  function inventoryCorrections(snapshot){
    return snapshot?.inventoryCorrectionVersion===1&&Array.isArray(snapshot.organicCorrections)
      ?snapshot.organicCorrections.filter(entry=>entry&&typeof entry==='object'):[];
  }

  function inventoryCorrectionMarkup(snapshot){
    const entries=inventoryCorrections(snapshot);if(!entries.length)return '';
    const labels={organicDaySilo:'Day Silo',organicStorageSiloA:'Storage Silo A',organicStorageSiloB:'Storage Silo B'};
    return `<section class="cfh-final-info-card"><h3>마감 당시 재고 보완 근거</h3>
      <p>아래 값과 근거는 마감 당시 저장한 이력입니다. 원본 DataPARC 계측값·품질은 변경하지 않았습니다. 이후 수정된 보완값은 이 마감 내역에 소급 적용하지 않습니다.</p>
      ${entries.map(entry=>{
        const evidence=Array.isArray(entry.evidence)?entry.evidence:[];
        const snapshots=Array.isArray(entry.evidenceSnapshots)?entry.evidenceSnapshots:[];
        return `<section><h4>${esc(labels[entry.silo]||entry.silo)} · ${esc(String(entry.boundaryLocal||'').replace('T',' '))}</h4>
          <dl class="cfh-final-meta-list">
            <div><dt>보완 재고</dt><dd>${fmtScalar(entry.tons)} t · ${entry.method==='confirmed'?'확정값':entry.method==='estimated'?'추정값':'구분 확인 필요'}</dd></div>
            <div><dt>보완 이력</dt><dd>v${esc(entry.revision)} · ${esc(entry.updatedByName||entry.updatedById||'—')}</dd></div>
            <div><dt>확인 저장 시각</dt><dd>${localDateTime(entry.updatedAt)}</dd></div>
            <div class="is-wide"><dt>확인 근거</dt><dd>${esc(entry.reason||'—')}</dd></div>
            <div class="is-wide"><dt>입고·하역 참조</dt><dd>${evidence.length?evidence.map(ref=>`${esc(ref.id)} · v${esc(ref.version)}`).join('<br>'):'연결 기록 없음 · 위 확인 근거 참조'}</dd></div>
          </dl>
          ${snapshots.length?`<details><summary>마감에 보존된 입고·하역 기록 ${snapshots.length}건</summary><p>외부 반입 근거이며 Silo 간 이송량이나 자정 전후 배분량을 뜻하지 않습니다.</p>
            <div class="cfh-final-settings-wrap"><table><thead><tr><th>기록·버전</th><th>입차</th><th>하역 완료</th><th>업체·차량</th><th>입고량(t)</th><th>경로·비고</th></tr></thead><tbody>
              ${snapshots.map(row=>`<tr><td>${esc(row.id)} · v${esc(row.version)}</td><td>${esc(row.arrivalLocal||row.arrivalTime||'시각 미기록')}</td><td>${esc(row.departureLocal||row.departureTime||'시각 미기록')}</td><td>${esc(row.companyName||'—')} · ${esc(row.vehicleNo||'—')}</td><td>${fmtScalar(row.receiptTons)}</td><td>${esc(row.siloRoute||'경로 미기록')}<br>${esc(row.note||'')}</td></tr>`).join('')}
            </tbody></table></div></details>`:''}</section>`;
      }).join('')}</section>`;
  }

  function metaMarkup(item,snapshot){
    const adjustment=item?.effectiveAdjustment||snapshot?.result?.adjustment||{};
    return `
      <section class="cfh-final-info-card">
        <h3>마감 저장 정보</h3>
        <dl class="cfh-final-meta-list">
          <div><dt>마감자</dt><dd>${esc(item?.savedByName||'—')}</dd></div>
          <div><dt>마감 시각</dt><dd>${localDateTime(item?.updatedAt)}</dd></div>
          <div><dt>Revision</dt><dd>${esc(item?.revision??'—')}</dd></div>
          <div><dt>스냅샷 생성</dt><dd>${localDateTime(snapshot?.capturedAt)}</dd></div>
          <div><dt>혼소조정</dt><dd>${adjustment?.applied===true?'적용 · '+esc(adjustment.mode||'조정'):'미적용'}</dd></div>
          ${inventoryCorrections(snapshot).length?'<div><dt>재고 근거</dt><dd>마감 당시 재고 보완 이력 · 마감 기준 탭 참조</dd></div>':''}
          <div class="is-wide"><dt>DataPARC 요청</dt><dd>${esc(item?.sourceRequestId||snapshot?.sourceRequestId||'—')}</dd></div>
        </dl>
      </section>`;
  }

  function dateButtons(date){
    const dates=[...root.document.querySelectorAll(`${PANEL_SELECTOR} [data-cfv15-view]`)]
      .map(el=>String(el.getAttribute('data-cfv15-view')||''))
      .filter(value=>/^20\d{2}-\d{2}-\d{2}$/.test(value));
    const unique=[...new Set(dates)].sort();
    const index=unique.indexOf(date);
    const prev=index>0?unique[index-1]:'';
    const next=index>=0&&index<unique.length-1?unique[index+1]:'';
    return {prev,next};
  }

  function render(item){
    const snapshot=item?.snapshot||{};
    const finalResult=item?.effectiveResult||snapshot?.result||{};
    const adjusted=item?.adjustmentApplied===true||finalResult?.adjustment?.applied===true;
    const originalResult=item?.effectiveOriginalResult||snapshot?.originalResult||null;
    const final=resultView(finalResult);
    const original=originalResult?resultView(originalResult):null;
    const nav=dateButtons(item?.targetDate||'');
    const comparisonReady=adjusted&&original;
    const corrections=inventoryCorrections(snapshot),inventoryCorrected=corrections.length>0;
    const correctionLabel=corrections.every(entry=>entry.method==='confirmed')?'확정 재고 보완 적용':'재고 보완 이력 확인 필요';
    const correctionNotice=inventoryCorrected?`<div class="cfh-final-notice"><strong>${correctionLabel}</strong><span>확인되지 않은 재고 경계에 보완값을 적용한 마감입니다. 마감 기준 탭에서 당시 값·작성자·근거를 확인할 수 있습니다.</span></div>`:'';

    const notice=correctionNotice+(adjusted
      ? comparisonReady
        ? ''
        : `<div class="cfh-final-notice is-warning"><strong>혼소조정은 적용되어 있습니다.</strong><span>이전 저장분의 원본 비교값을 복원하지 못해 최종 마감값만 표시합니다.</span></div>`
      : inventoryCorrected?'':`<div class="cfh-final-notice"><strong>이 날짜는 혼소조정을 적용하지 않았습니다.</strong><span>최종 마감값은 원본 계산값과 동일합니다.</span></div>`);

    return `
      <div class="cfh-final-heading">
        <div>
          <h2>${dateHeading(item?.targetDate||'')}</h2>
          <span class="cfh-final-status ${adjusted?'is-adjusted':'is-original'}">${adjusted?'혼소조정 적용':'혼소조정 없음'}</span>
        </div>
        <div class="cfh-final-nav">
          <button type="button" data-cfh-final-date="${esc(nav.prev)}" ${nav.prev?'':'disabled'}>이전일</button>
          <button type="button" data-cfh-final-date="${esc(nav.next)}" ${nav.next?'':'disabled'}>다음일</button>
        </div>
      </div>

      <div class="cfh-final-summary-meta">
        <span>마감 저장 <b>${localDateTime(item?.updatedAt)}</b></span>
        <span>계산 기준 <b>${periodLabel(snapshot?.period)}</b></span>
        <span>저장자 <b>${esc(item?.savedByName||'—')}</b></span>
      </div>

      ${notice}

      <nav class="cfh-final-tabs" role="tablist" aria-label="마감 데이터 상세 탭">
        <button type="button" class="is-active" data-cfh-final-tab="compare" role="tab" aria-selected="true">${adjusted?(inventoryCorrected?'재고 보완 계산 ↔ 혼소조정 비교':'원본값 ↔ 혼소조정 비교'):'최종 마감값'}</button>
        <button type="button" data-cfh-final-tab="basis" role="tab" aria-selected="false">마감 기준</button>
        <button type="button" data-cfh-final-tab="meta" role="tab" aria-selected="false">저장 정보</button>
      </nav>

      <div class="cfh-final-tab-panel is-active" data-cfh-final-panel="compare">
        ${combinedStrip(original?.combined||null,final.combined,comparisonReady)}
        ${comparisonReady
          ? compareUnit(1,original.unit1,final.unit1,inventoryCorrected)+compareUnit(2,original.unit2,final.unit2,inventoryCorrected)
          : singleUnit(1,final.unit1,inventoryCorrected)+singleUnit(2,final.unit2,inventoryCorrected)}
      </div>

      <div class="cfh-final-tab-panel" data-cfh-final-panel="basis" hidden>
        ${settingsMarkup(snapshot?.settings||{})}
        ${inventoryCorrectionMarkup(snapshot)}
      </div>

      <div class="cfh-final-tab-panel" data-cfh-final-panel="meta" hidden>
        ${metaMarkup(item,snapshot)}
      </div>

      <div class="cfh-final-remark"><strong>비고</strong><span>${inventoryCorrected?correctionLabel+' · 원본 계측 품질과 구분하여 저장했습니다.':'특이사항이 없습니다.'}</span></div>`;
  }

  function ensureDrawer(){
    if(drawer?.isConnected)return drawer;
    const panel=root.document.querySelector('.efficiency-team-panel');
    if(!panel)return null;

    drawer=root.document.createElement('aside');
    drawer.className='cfh-final-drawer';
    drawer.setAttribute('aria-label','마감 데이터 상세');
    drawer.setAttribute('aria-hidden','true');
    drawer.hidden=true;
    drawer.innerHTML=`
      <header class="cfh-final-drawer-head">
        <strong>마감 데이터 상세</strong>
        <button type="button" data-cfh-final-close aria-label="마감 데이터 상세 닫기">×</button>
      </header>
      <div class="cfh-final-drawer-body" data-cfh-final-content></div>
      <footer class="cfh-final-drawer-foot"><button type="button" data-cfh-final-close>닫기</button></footer>`;
    panel.appendChild(drawer);
    content=drawer.querySelector('[data-cfh-final-content]');

    drawer.addEventListener('click',event=>{
      const close=event.target.closest?.('[data-cfh-final-close]');
      if(close){closeDrawer();return;}

      const dateButton=event.target.closest?.('[data-cfh-final-date]');
      if(dateButton&&!dateButton.disabled){
        const date=dateButton.getAttribute('data-cfh-final-date')||'';
        if(date)void openDate(date,null);
        return;
      }

      const tab=event.target.closest?.('[data-cfh-final-tab]');
      if(tab){
        const key=tab.getAttribute('data-cfh-final-tab');
        drawer.querySelectorAll('[data-cfh-final-tab]').forEach(button=>{
          const active=button===tab;
          button.classList.toggle('is-active',active);
          button.setAttribute('aria-selected',active?'true':'false');
        });
        drawer.querySelectorAll('[data-cfh-final-panel]').forEach(panelEl=>{
          const active=panelEl.getAttribute('data-cfh-final-panel')===key;
          panelEl.hidden=!active;
          panelEl.classList.toggle('is-active',active);
        });
      }
    });

    return drawer;
  }

  function showDrawer(){
    const el=ensureDrawer();
    if(!el)return null;
    el.hidden=false;
    el.setAttribute('aria-hidden','false');
    el.closest('.efficiency-team-panel')?.classList.add('cfh-final-drawer-open');
    return el;
  }

  function closeDrawer(){
    requestEpoch++;
    currentDate='';
    if(opener){
      opener.setAttribute('aria-expanded','false');
      try{opener.focus({preventScroll:true});}catch(_){}
    }
    opener=null;
    if(drawer){
      drawer.hidden=true;
      drawer.setAttribute('aria-hidden','true');
      drawer.closest('.efficiency-team-panel')?.classList.remove('cfh-final-drawer-open');
    }
  }

  async function openDate(date,button){
    if(!/^20\d{2}-\d{2}-\d{2}$/.test(date))return;
    const el=showDrawer();
    if(!el)return;

    if(opener&&opener!==button)opener.setAttribute('aria-expanded','false');
    opener=button||root.document.querySelector(`${PANEL_SELECTOR} [data-cfv15-view="${date}"]`)||null;
    opener?.setAttribute('aria-expanded','true');

    currentDate=date;
    const epoch=++requestEpoch;
    content.innerHTML=`<div class="cfh-final-loading"><strong>${esc(date)}</strong><span>마감 상세 자료를 불러오는 중입니다...</span></div>`;

    try{
      const payload=await api('?targetDate='+encodeURIComponent(date));
      if(epoch!==requestEpoch||currentDate!==date)return;
      if(!payload?.item)throw new Error('선택한 날짜의 마감 데이터를 찾지 못했습니다.');
      content.innerHTML=render(payload.item);
      content.scrollTop=0;
    }catch(error){
      if(epoch!==requestEpoch)return;
      content.innerHTML=`<div class="cfh-final-loading is-error"><strong>상세 조회 실패</strong><span>${esc(error.message)}</span></div>`;
    }
  }

  async function loadMonthFlags(month){
    const payload=await api('?month='+encodeURIComponent(month));
    return Array.isArray(payload?.items)?payload.items:[];
  }

  async function syncMarkers(){
    const panel=root.document.querySelector(PANEL_SELECTOR);
    if(!panel)return;
    const groups=[...panel.querySelectorAll('.cfh-day-group[data-cfh-date]')];
    if(!groups.length)return;
    // 월 목록이 조정 표시를 직접 그린 줄은 다시 조회할 필요가 없다(같은 월 조회를 한 번 더 보내지 않게).
    if(groups.every(group=>group.getAttribute('data-cfh-list-adjustment')==='1'))return;
    const month=String(panel.querySelector('[data-cfv15-month]')?.value||groups[0].getAttribute('data-cfh-date')?.slice(0,7)||'');
    if(!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month))return;

    const epoch=++markerEpoch;
    try{
      const items=await loadMonthFlags(month);
      if(epoch!==markerEpoch)return;
      const map=new Map(items.map(item=>[String(item?.targetDate||''),item?.adjustmentApplied===true]));
      for(const group of groups){
        const date=String(group.getAttribute('data-cfh-date')||'');
        const dateCell=group.querySelector('.cfh-date');
        group.classList.remove('cfh-final-adjusted-day');
        dateCell?.querySelector('.cfh-final-adjust-dot')?.remove();
        if(map.get(date)!==true)continue;
        group.classList.add('cfh-final-adjusted-day');
        const strong=dateCell?.querySelector('strong');
        if(strong){
          const dot=root.document.createElement('span');
          dot.className='cfh-final-adjust-dot';
          dot.setAttribute('aria-label','혼소조정 적용');
          dot.setAttribute('title','혼소조정 적용');
          strong.insertAdjacentElement('afterend',dot);
        }
      }
    }catch(_){
      // Marker decoration is non-critical; the existing history table remains usable.
    }
  }

  function scheduleMarkers(){
    if(markerTimer!==null)root.clearTimeout(markerTimer);
    markerTimer=root.setTimeout(()=>{
      markerTimer=null;
      void syncMarkers();
    },120);
  }

  function attachHostObserver(){
    const host=root.document.querySelector(`${PANEL_SELECTOR} [data-cfv15-host]`);
    if(!host)return false;
    if(hostObserver)hostObserver.disconnect();
    // 이 파일이 그린 조정 표시만 바뀐 때는 무시한다.
    // 무시하지 않으면 표시를 다시 그릴 때마다 목록을 또 조회해 요청이 끝없이 반복된다.
    const ownMarker=node=>node?.classList?.contains('cfh-final-adjust-dot')===true;
    hostObserver=new MutationObserver(records=>{
      const changed=records.flatMap(record=>[...record.addedNodes,...record.removedNodes]);
      if(changed.length&&changed.every(ownMarker))return;
      scheduleMarkers();
    });
    hostObserver.observe(host,{childList:true,subtree:true});
    scheduleMarkers();
    return true;
  }

  function captureView(event){
    const view=event.target?.closest?.('[data-cfv15-view]');
    if(!view||!view.closest(PANEL_SELECTOR))return;
    // Hypothesis records have no certified closing snapshot: let the monthly
    // table render their clearly labelled details instead of the official drawer.
    if(view.hasAttribute('data-cfv15-hypothesis'))return;
    const date=String(view.getAttribute('data-cfv15-view')||'');
    if(!date)return;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation?.();
    void openDate(date,view);
  }

  function boot(){
    root.document.addEventListener('click',captureView,true);

    const modal=root.document.getElementById('efficiencyTeamModal');
    if(modal&&root.MutationObserver){
      new MutationObserver(()=>{
        if(modal.getAttribute('aria-hidden')==='true')closeDrawer();
      }).observe(modal,{attributes:true,attributeFilter:['aria-hidden']});
    }

    if(attachHostObserver())return;
    if(!root.MutationObserver||!root.document.body)return;
    const observer=new MutationObserver(()=>{
      if(attachHostObserver())observer.disconnect();
    });
    observer.observe(root.document.body,{childList:true,subtree:true});
  }

  root.addEventListener?.('cofiring:closed-history-changed',event=>{
    markerCache.clear();
    scheduleMarkers();
    if(event?.detail?.deleted===true&&event.detail.targetDate===currentDate){closeDrawer();return;}
    if(currentDate)void openDate(currentDate,opener);
  });
  root.addEventListener?.('cofiring:period-adjustment-changed',()=>{
    markerCache.clear();
    scheduleMarkers();
    if(currentDate)void openDate(currentDate,opener);
  });

  root.CofiringClosedHistoryFinalDetailV1={
    VERSION,
    resultView,
    unitView,
    combinedView,
    openDate,
    closeDrawer,
    syncMarkers
  };

  if(root.document){
    if(root.document.readyState==='loading')root.document.addEventListener('DOMContentLoaded',boot,{once:true});
    else boot();
  }
})(typeof globalThis==='object'?globalThis:this);
