// 업무일지 인계 · 취합: 이전일지 가져오기 · 파트장 취합 · 줄 표시 저장 · 교대 시각 · PC/휴대폰 연결
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { inspectVbeltAnnotations } from '../functions/_shared/diary-vbelt-confirm-v1.js';

const read = file => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const MODULE = read('maintenance/diary-handover-v1.js');
const SOURCES = { PC: read('script.js'), 휴대폰: read('mobile-app/mobile-runtime-v14.js') };
const compact = text => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, '').replace(/,(?=[)}\]])/g, '');
const plain = value => JSON.parse(JSON.stringify(value));

/* 화면 코드에서 이름으로 함수를 꺼낸다. 휴대폰 파일은 줄바꿈이 없어 닫는 괄호마다 문법이 맞는지 본다. */
function declared(source, name) {
  const start = source.search(new RegExp(`\\bfunction\\s+${name}\\s*\\(`));
  for (let end = source.indexOf('}', start); start >= 0 && end >= 0; end = source.indexOf('}', end + 1)) {
    const code = source.slice(start, end + 1);
    try { new vm.Script(`(${code}\n)`); return code; } catch (error) { if (!(error instanceof SyntaxError)) throw error; }
  }
  return '';
}

const FUNCTIONS = ['normalizeMemberLogRole', 'normalizeExistingLogEntryTime', 'parseLeadingLogTimeExpression', 'normalizeContentTimeToken',
  'extractLegacyTagFromContent', 'normalizeOisLegacyEquipmentTag', 'getMemberLogEntriesForImport', 'convertSavedNoteToEntries',
  'createMemberImportedEntry', 'resolveLogEntryId', 'createLogEntryId', 'createId', 'filterLeaderTmEntriesByRoleHierarchy',
  'isSameIssueEntry', 'isIssueEntryCategory', 'calculateLegacyContentSimilarity', 'calculateDiceSimilarity',
  'normalizeLegacyContentForComparison', 'calculateLegacyTokenSimilarity', 'createLegacyComparisonTokens', 'normalizeShiftLogApprovalStatus',
  'getUnchangedOperationShift', 'formatOperationStatusShift', 'getShiftDisplayName'];
const CODE = Object.fromEntries(Object.entries(SOURCES).map(([name, source]) => [name, FUNCTIONS.map(item => declared(source, item)).join('\n')]));

function load(name, extra = {}) {
  const box = {
    console, crypto, setTimeout, elements: {}, appState: { logs: [], editorEntries: [], memberImportSeen: {} },
    document: { addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], getElementById: () => null }, addEventListener() {}, ...extra
  };
  box.window = box;
  vm.createContext(box);
  vm.runInContext(CODE[name], box);
  vm.runInContext(MODULE, box);
  return { ...box.GSDiaryHandover, ...box.GSDiaryHandover.core, box };
}

const line = (id, content, extra = {}) => ({ id, category: '인계사항', time: '', tag: '', content, ...extra });
const diary = (role, entries, extra = {}) => ({ id: `${role}-log`, date: '2026-12-24', shift: 'DS', role, author: '시험가', status: '임시저장', entries, ...extra });
const DAY = { date: '2026-12-24', shift: 'DS' };
/* 작성창이 저장할 때 남기는 값과 다시 열 때 되살리는 값(collectEditorData · fillLogEditor와 같은 순서) */
const SAVED = ['id', 'time', 'category', 'tag', 'content', 'vBeltReplacement', 'importedFromRole', 'importedFromAuthor', 'importedFromLogId', 'importedFromEntryIndex', 'source'];
const save = (api, entries) => Array.from(entries, entry => plain({ ...Object.fromEntries(SAVED.map(name => [name, entry[name]])), ...api.marksToSave(entry) }));
function reopen(api, saved) {
  const entries = saved.map(({ id, time, category, tag, content, vBeltReplacement }) => ({ id, time, category, tag, content, vBeltReplacement }));
  api.restoreMarks(entries, { entries: saved });
  return entries;
}
const said = entries => Array.from(entries, entry => `${entry.time ? `${entry.time} ` : ''}${entry.content}`);

