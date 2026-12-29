// 효율팀 > 기동/정지 > 새 기동 계획 창: [지금 조건으로] 또는 상황을 직접(NOW_CARD_V1, 12-29)
// 사용자 12-29 19:31 '가 버전이 제일 좋은듯? 그리고 지금조건 또는 상황을 클릭하여 커브를 만들게 선택사항을 줘야하는데
//   지금 디자인으로는 지금 조건을 무조건 클릭하여 만들어야할것같은 느낌이야' → 미리보기 → 19:46 '응 이대로 진행해줘'
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = path => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const view = read('efficiency/startup-shutdown.js');
const css = read('efficiency/startup-shutdown.css');
const dialog = view.slice(view.indexOf('function situationDialog('), view.indexOf('function templateDialog('));

test('markup: the situation row = [지금 조건으로] · 또는 · Cold·Warm·Hot (startup only); no top condition row', () => {
  assert.match(dialog, /const nowCard = shutdown \? '' : `<button type="button" class="ssp-situ-nowcard" data-situ-now title="\$\{NOW_TITLE\}">\s*<span class="ssp-situ-name"><b>지금 조건으로<\/b><em class="ssp-situ-nowtag">DataPARC<\/em><\/span>\s*<span class="ssp-situ-sub" data-situ-now-text aria-live="polite">지금 조건을 읽는 중…<\/span>\s*<span class="ssp-situ-when" data-situ-now-time><\/span>\s*<\/button><span class="ssp-situ-or" aria-hidden="true">또는<\/span>`;/);
  assert.match(dialog, /<div class="ssp-situ-pick\$\{shutdown \? '' : ' has-now'\}">\$\{nowCard\}<div class="ssp-situ-cards" data-situ-cards role="radiogroup"/, '상황 라디오 묶음은 그대로, 칸은 그 앞(라디오 묶음 밖)');
  assert.match(dialog, /const NOW_TITLE = '회사 PC가 DataPARC에서 지금 값을 읽어 Cold·Warm·Hot 중 맞는 Start-up을 골라 줍니다\(날짜마다 약 1~2분\) — \[기동 조건\] 탭의 \[DataPARC에서 가져오기\]와 같습니다';/);
  assert.match(dialog, /PICK_SUB = shutdown \? '상황과 기준을 고르면 커브와 주요 작업이 채워진 계획이 열립니다\. 이번 일에 맞게 고친 뒤 \[저장\]하세요\.'\s*: '\[지금 조건으로\]를 누르거나 상황을 직접 고르면 커브와 주요 작업이 채워진 계획이 열립니다\./);
  assert.doesNotMatch(dialog, /ssp-situ-finder|data-situ-reco|ssp-situ-now-box/, '맨 위 지금 조건 줄은 없음');
  // 판단 모듈이 없는 예전 파일이면 칸을 숨기고 상황을 직접
  assert.equal((dialog.match(/form\.querySelector\('\.ssp-situ-pick'\)\?\.classList\.replace\('has-now', 'no-now'\);/g) || []).length, 2);
});

test('auto-pick only with fresh values (≤ 30 min) or when opened from the condition tab; old values are only shown in the card', () => {
  assert.match(dialog, /const fromCondition = Boolean\(hint\) && !shutdown;/, '[기동 조건] 탭 [이 상황으로 새 기동 계획]에서 열면 그 판단으로');
  assert.match(dialog, /const autoPick = \(\) => !shutdown && !condition\?\.busy && \(fromCondition \|\| isFresh\(condition\?\.report\)\);/, '읽는 중(QUICK_NOW_V1: 오늘 → 필요하면 어제)에는 바꾸지 않음');
  assert.match(dialog, /const shownReco = \(\) => autoPick\(\) && Boolean\(reco\);/);
  assert.match(dialog, /if \(!picked && autoPick\(\)\) \{[^\n]*\n\s*const first = reco \? firstBasis\(reco\) : null;/, '오래된 값으로는 골라 두지 않음');
  assert.match(dialog, /card\.classList\.toggle\('is-reco', showReco && card\.dataset\.situCard === reco\);\s*card\.querySelector\('\.ssp-situ-badge'\)\.hidden = !showReco \|\| card\.dataset\.situCard !== reco;/, '타일 추천 표시도 같은 때만');
  // 값 시각 도우미는 그리기(paint)보다 먼저 선언 — 창을 열 때 바로 씀
  assert.ok(dialog.indexOf('const isFresh = report =>') < dialog.indexOf('function paintNow()'));
});

test('clicking [지금 조건으로]: fresh values → pick at once; otherwise the company PC reads (same fetch as the condition tab) and the result is picked unless the user picked meanwhile', () => {
  assert.match(dialog, /if \(event\.target\.closest\('\[data-situ-now\]'\)\) \{[^\n]*\n\s*event\.preventDefault\(\);\s*if \(!C \|\| condition\?\.busy\) return;\s*picked = false; asked = true;\s*if \(isFresh\(condition\?\.report\)\) \{ recommend\(\); return; \}\s*if \(C\.fetch && condition\?\.canFetch\) void C\.fetch\(\{ quick: true \}\);[^\n]*\n\s*paintNow\(\);\s*return;\s*\}/);
  // 다 읽으면 이벤트로 판단이 오고(applySnapshot → applyUnitCondition → recommend) — 그 사이 직접 고르면 picked = true라 그대로
  assert.match(dialog, /function onConditionChange\(event\) \{\s*if \(!form\.isConnected\) return;\s*applySnapshot\(event\.detail\);/);
  assert.match(dialog, /if \(event\.target\.matches\('input\[name="situ-kind"\]'\)\) \{ pickKind\(event\.target\.value\); picked = true; \}/);
  assert.match(dialog, /if \(event\.target\.matches\('input\[name="situ"\]'\)\) picked = true;/);
  // 창을 열 때는 저장된 값만(회사 PC 일 없음)
  assert.match(dialog, /function startCondition\(firstFocus\) \{\s*nowLoading = true; paintNow\(\);\s*Promise\.resolve\(C\.latest\(\)\)\.then\(snap => \{\s*if \(!form\.isConnected\) return;\s*nowLoading = false;\s*applySnapshot\(snap, true\);/);
});

test('card states: loading / reading / failed / no values / condition → recommendation ("✓ 이 조건으로 골라 둠" or "n시간 전 값 — 눌러서 현재 기동 조건을 확인하세요")', () => {
  const paint = dialog.slice(dialog.indexOf('function paintNow()'), dialog.indexOf('function applyUnitCondition()'));
  assert.match(paint, /const used = !picked && shownReco\(\) && tiles\(\)\.find\(input => input\.checked\)\?\.value === reco;/);
  assert.match(paint, /const failed = asked && !nowLoading && !condition\?\.busy && !fresh && \['error', 'warn'\]\.includes\(condition\?\.kind\) && Boolean\(condition\?\.note\);/, '눌러서 확인했는데 새 값이 없을 때만 실패');
  assert.match(paint, /text\.textContent = '회사 PC가 DataPARC에서 읽는 중…';\s*time\.textContent = \[condition\.note, '기다리지 않고 옆에서 바로 골라도 됩니다'\]/);
  assert.match(paint, /text\.textContent = '지금 조건을 확인하지 못했습니다';/);
  assert.match(paint, /replace\(\/아직 가져온 값이 없습니다\[\^·\]\*·\\s\*\/, ''\)/, '기동 조건 탭 안내는 빼고 까닭만');
  assert.match(paint, /if \(canFetch\) \{\s*text\.innerHTML = cta\(\);\s*time\.textContent = 'DataPARC 값으로 Cold·Warm·Hot을 골라 줍니다 · 약 1~2분';\s*\} else \{\s*text\.textContent = '지금 값을 읽어 Cold·Warm·Hot을 골라 줍니다';/, '값이 없으면 "눌러서 현재 기동 조건을 확인하세요"(NOW_CTA_V1)');
  assert.match(paint, /: `\$\{unitNo\(current\.unit\)\} 보일러 정지\$\{finite\(current\.hours\) \? ` \$\{spanText\(current\.hours\)\}째` : ''\}`;/);
  assert.match(paint, /`\$\{escape\(what\)\}\$\{running \? '<span class="ssp-situ-nowline">상황을 직접 고르세요<\/span>' : ''\}`/, '두 보일러 모두 운전 중이면 다음 줄에 직접 고르기(NOW_LINE_V1)');
  assert.match(css, /\.ssp-situ-nowline \{ display: block; \}/);
  assert.match(paint, /time\.innerHTML = fresh \? `\$\{used \? '✓ 이 조건으로 골라 둠 · ' : ''\}값 기준 \$\{escape\(M\.wallText\(latestEnd\(report\)\)\)\}\$\{!used && recoItem \? ` · \$\{cta\('눌러서 이 조건으로 고르기'\)\}` : ''\}`\s*: used \? `✓ \[기동 조건\] 판단으로 골라 둠 · \$\{age\}\$\{again\}` : `\$\{age\}\$\{again\}`;/);
  assert.match(paint, /again = canFetch \? ` — \$\{cta\(\)\}` : ''/, '오래된 값 = "n시간 전 값 — 눌러서 현재 기동 조건을 확인하세요"');
  assert.match(paint, /tile\.disabled = fresh \? !recoItem : !canFetch;/, '새 값인데 추천이 없으면(운전 중) 누를 것 없음, 오래된 값은 로그인한 PC면 새로 확인');
  // 고르기가 바뀔 때마다 칸도(✓ 표시)
  assert.match(dialog, /if \(!shutdown\) paintNow\(\); \/\/ 고른 상황이 지금 조건의 추천인지/);
});

test('CSS: card look and states, "또는", narrow window stacks; versions', () => {
  const part = css.slice(css.indexOf('/* NOW_CARD_V1'));
  assert.match(part, /\.ssp-situ-pick\.has-now \{ grid-template-columns: minmax\(0, 1fr\) auto minmax\(0, 3fr\); align-items: stretch; \}/);
  assert.match(part, /\.ssp-situ-pick\.no-now > :is\(\.ssp-situ-nowcard, \.ssp-situ-or\) \{ display: none; \}/);
  assert.match(part, /\.ssp \.ssp-situ-nowcard \{[^}]*border: 1px dashed #94a3b8;[^}]*border-left: 4px solid #64748b;[^}]*background: #f8fafc;[^}]*text-align: left;/);
  assert.match(part, /\.ssp \.ssp-situ-nowcard\.is-busy \{[^}]*background: #eff6ff;/);
  assert.match(part, /\.ssp-situ-nowcard\.is-busy \.ssp-situ-name b::before \{[^}]*animation: ssp-situ-spin \.9s linear infinite;/);
  assert.match(part, /\.ssp \.ssp-situ-nowcard\.is-used \{[^}]*background: #f0fdf4;/);
  assert.match(part, /\.ssp \.ssp-situ-nowcard\.is-failed \{[^}]*background: #fef2f2;/);
  assert.match(part, /\.ssp \.ssp-situ-nowcard\.is-used:hover:not\(:disabled\)/, '마우스를 올려도 초록·빨강 그대로');
  assert.match(part, /@media \(prefers-reduced-motion: reduce\) \{ \.ssp-situ-nowcard\.is-busy \.ssp-situ-name b::before \{ animation: none; \} \}/);
  assert.match(part, /@media screen and \(max-width: 1100px\) \{\s*\.ssp-situ-pick\.has-now \{ grid-template-columns: minmax\(0, 1fr\); \}/);
  for (const page of ['index.html', 'mobile-app/index.html']) {
    const html = read(page);
    assert.match(html, /\/efficiency\/startup-shutdown\.css\?v=20261229-v69/);
    assert.match(html, /\/efficiency\/startup-shutdown\.js\?v=20261229-v69/);
  }
});
