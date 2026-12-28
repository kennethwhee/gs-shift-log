'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

// MORNING_BOILER_AUTO_LOAD_V1 (2026-12-29): 오전회의 기준일을 열면 1·2호기 온도가 바로 보이고 저장된다.
const file = path.resolve(__dirname, '..', 'maintenance', 'morning-meeting-boiler-auto-load-v1.js');
const { shouldRead, shouldApply, stillOpen } = require(file);
const unit = (left, right = left + 1, wall = left + 2) => ({ fbheLeft: left, fbheRight: right, wallScrew: { A: wall, B: wall, C: wall, D: wall } });
const none = { fbheLeft: null, fbheRight: null, wallScrew: { A: null, B: null, C: null, D: null } };
const temps = (date, one, two, extra = {}) => ({ reportDate: date, unitOne: one, unitTwo: two, ...extra });
const at = text => Date.parse(text + '+09:00');
const DATE = '2026-12-28', NIGHT = at('2026-12-29T02:00:00');

test('저장된 값이 없거나 한 호기만 있으면 일지를 읽는다', () => {
  const ask = (temperatures, extra) => shouldRead({ date: DATE, shown: true, deleted: false, temperatures, now: at('2026-12-30T09:00:00'), ...extra });
  assert.equal(ask(undefined), true);
  assert.equal(ask(temps(DATE, none, unit(150))), true, '1호기 일지가 아직 없던 날');
  assert.equal(ask(temps('2026-12-27', unit(1), unit(2))), true, '다른 날짜 값이 남아 있을 때');
  assert.equal(ask(temps(DATE, unit(140), unit(150))), false, '12개가 모두 있는 지난 날짜');
  assert.equal(ask(undefined, { shown: false }), false, '화면이 닫혀 있을 때');
  assert.equal(ask(undefined, { deleted: true }), false, '자료삭제한 날');
  assert.equal(ask(undefined, { date: '' }), false);
  assert.equal(ask(undefined, { lastReadAt: at('2026-12-30T08:59:45') }), false, '방금 읽은 날짜');
  assert.equal(ask(temps('', unit(160), none, { userEdited: true })), false, '직접 넣는 중인 값');
});

test('그날 새벽에는 저장된 값이 있어도 일지를 다시 보고, 다음 날 낮 12시가 지나면 그대로 둔다', () => {
  const full = temps(DATE, unit(140), unit(150));
  assert.equal(stillOpen(DATE, NIGHT), true);
  assert.equal(stillOpen(DATE, at('2026-12-29T11:59:00')), true);
  assert.equal(stillOpen(DATE, at('2026-12-29T12:00:00')), false);
  assert.equal(shouldRead({ date: DATE, shown: true, temperatures: full, now: NIGHT }), true);
  assert.equal(shouldRead({ date: DATE, shown: true, temperatures: { ...full, userEdited: true }, now: NIGHT }), false, '직접 고친 값');
});

test('이미 보이는 값보다 덜 읽힌 값으로 바꾸지 않는다', () => {
  const full = temps(DATE, unit(140), unit(155));
  assert.equal(shouldApply(undefined, temps(DATE, none, unit(150)), DATE), true, '한 호기라도 보여 준다');
  assert.equal(shouldApply(undefined, temps(DATE, none, none), DATE), false, '아직 일지가 없는 날');
  assert.equal(shouldApply(full, temps(DATE, none, unit(150)), DATE), false, '12개를 6개로 바꾸지 않는다');
  assert.equal(shouldApply(full, temps(DATE, unit(140), unit(155)), DATE), false, '같은 값은 다시 저장하지 않는다');
  assert.equal(shouldApply(full, temps(DATE, unit(140), unit(150)), DATE), true, '일지에서 바뀐 값');
  assert.equal(shouldApply({ ...full, userEdited: true }, temps(DATE, unit(140), unit(150)), DATE), false);
  assert.equal(shouldApply(temps(DATE, none, unit(0)), temps(DATE, unit(0), unit(0)), DATE), true, '0도도 값이다');
});

