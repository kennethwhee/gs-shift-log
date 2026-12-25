// ☰ 메뉴 다음 고치기(2026-12-25): Blower 평균 교체주기, 고형연료 이어서 등록·입고량 확인,
// 작업필요사항 항목 추가·엑셀 날짜, SILO 재고 계산 쉼표·기준값 기억
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const read = path => fs.readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));
const between = (source, from, to) => { const a = source.indexOf(from), b = source.indexOf(to, a); assert.ok(a >= 0 && b > a, `${from} ~ ${to} 부분을 찾지 못함`); return source.slice(a, b); };

/* ---------- Blower: 평균 교체주기 ---------- */
const blower = read('maintenance/blower-history.js');
function averages(events, { value = 12, unit = 'months' } = {}) {
  const elements = Object.fromEntries(['averagePanel', 'averageHeadline', 'averageSubline', 'averageMetrics', 'averageAssets'].map(id => [id, { textContent: '', innerHTML: '', hidden: false }]));
  elements.averagePeriodValue = { value: String(value) }; elements.averagePeriodUnit = { value: unit };
  const now = new Date('2026-12-25T10:40:00+09:00');
  class Clock extends Date { constructor(...args) { super(...(args.length ? args : [now])); } }
  const context = vm.createContext({ elements, Date: Clock, Map, AVERAGE_PERIOD_STORAGE_KEY: 'k', localStorage: { getItem: () => JSON.stringify({ value, unit }) },
    state: { activeType: 'fbhe' }, getVisibleEvents: () => events, getActiveAssets: () => [{ tagNumber: 'T1', unitNo: '1', positionLabel: '#A', sortOrder: 1 }], escapeHtml: String });
  vm.runInContext(between(blower, '  function readAveragePeriod() {', '  function historySourceLabel(event) {') + '\nrenderAverageStats(); globalThis.result = buildReplacementIntervals();', context);
  return { elements, days: plain(context.result.intervals.map(x => Math.round(x.days * 10) / 10)), repeated: context.result.repeatedCount, days1: context.result.intervals.map(x => x.days) };
}
const replaced = (eventDate, sourceType = 'manual', tagNumber = 'T1') => ({ blowerType: 'fbhe', eventType: 'replacement', tagNumber, eventDate, sourceType });

test('같은 날 직접 등록과 자동 등록이 둘 다 있으면 교체 한 번으로 센다', () => {
  const r = averages([replaced('2026-05-07T00:00:00+09:00'), replaced('2026-08-27T00:00:00+09:00'), replaced('2026-08-27T16:07:00+09:00', 'shift_log_auto_v3'), replaced('2026-10-08T00:00:00+09:00')]);
  assert.equal(r.days.length, 2); assert.equal(r.repeated, 1);
  assert.deepEqual(r.days, [112.7, 41.3]);
  assert.match(r.elements.averageSubline.textContent, /하루 안에 두 번 적힌 교체 1건은 한 번으로 셌습니다\.$/);
  assert.match(r.elements.averageHeadline.textContent, /평균 77\.0일/);
});
test('자정을 넘겨 다음 날로 적힌 것도 같은 교체, 이틀 뒤부터는 다른 교체로 센다', () => {
  assert.deepEqual(averages([replaced('2026-08-24T00:00:00+09:00'), replaced('2026-08-25T01:30:00+09:00'), replaced('2026-09-25T01:30:00+09:00')]).days, [31]);
  assert.deepEqual(averages([replaced('2026-08-24T00:00:00+09:00'), replaced('2026-08-26T00:00:00+09:00')]).days, [2]);
  // 하루 간격으로 이어진 기록이 끝없이 하나로 합쳐지지는 않는다
  assert.deepEqual(averages([replaced('2026-08-24T00:00:00+09:00'), replaced('2026-08-25T00:00:00+09:00'), replaced('2026-08-26T00:00:00+09:00')]).days, [1]);
});
test('서로 다른 설비의 같은 날 교체는 합치지 않고, 겹친 것이 없으면 안내도 없다', () => {
  const r = averages([replaced('2026-02-01T00:00:00+09:00'), replaced('2026-03-01T00:00:00+09:00'), replaced('2026-02-01T00:00:00+09:00', 'manual', 'T2'), replaced('2026-03-01T00:00:00+09:00', 'manual', 'T2')]);
  assert.deepEqual(r.days, [28, 28]); assert.equal(r.repeated, 0);
  assert.equal(r.elements.averageSubline.textContent, '등록된 V-Belt 교체일 사이의 달력 일수입니다. 이력에 빠진 교체가 있으면 실제와 다를 수 있습니다.');
});
test('기간 밖에서 겹친 것은 안내에 세지 않는다', () => {
  const r = averages([replaced('2024-02-01T00:00:00+09:00'), replaced('2024-02-01T09:00:00+09:00'), replaced('2026-03-01T00:00:00+09:00')]);
  assert.equal(r.days.length, 1); assert.equal(r.repeated, 0);
});
test('이력 탭은 V-Belt 교체부터 보여 준다', () => {
  const select = between(read('maintenance/blower-history.html'), '<select id="historyFilter"', '</select>');
  assert.match(select, /<option value="replacement" selected>/); assert.equal(select.match(/ selected/g).length, 1); assert.match(select, /value="all"/);
});

