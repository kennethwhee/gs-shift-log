// AUXILIARY_REVIEW_V1 (2026-12-29): 부재료 월별 관리 검토 반영
// - 서버: 손으로 고친 칸 기록(manual_fields_json), OIS로 다시 받으면 비움, 조회 응답에 manualFields·fixedDensitySettings
// - 화면 계산: 정지일(그날 SOx < 1ppm), 운전한 날만 평균, 월 합계, 고친 값 안내, 밀도 고정값 바뀐 내용
// - 연결: index.html이 script.js 뒤에 새 파일을 부름, 숨기는 버튼
import assert from "node:assert/strict";
import { createHash, webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { DatabaseSync } from "node:sqlite";

if (!globalThis.crypto) globalThis.crypto = webcrypto;

import { onRequestGet, onRequestPost, __oisDataRequestsTest } from "../functions/api/ois-data-requests.js";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const TOKEN = "aux-review-test-token";

function createDatabase() {
  const sqlite = new DatabaseSync(":memory:");
  const prepare = sql => {
    let args = [];
    const statement = {
      bind(...values) { args = values; return statement; },
      async first() { const row = sqlite.prepare(sql).get(...args); return row ? { ...row } : null; },
      async all() { return { results: sqlite.prepare(sql).all(...args).map(row => ({ ...row })) }; },
      async run() { const info = sqlite.prepare(sql).run(...args); return { meta: { changes: Number(info.changes) } }; }
    };
    return statement;
  };
  const database = {
    prepare,
    async batch(statements) {
      sqlite.exec("BEGIN");
      try {
        const results = [];
        for (const statement of statements) results.push(await statement.run());
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    }
  };
  return { sqlite, database };
}

async function createFixture() {
  const fixture = createDatabase();
  fixture.sqlite.exec(`
    CREATE TABLE users (employee_no TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL, is_active INTEGER NOT NULL);
    CREATE TABLE shift_log_sessions (token_hash TEXT PRIMARY KEY, employee_no TEXT NOT NULL, expires_at TEXT NOT NULL, last_used_at TEXT NOT NULL);
    CREATE TABLE limestone_receipts (id TEXT PRIMARY KEY, receipt_date TEXT, unit_no INTEGER, quantity_ton REAL);
    CREATE TABLE limestone_usage_records (id TEXT PRIMARY KEY, usage_date TEXT NOT NULL, unit_no INTEGER NOT NULL, start_stock REAL NOT NULL,
      receipt_quantity REAL NOT NULL DEFAULT 0, end_stock REAL NOT NULL, usage_quantity REAL NOT NULL, ois_tag TEXT NOT NULL DEFAULT '',
      ois_request_id TEXT NOT NULL DEFAULT '', ois_collected_at TEXT NOT NULL DEFAULT '', agent_id TEXT NOT NULL DEFAULT '',
      calculation_mode TEXT NOT NULL DEFAULT 'single', batch_id TEXT NOT NULL DEFAULT '', created_by_id TEXT NOT NULL DEFAULT '',
      created_by_name TEXT NOT NULL DEFAULT '', updated_by_id TEXT NOT NULL DEFAULT '', updated_by_name TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1, UNIQUE (usage_date, unit_no));
    INSERT INTO limestone_usage_records (id, usage_date, unit_no, start_stock, receipt_quantity, end_stock, usage_quantity, created_at, updated_at)
      VALUES ('l-1', '2026-12-27', 1, 353.495, 31.1, 362.669, 21.92, 'x', 'x'), ('l-2', '2026-12-27', 2, 322.749, 88.49, 373.579, 37.66, 'x', 'x');
  `);
  fixture.sqlite.prepare("INSERT INTO users VALUES (?, ?, ?, 1)").run("operator-1", "시험 사용자", "user");
  fixture.sqlite.prepare("INSERT INTO shift_log_sessions VALUES (?, ?, ?, ?)").run(
    createHash("sha256").update(TOKEN).digest("hex"), "operator-1", "2099-01-01T00:00:00.000Z", new Date().toISOString());
  await __oisDataRequestsTest.ensureAuxiliaryMaterialDailyTable(fixture.database);
  const insert = fixture.sqlite.prepare(`INSERT INTO auxiliary_material_daily (id, record_date, unit_no, limestone_receipt_ton, limestone_usage_tpd,
    lime_slurry_flow_m3h, lime_slurry_density_kgm3, lime_powder_tpd, ammonia_flow_m3h, ammonia_m3d, sox_ppm, nox_ppm, sample_count, is_complete,
    created_at, updated_at, revision) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 24, 1, ?, ?, 1)`);
  insert.run("a-1", "2026-12-27", 1, 31.1, 21.92, 0.717374, 1068, 1.838773, 0.0355, 0.852, 13.264583, 3.13, "2026-12-27T08:00:00Z", "2026-12-27T08:00:00Z");
  insert.run("a-2", "2026-12-27", 2, 88.49, 37.66, 0.61075, 1068, 1.565474, 0.044292, 1.063008, 9.966667, 3.3975, "2026-12-27T08:00:00Z", "2026-12-27T08:00:00Z");
  fixture.sqlite.prepare(`INSERT INTO auxiliary_material_density_settings (unit_no, density_kgm3, effective_from, created_at, updated_at, revision)
    VALUES (1, 1068, '2026-08-10', 'x', 'x', 1), (2, 1068, '2026-08-10', 'x', 'x', 1)`).run();
  return fixture;
}

async function postEdit(database, item) {
  const response = await onRequestPost({
    request: new Request("https://shift.test/api/ois-data-requests", {
      method: "POST",
      headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ action: "update_auxiliary_material_rows", items: [item] })
    }),
    env: { DB: database }
  });
  return { status: response.status, body: await response.json() };
}

