/* ARM_ROLL_COMPACT_V1 (2026-12-29)
 * ARM ROLL · SCRAP BOX 화면용 조회.
 *
 * - BO1·BO2 업무일지에서 BOX 이름이 들어간 줄만 보낸다(90일 + 앞 60일도 수백 KB 안).
 * - 신규 일지(shift_logs)를 먼저 쓰고, 같은 날짜·근무·보직의 신규 일지가 없을 때만 예전 일지(legacy_logs)를 쓴다.
 * - 읽기만 한다. 로그인한 사람은 누구나 볼 수 있다(효율팀 자료와 같다).
 */

const MAX_DAYS = 500;
const ROLES = ["BO1", "BO2"];
const BOX_NAME = /(?:arm\s*[-_/]?\s*roll|armroll|scrap|scap)/i;

function jsonResponse(data, status = 200) {
  return Response.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store, no-cache, must-revalidate",
      "X-Content-Type-Options": "nosniff"
    }
  });
}

const normalizeText = value => String(value ?? "").trim();

function isIsoDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

const dayCount = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000) + 1;

function normalizeShift(value) {
  const shift = normalizeText(value).toUpperCase().replace(/[^A-Z]/g, "");
  return shift === "NS" || shift === "N" || shift === "NIGHT" ? "NS" : "DS";
}

function getBearerToken(request) {
  const match = normalizeText(request.headers.get("Authorization")).match(/^Bearer\s+(.+)$/i);
  return normalizeText(match?.[1]);
}

async function hashSessionToken(token) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

/* 세션 확인만 한다(지우거나 고치지 않는다) */
async function requireSession(context) {
  const token = getBearerToken(context.request);
  if (!token) return jsonResponse({ ok: false, message: "로그인이 필요합니다." }, 401);
  const session = await context.env.DB
    .prepare(`
      SELECT session.expires_at, user.is_active
      FROM shift_log_sessions AS session
      INNER JOIN users AS user ON user.employee_no = session.employee_no
      WHERE session.token_hash = ?
      LIMIT 1
    `)
    .bind(await hashSessionToken(token))
    .first();
  const expiresAt = Date.parse(session?.expires_at || "");
  if (!session || Number(session.is_active) !== 1 || !Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
    return jsonResponse({ ok: false, message: "로그인 세션이 만료되었습니다. 다시 로그인해 주세요." }, 401);
  }
  return null;
}

/* ---------- 일지에서 BOX 줄만 ---------- */
function textOf(value) {
  if (typeof value === "string") return value;
  if (value && typeof value === "object") return String(value.content || value.text || "");
  return "";
}

function linesOf(values) {
  return values
    .flatMap(value => textOf(value).replace(/\r\n?/g, "\n").split("\n"))
    .map(line => line.trim())
    .filter(Boolean);
}

function boxLines(values, skip = new Set()) {
  const seen = new Set(skip);
  const result = [];
  for (const line of linesOf(values)) {
    if (seen.has(line) || !BOX_NAME.test(line.normalize("NFKC"))) continue;
    seen.add(line);
    result.push(line);
  }
  return result;
}

function parseJson(text, fallback) {
  try {
    const value = JSON.parse(text || "");
    return value ?? fallback;
  } catch {
    return fallback;
  }
}

function toCompactLog(base, operationValues, otherValues) {
  const operation = boxLines(operationValues);
  const other = boxLines(otherValues, new Set(operation));
  if (!operation.length && !other.length) return null;
  return { ...base, operationStatus: operation.join("\n"), note: other.join("\n") };
}

