'use strict';
// 맨홀 개폐관리: 다른 계획정비대비 메뉴처럼 같은 탭으로 열리고, [업무일지로 돌아가기]로 돌아간다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const ORIGIN = 'https://log.test', PAGE = '/maintenance/manhole-management';

test('menu: 맨홀 개폐관리 opens in the same tab at the address Cloudflare Pages really serves', () => {
  const link = read('index.html').match(/<a\b[^>]*\bid="manholeManagementHeaderButton"[^>]*>\s*맨홀 개폐관리\s*<\/a>/)?.[0] || '';
  assert.ok(link, '새 창을 여는 button이 아니라 링크');
  // .html을 붙이면 Pages가 주소를 바꿔 보내 돌아가기 표식이 맞지 않는다.
  assert.match(link, new RegExp(`\\bhref="${PAGE}"`)); assert.match(link, new RegExp(`\\bdata-shift-log-target="${PAGE}"`));
});

test('page: return button is shown only when the page was opened from the 업무일지', () => {
  const html = read('maintenance/manhole-management.html'), helper = read('maintenance/shift-log-navigation.js');
  const button = html.match(/<button\b[^>]*\bid="manholeHomeButton"[^>]*>[\s\S]*?<\/button>/)?.[0] || '';
  assert.match(button, /\bdata-shift-log-return\b/); assert.match(button, /\bhidden\b/); assert.equal(button.replace(/<[^>]*>/g, '').trim(), '업무일지로 돌아가기');
  const version = read('index.html').match(/shift-log-navigation\.js\?v=([\w-]+)/)[1];
  const order = [`/maintenance/shift-log-navigation.js?v=${version}`, 'manhole-management.js?v='].map(name => html.indexOf(name));
  assert.ok(order[0] > 0 && order[1] > order[0], '돌아가기 기능을 먼저 불러온다'); assert.match(html, /id="manholeCloseButton"[^>]*\bhidden\b/, '휴대폰용 닫기 버튼은 그대로');

  const storage = new Map(), sessionStorage = {getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key)};
  class Element { constructor() { this.dataset = {}; this.hidden = true; } setAttribute() {} addEventListener() {} }
  const visit = address => {
    const url = new URL(address, ORIGIN), control = new Element(), moved = [];
    const history = {state: null, replaceState(state) { history.state = state; }};
    const document = {readyState: 'complete', addEventListener() {}, querySelectorAll: () => [control]};
    const window = {document, history, sessionStorage, name: '', addEventListener() {}, location: {href: url.href, origin: url.origin, pathname: url.pathname, assign: to => moved.push(to)}};
    vm.runInNewContext(helper, {window, document, Element, HTMLAnchorElement: class {}, URL, CustomEvent: class {}});
    return {window, control, moved};
  };
  const log = visit('/'); assert.equal(log.window.GSShiftLogNavigation.navigate(PAGE), true); assert.deepEqual(log.moved, [PAGE]);
  assert.equal(visit(PAGE).control.hidden, false, '업무일지에서 들어오면 보인다'); assert.equal(visit(PAGE).control.hidden, true, '주소로 바로 열면 숨긴다');
});

test('page: unsaved changes are asked about once, and cancel keeps the page', () => {
  const source = read('maintenance/manhole-management.js');
  const block = source.slice(source.indexOf('  let leaveConfirmed = false;'), source.lastIndexOf('  loadDocument();\n})();')); assert.match(block, /gs-shift-log-before-return/);
  const listeners = {}, state = {dirty: false}, asked = []; let answer = true;
  const window = {addEventListener: (type, fn) => { listeners[type] = fn; }, confirm: message => { asked.push(message); return answer; }};
  vm.runInNewContext(block, {window, state});
  const fire = type => { const event = {prevented: false, preventDefault() { this.prevented = true; }}; listeners[type](event); return event.prevented; };
  assert.equal(fire('gs-shift-log-before-return'), false); assert.equal(fire('beforeunload'), false); assert.equal(asked.length, 0, '바꾼 것이 없으면 묻지 않는다');
  state.dirty = true; answer = false;
  assert.equal(fire('gs-shift-log-before-return'), true, '취소하면 그대로 머문다'); assert.equal(fire('beforeunload'), true, '다른 길로 나갈 때는 브라우저가 묻는다');
  answer = true; asked.length = 0;
  assert.equal(fire('gs-shift-log-before-return'), false); assert.equal(fire('beforeunload'), false, '확인한 뒤 또 묻지 않는다');
  assert.equal(asked.length, 1); assert.match(asked[0], /저장하지 않고 업무일지로 돌아갈까요/);
  listeners.pageshow(); assert.equal(fire('beforeunload'), true, '다시 돌아온 화면은 처음처럼 지킨다');
});
