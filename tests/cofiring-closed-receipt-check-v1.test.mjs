// COFIRING_CLOSED_RECEIPT_CHECK_V1 · 마감 뒤 하역기록이 등록·수정·삭제된 날만 알린다(읽기 전용).
import test from 'node:test';
import assert from 'node:assert/strict';
import { database, call, stored, DATE } from './helpers/cofiring-review-fixture.mjs';
import { receiptCheckFromRow, closedReceiptChecks } from '../functions/_shared/cofiring-closed-receipt-check.js';

const CLOSED_AT = '2026-09-11T02:00:00.000Z';
const LOGS = `CREATE TABLE solid_fuel_unloading_logs(id TEXT PRIMARY KEY,unloading_date TEXT NOT NULL,departure_time TEXT NOT NULL,
  fuel_type TEXT NOT NULL DEFAULT '',receipt_tons REAL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,deleted_at TEXT)`;
function truck(db, { id, tons, date = DATE, created = '2026-09-10T09:00:00.000Z', updated = created, deleted = null, fuel = 'organic', departure = '18:00' }) {
  db.raw.prepare('INSERT INTO solid_fuel_unloading_logs VALUES(?,?,?,?,?,?,?,?)').run(id, date, departure, fuel, tons, created, updated, deleted);
}
// 하역 1대(30 t)로 마감한 하루. 마감 시각은 CLOSED_AT으로 고정한다.
async function closedDay(t, { version = 6, usage = 20, mode, basis = 'dataparc-inventory-balance-v1' } = {}) {
  const db = database(t); assert.equal((await call(db)).status, 200);
  db.raw.exec(LOGS); truck(db, { id: 'a', tons: 30 });
  const snapshot = JSON.parse(stored(db).snapshot_json);
  snapshot.validationVersion = version; snapshot.organicUsage = { ...snapshot.organicUsage, basis, usage };
  if (mode) snapshot.manual.inputMode = mode;
  db.raw.prepare('UPDATE cofiring_closed_snapshots SET snapshot_json=?,updated_at=? WHERE target_date=?').run(JSON.stringify(snapshot), CLOSED_AT, DATE);
  return db;
}
const get = (db, query) => call(db, { method: 'GET', query });
const LATE = '2026-09-11T05:00:00.000Z';

test('a truck registered after the closing is reported with the usage it would give; the closing itself is untouched', async t => {
  const db = await closedDay(t); let read = await get(db, '?targetDate=' + DATE);
  assert.equal(read.payload.item.receiptCheck, undefined);
  truck(db, { id: 'b', tons: 25.5, created: LATE });
  const before = stored(db), writes = db.writes;
  read = await get(db, '?targetDate=' + DATE);
  assert.deepEqual(read.payload.item.receiptCheck, { closedTons: 30, currentTons: 55.5, currentCount: 2, lateCount: 1, lateTons: 25.5,
    label: '마감 뒤 하역 1대(25.50 t) 등록', closedUsage: 20, nextUsage: 45.5 });
  assert.deepEqual(stored(db), before); assert.equal(db.writes, writes);
});

test('month list and period check return the same result; ordinary lists stay unchanged', async t => {
  const db = await closedDay(t); truck(db, { id: 'b', tons: 25.5, created: LATE });
  const detail = (await get(db, '?targetDate=' + DATE)).payload.item.receiptCheck;
  assert.deepEqual((await get(db, '?month=2026-09')).payload.items[0].receiptCheck, detail);
  assert.deepEqual((await get(db, '?receiptCheckStart=2026-09-08&receiptCheckEnd=' + DATE)).payload.checks, [{ targetDate: DATE, ...detail }]);
  assert.deepEqual((await get(db, '?receiptCheckStart=2026-09-11&receiptCheckEnd=2026-09-13')).payload.checks, []);
  assert.equal((await get(db, '?limit=5')).payload.items[0].receiptCheck, undefined);
  for (const query of ['?receiptCheckStart=' + DATE, '?receiptCheckStart=2026-09-11&receiptCheckEnd=' + DATE, '?receiptCheckStart=x&receiptCheckEnd=' + DATE])
    assert.equal((await get(db, query)).status, 400);
  assert.equal((await call(db, { method: 'GET', query: '?receiptCheckStart=' + DATE + '&receiptCheckEnd=' + DATE, token: '' })).status, 401);
});

test('edited and deleted trucks are reported as a changed record; unrelated rows are ignored', async t => {
  let db = await closedDay(t);
  db.raw.prepare("UPDATE solid_fuel_unloading_logs SET receipt_tons=28,updated_at=? WHERE id='a'").run(LATE);
  assert.equal((await get(db, '?targetDate=' + DATE)).payload.item.receiptCheck.label, '마감 뒤 하역기록 변경(-2.00 t)');
  db = await closedDay(t);
  db.raw.prepare("UPDATE solid_fuel_unloading_logs SET deleted_at=? WHERE id='a'").run(LATE);
  const removed = (await get(db, '?targetDate=' + DATE)).payload.item.receiptCheck;
  assert.equal(removed.currentCount, 0); assert.equal(removed.label, '마감 뒤 하역기록 변경(-30.00 t)');
  assert.equal(removed.nextUsage, undefined, '사용량이 음수가 되면 예상값을 내지 않는다');
  db = await closedDay(t);
  truck(db, { id: 'm', tons: 9, fuel: 'manure', created: LATE }); truck(db, { id: 'n', tons: null, created: LATE });
  truck(db, { id: 'o', tons: 9, departure: '', created: LATE }); truck(db, { id: 'p', tons: 9, date: '2026-09-11', created: LATE });
  assert.equal((await get(db, '?targetDate=' + DATE)).payload.item.receiptCheck, undefined);
});

test('rounding differences, older closing rules and intended manual tonnage stay quiet', async t => {
  let db = await closedDay(t);
  db.raw.prepare("UPDATE solid_fuel_unloading_logs SET receipt_tons=30.05,updated_at=? WHERE id='a'").run(LATE);
  assert.equal((await get(db, '?targetDate=' + DATE)).payload.item.receiptCheck, undefined);
  db = await closedDay(t, { version: 5 }); truck(db, { id: 'b', tons: 25.5, created: LATE });
  assert.equal((await get(db, '?targetDate=' + DATE)).payload.item.receiptCheck, undefined);
  // 직접 입력 마감: 처음부터 하역기록과 달랐던 것은 알리지 않고, 마감 뒤 기록이 바뀐 때만 알린다.
  db = await closedDay(t, { mode: 'manual', basis: 'operator-manual-v1' }); truck(db, { id: 'b', tons: 25.5 });
  assert.equal((await get(db, '?targetDate=' + DATE)).payload.item.receiptCheck, undefined);
  truck(db, { id: 'c', tons: 10, created: LATE });
  const manual = (await get(db, '?targetDate=' + DATE)).payload.item.receiptCheck;
  assert.equal(manual.label, '마감 뒤 하역기록 변경(+35.50 t)'); assert.equal(manual.nextUsage, undefined);
});

test('an unreadable unloading table never blocks the closing itself', async t => {
  const db = database(t); await call(db);
  const read = await get(db, '?targetDate=' + DATE);
  assert.equal(read.status, 200); assert.equal(read.payload.item.targetDate, DATE); assert.equal(read.payload.item.receiptCheck, undefined);
  assert.equal((await closedReceiptChecks({ prepare() { throw Error('no table'); } }, DATE, '2026-09-11')).size, 0);
  assert.equal(receiptCheckFromRow({ closed_tons: null, current_tons: 3 }), null);
});