/* ---------- 고형연료 ---------- */
const fuel = read('maintenance/solid-fuel-trouble.js');
function fuelScreen({ answers = [], failPost = 0 } = {}) {
  const elements = new Map(), log = [], posts = []; let failures = failPost;
  const element = id => { if (!elements.has(id)) { const classes = new Set(); elements.set(id, { id, value: '', textContent: '', hidden: true, disabled: false, checked: false, files: [], dataset: {}, options: [], elements: [],
    focus() { log.push('focus:' + id); }, select() {}, reset() { log.push('reset:' + id); }, setAttribute() {}, removeAttribute() {}, replaceChildren() {}, append() {}, contains: () => false, closest: () => null,
    classList: { add: name => classes.add(name), remove: name => classes.delete(name), toggle: (name, on) => { on ? classes.add(name) : classes.delete(name); }, contains: name => classes.has(name) }, style: {} }); } return elements.get(id); };
  const document = { getElementById: element, querySelector: () => element('tabs'), querySelectorAll: () => [], createElement: () => ({ dataset: {}, classList: { add() {} } }), body: { style: {} }, dispatchEvent: event => log.push('event:' + event.type) };
  const window = {}; window.parent = window;
  const context = vm.createContext({ document, window, URL, FormData, console: { error() {} }, setTimeout: fn => fn(), CustomEvent: class { constructor(type) { this.type = type; } }, localStorage: { getItem: () => null }, location: { origin: 'https://x.test' }, alert: text => log.push('alert:' + text),
    confirm: text => { log.push('confirm:' + text); return answers.length ? answers.shift() : true; },
    fetch: async (url, options) => { posts.push({ url: String(url), method: options.method, body: JSON.parse(options.body) }); const bad = failures-- > 0; return { ok: !bad, status: bad ? 500 : 201, text: async () => JSON.stringify(bad ? { ok: false, message: '서버 오류' } : { ok: true, id: 'new', version: 2 }) }; } });
  const end = fuel.indexOf('  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",init,'); assert.ok(end > 0);
  vm.runInContext(fuel.slice(0, end) + `
    companyLists=()=>{};populateSiloSelect=select=>{select.value=""};load=async()=>{__log.push("load")};switchTab=tab=>{__log.push("tab:"+tab)};
    globalThis.h={state,e,saveRecord,saveUnload,openRecord,askCloseRecord,updateRecordDuration,updateUnloadDuration};})();`, Object.assign(context, { __log: log }));
  const h = context.h; h.state.user = { name: '시험' }; h.state.permissions = { canCreate: true, canEdit: true, canDelete: true, canUploadPhoto: true, canManageUnloading: true };
  const fill = values => { for (const [key, value] of Object.entries(values)) element(key).value = value; };
  const truck = (values = {}) => fill({ recordDate: '2026-12-24', recordFuelType: 'organic', recordReceiptTons: '29.22', recordArrival: '2130', recordDeparture: '2310', recordCompany: '시험업체', recordVehicle: '4202', recordSilo: '#A', ...values });
  return { ...h, element, log, posts, fill, truck, save: next => h.saveRecord({ preventDefault() {} }, { next }), asked: () => log.filter(x => x.startsWith('confirm:')) };
}

