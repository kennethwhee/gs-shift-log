"use strict";

(function initializeManholeManagementPage() {
  const API_URL =
    "/api/manhole-management";

  const management =
    window.GSManagement;

  const mergeTool =
    window.GSManagementMerge;

  if (
    !management ||
    !mergeTool
  ) {
    throw new Error(
      "관리 공통 모듈을 불러오지 못했습니다."
    );
  }

  /*
    [MANHOLE_SAFE_STATE_V1] 2026-12-25

    - 저장된 상태를 불러오지 못했으면 Close로 보이지 않게 한다.
      목록은 '확인 불가', 개소 수는 '–', 도면은 점선 '?'로 두고 저장을 막는다.
    - 저장한 적이 없는 맨홀은 Close가 아니라 '미확인'이다.
    - 두 사람이 같이 고치면 맨홀·칸 단위로 합쳐 저장한다.
      같은 칸을 서로 다르게 고친 경우에만 누구 것으로 할지 묻는다.
    - 화면을 열어 둔 채 다른 창에 다녀오면 최신 상태를 다시 불러온다.
  */
  const MERGE_FIELDS = [
    "status",
    "changeDate",
    "note"
  ];

  const REFRESH_AFTER_MS =
    15000;

  /*
    1호기 Excel 양식의 위치/개소를 기준으로 만든 공통 마스터입니다.
    왼쪽 위치도는 원본 그림을 그대로 표시하고, 상태 변경은 오른쪽 목록에서만 수행합니다.
    오른쪽 목록에서 Open / Close를 바꾸면 원본 그림의 해당 맨홀 심볼 주변 원형 마커가 상태색으로 바뀝니다.
    2호기는 화면 확인 전까지 1호기 위치도를 임시 복제하여 사용합니다.
  */
  const MASTER_LOCATIONS = [
    {
      no: 1,
      group: "BOILER",
      location: "Combustor 하부",
      area: "2.5층",
      count: 1,
      x: 11,
      y: 61
    },
    {
      no: 2,
      group: "BOILER",
      location: "Penthouse",
      area: "7층",
      count: 1,
      x: 48,
      y: 10
    },
    {
      no: 3,
      group: "BOILER",
      location: "CID",
      area: "6.5층",
      count: 2,
      x: 47,
      y: 18
    },
    {
      no: 4,
      group: "BOILER",
      location: "S/H 3",
      area: "7층",
      count: 2,
      x: 43,
      y: 25
    },
    {
      no: 5,
      group: "BOILER",
      location: "R/H 2",
      area: "6.5층",
      count: 2,
      x: 54,
      y: 25
    },
    {
      no: 6,
      group: "BOILER",
      location: "R/H 1-2",
      area: "6.5층",
      count: 2,
      x: 43,
      y: 32
    },
    {
      no: 7,
      group: "BOILER",
      location: "R/H 1-1",
      area: "6.5층",
      count: 2,
      x: 54,
      y: 32
    },
    {
      no: 8,
      group: "BOILER",
      location: "ECO 2",
      area: "6층",
      count: 2,
      x: 43,
      y: 39
    },
    {
      no: 9,
      group: "BOILER",
      location: "ECO 2 하부",
      area: "6층",
      count: 2,
      x: 54,
      y: 39
    },
    {
      no: 10,
      group: "BOILER",
      location: "SCR 1",
      area: "8층",
      count: 1,
      x: 69,
      y: 17
    },
    {
      no: 11,
      group: "BOILER",
      location: "SCR 2",
      area: "7층",
      count: 1,
      x: 69,
      y: 28
    },
    {
      no: 12,
      group: "BOILER",
      location: "SCR 3",
      area: "6.5층",
      count: 1,
      x: 69,
      y: 39
    },
    {
      no: 13,
      group: "BOILER",
      location: "ECO 1-2",
      area: "6.5층",
      count: 2,
      x: 43,
      y: 47
    },
    {
      no: 14,
      group: "BOILER",
      location: "ECO 1-1",
      area: "6층",
      count: 4,
      x: 54,
      y: 47
    },
    {
      no: 15,
      group: "BOILER",
      location: "ECO 1 하부",
      area: "5.5층",
      count: 2,
      x: 49,
      y: 55
    },
    {
      no: 16,
      group: "BOILER",
      location: "TAH 1",
      area: "3.5층",
      count: 1,
      x: 59,
      y: 65
    },
    {
      no: 17,
      group: "BOILER",
      location: "TAH 2",
      area: "3.5층",
      count: 1,
      x: 67,
      y: 65
    },
    {
      no: 18,
      group: "BOILER",
      location: "TAH 3",
      area: "3층",
      count: 1,
      x: 59,
      y: 73
    },
    {
      no: 19,
      group: "BOILER",
      location: "TAH 4",
      area: "3층",
      count: 1,
      x: 67,
      y: 73
    },
    {
      no: 20,
      group: "BOILER",
      location: "Wind Box",
      area: "2층",
      count: 1,
      x: 50,
      y: 65
    },
    {
      no: 21,
      group: "SDA",
      location: "Atomizer 출입",
      area: "Atomizer Room",
      count: 1,
      x: 88,
      y: 33
    },
    {
      no: 22,
      group: "SDA",
      location: "SDA 상부",
      area: "상부 측면 계단",
      count: 1,
      x: 88,
      y: 44
    },
    {
      no: 23,
      group: "SDA",
      location: "SDA Hopper",
      area: "2층",
      count: 1,
      x: 88,
      y: 56
    },
    {
      no: 24,
      group: "SDA",
      location: "SDA Outlet Duct",
      area: "3층",
      count: 1,
      x: 88,
      y: 68
    },
    {
      no: 25,
      group: "Seal Pot & FBHE RIGHT",
      location: "FBHE EVA'",
      area: "BNR측",
      count: 1,
      x: 11,
      y: 76
    },
    {
      no: 26,
      group: "Seal Pot & FBHE RIGHT",
      location: "FBHE 1-2",
      area: "BNR측",
      count: 1,
      x: 11,
      y: 84
    },
    {
      no: 27,
      group: "Seal Pot & FBHE RIGHT",
      location: "Empty",
      area: "3층",
      count: 1,
      x: 11,
      y: 92
    },
    {
      no: 28,
      group: "Seal Pot & FBHE RIGHT",
      location: "FBHE 상부",
      area: "3층 사다리",
      count: 1,
      x: 21,
      y: 92
    },
    {
      no: 29,
      group: "Seal Pot & FBHE RIGHT",
      location: "Seal Pot",
      area: "4층",
      count: 1,
      x: 20,
      y: 70
    },
    {
      no: 30,
      group: "Seal Pot & FBHE LEFT",
      location: "FBHE 2-1",
      area: "BNR측",
      count: 1,
      x: 31,
      y: 76
    },
    {
      no: 31,
      group: "Seal Pot & FBHE LEFT",
      location: "FBHE 2-2",
      area: "BNR측",
      count: 1,
      x: 31,
      y: 84
    },
    {
      no: 32,
      group: "Seal Pot & FBHE LEFT",
      location: "Empty",
      area: "3층",
      count: 1,
      x: 31,
      y: 92
    },
    {
      no: 33,
      group: "Seal Pot & FBHE LEFT",
      location: "FBHE 상부",
      area: "3층 사다리",
      count: 1,
      x: 41,
      y: 92
    },
    {
      no: 34,
      group: "Seal Pot & FBHE LEFT",
      location: "Seal Pot",
      area: "4층",
      count: 1,
      x: 34,
      y: 70
    }
  ];

  /*
    원본 1호기 그림(710 x 656px)에서 노란 맨홀 심볼 중심점을
    백분율 좌표로 고정한 표시 전용 맵입니다.

    - 14번은 원본 그림에서 3개 심볼을 함께 표시합니다.
    - 25~34번 일부는 같은 심볼 위치에 두 번호가 표기되어 있어
      바깥 원 / 안쪽 원으로 두 상태를 동시에 표시합니다.
    - 2호기는 현재 1호기 원본 위치도를 임시 복제하므로 같은 좌표를 사용합니다.
  */
  const DIAGRAM_MARKERS_BY_NO = {
    /*
      V27 exact original-reference coordinates.

      기준 이미지:
      703 x 622 사용자 원본 도면.

      각 좌표는 원본 노란 맨홀의 실제 중심점이다.
      clean 도면은 이 맨홀 심볼만 제거했고
      live Close/Open marker가 정확히 같은 위치를 사용한다.
    */

    1: [{ x: 3.6984, y: 90.2733 }],
    2: [{ x: 12.4467, y: 18.6495 }],
    3: [{ x: 17.8521, y: 26.8489 }],

    4: [{ x: 44.8080, y: 21.3826 }],
    5: [{ x: 44.7368, y: 27.6527 }],
    6: [{ x: 44.7368, y: 34.4855 }],
    7: [{ x: 44.8080, y: 40.9968 }],
    8: [{ x: 44.8080, y: 47.5884 }],
    9: [{ x: 44.9502, y: 53.6977 }],

    10: [{ x: 65.8606, y: 7.0740 }],
    11: [{ x: 65.7183, y: 11.8971 }],
    12: [{ x: 65.7895, y: 17.5241 }],
    13: [{ x: 65.7183, y: 28.2958 }],

    14: [
      { x: 62.6600, y: 33.1994 },
      { x: 65.7183, y: 33.1994 },
      { x: 68.9189, y: 33.1994 }
    ],

    15: [{ x: 65.7895, y: 38.3441 }],

    16: [{ x: 65.7895, y: 56.8328 }],
    17: [{ x: 65.9317, y: 61.9775 }],
    18: [{ x: 65.7895, y: 66.8006 }],
    19: [{ x: 65.8606, y: 72.5884 }],

    20: [{ x: 31.8634, y: 97.6688 }],

    21: [{ x: 84.1394, y: 36.4952 }],
    22: [{ x: 90.3272, y: 40.3537 }],
    23: [{ x: 87.4822, y: 66.3987 }],
    24: [{ x: 97.5107, y: 59.7267 }],

    25: [{ x: 24.8222, y: 83.0386, ring: "outer" }],
    26: [{ x: 29.8009, y: 83.1190, ring: "outer" }],
    27: [{ x: 34.7795, y: 82.9582, ring: "outer" }],
    28: [{ x: 21.4794, y: 77.7331, ring: "outer" }],
    29: [{ x: 26.9559, y: 59.6463, ring: "outer" }],

    30: [{ x: 24.8222, y: 83.0386, ring: "inner" }],
    31: [{ x: 29.8009, y: 83.1190, ring: "inner" }],
    32: [{ x: 34.7795, y: 82.9582, ring: "inner" }],
    33: [{ x: 21.4794, y: 77.7331, ring: "inner" }],
    34: [{ x: 26.9559, y: 59.6463, ring: "inner" }]
  };

  const state = {
    unit: "1",
    version: 0,
    rows: [],
    baseRows: [],
    dirty: false,
    loading: false,
    /* loading: 불러오는 중 · ready: 서버 기록을 보여 주는 중 · failed: 상태를 모름 */
    view: "loading",
    alert: "",
    lastModifiedBy: "",
    updatedAt: "",
    loadedAt: 0
  };

  const elements = {
    alert:
      document.getElementById(
        "manholeAlert"
      ),
    alertText:
      document.getElementById(
        "manholeAlertText"
      ),
    alertLogin:
      document.getElementById(
        "manholeAlertLogin"
      ),
    alertReload:
      document.getElementById(
        "manholeAlertReload"
      ),
    closeUnknownButton:
      document.getElementById(
        "manholeCloseUnknownButton"
      ),
    unknownLegend:
      document.getElementById(
        "manholeUnknownLegend"
      ),
    closeButton:
      document.getElementById(
        "manholeCloseButton"
      ),
    saveButton:
      document.getElementById(
        "manholeSaveButton"
      ),
    unitTitle:
      document.getElementById(
        "manholeUnitTitle"
      ),
    statusDot:
      document.getElementById(
        "manholeStatusDot"
      ),
    statusText:
      document.getElementById(
        "manholeStatusText"
      ),
    modifierText:
      document.getElementById(
        "manholeModifierText"
      ),
    openCount:
      document.getElementById(
        "manholeOpenCount"
      ),
    closeCount:
      document.getElementById(
        "manholeCloseCount"
      ),
    unknownCount:
      document.getElementById(
        "manholeUnknownCount"
      ),
    schematic:
      document.getElementById(
        "manholeSchematic"
      ),
    diagramHeading:
      document.getElementById(
        "manholeDiagramHeading"
      ),
    diagramHint:
      document.getElementById(
        "manholeDiagramHint"
      ),
    diagramTitle:
      document.getElementById(
        "manholeDiagramTitle"
      ),
    diagramImage:
      document.getElementById(
        "manholeDiagramImage"
      ),
    diagramOverlay:
      document.getElementById(
        "manholeDiagramOverlay"
      ),
    diagramUnitNotice:
      document.getElementById(
        "manholeDiagramUnitNotice"
      ),
    tableBody:
      document.getElementById(
        "manholeTableBody"
      )
  };

  function cloneMasterRows() {
    return MASTER_LOCATIONS.map(
      item => ({
        ...item,
        status: "",
        changeDate: "",
        note: ""
      })
    );
  }

  function normalizeStatus(
    value
  ) {
    const normalized =
      String(value || "")
        .trim()
        .toLowerCase();

    if (normalized === "open") {
      return "open";
    }

    if (normalized === "close") {
      return "close";
    }

    /* 빈칸·모르는 값은 미확인. Close로 바꿔 보여 주지 않는다. */
    return "";
  }

  function mergeStoredRows(
    storedRows
  ) {
    const storedMap =
      new Map();

    if (Array.isArray(storedRows)) {
      storedRows.forEach(
        row => {
          const no =
            Number(row?.no);

          if (
            Number.isInteger(no) &&
            no >= 1 &&
            no <= MASTER_LOCATIONS.length
          ) {
            storedMap.set(
              no,
              row
            );
          }
        }
      );
    }

    return MASTER_LOCATIONS.map(
      item => {
        const stored =
          storedMap.get(
            item.no
          ) || {};

        return {
          ...item,
          status:
            normalizeStatus(
              stored.status
            ),
          changeDate:
            String(
              stored.changeDate ||
              stored.change_date ||
              ""
            ).slice(0, 10),
          note:
            String(
              stored.note ||
              ""
            ).slice(0, 1000)
        };
      }
    );
  }

  function setLoading(
    loading,
    { lockTable = true } = {}
  ) {
    state.loading =
      Boolean(loading);

    if (
      lockTable ||
      !state.loading
    ) {
      elements.tableBody
        ?.querySelectorAll("select, input")
        .forEach(
          control => {
            control.disabled =
              state.loading ||
              state.view !== "ready";
          }
        );
    }

    [
      elements.saveButton,
      elements.closeUnknownButton
    ].forEach(
      button => {
        if (button) {
          button.disabled =
            state.loading ||
            state.view !== "ready";
        }
      }
    );

    document
      .querySelectorAll(
        "[data-manhole-unit]"
      )
      .forEach(
        button => {
          button.disabled =
            state.loading;
        }
      );
  }

  function setDirty(
    dirty
  ) {
    state.dirty =
      Boolean(dirty);

    elements.statusDot
      .classList.toggle(
        "is-dirty",
        state.dirty
      );

    elements.statusDot
      .classList.toggle(
        "is-saved",
        !state.dirty &&
        state.version > 0
      );

    if (state.view === "loading") {
      elements.statusText.textContent =
        "불러오는 중";
    } else if (state.view === "failed") {
      elements.statusText.textContent =
        "맨홀 상태를 불러오지 못함";
    } else if (state.dirty) {
      elements.statusText.textContent =
        "저장되지 않은 변경사항 있음";
    } else if (state.version > 0) {
      elements.statusText.textContent =
        `저장됨 · v${state.version}`;
    } else {
      elements.statusText.textContent =
        "아직 저장된 기록 없음";
    }
  }

  function syncUnitUi() {
    document
      .querySelectorAll(
        "[data-manhole-unit]"
      )
      .forEach(
        button => {
          button.classList.toggle(
            "is-active",
            button.dataset
              .manholeUnit ===
              state.unit
          );
        }
      );

    elements.unitTitle.textContent =
      `${state.unit}호기 보일러 맨홀 개방/폐쇄 추적 관리`;
  }

  function getRowClass(
    row
  ) {
    if (row.status === "open") {
      return "is-open";
    }

    if (row.status === "close") {
      return "is-close";
    }

    return "is-unknown";
  }

  function getStatusSelectHtml(
    row
  ) {
    const no =
      Number(row.no);

    if (state.view !== "ready") {
      return `<select data-manhole-status-select="${no}" aria-label="${no}번 ${management.escapeHtml(row.location)} 상태" disabled><option value="" selected>${state.view === "loading" ? "…" : "확인 불가"}</option></select>`;
    }

    return `
      <select
        data-manhole-status-select="${no}"
        aria-label="${no}번 ${management.escapeHtml(row.location)} 상태"
      >
        ${row.status ? "" : '<option value="" selected disabled>미확인</option>'}
        <option value="open" ${row.status === "open" ? "selected" : ""}>Open</option>
        <option value="close" ${row.status === "close" ? "selected" : ""}>Close</option>
      </select>
    `;
  }

  const DIAGRAM_OPEN_GROUPS = [
    ...Array.from(
      { length: 24 },
      (_, index) => {
        const no =
          index + 1;

        return {
          key: String(no),
          numbers: [no],
          label: String(no),
          points:
            DIAGRAM_MARKERS_BY_NO[no] || []
        };
      }
    ),
    {
      key: "25-30",
      numbers: [25, 30],
      label: "25/30",
      points: [DIAGRAM_MARKERS_BY_NO[25][0]]
    },
    {
      key: "26-31",
      numbers: [26, 31],
      label: "26/31",
      points: [DIAGRAM_MARKERS_BY_NO[26][0]]
    },
    {
      key: "27-32",
      numbers: [27, 32],
      label: "27/32",
      points: [DIAGRAM_MARKERS_BY_NO[27][0]]
    },
    {
      key: "28-33",
      numbers: [28, 33],
      label: "28/33",
      points: [DIAGRAM_MARKERS_BY_NO[28][0]]
    },
    {
      key: "29-34",
      numbers: [29, 34],
      label: "29/34",
      points: [DIAGRAM_MARKERS_BY_NO[29][0]]
    }
  ];


  function getOpenDiagramGroups() {
    const rowByNo =
      new Map(
        state.rows.map(
          row => [
            Number(row.no),
            row
          ]
        )
      );

    return DIAGRAM_OPEN_GROUPS.filter(
      group =>
        group.numbers.some(
          no =>
            rowByNo.get(no)?.status ===
            "open"
        )
    );
  }


  function getMarkerLabelPosition(
    group
  ) {
    const points =
      group.points || [];

    if (!points.length) {
      return null;
    }

    const center =
      points.reduce(
        (accumulator, point) => ({
          x:
            accumulator.x +
            Number(point.x || 0),
          y:
            accumulator.y +
            Number(point.y || 0)
        }),
        { x: 0, y: 0 }
      );

    center.x /= points.length;
    center.y /= points.length;

    const rightSide =
      center.x >= 84;

    return {
      x:
        Math.min(
          96,
          Math.max(
            4,
            center.x +
              (rightSide ? -4.6 : 3.0)
          )
        ),
      y:
        Math.min(
          96,
          Math.max(
            5,
            center.y - 3.0
          )
        )
    };
  }


  function renderDiagramStatusMarkers() {
  const overlay =
    document.querySelector(
      ".manhole-diagram-overlay"
    );

  if (!overlay) {
    return;
  }

  const statusByNo =
    new Map();

  const statusSelects =
    Array.from(
      document.querySelectorAll(
        "[data-manhole-status-select]"
      )
    );

  statusSelects.forEach(
    select => {
      const tableRow =
        select.closest("tr");

      const numberCell =
        tableRow?.querySelector("td");

      const no =
        Number(
          String(
            numberCell?.textContent ||
            ""
          )
            .trim()
        );

      if (!Number.isFinite(no)) {
        return;
      }

      const normalizedStatus =
        String(
          select.value ||
          ""
        )
          .trim()
          .toLowerCase();

      statusByNo.set(
        no,
        normalizedStatus
      );
    }
  );

  /*
    If the diagram is rendered before the table,
    retry once on the next animation frame.
  */
  if (
    statusSelects.length === 0
  ) {
    overlay.innerHTML = "";

    window.requestAnimationFrame(
      () => {
        if (
          document.querySelector(
            "[data-manhole-status-select]"
          )
        ) {
          renderDiagramStatusMarkers();
        }
      }
    );

    return;
  }

  function getGroupNumbers(
    group
  ) {
    if (
      Array.isArray(group?.numbers) &&
      group.numbers.length > 0
    ) {
      return group.numbers
        .map(Number)
        .filter(Number.isFinite);
    }

    return String(
      group?.key ||
      group?.label ||
      ""
    )
      .split("/")
      .map(value => Number(value))
      .filter(Number.isFinite);
  }

  function getGroupStatus(
    group
  ) {
    const numbers =
      getGroupNumbers(group);

    const statuses =
      numbers
        .map(
          no =>
            statusByNo.get(no) ||
            ""
        );

    const hasOpen =
      statuses.includes("open");

    const hasClose =
      statuses.includes("close");

    const hasUnknown =
      statuses.includes("");

    if (
      hasOpen &&
      (hasClose || hasUnknown)
    ) {
      return "mixed";
    }

    if (hasOpen) {
      return "open";
    }

    /* 두 번호 중 하나라도 모르면 Close로 칠하지 않는다. */
    if (
      hasClose &&
      !hasUnknown
    ) {
      return "close";
    }

    return "unknown";
  }

  overlay.innerHTML =
    DIAGRAM_OPEN_GROUPS
      .map(
        group => {
          const status =
            getGroupStatus(group);

          return (
            group.points ||
            []
          )
            .map(
              (point, index) => `
                <span
                  class="manhole-diagram-status-symbol is-${status}"
                  data-manhole-diagram-status-group="${String(group.key || "")}"
                  data-manhole-diagram-marker-index="${index}"
                  style="--marker-x: ${point.x}%; --marker-y: ${point.y}%;"
                  aria-hidden="true"
                ></span>
              `
            )
            .join("");
        }
      )
      .join("");
}


  function setDiagramRowHighlight(
    no,
    active
  ) {
    document
      .querySelectorAll(
        `[data-manhole-diagram-nos~="${Number(no)}"]`
      )
      .forEach(
        marker => {
          marker.classList.toggle(
            "is-row-highlight",
            Boolean(active)
          );
        }
      );
  }

  function renderSchematic() {
    const isUnit2 =
      state.unit === "2";

    if (elements.diagramHeading) {
      elements.diagramHeading.textContent =
        isUnit2
          ? "2호기 설비 위치도"
          : "1호기 원본 설비 위치도";
    }

    if (elements.diagramTitle) {
      elements.diagramTitle.textContent =
        `${state.unit}호기 보일러 맨홀 개방/폐쇄 추적 관리 리스트`;
    }

    if (elements.diagramHint) {
      elements.diagramHint.textContent =
        isUnit2
          ? "1호기 원본 위치도 임시 복제본입니다. Open은 노란색, Close는 진한 회색 맨홀로 표시합니다."
          : "관리 목록 상태에 따라 맨홀 색상이 바뀝니다. Open은 노란색, Close는 진한 회색입니다.";
    }

    if (elements.diagramImage) {
      elements.diagramImage.alt =
        isUnit2
          ? "2호기 맨홀 위치도 임시 복제본"
          : "1호기 보일러 맨홀 개방·폐쇄 추적 관리 원본 위치도";
    }

    if (elements.diagramUnitNotice) {
      elements.diagramUnitNotice.hidden =
        !isUnit2;
    }

    renderDiagramStatusMarkers();
  }

  function renderTable() {
    let previousGroup = "";

    const html = [];

    state.rows.forEach(
      row => {
        if (
          row.group !==
          previousGroup
        ) {
          const groupClass =
            row.group.includes(
              "FBHE"
            )
              ? " is-fbhe"
              : "";

          html.push(`
            <tr class="manhole-group-row${groupClass}">
              <td colspan="7">
                ${management.escapeHtml(row.group)}
              </td>
            </tr>
          `);

          previousGroup =
            row.group;
        }

        html.push(`
          <tr
            class="${getRowClass(row)}"
            data-manhole-row="${row.no}"
          >
            <td class="manhole-number">${row.no}</td>
            <td class="manhole-location">
              <span class="manhole-location__desktop">${management.escapeHtml(row.location)}</span>
              <span
                class="manhole-location__mobile"
              >${management.escapeHtml(row.location)} · ${management.escapeHtml(row.area)}</span>
            </td>
            <td class="manhole-area">${management.escapeHtml(row.area)}</td>
            <td class="manhole-count">${row.count}</td>
            <td class="manhole-status-cell">
              ${getStatusSelectHtml(row)}
            </td>
            <td class="manhole-date-cell">
              <input
                type="date"
                class="${row.changeDate ? "" : "is-empty"}"
                value="${management.escapeHtml(row.changeDate)}"
                data-manhole-date="${row.no}"
                aria-label="${row.no}번 개폐일자"
                ${state.view === "ready" ? "" : "disabled"}
              >
            </td>
            <td class="manhole-note-cell">
              <input
                type="text"
                value="${management.escapeHtml(row.note)}"
                data-manhole-note="${row.no}"
                maxlength="1000"
                placeholder="비고"
                aria-label="${row.no}번 비고"
                ${state.view === "ready" ? "" : "disabled"}
              >
            </td>
          </tr>
        `);
      }
    );

    elements.tableBody.innerHTML =
      html.join("");
  }

  function renderSummary() {
    let openCount = 0;
    let closeCount = 0;
    let unknownCount = 0;

    state.rows.forEach(
      row => {
        const count =
          Math.max(
            0,
            Number(row.count) || 0
          );

        if (row.status === "open") {
          openCount += count;
        } else if (
          row.status === "close"
        ) {
          closeCount += count;
        } else {
          unknownCount += count;
        }
      }
    );

    /* 상태를 모를 때 0으로 보이면 '모두 닫힘'으로 읽히므로 숫자를 비운다. */
    const known =
      state.view === "ready";

    elements.openCount.textContent =
      known ? String(openCount) : "–";

    elements.closeCount.textContent =
      known ? String(closeCount) : "–";

    elements.unknownCount.textContent =
      known ? String(unknownCount) : "–";

    if (elements.unknownLegend) {
      elements.unknownLegend.hidden =
        known && unknownCount === 0;
    }

    if (elements.closeUnknownButton) {
      elements.closeUnknownButton.hidden =
        !known || unknownCount === 0;

      elements.closeUnknownButton.textContent =
        `미확인 ${unknownCount}개소 모두 Close로`;
    }
  }

  function formatClock(
    value
  ) {
    const date =
      new Date(value || "");

    if (Number.isNaN(date.getTime())) {
      return "";
    }

    const pad =
      number => String(number).padStart(2, "0");

    return `${date.getFullYear()}. ${date.getMonth() + 1}. ${date.getDate()}. ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  /* 화면 위에 계속 보이는 안내. 잠깐 떴다 사라지는 알림과 따로 둔다. */
  function renderAlert() {
    if (!elements.alert) {
      return;
    }

    elements.alert.hidden =
      !state.alert;

    elements.alertText.textContent =
      state.alert;

    const needsLogin =
      /로그인/.test(state.alert);

    elements.alertLogin.hidden =
      !needsLogin;

    elements.alertReload.hidden =
      !state.alert ||
      state.dirty;
  }

  /* MANHOLE_UNIT_RENDER_ORDER_FIX_V33_1
   The diagram status renderer reads the current table status controls.
   Render the selected unit table first so switching Unit 1 / Unit 2
   cannot reuse the previous unit's DOM status.
*/
/* MANHOLE_UNIT_RENDER_ORDER_FIX_V33_2
   Restores the complete pre-V33.1 render/helper section.
   Only the render call order is changed to:
   syncUnitUi -> renderTable -> renderSchematic -> renderSummary.
*/
function render() {
    syncUnitUi();
    renderTable();
    renderSchematic();
    renderSummary();

    elements.modifierText.textContent =
      state.view === "ready" &&
      state.lastModifiedBy
        ? `마지막 수정: ${[
            state.lastModifiedBy,
            formatClock(state.updatedAt)
          ].filter(Boolean).join(" · ")}`
        : "";

    setDirty(
      state.dirty
    );

    renderAlert();
  }

  function findRow(
    no
  ) {
    return state.rows.find(
      row =>
        row.no ===
        Number(no)
    );
  }

  function updateStatus(
    no,
    nextStatus
  ) {
    const row =
      findRow(no);

    if (!row) {
      return;
    }

    const normalized =
      normalizeStatus(
        nextStatus
      );

    if (
      row.status ===
      normalized
    ) {
      return;
    }

    row.status =
      normalized;

    if (normalized) {
      row.changeDate =
        management.todayDate();
    }

    setDirty(true);
    render();
  }

  function updateDate(
    no,
    value
  ) {
    const row =
      findRow(no);

    if (!row) {
      return;
    }

    const nextValue =
      String(value || "")
        .slice(0, 10);

    if (
      row.changeDate ===
      nextValue
    ) {
      return;
    }

    row.changeDate =
      nextValue;

    setDirty(true);
  }

  function updateNote(
    no,
    value
  ) {
    const row =
      findRow(no);

    if (!row) {
      return;
    }

    const nextValue =
      String(value || "")
        .slice(0, 1000);

    if (
      row.note ===
      nextValue
    ) {
      return;
    }

    row.note =
      nextValue;

    setDirty(true);
  }

  async function fetchDocument(
    unit
  ) {
    const response =
      await fetch(
        `${API_URL}?unit=${encodeURIComponent(unit)}`,
        {
          method: "GET",
          headers:
            management.getAuthHeaders(),
          cache: "no-store"
        }
      );

    const payload =
      await management.parseJsonResponse(
        response
      );

    if (
      !response.ok ||
      payload?.ok !== true ||
      !Array.isArray(payload?.content?.rows)
    ) {
      const error =
        new Error(
          payload?.message ||
          "서버 응답을 확인하지 못했습니다."
        );

      error.status =
        response.status;

      throw error;
    }

    return payload;
  }

  function applyDocument(
    payload
  ) {
    state.version =
      Number(
        payload?.version
      ) || 0;

    state.rows =
      mergeStoredRows(
        payload?.content?.rows
      );

    state.baseRows =
      createSaveRows();

    state.lastModifiedBy =
      String(
        payload?.lastModifiedBy ||
        ""
      );

    state.updatedAt =
      String(
        payload?.updatedAt ||
        ""
      );

    state.loadedAt =
      Date.now();

    state.view = "ready";
    state.alert = "";
    state.dirty = false;
  }

  function resetDocument(
    view,
    alert = ""
  ) {
    state.version = 0;
    state.rows =
      cloneMasterRows();
    state.baseRows = [];
    state.lastModifiedBy = "";
    state.updatedAt = "";
    state.loadedAt = 0;
    state.view = view;
    state.alert = alert;
    state.dirty = false;
  }

  function loadFailureText(
    error
  ) {
    if (error?.status === 401) {
      return management.getSessionToken()
        ? "로그인이 만료되어 맨홀 상태를 볼 수 없습니다."
        : "로그인해야 맨홀 상태를 볼 수 있습니다.";
    }

    return "맨홀 상태를 불러오지 못했습니다.";
  }

  let loadSequence = 0;
  let lastTryAt = 0;

  /* quiet: 이미 보여 주는 상태를 그대로 둔 채 서버에 새로 확인한다. */
  async function loadDocument(
    { quiet = false } = {}
  ) {
    const sequence =
      ++loadSequence;

    lastTryAt =
      Date.now();

    if (!quiet) {
      resetDocument("loading");
      render();
    }

    setLoading(
      true,
      { lockTable: !quiet }
    );

    try {
      const payload =
        await fetchDocument(
          state.unit
        );

      if (sequence !== loadSequence) {
        return;
      }

      if (
        quiet &&
        (
          state.dirty ||
          Number(payload.version) ===
            state.version
        )
      ) {
        /* 바뀐 것이 없으면 다시 그리지 않는다. 고치는 중이면 저장할 때 합친다. */
        if (!state.dirty) {
          state.loadedAt =
            Date.now();
        }

        state.alert = "";
        renderAlert();
        return;
      }

      applyDocument(payload);
      render();

    } catch (error) {
      if (sequence !== loadSequence) {
        return;
      }

      console.error(
        "맨홀 개폐관리 조회 오류:",
        error
      );

      if (
        quiet &&
        state.view === "ready"
      ) {
        state.alert =
          `${error?.status === 401 ? "로그인이 만료되어 " : ""}최신 상태를 확인하지 못했습니다. ` +
          `지금 보이는 것은 ${formatClock(state.loadedAt)}에 불러온 상태입니다.`;

      } else {
        resetDocument(
          "failed",
          `${loadFailureText(error)} 이 화면으로 개폐 상태를 판단하지 마세요.`
        );
      }

      render();

    } finally {
      if (sequence === loadSequence) {
        setLoading(false);
      }
    }
  }

  function createSaveRows(
    rows = state.rows
  ) {
    return rows.map(
      row => ({
        no: row.no,
        status: row.status,
        changeDate:
          row.changeDate,
        note:
          row.note
      })
    );
  }

  async function putDocument(
    version,
    rows
  ) {
    const response =
      await fetch(
        API_URL,
        {
          method: "PUT",
          headers:
            management.getAuthHeaders({
              "Content-Type":
                "application/json"
            }),
          body:
            JSON.stringify({
              unit:
                state.unit,
              version,
              content: {
                rows
              }
            })
        }
      );

    return {
      response,
      payload:
        await management.parseJsonResponse(
          response
        )
    };
  }

  function whoText(
    name
  ) {
    return name
      ? `${name}님`
      : "다른 분";
  }

  /* 같은 칸을 서로 다르게 고쳤을 때만 묻는다. */
  function conflictQuestion(
    conflicts,
    name
  ) {
    const who =
      whoText(name);

    const labels = {
      status: "상태",
      changeDate: "개폐일자",
      note: "비고"
    };

    const statusLabels = {
      open: "Open",
      close: "Close",
      "": "미확인"
    };

    const statusKeys =
      new Set(
        conflicts
          .filter(item => item.field === "status")
          .map(item => item.key)
      );

    const show =
      (row, field) =>
        field === "status"
          ? statusLabels[row?.status || ""]
          : (row?.[field] || "빈칸");

    const lines =
      conflicts
        /* 상태가 다르면 날짜도 따라 다르므로 상태만 보여 준다. */
        .filter(
          item =>
            item.field !== "changeDate" ||
            !statusKeys.has(item.key)
        )
        .map(
          item => {
            const place =
              MASTER_LOCATIONS.find(
                location =>
                  String(location.no) === item.key
              );

            return `${item.key}번 ${place?.location || ""} ${labels[item.field] || ""}: ` +
              `${who} ${show(item.theirs, item.field)} / 나 ${show(item.mine, item.field)}`;
          }
        );

    const visible =
      lines.slice(0, 8);

    if (lines.length > visible.length) {
      visible.push(
        `외 ${lines.length - visible.length}칸`
      );
    }

    return `${who}이 먼저 저장한 내용과 다르게 고친 맨홀이 있습니다.\n\n` +
      `${visible.join("\n")}\n\n` +
      "내가 고친 것으로 저장할까요?\n" +
      "[취소]를 누르면 저장하지 않고 화면에 그대로 둡니다.";
  }

  async function saveDocument() {
    if (
      state.loading ||
      state.view !== "ready"
    ) {
      return;
    }

    setLoading(true);

    let base =
      state.baseRows;

    let version =
      state.version;

    let rows =
      createSaveRows();

    let otherName = "";

    const otherRows =
      new Set();

    try {
      for (
        let attempt = 0;
        attempt < 4;
        attempt += 1
      ) {
        const {
          response,
          payload
        } = await putDocument(
          version,
          rows
        );

        if (
          response.ok &&
          payload?.ok === true
        ) {
          applyDocument(payload);
          render();

          management.showToast(
            `${state.unit}호기 맨홀 개폐상태를 저장했습니다.` +
              (
                otherRows.size > 0
                  ? ` ${whoText(otherName)}이 바꾼 ${otherRows.size}곳도 함께 반영했습니다.`
                  : ""
              ),
            "success"
          );
          return;
        }

        if (response.status === 409) {
          const latest =
            Array.isArray(payload?.current?.content?.rows)
              ? payload.current
              : await fetchDocument(
                  state.unit
                );

          const theirs =
            createSaveRows(
              mergeStoredRows(
                latest.content.rows
              )
            );

          const merged =
            mergeTool.merge3({
              base,
              mine: rows,
              theirs,
              key: "no",
              fields: MERGE_FIELDS
            });

          if (
            merged.conflicts.length > 0 &&
            !window.confirm(
              conflictQuestion(
                merged.conflicts,
                latest.lastModifiedBy
              )
            )
          ) {
            management.showToast(
              "저장하지 않았습니다. 고친 내용은 화면에 그대로 있습니다."
            );
            return;
          }

          merged.taken.forEach(
            key => otherRows.add(key)
          );

          otherName =
            latest.lastModifiedBy ||
            otherName;

          base = theirs;
          rows = merged.rows;
          version =
            Number(latest.version) || 0;
          continue;
        }

        const error =
          new Error(
            payload?.message ||
            "맨홀 개폐관리 저장에 실패했습니다."
          );

        error.status =
          response.status;

        throw error;
      }

      throw new Error(
        "다른 저장과 계속 겹칩니다. 잠시 뒤 다시 저장해 주세요."
      );

    } catch (error) {
      console.error(
        "맨홀 개폐관리 저장 오류:",
        error
      );

      if (error?.status === 401) {
        state.alert =
          "로그인이 만료되어 저장하지 못했습니다. 이 화면은 그대로 두고, 새 창에서 로그인한 뒤 [저장]을 다시 눌러 주세요.";
        renderAlert();
      }

      management.showToast(
        error?.message ||
        "저장에 실패했습니다.",
        "error"
      );

    } finally {
      setLoading(false);
    }
  }

  /* 처음 쓰는 호기는 모두 미확인이라, 확인을 마친 뒤 한 번에 Close로 바꿀 수 있게 한다. */
  function closeUnknownRows() {
    if (
      state.loading ||
      state.view !== "ready"
    ) {
      return;
    }

    const targets =
      state.rows.filter(
        row => !row.status
      );

    const count =
      targets.reduce(
        (sum, row) =>
          sum + (Number(row.count) || 0),
        0
      );

    if (
      targets.length === 0 ||
      !window.confirm(
        `미확인 ${count}개소를 모두 Close로 바꿀까요?\n` +
          "현장에서 닫힌 것을 확인했을 때만 눌러 주세요.\n\n" +
          "[저장]을 눌러야 저장됩니다."
      )
    ) {
      return;
    }

    targets.forEach(
      row => {
        row.status = "close";
      }
    );

    setDirty(true);
    render();
  }

  /* 다른 창에 다녀오면 최신 상태를 새로 확인한다. 고치는 중이면 건드리지 않는다. */
  function refreshAfterReturn() {
    if (
      document.visibilityState === "hidden" ||
      state.loading ||
      state.dirty ||
      Date.now() - lastTryAt <
        (state.view === "ready" ? REFRESH_AFTER_MS : 3000)
    ) {
      return;
    }

    loadDocument({
      quiet:
        state.view === "ready"
    });
  }

  async function changeUnit(
    unit
  ) {
    const nextUnit =
      unit === "2"
        ? "2"
        : "1";

    if (
      nextUnit ===
      state.unit
    ) {
      return;
    }

    if (
      state.dirty &&
      !window.confirm(
        "저장하지 않은 변경사항이 있습니다. 호기를 변경할까요?"
      )
    ) {
      return;
    }

    state.unit =
      nextUnit;

    await loadDocument();
  }

  document.addEventListener(
    "change",
    event => {
      const unitButton =
        event.target.closest?.(
          "[data-manhole-unit]"
        );

      if (unitButton) {
        return;
      }

      const statusSelect =
        event.target.closest?.(
          "[data-manhole-status-select]"
        );

      if (statusSelect) {
        updateStatus(
          statusSelect.dataset
            .manholeStatusSelect,
          statusSelect.value
        );
        return;
      }

      const dateInput =
        event.target.closest?.(
          "[data-manhole-date]"
        );

      if (dateInput) {
        dateInput.classList.toggle(
          "is-empty",
          !dateInput.value
        );

        updateDate(
          dateInput.dataset
            .manholeDate,
          dateInput.value
        );
      }
    }
  );

  document.addEventListener(
    "input",
    event => {
      const noteInput =
        event.target.closest?.(
          "[data-manhole-note]"
        );

      if (!noteInput) {
        return;
      }

      updateNote(
        noteInput.dataset
          .manholeNote,
        noteInput.value
      );
    }
  );

  elements.tableBody
    ?.addEventListener(
      "pointerover",
      event => {
        const row =
          event.target.closest?.(
            "[data-manhole-row]"
          );

        if (!row) {
          return;
        }

        setDiagramRowHighlight(
          row.dataset.manholeRow,
          true
        );
      }
    );

  elements.tableBody
    ?.addEventListener(
      "pointerout",
      event => {
        const row =
          event.target.closest?.(
            "[data-manhole-row]"
          );

        if (!row) {
          return;
        }

        if (
          row.contains(
            event.relatedTarget
          )
        ) {
          return;
        }

        setDiagramRowHighlight(
          row.dataset.manholeRow,
          false
        );
      }
    );

  elements.tableBody
    ?.addEventListener(
      "focusin",
      event => {
        const row =
          event.target.closest?.(
            "[data-manhole-row]"
          );

        if (row) {
          setDiagramRowHighlight(
            row.dataset.manholeRow,
            true
          );
        }
      }
    );

  elements.tableBody
    ?.addEventListener(
      "focusout",
      event => {
        const row =
          event.target.closest?.(
            "[data-manhole-row]"
          );

        if (!row) {
          return;
        }

        if (
          row.contains(
            event.relatedTarget
          )
        ) {
          return;
        }

        setDiagramRowHighlight(
          row.dataset.manholeRow,
          false
        );
      }
    );

  document
    .querySelectorAll(
      "[data-manhole-unit]"
    )
    .forEach(
      button => {
        button.addEventListener(
          "click",
          () => {
            changeUnit(
              button.dataset
                .manholeUnit
            );
          }
        );
      }
    );

  elements.saveButton
    ?.addEventListener(
      "click",
      saveDocument
    );

  elements.closeUnknownButton
    ?.addEventListener(
      "click",
      closeUnknownRows
    );

  elements.alertReload
    ?.addEventListener(
      "click",
      () => {
        if (
          !state.loading &&
          !state.dirty
        ) {
          loadDocument({
            quiet:
              state.view === "ready"
          });
        }
      }
    );

  window.addEventListener(
    "focus",
    refreshAfterReturn
  );

  document.addEventListener(
    "visibilitychange",
    refreshAfterReturn
  );

  const isMobileAppEntry =
    new URLSearchParams(
      window.location.search
    ).get("source") ===
    "mobile-app";

  if (elements.closeButton) {
    elements.closeButton.hidden =
      !isMobileAppEntry;
  }

  elements.closeButton
    ?.addEventListener(
      "click",
      () => {
        window.location.replace(
          "/mobile-app/"
        );
      }
    );

  /*
    업무일지로 돌아가기: 이동은 shift-log-navigation.js가 맡고,
    여기서는 저장하지 않은 내용이 있을 때만 한 번 물어본다.
    '확인'을 누른 뒤에는 브라우저의 나가기 확인 창을 또 띄우지 않는다.
  */
  let leaveConfirmed = false;

  window.addEventListener(
    "gs-shift-log-before-return",
    event => {
      if (!state.dirty) {
        return;
      }

      leaveConfirmed =
        window.confirm(
          "저장하지 않은 변경사항이 있습니다. 저장하지 않고 업무일지로 돌아갈까요?"
        );

      if (!leaveConfirmed) {
        event.preventDefault();
      }
    }
  );

  window.addEventListener(
    "pageshow",
    () => {
      leaveConfirmed = false;
    }
  );

  window.addEventListener(
    "beforeunload",
    event => {
      if (
        !state.dirty ||
        leaveConfirmed
      ) {
        return;
      }

      event.preventDefault();
      event.returnValue = "";
    }
  );

  loadDocument();
})();

/* =========================================================
   MANHOLE_PANEL_HEIGHT_SYNC_V10

   Desktop:
   Keep the right management-list panel the same total height
   as the left diagram panel.

   Stacked/mobile layout:
   Remove the forced height.
========================================================= */

(function installManholePanelHeightSyncV10() {
  if (
    window.__manholePanelHeightSyncV10Installed ===
    true
  ) {
    return;
  }

  window.__manholePanelHeightSyncV10Installed =
    true;


  function initializeManholePanelHeightSyncV10() {
    const diagram =
      document.querySelector(
        ".manhole-original-diagram"
      );

    const listPanel =
      document.querySelector(
        ".manhole-list-panel"
      );


    if (
      !diagram ||
      !listPanel
    ) {
      return;
    }


    const leftPanel =
      diagram.closest(
        "section"
      ) ||
      diagram.parentElement;


    if (!leftPanel) {
      return;
    }


    let frameRequest =
      0;


    function clearListPanelHeight() {
      listPanel.style.removeProperty(
        "height"
      );

      listPanel.style.removeProperty(
        "max-height"
      );
    }


    function syncPanelHeight() {
      if (frameRequest) {
        cancelAnimationFrame(
          frameRequest
        );
      }


      frameRequest =
        requestAnimationFrame(
          () => {
            frameRequest =
              0;

            clearListPanelHeight();


            const leftRect =
              leftPanel.getBoundingClientRect();

            const rightRect =
              listPanel.getBoundingClientRect();


            /*
              When the cards are stacked vertically,
              their top positions are different.
              Do not force matching height in that layout.
            */
            const sameRow =
              Math.abs(
                leftRect.top -
                rightRect.top
              ) < 24;


            if (!sameRow) {
              return;
            }


            const targetHeight =
              Math.round(
                leftRect.height
              );


            if (
              !Number.isFinite(
                targetHeight
              ) ||
              targetHeight < 300
            ) {
              return;
            }


            listPanel.style.height =
              `${targetHeight}px`;

            listPanel.style.maxHeight =
              `${targetHeight}px`;
          }
        );
    }


    const diagramImage =
      diagram.querySelector(
        "img"
      );


    if (
      diagramImage &&
      !diagramImage.complete
    ) {
      diagramImage.addEventListener(
        "load",
        syncPanelHeight,
        {
          once:
            true
        }
      );
    }


    if (
      typeof ResizeObserver ===
      "function"
    ) {
      const observer =
        new ResizeObserver(
          syncPanelHeight
        );

      observer.observe(
        leftPanel
      );
    }


    window.addEventListener(
      "resize",
      syncPanelHeight,
      {
        passive:
          true
      }
    );


    syncPanelHeight();
  }


  if (
    document.readyState ===
    "loading"
  ) {
    document.addEventListener(
      "DOMContentLoaded",
      initializeManholePanelHeightSyncV10,
      {
        once:
          true
      }
    );

  } else {
    initializeManholePanelHeightSyncV10();
  }
})();
