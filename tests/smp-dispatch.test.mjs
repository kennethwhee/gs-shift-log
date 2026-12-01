import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { parseKpxPage, parseEpsisDay, onRequestGet, validDate } from '../functions/api/smp-hourly.js';
const require = createRequire(import.meta.url);
const M = require('../efficiency/smp-dispatch-model.js');
const read = path => fs.readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const D = '2026-12-01';
const approx = (actual, expected, tolerance = 0.0001) => assert.ok(Math.abs(actual - expected) < tolerance, `${actual} != ${expected}`);
const epsisDayText=read('tests/fixtures/smp-epsis-day-20261201.txt');
const epsisEmptyText=read('tests/fixtures/smp-epsis-empty.txt');

function page(date, columns) {
  const heads = columns.map((_,index) => M.shiftDate(date,index-columns.length+1));
  const cell = value => `<td>${value === null ? '-' : value}</td>`;
  const prices = columns.map(values => values || Array(24).fill(0));
  return `<input type="date" value="${date}" name="issue_date"><table><caption class="hidden">육지 SMP</caption><thead><tr><th>구분</th>${heads.map(d=>`<th>${Number(d.slice(5,7))}.${d.slice(8)}<br/>(화)</th>`).join('')}</tr></thead><tbody>${Array.from({length:24},(_,h)=>`<tr>${cell((h+1)+'h')}${prices.map(day=>cell(day[h])).join('')}</tr>`).join('')}${['최대','최소','가중평균'].map((label,i)=>`<tr>${cell(label)}${prices.map(day=>cell(day.every(v=>v===null) ? null : i===0 ? Math.max(...day.filter(v=>v!==null)) : i===1 ? Math.min(...day.filter(v=>v!==null)) : day.filter(v=>v!==null).reduce((a,b)=>a+b,0)/day.filter(v=>v!==null).length)).join('')}</tr>`).join('')}</tbody></table>`;
}
function independentGain(plan, prices, parameters) {
  const delta = parameters.fullOutput * (1-parameters.loadPercent/100);
  let gain = 0;
  for (let minute = plan.downStart; minute < plan.upEnd; minute++) {
    const midpoint = minute + 0.5;
    const fraction = midpoint < plan.downEnd ? (midpoint-plan.downStart)/parameters.downMinutes :
      midpoint < plan.upStart ? 1 : (plan.upEnd-midpoint)/parameters.upMinutes;
    gain += delta * fraction * (parameters.cost-prices[Math.floor(minute/60)]) * 1000/60;
  }
  return gain;
}

