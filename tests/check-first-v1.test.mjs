// 효율팀 > 기동/정지 > 새 기동 계획 창: 먼저 지금 조건 확인(CHECK_FIRST_V1, 12-24) → 12-29 NOW_CARD_V1로 바뀜
// 12-24 사용자 17:50 '현재 기동 조건을 알 수 없어서 확인을 한번 하고 갈 수 있게' → 고르기 전에 먼저 확인 칸
// 12-29 사용자 06:39 '기동 새계획 이게 바로 뜨는게 맞나?' · 19:31 '가 버전이 제일 좋은듯? 그리고 지금조건 또는 상황을 클릭하여 커브를 만들게 선택사항을'
//   → 먼저 확인 칸을 없애고 상황 첫 칸 [지금 조건으로](tests/now-card-v1.test.mjs). 확인 단계의 오래된 값 알림은 그대로
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = path => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const view = read('efficiency/startup-shutdown.js');
const css = read('efficiency/startup-shutdown.css');
const cond = read('efficiency/startup-condition.js');
const dialog = view.slice(view.indexOf('function situationDialog('), view.indexOf('function templateDialog('));

test('no "check first" panel any more: the picker opens right away (NOW_CARD_V1, 12-29)', () => {
  assert.doesNotMatch(view, /data-situ-gate|data-situ-skip|data-situ-check\b|setGate\(|paintGate\(|runCheck\(|finishCheck|needsCheck|focusPick/);
  assert.doesNotMatch(view, /먼저 지금 조건을 확인할까요|확인 없이 고르기|기다리지 않고 고르기/);
  assert.doesNotMatch(dialog, /\bgate\b/, '확인 칸 상태 변수도 없음');
  assert.match(dialog, /if \(shutdown \|\| busy \|\| !chosen\(\) \|\| \$\('create'\)\.disabled\) return;/, '[다음 →]은 고른 것만 보면 됨');
  // 회사 PC 일은 [기동 조건] 탭의 가져오기와 같은 것 — 누를 때만
  assert.match(cond, /fetch: options => fetchNow\(options\),/); // 창은 { quick: true }(QUICK_NOW_V1, 12-29)
  assert.match(cond, /forceRefresh: false/, '지난 날짜는 다시 읽지 않음');
});

test('the confirm step still warns about old values and can check there; once confirmed the choice is kept (difference shown instead)', () => {
  assert.match(dialog, /const isFresh = report => \{ const hours = behindHours\(report\); return hours !== null && hours <= 0\.5; \};/, '값 없음(null)은 오래된 것으로');
  assert.match(dialog, /function staleNote\(report\) \{\s*if \(isFresh\(report\)\) return '';/);
  assert.match(dialog, /전 값으로 판단했습니다 — 지금과 다를 수 있습니다\./);
  assert.match(dialog, /<p>\$\{verdict === 'none' \? why : basis\}<\/p>\s*\$\{staleNote\(report\)\}/);
  assert.match(dialog, /data-situ-refresh\$\{condition\?\.busy \? ' disabled' : ''\}>\$\{condition\?\.busy \? '확인 중…' : '지금 조건 확인'\}<\/button>/);
  assert.match(dialog, /confirming = true;\s*picked = true;/, '확인 단계까지 온 기준은 사용자 선택');
  assert.match(dialog, /title\.textContent = PICK_TITLE;\s*sub\.textContent = PICK_SUB;/, '[← 다시 고르기] 머리 글 = 처음 글');
});

test('CSS: the panel rules are gone; the spinner keyframes stay for the [지금 조건으로] card; versions', () => {
  assert.doesNotMatch(css, /\.ssp-situ-gate|\.ssp-situ-skip|\.is-gate|\.ssp-situ-finder/);
  assert.match(css, /@keyframes ssp-situ-spin \{ to \{ transform: rotate\(360deg\); \} \}/);
  assert.match(css, /\.ssp-situ-check-stale \{ display: flex;/, '확인 단계 알림 줄은 그대로');
  for (const page of ['index.html', 'mobile-app/index.html']) {
    const html = read(page);
    assert.match(html, /\/efficiency\/startup-shutdown\.css\?v=20261229-v69/);
    assert.match(html, /\/efficiency\/startup-shutdown\.js\?v=20261229-v69/);
    assert.match(html, /\/efficiency\/shutdown-plan\.js\?v=20261224-v20/);
  }
});
