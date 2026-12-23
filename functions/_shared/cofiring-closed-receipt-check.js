// COFIRING_CLOSED_RECEIPT_CHECK_V1
// 마감을 저장한 뒤에 그 날짜의 유기성 하역기록이 등록·수정·삭제됐는지 비교한다.
// 읽기 전용: 마감값·revision·version은 바꾸지 않고, 다시 마감이 필요할 때만 receiptCheck를 덧붙인다.
// 입고 기준은 /api/solid-fuel-trouble?receiptStart=… 과 같다(하역을 마친 기록 = unloading_date + 출고 시각).

// 톤수 소수점 정정처럼 혼소율에 영향이 없는 차이는 알리지 않는다.
export const RECEIPT_CHECK_MIN_DIFF_TONS=0.05;
// 완료 하역 기준 입고량으로 마감한 자료(2026-10-01~, validationVersion 6)부터 비교한다.
export const RECEIPT_CHECK_MIN_VALIDATION_VERSION=6;

const SQL=`SELECT c.target_date,
    json_extract(c.snapshot_json,'$.manual.receipts.organic') AS closed_tons,
    json_extract(c.snapshot_json,'$.manual.inputMode') AS input_mode,
    json_extract(c.snapshot_json,'$.organicUsage.basis') AS usage_basis,
    json_extract(c.snapshot_json,'$.organicUsage.usage') AS closed_usage,
    SUM(CASE WHEN u.id IS NOT NULL AND u.deleted_at IS NULL THEN 1 ELSE 0 END) AS current_count,
    SUM(CASE WHEN u.id IS NOT NULL AND u.deleted_at IS NULL THEN u.receipt_tons ELSE 0 END) AS current_tons,
    SUM(CASE WHEN u.deleted_at IS NULL AND u.created_at>c.updated_at THEN 1 ELSE 0 END) AS late_count,
    SUM(CASE WHEN u.deleted_at IS NULL AND u.created_at>c.updated_at THEN u.receipt_tons ELSE 0 END) AS late_tons,
    MAX(CASE WHEN u.created_at>c.updated_at OR u.updated_at>c.updated_at OR u.deleted_at>c.updated_at THEN 1 ELSE 0 END) AS touched
  FROM cofiring_closed_snapshots c
  LEFT JOIN solid_fuel_unloading_logs u
    ON u.unloading_date=c.target_date AND u.fuel_type='organic' AND u.receipt_tons IS NOT NULL AND u.departure_time<>''
  WHERE c.target_date>=? AND c.target_date<? AND json_valid(c.snapshot_json)
    AND json_extract(c.snapshot_json,'$.validationVersion')>=${RECEIPT_CHECK_MIN_VALIDATION_VERSION}
  GROUP BY c.target_date`;

const finite=value=>value===null||value===undefined||value===''||typeof value==='boolean'?null:
  Number.isFinite(Number(value))?Number(value):null;
const round=value=>Math.round(value*10000)/10000;
const tons=value=>value.toLocaleString('ko-KR',{minimumFractionDigits:2,maximumFractionDigits:2})+' t';

export function receiptCheckFromRow(row){
  const closedTons=finite(row?.closed_tons),currentTons=finite(row?.current_tons);
  if(closedTons===null||currentTons===null)return null;
  const diff=round(currentTons-closedTons);
  if(Math.abs(diff)<=RECEIPT_CHECK_MIN_DIFF_TONS)return null;
  // 입고량을 직접 입력해 마감한 날은 일부러 다르게 넣었을 수 있다. 마감 뒤 하역기록이 바뀐 경우만 알린다.
  if(row.input_mode==='manual'&&Number(row.touched)!==1)return null;
  const lateCount=finite(row.late_count)||0,lateTons=finite(row.late_tons)||0;
  const late=lateCount>0&&Math.abs(round(diff-lateTons))<=RECEIPT_CHECK_MIN_DIFF_TONS;
  const usage=finite(row.closed_usage);
  // 사용량 = 시작재고 + 입고량 - 종료재고로 마감한 날만 다시 계산했을 때의 사용량을 안내한다.
  const recalculated=row.usage_basis==='dataparc-inventory-balance-v1'&&usage!==null&&usage+diff>=0;
  return {
    closedTons:round(closedTons),currentTons:round(currentTons),currentCount:finite(row.current_count)||0,
    lateCount,lateTons:round(lateTons),
    label:late?`마감 뒤 하역 ${lateCount}대(${tons(lateTons)}) 등록`:`마감 뒤 하역기록 변경(${diff>0?'+':'-'}${tons(Math.abs(diff))})`,
    ...(recalculated?{closedUsage:round(usage),nextUsage:round(usage+diff)}:{})
  };
}

// from 이상 to 미만 날짜의 비교 결과. 하역기록 표를 읽지 못해도 마감자료 조회는 막지 않는다.
export async function closedReceiptChecks(db,from,to){
  const checks=new Map();
  try{
    const rows=await db.prepare(SQL).bind(from,to).all();
    for(const row of rows?.results||[]){
      const check=receiptCheckFromRow(row);
      if(check)checks.set(String(row.target_date),check);
    }
  }catch(error){console.warn('cofiring closed receipt check:',error);}
  return checks;
}
