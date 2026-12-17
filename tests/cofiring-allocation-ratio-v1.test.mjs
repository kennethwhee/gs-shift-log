import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import * as fixture from './helpers/cofiring-review-fixture.mjs';
import * as api from '../functions/api/cofiring-allocation-ratios.js';

// COFIRING_ALLOCATION_RATIO_V1: unit-1 organic/manure shares saved per date on the
// server. An unsaved date inherits the latest earlier saved date (user choice
// 2026-12-18); before any saved date the split stays 50:50.
const require = createRequire(import.meta.url);
const storage = require('../maintenance/cofiring-allocation-ratio-storage.js');

async function call(db, { method = 'GET', query = '', body, token = 'valid', headers = {} } = {}) {
  const post = method === 'POST';
  const request = new Request('https://review.invalid/api/cofiring-allocation-ratios' + query, { method,
    headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(post ? { 'Content-Type': 'application/json', 'X-ShiftLog-Client': 'desktop' } : {}), ...headers },
    ...(post ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}) });
  const response = await api.onRequest({ request, env: { DB: db } });
  return { status: response.status, payload: await response.json() };
}
const share = (effectiveDate, organic, manure = organic, requestId = crypto.randomUUID()) => ({ effectiveDate, organic, manure, requestId });
const read = (db, date) => call(db, { query: '?targetDate=' + date });

test('an unsaved history reads 50:50 for any day and requires a login', async t => {
  const db = fixture.database(t);
  assert.equal((await call(db, { query: '?targetDate=2026-12-17', token: '' })).status, 401);
  const out = await read(db, '2026-12-17');
  assert.equal(out.status, 200);
  assert.deepEqual(out.payload, { ok: true, targetDate: '2026-12-17', source: 'default', effectiveDate: null,
    organic: 50, manure: 50, updatedByName: '', updatedAt: '' });
  assert.equal((await read(db, '2026-02-30')).status, 400);
});

test('a saved day applies to later unsaved days until the next saved day', async t => {
  const db = fixture.database(t);
  assert.equal((await call(db, { method: 'POST', body: share('2026-12-10', 100) })).status, 200);
  assert.equal((await call(db, { method: 'POST', body: share('2026-12-14', 50, 60) })).status, 200);
  const at = async date => { const { payload } = await read(db, date); return [payload.source, payload.effectiveDate, payload.organic, payload.manure]; };
  assert.deepEqual(await at('2026-12-09'), ['default', null, 50, 50]);
  assert.deepEqual(await at('2026-12-10'), ['saved', '2026-12-10', 100, 100]);
  assert.deepEqual(await at('2026-12-11'), ['saved', '2026-12-10', 100, 100]);
  assert.deepEqual(await at('2026-12-13'), ['saved', '2026-12-10', 100, 100]);
  assert.deepEqual(await at('2026-12-14'), ['saved', '2026-12-14', 50, 60]);
  assert.deepEqual(await at('2027-01-31'), ['saved', '2026-12-14', 50, 60]);
  assert.equal((await read(db, '2026-12-11')).payload.updatedByName, '검토 사용자');
});

test('the latest save for the same day wins and a repeated request is not stored twice', async t => {
  const db = fixture.database(t);
  const first = share('2026-12-17', 100);
  assert.equal((await call(db, { method: 'POST', body: first })).status, 200);
  const replay = await call(db, { method: 'POST', body: first });
  assert.equal(replay.status, 200); assert.equal(replay.payload.replayed, true);
  assert.equal((await call(db, { method: 'POST', body: { ...first, organic: 70 } })).status, 409);
  assert.equal((await call(db, { method: 'POST', body: share('2026-12-17', 70, 100) })).status, 200);
  assert.deepEqual([(await read(db, '2026-12-17')).payload.organic, (await read(db, '2026-12-17')).payload.manure], [70, 100]);
  const rows = db.raw.prepare('SELECT COUNT(*) AS n FROM cofiring_allocation_ratio_history').get();
  assert.equal(rows.n, 2);
});

test('only valid shares from a signed-in PC screen are saved', async t => {
  const db = fixture.database(t);
  for (const bad of [101, -1, 33.333, '50', null]) {
    const out = await call(db, { method: 'POST', body: share('2026-12-17', bad, 50) });
    assert.equal(out.status, 400, String(bad));
  }
  assert.equal((await call(db, { method: 'POST', body: share('2026-12-17', 33.33, 66.67) })).status, 200);
  assert.equal((await call(db, { method: 'POST', body: share('2099-01-01', 100) })).status, 400);
  assert.equal((await call(db, { method: 'POST', body: { ...share('2026-12-17', 100), extra: 1 } })).status, 400);
  assert.equal((await call(db, { method: 'POST', body: share('2026-12-17', 100), headers: { 'X-ShiftLog-Client': 'mobile' } })).status, 403);
  assert.equal((await call(db, { method: 'POST', body: share('2026-12-17', 100), headers: { 'User-Agent': 'Mozilla/5.0 (iPhone)' } })).status, 403);
  assert.equal((await call(db, { method: 'POST', body: share('2026-12-17', 100), token: 'expired' })).status, 401);
  assert.equal((await read(db, '2026-12-17')).payload.organic, 33.33);
});

