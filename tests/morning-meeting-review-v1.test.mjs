// 오전회의자료 검토(2026-12-29): 순수 사용 검산, 날짜·이상값 확인, 새해 운탄일지, 폴더에서 고르기, 최신 온도, 첨부 비우기
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { applyWaterBalance, settleWaterUsage } from '../functions/_shared/water-balance-v1.js';

const read = name => fs.readFileSync(new URL(`../${name}`, import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
const script = read('script.js');
const checks = createRequire(import.meta.url)('../maintenance/morning-meeting-checks-v1.js');

/** script.js에서 이름으로 함수 하나를 떼어 낸다(시작 줄의 들여쓰기와 같은 닫는 괄호까지) */
function fn(name, from = 0) {
  const match = new RegExp(`^( *)(?:async )?function ${name}\\(`, 'm').exec(script.slice(from));
  assert.ok(match, `${name} 없음`);
  const start = from + match.index, end = script.indexOf(`\n${match[1]}}\n`, start);
  assert.ok(end > start);
  return script.slice(start, end + match[1].length + 2);
}
const between = (start, end) => {
  const i = script.indexOf(start), j = script.indexOf(end, i);
  assert.ok(i >= 0 && j > i, start);
  return script.slice(i, j);
};

/* ── 순수 사용량 ───────────────────────────────── */
const water = (demiProduction, demiWaterTankAmount, pureWaterUsage) => ({ demiProduction, demiWaterTankAmount, pureWaterUsage });

test('순수 사용: OIS 값이 전날 재고 + 생산 - 재고와 크게 다르면 식의 값으로 바꾸고 원래 값을 남긴다', () => {
  assert.deepEqual(settleWaterUsage(water(1161, 5437.69, 207), 5644.69), { ...water(1161, 5437.69, 1368), pureWaterUsageOis: 207 });   // 12/26
  assert.deepEqual(settleWaterUsage(water(1529, 5673.28, 926), 5437.69), { ...water(1529, 5673.28, 1293), pureWaterUsageOis: 926 });   // 12/27
  assert.equal(settleWaterUsage(water(1000, 5000, -1643), 5163).pureWaterUsage, 1163);   // 음수로 나온 날
});

test('순수 사용: 맞는 값, 재고·생산이 없거나 0인 날은 그대로 둔다', () => {
  for (const [result, before] of [
    [water(1990, 5613.87, 1951), 5575.17],      // 식과 1 이내
    [water(1000, 5000, 1049), 5000],            // 차이 49
    [water(0, 5000, 300), 5000], [water(1000, 0, 300), 5000], [water(1000, 5000, 300), 0],
    [water(1000, 5000, 300), undefined], [water(null, 5000, 300), 5000], [water(1000, 5000, null), 5000],
    [water(100, 5000, 700), 4000]               // 식의 값이 음수
  ]) assert.equal(settleWaterUsage(result, before), result);
  assert.equal(settleWaterUsage(null, 5000), null);
});

test('순수 사용: 전날 재고는 한 번에 읽고, 수처리가 아닌 줄과 읽기 실패는 건드리지 않는다', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('CREATE TABLE ois_data_requests (request_type TEXT, target_date TEXT, status TEXT, completed_at TEXT, result_json TEXT)');
  const add = sqlite.prepare('INSERT INTO ois_data_requests VALUES (?,?,?,?,?)');
  add.run('water_environment', '2026-12-25', 'complete', '1', JSON.stringify(water(1446, 5000, 1)));
  add.run('water_environment', '2026-12-25', 'complete', '2', JSON.stringify(water(1446, 5644.69, 1466)));   // 나중 것
  add.run('water_environment', '2026-12-25', 'complete', '3', JSON.stringify(water(0, 0, 0)));               // 아직 안 들어온 것
  add.run('water_environment', '2026-12-25', 'failed', '4', JSON.stringify(water(1, 1, 1)));
  let reads = 0;
  const db = { prepare: sql => ({ bind: (...values) => ({ all: async () => { reads++; return { results: sqlite.prepare(sql).all(...values) }; } }) }) };
  const items = [
    { requestType: 'water_environment', targetDate: '2026-12-26', result: water(1161, 5437.69, 207) },
    { requestType: 'water_environment', targetDate: '2026-12-27', result: water(1529, 5673.28, 926) },   // 전날(12/26) 줄이 없음
    { requestType: 'silo_level', targetDate: '2026-12-26', result: { flyAshSiloLevel: 1 } },
    { requestType: 'water_environment', targetDate: '2026-12-26', result: null }
  ];
  await applyWaterBalance(db, items);
  assert.equal(reads, 1);
  assert.deepEqual(items.map(item => item.result?.pureWaterUsage), [1368, 926, undefined, undefined]);
  const kept = [{ requestType: 'water_environment', targetDate: '2026-12-26', result: water(1161, 5437.69, 207) }];
  const log = console.error; console.error = () => {};
  try { await applyWaterBalance({ prepare() { throw new Error('D1'); } }, kept); } finally { console.error = log; }
  assert.equal(kept[0].result.pureWaterUsage, 207);
});

test('순수 사용: 저장된 값을 돌려주는 네 자리 모두에서 검산한다', () => {
  const api = read('functions/api/ois-data-requests.js');
  assert.equal(api.match(/await applyWaterBalance\(context\.env\.DB,/g).length, 4);
});

/* ── 확인 모듈 ─────────────────────────────────── */
test('증기 판매량: 튄 날만 알리고 평소 값과 빈값은 알리지 않는다', () => {
  assert.match(checks.steamWarning({ steamSalesLowPressure: 146.7, steamSalesHighPressure: 31730.14, steamSales: 31876.84 }), /고압.*31,730\.14 t/);
  assert.match(checks.steamWarning({ steamSalesLowPressure: 28894.09 }), /저압/);
  assert.match(checks.steamWarning({ steamSales: '6,730.5' }), /합계/);
  for (const values of [{ steamSalesLowPressure: 723, steamSalesHighPressure: 173, steamSales: 896 }, { steamSales: 0 }, { steamSales: '' }, {}, null]) assert.equal(checks.steamWarning(values), '');
});

test('운탄일지·저장 폴더·자동 수치의 날짜가 회의일과 다르면 알린다', () => {
  assert.equal(checks.coalWarning(['2026-12-23'], { base: '2026-12-23' }), '');
  assert.equal(checks.coalWarning(['2026-12-22', '2026-12-23'], { base: '2026-12-23' }), '');
  assert.match(checks.coalWarning(['2026-12-22'], { base: '2026-12-23' }), /12\/22.*12\/23/);
  assert.equal(checks.coalWarning([], { base: '2026-12-23' }), '');
  const holiday = { base: '2027-01-03', start: '2026-12-31', end: '2027-01-03' };
  assert.equal(checks.coalWarning(['2027-01-01', '2026-12-31', '2027-01-02', '2027-01-03'], holiday), '');
  assert.match(checks.coalWarning(['2026-12-31', '2027-01-01', '2027-01-02'], holiday), /없는 날이 있습니다\(1\/3\)/);
  assert.match(checks.folderWarning('2026년 12월', '2027-01-04'), /2026년 12월입니다\(회의일은 2027년 1월 4일\)/);
  for (const [folder, date] of [['2027년 1월', '2027-01-04'], ['저장 위치 미설정 · 기본 다운로드', '2027-01-04'], ['오전회의', '2027-01-04'], ['2026년 12월', '']]) assert.equal(checks.folderWarning(folder, date), '');
  assert.match(checks.autoDateWarning('2026-12-22', '2026-12-23'), /12\/22/);
  assert.equal(checks.autoDateWarning('2026-12-23', '2026-12-23'), '');
});

const unit = (fbheLeft, fbheRight, A, B, C, D) => ({ fbheLeft, fbheRight, wallScrew: { A, B, C, D } });
test('온도: 여섯 값이 모두 D/S와 같은 호기만 고르고, 하나라도 다르거나 비면 고르지 않는다', () => {
  const day = { unitOne: unit(225, 209, 91, 99, 119, 95), unitTwo: unit(119, 176, 102, 106, 115, 104) };
  assert.deepEqual(checks.sameAsDay({ unitOne: unit(228, 215, 98, 101, 117, 103), unitTwo: unit(119, 176, 102, 106, 115, 104) }, day), ['2호기']);
  assert.deepEqual(checks.sameAsDay({ unitOne: day.unitOne, unitTwo: unit(119, 176, 102, 106, 115, 105) }, day), ['1호기']);
  assert.deepEqual(checks.sameAsDay({ unitOne: unit(null, 209, 91, 99, 119, 95), unitTwo: null }, { unitOne: unit(null, 209, 91, 99, 119, 95), unitTwo: null }), []);
});

test('통째로 빈 카드만 누락으로 넣고, 0은 값으로 본다', () => {
  assert.deepEqual(checks.blankCards({}).map(item => item.label), ['수처리', 'Gear / Pinion', '1·2호기 온도', '운탄일지 (유연탄·Bio·Ash 수치)']);
  assert.deepEqual(checks.blankCards({ water: { rawWaterInflow: 0 }, gear: { pinion: 1.05 }, boiler: { unitTwo: { wallScrew: { C: 112 } } }, coalLog: true }), []);
  assert.deepEqual(checks.blankCards({ water: { rawWaterInflow: '' }, gear: { gearWheel: 1 }, boiler: { unitOne: { fbheLeft: 1 } }, coalLog: true }).map(item => item.key), ['water-card']);
});

/* ── 새해 운탄일지 ─────────────────────────────── */
function coalDates({ weekend = null, work = '', now = '2027-01-04T04:30:00+09:00' } = {}) {
  const context = vm.createContext({ console, state: {}, Date: class extends Date { constructor(...values) { super(...(values.length ? values : [now])); } } });
  context.window = { getEfficiencyMorningMeetingWeekendMode: () => weekend, getEfficiencyMorningMeetingWorkDate: () => work };
  context.getState = () => context.state;
  context.normalizeText = value => String(value ?? '').trim();
  vm.runInContext(['normalizeCoalLogWorkDate', 'getCoalLogFileNameFallbackYear', 'normalizeCoalLogFileNameWorkDate', 'getCoalLogReferenceDate'].map(name => fn(name)).join('\n'), context);
  return name => context.normalizeCoalLogFileNameWorkDate(name);
}

test('연도 없는 운탄일지 이름: 새해에 12/31 일지를 지난해로 읽는다', () => {
  const holiday = coalDates({ weekend: { enabled: true, startDate: '2026-12-31', endDate: '2027-01-03' } });
  assert.deepEqual(['업무일지 12.31.xlsx', '업무일지 01.01.xlsx', '업무일지 1.3.xlsx', '업무일지_2026.12.31.xlsx'].map(holiday), ['2026-12-31', '2027-01-01', '2027-01-03', '2026-12-31']);
  const weekday = coalDates({ work: '2027-01-05' });
  assert.deepEqual(['업무일지 01.05.xlsx', '업무일지 12.31.xlsx', '메모.xlsx'].map(weekday), ['2027-01-05', '2026-12-31', '']);
  assert.equal(coalDates({ work: '2026-12-31', now: '2027-01-01T01:00:00+09:00' })('업무일지 12.31.xlsx'), '2026-12-31');
  assert.equal(coalDates({ work: '2026-12-31', now: '2026-12-31T23:00:00+09:00' })('업무일지 01.01.xlsx'), '2027-01-01');
});

/* ── 폴더에서 고르기 ───────────────────────────── */
function folderPick({ names, weekend = null, work = '2026-12-23', attached = {} }) {
  const entries = names.map(([name, lastModified]) => ({ kind: 'file', name, getFile: async () => ({ name, lastModified }) }));
  const handle = { async *values() { yield { kind: 'directory', name: '지난달' }; yield* entries; } };
  const byName = coalDates({ weekend, work, now: '2026-12-24T01:05:00+09:00' });
  const context = vm.createContext({ console, handles: new Map([['template', {}], ['coal', handle]]), FILE_TYPES: [{ key: 'template' }, { key: 'coal' }],
    latestXlsx: async () => (await Promise.all(entries.map(entry => entry.getFile()))).sort((a, b) => b.lastModified - a.lastModified)[0] });
  context.window = { efficiencyMorningMeetingUploadState: attached, getEfficiencyMorningMeetingWeekendMode: () => weekend, getEfficiencyMorningMeetingWorkDate: () => work, getEfficiencyMorningMeetingCoalLogFileDate: byName };
  vm.runInContext(['missingFolderTypes', 'neededCoalDates', 'coalFiles'].map(name => fn(name)).join('\n'), context);
  return { files: async () => Array.from(await context.coalFiles(handle), file => file.name), missing: () => Array.from(context.missingFolderTypes(), type => type.key) };
}

test('폴더의 운탄일지: 필요한 날짜의 일지를 고르고, 없을 때만 가장 최근 것을 쓴다', async () => {
  const names = [['업무일지 12.22.xlsx', 1], ['업무일지 12.23.xlsx', 2], ['업무일지 12.23 수정.xlsx', 3], ['업무일지 12.24.xlsx', 9], ['~$업무일지 12.23.xlsx', 10], ['업무일지 12.23.pdf', 11]];
  assert.deepEqual(await folderPick({ names }).files(), ['업무일지 12.23 수정.xlsx']);
  assert.deepEqual(await folderPick({ names: names.slice(0, 1) }).files(), ['업무일지 12.22.xlsx']);
  assert.deepEqual(await folderPick({ names: [] }).files(), []);
  const weekend = { enabled: true, startDate: '2026-12-22', endDate: '2026-12-24' };
  assert.deepEqual(await folderPick({ names, weekend, work: '2026-12-24' }).files(), ['업무일지 12.22.xlsx', '업무일지 12.23 수정.xlsx', '업무일지 12.24.xlsx']);
});

test('폴더에서는 아직 붙지 않은 자료만 채운다', () => {
  assert.deepEqual(folderPick({ names: [], attached: { files: { safety: {} } } }).missing(), ['template', 'coal']);
  assert.deepEqual(folderPick({ names: [], attached: { templateFile: {}, coalLogFiles: [] } }).missing(), ['coal']);
  assert.deepEqual(folderPick({ names: [], attached: { templateFile: {}, coalLogFiles: [{}] } }).missing(), []);
});

/* ── 최신 온도 ─────────────────────────────────── */
function boilerCache(saved, current) {
  const store = new Map([['gsShiftLog.morningMeetingAutoDataCache.v1', JSON.stringify({ boiler: { '2026-12-23': saved } })]]);
  const window = { efficiencyMorningMeetingUploadState: { boilerTemperatures: current } };
  const context = vm.createContext({ console: { log() {}, warn() {} }, window, document: { addEventListener() {} }, setTimeout() {},
    localStorage: { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) } });
  vm.runInContext(between('(function initializeMorningMeetingBoilerTemperatureCache() {', '/* =========================================================\n  업무일지 첨부파일 편집창 통합 관리 최종본'), context);
  return { restore: () => window.restoreEfficiencyMorningMeetingBoilerCache('2026-12-23'), now: () => window.efficiencyMorningMeetingUploadState.boilerTemperatures };
}
const temperatures = (left, extra = {}) => ({ reportDate: '2026-12-23', unitOne: unit(228, 215, 98, 101, 117, 103), unitTwo: unit(left, 191, 101, 102, 112, 105), complete: true, ...extra });

test('온도: 일지에서 막 읽은 값은 저장해 둔 옛 값으로 되돌아가지 않는다', () => {
  const fresh = boilerCache(temperatures(119), temperatures(188, { extractedAt: '2026-12-24T04:30:00Z' }));
  assert.equal(fresh.restore(), true);
  assert.equal(fresh.now().unitTwo.fbheLeft, 188);
});

test('온도: 직접 고친 값은 되살리고, 일지에서 다 읽지 못했거나 다른 날짜면 저장한 값을 쓴다', () => {
  const edited = boilerCache(temperatures(199, { userEdited: true, extractedAt: 'x' }), temperatures(188, { extractedAt: '2026-12-24T04:30:00Z' }));
  edited.restore(); assert.equal(edited.now().unitTwo.fbheLeft, 199);
  assert.equal(edited.now().extractedAt, undefined, '되살린 값은 막 읽은 값이 아니다');
  for (const current of [undefined, temperatures(null, { extractedAt: 'x', complete: false }), temperatures(188, { extractedAt: 'x', reportDate: '2026-12-22' }), temperatures(188)]) {
    const cache = boilerCache(temperatures(119), current);
    cache.restore(); assert.equal(cache.now().unitTwo.fbheLeft, 119);
  }
});

test('온도: 서버에 저장한 값을 늦게 받아도 그사이 일지에서 읽은 값을 덮지 않는다', async () => {
  async function run(savedExtra, readDuringWait) {
    let answer; const state = {};
    const window = { efficiencyMorningMeetingUploadState: state, document: null, setTimeout() {}, clearTimeout() {}, addEventListener() {},
      morningMeetingQuerySources: { targetDate: () => '2026-12-23' }, localStorage: { getItem: () => null, setItem() {} },
      fetch: () => new Promise(resolve => { answer = values => resolve({ ok: true, status: 200, text: async () => JSON.stringify({ ok: true, item: { values } }) }); }) };
    window.document = { readyState: 'complete', getElementById: id => id === 'efficiencyMorningMeetingWaterPanel' ? { dataset: {} } : null, addEventListener() {} };
    const context = vm.createContext({ window, console: { log() {}, warn() {} }, MutationObserver: class { observe() {} } });
    vm.runInContext(read('maintenance/morning-meeting-boiler-d1-snapshot-v3.js'), context);
    if (readDuringWait) { state.shiftPart = { reportDate: '2026-12-23' }; state.boilerTemperatures = temperatures(188, { extractedAt: 'x' }); }
    answer(temperatures(119, savedExtra)); await new Promise(resolve => setImmediate(resolve));
    return state.boilerTemperatures.unitTwo.fbheLeft;
  }
  assert.equal(await run({}, true), 188);
  assert.equal(await run({ userEdited: true }, true), 119);
  assert.equal(await run({}, false), 119);
});

/* ── 첨부 비우기 · 자료삭제 ────────────────────── */
test('맨 아래 단추는 붙인 파일만 비우고, 자동 수치를 지우는 [자료삭제]는 하나뿐이다', () => {
  const html = read('index.html');
  const footer = html.slice(html.indexOf('<footer class="efficiency-morning-meeting-actions">'), html.indexOf('</footer>', html.indexOf('<footer class="efficiency-morning-meeting-actions">')));
  assert.match(footer, /id="clearEfficiencyMorningMeetingAttachmentsButton"[\s\S]*?disabled[\s\S]*?첨부 비우기/);
  assert.match(footer, /id="resetEfficiencyMorningMeetingButton"\s+style="display: none !important"\s+hidden/);
  assert.equal(html.match(/id="clearEfficiencyMorningMeetingAttachmentsButton"/g).length, 1);
  assert.equal(script.match(/document\.addEventListener\(\s*"efficiencyMorningMeetingClearAttachments"/g).length, 4, '팀 자료 · 일일발전현황 · 운탄일지 · 폴더 단추');
});

test('자료삭제한 날짜의 증기 카드에 지우기 전 값을 다시 그리지 않는다', () => {
  assert.match(read('maintenance/morning-meeting-card-overrides-v1.js'), /cardKey === "steam" && !deleted\(date\)/);
});

test('다시 읽어야 하는 파일은 모두 새 버전으로 부른다', () => {
  const html = read('index.html');
  for (const name of ['script.js', 'morning-meeting-steam-ois-probe-v1.js', 'morning-meeting-query-sources.js', 'morning-meeting-permanent-purge-v1.js',
    'morning-meeting-final-excel-open-folder.js', 'morning-meeting-card-overrides-v1.js', 'morning-meeting-boiler-d1-snapshot-v3.js']) {
    assert.match(html, new RegExp(`src="[^"]*${name.replaceAll('.', '\\.')}\\?[^"]*&amp;meetingCheck=20261229-v1"`), name);
  }
  assert.match(html, /src="\/maintenance\/morning-meeting-checks-v1\.js\?v=20261229-v1" defer/);
});

test('연도 없는 팀 시트 이름: 기준일과 가장 가까운 해로 읽는다', () => {
  const read = work => { const context = vm.createContext({ window: { getEfficiencyMorningMeetingWorkDate: () => work } }); vm.runInContext(fn('normalizeMorningMeetingAnalysisDate'), context); return value => context.normalizeMorningMeetingAnalysisDate(value); };
  assert.deepEqual(['12.31', '1231', '12월 31일', '01.03', '2026.12.31', '26.12.31', '점검표'].map(read('2027-01-03')), ['2026-12-31', '2026-12-31', '2026-12-31', '2027-01-03', '2026-12-31', '2026-12-31', '']);
  assert.deepEqual(['12.31', '01.01', '08.07'].map(read('2026-12-31')), ['2026-12-31', '2027-01-01', '2026-08-07']);
  assert.deepEqual(['08.07', '02.29'].map(read('2026-08-07')), ['2026-08-07', '']);
  assert.equal(read('')('12.31'), '');
});

/* ── 주말·연휴 ─────────────────────────────────── */
function weekend(workDate, saved = {}) {
  const input = () => ({ value: '', dispatchEvent() {} });
  const elements = { startDate: input(), endDate: input(), status: { textContent: '', classList: { toggle(name, on) { elements.check = on; } } } };
  const state = { weekendMode: { enabled: false, startDate: '', endDate: '', ...saved } };
  const context = vm.createContext({ window: { getEfficiencyMorningMeetingWorkDate: () => workDate }, Event: class {}, getElements: () => elements, getState: () => state, normalizeDate: value => /^\d{4}-\d{2}-\d{2}$/.test(value || '') ? value : '' });
  vm.runInContext(between('  const FIXED_HOLIDAYS =', '  function isRestDay(') + ['isRestDay', 'weekendForgotten', 'renderStatusText', 'fillWeekendDates'].map(name => fn(name)).join('\n'), context);
  return { fill: () => context.fillWeekendDates() ? `${elements.startDate.value}~${elements.endDate.value}` : '', status: () => { context.renderStatusText(); return [elements.status.textContent, elements.check]; } };
}

test('주말을 켜면 쉬기 전 근무일부터 어제까지 채우고, 어제가 근무일이면 비워 둔다', () => {
  assert.equal(weekend('2026-12-27').fill(), '2026-12-24~2026-12-27');   // 성탄절 연휴
  assert.equal(weekend('2026-12-20').fill(), '2026-12-18~2026-12-20');
  assert.equal(weekend('2027-01-03').fill(), '2026-12-31~2027-01-03');
  assert.equal(weekend('2026-12-25').fill(), '2026-12-24~2026-12-25');
  assert.equal(weekend('2026-12-28').fill(), '');
  assert.equal(weekend('').fill(), '');
});

test('쉬는 날 뒤인데 주말을 켜지 않았으면 알려 준다', () => {
  assert.deepEqual(weekend('2026-12-27').status(), ['쉬는 날 뒤에는 켜세요', true]);
  assert.deepEqual(weekend('2026-12-27', { enabled: true }).status(), ['주말 취합', false]);
  assert.deepEqual(weekend('2026-12-28').status(), ['평일 취합', false]);
});
