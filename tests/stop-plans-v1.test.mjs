// 효율팀 > 기동/정지 > 절차서 > '비상 정지 계획' 탭(STOP_PLANS_V1, 12-25): 내용·근거·화면 연결 검사
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const root = new URL('../', import.meta.url);
const read = path => fs.readFileSync(new URL(path, root), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));

function load({ withStop = true } = {}) {
  const sandbox = { document: { readyState: 'complete', getElementById: () => null, querySelector: () => null } };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read('efficiency/startup-procedure-data.js'), sandbox);
  vm.runInContext(read('efficiency/startup-upsets-data.js'), sandbox);
  if (withStop) vm.runInContext(read('efficiency/startup-stop-plans-data.js'), sandbox);
  vm.runInContext(read('efficiency/startup-procedure.js'), sandbox);
  return { stop: withStop ? plain(sandbox.GSStartupStopPlanData) : null, upset: plain(sandbox.GSStartupUpsetData), view: sandbox.GSStartupProcedure,
    frozen: withStop ? Object.isFrozen(sandbox.GSStartupStopPlanData.plans[0].steps[2].blocks[0]) : null };
}
const SOURCES = ['6장', '정지 지침서', 'TBN Trip 지침서', '훈련', '실적', '기동 지침서', '압력부 목록', '문헌', '현장 경험'];

test('nine situations that need a stop during normal operation, grouped as tube leaks and the rest', () => {
  const { stop, frozen } = load();
  assert.deepEqual(stop.plans.map(plan => plan.id), ['tube-ww', 'tube-fbhe-evap', 'tube-conv', 'tube-fbhe-sh', 'tube-eco', 'ash-leak', 'bfp-trip', 'blackout', 'tbn-trip']);
  assert.deepEqual(stop.groups.map(group => group.key), ['tube', 'other']);
  assert.deepEqual(stop.plans.map(plan => plan.group), ['tube', 'tube', 'tube', 'tube', 'tube', 'other', 'other', 'other', 'other']);
  assert.deepEqual(stop.plans.map(plan => plan.ref.split(' · ')[0]), ['6장 6.2.1', '6장 6.2.2', '6장 6.2.3', '6장 6.2.4', '6장 6.2.5', '6장 6.3', '6장 6.4', '6장 6.5', 'TBN Trip 지침서']);
  assert.deepEqual(stop.plans.map(plan => plan.tone), ['now', 'now', 'std', 'std', 'now', 'now', 'trip', 'trip', 'tbn']);
  assert.equal(frozen, true, 'the plans cannot be changed by other scripts');
  // 정지 없이 복구한 훈련·정상 운전이 아닐 때의 훈련은 뺀 것으로 적어 둔다
  const left = stop.source.left.join(' ');
  for (const drill of ['Turbo Air Compressor', 'IA Line', 'Limestone', 'Cooling Tower', '할로겐', 'NRV', '한 호기 계획정비']) assert.ok(left.includes(drill), drill);
  assert.deepEqual(stop.source.docs.map(([short]) => short), SOURCES);
});

