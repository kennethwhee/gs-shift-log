// 기동 커브 실제 값(STARTUP_ACTUAL_V1, 12-23): DataPARC 1분 값을 계획 그래프·표에 겹친다
// - 화면 모델: 항목 설정 정리, 날짜 범위, 1분 값 합치기, 실제 보일러 점화·연료 전환·연료전환완료·Tie-in 시각(그래프 범위 안), 표 차이
// - 12-23 10:06·11:53·12:54 사용자: 계획 = 진한 점선·실제 = 연한 선, 발전량은 계획·실제 막대 나란히, 연료 전환·연료전환완료 둘로
// - 12/20 실제 압력 값: 불 붙기 전 배관 가압(0.06~0.09)·유량 끊긴 뒤에도 압력 남음 → 점화는 유량, 연료전환완료(가스 투입 끝)는 압력
// - 12-23 15:40·15:49 사용자: 연료 전환 = Coal Feeder 4대 중 3대째가 돈 분(RUN n04HHE{11,12,21,22}AF001XJ04). 가스 끊긴 분으로 보면 연료전환완료와 같아짐
// - 계획 저장(startup-plans.js normalizeActual): 화면 cleanActual과 같은 규칙
// - OIS 요청(ois-data-requests.js): 날짜 하나 = 요청 한 건, 지난 날짜는 읽어 둔 TAG 재사용, 결과 검증, 날짜·TAG별 가장 최근 값
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { DatabaseSync } from 'node:sqlite';
import { normalizePlan, normalizeActual } from '../functions/api/startup-plans.js';
import { __oisDataRequestsTest as api } from '../functions/api/ois-data-requests.js';

const root = new URL('../', import.meta.url);
const read = path => fs.readFileSync(new URL(path, root), 'utf8');
function loadModel() {
  const context = { console };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(read('efficiency/startup-plan-model.js'), context);
  return context.GSStartupPlanModel;
}
const M = loadModel();
const plain = value => JSON.parse(JSON.stringify(value));
const MIN = 60000;
const wall = text => Date.parse(text + ':00Z'); // 벽시계(KST)를 UTC처럼 다루는 ms

/* 12/20 #2호기 계획 모양(유동사 투입 지연) — 시각 계산에 필요한 것만 */
function plan2() {
  return M.withDefaults({
    title: '#2 Start-Up', unit: 'unit2', documentDate: '2026-12-20', baseTime: '2026-12-20T09:30', hourFrom: -13, hourTo: 23,
    hours: [-13, -5, -1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 22, 23],
    ignitionHour: 0, fuelSwitchHour: 9, tieInHour: 19, heating: { from: 270, pivot: 550, below: 40, above: 80 }, events: {}, notes: '',
    clockEdits: { 22: { time: '05:30' }, 23: { time: '06:30' } },
    series: { output: { 0: 85, 9: 85, 23: 170 }, temp: { 0: 30, 9: 510, 19: 790 }, load1: { 0: 100 }, load2: { 0: 0, 9: 22 } }
  });
}

test('항목 기본값: 호기별 Cyclone 좌·우 평균, 발전량, #1·#2 Load, 점화(LNG 유량 + 버너 입구 압력)·Tie-in(MOV) TAG', () => {
  const two = plain(M.actualDefaults('unit2')), one = plain(M.actualDefaults('unit1'));
  assert.deepEqual(two.items.map(item => [item.name, item.tags, item.series, item.axis]), [
    ['#2 Cyclone Outlet Temp', ['204HNA60CT901XQ01', '204HNA10CT901XQ01'], 'temp', 'left'],
    ['발전량', ['MKA10CE001-XE01_V2'], 'output', 'right'],
    ['#1 Load', ['HICUM04BLR1'], 'load1', 'right'],
    ['#2 Load', ['HICUM04BLR2'], 'load2', 'right']
  ]);
  assert.deepEqual(two.marks, { gas: ['204EK60CF901XQ01-CAL', '204EK60CP911XQ01'], mov: ['206LBA01AA111XB04'],
    coal: ['204HHE11AF001XJ04', '204HHE12AF001XJ04', '204HHE21AF001XJ04', '204HHE22AF001XJ04'] }, 'LNG 유량 + UNIT2 BNR INLET LNG PRESS, UNIT#2 COAL FEEDER-A1·A2·B1·B2 RUN');
  assert.deepEqual(one.marks, { gas: ['104EK60CF901XQ01-CAL', '104EK60CP911XQ01'], mov: ['106LBA01AA111XB04'],
    coal: ['104HHE11AF001XJ04', '104HHE12AF001XJ04', '104HHE21AF001XJ04', '104HHE22AF001XJ04'] }, 'LNG 유량 + UNIT1 BNR INLET LNG PRESS, UNIT#1 COAL FEEDER RUN');
  assert.ok(['104EK60CP911XQ01', '204EK60CP911XQ01', '204EK60CF901XQ01-CAL'].every(tag => M.ACTUAL_TAG_HINTS.some(hint => hint.tag === tag)), '고르기 목록에 압력·유량 둘 다');
  assert.deepEqual(['104HHE11AF001XJ04', '204HHE22AF001XJ04'].map(tag => M.ACTUAL_TAG_HINTS.find(hint => hint.tag === tag)?.label), ['UNIT#1 COAL FEEDER-A1 RUN', 'UNIT#2 COAL FEEDER-B2 RUN']);
  assert.equal(one.items[0].tags[0], '104HNA60CT901XQ01');
  const config = M.actualConfig(plan2());
  assert.equal(M.actualTags(config).length, 12);
  assert.deepEqual(plain(M.actualStepTags(config)), ['206LBA01AA111XB04'], 'MOV는 계단식(직선으로 이으면 열린 시각이 앞당겨짐). Coal Feeder RUN은 직선으로 읽어도 바뀌는 곳이 1~2분(12/21 실제 값)');
});

