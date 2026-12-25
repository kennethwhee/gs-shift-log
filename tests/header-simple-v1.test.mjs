// 효율팀 > 기동/정지 CURVE 위쪽 단순하게(HEADER_SIMPLE_V1, 12-24)
// 사용자 16:31 '여기가 너무 복잡스럽고 처음 이용하는 사람 기준에서 어려울 것 같아' · 16:32 '정지도 마찬가지야'
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = path => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const view = read('efficiency/startup-shutdown.js');
const stop = read('efficiency/shutdown-plan.js');
const css = read('efficiency/startup-shutdown.css');

test('one tool row: [계획 ▼][＋ 새 계획] … [↶][↷][더보기][저장] — the rarely used actions sit in the 더보기 menu with a line each', () => {
  const tools = view.match(/const editTools = prefix => `([\s\S]*?)`;/)[1];
  assert.match(tools, /class="ssp-icon-btn" data-\$\{prefix\}-undo[^>]*aria-label="되돌리기"[^>]*>↶</);
  assert.match(tools, /class="ssp-icon-btn" data-\$\{prefix\}-redo[^>]*aria-label="다시 하기"[^>]*>↷</);
  assert.match(tools, /data-\$\{prefix\}-more aria-haspopup="true" aria-expanded="false"[^>]*>더보기</);
  const order = ['reload', 'copy', 'template', 'history', 'delete'].map(name => tools.indexOf(`data-\${prefix}-${name}`));
  assert.ok(order.every((at, index) => at > 0 && (index === 0 || at > order[index - 1])), 'menu order: 불러오기 · 복사 · 표준 등록 · 이력 · 삭제');
  for (const name of ['최신 내용 불러오기', '복사해서 새로', '표준으로 등록', '저장 이력', '삭제']) assert.match(tools, new RegExp(`<b>${name}</b><small>[^<]+</small>`));
  assert.match(tools, /role="menu"[^>]*hidden>/, 'menu starts closed');
  // 기동: 계획 줄
  assert.match(view, /<div class="ssp-plan-buttons">\s*<button type="button" class="ssp-new-btn" data-ssp-new[^>]*>＋ 새 계획<\/button>\s*<button type="button" class="ssp-phone-reload" data-ssp-reload[^>]*>최신 내용 불러오기<\/button>\s*\$\{editTools\('ssp'\)\}\s*<button type="button" class="ssp-primary" data-ssp-save>저장<\/button>/);
  assert.doesNotMatch(view, /<button type="button" data-ssp-delete>삭제<\/button>/, 'no loose delete button');
  assert.match(view, /<div class="ssp-meta" role="group" aria-label="계획 정보">/);
  // 정지: 같은 모양([긴급정비 커브] 단추는 PICKER_TIDY_V1에서 뺌 — [새 계획] 창의 긴급정비 정지)
  assert.match(stop, /<button type="button" class="ssp-new-btn" data-ssd-new[^>]*>＋ 새 계획<\/button>\s*\$\{edit \? `<button type="button" class="ssp-phone-reload" data-ssd-reload/);
  assert.match(stop, /\$\{edit \? `<button type="button" class="ssp-phone-reload" data-ssd-reload[^`]*\$\{edit\.editTools\('ssd'\)\}` : `<button type="button" data-ssd-reload>최신 내용 불러오기<\/button>\s*<button type="button" data-ssd-delete>삭제<\/button>`\}/, 'old shared file: loose buttons as before');
  assert.match(stop, /<div class="ssp-meta" role="group" aria-label="계획 정보">/);
});

test('the menu opens and closes by itself, the phone ↻ and the menu item share one disabled state', () => {
  assert.match(view, /function bindMoreMenu\(root, prefix\) \{[\s\S]*?menu\.addEventListener\('click', event => \{ if \(event\.target\.closest\('button'\)\) set\(false\); \}\);[\s\S]*?event\.key === 'Escape' && !menu\.hidden/);
  assert.match(view, /bindMoreMenu\(panel, 'ssp'\);/);
  assert.match(view, /editTools, bindMoreMenu, focusKey,/, 'shared with the shutdown tab');
  assert.match(stop, /if \(shared\.bindMoreMenu\) shared\.bindMoreMenu\(pane, 'ssd'\);/);
  assert.match(view, /panel\.querySelectorAll\('\[data-ssp-reload\]'\)\.forEach\(button => \{ button\.disabled = busy \|\| !state\.current; \}\);/);
  assert.match(stop, /pane\.querySelectorAll\('\[data-ssd-reload\]'\)\.forEach\(button => \{ button\.disabled = busy \|\| !state\.current; \}\);/);
  // 메뉴 안 단추도 예전처럼 같은 click 처리로(속성만 보고 고름)
  assert.match(view, /button\.hasAttribute\('data-ssp-reload'\)/);
  assert.match(stop, /button\.hasAttribute\('data-ssd-reload'\)/);
});

test('승온율 기준·주요 시점 are folded behind one button with a one-line summary; the PC remembers if they were open', () => {
  assert.match(view, /<button type="button" class="ssp-adv-toggle" data-ssp-adv-toggle aria-expanded="false" aria-controls="sspAdvSettings"[^>]*>승온율·주요 시점<\/button>\s*<span class="ssp-adv-summary" data-ssp-adv-summary><\/span>\s*<div class="ssp-adv" id="sspAdvSettings" data-ssp-adv>\s*<fieldset class="ssp-heating"/);
  assert.match(view, /<div class="ssp-milestones"[\s\S]*?data-ssp-meta="tieInHour"[\s\S]*?<\/div>\s*<\/div>\s*<\/div>/);
  assert.match(view, /const ADV_OPEN_KEY = 'gsShiftLog\.startup\.advOpen';/);
  assert.match(view, /button\.hasAttribute\('data-ssp-adv-toggle'\)\) setAdvOpen\(!\$\('curve-settings'\)\.classList\.contains\('is-adv-open'\)\);/);
  assert.match(view, /function renderStatus\(\) \{\s*history\.note\(editGroup\);[^\n]*\n\s*const advText = \$\('adv-summary'\);\s*if \(advText\) advText\.textContent = advSummary\(state\.plan\);/);
  const source = view.match(/function advSummary\(plan\) \{[\s\S]*?\n  \}/)[0];
  const advSummary = new Function('finite', `${source}; return advSummary;`)(value => typeof value === 'number' && Number.isFinite(value));
  assert.equal(advSummary({ heating: { below: 40, pivot: 550, above: 80 }, ignitionHour: 0, fuelSwitchHour: 3, tieInHour: 5 }),
    '승온율 550℃까지 40℃/h · 그 외 80℃/h · 점화 0hr · 연료 전환 3hr · Tie-in 5hr');
  assert.equal(advSummary({ heating: { below: 40, from: 270, pivot: 550, above: 80 }, ignitionHour: null }), '승온율 270~550℃ 40℃/h · 그 외 80℃/h');
  assert.equal(advSummary({ heating: {} }), '정하지 않음');
  assert.equal(advSummary({ heating: { below: 80, pivot: 550, above: 80 }, ignitionHour: 0, fuelSwitchHour: 4, tieInHour: 6 }), '승온율 80℃/h · 점화 0hr · 연료 전환 4hr · Tie-in 6hr', '구간 안팎이 같으면 한 번만(DESIGN_POLISH_V1)');
  assert.equal(advSummary({ heating: { below: 80, from: 270, pivot: 550, above: 80 } }), '승온율 80℃/h');
});

test('CSS: PC gets the new rows, the menu floats, tabs are underlined; phones keep the old view (↻ only, milestones always shown)', () => {
  const pc = css.slice(css.indexOf('/* HEADER_SIMPLE_V1'));
  assert.match(pc, /@media screen and \(min-width: 769px\) \{/);
  assert.match(pc, /\.ssp-plan-buttons > \.ssp-edit-tools \{ margin-left: auto; gap: 6px; \}/);
  assert.match(pc, /\.ssp-more-menu \{ position: absolute; top: calc\(100% \+ 5px\); right: 0; z-index: 40;/);
  assert.match(pc, /\.ssp-meta \{ display: flex; align-items: center;[^}]*background: #f8fafc; \}/);
  assert.match(pc, /\.ssp \.ssp-sub-tabs button\[aria-selected="true"\] \{ border-bottom-color: var\(--ssp-tab-line\);/);
  assert.match(pc, /\.ssp-curve-settings:not\(\.is-adv-open\) > \.ssp-adv \{ display: none; \}/);
  assert.match(pc, /\.ssp-curve-settings\.is-adv-open > \.ssp-adv-summary \{ display: none; \}/);
  assert.match(pc, /@media \(max-width: 768px\) \{[^}]*\.ssp \.ssp-phone-reload \{ display: inline-block !important; \}[^}]*\.ssp \.ssp-adv \{ display: contents !important; \}[^}]*:is\(\.ssp-adv-toggle, \.ssp-adv-summary\) \{ display: none !important; \}/);
  assert.match(css, /@media \(max-width: 768px\) \{[^}]*\.ssp-edit-tools \{ display: none !important; \}/, 'phones still have no edit tools or menu');
  assert.doesNotMatch(css, /\.ssp-toprow > \.ssp-meta \{ display: contents; \}/, 'the old one-long-row layout is gone');
  for (const page of ['index.html', 'mobile-app/index.html']) {
    const html = read(page);
    assert.match(html, /\/efficiency\/startup-shutdown\.css\?v=20261225-v65/);
    assert.match(html, /\/efficiency\/startup-shutdown\.js\?v=20261225-v65/);
    assert.match(html, /\/efficiency\/shutdown-plan\.js\?v=20261224-v20/);
  }
});

// ESC_LAYER_V1 (12-24 라이브 확인): [더보기]·[저장 이력]에서 Esc를 누르면 그 창만 닫히고 효율팀 창은 그대로
test('Esc closes only the 더보기 menu or the 저장 이력 box, never the 효율팀 window behind it', () => {
  const source = ['bindMoreMenu', 'bindPopover'].map(name => view.match(new RegExp(`function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n  \\}`))[0]).join('\n');
  const listeners = [];
  const doc = { addEventListener: (type, fn, capture = false) => listeners.push({ type, fn, capture: Boolean(capture) }) };
  const press = key => { // capture 먼저, 멈추면 bubble(효율팀 창의 Esc)은 못 받는다
    const event = { key, stopped: false, defaultPrevented: false, stopPropagation() { this.stopped = true; }, preventDefault() { this.defaultPrevented = true; } };
    for (const phase of [true, false]) for (const item of listeners) if (item.type === 'keydown' && item.capture === phase && !event.stopped) item.fn(event);
    return event;
  };
  let windowClosed = 0, focused = null;
  doc.addEventListener('keydown', event => { if (event.key === 'Escape') windowClosed += 1; }); // script.js가 먼저 단 효율팀 창 Esc
  const el = (extra = {}) => ({ dataset: {}, attrs: {}, handlers: {}, hidden: false, setAttribute(name, value) { this.attrs[name] = value; },
    addEventListener(type, fn) { this.handlers[type] = fn; }, contains(node) { return node === this; }, focus() { focused = this; }, closest: () => null, ...extra });
  const moreBtn = el(), menu = el({ hidden: true }), more = el({ querySelector: selector => (selector === '.ssp-more-btn' ? moreBtn : null) });
  const historyBtn = el({ closest: selector => (selector === '[hidden]' ? (menu.hidden ? menu : null) : selector === '.ssp-more' ? more : null) });
  const root = { querySelector: selector => ({ '[data-ssp-more]': moreBtn, '[data-ssp-more-menu]': menu })[selector] || null };
  const { bindMoreMenu, bindPopover } = new Function('document', `${source}; return { bindMoreMenu, bindPopover };`)(doc);
  bindMoreMenu(root, 'ssp');
  moreBtn.handlers.click();
  assert.equal(menu.hidden, false, 'menu opened');
  const first = press('Escape');
  assert.equal(menu.hidden, true, 'Esc closes the menu');
  assert.equal(focused, moreBtn, 'focus back on 더보기');
  assert.equal(windowClosed, 0, 'the 효율팀 window stays open');
  assert.equal(first.defaultPrevented, true);
  const pop = el({ hidden: false });
  bindPopover(pop, historyBtn);
  focused = null;
  press('Escape');
  assert.equal(pop.hidden, true, 'Esc closes the 저장 이력 box');
  assert.equal(focused, moreBtn, '저장 이력 sits in the closed menu → focus goes to 더보기');
  assert.equal(windowClosed, 0, 'the 효율팀 window still stays open');
  press('Escape');
  assert.equal(windowClosed, 1, 'with nothing open, Esc closes the 효율팀 window as before');
  for (const name of ['bindMoreMenu', 'bindPopover']) assert.match(view.match(new RegExp(`function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n  \\}`))[0], /document\.addEventListener\('keydown', event => \{[\s\S]*?event\.stopPropagation\(\);[\s\S]*?\}, true\);/);
});
