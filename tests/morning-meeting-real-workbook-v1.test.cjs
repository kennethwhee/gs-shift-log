'use strict';
// 실제 회의자료(12.24, 12.25~12.28)로 만들어 보고 찾은 것(2026-12-29):
// 쉬는 날 혼소율 표의 날짜, 날씨 옆에 남는 어제 글, 세부 줄, 바깥 굵은 선, 만들기 전 안내
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const repo = path.resolve(__dirname, '..');
const read = name => fs.readFileSync(path.join(repo, name), 'utf8').replace(/\r\n?/g, '\n');
const script = read('script.js');
const checks = require('../maintenance/morning-meeting-checks-v1.js');
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';

/** script.js에서 이름으로 함수 하나를 떼어 낸다(시작 줄의 들여쓰기와 같은 닫는 괄호까지) */
function fn(name) {
  const match = new RegExp(`^( *)(?:async )?function ${name}\\(`, 'm').exec(script);
  assert.ok(match, `${name} 없음`);
  const end = script.indexOf(`\n${match[1]}}\n`, match.index);
  assert.ok(end > match.index);
  return script.slice(match.index, end + match[1].length + 2);
}
/** 다른 시험 파일의 앞부분(가짜 XML 문서)만 빌려 쓴다 */
function borrow(file, names) {
  const source = read('tests/' + file);
  const sandbox = { require, __dirname: __dirname, console, process, structuredClone, setTimeout, clearTimeout, URL, URLSearchParams };
  vm.runInNewContext(source.slice(0, source.indexOf('\ntest(')) + `\nglobalThis.borrowed = {${names}};`, sandbox);
  return sandbox.borrowed;
}
const plain = value => JSON.parse(JSON.stringify(value));

/* ── 쉬는 날 혼소율 표 ─────────────────────────── */
const xml = borrow('morning-meeting-final-history-alignment-v10.test.cjs', 'Document,addInlineCell,addMerge,findCell,textOf,NS');
const day = (date, count) => new Date(Date.parse(date + 'T00:00:00Z') + count * 86400000).toISOString().slice(0, 10);
const korean = date => `${date.slice(5, 7)}월 ${date.slice(8)}일`;
const LABELS = ['#1 BLR', '#2 BLR', 'Average', 'Total'];
const saved = date => {
  const bio = Number(date.slice(8));
  const ratio = { bioRatio: bio, organicRatio: 1, totalRatio: bio + 1 };
  return { targetDate: date, unitOne: ratio, unitTwo: ratio, combined: ratio };
};
/** 머리글에 headers를 적은 표 하나 */
function holidayTable(headers) {
  const doc = new xml.Document();
  for (const tag of ['sheetData', 'mergeCells']) doc.documentElement.appendChild(doc.createElementNS(xml.NS, tag));
  const columns = headers.map((_, index) => String.fromCharCode(67 + index));
  xml.addInlineCell(doc, 24, 'B', 'Bio / 유기성 고형연료 혼소율(%)');
  xml.addMerge(doc, `B24:${columns.at(-1)}24`);
  headers.forEach((date, index) => xml.addInlineCell(doc, 25, columns[index], korean(date), '73'));
  LABELS.forEach((label, index) => {
    xml.addInlineCell(doc, 26 + index, 'B', label);
    columns.forEach(column => xml.addInlineCell(doc, 26 + index, column, 'OLD', '73'));
  });
  const text = address => xml.textOf(xml.findCell(doc, address));
  return { doc, header: index => text(columns[index] + 25), bio: index => text(columns[index] + 26), style: index => xml.findCell(doc, columns[index] + 25).getAttribute('s') };
}
async function fill(table, options) {
  const root = { console, morningMeetingClosedCofiring: { isBlocked: () => false, loadSavedForWorkbook: async date => saved(date) } };
  vm.runInNewContext(read('maintenance/morning-meeting-holiday-cofiring-saved-v1.js'), { window: root, console });
  return root.morningMeetingHolidayCofiringSavedV1.apply(table.doc, [], { enabled: true, ...options });
}

