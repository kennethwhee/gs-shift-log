import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import vm from 'node:vm';

// POWER_INPUT_CHECK_V1 · POWER_UNIT_CHECK_V1 · FINAL_WEATHER_MISSING_V1 (2026-12-25)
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

test('최종 엑셀: 날씨가 비면 누락 안내에 넣는다', () => {
  const script = read('script.js');
  const start = script.indexOf('const finalWorkbookMissingItemsV9 ='), end = script.indexOf('COFIRING_CLOSED_RECEIPT_CHECK_V1', start);
  const block = script.slice(start, script.lastIndexOf('/* =====', end));
  const run = state => vm.runInNewContext(`(() => { ${block}; return { items: finalWorkbookMissingItemsV9.map(item => item.label), warning: finalPowerWarningV1 }; })()`, {
    state, dailyData: { generatorEcmsGen1: 1616482, epowerTransmission: 346697 }, suppressAutomaticWorkbookValues: false,
    scheduleDate: new Date('2026-12-25T00:00:00Z'), finalWorkbookCurrentValueCollectorV9: {},
    finalWorkbookCurrentValueBundleV9: { missing: Object.freeze([{ key: 'steamSales', label: '증기 판매량' }]) },
    window: { toNightPower: { inputWarning: powerWarning } } });
  const weather = { sourceDate: '2026-12-25', condition: '맑음', temperature: -5, minimumTemperature: -9, maximumTemperature: 0 };
  const missing = run({ morningWeather: null });
  assert.deepEqual([...missing.items], ['증기 판매량', '신북 날씨 (12/25)']);
  assert.match(missing.warning, /21\.4%/);
  assert.deepEqual([...run({ morningWeather: weather, morningWeatherDate: '2026-12-25' }).items], ['증기 판매량'], '0℃도 있는 값이다');
  assert.equal(run({ morningWeather: { ...weather, temperature: null }, morningWeatherDate: '2026-12-25' }).items.length, 2);
  assert.equal(run({ morningWeather: weather, morningWeatherDate: '2026-12-24' }).items.length, 2);
});
