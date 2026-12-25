import assert from 'node:assert/strict';
import test from 'node:test';
import { cumulativeFromOfficial, officialCumulatives, solarRowOwner, toDailyMap, withoutShiftedSolar } from '../functions/_shared/solar-day-align-v1.js';

// SOLAR_DAY_ALIGN_V1: 2026-12 운영 기록의 값(저장된 태양광은 하루 밀려 있었고, 12-22·12-23은 카드에서 손으로 고쳤다)
const to = [['2026-12-15', 115.9], ['2026-12-16', 35], ['2026-12-17', 77.7], ['2026-12-18', 166.7], ['2026-12-19', 286.4],
  ['2026-12-20', 277.02], ['2026-12-21', 54], ['2026-12-22', 139.2], ['2026-12-23', 123.5], ['2026-12-24', 223.4]]
  .map(([target_date, solarDailyGeneration]) => ({ target_date, values_json: JSON.stringify({ solarDailyGeneration }) }));
const row = (target_date, powerSolar, powerSolarMonthly, powerSolarYearly, extra = {}) =>
  ({ target_date, values_json: JSON.stringify({ powerSolar, powerSolarMonthly, powerSolarYearly }), ...extra });
const history = [row('2026-12-21', 277, 2550.8, 123833.1), row('2026-12-22', 54, 2604.8, 123887.1), row('2026-12-23', 139, 2744, 124026.4)];
const card = (target_date, monthly, yearly, extra = {}) => ({ target_date, is_active: 1, updated_at: '2026-12-23T16:01:00Z',
  values_json: JSON.stringify({ solarMonthlyCumulative: monthly, solarYearlyCumulative: yearly }), ...extra });
const daily = toDailyMap(to);

test('저장 줄이 그날 값인지 하루 밀린 값인지 TO 입력값으로 가린다', () => {
  assert.equal(solarRowOwner('2026-12-22', { powerSolar: 54 }, daily), 'previous');
  assert.equal(solarRowOwner('2026-12-22', { powerSolar: 139.2 }, daily), 'own');
  assert.equal(solarRowOwner('2026-12-22', { powerSolar: 80 }, daily), 'unknown');
  assert.equal(solarRowOwner('2026-08-14', { powerSolar: 300 }, daily), 'legacy', 'TO 입력 전 자료는 그대로 믿는다');
  assert.equal(solarRowOwner('2026-12-22', {}, daily), 'none');
});

test('밀린 태양광만 빼고 다른 저장값은 그대로 둔다', () => {
  const values = { powerSolar: 54, powerSolarMonthly: 2604.8, powerSolarYearly: 123887.1, smpMinimum: 99.4 };
  assert.deepEqual(withoutShiftedSolar('2026-12-22', values, daily), { smpMinimum: 99.4 });
  const own = { powerSolar: 139.2, powerSolarMonthly: 2744 };
  assert.equal(withoutShiftedSolar('2026-12-22', own, daily), own);
});

test('누적은 확정값에서 이어 센다: 손으로 고친 12-22·12-23 값과 같다', () => {
  const official = officialCumulatives(history, [], daily);
  const total = (date, kind) => Math.round(cumulativeFromOfficial(date, kind, daily, official).total * 100) / 100;
  assert.deepEqual([total('2026-12-22', 'monthly'), total('2026-12-22', 'yearly')], [2744, 124026.4]);
  assert.deepEqual([total('2026-12-23', 'monthly'), total('2026-12-23', 'yearly')], [2867.5, 124149.9]);
  assert.deepEqual([total('2026-12-24', 'monthly'), total('2026-12-24', 'yearly')], [3090.9, 124373.3]);
});

test('카드에서 고친 누적이 최종 엑셀보다 우선하고, 초기화한 날과 지운 수정은 쓰지 않는다', () => {
  const official = officialCumulatives(history, [card('2026-12-23', 2867.6, 124150)], daily);
  assert.deepEqual(official.get('2026-12-23'), { monthly: 2867.6, yearly: 124150 });
  assert.equal(cumulativeFromOfficial('2026-12-24', 'yearly', daily, official).total, 124373.4);
  assert.equal(officialCumulatives([], [card('2026-12-23', 1, 1, { is_active: 0 })], daily).size, 0);
  const reset = officialCumulatives([row('2026-12-23', 139, 2744, 124026.4, { reset_active: 1 })], [card('2026-12-23', 9, 9)], daily);
  assert.equal(reset.size, 0);
});

test('월이 바뀌었는데 지난달 누적이 이어진 값은 출발값으로 쓰지 않는다', () => {
  const start = toDailyMap([['2026-12-01', 281.8], ['2026-12-02', 157.7], ['2026-12-03', 206.1]]
    .map(([target_date, solarDailyGeneration]) => ({ target_date, values_json: JSON.stringify({ solarDailyGeneration }) })));
  const official = officialCumulatives([row('2026-12-03', 157.7, 7724, 121722)], [], start);
  assert.equal(cumulativeFromOfficial('2026-12-03', 'monthly', start, official), null, '7,724는 11월 누적');
  assert.equal(cumulativeFromOfficial('2026-12-03', 'yearly', start, official).total, 121928.1);
});

test('중간에 TO 입력이 빠진 날이 있으면 누적을 지어내지 않는다', () => {
  const gap = toDailyMap(to.filter(item => item.target_date !== '2026-12-20'));
  const official = officialCumulatives([row('2026-12-18', 166.7, 1987.4, 123269.7)], [], gap);
  assert.equal(cumulativeFromOfficial('2026-12-21', 'yearly', gap, official), null);
});
