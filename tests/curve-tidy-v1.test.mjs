// 효율팀 > 기동/정지 > CURVE 기동 커브: 실제 값을 겹쳐 볼 때 정리(CURVE_TIDY_V1, 12-25)
// 사용자 12-25 07:36 '계획선이랑 실제선이랑 뭔가 정신없어 보이기도 하고 정리가 필요함 · 실제 --- 액션 이게 선이랑 겹쳐서 안 보이는 것도 있어'
// DESIGN_POLISH_V1(12-25 13:28 '모두 수정해줘'): 위 '실제 시점' 요약 줄을 없애고 계획과의 차이는 그래프 글자 오른쪽 배지로,
// 실제 발전량 막대·실제 시점 세로선도 연하게, 같은 승온율은 한 번만, 끝난 계획은 범례 '지금' 칸 없음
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

/* actualPillLayout만 꺼내 흉내 자료로 돌린다: 칸 index = 시각(분)/60, x = 64 + 50·(index + 0.5), 상자 폭 = 글자 수 × 6 + 12(따로 주면 그것),
   marks = [이름, 분, 차이 글자(없으면 배지 없음)], 배지 폭 = 글자 수 × 5 + 10 */
function loadPills({ on = true, marks = [], pillWidth = label => [...label].length * 6 + 12, badgeWidth = text => [...text].length * 5 + 10 } = {}) {
  const source = between('function actualPillLayout(', '    function actualOverlay(');
  const M = {
    wallMs: (date, time) => Date.parse(`${date}T${time}:00Z`),
    wallIndex: (plan, wall) => wall < 0 ? null : wall / 3600000,
    wallText: wall => `12/22 ${new Date(wall).toISOString().slice(11, 16)}`
  };
  const actualSummary = () => marks.map(([name, minutes, gapText = '']) => ({ name, wall: minutes * 60000, color: '#dc2626', gapText }));
  const layout = new Function('M', 'actualOn', 'actualSummary', 'ACTUAL_ROW', `${source}; return actualPillLayout;`)(M, () => on, actualSummary, 18);
  const x = index => 64 + 50 * (index + 0.5);
  return layout({}, [], [{ date: '2026-12-22', time: '00:00' }], { x, X0: 64, X1: 1000, pillWidth, badgeWidth });
}
const straight = item => Math.abs(item.cx - item.px) <= item.width / 2 - 3 + 1e-9;
const apart = (a, b) => a.cx + a.width / 2 + 4 <= b.cx - b.width / 2 + 1e-9 || b.cx + b.width / 2 + 4 <= a.cx - a.width / 2 + 1e-9;

test('실제 시점 글자: \'실제 보일러 점화 18:10\'처럼 이름 + 시각(사용자 12-25 08:42 그림) — 계획 글자 줄 바로 위 한 줄에 가지런히, 세로선 바로 위', () => {
  const pills = loadPills({ marks: [['보일러 점화', 60], ['Tie-in', 600]] });
  assert.deepEqual(pills.items.map(item => item.label), ['실제 보일러 점화 01:00', '실제 Tie-in 10:00']);
  assert.deepEqual(pills.items.map(item => item.row), [1, 1], '실제 글자는 모두 계획 글자 줄(row 0) 위 한 줄');
  assert.equal(pills.rows, 1, '그래프는 한 줄만큼 내린다');
  for (const item of pills.items) assert.equal(item.cx, item.px, '글자 가운데 = 세로선 자리');
  assert.deepEqual(pills.items.map(item => item.width), [102, 102], '상자 폭은 pillWidth(글자에 맞춰 잰 폭)');
});

