import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { __armRollBoxLogsTest as armApi } from '../functions/api/arm-roll-box-logs.js';

// ARM_ROLL_COMPACT_V1 (2026-12-29): ARM ROLL · SCRAP BOX 한 화면, 하루 값 = N/S, 교체 주기는 앞 일지까지
const root = new URL('../', import.meta.url);
const read = path => fs.readFileSync(new URL(path, root), 'utf8');
const context = { window: {} };
vm.createContext(context);
vm.runInContext(read('maintenance/arm-roll-box-replacement-v1.js'), context);
vm.runInContext(read('maintenance/arm-roll-compact-v1.js'), context);
const compact = context.window.GSArmRollCompactV1;

const log = (date, shift, role, operationStatus, note = '', updatedAt = `${date}T${shift === 'NS' ? '22' : '10'}:00:00Z`) =>
  ({ id: `${date}-${shift}-${role}`, date, shift, role, operationStatus, note, updatedAt, source: 'shared-d1' });
const analyze = (logs, startDate, endDate) => JSON.parse(JSON.stringify(compact.analyze(logs, { startDate, endDate }), (key, value) => Object.prototype.toString.call(value) === '[object Map]' ? Object.fromEntries(value) : value));
const series = (model, key) => model.series.find(item => item.key === key);

test('API는 BO1·BO2 일지에서 BOX 이름이 든 줄만 보낸다', () => {
  const row = {
    id: 'x', work_date: '2026-12-21', shift: 'NS', role: 'BO1', author: '한동혁', updated_at: '2026-12-22T02:28:39Z',
    log_json: JSON.stringify({
      operationStatus: '1. 주요 개소 Temp 측정\n ① FBHE 격벽 Temp L : 228℃\n② Arm Roll Box LV 0% (12/22 교체)\n③ Scrap Box LV 70%',
      operationItems: [{ name: '설비 7', content: 'Arm Roll Box LV 0% (12/22 교체)' }],
      entries: [{ content: 'Arm Roll Box 교체완료\nSoot Blower 점검' }, { text: 'Scrap Box 명일 배차 예정' }],
      handoverEntries: ['Arm Roll Box 교체완료'],
      note: 'Bed Ash Cooler 정상'
    })
  };
  const result = armApi.compactShiftLog(row);
  assert.equal(result.date, '2026-12-21');
  assert.equal(result.shift, 'NS');
  assert.equal(result.operationStatus, '② Arm Roll Box LV 0% (12/22 교체)\n③ Scrap Box LV 70%\n설비 7 : Arm Roll Box LV 0% (12/22 교체)');
  assert.equal(result.note, 'Arm Roll Box 교체완료\nScrap Box 명일 배차 예정', '같은 줄은 한 번만');
  assert.equal(armApi.compactShiftLog({ ...row, log_json: JSON.stringify({ operationStatus: 'CO2 Tank Level : 37%' }) }), null, 'BOX 줄이 없으면 보내지 않는다');
  assert.equal(armApi.compactShiftLog({ ...row, log_json: '{깨진' }), null);

  const legacy = armApi.compactLegacyLog({ id: 7, work_date: '2026-07-10', shift: 'DS', role: 'BO2', operation_status: '3. Bed Ash\n ② Arm Roll Box Level : 5%', entries_json: JSON.stringify([{ index: 1, content: 'SDA Ash 톤백 배출' }]) });
  assert.deepEqual([legacy.id, legacy.source, legacy.operationStatus, legacy.note], ['legacy-7', 'legacy', '② Arm Roll Box Level : 5%', '']);
  assert.equal(armApi.normalizeShift('NIGHT'), 'NS');
  assert.equal(armApi.isIsoDate('2026-02-30'), false);
  assert.equal(armApi.dayCount('2026-12-01', '2026-12-29'), 29);
});

test('하루 값은 N/S이고, 나중에 고친 D/S가 덮지 않는다', () => {
  const model = analyze([
    log('2026-12-22', 'DS', 'BO2', '② Arm Roll Box Level : 35%', '', '2026-12-23T09:00:00Z'),
    log('2026-12-22', 'NS', 'BO2', '② Arm Roll Box Level : 40%', '', '2026-12-22T21:00:00Z'),
    log('2026-12-23', 'DS', 'BO2', '② Arm Roll Box Level : 45%'),
    log('2026-12-23', 'NS', 'BO2', '② Arm Roll Box Level : 45%')
  ], '2026-12-22', '2026-12-23');
  const rows = series(model, 'unit2-armRoll').rows;
  assert.equal(rows['2026-12-22'].value, 40);
  assert.equal(rows['2026-12-23'].change, 5);
  assert.equal(series(model, 'unit2-armRoll').current.level, 45);
});

