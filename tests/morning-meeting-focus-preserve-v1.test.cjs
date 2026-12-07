'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../maintenance/morning-meeting-instant-restore-v1.js'), 'utf8');
const D = '2026-12-04', NEXT = '2026-12-05', COLD = 'is-mm-instant-restore-cold';
class Element {
  constructor(tag = 'span', id = '', value = '') {
    this.tagName = tag.toUpperCase(); this.id = id; this.textContent = value; this.dataset = {};
    this.children = []; this.attributes = new Map(); this.scrollTop = 0;
    const names = new Set();
    this.classList = { add: (...items) => items.forEach(x => names.add(x)), remove: (...items) => items.forEach(x => names.delete(x)),
      contains: name => names.has(name), toggle: (name, enabled) => enabled ? names.add(name) : names.delete(name) };
  }
  get childElementCount() { return this.children.length; }
  appendChild(node) { this.children.push(node); return node; }
  querySelectorAll(selector) { return this.children.flatMap(node => [node, ...node.querySelectorAll(selector)]).filter(node => selector !== '[id]' || node.id); }
  contains(node) { return node === this || this.children.some(child => child.contains(node)); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
}
function fixture({ rich = false, blockedStorage = false } = {}) {
  const root = new Element('html'), head = root.appendChild(new Element('head'));
  const panel = root.appendChild(new Element('section', 'efficiencyMorningMeetingWaterPanel'));
  panel.dataset.morningMeetingAutoBaseDate = D;
  const preview = panel.appendChild(new Element('section', 'efficiencyMorningMeetingAutoPreview'));
  const cells = Array.from({ length: rich ? 20 : 6 }, (_, n) => preview.appendChild(new Element('span', 'saved-card-value-' + n, String(100 + n))));
  // The screenshot has meaningful power/limestone values, which are correctly
  // excluded from generic snapshots because their dated providers own them.
  preview.appendChild(new Element('span', 'efficiencyMorningMeetingAutoDailyGeneratorEcmsGen1', '4,059,169.5 kWh'));
  preview.appendChild(new Element('span', 'efficiencyMorningMeetingAutoLimestoneUnitOneUsage', '30.95 t'));
  const listeners = new Map(), windowListeners = new Map(), observers = [], storage = new Map(), timers = new Map(), resets = new Set();
  let now = Date.parse('2026-12-05T20:00:00Z'), next = 0, requests = 0;
  const listen = (map, type, fn) => { if (!map.has(type)) map.set(type, []); map.get(type).push(fn); };
  const document = { readyState: 'complete', hidden: false, head, documentElement: root,
    getElementById: id => root.querySelectorAll('[id]').find(node => node.id === id) || null,
    createElement: tag => new Element(tag), addEventListener: (type, fn) => listen(listeners, type, fn) };
  class Clock extends Date { constructor(...args) { super(...(args.length ? args : [now])); } static now() { return now; } }
  const window = { document, HTMLElement: Element, localStorage: {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => { if (blockedStorage) throw new Error('Storage blocked'); storage.set(key, value); }
  }, addEventListener: (type, fn) => listen(windowListeners, type, fn),
    setTimeout: (fn, delay = 0) => { const id = ++next; timers.set(id, { fn, at: now + delay }); return id; },
    clearTimeout: id => timers.delete(id), isMorningMeetingSelectedDateResetActive: date => resets.has(date),
    fetch: () => { requests++; throw new Error('Window activation must not fetch'); } };
  class MutationObserver { constructor(fn) { this.fn = fn; observers.push(this); } observe(target) { this.target = target; } }
  vm.runInNewContext(source, { window, MutationObserver, Date: Clock, console: { warn() {} } });
  function advance(ms) {
    const end = now + ms; let steps = 0;
    while (true) {
      const due = [...timers].filter(([, task]) => task.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break; assert.ok(++steps < 100, 'display timers must settle');
      const [id, task] = due; timers.delete(id); now = task.at; task.fn();
    }
    now = end;
  }
  const event = (type, detail) => { for (const fn of listeners.get(type) || []) fn({ type, detail }); };
  const focus = () => { for (const fn of windowListeners.get('focus') || []) fn({ type: 'focus' }); };
  const visible = hidden => { document.hidden = hidden; event('visibilitychange'); };
  return { preview, panel, cells, storage, resets, advance, event, focus, visible, api: window.morningMeetingInstantRestore,
    requests: () => requests, cold: () => preview.classList.contains(COLD),
    select(date) { panel.dataset.morningMeetingAutoBaseDate = date; for (const observer of observers) if (observer.target === panel) observer.fn([]); } };
}
test('returning to the same partly populated date never re-covers cards or changes scroll position', () => {
  const f = fixture(); f.advance(5000); assert.equal(f.cold(), false); assert.equal(f.api.state().cached, false);
  f.preview.scrollTop = 420; const content = f.cells.map(node => node.textContent);
  for (let i = 0; i < 4; i++) { f.visible(true); f.focus(); f.visible(false); assert.equal(f.cold(), false); }
  assert.deepEqual(f.cells.map(node => node.textContent), content); assert.equal(f.preview.scrollTop, 420); assert.equal(f.requests(), 0);
});
test('a blocked browser snapshot cannot bring back the loading cover on window return', () => {
  const f = fixture({ rich: true, blockedStorage: true }); f.advance(5000);
  assert.equal(f.api.state().cached, false); f.visible(true); f.visible(false); assert.equal(f.cold(), false);
});
test('focus during the initial loading cover does not extend its original timeout', () => {
  const f = fixture(); f.advance(2000); assert.equal(f.cold(), true);
  f.visible(true); f.focus(); f.visible(false); f.advance(501); assert.equal(f.cold(), false);
});
test('genuine date changes still hydrate the new date and reuse only its own snapshot', () => {
  const f = fixture({ rich: true }); f.advance(5000); assert.equal(f.api.state(D).cached, true);
  f.select(NEXT); assert.equal(f.api.state().targetDate, NEXT); assert.equal(f.api.state().cached, false); assert.equal(f.cold(), true);
  f.cells.forEach(node => { node.textContent = '-'; }); f.select(D);
  assert.equal(f.cold(), false); assert.equal(f.cells[0].textContent, '100'); assert.equal(f.api.state().targetDate, D);
});
test('date reset invalidates the display snapshot and activation never resurrects deleted values', () => {
  const f = fixture({ rich: true }); f.advance(5000); assert.equal(f.api.state().cached, true);
  f.resets.add(D); f.event('morningMeetingSelectedDateResetStateChanged', { targetDate: D, active: true });
  f.cells[0].textContent = '-'; f.visible(true); f.focus(); f.visible(false);
  assert.equal(f.api.state().cached, false); assert.equal(f.cells[0].textContent, '-'); assert.equal(f.cold(), false);
});
