'use strict';
// COFIRING_REVIEW_V1 · 혼소율 네 탭 점검(2026-12-29) — 마감 데이터 표, 상세 창, 발열량 창, 화면 파일
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {deriveSnapshot, totalRows, tableMarkup, averageRows} = require('../maintenance/cofiring-closed-history-cards-v2.js');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} ≠ ${expected}`);

const HEAT = {coal: 6, bio: 3.4, organic: 3.5, manure: 3.4, forest: 3.3};
// 톤 → 열량·혼소율까지 갖춘 호기 값(전체 연료 열량 기준)
function unit(tons) {
  const heats = Object.fromEntries(Object.keys(HEAT).map(fuel => [fuel, (tons[fuel] || 0) * HEAT[fuel]])), all = Object.values(heats).reduce((a, b) => a + b, 0);
  const part = value => all ? value / all * 100 : null;
  return {coal: tons.coal, bio: tons.bio, organic: tons.organic || 0, manure: tons.manure || 0, ...(tons.forest ? {forest: tons.forest} : {}), heats,
    bioRatio: part(heats.bio), organicGroupRatio: part(heats.organic + heats.manure + heats.forest), totalRatio: part(all - heats.coal)};
}
function day(date, one, two, extra = {}) {
  const unit1 = unit(one), unit2 = unit(two), sum = fuel => unit1.heats[fuel] + unit2.heats[fuel], all = Object.keys(HEAT).reduce((total, fuel) => total + sum(fuel), 0);
  const combined = {bioRatio: sum('bio') / all * 100, organicGroupRatio: (sum('organic') + sum('manure') + sum('forest')) / all * 100, totalRatio: (all - sum('coal')) / all * 100};
  return {targetDate: date, revision: 1, updatedAt: date + 'T10:00:00Z', summary: {unit1: {...unit1, bio: 1, totalRatio: 1}, unit2, combined: {...combined, totalRatio: 1}}, effective: {unit1, unit2, combined}, ...extra};
}
const rows = items => items.map(item => deriveSnapshot(item));

test('the list shows the value after co-firing adjustment that the month response carries', () => {
  const item = day('2026-12-27', {coal: 590, bio: 361, organic: 50}, {coal: 578, bio: 361, organic: 50}, {adjustmentApplied: true}), row = deriveSnapshot(item);
  assert.equal(row.unit1.bio, 361); near(row.combined.totalRatio, item.effective.combined.totalRatio); assert.equal(row.adjustmentApplied, true);
  const detail = deriveSnapshot({...item, effectiveResult: {units: {unit1: {bio: {quantity: 300}, coal: {quantity: 600}, organic: {quantity: 1}, manure: {quantity: 0}}}}});
  assert.equal(detail.unit1.bio, 300, '상세를 받은 날은 상세가 우선한다');
  const {effective, ...older} = item; assert.equal(deriveSnapshot(older).unit1.bio, 1, '예전 응답이면 마감 요약을 쓴다');
});

test('month total adds tons and weighs ratios by the month heat, unlike the plain daily average', () => {
  const list = rows([day('2026-12-02', {coal: 600, bio: 300, organic: 40}, {coal: 0, bio: 10}), day('2026-12-01', {coal: 500, bio: 350, organic: 60}, {coal: 580, bio: 290, organic: 60})]);
  const total = totalRows(list); assert.equal(total.unit1.coal, 1100); assert.equal(total.unit1.organic, 100); assert.equal(total.unit2.bio, 300); assert.equal(total.ratioDays, 2);
  const heat = {coal: 580 * 6, bio: 300 * 3.4, organic: 60 * 3.5}, all = heat.coal + heat.bio + heat.organic;
  near(total.unit2.bioRatio, heat.bio / all * 100); near(total.unit2.totalRatio, (heat.bio + heat.organic) / all * 100);
  const average = averageRows(list).unit2.totalRatio; assert.ok(average > 60 && total.unit2.totalRatio < 30, '하루만 Bio를 쓴 2호기의 100%가 평균을 끌어올린다');
  const html = tableMarkup(list, '2026-12'); assert.ok(html.indexOf('월합계') < html.indexOf('월평균')); assert.match(html, /월합계 혼소율: 한 달 열량으로 계산<\/span>/);
  assert.equal(html.match(/<tr class="cfh-month-total">/g).length, 2);
});

test('a saved estimate without heat counts in the tons only and the note says so', () => {
  const estimate = {...rows([day('2026-10-24', {coal: 100, bio: 100}, {coal: 100, bio: 100})])[0], hypothesis: true};
  for (const key of ['unit1', 'unit2']) delete estimate[key].heats;
  const list = [estimate, ...rows([day('2026-10-22', {coal: 600, bio: 300}, {coal: 600, bio: 300})])], total = totalRows(list);
  assert.equal(total.unit1.coal, 700); assert.equal(total.ratioDays, 1); near(total.combined.totalRatio, 300 * 3.4 / (600 * 6 + 300 * 3.4) * 100);
  assert.match(tableMarkup(list, '2026-10'), /한 달 열량으로 계산 · 열량이 없는 1일 제외/);
});

test('days without a closing open that date for calculation, also in an empty month', () => {
  const list = rows([day('2026-12-27', {coal: 590, bio: 361}, {coal: 578, bio: 361})]);
  const html = tableMarkup(list, '2026-12', ['2026-12-28', '<b>x</b>']);
  assert.match(html, /<strong>마감 없는 날 1일<\/strong><button type="button" data-cfv15-go="2026-12-28"[^>]*><b>12\.28<\/b> 월요일 · 계산하러 가기<\/button>/); assert.doesNotMatch(html, /<b>x<\/b>/);
  assert.ok(html.indexOf('cfh-missing-bar') < html.indexOf('<table')); assert.doesNotMatch(tableMarkup(list, '2026-12'), /cfh-missing-bar/);
  assert.match(tableMarkup([], '2027-01', ['2027-01-01']), /마감 없는 날 1일[\s\S]*마감 데이터가 없습니다/);
});

test('a heat value changed after closing also asks for re-closing; a truck change is named first', () => {
  const settingsCheck = {label: '마감 뒤 발열량 변경', closedTotal: 23.3, nextTotal: 22.75};
  const receiptCheck = {label: '마감 뒤 하역 1대(30.76 t) 등록', closedTons: 110.8, currentTons: 141.56, closedUsage: 52.91, nextUsage: 83.67};
  const one = {coal: 600, bio: 300}, html = tableMarkup(rows([day('2026-11-17', one, one, {settingsCheck}), day('2026-11-14', one, one, {settingsCheck, receiptCheck}), day('2026-11-13', one, one)]), '2026-11');
  assert.match(html, /<strong>다시 마감할 날 2일<\/strong>/); assert.match(html, /<b>11\.17<\/b> 발열량 변경 · 종합 23\.30 → 22\.75%<\/button>/);
  assert.match(html, /<b>11\.14<\/b> 하역 1대\(30\.76 t\) 등록 · 유기성 52\.91 → 83\.67 t<\/button>/); assert.equal(html.match(/class="cfh-reclose-chip"/g).length, 2);
});

test('미이용산림 is shown under 축분 only on days that used it, and unread details are marked', () => {
  const plain = {coal: 600, bio: 300, manure: 5}, html = tableMarkup([...rows([day('2026-12-26', {...plain, forest: 20}, plain)]), {...rows([day('2026-12-25', plain, plain)])[0], unverified: true}], '2026-12');
  assert.equal(html.match(/<small class="cfh-forest">산림 20\.00<\/small>/g).length, 2, '그날과 월합계');
  assert.match(html, /유·축 = 유기성·축분·미이용산림 혼소율/); assert.equal(html.match(/>조정 전 값</g).length, 1);
  assert.doesNotMatch(tableMarkup(rows([day('2026-12-25', plain, plain)]), '2026-12'), /산림/);
});

test('the detail drawer uses the same Bio basis as the list, so Bio and 유·축 add up to 종합', () => {
  const source = read('maintenance/cofiring-closed-history-final-detail-v1.js');
  const pick = name => { const start = source.indexOf(`function ${name}(`); return source.slice(start, source.indexOf('\n  }\n', start) + 4); };
  const number = value => value === null || value === undefined || value === '' || !Number.isFinite(Number(value)) ? null : Number(value);
  const {combinedView, unitView} = new Function('number', `${pick('bioRatio')}${pick('unitView')}${pick('combinedView')}return {combinedView,unitView};`)(number);
  const make = tons => { const value = unit(tons); return {coal: {quantity: tons.coal}, bio: {quantity: tons.bio}, organic: {quantity: tons.organic}, manure: {quantity: 0},
    heats: {...value.heats, total: Object.values(value.heats).reduce((a, b) => a + b, 0)}, fuelRatios: {organicGroup: value.organicGroupRatio, total: value.totalRatio}}; };
  const result = {units: {unit1: make({coal: 590.76, bio: 361.4, organic: 49.81}), unit2: make({coal: 578.83, bio: 361.4, organic: 49.81})}, combined: {fuelRatios: {organicGroup: 1, total: 2}}};
  const view = unitView(result, 'unit1'); near(view.bioRatio + view.organicGroupRatio, view.totalRatio); assert.equal(view.forest, undefined);
  const {unit1, unit2} = result.units; near(combinedView(result).bioRatio, (unit1.heats.bio + unit2.heats.bio) / (unit1.heats.total + unit2.heats.total) * 100);
  assert.equal(combinedView({...result, combined: {fuelRatios: {bio: 25.15}}}).bioRatio, 25.15, '저장된 비율이 있으면 그 값을 쓴다');
});

test('saving a heat value never writes into the calculation screen; that screen reloads its own date', () => {
  const dialog = read('maintenance/cofiring-calorific-history-adjust-v1.js'), screen = read('maintenance/cofiring-period-ui-v5.js');
  assert.doesNotMatch(dialog, /data-cfv5-(?:calorific|coefficient)/); assert.match(dialog, /cofiring:calorific-settings-saved/);
  assert.match(screen, /addEventListener\?\.\('cofiring:calorific-settings-saved',settingsSavedHandler\)/); assert.match(screen, /removeEventListener\?\.\('cofiring:calorific-settings-saved',settingsSavedHandler\)/);
  assert.match(read('maintenance/cofiring-settings-history-tab-v1.js'), /cofiring:calorific-settings-saved/, '이력에서 삭제해도 알린다');
});

test('coefficients are named once when all are 1.00 and beside the value otherwise', () => {
  const {listMarkup} = require('../maintenance/cofiring-settings-history-tab-v1.js');
  const item = coefficient => ({effectiveDate: '2026-12-09', updatedAt: '2026-12-09T00:00:00Z', settings: Object.fromEntries(['unit1', 'unit2'].map(key => [key, Object.fromEntries(['coal', 'bio', 'organic', 'manure'].map(fuel => [fuel, {calorific: 3412, coefficient: fuel === 'bio' ? coefficient : 1}]))]))});
  assert.match(listMarkup([item(1)]), /보정계수 <b>모두 1\.00<\/b>/); assert.doesNotMatch(listMarkup([item(1)]), /class="cfv-cal-coefficient"/);
  const html = listMarkup([item(1.02)]); assert.doesNotMatch(html, /모두 1\.00/); assert.equal(html.match(/class="cfv-cal-coefficient"[^>]*>× 1\.02</g).length, 1);
});

test('changed browser files are requested with a new address and the page links the review styles once', () => {
  const index = read('index.html');
  for (const file of ['cofiring-period-adjustment-v56.js', 'cofiring-bio-tonnage-v1.js', 'cofiring-settings-history-tab-v1.css', 'cofiring-settings-history-tab-v1.js', 'cofiring-period-ui-v5.js', 'cofiring-date-history-v1.js',
    'cofiring-calorific-history-adjust-v1.js', 'cofiring-closed-history-cards-v2.js', 'cofiring-closed-history-final-detail-v1.css', 'cofiring-closed-history-final-detail-v1.js'])
    assert.match(index.match(new RegExp('(?:src|href)="[^"]*/' + file.replaceAll('.', '\\.') + '\\?[^"]*"'))?.[0] || '', /[;&?]review=\d{8}-v\d+/, file);
  assert.equal(index.match(/href="\/maintenance\/cofiring-review-v1\.css\?v=/g).length, 1);
  assert.match(read('maintenance/solid-fuel-trouble.html'), /solid-fuel-trouble\.js\?[^"]*review=\d{8}-v\d+/);
});
