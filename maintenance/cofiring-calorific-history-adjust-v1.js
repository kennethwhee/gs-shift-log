(() => {
  "use strict";

  /* COFIRING CALORIFIC HISTORY ADJUST V1 R1 */
  const ROOT_SELECTOR = "[data-cofiring-draft-root]";
  const API = "/api/cofiring-calculation-settings";
  const BUTTON_ID = "cfvCalorificHistoryAdjustButton";
  const MODAL_ID = "cfvCalorificHistoryAdjustModal";
  const TABLE_CLASS = "cfv-cal-history-fullwidth-v1";
  const FUELS = [
    { key: "coal", label: "Coal" },
    { key: "bio", label: "Bio" },
    { key: "organic", label: "유기성" },
    { key: "manure", label: "축분" },
    { key: "forest", label: "미이용산림" }
  ];

  let loadedSettings = null;
  let loadedEffectiveDate = "";
  let previousBodyOverflow = "";
  let lockEffectiveDate = false;
  // 적용 시작일을 바꿔도 직접 입력한 값은 지우지 않는다.
  let editedByOperator = false;
  // 저장된 발열량은 적용일마다 10% 안에서 움직였다. 그보다 크게 바뀌면 자릿수·칸 실수인지 한 번 묻는다.
  const LARGE_CHANGE = 0.1;
  // COFIRING_CALORIFIC_HISTORY_MANAGE_V2

  function textOf(node) {
    return String(node?.textContent || "").replace(/\s+/g, " ").trim();
  }

  function authHeaders() {
    return typeof window.getShiftLogAuthHeaders === "function"
      ? window.getShiftLogAuthHeaders()
      : {};
  }

  function koreanToday() {
    return new Date(Date.now() + 9 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);
  }

  function requestId() {
    if (window.crypto?.randomUUID) return window.crypto.randomUUID();
    return `cfv-cal-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }

  function validDate(value) {
    return /^20\d{2}-\d{2}-\d{2}$/.test(String(value || ""));
  }

  function findHistoryTitle(root) {
    return Array.from(root.querySelectorAll("strong,h2,h3"))
      .find((node) => textOf(node) === "발열량 저장 이력") || null;
  }

  function findHistoryPanel(root) {
    const title = findHistoryTitle(root);
    if (!title) return null;

    return (
      title.closest("section") ||
      title.closest(".cfv12-history-panel") ||
      title.parentElement?.parentElement ||
      null
    );
  }

  function findHistoryHeader(panel) {
    if (!panel) return null;
    const title = Array.from(panel.querySelectorAll("strong,h2,h3"))
      .find((node) => textOf(node) === "발열량 저장 이력");
    if (!title) return null;

    return (
      title.closest(".cfv12-history-head") ||
      title.closest(".cfv12-history-header") ||
      title.parentElement?.parentElement ||
      null
    );
  }

  function findRefreshButton(panel) {
    if (!panel) return null;

    const explicit =
      panel.querySelector("[data-cfv12-refresh]") ||
      panel.querySelector("[data-cfv-settings-history-refresh]");

    if (explicit) return explicit;

    return Array.from(panel.querySelectorAll("button"))
      .find((button) => textOf(button) === "새로고침") || null;
  }

  function removeTrailingBlankColumn(table) {
    const headerRow = table.tHead?.rows?.[table.tHead.rows.length - 1] || null;
    if (!headerRow) return;

    while (headerRow.cells.length > 6) {
      const lastIndex = headerRow.cells.length - 1;
      const lastHeader = headerRow.cells[lastIndex];
      const headerText = textOf(lastHeader);

      const bodyRows = Array.from(table.tBodies || [])
        .flatMap((tbody) => Array.from(tbody.rows || []));

      const trailingCells = bodyRows
        .map((row) => row.cells?.[lastIndex] || null)
        .filter(Boolean);

      const hasVisibleContent = trailingCells.some((cell) => {
        const text = textOf(cell);
        const visibleControl = Array.from(
          cell.querySelectorAll("button,a,input,select,textarea")
        ).some((control) => {
          const style = window.getComputedStyle(control);
          return (
            style.display !== "none" &&
            style.visibility !== "hidden" &&
            !control.hidden
          );
        });

        return Boolean(text || visibleControl);
      });

      if (headerText || hasVisibleContent) break;

      lastHeader.remove();
      for (const cell of trailingCells) {
        cell.remove();
      }
    }
  }

  function normalizeHistoryTable(panel) {
    if (!panel) return;

    const table = panel.querySelector("table");
    if (!table || table.classList.contains("cfv-cal-native-history")) return;

    table.classList.add(TABLE_CLASS);
    const wrap = table.parentElement;
    wrap?.classList.add("cfv-cal-history-wrap-v1");

    removeTrailingBlankColumn(table);

    const headerRow = table.tHead?.rows?.[table.tHead.rows.length - 1] || null;
    const cellCount = headerRow?.cells?.length || 0;

    for (const old of Array.from(table.querySelectorAll(":scope > colgroup"))) {
      old.remove();
    }

    if (cellCount === 6) {
      const colgroup = document.createElement("colgroup");
      colgroup.className = "cfv-cal-history-colgroup-v1";

      for (let i = 0; i < 6; i += 1) {
        colgroup.append(document.createElement("col"));
      }

      table.insertBefore(colgroup, table.firstChild);
    }

    table.style.setProperty("width", "100%", "important");
    table.style.setProperty("min-width", "100%", "important");
    table.style.setProperty("max-width", "none", "important");
  }

  function createAdjustButton() {
    const button = document.createElement("button");
    button.id = BUTTON_ID;
    button.type = "button";
    button.className = "cfv-cal-history-adjust-button-v1";
    button.textContent = "발열량 조정";
    button.addEventListener("click", () => {
      void openModal();
    });
    return button;
  }

  function enhanceHeader(panel) {
    const header = findHistoryHeader(panel);
    const refresh = findRefreshButton(panel);
    if (!header || !refresh) return;

    let controls = header.querySelector(".cfv-cal-history-actions-v1");
    if (!controls) {
      controls = document.createElement("span");
      controls.className = "cfv-cal-history-actions-v1";
      refresh.insertAdjacentElement("beforebegin", controls);
    }

    if (refresh.parentElement !== controls) {
      controls.append(refresh);
    }

    let adjust = controls.querySelector(`#${BUTTON_ID}`);
    if (!adjust) {
      adjust = createAdjustButton();
      controls.insertBefore(adjust, refresh);
    }
  }

  function enhance() {
    // Login-safe: do nothing until the co-firing UI exists.
    const root = document.querySelector(ROOT_SELECTOR);
    if (!root) return false;

    const panel = findHistoryPanel(root);
    if (!panel) return false;

    panel.classList.add("cfv-cal-history-panel-v1");
    enhanceHeader(panel);
    normalizeHistoryTable(panel);
    return true;
  }

  function createModal() {
    let modal = document.getElementById(MODAL_ID);
    if (modal) return modal;

    modal = document.createElement("div");
    modal.id = MODAL_ID;
    modal.className = "cfv-cal-adjust-backdrop-v1";
    modal.hidden = true;

    modal.innerHTML = `
      <section class="cfv-cal-adjust-dialog-v1" role="dialog" aria-modal="true" aria-labelledby="cfvCalAdjustTitle">
        <header class="cfv-cal-adjust-head-v1">
          <div>
            <span class="cfv-cal-adjust-eyebrow-v1">CALORIFIC VALUE</span>
            <h3 id="cfvCalAdjustTitle">발열량 설정</h3>
            <p>적용 시작일부터 이후 날짜의 혼소율 계산에 사용합니다.<br>이미 마감한 날은 다시 마감해야 바뀝니다.</p>
          </div>
          <button type="button" class="cfv-cal-adjust-close-v1" data-cfv-cal-close aria-label="닫기">×</button>
        </header>

        <form class="cfv-cal-adjust-form-v1" data-cfv-cal-form>
          <label class="cfv-cal-adjust-date-v1">
            <span>적용 시작일</span>
            <input type="date" data-cfv-cal-date min="2021-01-01" required>
          </label>

          <div class="cfv-cal-adjust-grid-v1">
            ${FUELS.map((fuel) => `
              <label>
                <span>${fuel.label}</span>
                <span class="cfv-cal-adjust-input-wrap-v1">
                  <input
                    type="number"
                    min="1"
                    max="50000"
                    step="1"
                    inputmode="numeric"
                    data-cfv-cal-fuel="${fuel.key}"
                    ${fuel.key === "forest" ? "" : "required"}
                  >
                  <small>kcal/kg</small>
                </span>
              </label>
            `).join("")}
          </div>

          <div class="cfv-cal-adjust-current-v1" data-cfv-cal-current>
            현재 적용값을 불러오는 중입니다.
          </div>

          <div class="cfv-cal-adjust-error-v1" data-cfv-cal-error hidden></div>

          <footer class="cfv-cal-adjust-actions-v1">
            <button type="button" data-cfv-cal-cancel>취소</button>
            <button type="submit" class="is-primary" data-cfv-cal-save>저장</button>
          </footer>
        </form>
      </section>
    `;

    document.body.append(modal);

    modal.addEventListener("click", (event) => {
      if (event.target === modal || event.target.closest("[data-cfv-cal-close],[data-cfv-cal-cancel]")) {
        closeModal();
      }
    });

    modal.querySelector("[data-cfv-cal-date]")?.addEventListener("change", (event) => {
      const date = event.currentTarget.value;
      if (validDate(date)) void loadSettings(date, { keepEdited: true });
    });

    modal.querySelector(".cfv-cal-adjust-grid-v1")?.addEventListener("input", () => {
      editedByOperator = true;
    });

    modal.querySelector("[data-cfv-cal-form]")?.addEventListener("submit", (event) => {
      event.preventDefault();
      void saveSettings();
    });

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !modal.hidden) {
        closeModal();
      }
    });

    return modal;
  }

  function modalNodes() {
    const modal = createModal();
    return {
      modal,
      date: modal.querySelector("[data-cfv-cal-date]"),
      current: modal.querySelector("[data-cfv-cal-current]"),
      error: modal.querySelector("[data-cfv-cal-error]"),
      save: modal.querySelector("[data-cfv-cal-save]"),
      inputs: Object.fromEntries(
        FUELS.map(({ key }) => [
          key,
          modal.querySelector(`[data-cfv-cal-fuel="${key}"]`)
        ])
      )
    };
  }

  function setModalBusy(busy) {
    const { modal, date, save, inputs } = modalNodes();
    modal.classList.toggle("is-busy", Boolean(busy));
    if (date) date.disabled = Boolean(busy) || lockEffectiveDate;
    if (save) save.disabled = Boolean(busy);
    for (const input of Object.values(inputs)) {
      if (input) input.disabled = Boolean(busy);
    }
  }

  function showError(message = "") {
    const { error } = modalNodes();
    if (!error) return;
    error.textContent = String(message || "");
    error.hidden = !message;
  }

  function formatCurrentLine(date, settings) {
    const base = settings?.unit1 || settings?.unit2 || {};
    const values = {
      coal: Number(base?.coal?.calorific),
      bio: Number(base?.bio?.calorific),
      organic: Number(base?.organic?.calorific),
      manure: Number(base?.manure?.calorific)
    };

    const effective = loadedEffectiveDate || date || "기본값";
    return `현재 적용값: ${effective}부터 · Coal ${values.coal || "-"} / Bio ${values.bio || "-"} / 유기성 ${values.organic || "-"} / 축분 ${values.manure || "-"} / 미이용산림 ${base.forest?.calorific || "-"} kcal/kg`;
  }

  function writeModalSettings(date, settings) {
    const { current, inputs } = modalNodes();
    const base = settings?.unit1 || settings?.unit2 || {};

    for (const { key } of FUELS) {
      const value = Number(base?.[key]?.calorific);
      if (inputs[key]) {
        inputs[key].value = Number.isFinite(value) ? String(value) : "";
      }
    }

    if (current) {
      current.textContent = formatCurrentLine(date, settings);
    }
  }

  async function readJson(response, fallbackMessage) {
    let payload = null;
    try {
      payload = await response.json();
    } catch (_) {}

    if (!response.ok || payload?.ok !== true) {
      throw new Error(payload?.message || fallbackMessage);
    }

    return payload;
  }

  async function loadSettings(date, { keepEdited = false } = {}) {
    const { current } = modalNodes();
    if (!keepEdited) editedByOperator = false;
    showError("");
    setModalBusy(true);

    if (current) current.textContent = "현재 적용값을 불러오는 중입니다.";

    try {
      const url = `${API}?targetDate=${encodeURIComponent(date)}`;
      const response = await fetch(url, {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
        headers: {
          ...authHeaders(),
          Accept: "application/json"
        }
      });

      const payload = await readJson(
        response,
        "발열량 적용값을 불러오지 못했습니다."
      );

      if (!payload.settings) {
        throw new Error("적용할 발열량 값을 확인하지 못했습니다.");
      }

      loadedSettings = payload.settings;
      loadedEffectiveDate = String(payload.effectiveDate || "");
      if (editedByOperator) {
        if (current) current.textContent = `${formatCurrentLine(date, loadedSettings)} · 입력한 값은 그대로 두었습니다.`;
      } else {
        writeModalSettings(date, loadedSettings);
      }
    } catch (error) {
      loadedSettings = null;
      loadedEffectiveDate = "";
      showError(error?.message || "발열량 적용값을 불러오지 못했습니다.");
    } finally {
      setModalBusy(false);
    }
  }

  function readFuelValues() {
    const { inputs } = modalNodes();
    const output = {};

    for (const { key, label } of FUELS) {
      if (key === "forest" && !inputs[key]?.value) continue;
      const value = Number(inputs[key]?.value);
      if (!Number.isFinite(value) || value < 1 || value > 50000) {
        throw new Error(`${label} 발열량을 확인해 주세요.`);
      }
      output[key] = value;
    }

    return output;
  }

  function largeChanges(calorifics) {
    const base = loadedSettings?.unit1 || loadedSettings?.unit2 || {};
    return FUELS.filter(({ key }) => {
      const before = Number(base?.[key]?.calorific), after = calorifics[key];
      return before > 0 && after > 0 && Math.abs(after - before) / before > LARGE_CHANGE;
    }).map(({ key, label }) => `${label} ${Number(base[key].calorific).toLocaleString("ko-KR")} → ${calorifics[key].toLocaleString("ko-KR")}`);
  }

  function buildSettings(calorifics) {
    const source = loadedSettings || {};
    const settings = { unit1: {}, unit2: {} };

    for (const unit of ["unit1", "unit2"]) {
      for (const { key } of FUELS) {
        if (calorifics[key] === undefined) continue;
        const sourceCoefficient = Number(source?.[unit]?.[key]?.coefficient);
        const coefficient =
          Number.isFinite(sourceCoefficient) &&
          sourceCoefficient > 0 &&
          sourceCoefficient <= 100
            ? sourceCoefficient
            : 1;

        settings[unit][key] = {
          calorific: calorifics[key],
          coefficient
        };
      }
    }

    return settings;
  }

  // COFIRING_SETTINGS_RELOAD_V1: 저장한 값을 계산 화면의 칸에 직접 써 넣지 않는다. 계산 화면은 아래 알림을 받아
  // 지금 보고 있는 날짜에 적용되는 값을 서버에서 다시 읽는다(적용 시작일이 다른 날짜까지 바뀌지 않게).
  // COFIRING_ADJUSTMENT_CALORIFIC_LINK_V1
  function notifySettingsSaved(effectiveDate, settings) {
    try {
      const detail = { effectiveDate: String(effectiveDate || ''), settings };
      if (typeof window.CustomEvent === 'function') {
        window.dispatchEvent(new CustomEvent('cofiring:calorific-settings-saved', { detail }));
      } else if (typeof window.Event === 'function') {
        window.dispatchEvent(new Event('cofiring:calorific-settings-saved'));
      }
    } catch (_) {}
  }

  function refreshHistory() {
    const root = document.querySelector(ROOT_SELECTOR);
    const panel = root ? findHistoryPanel(root) : null;
    const refresh = findRefreshButton(panel);

    if (refresh && !refresh.disabled) {
      refresh.click();
    }

    for (const delay of [80, 250, 700]) {
      window.setTimeout(enhance, delay);
    }
  }

  async function saveSettings() {
    if (!document.querySelector(ROOT_SELECTOR)) return;

    const { date, save } = modalNodes();
    const effectiveDate = String(date?.value || "");

    if (!validDate(effectiveDate)) {
      showError("적용 시작일을 확인해 주세요.");
      return;
    }

    showError("");
    if (!loadedSettings) {
      showError("현재 적용값을 불러오지 못해 저장할 수 없습니다. 창을 닫고 다시 열어 주세요.");
      return;
    }
    let settings;
    try {
      const calorifics = readFuelValues();
      const changes = largeChanges(calorifics);
      if (changes.length && typeof window.confirm === "function" &&
          !window.confirm(`지금 적용값과 10% 넘게 다릅니다.\n${changes.join("\n")}\n이대로 저장할까요?`)) return;
      settings = buildSettings(calorifics);
    } catch (error) {
      showError(error?.message || "발열량을 확인해 주세요.");
      return;
    }

    setModalBusy(true);
    if (save) save.textContent = "저장 중...";

    try {

      const response = await fetch(API, {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: {
          ...authHeaders(),
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-ShiftLog-Client": "desktop"
        },
        body: JSON.stringify({
          effectiveDate,
          settings,
          requestId: requestId()
        })
      });

      const payload = await readJson(
        response,
        "발열량 설정을 저장하지 못했습니다."
      );

      const savedSettings = payload?.entry?.settings || settings;
      loadedSettings = savedSettings;
      loadedEffectiveDate = payload?.entry?.effectiveDate || effectiveDate;

      closeModal();
      refreshHistory();
      notifySettingsSaved(loadedEffectiveDate, savedSettings);
    } catch (error) {
      showError(error?.message || "발열량 설정을 저장하지 못했습니다.");
    } finally {
      if (save) save.textContent = "저장";
      setModalBusy(false);
    }
  }

  async function openModal(targetDate = "", options = {}) {
    const { modal, date } = modalNodes();
    showError("");
    lockEffectiveDate = options?.lockDate === true;

    previousBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.body.classList.add("is-cfv-cal-adjust-open");

    modal.hidden = false;
    date.value = validDate(targetDate) ? targetDate : koreanToday();

    await loadSettings(date.value);
    if (lockEffectiveDate) {
      modal.querySelector("[data-cfv-cal-fuel]")?.focus();
    } else {
      date.focus();
    }
  }

  function closeModal() {
    const modal = document.getElementById(MODAL_ID);
    if (!modal || modal.hidden) return;

    modal.hidden = true;
    lockEffectiveDate = false;
    document.body.classList.remove("is-cfv-cal-adjust-open");
    document.body.style.overflow = previousBodyOverflow;
    showError("");
  }

  window.CofiringCalorificHistoryAdjustV1 = Object.freeze({
    open: (targetDate = '', options = {}) => openModal(targetDate, options),
    close: () => closeModal(),
    reload: (targetDate = '') => loadSettings(validDate(targetDate) ? targetDate : koreanToday())
  });

  function scheduleEnhance() {
    window.setTimeout(enhance, 0);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", enhance, { once: true });
  } else {
    enhance();
  }

  // No MutationObserver: keep login/startup safe.
  document.addEventListener("click", scheduleEnhance, true);
  window.addEventListener("focus", scheduleEnhance);

  for (const delay of [120, 350, 800, 1500, 3000, 6000]) {
    window.setTimeout(enhance, delay);
  }
})();
