'use strict';
// LIMESTONE_REVIEW_V1 (2026-12-29) · 석회석 입고 현황 · 사용량 계산 · 소석회: 입력 확인, 못 불러왔을 때, 오전회의·최종 엑셀, 서버
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createHash, randomUUID } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { pathToFileURL } = require('node:url');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n?/g, '\n');
const main = read('script.js'), phone = read('mobile-app/mobile-runtime-v14.js');
const cut = (source, from, to) => { const a = source.indexOf(from), b = source.indexOf(to, a + from.length); assert.ok(a >= 0 && b > a, from); return source.slice(a, b); };
const check = require('../maintenance/limestone-entry-check-v1.js');
const at = (...parts) => new Date(...parts);

/* ---------- 입력 확인 ---------- */
test('3010은 30.10으로, 299는 2.99로 읽고 범위를 벗어난 값은 받지 않는다', () => {
  for (const [raw, tons] of [['3010', 30.1], ['299', 2.99], ['30.1', 30.1], ['30,10', 30.1], [' 29.94 ', 29.94], ['4.08', 4.08], ['99.99', 99.99], ['0.01', 0.01]]) assert.equal(check.readTons(raw), tons, raw);
  for (const raw of ['', '0', '0.00', '30101', '100.5', '30.123', '-3', 'abc', null, undefined]) assert.equal(check.readTons(raw), null, String(raw));
});

test('시각은 1740·17:40·840을 읽고, 지난 날짜에는 지금 시각을 채우지 않는다', () => {
  for (const [raw, time] of [['1740', '17:40'], ['17:40', '17:40'], ['840', '08:40'], ['8:40', '08:40'], ['0005', '00:05']]) assert.equal(check.readTime(raw), time);
  for (const raw of ['', '2460', '1799', '17', '99:99']) assert.equal(check.readTime(raw), '', raw);
  const now = at(2026, 11, 29, 0, 5);
  assert.equal(check.defaultTime('2026-12-29', now), '00:05');
  assert.equal(check.defaultTime('2026-12-28', now), '');
  assert.equal(check.defaultTime('2026-12-31', now), '');
});

const limestone = (more = {}) => ({ kind: 'limestone', receiptDate: '2026-12-28', receiptTime: '20:55', unitNo: 1, quantityTon: 30.55, ...more });
const DAY = [{ id: 'a', receiptDate: '2026-12-28', receiptTime: '22:50', unitNo: 1, quantityTon: 29.94 }, { id: 'b', receiptDate: '2026-12-28', receiptTime: '17:43', unitNo: 2, quantityTon: 30.08 }];
const asks = (entry, context = {}) => check.questions(entry, { sameDay: DAY, now: at(2026, 11, 29, 9, 0), ...context });

test('평소와 같은 입고는 묻지 않고, 톤수·같은 차·앞선 시각만 묻는다', () => {
  assert.deepEqual(asks(limestone()), []);
  assert.deepEqual(asks(limestone({ unitNo: 2, quantityTon: 29.94 })), [], '다른 호기의 같은 톤수');
  assert.match(asks(limestone({ quantityTon: 2.99 }))[0], /2\.99 t로 적혀 있습니다/);
  assert.match(asks(limestone({ quantityTon: 60.88 }))[0], /60\.88 t로 적혀 있습니다/);
  assert.match(asks(limestone({ quantityTon: 29.94 }))[0], /1호기에 비슷한 입고가 이미 있습니다: 22:50 · 29\.94 t/);
  assert.match(asks(limestone({ receiptTime: '22:40' }))[0], /한 대를 두 번 적는 것이 아닌지/);
  assert.deepEqual(asks(limestone({ receiptTime: '22:30' })), [], '실제로 20분 간격으로 두 대가 들어온 날이 있다');
  assert.match(asks(limestone({ receiptDate: '2026-12-31' }))[0], /입고 일시가 지금보다 뒤입니다: 12\/31\(목\) 20:55/);
  assert.deepEqual(asks(limestone({ receiptDate: '2026-12-29', receiptTime: '09:09' })), [], 'PC 시계가 조금 빠른 정도');
  assert.equal(asks(limestone({ receiptDate: '2026-12-30', quantityTon: 3 })).length, 2);
});

