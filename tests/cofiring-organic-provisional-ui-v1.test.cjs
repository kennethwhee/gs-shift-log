'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const core=require('../maintenance/cofiring-core.js');

// Exercise the real mounted UI and real timing helper. Only remote stores/live
// transport and the selector/event DOM are modeled; calculation uses the core.
const {Element,inventoryReport,receiptFetch}=require('./helpers/cofiring-period-dom.cjs');
function deferred(){let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};}
async function flush(){for(let i=0;i<30;i++)await Promise.resolve();}
function blank(){return {unit1:{organic:null,manure:null},unit2:{organic:null,manure:null}};}
function fixtureReference(spec,stopped=null){
  const p=core.periodRange(spec.startLocal,spec.endLocal,spec.stepUnit,spec.stepValue),use=d=>d.unit===stopped?0:12;
  return {kind:'cofiring_period_summary_v1',schemaVersion:1,...spec,summaries:core.requiredSeries.map(d=>({key:d.id,unit:d.unit,fuel:d.fuel,tag:d.queryTag,startValue:100,endValue:100+use(d),min:100,max:100+use(d),delta:use(d),usageTon:use(d),startQuality:'Good',endQuality:'Good',startTime:p.start,endTime:p.end,durationGoodSeconds:p.durationMinutes*60,durationBadSeconds:0,boundaryValid:true,durationCoverageValid:true}))};
}
// COFIRING_ALLOCATION_RATIO_V1: optional fake server for the real share store.
function ratioFetch(server){
  return async(url,init={})=>{
    const respond=body=>({ok:true,status:200,json:async()=>body});
    if((init.method||'GET')==='GET'){
      const date=new URL(url,'https://review.invalid').searchParams.get('targetDate');
      let best=null;for(const row of server.saved)if(row.effectiveDate<=date&&(!best||row.effectiveDate>=best.effectiveDate))best=row;
      return respond({ok:true,targetDate:date,source:best?'saved':'default',effectiveDate:best?.effectiveDate??null,organic:best?.organic??50,manure:best?.manure??50,updatedByName:best?'검토 사용자':'',updatedAt:''});
    }
    const body=JSON.parse(init.body);server.posts.push(body);server.saved.push(body);
    return respond({ok:true,entry:{...body,updatedByName:'검토 사용자',updatedAt:'2026-10-13T00:00:00Z'}});
  };
}
function mounted({savedId=null,receipt=0,inventory=true,receiptError=false,stopped=null,ratioServer=null,manualValues=null,closedItem}={}){
  const h={receipt,inventory,receiptError,receiptCalls:[],receiptGate:null,saves:[],syncGate:null,syncCalls:0,auth:'Bearer test-user-a',settingsGate:null,manualGate:null,loadGate:null,queryGate:null,savedId,loads:[],posts:[],events:[],clock:100,wallTime:Date.parse('2026-10-13T07:19:00+09:00'),timers:new Map(),frames:new Map(),timing:null};
  let serial=0,liveOptions,liveState={authenticated:true,canQuery:true,period:null,item:{saved:null,result:null,active:null,lastAttempt:null,loading:false,submitting:false,error:''}};
  const container=new Element();
  const classes=new Set();
  container.classList={
    add(...names){for(const name of names)classes.add(name);},
    remove(...names){for(const name of names)classes.delete(name);},
    contains:name=>classes.has(name),
    toggle(name,force){const active=force===undefined?!classes.has(name):!!force;if(active)classes.add(name);else classes.delete(name);return active;}
  };
  h.container=container;h.closedItem=closedItem;h.listeners={};
  h.fire=async(type,detail)=>{for(const listener of h.listeners[type]||[])listener({type,detail});await flush();};
  const settings={};for(const unit of ['unit1','unit2']){settings[unit]={};for(const fuel of ['coal','bio','organic','manure'])settings[unit][fuel]={calorific:fuel==='coal'?5800:fuel==='bio'?3200:3400,coefficient:1};}
  h.settings=settings;
  function store(kind,options){
    let selected=null;
    const state={loaded:false,loading:false,saving:false,error:'',canEdit:true,settings,values:kind==='manual'&&manualValues?JSON.parse(JSON.stringify(manualValues)):blank(),revision:0};
    return {state:()=>state,defaults:()=>settings,select(...values){const next=JSON.stringify(values);if(next!==selected){selected=next;state.loaded=false;}},async load(){h.events.push(kind+'.load');state.loading=true;const gate=h[kind+'Gate'];if(gate)await gate.promise;state.loaded=true;state.loading=false;options.onChange();return true;},dispose(){},async save(values){const copy=JSON.parse(JSON.stringify(values));h.saves.push(copy);if(kind!=='manual'||!manualValues)return true;if(h.failSave)return false;state.values=copy;state.revision++;options.onChange();return true;}};
  }
  function emit(){liveOptions.onChange(liveState);}
  function result(id){
    const report=inventoryReport(fixtureReference(liveState.period,stopped));
    const start={organicDaySilo:9.110260009765625,organicStorageSiloA:57.65625,organicStorageSiloB:1.80908203125,total:68.57559204101562};
    const end={organicDaySilo:15.118408203125,organicStorageSiloA:61.13525390625,organicStorageSiloB:15.23681640625,total:91.490478515625};
    report.organicInventory.start=start;report.organicInventory.end=end;
    for(const sample of report.organicInventory.samples){sample.startValue=start[sample.key];sample.endValue=end[sample.key];}
    if(!h.inventory){delete report.organicInventory;report.organicInventoryReady=false;}
    return {requestId:id,report:{...report,completedAtUtc:new Date(h.wallTime).toISOString(),queryElapsedSeconds:6.374,workerElapsedSeconds:26.499,timing:{controllerElapsedSeconds:28.155}}};
  }
  function save(id){liveState.item.saved={id,status:'complete'};liveState.item.result=result(id);}
  const live={
    state:()=>liveState,
    select(spec){const changed=JSON.stringify(spec)!==JSON.stringify(liveState.period);liveState.period={...spec};if(changed)liveState.item={saved:null,result:null,active:null,lastAttempt:null,loading:false,submitting:false,error:''};},
    async load(){const spec={...liveState.period};h.loads.push({spec,auth:h.auth});h.events.push('live.load');liveState.item.loading=true;emit();if(h.loadGate)await h.loadGate.promise;liveState.item.loading=false;if(h.savedId)save(h.savedId);if(liveState.item.result)liveOptions.onResult(liveState.item.result);emit();return true;},
    async query(options){h.posts.push({spec:{...liveState.period},auth:h.auth,...options});h.events.push('live.query');liveState.item.submitting=true;emit();if(h.queryGate)await h.queryGate.promise;liveState.item.submitting=false;if(h.queryConflict){liveState.item.error='같은 시작일의 다른 혼소율 기간 조회';emit();return false;}if(h.queryImmediateFailed){liveState.item.active=null;liveState.item.lastAttempt={id:'request-'+h.posts.length,status:'failed',errorMessage:'Synthetic immediate failure'};emit();return true;}const active={id:'request-'+h.posts.length,status:'pending'};liveState.item.active=active;liveState.item.lastAttempt=active;emit();return true;},
    pause(){},dispose(){},
  };
  h.live=live;
  h.complete=id=>{liveState.item.active=null;liveState.item.lastAttempt={id,status:'complete'};save(id);liveOptions.onResult(liveState.item.result);emit();};
  h.seed=id=>{h.savedId=id;save(id);liveOptions.onResult(liveState.item.result);emit();};
  h.emitOld=()=>{if(liveState.item.result)liveOptions.onResult(liveState.item.result);emit();};
  h.processing=()=>{assert.ok(liveState.item.active,'request exists');liveState.item.active.status='processing';liveState.item.active.progress={phase:'reading'};emit();};
  h.fail=message=>{assert.ok(liveState.item.active,'request exists');liveState.item.lastAttempt={...liveState.item.active,status:'failed',errorMessage:message};liveState.item.active=null;emit();};
  const setTimer=(f,ms)=>{const id=++serial;h.timers.set(id,{f,ms});return id;},clearTimer=id=>h.timers.delete(id);
  class FixedDate extends Date{constructor(...args){super(...(args.length?args:[h.wallTime]));}static now(){return h.wallTime;}}
  if(ratioServer){h.ratioServer={posts:[],saved:[],...ratioServer};}
  const shareFetch=ratioServer?ratioFetch(h.ratioServer):null;
  const context=vm.createContext({Date:FixedDate,URLSearchParams,...(ratioServer?{crypto:globalThis.crypto,URL}:{}),...(manualValues?{CustomEvent:class{constructor(type,init){this.type=type;this.detail=init?.detail;}}}:{}),fetch:async(url,init)=>{
    if(shareFetch&&url.startsWith('/api/cofiring-allocation-ratios'))return shareFetch(url,init);
    if(url.startsWith('/api/cofiring-closed-history')&&h.closedItem!==undefined)return {ok:true,json:async()=>({ok:true,item:h.closedItem})};
    if(!url.startsWith('/api/solid-fuel-trouble'))return receiptFetch(url);
    h.receiptCalls.push(url);const gate=h.receiptGate;if(gate)await gate.promise;if(h.receiptError)throw Error('Synthetic receipt outage');
    const response=await receiptFetch(url),payload=await response.json();payload.receipts.organic=h.receipt;
    return {ok:true,json:async()=>payload};
  },console,performance:{now:()=>h.clock},CofiringCore:core,CofiringLive:{createPeriod:options=>{liveOptions=options;return live;}},CofiringCalculationSettingsStorage:{create:options=>store('settings',options)},CofiringPeriodManualStorage:{blank,parseValue:v=>v===''?null:Number(v),create:options=>store('manual',options)},CofiringPeriodAdjustmentV56:{create:options=>{h.adjustmentOptions=options;return {resolve:()=>({ok:false}),dispose(){}};},
    resolveServer:async(result)=>{h.syncCalls++;if(h.syncGate)await h.syncGate.promise;return {loaded:true,adjusted:false,result};}},CofiringTargetReferenceV6:{forUnit:()=>null},getShiftLogAuthHeaders:()=>({Authorization:h.auth}),document:{readyState:'loading',addEventListener(){},getElementById:()=>null,createElement:()=>new Element(),head:{appendChild(){}}},addEventListener:(type,listener)=>(h.listeners[type]||=[]).push(listener),removeEventListener:(type,listener)=>{h.listeners[type]=(h.listeners[type]||[]).filter(entry=>entry!==listener);},navigator:{userAgent:'desktop'},location:{pathname:'/maintenance/'},setTimeout:setTimer,clearTimeout:clearTimer,requestAnimationFrame:f=>{const id=++serial;h.frames.set(id,f);return id;},cancelAnimationFrame:id=>h.frames.delete(id),confirm:()=>true});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../maintenance/cofiring-click-timing-v1.js'),'utf8'),context);
  const createTiming=context.CofiringClickTimingV1.create;
  context.CofiringClickTimingV1={create:options=>(h.timing=createTiming(options))};
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../maintenance/cofiring-deadline-target-v1.js'),'utf8'),context);
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../maintenance/cofiring-shared-adjustment-sync-v2.js'),'utf8'),context);
  if(ratioServer)vm.runInContext(fs.readFileSync(path.join(__dirname,'../maintenance/cofiring-allocation-ratio-storage.js'),'utf8'),context);
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../maintenance/cofiring-period-ui-v5.js'),'utf8'),context);
  h.controller=context.CofiringPeriodV5.mount(container);h.find=key=>container.querySelector(`[data-${key}]`);
  h.frame=()=>{const entry=h.frames.entries().next().value;assert.ok(entry,'animation frame scheduled');h.frames.delete(entry[0]);h.clock+=16;entry[1]();};
  h.tick=ms=>{const entry=[...h.timers].find(([,t])=>t.ms===ms);assert.ok(entry,'timer '+ms+' scheduled');h.timers.delete(entry[0]);h.clock+=ms;entry[1].f();};
  h.ready=async()=>{await flush();if([...h.timers.values()].some(t=>t.ms===0))h.tick(0);await flush();h.loads=[];h.events=[];};
  return h;
}