test('every plan reads as 판단 → 0분 → 정지 순서, with numbered actions and a source on every action', () => {
  const { stop } = load();
  for (const plan of stop.plans) {
    assert.ok(plan.title && plan.when && plan.mode && plan.baseLabel && plan.timeNote, `${plan.id}: head`);
    assert.equal(plan.steps.filter(step => step.min === 0).length, 1, `${plan.id}: one 0-minute step`);
    assert.deepEqual(plan.steps.map(step => step.no), plan.steps.map((step, index) => String(index + 1)), `${plan.id}: steps numbered 1..n`);
    let last = -Infinity;
    for (const step of plan.steps) {
      assert.ok(step.name && step.blocks.length, `${plan.id} ${step.no}: name and actions`);
      assert.ok(typeof step.min === 'number' || step.at, `${plan.id} ${step.no}: minutes or a time word`);
      assert.ok(!(typeof step.min === 'number' && step.at), `${plan.id} ${step.no}: not both`);
      if (typeof step.min === 'number') { assert.ok(step.min > last, `${plan.id} ${step.no}: minutes go up`); last = step.min; }
      if (step.pre) assert.ok(step.min === undefined, `${plan.id} ${step.no}: 판단 steps have no minutes`);
      const items = step.blocks.filter(block => block.k === 'item');
      assert.deepEqual(items.map(block => Number(/^(\d+)\)/.exec(block.t)?.[1])), items.map((block, index) => index + 1), `${plan.id} ${step.no}: 1) 2) 3) …`);
      for (const block of items) assert.ok(SOURCES.some(source => block.src?.startsWith(source)), `${plan.id} ${step.no}: source for "${block.t.slice(0, 30)}"`);
      for (const block of step.blocks.filter(block => block.k === 'note')) assert.ok(block.t.startsWith('※'), `${plan.id} ${step.no}: notes start with ※`);
      for (const [label, value] of step.data || []) assert.ok(label && value, `${plan.id} ${step.no}: data label and value`);
    }
    const zeroAt = plan.steps.findIndex(step => step.min === 0);
    assert.ok(plan.steps.slice(0, zeroAt).every(step => step.pre), `${plan.id}: only 판단 steps before 0분`);
  }
});

