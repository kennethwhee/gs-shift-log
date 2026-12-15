/* Keep the two historical certificate engines unchanged. Generic jobs use a
 * separate immutable intent prefix and revalidate the current approved entry. */
import * as fbhe from './blower-completion-window-v1.js';
import * as seal from './blower-seal2a-completion-window-v1.js';
import { COMMON_WINDOW_PREFIX, supportedWindowAsset, validWindowSignal } from './blower-common-window-policy-v1.js';
import { loadCommonWindowEngine, commonEngineFromIntent } from './blower-common-window-engine-v1.js';
export { COMMON_WINDOW_PREFIX, supportedWindowAsset, validWindowSignal };
export const COMPLETION_WINDOW_PREFIX=fbhe.COMPLETION_WINDOW_PREFIX;
export const COMPLETION_WINDOW_TAG=fbhe.COMPLETION_WINDOW_TAG;
export const SEAL2A_WINDOW_TAG=seal.COMPLETION_WINDOW_TAG;
export const ensureCompletionWindowSchema=fbhe.ensureCompletionWindowSchema;
export const loadReviewedSeal2aWindowCandidate=seal.loadReviewedCompletionWindowCandidate;
const legacyEngine=tag=>tag===SEAL2A_WINDOW_TAG?seal:fbhe;
function fixedEngine(asset){
 const origin=Date.parse(asset?.last_replacement_at);
 if(asset?.tag_number===COMPLETION_WINDOW_TAG&&origin===Date.parse('2026-09-16T00:00:00+09:00'))return fbhe;
 if(asset?.tag_number===SEAL2A_WINDOW_TAG&&origin===Date.parse('2026-12-04T00:00:00+09:00'))return seal;
 return null;
}
export function completionWindowRecoveryCandidate(asset,...args){return legacyEngine(asset?.tag_number).completionWindowRecoveryCandidate(asset,...args);}
export function loadCompletionWindowProjection(db,asset,...args){return legacyEngine(asset?.tag_number).loadCompletionWindowProjection(db,asset,...args);}
export function loadCompletionWindowRecoveryReview(db,asset,...args){return legacyEngine(asset?.tag_number).loadCompletionWindowRecoveryReview(db,asset,...args);}
export async function loadCommonWindowState(db,asset,events,options={}){
 if(fixedEngine(asset)||!supportedWindowAsset(asset?.tag_number))return null;
 const engine=await loadCommonWindowEngine(db,asset,events,options);
 if(!engine)return null;
 const projection=await engine.loadCompletionWindowProjection(db,asset,events,options);
 const review=projection?null:await engine.loadCompletionWindowRecoveryReview(db,asset,events,options);
 const candidate=projection?null:engine.completionWindowRecoveryCandidate(asset,events,undefined,review);
 return {projection,review,candidate};
}
async function fullEvents(db,asset){
 if(!supportedWindowAsset(asset?.tag_number))return null;
 const result=await db.prepare('SELECT * FROM blower_history_events WHERE tag_number=? ORDER BY id LIMIT 2001').bind(asset.tag_number).all();
 return Array.isArray(result.results)&&result.results.length<=2000?result.results:null;
}
export async function persistCompletionWindowRecoveryReview(db,asset,events,options={}){
 const fixed=fixedEngine(asset);if(fixed)return fixed.persistCompletionWindowRecoveryReview(db,asset,events,options);
 if(asset?.cycle_start_state!=='pending'||!String(asset?.cycle_start_revision||'').startsWith('replacement-auto-v3:'))return null;
 const rows=Array.isArray(events)?events:await fullEvents(db,asset);if(!rows)return null;
 const engine=await loadCommonWindowEngine(db,asset,rows,options);
 return engine?engine.persistCompletionWindowRecoveryReview(db,asset,rows,options):null;
}
export async function loadCompletionWindowRecoveryProof(db,asset,options={}){
 const fixed=fixedEngine(asset);if(fixed)return fixed.loadCompletionWindowRecoveryProof(db,asset,options);
 const rows=await fullEvents(db,asset),engine=rows&&await loadCommonWindowEngine(db,asset,rows,options);
 if(!engine)throw Object.assign(new Error('자동 정지 검증의 승인 원문과 현재 RUN 근거가 일치하지 않습니다.'),{code:'BLOWER_COMPLETION_WINDOW_PROOF_REQUIRED',status:409});
 const proof=await engine.loadCompletionWindowRecoveryProof(db,asset,options);
 return {...proof,completionWindowPrefix:COMMON_WINDOW_PREFIX,commonEngine:engine};
}
const proofEngine=proof=>proof?.completionWindowPrefix===COMMON_WINDOW_PREFIX?proof.commonEngine:legacyEngine(proof?.asset?.tag_number);
export function validateCompletionWindowRecoveryView(body,proof){return proofEngine(proof).validateCompletionWindowRecoveryView(body,proof);}
export function completionWindowQueueStatements(db,proof,...args){return proofEngine(proof).completionWindowQueueStatements(db,proof,...args);}
export function validCompletionWindowReuse(db,id,proof){return proofEngine(proof).validCompletionWindowReuse(db,id,proof);}
export async function applyCompletionWindowRecovery(db,user,body,adapters){
 if(!String(user?.employeeNo??'').trim()||typeof body?.requestId!=='string'||!body.requestId.trim()||body.requestId.trim().length>200)
   return fbhe.applyCompletionWindowRecovery(db,user,body,adapters);
 const requestId=body.requestId.trim(),intent=await fbhe.loadCompletionWindowIntent(db,requestId);
 let original=null;try{original=JSON.parse(intent?.snapshot_json||'null')?.asset;}catch{}
 if(intent && !fixedEngine(original)){
   const engine=commonEngineFromIntent(intent);
   if(!engine)return Response.json({ok:false,code:'BLOWER_COMPLETION_WINDOW_PROOF_REQUIRED',message:'저장된 정지 검증 근거가 일치하지 않습니다.'},{status:409,headers:{'Cache-Control':'no-store'}});
   return engine.applyCompletionWindowRecovery(db,user,body,adapters);
 }
 return legacyEngine(intent?.asset_tag).applyCompletionWindowRecovery(db,user,body,adapters);
}