for (const days of [1, 2, 3, 4, 5, 6, 7, 10]) test(`쉬는 날 ${days}일: 배치가 머리글을 어떻게 적었든 시작일부터 종료일 전날까지의 값과 그 날짜가 들어간다`, async () => {
  const startDate = '2026-12-24', referenceDate = day(startDate, days);
  const expected = Array.from({ length: days }, (_, index) => day(startDate, index));
  // 1~3일·5일 배치는 하루 뒤 날짜, 4일·6일 이상 배치는 그날 날짜를 적어 둔다.
  for (const shift of [1, 0]) {
    const table = holidayTable(expected.map(date => day(date, shift)));
    const result = await fill(table, { startDate, referenceDate });
    assert.deepEqual(plain(result.appliedDates), expected);
    expected.forEach((date, index) => {
      assert.equal(table.header(index), korean(date));
      assert.equal(table.bio(index), `${Number(date.slice(8)).toFixed(2)} / 1.00`);
      assert.equal(table.style(index), '73');
    });
  }
});

test('쉬는 날 혼소율 표: 실제 회의자료 12.25~12.28과 같은 날짜(12/24·25·26)가 나온다', async () => {
  const table = holidayTable(['2026-12-25', '2026-12-26', '2026-12-27']);
  const written = [];
  await fill(table, { startDate: '2026-12-24', referenceDate: '2026-12-27', writeHeader: (cell, text) => written.push(text) });
  assert.deepEqual(written, ['12월 24일', '12월 25일', '12월 26일']);   // 글꼴을 나눠 쓰는 함수로 적을 수 있다
});

test('쉬는 날 혼소율 표: 기간을 모르면 전처럼 머리글 하루 전 값을 읽고, 머리글도 그 날짜로 맞춘다', async () => {
  const table = holidayTable(['2026-10-17', '2026-10-18']);
  const result = await fill(table, { referenceDate: '2026-10-18' });
  assert.deepEqual(plain(result.appliedDates), ['2026-10-16', '2026-10-17']);
  assert.deepEqual([table.header(0), table.header(1)], ['10월 16일', '10월 17일']);
});

test('최종 엑셀은 고른 기간을 넘기고, 머리글은 한글·숫자 글꼴을 나눠 적는다', () => {
  const call = script.slice(script.indexOf('await window.morningMeetingHolidayCofiringSavedV1.apply('));
  const options = call.slice(0, call.indexOf(');\n      assertWorkbookSelection();'));
  assert.match(options, /startDate: weekendStartDateText, referenceDate: weekendEndDateText/);
  assert.match(options, /writeHeader: \(cell, text\) => setMorningMeetingDynamicCellText\(worksheetDocument, cell, text\)/);
});

/* ── 만들기 전 안내 ────────────────────────────── */
test('쉬는 날 중 마감하지 않은 날만 찾는다. 종료일은 묻지 않고, 읽지 못한 날도 묻지 않는다', async () => {
  const asked = [];
  const load = async date => { asked.push(date); if (date === '2026-12-26') throw new Error('offline'); return date === '2026-12-24' ? { targetDate: date } : null; };
  assert.deepEqual(await checks.unclosedRatioDays('2026-12-24', '2026-12-28', load), ['2026-12-25', '2026-12-27']);
  assert.deepEqual(asked, ['2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27']);
  assert.deepEqual(await checks.unclosedRatioDays('2026-12-24', '2026-12-24', load), []);
  assert.deepEqual(await checks.unclosedRatioDays('', '2026-12-28', load), []);
  assert.deepEqual(await checks.unclosedRatioDays('2026-12-24', '2026-12-28', null), []);
  assert.match(checks.unclosedRatioLabel(['2026-12-25', '2026-12-26']), /^혼소율 마감 \(12\/25, 12\/26\)/);
  assert.equal(checks.unclosedRatioLabel([]), '');
  assert.match(script, /unclosedRatioItem\?\.\(weekendStartDateText, weekendEndDateText\)/);
});

