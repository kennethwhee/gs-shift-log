'use strict';
// COFIRING_BIO_OVER_CONFIRM_V1 (사용자 12-21 03:40 '361.4톤으로 맞추고 싶은데 — 변경하시겠습니까? 예/아니오'):
// 혼소 조정 > 직접 수정 표에서 Bio를 실제 합계보다 많게 고치면 예/아니오 창. 아니오 = 입력 되돌림, 예 = 열량 보정 후 표시와 함께 저장.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {createRequire}=require('node:module');
const fixturePath=path.join(__dirname,'morning-meeting-cofiring-bidirectional-v2.test.cjs');
const fixtureSource=fs.readFileSync(fixturePath,'utf8');
const boundary=fixtureSource.indexOf("\ntest('morning context uses unadjusted original");
assert.ok(boundary>0,'The reviewed browser fixture must precede its registered tests');
const fixtureModule={exports:{}};
vm.runInNewContext(fixtureSource.slice(0,boundary)+'\nmodule.exports={browser,tick,Event,Element};',{
  require:createRequire(fixturePath),module:fixtureModule,__dirname,console,Headers,URL,URLSearchParams,AbortController,setImmediate
},{filename:fixturePath});
const {browser,tick,Event}=fixtureModule.exports;
const normal=value=>JSON.parse(JSON.stringify(value));
const near=(actual,expected,tolerance=0.000001)=>assert.ok(Number.isFinite(actual)&&Math.abs(actual-expected)<=tolerance,`${actual} should equal ${expected}`);
const select=(b,key)=>b.modal().querySelector('[data-cfv56-'+key+']');
const field=(b,unit,key)=>b.modal().querySelectorAll('[data-cfv56-table-field]').find(input=>input.dataset.cfv56TableUnit===unit&&input.dataset.cfv56TableField===key);
function type(b,unit,key,value){const input=field(b,unit,key);input.value=String(value);input.dispatchEvent(new Event('input',{target:input}));return input;}
function change(input){input.dispatchEvent(new Event('change',{target:input}));}
function enter(input){input.dispatchEvent(new Event('keydown',{target:input,key:'Enter'}));}
async function opened(){const b=browser();await b.shared.morning.open();return b;}
async function apply(b){select(b,'preview-final').click();select(b,'apply').click();await tick();return b.posts.at(-1)?.body.adjustment;}
const heatCoal=(b,unit,bio)=>b.raw.units[unit].coal.quantity-(bio-b.raw.units[unit].bio.quantity)*b.settings[unit].bio.calorific/b.settings[unit].coal.calorific;

test('the over-confirm card exists, starts hidden and asks Yes/No like the zero-Bio card',async()=>{
  const b=await opened();
  const card=select(b,'over-confirm');
  assert.ok(card);assert.equal(card.hidden,true);
  assert.ok(select(b,'over-no'));assert.ok(select(b,'over-yes'));
  const html=b.adjust.modalHtml();
  assert.match(html,/data-cfv56-over-confirm hidden>/);
  assert.match(html,/<h4 id="[^"]+-bio-over-title">Bio 사용량 확인<\/h4>/);
  assert.match(html,/<button type="button" data-cfv56-over-no>아니오<\/button><button type="button" class="is-primary" data-cfv56-over-yes>예<\/button>/);
});

test('Enter on a Bio above the measured total asks first; 아니오 restores the input and saves nothing',async()=>{
  const b=await opened(),original=normal(b.raw);select(b,'edit').click();
  const input=type(b,'unit1','bio',440);enter(input);
  const card=select(b,'over-confirm');
  assert.equal(card.hidden,false,'the Yes/No card opens instead of the red error');
  assert.equal(select(b,'over-confirm-message').textContent,'최종 Bio 합계 796.21\u00a0t가 실제 Bio 사용량 합계 791.62\u00a0t보다 4.59\u00a0t 많습니다. 변경하시겠습니까?','numbers keep their unit on the same line');
  assert.match(select(b,'over-confirm-note').textContent,/^1호기 Bio 435\.41 → 440\.00 t · Coal 540\.53 → \d{3}\.\d{2} t\n예를 누르면 실측보다 많은 조정값으로 계산합니다\. 아니오는 입력을 되돌립니다\.$/);
  change(input);assert.equal(card.hidden,false,'the blur change while the card is open does not commit or reopen');
  select(b,'over-no').click();
  assert.equal(card.hidden,true);
  assert.equal(Number(field(b,'unit1','bio').value),435.41);
  assert.equal(select(b,'msg').textContent,'Bio 수정을 취소했습니다. 실제 Bio 사용량 이하로 유지합니다.');
  assert.equal(select(b,'final-edit').hidden,false,'editing stays open');
  assert.equal(b.posts.length,0);assert.deepEqual(normal(b.raw),original);
});