/* 화면처럼 돌려 보기: 날짜 신호 → 저장값 기다림 → 일지 읽기 → 저장 신호 */
function page({ now = NIGHT, logs, state = {}, loading = () => '', load } = {}) {
  let clock = now, date = DATE; const timers = [], reads = [], events = [], listeners = {}, observers = [];
  const element = extra => ({ hidden: false, disabled: false, getClientRects: () => [1], ...extra });
  const nodes = { efficiencyMorningMeetingView: element(), efficiencyMorningMeetingWaterPanel: element(), reloadEfficiencyMorningMeetingBoilerLogsButton: element() };
  const window = { efficiencyMorningMeetingUploadState: state, setTimeout: (run, ms) => { timers.push({ run, at: clock + ms }); return timers.length; }, clearTimeout: id => { if (timers[id - 1]) timers[id - 1].run = null; },
    addEventListener: (name, run) => { listeners[name] = run; }, console: { warn() {}, log() {} },
    morningMeetingBoilerD1Snapshot: { targetDate: () => date, state: () => ({ loadingDate: loading(clock) }), ...(load ? { load } : {}) },
    readEfficiencyMorningMeetingBoilerTemperatures: async (asked, shift) => { reads.push(shift === 'DS' ? asked + ' DS' : asked); return logs(asked, reads.length, shift); },
    morningMeetingChecks: { renderBoiler: () => events.push({ boilerDay: state.shiftPart.boilerDay.reportDate }) } };
  window.document = { hidden: false, readyState: 'complete', getElementById: id => nodes[id] || null, addEventListener: (name, run) => { listeners[name] = run; }, dispatchEvent: event => { events.push(event.detail); listeners[event.type]?.(event); } };
  const context = vm.createContext({ window, console: window.console, CustomEvent: class { constructor(type, { detail }) { this.type = type; this.detail = detail; } }, MutationObserver: class { constructor(run) { observers.push(run); } observe() {} }, Date: class extends Date { static now() { return clock; } } });
  vm.runInContext(fs.readFileSync(file, 'utf8'), context);
  const pass = async ms => { const end = clock + ms; for (;;) { const next = timers.filter(item => item.run && item.at <= end).sort((a, b) => a.at - b.at)[0]; if (!next) break; clock = Math.max(clock, next.at); const run = next.run; next.run = null; run(); for (let i = 0; i < 12; i += 1) await Promise.resolve(); } clock = end; };
  return { state, reads, events, nodes, listeners, pass, open: next => { date = next; observers[0](); } };
}

test('날짜를 빠르게 넘기면 멈춘 날짜만 읽고, 읽은 날짜를 적어 저장되게 한다', async () => {
  const p = page({ logs: date => temps(date, unit(140), unit(150)) });
  for (const date of ['2026-12-27', '2026-12-26', '2026-12-25']) { p.open(date); await p.pass(100); }
  await p.pass(1000);
  assert.deepEqual(p.reads, ['2026-12-25']);
  assert.equal(p.state.boilerTemperatures.snapshotTargetDate, '2026-12-25');
  assert.deepEqual(p.events.map(item => [item.temperatureOnly, item.reportDate]), [[true, '2026-12-25']]);
});

test('저장값을 받는 동안 기다리고, 받은 값이 지난 날짜의 12개면 일지를 읽지 않는다', async () => {
  const state = {}; let arrived = false;
  const p = page({ now: at('2026-12-30T09:00:00'), state, logs: date => temps(date, unit(1), unit(2)), loading: () => arrived ? '' : DATE });
  await p.pass(1200); assert.deepEqual(p.reads, []);
  arrived = true; state.boilerTemperatures = temps(DATE, unit(140), unit(150), { snapshotTargetDate: DATE });
  await p.pass(1000); assert.deepEqual(p.reads, []);
});

test('1호기 일지가 늦게 올라오면 화면에 돌아왔을 때 저절로 채운다', async () => {
  const p = page({ logs: (date, nth) => temps(date, nth === 1 ? none : unit(140), unit(150)) });
  await p.pass(1000); assert.equal(p.state.boilerTemperatures.unitOne.fbheLeft, null);
  p.listeners.focus(); await p.pass(1000); assert.equal(p.reads.length, 1, '30초 안에는 다시 읽지 않는다');
  await p.pass(30000); p.listeners.focus(); await p.pass(1000);
  assert.equal(p.state.boilerTemperatures.unitOne.fbheLeft, 140); assert.equal(p.reads.length, 2);
});

