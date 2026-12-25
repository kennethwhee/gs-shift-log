// 효율팀 > 기동/정지 > 실적 표준(HISTORY_V1, 12-24) — 2024년 이후 실적(DataPARC 1분 값)으로 만든 기동·정지 기본 양식
// 사용자 12-24 13:04 '기동 및 정지 커브는 24년부터 진행한 실적을 확인하여 기본 양식을 만들어 주면 돼 / 내가 준 태그번호로 확인해 보면 알 수 있을 거야'
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { normalizePlan, normalizeShutdownPlan } from '../functions/api/startup-plans.js';

const root = new URL('../', import.meta.url);
const read = path => fs.readFileSync(new URL(path, root), 'utf8');
const context = { console };
context.globalThis = context;
vm.createContext(context);
vm.runInContext(read('efficiency/startup-plan-model.js'), context);
const M = context.GSStartupPlanModel;
const plain = value => JSON.parse(JSON.stringify(value));
const KEYS = ['cold', 'warm', 'hot', 'emergency', 'planned', 'standby'];

test('history standards: six situations, values line up with the hours, milestones inside the hours', () => {
  assert.deepEqual(Object.keys(M.HISTORY_STANDARDS), KEYS);
  for (const key of KEYS) {
    const spec = M.HISTORY_STANDARDS[key];
    const startup = spec.kind === 'startup';
    assert.equal(spec.kind, ['cold', 'warm', 'hot'].includes(key) ? 'startup' : 'shutdown', key);
    assert.equal(spec.situation, key);
    assert.equal(spec.name, '실적 표준');
    assert.ok(spec.detail.length > 10 && spec.detail.length <= 90, `${key} detail`);
    assert.ok(spec.hours.every((hour, index) => Number.isInteger(hour) && (index === 0 || hour > spec.hours[index - 1])), `${key} hours ascending`);
    assert.ok(spec.hours.includes(0), `${key} has 0시`);
    for (const name of ['temp', 'load', 'other', 'output']) {
      assert.equal(spec[name].length, spec.hours.length, `${key} ${name} length`);
      assert.ok(spec[name].every(value => value === null || Number.isFinite(value)), `${key} ${name} numbers`);
    }
    assert.ok(spec.temp.every(value => value === null || (value >= 0 && value <= 1000)), `${key} temp range`);
    assert.ok([...spec.load, ...spec.other].every(value => value === null || (value >= 0 && value <= 110)), `${key} load range`);
    assert.ok(spec.output.every(value => value === null || (value >= 0 && value <= 200)), `${key} output range`);
    for (const hour of Object.keys(spec.events)) assert.ok(spec.hours.includes(Number(hour)), `${key} event ${hour} on a column`);
    assert.ok(Object.values(spec.events).every(text => text.length > 0 && text.length <= 60), `${key} event texts fit`);
    assert.ok(spec.overview.length >= 3 && spec.overview[0].startsWith('기준: 20'), `${key} overview says the basis`);
    assert.ok(spec.cases.length >= 1, `${key} cases`);
    if (startup) {
      const { ignitionHour, fuelSwitchHour, tieInHour } = spec.milestones;
      assert.equal(ignitionHour, 0);
      assert.ok(fuelSwitchHour > 0 && tieInHour > fuelSwitchHour && spec.hours.includes(tieInHour), `${key} milestones`);
      assert.equal(spec.rateMarks, false, `${key} 실적 승온은 기준보다 빨라 표시를 끔`);
      assert.match(spec.events[String(fuelSwitchHour)], /연료전환완료/, 'actual compare uses the 연료전환완료 note');
      assert.match(spec.events[String(tieInHour)], /Tie-in/);
      assert.match(spec.events['0'], /점화/);
    } else {
      assert.equal(spec.load[spec.hours.indexOf(spec.hours[spec.hours.length - 1])], 0, `${key} stopped at the end`);
    }
  }
  // 실적에서 나온 모양: Cold > Warm > Hot 걸린 시간, 정지는 식기만
  const tie = key => M.HISTORY_STANDARDS[key].milestones.tieInHour;
  assert.ok(tie('cold') > tie('warm'), 'cold takes longer than warm');
  for (const key of ['emergency', 'planned']) {
    const spec = M.HISTORY_STANDARDS[key];
    const after = spec.hours.map((hour, index) => [hour, spec.temp[index]]).filter(([hour]) => hour >= 2).map(([, value]) => value);
    assert.ok(after.every((value, index) => index === 0 || value <= after[index - 1] + 15), `${key} cools after the stop`);
  }
});

