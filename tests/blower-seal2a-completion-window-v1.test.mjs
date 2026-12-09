import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { matchesSeal2aApprovedEntry, COMPLETION_WINDOW_START, COMPLETION_WINDOW_END, completionWindowRecoveryCandidate } from '../functions/_shared/blower-seal2a-completion-window-v1.js';
import { scheduledRuntimeRecoveryMetadata } from '../functions/_shared/blower-scheduled-recovery-v1.js';
const require=createRequire(import.meta.url);
const ui=require('../maintenance/blower-unified-refresh.js');
const tag='204HHL10AN611',signal=`GSPOGE.ABB_DCS.${tag}XB04`;
const origin='2026-12-03T15:00:00.000Z',start='2026-12-04T00:30:00.000Z',end='2026-12-04T15:00:00.000Z';
const body='Seal Pot Blower #A->#B 교체운전 실시\n- V-Belt 전량 교체 완료, #A Standby 상태';
const entry={id:'entry-1',time:'09:30',content:body};
test('reviewed Seal Pot 2A work item accepts separate or inline original time only',()=>{
 assert.equal(matchesSeal2aApprovedEntry(entry,'source-1'),true);
 assert.equal(matchesSeal2aApprovedEntry({...entry,time:'',content:'2. 09:30 '+body.replace('->','→')},'source-1'),true);
 assert.equal(matchesSeal2aApprovedEntry({...entry,time:'',content:body},'source-1'),false);
 assert.equal(matchesSeal2aApprovedEntry({...entry,time:'09:31'},'source-1'),false);
 assert.equal(matchesSeal2aApprovedEntry({...entry,content:body.replace('#A->#B','#B->#A')},'source-1'),false);
 assert.equal(matchesSeal2aApprovedEntry({...entry,content:body.replace('교체 완료','교체 예정')},'source-1'),false);
 assert.equal(matchesSeal2aApprovedEntry({...entry,content:body+'\n- 10:30 재기동'},'source-1'),false);
 assert.equal(matchesSeal2aApprovedEntry({...entry,vBeltReplacement:{confirmed:false}},'source-1'),false);
 assert.equal(matchesSeal2aApprovedEntry({...entry,source:'previous-shift'},'source-1'),false);
 assert.equal(matchesSeal2aApprovedEntry({...entry,importedFromLogId:'foreign'},'source-1'),false);
 assert.equal(matchesSeal2aApprovedEntry({...entry,importedFromLogId:'alias'},'source-1',['alias']),true);
 assert.equal(COMPLETION_WINDOW_START,start);assert.equal(COMPLETION_WINDOW_END,end);
 assert.equal((Date.parse(end)-Date.parse(start))/3600000,14.5);
});
function metadata(assetTag=tag,dataParcTag=signal){return {request_id:'request-1',reuse_key:'completion-window-recovery-v1:signal-only-v1:'+'a'.repeat(64),
 expected_cycle_runtime_revision:'completion-window-recovery-v1:runtime-1',asset_tag:assetTag,dataparc_tag:dataParcTag,
 window_start:start,window_end:end,expected_last_replacement_at:origin,expected_cycle_start_revision:'signal-only-v1:cycle-1',
 expected_cycle_start_state:'legacy',expected_cycle_started_at:'',schema_version:1};}
test('saved-intent routing accepts reviewed signal and rejects wrong or unrelated assets',()=>{
 assert.equal(scheduledRuntimeRecoveryMetadata(metadata()).runtimeRecovery.mode,'completion_window_zero');
 assert.equal(scheduledRuntimeRecoveryMetadata(metadata(tag,'GSPOGE.ABB_DCS.204HHL10AN621XB04')).runtimeRecovery.mode,'invalid');
 assert.equal(scheduledRuntimeRecoveryMetadata(metadata('204HHL10AN621','GSPOGE.ABB_DCS.204HHL10AN621XB04')).runtimeRecovery.mode,'invalid');
 const old={...metadata('204HHL60AP631','GSPOGE.ABB_DCS.204HHL60AP631XB04'),expected_last_replacement_at:'2026-09-15T15:00:00.000Z',window_start:'2026-09-16T00:23:00.000Z',window_end:'2026-09-16T15:00:00.000Z'};
 assert.equal(scheduledRuntimeRecoveryMetadata(old).runtimeRecovery.mode,'completion_window_zero');
});
const observed='2026-12-09T04:54:00.000Z';
function fixture(){return {tagNumber:tag,blowerType:'seal_pot',enabled:true,dataParcTag:signal,lastReplacementAt:origin,
 cycleStartState:'pending',cycleStoredStartedAt:'',cycleStartRevision:'cycle-1',cycleRuntimeRevision:'runtime-1',
 hasUnverifiedDataParcHistory:false,measurementRequired:false,cycleElapsedHours:0,runtimeHours:0,
 dataParcRuntimeBasis:{requestId:'base-1',dataParcTag:signal,startAt:end,observedAt:observed,requiredStartAt:origin,
 runtimeHours:0,runningSeconds:0,appendReady:true,coverageComplete:false,cycleBasisConfirmed:false},
 replacementAutoCycle:{schemaVersion:3,normalizationVersion:4,requiresRunRefresh:false,timePrecision:'day',clockKnown:false,completionClockConflict:false},
 completionWindowRecovery:{version:1,eligible:true,certificateOnly:true,startAt:start,endAt:end,windowStartAt:start,windowEndAt:end,dataParcTag:signal},
 cycleSourceReview:{code:'ROLE_PRIORITY_CLOCK_MISSING',cycleBasisConfirmed:false,measuredRangeMayContinue:true},
 runRuntime:{verified:true,source:'dataparc',measuredAt:observed,state:'stopped'},
 runtimeCoverageEvidence:{version:1,source:'dataparc',measurementVerified:true,requestId:'base-1',hours:0,startAt:end,observedAt:observed}};}
