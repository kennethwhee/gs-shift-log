/* COFIRING_SAVED_SETTINGS_V1
   날짜에 적용되는 발열량·보정계수를 서버에서 읽는다(적용 시작일이 그날 이전인 것 중 가장 늦은 값, 같은 시작일은 마지막 저장).
   - 마감 저장: 화면이 다른 날짜의 발열량이나 바뀌기 전 값으로 계산한 결과를 막는다(COFIRING_SETTINGS_GUARD_V1).
   - 월 목록: 마감 뒤 발열량이 바뀌어 혼소율이 달라지는 날을 찾는다.
   저장된 값이 없는 날짜는 확인하지 않는다. 읽기 전용. */
const TABLE='cofiring_calculation_settings_history';
const UNITS=['unit1','unit2'],FUELS=['coal','bio','organic','manure'];
const LABEL={coal:'Coal',bio:'Bio',organic:'유기성',manure:'축분',forest:'미이용산림'};
// 화면의 보정계수 칸은 소수 둘째 자리까지 쓴다.
const COEFFICIENT_TOLERANCE=0.0051;
const positive=value=>typeof value==='number'&&Number.isFinite(value)&&value>0;
const entry=value=>value!==null&&typeof value==='object'&&positive(value.calorific)&&positive(value.coefficient);

export function parseSavedSettings(row){
  let settings=null;try{settings=JSON.parse(row?.settings_json||'null');}catch(_){}
  if(!settings||typeof settings!=='object'||!UNITS.every(unit=>FUELS.every(fuel=>entry(settings[unit]?.[fuel]))))return null;
  return {effectiveDate:String(row.effective_date||''),settings};
}

export async function savedSettingsFor(db,targetDate){
  try{
    return parseSavedSettings(await db.prepare(`SELECT effective_date,settings_json FROM ${TABLE}
      WHERE effective_date<=? ORDER BY effective_date DESC,id DESC LIMIT 1`).bind(targetDate).first());
  }catch(_){return null;}
}

// 기간 안의 모든 적용값(늦은 날짜부터). 기간 시작 전에 저장된 마지막 값까지 읽는다.
export async function savedSettingsBetween(db,from,to){
  try{
    const rows=await db.prepare(`SELECT h.effective_date,h.settings_json FROM ${TABLE} h
      WHERE h.effective_date<? AND h.id=(SELECT MAX(x.id) FROM ${TABLE} x WHERE x.effective_date=h.effective_date)
        AND h.effective_date>=COALESCE((SELECT MAX(p.effective_date) FROM ${TABLE} p WHERE p.effective_date<=?),'')
      ORDER BY h.effective_date DESC`).bind(to,from).all();
    return (rows?.results||[]).map(parseSavedSettings).filter(Boolean);
  }catch(_){return [];}
}
export const settingsOn=(history,date)=>history.find(row=>row.effectiveDate<=date)||null;

// 계산에 쓴 값(used)과 저장값(saved)이 다른 연료. 미이용산림은 사용량이 있을 때만 본다.
export function settingsDifferences(saved,used,forestUsed=false){
  const found=[];
  for(const fuel of forestUsed?[...FUELS,'forest']:FUELS){
    for(const unit of UNITS){
      const a=saved?.[unit]?.[fuel],b=used?.[unit]?.[fuel];
      if(!a&&!b)continue;
      if(!a||!b||Math.abs(a.calorific-b.calorific)>1e-6||Math.abs(a.coefficient-b.coefficient)>COEFFICIENT_TOLERANCE){
        found.push({fuel,unit,saved:a||null,used:b||null});break;
      }
    }
  }
  return found;
}

const number=value=>positive(value)?value.toLocaleString('ko-KR',{maximumFractionDigits:2}):'없음';
export function settingsMismatchMessage(targetDate,differences){
  const parts=differences.map(({fuel,saved,used})=>saved&&used&&Math.abs(saved.calorific-used.calorific)<=1e-6
    ?`${LABEL[fuel]} 보정계수 계산 ${number(used.coefficient)} · 저장 ${number(saved.coefficient)}`
    :`${LABEL[fuel]} 계산 ${number(used?.calorific)} · 저장 ${number(saved?.calorific)}`);
  return `계산에 쓴 발열량이 ${targetDate}에 적용되는 저장값과 다릅니다(${parts.join(', ')}). [계산하기]를 다시 눌러 주세요. 그래도 같으면 화면을 새로고침해 주세요.`;
}
