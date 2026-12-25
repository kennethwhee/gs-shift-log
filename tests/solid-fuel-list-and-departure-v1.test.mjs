// 고형연료 관리: 아래 목록의 날짜 범위(SOLID_FUEL_LIST_RANGE_V1), 출고 시각 없는 차(SOLID_FUEL_MISSING_DEPARTURE_V1), 적던 내용 지키기(SOLID_FUEL_KEEP_DRAFT_V1)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { DatabaseSync } from 'node:sqlite';
import { onRequestGet } from '../functions/api/solid-fuel-trouble.js';

const read = path => fs.readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));
const screen = read('maintenance/solid-fuel-trouble.js'), closing = read('maintenance/cofiring-period-ui-v5.js');
const between = (source, from, to) => { const a = source.indexOf(from), b = source.indexOf(to, a); assert.ok(a >= 0 && b > a, `${from} ~ ${to} 부분을 찾지 못함`); return source.slice(a, b); };
const line = (source, from) => { const a = source.indexOf(from); assert.ok(a >= 0, `${from} 줄을 찾지 못함`); return source.slice(a, source.indexOf('\n', a)); };

/* ---------- 서버: 입고량 계산은 그대로, 빠진 차만 따로 알려 준다 ---------- */
async function server() {
  const sqlite = new DatabaseSync(':memory:');
  const DB = {
    prepare(sql) { return { values: [], bind(...values) { this.values = values; return this; },
      async run() { return { meta: { changes: Number(sqlite.prepare(sql).run(...this.values).changes) } }; },
      async all() { return { results: sqlite.prepare(sql).all(...this.values) }; }, async first() { return sqlite.prepare(sql).get(...this.values) || null; } }; },
    async batch(list) { const out = []; for (const item of list) out.push(await item.run()); return out; }
  };
  sqlite.exec('CREATE TABLE users(employee_no TEXT PRIMARY KEY,name TEXT,role TEXT,is_active INTEGER); CREATE TABLE shift_log_sessions(token_hash TEXT PRIMARY KEY,employee_no TEXT,expires_at TEXT,last_used_at TEXT);');
  sqlite.prepare('INSERT INTO users VALUES(?,?,?,1)').run('1', '시험가', 'user');
  sqlite.prepare('INSERT INTO shift_log_sessions VALUES(?,?,?,NULL)').run(Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('t1'))).toString('hex'), '1', '2099-01-01T00:00:00Z');
  const get = async query => { const response = await onRequestGet({ env: { DB }, request: new Request('https://x.test/api/solid-fuel-trouble' + query, { headers: { Authorization: 'Bearer t1' } }) }); return { status: response.status, body: await response.json() }; };
  await get(''); // 표를 만든다
  let id = 0;
  const truck = (date, departure, fuel, tons, deleted = null) => {
    const columns = sqlite.prepare('PRAGMA table_info(solid_fuel_unloading_logs)').all(), given = { id: 'u' + ++id, unloading_date: date, arrival_time: '08:00', departure_time: departure, fuel_type: fuel, receipt_tons: tons, company_name: '시험업체', vehicle_no: '00가' + id, deleted_at: deleted };
    const used = columns.filter(column => column.name in given || (column.notnull && column.dflt_value === null));
    sqlite.prepare(`INSERT INTO solid_fuel_unloading_logs(${used.map(column => column.name).join(',')}) VALUES(${used.map(() => '?').join(',')})`).run(...used.map(column => column.name in given ? given[column.name] : /INT|REAL|NUM/i.test(column.type) ? 1 : '2026-01-01T00:00:00Z'));
  };
  return { get, truck };
}
test('마감 입고량: 계산은 그대로 두고, 출고 시각이 없어 빠진 차의 대수와 톤수를 같이 돌려준다', async () => {
  const h = await server();
  h.truck('2026-12-10', '09:10', 'organic', 24.5); h.truck('2026-12-10', '11:00', 'organic', 25.25);
  h.truck('2026-12-10', '', 'manure', 17.92); h.truck('2026-12-10', '', 'manure', 10, '2026-12-10T00:00:00Z'); // 지운 차
  h.truck('2026-12-10', '', '', 9); h.truck('2026-12-10', '', 'organic', null); // 연료 종류·톤수가 없는 하역기록
  h.truck('2026-12-09', '', 'organic', 1); h.truck('2026-12-11', '', 'organic', 2); // 다른 날
  const day = (await h.get('?receiptStart=2026-12-10T00:00&receiptEnd=2026-12-11T00:01')).body;
  assert.deepEqual(day.receipts, { organic: 49.75, manure: 0 }); assert.deepEqual(day.counts, { organic: 2, manure: 0 });
  assert.deepEqual(day.missingDeparture, { organic: { count: 0, tons: 0 }, manure: { count: 1, tons: 17.92 } });
  const next = (await h.get('?receiptStart=2026-12-11T00:00&receiptEnd=2026-12-12T00:01')).body;
  assert.deepEqual(next.missingDeparture.organic, { count: 1, tons: 2 });
  const shift = (await h.get('?receiptStart=2026-12-10T07:00&receiptEnd=2026-12-11T07:00')).body;
  assert.deepEqual([shift.missingDeparture.organic.count, shift.missingDeparture.manure.count], [1, 1], '시각을 모르는 차는 기간에 걸친 두 날을 모두 알린다');
});
test('마감 화면: 빠진 차가 있으면 입고량 옆에 알리고, 없으면 예전 문구 그대로다', () => {
  const block = between(closing, "const oc=Number(payload.counts?.organic||0)", 'updateOrganicInventoryUsage();');
  const show = payload => { const shown = []; vm.runInNewContext(block, { payload, num: (value, digits) => Number(value).toFixed(digits), receiptSource: (text, tone) => shown.push([text, tone]) }); assert.equal(shown.length, 1); return shown[0]; };
  assert.deepEqual(show({ counts: { organic: 5, manure: 2 }, missingDeparture: { organic: { count: 0, tons: 0 }, manure: { count: 0, tons: 0 } } }), ['입고기록 자동 · 완료 하역 기준 · 유기성 5건 · 축분 2건', 'ready']);
  assert.deepEqual(show({ counts: { organic: 5, manure: 2 } }), ['입고기록 자동 · 완료 하역 기준 · 유기성 5건 · 축분 2건', 'ready'], '예전 서버 답에도 그대로 동작한다');
  const [text, tone] = show({ counts: { organic: 5, manure: 0 }, missingDeparture: { organic: { count: 2, tons: 50.5 }, manure: { count: 1, tons: 17.92 } } });
  assert.equal(tone, 'error'); assert.match(text, /출고 시각이 없어 빠진 차: 유기성 2대\(50\.50t\) · 축분 1대\(17\.92t\)/);
});

