import { validateClosedSnapshot, validDate, readClosedOrganicInventory } from '../_shared/cofiring-closed-validation.js';
import adjustment from '../../maintenance/cofiring-period-adjustment-v56.js';
import {listCorrections,snapshotEvidence,correctionWriteGuard} from '../_shared/cofiring-inventory-correction-store.js';
import { effectiveAllocation } from '../_shared/cofiring-allocation-ratio.js';
import { closedReceiptChecks } from '../_shared/cofiring-closed-receipt-check.js';
import { savedSettingsFor, settingsDifferences, settingsMismatchMessage } from '../_shared/cofiring-saved-settings.js';
import { addClosedMonthView, missingClosedDates } from '../_shared/cofiring-closed-month-view.js';

const json=(body,status=200)=>new Response(JSON.stringify(body),{
  status,
  headers:{
    'Content-Type':'application/json; charset=utf-8',
    'Cache-Control':'no-store',
    'X-Content-Type-Options':'nosniff'
  }
});

const text=value=>typeof value==='string'?value.trim():'';

function koreanToday(){
  return new Date(Date.now()+9*60*60*1000).toISOString().slice(0,10);
}

async function auth(context){
  const db=context.env?.DB;

  if(!db){
    return {error:json({ok:false,message:'DB 연결을 확인해 주세요.'},503)};
  }

  const authorization=text(context.request.headers.get('Authorization'));
  const token=/^Bearer\s+(.+)$/i.exec(authorization)?.[1]?.trim();

  if(!token){
    return {error:json({ok:false,message:'로그인이 필요합니다.'},401)};
  }

  const digest=await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(token)
  );

  const hash=[...new Uint8Array(digest)]
    .map(v=>v.toString(16).padStart(2,'0'))
    .join('');

  const row=await db.prepare(`
    SELECT
      s.employee_no,
      s.expires_at,
      u.name,
      u.is_active
    FROM shift_log_sessions s
    INNER JOIN users u
      ON u.employee_no=s.employee_no
    WHERE s.token_hash=?
    LIMIT 1
  `).bind(hash).first();

  const expires=new Date(row?.expires_at||0);

  if(
    !row||
    Number(row.is_active)!==1||
    !Number.isFinite(expires.getTime())||
    expires<=new Date()
  ){
    return {error:json({ok:false,message:'로그인 세션이 만료되었습니다.'},401)};
  }

  await db.prepare(`
    UPDATE shift_log_sessions
    SET last_used_at=?
    WHERE token_hash=?
  `).bind(new Date().toISOString(),hash).run();

  return {
    user:{
      employeeNo:String(row.employee_no||''),
      name:String(row.name||'')
    }
  };
}

