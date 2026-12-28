import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import { __bedAshTest as api } from '../functions/api/bed-ash-discharge.js';
import { NIGHT_USER_ID, planNight } from '../functions/_shared/ois-night-collect-v1.js';

// BED_ASH_REVIEW_V1: Bed Ash 반출 검토(2026-12-29)
const at = text => Date.parse(text + '+09:00');

const minuteRow = (id, date, requestedAt, endAt, extra = {}) => ({
  id, target_date: date, status: 'complete', requested_at: requestedAt, completed_at: requestedAt,
  result_json: JSON.stringify({ schemaVersion: 2, sourceKind: 'dataparc_bed_ash_minute', targetDate: date,
    collectedAt: requestedAt, intervalStart: `${date}T00:00:00+09:00`, intervalEnd: endAt, units: [] }), ...extra
});
const hourlyRow = (id, date, requestedAt, lastHour = 24) => ({
  id, target_date: date, status: 'complete', requested_at: requestedAt, completed_at: requestedAt,
  result_json: JSON.stringify({ sourceKind: 'ois_hourly_fallback', precisionFailure: 'BED_ASH_MINUTE_QUERY_FAILED', targetDate: date,
    units: [1, 2].map(unitNo => ({ unitNo, samples: Array.from({ length: lastHour }, (_, index) => ({
      hour: index + 1, sampledAt: new Date(at(`${date}T00:00:00`) + (index + 1) * 3600000).toISOString(), levelTon: 40 })) })) })
});

test('12/27: 그날 0시대에 받은 38분짜리 1분 자료가 나중에 받은 하루치 시간별 자료를 가리지 않는다', () => {
  // 최근 것이 먼저(findOisRequestRows 순서)
  const rows = [
    hourlyRow('night', '2026-12-27', '2026-12-28T00:21:49+09:00'),
    minuteRow('early', '2026-12-27', '2026-12-27T00:43:00+09:00', '2026-12-27T00:38:00+09:00')
  ];
  const { completedByDate } = api.selectRequestRowsByDate(rows);
  assert.equal(completedByDate.get('2026-12-27').id, 'night');
});

test('하루를 다 담은 1분 자료는 여전히 시간별 자료보다 먼저 쓴다', () => {
  const rows = [
    hourlyRow('hourly', '2026-12-26', '2026-12-27T01:00:00+09:00'),
    minuteRow('minute', '2026-12-26', '2026-12-27T00:21:00+09:00', '2026-12-27T00:00:00+09:00')
  ];
  assert.equal(api.selectRequestRowsByDate(rows).completedByDate.get('2026-12-26').id, 'minute');
  // 짧은 1분 자료만 있으면 그것이라도 쓴다
  const only = [minuteRow('short', '2026-12-11', '2026-12-11T00:08:00+09:00', '2026-12-11T00:07:00+09:00')];
  assert.equal(api.selectRequestRowsByDate(only).completedByDate.get('2026-12-11').id, 'short');
});

test('지난 날의 짧은 1분 자료는 다시 받아야 하는 날로 본다(오늘은 아님)', () => {
  const now = at('2026-12-29T01:30:00');
  const short = minuteRow('short', '2026-12-11', '2026-12-11T00:08:00+09:00', '2026-12-11T00:07:00+09:00');
  const full = minuteRow('full', '2026-12-28', '2026-12-29T00:52:00+09:00', '2026-12-29T00:00:00+09:00');
  const today = minuteRow('today', '2026-12-29', '2026-12-29T01:20:00+09:00', '2026-12-29T01:19:00+09:00');
  assert.equal(api.isPartialPastMinuteRequest(short, '2026-12-11', now), true);
  assert.equal(api.isPartialPastMinuteRequest(full, '2026-12-28', now), false);
  assert.equal(api.isPartialPastMinuteRequest(today, '2026-12-29', now), false);
  assert.equal(api.isPartialPastMinuteRequest(hourlyRow('h', '2026-12-27', '2026-12-28T00:21:00+09:00'), '2026-12-27', now), false);
  assert.equal(api.requestCoverageEndMilliseconds(hourlyRow('h', '2026-12-27', '2026-12-28T00:21:00+09:00')), at('2026-12-28T00:00:00'));
});

const minuteSamples = (unitNo, pattern, start = '2026-12-28T00:00:00') => [...pattern].map((mark, index) => {
  const bucket = new Date(at(start) + index * 60000);
  const kst = new Date(bucket.getTime() + 9 * 3600000).toISOString().slice(0, 19) + '+09:00';
  return { unitNo, tagNumber: 'x', bucketAt: kst, sampledAt: kst, returnedAt: kst, quality: mark === 'G' ? 'Raw, Good' : 'No Data, Bad',
    levelTon: mark === 'G' ? 40 : null, sourceKind: 'dataparc_bed_ash_minute', sampleIntervalSeconds: 60, sourceDate: '2026-12-28' };
});