function plain(value){return JSON.parse(JSON.stringify(value));}
async function useScope(h,{date,mode='daily',start,end}){
  h.find('cfv8-mode').value=mode;
  if(date)h.find('cfv7-date').value=date;
  if(start)h.find('cfv8-start').value=start;
  if(end)h.find('cfv8-end').value=end;
  await h.controller.periodChanged();await flush();
}

test('today partial negative balance displays provisional zero with the original arithmetic and blocks persistence',async t=>{
  const h=mounted();t.after(()=>h.controller.dispose());await h.ready();h.seed('saved-current');await flush();
  const result=h.controller.getResult(),usage=result.organicUsage;
  assert.equal(usage.ok,true);assert.equal(usage.provisionalZero,true);assert.equal(usage.rawUsage,-22.914886474609375);
  assert.equal(usage.usage,0);assert.equal(usage.startTotal,68.57559204101562);assert.equal(usage.endTotal,91.490478515625);
  for(const unit of ['unit1','unit2']){
    assert.equal(result.units[unit].organic.quantity,0);assert.equal(result.units[unit].fuelRatios.organicGroup,0);
    assert.ok(Number.isFinite(result.units[unit].fuelRatios.bio));assert.ok(Number.isFinite(result.units[unit].fuelRatios.total));
    assert.equal(h.container.querySelector(`[data-cfv5-manual="${unit}:organic"]`).value,'0.00');
  }
  assert.equal(result.combined.fuelRatios.organicGroup,0);
  assert.match(h.find('cfv52-summary-grid').innerHTML,/유기성 0t 임시 표시/);
  const detail=h.find('cfv15-organic-usage');
  assert.match(detail.innerHTML,/유기성 총 0\.00t · 임시 표시/);assert.match(detail.innerHTML,/68\.576t/);assert.match(detail.innerHTML,/91\.490t/);assert.match(detail.innerHTML,/-22\.915t/);
  assert.match(detail.innerHTML,/입고량·재고수지 확인 필요/);assert.equal(detail.dataset.tone,'working');
  assert.match(h.find('cfv11-status-line').textContent,/계산 완료 · 유기성 0t 임시 표시/);assert.equal(h.find('cfv11-status-line').dataset.tone,'working');
  assert.match(h.find('cfv5-status').textContent,/-22\.91 t.*0\.00 t 임시 표시/);
  assert.ok(result.warnings.some(w=>w.includes('0.00 t 임시 표시')));
  assert.equal(h.find('cfv5-manual-save').disabled,true);assert.throws(()=>h.controller.getSnapshotInputs(),/임시 표시값은 저장·마감할 수 없습니다/);
  await h.find('cfv5-manual-save').fire('click');assert.equal(h.saves.length,0);
});