test('항목 정리(cleanActual) = 서버 normalizeActual: 대문자·중복 제거, 빈 줄 빼기, 잘못된 TAG·16개 초과는 거절', () => {
  const input = {
    items: [
      { name: ' #2 HP 압력 ', tags: ['pic204lba01cp201', 'PIC204LBA01CP201'], unit: 'bar', axis: 'right', color: 'teal' },
      { name: '', tags: [], unit: '' },
      { name: '#2 Load', tags: ['HICUM04BLR2'], unit: '%', axis: 'right', series: 'load2' }
    ],
    marks: { gas: ['204EK60CF901XQ01-CAL'], mov: [] }
  };
  const model = plain(M.cleanActual(input));
  assert.deepEqual(model.items[0], { name: '#2 HP 압력', tags: ['PIC204LBA01CP201'], unit: 'bar', axis: 'right', color: 'teal' });
  assert.equal(model.items.length, 2, '이름·TAG가 다 빈 줄은 저장하지 않는다');
  assert.deepEqual(normalizeActual(input), model, '서버와 화면이 같은 모양으로 저장한다');
  assert.equal(M.cleanActual(input, true).items.length, 3, '항목 설정 화면은 빈 줄도 보여 준다');
  for (const bad of [
    { ...input, items: [{ name: 'x', tags: ['BAD TAG'] }] },
    { ...input, items: [{ name: 'x', tags: ['A1', 'A2', 'A3', 'A4', 'A5'] }] },
    { items: Array.from({ length: 13 }, (_, i) => ({ name: 'x' + i, tags: [] })), marks: {} },
    { items: Array.from({ length: 5 }, (_, i) => ({ name: 'x' + i, tags: ['T' + i + 'A', 'T' + i + 'B', 'T' + i + 'C', 'T' + i + 'D'] })), marks: {} }
  ]) {
    assert.equal(M.cleanActual(bad), null);
    assert.equal(normalizeActual(bad), null);
  }
  assert.equal(normalizeActual({ ...input, extra: 1 }), null, '서버는 모르는 키를 받지 않는다');
  assert.equal(normalizeActual({ items: [{ name: 'x', tags: [], series: 'silo' }], marks: {} }), null);
  // Coal Feeder(연료 전환): 4개까지, 칸이 없는 예전 저장본은 그대로(쓸 때 호기 기본값)
  const withCoal = { ...input, marks: { ...input.marks, coal: ['204hhe11af001xj04', '204HHE12AF001XJ04', '204HHE21AF001XJ04'] } };
  assert.deepEqual(plain(M.cleanActual(withCoal).marks.coal), ['204HHE11AF001XJ04', '204HHE12AF001XJ04', '204HHE21AF001XJ04']);
  assert.deepEqual(normalizeActual(withCoal), plain(M.cleanActual(withCoal)), '서버와 화면이 같은 모양으로 저장한다(coal 포함)');
  assert.equal('coal' in model.marks, false, 'coal 칸이 없으면 저장 모양에도 없다');
  assert.deepEqual(plain(M.actualConfig({ unit: 'unit2', actual: input }).marks.coal), ['204HHE11AF001XJ04', '204HHE12AF001XJ04', '204HHE21AF001XJ04', '204HHE22AF001XJ04'], '쓸 때는 호기 기본 Coal Feeder');
  assert.deepEqual(plain(M.actualConfig({ unit: 'unit2', actual: { ...input, marks: { ...input.marks, coal: [] } } }).marks.coal), [], '직접 비운 것은 그대로');
  const fiveCoal = { ...input, marks: { ...input.marks, coal: ['C1A', 'C2A', 'C3A', 'C4A', 'C5A'] } };
  assert.equal(M.cleanActual(fiveCoal), null);
  assert.equal(normalizeActual(fiveCoal), null, 'Coal Feeder TAG는 4개까지');
});

test('계획 저장: actual은 고친 계획만 저장하고, 틀린 actual은 계획 저장을 막는다', () => {
  const plan = M.canonical(plan2());
  assert.equal('actual' in plan, false, '기본 항목은 계획에 저장하지 않는다');
  const edited = plan2();
  edited.actual = M.clone(M.actualConfig(edited));
  edited.actual.items.push({ name: '#2 HP 압력', tags: ['PIC204LBA01CP201'], unit: 'bar', axis: 'right', color: 'teal' });
  const saved = M.canonical(edited);
  assert.equal(saved.actual.items.length, 5);
  const normalized = normalizePlan(saved);
  assert.ok(normalized, 'startup-plans.js가 받는다');
  assert.deepEqual(normalized.actual, plain(saved.actual));
  assert.equal(normalizePlan({ ...saved, actual: { items: [{ name: 'x', tags: ['bad tag'] }], marks: {} } }), null);
});

test('날짜 범위: 표 첫 칸 ~ 마지막 칸(지금 5분 전까지)의 날짜마다 한 건', () => {
  const plan = plan2();
  const window = M.actualWindow(plan, wall('2026-12-23T08:41'));
  assert.deepEqual(plain(window.dates), ['2026-12-19', '2026-12-20', '2026-12-21']);
  assert.equal(window.start, wall('2026-12-19T20:30'));
  assert.equal(window.end, wall('2026-12-21T06:30'));
  const during = M.actualWindow(plan, wall('2026-12-20T15:02'));
  assert.deepEqual(plain(during.dates), ['2026-12-19', '2026-12-20'], '아직 오지 않은 날짜는 묻지 않는다');
  assert.equal(during.ready, wall('2026-12-20T14:57'));
});

/* 서버가 돌려주는 날짜별 값(1분, KST 0시부터) */
function part(date, tags) {
  return { date, intervalStart: `${date}T00:00:00+09:00`, tags: Object.fromEntries(Object.entries(tags).map(([tag, fn]) => [tag, { status: 'ok', values: Array.from({ length: 1441 }, (_, i) => fn(wall(date + 'T00:00') + i * MIN)) }])) };
}

test('1분 값 합치기·평균·시각 값: 좌·우 평균, 빈 분은 건너뛰고, 10분 넘게 빈 곳은 값 없음', () => {
  const data = M.actualMerge([
    part('2026-12-20', { L: t => (t - wall('2026-12-20T00:00')) / MIN, R: t => (t - wall('2026-12-20T00:00')) / MIN + 10 }),
    { date: '2026-12-21', intervalStart: '2026-12-21T00:00:00+09:00', tags: { L: { status: 'ok', values: [5, null, null, 8] } } }
  ]);
  const points = M.actualItemPoints({ tags: ['L', 'R'] }, data);
  assert.deepEqual(plain(points.find(([at]) => at === wall('2026-12-20T01:00'))), [wall('2026-12-20T01:00'), 65], '좌 60 · 우 70 평균');
  assert.equal(M.actualValueAt(points, wall('2026-12-20T01:00') + 30000), 65.5, '분 사이는 직선');
  const left = M.actualItemPoints({ tags: ['L'] }, data);
  assert.equal(M.actualValueAt(left, wall('2026-12-21T00:02')), 7, '빈 분 2개(3분)는 이어 그린다');
  assert.equal(M.actualValueAt(left, wall('2026-12-21T00:20')), null, '자료 끝 뒤는 없음');
  const sparse = [[0, 1], [11 * MIN, 2]];
  assert.equal(M.actualValueAt(sparse, 5 * MIN), null, '10분 넘게 빈 곳은 값 없음');
});

