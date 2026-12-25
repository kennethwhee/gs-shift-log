"use strict";

/* ===== SOLID_FUEL_REAL_PAGE_REDESIGN_V21 ===== */
(() => {
  const P = "sfr21";

  const norm = value =>
    String(value || "")
      .replace(/\s+/g, " ")
      .trim();

  const all = (root, selector = "*") =>
    root?.querySelectorAll
      ? Array.from(root.querySelectorAll(selector))
      : [];

  function exact(root, text, selector = "*") {
    return (
      all(root, selector)
        .filter(el => norm(el.textContent) === text)
        .sort(
          (a, b) =>
            a.querySelectorAll("*").length -
            b.querySelectorAll("*").length
        )[0] || null
    );
  }

  function starts(root, text, selector = "*") {
    return (
      all(root, selector)
        .filter(el => norm(el.textContent).startsWith(text))
        .sort(
          (a, b) =>
            a.querySelectorAll("*").length -
            b.querySelectorAll("*").length
        )[0] || null
    );
  }

  function climb(el, predicate, max = 14) {
    let node = el;

    for (let i = 0; node && i < max; i += 1) {
      if (predicate(node)) return node;
      node = node.parentElement;
    }

    return null;
  }

  function common(elements) {
    const list = elements.filter(el => el instanceof Element);

    if (!list.length) return null;

    let node = list[0];

    while (node && node !== document.documentElement) {
      if (
        list.every(
          el =>
            node === el ||
            node.contains(el)
        )
      ) {
        return node;
      }

      node = node.parentElement;
    }

    return null;
  }

  function direct(parent, descendant) {
    if (!parent || !descendant) return null;

    let node = descendant;

    while (node && node.parentElement !== parent) {
      node = node.parentElement;
    }

    return node?.parentElement === parent
      ? node
      : null;
  }

  function decorateFilter() {
    const month = exact(document, "월별", "button");
    const period = exact(document, "기간 지정", "button");
    const allButton = exact(document, "전체", "button");

    if (!month || !period || !allButton) return;

    const box = climb(
      month,
      node => {
        const text = norm(node.textContent);

        return (
          text.includes("월별") &&
          text.includes("기간 지정") &&
          text.includes("조회 월") &&
          text.includes("업체명") &&
          text.includes("차량번호") &&
          text.includes("통합 검색") &&
          text.includes("정렬") &&
          node.querySelectorAll("input,select").length >= 4
        );
      },
      10
    );

    if (!box) return;

    box.classList.add(`${P}-filter`);

    [month, period, allButton].forEach(button => {
      button.classList.add(`${P}-mode-button`);
    });

    const fields = [
      ["조회 월", "month"],
      ["업체명", "company"],
      ["차량번호", "vehicle"],
      ["통합 검색", "search"],
      ["정렬", "sort"]
    ];

    fields.forEach(([text, key]) => {
      const label = exact(
        box,
        text,
        "label,span,strong,b,div"
      );

      if (!label) return;

      label.classList.add(`${P}-field-label`);

      const field = climb(
        label,
        node => {
          if (node === box) return false;
          return Boolean(
            node.querySelector?.("input,select")
          );
        },
        6
      );

      if (!field) return;

      field.classList.add(`${P}-field`);
      field.dataset.sfr21Field = key;
    });

    all(box, "button").forEach(button => {
      const text = norm(button.textContent);

      if (text === "조회") {
        button.classList.add(`${P}-search-button`);
      }

      if (text === "초기화") {
        button.classList.add(`${P}-reset-button`);
      }
    });
  }

  function decorateKpi() {
    // Stable IDs keep the layout independent of the visible issue label.
    const group = document.querySelector(".summary-strip");
    const nodes = ["unloadKpi", "averageKpi", "troubleKpi", "abnormalKpi", "maxKpi"]
      .map(id => document.getElementById(id)?.closest("article")?.querySelector(":scope > span"));

    if (!group || nodes.some(node => !node)) return;

    const cards = [];

    nodes.forEach((node, index) => {
      const card = direct(group, node);

      if (!card || cards.includes(card)) return;

      cards.push(card);

      card.classList.add(`${P}-kpi-card`);
      card.dataset.sfr21Kpi = String(index + 1);

      node.classList.add(`${P}-kpi-label`);

      const leaves = all(
        card,
        "span,strong,b,small,div"
      ).filter(el => el.children.length === 0);

      const value = leaves.find(el => {
        const text = norm(el.textContent);

        return (
          /^-?\d+$/.test(text) ||
          /^\d+:\d+$/.test(text) ||
          text === "-"
        );
      });

      value?.classList.add(`${P}-kpi-value`);

      leaves.forEach(el => {
        const text = norm(el.textContent);

        if (
          text === "건" ||
          text === "평균" ||
          text === "최장"
        ) {
          el.classList.add(`${P}-kpi-unit`);
        }
      });
    });

    if (cards.length === 5) {
      group.classList.add(`${P}-kpi-grid`);
    }
  }

  function companyTable() {
    return (
      all(document, "table").find(table => {
        const text = norm(table.textContent);

        return (
          text.includes("업체") &&
          text.includes("건수") &&
          text.includes("평균") &&
          text.includes("최단") &&
          text.includes("최장") &&
          text.includes("이상")
        );
      }) || null
    );
  }

  function recordTable() {
    return (
      all(document, "table").find(table => {
        const text = norm(table.textContent);

        return (
          text.includes("No.") &&
          text.includes("날짜") &&
          text.includes("입고") &&
          text.includes("출고") &&
          text.includes("소요") &&
          text.includes("업체") &&
          text.includes("차량") &&
          text.includes("Silo") &&
          text.includes("비고") &&
          text.includes("관리")
        );
      }) || null
    );
  }

  function decorateReference() {
    const table = companyTable();

    if (table) {
      table.classList.add(`${P}-company-table`);
    }

    // SOLID_FUEL_LIST_RANGE_V1: 'Silo별 평균'이 비어 있을 때(1일 등) 아래 목록의 #A · #B 표시를 통계 카드로 잘못 꾸미지 않게 그 안에서만 찾는다.
    const siloStats = document.getElementById("siloStats");

    ["#A", "#B", "Day"].forEach(label => {
      const node = exact(
        siloStats,
        label,
        "strong,b,span,div"
      );

      if (!node) return;

      const card = climb(
        node,
        el => {
          const text = norm(el.textContent);

          return (
            text.startsWith(label) &&
            text.length < 50
          );
        },
        5
      );

      card?.classList.add(`${P}-silo-card`);
    });
  }

  function decorateTabs() {
    const unload = document.querySelector('nav.tabs [data-tab="unload"]');
    const trouble = document.querySelector('nav.tabs [data-tab="trouble"]');

    if (!unload || !trouble) return;

    unload.classList.add(`${P}-record-tab`);
    trouble.classList.add(`${P}-record-tab`);

    common([unload, trouble])
      ?.classList.add(`${P}-record-tabs`);
  }

  function decorateRecords() {
    const table = recordTable();

    if (!table) return;

    table.classList.add(`${P}-records-table`);

    Array.from(table.tBodies || []).forEach(tbody => {
      Array.from(tbody.rows || []).forEach(row => {
        if (!row.cells.length) return;

        const cell =
          row.cells[row.cells.length - 1];

        cell.classList.add(`${P}-action-cell`);

        const buttons = Array.from(
          cell.querySelectorAll("button")
        );

        buttons.forEach(button => {
          button.classList.add(`${P}-action-button`);
        });

        if (buttons.length >= 2) {
          const wrapper = common(buttons);

          if (
            wrapper &&
            wrapper !== cell &&
            cell.contains(wrapper)
          ) {
            wrapper.classList.add(`${P}-actions`);
          }
        }
      });
    });
  }

  function decorate() {
    document.body.classList.add(`${P}-ready`);
    document.body.dataset.sfr21Ready = "1";

    decorateFilter();
    decorateKpi();
    decorateReference();
    decorateTabs();
    decorateRecords();
  }

  let queued = false;

  function queue() {
    if (queued) return;
    queued = true;
    // Apply classes to newly rendered rows before the next paint.
    queueMicrotask(() => { queued = false; decorate(); });
  }

  function start() {
    document.addEventListener("solid-fuel:prepare-layout", decorate);
    decorate();

    new MutationObserver(queue).observe(
      document.body,
      {
        childList: true,
        subtree: true
      }
    );
  }

  if (document.readyState === "loading") {
    document.addEventListener(
      "DOMContentLoaded",
      start,
      { once: true }
    );
  } else {
    start();
  }
})();
/* ===== /SOLID_FUEL_REAL_PAGE_REDESIGN_V21 ===== */