test('평소와 크게 다른 입고량은 저장하기 전에 묻고, 평소 범위는 묻지 않는다', async () => {
  let h = fuelScreen({ answers: [false] }); h.truck({ recordReceiptTons: '2222' }); await h.save(false);
  assert.equal(h.posts.length, 0); assert.match(h.asked()[0], /입고량이 2,222 t로 적혀 있습니다/); assert.match(h.asked()[0], /20~33 t/);
  assert.match(h.element('recordEditorStatus').textContent, /입고량을 확인/); assert.ok(h.log.includes('focus:recordReceiptTons'));
  h = fuelScreen({ answers: [true] }); h.truck({ recordReceiptTons: '2222' }); await h.save(false); assert.equal(h.posts.length, 1, '막지는 않는다'); assert.equal(h.posts[0].body.receiptTons, 2222);
  // 2026-09-20 ~ 12-24 실제 기록의 끝값들
  for (const [type, tons] of [['organic', '18.80'], ['organic', '32.69'], ['manure', '10.31'], ['manure', '17.92']]) { h = fuelScreen(); h.truck({ recordFuelType: type, recordReceiptTons: tons }); await h.save(false); assert.equal(h.asked().length, 0, `${type} ${tons}`); assert.equal(h.posts.length, 1); }
  for (const [type, tons] of [['organic', '2.92'], ['organic', '292.2'], ['manure', '103.1']]) { h = fuelScreen({ answers: [false] }); h.truck({ recordFuelType: type, recordReceiptTons: tons }); await h.save(false); assert.equal(h.asked().length, 1, `${type} ${tons}`); assert.equal(h.posts.length, 0); }
});
test('수정 창에서도 입고량을 확인하고, 일자가 비면 저장하지 않는다', async () => {
  const edit = values => ({ unloadId: 'u1', unloadVersion: '1', unloadDate: '2026-12-24', unloadFuelType: 'organic', unloadReceiptTons: '300', unloadArrival: '0900', unloadDeparture: '1000', ...values });
  let h = fuelScreen({ answers: [false] }); h.fill(edit()); await h.saveUnload({ preventDefault() {} }); assert.equal(h.posts.length, 0); assert.match(h.element('unloadEditorStatus').textContent, /입고량을 확인/);
  h = fuelScreen(); h.fill(edit({ unloadReceiptTons: '30', unloadDate: '' })); await h.saveUnload({ preventDefault() {} }); assert.equal(h.posts.length, 0); assert.match(h.element('unloadEditorStatus').textContent, /일자를 입력/);
  h = fuelScreen(); h.fill(edit({ unloadFuelType: '', unloadReceiptTons: '' })); await h.saveUnload({ preventDefault() {} }); assert.equal(h.posts.length, 1, '입고량이 없는 예전 기록은 그대로 고칠 수 있다'); assert.equal(h.asked().length, 0);
  h = fuelScreen(); h.truck({ recordDate: '' }); await h.save(false); assert.equal(h.posts.length, 0); assert.match(h.element('recordEditorStatus').textContent, /일자를 입력/);
});
test('이어서 등록: 일자와 연료만 남기고 비우며, 목록은 창을 닫을 때 한 번만 다시 불러온다', async () => {
  const h = fuelScreen(); h.element('recordModal').hidden = false; h.truck(); await h.save(true);
  assert.equal(h.posts.length, 1); assert.equal(h.element('recordModal').hidden, false); assert.ok(!h.log.includes('load'));
  assert.deepEqual(['recordDate', 'recordFuelType', 'recordReceiptTons'].map(id => h.element(id).value), ['2026-12-24', 'organic', '']);
  assert.equal(h.element('recordEditorStatus').textContent, '1대째 저장했습니다 · 2026.12.24 유기성 29.22 t · 4202 — 다음 차를 적어 주세요.');
  assert.equal(h.element('recordCancel').textContent, '닫기');
  h.truck({ recordReceiptTons: '27.5', recordVehicle: '' }); await h.save(true); assert.match(h.element('recordEditorStatus').textContent, /^2대째 저장했습니다 · 2026\.12\.24 유기성 27\.5 t — /);
  h.askCloseRecord(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.element('recordModal').hidden, true); assert.equal(h.log.filter(x => x === 'load').length, 1); assert.ok(h.log.includes('tab:unload')); assert.ok(h.log.includes('event:solid-fuel:show-date'));
  h.askCloseRecord(); await new Promise(resolve => setImmediate(resolve)); assert.equal(h.log.filter(x => x === 'load').length, 1, '저장한 것이 없으면 다시 불러오지 않는다');
});
test('이어서 등록하다 저장에 실패하면 적은 것을 지우지 않고, 보통 저장은 예전처럼 닫고 불러온다', async () => {
  const h = fuelScreen({ failPost: 1 }); h.element('recordModal').hidden = false; h.truck(); await h.save(true);
  assert.equal(h.element('recordReceiptTons').value, '29.22'); assert.equal(h.element('recordVehicle').value, '4202'); assert.match(h.element('recordEditorStatus').textContent, /서버 오류/); assert.equal(h.state.saving, false);
  await h.save(true); assert.match(h.element('recordEditorStatus').textContent, /^1대째/);
  h.truck({ recordVehicle: '8080' }); await h.save(false); assert.equal(h.element('recordModal').hidden, true); assert.equal(h.log.filter(x => x === 'load').length, 1);
  h.openRecord(); assert.equal(h.element('recordCancel').textContent, '취소'); assert.equal(h.element('recordFuelType').value, ''); assert.equal(h.element('recordEditorStatus').hidden, true);
});
test('자정을 넘긴 차는 일자 기준을 눈에 띄게 한다', () => {
  const h = fuelScreen(), hint = h.element('recordDateHint').classList;
  h.fill({ recordArrival: '2340', recordDeparture: '0025' }); h.updateRecordDuration(); assert.ok(hint.contains('is-overnight'));
  h.fill({ recordArrival: '0900', recordDeparture: '1000' }); h.updateRecordDuration(); assert.ok(!hint.contains('is-overnight'));
  h.fill({ recordArrival: '2340', recordDeparture: '' }); h.updateRecordDuration(); assert.ok(!hint.contains('is-overnight'));
  const html = read('maintenance/solid-fuel-trouble.html');
  assert.equal(html.match(/자정을 넘기면 출고한 날/g).length, 2); assert.doesNotMatch(html, /309건/);
  assert.ok(html.indexOf('id="recordSaveNext" type="button"') > 0, 'Enter는 [하역 기록 저장]으로 남는다');
});