test('값이 그대로라 9분 비는 것은 끊김이 아니고, 10분 비면 끊김이다', () => {
  const start = '2026-12-28T00:00:00+09:00', end = '2026-12-29T00:00:00+09:00';
  const nine = api.buildUnitCoverage(minuteSamples(1, 'GG' + 'N'.repeat(9) + 'GG'), start, end)[1];
  assert.equal(nine.hasGaps, true, '예전 기준(빈칸 하나라도 있으면 공백)은 그대로 남김');
  assert.deepEqual([nine.hasLongGaps, nine.latestStale], [false, false]);
  const ten = api.buildUnitCoverage(minuteSamples(1, 'GG' + 'N'.repeat(10) + 'GG'), start, end)[1];
  assert.deepEqual([ten.hasLongGaps, ten.longGapCount, ten.latestStale], [true, 1, false]);
  const tail = api.buildUnitCoverage(minuteSamples(1, 'GGG' + 'N'.repeat(10)), start, end)[1];
  assert.deepEqual([tail.hasLongGaps, tail.latestStale], [true, true]);
  const tailNine = api.buildUnitCoverage(minuteSamples(1, 'GGG' + 'N'.repeat(9)), start, end)[1];
  assert.equal(tailNine.latestStale, false, '23:59가 비어도 9분 안이면 이후 자료 없음이 아님(12/28 2호기)');
  const none = api.buildUnitCoverage(minuteSamples(2, 'NNN'), start, end)[2];
  assert.deepEqual([none.hasLongGaps, none.latestStale], [true, true]);
});

const bedRow = (date, requestedAt, extra = {}) => ({ id: `${date}-${requestedAt}`, request_type: 'bed_ash_level', target_date: date, status: 'complete',
  requested_by_id: NIGHT_USER_ID, requested_at: new Date(at(requestedAt)).toISOString(), completed_at: new Date(at(requestedAt) + 50000).toISOString(),
  updated_at: new Date(at(requestedAt) + 50000).toISOString(), has_result: 1, has_production: 1, has_sales: 1, has_inflow: 1, ...extra });
const bedState = plan => plan.days.find(day => day.date === '2026-12-27').items.find(entry => entry.item.key === 'bedAsh');

test('새벽 자동 수집: 1분 자료를 못 받아 시간별로 대신 받은 날은 1분 자료를 다시 받는다', () => {
  const fallback = bedRow('2026-12-27', '2026-12-28T00:21:49', { has_minute: 0 });
  const later = bedState(planNight({ rows: [fallback], now: at('2026-12-28T00:23:00') }));
  assert.equal(later.state, 'waiting');
  assert.equal(later.message, '1분 자료를 못 받아 시간별 자료로 대신 받았습니다.');
  const due = bedState(planNight({ rows: [fallback], now: at('2026-12-28T00:28:00') }));
  assert.equal(due.state, 'due');
  const done = bedState(planNight({ rows: [fallback, bedRow('2026-12-27', '2026-12-28T00:28:00', { has_minute: 1 })], now: at('2026-12-28T00:30:00') }));
  assert.equal(done.state, 'done');
  // 옛 줄처럼 has_minute가 없으면 받은 것으로 본다
  assert.equal(bedState(planNight({ rows: [bedRow('2026-12-27', '2026-12-28T00:21:49')], now: at('2026-12-28T00:30:00') })).state, 'done');
});

test('화면 글: 계근 확인 글을 정리하고 쉬운 설명을 쓴다', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const view = html.slice(html.indexOf('id="efficiencyBedAshDischargeView"'), html.indexOf('bedAshDischargeEventTableBody'));
  assert.match(view, /30분 안에 3t 넘게 줄면 반출로 봅니다/);
  assert.match(view, /<h4>반출 내역<\/h4>/);
  assert.match(view, /<th>반출 시간<\/th>/); assert.match(view, /<th>반출량<\/th>/);
  assert.doesNotMatch(view, /급감|계근 확정 0건|감지·확정/);
  assert.match(html, /bed-ash-discharge\.js\?v=20260912-bed-ash-fast-query-v1&amp;minuteDetection=20261014-v1-r21&amp;review=20261229-v1/);
  const js = fs.readFileSync(new URL('../efficiency/bed-ash-discharge.js', import.meta.url), 'utf8');
  assert.match(js, /hasRealSourceGap/);
  assert.doesNotMatch(js, /관측 구간 확인 중 · 종료 자료 확인 필요/);
});
