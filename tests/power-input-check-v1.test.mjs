import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import vm from 'node:vm';

// POWER_INPUT_CHECK_V1 · POWER_UNIT_CHECK_V1 · FINAL_WEATHER_MISSING_V1 · FINAL_SMP_MISSING_V1 (2026-12-25) · FINAL_LIMESTONE_MISSING_V1 (2026-12-29)
const root = new URL('../', import.meta.url);
const read = path => fs.readFileSync(new URL(path, root), 'utf8');
const { powerWarning } = createRequire(import.meta.url)('../maintenance/to-night-power.js');
const power = (generatorEcmsGen1, epowerTransmission) => powerWarning({ generatorEcmsGen1, epowerTransmission });

test('평소 비율(74~88%)과 빈칸은 묻지 않고, 자릿수가 이상한 날만 알린다', () => {
  assert.equal(power(4057585.5, 3543400), '');
  assert.equal(power(1510535, 1121960), '', '한 호기 운전');
  assert.equal(power(4057585.5, null), '');
  assert.equal(power(0, 0), '');
  assert.match(power(1616482, 346697), /21\.4%/);
  assert.match(power(40592584, 3547600), /8\.7%/);
  assert.match(power(1000000, 1200000), /120%/);
  assert.match(power(4061.3, 3545.4), /MWh로 적지 않았는지/);
});

test('전력 카드에 MWh로 적은 값은 물어본 뒤 1,000배로 저장한다', async () => {
  const source = read('maintenance/morning-meeting-card-overrides-v1.js');
  const start = source.indexOf('async function convertMwhInput('), end = source.indexOf('async function commitEdit(', start);
  const asked = [];
  const make = answer => vm.runInNewContext(`(${source.slice(start, end).trim()})`, {
    Math, CARDS: { power: { fields: [['generatorEcmsGen1', '', '발전량'], ['ismartReception', '', '수전량'], ['epowerTransmission', '', '송전량']] } },
    root: { showCompactConfirm: async options => { asked.push(options.message); return answer; } } });
  const values = { generatorEcmsGen1: 4061.3, ismartReception: 0.4, epowerTransmission: 3545.4, solarDailyGeneration: 157.7 };
  const converted = { ...values };
  await make(true)(converted);
  assert.deepEqual(converted, { generatorEcmsGen1: 4061300, ismartReception: 400, epowerTransmission: 3545400, solarDailyGeneration: 157.7 });
  assert.match(asked[0], /발전량 4,061\.3 → 4,061,300 kWh/);
  const kept = { ...values };
  await make(false)(kept);
  assert.deepEqual(kept, values, '[그대로 저장]이면 바꾸지 않는다');
  const normal = { epowerTransmission: 1214360 };
  await make(true)(normal);
  assert.equal(asked.length, 2, 'kWh로 적은 값은 묻지 않는다');
  assert.equal(normal.epowerTransmission, 1214360);
});

/* script.js에서 최종 엑셀의 누락 안내를 만드는 부분만 돌린다. */
const script = read('script.js');
const part = (from, to) => { const start = script.indexOf(from), end = script.indexOf(to, start); assert.ok(start >= 0 && end > start, from); return script.slice(start, end); };
const DATES = `${part('function parseMorningMeetingReportDate(', 'function formatMorningMeetingShortDate(')}`;
const prices = (...dates) => Object.fromEntries(dates.map(date => [date, { sourceDate: date, maximum: 113.4, minimum: 95.12, weightedAverage: 104.49 }]));
function missingItems(state, extra = {}) {
  const block = part('const finalWorkbookMissingItemsV9 =', 'COFIRING_CLOSED_RECEIPT_CHECK_V1');
  return vm.runInNewContext(`(() => { ${DATES} ${block.slice(0, block.lastIndexOf('/* ====='))}; return { items: finalWorkbookMissingItemsV9.map(item => item.label), warning: finalPowerWarningV1 }; })()`, {
    state, dailyData: { generatorEcmsGen1: 1616482, epowerTransmission: 346697 }, suppressAutomaticWorkbookValues: false,
    scheduleDate: new Date('2026-12-25T00:00:00Z'), finalWorkbookCurrentValueCollectorV9: {},
    finalWorkbookCurrentValueBundleV9: { missing: Object.freeze([{ key: 'steamSales', label: '증기 판매량' }]) },
    isWeekendMode: false, weekendStartDateText: '', weekendEndDateText: '', waterTreatmentForWorkbook: null,
    limestoneValuesForWorkbook: { date: '2026-12-24', unitOneUsage: 21.92, unitTwoUsage: 37.66 }, document: { getElementById: () => null },
    window: { toNightPower: { inputWarning: powerWarning } }, ...extra });
}
const weather = { morningWeatherDate: '2026-12-25', morningWeather: { sourceDate: '2026-12-25', condition: '맑음', temperature: -5, minimumTemperature: -9, maximumTemperature: 0 } };

