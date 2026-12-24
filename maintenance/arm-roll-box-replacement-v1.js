/* ARM_ROLL_REPLACEMENT_V1 (2026-12-25)
 * BOX 교체일 판단. PC(script.js)와 휴대폰(mobile-runtime-v14.js)이 함께 쓴다.
 *
 * 2026-10~12 일지로 확인한 규칙
 *  1. 현장은 레벨 옆에 교체일을 "(12/22 교체)"처럼 적는다 → 이 날짜를 교체일로 쓴다.
 *     야간 일지는 다음 날 새벽 교체라 일지 날짜보다 하루 뒤로 적는다. "2일 교체 예정" 같은 계획은 읽지 않는다.
 *  2. 업무내용의 "교체 완료·교체 실시"는 하루 안에 적어 둔 교체일이 있으면 같은 교체로 본다.
 *  3. 적은 것이 없으면 30%p 이상 떨어지고 떨어진 뒤가 20% 이하일 때만 교체로 본다.
 *     (12/14 2호기 90% → 60%는 교체가 아니었다)
 */
(function installArmRollBoxReplacement(root) {
  "use strict";

  const DROP = 30;
  const AFTER_LEVEL = 20;
  const dayDiff = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);
  const near = (first, second) => Math.abs(dayDiff(first, second)) <= 1;
  const isDate = value => {
    const time = Date.parse(value);
    return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
  };

  /* "② Arm Roll Box LV 0% (12/22 교체)" → 2026-12-22. 읽을 수 없거나 예정이면 "" */
  function noteDate(sourceText, logDate, level) {
    const match = String(sourceText || "").normalize("NFKC")
      .match(/\(\s*(\d{1,2})\s*[/.]\s*(\d{1,2})\s*(?:일\s*)?교체\s*(?:완료|실시|함|됨)?\s*(?=[),])/);
    if (!match || !isDate(logDate)) return "";
    const monthDay = `${match[1].padStart(2, "0")}-${match[2].padStart(2, "0")}`;
    const year = Number(logDate.slice(0, 4));
    // 1월 일지의 (12/30 교체)처럼 해가 바뀐 날짜는 일지와 가장 가까운 해로 읽는다.
    const date = [year - 1, year, year + 1].map(value => `${value}-${monthDay}`).filter(isDate)
      .sort((a, b) => Math.abs(dayDiff(logDate, a)) - Math.abs(dayDiff(logDate, b)))[0] || "";
    if (!date) return "";
    const ahead = dayDiff(logDate, date);
    return ahead > 1 || (ahead === 1 && Number(level) > AFTER_LEVEL) ? "" : date;
  }

  function findEvents({ timeline = [], textEvents = [], series = [] }) {
    const events = series.flatMap(item => {
      const records = timeline.filter(record => record.seriesKey === item.key)
        .sort((a, b) => a.date.localeCompare(b.date) || Number(a.shift === "NS") - Number(b.shift === "NS"));
      const found = [];
      const add = (record, date, extra) => found.push({
        target: item.key, baseTarget: item.target, unit: item.unit, role: item.role, date,
        detectionType: "confirmed", logId: record.logId, shift: record.shift, author: record.author, ...extra
      });

      const mistyped = new Set();
      records.forEach((record, index) => {
        const date = noteDate(record.sourceText, record.date, record.level);
        if (!date || mistyped.has(date) || found.some(event => event.date === date)) return;
        // 교체 이틀 안에 레벨은 거의 그대로인데 날짜만 하루씩 바뀐 것은 잘못 적은 것으로 본다(10/6 → 10/7 → 10/8 2호기).
        const previous = records[index - 1];
        const justReplaced = found.some(event => dayDiff(event.date, date) > 0 && dayDiff(event.date, date) <= 2);
        if (previous && near(record.date, date) && justReplaced && record.level > previous.level - 10) {
          mistyped.add(date);
          return;
        }
        add(record, date, { detectionReason: "note-date", sourceText: record.sourceText });
      });

      textEvents.filter(event => event.target === item.key).forEach(event => {
        if (!found.some(other => near(other.date, event.date))) found.push({ ...event });
      });

      records.forEach((record, index) => {
        const previous = records[index - 1];
        if (!previous || record.level >= previous.level || record.level > AFTER_LEVEL) return;
        const written = noteDate(record.sourceText, record.date, record.level);
        const same = found.find(event => event.date === written) || found.find(event => event.date === record.date) ||
          found.find(event => near(event.date, record.date));
        if (same) {
          // 교체 직전 레벨은 교체 전 마지막 기록에서 가져온다.
          same.preLevel = same.preLevel ?? previous.level;
          return;
        }
        if (record.level - previous.level > -DROP) return;
        add(record, record.date, {
          detectionReason: "level-drop", preLevel: previous.level,
          sourceText: `수치가 크게 줄어 교체로 봄 · 직전 ${previous.level}% → ${record.level}%`
        });
      });
      return found;
    });
    return events.sort((a, b) => a.target.localeCompare(b.target) || a.date.localeCompare(b.date));
  }

  const api = Object.freeze({ version: "20261225-v1", noteDate, findEvents });
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.GSArmRollBoxReplacement = api;
})(typeof window !== "undefined" ? window : globalThis);
