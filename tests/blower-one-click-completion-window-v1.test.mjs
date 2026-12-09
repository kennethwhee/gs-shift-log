import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {executeDataParcBatchWithCompletionWindow:run}=require('../maintenance/blower-unified-refresh.js');
const tag='204HHL10AN621', other='204HHL10AN631', start='2026-12-11T15:00:00.000Z', origin='2026-12-10T15:00:00.000Z', signal=`GSPOGE.ABB_DCS.${tag}XB04`;
const snap={tagNumber:tag,lastReplacementAt:origin,cycleStartState:'pending',cycleStartedAt:'',cycleStartRevision:'cycle-1',cycleRuntimeRevision:'runtime-1'};
function fixture(){
 const first={kind:'dataparc',snapshot:{...snap},asset:{tagNumber:tag,displayName:'Seal Pot 2B'},incremental:false,replacementAutoFresh:true,replacementAutoRange:true,dataParcTag:signal,startAt:start};
 const ordinary={kind:'dataparc',snapshot:{...snap,tagNumber:other},asset:{tagNumber:other,displayName:'Seal Pot 2C'},incremental:true};
 const result={tagNumber:tag,status:'complete',requestId:'first-1',cycleSnapshot:{...snap},dataParcTag:signal,message:'initial'};
 const ordinaryResult={tagNumber:other,status:'complete',requestId:'other-1',message:'ordinary'};
 const checkpoint={version:1,runtimeRecoveryVersion:1,tasks:[first,ordinary],createdBatch:{ok:true,atomic:true,batchVersion:1,requestedCount:2,results:[{assetTag:tag,item:{id:'first-1'},recoveryMode:null},{assetTag:other,item:{id:'other-1'},recoveryMode:null}]},outcomes:[]};
 const repair={kind:'dataparc_repair',snapshot:{...snap,cycleRuntimeRevision:'runtime-2'},asset:first.asset,recoveryMode:'completion_window_zero',incremental:false,dataParcTag:signal,startAt:'2026-12-11T00:30:00.000Z',endAt:start,recoveryProof:{dataParcRuntimeBasis:{requestId:'first-1',dataParcTag:signal,startAt:start,observedAt:'2026-12-12T03:00:00.000Z'}}};
 const irrelevant={...repair,snapshot:{...repair.snapshot,tagNumber:other}};
 return {first,ordinary,result,ordinaryResult,checkpoint,repair,irrelevant};
}
function harness(f, opts={}){
 let reads=0;const calls=[],checkpoints=[];
 const initial=opts.initial||[f.result,f.ordinaryResult];
 const io={runtimeCheckpoint:v=>checkpoints.push(v),assertWritable:()=>{},...opts.io};
 const execute=async(tasks,access)=>{
  calls.push(tasks);
  if(calls.length===1){access.runtimeCheckpoint(f.checkpoint);access.runtimeCheckpoint(null);return initial;}
  if(opts.secondError)throw opts.secondError;
  const second={...f.checkpoint,tasks,createdBatch:{...f.checkpoint.createdBatch,requestedCount:1,results:[{assetTag:tag,item:{id:'second-1'},recoveryMode:'completion_window_zero'}]},outcomes:[]};
  access.runtimeCheckpoint(second);
  const result={tagNumber:tag,requestId:'second-1',status:opts.wait?'waiting':'complete',recoveryMode:'completion_window_zero',message:'window'};
  if(!opts.wait)access.runtimeCheckpoint(null);
  return [result];
 };
 const read=async()=>{reads++;if(opts.readError)throw opts.readError;return {tasks:opts.plan||[f.repair,f.irrelevant]};};
 return {go:()=>run([f.first,f.ordinary],io,read,execute),calls,checkpoints,reads:()=>reads};
}
test('newly committed range gets one filtered second wave and unique result per asset',async()=>{const f=fixture(),h=harness(f);const r=await h.go();assert.equal(h.reads(),1);assert.equal(h.calls.length,2);assert.deepEqual(h.calls[1].map(x=>x.snapshot.tagNumber),[tag]);assert.equal(r.length,2);assert.equal(r[0].requestId,'second-1');assert.equal(r[0].completionFollowupInitialRequestId,'first-1');assert.equal(r[1],f.ordinaryResult);assert.equal(h.checkpoints.at(-1),null);});
test('ordinary refresh makes no extra plan read or query',async()=>{const f=fixture();f.first.replacementAutoRange=false;const h=harness(f);await h.go();assert.equal(h.reads(),0);assert.equal(h.calls.length,1);});
test('pending first batch is never followed by a second batch',async()=>{const f=fixture(),h=harness(f,{initial:[f.result,{...f.ordinaryResult,status:'waiting'}]});await h.go();assert.equal(h.reads(),0);assert.equal(h.calls.length,1);});
test('failed first result or mismatched accepted receipt is not eligible',async()=>{for(const result of [{status:'failed'},{requestId:'unowned'},{unchanged:true}]){const f=fixture(),h=harness(f,{initial:[{...f.result,...result},f.ordinaryResult]});await h.go();assert.equal(h.reads(),0);assert.equal(h.calls.length,1);}});
test('changed physical cycle, signal, receipt or ineligible current plan never creates followup',async()=>{for(const mutate of [r=>r.snapshot.cycleStartRevision='other',r=>r.snapshot.cycleRuntimeRevision='runtime-1',r=>r.dataParcTag='bad',r=>r.recoveryProof.dataParcRuntimeBasis.requestId='wrong',r=>r.recoveryProof.dataParcRuntimeBasis.observedAt='invalid',r=>r.recoveryMode='confirmed_gap']){const f=fixture();mutate(f.repair);const h=harness(f);await h.go();assert.equal(h.reads(),1);assert.equal(h.calls.length,1);}});
test('pending second wave replaces only its accepted checkpoint and preserves other outcomes',async()=>{const f=fixture(),h=harness(f,{wait:true});const r=await h.go(),cp=h.checkpoints.at(-1);assert.equal(r[0].status,'waiting');assert.deepEqual(cp.tasks.map(t=>t.snapshot.tagNumber),[tag,other]);assert.equal(cp.tasks[0].completionFollowupInitialRequestId,'first-1');assert.deepEqual(cp.createdBatch.results.map(x=>x.item.id),['second-1','other-1']);assert.deepEqual(cp.outcomes,[f.ordinaryResult]);});
test('read or definitive second-wave failure preserves initial receipt and unrelated result',async()=>{for(const opt of [{readError:Object.assign(new Error('read error'),{code:'INVALID_REFRESH_STATE'})},{secondError:Object.assign(new Error('server conflict'),{code:'CONFLICT',status:409})}]){const f=fixture(),h=harness(f,opt);const r=await h.go();assert.equal(r[0].status,'failed');assert.equal(r[0].requestId,'first-1');assert.match(r[0].message,/기본 RUN 저장 완료/);assert.equal(r[1],f.ordinaryResult);}});
test('authorization and uncertain create propagate without automatic retry',async()=>{for(const cause of [Object.assign(new Error('auth'),{status:403}),Object.assign(new Error('uncertain'),{code:'CREATE_RESULT_UNCONFIRMED'})]){const f=fixture(),h=harness(f,{secondError:cause});await assert.rejects(h.go(),err=>err===cause);assert.equal(h.calls.length,2);}});
