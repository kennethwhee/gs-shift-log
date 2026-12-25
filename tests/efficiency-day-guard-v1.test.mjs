import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

// EFFICIENCY_DAY_GUARD_V1 · EFFICIENCY_DAY_DEFAULT_V1 (2026-12-25)
process.env.TZ = 'Asia/Seoul';
const root = new URL('../', import.meta.url);
const read = path => fs.readFileSync(new URL(path, root), 'utf8');
const context = { module: { exports: {} } };
vm.runInNewContext(read('maintenance/efficiency-day-guard-v1.js'), Object.assign(context, { globalThis: context }));
const { question, shift } = context.module.exports;
const at = text => new Date(text + '+09:00');

test('오늘 날짜로 누르면 어제 자료를 조회할지 묻는다', () => {
  const item = question({ end: '2026-12-25' }, at('2026-12-25T04:22:00'));
  assert.equal(item.useDate, '2026-12-24');
  assert.equal(item.title, '오늘(12/25) 자료는 아직 없습니다');
  assert.equal(item.message, '하루치 값은 밤 12시가 지나야 나옵니다.\n어제(12/24) 자료를 조회할까요?');
  assert.equal(item.confirmText, '어제 자료 조회');
  assert.match(question({ end: '2026-12-27' }, at('2026-12-25T04:22:00')).title, /아직 오지 않은 날짜/);
  assert.equal(question({ end: '2027-01-01' }, at('2027-01-01T00:30:00')).useDate, '2026-12-31');
});

test('기간지정은 오늘만 빼고 조회할지 묻는다', () => {
  const item = question({ start: '2026-12-01', end: '2026-12-25' }, at('2026-12-25T09:00:00'));
  assert.equal(item.useDate, '2026-12-24');
  assert.match(item.message, /어제까지\(12\/1 ~ 12\/24\)만 조회할까요\?/);
});

test('전일은 바로 조회하고, 00:15 전에만 한 번 묻는다', () => {
  assert.equal(question({ end: '2026-12-24' }, at('2026-12-25T01:00:00')), null);
  assert.equal(question({ end: '2026-12-24' }, at('2026-12-25T00:05:00')), null, '서버가 막는 자료는 묻지 않고 안내 문구로 알린다');
  const early = question({ end: '2026-12-24', early: true }, at('2026-12-25T00:14:00'));
  assert.equal(early.useDate, '');
  assert.equal(early.confirmText, '그래도 조회');
  assert.equal(question({ end: '2026-12-24', early: true }, at('2026-12-25T00:15:00')), null);
  assert.equal(question({ end: '' }, at('2026-12-25T00:05:00')), null);
  assert.equal(shift('2026-03-01', -1), '2026-02-28');
});

// 저장소 파일에서 함수 하나를 꺼내 정해 둔 시각으로 실행한다.
function run(source, name, now, extra = {}) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, name);
  let depth = 0, end = source.indexOf('{', start);
  for (let index = end; ; index += 1) {
    if (source[index] === '{') depth += 1;
    if (source[index] === '}' && --depth === 0) { end = index + 1; break; }
  }
  class FixedDate extends Date { constructor(...args) { if (args.length) super(...args); else super(at(now)); } static now() { return at(now).getTime(); } }
  return vm.runInNewContext(`(${source.slice(start, end)})()`, { Date: FixedDate, String, Number, ...extra });
}
const script = read('script.js');
const mobile = read('mobile-app/mobile-runtime-v14.js');
const isoDate = date => [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');

test('부재료와 자동수치 기록은 매월 1일에도 전일이 속한 달을 먼저 연다', () => {
  for (const source of [script, mobile]) {
    const month = now => run(source, 'getDefaultAuxiliaryMaterialMonthValue', now, { formatAuxiliaryMaterialIsoDate: isoDate });
    assert.equal(month('2027-01-01T00:35:00'), '2026-12');
    assert.equal(month('2027-01-02T00:35:00'), '2027-01');
  }
  const history = script.slice(script.indexOf('__efficiencyMorningMeetingAutoHistoryInstalled'));
  assert.equal(run(history, 'getCurrentMonth', '2027-01-01T00:35:00'), '2026-12');
  assert.equal(run(history, 'getCurrentMonth', '2026-12-25T00:35:00'), '2026-12');
});

test('오전회의 업무내용 기준일은 정오 전에는 전일, 정오부터는 오늘', () => {
  const source = script.slice(script.indexOf('오전회의 취합 - 업무내용 기준일 통합 제어'));
  const day = now => run(source, 'getDefaultWorkDate', now, { defaultedOn: '', getTodayDate: () => now.slice(0, 10), addDateDays: shift });
  assert.equal(day('2026-12-25T01:10:00'), '2026-12-24');
  assert.equal(day('2026-12-25T11:59:00'), '2026-12-24');
  assert.equal(day('2026-12-25T12:00:00'), '2026-12-25');
});

test('PC 화면은 확인 파일을 읽고, 휴대폰은 조회 버튼이 없어 읽지 않는다', () => {
  assert.match(read('index.html'), /\/maintenance\/efficiency-day-guard-v1\.js\?v=20261225-v1" defer/);
  assert.doesNotMatch(read('mobile-app/index.html'), /efficiency-day-guard/);
});
