// SOLAR_MISSING_DAYS_V1 (2026-12-29): 태양광 누적이 비면 어느 날이 비어서인지 카드와 만들기 전 안내에 알려 준다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const file = name => path.join(root, name);
const { cumulativeFromOfficial, missingDays } = await import(pathToFileURL(file('functions/_shared/solar-day-align-v1.js')));
const { solarMissingNote } = createRequire(import.meta.url)(file('maintenance/to-night-power.js'));
const daily = entries => new Map(Object.entries(entries));

test('가장 가까운 확정 누적 뒤로 비어 있는 날만 오래된 날부터 알려 준다', () => {
  const official = new Map([['2026-12-23', { monthly: 2800, yearly: 124000 }]]);
  const values = daily({ '2026-12-20': 10, '2026-12-24': 200, '2026-12-26': 190, '2026-12-28': 50 });
  for (const kind of ['monthly', 'yearly']) {
    assert.equal(cumulativeFromOfficial('2026-12-28', kind, values, official), null);
    assert.deepEqual(missingDays('2026-12-28', kind, values, official), ['2026-12-25', '2026-12-27'], '확정 누적(12/23) 앞은 보지 않는다');
  }
  values.set('2026-12-25', 0); values.set('2026-12-27', 100);
  assert.deepEqual(missingDays('2026-12-28', 'monthly', values, official), [], '0도 넣은 값이다');
  assert.equal(cumulativeFromOfficial('2026-12-28', 'monthly', values, official).total, 2800 + 200 + 0 + 190 + 100 + 50);
});

test('월간은 그 달, 년간은 그 해 첫날까지만 본다', () => {
  const values = daily({ '2027-01-02': 5, '2027-01-03': 5 });
  assert.deepEqual(missingDays('2027-01-03', 'monthly', values, new Map()), ['2027-01-01']);
  assert.deepEqual(missingDays('2027-01-03', 'yearly', values, new Map([['2026-12-31', { yearly: 126000 }]])), ['2027-01-01']);
});

const payload = (extra = {}) => ({ item: { values: { solarDailyGeneration: 50 } }, solarCumulative: { monthly: null, yearly: null }, solarMissing: { monthly: ['2026-12-27'], yearly: ['2026-12-27'] }, ...extra });

test('카드 글: 하루면 그 날짜, 여러 날이면 첫 날짜와 날수. 누적이 있거나 그날 값이 없으면 아무것도 적지 않는다', () => {
  assert.equal(solarMissingNote(payload(), 'monthly').text, '12/27 미입력');
  assert.match(solarMissingNote(payload(), 'yearly').title, /^12\/27 태양광 발전량이 비어 있어 .*야간\(N\/S\)/);
  assert.equal(solarMissingNote(payload({ solarMissing: { monthly: ['2026-12-25', '2026-12-27'], yearly: [] } }), 'monthly').text, '12/25 등 2일 미입력');
  assert.equal(solarMissingNote(payload({ solarMissing: { monthly: [], yearly: [] } }), 'monthly'), null);
  assert.equal(solarMissingNote(payload({ solarCumulative: { monthly: 3150, yearly: null } }), 'monthly'), null);
  assert.equal(solarMissingNote(payload({ item: { values: { solarDailyGeneration: null } } }), 'monthly'), null);
  assert.equal(solarMissingNote(payload({ solarMissing: undefined }), 'monthly'), null, '옛 서버 응답');
  assert.equal(solarMissingNote(null, 'monthly'), null);
  const long = Array.from({ length: 40 }, (_, index) => new Date(Date.UTC(2026, 0, 1 + index)).toISOString().slice(0, 10));
  assert.equal(solarMissingNote(payload({ solarMissing: { monthly: [], yearly: long } }), 'yearly'), null, '기준 누적이 없는 옛 날짜');
});

