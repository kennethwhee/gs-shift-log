/* Public KPX inland SMP only. Existing /api/smp-price summary consumers are preserved. */
const KPX_URL = 'https://kpx.or.kr/smpInland.es?mid=a10404080100&device=pc';
const TIMEOUT_MS = 15000;
const noStore = 'no-store, no-cache, must-revalidate';
const clean = value => String(value ?? '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&#160;/g, ' ')
  .replace(/&minus;|&#8722;/g, '-').replace(/\s+/g, ' ').trim();
const cells = row => [...row.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(match => clean(match[1]));
const number = value => {
  const text = String(value ?? '').replace(/,/g, '').trim();
  return /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(text) && Number.isFinite(Number(text)) ? Number(text) : null;
};
export function validDate(date) {
  return typeof date === 'string' && /^20\d{2}-\d{2}-\d{2}$/.test(date) &&
    Number.isFinite(Date.parse(date + 'T00:00:00Z')) && new Date(date + 'T00:00:00Z').toISOString().slice(0, 10) === date;
}
function shift(date, days) {
  return new Date(Date.parse(date + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10);
}
export function parseKpxPage(html, targetDate, today) {
  if (!validDate(targetDate) || !validDate(today)) throw new Error('Invalid date');
  const issueInput = [...html.matchAll(/<input\b[^>]*>/gi)].find(match => /\bname\s*=\s*["']issue_date["']/i.test(match[0]));
  const issueDate = issueInput?.[0].match(/\bvalue\s*=\s*["']([^"']*)["']/i)?.[1];
  if (issueDate !== targetDate) throw new Error('KPX response date mismatch');
  const table = [...html.matchAll(/<table\b[^>]*>[\s\S]*?<\/table>/gi)]
    .map(match => match[0]).find(value => /<caption\b[^>]*>\s*육지\s*SMP\s*<\/caption>/i.test(value));
  if (!table) throw new Error('KPX SMP table missing');
  const rows = [...table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map(match => cells(match[1]));
  const heading = rows.shift();
  if (heading?.[0] !== '구분' || heading.length < 2 || heading.length > 8) throw new Error('KPX date headings missing');
  const dates = heading.slice(1).map((label, index, all) => {
    const match = label.match(/^(\d{1,2})\.(\d{1,2})\s*\([일월화수목금토]\)$/);
    const date = shift(targetDate, index - all.length + 1);
    if (!match || Number(date.slice(5, 7)) !== Number(match[1]) || Number(date.slice(8)) !== Number(match[2])) {
      throw new Error('KPX date column mismatch');
    }
    return date;
  });
  const byHour = new Map(), summaries = {};
  for (const row of rows) {
    if (row.length !== heading.length) throw new Error('KPX cell count mismatch');
    const hour = row[0].match(/^(\d{1,2})\s*h$/i);
    if (hour) {
      const h = Number(hour[1]);
      if (h < 1 || h > 24 || byHour.has(h)) throw new Error('KPX duplicate or invalid hour');
      byHour.set(h, row.slice(1).map(number));
    } else if (['최대', '최소', '가중평균'].includes(row[0])) {
      if (summaries[row[0]]) throw new Error('KPX duplicate summary');
      summaries[row[0]] = row.slice(1).map(number);
    }
  }
  if (byHour.size !== 24 || !['최대', '최소', '가중평균'].every(key => summaries[key])) {
    throw new Error('KPX 24-hour table incomplete');
  }
  return dates.map((date, col) => {
    const hourly = Array.from({ length: 24 }, (_, index) => byHour.get(index + 1)[col]);
    const maximum = summaries['최대'][col], minimum = summaries['최소'][col], weightedAverage = summaries['가중평균'][col];
    const count = hourly.filter(value => value !== null).length;
    const allZero = count === 24 && hourly.every(value => value === 0) && [maximum, minimum, weightedAverage].every(value => value === 0);
    const state = count === 0 || (allZero && date >= today) ? 'unpublished' :
      count !== 24 || [maximum, minimum, weightedAverage].some(value => value === null) ? 'partial' : 'available';
    if (state === 'available' && (Math.abs(Math.max(...hourly) - maximum) > 0.011 ||
      Math.abs(Math.min(...hourly) - minimum) > 0.011 || weightedAverage < minimum - 0.011 || weightedAverage > maximum + 0.011)) {
      throw new Error('KPX summary does not match hourly prices');
    }
    // A future all-zero column is a placeholder, not 24 confirmed zero-price hours.
    return { targetDate: date, sourceDate: date, state, availableHours: state === 'unpublished' ? 0 : count,
      hourly: state === 'unpublished' ? Array(24).fill(null) : hourly,
      maximum: state === 'unpublished' ? null : maximum, minimum: state === 'unpublished' ? null : minimum,
      weightedAverage: state === 'unpublished' ? null : weightedAverage };
  });
}
function json(value, status = 200, cache = noStore) {
  return Response.json(value, { status, headers: { 'Cache-Control': cache, 'X-Content-Type-Options': 'nosniff' } });
}
export async function onRequestGet(context) {
  const date = new URL(context.request.url).searchParams.get('date');
  const today = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
  if (!validDate(date) || date > shift(today, 31)) {
    return json({ ok: false, message: '조회 날짜는 YYYY-MM-DD 형식으로, 오늘부터 31일 이내까지 선택해 주세요.' }, 400);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    // The observed KPX form uses issue_date. GET supports it without POST/CSRF/session side effects.
    const response = await fetch(KPX_URL + '&issue_date=' + encodeURIComponent(date), {
      method: 'GET', signal: controller.signal, redirect: 'follow',
      headers: { Accept: 'text/html', 'Accept-Language': 'ko-KR,ko;q=0.9' }
    });
    if (!response.ok) throw new Error('KPX upstream HTTP ' + response.status);
    const html = await response.text();
    if (html.length > 600000) throw new Error('KPX response too large');
    const days = parseKpxPage(html, date, today);
    const item = days.find(day => day.targetDate === date);
    if (!item) throw new Error('KPX requested day missing');
    return json({ ok: true, date, region: 'land', regionLabel: '육지', unit: '원/kWh',
      source: '전력거래소 계통한계가격(SMP)', sourceUrl: KPX_URL + '&issue_date=' + date,
      collectedAt: new Date().toISOString(), item, days,
      message: item.state === 'unpublished' ? 'KPX 미공개 또는 전 시간대 0값입니다. 공개 여부 확인 전 계산을 보류합니다.' :
        item.state === 'partial' ? '일부 시간대 자료가 없어 감발 계산을 보류합니다.' : ''
    }, 200, item.state === 'available' ? 'public, max-age=120, s-maxage=120' : noStore);
  } catch (error) {
    console.error('KPX hourly SMP:', String(error?.message || error));
    return json({ ok: false, message: error?.name === 'AbortError' ?
      'KPX 응답 시간이 초과되었습니다. 다시 조회해 주세요.' :
      'KPX 시간별 SMP 자료를 확인하지 못했습니다. 원문을 확인하거나 잠시 후 다시 조회해 주세요.' }, 502);
  } finally { clearTimeout(timer); }
}
