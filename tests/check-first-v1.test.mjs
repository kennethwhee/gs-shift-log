// 효율팀 > 기동/정지 > 새 기동 계획 창: 먼저 지금 조건 확인(CHECK_FIRST_V1, 12-24)
// 사용자 17:50 '여기서 새 계획을 입력하려는데 현재 기동 조건을 알 수 없어서 확인을 한번 하고 갈 수 있게 하는 게 낫지 않을까?'
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = path => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const view = read('efficiency/startup-shutdown.js');
const css = read('efficiency/startup-shutdown.css');
const cond = read('efficiency/startup-condition.js');
const dialog = view.slice(view.indexOf('function situationDialog('), view.indexOf('function templateDialog('));

test('stale (over 30 min) or missing values → a "check first" panel before the picker (startup only); company-PC work only on click', () => {
  assert.match(dialog, /\$\{shutdown \? '' : '<section class="ssp-situ-gate" data-situ-gate hidden aria-live="polite" aria-label="지금 조건 확인"><\/section>'\}\s*<div class="ssp-situ-rows">/, '정지 창에는 없음');
  assert.match(dialog, /<button type="button" class="ssp-situ-skip" data-situ-skip hidden>확인 없이 고르기<\/button>/);
  assert.match(dialog, /const isFresh = report => \{ const hours = behindHours\(report\); return hours !== null && hours <= 0\.5; \};/, '값 없음(null)은 오래된 것으로');
  assert.match(dialog, /const needsCheck = snap => Boolean\(C\?\.fetch && snap\?\.canFetch\) && !isFresh\(snap\.report\);/, '로그인한 PC에서만');
  assert.match(dialog, /if \(!picked && needsCheck\(snap\)\) \{ setGate\(snap\.busy \? 'checking' : 'ask'\); \(snap\.busy \? \$\('skip'\) : \$\('check'\)\)\?\.focus\(\); return; \}/,
    '창을 연 뒤 저장된 값(GET)만 보고 정함 — 이미 읽는 중이면 바로 확인 중');
  assert.match(dialog, /title\.textContent = `새 \$\{word\} 계획 — 먼저 지금 조건을 확인할까요\?`;/);
  assert.match(dialog, /<button type="button" class="ssp-primary" data-situ-check>\$\{gate === 'failed' \? '다시 확인하기' : '지금 조건 확인하기'\}<\/button>/);
  assert.match(dialog, /if \(event\.target\.closest\('\[data-situ-check\]'\)\) \{ event\.preventDefault\(\); void runCheck\(\); return; \}/);
  assert.match(dialog, /if \(event\.target\.closest\('\[data-situ-skip\]'\)\) \{ event\.preventDefault\(\); setGate\(''\); focusPick\(\); return; \}/);
  // 확인 = 기동 조건 탭과 같은 fetch(사용자가 누를 때만), 끝나면 새 값이면 고르기로(지금 조건으로 골라 둠), 아니면 '확인하지 못했습니다'
  assert.match(dialog, /async function runCheck\(\) \{\s*if \(!C\?\.fetch\) return;\s*setGate\('checking'\);\s*try \{ await C\.fetch\(\); \}/);
  assert.match(dialog, /if \(snap\.busy\) return; \/\/ 다른 곳/);
  assert.match(dialog, /if \(isFresh\(snap\.report\)\) \{ setGate\(''\); focusPick\(\); \}[^\n]*\n\s*else \{ setGate\('failed'\); \$\('check'\)\?\.focus\(\); \}/);
  assert.match(dialog, /if \(gate === 'checking' && !event\.detail\?\.busy\) root\.setTimeout\(finishCheck, 0\);/, '마지막 판단(analyse) 뒤에 봄');
  assert.match(dialog, /if \(shutdown \|\| busy \|\| gate \|\| !chosen\(\) \|\| \$\('create'\)\.disabled\) return;/, '확인 칸에서는 [다음 →]·Enter도 막음');
  assert.match(cond, /fetch: \(\) => fetchNow\(\),/, '창은 [기동 조건] 탭의 가져오기를 그대로 씀');
  assert.match(cond, /forceRefresh: false/, '지난 날짜는 다시 읽지 않음');
});

test('the confirm step warns about old values and can check there; once confirmed the choice is kept (difference shown instead)', () => {
  assert.match(dialog, /function staleNote\(report\) \{\s*if \(isFresh\(report\)\) return '';/);
  assert.match(dialog, /전 값으로 판단했습니다 — 지금과 다를 수 있습니다\./);
  assert.match(dialog, /<p>\$\{verdict === 'none' \? why : basis\}<\/p>\s*\$\{staleNote\(report\)\}/);
  assert.match(dialog, /confirming = true;\s*picked = true;/, '확인 단계까지 온 기준은 사용자 선택');
  // 지금 조건 줄 단추 이름도 같은 말로
  assert.match(dialog, /refresh\.textContent = condition\?\.busy \? '확인 중…' : '지금 조건 확인';/);
  // [← 다시 고르기] 머리 글 = 처음 글(PICKER_TIDY_V1 때 바뀐 글)
  assert.match(dialog, /const PICK_TITLE = `새 \$\{word\} 계획 — 어떤 상황인가요\?`, PICK_SUB = '상황과 기준을 고르면 커브와 주요 작업이 채워진 계획이 열립니다\./);
  assert.match(dialog, /title\.textContent = PICK_TITLE;\s*sub\.textContent = PICK_SUB;/);
  assert.doesNotMatch(dialog, /상황을 고르면 기준 커브와 주요 작업이 채워진 계획이 열립니다/, '예전 글은 없음');
});

test('CSS: the panel hides the rows and [다음 →], orange when asking, blue with a spinner while checking; versions', () => {
  const part = css.slice(css.indexOf('/* CHECK_FIRST_V1'));
  assert.match(part, /\.ssp-situ-box\.is-gate :is\(\.ssp-situ-rows, \[data-situ-create\], \[data-situ-back\]\) \{ display: none; \}/);
  assert.match(part, /\.ssp-situ-gate \{[^}]*border-left: 5px solid #ea580c;[^}]*background: #fff7ed; \}/);
  assert.match(part, /\.ssp-situ-gate\.is-busy \{[^}]*background: #eff6ff; \}/);
  assert.match(part, /@keyframes ssp-situ-spin/);
  assert.match(part, /@media \(prefers-reduced-motion: reduce\)/);
  for (const page of ['index.html', 'mobile-app/index.html']) {
    const html = read(page);
    assert.match(html, /\/efficiency\/startup-shutdown\.css\?v=20261225-v64/);
    assert.match(html, /\/efficiency\/startup-shutdown\.js\?v=20261225-v64/);
    assert.match(html, /\/efficiency\/shutdown-plan\.js\?v=20261224-v20/);
  }
});
