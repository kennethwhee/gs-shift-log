// COFIRING_BIO_OVER_CONFIRM_V1 (사용자 12-21 03:40): 수치 수정 표에서 최종 Bio 합계를 실제 Bio 합계보다 많게 하려면
// 예/아니오로 확인 — 엔진은 표시(bioIncreaseConfirmed)가 있을 때만 허용하고, 저장·다시 읽기·마감 검증도 그 표시를 따른다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import * as periodApi from '../functions/api/cofiring-period-adjustments.js';
import * as morningApi from '../functions/api/morning-meeting-cofiring-adjustments.js';
import {database, packet, call, stored, spec, DATE, adjust, clone} from './helpers/cofiring-review-fixture.mjs';

const period = {start:spec.startLocal, end:spec.endLocal};
// 이 시험 자료의 실제 Bio는 1호기 44 t + 2호기 49 t = 93 t → 1호기 50 t로 6 t 많게
const over = () => ({finalCoalUnit1:402.5, finalCoalUnit2:426, finalBioUnit1:50, finalBioUnit2:49});
const entry = (extra={}) => ({mode:'manual_table', fromUnit:null, bioTransferTons:0, ...over(), maxBioTpd:null, excludedBioTons:0, note:'', ...extra});
const saveBody = (adjustment, revision=0) => ({action:'save', ...period, adjustment, expectedRevision:revision, requestId:randomUUID()});
const near = (actual, expected, tolerance=1e-9) => assert.ok(Number.isFinite(actual) && Math.abs(actual-expected) <= tolerance, `${actual} should equal ${expected}`);
async function periodCall(db, {method='GET', body}={}) {
  const url = new URL('https://review.invalid/api/cofiring-period-adjustments');
  url.searchParams.set('start', period.start); url.searchParams.set('end', period.end);
  const request = new Request(url, {method, headers:{Authorization:'Bearer valid', 'Content-Type':'application/json', 'X-ShiftLog-Client':'desktop'},
    ...(method==='POST' ? {body:JSON.stringify(body)} : {})});
  const response = await periodApi.onRequest({request, env:{DB:db}});
  return {status:response.status, payload:await response.json()};
}
async function morningCall(db, body) {
  const request = new Request('https://review.invalid/api/morning-meeting-cofiring-adjustments', {method:'POST',
    headers:{Authorization:'Bearer valid', 'Content-Type':'application/json', 'X-ShiftLog-Client':'desktop'}, body:JSON.stringify(body)});
  const response = await morningApi.onRequestPost({request, env:{DB:db}});
  return {status:response.status, payload:await response.json()};
}

test('engine: a Bio total above the measured total needs an explicit allowBioIncrease and is marked with the added tons', () => {
  const {result:raw, settings} = packet().snapshot;
  const refused = adjust.adjustTable(raw, settings, over());
  assert.equal(refused.ok, false); assert.equal(refused.code, 'BIO_OVER_ACTUAL');
  assert.equal(refused.message, '최종 Bio 합계는 실제 Bio 사용량 합계를 초과할 수 없습니다.');
  near(refused.originalBio, 93); near(refused.finalBio, 99);
  const allowed = adjust.adjustTable(raw, settings, over(), {allowBioIncrease:true});
  assert.equal(allowed.ok, true, allowed.message);
  assert.equal(allowed.adjustment.mode, 'manual_table');
  assert.equal(allowed.adjustment.bioIncreaseConfirmed, true);
  assert.equal(allowed.adjustment.addedBioTons, 6); assert.equal(allowed.adjustment.excludedBioTons, 0);
  assert.equal(allowed.result.units.unit1.bio.quantity, 50); assert.equal(allowed.result.units.unit1.coal.quantity, 402.5);
  // 기존 0.011 t 허용 범위 안은 표시하지 않음, 실제 이하도 표시 없음
  const within = adjust.adjustTable(raw, settings, {...over(), finalBioUnit1:44.011}, {allowBioIncrease:true});
  assert.equal(within.ok, true); assert.equal(Object.hasOwn(within.adjustment, 'bioIncreaseConfirmed'), false);
  assert.equal(Object.hasOwn(within.adjustment, 'addedBioTons'), false);
});

test('engine: a confirmed table keeps Coal/ratio edits and lowering; raising Bio further needs a new Yes', () => {
  const {result:raw, settings} = packet().snapshot;
  const confirmed = adjust.adjustTable(raw, settings, over(), {allowBioIncrease:true}).result;
  const coal = adjust.editTableValue(raw, settings, confirmed, 'unit2', 'coal', 420);
  assert.equal(coal.ok, true, coal.message); assert.equal(coal.adjustment.bioIncreaseConfirmed, true);
  assert.equal(coal.result.units.unit1.bio.quantity, 50);
  const more = adjust.editTableValue(raw, settings, confirmed, 'unit1', 'bio', 55);
  assert.equal(more.ok, false); assert.equal(more.code, 'BIO_OVER_ACTUAL');
  const yes = adjust.editTableValue(raw, settings, confirmed, 'unit1', 'bio', 55, {allowBioIncrease:true});
  assert.equal(yes.ok, true, yes.message); assert.equal(yes.adjustment.addedBioTons, 11);
  const less = adjust.editTableValue(raw, settings, confirmed, 'unit1', 'bio', 47);
  assert.equal(less.ok, true, less.message); assert.equal(less.adjustment.addedBioTons, 3);
  const back = adjust.editTableValue(raw, settings, confirmed, 'unit1', 'bio', 44);
  assert.equal(back.ok, true, back.message); assert.equal(Object.hasOwn(back.adjustment, 'bioIncreaseConfirmed'), false);
  // 표시 없는 표에서 늘리면 예전처럼 거절
  const plain = adjust.adjustTable(raw, settings, {finalCoalUnit1:406, finalCoalUnit2:426, finalBioUnit1:44, finalBioUnit2:49}).result;
  assert.equal(adjust.editTableValue(raw, settings, plain, 'unit1', 'bio', 50).code, 'BIO_OVER_ACTUAL');
});