test('고칠 때는 바뀐 것만 묻고 자기 자신은 같은 차로 보지 않는다', () => {
  const old = { id: 'a', receiptDate: '2026-12-28', receiptTime: '22:50', unitNo: 1, quantityTon: 29.94 };
  assert.deepEqual(asks({ ...limestone(), ...old, kind: 'limestone' }, { before: old }), []);
  assert.deepEqual(asks({ ...old, kind: 'limestone', quantityTon: 30.1 }, { before: old }), []);
  const odd = { ...old, quantityTon: 60.88 };
  assert.deepEqual(asks({ ...odd, kind: 'limestone', note: '두 대' }, { before: odd }), [], '예전 기록의 비고만 고칠 때 톤수를 다시 묻지 않는다');
  assert.match(asks({ ...old, kind: 'limestone', unitNo: 2, receiptTime: '17:45' }, { before: old })[0], /2호기에 비슷한 입고/);
});

test('소석회는 하루 한 대라 같은 날 기록이 있으면 묻는다', () => {
  const entry = { kind: 'hydrated', receiptDate: '2026-12-18', receiptTime: '15:00', quantityTon: 28.78 };
  const sameDay = [{ id: 1, receiptDate: '2026-12-18', receiptTime: '11:00', quantityTon: 31.13 }];
  assert.match(asks(entry, { sameDay })[0], /12\/18\(금\)에 소석회 입고가 이미 있습니다: 11:00 · 31\.13 t/);
  assert.deepEqual(asks(entry, { sameDay: [] }), []);
  assert.match(asks({ ...entry, quantityTon: 3.11 }, { sameDay: [] })[0], /소석회는 지금까지 차 한 대에/);
});

/* 입력 창: 날짜 칸·시각 칸·안내 자리만 흉내 낸다 */
function entryWindow({ now, load, answers = [] }) {
  const field = value => ({ value, listeners: {}, addEventListener(type, fn) { this.listeners[type] = fn; }, fire(type) { this.listeners[type]?.({}); } });
  const clock = { now }, asked = [];
  const FakeDate = class extends Date { constructor(...a) { super(...(a.length ? a : [clock.now])); } static now() { return +clock.now; } };
  const context = vm.createContext({ module: { exports: {} }, Date: FakeDate, console: { warn() {} }, setTimeout: fn => { context.timer = fn; return 1; }, confirm: text => { asked.push(text); return answers.shift() ?? true; } });
  context.window = context;
  vm.runInContext(read('maintenance/limestone-entry-check-v1.js'), context);
  const api = context.module.exports, date = field(''), time = field(''), host = { hidden: true, innerHTML: '' };
  return { api, clock, asked, date, time, host, context, day: api.createDay({ kind: 'limestone', dateInput: date, timeInput: time, host, load }) };
}
const settle = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };

test('지난 날짜로 바꾸면 시각을 비우고 그날 이미 등록된 입고를 보여 준다', async () => {
  const loaded = [], w = entryWindow({ now: at(2026, 11, 29, 0, 5), load: async day => { loaded.push(day); return day === '2026-12-28' ? DAY : []; } });
  w.date.value = '2026-12-29'; w.time.value = w.api.defaultTime('2026-12-29'); w.day.open(); await settle();
  assert.match(w.host.innerHTML, /12\/29\(화\) 등록된 입고가 아직 없습니다/); assert.doesNotMatch(w.host.innerHTML, /지난 날짜/);
  w.clock.now = at(2026, 11, 29, 0, 7); assert.equal(w.day.time(), '00:07', '손대지 않은 시각은 등록하는 순간의 시각이다');
  w.date.value = '2026-12-28'; w.date.fire('change'); await settle();
  assert.equal(w.time.value, ''); assert.equal(w.day.time(), ''); assert.match(w.host.innerHTML, /지난 날짜입니다\. 실제 입고 시각을 적어 주세요\./); assert.match(w.host.innerHTML, /이미 등록된 입고 2건/);
  assert.ok(w.host.innerHTML.indexOf('17:43') < w.host.innerHTML.indexOf('22:50'), '시각 순서');
  w.time.value = '2055'; w.time.fire('input'); assert.equal(w.day.time(), '20:55');
  w.date.value = '2026-12-29'; w.date.fire('change'); assert.equal(w.time.value, '2055', '사람이 적은 시각은 지우지 않는다');
  assert.deepEqual(loaded, ['2026-12-29', '2026-12-28', '2026-12-29']);
});

