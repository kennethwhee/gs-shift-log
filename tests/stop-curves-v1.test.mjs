// 효율팀 > 기동/정지 > CURVE 정지 [새 계획] → 긴급정비 정지 → 비상 정지 계획 9개(STOP_CURVES_V1, 12-25)
// 사용자 12-25 14:42 '정지 커브 계획에도 만들어서 넣어줘' — 절차서 [비상 정지 계획] 탭과 같은 상황을 커브 계획으로
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { normalizeShutdownPlan } from '../functions/api/startup-plans.js';

const root = new URL('../', import.meta.url);
const read = path => fs.readFileSync(new URL(path, root), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));
const context = { console };
context.globalThis = context;
vm.createContext(context);
vm.runInContext(read('efficiency/startup-plan-model.js'), context);
vm.runInContext(read('efficiency/startup-stop-plans-data.js'), context);
const M = context.GSStartupPlanModel;
const TAB = context.GSStartupStopPlanData;
const IDS = ['tube-ww', 'tube-fbhe-evap', 'tube-conv', 'tube-fbhe-sh', 'tube-eco', 'ash-leak', 'bfp-trip', 'blackout', 'tbn-trip'];
const make = (id, options = {}) => M.standardPlan(`stop:${id}`, { unit: 'unit2', today: '2026-12-25', baseTime: '2026-12-25T14:00', ...options });
// 그래프 작업 상자 글자 폭(그래프의 어림과 같은 셈 — 230보다 넓으면 끝을 '…'로 줄임)
const boxWidth = text => [...text].reduce((sum, char) => sum + (/[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af\u4e00-\u9fff]/.test(char) ? 11.2 : /[A-Z0-9#()]/.test(char) ? 7.4 : 6.2), 0);

test('nine stop plans under 긴급정비 정지 — same situations, chip names, groups and colors as the 절차서 tab', () => {
  assert.deepEqual(plain(M.STOP_STANDARDS.map(item => item.id)), IDS);
  assert.deepEqual(plain(TAB.plans.map(plan => plan.id)), IDS, '절차서 탭과 같은 순서');
  for (const plan of TAB.plans) {
    const item = M.stopStandard(plan.id);
    assert.equal(item.short, plan.name, `${plan.id}: 단추 이름 = 탭 단추`);
    assert.equal(item.group, plan.group, `${plan.id}: 묶음`);
    assert.equal(item.tone, plan.tone, `${plan.id}: 점 색(정지 방식)`);
  }
  assert.deepEqual(plain(M.STOP_GROUPS.map(group => group.name)), plain(TAB.groups.map(group => group.name)));
  assert.deepEqual(plain(M.STOP_STANDARDS.map(item => item.short)), ['Water Wall', 'FBHE Evaporator', 'SH3·Reheater', 'FBHE Superheater', 'Economizer', 'Ash Leak', 'BFP All Trip', 'Black Out', 'TBN Trip'], '12-25 16:27 영어 이름(풀어 쓰기)');
  assert.ok(M.STOP_STANDARDS.every(item => /^[A-Za-z0-9 ·]+$/.test(item.name) && item.ko), '제목 이름도 영어 · 한글 옛 이름은 ko');
  const stops = M.STANDARDS.shutdown.filter(item => item.stop);
  assert.deepEqual(plain(stops.map(item => item.key)), IDS.map(id => `stop:${id}`));
  assert.ok(stops.every(item => item.situation === 'emergency' && item.name.endsWith('비상 정지 계획') && item.detail.length <= 90), '긴급정비 정지 기준 · 설명 한 줄');
  assert.equal(M.standardPlan('stop:nope'), null);
});

test('every stop plan saves as it is: on-column events (60자), arrows, overview with its basis, situation 긴급정비 정지', () => {
  for (const id of IDS) {
    const plan = make(id), list = M.hours(plan), spec = M.stopStandard(id);
    assert.equal(plan.situation, 'emergency', id);
    assert.ok(!plan.emergency, `${id}: 엑셀 자동 계산 아님(값을 그대로 채움)`);
    assert.ok(list.includes(0) && list.every((hour, index) => index === 0 || hour > list[index - 1]), `${id}: 칸 오름차순 · 0시`);
    for (const [hour, text] of Object.entries(plan.events)) {
      assert.ok(list.includes(Number(hour)), `${id}: 작업 ${hour}시가 칸에`);
      assert.ok(text.length > 0 && text.length <= 60, `${id}: '${text}' 60자 안`);
      assert.ok(boxWidth(text) <= 230, `${id}: '${text}' 그래프 작업 상자에 다 보임(줄임표 없이)`);
    }
    assert.ok(plan.events['0'], `${id}: 0시 작업`);
    for (const row of plan.arrows) assert.ok(list.includes(row.from) && list.includes(row.to) && row.text.length <= 60 && ['red', 'orange', 'blue', 'purple'].includes(row.color), `${id}: 화살표`);
    assert.match(plan.overview, /^기준: /, `${id}: 개요 첫 줄 = 근거`);
    assert.ok(plan.overview.includes(`[비상 정지 계획] 탭 '${spec.short}'`), `${id}: 절차서 탭 이름`);
    assert.ok(plan.notes.includes(`절차서 [비상 정지 계획] 탭 '${spec.short}'`), `${id}: 참고 사항에 탭 안내`);
    const saved = normalizeShutdownPlan(plain(M.shutdownCanonical(plan)));
    assert.ok(saved, `${id}: 서버가 받음`);
    assert.equal(saved.situation, 'emergency');
    assert.ok(M.sameShutdown(M.shutdownWithDefaults(saved), plan), `${id}: 저장해도 같음`);
  }
});

test('curves: 즉시 정지 = 긴급정비 실적, 표준 정지 = 정지 지침서 4.3, 회 누출 = Fan 정지 뒤 강제 냉각, 트립 = 2024-06-10 Bottle up 실적, 터빈 트립 = Runback 실적', () => {
  const history = M.HISTORY_STANDARDS.emergency, from = history.hours.indexOf(-2);
  for (const id of ['tube-ww', 'tube-fbhe-evap', 'tube-eco']) {
    const plan = make(id);
    assert.deepEqual(plain(M.hours(plan)), plain(history.hours.slice(from)), `${id}: 실적 칸(-2시부터)`);
    assert.deepEqual(plain(M.hours(plan).map(hour => plan.series.temp[String(hour)])), plain(history.temp.slice(from)), `${id}: 실적 온도`);
    assert.deepEqual(plain(M.hours(plan).map(hour => plan.series.load2[String(hour)])), plain(history.load.slice(from)), `${id}: 정지 호기 Load`);
    assert.deepEqual(plain(M.hours(plan).map(hour => plan.series.load1[String(hour)])), plain(history.other.slice(from)), `${id}: 다른 호기 Load`);
  }
  // 6장 온도 조건이 실적 커브에 닿는 칸
  const ww = make('tube-ww');
  assert.ok(ww.series.temp['2'] >= 500 && ww.series.temp['3'] < 500 && /500℃ 미만/.test(ww.events['3']));
  assert.ok(ww.series.temp['6'] >= 300 && ww.series.temp['7'] < 300 && /300℃ 미만/.test(ww.events['7']));
  assert.ok(ww.series.temp['14'] >= 150 && ww.series.temp['16'] < 150 && /150℃ 미만/.test(ww.events['16']));
  for (const id of ['tube-conv', 'tube-fbhe-sh']) {
    const plan = make(id), t = plan.series.temp;
    assert.deepEqual([t['0'], t['2'], t['3'], t['22'], t['23'], t['27']], [800, 650, 550, 170, 150, 70], `${id}: 4.3 표 그대로`);
    assert.equal(t['12'], 370, `${id}: 칸 사이는 직선(3h 550 → 22h 170)`);
    assert.deepEqual([plan.series.load2['-3'], plan.series.load2['-1'], plan.series.load2['0'], plan.series.load2['3'], plan.series.load2['27']], [95, 40, 40, 0, 0], `${id}: 감발 95 → 40%(4.1), 3h 소화 뒤 0`);
    assert.ok(!('1' in plan.series.load2) && !('2' in plan.series.load2), `${id}: Burner 운전 칸 Load는 비움`);
    assert.ok(Object.values(plan.series.load1).every(value => value === 95), `${id}: 다른 호기 95%`);
    for (const [hour, word] of [[2, '650℃'], [3, '550℃'], [22, '170℃'], [23, '150℃'], [27, '70℃']]) assert.ok(plan.events[String(hour)].startsWith(word), `${id}: ${hour}h ${word}`);
    // 12-25 결정: 한 호기만 세워도 4.3 온도 조건·작업 그대로(시각은 예상), Coal Feeder 순서는 지침서 문구 그대로(메모 없음)
    assert.match(plan.notes, /한 호기만 세울 때도 정지 지침서 4\.3의 온도 조건·작업을 그대로 — 칸 시각은 예상, 실제는 Cyclone 출구 온도로 판단/);
    assert.doesNotMatch(plan.notes, /4\.1\.6|확인 필요/);
  }
  // 회 누출(12-25 결정): 정지 직후 Fan·Blower 정지 + I.D Fan 최소(0~2h Bottle up 실적) → 누출이 멎어 강제 냉각(실적 1h부터를 2시간 늦춤)
  const leak = make('ash-leak'), lt = leak.series.temp;
  assert.deepEqual([lt['-1'], lt['0'], lt['1'], lt['2']], [875, 826, 660, 633]);
  for (const hour of history.hours.filter(hour => hour >= 1)) assert.equal(lt[String(hour + 2)], history.temp[history.hours.indexOf(hour)], `회 누출 ${hour + 2}h = 실적 ${hour}h`);
  assert.match(leak.events['1'], /Fan·Blower 정지 · ID Fan 최소/);
  assert.match(leak.events['2'], /누출 멎음 확인 → 강제 냉각/);
  assert.equal(leak.series.temp['42'], 51, 'Combustor 50℃ 진입 칸도 2시간 늦춤');
  assert.ok(leak.events['42'] && !leak.events['40']);
  assert.match(leak.notes, /정지 직후 Fan·Blower를 세우고 I\.D Fan만 최소로 돌려 음압 유지 → 누출이 멎은 것을 확인한 뒤 강제 냉각/);
  assert.match(leak.overview, /\[일정 밀기\]/);
  for (const id of ['bfp-trip', 'blackout']) {
    const plan = make(id);
    assert.deepEqual(plain(M.hours(plan)), [-2, -1, 0, 1, 2, 3]);
    assert.deepEqual([plan.series.temp['1'], plan.series.temp['2'], plan.series.temp['3']], [660, 633, 605], `${id}: Bottle up 실적`);
    for (const key of ['load1', 'load2', 'output']) assert.ok(M.hours(plan).filter(hour => hour >= 0).every(hour => plan.series[key][String(hour)] === 0), `${id}: 두 보일러·터빈 0`);
    assert.match(plan.title, /Plant Trip Curve$/);
    assert.match(plan.notes, /Hot Start/);
  }
  const tbn = make('tbn-trip');
  assert.deepEqual([tbn.series.output['0'], tbn.series.output['2'], tbn.series.output['4']], [0, 20, 170], '트립 → 2h 병입 20 MW → 4h 170 MW');
  assert.deepEqual([tbn.series.load2['1'], tbn.series.load1['2']], [30, 30], '두 호기 Runback 30%(실적)');
  assert.ok(!('3' in tbn.series.temp) && !('3' in tbn.series.output), '3h(병입 뒤 Load Up)는 비움');
  assert.match(tbn.title, /TBN Trip Curve$/);
  // 12-25 결정: 냉각 속도 = 정식 절차서(6장) — 엑셀 냉각속도 표는 안 씀. '확인 필요'는 남지 않음
  for (const id of ['tube-ww', 'tube-eco']) assert.match(make(id).notes, /냉각 속도: 정식 절차서\(6장\)대로 연소로를 가능한 한 빨리 500℃ 미만 — 엑셀 긴급정비 커브의 냉각속도 표\(600℃까지 최대 100℃\/h\)는 쓰지 않음/);
  for (const id of IDS) assert.doesNotMatch(make(id).notes + make(id).overview, /확인 필요/, `${id}: 열린 질문 없음`);
  // 12-25 16:27: 튜브 누설 급수는 6장 그대로(수냉벽 1h 'Drum 최대 급수') + FBHE 증발기는 경험상 최소 100 t/h 이상
  assert.match(make('tube-ww').events['1'], /^Drum 최대 급수/);
  assert.match(make('tube-fbhe-evap').notes, /Drum에 최대 급수\(현장 경험상 FBHE 증발기는 최소 100 t\/h 이상\) — 양은 Drum 수위로 판단/);
  // 12-25 17:08: 문헌 메모(급수량 = Drum 수위 · 수위를 잃으면 급수 중단 · Fan 재기동은 S.A부터)와 압력부 목록 튜브 설계 온도
  for (const id of ['tube-ww', 'tube-fbhe-evap', 'tube-eco']) assert.match(make(id).notes, /최대로 넣어도 수위가 수위계에서 사라지면 급수를 멈추고 식힘/, `${id}: 수위를 잃으면 급수 중단`);
  assert.match(make('tube-ww').notes, /Fan이 멈춘 채 누설이 이어졌으면 다시 돌릴 때 S\.A\(베드 위\)부터, 배가스 습도가 떨어진 뒤 P\.A\(유동화\)/);
  assert.match(make('tube-fbhe-evap').notes, /Fan·Blower가 멈춘 채 누설이 이어졌으면 다시 돌릴 때 S\.A\(베드 위\)부터, 배가스 습도가 떨어진 뒤 P\.A·FBHE Blower\(유동화\)/);
  const temps = { 'tube-ww': '수냉벽 상부 409℃ · 하부(Kick-out 아래)·Grate 376℃', 'tube-fbhe-evap': 'FBHE 증발기 389℃', 'tube-conv': 'SH3 573℃(T91) · R/H 1-1 458℃(A210-A1) · R/H 1-2 519℃(T12) · R/H 2 573.2℃(T91)',
    'tube-fbhe-sh': 'FBHE S/H 1-2 441℃ · 2-1 450℃ · 2-2 517℃', 'tube-eco': 'ECO 1-1 294℃ · ECO 1-2 318℃ · ECO 2 356℃(A210-A1) · Hanger 376℃(T12)' };
  for (const [id, text] of Object.entries(temps)) assert.ok(make(id).notes.includes(`튜브 설계 온도(압력부 목록 GSPC-104-HA-GAD-M-501): ${text}`), `${id}: 튜브 설계 온도`);
  for (const id of ['ash-leak', 'bfp-trip', 'blackout', 'tbn-trip']) assert.ok(!make(id).notes.includes('튜브 설계 온도'), `${id}: 튜브 누설 계획만`);
  assert.doesNotMatch(make('tube-eco').notes + JSON.stringify(make('tube-eco').events), /최대 급수|최소 급수/, '절탄기는 6장대로 MANUAL만');
});

test('title: [날짜 비상 정지 · 이름] — follows 0시·호기 like the 긴급정비 title, other plans keep theirs', () => {
  const plan = make('tube-ww');
  assert.equal(plan.title, '[2026년 12월 25일 비상 정지 · Water Wall Tube Leak] #2호기 Boiler Shut-down Curve');
  assert.equal(M.situationTitle('shutdown', plan), plan.title, '자동 제목 그대로');
  const moved = { ...plan, baseTime: '2026-12-26T03:00', unit: 'unit1' };
  assert.equal(M.situationTitle('shutdown', moved), '[2026년 12월 26일 비상 정지 · Water Wall Tube Leak] #1호기 Boiler Shut-down Curve');
  assert.equal(M.emergencyTitle({ unit: 'unit2', baseTime: '', title: plan.title }), '[비상 정지 · Water Wall Tube Leak] #2호기 Boiler Shut-down Curve');
  assert.equal(M.emergencyTitle({ unit: 'unit2', baseTime: '2026-12-12T01:01', title: '[2026년 12월 12일 긴급정비] #2호기 Boiler Shut-down Curve' }),
    '[2026년 12월 12일 긴급정비] #2호기 Boiler Shut-down Curve', '엑셀·실적 긴급정비 제목은 그대로');
  assert.equal(M.emergencyTitle({ unit: 'unit1', baseTime: '', title: '[비상 정지 · 모르는 상황] #1호기 Boiler Shut-down Curve' }), '[긴급정비] #1호기 Boiler Shut-down Curve');
  assert.equal(make('blackout', { baseTime: '' }).title, '[비상 정지 · Black Out] #2호기 Plant Trip Curve');
  assert.equal(M.copyTitle(plan.title, { baseTime: '2027-01-05T08:00', unit: 'unit1' }), '[2027년 1월 5일 비상 정지 · Water Wall Tube Leak] #1호기 Boiler Shut-down Curve', '지난 계획 복사');
  // 12-25 16:27 영어 이름: 16:20~ 운영에서 한글 이름으로 저장한 제목도 알아보고, 0시·호기를 바꾸면 영어 이름으로 따라감
  assert.equal(M.emergencyTitle({ unit: 'unit1', baseTime: '2026-12-26T03:00', title: '[2026년 12월 25일 비상 정지 · 수냉벽 튜브 누설] #2호기 Boiler Shut-down Curve' }),
    '[2026년 12월 26일 비상 정지 · Water Wall Tube Leak] #1호기 Boiler Shut-down Curve');
  assert.equal(M.stopTitleItem('[비상 정지 · 소내 정전] #1호기 Plant Trip Curve').id, 'blackout');
  // 1호기로 만들면 정지 호기 Load = #1 줄
  const one = make('tube-conv', { unit: 'unit1' });
  assert.equal(one.series.load1['-1'], 40);
  assert.equal(one.series.load2['-1'], 95);
  assert.match(one.title, /#1호기/);
});

test('picker: chips under the 긴급정비 정지 basis, same radio name so choose/create/double click work; styles', () => {
  const view = read('efficiency/startup-shutdown.js');
  assert.match(view, /\$\{own\.filter\(std => !std\.stop\)\.map\(std => `<label class="ssp-situ-opt">/, '다른 기준은 예전 줄 그대로');
  assert.match(view, /\$\{stopChips\(own\.filter\(std => std\.stop\)\)\}/);
  assert.match(view, /<label class="ssp-situ-stop-chip is-\$\{escape\(std\.stop\.tone\)\}"[\s\S]{0,160}?<input type="radio" name="situ" value="std:\$\{std\.key\}">/);
  assert.match(view, /form\.querySelectorAll\('\.ssp-situ-opt, \.ssp-situ-stop-chip'\)\.forEach\(opt => opt\.classList\.toggle\('is-on'/);
  assert.match(view, /value\.startsWith\('std:stop:'\) \? standards\.find\(item => item\.key === value\.slice\(4\)\) : null/, '고른 단추 설명 한 줄');
  assert.match(view, /event\.target\.closest\('\.ssp-situ-opt, \.ssp-situ-card, \.ssp-situ-stop-chip'\)/, '두 번 누르면 바로 만들기');
  const css = read('efficiency/startup-shutdown.css');
  assert.match(css, /\.ssp-situ-stop-chip\.is-now::before \{ background: #be123c; \}/);
  assert.match(css, /\.ssp-situ-stop-chip\.is-on, \.ssp-situ-stop-chip\.is-on:hover \{ border-color: var\(--situ, #b42318\); background: var\(--situ, #b42318\); color: #fff;/, '고른 단추는 마우스를 올려도 진한 색');
  assert.match(css, /\.ssp \.ssp-situ-stop-chip input\[type="radio"\] \{ position: absolute;/, '라디오는 숨기고 단추 모양');
  for (const page of ['index.html', 'mobile-app/index.html']) {
    const html = read(page);
    assert.match(html, /\/efficiency\/startup-plan-model\.js\?v=20261225-v49/);
    assert.match(html, /\/efficiency\/startup-shutdown\.js\?v=20261225-v66/);
    assert.match(html, /\/efficiency\/startup-shutdown\.css\?v=20261225-v66/);
  }
});
