/* WATER_BALANCE_V1 (2026-12-29) — 순수 사용량 검산
 *
 * OIS 일일 운전일지(환경)의 순수 사용량은 아래 식으로 나온다.
 *   순수 사용 = 전날 순수 재고 + 그날 순수 생산 - 그날 순수 재고
 * 새벽에는 이 식의 '순수 생산'이 아직 0이거나 전날 것이어서 사용량이 크게 틀린다.
 * (12/26: 207, 실제 1,368 · 11/26: 4,310, 실제 1,909 · 9/6: -1,643, 실제 1,163)
 *
 * 9/1~12/27 새벽에 받은 66일 가운데 18일이 그랬고, 나머지 48일은 이 식과 1 이내로 같았다.
 * OIS가 나중에 스스로 바로잡은 5번도 모두 이 식의 값과 1 이내로 같았다.
 *
 * 저장된 줄은 고치지 않는다. 읽을 때만 바로잡고, OIS에 나온 값은 pureWaterUsageOis로 함께 준다.
 * 전날 재고가 없거나 재고·생산이 0이면 검산할 수 없으므로 OIS 값을 그대로 둔다.
 */
const TYPE = 'water_environment';
export const WATER_USAGE_TOLERANCE = 50;   // 새벽 재고는 나중에 7 t쯤 달라지기도 한다. 틀린 날의 차이는 가장 작은 것이 367이었다

const number = value => value === null || value === undefined || value === '' || !Number.isFinite(Number(value)) ? null : Number(value);
const isDate = value => /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''));
const dayBefore = date => new Date(Date.parse(date + 'T00:00:00Z') - 86400000).toISOString().slice(0, 10);

export function settleWaterUsage(result, previousTank) {
  const production = number(result?.demiProduction);
  const tank = number(result?.demiWaterTankAmount);
  const usage = number(result?.pureWaterUsage);
  const before = number(previousTank);
  if (usage === null || !(production > 0) || !(tank > 0) || !(before > 0)) return result;
  const expected = Math.round(before + production - tank);
  if (expected < 0 || Math.abs(usage - expected) <= WATER_USAGE_TOLERANCE) return result;
  return { ...result, pureWaterUsage: expected, pureWaterUsageOis: usage };
}

/* 날짜별 마지막 순수 재고. 0은 아직 안 들어온 것이므로 쓰지 않는다. */
async function readTanks(db, dates) {
  const { results } = await db.prepare(`
    SELECT target_date, json_extract(result_json, '$.demiWaterTankAmount') AS tank
    FROM ois_data_requests
    WHERE request_type = ? AND target_date IN (SELECT value FROM json_each(?))
      AND +status = 'complete' AND json_valid(result_json)
    ORDER BY completed_at
  `).bind(TYPE, JSON.stringify(dates)).all();
  return new Map((results || []).filter(row => number(row.tank) > 0).map(row => [row.target_date, number(row.tank)]));
}

export async function applyWaterBalance(db, items) {
  const waters = (Array.isArray(items) ? items : []).filter(item =>
    item?.requestType === TYPE && isDate(item.targetDate) && item.result && typeof item.result === 'object' && !Array.isArray(item.result));
  if (!waters.length) return items;
  try {
    const tanks = await readTanks(db, [...new Set(waters.map(item => dayBefore(item.targetDate)))]);
    for (const item of waters) item.result = settleWaterUsage(item.result, tanks.get(dayBefore(item.targetDate)));
  } catch (error) {
    // 검산을 못 해도 OIS 값은 그대로 보여 준다.
    console.error('순수 사용량 검산 실패:', error);
  }
  return items;
}
