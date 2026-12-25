import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

// ARM_ROLL_REPLACEMENT_V1 (2026-12-25): 10~12월 일지의 실제 표기로 확인
const root = new URL('../', import.meta.url);
const read = path => fs.readFileSync(new URL(path, root), 'utf8');
const context = { module: { exports: {} } };
vm.runInNewContext(read('maintenance/arm-roll-box-replacement-v1.js'), Object.assign(context, { globalThis: context }));
const { noteDate, findEvents } = context.module.exports;
const series = [{ key: 'armRollUnit2', target: 'armRoll', unit: 2, role: 'BO2' }];
const record = (day, shift, level, note = '') => ({ seriesKey: 'armRollUnit2', date: `2026-${day}`, shift, level,
  sourceText: `② Arm Roll Box Level : ${level}%${note ? ` (${note})` : ''}`, logId: day + shift, author: '' });
const events = (timeline, textEvents = []) => JSON.parse(JSON.stringify(findEvents({ timeline, textEvents, series })))
  .map(event => [event.date.slice(5), event.detectionReason || 'text', event.preLevel ?? null]);

test('레벨 옆에 적은 교체일을 읽는다', () => {
  assert.equal(noteDate('② Arm Roll Box LV 0% (12/22 교체)', '2026-12-21', 0), '2026-12-22', '야간 일지는 다음 날 새벽 교체');
  assert.equal(noteDate('② Arm Roll Box LV 5% (12/04 교체)', '2026-12-06', 5), '2026-12-04');
  assert.equal(noteDate('② Arm Roll Box Level : 75% (11/24 교체, 2일 교체 예정)', '2026-12-01', 75), '2026-11-24');
  assert.equal(noteDate('Arm Roll Box 0% (12/31 교체)', '2027-01-02', 0), '2026-12-31', '해가 바뀐 날짜');
});

test('예정으로 적은 날짜는 교체일로 읽지 않는다', () => {
  assert.equal(noteDate('Arm Roll Box Level : 95% (10/6 교체)', '2026-10-05', 95), '', '아직 비우기 전');
  assert.equal(noteDate('Arm Roll Box 80% (12/14 교체 예정)', '2026-12-13', 80), '');
  assert.equal(noteDate('12/14 (월) 09:00 Arm Roll Box 교체 예정', '2026-12-10', 60), '');
  assert.equal(noteDate('Arm Roll Box 0%', '2026-12-10', 0), '');
});

test('같은 교체는 한 번만, 적은 날짜로, 교체 직전 레벨과 함께 남긴다', () => {
  assert.deepEqual(events([record('12-20', 'DS', 65, '12/04 교체'), record('12-21', 'DS', 65, '12/04 교체'), record('12-21', 'NS', 0, '12/22 교체'), record('12-22', 'DS', 0, '12/22 교체')],
    [{ target: 'armRollUnit2', date: '2026-12-21', sourceText: 'Arm Roll Box 교체완료' }]),
  [['12-04', 'note-date', null], ['12-22', 'note-date', 65]]);
});

test('90% → 60%는 교체가 아니고, 0%까지 떨어진 것만 교체로 본다', () => {
  assert.deepEqual(events([record('12-13', 'NS', 90), record('12-14', 'DS', 60), record('12-17', 'DS', 60), record('12-17', 'NS', 0)]),
    [['12-17', 'level-drop', 60]]);
  // 나중에 교체일을 적어도 같은 교체다
  assert.deepEqual(events([record('12-17', 'DS', 60), record('12-17', 'NS', 0), record('12-23', 'NS', 60), record('12-24', 'DS', 65, '12/17 교체')]),
    [['12-17', 'note-date', 60]]);
});

test('조금만 줄어든 교체도 적어 둔 날짜가 있으면 남기고, 하루씩 바뀐 날짜는 잘못 적은 것으로 본다', () => {
  assert.deepEqual(events([record('11-09', 'DS', 10, '11/04 교체'), record('11-09', 'NS', 0, '11/10 교체')]), [['11-04', 'note-date', null], ['11-10', 'note-date', 10]]);
  assert.deepEqual(events([record('10-05', 'DS', 95), record('10-05', 'NS', 10, '10/6 교체'), record('10-07', 'DS', 20, '10/7 교체'), record('10-07', 'NS', 20, '10/7 교체'), record('10-08', 'DS', 15, '10/8 교체')]),
    [['10-06', 'note-date', 95]]);
});

test('PC와 휴대폰이 같은 판단을 쓰고, "교체 실시"도 완료로 본다', () => {
  for (const [html, runtime] of [['index.html', 'script.js'], ['mobile-app/index.html', 'mobile-app/mobile-runtime-v14.js']]) {
    assert.match(read(html), /\/maintenance\/arm-roll-box-replacement-v1\.js\?v=20261225-v1"/);
    const source = read(runtime);
    assert.match(source, /window\.GSArmRollBoxReplacement\s*\.?\s*findEvents\(\{/);
    assert.doesNotMatch(source, /REPLACEMENT_DROP/);
    const pattern = source.match(/\/교체\(\?:가\|를\)\?\(\?:완료\|함[^/]*\//)[0];
    const done = new RegExp(pattern.slice(1, -1));
    for (const text of ['ScrapBox교체실시', 'armrollbox교체완료', '교체하였음']) assert.ok(done.test(text), text);
    for (const text of ['교체실시예정', '교체실시요청', '교체여부확인', '배차신청완료명일교체예정']) assert.ok(!done.test(text), text);
  }
});
