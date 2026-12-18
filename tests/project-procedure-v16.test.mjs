// 효율팀 > 기동/정지 절차 (STARTUP_PROCEDURE_V1): 절차서 내용, 예상 시점 계산, 메뉴·화면 연결 검사
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const root = new URL('../', import.meta.url);
const read = path => fs.readFileSync(new URL(path, root), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value)); // vm 안에서 만든 배열·객체를 이 테스트의 것으로

function load() {
  const sandbox = { document: { readyState: 'complete', getElementById: () => null } };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read('efficiency/startup-procedure-data.js'), sandbox);
  vm.runInContext(read('efficiency/startup-procedure.js'), sandbox);
  return { data: plain(sandbox.GSStartupProcedureData), view: sandbox.GSStartupProcedure, frozen: Object.isFrozen(sandbox.GSStartupProcedureData.procedures.cold.steps[0]) };
}

test('the three procedures from the Excel workbook are all there, in Excel order', () => {
  const { data, frozen } = load();
  assert.deepEqual(Object.keys(data.procedures), ['cold', 'hot', 'shutdown']);
  const { cold, hot, shutdown } = data.procedures;
  assert.deepEqual([cold.tab, hot.tab, shutdown.tab], ['Cold Start', 'Hot Start', 'Shut Down']);
  assert.equal(cold.steps.length, 33, 'Cold: 보일러 수질 개선, Drum 충수, 1~30 (3번이 두 개)');
  assert.equal(hot.steps.length, 10, 'Hot: MFT 발생 시 + 1~9');
  assert.equal(shutdown.steps.length, 19, 'Shut Down: 1~20 (7번 두 개, 8·18번 없음)');
  assert.deepEqual(cold.steps.map(step => step.min), [-420, -120, -50, -40, -30, -25, -10, -5, 0, 60, 110, 140, 165, 190, 230, 260, 320, 325, 330, 395, 410, 420, 440, 455, 470, 480, 490, 500, 550, 640, 680, 780, 930]);
  assert.deepEqual(hot.steps.map(step => step.min), [null, 0, 30, 70, 100, 110, 120, 160, 200, 330]);
  assert.deepEqual(shutdown.steps.map(step => step.min), [-245, -240, -230, -180, -160, -140, -130, -129, -100, -20, -5, 0, 60, 390, 980, 1010, 1170, 1860, 3480]);
  for (const proc of Object.values(data.procedures)) {
    const zero = proc.steps.filter(step => step.min === 0);
    assert.equal(zero.length, 1, `${proc.tab}: one 0-minute step`);
    assert.ok(zero[0].name.startsWith(proc.baseLabel.split(' ')[0]), `${proc.tab}: 0분 = ${proc.baseLabel}`);
    for (const step of proc.steps) assert.ok(step.blocks.length > 0, `${proc.tab} ${step.no} ${step.name}: 점검 및 조작 사항`);
  }
  assert.equal(hot.steps[0].pre, true);
  assert.equal(hot.steps[0].name, 'MFT 발생');
  assert.equal(frozen, true, 'the procedure text cannot be changed by other scripts');
});