/* ---------- 화면: 날짜 범위 ---------- */
function list({ from = '', to = '', filters = {}, unloads = [], answers = {} } = {}) {
  const calls = [];
  const context = vm.createContext({
    API: '/api/solid-fuel-trouble', URL, Date, console: { error() {} }, location: { origin: 'https://x.test' }, headers: () => ({}), window: {}, calls, answers,
    state: { loading: false, unloads }, listRange: { from, to, filters: { sort: 'desc', ...filters }, months: new Map(), generation: 0 }, unloadTable() {}, document: { dispatchEvent() {} },
    api: async address => { const query = Object.fromEntries(new URL(address).searchParams); delete query._; calls.push(query); const answer = answers[query.from.slice(0, 7)]; if (answer instanceof Error) throw answer; return { unloadingLogs: answer || [] }; }
  });
  vm.runInContext(`${line(screen, '  function monthBounds(')}\n${between(screen, '  /* ---------- 아래 목록이 볼 수 있는 날짜 범위', '  // 저장한 차가 아래 목록에 보이게')}\nglobalThis.used={covers:listCovers,missing:missingMonths,status:listRangeStatus,ensure:ensureListRange,rows:listedUnloads};`, context);
  return { ...context.used, calls, context };
}
const truck = (id, date, departure = '10:00') => ({ id, unloadingDate: date, arrivalTime: '09:00', departureTime: departure, companyName: '시험업체', vehicleNo: '00가' + id, receiptTons: 25 });

