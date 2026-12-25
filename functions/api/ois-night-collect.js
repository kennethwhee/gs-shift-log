/* OIS_NIGHT_COLLECT_V1 — 새벽 자동 수집 상태 보기(모든 로그인 사용자) · 켜기/끄기(최고관리자)
 * GET  /api/ois-night-collect            → 켜짐 여부, 최근 3일 자료별 상태, 회사 PC 마지막 연결
 * POST /api/ois-night-collect {enabled}  → 켜기/끄기. 조회 요청은 여기서 만들지 않는다.
 */
import { authenticateEmployeeRequest } from '../_shared/employee-auth.js';
import { readNight, setNightEnabled } from '../_shared/ois-night-collect-v1.js';

const json = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const failed = (error, message) => {
  console.error('새벽 자동 수집 API 오류:', error);
  return json({ ok: false, message }, 500);
};

export async function onRequestGet(context) {
  try {
    const auth = await authenticateEmployeeRequest(context);
    if (auth.error) return auth.error;
    return json({ ok: true, canEdit: auth.user.isSuperAdmin, ...(await readNight(context.env.DB)) });
  } catch (error) {
    return failed(error, '새벽 자동 수집 상태를 불러오지 못했습니다.');
  }
}

export async function onRequestPost(context) {
  try {
    const auth = await authenticateEmployeeRequest(context);
    if (auth.error) return auth.error;
    if (!auth.user.isSuperAdmin) return json({ ok: false, message: '새벽 자동 수집은 최고관리자만 켜고 끌 수 있습니다.' }, 403);
    const body = await context.request.json().catch(() => null);
    if (typeof body?.enabled !== 'boolean') return json({ ok: false, message: '켜기 또는 끄기를 확인해 주세요.' }, 400);
    await setNightEnabled(context.env.DB, body.enabled, auth.user.employeeNo);
    return json({ ok: true, canEdit: true, ...(await readNight(context.env.DB)) });
  } catch (error) {
    return failed(error, '새벽 자동 수집 설정을 저장하지 못했습니다.');
  }
}