test('tube leaks follow manual chapter 6 and the boiler shutdown guideline (immediate vs gradual, 4.3 times)', () => {
  const { stop, upset } = load();
  const plan = id => stop.plans.find(item => item.id === id);
  const text = id => JSON.stringify(plan(id));
  // 6장 조치가 그대로
  assert.ok(text('tube-ww').includes('Drum에 최대 급수') && text('tube-ww').includes('500℃ 미만') && text('tube-ww').includes('Emergency Ash Drain'));
  assert.ok(text('tube-fbhe-evap').includes('Spiess Valve 즉시 닫음') && text('tube-fbhe-evap').includes('150℃보다 높은 동안') && text('tube-fbhe-evap').includes('FBHE Blower 트립'));
  assert.ok(text('tube-eco').includes('2 bar/min') && text('tube-eco').includes('석회석'));
  assert.ok(text('tube-fbhe-sh').includes('Cementing') && text('tube-fbhe-sh').includes('Spiess Valve 닫음'));
  // 각 튜브 계획의 증상은 6장 그 절의 증상과 같은 말
  const ww = upset.sections.find(section => section.no === '6.2.1');
  assert.ok(ww.symptoms.items[0].includes('10 t/h') && text('tube-ww').includes('10 t/h'));
  // 정지 방식: 급격하면 즉시(Emergency button), 서서히면 감발 후 정지
  for (const id of ['tube-ww', 'tube-fbhe-evap', 'tube-conv', 'tube-fbhe-sh', 'tube-eco']) {
    assert.ok(text(id).includes('Emergency button') && text(id).includes('정지 지침서 5.2.3'), `${id}: decision`);
    assert.ok(text(id).includes('UMC에서 다른 호기로 Lead 변경'), `${id}: lead change`);
  }
  // 표준 정지(6.2.3·6.2.4) = 정지 지침서 4.3 시각, 빠른 냉각(6.2.1·6.2.5) = 실적 예상(약)
  for (const id of ['tube-conv', 'tube-fbhe-sh']) {
    assert.deepEqual(plan(id).steps.filter(step => typeof step.min === 'number').map(step => step.min), [0, 120, 180, 1320, 1380, 1620], `${id}: 4.3 times`);
    assert.ok(plan(id).steps.every(step => !step.est), `${id}: guideline times are not estimates`);
  }
  assert.deepEqual(plan('tube-ww').steps.filter(step => step.est).map(step => step.min), [150, 370, 860]);
  assert.deepEqual(plan('tube-eco').steps.filter(step => step.est).map(step => step.min), [150]);
  // 12-25 15:26 결정(STOP_PLANS_V2): '확인 필요'는 남지 않음
  for (const id of ['tube-ww', 'tube-fbhe-evap', 'tube-conv', 'tube-fbhe-sh', 'tube-eco', 'ash-leak', 'bfp-trip', 'blackout', 'tbn-trip']) assert.ok(!text(id).includes('확인 필요'), `${id}: 열린 질문 없음`);
  // 냉각 속도 = 정식 절차서(6장) — 엑셀 냉각속도 표는 안 씀
  for (const id of ['tube-ww', 'tube-eco']) assert.ok(text(id).includes('냉각 속도는 정식 절차서(6장)대로 가능한 한 빨리 500℃ 미만'), id);
  // 한 호기 표준 정지 = 4.3 온도 조건·작업 그대로(시각은 예상), Coal Feeder 순서는 지침서 문구 그대로(감발 4.1.6 · 650℃ 4.3)
  for (const id of ['tube-conv', 'tube-fbhe-sh']) {
    assert.match(plan(id).timeNote, /시각\(예상\) — 한 호기만 세울 때도 Cyclone 출구 온도 조건\(650·550·170·150·70℃\)으로 판단/);
    assert.ok(text(id).includes("4.3의 'Turbine 정지 후 Bypass'는 해당 호기 Tie-out → Bypass로 읽음"), id);
    assert.ok(text(id).includes('가운데 B·C 정지 뒤 바깥 A·D') && text(id).includes('A·D는 미리 정지'), `${id}: 지침서 문구 그대로`);
  }
  // 회 누출 = 정지 직후 Fan·Blower 정지 + I.D Fan 최소(음압) → 누출이 멎은 뒤 강제 냉각
  const leak = plan('ash-leak');
  assert.equal(leak.steps[2].name, '즉시 정지 · Fan 정지(음압 유지)');
  assert.ok(leak.steps[2].blocks.some(block => block.k === 'item' && /P\.A·S\.A Fan, FBHE·Seal Pot Blower 정지 — I\.D Fan만 최소 유량/.test(block.t)));
  assert.equal(leak.steps[4].at, '누출 멎은 뒤');
  assert.match(leak.steps[4].blocks[0].t, /회가 더 나오지 않는 것을 확인한 뒤 Fan·Blower 기동 → 강제 냉각/);
  // CURVE 안내 = 정지 [새 계획] → 비상 정지 계획(같은 이름 단추)
  assert.ok(text('tube-ww').includes('CURVE 정지 [새 계획] → 긴급정비 정지 → 비상 정지 계획'));
  // 12-25 16:27: 이름은 영어(풀어 쓰기), 급수는 6장 그대로 + FBHE 증발기는 경험상 최소 100 t/h 이상(※ 메모, 근거 '현장 경험')
  assert.deepEqual(stop.plans.map(item => item.name), ['Water Wall', 'FBHE Evaporator', 'SH3·Reheater', 'FBHE Superheater', 'Economizer', 'Ash Leak', 'BFP All Trip', 'Black Out', 'TBN Trip']);
  const evap = plan('tube-fbhe-evap').steps[2];
  assert.deepEqual(evap.data[1], ['급수 유량', '최소 100 · 최대 297 t/h']);
  assert.deepEqual(evap.blocks[1], { k: 'note', t: '※ 현장 경험: FBHE 증발기는 급수를 최소 100 t/h 이상 공급해야 함', src: '현장 경험' });
  assert.ok(!text('tube-eco').includes('최대 급수') && !text('tube-eco').includes('최소 급수'), '절탄기는 6장대로 MANUAL만');
  // 12-25 17:08: 튜브 누설 0분 단계에 문헌 메모(급수량 = Drum 수위 · Fan 재기동 순서)와 압력부 목록 튜브 설계 온도 — 메모라 6장 조치 문장은 그대로
  const zeroNotes = id => plan(id).steps.find(step => step.min === 0).blocks.filter(block => block.k === 'note');
  for (const id of ['tube-ww', 'tube-fbhe-evap', 'tube-eco']) assert.ok(zeroNotes(id).some(block => block.src === '문헌 · 기동 지침서' && /급수량은 Drum 수위로 판단.*상한 BMCR 297 t\/h.*수위가 수위계에서 사라지면 급수를 멈추고 식힘/.test(block.t)), `${id}: 수위 기준 급수`);
  assert.ok(zeroNotes('tube-fbhe-evap').some(block => block.t.startsWith('※ 급수량은 Drum 수위로 판단(하한 100 t/h — 현장 경험)')));
  assert.ok(zeroNotes('tube-ww').some(block => block.src === '문헌' && block.t.startsWith('※ Fan이 멈춘 채 누설이 이어졌으면 다시 돌릴 때 S.A(베드 위)부터')));
  assert.ok(zeroNotes('tube-fbhe-evap').some(block => block.src === '문헌' && block.t.includes('P.A·FBHE Blower(유동화)')));
  const temps = { 'tube-ww': '수냉벽 상부 409℃ · 하부(Kick-out 아래)·Grate 376℃ — A210-C, 195.7 barg', 'tube-fbhe-evap': 'FBHE 증발기 389℃ — A210-C, 195.7 barg',
    'tube-conv': 'SH3 573℃(A213-T91) · R/H 1-1 458℃(A210-A1) · R/H 1-2 519℃(A213-T12) · R/H 2 573.2℃(A213-T91) — SH 195.7 · RH 46.6 barg',
    'tube-fbhe-sh': 'FBHE S/H 1-2 441℃ · 2-1 450℃ · 2-2 517℃ — A213-T22, 195.7 barg', 'tube-eco': 'ECO 1-1 294℃ · ECO 1-2 318℃ · ECO 2 356℃(A210-A1) · Hanger 376℃(A213-T12) — 195.7 barg' };
  for (const [id, value] of Object.entries(temps)) assert.ok(zeroNotes(id).some(block => block.src === '압력부 목록' && block.t === `※ 튜브 설계 온도: ${value}`), `${id}: 튜브 설계 온도`);
  assert.ok(stop.source.docs.some(([short, name]) => short === '압력부 목록' && name.includes('GSPC-104-HA-GAD-M-501 Rev.F') && name.includes('DESIGN TEMP.')));
});