test('1일에 [<]로 지난달을 보면 그 달을 따로 불러오고, 같은 달은 한 번만 부른다', async () => {
  const h = list({ from: '2027-01-01', to: '2027-01-31', answers: { '2026-12': [truck('a', '2026-12-31'), truck('b', '2026-12-30')] } });
  assert.equal(h.status('2027-01-01', '2027-01-01'), 'ready'); assert.equal(h.status('2026-12-31', '2026-12-31'), 'needed');
  const wait = h.ensure('2026-12-31', '2026-12-31'); assert.equal(h.status('2026-12-31', '2026-12-31'), 'loading'); await wait;
  assert.equal(h.status('2026-12-31', '2026-12-31'), 'ready'); assert.deepEqual(plain(h.calls), [{ from: '2026-12-01', to: '2026-12-31', sort: 'desc' }]);
  await h.ensure('2026-12-30', '2026-12-30'); assert.equal(h.calls.length, 1);
  assert.deepEqual(plain(h.rows()).map(item => [item.row.id, item.extra]), [['a', true], ['b', true]]);
});
test('달이 바뀌는 주(12/28~1/3)는 모자란 달만 더 불러와 한 목록으로 보여 준다', async () => {
  const h = list({ from: '2027-01-01', to: '2027-01-31', unloads: [truck('jan', '2027-01-01')], answers: { '2026-12': [truck('dec', '2026-12-29')] } });
  assert.deepEqual(plain(h.missing('2026-12-28', '2027-01-03')), ['2026-12']); await h.ensure('2026-12-28', '2027-01-03');
  assert.deepEqual(plain(h.rows()).map(item => item.row.id), ['jan', 'dec']);
  assert.deepEqual(plain(list().missing('2026-12-28', '2027-01-03')), [], '[전체] 조회는 이미 모든 날을 들고 있다');
  assert.deepEqual(plain(list({ from: '2026-12-05', to: '2026-12-10' }).missing('2026-12-04', '2026-12-04')), ['2026-12'], '기간 조회의 바깥날도 불러온다');
});
test('따로 불러온 달이 기간 조회와 겹쳐도 같은 차가 두 번 나오지 않고, 순서는 서버와 같다', async () => {
  const inside = truck('b', '2026-12-05', '08:00'), h = list({ from: '2026-12-05', to: '2026-12-10', unloads: [truck('c', '2026-12-06'), inside], answers: { '2026-12': [truck('c', '2026-12-06'), inside, truck('d', '2026-12-05', ''), truck('e', '2026-12-04')] } });
  await h.ensure('2026-12-04', '2026-12-04'); assert.deepEqual(plain(h.rows()).map(item => item.row.id), ['c', 'b', 'd', 'e'], '출고 시각이 없는 차는 그 날의 맨 뒤');
  const up = list({ from: '2026-12-05', to: '2026-12-10', filters: { sort: 'asc', company: '시험업체' }, unloads: [inside], answers: { '2026-11': [truck('n', '2026-11-30')] } });
  await up.ensure('2026-11-30', '2026-11-30'); assert.deepEqual(plain(up.rows()).map(item => item.row.id), ['n', 'b']); assert.equal(up.calls[0].company, '시험업체', '위 조회 조건(업체 등)은 그대로 지킨다');
});
test('못 불러온 달은 0건이 아니라 실패로 남고 다시 누르면 다시 부른다. 새로 조회하면 늦게 온 답은 버린다', async () => {
  const h = list({ from: '2027-01-01', to: '2027-01-31', answers: { '2026-12': new Error('끊김') } });
  await h.ensure('2026-12-31', '2026-12-31'); assert.equal(h.status('2026-12-31', '2026-12-31'), 'failed');
  h.context.answers['2026-12'] = [truck('a', '2026-12-31')]; await h.ensure('2026-12-31', '2026-12-31'); assert.equal(h.status('2026-12-31', '2026-12-31'), 'ready'); assert.equal(h.calls.length, 2);
  const late = list({ from: '2027-01-01', to: '2027-01-31', answers: { '2026-12': [truck('old', '2026-12-31')] } }), wait = late.ensure('2026-12-31', '2026-12-31');
  late.context.listRange.generation += 1; late.context.listRange.months.clear(); await wait; assert.deepEqual(plain(late.rows()), []);
});