test('태양광 운전상태: 발전한 날인데 어제의 비정상이 남아 있을 때만 알린다', () => {
  const ran = { solarDailyGeneration: 123.5 };
  assert.match(checks.solarStateWarning('비정상', ran), /'비정상'으로 남아 있습니다/);
  for (const [state, values] of [['정상', ran], [' 정상 ', ran], ['', ran], ['-', ran], [null, ran], ['비정상', { solarDailyGeneration: 0 }], ['비정상', { solarDailyGeneration: null }], ['비정상', {}], ['비정상', undefined]]) {
    assert.equal(checks.solarStateWarning(state, values), '');
  }
  assert.match(script, /findMorningMeetingWorksheetCellByAddress\(worksheetDocument, "Z18"\)/);
});

/* ── 업무 줄 ───────────────────────────────────── */
test('여러 줄로 적은 업무는 번호가 하나이고, 세부 줄은 다른 팀처럼 들여 쓴다', () => {
  const items = [
    { id: 'a', time: '15:07', content: '3) TBN 월간 회전기기 교체 운전\n■ TBN System\nLube Oil Pump #B -> #A\n\n- 특이사항 없음' },
    { id: 'b', content: '펌프 점검\r\n-> 재기동 후 정상\n: 진동 양호\n(야간 재확인)' },
    { id: 'c', content: '고르지 않은 업무' }
  ];
  const state = { shiftPart: { items, selectedIds: new Set(['a', 'b']), text: '' } };
  const context = vm.createContext({ window: {}, console, getElements: () => ({}), getState: () => state, getMorningMeetingWeekendShiftContext: () => ({ enabled: false }),
    cloneMorningMeetingDynamicRow: (_doc, _template, _row, text) => text });
  vm.runInContext(['updateSelectedText', 'normalizeMorningMeetingOutputLine', 'splitMorningMeetingOutputLines', 'buildMorningMeetingShiftPartRows'].map(fn).join('\n'), context);
  context.updateSelectedText();
  assert.equal(state.shiftPart.text, '15:07 TBN 월간 회전기기 교체 운전\n- ■ TBN System\n- Lube Oil Pump #B -> #A\n- 특이사항 없음\n펌프 점검\n-> 재기동 후 정상\n: 진동 양호\n(야간 재확인)');
  const layout = { shiftStartRow: 25, templates: {}, sheetData: {} };
  assert.deepEqual(plain(context.buildMorningMeetingShiftPartRows(layout, state.shiftPart.text).map(row => row.element)), [
    ' ◇ 교대 파트',
    ' 1) 15:07 TBN 월간 회전기기 교체 운전', '   - ■ TBN System', '   - Lube Oil Pump #B -> #A', '   - 특이사항 없음',
    ' 2) 펌프 점검', '   → 재기동 후 정상', '   : 진동 양호', '   (야간 재확인)', ''
  ]);
});

test("화살표로 시작한 줄은 앞에 '-'가 더 있어도 화살표 하나로 적는다", () => {
  const context = vm.createContext({});
  vm.runInContext(fn('normalizeMorningMeetingOutputLine'), context);
  const line = context.normalizeMorningMeetingOutputLine;
  assert.equal(line('- -> 메인 전기실 차단기: 알람 유무 확인'), '   → 메인 전기실 차단기: 알람 유무 확인');   // 12.25~12.28 전기제어팀
  assert.equal(line('--> Reset 후 정상화'), '   → Reset 후 정상화');
  assert.equal(line('- 압력 -> 정상'), '   - 압력 -> 정상');
  assert.equal(line('3) Lime 탱크 -> 재부착'), ' 3) Lime 탱크 -> 재부착');
});

test('여러 줄로 적은 TM은 둘째 줄부터 들여 쓰고, 한 줄짜리는 그대로다', () => {
  const context = vm.createContext({ window: { getEfficiencyMorningMeetingWeekendMode: () => ({ enabled: true }) }, console });
  vm.runInContext(['normalizeMorningMeetingOutputLine', 'formatMorningMeetingTmItemText'].map(fn).join('\n'), context);
  const text = (item, index = 0) => context.formatMorningMeetingTmItemText(item, index);
  assert.equal(text({ workDate: '2026-12-24', content: 'Separator 점검요청\n- Relay 교체\n[104HDC01]', subLines: ['- 재확인'] }), ' 1) 12/24 Separator 점검요청\n   - Relay 교체\n   [104HDC01]\n   - 재확인');
  assert.equal(text({ workDate: '2026-12-26', time: '08:30', content: '2) Oil Leak 점검 요청' }, 1), ' 2) 12/26 08:30 Oil Leak 점검 요청');
  assert.equal(text({}), ' 1)');
});

