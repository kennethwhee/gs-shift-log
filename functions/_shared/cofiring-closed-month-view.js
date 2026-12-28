/* COFIRING_CLOSED_MONTH_VIEW_V1
   마감 데이터 월 목록 한 번으로 표에 필요한 값을 모두 준다(날짜마다 상세를 다시 조회하지 않게).
   - effective     : 혼소조정까지 반영한 그날의 사용량·혼소율·열량(Gcal). 상세 보기와 같은 값이다.
   - settingsCheck : 마감 뒤 그 날짜의 발열량이 바뀌어, 다시 마감하면 종합 혼소율이 달라지는 날.
   마감값·revision·version은 바꾸지 않는다. 값을 확정하지 못한 날은 effective를 붙이지 않고 화면이 상세를 조회한다. */
import core from '../../maintenance/cofiring-core.js';
import { savedSettingsBetween, settingsDifferences, settingsOn } from './cofiring-saved-settings.js';

// 이보다 작은 차이(%p)는 소수 둘째 자리 반올림 수준이라 알리지 않는다.
export const SETTINGS_CHECK_MIN_DIFF=0.05;
const UNITS=['unit1','unit2'],FUELS=['coal','bio','organic','manure','forest'];
const finite=value=>typeof value==='number'&&Number.isFinite(value);

// 계측 이력까지 든 큰 결과에서 표에 필요한 숫자만 DB가 골라 준다.
const slim=root=>`json_object('period',json_object('durationHours',json_extract(snapshot_json,'${root}.period.durationHours')),
  'combined',json_object('fuelRatios',json_extract(snapshot_json,'${root}.combined.fuelRatios')),
  'units',json_object(${UNITS.map(unit=>`'${unit}',json_object(${FUELS.map(fuel=>
    `'${fuel}',json_object('quantity',json_extract(snapshot_json,'${root}.units.${unit}.${fuel}.quantity'))`).join(',')},
    'heats',json_extract(snapshot_json,'${root}.units.${unit}.heats'),
    'fuelRatios',json_extract(snapshot_json,'${root}.units.${unit}.fuelRatios'))`).join(',')}))`;
const SQL=`SELECT target_date,json_extract(snapshot_json,'$.settings') AS settings,${slim('$.result')} AS result,
    CASE WHEN json_type(snapshot_json,'$.originalResult')='object' THEN ${slim('$.originalResult')} END AS original,
    json_extract(snapshot_json,'$.result.adjustment.applied') AS saved_adjusted
  FROM cofiring_closed_snapshots WHERE target_date>=? AND target_date<? AND json_valid(snapshot_json)`;

function view(result){
  const summary=core.summaryFromResult(result);
  for(const unit of UNITS){
    const value=result.units[unit],forest=value.forest?.quantity;
    if(finite(forest)&&forest>0)summary[unit].forest=forest;
    summary[unit].heats=Object.fromEntries(FUELS.map(fuel=>[fuel,finite(value.heats?.[fuel])?value.heats[fuel]:0]));
  }
  return summary;
}
const complete=result=>UNITS.every(unit=>['coal','bio','organic','manure'].every(fuel=>finite(result?.units?.[unit]?.[fuel]?.quantity)&&finite(result.units[unit].heats?.[fuel])));

// 같은 사용량을 새 발열량·보정계수로 다시 계산한 원본(조정 전) 결과.
function rebase(base,from,to){
  const result=structuredClone(base),heats={bio:0,other:0,total:0};
  for(const unit of UNITS){
    const value=result.units[unit];let total=0;
    for(const fuel of FUELS){
      const quantity=value[fuel]?.quantity;if(!finite(quantity)||quantity===0){value.heats[fuel]=0;continue;}
      const before=from[unit]?.[fuel],after=to[unit]?.[fuel];if(!before||!after)return null;
      value[fuel].quantity=quantity/before.coefficient*after.coefficient;
      value.heats[fuel]=value[fuel].quantity*after.calorific/1000;total+=value.heats[fuel];
    }
    value.heats.total=total;heats.total+=total;heats.bio+=value.heats.bio;heats.other+=value.heats.organic+value.heats.manure+value.heats.forest;
  }
  result.combined.fuelRatios={total:heats.total>0?(heats.bio+heats.other)/heats.total*100:null};
  return result;
}

// rows: 월 목록 항목, adjustments: Map(날짜 → 저장된 혼소조정, 원복한 날은 null), project: 마감 상세와 같은 혼소조정 계산
export async function addClosedMonthView(db,from,to,items,adjustments,project){
  let rows=[];
  try{rows=(await db.prepare(SQL).bind(from,to).all())?.results||[];}
  catch(error){console.warn('cofiring closed month view:',error);return items;}
  const history=await savedSettingsBetween(db,from,to),byDate=new Map(rows.map(row=>[String(row.target_date),row]));
  for(const item of items){
    const row=byDate.get(item.targetDate);if(!row)continue;
    try{
      const settings=JSON.parse(row.settings||'null'),savedAdjusted=Number(row.saved_adjusted)===1;
      const base=JSON.parse(row.original||(savedAdjusted?'null':row.result)||'null');
      const known=adjustments.has(item.targetDate),adjustment=adjustments.get(item.targetDate)||null;
      const apply=(source,values)=>adjustment?project(source,values,adjustment):source;
      let result=null;
      if(known)result=base&&apply(base,settings);
      if(!result&&!known)result=JSON.parse(row.result);
      if(!result||!complete(result))continue;
      item.effective=view(result);
      if(!base||!complete(base)||(!known&&savedAdjusted))continue;
      const saved=settingsOn(history,item.targetDate);if(!saved)continue;
      const forest=UNITS.some(unit=>base.units[unit].forest?.quantity>0);
      if(!settingsDifferences(saved.settings,settings,forest).length)continue;
      const next=rebase(base,settings,saved.settings),shown=next&&apply(next,saved.settings);
      const before=item.effective.combined.totalRatio,after=shown?.combined?.fuelRatios?.total;
      if(finite(before)&&finite(after)&&Math.abs(after-before)>=SETTINGS_CHECK_MIN_DIFF){
        item.settingsCheck={label:'마감 뒤 발열량 변경',effectiveDate:saved.effectiveDate,closedTotal:before,nextTotal:after};
      }
    }catch(error){console.warn('cofiring closed month view row:',item.targetDate,error);}
  }
  return items;
}

// 첫 마감일부터 어제까지 마감이 없는 날(그 달 안에서만).
export function missingClosedDates(firstDate,from,to,yesterday,closed){
  const dates=[];if(!firstDate)return dates;
  const have=new Set(closed),start=firstDate>from?firstDate:from;
  for(let ms=Date.parse(start+'T00:00:00Z'),i=0;i<31;i++,ms+=86400000){
    const date=new Date(ms).toISOString().slice(0,10);
    if(date>=to||date>yesterday)break;
    if(!have.has(date))dates.push(date);
  }
  return dates;
}
