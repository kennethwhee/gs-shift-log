// 효율팀 > 기동/정지 > 절차서 'TBN Rolling·Tie-in·Tie-out' 탭 기록 추가 (TBN_RECORDS_V1, 2026-12-30): 저장 API · 화면 계산 · 연결
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { DatabaseSync } from 'node:sqlite';
import { onRequest, normalizeValues, validAt, TBN_FIELDS } from '../functions/api/startup-tbn-records.js';

const root = new URL('../', import.meta.url);
const read = path => fs.readFileSync(new URL(path, root), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));

function createD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`CREATE TABLE users (employee_no TEXT PRIMARY KEY, name TEXT, role TEXT, is_active INTEGER);
    CREATE TABLE employees (employee_no TEXT PRIMARY KEY, default_role TEXT);
    CREATE TABLE shift_log_sessions (token_hash TEXT PRIMARY KEY, employee_no TEXT, expires_at TEXT, last_used_at TEXT);`);
  return {
    sqlite,
    prepare(sql) {
      let args = [];
      const statement = {
        bind(...values) { args = values; return statement; },
        async first() { const row = sqlite.prepare(sql).get(...args); return row ? { ...row } : null; },
        async all() { return { results: sqlite.prepare(sql).all(...args).map(row => ({ ...row })) }; },
        async run() { const info = sqlite.prepare(sql).run(...args); return { meta: { changes: Number(info.changes) } }; }
      };
      return statement;
    }
  };
}
async function addUser(db, employeeNo, name, token, role = 'user') {
  db.sqlite.prepare('INSERT INTO users VALUES (?,?,?,1)').run(employeeNo, name, role);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  const hash = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
  db.sqlite.prepare('INSERT INTO shift_log_sessions VALUES (?,?,?,?)').run(hash, employeeNo, new Date(Date.now() + 3600000).toISOString(), '');
}
async function setup() {
  const db = createD1();
  await addUser(db, '1001', '김운전', 'token-a');
  await addUser(db, '1002', '박교대', 'token-b');
  await addUser(db, '2014081', '이휘근', 'token-admin', 'super_admin');
  return db;
}
const BASE = 'https://gs-shift-log.pages.dev/api/startup-tbn-records';
async function call(db, { method = 'GET', query = '', token = 'token-a', body, headers = {} } = {}) {
  const init = { method, headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers } };
  if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers = { 'Content-Type': 'application/json', 'X-ShiftLog-Client': 'desktop', ...init.headers };
  } else if (method !== 'GET') init.headers = { 'X-ShiftLog-Client': 'desktop', ...init.headers };
  const response = await onRequest({ request: new Request(BASE + query, init), env: { DB: db } });
  return { status: response.status, payload: await response.json() };
}
let sequence = 0;
const rid = () => 'tbn-' + String(++sequence).padStart(4, '0') + '-0000-0000-0000';
const tieIn = (extra = {}) => ({ kind: 'tiein', unit: 2, at: '2026-12-21T04:04',
  values: { blr1: '92', blr2: '31.4', mw: '96.2', msp1: '157', msp2: '149', mst1: '541', mst2: '532', rhp1: '30.1', rhp2: '29.8', rht1: '540', rht2: '531',
    lpSrc: '#1', lpp: '8.2', lpf: '12.4', htr6: '#1, #2', hpf: '6.1' },
  auto: ['blr1', 'blr2', 'mw', 'msp1', 'msp2', 'mst1', 'mst2', 'rhp1', 'rhp2', 'rht1', 'rht2', 'lpp', 'lpf', 'hpf'], requestId: rid(), ...extra });

