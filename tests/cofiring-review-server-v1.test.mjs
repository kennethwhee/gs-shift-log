// COFIRING_REVIEW_V1 · 혼소율 네 탭 점검(2026-12-29) — 마감 데이터 월 목록과 마감 저장 확인
import test from 'node:test';
import assert from 'node:assert/strict';
import { database, call, stored, packet, expect, DATE } from './helpers/cofiring-review-fixture.mjs';
import { settingsDifferences, settingsMismatchMessage } from '../functions/_shared/cofiring-saved-settings.js';
import { missingClosedDates } from '../functions/_shared/cofiring-closed-month-view.js';

const NEXT = '2026-09-11', MONTH = '?month=2026-09';
const near = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 1e-6, `${message || ''} ${actual} ≠ ${expected}`);
const SETTINGS = packet().snapshot.settings;
function saveHeat(db, date, change = {}) {
  db.raw.exec(`CREATE TABLE IF NOT EXISTS cofiring_calculation_settings_history(id INTEGER PRIMARY KEY AUTOINCREMENT,effective_date TEXT NOT NULL,
    settings_json TEXT NOT NULL,request_id TEXT NOT NULL UNIQUE,updated_by_id TEXT NOT NULL,updated_by_name TEXT NOT NULL,updated_at TEXT NOT NULL)`);
  const settings = structuredClone(SETTINGS);
  for (const [fuel, value] of Object.entries(change)) for (const unit of ['unit1', 'unit2']) settings[unit][fuel] = {...settings[unit][fuel], ...value};
  db.raw.prepare('INSERT INTO cofiring_calculation_settings_history(effective_date,settings_json,request_id,updated_by_id,updated_by_name,updated_at) VALUES(?,?,?,?,?,?)')
    .run(date, JSON.stringify(settings), crypto.randomUUID(), '9000001', '검토 사용자', '2026-09-12T00:00:00Z');
  return settings;
}
function saveAdjustment(db, endLocal, entry, {revision = 1} = {}) {
  db.raw.exec(`CREATE TABLE IF NOT EXISTS cofiring_period_adjustment_history(period_key TEXT NOT NULL,start_local TEXT NOT NULL,end_local TEXT NOT NULL,revision INTEGER NOT NULL,
    cleared INTEGER NOT NULL DEFAULT 0,adjustment_json TEXT,request_id TEXT NOT NULL UNIQUE,updated_by_id TEXT NOT NULL,updated_by_name TEXT NOT NULL,updated_at TEXT NOT NULL,PRIMARY KEY(period_key,revision))`);
  const start = DATE + 'T00:00';
  db.raw.prepare('INSERT INTO cofiring_period_adjustment_history VALUES(?,?,?,?,?,?,?,?,?,?)')
    .run(`${start}|${endLocal}`, start, endLocal, revision, entry ? 0 : 1, entry ? JSON.stringify(entry) : null, crypto.randomUUID(), '9000001', '검토 사용자', '2026-09-12T00:00:00Z');
}
const close = async db => { const result = await call(db); assert.equal(result.status, 200, JSON.stringify(result.payload)); return result.payload.item; };
const list = async (db, query = MONTH) => { const result = await call(db, {method: 'GET', query}); assert.equal(result.status, 200); return result.payload; };
const detail = async db => (await call(db, {method: 'GET', query: '?targetDate=' + DATE})).payload.item;
// 1호기 Bio를 5 t 줄이고 그 열량만큼 Coal을 늘린 수치 수정
function tableAdjustment() {
  const {unit1, unit2} = packet().snapshot.result.units, heat = SETTINGS.unit1;
  return {mode: 'manual_table', fromUnit: null, bioTransferTons: 0, finalBioUnit1: unit1.bio.quantity - 5, finalBioUnit2: unit2.bio.quantity,
    finalCoalUnit1: unit1.coal.quantity + 5 * heat.bio.calorific / heat.coal.calorific, finalCoalUnit2: unit2.coal.quantity, maxBioTpd: null, excludedBioTons: 5, note: ''};
}
const totals = effective => Object.values(effective.unit1.heats).concat(Object.values(effective.unit2.heats)).reduce((sum, value) => sum + value, 0);

