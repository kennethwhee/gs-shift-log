import core from '../../maintenance/cofiring-core.js';
import contract from '../../maintenance/cofiring-live-contract.js';
import adjustment from '../../maintenance/cofiring-period-adjustment-v56.js';
import inventoryCorrection from '../../maintenance/cofiring-inventory-correction.js';

const UNITS = ['unit1', 'unit2'];
const FUELS = ['coal', 'bio', 'organic', 'manure'];
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const finite = value => typeof value === 'number' && Number.isFinite(value);
const fail = message => { throw new Error(message); };
function correctionIdentities(entries){
  if(!Array.isArray(entries)||entries.length>6)return null;
  const seen=new Set(),result=[];
  for(const entry of entries){
    if(!object(entry)||!inventoryCorrection.definitions.some(def=>def.key===entry.silo)||inventoryCorrection.localMinute(entry.boundaryLocal)===null||!Number.isSafeInteger(entry.revision)||entry.revision<1)return null;
    const key=inventoryCorrection.boundaryKey(entry.silo,entry.boundaryLocal);if(seen.has(key))return null;
    seen.add(key);result.push([key,entry.revision]);
  }
  return result.sort((a,b)=>a[0].localeCompare(b[0]));
}

export function validDate(value) {
  if (typeof value !== 'string' || !/^20\d{2}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

// Read-only projection for morning-meeting cards. Inventory must belong to the
// same closed accounting day; a current or unrelated source is never a fallback.
export function readClosedOrganicInventory(snapshot, targetDate, sourceRequestId, inventory = snapshot?.organicInventory) {
  try {
    if (!object(snapshot) || snapshot.schemaVersion !== 1 || !validDate(targetDate) ||
        snapshot.targetDate !== targetDate || !sourceRequestId || snapshot.sourceRequestId !== sourceRequestId) return null;
    const day = core.dailyRange(targetDate);
    const spec = core.periodRange(day.start.slice(0, 16), day.end.slice(0, 16), 'minute', 1);
    if (Date.now() < Date.parse(day.queryEnd) ||
        ['startLocal', 'endLocal', 'stepUnit', 'stepValue'].some(key => snapshot.period?.[key] !== spec[key])) return null;
    if(snapshot.inventoryCorrectionVersion===1){
      if(snapshot.manual?.inputMode==='manual'||!snapshot.organicCorrectionSource||!snapshot.correctedOrganicInventory)return null;
      const corrected=inventoryCorrection.usage(snapshot.organicCorrectionSource,snapshot.manual?.receipts?.organic,spec,snapshot.organicCorrections);
      if(!corrected.ok||corrected.provisional||!corrected.corrections.length||corrected.basis!=='operator-corrected-inventory-balance-v1'||
        JSON.stringify(corrected.inventory)!==JSON.stringify(snapshot.correctedOrganicInventory)||
        snapshot.organicUsage?.basis!==corrected.basis||['startTotal','endTotal','receipt','usage'].some(key=>!finite(snapshot.organicUsage?.[key])||Math.abs(snapshot.organicUsage[key]-corrected[key])>0.000001))return null;
      return corrected.inventory;
    }
    const canonical = contract.validateOrganicInventory(inventory, contract.period(spec, Number.MAX_SAFE_INTEGER));
    if (!canonical) return null;
    if (snapshot.manual?.inputMode !== 'manual') {
      const usage = snapshot.organicUsage;
      if (usage?.ok !== true || usage.basis !== 'dataparc-inventory-balance-v1' ||
          !finite(usage.startTotal) || !finite(usage.endTotal) ||
          Math.abs(usage.startTotal - canonical.start.total) > 0.001 ||
          Math.abs(usage.endTotal - canonical.end.total) > 0.001) return null;
    }
    return canonical;
  } catch {
    return null;
  }
}

export function validateClosedSnapshot(body, source, now = Date.now(), canonicalCorrections = [], canonicalAllocation = null) {
  const snapshot = body.snapshot;
  if (!object(snapshot) || snapshot.schemaVersion !== 1 || snapshot.targetDate !== body.targetDate ||
      snapshot.sourceRequestId !== body.sourceRequestId || !validDate(body.targetDate)) {
    fail('마감 날짜·조회 ID·스냅샷 형식을 확인해 주세요.');
  }
  const day = core.dailyRange(body.targetDate);
  if (now < Date.parse(day.queryEnd)) fail('다음 날 00:01 이후의 완료된 일별 자료만 마감할 수 있습니다.');
  const spec = core.periodRange(day.start.slice(0, 16), day.end.slice(0, 16), 'minute', 1);
  for (const key of ['startLocal', 'endLocal', 'stepUnit', 'stepValue']) {
    if (snapshot.period?.[key] !== spec[key]) fail('하루 전체 조회가 완료된 일별 결과만 마감할 수 있습니다.');
  }
  let saved;
  try {
    saved = contract.periodResult(JSON.parse(source.result_json), body.sourceRequestId, spec);
  } catch {
    fail('서버에 저장된 DataPARC 결과의 기간·원본 검증을 통과하지 못했습니다. 다시 조회해 주세요.');
  }

  const settings = {}, manual = { receipts: {} }, calorifics = {}, coefficients = {};
  for (const unit of UNITS) {
    settings[unit] = {}; manual[unit] = {}; calorifics[unit] = {}; coefficients[unit] = {};
    for (const fuel of [...FUELS, ...(snapshot.settings?.[unit]?.forest ? ['forest'] : [])]) {
      const entry = snapshot.settings?.[unit]?.[fuel];
      if (!object(entry) || !finite(entry.calorific) || entry.calorific <= 0 || entry.calorific > 50000 ||
          !finite(entry.coefficient) || entry.coefficient <= 0 || entry.coefficient > 100) {
        fail('마감 계산에 사용한 발열량·보정계수가 올바르지 않습니다.');
      }
      settings[unit][fuel] = { calorific: entry.calorific, coefficient: entry.coefficient };
      calorifics[unit][fuel] = entry.calorific; coefficients[unit][fuel] = entry.coefficient;
    }
    for (const fuel of ['organic', 'manure','forest']) {
      const value = fuel==='forest' ? snapshot.manual?.[unit]?.forest ?? 0 : snapshot.manual?.[unit]?.[fuel];
      if (value !== null && (!finite(value) || value < 0 || value > 1000000)) {
        fail('마감 계산에 사용한 유기성·축분 수량이 올바르지 않습니다.');
      }
      manual[unit][fuel] = value;
    }
  }
  for (const fuel of ['organic', 'manure']) {
    const value = snapshot.manual?.receipts?.[fuel] ?? null;
    if (value !== null && (!finite(value) || value < 0 || value > 1000000)) fail('마감 입고량이 올바르지 않습니다.');
    manual.receipts[fuel] = value;
  }
  const inputMode=snapshot.manual?.inputMode;
  if(inputMode!==undefined&&!['auto','manual'].includes(inputMode))fail('사용량 입력 방식을 확인해 주세요.');
  if(inputMode==='manual')manual.inputMode='manual';
  // COFIRING_CLOSED_ORGANIC_RATIO_V1: the screen's unit-1 organic share travels with
  // the snapshot. Snapshots without it keep the established default split.
  // COFIRING_ALLOCATION_RATIO_V1: a new close uses the server's saved (or inherited)
  // share for the day; stored snapshots are re-checked with their own share.
  let organicUnit1Percent,organicShareDate;
  if(inputMode!=='manual'&&snapshot.organicAllocation!==undefined&&snapshot.organicAllocation!==null){
    const value=object(snapshot.organicAllocation)?snapshot.organicAllocation.unit1Percent:NaN;
    if(!finite(value)||value<0||value>100)fail('유기성 1호기 배분비를 확인해 주세요.');
    organicUnit1Percent=value;
  }
  if(inputMode!=='manual'&&canonicalAllocation){
    const server=canonicalAllocation.organic;
    if(!finite(server)||server<0||server>100)fail('서버의 유기성 배분비를 확인하지 못했습니다.');
    if(organicUnit1Percent!==undefined&&Math.abs(organicUnit1Percent-server)>0.000001){
      fail(`유기성 배분비가 서버 저장값(${server}:${Math.round((100-server)*100)/100})과 다릅니다. 화면을 새로고침한 뒤 다시 계산해 주세요.`);
    }
    organicUnit1Percent=server;organicShareDate=canonicalAllocation.effectiveDate||null;
  }
  const inventoryReference={...saved.report.reference,organicInventoryReady:saved.report.organicInventoryReady,
    organicInventory:saved.report.organicInventory??null,organicInventorySamples:saved.report.organicInventorySamples};
  const organicUsage=inputMode==='manual'
    ?core.organicManualUsage(manual,spec)
    :inventoryCorrection.usage(inventoryReference,manual.receipts.organic,spec,canonicalCorrections,
      organicUnit1Percent===undefined?{}:{unit1Percent:organicUnit1Percent});
  if(!organicUsage.ok)fail(organicUsage.message+' 마감하지 않았습니다.');
  if(organicUsage.provisional===true)fail('추정 재고로 계산한 임시 결과는 마감할 수 없습니다. 확인값과 근거를 저장해 주세요.');
  const usedCorrections=organicUsage.corrections||[],shownCorrections=correctionIdentities(snapshot.organicCorrections??[]);
  if(shownCorrections===null||JSON.stringify(shownCorrections)!==JSON.stringify(correctionIdentities(usedCorrections)))fail('재고 보완 이력이 계산 후 변경되었습니다. 최신 값을 다시 불러와 계산해 주세요.');
  const correctionSnapshot=usedCorrections.length?{inventoryCorrectionVersion:1,organicCorrections:usedCorrections,
    correctedOrganicInventory:organicUsage.inventory,organicCorrectionSource:{startLocal:spec.startLocal,endLocal:spec.endLocal,
      organicInventoryReady:saved.report.organicInventoryReady===true,organicInventory:saved.report.organicInventory??null,
      organicInventorySamples:saved.report.organicInventorySamples}}:{};
  for(const unit of UNITS){
    if(!finite(manual[unit].organic)||Math.abs(manual[unit].organic-organicUsage.allocation[unit])>0.000001){
      fail('유기성 사용량이 서버의 시작재고 + 입고량 - 종료재고 계산값과 다릅니다. 다시 계산해 주세요.');
    }
  }
  // Blank manure retains the established zero policy. Organic quantities have
  // already been validated against the selected automatic or manual basis.
  const manualInput = fuel => ({ start: spec.start, end: spec.end,
    unit1: manual.unit1[fuel] ?? 0, unit2: manual.unit2[fuel] ?? 0 });
  let result = core.analyzePeriodSummary(saved.report.reference, {
    startLocal: spec.startLocal, endLocal: spec.endLocal, calorifics, coefficients,
    forest: manualInput('forest'), organic: manualInput('organic'), manure: manualInput('manure')
  });
  if (!UNITS.every(unit => result.units[unit].coal.complete && result.units[unit].bio.complete)) {
    fail('석탄·바이오 원본 경계값을 확정하지 못해 마감하지 않았습니다.');
  }
  const originalResult = result;
  const shown = snapshot.result;
  if (!object(shown)) fail('계산 결과가 없습니다. 다시 계산한 뒤 마감해 주세요.');
  if (shown.adjustment?.applied === true) {
    const meta = shown.adjustment;
    let adjusted;
    if (meta.mode === 'manual_transfer' && [1, 2].includes(meta.fromUnit) && finite(meta.bioTransferTons) && meta.bioTransferTons > 0) {
      const final1 = shown.units?.unit1?.bio?.quantity, final2 = shown.units?.unit2?.bio?.quantity;
      const before1 = result.units.unit1.bio.quantity, before2 = result.units.unit2.bio.quantity;
      const moved = meta.fromUnit === 1 ? before1 - final1 : before2 - final2;
      // The existing adjustment metadata rounds transferred tons to 3 decimals;
      // the actual final quantities retain 6. Preserve those actual quantities.
      if (!finite(final1) || !finite(final2) || moved <= 0 ||
          Math.abs(final1 + final2 - before1 - before2) > 0.000002 ||
          Math.abs(moved - meta.bioTransferTons) > 0.000501) fail('호기 간 Bio 이동량이 계산 결과와 다릅니다.');
      adjusted = adjustment.adjustFinal(result, settings, final1, final2,
        { mode: 'manual_transfer', fromUnit: meta.fromUnit, bioTransferTons: moved });
    } else if (meta.mode === 'max_auto' && finite(meta.maxBioTpd) && meta.maxBioTpd > 0 && meta.maxBioTpd <= 2000) {
      adjusted = adjustment.replayAutoMax(result, settings, meta.maxBioTpd,
        shown.units?.unit1?.bio?.quantity, shown.units?.unit2?.bio?.quantity);
    } else if (meta.mode === 'manual_table') {
      // COFIRING_BIO_OVER_CONFIRM_V1: 예를 눌러 실제 Bio보다 많게 한 수치 수정만 그 표시로 허용
      adjusted = adjustment.adjustTable(result, settings, {
        finalCoalUnit1: shown.units?.unit1?.coal?.quantity,
        finalCoalUnit2: shown.units?.unit2?.coal?.quantity,
        finalBioUnit1: shown.units?.unit1?.bio?.quantity,
        finalBioUnit2: shown.units?.unit2?.bio?.quantity
      }, { allowBioIncrease: meta.bioIncreaseConfirmed === true });
    } else if (meta.mode === 'manual_final') {
      adjusted = adjustment.adjustFinal(result, settings, shown.units?.unit1?.bio?.quantity,
        shown.units?.unit2?.bio?.quantity, { mode: 'manual_final' });
    }
    if (!adjusted?.ok) fail(adjusted?.message || '혼소 조정값을 확인하지 못했습니다. 다시 계산해 주세요.');
    result = adjusted.result;
  }

  const same = (actual, expected) => expected === null ? actual === null :
    finite(actual) && finite(expected) && Math.abs(actual - expected) <= 0.000001 + Number.EPSILON * Math.max(1, Math.abs(expected)) * 16;
  for (const key of ['startLocal', 'endLocal', 'stepUnit', 'stepValue']) {
    if (shown.period?.[key] !== spec[key]) fail('표시된 계산 결과와 마감 기간이 다릅니다. 다시 계산해 주세요.');
  }
  for (const unit of UNITS) {
    for (const fuel of FUELS) {
      if (!same(shown.units?.[unit]?.[fuel]?.quantity, result.units[unit][fuel].quantity)) {
        fail('표시된 연료 사용량과 서버 재계산값이 다릅니다. 입력값을 확인하고 다시 계산해 주세요.');
      }
    }
    for (const fuel of [...FUELS, 'total']) {
      if (!same(shown.units?.[unit]?.heats?.[fuel], result.units[unit].heats[fuel])) {
        fail('표시된 열량과 서버 재계산값이 다릅니다. 다시 계산해 주세요.');
      }
    }
    for (const key of ['bio', 'organic', 'total']) {
      if (!same(shown.units?.[unit]?.ratios?.[key], result.units[unit].ratios[key])) {
        fail('표시된 혼소율과 서버 재계산값이 다릅니다. 다시 계산해 주세요.');
      }
    }
    for (const key of ['bio', 'organic', 'manure', 'organicGroup', 'total']) {
      if (!same(shown.units?.[unit]?.fuelRatios?.[key], result.units[unit].fuelRatios[key])) {
        fail('표시된 혼소율과 서버 재계산값이 다릅니다. 다시 계산해 주세요.');
      }
    }
  }
  for (const fuel of [...FUELS, 'total']) {
    if (!same(shown.combined?.heats?.[fuel], result.combined.heats[fuel])) fail('종합 열량을 다시 계산해 주세요.');
  }
  for (const key of ['bio', 'organic', 'manure', 'organicGroup', 'total']) {
    if (!same(shown.combined?.fuelRatios?.[key], result.combined.fuelRatios[key])) {
      fail('종합 혼소율과 서버 재계산값이 다릅니다. 다시 계산해 주세요.');
    }
  }
  // Summaries, heats, counters, warnings and capture metadata are server-derived.
  // Client-provided summary fields are never used as stored calculation results.
  const summary = core.summaryFromResult(result);
  return { summary, snapshot: {
    schemaVersion: 1, validationVersion: 6, saveId: crypto.randomUUID(),
    targetDate: body.targetDate, period: spec, sourceRequestId: body.sourceRequestId,
    settings, manual, organicUsage, organicInventory: saved.report.reference.organicInventory ?? null,
    ...(organicUnit1Percent===undefined?{}:{organicAllocation:{unit1Percent:organicUnit1Percent,...(organicShareDate===undefined?{}:{effectiveDate:organicShareDate})}}),
    ...correctionSnapshot,
    manualBlankPolicy: inputMode==='manual'?'organic-explicit-manure-blank-zero':'organic-inventory-required-manure-blank-zero',
    ...(shown.adjustment?.applied===true?{originalResult}:{}), result, summary, capturedAt: new Date(now).toISOString()
  } };
}
