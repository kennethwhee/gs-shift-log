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
function app(storage = new Map()) {
  const panel=new Element(),modal=new Element(),calls=[],nodes=[],observers=[];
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
  class FixedDate extends Date {constructor(...args){super(...(args.length?args:['2026-12-01T03:00:00Z']));}static now(){return Date.parse('2026-12-01T03:00:00Z');}}
  const host={document:{readyState:'complete',getElementById:id=>id==='efficiencySmpDispatchView'?panel:id==='efficiencyTeamModal'?modal:null},
    GSSmpDispatchModel:M,Date:FixedDate,AbortController,DOMException,setTimeout,clearTimeout,
    localStorage:{getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value)},
    MutationObserver:class {constructor(fn){observers.push(fn);}observe(){}},
    fetch:(url,options)=>new Promise(resolve=>calls.push({url,options,resolve:(value,status=200)=>resolve({ok:status<400,json:async()=>value})}))};
  vm.runInNewContext(source,host);
  const node=name=>panel.querySelector('[data-smp-'+name+']');
  const show=()=>{open=true;panel.hidden=false;host.GSSmpDispatch.selectView('smp-dispatch');};
  const hide=()=>{open=false;for(const fn of observers)fn();};
  return {panel,modal,host,calls,node,nodes,storage,show,hide,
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
  assert.match(a.node('status').textContent,/24시간 SMP 응답/);
  assert.equal(a.node('summary').innerHTML,'');assert.equal(a.node('chart').innerHTML,'');
  a.click(a.node('refresh'));a.calls[2].resolve({ok:false,message:'공식 자료 조회 실패'},502);await settle();
  assert.equal(a.node('status').textContent,'공식 자료 조회 실패');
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
