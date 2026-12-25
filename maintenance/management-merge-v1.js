/* MANAGEMENT_MERGE_V1: 맨홀 개폐관리 · Logic 개선 · 작업필요사항이 같이 쓰는 '겹친 저장 합치기'
   불러온 때(base) · 내 것(mine) · 서버 최신(theirs)을 줄·칸 단위로 합친다. 화면과 통신은 다루지 않는다(테스트가 같이 씀).
   - 나만 고친 칸은 내 값, 상대만 고친 칸은 상대 값, 둘이 같은 값으로 고쳤으면 그 값.
   - 둘 다 다르게 고친 칸은 내 값을 넣어 두고 conflicts에 남긴다. 저장할지는 화면이 물어본다.
   - 지운 줄은 상대가 고치지 않았으면 지우고, 상대가 고쳤으면 남긴 뒤 conflicts에 적는다.
   - 줄 순서는 내 순서이고, 상대가 새로 넣은 줄은 맨 뒤에 붙인다. */
(function (root) {
  'use strict';
  const plain = value => (value === undefined || value === null ? '' : String(value)).replace(/\r\n?/g, '\n').trim();
  const list = value => (Array.isArray(value) ? value : []);

  function merge3({ base, mine, theirs, fields, key = 'id' }) {
    const keyOf = row => plain(row?.[key]);
    const byKey = rows => new Map(list(rows).map(row => [keyOf(row), row]));
    const before = byKey(base), own = byKey(mine), other = byKey(theirs);
    const rows = [], conflicts = [], taken = new Set();
    const differs = (a, b) => fields.some(field => plain(a?.[field]) !== plain(b?.[field]));

    for (const row of list(mine)) {
      const id = keyOf(row), old = before.get(id), latest = other.get(id);
      if (!latest) {
        if (!old) rows.push({ ...row });                       // 내가 새로 넣은 줄
        else if (differs(row, old)) {                          // 상대가 지웠지만 나는 고친 줄
          rows.push({ ...row });
          conflicts.push({ key: id, kind: 'deleted-by-other', mine: row, theirs: null });
        } else taken.add(id);                                  // 상대가 지운 줄
        continue;
      }
      const merged = { ...latest, ...row };
      for (const field of fields) {
        const mineValue = plain(row[field]), oldValue = plain(old?.[field]), theirValue = plain(latest[field]);
        if (mineValue === theirValue || theirValue === oldValue) continue;   // 같은 값이거나 나만 고침
        if (mineValue === oldValue) { merged[field] = latest[field]; taken.add(id); continue; }
        conflicts.push({ key: id, kind: 'both-changed', field, mine: row, theirs: latest });
      }
      rows.push(merged);
    }
    for (const row of list(theirs)) {
      const id = keyOf(row);
      if (own.has(id)) continue;
      const old = before.get(id);
      if (!old) { rows.push({ ...row }); taken.add(id); }      // 상대가 새로 넣은 줄
      else if (differs(row, old)) {                            // 내가 지웠지만 상대가 고친 줄
        rows.push({ ...row });
        conflicts.push({ key: id, kind: 'deleted-by-me', mine: null, theirs: row });
      }
    }
    return { rows, conflicts, taken: [...taken] };
  }

  root.GSManagementMerge = Object.freeze({ merge3 });
})(typeof globalThis === 'object' ? globalThis : this);