test('서버 응답: 12/27을 비워 두면 12/28의 누적은 없고 까닭이 12/27이라고 나온다. 채우면 바로 이어 센다', async () => {
  const api = await import(pathToFileURL(file('functions/api/to-night-power.js')));
  const sql = new DatabaseSync(':memory:'), token = 'solar-missing-test-session';
  sql.exec(`CREATE TABLE users(employee_no TEXT PRIMARY KEY,name TEXT,role TEXT,is_active INTEGER); CREATE TABLE employees(employee_no TEXT PRIMARY KEY,position TEXT,is_allowed INTEGER);
    CREATE TABLE shift_log_sessions(token_hash TEXT PRIMARY KEY,employee_no TEXT,expires_at TEXT); INSERT INTO users VALUES ('to','TEST TO','user',1); INSERT INTO employees VALUES ('to','TO',1);
    CREATE TABLE morning_meeting_auto_history_overrides(target_date TEXT PRIMARY KEY, values_json TEXT NOT NULL);
    INSERT INTO morning_meeting_auto_history_overrides VALUES ('2026-12-26','{"powerSolar":190,"powerSolarMonthly":3000,"powerSolarYearly":124500}');`);
  sql.prepare('INSERT INTO shift_log_sessions VALUES (?,?,?)').run(createHash('sha256').update(token).digest('hex'), 'to', new Date(Date.now() + 3600000).toISOString());
  const statement = (query, values = []) => ({ query, values, bind: (...next) => statement(query, next), first: async () => sql.prepare(query).get(...values) || null, all: async () => ({ results: sql.prepare(query).all(...values) }) });
  const DB = { prepare: query => statement(query), batch: async list => list.map(item => { const run = sql.prepare(item.query); return run.columns().length ? { results: run.all(...item.values) } : (run.run(...item.values), { results: [] }); }) };
  const call = async (method, date, solarDailyGeneration) => (await api[method === 'POST' ? 'onRequestPost' : 'onRequestGet']({ env: { DB }, request: new Request('https://example.test/api/to-night-power?date=' + date, { method,
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', Origin: 'https://example.test' },
    ...(method === 'POST' ? { body: JSON.stringify({ targetDate: date, shift: 'NS', role: 'TO', expectedRevision: 0, sourceLogId: 'employee-position:to', sourceLogRevision: 1, values: { generatorEcmsGen1: 1, ismartReception: 0, epowerTransmission: 1, solarDailyGeneration } }) } : {}) }) })).json();
  await call('POST', '2026-12-26', 190);
  const saved = await call('POST', '2026-12-28', 50);
  assert.deepEqual([saved.solarCumulative, saved.solarMissing], [{ monthly: null, yearly: null }, { monthly: ['2026-12-27'], yearly: ['2026-12-27'] }], JSON.stringify(saved));
  assert.deepEqual((await call('GET', '2026-12-27')).solarMissing, null, '저장된 것이 없는 날');
  await call('POST', '2026-12-27', 100);
  const filled = await call('GET', '2026-12-28');
  assert.deepEqual([filled.solarCumulative, filled.solarMissing], [{ monthly: 3150, yearly: 124650 }, { monthly: [], yearly: [] }]);
});

test('화면: 카드에 표시를 붙이고, 최종 엑셀 누락 안내에도 날짜를 덧붙인다', () => {
  const card = readFileSync(file('maintenance/to-night-power.js'), 'utf8'), script = readFileSync(file('script.js'), 'utf8');
  assert.match(card, /function renderMeeting\(\) \{\s*drawMeeting\(\);\s*renderSolarMissing\(\);\s*\}/);
  assert.match(card, /:has\(\+ \[data-morning-card-override="true"\]\)\{display:none;\}/);
  assert.match(script, /solarMissingText\?\.\(item\?\.key, closedValuesTargetDate\)/);
  assert.match(readFileSync(file('index.html'), 'utf8'), /to-night-power\.js\?[^"]*solarMissing=20261229-v1/);
});