/* ===== SOLID_FUEL_SILO_EQUAL_HEIGHT_V22 ===== */
(() => {
  "use strict";

  const norm = value =>
    String(value || "")
      .replace(/\s+/g, " ")
      .trim();

  function all(root, selector = "*") {
    return root?.querySelectorAll
      ? Array.from(root.querySelectorAll(selector))
      : [];
  }

  function exact(root, text, selector = "*") {
    return (
      all(root, selector)
        .filter(
          element =>
            norm(element.textContent) === text
        )
        .sort(
          (a, b) =>
            a.querySelectorAll("*").length -
            b.querySelectorAll("*").length
        )[0] || null
    );
  }

  function climb(element, predicate, max = 8) {
    let node = element;

    for (
      let depth = 0;
      node && depth < max;
      depth += 1
    ) {
      if (predicate(node)) {
        return node;
      }

      node = node.parentElement;
    }

    return null;
  }

  function common(elements) {
    const list =
      elements.filter(
        element =>
          element instanceof Element
      );

    if (!list.length) {
      return null;
    }

    let node = list[0];

    while (
      node &&
      node !== document.documentElement
    ) {
      if (
        list.every(
          element =>
            node === element ||
            node.contains(element)
        )
      ) {
        return node;
      }

      node = node.parentElement;
    }

    return null;
  }

  function directChild(parent, descendant) {
    if (!parent || !descendant) {
      return null;
    }

    let node = descendant;

    while (
      node &&
      node.parentElement !== parent
    ) {
      node = node.parentElement;
    }

    return (
      node?.parentElement === parent
        ? node
        : null
    );
  }

  function findCompanyTable() {
    return (
      all(document, "table")
        .find(table => {
          const text =
            norm(table.textContent);

          return (
            text.includes("업체") &&
            text.includes("건수") &&
            text.includes("평균") &&
            text.includes("최단") &&
            text.includes("최장") &&
            text.includes("이상")
          );
        }) || null
    );
  }

  function decorate() {
    const companyTitle =
      exact(
        document,
        "업체별 하역시간",
        "h1,h2,h3,h4,strong,b,div"
      );

    const siloTitle =
      exact(
        document,
        "Silo별 평균",
        "h1,h2,h3,h4,strong,b,div"
      );

    const companyTable =
      findCompanyTable();

    if (
      !companyTitle ||
      !siloTitle
    ) {
      return;
    }

    const grid =
      common([
        companyTitle,
        siloTitle
      ]);

    if (!grid) {
      return;
    }

    const companyPanel =
      directChild(
        grid,
        companyTitle
      );

    const siloPanel =
      directChild(
        grid,
        siloTitle
      );

    if (
      !companyPanel ||
      !siloPanel ||
      companyPanel === siloPanel
    ) {
      return;
    }

    grid.classList.add(
      "sfr22-reference-grid"
    );

    companyPanel.classList.add(
      "sfr22-company-panel"
    );

    siloPanel.classList.add(
      "sfr22-silo-panel"
    );

    companyTable?.classList.add(
      "sfr22-company-table"
    );

    const cards = [];

    ["#A", "#B", "Day"].forEach(label => {
      const labelNode =
        exact(
          siloPanel,
          label,
          "span,strong,b,div"
        );

      if (!labelNode) {
        return;
      }

      const card =
        climb(
          labelNode,
          node => {
            if (node === siloPanel) {
              return false;
            }

            const text =
              norm(node.textContent);

            return (
              text.startsWith(label) &&
              (
                /\d+:\d+/.test(text) ||
                text.includes("건")
              ) &&
              text.length < 70
            );
          },
          5
        );

      if (
        card &&
        !cards.includes(card)
      ) {
        cards.push(card);

        card.classList.add(
          "sfr22-silo-card"
        );
      }
    });

    if (cards.length === 3) {

      const cardParent =
        common(cards);

      if (
        cardParent &&
        siloPanel.contains(cardParent)
      ) {
        cardParent.classList.add(
          "sfr22-silo-cards"
        );
      }
    }

    document.body.dataset.sfr22Ready = "1";
  }

  let queued = false;

  function queue() {
    if (queued) return;
    queued = true;
    // Apply classes to newly rendered rows before the next paint.
    queueMicrotask(() => { queued = false; decorate(); });
  }

  function start() {
    document.addEventListener("solid-fuel:prepare-layout", decorate);
    decorate();

    const observer =
      new MutationObserver(queue);

    observer.observe(
      document.body,
      {
        childList: true,
        subtree: true
      }
    );
  }

  if (
    document.readyState === "loading"
  ) {
    document.addEventListener(
      "DOMContentLoaded",
      start,
      { once: true }
    );
  }
  else {
    start();
  }
})();
/* ===== /SOLID_FUEL_SILO_EQUAL_HEIGHT_V22 ===== */

