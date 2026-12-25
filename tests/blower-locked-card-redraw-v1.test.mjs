// 불러오거나 저장하는 동안 그린 Blower 카드가 끝난 뒤에도 잠겨 있지 않은지 (LOCKED_CARD_REDRAW_V1, 2026-12-25)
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
const START = '2026-05-10T15:00:00.000Z', END = '2026-12-24T15:03:00.000Z';
const CHECKED = '104HHL10AN631', PLAIN = '204HHL10AN631', NEW_BELT = '104HHL10AN611';

function blower(tagNumber, hours, extra = {}) {
  const dataParcTag = `GSPOGE.ABB_DCS.${tagNumber}XB04`, remaining = 180 * 24 - hours;
  const basis = { requestId: `r-${tagNumber}`, dataParcTag, startAt: START, observedAt: END, requiredStartAt: START, runtimeHours: hours,
    runningSeconds: Math.round(hours * 3600), appendReady: true, coverageComplete: true };
  return { tagNumber, dataParcTag, blowerType: 'seal_pot', unitNo: '1', positionLabel: '#C', displayName: tagNumber, enabled: true, sortOrder: 1,
    lastReplacementAt: START, actualLastReplacementAt: START, cycleStartState: 'legacy', cycleStoredStartedAt: '', cycleStartRevision: 'c1',
    cycleRuntimeRevision: 'r1', cycleElapsedHours: hours, runtimeHours: hours, remainingHours: remaining, severity: remaining <= 0 ? 'overdue' : 'normal',
    cycleRuntimeTracked: true, cycleRuntimeState: 'running', operationState: 'running', isRunning: true, runtimeAccumulationMode: 'measured_only',
    runtimeMeasuredAt: END, measurementRequired: false, dataParcRuntimeBasis: basis,
    runRuntime: { verified: true, source: 'dataparc', state: 'running', measuredAt: END },
    runtimeCoverageEvidence: { version: 1, source: 'dataparc', measurementVerified: true, hours, requestId: basis.requestId, startAt: START,
      observedAt: END, requiredStartAt: START, missingLeadingSeconds: 0, coverageComplete: true, cycleBasisConfirmed: true, wholeCycleVerified: true }, ...extra };
}
const confirmed = day => ({ version: 1, active: true, decision: 'confirm', mode: 'recorded', checkedAt: END, inspectionDay: day, recordId: `check-${day}` });
const assets = () => [blower(CHECKED, 4693.9, { mechanicalCheck: confirmed('2026-12-05') }), blower(PLAIN, 5179.9)];

function node() {
  return { value: '', textContent: '', innerHTML: '', hidden: false, disabled: false, dataset: {}, style: {}, title: '', open: false,
    classList: { add() {}, remove() {}, toggle() {} }, setAttribute() {}, removeAttribute() {}, replaceChildren() {}, showModal() {}, close() {},
    querySelector() { return null; }, querySelectorAll() { return []; }, closest() { return null; }, addEventListener() {}, append() {}, appendChild() {} };
}