function fakeServer() {
  const saved = [], requests = [];
  async function fetch(url, init = {}) {
    requests.push({ url, init });
    const respond = (body, status = 200) => ({ ok: status === 200, status, json: async () => body });
    if ((init.method || 'GET') === 'GET') {
      const date = new URL(url, 'https://review.invalid').searchParams.get('targetDate');
      let best = null; for (const row of saved) if (row.effectiveDate <= date && (!best || row.effectiveDate >= best.effectiveDate)) best = row;
      return respond({ ok: true, targetDate: date, source: best ? 'saved' : 'default', effectiveDate: best?.effectiveDate ?? null,
        organic: best?.organic ?? 50, manure: best?.manure ?? 50, updatedByName: best ? '검토 사용자' : '', updatedAt: '' });
    }
    const body = JSON.parse(init.body);
    if (fetch.failSave) return respond({ ok: false, message: '저장 실패 시험' }, 500);
    saved.push(body);
    return respond({ ok: true, entry: { ...body, updatedByName: '검토 사용자', updatedAt: '2026-12-18T00:00:00Z' } });
  }
  return { fetch, saved, requests };
}

test('the screen store reads the day\'s share, saves edits and keeps a failed save visible', async () => {
  const server = fakeServer();
  server.saved.push({ effectiveDate: '2026-12-16', organic: 100, manure: 100 });
  let changes = 0;
  const store = storage.create({ fetch: server.fetch, getHeaders: () => ({ Authorization: 'Bearer test' }), onChange: () => changes++ });
  store.select('2026-12-17');
  assert.equal(await store.load(), true);
  let s = store.state();
  assert.deepEqual([s.source, s.effectiveDate, s.organic, s.manure, s.loaded], ['saved', '2026-12-16', 100, 100, true]);
  assert.equal(await store.save({ organic: 70, manure: 100 }), true);
  s = store.state();
  assert.deepEqual([s.source, s.effectiveDate, s.organic], ['saved', '2026-12-17', 70]);
  const post = server.requests.at(-1);
  assert.equal(post.init.headers['X-ShiftLog-Client'], 'desktop');
  assert.deepEqual({ ...JSON.parse(post.init.body), requestId: '' }, { effectiveDate: '2026-12-17', organic: 70, manure: 100, requestId: '' });
  server.fetch.failSave = true;
  assert.equal(await store.save({ organic: 60, manure: 100 }), false);
  s = store.state();
  assert.equal(s.saveError, '저장 실패 시험'); assert.equal(s.error, ''); assert.equal(s.loaded, true); assert.equal(s.organic, 70);
  assert.equal(await store.save({ organic: 101, manure: 100 }), false);
  assert.ok(changes > 0);
});

test('a late answer for another day or an inconsistent answer is not applied', async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const fetch = async url => { await gate; const date = new URL(url, 'https://review.invalid').searchParams.get('targetDate');
    return { ok: true, status: 200, json: async () => ({ ok: true, targetDate: date, source: 'saved', effectiveDate: '2026-12-16', organic: 100, manure: 100 }) }; };
  const store = storage.create({ fetch, getHeaders: () => ({ Authorization: 'Bearer test' }) });
  store.select('2026-12-17'); const late = store.load();
  store.select('2026-12-18'); release();
  assert.equal(await late, false);
  assert.equal(store.state().targetDate, '2026-12-18'); assert.equal(store.state().loaded, false);
  const wrong = storage.create({ fetch: async () => ({ ok: true, status: 200, json: async () => ({ ok: true, targetDate: '2026-12-17', source: 'saved', effectiveDate: '2026-12-19', organic: 100, manure: 100 }) }), getHeaders: () => ({ Authorization: 'Bearer test' }) });
  wrong.select('2026-12-17');
  assert.equal(await wrong.load(), false);
  assert.match(wrong.state().error, /선택한 날짜와 맞지 않습니다/);
});

test('the screen loads the store, saves daily edits and re-closes the shown day after a save', () => {
  const ui = fs.readFileSync('maintenance/cofiring-period-ui-v5.js', 'utf8');
  assert.doesNotMatch(ui, /localStorage\?\.(?:get|set)Item\(RATIO_PREF_KEY/);
  for (const piece of ['const ratioApi=root.CofiringAllocationRatioStorage;', 'ratios?.select(p.targetDate)', 'ratios?.load({force})',
    'scheduleRatioSave()', 'flushRatioSave();', "'cofiring:allocation-ratio-saved'", '유기성 배분비 저장을 확인한 뒤 마감합니다.']) assert.ok(ui.includes(piece), piece);
  const history = fs.readFileSync('maintenance/cofiring-date-history-v1.js', 'utf8');
  assert.match(history, /'cofiring:allocation-ratio-saved',\s*event=>\{if\(event\?\.detail\?\.targetDate===dateInput\?\.value\)arm\(false\);\}/);
  const index = fs.readFileSync('index.html', 'utf8');
  const storeAt = index.indexOf('/maintenance/cofiring-allocation-ratio-storage.js?v=20261218-v1');
  assert.ok(storeAt > 0 && storeAt < index.indexOf('/maintenance/cofiring-period-ui-v5.js?'), 'store loads before the screen');
  assert.match(index, /cofiring-period-ui-v5\.js\?[^"]*ratioServer=20261218-v1/);
  assert.match(index, /cofiring-date-history-v1\.js\?[^"]*ratioServer=20261218-v1/);
});
