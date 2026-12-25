'use strict';
// MORNING_FINAL_ORGANIC_RECEIPT_V1 · 최종 엑셀의 입고 대수(AH13)·입고량(AH14)은 만들 때의 하역기록을 쓴다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8').replace(/\r\n?/g, '\n');
const main = read('script.js');
const DATE = '2026-12-23', P = 'efficiencyMorningMeetingAutoDaily';
const CARD = {SludgeTruckCount: '1 건', SludgeTotal: '25.67 t', OrganicDaySilo: '4.91 t', OrganicStorageSiloA: '31.66 t', OrganicStorageSiloB: '62.72 t'};
const CHECK = {label: '마감 뒤 하역 4대(122.71 t) 등록', closedTons: 25.67, currentTons: 148.38, closedUsage: 107.59, nextUsage: 230.3};

function fixture({edited = {}, receipts = {sludgeTotal: 148.38, sludgeTruckCount: 5}, receiptCheck = null, weekend = null, weekendChecks = [], answer = () => true} = {}) {
  const element = text => ({textContent: text, dataset: {}, isConnected: true, classList: {toggle() {}}, title: ''});
  const elements = {[P + 'SludgeDate']: element(DATE + ' · 마감자료'), efficiencyMorningMeetingWaterPanel: {dataset: {morningMeetingAutoBaseDate: DATE}}};
  for (const [key, value] of Object.entries(CARD)) elements[P + key] = element(value);
  const log = {reads: [], periods: [], confirms: [], errors: [], toasts: [], refreshes: [], events: [], cells: new Map()};
  const unit = {coal: 550, bio: 361.4, bioRatio: 25.05, organic: 115.15, manure: 0, organicRatio: 8.13, totalRatio: 33.18};
  const ctx = vm.createContext({console: {log() {}, warn() {}, error() {}, info() {}}, setTimeout: () => 1, clearTimeout() {}, setInterval: () => 1, clearInterval() {},
    CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options.detail; } },
    document: {readyState: 'loading', getElementById: id => elements[id] || null, querySelectorAll: () => [], addEventListener() {}, dispatchEvent(event) { log.events.push(event); }}});
  ctx.window = ctx;
  ctx.morningMeetingCardOverrides = {overrideValues: () => ({...edited})};
  ctx.morningMeetingClosedCofiring = {targetDate: () => DATE, isBlocked: () => false, state: () => ({status: 'idle'}), peek: () => null, valuesForWorkbook: value => value,
    async loadSavedForWorkbook() { return {targetDate: DATE, source: 'cofiring-closed-history', unitOne: unit, unitTwo: unit, combined: {bioRatio: 25.07, organicRatio: 8.13, totalRatio: 33.2},
      receiptInputMode: 'auto', organic: {sludgeTotal: 25.67}, ...(receiptCheck ? {receiptCheck} : {})}; },
    async receiptsForWorkbook(date, closed) { log.reads.push([date, closed.receiptInputMode, closed.receiptTons]); if (receipts instanceof Error) throw receipts; return receipts; },
    async receiptChecksForWorkbook(from, to) { log.periods.push([from, to]); if (weekendChecks instanceof Error) throw weekendChecks; return weekendChecks; },
    async refresh(options) { log.refreshes.push(options); }};
  vm.runInContext(read('maintenance/morning-meeting-cofiring-final-excel.js'), ctx);
  vm.runInContext(read('maintenance/morning-meeting-workbook-current-values.js'), ctx);
  const cut = (from, to) => { const a = main.indexOf(from), b = main.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return main.slice(a, b); };
  vm.runInContext(cut('function applyMorningMeetingDailyDataValues(', 'async function createMorningMeetingWorkbook()'), ctx);
  const state = {templateFile: {arrayBuffer: async () => new ArrayBuffer(0)}, shiftPart: {reportDate: DATE}, analysis: {team: {reportDate: weekend ? weekend.startDate : DATE}}, weekendMode: weekend || {}};
  const message = element('');
  Object.assign(ctx, {getMorningMeetingWorkbookElements: () => ({message}), getMorningMeetingWorkbookState: () => state, hideMorningMeetingWorkbookError() {}, synchronizeMorningMeetingPreviewText() {},
    getMorningMeetingLimestoneWorkbookValues: () => null, MORNING_MEETING_DYNAMIC_TEAM_CONFIG: [{key: 'team'}], parseMorningMeetingReportDate: value => new Date(value + 'T00:00:00Z'),
    addMorningMeetingDateDays: (value, n) => new Date(value.getTime() + n * 86400000), prepareMorningMeetingOutputFolderPermission: async () => { log.permissionReads = log.reads.length; },
    JSZip: {loadAsync: async () => ({file: () => ({async: async () => ''})})}, findMorningMeetingWorksheetPath: async () => 'sheet1.xml', parseMorningMeetingSharedStrings: () => [], parseMorningMeetingXml: () => ({}),
    captureMorningMeetingWeekendReferenceLayout: () => null, normalizeMorningMeetingTemplateToWeekdayLayout: () => ({normalized: false}), applyMorningMeetingIJKDashMerges: () => ({}),
    setMorningMeetingNumericCellValue(_doc, address, value) { log.cells.set(address, value); return {found: true, written: true}; },
    async showCompactConfirm(options) { log.confirms.push(options); return answer(options); }, showToast: text => log.toasts.push(text),
    applyMorningMeetingCoalNumericValues() { throw Error('STOP'); }, showMorningMeetingWorkbookError: text => log.errors.push(text), updateMorningMeetingCreateButton() {}});
  vm.runInContext(cut('async function createMorningMeetingWorkbook()', 'function bindMorningMeetingTemplateUpload()'), ctx);
  return {ctx, log, elements, message, run: () => ctx.createMorningMeetingWorkbook()};
}
// 다른 '누락된 자동 수치' 안내(전력·증기·날씨)는 이 시험의 대상이 아니다.
const own = log => log.confirms.filter(item => item.title !== '누락된 자동 수치');

