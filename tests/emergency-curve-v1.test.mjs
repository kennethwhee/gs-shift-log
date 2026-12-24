// 긴급정비 커브(EMERGENCY_CURVE_V1, 12-23): 엑셀 '표준_긴급정비_커브_Boiler_Shut-down_Curve.xlsm'(Shut down Curve 시트)을 정지 커브로
// - 12-23 17:39 사용자: '긴급정지 시 참고할 수 있는 트렌드' + '엑셀 안에 필요한 내용 및 기능들은 가져와서 편의성을 높이고 싶어'
//   → 정지 커브에 [긴급정비 커브]: 정지 시간·호기만 넣으면 발전량(9행)·Cyclone Out Temp(12행)·주요 작업(14행) 자동 계산, 실제 값은 그래프에 겹치기
// - 엑셀 예시(2026-12-12 01:01 #2호기 정지)의 계산 결과와 똑같아야 한다(기본 = 엑셀 계산, split = 엑셀 U12 메모대로 기준 온도에서 끊어 계산)
// - 저장(startup-plans.js normalizeEmergency)은 화면 cleanEmergency와 같은 규칙
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { normalizeShutdownPlan, normalizeEmergency } from '../functions/api/startup-plans.js';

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
const HOURS = [-4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 16, 20, 24, 28, 32];
const byHour = (map, list = HOURS) => list.map(hour => map[String(hour)]);
const example = () => M.newEmergencyPlan('unit2', '2026-12-23', '2026-12-12T01:01');

test('a new emergency curve is the Excel sheet: -4 ~ 32 hr, stopped unit 100·95·75·40 → 0, the other unit 100 → 105, title like B2', () => {
  const plan = example();
  assert.deepEqual(plain(M.hours(plan)), HOURS);
  assert.deepEqual(plain(M.EMERGENCY_HOURS), HOURS);
  assert.deepEqual(byHour(plan.series.load2), [100, 95, 75, 40, ...Array(19).fill(0)]);
  assert.deepEqual(byHour(plan.series.load1), [100, ...Array(22).fill(105)]);
  assert.equal(plan.title, '[2026년 12월 12일 긴급정비] #2호기 Boiler Shut-down Curve');
  assert.equal(plan.baseTime, '2026-12-12T01:01');
  assert.equal(plan.documentDate, '2026-12-23');
  const unit1 = M.newEmergencyPlan('unit1', '2026-12-23', '');
  assert.deepEqual(byHour(unit1.series.load1), [100, 95, 75, 40, ...Array(19).fill(0)], '#1호기 정지면 #1 Load가 내려간다');
  assert.deepEqual(byHour(unit1.series.load2), [100, ...Array(22).fill(105)]);
  assert.equal(unit1.title, '[긴급정비] #1호기 Boiler Shut-down Curve', '정지 시간이 비면 날짜 없이');
  assert.equal(M.emergencyStopKey('unit1'), 'load1');
  assert.equal(M.emergencyStopKey('unit2'), 'load2');
  // 기준 표 = 엑셀 기본값(냉각속도 BA7:BD11, 주요 작업 BA25:BB31, Load Curve AV7:AY22)
  assert.deepEqual(plain(plan.emergency.cooling.map(row => [row.from, row.rate])), [[601, 100], [181, 40], [151, 10], [101, 8], [25, 5]]);
  assert.equal(plan.emergency.cooling[0].note, '안전율 고려하여 80 적용.(Max 100)');
  assert.deepEqual(plain(plan.emergency.tasks.map(row => row.temp)), [700, 320, 260, 200, 160, 80, 60]);
  assert.equal(plan.emergency.loadCurve.length, 16);
  assert.deepEqual(plain(plan.emergency.loadCurve.at(-1)), { load: 100, output: 169.9, temp: 880 });
  assert.equal(plan.emergency.split, false);
  assert.deepEqual(plain(plan.emergency.corrections), {});
  assert.equal(M.EMERGENCY_REFERENCES.length, 6, '엑셀 BA15:BA20 참고 6줄');
});

