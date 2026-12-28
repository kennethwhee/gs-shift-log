// SMP_DAY_AHEAD_V1: 내일 단가는 전력거래소 홈페이지에 먼저 올라온다. 실제 서버 코드를 돌리고, 바깥 사이트·브라우저·시계만 가짜로 바꾼다.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { onRequestGet } from '../functions/api/smp-hourly.js';

const empty = fs.readFileSync(new URL('./fixtures/smp-epsis-empty.txt', import.meta.url), 'utf8');
const NOON = Date.parse('2026-12-29T17:00:00+09:00'), MINUTE = 60000;
const shift = (date, days) => new Date(Date.parse(date + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10);
const prices = seed => Array.from({ length: 24 }, (_, hour) => hour === 12 ? 5.99 : seed + hour);
const average = values => values.reduce((a, b) => a + b, 0) / values.length;
function epsis(date, values) {
  const all = [...values, Math.max(...values), Math.min(...values), average(values)];
  return `var gridData = [];\n${all.map((value, index) => `c${index + 1} = textFormmat("${value}", count);`).join('\n')}\ngridData.push({"Date":"${date.replaceAll('-', '/')}"});`;
}
function homepage(last, published) {   // 홈페이지 한 장: last까지 7일, 아직 없는 날은 0.0
  const dates = Array.from({ length: 7 }, (_, index) => shift(last, index - 6));
  const days = dates.map(date => published[date] || (date <= '2026-12-29' ? prices(100) : Array(24).fill(0)));
  const row = (label, values) => `<tr><td>${label}</td>${values.map(value => `<td>${value}</td>`).join('')}</tr>`;
  return `<input type="date" name="issue_date" value="${last}"><table><caption>육지 SMP</caption><thead><tr><th>구분</th>${dates.map(date => `<th>${Number(date.slice(5, 7))}.${date.slice(8)}(화)</th>`).join('')}</tr></thead><tbody>
    ${Array.from({ length: 24 }, (_, hour) => row(hour + 1 + 'h', days.map(day => day[hour]))).join('')}${row('최대', days.map(day => Math.max(...day)))}${row('최소', days.map(day => Math.min(...day)))}${row('가중평균', days.map(average))}</tbody></table>`;
}
// 2026-12-29에 실제로 받은 차단 안내문(200으로 온다)
const blocked = '<html><head></head><body><center><h2> The request / response that are contrary to the Web firewall security policies have been blocked. </h2><table><tbody><tr><td>Detect time</td><td>2026-12-29 01:30:21</td></tr></tbody></table></center></body></html>';
function d1() {
  const sqlite = new DatabaseSync(':memory:');
  const prepare = sql => { let args = []; const statement = {
    bind: (...values) => { args = values; return statement; },
    first: async () => sqlite.prepare(sql).get(...args) ?? null,
    run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...args).changes) } })
  }; return statement; };
  return { sqlite, prepare, batch: async list => { const out = []; for (const item of list) out.push(await item.run()); return out; } };
}
async function site({ at = NOON, published = {}, epsisDays = {}, epsisDown = false, browserDown = '' } = {}, run) {
  const calls = { epsis: 0, direct: 0, browser: [] }, state = { at, published, epsisDays, epsisDown, browserDown }, DB = d1();
  const BROWSER = { quickAction: async (action, options) => {
    assert.equal(action, 'content'); const last = new URL(options.url).searchParams.get('issue_date'); calls.browser.push(last);
    if (state.browserDown === 'firewall') return Response.json({ success: true, result: blocked });
    if (state.browserDown) return new Response(state.browserDown, { status: 429 });
    return Response.json({ success: true, result: homepage(last, state.published) });
  } };
  const original = { fetch: globalThis.fetch, now: Date.now, warn: console.warn, error: console.error };
  Date.now = () => state.at; console.warn = console.error = () => {};
  globalThis.fetch = async (url, options) => {
    if (String(url).includes('selectEkmaSmpShdChart')) { calls.epsis++; if (state.epsisDown) throw new Error('down'); return new Response('session'); }
    if (options.method === 'POST') { const day = new URLSearchParams(options.body).get('beginDate').replace(/(\d{4})(\d{2})(\d{2})/, '$1-$2-$3'); return new Response(state.epsisDays[day] ? epsis(day, state.epsisDays[day]) : empty); }
    calls.direct++; return new Response(blocked);   // 서버가 홈페이지에 일반 조회를 보내면 방화벽이 막는다
  };
  const ask = async (date, { fresh = false, env = { DB, BROWSER } } = {}) => {
    const response = await onRequestGet({ request: new Request(`https://local/api/smp-hourly?date=${date}${fresh ? '&fresh=1' : ''}`), env });
    return { status: response.status, body: await response.json() };
  };
  try { await run({ ask, calls, state, DB, BROWSER }); assert.equal(calls.direct, 0, '방화벽이 막는 일반 조회는 보내지 않는다'); }
  finally { globalThis.fetch = original.fetch; Date.now = original.now; console.warn = original.warn; console.error = original.error; }
}