test('trips follow the drills and the TBN trip guideline (Black Out minutes from the 07-21 drill)', () => {
  const { stop } = load();
  const plan = id => stop.plans.find(item => item.id === id);
  const text = id => JSON.stringify(plan(id));
  assert.deepEqual(plan('blackout').steps.filter(step => typeof step.min === 'number').map(step => step.min), [0, 2, 6, 13, 16, 18, 28, 33, 38]);
  for (const words of ['EDG', 'HSBT 22.9 kV', 'Essential', 'Jacking Oil Pump', 'ID Fan Lube Oil Pump #B', '7.0 bar.g', '32.0 bar.g', '154 kV', 'Water Hammering', 'Cleansys']) assert.ok(text('blackout').includes(words), `Black Out: ${words}`);
  for (const words of ['60초', 'Runback', 'Emergency Push Button', 'Bottle up', 'Main Steam NRV', 'LCV 천천히 Open']) assert.ok(text('bfp-trip').includes(words), `BFP: ${words}`);
  for (const words of ['전력거래소', 'Hot Reheat Steam Train #1', '32 barg', 'Purge 후 정지', 'Turning Gear', '86 Lock-Out Relay', 'TCMS TBN Reset']) assert.ok(text('tbn-trip').includes(words), `TBN: ${words}`);
  assert.ok(plan('blackout').steps.slice(1).filter(step => typeof step.min === 'number').every(step => step.est), 'drill minutes are marked as estimates');
});