test('the source cutoff matches the report endpoint rather than the one-minute query padding',async t=>{
  const h=mounted({receipt:30});t.after(()=>h.controller.dispose());await h.ready();h.seed('saved-basis');await flush();
  assert.equal(h.controller.getSpec().endLocal,'2026-10-13T07:18');
  assert.match(h.find('cfv7-daily-window').textContent,/07:19$/);
  assert.match(h.find('cfv6-data-source').textContent,/자료 기준 07:18/);
  assert.doesNotMatch(h.find('cfv6-data-source').textContent,/자료 기준 확인 필요|자료 기준 07:17/);
});

test('missing inventory and failed receipt reads remain unconfirmed rather than provisional zero',async t=>{
  for(const options of [{inventory:false},{receiptError:true}]){
    const h=mounted(options);t.after(()=>h.controller.dispose());await h.ready();h.seed('saved-unconfirmed');await flush();
    const result=h.controller.getResult();assert.equal(result.organicUsage.ok,false);assert.notEqual(result.organicUsage.provisionalZero,true);
    assert.equal(result.units.unit1.organic.quantity,null);assert.equal(result.units.unit1.fuelRatios.organicGroup,null);
    assert.equal(h.container.querySelector('[data-cfv5-manual="unit1:organic"]').value,'');
    assert.match(h.find('cfv11-status-line').textContent,/유기성 자료 확인 필요/);assert.equal(h.find('cfv5-status').dataset.tone,'error');
    assert.doesNotMatch(h.find('cfv5-status').textContent,/공용 혼소조정 원복 상태/);
    assert.equal(h.find('cfv5-manual-save').disabled,true);
  }
});

