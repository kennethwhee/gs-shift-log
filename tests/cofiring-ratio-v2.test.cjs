const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const core=require('../maintenance/cofiring-core.js');
const spec={startLocal:'2026-09-20T00:00',endLocal:'2026-09-21T00:00'};
const side=n=>({organicDaySilo:n,organicStorageSiloA:0,organicStorageSiloB:0,total:n});
const ref={...spec,organicInventoryReady:true,organicInventory:{basis:'dataparc_period_boundary',schemaVersion:1,...spec,start:side(100),end:side(20)}};
test('default 50:50 and 70:30 preserve total',()=>{for(const [ratio,a,b] of [[undefined,50,50],[70,70,30],[0,0,100],[100,100,0]]){const o=core.organicInventoryUsage(ref,20,spec,ratio===undefined?{}:{unit1Percent:ratio});assert.equal(o.ok,true);assert.equal(o.allocation.unit1,a);assert.equal(o.allocation.unit2,b);assert.equal(o.allocation.total,100);}});
test('invalid ratio rejected',()=>{for(const ratio of [-1,101,NaN])assert.equal(core.organicInventoryUsage(ref,20,spec,{unit1Percent:ratio}).ok,false);});
test('UI has both controls, manure opt-in, and ratio validation',()=>{const s=fs.readFileSync('maintenance/cofiring-period-ui-v5.js','utf8');for(const v of ['data-cfv-ratio="organic"','data-cfv-ratio="manure"','data-cfv-ratio-manure-apply','unit1Percent:ratio','ratioPercent(\'organic\')'])assert.ok(s.includes(v),v);});
