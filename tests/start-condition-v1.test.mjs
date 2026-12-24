// 효율팀 > 기동/정지 > CURVE > 기동 조건(START_CONDITION_V1, 12-24): 보일러·터빈 Start-up 판단, 식는 추세로 바뀌는 시각, 화면 연결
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
const plain = value => JSON.parse(JSON.stringify(value));
const wall = text => Date.parse(text + ':00Z'); // 벽시계(KST 글자 그대로)
const H = 3600000;
/* 1분 값 [시각, 값]: from ~ to, value(t시간) */
function series(from, to, value) {
  const out = [];
  for (let time = wall(from); time <= wall(to); time += 60000) out.push([time, value((time - wall(from)) / H)]);
  return out;
}
const cooling = (start, k, ambient = 25) => hours => ambient + (start - ambient) * Math.exp(-k * hours);

test('boiler and turbine start modes follow the boiler manual Rev.3 and the CTO (slowest of HP and IP)', () => {
  assert.deepEqual([M.boilerMode(651), M.boilerMode(650), M.boilerMode(350), M.boilerMode(349.9), M.boilerMode(null)], ['hot', 'warm', 'warm', 'cold', '']);
  assert.deepEqual([M.boilerModeByHours(7.9), M.boilerModeByHours(8), M.boilerModeByHours(48), M.boilerModeByHours(48.1)], ['hot', 'warm', 'warm', 'cold']);
  const curve = (hp, ip) => M.turbineCurve(hp, ip)?.key;
  assert.equal(curve(460, 410), 'N1');
  assert.equal(curve(460, 395), 'N2', 'IP가 400℃ 아래면 N1이 아님');
  assert.equal(curve(420, 390), 'N2');
  assert.equal(curve(420, 370), 'N3', 'IP 380℃ 아래 → 더 느린 N3');
  assert.equal(curve(400, 390), 'N3');
  assert.equal(curve(300, 390), 'N4');
  assert.equal(curve(390, 300), 'N4', 'IP 310℃ 아래');
  assert.equal(curve(150, 390), 'N5');
  assert.equal(curve(170, 190), 'N5', 'IP 200℃ 아래');
  assert.equal(curve(120, 300), 'N6');
  assert.equal(curve(300, null), 'N4', '없는 쪽은 판단에서 뺌');
  assert.equal(M.turbineCurve(null, null), null);
  assert.deepEqual(plain(['N6', 'N5', 'N4', 'N3', 'N2', 'N1'].map(key => M.TURBINE_CURVES.find(item => item.key === key).mode)), ['cold', 'cold', 'warm', 'warm', 'hot', 'hot']);
  assert.deepEqual(plain(['N6', 'N5', 'N4', 'N3', 'N2', 'N1'].map(key => M.TURBINE_CURVES.find(item => item.key === key).full)), [180, 170, 130, 82, 40, 25], '38 기동 지침서 100% 부하 시간');
  assert.equal(M.slowerMode('hot', 'warm'), 'warm');
  assert.equal(M.slowerMode('cold', 'hot'), 'cold');
  assert.equal(M.slowerMode('', 'warm'), 'warm');
});

test('run state finds the stop minute; cooling fit recovers the time constant and predicts threshold times', () => {
  const master = [...series('2026-12-22T00:00', '2026-12-22T01:14', () => 20), ...series('2026-12-22T01:15', '2026-12-22T06:00', () => 0)];
  const run = M.runState(master, 1);
  assert.equal(run.running, false);
  assert.equal(run.stoppedAt, wall('2026-12-22T01:15'));
  assert.equal(M.runState(series('2026-12-22T00:00', '2026-12-22T02:00', () => 50), 1).running, true);
  const off = M.runState(series('2026-12-22T00:00', '2026-12-22T02:00', () => 0), 1);
  assert.equal(off.running, false);
  assert.equal(off.stoppedAt, null, '기간 내내 꺼져 있으면 정지 시각 모름');
  assert.equal(M.runState([], 1).known, false);
  // 지수 냉각 k = 0.1/h, 700℃에서 시작
  const temp = series('2026-12-22T01:15', '2026-12-22T06:00', cooling(700, 0.1));
  const end = wall('2026-12-22T06:00');
  const fit = M.coolingFit(temp, { end, from: wall('2026-12-22T01:45') });
  assert.equal(fit.ok, true);
  assert.ok(Math.abs(fit.k - 0.1) < 0.002, `k ${fit.k}`);
  assert.ok(fit.r2 > 0.999);
  assert.ok(fit.rate < -30 && fit.rate > -60);
  const expected = Math.log((fit.current - 25) / (350 - 25)) / fit.k;
  assert.ok(Math.abs(M.fitHoursTo(fit, 350) - expected) < 1e-9);
  assert.equal(M.fitHoursTo(fit, 900), 0, '이미 낮음');
  assert.equal(M.fitHoursTo(fit, 20), null, '주변 온도 아래는 닿지 않음');
  assert.ok(Math.abs(M.fitTempAt(fit, 0) - fit.current) < 1e-9);
  // 식는 중이 아니면 예측 없음
  const flat = M.coolingFit(series('2026-12-22T00:00', '2026-12-22T03:00', () => 420), { end: wall('2026-12-22T03:00') });
  assert.equal(flat.ok, false);
  assert.equal(flat.reason, '식는 중이 아님');
  assert.equal(M.coolingFit(series('2026-12-22T00:00', '2026-12-22T03:00', hours => 300 + hours * 40), { end: wall('2026-12-22T03:00') }).ok, false, '오르는 중');
  // 정지 직후 30분(정지 뒤 시간의 1/3까지)은 뺀다
  assert.equal(M.fitFrom(wall('2026-12-22T01:00'), wall('2026-12-22T05:00')), wall('2026-12-22T01:30'));
  assert.equal(M.fitFrom(wall('2026-12-22T01:00'), wall('2026-12-22T01:30')), wall('2026-12-22T01:10'));
  assert.equal(M.fitFrom(null, wall('2026-12-22T01:30')), null);
});