test('the calculation matches the Excel example exactly (12/12 01:01 #2호기)', () => {
  const calc = M.emergencyCalc(example());
  assert.deepEqual(byHour(calc.temp), [880, 880, 865, 830, 700, 600, 560, 520, 480, 440, 400, 360, 320, 280, 240, 200, 160, 140, 124, 92, 72, 52, 32]);
  assert.deepEqual(byHour(calc.output), [169.9, 169.9, 152.9, 118.9, ...Array(19).fill(80)]);
  assert.deepEqual(plain(calc.schedule.map(item => [item.temp, item.text, item.hour])), [
    [700, '보일러 정지', 0], [320, '보일러 FBHE 맨홀 개방', 8], [260, '보일러 FBHE 내화벽돌 제거', 10], [200, '보일러 연소실 맨홀 개방', 11],
    [160, '유동사 배출 시작', 12], [80, '통풍 계통 정지', 24], [60, '보일러 연소실 내부 점검', 28]
  ]);
  assert.deepEqual(plain(calc.tasks), { 0: ['보일러 정지'], 8: ['보일러 FBHE 맨홀 개방'], 10: ['보일러 FBHE 내화벽돌 제거'], 11: ['보일러 연소실 맨홀 개방'], 12: ['유동사 배출 시작'], 24: ['통풍 계통 정지'], 28: ['보일러 연소실 내부 점검'] });
  assert.deepEqual(plain(calc.corrected), {});
});

test('split mode cuts at the cooling table thresholds (Excel U12 comment)', () => {
  const plan = example();
  plan.emergency.split = true;
  const calc = M.emergencyCalc(plan);
  const temp = calc.temp;
  assert.equal(temp['0'], 700);
  assert.equal(temp['1'], 600.6, '700 → 601 at 100℃/h (0.99h), then 0.01h at 40℃/h');
  assert.equal(temp['11'], 200.6);
  assert.equal(temp['12'], 175.9, '200.6 → 181 at 40℃/h, then 10℃/h');
  assert.equal(temp['32'], 44.7);
  assert.deepEqual(plain(calc.schedule.map(item => [item.temp, item.hour])), [[700, 0], [320, 9], [260, 10], [200, 12], [160, 14], [80, 28], [60, 32]]);
  // 냉각 한 칸: 가장 낮은 기준보다 낮으면 그대로(엑셀은 #N/A), 시간이 0이면 그대로
  const cooling = plain(plan.emergency.cooling);
  assert.equal(M.emergencyCool(20, 4, cooling, false), 20);
  assert.equal(M.emergencyCool(500, 0, cooling, true), 500);
  assert.equal(M.emergencyCool(700, 1, cooling, false), 600);
  assert.equal(M.emergencyCool(30, 10, cooling, false), 0, '0℃ 아래로는 내려가지 않는다');
});

test('a temperature correction replaces that column and the next columns cool from it (Excel row 15)', () => {
  const plan = example();
  plan.emergency.corrections = { 3: 600, 99: 10 };
  const calc = M.emergencyCalc(plan);
  assert.equal(calc.temp['2'], 560);
  assert.equal(calc.temp['3'], 600);
  assert.equal(calc.temp['4'], 560, '600℃ → 40℃/h');
  assert.deepEqual(plain(calc.corrected), { 3: true });
  assert.deepEqual(plain(calc.settings.corrections), { 3: 600 }, '표에 없는 hour의 보정은 저장하지 않는다');
  assert.equal(calc.schedule.find(item => item.temp === 320).hour, 10, '보정 뒤 작업 시각도 다시 계산');
  // 일정 밀기(SHIFT_HOURS_V1): 온도 보정도 같은 시간만큼 옮긴다
  const moved = M.newEmergencyPlan('unit2', '2026-12-23', '2026-12-12T01:01');
  moved.emergency.corrections = { 3: 600 };
  assert.equal(M.shiftHours(moved, 2, 1).ok, true);
  assert.deepEqual(plain(moved.emergency.corrections), { 4: 600 });
  // 정지 호기 Load를 고치면 발전량·0시 전 온도가 다시 계산된다
  plan.series.load2['-1'] = 60;
  const again = M.emergencyCalc(plan);
  assert.equal(again.output['-1'], 135.9, '(60 + 105) / 2 = 82.5 → Load 80 줄');
  assert.equal(again.temp['-1'], 850, '낮은 Load 60 → 850℃');
});