test('past daily and custom-period negatives keep the strict rejection',async t=>{
  for(const scope of [
    {date:'2026-10-12'},
    {mode:'period',start:'2026-10-13T00:00',end:'2026-10-13T07:18'},
    {mode:'period',start:'2026-10-12T23:00',end:'2026-10-13T07:18'}
  ]){
    const h=mounted();t.after(()=>h.controller.dispose());await h.ready();await useScope(h,scope);h.seed('saved-strict');await flush();
    const result=h.controller.getResult();assert.equal(result.organicUsage.ok,false);assert.equal(result.organicUsage.code,'ORGANIC_BALANCE_NEGATIVE');
    assert.equal(result.units.unit1.organic.quantity,null);assert.equal(h.find('cfv5-status').dataset.tone,'error');
    assert.doesNotMatch(h.find('cfv11-status-line').textContent,/0t 임시 표시/);
  }
});

test('shared synchronization and reset callbacks preserve organic provisional and missing-source diagnostics',async t=>{
  for(const options of [{},{inventory:false}]){
    const h=mounted(options);t.after(()=>h.controller.dispose());await h.ready();h.syncGate=deferred();h.seed('saved-sync');
    const before=h.find('cfv5-status').textContent,tone=h.find('cfv5-status').dataset.tone;
    await flush();assert.ok(h.syncCalls>0);h.syncGate.resolve();await flush();
    assert.equal(h.find('cfv5-status').textContent,before);assert.equal(h.find('cfv5-status').dataset.tone,tone);
    h.adjustmentOptions.onReset();assert.equal(h.find('cfv5-status').textContent,before);
    assert.equal(h.find('cfv5-status').dataset.tone,tone);
  }
});

test('same-minute cached Calculate retries a failed receipt without another DataPARC request',async t=>{
  const h=mounted({receiptError:true,receipt:30});t.after(()=>h.controller.dispose());await h.ready();h.seed('saved-receipt');await flush();
  assert.equal(h.controller.getResult().organicUsage.code,'ORGANIC_RECEIPT_MISSING');
  const spec=plain(h.controller.getSpec());h.receiptError=false;h.receiptCalls=[];h.loads=[];h.posts=[];
  await h.find('cfv5-query').fire('click');await flush();
  assert.equal(h.receiptCalls.length,1);assert.equal(h.posts.length,0);assert.equal(h.loads.length,0);assert.deepEqual(plain(h.controller.getSpec()),spec);
  const result=h.controller.getResult();assert.equal(result.organicUsage.ok,true);assert.equal(result.organicUsage.provisionalZero,false);
  assert.ok(result.units.unit1.organic.quantity>0);assert.equal(h.find('cfv5-manual-save').disabled,false);
  assert.equal(h.find('cfv5-status').dataset.tone,'success');
  // COFIRING_FRESH_INPUTS_V1: 누를 때마다 하역기록을 다시 읽는다. DataPARC 조회는 새로 보내지 않는다.
  h.receipt=60;h.receiptCalls=[];await h.find('cfv5-query').fire('click');await flush();assert.equal(h.receiptCalls.length,1);assert.equal(h.posts.length,0);assert.equal(h.loads.length,0);
  assert.equal(Math.round((h.controller.getResult().organicUsage.usage-result.organicUsage.usage)*1000)/1000,30);
});

test('cached Calculate retains the provisional warning and valid balances keep their calculated precision',async t=>{
  const h=mounted();t.after(()=>h.controller.dispose());await h.ready();h.seed('saved-provisional');await flush();h.receiptCalls=[];
  await h.find('cfv5-query').fire('click');await flush();
  assert.equal(h.receiptCalls.length,1);assert.equal(h.posts.length,0);assert.match(h.find('cfv5-status').textContent,/0\.00 t 임시 표시/);assert.equal(h.find('cfv5-status').dataset.tone,'working');
  const valid=mounted({receipt:30.12345});t.after(()=>valid.controller.dispose());await valid.ready();valid.seed('saved-valid');await flush();
  const result=valid.controller.getResult();assert.equal(result.organicUsage.provisionalZero,false);
  assert.equal(result.units.unit1.organic.quantity,3.6043);assert.equal(result.units.unit2.organic.quantity,3.6043);
  assert.equal(valid.find('cfv5-manual-save').disabled,false);
  assert.equal(valid.controller.getSnapshotInputs().manual.unit1.organic,3.6043);
  assert.doesNotMatch(valid.find('cfv15-organic-usage').innerHTML,/임시 표시/);
});


