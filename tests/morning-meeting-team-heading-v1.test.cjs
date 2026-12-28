'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

// TEAM_TODAY_HEADING_V1 (2026-12-29): 안전팀 자료의 '◇ 금일사항 (날짜)' 제목이 최종 엑셀의 '◇ 전일 특이사항(날짜)' 아래에 한 번 더 나왔다.
const source = fs.readFileSync(path.resolve(__dirname, '..', 'script.js'), 'utf8');
const start = source.indexOf('function normalizeMorningMeetingText(');
const end = source.indexOf('function bindMorningMeetingPreviewEditing(', start);
assert.ok(start >= 0 && end > start);
const context = vm.createContext({ console, window: {}, document: { getElementById: () => null } });
vm.runInContext(source.slice(start, end), context);

const DONE = ['1. 예시 점검 완료 (3개소)', '2. 예시 난간 보수 공사', '3. 예시 평가 - 2차 실시'];
const PLAN = ['1. 예시 계획 수립', '2. 예시 평가 결과 보고'];
const read = (body, team = '안전팀') => context.extractMorningMeetingTeamSections(
  ['일일업무_2026.12.28', '', `2. ${team}`, '', ...body, '', '◇ 예정사항 (26.12.29)', ...PLAN], team);
const numbered = lines => lines.map(line => line.replace(/^(\d+)\. /, '$1) ')).join('\n');

test('금일사항 제목으로 적은 자료도 다른 팀처럼 내용만 가져온다', () => {
  const standard = read(['◇ 전일 특이사항 (26.12.28)', ...DONE]);
  assert.equal(standard.previousText, numbered(DONE));
  for (const heading of ['◇ 금일사항 (26.12.28)', '◇금일 사항(26.12.28)', '◆ 금일 특이사항', '▣ 금일사항: 26.12.28', '금일사항']) {
    const result = read([heading, ...DONE]);
    assert.equal(result.previousText, standard.previousText, heading);
    assert.equal(result.previousCount, 3, heading);
    assert.equal(result.scheduleText, numbered(PLAN), heading);
  }
});

test('전일 특이사항이 비어 있고 금일사항만 있을 때도 제목이 겹치지 않는다', () => {
  assert.equal(read(['◇ 전일 특이사항 (26.12.28)', '', '◇ 금일사항 (26.12.28)', ...DONE]).previousText, numbered(DONE));
});

test('전일과 금일을 나눠 적은 자료는 섞이지 않게 제목을 남긴다', () => {
  const result = read(['◇ 전일 특이사항 (26.12.27)', '1. 예시 설비 확인', '◇ 금일사항 (26.12.28)', DONE[0]]);
  assert.equal(result.previousText, ['1) 예시 설비 확인', '◇ 금일사항 (26.12.28)', numbered([DONE[0]])].join('\n'));
});

test('금일로 시작하는 업무 내용은 지우지 않는다', () => {
  for (const line of ['금일 사항 점검 결과 보고', '1. 금일사항 (26.12.28)', '금일 특이사항 없음', '금일 작업허가 3건']) {
    assert.equal(read([line, ...DONE]).previousCount, 4, line);
  }
  assert.equal(read([]).previousText, '');
});
