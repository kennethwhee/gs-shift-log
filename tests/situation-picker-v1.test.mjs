// 효율팀 > 기동/정지 > 상황 고르기(SITUATION_PICKER_V1, 12-24): 절차서 표준 커브, 팀 표준 API, 화면 연결
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { DatabaseSync } from 'node:sqlite';
import { onRequest, normalizePlan, normalizeShutdownPlan } from '../functions/api/startup-plans.js';

const root = new URL('../', import.meta.url);
const read = path => fs.readFileSync(new URL(path, root), 'utf8');
const context = { console };
context.globalThis = context;
vm.createContext(context);
vm.runInContext(read('efficiency/startup-procedure-data.js'), context);
vm.runInContext(read('efficiency/startup-plan-model.js'), context);
const M = context.GSStartupPlanModel;
const P = context.GSStartupProcedureData.procedures;
const plain = value => JSON.parse(JSON.stringify(value));
const sorted = object => Object.fromEntries(Object.entries(object).sort((a, b) => Number(a[0]) - Number(b[0])));

/* ---------------- 절차서 운전 데이터 → 표준 커브 ---------------- */
const numbers = text => (String(text).replace(/,/g, '').match(/-?\d+(?:\.\d+)?/g) || []).map(Number);
const average = list => Math.round(list.reduce((sum, value) => sum + value, 0) / list.length * 100) / 100;
function stepPoints(key, test, pick) {
  const out = [];
  for (const step of P[key].steps) for (const [name, value] of step.data || []) {
    if (step.min === null || step.min === undefined || !test(name)) continue;
    const picked = pick(numbers(value), name, step);
    if (picked !== null) out.push([step.min, picked]);
  }
  return out;
}

test('embedded procedure points equal the 기동/정지 절차서 data (Cyclone L/R averaged, Load = BLR Master)', () => {
  const temp = key => stepPoints(key, name => /^Cyclone Outlet Temp/.test(name), average);
  for (const [model, source] of [['cold', 'cold'], ['hot', 'hot'], ['shutdown', 'shutdown']]) {
    assert.deepEqual(plain(M.PROCEDURE_POINTS[model].temp), temp(source), `${model} temp`);
    assert.deepEqual(plain(M.PROCEDURE_POINTS[model].output), stepPoints(source, name => /^Output/.test(name), list => list[0]), `${model} output`);
  }
  // 기동 Cold: Lead BLR Master(앞 숫자) + Full Load는 BLR Load(Lead)
  const coldMaster = stepPoints('cold', name => /^BLR Master/.test(name), list => list[0]);
  const coldFull = stepPoints('cold', name => /^BLR Load/.test(name), list => list[0]).filter(([min]) => min === 930);
  assert.deepEqual(plain(M.PROCEDURE_POINTS.cold.load), [...coldMaster, ...coldFull]);
  // Hot: 재기동 보일러(Lag) — 한 값이면 그 값, Lead/Lag면 뒤 숫자 + Full Load BLR Load(Lag)
  const hotMaster = stepPoints('hot', name => /^BLR Master/.test(name), list => list[list.length - 1]);
  const hotFull = stepPoints('hot', name => /^BLR Load/.test(name), list => list[1]).filter(([min]) => min === 330);
  assert.deepEqual(plain(M.PROCEDURE_POINTS.hot.load), [...hotMaster, ...hotFull]);
  // 정지: Lead BLR Master(앞 숫자)
  assert.deepEqual(plain(M.PROCEDURE_POINTS.shutdown.load), stepPoints('shutdown', name => /^BLR Master/.test(name), list => list[0]));
  assert.equal(P.cold.note[0].includes('20/10/29 2호기 보일러(Lead)'), true);
  assert.equal(P.hot.note[0].includes('1호기 보일러 트립'), true);
});