/* ---------- 작업필요사항 · Logic 개선 ---------- */
const planned = read('maintenance/planned-maintenance.js');
const dates = (() => {
  const context = vm.createContext({ window: { XLSX: { SSF: { parse_date_code: value => { const d = new Date(Date.UTC(1899, 11, 30) + value * 864e5); return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() }; } } } } });
  vm.runInContext(between(planned, '  function normalizeString(value) {', '  function normalizeToken(value) {') + between(planned, '  function dateToIso(year, month, day) {', '  function isoToExcelDate(value) {') + between(planned, '  function shortText(value, limit = 30) {', '  function limitLines(lines') + '\nglobalThis.read = valueToIsoDate; globalThis.lost = raw => describeLostDate(raw, valueToIsoDate(raw));', context);
  return context;
})();
test('엑셀에 글자로 적힌 날짜를 여러 모양으로 읽는다', () => {
  for (const text of ['2026-08-21', '2026.8.21', '2026/8/21', '2026. 8. 21.', '26. 8. 21', '26.08.21.', '26/8/21', '2026년 8월 21일', '26년 8월 21일', '2026년8월21일', '2026.08.21(금)', '2026.08.21 금요일', '2026-08-21 00:00:00', '2026-08-21T09:30:00.000Z', '21-Aug-26', '21 August 2026', '20260821', '260821', "'26.8.21", 20260821, 46255]) { assert.equal(dates.read(text), '2026-08-21', String(text)); assert.equal(dates.lost(text), '', String(text)); }
});
test('연도가 없거나 날짜가 아닌 글은 엉뚱한 날짜로 넣지 않고, 어디가 빠졌는지 알려 준다', () => {
  for (const text of ['8/21', '8.21', '8월 21일', '2026.8', '검토중 3', '추후 3차', '미정', '1', '26.13.40', '2026.8.213', '3', 7]) { assert.equal(dates.read(text), '', String(text)); assert.match(dates.lost(text), /^'/, String(text)); }
  for (const empty of ['', null, undefined, '-', ' – ', '.']) { assert.equal(dates.read(empty), ''); assert.equal(dates.lost(empty), ''); }
  assert.equal(dates.read('2026/8/21 ~ 8/25'), '2026-08-21'); assert.equal(dates.lost('2026/8/21 ~ 8/25'), "'2026/8/21 ~ 8/25' → 2026-08-21만 넣음");
  assert.equal(dates.lost('2026.8.21 접수'), "'2026.8.21 접수' → 2026-08-21만 넣음");
});
test('분류를 골라 보는 중에 추가한 줄은 그 분류로 생긴다', () => {
  const add = (shown, columns = [{ field: 'category' }, { field: 'equipmentName' }]) => {
    const state = { canWrite: true, rows: [] };
    vm.runInNewContext(between(planned, '  function getShownCategory() {', '  function confirmContextChange() {') + '\naddRow();', { state, WORK_CATEGORIES: ['기계', '전기', '제어', '기타'], getActiveSheetConfig: () => ({ columns }), createBlankRow: () => ({ id: 'n', category: '제어' }), renderTable() {}, setDirty() {}, window: { requestAnimationFrame() {} },
      document: { querySelector: selector => { assert.equal(selector, '.pm-work-category-tab.is-active'); return shown === null ? null : { dataset: { pmCategoryFilter: shown } }; } } });
    return state.rows[0].category;
  };
  for (const name of ['기계', '전기', '제어', '기타']) assert.equal(add(name), name);
  assert.equal(add('all'), '제어'); assert.equal(add(null), '제어'); assert.equal(add('기계', [{ field: 'equipmentName' }]), '제어', '분류 열이 없는 Logic 개선은 그대로');
});
test('추가한 줄이 화면에 보이는 곳까지 옮기고 바로 적을 수 있게 한다', () => {
  const log = [], row = { dataset: { pmRowId: 'n' }, querySelector: selector => ({ focus: options => log.push(selector + ' ' + JSON.stringify(options)) }), scrollIntoView: options => log.push('scroll ' + JSON.stringify(options)) };
  vm.runInNewContext(between(planned, '  function getShownCategory() {', '  function confirmContextChange() {') + '\naddRow();', { state: { canWrite: true, rows: [] }, WORK_CATEGORIES: ['기계'], getActiveSheetConfig: () => ({ columns: [] }), createBlankRow: () => ({ id: 'n' }), renderTable() {}, setDirty() {}, setMobileRowExpanded() {},
    elements: { table: { querySelectorAll: () => [{ dataset: { pmRowId: '앞 줄' } }, row] } }, document: { querySelector: () => null }, window: { requestAnimationFrame: run => run(), setTimeout: (run, wait) => { log.push('wait ' + wait); run(); } } });
  assert.deepEqual(log, ['[data-pm-field="equipmentName"] {"preventScroll":true}', 'wait 120', 'scroll {"block":"center"}']);
});

/* ---------- SILO 재고 계산 ---------- */
const silo = require('../maintenance/silo-calculator/calculator.js');
test('천 단위 쉼표를 넣어도 같은 재고가 나오고, 자리가 틀린 쉼표는 받지 않는다', () => {
  for (const [id, plainValue, comma] of [['limestone', { sounding: '9980' }, { sounding: '9,980' }], ['fly-ash', { sounding: '11240' }, { sounding: ' 11,240 ' }], ['bio-storage', { sounding: '6100', referenceHeight: '20895' }, { sounding: '6,100', referenceHeight: '20,895' }]]) { const a = silo.calculate(id, { ...silo.getDefaults(id), ...plainValue }), b = silo.calculate(id, { ...silo.getDefaults(id), ...comma }); assert.equal(a.status, 'ok'); assert.equal(a.massTon, b.massTon); }
  for (const text of ['9,98', ',980', '9,9800', '9,,980', '1,000e3', '9.980,5']) assert.equal(silo.parseNumber(text).status, 'invalid', text);
  assert.equal(silo.parseNumber('1,234,567.5').value, 1234567.5); assert.equal(silo.parseNumber('-1,150').value, -1150);
});
test('기억할 기준값: 기본값과 다른 것만, 잰 값은 빼고, 잘못된 값이 있으면 기억하지 않는다', () => {
  assert.deepEqual(silo.getChangedSettings('limestone', { sounding: '9980', density: '1.12', offset: '0' }), {});
  assert.deepEqual(silo.getChangedSettings('limestone', { sounding: '9980', density: '1.15', offset: '1,150' }), { density: 1.15, offset: 1150 });
  assert.deepEqual(silo.getChangedSettings('bio-storage', { ...silo.getDefaults('bio-storage'), sounding: '6100' }), {}, '기준점 높이를 비워 둔 것은 바꾼 것이 아니다');
  assert.deepEqual(silo.getChangedSettings('bio-storage', { ...silo.getDefaults('bio-storage'), referenceHeight: '20,500' }), { referenceHeight: 20500 });
  for (const density of ['-1', '0', 'abc', '']) assert.equal(silo.getChangedSettings('limestone', { density, offset: '0' }), null, density);
  assert.equal(silo.getChangedSettings('없는설비', {}), null);
});
test('휴대폰에서 맞지 않던 [왼쪽] 안내가 없다', () => assert.doesNotMatch(read('maintenance/silo-calculator/app.js') + read('maintenance/silo-calculator/index.html'), /왼쪽/));
