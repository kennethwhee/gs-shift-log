/* Co-firing unit-1 allocation shares V1 (COFIRING_ALLOCATION_RATIO_V1).
   GET  ?targetDate=YYYY-MM-DD -> effective organic/manure share for that day
        (the latest share saved on or before it, otherwise 50:50).
   POST {effectiveDate,organic,manure,requestId} -> append a share for one day.
   The organic share splits the inventory-balance usage between unit 1 and 2;
   the manure share is used by the screen's apply button. */
import {
  ALLOCATION_RATIO_TABLE as TABLE, ensureAllocationRatioTable, convertAllocationRow,
  effectiveAllocation, validShare, validRatioDate
} from '../_shared/cofiring-allocation-ratio.js';

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: {
  'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
const text = value => typeof value === 'string' ? value.trim() : '';
const koreanToday = () => new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);

async function authenticate(context) {
  const db = context.env?.DB; if (!db) return { error: json({ ok: false, message: 'D1 바인딩 DB가 등록되지 않았습니다.' }, 503) };
  const authorization = text(context.request.headers.get('Authorization'));
  const token = /^Bearer\s+(.+)$/i.exec(authorization)?.[1]?.trim();
  if (!token) return { error: json({ ok: false, message: '로그인이 필요합니다.' }, 401) };
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  const hash = [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
  const row = await db.prepare(`SELECT session.employee_no, session.expires_at, user.name, user.is_active
    FROM shift_log_sessions AS session INNER JOIN users AS user ON user.employee_no = session.employee_no
    WHERE session.token_hash = ? LIMIT 1`).bind(hash).first();
  const now = new Date(), expires = new Date(row?.expires_at || 0);
  if (!row || Number(row.is_active) !== 1 || !Number.isFinite(expires.getTime()) || expires <= now) {
    await db.prepare('DELETE FROM shift_log_sessions WHERE token_hash = ?').bind(hash).run();
    return { error: json({ ok: false, message: '로그인 세션이 만료되었습니다. 다시 로그인해 주세요.' }, 401) };
  }
  await db.prepare('UPDATE shift_log_sessions SET last_used_at = ? WHERE token_hash = ?').bind(now.toISOString(), hash).run();
  return { user: { employeeNo: String(row.employee_no).trim(), name: String(row.name || '').trim() } };
}

function publicState(targetDate, entry) {
  return { ok: true, targetDate, source: entry.source, effectiveDate: entry.effectiveDate,
    organic: entry.organic, manure: entry.manure, updatedByName: entry.updatedByName, updatedAt: entry.updatedAt };
}

export async function onRequestGet(context) {
  try {
    const auth = await authenticate(context); if (auth.error) return auth.error;
    const targetDate = new URL(context.request.url).searchParams.get('targetDate');
    if (!validRatioDate(targetDate)) return json({ ok: false, message: '계산일은 YYYY-MM-DD 형식의 날짜 하나로 선택해 주세요.' }, 400);
    return json(publicState(targetDate, await effectiveAllocation(context.env.DB, targetDate)));
  } catch (error) {
    console.error('cofiring allocation ratio read failed:', error instanceof Error ? error.message : 'unknown error');
    return json({ ok: false, message: '유기성·축분 배분비를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.' }, 500);
  }
}

export async function onRequestPost(context) {
  try {
    const auth = await authenticate(context); if (auth.error) return auth.error;
    const req = context.request, origin = req.headers.get('Origin');
    if (origin && origin !== new URL(req.url).origin) return json({ ok: false, message: '같은 업무일지 화면에서 저장해 주세요.' }, 403);
    if (req.headers.get('X-ShiftLog-Client') !== 'desktop' || /Android|iPhone|iPad|iPod|Mobile/i.test(req.headers.get('User-Agent') || ''))
      return json({ ok: false, message: '배분비는 로그인한 PC 화면에서 저장할 수 있습니다.' }, 403);
    if (!/^application\/json(?:\s*;|$)/i.test(req.headers.get('Content-Type') || '')) return json({ ok: false, message: 'JSON 형식으로 저장해 주세요.' }, 415);
    if (Number(req.headers.get('Content-Length') || 0) > 2048) return json({ ok: false, message: '저장 요청이 너무 큽니다.' }, 413);
    const raw = await req.text(); if (new TextEncoder().encode(raw).length > 2048) return json({ ok: false, message: '저장 요청이 너무 큽니다.' }, 413);
    let body; try { body = JSON.parse(raw); } catch (_) { return json({ ok: false, message: '저장 요청 형식이 올바르지 않습니다.' }, 400); }
    const allowed = ['effectiveDate', 'organic', 'manure', 'requestId'];
    if (!body || Array.isArray(body) || typeof body !== 'object' || Object.keys(body).some(k => !allowed.includes(k)) ||
      !validRatioDate(body.effectiveDate) || typeof body.requestId !== 'string' || !/^[a-f0-9-]{20,64}$/i.test(body.requestId))
      return json({ ok: false, message: '배분비를 저장할 날짜와 저장 정보를 확인해 주세요.' }, 400);
    if (body.effectiveDate > koreanToday()) return json({ ok: false, message: '오늘 이후 날짜의 배분비는 저장할 수 없습니다.' }, 400);
    if (!validShare(body.organic) || !validShare(body.manure))
      return json({ ok: false, message: '유기성·축분 1호기 배분비는 0~100% (소수 둘째 자리까지)로 입력해 주세요.' }, 400);
    const db = context.env.DB; await ensureAllocationRatioTable(db);
    const repeated = convertAllocationRow(await db.prepare(`SELECT * FROM ${TABLE} WHERE request_id = ? LIMIT 1`).bind(body.requestId).first());
    if (repeated) {
      if (repeated.effectiveDate !== body.effectiveDate || repeated.organic !== body.organic || repeated.manure !== body.manure ||
        repeated.updatedById !== auth.user.employeeNo) return json({ ok: false, code: 'REQUEST_CONFLICT', message: '이미 다른 내용으로 처리된 저장 요청입니다.' }, 409);
      return json({ ok: true, entry: repeated, replayed: true });
    }
    await db.prepare(`INSERT INTO ${TABLE}(effective_date,organic_unit1_percent,manure_unit1_percent,request_id,updated_by_id,updated_by_name,updated_at)
      VALUES(?,?,?,?,?,?,?)`).bind(body.effectiveDate, body.organic, body.manure, body.requestId,
      auth.user.employeeNo, auth.user.name, new Date().toISOString()).run();
    const saved = convertAllocationRow(await db.prepare(`SELECT * FROM ${TABLE} WHERE request_id = ? LIMIT 1`).bind(body.requestId).first());
    if (!saved) return json({ ok: false, message: '배분비 저장 완료를 확인하지 못했습니다.' }, 500);
    return json({ ok: true, entry: saved, replayed: false });
  } catch (error) {
    console.error('cofiring allocation ratio save failed:', error instanceof Error ? error.message : 'unknown error');
    return json({ ok: false, message: '배분비를 저장하지 못했습니다. 입력값은 유지됩니다.' }, 500);
  }
}

export async function onRequest(context) {
  if (context.request.method === 'GET') return onRequestGet(context);
  if (context.request.method === 'POST') return onRequestPost(context);
  return json({ ok: false, message: '지원하지 않는 요청 방식입니다.' }, 405);
}
