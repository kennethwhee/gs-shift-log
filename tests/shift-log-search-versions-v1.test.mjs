// [조회] · 오전회의: 같은 근무의 일지가 여기에도 있고 예전 시스템 사본으로도 있을 때 무엇을 보여 주는가
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = file => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

/* 이름이 같은 함수가 여러 번 나오면 마지막 것이 실제로 쓰인다. */
function functionText(source, name, start = source.lastIndexOf(`function ${name}(`)) {
  assert.notEqual(start, -1, name);
  const end = (from, open, close) => {
    let depth = 0;
    for (let at = from; ; at += 1) {
      if (source[at] === open) depth += 1;
      else if (source[at] === close && (depth -= 1) === 0) return at + 1;
    }
  };
  const bodyAt = source.indexOf('{', end(source.indexOf('(', start), '(', ')'));
  return source.slice(start, end(bodyAt, '{', '}'));
}

function page(source) {
  const box = vm.createContext({
    normalizeMemberLogRole: role => String(role || '').trim(),
    isReadOnlyLegacyShiftLog: log => /^(ois-)?legacy(-|$)/.test(String(log?.source || '').toLowerCase())
  });
  for (const name of ['getShiftLogGroupKey', 'isShiftLogWrittenHere', 'removeDuplicateSearchLogs', 'selectSearchLogs', 'createSearchOriginalTagHtml']) {
    vm.runInContext(functionText(source, name), box);
  }
  return box;
}

const at = { date: '2026-12-31', shift: 'NS', role: 'BO1' };
/* 예전 시스템 사본 · 가져온 그대로인 일지 · 가져온 뒤 작성창에서 고친 일지 · 결재만 한 일지 · 따로 쓴 일지 */
const copy = (text, extra = {}) => ({ ...at, id: 'legacy-7', legacyDiaryId: '7', source: 'legacy', status: '결재완료', text, ...extra });
const imported = (text, extra = {}) => ({ ...at, id: 'legacy-7', legacyDiaryId: '7', source: 'shared-d1', text, ...extra });
const edited = (text, extra = {}) => ({ ...at, id: 'legacy-7', source: 'shared-d1', text, ...extra });
const approved = text => imported(text, { writtenHereAt: '2027-01-01T00:00:00Z' });
const separate = (text, extra = {}) => ({ ...at, id: 'own-1', source: 'shared-d1', text, ...extra });

