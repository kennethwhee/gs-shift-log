// 불러오거나 저장하는 동안 그린 Blower 카드와 이력 창이 끝난 뒤에도 잠겨 있지 않은지 (LOCKED_CARD_REDRAW_V1 · LOCKED_HISTORY_REDRAW_V1, 2026-12-25)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const core = require('../maintenance/blower-unified-refresh.js');
const assessment = require('../maintenance/blower-runtime-assessment.js');
const timeline = require('../maintenance/blower-history-timeline-v1.js');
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
const replaced = { id: 'manual-1', tagNumber: CHECKED, eventType: 'replacement', sourceType: 'manual', eventDate: START, issueType: '정기주기', actionType: 'V-Belt 교체', note: '계획정비', createdAt: START, updatedAt: START };
/* 자동 조회로 쌓인 줄 */
function measured(id, at) {
  return { id: `dataparc_runtime:${id}`, tagNumber: CHECKED, eventType: 'runtime_correction', sourceType: 'dataparc_runtime', sourceLogId: id, eventDate: at, runtimeHours: 10, note: '', createdAt: at, updatedAt: at,
    sourceText: JSON.stringify({ schemaVersion: 1, requestType: 'blower_runtime_probe', requestId: id, assetTag: CHECKED, dataParcTag: `GSPOGE.ABB_DCS.${CHECKED}XB04`, observedAt: at }) };
}

function node() {
  return { value: '', textContent: '', innerHTML: '', hidden: false, disabled: false, dataset: {}, style: {}, title: '', open: false,
    classList: { add() {}, remove() {}, toggle() {} }, setAttribute() {}, removeAttribute() {}, replaceChildren() {}, showModal() {}, close() {},
    querySelector() { return null; }, querySelectorAll() { return []; }, closest() { return null; }, addEventListener() {}, append() {}, appendChild() {} };
}