const TAGS = M.cleanConditionTags({ unit1: { bed: ['B1'] }, unit2: { bed: ['B2'] }, turbine: { hp: ['HPM'], ip: ['IPM'] } });

test('report: one boiler stopped while the turbine runs → restart that boiler (Tie-in); mode by stop hours 8·48 (CONDITION_CALC_V1), Bed crossing only as reference', () => {
  const data = {
    B1: series('2026-12-22T00:00', '2026-12-22T06:00', () => 845), HICUM04BLR1: series('2026-12-22T00:00', '2026-12-22T06:00', () => 92),
    B2: [...series('2026-12-22T00:00', '2026-12-22T01:14', () => 830), ...series('2026-12-22T01:15', '2026-12-22T06:00', cooling(700, 0.12))],
    HICUM04BLR2: [...series('2026-12-22T00:00', '2026-12-22T01:14', () => 15), ...series('2026-12-22T01:15', '2026-12-22T06:00', () => 0)],
    'MKA10CE001-XE01_V2': series('2026-12-22T00:00', '2026-12-22T06:00', () => 66),
    HPM: series('2026-12-22T00:00', '2026-12-22T06:00', () => 520), IPM: series('2026-12-22T00:00', '2026-12-22T06:00', () => 500)
  };
  const report = M.conditionReport(data, { wall: wall('2026-12-22T06:05'), tags: TAGS });
  const [b1, b2] = report.boilers;
  assert.equal(b1.run.running, true);
  assert.equal(b1.changes.length, 0, '운전 중인 보일러는 예측 없음');
  assert.equal(b2.source, 'bed');
  assert.equal(b2.run.stoppedAt, wall('2026-12-22T01:15'));
  assert.ok(Math.abs(b2.stoppedHours - 4.75) < 1e-9);
  assert.equal(b2.basis, 'hours', '12-24 사용자 결정: 보일러는 정지 시간으로');
  assert.equal(b2.mode, 'hot', '정지 4.75시간 = 8시간 안 = Hot');
  assert.equal(b2.byHours, 'hot');
  assert.equal(b2.byTemp, 'warm', 'Bed 약 400℃ = 온도로는 Warm(참고)');
  assert.deepEqual(plain(b2.changes.map(change => [change.label, change.from.key, change.to.key])), [['정지 8시간', 'hot', 'warm'], ['정지 48시간', 'warm', 'cold']]);
  assert.equal(b2.changes[0].at, wall('2026-12-22T09:15'));
  assert.equal(b2.tempChanges.length, 1, '온도가 350℃ 아래로 가는 시각은 참고');
  assert.equal(b2.tempChanges[0].to.key, 'cold');
  // 온도(참고) 예측 = 자연 냉각 실적 모양(정지 4.75시간째 값에서 r(4.75 + Δ)/r(4.75)) — 350℃에 닿는 시각
  const at350 = M.coolHours('bed', (350 - 25) / (b2.value - 25) * M.coolRatio('bed', 4.75)) - 4.75;
  assert.ok(Math.abs(b2.tempChanges[0].hours - at350) <= 5 / 60 + 1e-9, `예상 ${b2.tempChanges[0].hours} · ${at350}`);
  assert.match(b2.tempChanges[0].label, /Bed 350℃ 아래/);
  assert.ok(b2.projection.length > 2);
  assert.equal(report.end, wall('2026-12-22T06:00'), '계산 기준 = 마지막 값 시각');
  assert.equal(report.turbine.run.running, true);
  assert.equal(report.turbine.changes.length, 0, '운전 중인 터빈은 예측 없음');
  assert.deepEqual(plain(report.advice), { kind: 'boiler', situation: 'hot', unit: 'unit2', boiler: 'hot', turbine: '' });
});