test('계획과의 차이는 글자 상자 오른쪽 배지(DESIGN_POLISH_V1): 상자 폭 = 글자 + 배지, 자리 잡기도 그 폭으로', () => {
  const pills = loadPills({ marks: [['보일러 점화', 60, '50분 빠름'], ['Tie-in', 600, ''], ['Tie-out', 900, '20분 늦음']] });
  assert.deepEqual(pills.items.map(item => [item.label, item.badge, item.main, item.width]),
    [['실제 보일러 점화 01:00', '50분 빠름', 102, 102 + 40], ['실제 Tie-in 10:00', '', 102, 102], ['실제 Tie-out 15:00', '20분 늦음', 108, 108 + 40]], '비교할 계획 시점이 없으면 배지 없음');
  assert.ok(pills.items.every(item => item.cx === item.px && item.row === 1));
  const near = loadPills({ marks: [['보일러 점화', 300, '50분 빠름'], ['Tie-in', 420, '53분 빠름']] }); // px 339 · 439 — 배지까지 142px씩
  assert.deepEqual(near.items.map(item => [item.row, Math.round(item.cx)]), [[1, 339], [1, 485]], '배지까지 넓어진 폭으로 겹침을 보고 곧게 비킴(46px — 상자가 넓으면 곧게 비킬 수 있는 폭도 넓음)');
  assert.ok(near.items.every(straight) && apart(...near.items));
  const close = loadPills({ marks: [['보일러 점화', 300, '50분 빠름'], ['Tie-in', 330, '53분 빠름']] }); // px 339 · 364 — 곧게 비킬 자리가 row 1에 없음
  assert.deepEqual(close.items.map(item => [item.row, item.cx === item.px]), [[1, true], [2, true]], '위 한 줄에 곧게');
  const layout = between('function actualPillLayout(', '    function actualOverlay(');
  assert.match(layout, /const main = pillWidth\(label\), width = main \+ \(badge \? badgeWidth\(badge\) : 0\);/);
  const overlay = between('    function actualOverlay(', '    function chartMarkup(');
  assert.match(overlay, /const \[bg, fg\] = ACTUAL_GAP_TONE\[mark\.gap > 0 \? 'late' : mark\.gap < 0 \? 'early' : 'on'\], gapWidth = width - main - 2;/, '빠름 파랑 · 늦음 주황 · 계획대로 회색');
  assert.match(overlay, /<rect x="\$\{\(left \+ main\)\.toFixed\(1\)\}" y="\$\{top \+ 2\}" width="\$\{gapWidth\.toFixed\(1\)\}" height="11" rx="2" fill="\$\{bg\}"\/>/, '배지 바탕은 상자 안 오른쪽');
  assert.match(overlay, /style="fill:\$\{fg\}" class="ssp-actual-mark-gap">\$\{escape\(badge\)\}<\/text>/, '글자 색은 style로(.ssp-chart text 회색 규칙보다 앞서게)');
  assert.match(overlay, /<text x="\$\{\(left \+ main \/ 2\)\.toFixed\(1\)\}" y="\$\{top \+ 11\}" fill="\$\{mark\.color\}" class="ssp-actual-mark-text">/, '이름·시각은 상자 왼쪽(배지 앞) 가운데');
  assert.match(view, /const ACTUAL_GAP_TONE = Object\.freeze\(\{ early: \['#eff6ff', '#1d4ed8'\], late: \['#fff1e6', '#c2410c'\], on: \['#f1f5f9', '#475569'\] \}\);/);
});

test('실제 글자끼리 겹치면: 세로선이 글자 밑에서 곧게 내려가는 만큼만 비키고, 안 되면 위 한 줄 더(곧게) — 꺾는 건 그다음', () => {
  const near = loadPills({ marks: [['보일러 점화', 300], ['Tie-in', 380]] }); // px 339 · 405.67 — 66.67 떨어짐, 폭 102
  assert.deepEqual(near.items.map(item => item.row), [1, 1]);
  assert.ok(near.items[1].cx > near.items[1].px && straight(near.items[1]), '둘째는 오른쪽으로 비킴, 세로선은 곧게');
  assert.ok(apart(...near.items));
  assert.equal(near.rows, 1);
  const close = loadPills({ marks: [['연료전환완료', 290], ['Tie-in', 300]] }); // px 330.67 · 339 — 곧게 둘 자리가 row 1에 없음
  assert.deepEqual(close.items.map(item => [item.row, item.cx === item.px]), [[1, true], [2, true]], '둘째는 위 한 줄에 곧게');
  assert.equal(close.rows, 2, '두 줄 쓰면 그래프를 두 줄만큼 내린다');
  const three = loadPills({ marks: [['보일러 점화', 300], ['연료전환완료', 305], ['Tie-in', 330]] }); // 셋째는 두 줄 다 곧게 둘 자리가 없음
  const third = three.items[2];
  assert.deepEqual(three.items.map(item => item.row), [1, 2, 1]);
  assert.ok(!straight(third) && Math.abs(third.cx - third.px) <= third.width / 2 - 3 + 44 + 1e-9, '셋째만 꺾임 — 상자 끝에서 44px 안');
  assert.ok(apart(three.items[0], third));
});

