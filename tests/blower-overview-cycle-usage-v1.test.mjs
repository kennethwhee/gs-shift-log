// Blower 전체 현황 카드의 '주기 사용' (OVERVIEW_CYCLE_USAGE_V1, 2026-12-25)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const core = require('../maintenance/blower-unified-refresh.js');
const assessment = require('../maintenance/blower-runtime-assessment.js');
const read = path => fs.readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const source = read('maintenance/blower-history.js');
const css = read('maintenance/blower-readable-compact-v1.css');
const tabCss = read('maintenance/blower-history.css');
const html = read('maintenance/blower-history.html');
const START = '2026-08-26T23:40:00.000Z', END = '2026-12-24T15:03:00.000Z';
const CYCLES = { fbhe: 90, seal_pot: 180, organic_fuel: 180, flyash_bag: 180, flyash_silo: 180, limestone: 180 };

function node() {
  return { value: '', textContent: '', innerHTML: '', hidden: false, disabled: false, dataset: {}, style: {}, title: '',
    classList: { add() {}, remove() {}, toggle() {} }, setAttribute() {}, removeAttribute() {}, replaceChildren() {},
    querySelector() { return null; }, querySelectorAll() { return []; }, closest() { return null; }, addEventListener() {} };
}

function page(assets, cycles = CYCLES) {
  const nodes = new Map();
  const context = vm.createContext({ console, URL, URLSearchParams, clearTimeout() {}, HTMLButtonElement: class {}, navigator: {},
    fetch() { throw new Error('화면을 그리면서 서버를 부르면 안 됨'); },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    document: { readyState: 'loading', body: node(), querySelectorAll: () => [], querySelector: () => null, addEventListener() {},
      getElementById(id) { if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id); } },
    window: { BlowerUnifiedRefresh: core, BlowerRuntimeAssessment: assessment, matchMedia: () => ({ matches: false }), setTimeout: () => 1, addEventListener() {} } });
  const marker = '  if (document.readyState === "loading") {';
  assert.equal(source.split(marker).length, 2);
  vm.runInContext(source.replace(marker, `globalThis.ui={state,cacheElements,renderAssetCard,renderAllOverviewCard,displaySeverity};\n${marker}`), context);
  const { ui } = context;
  ui.cacheElements();
  const settings = Object.fromEntries(Object.entries(cycles).map(([type, cycleDays]) => [type, { cycleDays, warningDays: 7, criticalDays: 3 }]));
  ui.state.data = { assets, events: [], settings, types: [], missingSlots: [], missingTags: [], permissions: { canWrite: false },
    user: null, backfill: { hasRun: true, status: 'complete' }, generatedAt: END };
  return { overview: asset => ui.renderAllOverviewCard(asset), tab: asset => ui.renderAssetCard(asset, settings[asset.blowerType]), severity: ui.displaySeverity };
}

function blower(tagNumber, blowerType, hours, extra = {}) {
  const dataParcTag = `GSPOGE.ABB_DCS.${tagNumber}XB04`, remaining = CYCLES[blowerType] * 24 - hours;
  const basis = { requestId: `r-${tagNumber}`, dataParcTag, startAt: START, observedAt: END, requiredStartAt: START, runtimeHours: hours,
    runningSeconds: Math.round(hours * 3600), appendReady: true, coverageComplete: true };
  return { tagNumber, dataParcTag, blowerType, unitNo: '1', positionLabel: '#A', displayName: tagNumber, enabled: true, sortOrder: 1,
    lastReplacementAt: START, actualLastReplacementAt: START, cycleStartState: 'legacy', cycleStoredStartedAt: '', cycleStartRevision: 'c1',
    cycleRuntimeRevision: 'r1', cycleElapsedHours: hours, runtimeHours: hours, remainingHours: remaining,
    severity: remaining <= 0 ? 'overdue' : remaining <= 72 ? 'critical' : remaining <= 168 ? 'warning' : 'normal',
    cycleRuntimeTracked: true, cycleRuntimeState: 'running', operationState: 'running', isRunning: true, runtimeAccumulationMode: 'measured_only',
    runtimeMeasuredAt: END, measurementRequired: false, limestoneAutoApply: blowerType === 'limestone', dataParcRuntimeBasis: basis,
    runRuntime: { verified: true, source: 'dataparc', state: 'running', measuredAt: END },
    runtimeCoverageEvidence: { version: 1, source: 'dataparc', measurementVerified: true, hours, requestId: basis.requestId, startAt: START,
      observedAt: END, requiredStartAt: START, missingLeadingSeconds: 0, coverageComplete: true, cycleBasisConfirmed: true, wholeCycleVerified: true }, ...extra };
}

/* 카드에서 '주기 사용' 줄을 읽는다. width는 막대 길이(없으면 null). */
function usage(card) {
  const row = /<span class="(overview-cycle-usage[^"]*)" title="([^"]*)"><small>주기 사용<\/small>(.*?)<strong>([^<]*)<\/strong><\/span>/.exec(card);
  assert.ok(row, '주기 사용 줄이 없음');
  const width = /class="overview-cycle-track" aria-hidden="true"><span style="width:([\d.]+)%">/.exec(row[3]);
  return { text: row[4], title: row[2], width: width ? Number(width[1]) : null, empty: row[1].includes('is-empty') };
}
const tabUsage = card => /class="cycle-usage-metric[^"]*">\s*<span>주기 사용<\/span>\s*<strong>([^<]*)<\/strong>/.exec(card)?.[1] ?? null;

