import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const src=fs.readFileSync(new URL('../maintenance/blower-history.js',import.meta.url),'utf8').replace(/\r\n/g,'\n');
const css=fs.readFileSync(new URL('../maintenance/blower-readable-compact-v1.css',import.meta.url),'utf8');
const html=fs.readFileSync(new URL('../maintenance/blower-history.html',import.meta.url),'utf8');
function slice(a,b){const i=src.indexOf(a),j=src.indexOf(b,i+1);assert.ok(i>=0&&j>i);return src.slice(i,j);}
const base={tagNumber:'104HHL10AN631',displayName:'Seal Pot C',severity:'overdue',cycleStartRevision:'cycle-1',lastReplacementAt:'2026-05-11T00:00:00Z'};
const checked={...base,mechanicalCheck:{version:1,mode:'recorded',active:true,decision:'confirm',inspectionDay:'2026-12-05',checkedAt:'2026-12-09T07:00:00Z',recordId:'record1'}};
const esc=v=>String(v??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
function harness({write=true,mobile=false}={}){
 const c={window:{},state:{busy:false,unifiedRefreshBusy:false},escapeHtml:esc,hasAuthenticatedWriteAccess:()=>write,isMobileMonitoringView:()=>mobile,currentServerDate:()=>new Date('2026-12-09T08:00:00Z'),formatKstDateInput:()=> '2026-12-09',formatKstDateTimeDisplay:v=>v||'',isAssetAwaitingBackfill:()=>false,isInitialStartupBasis:()=>false,overviewManualTimestamp:()=>'',blowerResolutionGuide:()=>null,overviewSeparateRunObservedAt:()=>'',displaySeverity:a=>c.activeMechanicalCheck(a)?'deferred':a.severity};
 vm.createContext(c);vm.runInContext(slice('  function activeMechanicalCheck(', '  function openMechanicalDateEditor(')+slice('  function renderRuntimeAssessmentOverviewCard(', '  function openOverviewAssessmentAction('),c);return c;
}
function render(c,a,extra={}){const assessment={operation:{state:'stopped',intermittent:false},scope:'registered',scopeLabel:'등록 기준 누적',coverage:{startAt:'2026-05-11 00:00',observedAt:'2026-12-09 15:55'},freshness:{state:'latest'},hours:4693.9,requiresReview:false,nextActionKey:'history',nextActionLabel:'이력 보기',...extra};return c.renderRuntimeAssessmentOverviewCard(a,{assessment,view:{},position:'#1호기 · #C',replacement:'2026-05-11',severity:c.displaySeverity(a),disputedLimestone:false,transition:null,maintenance:'',partialCoverage:null,preview:null});}
function footer(s){return s.slice(s.indexOf('<div class="overview-card-footer">'));}
test('normal stopped assessed card has the operational stop marker',()=>{const c=harness(),h=render(c,{...base,severity:'normal'});assert.match(h,/all-overview-card-shell is-stopped/);assert.match(h,/data-operation-state="stopped"/);assert.match(h,/정지중/);});
test('intermittent stopped card has the same stop marker but distinct mode',()=>{const c=harness(),h=render(c,{...base,severity:'normal'},{operation:{state:'stopped',intermittent:true}});assert.match(h,/all-overview-card-shell is-stopped/);assert.match(h,/data-operation-state="intermittent"/);assert.match(h,/간헐운전/);assert.match(h,/정지중/);});
test('running and unknown states do not get the stopped marker',()=>{const c=harness();for(const state of ['running','unknown'])for(const intermittent of [false,true]){const h=render(c,base,{operation:{state,intermittent}});assert.doesNotMatch(h,/all-overview-card-shell is-stopped/);}});
test('inspection acknowledgment does not change the stopped marker or editing action',()=>{const c=harness(),h=render(c,checked);assert.match(h,/all-overview-card-shell is-stopped/);assert.match(h,/data-severity="deferred"/);assert.match(footer(h),/data-mechanical-edit="104HHL10AN631"/);assert.match(footer(h),/이력 보기/);});
test('fallback derives its stop marker from actual view state rather than intermittent display bucket',()=>{const f=slice('  function renderAllOverviewCard(', '  function renderAllOverviewMissingCard(');assert.ok(f.includes('all-overview-card-shell${view.state === "stopped" ? " is-stopped" : ""}'));assert.ok(f.includes('const overviewOperationState = intermittentInstantState ? "intermittent" : view.state;'));});
const v5=css.slice(css.indexOf('/* Overview V5:'));
test('late scoped override restores body, shell and footer tint, including hover',()=>{assert.ok(css.indexOf('/* Overview V5:')>css.indexOf('/* Overview compact V4 */'));assert.match(v5,/\.is-stopped > \.all-overview-card,\s*[\s\S]*?\.is-stopped > \.overview-card-footer\s*\{\s*background:#fff1f1;/);assert.match(v5,/\.is-stopped > \.all-overview-card\.is-assessed:hover\s*\{\s*background:#ffe7e7;/);});
test('new override changes only stopped overview backgrounds, no geometry, severity edges or detail cards',()=>{assert.doesNotMatch(v5,/border(?:-|:)|grid-template|padding:|height:|width:|\.asset-card\b/);for(const selector of v5.replace(/\/\*[\s\S]*?\*\//g,'').matchAll(/([^{}]+)\{/g)){for(const part of selector[1].split(',')){assert.match(part,/all-overview-card-shell\[data-overview-layout="compact"\]\.is-stopped/);}}});
test('all three cache pins include the new stop tint revision and retain V4 revision',()=>{assert.equal((html.match(/overviewLayout=20261209-v4&amp;stopTint=20261209-v5/g)||[]).length,3);});