test('글자끼리 안 겹침: 폭이 제각각이고 몰려 있어도(바로 옆 자리 소수 오차 포함)', () => {
  const crowd = loadPills({ marks: [['보일러 점화', 290], ['연료전환완료', 292], ['Tie-in', 297], ['Tie-out', 301], ['보일러 점화', 304]] }).items; // 넷째 글자가 바로 옆 자리 — 소수 오차로 겹쳤던 경우
  assert.equal(crowd.length, 5);
  for (const a of crowd) for (const b of crowd) if (a !== b && a.row === b.row) assert.ok(apart(a, b), `${a.label} · ${b.label}`);
  for (const item of crowd) assert.ok(item.cx - item.width / 2 >= 64 - 1e-9 && item.cx + item.width / 2 <= 1000 + 1e-9);
});

test('글자가 그래프 밖으로 나가지 않고(X0 ~ X1), 실제 값을 안 그리면 글자도 없다', () => {
  const edge = loadPills({ marks: [['보일러 점화', 0], ['Tie-in', 1081.2]] });
  for (const item of edge.items) assert.ok(item.cx - item.width / 2 >= 64 - 1e-9 && item.cx + item.width / 2 <= 1000 + 1e-9);
  assert.ok(edge.items[0].cx > edge.items[0].px && edge.items[1].cx < edge.items[1].px, '양 끝은 안쪽으로');
  assert.ok(edge.items.every(straight));
  assert.deepEqual(loadPills({ on: false, marks: [['보일러 점화', 60]] }), { items: [], rows: 0 });
  assert.equal(loadPills({ marks: [['보일러 점화', -5]] }).items.length, 0, '그래프 범위 밖 시점은 글자도 없음');
});

test('실제 글자 상자 폭: 이 PC 글꼴로 잰다(canvas, 굵게 10.5px · 배지 9.5px = CSS) — 못 재면 어림셈', () => {
  const source = between('    const ACTUAL_PILL_FAMILY', '    /* 실제 시점 글자 자리(CURVE_TIDY_V1');
  const finite = value => typeof value === 'number' && Number.isFinite(value);
  const load = doc => new Function('document', 'finite', `${source}; return { actualTextWidth, actualPillWidth, actualBadgeWidth };`)(doc, finite);
  const fonts = [];
  let made = 0;
  const canvasDocument = { createElement: tag => (made += 1, { getContext: kind => kind === '2d' ? { set font(value) { fonts.push(value); }, measureText: text => ({ width: [...text].length * 10 }) } : null }) };
  const measure = load(canvasDocument);
  assert.equal(measure.actualPillWidth('실제 Tie-in 00:07'), 15 * 10 * 1.05 + 12, '잰 폭 + 5% + 여백 12');
  assert.equal(measure.actualBadgeWidth('50분 빠름'), 6 * 10 * 1.05 + 10, '배지: 잰 폭 + 5% + 여백 10');
  assert.equal(made, 1, 'canvas는 한 번만 만든다');
  assert.deepEqual([...new Set(fonts)], ["700 10.5px Pretendard, 'Noto Sans KR', sans-serif", "700 9.5px Pretendard, 'Noto Sans KR', sans-serif"]);
  const css = read('efficiency/startup-shutdown.css');
  assert.match(css, /\.ssp-chart svg \.ssp-actual-mark-text \{ font-size: 10\.5px; font-weight: 700; text-anchor: middle; \}/, '글꼴 크기·굵기 = CSS(화면·출력 같음)');
  assert.match(css, /\.ssp-chart svg \.ssp-actual-mark-gap \{ font-size: 9\.5px; font-weight: 700; text-anchor: middle; \}/);
  assert.match(css, /font-family: Pretendard, 'Noto Sans KR', sans-serif;/);
  const guess = load({ createElement: () => ({}) });
  assert.ok(Math.abs(guess.actualPillWidth('실제 보일러 점화 18:10') - (7 * 9.8 + 3 * 3.6 + 4 * 6.6 + 3.6 + 12)) < 1e-9, '어림셈: 한글 9.8 · 숫자·대문자 6.6 · 빈칸·:·- 3.6');
  assert.ok(Math.abs(guess.actualBadgeWidth('50분 빠름') - ((2 * 6.6 + 3 * 9.8 + 3.6) * 9.5 / 10.5 + 10)) < 1e-9, '배지 어림셈은 글자 크기 비례');
  const broken = load({ createElement: () => { throw new Error('no canvas'); } });
  assert.ok(broken.actualPillWidth('실제 Tie-out 23:56') > 12, '오류가 나도 어림셈으로');
});