test('procedure text is kept word for word, wrapped Excel lines are joined', () => {
  const { data } = load();
  const { cold, hot, shutdown } = data.procedures;
  const find = (proc, no, name) => proc.steps.find(step => step.no === no && (!name || step.name === name));
  assert.equal(find(cold, '8').name, 'Start-Up Burner D 점화 & FBHE 챔버 유량 조절');
  assert.equal(find(shutdown, '19').name, 'Bag Filter & Fly Ash System 정지 · Draft System 정지 (유동적)');
  assert.ok(find(cold, '5').blocks.some(block => block.t === '3) Purge(Purging Time 600 sec) 완료 후 BLR "BPS RESET", GROUP MANUAL "RESET" 클릭'));
  assert.ok(find(cold, '28').blocks.some(block => block.t.startsWith('1) Tie-In 조건 운전 : △T < 30℃, Load 75% : 35%, MS Pr. 130barg')));
  assert.ok(find(cold, '2').blocks.some(block => (block.s || []).includes('- SA Upper, Lower Damper 30%까지 조작하여 Cascade 전환(Inlet Damper가 천천히 열리면서 유량 증가에 따라 Ext. SP 를 추종 잘하는지 주시 필요)')),
    'a sentence split by the Excel column width reads as one line');
  assert.deepEqual(find(cold, '6').data[0], ['BLR Master', '2%']);
  assert.deepEqual(find(hot, '4').data.find(item => item[0] === 'Main Steam Pr.'), ['Main Steam Pr.', '150 bar']);
  // Rolling → Synchro → TBN Follow Mode 글자 표는 표로
  const rolling = find(cold, '26').blocks.find(block => block.k === 'table');
  assert.deepEqual(rolling.rows, [['BLR Master', '24%', '26%', '40%'], ['Main Steam Flow', '93t/h', '100t/h', '120t/h']]);
  assert.deepEqual(find(hot, '5').blocks.find(block => block.k === 'table').rows[1], ['Main Steam Flow', '120t/h', '120t/h', '140t/h']);
  // 배출허용기준·FBHE 보유량 표
  assert.deepEqual(find(cold, '16').blocks.find(block => block.k === 'table').rows, [['발전시설', '9시간', '2시간', '버너 점화', '연료투입중지']]);
  assert.deepEqual(find(shutdown, '20').blocks.find(block => block.k === 'table').rows, [['Volume(Ton)', '13', '39', '39', '13', '24', '69']]);
  // 3) Bed Temp 는 따로 떨어진 칸이었지만 1)·2) 다음에
  assert.deepEqual(find(shutdown, '12').blocks.find(block => block.k === 'note').s, ['1) Operating Temp. → 500℃ : - 100℃/h', '2) 500℃ → 상온 : - 40℃/h', '3) Bed Temp. : - 100℃/h']);
  assert.deepEqual(cold.note, ['본 절차서는 20/10/29 2호기 보일러(Lead) 운전 데이터 참조하여 작성함.']);
});

test('expected times are the base time plus the Excel minutes, across days', () => {
  const { view } = load();
  const { parseBase, clockAt, hourText } = view.calc;
  const base = parseBase('2026-12-20T13:00');
  assert.deepEqual({ ...clockAt(base, -420) }, { date: '12/20', day: '일', time: '06:00' });
  assert.deepEqual({ ...clockAt(base, 500) }, { date: '12/20', day: '일', time: '21:20' });
  assert.deepEqual({ ...clockAt(base, 680) }, { date: '12/21', day: '월', time: '00:20' });
  assert.deepEqual({ ...clockAt(parseBase('2027-01-05T09:00'), 3480) }, { date: '1/7', day: '목', time: '19:00' });
  assert.equal(clockAt(null, 60), null, 'no base time, no expected time');
  assert.equal(clockAt(base, null), null, 'steps without minutes (MFT) have no expected time');
  assert.equal(parseBase(''), null);
  assert.equal(parseBase('2026-02-30T10:00'), null, 'impossible dates are ignored');
  assert.equal(hourText(500), '8.3hr');
  assert.equal(hourText(-420), '-7hr');
  assert.equal(hourText(-50), '', 'under an hour shows minutes only');
});

test('search marks the found text without letting the text inject HTML', () => {
  const { data, view } = load();
  const mark = view.calc.marker('spiess');
  assert.equal(mark('Spiess V/V 5% Open <b>'), '<mark>Spiess</mark> V/V 5% Open &lt;b&gt;');
  assert.equal(view.calc.marker('')('a<b'), 'a&lt;b');
  assert.equal(view.calc.marker('(1)')('x (1) y'), 'x <mark>(1)</mark> y', 'special characters are searched literally');
  const hits = data.procedures.cold.steps.filter(step => view.calc.stepText(step).includes('spiess'));
  assert.ok(hits.length >= 5, 'Spiess appears in several Cold Start steps');
});

