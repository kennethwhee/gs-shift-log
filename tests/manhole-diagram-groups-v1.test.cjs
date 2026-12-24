'use strict';
// 맨홀 개폐관리: 한 자리에 두 번호가 있는 25~34번(FBHE·Seal Pot)도 목록 상태대로 도면에 칠해진다.
// 예전에는 묶음 번호를 읽지 못해 Open으로 바꿔도 회색(닫힘 모양) 그대로였다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '..', 'maintenance', 'manhole-management.js'), 'utf8');
const cut = (from, to) => { const start = source.indexOf(from), end = source.indexOf(to, start); assert.ok(start > 0 && end > start, from); return source.slice(start, end); };
const code = cut('  const DIAGRAM_MARKERS_BY_NO = {', '\n  };') + '\n  };\n' + cut('  const DIAGRAM_OPEN_GROUPS = [', '\n  ];') + '\n  ];\n' + cut('  function renderDiagramStatusMarkers() {', '  function setDiagramRowHighlight(');

function draw(open) {
  const overlay = {innerHTML: ''};
  const selects = Array.from({length: 34}, (_, index) => ({value: open.includes(index + 1) ? 'open' : 'close', closest: () => ({querySelector: () => ({textContent: ` ${index + 1} `})})}));
  const document = {querySelector: selector => selector === '.manhole-diagram-overlay' ? overlay : selects[0], querySelectorAll: () => selects};
  vm.runInNewContext(`${code}\nrenderDiagramStatusMarkers();`, {document, window: {}});
  const states = {};
  for (const [, state, group] of overlay.innerHTML.matchAll(/manhole-diagram-status-symbol is-(\w+)"\s+data-manhole-diagram-status-group="([^"]+)"/g)) (states[group] ||= new Set()).add(state);
  return Object.fromEntries(Object.entries(states).map(([group, set]) => [group, [...set].join()]));
}

test('every manhole on the diagram follows its list status, the paired numbers 25~34 included', () => {
  const closed = draw([]);
  assert.equal(Object.keys(closed).length, 29); assert.deepEqual([...new Set(Object.values(closed))], ['close']);
  for (let no = 1; no <= 24; no++) assert.equal(draw([no])[String(no)], 'open', `${no}번`);
  for (let no = 25; no <= 29; no++) {
    const group = `${no}-${no + 5}`;
    assert.equal(draw([no, no + 5])[group], 'open', `${group} 둘 다 Open`);
    for (const one of [no, no + 5]) { const states = draw([one]); assert.equal(states[group], 'mixed', `${one}번만 Open`); assert.equal(Object.values(states).filter(state => state !== 'close').length, 1); }
  }
});
