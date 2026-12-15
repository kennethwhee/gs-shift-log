(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CofiringCore = factory();
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MINUTE = 60000;
  const UNIT_IDS = ['unit1', 'unit2'];
  const FUELS = ['coal', 'bio', 'organic', 'manure'];
  const REQUIRED_SERIES = Object.freeze(UNIT_IDS.flatMap(function (unit, index) {
    return ['A-1', 'A-2', 'B-1', 'B-2'].map(function (feeder) {
      const queryTag = 'GSPOGE.ABB_DCS.BLR' + (index + 1) + ' COAL FEEDER ' + feeder + ' REFERENSE';
      return Object.freeze({ id: unit + 'Coal' + feeder.replace('-', ''), unit: unit, fuel: 'coal', queryTag: queryTag, tag: queryTag + '/PLOT' });
    }).concat([Object.freeze({ id: unit + 'Bio', unit: unit, fuel: 'bio', queryTag: 'GSPOGE.ABB_DCS.BLR' + (index + 1) + ' BIO SRF REFERENCE', tag: 'GSPOGE.ABB_DCS.BLR' + (index + 1) + ' BIO SRF REFERENCE/PLOT' })]);
  }));

  function instant(value) {
    if (typeof value !== 'string') throw new Error('시작·끝 시각을 시간대가 포함된 날짜로 지정해 주세요.');
    const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):00(Z|[+-]\d{2}:\d{2})$/.exec(value);
    if (!m) throw new Error('시각은 초가 00인 분 단위이며 시간대가 있어야 합니다.');
    const year = Number(m[1]), month = Number(m[2]), day = Number(m[3]), hour = Number(m[4]), minute = Number(m[5]);
    const wall = new Date(Date.UTC(year, month - 1, day, hour, minute));
    if (year < 2000 || month < 1 || month > 12 || day < 1 || hour > 23 || minute > 59 || wall.getUTCFullYear() !== year || wall.getUTCMonth() !== month - 1 || wall.getUTCDate() !== day) {
      throw new Error('유효한 날짜와 시각을 지정해 주세요.');
    }
    const zone = m[6];
    let offset = 0;
    if (zone !== 'Z') {
      const oh = Number(zone.slice(1, 3)), om = Number(zone.slice(4, 6));
      if (oh > 14 || om > 59 || (oh === 14 && om !== 0)) throw new Error('시간대가 올바르지 않습니다.');
      offset = (oh * 60 + om) * (zone[0] === '-' ? -1 : 1);
    }
    return wall.getTime() - offset * MINUTE;
  }

  function validateRange(start, end) {
    const startMs = instant(start), endMs = instant(end);
    const durationMinutes = (endMs - startMs) / MINUTE;
    if (!Number.isInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > 1440) {
      throw new Error('조회 기간은 1분 이상, 24시간 이내로 지정해 주세요.');
    }
    return { start: start, end: end, startMs: startMs, endMs: endMs, durationMinutes: durationMinutes, durationHours: durationMinutes / 60, boundaryCount: durationMinutes + 1 };
  }

  // Calendar dates and wall-clock times are always Asia/Seoul, regardless of browser timezone.
  // DataPARC's one-minute, Start-based buckets exclude queryEnd. Padding once to 00:01
  // exposes the next midnight boundary; it does not make the accounting day 24h 1m.
  function dailyRange(targetDate) {
    if (typeof targetDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) throw new Error('계산일을 YYYY-MM-DD 형식의 날짜 하나로 선택해 주세요.');
    const start = targetDate + 'T00:00:00+09:00';
    const startMs = instant(start);
    const nextDate = new Date(startMs + (24 * 60 + 9 * 60) * MINUTE).toISOString().slice(0, 10);
    const end = nextDate + 'T00:00:00+09:00';
    const range = validateRange(start, end);
    return Object.assign(range, { mode: 'daily', targetDate: targetDate, timeZone: 'Asia/Seoul',
      queryStart: start, queryEnd: nextDate + 'T00:01:00+09:00', queryDurationMinutes: 1441, stepSeconds: 60 });
  }

  function validateDailySource(reference) {
    const source = validateSource(reference);
    const date = new Date(source.range.startMs + 9 * 60 * MINUTE).toISOString().slice(0, 10);
    const day = dailyRange(date);
    if (source.range.startMs !== day.startMs || source.range.endMs !== day.endMs) {
      throw new Error('하루 전체 자료만 열 수 있습니다. 해당일 00:00부터 다음 날 00:00 경계값까지 필요합니다. 5분 연결 시험은 일별 계산 자료가 아닙니다.');
    }
    if ((reference.targetDate != null && reference.targetDate !== day.targetDate) ||
        (reference.queryStart != null && instant(reference.queryStart) !== day.startMs) ||
        (reference.queryEnd != null && instant(reference.queryEnd) !== instant(day.queryEnd))) {
      throw new Error('자료의 계산일 또는 DataPARC 조회 범위가 일별 기준과 다릅니다. 다음 날 00:01까지 한 번만 확장해야 합니다.');
    }
    return day;
  }

  function analyzeDay(reference, options) {
    options = options || {};
    const sourceDay = validateDailySource(reference);
    const day = dailyRange(options.targetDate || sourceDay.targetDate);
    if ((options.start != null && instant(options.start) !== day.startMs) ||
        (options.end != null && instant(options.end) !== day.endMs)) {
      throw new Error('혼소율은 하루 단위로만 계산합니다. 조회 종료 00:01은 계산 종료에 더하지 않습니다.');
    }
    if (day.targetDate !== sourceDay.targetDate) {
      throw new Error('선택일 ' + day.targetDate + '의 자료가 없습니다. 현재 자료는 ' + sourceDay.targetDate + ' 하루입니다. 선택일의 하루 조회 결과를 열어 주세요.');
    }
    const result = analyze(reference, Object.assign({}, options, { start: day.start, end: day.end }));
    result.period = day;
    return result;
  }

  function qualityGood(value) {
    if (typeof value !== 'string') return false;
    const parts = value.trim().toLowerCase().split(',').map(function (part) { return part.trim(); });
    return (parts.length === 1 && parts[0] === 'good') || (parts.length === 2 && ((parts[0] === 'raw' && parts[1] === 'good') || (parts[0] === 'good' && parts[1] === 'raw')));
  }

  function validateSource(reference) {
    if (!reference || !Array.isArray(reference.timestamps) || !Array.isArray(reference.series)) throw new Error('분별 원본 데이터 형식이 올바르지 않습니다.');
    const range = validateRange(reference.start, reference.end);
    if (reference.stepSeconds !== 60 || reference.timestamps.length !== range.boundaryCount) throw new Error('원본 시각 개수가 1분 간격의 시작·끝 경계 개수와 다릅니다.');
    reference.timestamps.forEach(function (timestamp, index) {
      if (instant(timestamp) !== range.startMs + index * MINUTE) throw new Error('원본 시각에 누락·중복·역순 또는 잘못된 간격이 있습니다.');
    });
    const entries = new Map();
    reference.series.forEach(function (series) {
      if (!series || typeof series.id !== 'string' || entries.has(series.id)) throw new Error('중복되거나 잘못된 연료 TAG가 있습니다.');
      entries.set(series.id, series);
    });
    return { range: range, entries: entries };
  }

  function positiveSetting(config, defaults, unit, fuel, title) {
    const group = config && config[unit];
    const fallback = defaults && defaults[unit];
    let value;
    if (group && Object.prototype.hasOwnProperty.call(group, fuel)) value = group[fuel];
    else if (fallback && Object.prototype.hasOwnProperty.call(fallback, fuel)) value = fallback[fuel];
    // Older saved/reference data predates the separate manure row.
    // Until an explicit manure setting is supplied, inherit the organic assumption.
    else if (fuel === 'manure' && group && Object.prototype.hasOwnProperty.call(group, 'organic')) value = group.organic;
    else if (fuel === 'manure' && fallback && Object.prototype.hasOwnProperty.call(fallback, 'organic')) value = fallback.organic;
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) throw new Error(unit + ' ' + fuel + ' ' + title + '은 0보다 큰 숫자여야 합니다.');
    return value;
  }

  function inspectCounter(definition, series, firstIndex, lastIndex, expectedSourceCount, requireQuality) {
    const count = lastIndex - firstIndex + 1;
    const issues = [];
    if (!series) return { id: definition.id, tag: definition.tag, quantity: null, referenceQuantity: null, complete: false, missingSamples: count, observedSamples: 0, qualityVerified: false, issues: ['missing_tag'] };
    if (series.tag !== definition.tag || series.queryTag !== definition.queryTag || series.unit !== definition.unit || series.fuel !== definition.fuel || series.unitOfMeasure !== 'ton') {
      return { id: definition.id, tag: definition.tag, quantity: null, referenceQuantity: null, complete: false, missingSamples: count, observedSamples: 0, qualityVerified: false, issues: ['tag_identity_mismatch'] };
    }
    if (!Array.isArray(series.values) || series.values.length !== expectedSourceCount) {
      return { id: definition.id, tag: definition.tag, quantity: null, referenceQuantity: null, complete: false, missingSamples: count, observedSamples: 0, qualityVerified: false, issues: ['sample_count_mismatch'] };
    }
    let missingSamples = 0, observedSamples = 0, minimum = Infinity, maximum = -Infinity, previous = null;
    let badNumber = false, negative = false, reset = false, badQuality = false;
    const hasQualities = Array.isArray(series.qualities) && series.qualities.length === expectedSourceCount;
    for (let i = firstIndex; i <= lastIndex; i += 1) {
      const value = series.values[i];
      if (hasQualities && !qualityGood(series.qualities[i])) badQuality = true;
      if (value == null) { missingSamples += 1; continue; }
      if (typeof value !== 'number' || !Number.isFinite(value)) { badNumber = true; missingSamples += 1; continue; }
      observedSamples += 1;
      if (value < 0) negative = true;
      if (previous !== null && value < previous) reset = true;
      previous = value;
      minimum = Math.min(minimum, value);
      maximum = Math.max(maximum, value);
    }
    if (missingSamples) issues.push('missing_samples');
    if (badNumber) issues.push('invalid_number');
    if (negative) issues.push('negative_counter');
    if (reset) issues.push('counter_reset');
    if (badQuality) issues.push('bad_quality');
    if (requireQuality && !hasQualities) issues.push('quality_not_recorded');
    const referenceQuantity = observedSamples >= 2 && !badNumber && !negative && !reset ? maximum - minimum : null;
    const complete = issues.length === 0 && referenceQuantity !== null;
    return { id: definition.id, tag: definition.tag, quantity: complete ? referenceQuantity : null, referenceQuantity: referenceQuantity, complete: complete, missingSamples: missingSamples, observedSamples: observedSamples, qualityVerified: hasQualities && !badQuality && missingSamples === 0, issues: issues };
  }

  function sumKnown(values) {
    return values.every(function (value) { return typeof value === 'number' && Number.isFinite(value); }) ? values.reduce(function (sum, value) { return sum + value; }, 0) : null;
  }

  function aggregateFuel(counters, coefficient, durationHours) {
    const measuredQuantity = sumKnown(counters.map(function (item) { return item.quantity; }));
    const referenceMeasuredQuantity = sumKnown(counters.map(function (item) { return item.referenceQuantity; }));
    const quantity = measuredQuantity === null ? null : measuredQuantity * coefficient;
    return {
      quantity: quantity,
      measuredQuantity: measuredQuantity,
      referenceMeasuredQuantity: referenceMeasuredQuantity,
      referenceQuantity: referenceMeasuredQuantity === null ? null : referenceMeasuredQuantity * coefficient,
      averageTonPerHour: quantity === null ? null : quantity / durationHours,
      complete: counters.every(function (item) { return item.complete; }),
      missingSamples: counters.reduce(function (sum, item) { return sum + item.missingSamples; }, 0),
      issues: Array.from(new Set(counters.flatMap(function (item) { return item.issues; }))),
      coefficient: coefficient,
      counters: counters
    };
  }

  // Canonical DataPARC inventory only. Missing source data never authorizes reuse
  // of saved manual quantities, and a confirmed zero remains a real zero.
  function organicInventoryUsage(reference, receipt, selected, options={}) {
    const fail=(code,message)=>({ok:false,code,message,usage:null,allocation:null});
    const inventory=reference && reference.organicInventory;
    if(!inventory || reference.organicInventoryReady===false) return fail('ORGANIC_INVENTORY_MISSING','유기성 재고 자료 미수신 · 재조회가 필요합니다.');
    const spec=selected || reference;
    if(inventory.basis!=='dataparc_period_boundary' || inventory.schemaVersion!==1 ||
       !spec || inventory.startLocal!==spec.startLocal || inventory.endLocal!==spec.endLocal ||
       reference.startLocal!==spec.startLocal || reference.endLocal!==spec.endLocal) {
      return fail('ORGANIC_PERIOD_MISMATCH','유기성 재고와 선택한 조회 기간이 다릅니다.');
    }
    const numeric=value=>typeof value==='number' && Number.isFinite(value) && value>=0;
    const keys=['organicDaySilo','organicStorageSiloA','organicStorageSiloB'];
    for(const side of [inventory.start,inventory.end]) {
      if(!side || !numeric(side.total) || keys.some(key=>!numeric(side[key])) ||
         Math.abs(keys.reduce((sum,key)=>sum+side[key],0)-side.total)>0.001) {
        return fail('ORGANIC_INVENTORY_INVALID','유기성 Day·Storage A·B 재고값을 확인해 주세요.');
      }
    }
    if(!numeric(receipt)) return fail('ORGANIC_RECEIPT_MISSING','선택 기간의 유기성 입고량 확인이 필요합니다.');
    const startTotal=inventory.start.total,endTotal=inventory.end.total,raw=startTotal+receipt-endTotal;
    // Live partial-day display may show a provisional zero while unloading and
    // inventory timestamps differ. The original balance remains available and
    // closed-day callers retain the strict default until their data is resolved.
    const provisionalZero=options?.allowProvisionalZero===true && raw<0;
    if(raw < -0.05 && !provisionalZero) return {...fail('ORGANIC_BALANCE_NEGATIVE','시작재고 + 입고량보다 종료재고가 큽니다. 원본 값을 확인해 주세요.'),startTotal,endTotal,receipt,rawUsage:raw};
    const usage=Math.max(0,raw);
    const ratio=options?.unit1Percent===undefined?50:Number(options.unit1Percent);
    if(!Number.isFinite(ratio)||ratio<0||ratio>100)return fail('ORGANIC_RATIO_INVALID','1호기 배분비는 0~100%여야 합니다.');
    const one=Math.round(usage*ratio/100*10000)/10000;
    const two=Math.round((usage-one)*10000)/10000;
    return {ok:true,basis:'dataparc-inventory-balance-v1',startLocal:spec.startLocal,endLocal:spec.endLocal,
      startTotal,endTotal,receipt,rawUsage:raw,provisionalZero,usage,
      ...(provisionalZero?{code:'ORGANIC_BALANCE_NEGATIVE',message:'원본 사용량 '+raw.toFixed(2)+' t · 0.00 t 임시 표시 · 입고량·재고수지 확인 필요.'}:{}),
      allocation:{unit1:one,unit2:two,total:one+two,diff:usage-one-two,ok:true,mode:ratio===50?'equal-50-50':'ratio',unit1Percent:ratio}};
  }

  // Explicit operator input is separate from the verified automatic balance.
  function organicManualUsage(values, selected) {
    const numeric=value=>typeof value==='number' && Number.isFinite(value) && value>=0 && value<=1000000;
    const one=values?.unit1?.organic,two=values?.unit2?.organic;
    if(values?.inputMode!=='manual' || !numeric(one) || !numeric(two) ||
       !numeric(values?.receipts?.organic) || !numeric(values?.receipts?.manure)) {
      return {ok:false,code:'MANUAL_USAGE_INVALID',message:'유기성 1·2호기 사용량과 입고량을 0 이상의 숫자로 입력해 주세요. 사용하지 않은 항목은 0을 입력하세요.',usage:null,allocation:null};
    }
    const usage=Math.round((one+two)*1000000)/1000000;
    return {ok:true,basis:'operator-manual-v1',startLocal:selected?.startLocal,endLocal:selected?.endLocal,
      receipt:values.receipts.organic,usage,allocation:{unit1:one,unit2:two,total:usage,diff:0,ok:true,mode:'manual'}};
  }

  function manualFuel(input, unit, period, coefficient, fuelName) {
    const issues = [];
    let value = null;
    const label = fuelName;
    if (!input || input[unit] == null || input[unit] === '') issues.push(label + '_not_entered');
    else {
      let matchingPeriod = false;
      try { matchingPeriod = instant(input.start) === period.startMs && instant(input.end) === period.endMs; } catch (_) { /* Missing period cannot authorize reuse. */ }
      if (!matchingPeriod) issues.push('stale_' + label + '_period');
      else if (typeof input[unit] !== 'number' || !Number.isFinite(input[unit]) || input[unit] < 0) issues.push('invalid_' + label);
      else value = input[unit];
    }
    const quantity = value === null ? null : value * coefficient;
    return {
      quantity: quantity,
      enteredQuantity: value,
      measuredQuantity: value,
      referenceQuantity: quantity,
      complete: quantity !== null,
      coefficient: coefficient,
      averageTonPerHour: quantity === null ? null : quantity / period.durationHours,
      issues: issues,
      source: 'period-user-input'
    };
  }

  function implicitZeroFuel(period, coefficient) {
    return {
      quantity: 0,
      enteredQuantity: 0,
      measuredQuantity: 0,
      referenceQuantity: 0,
      complete: true,
      coefficient: coefficient,
      averageTonPerHour: 0,
      issues: [],
      source: 'legacy-implicit-zero'
    };
  }

  function organicFuel(organic, unit, period, coefficient) {
    return manualFuel(organic, unit, period, coefficient, 'organic');
  }

  function heatResult(quantities, calorifics) {
    const heats = {};
    FUELS.forEach(function (fuel) { heats[fuel] = quantities[fuel] === null ? null : quantities[fuel] * calorifics[fuel] / 1000; });
    const keys = [...FUELS];
    if (Object.hasOwn(quantities, 'forest')) {
      heats.forest = quantities.forest === 0 ? 0 : quantities.forest * calorifics.forest / 1000;
      keys.push('forest');
    }
    heats.total = sumKnown(keys.map(fuel => heats[fuel]));
    // Keep the legacy ratios keys stable. `organic` now means the organic group
    // (organic solid fuel + manure), while detailed shares are exposed separately.
    const ratios = { bio: null, organic: null, total: null };
    const fuelRatios = { bio: null, organic: null, manure: null, organicGroup: null, total: null };
    if (heats.total !== null && heats.total > 0) {
      fuelRatios.bio = heats.bio / heats.total * 100;
      fuelRatios.organic = heats.organic / heats.total * 100;
      fuelRatios.manure = heats.manure / heats.total * 100;
      fuelRatios.organicGroup = (heats.organic + heats.manure + (heats.forest || 0)) / heats.total * 100;
      fuelRatios.total = (heats.bio + heats.organic + heats.manure + (heats.forest || 0)) / heats.total * 100;
      ratios.bio = fuelRatios.bio;
      ratios.organic = fuelRatios.organicGroup;
      ratios.total = fuelRatios.total;
    }
    return { heats: heats, ratios: ratios, fuelRatios: fuelRatios };
  }

  function analyze(reference, options) {
    options = options || {};
    const source = validateSource(reference);
    const period = validateRange(options.start || reference.start, options.end || reference.end);
    if (period.startMs < source.range.startMs || period.endMs > source.range.endMs) throw new Error('선택한 기간이 첨부 원본에 저장된 기간을 벗어납니다.');
    const firstIndex = (period.startMs - source.range.startMs) / MINUTE;
    const lastIndex = (period.endMs - source.range.startMs) / MINUTE;
    const counters = REQUIRED_SERIES.map(function (definition) { return inspectCounter(definition, source.entries.get(definition.id), firstIndex, lastIndex, source.range.boundaryCount, options.requireQuality === true); });
    const units = {}, warnings = [];
    const actualCalorifics = {}, actualCoefficients = {};
    UNIT_IDS.forEach(function (unit, index) {
      const calorifics = {}, coefficients = {};
      FUELS.forEach(function (fuel) {
        calorifics[fuel] = positiveSetting(options.calorifics, reference.calorifics, unit, fuel, '발열량');
        coefficients[fuel] = positiveSetting(options.coefficients, reference.coefficients, unit, fuel, '보정계수');
      });
      actualCalorifics[unit] = calorifics;
      actualCoefficients[unit] = coefficients;
      const coal = aggregateFuel(counters.filter(function (item) { return item.id.startsWith(unit + 'Coal'); }), coefficients.coal, period.durationHours);
      const bio = aggregateFuel(counters.filter(function (item) { return item.id === unit + 'Bio'; }), coefficients.bio, period.durationHours);
      const organic = organicFuel(options.organic, unit, period, coefficients.organic);
      const hasManureInput = Object.prototype.hasOwnProperty.call(options, 'manure');
      const manure = hasManureInput ? manualFuel(options.manure, unit, period, coefficients.manure, 'manure') : implicitZeroFuel(period, coefficients.manure);
      const result = heatResult({ coal: coal.quantity, bio: bio.quantity, organic: organic.quantity, manure: manure.quantity }, calorifics);
      units[unit] = { coal: coal, bio: bio, organic: organic, manure: manure, calorifics: calorifics, heats: result.heats, ratios: result.ratios, fuelRatios: result.fuelRatios, complete: coal.complete && bio.complete && organic.complete && manure.complete, referenceOnly: true };
      if (!coal.complete) warnings.push((index + 1) + '호기 석탄: 누락 또는 비정상 데이터로 사용량을 확정하지 않았습니다.');
      if (!bio.complete) warnings.push((index + 1) + '호기 바이오: 누락 또는 비정상 데이터로 사용량을 확정하지 않았습니다.');
      if (!organic.complete) warnings.push((index + 1) + '호기 유기성 고형연료: 선택한 기간의 사용량 입력이 필요합니다.');
      if (hasManureInput && !manure.complete) warnings.push((index + 1) + '호기 축분: 선택한 기간의 사용량 입력이 필요합니다.');
      if (result.heats.total === 0) warnings.push((index + 1) + '호기: 총 투입열량이 0이므로 혼소율을 계산하지 않았습니다.');
    });
    const combinedHeats = {};
    FUELS.concat(['total']).forEach(function (fuel) { combinedHeats[fuel] = sumKnown(UNIT_IDS.map(function (unit) { return units[unit].heats[fuel]; })); });
    const combinedRatios = { bio: null, organic: null, total: null };
    const combinedFuelRatios = { bio: null, organic: null, manure: null, organicGroup: null, total: null };
    if (combinedHeats.total !== null && combinedHeats.total > 0) {
      combinedFuelRatios.bio = combinedHeats.bio / combinedHeats.total * 100;
      combinedFuelRatios.organic = combinedHeats.organic / combinedHeats.total * 100;
      combinedFuelRatios.manure = combinedHeats.manure / combinedHeats.total * 100;
      combinedFuelRatios.organicGroup = (combinedHeats.organic + combinedHeats.manure) / combinedHeats.total * 100;
      combinedFuelRatios.total = (combinedHeats.bio + combinedHeats.organic + combinedHeats.manure) / combinedHeats.total * 100;
      combinedRatios.bio = combinedFuelRatios.bio;
      combinedRatios.organic = combinedFuelRatios.organicGroup;
      combinedRatios.total = combinedFuelRatios.total;
    }
    const qualityVerified = counters.every(function (counter) { return counter.qualityVerified; });
    if (!qualityVerified) warnings.push('원본에 모든 시점의 품질 정보가 확인되지 않아 운영 저장용 결과로 판정하지 않았습니다.');
    return { period: period, units: units, combined: { heats: combinedHeats, ratios: combinedRatios, fuelRatios: combinedFuelRatios }, warnings: warnings, sourceKind: reference.source && reference.source.kind || 'reference-data', qualityVerified: qualityVerified, productionReady: false, databaseWritten: false, calorifics: actualCalorifics, coefficients: actualCoefficients };
  }


  function periodRange(startLocal, endLocal, stepUnit, stepValue) {
    const localPattern = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;
    function zoned(value, label) {
      if (typeof value !== 'string' || !localPattern.test(value)) throw new Error(label + '은 YYYY-MM-DD HH:mm 형식으로 지정해 주세요.');
      return value + ':00+09:00';
    }
    const start = zoned(startLocal, '시작일시');
    const end = zoned(endLocal, '종료일시');
    const startMs = instant(start), endMs = instant(end);
    const durationMinutes = (endMs - startMs) / MINUTE;
    if (!Number.isInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > 44640) {
      throw new Error('기간 계산은 1분 이상, 최대 31일까지 지정해 주세요.');
    }
    const unit = String(stepUnit || '').toLowerCase();
    if (!['minute','hour','day'].includes(unit)) throw new Error('계산 간격은 분/시간/일 중에서 선택해 주세요.');
    const value = Number(stepValue);
    if (!Number.isInteger(value) || value < 1 || value > 1440) throw new Error('계산 간격 값은 1 이상의 정수로 지정해 주세요.');
    const stepMinutes = unit === 'minute' ? value : unit === 'hour' ? value * 60 : value * 1440;
    if (stepMinutes > durationMinutes && durationMinutes > 1) throw new Error('계산 간격이 전체 조회 기간보다 큽니다.');
    return {
      mode: 'period', startLocal, endLocal, start, end, startMs, endMs,
      durationMinutes, durationHours: durationMinutes / 60,
      stepUnit: unit, stepValue: value, stepMinutes,
      targetDate: startLocal.slice(0,10), timeZone: 'Asia/Seoul',
      queryStart: start, queryEnd: new Date(endMs + MINUTE + 9*60*MINUTE).toISOString().slice(0,19) + '+09:00'
    };
  }

  // COFIRING_TOTALIZER_STATE_CORE_V1_BEGIN
  // State applies only after the shared validator certifies the paired read.
  // Keep the historian's actual source timestamp separate from the as-of time.
  function periodTotalizerStateCounter(definition, item, period) {
    const requested=!!item&&(item.usageBasis==='end_minus_start_totalizer_asof'||item.totalizerStateVerified===true||item.startBoundaryRead!=null||item.endBoundaryRead!=null||item.constantNoInteriorSamples===true);
    if(!requested)return null;
    const issues=[];
    const finite=function(value){return typeof value==='number'&&Number.isFinite(value);};
    const rawGood=function(value){return typeof value==='string'&&/^(?:raw\s*,\s*good|good\s*,\s*raw)$/i.test(value.trim());};
    const startValue=finite(item.startValue)?item.startValue:null,endValue=finite(item.endValue)?item.endValue:null;
    const min=finite(item.min)?item.min:null,max=finite(item.max)?item.max:null,delta=finite(item.delta)?item.delta:null;
    const usage=finite(item.usageTon)?item.usageTon:null;
    const goodSeconds=finite(item.durationGoodSeconds)?item.durationGoodSeconds:null,badSeconds=finite(item.durationBadSeconds)?item.durationBadSeconds:null;
    const expected=period&&finite(period.durationMinutes)?period.durationMinutes*60:null;
    if(!definition||item.key!==definition.id||item.unit!==definition.unit||item.fuel!==definition.fuel||item.tag!==definition.queryTag)issues.push('summary_identity_mismatch');
    if(item.totalizerStateVerified!==true||item.usageBasis!=='end_minus_start_totalizer_asof')issues.push('totalizer_state_not_validated');
    if(item.startBoundaryFallbackApplied!==false||item.endBoundaryFallbackApplied!==false||item.startBoundaryRecovered===true||item.endBoundaryRecovered===true||item.constantBioCounterBothNoDataFallbackApplied===true)issues.push('totalizer_state_fallback_conflict');
    if(startValue===null||endValue===null||usage===null)issues.push('summary_number_missing');
    if(startValue!==null&&startValue<0||endValue!==null&&endValue<0)issues.push('negative_counter');
    if(!finite(item.effectiveStartValue)||!finite(item.effectiveEndValue)||item.effectiveStartValue!==startValue||item.effectiveEndValue!==endValue)issues.push('totalizer_state_effective_mismatch');
    function validRead(side,target) {
      const read=item[side+'BoundaryRead'],value=item[side+'Value'],quality=item[side+'Quality'];
      if(!read||typeof read!=='object'||Array.isArray(read)||read.schemaVersion!==1||read.sourceFunction!=='fnAtTimeArray'||!['State','Exact'].includes(read.method)||!finite(target)||!finite(value)||value<0||read.value!==value||read.quality!==quality||!rawGood(quality))return false;
      const source=typeof read.sourceTime==='string'?Date.parse(read.sourceTime):NaN;
      const original=typeof item[side+'Time']==='string'?Date.parse(item[side+'Time']):NaN;
      const asOf=typeof read.asOfTime==='string'?Date.parse(read.asOfTime):NaN;
      return Number.isFinite(source)&&Number.isFinite(original)&&source===original&&asOf===target&&(read.method==='Exact'?source===target:source<=target);
    }
    const startValid=validRead('start',period&&period.startMs),endValid=validRead('end',period&&period.endMs);
    if(!startValid)issues.push('start_state_read_invalid');
    if(!endValid)issues.push('end_state_read_invalid');
    if(startValid&&endValid){
      const first=Date.parse(item.startBoundaryRead.sourceTime),last=Date.parse(item.endBoundaryRead.sourceTime);
      if(last<first||last===first&&startValue!==endValue)issues.push('totalizer_state_source_conflict');
      // If the end observation already existed at the start boundary, it also
      // proves that a different earlier start observation was not the latest.
      if(last<=period.startMs&&first!==last)issues.push('totalizer_state_source_conflict');
    }
    const durationValid=expected!==null&&expected>0&&goodSeconds!==null&&badSeconds!==null&&goodSeconds>=0&&badSeconds>=0&&Math.abs(goodSeconds+badSeconds-expected)<=2;
    if(!durationValid||item.durationCoverageValid!==true)issues.push('duration_coverage_invalid');
    if(item.boundaryValid!==true)issues.push('summary_boundary_invalid');
    const startRead=item.startBoundaryRead,endRead=item.endBoundaryRead;
    const constantNoInterior=item.constantNoInteriorSamples===true&&startValid&&endValid&&startRead.method==='State'&&endRead.method==='State'&&Date.parse(startRead.sourceTime)===Date.parse(endRead.sourceTime)&&startValue===endValue&&item.min===null&&item.max===null&&item.delta===null&&item.rangeSpread===null&&usage===0&&durationValid&&badSeconds===0&&Math.abs(goodSeconds-expected)<=2;
    if(item.constantNoInteriorSamples===true&&!constantNoInterior)issues.push('constant_no_interior_invalid');
    if(!constantNoInterior){
      if(min===null||max===null||delta===null)issues.push('summary_number_missing');
      if(min!==null&&min<0||max!==null&&max<0)issues.push('negative_counter');
      if(min!==null&&max!==null&&delta!==null){
        const spread=max-min;
        if(spread<-.001||Math.abs(spread-delta)>.001)issues.push('summary_delta_mismatch');
        if(item.rangeSpread!==null&&item.rangeSpread!==undefined&&(!finite(item.rangeSpread)||Math.abs(spread-item.rangeSpread)>.001))issues.push('summary_range_mismatch');
        if(startValue!==null&&min+.001<startValue||endValue!==null&&max-.001>endValue)issues.push('summary_bounds_mismatch');
      }
    }
    const derived=startValue===null||endValue===null?null:endValue-startValue;
    if(derived!==null&&(derived<-.001||usage===null||Math.abs(derived-usage)>.001))issues.push('summary_usage_mismatch');
    const complete=issues.length===0;
    const qualityGapSeconds=badSeconds===null?0:Math.max(0,badSeconds);
    return {id:definition&&definition.id||item.key,quantity:complete?Math.max(0,derived):null,referenceQuantity:complete?Math.max(0,derived):null,complete,missingSamples:complete?0:1,observedSamples:complete?2:0,qualityVerified:complete&&qualityGapSeconds<=.001,qualityGapSeconds,issues:Array.from(new Set(issues)),summary:item,startBoundaryRecovered:false,endBoundaryRecovered:false,constantCounterRecovered:false,totalizerStateCounter:complete,constantNoInteriorSamples:complete&&constantNoInterior};
  }
  // COFIRING_TOTALIZER_STATE_CORE_V1_END

  function periodSummaryCounter(definition, item, period) {
    const totalizerState=periodTotalizerStateCounter(definition,item,period);
    if(totalizerState)return totalizerState;
    // COFIRING_BIO_BOUNDARY_NODATA_CORE_V4
    // COFIRING_BIO_CONSTANT_ZERO_CORE_V1: require both canonical recovery flags
    // and exact zero/constant evidence; never reinterpret missing values as zero.
    const issues = [];
    if (!item || item.key !== definition.id || item.unit !== definition.unit || item.fuel !== definition.fuel || item.tag !== definition.queryTag) {
      return { id: definition.id, quantity: null, referenceQuantity: null, complete: false, missingSamples: 1, observedSamples: 0, qualityVerified: false, issues: ['summary_identity_mismatch'], startBoundaryRecovered: false, endBoundaryRecovered: false };
    }
    const n = function (value) { return typeof value === 'number' && Number.isFinite(value) ? value : null; };
    const noDataQuality = function(value) { return typeof value === 'string' && /\bno\s*data\b/i.test(value); };
    const startValue=n(item.startValue), endValue=n(item.endValue), min=n(item.min), max=n(item.max), delta=n(item.delta), usage=n(item.usageTon);
    const startFallbackValue=n(item.startBoundaryFallbackValue), endFallbackValue=n(item.endBoundaryFallbackValue);
    const contractStart=n(item.effectiveStartValue), contractEnd=n(item.effectiveEndValue);
    const startFallback = definition.fuel === 'bio' && item.startBoundaryFallbackApplied === true && item.startBoundaryRecovered === true && item.endBoundaryRecovered !== true && item.usageBasis === 'end_minus_period_min_start_nodata_fallback' && startValue === null && endValue !== null && startFallbackValue !== null && contractStart !== null && Math.abs(startFallbackValue-contractStart) <= 0.001 && noDataQuality(item.startQuality) && qualityGood(item.endQuality);
    const endFallback = definition.fuel === 'bio' && item.endBoundaryFallbackApplied === true && item.endBoundaryRecovered === true && item.startBoundaryRecovered !== true && item.usageBasis === 'period_max_end_nodata_fallback_minus_start_boundary' && startValue !== null && endValue === null && endFallbackValue !== null && contractEnd !== null && Math.abs(endFallbackValue-contractEnd) <= 0.001 && qualityGood(item.startQuality) && noDataQuality(item.endQuality);
    const constantNoData = function(value) { return typeof value === 'string' && ['bad,no data','no data,bad'].includes(value.toLowerCase().split(',').map(function(s){return s.trim();}).join(',')); };
    const constantFallback = definition.fuel === 'bio' && item.startBoundaryFallbackApplied === true && item.endBoundaryFallbackApplied === true && item.startBoundaryRecovered === true && item.endBoundaryRecovered === true && item.usageBasis === 'constant_bio_counter_full_good_both_nodata_fallback' && item.startValue === null && item.endValue === null && constantNoData(item.startQuality) && constantNoData(item.endQuality) && min !== null && min >= 0 && min === max && delta === 0 && usage === 0 && item.rangeSpread === 0 && startFallbackValue === min && endFallbackValue === min && contractStart === min && contractEnd === min && item.durationBadSeconds === 0 && n(item.durationGoodSeconds) !== null && item.durationGoodSeconds >= 0 && Math.abs(item.durationGoodSeconds-period.durationMinutes*60) <= 2;
    if (!constantFallback && (item.usageBasis === 'constant_bio_counter_full_good_both_nodata_fallback' || item.startBoundaryFallbackApplied === true && item.endBoundaryFallbackApplied === true || item.startBoundaryRecovered === true && item.endBoundaryRecovered === true)) issues.push('constant_counter_fallback_invalid');
    const direct = startValue !== null && endValue !== null && item.startBoundaryRecovered !== true && item.endBoundaryRecovered !== true;
    const effectiveStart = contractStart !== null ? contractStart : ((startFallback || constantFallback) ? startFallbackValue : startValue);
    const effectiveEnd = contractEnd !== null ? contractEnd : ((endFallback || constantFallback) ? endFallbackValue : endValue);
    if ([effectiveStart,effectiveEnd,min,max,delta,usage].some(function(v){return v===null;})) issues.push('summary_number_missing');
    if ([effectiveStart,effectiveEnd,min,max].some(function(v){return v!==null&&v<0;})) issues.push('negative_counter');
    if (direct && (!qualityGood(item.startQuality) || !qualityGood(item.endQuality))) issues.push('bad_quality');
    if (!direct && !startFallback && !endFallback && !constantFallback) issues.push('bad_quality');
    const startAt=Date.parse(item.startTime), endAt=Date.parse(item.endTime);
    if (!Number.isFinite(startAt) || startAt < period.startMs || startAt >= period.startMs + MINUTE) issues.push('start_time_invalid');
    if (!Number.isFinite(endAt) || endAt < period.endMs || endAt >= period.endMs + MINUTE) issues.push('end_time_invalid');
    if (effectiveStart!==null&&effectiveEnd!==null&&effectiveEnd+0.001<effectiveStart) issues.push('counter_reset');
    const derived=effectiveStart===null||effectiveEnd===null?null:effectiveEnd-effectiveStart;
    if (derived!==null&&usage!==null&&Math.abs(derived-usage)>0.001) issues.push('usage_mismatch');
    const spread=min===null||max===null?null:max-min;
    if (spread!==null&&delta!==null&&Math.abs(spread-delta)>0.001) issues.push('delta_minmax_mismatch');
    if (startFallback && (min===null || startFallbackValue===null || Math.abs(min-startFallbackValue)>0.001)) issues.push('fallback_min_mismatch');
    if (endFallback && (max===null || endFallbackValue===null || Math.abs(max-endFallbackValue)>0.001)) issues.push('fallback_max_mismatch');
    if (effectiveStart!==null&&min!==null&&min+0.001<effectiveStart) issues.push('range_below_start');
    if (effectiveEnd!==null&&max!==null&&max-0.001>effectiveEnd) issues.push('range_above_end');
    const good=n(item.durationGoodSeconds), bad=n(item.durationBadSeconds), expected=period.durationMinutes*60;
    if (good===null||bad===null||good<0||bad<0||Math.abs((good||0)+(bad||0)-expected)>2) issues.push('duration_coverage_invalid');
    if ((startFallback || endFallback) && bad!==null && bad>0.001) issues.push('fallback_requires_full_good');
    if (item.boundaryValid !== true || item.durationCoverageValid !== true) issues.push('worker_validation_failed');
    const complete=issues.length===0&&derived!==null&&derived>=-0.001;
    const qualityGapSeconds=bad!==null&&bad>0.001?bad:0;
    return {
      id: definition.id, tag: definition.tag, quantity: complete ? Math.max(0,derived) : null,
      referenceQuantity: derived===null?null:Math.max(0,derived), complete,
      missingSamples: complete?0:1, observedSamples: complete?2:0,
      qualityVerified: complete&&qualityGapSeconds<=0.001, qualityGapSeconds,
      issues: Array.from(new Set(issues)), summary: item, startBoundaryRecovered: (startFallback || constantFallback), endBoundaryRecovered: (endFallback || constantFallback), constantCounterRecovered: constantFallback
    };
  }
  function analyzePeriodSummary(reference, options) {
    options = options || {};
    if (!reference || reference.kind !== 'cofiring_period_summary_v1' || reference.schemaVersion !== 1) throw new Error('지원하는 기간 DataPARC 요약 자료가 아닙니다.');
    const period = periodRange(reference.startLocal, reference.endLocal, reference.stepUnit, reference.stepValue);
    if (options.startLocal && options.startLocal !== period.startLocal || options.endLocal && options.endLocal !== period.endLocal) throw new Error('선택한 기간과 조회 결과 기간이 다릅니다.');
    if (!Array.isArray(reference.summaries) || reference.summaries.length !== REQUIRED_SERIES.length) throw new Error('기간 조회에는 Coal 8개와 Bio-SRF 2개 TAG 요약이 모두 필요합니다.');
    const entries=new Map(reference.summaries.map(function(item){return [item && item.key,item];}));
    if(entries.size!==REQUIRED_SERIES.length) throw new Error('기간 조회 TAG가 중복되거나 누락되었습니다.');
    const counters=REQUIRED_SERIES.map(function(def){return periodSummaryCounter(def,entries.get(def.id),period);});
    const units={},warnings=[],actualCalorifics={},actualCoefficients={};
    const maxQualityGapSeconds=counters.reduce(function(max,c){return Math.max(max,c.qualityGapSeconds||0);},0);
    const constantCounters=counters.filter(function(c){return c.complete&&c.constantCounterRecovered===true;});
    if(constantCounters.length)warnings.push('Bio 양쪽 경계 #NODATA '+constantCounters.map(function(c){return c.id;}).join(', ')+'는 전체 Good 구간에서 누적값이 일정하고 Delta=0임을 확인해 사용량을 0t로 계산했습니다.');
    const recoveredStartCounters=counters.filter(function(c){return c.startBoundaryRecovered===true&&!c.constantCounterRecovered;});
    const recoveredEndCounters=counters.filter(function(c){return c.endBoundaryRecovered===true&&!c.constantCounterRecovered;});
    if(recoveredStartCounters.length)warnings.push('Bio 시작 경계 #NODATA '+recoveredStartCounters.map(function(c){return c.id;}).join(', ')+'는 전체 Good 구간과 Min/Max/Delta 검증 후 기간 Min값으로 복구해 사용량을 계산했습니다.');
    if(recoveredEndCounters.length)warnings.push('Bio 종료 경계 #NODATA '+recoveredEndCounters.map(function(c){return c.id;}).join(', ')+'는 전체 Good 구간과 Min/Max/Delta 검증 후 기간 Max값으로 복구해 사용량을 계산했습니다.');
    if(maxQualityGapSeconds>0.001)warnings.push('DataPARC 중간 품질 공백이 최대 '+maxQualityGapSeconds.toFixed(1)+'초 확인됐습니다. 시작·종료 누적 경계와 Min/Max가 정상인 TAG는 경계값 차이로 사용량을 표시합니다.');
    UNIT_IDS.forEach(function(unit,index){
      const calorifics={},coefficients={};
      FUELS.forEach(function(fuel){
        calorifics[fuel]=positiveSetting(options.calorifics, reference.calorifics, unit, fuel, '발열량');
        coefficients[fuel]=positiveSetting(options.coefficients, reference.coefficients, unit, fuel, '보정계수');
      });
      actualCalorifics[unit]=calorifics;actualCoefficients[unit]=coefficients;
      const coal=aggregateFuel(counters.filter(function(item){return item.id.startsWith(unit+'Coal');}),coefficients.coal,period.durationHours);
      const bio=aggregateFuel(counters.filter(function(item){return item.id===unit+'Bio';}),coefficients.bio,period.durationHours);
      const organic=manualFuel(options.organic,unit,period,coefficients.organic,'organic');
      const manure=manualFuel(options.manure,unit,period,coefficients.manure,'manure');
      const forest = options.forest ? manualFuel(options.forest,unit,period,1,'forest') : implicitZeroFuel(period,1);
      if (!forest.complete) throw new Error('미이용산림 사용량을 확인해 주세요.');
      if (forest.quantity > 0 || options.calorifics?.[unit]?.forest) calorifics.forest = positiveSetting(options.calorifics,reference.calorifics,unit,'forest','미이용산림 발열량');
      const result=heatResult({forest:forest.quantity,coal:coal.quantity,bio:bio.quantity,organic:organic.quantity,manure:manure.quantity},calorifics);
      units[unit]={coal,bio,organic,manure,forest,calorifics,heats:result.heats,ratios:result.ratios,fuelRatios:result.fuelRatios,complete:coal.complete&&bio.complete&&organic.complete&&manure.complete,referenceOnly:true};
      if(!coal.complete)warnings.push((index+1)+'호기 석탄: 기간 경계/품질/누적값 검증을 통과하지 못했습니다.');
      if(!bio.complete)warnings.push((index+1)+'호기 바이오: 기간 경계/품질/누적값 검증을 통과하지 못했습니다.');
      if(!organic.complete)warnings.push((index+1)+'호기 유기성 고형연료: 선택 기간 사용량 입력이 필요합니다.');
      if(!manure.complete)warnings.push((index+1)+'호기 축분: 선택 기간 사용량 입력이 필요합니다.');
    });
    const combinedHeats={};
    FUELS.concat(['forest','total']).forEach(function(fuel){combinedHeats[fuel]=sumKnown(UNIT_IDS.map(function(unit){return units[unit].heats[fuel];}));});
    const combinedRatios={bio:null,organic:null,total:null},combinedFuelRatios={bio:null,organic:null,manure:null,organicGroup:null,total:null};
    if(combinedHeats.total!==null&&combinedHeats.total>0){
      combinedFuelRatios.bio=combinedHeats.bio/combinedHeats.total*100;
      combinedFuelRatios.organic=combinedHeats.organic/combinedHeats.total*100;
      combinedFuelRatios.manure=combinedHeats.manure/combinedHeats.total*100;
      combinedFuelRatios.organicGroup=(combinedHeats.organic+combinedHeats.manure+combinedHeats.forest)/combinedHeats.total*100;
      combinedFuelRatios.total=(combinedHeats.bio+combinedHeats.organic+combinedHeats.manure+combinedHeats.forest)/combinedHeats.total*100;
      combinedRatios.bio=combinedFuelRatios.bio;combinedRatios.organic=combinedFuelRatios.organicGroup;combinedRatios.total=combinedFuelRatios.total;
    }
    const qualityVerified=counters.every(function(c){return c.qualityVerified;});
    return {period,units,combined:{heats:combinedHeats,ratios:combinedRatios,fuelRatios:combinedFuelRatios},warnings,sourceKind:'dataparc-period-summary',qualityVerified,productionReady:false,databaseWritten:false,calorifics:actualCalorifics,coefficients:actualCoefficients};
  }

  // COFIRING_TOTAL_HEAT_BASIS_V2_R3: closed summaries use Bio / total fuel heat.
  function summaryFromResult(result) {
    const n = value => typeof value === 'number' && Number.isFinite(value) ? value : null;
    const bioShare = value => {
      const direct = n(value?.fuelRatios?.bio) ?? n(value?.ratios?.bio);
      if (direct !== null) return direct;
      const bio = n(value?.heats?.bio), total = n(value?.heats?.total);
      return bio === null || total === null || total <= 0 ? null : bio / total * 100;
    };
    const ratios = value => ({ bioRatio: bioShare(value),
      organicGroupRatio: n(value?.fuelRatios?.organicGroup),
      totalRatio: n(value?.fuelRatios?.total) ?? n(value?.ratios?.total) });
    const summary = { combined: ratios(result?.combined) };
    for (const unit of UNIT_IDS) {
      const value = result?.units?.[unit];
      summary[unit] = { ...Object.fromEntries(FUELS.map(fuel => [fuel, n(value?.[fuel]?.quantity)])), ...ratios(value) };
    }
    return summary;
  }

  return Object.freeze({ organicManualUsage, organicInventoryUsage, summaryFromResult, dailyRange: dailyRange, validateDailySource: validateDailySource, analyzeDay: analyzeDay, validateRange: validateRange, analyze: analyze, periodRange: periodRange, analyzePeriodSummary: analyzePeriodSummary, qualityGood: qualityGood, requiredSeries: REQUIRED_SERIES });
}));
