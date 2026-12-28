/* MORNING_CHECKS_V1 (2026-12-29) — 오전회의자료: 다른 날짜나 이상한 값이 말없이 들어가지 않게 알려 준다.
 * 값을 바꾸거나 만들기를 막지 않는다. 조회도 하지 않는다.
 *   1) 순수 사용을 재고로 다시 계산한 날(WATER_BALANCE_V1) → 수처리 카드에 '재고로 계산'
 *   2) 증기 판매량이 평소보다 훨씬 큰 날 → 증기 카드, 자동 적산 표, 최종 엑셀 만들기 전에
 *   3) 자동 수치 날짜, 운탄일지 날짜, 저장 폴더의 연·월이 회의일과 다를 때 → 하단 안내와 최종 엑셀 만들기 전에
 *      쉬는 날 뒤인데 [주말]을 켜지 않았을 때 → 하단 안내
 *   4) 1·2호기 온도가 D/S 일지와 똑같을 때(N/S 일지에 아직 새로 안 적음) → 온도 카드 아래 줄
 *   5) 쉬는 날 혼소율 표에 들어갈 날을 아직 마감하지 않았을 때, 태양광 운전상태에 어제의 '비정상'이 남아 있을 때 → 최종 엑셀 만들기 전에
 */
(function installMorningMeetingChecks(root) {
  "use strict";

  const text = value => String(value ?? "").trim();
  const isDate = value => /^20\d{2}-\d{2}-\d{2}$/.test(text(value));
  const number = value => {
    const raw = text(value).replaceAll(",", "");
    return raw === "" || !Number.isFinite(Number(raw)) ? null : Number(raw);
  };
  const label = date => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
  const nextDay = date => new Date(Date.parse(date + "T00:00:00Z") + 86400000).toISOString().slice(0, 10);

  /* 9/1~12/27: 저압 0~723 t, 고압 0~173 t. 벗어난 사흘(10/19 저압 6,618 · 11/19 저압 28,894 · 12/26 고압 31,730)은 OIS 값이 튄 것이다. */
  const STEAM_LIMITS = [["steamSalesLowPressure", "저압", 1500], ["steamSalesHighPressure", "고압", 500], ["steamSales", "합계", 2000]];
  function steamWarning(values) {
    for (const [key, name, limit] of STEAM_LIMITS) {
      const tons = number(values?.[key]);
      if (tons !== null && tons > limit) return `증기 판매량(${name})이 ${tons.toLocaleString("ko-KR")} t입니다. 평소보다 너무 큽니다.`;
    }
    return "";
  }

  /* 붙인 운탄일지의 날짜가 회의자료에 들어갈 날짜와 맞는가. 유연탄·Bio 수치는 가장 늦은 날짜의 일지에서 나온다. */
  function coalWarning(dates, { base = "", start = "", end = "" } = {}) {
    const found = [...new Set((dates || []).map(text).filter(isDate))].sort();
    if (!found.length) return "";
    if (isDate(start) && isDate(end) && start <= end) {
      const missing = [];
      for (let date = start; date <= end && missing.length < 40; date = nextDay(date)) if (!found.includes(date)) missing.push(label(date));
      return missing.length ? `운탄일지가 없는 날이 있습니다(${missing.join(", ")}).` : "";
    }
    const latest = found.at(-1);
    return isDate(base) && latest !== base ? `운탄일지가 ${label(latest)} 것입니다(기준일은 ${label(base)}).` : "";
  }

  /* 저장 폴더 이름에 적힌 연·월이 회의일과 같은가. 이름에 연·월이 없으면 묻지 않는다. */
  function folderWarning(folder, meetingDate) {
    const match = text(folder).match(/(20\d{2})\s*년\s*(\d{1,2})\s*월/);
    if (!match || !isDate(meetingDate)) return "";
    const year = Number(meetingDate.slice(0, 4)), month = Number(meetingDate.slice(5, 7));
    return Number(match[1]) === year && Number(match[2]) === month ? "" :
      `저장 폴더가 ${match[1]}년 ${Number(match[2])}월입니다(회의일은 ${year}년 ${month}월 ${Number(meetingDate.slice(8, 10))}일).`;
  }

  function autoDateWarning(autoDate, base) {
    return isDate(autoDate) && isDate(base) && autoDate !== base ? `자동 수치가 ${label(autoDate)} 것입니다(${label(base)} 것이어야 합니다).` : "";
  }

  /* N/S 일지는 D/S 일지를 이어받아 시작한다. 10~12월 43일 중 15일은 회의자료를 만들 때 아직 D/S 온도 그대로였다. */
  function sameAsDay(night, day) {
    const temperatures = unit => [unit?.fbheLeft, unit?.fbheRight, ...["A", "B", "C", "D"].map(key => unit?.wallScrew?.[key])].map(number);
    return [["unitOne", "1호기"], ["unitTwo", "2호기"]].filter(([key]) => {
      const now = temperatures(night?.[key]), before = temperatures(day?.[key]);
      return now.every((value, index) => value !== null && value === before[index]);
    }).map(([, name]) => name);
  }

  /* 카드가 통째로 비어 있는 것(최종 엑셀에 빈칸으로 나간다). 일부만 빈 것은 각 카드가 알려 준다.
   * 석회석은 FINAL_LIMESTONE_MISSING_V1이 날짜와 함께 알린다. */
  function blankCards({ water, gear, boiler, coalLog } = {}) {
    const has = (source, keys) => keys.some(key => number(source?.[key]) !== null);
    const boilerHas = ["unitOne", "unitTwo"].some(key =>
      has(boiler?.[key], ["fbheLeft", "fbheRight"]) || has(boiler?.[key]?.wallScrew, ["A", "B", "C", "D"]));
    return [
      [has(water, ["rawWaterInflow", "demiProduction", "demiWaterTankAmount"]), "water-card", "수처리"],
      [has(gear, ["gearWheel", "pinion"]), "gear-card", "Gear / Pinion"],
      [boilerHas, "boiler-card", "1·2호기 온도"],
      [coalLog === true, "coal-log", "운탄일지 (유연탄·Bio·Ash 수치)"]
    ].filter(([present]) => !present).map(([, key, label]) => ({ key, label }));
  }

  /* 태양광 운전상태는 양식(어제 파일)에 적힌 글이 그대로 이어진다. 발전한 날인데 '비정상'이 남아 있으면 알린다. */
  function solarStateWarning(state, values) {
    const word = text(state).replace(/\s+/g, " ");
    const generated = number(values?.solarDailyGeneration);
    return !word || word === "-" || word === "정상" || generated === null || generated <= 0 ? "" :
      `태양광 운전상태가 '${word}'으로 남아 있습니다(양식에 적힌 글). 정상이면 만든 엑셀에서 고쳐 주세요.`;
  }

  /* 쉬는 날 혼소율 표에는 시작일부터 종료일 전날까지가 들어간다(종료일은 위쪽 큰 표). 아직 마감하지 않은 날을 찾는다.
   * 읽지 못한 날은 여기서 묻지 않는다. 엑셀을 만들 때 다시 읽고 그때 오류로 알린다. */
  async function unclosedRatioDays(start, end, load) {
    if (!isDate(start) || !isDate(end) || start >= end || typeof load !== "function") return [];
    const dates = [], missing = [];
    for (let date = start; date < end && dates.length < 24; date = nextDay(date)) dates.push(date);
    for (let index = 0; index < dates.length; index += 4) {
      const part = dates.slice(index, index + 4);
      const closed = await Promise.all(part.map(async date => { try { return Boolean(await load(date)); } catch { return true; } }));
      missing.push(...part.filter((date, order) => !closed[order]));
    }
    return missing;
  }
  const unclosedRatioLabel = dates => dates.length ? `혼소율 마감 (${dates.map(label).join(", ")}) · 마감하지 않은 날은 혼소율 표가 빈칸으로 나갑니다` : "";

  const api = { version: "20261229-v1", steamWarning, coalWarning, folderWarning, autoDateWarning, sameAsDay, blankCards, solarStateWarning, unclosedRatioDays, unclosedRatioLabel };
  if (typeof module === "object" && module.exports) { module.exports = api; return; }
  if (!root?.document || root.morningMeetingChecks) return;

  const doc = root.document;
  const byId = id => doc.getElementById(id);

  /* 카드 줄 안의 작은 표시(증기 카드의 '새벽 4시쯤 올라옴'과 같은 모양)와 확인할 글의 색 */
  const style = doc.createElement("style");
  style.id = "morningMeetingChecksStyle";
  style.textContent = `
    .morning-meeting-check-chip { flex: 0 0 auto; margin-left: auto; margin-right: 6px; padding: 1px 6px; border-radius: 9px;
      background: #e0ecfb; color: #2b5c93; font-size: 9px; font-style: normal; font-weight: 800; line-height: 1.5; white-space: nowrap; }
    .morning-meeting-check-chip[hidden] { display: none; }
    @media (max-width: 1199px) { .morning-meeting-check-chip > span { display: none; } }
    @media (max-width: 900px) { .morning-meeting-check-chip { display: none; } }
    html body #efficiencyTeamModal #efficiencyMorningMeetingView #efficiencyMorningMeetingMessage.has-check,
    html body #efficiencyTeamModal #efficiencyMorningMeetingView #efficiencyMorningMeetingWeekendStatus.is-check,
    html body #efficiencyTeamModal #efficiencyMorningMeetingAutoPreview .efficiency-morning-meeting-boiler-card__footer > span.is-check { color: #a8460b !important; font-weight: 800; }`;
  (doc.head || doc.documentElement)?.appendChild(style);
  const uploadState = () => root.efficiencyMorningMeetingUploadState || {};
  const autoDate = () => text(byId("efficiencyMorningMeetingWaterPanel")?.dataset.morningMeetingAutoBaseDate);

  /* 회의자료에 들어갈 날짜: 주말·연휴는 종료일, 평일은 업무내용 기준일 */
  function period() {
    let weekend = null;
    try { weekend = root.getEfficiencyMorningMeetingWeekendMode?.(); } catch { weekend = null; }
    const on = weekend?.enabled === true;
    let work = "";
    try { work = text(root.getEfficiencyMorningMeetingWorkDate?.()); } catch { work = ""; }
    return on
      ? { base: text(weekend.endDate), start: text(weekend.startDate), end: text(weekend.endDate) }
      : { base: isDate(work) ? work : text(uploadState().workDate), start: "", end: "" };
  }

  const coalMessage = dates => coalWarning((uploadState().coalAnalysisResults || []).map(item => item?.workDate), dates);
  const folderMessage = base => isDate(base)
    ? folderWarning(byId("efficiencyMorningMeetingOutputFolderStatus")?.textContent, nextDay(base)) : "";

  /* 하단 안내에 보여 줄 것. 자료 분석을 한 뒤에만 부른다. */
  function messages() {
    const dates = period();
    const forgotten = root.isEfficiencyMorningMeetingWeekendForgotten?.() === true && isDate(dates.base)
      ? `${label(dates.base)}은 쉬는 날입니다. [주말]을 켜야 쉰 날을 모두 모읍니다.` : "";
    return [forgotten, autoDateWarning(autoDate(), dates.base), coalMessage(dates), folderMessage(dates.base)].filter(Boolean);
  }

  /* 최종 엑셀 만들기 전 확인창에 넣을 것. 자동 수치 날짜는 따로 먼저 묻는다. */
  function finalItems(values, { solarState = "" } = {}) {
    const dates = period();
    return [
      ["coal-date", coalMessage(dates)],
      ["steam-sales", steamWarning(values)],
      ["solar-state", solarStateWarning(solarState, values)],
      ["output-folder", folderMessage(dates.base)],
      // 참고만 할 것(soft)은 다른 이유로 창이 뜰 때만 함께 보여 준다.
      ["boiler-day", boilerSame().map(name => `${name} 온도가 D/S 일지와 같습니다.`).join(" "), true]
    ].filter(([, message]) => message).map(([key, message, soft]) => ({ key, label: message, ...(soft ? { soft: true } : {}) }));
  }

  /* 온도 카드 아래 줄: 어느 호기가 D/S 일지와 똑같은지 */
  function boilerSame() {
    const current = uploadState().boilerTemperatures, day = uploadState().shiftPart?.boilerDay;
    return current && day && current.userEdited !== true && isDate(day.reportDate) && day.reportDate === text(current.reportDate)
      ? sameAsDay(current, day) : [];
  }
  function renderBoiler() {
    const line = doc.querySelector("#efficiencyMorningMeetingAutoPreview .efficiency-morning-meeting-boiler-card__footer > span");
    if (!line) return;
    const same = boilerSame();
    const next = same.length
      ? `${same.join("·")} 온도가 D/S 일지와 같습니다. N/S 일지에 새로 적었으면 [BO1·BO2 일지 재조회]를 누르세요.`
      : "현재 N/S BO1·BO2 운전현황에서 자동 입력";
    if (text(line.textContent) !== next) line.textContent = next;
    line.classList.toggle("is-check", same.length > 0);
  }

  /* 수처리 카드의 '순수 생산 / 사용' 줄에 작은 표시를 붙인다. */
  const CHIP_ID = "morningMeetingWaterBalanceChip";
  function renderWater() {
    const value = byId("efficiencyMorningMeetingAutoWaterDemiFlow");
    if (!value?.parentElement) return;
    const water = uploadState().waterTreatment;
    const ois = number(water?.pureWaterUsageOis);
    const show = ois !== null && text(water?.sourceDate || water?.targetDate) === autoDate() && !/^-/.test(text(value.textContent));
    let chip = byId(CHIP_ID);
    if (!show) { if (chip && !chip.hidden) chip.hidden = true; return; }
    if (!chip) {
      chip = doc.createElement("em");
      chip.id = CHIP_ID;
      chip.className = "morning-meeting-check-chip";
      chip.innerHTML = "<span>재고로 </span>계산";   // 좁은 화면에서는 줄 이름이 잘리지 않게 짧게
      value.parentElement.insertBefore(chip, value);
    }
    const title = `OIS에는 순수 사용이 ${ois.toLocaleString("ko-KR")}로 나옵니다. 그날 순수 생산이 아직 반영되지 않은 값이라, 전날 재고 + 생산 - 재고로 다시 계산했습니다.`;
    if (chip.title !== title) chip.title = title;
    if (chip.hidden) chip.hidden = false;
  }

  /* 최종 엑셀의 누락 안내 한 줄(없으면 null) */
  async function unclosedRatioItem(start, end) {
    const provider = root.morningMeetingClosedCofiring;
    const load = typeof provider?.loadSavedForWorkbook === "function" ? date => provider.loadSavedForWorkbook(date, { force: true }) : null;
    const message = unclosedRatioLabel(await unclosedRatioDays(start, end, load));
    return message ? { key: "holiday-cofiring", label: message } : null;
  }

  root.morningMeetingChecks = Object.freeze({ ...api, messages, finalItems, unclosedRatioItem, renderWater, renderBoiler });
})(typeof window === "object" ? window : null);
