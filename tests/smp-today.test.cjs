'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../efficiency/smp-today.js');
const M = require('../efficiency/smp-dispatch-model.js');
const prices = [105.17,102.17,98.01,92.80,97.62,99.68,112.27,184.31,184.31,184.09,183.88,183.77,90.33,114.95,114.95,114.95,183.50,183.77,184.09,153.42,153.49,152.49,178.22,121.90];
const day = (date = '2026-12-01') => ({ ok: true, date, region: 'land', item: { targetDate: date, sourceDate: date, state: 'available', hourly: [...prices], maximum: 184.31, minimum: 90.33, weightedAverage: 143.35 } });
const response = payload => ({ ok: true, json: async () => payload });

test('today follows Korea midnight independently of browser timezone and diary date', () => {
  assert.equal(S.todayKey(Date.parse('2026-12-01T14:59:59.999Z')), '2026-12-01');
  assert.equal(S.todayKey(Date.parse('2026-12-01T15:00:00Z')), '2026-12-02');
  assert.equal(S.todayKey(Date.parse('2026-12-31T15:00:00Z')), '2027-01-01');
});
test('current default operating cost produces daily statistics and no curtailment alert', () => {
  const view = S.describeToday(day(), '2026-12-01', M.DEFAULTS);
  assert.deepEqual([view.maximum, view.minimum, view.weightedAverage], [184.31, 90.33, 143.35]);
  assert.equal(view.plans.length, 0); assert.equal(view.savings, 0);
});
test('saved cost 100 yields the verified two plans with net ramp losses included', () => {
  const view = S.describeToday(day(), '2026-12-01', { ...M.DEFAULTS, cost: 100 });
  assert.equal(Math.round(view.savings), 894067);
  assert.deepEqual(view.plans.map(p => [p.downStart, p.downEnd, p.upStart, p.upEnd].map(M.clock)), [
    ['01:36', '02:26', '05:02', '06:02'], ['11:51', '12:41', '12:41', '13:41']
  ]);
});
test('invalid operating inputs retain official prices while suppressing profit and plans', () => {
  for (const input of [null, { ...M.DEFAULTS, cost: '' }, { ...M.DEFAULTS, upMinutes: 0 }, { ...M.DEFAULTS, loadPercent: 100 }]) {
    const view = S.describeToday(day(), '2026-12-01', input);
    assert.equal(view.maximum, 184.31); assert.equal(view.plans.length, 0); assert.equal(view.savings, 0); assert.ok(view.error);
  }
});
test('unpublished or partial days cannot create zero-price forecasts or gains', () => {
  for (const state of ['unpublished', 'partial']) {
    const payload = day('2026-12-02'); payload.item.state = state; payload.item.hourly[4] = null;
    if (state === 'unpublished') { payload.item.sourceDate = null; payload.item.hourly.fill(null); }
    const view = S.describeToday(payload, '2026-12-02', { ...M.DEFAULTS, cost: 100 });
    assert.equal(view.state, state); assert.equal(view.savings, 0); assert.equal(view.plans.length, 0); assert.equal(view.maximum, undefined);
  }
});
test('wrong source dates, nonnumeric hours and inconsistent summary values fail closed', () => {
  for (const mutate of [p => p.date = '2026-11-30', p => p.item.sourceDate = '2026-11-30', p => p.item.hourly[0] = '105.17',
    p => p.item.hourly[0] = null, p => p.item.maximum = 999, p => p.item.minimum = 0, p => p.item.weightedAverage = 999, p => p.item.hourly.pop()]) {
    const payload = day(); mutate(payload); assert.throws(() => S.validateDay(payload, '2026-12-01'));
  }
  assert.throws(() => S.describeToday(day(), '2026-12-02', M.DEFAULTS));
});
test('concurrent main and detail reads share one request and cache only their exact date', async () => {
  let release, calls = 0, now = 1000;
  const client = S.createPriceClient(async url => { calls++; await new Promise(resolve => { release = resolve; }); return response(day(url.split('=')[1])); }, () => now);
  const first = client.read('2026-12-01'), second = client.read('2026-12-01');
  assert.equal(first, second); assert.equal(calls, 1); release(); await first;
  await client.read('2026-12-01'); assert.equal(calls, 1);
  const next = client.read('2026-12-02'); assert.equal(calls, 2); release(); assert.equal((await next).date, '2026-12-02');
  now += 120001; const expired = client.read('2026-12-01'); assert.equal(calls, 3); release(); await expired;
});
test('manual refresh bypasses the cache and network failure discards stale data', async () => {
  let fail = false, calls = 0;
  const client = S.createPriceClient(async () => { calls++; if (fail) throw new Error('offline'); return response(day()); });
  await client.read('2026-12-01'); fail = true;
  await assert.rejects(client.read('2026-12-01', { refresh: true }), /offline/);
  fail = false; await client.read('2026-12-01'); assert.equal(calls, 3);
});
test('upstream errors or malformed dates are never cached as successful prices', async () => {
  let calls = 0;
  const client = S.createPriceClient(async () => { calls++; return { ok: false, json: async () => ({ message: 'upstream unavailable' }) }; });
  await assert.rejects(client.read('2026-12-01'), /upstream unavailable/);
  await assert.rejects(client.read('2026-12-01'), /upstream unavailable/);
  await assert.rejects(client.read('2026-02-30'));
  assert.equal(calls, 2);
});
test('감발이 끝나면 금일 알림에서 빠지고, 남은 구간의 시간과 이익만 남는다', () => {
  const { plans } = S.describeToday(day(), '2026-12-01', { ...M.DEFAULTS, cost: 100 });   // 01:36~06:02, 11:51~13:41
  const left = clock => S.remainingPlans(plans, S.minuteOfDay(Date.parse(`2026-12-01T${clock}:00+09:00`))).map(plan => M.clock(plan.downStart));
  assert.deepEqual(left('00:00'), ['01:36', '11:51']); assert.deepEqual(left('06:01'), ['01:36', '11:51']);
  assert.deepEqual(left('06:02'), ['11:51']); assert.deepEqual(left('13:40'), ['11:51']); assert.deepEqual(left('13:41'), []); assert.deepEqual(left('23:59'), []);
});
test('[다시 조회]는 서버에도 새로 확인해 달라고 전한다', async () => {
  const urls = [], client = S.createPriceClient(async url => { urls.push(url); return response(day()); });
  await client.read('2026-12-01'); await client.read('2026-12-01', { refresh: true });
  assert.deepEqual(urls, ['/api/smp-hourly?date=2026-12-01', '/api/smp-hourly?date=2026-12-01&fresh=1']);
});