test('clean rules: blank rows skipped, the first of the same key kept, sorted; bad numbers make the whole thing invalid', () => {
  const plan = example();
  plan.emergency.cooling = [{ from: 181, rate: 40, note: ' a\u0007 ' }, { from: 601, rate: 100, note: '' }, { from: 181, rate: 30, note: '' }, { from: null, rate: null, note: '' }];
  plan.emergency.tasks = [{ temp: 200, text: '두 번째' }, { temp: 700, text: '정지' }, { temp: 200, text: '같은 온도 뒤' }, { temp: null, text: '' }, { temp: 50, text: '   ' }];
  plan.emergency.loadCurve = [{ load: 100, output: 169.9, temp: 880 }, { load: 0, output: 0, temp: 700 }, { load: 100, output: 1, temp: 1 }];
  const clean = M.cleanEmergency(plan.emergency);
  assert.deepEqual(plain(clean.cooling), [{ from: 601, rate: 100, note: '' }, { from: 181, rate: 40, note: 'a' }]);
  assert.deepEqual(plain(clean.tasks), [{ temp: 700, text: '정지' }, { temp: 200, text: '두 번째' }, { temp: 200, text: '같은 온도 뒤' }]);
  assert.deepEqual(plain(clean.loadCurve), [{ load: 0, output: 0, temp: 700 }, { load: 100, output: 169.9, temp: 880 }]);
  for (const bad of [{ cooling: [{ from: 'x', rate: 1 }] }, { cooling: [{ from: 2000, rate: 1 }] }, { loadCurve: [{ load: 200, output: 1, temp: 1 }] }, { corrections: { 0: 5000 } }, { corrections: [] },
    { tasks: Array.from({ length: 21 }, () => ({ temp: 1, text: 'a' })) }]) {
    assert.equal(M.cleanEmergency({ ...plain(example().emergency), ...bad }), null, JSON.stringify(bad).slice(0, 60));
    assert.equal(M.emergencyCalc({ ...example(), emergency: { ...plain(example().emergency), ...bad } }), null);
  }
  assert.equal(M.emergencyCalc(M.newShutdownPlan('unit2', '2026-12-23')), null, '보통 정지 계획은 자동 계산 없음');
});

test('saved shape: the server keeps exactly what the screen saves, and rejects bad emergency settings', () => {
  const plan = example();
  plan.emergency.corrections = { 3: 590, 99: 10 };
  plan.emergency.tasks.push({ temp: null, text: '' });
  plan.events['8'] = '맨홀 개방 확인';
  const canonical = plain(M.shutdownCanonical(plan));
  assert.deepEqual(canonical.emergency.corrections, { 3: 590 });
  assert.equal(canonical.series.temp['3'], 590, '발전량·온도는 계산 값으로 저장');
  assert.equal(canonical.series.output['0'], 80);
  const server = normalizeShutdownPlan(canonical);
  assert.ok(server, 'server accepts the screen copy');
  assert.deepEqual(server, canonical);
  assert.equal(M.sameShutdown(server, plan), true, '다시 불러온 저장본 = 화면 계획(저장 안 됨 표시가 남지 않음)');
  const bad = change => normalizeShutdownPlan({ ...canonical, emergency: { ...canonical.emergency, ...change } });
  assert.equal(bad({ cooling: [{ from: 'x', rate: 5 }] }), null);
  assert.equal(bad({ split: 'yes' }), null);
  assert.equal(bad({ extra: 1 }), null);
  assert.equal(bad({ loadCurve: [{ load: 200, output: 1, temp: 1 }] }), null);
  assert.equal(bad({ corrections: { 0: 5000 } }), null);
  assert.equal(bad({ tasks: Array.from({ length: 21 }, () => ({ temp: 1, text: 'a' })) }), null);
  assert.equal(bad({ tasks: [{ temp: 100, text: 'a', more: 1 }] }), null);
  const plainPlan = { ...canonical };
  delete plainPlan.emergency;
  assert.equal('emergency' in normalizeShutdownPlan(plainPlan), false, '보통 정지 계획은 그대로');
  assert.equal(normalizeEmergency(null, -4, 32, HOURS), null);
});