test('report: plant stopped → Lead = latest stop then hottest boiler, turbine curve timeline (N2 → N3 → N4 …) from the planned-stop cooling shape, slower side decides', () => {
  const stop = '2026-12-24T02:00', now = '2026-12-24T08:00';
  const off = from => [...series('2026-12-23T20:00', '2026-12-24T01:59', () => 60), ...series(from, now, () => 0)];
  const data = {
    B1: [...series('2026-12-23T20:00', '2026-12-24T01:59', () => 840), ...series(stop, now, cooling(780, 0.03))], HICUM04BLR1: off(stop),
    B2: [...series('2026-12-23T20:00', '2026-12-24T01:59', () => 840), ...series(stop, now, cooling(700, 0.12))], HICUM04BLR2: off(stop),
    'MKA10CE001-XE01_V2': [...series('2026-12-23T20:00', '2026-12-24T01:59', () => 150), ...series(stop, now, () => 0)],
    HPM: [...series('2026-12-23T20:00', '2026-12-24T01:59', () => 520), ...series(stop, now, cooling(520, 0.0127))],
    IPM: [...series('2026-12-23T20:00', '2026-12-24T01:59', () => 500), ...series(stop, now, cooling(500, 0.0127))]
  };
  const report = M.conditionReport(data, { wall: wall('2026-12-24T08:05'), tags: TAGS });
  const turbine = report.turbine;
  assert.equal(turbine.run.running, false);
  assert.equal(turbine.run.stoppedAt, wall(stop));
  assert.equal(turbine.curve.key, 'N1', `HP ${turbine.hp.value} IP ${turbine.ip.value}`);
  const keys = turbine.changes.map(change => change.to.key);
  assert.deepEqual(plain(keys), ['N2', 'N3', 'N4', 'N5', 'N6'], keys.join(','));
  assert.ok(turbine.changes.every((change, index) => index === 0 || change.at > turbine.changes[index - 1].at));
  assert.match(turbine.changes[0].label, /HP 450℃ 아래/, 'HP가 먼저 450℃ 아래로');
  // 터빈 예측 = 과거 계획정비 식는 모양(정지 6시간째 값에서 r(6 + Δ)/r(6)) — HP 410℃에 닿는 시각
  assert.equal(turbine.basis, 'stop');
  const hpAt410 = M.coolHours('hp', (410 - 25) / (turbine.hp.value - 25) * M.coolRatio('hp', 6)) - 6;
  assert.ok(Math.abs(turbine.changes[1].hours - hpAt410) <= 5 / 60 + 1e-9, `N3 = HP 410℃에 닿는 시각 ${turbine.changes[1].hours} · ${hpAt410}`);
  assert.equal(turbine.changes[1].to.mode, 'warm');
  assert.ok(turbine.projection.hp.length > 2 && turbine.projection.ip.length > 2);
  assert.ok(Math.abs(turbine.projection.hp[4][1] - M.coolAhead('hp', { value: turbine.hp.value, hours: 6, ahead: 1 }).value) < 1e-9, '점선 = 같은 예측');
  // 두 보일러가 같은 시각에 섬 → 정지 시간이 같아 더 뜨거운 #1이 Lead. 보일러 Hot(6시간) · 터빈 N1 Hot → Plant Hot
  const advice = report.advice;
  assert.equal(advice.kind, 'plant');
  assert.equal(advice.unit, 'unit1');
  assert.equal(advice.boiler, 'hot');
  assert.equal(advice.curve, 'N1');
  assert.equal(advice.situation, 'hot');
  // 터빈이 더 차가우면 터빈 기준
  const cold = { ...data, HPM: data.HPM.map(([time, value]) => [time, value - 300]), IPM: data.IPM.map(([time, value]) => [time, value - 300]) };
  const limited = M.conditionReport(cold, { wall: wall('2026-12-24T08:05'), tags: TAGS }).advice;
  assert.equal(limited.situation, 'cold');
  assert.equal(limited.limitedBy, 'turbine');
  // 값이 없으면 nodata, 모두 운전 중이면 running
  assert.equal(M.conditionReport({}, { wall: wall(now), tags: TAGS }).advice.kind, 'nodata');
  const running = M.conditionReport({ B1: data.B1, B2: data.B2, HICUM04BLR1: series(stop, now, () => 90), HICUM04BLR2: series(stop, now, () => 90) }, { wall: wall(now), tags: TAGS });
  assert.equal(running.advice.kind, 'running');
});

