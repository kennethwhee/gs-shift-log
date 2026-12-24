// 효율팀 > 기동/정지 편집 도구 (EDIT_TOOLS_V1): 되돌리기·다시 하기, Ctrl+S, 복사해서 새로, 주요 작업 메모 넓게, 그래프 누르면 그 칸으로
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { DatabaseSync } from 'node:sqlite';
import { onRequest } from '../functions/api/startup-plans.js';

const root = new URL('../', import.meta.url);
const read = path => fs.readFileSync(new URL(path, root), 'utf8');
function loadModel() {
  const context = { console };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(read('efficiency/startup-plan-model.js'), context);
  return context.GSStartupPlanModel;
}
/* 화면 없이 되돌리기만: plan 객체를 바꾸고 note(묶음 이름)를 부르는 흉내 */
function harness(M, start = { a: 1 }) {
  let plan = structuredClone(start), clock = 0, writes = 0;
  const history = M.createHistory({
    read: () => JSON.stringify(plan),
    write: json => { plan = JSON.parse(json); writes++; history.note('ignored-while-restoring'); },
    now: () => clock, limit: 5
  });
  history.reset();
  return {
    history, get plan() { return plan; }, get writes() { return writes; },
    set(patch, group = '', advance = 100) { clock += advance; plan = { ...plan, ...patch }; history.note(group); }
  };
}

test('undo keeps one step per field while typing, a new step for buttons and other fields', () => {
  const M = loadModel();
  const h = harness(M);
  h.set({ a: 5 }, 'type:temp:3'); h.set({ a: 55 }, 'type:temp:3'); h.set({ a: 550 }, 'type:temp:3');
  h.set({ b: 1 }, 'type:temp:4');
  h.set({ c: 1 }, 'click:7');
  assert.equal(h.history.canUndo(), true);
  assert.equal(h.history.undo(), true); assert.deepEqual(h.plan, { a: 550, b: 1 }, 'the button step goes first');
  assert.equal(h.history.undo(), true); assert.deepEqual(h.plan, { a: 550 }, 'the next field is its own step');
  assert.equal(h.history.undo(), true); assert.deepEqual(h.plan, { a: 1 }, '5 → 55 → 550 in one cell is one step');
  assert.equal(h.history.undo(), false, 'nothing more to undo');
  assert.equal(h.history.redo(), true); assert.deepEqual(h.plan, { a: 550 });
  assert.equal(h.history.canRedo(), true);
  h.set({ d: 1 }, 'click:8');
  assert.equal(h.history.canRedo(), false, 'a new change drops the redo steps');
});

test('typing pauses and drags: 2 s apart starts a new step, a drag stays one step until released', () => {
  const M = loadModel();
  const h = harness(M);
  h.set({ a: 2 }, 'type:memo', 100); h.set({ a: 3 }, 'type:memo', 2500);
  h.history.undo(); assert.deepEqual(h.plan, { a: 2 }, 'a long pause makes a new step');
  h.history.undo(); assert.deepEqual(h.plan, { a: 1 });
  const d = harness(M);
  d.set({ a: 10 }, 'drag:9', 100); d.set({ a: 20 }, 'drag:9', 5000); d.set({ a: 30 }, 'drag:9', 5000);
  d.history.undo(); assert.deepEqual(d.plan, { a: 1 }, 'a whole drag is undone at once');
  const c = harness(M);
  c.set({ a: 2 }, 'type:x'); c.history.cut(); c.set({ a: 3 }, 'type:x');
  c.history.undo(); assert.deepEqual(c.plan, { a: 2 }, 'leaving the field (change) cuts the step');
});

test('undo restores without recording itself, keeps a limit, and rebase keeps steps after saving', () => {
  const M = loadModel();
  const h = harness(M);
  for (let i = 2; i <= 9; i++) h.set({ a: i }, 'click:' + i);
  let steps = 0;
  while (h.history.undo()) steps++;
  assert.equal(steps, 5, 'only the last 5 steps (limit) are kept');
  assert.deepEqual(h.plan, { a: 4 });
  assert.equal(h.history.canRedo(), true, 'the restore itself did not clear redo');
  const s = harness(M);
  s.set({ a: 2 }, 'click:1');
  s.history.rebase(); // 저장 직후 서버 모양으로 바뀌어도 단계는 남는다
  assert.equal(s.history.canUndo(), true);
  s.history.reset(); // 다른 계획을 열면 처음부터
  assert.equal(s.history.canUndo(), false);
});

