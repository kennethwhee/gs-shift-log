'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

// FINAL_XLSX_SAFE_TEXT_V1 (2026-12-29): 팀 자료에 눈에 보이지 않는 제어 글자가 섞이면 최종 엑셀이 '내용에 문제가 있습니다'로 열린다.
const source = fs.readFileSync(path.resolve(__dirname, '..', 'script.js'), 'utf8');
const cut = (from, to) => { const start = source.indexOf(from), end = source.indexOf(to, start); assert.ok(start >= 0 && end > start, from); return source.slice(start, end); };
const context = vm.createContext({ MAIN_XML_NAMESPACE: 'main' });
vm.runInContext(cut('function cleanMorningMeetingWorkbookText(', '/* ====='), context);
const clean = (...texts) => {
  let writes = 0;
  const nodes = texts.map(value => ({ get textContent() { return value; }, set textContent(next) { writes += 1; value = next; } }));
  const count = context.cleanMorningMeetingWorkbookText({ getElementsByTagNameNS: (space, name) => space === 'main' && name === 't' ? nodes : [] });
  assert.equal(writes, count);
  return { texts: nodes.map(node => node.textContent), count };
};

test('XML에 쓸 수 없는 글자만 빼고 줄 나눔은 빈칸으로 바꾼다', () => {
  assert.deepEqual(clean('예시 공사 완료\u000b(3개소)', '점검\u000c완료', '\u0001A\u0008B\u001fC', '끝\ufffe\uffff'),
    { texts: ['예시 공사 완료 (3개소)', '점검 완료', 'ABC', '끝'], count: 4 });
});

test('정상 글은 한 글자도 바꾸지 않는다', () => {
  const texts = ['', ' 1) 예시 점검 (3개소)', '가\n나\t다\r라', '℃ ㎥ ① ◇ “따옴표” ’26년 &<>"', '👷 작업', '\u00a0\u200b'];
  assert.deepEqual(clean(...texts), { texts, count: 0 });
});

test('반쪽만 남은 이모지는 빼고 온전한 이모지는 둔다', () => {
  assert.deepEqual(clean('작업 \ud83d', '\udc77\udc77 끝', '👷\ud83d👷'), { texts: ['작업 ', ' 끝', '👷👷'], count: 3 });
});

test('공유 문자열과 시트를 저장하기 직전에 모두 거친다', () => {
  const flush = cut('async function flushMorningMeetingSharedStrings(', 'function getMorningMeetingCellTextFromXml(');
  assert.ok(flush.indexOf('cleanMorningMeetingWorkbookText(') > 0 && flush.indexOf('cleanMorningMeetingWorkbookText(') < flush.indexOf('zip.file('));
  const create = cut('async function createMorningMeetingWorkbook()', 'function bindMorningMeetingTemplateUpload()');
  const table = create.indexOf('await applyMorningMeetingOutsourcedWorkTable('), cleaned = create.indexOf('cleanMorningMeetingWorkbookText(', table), saved = create.indexOf('zip.file(', table);
  assert.ok(table > 0 && cleaned > table && saved > cleaned, '표까지 다 그린 뒤, 시트를 저장하기 전');
});
