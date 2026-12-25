// 효율팀 > 기동/정지 절차 (STARTUP_PROCEDURE_V1): 절차서 내용, 예상 시점 계산, 메뉴·화면 연결 검사
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const root = new URL('../', import.meta.url);
const read = path => fs.readFileSync(new URL(path, root), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value)); // vm 안에서 만든 배열·객체를 이 테스트의 것으로

function load() {
  const sandbox = { document: { readyState: 'complete', getElementById: () => null, querySelector: () => null } };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read('efficiency/startup-procedure-data.js'), sandbox);
  vm.runInContext(read('efficiency/startup-upsets-data.js'), sandbox);
  vm.runInContext(read('efficiency/startup-procedure.js'), sandbox);
  return { data: plain(sandbox.GSStartupProcedureData), upset: plain(sandbox.GSStartupUpsetData), view: sandbox.GSStartupProcedure,
    frozen: Object.isFrozen(sandbox.GSStartupProcedureData.procedures.cold.steps[0]), upsetFrozen: Object.isFrozen(sandbox.GSStartupUpsetData.sections[2].symptoms.items) };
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
  assert.match(urls[0], /&procedure=20261218-v1(&|$)/);
});

test('the procedure view itself makes no server requests (editing lives in startup-procedure-edit.js) and widens the window like the curve screen', () => {
  const view = read('efficiency/startup-procedure.js');
  assert.doesNotMatch(view, /fetch\(/, 'the viewer only renders; loading and saving edits is the edit module (PROCEDURE_EDIT_V1)');
  assert.match(view, /if \(view === VIEW\) modal\.dataset\.sprWide = 'true'; else delete modal\.dataset\.sprWide;/);
  assert.match(read('efficiency/startup-procedure.css'), /\[data-spr-wide="true"\] \.efficiency-team-panel \{[^}]*width: calc\(100vw - 16px\) !important;/);
  assert.match(view, /try \{ root\.localStorage\?\.setItem\(STORE/, 'storage failures are ignored');
});

test('operating data is a two-column table: name on the left, value on the right, both left-aligned (numbers bold, units and L/R small)', () => {
  const { data, view } = load();
  const { splitLabel, splitValue, dataHtml, marker } = view.calc;
  assert.deepEqual(plain(splitLabel('Seal Pot Air Pr.(L/R)')), { name: 'Seal Pot Air Pr.', qual: 'L/R' });
  assert.deepEqual(plain(splitLabel('Main Steam Flow (Lead / Lag)')), { name: 'Main Steam Flow', qual: 'Lead/Lag' });
  assert.deepEqual(plain(splitLabel('BLR Load (Lead )')), { name: 'BLR Load', qual: 'Lead' });
  assert.deepEqual(plain(splitLabel('PA / Bottom Press.')), { name: 'PA / Bottom Press.', qual: '' });
  assert.deepEqual(plain(splitValue('1570/1690mmH2O')), { nums: ['1570', '1690'], unit: 'mmH2O' });
  assert.deepEqual(plain(splitValue('28.5 / 29.8%')), { nums: ['28.5', '29.8'], unit: '%' });
  assert.deepEqual(plain(splitValue('6,000 N㎥/h')), { nums: ['6,000'], unit: 'N㎥/h' });
  assert.deepEqual(plain(splitValue('-40 mmH2O')), { nums: ['-40'], unit: 'mmH2O' });
  assert.deepEqual(plain(splitValue('4631/4177/1762')), { nums: ['4631', '4177', '1762'], unit: '' });
  assert.deepEqual(plain(splitValue('3.1 / 0.28㎲/cm')), { nums: ['3.1', '0.28'], unit: '㎲/cm' });
  assert.deepEqual(plain(splitValue('12.5%, Flow : 28000Nm3/h')), { text: '12.5%, Flow : 28000Nm3/h' }, 'mixed values stay as written');
  assert.deepEqual(plain(splitValue('67 bar / 416 ℃')), { text: '67 bar / 416 ℃' });
  assert.deepEqual(plain(splitValue('bar')), { nums: [], unit: 'bar' }, 'a cell with only the unit (no value in the Excel) stays as it is');
  // 모든 값: 숫자+단위로 나누거나 글자 그대로 — 어느 쪽이든 원래 글자가 빠지지 않는다
  let split = 0;
  for (const proc of Object.values(data.procedures)) for (const step of proc.steps) for (const [label, value] of step.data || []) {
    const v = splitValue(value), l = splitLabel(label);
    const back = v.text !== undefined ? v.text : `${v.nums.join('/')}${v.unit}`;
    assert.equal(back.replace(/\s+/g, ''), value.replace(/\s+/g, ''), `${proc.tab} ${step.no}: ${label} = ${value}`);
    assert.equal(`${l.name}${l.qual ? `(${l.qual})` : ''}`.replace(/\s+/g, ''), label.replace(/\s+/g, ''), label);
    if (v.text === undefined) split += 1;
  }
  assert.ok(split >= 380, `almost every value splits into number and unit (${split})`);
  const html = dataHtml([['Seal Pot Air Pr.(L/R)', '1570/1690mmH2O'], ['Upper SA Position', '12.5%, Flow : 28000Nm3/h'], ['X<y>', '1 <b>']], marker(''));
  assert.match(html, /^<dl class="spr-dt">/);
  assert.match(html, /<dt><span>Seal Pot Air Pr\.<small>L\/R<\/small><\/span><\/dt><dd><b>1570<i>\/<\/i>1690<\/b><span>mmH2O<\/span><\/dd>/);
  assert.match(html, /<div class="is-text"><dt><span>Upper SA Position<\/span><\/dt><dd><b>12\.5%, Flow : 28000Nm3\/h<\/b><\/dd><\/div>/, 'mixed values stay as written, in the value column');
  assert.match(html, /<dt><span>X&lt;y&gt;<\/span><\/dt><dd><b>1<\/b><span>&lt;b&gt;<\/span><\/dd>/, 'data text cannot inject HTML');
  assert.match(dataHtml([['Flow(SH1-2/SH2-2/Empty)', '4631/4177/1762']], marker('')), /<dd><b>4631<i>\/<\/i>4177<i>\/<\/i>1762<\/b><\/dd>/, 'no empty unit when there is none');
  assert.match(dataHtml([['NG Flow', '600 N㎥/h']], marker('ng')), /<dt><span><mark>NG<\/mark> Flow<\/span><\/dt>/, 'search marks still work');
  const css = read('efficiency/startup-procedure.css');
  assert.match(css, /\.spr-dt \{[^}]*display: grid; grid-template-columns: minmax\(0, 1fr\) fit-content\(50%\);/, 'left column = names, right column = values (at most half)');
  assert.match(css, /\.spr-dt > div \{ display: contents; \}/, 'one grid for the whole step, so the column line is straight');
  assert.match(css, /\.spr-dt dt \{[^}]*border-right: 1px solid #d3dbe6; background: #f4f6f9;/, 'name column shaded and separated by a line');
  assert.match(css, /\.spr-dt :is\(dt, dd\) \{[^}]*border-bottom: 1px solid #e6ebf2; \}/, 'a line between rows');
  assert.match(css, /\.spr-dt dd \{ display: grid; grid-auto-flow: column; justify-content: start;/, 'values are left-aligned: number, then its unit');
  assert.doesNotMatch(css, /\.spr-dt[^{]*\{[^}]*text-align: right/, 'nothing in the data table is right-aligned');
});

test('the step list on the left starts hidden (12-18), opens from a slim rail and is remembered in this browser', () => {
  const view = read('efficiency/startup-procedure.js');
  assert.match(view, /<div class="spr-toc-head"><span data-spr-toc-label>단계 목록<\/span><button type="button" data-spr-toc-toggle aria-controls="sprToc"/);
  assert.match(view, /<button type="button" class="spr-toc-rail" data-spr-toc-toggle aria-controls="sprToc"/);
  assert.match(view, /toc: saved\.tocOpen === true,/, 'hidden unless the user opened it; the old toc value (true by the old default) is ignored');
  assert.match(view, /writeStore\(\{ tab: state\.key, base: state\.base, tocOpen: state\.toc(?:, follow: state\.follow)?(?:, link: state\.link)?(?:, \.\.\.\(STOP \? \{ stop: stopId \} : \{\}\))? \}\)/);
  assert.match(view, /\$\('\[data-spr-body\]'\)\.classList\.toggle\('is-toc-hidden', !state\.toc\)/);
  const css = read('efficiency/startup-procedure.css');
  assert.match(css, /\.spr-body\.is-toc-hidden \{ grid-template-columns: 30px minmax\(0, 1fr\); \}/);
  assert.match(css, /\.spr-body\.is-toc-hidden \.spr-toc \{ display: none; \}/);
  assert.match(css, /\.spr-toc-rail span \{ writing-mode: vertical-rl;/);
  assert.match(css, /\.spr-body\.is-toc-hidden \.spr-col-data \{ width: 300px; \}/, 'the freed width goes partly to the data column');
});

test('toolbar (TOOLBAR_TIDY_V1): two tidy rows on PC, a top-to-bottom stack on phones, six tabs as 3 x 2 on phones', () => {
  const js = read('efficiency/startup-procedure.js'), css = read('efficiency/startup-procedure.css');
  const bar = js.slice(js.indexOf('<div class="spr-toolbar" data-spr-toolbar>'), js.indexOf('<div class="spr-body" data-spr-body>'));
  assert.ok(bar.indexOf('<div class="spr-base">') < bar.indexOf('<div class="spr-status">') && bar.indexOf('<div class="spr-status">') < bar.indexOf('<div class="spr-find-box">') && bar.indexOf('<div class="spr-find-box">') < bar.indexOf('data-spr-source'), 'base · status · find · source');
  assert.match(bar, /<div class="spr-status">\s*<span class="spr-now" data-spr-now-box hidden>[\s\S]*?<\/span>\s*<span class="spr-hint" id="sprBaseHint">/, 'the now line and the hint share the second row');
  assert.doesNotMatch(bar.slice(bar.indexOf('<div class="spr-base">'), bar.indexOf('<div class="spr-status">')), /data-spr-now-box|data-spr-now-text|id="sprBaseHint"/, 'nothing but the base controls in the first row');
  assert.match(bar, /<div class="spr-find-box">\s*<span class="spr-find-count"[^>]*><\/span>\s*<label class="spr-find">/, 'count sits left of the search box so its right edge lines up');
  assert.match(js, /\$\('\[data-spr-toolbar\]'\)\.classList\.toggle\('is-plain', state\.key === 'upset' \|\| isRef\(state\.key\)\);/);
  assert.match(js, /\$\('\[data-spr-base-label\]'\)\.innerHTML = `기준 시각 <small>\(0분 = \$\{escape\(proc\.baseLabel\)\}\)<\/small>`;/);
  assert.match(js, /\$\('#sprBaseHint'\)\.hidden = Boolean\(info\) \|\| state\.key === 'upset' \|\| isRef\(state\.key\);/, 'no hint on tabs without a base time');
  assert.match(js, /\$\{tabName\(key\)\.split\('·'\)\.map\(\(part, index, all\) => `<span>\$\{escape\(part\)\}/, 'tab names are split after each middle dot so phones can break there');
  assert.match(css, /#efficiencyStartupProcedureView \.spr-tabs button > span \{ display: inline-block; \}/);
  assert.match(css, /\.spr-toolbar \{ display: grid; grid-template-columns: minmax\(0, 1fr\) auto; grid-template-areas: "base source" "status find"; align-items: center;/);
  assert.match(css, /\.spr-toolbar\.is-plain \{ grid-template-areas: "find source"; \}/);
  assert.match(css, /\.spr-base-field \{ display: flex; align-items: center;/, 'PC: the label sits left of the date box, not above it');
  assert.match(css, /#efficiencyStartupProcedureView \.spr-toolbar \{ display: flex; flex-direction: column; align-items: stretch;/, 'phone: one block under another');
  assert.match(css, /#efficiencyStartupProcedureView \.spr-base \{ display: grid; grid-template-columns: minmax\(0, 1fr\) auto auto auto;/);
  assert.match(css, /#efficiencyStartupProcedureView \.spr-base-field > span:first-child \{ grid-column: 1 \/ -1;/, 'phone: the label gets its own full line');
  assert.match(css, /#efficiencyStartupProcedureView \.spr-tabs \{ flex: 1 1 100%; display: grid; grid-template-columns: repeat\(3, minmax\(0, 1fr\)\);/);
  assert.match(css, /#efficiencyStartupProcedureView \.spr-tabs button \{[^}]*white-space: normal;/);
  assert.match(css, /#efficiencyStartupProcedureView \.spr-now-text \{ flex: 1 1 100%;/);
});

test('print / PDF: the current tab as an A4 landscape report on several pages, header repeated, PC only', () => {
  const { data, view } = load();
  const { reportHtml, pdfName } = view.calc;
  const html = reportHtml('cold', '2026-12-19T20:00');
  assert.match(html, /@page \{ size: A4 landscape; margin: 8mm; \}/, 'landscape like the original Excel print setup');
  assert.match(html, /<div class="spr spr-report" data-spr-kind="cold">/);
  assert.match(html, /<h1>Cold Start-up Procedure<\/h1>/);
  assert.match(html, /기준 시각 <b>2026-12-19 \(토\) 20:00<\/b>/);
  assert.match(html, /<thead><tr><th scope="col">시간\(분\)<small> · 예상 시점<\/small><\/th>/, 'one table head (the browser repeats it on every printed page)');
  assert.equal((html.match(/<tr class="spr-step/g) || []).length, data.procedures.cold.steps.length, 'every step, whatever is searched on screen');
  assert.doesNotMatch(html, /spr-data-fold|id="spr-/, 'no phone fold or jump ids in the printout');
  assert.match(html, /<time class="spr-clock"><span>12\/19\(토\)<\/span><b>13:00<\/b><\/time>/, 'expected times are printed when a base time is set');
  assert.doesNotMatch(reportHtml('hot', ''), /spr-clock|기준 시각 <b>/, 'no base time, no expected times');
  assert.equal(pdfName('cold', '2026-12-19T20:00'), '기동정지 절차서 - Cold Start 2026-12-19.pdf');
  assert.equal(pdfName('shutdown', ''), '기동정지 절차서 - Shut Down.pdf');
  assert.match(read('efficiency/startup-procedure.js'), /<h3>기동\/정지 절차서<\/h3>/, 'page title matches the 절차서 sub-menu');
  const viewJs = read('efficiency/startup-procedure.js');
  assert.match(viewJs, /<button type="button" data-spr-preview>출력 미리보기<\/button>\s*<button type="button" class="spr-primary" data-spr-print>인쇄<\/button>\s*<button type="button" data-spr-pdf>PDF 저장<\/button>/);
  assert.match(viewJs, /const PDF_TOOLS = \{ canvas: '\/efficiency\/vendor\/html2canvas\.min\.js', pdf: '\/efficiency\/vendor\/jspdf\.umd\.min\.js' \};/, 'same-site PDF tools, loaded only when pressed');
  assert.match(viewJs, /new root\.jspdf\.jsPDF\(\{ orientation: 'landscape', unit: 'mm', format: 'a4', compress: true \}\)/);
  assert.match(viewJs, /repeat = tables\.find\(table => end > table\.head\[1\] \+ 0\.5 && end < table\.bottom - 0\.5\)\?\.head \|\| null;/, 'PDF pages after the first start with the head of the table that was cut (several tables on the reference tabs)');
  const css = read('efficiency/startup-procedure.css');
  assert.match(css, /\.spr-report \.spr-step \{ break-inside: avoid; page-break-inside: avoid; \}/, 'a step is not split between printed pages');
  assert.match(css, /#efficiencyStartupProcedureView \.spr-print,/, 'phones hide the print buttons');
  for (const page of ['index.html', 'mobile-app/index.html']) {
    const html = read(page);
    assert.match(html, /\/efficiency\/startup-procedure\.css\?v=20261225-v10"/, page);
    assert.match(html, /\/efficiency\/startup-procedure\.js\?v=20261225-v8"/, page);
  }
  for (const file of ['efficiency/vendor/html2canvas.min.js', 'efficiency/vendor/jspdf.umd.min.js']) assert.ok(fs.statSync(new URL(file, root)).size > 100000, file);
});

test('each operating-data row stays on one line: the label font shrinks to fit (screen, preview, print and PDF)', () => {
  const view = read('efficiency/startup-procedure.js');
  const css = read('efficiency/startup-procedure.css');
  // 스크립트가 잰 다음(.is-fit)에만 한 줄로 — 스크립트가 없으면 예전처럼 줄을 바꿔 다 보인다
  assert.match(css, /\.spr-dt\.is-fit dt > span \{ white-space: nowrap; \}/);
  assert.match(css, /\.spr-dt:not\(\.is-fit\) dd b, \.spr-dt\.is-fit > div\.is-wrap :is\(dt > span, dd b\) \{ white-space: normal; \}/, 'only a row that cannot fit even at the smallest size wraps');
  assert.match(css, /\.spr-dt dt small \{[^}]*font-size: \.875em; \}/, 'L/R shrinks together with its name');
  assert.match(css, /\.spr-dt dd span \{[^}]*font-size: \.875em;/);
  assert.match(view, /function fitDataRows\(scope, \{ min = 8 \} = \{\}\)/);
  assert.match(view, /const stuckValues = shrink\('value'\);[^\n]*\n\s+const stuckNames = shrink\('name'\);/, 'value column first, then names');
  assert.match(view, /new Set\(\[\.\.\.stuckValues, \.\.\.stuckNames\]\)\.forEach\(row => row\.classList\.add\('is-wrap'\)\);/, 'only then two lines');
  assert.doesNotMatch(view, /<wbr>/, 'no forced break points inside a row');
  // 다시 맞추는 때: 표를 그린 뒤, 표 폭이 바뀔 때(창 크기·단계 목록 숨김), 휴대폰에서 운전 데이터를 펼칠 때, 출력 문서를 만들 때
  assert.match(view, /new root\.ResizeObserver\(/);
  assert.match(view, /panel\.addEventListener\('toggle', event => \{ if \(event\.target\.matches\?\.\('\.spr-data-fold'\) && event\.target\.open\) fitDataRows\(event\.target\); \}, true\);/);
  assert.equal((view.match(/fitReport\(/g) || []).length, 4, 'print, PDF and preview all fit the rows before laying out pages');
  assert.match(view, /fitDataRows\(doc\.querySelector\('\.spr-report'\), \{ min: 7 \}\)/);
});

test("'비정상 운전' tab: manual chapter 6 Operation Upsets (Korean translation) word for word, as 구분 | 증상 | 조치 사항", () => {
  const { upset, upsetFrozen, view } = load();
  assert.deepEqual(upset.sections.map(section => section.no), ['6.1', '6.2', '6.2.1', '6.2.2', '6.2.3', '6.2.4', '6.2.5', '6.3', '6.4', '6.5']);
  const tubes = upset.sections.filter(section => section.symptoms);
  assert.deepEqual(tubes.map(section => section.no), ['6.2.1', '6.2.2', '6.2.3', '6.2.4', '6.2.5'], 'tube damage = symptoms and actions');
  assert.deepEqual(tubes.map(section => section.symptoms.items.length), [8, 8, 2, 2, 3]);
  assert.deepEqual(tubes.map(section => section.actions.length), [6, 7, 1, 3, 5]);
  const all = JSON.stringify(upset);
  for (const text of ['주증기와 보일러 급수의 질량유량 차이 10 t/h가 5분 넘게 기록되면 튜브 손상으로 볼 수 있다.', 'Spiess Valve를 즉시 닫는다.',
    'HP Bypass Valve로 보일러 압력을 낮춘다(2 bar/min).', '보일러 급수 펌프가 트립되면 예비 급수 펌프가 늦어도 60초 안에 전체 운전을 넘겨받아야 한다.',
    '운전 이상 시 운전원이 현재 운전 상태를 명확히 파악하지 못한 경우에는 어떠한 위험도 감수하지 말고 발전소를 트립시켜야 한다.',
    "'장기 정지(Shut-Down for a longer Period)' 절에 따라 정지 운전을 계속한 뒤 냉각 운전을 한다."]) assert.ok(all.includes(text), text);
  const station = upset.sections.find(section => section.no === '6.5').body.find(block => block.k === 'lists').lists;
  assert.deepEqual(station.map(list => [list.head, list.items.length]), [['UPS(무정전 전원) 연결', 9], ['EPS(비상 전원) 연결', 5], ['계기용 공기(Instrument Air) 연결 (1회 소비분)', 1]]);
  assert.equal(upset.notes.length, 5, 'translator notes kept');
  assert.equal(upsetFrozen, true);
  // 탭·화면
  const js = read('efficiency/startup-procedure.js');
  assert.match(js, /const KEYS = \[\.\.\.PROC_KEYS, \.\.\.REF_KEYS, \.\.\.\(UPSET \? \['upset'\] : \[\]\)(?:, \.\.\.\(STOP \? \['stop'\] : \[\]\))?\];/, 'reference tabs after Shut Down, then 비정상 운전 (12-25: 비상 정지 계획 after it)');
  assert.match(js, /const UPSET_TAB = '비정상 운전';/);
  assert.match(js, /\$\('\.spr-base'\)\.hidden = state\.key === 'upset'(?: \|\| isRef\(state\.key\))?;/, 'no base time for a list without times');
  assert.match(js, /const listName = upset \? '항목 목록' : (?:ref \? '표 목록' : )?'단계 목록';\n\s+panel\.querySelectorAll\('\[data-spr-toc-label\]'\)\.forEach/, 'list name follows the tab, open or folded');
  assert.match(js, /class="spr-toc-rail"[^>]*>\$\{chevron\('right'\)\}<span data-spr-toc-label>단계 목록<\/span>/);
  // 출력: 같은 A4 가로, 구분 | 증상 | 조치 사항
  const html = view.calc.reportHtml('upset', '');
  assert.match(html, /<thead><tr><th scope="col">구분<\/th><th scope="col">증상<\/th><th scope="col">조치 사항<\/th><\/tr><\/thead>/);
  assert.equal((html.match(/class="spr-step spr-up-row/g) || []).length, 10);
  assert.match(html, /<td class="spr-up-body" colspan="2">/, 'sections without symptoms span both columns');
  assert.match(html, /<p class="spr-report-kicker">기동\/정지 절차서 · 비정상 운전<\/p>/);
  assert.equal(view.calc.pdfName('upset', ''), '기동정지 절차서 - 비정상 운전.pdf');
  for (const page of ['index.html', 'mobile-app/index.html']) {
    const text = read(page);
    const data = text.indexOf('/efficiency/startup-upsets-data.js?v=20261218-v1'), viewFile = text.indexOf('/efficiency/startup-procedure.js');
    assert.ok(data > 0 && viewFile > data, `${page}: upset data loads before the view`);
  }
  const css = read('efficiency/startup-procedure.css');
  assert.match(css, /\.spr\[data-spr-kind="upset"\] \{ --spr-tone: #6d28d9;/);
  assert.match(css, /\.spr-up-row > \[data-label\]::before \{ content: attr\(data-label\);/, 'phone cards label 증상 · 조치 사항');
});

test('now step (NOW_MARKER_V1): the step whose expected time has come, with the wait to the next step', () => {
  const { data, view } = load();
  const { nowStep, waitText, parseBase, reportHtml } = view.calc;
  const base = parseBase('2026-12-19T20:00'), wall = text => Date.parse(text + ':00Z'), steps = data.procedures.cold.steps;
  const at = text => plain(nowStep(steps, base, wall(text)));
  const before = at('2026-12-19T12:00');
  assert.equal(before.state, 'before');
  assert.equal(waitText(before.wait), '1시간', '12:00 → first step at -420분 (13:00)');
  const draft = at('2026-12-19T19:12');
  assert.deepEqual([draft.state, draft.index, steps[draft.index].min, waitText(draft.wait)], ['now', 2, -50, '8분'], '19:12 = -48분: -50분 단계 진행 중, 다음(-40분 = 19:20)까지 8분');
  assert.match(steps[draft.index].name, /사전점검/);
  assert.deepEqual(at('2026-12-19T20:00').index, 8, '0분 = the base step');
  assert.deepEqual(at('2026-12-19T22:20').index, steps.findIndex(step => step.min === 140), '22:20 = +140분');
  assert.equal(at('2026-12-20T13:31').state, 'done', 'two hours after the last step (930분 = 12/20 11:30)');
  assert.equal(nowStep(steps, null, wall('2026-12-19T22:20')), null, 'no base time, no marker');
  assert.deepEqual(['25', '100', '1500', '0.2'].map(Number).map(waitText), ['25분', '1시간 40분', '1일 1시간', '1분']);
  assert.doesNotMatch(reportHtml('cold', '2026-12-19T20:00'), /spr-now/, 'the printout never shows the now marker');
  const js = read('efficiency/startup-procedure.js'), css = read('efficiency/startup-procedure.css');
  assert.match(js, /function renderSteps\(\) \{ drawSteps\(\); paintNow\(\); \}/);
  assert.match(js, /follow: saved\.follow !== false/, 'follow is on unless turned off in this browser');
  assert.match(js, /if \(follow && moved && state\.follow && row\) row\.scrollIntoView\(\{ block: 'start', behavior: 'smooth' \}\);/, 'scrolls only when the step changes by the clock');
  assert.match(js, /root\.setInterval\(nowTick, 15000\);/);
  assert.match(js, /editor\?\.editing === state\.key \? null/, 'hidden while editing');
  assert.match(css, /\.spr-step\.is-now > :first-child \{ box-shadow: inset 4px 0 0 #7c3aed; \}/);
  assert.match(css, /\.spr-now\[hidden\], \.spr-now \[hidden\], \.spr-hint\[hidden\] \{ display: none !important; \}/);
});

/* 참고 탭(REF_TABS_V1) · CURVE 0시 연동(PROC_BASE_LINK_V1), 12-18 */
function loadWithReference() {
  const sandbox = { document: { readyState: 'complete', getElementById: () => null, querySelector: () => null } };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  for (const file of ['startup-procedure-data.js', 'startup-upsets-data.js', 'startup-reference-data.js', 'startup-procedure.js']) vm.runInContext(read(`efficiency/${file}`), sandbox);
  return { ref: plain(sandbox.GSStartupReferenceData), view: sandbox.GSStartupProcedure, frozen: Object.isFrozen(sandbox.GSStartupReferenceData.docs.records.tables[0].rows[0]) };
}

test("reference tabs (REF_TABS_V1): the Excel sheets 'BLR & TBN Condition' and 'TBN Rolling, Tie-in, Tie-out 조건' as they are, view only", () => {
  const { ref, view, frozen } = loadWithReference();
  assert.ok(frozen);
  assert.deepEqual([...view.calc.KEYS], ['cold', 'hot', 'shutdown', 'cond', 'records', 'upset'], 'after Shut Down, 비정상 운전 last');
  const { cond, records } = ref.docs;
  assert.deepEqual([cond.tab, records.tab], ['BLR & TBN Condition', 'TBN Rolling·Tie-in·Tie-out']);
  assert.deepEqual(cond.tables.map(table => [table.title, table.rows.length]), [['BLR Condition & Ramp Rate Condition', 3], ['TBN Rolling Condition', 6]]);
  assert.deepEqual(records.tables.map(table => [table.title, table.rows.length]), [['1. TBN Rolling 조건', 37], ['2. Tie-in 조건', 45], ['3. Tie-Out 조건', 29]], 'Rolling 37 · Tie-in 45 · Tie-out 29');
  // 병합 칸 그대로: 'BLR Ramp Rate'는 5칸, 3%/min은 세 줄, Cold는 두 줄(N6·N5), N6 케이싱 온도는 HP·IP 두 칸
  assert.deepEqual(cond.tables[0].head[0][3], { t: 'BLR Ramp Rate', c: 5 });
  assert.deepEqual(cond.tables[0].rows[0][4], { t: '3%/min\n(BLR Master: 2%/min)', c: 2, r: 3 });
  assert.deepEqual(cond.tables[1].rows[0].slice(0, 4), [{ t: 'Cold', c: 2, r: 2 }, 'N6', '50min', { t: '< 130', c: 2 }]);
  assert.deepEqual(cond.tables[1].head[1], ['HP', 'IP', { t: 'TBN 입구 압력(bara)', c: 2 }, 'TBN 입구 온도(℃)']);
  // 실적 표: 날짜는 YYYY-MM-DD, 머리 빈칸은 '날짜', TBN Casing Temp는 HP TBN·IP TBN 두 칸
  assert.deepEqual(records.tables[0].rows[0], ['2026-06-11', 'Tayozhnoe', '#1', '30', '100', '498', '124', '9', '492', 'Hot', 'N1', '477', '401', '#2', '7.8', '8.3', '36.3', '7.1']);
  assert.deepEqual(records.tables[0].head[0][0], { t: '날짜', r: 2 });
  assert.deepEqual(records.tables[0].head[1], ['HP TBN', 'IP TBN']);
  assert.equal(records.tables[1].head[0][1], 'BLR Master(%)\n#1 : #2');
  assert.deepEqual(records.tables[2].rows.at(-1).slice(0, 4), ['2019-08-19', '30 : 90', '101', '119 : 239']);
  const width = row => row.reduce((sum, cell) => sum + (typeof cell === 'object' ? cell.c || 1 : 1), 0);
  for (const table of [...cond.tables, ...records.tables]) {
    const grid = width(table.head[0]); // 첫 머리 줄의 칸 수(병합 포함) = 표의 열 수
    // 줄 병합이 없는 표는 모든 줄이 같은 열 수
    if (!table.rows.some(row => row.some(cell => typeof cell === 'object' && cell.r > 1))) table.rows.forEach(row => assert.equal(width(row), grid, `${table.title}: every row as wide as the head`));
  }
  assert.deepEqual(records.tables.map(table => width(table.head[0])), [18, 12, 13]);
  // 화면·출력 표: rowspan·colspan, 칸 안 줄바꿈은 <br>
  const html = view.calc.refTableHtml('cond', ref.docs.cond.tables[0], 0);
  assert.match(html, /<th colspan="2" rowspan="2">Start up<br>구분<\/th>/);
  assert.match(html, /<td colspan="2" rowspan="3">3%\/min<br>\(BLR Master: 2%\/min\)<\/td>/);
  const report = view.calc.reportHtml('records', '');
  assert.equal((report.match(/<table class="spr-ref-table">/g) || []).length, 3);
  assert.equal((report.match(/<tbody>/g) || []).length, 3);
  assert.match(report, /<p class="spr-report-kicker">기동\/정지 절차서 · TBN Rolling·Tie-in·Tie-out<\/p><h1>TBN Rolling, Tie-in, Tie-out 조건<\/h1>/);
  assert.equal(view.calc.pdfName('cond', ''), '기동정지 절차서 - BLR & TBN Condition.pdf');
  assert.equal(view.calc.pdfName('records', '2026-12-20T12:00'), '기동정지 절차서 - TBN Rolling, Tie-in, Tie-out 조건.pdf');
  // 화면: 기준 시각·수정 단추 없음, 찾기는 줄 단위(병합 표는 표 전체), 목록 이름 '표 목록'
  const js = read('efficiency/startup-procedure.js'), css = read('efficiency/startup-procedure.css');
  assert.match(js, /const rows = query && !refMerged\(table\) \? table\.rows\.filter\(\(row, i\) => texts\[i\]\.includes\(query\)\) : table\.rows;/);
  assert.match(css, /\.spr\[data-spr-kind="cond"\] \.spr-edit-slot, \.spr\[data-spr-kind="records"\] \.spr-edit-slot \{ display: none; \}/, 'view only');
  for (const page of ['index.html', 'mobile-app/index.html']) {
    const text = read(page);
    const data = text.indexOf('/efficiency/startup-reference-data.js?v=20261218-v1'), viewFile = text.indexOf('/efficiency/startup-procedure.js');
    assert.ok(data > 0 && data < viewFile, `${page}: reference data before the view`);
  }
});

test('Cold·Hot base time follows the CURVE 0시 (PROC_BASE_LINK_V1): 0시 + 보일러 점화 hr, on by default, a typed time turns it off for that tab', () => {
  const js = read('efficiency/startup-procedure.js'), curve = read('efficiency/startup-shutdown.js');
  assert.match(js, /const LINK_KEYS = \['cold', 'hot'\];/);
  assert.match(js, /link: Object\.fromEntries\(LINK_KEYS\.map\(key => \[key, saved\.link\?\.\[key\] !== false\]\)\)/, 'on by default, remembered per tab');
  assert.match(js, /return \{ value: new Date\(zero \+ hours \* 3600000\)\.toISOString\(\)\.slice\(0, 16\), zero: live\.baseTime, hours, title: live\.title \};/, 'CURVE 0시 + 보일러 점화 hr');
  assert.match(js, /const baseOf = key => linked\(key\)\?\.value \?\? state\.base\[baseKey\(key\)\] \?\? '';/); // 비상 정지 계획(STOP_PLANS_V1)은 상황마다 기준 시각
  assert.doesNotMatch(js.replace(/state\.base\[state\.key\] = /g, ''), /state\.base\[state\.key\]/, 'every read goes through baseOf');
  assert.match(js, /if \(LINK_KEYS\.includes\(state\.key\)\) state\.link\[state\.key\] = false; \/\/ 직접 적으면/);
  assert.match(js, /root\.addEventListener\('gs-startup-base', \(\) => \{ if \(!panel\.hidden && LINK_KEYS\.includes\(state\.key\)\) \{ renderBase\(\); renderSteps\(\); \} \}\);/);
  assert.match(js, /if \(view === VIEW\) root\.GSStartupShutdown\?\.ensureStartupPlan\?\.\(\);/, 'opens the latest CURVE plan if none is open yet');
  assert.match(curve, /root\.GSStartupShutdown\.startupBase = \(\) => M\.isBaseTime\?\.\(state\.plan\.baseTime\) \? Object\.freeze\(\{/);
  assert.match(curve, /function applyPlan[\s\S]*?renderAll\(\);\n      announceBase\(\);\n      return aligned;/, 'tells the procedure when a plan opens');
});
