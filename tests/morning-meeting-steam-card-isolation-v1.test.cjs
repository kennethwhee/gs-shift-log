'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ROOT = path.resolve(__dirname, '..');
const DATE = '2026-12-02', NEXT = '2026-12-03';
const PREFIX = 'efficiencyMorningMeetingAutoDaily';
const organicIds = ['SludgeTotal', 'SludgeTruckCount', 'OrganicDaySilo', 'OrganicStorageSiloA', 'OrganicStorageSiloB', 'OrganicSiloTotal'].map(x => PREFIX + x);
const cofiringIds = ['Unit1CoalUsage', 'Unit1BioUsage', 'Unit1BioRatio', 'Unit2CoalUsage', 'Unit2BioUsage', 'Unit2BioRatio',
  'Unit1OrganicInput', 'Unit1OrganicRatio', 'Unit1TotalRatio', 'Unit2OrganicInput', 'Unit2OrganicRatio', 'Unit2TotalRatio'].map(x => 'efficiencyMorningMeetingCofiring' + x);
const steamIds = ['efficiencyMorningMeetingAutoDailySteamSalesLowPressure', 'efficiencyMorningMeetingAutoDailySteamSalesHighPressure',
  'efficiencyMorningMeetingAutoSteamSales', 'efficiencyMorningMeetingAutoSteamProductionUnitOne',
  'efficiencyMorningMeetingAutoSteamProductionUnitTwo', 'efficiencyMorningMeetingAutoSteamProductionTotal'];
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return {promise, resolve, reject}; };
const steamItem = (date = DATE) => ({id: 'steam-fixture', requestType: 'steam_status', targetDate: date, status: 'complete', result: {
  sourceDate: date, unitOneProduction: 6450.853, unitTwoProduction: 6458.169, totalProduction: 12909.022,
  steamSalesLowPressure: 623.47, steamSalesHighPressure: 120.98, steamSales: 744.45
}});

