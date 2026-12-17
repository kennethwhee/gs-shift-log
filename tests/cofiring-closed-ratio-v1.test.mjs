import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import * as fixture from './helpers/cofiring-review-fixture.mjs';

// COFIRING_CLOSED_ORGANIC_RATIO_V1
// 2026-12-18: with unit 2 stopped the screen split organic usage 100:0, but the
// server re-split it 50:50 and refused every close ("유기성 사용량이 서버의 ...").
const require = createRequire(import.meta.url);
const model = require('../maintenance/cofiring-inventory-correction.js');
const contract = require('../maintenance/cofiring-live-contract.js');

// Fixture inventory: start 150 t + receipt 30 t - end 160 t = organic usage 20 t.
function ratioPacket(unit1, unit2, share) {
  const body = fixture.packet();
  const reference = fixture.sourceResult().report.reference;
  const p = body.snapshot.period;
  const result = fixture.core.analyzePeriodSummary(reference, {
    organic: { start: p.start, end: p.end, unit1, unit2 },
    manure: { start: p.start, end: p.end, unit1: 2, unit2: 0 }
  });
  const summary = fixture.core.summaryFromResult(result);
  body.summary = summary;
  body.snapshot.result = result;
  body.snapshot.summary = summary;
  body.snapshot.manual.unit1.organic = unit1;
  body.snapshot.manual.unit2.organic = unit2;
  if (share !== undefined) body.snapshot.organicAllocation = { unit1Percent: share };
  return body;
}
const storedSnapshot = db => JSON.parse(fixture.stored(db).snapshot_json);

test('a 100:0 organic split without its share is still refused (the 12-18 failure)', async t => {
  const db = fixture.database(t);
  const out = await fixture.call(db, { body: ratioPacket(20, 0) });
  assert.equal(out.status, 400);
  assert.equal(out.payload.code, 'CALCULATION_MISMATCH');
  assert.match(out.payload.message, /유기성 사용량이 서버의 시작재고 \+ 입고량 - 종료재고 계산값과 다릅니다/);
  assert.equal(fixture.stored(db), undefined);
});

test('the screen share closes 100:0 and is stored with the closed day', async t => {
  const db = fixture.database(t);
  const out = await fixture.call(db, { body: ratioPacket(20, 0, 100) });
  assert.equal(out.status, 200, out.payload.message);
  const snapshot = storedSnapshot(db);
  assert.deepEqual(snapshot.organicAllocation, { unit1Percent: 100 });
  assert.equal(snapshot.manual.unit1.organic, 20);
  assert.equal(snapshot.manual.unit2.organic, 0);
  assert.equal(snapshot.organicUsage.usage, 20);
  assert.equal(snapshot.organicUsage.allocation.unit1, 20);
  assert.equal(snapshot.organicUsage.allocation.unit2, 0);
  assert.equal(snapshot.organicUsage.allocation.mode, 'ratio');
  assert.equal(snapshot.organicUsage.allocation.unit1Percent, 100);
});

test('other shares close with the same split as the screen', async t => {
  for (const [share, unit1, unit2] of [[70, 14, 6], [0, 0, 20], [50, 10, 10]]) {
    const db = fixture.database(t);
    const out = await fixture.call(db, { body: ratioPacket(unit1, unit2, share) });
    assert.equal(out.status, 200, share + '% ' + out.payload.message);
    assert.deepEqual(storedSnapshot(db).organicAllocation, { unit1Percent: share });
  }
});

test('a share that does not match the sent quantities is refused', async t => {
  const db = fixture.database(t);
  const out = await fixture.call(db, { body: ratioPacket(10, 10, 100) });
  assert.equal(out.status, 400);
  assert.match(out.payload.message, /유기성 사용량이 서버의/);
});

test('an invalid share is refused before any split', async t => {
  for (const share of [101, -1, '100', null]) {
    const db = fixture.database(t);
    const body = ratioPacket(20, 0);
    body.snapshot.organicAllocation = share === null ? { unit1Percent: null } : { unit1Percent: share };
    const out = await fixture.call(db, { body });
    assert.equal(out.status, 400, String(share));
    assert.match(out.payload.message, /유기성 1호기 배분비를 확인해 주세요/);
  }
});