test('예 keeps the higher Bio, compensates Coal by heat and saves a marked manual table that replays',async()=>{
  const b=await opened();select(b,'edit').click();
  enter(type(b,'unit1','bio',440));select(b,'over-yes').click();
  assert.equal(select(b,'over-confirm').hidden,true);
  assert.equal(Number(field(b,'unit1','bio').value),440);
  near(Number(field(b,'unit1','coal').value),Math.round(heatCoal(b,'unit1',440)*100)/100,1e-9);
  assert.equal(select(b,'msg').textContent,'실제 Bio 사용량보다 4.59 t 많게 수정했습니다. [조정값 적용]을 누르면 저장합니다.');
  select(b,'preview-final').click();
  assert.equal(select(b,'final-edit').hidden,true);assert.equal(select(b,'apply').disabled,false);
  assert.match(select(b,'result-note').textContent,/실제 Bio 사용량보다 4\.59 t 많게 조정한 값입니다\.$/);
  select(b,'apply').click();await tick();
  const saved=b.posts.at(-1).body.adjustment;
  assert.equal(saved.mode,'manual_table');assert.equal(saved.bioIncreaseConfirmed,true);
  assert.equal(saved.finalBioUnit1,440);near(saved.finalCoalUnit1,heatCoal(b,'unit1',440));
  assert.equal(saved.finalBioUnit2,b.raw.units.unit2.bio.quantity);assert.equal(saved.finalCoalUnit2,b.raw.units.unit2.coal.quantity);
  const replay=b.adjust.resolveAdjustment(b.raw,b.settings,saved);
  assert.equal(replay.ok,true,replay.message);assert.equal(replay.result.units.unit1.bio.quantity,440);
});

test('the preview button asks too and goes on to the preview after 예; Escape on the card means 아니오',async()=>{
  const b=await opened();select(b,'edit').click();
  type(b,'unit2','bio',360);select(b,'preview-final').click();
  assert.equal(select(b,'over-confirm').hidden,false);assert.equal(b.posts.length,0);
  select(b,'over-yes').click();
  assert.equal(select(b,'final-edit').hidden,true,'continues to the preview');assert.equal(select(b,'apply').disabled,false);
  assert.match(select(b,'result-note').textContent,/실제 Bio 사용량보다 3\.79 t 많게 조정한 값입니다\.$/);

  const c=await opened();select(c,'edit').click();enter(type(c,'unit1','bio',450));
  assert.equal(select(c,'over-confirm').hidden,false);
  c.modal().dispatchEvent(new Event('keydown',{key:'Escape'}));
  assert.equal(select(c,'over-confirm').hidden,true);assert.equal(Number(field(c,'unit1','bio').value),435.41);
  assert.equal(select(c,'final-edit').hidden,false,'Escape closes only the card, not the adjustment window');
  assert.equal(c.posts.length,0);
});

test('a confirmed draft keeps Coal edits and lower Bio without asking, but asks again when Bio rises further',async()=>{
  const b=await opened();select(b,'edit').click();
  enter(type(b,'unit1','bio',440));select(b,'over-yes').click();
  enter(type(b,'unit1','coal',500));assert.equal(select(b,'over-confirm').hidden,true);
  enter(type(b,'unit1','bio',438));assert.equal(select(b,'over-confirm').hidden,true);
  assert.equal(Number(field(b,'unit1','coal').value),Math.round((500+2*b.settings.unit1.bio.calorific/b.settings.unit1.coal.calorific)*100)/100);
  enter(type(b,'unit2','bio',360));assert.equal(select(b,'over-confirm').hidden,false,'raising the total further needs a new Yes');
  select(b,'over-no').click();assert.equal(Number(field(b,'unit2','bio').value),356.21);
  const saved=await apply(b);
  assert.equal(saved.mode,'manual_table');assert.equal(saved.bioIncreaseConfirmed,true);assert.equal(saved.finalBioUnit1,438);
  assert.equal(saved.finalBioUnit2,b.raw.units.unit2.bio.quantity);
});

test('lowering back to the measured total drops the mark, and edits within the measured total never ask',async()=>{
  const b=await opened();select(b,'edit').click();
  enter(type(b,'unit1','bio',440));select(b,'over-yes').click();
  enter(type(b,'unit1','bio',430));assert.equal(select(b,'over-confirm').hidden,true);
  const saved=await apply(b);
  assert.equal(Object.hasOwn(saved,'bioIncreaseConfirmed'),false);assert.equal(saved.finalBioUnit1,430);

  const c=await opened();select(c,'edit').click();
  enter(type(c,'unit1','bio',430));enter(type(c,'unit2','bio',360));
  assert.equal(select(c,'over-confirm').hidden,true,'moving Bio between units within the measured total never asks');
  const moved=await apply(c);assert.equal(moved.mode,'manual_final');assert.equal(Object.hasOwn(moved,'bioIncreaseConfirmed'),false);
});

