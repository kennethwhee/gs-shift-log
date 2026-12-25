// 효율팀 > 기동/정지 > CURVE > 기동 조건 > [기동 조건 계산](CONDITION_CALC_V1, 12-24)
// 사용자 12-24 18:10 '현재 상태에서 몇 시간 뒤에 기동하면 터빈 Casing·Bed 온도를 예측해 기동 조건이 몇인지 + 몇 시간 뒤 정지했을 때 몇 시간 뒤 기동하면 기동 조건이 뭔지'
// 18:4x 사용자 결정: 보일러 기동 구분 = 정지 시간(8·48시간), Bed 온도는 참고. 터빈 = HP·IP Casing 예측(과거 계획정비 3번이 식은 모양)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const root = new URL('../', import.meta.url);
const read = path => fs.readFileSync(new URL(path, root), 'utf8');
const context = { console };
context.globalThis = context;
vm.createContext(context);
vm.runInContext(read('efficiency/startup-plan-model.js'), context);
const M = context.GSStartupPlanModel;
const wall = text => Date.parse(text + ':00Z');
const plain = value => JSON.parse(JSON.stringify(value));
const H = 3600000;
function series(from, to, value) {
  const out = [];
  for (let time = wall(from); time <= wall(to); time += 60000) out.push([time, value((time - wall(from)) / H)]);
  return out;
}
const cooling = (start, k, ambient = 25) => hours => ambient + (start - ambient) * Math.exp(-k * hours);
const TAGS = M.cleanConditionTags({ unit1: { bed: ['B1'] }, unit2: { bed: ['B2'] }, turbine: { hp: ['HPM'], ip: ['IPM'] } });
const near = (actual, expected, tolerance, message) => assert.ok(Math.abs(actual - expected) <= tolerance, `${message || ''} ${actual} ≈ ${expected}`);

/* 모두 운전 중(정격 근처): Bed 820 · HP 471 · IP 435 */
function runningReport({ unit2Off = false } = {}) {
  const from = '2026-12-24T12:00', to = '2026-12-24T18:00';
  const data = {
    B1: series(from, to, () => 820), HICUM04BLR1: series(from, to, () => 90),
    B2: unit2Off ? [...series(from, '2026-12-24T13:59', () => 820), ...series('2026-12-24T14:00', to, cooling(330, 0.06))] : series(from, to, () => 820),
    HICUM04BLR2: unit2Off ? [...series(from, '2026-12-24T13:59', () => 60), ...series('2026-12-24T14:00', to, () => 0)] : series(from, to, () => 90),
    'MKA10CE001-XE01_V2': series(from, to, () => 150), HPM: series(from, to, () => 471), IPM: series(from, to, () => 435)
  };
  return M.conditionReport(data, { wall: wall('2026-12-24T18:02'), tags: TAGS });
}

test('cooling shapes from past stops: start at 1, fall steadily, tail extends; inverse and scaling are consistent', () => {
  assert.deepEqual(plain(Object.keys(M.COOLING).sort()), ['bed', 'cyclone', 'hp', 'ip']);
  for (const [kind, curve] of Object.entries(M.COOLING)) {
    assert.equal(M.coolRatio(kind, 0), 1, kind);
    curve.points.forEach((point, index) => { if (index) assert.ok(point[0] > curve.points[index - 1][0] && point[1] < curve.points[index - 1][1], `${kind} ${point}`); });
    const last = curve.points.at(-1);
    assert.ok(M.coolRatio(kind, last[0] + 10) < last[1], `${kind} 끝 뒤도 계속 내려감`);
    for (const hours of [0.2, 1.3, 5.5, 30, 70]) near(M.coolHours(kind, M.coolRatio(kind, hours)), hours, 1e-9, `${kind} 거꾸로`);
  }
  // 실적 중간값(계획정비 3번 · 자연 냉각) 몇 점
  assert.equal(M.coolRatio('hp', 24), 0.531);
  assert.equal(M.coolRatio('ip', 48), 0.408);
  assert.equal(M.coolRatio('bed', 1), 0.377, 'Bed는 정지 1시간에 이미 (T0 − 25)의 38%');
  assert.equal(M.coolRatio('cyclone', 8), 0.607);
  // 정지 뒤 시간을 알면 T(t + Δ) = 25 + (T(t) − 25)·r(t + Δ)/r(t)
  near(M.coolAhead('hp', { value: 300, hours: 12, ahead: 12 }).value, 25 + 275 * 0.531 / 0.685, 1e-9);
  assert.equal(M.coolAhead('hp', { value: 300, hours: 12, ahead: 12 }).basis, 'stop');
  // 모르면 흔한 정지 온도(HP 470)에서 지금 온도가 되는 시간을 찾아 이어 감 — 지금 = 정지 온도면 정지 직후와 같음
  near(M.coolAhead('hp', { value: 470, hours: null, ahead: 24 }).value, M.coolAhead('hp', { value: 470, hours: 0, ahead: 24 }).value, 1e-9);
  assert.equal(M.coolAhead('hp', { value: 300, ahead: 6 }).basis, 'shift');
  assert.equal(M.coolAhead('hp', { value: 470, hours: 0, ahead: 50 }).extrapolated, true, '48시간 넘으면 연장');
  assert.equal(M.coolAhead('hp', { value: 470, hours: 0, ahead: 47 }).extrapolated, false);
  assert.equal(M.coolAhead('bed', { value: 20, hours: 3, ahead: 5 }).value, 20, '주변 온도 아래는 그대로');
});