/* ── 양식의 칸 모양 ────────────────────────────── */
const dom = borrow('morning-meeting-mechanical-outsourced-table-v2.test.cjs', 'Element,Document,element,direct,cellAt,cellText');
Object.defineProperty(dom.Element.prototype, 'nextSibling', { get() { const list = this.parentNode?.childNodes || []; return list[list.indexOf(this) + 1] || null; } });
const HELPERS = ['getMorningMeetingDirectXmlChildren', 'getMorningMeetingRowNumber', 'getMorningMeetingCellColumn', 'getMorningMeetingColumnNumber', 'parseMorningMeetingMergeReference', 'findMorningMeetingWorksheetCellByAddress'];
const columnName = number => number <= 26 ? String.fromCharCode(64 + number) : `A${String.fromCharCode(38 + number)}`;

function sheet(rows, merges = []) {
  const doc = new dom.Document();
  const { element } = dom;
  doc.documentElement.appendChild(element(doc, 'sheetData', {}, rows.map(({ row, text = '', styles }) => element(doc, 'row', { r: row },
    Object.entries(styles).map(([column, style]) => {
      const cell = element(doc, 'c', { r: `${column}${row}`, s: style });
      if (column === 'B' && text) { const t = element(doc, 't'); t.textContent = text; cell.setAttribute('t', 'inlineStr'); cell.appendChild(element(doc, 'is', {}, [t])); }
      return cell;
    })))));
  doc.documentElement.appendChild(element(doc, 'mergeCells', {}, merges.map(ref => element(doc, 'mergeCell', { ref }))));
  return doc;
}

test('날씨 옆 빈 칸(I4:M4)에 어제 손으로 적은 날씨를 남기지 않는다', () => {
  const styles = Object.fromEntries(['B', 'G', 'H', 'I', 'J', 'N', 'O', 'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W'].map(column => [column, '1']));   // K4·L4·M4는 없는 양식
  const doc = sheet([{ row: 4, styles }], ['B4:F4']);
  const value = (address, text) => { const v = dom.element(doc, 'v'); v.textContent = text; const cell = dom.cellAt(doc, address); cell.setAttribute('t', 's'); cell.appendChild(v); };
  value('I4', '227'); value('J4', '1'); value('G4', '218');
  const context = vm.createContext({ MAIN_XML_NAMESPACE: MAIN, console });
  vm.runInContext([...HELPERS, 'applyMorningMeetingHeaderDateWeatherLayout'].map(fn).join('\n'), context);
  context.applyMorningMeetingHeaderDateWeatherLayout(doc);
  for (const address of ['I4', 'J4']) { assert.equal(dom.cellAt(doc, address).childNodes.length, 0); assert.equal(dom.cellAt(doc, address).getAttribute('t'), null); }
  assert.equal(dom.cellAt(doc, 'G4').childNodes.length, 1);   // 날씨 칸 자체는 뒤에서 새로 적는다
  delete styles.H;
  assert.throws(() => context.applyMorningMeetingHeaderDateWeatherLayout(sheet([{ row: 4, styles }])), /H4/);
});

/* 테두리 번호: 0 없음 · 1 왼쪽 굵게 · 2 가운데 · 3 오른쪽 굵게 · 4~6 아래까지 굵게 · 7 오른쪽 선이 없는 것 */
const BORDERS = [{}, { left: 'medium', bottom: 'hair' }, { bottom: 'hair' }, { right: 'medium', bottom: 'hair' },
  { left: 'medium', bottom: 'medium' }, { bottom: 'medium' }, { right: 'medium', bottom: 'medium' }, { bottom: 'hair' }];
const NORMAL = { B: 1, C: 2, AN: 2, AO: 3 }, HEAVY = { B: 4, C: 5, AN: 5, AO: 6 }, NO_RIGHT = { B: 1, C: 2, AN: 2, AO: 7 }, NONE = { B: 0, C: 0, AN: 0, AO: 0 };