// Run the actual Steam owner, closed provider and co-firing card together.
// The restored display can exist before an in-memory closed record is loaded.
function fixture({savedSteam = false, initialDateUnknown = false} = {}) {
  const nodes = new Map(), listeners = new Map(), windowListeners = new Map(), observers = [], mutations = [], timers = new Map();
  const calls = [], writes = [], resets = new Set(), gate = deferred();
  let now = 0, timerId = 0, tracking = false;
  class Element {
    constructor(id = '') {
      this.id = id; this._text = ''; this.dataset = {}; this.attributes = new Map(); this.children = [];
      this.parentElement = null; this.className = ''; this.hidden = false;
      const names = new Set();
      this.classList = {add: (...xs) => xs.forEach(x => names.add(x)), remove: (...xs) => xs.forEach(x => names.delete(x)),
        contains: x => names.has(x), toggle: (x, on) => on ? names.add(x) : names.delete(x)};
    }
    get textContent() { return this._text; }
    set textContent(value) {
      this._text = String(value);
      if (tracking && [...organicIds, ...cofiringIds].includes(this.id)) writes.push({id: this.id, value: this._text});
      mutations.push({type: 'childList', target: this, addedNodes: [], removedNodes: []});
    }
    appendChild(child) { child.parentElement = this; this.children.push(child); if (child.id) nodes.set(child.id, child); return child; }
    contains(node) { return node === this || this.children.some(x => x.contains(node)); }
    querySelector(selector) {
      if (selector.startsWith('#')) return this.querySelectorAll(selector)[0] || null;
      return null;
    }
    querySelectorAll(selector) { return this.children.flatMap(x => [x, ...x.querySelectorAll('*')]).filter(x => selector === '*' || selector === '#' + x.id); }
    closest(selector) { return selector === '#' + this.id ? this : this.parentElement?.closest(selector) || null; }
    addEventListener() {}
    setAttribute(key, value) { this.attributes.set(key, String(value)); }
    getAttribute(key) { return this.attributes.get(key) ?? null; }
    removeAttribute(key) { this.attributes.delete(key); }
  }
  class Button extends Element {}
  class Input extends Element {}
  const body = new Element('body');
  const add = (id, parent = body, button = false) => { const node = new (button ? Button : Element)(id); nodes.set(id, node); parent.appendChild(node); return node; };
  const panel = add('efficiencyMorningMeetingWaterPanel'); panel.dataset.morningMeetingAutoBaseDate = initialDateUnknown ? '' : DATE;
  const grid = add('grid', panel), source = add('efficiencyMorningMeetingAutoSiloCard', grid), co = add('efficiencyMorningMeetingAutoCofiringCard', grid);
  co.previousElementSibling = source;
  const organic = add(PREFIX + 'SludgeCard', grid), steam = add('efficiencyMorningMeetingAutoSteamCard', grid);
  for (const id of organicIds) add(id, organic);
  for (const suffix of ['SludgeDate', 'SludgeStatus']) add(PREFIX + suffix, organic);
  add(PREFIX + 'SludgeRefreshButton', organic, true);
  for (const id of cofiringIds) add(id, co);
  add('efficiencyMorningMeetingCofiringDate', co); add('efficiencyMorningMeetingCofiringStatus', co);
  add('morningMeetingCofiringRefreshButton', co, true);
  for (const id of steamIds) add(id, steam);
  add('efficiencyMorningMeetingAutoSteamDate', steam); add('efficiencyMorningMeetingAutoSteamStatus', steam);
  add('efficiencyMorningMeetingAutoSteamRefreshButton', steam, true);
  const listen = (map, type, fn) => { if (!map.has(type)) map.set(type, []); map.get(type).push(fn); };
  const document = {readyState: 'loading', body, documentElement: body, hidden: false, getElementById: id => nodes.get(id) || null,
    addEventListener: (type, fn) => listen(listeners, type, fn), dispatchEvent(event) { for (const fn of listeners.get(event.type) || []) fn(event); }};
  const state = {shiftPart: {reportDate: initialDateUnknown ? '' : DATE}};
  if (savedSteam) state.steamStatus = {...steamItem().result, requestType: 'steam_status'};
  const response = value => ({ok: true, text: async () => JSON.stringify(value), json: async () => value});
  const fetch = async (url, options = {}) => {
    calls.push({url: String(url), options});
    const parsed = new URL(url, 'https://example.test');
    if (options.method === 'POST') {
      assert.equal(JSON.parse(options.body).requestType, 'steam_status');
      return response({item: {id: 'steam-fixture', requestType: 'steam_status'}});
    }
    if (parsed.searchParams.get('action') === 'completed_history') return response({items: []});
    if (parsed.pathname === '/api/cofiring-closed-history') return response({item: null});
    if (parsed.pathname === '/api/solid-fuel-trouble') return response({ok: true});
    if (parsed.pathname === '/api/cofiring-provisional-v12' || parsed.searchParams.get('action') === 'cofiring_period_source') return response({ok: true, item: null});
    throw new Error('Unexpected request: ' + parsed.pathname);
  };
  const window = {document, location: {origin: 'https://example.test'}, efficiencyMorningMeetingUploadState: state, fetch,
    getShiftLogAuthHeaders: extra => ({Authorization: 'Bearer fixture-only', ...extra}),
    isMorningMeetingSelectedDateResetActive: date => resets.has(date),
    setTimeout(fn, delay = 0) { const id = ++timerId; timers.set(id, {fn, at: now + delay}); return id; },
    clearTimeout: id => timers.delete(id), setInterval: () => 1, clearInterval() {},
    addEventListener: (type, fn) => listen(windowListeners, type, fn), alert() {},
    waitForSharedOisRequestCompletion: () => gate.promise};
  class MutationObserver {
    constructor(fn) { this.fn = fn; this.targets = []; observers.push(this); }
    observe(target, options) { this.targets.push({target, options}); }
    disconnect() { this.targets = []; }
  }
  class CustomEvent { constructor(type, options = {}) { this.type = type; this.detail = options.detail; } }
  const context = vm.createContext({window, document, fetch, Node: Element, Element, HTMLElement: Element, HTMLButtonElement: Button, HTMLInputElement: Input,
    MutationObserver, CustomEvent, Headers, URL, URLSearchParams, AbortController, console: {log() {}, warn() {}, error() {}}});
  for (const file of ['morning-meeting-closed-cofiring.js', 'morning-meeting-cofiring-card.js', 'morning-meeting-steam-ois-probe-v1.js']) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'maintenance', file), 'utf8'), context, {filename: file});
  }
  const emit = (type, detail) => document.dispatchEvent(new CustomEvent(type, {detail}));
  async function flush(ms = 0) {
    const end = now + ms;
    for (let step = 0; step < 100; step++) {
      await Promise.resolve();
      if (mutations.length) {
        const batch = mutations.splice(0);
        for (const observer of observers) {
          const relevant = batch.filter(m => observer.targets.some(({target, options}) =>
            (target === m.target || options.subtree && target.contains(m.target)) &&
            (m.type === 'attributes' ? options.attributes && (!options.attributeFilter || options.attributeFilter.includes(m.attributeName)) : options.childList)));
          if (relevant.length) observer.fn(relevant);
        }
      }
      const next = [...timers].filter(([, task]) => task.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (next) { timers.delete(next[0]); now = next[1].at; next[1].fn(); }
      // Allow async request continuations to run even without a display timer.
      if (!next && !mutations.length && step > 30) { now = end; return; }
    }
    throw new Error('Display observers did not settle');
  }
  const values = ids => ids.map(id => nodes.get(id).textContent);
  async function seed() {
    emit('DOMContentLoaded'); await flush(1000);
    if (initialDateUnknown) {
      // Existing callers can resolve the canonical date from restored shift
      // state before the optional panel date attribute has been written.
      state.shiftPart.reportDate = DATE;
      emit('morningMeetingClosedCofiringChanged', {targetDate: DATE});
      await flush(300);
    }
    organicIds.forEach((id, i) => { nodes.get(id).textContent = ['0.00 t', '0 건', '10.00 t', '20.00 t', '30.00 t', '60.00 t'][i]; });
    nodes.get(PREFIX + 'SludgeDate').textContent = DATE + ' · 마감자료';
    nodes.get(PREFIX + 'SludgeStatus').textContent = '마감값';
    cofiringIds.forEach((id, i) => { nodes.get(id).textContent = (10 + i).toFixed(2) + (id.endsWith('Ratio') ? '%' : ' t/d'); });
    nodes.get('efficiencyMorningMeetingCofiringDate').textContent = DATE + ' · 마감';
    nodes.get('efficiencyMorningMeetingCofiringStatus').textContent = '마감자료';
    await flush(); writes.length = 0; tracking = true;
  }
  return {window, nodes, panel, calls, writes, gate, resets, emit, flush, seed,
    organic: () => values(organicIds), cofiring: () => values(cofiringIds),
    start: options => window.loadEfficiencyMorningMeetingSteamOis({userInitiated: true, forceRefresh: true, silent: true, ...options}),
    changeDate(date) { panel.dataset.morningMeetingAutoBaseDate = date; state.shiftPart.reportDate = date;
      mutations.push({type: 'attributes', target: panel, attributeName: 'data-morning-meeting-auto-base-date', addedNodes: [], removedNodes: []}); }};
}