test('늦게 온 다른 날짜의 기록은 버리고, 저장 직전에 그날 기록을 다시 읽어 묻는다', async () => {
  const waiting = {}, w = entryWindow({ now: at(2026, 11, 29, 9, 0), answers: [false], load: day => new Promise(resolve => { (waiting[day] ||= []).push(resolve); }) });
  w.date.value = '2026-12-27'; w.day.open(); w.date.value = '2026-12-28'; w.date.fire('change');
  waiting['2026-12-28'][0]([]); await settle(); waiting['2026-12-27'][0](DAY.map(item => ({ ...item, receiptDate: '2026-12-27' }))); await settle();
  assert.match(w.host.innerHTML, /12\/28\(월\) 등록된 입고가 아직 없습니다/);
  const saving = w.day.approve({ receiptDate: '2026-12-28', receiptTime: '22:55', unitNo: 1, quantityTon: 29.94 });
  waiting['2026-12-28'][1](DAY); assert.equal(await saving, false); assert.match(w.asked[0], /22:50 · 29\.94 t[\s\S]*이대로 등록할까요\?$/);
  // 응답이 늦으면 보이던 목록으로 묻고 저장을 막지 않는다
  const slow = w.day.approve({ receiptDate: '2026-12-28', receiptTime: '10:00', unitNo: 1, quantityTon: 31.2 }); w.context.timer(); assert.equal(await slow, true);
});

test('적던 내용이 있을 때만 닫기 전에 묻는다', () => {
  const w = entryWindow({ now: at(2026, 11, 29), load: async () => [], answers: [false] });
  assert.equal(w.api.mayClose(false), true); assert.equal(w.asked.length, 0);
  assert.equal(w.api.mayClose(true), false); assert.deepEqual(w.asked, ['적던 내용이 있습니다. 저장하지 않고 닫을까요?']);
});

/* ---------- 저장된 사용량 · 오전회의 · 최종 엑셀 ---------- */
const savedTime = vm.runInNewContext(`(${cut(main, 'function describeLimestoneSavedTime(', '\n/* =====').trim()})`, { Date, Math, Number, String });
test("'D1 저장 기록' 대신 언제 저장한 값인지 적는다", () => {
  const text = savedTime([{ updatedAt: at(2026, 11, 28, 0, 20, 41).toISOString() }, { updated_at: at(2026, 11, 28, 9, 7).toISOString() }]);
  assert.equal(text, '12/28 09:07 저장'); assert.equal(savedTime([{}, { updatedAt: 'x' }]), '');
  assert.ok(!main.includes('D1 저장 기록') && !phone.includes('D1 저장 기록'));
  assert.equal(phone.split('function describeLimestoneSavedTime(').length, 2);
});

