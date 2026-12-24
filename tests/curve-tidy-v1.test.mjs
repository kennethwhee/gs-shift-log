// 효율팀 > 기동/정지 > CURVE 기동 커브: 실제 값을 겹쳐 볼 때 정리(CURVE_TIDY_V1, 12-25)
// 사용자 12-25 07:36 '계획선이랑 실제선이랑 뭔가 정신없어 보이기도 하고 정리가 필요함 · 실제 --- 액션 이게 선이랑 겹쳐서 안 보이는 것도 있어'
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const root = new URL('../', import.meta.url);
const read = path => fs.readFileSync(new URL(path, root), 'utf8');
const view = read('efficiency/startup-shutdown.js');
const between = (start, end) => {
  const from = view.indexOf(start), to = view.indexOf(end, from);
  assert.ok(from >= 0 && to > from, `${start} … ${end}`);
  return view.slice(from, to);
};

/* actualPillLayout만 꺼내 흉내 자료로 돌린다: 칸 index = 시각(분)/60, x = 64 + 50·(index + 0.5), 글자 7px → '실제 01:00' 폭 60.16 */
function loadPills({ on = true, marks = [], avoid = [] } = {}) {
  const source = between('function actualPillLayout(', '    function actualOverlay(');
  const M = {
    wallMs: (date, time) => Date.parse(`${date}T${time}:00Z`),
    wallIndex: (plan, wall) => wall < 0 ? null : wall / 3600000,
    wallText: wall => `12/22 ${new Date(wall).toISOString().slice(11, 16)}`
  };
  const actualSummary = () => marks.map(([name, minutes]) => ({ name, wall: minutes * 60000, color: '#dc2626', html: `실제 ${name}` }));
  const layout = new Function('M', 'actualOn', 'actualSummary', 'ACTUAL_ROW', `${source}; return actualPillLayout;`)(M, () => on, actualSummary, 18);
  const x = index => 64 + 50 * (index + 0.5);
  const textWidth = text => [...text].length * 7;
  return layout({}, [], [{ date: '2026-12-22', time: '00:00' }], { x, X0: 64, X1: 1000, textWidth, avoid });
}
const straight = item => Math.abs(item.cx - item.px) <= item.width / 2 - 3 + 1e-9;
const apart = (a, b) => a.cx + a.width / 2 + 4 <= b.cx - b.width / 2 + 1e-9 || b.cx + b.width / 2 + 4 <= a.cx - a.width / 2 + 1e-9;

test('실제 시점 글자: \'실제 18:10\'만(이름·계획 비교는 위 요약 줄) — 맨 위 주요 시점 글자 줄에 같이, 줄을 더 만들지 않는다', () => {
  const pills = loadPills({ marks: [['보일러 점화', 60], ['Tie-in', 600]] });
  assert.equal(pills.rows, 0, '더 쓴 줄 없음');
  assert.deepEqual(pills.items.map(item => item.row), [0, 0]);
  for (const item of pills.items) assert.equal(item.cx, item.px, '글자 가운데 = 세로선 자리');
  assert.deepEqual(pills.items.map(item => item.label), ['실제 01:00', '실제 10:00']);
});

test('계획 글자(보일러 점화 등)와 겹치면 가까운 쪽으로 비킨다 — 세로선이 글자 밑에서 곧게 내려가는 만큼만, 안 되면 위 한 줄', () => {
  const near = loadPills({ marks: [['보일러 점화', 300]], avoid: [[355, 390]] }).items[0]; // px 339
  assert.equal(near.row, 0);
  assert.ok(near.cx < near.px && straight(near), '왼쪽으로 비킴, 세로선은 곧게');
  assert.ok(near.cx + near.width / 2 + 4 <= 355 + 1e-9, '계획 글자와 안 겹침');
  const wide = loadPills({ marks: [['보일러 점화', 300]], avoid: [[330, 380]] });
  assert.equal(wide.rows, 1, '비키면 세로선이 꺾이므로 위 한 줄로');
  assert.deepEqual([wide.items[0].row, wide.items[0].cx], [1, wide.items[0].px]);
});

test('두 줄 다 곧게 둘 자리가 없을 때만 44px까지 더 비키고 세로선을 꺾는다 · 글자끼리도 안 겹침', () => {
  const pills = loadPills({ marks: [['연료전환완료', 290], ['Tie-in', 300]], avoid: [[330, 380]] });
  const [first, second] = pills.items;
  assert.equal(first.row, 1, '첫 글자는 위 줄에 곧게');
  assert.ok(straight(first));
  assert.equal(second.row, 0, '둘째는 맨 위 줄에서 비킴');
  assert.ok(!straight(second) && Math.abs(second.cx - second.px) <= 44 + 1e-9, '세로선이 꺾임(44px 안)');
  assert.ok(second.cx + second.width / 2 + 4 <= 330 + 1e-9);
  assert.equal(pills.rows, 1);
  const crowd = loadPills({ marks: [['A', 300], ['B', 305], ['C', 310], ['D', 315]] }).items;
  for (const a of crowd) for (const b of crowd) if (a !== b && a.row === b.row) assert.ok(apart(a, b), `${a.label} · ${b.label}`);
});