/* 12/20~21 실제 모양(12-23에 읽은 값을 줄인 것): 압력은 09:17부터 배관 가압 0.07(유량 0) → 09:47 유량 생김(2분) → 09:50부터 이어짐,
   18:34 큰 유량 끊김 뒤에도 압력 0.2 남고 유량은 잠깐씩 → 12/21 00:14 압력·유량 0(연료전환완료). MOV 04:04 열림, 23:56 닫힘(그래프 끝 06:30 밖).
   Coal Feeder RUN(15:5x에 읽은 값): A2 17:35 1분·17:37부터, B1 18:09, A1 12/21 00:09(3대째 = 연료 전환), B2 00:37 */
const FLOW = '204EK60CF901XQ01-CAL', PRESS = '204EK60CP911XQ01', MOV = '206LBA01AA111XB04';
const FEEDERS = ['204HHE11AF001XJ04', '204HHE12AF001XJ04', '204HHE21AF001XJ04', '204HHE22AF001XJ04']; // A1·A2·B1·B2
const feederPart = runs => Object.fromEntries(FEEDERS.map((tag, k) => [tag, t => runs[k].some(([a, b]) => t >= wall(a) && t < wall(b)) ? 1 : 0]));
function startupParts({ relight = null } = {}) {
  const at = text => wall(text), within = (t, a, b) => t >= at(a) && t < at(b);
  const flow = t => {
    if (within(t, '2026-12-20T09:47', '2026-12-20T09:49')) return 130;
    if (within(t, '2026-12-20T09:50', '2026-12-20T18:34')) return within(t, '2026-12-20T16:00', '2026-12-20T17:30') ? 5400 : within(t, '2026-12-20T18:20', '2026-12-20T18:34') ? 960 : 3800;
    if (within(t, '2026-12-20T19:00', '2026-12-20T19:40') || within(t, '2026-12-20T23:44', '2026-12-21T00:14')) return 800; // 큰 유량 끊긴 뒤 잠깐씩
    if (relight && within(t, '2026-12-21T05:00', relight)) return 700;
    return t % (5 * MIN) === 0 ? 12 : 0; // 꺼져 있을 때 잔값
  };
  const press = t => {
    if (within(t, '2026-12-20T09:17', '2026-12-20T09:47')) return 0.07; // 불 붙기 전 배관 가압
    if (within(t, '2026-12-20T09:47', '2026-12-21T00:14')) return flow(t) > 1000 ? 0.4 : 0.2;
    if (relight && within(t, '2026-12-21T05:00', relight)) return 0.3;
    return -0.0014;
  };
  const mov = t => within(t, '2026-12-21T04:04', '2026-12-21T23:56') ? 1 : 0;
  const feeders = feederPart([
    [['2026-12-21T00:09', '2026-12-21T23:47']],
    [['2026-12-20T17:35', '2026-12-20T17:36'], ['2026-12-20T17:37', '2026-12-22T00:10']],
    [['2026-12-20T18:09', '2026-12-22T00:11']],
    [['2026-12-21T00:37', '2026-12-21T23:49']]
  ]);
  return ['2026-12-19', '2026-12-20', '2026-12-21'].map(date => part(date, { [FLOW]: flow, [PRESS]: press, [MOV]: mov, ...feeders }));
}

test('실제 시점: 보일러 점화 = 유량이 5분 넘게 이어진 첫 분, 연료 전환 = Coal Feeder 3대째, 연료전환완료 = 압력이 0으로 떨어져 끝까지', () => {
  const plan = plan2(), config = M.actualConfig(plan), window = M.actualWindow(plan, wall('2026-12-23T10:00'));
  const range = { start: window.start, end: window.end };
  assert.deepEqual([M.wallText(range.start), M.wallText(range.end)], ['12/19 20:30', '12/21 06:30'], '그래프 첫 칸 ~ 마지막 칸');
  const data = M.actualMerge(startupParts());
  assert.deepEqual(plain(M.actualMarks(config, data, range)), {
    ignition: wall('2026-12-20T09:50'), coal: wall('2026-12-21T00:09'), fuelDone: wall('2026-12-21T00:14'), tieIn: wall('2026-12-21T04:04'), tieOut: null
  }, '09:17 배관 가압·09:47 2분은 점화 아님, Feeder 2대(17:37·18:09)로는 연료 전환 아님 — 3대째 00:09, 23:56 Tie-out은 그래프 끝 뒤라 없음');
  assert.equal(M.actualMarks(config, data).tieOut, wall('2026-12-21T23:56'), '범위를 안 주면 하루 전체');
  assert.equal(M.actualMarks(config, M.actualMerge(startupParts({ relight: '2026-12-21T23:00' })), range).fuelDone, null, '그래프 끝까지 다시 켜져 있으면 연료전환완료를 정하지 않는다');
  assert.equal(M.actualMarks(config, M.actualMerge(startupParts({ relight: '2026-12-21T05:30' })), range).fuelDone, wall('2026-12-21T05:30'), '다시 켰다가 30분 넘게 끊기면 그 시각');
  assert.equal(M.actualMarks(config, data, { start: range.start, end: wall('2026-12-21T00:30') }).fuelDone, null, '끊긴 뒤 30분이 안 지났으면 아직 아님');
  const offline = M.actualMarks(config, M.actualMerge([part('2026-12-19', { [FLOW]: t => (t / MIN) % 5 === 0 ? 12 : 0, [PRESS]: () => -0.0014 })]), null);
  assert.deepEqual(plain(offline), { ignition: null, coal: null, fuelDone: null, tieIn: null, tieOut: null }, '꺼진 호기의 잔값은 점화가 아님');
});

