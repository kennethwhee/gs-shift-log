(() => {
  "use strict";

  if (window.__morningMeetingCofiringFinalExcelV1Installed === true) {
    return;
  }

  window.__morningMeetingCofiringFinalExcelV1Installed = true;

  const VALUE_IDS = {
    unitOneCoal: "efficiencyMorningMeetingCofiringUnit1CoalUsage",
    unitOneBio: "efficiencyMorningMeetingCofiringUnit1BioUsage",
    unitOneBioRatio: "efficiencyMorningMeetingCofiringUnit1BioRatio",
    unitTwoCoal: "efficiencyMorningMeetingCofiringUnit2CoalUsage",
    unitTwoBio: "efficiencyMorningMeetingCofiringUnit2BioUsage",
    unitTwoBioRatio: "efficiencyMorningMeetingCofiringUnit2BioRatio",
    unitOneOrganic: "efficiencyMorningMeetingCofiringUnit1OrganicInput",
    unitOneOrganicRatio: "efficiencyMorningMeetingCofiringUnit1OrganicRatio",
    unitTwoOrganic: "efficiencyMorningMeetingCofiringUnit2OrganicInput",
    unitTwoOrganicRatio: "efficiencyMorningMeetingCofiringUnit2OrganicRatio"
  };

  const DIRECT_CELL_MAPPINGS = [
    ["I7", "unitOneCoal"],
    ["I8", "unitTwoCoal"],
    ["N7", "unitOneBio"],
    ["N8", "unitTwoBio"],
    ["X7", "unitOneBioRatio"],
    ["X8", "unitTwoBioRatio"],
    ["Z7", "unitOneOrganic"],
    ["Z8", "unitTwoOrganic"],
    ["AE7", "unitOneOrganicRatio"],
    ["AE8", "unitTwoOrganicRatio"],
    ["X9", "bioAverageRatio"],
    ["AE9", "organicAverageRatio"]
  ];

  const FORMULA_CELLS_PRESERVED = [
    "L7", "L8",
    "U7", "U8", "U9",
    "AC7", "AC8", "AC9",
    "N9", "Z9", "X10", "I11", "L11"
  ];

  function normalizeNumber(value) {
    if (value === null || value === undefined) {
      return null;
    }

    const normalized = String(value)
      .replaceAll(",", "")
      .trim();

    if (!normalized || normalized === "-") {
      return null;
    }

    const match = normalized.match(/-?\d+(?:\.\d+)?/);
    if (!match) {
      return null;
    }

    const numericValue = Number(match[0]);
    return Number.isFinite(numericValue) ? numericValue : null;
  }

  function round(value, digits = 8) {
    if (!Number.isFinite(value)) {
      return null;
    }

    const factor = 10 ** digits;
    return Math.round((value + Number.EPSILON) * factor) / factor;
  }

  function readElementNumber(id) {
    const element = document.getElementById(id);
    return normalizeNumber(element?.textContent);
  }

  function readDate(id) {
    const element = document.getElementById(id);
    const text = String(element?.textContent || element?.value || "").trim();
    const match = text.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
    return match ? match[1] : "";
  }

  function getReferenceDate() {
    if (window.morningMeetingClosedCofiring) {
      return window.morningMeetingClosedCofiring.targetDate();
    }
    const ids = [
      "efficiencyMorningMeetingAutoDailyPowerDate",
      "efficiencyMorningMeetingAutoSteamDate",
      "efficiencyMorningMeetingWaterDate"
    ];

    for (const id of ids) {
      const value = readDate(id);
      if (value) {
        return value;
      }
    }

    return "";
  }

  function normalizeSnapshot(snapshot) {
    if (!snapshot || typeof snapshot !== "object") {
      return null;
    }

    const unitOne = snapshot.unitOne || {};
    const unitTwo = snapshot.unitTwo || {};

    return {
      targetDate: String(snapshot.targetDate || "").trim(),
      unitOneCoal: normalizeNumber(unitOne.coal),
      unitTwoCoal: normalizeNumber(unitTwo.coal),
      unitOneBio: normalizeNumber(unitOne.bio),
      unitTwoBio: normalizeNumber(unitTwo.bio),
      unitOneBioRatio: normalizeNumber(unitOne.bioRatio),
      unitTwoBioRatio: normalizeNumber(unitTwo.bioRatio),
      unitOneOrganic: normalizeNumber(unitOne.organic),
      unitTwoOrganic: normalizeNumber(unitTwo.organic),
      unitOneOrganicRatio: normalizeNumber(unitOne.organicRatio),
      unitTwoOrganicRatio: normalizeNumber(unitTwo.organicRatio),
      bioAverageRatio: normalizeNumber(snapshot.combined?.bioRatio),
      organicAverageRatio: normalizeNumber(snapshot.combined?.organicRatio),
      unitOneTotalRatio: normalizeNumber(unitOne.totalRatio),
      unitTwoTotalRatio: normalizeNumber(unitTwo.totalRatio),
      adjustmentApplied: snapshot.adjustmentApplied === true,
      source: snapshot.source === "cofiring-closed-history" ? snapshot.source : "effective-snapshot"
    };
  }

  function getDisplayedValues() {
    const cardDate = readDate("efficiencyMorningMeetingCofiringDate");
    const referenceDate = getReferenceDate();

    const provider = window.morningMeetingClosedCofiring;
    if (provider) {
      // Never fall back to displayed/Excel values when a closed record is absent,
      // being replaced, or invalidated by the selected-date reset.
      const empty = { targetDate: referenceDate, referenceDate, source: "cofiring-closed-history" };
      if (!referenceDate || provider.isBlocked(referenceDate) ||
          window.isMorningMeetingSelectedDateResetActive?.(referenceDate) === true ||
          provider.state(referenceDate).status !== "complete") return empty;
      const snapshot = normalizeSnapshot(provider.peek(referenceDate));
      return snapshot?.targetDate === referenceDate ? { ...snapshot, referenceDate } : empty;
    }

    const snapshotGetter = window.getMorningMeetingCofiringEffectiveValues;
    if (typeof snapshotGetter === "function") {
      try {
        const snapshot = normalizeSnapshot(snapshotGetter());
        if (
          snapshot &&
          (!referenceDate || !snapshot.targetDate || snapshot.targetDate === referenceDate)
        ) {
          return snapshot;
        }
      } catch (error) {
        console.warn("혼소율 최종 Excel effective snapshot 확인 실패; 화면값으로 대체합니다.", error);
      }
    }

    const values = {
      targetDate: cardDate,
      referenceDate,
      unitOneCoal: readElementNumber(VALUE_IDS.unitOneCoal),
      unitTwoCoal: readElementNumber(VALUE_IDS.unitTwoCoal),
      unitOneBio: readElementNumber(VALUE_IDS.unitOneBio),
      unitTwoBio: readElementNumber(VALUE_IDS.unitTwoBio),
      unitOneBioRatio: readElementNumber(VALUE_IDS.unitOneBioRatio),
      unitTwoBioRatio: readElementNumber(VALUE_IDS.unitTwoBioRatio),
      unitOneOrganic: readElementNumber(VALUE_IDS.unitOneOrganic),
      unitTwoOrganic: readElementNumber(VALUE_IDS.unitTwoOrganic),
      unitOneOrganicRatio: readElementNumber(VALUE_IDS.unitOneOrganicRatio),
      unitTwoOrganicRatio: readElementNumber(VALUE_IDS.unitTwoOrganicRatio),
      adjustmentApplied: document.getElementById("morningMeetingCofiringAdjustmentButton")?.classList?.contains("is-active") === true,
      source: "card-display"
    };

    if (cardDate && referenceDate && cardDate !== referenceDate) {
      return {
        ...values,
        dateMismatch: true
      };
    }

    return values;
  }

  function withDerivedAverages(values) {
    if (values?.source === "cofiring-closed-history") {
      return {
        ...values,
        bioAverageRatio: normalizeNumber(values.bioAverageRatio),
        organicAverageRatio: normalizeNumber(values.organicAverageRatio)
      };
    }
    const unitOneBioRatio = normalizeNumber(values?.unitOneBioRatio);
    const unitTwoBioRatio = normalizeNumber(values?.unitTwoBioRatio);
    const unitOneOrganicRatio = normalizeNumber(values?.unitOneOrganicRatio);
    const unitTwoOrganicRatio = normalizeNumber(values?.unitTwoOrganicRatio);

    return {
      ...values,
      bioAverageRatio:
        unitOneBioRatio !== null && unitTwoBioRatio !== null
          ? round((unitOneBioRatio + unitTwoBioRatio) / 2)
          : null,
      organicAverageRatio:
        unitOneOrganicRatio !== null && unitTwoOrganicRatio !== null
          ? round((unitOneOrganicRatio + unitTwoOrganicRatio) / 2)
          : null
    };
  }

  function getExcelValues() {
    const displayed = getDisplayedValues();

    if (displayed?.dateMismatch) {
      console.warn(
        "혼소율 카드 날짜와 일일DATA 날짜가 달라 최종 Excel 혼소 입력셀은 빈칸 처리합니다.",
        {
          cardDate: displayed.targetDate,
          referenceDate: displayed.referenceDate
        }
      );

      return withDerivedAverages({
        targetDate: displayed.targetDate,
        referenceDate: displayed.referenceDate,
        source: displayed.source,
        dateMismatch: true
      });
    }

    return withDerivedAverages(displayed || {});
  }

  // Final download reads independent same-date saved cards even when the
  // closed provider is idle/missing/error. It never refreshes or recalculates.
  function savedDateBlocked(date) {
    return window.isMorningMeetingSelectedDateResetActive?.(date) === true ||
      window.morningMeetingQuerySources?.resetState?.(date)?.active === true ||
      window.morningMeetingClosedCofiring?.isBlocked?.(date) === true;
  }

  function captureSavedExcelValues(options = {}) {
    const referenceDate = getReferenceDate();
    const date = String(options.targetDate || referenceDate || "").trim();
    const empty = {targetDate: date, referenceDate, source: "saved-card-display", savedSnapshot: true};
    if (!/^20\d{2}-\d{2}-\d{2}$/.test(date) ||
        (referenceDate && referenceDate !== date) || savedDateBlocked(date)) {
      return Object.freeze({...empty, suppressed: savedDateBlocked(date), dateMismatch: Boolean(referenceDate && referenceDate !== date)});
    }
    const ids = {...VALUE_IDS,
      unitOneTotalRatio: "efficiencyMorningMeetingCofiringUnit1TotalRatio",
      unitTwoTotalRatio: "efficiencyMorningMeetingCofiringUnit2TotalRatio"};
    const visible = {};
    if (readDate("efficiencyMorningMeetingCofiringDate") === date) {
      for (const [key, id] of Object.entries(ids)) {
        const element = document.getElementById(id);
        const value = normalizeNumber(element?.dataset?.rawValue ?? element?.textContent);
        if (value !== null) visible[key] = value;
      }
    }
    let saved = null;
    try {
      const provider = window.morningMeetingClosedCofiring;
      const candidate = provider
        ? provider.state(date).status === "complete" ? provider.peek(date) : null
        : window.getMorningMeetingCofiringEffectiveValues?.();
      if (candidate?.targetDate === date) saved = normalizeSnapshot(candidate);
    } catch { /* Same-date visible saved data remains usable without this cache. */ }

    // Use exact saved precision/combined ratios only if the visible card still
    // matches that record at its displayed precision (normally two decimals).
    // A different source record cannot overwrite an independent saved card.
    const matches = saved && Object.entries(visible).every(([key, value]) => {
      const exact = normalizeNumber(saved[key]);
      if (exact === null) return true;
      const element = document.getElementById(ids[key]);
      const raw = element?.dataset?.rawValue;
      if (raw !== undefined && raw !== "") return exact === value;
      const token = String(element?.textContent || "").replaceAll(",", "").match(/-?\d+(?:\.\d+)?/)?.[0] || "";
      const digits = (token.split(".")[1] || "").length;
      return Number(exact.toFixed(Math.min(digits, 15))) === value;
    });
    const values = {...empty, ...visible};
    if (matches) {
      for (const [key, value] of Object.entries(saved)) {
        if (normalizeNumber(value) !== null && typeof value === "number") values[key] = value;
      }
      values.source = saved.source;
      values.adjustmentApplied = saved.adjustmentApplied;
    } else {
      values.adjustmentApplied = document.getElementById("morningMeetingCofiringAdjustmentButton")?.classList?.contains("is-active") === true;
    }
    return Object.freeze(withDerivedAverages(values));
  }

  // A saved display may predate an applied adjustment (or CLEAR). Download reads
  // one persisted, effective result and replaces the co-firing bundle atomically.
  // This does not query Excel/DataPARC, recalculate, or change another saved card.
  async function refreshSavedExcelValues(snapshot) {
    const date = snapshot?.targetDate;
    const empty = () => Object.freeze({targetDate: date, referenceDate: date,
      source: "cofiring-closed-history", savedSnapshot: true});
    if (!date || savedDateBlocked(date)) return empty();
    const provider = window.morningMeetingClosedCofiring;
    if (!provider) return snapshot; // Legacy standalone card, without a closing provider.
    if (typeof provider.loadSavedForWorkbook !== "function") {
      throw new Error("혼소율 저장자료 확인 기능을 불러오지 못했습니다. Ctrl+F5 후 다시 생성해 주세요.");
    }
    let saved;
    try { saved = await provider.loadSavedForWorkbook(date, {force: true}); }
    catch (error) {
      throw new Error(`혼소율 ${date}의 저장된 조정값을 확인하지 못했습니다. 잠시 후 최종 엑셀을 다시 생성해 주세요. (${error?.message || "조회 실패"})`);
    }
    if (getReferenceDate() !== date) throw new Error("엑셀 생성 중 기준일이 바뀌었습니다. 선택일을 확인하고 다시 생성해 주세요.");
    if (savedDateBlocked(date) || !saved) return empty();
    if (saved.targetDate !== date) throw new Error("혼소율 저장자료의 날짜가 다릅니다. 선택일을 확인하고 다시 생성해 주세요.");
    // MORNING_FINAL_ORGANIC_RECEIPT_V1: 입고 칸과 '다시 마감' 확인은 같은 마감자료를 기준으로 한다.
    return Object.freeze({...withDerivedAverages(normalizeSnapshot(saved)),
      targetDate: date, referenceDate: date, savedSnapshot: true,
      receiptInputMode: saved.receiptInputMode === "manual" ? "manual" : "auto",
      receiptTons: normalizeNumber(saved.organic?.sludgeTotal),
      ...(saved.receiptCheck ? {receiptCheck: saved.receiptCheck} : {})});
  }

  /* =====================================================
    Final Excel numeric cell writer compatibility

    script.js keeps setMorningMeetingNumericCellValue in its
    own script scope, so it is not guaranteed to exist on window.
    Use the global writer when available; otherwise use the same
    worksheet-cell overwrite behavior locally.
  ====================================================== */

  function findWorksheetCellByAddress(worksheetDocument, address) {
    const normalizedAddress = String(address || "").trim().toUpperCase();
    if (!worksheetDocument || !normalizedAddress) {
      return null;
    }

    const spreadsheetNamespace =
      worksheetDocument.documentElement?.namespaceURI ||
      "http://schemas.openxmlformats.org/spreadsheetml/2006/main";

    let cells = [];

    if (typeof worksheetDocument.getElementsByTagNameNS === "function") {
      cells = Array.from(
        worksheetDocument.getElementsByTagNameNS(spreadsheetNamespace, "c")
      );
    }

    if (cells.length === 0 && typeof worksheetDocument.getElementsByTagName === "function") {
      cells = Array.from(worksheetDocument.getElementsByTagName("c"));
    }

    return (
      cells.find((cellElement) => {
        return (
          String(cellElement?.getAttribute?.("r") || "")
            .trim()
            .toUpperCase() === normalizedAddress
        );
      }) || null
    );
  }

  function setNumericCellValueFallback(worksheetDocument, address, sourceValue) {
    const cellElement = findWorksheetCellByAddress(worksheetDocument, address);

    if (!cellElement) {
      return { found: false, written: false, cleared: false };
    }

    while (cellElement.firstChild) {
      cellElement.removeChild(cellElement.firstChild);
    }

    cellElement.removeAttribute("t");

    const hasSourceValue =
      sourceValue !== null &&
      sourceValue !== undefined &&
      String(sourceValue).trim() !== "";

    const numericValue = hasSourceValue ? Number(sourceValue) : Number.NaN;

    if (!Number.isFinite(numericValue)) {
      return { found: true, written: false, cleared: true };
    }

    const spreadsheetNamespace =
      cellElement.namespaceURI ||
      worksheetDocument.documentElement?.namespaceURI ||
      "http://schemas.openxmlformats.org/spreadsheetml/2006/main";

    const valueElement = worksheetDocument.createElementNS(
      spreadsheetNamespace,
      "v"
    );

    valueElement.textContent = String(numericValue);
    cellElement.appendChild(valueElement);

    return { found: true, written: true, cleared: false };
  }

  function applyValuesToWorksheet(worksheetDocument, options = {}) {
    const writer =
      typeof window.setMorningMeetingNumericCellValue === "function"
        ? window.setMorningMeetingNumericCellValue
        : setNumericCellValueFallback;

    const referenceDate = getReferenceDate();
    const requestedDate = String(options.targetDate || "").trim();
    const dateMismatch = Boolean(requestedDate && requestedDate !== referenceDate);
    // The export captures this guard before any asynchronous worksheet work.
    // Keep the original reset/date restriction even if UI state changes meanwhile.
    const savedSnapshot = options.savedCofiringValues;
    const snapshotInvalid = options.useSavedSnapshot === true &&
      (!savedSnapshot || savedSnapshot.savedSnapshot !== true || savedSnapshot.targetDate !== (requestedDate || referenceDate));
    const values = options.suppressClosedValues === true || dateMismatch || snapshotInvalid ||
      (options.useSavedSnapshot === true && savedDateBlocked(requestedDate || referenceDate))
      ? {
          targetDate: requestedDate || referenceDate,
          referenceDate,
          source: "cofiring-closed-history",
          dateMismatch,
          suppressed: options.suppressClosedValues === true
        }
      : options.useSavedSnapshot === true ? savedSnapshot : getExcelValues();
    const results = [];
    const missingAddresses = [];

    for (const [address, key] of DIRECT_CELL_MAPPINGS) {
      const value = normalizeNumber(values?.[key]);
      const result = writer(worksheetDocument, address, value);

      if (!result?.found) {
        missingAddresses.push(address);
      }

      results.push({
        address,
        key,
        value,
        written: result?.written === true,
        cleared: result?.cleared === true,
        found: result?.found === true
      });
    }

    if (missingAddresses.length > 0) {
      throw new Error(
        `최종 Excel 혼소 입력셀을 찾지 못했습니다: ${missingAddresses.join(", ")}`
      );
    }

    return {
      source: values?.source || "card-display",
      targetDate: values?.targetDate || "",
      referenceDate: values?.referenceDate || "",
      dateMismatch: values?.dateMismatch === true,
      suppressed: values?.suppressed === true,
      adjustmentApplied: values?.adjustmentApplied === true,
      appliedCount: results.filter((item) => item.written).length,
      clearedCount: results.filter((item) => item.cleared).length,
      totalCount: results.length,
      mappings: results,
      formulaCellsPreserved: [...FORMULA_CELLS_PRESERVED]
    };
  }

  /* MORNING MEETING LONG HOLIDAY COFIRING V1 */
  function setInlineStringCellValueFallback(
    worksheetDocument,
    address,
    sourceValue
  ) {
    const cellElement =
      findWorksheetCellByAddress(
        worksheetDocument,
        address
      );

    if (!cellElement) {
      return { found: false, written: false, cleared: false };
    }

    while (cellElement.firstChild) {
      cellElement.removeChild(cellElement.firstChild);
    }

    const text =
      sourceValue === null ||
      sourceValue === undefined
        ? ""
        : String(sourceValue);

    if (!text) {
      cellElement.removeAttribute("t");
      return { found: true, written: false, cleared: true };
    }

    cellElement.setAttribute("t", "inlineStr");

    const spreadsheetNamespace =
      cellElement.namespaceURI ||
      worksheetDocument.documentElement?.namespaceURI ||
      "http://schemas.openxmlformats.org/spreadsheetml/2006/main";

    const inlineStringElement =
      worksheetDocument.createElementNS(
        spreadsheetNamespace,
        "is"
      );

    const textElement =
      worksheetDocument.createElementNS(
        spreadsheetNamespace,
        "t"
      );

    textElement.textContent = text;
    inlineStringElement.appendChild(textElement);
    cellElement.appendChild(inlineStringElement);

    return { found: true, written: true, cleared: false };
  }

  function formatLongHolidayRatioPair(
    firstValue,
    secondValue
  ) {
    const first = normalizeNumber(firstValue);
    const second = normalizeNumber(secondValue);

    if (first === null || second === null) {
      return "";
    }

    return `${first.toFixed(2)} / ${second.toFixed(2)}`;
  }

  function averageLongHolidayRatio(
    firstValue,
    secondValue
  ) {
    const first = normalizeNumber(firstValue);
    const second = normalizeNumber(secondValue);

    return first !== null && second !== null
      ? (first + second) / 2
      : null;
  }

  async function applyLongHolidayValuesToWorksheet(
    worksheetDocument,
    supplement = {},
    options = {}
  ) {
    if (
      supplement?.longHoliday !== true ||
      !Array.isArray(supplement?.cofiringValueCells) ||
      supplement.cofiringValueCells.length < 4
    ) {
      return {
        enabled: false,
        appliedDates: [],
        missingDates: []
      };
    }

    const provider =
      window.morningMeetingClosedCofiring;

    if (
      !provider ||
      typeof provider.load !== "function"
    ) {
      throw new Error(
        "장기휴무 혼소율 마감자료 조회 모듈을 찾지 못했습니다."
      );
    }

    const targets =
      supplement.cofiringValueCells.map(
        item => ({
          ...item,
          date: String(item?.date || "").trim()
        })
      );

    const loaded =
      await Promise.all(
        targets.map(
          async target => {
            try {
              // The selected day's saved card is already frozen for this export.
              // Other dates still read their own persisted closed history.
              const frozen = options.savedCofiringValues;
              const useFrozen = options.useSavedSnapshot === true && target.date === options.targetDate;
              const item = useFrozen
                ? frozen?.savedSnapshot === true && frozen.targetDate === target.date &&
                  options.suppressClosedValues !== true && !savedDateBlocked(target.date)
                  ? {targetDate: target.date,
                      unitOne: {bioRatio: frozen.unitOneBioRatio, organicRatio: frozen.unitOneOrganicRatio, totalRatio: frozen.unitOneTotalRatio},
                      unitTwo: {bioRatio: frozen.unitTwoBioRatio, organicRatio: frozen.unitTwoOrganicRatio, totalRatio: frozen.unitTwoTotalRatio}}
                  : null
                : await provider.load(target.date);

              return {
                target,
                item,
                error: ""
              };

            } catch (error) {
              return {
                target,
                item: null,
                error:
                  error instanceof Error
                    ? error.message
                    : "마감자료 조회 실패"
              };
            }
          }
        )
      );

    const missingAddresses = [];
    const appliedDates = [];
    const missingDates = [];
    const errors = [];

    const writeText =
      (
        address,
        value
      ) => {
        const result =
          setInlineStringCellValueFallback(
            worksheetDocument,
            address,
            value
          );

        if (!result.found) {
          missingAddresses.push(address);
        }

        return result;
      };

    loaded.forEach(
      entry => {
        const { target, item, error } = entry;

        if (!item) {
          writeText(target.unitOne, "");
          writeText(target.unitTwo, "");
          writeText(target.average, "");
          writeText(target.total, "");
          missingDates.push(target.date);
          if (error) {
            errors.push({ date: target.date, error });
          }
          return;
        }

        const unitOneBio =
          normalizeNumber(
            item.unitOne?.bioRatio
          );
        const unitOneOrganic =
          normalizeNumber(
            item.unitOne?.organicRatio
          );
        const unitTwoBio =
          normalizeNumber(
            item.unitTwo?.bioRatio
          );
        const unitTwoOrganic =
          normalizeNumber(
            item.unitTwo?.organicRatio
          );

        const averageBio =
          averageLongHolidayRatio(
            unitOneBio,
            unitTwoBio
          );
        const averageOrganic =
          averageLongHolidayRatio(
            unitOneOrganic,
            unitTwoOrganic
          );
        const averageTotal =
          averageLongHolidayRatio(
            item.unitOne?.totalRatio,
            item.unitTwo?.totalRatio
          );

        writeText(
          target.unitOne,
          formatLongHolidayRatioPair(
            unitOneBio,
            unitOneOrganic
          )
        );

        writeText(
          target.unitTwo,
          formatLongHolidayRatioPair(
            unitTwoBio,
            unitTwoOrganic
          )
        );

        writeText(
          target.average,
          formatLongHolidayRatioPair(
            averageBio,
            averageOrganic
          )
        );

        writeText(
          target.total,
          averageTotal === null
            ? ""
            : averageTotal.toFixed(2)
        );

        if (
          unitOneBio !== null &&
          unitOneOrganic !== null &&
          unitTwoBio !== null &&
          unitTwoOrganic !== null &&
          averageTotal !== null
        ) {
          appliedDates.push(target.date);
        } else {
          missingDates.push(target.date);
        }
      }
    );

    if (missingAddresses.length > 0) {
      throw new Error(
        `장기휴무 혼소율 입력셀을 찾지 못했습니다: ${[...new Set(missingAddresses)].join(", ")}`
      );
    }

    return {
      enabled: true,
      requestedCount: targets.length,
      appliedCount: appliedDates.length,
      missingCount: missingDates.length,
      appliedDates,
      missingDates: [...new Set(missingDates)],
      errors
    };
  }

  function installWrapper() {
    const current = window.applyMorningMeetingDailyDataValues;

    if (typeof current !== "function") {
      return false;
    }

    if (current.__morningMeetingCofiringFinalExcelV1Wrapped === true) {
      return true;
    }

    const wrapped = function (...args) {
      const baseResult = current.apply(this, args);

      const appendCofiringResult = (resolvedBaseResult) => {
        const cofiringResult = applyValuesToWorksheet(args[0], args[2] || {});

        console.log("최종 Excel 혼소율·연료 사용량 반영 완료:", cofiringResult);

        if (
          resolvedBaseResult &&
          typeof resolvedBaseResult === "object" &&
          !Array.isArray(resolvedBaseResult)
        ) {
          return {
            ...resolvedBaseResult,
            cofiringFuelResult: cofiringResult
          };
        }

        return {
          baseResult: resolvedBaseResult,
          cofiringFuelResult: cofiringResult
        };
      };

      if (baseResult && typeof baseResult.then === "function") {
        return baseResult.then(appendCofiringResult);
      }

      return appendCofiringResult(baseResult);
    };

    wrapped.__morningMeetingCofiringFinalExcelV1Wrapped = true;
    wrapped.__morningMeetingCofiringFinalExcelV1Original = current;

    window.applyMorningMeetingDailyDataValues = wrapped;
    return true;
  }

  window.captureMorningMeetingCofiringExcelValues = captureSavedExcelValues;
  window.refreshMorningMeetingCofiringExcelValues = refreshSavedExcelValues;
  window.getMorningMeetingCofiringExcelValues = getExcelValues;
  window.applyMorningMeetingCofiringExcelValues = applyValuesToWorksheet;
  window.applyMorningMeetingLongHolidayCofiringExcelValues =
    applyLongHolidayValuesToWorksheet;

  if (installWrapper()) {
    return;
  }

  let attempts = 0;
  const timer = window.setInterval(() => {
    attempts += 1;

    if (installWrapper() || attempts >= 40) {
      window.clearInterval(timer);
    }
  }, 250);
})();
