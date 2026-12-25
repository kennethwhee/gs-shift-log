// ☰ 메뉴와 메뉴에서 여는 일곱 화면의 디자인(2026-12-25): 같은 머리글, 메뉴와 같은 이름, 열린 메뉴가 알림보다 위, 화면 표 너비, 휴대폰 요약 줄
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import vm from 'node:vm';
const read = name => fs.readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const text = html => html.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();

const SCREENS = {
  'maintenance/solid-fuel-trouble.html': ['고형연료 관리', 'solidFuelTroubleHeaderLink'],
  'maintenance/silo-calculator/index.html': ['Silo 재고계산', 'siloCalculatorHeaderLink'],
  'maintenance/blower-history.html': ['Blower 이력', 'blowerHistoryHeaderButton'],
  'maintenance/planned-maintenance.html': ['Logic 개선', 'plannedMaintenanceLogicHeaderButton'],
  'maintenance/manhole-management.html': ['맨홀 개폐관리', 'manholeManagementHeaderButton'],
  'maintenance/tag-management.html': ['Yellow Tag 관리', null]
};

test('일곱 화면이 같은 머리글을 쓰고, 돌아가기 단추는 언제나 화면 이름 앞에 있다', () => {
  for (const [page, [name]] of Object.entries(SCREENS)) {
    const html = read(page), head = html.match(/<header class="gs-screen-head">[\s\S]*?<\/header>/)?.[0] || '';
    assert.ok(head, page); assert.equal((html.match(/class="gs-screen-head"/g) || []).length, 1, page);
    assert.match(html, /<link rel="stylesheet" href="\/maintenance\/menu-screen-header-v1\.css\?v=[\w-]+">\s*(?!<link rel="stylesheet")/, `${page}: 머리글 모양을 맨 나중에 불러온다`);
    const back = head.match(/<(button|a)\b[^>]*class="gs-screen-back"[^>]*>[\s\S]*?<\/\1>/)?.[0] || '';
    assert.equal(text(back), '업무일지로 돌아가기', page); assert.match(back, /aria-label="업무일지로 돌아가기"/, page);
    assert.match(back, page.includes('silo') ? /id="backLink" href="\/"/ : /data-shift-log-return hidden/, page);
    assert.ok(head.indexOf(back) < head.indexOf('class="gs-screen-name"'), page);
    assert.equal(text(head.match(/class="gs-screen-title"[^>]*>([\s\S]*?)<\/(?:h1|strong)>/)[1]), name, page);
  }
});

test('화면 이름은 PC·휴대폰 메뉴에 적힌 이름과 같다', () => {
  for (const menu of ['index.html', 'mobile-app/index.html']) { const html = read(menu);
    for (const [name, id] of Object.values(SCREENS)) if (id) {
      const item = html.match(new RegExp(`<(a|button)\\b[^>]*\\bid="${id}"[^>]*>([\\s\\S]*?)</\\1>`))?.[2] || '';
      assert.equal(text(item.replace(/<small[\s\S]*?<\/small>/g, '').replace(/<span class="header-more-item__meta">[\s\S]*$/, '')), name, `${menu}: ${id}`); }
    assert.doesNotMatch(html, /되있을/); }
});