test('a card opened before the trucks were registered still exports the current count and tonnage', async () => {
  const f = fixture(); await f.run(); assert.deepEqual(f.log.errors, ['STOP']);
  assert.equal(f.log.cells.get('AH13'), 5); assert.equal(f.log.cells.get('AH14'), 148.38);
  // 재고는 화면 값 그대로, 하역기록은 저장 폴더 권한을 확인한 뒤 한 번만 읽는다.
  assert.equal(f.log.cells.get('AC14'), 4.91); assert.equal(f.log.cells.get('X14'), 31.66); assert.equal(f.log.cells.get('Z14'), 62.72);
  assert.deepEqual(f.log.reads, [[DATE, 'auto', 25.67]]); assert.equal(f.log.permissionReads, 0); assert.equal(own(f.log).length, 0); assert.equal(f.log.periods.length, 0);
});

test('receipts edited on the card always win', async () => {
  let f = fixture({edited: {sludgeTruckCount: 3}}); f.elements[P + 'SludgeTruckCount'].textContent = '3 건'; await f.run();
  assert.equal(f.log.cells.get('AH13'), 3); assert.equal(f.log.cells.get('AH14'), 148.38);
  f = fixture({edited: {sludgeTruckCount: 3, sludgeTotal: 80}}); Object.assign(f.elements[P + 'SludgeTruckCount'], {textContent: '3 건'}); f.elements[P + 'SludgeTotal'].textContent = '80.00 t'; await f.run();
  assert.equal(f.log.cells.get('AH13'), 3); assert.equal(f.log.cells.get('AH14'), 80); assert.equal(f.log.reads.length, 0);
});

test('missing receipts are filled without a missing-value warning; unknown count of a manual closing stays blank', async () => {
  let f = fixture(); f.elements[P + 'SludgeTruckCount'].textContent = '-'; f.elements[P + 'SludgeTotal'].textContent = '-'; await f.run();
  assert.equal(f.log.cells.get('AH13'), 5); assert.ok(f.log.confirms.every(item => !/유기성.*입고|입고.*유기성/.test(item.message)));
  f = fixture({receipts: {sludgeTotal: 120, sludgeTruckCount: null}}); await f.run(); assert.equal(f.log.cells.get('AH13'), null); assert.equal(f.log.cells.get('AH14'), 120);
  f = fixture({receipts: null}); await f.run(); assert.equal(f.log.cells.get('AH13'), 1); assert.equal(f.log.cells.get('AH14'), 25.67);
});

test('a stale closing asks first; No stops without a file, refreshes the card and tells where to close again', async () => {
  let f = fixture({receiptCheck: CHECK, answer: options => options.multiline !== true}); await f.run();
  const [ask] = own(f.log); assert.equal(ask.title, '혼소율 다시 마감 필요'); assert.equal(ask.confirmText, '예'); assert.equal(ask.cancelText, '아니오');
  assert.equal(ask.message, ['12/23 · 마감 뒤 하역 4대(122.71 t) 등록', '유기성 사용량 107.59 → 230.30 t', '', '이대로 만들면 옛 마감값이 들어갑니다.', '그래도 만드시겠습니까?'].join('\n'));
  assert.equal(f.log.cells.size, 0); assert.deepEqual(f.log.errors, []); assert.equal(f.message.textContent, '최종 엑셀 생성을 취소했습니다.');
  assert.equal(JSON.stringify(f.log.refreshes), '[{"force":true}]'); assert.match(f.log.toasts[0], /마감 데이터에서 다시 마감/);
  f = fixture({receiptCheck: CHECK}); await f.run(); assert.equal(f.log.cells.get('AH13'), 5); assert.deepEqual(f.log.errors, ['STOP']);
});

