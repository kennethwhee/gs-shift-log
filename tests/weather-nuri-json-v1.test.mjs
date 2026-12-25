// 신북 날씨: 날씨누리가 표(HTML) 대신 rawDailyItems(JSON)로 바뀐 뒤에도 읽는지 확인한다.
// 자료는 2026-12-25 07:2x 실제 응답에서 필요한 칸만 옮긴 것이다.
import fs from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseWeatherForecast, onRequestGet } from '../functions/api/weather-forecast.js';

const hour = (time, weatherText, temp, reh, pty = 0) => ({ time, weatherIcon: 'DB04', weatherText, temp, reh, pcp: '-', pty });
const DAYS = [
  { date: '2026-12-25', midtermForecast: false, duplicated: false, tmnText: '-3℃', tmxText: '3℃',
    items: [hour('09시', '흐림', '0', '60'), hour('10시', '구름 많음', '0', '50'), hour('15시', '맑음', '1', '45'), hour('0시', '맑음', '-10', '50')] },
  { date: '2026-12-27', midtermForecast: false, duplicated: false, tmnText: '-15℃', tmxText: '-2℃',
    items: [hour('08시', '맑음', '-14', '55'), hour('09시', '맑음', '-12', '50'), hour('16시', '보통눈', '-3', '65', 3)] },
  { date: '2026-12-28', midtermForecast: false, duplicated: false, tmnText: '-8℃', tmxText: '2℃',
    items: [hour('03시', '많은눈', '-6', '80', 3), hour('09시', '보통눈', '-6', '80', 3), hour('12시', '맑음', '-2', '50')] },
  { date: '2026-12-29', midtermForecast: true, duplicated: false, tmnText: '-10℃', tmxText: '1℃',
    items: [{ time: '오전', weatherText: '맑음', temp: null, reh: null }, { time: '오후', weatherText: '맑음', temp: null, reh: null }] }
];
// 실제 페이지처럼 한글은 \uXXXX, 빗금은 \/ 로 적고, 글자 안의 ]·}·따옴표에도 끊기지 않아야 한다.
const literal = days => JSON.stringify(days.map(day => ({ ...day, note: 'a]b}c"d\\' })))
  .replace(/[^\x00-\x7f]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')).replaceAll('/', '\\/');
const page = days => `<div class="cmp-cur-weather">..</div>
<script type="module" data-forecast-main>
  const windUnit = "m\\/s";
  const rawDailyItems = ${literal(days)};
  const toKoreanDow = (date) => date;
</script>`;

test('새 날씨누리 응답에서 회의일 09시 날씨와 최저·최고를 읽는다', () => {
  const item = parseWeatherForecast(page(DAYS), '2026-12-25');
  assert.equal(item.condition, '흐림');
  assert.deepEqual([item.temperature, item.minimumTemperature, item.maximumTemperature, item.humidity], [0, -3, 3, 60]);
  assert.equal(item.forecastHour, '09:00');
  assert.equal(item.forecastTime, '2026-12-25T09:00:00+09:00');
  assert.equal(parseWeatherForecast(page(DAYS), '2026-12-27').condition, '맑음');
});

test('눈은 비로 바꾸지 않는다', () => {
  assert.equal(parseWeatherForecast(page(DAYS), '2026-12-28').condition, '눈');
  const mixed = text => parseWeatherForecast(page([{ ...DAYS[0], items: [hour('09시', text, '0', '60')] }]), '2026-12-25').condition;
  assert.equal(mixed('진눈깨비'), '비/눈');
  assert.equal(mixed('비/눈'), '비/눈');
  assert.equal(mixed('소나기'), '비');
  assert.equal(mixed('구름 많음'), '흐림');
});

test('09시가 지나 목록에서 빠졌으면 12시까지 가장 가까운 시각을 쓰고 그 시각을 남긴다', () => {
  const later = parseWeatherForecast(page([{ ...DAYS[0], items: DAYS[0].items.slice(1) }]), '2026-12-25');
  assert.equal(later.condition, '흐림');
  assert.equal(later.forecastTime, '2026-12-25T10:00:00+09:00');
  assert.equal(later.forecastHour, '09:00');
  assert.equal(parseWeatherForecast(page([{ ...DAYS[0], items: DAYS[0].items.slice(2) }]), '2026-12-25'), null);
});

test('카드에는 실제로 받은 시각을 보여 준다(값이 없으면 09:00)', () => {
  const script = fs.readFileSync(new URL('../script.js', import.meta.url), 'utf8');
  const start = script.indexOf('/T(\\d{2}:\\d{2})/', script.indexOf('WEATHER_ACTUAL_HOUR_V1'));
  const expression = script.slice(start, script.indexOf('FORECAST_HOUR;', start) + 'FORECAST_HOUR'.length);
  const label = item => new Function('weatherByDate', 'meetingDate', 'FORECAST_HOUR', `return ${expression};`)(new Map([['d', item]]), 'd', '09:00');
  assert.equal(label({ forecastTime: '2026-12-25T10:00:00+09:00' }), '10:00');
  assert.equal(label({ forecastTime: '2026-12-25T09:00:00+09:00' }), '09:00');
  assert.equal(label(undefined), '09:00');
  assert.match(script, /\$\{shortDate\(meetingDate\)\} · \$\{forecastHour\}/);
});

test('시간별 값이 없는 중기예보 날짜·없는 날짜·깨진 응답은 지어내지 않는다', () => {
  assert.equal(parseWeatherForecast(page(DAYS), '2026-12-29'), null);
  assert.equal(parseWeatherForecast(page(DAYS), '2026-12-31'), null);
  assert.equal(parseWeatherForecast('<script>const rawDailyItems = [{"date":"2026-12-25",</script>', '2026-12-25'), null);
  assert.equal(parseWeatherForecast('<html></html>', '2026-12-25'), null);
});

test('예전 표 형식도 그대로 읽는다', () => {
  const legacy = `<div class="daily" data-date="2026-11-20"><span class="minval">-1℃</span><span class="maxval">9℃</span><div class="item-wrap">
    <ul data-date="2026-11-20" data-time="09:00"><li><span class="wic DB01" title="맑음"></span></li><li><span class="feel">2℃</span></li><li><span>습도 : </span> <span>70%</span></li></ul></div></div>`;
  const item = parseWeatherForecast(legacy, '2026-11-20');
  assert.deepEqual([item.condition, item.temperature, item.minimumTemperature, item.maximumTemperature, item.humidity], ['맑음', 2, -1, 9, 70]);
});

test('조회하면 저장하고, 실패 응답이면 원인을 알린다', async () => {
  const rows = new Map();
  const DB = { prepare: sql => ({ bind(...args) { this.args = args; return this; },
    async run() { if (/INSERT INTO/.test(sql)) { const [d, h, l, t, a, b, lat, lon, c, sc, temp, min, max, hum] = this.args; rows.set(d, { forecast_date: d, forecast_hour: h, location_code: l, forecast_time: t, condition: c, source_condition: sc, temperature: temp, minimum_temperature: min, maximum_temperature: max, humidity: hum, collected_at: 'x' }); } return { meta: { changes: 1 } }; },
    async first() { return rows.get(this.args[0]) || null; }, async all() { return { results: [...rows.values()] }; } }) };
  const realFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response(page(DAYS), { status: 200 });
    const ok = await onRequestGet({ env: { DB }, request: new Request('https://x.test/api/weather-forecast?date=2026-12-25') });
    const saved = await ok.json();
    assert.equal(saved.ok, true);
    assert.equal(saved.item.condition, '흐림');
    assert.equal(rows.size, 1);
    globalThis.fetch = async () => new Response('<html></html>', { status: 200 });
    const missing = await onRequestGet({ env: { DB }, request: new Request('https://x.test/api/weather-forecast?date=2026-12-26') });
    assert.equal(missing.status, 404);
    assert.equal(rows.size, 1);
  } finally { globalThis.fetch = realFetch; }
});