async function getHistory(database) {
  const response = await onRequestGet({
    request: new Request("https://shift.test/api/ois-data-requests?action=materials_history&startDate=2026-12-27&endDate=2026-12-27", {
      headers: { Authorization: `Bearer ${TOKEN}` }
    }),
    env: { DB: database }
  });
  return response.json();
}

const manualOf = (sqlite, unitNo) => JSON.parse(sqlite.prepare(
  "SELECT manual_fields_json FROM auxiliary_material_daily WHERE record_date = '2026-12-27' AND unit_no = ?").get(unitNo).manual_fields_json);

test("손으로 고친 칸만 기록하고, 석회석 칸과 바뀌지 않은 칸은 기록하지 않는다", async () => {
  const { sqlite, database } = await createFixture();
  const result = await postEdit(database, {
    recordDate: "2026-12-27", unitNo: 1, revision: 1,
    changedFields: ["soxPpm", "limestoneUsageTpd", "noxPpm"],
    values: { soxPpm: 14, limestoneUsageTpd: 22.5, noxPpm: 3.13 },
    remarksChanged: false
  });
  assert.equal(result.status, 200, result.body.message);
  const manual = manualOf(sqlite, 1);
  assert.deepEqual(Object.keys(manual), ["soxPpm"], "NOx는 같은 값, 석회석은 석회석 화면 값이라 기록하지 않음");
  assert.equal(manual.soxPpm.by, "시험 사용자");
  assert.match(manual.soxPpm.at, /^2\d{3}-\d{2}-\d{2}T/);
  assert.deepEqual(manualOf(sqlite, 2), {}, "다른 호기는 그대로");

  const second = await postEdit(database, {
    recordDate: "2026-12-27", unitNo: 1, revision: 2,
    changedFields: ["ammoniaM3d"], values: { ammoniaM3d: 0.9 }, remarksChanged: false
  });
  assert.equal(second.status, 200, second.body.message);
  assert.deepEqual(Object.keys(manualOf(sqlite, 1)).sort(), ["ammoniaM3d", "soxPpm"], "앞서 고친 칸 기록은 남음");

  const remarksOnly = await postEdit(database, {
    recordDate: "2026-12-27", unitNo: 2, revision: 1, changedFields: [], values: {}, remarksChanged: true, remarks: "점검"
  });
  assert.equal(remarksOnly.status, 200, remarksOnly.body.message);
  assert.deepEqual(manualOf(sqlite, 2), {}, "비고만 고치면 값 기록 없음(비고는 OIS로 다시 받아도 그대로)");
});

test("조회 응답에 고친 칸과 밀도 고정값이 같이 온다", async () => {
  const { database } = await createFixture();
  await postEdit(database, {
    recordDate: "2026-12-27", unitNo: 2, revision: 1, changedFields: ["noxPpm"], values: { noxPpm: 3.5 }, remarksChanged: false
  });
  const history = await getHistory(database);
  assert.equal(history.ok, true);
  const unitTwo = history.items.find(item => item.unitNo === 2);
  assert.deepEqual(Object.keys(unitTwo.manualFields), ["noxPpm"]);
  assert.deepEqual(history.items.find(item => item.unitNo === 1).manualFields, {});
  assert.deepEqual(history.fixedDensitySettings.map(setting => [setting.unitNo, setting.densityKgm3, setting.effectiveFrom]),
    [[1, 1068, "2026-08-10"], [2, 1068, "2026-08-10"]]);
});

