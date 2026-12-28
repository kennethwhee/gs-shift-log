/* LIME_ENTRY_CHECK_V1 (2026-12-29)
 * 석회석·소석회 입고를 적을 때 PC와 휴대폰이 함께 쓰는 확인.
 *  1) 지난 날짜에는 지금 시각을 채우지 않는다. 실제 입고 시각을 적게 한다.
 *     (자정을 넘겨 전날 입고를 적으면 '00:57'처럼 등록한 시각이 입고 시각으로 남았다)
 *  2) 그날 이미 등록된 입고를 입력 창에 보여 준다.
 *  3) 톤수가 평소와 많이 다르거나, 같은 차로 보이는 기록이 있거나, 아직 오지 않은 시각이면 저장 전에 묻는다. 막지는 않는다.
 *  4) 적던 내용이 있으면 닫기 전에 묻는다(고형연료와 같은 말).
 */
(function (root, factory) {
  "use strict";
  const api = factory(root);
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.GSLimeEntryCheck = api;
})(typeof window === "object" ? window : globalThis, function (root) {
  "use strict";

  // 실제 기록(2026-07-01 ~ 12-28): 석회석 27.62~33.47 t(두 대를 한 줄에 적은 60 t 두 건 제외), 소석회 25.44~31.29 t
  const USUAL = {
    limestone: { min: 20, max: 40, note: "석회석은 보통 차 한 대에 27~34 t입니다." },
    hydrated: { min: 20, max: 40, note: "소석회는 지금까지 차 한 대에 25~32 t이었습니다." }
  };
  const SAME_TRUCK_MINUTES = 15; // 같은 호기에 따로 들어온 두 차의 가장 짧은 간격은 20분이었다
  const AHEAD_MINUTES = 10; // PC 시계가 조금 빠른 정도는 묻지 않는다

  const pad = value => String(value).padStart(2, "0");
  const text = value => String(value ?? "").trim();
  const isDate = value => /^\d{4}-\d{2}-\d{2}$/.test(text(value));
  const isTime = value => /^([01]\d|2[0-3]):[0-5]\d$/.test(text(value));
  const dateText = (now = new Date()) => [now.getFullYear(), pad(now.getMonth() + 1), pad(now.getDate())].join("-");
  const timeText = (now = new Date()) => `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const minuteOf = value => (isTime(value) ? Number(value.slice(0, 2)) * 60 + Number(value.slice(3)) : NaN);
  const escapeHtml = value => text(value).replace(/[&<>"']/g, mark => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[mark]);

  function dayLabel(date) {
    if (!isDate(date)) return "";
    const [year, month, day] = date.split("-").map(Number);
    return `${month}/${day}(${"일월화수목금토"[new Date(year, month - 1, day).getDay()]})`;
  }

  function tonsText(value) {
    return `${Number(value).toLocaleString("ko-KR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} t`;
  }

  /* 오늘이면 지금 시각, 다른 날이면 비워 둔다. */
  function defaultTime(date, now = new Date()) {
    return date === dateText(now) ? timeText(now) : "";
  }

  function readTime(raw) {
    const value = text(raw).replace(/\s+/g, "");
    const match = value.match(/^(\d{1,2}):(\d{2})$/) || value.match(/^(\d{1,2})(\d{2})$/);
    const time = match ? `${pad(match[1])}:${match[2]}` : "";
    return isTime(time) ? time : "";
  }

  /* 3010 → 30.10. 숫자만 서너 자리면 소수점 둘째 자리까지 적은 것으로 본다. */
  function readTons(raw) {
    const value = text(raw).replace(/\s+/g, "").replace(",", ".");
    let tons = NaN;
    if (/^\d{3,4}$/.test(value)) tons = Number(value) / 100;
    else if (/^\d{1,2}(?:\.\d{1,2})?$/.test(value)) tons = Number(value);
    return tons >= 0.01 && tons <= 99.99 ? Math.round(tons * 100) / 100 : null;
  }

  const plain = item => ({
    id: text(item?.id),
    date: text(item?.receiptDate ?? item?.receipt_date),
    time: text(item?.receiptTime ?? item?.receipt_time),
    unitNo: Number(item?.unitNo ?? item?.unit_no) || null,
    tons: Number(item?.quantityTon ?? item?.quantity_ton)
  });

  /* 저장하기 전에 물을 것들. 없으면 빈 목록. */
  function questions(entry, { before = null, sameDay = [], now = new Date() } = {}) {
    const asks = [];
    const usual = USUAL[entry.kind];
    const next = plain(entry);
    const old = before ? plain(before) : null;
    const tonsChanged = !old || Math.abs(old.tons - next.tons) > 0.0049;
    const moved = tonsChanged || old.date !== next.date || old.time !== next.time || (entry.kind === "limestone" && old.unitNo !== next.unitNo);

    if (usual && tonsChanged && (next.tons < usual.min || next.tons > usual.max)) {
      asks.push(`입고량이 ${tonsText(next.tons)}로 적혀 있습니다.\n${usual.note}`);
    }
    if (!moved) return asks;

    const others = sameDay.map(plain).filter(item => item.date === next.date && (!old || item.id !== old.id));
    const twin = entry.kind === "limestone"
      ? others.find(item => item.unitNo === next.unitNo &&
          (Math.abs(item.tons - next.tons) < 0.005 || Math.abs(minuteOf(item.time) - minuteOf(next.time)) < SAME_TRUCK_MINUTES))
      : others[0];
    if (twin) {
      asks.push(entry.kind === "limestone"
        ? `${dayLabel(next.date)} ${next.unitNo}호기에 비슷한 입고가 이미 있습니다: ${twin.time} · ${tonsText(twin.tons)}\n한 대를 두 번 적는 것이 아닌지 확인해 주세요.`
        : `${dayLabel(next.date)}에 소석회 입고가 이미 있습니다: ${twin.time} · ${tonsText(twin.tons)}\n한 대를 두 번 적는 것이 아닌지 확인해 주세요.`);
    }

    if (isDate(next.date) && isTime(next.time)) {
      const [year, month, day] = next.date.split("-").map(Number);
      const at = new Date(year, month - 1, day, Number(next.time.slice(0, 2)), Number(next.time.slice(3)));
      if (at.getTime() > now.getTime() + AHEAD_MINUTES * 60000) asks.push(`입고 일시가 지금보다 뒤입니다: ${dayLabel(next.date)} ${next.time}`);
    }
    return asks;
  }

  function approve(entry, context = {}) {
    const asks = questions(entry, context);
    return !asks.length || root.confirm(`${asks.join("\n\n")}\n\n이대로 ${context.before ? "저장" : "등록"}할까요?`);
  }

  function mayClose(changed) {
    return !changed || root.confirm("적던 내용이 있습니다. 저장하지 않고 닫을까요?");
  }

  /* 입력 창 하나의 날짜·시각과 '그날 이미 등록된 입고'를 맡는다.
     load(date)는 그날(또는 그달)의 기록을 읽어 돌려준다. */
  function createDay({ kind, dateInput, timeInput, host, load }) {
    let isNew = true;
    let ownId = "";
    let autoTime = false; // 시각을 화면이 채웠고 사람이 손대지 않았다
    let turn = 0;
    let shown = { date: "", items: null };

    const date = () => text(dateInput?.value);

    function render() {
      if (!host) return;
      const day = date();
      if (!isNew || !isDate(day)) {
        host.hidden = true;
        host.innerHTML = "";
        return;
      }
      const past = day < dateText();
      const items = shown.date === day ? shown.items : null;
      const list = !items ? "" : !items.length
        ? `<p class="lime-entry-day__head">${escapeHtml(dayLabel(day))} 등록된 입고가 아직 없습니다.</p>`
        : `<p class="lime-entry-day__head">${escapeHtml(dayLabel(day))} 이미 등록된 입고 ${items.length}건</p>
           <ul>${items.map(item => `<li class="${item.unitNo ? `is-unit-${item.unitNo}` : ""}">${item.unitNo ? `<b>${item.unitNo}호기</b> ` : ""}${escapeHtml(item.time)} · ${escapeHtml(tonsText(item.tons))}</li>`).join("")}</ul>`;
      const note = past ? '<p class="lime-entry-day__note">지난 날짜입니다. 실제 입고 시각을 적어 주세요.</p>' : "";
      host.innerHTML = note + list;
      host.hidden = !host.innerHTML;
    }

    async function read(day) {
      const mine = ++turn;
      const rows = (await load(day)).map(plain).filter(item => item.date === day).sort((a, b) => a.time.localeCompare(b.time));
      if (mine === turn) {
        shown = { date: day, items: rows };
        render();
      }
      return rows;
    }

    function refresh() {
      const day = date();
      render();
      if (isDate(day)) read(day).catch(error => console.warn("그날 입고 확인 실패:", error));
    }

    dateInput?.addEventListener("change", () => {
      if (isNew && timeInput && (autoTime || !text(timeInput.value))) {
        timeInput.value = defaultTime(date());
        autoTime = Boolean(timeInput.value);
      }
      refresh();
    });
    timeInput?.addEventListener("input", () => { autoTime = false; });

    return Object.freeze({
      /* known: 화면에 이미 있는 기록이면 기다리지 않고 바로 보여 준다. */
      open({ id = "", known = null } = {}) {
        ownId = text(id);
        isNew = !ownId;
        autoTime = isNew && Boolean(text(timeInput?.value));
        shown = known && Array.isArray(known.items) ? { date: known.date, items: known.items.map(plain).filter(item => item.date === known.date).sort((a, b) => a.time.localeCompare(b.time)) } : { date: "", items: null };
        refresh();
      },
      close() {
        turn += 1;
        shown = { date: "", items: null };
        if (host) { host.hidden = true; host.innerHTML = ""; }
      },
      /* 시각을 손대지 않았으면 등록하는 순간의 시각을 쓴다. */
      time() {
        if (autoTime && isNew && date() === dateText()) return timeText();
        return readTime(timeInput?.value);
      },
      /* 저장 직전에 그날 기록을 다시 읽어 묻는다. 늦거나 실패하면 창에 보이던 목록으로 묻는다(저장을 막지 않는다). */
      async approve(entry, before = null) {
        const day = text(entry.receiptDate);
        const waited = await Promise.race([
          read(day).catch(() => null),
          new Promise(resolve => root.setTimeout(() => resolve(null), 2500))
        ]);
        const sameDay = waited || (shown.date === day ? shown.items : null) || [];
        return approve({ ...entry, kind }, { before, sameDay: sameDay.map(item => ({ id: item.id, receiptDate: item.date, receiptTime: item.time, unitNo: item.unitNo, quantityTon: item.tons })) });
      }
    });
  }

  /* 휴대폰의 빠른 등록 창에 날짜·시각 칸을 넣는다. 이미 있으면 그대로 돌려준다. */
  function quickFields(modal, prefix) {
    const body = modal?.querySelector(".limestone-manual-entry-modal__body");
    if (!body) return null;
    let box = body.querySelector(".lime-entry-when");
    if (!box) {
      box = root.document.createElement("div");
      box.className = "lime-entry-when";
      box.innerHTML = `
        <label for="${prefix}Date"><span>입고일자</span><input type="date" id="${prefix}Date"></label>
        <label for="${prefix}Time"><span>입고시간</span><input type="text" id="${prefix}Time" inputmode="numeric" maxlength="5" autocomplete="off" placeholder="예: 1740"></label>`;
      const host = root.document.createElement("div");
      host.className = "lime-entry-day";
      host.hidden = true;
      const helper = body.querySelector(".limestone-manual-entry-modal__helper");
      if (helper) helper.after(box, host); else body.append(box, host);
      const time = box.querySelector("input[type=text]");
      time.addEventListener("blur", () => { const value = readTime(time.value); if (value) time.value = value; });
    }
    return { date: box.querySelector("input[type=date]"), time: box.querySelector("input[type=text]"), host: box.nextElementSibling };
  }

  return Object.freeze({
    version: "20261229-v1",
    USUAL, dateText, timeText, dayLabel, tonsText, defaultTime, readTime, readTons,
    questions, approve, mayClose, createDay, quickFields
  });
});