test('history standards become plans: own unit load, other unit load, title, milestones — and save through the server', () => {
  const cold1 = M.standardPlan('history:cold', { unit: 'unit1', today: '2026-12-24', baseTime: '2026-12-26T09:00' });
  const spec = M.HISTORY_STANDARDS.cold;
  assert.equal(cold1.title, '[2026년 12월] #1호기 Cold Start-Up Curve');
  assert.equal(cold1.situation, 'cold');
  assert.equal(cold1.baseTime, '2026-12-26T09:00');
  assert.equal(cold1.hourFrom, spec.hours[0]);
  assert.equal(cold1.hourTo, spec.hours[spec.hours.length - 1]);
  assert.equal(cold1.fuelSwitchHour, spec.milestones.fuelSwitchHour);
  assert.equal(cold1.tieInHour, spec.milestones.tieInHour);
  assert.equal(cold1.rateMarks, false);
  const at = (series, hour) => series[String(hour)];
  const last = spec.hours[spec.hours.length - 1], lastIndex = spec.hours.length - 1;
  assert.equal(at(cold1.series.load1, last), spec.load[lastIndex], '#1 = 고른 호기');
  assert.equal(at(cold1.series.load2, last), spec.other[lastIndex], '#2 = 다른 호기');
  const cold2 = M.standardPlan('history:cold', { unit: 'unit2', today: '2026-12-24' });
  assert.equal(at(cold2.series.load2, last), spec.load[lastIndex]);
  assert.equal(at(cold2.series.load1, last), spec.other[lastIndex]);
  assert.equal(cold2.title, '[2026년 12월] #2호기 Cold Start-Up Curve', '0시가 없으면 작성일');
  assert.ok(cold2.overview.startsWith('기준: 2024년 이후 Cold 기동 실적'));
  for (const key of ['history:cold', 'history:warm', 'history:hot']) {
    const plan = M.standardPlan(key, { unit: 'unit2', today: '2026-12-24', baseTime: '2026-12-26T09:00' });
    const saved = normalizePlan(plain(M.canonical(plan)));
    assert.ok(saved, key);
    assert.equal(saved.situation, plan.situation);
    assert.equal(saved.rateMarks, false);
    assert.ok(M.same(M.withDefaults(saved), plan), `${key} round trip`);
  }
  for (const key of ['history:emergency', 'history:planned', 'history:standby']) {
    const plan = M.standardPlan(key, { unit: 'unit1', today: '2026-12-24', baseTime: '2026-12-26T09:00' });
    assert.equal(plan.situation, key.slice(8));
    assert.ok(Object.keys(plan.series.load1).length && Object.keys(plan.series.load2).length, `${key} both loads`);
    const saved = normalizeShutdownPlan(plain(M.shutdownCanonical(plan)));
    assert.ok(saved, key);
    assert.equal(saved.situation, plan.situation);
    assert.ok(M.sameShutdown(M.shutdownWithDefaults(saved), plan), `${key} round trip`);
  }
  assert.equal(M.standardPlan('history:nope'), null);
  assert.match(M.standardPlan('history:standby', { unit: 'unit2', today: '2026-12-24' }).notes, /재기동 조건/);
});

test('the [새 계획] cards list 실적 표준 first, so the picker recommends it; procedure and Excel standards stay', () => {
  const keys = group => plain(M.STANDARDS[group].map(item => item.key));
  assert.deepEqual(keys('startup'), ['history:cold', 'history:warm', 'history:hot', 'procedure:cold', 'procedure:hot']);
  assert.deepEqual(keys('shutdown'), ['history:emergency', 'history:planned', 'history:standby', 'excel:emergency', 'procedure:planned', 'procedure:standby',
    // 12-25 비상 정지 계획(STOP_CURVES_V1): 긴급정비 정지 기준 아래 단추 9개(stop-curves-v1 테스트)
    'stop:tube-ww', 'stop:tube-fbhe-evap', 'stop:tube-conv', 'stop:tube-fbhe-sh', 'stop:tube-eco', 'stop:ash-leak', 'stop:bfp-trip', 'stop:blackout', 'stop:tbn-trip']);
  for (const situation of ['cold', 'warm', 'hot']) {
    assert.equal(M.STANDARDS.startup.find(item => item.situation === situation).key, `history:${situation}`, `${situation} first`);
  }
  const view = read('efficiency/startup-shutdown.js');
  assert.match(view, /const own = standards\.filter\(std => std\.situation === item\.key\);/, '카드 = STANDARDS 순서');
  assert.doesNotMatch(read('efficiency/shutdown-plan.js'), /data-ssd-emergency/, '[긴급정비 커브] 단추는 뺌(PICKER_TIDY_V1) — 엑셀 자동 계산은 [새 계획] → 긴급정비 정지에 그대로');
  for (const page of ['index.html', 'mobile-app/index.html']) {
    assert.match(read(page), /\/efficiency\/startup-plan-model\.js\?v=20261225-v47/);
  }
});