test('month list alone carries the same final values as the day detail', async t => {
  const db = database(t); await close(db); saveAdjustment(db, NEXT + 'T00:00', tableAdjustment());
  const item = (await list(db)).items[0], day = await detail(db), shown = day.effectiveResult;
  assert.equal(day.adjustmentApplied, true); assert.equal(item.adjustmentApplied, true, '다음 날 00:00까지 저장된 하루 조정도 표시한다');
  near(item.effective.combined.totalRatio, shown.combined.fuelRatios.total); near(item.effective.combined.bioRatio, shown.combined.fuelRatios.bio);
  for (const unit of ['unit1', 'unit2']) {
    for (const fuel of ['coal', 'bio', 'organic', 'manure']) { near(item.effective[unit][fuel], shown.units[unit][fuel].quantity, unit + fuel); near(item.effective[unit].heats[fuel], shown.units[unit].heats[fuel], unit + fuel); }
    near(item.effective[unit].totalRatio, shown.units[unit].fuelRatios.total);
  }
  assert.ok(totals(item.effective) > 0); assert.notEqual(item.effective.unit1.bio, item.summary.unit1.bio, '목록의 마감 원본은 바꾸지 않는다');
  near(item.summary.unit1.bio, packet().summary.unit1.bio);

  saveAdjustment(db, NEXT + 'T00:00', null, {revision: 2});
  const cleared = (await list(db)).items[0]; assert.equal(cleared.adjustmentApplied, false);
  near(cleared.effective.combined.totalRatio, packet().summary.combined.totalRatio);
});

test('an unadjusted day needs no detail request either, and a partial-day adjustment is ignored', async t => {
  const db = database(t); await close(db); saveAdjustment(db, DATE + 'T12:00', tableAdjustment());
  const item = (await list(db)).items[0]; assert.equal(item.adjustmentApplied, false);
  near(item.effective.combined.totalRatio, packet().summary.combined.totalRatio); assert.equal(item.settingsCheck, undefined);
});

test('the older 00:01 spelling still counts, but the closing period spelling wins', async t => {
  const db = database(t); await close(db); saveAdjustment(db, NEXT + 'T00:01', tableAdjustment());
  assert.equal((await list(db)).items[0].adjustmentApplied, true);
  saveAdjustment(db, NEXT + 'T00:00', null);
  assert.equal((await list(db)).items[0].adjustmentApplied, false);
});

test('an adjustment that cannot be applied leaves the day to the detail request', async t => {
  const db = database(t); await close(db); saveAdjustment(db, NEXT + 'T00:00', {...tableAdjustment(), finalBioUnit1: 5000, finalCoalUnit1: 1});
  const item = (await list(db)).items[0]; assert.equal(item.effective, undefined); assert.ok(item.summary);
});

test('days without a closing are listed from the first closing until yesterday', async t => {
  const db = database(t); await close(db); const payload = await list(db);
  assert.equal(payload.missing[0], NEXT); assert.equal(payload.missing.at(-1), '2026-09-30'); assert.equal(payload.missing.length, 20);
  assert.deepEqual((await list(db, '?month=2026-08')).missing, []);
  assert.equal((await list(db, '')).missing, undefined);
  assert.deepEqual(missingClosedDates('2026-09-05', '2026-12-01', '2027-01-01', '2026-12-04', ['2026-12-01', '2026-12-03']), ['2026-12-02', '2026-12-04']);
  assert.deepEqual(missingClosedDates('2026-12-03', '2026-12-01', '2027-01-01', '2026-12-04', ['2026-12-03']), ['2026-12-04']);
  assert.deepEqual(missingClosedDates('', '2026-12-01', '2027-01-01', '2026-12-04', []), []);
});