test('a delayed cached receipt retry cannot overwrite a changed selected date',async t=>{
  const h=mounted({receiptError:true,receipt:30});t.after(()=>h.controller.dispose());await h.ready();h.seed('saved-old-retry');await flush();
  h.receiptError=false;const gate=deferred();h.receiptGate=gate;
  const click=h.find('cfv5-query').fire('click');await flush();
  h.receiptGate=null;await useScope(h,{date:'2026-10-12'});h.seed('saved-new-date');await flush();
  const newResult=h.controller.getResult();gate.resolve();await click;await flush();
  assert.equal(h.controller.getSpec().startLocal,'2026-10-12T00:00');assert.equal(h.controller.getResult(),newResult);
  assert.equal(h.controller.getResult().organicUsage.startLocal,'2026-10-12T00:00');assert.equal(h.posts.length,0);
});

test('one versioned core and UI loader each requests the organic-zero revision',()=>{
  const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
  for(const asset of ['cofiring-core.js','cofiring-period-ui-v5.js']){
    const tags=[...html.matchAll(/<script\s+src="([^"]+)"\s+defer><\/script>/g)].filter(m=>m[1].startsWith('/maintenance/'+asset+'?'));
    assert.equal(tags.length,1,asset);
    const url=new URL(tags[0][1].replaceAll('&amp;','&'),'https://review.invalid');
    assert.equal(url.searchParams.get('organicZero'),'20261013-v1',asset);
  }
});

// COFIRING_CLOSED_ORGANIC_RATIO_V1: the closing snapshot carries the share used on screen.
test('the organic share chosen on screen goes with the closing inputs',async t=>{
  const h=mounted({receipt:30.12345});t.after(()=>h.controller.dispose());await h.ready();h.seed('saved-share');await flush();
  assert.equal(h.controller.getSnapshotInputs().organicUnit1Percent,50);
  const ratio=h.container.querySelector('[data-cfv-ratio="organic"]');ratio.value='100';await ratio.fire('input');await flush();
  const inputs=h.controller.getSnapshotInputs();
  // 68.5756 t + 30.12345 t - 91.4905 t of the fixture inventory, all to unit 1.
  assert.equal(inputs.organicUnit1Percent,100);
  assert.equal(inputs.manual.unit1.organic,7.2086);
  assert.equal(Math.abs(inputs.manual.unit2.organic),0);
});

// COFIRING_IDLE_UNIT_READY_V1: 12-18 unit 2 was stopped and its organic share was 0%,
// so it had no ratio at all and the daily view waited on "결과를 준비하고 있습니다" forever.
test('a stopped unit with no organic share still reveals the daily result',async t=>{
  for(const share of ['100','50']){
    const h=mounted({receipt:30.12345,stopped:'unit2'});t.after(()=>h.controller.dispose());await h.ready();
    const ratio=h.container.querySelector('[data-cfv-ratio="organic"]');ratio.value=share;await ratio.fire('input');await flush();
    await useScope(h,{date:'2026-10-12',mode:'daily'});
    assert.equal(h.container.classList.contains('cfv-summary-final-layout-pending'),true,share+'% pending before the result');
    h.seed('saved-stopped-'+share);await flush();
    const unit2=h.controller.getResult().units.unit2;
    assert.equal(unit2.coal.quantity,0);assert.equal(unit2.bio.quantity,0);
    assert.equal(Math.abs(unit2.organic.quantity)>0,share==='50',share+'% unit 2 organic');
    assert.equal(h.container.classList.contains('cfv-summary-final-layout-pending'),false,share+'% revealed');
    assert.equal(h.find('cfv-summary-loading').hidden,true,share+'% spinner hidden');
  }
});

test('only a unit with complete zero use of every fuel counts as stopped',()=>{
  const ui=require('../maintenance/cofiring-period-ui-v5.js');
  const unit=(over={})=>({coal:{quantity:0,complete:true},bio:{quantity:0,complete:true},organic:{quantity:0},manure:{quantity:0},forest:{quantity:0},...over});
  assert.equal(ui.idleUnit(unit()),true);
  assert.equal(ui.idleUnit(unit({forest:undefined})),true);
  assert.equal(ui.idleUnit(unit({organic:{quantity:-0}})),true);
  assert.equal(ui.idleUnit(unit({organic:{quantity:0.5}})),false);
  assert.equal(ui.idleUnit(unit({organic:{quantity:null}})),false);
  assert.equal(ui.idleUnit(unit({coal:{quantity:0,complete:false}})),false);
  assert.equal(ui.idleUnit(unit({bio:{quantity:3,complete:true}})),false);
  assert.equal(ui.idleUnit(unit({forest:{quantity:1}})),false);
  assert.equal(ui.idleUnit(null),false);
});

// COFIRING_ALLOCATION_RATIO_V1: shares are read from and saved to the server per date.
test('the day\'s server share fills the screen and a daily edit is saved before closing',async t=>{
  const h=mounted({receipt:30.12345,stopped:'unit2',ratioServer:{saved:[{effectiveDate:'2026-10-10',organic:100,manure:100}]}});
  t.after(()=>h.controller.dispose());await h.ready();
  await useScope(h,{date:'2026-10-12',mode:'daily'});await flush();
  const organic=h.container.querySelector('[data-cfv-ratio="organic"]');
  assert.equal(organic.value,'100');assert.equal(organic.disabled,false);
  assert.match(h.find('cfv-ratio-source').textContent,/2026-10-10 저장값 이어받음/);
  h.seed('saved-ratio');await flush();
  let inputs=h.controller.getSnapshotInputs();
  assert.equal(inputs.organicUnit1Percent,100);assert.equal(inputs.manual.unit1.organic,7.2086);assert.equal(Math.abs(inputs.manual.unit2.organic),0);
  organic.value='70';await organic.fire('input');await flush();
  assert.throws(()=>h.controller.getSnapshotInputs(),/유기성 배분비 저장을 확인한 뒤 마감합니다/);
  assert.match(h.find('cfv-ratio-source').textContent,/배분비 수정됨 · 저장 대기/);
  h.tick(700);await flush();
  assert.deepEqual(h.ratioServer.posts.map(({effectiveDate,organic,manure})=>[effectiveDate,organic,manure]),[['2026-10-12',70,100]]);
  assert.match(h.find('cfv-ratio-source').textContent,/이 날짜 저장값 · 검토 사용자/);
  inputs=h.controller.getSnapshotInputs();
  const usage=68.57559204101562+30.12345-91.490478515625,one=Math.round(usage*70/100*10000)/10000;
  assert.equal(inputs.organicUnit1Percent,70);assert.equal(inputs.manual.unit1.organic,one);
  assert.equal(inputs.manual.unit2.organic,Math.round((usage-one)*10000)/10000);
});

