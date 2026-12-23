'use strict';
// COFIRING_CLOSED_RECEIPT_CHECK_V1 · MORNING_FINAL_ORGANIC_RECEIPT_V1
// 유기성 고형연료 카드의 '다시 마감' 안내와, 최종 엑셀이 쓰는 하역기록 읽기.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const code = fs.readFileSync(require.resolve('../maintenance/morning-meeting-closed-cofiring.js'), 'utf8');
const DATE = '2026-12-22', NEXT = '2026-12-23', PRE = 'efficiencyMorningMeetingAutoDaily', ORIGIN = 'https://log.example';
const CHECK = {closedTons: 110.8, currentTons: 141.56, currentCount: 5, lateCount: 1, lateTons: 30.76,
  label: '마감 뒤 하역 1대(30.76 t) 등록', closedUsage: 52.9118, nextUsage: 83.6718};

function closing(receiptCheck, {manual = false, tons = 110.8} = {}) {
  const period = {startLocal: DATE + 'T00:00', endLocal: NEXT + 'T00:01'};
  const unit = {coal: 588.62, bio: 361.34, organic: 52.91, manure: 0, bioRatio: 24.97, organicGroupRatio: 3.72, totalRatio: 28.7};
  return {targetDate: DATE, revision: 1, sourceRequestId: 'src', updatedAt: '2026-12-22T19:04:22Z', ...(receiptCheck ? {receiptCheck} : {}),
    summary: {unit1: {...unit}, unit2: {...unit}, combined: {...unit}},
    snapshot: {schemaVersion: 1, targetDate: DATE, sourceRequestId: 'src', period,
      manual: {receipts: {organic: tons}, ...(manual ? {inputMode: 'manual'} : {})}, organicUsage: {startTotal: 123.32, endTotal: 181.21}},
    organicInventory: {...period, start: {organicDaySilo: 1, organicStorageSiloA: 2, organicStorageSiloB: 120.32, total: 123.32},
      end: {organicDaySilo: 8.4, organicStorageSiloA: 73.77, organicStorageSiloB: 99.04, total: 181.21}}};
}
function harness({check = null, options = {}, trucks = {tons: 141.56, count: 5}, checks = []} = {}) {
  const state = {check, trucks, checks, fail: false}, nodes = new Map(), events = new Map(), rootEvents = new Map(), calls = [], moves = [];
  class Element {
    constructor(tag, id = '') { this.tagName = tag; this.id = id; this.textContent = ''; this.dataset = {}; this.children = []; this.attributes = new Map(); this.events = {}; this.hidden = false; }
    setAttribute(k, v) { this.attributes.set(k, v); }
    addEventListener(type, fn) { this.events[type] = fn; }
    append(...items) { for (const item of items) { item.parentElement = this; this.children.push(item); } }
    insertAdjacentElement(where, item) { assert.equal(where, 'afterend'); item.parentElement = this.parentElement; this.parentElement.children.splice(this.parentElement.children.indexOf(this) + 1, 0, item); }
    querySelector(selector) {
      const hit = item => selector === '[data-organic-receipt-notice]' ? item.attributes.has('data-organic-receipt-notice') : item.tagName === selector;
      for (const item of this.children) { if (hit(item)) return item; const deep = item.querySelector(selector); if (deep) return deep; }
      return null;
    }
  }
  const node = id => { if (!nodes.has(id)) nodes.set(id, new Element('div', id)); return nodes.get(id); };
  node('efficiencyMorningMeetingWaterPanel').dataset.morningMeetingAutoBaseDate = DATE;
  for (const s of ['SludgeCard', 'SludgeDate', 'SludgeStatus', 'SludgeRefreshButton', 'OrganicDaySilo', 'OrganicStorageSiloA', 'OrganicStorageSiloB', 'OrganicSiloTotal']) node(PRE + s);
  const body = new Element('div');
  for (const s of ['SludgeTotal', 'SludgeTruckCount']) { const row = new Element('div'); row.append(new Element('span'), node(PRE + s)); body.append(row); }
  const document = {readyState: 'loading', body: new Element('body'), getElementById: id => nodes.get(id) || null, createElement: tag => new Element(tag),
    addEventListener(type, fn) { events.set(type, [...(events.get(type) || []), fn]); }, dispatchEvent(event) { for (const fn of events.get(event.type) || []) fn(event); }};
  const window = {document, location: {origin: ORIGIN}, getShiftLogAuthHeaders: () => new Headers({Authorization: 'Bearer t'}), isMorningMeetingSelectedDateResetActive: () => false,
    setTimeout: () => 1, clearTimeout() {}, addEventListener(type, fn) { rootEvents.set(type, fn); },
    switchEfficiencyTeamView: view => moves.push(view), CofiringClosedHistoryMonthlyV3: {openCalculation: date => moves.push(date)},
    async fetch(raw) {
      const url = String(raw); calls.push(url);
      if (state.fail) throw Error('network');
      if (url.includes('receiptCheckStart')) return {ok: true, json: async () => ({ok: true, checks: state.checks})};
      if (url.startsWith('/api/cofiring-')) return {ok: true, json: async () => ({ok: true, item: closing(state.check, options)})};
      const query = new URL(url, ORIGIN).searchParams;
      return {ok: true, json: async () => ({ok: true, source: 'solid-fuel-unloading', basis: 'completed-unloading-departure',
        receiptStart: query.get('receiptStart'), receiptEnd: query.get('receiptEnd'), receipts: {organic: state.trucks.tons}, counts: {organic: state.trucks.count}})};
    }};
  const CustomEvent = class { constructor(type, options) { this.type = type; this.detail = options.detail; } };
  vm.runInNewContext(code, {window, document, Headers, URL, URLSearchParams, AbortController, CustomEvent, MutationObserver: class { observe() {} }, console});
  return {api: window.morningMeetingClosedCofiring, state, node, body, calls, moves, message: (data, origin = ORIGIN) => rootEvents.get('message')({data, origin}),
    notice: () => body.querySelector('[data-organic-receipt-notice]'), text: s => node(PRE + s).textContent,
    initialize() { for (const fn of events.get('DOMContentLoaded') || []) fn(); }};
}
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve)); };
const plain = value => JSON.parse(JSON.stringify(value));

