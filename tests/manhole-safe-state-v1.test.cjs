'use strict';
// 맨홀 개폐관리(MANHOLE_SAFE_STATE_V1): 상태를 모르면 Close로 보이지 않는다. 못 불러왔으면 '확인 불가', 저장한 적이 없으면 '미확인'.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const source = read('maintenance/manhole-management.js');
const cut = (from, to) => { const a = source.indexOf(from), b = source.indexOf(to, a); assert.ok(a >= 0 && b > a, `${from} ~ ${to}`); return source.slice(a, b); };

function page(view, stored) {
  const box = () => ({ textContent: '', hidden: null });
  const elements = { openCount: box(), closeCount: box(), unknownCount: box(), unknownLegend: box(), closeUnknownButton: box() };
  const context = vm.createContext({ management: { escapeHtml: String }, state: { view, rows: [] }, elements });
  vm.runInContext(`${cut('  const MASTER_LOCATIONS = [', '  const DIAGRAM_MARKERS_BY_NO')}
${cut('  function cloneMasterRows() {', '  function setLoading(')}
${cut('  function getRowClass(', '  const DIAGRAM_OPEN_GROUPS')}
${cut('  function renderSummary() {', '  function formatClock(')}
globalThis.used = { mergeStoredRows, getRowClass, getStatusSelectHtml, renderSummary };`, context);
  context.state.rows = context.used.mergeStoredRows(stored);
  context.used.renderSummary();
  return { ...context.used, rows: context.state.rows, counts: ['openCount', 'closeCount', 'unknownCount'].map(key => elements[key].textContent), elements };
}

test('저장한 적이 없는 호기는 46개소 모두 미확인이고 Close는 0이다', () => {
  const p = page('ready', []);
  assert.deepEqual(p.counts, ['0', '0', '46']);
  assert.ok(p.rows.every(row => row.status === '' && p.getRowClass(row) === 'is-unknown'));
  assert.match(p.getStatusSelectHtml(p.rows[0]), /<option value="" selected disabled>미확인<\/option>/);
  assert.equal(p.elements.unknownLegend.hidden, false); assert.equal(p.elements.closeUnknownButton.hidden, false); assert.match(p.elements.closeUnknownButton.textContent, /미확인 46개소 모두 Close로/);
});
test('못 불러왔으면 개소 수를 0으로 적지 않고 상태도 고를 수 없다', () => {
  for (const view of ['failed', 'loading']) {
    const p = page(view, []), html = p.getStatusSelectHtml(p.rows[0]);
    assert.deepEqual(p.counts, ['–', '–', '–'], view); assert.match(html, /\bdisabled\b/); assert.doesNotMatch(html, /value="close"|value="open"/); assert.equal(p.elements.closeUnknownButton.hidden, true);
  }
  assert.match(page('failed', []).getStatusSelectHtml({ no: 1, location: 'x', status: 'close' }), /확인 불가/);
});
test('저장된 Open · Close는 그대로 보이고, 모두 정해지면 미확인 표시는 숨는다', () => {
  const p = page('ready', Array.from({ length: 34 }, (_, index) => ({ no: index + 1, status: index < 2 ? 'Open' : 'close' })));
  assert.deepEqual(p.counts, ['2', '44', '0']); assert.equal(p.elements.unknownLegend.hidden, true); assert.equal(p.elements.closeUnknownButton.hidden, true);
  assert.doesNotMatch(p.getStatusSelectHtml(p.rows[0]), /미확인/); assert.equal(p.getRowClass(p.rows[0]), 'is-open'); assert.equal(p.getRowClass(p.rows[5]), 'is-close');
});
test('화면 파일에 계속 보이는 안내와 다시 불러오기 · 로그인 단추가 있다', () => {
  const html = read('maintenance/manhole-management.html');
  for (const id of ['manholeAlert', 'manholeAlertText', 'manholeAlertLogin', 'manholeAlertReload', 'manholeUnknownCount', 'manholeUnknownLegend', 'manholeCloseUnknownButton']) assert.match(html, new RegExp(`id="${id}"`), id);
});
