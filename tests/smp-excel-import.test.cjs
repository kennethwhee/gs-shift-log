'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const E=require('../efficiency/smp-excel-import.js');
const date='2026-12-01',name='계통한계가격_20261201_육지.xlsx';
function workbook(){
  const sheet={};for(let h=1;h<=24;h++){sheet['A'+(h+4)]={v:String(h).padStart(2,'0')+'시'};sheet['B'+(h+4)]={v:h===13?0:100+h};}
  sheet.A29={v:'최대'};sheet.B29={v:124};sheet.A30={v:'최소'};sheet.B30={v:0};
  return {Sheets:{계통한계가격:sheet}};
}
test('matches the macro input filename, sheet and exact A5:B28 order, retaining valid zero',()=>{
  const p=E.parseWorkbook(workbook(),name,date,date);
  assert.equal(p.sourceKind,'excel');assert.equal(p.sourceRange,'계통한계가격!A5:B28');assert.equal(p.item.hourly.length,24);
  assert.equal(p.item.hourly[0],101);assert.equal(p.item.hourly[12],0);assert.equal(p.item.hourly[23],124);
  assert.equal(p.item.minimum,0);assert.equal(p.item.maximum,124);assert.equal(p.item.weightedAverage,null);assert.equal(p.item.state,'available');
  assert.equal(E.fileNameForDate(date),name);assert.equal(E.fileDate('계통한계가격_20261201_육지 (2).xlsx'),date);assert.equal(E.fileDate(name.normalize('NFD')),date);
});
test('does not synthesize a weighted average and accepts a source-provided weighted value',()=>{
  const b=workbook(),s=b.Sheets.계통한계가격;s.A31={v:'가중 평균'};s.B31={v:115.5};
  assert.equal(E.parseWorkbook(b,name,date,date).item.weightedAverage,115.5);
  s.B31.v=999;assert.throws(()=>E.parseWorkbook(b,name,date,date),/가중평균/);
});
test('rejects a wrong date, calculator workbook, missing sheet, missing price and duplicate hour',()=>{
  for(const file of ['SMP 계산.xlsm','계통한계가격_20260230_육지.xlsx','계통한계가격_20261202_육지.xlsx'])assert.throws(()=>E.parseWorkbook(workbook(),file,date,date));
  assert.throws(()=>E.parseWorkbook({Sheets:{}},name,date,date),/시트/);
  for(const value of [null,'',true,Infinity,NaN]){const b=workbook();b.Sheets.계통한계가격.B7.v=value;assert.throws(()=>E.parseWorkbook(b,name,date,date),/SMP/);}
  const b=workbook();b.Sheets.계통한계가격.A6.v='01시';assert.throws(()=>E.parseWorkbook(b,name,date,date),/시간 순서/);
});
test('future all-zero files remain pending and historical all-zero prices remain real zeros',()=>{
  const b=workbook(),s=b.Sheets.계통한계가격;for(let h=1;h<=24;h++)s['B'+(h+4)].v=0;s.B29.v=0;
  const pending=E.parseWorkbook(b,name,date,date);assert.equal(pending.item.state,'unpublished');assert.ok(pending.item.hourly.every(v=>v===null));
  assert.equal(E.parseWorkbook(b,name,date,'2026-12-02').item.state,'available');
});
test('the same normal workbook summary cannot conceal mismatched hourly prices',()=>{
  const b=workbook();b.Sheets.계통한계가격.B29.v=125;assert.throws(()=>E.parseWorkbook(b,name,date,date),/최대/);
});
test('folder lookup checks only the requested filename, or its known child folder',async()=>{
  const file={name};let children=0;
  const direct={getFileHandle:async n=>{assert.equal(n,name);return{getFile:async()=>file};},getDirectoryHandle:async()=>{children++;}};
  assert.equal(await E.findFile(direct,date),file);assert.equal(children,0);
  const parent={getFileHandle:async()=>{throw Object.assign(new Error(),{name:'NotFoundError'});},getDirectoryHandle:async n=>{assert.equal(n,'계통한계가격');return direct;}};
  assert.equal(await E.findFile(parent,date),file);
  await assert.rejects(E.findFile({getFileHandle:parent.getFileHandle,getDirectoryHandle:parent.getFileHandle},date),/파일/);
  await assert.rejects(E.findFile({getFileHandle:async()=>{throw Object.assign(new Error('permission'),{name:'NotAllowedError'});}},date),/permission/);
});
test('a local read does not upload or fetch and limits parsed sheets and rows',async()=>{
  let calls=0;
  const host={XLSX:{read:(buffer,options)=>{calls++;assert.equal(options.sheets,'계통한계가격');assert.equal(options.sheetRows,36);assert.equal(options.cellFormula,false);return workbook();}},fetch:()=>{throw Error('Network must not be used');}};
  const file={name,size:1024,arrayBuffer:async()=>new ArrayBuffer(8)};
  const p=await E.readFile(file,date,host);assert.equal(p.item.state,'available');assert.equal(calls,1);
  await assert.rejects(E.readFile({...file,size:11*1024*1024},date,host),/10MB/);assert.equal(calls,1);
});
