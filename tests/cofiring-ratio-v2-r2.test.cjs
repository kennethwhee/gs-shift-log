const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const ui=fs.readFileSync('maintenance/cofiring-period-ui-v5.js','utf8');
// COFIRING_ALLOCATION_RATIO_V1 (2026-12-18): shares moved from this browser's storage to the server, per date.
test('shares restore from and persist to the server per date',()=>{for(const x of ['RATIO_PREF_KEY','loadRatioPrefs','saveRatioPrefs'])assert.ok(!ui.includes(x),x);for(const x of ['ratios?.select(p.targetDate)','ratios?.load({force})','ratios.save({organic,manure})'])assert.ok(ui.includes(x),x)});
test('manure requires edit before apply',()=>{assert.match(ui,/!usageEditSnapshot\)\{setStatus\(container,'먼저 사용량 수정 버튼/);assert.match(ui,/data-cfv-ratio-manure-apply/);assert.match(ui,/manual\.save\(values\)/)});
test('organic ratio used for inventory calculation',()=>assert.match(ui,/unit1Percent:ratio/));
