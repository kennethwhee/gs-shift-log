// 효율팀 창 정리(PC 전용) — 창 크기·메뉴 자리·글자, ARM ROLL 그래프 글자
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = name => fs.readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const css = read('efficiency/team-layout-v1.css').replace(/\/\*[\s\S]*?\*\//g, '');
const html = read('index.html');
const script = read('script.js');

/** 중괄호를 세어 @media 묶음과 그 안의 규칙(선택자 · 내용)으로 나눈다 */
function blocks(text) {
  const out = []; let depth = 0, start = 0, head = '';
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '{') { if (depth++ === 0) { head = text.slice(start, i).trim(); start = i + 1; } }
    else if (text[i] === '}') { if (--depth === 0) { out.push({ head, body: text.slice(start, i) }); start = i + 1; } }
    assert.ok(depth >= 0, '닫는 괄호가 더 많음');
  }
  assert.equal(depth, 0, '괄호가 안 맞음');
  assert.equal(text.slice(start).trim(), '');
  return out;
}

const media = blocks(css);
const rules = media.flatMap(m => blocks(m.body).map(r => ({ media: m.head, selector: r.head.replace(/\s+/g, ' '), body: r.body })));

test('휴대폰·좁은 창에는 걸리지 않는다: 모든 규칙이 1024px 이상에서만', () => {
  assert.ok(media.length >= 5);
  for (const m of media) {
    assert.match(m.head, /^@media screen and \(min-width: (\d+)px\)/);
    assert.ok(Number(m.head.match(/min-width: (\d+)px/)[1]) >= 1024, m.head);
  }
});