test('실제 시점: 압력 TAG만 적으면 점화 = 압력 0.1 초과(배관 가압은 아님) / 유량 TAG만 적으면 연료전환완료도 유량 / Coal Feeder TAG가 없으면 연료 전환 없음', () => {
  const plan = plan2(), base = M.actualConfig(plan), window = M.actualWindow(plan, wall('2026-12-23T10:00'));
  const range = { start: window.start, end: window.end }, data = M.actualMerge(startupParts());
  const pressOnly = M.actualMarks({ ...base, marks: { gas: [PRESS], mov: [] } }, data, range);
  assert.deepEqual([pressOnly.ignition, pressOnly.coal, pressOnly.fuelDone], [wall('2026-12-20T09:47'), null, wall('2026-12-21T00:14')]);
  const flowOnly = M.actualMarks({ ...base, marks: { gas: [FLOW], mov: [] } }, data, range);
  assert.deepEqual([flowOnly.ignition, flowOnly.coal, flowOnly.fuelDone], [wall('2026-12-20T09:50'), null, wall('2026-12-21T00:14')], 'coal 칸이 없으면 연료 전환 없음(가스 끊긴 분으로 추정하지 않음)');
  const once = t => t >= wall('2026-12-20T09:52') && t < wall('2026-12-20T20:05') ? 3000 : 0; // 가스를 한 번에 끊음
  const feeders = feederPart([[['2026-12-20T19:50', '2026-12-21T12:00']], [['2026-12-20T18:40', '2026-12-21T12:00']], [['2026-12-20T19:20', '2026-12-21T12:00']], [['2026-12-20T20:30', '2026-12-21T12:00']]]);
  const oneCut = M.actualMarks({ ...base, marks: { gas: [FLOW], mov: [], coal: FEEDERS } }, M.actualMerge(['2026-12-20', '2026-12-21'].map(date => part(date, { [FLOW]: once, ...feeders }))));
  assert.deepEqual([oneCut.coal, oneCut.fuelDone], [wall('2026-12-20T19:50'), wall('2026-12-20T20:05')], '가스를 한 번에 끊어도 연료 전환(Feeder 3대째)과 연료전환완료(가스 0)는 따로');
});

test('연료 전환: Coal Feeder 3대째가 5분 넘게 돌아야, 점화 뒤만, 여럿이면 계획 연료 전환 시각에 가장 가까운 것, TAG가 3개보다 적으면 모두', () => {
  const base = { items: [], marks: { gas: [FLOW], mov: [], coal: FEEDERS } };
  const gas = t => t >= wall('2026-12-20T09:00') && t < wall('2026-12-20T20:00') ? 3000 : 0; // 점화 09:00
  const marks = (runs, anchors = null, config = base) => M.actualMarks(config, M.actualMerge(['2026-12-20', '2026-12-21'].map(date => part(date, { [FLOW]: gas, ...feederPart(runs) }))), null, anchors);
  const all = (a, b) => [[a, b]];
  // 3대째 08:30~08:40(점화 09:00 전) → 아님, 14:00~14:03(3분) → 아님, 15:10부터 → 연료 전환
  const blips = [all('2026-12-20T08:00', '2026-12-21T23:00'), all('2026-12-20T08:10', '2026-12-21T23:00'),
    [['2026-12-20T08:30', '2026-12-20T08:40'], ['2026-12-20T14:00', '2026-12-20T14:03'], ['2026-12-20T15:10', '2026-12-21T23:00']], []];
  assert.equal(marks(blips).coal, wall('2026-12-20T15:10'), '점화 전·3분만 돈 3대는 아님');
  // 3대가 두 번(11:00~12:00, 18:00~) → 계획 연료 전환 18:30에 가까운 것
  const twice = [all('2026-12-20T10:00', '2026-12-21T23:00'), all('2026-12-20T10:30', '2026-12-21T23:00'), [['2026-12-20T11:00', '2026-12-20T12:00'], ['2026-12-20T18:00', '2026-12-21T23:00']], []];
  assert.equal(marks(twice).coal, wall('2026-12-20T11:00'), '계획 시각이 없으면 첫 번째');
  assert.equal(marks(twice, { coal: wall('2026-12-20T18:30') }).coal, wall('2026-12-20T18:00'));
  // TAG 2개만 적으면 둘 다 돌 때
  const two = { ...base, marks: { ...base.marks, coal: FEEDERS.slice(0, 2) } };
  assert.equal(marks([all('2026-12-20T12:00', '2026-12-21T23:00'), all('2026-12-20T13:00', '2026-12-21T23:00'), [], []], null, two).coal, wall('2026-12-20T13:00'));
});

/* 12/22 #2호기 밸브 정비 계획(정지부터 그림): 0시 = 12/22 19:00, -21(12/21 22:00) ~ 14(12/23 09:00), 점화 0 · 연료 전환 4 · Tie-in 6, -19 '#2 Tie-out 및 정지' */
function plan3() {
  return M.withDefaults({
    title: '#2 밸브 정비', unit: 'unit2', documentDate: '2026-12-22', baseTime: '2026-12-22T19:00', hourFrom: -21, hourTo: 14,
    hours: [-21, -20, -19, -11, -10, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14],
    ignitionHour: 0, fuelSwitchHour: 4, tieInHour: 6, heating: { pivot: 550, below: 80, above: 80 }, notes: '', clockEdits: { '-2': { time: '17:30' } },
    events: { '-21': '#2 BLR 감발 시작', '-19': '#2 Tie-out 및 정지', 0: '#2 BLR 점화', 4: '연료 전환', 6: 'Tie-in' },
    series: { output: { '-21': 170, 0: 67, 14: 170 }, temp: { '-21': 850, 0: 250, 14: 850 }, load1: { 0: 100 }, load2: { '-21': 100, 0: 0, 14: 100 } }
  });
}
/* 12/21~23 실제 모양(12-23 15:02에 읽은 값을 줄인 것): MOV 12/21 23:56 닫힘(Tie-out) → 정지 직후 00:13~01:12 버너 LNG(최대 2,887, 압력 00:07~) →
   17:54 1분(76) → 18:10~22:24 기동 버너(최대 6,225) → 22:25 유량·압력 모두 0 → 12/23 00:07 MOV 열림(Tie-in).
   Coal Feeder RUN(15:5x에 읽은 값): 정지 A1 23:47·B2 23:49·A2 00:10·B1 00:11 → 기동 A2 21:17 1분·21:42, B1 22:10, A1 22:17(3대째 = 연료 전환), B2 22:22 */
