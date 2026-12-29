// 효율팀 > 기동/정지 > 새 기동 계획 창 [지금 조건으로] — 누를 일을 글로(NOW_CTA_V1) + 오늘만 먼저 읽기(QUICK_NOW_V1), 12-29
// 사용자 21:10 '눌러서 현재 기동조건을 확인하세요 라는 문구가 없어서 눌러야되는건가 싶었어'
// 사용자 21:15 '눌러서 조회 해봤는데 조회시간이 너무 오래걸려'(최근 2일 = 12/28 142초 + 12/29 123초, 차례로 약 4.5분)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = path => fs.readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const view = read('efficiency/startup-shutdown.js');
const css = read('efficiency/startup-shutdown.css');
const cond = read('efficiency/startup-condition.js');
const dialog = view.slice(view.indexOf('function situationDialog('), view.indexOf('function templateDialog('));
const paint = dialog.slice(dialog.indexOf('function paintNow()'), dialog.indexOf('function applyUnitCondition()'));

test('NOW_CTA_V1: the card says what pressing does — "눌러서 현재 기동 조건을 확인하세요" (blue), again on old values and failures', () => {
  assert.match(dialog, /const NOW_CTA = '눌러서 현재 기동 조건을 확인하세요';/);
  assert.match(paint, /const cta = \(label = NOW_CTA\) => `<span class="ssp-situ-nowcta">\$\{label\}<\/span>`;/);
  assert.match(paint, /text\.innerHTML = cta\(\);/, '값이 없으면 첫 줄이 바로 그 말');
  assert.match(paint, /time\.innerHTML = canFetch \? `\$\{escape\(why\)\} — \$\{cta\('눌러서 다시 확인하세요'\)\}` : escape\(why\);/, '실패');
  assert.match(paint, /again = canFetch \? ` — \$\{cta\(\)\}` : ''/, '오래된 값');
  assert.match(paint, /\$\{!used && recoItem \? ` · \$\{cta\('눌러서 이 조건으로 고르기'\)\}` : ''\}/, '새 값인데 다른 상황을 골랐을 때');
  assert.doesNotMatch(paint, /누르면 새로 확인|누르면 다시 확인|누르면 회사 PC가 읽음/, '예전 글 없음');
  // 바꾸는 글(까닭·시각)은 escape
  assert.match(paint, /const age = escape\(/);
  const part = css.slice(css.indexOf('/* NOW_CTA_V1'));
  assert.match(part, /\.ssp \.ssp-situ-nowcard \{ word-break: keep-all; overflow-wrap: anywhere; \}/, '한글은 낱말 사이에서 줄바꿈');
  assert.match(part, /\.ssp-situ-nowcta \{ color: #1d4ed8; font-weight: 750; \}/);
  assert.match(part, /\.ssp-situ-nowcard\.is-failed \.ssp-situ-nowcta \{ color: #b91c1c; \}/);
  assert.match(part, /\.ssp \.ssp-situ-nowcard:hover:not\(:disabled\) \.ssp-situ-nowcta \{ text-decoration: underline;/);
});

test('QUICK_NOW_V1: the dialog asks for a quick read; the condition tab button still reads the whole period', () => {
  assert.match(dialog, /if \(C\.fetch && condition\?\.canFetch\) void C\.fetch\(\{ quick: true \}\);/, '[지금 조건으로]');
  assert.match(dialog, /void C\?\.fetch\?\.\(\{ quick: true \}\); return; \} \/\/ 확인 단계의 \[지금 조건 확인\]/, '확인 단계 [지금 조건 확인]도');
  assert.match(dialog, /const autoPick = \(\) => !shutdown && !condition\?\.busy && /, '읽는 중(오늘 → 어제)에는 골라 둔 것을 바꾸지 않음 — 다 읽은 뒤 한 번');
  assert.match(cond, /fetch: options => fetchNow\(options\),/);
  assert.match(cond, /if \(button\.hasAttribute\('data-ssc-fetch'\)\) void fetchNow\(\);/, '탭 버튼 = 분석 기간 전체');
  assert.match(cond, /async function fetchNow\(\{ quick = false \} = \{\}\) \{/);
  assert.match(cond, /const first = quick \? dates\.slice\(-1\) : dates;/, '오늘만 먼저');
  assert.match(cond, /for \(const date of quick \? dates\.slice\(0, -1\)\.reverse\(\) : \[\]\) \{/, '어제, 그제 … 하루씩');
  assert.match(cond, /if \(jobs\.some\(job => active\(job\.item\) \|\| job\.item\?\.status !== 'complete'\)\) break;/, '못 읽은 날짜가 있으면 더 가지 않음');
  assert.match(cond, /await loadSaved\(\);\s*if \(seq !== state\.fetchSeq\) return;\s*if \(!needsEarlier\(state\.report, Date\.parse\(`\$\{earliest\}T00:00:00Z`\)\)\) break;\s*jobs\.push\(\.\.\.await readDates\(\[date\], tags, seq, started\)\);/);
  // 요청 모양은 그대로(날짜마다 한 건, 지난 날짜 하루 전체·오늘 10분 안 결과는 서버가 그대로 돌려줌)
  assert.match(cond, /body: JSON\.stringify\(\{ requestType: 'startup_actual_minute', targetDate: date, tags, stepTags: \[\], forceRefresh: false \}\)/);
  assert.equal((cond.match(/requestType: 'startup_actual_minute'/g) || []).length, 1, '요청 만드는 곳은 readDates 한 곳');
});

test('QUICK_NOW_V1: earlier days only when a stopped boiler stopped before the first day read (or its stop time is unknown)', () => {
  const src = cond.match(/function needsEarlier\(report, dayStart\) \{[\s\S]*?\n {4}\}/)[0];
  const needsEarlier = new Function(`return (${src});`)();
  const day = Date.parse('2026-12-29T00:00:00Z');
  const boiler = run => ({ run });
  const running = boiler({ known: true, running: true, stoppedAt: null });
  assert.equal(needsEarlier(null, day), false);
  assert.equal(needsEarlier({ boilers: [running, running] }, day), false, '두 보일러 운전 중 = 오늘만');
  assert.equal(needsEarlier({ boilers: [running, boiler({ known: true, running: false, stoppedAt: day + 3 * 3600000 })] }, day), false, '오늘 03:00 정지 = 오늘 값으로 앎');
  assert.equal(needsEarlier({ boilers: [running, boiler({ known: true, running: false, stoppedAt: day - 6 * 3600000 })] }, day), true, '어제 18:00 정지(저장된 어제 값) = 어제 하루 전체로 다시');
  assert.equal(needsEarlier({ boilers: [running, boiler({ known: true, running: false, stoppedAt: null })] }, day), true, '오늘 내내 꺼짐 = 정지 시각 모름');
  assert.equal(needsEarlier({ boilers: [running, boiler({ known: true, running: false, stoppedAt: day })] }, day), true, '0시 바로 = 어제부터 꺼졌을 수 있음');
  assert.equal(needsEarlier({ boilers: [boiler({ known: false, running: null, stoppedAt: null }), running] }, day), false, 'Master 값 없음 = 더 읽어도 모름');
});

test('versions', () => {
  for (const page of ['index.html', 'mobile-app/index.html']) {
    const html = read(page);
    assert.match(html, /\/efficiency\/startup-shutdown\.css\?v=20261229-v68/);
    assert.match(html, /\/efficiency\/startup-shutdown\.js\?v=20261229-v68/);
    assert.match(html, /\/efficiency\/startup-condition\.js\?v=20261229-v5/);
  }
});