/* 화면 코드 전체를 그대로 돌린다. draws에는 카드를 그릴 때마다 그 HTML이 쌓이고, live는 지금 화면에 있는 '기계팀 확인' 칸들이다. */
function page({ data = assets(), events = [], signedIn = true, phone = false, onPost = () => {} } = {}) {
  const nodes = new Map(), draws = [], posts = [], live = [];
  const groups = node();
  Object.defineProperty(groups, 'innerHTML', { get: () => draws.at(-1) ?? '', set: value => {
    draws.push(String(value));
    live.length = 0;
    for (const [, kind, tag, rest] of String(value).matchAll(/<(?:input|button)[^>]*\bdata-mechanical-(check|edit)="([^"]+)"([^>]*)>/g)) live.push({ kind, tag, disabled: /\bdisabled\b/.test(rest) });
  } });
  groups.querySelectorAll = selector => live.filter(control => selector.includes(`[data-mechanical-${control.kind}]`));
  nodes.set('assetGroups', groups);
  // 이력 창: 목록을 그릴 때마다 '자동 운전시간 조회' 접힘 칸이 새로 생긴다(한 줄 높이 100)
  const dialog = { ...node(), opened: 0, body: { scrollTop: 0, scrollHeight: 0 }, folds: [], rows: '', drawn: 0,
    showModal() { assert.equal(dialog.open, false, '열려 있는 창을 다시 열지 않음'); dialog.open = true; dialog.opened += 1; }, close() { dialog.open = false; },
    querySelector: selector => selector === '.dialog-body' ? dialog.body : null, querySelectorAll: selector => selector === 'details' ? dialog.folds : [] };
  const list = node();
  Object.defineProperty(list, 'innerHTML', { get: () => dialog.rows, set: value => {
    dialog.rows = String(value); dialog.drawn += 1;
    const count = (dialog.rows.match(/<article class="asset-history-item"/g) || []).length;
    dialog.body.scrollHeight = 500 + count * 100;
    const summary = { focus() { context.document.activeElement = summary; } };
    dialog.folds = dialog.rows.includes('<details') ? [{ className: 'blower-history-auto-log', open: false, firstElementChild: summary, lastElementChild: { scrollTop: 0, scrollHeight: count * 100 } }] : [];
  } });
  nodes.set('historyDialog', dialog); nodes.set('assetHistoryList', list);
  const saved = { assets: data, events };
  const context = vm.createContext({ console: { ...console, error() {}, warn() {} }, URL, URLSearchParams, AbortController, clearTimeout() {}, HTMLButtonElement: class {}, navigator: {},
    async fetch(url, options) {
      if (options.method === 'POST') { const body = JSON.parse(options.body); posts.push(body); onPost(body, saved, ui); }
      const body = options.method === 'POST' ? { ok: true, message: '저장했습니다.', item: { id: 'request-1' } }
        : url.includes('status_batch') ? { ok: true, items: [{ id: 'request-1', status: 'complete' }] } : { ok: true, assets: saved.assets, events: saved.events,
        settings: { seal_pot: { cycleDays: 180, warningDays: 7, criticalDays: 3, updatedAt: 's1' } }, types: [{ key: 'seal_pot', label: 'Seal Pot' }], missingSlots: [], missingTags: [],
        candidates: [], assetCatalog: [], permissions: { canWrite: signedIn }, user: signedIn ? { name: '시험', isSuperAdmin: true } : null, backfill: { hasRun: true, status: 'complete' }, generatedAt: END };
      return { ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify(body) };
    },
    localStorage: { getItem: key => signedIn && key === 'gsShiftLog.currentUser' ? '{"sessionToken":"t"}' : null, setItem() {}, removeItem() {} },
    document: { readyState: 'loading', body: node(), querySelectorAll: () => [], querySelector: () => null, createElement: node, addEventListener() {},
      getElementById(id) { if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id); } },
    window: { BlowerUnifiedRefresh: core, BlowerRuntimeAssessment: assessment, BlowerHistoryTimeline: timeline, matchMedia: () => ({ matches: phone }), setTimeout: () => 1, clearTimeout() {}, addEventListener() {} } });
  const marker = '  if (document.readyState === "loading") {';
  assert.equal(source.split(marker).length, 2);
  vm.runInContext(source.replace(marker, `globalThis.ui={state,elements,cacheElements,loadData,setBusy,renderAssets,apiRequest,changeMechanicalCheck,openAssetHistory,syncDataParcBlowerRuntime};\n${marker}`), context);
  const { ui } = context;
  ui.cacheElements();
  // 지금 화면의 '기계팀 확인' 칸(check)과 날짜 수정(edit): 설비별로 잠김 여부
  const controls = () => Object.fromEntries(live.map(control => [`${control.kind} ${control.tag}`, control.disabled ? '잠김' : '열림']));
  // 이력 창의 [수정]·[삭제]·[조회 기준·상세] 가운데 잠긴 것의 수와 누적 운전시간
  const history = () => ({ open: dialog.open, buttons: (dialog.rows.match(/data-history-action="history_event_(?:edit|delete)"/g) || []).length + 1,
    locked: (dialog.rows.match(/data-history-action="history_event_(?:edit|delete)"[^>]*\bdisabled\b/g) || []).length + Number(ui.elements.historyRuntimeQueryButton.disabled),
    hours: /<span>누적 운전시간<\/span><strong>([^<]*)</.exec(ui.elements.historyCycleSummary.innerHTML)?.[1] });
  return { ui, draws, posts, live, controls, saved, dialog, history, document: context.document };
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

/* 전체 최신화가 도는 동안: 시작 → 새 자료를 읽음 → 끝 */
function refresh(ui) {
  return { start() { ui.state.unifiedRefreshBusy = true; ui.setBusy(true); }, end() { ui.state.unifiedRefreshBusy = false; ui.setBusy(false); } };
}