test('그래프: 실제 시점 글자는 계획 글자 줄 바로 위 한 줄(겹치면 두 줄), 쓴 줄만큼 그래프(축)를 통째로 내린다 — 그래프 안 선·점과 겹치지 않음', () => {
  assert.match(view, /mark\.top = !\(mark\.fx - last\.fx < 66 && last\.top\);/, '주요 시점 글자 줄은 예전 규칙 그대로');
  assert.match(view, /const fx = mark\.fx, ly = mark\.top \? Y0 - 8 : Y0 \+ 10;/);
  assert.match(view, /const pills = actualPillLayout\(plan, list, clocks, \{ x, X0, X1, pillWidth: actualPillWidth, badgeWidth: actualBadgeWidth \}\);\n\s*const actualLane = pills\.rows \* ACTUAL_ROW;\n\s*const Y0 = 26 \+ lane \+ actualLane;/);
  assert.match(view, /Math\.floor\(maxHeight - below - actualLane\)\)\) : plotBottom\) \+ lane \+ actualLane;/, '출력은 A4 한 장 높이를 그대로 지킨다');
  assert.match(view, /const ACTUAL_ROW = 18;/);
  const layout = between('function actualPillLayout(', '    function actualOverlay(');
  assert.match(layout, /\[\[1, straight\], \[2, straight\], \[1, straight \+ SHIFT\], \[2, straight \+ SHIFT\], \[2, Infinity\]\]/, '곧게(row 1 → row 2) → 꺾임 → row 2 어디든');
  assert.doesNotMatch(layout, /avoid/, '계획 글자 줄(row 0)에는 두지 않으므로 피할 것 없음');
  const overlay = between('    function actualOverlay(', '    function chartMarkup(');
  assert.match(overlay, /const top = Y0 - 19 - row \* ACTUAL_ROW, bottom = top \+ 15, left = cx - width \/ 2;/, 'row 0 = 계획 글자 흰 바탕(Y0 − 19 ~ Y0 − 4) 줄, row 1 = 그 위');
  assert.match(overlay, /`M\$\{px\.toFixed\(1\)\} \$\{bottom\}V\$\{Y1\}`/, '세로 실선은 글자 아래에서 그래프 바닥까지');
  assert.match(overlay, /<title>\$\{escape\(mark\.tip \|\| mark\.text\)\}<\/title>/, '마우스를 올리면 날짜·계획 비교 전체(어느 계획 시점과 비교했는지까지)');
  assert.match(overlay, /stroke-width="1\.4" opacity="\.35" class="ssp-actual-mark-line"/, '실제 시점 세로선도 한 단계 연하게(1.6 · .45 → 1.4 · .35)');
  assert.match(view, /label = `실제 \$\{mark\.name\} \$\{M\.wallText\(mark\.wall\)\.slice\(-5\)\}`, badge = mark\.gapText \|\| '';/);
  assert.doesNotMatch(view, /Y1 - 6 - lift \* 17/, '예전 그래프 아래쪽 글자(선 위에 겹침)는 없음');
  assert.doesNotMatch(view, /actualView\.boxes/, '그래프 안 글자 상자가 없어 계획 값 글자가 피할 것도 없음');
  assert.match(view, /\$\{milestoneLines\}\$\{actualView\.under\}/, '실제 세로선은 계획 글자보다 먼저 — 계획 글자 흰 바탕 뒤로 지나감');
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

