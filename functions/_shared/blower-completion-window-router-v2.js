/* Dispatch approved historical cases without modifying the existing FBHE engine.
 * A request's stored intent, not an arbitrary browser asset, selects the apply path. */
import * as fbhe from './blower-completion-window-v1.js';
import * as seal from './blower-seal2a-completion-window-v1.js';
export const COMPLETION_WINDOW_PREFIX = fbhe.COMPLETION_WINDOW_PREFIX;
export const COMPLETION_WINDOW_TAG = fbhe.COMPLETION_WINDOW_TAG;
export const SEAL2A_WINDOW_TAG = seal.COMPLETION_WINDOW_TAG;
const engine = tag => tag===SEAL2A_WINDOW_TAG?seal:fbhe;
export const ensureCompletionWindowSchema = fbhe.ensureCompletionWindowSchema;
export const loadReviewedSeal2aWindowCandidate = seal.loadReviewedCompletionWindowCandidate;
export function completionWindowRecoveryCandidate(asset,...args){return engine(asset?.tag_number).completionWindowRecoveryCandidate(asset,...args);}
export function loadCompletionWindowProjection(db,asset,...args){return engine(asset?.tag_number).loadCompletionWindowProjection(db,asset,...args);}
export function loadCompletionWindowRecoveryReview(db,asset,...args){return engine(asset?.tag_number).loadCompletionWindowRecoveryReview(db,asset,...args);}
export function persistCompletionWindowRecoveryReview(db,asset,...args){return engine(asset?.tag_number).persistCompletionWindowRecoveryReview(db,asset,...args);}
export function loadCompletionWindowRecoveryProof(db,asset,...args){return engine(asset?.tag_number).loadCompletionWindowRecoveryProof(db,asset,...args);}
export function validateCompletionWindowRecoveryView(body,proof){return engine(proof?.asset?.tag_number).validateCompletionWindowRecoveryView(body,proof);}
export function completionWindowQueueStatements(db,proof,...args){return engine(proof?.asset?.tag_number).completionWindowQueueStatements(db,proof,...args);}
export function validCompletionWindowReuse(db,id,proof){return engine(proof?.asset?.tag_number).validCompletionWindowReuse(db,id,proof);}
export async function applyCompletionWindowRecovery(db,user,body,adapters){
  if(!String(user?.employeeNo??'').trim() || typeof body?.requestId!=='string' || !body.requestId.trim() || body.requestId.trim().length>200)
    return fbhe.applyCompletionWindowRecovery(db,user,body,adapters);
  const intent=await fbhe.loadCompletionWindowIntent(db,body.requestId.trim());
  return engine(intent?.asset_tag).applyCompletionWindowRecovery(db,user,body,adapters);
}