test('최종 엑셀: 날씨가 비면 누락 안내에 넣는다', () => {
  const run = state => missingItems({ smpPriceByDate: prices('2026-12-25'), ...state });
  const missing = run({ morningWeather: null });
  assert.deepEqual([...missing.items], ['증기 판매량', '신북 날씨 (12/25)']);
  assert.match(missing.warning, /21\.4%/);
  assert.deepEqual([...run(weather).items], ['증기 판매량'], '0℃도 있는 값이다');
  assert.equal(run({ ...weather, morningWeather: { ...weather.morningWeather, temperature: null } }).items.length, 2);
  assert.equal(run({ ...weather, morningWeatherDate: '2026-12-24' }).items.length, 2);
});

test('최종 엑셀: 원수 유입이 0이면 날짜와 함께 누락 안내에 넣는다', () => {
  const run = water => [...missingItems({ ...weather, smpPriceByDate: prices('2026-12-25') }, { waterTreatmentForWorkbook: water }).items].slice(1);
  assert.deepEqual(run({ sourceDate: '2026-12-24', rawWaterInflow: 0 }), ['원수 유입·순수 사용 (12/24) · OIS에 올라오기 전에 조회해 0입니다. 밤 12시 45분 뒤 수처리 [개별조회]를 다시 눌러 주세요']);
  assert.deepEqual(run({ rawWaterInflow: '0' }), ['원수 유입·순수 사용 · OIS에 올라오기 전에 조회해 0입니다. 밤 12시 45분 뒤 수처리 [개별조회]를 다시 눌러 주세요'], '날짜를 모르면 날짜만 뺀다');
  for (const water of [null, undefined, {}, { rawWaterInflow: null }, { rawWaterInflow: '' }, { rawWaterInflow: '-' }, { rawWaterInflow: 5910 }, { rawWaterInflow: '5,910' }]) assert.deepEqual(run(water), [], JSON.stringify(water));
});

test('최종 엑셀: 석회석 사용량이 없으면 말없이 빈칸으로 내보내지 않고 누락 안내에 넣는다', () => {
  const run = extra => [...missingItems({ ...weather, smpPriceByDate: prices('2026-12-25') }, extra).items].slice(1);
  const shown = value => ({ getElementById: id => id === 'limestoneUsageDate' ? { value } : null });
  assert.deepEqual(run({}), [], '사용량이 있으면 묻지 않는다');
  assert.deepEqual(run({ limestoneValuesForWorkbook: { unitOneUsage: 0, unitTwoUsage: 0 } }), [], '0톤도 있는 값이다');
  assert.deepEqual(run({ limestoneValuesForWorkbook: null, document: shown('2026-12-24') }), ['석회석 사용량 (12/24)']);
  assert.deepEqual(run({ limestoneValuesForWorkbook: null, document: shown('') }), ['석회석 사용량'], '날짜를 모르면 날짜만 뺀다');
  assert.deepEqual(run({ limestoneValuesForWorkbook: null, suppressAutomaticWorkbookValues: true }), [], '선택일 초기화로 비운 때는 묻지 않는다');
});

test('최종 엑셀: 전력단가가 비면 어느 날짜인지 누락 안내에 넣는다', () => {
  const run = (state, extra) => [...missingItems({ ...weather, ...state }, extra).items].slice(1);
  assert.deepEqual(run({}), ['전력단가 (12/25)']);
  assert.deepEqual(run({ smpPriceByDate: prices('2026-12-24') }), ['전력단가 (12/25)'], '전날 값은 회의일 값이 아니다');
  assert.deepEqual(run({ smpPriceByDate: prices('2026-12-25') }), []);
  assert.deepEqual(run({ smpPriceByDate: { '2026-12-25': { maximum: 113.4, minimum: 0, weightedAverage: 104.49 } } }), [], '0원도 있는 값이다. 저장해 둔 값은 날짜 없이 숫자만 온다');
  assert.deepEqual(run({ smpPriceByDate: { '2026-12-25': { maximum: 113.4, minimum: null, weightedAverage: 104.49 } } }), ['전력단가 (12/25)']);
  assert.deepEqual(run({ smpPriceByDate: prices('2026-12-25'), smpPriceStatusByDate: { '2026-12-25': 'loading' } }), ['전력단가 (12/25)'], '아직 받는 중');
  assert.deepEqual(run({ smpPriceByDate: prices('2026-12-25'), smpPriceStatusByDate: { '2026-12-25': 'complete' } }), []);
  // 12/24~12/27 연휴 뒤 월요일 회의
  const holiday = { isWeekendMode: true, weekendStartDateText: '2026-12-24', weekendEndDateText: '2026-12-27', scheduleDate: new Date('2026-12-28T00:00:00Z') };
  const sunny = { morningWeatherDate: '2026-12-28', morningWeather: { ...weather.morningWeather, sourceDate: '2026-12-28' } };
  assert.deepEqual(run({ ...sunny, smpPriceByDate: prices('2026-12-26', '2026-12-28') }, holiday), ['전력단가 (12/25, 12/27)']);
  assert.deepEqual(run({ ...sunny, smpPriceByDate: prices('2026-12-25', '2026-12-26', '2026-12-27', '2026-12-28') }, holiday), []);
});

