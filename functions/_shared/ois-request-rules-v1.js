/* OIS_REQUEST_RULES_V1 (2026-12-25) — 효율팀 하루치 자료 조회 규칙. 저장·조회는 하지 않는 순수 함수만 둔다. */

/* 1) 하루가 끝나야 나오는 자료 --------------------------------------------------
 * 2026-08-06~12-25 기록: 석회석·Silo·증기·수처리를 그날 날짜로 200번 눌렀지만 쓸 수 있는 값은 한 번도 없었다
 * (193번 실패, 수처리 7번은 전부 0). 전일 24시 값은 00:15쯤 OIS에 들어온다(00:12까지는 모두 실패, 00:13~14에 가끔 성공).
 */
export const DAY_CLOSED_REQUEST_TYPES = Object.freeze(['limestone_stock', 'silo_level', 'steam_status', 'water_environment']);
export const DAY_CLOSE_READY_MINUTE = 15;

const label = date => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
const shiftDay = (date, days) => new Date(Date.parse(date + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10);

export function dayNotReadyMessage(targetDate, now = Date.now()) {
  const kst = new Date(now + 9 * 3600000);
  const today = kst.toISOString().slice(0, 10);
  if (targetDate > today) return `${label(targetDate)}은 아직 오지 않은 날짜입니다. 날짜를 확인해 주세요.`;
  if (targetDate === today) {
    return `오늘(${label(targetDate)}) 자료는 아직 없습니다. 하루치 값은 밤 12시가 지나야 나옵니다. 어제(${label(shiftDay(today, -1))}) 날짜로 조회해 주세요.`;
  }
  const minutes = kst.getUTCHours() * 60 + kst.getUTCMinutes();
  if (targetDate === shiftDay(today, -1) && minutes < DAY_CLOSE_READY_MINUTE) {
    return `어제(${label(targetDate)}) 값은 보통 밤 12시 ${DAY_CLOSE_READY_MINUTE}분쯤 다 들어옵니다. 그 뒤에 다시 눌러 주세요.`;
  }
  return '';
}

/* 2) 잠깐 어긋난 실패는 한 번 더 --------------------------------------------------
 * OIS를 오래 안 쓰다 처음 조회하면 화면 전환·응답 읽기가 한 번 어긋난다. 기록상 석회석은
 * 16번 중 16번이 바로 다시 누르면 성공했다. 값이 없어서 난 실패(24시 값·재고값)는 다시 하지 않는다.
 */
const RETRY_REQUEST_TYPES = new Set(['limestone_stock', 'auxiliary_materials']);
const TRANSIENT_FAILURE = /Protocol error|No resource with given identifier|LOG SHEET 메뉴 (?:조회 실패|전환을 확인하지 못)|LOG SHEET 조회 화면이 열리지 않|부재료 LOG SHEET 응답을 받지 못/;
export const AUTO_RETRY_MARK = '자동으로 한 번 더 조회 중';

export function shouldRetryOnce(row, errorMessage) {
  return Boolean(row) && RETRY_REQUEST_TYPES.has(String(row.request_type || '')) &&
    row.status === 'processing' && TRANSIENT_FAILURE.test(String(errorMessage || '')) &&
    !String(row.error_message || '').startsWith(AUTO_RETRY_MARK);
}

/* 3) 증기 생산량·판매량 이어 쓰기 --------------------------------------------------
 * 생산량(LOG SHEET)과 판매량(일별 판매)은 따로 읽는다. 판매량은 새벽 4시쯤에야 올라와서 나중에 다시
 * 조회하는데, 그때 생산량 화면이 안 열리면 앞서 받은 생산량이 사라졌다(11-23, 12-02, 12-08, 12-14).
 * 같은 날짜의 앞선 완료 결과에서 빠진 반쪽만 그대로 이어 쓴다. 값을 새로 만들지 않는다.
 */
const STEAM_HALVES = Object.freeze({
  production: ['unitOneProduction', 'unitTwoProduction', 'totalProduction', 'productionSource', 'productionCollectedAt', 'unitOne', 'unitTwo'],
  sales: ['steamSalesLowPressure', 'steamSalesHighPressure', 'steamSales', 'averageSteamSales', 'salesSource', 'salesCollectedAt']
});
const number = value => value === null || value === undefined || value === '' ? null : Number.isFinite(Number(value)) ? Number(value) : null;
const hasProduction = result => ['unitOneProduction', 'unitTwoProduction', 'totalProduction'].every(key => number(result?.[key]) !== null);
const hasSales = result => ['steamSalesLowPressure', 'steamSalesHighPressure', 'steamSales'].every(key => number(result?.[key]) !== null);
export const isSteamComplete = result => hasProduction(result) && hasSales(result);

export function fillSteamHalves(result, olderResult) {
  if (!result || !olderResult || isSteamComplete(result)) return result;
  const takeProduction = !hasProduction(result) && hasProduction(olderResult);
  const takeSales = !hasSales(result) && hasSales(olderResult);
  if (!takeProduction && !takeSales) return result;
  const filled = { ...result };
  const copy = keys => { for (const key of keys) if (olderResult[key] !== undefined) filled[key] = olderResult[key]; };
  if (takeProduction) { copy(STEAM_HALVES.production); filled.productionComplete = true; filled.productionError = ''; }
  if (takeSales) { copy(STEAM_HALVES.sales); filled.salesComplete = true; filled.salesError = ''; }
  filled.complete = isSteamComplete(filled);
  const total = number(filled.totalProduction);
  filled.salesRate = filled.complete && total > 0 ? Math.round(number(filled.steamSales) / total * 100000) / 1000 : null;
  return filled;
}

/* 4) 숨김 Excel은 한 번에 하나만 --------------------------------------------------
 * Bed Ash(OIS 줄)와 혼소율·유기성 Silo·일일운전·Blower·기동 실적(Excel 줄)은 회사 PC의 같은 숨김 Excel을 쓴다.
 * 두 줄을 한꺼번에 내주면 서로 부딪쳐 하나가 실패하고 회사 PC의 Excel 조회가 멈춘다(2026-12-18 06:52).
 * 그래서 하나만 내주고, 나머지는 앞의 것이 끝난 뒤 다음 확인 때 내준다. 먼저 누른 것이 먼저이고,
 * 새벽 자동 수집은 사람이 누른 것보다 뒤다. 돌려주는 값은 이번에 미룰 줄 이름('ois'·'excel')이다.
 */
const HIDDEN_EXCEL_TYPES = Object.freeze({
  ois: new Set(['bed_ash_level']),
  excel: new Set(['cofiring_daily', 'cofiring_period', 'organic_silo_dataparc', 'daily_operation_data', 'blower_runtime_probe', 'startup_actual_minute'])
});

export function hiddenExcelLaneToHold(candidates, isAutomatic = () => false) {
  const { ois, excel } = candidates || {};
  if (!HIDDEN_EXCEL_TYPES.ois.has(ois?.request_type) || !HIDDEN_EXCEL_TYPES.excel.has(excel?.request_type)) return '';
  if (isAutomatic(ois)) return 'ois';
  return String(ois.requested_at || '') <= String(excel.requested_at || '') ? 'excel' : 'ois';
}

export const withoutHiddenExcel = (lane, requestTypes) => requestTypes.filter(type => !HIDDEN_EXCEL_TYPES[lane].has(type));
