// 효율팀 > 기동/정지 편집 도구 (EDIT_TOOLS_V1): 되돌리기·다시 하기, Ctrl+S, 복사해서 새로, 주요 작업 메모 넓게, 그래프 누르면 그 칸으로
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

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

test('both screens show 되돌리기·다시 하기·복사해서 새로 next to the save status (PC only) and bind Ctrl+Z / Ctrl+Y / Ctrl+S', () => {
  const view = read('efficiency/startup-shutdown.js');
  const stop = read('efficiency/shutdown-plan.js');
  const css = read('efficiency/startup-shutdown.css');
  assert.match(view, /const editTools = prefix => `<div class="ssp-edit-tools"[\s\S]*?data-\$\{prefix\}-undo[\s\S]*?data-\$\{prefix\}-redo[\s\S]*?data-\$\{prefix\}-copy/);
  assert.match(view, /<div class="ssp-statusbar"><p class="ssp-status" data-ssp-status[^>]*><\/p>\s*\$\{editTools\('ssp'\)\}<\/div>/);
  assert.match(stop, /<div class="ssp-statusbar"><p class="ssp-status" data-ssd-status[^>]*><\/p>\s*\$\{edit \? edit\.editTools\('ssd'\) : ''\}<\/div>/);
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
  assert.match(view, /if \(keepHistory\) history\.rebase\(\); else history\.reset\(\);/);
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
  assert.match(view, /\(copy\.sand\?\.rows \|\| \[\]\)\.forEach\(row => \{ row\.done = false; \}\);/, '입고 완료 marks start over');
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