test('다른 PC에서 직접 고쳐 저장한 값은 덮지 않고, 그 값을 보여 준다', async () => {
  const state = { boilerTemperatures: temps(DATE, unit(140), unit(155)) }, edited = temps(DATE, unit(160), unit(155), { snapshotTargetDate: DATE, userEdited: true });
  const p = page({ state, logs: date => temps(date, unit(140), unit(150)), load: async date => { assert.equal(date, DATE); state.boilerTemperatures = edited; return true; } });
  await p.pass(1000);
  assert.equal(state.boilerTemperatures.unitOne.fbheLeft, 160); assert.deepEqual(p.events, [], '저장 신호를 보내지 않는다');
  const none = page({ state: { boilerTemperatures: temps(DATE, unit(140), unit(155)) }, logs: date => temps(date, unit(140), unit(150)), load: async () => false });
  await none.pass(1000);
  assert.equal(none.state.boilerTemperatures.unitTwo.fbheLeft, 150, '저장된 것이 없으면 일지 값'); assert.equal(none.events.length, 1);
});

test('N/S 일지가 아직 D/S 값 그대로일 수 있는 날은 D/S 온도도 한 번 읽어 카드가 알려 주게 한다', async () => {
  const logs = (date, nth, shift) => temps(date, unit(shift === 'DS' ? 140 : 145), unit(150));
  const p = page({ state: { shiftPart: {} }, logs });
  await p.pass(1000); await p.pass(30000); p.listeners.focus(); await p.pass(1000);
  assert.deepEqual(p.reads, [DATE, DATE + ' DS', DATE], 'D/S 일지는 한 번만');
  assert.equal(p.state.shiftPart.boilerDay.unitOne.fbheLeft, 140);
  assert.equal(p.state.boilerTemperatures.unitOne.fbheLeft, 145, '카드 값은 N/S 그대로');
  assert.ok(p.events.some(item => item.boilerDay === DATE));
  const analysed = page({ state: { shiftPart: { boilerDay: { reportDate: DATE } } }, logs });
  await analysed.pass(1000); assert.deepEqual(analysed.reads, [DATE], '[자료 분석]이 읽어 둔 것이 있을 때');
  const past = page({ now: at('2026-12-30T09:00:00'), state: { shiftPart: {} }, logs });
  await past.pass(1000); assert.deepEqual(past.reads, [DATE], '지난 날짜');
  const broken = page({ state: { shiftPart: {} }, logs: (date, nth, shift) => { if (shift === 'DS') throw new Error('offline'); return logs(date, nth, shift); } });
  await broken.pass(1000); assert.equal(broken.state.boilerTemperatures.unitOne.fbheLeft, 145, 'D/S 일지를 못 읽어도 온도는 그대로');
});

test('[BO1·BO2 일지 재조회]로 읽은 값에도 날짜를 적어 다른 날짜에서도 저장된다', () => {
  const state = {}, p = page({ state, logs: () => null });
  state.boilerTemperatures = temps('2026-12-25', unit(145), unit(151));
  p.listeners.efficiencyMorningMeetingShiftLogsLoaded({ detail: { temperatureOnly: true, reportDate: '2026-12-25' } });
  assert.equal(state.boilerTemperatures.snapshotTargetDate, '2026-12-25');
  state.boilerTemperatures = temps('2026-12-25', unit(145), unit(151));
  p.listeners.efficiencyMorningMeetingShiftLogsLoaded({ detail: { workCount: 3 } });
  assert.equal(state.boilerTemperatures.snapshotTargetDate, undefined, '업무일지 불러오기는 전과 같다');
});

test('PC 화면이 저장 기능 다음에 이 파일을 불러오고, 읽기 함수는 화면을 바꾸지 않는다', () => {
  const root = path.resolve(__dirname, '..'), html = fs.readFileSync(path.join(root, 'index.html'), 'utf8'), script = fs.readFileSync(path.join(root, 'script.js'), 'utf8');
  assert.ok(html.indexOf('morning-meeting-boiler-d1-snapshot-v3.js') < html.indexOf('morning-meeting-boiler-auto-load-v1.js?v='));
  const start = script.indexOf('.readEfficiencyMorningMeetingBoilerTemperatures ='), body = script.slice(start, script.indexOf('};', start));
  assert.match(body, /requestShiftLogs\([\s\S]*extractMorningMeetingBoilerTemperatures\(/);
  assert.doesNotMatch(body, /state\.|textContent|dispatchEvent/);
});