function compactShiftLog(row) {
  const log = parseJson(row?.log_json, {});
  if (!log || typeof log !== "object") return null;
  const items = Array.isArray(log.operationItems) ? log.operationItems : Array.isArray(log.operationStatusItems) ? log.operationStatusItems : [];
  const others = [];
  for (const key of ["entries", "tmEntries", "handoverEntries", "remarkEntries"]) {
    if (Array.isArray(log[key])) others.push(...log[key]);
  }
  others.push(log.note);
  return toCompactLog({
    id: normalizeText(row.id),
    date: normalizeText(row.work_date),
    shift: normalizeShift(row.shift),
    role: normalizeText(row.role).toUpperCase(),
    author: normalizeText(row.author),
    updatedAt: normalizeText(row.updated_at || log.operationStatusUpdatedAt || row.created_at),
    source: "shared-d1"
  }, [log.operationStatus, log.operationStatusContent, ...items.map(item => [item?.name, item?.content].filter(Boolean).join(" : "))], others);
}

function compactLegacyLog(row) {
  const entries = parseJson(row?.entries_json, []);
  return toCompactLog({
    id: `legacy-${normalizeText(row.id)}`,
    date: normalizeText(row.work_date),
    shift: normalizeShift(row.shift),
    role: normalizeText(row.role).toUpperCase(),
    author: normalizeText(row.author),
    updatedAt: normalizeText(row.updated_at || row.source_updated_at),
    source: "legacy"
  }, [row.operation_status], Array.isArray(entries) ? entries : []);
}

export async function onRequestGet(context) {
  try {
    if (!context.env.DB) return jsonResponse({ ok: false, message: "D1 바인딩 DB가 등록되지 않았습니다." }, 500);
    const url = new URL(context.request.url);
    const from = normalizeText(url.searchParams.get("from"));
    const to = normalizeText(url.searchParams.get("to"));
    if (!isIsoDate(from) || !isIsoDate(to) || from > to) {
      return jsonResponse({ ok: false, message: "조회 기간(from, to)을 확인해 주세요." }, 400);
    }
    if (dayCount(from, to) > MAX_DAYS) {
      return jsonResponse({ ok: false, message: `한 번에 ${MAX_DAYS}일까지 조회할 수 있습니다.` }, 400);
    }
    const sessionError = await requireSession(context);
    if (sessionError) return sessionError;

    const database = context.env.DB;
    const roles = ROLES.map(() => "?").join(", ");
    const [shared, legacy] = await Promise.all([
      database.prepare(`
        SELECT id, work_date, shift, role, author, created_at, updated_at, log_json
        FROM shift_logs
        WHERE work_date >= ? AND work_date <= ? AND role IN (${roles})
        ORDER BY work_date, shift, role
      `).bind(from, to, ...ROLES).all(),
      database.prepare(`
        SELECT legacy.id, legacy.work_date, legacy.shift, legacy.role, legacy.author,
          legacy.updated_at, legacy.source_updated_at, legacy.operation_status, legacy.entries_json
        FROM legacy_logs AS legacy
        WHERE legacy.work_date >= ? AND legacy.work_date <= ? AND legacy.role IN (${roles})
          AND NOT EXISTS (
            SELECT 1 FROM shift_logs AS shared
            WHERE shared.work_date = legacy.work_date AND shared.shift = legacy.shift AND shared.role = legacy.role
          )
          AND NOT EXISTS (
            SELECT 1 FROM legacy_log_suppressions AS suppressed
            WHERE suppressed.legacy_diary_id = legacy.legacy_diary_id AND suppressed.work_date = legacy.work_date
              AND suppressed.shift = legacy.shift AND suppressed.role = legacy.role
          )
        ORDER BY legacy.work_date, legacy.shift, legacy.role
      `).bind(from, to, ...ROLES).all()
    ]);

    const logs = [
      ...(shared.results || []).map(compactShiftLog),
      ...(legacy.results || []).map(compactLegacyLog)
    ].filter(Boolean);
    return jsonResponse({ ok: true, from, to, count: logs.length, logs });
  } catch (error) {
    console.error("ARM ROLL BOX 일지 조회 오류:", error);
    return jsonResponse({ ok: false, message: "ARM ROLL BOX 일지를 불러오지 못했습니다.", error: String(error?.message || error) }, 500);
  }
}

export const __armRollBoxLogsTest = { boxLines, compactShiftLog, compactLegacyLog, normalizeShift, isIsoDate, dayCount, MAX_DAYS };