test('reference workbook v4: published zero SMP and both ramp times reconcile to saved result', () => {
  const prices = [104.38,98.21,97.44,96.45,97.32,103.19,109.31,112.26,113.46,107.97,78.59,77.71,0,71.40,77.71,78.23,99.88,112.66,119.18,119.17,115.73,115.03,115.63,115.04];
  const result = M.calculate(prices, M.DEFAULTS), plan = result.blocks[0].selected;
  assert.equal(result.belowCostHours, 1);
  assert.deepEqual([plan.downStart,plan.downEnd,plan.upStart,plan.upEnd], [690,740,759,819]);
  approx(result.savings, 2120504.91); // Sheet3(25년 설 개정)!W19
  approx(plan.transitionLoss,1072255.89); // W21
  approx(result.savings, independentGain(plan,prices,M.DEFAULTS));
  approx(result.reducedOutput,101.94);
});
test('an uneconomic short price drop retains normal operation', () => {
  const prices = Array(24).fill(100); prices[12] = 49.99;
  const result = M.calculate(prices,{...M.DEFAULTS,cost:50});
  assert.equal(result.belowCostHours,1);
  assert.equal(result.savings,0); assert.equal(result.blocks[0].selected,null);
  assert.ok(result.blocks[0].best.savings < 0);
});
test('equal cost is normal and a day with no low hours has zero savings', () => {
  const result=M.calculate(Array(24).fill(50),{...M.DEFAULTS,cost:50});
  assert.equal(result.belowCostHours,0); assert.equal(result.blocks.length,0); assert.equal(result.savings,0);
});
test('full-day low prices respect both midnight boundaries and conserve ramp energy', () => {
  const result=M.calculate(Array(24).fill(0),M.DEFAULTS), plan=result.blocks[0].selected;
  assert.equal(plan.downStart,0); assert.equal(plan.upEnd,1440);
  approx(result.reducedEnergy,result.deltaMW*(24-(50+60)/120));
  approx(result.savings,result.reducedEnergy*M.DEFAULTS.cost*1000);
});
test('multiple price runs use disjoint schedules and reconcile to independent minute integration', () => {
  const prices=Array(24).fill(51); for(const h of [4,5,7,8,11,18,19,20]) prices[h]=h===7 ? 0 : 10;
  const p={...M.DEFAULTS,cost:50,downMinutes:120,upMinutes:120};
  const result=M.calculate(prices,p), plans=result.blocks.map(b=>b.selected).filter(Boolean);
  assert.ok(plans.length > 1);
  for(let i=1;i<plans.length;i++) assert.ok(plans[i-1].upEnd<=plans[i].downStart);
  approx(result.savings,plans.reduce((s,plan)=>s+independentGain(plan,prices,p),0));
  for(const plan of plans) assert.ok(plan.downStart>=0 && plan.downEnd<=plan.upStart && plan.upEnd<=1440);
});
test('blank inputs and incomplete prices are never coerced to zero', () => {
  for(const value of ['',null,undefined,' ',true,NaN,Infinity]) assert.throws(()=>M.calculate(Array(24).fill(10),{...M.DEFAULTS,cost:value}));
  for(const value of [null,'',NaN]) { const prices=Array(24).fill(10);prices[4]=value;assert.throws(()=>M.calculate(prices,M.DEFAULTS)); }
  assert.throws(()=>M.calculate(Array(23).fill(10),M.DEFAULTS));
  for(const p of [{loadPercent:100},{loadPercent:0},{fullOutput:0},{cost:-1},{downMinutes:0},{upMinutes:2.5},{downMinutes:121}]) assert.throws(()=>M.calculate(Array(24).fill(10),{...M.DEFAULTS,...p}));
});
test('valid zero cost and negative public prices remain numeric', () => {
  const result=M.calculate(Array(24).fill(-10),{...M.DEFAULTS,cost:0});
  assert.ok(result.savings>0);
  assert.equal(M.numeric(0),0); assert.equal(M.clock(1440),'24:00');
});
test('date helpers reject overflow and handle leap days and year rollover', () => {
  for(const date of ['2026-02-29','2026-13-01','2026-12-32','','2026-1-1']) assert.equal(validDate(date),false);
  assert.equal(validDate('2028-02-29'),true);
  assert.equal(M.shiftDate('2026-12-31',1),'2027-01-01');
});
test('KPX parser keeps 24 hourly zero/nonzero prices and original weighted average', () => {
  const prices=Array(24).fill(100);prices[12]=0;
  const html=page(D,[prices]).replace('95.83333333333333','96.5');
  const [day]=parseKpxPage(html,D,D);
  assert.equal(day.state,'available');assert.equal(day.hourly[12],0);assert.equal(day.weightedAverage,96.5);
});
test('KPX future placeholder columns are unpublished, including year boundaries', () => {
  const days=parseKpxPage(page('2027-01-02',[Array(24).fill(100),Array(24).fill(100),null,null]),'2027-01-02','2026-12-31');
  assert.deepEqual(days.map(d=>d.targetDate),['2026-12-30','2026-12-31','2027-01-01','2027-01-02']);
  assert.deepEqual(days.map(d=>d.state),['available','available','unpublished','unpublished']);
  assert.ok(days[2].hourly.every(v=>v===null));assert.equal(days[3].minimum,null);
  assert.equal(parseKpxPage(page(D,[null]),D,D)[0].state,'unpublished');
  assert.equal(parseKpxPage(page('2026-11-30',[null]),'2026-11-30',D)[0].state,'available');
});
test('missing numeric data is partial, empty data is unpublished, malformed tables fail closed', () => {
  const prices=Array(24).fill(100);prices[3]=null;
  const html=page(D,[prices]);
  assert.equal(parseKpxPage(html,D,D)[0].state,'partial');
  assert.equal(parseKpxPage(page(D,[Array(24).fill(null)]),D,D)[0].state,'unpublished');
  for(const changed of [html.replace('4h','3h'),html.replace('12.01','12.02'),html.replace('value="'+D+'"','value="2026-11-30"'),html.replace('<td>24h</td>','<td>25h</td>'),html.replace('육지 SMP','제주 SMP'),page(D,[Array(24).fill(100)]).replace('<td>최대</td><td>100</td>','<td>최대</td><td>101</td>')]) assert.throws(()=>parseKpxPage(changed,D,D));
});
test('hourly endpoint validates dates before fetching and labels an observed source date', async () => {
  const original=globalThis.fetch;let calls=0;
  try {
    globalThis.fetch=async url=>{calls++;assert.match(String(url),/issue_date=2026-12-01$/);return new Response(page(D,[Array(24).fill(100)]));};
    for(const date of ['bad','2026-02-30','2099-01-01']) {
      const response=await onRequestGet({request:new Request('https://local/api/smp-hourly?date='+date)});assert.equal(response.status,400);
    }
    assert.equal(calls,0);
    const response=await onRequestGet({request:new Request('https://local/api/smp-hourly?date='+D)});
    const payload=await response.json();assert.equal(response.status,200);assert.equal(payload.region,'land');assert.equal(payload.item.sourceDate,D);assert.equal(payload.item.hourly.length,24);
  } finally { globalThis.fetch=original; }
});
test('upstream HTTP and date mismatches return uncached failure without a stale item', async () => {
  const original=globalThis.fetch;
  try {
    for(const fetcher of [async()=>new Response('unavailable',{status:503}),async()=>new Response(page('2026-11-30',[Array(24).fill(100)]))]) {
      globalThis.fetch=fetcher;
      const response=await onRequestGet({request:new Request('https://local/api/smp-hourly?date='+D)});
      assert.equal(response.status,502);assert.match(response.headers.get('cache-control'),/no-store/);
      const payload=await response.json();assert.equal(payload.ok,false);assert.equal(payload.item,undefined);
    }
  } finally { globalThis.fetch=original; }
});
test('the actual desktop and mobile routing activate SMP and leave existing views independently selectable', () => {
  for(const [htmlPath,runtimePath] of [['index.html','script.js'],['mobile-app/index.html','mobile-app/mobile-runtime-v14.js']]) {
    const html=read(htmlPath),runtime=read(runtimePath);
    assert.equal((html.match(/id="efficiencySmpDispatchTab"/g)||[]).length,1);
    assert.equal((html.match(/id="efficiencySmpDispatchView"/g)||[]).length,1);
    for(const asset of ['smp-dispatch.css','smp-dispatch-model.js','smp-dispatch.js']) assert.equal(html.split('/efficiency/'+asset+'?').length-1,1);
    const items=['limestone','solid-fuel','smp-dispatch','arm-roll'];
    const node=view=>({dataset:{efficiencyTab:view,efficiencyView:view},attributes:{},classList:{toggle(){}},setAttribute(k,v){this.attributes[k]=v;}});
    const tabs=items.map(node),views=items.map(node),notified=[];
    const context={getEfficiencyTeamElements:()=>({tabs,views}),document:{getElementById:()=>node('empty')},window:{matchMedia:()=>({matches:false}),GSSmpDispatch:{selectView:v=>notified.push(v)}}};
    const start=runtime.indexOf('function switchEfficiencyTeamView('),end=runtime.indexOf('function openEfficiencyTeamModal(',start);
    vm.runInNewContext(runtime.slice(start,end),context);
    for(const item of ['smp-dispatch','limestone','arm-roll','solid-fuel']) {
      context.switchEfficiencyTeamView(item);
      assert.deepEqual(views.filter(v=>!v.hidden).map(v=>v.dataset.efficiencyView),[item]);
      assert.equal(notified.at(-1),item);
    }
  }
});

