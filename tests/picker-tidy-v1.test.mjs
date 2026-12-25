// 효율팀 > 기동/정지 > [새 계획] 창 정리(PICKER_TIDY_V1, 12-24)
// 사용자 17:21 'start-up 이것도 위 아래 뭔가 정리정돈이 안 되어 보여' · '정지 커브에는 새 계획 누르면 긴급정비가 있는데 굳이 긴급정비 버튼을 누를 필요가 없지'
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = path => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const view = read('efficiency/startup-shutdown.js');
const stop = read('efficiency/shutdown-plan.js');
const css = read('efficiency/startup-shutdown.css');
const dialog = view.slice(view.indexOf('function situationDialog('), view.indexOf('function templateDialog('));

test('one sheet with a label column: 지금 조건 / 상황 / 기준 / 다른 방법 / 호기·0시, then only [취소][다음 →] at the bottom', () => {
  const order = ['<span class="ssp-situ-label">지금 조건</span>', 'id="sspSituKindLabel">상황</span>', '<span class="ssp-situ-label">기준</span>',
    '<span class="ssp-situ-label">다른 방법</span>', '<span class="ssp-situ-label">호기·0시</span>'].map(text => dialog.indexOf(text));
  assert.ok(order.every((at, index) => at > 0 && (index === 0 || at > order[index - 1])), `rows in order: ${order}`);
  assert.match(dialog, /const finder = shutdown \? '' : `<div class="ssp-situ-row ssp-situ-finder" role="group" aria-label="지금 조건"/, '정지 창에는 지금 조건 줄이 없음');
  assert.match(dialog, /<div class="ssp-situ-rows">\s*\$\{finder\}/);
  assert.match(dialog, /<div class="ssp-situ-cards" data-situ-cards role="radiogroup" aria-labelledby="sspSituKindLabel"><\/div>/);
  assert.match(dialog, /<div class="ssp-situ-bases" data-situ-bases><\/div>/);
  assert.match(dialog, /<div class="ssp-situ-made">\s*<label>호기<select data-situ-unit>/, '호기·0시는 줄 안으로');
  assert.match(dialog, /<footer class="ssp-situ-foot">\s*<span class="ssp-situ-actions"><button type="button" class="ssp-situ-skip" data-situ-skip hidden>확인 없이 고르기<\/button><button type="button" class="ssp-situ-back" data-situ-back hidden>← 다시 고르기<\/button><button type="button" data-situ-close>취소<\/button><button type="submit" class="ssp-primary" data-situ-create disabled>/);
  assert.match(dialog, /: '<option value="">저장된 계획이 없습니다<\/option>'\}<\/select>/, '복사할 계획이 없으면 칸 안에 안내');
  // 지금 조건: 왼쪽 글(+ 추천 줄), 오른쪽 값 기준·[지금 조건 확인](CHECK_FIRST_V1에서 이름 바꿈) — 예전 점선 아래 둘째 줄은 없음
  assert.match(dialog, /<div class="ssp-situ-now-main"><p class="ssp-situ-now" data-situ-now><span data-situ-now-text>지금 조건을 읽는 중…<\/span><\/p><p class="ssp-situ-reco" data-situ-reco><\/p><\/div>/);
  assert.match(dialog, /<div class="ssp-situ-now-side"><small data-situ-now-time><\/small><button type="button" class="ssp-situ-refresh" data-situ-refresh hidden>지금 조건 확인<\/button><\/div>/);
  assert.doesNotMatch(view, /ssp-situ-now-foot/);
});

test('situation tiles pick the situation and its first basis in one click; the basis list shows only the chosen situation', () => {
  assert.match(dialog, /<label class="ssp-situ-card is-\$\{item\.key\}" data-situ-card="\$\{item\.key\}">\s*<input type="radio" name="situ-kind" value="\$\{item\.key\}"/);
  assert.match(dialog, /<div class="ssp-situ-basis is-\$\{item\.key\}" data-situ-basis="\$\{item\.key\}" role="radiogroup" aria-label="\$\{escape\(item\.name\)\} 기준" hidden>/);
  assert.match(dialog, /<label class="ssp-situ-opt"><input type="radio" name="situ" value="std:\$\{std\.key\}"><b>\$\{escape\(std\.name\)\}<\/b><small>\$\{escape\(std\.detail\)\}<\/small><\/label>/, '만들 것은 그대로 name="situ"');
  assert.match(dialog, /const firstBasis = key => form\.querySelector\(`\[data-situ-basis="\$\{key\}"\] input\[name="situ"\]:not\(:disabled\)`\);/);
  assert.match(dialog, /function pickKind\(key\) \{[\s\S]*?const first = firstBasis\(key\);\s*radios\(\)\.forEach\(input => \{ input\.checked = input === first; \}\);/);
  assert.match(dialog, /if \(event\.target\.matches\('input\[name="situ-kind"\]'\)\) \{ pickKind\(event\.target\.value\); picked = true; \}/);
  // 고른 기준 → 그 상황 타일 / 지난 계획 복사·빈 계획(상황 없이) → 타일 없음
  assert.match(dialog, /function syncKind\(\) \{\s*const holder = radios\(\)\.find\(input => input\.checked\)\?\.closest\('\[data-situ-basis\]'\);\s*if \(holder\) tiles\(\)\.forEach\(input => \{ input\.checked = input\.value === holder\.dataset\.situBasis; \}\);\s*else if \(chosen\(\)\) tiles\(\)\.forEach\(input => \{ input\.checked = false; \}\);/);
  assert.match(dialog, /form\.querySelectorAll\('\[data-situ-basis\]'\)\.forEach\(box => \{ box\.hidden = box\.dataset\.situBasis !== kindKey; \}\);/);
  assert.match(dialog, /\$\('bases-empty'\)\.hidden = Boolean\(kindKey\);/);
  // 추천(START_PICK_V1)·[추천대로 바꾸기]·예전 판단 넘겨받기 모두 같은 '첫 기준'
  assert.equal((dialog.match(/firstBasis\(reco\)/g) || []).length, 3);
  assert.doesNotMatch(dialog, /\[data-situ-card="\$\{reco\}"\] input\[name="situ"\]/, '예전 카드 안 라디오 찾기는 없음');
  assert.match(dialog, /if \(!first\) tiles\(\)\.forEach\(input => \{ input\.checked = false; \}\);/, '추천이 없어지면 타일도 풂');
  assert.match(dialog, /event\.target\.closest\('\.ssp-situ-opt, \.ssp-situ-card(?:, \.ssp-situ-stop-chip)?'\)/, '타일·기준 줄(12-25 비상 정지 계획 단추도)을 두 번 눌러도 다음 단계로');
  assert.match(dialog, /const firstFocus = form\.querySelector\('input\[name="situ-kind"\]'\) \|\| \$\('unit'\);/, '처음 초점은 상황 타일');
  // 팀 표준 줄: 이름 한 줄 + 아래 설명, [×]는 그대로
  assert.match(dialog, /<label><input type="radio" name="situ" value="tpl:\$\{escape\(item\.id\)\}"><b><i>팀 표준<\/i>\$\{escape\(item\.name\)\}<\/b>/);
  assert.match(dialog, /data-situ-tpl-delete="\$\{escape\(item\.id\)\}"/);
});

test('정지 has no separate [긴급정비 커브] button any more — 긴급정비 정지 in [새 계획] has the Excel auto calculation', () => {
  assert.doesNotMatch(stop, /data-ssd-emergency|ssd-emerg-new|function newEmergency|newEmergency\(button\)/);
  assert.match(stop, /<button type="button" class="ssp-new-btn" data-ssd-new title="상황\(긴급정비·계획정비·단순 정지\)을 고르면 기준 커브가 채워진 새 계획이 열립니다">＋ 새 계획<\/button>\s*\$\{edit \?/);
  assert.match(stop, /const EMERGENCY_MADE = '긴급정비 커브: 정지 시간\(0시\)과 호기를 넣으면/, '창에서 엑셀 표준을 고르면 같은 안내');
  assert.doesNotMatch(css, /ssd-emerg-new|\[data-ssd-emergency\]/);
});

test('CSS: label column rows, tiles with a colour edge, one bordered basis list, small radios (not 36px), narrow windows stack', () => {
  const part = css.slice(css.indexOf('/* PICKER_TIDY_V1'));
  assert.match(part, /\.ssp-situ-row \{ display: grid; grid-template-columns: 74px minmax\(0, 1fr\); gap: 12px; align-items: start; \}/);
  assert.match(part, /\.ssp-situ-cards \{ display: grid; grid-template-columns: repeat\(3, minmax\(0, 1fr\)\); gap: 10px; \}/);
  assert.match(part, /\.ssp-situ-card \{[^}]*border-left: 4px solid var\(--situ\);[^}]*cursor: pointer; \}/);
  assert.match(part, /\.ssp-situ-card > input \{ position: absolute; inset: 0;[^}]*opacity: 0;/, '타일 전체가 라디오(화면에 동그라미 없음)');
  assert.match(part, /\.ssp-situ-card:has\(> input:focus-visible\) \{ outline: 2px solid var\(--situ\);/, '키보드 초점 보임');
  assert.match(part, /\.ssp-situ-basis \{[^}]*border: 1px solid #dfe5ee; border-radius: 10px; overflow: hidden;/);
  assert.match(part, /\.ssp-situ-opt, \.ssp-situ-opt\.is-team > label \{ display: grid; grid-template-columns: 18px minmax\(110px, 170px\) minmax\(0, 1fr\);/);
  assert.match(part, /\.ssp \.ssp-situ-opt input\[type="radio"\] \{ width: 16px; height: 16px; min-height: 0;/, '전체 입력 칸 min-height 36px을 받지 않음');
  assert.match(part, /\.ssp-situ-box\.is-confirm \.ssp-situ-rows \{ display: none; \}/);
  assert.match(part, /@media screen and \(max-width: 900px\) \{\s*\.ssp-situ-row \{ grid-template-columns: minmax\(0, 1fr\); gap: 5px; \}/);
  assert.match(css, /\.ssp\.ssp-situ-layer \{ display: none !important; \} \/\* 휴대폰은 보기 전용 \*\//, '휴대폰은 여전히 창 없음');
  for (const page of ['index.html', 'mobile-app/index.html']) {
    const html = read(page);
    assert.match(html, /\/efficiency\/startup-shutdown\.css\?v=20261225-v66/);
    assert.match(html, /\/efficiency\/startup-shutdown\.js\?v=20261225-v66/);
    assert.match(html, /\/efficiency\/shutdown-plan\.js\?v=20261224-v20/);
  }
});