/* ===== SOLID_FUEL_SILO_TABLE_V24 ===== */
(() => {
  "use strict";

  const norm = value =>
    String(value || "")
      .replace(/\s+/g, " ")
      .trim();

  function leaves(root) {
    return Array.from(
      root.querySelectorAll(
        "span,strong,b,small,div"
      )
    ).filter(
      element =>
        element.children.length === 0
    );
  }

  function common(elements) {
    const list =
      elements.filter(
        element =>
          element instanceof Element
      );

    if (!list.length) {
      return null;
    }

    let node = list[0];

    while (
      node &&
      node !== document.documentElement
    ) {
      if (
        list.every(
          element =>
            node === element ||
            node.contains(element)
        )
      ) {
        return node;
      }

      node = node.parentElement;
    }

    return null;
  }

  function decorate() {
    const cards = Array.from(
      document.querySelectorAll(
        ".sfr22-silo-card"
      )
    );

    if (cards.length < 3) {
      return;
    }

    const targetCards =
      cards.slice(0, 3);

    const table =
      common(targetCards);

    if (
      !table ||
      table === document.body
    ) {
      return;
    }

    table.classList.add(
      "sfr24-silo-table"
    );

    let header =
      table.querySelector(
        ":scope > .sfr24-silo-header"
      );

    if (!header) {

      header =
        document.createElement("div");

      header.className =
        "sfr24-silo-header";

      ["Silo", "평균", "건수"]
        .forEach(text => {

          const cell =
            document.createElement("span");

          cell.textContent = text;

          header.appendChild(cell);
        });

      table.insertBefore(
        header,
        targetCards[0]
      );
    }

    targetCards.forEach(card => {

      card.classList.add(
        "sfr24-silo-row"
      );

      const items =
        leaves(card);

      const label =
        items.find(element => {
          const text =
            norm(element.textContent);

          return (
            text === "#A" ||
            text === "#B" ||
            text === "Day"
          );
        });

      const time =
        items.find(element =>
          /^\d+:\d+$/.test(
            norm(element.textContent)
          )
        );

      const count =
        items.find(element =>
          /^\d+\s*건$/.test(
            norm(element.textContent)
          )
        );

      label?.classList.add(
        "sfr24-silo-label"
      );

      time?.classList.add(
        "sfr24-silo-time"
      );

      count?.classList.add(
        "sfr24-silo-count"
      );
    });

    document.body.dataset.sfr24Ready =
      "1";
  }

  let queued = false;

  function queue() {
    if (queued) return;
    queued = true;
    // Apply classes to newly rendered rows before the next paint.
    queueMicrotask(() => { queued = false; decorate(); });
  }

  function start() {
    document.addEventListener("solid-fuel:prepare-layout", decorate);
    decorate();

    const observer =
      new MutationObserver(queue);

    observer.observe(
      document.body,
      {
        childList: true,
        subtree: true
      }
    );
  }

  if (
    document.readyState === "loading"
  ) {
    document.addEventListener(
      "DOMContentLoaded",
      start,
      { once: true }
    );
  }
  else {
    start();
  }
})();
/* ===== /SOLID_FUEL_SILO_TABLE_V24 ===== */
