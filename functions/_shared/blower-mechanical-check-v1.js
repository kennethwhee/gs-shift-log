// Inspection acknowledgment only. Never writes the asset, settings, runtime or replacement event tables.
const TABLE = 'blower_mechanical_check_v1';
const text = v => typeof v === 'string' ? v.trim() : '';
const kstDay = now => new Date(now.getTime()+9*3600000).toISOString().slice(0,10);
export function validDay(day) {
  return typeof day==='string' && /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day+'T00:00:00Z')) && new Date(day+'T00:00:00Z').toISOString().slice(0,10)===day;
}
export function isOverdue(asset) {
  return asset?.severity==='overdue' && typeof asset.cycleElapsedHours==='number' && Number.isFinite(asset.cycleElapsedHours) && asset.cycleElapsedHours>=0 && typeof asset.remainingHours==='number' && Number.isFinite(asset.remainingHours) && asset.remainingHours<=0 && !asset.measurementRequired && !asset.cycleSourceReview && !!text(asset.lastReplacementAt) && !!text(asset.cycleStartRevision);
}
export function projectMechanicalCheck(asset, setting, row, now=new Date(), authenticated=false) {
  if (!row || row.tag_number!==asset?.tagNumber || row.cycle_revision!==asset.cycleStartRevision || row.replacement_at!==asset.lastReplacementAt) return null;
  // Empty recheck_day is the explicit V2 recorded-inspection mode. Existing V1 dated rows retain their original limit.
  const recorded = row.recheck_day === '';
  const legacyActive = validDay(row.recheck_day) && row.recheck_day>kstDay(now);
  const checkedAt = Date.parse(row.checked_at);
  const inspectionDay = row.inspection_day || (Number.isFinite(checkedAt) ? kstDay(new Date(checkedAt)) : '');
  const active = validDay(inspectionDay) && inspectionDay<=kstDay(now) && row.decision==='confirm' && isOverdue(asset) && row.setting_updated_at===(setting?.updatedAt||'') && Number(row.cycle_days)===setting?.cycleDays && Number.isFinite(checkedAt) && checkedAt<=now.getTime() && (recorded || legacyActive);
  return {version:1,mode:recorded?'recorded':'legacy_timed',active,decision:row.decision,checkedAt:row.checked_at,inspectionDay,recheckDay:row.recheck_day||'', ...(authenticated?{recordId:row.id,registeredBy:row.actor_name}:{}),
    expired:row.decision==='confirm' && validDay(row.recheck_day) && row.recheck_day<=kstDay(now)};
}
export async function ensureMechanicalCheckSchema(db) {
  await db.prepare(`CREATE TABLE IF NOT EXISTS ${TABLE} (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT NOT NULL UNIQUE,tag_number TEXT NOT NULL,
    cycle_revision TEXT NOT NULL,replacement_at TEXT NOT NULL,setting_updated_at TEXT NOT NULL,cycle_days REAL NOT NULL,
    decision TEXT NOT NULL CHECK(decision IN ('confirm','cancel')),recheck_day TEXT NOT NULL,
    checked_at TEXT NOT NULL,actor_id TEXT NOT NULL,actor_name TEXT NOT NULL,
    runtime_hours REAL NOT NULL,prior_id TEXT NOT NULL,inspection_day TEXT NOT NULL DEFAULT '')`).run();
  const hasDay=async()=>((await db.prepare(`PRAGMA table_info(${TABLE})`).all()).results||[]).some(c=>c.name==='inspection_day');
  if(!await hasDay()){
    try{await db.prepare(`ALTER TABLE ${TABLE} ADD COLUMN inspection_day TEXT NOT NULL DEFAULT ''`).run();}
    catch(error){if(!await hasDay())throw error;}
  }
  await db.prepare(`CREATE INDEX IF NOT EXISTS blower_mechanical_check_tag_seq_v1 ON ${TABLE}(tag_number,seq DESC)`).run();
}
async function latest(db,tag) {
  return db.prepare(`SELECT * FROM ${TABLE} WHERE tag_number=? ORDER BY seq DESC LIMIT 1`).bind(tag).first();
}
export async function attachMechanicalChecks(db,assets,settings,user,now=new Date()) {
  // Anonymous reads do not create or migrate a table. A read error cannot suppress an alarm.
  try {
    const exists=await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").bind(TABLE).first();
    if(!exists)return assets;
    const rows=(await db.prepare(`SELECT c.* FROM ${TABLE} c JOIN (SELECT tag_number,MAX(seq) AS seq FROM ${TABLE} GROUP BY tag_number) x ON c.seq=x.seq`).all()).results||[];
    const byTag=new Map(rows.map(r=>[r.tag_number,r]));
    return assets.map(a=>{const p=projectMechanicalCheck(a,settings[a.blowerType],byTag.get(a.tagNumber),now,Boolean(user));return p?{...a,mechanicalCheck:p}:a;});
  }catch(error){console.warn('Mechanical check read unavailable; existing alarms retained.',error?.message);return assets;}
}
const response=(ok,message,status=200,extra={})=>Response.json({ok,message,...extra},{status,headers:{'Cache-Control':'no-store'}});
export async function saveMechanicalCheck(db,user,body,adapters,now=new Date()) {
  if(!text(user?.employeeNo))return response(false,'로그인이 필요합니다.',401);
  const allowed=['action','tagNumber','checked','recheckDay','expectedCycleRevision','expectedReplacementAt','expectedRecordId','expectedSettingUpdatedAt','inspectionDay','editInspectionDay'];
  if(!body||Object.keys(body).some(k=>!allowed.includes(k))||typeof body.checked!=='boolean'||!text(body.tagNumber)||body.tagNumber.length>100||typeof body.expectedRecordId!=='string'||typeof body.expectedSettingUpdatedAt!=='string'||!text(body.expectedCycleRevision)||!text(body.expectedReplacementAt))return response(false,'점검 등록 요청을 확인해 주세요.',400);
  const tag=body.tagNumber,checked=body.checked;
  const edit=body.editInspectionDay===true;
  if((Object.hasOwn(body,'editInspectionDay') && !edit) || (edit && (!checked || !Object.hasOwn(body,'inspectionDay') || Object.hasOwn(body,'recheckDay'))) || (!edit && Object.hasOwn(body,'inspectionDay')))return response(false,'점검일 정정 요청을 확인해 주세요.',400);
  const inspectionDay=edit?body.inspectionDay:kstDay(now);
  if(!validDay(inspectionDay)||inspectionDay>kstDay(now))return response(false,'실제 점검일은 오늘 또는 과거 날짜만 선택할 수 있습니다.',400);
  // New card omits recheckDay. A cached V1 client may still submit an explicit future date.
  // Retain V1 validation and semantics rather than silently turning a dated approval into an indefinite one.
  const legacyRequest=checked&&Object.hasOwn(body,'recheckDay');
  let due=legacyRequest?body.recheckDay:'';
  if(legacyRequest&&(!validDay(due)||due<=kstDay(now)))return response(false,'기계팀이 지정한 미래 재점검일을 선택해 주세요.',400);
  const raw=await adapters.findAsset(db,tag);
  if(!raw)return response(false,'활성 설비를 찾을 수 없습니다.',404);
  const settings=await adapters.loadSettings(db),setting=settings[raw.blower_type];
  if(raw.cycle_start_revision!==body.expectedCycleRevision||raw.last_replacement_at!==body.expectedReplacementAt||!setting||setting.updatedAt!==body.expectedSettingUpdatedAt)return response(false,'교체 기준 또는 설정이 변경됐습니다. 새로고침 후 확인해 주세요.',409);
  const asset=(await adapters.loadAssetStates(db,settings,{assetRows:[raw],skipDecorations:true}))[0];
  if(!asset||asset.cycleStartRevision!==body.expectedCycleRevision||asset.lastReplacementAt!==body.expectedReplacementAt||asset.cycleRuntimeRevision!==raw.cycle_runtime_revision)return response(false,'설비 근거가 변경됐습니다. 기존 값은 유지합니다.',409);
  if(checked&&!isOverdue(asset))return response(false,'현재 검증된 교체주기 초과 설비만 유예할 수 있습니다.',409);
  await ensureMechanicalCheckSchema(db);
  const prior=await latest(db,tag);
  const current=projectMechanicalCheck(asset,setting,prior,now,true);
  if((current?.recordId||'')!==body.expectedRecordId)return response(false,'다른 사용자가 점검 상태를 변경했습니다. 새로고침 후 확인해 주세요.',409);
  if(edit){
    if(!current?.active)return response(false,'현재 확인된 점검만 정정할 수 있습니다.',409);
    const anchor=Date.parse(asset.lastReplacementAt);
    if(!Number.isFinite(anchor)||inspectionDay<kstDay(new Date(anchor)))return response(false,'현재 교체 기준일 이후의 점검일만 선택할 수 있습니다.',400);
    if(inspectionDay===current.inspectionDay)return response(false,'기존 점검일과 같습니다.',409);
    due=prior.recheck_day; // Preserve the original V1 limit, if present.
  }else if(checked&&current?.active)return response(false,'이미 유예 중입니다. 기존 유예를 해제한 후 다시 등록해 주세요.',409);
  if(!checked&&!current?.active)return response(false,'현재 유예 중인 점검이 없습니다.',409);
  const id=crypto.randomUUID(),stamp=now.toISOString();
  // Single SQL write with an atomic owner/settings/prior-record compare-and-swap.
  const result=await db.prepare(`INSERT INTO ${TABLE}(id,tag_number,cycle_revision,replacement_at,setting_updated_at,cycle_days,decision,recheck_day,checked_at,actor_id,actor_name,runtime_hours,prior_id,inspection_day)
    SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM blower_history_assets WHERE tag_number=? AND enabled=1 AND cycle_start_revision IS ? AND last_replacement_at IS ? AND cycle_runtime_revision IS ? AND blower_type IS ?)
    AND EXISTS (SELECT 1 FROM blower_history_settings WHERE blower_type=? AND updated_at IS ? AND cycle_days IS ?)
    AND COALESCE((SELECT id FROM ${TABLE} WHERE tag_number=? ORDER BY seq DESC LIMIT 1),'')=?`)
    .bind(id,tag,raw.cycle_start_revision,raw.last_replacement_at,setting.updatedAt,setting.cycleDays,checked?'confirm':'cancel',due,stamp,user.employeeNo,text(user.name)||user.employeeNo,edit?Number(prior.runtime_hours):Number(asset.cycleElapsedHours),prior?.id||'',checked?inspectionDay:'',tag,raw.cycle_start_revision,raw.last_replacement_at,raw.cycle_runtime_revision,raw.blower_type,raw.blower_type,setting.updatedAt,setting.cycleDays,tag,prior?.id||'').run();
  if(result?.meta?.changes!==1)return response(false,'조회 기준 또는 점검 상태가 변경됐습니다. 자동 재등록하지 않았습니다.',409);
  return response(true,edit?'기계팀 실제 점검일을 정정했습니다.':checked?'기계팀 확인 · 교체 알림 유예를 등록했습니다.':'교체 알림 유예를 해제했습니다.',200,{recordId:id});
}