function rereader({ date = '2026-12-27', dataset = { savedUsageDate: date }, items, fail = false } = {}) {
  const calls = [];
  const context = vm.createContext({ URL, Number, String, Math, Date, console: { warn() {} }, OIS_REQUEST_API_URL: '/api/ois-data-requests',
    getLimestoneOisRequestElements: () => ({ usageView: { dataset }, dateInput: { value: date } }),
    isValidLimestoneOisDate: value => /^\d{4}-\d{2}-\d{2}$/.test(value), normalizeLimestoneOisNumber: value => value === null || value === undefined || value === '' ? null : Number.isFinite(Number(value)) ? Number(value) : null,
    getShiftLogAuthHeaders: () => ({}), readLimestoneOisApiResponse: async response => response.json(),
    fetch: async (url, options) => { calls.push([options.method, new URL(url).search.replace(/&_=\d+/, '')]); if (fail) throw Error('offline'); return { json: async () => ({ items }) }; } });
  context.window = { location: { origin: 'https://fixture.invalid' } };
  vm.runInContext(cut(main, 'async function rereadLimestoneUsageForWorkbook(', '\nfunction ').replace(/\/\* =+[\s\S]*$/, ''), context);
  return { calls, run: values => context.rereadLimestoneUsageForWorkbook(values) };
}
const SHOWN = { date: '2026-12-27', unitOneReceipt: 31.1, unitTwoReceipt: 88.49, unitOneUsage: 21.92, unitTwoUsage: 37.66 };
const saved = (one, two = [88.49, 37.66], usageDate = '2026-12-27') => [{ unitNo: 1, usageDate, receiptQuantity: one[0], usageQuantity: one[1] }, { unit_no: 2, usage_date: usageDate, receipt_quantity: two[0], usage_quantity: two[1] }];

test('최종 엑셀: 카드를 연 뒤 바뀐 저장값은 다시 읽고, 같으면 그대로 둔다', async () => {
  let r = rereader({ items: saved([61.1, 51.92]) }), result = await r.run(SHOWN);
  assert.equal(result.changed, true); assert.deepEqual({ ...result.values }, { ...SHOWN, unitOneReceipt: 61.1, unitOneUsage: 51.92 }); assert.deepEqual(r.calls, [['GET', '?action=usage_records&targetDate=2026-12-27']]);
  r = rereader({ items: saved([31.1, 21.9200000000001]) }); assert.equal((await r.run(SHOWN)).changed, false);
  r = rereader({ items: saved([31.1, -1.2]) }); assert.equal((await r.run(SHOWN)).values.unitOneUsage, 0, '음수 사용량은 0톤이다');
});

test('최종 엑셀: 날짜가 다르거나 직접 적은 재고이거나 못 읽으면 보이는 값을 그대로 쓴다', async () => {
  for (const options of [{ dataset: { savedUsageDate: '2026-12-26' } }, { dataset: { savedUsageDate: '2026-12-27', typedStock: '1' } }, { date: '2026-12-25' }]) {
    const r = rereader({ items: saved([61.1, 51.92]), ...options }), result = await r.run(SHOWN); assert.equal(result.changed, false); assert.equal(result.values, SHOWN); assert.equal(r.calls.length, 0);
  }
  for (const options of [{ fail: true }, { items: saved([61.1, null]) }, { items: saved([61.1, 51.92], undefined, '2026-12-26') }, { items: [] }]) { const result = await rereader(options).run(SHOWN); assert.equal(result.changed, false); assert.equal(result.values, SHOWN); }
});

test('최종 엑셀: 화면에 사용량이 없어도 그 날짜의 저장값이 있으면 넣고, 없으면 빈 채로 둔다', async () => {
  const result = await rereader({ dataset: {}, items: saved([31.1, 21.92]) }).run(null); assert.equal(result.changed, true); assert.equal(result.before, null); assert.deepEqual({ ...result.values }, SHOWN);
  const missing = await rereader({ dataset: {}, items: [] }).run(null); assert.equal(missing.changed, false); assert.equal(missing.values, null);
});

