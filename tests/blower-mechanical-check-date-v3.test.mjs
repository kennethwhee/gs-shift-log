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
test('new check records KST actual day independently of registration timestamp',async()=>{
 const f=fixture(), at=new Date('2026-12-08T15:01:00Z');assert.equal((await f.save({},user,at)).status,200);
 const r=f.sqlite.prepare('SELECT * FROM blower_mechanical_check_v1').get();assert.equal(r.inspection_day,'2026-12-09');assert.equal(r.checked_at,at.toISOString());assert.equal(r.recheck_day,'');f.sqlite.close();
});
test('date correction appends history, preserves alert suppression and runtime and settings',async()=>{
 const f=fixture(),before=f.sqlite.prepare('SELECT * FROM blower_history_assets').all(),settingsBefore=f.sqlite.prepare('SELECT * FROM blower_history_settings').all();assert.equal((await f.save()).status,200);
 const first=f.sqlite.prepare('SELECT * FROM blower_mechanical_check_v1').get(),at=new Date('2026-12-10T01:00:00Z');
 assert.equal((await f.save({editInspectionDay:true,inspectionDay:'2026-12-07',expectedRecordId:first.id},{employeeNo:'editor',name:'Editor'},at)).status,200);
 const rows=f.sqlite.prepare('SELECT * FROM blower_mechanical_check_v1 ORDER BY seq').all();assert.equal(rows.length,2);assert.deepEqual(rows[0],first);assert.equal(rows[1].prior_id,first.id);assert.equal(rows[1].inspection_day,'2026-12-07');assert.equal(rows[1].checked_at,at.toISOString());assert.equal(rows[1].actor_id,'editor');assert.equal(rows[1].runtime_hours,first.runtime_hours);
 const p=projectMechanicalCheck(asset,setting,rows[1],at,true);assert.equal(p.active,true);assert.equal(p.inspectionDay,'2026-12-07');assert.deepEqual(f.sqlite.prepare('SELECT * FROM blower_history_assets').all(),before);assert.deepEqual(f.sqlite.prepare('SELECT * FROM blower_history_settings').all(),settingsBefore);f.sqlite.close();
});
test('future invalid pre-cycle dates and stale corrections fail without a new row',async()=>{
 const f=fixture();assert.equal((await f.save()).status,200);const first=f.sqlite.prepare('SELECT * FROM blower_mechanical_check_v1').get();
 for(const day of ['2026-12-10','2026-02-30','2026-05-10','', '2026-12-09'])assert.ok([400,409].includes((await f.save({editInspectionDay:true,inspectionDay:day,expectedRecordId:first.id})).status));
 assert.equal((await f.save({editInspectionDay:true,inspectionDay:'2026-12-07',expectedRecordId:'stale'})).status,409);assert.equal((await f.save({inspectionDay:'2026-12-07'})).status,400);assert.equal(f.sqlite.prepare('SELECT count(*) AS n FROM blower_mechanical_check_v1').get().n,1);f.sqlite.close();
});
test('old database without inspection_day migrates on save without rewriting history',async()=>{
 const f=fixture();f.sqlite.exec(`CREATE TABLE blower_mechanical_check_v1(seq INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT NOT NULL UNIQUE,tag_number TEXT NOT NULL,cycle_revision TEXT NOT NULL,replacement_at TEXT NOT NULL,setting_updated_at TEXT NOT NULL,cycle_days REAL NOT NULL,decision TEXT NOT NULL CHECK(decision IN ('confirm','cancel')),recheck_day TEXT NOT NULL,checked_at TEXT NOT NULL,actor_id TEXT NOT NULL,actor_name TEXT NOT NULL,runtime_hours REAL NOT NULL,prior_id TEXT NOT NULL)`);
 f.sqlite.prepare('INSERT INTO blower_mechanical_check_v1(id,tag_number,cycle_revision,replacement_at,setting_updated_at,cycle_days,decision,recheck_day,checked_at,actor_id,actor_name,runtime_hours,prior_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run(row.id,tag,raw.cycle_start_revision,raw.last_replacement_at,setting.updatedAt,setting.cycleDays,'confirm','',now.toISOString(),user.employeeNo,user.name,5085.8,'');
 const a=(await attachMechanicalChecks(f.db,[asset],{seal_pot:setting},user,now))[0];assert.equal(a.mechanicalCheck.inspectionDay,'2026-12-09');assert.equal(a.mechanicalCheck.active,true);assert.equal(f.sqlite.prepare('PRAGMA table_info(blower_mechanical_check_v1)').all().some(c=>c.name==='inspection_day'),false);
 assert.equal((await f.save({editInspectionDay:true,inspectionDay:'2026-12-08',expectedRecordId:row.id})).status,200);const rows=f.sqlite.prepare('SELECT * FROM blower_mechanical_check_v1 ORDER BY seq').all();assert.equal(rows[0].inspection_day,'');assert.equal(rows[0].checked_at,now.toISOString());assert.equal(rows[1].inspection_day,'2026-12-08');f.sqlite.close();
});
test('legacy expiration survives date correction and changed cycle deactivates it',async()=>{
 const f=fixture();assert.equal((await f.save({recheckDay:due})).status,200);const first=f.sqlite.prepare('SELECT * FROM blower_mechanical_check_v1').get();assert.equal((await f.save({editInspectionDay:true,inspectionDay:'2026-12-07',expectedRecordId:first.id})).status,200);
 const r=f.sqlite.prepare('SELECT * FROM blower_mechanical_check_v1 ORDER BY seq DESC LIMIT 1').get();assert.equal(r.recheck_day,due);assert.equal(projectMechanicalCheck(asset,setting,r,new Date('2026-12-16T00:00:00Z')).active,false);assert.equal(projectMechanicalCheck({...asset,cycleStartRevision:'new'},setting,r,now),null);f.sqlite.close();
});
test('date correction is only for active checks and readonly users cannot edit',async()=>{
 const f=fixture();assert.equal((await f.save({editInspectionDay:true,inspectionDay:'2026-12-07'})).status,409);assert.equal((await f.save({editInspectionDay:true,inspectionDay:'2026-12-07'},null)).status,401);
 const a={...asset,mechanicalCheck:projectMechanicalCheck(asset,setting,{...row,recheck_day:'',inspection_day:'2026-12-07'},now,true)};
 assert.match(ui(a).ctx.mechanicalCheckCard(a),/data-mechanical-edit=.*12\/07 점검 완료/);for(const x of [ui(a,false),ui(a,true,true)])assert.doesNotMatch(x.ctx.mechanicalCheckCard(a),/data-mechanical-edit/);f.sqlite.close();
});
test('UI correction sends exact selected date and owner without unchecking or re-registering',async()=>{
 const a={...asset,mechanicalCheck:projectMechanicalCheck(asset,setting,{...row,recheck_day:''},now,true)},f=ui(a),input={dataset:{mechanicalSave:tag}};
 await f.ctx.changeMechanicalCheck(input,'2026-12-07');assert.equal(f.calls.length,1);const b=f.calls[0].body;assert.equal(b.editInspectionDay,true);assert.equal(b.inspectionDay,'2026-12-07');assert.equal(b.expectedRecordId,row.id);assert.equal(b.checked,true);assert.equal(f.reads(),1);assert.equal(f.renders(),1);
 for(const day of ['2027-01-11','2026-05-10','2026-12-09']){const g=ui(a);await g.ctx.changeMechanicalCheck({dataset:{mechanicalSave:tag}},day);assert.equal(g.calls.length,0);}
});
test('date picker only opens on demand with current date and bounded range',()=>{
 const a={...asset,mechanicalCheck:projectMechanicalCheck(asset,setting,{...row,recheck_day:'',inspection_day:'2026-12-07'},now,true)},f=ui(a);let replaced=null,focused=false;
 f.ctx.document={createElement:()=>({querySelector:()=>({focus:()=>{focused=true}})})};const btn={dataset:{mechanicalEdit:tag},closest:()=>({}),replaceWith:x=>{replaced=x;}};
 assert.doesNotMatch(f.ctx.mechanicalCheckCard(a),/type="date"/);f.ctx.openMechanicalDateEditor(btn);assert.ok(focused);assert.match(replaced.innerHTML,/value="2026-12-07"/);assert.match(replaced.innerHTML,/min="2026-05-11"/);assert.match(replaced.innerHTML,/max="2027-01-10"/);assert.match(replaced.innerHTML,/data-mechanical-save/);
});