test('실제 곡선 색: 투명도 ACTUAL_LINE_OPACITY(.28)로 흰 바탕에 그린 것과 같은 연한 색(곡선끼리 겹쳐도 진해지지 않음)', () => {
  const tint = new Function(`${between('const tint = (color, amount) => {', '    const actualDigits')}; return tint;`)();
  assert.equal(tint('#d97706', 0.28), '#f4d9b9', '#2 Cyclone Outlet Temp');
  assert.equal(tint('#1d4ed8', 0.28), '#c0cdf4', '#2 Load');
  assert.equal(tint('#d97706', 0.42), '#efc696', '예전(.42)');
  assert.equal(tint('#ffffff', 0.28), '#ffffff');
  assert.equal(tint('rgb(1, 2, 3)', 0.28), null, '#rrggbb가 아니면 투명도로');
});

test('예전 화면은 그대로: 실제 값을 안 그리면 글자 줄·작은 점·숫자 생략 없음', () => {
  assert.match(view, /if \(!actualOn\(\)\) return \{ items: \[\], rows: 0 \};/);
  assert.match(view, /const none = \{ planned: new Set\(\), outputPoints: null, under: '', paths: '', hits: '', pills: '' \};/);
  for (const page of ['index.html', 'mobile-app/index.html']) {
    assert.match(read(page), /\/efficiency\/startup-shutdown\.js\?v=20261225-v66/);
  }
});

/* actualSummary만 꺼내 돌린다(모델은 그대로, 실제 시점·계획 시각은 흉내) — 12/22 #2 밸브 정비 계획 */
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
  const make = new Function('M', 'actualOn', 'state', 'finite', 'actualPlanWall', `${styles}\n${waitLabel}\n${source}\nreturn { actualSummary };`);
  return make(M, () => true, { actual: { data: {} } }, Number.isFinite, (plan, hour) => planWalls[String(hour)]);
}