test('최종 엑셀: 다시 읽은 값이 엑셀에 들어가고 완료 창에 바뀐 내용이 나온다', () => {
  const generator = cut(main, 'async function createMorningMeetingWorkbook()', 'function bindMorningMeetingTemplateUpload()');
  const order = ['let limestoneValuesForWorkbook =', 'await window.rereadLimestoneUsageForWorkbook(limestoneValuesForWorkbook)', 'limestoneValuesForWorkbook = finalLimestoneV1.values;', 'FINAL_LIMESTONE_MISSING_V1', 'applyMorningMeetingLimestoneValues(', 'const limestoneChangedV1 ='].map(text => { assert.equal(generator.split(text).length, 2, text); return generator.indexOf(text); });
  assert.deepEqual(order, [...order].sort((a, b) => a - b), '읽기 → 누락 안내 → 쓰기 → 완료 안내');
  const block = generator.slice(generator.indexOf('const organicChangedV1 ='), generator.indexOf('const completedFileName ='));
  const run = (organic, limestoneResult) => { const events = [], refreshed = [];
    vm.runInNewContext(block, { suppressAutomaticWorkbookValues: false, finalOrganicReceiptV1: organic, finalLimestoneV1: limestoneResult, limestoneValuesForWorkbook: SHOWN,
      formatFinalReceiptV1: value => `${value.count}대`, formatFinalReceiptTonsV1: value => Number(value).toFixed(2), CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options.detail; } },
      document: { dispatchEvent: event => events.push(event) }, window: { morningMeetingClosedCofiring: { refresh: () => refreshed.push('organic') }, refreshLimestoneUsageAfterReceiptChange: dates => refreshed.push([...dates]) } });
    return { notice: events[0]?.detail.notice, refreshed }; };
  const changed = { changed: true, before: SHOWN, values: { ...SHOWN, unitOneUsage: 51.92 } };
  assert.deepEqual(run(null, changed), { notice: '석회석 사용량 1호기 21.92 · 2호기 37.66 t → 1호기 51.92 · 2호기 37.66 t (저장값 다시 읽음)', refreshed: [['2026-12-27']] });
  assert.match(run(null, { changed: true, before: null, values: SHOWN }).notice, /^석회석 사용량 없음 → 1호기 21\.92/);
  assert.match(run({ changed: true, before: { count: 1 }, after: { count: 5 } }, changed).notice, /^유기성 입고 1대 → 5대 \(하역기록 다시 읽음\) \/ 석회석 사용량 /);
  assert.deepEqual(run({ changed: false }, { changed: false }), { notice: undefined, refreshed: [] });
});

test('오전회의를 다시 열면 석회석 날짜를 기준일로 맞추고, 같은 날짜면 저장값만 새로 읽는다 (PC · 휴대폰)', () => {
  const pc = cut(main, 'function alignLimestoneDate() {', '\n\n\n  function renewDefaultWorkDate()'), i = phone.indexOf('function alignLimestoneDate()'), mobile = phone.slice(i, phone.indexOf('function initialize(){', i));
  for (const source of [pc, mobile]) {
    const run = (value, baseDate) => { const events = [], refreshed = [], input = { value, dispatchEvent: event => events.push([event.type, input.value]) };
      vm.runInNewContext(`${source}\nalignLimestoneDate();`, { String, Event: class { constructor(type) { this.type = type; } }, isValidDate: date => /^\d{4}-\d{2}-\d{2}$/.test(date), document: { getElementById: id => id === 'limestoneUsageDate' ? input : null },
        window: { getEfficiencyMorningMeetingAutoBaseDate: () => baseDate, refreshLimestoneUsageAfterReceiptChange: dates => refreshed.push([...dates]) } }); return [input.value, events, refreshed]; };
    assert.deepEqual(run('2026-12-25', '2026-12-27'), ['2026-12-27', [['change', '2026-12-27']], []]);
    assert.deepEqual(run('2026-12-27', '2026-12-27'), ['2026-12-27', [], [['2026-12-27']]]);
    assert.deepEqual(run('2026-12-25', ''), ['2026-12-25', [], []]);
  }
});