test('Cold Start 절차서 표준: hourly columns interpolate between records, blanks outside, milestones and tasks', () => {
  const plan = M.standardPlan('procedure:cold', { unit: 'unit2', today: '2026-12-24', baseTime: '2026-12-26T09:00' });
  assert.equal(plan.situation, 'cold');
  assert.equal(plan.title, '[2026년 12월] #2호기 Cold Start-Up Curve');
  assert.equal(plan.baseTime, '2026-12-26T09:00');
  assert.deepEqual(plain(M.hours(plan)), [-7, -2, -1, ...Array.from({ length: 17 }, (_, index) => index)]);
  assert.deepEqual(plain(sorted(plan.series.temp)), { 0: 47, 1: 104, 2: 190, 3: 266, 4: 339, 5: 403, 6: 480, 7: 537, 8: 681 }, '8시간(681℃) 뒤는 기록이 없어 비움');
  assert.equal(plan.series.output['9'], undefined, 'Synchronization(9.2시간) 전 발전량 비움');
  assert.equal(plan.series.output['13'], 70);
  assert.equal(plan.series.output['16'], 169.6, 'Full Load 뒤 유지');
  assert.equal(plan.series.load2['-7'], 0, '점화 전 보일러는 0');
  assert.equal(plan.series.load2['2'], 7.3);
  assert.equal(plan.series.load2['16'], 96);
  assert.deepEqual(plain(plan.series.load1), {}, '다른 호기 Load는 비움');
  assert.deepEqual([plan.ignitionHour, plan.fuelSwitchHour, plan.tieInHour], [0, 7, 11]);
  assert.equal(plan.events['0'], 'Start-Up Burner B 점화');
  assert.equal(plan.events['7'], '연료 전환: LNG → Coal Feeder B·C·D·A');
  for (const text of Object.values(plan.events)) assert.ok(text.length <= 60, text);
  assert.match(plan.overview, /^기준: 기동\/정지 절차서\(2021-01-12\) Cold Start-up — 20\/10\/29 #2 보일러\(Lead\) 운전 데이터/);
  // 주요 시점 자동 글자가 같은 칸 메모와 겹치지 않음(점화·연료 전환·Tie-in 낱말이 메모에 있음)
  for (const entry of M.eventEntries(plan)) assert.deepEqual(plain(entry.auto), [], `hour ${entry.hour}`);
  // 1호기를 고르면 #1 Load에 채운다
  const unit1 = M.standardPlan('procedure:cold', { unit: 'unit1', today: '2026-12-24' });
  assert.equal(unit1.series.load1['16'], 96);
  assert.deepEqual(plain(unit1.series.load2), {});
  assert.equal(unit1.title, '[2026년 12월] #1호기 Cold Start-Up Curve', '0시가 없으면 작성일 달');
});

test('Hot Start, 계획정비, 재기동 대기 standards and the Excel 긴급정비 standard', () => {
  const hot = M.standardPlan('procedure:hot', { unit: 'unit1', today: '2026-12-24' });
  assert.deepEqual(plain(sorted(hot.series.temp)), { 0: 610, 1: 674 });
  assert.deepEqual(plain(sorted(hot.series.load1)), { '-1': 0, 2: 35, 3: 37, 4: 57.6, 5: 85.6, 6: 99.6 });
  assert.equal(hot.series.output['2'], 46.5);
  assert.deepEqual([hot.ignitionHour, hot.fuelSwitchHour, hot.tieInHour], [0, 1, 2]);
  assert.equal(hot.title, '[2026년 12월] #1호기 Hot Start-Up Curve');

  const planned = M.standardPlan('procedure:planned', { unit: 'unit2', today: '2026-12-24', baseTime: '2027-01-10T14:00' });
  assert.equal(planned.situation, 'planned');
  assert.equal(planned.title, '[2027년 1월 계획정비] #2호기 Boiler Shut-down Curve');
  assert.deepEqual(plain(sorted(planned.series.output)), { '-5': 169.6, '-4': 160.1, '-3': 90, '-2': 0, '-1': 0, 0: 0 }, '터빈 정지(-130분) 뒤 0');
  assert.deepEqual(plain(sorted(planned.series.load2)), { '-5': 86.6, '-4': 84.4, '-3': 90, '-2': 39.2, '-1': 19.5, 0: 0 });
  assert.equal(planned.series.temp['-2'], undefined, '-100분 전 온도 기록 없음');
  assert.equal(planned.series.temp['0'], 549);
  assert.equal(planned.series.temp['58'], 63);
  assert.equal(planned.events['58'], 'FBHE Sand 배출·보일러 내부 점검 가능');
  for (const text of Object.values(planned.events)) assert.ok(text.length <= 60, text);
  assert.equal(M.shutdownCanonical(planned).situation, 'planned');

  const standby = M.standardPlan('procedure:standby', { unit: 'unit1', today: '2026-12-24', baseTime: '2026-12-25T03:00' });
  assert.equal(standby.title, '[2026년 12월 25일] #1호기 Boiler Shut-down Curve (재기동 대기)');
  assert.deepEqual(plain(M.hours(standby)), [-5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6]);
  assert.equal(standby.series.temp['6'], 358, '강제 냉각(390분) 전 자연 냉각');
  assert.match(standby.notes, /Bed 온도 650℃ 넘음·정지 8시간 이내 = Hot Start/);

  const emergency = M.standardPlan('excel:emergency', { unit: 'unit2', today: '2026-12-24', baseTime: '2026-12-12T01:01' });
  assert.equal(emergency.situation, 'emergency');
  assert.ok(emergency.emergency, '엑셀 자동 계산 그대로');
  assert.equal(emergency.title, '[2026년 12월 12일 긴급정비] #2호기 Boiler Shut-down Curve');
  assert.equal(M.situationTitle('shutdown', emergency), M.emergencyTitle(emergency));
  assert.equal(M.standardPlan('procedure:nope'), null);
  assert.equal(M.standardPlan('cold'), null);
});

test('every standard saves through the server as-is (situation kept, nothing lost)', () => {
  for (const key of ['procedure:cold', 'procedure:hot']) {
    const plan = M.standardPlan(key, { unit: 'unit2', today: '2026-12-24', baseTime: '2026-12-26T09:00' });
    const saved = normalizePlan(plain(M.canonical(plan)));
    assert.ok(saved, key);
    assert.equal(saved.situation, plan.situation);
    assert.ok(M.same(M.withDefaults(saved), plan), `${key} round trip`);
  }
  for (const key of ['procedure:planned', 'procedure:standby', 'excel:emergency']) {
    const plan = M.standardPlan(key, { unit: 'unit1', today: '2026-12-24', baseTime: '2026-12-26T09:00' });
    const saved = normalizeShutdownPlan(plain(M.shutdownCanonical(plan)));
    assert.ok(saved, key);
    assert.equal(saved.situation, plan.situation);
    assert.ok(M.sameShutdown(M.shutdownWithDefaults(saved), plan), `${key} round trip`);
  }
  // 상황 key는 종류마다 정해진 것만
  const base = plain(M.canonical(M.newPlan('unit2', '2026-12-24')));
  assert.equal(normalizePlan({ ...base, title: 't', situation: 'planned' }), null);
  assert.equal(normalizePlan({ ...base, title: 't', situation: 'COLD' }), null);
  assert.equal(normalizePlan({ ...base, title: 't', situation: '' }).situation, undefined, '빈 값 = 없음');
  const off = plain(M.shutdownCanonical(M.newShutdownPlan('unit1', '2026-12-24')));
  assert.equal(normalizeShutdownPlan({ ...off, title: 't', situation: 'cold' }), null);
  // 화면: 모르는 key는 없는 것으로, 상황을 바꾸면 '저장 전'
  assert.equal(M.withDefaults({ ...M.newPlan('unit2', ''), situation: 'xx' }).situation, undefined);
  const plan = M.newPlan('unit2', '2026-12-24');
  assert.equal(M.same(plan, { ...plan, situation: 'warm' }), false);
});

test('planFromSource: team standard / past plan → new unit, new 0시, event-only data cleared', () => {
  const source = M.withDefaults({
    ...M.newPlan('unit2', '2026-12-18'), title: '[2026년 12월] #2호기 BLR FBHE SH 2-2 Start-Up Curve', baseTime: '2026-12-20T12:00', situation: 'cold',
    series: { output: { 0: 85 }, temp: { 0: 30, 1: 110 }, load1: { 0: 100 }, load2: { 0: 0, 1: 2 } }, events: { 0: '#2 보일러 점화' },
    clockEdits: { 1: { time: '13:30' } }, actual: { items: [{ name: 'x', tags: ['HICUM04BLR2'], unit: '%', axis: 'right', series: 'load2' }], marks: { gas: [], mov: [] } },
    sand: { anchorTime: '2026-12-20T12:00', openingStock: 155, rows: [
      { date: '2026-12-14', clock: '00:00', in: null, use: null, note: '', done: false },
      { date: '2026-12-20', clock: '21:00', in: 30, use: 30, note: '신사', done: true, actual: 120, actualAt: '2026-12-20T21:00' },
      { date: '2026-12-21', clock: '03:00', in: 20, use: 10, note: '', done: false }],
    reuse: [{ label: 'Bio', count: 3, unitTon: 0.7 }], memo: { special: '특이', issue: '문제', handover: '전달', drivers: '김기사 010-0000-0000' } }
  });
  const team = M.planFromSource(source, 'startup', { unit: 'unit1', today: '2026-12-24', baseTime: '2027-01-05T08:00', situation: 'warm' });
  const plan = team.plan;
  assert.equal(team.swapped, true);
  assert.equal(plan.unit, 'unit1');
  assert.deepEqual(plain(plan.series.load1), { 0: 0, 1: 2 }, '기동하는 보일러 줄이 새 호기로');
  assert.deepEqual(plain(plan.series.load2), { 0: 100 });
  assert.equal(plan.situation, 'warm');
  assert.equal(plan.title, '[2027년 1월] #1호기 Warm Start-Up Curve');
  assert.equal(plan.documentDate, '2026-12-24');
  assert.equal(plan.clockEdits, undefined);
  assert.equal(plan.actual, undefined, '호기가 바뀌면 실제 값 TAG 설정은 기본으로');
  assert.equal(plan.events['0'], '#2 보일러 점화', '글자 속 호기 번호는 그대로(화면이 확인하라고 알림)');
  assert.equal(plan.sand.openingStock, null);
  assert.deepEqual(plain(plan.sand.reuse), []);
  assert.deepEqual(plain(plan.sand.memo), { special: '', issue: '', handover: '', drivers: '김기사 010-0000-0000' });
  assert.deepEqual(plain(plan.sand.rows.map(row => [row.date, row.clock, row.done, 'actual' in row || 'actualAt' in row])),
    [['2026-12-29', '20:00', false, false], ['2027-01-05', '17:00', false, false], ['2027-01-05', '23:00', false, false]],
    '유동사 줄은 기초 재고 줄까지 새 0시로 옮기고 완료·실측 표시는 지움');
  assert.equal(plan.sand.anchorTime, '2027-01-05T08:00');
  assert.equal(source.unit, 'unit2', '원본은 그대로');
  assert.ok(normalizePlan(plain(M.canonical(plan))), 'saves');
  // 0시가 없으면 유동사 줄은 뺀다(날짜가 옛 일로 남지 않게)
  assert.deepEqual(plain(M.planFromSource(source, 'startup', { unit: 'unit2', today: '2026-12-24' }).plan.sand.rows), []);
  // 지난 계획 복사: 제목 앞 날짜·호기만 바꾸고, 같으면 (복사)
  const copied = M.planFromSource(source, 'startup', { unit: 'unit1', today: '2026-12-24', baseTime: '2027-01-05T08:00', copy: true });
  assert.equal(copied.plan.title, '[2027년 1월] #1호기 BLR FBHE SH 2-2 Start-Up Curve');
  assert.equal(copied.plan.situation, 'cold', '복사는 원래 상황 그대로');
  assert.equal(M.planFromSource(source, 'startup', { unit: 'unit2', today: '2026-12-24', copy: true }).plan.title,
    '[2026년 12월] #2호기 BLR FBHE SH 2-2 Start-Up Curve (복사)');
  assert.equal(M.copyTitle('정지 계획 A', { unit: 'unit1', documentDate: '2026-12-24', baseTime: '' }), '정지 계획 A (복사)');
  assert.equal(M.copyTitle('[2026년 12월 12일 긴급정비] #2호기 Boiler Shut-down Curve', { unit: 'unit1', documentDate: '', baseTime: '2027-02-03T04:00' }),
    '[2027년 2월 3일 긴급정비] #1호기 Boiler Shut-down Curve');
  // 정지: Bed Ash 기록·긴급정비 온도 보정은 비우고 기준 표는 그대로
  const off = M.standardPlan('excel:emergency', { unit: 'unit2', today: '2026-12-23', baseTime: '2026-12-12T01:01' });
  off.emergency.corrections = { 5: 600 };
  off.bedAsh.rows.push({ date: '2026-12-12', clock: '05:00', materialBin: 10, ashSilo: 5, discharged: 3, note: '' });
  const made = M.planFromSource(off, 'shutdown', { unit: 'unit1', today: '2026-12-24', baseTime: '2027-01-01T00:00', situation: 'emergency' }).plan;
  assert.deepEqual(plain(made.emergency.corrections), {});
  assert.equal(made.emergency.cooling.length, M.EMERGENCY_STANDARD.cooling.length);
  assert.deepEqual(plain(made.bedAsh.rows), []);
  assert.equal(made.series.load1['-1'], 40, '정지 호기 Load가 새 호기로');
  assert.equal(made.title, '[2027년 1월 1일 긴급정비] #1호기 Boiler Shut-down Curve');
  assert.ok(normalizeShutdownPlan(plain(M.shutdownCanonical(made))));
  // 빈 계획
  const blank = M.blankSituationPlan('startup', 'warm', { unit: 'unit2', today: '2026-12-24' });
  assert.equal(blank.situation, 'warm');
  assert.equal(blank.title, '[2026년 12월] #2호기 Warm Start-Up Curve');
  assert.equal(M.blankSituationPlan('shutdown', '', { unit: 'unit1', today: '2026-12-24' }).title, '');
});

test('조건으로 찾기 follows the boiler manual Rev.3 table (Bed temperature first, then plant stop hours)', () => {
  const key = input => M.recommendStart(input).key;
  assert.equal(key({ furnaceTemp: 200 }), 'cold');
  assert.equal(key({ furnaceTemp: 350 }), 'warm');
  assert.equal(key({ furnaceTemp: 650 }), 'warm', 'Hot은 650℃ 넘을 때');
  assert.equal(key({ furnaceTemp: 651 }), 'hot');
  assert.equal(key({ stoppedHours: 7.9 }), 'hot');
  assert.equal(key({ stoppedHours: 8 }), 'warm');
  assert.equal(key({ stoppedHours: 48 }), 'warm');
  assert.equal(key({ stoppedHours: 49 }), 'cold');
  const both = M.recommendStart({ stoppedHours: 5, furnaceTemp: 300 });
  assert.equal(both.key, 'cold');
  assert.match(both.reason, /정지 시간으로는 Hot Start — Bed 온도 기준/);
  assert.equal(key({}), '');
  assert.match(M.SITUATIONS.startup[0].when, /Bed 350℃ 미만 · 정지 48시간 넘음/);
});

/* ---------------- 팀 표준 API ---------------- */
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
async function addUser(db, employeeNo, name, token) {
  db.sqlite.prepare('INSERT INTO users VALUES (?,?,?,1)').run(employeeNo, name, 'user');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  const hash = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
  db.sqlite.prepare('INSERT INTO shift_log_sessions VALUES (?,?,?,?)').run(hash, employeeNo, new Date(Date.now() + 3600000).toISOString(), '');
}
async function setup() {
  const db = createD1();
  await addUser(db, '1001', '이휘근', 'token-a');
  await addUser(db, '1002', '김효율', 'token-b');
  await addUser(db, '2014081', '관리자', 'token-admin');
  return db;
}
const BASE = 'https://gs-shift-log.pages.dev/api/startup-plans';
async function call(db, { method = 'GET', query = '', token = 'token-a', body, headers = {} } = {}) {
  const init = { method, headers: { Authorization: 'Bearer ' + token, ...headers } };
  if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers = { 'Content-Type': 'application/json', 'X-ShiftLog-Client': 'desktop', ...init.headers };
  } else if (method !== 'GET') init.headers = { 'X-ShiftLog-Client': 'desktop', ...init.headers };
  const response = await onRequest({ request: new Request(BASE + query, init), env: { DB: db } });
  return { status: response.status, payload: await response.json() };
}
let sequence = 0;
const rid = () => 'situ-' + String(++sequence).padStart(4, '0') + '-0000-0000-0000';

