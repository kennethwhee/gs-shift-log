// 효율팀 > 기동/정지 > 새 기동 계획 창 — 지금 조건으로 골라 두기 + 확인 단계(START_PICK_V1, 12-24)
// 사용자 12-24 12:12 '현재 기준에서의 조건을 보고 자동으로 스타트업이 선택이 되고 재차 확인하며 만드는 것이 좋을 것 같아'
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
const wall = text => Date.parse(text + ':00Z');
const H = 3600000;
function series(from, to, value) {
  const out = [];
  for (let time = wall(from); time <= wall(to); time += 60000) out.push([time, value((time - wall(from)) / H)]);
  return out;
}
const cooling = (start, k, ambient = 25) => hours => ambient + (start - ambient) * Math.exp(-k * hours);
const TAGS = M.cleanConditionTags({ unit1: { bed: ['B1'] }, unit2: { bed: ['B2'] }, turbine: { hp: ['HPM'], ip: ['IPM'] } });

test('startReason explains the pick: stop-hour band (temperature only when the stop time is unknown), turbine curve when the plant is stopped', () => {
  assert.equal(M.startReason({ kind: 'boiler', situation: 'hot', boilerMode: 'hot', basis: 'hours', source: 'cyclone', hours: 3.8 }), '정지 8시간 이내');
  assert.equal(M.startReason({ kind: 'boiler', situation: 'cold', boilerMode: 'cold', basis: 'hours', source: 'bed', hours: 60 }), '정지 48시간 넘음');
  assert.equal(M.startReason({ kind: 'plant', situation: 'warm', boilerMode: 'hot', basis: 'hours', source: 'bed', hours: 2, curve: 'N4', turbineMode: 'warm', limitedBy: 'turbine' }),
    '정지 8시간 이내 · 터빈 N4 Warm Start → 느린 터빈 기준');
  assert.equal(M.startReason({ kind: 'plant', situation: 'warm', boilerMode: 'warm', basis: 'hours', source: 'bed', hours: 20, curve: 'N1', turbineMode: 'hot', limitedBy: '' }), '정지 8~48시간 · 터빈 N1 Hot Start');
  assert.equal(M.startReason({ kind: 'plant', situation: 'hot', boilerMode: 'hot', basis: 'hours', source: 'bed', hours: 3, curve: '', turbineMode: '' }), '정지 8시간 이내 · 터빈 메탈 온도 없음');
  assert.equal(M.startReason({ kind: 'boiler', situation: 'cold', boilerMode: 'cold', basis: 'temp', source: 'cyclone', hours: null }), '정지 시각 모름 · Cyclone 출구 350℃ 미만', '정지 시각을 모르면 온도로');
  assert.equal(M.startReason({ kind: 'novalue', situation: 'warm', hours: 20 }), '온도 값 없음 · 정지 8~48시간');
  assert.equal(M.startReason({ kind: 'running', situation: '' }), '');
  assert.equal(M.startReason(null), '');
});