for (const name of Object.keys(SOURCES)) {
  /* ───────── 이전일지 가져오기 ───────── */

  test(`${name}: 시간 · TAG의 자리가 달라도 같은 줄로 본다`, () => {
    const { lineKey } = load(name);
    const same = (first, second) => assert.equal(lineKey(first), lineKey(second), JSON.stringify([first, second]));
    same(line('1', 'Soot Blower 진행', { time: '09:00' }), line('2', '09:00 Soot Blower 진행'));
    same(line('1', '누설 점검', { category: 'TM 발행', tag: '1HCB10AN001' }), line('2', '[1HCB10AN001] 누설 점검', { category: 'TM 발행' }));
    same(line('1', '1. 점검'), line('2', '점검'));
    same(line('1', '매일  확인', { category: '비고' }), line('2', '매일 확인 ', { category: '비고' }));
    for (const [first, second] of [['09:00 순찰', '15:00 순찰'], ['Atomizer #A 조절', 'Atomizer #B 조절'], ['250톤', '260톤'], ['4.5층 배관', '5층 배관']]) {
      assert.notEqual(lineKey(line('1', first)), lineKey(line('2', second)));
    }
    assert.notEqual(lineKey(line('1', '같은 글')), lineKey(line('2', '같은 글', { category: '비고' })));
  });

  test(`${name}: 앞 근무 일지의 줄을 한 번만 가져온다`, () => {
    const { previousLines, planPrevious } = load(name);
    const log = diary('BO1', [], {
      handoverEntries: [line('h1', '1. 첫 줄', { time: '15:00' }), line('h2', '제외한 줄', { excludeFromNavigatorHistory: true })],
      tmEntries: [line('t1', 'TM 글', { category: 'TM 발행', tag: '1hfe01' })],
      remarkEntries: [line('r1', '10:20~11:00 점검 예정', { category: '비고' }), line('r2', '10:20~11:00  점검 예정', { category: '비고' })]
    });
    const handover = previousLines(log, 'handover', DAY, 'BO1'), remark = previousLines(log, 'remark', DAY, 'BO1');
    assert.deepEqual(said(handover), ['15:00 첫 줄', '제외한 줄']);
    assert.deepEqual(said(remark), ['10:20~11:00 점검 예정']);
    assert.equal(handover[1].excludeFromNavigatorHistory, true);
    assert.equal(handover[0].inheritedFromDate, '2026-12-24');
    assert.equal(handover[0].importedFromLogId, 'BO1-log');
    assert.equal(handover[0].source, 'previous-shift-handover');

    const first = planPrevious([line('m', '내 줄')], handover);
    assert.deepEqual(plain(first.report), { added: 2, updated: 0, both: 0 });
    assert.deepEqual(plain(planPrevious(first.entries, previousLines(log, 'handover', DAY, 'BO1')).report), { added: 0, updated: 0, both: 0 });
    assert.equal(planPrevious([line('m', '15:00 첫 줄')], handover).report.added, 1, '손으로 옮겨 적은 줄은 다시 넣지 않는다');
  });

  test(`${name}: 비고 칸이 없는 예전 일지는 비고 글에서 줄을 나눈다`, () => {
    const { previousLines } = load(name);
    assert.deepEqual(said(previousLines(diary('BO1', [line('1', '업무')], { note: '첫 비고\n둘째 비고' }), 'remark', DAY, 'BO1')), ['첫 비고', '둘째 비고']);
  });

  test(`${name}: 앞 근무자가 고친 줄은 새 글로 바꾸고, 나도 고쳤으면 둘 다 남긴다`, () => {
    const { previousLines, planPrevious } = load(name);
    const lines = log => previousLines(log, 'handover', DAY, 'BO1');
    const before = diary('BO1', [line('a', '하나'), line('b', '둘'), line('c', '셋')]);
    const mine = planPrevious([], lines(before)).entries;
    mine[2].content = '셋 — 내가 고침';
    const after = diary('BO1', [line('a', '하나'), line('b', '둘 — 앞 근무가 고침'), line('c', '셋 — 앞 근무가 고침'), line('d', '넷')]);
    const { entries, report } = planPrevious(mine, lines(after));
    assert.deepEqual(plain(report), { added: 1, updated: 1, both: 1 });
    assert.deepEqual(said(entries), ['하나', '둘 — 앞 근무가 고침', '셋 — 내가 고침', '셋 — 앞 근무가 고침', '넷']);
    assert.deepEqual(plain(planPrevious(entries, lines(after)).report), { added: 0, updated: 0, both: 0 });
  });

  test(`${name}: 파트장 일지에서는 보직을 지키고, 보직이 다른 같은 글을 따로 가져온다`, () => {
    const { previousLines, planPrevious } = load(name);
    const log = diary('파트장', [line('1', '현장 순찰', { importedFromRole: 'TGO' }), line('2', '현장 순찰', { importedFromRole: 'BCO1' }), line('3', '파트장 글')]);
    const lines = previousLines(log, 'handover', DAY, '파트장');
    assert.deepEqual(Array.from(lines, item => item.importedFromRole), ['TGO', '파트장']);
    const { entries } = planPrevious([line('9', '현장 순찰', { importedFromRole: 'BCO1' })], lines);
    assert.equal(entries.length, 3);
  });

  /* ───────── 파트장 취합 ───────── */

  const collect = (api, mine, entries, options = {}, role = 'BCO1') => api.planMembers(mine, [{ role, lines: api.memberLines(diary(role, entries), role), known: options.known }], options);

  test(`${name}: 같은 글이 다른 시간에 있거나 #A · #B만 달라도 모두 취합한다`, () => {
    const api = load(name);
    const lines = ['09:00 Soot Blower 진행', '15:00 Soot Blower 진행', 'Atomizer #A 유량 조절', 'Atomizer #B 유량 조절', 'Bed Ash 10톤', 'Bed Ash 12톤'];
    const { entries, report } = collect(api, [], lines.map((content, index) => line(`e${index}`, content)));
    assert.deepEqual(said(entries), lines);
    assert.equal(report.added, 6);
    assert.deepEqual(Array.from(entries, entry => entry.id), ['e0', 'e1', 'e2', 'e3', 'e4', 'e5'], '줄 번호는 팀원 일지와 같게 둔다(점검이력이 같은 줄로 알아본다)');
  });

  test(`${name}: 파트장이 다듬은 글과 지운 줄을 다시 취합해도 되돌리지 않는다`, () => {
    const api = load(name);
    const source = [line('a', '하나'), line('b', '둘'), line('c', '셋')];
    const first = collect(api, [], source);
    const mine = first.entries.filter(entry => entry.content !== '셋');
    mine[1].content = '둘(다듬음)';
    const again = collect(api, mine, source, { known: first.seen.BCO1 });
    assert.deepEqual(said(again.entries), ['하나', '둘(다듬음)']);
    assert.deepEqual(plain(again.report), { added: 0, updated: 0, both: 0, edited: 1, removed: 1 });
    const button = collect(api, again.entries, source, { known: again.seen.BCO1, restore: true });
    assert.deepEqual(said(button.entries), ['하나', '둘(다듬음)', '셋'], '보직 버튼은 지운 줄도 다시 넣는다');
  });

  test(`${name}: 팀원이 고친 줄은 새 글로 바꾸고, 파트장도 고쳤으면 둘 다 남기고, 팀원이 지운 줄은 뺀다`, () => {
    const api = load(name);
    const first = collect(api, [], [line('a', '250톤에서 260톤으로'), line('b', '둘'), line('c', '셋'), line('d', '넷')]);
    first.entries[1].content = '둘(파트장)';
    first.entries[3].content = '넷(파트장)';
    const next = collect(api, first.entries, [line('a', '250톤에서 230톤으로'), line('b', '둘(팀원)')], { known: first.seen.BCO1 });
    assert.deepEqual(said(next.entries), ['250톤에서 230톤으로', '둘(파트장)', '둘(팀원)', '넷(파트장)']);
    assert.deepEqual([next.report.updated, next.report.both], [1, 1]);
    assert.equal(new Set(next.entries.map(entry => entry.id)).size, 4);
    const stable = collect(api, next.entries, [line('a', '250톤에서 230톤으로'), line('b', '둘(팀원)')], { known: next.seen.BCO1 });
    assert.deepEqual([stable.report.added, stable.report.updated, stable.report.both], [0, 0, 0]);
  });

  test(`${name}: 파트장이 직접 쓴 줄과 앞 근무에서 가져온 줄은 취합해도 남는다`, () => {
    const api = load(name);
    const typed = line('L1', '파트장이 쓴 줄', { importedFromRole: 'BCO1', source: 'leader-role-manual' });
    const [carried] = api.previousLines(diary('파트장', [line('p1', '앞 근무 줄', { importedFromRole: 'BCO1' })]), 'handover', { date: '2026-12-23', shift: 'NS' }, '파트장');
    const { entries } = collect(api, [typed, carried], [line('a', '하나')]);
    assert.deepEqual(said(entries), ['파트장이 쓴 줄', '앞 근무 줄', '하나']);
    const paired = collect(api, [carried], [line('b1', '앞 근무 줄', { source: 'previous-shift-handover', inheritedFromDate: '2026-12-23', inheritedFromShift: 'NS', importedFromEntryId: 'p1' })]);
    assert.equal(paired.entries.length, 1, '팀원도 같은 줄을 이어받았으면 한 줄만 둔다');
    assert.equal(paired.entries[0].inheritedFromDate, '2026-12-23');
  });

  test(`${name}: 발행은 구분 · 설비가 같을 때만 위 보직과 같은 것으로 본다`, () => {
    const { box, memberLines } = load(name);
    const issue = (id, content, tag, category = 'TM 발행') => line(id, content, { tag, category });
    const upper = memberLines(diary('BCO1', [issue('u1', '#1 BLR Soot Blower #A Gland Packing 누설 점검 요청', '1HCB10AN001'), issue('u2', 'Coal Feeder Belt 사행 조정', '1HFB20AF002', 'BM 발행')]), 'BCO1');
    const lower = memberLines(diary('BO1', [
      issue('l1', '#1 BLR Soot Blower #A Gland Packing 누설 점검 요청함', '1HCB10AN001'),
      issue('l2', '#1 BLR Soot Blower #B Gland Packing 누설 점검 요청', '1HCB20AN001'),
      line('l3', '[1HCB30AN001] #1 BLR Soot Blower #C Gland Packing 누설 점검 요청', { category: 'TM 발행' }),
      issue('l4', 'Coal Feeder Belt 사행 조정', '1HFB20AF002', 'CM 발행'),
      issue('l5', 'Coal Feeder Belt 사행 조정', '1HFB20AF002', 'BM 발행')
    ]), 'BO1');
    const kept = box.filterLeaderTmEntriesByRoleHierarchy([...upper, ...lower]);
    assert.deepEqual(Array.from(kept, entry => entry.id), ['u1', 'u2', 'l2', 'l3', 'l4']);
    assert.ok(kept.every(entry => [...upper, ...lower].includes(entry)), '같은 객체를 돌려준다');
    const twoB = [...upper, ...memberLines(diary('BCO2', [issue('x', '#1 BLR Soot Blower #A Gland Packing 누설 점검 요청', '1HCB10AN001')]), 'BCO2')];
    assert.equal(box.filterLeaderTmEntriesByRoleHierarchy(twoB).length, 2, 'BCO1과 BCO2가 똑같이 적으면 한 번만');
  });

  /* ───────── 표시 저장 · 되살리기 ───────── */

  test(`${name}: 저장하고 다시 열어도 앞 근무에서 가져온 줄로 남고, 고친 줄은 이번 근무 줄이 된다`, () => {
    const api = load(name);
    const before = () => api.previousLines(diary('BO1', [line('a', '1호기 석회석 25톤 입고'), line('b', '20톤 입고 예정'), line('c', 'V-belt 교체')]), 'handover', DAY, 'BO1');
    const mine = api.planPrevious([line('n', '새 줄', { source: 'member-manual' })], before()).entries;
    mine[2].content = '20톤 입고 완료';
    mine[3].vBeltReplacement = { confirmed: true };
    let saved = save(api, mine);
    for (let round = 0; round < 2; round += 1) {
      assert.deepEqual(saved.map(entry => [entry.content, entry.source, entry.inheritedFromDate || '', entry.importedFromLogId || '']), [
        ['새 줄', 'member-manual', '', ''],
        ['1호기 석회석 25톤 입고', 'previous-shift-handover', '2026-12-24', 'BO1-log'],
        ['20톤 입고 완료', 'edited-handover', '', ''],
        ['V-belt 교체', 'edited-handover', '', '']
      ]);
      assert.equal(saved[0].importedKey, undefined);
      const opened = reopen(api, saved);
      assert.deepEqual(plain(api.planPrevious(opened, before()).report), { added: 0, updated: 0, both: 0 });
      saved = save(api, opened);
    }
  });

  test(`${name}: 파트장이 다듬은 줄은 팀원 일지에서 왔다는 표시와 앞 근무 표시를 그대로 둔다`, () => {
    const api = load(name);
    const { entries } = collect(api, [], [line('a', '이어받은 줄', { inheritedFromDate: '2026-12-23', inheritedFromShift: 'NS', source: 'previous-shift-handover', importedFromLogId: 'old-log' })]);
    entries[0].content = '이어받은 줄(다듬음)';
    const [saved] = save(api, entries);
    assert.deepEqual([saved.source, saved.inheritedFromDate, saved.importedFromLogId], ['member-import', '2026-12-23', 'old-log']);
  });

  test(`${name}: 비고 · 지시사항은 글 앞의 시간을 떼지 않고, 따로 떨어진 시간은 다시 붙인다`, () => {
    const { box } = load(name);
    for (const category of ['비고', '지시사항']) {
      for (const content of ['10:20~11:00 점검 예정', '12/25 08:00 소방 점검', '[주의] 밸브 조작 금지']) {
        const same = box.normalizeExistingLogEntryTime(line('1', content, { category }));
        assert.deepEqual([same.time, same.content], ['', content]);
      }
      assert.equal(box.normalizeExistingLogEntryTime(line('1', '유동사 입고', { category, time: '14:00' })).content, '14:00 유동사 입고');
      assert.equal(box.normalizeExistingLogEntryTime(line('1', '14:00 유동사 입고', { category, time: '14:00' })).content, '14:00 유동사 입고');
    }
    assert.equal(box.normalizeExistingLogEntryTime(line('1', '14:00 순찰')).time, '14:00');
    for (const content of ['154kV T/L Back-Up Voltage Fail 발생', '250톤에서 230톤으로 조정', '1000톤 입고']) {
      assert.deepEqual([content, ''], [box.normalizeExistingLogEntryTime(line('1', content)).content, box.normalizeExistingLogEntryTime(line('1', content)).time], '숫자로 시작하는 글을 시간으로 읽지 않는다');
    }
    assert.deepEqual(Array.from(box.getMemberLogEntriesForImport(diary('BO1', [], { remarkEntries: [line('1', '유동사 입고', { category: '비고', time: '14:00' })] })), entry => entry.content), ['14:00 유동사 입고']);
  });

  test(`${name}: BO1 · BO2의 안 고친 앞 근무 측정값만 어느 근무 값인지 알려 준다`, () => {
    const { box } = load(name);
    const status = { inheritedFromDate: '2026-12-23', inheritedFromShift: 'NS', updatedAt: '' };
    assert.equal(box.getUnchangedOperationShift(status, 'BO1'), '12/23 N/S');
    assert.equal(box.getUnchangedOperationShift({ ...status, updatedAt: '2026-12-24T01:00:00Z' }, 'BO1'), '');
    assert.equal(box.getUnchangedOperationShift({ ...status, inheritedFromDate: '' }, 'BO2'), '');
    assert.equal(box.getUnchangedOperationShift(status, 'TO'), '');
  });

  /* ───────── 어느 근무 일지인지 묻기 ───────── */

  function clockwork(at, { shown, logs = [], answer }) {
    const asked = [], now = new Date(`2026-12-24T${at}:00`);
    class Clock extends Date { constructor(...args) { super(...(args.length ? args : [now.getTime()])); } static now() { return now.getTime(); } }
    const night = now.getHours() >= 19 || now.getHours() < 7;
    const timers = [];
    const api = load(name, {
      Date: Clock, setInterval: work => timers.push(work), appState: { logs, editorEntries: [], selectedDate: new Date('2026-12-24T00:00:00'), selectedShift: shown },
      document: { addEventListener: (type, work) => { if (type === 'DOMContentLoaded') work(); }, querySelector: () => null },
      formatInputDate: date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`,
      getCurrentShiftContext: () => ({ date: new Date('2026-12-24T00:00:00'), shift: night ? 'NS' : 'DS' }),
      getPreviousShiftContext: (date, shift) => (shift === 'NS' ? { date, shift: 'DS' } : { date: '2026-12-23', shift: 'NS' }),
      getScheduledPart: (date, shift) => `${shift}조`, moveSelectedDateToToday: async () => { asked.push('화면 이동'); },
      showCompactConfirm: async options => { asked.push(options.message); return answer; }
    });
    return { ask: preset => api.chooseShift(preset), asked };
  }

  test(`${name}: 교대 직후 앞 근무 일지가 없을 때와 지난 근무에 머문 화면에서만 묻는다`, async () => {
    const day = [{ date: '2026-12-24', shift: 'DS', role: 'BO1' }];
    let c = clockwork('19:10', { shown: 'NS', answer: false });
    assert.deepEqual(plain(await c.ask({ role: 'BO1' })), { role: 'BO1', date: '2026-12-24', shift: 'DS', team: 'DS조' });
    assert.match(c.asked[0], /방금 12\/24 N\/S 근무로 바뀌었습니다\.\n12\/24 D\/S BO1 업무일지는 아직 없습니다\./);
    c = clockwork('19:10', { shown: 'NS', logs: day, answer: true });
    assert.equal(await c.ask({ role: 'BO1' }), undefined);
    c = clockwork('20:10', { shown: 'NS', answer: true });
    assert.equal(await c.ask({ role: 'BO1' }), undefined);
    c = clockwork('20:10', { shown: 'DS', answer: true });
    assert.deepEqual(plain(await c.ask({ role: 'BO1' })), { role: 'BO1', date: '2026-12-24', shift: 'NS', team: 'NS조' });
    assert.match(c.asked[0], /화면에는 아직 12\/24 D\/S 근무가 떠 있습니다/);
    assert.equal(c.asked[1], '화면 이동');
    c = clockwork('19:10', { shown: 'NS', answer: null });
    assert.equal(await c.ask({ role: 'BO1' }), null, '창을 닫으면 아무 일지도 열지 않는다');
    assert.deepEqual([(await clockwork('15:00', { shown: 'DS' }).ask({ role: 'BO1' }))], [undefined]);
  });

  /* ───────── 화면 코드 연결 ───────── */

  test(`${name}: 작성창이 공용 파일을 쓰고, 예전 가져오기 코드는 남아 있지 않다`, () => {
    const source = compact(SOURCES[name]);
    for (const text of ['GSDiaryHandover?.restoreMarks(appState.editorEntries,log)', 'GSDiaryHandover?.marksToSave(entry)', 'operationStatusInherited:', 'memberImportSeen:savingRole==="파트장"',
      'runDiaryHandover("importPrevious","remark")', 'runDiaryHandover("importPrevious","handover")', 'runDiaryHandover("importPrevious","instruction")', 'runDiaryHandover("importAllMembers"', 'runDiaryHandover("importMember"', 'dismissResult=false']) {
      assert.ok(source.includes(text), text);
    }
    for (const gone of ['loadPreviousShiftHandoverEntriesForCurrentEditor', 'getPreviousShiftHandoverEntries', 'importMemberLogByRole', 'importAllMemberLogs(', 'removeImportedEntriesForMemberLog', 'isSameOrSimilarMemberEntry', 'loadPreviousShiftInstructionEntriesForCurrentEditor']) {
      assert.ok(!source.includes(gone), gone);
    }
  });

  test(`${name}: 파트장이 TO · BO1 · BO2 칸에 가져오거나 직접 쓴 줄은 다시 열 때 빼지 않는다`, () => {
    assert.match(compact(SOURCES[name]), /ISSUE_ONLY_ROLES\.includes\(sourceRole\)&&!isIssueCategory\(entry\.category\)&&!entry\.importedKey&&entry\.source!=="leader-role-manual"/);
  });
}

test('서버는 안 고친 앞 근무 줄만 옮겨 온 줄로 본다', () => {
  const api = load('PC');
  const [untouched, edited] = api.previousLines(diary('BO1', [line('a', '하나'), line('b', '둘')]), 'handover', DAY, 'BO1');
  edited.content = '둘(고침)';
  const entries = save(api, [untouched, edited]).map(entry => ({ ...entry, vBeltReplacement: { version: 1, confirmed: false } }));
  const { records } = inspectVbeltAnnotations({ id: 'my-log', log_json: JSON.stringify({ id: 'my-log', entries }) });
  assert.deepEqual(records.map(record => record.copied), [true, false]);
});

test('공용 파일을 화면 코드보다 먼저 불러오고, 작성창 · 상세보기에서는 운영 알림을 숨긴다', () => {
  for (const [file, runtime] of [['index.html', 'src="script.js?'], ['mobile-app/index.html', 'src="/mobile-app/mobile-runtime-v14.js?']]) {
    const html = read(file), at = html.indexOf('<script src="/maintenance/diary-handover-v1.js?v=');
    assert.ok(at > 0 && at < html.indexOf(runtime), file);
  }
  assert.match(read('maintenance/diary-safe-save-v1.css'), /:has\(:is\(#logEditorModal, #logDetailModal\)\.is-open\) :is\(#mainNotificationRail, #mainNotificationRailLauncher\) \{ display: none !important; \}/);
});