test('default TAGs = user DCS tags (Combustor Bottom, Casing HPT/IPT); without Bed values the boiler uses the Cyclone outlet average; TAG settings are validated', () => {
  const defaults = M.cleanConditionTags({});
  assert.deepEqual(plain(defaults.unit1.bed), ['104HHC10CT901XQ01'], 'UNIT1 COMBUSTOR BOTTOM TEMP');
  assert.deepEqual(plain(defaults.unit2.bed), ['204HHC10CT901XQ01'], 'UNIT2 COMBUSTOR BOTTOM TEMP');
  assert.deepEqual(plain(defaults.turbine.hp), ['MAA10CT045-XE01_V2'], 'Temperature Casing HPT');
  assert.deepEqual(plain(defaults.turbine.ip), ['MAB10CT045-XE01_V2'], 'Temperature Casing IPT');
  assert.deepEqual(plain(defaults.unit2.cyclone), ['204HNA60CT901XQ01', '204HNA10CT901XQ01']);
  assert.deepEqual(plain(defaults.turbine.power), ['MKA10CE001-XE01_V2']);
  assert.equal(M.conditionTagList(defaults).length, 11, '한 번에 읽는 TAG 16개 안');
  const tags = M.cleanConditionTags({ unit2: { bed: [] } });
  assert.deepEqual(plain(tags.unit2.bed), [], '비우면 안 읽음');
  const data = {
    '204HNA60CT901XQ01': series('2026-12-22T01:00', '2026-12-22T04:00', hours => 600 - hours * 10),
    '204HNA10CT901XQ01': series('2026-12-22T01:00', '2026-12-22T04:00', hours => 580 - hours * 10),
    HICUM04BLR2: series('2026-12-22T01:00', '2026-12-22T04:00', () => 0)
  };
  const boiler = M.conditionReport(data, { wall: wall('2026-12-22T04:00'), tags }).boilers[1];
  assert.equal(boiler.source, 'cyclone');
  assert.ok(Math.abs(boiler.value - 560) < 1, `평균 ${boiler.value}`);
  assert.equal(M.conditionReport(data, { wall: wall('2026-12-22T04:00'), tags: defaults }).boilers[1].source, 'cyclone', 'Bed TAG가 있어도 값이 없으면 Cyclone으로');
  assert.equal(M.cleanConditionTags({ turbine: { hp: ['bad tag!'] } }), null);
  assert.equal(M.cleanConditionTags({ turbine: { hp: ['a1', 'b2', 'c3', 'd4', 'e5'] } }), null, '칸마다 4개');
  assert.deepEqual(plain(M.cleanConditionTags({ turbine: { hp: ['maa10ct045xq01', 'MAA10CT045XQ01'] } }).turbine.hp), ['MAA10CT045XQ01'], '대문자·중복 정리');
  assert.deepEqual(plain(M.cleanConditionTags({ unit1: { cyclone: [] } }).unit1.cyclone), [], '비울 수 있음');
});

test('screen: [기동 조건] tab, DataPARC request reuse, plan hand-off to the situation picker, phones view only', () => {
  const view = read('efficiency/startup-condition.js'), main = read('efficiency/startup-shutdown.js'), css = read('efficiency/startup-shutdown.css');
  assert.match(main, /data-ssp-top="condition"/);
  assert.match(main, /<section data-ssp-pane="condition" data-ssc-root hidden><\/section>/);
  assert.match(main, /state\.top = \['shutdown', 'condition'\]\.includes\(top\) \? top : 'startup';/);
  assert.match(main, /root\.GSStartupShutdown\.openStartupSituation = \(\{ unit, hint, returnFocus \} = \{\}\) => \{/);
  assert.match(view, /requestType: 'startup_actual_minute', targetDate: date, tags, stepTags: \[\], forceRefresh: false/, '실제 값과 같은 요청(Agent 그대로)');
  assert.match(view, /action: 'startup_actual', dates: dates\.join\(','\), tags: tags\.join\(','\)/);
  assert.match(view, /M\.conditionReport\(state\.data, \{ wall: M\.nowWall\(\), tags: state\.tags \}\)/);
  assert.match(view, /root\.GSStartupShutdown\.openStartupSituation\(\{ unit: advice\.unit/);
  assert.match(view, /localStorage\?\.setItem\(TAG_KEY/);
  const phone = css.slice(css.indexOf('START_CONDITION_V1'));
  assert.match(phone, /\.ssc :is\(\[data-ssc-fetch\], \[data-ssc-settings\], \[data-ssc-plan\], \.ssc-settings\) \{ display: none !important; \}/);
  for (const page of ['index.html', 'mobile-app/index.html']) {
    const html = read(page);
    assert.match(html, /\/efficiency\/startup-condition\.js\?v=20261224-v3/);
    assert.ok(html.indexOf('/efficiency/shutdown-plan.js') < html.indexOf('/efficiency/startup-condition.js'), 'loads after the other CURVE files');
  }
});