test('unitStartCondition: per-unit start condition from the condition report (running / stopped / plant / no temperature)', () => {
  const data = {
    B1: series('2026-12-22T00:00', '2026-12-22T06:00', () => 845), HICUM04BLR1: series('2026-12-22T00:00', '2026-12-22T06:00', () => 92),
    B2: [...series('2026-12-22T00:00', '2026-12-22T01:14', () => 830), ...series('2026-12-22T01:15', '2026-12-22T06:00', cooling(700, 0.12))],
    HICUM04BLR2: [...series('2026-12-22T00:00', '2026-12-22T01:14', () => 15), ...series('2026-12-22T01:15', '2026-12-22T06:00', () => 0)],
    'MKA10CE001-XE01_V2': series('2026-12-22T00:00', '2026-12-22T06:00', () => 66),
    HPM: series('2026-12-22T00:00', '2026-12-22T06:00', () => 520), IPM: series('2026-12-22T00:00', '2026-12-22T06:00', () => 500)
  };
  const report = M.conditionReport(data, { wall: wall('2026-12-22T06:05'), tags: TAGS });
  const one = M.unitStartCondition(report, 'unit1'), two = M.unitStartCondition(report, 'unit2');
  assert.equal(one.kind, 'running');
  assert.equal(one.situation, '');
  assert.equal(two.kind, 'boiler', '터빈 운전 중 → 보일러 기동 뒤 Tie-in');
  assert.equal(two.situation, 'hot', '정지 4.75시간 → Hot(정지 시간 기준, Bed 온도는 참고)');
  assert.equal(two.basis, 'hours');
  assert.equal(two.source, 'bed');
  assert.ok(Math.abs(two.hours - 4.75) < 1e-9);
  assert.equal(two.turbineKnown, true);
  assert.equal(two.curve, '', '터빈이 돌면 터빈 커브는 안 봄');
  assert.equal(report.advice.unit, 'unit2', '창을 열면 이 호기로 맞춤');
  assert.equal(M.unitStartCondition(null, 'unit2').kind, 'nodata');
  assert.equal(M.unitStartCondition(M.conditionReport({}, { wall: wall('2026-12-22T06:05'), tags: TAGS }), 'unit1').kind, 'nodata');

  // Plant 정지: 보일러 Hot · 터빈 차가움(N4) → Warm, 터빈 기준
  const stop = '2026-12-24T02:00', now = '2026-12-24T08:00';
  const off = [...series('2026-12-23T20:00', '2026-12-24T01:59', () => 60), ...series(stop, now, () => 0)];
  const plantData = {
    B1: [...series('2026-12-23T20:00', '2026-12-24T01:59', () => 840), ...series(stop, now, cooling(780, 0.03))], HICUM04BLR1: off,
    B2: [...series('2026-12-23T20:00', '2026-12-24T01:59', () => 840), ...series(stop, now, cooling(700, 0.12))], HICUM04BLR2: off,
    'MKA10CE001-XE01_V2': [...series('2026-12-23T20:00', '2026-12-24T01:59', () => 150), ...series(stop, now, () => 0)],
    HPM: [...series('2026-12-23T20:00', '2026-12-24T01:59', () => 340), ...series(stop, now, cooling(340, 0.0127))],
    IPM: [...series('2026-12-23T20:00', '2026-12-24T01:59', () => 300), ...series(stop, now, cooling(300, 0.0127))]
  };
  const plant = M.conditionReport(plantData, { wall: wall('2026-12-24T08:05'), tags: TAGS });
  const lead = M.unitStartCondition(plant, 'unit1');
  assert.equal(lead.kind, 'plant');
  assert.equal(lead.boilerMode, 'hot');
  assert.equal(lead.curve, 'N4');
  assert.equal(lead.turbineMode, 'warm');
  assert.equal(lead.situation, 'warm');
  assert.equal(lead.limitedBy, 'turbine');
  assert.equal(M.startReason(lead), '정지 8시간 이내 · 터빈 N4 Warm Start → 느린 터빈 기준');
  assert.equal(M.unitStartCondition(plant, 'unit2').situation, 'warm', '#2 보일러도 Hot(정지 6시간) · 터빈 Warm → Warm');

  // 정지했지만 온도 값 없음 → 정지 시간(마지막 Master 값까지)으로만
  const noTemp = M.conditionReport({ HICUM04BLR2: data.HICUM04BLR2 }, { wall: wall('2026-12-22T06:05'), tags: TAGS });
  const missing = M.unitStartCondition(noTemp, 'unit2');
  assert.equal(missing.kind, 'novalue');
  assert.ok(Math.abs(missing.hours - 4.75) < 1e-9, `정지 01:15 → 마지막 Master 값 06:00 = ${missing.hours}`);
  assert.equal(missing.situation, 'hot', '정지 8시간 안');
  assert.equal(missing.temp, null);
  const coldOnly = M.conditionReport({ B2: series('2026-12-22T00:00', '2026-12-22T06:00', () => 20), HICUM04BLR2: data.HICUM04BLR2 }, { wall: wall('2026-12-22T06:05'), tags: TAGS });
  assert.equal(M.unitStartCondition(coldOnly, 'unit2').situation, 'hot', '정지 시간 기준 — 온도가 낮아도 8시간 안이면 Hot(온도는 참고)');
});