/* 화면 코드 전체를 그대로 돌린다. draws에는 카드를 그릴 때마다 그 HTML이 쌓이고, live는 지금 화면에 있는 '기계팀 확인' 칸들이다. */
function page({ data = assets(), signedIn = true, phone = false, onPost = () => {} } = {}) {
  const nodes = new Map(), draws = [], posts = [], live = [];
  const groups = node();
  Object.defineProperty(groups, 'innerHTML', { get: () => draws.at(-1) ?? '', set: value => {
    draws.push(String(value));
    live.length = 0;
    for (const [, kind, tag, rest] of String(value).matchAll(/<(?:input|button)[^>]*\bdata-mechanical-(check|edit)="([^"]+)"([^>]*)>/g)) live.push({ kind, tag, disabled: /\bdisabled\b/.test(rest) });
  } });
  groups.querySelectorAll = selector => live.filter(control => selector.includes(`[data-mechanical-${control.kind}]`));
  nodes.set('assetGroups', groups);
  const saved = { assets: data };
  const context = vm.createContext({ console: { ...console, error() {}, warn() {} }, URL, URLSearchParams, AbortController, clearTimeout() {}, HTMLButtonElement: class {}, navigator: {},
    async fetch(url, options) {
      if (options.method === 'POST') { const body = JSON.parse(options.body); posts.push(body); onPost(body, saved, ui); }
      const body = options.method === 'POST' ? { ok: true, message: '저장했습니다.' } : { ok: true, assets: saved.assets, events: [],
        settings: { seal_pot: { cycleDays: 180, warningDays: 7, criticalDays: 3, updatedAt: 's1' } }, types: [{ key: 'seal_pot', label: 'Seal Pot' }], missingSlots: [], missingTags: [],
        candidates: [], assetCatalog: [], permissions: { canWrite: signedIn }, user: signedIn ? { name: '시험' } : null, backfill: { hasRun: true, status: 'complete' }, generatedAt: END };
      return { ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify(body) };
    },
    localStorage: { getItem: key => signedIn && key === 'gsShiftLog.currentUser' ? '{"sessionToken":"t"}' : null, setItem() {}, removeItem() {} },
    document: { readyState: 'loading', body: node(), querySelectorAll: () => [], querySelector: () => null, createElement: node, addEventListener() {},
      getElementById(id) { if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id); } },
    window: { BlowerUnifiedRefresh: core, BlowerRuntimeAssessment: assessment, matchMedia: () => ({ matches: phone }), setTimeout: () => 1, clearTimeout() {}, addEventListener() {} } });
  const marker = '  if (document.readyState === "loading") {';
  assert.equal(source.split(marker).length, 2);
  vm.runInContext(source.replace(marker, `globalThis.ui={state,elements,cacheElements,loadData,setBusy,renderAssets,apiRequest,changeMechanicalCheck};\n${marker}`), context);
  const { ui } = context;
  ui.cacheElements();
  // 지금 화면의 '기계팀 확인' 칸(check)과 날짜 수정(edit): 설비별로 잠김 여부
  const controls = () => Object.fromEntries(live.map(control => [`${control.kind} ${control.tag}`, control.disabled ? '잠김' : '열림']));
  return { ui, draws, posts, live, controls };
}
const OPEN = { [`check ${CHECKED}`]: '열림', [`edit ${CHECKED}`]: '열림', [`check ${PLAIN}`]: '열림' };
const LOCKED = { [`check ${CHECKED}`]: '잠김', [`edit ${CHECKED}`]: '잠김', [`check ${PLAIN}`]: '잠김' };

test('화면을 새로 고친 직후 기계팀 확인과 날짜 수정을 바로 누를 수 있다', async () => {
  const { ui, draws, posts, controls } = page();
  assert.equal(await ui.loadData(), true);
  assert.equal(ui.state.busy, false);
  assert.deepEqual(controls(), OPEN);
  assert.ok(draws.length <= 2, `카드를 ${draws.length}번 그림`);
  assert.equal(posts.length, 0, '다시 그리면서 저장 요청을 보내지 않음');
});

test('다른 저장을 마친 뒤에도 잠긴 채 남지 않는다', async () => {
  const { ui, draws, controls } = page();
  await ui.loadData();
  const before = draws.length;
  ui.setBusy(true);
  await ui.apiRequest({ method: 'POST', body: { action: 'replacement' } });
  await ui.loadData({ silent: true });
  assert.deepEqual(controls(), LOCKED, '저장이 끝나기 전에는 잠금 유지');
  ui.setBusy(false);
  assert.deepEqual(controls(), OPEN);
  assert.equal(draws.length - before, 2);
});