test("view: '비상 정지 계획' is the last tab, prints the chosen plan with its own column names and no N/A", () => {
  const { view } = load();
  assert.deepEqual(plain(view.calc.KEYS).slice(-2), ['upset', 'stop']);
  const html = view.calc.reportHtml('stop', '2026-12-25T14:10');
  assert.match(html, /<p class="spr-report-kicker">기동\/정지 절차서 · 비상 정지 계획<\/p>/);
  assert.match(html, /<h1>Water Wall Tube Leak \(CFB Evaporator\) <span class="spr-stop-mode is-now">즉시 정지<\/span><\/h1>/);
  assert.match(html, /<th scope="col">시점<small> · 예상 시점<\/small><\/th><th scope="col">단계<\/th><th scope="col">판단 · 확인 값<\/th><th scope="col">조치 사항 <small>\(작은 글 = 근거\)<\/small><\/th>/);
  assert.equal((html.match(/class="spr-step/g) || []).length, 8);
  assert.match(html, /<span class="spr-pre-tag spr-at-tag">판단<\/span>/, 'time words instead of minutes');
  assert.match(html, /<small class="spr-est">약 <\/small>150<small>분<\/small>/, 'estimated minutes say 약');
  assert.match(html, /<b>약 16:40<\/b>/, 'and so does the expected clock time');
  assert.match(html, /<small class="spr-src">6장<\/small>/, 'each action shows its source');
  assert.doesNotMatch(html, /N\/A/, 'steps without check values leave the cell empty');
  assert.match(html, /현장 적용 전 설비운영팀 검토가 필요합니다/);
  assert.equal(view.calc.pdfName('stop', '2026-12-25T14:10'), '기동정지 절차서 - 비상 정지 계획 - Water Wall 2026-12-25.pdf');
  assert.equal(view.calc.pdfName('stop', ''), '기동정지 절차서 - 비상 정지 계획 - Water Wall.pdf');
  // 다른 탭의 출력은 그대로(N/A, 원래 칸 이름)
  const cold = view.calc.reportHtml('cold', '');
  assert.match(cold, /<th scope="col">주요 운전 절차<\/th><th scope="col">운전 데이터 <small>\(참고\)<\/small><\/th>/);
  assert.doesNotMatch(cold, /spr-src|spr-at-tag/);
  // 데이터 파일이 없으면 탭도 없음
  assert.deepEqual(plain(load({ withStop: false }).view.calc.KEYS).slice(-1), ['upset']);
});

test('screen wiring: chips above the table, base time per situation, view only, phone layout', () => {
  const js = read('efficiency/startup-procedure.js');
  assert.match(js, /const baseKey = key => key === 'stop' \? `stop:\$\{stopId\}` : key;/, 'each situation keeps its own base time');
  assert.match(js, /const stopChip = event\.target\.closest\('\[data-spr-stop-id\]'\);/);
  assert.match(js, /box\.hidden = state\.key !== 'stop' \|\| editor\?\.editing === state\.key;/);
  assert.match(js, /if \(STOP_PLANS\.some\(plan => plan\.id === saved\.stop\)\) stopId = saved\.stop;/, 'the chosen situation is remembered in this browser');
  assert.match(js, /original: key => key === 'upset' \? UPSET : isRef\(key\) \? REF\.docs\[key\] : key === 'stop' \? null : DATA\.procedures\[key\]/);
  const css = read('efficiency/startup-procedure.css');
  assert.match(css, /\.spr\[data-spr-kind="stop"\] \{ --spr-tone: #be123c;/);
  assert.match(css, /\.spr\[data-spr-kind="stop"\] \.spr-edit-slot \{ display: none; \}/, 'view only');
  // 고른 단추에 hover가 남아도(마우스 · 폰 탭 뒤) 흰 글자가 보이게: 공통 '.spr button:hover:not(:disabled)'보다 구체적인 규칙
  assert.match(css, /\.spr \.spr-stop-chip\[aria-pressed="true"\]:hover:not\(:disabled\) \{ border-color: #9f1239; background: #9f1239; \}/, 'the chosen chip stays dark on hover');
  assert.match(css, /#efficiencyStartupProcedureView \.spr-tabs button\[data-spr-tab="stop"\] \{ grid-column: 1 \/ -1; \}/, 'phones: the seventh tab takes the third row');
  assert.match(css, /#efficiencyStartupProcedureView \.spr-step > \.spr-datacell:empty \{ display: none; \}/);
  for (const page of ['index.html', 'mobile-app/index.html']) {
    const html = read(page);
    const data = html.indexOf('/efficiency/startup-stop-plans-data.js?v=20261225-v4'), viewFile = html.indexOf('/efficiency/startup-procedure.js?v=20261225-v8');
    assert.ok(data > 0 && viewFile > data, `${page}: plan data loads before the view`);
  }
});
