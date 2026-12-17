/* Co-firing unit-1 allocation shares by effective date (COFIRING_ALLOCATION_RATIO_V1).
   A share saved for a date applies to that date and every later date until the
   next saved date. Before the first saved date both fuels keep the 50:50 split.
   The closing API reads the same effective value, so every screen closes a day
   with one server-owned share instead of a per-browser preference. */
export const ALLOCATION_RATIO_TABLE = 'cofiring_allocation_ratio_history';
export const DEFAULT_ALLOCATION = Object.freeze({ organic: 50, manure: 50 });

// 0~100 %, at most two decimals (the screen sends whole numbers).
export function validShare(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100 &&
    Math.abs(Math.round(value * 100) - value * 100) < 1e-6;
}

export function validRatioDate(value) {
  if (typeof value !== 'string' || !/^20\d{2}-\d{2}-\d{2}$/.test(value) || value < '2021-01-01') return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export async function ensureAllocationRatioTable(db) {
  await db.prepare(`CREATE TABLE IF NOT EXISTS ${ALLOCATION_RATIO_TABLE} (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    effective_date TEXT NOT NULL,
    organic_unit1_percent REAL NOT NULL,
    manure_unit1_percent REAL NOT NULL,
    request_id TEXT NOT NULL UNIQUE,
    updated_by_id TEXT NOT NULL,
    updated_by_name TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`).run();
  await db.prepare(`CREATE INDEX IF NOT EXISTS idx_${ALLOCATION_RATIO_TABLE}_effective
    ON ${ALLOCATION_RATIO_TABLE}(effective_date DESC, id DESC)`).run();
}

export function convertAllocationRow(row) {
  if (!row) return null;
  const organic = Number(row.organic_unit1_percent), manure = Number(row.manure_unit1_percent);
  if (!validRatioDate(String(row.effective_date || '')) || !validShare(organic) || !validShare(manure)) return null;
  return {
    effectiveDate: String(row.effective_date), organic, manure,
    updatedById: String(row.updated_by_id || ''), updatedByName: String(row.updated_by_name || ''),
    updatedAt: String(row.updated_at || ''), id: Number(row.id)
  };
}

// The latest share saved on or before targetDate, or the 50:50 default.
export async function effectiveAllocation(db, targetDate) {
  await ensureAllocationRatioTable(db);
  const row = await db.prepare(`SELECT * FROM ${ALLOCATION_RATIO_TABLE}
    WHERE effective_date <= ? ORDER BY effective_date DESC, id DESC LIMIT 1`).bind(targetDate).first();
  if (row && !convertAllocationRow(row)) throw new Error('저장된 배분비 형식이 올바르지 않습니다.');
  const entry = convertAllocationRow(row);
  return entry
    ? { source: 'saved', ...entry }
    : { source: 'default', effectiveDate: null, ...DEFAULT_ALLOCATION, updatedById: '', updatedByName: '', updatedAt: '', id: 0 };
}