test('효율팀 창 밖이나 기동/정지 화면 안쪽은 건드리지 않는다', () => {
  assert.ok(rules.length > 80);
  for (const r of rules) {
    assert.match(r.selector, /#efficiencyTeamModal/, r.selector);
    assert.doesNotMatch(r.selector, /#efficiencyStartupShutdownView|#efficiencyStartupProcedureView|\.ssp|\.ssd/, r.selector);
  }
});

test('창 틀은 기동/정지 창과 같은 값이다', () => {
  const startup = read('efficiency/startup-shutdown.css');
  assert.match(startup, /#efficiencyTeamModal\[data-ssp-wide="true"\] \{ padding: 8px !important; \}/);
  const of = part => rules.find(r => r.media.endsWith('(min-width: 1024px)') && r.selector.endsWith(part)).body.replace(/\s+/g, ' ');
  assert.match(of('#efficiencyTeamModal#efficiencyTeamModal'), /padding: 8px !important/);
  assert.match(of('> .efficiency-team-panel'), /width: calc\(100vw - 16px\) !important; max-width: none !important; height: calc\(100dvh - 16px\) !important/);
  assert.match(of('.efficiency-team-modal__body'), /grid-template-columns: 210px minmax\(0, 1fr\) !important; gap: 16px !important; padding: 16px !important/);
});

test('아래 단추 줄은 붙박이고 [첨부 비우기]는 [최종 엑셀 만들기]의 반대쪽 끝이다', () => {
  const at = text => rules.find(r => r.media.endsWith('(min-width: 1024px)') && r.selector.endsWith(text)).body;
  assert.match(at('.efficiency-morning-meeting-actions'), /position: sticky/);
  const order = id => Number(at(id).match(/order: (\d)/)[1]);
  const remove = order('#clearEfficiencyMorningMeetingAttachmentsButton'), analyze = order('#analyzeEfficiencyMorningMeetingButton'), make = order('#createEfficiencyMorningMeetingWorkbookButton');
  assert.ok(remove < analyze && analyze < make);
  assert.equal(remove, 0);
});

test('숫자 카드 머리글: 상태 문구가 길어도 제목과 겹치지 않게 날짜를 다른 줄에 둔다', () => {
  const preview = '#efficiencyMorningMeetingAutoPreview ';
  const at = part => rules.find(r => r.media.endsWith('(min-width: 1024px)') && r.selector.endsWith(preview + part)).body.replace(/\s+/g, ' ');
  const card = '.efficiency-morning-meeting-auto-card', header = `${card}__header`, meta = `${card}__meta`;

  // 전력·증기·유기성: 첫 줄 [제목 | 상태 | 다시 조회], 둘째 줄 [날짜 … 수정]
  const daily = '.morning-card-override-unified-header';
  assert.match(at(`${daily} > ${header}`), /grid-template-columns: minmax\(min-content, 1fr\) minmax\(0, auto\) auto/);
  assert.match(at(`${daily} > ${header} > div:first-child`), /grid-area: 1 \/ 1/);
  assert.match(at(`${daily} ${meta}`), /display: contents/);
  assert.match(at(`${daily} ${meta} > ${card}__badge`), /grid-area: 1 \/ 2/);
  assert.match(at(`${daily} ${meta} > button`), /grid-area: 1 \/ 3/);
  assert.match(at(`${daily} ${meta} > small`), /grid-area: 2 \/ 1 \/ 3 \/ 4/);
  // 날짜가 길어 단추 밑으로 들어가도 단추 글자와 섞이지 않게 바탕을 칠한다
  assert.match(at(`${daily} > ${header} > .morning-card-override-controls`), /z-index: 1;.*grid-area: 2 \/ 1 \/ 3 \/ 4;.*background: #ffffff/);

  // 터빈·Silo: 날짜는 제목 위
  const turbine = '.is-turbine-silo-merged';
  assert.match(at(`${turbine} ${meta} > small`), /grid-area: 1 \/ 1/);
  assert.match(at(`${turbine} > ${header} > div:first-child`), /grid-area: 2 \/ 1/);

  // 제목 칸은 제목 너비보다 좁아지지 않는다
  for (const part of [`${daily} > ${header}`, `${turbine} > ${header}`, `:is(.is-water, .is-limestone) > ${header}`]) assert.match(at(part), /grid-template-columns: minmax\(min-content, 1fr\)/, part);
});

test('화면에서 다른 효율팀 스타일보다 뒤에 읽고 새 script.js를 받게 한다', () => {
  const at = html.indexOf('/efficiency/team-layout-v1.css?v=');
  assert.ok(at > 0);
  assert.equal(html.indexOf('/efficiency/team-layout-v1.css', at + 5), -1);
  for (const name of ['/efficiency/startup-shutdown.css', '/efficiency/smp-dispatch.css', '/maintenance/morning-meeting-cofiring-card.css', '/maintenance/morning-meeting-card-overrides-v1.css', '/maintenance/limestone-hydrated-lime-tab-green-v1.css']) {
    assert.ok(html.indexOf(name) < at, name);
  }
  assert.ok(at < html.indexOf('</head>'));
  assert.match(html, /src="script\.js\?v=[^"]*armChart=20261225-v1/);
});

/* ---------- ARM ROLL 그래프 ---------- */

function drawChart({ clientWidth, mobile = false, rows, observer }) {
  const begin = script.indexOf('function renderArmRollBoxChart() {');
  const end = script.indexOf('실제 측정값 변화 기준 증가량 재계산', begin);
  const source = script.slice(begin, script.lastIndexOf('/*', end));
  const chart = { clientWidth, innerHTML: '', dataset: {} };
  const context = {
    chart, Math, Number, String, Array, Set, Boolean, Object,
    getArmRollBoxElements: () => ({ chart }),
    state: { dailyRows: rows, replacementEvents: [{ date: rows[1].date }] },
    window: { innerWidth: mobile ? 393 : 1920, matchMedia: () => ({ matches: mobile }), ...(observer ? { ResizeObserver: observer } : {}) },
    document: { querySelector: () => null },
    REPLACEMENT_RECOMMEND_LEVEL: 50, WARNING_LEVEL: 70,
    hasArmRollBoxNumericValue: value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value)),
    escapeArmRollBoxHtml: String, formatArmRollBoxNumber: String
  };
  vm.createContext(context);
  vm.runInContext(`${source}\nthis.draw = renderArmRollBoxChart;`, context);
  context.draw();
  return { chart, draw: context.draw };
}

const rows = ['2026-12-22', '2026-12-23', '2026-12-24'].map((date, i) => ({ date, armRoll: { level: 10 * i }, scrap: { level: 20 }, armRollUnit2: { level: 65 }, scrapUnit2: null }));
const viewBox = chart => chart.innerHTML.match(/viewBox="0 0 (\d+) (\d+)"/).slice(1).map(Number);
const label = (chart, text) => { const m = chart.innerHTML.match(new RegExp(`<text\\s+x="([\\d.]+)"\\s+y="([\\d.]+)"\\s+text-anchor="(\\w+)"[^>]*>\\s*${text}\\s*</text>`)); return { x: Number(m[1]), anchor: m[3] }; };

test('PC 그래프는 실제 너비에 맞춰 그려 글자가 옆으로 늘어나지 않는다', () => {
  for (const clientWidth of [1616, 1086, 760]) {
    const { chart } = drawChart({ clientWidth, rows });
    const [w, h] = viewBox(chart);
    const sideways = (clientWidth - 24) / w, upright = 275 / h;
    assert.ok(Math.abs(sideways / upright - 1) < 0.002, `${clientWidth}: ${sideways / upright}`);
  }
});

test('숨어 있어 너비를 모르면 예전처럼 1000으로 그리고, 보이면 그 너비로 다시 그린다', () => {
  let notify, watched = 0;
  class Observer { constructor(callback) { notify = callback; } observe() { watched += 1; } }
  const { chart, draw } = drawChart({ clientWidth: 0, rows, observer: Observer });
  assert.equal(viewBox(chart)[0], 1000);
  assert.equal(watched, 1);
  notify(); // 아직 숨어 있음
  assert.equal(viewBox(chart)[0], 1000);
  chart.clientWidth = 1616; notify();
  assert.equal(viewBox(chart)[0], Math.round(1592 * 300 / 275));
  const before = chart.innerHTML; chart.innerHTML = 'x'; notify(); // 너비가 그대로면 다시 그리지 않는다
  assert.equal(chart.innerHTML, 'x'); chart.innerHTML = before;
  draw(); assert.equal(watched, 1); // 지켜보기는 한 번만
});

test('70 경보·50 요청 글자는 PC에서 점선 밖 오른쪽에, 휴대폰은 예전 그대로', () => {
  const pc = drawChart({ clientWidth: 1616, rows }).chart, edge = viewBox(pc)[0] - 72;
  for (const text of ['70 경보', '50 요청', '80%']) assert.deepEqual(label(pc, text), { x: edge + 7, anchor: 'start' });
  const phone = drawChart({ clientWidth: 360, mobile: true, rows }).chart, side = viewBox(phone)[0] - 50;
  for (const text of ['70 경보', '50 요청']) assert.deepEqual(label(phone, text), { x: side - 7, anchor: 'end' });
  assert.deepEqual(label(phone, '80%'), { x: side + 7, anchor: 'start' });
  assert.equal(viewBox(phone)[0], Math.round(348 * 300 / 220));
});