/* ---------- PC와 휴대폰이 같은 규칙인지 ---------- */
test('휴대폰에도 같은 확인과 안내가 들어 있다', () => {
  const entry = read('mobile-app/index.html'), desktop = read('index.html');
  for (const page of [entry, desktop]) { assert.equal(page.split('/maintenance/limestone-entry-check-v1.js?v=').length, 2); assert.equal(page.split('/maintenance/limestone-entry-check-v1.css?v=').length, 2); }
  for (const name of ['showLimestoneLoadFailure', 'getKnownLimestoneDay', 'showLimestoneReceiptDay', 'afterLimestoneReceiptChange', 'reopenLimestoneReceipts', 'requestCloseLimestoneManualEntryModal', 'refreshLimestoneUsageAfterReceiptChange', 'describeMissingLimestoneUsage', 'renderLimestoneStockGap', 'readLimestoneUsageReceipts']) assert.equal(phone.split(`function ${name}(`).length, 2, name);
  // 기간 조회 뒤 등록하면 기간의 마지막 날(말일)로 저장되던 것
  assert.match(phone, /quickEntry\.date\.value=limestoneReceiptState\.queryMode==="day"&&isValidLimestoneDate\(limestoneReceiptState\.selectedDay\)\?limestoneReceiptState\.selectedDay:getLimestoneToday\(\)/);
  assert.ok(!phone.includes('rereadLimestoneUsageForWorkbook'), '최종 엑셀은 PC에서만 만든다');
  const style = read('maintenance/mobile-limestone-polish-v1.css'); assert.match(style, /#limestoneTodayBadge\[hidden\]/); assert.ok(entry.includes('id="limestoneGoTodayHint"'));
});

test('소석회 화면은 늦게 온 다른 달의 응답을 버리고 못 읽은 달을 0으로 보이지 않는다 (PC · 휴대폰)', async () => {
  for (const file of ['maintenance/hydrated-lime-monthly-v1.js', 'maintenance/mobile-hydrated-lime-receipts-v9.js']) {
    const source = read(file), body = cut(source, '  async function loadMonth(force) {', '\n  }\n') + '\n  }';
    const waiting = [], shown = [], state = { month: '2026-12', loadedMonth: '', loadingMonth: '', items: [], turn: 0, loading: false };
    const context = vm.createContext({ state, API: '/api/hydrated-lime-receipts', console: { error() {} }, window: {}, currentMonthKst: () => '2026-12', encodeURIComponent, Array, Number,
      render: () => shown.push([state.month, state.loadedMonth, state.items.length, Boolean(state.failed || state.error)]), api: url => new Promise((resolve, reject) => waiting.push({ url, resolve, reject })) });
    vm.runInContext(body, context);
    const first = context.loadMonth(false); state.month = '2026-11'; const second = context.loadMonth(false);
    waiting[1].resolve({ items: [{ id: 1 }], summary: {} }); await second; waiting[0].resolve({ items: [{ id: 2 }, { id: 3 }], summary: {} }); await first;
    assert.deepEqual([state.month, state.loadedMonth, state.items.map(item => item.id)], ['2026-11', '2026-11', [1]], file);
    state.month = '2026-10'; const third = context.loadMonth(false); assert.deepEqual(shown.at(-1), ['2026-10', '', 0, false], '앞 달의 기록을 새 달 아래에 두지 않는다'); waiting[2].reject(Error('offline')); await third;
    assert.deepEqual(shown.at(-1), ['2026-10', '', 0, true]); assert.ok(source.includes('state.loadedMonth === state.month') && /known \? (?:number|formatNumber)\(value\) : "-"/.test(source), file);
  }
});

/* ---------- 서버 ---------- */
async function server(t) {
  const sql = new DatabaseSync(':memory:'); t.after(() => sql.close());
  sql.exec(`CREATE TABLE users(employee_no TEXT, name TEXT, role TEXT, is_active INTEGER); INSERT INTO users VALUES ('test','시험','user',1);
    CREATE TABLE shift_log_sessions(token_hash TEXT, employee_no TEXT, expires_at TEXT, last_used_at TEXT);
    CREATE TABLE limestone_receipts(id TEXT PRIMARY KEY, receipt_date TEXT, receipt_time TEXT, unit_no INTEGER, quantity_ton REAL, note TEXT, source_type TEXT, source_log_id TEXT, source_entry_id TEXT, source_key TEXT, source_role TEXT, source_author TEXT, source_text TEXT, created_by_id TEXT, created_by_name TEXT, updated_by_id TEXT, updated_by_name TEXT, created_at TEXT, updated_at TEXT, revision INTEGER);
    CREATE TABLE limestone_usage_records(id TEXT PRIMARY KEY, usage_date TEXT, unit_no INTEGER, start_stock REAL, receipt_quantity REAL, end_stock REAL, usage_quantity REAL, ois_tag TEXT, ois_request_id TEXT, ois_collected_at TEXT, agent_id TEXT, calculation_mode TEXT, batch_id TEXT, created_by_id TEXT, created_by_name TEXT, updated_by_id TEXT, updated_by_name TEXT, created_at TEXT, updated_at TEXT, revision INTEGER, UNIQUE(usage_date,unit_no));`);
  sql.prepare('INSERT INTO shift_log_sessions VALUES (?,?,?,?)').run(createHash('sha256').update('synthetic').digest('hex'), 'test', '2099-01-01T00:00:00Z', new Date().toISOString());
  const box = { hook: null };
  const DB = { prepare(query) { let args = []; const statement = () => sql.prepare(query);
    return { bind(...values) { args = values; return this; }, async first() { return statement().get(...args) ?? null; }, async all() { return { results: statement().all(...args) }; },
      async run() { await box.hook?.(query); const result = statement().run(...args); return { success: true, meta: { changes: Number(result.changes), last_row_id: Number(result.lastInsertRowid) } }; } }; },
    async batch(list) { const out = []; for (const item of list) out.push(await item.run()); return out; } };
  const modules = {}; for (const name of ['hydrated-lime-receipts', 'limestone-receipts']) modules[name] = await import(pathToFileURL(path.join(root, 'functions/api', name + '.js')).href);
  const call = async (name, method, body, query = '') => {
    const request = new Request(`https://fixture.invalid/api/${name}${query}`, { method, headers: { Authorization: 'Bearer synthetic', 'Content-Type': 'application/json', 'X-ShiftLog-Client': 'desktop' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const response = await modules[name][`onRequest${method[0]}${method.slice(1).toLowerCase()}`]({ env: { DB }, request }); return { status: response.status, ...(await response.json()) };
  };
  return { sql, box, call };
}

test('소석회 서버: 두 사람이 같은 기록을 고치면 나중 사람에게 알리고 덮어쓰지 않는다', async t => {
  const s = await server(t), name = 'hydrated-lime-receipts', entry = { receiptDate: '2026-12-18', receiptTime: '11:00', quantityTon: 31.13, note: '' };
  assert.equal((await s.call(name, 'POST', entry)).ok, true); const row = () => ({ ...s.sql.prepare('SELECT id, quantity_ton q, revision r FROM hydrated_lime_receipts').get() }); const { id } = row();
  assert.equal((await s.call(name, 'POST', { ...entry, id, revision: 1, quantityTon: 31.15 })).ok, true); assert.deepEqual(row(), { id, q: 31.15, r: 2 });
  const late = await s.call(name, 'POST', { ...entry, id, revision: 1, quantityTon: 28 }); assert.equal(late.status, 409); assert.equal(late.currentItem.quantityTon, 31.15); assert.deepEqual(row(), { id, q: 31.15, r: 2 });
  assert.equal((await s.call(name, 'DELETE', null, `?id=${id}&revision=1`)).status, 409); assert.deepEqual(row(), { id, q: 31.15, r: 2 });
  // 확인과 저장 사이에 다른 사람이 고친 경우
  s.box.hook = query => { if (/UPDATE hydrated_lime_receipts/.test(query)) { s.box.hook = null; s.sql.prepare('UPDATE hydrated_lime_receipts SET quantity_ton=30, revision=revision+1').run(); } };
  assert.equal((await s.call(name, 'POST', { ...entry, id, revision: 2, quantityTon: 28 })).status, 409); assert.deepEqual(row(), { id, q: 30, r: 3 });
  // revision을 보내지 않는 예전 화면은 그대로 된다
  assert.equal((await s.call(name, 'POST', { ...entry, id, quantityTon: 28.5 })).ok, true); assert.equal((await s.call(name, 'DELETE', null, `?id=${id}`)).ok, true); assert.equal(row().id, undefined);
});

test('소석회 서버: 소수점을 빠뜨린 톤수와 0은 받지 않는다', async t => {
  const s = await server(t), post = quantityTon => s.call('hydrated-lime-receipts', 'POST', { receiptDate: '2026-12-18', receiptTime: '11:00', quantityTon, note: '' });
  for (const tons of [3113, 0, -1, 'x']) assert.equal((await post(tons)).ok, false, String(tons));
  assert.equal(s.sql.prepare('SELECT COUNT(*) n FROM hydrated_lime_receipts').get().n, 0); assert.equal((await post(31.13)).ok, true);
});

test('석회석 서버: 입고를 등록·수정·삭제하면 그날 사용량을 다시 계산했는지 함께 알려 준다', async t => {
  const s = await server(t), name = 'limestone-receipts', usage = () => s.sql.prepare("SELECT receipt_quantity r, usage_quantity u FROM limestone_usage_records WHERE usage_date='2026-12-27' AND unit_no=1").get();
  const add = (date, unit, start, end, received) => s.sql.prepare("INSERT INTO limestone_usage_records(id,usage_date,unit_no,start_stock,receipt_quantity,end_stock,usage_quantity,calculation_mode,created_at,updated_at,revision) VALUES (?,?,?,?,?,?,?,'single','x','x',1)").run(randomUUID(), date, unit, start, received, end, start + received - end);
  add('2026-12-27', 1, 300, 310, 0); add('2026-12-27', 2, 300, 290, 0);
  const created = await s.call(name, 'POST', { receiptDate: '2026-12-27', receiptTime: '14:00', unitNo: 1, quantityTon: 31.1, note: '' });
  assert.equal(created.ok, true, created.message); assert.deepEqual(created.usageSync, { ok: true, updatedCount: 1 }); assert.equal(Math.round(usage().u * 100), 2110);
  const edited = await s.call(name, 'PUT', { id: created.item.id, revision: created.item.revision, receiptDate: '2026-12-27', receiptTime: '14:00', unitNo: 1, quantityTon: 30.1, note: '' }); assert.equal(edited.usageSync.ok, true, edited.message); assert.equal(Math.round(usage().u * 100), 2010);
  const noUsage = await s.call(name, 'POST', { receiptDate: '2026-12-28', receiptTime: '14:00', unitNo: 1, quantityTon: 31.1, note: '' }); assert.deepEqual(noUsage.usageSync, { ok: true, updatedCount: 0 }, '아직 계산 전인 날');
  const removed = await s.call(name, 'DELETE', null, `?id=${created.item.id}&revision=${edited.item.revision}`); assert.equal(removed.usageSync?.ok, true, removed.message); assert.equal(usage().r, 0);
  // 사용량을 못 고쳤으면 입고는 남고 화면에 알릴 수 있어야 한다
  t.mock.method(console, 'error', () => {}); t.mock.method(console, 'warn', () => {});
  s.box.hook = query => { if (/limestone_usage_records/.test(query)) throw Error('D1 unavailable'); };
  const failed = await s.call(name, 'POST', { receiptDate: '2026-12-27', receiptTime: '15:00', unitNo: 1, quantityTon: 31.1, note: '' }); assert.equal(failed.ok, true); assert.equal(failed.usageSync.ok, false);
});