test("OIS로 다시 받아 저장하면 고친 칸 기록을 비운다", async () => {
  const { sqlite, database } = await createFixture();
  await postEdit(database, {
    recordDate: "2026-12-27", unitNo: 1, revision: 1, changedFields: ["soxPpm"], values: { soxPpm: 14 }, remarksChanged: false
  });
  assert.deepEqual(Object.keys(manualOf(sqlite, 1)), ["soxPpm"]);
  const unit = { startStock: 353.495, endStock: 362.669, limeSlurryFlowM3h: 0.717374, limeSlurryDensityKgm3: 1068, ammoniaFlowM3h: 0.0355,
    soxPpm: 13.264583, noxPpm: 3.13, sampleCount: 24 };
  await __oisDataRequestsTest.saveAuxiliaryMaterialDailyRecords(database, {
    requestItem: { targetDate: "2026-12-27", requestedById: "operator-1", requestedByName: "시험 사용자" },
    rawResult: { targetDate: "2026-12-27", unitOne: unit, unitTwo: unit }
  });
  assert.deepEqual(manualOf(sqlite, 1), {});
  const row = sqlite.prepare("SELECT sox_ppm FROM auxiliary_material_daily WHERE record_date = '2026-12-27' AND unit_no = 1").get();
  assert.ok(Math.abs(row.sox_ppm - 13.264583) < 1e-6, "OIS 값으로 바뀜");
});

test("저장된 기록이 망가져 있어도 조회는 빈 기록으로 읽는다", () => {
  const parse = __oisDataRequestsTest.parseAuxiliaryMaterialManualFields;
  assert.deepEqual(parse("not json"), {});
  assert.deepEqual(parse("[1,2]"), {});
  assert.deepEqual(parse('{"limestoneUsageTpd":{"by":"a"},"soxPpm":"x","noxPpm":{"by":"b","at":"c"}}'), { noxPpm: { by: "b", at: "c" } });
});

function loadModel() {
  const context = { console, Number, Math, Date, JSON, Object, String, Array, Map, Set };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(read("../maintenance/auxiliary-material-review-v1.js"), context);
  return context.GSAuxiliaryReviewV1;
}

/* 12월 2호기 실제 값 일부(운영 D1, 12-29 확인) */
const december = [
  { recordDate: "2026-12-11", unitNo: 2, soxPpm: 13.285833, noxPpm: 3.36625, limePowderTpd: 1.465189, limestoneUsageTpd: 49.17, limestoneReceiptTon: 30.58 },
  { recordDate: "2026-12-12", unitNo: 2, soxPpm: 0.34, noxPpm: 2.997917, limePowderTpd: 0.143965, limestoneUsageTpd: -4.46, limestoneReceiptTon: 0 },
  { recordDate: "2026-12-13", unitNo: 2, soxPpm: 0.092917, noxPpm: 0.787917, limePowderTpd: 0.005875, limestoneUsageTpd: 0, limestoneReceiptTon: 31.87 },
  { recordDate: "2026-12-17", unitNo: 2, soxPpm: 0.207083, noxPpm: -0.2, limePowderTpd: 0.006195, limestoneUsageTpd: 0, limestoneReceiptTon: 0 },
  { recordDate: "2026-12-23", unitNo: 2, soxPpm: 11.214583, noxPpm: 2.974583, limePowderTpd: 1.144576, limestoneUsageTpd: 56.08, limestoneReceiptTon: 29.8 },
  { recordDate: "2026-12-26", unitNo: 2, soxPpm: null, noxPpm: null, limePowderTpd: null, limestoneUsageTpd: 45.37, limestoneReceiptTon: 0 },
  { recordDate: "2026-12-23", unitNo: 1, soxPpm: 13.875833, noxPpm: 3.132917, limePowderTpd: 1.921011, limestoneUsageTpd: 55.68, limestoneReceiptTon: 30.64 }
];

test("정지일은 그날 SOx 평균이 1ppm 미만인 날이고, 값이 없는 날은 정지로 보지 않는다", () => {
  const M = loadModel();
  assert.equal(M.isStoppedDay({ soxPpm: 0.34 }), true);
  assert.equal(M.isStoppedDay({ soxPpm: -0.01875 }), true);
  assert.equal(M.isStoppedDay({ soxPpm: 1 }), false);
  assert.equal(M.isStoppedDay({ soxPpm: 8.49 }), false, "다시 기동한 날(일부만 운전)은 운전일");
  assert.equal(M.isStoppedDay({ soxPpm: null }), false);
  assert.equal(M.isStoppedDay({ soxPpm: "" }), false);
  assert.deepEqual([...M.stoppedUnits(december, "2026-12-12")], [2]);
  assert.deepEqual([...M.stoppedUnits(december, "2026-12-23")], []);
});

