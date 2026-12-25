// 효율팀 > 기동/정지 > CURVE > 기동 조건 > [기동 조건 계산] ② '[ ]시에 정지하면' 시간표(CONDITION_TIMELINE_V1, 12-25)
// 사용자 12-25 07:06 '[ ]시에 정지하면 모든 start-up 조건이 각 몇시간 뒤에 start-up 조건인지 알려주는것도'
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
const STEP = 5 / 60;
function series(from, to, value) {
  const out = [];
  for (let time = wall(from); time <= wall(to); time += 60000) out.push([time, value((time - wall(from)) / H)]);
  return out;
}
const TAGS = M.cleanConditionTags({ unit1: { bed: ['B1'] }, unit2: { bed: ['B2'] }, turbine: { hp: ['HPM'], ip: ['IPM'] } });
/* 12/24 18:00까지 값: 둘 다 운전(또는 #2만 14:00에 정지) · HP 480 · IP 440 */
function report({ unit2Off = false } = {}) {
  const from = '2026-12-24T12:00', to = '2026-12-24T18:00';
  return M.conditionReport({
    B1: series(from, to, () => 820), HICUM04BLR1: series(from, to, () => 90),
    B2: unit2Off ? [...series(from, '2026-12-24T13:59', () => 820), ...series('2026-12-24T14:00', to, hours => 25 + 300 * Math.exp(-0.06 * hours))] : series(from, to, () => 820),
    HICUM04BLR2: unit2Off ? [...series(from, '2026-12-24T13:59', () => 60), ...series('2026-12-24T14:00', to, () => 0)] : series(from, to, () => 90),
    'MKA10CE001-XE01_V2': series(from, to, () => 150), HPM: series(from, to, () => 480), IPM: series(from, to, () => 440)
  }, { wall: wall('2026-12-24T18:02'), tags: TAGS });
}

test('no saved values: assume full-load running (Bed 800 · HP 470 · IP 435) — plant stop gives Hot → Warm (HP 410) → Cold (IP 200) with every turbine curve', () => {
  const tl = M.stopTimeline(null, { stopAt: wall('2026-12-25T14:00'), scope: 'plant', wall: wall('2026-12-25T07:06') });
  assert.equal(tl.assumed, true);
  assert.equal(tl.stops, true);
  assert.equal(tl.kind, 'plant');
  assert.equal(tl.stopAt, wall('2026-12-25T14:00'));
  assert.equal(tl.past, false);
  assert.deepEqual(plain(tl.segments.map(segment => segment.situation)), ['hot', 'warm', 'cold']);
  const hp410 = M.coolHours('hp', (410 - 25) / (470 - 25)), ip200 = M.coolHours('ip', (200 - 25) / (435 - 25));
  assert.equal(tl.segments[0].from, 0);
  assert.ok(tl.segments[0].to >= hp410 && tl.segments[0].to < hp410 + STEP + 1e-9, `Warm부터 = HP 410℃에 닿는 시각(5분 간격) ${tl.segments[0].to} · ${hp410}`);
  assert.equal(tl.segments[1].reason, '터빈 HP 410℃ 아래');
  assert.deepEqual(plain(tl.segments[1].curves), ['N3', 'N4']);
  assert.ok(tl.segments[1].to >= ip200 && tl.segments[1].to < ip200 + STEP + 1e-9, `Cold부터 = IP 200℃(약 45시간) ${tl.segments[1].to} · ${ip200}`);
  assert.equal(tl.segments[2].reason, '터빈 IP 200℃ 아래');
  assert.equal(tl.segments[2].to, null, '마지막은 그 뒤 계속');
  assert.deepEqual(plain(tl.curves.map(item => item.key)), ['N1', 'N2', 'N3', 'N4', 'N5', 'N6']);
  assert.equal(tl.curves[0].from, 0);
  assert.match(tl.curves[1].reason, /HP 450℃ 아래/);
});

test('one boiler with the other running: the turbine keeps running (Tie-in), boiler stop hours decide — Hot until 8 h, Warm until 48 h, then Cold', () => {
  const tl = M.stopTimeline(null, { stopAt: wall('2026-12-25T14:00'), scope: 'unit2', wall: wall('2026-12-25T07:06') });
  assert.equal(tl.kind, 'boiler');
  assert.deepEqual(plain(tl.segments.map(segment => [segment.situation, segment.from, segment.to, segment.reason])),
    [['hot', 0, 8, ''], ['warm', 8, 48, '보일러 정지 8시간'], ['cold', 48, null, '보일러 정지 48시간']]);
  assert.deepEqual(plain(tl.curves), [], '터빈은 운전 중');
});

