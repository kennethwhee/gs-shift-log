import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {validDay,isOverdue,projectMechanicalCheck,attachMechanicalChecks,saveMechanicalCheck} from '../functions/_shared/blower-mechanical-check-v1.js';
const now=new Date('2026-12-09T07:00:00Z'),due='2026-12-16',tag='204HHL10AN631';
const setting={cycleDays:200,updatedAt:'2026-12-09T06:00:00Z'};
const raw={tag_number:tag,enabled:1,blower_type:'seal_pot',cycle_start_revision:'cycle1',last_replacement_at:'2026-05-11T00:00:00Z',cycle_runtime_revision:'run1'};
const asset={tagNumber:tag,blowerType:'seal_pot',severity:'overdue',cycleElapsedHours:5085.8,remainingHours:-285.8,cycleStartRevision:'cycle1',cycleRuntimeRevision:'run1',lastReplacementAt:raw.last_replacement_at};
const row={id:'check1',tag_number:tag,cycle_revision:'cycle1',replacement_at:raw.last_replacement_at,setting_updated_at:setting.updatedAt,cycle_days:200,decision:'confirm',checked_at:now.toISOString(),recheck_day:due,actor_name:'registrar'};
const user={employeeNo:'sample-user',name:'registrar'};
function fixture(){
 const sqlite=new DatabaseSync(':memory:');
 sqlite.exec('CREATE TABLE blower_history_assets(tag_number TEXT PRIMARY KEY,enabled INTEGER,blower_type TEXT,cycle_start_revision TEXT,last_replacement_at TEXT,cycle_runtime_revision TEXT); CREATE TABLE blower_history_settings(blower_type TEXT PRIMARY KEY,updated_at TEXT,cycle_days REAL);');
 sqlite.prepare('INSERT INTO blower_history_assets VALUES(?,?,?,?,?,?)').run(raw.tag_number,raw.enabled,raw.blower_type,raw.cycle_start_revision,raw.last_replacement_at,raw.cycle_runtime_revision);
 sqlite.prepare('INSERT INTO blower_history_settings VALUES(?,?,?)').run('seal_pot',setting.updatedAt,setting.cycleDays);
 const db={prepare(sql){const statement=sqlite.prepare(sql);let args=[];return {bind(...a){args=a;return this;},first:async()=>statement.get(...args)||null,all:async()=>({results:statement.all(...args)}),run:async()=>({meta:{changes:Number(statement.run(...args).changes)}})};}};
 const adapters={findAsset:async()=>({...raw}),loadSettings:async()=>({seal_pot:{...setting}}),loadAssetStates:async()=>[{...asset}]};
 const body={action:'mechanical_check',tagNumber:tag,checked:true,expectedCycleRevision:'cycle1',expectedReplacementAt:raw.last_replacement_at,expectedSettingUpdatedAt:setting.updatedAt,expectedRecordId:''};
 return {sqlite,db,adapters,body,save:async(overrides={},who=user,when=now)=>(await saveMechanicalCheck(db,who,{...body,...overrides},adapters,when))};
}
import fs from 'node:fs';
import vm from 'node:vm';
const source=fs.readFileSync(new URL('../maintenance/blower-history.js',import.meta.url),'utf8');
const start=source.indexOf('  function activeMechanicalCheck(asset) {');
const end=source.indexOf('  function displaySeverity(asset) {',start);
assert.ok(start>=0&&end>start);
const fragment=source.slice(start,end);
function ui(a,write=true,mobile=false){
 let calls=[],reads=0,renders=0;
 const state={busy:false,unifiedRefreshBusy:false,data:{settings:{seal_pot:setting}}};
 const ctx={state,hasAuthenticatedWriteAccess:()=>write,isMobileMonitoringView:()=>mobile,findAsset:()=>a,
  displaySeverity:x=>ctx.activeMechanicalCheck(x)?'deferred':x.severity,
  escapeHtml:x=>String(x).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;'),
  formatKstDateInput:d=>new Date(d.getTime()+9*3600000).toISOString().slice(0,10),currentServerDate:()=>new Date('2027-01-10T00:00:00Z'),formatKstDateTimeDisplay:x=>new Date(Date.parse(x)+9*3600000).toISOString().replace('T',' '),
  setBusy:x=>{state.busy=x},showToast:()=>{},apiRequest:async r=>{calls.push(r);return {ok:true}},loadData:async()=>{reads++;return true},renderAll:()=>renders++};
 vm.createContext(ctx);vm.runInContext(fragment,ctx);return {ctx,calls,state,reads:()=>reads,renders:()=>renders};
}
test('new recorded inspection has no future date, uses server timestamp and persists across dates',async()=>{
 const f=fixture();assert.equal((await f.save()).status,200);
 const r=f.sqlite.prepare('SELECT * FROM blower_mechanical_check_v1').get();assert.equal(r.recheck_day,'');assert.equal(r.checked_at,now.toISOString());assert.equal(r.actor_name,user.name);
 const later=new Date('2027-02-01T00:00:00Z');const a=(await attachMechanicalChecks(f.db,[asset],{seal_pot:setting},user,later))[0];assert.equal(a.mechanicalCheck.mode,'recorded');assert.equal(a.mechanicalCheck.active,true);assert.equal(a.mechanicalCheck.expired,false);assert.equal(a.severity,'overdue');f.sqlite.close();
});
test('recorded inspection cancels without a date and preserves append-only rows and original data',async()=>{
 const f=fixture(),before=f.sqlite.prepare('SELECT * FROM blower_history_assets').all(),settingsBefore=f.sqlite.prepare('SELECT * FROM blower_history_settings').all();
 assert.equal((await f.save()).status,200);const first=f.sqlite.prepare('SELECT * FROM blower_mechanical_check_v1').get();assert.equal((await f.save()).status,409);
 assert.equal((await f.save({checked:false,expectedRecordId:first.id})).status,200);const rows=f.sqlite.prepare('SELECT * FROM blower_mechanical_check_v1 ORDER BY seq').all();assert.equal(rows.length,2);assert.equal(rows[1].decision,'cancel');assert.equal(rows[1].prior_id,first.id);
 assert.equal(projectMechanicalCheck(asset,setting,rows[1],now).active,false);assert.deepEqual(f.sqlite.prepare('SELECT * FROM blower_history_assets').all(),before);assert.deepEqual(f.sqlite.prepare('SELECT * FROM blower_history_settings').all(),settingsBefore);f.sqlite.close();
});
test('recorded mode invalidates on replacement, uncertainty and changed settings',()=>{
 const r={...row,recheck_day:''};assert.equal(projectMechanicalCheck(asset,setting,r,now).active,true);
 assert.equal(projectMechanicalCheck({...asset,cycleStartRevision:'new'},setting,r,now),null);assert.equal(projectMechanicalCheck({...asset,lastReplacementAt:'new'},setting,r,now),null);
 for(const a of [{severity:'runtime_unknown'},{measurementRequired:true},{cycleSourceReview:{reason:'unknown'}}])assert.equal(projectMechanicalCheck({...asset,...a},setting,r,now).active,false);
 assert.equal(projectMechanicalCheck(asset,{...setting,updatedAt:'new'},r,now).active,false);assert.equal(projectMechanicalCheck(asset,setting,{...r,checked_at:'invalid'},now).active,false);
});
test('legacy future dates are never silently extended and explicit invalid date is rejected',async()=>{
 assert.equal(projectMechanicalCheck(asset,setting,row,new Date('2027-01-01')).active,false);
 const f=fixture();assert.equal((await f.save({recheckDay:''})).status,400);assert.equal((await f.save({recheckDay:due})).status,200);assert.equal(f.sqlite.prepare('SELECT recheck_day FROM blower_mechanical_check_v1').get().recheck_day,due);f.sqlite.close();
});
test('compact card has one checkbox, no date input, and shows confirmed KST date',()=>{
 let f=ui(asset),h=f.ctx.mechanicalCheckCard(asset);assert.match(h,/type="checkbox"/);assert.match(h,/기계팀 확인/);assert.match(h,/주기 초과/);assert.doesNotMatch(h,/type="date"|data-mechanical-date|재점검일/);
 const a={...asset,mechanicalCheck:projectMechanicalCheck(asset,setting,{...row,recheck_day:'',checked_at:'2026-12-08T16:00:00Z'},now,true)};f=ui(a);h=f.ctx.mechanicalCheckCard(a);assert.match(h,/12\/09 점검 완료/);assert.match(h,/checked/);assert.equal(f.ctx.activeMechanicalCheck(a),true);assert.doesNotMatch(h,/type="date"/);
});
test('read-only or mobile card shows acknowledgment without write control; unknown state not suppressed',()=>{
 const a={...asset,mechanicalCheck:projectMechanicalCheck(asset,setting,{...row,recheck_day:''},now,true)};
 for(const f of [ui(a,false),ui(a,true,true)]){assert.match(f.ctx.mechanicalCheckCard(a),/기계팀 확인/);assert.doesNotMatch(f.ctx.mechanicalCheckCard(a),/type="checkbox"/);}
 assert.equal(ui(a).ctx.mechanicalCheckCard({...a,severity:'runtime_unknown'}),'');assert.equal(ui(a).ctx.activeMechanicalCheck({...a,cycleSourceReview:{x:1}}),false);
});
test('one check click sends no future date or fabricated actor, uses existing expected owner and readback',async()=>{
 const f=ui(asset);const input={dataset:{mechanicalCheck:tag},checked:true};await f.ctx.changeMechanicalCheck(input);assert.equal(f.calls.length,1);const b=f.calls[0].body;assert.equal(b.checked,true);assert.equal(b.expectedCycleRevision,asset.cycleStartRevision);assert.equal(Object.hasOwn(b,'recheckDay'),false);assert.equal(Object.hasOwn(b,'actorName'),false);assert.equal(f.reads(),1);assert.equal(f.renders(),1);assert.equal(input.checked,false);
});
test('busy and unauthorized click never dispatch; recorded uncheck dispatches cancellation only',async()=>{
 const a={...asset,mechanicalCheck:projectMechanicalCheck(asset,setting,{...row,recheck_day:''},now,true)};
 const busy=ui(asset);busy.state.busy=true;const refreshing=ui(asset);refreshing.state.unifiedRefreshBusy=true;
 for(const f of [ui(asset,false),ui(asset,true,true),busy,refreshing]){await f.ctx.changeMechanicalCheck({dataset:{mechanicalCheck:tag},checked:true});assert.equal(f.calls.length,0);}
 const f=ui(a);await f.ctx.changeMechanicalCheck({dataset:{mechanicalCheck:tag},checked:false});assert.equal(f.calls.length,1);assert.equal(f.calls[0].body.checked,false);assert.equal(f.calls[0].body.expectedRecordId,row.id);assert.equal(Object.hasOwn(f.calls[0].body,'recheckDay'),false);
});