test('a heat value changed after closing is pointed out with the ratio it would give', async t => {
  const db = database(t); await close(db); assert.equal((await list(db)).items[0].settingsCheck, undefined, '저장된 발열량이 없으면 확인하지 않는다');
  saveHeat(db, '2026-09-01'); assert.equal((await list(db)).items[0].settingsCheck, undefined, '같은 값');
  saveHeat(db, NEXT, {coal: {calorific: 4000}}); assert.equal((await list(db)).items[0].settingsCheck, undefined, '다음 날부터 적용되는 값');
  const changed = saveHeat(db, DATE, {coal: {calorific: SETTINGS.unit1.coal.calorific * 1.1}});
  const item = (await list(db)).items[0], {units} = packet().snapshot.result; let fuel = 0, all = 0;
  for (const unit of ['unit1', 'unit2']) for (const key of ['coal', 'bio', 'organic', 'manure']) {
    const heat = units[unit][key].quantity * changed[unit][key].calorific; all += heat; if (key !== 'coal') fuel += heat;
  }
  assert.equal(item.settingsCheck.label, '마감 뒤 발열량 변경'); assert.equal(item.settingsCheck.effectiveDate, DATE);
  near(item.settingsCheck.closedTotal, item.effective.combined.totalRatio); near(item.settingsCheck.nextTotal, fuel / all * 100);
  saveHeat(db, DATE, {coal: {calorific: SETTINGS.unit1.coal.calorific + 1}});
  assert.equal((await list(db)).items[0].settingsCheck, undefined, '둘째 자리에서 달라지지 않는 차이와 나중 저장값');
});

test('closing is refused while the screen still holds other heat values', async t => {
  const db = database(t); saveHeat(db, '2026-09-01', {coal: {calorific: 5980}});
  const refused = await call(db); assert.equal(refused.status, 409); assert.equal(refused.payload.code, 'SETTINGS_MISMATCH');
  assert.match(refused.payload.message, /2026-09-10에 적용되는 저장값과 다릅니다\(Coal 계산 [\d,.]+ · 저장 5,980\)\. \[계산하기\]를 다시 눌러 주세요/);
  assert.equal(stored(db), undefined);
  saveHeat(db, DATE); const item = await close(db); assert.equal(item.revision, 1);
  saveHeat(db, DATE, {organic: {calorific: 3100}});
  const again = await call(db, {body: {...packet(), ...expect(item)}}); assert.equal(again.status, 409); assert.equal(stored(db).revision, 1);
});

test('without saved heat values, or without the history table, closing works as before', async t => {
  const db = database(t); await close(db);
  const later = database(t); saveHeat(later, NEXT, {coal: {calorific: 5980}}); await close(later);
  const broken = database(t); saveHeat(broken, '2026-09-01'); broken.raw.exec("UPDATE cofiring_calculation_settings_history SET settings_json='{}'"); await close(broken);
});

test('coefficients are compared at the two decimals the screen can hold; 미이용산림 only when it was used', () => {
  const change = (fuel, value) => { const next = structuredClone(SETTINGS); for (const unit of ['unit1', 'unit2']) next[unit][fuel] = {...next[unit][fuel], ...value}; return next; };
  const base = SETTINGS.unit1.coal.coefficient;
  assert.deepEqual(settingsDifferences(change('coal', {coefficient: base + .004}), SETTINGS), []);
  const [found] = settingsDifferences(change('coal', {coefficient: base + .01}), SETTINGS); assert.equal(found.fuel, 'coal');
  assert.match(settingsMismatchMessage(DATE, [found]), /Coal 보정계수 계산 [\d.]+ · 저장 [\d.]+/);
  const forest = change('forest', {calorific: 3300, coefficient: 1});
  assert.deepEqual(settingsDifferences(SETTINGS, forest, false), []);
  assert.match(settingsMismatchMessage(DATE, settingsDifferences(SETTINGS, forest, true)), /미이용산림 계산 3,300 · 저장 없음/);
  assert.deepEqual(settingsDifferences(forest, forest, true), []);
});