test('engine: a saved replay needs the stored mark, and other adjustment modes never accept it', () => {
  const {result:raw, settings} = packet().snapshot;
  const marked = adjust.resolveAdjustment(raw, settings, entry({bioIncreaseConfirmed:true}));
  assert.equal(marked.ok, true, marked.message); assert.equal(marked.result.units.unit1.bio.quantity, 50);
  assert.equal(adjust.resolveAdjustment(raw, settings, entry()).ok, false, 'the same values without the mark are refused');
  assert.equal(adjust.resolveAdjustment(raw, settings, {mode:'manual_final', finalBioUnit1:50, finalBioUnit2:49, bioIncreaseConfirmed:true}).ok, false);
});

test('API: stores the mark for manual tables only and rejects a non-boolean mark or other modes', async t => {
  const db = database(t);
  const saved = await periodCall(db, {method:'POST', body:saveBody(entry({bioIncreaseConfirmed:true}))});
  assert.equal(saved.status, 200, JSON.stringify(saved.payload));
  assert.equal(saved.payload.adjustment.bioIncreaseConfirmed, true);
  assert.deepEqual((await periodCall(db)).payload.adjustment, entry({bioIncreaseConfirmed:true}));
  for (const bad of ['true', 1, null, {}]) {
    const response = await periodCall(db, {method:'POST', body:saveBody(entry({bioIncreaseConfirmed:bad}), 1)});
    assert.equal(response.status, 400, 'accepted ' + JSON.stringify(bad));
  }
  const otherMode = {mode:'manual_final', fromUnit:null, bioTransferTons:0, finalBioUnit1:25, finalBioUnit2:35, maxBioTpd:null, excludedBioTons:0, note:'', bioIncreaseConfirmed:true};
  assert.equal((await periodCall(db, {method:'POST', body:saveBody(otherMode, 1)})).status, 400);
  const unmarked = await periodCall(db, {method:'POST', body:saveBody(entry({bioIncreaseConfirmed:false}), 1)});
  assert.equal(unmarked.status, 200, JSON.stringify(unmarked.payload));
  assert.equal(Object.hasOwn(unmarked.payload.adjustment, 'bioIncreaseConfirmed'), false);
});

test('closing: a confirmed manual table above the measured Bio closes; the same values without the mark are refused', async t => {
  {
    const db = database(t), body = packet(), original = clone(body.snapshot.result);
    const preview = adjust.adjustTable(original, body.snapshot.settings, over(), {allowBioIncrease:true});
    assert.equal(preview.ok, true, preview.message); body.snapshot.result = preview.result;
    const response = await call(db, {body}); assert.equal(response.status, 200, JSON.stringify(response.payload));
    const snapshot = JSON.parse(stored(db).snapshot_json);
    assert.equal(snapshot.result.adjustment.bioIncreaseConfirmed, true); assert.equal(snapshot.result.units.unit1.bio.quantity, 50);
    assert.equal(snapshot.originalResult.units.unit1.bio.quantity, original.units.unit1.bio.quantity, 'the measured source stays as the original');
  }
  {
    const db = database(t), body = packet();
    const preview = adjust.adjustTable(body.snapshot.result, body.snapshot.settings, over(), {allowBioIncrease:true});
    delete preview.result.adjustment.bioIncreaseConfirmed; body.snapshot.result = preview.result;
    const response = await call(db, {body}); assert.equal(response.status, 400, JSON.stringify(response.payload));
    assert.equal(stored(db), undefined);
  }
});

test('closed GET projects a confirmed saved manual table above the measured Bio', async t => {
  const db = database(t), body = packet();
  const closed = await call(db, {body}); assert.equal(closed.status, 200, JSON.stringify(closed.payload));
  const save = await periodCall(db, {method:'POST', body:saveBody(entry({bioIncreaseConfirmed:true}))});
  assert.equal(save.status, 200, JSON.stringify(save.payload));
  const projected = await call(db, {method:'GET', query:'?targetDate=' + DATE});
  assert.equal(projected.status, 200); assert.equal(projected.payload.item.adjustmentApplied, true);
  assert.equal(projected.payload.item.effectiveResult.units.unit1.bio.quantity, 50);
  assert.equal(projected.payload.item.effectiveAdjustment.bioIncreaseConfirmed, true);
});

test('the retained morning save adapter forwards the mark to the shared adjustment', async t => {
  const db = database(t);
  const saved = await morningCall(db, {targetDate:DATE, adjustment:entry({bioIncreaseConfirmed:true})});
  assert.equal(saved.status, 200, JSON.stringify(saved.payload));
  assert.equal(saved.payload.adjustment.bioIncreaseConfirmed, true);
  assert.equal((await periodCall(db)).payload.adjustment.bioIncreaseConfirmed, true);
});
