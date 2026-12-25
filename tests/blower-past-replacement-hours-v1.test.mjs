import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import * as blower from "../functions/api/blower-history.js";

// 지난 교체를 손으로 등록할 때 '당시 운전시간'에 지금 누적시간이 들어가지 않는지 본다.
const api = blower.__blowerHistoryTest;
const TAG = "104SDF01AN001";
const USER = { employeeNo: "2090001", name: "시험가" };

async function fixture() {
  const sqlite = new DatabaseSync(":memory:");
  const database = {
    prepare: sql => ({
      values: [],
      bind(...values) { this.values = values; return this; },
      async first() { return sqlite.prepare(sql).get(...this.values) || null; },
      async all() { return { results: sqlite.prepare(sql).all(...this.values) }; },
      async run() { return { meta: { changes: Number(sqlite.prepare(sql).run(...this.values).changes) } }; }
    }),
    async batch(statements) { const results = []; for (const statement of statements) results.push(await statement.run()); return results; }
  };
  await api.ensureSchema(database);
  sqlite.prepare(`UPDATE blower_history_assets SET last_replacement_at = '2026-09-04T00:00:00+09:00', cycle_started_at = '2026-09-04T00:00:00+09:00',
    cycle_start_state = 'started', cycle_start_revision = 's1', cycle_runtime_hours = 1859, cycle_runtime_anchor_at = '2026-12-24T15:03:21.000Z',
    cycle_runtime_state = 'stopped', cycle_runtime_revision = 'r1', runtime_hours = 1859 WHERE tag_number = ?`).run(TAG);
  const asset = () => ({ ...sqlite.prepare("SELECT * FROM blower_history_assets WHERE tag_number = ?").get(TAG) });
  const events = () => sqlite.prepare("SELECT event_type, event_date, runtime_hours FROM blower_history_events WHERE tag_number = ? ORDER BY event_date").all(TAG).map(row => ({ ...row }));
  return { database, asset, events };
}
const register = async (f, eventDate) => (await api.registerReplacement(f.database, USER, { tagNumber: TAG, eventDate, note: "시험" })).json();

test("지난 교체는 당시 운전시간을 비워 두고 지금 주기를 건드리지 않는다", async () => {
  const f = await fixture(), before = f.asset();
  const result = await register(f, "2024-04-22");
  assert.equal(result.ok, true);
  assert.match(result.message, /현재 Cycle은 변경하지 않았습니다/);
  assert.deepEqual(f.events(), [{ event_type: "replacement", event_date: "2024-04-22T00:00:00+09:00", runtime_hours: 0 }]);
  assert.deepEqual(f.asset(), before);
});

test("새 교체는 전처럼 그때까지의 누적시간을 적고 새 주기를 시작한다", async () => {
  const f = await fixture();
  const result = await register(f, "2026-12-25");
  assert.equal(result.ok, true);
  assert.deepEqual(f.events(), [{ event_type: "replacement", event_date: "2026-12-25T00:00:00+09:00", runtime_hours: 1859 }]);
  assert.equal(f.asset().cycle_runtime_hours, 0);
});