test('a share typed for one day is saved for that day when another day is chosen',async t=>{
  const h=mounted({receipt:30.12345,ratioServer:{saved:[]}});t.after(()=>h.controller.dispose());await h.ready();
  await useScope(h,{date:'2026-10-11',mode:'daily'});await flush();
  assert.match(h.find('cfv-ratio-source').textContent,/저장값 없음 · 기본 50:50/);
  const organic=h.container.querySelector('[data-cfv-ratio="organic"]');organic.value='100';await organic.fire('input');
  await useScope(h,{date:'2026-10-12',mode:'daily'});await flush();
  assert.deepEqual(h.ratioServer.posts.map(({effectiveDate,organic})=>[effectiveDate,organic]),[['2026-10-11',100]]);
  assert.equal(organic.value,'100');
  assert.match(h.find('cfv-ratio-source').textContent,/2026-10-11 저장값 이어받음/);
});

test('a period calculation starts from its first day\'s share and does not save edits',async t=>{
  const h=mounted({receipt:30.12345,ratioServer:{saved:[{effectiveDate:'2026-10-01',organic:100,manure:100}]}});t.after(()=>h.controller.dispose());await h.ready();
  await useScope(h,{mode:'period',start:'2026-10-10T00:00',end:'2026-10-12T00:00'});await flush();
  const organic=h.container.querySelector('[data-cfv-ratio="organic"]');
  assert.equal(organic.value,'100');
  assert.match(h.find('cfv-ratio-source').textContent,/2026-10-01 배분비 · 기간 계산은 이 화면에서만 바뀝니다/);
  organic.value='60';await organic.fire('input');await flush();
  for(const ms of [700,300])if([...h.timers.values()].some(t=>t.ms===ms))h.tick(ms);
  await flush();
  assert.deepEqual(h.ratioServer.posts,[]);
});

// COFIRING_MANUAL_ORGANIC_SPLIT_V1: a typed ("직접 입력") day follows the organic share too.
// Before this change the share was saved but both units kept the typed 115.15 t.
async function typedDay(t,{share=50}={}){
  const manualValues={inputMode:'manual',unit1:{organic:115.15,manure:0,forest:null},unit2:{organic:115.15,manure:0,forest:null},receipts:{organic:148.38,manure:0}};
  const h=mounted({receipt:30,manualValues,ratioServer:{saved:[{effectiveDate:'2026-10-10',organic:share,manure:50}]}});
  h.closings=[];h.container.dispatchEvent=event=>{if(event.type==='cofiring:allocation-ratio-saved')h.closings.push(event.detail.targetDate);};
  t.after(()=>h.controller.dispose());await h.ready();
  await useScope(h,{date:'2026-10-12',mode:'daily'});h.seed('saved-typed');await flush();
  h.usage=()=>['unit1','unit2'].map(unit=>h.container.querySelector(`[data-cfv5-manual="${unit}:organic"]`).value);
  h.share=async(value,fuel='organic')=>{const input=h.container.querySelector(`[data-cfv-ratio="${fuel}"]`);input.value=String(value);await input.fire('input');await flush();};
  h.saved=()=>h.saves.map(values=>[values.inputMode,values.unit1.organic,values.unit2.organic,values.receipts.organic]);
  h.shares=()=>h.ratioServer.posts.map(({effectiveDate,organic,manure})=>[effectiveDate,organic,manure]);
  h.apply=h.find('cfv-ratio-organic-apply');
  return h;
}
const CLOSE_12='2026-10-12';

test('a typed day splits the same organic total at once and saves the share and the amounts before closing',async t=>{
  const h=await typedDay(t),total=h.find('cfv15-organic-usage').dataset;
  assert.deepEqual(h.usage(),['115.15','115.15']);assert.equal(h.apply.hidden,true);
  assert.deepEqual([total.total,total.note,total.tone],['230.30','직접 입력','manual']);
  await h.share(100);
  assert.deepEqual(h.usage(),['230.30','0.00']);assert.equal(h.controller.getResult().units.unit1.organic.quantity,230.3);
  assert.match(h.find('cfv5-manual-state').textContent,/유기성 100:0 배분 · 저장 대기/);
  assert.throws(()=>h.controller.getSnapshotInputs(),/저장(?:을 확인)?한 뒤 마감합니다/);assert.deepEqual(h.saves,[]);
  h.tick(700);await flush();
  assert.deepEqual(h.saved(),[['manual',230.3,0,148.38]]);assert.deepEqual(h.shares(),[['2026-10-12',100,50]]);
  assert.deepEqual(h.closings,[CLOSE_12]);assert.equal(h.controller.getSnapshotInputs().manual.unit1.organic,230.3);
  // The total never drifts, whatever share is typed next; the same amounts are not saved twice.
  await h.share(33.33);assert.deepEqual(h.usage(),['76.76','153.54']);await h.share(100);assert.deepEqual(h.usage(),['230.30','0.00']);
  assert.equal(total.total,'230.30');h.tick(700);await flush();assert.equal(h.saves.length,1);
});