async function ensureSchema(db){
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS cofiring_closed_snapshots (
      target_date TEXT PRIMARY KEY NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1,
      source_request_id TEXT NOT NULL DEFAULT '',
      summary_json TEXT NOT NULL,
      snapshot_json TEXT NOT NULL,
      saved_by_id TEXT NOT NULL,
      saved_by_name TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `).run();

  await db.prepare(`
    CREATE INDEX IF NOT EXISTS idx_cofiring_closed_snapshots_updated
    ON cofiring_closed_snapshots(updated_at DESC)
  `).run();
}

async function publicRow(row,{includeSnapshot=false}={}){
  if(!row)return null;
  let summary=null,snapshot=null;
  try{summary=JSON.parse(row.summary_json||'null');}catch(_){}
  if(row.snapshot_json){try{snapshot=JSON.parse(row.snapshot_json);}catch(_){}}
  const adjustmentApplied=Number(row.adjustment_applied)===1||row.adjustment_applied===true||snapshot?.result?.adjustment?.applied===true;
  const identity=JSON.stringify([row.target_date,row.revision,row.source_request_id,row.created_at,
    row.updated_at,row.saved_by_id,row.saved_by_name,row.save_id??snapshot?.saveId??'',row.summary_json]);
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(identity));
  const version=[...new Uint8Array(digest)].map(n=>n.toString(16).padStart(2,'0')).join('');
  return {targetDate:String(row.target_date||''),revision:Number(row.revision)||1,version,
    sourceRequestId:String(row.source_request_id||''),summary,adjustmentApplied,
    savedById:String(row.saved_by_id||''),savedByName:String(row.saved_by_name||''),
    createdAt:String(row.created_at||''),updatedAt:String(row.updated_at||''),
    ...(includeSnapshot?{snapshot}:{})};
}

async function closedInventory(db,item){
  if(!item?.snapshot)return null;
  const {snapshot,targetDate,sourceRequestId}=item;
  if(Object.hasOwn(snapshot,'organicInventory')){
    return readClosedOrganicInventory(snapshot,targetDate,sourceRequestId);
  }
  try{
    // Older snapshots retained only aggregate stocks. Recover individual silos
    // from their original completed request without querying Excel or rewriting
    // the closed row, its summary, revision or version.
    const source=await db.prepare(`SELECT id,target_date,status,result_json FROM ois_data_requests
      WHERE id=? AND target_date=? AND request_type='cofiring_period' AND status='complete' LIMIT 1`)
      .bind(sourceRequestId,targetDate).first();
    if(!source)return null;
    const canonical=validateClosedSnapshot({targetDate,sourceRequestId,snapshot},source);
    return readClosedOrganicInventory(snapshot,targetDate,sourceRequestId,canonical.snapshot.organicInventory);
  }catch{
    // Missing/old source contracts must not prevent reading saved closed data.
    return null;
  }
}
async function hydrateClosedComparison(db,item){
  if(!item?.snapshot||item.snapshot.result?.adjustment?.applied!==true||item.snapshot.originalResult)return item;
  try{
    const source=await db.prepare(`SELECT id,target_date,status,result_json FROM ois_data_requests
      WHERE id=? AND target_date=? AND request_type='cofiring_period' AND status='complete' LIMIT 1`)
      .bind(item.sourceRequestId,item.targetDate).first();
    if(!source)return item;
    const canonical=validateClosedSnapshot({
      targetDate:item.targetDate,
      sourceRequestId:item.sourceRequestId,
      snapshot:item.snapshot
    },source);
    if(canonical?.snapshot?.originalResult){
      item.snapshot={...item.snapshot,originalResult:canonical.snapshot.originalResult};
    }
  }catch{
    // Older or incomplete sources must not make the saved closed record unreadable.
  }
  return item;
}
const PERIOD_ADJUSTMENT_TABLE='cofiring_period_adjustment_history';
function closedStoredAdjustment(row){
  if(!row||Number(row.cleared)===1)return null;
  let data=null;try{data=JSON.parse(row.adjustment_json||'null');}catch(_){}
  if(!data||typeof data!=='object'||Array.isArray(data))return null;
  const mode=String(data.mode||'').trim();
  const f1=Number(data.finalBioUnit1),f2=Number(data.finalBioUnit2);
  if(!['manual_transfer','max_auto','manual_final','manual_table'].includes(mode)||!Number.isFinite(f1)||f1<0||!Number.isFinite(f2)||f2<0)return null;
  let coal={};
  if(mode==='manual_table'){
    const keys=['finalCoalUnit1','finalCoalUnit2','finalBioUnit1','finalBioUnit2'];
    if(!keys.every(k=>typeof data[k]==='number'&&Number.isFinite(data[k])&&data[k]>=0&&data[k]<=1000000))return null;
    coal={finalCoalUnit1:data.finalCoalUnit1,finalCoalUnit2:data.finalCoalUnit2};
  }
  const from=data.fromUnit==null?null:Number(data.fromUnit);
  const transfer=Number(data.bioTransferTons||0),excluded=Number(data.excludedBioTons||0),max=data.maxBioTpd==null?null:Number(data.maxBioTpd);
  if((from!==null&&from!==1&&from!==2)||!Number.isFinite(transfer)||transfer<0||!Number.isFinite(excluded)||excluded<0||(max!==null&&(!Number.isFinite(max)||max<=0)))return null;
  // COFIRING_BIO_OVER_CONFIRM_V1: 예를 눌러 실제 Bio보다 많게 저장한 수치 수정은 그 표시와 함께 다시 계산한다.
  const over=mode==='manual_table'&&data.bioIncreaseConfirmed===true?{bioIncreaseConfirmed:true}:{};
  return {mode,fromUnit:from,bioTransferTons:transfer,finalBioUnit1:f1,finalBioUnit2:f2,...coal,...over,maxBioTpd:max,excludedBioTons:excluded,note:String(data.note||'').slice(0,500),revision:Number(row.revision)||0,updatedAt:String(row.updated_at||'')};
}
async function latestClosedPeriodAdjustmentState(db,start,end){
  if(typeof start!=='string'||typeof end!=='string'||!start||!end)return {found:false,active:false,entry:null};
  try{
    const row=await db.prepare(`SELECT start_local,end_local,revision,cleared,adjustment_json,updated_at
      FROM ${PERIOD_ADJUSTMENT_TABLE} WHERE period_key=? ORDER BY revision DESC LIMIT 1`)
      .bind(`${start}|${end}`).first();
    if(!row)return {found:false,active:false,entry:null};
    const entry=closedStoredAdjustment(row);
    return {
      found:true,
      active:!!entry,
      cleared:Number(row.cleared)===1,
      entry,
      revision:Number(row.revision)||0,
      updatedAt:String(row.updated_at||'')
    };
  }catch{
    return {found:false,active:false,entry:null};
  }
}
async function latestClosedPeriodAdjustment(db,start,end){
  const state=await latestClosedPeriodAdjustmentState(db,start,end);
  return state.active?state.entry:null;
}
function projectClosedPeriodAdjustment(snapshot,entry){
  if(!snapshot||!entry)return null;
  const base=snapshot.originalResult||(snapshot.result?.adjustment?.applied===true?null:snapshot.result);
  if(!base||!snapshot.settings)return null;
  try{
    const projected=adjustment.resolveAdjustment(base,snapshot.settings,entry);
    if(!projected?.ok||!projected.result)return null;
    return {originalResult:base,result:projected.result,adjustment:projected.adjustment||entry};
  }catch{return null;}
}
async function hydrateActivePeriodAdjustment(db,item){
  const snapshot=item?.snapshot;if(!snapshot)return item;
  const state=await latestClosedPeriodAdjustmentState(
    db,
    snapshot.period?.startLocal,
    snapshot.period?.endLocal
  );

  // Exact-period adjustment history is authoritative. A CLEAR revision must
  // override an older adjusted closed snapshot.
  if(state.found){
    if(state.active){
      const projected=projectClosedPeriodAdjustment(snapshot,state.entry);
      if(projected){
        item.adjustmentApplied=true;
        item.effectiveOriginalResult=projected.originalResult;
        item.effectiveResult=projected.result;
        item.effectiveAdjustment=projected.adjustment;
        item.adjustmentSource='period_adjustment';
        return item;
      }
    }else{
      item.adjustmentApplied=false;
      item.effectiveOriginalResult=null;
      item.effectiveResult=snapshot.originalResult||snapshot.result;
      item.effectiveAdjustment=null;
      item.adjustmentSource='period_adjustment_cleared';
      return item;
    }
  }

  // Snapshot state is fallback only when no exact-period history revision exists.
  if(snapshot.result?.adjustment?.applied===true){
    item.adjustmentApplied=true;
    item.effectiveOriginalResult=snapshot.originalResult||null;
    item.effectiveResult=snapshot.result;
    item.effectiveAdjustment=snapshot.result.adjustment||null;
    item.adjustmentSource='closed_snapshot';
  }else{
    item.adjustmentApplied=false;
    item.effectiveOriginalResult=null;
    item.effectiveResult=snapshot.result;
    item.effectiveAdjustment=null;
    item.adjustmentSource='closed_snapshot_original';
  }
  return item;
}
function nextClosedMonth(month){
  const m=/^(20\d{2})-(0[1-9]|1[0-2])$/.exec(month||'');if(!m)return null;
  const y=Number(m[1]),n=Number(m[2]);return n===12?`${y+1}-01`:`${y}-${String(n+1).padStart(2,'0')}`;
}
function nextClosedDate(date){
  if(!/^20\d{2}-\d{2}-\d{2}$/.test(date||''))return null;
  const ms=Date.parse(date+'T00:00:00Z');
  if(!Number.isFinite(ms))return null;
  return new Date(ms+86400000).toISOString().slice(0,10);
}
const previousClosedDate=date=>new Date(Date.parse(date+'T00:00:00Z')-86400000).toISOString().slice(0,10);
function closedDailyAdjustmentDate(row){
  const start=String(row?.start_local||''),end=String(row?.end_local||'');
  const date=start.slice(0,10),next=nextClosedDate(date);
  // 하루 전체 조정은 다음 날 00:00까지로 저장된다(00:01은 예전 표기).
  if(!next||start!==date+'T00:00'||(end!==next+'T00:00'&&end!==next+'T00:01'))return null;
  return date;
}
// entries를 넘기면 날짜별 조정 내용(원복한 날은 null)도 함께 담는다.
async function adjustmentStatesByDate(db,month,entries=null){
  const next=nextClosedMonth(month);if(!next)return new Map();
  try{
    const rows=await db.prepare(`SELECT a.start_local,a.end_local,a.cleared,a.adjustment_json,a.revision,a.updated_at
      FROM ${PERIOD_ADJUSTMENT_TABLE} a
      WHERE a.start_local>=? AND a.start_local<?
        AND a.revision=(SELECT MAX(b.revision) FROM ${PERIOD_ADJUSTMENT_TABLE} b WHERE b.period_key=a.period_key)
      ORDER BY a.end_local DESC`)
      .bind(month+'-01T00:00',next+'-01T00:00').all();
    // 같은 날에 두 표기가 다 있으면 마감 기간과 같은 00:00 조정이 나중에 담겨 남는다.
    const states=new Map();
    for(const row of rows.results||[]){
      const date=closedDailyAdjustmentDate(row);
      if(!date)continue;
      states.set(date,!!closedStoredAdjustment(row));
      entries?.set(date,closedStoredAdjustment(row));
    }
    return states;
  }catch{return new Map();}
}
async function activeAdjustmentDates(db,month){
  const states=await adjustmentStatesByDate(db,month);
  return new Set([...states].filter(([,active])=>active).map(([date])=>date));
}
async function applyMonthAdjustmentFlags(db,month,items){
  const entries=new Map(),states=await adjustmentStatesByDate(db,month,entries);
  for(const item of items||[]){
    const date=String(item?.targetDate||'');
    if(states.has(date))item.adjustmentApplied=states.get(date);
  }
  return entries;
}
const MAX_BODY_BYTES=1500000;
const versioned=(revision,version)=>Number.isSafeInteger(revision)&&revision>=0&&
  (revision===0?version===null:typeof version==='string'&&/^[a-f0-9]{64}$/.test(version));
const currentRow=(db,date)=>db.prepare('SELECT * FROM cofiring_closed_snapshots WHERE target_date=? LIMIT 1').bind(date).first();
async function conflict(db,date,code='REVISION_CONFLICT'){
  return json({ok:false,code,message:code==='ALREADY_CLOSED'?'이미 마감 저장된 날짜입니다.':
    '다른 화면에서 마감 자료를 변경했습니다. 최신 내용을 확인한 뒤 다시 저장해 주세요.',
    item:await publicRow(await currentRow(db,date))},409);
}
async function readBody(request){
  if(Number(request.headers.get('Content-Length')||0)>MAX_BODY_BYTES)throw Object.assign(new Error('마감 저장 요청이 너무 큽니다.'),{status:413});
  const reader=request.body?.getReader();if(!reader)throw Object.assign(new Error('마감 저장 데이터가 없습니다.'),{status:400});
  const decoder=new TextDecoder();let size=0,raw='';
  try{while(true){const chunk=await reader.read();if(chunk.done)break;size+=chunk.value.byteLength;
    if(size>MAX_BODY_BYTES){await reader.cancel();throw Object.assign(new Error('마감 저장 요청이 너무 큽니다.'),{status:413});}
    raw+=decoder.decode(chunk.value,{stream:true});}raw+=decoder.decode();}
  finally{reader.releaseLock();}
  try{return JSON.parse(raw);}catch{throw Object.assign(new Error('마감 저장 데이터가 올바른 JSON 형식이 아닙니다.'),{status:400});}
}
function originError(request){
  const origin=request.headers.get('Origin');
  return origin&&origin!==new URL(request.url).origin?json({ok:false,message:'같은 업무일지 화면에서 저장해 주세요.'},403):null;
}
export async function onRequestGet(context){
  try{
    const a=await auth(context);if(a.error)return a.error;
    const db=context.env.DB,url=new URL(context.request.url),targetDate=text(url.searchParams.get('targetDate')),
      month=text(url.searchParams.get('month')),checkStart=text(url.searchParams.get('receiptCheckStart')),
      checkEnd=text(url.searchParams.get('receiptCheckEnd'));
    if(targetDate&&!validDate(targetDate))return json({ok:false,message:'날짜 형식이 올바르지 않습니다.'},400);
    if(month&&!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month))return json({ok:false,message:'조회 월을 확인해 주세요.'},400);
    if((checkStart||checkEnd)&&(!validDate(checkStart)||!validDate(checkEnd)||checkStart>checkEnd))
      return json({ok:false,message:'확인할 기간을 확인해 주세요.'},400);
    await ensureSchema(db);
    // COFIRING_CLOSED_RECEIPT_CHECK_V1: 주말·연휴 취합 엑셀이 기간 안에서 다시 마감할 날만 한 번에 확인한다.
    if(checkStart){
      const checks=await closedReceiptChecks(db,checkStart,nextClosedDate(checkEnd));
      return json({ok:true,checks:[...checks].map(([date,check])=>({targetDate:date,...check}))});
    }
    if(targetDate){
      const item=await publicRow(await currentRow(db,targetDate),{includeSnapshot:true});
      if(item){
        await hydrateClosedComparison(db,item);
        await hydrateActivePeriodAdjustment(db,item);
        item.organicInventory=await closedInventory(db,item);
        // COFIRING_CLOSED_RECEIPT_CHECK_V1: 마감 뒤 하역기록이 바뀐 날만 덧붙인다(마감값은 그대로).
        const receiptCheck=(await closedReceiptChecks(db,targetDate,nextClosedDate(targetDate))).get(targetDate);
        if(receiptCheck)item.receiptCheck=receiptCheck;
      }
      return json({ok:true,item});
    }
    const requested=Number.parseInt(url.searchParams.get('limit')||'120',10);
    const limit=month?31:Math.min(366,Math.max(1,Number.isFinite(requested)?requested:120));
    const columns=`target_date,revision,source_request_id,summary_json,saved_by_id,saved_by_name,created_at,updated_at,
      CASE WHEN json_valid(snapshot_json) THEN json_extract(snapshot_json,'$.saveId') ELSE '' END AS save_id,
      CASE WHEN json_valid(snapshot_json) THEN json_extract(snapshot_json,'$.result.adjustment.applied') ELSE 0 END AS adjustment_applied`;
    const rows=await db.prepare(`SELECT ${columns} FROM cofiring_closed_snapshots
      ${month?'WHERE target_date>=? AND target_date<?':''} ORDER BY target_date DESC LIMIT ?`)
      .bind(...(month?[month+'-01',month+'-32',limit]:[limit])).all();
    const items=await Promise.all((rows.results||[]).map(row=>publicRow(row)));
    const adjustments=await applyMonthAdjustmentFlags(db,month,items);
    if(!month)return json({ok:true,items});
    const from=month+'-01',to=nextClosedMonth(month)+'-01';
    if(items.length){
      const checks=await closedReceiptChecks(db,from,to);
      for(const item of items)if(checks.has(item.targetDate))item.receiptCheck=checks.get(item.targetDate);
      await addClosedMonthView(db,from,to,items,adjustments,
        (base,settings,entry)=>projectClosedPeriodAdjustment({originalResult:base,settings},entry)?.result||null);
    }
    const first=await db.prepare('SELECT MIN(target_date) AS first_date FROM cofiring_closed_snapshots').first();
    const missing=missingClosedDates(text(first?.first_date),from,to,previousClosedDate(koreanToday()),items.map(item=>item.targetDate));
    return json({ok:true,items,missing});
  }catch(error){
    console.error('cofiring closed snapshot GET:',error);
    return json({ok:false,message:'마감 데이터를 불러오지 못했습니다.'},500);
  }
}
export async function onRequestPost(context){
  try{
    const a=await auth(context);if(a.error)return a.error;
    const denied=originError(context.request);if(denied)return denied;
    if(!/^application\/json(?:\s*;|$)/i.test(context.request.headers.get('Content-Type')||'')){
      return json({ok:false,message:'JSON 형식으로 저장해 주세요.'},415);
    }
    let body;try{body=await readBody(context.request);}catch(error){return json({ok:false,message:error.message},error.status||400);}
    if(!body||typeof body!=='object'||Array.isArray(body))return json({ok:false,message:'마감 저장 데이터가 올바르지 않습니다.'},400);
    if(!versioned(body.expectedRevision,body.expectedVersion)){
      return json({ok:false,code:'RELOAD_REQUIRED',message:'화면을 새로고침하고 마감 자료의 최신 상태를 확인해 주세요.'},428);
    }
    const targetDate=text(body.targetDate),sourceRequestId=text(body.sourceRequestId);
    if(!validDate(targetDate)||targetDate>=koreanToday()||!sourceRequestId){
      return json({ok:false,message:'오늘 이전의 완료된 일별 자료만 마감할 수 있습니다.'},400);
    }
    const db=context.env.DB;await ensureSchema(db);
    const existing=await currentRow(db,targetDate),previous=await publicRow(existing);
    if(body.expectedRevision===0&&existing)return conflict(db,targetDate,'ALREADY_CLOSED');
    if(body.expectedRevision>0&&(!existing||previous.revision!==body.expectedRevision||previous.version!==body.expectedVersion)){
      return conflict(db,targetDate);
    }
    if(existing&&body.overwrite!==true)return conflict(db,targetDate,'ALREADY_CLOSED');
    const source=await db.prepare(`SELECT id,target_date,status,result_json FROM ois_data_requests
      WHERE id=? AND request_type='cofiring_period' AND status='complete' LIMIT 1`).bind(sourceRequestId).first();
    if(!source||source.target_date!==targetDate)return json({ok:false,message:'서버에서 완료된 DataPARC 조회 결과를 확인할 수 없습니다.'},409);
    // COFIRING_ALLOCATION_RATIO_V1: the day's organic share is the server's saved
    // (or inherited) value, never a per-browser preference.
    const allocation=await effectiveAllocation(db,targetDate);
    let canonical;
    try{
      const storedReport=JSON.parse(source.result_json)?.report;
      const needsCorrections=body.snapshot?.manual?.inputMode!=='manual'&&!(storedReport?.organicInventoryReady===true&&storedReport.organicInventory);
      // Valid complete raw inventory retains its established close path. A
      // separate correction store outage cannot invalidate good source data.
      const corrections=needsCorrections?await listCorrections(db,targetDate+'T00:00',new Date(Date.parse(targetDate+'T00:00:00Z')+86400000).toISOString().slice(0,10)+'T00:00'):[];
      canonical=validateClosedSnapshot({...body,targetDate,sourceRequestId},source,Date.now(),corrections,allocation);
      for(const entry of canonical.snapshot.organicCorrections||[])await snapshotEvidence(db,entry);
    }
    catch(error){return json({ok:false,code:'CALCULATION_MISMATCH',message:error.message},400);}
    // COFIRING_SETTINGS_GUARD_V1: 화면이 다른 날짜의 발열량이나 바뀌기 전 값으로 계산한 결과는 마감하지 않는다.
    const savedSettings=await savedSettingsFor(db,targetDate);
    const forestUsed=['unit1','unit2'].some(unit=>canonical.snapshot.manual[unit].forest>0);
    const differences=savedSettings?settingsDifferences(savedSettings.settings,canonical.snapshot.settings,forestUsed):[];
    if(differences.length)return json({ok:false,code:'SETTINGS_MISMATCH',message:settingsMismatchMessage(targetDate,differences)},409);
    const snapshotText=JSON.stringify(canonical.snapshot),summaryText=JSON.stringify(canonical.summary),now=new Date().toISOString();
    if(new TextEncoder().encode(snapshotText).length>MAX_BODY_BYTES)return json({ok:false,message:'마감 스냅샷 크기가 너무 큽니다.'},413);
    const correctionGuard=correctionWriteGuard(canonical.snapshot.organicCorrections||[]);
    let written;
    if(existing){
      written=await db.prepare(`UPDATE cofiring_closed_snapshots SET revision=revision+1,source_request_id=?,
        summary_json=?,snapshot_json=?,saved_by_id=?,saved_by_name=?,updated_at=?
        WHERE target_date=? AND revision=? AND snapshot_json=? AND updated_at=?${correctionGuard.sql} RETURNING *`)
        .bind(sourceRequestId,summaryText,snapshotText,a.user.employeeNo,a.user.name,now,
          targetDate,body.expectedRevision,existing.snapshot_json,existing.updated_at,...correctionGuard.args).all();
    }else{
      written=await db.prepare(`INSERT INTO cofiring_closed_snapshots
        (target_date,revision,source_request_id,summary_json,snapshot_json,saved_by_id,saved_by_name,created_at,updated_at)
        SELECT ?,1,?,?,?,?,?,?,? WHERE 1=1${correctionGuard.sql} ON CONFLICT(target_date) DO NOTHING RETURNING *`)
        .bind(targetDate,sourceRequestId,summaryText,snapshotText,a.user.employeeNo,a.user.name,now,now,...correctionGuard.args).all();
    }
    const saved=written.results?.[0];if(!saved)return conflict(db,targetDate);
    return json({ok:true,item:await publicRow(saved),message:existing?'마감 데이터를 갱신했습니다.':'마감 데이터를 저장했습니다.'});
  }catch(error){
    console.error('cofiring closed snapshot POST:',error);
    return json({ok:false,message:'마감 데이터를 저장하지 못했습니다.'},500);
  }
}
export async function onRequestDelete(context){
  try{
    const a=await auth(context);if(a.error)return a.error;
    const denied=originError(context.request);if(denied)return denied;
    const url=new URL(context.request.url),targetDate=text(url.searchParams.get('targetDate')),
      expectedRevision=Number(url.searchParams.get('expectedRevision')),expectedVersion=url.searchParams.get('expectedVersion');
    if(!validDate(targetDate))return json({ok:false,message:'삭제 날짜가 올바르지 않습니다.'},400);
    if(expectedRevision<1||!versioned(expectedRevision,expectedVersion)){
      return json({ok:false,code:'RELOAD_REQUIRED',message:'마감 목록을 새로고침하고 삭제할 자료를 다시 확인해 주세요.'},428);
    }
    const db=context.env.DB;await ensureSchema(db);
    const existing=await currentRow(db,targetDate),previous=await publicRow(existing);
    if(!existing||previous.revision!==expectedRevision||previous.version!==expectedVersion)return conflict(db,targetDate);
    const result=await db.prepare(`DELETE FROM cofiring_closed_snapshots
      WHERE target_date=? AND revision=? AND snapshot_json=? AND updated_at=? RETURNING target_date`)
      .bind(targetDate,expectedRevision,existing.snapshot_json,existing.updated_at).all();
    if(result.results?.length!==1)return conflict(db,targetDate);
    return json({ok:true,deleted:true});
  }catch(error){
    console.error('cofiring closed snapshot DELETE:',error);
    return json({ok:false,message:'마감 데이터를 삭제하지 못했습니다.'},500);
  }
}
export async function onRequest(context){
  if(context.request.method==='GET')return onRequestGet(context);
  if(context.request.method==='POST')return onRequestPost(context);
  if(context.request.method==='DELETE')return onRequestDelete(context);
  return json({ok:false,message:'지원하지 않는 요청 방식입니다.'},405);
}