test('reopening a saved confirmed adjustment replays it without asking and shows the note',async()=>{
  const b=await opened();select(b,'edit').click();
  enter(type(b,'unit1','bio',440));select(b,'over-yes').click();
  const first=normal(await apply(b));assert.equal(first.bioIncreaseConfirmed,true);
  await b.shared.morning.open();
  assert.equal(select(b,'apply').disabled,false,'the saved adjustment is shown as the current result');
  assert.match(select(b,'result-note').textContent,/실제 Bio 사용량보다 4\.59 t 많게 조정한 값입니다\.$/);
  select(b,'edit').click();enter(type(b,'unit2','coal',600));
  assert.equal(select(b,'over-confirm').hidden,true);
  const second=await apply(b);assert.equal(second.bioIncreaseConfirmed,true);assert.equal(second.finalBioUnit1,440);assert.equal(second.finalCoalUnit2,600);
});

// COFIRING_TABLE_DIRECT_APPLY_V1 (사용자 12-21 04:33 '조정이 막혀있어'): 수치 수정 중에도 [조정값 적용] — 확정(필요하면 예/아니오) 후 바로 저장
test('typing a Bio above the measured total says what to press next, and apply stays usable while editing',async()=>{
  const b=await opened();select(b,'edit').click();
  assert.equal(select(b,'apply').disabled,false);
  assert.equal(select(b,'footer-hint').textContent,'바로 적용하거나 미리보기로 확인하세요.');
  type(b,'unit1','bio',440);
  assert.equal(select(b,'msg').textContent,'실제 Bio 사용량보다 4.59 t 많습니다. [조정값 적용]이나 [수정값 미리보기]를 누르면 변경할지 묻습니다.');
  assert.equal(select(b,'msg').dataset.bad,'0');
  type(b,'unit1','bio',430);
  assert.equal(select(b,'msg').textContent,'입력한 항목에 맞춰 관련 수치가 함께 계산됩니다. 미리보기로 확인하거나 바로 적용하세요.');
  assert.equal(b.posts.length,0,'typing never saves');
});

test('[조정값 적용] while editing asks first for a higher Bio total; 예 saves the marked table at once',async()=>{
  const b=await opened();select(b,'edit').click();
  type(b,'unit1','bio',440);select(b,'apply').click();
  assert.equal(select(b,'over-confirm').hidden,false);assert.equal(b.posts.length,0);
  select(b,'over-yes').click();await tick();
  assert.equal(b.posts.length,1);
  const saved=b.posts[0].body.adjustment;
  assert.equal(saved.mode,'manual_table');assert.equal(saved.bioIncreaseConfirmed,true);assert.equal(saved.finalBioUnit1,440);
  near(saved.finalCoalUnit1,heatCoal(b,'unit1',440));
  assert.equal(b.modal().hidden,true,'the window closes after saving like a preview apply');

  const c=await opened();select(c,'edit').click();type(c,'unit1','bio',440);select(c,'apply').click();
  select(c,'over-no').click();await tick();
  assert.equal(c.posts.length,0);assert.equal(select(c,'final-edit').hidden,false);assert.equal(Number(field(c,'unit1','bio').value),435.41);
});

test('[조정값 적용] while editing saves a normal table edit directly and keeps invalid input open without saving',async()=>{
  const b=await opened();select(b,'edit').click();
  type(b,'unit1','coal',700.123456);select(b,'apply').click();await tick();
  assert.equal(b.posts.length,1);const saved=b.posts[0].body.adjustment;
  assert.equal(saved.mode,'manual_table');assert.equal(saved.finalCoalUnit1,700.123456);assert.equal(Object.hasOwn(saved,'bioIncreaseConfirmed'),false);

  const c=await opened();select(c,'edit').click();
  type(c,'unit1','bio',430);type(c,'unit2','bio',360);select(c,'apply').click();await tick();
  assert.equal(c.posts[0].body.adjustment.mode,'manual_final','moving Bio within the measured total keeps the Bio-only contract');

  const d=await opened();select(d,'edit').click();
  type(d,'unit1','coal','');select(d,'apply').click();await tick();
  assert.equal(d.posts.length,0);assert.equal(select(d,'final-edit').hidden,false);assert.equal(select(d,'msg').dataset.bad,'1');
});

test('leaving the cell (change) does not open the card, so the next [조정값 적용] click asks and then saves after 예',async()=>{
  const b=await opened();select(b,'edit').click();
  const input=type(b,'unit1','bio',440);change(input);
  assert.equal(select(b,'over-confirm').hidden,true,'blur keeps the input pending instead of opening the card');
  assert.match(select(b,'msg').textContent,/4\.59 t 많습니다\. \[조정값 적용\]이나 \[수정값 미리보기\]를 누르면 변경할지 묻습니다\.$/);
  assert.equal(Number(field(b,'unit1','bio').value),440);
  select(b,'apply').click();assert.equal(select(b,'over-confirm').hidden,false);
  select(b,'over-yes').click();await tick();
  assert.equal(b.posts.length,1);assert.equal(b.posts[0].body.adjustment.bioIncreaseConfirmed,true);

  const c=await opened();select(c,'edit').click();change(type(c,'unit2','bio',360));
  select(c,'preview-final').click();assert.equal(select(c,'over-confirm').hidden,false);
  select(c,'over-yes').click();
  assert.equal(select(c,'final-edit').hidden,true,'continues to the preview after 예');assert.equal(c.posts.length,0);
});
