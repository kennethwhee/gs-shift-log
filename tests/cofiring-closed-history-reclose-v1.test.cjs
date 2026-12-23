'use strict';
// COFIRING_CLOSED_RECEIPT_CHECK_V1 · 마감 데이터 목록에서 다시 마감할 날을 알리고 그 날짜의 혼소율 계산을 연다.
const test = require('node:test');
const assert = require('node:assert/strict');
const {deriveSnapshot, tableMarkup, openCalculation} = require('../maintenance/cofiring-closed-history-cards-v2.js');

const unit = {coal: 588.62, bio: 361.34, organic: 52.91, manure: 0, bioRatio: 24.97, organicGroupRatio: 3.72, totalRatio: 28.7};
const item = (date, receiptCheck) => ({targetDate: date, revision: 1, updatedAt: date + 'T10:00:00Z', ...(receiptCheck ? {receiptCheck} : {}),
  summary: {unit1: unit, unit2: unit, combined: {bioRatio: 26.29, organicGroupRatio: 3.6, totalRatio: 29.89}}});
const late = {label: '마감 뒤 하역 1대(30.76 t) 등록', closedTons: 110.8, currentTons: 141.56, closedUsage: 52.9118, nextUsage: 83.6718};
const markup = items => tableMarkup(items.map(entry => deriveSnapshot(entry)), '2026-12');

test('only stale days get the summary bar and a chip beside the date; numbers stay as closed', () => {
  const html = markup([item('2026-12-23'), item('2026-12-22', late), item('2026-12-20', {label: '마감 뒤 하역기록 변경(-2.00 t)', closedTons: 30, currentTons: 28})]);
  assert.match(html, /<strong>다시 마감할 날 2일<\/strong>/);
  assert.match(html, /data-cfv15-go="2026-12-22"[^>]*><b>12\.22<\/b> 하역 1대\(30\.76 t\) 등록 · 유기성 52\.91 → 83\.67 t<\/button>/);
  assert.match(html, /<b>12\.20<\/b> 하역기록 변경\(-2\.00 t\) · 입고 30\.00 → 28\.00 t<\/button>/);
  assert.equal(html.match(/class="cfh-reclose-chip"/g).length, 2);
  const plain = markup([item('2026-12-23'), item('2026-12-22'), item('2026-12-20')]);
  assert.equal(html.replace(/<div class="cfh-reclose-bar"[\s\S]*?<\/div>/, '').replace(/<button type="button" class="cfh-reclose-chip"[^>]*>다시 마감<\/button>/g, ''), plain, '표의 마감값은 그대로');
  assert.ok(html.indexOf('cfh-reclose-bar') < html.indexOf('<table'));
});

test('a month without stale days has no bar or chip, and server text is escaped', () => {
  assert.doesNotMatch(markup([item('2026-12-23'), item('2026-12-22')]), /reclose/);
  const html = markup([item('2026-12-22', {...late, label: '마감 뒤 <img src=x>'})]);
  assert.doesNotMatch(html, /<img/); assert.match(html, /&lt;img src=x&gt;/);
});

test('openCalculation sets the daily date once and opens the calculation tab by name', () => {
  const log = [], control = value => ({value, dispatchEvent(event) { log.push([event.type, this.value]); }});
  const tab = label => ({textContent: label, getAttribute: name => name === 'data-cf-sky-label' ? label : null, click: () => log.push(['click', label])});
  const input = control('2026-12-24'), mode = control('period'), tabs = [tab('고형연료 관리'), tab('혼소율 계산'), tab('마감 데이터')];
  globalThis.document = {querySelector: selector => selector === '[data-cofiring-draft-root]' ? {
    querySelector: s => s === '[data-cfv7-date]' ? input : s === '[data-cfv8-mode]' ? mode : null, querySelectorAll: () => tabs} : null};
  try {
    assert.equal(openCalculation('2026-12-22'), true);
    assert.deepEqual(log, [['change', 'daily'], ['change', '2026-12-22'], ['click', '혼소율 계산']]);
    log.length = 0; assert.equal(openCalculation('2026-12-22'), true); assert.deepEqual(log, [['click', '혼소율 계산']]);
    assert.equal(openCalculation('12/22'), false);
  } finally { delete globalThis.document; }
});

test('changed browser files are requested with a new address', () => {
  const index = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'index.html'), 'utf8');
  for (const file of ['script.js', 'morning-meeting-closed-cofiring.js', 'cofiring-closed-history-cards-v2.css', 'cofiring-closed-history-cards-v2.js', 'morning-meeting-cofiring-final-excel.js',
    'morning-meeting-final-excel-open-folder.js', 'morning-meeting-organic-estimates-v9.css', 'morning-meeting-workbook-current-values.js']) {
    const url = index.match(new RegExp('(?:src|href)="[^"]*' + file.replaceAll('.', '\\.') + '\\?[^"]*"'))?.[0] || '';
    assert.match(url, /receiptCheck=\d{8}-v\d+/, file);
  }
});