test('글자가 그래프 밖으로 나가지 않고(X0 ~ X1), 실제 값을 안 그리면 글자도 없다', () => {
  const edge = loadPills({ marks: [['보일러 점화', 0], ['Tie-in', 1081.2]] });
  for (const item of edge.items) assert.ok(item.cx - item.width / 2 >= 64 - 1e-9 && item.cx + item.width / 2 <= 1000 + 1e-9);
  assert.ok(edge.items[0].cx > edge.items[0].px && edge.items[1].cx < edge.items[1].px, '양 끝은 안쪽으로');
  assert.ok(edge.items.every(straight));
  assert.deepEqual(loadPills({ on: false, marks: [['보일러 점화', 60]] }), { items: [], rows: 0 });
  assert.equal(loadPills({ marks: [['보일러 점화', -5]] }).items.length, 0, '그래프 범위 밖 시점은 글자도 없음');
});

test('그래프: 실제 시점 글자는 맨 위 주요 시점 글자 줄(같은 높이), 더 쓴 줄만큼만 그래프(축)를 통째로 내린다 — 그래프 안 선·점과 겹치지 않음', () => {
  assert.match(view, /mark\.top = !\(mark\.fx - last\.fx < 66 && last\.top\);/, '주요 시점 글자 줄은 Y0을 정하기 전에(예전 규칙 그대로)');
  assert.match(view, /const fx = mark\.fx, ly = mark\.top \? Y0 - 8 : Y0 \+ 10;/);
  assert.match(view, /const pills = actualPillLayout\(plan, list, clocks, \{ x, X0, X1, textWidth, avoid: milestones\.filter\(mark => mark\.top\)\.map\(mark => \(w => \[mark\.fx - w \/ 2, mark\.fx \+ w \/ 2\]\)\(textWidth\(mark\.label\) \+ 4\)\) \}\);\n\s*const actualLane = pills\.rows \* ACTUAL_ROW;\n\s*const Y0 = 26 \+ lane \+ actualLane;/);
  assert.match(view, /Math\.floor\(maxHeight - below - actualLane\)\)\) : plotBottom\) \+ lane \+ actualLane;/, '출력은 A4 한 장 높이를 그대로 지킨다');
  assert.match(view, /const ACTUAL_ROW = 18;/);
  const overlay = between('    function actualOverlay(', '    function chartMarkup(');
  assert.match(overlay, /const top = Y0 - 19 - row \* ACTUAL_ROW, bottom = top \+ 15, left = cx - width \/ 2;/, 'row 0 = 계획 글자 흰 바탕(Y0 − 19 ~ Y0 − 4)과 같은 줄');
  assert.match(overlay, /`M\$\{px\.toFixed\(1\)\} \$\{bottom\}V\$\{Y1\}`/, '세로 실선은 글자 아래에서 그래프 바닥까지');
  assert.match(overlay, /<title>\$\{escape\(mark\.text\)\}<\/title>/, '마우스를 올리면 이름·계획 비교 전체');
  assert.match(view, /label = `실제 \$\{M\.wallText\(mark\.wall\)\.slice\(-5\)\}`/);
  assert.doesNotMatch(view, /Y1 - 6 - lift \* 17/, '예전 그래프 아래쪽 글자(선 위에 겹침)는 없음');
  assert.doesNotMatch(view, /actualView\.boxes/, '그래프 안 글자 상자가 없어 계획 값 글자가 피할 것도 없음');
  assert.match(view, /\$\{markLabels\.join\(''\)\}\$\{actualView\.pills\}/, '글자는 계획 시점 글자 위에 그린다');
});