test('menus: 기동/정지 has two sub-menus, CURVE and 절차서 (12-18)', () => {
  for (const page of ['index.html', 'mobile-app/index.html']) {
    const html = read(page);
    const parent = html.indexOf('id="efficiencyStartupMenuButton"'), curve = html.indexOf('id="efficiencyStartupShutdownTab"'), procedure = html.indexOf('id="efficiencyStartupProcedureTab"');
    assert.ok(parent > 0 && curve > parent && procedure > curve, `${page}: 기동/정지, then CURVE, then 절차서`);
    assert.match(html, /id="efficiencyStartupMenuButton"[\s\S]*?<span class="efficiency-team-tab__label">기동\/정지<\/span>/, page);
    assert.match(html, /id="efficiencyStartupShutdownTab"[\s\S]*?aria-label="기동\/정지 CURVE"[\s\S]*?<span class="efficiency-team-tab__label">CURVE<\/span>/, page);
    assert.match(html, /id="efficiencyStartupProcedureTab"\s+data-efficiency-tab="startup-procedure"[\s\S]*?aria-label="기동\/정지 절차서"[\s\S]*?<span class="efficiency-team-tab__label">절차서<\/span>/, page);
    assert.doesNotMatch(html, /efficiency-team-tab__label">기동\/정지 (CURVE|절차)<\/span>/, `${page}: old long labels are gone`);
    assert.match(html, /id="efficiencyStartupProcedureView"\s+data-efficiency-view="startup-procedure"/, page);
    const data = html.indexOf('/efficiency/startup-procedure-data.js'), viewFile = html.indexOf('/efficiency/startup-procedure.js');
    assert.ok(data > 0 && viewFile > data, `${page}: data loads before the view`);
    assert.match(html, /\/efficiency\/startup-procedure\.css\?v=/, page);
  }
  assert.match(read('efficiency/startup-shutdown.js'), /<h3>기동\/정지 CURVE<\/h3>/);
  const script = read('script.js');
  assert.match(script, /"startup-shutdown",\s+"startup-procedure",/);
  assert.match(script, /window\.GSStartupShutdown\?\.selectView\(selectedView\);\s+window\.GSStartupProcedure\?\.selectView\(selectedView\);/);
});

test('phones show the procedure menu (4 x 2 menu + 기동/정지 sub-menu row) and can scroll the procedure', () => {
  assert.match(read('maintenance/efficiency-mobile-menu-v1.css'), /:not\(#efficiencyStartupMenuButton\):not\(#efficiencyStartupShutdownTab\):not\(#efficiencyStartupProcedureTab\) \{ display: none !important; \}/);
  const menuJs = read('maintenance/efficiency-mobile-menu-v1.js');
  assert.match(menuJs, /'efficiencyArmRollTab', 'efficiencyStartupMenuButton'\];/, 'arrow keys move over the 8 tiles; the sub-menu row is reached with Tab');
  assert.match(menuJs, /ArrowDown:MENU_COLUMNS, ArrowUp:-MENU_COLUMNS/);
  assert.match(menuJs, /const MENU_COLUMNS = 4;/);
  const css = read('efficiency/startup-procedure.css');
  assert.match(css, /#efficiencyStartupProcedureView\.is-active \{ display: block !important;[^}]*overflow-y: auto !important;/);
  assert.match(css, /\.spr-base-box input \{ position: absolute; inset: 0;[^}]*opacity: 0; font-size: 16px;/, 'iPhone: the real date box is 16px so the page does not zoom');
  assert.match(css, /\.spr-find input \{[^}]*font-size: 16px;/);
  const mobile = read('mobile-app/index.html');
  // 휴대폰 런타임 주소는 미리 불러오기·실행·확인 세 곳이 같아야 한다
  const urls = [...mobile.matchAll(/\/mobile-app\/mobile-runtime-v14\.js\?[^"]+/g)].map(match => match[0].replaceAll('&amp;', '&'));
  assert.equal(urls.length, 3);
  assert.equal(new Set(urls).size, 1);
  assert.match(urls[0], /&procedure=20261218-v1$/);
});

test('the procedure screen saves nothing to the server and widens the window like the curve screen', () => {
  const view = read('efficiency/startup-procedure.js');
  assert.doesNotMatch(view, /fetch\(|\/api\//, 'view only: no server requests');
  assert.match(view, /if \(view === VIEW\) modal\.dataset\.sprWide = 'true'; else delete modal\.dataset\.sprWide;/);
  assert.match(read('efficiency/startup-procedure.css'), /\[data-spr-wide="true"\] \.efficiency-team-panel \{[^}]*width: calc\(100vw - 16px\) !important;/);
  assert.match(view, /try \{ root\.localStorage\?\.setItem\(STORE/, 'storage failures are ignored');
});
