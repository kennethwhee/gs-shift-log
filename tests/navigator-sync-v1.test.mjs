// 업무일지 → 설비 네비게이터 점검이력 전송
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { onRequestPost } from '../functions/api/shift-logs.js';
import { onRequestGet as exportLogs } from '../functions/api/navigator-inspection-export.js';

const ENDPOINT = 'https://navigator.invalid/api/shift-log-inspection-sync';
const SECRET = 'fixture-only-'.padEnd(40, 'x');
const hash = value => createHash('sha256').update(value).digest('hex');

function server(t, answer) {
  const raw = new DatabaseSync(':memory:');
  raw.exec(`
    CREATE TABLE users(employee_no TEXT PRIMARY KEY,name TEXT,role TEXT,is_active INTEGER);
    CREATE TABLE employees(employee_no TEXT PRIMARY KEY,default_role TEXT,position TEXT);
    CREATE TABLE shift_log_sessions(token_hash TEXT PRIMARY KEY,employee_no TEXT,expires_at TEXT,last_used_at TEXT);
    CREATE TABLE shift_logs(id TEXT PRIMARY KEY,work_date TEXT,shift TEXT,role TEXT,team TEXT,author TEXT,
      author_id TEXT,author_role TEXT,status TEXT,log_json TEXT,revision INTEGER,created_at TEXT,updated_at TEXT,
      last_modified_by TEXT,last_modified_by_id TEXT);
    CREATE TABLE shift_log_attachments(id TEXT PRIMARY KEY,log_id TEXT);
    CREATE TABLE legacy_logs(legacy_diary_id TEXT PRIMARY KEY,work_date TEXT,shift TEXT,role TEXT,status TEXT);
    CREATE TABLE legacy_attachments(id INTEGER PRIMARY KEY,legacy_diary_id TEXT);
  `);
  for (const [token, id, name, role] of [['a', '9100001', '시험가', 'user'], ['admin', '9100003', '시험관리', 'super_admin']]) {
    raw.prepare('INSERT INTO users VALUES(?,?,?,1)').run(id, name, role);
    raw.prepare('INSERT INTO employees VALUES(?,?,?)').run(id, 'user', 'BO1');
    raw.prepare('INSERT INTO shift_log_sessions VALUES(?,?,?,?)').run(hash(token), id, '2099-01-01', '2026-12-24');
  }
  const DB = {
    prepare(sql) {
      let args = [];
      return {
        bind(...values) { args = values; return this; },
        async first() { return raw.prepare(sql).get(...args) || null; },
        async all() { return { success: true, results: raw.prepare(sql).all(...args) }; },
        async run() { return { success: true, meta: { changes: Number(raw.prepare(sql).run(...args).changes) } }; }
      };
    },
    async batch(list) { const out = []; for (const statement of list) out.push(await statement.run()); return out; }
  };
  const sent = [], pending = [];
  t.mock.method(console, 'error', () => {});
  t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
    // Cloudflare 실행 환경은 redirect: "error"를 받으면 요청을 보내지 않고 바로 실패한다.
    if (!['follow', 'manual'].includes(init.redirect ?? 'follow')) throw new TypeError('Invalid redirect value');
    assert.equal(String(url), ENDPOINT);
    sent.push({ redirect: init.redirect, authorization: new Headers(init.headers).get('Authorization'), body: JSON.parse(init.body) });
    return answer();
  });
  t.after(async () => { await Promise.allSettled(pending); raw.close(); });
  return {
    sent,
    async act(action, log, token = 'a') {
      const response = await onRequestPost({
        env: { DB, FACILITY_NAVIGATOR_SYNC_URL: ENDPOINT, FACILITY_NAVIGATOR_SYNC_SECRET: SECRET },
        request: new Request('https://fixture.invalid/api/shift-logs', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ action, log, expectedRevision: log.serverRevision || 0 }) }),
        waitUntil: promise => pending.push(promise)
      });
      await Promise.allSettled(pending);
      const body = await response.json();
      assert.ok(response.ok, JSON.stringify(body));
      return body.log;
    }
  };
}