for (const [name, source, html] of [
  ['PC', read('script.js'), read('index.html')],
  ['휴대폰', read('mobile-app/mobile-runtime-v14.js'), read('mobile-app/index.html')]
]) {
  const p = page(source);
  /* 결과를 '여기 글' · '사본 글' · '사본 글 (원본)' 으로 읽는다. */
  const found = (logs, word = '') => [...p.selectSearchLogs(logs, log => log.text.includes(word))]
    .map(log => `${log.source === 'shared-d1' ? '여기' : '사본'} ${log.text}${log.hasWrittenLog ? ' (원본)' : ''}`);

  test(`${name}: 가져온 뒤 여기서 고친 일지는 고친 글이 한 번만 나온다`, () => {
    for (const log of [edited('정지 → 재기동'), approved('정지 → 재기동')]) {
      assert.deepEqual(found([log, copy('정지')]), ['여기 정지 → 재기동']);
      assert.deepEqual(found([log, copy('정지')], '정지'), ['여기 정지 → 재기동']);
      assert.deepEqual(found([log, copy('정지')], '재기동'), ['여기 정지 → 재기동']);
    }
  });

  test(`${name}: 찾는 글이 예전 시스템에만 있으면 그 일지를 원본이라고 표시해서 보여 준다`, () => {
    const logs = [edited('재기동'), copy('Trip 발생')];
    assert.deepEqual(found(logs, 'Trip'), ['사본 Trip 발생 (원본)']);
    assert.deepEqual(found(logs, '없는 글'), []);
    assert.equal(logs[1].hasWrittenLog, undefined, '받아 둔 일지는 바꾸지 않는다');
  });

  test(`${name}: 가져온 그대로인 일지는 전처럼 예전 시스템 글이 한 번만 나온다`, () => {
    assert.deepEqual(found([imported('가져온 글'), copy('가져온 글과 나중에 더 적은 글')]), ['사본 가져온 글과 나중에 더 적은 글']);
    assert.deepEqual(found([imported('가져온 글', { id: 'own-1' }), copy('가져온 글')]), ['사본 가져온 글'], '번호가 달라도 두 번 나오지 않는다');
    assert.deepEqual(found([imported('여기에만 있는 줄'), copy('가져온 글')], '여기에만'), []);
  });

  test(`${name}: 여기서 따로 쓴 일지는 예전 시스템 일지와 함께 나온다`, () => {
    assert.deepEqual(found([separate('따로 쓴 글'), copy('예전 글')]), ['여기 따로 쓴 글', '사본 예전 글 (원본)']);
    assert.deepEqual(found([separate('따로 쓴 글'), copy('예전 글')], '예전'), ['사본 예전 글 (원본)']);
  });

  test(`${name}: 한쪽에만 있는 일지와 구교대 일지는 그대로 나온다`, () => {
    assert.deepEqual(found([separate('1월부터 직접 쓴 글')]), ['여기 1월부터 직접 쓴 글']);
    assert.deepEqual(found([imported('사본을 못 받은 날')]), ['여기 사본을 못 받은 날']);
    assert.deepEqual(found([copy('여기 일지를 지운 날')]), ['사본 여기 일지를 지운 날']);
    assert.deepEqual(found([edited('다른 보직', { role: 'BO2', id: 'x' }), copy('예전 글')]), ['여기 다른 보직', '사본 예전 글']);
    const ois = text => ({ date: '2022-03-01', shift: 'D', role: 'BO1', id: `ois-${text}`, source: 'ois-legacy', text });
    assert.deepEqual(found([ois('가'), ois('나'), ois('나')]), ['사본 가', '사본 나'], '같은 번호만 한 번으로 줄인다');
  });

  test(`${name}: 오전회의도 여기서 고친 일지를 쓴다`, () => {
    const texts = logs => [...p.removeDuplicateSearchLogs(logs)].map(log => log.text);
    assert.deepEqual(texts([edited('L : 231℃'), copy('L : 213℃')]), ['L : 231℃']);
    assert.deepEqual(texts([approved('L : 231℃'), copy('L : 213℃')]), ['L : 231℃']);
    assert.deepEqual(texts([imported('가져온 글'), copy('예전 글')]), ['예전 글']);
    assert.deepEqual(texts([separate('따로 쓴 글'), copy('예전 글')]), ['따로 쓴 글', '예전 글']);
    // 여기 일지가 앞에 와야 사본에 밀리지 않는다.
    const loader = functionText(source, 'requestShiftLogs').replace(/\s+/g, '');
    assert.match(loader, /combinedLogs=\[\.\.\.matchingCurrentLogs,\.\.\.matchingLegacyLogs\]/);
    assert.match(loader, /removeDuplicateSearchLogs\(combinedLogs\)/);
  });

  test(`${name}: [조회]와 결과 화면에 연결돼 있다`, () => {
    const search = functionText(source, 'runSearch', source.indexOf('function runSearch(')).replace(/\s+/g, '');
    assert.match(search, /matchedLogs=selectSearchLogs\(\[\.\.\.appState\.logs,\.\.\.legacySearchLogs\],/);
    assert.doesNotMatch(search, /removeDuplicateSearchLogs/);

    assert.equal(p.createSearchOriginalTagHtml(copy('예전 글')), '');
    assert.match(p.createSearchOriginalTagHtml({ hasWrittenLog: true }), /class="search-original-tag"[^>]*>이전일지 원본</);
    for (const screen of ['renderSearchResults', 'createMobileSearchCardHtml']) {
      const start = screen === 'renderSearchResults' ? source.indexOf(`function ${screen}(`) : source.lastIndexOf(`function ${screen}(`);
      assert.match(functionText(source, screen, start).replace(/\s+/g, ''), /\$\{createSearchOriginalTagHtml\(log\)\}/, screen);
    }
    assert.match(html, /diarySearch=20261225-v1/);
    assert.match(html, /diary-safe-save-v1\.css\?v=20261225-v4/);
  });
}

test('표시 모양은 PC와 휴대폰이 같이 쓰는 파일에 있다', () => {
  assert.match(read('maintenance/diary-safe-save-v1.css'), /\.search-original-tag \{/);
});