function shutdownStartupParts() {
  const at = text => wall(text), within = (t, a, b) => t >= at(a) && t < at(b);
  const flow = t => {
    if (within(t, '2026-12-22T00:13', '2026-12-22T01:13')) return 2800;
    if (within(t, '2026-12-22T17:54', '2026-12-22T17:55')) return 76;
    if (within(t, '2026-12-22T18:10', '2026-12-22T22:25')) return within(t, '2026-12-22T20:00', '2026-12-22T22:10') ? 6200 : 2100;
    return 0;
  };
  const press = t => within(t, '2026-12-22T00:07', '2026-12-22T01:13') ? 0.15 : within(t, '2026-12-22T17:55', '2026-12-22T17:56') ? 1.9
    : within(t, '2026-12-22T18:09', '2026-12-22T22:25') ? 0.8 : -0.0014;
  const mov = t => t < at('2026-12-21T23:56') || t >= at('2026-12-23T00:07') ? 1 : 0;
  const feeders = feederPart([
    [['2026-12-21T00:00', '2026-12-21T23:47'], ['2026-12-22T22:17', '2026-12-24T00:00']],
    [['2026-12-21T00:00', '2026-12-22T00:10'], ['2026-12-22T21:17', '2026-12-22T21:18'], ['2026-12-22T21:42', '2026-12-24T00:00']],
    [['2026-12-21T00:00', '2026-12-22T00:11'], ['2026-12-22T22:10', '2026-12-24T00:00']],
    [['2026-12-21T00:00', '2026-12-21T23:49'], ['2026-12-22T22:22', '2026-12-24T00:00']]
  ]);
  return ['2026-12-21', '2026-12-22', '2026-12-23'].map(date => part(date, { [FLOW]: flow, [PRESS]: press, [MOV]: mov, ...feeders }));
}

test('실제 시점(정지부터 그린 계획): 정지 직후 버너 LNG는 점화가 아님 — 계획 점화 시각에 가장 가까운 점화, Tie-out이 Tie-in보다 먼저', () => {
  const plan = plan3(), config = M.actualConfig(plan), window = M.actualWindow(plan, wall('2026-12-23T15:02'));
  const range = { start: window.start, end: window.end }, data = M.actualMerge(shutdownStartupParts());
  assert.deepEqual([M.wallText(range.start), M.wallText(range.end)], ['12/21 22:00', '12/23 09:00']);
  const anchors = { ignition: wall('2026-12-22T19:00'), coal: wall('2026-12-22T23:00'), tieIn: wall('2026-12-23T01:00'), tieOut: wall('2026-12-22T00:00') };
  assert.deepEqual(plain(M.actualMarks(config, data, range, anchors)), {
    ignition: wall('2026-12-22T18:10'), coal: wall('2026-12-22T22:17'), fuelDone: wall('2026-12-22T22:25'), tieIn: wall('2026-12-23T00:07'), tieOut: wall('2026-12-21T23:56')
  }, '00:13 정지 때 LNG·17:54 1분은 점화 아님, 연료 전환 = Feeder 3대째(22:17) — 가스 0(22:25)과 따로, 그래프 처음(12/21 22:00)에 4대가 돌던 것은 시작이 아님');
  assert.deepEqual(plain(M.actualMarks(config, data, range)), {
    ignition: wall('2026-12-22T00:13'), coal: wall('2026-12-22T22:17'), fuelDone: wall('2026-12-22T22:25'), tieIn: wall('2026-12-23T00:07'), tieOut: wall('2026-12-21T23:56')
  }, '계획 시각을 안 주면 첫 구간(예전 방식)');
  assert.equal(M.actualMarks(config, data, range, { ignition: Number.NaN }).ignition, wall('2026-12-22T00:13'), '숫자가 아닌 계획 시각은 안 씀');
  const plan2Data = M.actualMerge(startupParts()), plan2Range = M.actualWindow(plan2(), wall('2026-12-23T10:00'));
  assert.equal(M.actualMarks(M.actualConfig(plan2()), plan2Data, plan2Range, { ignition: wall('2026-12-20T09:30') }).ignition, wall('2026-12-20T09:50'), '12/20 기동만 그린 계획은 그대로 09:50');
  const view = read('efficiency/startup-shutdown.js');
  assert.match(view, /const anchors = \{ ignition: planWall\(finite\(plan\.ignitionHour\) \? plan\.ignitionHour : 0\), coal: planWall\(plan\.fuelSwitchHour\), tieIn: planWall\(plan\.tieInHour\), tieOut: planWall\(M\.tieOutHour\(plan\)\) \};/, '점화 hr가 비면 0시, 연료 전환은 위쪽 연료 전환 hr');
  assert.match(view, /\.sort\(\(a, b\) => marks\[a\.key\] - marks\[b\.key\]\)/, '요약 줄·그래프 글자는 시각 순서(Tie-out이 먼저)');
  assert.match(view, /key: 'tieOut', name: 'Tie-out'[^\n]*planName: 'Tie-out', planHour: plan => M\.tieOutHour\(plan\)/);
});

test('계획의 Tie-out hour: 주요 작업 메모에 \'Tie-out\'(대소문자·띄어쓰기·\'-\' 상관없이)을 적은 첫 hour', () => {
  assert.equal(M.tieOutHour(plan3()), -19);
  assert.equal(M.tieOutHour({ events: { 30: 'TIE OUT', 31: '#2 Tieout' } }), 30);
  assert.equal(M.tieOutHour({ events: { 6: 'Tie-in' } }), null, 'Tie-in은 아님');
  assert.equal(M.tieOutHour({}), null);
});

test('계획의 연료전환완료 hour: 주요 작업 메모에 \'연료전환완료\'(띄어 써도)를 적은 첫 hour', () => {
  assert.equal(M.fuelDoneHour({ events: { 15: '연료전환완료', 16: 'Steam Blowing' } }), 15);
  assert.equal(M.fuelDoneHour({ events: { 3: '#2 보일러 점화', 14: '보일러 연료 전환 완료 확인' } }), 14);
  assert.equal(M.fuelDoneHour({ events: { 9: '보일러 연료 전환' } }), null, '연료 전환(시작)은 아님');
  assert.equal(M.fuelDoneHour({}), null);
});

