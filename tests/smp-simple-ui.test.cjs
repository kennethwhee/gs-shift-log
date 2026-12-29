'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const M = require('../efficiency/smp-dispatch-model.js');
const source = fs.readFileSync(require.resolve('../efficiency/smp-dispatch.js'),'utf8');
const D = '2026-12-01';
const reference = [104.38,98.21,97.44,96.45,97.32,103.19,109.31,112.26,113.46,107.97,78.59,77.71,0,71.40,77.71,78.23,99.88,112.66,119.18,119.17,115.73,115.03,115.63,115.04];
const settle = async () => { for(let n=0;n<8;n++) await new Promise(resolve=>setImmediate(resolve)); };
function payload(date, prices = reference) {
  const item={targetDate:date,sourceDate:date,state:prices?'available':'unpublished',availableHours:prices?24:0,
    hourly:prices||Array(24).fill(null),maximum:prices?Math.max(...prices):null,minimum:prices?Math.min(...prices):null,
    weightedAverage:prices?prices.reduce((a,b)=>a+b,0)/24:null};
  return {ok:true,date,region:'land',sourceKind:'epsis',collectedAt:'2026-12-01T03:00:00Z',item};
}
// Only the DOM surface used by this module is modeled. Fetch, its completion order,
// menu visibility, browser storage and event handlers execute the real UI source.
class Element {
  constructor(tag='div',attrs={}) {
    this.tag=tag;this.attributes={...attrs};this.dataset={};this.listeners={};this.value=attrs.value||'';
    this.hidden=false;this.textContent='';this._html='';
    for(const [key,value] of Object.entries(attrs)) if(key.startsWith('data-')) this.dataset[key.slice(5).replace(/-([a-z])/g,(_,c)=>c.toUpperCase())]=value;
  }
  set innerHTML(value) {this._html=value;}
  get innerHTML() {return this._html;}
  hasAttribute(key) {return Object.hasOwn(this.attributes,key);}
  setAttribute(key,value) {this.attributes[key]=String(value);}
  removeAttribute(key) {delete this.attributes[key];}
  addEventListener(event,fn) {(this.listeners[event]??=[]).push(fn);}
  dispatch(event,target=this) {for(const fn of this.listeners[event]||[])fn({target});}
  closest(tag) {return this.tag===tag?this:null;}
}
function app(storage = new Map(), clock = {now:Date.parse('2026-12-01T03:00:00Z')}) {
  const panel=new Element(),modal=new Element(),calls=[],nodes=[],observers=[],timers=[];
  panel.hidden=true;let open=false;
  modal.classList={contains:name=>name==='is-open'&&open};
  Object.defineProperty(panel,'innerHTML',{get(){return this._html;},set(html){
    this._html=html;nodes.length=0;
    for(const match of html.matchAll(/<([a-z][a-z0-9-]*)\b([^>]*)>/gi)) {
      const attrs={};for(const a of match[2].matchAll(/([^\s="'<>]+)(?:="([^"]*)")?/g))attrs[a[1]]=a[2]??'';
      if(Object.keys(attrs).some(key=>key.startsWith('data-smp-')))nodes.push(new Element(match[1],attrs));
    }
  }});
  const find=selector=>nodes.filter(n=>n.hasAttribute(selector.slice(1,-1)));
  panel.querySelector=selector=>find(selector)[0]||null;panel.querySelectorAll=find;
  panel.contains=node=>nodes.includes(node);
  class FixedDate extends Date {constructor(...args){super(...(args.length?args:[clock.now]));}static now(){return clock.now;}}
  const host={setInterval:fn=>timers.push(fn),document:{readyState:'complete',visibilityState:'visible',getElementById:id=>id==='efficiencySmpDispatchView'?panel:id==='efficiencyTeamModal'?modal:null},
    GSSmpDispatchModel:M,Date:FixedDate,AbortController,DOMException,clearTimeout,setTimeout:(fn,ms)=>setTimeout(fn,ms).unref(),   // 답을 주지 않은 조회의 35초 제한이 시험을 붙잡지 않게
    localStorage:{getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value)},
    MutationObserver:class {constructor(fn){observers.push(fn);}observe(){}},
    fetch:(url,options)=>new Promise((resolve,reject)=>calls.push({url,options,reject,resolve:(value,status=200)=>resolve({ok:status<400,json:async()=>{if(value instanceof Error)throw value;return value;}})}))};
  vm.runInNewContext(source,host);
  const node=name=>panel.querySelector('[data-smp-'+name+']');
  const show=()=>{open=true;panel.hidden=false;host.GSSmpDispatch.selectView('smp-dispatch');};
  const hide=()=>{open=false;for(const fn of observers)fn();};
  // 화면을 열어 둔 채 시간이 흐른 뒤 30초마다 도는 확인을 한 번 돌린다.
  const later=minutes=>{clock.now+=minutes*60000;for(const fn of timers)fn();};
  const days=()=>nodes.filter(n=>n.hasAttribute('data-smp-day')).map(n=>n.textContent),pressed=()=>nodes.filter(n=>n.attributes['aria-pressed']==='true').map(n=>n.dataset.smpOffset).join();
  return {panel,modal,host,calls,node,nodes,storage,show,hide,clock,later,days,pressed,
    click:n=>panel.dispatch('click',n),
    date:date=>{node('date').value=date;node('date').dispatch('change');},
    change:(key,value)=>{const n=nodes.find(n=>n.dataset.smpParam===key);n.value=value;n.dispatch('input');}};
}
test('opening SMP automatically analyzes today without file controls or another search step',async()=>{
  const a=app();assert.equal(a.calls.length,0);
  assert.doesNotMatch(a.panel.innerHTML,/폴더|파일 선택|엑셀 불러오기|type="file"/);
  assert.match(a.panel.innerHTML,/<details class="smp-settings">/);
  a.show();assert.equal(a.calls.length,1);assert.match(a.calls[0].url,/date=2026-12-01$/);
  assert.equal(a.calls[0].options.method,'GET');assert.equal(a.calls[0].options.credentials,'same-origin');
  a.calls[0].resolve(payload(D,Array(24).fill(100)));await settle();
  assert.match(a.node('result').innerHTML,/정상운전 유지/);
  assert.match(a.node('result').innerHTML,/감발 운전시간 없음/);
  assert.match(a.node('status').textContent,/자동 분석 완료/);
  assert.match(a.node('conditions').textContent,/원가 46.98/);
});
test('the verified workbook case shows exact ramp times, return time and net expected gain first',async()=>{
  const a=app();a.show();a.calls[0].resolve(payload(D));await settle();
  const html=a.node('result').innerHTML;
  for(const expected of ['계산상 감발 유리','2,120,505','11:30~12:20','12:20~12:39','12:39~13:39','13:39 정상출력 복귀','부하변동 손실']) assert.ok(html.includes(expected),expected);
});
test('date buttons load automatically and a late old-date response cannot overwrite an unpublished day',async()=>{
  const a=app();a.show();
  a.click(a.nodes.find(n=>n.dataset.smpOffset==='1'));
  assert.equal(a.calls.length,2);assert.equal(a.calls[0].options.signal.aborted,true);
  assert.match(a.calls[1].url,/date=2026-12-02$/);
  a.calls[1].resolve(payload('2026-12-02',null));await settle();
  a.calls[0].resolve(payload(D));await settle();
  assert.match(a.node('result').innerHTML,/공식 단가 공개 대기/);
  assert.doesNotMatch(a.node('result').innerHTML,/계산상 감발 유리|2,120,505|정상운전 유지/);
  assert.ok(!a.node('hours').innerHTML.includes('<td>0.00</td>'));
});
test('wrong-date and HTTP failures clear old prices, plans and savings',async()=>{
  const a=app();a.show();a.calls[0].resolve(payload(D));await settle();
  a.date('2026-12-02');assert.doesNotMatch(a.node('result').innerHTML,/2,120,505/);
  a.calls[1].resolve(payload(D));await settle();
  assert.match(a.node('result').innerHTML,/24시간 SMP 응답을 확인하지 못했습니다/);
  assert.equal(a.node('summary').innerHTML,'');assert.equal(a.node('chart').innerHTML,'');
  a.click(a.node('refresh'));a.calls[2].resolve({ok:false,message:'공식 자료 조회 실패'},502);await settle();
  assert.equal(a.node('status').textContent,'2026-12-02 단가 조회 실패');
  assert.match(a.node('result').innerHTML,/role="alert"><strong>단가를 불러오지 못했습니다<\/strong><p>감발 여부를 판단하지 않았습니다\. 공식 자료 조회 실패<\/p>/);
  assert.doesNotMatch(a.node('result').innerHTML,/계산상 감발 유리|2,120,505/);
});
test('conditions apply only after verified save, persist on reload, and update the main alert without fetching',async()=>{
  const key='gs:smp-dispatch:settings:v3',storage=new Map([[key,JSON.stringify({...M.DEFAULTS,cost:70})]]);
  const a=app(storage);a.show();a.calls[0].resolve(payload(D));await settle();
  const notifications=[];a.host.GSSmpToday={setConditions:value=>notifications.push(value)};
  assert.match(a.node('conditions').textContent,/원가 70.00/);
  const previous=a.node('result').innerHTML;
  a.change('cost','');assert.equal(a.node('result').innerHTML,previous);
  a.click(a.node('save'));assert.match(a.node('settings-note').textContent,/모두 입력/);
  assert.equal(JSON.parse(storage.get(key)).cost,70);assert.equal(notifications.length,0);
  a.change('cost','46.98');assert.equal(a.node('result').innerHTML,previous);
  assert.match(a.node('save-state').textContent,/저장 전/);assert.equal(JSON.parse(storage.get(key)).cost,70);
  a.click(a.node('save'));assert.match(a.node('result').innerHTML,/2,120,505/);
  assert.equal(a.calls.length,1);assert.equal(JSON.parse(storage.get(key)).cost,46.98);
  assert.equal(notifications.length,1);assert.equal(notifications[0].cost,46.98);
  assert.match(a.node('save-state').textContent,/저장 완료/);assert.equal(a.node('save').disabled,true);
  const b=app(storage);assert.match(b.node('conditions').textContent,/원가 46.98/);
  assert.match(b.node('save-state').textContent,/저장된 조건/);assert.equal(b.node('save').disabled,true);
});
test('unsaved edits, restoring defaults and cancelling never silently replace saved conditions',()=>{
  const key='gs:smp-dispatch:settings:v3',storage=new Map([[key,JSON.stringify({...M.DEFAULTS,cost:53.89})]]);
  const a=app(storage);a.change('cost','100');
  assert.match(a.node('conditions').textContent,/53.89/);assert.equal(JSON.parse(storage.get(key)).cost,53.89);
  a.click(a.node('reset'));assert.equal(a.nodes.find(n=>n.dataset.smpParam==='cost').value,46.98);
  assert.match(a.node('conditions').textContent,/53.89/);assert.match(a.node('save-state').textContent,/저장 전/);
  a.click(a.node('cancel'));assert.equal(a.nodes.find(n=>n.dataset.smpParam==='cost').value,53.89);
  assert.match(a.node('save-state').textContent,/저장된 조건/);assert.equal(a.node('cancel').disabled,true);
  const b=app(storage);assert.match(b.node('conditions').textContent,/53.89/);
});
test('all five conditions survive explicit save and a fresh page instance',()=>{
  const storage=new Map(),a=app(storage),expected={cost:53.89,fullOutput:180.5,loadPercent:55,downMinutes:40,upMinutes:70};
  for(const [key,value] of Object.entries(expected))a.change(key,String(value));
  a.click(a.node('save'));const b=app(storage);
  for(const [key,value] of Object.entries(expected))assert.equal(Number(b.nodes.find(n=>n.dataset.smpParam===key).value),value);
  assert.match(a.node('save-state').textContent,/조건 저장 완료/);
});
test('invalid ranges cannot be saved or sent to the main notification',()=>{
  for(const [key,value] of [['cost','-1'],['cost',''],['fullOutput','0'],['loadPercent','100'],['downMinutes','1.5'],['upMinutes','121']]){
    const a=app(),notifications=[];a.host.GSSmpToday={setConditions:p=>notifications.push(p)};
    a.change(key,value);a.click(a.node('save'));assert.equal(a.storage.size,0);assert.equal(notifications.length,0);
    assert.match(a.node('save-state').textContent,/저장하지 못했습니다/);
    assert.match(a.node('conditions').textContent,/원가 46.98/);
  }
});
test('blocked, absent or unverified browser storage never reports save success or applies draft conditions',async()=>{
  for(const mode of ['blocked','absent','silent']){
    const a=app();a.show();a.calls[0].resolve(payload(D));await settle();const old=a.node('result').innerHTML;
    const notifications=[];a.host.GSSmpToday={setConditions:p=>notifications.push(p)};
    a.host.localStorage=mode==='absent'?undefined:{getItem:()=>null,setItem:()=>{if(mode==='blocked')throw new Error('quota exceeded');}};
    a.change('cost','100');a.click(a.node('save'));
    assert.match(a.node('save-state').textContent,/저장 실패/);assert.doesNotMatch(a.node('save-state').textContent,/완료/);
    assert.equal(a.node('result').innerHTML,old);assert.equal(notifications.length,0);assert.equal(a.node('save').disabled,false);
  }
});
test('saving conditions while tomorrow is unpublished preserves the analysis wait and makes no new request',async()=>{
  const a=app();a.show();a.calls[0].resolve(payload(D));await settle();
  a.date('2026-12-02');a.calls[1].resolve(payload('2026-12-02',null));await settle();
  a.change('cost','100');a.click(a.node('save'));assert.match(a.node('result').innerHTML,/공식 단가 공개 대기/);
  assert.doesNotMatch(a.node('result').innerHTML,/계산상 감발 유리/);assert.equal(a.calls.length,2);
  assert.equal(JSON.parse(a.storage.get('gs:smp-dispatch:settings:v3')).cost,100);
});
test('closing the view cancels the request and reopening retries without accepting the late response',async()=>{
  const a=app();a.show();a.hide();assert.equal(a.calls[0].options.signal.aborted,true);
  a.calls[0].resolve(payload(D));await settle();assert.equal(a.node('summary').innerHTML,'');
  a.show();assert.equal(a.calls.length,2);a.calls[1].resolve(payload(D,Array(24).fill(100)));await settle();
  assert.match(a.node('result').innerHTML,/정상운전 유지/);
});
// SMP_DAY_CHANGE_V1 (2026-12-29): 12/28에 연 화면이 자정이 지나도 '오늘 12/28'로 남아 있던 일
const evening=()=>({now:Date.parse('2026-12-28T22:00:00+09:00')});
test('자정이 지나 메뉴를 다시 열면 단추 날짜가 바뀌고 새 오늘 단가를 부른다',async()=>{
  const a=app(new Map(),evening());a.show();a.calls[0].resolve(payload('2026-12-28'));await settle();
  assert.equal(a.pressed(),'0');a.hide();a.clock.now+=125*60000;   // 00:05
  a.show();assert.equal(a.calls.length,2);assert.match(a.calls[1].url,/date=2026-12-29$/);
  assert.deepEqual(a.days(),['12/29','12/30','12/31']);assert.equal(a.pressed(),'0');assert.equal(a.node('date').max,'2027-01-29');
  a.calls[1].resolve(payload('2026-12-29'));await settle();assert.match(a.node('status').textContent,/^2026-12-29 .*자동 분석 완료/);
});
test('화면을 열어 둔 채 자정이 지나면 스스로 새 오늘로 넘어가고 그 사실을 알린다',async()=>{
  const a=app(new Map(),evening());a.show();a.calls[0].resolve(payload('2026-12-28'));await settle();
  a.later(119);assert.equal(a.calls.length,1,'자정 전에는 그대로');
  a.later(1);assert.equal(a.calls.length,2);assert.match(a.calls[1].url,/date=2026-12-29$/);
  a.calls[1].resolve(payload('2026-12-29'));await settle();assert.match(a.node('status').textContent,/날짜가 바뀌어 오늘 단가로 넘어왔습니다/);
});
test('직접 고른 날짜와 내일 단가는 자정에 바꾸지 않고, 내일이던 날은 오늘 단추로 옮겨 간다',async()=>{
  for(const [date,pressed] of [['2026-12-20',''],['2026-12-29','0'],['2026-12-30','1']]){
    const a=app(new Map(),evening());a.show();a.date(date);a.calls[1].resolve(payload(date));await settle();
    a.later(125);assert.equal(a.node('date').value,date);assert.equal(a.calls.length,2);assert.equal(a.pressed(),pressed,date);
    assert.deepEqual(a.days(),['12/29','12/30','12/31']);
  }
});
test('조회 중에 자정이 지나도 화면이 멈추지 않고, 늦게 온 어제 응답은 쓰지 않는다',async()=>{
  const a=app(new Map(),evening());a.show();a.clock.now+=125*60000;a.show();
  assert.equal(a.calls.length,2);a.calls[0].resolve(payload('2026-12-28'));await settle();assert.equal(a.node('summary').innerHTML,'');
  a.calls[1].resolve(payload('2026-12-29'));await settle();assert.match(a.node('status').textContent,/^2026-12-29/);
});
test('인터넷이 끊기거나 서버가 엉뚱한 답을 해도 영어 오류 문구를 보이지 않는다',async()=>{
  const named=(name,message)=>Object.assign(new Error(message),{name});
  for(const [fail,expected] of [[c=>c.reject(new TypeError('Failed to fetch')),/인터넷 연결을 확인/],[c=>c.resolve(new SyntaxError('Unexpected token < in JSON')),/서버에서 단가를 받지 못했습니다/],
    [c=>c.reject(named('TimeoutError','signal timed out')),/시간이 초과/],[c=>c.resolve({ok:false,message:'전력거래소 응답 시간이 초과되었습니다. 다시 조회해 주세요.'},502),/전력거래소 응답 시간이 초과/]]){
    const a=app();a.show();fail(a.calls[0]);await settle();const html=a.node('result').innerHTML;
    assert.match(html,expected);assert.doesNotMatch(html.replace(/<[^>]*>/g,''),/[A-Za-z]{3,}/);assert.match(a.node('status').textContent,/단가 조회 실패/);
  }
});
test('아직 안 올라온 단가: 언제 볼 수 있는지 알리고, 열어 두어도 되풀이해서 조회하지 않는다',async()=>{
  const at='2026-12-28T06:20:00Z',cases=[['2026-12-29',{state:'checked',checkedAt:at},/아직 12\/29 단가를 올리지 않았습니다\(12\/28 15:20 확인\)\. 나중에 다시 조회를/],
    ['2026-12-29',{state:'later',checkedAt:''},/12\/29 단가는 저녁 7시 30분이 지나면 확인합니다/],['2026-12-29',{state:'failed',checkedAt:at},/홈페이지를 확인하지 못했습니다\. 단가 출처를 눌러 12\/29/],
    ['2026-12-30',null,/하루 전에 공개됩니다\. 12\/30 단가는 12\/29에/],['2026-12-01',null,/이 날짜의 단가 자료가 없습니다/]];
  for(const [date,homepage,text] of cases){
    const a=app(new Map(),{now:Date.parse('2026-12-28T16:00:00+09:00')});a.show();a.date(date);a.calls[1].resolve({...payload(date,null),homepage});await settle();
    assert.match(a.node('result').innerHTML,/공식 단가 공개 대기/);assert.match(a.node('result').innerHTML,text);
    for(let n=0;n<7;n++)a.later(60);assert.equal(a.calls.length,2,date);
  }
});
// SMP_AHEAD_DAYS_V1 (2026-12-29): 연휴 앞에는 모레 뒤의 단가도 함께 올라올 수 있다
test('모레 뒤의 단가도 올라와 있으면 그 날짜 단추가 더 나오고, 누르면 그날을 부르고, 날이 바뀌면 정리된다',async()=>{
  const labels=a=>[...a.node('ahead').innerHTML.matchAll(/data-smp-go="([^"]+)" aria-pressed="(\w+)">(.)<small>([^<]+)</g)].map(m=>m.slice(1).join(' '));
  const a=app(new Map(),evening());a.show();assert.equal(a.node('ahead').hidden,true,'평소에는 나오지 않는다');
  const ahead=['2026-12-29','2026-12-30','2026-12-31','2027-01-01'];
  a.calls[0].resolve({...payload('2026-12-28'),ahead:ahead.slice(0,2)});await settle();assert.equal(a.node('ahead').hidden,true,'내일·모레는 원래 단추로 본다');
  a.click(a.nodes.find(n=>n.dataset.smpOffset==='1'));a.calls[1].resolve({...payload('2026-12-29'),ahead});await settle();
  assert.equal(a.node('ahead').hidden,false);assert.deepEqual(labels(a),['2026-12-31 false 목 12/31','2027-01-01 false 금 1/1'].map(t=>t.replace('1/1','01/01')));
  const go=new Element('button',{'data-smp-go':'2027-01-01'});a.nodes.push(go);a.click(go);
  assert.equal(a.calls.length,3);assert.match(a.calls[2].url,/date=2027-01-01$/);assert.equal(a.node('date').value,'2027-01-01');assert.equal(a.pressed(),'');
  assert.deepEqual(labels(a),['2026-12-31 false 목 12/31','2027-01-01 true 금 01/01']);
  a.calls[2].resolve({...payload('2027-01-01'),ahead});await settle();assert.match(a.node('status').textContent,/^2027-01-01 공식 단가 24시간/);
  a.later(125);assert.deepEqual(a.days(),['12/29','12/30','12/31']);assert.deepEqual(labels(a),['2027-01-01 true 금 01/01'],'12/31은 이제 모레 단추로 본다');
  a.date('2026-12-29');a.calls[3].resolve(payload('2026-12-29'));await settle();assert.deepEqual(labels(a),['2027-01-01 false 금 01/01'],'옛 서버가 알려 주지 않아도 그대로 둔다');
});
test('그래프는 0원·음수·큰 단가에서도 막대가 칸을 벗어나지 않고, 감발 시간과 원가를 같은 눈금에 놓는다',async()=>{
  for(const prices of [reference,Array(24).fill(0),Array.from({length:24},(_,h)=>h===12?-30:h*4),Array.from({length:24},(_,h)=>h===3?1200.5:80),Array(24).fill(53.98)]){
    const a=app();a.show();a.calls[0].resolve(payload(D,prices));await settle();const html=a.node('chart').innerHTML;
    assert.equal((html.match(/<div class="smp-column[ "]/g)||[]).length,24);
    const spots=[...html.matchAll(/(bottom|height|left|width):(-?[\d.]+)%/g)].map(m=>Number(m[2]));assert.ok(spots.length>50);assert.ok(spots.every(n=>n>=0&&n<=100.001),String(spots.filter(n=>n<0||n>100.001)));
    for(const [,bottom,height] of html.matchAll(/<i style="bottom:([\d.]+)%;height:([\d.]+)%"/g))assert.ok(Number(bottom)+Number(height)<=100.02);
    const ticks=(html.match(/<hr /g)||[]).length;assert.ok(ticks>=2&&ticks<=8,String(ticks));assert.doesNotMatch(html,/NaN|undefined|Infinity/);
  }
  const a=app();a.show();a.calls[0].resolve(payload(D));await settle();
  assert.match(a.node('chart').innerHTML,/감발 11:30~13:39/);assert.match(a.node('chart').innerHTML,/<strong>0\.00원\/kWh<\/strong>12:00~13:00 · 원가보다 -46\.98/);
});
