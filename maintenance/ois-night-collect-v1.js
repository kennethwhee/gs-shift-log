/* OIS_NIGHT_COLLECT_V1 (2026-12-25) — 자동수치 기록 화면의 "새벽 자동 수집" 버튼과 작은 창
 * 켜짐 여부와 최근 3일 자료를 언제 받았는지 보여 준다. 켜기/끄기는 최고관리자만 한다.
 * 여기서 OIS 조회를 시작하지 않는다. 조회는 서버가 회사 PC에 맡긴다(functions/_shared/ois-night-collect-v1.js).
 */
(function installOisNightCollectV1(global) {
  "use strict";

  const NAME = "새벽 자동 수집";
  const PC_LOST = 25 * 60000;
  const kst = value => new Date(Date.parse(value) + 9 * 3600000).toISOString();
  const md = date => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
  const weekday = date => "일월화수목금토"[new Date(`${date}T00:00:00Z`).getUTCDay()];
  const nextDay = date => new Date(Date.parse(`${date}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
  const clock = value => kst(value).slice(11, 16);
  /* 다음 날 받은 것은 시각만, 더 늦게 받은 것은 날짜도 */
  const stamp = (date, value) => kst(value).slice(0, 10) === nextDay(date) ? clock(value) : `${md(kst(value).slice(0, 10))} ${clock(value)}`;

  /* 자료 하나의 칸 글자. tone: done · user · wait · run · fail · none(흐린 글씨) */
  function cell(date, item, enabled) {
    if (item.state === "done") return { text: stamp(date, item.at), tone: item.auto ? "done" : "user" };
    if (item.state === "running") return { text: "조회 중", tone: "run" };
    if (item.state === "skipped") return { text: "비워 둠", tone: "none" };
    if (!enabled) return { text: "-", tone: "none" };
    if (item.state === "failed") return { text: "못 받음", tone: "fail" };
    if (item.state === "missed") return { text: "못 받음", tone: "none" };
    if (item.state === "waiting") return { text: `${clock(item.nextAt)} ${item.tries && item.message ? "다시" : "예정"}`, tone: "wait" };
    return { text: "곧 조회", tone: "wait" };
  }

  /* 켠 뒤로 회사 PC가 한동안 조용한가 */
  const pcLost = data => data.enabled &&
    Date.parse(data.now) - Math.max(Date.parse(data.agentSeenAt) || 0, Date.parse(data.changedAt) || 0) > PC_LOST;

  /* 버튼 한 줄 요약 */
  function summary(data) {
    if (!data.enabled) return { text: `${NAME} 꺼짐`, tone: "off" };
    const day = data.days[0];
    const count = state => day.items.filter(item => item.state === state).length;
    const missing = day.items.length - count("done") - count("skipped");
    if (missing === 0) return { text: `${NAME} · ${md(day.date)} 다 받음`, tone: "done" };
    if (pcLost(data)) return { text: `${NAME} · 회사 PC 연결 안 됨`, tone: "fail" };
    const lost = count("failed") + count("missed");
    if (lost) return { text: `${NAME} · ${md(day.date)} ${lost}개 못 받음`, tone: "fail" };
    return { text: `${NAME} · ${md(day.date)} ${day.items.length}개 중 ${day.items.length - missing}개 받음`, tone: "wait" };
  }

  /* 표 아래 안내 줄 */
  function notes(data) {
    const lines = [];
    if (!data.enabled) return lines;
    if (pcLost(data)) {
      const when = data.agentSeenAt ? `${md(kst(data.agentSeenAt).slice(0, 10))} ${clock(data.agentSeenAt)}부터 끊겼습니다` : "아직 없습니다";
      lines.push({ tone: "fail", text: `회사 PC 연결이 ${when}. 연결되면 빠진 자료를 이어서 받습니다.` });
    }
    for (const day of data.days) for (const item of day.items) {
      if (item.state === "failed") lines.push({ tone: "fail", text: `${md(day.date)} ${item.label}: ${item.message} (${item.tries}번 조회)` });
      if (item.state === "missed" && day === data.days[0]) lines.push({ tone: "fail", text: `${md(day.date)} ${item.label}: ${item.message}` });
    }
    return lines.slice(0, 4);
  }

  const api = Object.freeze({ version: "20261226-v3", cell, summary, notes });
  if (typeof module === "object" && module.exports) { module.exports = api; return; }
  const doc = global.document;
  if (!doc || global.GSOisNightCollect) return;
  global.GSOisNightCollect = api;

  const STYLE = `
#efficiencyTeamModal .ois-night{position:relative;display:inline-flex}
#efficiencyTeamModal .ois-night>button{display:inline-flex;align-items:center;gap:6px;min-height:30px!important;padding:0 11px!important;font-size:11px!important;font-weight:800;line-height:1;white-space:nowrap}
#efficiencyTeamModal .ois-night>button::before{content:"";width:7px;height:7px;border-radius:50%;background:#9aa8b8}
#efficiencyTeamModal .ois-night>button[data-tone=done]::before{background:#2c9a63}
#efficiencyTeamModal .ois-night>button[data-tone=wait]::before{background:#2f7fd1}
#efficiencyTeamModal .ois-night>button[data-tone=fail]::before{background:#d2493c}
#efficiencyTeamModal .ois-night__panel{position:absolute;z-index:60;top:calc(100% + 7px);right:0;width:404px;padding:14px 16px 13px;border:1px solid #c9d7e6;border-radius:12px;background:#fff;box-shadow:0 14px 34px rgba(24,52,86,.2);color:#24405f;font-size:12px;line-height:1.5;text-align:left;cursor:default}
#efficiencyTeamModal .ois-night__panel[hidden]{display:none}
#efficiencyTeamModal .ois-night__head{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:28px}
#efficiencyTeamModal .ois-night__head strong{color:#17324f;font-size:14px;font-weight:900}
#efficiencyTeamModal .ois-night__switch{display:inline-flex;align-items:center;gap:7px;padding:3px 0;border:0;background:none;color:#5b6f85;font-size:12px;font-weight:800;cursor:pointer}
#efficiencyTeamModal .ois-night__switch i{position:relative;width:34px;height:19px;border-radius:10px;background:#c3cfdb;transition:background .15s}
#efficiencyTeamModal .ois-night__switch i::after{content:"";position:absolute;top:2px;left:2px;width:15px;height:15px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.25);transition:left .15s}
#efficiencyTeamModal .ois-night__switch[aria-checked=true]{color:#1f7a4d}
#efficiencyTeamModal .ois-night__switch[aria-checked=true] i{background:#2c9a63}
#efficiencyTeamModal .ois-night__switch[aria-checked=true] i::after{left:17px}
#efficiencyTeamModal .ois-night__switch:disabled{opacity:.6;cursor:default}
#efficiencyTeamModal .ois-night__switch:focus-visible{outline:2px solid #2486ca;outline-offset:3px;border-radius:6px}
#efficiencyTeamModal .ois-night__panel p{margin:5px 0 10px;color:#5b6f85;font-size:11.5px;font-weight:600;word-break:keep-all}
#efficiencyTeamModal .ois-night__panel table{width:100%;border-collapse:collapse;table-layout:fixed}
#efficiencyTeamModal .ois-night__panel th,#efficiencyTeamModal .ois-night__panel td{height:27px;padding:0 4px;border-top:1px solid #e4ebf2;font-size:12px;text-align:center;font-variant-numeric:tabular-nums;white-space:nowrap}
#efficiencyTeamModal .ois-night__panel thead th{border-top:0;background:#edf4fb;color:#31567c;font-size:11.5px;font-weight:800}
#efficiencyTeamModal .ois-night__panel tbody th{padding-left:8px;color:#24405f;font-weight:800;text-align:left}
#efficiencyTeamModal .ois-night__panel td{color:#1d3a58;font-weight:700}
#efficiencyTeamModal .ois-night__panel td[data-tone=user]{color:#7d8da0;font-weight:600}
#efficiencyTeamModal .ois-night__panel td[data-tone=wait],#efficiencyTeamModal .ois-night__panel td[data-tone=run]{color:#2269b3}
#efficiencyTeamModal .ois-night__panel td[data-tone=fail]{color:#c0392b}
#efficiencyTeamModal .ois-night__panel td[data-tone=none]{color:#a3b0be}
#efficiencyTeamModal .ois-night__panel ul{margin:9px 0 0;padding:0;list-style:none}
#efficiencyTeamModal .ois-night__panel li{color:#b03a2e;font-size:11.5px;font-weight:600;word-break:keep-all;overflow-wrap:anywhere}
#efficiencyTeamModal .ois-night__foot{display:flex;justify-content:space-between;gap:10px;margin-top:9px;color:#7d8da0;font-size:11px;font-weight:600}
@media screen and (max-width:768px){#efficiencyTeamModal .ois-night{display:none}}`;

  const byId = id => doc.getElementById(id);
  const make = (tag, props = {}, ...children) => {
    const node = Object.assign(doc.createElement(tag), props);
    node.append(...children);
    return node;
  };
  const attrs = (node, values) => { for (const [key, value] of Object.entries(values)) node.setAttribute(key, value); return node; };

  let root = null;
  let button = null;
  let panel = null;
  let data = null;
  let timer = 0;
  let saving = false;

  async function request(init = {}) {
    const extra = init.body ? { "Content-Type": "application/json" } : {};
    const headers = typeof global.getShiftLogAuthHeaders === "function" ? global.getShiftLogAuthHeaders(extra) : extra;
    const response = await fetch("/api/ois-night-collect", { cache: "no-store", ...init, headers });
    const body = await response.json().catch(() => null);
    if (!response.ok || body?.ok !== true) throw new Error(body?.message || `${NAME} 상태를 불러오지 못했습니다.`);
    return body;
  }

  function render() {
    if (!button) return;
    const view = data ? summary(data) : { text: NAME, tone: "off" };
    button.textContent = view.text;
    button.dataset.tone = view.tone;
    if (panel.hidden) return;
    if (!data) { panel.replaceChildren(make("p", { textContent: "불러오는 중입니다." })); return; }

    const state = data.enabled ? "켜짐" : "꺼짐";
    const control = data.canEdit
      ? attrs(make("button", { type: "button", className: "ois-night__switch", disabled: saving, onclick: toggle }, state, make("i")), { role: "switch", "aria-checked": String(data.enabled), "aria-label": NAME })
      : make("span", { className: "ois-night__switch", textContent: state });
    const table = make("table", {},
      make("thead", {}, make("tr", {}, make("th", { textContent: "자료" }), ...data.days.map(day => make("th", { textContent: `${md(day.date)} ${weekday(day.date)}` })))),
      make("tbody", {}, ...data.days[0].items.map((item, index) => make("tr", {},
        attrs(make("th", { textContent: item.label }), { scope: "row" }),
        ...data.days.map(day => {
          const view = cell(day.date, day.items[index], data.enabled);
          const td = make("td", { textContent: view.text });
          td.dataset.tone = view.tone;
          if (view.tone === "user") td.title = "버튼을 눌러 받은 자료";
          return td;
        })))));
    const lines = notes(data);
    panel.replaceChildren(
      make("div", { className: "ois-night__head" }, make("strong", { textContent: NAME }), control),
      make("p", { textContent: "매일 밤 12시 20분에 어제 자료와 오늘 전력단가·날씨를 알아서 받아 둡니다. 수처리는 12시 45분, 증기 판매는 새벽 4시 20분에 받습니다." }),
      table,
      ...(lines.length ? [make("ul", {}, ...lines.map(line => make("li", { textContent: line.text })))] : []),
      make("div", { className: "ois-night__foot" },
        make("span", { textContent: "받은 시각 · 흐린 글씨는 버튼을 눌러 받은 것" }),
        make("span", { textContent: data.enabled && data.agentSeenAt && !pcLost(data) ? "회사 PC 연결됨" : "" }))
    );
  }

  async function load() {
    try {
      data = await request();
    } catch (error) {
      data = null;
      if (!panel.hidden) { render(); panel.replaceChildren(make("p", { textContent: String(error?.message || error) })); return; }
    }
    render();
  }

  async function toggle() {
    if (saving || !data) return;
    const turnOn = !data.enabled;
    const last = data.days[0].date;
    const first = data.days.at(-1).date;
    const approved = typeof global.showCompactConfirm !== "function" || await global.showCompactConfirm({
      title: `${NAME}을 ${turnOn ? "켤까요?" : "끌까요?"}`,
      message: turnOn
        ? `매일 밤 어제 자료를 알아서 받아 둡니다.\n지금 켜면 최근 3일(${md(first)} ~ ${md(last)})에 빠진 자료부터 받습니다.`
        : "끄면 버튼을 눌러 조회한 자료만 저장됩니다.",
      confirmText: turnOn ? "켜기" : "끄기", cancelText: "취소", multiline: true
    });
    if (!approved) return;
    saving = true;
    render();
    try {
      data = await request({ method: "POST", body: JSON.stringify({ enabled: turnOn }) });
      global.showToast?.(`${NAME}을 ${turnOn ? "켰습니다." : "껐습니다."}`);
    } catch (error) {
      global.showToast?.(String(error?.message || error), "error");
    } finally {
      saving = false;
      render();
    }
  }

  function open(show) {
    if (panel.hidden === !show) return;
    panel.hidden = !show;
    button.setAttribute("aria-expanded", String(show));
    global.clearInterval(timer);
    if (!show) return;
    render();
    void load();
    // 창을 열어 둔 동안만 30초마다 다시 읽는다.
    timer = global.setInterval(() => { if (doc.visibilityState === "visible" && root.isConnected) void load(); }, 30000);
  }

  function mount() {
    const refresh = byId("refreshEfficiencyMorningMeetingAutoHistoryButton");
    if (!refresh) return false;
    if (!byId("oisNightCollectStyle")) doc.head.append(make("style", { id: "oisNightCollectStyle", textContent: STYLE }));
    if (!root) {
      button = attrs(make("button", { type: "button", className: "secondary-button", id: "oisNightCollectButton", textContent: NAME }),
        { "aria-expanded": "false", "aria-controls": "oisNightCollectPanel" });
      panel = attrs(make("div", { id: "oisNightCollectPanel", className: "ois-night__panel", hidden: true }), { role: "dialog", "aria-label": NAME });
      root = make("div", { className: "ois-night" }, button, panel);
      button.addEventListener("click", () => open(panel.hidden));
      doc.addEventListener("pointerdown", event => {
        // 확인창을 누르는 동안에는 닫지 않는다.
        if (!panel.hidden && !root.contains(event.target) && byId("efficiencyMorningMeetingAutoHistoryView")?.contains(event.target)) open(false);
      });
      root.addEventListener("keydown", event => {
        if (event.key !== "Escape" || panel.hidden) return;
        event.stopPropagation();
        open(false);
        button.focus();
      });
    }
    if (refresh.previousElementSibling !== root) refresh.before(root);
    return true;
  }

  function start() {
    const view = byId("efficiencyMorningMeetingAutoHistoryView");
    if (!view) return;
    let shown = false;
    const sync = () => {
      const visible = !view.hidden && view.getAttribute("aria-hidden") !== "true";
      if (visible === shown) return;
      shown = visible;
      if (visible) { if (mount()) void load(); } else if (panel) open(false);
    };
    new MutationObserver(sync).observe(view, { attributes: true, attributeFilter: ["hidden", "aria-hidden"] });
    sync();
    byId("refreshEfficiencyMorningMeetingAutoHistoryButton")?.addEventListener("click", () => { if (root) void load(); });
  }

  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
})(typeof window !== "undefined" ? window : globalThis);