test('with saved values: stop counted from the entered time, already-stopped units are not stopped again, a time before the last value is treated as the last value time', () => {
  const both = report();
  const later = M.stopTimeline(both, { stopAt: both.end + 5 * H, scope: 'plant' });
  assert.equal(later.assumed, false);
  assert.equal(later.stopAt, both.end + 5 * H);
  assert.deepEqual(plain(later.segments.map(segment => segment.situation)), ['hot', 'warm', 'cold']);
  const hp410 = M.coolHours('hp', (410 - 25) / (480 - 25));
  assert.ok(later.segments[0].to >= hp410 && later.segments[0].to < hp410 + STEP + 1e-9, '지금 HP 480에서');
  const early = M.stopTimeline(both, { stopAt: both.end - 3 * H, scope: 'plant' });
  assert.equal(early.past, true);
  assert.equal(early.stopAt, both.end, '마지막 값 시각에 정지로');
  const one = report({ unit2Off: true });
  assert.equal(M.stopTimeline(one, { stopAt: one.end + H, scope: 'unit2' }).stops, false, '#2는 이미 정지');
  const last = M.stopTimeline(one, { stopAt: one.end + H, scope: 'unit1' });
  assert.equal(last.stops, true);
  assert.equal(last.kind, 'plant', '남은 보일러가 없어 터빈도 정지');
  assert.equal(last.segments[0].situation, 'hot');
});

test('screen: ② = [날짜] [ ]시에 정지하면 → 시간표(Hot·Warm·Cold 몇 시간부터 · 시각 · 까닭) + 정지 후 [ ]시간 뒤 기동하면, values missing → full-load assumption shown', () => {
  const view = read('efficiency/startup-condition.js'), css = read('efficiency/startup-shutdown.css');
  assert.match(view, /<select data-ssc-calc-day aria-label="정지 날짜"><\/select><input type="number" inputmode="numeric" min="0" max="23" step="1" value="\$\{state\.calc\.hour\}" data-ssc-calc-hour aria-label="정지 시"><span>시에 정지하면<\/span>/);
  assert.match(view, /<div class="ssc-calc-out" data-ssc-calc-out="timeline" aria-live="polite"><\/div>\s*<div class="ssc-calc-ask is-sub"><span>정지 후<\/span><input [^>]*data-ssc-calc-after[^>]*><span>시간 뒤 기동하면<\/span><\/div>/);
  assert.match(view, /calc: \{ hours: 6, scope: 'plant', \.\.\.nextHour\(\), after: 12 \}/, '기본 = 다음 정시');
  assert.match(view, /const timeline = M\.stopTimeline\(known \? report : null, \{ stopAt, scope: calc\.scope, wall \}\);/);
  assert.match(view, /const known = Boolean\(report\) && finite\(report\.end\), base = known \? report : M\.typicalReport\(wall\);/);
  assert.match(view, /저장된 값이 없어 보일러·터빈이 정격 운전 중\(Bed 800 · HP 470 · IP 435℃\)이라고 보고 계산했습니다/);
  assert.match(view, /`정지 직후 ~ \$\{hoursText\(seg\.to\)\}`/);
  assert.match(view, /`\$\{hoursText\(seg\.from\)\} 뒤부터`/);
  assert.match(view, /const picked = state\.calc\.after >= seg\.from && \(seg\.to === null \|\| state\.calc\.after < seg\.to\);/, '정지 후 n시간 뒤 기동이 들어가는 줄 표시');
  assert.match(view, /names = \['오늘', '내일', '모레'\]/);
  const calc = view.slice(view.indexOf('/* ---------------- 기동 조건 계산(CONDITION_CALC_V1)'), view.indexOf('/* ---------------- 그래프'));
  assert.doesNotMatch(calc, /shared\.request|fetchNow|requestType/, '계산은 회사 PC 일 없음');
  const part = css.slice(css.indexOf('CONDITION_TIMELINE_V1'));
  assert.match(part, /\.ssc-calc-table\.is-timeline tr\.is-picked :is\(th, td\) \{ background: #eff6ff; \}/);
  assert.match(part, /\.ssc-calc-note\.is-assumed \{/);
  for (const page of ['index.html', 'mobile-app/index.html']) {
    const html = read(page);
    assert.match(html, /\/efficiency\/startup-plan-model\.js\?v=20261225-v46/);
    assert.match(html, /\/efficiency\/startup-condition\.js\?v=20261224-v4"/);
    assert.match(html, /\/efficiency\/startup-shutdown\.css\?v=20261225-v65/);
  }
});