test('an unreadable unloading record keeps the displayed receipts only after asking', async () => {
  const f = fixture({receipts: Error('offline')}); await f.run(); const [ask] = own(f.log);
  assert.equal(ask.title, '하역기록 확인 실패'); assert.match(ask.message, /화면 값\(1대 · 25\.67 t\)으로 들어갑니다/);
  assert.equal(f.log.cells.get('AH13'), 1); assert.equal(f.log.cells.get('AH14'), 25.67);
});

test('weekend reports check every day of the period once, list at most four and survive a failed check', async () => {
  const weekend = {enabled: true, startDate: '2026-12-21', endDate: DATE}, day = n => ({targetDate: '2026-12-' + n, ...CHECK});
  let f = fixture({weekend, weekendChecks: [day(21)], receiptCheck: CHECK}); await f.run();
  assert.deepEqual(f.log.periods, [['2026-12-21', DATE]]); assert.match(own(f.log)[0].message, /^12\/21 · [\s\S]*\n12\/23 · /);
  f = fixture({weekend, weekendChecks: [18, 19, 20, 21, 22, 23].map(day), receiptCheck: CHECK}); await f.run();
  assert.equal(own(f.log)[0].message.match(/ · 마감 뒤/g).length, 4); assert.match(own(f.log)[0].message, /그 밖에 2일 더 있습니다/);
  f = fixture({weekend, weekendChecks: Error('offline')}); await f.run(); assert.equal(own(f.log).length, 0); assert.deepEqual(f.log.errors, ['STOP']);
});

test('changed is reported beyond the displayed rounding only', async () => {
  const refresh = async (receipts, count = '5 건', tons = '148.38 t') => { const f = fixture({receipts}); f.elements[P + 'SludgeTruckCount'].textContent = count; f.elements[P + 'SludgeTotal'].textContent = tons;
    const api = f.ctx.morningMeetingWorkbookCurrentValues; return (await api.refreshOrganicReceipts(api.capture({targetDate: DATE}), {})).organicReceipt; };
  assert.equal((await refresh({sludgeTotal: 148.3812, sludgeTruckCount: 5})).changed, false);
  assert.equal((await refresh({sludgeTotal: 148.38, sludgeTruckCount: 6})).changed, true);
  const late = await refresh({sludgeTotal: 148.38, sludgeTruckCount: 5}, '1 건', '25.67 t');
  assert.equal(JSON.stringify([late.before, late.after, late.changed]), '[{"count":1,"tons":25.67},{"count":5,"tons":148.38},true]');
});

test('the completion window keeps the changed receipts until it is answered and forgets them on the next run', () => {
  const source = read('maintenance/morning-meeting-final-excel-open-folder.js');
  // 완료 문구(setTimeout 0)보다 먼저 보내야 창이 열릴 때 안내가 준비된다.
  const sent = main.indexOf('new CustomEvent("morningMeetingFinalExcelCreated"'), shown = main.indexOf('"파일이 생성되었습니다."', sent);
  assert.ok(sent > main.indexOf('await downloadMorningMeetingWorkbook(') && shown > sent);
  const listeners = {}, parts = {}; const part = name => parts[name] ||= {textContent: '', hidden: name === '.mm-final-folder-notice', disabled: false, classList: {toggle() {}}, focus() {}};
  const modal = {hidden: true, setAttribute() {}, addEventListener() {}, querySelector: part}, button = {disabled: false};
  const texts = {efficiencyMorningMeetingMessage: {textContent: ''}, createEfficiencyMorningMeetingWorkbookButton: button}; let observe, now = 1000;
  const document = {readyState: 'complete', head: {appendChild() {}}, body: {appendChild() { texts.morningMeetingFinalExcelOpenFolderModal = modal; }}, createElement: tag => tag === 'div' ? modal : {}, getElementById: id => texts[id] || null,
    addEventListener(type, fn) { listeners[type] = fn; }};
  const window = {setTimeout: () => 1, document};
  vm.runInNewContext(source, {window, document, console, Date: class extends Date { static now() { return now; } }, MutationObserver: class { constructor(fn) { observe = fn; } observe() {} }});
  const run = notice => { modal.hidden = true; texts.efficiencyMorningMeetingMessage.textContent = ''; listeners.click({target: {closest: () => button}}); observe(); now += 1000;
    if (notice) listeners.morningMeetingFinalExcelCreated({detail: {notice}}); texts.efficiencyMorningMeetingMessage.textContent = '파일이 생성되었습니다.'; observe(); };
  run('유기성 입고 1대 → 5대'); assert.equal(modal.hidden, false); assert.equal(parts['.mm-final-folder-notice'].hidden, false); assert.equal(parts['.mm-final-folder-notice'].textContent, '유기성 입고 1대 → 5대');
  run(''); assert.equal(modal.hidden, false); assert.equal(parts['.mm-final-folder-notice'].hidden, true); assert.equal(parts['.mm-final-folder-notice'].textContent, '');
});