test('그래프: 계획 = 진한 점선, 발전량은 계획 막대(왼쪽 절반) + 실제 막대(오른쪽 절반, 연하게), 실제 곡선·시점 선은 연하게(사용자 12-23 10:06·11:53·12:54)', () => {
  const view = read('efficiency/startup-shutdown.js'), css = read('efficiency/startup-shutdown.css');
  assert.match(view, /const PLAN_DASH = '6 4';/);
  assert.match(view, /stroke-linejoin="round"\$\{planned \? ` stroke-dasharray="\$\{PLAN_DASH\}"` : ''\}\/>/, '실제 곡선이 있는 계획 줄만 점선, 투명도는 그대로');
  assert.match(view, /if \(item\.series === 'output'\) \{ if \(points\.some\(\(\[wall\]\) => xWall\(wall\) !== null\)\) outputPoints = points; return; \}/, '실제 발전량은 선 대신 막대');
  assert.match(view, /const width = paired \? barWidth \/ 2 : barWidth, left = x\(index\) - barWidth \/ 2;/, '계획 막대는 칸 왼쪽 절반');
  assert.match(view, /actualBar = `<rect x="\$\{x\(index\)\.toFixed\(1\)\}"[^`]*fill="\$\{ACTUAL_OUTPUT_BAR\.color\}" opacity="\$\{ACTUAL_OUTPUT_BAR\.opacity\}" class="ssp-actual-bar">/, '실제 막대는 오른쪽 절반, 연하게');
  assert.match(view, /const ACTUAL_OUTPUT_BAR = Object\.freeze\(\{ color: '#0891b2', opacity: '\.42' \}\);/);
  assert.match(view, /const ACTUAL_LINE_OPACITY = '\.42';/);
  assert.match(view, /stroke-opacity="\$\{ACTUAL_LINE_OPACITY\}" stroke-linejoin="round" stroke-linecap="round" class="ssp-actual-line"/);
  assert.match(css, /\.ssp-legend-actual i\.ssp-legend-plan-line \{ border-top: 2\.5px dashed #334155; \}/);
  assert.match(css, /\.ssp-legend-actual i\.ssp-legend-actual-line \{ border-top: 3px solid #334155; opacity: \.38; \}/);
  assert.match(view, /key: 'coal', name: '연료 전환'[^\n]*planName: '연료 전환', planHour: plan => plan\.fuelSwitchHour/);
  assert.match(view, /<input type="text" data-ssp-actual-mark="coal" value="\$\{mark\('coal'\)\}"/, '항목 설정에 연료 전환(Coal Feeder) TAG 칸');
  assert.match(view, /max = mark === 'coal' \? M\.ACTUAL_LIMITS\.coalTags : mark \? M\.ACTUAL_LIMITS\.markTags : M\.ACTUAL_LIMITS\.itemTags;/, 'Coal Feeder TAG는 4개까지');
  assert.match(css, /\.ssp-actual-marks input\[data-ssp-actual-mark="coal"\] \{ width: 620px; max-width: 100%; \}/);
  assert.match(view, /key: 'fuelDone', name: '연료전환완료'[^\n]*planHour: plan => M\.fuelDoneHour\(plan\)/);
  assert.match(view, /M\.actualMarks\(M\.actualConfig\(plan\), state\.actual\.data, window \? \{ start: window\.start, end: window\.end \} : null, anchors\)/, '그래프 범위 안 시점만, 계획 시각에 가장 가까운 것');
});

test('표 차이: 칸 시각의 실제 값 − 계획 값(계획이 빈 칸은 실제만)', () => {
  const plan = plan2(), list = M.hours(plan);
  const points = [[wall('2026-12-20T09:30'), 31], [wall('2026-12-20T18:30'), 467], [wall('2026-12-20T19:30'), 499]];
  const cells = plain(M.actualCompare(plan, { series: 'temp' }, points, list));
  const at = hour => cells[list.indexOf(hour)];
  assert.deepEqual(at(0), { hour: 0, plan: 30, actual: 31, diff: 1 });
  assert.deepEqual(at(9), { hour: 9, plan: 510, actual: 467, diff: -43 });
  assert.deepEqual(at(10), { hour: 10, plan: null, actual: 499, diff: null });
  assert.equal(at(1).actual, null, '앞뒤 값이 10분 넘게 떨어진 칸은 비운다');
});

/* ---------- 서버: OIS 요청 ---------- */
function d1() {
  const raw = new DatabaseSync(':memory:');
  raw.exec(`CREATE TABLE ois_data_requests(id TEXT PRIMARY KEY, request_type TEXT, target_date TEXT, status TEXT, requested_by_id TEXT, requested_by_name TEXT,
    requested_at TEXT, started_at TEXT, completed_at TEXT, agent_id TEXT, result_json TEXT, error_message TEXT, expires_at TEXT, updated_at TEXT)`);
  return {
    raw,
    prepare(sql) {
      return {
        values: [],
        bind(...values) { this.values = values; return this; },
        async first() { return raw.prepare(sql).get(...this.values) || null; },
        async all() { return { results: raw.prepare(sql).all(...this.values) }; },
        async run() { return { meta: { changes: Number(raw.prepare(sql).run(...this.values).changes) } }; }
      };
    }
  };
}
const user = { employeeNo: '2014081', name: '이휘근' };
const TYPE = 'startup_actual_minute';
function insertDone(db, { id, date, tags, stepTags = [], minuteCount = 1441, completedAt = '2026-12-22T00:00:00.000Z', failed = {} }) {
  const entries = Object.fromEntries(tags.map(tag => [tag, failed[tag]
    ? { status: 'failed', mode: stepTags.includes(tag) ? 'step' : 'linear', failure: failed[tag] }
    : { status: 'ok', mode: stepTags.includes(tag) ? 'step' : 'linear', dataparcTag: `GSPOGE.ABB_DCS.${tag}/PLOT`, validCount: minuteCount, values: Array.from({ length: minuteCount }, (_, i) => i) }]));
  const result = { kind: 'startup_actual_minute', schemaVersion: 1, request: { tags, stepTags }, targetDate: date, intervalStart: `${date}T00:00:00+09:00`,
    intervalEnd: new Date(Date.parse(`${date}T00:00:00+09:00`) + (minuteCount - 1) * MIN + 9 * 3600000).toISOString().slice(0, 16) + ':00+09:00',
    minuteCount, sampleIntervalSeconds: 60, collectedAt: completedAt, okTags: tags.filter(tag => !failed[tag]), tags: entries };
  db.raw.prepare(`INSERT INTO ois_data_requests VALUES(?,?,?,'complete','x','x',?,?,?,'CCR-OIS-PC-01',?,'',?,?)`)
    .run(id, TYPE, date, completedAt, completedAt, completedAt, JSON.stringify(result), completedAt, completedAt);
}
const NOW = Date.parse('2026-12-23T08:41:00+09:00');
/* 서버의 만료 정리(expireOldRequests)는 new Date()를 읽으므로, 요청 테스트는 시계를 그 시각에 고정한다(실제 시각과 상관없이 같은 결과) */
async function atClock(now, fn) {
  const RealDate = globalThis.Date;
  globalThis.Date = class extends RealDate { constructor(...args) { super(...(args.length ? args : [now])); } static now() { return now; } };
  try { return await fn(); } finally { globalThis.Date = RealDate; }
}
const create = (db, body, now = NOW) => atClock(now, () => api.createStartupActualRequest({ env: { DB: db } }, { requestType: TYPE, ...body }, user, now));

test('요청 만들기: 날짜·TAG 검증, 지난 날짜는 읽어 둔 TAG 재사용·없는 TAG만 새로, 오늘은 10분 안 결과만 재사용', async () => {
  const db = d1();
  for (const [body, message] of [
    [{ targetDate: '2026-12-24', tags: ['A1'] }, /오늘까지/],
    [{ targetDate: '2020-12-31', tags: ['A1'] }, /2021-01-01/],
    [{ targetDate: '2026-12-20', tags: [] }, /읽을 TAG/],
    [{ targetDate: '2026-12-20', tags: ['bad tag'] }, /TAG 이름/],
    [{ targetDate: '2026-12-20', tags: Array.from({ length: 17 }, (_, i) => 'T' + i) }, /16개/],
    [{ targetDate: '2026-12-20', tags: ['A1'], stepTags: ['B1'] }, /읽을 TAG 안/],
    [{ targetDate: '2026-12-20', tags: ['A1'], extra: 1 }, /날짜·TAG·새로 읽기/]
  ]) {
    const response = await create(db, body);
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.match((await response.json()).message, message);
  }
  insertDone(db, { id: 'old-full', date: '2026-12-20', tags: ['A1', 'MOV1'], stepTags: ['MOV1'] });
  let response = await create(db, { targetDate: '2026-12-20', tags: ['a1', 'MOV1'], stepTags: ['MOV1'] });
  let body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.reused, true);
  assert.equal(body.item.id, 'old-full');
  assert.equal(body.item.result.tags.A1.values, undefined, '상태 확인에는 값 배열을 싣지 않는다');
  response = await create(db, { targetDate: '2026-12-20', tags: ['A1', 'MOV1'] });
  body = await response.json();
  assert.equal(response.status, 201, 'MOV1을 직선 방식으로 달라고 하면 다시 읽는다');
  assert.deepEqual(body.item.result.tags, ['MOV1']);
  response = await create(db, { targetDate: '2026-12-20', tags: ['A1', 'B2', 'MOV1'], stepTags: ['MOV1'] });
  body = await response.json();
  assert.equal(response.status, 201);
  assert.deepEqual(body.item.result, { kind: 'startup_actual_minute_request', tags: ['B2'], stepTags: [] }, '없는 TAG만 새로 읽는다');
  const again = await (await create(db, { targetDate: '2026-12-20', tags: ['A1', 'B2', 'MOV1'], stepTags: ['MOV1'] })).json();
  assert.equal(again.reused, true);
  assert.equal(again.item.id, body.item.id, '같은 날짜에 기다리는 요청이 같은 TAG를 담고 있으면 그 요청');
  // 오늘: 10분 안 결과만 재사용, 하루 도중 결과는 지난 날짜가 되어도 재사용하지 않는다
  insertDone(db, { id: 'today-fresh', date: '2026-12-23', tags: ['A1'], minuteCount: 517, completedAt: new Date(NOW - 5 * MIN).toISOString() });
  assert.equal((await (await create(db, { targetDate: '2026-12-23', tags: ['A1'] })).json()).item.id, 'today-fresh');
  const stale = await create(db, { targetDate: '2026-12-23', tags: ['A1'] }, NOW + 6 * MIN);
  assert.equal(stale.status, 201);
  insertDone(db, { id: 'partial', date: '2026-12-21', tags: ['A1'], minuteCount: 600, completedAt: '2026-12-21T01:00:00.000Z' });
  assert.equal((await create(db, { targetDate: '2026-12-21', tags: ['A1'] })).status, 201);
  const forced = await create(db, { targetDate: '2026-12-20', tags: ['A1'], forceRefresh: true });
  assert.equal(forced.status, 201, '새로 읽기를 고르면 저장된 값이 있어도 새로');
});

test('요청 만들기: 기다리는 실제 값 요청은 6건까지', async () => {
  const db = d1();
  for (let i = 1; i <= 6; i++) assert.equal((await create(db, { targetDate: `2026-12-1${i}`, tags: ['A1'] })).status, 201);
  const response = await create(db, { targetDate: '2026-12-17', tags: ['A1'] });
  assert.equal(response.status, 429);
});

function agentResult(item, overrides = {}) {
  const tags = Object.fromEntries(item.result.tags.map(tag => [tag, { status: 'ok', mode: item.result.stepTags.includes(tag) ? 'step' : 'linear', dataparcTag: `GSPOGE.ABB_DCS.${tag}/PLOT`, values: Array.from({ length: 1441 }, (_, i) => i / 3) }]));
  return { kind: 'startup_actual_minute', schemaVersion: 1, targetDate: item.targetDate, intervalStart: `${item.targetDate}T00:00:00+09:00`,
    intervalEnd: '2026-12-21T00:00:00+09:00', sampleIntervalSeconds: 60, collectedAt: '2026-12-22T23:41:00.000Z', tags, ...overrides };
}

test('회사 PC 결과 검증: 요청한 TAG 그대로, 값 개수 = 분 수, 방식(직선·계단) 일치, 값이 하나도 없으면 실패로', () => {
  const item = { requestType: TYPE, targetDate: '2026-12-20', result: { kind: 'startup_actual_minute_request', schemaVersion: 1, tags: ['A1', 'MOV1'], stepTags: ['MOV1'] } };
  const good = api.normalizeStartupActualResult(agentResult(item), item, NOW);
  assert.equal(good.error, undefined);
  assert.equal(good.result.minuteCount, 1441);
  assert.deepEqual(good.result.okTags, ['A1', 'MOV1']);
  assert.equal(good.result.tags.A1.values[1], 0.3333, '소수 넷째 자리까지');
  assert.deepEqual(good.result.request, { tags: ['A1', 'MOV1'], stepTags: ['MOV1'] });
  const bad = overrides => api.normalizeStartupActualResult(agentResult(item, overrides), item, NOW).error;
  assert.match(bad({ targetDate: '2026-12-21' }), /날짜/);
  assert.match(bad({ intervalEnd: '2026-12-21T00:00:30+09:00' }), /시간 범위/);
  assert.match(bad({ intervalEnd: '2026-12-21T00:01:00+09:00' }), /시간 범위/);
  const extra = agentResult(item); extra.tags.B9 = extra.tags.A1;
  assert.match(api.normalizeStartupActualResult(extra, item, NOW).error, /TAG/);
  const short = agentResult(item); short.tags.A1.values.pop();
  assert.match(api.normalizeStartupActualResult(short, item, NOW).error, /값 개수/);
  const mode = agentResult(item); mode.tags.MOV1.mode = 'linear';
  assert.match(api.normalizeStartupActualResult(mode, item, NOW).error, /MOV1/);
  const text = agentResult(item); text.tags.A1.values[3] = '1';
  assert.match(api.normalizeStartupActualResult(text, item, NOW).error, /숫자/);
  const empty = agentResult(item); empty.tags.A1.values = empty.tags.A1.values.map(() => null);
  const emptied = api.normalizeStartupActualResult(empty, item, NOW).result;
  assert.equal(emptied.tags.A1.status, 'failed');
  assert.deepEqual(emptied.okTags, ['MOV1']);
  const failed = agentResult(item); failed.tags.A1 = { status: 'failed', mode: 'linear', dataparcTag: '', failure: 'Tag not found\u0000' };
  assert.equal(api.normalizeStartupActualResult(failed, item, NOW).result.tags.A1.failure, 'Tag not found');
  const today = { ...item, targetDate: '2026-12-23' };
  const partial = agentResult(today, { intervalEnd: '2026-12-23T08:36:00+09:00' });
  for (const tag of ['A1', 'MOV1']) partial.tags[tag].values = partial.tags[tag].values.slice(0, 517);
  assert.equal(api.normalizeStartupActualResult(partial, today, NOW).result.minuteCount, 517, '오늘은 5분 전까지');
  assert.match(api.normalizeStartupActualResult(agentResult(today, { intervalEnd: '2026-12-23T09:00:00+09:00' }), today, NOW).error, /시간 범위/, '아직 오지 않은 시각');
});

test('저장된 값 읽기: 날짜마다 TAG별 가장 최근의 좋은 값(실패보다 값 우선), 요청 안 한 TAG는 싣지 않는다', async () => {
  const db = d1();
  insertDone(db, { id: 'a', date: '2026-12-20', tags: ['A1', 'B2'], completedAt: '2026-12-21T00:00:00.000Z' });
  insertDone(db, { id: 'b', date: '2026-12-20', tags: ['A1', 'C3'], completedAt: '2026-12-22T00:00:00.000Z', failed: { A1: 'DataPARC 응답 없음' } });
  insertDone(db, { id: 'c', date: '2026-12-21', tags: ['C3'], failed: { C3: 'Tag not found' } });
  const parts = await api.readStartupActualParts(db, ['2026-12-19', '2026-12-20', '2026-12-21'], ['A1', 'C3']);
  assert.deepEqual(parts.map(p => p.date), ['2026-12-20', '2026-12-21'], '값이 없는 날짜는 빼고 돌려준다');
  assert.equal(parts[0].tags.A1.status, 'ok', '나중 결과가 실패여도 앞의 좋은 값을 쓴다');
  assert.equal(parts[0].tags.A1.values.length, 1441);
  assert.equal(parts[0].tags.C3.status, 'ok');
  assert.equal('B2' in parts[0].tags, false);
  assert.deepEqual(parts[1].tags.C3, { status: 'failed', mode: 'linear', dataparcTag: '', failure: 'Tag not found', collectedAt: '2026-12-22T00:00:00.000Z' });
  const model = M.actualMerge(parts);
  assert.equal(model.A1.length, 1441);
  assert.equal(model.A1[60][0], wall('2026-12-20T01:00'));
});

test('웹 화면·서버 연결: POST에 stepTags, 상태 확인은 compact, Excel 레인·요청 유형 목록에 추가', () => {
  const view = read('efficiency/startup-shutdown.js');
  const server = read('functions/api/ois-data-requests.js');
  assert.match(view, /requestType: 'startup_actual_minute', targetDate: date, tags, stepTags, forceRefresh: false/);
  assert.match(view, /\?id=\$\{encodeURIComponent\(job\.item\.id\)\}&compact=1/);
  assert.match(view, /action: 'startup_actual', dates: window\.dates\.join\(','\), tags: tags\.join\(','\)/);
  assert.match(server, /"open_final_excel_folder",\n  \/\/ STARTUP_ACTUAL_V1: 기동 커브 실제 값\(DataPARC 1분 값\)\n  "startup_actual_minute"\n\];/);
  assert.match(server, /\/\/ STARTUP_ACTUAL_V1: 숨김 Excel DataPARC\(같은 Excel 레인, 같은 mutex\)\n  "startup_actual_minute"\n\];/);
  assert.match(server, /if \(requestType === STARTUP_ACTUAL_REQUEST_TYPE\) return await createStartupActualRequest\(context, body, user\);/);
  assert.match(server, /if \(action === "startup_actual"\) return await handleStartupActualGet\(context, requestUrl\);/);
  assert.match(server, /"AND request_type = 'startup_actual_minute' AND status = 'processing' AND agent_id = \? AND expires_at > \?"/, '가져간 회사 PC만 완료할 수 있다');
  const compact = api.compactStartupActualItem({ requestType: TYPE, result: { kind: 'startup_actual_minute', request: { tags: ['A1'], stepTags: [] }, okTags: ['A1'], tags: { A1: { status: 'ok', mode: 'linear', values: [1, 2] } } } });
  assert.deepEqual(plain(compact.result.tags), { A1: { status: 'ok', mode: 'linear', failure: '' } });
  const other = { requestType: 'silo_level', result: { a: 1 } };
  assert.equal(api.compactStartupActualItem(other), other, '다른 요청은 그대로');
});