test('N/S의 "(다음 날 교체)" 값은 다음 날로 옮기고, 그 전날은 교체 직전 값이 남는다', () => {
  const model = analyze([
    log('2026-12-27', 'DS', 'BO2', '② Arm Roll Box Level : 80% (12/17 교체)', 'Arm Roll Box 배차 요청 완료(차주 월요일 교체 예정)'),
    log('2026-12-27', 'NS', 'BO2', '② Arm Roll Box Level : 0% (12/28 교체)', 'Arm Roll Box 교체'),
    log('2026-12-28', 'DS', 'BO2', '② Arm Roll Box Level : 5% (12/28 교체)'),
    log('2026-12-28', 'NS', 'BO2', '② Arm Roll Box Level : 7% (12/28 교체)')
  ], '2026-12-27', '2026-12-28');
  const arm = series(model, 'unit2-armRoll');
  assert.equal(arm.rows['2026-12-27'].value, 80);
  assert.equal(arm.rows['2026-12-28'].value, 7);
  assert.equal(arm.rows['2026-12-28'].event.preLevel, 80);
  assert.match(arm.rows['2026-12-28'].shifts, /^12\/27 N\/S 0%/);
  assert.equal(arm.current.since, 0);
  assert.equal(arm.current.request, null, '교체 전 배차 요청은 카드에 남기지 않는다');
});

test('교체 주기는 조회 기간 앞의 교체일부터 세고, 같은 값이 이어진 날은 증가로 보지 않는다', () => {
  const logs = [
    log('2026-11-25', 'DS', 'BO1', '③ Scrap Box LV 70%'),
    log('2026-11-26', 'DS', 'BO1', '③ Scrap Box LV 0%', 'Scrap Box 교체 실시'),
    log('2026-12-20', 'NS', 'BO1', '③ Scrap Box LV 65%'),
    log('2026-12-21', 'DS', 'BO1', '③ Scrap Box LV 70%'),
    log('2026-12-21', 'NS', 'BO1', '③ Scrap Box LV 70%'),
    log('2026-12-22', 'DS', 'BO1', '③ Scrap Box LV 0%', '11:20 Scrap Box 교체 실시'),
    log('2026-12-25', 'NS', 'BO1', '③ Scrap Box LV 10%'),
    log('2026-12-28', 'NS', 'BO1', '③ Scrap Box LV 25%')
  ];
  const model = analyze(logs, '2026-12-21', '2026-12-28');
  const scrap = series(model, 'unit1-scrap');
  assert.equal(scrap.rows['2026-12-21'].change, 5);
  assert.deepEqual(scrap.events.map(event => [event.date, event.previousDate, event.usageDays, event.preLevel, event.average]),
    [['2026-11-26', '', null, 70, null], ['2026-12-22', '2026-11-26', 26, 70, 2.7]]);
  assert.equal(scrap.events[1].note, '11:20 Scrap Box 교체 실시');
  assert.equal(scrap.rows['2026-12-25'].gap, 3);
  // 교체 뒤 6일 동안 25%p → 하루 4.2%p, 50%까지 6일
  assert.deepEqual([scrap.current.since, scrap.current.rate, scrap.current.rateBasis, scrap.current.forecast], [6, 4.2, 'cycle', { goal: 50, date: '2027-01-03' }]);
  const flat = analyze([log('2026-12-24', 'NS', 'BO1', '② Arm Roll Box LV 5%'), log('2026-12-25', 'NS', 'BO1', '② Arm Roll Box LV 5%')], '2026-12-24', '2026-12-25');
  assert.equal(series(flat, 'unit1-armRoll').rows['2026-12-25'].change, 0);
});