test("월 평균은 운전한 날만(0과 빈칸도 뺌), 정지 중 음수는 평균에 들어가지 않는다", () => {
  const M = loadModel();
  const sox = M.runningAverage(december, 2, "soxPpm");
  assert.ok(Math.abs(sox - (13.285833 + 11.214583) / 2) < 1e-9);
  const nox = M.runningAverage(december, 2, "noxPpm");
  assert.ok(Math.abs(nox - (3.36625 + 2.974583) / 2) < 1e-9, "12/17 −0.2는 빠짐");
  const usage = M.runningAverage(december, 2, "limestoneUsageTpd");
  assert.ok(Math.abs(usage - (49.17 + 56.08 + 45.37) / 3) < 1e-9, "SOx가 없는 날은 정지가 아니라 사용량은 들어감");
  assert.equal(M.runningAverage([], 2, "soxPpm"), null);
});

test("월 합계: 입고량은 정지일 포함 모두, 사용량은 음수를 0으로", () => {
  const M = loadModel();
  const unitTwo = M.monthTotals(december, 2);
  assert.ok(Math.abs(unitTwo.receipt - (30.58 + 31.87 + 29.8)) < 1e-9);
  assert.ok(Math.abs(unitTwo.usage - (49.17 + 56.08 + 45.37)) < 1e-9, "12/12 −4.46은 0으로(표에 보이는 값)");
  assert.deepEqual({ ...M.monthTotals([], 1) }, { receipt: null, usage: null });
});

test("다시 조회 전 안내: 고친 칸을 날짜·호기별로 묶어 보여 준다", () => {
  const M = loadModel();
  const items = [
    { recordDate: "2026-12-27", unitNo: 1, manualFields: { soxPpm: { by: "가", at: "x" }, noxPpm: { by: "가", at: "x" } } },
    { recordDate: "2026-12-27", unitNo: 2, manualFields: {} },
    { recordDate: "2026-12-26", unitNo: 2, manualFields: { ammoniaM3d: { by: "나", at: "y" } } }
  ];
  const list = M.manualFieldList(items, ["2026-12-27"]);
  assert.equal(list.length, 2);
  assert.equal(M.describeManual(list), "12/27 1호기 SOx, NOx");
  assert.equal(M.manualFieldList(items, ["2026-12-25"]).length, 0);
  assert.equal(M.kstStamp("2026-12-28T15:32:53.694Z"), "12/29 00:32");
});

test("밀도 고정값을 바꿀 때 바뀐 내용만 적는다", () => {
  const M = loadModel();
  const current = [{ unitNo: 1, densityKgm3: 1068, effectiveFrom: "2026-08-10" }, { unitNo: 2, densityKgm3: 1068, effectiveFrom: "2026-08-10" }];
  assert.deepEqual([...M.densityChanges(current, { effectiveFrom: "2026-08-10", densities: ["1068.0", "1068"] })], []);
  assert.deepEqual([...M.densityChanges(current, { effectiveFrom: "2026-12-29", densities: ["1068", "1070.5"] })],
    ["적용 시작일 2026-08-10 → 2026-12-29", "2호기 1,068.0 → 1,070.5 kg/m³"]);
  assert.equal(M.densityChanges([null, null], { effectiveFrom: "2026-12-29", densities: ["1068", "1068"] }).length, 3, "처음 저장");
});

test("index.html이 script.js 뒤에 새 파일을 부르고, 같은 동작 버튼과 겹치는 숫자를 숨긴다", () => {
  const html = read("../index.html");
  const runtime = html.search(/src="script\.js\?/);
  const script = html.indexOf('/maintenance/auxiliary-material-review-v1.js?v=20261229-v1" defer');
  assert.ok(runtime > 0 && script > runtime, "script.js가 만든 함수를 감싸므로 뒤에 와야 함");
  assert.ok(html.includes('/maintenance/auxiliary-material-review-v1.css?v=20261229-v1'));
  const css = read("../maintenance/auxiliary-material-review-v1.css");
  assert.match(css, /#refreshAuxiliaryMaterialHistoryButton \{ display: none !important; \}/);
  assert.match(css, /#auxiliaryMaterialRowCount \{ display: none !important; \}/);
  assert.match(css, /:not\(\.aux-settings-open\) \.auxiliary-material-density-setting/);
  const source = read("../maintenance/auxiliary-material-review-v1.js");
  assert.match(source, /fixedDensitySettings = result\.fixedDensitySettings/);
  assert.match(source, /"\[재조회\]"\) button\.textContent = "다시 조회"/);
});