test('사용률은 누적 운전시간 ÷ 교체주기이고, 주기를 넘으면 숫자는 그대로 막대만 100%', () => {
  for (const [tag, type, hours, text, width] of [
    ['104HHL60AP611', 'fbhe', 1859, '86%', 86.1], ['104HHL60AP631', 'fbhe', 2303.3747, '107%', 100],
    ['204HHL60AP621', 'fbhe', 0, '0%', 0], ['204HHL10AN631', 'seal_pot', 5179.9156, '120%', 100],
    ['104ETH03AN602', 'flyash_silo', 23.3456, '1%', 0.5], ['203HRJ01AN602', 'limestone', 2027.6047, '47%', 46.9]
  ]) {
    const item = blower(tag, type, hours), shown = usage(page([item]).overview(item));
    assert.deepEqual([shown.text, shown.width, shown.empty], [text, width, false], tag);
  }
  const item = blower('104HHL60AP611', 'fbhe', 1859);
  assert.equal(usage(page([item]).overview(item)).title, '누적 1,859.0시간 / 교체주기 90일(2,160시간)');
  assert.equal(usage(page([item], { ...CYCLES, fbhe: 180 }).overview(item)).text, '43%', '교체주기 설정을 바꾸면 따라 바뀜');
});

test('설비별 탭 카드의 주기 사용과 항상 같은 숫자', () => {
  const tags = { fbhe: '104HHL60AP611', seal_pot: '104HHL10AN621', flyash_bag: '104ETG30AN601', flyash_silo: '104ETH03AN601', limestone: '103HRJ01AN601' };
  for (const [type, tag] of Object.entries(tags)) for (const ratio of [0, 0.004, 0.005, 0.333, 0.8649, 0.865, 0.94, 0.98, 0.996, 1, 1.2]) for (const state of ['running', 'stopped']) {
    const item = blower(tag, type, CYCLES[type] * 24 * ratio, { cycleRuntimeState: state, operationState: state, isRunning: state === 'running' });
    item.runRuntime.state = state;
    const { overview, tab } = page([item]);
    assert.ok(tabUsage(tab(item)));
    assert.equal(usage(overview(item)).text, tabUsage(tab(item)), `${type} ${ratio} ${state}`);
  }
});

test('간헐운전(유기성·축분)도 교체주기를 정해 두었으면 보인다', () => {
  for (const [tag, hours, text, extra] of [['104SDF01AN002', 1434.0217, '33%', {}], ['204LMDF01AN001', 108.6975, '3%', { assetGroup: 'manure' }]]) {
    const item = blower(tag, 'organic_fuel', hours, extra), card = page([item]).overview(item);
    assert.match(card, /간헐운전/);
    assert.equal(usage(card).text, text);
  }
});

test('확인이 필요한 누적값은 0%나 어림값으로 보이지 않고 비워 둔다', () => {
  const cases = {
    '조회 전(새 벨트)': { cycleElapsedHours: null, runtimeHours: null, remainingHours: null, measurementRequired: true, severity: 'runtime_unknown', dataParcRuntimeBasis: null, runtimeCoverageEvidence: null, runRuntime: { verified: false, source: 'dataparc', state: 'unknown', measuredAt: '' } },
    '누적값 없음': { cycleElapsedHours: null, runtimeHours: null, remainingHours: null, severity: 'normal' },
    '운전상태 모름': { cycleRuntimeState: 'unknown', severity: 'runtime_unknown' },
    '교체 기준 확인': { cycleSourceReview: { code: 'VERIFIED_RUNTIME_RANGE', cycleBasisConfirmed: false }, remainingHours: null, severity: 'runtime_unknown' },
    '교체일 없음': { lastReplacementAt: '', actualLastReplacementAt: '', remainingHours: null, severity: 'normal' },
    'RUN 확인 전': { runRuntime: { verified: false, source: 'dataparc', state: 'unknown', measuredAt: '' } }
  };
  for (const [name, extra] of Object.entries(cases)) {
    const item = blower('104HHL60AP611', 'fbhe', 1859, extra), { overview, tab } = page([item]);
    const shown = usage(overview(item));
    assert.deepEqual([shown.text, shown.width, shown.empty], ['-', null, true], name);
    assert.ok([null, '-'].includes(tabUsage(tab(item))), `${name}: 설비별 탭도 숫자를 보이지 않음`);
  }
  const empty = blower('104ETG30AN601', 'flyash_bag', 0, { cycleElapsedHours: null, runtimeHours: null, remainingHours: null, severity: 'uninitialized', runRuntime: undefined });
  assert.equal(usage(page([empty]).overview(empty)).text, '-', '빈값은 실제 0시간과 구분');
  const partial = blower('104HHL10AN621', 'seal_pot', 3446.8, { remainingHours: null, severity: 'runtime_unknown' });
  partial.dataParcRuntimeBasis.coverageComplete = false;
  Object.assign(partial.runtimeCoverageEvidence, { coverageComplete: false, wholeCycleVerified: false, missingLeadingSeconds: 7200 });
  assert.equal(usage(page([partial]).overview(partial)).text, '-', '앞 구간이 빠진 누적');
  const disputed = blower('103HRJ01AN602', 'limestone', 2246, { limestoneAutoApply: false, limestoneRunDisputed: true });
  assert.equal(usage(page([disputed]).overview(disputed)).text, '-', '교체 기준이 확정되지 않은 Limestone');
});