test('작업이 남아 있으면 풀지 않는다: 저장 중, 전체 최신화 중', async () => {
  const { ui, draws, controls } = page();
  await ui.loadData();
  ui.state.unifiedRefreshBusy = true;
  ui.setBusy(true);
  assert.deepEqual(controls(), LOCKED, '최신화를 시작하면 이미 그려 둔 칸도 바로 잠김');
  await ui.loadData({ silent: true });
  const before = draws.length;
  ui.setBusy(false);
  assert.equal(draws.length, before, '최신화가 끝나지 않았으면 다시 그리지 않음');
  assert.deepEqual(controls(), LOCKED);
  ui.state.unifiedRefreshBusy = false;
  ui.setBusy(false);
  assert.deepEqual(controls(), OPEN);
});

test('잠긴 동안 그리지 않은 카드는 다시 그리지 않고 칸만 맞춘다(열어 둔 날짜 입력이 지워지지 않음)', async () => {
  const { ui, draws, live, controls } = page();
  await ui.loadData();
  const before = draws.length;
  live.find(control => control.kind === 'edit').kind = 'save'; // ✎를 눌러 날짜 입력과 [저장]을 연 상태
  ui.setBusy(true);
  assert.ok(live.every(control => control.disabled), '눌러도 저장되지 않는 동안에는 모두 회색');
  ui.setBusy(false);
  assert.deepEqual(controls(), { [`check ${CHECKED}`]: '열림', [`save ${CHECKED}`]: '열림', [`check ${PLAIN}`]: '열림' });
  await ui.apiRequest({ method: 'POST', body: { action: 'operation_sync' } });
  assert.equal(draws.length, before);
});

test('공유 조회와 휴대폰은 전처럼 한 번만 그리고 누를 칸도 없다', async () => {
  for (const options of [{ signedIn: false }, { phone: true }]) {
    const { ui, draws, controls } = page(options);
    await ui.loadData();
    assert.equal(draws.length, 1, JSON.stringify(options));
    assert.deepEqual(controls(), {});
  }
});

test('새로 고친 직후 체크하면 한 번 저장되고, 저장하는 동안 누른 다른 설비는 저장되지 않는다', async () => {
  const other = { dataset: { mechanicalCheck: CHECKED }, checked: false };
  const { ui, posts, controls } = page({ onPost(body, saved, view) {
    void view.changeMechanicalCheck(other);
    saved.assets = saved.assets.map(asset => asset.tagNumber === body.tagNumber ? { ...asset, mechanicalCheck: confirmed('2026-12-25') } : asset);
  } });
  await ui.loadData();
  await ui.changeMechanicalCheck({ dataset: { mechanicalCheck: PLAIN }, checked: true });
  assert.deepEqual(posts.map(body => [body.action, body.tagNumber, body.checked]), [['mechanical_check', PLAIN, true]]);
  assert.equal(other.checked, true, '저장 중에 누른 칸은 원래대로');
  assert.deepEqual(controls(), { ...OPEN, [`edit ${PLAIN}`]: '열림' });
});

test('확인이 필요한 설비의 안내 버튼도 새로 고친 직후부터 맞는 이름이다', async () => {
  const newBelt = blower(NEW_BELT, 0, { cycleElapsedHours: null, runtimeHours: null, remainingHours: null, severity: 'runtime_unknown', measurementRequired: true,
    dataParcRuntimeBasis: null, runtimeCoverageEvidence: null, runRuntime: { verified: false, source: 'dataparc', state: 'unknown', measuredAt: '' } });
  const { ui, draws } = page({ data: [newBelt] });
  await ui.loadData();
  assert.match(draws.at(-1), /data-overview-next="runtime_query"[^>]*>\s*<span>조회 기준 확인<\/span>/);
  const shown = draws.at(-1);
  ui.renderAssets();
  assert.equal(draws.at(-1), shown, '탭이나 필터를 눌러 다시 그려도 같은 모습');
});

test('바뀐 화면 파일의 주소가 새 것이다', () => {
  assert.match(read('maintenance/blower-history.html'), /src="blower-history\.js\?[^"]*lockedCard=20261225-v1[^"]*"/);
});
