'use strict';
// 맨홀 개폐관리: 오른쪽 위 설명과 도면 안내 글이 도면에 실제로 칠해지는 색과 같다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = name => fs.readFileSync(path.join(__dirname, '..', 'maintenance', name), 'utf8');

test('legend and hints describe the colors the diagram really uses', () => {
  const html = read('manhole-management.html'), css = read('manhole-management.css').replace(/\/\*[\s\S]*?\*\//g, ''), js = read('manhole-management.js');
  const legend = Object.fromEntries([...html.matchAll(/<span class="manhole-legend (is-open|is-close)">([^<]*)<\/span>/g)].map(match => [match[1], match[2]]));
  assert.deepEqual(legend, {'is-open': 'Open · 노란색', 'is-close': 'Close · 진한 회색'});
  // 같은 선택자를 여러 번 고쳐 쓴 파일이라, 마지막에 적용되는 배경색을 본다.
  const background = selector => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, names]) => names.split(',').some(name => name.trim() === selector))
    .map(([, , body]) => body.match(/background(?:-color)?:\s*(#[0-9a-f]{6})/i)?.[1]).filter(Boolean).at(-1);
  for (const [state, color] of [['is-open', '#f5dc16'], ['is-close', '#6f7782']]) {
    assert.equal(background(`.manhole-diagram-status-symbol.${state}`), color); assert.equal(background(`.manhole-legend.${state}::before`), color);
  }
  const hints = [...js.matchAll(/"([^"]*Open은 [^"]*)"/g)].map(match => match[1]);
  assert.equal(hints.length, 2); for (const hint of hints) { assert.match(hint, /Open은 노란색, Close는 진한 회색/); assert.doesNotMatch(hint, /미선택|빨간/); }
});
