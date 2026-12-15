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
 const body={action:'mechanical_check',tagNumber:tag,checked:true,recheckDay:due,expectedCycleRevision:'cycle1',expectedReplacementAt:raw.last_replacement_at,expectedSettingUpdatedAt:setting.updatedAt,expectedRecordId:''};
 return {sqlite,db,adapters,body,save:async(overrides={},who=user,when=now)=>(await saveMechanicalCheck(db,who,{...body,...overrides},adapters,when))};
}
test('future date validation rejects malformed and nonexistent KST dates',()=>{
 for(const d of ['','2026-2-04','2026-02-30','2026-13-01','2026-12-09T00:00:00Z'])assert.equal(validDay(d),false);
 assert.equal(validDay(due),true);assert.equal(validDay('2028-02-29'),true);
});
test('only a verified overdue cycle is eligible; no uncertainty suppression',()=>{
 assert.equal(isOverdue(asset),true);
 for(const a of [{severity:'warning'},{severity:'runtime_unknown'},{cycleElapsedHours:null},{remainingHours:1},{cycleStartRevision:''},{measurementRequired:true},{cycleSourceReview:{code:'unknown'}}])assert.equal(isOverdue({...asset,...a}),false);
});
test('KST expiry, cancellation, replacement and changed settings deactivate the acknowledgment',()=>{
 assert.equal(projectMechanicalCheck(asset,setting,row,now,true).active,true);
 assert.equal(projectMechanicalCheck(asset,setting,row,new Date('2026-12-15T14:59:59Z')).active,true);
 assert.equal(projectMechanicalCheck(asset,setting,row,new Date('2026-12-15T15:00:00Z')).active,false);
 assert.equal(projectMechanicalCheck(asset,setting,{...row,decision:'cancel'},now).active,false);
 assert.equal(projectMechanicalCheck({...asset,cycleStartRevision:'cycle2'},setting,row,now),null);
 assert.equal(projectMechanicalCheck({...asset,lastReplacementAt:'2026-12-09T00:00:00Z'},setting,row,now),null);
 assert.equal(projectMechanicalCheck(asset,{...setting,updatedAt:'later'},row,now).active,false);
 assert.equal(projectMechanicalCheck(asset,{...setting,cycleDays:201},row,now).active,false);
});
test('authenticated projection retains registrar; anonymous projection exposes no identity',()=>{
 const p=projectMechanicalCheck(asset,setting,row,now,true), pub=projectMechanicalCheck(asset,setting,row,now,false);
 assert.equal(p.registeredBy,user.name);assert.equal(p.recordId,row.id);assert.equal(pub.active,true);assert.equal(pub.registeredBy,undefined);assert.equal(pub.recordId,undefined);
});
test('confirm and cancel are append-only, leave source asset and settings unchanged, prevent duplicate writes',async()=>{
 const f=fixture(),before=f.sqlite.prepare('SELECT * FROM blower_history_assets').all(),settingsBefore=f.sqlite.prepare('SELECT * FROM blower_history_settings').all();
 assert.equal((await f.save()).status,200);const rows=f.sqlite.prepare('SELECT * FROM blower_mechanical_check_v1').all();assert.equal(rows.length,1);assert.equal(rows[0].runtime_hours,5085.8);assert.equal(rows[0].actor_id,user.employeeNo);
 const projected=await attachMechanicalChecks(f.db,[asset],{seal_pot:setting},user,now);assert.equal(projected[0].mechanicalCheck.active,true);assert.equal(projected[0].severity,'overdue');
 assert.equal((await f.save()).status,409);
 assert.equal((await f.save({checked:false,recheckDay:'',expectedRecordId:rows[0].id})).status,200);
 const history=f.sqlite.prepare('SELECT * FROM blower_mechanical_check_v1 ORDER BY seq').all();assert.equal(history.length,2);assert.equal(history[1].prior_id,rows[0].id);assert.equal(history[1].decision,'cancel');
 assert.deepEqual(f.sqlite.prepare('SELECT * FROM blower_history_assets').all(),before);assert.deepEqual(f.sqlite.prepare('SELECT * FROM blower_history_settings').all(),settingsBefore);
 assert.equal((await attachMechanicalChecks(f.db,[asset],{seal_pot:setting},null,now))[0].mechanicalCheck.active,false);f.sqlite.close();
});
test('auth, stale cycle, overdue evidence, invalid date and forged actor are rejected',async()=>{
 const f=fixture();assert.equal((await f.save({},null)).status,401);
 assert.equal((await f.save({expectedCycleRevision:'old'})).status,409);
 assert.equal((await f.save({recheckDay:'2026-12-09'})).status,400);
 assert.equal((await f.save({actorId:'forged'})).status,400);
 f.adapters.loadAssetStates=async()=>[{...asset,severity:'runtime_unknown'}];assert.equal((await f.save()).status,409);f.sqlite.close();
});
test('atomic SQL compare-and-swap rejects stale saved runtime or changed settings',async()=>{
 for(const sql of ["UPDATE blower_history_assets SET cycle_runtime_revision='run2'", "UPDATE blower_history_settings SET updated_at='changed'", "UPDATE blower_history_assets SET cycle_start_revision='cycle2'"]){const f=fixture();f.sqlite.exec(sql);assert.equal((await f.save()).status,409);assert.equal(f.sqlite.prepare('SELECT count(*) AS n FROM blower_mechanical_check_v1').get().n,0);f.sqlite.close();}
});
test('missing inspection table does not change read-only projections or create schema',async()=>{
 const f=fixture();assert.deepEqual(await attachMechanicalChecks(f.db,[asset],{seal_pot:setting},null,now),[asset]);assert.equal(f.sqlite.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name='blower_mechanical_check_v1'").get().n,0);f.sqlite.close();
});