test('same-date Steam caption changes do not clear or repaint co-firing', async () => {
  const h = fixture(); await h.seed(); const expected = h.cofiring();
  h.nodes.get('efficiencyMorningMeetingAutoSteamDate').textContent = DATE + ' · OIS';
  await h.flush(300);
  assert.deepEqual(h.cofiring(), expected);
  assert.equal(h.writes.length, 0, 'no temporary clearing during the display update');
});

for (const savedSteam of [false, true]) test('actual Steam query preserves both restored cards during loading and success; saved Steam=' + savedSteam, async () => {
  const h = fixture({savedSteam}); await h.seed(); const organic = h.organic(), cofiring = h.cofiring();
  const query = h.start(); await h.flush(300);
  assert.deepEqual(h.organic(), organic); assert.deepEqual(h.cofiring(), cofiring);
  h.gate.resolve(steamItem()); await query; await h.flush(1000);
  assert.deepEqual(h.organic(), organic); assert.deepEqual(h.cofiring(), cofiring);
  assert.equal(h.writes.length, 0, 'no disappearing values at any intermediate step');
  assert.equal(h.nodes.get(steamIds[2]).textContent, '744.45 ton');
  assert.equal(h.calls.filter(x => x.options.method === 'POST').length, 1);
  assert.ok(h.calls.every(x => x.url.includes('/api/ois-data-requests')), 'only Steam requests');
});