async function frame(rows, { merges = [], printArea = 'A1:$AO$36', delta = 0, borders = BORDERS } = {}) {
  const { element, direct } = dom;
  const doc = sheet(rows, merges);
  const styles = new dom.Document('styleSheet');
  const side = (name, style) => element(styles, name, style ? { style } : {}, style ? [element(styles, 'color', { indexed: 64 })] : []);
  styles.documentElement.appendChild(element(styles, 'borders', { count: borders.length }, borders.map(border =>
    element(styles, 'border', {}, ['left', 'right', 'top', 'bottom', 'diagonal'].map(name => side(name, border[name]))))));
  styles.documentElement.appendChild(element(styles, 'cellXfs', { count: borders.length }, borders.map((_, index) => element(styles, 'xf', { fontId: index, borderId: index }))));
  const book = new dom.Document('workbook'), area = element(book, 'definedName', { name: '_xlnm.Print_Area', localSheetId: '0' });
  area.textContent = `'일일 발전운영현황 '!$A$1:$AO$${printArea.match(/\d+$/)[0]}`;
  book.documentElement.appendChild(element(book, 'definedNames', {}, printArea === 'A1:$AO$0' ? [] : [area]));
  const files = { 'xl/styles.xml': styles, 'xl/workbook.xml': book }, writes = [];
  const zip = { file: (name, value) => value === undefined ? { async: async () => files[name] } : writes.push(name) };
  const context = vm.createContext({ MAIN_XML_NAMESPACE: MAIN, console, parseMorningMeetingXml: value => value, XMLSerializer: class { serializeToString() { return ''; } },
    getMorningMeetingRowColumnBText: row => dom.cellText(row.childNodes.find(cell => /^B\d+$/.test(cell.getAttribute('r')))).trim() });
  vm.runInContext([...HELPERS, 'finishMorningMeetingReportFrame'].map(fn).join('\n'), context);
  const result = await context.finishMorningMeetingReportFrame(zip, doc, [], delta);
  const formats = direct(styles.documentElement.childNodes[1], 'xf'), list = direct(styles.documentElement.childNodes[0], 'border');
  const line = (address, name) => { const cell = dom.cellAt(doc, address); return cell ? direct(list[Number(formats[Number(cell.getAttribute('s'))].getAttribute('borderId'))], name)[0]?.getAttribute('style') || '' : undefined; };
  const font = address => formats[Number(dom.cellAt(doc, address).getAttribute('s'))].getAttribute('fontId');
  return { doc, result, writes, line, font, counts: [styles.documentElement.childNodes[0].getAttribute('count'), list.length, styles.documentElement.childNodes[1].getAttribute('count'), formats.length].map(Number) };
}
const REPORT = [
  { row: 22, styles: NO_RIGHT }, { row: 23, text: '▣전일 특이사항 및 금일 예정사항', styles: NO_RIGHT }, { row: 24, text: '1. 설비 운영팀', styles: NO_RIGHT }, { row: 25, text: ' ◇ 교대 파트', styles: NO_RIGHT },
  { row: 26, text: ' 1) 업무', styles: NO_RIGHT }, { row: 29, styles: HEAVY }, { row: 30, text: '6. TM 사항', styles: NORMAL }, { row: 31, text: ' ◇ 설비 운영', styles: NORMAL }, { row: 32, text: ' 1) TM', styles: NORMAL },
  { row: 33, styles: NORMAL }, { row: 34, text: ' ◇ 연료 설비', styles: NORMAL }, { row: 35, text: ' 1) TM', styles: HEAVY }, { row: 36, text: ' 2) TM', styles: HEAVY }, { row: 37, styles: NONE }];