const diary = () => ({
  id: 'diary-1', date: '2026-12-24', shift: 'DS', role: 'BO1', team: '3파트', status: '임시저장',
  entries: [
    { id: 'e1', category: 'CM 작업', time: '10:30', tag: '006LCB10AP001', content: '메커니컬 씰 점검' },
    { id: 'e2', category: '인계사항', time: '', tag: '006LCB10AP002', content: '보내지 않는 구분' },
    { id: 'e3', category: 'TM 작업', time: '', tag: '', content: 'TAG 없음' }
  ]
});
async function approve(s) {
  let log = await s.act('save', diary());
  log = await s.act('request', log);
  return s.act('approve', log, 'admin');
}

test('결재완료가 되면 TAG가 있는 TM·BM·CM 항목을 네비게이터로 보낸다', async t => {
  const s = server(t, () => Response.json({ ok: true, result: 'applied' }));
  await approve(s);
  const last = s.sent.at(-1);
  assert.equal(last.redirect, 'manual');
  assert.equal(last.authorization, `Bearer ${SECRET}`);
  assert.equal(last.body.disposition, 'publish');
  assert.deepEqual(last.body.items.map(item => [item.tagNo, item.category, item.content]), [['006LCB10AP001', 'CM 작업', '메커니컬 씰 점검']]);
});

test('결재 전에는 비우라고만 보낸다', async t => {
  const s = server(t, () => Response.json({ ok: true, result: 'applied' }));
  await s.act('save', diary());
  assert.deepEqual([s.sent.length, s.sent[0].body.disposition, s.sent[0].body.items.length], [1, 'purge', 0]);
});

test('다른 주소로 넘기라는 응답은 따라가지 않고, 일지 저장은 그대로 끝난다', async t => {
  const s = server(t, () => new Response(null, { status: 302, headers: { Location: 'https://elsewhere.invalid/' } }));
  const log = await approve(s);
  assert.equal(log.status, '결재완료');
  assert.ok(s.sent.length >= 3 && s.sent.every(request => request.redirect === 'manual'));
});

test('수정 시각이 다른 모양으로 저장된 옛 일지도 ISO 형식으로 내보낸다', async t => {
  const raw = new DatabaseSync(':memory:');
  t.after(() => raw.close());
  raw.exec(`CREATE TABLE shift_logs(id TEXT PRIMARY KEY,work_date TEXT,shift TEXT,role TEXT,team TEXT,author TEXT,
    author_id TEXT,status TEXT,log_json TEXT,revision INTEGER,created_at TEXT,updated_at TEXT);
    CREATE TABLE ois_legacy_logs(id TEXT,work_date TEXT,content TEXT,has_content INTEGER)`);
  const times = { a: '2026-07-22 09:10:11', b: '알 수 없음', c: '', d: '2026-12-01T01:02:03.004Z' };
  for (const [id, time] of Object.entries(times)) {
    const entries = [{ id: `${id}-1`, category: 'TM 작업', time: '', tag: '006LCB10AP001', content: '점검' }];
    raw.prepare('INSERT INTO shift_logs VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(id, '2026-07-22', 'DS', 'BO1', '1파트', '시험가', '9100001', '결재완료', JSON.stringify({ entries }), 1, time, time);
  }
  const DB = { prepare: sql => ({ bind(...args) { this.args = args; return this; }, async all() { return { results: raw.prepare(sql).all(...this.args) }; } }) };
  const response = await exportLogs({
    env: { DB, FACILITY_NAVIGATOR_SYNC_SECRET: SECRET },
    request: new Request('https://fixture.invalid/api/navigator-inspection-export?limit=50&startDate=2026-07-22&endDate=2026-12-26', { headers: { Authorization: `Bearer ${SECRET}` } })
  });
  const { containers } = await response.json();
  const sent = Object.fromEntries(containers.map(item => [item.container.logId, item.container.updatedAt]));
  assert.deepEqual(Object.keys(sent).sort(), ['a', 'b', 'c', 'd']);
  for (const time of Object.values(sent)) assert.equal(new Date(time).toISOString(), time);
  assert.equal(sent.a, new Date(times.a).toISOString());
  assert.equal(sent.b, '2026-07-22T00:00:00.000Z');
  assert.equal(sent.d, times.d);
  assert.ok(containers.every(item => item.disposition === 'publish' && item.items.length === 1));
});