test('교체주기를 정하지 않은 설비는 미설정', () => {
  for (const cycleDays of [null, 0, undefined]) {
    const item = blower('104ETG30AN601', 'flyash_bag', 2169.4, { remainingHours: null, severity: 'unset' });
    const shown = usage(page([item], { ...CYCLES, flyash_bag: cycleDays }).overview(item));
    assert.deepEqual([shown.text, shown.width], ['미설정', null]);
  }
});

test('색은 교체 예정·임박·초과를 따른다', () => {
  for (const [hours, severity] of [[1000, 'normal'], [2030, 'warning'], [2110, 'critical'], [2303.4, 'overdue']]) {
    const item = blower('104HHL60AP631', 'fbhe', hours), card = page([item]).overview(item);
    assert.match(card, new RegExp(`class="all-overview-card-shell[^"]*" data-overview-layout="compact" data-severity="${severity}" data-cycle-usage="true"`));
    if (severity === 'normal') continue;
    for (const part of ['.overview-cycle-usage > strong {color:', '.overview-cycle-track > span {background:']) {
      assert.ok(css.includes(`.all-overview-card-shell[data-severity="${severity}"] ${part}var(--${severity});}`), `${severity} ${part}`);
    }
  }
});

test('기계팀 확인은 알림만 끈다: 주기를 넘은 사용률은 전체 현황과 설비별 탭 모두 빨간색', () => {
  const item = blower('104HHL10AN631', 'seal_pot', 4693.9, { mechanicalCheck: { version: 1, active: true, decision: 'confirm', mode: 'recorded', checkedAt: END } });
  const view = page([item]), overview = view.overview(item), tab = view.tab(item);
  assert.equal(view.severity(item), 'deferred', '교체 알림에서는 그대로 빠짐');
  assert.deepEqual([usage(overview).text, tabUsage(tab)], ['109%', '109%']);
  assert.match(overview, /data-severity="deferred" data-cycle-usage="true"/);
  assert.match(tab, /class="asset-card" data-severity="deferred"/);
  assert.match(tab, /class="cycle-deadline-metric deferred"/);
  assert.match(tab, /class="cycle-usage-metric deferred"/);
  for (const rule of ['.overview-cycle-usage > strong {color:var(--overdue);}', '.overview-cycle-track > span {background:var(--overdue);}']) {
    assert.ok(css.includes(`.all-overview-card-shell[data-severity="deferred"] ${rule}`), rule);
  }
  for (const rule of ['.asset-card[data-severity="deferred"] .progress-bar { background: var(--overdue); }',
    '.cycle-deadline-metric.deferred > strong { color: var(--overdue); }', '.cycle-usage-metric.deferred > strong { color: var(--overdue); }']) {
    assert.ok(tabCss.includes(rule), rule);
  }
});

test('카드 배치: 누적시간 바로 아래 한 줄만 늘고, 줄 수와 격자 칸 수가 맞는다', () => {
  const item = blower('104HHL60AP611', 'fbhe', 1859), card = page([item]).overview(item);
  const order = ['class="overview-runtime-value', 'class="overview-cycle-usage', 'class="overview-fact-row overview-reference"', 'class="overview-query-facts"', 'class="overview-card-note"'].map(text => card.indexOf(text));
  assert.ok(order.every((at, index) => at > 0 && (index === 0 || at > order[index - 1])), order.join(','));
  assert.ok(order[4] < card.indexOf('class="overview-card-footer"'));
  const rows = [...css.matchAll(/\[data-cycle-usage\] > \.all-overview-card\.is-assessed \{\s*grid-template-rows:([^;]+);/g)].map(match => match[1].replace(/minmax\([^)]*\)/, 'note').split(/\s+/));
  assert.equal(rows.length, 2, 'PC·휴대폰과 폭 380px 이하');
  for (const list of rows) assert.equal(list.length, 7);
  // 늘어난 한 칸을 빼면 예전 배치와 같다
  assert.deepEqual(rows.map(list => list.filter((_, index) => index !== 3).join(' ')), ['29px 16px 25px 16px 31px note', '46px 32px 24px 28px 58px note']);
  for (const file of ['blower-history\\.js', 'blower-history\\.css', 'blower-readable-compact-v1\\.css']) {
    assert.match(html, new RegExp(`${file}\\?[^"]*overviewUsage=20261225-v\\d"`), `${file}: 바뀐 파일의 주소를 새로 고침`);
  }
});