test('the card explains a late truck under the count row, links to the calculation and clears once re-closed', async () => {
  const h = harness({check: CHECK}); await h.api.load(DATE);
  const box = h.notice(); assert.equal(h.body.children.indexOf(box), 2, '입고 건수 바로 아래');
  assert.equal(box.id, '', '화면 스냅샷이 옛 안내를 되살리지 않게 id를 두지 않는다');
  assert.equal(box.hidden, false); assert.equal(box.querySelector('strong').textContent, '마감 뒤 하역 1대(30.76 t) 등록');
  assert.equal(box.querySelector('span').textContent, '유기성 사용량 52.91 → 83.67 t');
  assert.equal(h.text('SludgeTruckCount'), '5 건'); assert.equal(h.text('SludgeTotal'), '141.56 t');
  box.querySelector('button').events.click(); assert.deepEqual(h.moves, ['cofiring-draft', DATE]);
  h.state.check = null; await h.api.load(DATE, {force: true}); assert.equal(box.hidden, true); assert.equal(h.body.children.length, 3);
});

test('days without a difference never create the notice; an unknown recalculation shows tonnage only', async () => {
  const quiet = harness(); await quiet.api.load(DATE); assert.equal(quiet.notice(), null);
  const {closedUsage, nextUsage, ...manual} = CHECK; const h = harness({check: manual}); await h.api.load(DATE);
  assert.equal(h.notice().querySelector('span').textContent, '마감 입고량 110.80 t · 하역기록 141.56 t');
  const broken = harness({check: {label: '마감 뒤', closedTons: 'x', currentTons: 1}}); await broken.api.load(DATE); assert.equal(broken.notice(), null);
});

test('registering a truck in the same page reloads only that date; foreign messages are ignored', async () => {
  const h = harness({trucks: {tons: 110.8, count: 4}}); h.initialize(); await h.api.load(DATE); await settle();
  assert.equal(h.text('SludgeTruckCount'), '4 건'); const before = h.calls.length;
  h.message({type: 'solid-fuel:receipt-changed', date: DATE}, 'https://other.example'); h.message({type: 'other', date: DATE});
  h.message({type: 'solid-fuel:receipt-changed', date: '2026-12-10'}); h.message(null); await settle(); assert.equal(h.calls.length, before);
  h.state.trucks = {tons: 141.56, count: 5}; h.state.check = CHECK;
  h.message({type: 'solid-fuel:receipt-changed', date: DATE}); await settle();
  assert.equal(h.text('SludgeTruckCount'), '5 건'); assert.equal(h.notice().hidden, false);
});

test('final workbook receipts come from the current unloading record, not from the card', async () => {
  const h = harness(); assert.deepEqual(plain(await h.api.receiptsForWorkbook(DATE, {receiptInputMode: 'auto', receiptTons: 110.8})), {sludgeTotal: 141.56, sludgeTruckCount: 5});
  assert.deepEqual(h.calls, ['/api/solid-fuel-trouble?receiptStart=2026-12-22T00%3A00&receiptEnd=2026-12-23T00%3A00']);
  // 직접 입력 마감: 입력한 입고량을 지키고, 하역기록과 같은 양일 때만 대수를 쓴다.
  assert.deepEqual(plain(await h.api.receiptsForWorkbook(DATE, {receiptInputMode: 'manual', receiptTons: 120})), {sludgeTotal: 120, sludgeTruckCount: null});
  assert.deepEqual(plain(await h.api.receiptsForWorkbook(DATE, {receiptInputMode: 'manual', receiptTons: 141.56})), {sludgeTotal: 141.56, sludgeTruckCount: 5});
  h.state.fail = true; await assert.rejects(h.api.receiptsForWorkbook(DATE), /network/);
  assert.equal(await h.api.receiptsForWorkbook('2026-13-40'), null);
});

test('an old saved card without unloading tonnage keeps its displayed receipts', async () => {
  const h = harness({trucks: {tons: 0, count: 0}});
  h.node(PRE + 'SludgeDate').textContent = DATE + ' · 기존 저장값'; h.node(PRE + 'SludgeTotal').textContent = '118.50 t';
  assert.equal(await h.api.receiptsForWorkbook(DATE), null); assert.equal(h.calls.length, 0);
});

test('weekend workbook asks once for the whole period and drops malformed entries', async () => {
  const h = harness({checks: [{targetDate: '2026-12-19', ...CHECK}, {targetDate: 'x', ...CHECK}, {targetDate: '2026-12-20', label: ''}]});
  const list = plain(await h.api.receiptChecksForWorkbook('2026-12-18', '2026-12-20'));
  assert.deepEqual(h.calls, ['/api/cofiring-closed-history?receiptCheckStart=2026-12-18&receiptCheckEnd=2026-12-20']);
  assert.deepEqual(list.map(item => item.targetDate), ['2026-12-19']); assert.equal(list[0].nextUsage, 83.6718);
  assert.deepEqual(plain(await h.api.receiptChecksForWorkbook('2026-12-20', '2026-12-18')), []);
});