test('restart forecast from full load: stop hours decide the boiler, casing cooling picks the CTO curve (N2 → N3 → N4 → N5), slower side decides', () => {
  const report = runningReport();
  assert.equal(report.advice.kind, 'running');
  const at = after => M.restartForecast(report, { stopIn: 2, after, scope: 'plant' });
  const three = at(3);
  assert.equal(three.at, report.end + 5 * H, '2시간 뒤 정지 + 3시간');
  assert.equal(three.stopAt, report.end + 2 * H);
  assert.equal(three.kind, 'plant');
  assert.deepEqual(plain(three.boilers.map(item => [item.unit, item.state, item.planned, item.hours, item.mode])), [['unit1', 'stopped', true, 3, 'hot'], ['unit2', 'stopped', true, 3, 'hot']]);
  near(three.turbine.hp, 25 + 446 * 0.893, 1e-9, 'HP 3시간');
  near(three.turbine.ip, 25 + 410 * 0.952, 1e-9, 'IP 3시간');
  assert.equal(three.turbine.curve.key, 'N2');
  assert.equal(three.situation, 'hot');
  near(three.boilers[0].temp, 25 + 795 * 0.296, 1e-9, 'Bed 참고 = 자연 냉각 실적 모양');
  assert.equal(three.boilers[0].byTemp, 'cold', 'Bed 온도로는 Cold — 판단은 정지 시간');
  const five = at(5);
  assert.equal(five.turbine.curve.key, 'N3');
  assert.equal(five.situation, 'warm');
  assert.equal(five.limitedBy, 'turbine', '보일러 Hot(5시간) · 터빈 N3 Warm → 터빈 기준');
  const twelve = at(12);
  assert.equal(twelve.boilers[0].mode, 'warm');
  assert.equal(twelve.turbine.curve.key, 'N4');
  assert.equal(twelve.situation, 'warm');
  const late = at(46);
  assert.equal(late.boilers[0].mode, 'warm', '46시간 = 아직 8~48시간');
  assert.equal(late.turbine.curve.key, 'N5', 'IP 200℃ 아래(약 43시간)');
  assert.equal(late.situation, 'cold');
  assert.equal(late.limitedBy, 'turbine');
  const days = at(60);
  assert.equal(days.boilers[0].mode, 'cold');
  assert.equal(days.turbine.extrapolated, true);
  assert.equal(days.situation, 'cold');
});

