import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import {commonWindowTags,supportedWindowAsset,validWindowSignal,calendarWindow,validCommonBounds,entryWindowStart,commonCaseSeed,commonIntentShape,COMMON_WINDOW_PREFIX} from '../functions/_shared/blower-common-window-policy-v1.js';
import {scheduledRuntimeRecoveryMetadata} from '../functions/_shared/blower-scheduled-recovery-v1.js';
import {createCommonWindowEngine} from '../functions/_shared/blower-common-window-engine-v1.js';
const require=createRequire(import.meta.url),ui=require('../maintenance/blower-unified-refresh.js');
const origin='2026-12-10T15:00:00.000Z',end='2026-12-11T15:00:00.000Z',start='2026-12-11T00:30:00.000Z',date='2026-12-11',observed='2026-12-12T03:00:00.000Z';
const tag='204HHL10AN621',signal=`GSPOGE.ABB_DCS.${tag}XB04`,calendar=calendarWindow(date,'DS',origin);
const asset={tag_number:tag,blower_type:'seal_pot',unit_no:'2',position_label:'#B',display_name:'#2 Seal Pot Blower #B',enabled:1,cycle_start_state:'pending',cycle_started_at:null,last_replacement_at:origin,cycle_start_revision:'replacement-auto-v3:cycle-1',cycle_runtime_revision:'runtime-1',cycle_runtime_anchor_at:observed,cycle_runtime_state:'stopped',cycle_runtime_hours:0,runtime_hours:0};
const row={id:'source-1',role:'BCO2',shift:'DS',work_date:date,sourceAliases:['legacy-source-1']};
const entry={id:'entry-1',time:'09:30',content:'Seal Pot Blower #B->#A 교체운전 실시\n- V-Belt 전량 교체 완료, #B Standby 상태'};
const key=JSON.stringify([row.id,tag,entry.id,0]),hash='a'.repeat(64);
function fixture(){
 const a={...asset};const auto={schemaVersion:3,normalizationVersion:4,timePrecision:'day',clockKnown:false,requiresRunRefresh:false,rangeTrackingAllowed:true,registeredRuntimeRange:true,rangeStartAt:end,completionClockConflict:false,eventId:'fact-1',replacementEventId:'owner-1',sourceLogId:row.id,sourceSnapshotSha256:hash};
 const source={schemaVersion:3,replacementAutoV3:true,normalizationVersion:4,currentCycle:true,timePrecision:'day',currentLastReplacementAt:origin,cycleStartRevision:a.cycle_start_revision,replacementEventId:'owner-1',sourceSnapshotSha256:hash,sourceKey:key,sourceWorkDate:date,sourceShift:'DS'};
 const owner={id:'owner-1',tag_number:tag,event_type:'replacement',event_date:origin,source_type:'shift_log_auto_v3'};
 const fact={id:'fact-1',tag_number:tag,event_type:'cycle_source_reconcile',source_type:'shift_log_auto_v3',created_at:observed,updated_at:observed,source_log_id:row.id,source_text:JSON.stringify(source)};
 const raw={assetTag:tag,dataParcTag:signal,requestId:'base-1',signalOnlyCycle:true,expectedCycleStartState:'legacy',expectedCycleStartedAt:''};
 const receipt={id:'dataparc_runtime:base-1',tag_number:tag,event_type:'runtime_correction',source_type:'dataparc_runtime',event_date:observed,created_at:observed,updated_at:observed,source_log_id:'base-1',source_text:JSON.stringify(raw)};
 const base={eventId:receipt.id,requestId:'base-1',startAt:end,observedAt:observed,state:'stopped',runtimeHours:0,runningSeconds:0};
 return {a,auto,owner,fact,source,receipt,raw,base,events:[owner,fact,receipt]};
}
test('all 27 registered equipment identities are supported, not arbitrary TAGs',()=>{
 assert.equal(commonWindowTags.length,27);assert.equal(new Set(commonWindowTags).size,27);
 for(const t of commonWindowTags){assert.equal(supportedWindowAsset(t),true);assert.equal(validWindowSignal(t,t==='104ETH03AN602'?'GSPOGE.ABB_DCS.003ETH03AN602XB04':`GSPOGE.ABB_DCS.${t}XB04`),true);}
 assert.equal(supportedWindowAsset('204HHL10AN999'),false);assert.equal(validWindowSignal(tag,'GSPOGE.ABB_DCS.204HHL10AN611XB04'),false);
 assert.equal(validWindowSignal('104ETH03AN602','GSPOGE.ABB_DCS.104ETH03AN602XB04'),false);
 assert.equal(validWindowSignal('104ETG30AN602','GSPOGE.ABB_DCS.103ETG30AN602XJ04'),true);
});
test('KST work-date bounds are conservative for day and night shifts',()=>{
 assert.deepEqual(calendar,{originAt:origin,endAt:end});assert.equal(calendarWindow(date,'NS',origin).endAt,'2026-12-12T15:00:00.000Z');
 assert.equal(calendarWindow('2026-02-30','DS','2026-03-01T15:00:00.000Z'),null);assert.equal(calendarWindow(date,'DS',start),null);
 assert.equal(validCommonBounds(origin,start,end,end),true);assert.equal(validCommonBounds(origin,start,end,origin),false);
 assert.equal(validCommonBounds(origin,start,'2026-12-11T14:59:00Z',end),false);
});
test('same approved work-item changeover clock is a lower bound, not a completion minute',()=>{
 assert.equal(entryWindowStart(entry,row,asset,calendar),start);
 assert.equal(entryWindowStart({...entry,time:'',content:'2. 9:30 '+entry.content.replace('->','→')},row,asset,calendar),start);
 assert.equal(entryWindowStart({...entry,time:'09:31',content:'09:30 '+entry.content},row,asset,calendar),null);
 assert.equal(entryWindowStart({...entry,content:entry.content.replace('#B->#A','#A->#B')},row,asset,calendar),null);
 assert.equal(entryWindowStart({...entry,content:entry.content.replace('#B Standby','#A Standby')},row,asset,calendar),null);
 assert.equal(entryWindowStart(entry,{...row,role:'BCO1'},asset,calendar),null);
 assert.equal(entryWindowStart(entry,{...row,shift:'NS'},asset,calendarWindow(date,'NS',origin)),null);
});
test('unambiguous date-only completion without a lower bound needs full work-date zero proof',()=>{
 const direct={id:'entry-1',content:`[${tag}] V-Belt 전량 교체 완료`};
 assert.equal(entryWindowStart(direct,row,asset,calendar),origin);
 assert.equal(entryWindowStart({...direct,content:'Seal Pot Blower #B V-Belt 교체 완료'},row,asset,calendar),origin);
 assert.equal(entryWindowStart({...direct,content:'V-Belt 교체 완료',tag},row,asset,calendar),origin);
 assert.equal(entryWindowStart({...direct,content:'V-Belt 교체 완료'},row,asset,calendar),null);
 assert.equal(entryWindowStart({...direct,content:`[${tag}] V-Belt 점검 및 Filter 교체 완료`},row,asset,calendar),null);
 for(const text of ['교체 예정','교체 취소','교체 완료 여부 미확인','교체 완료\n- 다른 작업','교체 완료 (지난 이력)'])assert.equal(entryWindowStart({...direct,content:`[${tag}] V-Belt ${text}`},row,asset,calendar),null);
});
test('copied, manually controlled, foreign and unrelated entries are never certified',()=>{
 for(const change of [{source:'previous-shift'},{inheritedFromDate:date},{importedFromLogId:'other'},{vBeltReplacement:{confirmed:false}},{tag:'204HHL10AN611'},{content:entry.content+'\n- 다른 작업'}])assert.equal(entryWindowStart({...entry,...change},row,asset,calendar),null);
 assert.equal(entryWindowStart({...entry,importedFromLogId:'legacy-source-1'},row,asset,calendar),start);
});
test('seed is pinned to the current approved source and unique successful append receipt',()=>{
 const f=fixture(),seed=commonCaseSeed(f.a,f.events,f.auto,(_a,_e,s)=>s===signal?f.base:null);
 assert.equal(seed.tag,tag);assert.equal(seed.signal,signal);assert.equal(seed.rangeStartAt,end);assert.equal(seed.sourceKey,key);assert.equal(seed.sourceHash,hash);assert.equal(seed.endAt,end);
 f.auto.rolePrioritySelection={version:1,timePrecision:'day',selectedCompletionAt:'',selectedSourceLogId:row.id,selectedSourceKey:key,selectedWorkDate:date,selectedShift:'DS',selectedRole:'BCO2'};
 assert.equal(commonCaseSeed(f.a,f.events,f.auto,()=>f.base).role,'BCO2');
});
test('changed receipt, completion clock, source or replacement owner fail closed',()=>{
 for(const modify of [f=>f.a.enabled=0,f=>f.a.cycle_start_state='started',f=>f.auto.clockKnown=true,f=>f.auto.completionClockConflict=true,f=>f.auto.rolePrioritySourceRevoked=true,f=>f.auto.sourceSnapshotSha256='b'.repeat(64),f=>f.owner.source_type='manual',f=>f.fact.updated_at='different',f=>f.base.startAt=start,f=>f.base.observedAt=start,f=>f.events.push({...f.owner,id:'duplicate'}),f=>{f.raw.dataParcTag='GSPOGE.ABB_DCS.204HHL10AN611XB04';f.receipt.source_text=JSON.stringify(f.raw)}]){
  const f=fixture();modify(f);assert.equal(commonCaseSeed(f.a,f.events,f.auto,()=>f.base),null);
 }
});
test('new saved-intent prefix is distinct and constrained to registered historical windows',()=>{
 const saved={request_id:'request-1',reuse_key:COMMON_WINDOW_PREFIX+'signal-only-v1:'+'a'.repeat(64),expected_cycle_runtime_revision:COMMON_WINDOW_PREFIX+'runtime-1',asset_tag:tag,dataparc_tag:signal,window_start:start,window_end:end,expected_last_replacement_at:origin,expected_cycle_start_revision:'signal-only-v1:cycle-1',expected_cycle_start_state:'legacy',expected_cycle_started_at:'',schema_version:1};
 assert.equal(commonIntentShape(saved),true);const meta=scheduledRuntimeRecoveryMetadata(saved).runtimeRecovery;assert.equal(meta.mode,'completion_window_zero');assert.equal(meta.windowPolicyVersion,2);
 for(const mod of [{asset_tag:'204HHL10AN999'},{dataparc_tag:'GSPOGE.ABB_DCS.204HHL10AN611XB04'},{window_end:'2026-12-11T14:59:00Z'},{expected_cycle_start_state:'started'},{reuse_key:'completion-window-recovery-v1:signal-only-v1:'+'a'.repeat(64)}])assert.equal(scheduledRuntimeRecoveryMetadata({...saved,...mod}).runtimeRecovery.mode,'invalid');
});
function uiAsset(){return {tagNumber:tag,blowerType:'seal_pot',enabled:true,dataParcTag:signal,lastReplacementAt:origin,cycleStartState:'pending',cycleStoredStartedAt:'',cycleStartRevision:asset.cycle_start_revision,cycleRuntimeRevision:'runtime-1',hasUnverifiedDataParcHistory:false,measurementRequired:false,cycleElapsedHours:0,runtimeHours:0,dataParcRuntimeBasis:{requestId:'base-1',dataParcTag:signal,startAt:end,observedAt:observed,requiredStartAt:origin,runtimeHours:0,runningSeconds:0,appendReady:true,coverageComplete:false,cycleBasisConfirmed:false},replacementAutoCycle:{schemaVersion:3,normalizationVersion:4,requiresRunRefresh:false,timePrecision:'day',clockKnown:false,completionClockConflict:false},completionWindowRecovery:{version:1,policyVersion:2,tagNumber:tag,originAt:origin,rangeStartAt:end,eligible:true,certificateOnly:true,startAt:start,endAt:end,windowStartAt:start,windowEndAt:end,dataParcTag:signal},cycleSourceReview:{code:'ROLE_PRIORITY_CLOCK_MISSING',cycleBasisConfirmed:false,measuredRangeMayContinue:true},runRuntime:{verified:true,source:'dataparc',measuredAt:observed,state:'stopped'},runtimeCoverageEvidence:{version:1,source:'dataparc',measurementVerified:true,requestId:'base-1',hours:0,startAt:end,observedAt:observed}};}
test('generic client plans a source-owned repair and refuses inconsistent bounds',()=>{
 const a=uiAsset(),now=new Date('2026-12-12T03:10:00Z');assert.deepEqual(ui.runtimeRecoveryPlan(a,now),{recoveryMode:'completion_window_zero',startAt:start,endAt:end,dataParcTag:signal});
 for(const change of [b=>b.completionWindowRecovery.tagNumber='204HHL10AN611',b=>b.completionWindowRecovery.originAt=start,b=>b.completionWindowRecovery.rangeStartAt=origin,b=>b.completionWindowRecovery.policyVersion=1,b=>b.completionWindowRecovery.eligible=false,b=>b.replacementAutoCycle.clockKnown=true,b=>b.dataParcRuntimeBasis.runtimeHours=2,b=>b.hasUnverifiedDataParcHistory=true]){const b=uiAsset();change(b);assert.equal(ui.runtimeRecoveryPlan(b,now),null);}
});
test('certificate engine retains immutable request, source, zero and append chain gates',()=>{
 const code=fs.readFileSync(new URL('../functions/_shared/blower-common-window-engine-v1.js',import.meta.url),'utf8');
 assert.match(code,/if \(!zeroWindow\(probe,raw\)\)/);assert.match(code,/proof\.snapshotJson !== recovery\.snapshot_json/);assert.match(code,/descendantOf\(proof,meta\.baseEventId\)/);assert.match(code,/exists\('blower_history_assets',asset\)/);assert.doesNotMatch(code,/UPDATE\s+blower_history_assets/i);
 const engine=createCommonWindowEngine({tag,signal,originAt:origin,startAt:start,endAt:end,rangeStartAt:end});assert.equal(engine.completionWindowRecoveryCandidate(null,[],null),null);assert.throws(()=>engine.validateCompletionWindowRecoveryView({completionWindowRecovery:true},{}),/조회 종류/);
});