test('계획 선은 실제 곡선 위에 또렷이, 실제와 비교할 때 계획 점은 작게 · 같은 값 숫자는 한 번만', () => {
  assert.match(view, /\$\{refBoxes\}\$\{actualView\.paths\}\$\{actualView\.hits\}\$\{lines\}\$\{valueLabelSvg\(/, '실제 곡선 → (실제 마우스 자리) → 계획 선·점 → 값 숫자');
  assert.match(view, /marker\(shapes\[item\.key\], px, py, color, planned \? PLAN_DOT : 1\)/);
  assert.match(view, /const PLAN_DOT = 0\.72;/);
  assert.match(view, /const once = forPrint \|\| actualView\.planned\.size > 0 \|\| Boolean\(outputActual\);/);
  assert.equal((view.match(/\(!once \|\| !repeat\)/g) || []).length, 2, '막대 숫자·선 숫자 모두');
  const marker = new Function(`${between('const marker = (shape, cx, cy, color, size = 1) => {', '      // 모양은 예전 그대로')}; return marker;`)();
  assert.equal(marker('square', 100, 100, '#000'), '<rect x="96.4" y="96.4" width="7.2" height="7.2" fill="#000"/>', '계획만 볼 때는 예전 크기 그대로');
  assert.equal(marker('triangle', 100, 100, '#000'), '<path d="M100.0 95.4l4.6 8h-9.2z" fill="#000"/>');
  assert.equal(marker('square', 100, 100, '#000', 0.72), '<rect x="97.4" y="97.4" width="5.18" height="5.18" fill="#000"/>');
  assert.equal(marker('diamond', 100, 100, '#000', 0.72), '<path d="M100.0 96.7l3.31 3.31-3.31 3.31-3.31-3.31z" fill="#000"/>');
});

test('실제 곡선 색: 투명도 .42로 흰 바탕에 그린 것과 같은 연한 색(곡선끼리 겹쳐도 진해지지 않음)', () => {
  const tint = new Function(`${between('const tint = (color, amount) => {', '    const actualDigits')}; return tint;`)();
  assert.equal(tint('#d97706', 0.42), '#efc696', '#2 Cyclone Outlet Temp');
  assert.equal(tint('#1d4ed8', 0.42), '#a0b5ef', '#2 Load');
  assert.equal(tint('#ffffff', 0.42), '#ffffff');
  assert.equal(tint('rgb(1, 2, 3)', 0.42), null, '#rrggbb가 아니면 투명도로');
});

test('예전 화면은 그대로: 실제 값을 안 그리면 글자 줄·작은 점·숫자 생략 없음', () => {
  assert.match(view, /if \(!actualOn\(\)\) return \{ items: \[\], rows: 0 \};/);
  assert.match(view, /const none = \{ planned: new Set\(\), outputPoints: null, under: '', paths: '', hits: '', pills: '' \};/);
  for (const page of ['index.html', 'mobile-app/index.html']) {
    assert.match(read(page), /\/efficiency\/startup-shutdown\.js\?v=20261225-v63/);
  }
});

/* actualSummary·actualSummaryRow만 꺼내 돌린다(모델은 그대로, 실제 시점·계획 시각은 흉내) — 12/22 #2 밸브 정비 계획 */
function loadSummary(marks) {
  const context = { console };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(read('efficiency/startup-plan-model.js'), context);
  const model = context.GSStartupPlanModel;
  const wall = text => Date.parse(text + ':00Z');
  const M = { ...model, actualWindow: () => null, actualConfig: () => ({}), actualMarks: () => marks,
    tieOutHour: () => -19, fuelDonePlan: () => ({ name: '연료 전환', hour: 4 }) };
  const planWalls = { '-19': wall('2026-12-22T00:00'), 0: wall('2026-12-22T19:00'), 4: wall('2026-12-22T23:00'), 6: wall('2026-12-23T01:00') };
  const styles = view.match(/const ACTUAL_MARK_STYLE = Object\.freeze\(\[[\s\S]*?\n {4}\]\);/)[0];
  const waitLabel = between('    function waitLabel(minutes) {', '    /* 1분마다');
  const source = between('    function actualSummary(plan) {', '    function actualLegend(plan) {');
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const make = new Function('M', 'actualOn', 'state', 'finite', 'escape', 'actualPlanWall',
    `${styles}\n${waitLabel}\n${source}\nreturn { actualSummary, actualSummaryRow };`);
  return make(M, () => true, { actual: { data: {} } }, Number.isFinite, escape, (plan, hour) => planWalls[String(hour)]);
}

test('위 요약 줄: 머리 \'실제 시점\' 하나 + ■ 이름 시각 [차이] — 날짜는 앞 시점과 바뀔 때만, 계획 시각·전체 글은 마우스로', () => {
  const wall = text => Date.parse(text + ':00Z');
  const { actualSummary, actualSummaryRow } = loadSummary({ tieOut: wall('2026-12-21T23:56'), ignition: wall('2026-12-22T18:10'), fuelDone: wall('2026-12-22T22:25'), tieIn: wall('2026-12-23T00:07') });
  const plan = { ignitionHour: 0, tieInHour: 6 };
  const items = actualSummary(plan);
  assert.deepEqual(items.map(item => item.html.replace(/<[^>]+>/g, '')), ['Tie-out 12/21 23:56 4분 빠름', '보일러 점화 12/22 18:10 50분 빠름', '연료전환완료 22:25 35분 빠름', 'Tie-in 12/23 00:07 53분 빠름'],
    '같은 날이면 시각만(22:25), \'실제\'·\'(계획 …)\' 글은 줄 머리·마우스로');
  assert.deepEqual(items.map(item => item.text), ['실제 Tie-out 12/21 23:56 (계획 00:00 · 4분 빠름)', '실제 보일러 점화 12/22 18:10 (계획 19:00 · 50분 빠름)', '실제 연료전환완료 12/22 22:25 (계획 23:00 · 35분 빠름)', '실제 Tie-in 12/23 00:07 (계획 01:00 · 53분 빠름)'],
    '예전 전체 글은 text로 남김(마우스 · 그래프 \'실제 18:10\' 글자)');
  assert.match(items[1].html, /^<span class="ssp-actual-sum" style="--mark:#dc2626" title="실제 보일러 점화 12\/22 18:10 \(계획 19:00 · 50분 빠름\) — 계획 &#39;보일러 점화&#39; 0hr 12\/22 19:00"><b>보일러 점화<\/b> 12\/22 18:10 <em class="ssp-actual-gap is-early">50분 빠름<\/em><\/span>$/);
  const row = actualSummaryRow(items);
  assert.match(row, /^<div class="ssp-actual-summary"><span class="ssp-actual-summary-title">실제 시점<\/span><span class="ssp-actual-sum"/);
  assert.match(actualSummaryRow(items, true), /^<div class="ssp-actual-summary is-report">/, '출력도 같은 줄');
  assert.equal(actualSummaryRow([]), '', '실제 시점이 없으면 줄도 없음');
  const late = loadSummary({ ignition: wall('2026-12-22T19:20') }).actualSummary(plan)[0];
  assert.match(late.html, /<em class="ssp-actual-gap is-late">20분 늦음<\/em>/, '늦으면 주황');
  const sharp = loadSummary({ ignition: wall('2026-12-22T19:00') }).actualSummary(plan)[0];
  assert.match(sharp.html, /<em class="ssp-actual-gap">계획대로<\/em>/);
  const none = loadSummary({ ignition: wall('2026-12-22T19:00') }).actualSummary({ ignitionHour: null, tieInHour: 6 })[0];
  assert.doesNotMatch(none.html, /ssp-actual-gap/, '비교할 계획 시점이 없으면 차이 없음');
  assert.equal(none.text, '실제 보일러 점화 12/22 19:00');
});

test('범례 줄: 상자 대신 구분선 — 계획/실제 열쇠·승온은 왼쪽 구분선, 지금은 보라 점과 글자만(휴대폰은 구분선 없이 왼쪽부터)', () => {
  const css = read('efficiency/startup-shutdown.css');
  assert.match(css, /\.ssp-legend \.ssp-legend-actual \{ gap: 10px; padding: 0 0 0 14px; border-left: 1px solid #d6dde7; color: #334155; white-space: nowrap; \}/);
  assert.match(css, /\.ssp-legend \.ssp-legend-rate \{ padding: 0 0 0 14px; border-left: 1px solid #d6dde7; color: #8a5a00; \}/);
  assert.match(css, /\.ssp-legend \.ssp-legend-now \{ color: #5b21b6; font-weight: 600; \}/);
  assert.doesNotMatch(css, /\.ssp-legend \.ssp-legend-(rate|now|actual) \{[^}]*background/, '노란·보라·회색 상자 없음');
  assert.match(css, /\.ssp-actual-sum::before \{ content: ''; align-self: center; width: 8px; height: 8px; border-radius: 2px; background: var\(--mark, #475569\); \}/);
  assert.match(css, /\.ssp-actual-gap\.is-early \{ background: #eff6ff; color: #1d4ed8; \}/);
  assert.match(css, /\.ssp-actual-gap\.is-late \{ background: #fff1e6; color: #c2410c; \}/);
  assert.doesNotMatch(css, /\.ssp-actual-sum \{[^}]*border-left/, '예전 왼쪽 색 막대 상자 없음');
  assert.match(css, /\.ssp-legend :is\(\.ssp-legend-rate, \.ssp-legend-actual\) \{ padding: 0; border-left: 0; \}/, '휴대폰');
  assert.match(css, /\.ssp-actual-summary \{ position: sticky; left: 0; justify-content: flex-start; gap: 1px 10px; padding: 0 4px; \}/, '휴대폰');
  for (const page of ['index.html', 'mobile-app/index.html']) assert.match(read(page), /\/efficiency\/startup-shutdown\.css\?v=20261225-v63/);
});