/* ---------- 화면: 출고 시각 · 적던 내용 ---------- */
function editor() {
  const asked = [], context = vm.createContext({ asked, answer: true, confirm(message) { asked.push(message); return context.answer; }, fuelTypeLabel: type => ({ organic: '유기성', manure: '축분' })[type] || '-', setEditorStatus: (el, message) => { el.text = message; }, Map, Number, String, Boolean, JSON });
  vm.runInContext(`${between(screen, '  function tonsText(', '  function setEditorStatus(')}\nglobalThis.used={missing:missingDeparture,confirmMissing:confirmMissingDeparture,remember:rememberDraft,mayClose};`, context);
  return { ...context.used, asked, context };
}
test('출고 시각 없이 저장하려 하면 마감에서 빠지는 차와 톤수를 알리고 묻는다', () => {
  const h = editor(), status = {}, input = { focused: 0, focus() { this.focused++; } };
  assert.equal(h.confirmMissing({ fuelType: 'manure', receiptTons: 17.92, departureTime: '10:00' }, input, status), true); assert.equal(h.asked.length, 0);
  for (const free of [{ fuelType: '', receiptTons: 17, departureTime: '' }, { fuelType: 'organic', receiptTons: null, departureTime: '' }]) assert.equal(h.missing(free), false, '입고량이 없는 하역기록은 묻지 않는다');
  h.context.answer = false;
  assert.equal(h.confirmMissing({ fuelType: 'manure', receiptTons: 17.92, departureTime: ' ' }, input, status), false);
  assert.match(h.asked[0], /축분 17\.92 t\)는 마감 입고량에서 빠집니다/); assert.equal(input.focused, 1); assert.match(status.text, /출고 시각을 입력/);
});
test('적던 내용이 있을 때만 닫기 전에 묻는다', () => {
  const h = editor(), field = (value, extra = {}) => ({ tagName: 'INPUT', type: 'text', value, ...extra });
  const company = field(''), form = { elements: [company, field('id-1', { type: 'hidden' }), field('30분', { readOnly: true }), field('', { type: 'checkbox', checked: false }), field('', { type: 'file', files: [] })] };
  h.remember(form); form.elements[1].value = 'id-2'; form.elements[2].value = '40분';
  assert.equal(h.mayClose(form), true); assert.equal(h.asked.length, 0, '사람이 적은 것이 없으면 그냥 닫는다');
  h.context.answer = false; company.value = '시험업체'; assert.equal(h.mayClose(form), false); company.value = ' '; assert.equal(h.mayClose(form), true, '다시 비우면 묻지 않는다');
  form.elements[4].files = [{ name: 'a.jpg', size: 3 }]; assert.equal(h.mayClose(form), false, '고른 사진도 적던 내용이다'); assert.equal(h.asked.length, 2);
});
test('모든 등록·수정 창의 닫기 길(×, 취소, 창 밖, ESC)이 묻고 닫는다', () => {
  const bind = between(screen, '  function bindContacts(){', '  async function init(){');
  for (const name of ['closeRecord', 'closeTrouble', 'closeUnload', 'closeCompanyManager', 'closeContacts']) {
    assert.doesNotMatch(bind, new RegExp(`(?<![\\w])${name}(?![\\w])`), `${name}를 묻지 않고 바로 부르는 곳이 있음`);
    assert.match(bind, new RegExp(name.replace('close', 'askClose')));
  }
});
test("'Silo별 평균'이 비어 있어도(1일 등) 아래 목록의 #A · #B 표시를 통계 카드로 꾸미지 않는다", () => {
  const decorate = between(read('maintenance/solid-fuel-native-redesign-v21.js'), '  function decorateReference() {', '  function decorateTabs() {');
  const asked = [], stats = { id: 'siloStats' };
  vm.runInNewContext(`${decorate}\ndecorateReference();`, { P: 'sfr21', companyTable: () => null, document: { getElementById: id => (id === 'siloStats' ? stats : null) }, exact: (root, label) => { asked.push([root, label]); return null; }, climb: () => null, norm: String });
  assert.deepEqual(asked.map(([, label]) => label), ['#A', '#B', 'Day']); assert.ok(asked.every(([root]) => root === stats));
});