test('a saved mismatch is offered as one button; another fuel\'s share leaves organic alone',async t=>{
  const h=await typedDay(t,{share:100});
  assert.deepEqual(h.usage(),['115.15','115.15']);assert.equal(h.apply.hidden,false);assert.match(h.apply.title,/230\.30t을 1호기 230\.30t · 2호기 0\.00t/);
  await h.share(80,'manure');h.tick(700);await flush();
  assert.deepEqual(h.usage(),['115.15','115.15']);assert.deepEqual(h.saves,[]);assert.deepEqual(h.shares(),[['2026-10-12',100,80]]);
  h.closings.length=0;await h.apply.fire('click');await flush();
  assert.deepEqual(h.usage(),['230.30','0.00']);assert.deepEqual(h.saved(),[['manual',230.3,0,148.38]]);
  assert.equal(h.shares().length,1);assert.deepEqual(h.closings,[CLOSE_12]);assert.equal(h.apply.hidden,true);
});

test('while editing, the split waits for 저장 and 원복 returns the typed amounts',async t=>{
  const h=await typedDay(t);
  await h.find('cfv5-manual-edit').fire('click');await h.share(100);h.tick(700);await flush();
  assert.deepEqual(h.usage(),['230.30','0.00']);assert.deepEqual(h.saves,[]);assert.throws(()=>h.controller.getSnapshotInputs(),/다시 나눈 유기성 사용량을 저장한 뒤 마감합니다/);
  await h.find('cfv5-manual-revert').fire('click');await flush();
  assert.deepEqual(h.usage(),['115.15','115.15']);assert.equal(h.controller.getSnapshotInputs().manual.unit1.organic,115.15);assert.equal(h.apply.hidden,false);
  await h.find('cfv5-manual-edit').fire('click');await h.apply.fire('click');await flush();assert.deepEqual(h.saves,[]);
  h.closings.length=0;await h.find('cfv5-manual-save').fire('click');await flush();
  assert.deepEqual(h.saved(),[['manual',230.3,0,148.38]]);assert.deepEqual(h.closings,[CLOSE_12]);assert.equal(h.controller.getSnapshotInputs().manual.unit2.organic,0);
});

test('a failed amount save blocks closing until 저장, and leaving the day at once still saves both',async t=>{
  const h=await typedDay(t);h.failSave=true;
  await h.share(80);h.tick(700);await flush();
  assert.equal(h.saves.length,1);assert.throws(()=>h.controller.getSnapshotInputs(),/다시 나눈 유기성 사용량을 저장한 뒤 마감합니다/);
  h.failSave=false;await h.find('cfv5-manual-save').fire('click');await flush();
  assert.equal(h.controller.getSnapshotInputs().manual.unit1.organic,184.24);
  await h.share(90);await useScope(h,{date:'2026-10-13',mode:'daily'});await flush();
  assert.deepEqual(h.saved().at(-1),['manual',207.27,23.03,148.38]);assert.deepEqual(h.shares().at(-1),['2026-10-12',90,50]);
});

test('a typed period is split on screen only and an automatic day keeps its own calculation',async t=>{
  const h=await typedDay(t);
  await useScope(h,{mode:'period',start:'2026-10-10T00:00',end:'2026-10-12T00:00'});await flush();
  await h.share(60);for(const ms of [700,300])if([...h.timers.values()].some(timer=>timer.ms===ms))h.tick(ms);await flush();
  assert.deepEqual(h.usage(),['138.18','92.12']);assert.deepEqual(h.saves,[]);assert.deepEqual(h.shares(),[]);assert.match(h.find('cfv5-manual-state').textContent,/60:40 배분 · 미저장/);
  const auto=mounted({receipt:30.12345,ratioServer:{saved:[]}});t.after(()=>auto.controller.dispose());await auto.ready();
  await useScope(auto,{date:'2026-10-12',mode:'daily'});auto.seed('saved-auto');await flush();
  const share=auto.container.querySelector('[data-cfv-ratio="organic"]');share.value='100';await share.fire('input');await flush();auto.tick(700);await flush();
  assert.equal(auto.find('cfv-ratio-organic-apply').hidden,true);assert.deepEqual(auto.saves,[]);assert.equal(auto.controller.getSnapshotInputs().organicUnit1Percent,100);
  assert.deepEqual([auto.find('cfv15-organic-usage').dataset.total,auto.find('cfv15-organic-usage').dataset.note],['7.21','']);
});

// COFIRING_REVIEW_V1 (2026-12-29): what the screen says about a finished day, and which inputs a closing uses.
const status=h=>[h.find('cfv11-status-line').textContent,h.find('cfv11-status-line').dataset.tone],chip=h=>[h.find('cfv-close-state').hidden,h.find('cfv-close-state').textContent,h.find('cfv-close-state').dataset.tone];
async function pastDay(t,options={}){
  const h=mounted({receipt:30.12345,...options});t.after(()=>h.controller.dispose());await h.ready();
  await useScope(h,{date:'2026-10-12',mode:'daily'});h.seed('saved-past');await flush();return h;
}