test('실제 시점 목록: 시각 순서 + 계획과의 차이(배지 글자) + 마우스 글 — 위 \'실제 시점\' 요약 줄은 없앰(DESIGN_POLISH_V1, 그래프 글자와 같은 내용 두 줄)', () => {
  const wall = text => Date.parse(text + ':00Z');
  const { actualSummary } = loadSummary({ tieOut: wall('2026-12-21T23:56'), ignition: wall('2026-12-22T18:10'), fuelDone: wall('2026-12-22T22:25'), tieIn: wall('2026-12-23T00:07') });
  const plan = { ignitionHour: 0, tieInHour: 6 };
  const items = actualSummary(plan);
  assert.deepEqual(items.map(item => [item.key, item.gap, item.gapText]), [['tieOut', -4, '4분 빠름'], ['ignition', -50, '50분 빠름'], ['fuelDone', -35, '35분 빠름'], ['tieIn', -53, '53분 빠름']]);
  assert.deepEqual(items.map(item => item.text), ['실제 Tie-out 12/21 23:56 (계획 00:00 · 4분 빠름)', '실제 보일러 점화 12/22 18:10 (계획 19:00 · 50분 빠름)', '실제 연료전환완료 12/22 22:25 (계획 23:00 · 35분 빠름)', '실제 Tie-in 12/23 00:07 (계획 01:00 · 53분 빠름)']);
  assert.equal(items[1].tip, "실제 보일러 점화 12/22 18:10 (계획 19:00 · 50분 빠름) — 계획 '보일러 점화' 0hr 12/22 19:00", '마우스: 어느 계획 시점과 비교했는지');
  assert.ok(items.every(item => !('html' in item)), '요약 줄 글(html)은 없음');
  const late = loadSummary({ ignition: wall('2026-12-22T19:20') }).actualSummary(plan)[0];
  assert.deepEqual([late.gap, late.gapText], [20, '20분 늦음'], '늦으면 주황 배지');
  const sharp = loadSummary({ ignition: wall('2026-12-22T19:00') }).actualSummary(plan)[0];
  assert.deepEqual([sharp.gap, sharp.gapText], [0, '계획대로']);
  const none = loadSummary({ ignition: wall('2026-12-22T19:00') }).actualSummary({ ignitionHour: null, tieInHour: 6 })[0];
  assert.deepEqual([none.gap, none.gapText, none.text, none.tip], [null, '', '실제 보일러 점화 12/22 19:00', '실제 보일러 점화 12/22 19:00'], '비교할 계획 시점이 없으면 배지 없음');
  assert.doesNotMatch(view, /actualSummaryRow|ssp-actual-summary|ssp-actual-sum\b/, '화면·출력 모두 요약 줄 없음');
  assert.doesNotMatch(read('efficiency/startup-shutdown.css'), /\.ssp-actual-summary|\.ssp-actual-sum\b|\.ssp-actual-gap/, '요약 줄 CSS도 없음');
  assert.match(view, /<div class="ssp-legend">\$\{legend\}\$\{actualLegend\(plan\)\}<span class="ssp-legend-rate">승온: \$\{escape\(M\.heatingText\(plan\.heating\)\)\}<\/span>\$\{nowTag\}<\/div>\n        \$\{svg\}`;/, '화면: 제목 · 범례 다음 바로 그래프');
  assert.match(view, /<div class="ssp-report-legend">\$\{legend\}\$\{actualLegend\(plan\)\}<span class="ssp-report-rule">\$\{rule\}<\/span><\/div>\n        <figure class="ssp-chart ssp-report-chart">/, '출력: 범례 다음 바로 그래프');
});

test('범례 줄: 상자 대신 구분선 — 계획/실제 열쇠·승온은 왼쪽 구분선, 지금은 보라 점과 글자만(휴대폰은 구분선 없이 왼쪽부터)', () => {
  const css = read('efficiency/startup-shutdown.css');
  assert.match(css, /\.ssp-legend \.ssp-legend-actual \{ gap: 10px; padding: 0 0 0 14px; border-left: 1px solid #d6dde7; color: #334155; white-space: nowrap; \}/);
  assert.match(css, /\.ssp-legend \.ssp-legend-rate \{ padding: 0 0 0 14px; border-left: 1px solid #d6dde7; color: #8a5a00; \}/);
  assert.match(css, /\.ssp-legend \.ssp-legend-now \{ color: #5b21b6; font-weight: 600; \}/);
  assert.doesNotMatch(css, /\.ssp-legend \.ssp-legend-(rate|now|actual) \{[^}]*background/, '노란·보라·회색 상자 없음');
  assert.match(css, /\.ssp-legend-actual-item\.is-bar i \{ width: 10px; height: 10px; border-radius: 1px; opacity: \.3; \}/, '실제 발전량 칩도 막대처럼 .3');
  assert.match(css, /\.ssp-report-legend \.ssp-legend-actual-item\.is-bar i \{ width: 9px; height: 9px; opacity: \.3; \}/);
  assert.match(css, /\.ssp-legend :is\(\.ssp-legend-rate, \.ssp-legend-actual\) \{ padding: 0; border-left: 0; \}/, '휴대폰');
  for (const page of ['index.html', 'mobile-app/index.html']) assert.match(read(page), /\/efficiency\/startup-shutdown\.css\?v=20261225-v66/);
});