test('TBN records API: signed-in staff only; adding is from the same site on a PC; kind · unit · time · values are checked', async () => {
  const db = await setup();
  assert.equal((await call(db, { token: '' })).status, 401);
  const empty = await call(db);
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.payload.items, []);
  assert.equal((await call(db, { method: 'POST', body: tieIn(), headers: { 'X-ShiftLog-Client': 'mobile' } })).status, 403);
  assert.equal((await call(db, { method: 'POST', body: tieIn(), headers: { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148' } })).status, 403);
  assert.equal((await call(db, { method: 'POST', body: tieIn(), headers: { Origin: 'https://evil.example' } })).status, 403);
  for (const bad of [{ kind: 'rolling2' }, { unit: 3 }, { unit: '2' }, { at: '2026-12-21 04:04' }, { at: '2026-02-30T04:04' }, { at: '2020-12-31T23:59' },
    { at: '2999-01-01T00:00' }, { values: { ...tieIn().values, blr: '30' } }, { values: { ...tieIn().values, mw: '96,2' } }, { values: { ...tieIn().values, htr6: 'Aux. BLR' } },
    { values: { ...tieIn().values, lpSrc: '#3' } }, { auto: ['blr'] }, { coal: 'KRU' }]) {
    const response = await call(db, { method: 'POST', body: tieIn(bad) });
    assert.equal(response.status, 400, JSON.stringify(bad));
  }
  assert.equal((await call(db, { method: 'POST', body: { ...tieIn(), requestId: 'short' } })).status, 400);
  assert.equal((await call(db, { method: 'PATCH', body: tieIn() })).status, 405);
  assert.deepEqual((await call(db)).payload.items, [], 'nothing saved by refused requests');
});

test('adding a record: values tidied like the table (numbers trimmed, "-" = blank), no coal type, DataPARC marks only on filled cells', async () => {
  const db = await setup();
  const body = tieIn({ values: { ...tieIn().values, mw: ' 096.20 ', lpf: '-', hpf: '' } });
  const saved = await call(db, { method: 'POST', body });
  assert.equal(saved.status, 201);
  const item = saved.payload.item;
  assert.equal(item.kind, 'tiein');
  assert.equal(item.unit, 2);
  assert.equal(item.at, '2026-12-21T04:04');
  assert.equal(item.revision, 1);
  assert.equal(item.createdById, '1001');
  assert.equal(item.createdByName, '김운전');
  assert.equal(item.values.mw, '96.2');
  assert.equal(item.values.lpf, '');
  assert.equal(item.values.hpf, '');
  assert.deepEqual(Object.keys(item.values), Object.keys(TBN_FIELDS.tiein), 'every Tie-in cell, in table order');
  assert.equal('coal' in item.values, false, '12-30 사용자: 새 기록은 탄종 비워 두기');
  assert.ok(!item.auto.includes('lpf') && !item.auto.includes('hpf') && item.auto.includes('mw'), 'blank cells are not marked as DataPARC values');
  // 같은 요청을 다시 보내면 처음 결과(중복 추가 없음)
  const again = await call(db, { method: 'POST', body });
  assert.equal(again.status, 200);
  assert.equal(again.payload.replayed, true);
  assert.equal(again.payload.item.id, item.id);
  // 같은 종류·호기·시점은 한 번만(다른 사람이 눌러도)
  const twice = await call(db, { method: 'POST', token: 'token-b', body: tieIn() });
  assert.equal(twice.status, 409);
  assert.equal(twice.payload.code, 'DUPLICATE');
  assert.match(twice.payload.message, /2026-12-21 04:04 #2 Tie-in 기록이 이미 있습니다\(김운전\)/);
  // 다른 호기·다른 종류는 따로
  assert.equal((await call(db, { method: 'POST', body: tieIn({ unit: 1 }) })).status, 201);
  const rolling = await call(db, { method: 'POST', token: 'token-b', body: { kind: 'rolling', unit: 1, at: '2026-12-20T18:40',
    values: { blr: '30', msp: '100', mst: '498', flow: '124', rhp: '9', rht: '492', mode: 'Hot', curve: 'N1', hpt: '477', ipt: '401', lpSrc: 'Aux. BLR' }, requestId: rid() } });
  assert.equal(rolling.status, 201);
  assert.equal(rolling.payload.item.values.hpf, '', 'missing cells are blank');
  const list = (await call(db, { token: 'token-b' })).payload.items;
  assert.deepEqual(list.map(entry => [entry.kind, entry.unit, entry.at]), [['tiein', 1, '2026-12-21T04:04'], ['tiein', 2, '2026-12-21T04:04'], ['rolling', 1, '2026-12-20T18:40']], 'newest first, #1 before #2 at the same minute');
});

test('editing and deleting: the person who added it or a super admin; stale revisions are refused; a deleted point can be added again', async () => {
  const db = await setup();
  const { item } = (await call(db, { method: 'POST', body: tieIn() })).payload;
  const edit = { kind: 'tiein', unit: 2, at: '2026-12-21T04:05', values: { ...item.values, htr6: '#2' }, auto: item.auto, expectedRevision: 1 };
  const other = await call(db, { method: 'PUT', query: `?id=${item.id}`, token: 'token-b', body: edit });
  assert.equal(other.status, 403);
  assert.match(other.payload.message, /추가한 사람\(김운전\)이나 최고관리자만/);
  assert.equal((await call(db, { method: 'PUT', query: `?id=${item.id}`, body: { ...edit, expectedRevision: 2 } })).status, 409);
  const mine = await call(db, { method: 'PUT', query: `?id=${item.id}`, body: edit });
  assert.equal(mine.status, 200);
  assert.equal(mine.payload.item.revision, 2);
  assert.equal(mine.payload.item.at, '2026-12-21T04:05');
  assert.equal(mine.payload.item.values.htr6, '#2');
  const same = await call(db, { method: 'PUT', query: `?id=${item.id}`, body: { ...edit, expectedRevision: 2 } });
  assert.equal(same.payload.unchanged, true);
  assert.equal(same.payload.item.revision, 2, 'no change → no new revision');
  // 최고관리자는 남의 기록도 고치고 지운다
  const admin = await call(db, { method: 'PUT', query: `?id=${item.id}`, token: 'token-admin', body: { ...edit, kind: 'tieout', values: { blr1: '0', blr2: '87' }, auto: [], expectedRevision: 2 } });
  assert.equal(admin.status, 200);
  assert.equal(admin.payload.item.kind, 'tieout', 'a wrong kind can be fixed');
  assert.equal(admin.payload.item.updatedByName, '이휘근');
  assert.equal(admin.payload.item.createdByName, '김운전', 'who added it stays');
  // 시점을 다른 기록과 겹치게 고치면 거절
  const second = (await call(db, { method: 'POST', body: tieIn({ kind: 'tieout', at: '2026-12-21T23:56', values: {} }) })).payload.item;
  const clash = await call(db, { method: 'PUT', query: `?id=${second.id}`, body: { kind: 'tieout', unit: 2, at: '2026-12-21T04:05', values: {}, expectedRevision: 1 } });
  assert.equal(clash.status, 409);
  assert.equal(clash.payload.code, 'DUPLICATE');
  assert.equal((await call(db, { method: 'DELETE', query: `?id=${item.id}&revision=3`, token: 'token-b' })).status, 403);
  assert.equal((await call(db, { method: 'DELETE', query: `?id=${item.id}&revision=2`, token: 'token-admin' })).status, 409, 'stale revision');
  const removed = await call(db, { method: 'DELETE', query: `?id=${item.id}&revision=3`, token: 'token-admin' });
  assert.deepEqual(removed.payload, { ok: true, id: item.id, deleted: true });
  assert.deepEqual((await call(db)).payload.items.map(entry => entry.id), [second.id]);
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS n FROM startup_tbn_records').get().n, 2, 'the deleted row stays in the table');
  const readd = await call(db, { method: 'POST', body: tieIn({ kind: 'tieout', at: '2026-12-21T04:05', values: {} }) });
  assert.equal(readd.status, 201, 'the deleted point can be added again');
  assert.equal((await call(db, { method: 'DELETE', query: `?id=${item.id}&revision=3` })).payload.deleted, false, 'already deleted');
});

test('value and time rules (same as the screen)', () => {
  assert.deepEqual(Object.keys(TBN_FIELDS.rolling), ['blr', 'msp', 'mst', 'flow', 'rhp', 'rht', 'mode', 'curve', 'hpt', 'ipt', 'lpSrc', 'lpp', 'lpf', 'hpp', 'hpf']);
  assert.deepEqual(Object.keys(TBN_FIELDS.tiein), ['blr1', 'blr2', 'mw', 'msp1', 'msp2', 'mst1', 'mst2', 'rhp1', 'rhp2', 'rht1', 'rht2', 'lpSrc', 'lpp', 'lpf', 'htr6', 'hpf']);
  assert.deepEqual(Object.keys(TBN_FIELDS.tieout), ['blr1', 'blr2', 'mw', 'flow1', 'flow2', 'msp1', 'msp2', 'mst1', 'mst2', 'rhp1', 'rhp2', 'rht1', 'rht2', 'htr6', 'lpSrc', 'lpp', 'lpf', 'hpf']);
  assert.deepEqual(normalizeValues('rolling', { blr: '+030.0', msp: -0, mst: 498, mode: ' Warm ', curve: 'N4' }).blr, '30');
  assert.equal(normalizeValues('rolling', { msp: -0 }).msp, '0');
  assert.equal(normalizeValues('rolling', { mst: 498.25 }).mst, '498.25');
  assert.equal(normalizeValues('rolling', { mode: ' Warm ' }).mode, 'Warm');
  assert.equal(normalizeValues('rolling', { mode: 'warm' }), null, 'choices are exact');
  assert.equal(normalizeValues('rolling', { blr: '1e3' }), null);
  assert.equal(normalizeValues('rolling', { blr: '1234567' }), null);
  assert.equal(normalizeValues('rolling', { blr: '1.2345' }), null);
  assert.equal(normalizeValues('rolling', { blr1: '30' }), null, 'a Tie-in cell is not a Rolling cell');
  // 원본 표처럼 숫자 뒤 괄호 메모 하나('7.7(Aux. BLR)')
  assert.equal(normalizeValues('rolling', { hpf: '7.7(Aux. BLR)' }).hpf, '7.7(Aux. BLR)');
  assert.equal(normalizeValues('rolling', { hpf: ' 7.70 ( Aux. BLR ) ' }).hpf, '7.7(Aux. BLR)');
  for (const bad of ['7.7(Aux. BLR) 더', '7.7((a))', '7.7(1234567890123)', '(Aux. BLR)', '7.7()']) assert.equal(normalizeValues('rolling', { hpf: bad }), null, bad);
  const now = Date.parse('2026-12-30T04:00:00+09:00');
  assert.equal(validAt('2026-12-30T04:01', now), true, '1 minute of slack');
  assert.equal(validAt('2026-12-30T04:02', now), false, 'no future time');
  assert.equal(validAt('2021-01-01T00:00', now), true);
  assert.equal(validAt('2026-12-30T24:00', now), false);
});

/* 화면 모듈(vm): 칸·TAG·채우기·표 줄 계산, 보기 모듈과 연결(표 맨 위 · 찾기 · 출력) */
function loadScreen() {
  const sandbox = { document: { readyState: 'complete', getElementById: () => null, querySelector: () => null } };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  for (const file of ['startup-plan-model.js', 'startup-procedure-data.js', 'startup-upsets-data.js', 'startup-reference-data.js', 'startup-procedure.js', 'startup-tbn-records.js']) vm.runInContext(read(`efficiency/${file}`), sandbox);
  return { calc: sandbox.GSStartupTbnRecords.calc, model: sandbox.GSStartupPlanModel, ref: sandbox.GSStartupReferenceData, view: sandbox.GSStartupProcedure };
}
const width = row => row.reduce((sum, cell) => sum + (typeof cell === 'object' ? cell.c || 1 : 1), 0);

test('screen: the same cells as the server, every added row as wide as the original table, TAGs from the user (12-30 DCS Popup Trend)', () => {
  const { calc, ref } = loadScreen();
  for (const kind of calc.KINDS) assert.deepEqual([...calc.FIELDS[kind]], Object.keys(TBN_FIELDS[kind]), `${kind}: same cells as the API`);
  const tables = ref.docs.records.tables;
  calc.KINDS.forEach((kind, index) => {
    assert.equal(calc.COLUMNS[kind].length, width(tables[index].head[0]), `${tables[index].title}: one cell per column`);
    const used = calc.COLUMNS[kind].flat().filter(key => !['date', 'coal', 'unit'].includes(key));
    assert.deepEqual([...used].sort(), [...calc.FIELDS[kind]].sort(), `${kind}: every saved cell is shown once`);
    const laid = calc.LAYOUT[kind].flat().map(name => name.replace('*', ''));
    const expanded = laid.flatMap(key => (kind !== 'rolling' && ['blr', 'msp', 'mst', 'rhp', 'rht', 'flow'].includes(key)) ? [`${key}1`, `${key}2`] : [key]);
    assert.deepEqual([...expanded].sort(), [...calc.FIELDS[kind]].sort(), `${kind}: the editor shows every cell`);
  });
  // 사용자 TAG(12-30 03:46) + 그 전 확인 TAG, Rolling은 Lead 보일러
  assert.deepEqual([...calc.tagsFor('tiein', 2)], ['HICUM04BLR1', 'HICUM04BLR2', 'MKA10CE001-XE01_V2', 'PIC104LBA01CP201', 'PIC204LBA01CP201', '106LBA01CT901XQ01', '206LBA01CT901XQ01',
    '106LBB10CP901XQ01', '206LBB10CP901XQ01', '106LBB10CT201XQ01', '206LBB10CT201XQ01', '000LBG20CP901XQ01']);
  assert.equal(calc.tagsFor('tieout', 1).length, 14, 'Tie-out = 14 TAGs (one request holds 16)');
  assert.ok(calc.tagsFor('tieout', 1).includes('106LBA01CF901-CAL') && calc.tagsFor('tieout', 1).includes('206LBA01CF901-CAL'));
  assert.deepEqual([...calc.tagsFor('rolling', 2)], ['HICUM04BLR2', 'PIC204LBA01CP201', '206LBA01CT901XQ01', '206LBA01CF901-CAL', '206LBB10CP901XQ01', '206LBB10CT201XQ01',
    'MAA10CT045-XE01_V2', 'MAB10CT045-XE01_V2', '000LBG20CP901XQ01', '000LBG30CP201XQ01']);
  // TBN_RECORDS_V2: LP·HP 유량은 DataPARC에 없는 DCS 계산 TAG(LP_TOTAL · HP_TOTAL_CONVERT) → 직접 입력, 채우기 요청에 넣지 않음(05:03 사용자)
  for (const kind of calc.KINDS) for (const unit of [1, 2]) assert.ok(!calc.tagsFor(kind, unit).some(tag => /^(LP_TOTAL|HP_TOTAL_CONVERT)$/.test(tag)), `${kind} #${unit}: no DCS-only TAG`);
  assert.equal(calc.tagOf('tiein', 2, 'lpf'), '');
  assert.equal(calc.tagOf('rolling', 1, 'hpf'), '');
  assert.match(calc.MANUAL.lpf, /DataPARC에 없음 — DCS LP_TOTAL/);
  assert.match(calc.MANUAL.hpf, /DataPARC에 없음 — DCS HP_TOTAL_CONVERT/);
  for (const kind of calc.KINDS) for (const unit of [1, 2]) for (const tag of calc.tagsFor(kind, unit)) assert.match(tag, /^[A-Z0-9][A-Z0-9_-]{1,63}$/, 'a TAG the minute-data request accepts');
});

test('screen: filling takes that minute of the saved 1-minute values, rounds like the table, Curve and Mode from the casing temperatures', () => {
  const { calc, model } = loadScreen();
  const minutes = (value, at) => { const values = Array(1441).fill(null); values[at] = value; return values; };
  const at = 4 * 60 + 4;
  const tags = { HICUM04BLR1: 92.44, HICUM04BLR2: -0.3, 'MKA10CE001-XE01_V2': 96.449, PIC104LBA01CP201: 157.4, PIC204LBA01CP201: 151.6, '106LBA01CT901XQ01': 540.5,
    '106LBB10CP901XQ01': 30.06, '206LBB10CT201XQ01': 518.7, '000LBG20CP901XQ01': 8.25, LP_TOTAL: -0.2, HP_TOTAL_CONVERT: 6.08 };
  const part = { date: '2026-12-21', tags: Object.fromEntries(Object.entries(tags).map(([tag, value]) => [tag, { status: 'ok', values: minutes(value, at) }])) };
  part.tags['206LBA01CT901XQ01'] = { status: 'failed', failure: '없음' };
  const { values, missing } = calc.fillValues('tiein', 2, '2026-12-21T04:04', part, model);
  assert.deepEqual(plain(values), { blr1: '92.4', blr2: '0', mw: '96.4', msp1: '157', msp2: '152', mst1: '541', rhp1: '30.1', rht2: '519', lpp: '8.3' }, 'LP·HP 유량은 직접 입력(DataPARC 값이 있어도 채우지 않음)');
  assert.deepEqual([...missing].sort(), ['mst2', 'rhp2', 'rht1'].sort(), 'a failed or empty TAG stays blank — never guessed');
  assert.deepEqual(plain(calc.fillValues('tiein', 2, '2026-12-21T04:05', part, model).values), {}, 'another minute has no value');
  assert.equal(calc.shown('msp1', 99.5), '100');
  assert.equal(calc.shown('rhp', -0.04), '0');
  assert.equal(calc.shown('flow2', -3.2), '0', 'flow · Master · MW below zero = 0 (stopped)');
  assert.equal(calc.shown('rhp2', -0.4), '-0.4', 'a pressure keeps its sign');
  // Rolling: Lead 보일러 TAG, Casing 온도 → Curve · Start up Mode(기동 조건 판단과 같은 기준)
  const rollingPart = { date: '2026-12-20', tags: { 'MAA10CT045-XE01_V2': { status: 'ok', values: minutes(477, 0) }, 'MAB10CT045-XE01_V2': { status: 'ok', values: minutes(401, 0) }, HICUM04BLR1: { status: 'ok', values: minutes(30.2, 0) } } };
  const rolling = calc.fillValues('rolling', 1, '2026-12-20T00:00', rollingPart, model).values;
  assert.deepEqual([rolling.blr, rolling.hpt, rolling.ipt, rolling.curve, rolling.mode], ['30.2', '477', '401', 'N1', 'Hot'], 'the 2026-06-11 row: 477/401 → N1 Hot');
  const warm = calc.fillValues('rolling', 1, '2026-12-20T00:00', { tags: { 'MAA10CT045-XE01_V2': { status: 'ok', values: minutes(362, 0) }, 'MAB10CT045-XE01_V2': { status: 'ok', values: minutes(373, 0) } } }, model).values;
  assert.deepEqual([warm.curve, warm.mode], ['N4', 'Warm']);
  assert.deepEqual(plain(calc.fillValues('rolling', 1, '2026-12-20T00:00', { tags: {} }, model).values), {}, 'no casing values → no curve');
});

test('screen: added rows look like the original rows (time · unit in the date cell, "a : b" pairs, "-" for blanks, coal type blank) and join the table, search and print', () => {
  const { calc, ref, view } = loadScreen();
  const item = { id: 7, kind: 'tieout', unit: 2, at: '2026-12-21T23:56', values: { blr1: '90.6', blr2: '0', mw: '88.2', flow1: '262', msp1: '156', htr6: '#1', lpSrc: '#1, #2' } };
  const cells = calc.cellTexts(item);
  assert.equal(cells.length, 13);
  assert.deepEqual(plain(cells), ['2026-12-21 23:56', '90.6 : 0', '88.2', '262 : -', '156 : -', '-', '-', '-', '#1', '#1, #2', '-', '-', '-']);
  const rolling = calc.cellTexts({ id: 8, kind: 'rolling', unit: 1, at: '2026-12-20T18:40', values: { blr: '30', mode: 'Cold', curve: 'N5' } });
  assert.deepEqual(plain(rolling.slice(0, 4)), ['2026-12-20 18:40', '', '#1', '30'], 'coal type blank (12-30 사용자), Lead Boiler = unit');
  assert.ok(calc.rowText(item).includes('#2'), 'search finds the unit of a Tie-out row');
  const sorted = [{ id: 1, at: '2026-12-21T04:04', unit: 2 }, { id: 2, at: '2026-12-23T00:07', unit: 2 }, { id: 3, at: '2026-12-21T04:04', unit: 1 }].sort(calc.byNewest).map(entry => entry.id);
  assert.deepEqual(sorted, [2, 3, 1], 'newest first, #1 before #2 at the same minute');
  // 보기 모듈 연결점
  const js = read('efficiency/startup-procedure.js');
  assert.match(js, /const added = recordsOn\(key\) \? records\.count\(index\) : 0;/);
  assert.match(js, /<tbody>\$\{addedRows\}\$\{rows\.map\(/, 'added rows on top of the original rows');
  assert.match(js, /setRecords\(value\) \{ records = value; \}/);
  assert.match(js, /root\.GSStartupTbnRecords\?\.attach\(host\);/);
  assert.match(js, /records\.matches\(index, query\)/, 'search counts added rows');
  // 연결 전(모듈 없음)에는 예전 그대로 — 출력에도 추가 줄 없음
  const report = view.calc.reportHtml('records', '');
  assert.equal((report.match(/spr-ref-added/g) || []).length, 0);
  assert.match(report, /원본 엑셀 시트 그대로\(참고용\)/);
  assert.equal(ref.docs.records.tables[1].rows.length, 45, 'the original Excel rows are untouched');
});

test('screen wiring: PC + signed in only, writes say desktop, the module loads after the view on both pages', () => {
  const js = read('efficiency/startup-tbn-records.js'), css = read('efficiency/startup-procedure.css');
  assert.match(js, /const canAdd = \(\) => signedIn\(\) && !isPhone\(\);/);
  assert.match(js, /const canEdit = item => canAdd\(\) && \(me\(\)\.admin \|\| \(Boolean\(item\.createdById\) && item\.createdById === me\(\)\.employeeNo\)\);/);
  assert.equal((js.match(/'X-ShiftLog-Client': 'desktop'/g) || []).length, 3, 'POST · PUT · DELETE');
  assert.match(js, /requestType: 'startup_actual_minute', targetDate: date, tags, stepTags: \[\], forceRefresh: stale/, 'same request as the curve actual values');
  assert.doesNotMatch(js, /window\.confirm|\balert\(|\bconfirm\(/, 'no browser dialogs');
  assert.match(css, /\.spr-ref-table tr\.spr-ref-added > td \{ background: #effaf3; \}/);
  assert.match(css, /html body #efficiencyTeamModal #efficiencyStartupProcedureView \.spr-actions,/, 'phones hide the header buttons (add included)');
  for (const page of ['index.html', 'mobile-app/index.html']) {
    const html = read(page);
    const view = html.indexOf('/efficiency/startup-procedure.js?v=20261230-v9'), edit = html.indexOf('/efficiency/startup-procedure-edit.js'), records = html.indexOf('/efficiency/startup-tbn-records.js?v=20261230-v2');
    assert.ok(view > 0 && edit > view && records > edit, `${page}: view → edit → TBN records`);
    assert.match(html, /\/efficiency\/startup-procedure\.css\?v=20261230-v11"/);
  }
});