test('failed Steam query leaves organic and co-firing values intact', async () => {
  const h = fixture(); await h.seed(); const organic = h.organic(), cofiring = h.cofiring();
  const query = h.start(); const failed = assert.rejects(query, /fixture OIS failure/); await h.flush(300);
  h.gate.reject(new Error('fixture OIS failure')); await failed; await h.flush(1000);
  assert.deepEqual(h.organic(), organic); assert.deepEqual(h.cofiring(), cofiring); assert.equal(h.writes.length, 0);
});

test('date first resolved after module startup also stays isolated on Steam refresh', async () => {
  const h = fixture({initialDateUnknown: true}); await h.seed(); const organic = h.organic(), cofiring = h.cofiring();
  const query = h.start(); await h.flush(300);
  assert.deepEqual(h.organic(), organic); assert.deepEqual(h.cofiring(), cofiring);
  h.gate.resolve(steamItem()); await query; await h.flush(300);
  assert.deepEqual(h.organic(), organic); assert.deepEqual(h.cofiring(), cofiring); assert.equal(h.writes.length, 0);
});

test('a real date change clears previous-day values and rejects a late Steam completion', async () => {
  const h = fixture(); await h.seed(); const query = h.start(); const cancelled = assert.rejects(query, /기준일|로그인/);
  await h.flush(); h.changeDate(NEXT); await h.flush(300);
  assert.ok(h.organic().every(x => x === '-')); assert.ok(h.cofiring().every(x => x === '-'));
  h.gate.resolve(steamItem()); await cancelled; await h.flush(1000);
  assert.ok(h.organic().every(x => x === '-')); assert.ok(h.cofiring().every(x => x === '-'));
});

test('selected-date reset still clears both cards and Steam events cannot restore them', async () => {
  const h = fixture(); await h.seed(); h.resets.add(DATE);
  h.emit('morningMeetingSelectedDateResetStateChanged', {targetDate: DATE, active: true});
  h.emit('morningMeetingResetStateChanged', {targetDate: DATE, active: true}); await h.flush(300);
  h.emit('efficiencyMorningMeetingSteamStatusLoaded', steamItem().result); await h.flush(300);
  assert.ok(h.organic().every(x => x === '-')); assert.ok(h.cofiring().every(x => x === '-'));
});

test('explicit organic refresh still reads its source and clears an absent record', async () => {
  const h = fixture(); await h.seed(); await h.window.morningMeetingClosedCofiring.refreshOrganicFromClosing({userInitiated: true}); await h.flush(300);
  assert.ok(h.calls.some(x => x.url.startsWith('/api/cofiring-closed-history')));
  assert.ok(h.organic().every(x => x === '-')); assert.ok(h.cofiring().every(x => x === '-'));
});
