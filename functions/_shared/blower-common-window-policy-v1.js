/* Conservative, source-bound uncertainty windows for registered Blowers.
 * The window is NOT a completion timestamp. It must include every possible
 * completion instant and any portion of the retained measured range before it.
 */
export const COMMON_WINDOW_PREFIX = 'completion-window-recovery-v2:';
const DAY=86400000;
const TAG_TYPES=Object.freeze(Object.fromEntries([
 ...['104','204'].flatMap(p=>['611','621','631'].map(n=>[p+'HHL60AP'+n,'fbhe'])),
 ...['104','204'].flatMap(p=>['611','621','631'].map(n=>[p+'HHL10AN'+n,'seal_pot'])),
 ...['104','204'].flatMap(p=>['001','002'].map(n=>[p+'SDF01AN'+n,'organic_fuel'])),
 ['204LMDF01AN001','organic_fuel'],
 ...['104','204'].flatMap(p=>['601','602'].map(n=>[p+'ETG30AN'+n,'flyash_bag'])),
 ...['601','602'].map(n=>['104ETH03AN'+n,'flyash_silo']),
 ...['103','203'].flatMap(p=>['601','602'].map(n=>[p+'HRJ01AN'+n,'limestone']))
]));
export const commonWindowTags=Object.freeze(Object.keys(TAG_TYPES));
export const supportedWindowAsset=tag=>Object.hasOwn(TAG_TYPES,tag);
const clean=v=>typeof v==='string'?v.trim():'';
const norm=v=>clean(v).normalize('NFKC').replace(/\r\n?/g,'\n').replace(/→/g,'->');
const flat=v=>norm(v).replace(/\s+/g,' ').toUpperCase();
const stamp=v=>typeof v==='string'&&/(?:Z|[+-]\d\d:\d\d)$/.test(v)?Date.parse(v):NaN;
const iso=ms=>new Date(ms).toISOString();
const parse=v=>{try{return JSON.parse(v)}catch{return null}};
const same=(a,b)=>Number.isFinite(stamp(a))&&stamp(a)===stamp(b);
const escape=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
export const shiftKey=v=>({DAY:'DS',DS:'DS','주간':'DS',NIGHT:'NS',NS:'NS','야간':'NS'})[clean(v).toUpperCase()]||'';
export function validWindowSignal(tag,signal){
 if(!supportedWindowAsset(tag)||typeof signal!=='string'||signal.length>200||!/^GSPOGE\.ABB_DCS\.[A-Z0-9][A-Z0-9._-]*$/.test(signal))return false;
 const special='GSPOGE.ABB_DCS.003ETH03AN602XB04';
 if(tag==='104ETH03AN602')return signal===special;
 if(signal===special)return false;
 if(['fbhe','seal_pot','limestone'].includes(TAG_TYPES[tag]))return signal===`GSPOGE.ABB_DCS.${tag}XB04`;
 // The rest are mapped by their existing immutable successful RUN receipt;
 // equipment and DCS signal numbers are not necessarily identical.
 return true;
}
export function calendarWindow(date,shift,origin){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!['DS','NS'].includes(shift))return null;
 const day=Date.parse(date+'T00:00:00+09:00');
 if(!Number.isFinite(day)||iso(day+9*3600000).slice(0,10)!==date||stamp(origin)!==day)return null;
 return {originAt:iso(day),endAt:iso(day+(shift==='DS'?1:2)*DAY)};
}
export function validCommonBounds(origin,start,end,range){
 const o=stamp(origin),s=stamp(start),e=stamp(end),r=stamp(range);
 return [o,s,e,r].every(Number.isFinite)&&new Date(o+9*3600000).toISOString().slice(11)==='00:00:00.000Z'&&
  [DAY,2*DAY].includes(e-o)&&o<=s&&s<e&&s<=r&&r<=e;
}
const belt=/(?:\bV\s*[-/]?\s*B(?:ELT|LET)S?\b|\bBELTS?\b|(?:V|브이)\s*[-/]?\s*(?:벨트|밸트)|벨트|밸트)/i;
const completed=/(?:교체|교환)\s*(?:작업\s*)?(?:완료|종료)/i;
const uncertain=/(?:예정|계획|요청|요망|준비|미\s*(?:실시|완료|교체|확인)|보류|취소|불가|실패|교체\s*중|작업\s*중|재\s*교체|다시\s*교체|지난|과거|작년|마지막|최종|이력|참고|\bNOT\b|\bPLANNED\b|[?？])/i;
function validEntry(entry,row){
 return !!entry&&typeof entry==='object'&&!Object.hasOwn(entry,'vBeltReplacement')&&
  !/previous-shift/i.test(clean(entry.source))&&!clean(entry.inheritedFromDate)&&
  (!clean(entry.importedFromLogId)||[row.id,...(row.sourceAliases||[])].includes(clean(entry.importedFromLogId)));
}
function assetNames(asset,row){
 const name=flat(asset.display_name),role=clean(row.role).toUpperCase(),unit=String(asset.unit_no??'');
 if(!name)return [];
 const names=[name];
 if((unit==='1'&&['BCO1','BO1'].includes(role))||(unit==='2'&&['BCO2','BO2'].includes(role)))names.push(name.replace(/^#[12]\s+/,''));
 return [...new Set(names)];
}
function mentionsAsset(entry,content,asset,row){
 const tag=asset.tag_number;
 if(clean(entry.tag).toUpperCase()===tag)return true;
 if(new RegExp('(?:^|[^A-Z0-9])'+escape(tag)+'(?:$|[^A-Z0-9])','i').test(content))return true;
 return assetNames(asset,row).some(name=>flat(content).includes(name));
}
function singleClock(entry,first){
 const normalize=v=>/^(?:[01]?\d|2[0-3]):[0-5]\d$/.test(clean(v))?clean(v).padStart(5,'0'):'';
 const raw=clean(entry.time), clock=normalize(raw), inline=/^((?:[01]?\d|2[0-3]):[0-5]\d)\s+/.exec(first);
 if(raw&&!clock)return null;
 if(inline&&clock&&normalize(inline[1])!==clock)return null;
 const result=clock||(inline?normalize(inline[1]):'');
 return {clock:result,heading:inline?first.slice(inline[0].length):first};
}
/** Only an unambiguous completed job, on the exact approved bound entry. */
export function entryWindowStart(entry,row,asset,calendar){
 if(!validEntry(entry,row)||!calendar)return null;
 const content=norm(entry.content).replace(/^\s*\d+[.)]\s*/,'');
 if((clean(entry.tag)&&clean(entry.tag).toUpperCase()!==asset.tag_number)||!content||content.length>1000||uncertain.test(content)||/\n\s*\d+[.)]\s/.test(content))return null;
 if(!content.split('\n').some(line=>belt.test(line)&&completed.test(line)&&!/(?:필터|FILTER|풀리|PULLEY|베어링|BEARING|모터|MOTOR|장력|TENSION)/i.test(line)))return null;
 // Existing selected fact resolves the equipment. Also insist on explicit
 // local identity here; never use another entry's clock or another role's clock.
 if(!mentionsAsset(entry,content,asset,row))return null;
 // Reject evidence with other explicit tag numbers or another unit name.
 const foreign=[...content.matchAll(/\b\d{3}(?:HHL|SDF|ETG|ETH|LMDF|HRJ)[A-Z0-9]+\b/gi)].some(m=>m[0].toUpperCase()!==asset.tag_number);
 if(foreign)return null;
 const lines=content.split('\n').map(l=>l.trim().replace(/[ \t]+/g,' '));
 const clock=singleClock(entry,lines[0]);
 // Do not promote a clock to a lower bound unless the exact two-line
 // changeover + completed belt + standby pattern is present in a DAY entry.
 if(shiftKey(row.shift)==='DS'&&clock?.clock&&lines.length===2){
   const pos=flat(asset.position_label), from=/^#[A-C]$/.test(pos)?pos:'';
   if(from){
     const prefixes=assetNames(asset,row).filter(n=>n.endsWith(' '+from)).map(n=>n.slice(0,-from.length-1));
     const heading=flat(clock.heading), continuation=flat(lines[1]);
     const matched=prefixes.some(prefix=>new RegExp('^'+escape(prefix)+' '+escape(from)+'\\s*->\\s*(#[A-C])\\s*교체운전 실시$').test(heading)&&
       heading.match(/->\s*(#[A-C])/)[1]!==from);
     const tail=new RegExp('^-\\s*V[-/ ]?B(?:ELT|LET)\\s*(?:전량\\s*)?(?:교체|교환)\\s*완료,?\\s*'+escape(from)+'\\s*STAND\\s*-?\\s*BY 상태$','i');
     if(matched&&tail.test(continuation))return iso(stamp(calendar.originAt)+Number(clock.clock.slice(0,2))*3600000+Number(clock.clock.slice(3))*60000);
   }
 }
 // No reliable lower bound: cover the ENTIRE work date (and next date for
 // a night shift). Pre-replacement RUN then prevents certification.
 // A direct completion line with other positions / units is ambiguous.
 if(/->/.test(content)||lines.length!==1)return null; // only the exact two-line case above
 const position=flat(asset.position_label);
 if([...flat(content).matchAll(/#[A-C]\b/g)].some(m=>m[0]!==position))return null;
 const unit=String(asset.unit_no??'');
 if([...content.matchAll(/(?:#([12])\s+|([12])\s*호기)/g)].some(m=>unit!=='shared'&&(m[1]||m[2])!==unit))return null;
 return calendar.originAt;
}
/** Derive from already validated current source metadata and verified append
 * base. No time or signal supplied by a browser is accepted here. */
export function commonCaseSeed(asset,events,automatic,verifiedAppendBase){
 if(!asset||!supportedWindowAsset(asset.tag_number)||TAG_TYPES[asset.tag_number]!==asset.blower_type||Number(asset.enabled)!==1||
  asset.cycle_start_state!=='pending'||clean(asset.cycle_started_at)||!clean(asset.cycle_start_revision).startsWith('replacement-auto-v3:')||!clean(asset.cycle_runtime_revision)||
  automatic?.normalizationVersion!==4||automatic.timePrecision!=='day'||automatic.clockKnown!==false||automatic.requiresRunRefresh===true||
  automatic.rangeTrackingAllowed!==true||automatic.completionClockConflict===true||automatic.rolePrioritySourceRevoked===true||
  !/^[a-f0-9]{64}$/.test(clean(automatic.sourceSnapshotSha256))||!Array.isArray(events)||events.length>2000)return null;
 const sourceEvent=events.find(e=>e.id===automatic.eventId),source=parse(sourceEvent?.source_text),key=parse(source?.sourceKey);
 if(sourceEvent?.source_type!=='shift_log_auto_v3'||!['replacement','cycle_source_reconcile'].includes(sourceEvent.event_type)||
  !clean(sourceEvent.created_at)||sourceEvent.created_at!==sourceEvent.updated_at||source?.schemaVersion!==3||source.replacementAutoV3!==true||source.normalizationVersion!==4||source.currentCycle!==true||source.timePrecision!=='day'||
  source.sourceRevisionSuperseded===true||source.rolePrioritySupersededBy||source.rolePrioritySourceRevoked===true||
  source.currentLastReplacementAt!==asset.last_replacement_at||source.cycleStartRevision!==asset.cycle_start_revision||
  source.sourceSnapshotSha256!==automatic.sourceSnapshotSha256||sourceEvent.source_log_id!==automatic.sourceLogId||
  !Array.isArray(key)||key.length!==4||key[0]!==sourceEvent.source_log_id||key[1]!==asset.tag_number||!clean(key[2])||!Number.isSafeInteger(key[3])||key[3]<0)return null;
 const selection=automatic.rolePrioritySelection;
 if(selection&&(selection.version!==1||selection.timePrecision!=='day'||clean(selection.selectedCompletionAt)||selection.selectedSourceLogId!==automatic.sourceLogId||selection.selectedSourceKey!==source.sourceKey))return null;
 const date=selection?.selectedWorkDate||source.sourceWorkDate||source.recordDate;
 const shift=shiftKey(selection?.selectedShift||source.sourceShift);
 const calendar=calendarWindow(date,shift,asset.last_replacement_at);
 if(!calendar)return null;
 const owners=events.filter(e=>e.event_type==='replacement'&&e.tag_number===asset.tag_number);
 if(owners.some(e=>!Number.isFinite(stamp(e.event_date))||stamp(e.event_date)>stamp(calendar.originAt)))return null;
 const active=owners.filter(e=>same(e.event_date,calendar.originAt));
 if(active.length!==1||active[0].source_type==='manual'||active[0].id!==automatic.replacementEventId||source.replacementEventId!==active[0].id)return null;
 // Pick only a unique immutable current measured receipt and re-run the
 // existing production append validator for the exact signal it recorded.
 const choices=events.filter(e=>e.tag_number===asset.tag_number&&e.event_type==='runtime_correction'&&e.source_type==='dataparc_runtime'&&same(e.event_date,asset.cycle_runtime_anchor_at)&&e.created_at===e.updated_at);
 const found=[];
 for(const receipt of choices){
   const raw=parse(receipt.source_text),signal=raw?.dataParcTag;
   if(!validWindowSignal(asset.tag_number,signal)||raw.assetTag!==asset.tag_number||raw.requestId!==receipt.source_log_id||receipt.id!=='dataparc_runtime:'+raw.requestId||raw.manualOverride||raw.replacementEdit||raw.requiresRunRefresh||raw.signalOnlyCycle!==true||raw.expectedCycleStartState!=='legacy'||clean(raw.expectedCycleStartedAt))continue;
   const base=verifiedAppendBase(asset,events,signal);
   if(!base||base.eventId!==receipt.id||!same(base.startAt,automatic.rangeStartAt)||!same(base.observedAt,asset.cycle_runtime_anchor_at)||base.state!==asset.cycle_runtime_state||stamp(base.observedAt)<stamp(calendar.endAt)||Number(asset.runtime_hours)!==Number(asset.cycle_runtime_hours)||!validCommonBounds(calendar.originAt,calendar.originAt,calendar.endAt,base.startAt))continue;
   found.push({signal,base});
 }
 if(found.length!==1)return null;
 return {...calendar,date,shift,tag:asset.tag_number,type:asset.blower_type,sourceLogId:automatic.sourceLogId,sourceKey:source.sourceKey,entryId:key[2],sourceHash:automatic.sourceSnapshotSha256,role:selection?.selectedRole||'',signal:found[0].signal,rangeStartAt:iso(stamp(found[0].base.startAt))};
}
// Metadata for a saved generic intent. This is routing only; the apply path
// independently validates the current approved source, intent and zero sample.
export function commonIntentShape(row){
 const tag=row?.asset_tag,signal=row?.dataparc_tag;
 return validWindowSignal(tag,signal)&&validCommonBounds(row.expected_last_replacement_at,row.window_start,row.window_end,row.window_end)&&
  row.expected_cycle_start_state==='legacy'&&clean(row.expected_cycle_started_at)===''&&clean(row.expected_cycle_start_revision).startsWith('signal-only-v1:');
}
