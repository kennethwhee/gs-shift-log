/* SOLAR_DAY_ALIGN_V1 (2026-12-25)
 * 태양광 일일·월간·년간 값의 날짜 맞추기.
 *
 * 최종 엑셀 B4는 회의일이고 그 안의 태양광은 회의 전날 실적이다. 그런데 2026-09-29부터
 * 기준 취합본(전날 최종 엑셀)을 붙일 때 B4 날짜 그대로 저장해서, 자동 적산 저장의 태양광이
 * 하루씩 밀렸다(12-18 줄에 12-17 값).
 *
 * 저장된 줄은 지우거나 고치지 않는다. 읽을 때 TO가 입력한 일일 발전량과 맞춰 본래 날짜를 찾는다.
 *   - 그날 TO 값과 같으면      → 그날 줄이 맞다.
 *   - 전날 TO 값과만 같으면    → 하루 밀린 줄이다. 그 누적은 전날의 확정 누적이다.
 *   - 둘 다 다르거나 둘 다 같으면 → 사람이 고친 값일 수 있어 건드리지 않고, 누적 출발값으로도 쓰지 않는다.
 */
const SAME_DAY_TOLERANCE = 0.6;
export const SOLAR_KEYS = Object.freeze(['powerSolar', 'powerSolarMonthly', 'powerSolarYearly']);

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const number = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
const near = (left, right) => left !== null && right !== null && Math.abs(left - right) <= SAME_DAY_TOLERANCE;

export function addDays(date, amount) {
  const value = new Date(date + 'T00:00:00Z');
  value.setUTCDate(value.getUTCDate() + amount);
  return value.toISOString().slice(0, 10);
}

export function parseValues(json) {
  try {
    const values = JSON.parse(json || '{}');
    return isObject(values) ? values : {};
  } catch {
    return {};
  }
}

export function toDailyMap(rows) {
  const map = new Map();
  for (const row of rows || []) {
    const daily = number(parseValues(row?.values_json).solarDailyGeneration);
    if (row?.target_date && daily !== null) map.set(row.target_date, daily);
  }
  return map;
}

// 'own' 그날 값 · 'previous' 하루 밀린 값 · 'legacy' TO 입력이 없던 때 · 'unknown' 판단하지 않음
export function solarRowOwner(date, values, toDaily) {
  const daily = number(values?.powerSolar);
  if (daily === null) return 'none';
  const own = toDaily.get(date) ?? null;
  const previous = toDaily.get(addDays(date, -1)) ?? null;
  if (own === null && previous === null) return 'legacy';
  const isOwn = near(daily, own), isPrevious = near(daily, previous);
  if (isOwn && !isPrevious) return 'own';
  if (isPrevious && !isOwn) return 'previous';
  return 'unknown';
}

export function withoutShiftedSolar(date, values, toDaily) {
  if (!isObject(values) || solarRowOwner(date, values, toDaily) !== 'previous') return values;
  const kept = { ...values };
  for (const key of SOLAR_KEYS) delete kept[key];
  return kept;
}

/* 날짜별 확정 누적: 최종 엑셀(기준 취합본)에서 읽은 값 < 오전회의 전력 카드에서 직접 고친 값 */
export function officialCumulatives(historyRows, cardRows, toDaily) {
  const official = new Map();
  const resetAt = new Map();
  const put = (date, monthly, yearly) => {
    if (monthly === null && yearly === null) return;
    const current = official.get(date) || {};
    official.set(date, { monthly: monthly ?? current.monthly ?? null, yearly: yearly ?? current.yearly ?? null });
  };
  const own = [];
  for (const row of historyRows || []) {
    if (Number(row?.reset_active || 0) === 1) { resetAt.set(row.target_date, '9999'); continue; }
    if (row?.reset_at) resetAt.set(row.target_date, String(row.reset_at));
    const values = parseValues(row?.values_json);
    const owner = solarRowOwner(row.target_date, values, toDaily);
    const monthly = number(values.powerSolarMonthly), yearly = number(values.powerSolarYearly);
    if (owner === 'previous') put(addDays(row.target_date, -1), monthly, yearly);
    else if (owner === 'own' || owner === 'legacy') own.push([row.target_date, monthly, yearly]);
  }
  for (const item of own) put(...item);
  for (const row of cardRows || []) {
    if (Number(row?.is_active ?? 1) !== 1 || String(row.updated_at || '') <= (resetAt.get(row.target_date) || '')) continue;
    const values = parseValues(row.values_json);
    put(row.target_date, number(values.solarMonthlyCumulative), number(values.solarYearlyCumulative));
  }
  return official;
}

const firstDay = (date, kind) => kind === 'monthly' ? date.slice(0, 7) + '-01' : date.slice(0, 4) + '-01-01';

/* 가장 가까운 확정 누적 + 그 뒤 TO 일일 합. 중간에 빠진 날이 있으면 만들지 않는다(null). */
export function cumulativeFromOfficial(date, kind, toDaily, official) {
  const start = firstDay(date, kind);
  let sum = 0;
  for (let day = date; day >= start; day = addDays(day, -1)) {
    const value = official.get(day)?.[kind] ?? null;
    if (value !== null && plausible(day, kind, value, start, toDaily)) return { total: value + sum, from: day };
    const daily = toDaily.get(day);
    if (daily === undefined) return null;
    sum += daily;
  }
  return null;
}

/* SOLAR_MISSING_DAYS_V1 (2026-12-29)
 * 누적을 이어 세지 못한 까닭: 가장 가까운 확정 누적 뒤로 일일 발전량이 빠진 날(오래된 날부터).
 * 12/27을 비워 둔 채 12/28만 넣으면 월간·년간 누적이 말없이 '-'로 나왔다. */
export function missingDays(date, kind, toDaily, official) {
  const start = firstDay(date, kind), days = [];
  for (let day = date; day >= start; day = addDays(day, -1)) {
    const value = official.get(day)?.[kind] ?? null;
    if (value !== null && plausible(day, kind, value, start, toDaily)) break;
    if (!toDaily.has(day)) days.push(day);
  }
  return days.reverse();
}

// 12-03 최종 엑셀은 월이 바뀌었는데 11월 누적(7,724)이 이어져 있었다. 그 달 일일 합과 크게 다르면 출발값으로 쓰지 않는다.
function plausible(day, kind, value, start, toDaily) {
  if (value < (toDaily.get(day) ?? 0) - SAME_DAY_TOLERANCE) return false;
  if (kind !== 'monthly') return true;
  let sum = 0;
  for (let current = start; current <= day; current = addDays(current, 1)) {
    const daily = toDaily.get(current);
    if (daily === undefined) return true;
    sum += daily;
  }
  return Math.abs(value - sum) <= Math.max(200, sum * 0.25);
}
