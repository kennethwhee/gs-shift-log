'use strict';
// 마감 데이터 목록: 조정 표시를 그린 것 때문에 월 목록을 다시 조회하지 않는다(요청이 끝없이 반복되던 문제).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '..', 'maintenance', 'cofiring-closed-history-final-detail-v1.js'), 'utf8');

test('drawing the adjustment dots does not start another month request; real list changes do', async () => {
  const requests = [], timers = [], observers = [];
  const node = (...names) => ({nodeType: 1, classes: new Set(names), get classList() { const set = this.classes; return {contains: name => set.has(name), add: name => set.add(name), remove: name => set.delete(name)}; },
    setAttribute() {}, remove() { const cell = this.cell; cell.dots.splice(cell.dots.indexOf(this), 1); host.mutate({addedNodes: [], removedNodes: [this]}); }});
  const host = {mutate: record => observers.filter(item => item.target === host).forEach(item => item.callback([record]))};
  const group = date => {
    const cell = {dots: [], querySelector: selector => selector === 'strong' ? {insertAdjacentElement(_where, dot) { dot.cell = cell; dot.classes.add('cfh-final-adjust-dot'); cell.dots.push(dot); host.mutate({addedNodes: [dot], removedNodes: []}); }} : cell.dots[0] || null};
    return {...node('cfh-day-group'), classes: new Set(), classList: node().classList, cell, getAttribute: () => date, querySelector: () => cell};
  };
  const groups = [group('2026-12-23'), group('2026-12-22')];
  const panel = {querySelector: selector => selector === '[data-cfv15-month]' ? {value: '2026-12'} : null, querySelectorAll: () => groups};
  const document = {readyState: 'complete', body: node(), head: {appendChild() {}}, addEventListener() {}, getElementById: () => null, createElement: () => node(),
    querySelector: selector => selector.includes('[data-cfv15-host]') ? host : panel, querySelectorAll: () => []};
  const window = {document, addEventListener() {}, clearTimeout() {}, setTimeout(fn) { timers.push(fn); return timers.length; }, getShiftLogAuthHeaders: () => ({}),
    MutationObserver: class { constructor(callback) { this.callback = callback; } observe(target) { observers.push({target, callback: this.callback}); } disconnect() {} }};
  window.fetch = async url => { requests.push(String(url)); return {ok: true, status: 200, json: async () => ({ok: true, items: [{targetDate: '2026-12-23', adjustmentApplied: true}]})}; };
  vm.runInNewContext(source, {window, globalThis: window, document, MutationObserver: window.MutationObserver, fetch: window.fetch, Headers, URLSearchParams, console, setTimeout: window.setTimeout, clearTimeout() {}});
  const drain = async () => { for (let i = 0; i < 12; i++) { while (timers.length) timers.shift()(); await new Promise(resolve => setImmediate(resolve)); } };
  await drain();
  assert.equal(groups[0].cell.dots.length, 1); assert.equal(groups[1].cell.dots.length, 0);
  assert.equal(requests.length, 1, '표시를 그린 뒤 다시 조회하지 않는다'); assert.match(requests[0], /\?month=2026-12$/);
  host.mutate({addedNodes: [node('cfh-day-group')], removedNodes: []}); await drain();
  assert.equal(requests.length, 2, '목록이 실제로 바뀌면 한 번 더 확인한다');
});