test('chart task boxes: auto tasks plus the memo (same text once); actual reached time ignores values before the stop', () => {
  const plan = example();
  plan.events['8'] = '맨홀 개방 확인';
  plan.events['10'] = '보일러 FBHE 내화벽돌 제거';
  plan.events['2'] = '메모만';
  const texts = M.shutdownEventTexts(plan);
  assert.equal(texts['8'], '보일러 FBHE 맨홀 개방 · 맨홀 개방 확인');
  assert.equal(texts['10'], '보일러 FBHE 내화벽돌 제거');
  assert.equal(texts['2'], '메모만');
  assert.equal(texts['0'], '보일러 정지');
  const view = M.shutdownView(plan);
  assert.equal(view.series.temp['12'], 160);
  assert.notEqual(view, plan);
  assert.equal(plan.series.temp['12'], undefined, '입력한 계획은 그대로');
  const stop = Date.parse('2026-12-12T01:01:00Z');
  const points = [[stop - 60000, 650], [stop, 710], [stop + 60000, 705], [stop + 120000, 699]];
  assert.equal(M.emergencyReached(points, stop, 700), stop + 120000);
  assert.equal(M.emergencyReached(points, stop, 600), null);
  assert.equal(M.emergencyReached(points, Number.NaN, 700), null);
  // 실제 값 항목: 호기 기본 곡선 + Tie-out·Tie-in MOV, 가스 TAG 없음
  const config = M.shutdownActualConfig(plan);
  assert.deepEqual(plain(config.items.map(item => item.series)), ['temp', 'output', 'load1', 'load2']);
  assert.deepEqual(plain(config.items[0].tags), ['204HNA60CT901XQ01', '204HNA10CT901XQ01']);
  assert.deepEqual(plain(config.marks), { gas: [], mov: ['206LBA01AA111XB04'] });
});

test('screen: 긴급정비 커브 via [새 계획] → 긴급정비 정지, read-only auto rows, 온도 보정 row, settings tables, actual values; phones only view', () => {
  const view = read('efficiency/shutdown-plan.js');
  const css = read('efficiency/startup-shutdown.css');
  // PICKER_TIDY_V1(12-24 17:21 사용자): 따로 있던 [긴급정비 커브] 단추는 뺌 — [새 계획] 창의 긴급정비 정지 → '엑셀 표준 긴급정비 커브'
  assert.doesNotMatch(view, /data-ssd-emergency|ssd-emerg-new|function newEmergency/);
  assert.ok(M.STANDARDS.shutdown.some(item => item.key === 'excel:emergency' && item.situation === 'emergency'), '엑셀 자동 계산은 긴급정비 정지의 기준으로 남음');
  assert.match(view, /const emergency = Boolean\(plan\.emergency\) && info\.source === 'standard';/, '창에서 엑셀 표준을 고르면 자동 계산 안내');
  assert.match(view, /readonly title="\$\{escape\(AUTO_TITLE\[item\.key\]\)\}"/, '발전량·온도 칸은 계산 값(읽기 전용)');
  assert.match(view, /rows\.push\(head\('온도 보정 <small>℃<\/small>'/);
  assert.match(view, /data-ssd-corr data-hour="\$\{hour\}"/);
  assert.match(view, /class="has-auto"/, '주요 작업 칸: 자동 작업은 흐린 글자(기동 has-auto와 같은 모양)');
  for (const name of ['cooling', 'tasks', 'loadCurve']) assert.ok(view.includes(`emergTable('${name}'`), name);
  assert.match(view, /data-ssd-emerg-split/);
  assert.match(view, /data-ssd-emerg-reset/);
  assert.match(view, /data-ssd-emerg-off/);
  assert.match(view, /requestType: 'startup_actual_minute'/, '실제 값은 기동과 같은 DataPARC 1분 값 요청');
  assert.match(view, /stroke-dasharray="\$\{PLAN_DASH\}"|stroke-dasharray=\\?"\$\{PLAN_DASH\}/, '실제가 있으면 계획은 점선');
  assert.match(view, /const strip = emergency \? scheduleHtml\(true\) : '';/, '출력 = 작업마다 한 칸(엑셀 VBA 카드처럼)');
  assert.doesNotMatch(view, /bars|barWidth/, '정지 발전량은 선 그대로');
  const phone = css.slice(css.indexOf('EMERGENCY_CURVE_V1'));
  assert.match(phone, /\.ssp :is\(\.ssd-emerg-edit, \.ssd-emerg-actions\) \{ display: none !important; \}/);
  assert.doesNotMatch(css, /ssd-emerg-new/, '단추 모양도 뺌');
  assert.match(phone, /tr\.ssd-row-corr:not\(\.has-value\) \{ display: none !important; \}/);
  assert.match(css, /\.ssd-emerg-grid \{ display: grid;[^}]*grid-template-areas: "schedule schedule ref" "cooling tasks load";/);
});
