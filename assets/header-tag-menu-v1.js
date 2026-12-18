/* GS_HEADER_TAG_MENU_V1 / 20261218
 * 계획정비대비 > 태그 관리 > Yellow Tag · Red Tag (PC · 휴대폰 공통).
 * - 처음엔 접힘. '태그 관리'를 누르면 펼치고, 다시 누르면 접는다(화면 이동 없음).
 * - 계획정비대비가 접히면(더보기 메뉴를 닫을 때 포함) 같이 접는다 → 다음에 열면 다시 접힌 상태.
 * - Yellow Tag · Red Tag 이동과 [업무일지로 돌아가기]는 기존 shift-log-navigation.js(data-shift-log-target)가 맡는다.
 */
(() => {
  'use strict';

  function initialize() {
    const toggle = document.getElementById('tagManagementHeaderButton');
    const group = document.getElementById('tagManagementHeaderSubmenuPanel');
    const parentPanel = document.getElementById('plannedMaintenanceHeaderSubmenuPanel');
    if (!toggle || !group || toggle.dataset.tagMenuBound === 'true') return;
    toggle.dataset.tagMenuBound = 'true';

    function setOpen(open) {
      group.hidden = !open;
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    }

    toggle.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      setOpen(group.hidden);
    });

    if (parentPanel && typeof MutationObserver === 'function') {
      new MutationObserver(() => {
        if (parentPanel.hidden && !group.hidden) setOpen(false);
      }).observe(parentPanel, { attributes: true, attributeFilter: ['hidden'] });
    }

    setOpen(false);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initialize, { once: true });
  } else {
    initialize();
  }
})();
