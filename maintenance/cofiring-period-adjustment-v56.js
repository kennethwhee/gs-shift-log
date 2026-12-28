(function(root){
  'use strict';
  const STORAGE_PREFIX='gspo:cofiring-period-adjust:v56:';
  const MAX_SETTING_KEY='gspo:cofiring-period-max-bio-tpd:v56';
  const DEFAULT_MAX_TPD=361.74;
  const UNITS=['unit1','unit2'];
  const round=(v,p=2)=>{const n=Number(v),m=10**p;return Number.isFinite(n)?Math.round((n+Number.EPSILON)*m)/m:null;};
  const finite=v=>typeof v==='number'&&Number.isFinite(v);
  const clone=value=>JSON.parse(JSON.stringify(value));
  const fmt=(v,p=2)=>finite(v)?v.toLocaleString('ko-KR',{minimumFractionDigits:p,maximumFractionDigits:p}):'—';
  const pct=v=>finite(v)?v.toFixed(2)+'%':'—';
  const maxInputText=value=>{const n=Number(value);return finite(n)&&n===round(n,2)?n.toFixed(2):String(n);};
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  // COFIRING_ADJUSTMENT_COMPACT_DELTA_V4
  const compactLocal=(local,omitYear=false)=>{const s=String(local||'');if(!s)return '—';const [d,t='']=s.split('T');const [y,m,day]=d.split('-');if(!y||!m||!day)return s.replace('T',' ');const hhmm=(t||'').slice(0,5);return omitYear?`${m}-${day} ${hhmm}`:`${String(y).slice(-2)}-${m}-${day} ${hhmm}`;};
  // COFIRING_ADJUSTMENT_POLISH_V7_R2
  const shiftLocalMinutes=(local,delta)=>{
    const s=String(local||'');if(!s)return s;
    const m=s.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);if(!m)return s;
    const d=new Date(Number(m[1]),Number(m[2])-1,Number(m[3]),Number(m[4]),Number(m[5]),0,0);
    d.setMinutes(d.getMinutes()+Number(delta||0));
    const pad=n=>String(n).padStart(2,'0');
    return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };
  const compactPeriod=spec=>{
    const start=compactLocal(spec?.startLocal,true);
    const rawEnd=String(spec?.endLocal||'');
    const shownEnd=/T00:00(?::00)?$/.test(rawEnd)?shiftLocalMinutes(rawEnd,1):rawEnd;
    const end=compactLocal(shownEnd,true);
    return `${start} ~ ${end}`;
  };
  // COFIRING_BIO_DAILY_THRESHOLD_V1: an incomplete day keeps the full daily limit.
  // Longer selected periods retain the established proportional period limit.
  function periodCap(maxTpd,durationHours){const n=Number(maxTpd),h=Number(durationHours);return Number.isFinite(n)&&n>0&&Number.isFinite(h)&&h>0?(h<=24?n:round(n*h/24,3)):null;}
  function fingerprint(base,spec){const a=base?.units?.unit1,b=base?.units?.unit2;return JSON.stringify([spec?.startLocal,spec?.endLocal,round(a?.coal?.quantity,6),round(a?.bio?.quantity,6),round(b?.coal?.quantity,6),round(b?.bio?.quantity,6)]);}
  function recalcUnit(unit,settings,durationHours){
    if(!unit)return null;const h=unit.heats||(unit.heats={});const cals=settings||{};
    const coal=unit.coal?.quantity,bio=unit.bio?.quantity,organic=unit.organic?.quantity,manure=unit.manure?.quantity;
    const coalHv=Number(cals.coal?.calorific),bioHv=Number(cals.bio?.calorific),orgHv=Number(cals.organic?.calorific),manHv=Number(cals.manure?.calorific);
    if(![coal,bio,organic,manure,coalHv,bioHv,orgHv,manHv].every(Number.isFinite))return null;
    h.coal=coal*coalHv/1000;h.bio=bio*bioHv/1000;h.organic=organic*orgHv/1000;h.manure=manure*manHv/1000;h.forest=h.forest??0;h.total=h.forest+h.coal+h.bio+h.organic+h.manure;
    const bioRatio=h.total>0?h.bio/h.total*100:null,orgRatio=h.total>0?h.organic/h.total*100:null,manRatio=h.total>0?h.manure/h.total*100:null;
    unit.ratios={bio:bioRatio,organic:h.total>0?(h.organic+h.manure+h.forest)/h.total*100:null,total:h.total>0?(h.bio+h.organic+h.manure+h.forest)/h.total*100:null};
    unit.fuelRatios={bio:bioRatio,organic:orgRatio,manure:manRatio,organicGroup:h.total>0?(h.organic+h.manure+h.forest)/h.total*100:null,total:unit.ratios.total};
    if(unit.coal)unit.coal.averageTonPerHour=durationHours>0?unit.coal.quantity/durationHours:null;
    if(unit.bio)unit.bio.averageTonPerHour=durationHours>0?unit.bio.quantity/durationHours:null;
    return unit;
  }
  function recalcCombined(result){
    const one=result?.units?.unit1,two=result?.units?.unit2;if(!one||!two)return result;
    const heats={};for(const f of ['coal','bio','organic','manure','forest','total']){const a=one.heats?.[f],b=two.heats?.[f];heats[f]=finite(a)&&finite(b)?a+b:null;}
    const total=heats.total;const ratios={bio:total>0?heats.bio/total*100:null,organic:total>0?(heats.organic+heats.manure+(heats.forest||0))/total*100:null,total:total>0?(heats.bio+heats.organic+heats.manure+(heats.forest||0))/total*100:null};
    result.combined={heats,ratios,fuelRatios:{bio:ratios.bio,organic:total>0?heats.organic/total*100:null,manure:total>0?heats.manure/total*100:null,organicGroup:total>0?(heats.organic+heats.manure+(heats.forest||0))/total*100:null,total:ratios.total}};return result;
  }
  // COFIRING_ZERO_BIO_CONFIRM_V1: UI requires explicit confirmation for Bio=0 units.
  // A confirmed adjustment reallocates measured total Bio; it cannot create Bio
  // or make adjusted Coal negative. These numeric checks also protect saved replays.
  function adjustFinal(base,settings,finalOne,finalTwo,meta={}){
    if(!base?.units?.unit1||!base?.units?.unit2)return {ok:false,message:'먼저 기간 계산을 완료해 주세요.'};
    const b1=base.units.unit1.bio?.quantity,b2=base.units.unit2.bio?.quantity,f1=finalOne,f2=finalTwo;
    if(!UNITS.every(unit=>['coal','bio','organic','manure'].every(fuel=>finite(base.units[unit]?.[fuel]?.quantity)&&base.units[unit][fuel].quantity>=0)))return {ok:false,message:'누락된 연료 사용량이 있습니다. 조회 결과와 입력값을 확인해 주세요.'};
    if(![b1,b2,f1,f2].every(Number.isFinite)||f1<0||f2<0)return {ok:false,message:'최종 Bio 사용량을 0 이상으로 확인해 주세요.'};
    if(f1+f2>b1+b2+0.011)return {ok:false,message:'최종 Bio 합계는 실제 Bio 사용량 합계를 초과할 수 없습니다.'};
    const result=clone(base),hours=Number(result.period?.durationHours)||Number(meta.durationHours)||0,deltas={};
    for(const [unit,finalBio] of [['unit1',f1],['unit2',f2]]){
      const u=result.units[unit],raw=base.units[unit],s=settings?.[unit];const coalHv=Number(s?.coal?.calorific),bioHv=Number(s?.bio?.calorific);
      if(!Number.isFinite(coalHv)||coalHv<=0||!Number.isFinite(bioHv)||bioHv<=0)return {ok:false,message:'Coal/Bio 발열량을 확인해 주세요.'};
      const bioDelta=Number(raw.bio.quantity)-finalBio,coalDelta=bioDelta*bioHv/coalHv,finalCoal=Number(raw.coal.quantity)+coalDelta;
      if(!Number.isFinite(finalCoal)||finalCoal<0)return {ok:false,message:'조정 후 Coal 사용량이 0 미만이 됩니다.'};
      const unchangedAuto=meta.mode==='max_auto'&&finalBio===raw.bio.quantity;
      u.bio.quantity=unchangedAuto?raw.bio.quantity:round(finalBio,6);u.coal.quantity=unchangedAuto?raw.coal.quantity:round(finalCoal,6);deltas[unit]={bioDelta,coalDelta};
      if(!recalcUnit(u,s,hours))return {ok:false,message:'조정 후 열량/혼소율을 계산하지 못했습니다.'};
    }
    recalcCombined(result);
    result.adjustment={mode:meta.mode||'manual_final',fromUnit:meta.fromUnit||null,bioTransferTons:round(meta.bioTransferTons||0,3),maxBioTpd:finite(meta.maxBioTpd)?meta.maxBioTpd:null,periodCapTons:finite(meta.periodCapTons)?meta.periodCapTons:null,excludedBioTons:round(Math.max(0,b1+b2-f1-f2),3),deltas,applied:true};
    return {ok:true,result,adjustment:result.adjustment};
  }
  function manualTransfer(base,settings,fromUnit,tons){const t=Number(tons),dir=Number(fromUnit)===2?2:1,b1=base?.units?.unit1?.bio?.quantity,b2=base?.units?.unit2?.bio?.quantity;if(!Number.isFinite(t)||t<=0)return {ok:false,message:'Bio 이동량을 0보다 크게 입력해 주세요.'};if(![b1,b2].every(Number.isFinite))return {ok:false,message:'먼저 기간 계산을 완료해 주세요.'};const source=dir===1?b1:b2;if(t>source+1e-9)return {ok:false,message:`${dir}호기 Bio 사용량보다 많이 이동할 수 없습니다.`};return adjustFinal(base,settings,dir===1?b1-t:b1+t,dir===1?b2+t:b2-t,{mode:'manual_transfer',fromUnit:dir,bioTransferTons:t});}
  // COFIRING_TABLE_EDIT_ENGINE_V1: quantities are authoritative; ratios are derived.
  const TABLE_MAX_TONS=1000000;
  const tableValues=result=>({
    finalCoalUnit1:result?.units?.unit1?.coal?.quantity,
    finalCoalUnit2:result?.units?.unit2?.coal?.quantity,
    finalBioUnit1:result?.units?.unit1?.bio?.quantity,
    finalBioUnit2:result?.units?.unit2?.bio?.quantity
  });
  // COFIRING_BIO_OVER_CONFIRM_V1 (사용자 12-21 03:40 '361.4톤으로 맞추고 싶은데 — 변경하시겠습니까? 예/아니오'):
  // 수치 수정 표만, 예를 누른 경우(options.allowBioIncrease)에만 최종 Bio 합계가 실제 Bio 합계를 넘을 수 있다.
  // 넘긴 결과는 adjustment.bioIncreaseConfirmed=true · addedBioTons(넘긴 양)로 남고, 저장·다시 읽기·마감 검증도 그 표시로만 허용한다.
  function adjustTable(base,settings,values,options={}){
    if(!base?.units?.unit1||!base?.units?.unit2)return {ok:false,message:'먼저 기간 계산을 완료해 주세요.'};
    if(!UNITS.every(unit=>['coal','bio','organic','manure'].every(fuel=>finite(base.units[unit]?.[fuel]?.quantity)&&base.units[unit][fuel].quantity>=0)))return {ok:false,message:'누락된 연료 사용량이 있습니다. 조회 결과와 입력값을 확인해 주세요.'};
    const fields=['finalCoalUnit1','finalCoalUnit2','finalBioUnit1','finalBioUnit2'];
    if(!values||!fields.every(key=>finite(values[key])&&values[key]>=0&&values[key]<=TABLE_MAX_TONS))return {ok:false,message:'Coal/Bio 사용량을 0 이상 1,000,000 t 이하의 숫자로 확인해 주세요.'};
    if(!UNITS.every(unit=>['coal','bio','organic','manure'].every(fuel=>{const hv=Number(settings?.[unit]?.[fuel]?.calorific);return Number.isFinite(hv)&&hv>0;})))return {ok:false,message:'연료별 발열량을 0보다 큰 값으로 확인해 주세요.'};
    const finals=Object.fromEntries(fields.map(key=>[key,round(values[key],6)]));
    const originalBio=base.units.unit1.bio.quantity+base.units.unit2.bio.quantity;
    const finalBio=finals.finalBioUnit1+finals.finalBioUnit2;
    const overActual=finalBio>originalBio+0.011+1e-9;
    if(overActual&&options?.allowBioIncrease!==true)return {ok:false,code:'BIO_OVER_ACTUAL',message:'최종 Bio 합계는 실제 Bio 사용량 합계를 초과할 수 없습니다.',originalBio,finalBio};
    const result=clone(base),hours=Number(result.period?.durationHours)||0,deltas={};
    for(const [unit,index] of [['unit1',1],['unit2',2]]){
      const value=result.units[unit],raw=base.units[unit];
      value.coal.quantity=finals['finalCoalUnit'+index];
      value.bio.quantity=finals['finalBioUnit'+index];
      deltas[unit]={bioDelta:raw.bio.quantity-value.bio.quantity,coalDelta:value.coal.quantity-raw.coal.quantity};
      if(!recalcUnit(value,settings[unit],hours))return {ok:false,message:'수정한 사용량의 열량과 혼소율을 계산하지 못했습니다.'};
      if(!['coal','bio','organic','manure','total'].every(fuel=>finite(value.heats[fuel])))return {ok:false,message:'계산 가능한 사용량과 발열량 범위를 확인해 주세요.'};
    }
    recalcCombined(result);
    result.adjustment={mode:'manual_table',fromUnit:null,bioTransferTons:0,maxBioTpd:null,periodCapTons:null,
      excludedBioTons:round(Math.max(0,originalBio-finalBio),3),...(overActual?{bioIncreaseConfirmed:true,addedBioTons:round(finalBio-originalBio,3)}:{}),deltas,applied:true};
    return {ok:true,result,adjustment:result.adjustment};
  }
  // 이미 예를 누른(실제보다 많은) 값은 그대로 다시 계산되고, Bio를 더 늘릴 때만 다시 options.allowBioIncrease가 필요하다.
  function editTableValue(base,settings,currentResult,unit,key,value,options={}){
    const labels={bioRatio:'바이오 혼소율',organicRatio:'유기성 및 축분 혼소율',totalRatio:'종합 혼소율'};
    if(!UNITS.includes(unit)||!['coal','bio',...Object.keys(labels)].includes(key))return {ok:false,message:'수정할 호기와 항목을 확인해 주세요.'};
    if(!finite(value)||value<0||(key==='coal'||key==='bio'?value>TABLE_MAX_TONS:value>100))return {ok:false,message:key==='coal'||key==='bio'?'사용량을 0 이상 1,000,000 t 이하로 입력해 주세요.':'혼소율을 0 이상 100% 이하로 입력해 주세요.'};
    const allowCurrent=currentResult?.adjustment?.bioIncreaseConfirmed===true;
    const current=adjustTable(base,settings,tableValues(currentResult),{allowBioIncrease:allowCurrent});
    if(!current.ok)return current;
    const values=tableValues(current.result),number=unit==='unit1'?1:2,currentBio=values.finalBioUnit1+values.finalBioUnit2;
    const one=current.result.units[unit],cals=settings[unit];
    const coalHv=Number(cals.coal.calorific),bioHv=Number(cals.bio.calorific);
    if(key==='coal')values['finalCoalUnit'+number]=value;
    else if(key==='bio'){
      const coal=one.coal.quantity+(one.bio.quantity-value)*bioHv/coalHv;
      if(!Number.isFinite(coal)||coal < -1e-9)return {ok:false,message:'Bio 사용량을 조정하면 Coal이 0 미만이 됩니다. Bio 사용량을 낮춰 주세요.'};
      values['finalBioUnit'+number]=value;
      values['finalCoalUnit'+number]=Math.max(0,coal);
    }else{
      if(!(one.heats.total>0))return {ok:false,message:'총 투입열량이 0이어서 혼소율을 수정할 수 없습니다. 연료 사용량을 먼저 입력해 주세요.'};
      const organicHeat=one.heats.organic+one.heats.manure+(one.heats.forest||0),nonCoalHeat=one.heats.bio+organicHeat;
      const numerator=key==='bioRatio'?one.heats.bio:key==='organicRatio'?organicHeat:nonCoalHeat;
      if(numerator===0){
        if(value!==0)return {ok:false,message:'해당 연료 사용량이 0이므로 0%만 가능합니다. 연료 사용량을 먼저 확인해 주세요.'};
        return current;
      }
      if(value===0)return {ok:false,message:'해당 연료 사용량이 있어 0%로 맞출 수 없습니다. 0보다 큰 혼소율을 입력해 주세요.'};
      const totalHeat=numerator/(value/100),coalHeat=totalHeat-nonCoalHeat;
      const tolerance=1e-9+Number.EPSILON*Math.max(1,totalHeat,nonCoalHeat)*16;
      if(!Number.isFinite(totalHeat)||!Number.isFinite(coalHeat))return {ok:false,message:'입력한 혼소율을 계산할 수 없습니다. 목표 혼소율을 확인해 주세요.'};
      if(coalHeat < -tolerance)return {ok:false,message:`${labels[key]}은 현재 연료 사용량에서 최대 ${fmt(numerator/nonCoalHeat*100)}%까지 가능합니다. 목표 혼소율을 낮춰 주세요.`};
      values['finalCoalUnit'+number]=Math.max(0,coalHeat)*1000/coalHv;
    }
    const nextBio=values.finalBioUnit1+values.finalBioUnit2;
    return adjustTable(base,settings,values,{allowBioIncrease:options?.allowBioIncrease===true||(allowCurrent&&nextBio<=currentBio+1e-9)});
  }
  function resolveAdjustment(base,settings,saved){
    if(!saved||typeof saved!=='object')return {ok:false,message:'저장된 혼소 조정값을 확인해 주세요.'};
    const meta=saved.meta||saved;
    if(meta.mode==='manual_table')return adjustTable(base,settings,saved,{allowBioIncrease:meta.bioIncreaseConfirmed===true});
    if(meta.mode&&!['manual_transfer','max_auto','manual_final'].includes(meta.mode))return {ok:false,message:'저장된 혼소 조정 방식을 확인해 주세요.'};
    if(meta.mode==='max_auto')return replayAutoMax(base,settings,meta.maxBioTpd,saved.finalBioUnit1,saved.finalBioUnit2);
    return adjustFinal(base,settings,saved.finalBioUnit1,saved.finalBioUnit2,meta);
  }
  // COFIRING_MAX_TARGET_BAND_V1: choose once for a preview; replay stored finals.
  const MAX_TARGET_BAND_TPD=0.10;
  function maxAutoInputs(base,maxTpd){
    const hours=Number(base?.period?.durationHours),cap=periodCap(maxTpd,hours),b1=base?.units?.unit1?.bio?.quantity,b2=base?.units?.unit2?.bio?.quantity;if(!Number.isFinite(cap)||cap<=0)return {ok:false,message:'호기당 Bio 최대량(t/d)을 확인해 주세요.'};if(![b1,b2].every(Number.isFinite))return {ok:false,message:'먼저 기간 계산을 완료해 주세요.'};
    if(b1<=cap&&b2<=cap)return {ok:false,message:`현재 1·2호기 Bio 사용량이 ${hours<=24?'일일':'선택기간 환산'} 최대 ${fmt(cap,2)} t 이하이므로 조정하지 않습니다.`};
    return {ok:true,hours,cap,b1,b2};
  }
  function maxAutoAtCaps(base,settings,maxTpd,input,target1,target2){
    const {cap,b1,b2}=input;
    let f1=b1<=cap?b1:Math.min(b1,target1),f2=b2<=cap?b2:Math.min(b2,target2),ex1=Math.max(0,b1-f1),ex2=Math.max(0,b2-f2),c1=Math.max(0,target1-f1),c2=Math.max(0,target2-f2);
    const move12=Math.min(ex1,c2);f2+=move12;ex1-=move12;c2-=move12;
    const move21=Math.min(ex2,c1);f1+=move21;ex2-=move21;c1-=move21;
    return adjustFinal(base,settings,f1,f2,{mode:'max_auto',maxBioTpd:Number(maxTpd),periodCapTons:cap,fromUnit:move12>0?1:move21>0?2:null,bioTransferTons:move12+move21,excludedBioTons:ex1+ex2});
  }
  function autoMax(base,settings,maxTpd,random=Math.random){
    const input=maxAutoInputs(base,maxTpd);if(!input.ok)return input;
    const max=Number(maxTpd),low=Math.max(0,max-MAX_TARGET_BAND_TPD);
    // Integer hundredths include both endpoints without rounding above the limit.
    const first=Math.ceil(low*100-1e-8),last=Math.floor(max*100+1e-8);
    const pick=()=>{const r=random();return finite(r)&&r>=0&&r<1?(first+Math.floor(r*(last-first+1)))/100:null;};
    const one=pick(),two=pick();
    if(!finite(one)||!finite(two))return {ok:false,message:'자동 조정 목표를 만들지 못했습니다. 다시 실행해 주세요.'};
    const toPeriod=value=>value===0?0:Math.min(input.cap,periodCap(value,input.hours));
    return maxAutoAtCaps(base,settings,maxTpd,input,toPeriod(one),toPeriod(two));
  }
  function replayAutoMax(base,settings,maxTpd,finalOne,finalTwo){
    const input=maxAutoInputs(base,maxTpd);if(!input.ok)return input;
    const lowerTpd=Math.max(0,Number(maxTpd)-MAX_TARGET_BAND_TPD);
    const lower=lowerTpd===0?0:periodCap(lowerTpd,input.hours),tolerance=0.000001;
    if(![finalOne,finalTwo].every(v=>finite(v)&&v>=0&&v<=input.cap+tolerance))return {ok:false,message:'저장된 최대혼소 조정값이 최대량 범위를 벗어났습니다.'};
    // A capped unit retains its selected target; a recipient below the band
    // retains all available transferred Bio. No new random draw on save/read.
    const target=value=>value>=lower-tolerance?Math.min(value,input.cap):input.cap;
    const replay=maxAutoAtCaps(base,settings,maxTpd,input,target(finalOne),target(finalTwo));
    if(!replay.ok)return replay;
    if(Math.abs(replay.result.units.unit1.bio.quantity-finalOne)>tolerance||Math.abs(replay.result.units.unit2.bio.quantity-finalTwo)>tolerance)return {ok:false,message:'저장된 최대혼소 조정값의 목표 범위 또는 호기 간 이동량이 올바르지 않습니다.'};
    return replay;
  }
  function storageKey(spec){return STORAGE_PREFIX+encodeURIComponent(`${spec.startLocal}|${spec.endLocal}`);}
  function readStored(spec,base){try{const raw=root.localStorage?.getItem(storageKey(spec));if(!raw)return null;const data=JSON.parse(raw);if(data.fingerprint!==fingerprint(base,spec))return null;return data;}catch(_){return null;}}
  function saveStored(spec,base,adjustment){
    try{
      const key=storageKey(spec),value={fingerprint:fingerprint(base,spec),finalBioUnit1:adjustment.result.units.unit1.bio.quantity,finalBioUnit2:adjustment.result.units.unit2.bio.quantity,meta:adjustment.adjustment};
      if(adjustment.adjustment.mode==='manual_table'){
        value.finalCoalUnit1=adjustment.result.units.unit1.coal.quantity;
        value.finalCoalUnit2=adjustment.result.units.unit2.coal.quantity;
      }
      let previous=null;try{previous=JSON.parse(root.localStorage?.getItem(key)||'null');}catch(_){}
      if(previous){const {at,...stable}=previous;if(JSON.stringify(stable)===JSON.stringify(value))return;}
      // Identical server rereads must not cause an endless cross-tab storage loop.
      root.localStorage?.setItem(key,JSON.stringify({...value,at:new Date().toISOString()}));
    }catch(_){}
  }
  function clearStored(spec){try{root.localStorage?.removeItem(storageKey(spec));}catch(_){} }
  function storedMax(){try{const n=Number(root.localStorage?.getItem(MAX_SETTING_KEY));return Number.isFinite(n)&&n>0?n:DEFAULT_MAX_TPD;}catch(_){return DEFAULT_MAX_TPD;}}
  const API='/api/cofiring-period-adjustments';
  const requestId=()=>typeof root.crypto?.randomUUID==='function'?root.crypto.randomUUID():('00000000-0000-4000-8000-'+String(Date.now()).padStart(12,'0').slice(-12));
  async function loadBundle(spec,getHeaders){
    const ctrl=typeof root.AbortController==='function'?new root.AbortController():null;
    const timer=root.setTimeout?.(()=>ctrl?.abort(),10000);
    try{const q=new URLSearchParams({start:spec.startLocal,end:spec.endLocal}),r=await root.fetch(API+'?'+q.toString(),{headers:getHeaders?.()||{},cache:'no-store',credentials:'same-origin',...(ctrl?{signal:ctrl.signal}:{})}),p=await r.json();if(!r.ok||p?.ok!==true)throw new Error(p?.message||'조회 실패');if(p.start!==spec.startLocal||p.end!==spec.endLocal||!Number.isSafeInteger(p.revision)||p.revision<0)throw new Error('공용 혼소조정 조회 기간·버전이 다릅니다.');return {loaded:true,adjustment:p.adjustment||null,revision:Number(p.revision)||0,setting:{maxBioTpd:Number(p.setting?.maxBioTpd)||storedMax()}};}catch(e){return {loaded:false,error:e.name==='AbortError'?'저장 상태 확인 시간이 초과됐습니다. 창을 닫고 다시 시도해 주세요.':e.message,adjustment:null,revision:0,setting:{maxBioTpd:storedMax()}};}finally{root.clearTimeout?.(timer);}
  }
  async function saveSharedMax(value,getHeaders){const n=Number(value);if(!Number.isFinite(n)||n<=0||n>2000)throw new Error('호기당 Bio 최대량을 확인해 주세요.');try{root.localStorage?.setItem(MAX_SETTING_KEY,String(n));}catch(_){}try{const r=await root.fetch(API,{method:'POST',headers:{...(getHeaders?.()||{}),'Content-Type':'application/json','X-ShiftLog-Client':'desktop'},cache:'no-store',credentials:'same-origin',body:JSON.stringify({action:'save_setting',maxBioTpd:n})}),p=await r.json();if(!r.ok||p?.ok!==true)throw new Error(p?.message||'설정 저장 실패');return {shared:true,value:Number(p?.setting?.maxBioTpd)||n};}catch(_){return {shared:false,value:n};}}
  async function saveServerAdjustment(spec,adjustment,expectedRevision,getHeaders){const body={action:'save',start:spec.startLocal,end:spec.endLocal,adjustment:{mode:adjustment.adjustment.mode,fromUnit:adjustment.adjustment.fromUnit,bioTransferTons:adjustment.adjustment.bioTransferTons,finalBioUnit1:adjustment.result.units.unit1.bio.quantity,finalBioUnit2:adjustment.result.units.unit2.bio.quantity,...(adjustment.adjustment.mode==='manual_table'?{finalCoalUnit1:adjustment.result.units.unit1.coal.quantity,finalCoalUnit2:adjustment.result.units.unit2.coal.quantity,...(adjustment.adjustment.bioIncreaseConfirmed===true?{bioIncreaseConfirmed:true}:{})}:{}),maxBioTpd:adjustment.adjustment.maxBioTpd,excludedBioTons:adjustment.adjustment.excludedBioTons,note:''},expectedRevision,requestId:requestId()};const r=await root.fetch(API,{method:'POST',headers:{...(getHeaders?.()||{}),'Content-Type':'application/json','X-ShiftLog-Client':'desktop'},cache:'no-store',credentials:'same-origin',body:JSON.stringify(body)}),p=await r.json();if(!r.ok||p?.ok!==true)throw new Error(p?.message||'혼소 조정 저장 실패');return p;}
  async function clearServerAdjustment(spec,expectedRevision,getHeaders){const r=await root.fetch(API,{method:'POST',headers:{...(getHeaders?.()||{}),'Content-Type':'application/json','X-ShiftLog-Client':'desktop'},cache:'no-store',credentials:'same-origin',body:JSON.stringify({action:'clear',start:spec.startLocal,end:spec.endLocal,expectedRevision,requestId:requestId()})}),p=await r.json();if(!r.ok||p?.ok!==true)throw new Error(p?.message||'혼소 조정 원복 저장 실패');return p;}
  function resolveStored(base,settings,spec){const saved=readStored(spec,base);if(!saved)return null;const r=resolveAdjustment(base,settings,saved);return r.ok?r:null;}
  // COFIRING_SERVER_ADJUSTMENT_RESOLVER_V2
  async function resolveServer(base,settings,spec,getHeaders,isCurrent=()=>true){
    const bundle=await loadBundle(spec,getHeaders);
    if(!isCurrent())return {loaded:false,stale:true};
    if(!bundle.loaded)return bundle;
    if(!bundle.adjustment){
      clearStored(spec);
      return {loaded:true,adjusted:false,result:base,revision:bundle.revision};
    }
    const saved=bundle.adjustment;
    const resolved=resolveAdjustment(base,settings,saved);
    if(!resolved?.ok)return {loaded:false,error:resolved?.message||'공용 혼소조정값을 원본에 적용하지 못했습니다.'};
    if(!isCurrent())return {loaded:false,stale:true};
    saveStored(spec,base,resolved);
    return {loaded:true,adjusted:true,result:resolved.result,revision:bundle.revision};
  }
  // COFIRING_TOTAL_HEAT_BASIS_V2_R3: adjustment preview displays Bio / total fuel heat.
  function ratioBio(unit){const direct=unit?.fuelRatios?.bio??unit?.ratios?.bio;if(finite(direct))return direct;const b=unit?.heats?.bio,t=unit?.heats?.total;return finite(b)&&finite(t)&&t>0?b/t*100:null;}
  // COFIRING_ADJUSTMENT_READABILITY_V15: one inline notice owned by this editor.
  let tableComparisonSequence=0;
  function tableEditHtml(){
    const fields=[['coal','Coal 사용량'],['bio','Bio 사용량'],['bioRatio','바이오 혼소율'],['organicRatio','유기성 및 축분 혼소율'],['totalRatio','종합 혼소율']];
    const comparisonPrefix='cfv56-edit-comparison-'+(++tableComparisonSequence);
    return `<div class="cfv56-final-edit cfv56-table-editor" data-cfv56-final-edit hidden><p class="cfv56-table-edit-help">Coal 변경 시 혼소율 재계산 · Bio 변경 시 Coal 열량 보정 · 혼소율 변경 시 Coal 역산</p><div class="cfv56-edit-scroll"><table class="cfv56-edit-table"><thead><tr><th>호기</th><th>Coal (t)</th><th>Bio (t)</th><th>바이오 혼소율 (%)</th><th>유기성·축분 (%)</th><th>종합 혼소율 (%)</th></tr></thead><tbody>${UNITS.map((unit,i)=>`<tr><th>${i+1}호기</th>${fields.map(([key,label])=>{const id=comparisonPrefix+'-'+unit+'-'+key;return `<td data-label="${label}"><input type="number" min="0" max="${key==='coal'||key==='bio'?1000000:100}" step="0.01" inputmode="decimal" data-cfv56-table-unit="${unit}" data-cfv56-table-field="${key}" ${key==='bio'?`data-cfv56-final${i+1}`:''} aria-label="${i+1}호기 ${label}" aria-describedby="${id}"><div class="cfv56-edit-comparison" id="${id}" data-cfv56-edit-comparison data-cfv56-table-unit="${unit}" data-cfv56-table-key="${key}"><div class="cfv56-metric-base">원본 —</div><div class="cfv56-metric-delta is-zero">—</div></div></td>`;}).join('')}</tr>`).join('')}</tbody></table></div><div class="cfv56-table-edit-actions"><button type="button" data-cfv56-cancel-edit>수정 취소</button><button type="button" data-cfv56-preview-final>수정값 미리보기</button></div></div>`;
  }
  // COFIRING_ADJUSTMENT_PREVIEW_DESIGN_V1: one compact control deck and a clear comparison table.
  let dialogSequence=0;
  function zeroUsageHtml(result){
    return UNITS.map((unit,index)=>{
      const fuels=[['bio','Bio'],['coal','Coal'],['organic','유기성']].filter(([fuel])=>{
        const value=result?.units?.[unit]?.[fuel];
        return value?.quantity===0&&value.complete!==false&&!(fuel==='organic'&&result?.organicUsage?.provisionalZero===true);
      });
      return fuels.length?`<div class="cfv56-zero-row"><strong>${index+1}호기</strong><span>${fuels.map(([,label])=>`${label} 사용량 0톤 입니다.`).join(' · ')}</span></div>`:'';
    }).join('');
  }
  function modalHtml(){
    const prefix='cfv56-control-'+(++dialogSequence);
    return `<div class="cfv56-adjust-modal cfv56-design-v15 cfv56-table-edit-v1 cfv56-preview-design-v1" data-cfv56-adjust-modal hidden aria-hidden="true">
      <div class="cfv56-adjust-dialog" role="dialog" aria-modal="true" aria-label="혼소 조정">
        <header><div><h3>혼소 조정</h3><p>조정 전후의 사용량과 혼소율을 확인하세요.</p></div><div class="cfv56-header-actions"><button type="button" class="cfv56-calorific-button" data-cfv56-calorific title="발열량 확인 및 수정">발열량 설정</button><button type="button" data-cfv56-close aria-label="닫기">×</button></div></header>
        <div class="cfv56-adjust-body">
          <section class="cfv56-period-inline cfv56-top-card-period"><span class="cfv56-period-label">선택 기간</span><span class="cfv56-inline-year" data-cfv56-year>2026년</span><strong data-cfv56-period>—</strong></section>
          <div class="cfv56-control-deck">
            <div class="cfv56-control-tabs" role="tablist" aria-label="조정 방법"><button type="button" id="${prefix}-auto-tab" role="tab" aria-selected="true" aria-controls="${prefix}-auto-panel" data-cfv56-tab="auto">최대혼소 조정</button><button type="button" id="${prefix}-manual-tab" role="tab" aria-selected="false" aria-controls="${prefix}-manual-panel" data-cfv56-tab="manual">Bio 사용량 이동</button></div>
            <section class="cfv56-control-panel" id="${prefix}-auto-panel" role="tabpanel" aria-labelledby="${prefix}-auto-tab" data-cfv56-panel="auto">
              <section class="cfv56-top-card-cap"><div class="cfv56-top-card-label"><label for="${prefix}-max">호기당 Bio 최대량</label></div><div class="cfv56-cap-group"><input id="${prefix}-max" data-cfv56-max type="number" min="0.01" max="2000" step="0.01"><span class="cfv56-unit">t/d</span><button type="button" data-cfv56-save-max>설정 저장</button></div></section>
              <section class="cfv56-auto cfv56-auto-card"><p class="cfv56-cap-note" data-cfv56-cap>—</p><p class="cfv56-auto-copy-line">호기별 Bio 최대량 초과 시 조정</p><button type="button" data-cfv56-auto><svg class="cfv56-adjust-action-icon" xmlns="http://www.w3.org/2000/svg" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M21 4h-7M10 4H3M21 12h-9M8 12H3M21 20h-5M12 20H3M14 2v4M8 10v4M16 18v4"/></svg><span>최대 혼소 조정</span></button></section>
            </section>
            <section class="cfv56-control-panel" id="${prefix}-manual-panel" role="tabpanel" aria-labelledby="${prefix}-manual-tab" data-cfv56-panel="manual" hidden>
              <section class="cfv56-manual-card"><div class="cfv56-section-head"><div><h4>Bio 이동 방향</h4><p>호기 간 Bio 배분 조정</p></div></div><div class="cfv56-dir"><button type="button" class="is-selected" aria-pressed="true" data-cfv56-dir="1">1호기 → 2호기</button><button type="button" aria-pressed="false" data-cfv56-dir="2">2호기 → 1호기</button></div><label class="cfv56-transfer"><span class="cfv56-field-label">이동량</span><input data-cfv56-transfer aria-label="Bio 이동량" type="number" min="0" step="0.01" placeholder="0.0"><span>t</span><button type="button" data-cfv56-preview-transfer>미리보기</button><button type="button" class="cfv56-transfer-cancel" data-cfv56-cancel-transfer>초기화</button></label></section>
            </section>
          </div>
          <p class="cfv56-adjust-msg" data-cfv56-msg role="status" aria-live="polite" hidden></p>
          <section class="cfv56-section cfv56-result-section">
            <div class="cfv56-final-head"><div><h4><span data-cfv56-result-title>현재 계산값</span><span class="cfv56-preview-badge" data-cfv56-preview-badge hidden>미리보기</span></h4><p>현재 계산된 원본 수치입니다.</p></div><button type="button" data-cfv56-edit aria-pressed="false">직접 수정</button></div>
            <div class="cfv56-final-scroll" data-cfv56-readonly><table aria-label="호기별 혼소 조정 결과"><thead><tr><th scope="col">호기</th><th scope="col">Coal (t)</th><th scope="col">Bio (t)</th><th scope="col">바이오 혼소율</th><th scope="col">유기성 및 축분 혼소율</th><th scope="col">종합 혼소율</th></tr></thead><tbody data-cfv56-final></tbody></table></div>
            ${tableEditHtml()}
            <div class="cfv56-table-legend"><span><span class="cfv56-legend-up">↑ 증가</span><span class="cfv56-legend-down">↓ 감소</span><span>— 변동 없음</span></span><span>단위: t, % · %p = 퍼센트포인트</span></div>
            <div class="cfv56-zero-notices" data-cfv56-zero-notices role="note" aria-label="원본 연료 사용량 0톤 안내" hidden></div>
            <p class="cfv56-result-note" data-cfv56-result-note>조정 전 원본 수치입니다. 이동 또는 자동 조정으로 미리보기를 만드세요.</p>
            <p class="cfv56-coal-review-notice" data-cfv56-coal-review-notice role="note" hidden><span aria-hidden="true">ⓘ</span> 최대혼소 조정 후 1·2호기 석탄 사용량을 확인해 주세요.</p>
            <details class="cfv56-calculation"><summary>계산 기준</summary><p class="cfv56-formula">※ Bio 변경 시 Coal 보정량 = (변경 전 Bio − 변경 후 Bio) × Bio 발열량 ÷ Coal 발열량</p><p class="cfv56-formula">※ 혼소율은 전체 투입열량 기준입니다.</p></details>
          </section>
        </div>
        <footer><button type="button" data-cfv56-reset>원본으로</button><span class="cfv56-footer-hint" data-cfv56-footer-hint>아직 적용되지 않았습니다.</span><button type="button" data-cfv56-cancel>취소</button><button type="button" class="primary" data-cfv56-apply>조정값 적용</button></footer>
      </div>
      <div class="cfv56-zero-bio-confirm" data-cfv56-zero-confirm hidden>
        <div class="cfv56-zero-bio-confirm-card" role="alertdialog" aria-modal="true" aria-labelledby="${prefix}-zero-bio-confirm-title" aria-describedby="${prefix}-zero-bio-confirm-message">
          <div class="cfv56-zero-bio-confirm-icon" aria-hidden="true">!</div>
          <h4 id="${prefix}-zero-bio-confirm-title">혼소 조정 확인</h4>
          <p id="${prefix}-zero-bio-confirm-message" data-cfv56-zero-confirm-message>2호기 사용량이 없습니다. 그래도 조정하시겠습니까?</p>
          <p class="cfv56-zero-bio-confirm-note">원본 Bio 사용량이 0톤입니다. 확인 후 조정한 값은 실측값이 아닌 연료 배분 계산값입니다.</p>
          <div class="cfv56-zero-bio-confirm-actions"><button type="button" data-cfv56-zero-no>아니오</button><button type="button" class="is-primary" data-cfv56-zero-yes>예</button></div>
        </div>
      </div>
      <div class="cfv56-zero-bio-confirm cfv56-bio-over-confirm" data-cfv56-over-confirm hidden>
        <div class="cfv56-zero-bio-confirm-card" role="alertdialog" aria-modal="true" aria-labelledby="${prefix}-bio-over-title" aria-describedby="${prefix}-bio-over-message">
          <div class="cfv56-zero-bio-confirm-icon" aria-hidden="true">!</div>
          <h4 id="${prefix}-bio-over-title">Bio 사용량 확인</h4>
          <p id="${prefix}-bio-over-message" class="cfv56-bio-over-message" data-cfv56-over-confirm-message>최종 Bio 합계가 실제 Bio 사용량 합계보다 많습니다. 변경하시겠습니까?</p>
          <p class="cfv56-zero-bio-confirm-note cfv56-bio-over-note" data-cfv56-over-confirm-note></p>
          <div class="cfv56-zero-bio-confirm-actions"><button type="button" data-cfv56-over-no>아니오</button><button type="button" class="is-primary" data-cfv56-over-yes>예</button></div>
        </div>
      </div>
    </div>`;
  }
  // COFIRING_ADJUSTMENT_MANUAL_AUTO_COMPACT_V8
  // COFIRING_ADJUSTMENT_AUTOCARD_ROLLBACK_V9
  function create(options){
    const container=options.container;if(!container)return null;
    const wrap=root.document.createElement('div');wrap.innerHTML=modalHtml();const modal=wrap.firstElementChild;root.document.body.appendChild(modal);
    let serverRevision=0,direction=1,preview=null,manualPreviewActive=false,base=null,settings=null,spec=null,epoch=0,ready=false,busy=false,disposed=false,returnFocus=null,contextSignature='';
    // COFIRING_APPLIED_PREVIEW_V1: 저장되어 지금 적용 중인 조정(appliedPreview)과 새로 만든 미리보기를 구분한다.
    let appliedPreview=null;
    const showingApplied=()=>Boolean(preview?.ok)&&preview===appliedPreview;
    const q=s=>modal.querySelector(s),msg=(text,bad=false)=>{const e=q('[data-cfv56-msg]');e.textContent=text||'';e.dataset.bad=bad?'1':'0';e.hidden=!text;};
    // COFIRING_ZERO_BIO_CONFIRM_V1: one explicit Yes/No gate for zero-source-Bio actions.
    const zeroConfirm=q('[data-cfv56-zero-confirm]'),mainDialog=q('.cfv56-adjust-dialog');
    let zeroConfirmAction=null,zeroConfirmReturnFocus=null;
    function dismissZeroConfirm(accepted=false){
      if(zeroConfirm.hidden)return;
      const callback=accepted?zeroConfirmAction:null,focusTarget=zeroConfirmReturnFocus;
      zeroConfirmAction=null;zeroConfirmReturnFocus=null;zeroConfirm.hidden=true;
      mainDialog.inert=false;mainDialog.removeAttribute('aria-hidden');
      if(!modal.hidden&&focusTarget?.isConnected)focusTarget.focus();
      if(callback&&validAction())callback();
    }
    function requireZeroBioConfirm(action,trigger){
      const zeroUnits=UNITS.filter(unit=>base?.units?.[unit]?.bio?.quantity===0);
      if(!zeroUnits.length){action();return;}
      if(!ready||busy||!zeroConfirm.hidden)return;
      const names=zeroUnits.map(unit=>unit==='unit1'?'1호기':'2호기');
      q('[data-cfv56-zero-confirm-message]').textContent=`${names.join('·')} 사용량이 없습니다. 그래도 조정하시겠습니까?`;
      zeroConfirmAction=action;zeroConfirmReturnFocus=trigger||root.document.activeElement;
      mainDialog.inert=true;mainDialog.setAttribute('aria-hidden','true');
      zeroConfirm.hidden=false;q('[data-cfv56-zero-no]').focus();
    }
    q('[data-cfv56-zero-no]').addEventListener('click',()=>dismissZeroConfirm(false));
    q('[data-cfv56-zero-yes]').addEventListener('click',()=>dismissZeroConfirm(true));
    // COFIRING_BIO_OVER_CONFIRM_V1: 실제 Bio 합계보다 많게 고치면 바꾸기 전에 예/아니오로 묻는다(아니오 = 입력 되돌림).
    const overConfirm=q('[data-cfv56-over-confirm]');
    let overConfirmYes=null,overConfirmNo=null,overConfirmReturnFocus=null;
    function dismissOverConfirm(accepted=false,silent=false){
      if(overConfirm.hidden)return;
      const callback=silent?null:accepted?overConfirmYes:overConfirmNo,focusTarget=overConfirmReturnFocus;
      overConfirmYes=null;overConfirmNo=null;overConfirmReturnFocus=null;overConfirm.hidden=true;
      mainDialog.inert=false;mainDialog.removeAttribute('aria-hidden');
      if(!silent&&!modal.hidden&&focusTarget?.isConnected)focusTarget.focus();
      if(callback&&validAction())callback();
    }
    function requireBioOverConfirm(candidate,yes,no,trigger){
      if(!ready||busy||!overConfirm.hidden||!zeroConfirm.hidden)return;
      const total=bioTotal(candidate),actual=bioTotal(base);
      q('[data-cfv56-over-confirm-message]').textContent=`최종 Bio 합계 ${fmt(total)}\u00a0t가 실제 Bio 사용량 합계 ${fmt(actual)}\u00a0t보다 ${fmt(round(total-actual,2))}\u00a0t 많습니다. 변경하시겠습니까?`;
      const lines=UNITS.filter(unit=>round(candidate.units[unit].bio.quantity,6)!==round(tableDraft.units[unit].bio.quantity,6)).map(unit=>{
        const before=tableDraft.units[unit],after=candidate.units[unit];
        return `${unit==='unit1'?'1':'2'}호기 Bio ${fmt(before.bio.quantity)} → ${fmt(after.bio.quantity)} t`+(round(after.coal.quantity,6)!==round(before.coal.quantity,6)?` · Coal ${fmt(before.coal.quantity)} → ${fmt(after.coal.quantity)} t`:'');
      });
      q('[data-cfv56-over-confirm-note]').textContent=[...lines,'예를 누르면 실측보다 많은 조정값으로 계산합니다. 아니오는 입력을 되돌립니다.'].join('\n');
      overConfirmYes=yes;overConfirmNo=no;overConfirmReturnFocus=trigger||root.document.activeElement;
      mainDialog.inert=true;mainDialog.setAttribute('aria-hidden','true');
      overConfirm.hidden=false;q('[data-cfv56-over-no]').focus();
    }
    q('[data-cfv56-over-no]').addEventListener('click',()=>dismissOverConfirm(false));
    q('[data-cfv56-over-yes]').addEventListener('click',()=>dismissOverConfirm(true));
    // Tabs change the visible controls only; calculation drafts and previews are retained.
    function selectAdjustmentTab(name,focus=false){
      if(busy||!['auto','manual'].includes(name))return;
      for(const tab of modal.querySelectorAll('[data-cfv56-tab]')){
        const selected=tab.dataset.cfv56Tab===name;
        tab.setAttribute('aria-selected',String(selected));
        if(selected&&focus)tab.focus();
      }
      for(const panel of modal.querySelectorAll('[data-cfv56-panel]'))panel.hidden=panel.dataset.cfv56Panel!==name;
    }
    function requestedTab(name,focus,trigger){
      if(!ready||busy)return;
      const manualEntry=name==='manual'&&q('[data-cfv56-tab="manual"]').getAttribute('aria-selected')!=='true';
      if(manualEntry)requireZeroBioConfirm(()=>selectAdjustmentTab('manual',focus),trigger);
      else selectAdjustmentTab(name,focus);
    }
    for(const tab of modal.querySelectorAll('[data-cfv56-tab]')){
      tab.addEventListener('click',()=>requestedTab(tab.dataset.cfv56Tab,false,tab));
      tab.addEventListener('keydown',event=>{
        if(!ready||busy||!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
        event.preventDefault();
        const target=event.key==='Home'?'auto':event.key==='End'?'manual':tab.dataset.cfv56Tab==='auto'?'manual':'auto';
        requestedTab(target,true,tab);
      });
    }
    const signature=ctx=>JSON.stringify([ctx?.spec,ctx?.settings,ctx?.result?.units]);
    const currentContext=()=>{try{return options.getContext?.()?.result===base&&signature(options.getContext?.())===contextSignature;}catch(_){return false;}};
    let tableEditing=false,tableDraft=null,tableBefore=null,tableCustom=false;
    const tablePending=new Map();
    const tableFields=Array.from(modal.querySelectorAll('[data-cfv56-table-field]'));
    const tableComparisons=Array.from(modal.querySelectorAll('[data-cfv56-edit-comparison]'));
    const tableMetric=(result,unit,key)=>{
      const u=result?.units?.[unit];
      return key==='coal'?u?.coal?.quantity:key==='bio'?u?.bio?.quantity:key==='bioRatio'?ratioBio(u):key==='organicRatio'?u?.fuelRatios?.organicGroup:u?.fuelRatios?.total;
    };
    const tableValues=result=>({finalCoalUnit1:result.units.unit1.coal.quantity,finalCoalUnit2:result.units.unit2.coal.quantity,finalBioUnit1:result.units.unit1.bio.quantity,finalBioUnit2:result.units.unit2.bio.quantity});
    const bioTotal=result=>result.units.unit1.bio.quantity+result.units.unit2.bio.quantity;
    // 실제 합계를 넘고, 지금 확정된 표보다 Bio를 더 늘린 수정만 묻는다(이미 예를 누른 값에서 줄이거나 Coal·혼소율만 고치면 묻지 않음).
    const needsBioOverConfirm=candidate=>bioTotal(candidate)>bioTotal(base)+0.011+1e-9&&bioTotal(candidate)>bioTotal(tableDraft)+1e-9;
    // COFIRING_EDIT_COMPARISON_V1: update labels without replacing input nodes.
    function renderTableComparisons(result,pending=false){
      for(const comparison of tableComparisons){
        const unit=comparison.dataset.cfv56TableUnit,key=comparison.dataset.cfv56TableKey;
        const original=tableMetric(base,unit,key),value=tableMetric(result,unit,key);
        const originalNode=comparison.querySelector('.cfv56-metric-base'),deltaNode=comparison.querySelector('.cfv56-metric-delta');
        if(originalNode)originalNode.textContent='원본 '+(key==='coal'||key==='bio'?fmt(original):pct(original));
        const pendingField=tablePending.get(unit+':'+key);
        const requested=pendingField?Number(pendingField.value):null;
        const differs=Boolean(!pending&&pendingField&&finite(requested)&&finite(value)&&round(requested,2)!==round(value,2));
        const ready=!pending&&!differs&&finite(original)&&finite(value),delta=ready?round(value-original,2):null;
        comparison.dataset.cfv56ComparisonState=ready?'ready':'pending';
        if(differs)comparison.setAttribute('title','다른 입력값과 함께 계산 중입니다. 미리보기에서 최종값을 확인해 주세요.');
        else comparison.removeAttribute('title');
        if(deltaNode){
          deltaNode.className='cfv56-metric-delta '+(!ready?'is-muted':delta>0?'is-pos':delta<0?'is-neg':'is-zero');
          deltaNode.textContent=!ready||delta===0?'—':`${delta>0?'▲ +':'▼ -'} ${fmt(Math.abs(delta))}${key==='coal'||key==='bio'?'':'%p'}`;
        }
      }
    }
    function fillTable(result){
      for(const field of tableFields){const value=tableMetric(result,field.dataset.cfv56TableUnit,field.dataset.cfv56TableField);field.value=finite(value)?String(round(value,2)):'';field.removeAttribute('aria-invalid');}
      renderTableComparisons(result);
    }
    function stopTableEdit(){tableEditing=false;tableDraft=null;tableBefore=null;tableCustom=false;tablePending.clear();}
    function calculateTableEdits(pending){
      if(!tableDraft)return {ok:false,message:'수정할 계산값을 확인해 주세요.'};
      for(const field of pending){const raw=String(field.value).trim(),n=Number(raw);if(raw===''||!Number.isFinite(n)||n<0)return {ok:false,message:'수정값을 0 이상의 숫자로 입력해 주세요.'};}
      let next=tableDraft;
      // Commit both Bio entries together, regardless of typing order.
      const bios=pending.filter(field=>field.dataset.cfv56TableField==='bio');
      if(bios.length){
        const values=tableValues(next);
        for(const field of bios){
          const unit=field.dataset.cfv56TableUnit,i=unit==='unit1'?1:2,n=Number(field.value),u=next.units[unit],cal=settings[unit];
          const explicitCoal=pending.find(other=>other.dataset.cfv56TableUnit===unit&&other.dataset.cfv56TableField==='coal');
          values['finalBioUnit'+i]=n;
          values['finalCoalUnit'+i]=explicitCoal?Number(explicitCoal.value):u.coal.quantity+(u.bio.quantity-n)*Number(cal.bio.calorific)/Number(cal.coal.calorific);
        }
        const r=adjustTable(base,settings,values,{allowBioIncrease:true});if(!r.ok)return r;next=r.result;
      }
      for(const field of pending){const key=field.dataset.cfv56TableField;if(key==='bio')continue;const r=editTableValue(base,settings,next,field.dataset.cfv56TableUnit,key,Number(field.value),{allowBioIncrease:true});if(!r.ok)return r;next=r.result;}
      return {ok:true,result:next};
    }
    function showTableCandidate(candidate){
      const shown=candidate.ok?candidate.result:tableDraft,pending=new Set(tablePending.values());
      // Preserve the active/pending text and caret. Other fields must agree with
      // the displayed candidate deltas, or revert to the committed draft.
      for(const field of tableFields){if(candidate.ok)field.removeAttribute('aria-invalid');if(pending.has(field))continue;const value=tableMetric(shown,field.dataset.cfv56TableUnit,field.dataset.cfv56TableField);field.value=finite(value)?String(round(value,2)):'';}
      renderTableComparisons(candidate.ok?candidate.result:null,!candidate.ok);
    }
    // ask=false(칸을 벗어날 때 change): 실제보다 많은 Bio는 확인 창을 띄우지 않고 입력을 그대로 둔다 — 바로 이어지는
    // [조정값 적용]·[수정값 미리보기] 누르기가 확인 창을 띄우고 예 다음 동작(저장·미리보기)까지 이어 가게(창을 먼저 뺏기지 않게)
    function commitTableDraft(afterConfirm,{ask=true}={}){
      if(!tableEditing||!tableDraft)return false;
      if(!overConfirm.hidden)return false;
      if(!tablePending.size)return true;
      const pending=Array.from(tablePending.values()),candidate=calculateTableEdits(pending);
      if(!candidate.ok){for(const field of pending)field.setAttribute('aria-invalid','true');showTableCandidate(candidate);msg(candidate.message,true);controls();return false;}
      const accept=()=>{
        tableCustom=tableCustom||pending.some(field=>field.dataset.cfv56TableField!=='bio');
        tableDraft=candidate.result;tablePending.clear();fillTable(tableDraft);
        const added=candidate.result.adjustment?.addedBioTons||0;
        msg(added>0?`실제 Bio 사용량보다 ${fmt(added)} t 많게 수정했습니다. [조정값 적용]을 누르면 저장합니다.`:'');controls();
      };
      if(needsBioOverConfirm(candidate.result)){
        if(!ask){msg(`실제 Bio 사용량보다 ${fmt(round(bioTotal(candidate.result)-bioTotal(base),2))} t 많습니다. [조정값 적용]이나 [수정값 미리보기]를 누르면 변경할지 묻습니다.`);return false;}
        requireBioOverConfirm(candidate.result,()=>{accept();afterConfirm?.();},()=>{tablePending.clear();fillTable(tableDraft);msg('Bio 수정을 취소했습니다. 실제 Bio 사용량 이하로 유지합니다.');controls();},pending.find(field=>field.dataset.cfv56TableField==='bio')||pending[0]);
        return false;
      }
      accept();return true;
    }
    // 확정된 수치 수정 표 → 조정 결과(Bio만 고쳤고 실제 이하이면 예전처럼 manual_final)
    function tableResult(){
      const values=tableValues(tableDraft),over=tableDraft.adjustment?.bioIncreaseConfirmed===true;
      return tableCustom||over?adjustTable(base,settings,values,{allowBioIncrease:over}):adjustFinal(base,settings,values.finalBioUnit1,values.finalBioUnit2,{mode:'manual_final'});
    }
    function cancelTableEdit(){if(!validAction())return;const before=tableBefore;stopTableEdit();preview=before;render(preview);msg('수치 수정을 취소했습니다.');}
    // COFIRING_ADJUSTMENT_CALORIFIC_LINK_V1
  // COFIRING_CALORIFIC_BUTTON_EMPHASIS_V2
    const calorificSavedHandler=()=>{
      if(disposed||modal.hidden)return;
      try{
        const ctx=options.getContext?.();
        if(!ctx?.settings||!ctx.result)return;
        // 계산 화면이 새 발열량으로 다시 계산한 원본을 기준으로 바꾼다(혼소율까지 새 값으로 비교).
        base=ctx.result;settings=ctx.settings;spec=ctx.spec;
        contextSignature=signature(ctx);
        preview=null;
        manualPreviewActive=false;
        q('[data-cfv56-transfer]').value='';
        stopTableEdit();
        render(null);
        msg('발열량 저장값을 동기화했습니다. 혼소 조정 미리보기를 다시 실행해 주세요.');
      }catch(e){
        msg(e?.message||'발열량 저장값을 혼소 조정창에 반영하지 못했습니다.',true);
      }
    };
    root.addEventListener?.('cofiring:calculation-settings-refreshed',calorificSavedHandler);
    function controls(){
      const hasPreview=Boolean(preview?.ok);
      const badge=q('[data-cfv56-preview-badge]');
      badge.hidden=!hasPreview||tableEditing;badge.textContent=showingApplied()?'적용 중':'미리보기';badge.classList?.toggle?.('is-applied',showingApplied());
      q('[data-cfv56-readonly]').hidden=tableEditing;
      q('[data-cfv56-final-edit]').hidden=!tableEditing;
      q('[data-cfv56-coal-review-notice]').hidden=tableEditing||!(hasPreview&&preview.adjustment?.mode==='max_auto');
      for(const e of modal.querySelectorAll('.cfv56-adjust-body input,.cfv56-adjust-body button,[data-cfv56-reset]'))e.disabled=!ready||busy;
      const zeroBioUnits=UNITS.filter(unit=>base?.units?.[unit]?.bio?.quantity===0);
      const zeroNames=zeroBioUnits.map(unit=>unit==='unit1'?'1호기':'2호기').join('·');
      const zeroNotice=zeroBioUnits.length?`${zeroNames} Bio 0톤 · 확인 후 조정 가능`:'';
      for(const e of modal.querySelectorAll('[data-cfv56-dir],[data-cfv56-transfer],[data-cfv56-preview-transfer],[data-cfv56-cancel-transfer]')){
        e.disabled=!ready||busy;e.title=zeroNotice;
      }
      for(const field of tableFields){field.disabled=!ready||busy;field.title=zeroNotice;}
      const manualCopy=q('.cfv56-manual-card .cfv56-section-head p');
      if(manualCopy)manualCopy.textContent=zeroNotice||'호기 간 Bio 배분 조정';
      const autoCopy=q('.cfv56-auto-copy-line');
      if(autoCopy)autoCopy.textContent=zeroBioUnits.length===2?'두 호기 Bio 0톤 · 조정할 사용량이 없습니다.':zeroNotice||'호기별 Bio 최대량 초과 시 조정';
      // COFIRING_TABLE_DIRECT_APPLY_V1 (사용자 12-21 04:33 '조정이 막혀있어'): 수치 수정 중에도 [조정값 적용]을 누를 수 있다
      // — 누르면 고친 값을 확정(실제 Bio보다 많으면 예/아니오)하고 그 결과를 바로 저장. 입력만으로는 저장하지 않는다.
      q('[data-cfv56-apply]').disabled=!ready||busy||(!tableEditing&&!preview?.ok);
      q('[data-cfv56-edit]').disabled=!ready||busy||tableEditing;
      q('[data-cfv56-edit]').textContent=tableEditing?'수정 중':'직접 수정';
      q('[data-cfv56-edit]').setAttribute('aria-pressed',String(tableEditing));
      const zeroNotices=q('[data-cfv56-zero-notices]'),zeroHtml=ready?zeroUsageHtml(base):'';
      zeroNotices.innerHTML=zeroHtml;zeroNotices.hidden=!zeroHtml;
      q('[data-cfv56-footer-hint]').textContent=tableEditing?'바로 적용하거나 미리보기로 확인하세요.':showingApplied()?'저장되어 적용 중인 조정값입니다.':hasPreview?'아직 적용되지 않았습니다.':'조정 전 원본 수치입니다.';
      if(tableEditing){q('[data-cfv56-result-title]').textContent='수치 수정';q('[data-cfv56-result-note]').hidden=true;}
      for(const sel of ['[data-cfv56-close]','[data-cfv56-cancel]'])q(sel).disabled=busy;
      const calorificButton=q('[data-cfv56-calorific]');
      if(calorificButton)calorificButton.disabled=!ready||busy;
      modal.setAttribute('aria-busy',(!ready||busy)?'true':'false');
    }
    // COFIRING_ADJUSTMENT_CLEAN_CURRENT_V6
    function render(r){const result=r?.result||base;if(!result)return;
      const hasPreview=Boolean(r?.ok);
      const signed=(value,p=2)=>{const n=Number(value);if(!Number.isFinite(n))return '—';const abs=Math.abs(n).toLocaleString('ko-KR',{minimumFractionDigits:p,maximumFractionDigits:p});return `${n>0?'+':n<0?'-':'±'} ${abs}`;};
      const metric=(finalValue,baseValue,type='ton')=>{
        const finalNum=Number(finalValue),baseNum=Number(baseValue),decimals=type==='pct'?2:2,main=type==='pct'?pct(finalNum):fmt(finalNum,decimals),baseText=type==='pct'?pct(baseNum):fmt(baseNum,decimals);
        if(!hasPreview)return `<div class="cfv56-metric cfv56-metric-current"><div class="cfv56-metric-main">${main}</div></div>`;
        const delta=(Number.isFinite(finalNum)&&Number.isFinite(baseNum))?round(finalNum-baseNum,decimals):null;
        const cls=delta>0?'is-pos':delta<0?'is-neg':'is-zero';
        const suffix=type==='pct'?'%p':'';
        const icon=delta>0?'▲':delta<0?'▼':'±';
        return `<div class="cfv56-metric"><div class="cfv56-metric-main">${main}</div><div class="cfv56-metric-base">원본 ${baseText}</div><div class="cfv56-metric-delta ${cls}">${delta===0?'—':`${icon} ${signed(delta,decimals)}${suffix}`}</div></div>`;
      };
      q('[data-cfv56-final]').innerHTML=UNITS.map((u,i)=>{const x=result.units[u],b=base.units[u];return `<tr><th>${i+1}호기</th><td data-label="Coal (t)">${metric(x.coal.quantity,b.coal.quantity,'ton')}</td><td data-label="Bio (t)">${metric(x.bio.quantity,b.bio.quantity,'ton')}</td><td data-label="바이오 혼소율">${metric(ratioBio(x),ratioBio(b),'pct')}</td><td data-label="유기성 및 축분 혼소율">${metric(x.fuelRatios?.organicGroup,b.fuelRatios?.organicGroup,'pct')}</td><td data-label="종합혼소율">${metric(x.fuelRatios?.total,b.fuelRatios?.total,'pct')}</td></tr>`;}).join('');
      const resultTitle=q('[data-cfv56-result-title]'),resultSubtitle=q('.cfv56-final-head p'),resultNote=q('[data-cfv56-result-note]');
      if(resultTitle)resultTitle.textContent=hasPreview?'조정 결과':'현재 계산값';
      if(resultSubtitle)resultSubtitle.textContent=hasPreview?'원본 수치 대비 조정된 결과와 변화를 확인하세요.':'현재 계산된 원본 수치입니다.';
      if(resultNote){
        resultNote.hidden=!hasPreview;
        if(hasPreview){
          const excluded=r.adjustment?.excludedBioTons||0,added=r.adjustment?.addedBioTons||0;
          resultNote.textContent=(showingApplied()?'지금 적용 중인 조정값입니다. 바꾸려면 값을 고쳐 다시 적용해 주세요.':'원본 대비 변경량을 확인한 뒤 적용해 주세요.')+(excluded>0?` Bio ${fmt(excluded)} t를 혼소 계산에서 제외합니다.`:'')+(added>0?` 실제 Bio 사용량보다 ${fmt(added)} t 많게 조정한 값입니다.`:'');
        }
      }
      if(!tableEditing)fillTable(result);controls();
    }
    function cap(){
      const max=Number(q('[data-cfv56-max]').value),hours=base.period.durationHours,limit=periodCap(max,hours);
      q('[data-cfv56-cap]').textContent=hours<=24?`일일 최대: 호기당 ${fmt(limit,2)} t · 시간 비례 감액 없음`:`선택기간 ${hours.toFixed(2)}시간 환산 최대: 호기당 ${fmt(limit,2)} t`;
      const low=Math.max(0,max-MAX_TARGET_BAND_TPD),lower=low===0?0:periodCap(low,hours);
      q('[data-cfv56-auto]').title=`최대량 초과 시 자동 목표 ${fmt(lower)}~${fmt(limit)} t`+(hours>24?' · 선택기간 환산':'');
    }
    async function open(){
      if(busy||disposed)return;const ctx=options.getContext?.();base=ctx?.result;settings=ctx?.settings;spec=ctx?.spec;
      if(!base||!settings||!spec){options.onMessage?.('먼저 기간 계산을 완료해 주세요.');return;}
      const token=++epoch;contextSignature=signature(ctx);preview=resolveStored(base,settings,spec);appliedPreview=preview;manualPreviewActive=false;ready=false;direction=1;
      q('[data-cfv56-transfer]').value='';stopTableEdit();selectAdjustmentTab('auto');
      for(const b of modal.querySelectorAll('[data-cfv56-dir]')){const selected=b.dataset.cfv56Dir==='1';b.classList.toggle('is-selected',selected);b.setAttribute('aria-pressed',String(selected));}
      q('[data-cfv56-period]').textContent=compactPeriod(spec);
      const yearNode=q('[data-cfv56-year]');
      if(yearNode){const year=String(spec.startLocal||'').slice(0,4);yearNode.textContent=(/^\d{4}$/.test(year)?year:'2026')+'년';}
      q('[data-cfv56-max]').value=maxInputText(storedMax());cap();render(preview);msg('저장된 조정값을 확인하고 있습니다.');returnFocus=root.document.activeElement;modal.hidden=false;modal.setAttribute('aria-hidden','false');q('[data-cfv56-close]').focus();
      const bundle=await loadBundle(spec,options.getHeaders);
      if(disposed||token!==epoch||modal.hidden)return;
      if(!currentContext()){msg('계산값이 변경되었습니다. 창을 닫고 다시 열어 주세요.',true);return;}
      if(bundle.loaded===false){msg(bundle.error||'저장 상태를 확인하지 못했습니다. 창을 닫고 다시 시도해 주세요.',true);return;}
      serverRevision=bundle.revision||0;preview=null;
      if(bundle.adjustment){const saved=bundle.adjustment,r=resolveAdjustment(base,settings,saved);if(r.ok)preview=r;}
      appliedPreview=preview;
      // A successful server read is authoritative, including a cleared adjustment.
      if(!bundle.adjustment)clearStored(spec);
      ready=true;q('[data-cfv56-max]').value=maxInputText(Number(bundle.setting?.maxBioTpd)||storedMax());cap();render(preview);
      msg('');
    }
    function close(){if(busy)return;dismissZeroConfirm(false);dismissOverConfirm(false,true);++epoch;modal.hidden=true;modal.setAttribute('aria-hidden','true');if(returnFocus?.isConnected)returnFocus.focus();}
    function validAction(){if(!ready||busy)return false;if(!currentContext()){ready=false;controls();msg('계산값이 변경되었습니다. 창을 닫고 다시 열어 주세요.',true);return false;}return true;}
    function showPreview(r){stopTableEdit();preview=r;render(preview);msg(preview.ok?'':preview.message,!preview.ok);}
    for(const b of modal.querySelectorAll('[data-cfv56-dir]'))b.addEventListener('click',()=>{if(!validAction())return;stopTableEdit();manualPreviewActive=false;direction=Number(b.dataset.cfv56Dir);for(const x of modal.querySelectorAll('[data-cfv56-dir]')){x.classList.toggle('is-selected',x===b);x.setAttribute('aria-pressed',String(x===b));}preview=null;render(null);msg('선택한 방향의 이동량을 입력하고 미리보기를 눌러 주세요.');});
    for(const el of modal.querySelectorAll('[data-cfv56-transfer],[data-cfv56-max]'))el.addEventListener('input',()=>{stopTableEdit();manualPreviewActive=false;if(el.hasAttribute('data-cfv56-max'))cap();preview=null;render(null);msg('입력값이 변경되었습니다. 미리보기 또는 최대혼소 조정을 다시 실행하세요.');});
    q('[data-cfv56-calorific]')?.addEventListener('click',()=>{
      if(!ready||busy)return;
      const api=root.CofiringCalorificHistoryAdjustV1;
      if(!api?.open){msg('발열량 설정창을 불러오지 못했습니다. 새로고침 후 다시 시도해 주세요.',true);return;}
      const targetDate=String(spec?.startLocal||'').slice(0,10);
      Promise.resolve(api.open(targetDate)).catch(e=>msg(e?.message||'발열량 설정창을 열지 못했습니다.',true));
    });
    q('[data-cfv56-save-max]').addEventListener('click',async()=>{if(!validAction())return;busy=true;controls();try{const saved=await saveSharedMax(Number(q('[data-cfv56-max]').value),options.getHeaders);cap();msg(saved.shared?'Bio 최대량을 공용 설정으로 저장했습니다.':'서버 저장을 확인하지 못해 이 브라우저에만 저장했습니다.',!saved.shared);}catch(e){msg(e.message,true);}finally{busy=false;controls();}});
    q('[data-cfv56-preview-transfer]').addEventListener('click',()=>{  if(!validAction())return;  const r=manualTransfer(base,settings,direction,q('[data-cfv56-transfer]').value);  manualPreviewActive=Boolean(r?.ok);  showPreview(r);});q('[data-cfv56-cancel-transfer]').addEventListener('click',()=>{  if(!validAction())return;  q('[data-cfv56-transfer]').value='';  if(manualPreviewActive){    preview=null;    manualPreviewActive=false;    render(null);    msg('수동 이동 미리보기를 취소했습니다.');    return;  }  manualPreviewActive=false;  controls();  msg(preview?.ok?'수동 이동 입력을 취소했습니다. 현재 미리보기는 유지됩니다.':'수동 이동 입력을 취소했습니다.');});
    q('[data-cfv56-auto]').addEventListener('click',()=>{
      if(!validAction())return;
      requireZeroBioConfirm(()=>{manualPreviewActive=false;showPreview(autoMax(base,settings,Number(q('[data-cfv56-max]').value)));},q('[data-cfv56-auto]'));
    });
    q('[data-cfv56-edit]').addEventListener('click',()=>{
      if(!validAction())return;
      requireZeroBioConfirm(()=>{
        tableBefore=preview;tableDraft=clone(preview?.ok?preview.result:base);
        tableCustom=preview?.adjustment?.mode==='manual_table';tablePending.clear();tableEditing=true;
        fillTable(tableDraft);controls();msg('');tableFields[0]?.focus();
      },q('[data-cfv56-edit]'));
    });
    for(const field of tableFields){
      field.addEventListener('input',()=>{
        if(!tableEditing||!validAction())return;
        tablePending.set(field.dataset.cfv56TableUnit+':'+field.dataset.cfv56TableField,field);
        const candidate=calculateTableEdits(Array.from(tablePending.values()));showTableCandidate(candidate);
        manualPreviewActive=false;preview=null;controls();
        if(candidate.ok&&needsBioOverConfirm(candidate.result))msg(`실제 Bio 사용량보다 ${fmt(round(bioTotal(candidate.result)-bioTotal(base),2))} t 많습니다. [조정값 적용]이나 [수정값 미리보기]를 누르면 변경할지 묻습니다.`);
        else msg('입력한 항목에 맞춰 관련 수치가 함께 계산됩니다. 미리보기로 확인하거나 바로 적용하세요.');
      });
      field.addEventListener('change',()=>{if(validAction())commitTableDraft(undefined,{ask:false});});
      field.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();if(validAction())commitTableDraft();}});
    }
    q('[data-cfv56-cancel-edit]').addEventListener('click',cancelTableEdit);
    q('[data-cfv56-preview-final]').addEventListener('click',()=>{
      manualPreviewActive=false;if(!validAction())return;
      if(tableEditing){
        const previewTable=()=>{const r=tableResult();if(!r.ok){msg(r.message,true);return;}showPreview(r);};
        if(!commitTableDraft(previewTable))return;
        previewTable();return;
      }
      // Retain the established Bio-only direct-preview entry contract.
      const v1=q('[data-cfv56-final1]').value,v2=q('[data-cfv56-final2]').value;
      if(v1.trim()===''||v2.trim()===''){preview=null;controls();msg('두 호기의 최종 Bio를 모두 입력해 주세요. 사용량이 없으면 0을 입력하세요.',true);return;}
      showPreview(adjustFinal(base,settings,Number(v1),Number(v2),{mode:'manual_final'}));
    });
            // COFIRING_ACTIVE_ADJUSTMENT_RESET_API_V1
        async function resetApplied(){
          if(busy||disposed)return false;
          const ctx=options.getContext?.();
          const currentBase=ctx?.result,currentSettings=ctx?.settings,currentSpec=ctx?.spec;
          if(!currentBase||!currentSettings||!currentSpec)throw new Error('먼저 기간 계산을 완료해 주세요.');
          busy=true;controls();
          try{
            const bundle=await loadBundle(currentSpec,options.getHeaders);
            if(bundle.loaded===false)throw new Error(bundle.error||'저장 상태를 확인하지 못했습니다. 다시 시도해 주세요.');
            if(bundle.adjustment){
              const cleared=await clearServerAdjustment(currentSpec,bundle.revision||0,options.getHeaders);
              serverRevision=Number(cleared?.entry?.revision)||Number(bundle.revision||0)+1;
            }else{
              serverRevision=Number(bundle.revision)||serverRevision;
            }
            base=currentBase;settings=currentSettings;spec=currentSpec;
            clearStored(currentSpec);preview=null;
            options.onReset?.();
            return true;
          }catch(e){
            throw new Error(e?.message||'원복을 저장하지 못했습니다. 기존 조정값을 유지합니다.');
          }finally{
            busy=false;controls();
          }
        }
    async function saveApplied(){busy=true;controls();try{msg('혼소 조정값을 저장하고 있습니다.');const saved=await saveServerAdjustment(spec,preview,serverRevision,options.getHeaders);serverRevision=Number(saved?.entry?.revision)||serverRevision+1;saveStored(spec,base,preview);options.onApply?.(preview.result,preview.adjustment);busy=false;close();}catch(e){msg(e.message||'혼소 조정 저장을 완료하지 못했습니다.',true);}finally{busy=false;controls();}}
    q('[data-cfv56-apply]').addEventListener('click',()=>{
      if(!validAction())return;
      if(tableEditing){
        const applyTable=()=>{const r=tableResult();if(!r.ok){msg(r.message,true);return;}showPreview(r);void saveApplied();};
        if(!commitTableDraft(applyTable))return;
        applyTable();return;
      }
      if(!preview?.ok)return;
      void saveApplied();
    });
    q('[data-cfv56-reset]').addEventListener('click',async()=>{if(!validAction())return;busy=true;controls();try{await clearServerAdjustment(spec,serverRevision,options.getHeaders);serverRevision+=1;clearStored(spec);preview=null;options.onReset?.();busy=false;close();}catch(e){msg(e.message||'원복을 저장하지 못했습니다. 기존 조정값을 유지합니다.',true);}finally{busy=false;controls();}});
    for(const sel of ['[data-cfv56-close]','[data-cfv56-cancel]'])q(sel).addEventListener('click',close);
    modal.addEventListener('keydown',e=>{
      if(!overConfirm.hidden){
        if(e.key==='Escape'){e.preventDefault();dismissOverConfirm(false);return;}
        if(e.key==='Tab'){
          const nodes=[q('[data-cfv56-over-no]'),q('[data-cfv56-over-yes]')];
          if(e.shiftKey&&root.document.activeElement===nodes[0]){e.preventDefault();nodes[1].focus();}
          else if(!e.shiftKey&&root.document.activeElement===nodes[1]){e.preventDefault();nodes[0].focus();}
        }
        return;
      }
      if(!zeroConfirm.hidden){
        if(e.key==='Escape'){e.preventDefault();dismissZeroConfirm(false);return;}
        if(e.key==='Tab'){
          const nodes=[q('[data-cfv56-zero-no]'),q('[data-cfv56-zero-yes]')];
          if(e.shiftKey&&root.document.activeElement===nodes[0]){e.preventDefault();nodes[1].focus();}
          else if(!e.shiftKey&&root.document.activeElement===nodes[1]){e.preventDefault();nodes[0].focus();}
        }
        return;
      }
      if(e.key==='Escape'){e.preventDefault();close();}
      if(e.key==='Tab'){
        const nodes=Array.from(modal.querySelectorAll('button:not(:disabled),input:not(:disabled)')).filter(x=>!x.closest('[hidden]'));
        if(!nodes.length)return;const first=nodes[0],last=nodes[nodes.length-1];
        if(e.shiftKey&&root.document.activeElement===first){e.preventDefault();last.focus();}
        else if(!e.shiftKey&&root.document.activeElement===last){e.preventDefault();first.focus();}
      }
    });
    return {open,close,isOpen:()=>!modal.hidden,isBusy:()=>busy,resetApplied,resolve:(result,currentSettings,currentSpec)=>resolveStored(result,currentSettings,currentSpec),clear:()=>spec&&clearStored(spec),dispose(){root.removeEventListener?.('cofiring:calculation-settings-refreshed',calorificSavedHandler);dismissZeroConfirm(false);dismissOverConfirm(false,true);disposed=true;++epoch;modal.remove();}};
  }
  root.CofiringPeriodAdjustmentV56={periodCap,adjustFinal,adjustTable,editTableValue,resolveAdjustment,manualTransfer,autoMax,replayAutoMax,resolveStored,resolveServer,create,modalHtml,DEFAULT_MAX_TPD,API};
  if(typeof module==='object'&&module.exports)module.exports=root.CofiringPeriodAdjustmentV56;
})(typeof globalThis==='object'?globalThis:this);