const count = DB => DB.sqlite.prepare('SELECT COUNT(*) AS n FROM smp_hourly_days_v1 WHERE hourly_json IS NOT NULL').get().n;
test('내일 단가: EPSIS에 없어도 홈페이지에 올라왔으면 전날에 받고, 그날은 누가 몇 번을 열어도 다시 확인하지 않는다', () => site({ published: { '2026-12-30': prices(90) } }, async ({ ask, calls, state }) => {
  const first = await ask('2026-12-30');
  assert.equal(first.status, 200); assert.equal(first.body.item.state, 'available'); assert.equal(first.body.sourceKind, 'kpx');
  assert.deepEqual(first.body.item.hourly, prices(90)); assert.equal(first.body.item.sourceDate, '2026-12-30');
  for (let n = 0; n < 40; n++) { state.at += 10 * MINUTE; const again = await ask('2026-12-30', { fresh: n % 3 === 0 }); assert.deepEqual(again.body.item, first.body.item); }   // 17:00~23:40
  assert.equal(calls.browser.length, 1, '하루 한 번'); assert.equal(calls.epsis, 1);
}));
test('아직 안 올라왔으면 0원으로 계산하지 않고, 1시간([다시 조회]는 10분)이 지나 누가 다시 열 때만 한 번 더 본다', () => site({}, async ({ ask, calls, state }) => {
  const waiting = await ask('2026-12-30');
  assert.equal(waiting.status, 200); assert.equal(waiting.body.item.state, 'unpublished'); assert.ok(waiting.body.item.hourly.every(value => value === null));
  assert.deepEqual(waiting.body.homepage, { state: 'checked', checkedAt: new Date(NOON).toISOString() });
  state.at += 9 * MINUTE; const soon = await ask('2026-12-30', { fresh: true }); assert.equal(calls.browser.length, 1); assert.deepEqual(soon.body.homepage, waiting.body.homepage, '마지막으로 본 시각을 그대로 알린다');
  state.at += 1 * MINUTE; await ask('2026-12-30'); assert.equal(calls.browser.length, 1); await ask('2026-12-30', { fresh: true }); assert.equal(calls.browser.length, 2);
  state.at += 59 * MINUTE; await ask('2026-12-30'); assert.equal(calls.browser.length, 2);
  state.at += 1 * MINUTE; state.published['2026-12-30'] = prices(80);
  const published = await ask('2026-12-30'); assert.equal(calls.browser.length, 3); assert.equal(published.body.item.state, 'available');
}));
test('낮 12시 전에는 내일 단가를 확인하지 않는다([다시 조회]를 누르면 확인한다)', () => site({ at: Date.parse('2026-12-29T09:00:00+09:00') }, async ({ ask, calls, state }) => {
  const morning = await ask('2026-12-30'); assert.equal(calls.browser.length, 0); assert.equal(morning.body.item.state, 'unpublished'); assert.equal(morning.body.homepage.state, 'later');
  await ask('2026-12-30', { fresh: true }); assert.equal(calls.browser.length, 1);
  state.at = Date.parse('2026-12-29T12:00:00+09:00'); await ask('2026-12-30'); assert.equal(calls.browser.length, 2);
}));
test('동시에 여러 명이 열어도 홈페이지는 한 번만 열고, 모두 그 결과를 받는다', () => site({ published: { '2026-12-30': prices(90) } }, async ({ ask, calls }) => {
  const all = await Promise.all(Array.from({ length: 12 }, () => ask('2026-12-30')));
  assert.equal(calls.browser.length, 1); assert.ok(all.every(({ body }) => body.item.state === 'available' && body.item.hourly[0] === 90));
}));
test('자정이 지나면: 전날 받아 둔 단가를 바로 쓰고, EPSIS에 올라오면 그 값으로 한 번만 확인한다', () => site({ published: { '2026-12-30': prices(90) } }, async ({ ask, calls, state, DB }) => {
  await ask('2026-12-30');
  state.at = Date.parse('2026-12-30T00:05:00+09:00');
  const early = await ask('2026-12-30'); assert.equal(early.body.item.state, 'available'); assert.equal(early.body.sourceKind, 'kpx'); assert.equal(calls.browser.length, 1);
  state.at = Date.parse('2026-12-30T00:21:00+09:00'); state.epsisDays['2026-12-30'] = prices(90);
  const settled = await ask('2026-12-30'); assert.equal(settled.body.sourceKind, 'epsis');
  const before = calls.epsis; await ask('2026-12-30'); assert.equal(calls.epsis, before, '확인이 끝난 날은 EPSIS에도 다시 묻지 않는다');
  state.at = Date.parse('2026-12-30T15:00:00+09:00'); await ask('2026-12-31');   // 다음 날 단가를 보느라 홈페이지를 다시 열어도
  assert.equal(DB.sqlite.prepare("SELECT source_kind FROM smp_hourly_days_v1 WHERE target_date = '2026-12-30'").get().source_kind, 'epsis', '확인이 끝난 날은 되돌리지 않는다');
}));
test('전날 아무도 안 열어 봤으면 자정에 한 번만 확인해 오늘 단가를 채운다', () => site({ at: Date.parse('2026-12-29T00:00:30+09:00') }, async ({ ask, calls, state }) => {
  const all = await Promise.all(Array.from({ length: 20 }, () => ask('2026-12-29'))); assert.ok(all.every(({ body }) => body.item.state === 'available'));
  for (let n = 0; n < 4; n++) { state.at += 5 * MINUTE; assert.equal((await ask('2026-12-29')).body.item.state, 'available'); }
  assert.equal(calls.browser.length, 1);
}));
test('EPSIS가 안 될 때도 저장한 단가와 홈페이지로 보여 준다', () => site({ epsisDown: true, epsisDays: { '2026-12-20': prices(70) } }, async ({ ask, calls, state }) => {
  const today = await ask('2026-12-29'); assert.equal(today.body.item.state, 'available'); assert.equal(today.body.sourceKind, 'kpx'); assert.equal(calls.browser.length, 1);
  state.epsisDown = false; assert.equal((await ask('2026-12-20')).body.sourceKind, 'epsis');
  state.epsisDown = true; const kept = await ask('2026-12-20', { fresh: true }); assert.equal(kept.status, 200); assert.equal(kept.body.item.hourly[0], 70);
}));
test('EPSIS가 안 되고 내일 단가도 아직 없으면, 몇 번을 눌러도 오류가 아니라 공개 전으로 답한다', () => site({ epsisDown: true }, async ({ ask, calls }) => {
  for (let n = 0; n < 3; n++) { const { status, body } = await ask('2026-12-30'); assert.equal(status, 200); assert.equal(body.item.state, 'unpublished'); assert.equal(body.homepage.state, 'checked'); }
  assert.equal(calls.browser.length, 1); assert.equal((await ask('2026-12-26')).status, 502, '지난 날짜는 공개 전이라고 하지 않는다');
}));
test('브라우저가 안 열려도 오류로 끝나지 않고, 홈페이지를 확인하지 못했다고 알린다', () => site({ browserDown: 'Browser time limit exceeded for today' }, async ({ ask, calls, state }) => {
  const failed = await ask('2026-12-30');
  assert.equal(failed.status, 200); assert.equal(failed.body.item.state, 'unpublished'); assert.equal(failed.body.homepage.state, 'failed');
  const again = await ask('2026-12-30'); assert.equal(calls.browser.length, 1); assert.equal(again.body.homepage.state, 'failed');
  // 못 읽은 것은 본 것이 아니므로 조금 일찍 다시 본다: [다시 조회] 1분, 그냥 열 때 10분
  state.at += 1 * MINUTE; await ask('2026-12-30'); assert.equal(calls.browser.length, 1); await ask('2026-12-30', { fresh: true }); assert.equal(calls.browser.length, 2);
  state.at += 9 * MINUTE; await ask('2026-12-30'); assert.equal(calls.browser.length, 2);
  state.at += 1 * MINUTE; state.browserDown = ''; state.published['2026-12-30'] = prices(60);
  assert.equal((await ask('2026-12-30')).body.item.state, 'available'); assert.equal(calls.browser.length, 3);
}));
test('홈페이지 방화벽에 막히면 0원이나 공개 전으로 넘기지 않고, 이유를 남기고 확인하지 못했다고 알린다', () => site({ browserDown: 'firewall' }, async ({ ask, calls, state, DB }) => {
  const failed = await ask('2026-12-30'); assert.equal(failed.status, 200); assert.equal(failed.body.homepage.state, 'failed'); assert.ok(failed.body.item.hourly.every(value => value === null));
  assert.equal(DB.sqlite.prepare("SELECT check_note FROM smp_hourly_days_v1 WHERE target_date = '2026-12-30'").get().check_note, '홈페이지 방화벽에 막힘');
  state.at += 1 * MINUTE; state.browserDown = ''; state.published['2026-12-30'] = prices(60);
  assert.equal((await ask('2026-12-30', { fresh: true })).body.item.state, 'available'); assert.equal(calls.browser.length, 2);
}));
test('확인하다 멈춘 기록이 남아 있어도 화면이 기다리지 않고, 시간이 지나면 다시 확인한다', () => site({ published: { '2026-12-30': prices(90) } }, async ({ ask, calls, state, DB }) => {
  await ask('2026-12-28');   // 표를 만든다
  DB.sqlite.prepare("INSERT INTO smp_hourly_days_v1 (target_date, checked_at, check_note) VALUES ('2026-12-30', ?, '확인 중')").run(new Date(state.at - 5 * MINUTE).toISOString());
  const stuck = await ask('2026-12-30'); assert.equal(stuck.status, 200); assert.equal(stuck.body.homepage.state, 'failed'); const before = calls.browser.length;
  state.at += 56 * MINUTE; assert.equal((await ask('2026-12-30')).body.item.state, 'available'); assert.equal(calls.browser.length, before + 1);
}));
test('모레와 지난 날짜로는 홈페이지를 열지 않는다. 다만 내일 것을 볼 때 모레 단가도 올라와 있으면 함께 받아 둔다', () => site({ published: { '2026-12-30': prices(90), '2026-12-31': prices(95) } }, async ({ ask, calls, DB }) => {
  assert.equal((await ask('2026-12-31')).body.item.state, 'unpublished'); assert.equal((await ask('2027-01-05')).body.item.state, 'unpublished'); await ask('2026-12-01', { fresh: true });
  assert.equal(calls.browser.length, 0);
  await ask('2026-12-30'); assert.deepEqual(calls.browser, ['2026-12-31']); assert.equal((await ask('2026-12-31')).body.item.hourly[0], 95); assert.equal(calls.browser.length, 1);
  assert.equal(count(DB), 3, '오늘·내일·모레만 남긴다');
}));
test('저장소나 브라우저가 연결되지 않은 곳에서는 지금까지처럼 EPSIS만으로 답한다', () => site({ epsisDays: { '2026-12-29': prices(70) } }, async ({ ask, calls, BROWSER }) => {
  for (const env of [null, {}, { BROWSER }, { DB: { prepare() { throw new Error('D1 unavailable'); } }, BROWSER }]) {
    const today = await ask('2026-12-29', { env }); assert.equal(today.status, 200); assert.equal(today.body.item.hourly[1], 71);
    const tomorrow = await ask('2026-12-30', { env }); assert.equal(tomorrow.status, 200); assert.equal(tomorrow.body.item.state, 'unpublished');
    assert.equal(tomorrow.body.homepage.state, 'failed', '홈페이지를 못 봤으면 못 봤다고 알린다');
  }
  assert.equal(calls.browser.length, 0);
}));