test('the observed EPSIS response provides the exact requested 24-hour day and weighted summary',()=>{
  const day=parseEpsisDay(epsisDayText,D,D);
  assert.equal(day.sourceDate,D);assert.equal(day.state,'available');assert.equal(day.hourly.length,24);
  assert.equal(day.hourly[0],105.17);assert.equal(day.hourly[12],90.33);assert.equal(day.hourly[23],121.9);
  assert.equal(day.maximum,184.31);assert.equal(day.minimum,90.33);assert.equal(day.weightedAverage,143.35);
});
test('EPSIS empty results have no fabricated source date or zero prices',()=>{
  const day=parseEpsisDay(epsisEmptyText,'2026-12-03',D);
  assert.equal(day.sourceDate,null);assert.equal(day.state,'unpublished');assert.equal(day.availableHours,0);assert.ok(day.hourly.every(v=>v===null));
  for(const text of [epsisDayText.replace('2026/12/01','2026/12/02'),epsisDayText+'\nc1 = textFormmat("1", count);','<html>Login</html>',epsisDayText.replace('c24 = textFormmat','missing24 = textFormmat')]) assert.throws(()=>parseEpsisDay(text,D,D));
});
test('a complete EPSIS result uses the existing session+POST contract without calling the homepage',async()=>{
  const original=globalThis.fetch,calls=[];
  try {
    globalThis.fetch=async(url,options)=>{
      calls.push({url:String(url),options});
      if(calls.length===1)return new Response('EPSIS page',{headers:{'set-cookie':'JSESSIONID=fixture; Path=/; HttpOnly'}});
      return new Response(epsisDayText);
    };
    const response=await onRequestGet({request:new Request('https://local/api/smp-hourly?date='+D)});
    const payload=await response.json();assert.equal(response.status,200);assert.equal(payload.sourceKind,'epsis');assert.equal(payload.item.hourly.length,24);assert.equal(calls.length,2);
    assert.equal(calls[1].options.method,'POST');assert.equal(calls[1].options.headers.Cookie,'JSESSIONID=fixture');
    assert.equal(new URLSearchParams(calls[1].options.body).get('beginDate'),'20261201');assert.equal(new URLSearchParams(calls[1].options.body).get('selKind'),'land');
  } finally {globalThis.fetch=original;}
});
test('EPSIS absence checks the homepage, and homepage failure does not fabricate publication',async()=>{
  const original=globalThis.fetch;
  try {
    for(const homepageOk of [true,false]) {
      globalThis.fetch=async(url,options)=>String(url).includes('selectEkmaSmpShdChart')?new Response('EPSIS page'):
        options.method==='POST'?new Response(epsisEmptyText):homepageOk?new Response(page('2026-12-03',[Array(24).fill(100)])):new Response('unavailable',{status:503});
      const r=await onRequestGet({request:new Request('https://local/api/smp-hourly?date=2026-12-03')});
      const p=await r.json();assert.equal(r.status,200);assert.equal(p.sourceKind,homepageOk?'kpx':'epsis');assert.equal(p.item.state,homepageOk?'available':'unpublished');
      if(!homepageOk){assert.equal(p.item.sourceDate,null);assert.match(p.message,/EPSIS/);assert.ok(p.item.hourly.every(v=>v===null));}
    }
  } finally {globalThis.fetch=original;}
});