test('restart forecast for one boiler: the turbine keeps running on the other boiler (Tie-in); stopping the last running boiler stops the turbine too', () => {
  const both = runningReport();
  const one = M.restartForecast(both, { stopIn: 0, after: 10, scope: 'unit1' });
  assert.equal(one.scope, 'unit1');
  assert.equal(one.kind, 'boiler');
  assert.equal(one.unit, 'unit1');
  assert.equal(one.situation, 'warm', '정지 10시간 = Warm');
  assert.equal(one.turbine.state, 'running');
  assert.equal(one.boilers[1].state, 'running');
  // #2가 이미 서 있으면 #1을 세우는 것 = Plant 정지
  const last = runningReport({ unit2Off: true });
  assert.equal(last.advice.kind, 'boiler');
  const plant = M.restartForecast(last, { stopIn: 1, after: 5, scope: 'unit1' });
  assert.equal(plant.kind, 'plant');
  assert.equal(plant.unit, 'unit1', '세운 호기를 다시 기동');
  assert.equal(plant.turbine.planned, true);
  assert.equal(plant.turbine.curve.key, 'N3');
  assert.equal(plant.boilers[1].planned, false, '#2는 그 정지 시각 그대로');
  near(plant.boilers[1].hours, 4 + 1 + 5, 1e-9, '#2 14:00 정지 → 18:00 + 1 + 5');
  assert.equal(plant.situation, 'warm');
  // 이미 정지한 호기를 고르면 그 정지 시각으로
  const again = M.restartForecast(last, { stopIn: 0, after: 4, scope: 'unit2' });
  assert.equal(again.boilers[1].planned, false);
  near(again.boilers[1].hours, 8, 1e-9);
  assert.equal(again.boilers[1].mode, 'warm');
});

test('start forecast N hours ahead: hour 0 equals the current judgement; boilers by stop hours, turbine by the planned-stop cooling shape', () => {
  const stop = '2026-12-24T02:00', now = '2026-12-24T08:00';
  const off = [...series('2026-12-23T20:00', '2026-12-24T01:59', () => 60), ...series(stop, now, () => 0)];
  const data = {
    B1: [...series('2026-12-23T20:00', '2026-12-24T01:59', () => 840), ...series(stop, now, cooling(780, 0.03))], HICUM04BLR1: off,
    B2: [...series('2026-12-23T20:00', '2026-12-24T01:59', () => 840), ...series(stop, now, cooling(700, 0.12))], HICUM04BLR2: off,
    'MKA10CE001-XE01_V2': [...series('2026-12-23T20:00', '2026-12-24T01:59', () => 150), ...series(stop, now, () => 0)],
    HPM: [...series('2026-12-23T20:00', '2026-12-24T01:59', () => 480), ...series(stop, now, hours => 25 + 455 * M.coolRatio('hp', hours))],
    IPM: [...series('2026-12-23T20:00', '2026-12-24T01:59', () => 440), ...series(stop, now, hours => 25 + 415 * M.coolRatio('ip', hours))]
  };
  const report = M.conditionReport(data, { wall: wall('2026-12-24T08:05'), tags: TAGS });
  const zero = M.startForecast(report, { hours: 0 });
  assert.equal(zero.at, report.end);
  assert.equal(zero.kind, report.advice.kind);
  assert.equal(zero.situation, report.advice.situation);
  assert.equal(zero.unit, report.advice.unit);
  const ahead = M.startForecast(report, { hours: 3 });
  near(ahead.boilers[0].hours, 9, 1e-9, '6시간째 + 3');
  assert.equal(ahead.boilers[0].mode, 'warm');
  near(ahead.turbine.hp, 25 + 455 * M.coolRatio('hp', 9), 2, '실적 모양을 따라 식은 값이면 그대로 이어짐(지금 값 = 최근 10분 평균이라 1℃ 안팎)');
  near(ahead.turbine.ip, 25 + 415 * M.coolRatio('ip', 9), 2);
  assert.equal(ahead.turbine.curve.key, 'N4');
  assert.equal(ahead.situation, 'warm');
  assert.equal(ahead.kind, 'plant');
  assert.equal(M.startForecast(report, { hours: 500 }).hours, M.CALC_MAX_HOURS, '7일까지');
  assert.equal(M.startForecast(report, { hours: -3 }).hours, 0);
  assert.equal(M.startForecast(report, { hours: 'abc' }).hours, 0);
  assert.equal(M.startForecast(M.conditionReport({}, { wall: wall(now), tags: TAGS }), { hours: 3 }).kind, 'nodata');
  assert.equal(M.restartForecast(null, { after: 3 }).kind, 'nodata');
  // 터빈이 데워지는 중(식는 중이 아님)이면 지금 값 그대로
  const warming = M.conditionReport({ ...data, IPM: [...series('2026-12-23T20:00', '2026-12-24T01:59', () => 300), ...series(stop, now, hours => 300 + hours * 5)] }, { wall: wall('2026-12-24T08:05'), tags: TAGS });
  near(M.turbineTempsAt(warming.turbine, 10).ip, warming.turbine.ip.value, 1e-9);
});