test('both screens show 되돌리기·다시 하기·복사해서 새로 next to [저장] (PC only) and bind Ctrl+Z / Ctrl+Y / Ctrl+S', () => {
  const view = read('efficiency/startup-shutdown.js');
  const stop = read('efficiency/shutdown-plan.js');
  const css = read('efficiency/startup-shutdown.css');
  assert.match(view, /const editTools = prefix => `<div class="ssp-edit-tools"[\s\S]*?data-\$\{prefix\}-undo[\s\S]*?data-\$\{prefix\}-redo[\s\S]*?data-\$\{prefix\}-copy/);
  // HEADER_SIMPLE_V1(12-24): 편집 도구는 계획 줄 오른쪽 [저장] 바로 앞, 상태 줄에는 글만
  assert.match(view, /\$\{editTools\('ssp'\)\}\s*<button type="button" class="ssp-primary" data-ssp-save>저장<\/button>/);
  assert.match(view, /<div class="ssp-statusbar"><p class="ssp-status" data-ssp-status[^>]*><\/p><\/div>/);
  assert.match(stop, /\$\{edit\.editTools\('ssd'\)\}` : `[\s\S]*?`\}\s*<button type="button" class="ssp-primary" data-ssd-save>저장<\/button>/);
  assert.match(stop, /<div class="ssp-statusbar"><p class="ssp-status" data-ssd-status[^>]*><\/p><\/div>/);
  assert.match(css, /@media \(max-width: 768px\) \{[^}]*\.ssp-edit-tools \{ display: none !important; \}/, 'phones cannot save, so no edit tools');
  // 모든 입력은 renderStatus를 지나므로 거기서 단계를 남긴다
  assert.match(view, /function renderStatus\(\) \{\s*history\.note\(editGroup\);/);
  assert.match(stop, /function renderStatus\(\) \{\s*history\.note\(editGroup\);/);
  // 단축키: 한글 입력 중에도 같은 자리 키(event.code)로, 표 밖의 글 칸은 브라우저 되돌리기
  assert.match(view, /function bindEditKeys\(pane, \{ active, undo, redo, save \}\)/);
  assert.match(view, /\(\{ KeyZ: 'z', KeyY: 'y', KeyS: 's' \}\)\[event\.code\]/);
  assert.match(view, /const ownText = Boolean\(target\.matches\?\.\('textarea, input\[type="text"\]:not\(\[data-r\]\)'\)\);/);
  assert.match(view, /active: \(\) => visible\(\) && state\.top === 'startup' && !isPhone\(\)/);
  assert.match(stop, /edit\.bindEditKeys\(pane, \{/);
  // Ctrl+S는 저장 버튼을 누를 수 있을 때만
  assert.match(view, /function saveByKey\(\) \{ if \(!\$\('save'\)\.disabled\) void save\(\); \}/);
  // 저장 직후는 단계를 이어 가고, 다른 계획·새 계획은 처음부터
  assert.match(view, /applyPlan\(payload\.item, savedPlan, \{ keepHistory: true \}\);/);
  assert.match(stop, /applyPlan\(payload\.item, savedPlan, \{ keepHistory: true \}\);/);
  assert.match(view, /if \(keepHistory\) history\.rebase\(\); else \{ history\.reset\(\); range\.reset\(\); \}/);
  // 붙여넣기가 칸마다 일으키는 input은 한 단계로(사람이 친 글자만 'type:' 묶음)
  assert.match(view, /panel\.addEventListener\('input', event => \{ if \(event\.isTrusted && ownPane\(event\.target\)\) editGroup = 'type:' \+ focusKey\(event\.target\); \}, true\);/);
  assert.match(view, /panel\.addEventListener\('paste', event => \{ if \(ownPane\(event\.target\)\) editGroup = 'paste:' \+ \(\+\+editSeq\); \}, true\);/);
});

test('복사해서 새로 opens an unsaved copy: (복사) title, today, done marks cleared, original untouched', () => {
  const view = read('efficiency/startup-shutdown.js');
  const stop = read('efficiency/shutdown-plan.js');
  for (const source of [view, stop]) {
    assert.match(source, /function copyPlan\(\) \{\s*if \(!state\.current\) return;/);
    assert.match(source, /copy\.title = `\$\{String\(copy\.title \|\| ''\)\.trim\(\)\} \(복사\)`\.trim\(\)\.slice\(0, 100\);/);
    assert.match(source, /copy\.documentDate = todayKst\(\);/);
    assert.match(source, /state\.current = null;/);
    assert.match(source, /history\.reset\(\);\s*renderAll\(\);/);
  }
  assert.match(view, /\(copy\.sand\?\.rows \|\| \[\]\)\.forEach\(row => \{ row\.done = false; delete row\.actual; delete row\.actualAt; \}\);/, '입고 완료 marks and measured stock (SAND_ACTUAL_V1, with its 운영정보 hour) start over');
  assert.match(view, /state\.saved = M\.withDefaults\(M\.newPlan\(copy\.unit, todayKst\(\)\)\);/, 'the copy shows as a new unsaved plan');
});

test('clicking the chart jumps to the cell that holds the value; printouts have no click targets', () => {
  const view = read('efficiency/startup-shutdown.js');
  const stop = read('efficiency/shutdown-plan.js');
  const css = read('efficiency/startup-shutdown.css');
  assert.match(view, /class="ssp-goto ssp-pt" data-goto="cell:\$\{item\.key\}:\$\{hour\}"/, 'line points → grid cell');
  assert.match(view, /\$\{forPrint \? '' : ` class="ssp-goto" data-goto="cell:\$\{item\.key\}:\$\{hour\}"`\}><title>/, 'bars → grid cell');
  assert.match(view, /\$\{forPrint \? '' : `<g class="ssp-goto" data-goto="event:\$\{hour\}">`\}<rect/, 'work boxes → memo cell');
  assert.match(view, /return forPrint \? line : `<g class="ssp-goto" data-goto="meta:\$\{mark\.key\}">\$\{line\}<\/g>`;/, '보일러 점화·연료 전환·Tie-in labels → their boxes');
  assert.match(view, /const refIndex = forPrint \? \[\] : refLookup\(plan, M\.notePlacement\(plan\)\.anchored\);/, 'yellow boxes → their 참고 사항 box');
  assert.match(view, /goto: forPrint \? null : arrowLookup\(plan\)/, 'typed arrows → their row');
  assert.match(stop, /goto: forPrint \|\| !edit \? null : edit\.arrowLookup\(plan\)/);
  assert.match(stop, /class="ssp-goto ssp-pt" data-goto="cell:\$\{item\.key\}:\$\{hour\}"><circle/);
  assert.match(view, /function goTo\(spec\) \{[\s\S]*?M\.MILESTONES\.find\(item => state\.plan\[item\.key\] === Number\(a\)\)/, 'an auto-only work box opens the 주요 시점 box');
  assert.match(view, /function revealField\(el\) \{[\s\S]*?scrollIntoView\(\{ block: 'center', inline: 'center', behavior: 'smooth' \}\);[\s\S]*?if \(!isPhone\(\)\) \{/);
  assert.match(css, /\.ssp-chart svg \* \{ pointer-events: none; \}\n\.ssp-chart svg \.ssp-goto, \.ssp-chart svg \.ssp-goto \* \{ pointer-events: auto; \}/, 'grid and dashed lines let clicks through');
  assert.match(css, /\.ssp \.is-flash \{ animation: ssp-flash 2\.2s/);
});

test('arrow and yellow-box lookups find the row the user typed, skipping sand arrows', () => {
  const view = read('efficiency/startup-shutdown.js');
  const start = view.indexOf('function arrowLookup(plan)');
  const end = view.indexOf('/* ---------------- 편집 도구(EDIT_TOOLS_V1');
  const context = { finite: value => typeof value === 'number' && Number.isFinite(value) };
  vm.createContext(context);
  vm.runInContext(view.slice(start, end) + '; this.arrowLookup = arrowLookup; this.refLookup = refLookup;', context);
  const plan = { arrows: [{ from: 9, to: 0, text: ' Bed 형성 ' }, { from: 3, to: 5, text: 'A' }, { from: 3, to: 5, text: 'A' }],
    noteBoxes: [{ hour: null, text: 'loose' }, { hour: 9, text: ' 둘째 ' }, { hour: 0, text: '첫째' }] };
  const goto = context.arrowLookup(plan);
  assert.equal(goto({ from: 0, to: 9, text: 'Bed 형성' }), 'arrow:0', 'customArrows turns 9→0 into 0→9');
  assert.equal(goto({ from: 3, to: 5, text: 'A' }), 'arrow:1');
  assert.equal(goto({ from: 3, to: 5, text: 'A' }), 'arrow:2', 'the same arrow twice maps to both rows');
  assert.equal(goto({ from: 0, to: 9, text: '유동사', tons: 30 }), '', 'sand arrows have no row');
  assert.deepEqual([...context.refLookup(plan, [{ hour: 0, text: '첫째' }, { hour: 9, text: '둘째' }])], [2, 1]);
});

test('the 주요 작업 메모 cell opens wide while typing (PC), to the left at the right edge', () => {
  const view = read('efficiency/startup-shutdown.js');
  const css = read('efficiency/startup-shutdown.css');
  assert.match(view, /const WIDE_MEMO = 300;/);
  assert.match(view, /cell\.classList\.toggle\('is-wide-left', room < WIDE_MEMO \+ 6\);/);
  assert.match(view, /bindWideMemo\(panel\);/, 'one listener covers 기동 and 정지 tables');
  assert.match(css, /\.ssp \.ssp-grid \.ssp-row-events input:focus \{ position: absolute; top: 0; left: 0; width: 300px;/);
  assert.match(css, /\.ssp \.ssp-grid \.ssp-row-events td\.is-wide-left input:focus \{ left: auto; right: 0; \}/);
  assert.match(css, /\.ssp-grid \.ssp-row-events input \{ text-overflow: ellipsis; \}/, 'long memos show … when not editing');
});

/* ---------------- 2차: 일정 밀기·여러 칸 채우기·점 끌기·저장 이력 ---------------- */
const basePlan = M => M.withDefaults({ ...M.newPlan('unit2', '2026-12-18'), baseTime: '2026-12-20T13:00',
  series: { output: { '4': 85, '5': 90, '19': 170 }, temp: { '5': 350, '6': 390 }, load1: {}, load2: {} }, events: { '5': 'A', '8': 'B' },
  ignitionHour: 0, fuelSwitchHour: 9, tieInHour: 16, noteBoxes: [{ hour: 9, text: 'x' }, { hour: null, text: 'y' }],
  arrows: [{ from: 0, to: 9, text: 'arr' }], clockEdits: { '6': { time: '19:30' }, '2': { date: '2026-12-21' } } });

test('일정 밀기 moves values, memos, 주요 시점, yellow boxes, arrow ends and columns from an hour on', () => {
  const M = loadModel();
  const plan = basePlan(M);
  const result = M.shiftHours(plan, 5, 2);
  assert.equal(result.ok, true);
  const plain = value => JSON.parse(JSON.stringify(value));
  assert.deepEqual(plain(plan.series.output), { '4': 85, '7': 90, '21': 170 }, 'values from 5hr move by +2, earlier ones stay');
  assert.deepEqual(plain(plan.series.temp), { '7': 350, '8': 390 });
  assert.deepEqual(plain(plan.events), { '7': 'A', '10': 'B' });
  assert.deepEqual([plan.ignitionHour, plan.fuelSwitchHour, plan.tieInHour], [0, 11, 18], '보일러 점화 at 0 stays, the others move');
  assert.deepEqual(plain(plan.noteBoxes), [{ hour: 11, text: 'x' }, { hour: null, text: 'y' }]);
  assert.deepEqual(plain(plan.arrows), [{ from: 0, to: 11, text: 'arr' }], 'an arrow across the hour stretches');
  assert.deepEqual(plain(plan.clockEdits), { '2': { date: '2026-12-21' }, '8': { time: '21:30' } }, 'an edited 19:30 moves with its column to 21:30');
  assert.deepEqual([plan.hourFrom, plan.hourTo, M.hours(plan).length], [-4, 21, 26], 'the empty 5·6hr columns stay in the table');
});

test('일정 밀기 back asks before overwriting, keeps 0hr, follows the column spacing and refuses bad ranges', () => {
  const M = loadModel();
  const plain = value => JSON.parse(JSON.stringify(value));
  const plan = M.withDefaults({ ...M.newPlan('unit2', ''), series: { output: { '3': 1, '5': 2 }, temp: {}, load1: {}, load2: {} } });
  const before = JSON.stringify(plan);
  const conflict = M.shiftHours(plan, 5, -2);
  assert.equal(conflict.conflict, true);
  assert.deepEqual(plain(conflict.hours), [3]);
  assert.equal(JSON.stringify(plan), before, 'nothing changes until confirmed');
  assert.equal(M.shiftHours(plan, 5, -2, { overwrite: true }).ok, true);
  assert.deepEqual(plain(plan.series.output), { '3': 2 });
  const early = M.withDefaults({ ...M.newPlan('unit2', ''), series: { output: { '0': 5 }, temp: {}, load1: {}, load2: {} } });
  assert.equal(M.shiftHours(early, -2, 1).ok, true);
  assert.ok(M.hours(early).includes(0), '0hr column always stays');
  assert.deepEqual(plain(early.series.output), { '1': 5 });
  const stop = M.shutdownWithDefaults({ ...M.newShutdownPlan('unit1', ''), hours: Array.from({ length: 33 }, (_, i) => -16 + i * 2), hourFrom: -16, hourTo: 48, events: { '24': '자연 냉각' } });
  assert.equal(M.shiftHours(stop, 24, 4).ok, true);
  assert.deepEqual(plain(M.hours(stop).filter(hour => hour >= 20 && hour <= 32)), [20, 22, 24, 26, 28, 30, 32], 'a 2-hour table gets 2-hour empty columns');
  assert.equal(stop.events['28'], '자연 냉각');
  assert.match(M.shiftHours(M.withDefaults(M.newPlan('unit2', '')), 5, 200).message, /밖으로/);
  assert.match(M.shiftHours(M.withDefaults(M.newPlan('unit2', '')), 5, 0).message, /0이 아닌 정수/);
  assert.match(M.shiftHours(M.withDefaults(M.newPlan('unit2', '')), 30, 2).message, /옮길 칸이 없습니다/);
});

test('직선으로 채우기 fills only blanks between typed values, by hour, with sensible decimals', () => {
  const M = loadModel();
  const plain = value => JSON.parse(JSON.stringify(value));
  assert.deepEqual(plain(M.fillLinear([[0, 0], [1, null], [2, null], [3, 100], [5, null], [9, 50]])), [0, 33, 67, 100, 83, 50], 'a removed column (5→9) counts real hours');
  assert.deepEqual(plain(M.fillLinear([[0, 0], [1, null], [2, null], [3, null], [4, 1]])), [0, 0.3, 0.5, 0.8, 1], 'small steps keep one decimal');
  assert.deepEqual(plain(M.fillLinear([[0, null], [1, 5], [2, null]])), [null, 5, null], 'no value on one side: left blank');
});

test('both tables pick several cells and fill, clear, copy or paste them as one undo step', () => {
  const view = read('efficiency/startup-shutdown.js');
  const stop = read('efficiency/shutdown-plan.js');
  const css = read('efficiency/startup-shutdown.css');
  assert.match(view, /function createGridRange\(\{ scope, table, bar, write, message, enabled \}\)/);
  assert.match(view, /data-range-act="same"[\s\S]*?data-range-act="line"[\s\S]*?data-range-act="clear"[\s\S]*?data-range-act="copy"/, 'tool buttons sit with the column tools');
  assert.match(view, /if \(dc && !multi\(\) && !el\.matches\('\[inputmode="decimal"\]'\) && !whole && !edge\) return;/, 'Shift+←→ selects text only in memo cells');
  assert.match(view, /if \(\/\[\\t\\n\]\/\.test\(text\.replace\(\/\\r\?\\n\$\/, ''\)\)\) return; \/\/ 여러 칸 붙여넣기는 원래대로/, 'a pasted block still starts at the cell');
  assert.match(view, /function writeCells\(pairs\) \{\s*editGroup = 'range:' \+ \(\+\+editSeq\);/);
  assert.match(stop, /function writeCells\(pairs\) \{\s*editGroup = 'range:' \+ \(\+\+editSeq\);/);
  assert.match(view, /range\.paint\(\); \/\/ 여러 칸 고른 표시를 새 표에 다시/);
  assert.match(stop, /range\.paint\(\); \/\/ 여러 칸 고른 표시를 새 표에 다시/);
  assert.doesNotMatch(view, /KeyR|key === 'r'/, 'Ctrl+R stays the browser refresh');
  assert.match(css, /\.ssp-grid td\.is-sel \{ background: #dff0e6; \}/);
});

test('chart points and bars can be dragged up and down with the axis held still (PC mouse only)', () => {
  const view = read('efficiency/startup-shutdown.js');
  const stop = read('efficiency/shutdown-plan.js');
  assert.match(view, /function bindPointDrag\(chart, \{ enabled, begin, move, end \}\)/);
  assert.match(view, /if \(!enabled\(\) \|\| event\.button !== 0 \|\| event\.pointerType === 'touch'\) return;/);
  assert.match(view, /if \(Math\.abs\(event\.clientY - drag\.startY\) < 3\) return;/, 'a small wobble is still a click');
  assert.match(view, /axes = \(!forPrint && dragAxes\) \|\| M\.axes\(plan\)/);
  assert.match(stop, /axes = \(!forPrint && dragAxes\) \|\| M\.shutdownAxes\(plan\)/);
  assert.match(view, /step: key === 'temp' \? 5 : 1/, 'temperature moves in 5℃ steps');
  assert.match(view, /enabled: \(\) => !isPhone\(\) && !state\.saving && !state\.planRequest/);
});

test('일정 밀기 and 저장 이력 are on both screens', () => {
  const view = read('efficiency/startup-shutdown.js');
  const stop = read('efficiency/shutdown-plan.js');
  assert.match(view, /data-\$\{prefix\}-shift-from[\s\S]*?data-\$\{prefix\}-shift-by[\s\S]*?data-\$\{prefix\}-shift>밀기/);
  for (const [source, prefix] of [[view, 'ssp'], [stop, 'ssd']]) {
    assert.match(source, /let result = M\.shiftHours\(state\.plan, from, by\);\s*if \(!result\.ok && result\.conflict\) \{\s*if \(!root\.confirm/);
    assert.match(source, new RegExp(`button\\.hasAttribute\\('data-${prefix}-history'\\)\\) void openHistory\\(\\);`));
    assert.match(source, /\?id=\$\{current\.id\}&history=1/);
    assert.match(source, /\?id=\$\{id\}&revision=\$\{revision\}/);
  }
  assert.match(view, /data-\$\{prefix\}-history title=[^>]*><b>저장 이력<\/b>/);
});

/* ---------------- 저장 이력 API ---------------- */
function createD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`CREATE TABLE users (employee_no TEXT PRIMARY KEY, name TEXT, role TEXT, is_active INTEGER);
    CREATE TABLE employees (employee_no TEXT PRIMARY KEY, default_role TEXT);
    CREATE TABLE shift_log_sessions (token_hash TEXT PRIMARY KEY, employee_no TEXT, expires_at TEXT, last_used_at TEXT);`);
  return {
    sqlite,
    prepare(sql) {
      let args = [];
      const statement = {
        bind(...values) { args = values; return statement; },
        async first() { const row = sqlite.prepare(sql).get(...args); return row ? { ...row } : null; },
        async all() { return { results: sqlite.prepare(sql).all(...args).map(row => ({ ...row })) }; },
        async run() { const info = sqlite.prepare(sql).run(...args); return { meta: { changes: Number(info.changes) } }; }
      };
      return statement;
    }
  };
}
async function addUser(db, employeeNo, name, token) {
  db.sqlite.prepare('INSERT INTO users VALUES (?,?,?,1)').run(employeeNo, name, 'user');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  const hash = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
  db.sqlite.prepare('INSERT INTO shift_log_sessions VALUES (?,?,?,?)').run(hash, employeeNo, new Date(Date.now() + 3600000).toISOString(), '');
}
const BASE = 'https://gs-shift-log.pages.dev/api/startup-plans';
async function call(db, { method = 'GET', query = '', token = 'token-a', body } = {}) {
  const init = { method, headers: { Authorization: 'Bearer ' + token } };
  if (body !== undefined) { init.body = JSON.stringify(body); init.headers = { ...init.headers, 'Content-Type': 'application/json', 'X-ShiftLog-Client': 'desktop' }; }
  else if (method !== 'GET') init.headers = { ...init.headers, 'X-ShiftLog-Client': 'desktop' };
  const response = await onRequest({ request: new Request(BASE + query, init), env: { DB: db } });
  return { status: response.status, payload: await response.json() };
}
let sequence = 0;
const rid = () => 'hist-' + String(++sequence).padStart(4, '0') + '-0000-0000-0000';
const apiPlan = title => ({ title, unit: 'unit2', documentDate: '2026-12-18', baseTime: '2026-12-20T13:00', hourFrom: -4, hourTo: 19,
  heating: { pivot: 550, below: 40, above: 80 }, series: { output: {}, temp: { '0': 30 }, load1: {}, load2: {} }, events: { '0': title },
  sand: { openingStock: null, rows: [], reuse: [], memo: { special: '', issue: '', handover: '', drivers: '' } } });

test('every save is kept as a revision; the list is newest first and an old one can be read back', async () => {
  const db = createD1();
  await addUser(db, '1001', '이휘근', 'token-a');
  await addUser(db, '1002', '김효율', 'token-b');
  const created = await call(db, { method: 'POST', body: { kind: 'startup', plan: apiPlan('초안'), requestId: rid() } });
  assert.equal(created.status, 201);
  const id = created.payload.item.id;
  const second = await call(db, { method: 'PUT', query: '?id=' + id, token: 'token-b', body: { plan: apiPlan('수정'), expectedRevision: 1, requestId: rid() } });
  assert.equal(second.status, 200);
  const list = await call(db, { query: `?id=${id}&history=1` });
  assert.equal(list.status, 200);
  assert.deepEqual(list.payload.items.map(item => [item.revision, item.savedByName]), [[2, '김효율'], [1, '이휘근']]);
  assert.equal(list.payload.revision, 2);
  const old = await call(db, { query: `?id=${id}&revision=1` });
  assert.equal(old.status, 200);
  assert.equal(old.payload.item.plan.events['0'], '초안', 'the old plan comes back as saved');
  assert.equal(old.payload.item.savedByName, '이휘근');
  assert.equal((await call(db, { query: `?id=${id}&revision=9` })).status, 404);
  assert.equal((await call(db, { query: `?id=${id}&revision=x` })).status, 400);
});

test('plans saved before the history keep their old version on the first edit, and only 30 are kept', async () => {
  const db = createD1();
  await addUser(db, '1001', '이휘근', 'token-a');
  const created = await call(db, { method: 'POST', body: { kind: 'startup', plan: apiPlan('예전'), requestId: rid() } });
  const id = created.payload.item.id;
  db.sqlite.exec('DELETE FROM startup_shutdown_plan_revisions'); // 이 기능 전에 저장한 계획처럼
  const before = await call(db, { query: `?id=${id}&history=1` });
  assert.deepEqual(before.payload.items.map(item => item.revision), [1], 'the current save shows even without history rows');
  assert.equal((await call(db, { query: `?id=${id}&revision=1` })).payload.item.plan.events['0'], '예전');
  await call(db, { method: 'PUT', query: '?id=' + id, body: { plan: apiPlan('새로'), expectedRevision: 1, requestId: rid() } });
  const after = await call(db, { query: `?id=${id}&history=1` });
  assert.deepEqual(after.payload.items.map(item => item.revision), [2, 1], 'the edit kept the version from before');
  for (let revision = 2; revision < 35; revision++) {
    const saved = await call(db, { method: 'PUT', query: '?id=' + id, body: { plan: apiPlan('v' + (revision + 1)), expectedRevision: revision, requestId: rid() } });
    assert.equal(saved.status, 200);
  }
  const kept = await call(db, { query: `?id=${id}&history=1` });
  assert.equal(kept.payload.items.length, 30);
  assert.equal(kept.payload.items[0].revision, 35);
  assert.equal(kept.payload.items.at(-1).revision, 6);
  assert.equal((await call(db, { method: 'DELETE', query: `?id=${id}&revision=35` })).status, 200);
  assert.equal((await call(db, { query: `?id=${id}&history=1` })).status, 404, 'a deleted plan has no history to open');
});

test('a history write failure never blocks saving', async () => {
  const db = createD1();
  await addUser(db, '1001', '이휘근', 'token-a');
  const created = await call(db, { method: 'POST', body: { kind: 'startup', plan: apiPlan('a'), requestId: rid() } });
  const id = created.payload.item.id;
  const prepare = db.prepare.bind(db);
  db.prepare = sql => /startup_shutdown_plan_revisions/.test(sql) && !/CREATE TABLE/.test(sql) ? { bind() { return this; }, async run() { throw new Error('disk I/O'); }, async all() { return { results: [] }; }, async first() { return null; } } : prepare(sql);
  const original = console.error; console.error = () => {};
  try {
    const saved = await call(db, { method: 'PUT', query: '?id=' + id, body: { plan: apiPlan('b'), expectedRevision: 1, requestId: rid() } });
    assert.equal(saved.status, 200);
    assert.equal(saved.payload.item.revision, 2);
  } finally { console.error = original; }
});

/* ---------------- 12-18 오전: 그래프 값 글자 겹침, 계획 목록 글자 ---------------- */
function loadLabelPlacer() {
  const view = read('efficiency/startup-shutdown.js');
  const start = view.indexOf('function placeValueLabels(');
  const end = view.indexOf('const valueLabelSvg');
  const context = {};
  vm.createContext(context);
  vm.runInContext(view.slice(start, end) + '; this.place = placeValueLabels;', context);
  return context.place;
}
const glyph = label => ({ l: label.x - String(label.text).length * 3.2, r: label.x + String(label.text).length * 3.2, t: label.y - 9, b: label.y + 1.5 });
const clash = (a, b) => Math.min(a.r, b.r) - Math.max(a.l, b.l) > 0.5 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 0.5;

test('value labels on the chart never overlap each other or a point (the 270 / 100 / 85 case at 3hr)', () => {
  const place = loadLabelPlacer();
  // 3hr: #1 Load 100 점(y 300), 온도 270 점(y 314), 발전량 85 막대 위(y 321) — 화면에서 서로 덮였던 자리
  const markers = [[400, 300], [400, 314]];
  const labels = [
    { x: 400, ay: 300, text: '100', rank: 3, repeat: false },
    { x: 400, ay: 314, text: '270', rank: 0, up: -11, repeat: false },
    { x: 400, ay: 321, text: '85', rank: 1, bar: true, repeat: false }
  ];
  const placed = place(labels, { top: 27, bottom: 439, markers });
  assert.equal(placed.length, 3, 'values that change are always shown');
  const boxes = placed.map(glyph);
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) assert.equal(clash(boxes[i], boxes[j]), false, `${placed[i].text} / ${placed[j].text}`);
    for (const [mx, my] of markers) assert.equal(clash(boxes[i], { l: mx - 4, r: mx + 4, t: my - 4, b: my + 4 }), false, `${placed[i].text} on a point`);
  }
  assert.equal(placed.find(label => label.text === '270').y > 314, true, 'temperature moves below its point when the load point sits above it');
});

test('a repeated value (same as the point before) is dropped only when there is no room; labels stay inside the plot', () => {
  const place = loadLabelPlacer();
  const busy = place([
    { x: 400, ay: 314, text: '270', rank: 0, up: -11, repeat: false },
    { x: 400, ay: 300, text: '100', rank: 3, repeat: true },
    { x: 400, ay: 304, text: '85', rank: 1, bar: true, repeat: true }
  ], { top: 27, bottom: 439, markers: [[400, 300], [400, 314]] });
  assert.deepEqual([...busy.map(label => label.text)].sort(), ['100', '270'], 'the repeated bar value gives way');
  const free = place([{ x: 100, ay: 300, text: '100', rank: 3, repeat: true }], { top: 27, bottom: 439, markers: [[100, 300]] });
  assert.equal(free.length, 1, 'with room, repeated values still show on screen');
  const edge = place([{ x: 100, ay: 30, text: '900', rank: 0, repeat: false }, { x: 300, ay: 438, text: '5', rank: 2, below: true, repeat: false }], { top: 27, bottom: 439, markers: [] });
  assert.ok(edge.every(label => label.y - 9 >= 27 && label.y + 1.5 <= 439), 'a value at the top goes below, one at the bottom goes above');
});

test('both charts collect value labels and draw them last, on top of lines and bars', () => {
  const view = read('efficiency/startup-shutdown.js');
  const stop = read('efficiency/shutdown-plan.js');
  // 실제 곡선(STARTUP_ACTUAL_V1)은 CURVE_TIDY_V1(12-25)부터 계획 줄 바로 아래(계획 점선·점이 위로 또렷이), 값 글자는 여전히 맨 마지막
  assert.match(view, /\$\{actualView\.paths\}\$\{actualView\.hits\}\$\{lines\}\$\{valueLabelSvg\(placeValueLabels\(valueLabels, \{ top: Y0 \+ 1, bottom: Y1 - 1, markers, obstacles: arrowBoxes \}\)\)\}/);
  // 정지도 실제 곡선(EMERGENCY_CURVE_V1)은 계획 줄 바로 위, 값 글자는 맨 마지막(실제 값 글자 자리도 피함)
  assert.match(stop, /\$\{lines\}\$\{overlay\.over\}\$\{valueText\(valueLabels, markers, Y0, Y1, \[\.\.\.arrowBoxes, \.\.\.overlay\.boxes\]\)\}/);
  assert.match(view, /rank = \{ temp: 0, output: 1, load2: 2, load1: 3 \}/, 'temperature keeps its place first');
});

test('the plan list shows the chosen plan by title only, in smaller letters, so it is not cut off', () => {
  const view = read('efficiency/startup-shutdown.js');
  const stop = read('efficiency/shutdown-plan.js');
  const css = read('efficiency/startup-shutdown.css');
  assert.match(css, /\.ssp \.ssp-plan-select select \{ font-size: 12\.5px; \}/);
  assert.match(css, /#efficiencyTeamModal\[data-ssp-wide="true"\] \.ssp-plan-select \{ flex: 1 1 380px; max-width: 600px; \}/);
  assert.match(view, /const label = option\.selected \? option\.dataset\.title : \[option\.dataset\.title, option\.dataset\.meta\]\.filter\(Boolean\)\.join\(' · '\);/);
  assert.match(view, /fitPlanSelect\(select\); \/\/ 고른 계획은 제목만/);
  assert.match(stop, /shared\.fitPlanSelect\?\.\(\$\('list'\)\);/);
});

test('the 유동사 투입량 arrows are off: no checkbox, nothing drawn on the curve (screen, print, PDF); the sand plan keeps its own totals', () => {
  const view = read('efficiency/startup-shutdown.js');
  assert.match(view, /const SHOW_SAND_MARKS = false;/);
  assert.doesNotMatch(view, /data-ssp-sand-marks/, 'no checkbox');
  assert.match(view, /\.\.\.\(SHOW_SAND_MARKS \? M\.sandMarks\(plan\)/, 'the curve draws only typed arrows');
  assert.match(view, /const before = M\.sandMarks\(plan\)\.find\(mark => mark\.key === 'beforeSwitch'\);/, 'the sand plan printout still sums the use before the fuel switch');
});

test('typed graph arrows skip a row whose words would cover a chart point, keep their top-to-bottom order, and value numbers avoid the words', () => {
  const view = read('efficiency/startup-shutdown.js');
  const start = view.indexOf('const arrowTextWidth');
  const end = view.indexOf('/* 그래프 화살표 → 표의 몇 번째 줄인지');
  const context = { escape: value => String(value) };
  vm.createContext(context);
  vm.runInContext(view.slice(start, end) + '; this.arrowSvg = arrowSvg;', context);
  const plan = { hourFrom: 0, hourTo: 20 };
  const xHour = hour => 100 + hour * 50;
  const rows = svg => [...svg.matchAll(/class="ssp-sand-arrow"[^>]*|y1="([\d.]+)" y2="\1" class="ssp-sand-arrow"/g)].map(match => match[1]).filter(Boolean).map(Number);
  // 14~15hr 화살표 글자 자리(첫 줄 y 72, 글자 54~70)에 830℃ 점(y 58)이 있으면 그다음 줄로
  const boxes = [];
  const moved = context.arrowSvg([{ from: 14, to: 15, text: '#2 BLR Steam Blowing (1hr)' }], { plan, xHour, Y0: 26, Y1: 440, id: 't', avoid: [[800, 58], [850, 58]], boxes });
  assert.deepEqual(rows(moved), [102], 'moved one row down');
  assert.equal(boxes.length, 1, 'the words are handed to the value numbers');
  const free = context.arrowSvg([{ from: 2, to: 4, text: 'A' }, { from: 14, to: 15, text: 'B' }], { plan, xHour, Y0: 26, Y1: 440, id: 't', avoid: [] });
  assert.deepEqual(rows(free), [72, 102], 'order and spacing as before when nothing is in the way');
  assert.match(view, /obstacles: arrowBoxes/, 'value numbers step aside from the arrow words');
});

test('menu 기동/정지 folds and unfolds CURVE · 절차서 (folded at first); pressing it does not change the screen', () => {
  const view = read('efficiency/startup-shutdown.js');
  const start = view.indexOf('const STARTUP_MENU_VIEWS'), end = view.indexOf('\n  }\n', view.indexOf('function bindStartupMenu')) + 4;
  assert.ok(start > 0 && end > start);
  const clicked = [];
  const make = (id, attrs = {}) => {
    const handlers = [];
    return { id, dataset: {}, attrs: { ...attrs }, getAttribute(name) { return this.attrs[name] ?? null; }, setAttribute(name, value) { this.attrs[name] = String(value); },
      addEventListener: (type, fn) => { if (type === 'click') handlers.push(fn); }, click() { clicked.push(id); handlers.forEach(fn => fn()); } };
  };
  const parent = make('efficiencyStartupMenuButton', { 'aria-expanded': 'false' });
  const context = { document: { getElementById: id => (id === parent.id ? parent : null) } };
  vm.createContext(context);
  vm.runInContext(view.slice(start, end) + '; bindStartupMenu(); bindStartupMenu(); this.syncStartupMenu = syncStartupMenu;', context);
  const open = () => parent.getAttribute('aria-expanded');
  assert.equal(parent.dataset.startupMenuBound, 'true', 'bound once');
  assert.equal(open(), 'false', 'folded at first');
  parent.click(); assert.equal(open(), 'true', 'press: unfold');
  parent.click(); assert.equal(open(), 'false', 'press again: fold');
  assert.deepEqual(clicked, ['efficiencyStartupMenuButton', 'efficiencyStartupMenuButton'], 'pressing it opens no screen');
  context.syncStartupMenu('startup-procedure'); assert.equal(open(), 'true', 'a CURVE·절차서 screen opened another way shows its menu');
  context.syncStartupMenu('smp-dispatch'); assert.equal(open(), 'true', 'other menus leave it as it is');
  context.syncStartupMenu(''); assert.equal(open(), 'false', 'opening the efficiency window again starts folded');
  assert.match(view, /selectView: view => \{ syncStartupMenu\(view\); controller\?\.selectView\(view\); \}/);
  assert.match(view, /document\.addEventListener\('DOMContentLoaded', \(\) => \{ bindStartupMenu\(\); init\(\); \}, \{ once: true \}\);\s+else \{ bindStartupMenu\(\); init\(\); \}/);
  for (const page of ['index.html', 'mobile-app/index.html']) {
    const html = read(page);
    assert.match(html, /id="efficiencyStartupMenuButton" data-startup-menu\s+aria-expanded="false" aria-controls="efficiencyStartupShutdownTab efficiencyStartupProcedureTab"/, page);
    assert.match(html, /<span class="efficiency-team-tab__label">기동\/정지<\/span>\s+<span class="efficiency-startup-menu__chevron" aria-hidden="true"><\/span>/, page);
    for (const id of ['efficiencyStartupShutdownTab', 'efficiencyStartupProcedureTab']) {
      const at = html.indexOf(`id="${id}"`), button = html.slice(at, html.indexOf('</button>', at));
      assert.doesNotMatch(button, /efficiency-team-tab__icon/, `${page}: ${id} has no icon`);
    }
  }
});

test('folded 기동/정지 hides CURVE · 절차서 on PC and phones; it looks selected while one of them is open, even folded', () => {
  const css = read('efficiency/startup-shutdown.css');
  const group = css.slice(css.indexOf('STARTUP_MENU_GROUP_V1·V2'));
  assert.match(group, /#efficiencyTeamModal #efficiencyStartupMenuButton \{ color: #9a3412; background: #fff4ec; border: 1px solid #f6c9a8;/, 'same orange as before');
  assert.match(group, /html body #efficiencyTeamModal \.efficiency-team-tabs\.efficiency-team-tabs > #efficiencyStartupMenuButton\[aria-expanded="false"\] ~ :is\(#efficiencyStartupShutdownTab, #efficiencyStartupProcedureTab\) \{ display: none !important; \}/);
  assert.match(group, /\[aria-expanded="true"\] \.efficiency-startup-menu__chevron \{ transform: translateY\(2px\) rotate\(225deg\); \}/, 'arrow flips when open');
  assert.match(group, /@media screen and \(min-width: 769px\)/, 'PC tree only on PC');
  assert.match(group, /:is\(#efficiencyStartupShutdownTab, #efficiencyStartupProcedureTab\) \{\s+position: relative; overflow: visible; box-sizing: border-box;\s+width: calc\(100% - 35px\); min-height: 34px; height: 34px; margin: -4px 0 0 35px; padding: 0 12px;/, 'PC: indented, lower sub-menus');
  assert.doesNotMatch(group, /efficiency-team-tab__icon/, 'no icon rules for the sub-menus any more');
  assert.match(group, /\.efficiency-team-tabs:has\(> :is\(#efficiencyStartupShutdownTab, #efficiencyStartupProcedureTab\)\[aria-selected="true"\]\) > #efficiencyStartupMenuButton \{/);
  const phone = read('efficiency/mobile-menu-compact.css');
  assert.match(phone, /MOBILE_MENU_COMPACT_V4/);
  assert.doesNotMatch(phone, /:not\(:has\(/, 'the sub-menu row follows the fold, not the open screen');
  assert.match(phone, /> :is\(#efficiencyStartupShutdownTab, #efficiencyStartupProcedureTab\) \{\s+grid-column: span 2 !important;\s+min-height: 30px !important;/, 'phone: the sub-menu row is two wide buttons');
  assert.match(phone, /> #efficiencyStartupMenuButton \.efficiency-startup-menu__chevron \{ width: 5px; height: 5px; margin: 0 0 0 3px;/);
  assert.match(phone, /:has\(> :is\(#efficiencyStartupShutdownTab, #efficiencyStartupProcedureTab\)\[aria-selected="true"\]\) > #efficiencyStartupMenuButton \{ box-shadow: inset 0 -2px 0 #2f68ad !important; \}/);
  for (const page of ['index.html', 'mobile-app/index.html']) {
    const html = read(page);
    assert.match(html, /\/efficiency\/mobile-menu-compact\.css\?v=20261218-v5/, page);
    assert.match(html, /efficiency-mobile-menu-v1\.js\?[^"]*&amp;menuGroup=20261218-v1/, page);
    assert.doesNotMatch(html, /menuName=20261218-v1/, `${page}: the startup-shutdown.js address is a plain new number`);
  }
});