test('team standards: register a saved plan, list it for everyone, read the snapshot, block duplicates and stale revisions', async () => {
  const db = await setup();
  const cold = M.standardPlan('procedure:cold', { unit: 'unit2', today: '2026-12-24', baseTime: '2026-12-26T09:00' });
  const created = await call(db, { method: 'POST', body: { kind: 'startup', plan: plain(M.canonical(cold)), requestId: rid() } });
  assert.equal(created.status, 201);
  const id = created.payload.item.id;
  // 목록에 상황이 보임
  const list = await call(db, { query: '?kind=startup', token: 'token-b' });
  assert.equal(list.payload.items[0].situation, 'cold');
  // 등록
  const body = { sourceId: id, sourceRevision: 1, situation: 'cold', name: '보일러 1대 정비 후 기동', description: '다른 호기 운전 중', requestId: rid() };
  const registered = await call(db, { method: 'POST', query: '?action=template', body });
  assert.equal(registered.status, 201);
  assert.equal(registered.payload.item.name, '보일러 1대 정비 후 기동');
  assert.equal(registered.payload.item.createdByName, '이휘근');
  assert.equal(registered.payload.item.sourceTitle, cold.title);
  // 같은 요청 다시 → 그대로(두 번 눌러도 하나)
  const replay = await call(db, { method: 'POST', query: '?action=template', body });
  assert.equal(replay.status, 200);
  assert.equal(replay.payload.replayed, true);
  // 같은 저장본·같은 상황은 한 번만
  const duplicate = await call(db, { method: 'POST', query: '?action=template', body: { ...body, requestId: rid() } });
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.payload.code, 'TEMPLATE_EXISTS');
  // 다른 사람도 목록·내용을 봄
  const templates = await call(db, { query: '?templates=startup', token: 'token-b' });
  assert.equal(templates.status, 200);
  assert.equal(templates.payload.items.length, 1);
  assert.equal(templates.payload.items[0].plan, undefined, '목록에는 계획 내용 없음');
  const one = await call(db, { query: `?template=${registered.payload.item.id}`, token: 'token-b' });
  assert.equal(one.payload.item.plan.series.temp['8'], 681);
  assert.equal(one.payload.item.plan.situation, 'cold');
  assert.deepEqual((await call(db, { query: '?templates=shutdown' })).payload.items, []);
  // 원래 계획을 고쳐도 표준은 등록할 때 그대로
  const changed = plain(M.canonical(cold));
  changed.series.temp['8'] = 700;
  assert.equal((await call(db, { method: 'PUT', query: `?id=${id}`, body: { plan: changed, expectedRevision: 1, requestId: rid() } })).status, 200);
  assert.equal((await call(db, { query: `?template=${registered.payload.item.id}` })).payload.item.plan.series.temp['8'], 681);
  // 화면에 열린 저장본이 옛것이면 409
  const stale = await call(db, { method: 'POST', query: '?action=template', body: { ...body, situation: 'warm', requestId: rid() } });
  assert.equal(stale.status, 409);
  assert.equal(stale.payload.code, 'REVISION_CONFLICT');
  // 상황·이름 검사, 휴대폰·다른 사이트 거절
  assert.equal((await call(db, { method: 'POST', query: '?action=template', body: { ...body, sourceRevision: 2, situation: 'planned', requestId: rid() } })).status, 400);
  assert.equal((await call(db, { method: 'POST', query: '?action=template', body: { ...body, sourceRevision: 2, situation: 'warm', name: '  ', requestId: rid() } })).status, 400);
  assert.equal((await call(db, { method: 'POST', query: '?action=template', body: { ...body, sourceRevision: 2, extra: 1, requestId: rid() } })).status, 400);
  assert.equal((await call(db, { method: 'POST', query: '?action=template', body: { ...body, sourceRevision: 2, situation: 'warm', requestId: rid() },
    headers: { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)' } })).status, 403);
  assert.equal((await call(db, { method: 'POST', query: '?action=template', body: { ...body, sourceRevision: 2, situation: 'warm', requestId: rid() },
    headers: { Origin: 'https://evil.example' } })).status, 403);
  assert.equal((await call(db, { method: 'POST', query: '?action=template', body: { ...body, sourceId: 999, requestId: rid() } })).status, 404);
  // 새 저장본은 다른 상황으로 또 등록 가능
  assert.equal((await call(db, { method: 'POST', query: '?action=template', body: { ...body, sourceRevision: 2, situation: 'warm', name: 'Warm 기준', requestId: rid() } })).status, 201);
  assert.equal((await call(db, { query: '?templates=startup' })).payload.items.length, 2);
});

test('team standards: only the registrant or a super admin deletes; deleted ones disappear', async () => {
  const db = await setup();
  const off = M.standardPlan('procedure:planned', { unit: 'unit1', today: '2026-12-24' });
  const created = await call(db, { method: 'POST', body: { kind: 'shutdown', plan: plain(M.shutdownCanonical(off)), requestId: rid() } });
  const register = async (token, situation) => call(db, { method: 'POST', query: '?action=template', token,
    body: { sourceId: created.payload.item.id, sourceRevision: 1, situation, name: situation + ' 표준', requestId: rid() } });
  const mine = (await register('token-a', 'planned')).payload.item;
  const theirs = (await register('token-b', 'standby')).payload.item;
  assert.equal(mine.kind, 'shutdown');
  const denied = await call(db, { method: 'DELETE', query: `?template=${mine.id}`, token: 'token-b' });
  assert.equal(denied.status, 403);
  assert.match(denied.payload.message, /등록한 사람\(이휘근\)이나 최고관리자만/);
  assert.equal((await call(db, { method: 'DELETE', query: `?template=${mine.id}` })).payload.deleted, true);
  assert.equal((await call(db, { method: 'DELETE', query: `?template=${theirs.id}`, token: 'token-admin' })).payload.deleted, true);
  assert.equal((await call(db, { method: 'DELETE', query: `?template=${theirs.id}` })).payload.deleted, false, '이미 지운 표준');
  assert.deepEqual((await call(db, { query: '?templates=shutdown' })).payload.items, []);
  assert.equal((await call(db, { query: `?template=${mine.id}` })).status, 404);
  const row = db.sqlite.prepare('SELECT deleted_by_id FROM startup_shutdown_templates WHERE id = ?').get(theirs.id);
  assert.equal(row.deleted_by_id, '2014081');
  // 지운 뒤에는 같은 저장본을 다시 등록할 수 있음
  assert.equal((await register('token-a', 'planned')).status, 201);
  // 계획 삭제(같은 DELETE)는 그대로
  assert.equal((await call(db, { method: 'DELETE', query: `?id=${created.payload.item.id}&revision=1` })).payload.deleted, true);
  assert.equal((await call(db, { query: '?templates=shutdown' })).payload.items.length, 1, '원래 계획을 지워도 표준은 남음');
});

/* ---------------- 화면 연결 ---------------- */
test('screen: [새 계획] opens the situation picker in both tabs, [표준으로 등록], situation select, phones view only', () => {
  const view = read('efficiency/startup-shutdown.js');
  const shutdown = read('efficiency/shutdown-plan.js');
  const css = read('efficiency/startup-shutdown.css');
  assert.match(view, /function situationDialog\(\{ kind, unit = 'unit2', list = \[\], request, preselect = '', returnFocus = null, hint = null, onCreate \}\)/);
  assert.match(view, /function templateDialog\(\{ kind, current, plan, request, requestId, returnFocus = null, onDone \}\)/);
  assert.match(view, /request\(`\$\{API\}\?templates=\$\{group\}`/);
  assert.match(view, /request\(`\$\{API\}\?template=\$\{encodeURIComponent\(value\.slice\(4\)\)\}`/);
  assert.match(view, /request\(`\$\{API\}\?action=template`/);
  assert.match(view, /current = report \? M\.unitStartCondition\(report, \$\('unit'\)\.value\) : null;/, '추천 = 기동 조건 탭 판단(START_PICK_V1 — 손 입력 칸은 뺌)');
  assert.match(view, /function situationDialog\(\{[^}]*hint = null, onCreate \}\)/, '기동 조건 탭이 판단을 넘겨 열 수 있음');
  assert.match(view, /else if \(button\.hasAttribute\('data-ssp-new'\)\) openSituation\(button\);/);
  assert.match(view, /else if \(button\.hasAttribute\('data-ssp-template'\)\) openTemplate\(button\);/);
  assert.match(shutdown, /else if \(button\.hasAttribute\('data-ssd-new'\)\) openSituation\(button\);/);
  assert.match(shutdown, /else if \(button\.hasAttribute\('data-ssd-template'\)\) openTemplate\(button\);/);
  assert.match(view, /data-\$\{prefix\}-template title=/, '편집 도구에 [표준으로 등록](기동·정지 공통)');
  assert.match(view, /<select data-ssp-meta="situation"><option value="">상황 없음<\/option>/);
  assert.match(shutdown, /<select data-ssd-meta="situation"><option value="">상황 없음<\/option>/);
  // 만든 계획은 '저장 전'(나가려 하면 확인)
  assert.match(view, /state\.saved = M\.withDefaults\(M\.newPlan\(plan\.unit, todayKst\(\)\)\); \/\/ 저장 전 새 계획\s*setMessage\(situationMade\(plan, info\), 'dirty'\);/);
  assert.match(shutdown, /state\.saved = M\.shutdownWithDefaults\(M\.newShutdownPlan\(plan\.unit, todayKst\(\)\)\); \/\/ 저장 전 새 계획/);
  // 상황으로 만든 계획은 호기를 바꾸면 Load 줄도 바꾸고, 자동 제목은 0시·호기·상황을 따라감
  assert.match(view, /const swap = Boolean\(state\.plan\.situation\) && unit !== state\.plan\.unit;/);
  assert.match(shutdown, /const swap = Boolean\(state\.plan\.emergency \|\| state\.plan\.situation\) && unit !== state\.plan\.unit;/);
  assert.match(view, /if \(next && \(!title \|\| title === before\)\) state\.plan\.title = next;/);
  // 목록 한 줄에 상황 이름
  assert.match(view, /const meta = \[situationName\(item\.situation\), item\.unit && unitLabel\(item\.unit\), item\.documentDate\]/);
  assert.match(view, /shared = Object\.freeze\(\{[^}]*situationDialog, templateDialog, situationMade, situationName, situationOptions, syncTemplateButton \}\)/);
  // 휴대폰: 등록 단추·창 숨김(보기 전용)
  const part = css.slice(css.indexOf('SITUATION_PICKER_V1'));
  assert.match(part, /\.ssp :is\(\[data-ssp-template\], \[data-ssd-template\]\) \{ display: none !important; \}/);
  assert.match(part, /\.ssp\.ssp-situ-layer \{ display: none !important; \}/);
  assert.match(part, /\.ssp-situ-cards \{ display: grid; grid-template-columns: repeat\(3, minmax\(0, 1fr\)\);/);
  for (const page of ['index.html', 'mobile-app/index.html']) {
    const html = read(page);
    assert.match(html, /\/efficiency\/startup-plan-model\.js\?v=20261224-v44/);
    assert.match(html, /\/efficiency\/startup-shutdown\.js\?v=20261224-v62/);
    assert.match(html, /\/efficiency\/shutdown-plan\.js\?v=20261224-v20/);
    assert.match(html, /\/efficiency\/startup-shutdown\.css\?v=20261224-v61/);
  }
});