test('entire-refresh planner selects only the reviewed 14.5h gap; never substitutes legacy May basis',()=>{
 const now=new Date('2026-12-09T05:00:00Z'),a=fixture();
 assert.deepEqual(ui.runtimeRecoveryPlan(a,now),{recoveryMode:'completion_window_zero',startAt:start,endAt:end,dataParcTag:signal});
 for(const modify of [a=>a.tagNumber='204HHL10AN621',a=>a.dataParcTag='GSPOGE.ABB_DCS.204HHL10AN621XB04',
  a=>a.lastReplacementAt='2026-12-02T15:00:00Z',a=>a.completionWindowRecovery.eligible=false,
  a=>a.completionWindowRecovery.startAt='2026-12-04T00:29:00Z',a=>a.completionWindowRecovery.endAt='2026-12-04T14:59:00Z',
  a=>a.dataParcRuntimeBasis.startAt='2026-12-04T14:59:00Z',a=>a.replacementAutoCycle.clockKnown=true,
  a=>a.replacementAutoCycle.completionClockConflict=true,a=>a.hasUnverifiedDataParcHistory=true,a=>a.cycleElapsedHours=1]){
  const wrong=fixture();modify(wrong);assert.equal(ui.runtimeRecoveryPlan(wrong,now),null);
 }
});
test('a positive certificate must match current measured runtime, owner, source and zero-window boundaries',()=>{
 const a=fixture();delete a.cycleSourceReview;a.actualLastReplacementAt='';a.cycleRuntimeAnchorAt=observed;
 Object.assign(a.replacementAutoCycle,{sourceLogId:'source-1',sourceSnapshotSha256:'b'.repeat(64)});
 Object.assign(a.runtimeCoverageEvidence,{durationEquivalent:true,durationVerified:true,coverageComplete:true,completionClockKnown:false,completionWindowCertificateId:'cert-1',missingLeadingSeconds:0});
 a.completionWindowProof={version:1,kind:'completion_window_zero',durationVerified:true,completionClockKnown:false,certificateOnly:true,windowStartAt:start,windowEndAt:end,certificateEventId:'cert-1',requestId:'proof-1',runtimeRequestId:'base-1',runtimeRevision:'runtime-1',baseEventId:'base-event-1',cycleStartRevision:'cycle-1',dataParcTag:signal,sourceLogId:'source-1',sourceSnapshotSha256:'b'.repeat(64)};
 assert.equal(ui.verifiedCompletionWindow(a),a.completionWindowProof);
 for(const modify of [a=>a.completionWindowProof.windowStartAt=end,a=>a.completionWindowProof.runtimeRevision='old',
  a=>a.runtimeCoverageEvidence.completionWindowCertificateId='bad',a=>a.replacementAutoCycle.sourceSnapshotSha256='c'.repeat(64),a=>a.actualLastReplacementAt=origin,a=>a.cycleElapsedHours=1]){
  const wrong=structuredClone(a);modify(wrong);assert.equal(ui.verifiedCompletionWindow(wrong),null);
 }
});
test('server candidate is fail closed without an actual approved cycle and append receipt',()=>{
 assert.equal(completionWindowRecoveryCandidate(null,[]),null);
 assert.equal(completionWindowRecoveryCandidate({tag_number:tag,blower_type:'seal_pot',enabled:1,last_replacement_at:origin,cycle_start_state:'pending'},[],{}),null);
});
test('new engine only certifies a duration; immutable asset and predecessor guards remain',()=>{
 const code=fs.readFileSync(new URL('../functions/_shared/blower-seal2a-completion-window-v1.js',import.meta.url),'utf8');
 assert.match(code,/if \(!zeroWindow\(probe,raw\)\)/);
 assert.match(code,/sourceSnapshotSha256 !== proof\.automatic\.sourceSnapshotSha256/);
 assert.match(code,/exists\('blower_history_assets',asset\),eventsEqual\(COMPLETION_WINDOW_TAG,\[\.\.\.proof\.events,certificate\]\)/);
 assert.doesNotMatch(code,/UPDATE\s+blower_history_assets/i);
 assert.match(code,/descendantOf\(proof,meta\.baseEventId\)/);
});