test('a result taken before midnight is not called complete after the day is over',async t=>{
  const h=mounted({receipt:30.12345});t.after(()=>h.controller.dispose());await h.ready();
  assert.deepEqual(status(h),['저장 결과 없음 · 계산하기를 누르세요','idle']);
  h.seed('saved-today');await flush();assert.deepEqual(status(h),['계산 완료 · 07:18 기준','success']);assert.equal(chip(h)[0],true,'오늘은 마감 상태를 표시하지 않는다');
  h.wallTime+=17*3600000;h.emitOld();await flush();
  assert.deepEqual(status(h),['하루 전체 결과가 아닙니다 · 2026-10-13 07:18 기준','notice']);
  assert.match(h.find('cfv52-summary-grid').innerHTML,/07:18까지 · 하루 전체 아님/);assert.doesNotMatch(h.find('cfv52-summary-grid').innerHTML,/마감 완료/);
  assert.deepEqual(chip(h),[false,'마감 전 · 계산하기를 누르면 마감도 저장됩니다','open']);
});

test('a past day says 조회일 종료, never 마감 완료, whether or not it has been closed',async t=>{
  const h=await pastDay(t);assert.deepEqual(status(h),['계산 완료 · 하루 전체','success']);
  const cards=h.find('cfv52-summary-grid').innerHTML;assert.match(cards,/조회일 종료/);assert.doesNotMatch(cards,/마감 완료/);
  assert.deepEqual(chip(h),[false,'마감 전 · 계산하기를 누르면 마감도 저장됩니다','open']);
  await useScope(h,{mode:'period',start:'2026-10-11T00:00',end:'2026-10-12T00:00'});assert.equal(chip(h)[0],true,'기간 계산에는 표시하지 않는다');
});

test('the day shows its saved closing, and says so when the numbers have moved since',async t=>{
  const result=plain((await pastDay(t)).controller.getResult()),total=value=>(Math.floor(value*100+.5)/100).toFixed(2)+'%';
  const h=await pastDay(t,{closedItem:{targetDate:'2026-10-12',updatedAt:'2026-10-13T00:05:00Z',savedByName:'검토 사용자',snapshot:{result}}});
  const before=result.combined.fuelRatios.total;assert.deepEqual(chip(h),[false,`마감 저장됨 · 종합 ${total(before)} · 10.13 09:05 검토 사용자`,'done']);
  h.receipt=60.12345;await h.find('cfv5-query').fire('click');await flush();
  const after=h.controller.getResult().combined.fuelRatios.total;assert.ok(after-before>1);
  assert.deepEqual(chip(h),[false,`마감 저장 뒤 값이 바뀜 · 종합 ${total(before)} → ${total(after)} · 계산하기를 누르면 다시 마감됩니다`,'changed']);
});

test('Calculate and 재조회 read the heat values again before using them',async t=>{
  const h=await pastDay(t),before=h.controller.getResult().units.unit1;h.events=[];
  for(const unit of ['unit1','unit2'])h.settings[unit].coal={calorific:6380,coefficient:1};
  await h.find('cfv5-query').fire('click');await flush();
  const after=h.controller.getResult().units.unit1;assert.equal(after.coal.quantity,before.coal.quantity);assert.ok(Math.abs(after.heats.coal/before.heats.coal-1.1)<1e-9);
  assert.equal(h.controller.getSnapshotInputs().settings.unit1.coal.calorific,6380);assert.ok(h.events.includes('settings.load'));assert.equal(h.posts.length,0);
  h.events=[];await h.find('cfv5-requery').fire('click');await flush();
  assert.equal(h.posts.length,1);assert.ok(h.events.indexOf('settings.load')>=0&&h.events.indexOf('settings.load')<h.events.indexOf('live.query'),h.events.join());
});

test('a heat value saved for another date reloads this date and never copies the typed value',async t=>{
  const h=await pastDay(t),before=h.controller.getResult().combined.fuelRatios.total;h.events=[];
  const typed=plain(h.settings);typed.unit1.coal.calorific=4000;
  await h.fire('cofiring:calorific-settings-saved',{effectiveDate:'2026-10-13',settings:typed});
  assert.deepEqual(h.events.filter(name=>name==='settings.load'),['settings.load']);
  assert.equal(h.controller.getResult().combined.fuelRatios.total,before);assert.equal(h.controller.getSnapshotInputs().settings.unit1.coal.calorific,5800);
  h.controller.dispose();assert.deepEqual(h.listeners['cofiring:calorific-settings-saved'],[]);
});

test('미이용산림 without a heat value names what to register and blocks the closing',async t=>{
  const h=await pastDay(t),input=h.container.querySelector('[data-cfv5-manual="unit1:forest"]');assert.ok(h.controller.getSnapshotInputs());
  input.value='20';h.container.dataset.cfvUsageInputMode='auto';await h.find('cfv5-query').fire('click');await flush();
  assert.match(status(h)[0],/입력값 확인 필요/);assert.throws(()=>h.controller.getSnapshotInputs(),/미이용산림 발열량이 없습니다\. \[발열량\/보정계수\] 탭의 \[발열량 조정\]/);
});