test('교체 당일에는 지난 주기 평균으로 예상하고, 같은 날 N/S에 비운 교체도 그날로 본다', () => {
  const model = analyze([
    log('2026-12-09', 'NS', 'BO2', '② Arm Roll Box Level : 0% (12/9 교체)'),
    log('2026-12-16', 'NS', 'BO2', '② Arm Roll Box Level : 60%'),
    log('2026-12-17', 'DS', 'BO2', '② Arm Roll Box Level : 60%'),
    log('2026-12-17', 'NS', 'BO2', '② Arm Roll Box Level : 0%', 'Bed Ash Arm Roll Box 교체 실시')
  ], '2026-12-15', '2026-12-17');
  const arm = series(model, 'unit2-armRoll');
  assert.equal(arm.rows['2026-12-17'].value, 0);
  assert.equal(arm.rows['2026-12-17'].event.preLevel, 60);
  assert.equal(arm.events.at(-1).average, 7.5);
  assert.deepEqual([arm.current.since, arm.current.rateBasis, arm.current.rate, arm.current.forecast], [0, 'previous', 7.5, { goal: 50, date: '2026-12-24' }]);
});

test('기록이 없는 BOX도 카드에 남고, 70% 이상은 교체 필요로 본다', () => {
  const model = analyze([log('2026-12-26', 'NS', 'BO2', '② Arm Roll Box Level : 75%')], '2026-12-20', '2026-12-26');
  assert.deepEqual(model.series.map(item => [item.key, item.empty]), [
    ['unit1-armRoll', true], ['unit1-scrap', true], ['unit2-armRoll', false], ['unit2-scrap', true]
  ]);
  assert.equal(series(model, 'unit2-armRoll').current.state, 'alarm');
  assert.equal(series(model, 'unit2-armRoll').current.forecast, null);
  assert.deepEqual(model.recordDates, ['2026-12-26']);
});

test('조회 기간 앞의 마지막 기록은 날짜를 밝혀 카드에 보인다', () => {
  const model = analyze([log('2026-12-10', 'NS', 'BO1', '③ Scrap Box LV 40%')], '2026-12-20', '2026-12-26');
  const scrap = series(model, 'unit1-scrap');
  assert.equal(scrap.empty, false);
  assert.equal(scrap.current.stale, true);
  assert.deepEqual(Object.keys(scrap.rows), []);
});

test('요청·예정 문장과 교체 완료 문장을 가른다', () => {
  const { isConfirmedReplacement, isRequest } = compact._test;
  assert.equal(isConfirmedReplacement('Bed Ash Arm Roll Box 교체 요청 완료'), false);
  assert.equal(isConfirmedReplacement('Scrap Box 교체 실시'), true);
  assert.equal(isRequest('Bed Ash Arm Roll Box 교체 요청 완료'), true);
  assert.equal(isRequest('Scrap Box 명일 배차 예정'), true);
  assert.equal(isRequest('Arm Roll Box 교체완료'), false);
});

test('화면에 붙는다: index.html, 가벼운 조회 API, 하루 값 규칙을 PC 메인 알림도 같이 쓴다', () => {
  const html = read('index.html');
  assert.match(html, /\/maintenance\/arm-roll-box-replacement-v1\.js\?v=20261225-v1" defer><\/script>\n<!-- ARM_ROLL_COMPACT_V1 -->\n<link rel="stylesheet" href="\/maintenance\/arm-roll-compact-v1\.css\?v=20261229-v1">\n<script src="\/maintenance\/arm-roll-compact-v1\.js\?v=20261229-v1" defer><\/script>/);
  assert.match(html, /script\.js\?v=[^"]*armChart=20261225-v1&amp;armCompact=20261229-v1/, 'script.js도 새로 받게');
  const source = read('maintenance/arm-roll-compact-v1.js');
  assert.match(source, /const API_URL = '\/api\/arm-roll-box-logs';/);
  assert.match(source, /shared\.findEvents\(\{ timeline, textEvents, series:/);
  const script = read('script.js');
  assert.match(script, /ARM_ROLL_COMPACT_V1: 하루 값은 그날 마지막 근무\(N\/S\)다\./);
  assert.match(script, /shiftOrder\(record\.shift\) >\s+shiftOrder\(current\.shift\)/);
  const css = read('maintenance/arm-roll-compact-v1.css');
  assert.match(css, /\.arm-roll-box-sync-button \{ display: none !important; \}/, '같은 일을 하던 버튼은 하나만');
  assert.match(css, /\.arc-cards \{ display: grid; grid-template-columns: repeat\(4, minmax\(0, 1fr\)\);/);
});