test('older screens without a share keep the established 50:50 close', async t => {
  const db = fixture.database(t);
  const out = await fixture.call(db, { body: fixture.packet() });
  assert.equal(out.status, 200, out.payload.message);
  const snapshot = storedSnapshot(db);
  assert.equal(Object.hasOwn(snapshot, 'organicAllocation'), false);
  assert.equal(snapshot.organicUsage.allocation.mode, 'equal-50-50');
});

// Corrected inventory (Storage B end confirmed by an operator) uses the other branch.
const spec = { startLocal: '2026-10-23T00:00', endLocal: '2026-10-24T00:00', stepUnit: 'minute', stepValue: 1 };
const values = [
  [7.813262939453125, 15.709686279296875, '2026-10-22T23:59:19+09:00', '2026-10-23T23:59:52+09:00', 13.625],
  [56.435546875, 43.8623046875, '2026-10-22T23:59:20+09:00', '2026-10-23T23:59:43+09:00', 34.664],
  [58.6328125, null, '2026-10-22T23:56:41+09:00', '2026-10-23T23:10:18+09:00', 3119.648]
];
function correctedReference() {
  return { ...spec, kind: 'cofiring_period_summary_v1', schemaVersion: 1, organicInventoryReady: false, organicInventory: null,
    organicInventorySamples: contract.inventoryDefinitions.map((def, i) => ({ ...def,
      startValue: values[i][0], endValue: values[i][1], startQuality: 'Raw, Good', endQuality: i === 2 ? 'Raw, Bad' : 'Raw, Good',
      startTime: values[i][2], endTime: values[i][3], durationGoodSeconds: 86400 - values[i][4], durationBadSeconds: values[i][4],
      durationCoverageValid: true, boundaryValid: i !== 2, dataComplete: i !== 2 })) };
}
const confirmed = { silo: 'organicStorageSiloB', boundaryLocal: spec.endLocal, tons: 30.19, method: 'confirmed', reason: '운전 기록의 00시 재고 확인값',
  evidence: [{ id: 'unloading-evidence-1', version: 2 }], revision: 1, updatedById: 'operator-1', updatedByName: '확인 담당자', updatedAt: '2026-10-25T15:00:00Z' };

test('corrected inventory: an explicit share splits like the browser, no share keeps the equal split', () => {
  const plain = model.usage(correctedReference(), 40, spec, [confirmed]);
  assert.equal(plain.ok, true);
  const half = Math.round(plain.usage / 2 * 10000) / 10000;
  assert.deepEqual([plain.allocation.unit1, plain.allocation.unit2, plain.allocation.mode], [half, half, 'equal-50-50']);
  for (const share of [100, 70, 50, 0]) {
    const out = model.usage(correctedReference(), 40, spec, [confirmed], { unit1Percent: share });
    assert.equal(out.ok, true);
    // The same rounding the screen uses when it re-splits a corrected total.
    const one = Math.round((out.usage * share / 100) * 10000) / 10000;
    const two = Math.round((out.usage - one) * 10000) / 10000;
    assert.equal(out.allocation.unit1, one, share + '%');
    assert.equal(out.allocation.unit2, two, share + '%');
    assert.equal(out.allocation.unit1Percent, share);
    assert.equal(out.usage, plain.usage);
  }
  assert.equal(model.usage(correctedReference(), 40, spec, [confirmed], { unit1Percent: 120 }).code, 'ORGANIC_RATIO_INVALID');
});

test('the screen sends its organic share with the closing snapshot', () => {
  const ui = fs.readFileSync('maintenance/cofiring-period-ui-v5.js', 'utf8');
  assert.match(ui, /organicUnit1Percent:values\?\.inputMode==='manual'\?null:ratioPercent\('organic'\)/);
  const history = fs.readFileSync('maintenance/cofiring-date-history-v1.js', 'utf8');
  assert.match(history, /Number\.isFinite\(inputs\.organicUnit1Percent\)\?\{organicAllocation:\{unit1Percent:inputs\.organicUnit1Percent\}\}:\{\}/);
  const index = fs.readFileSync('index.html', 'utf8');
  for (const file of ['cofiring-inventory-correction.js', 'cofiring-period-ui-v5.js', 'cofiring-date-history-v1.js']) {
    assert.match(index, new RegExp(file.replace(/[.]/g, '\\.') + '\\?[^"]*closedRatio=20261218-v1'), file);
  }
});