test('전체 최신화 중에 연 이력 창은 끝나면 연 채로 버튼이 풀리고 새 값이 보인다', async () => {
  for (const diagnostics of [false, true]) {
    const { ui, saved, dialog, history } = page({ events: [replaced, measured('run-1', END)] }), work = refresh(ui);
    await ui.loadData();
    Object.assign(ui.state, { diagnosticToolsVisible: diagnostics, diagnosticToolsSession: diagnostics ? 't' : '' }); // 관리자 '진단·복구 도구'
    work.start();
    ui.openAssetHistory(CHECKED);
    assert.equal(ui.elements.historyRecoveryTools.hidden, !diagnostics);
    assert.deepEqual(history(), { open: true, buttons: 5, locked: 5, hours: '4,693.9시간' });
    saved.assets = [blower(CHECKED, 4700.5), blower(PLAIN, 5179.9)];
    saved.events = [replaced, measured('run-2', '2026-12-25T06:30:00.000Z'), measured('run-1', END)];
    await ui.loadData({ silent: true });
    assert.equal(history().locked, 5, '끝나기 전에는 잠금 유지');
    work.end();
    assert.deepEqual(history(), { open: true, buttons: 7, locked: 0, hours: '4,700.5시간' });
    assert.equal(dialog.opened, 1, '창을 닫았다 열지 않음');
  }
});

test('보던 자리: 펼친 목록과 읽던 줄은 그대로, 맨 위를 보던 중이면 새 줄이 보인다', async () => {
  for (const [top, after] of [[1500, 1600], [0, 0]]) {
    const { ui, saved, dialog, document } = page({ events: [replaced, measured('run-1', END)] }), work = refresh(ui);
    await ui.loadData();
    work.start();
    ui.openAssetHistory(CHECKED);
    const [fold] = dialog.folds;
    fold.open = true; fold.lastElementChild.scrollTop = top; dialog.body.scrollTop = top; fold.firstElementChild.focus();
    saved.events = [measured('run-2', '2026-12-25T06:30:00.000Z'), ...saved.events]; // 새 줄 하나(높이 100)가 위에 붙음
    await ui.loadData({ silent: true });
    work.end();
    assert.notEqual(dialog.folds[0], fold);
    assert.deepEqual([dialog.folds[0].open, dialog.folds[0].lastElementChild.scrollTop, dialog.body.scrollTop], [true, after, after]);
    assert.equal(document.activeElement, dialog.folds[0].firstElementChild, '키보드로 읽던 자리');
  }
});

test('기다리는 동안 닫은 이력 창은 다시 열리지 않고, 평소에 연 창은 다시 그리지 않는다', async () => {
  const { ui, dialog, history } = page({ events: [replaced] }), work = refresh(ui);
  await ui.loadData();
  work.start();
  ui.openAssetHistory(CHECKED);
  dialog.close();
  work.end();
  assert.deepEqual([dialog.open, dialog.opened], [false, 1]);
  ui.openAssetHistory(CHECKED);
  assert.equal(history().locked, 0);
  const drawn = dialog.drawn;
  ui.setBusy(true);
  ui.setBusy(false);
  assert.equal(dialog.drawn, drawn);
});

test('설비 한 대만 조회하는 동안 연 이력 창도 조회가 끝나면 풀린다', async () => {
  const seen = [];
  const { ui, dialog, history, posts } = page({ events: [replaced], onPost(body, saved, view) {
    if (body.action !== 'dataparc_runtime_sync') return;
    view.openAssetHistory(CHECKED);
    seen.push(history().locked);
  } });
  await ui.loadData();
  await ui.syncDataParcBlowerRuntime('104ETH03AN602');
  assert.deepEqual(posts.map(body => body.action), ['create_blower_runtime_probe', 'dataparc_runtime_sync']);
  assert.deepEqual(seen, [2], '조회 중에는 [수정]·[삭제]가 잠김');
  assert.equal(ui.state.dataparcRuntimeBusy, false);
  assert.deepEqual([history().open, history().locked, dialog.drawn], [true, 0, 2], '조회가 다 끝났을 때 한 번만 다시 그림');
});

test('바뀐 화면 파일의 주소가 새 것이다', () => {
  assert.match(read('maintenance/blower-history.html'), /src="blower-history\.js\?[^"]*lockedCard=20261225-v2[^"]*"/);
});