test('screen: [기동 조건 계산] two boxes (start N hours later · stop then restart), no company-PC request, phones see it too', () => {
  const view = read('efficiency/startup-condition.js'), css = read('efficiency/startup-shutdown.css');
  assert.match(view, /<section class="ssc-calc" data-ssc-calc aria-label="기동 조건 계산">/);
  assert.match(view, /<h6>몇 시간 뒤 기동하면<\/h6>/);
  assert.match(view, /<h6>정지했다가 다시 기동하면<\/h6>/);
  assert.match(view, /data-ssc-calc-hours aria-label="몇 시간 뒤 기동"/);
  assert.match(view, /<option value="plant">Plant 전체\(보일러 2대·터빈\)<\/option><option value="unit1">#1 보일러만<\/option><option value="unit2">#2 보일러만<\/option>/);
  assert.match(view, /<select data-ssc-calc-day aria-label="정지 날짜"><\/select><input type="number" inputmode="numeric" min="0" max="23" step="1" value="\$\{state\.calc\.hour\}" data-ssc-calc-hour aria-label="정지 시"><span>시에 정지하면<\/span>/, 'CONDITION_TIMELINE_V1: 몇 시간 뒤 → [날짜] [ ]시에 정지');
  assert.match(view, /data-ssc-calc-after aria-label="정지 후 몇 시간 뒤 기동"/);
  assert.match(view, /M\.startForecast\(report, \{ hours: calc\.hours \}\)/);
  assert.match(view, /M\.restartForecast\(base, \{ stopIn: Math\.max\(0, \(stopAt - base\.end\) \/ 3600000\), after: calc\.after, scope: calc\.scope \}\)/);
  assert.match(view, /renderAdvice\(\); renderCards\(\); renderCalc\(\); renderCharts\(\); renderTimeline\(\);/);
  assert.match(view, /pane\.querySelector\('\[data-ssc-calc\]'\)\.addEventListener\('input', event => \{/);
  const calc = view.slice(view.indexOf('/* ---------------- 기동 조건 계산(CONDITION_CALC_V1)'), view.indexOf('/* ---------------- 그래프'));
  assert.doesNotMatch(calc, /shared\.request|fetchNow|requestType/, '계산은 회사 PC 일 없음');
  assert.match(view, /const overallAt = at => M\.startForecast\(report, \{ hours: \(at - report\.end\) \/ 3600000 \}\)\.situation;/, '앞으로 바뀌는 판단도 계산 칸과 같은 판단');
  assert.match(view, /보일러는 Plant 정지 시간으로 판단합니다\(12-24 결정\)/);
  assert.match(view, /2024년 이후 정지 17번 모두 정지 1시간 안에 350℃ 아래로/);
  assert.match(view, /M\.turbineTempsAt\(t, change\.hours\)/);
  const part = css.slice(css.indexOf('CONDITION_CALC_V1'));
  assert.match(part, /\.ssc-calc-grid \{ display: grid; grid-template-columns: repeat\(2, minmax\(0, 1fr\)\); gap: 12px; \}/);
  assert.match(part, /@media screen and \(max-width: 1100px\) \{ \.ssc-calc-grid \{ grid-template-columns: minmax\(0, 1fr\); \} \}/);
  const phoneHide = css.slice(css.indexOf('START_CONDITION_V1')).match(/\.ssc :is\(([^)]*)\) \{ display: none !important; \}/)[1];
  assert.doesNotMatch(phoneHide, /calc/, '휴대폰도 계산 칸은 보임');
  for (const page of ['index.html', 'mobile-app/index.html']) {
    const html = read(page);
    assert.match(html, /\/efficiency\/startup-plan-model\.js\?v=20261225-v46/);
    assert.match(html, /\/efficiency\/startup-condition\.js\?v=20261224-v4"/);
    assert.match(html, /\/efficiency\/startup-shutdown\.css\?v=20261225-v65/);
  }
});