test('screen: the start dialog preselects from the condition tab judgement and asks again before creating', () => {
  const view = read('efficiency/startup-shutdown.js');
  const cond = read('efficiency/startup-condition.js');
  const css = read('efficiency/startup-shutdown.css');
  // 조건 탭이 내주는 판단(저장된 값만 GET, 회사 PC 일은 fetch()만)
  assert.match(cond, /root\.GSStartupCondition = Object\.freeze\(\{\s*async latest\(\{ maxAgeMs = 120000 \} = \{\}\) \{/);
  assert.match(cond, /if \(!state\.job && \(!state\.data \|\| Date\.now\(\) - loadedAt > maxAgeMs\)\) await loadSaved\(\);/);
  assert.match(cond, /fetch: options => fetchNow\(options\),/); // QUICK_NOW_V1(12-29): 창은 { quick: true }
  assert.match(cond, /new root\.CustomEvent\('gs-startup-condition-change', \{ detail: snapshot\(\) \}\)/);
  assert.match(cond, /function note\(text, kind = ''\) \{ state\.note = text \|\| ''; state\.kind = kind; paintStatus\(\); changed\(\); \}/);
  // 창: 기동만, 미리 고른 것(긴급정비 등)이 없을 때 지금 조건으로
  assert.match(view, /const C = shutdown \? null : root\.GSStartupCondition;/);
  assert.match(view, /else if \(C\?\.latest\) \{ \/\/ 지금 조건으로 골라 두기\(START_PICK_V1\)/);
  assert.match(view, /current = report \? M\.unitStartCondition\(report, \$\('unit'\)\.value\) : null;/);
  assert.match(view, /reco = current\?\.situation && M\.situationOf\('startup', current\.situation\) \? current\.situation : '';/);
  assert.doesNotMatch(view, /data-situ-hours|data-situ-temp|M\.recommendStart\(/, '손으로 넣던 조건 칸은 뺌(12:33 사용자)');
  // 추천·까닭은 [지금 조건으로] 칸에(NOW_CARD_V1 12-29: 맨 위 지금 조건 줄 대신) — 까닭(startReason)은 칸에 마우스를 올리면
  assert.match(view, /text\.innerHTML = recoItem \? `\$\{escape\(what\)\} → <b class="ssp-situ-nowreco is-\$\{recoItem\.key\}">\$\{escape\(recoItem\.name\)\}<\/b>`/);
  assert.match(view, /tile\.title = \[String\(conditionHtml\(current, report, \{ mark: false \}\)\)\.replace\(\/<\[\^>\]\+>\/g, ''\), M\.startReason\(current\), NOW_TITLE\]/);
  assert.match(view, /if \(first && !unitTouched && \(advice\?\.kind === 'boiler' \|\| advice\?\.kind === 'plant'\) && advice\.unit && \$\('unit'\)\.value !== advice\.unit\) \{/, '처음 한 번만 정지한 보일러로');
  assert.match(view, /if \(fresh\) applyUnitCondition\(\); else paintNow\(\);/);
  assert.match(view, /if \(!shutdown\) form\.querySelector\('\.ssp-situ-pick'\)\?\.classList\.replace\('has-now', 'no-now'\);/, '판단 모듈이 없으면 [지금 조건으로] 칸 숨김');
  assert.match(view, /onClose: \(\) => root\.removeEventListener\('gs-startup-condition-change', onConditionChange\)/);
  // 확인 단계
  assert.match(view, /\$\{shutdown \? '만들기' : '다음 →'\}<\/button>/);
  assert.match(view, /\$\('create'\)\.textContent = busy \? '만드는 중…' : shutdown \? '만들기' : confirming \? '이대로 만들기' : '다음 →';/);
  assert.match(view, /form\.addEventListener\('submit', event => \{ event\.preventDefault\(\); if \(shutdown \|\| confirming\) void create\(\); else enterConfirm\(\); \}\);/);
  assert.match(view, /if \(shutdown\) void create\(\); else enterConfirm\(\);/, '두 번 눌러도 기동은 확인 단계로');
  assert.match(view, /onEscape: \(\) => \{ if \(!confirming\) return false; backToPick\(\); return true; \}/, 'Esc = 고르기로');
  assert.match(view, /const onKey = event => \{ if \(event\.key === 'Escape'\) \{ event\.preventDefault\(\); event\.stopPropagation\(\); if \(!onEscape\?\.\(\)\) close\(\); \} \};/);
  assert.match(view, /const verdict = !recoItem \|\| !item \? 'none' : item\.key === recoItem\.key \? 'ok' : 'warn';/);
  assert.match(view, /data-situ-follow>추천대로 \$\{escape\(recoItem\.name\)\}로 바꾸기<\/button>/);
  assert.match(view, /<section class="ssp-situ-confirm" data-situ-confirm hidden aria-label="만들기 전 확인"><\/section>/);
  assert.match(view, /if \(event\.target\.closest\('\[data-situ-refresh\]'\)\) \{ event\.preventDefault\(\); void C\?\.fetch\?\.\(\{ quick: true \}\); return; \}/);
  const part = css.slice(css.indexOf('START_PICK_V1'));
  assert.match(part, /\.ssp-situ-box\.is-confirm \.ssp-situ-rows \{ display: none; \}/, '확인 단계에서는 고르는 줄(지금 조건·상황·기준·다른 방법·호기·0시)을 모두 숨김');
  assert.match(part, /\.ssp-situ-check\.is-warn \{/);
  for (const page of ['index.html', 'mobile-app/index.html']) {
    const html = read(page);
    assert.match(html, /\/efficiency\/startup-plan-model\.js\?v=20261225-v49/);
    assert.match(html, /\/efficiency\/startup-shutdown\.js\?v=20261229-v69/);
    assert.match(html, /\/efficiency\/startup-shutdown\.css\?v=20261229-v69/);
    assert.match(html, /\/efficiency\/startup-condition\.js\?v=20261229-v5/);
  }
});