test('바깥 굵은 선: 교대파트 오른쪽 선을 되살리고, 아래 굵은 선은 마지막으로 인쇄되는 줄에만 둔다', async () => {
  const made = await frame(REPORT);
  for (const row of [23, 24, 25, 26, 30, 35, 36]) assert.equal(made.line(`AO${row}`, 'right'), 'medium', `AO${row}`);
  assert.equal(made.line('AO22', 'right'), '');                         // 위쪽 숫자 표는 건드리지 않는다
  assert.deepEqual(['B35', 'C35', 'AO35'].map(cell => made.line(cell, 'bottom')), ['hair', 'hair', 'hair']);
  assert.deepEqual(['B36', 'C36', 'AO36'].map(cell => made.line(cell, 'bottom')), ['medium', 'medium', 'medium']);
  assert.equal(made.line('C29', 'bottom'), 'medium');                   // TM 앞 구역의 선은 그대로
  assert.deepEqual([made.line('B37', 'left'), made.line('AO37', 'right')], ['', '']);   // 인쇄 영역 밖
  assert.equal(made.font('AO26'), '7');                                 // 글꼴은 원래 칸 것
  assert.equal(made.counts[0], made.counts[1]); assert.equal(made.counts[2], made.counts[3]);
  assert.deepEqual(made.writes, ['xl/styles.xml']);
});

test('바깥 굵은 선: 줄이 늘고 준 만큼 마지막 줄을 다시 찾고, 이미 맞는 자료는 바꾸지 않는다', async () => {
  const rows = REPORT.filter(item => item.row >= 23).map(item => ({ ...item, styles: NORMAL }));
  const moved = await frame(rows, { printArea: 'A1:$AO$33', delta: 3 });
  assert.equal(moved.result.lastRow, 36);
  assert.equal(moved.line('C36', 'bottom'), 'medium');
  const right = await frame(rows.map(item => item.row === 36 ? { ...item, styles: HEAVY } : item).filter(item => item.row !== 37));
  assert.equal(right.result.changedCells, 0);
  assert.deepEqual(right.writes, []);
});

test('바깥 굵은 선: 굵은 선이 없는 양식은 그대로 두고, 인쇄 영역을 모르면 TM 줄은 건드리지 않는다', async () => {
  const thin = BORDERS.map(border => Object.fromEntries(Object.entries(border).map(([name]) => [name, 'thin'])));
  assert.equal((await frame(REPORT, { borders: thin })).result.changedCells, 0);
  const unknown = await frame(REPORT, { printArea: 'A1:$AO$0' });
  assert.equal(unknown.line('AO26', 'right'), 'medium');
  assert.equal(unknown.line('C35', 'bottom'), 'medium');
});

test('바깥 굵은 선: 5일 연휴처럼 합친 줄에 오른쪽 칸이 없으면 채워서 그린다', async () => {
  const rows = REPORT.map(item => item.row === 24 ? { ...item, styles: { B: 1, C: 2, AD: 2 } } : item.row === 26 ? { ...item, styles: { B: 1, C: 2 } } : item);
  const made = await frame(rows, { merges: ['B24:AD24', 'B26:AO26'] });
  assert.ok(made.doc.getElementsByTagNameNS(MAIN, 'mergeCell').some(item => item.getAttribute('ref') === 'B24:AO24'));
  for (const row of [24, 26]) {
    assert.equal(made.line(`AO${row}`, 'right'), 'medium');
    assert.equal(made.line(`AH${row}`, 'bottom'), 'hair');
    const columns = made.doc.getElementsByTagNameNS(MAIN, 'row').find(item => item.getAttribute('r') === String(row)).childNodes.map(cell => cell.getAttribute('r').replace(/\d+/, ''));
    assert.deepEqual(plain(columns), Array.from({ length: 40 }, (_, index) => columnName(index + 2)));
  }
});

test('바깥 굵은 선은 줄이 모두 제자리에 놓인 뒤, 시트를 저장하기 전에 맞춘다', () => {
  const build = script.slice(script.indexOf('await applyMorningMeetingOutsourcedWorkTable(\n'));
  const order = ['const totalRowDelta =', 'await finishMorningMeetingReportFrame(', 'zip.file(\n      worksheetPath,', 'await updateMorningMeetingWorkbookPrintArea('].map(text => build.indexOf(text));
  assert.ok(order.every((at, index) => at > 0 && (index === 0 || at > order[index - 1])), String(order));
});

test('바뀐 파일은 새 버전으로 부른다', () => {
  assert.match(read('index.html'), /morning-meeting-holiday-cofiring-saved-v1\.js\?[^"]*meetingCheck=20261229-v1/);
});