test('메뉴가 열려 있는 동안 메뉴는 운영 알림보다 위에 있다', () => {
  const open = Number(read('assets/header-tag-menu-v1.css').match(/\.app-header:has\(#headerMoreButton\[aria-expanded="true"\]\) \{ z-index: (\d+); \}/)?.[1]);
  const alerts = [...read('maintenance/main-floating-notification-dock.css').matchAll(/z-index: (\d+)/g)].map(m => Number(m[1]));
  assert.ok(alerts.length && alerts.every(value => value < open), `${alerts} < ${open}`);
  for (const page of ['index.html', 'mobile-app/index.html']) assert.match(read(page), /<header class="app-header">/);
});

const planned = read('maintenance/planned-maintenance.js');
const cut = (from, to) => planned.slice(planned.indexOf(from), planned.indexOf(to, planned.indexOf(from)));

test('Logic 개선·작업필요사항: 열 개 시트가 넓은 PC에서 옆으로 밀지 않고 다 들어가고, 좁으면 최소 너비에서 멈춘다', () => {
  const sheets = vm.runInNewContext(`(() => { ${cut('  const SHEETS = {', '  const state = {')} return SHEETS; })()`);
  const widths = vm.runInNewContext(`(() => { ${cut('  const EDGE_COLUMN_WIDTH', '  function applyColumnWidths')} return { getViewColumnWidths, EDGE_COLUMN_WIDTH, MIN_TEXT_COLUMN_WIDTH, FIXED_COLUMN_WIDTHS }; })()`);
  const list = [...sheets.logic, ...sheets.work]; assert.equal(list.length, 10);
  for (const sheet of list) for (const available of [1328, 1498, 1538]) {
    const got = widths.getViewColumnWidths(sheet.columns, available); const total = got.reduce((a, b) => a + b, widths.EDGE_COLUMN_WIDTH * 2);
    assert.ok(total <= available && total > available - 20, `${sheet.key} ${available}: ${total}`); }
  for (const sheet of list) { const got = widths.getViewColumnWidths(sheet.columns, 700);
    sheet.columns.forEach((col, i) => assert.ok(got[i] >= (widths.FIXED_COLUMN_WIDTHS[col.field] || widths.MIN_TEXT_COLUMN_WIDTH), `${sheet.key} ${col.header}`)); }
  assert.match(planned, /Math\.floor\(col\.width \/ 7\)/, '엑셀 너비는 내려받기에 그대로 쓴다');
});

test('세로 스크롤바가 생겨 표 자리만 좁아져도 [삭제]까지 다시 맞추고, 글 칸 높이를 다시 재게 알린다', () => {
  const sheet = vm.runInNewContext(`(() => { ${cut('  const SHEETS = {', '  const state = {')} return SHEETS; })()`).logic[0];
  const cols = Array.from({ length: sheet.columns.length + 2 }, () => ({ style: {} })), wrap = { clientWidth: 1402 }, sent = []; let changed;
  const fit = vm.runInNewContext(`(() => { ${cut('  const EDGE_COLUMN_WIDTH', '  function renderTable')} return applyColumnWidths; })()`, {
    elements: { table: { parentElement: wrap, style: {}, querySelectorAll: () => cols } }, getActiveSheetConfig: () => sheet,
    window: { addEventListener() {} }, document: { dispatchEvent: event => sent.push(event.type) }, CustomEvent: class { constructor(type) { this.type = type; } },
    ResizeObserver: class { constructor(callback) { changed = callback; } observe(target) { assert.equal(target, wrap); } } });
  const total = () => cols.reduce((sum, col) => sum + parseInt(col.style.width, 10), 0);
  fit(); assert.ok(total() <= 1402 && total() > 1382, String(total()));
  changed(); assert.deepEqual(sent, [], '높이만 달라졌을 때는 그대로 둔다');
  wrap.clientWidth = 1387; changed(); assert.ok(total() <= 1387 && total() > 1367, String(total())); assert.equal(sent.length, 1);
  assert.match(planned, new RegExp(`document\\.addEventListener\\(\\s*"${sent[0]}",\\s*\\(\\) => \\{\\s*scheduleResize\\(\\);`));
});

test('휴대폰 요약 줄: 칸 이름과 제목을 되풀이하지 않고 날짜와 사유를 보여 준다', () => {
  const make = vm.runInNewContext(`(() => { ${cut('  function getMobileRowSummary', '  function syncMobileRowSummary')} return getMobileRowSummary; })()`, {
    normalizeString: value => String(value ?? ''), valueToIsoDate: value => /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : '' });
  const logic = { columns: [['작성일시', 'createdDate', 'date'], ['설 비 명', 'equipmentName'], ['사 유', 'reason'], ['작성자', 'author'], ['비 고', 'remark']].map(([header, field, type = 'textarea']) => ({ header, field, type })) };
  const plain = value => JSON.parse(JSON.stringify(value));
  assert.deepEqual(plain(make({ createdDate: '2025-02-02', equipmentName: 'Sensor', reason: 'DCS 외기 온도\nSensor 신설', author: '시험가' }, logic)), { title: 'Sensor', detail: '25.02.02 · DCS 외기 온도 Sensor 신설' });
  assert.deepEqual(plain(make({ createdDate: '작년 여름', category: '기계', equipmentName: 'Fan', reason: '' }, logic)), { title: '기계 · Fan', detail: '작년 여름' });
  assert.deepEqual(plain(make({ reason: '사유만 있음', remark: '비고' }, logic)), { title: '사유만 있음', detail: '비고' });
  assert.deepEqual(plain(make({}, logic)), { title: '새 항목', detail: '저장된 내용이 없습니다.' });
});