test('전력단가 누락 안내는 엑셀에 빈칸으로 나가는 때와 똑같다', () => {
  // 엑셀에 쓰는 코드(getSmpItem)를 그대로 돌려 한 가지씩 비교한다.
  const writer = part('function applyMorningMeetingPreviewAutoValues(', '  let smpAppliedCount =');
  const written = state => vm.runInNewContext(`(() => { ${writer} return getSmpItem('2026-12-25'); } return applyMorningMeetingPreviewAutoValues({}, { state, scheduleDate: new Date('2026-12-25T00:00:00Z') }); })()`, { state, meetingDate: '' });
  const good = prices('2026-12-25')['2026-12-25'];
  const cases = [undefined, {}, good, { ...good, sourceDate: '2026-12-24' }, { ...good, sourceDate: '', targetDate: '2026-12-25' }, { ...good, sourceDate: '12월 25일' },
    { ...good, maximum: '1,113.40' }, { ...good, maximum: '-' }, { ...good, minimum: 0 }, { ...good, weightedAverage: '' }];
  let blank = 0;
  for (const item of cases) for (const status of [undefined, '', 'complete', 'loading', 'error', 'unavailable']) {
    const state = { ...weather, smpPriceByDate: { '2026-12-25': item }, smpPriceStatusByDate: { '2026-12-25': status } };
    assert.equal(missingItems(state).items.includes('전력단가 (12/25)'), written(state) === null, JSON.stringify([item, status]));
    blank += written(state) === null ? 1 : 0;
  }
  assert.equal(blank, 60 - 5 * 3, '쓸 수 있는 다섯 가지 × 상태 세 가지만 값이 나간다');
});

test('SMP_HOLIDAY_RESTORE_V1: 연휴를 고르면 저장된 전력단가를 시작일부터 읽어 날짜마다 채운다', async () => {
  const from = script.indexOf('async function restoreMorningMeetingSavedCompletedHistoryForDate('), to = script.indexOf('.restoreMorningMeetingSavedCompletedHistoryForDate =', from);
  const helper = name => { const at = script.lastIndexOf(`  function ${name}(`, from); return script.slice(at, script.indexOf('\n  }\n', at) + 5); };
  const run = async weekendMode => {
    const state = {}, asked = [];
    const saved = { '2026-12-24': 1, '2026-12-25': 2, '2026-12-26': 3, '2026-12-27': 4 };
    const restore = vm.runInNewContext(`(() => { ${helper('isValidDate')} ${helper('addDateDays')} ${script.slice(from, script.lastIndexOf('window', to))}; return restoreMorningMeetingSavedCompletedHistoryForDate; })()`, {
      URL, console, getState: () => state, document: { getElementById: () => ({ dataset: { morningMeetingAutoBaseDate: '2026-12-27' } }) },
      window: { location: { origin: 'https://example.test' }, getEfficiencyMorningMeetingWeekendMode: () => weekendMode },
      fetch: async url => {
        const query = new URL(url).searchParams, start = query.get('startDate'), end = query.get('endDate'); asked.push([start, end]);
        const overrides = Object.entries(saved).filter(([date]) => date >= start && date <= end).map(([targetDate, n]) => ({ targetDate, values: { smpMinimum: 90 + n, smpMaximum: 120 + n, smpWeightedAverage: 100 + n } }));
        return { ok: true, text: async () => JSON.stringify({ ok: true, items: [], overrides, resets: [] }) };
      } });
    await restore('2026-12-27');
    return { asked, dates: Object.keys(state.smpPriceByDate).sort(), state };
  };
  const weekday = await run({ enabled: false, startDate: '2026-12-24', endDate: '2026-12-27' });
  assert.deepEqual([weekday.asked, weekday.dates], [[['2026-12-26', '2026-12-27']], ['2026-12-27', '2026-12-28']], '평일은 전과 같다');
  const holiday = await run({ enabled: true, startDate: '2026-12-24', endDate: '2026-12-27' });
  assert.deepEqual([holiday.asked, holiday.dates], [[['2026-12-24', '2026-12-27']], ['2026-12-25', '2026-12-26', '2026-12-27', '2026-12-28']]);
  assert.equal(holiday.state.smpPriceByDate['2026-12-25'].minimum, 91, '12/24 줄의 값은 12/25 단가다');
  // 다시 채운 값이면 최종 엑셀도 비었다고 하지 않는다
  const extra = { isWeekendMode: true, weekendStartDateText: '2026-12-24', weekendEndDateText: '2026-12-27', scheduleDate: new Date('2026-12-28T00:00:00Z') };
  assert.ok(!missingItems(holiday.state, extra).items.some(label => label.includes('전력단가')));
  assert.ok(missingItems(weekday.state, extra).items.includes('전력단가 (12/25, 12/26)'));
  for (const mode of [undefined, { enabled: true, startDate: '', endDate: '2026-12-27' }, { enabled: true, startDate: '2026-12-27', endDate: '2026-12-27' }, { enabled: true, startDate: '2026-12-20', endDate: '2026-12-21' }]) {
    assert.deepEqual((await run(mode)).asked, [['2026-12-26', '2026-12-27']]);
  }
});
