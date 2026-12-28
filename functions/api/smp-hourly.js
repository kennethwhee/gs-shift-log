/* Public KPX inland SMP only. Existing /api/smp-price summary consumers are preserved. */
const KPX_URL = 'https://kpx.or.kr/smpInland.es?mid=a10404080100&device=pc';
const EPSIS_CHART_URL = 'https://epsis.kpx.or.kr/epsisnew/selectEkmaSmpShdChart.do?menuId=040202';
const EPSIS_DATA_URL = 'https://epsis.kpx.or.kr/epsisnew/selectEkmaSmpShd.ajax';
const TIMEOUT_MS = 25000;
/* SMP_DAY_AHEAD_V1 (2026-12-29)
 * EPSIS는 그날 00:20이 되어야 단가를 올린다. 내일 단가와 자정~00:20의 오늘 단가는 전력거래소 홈페이지에만 있다.
 * 그런데 홈페이지는 이 서버의 일반 조회(fetch)로는 연결되지 않아, Cloudflare 브라우저(BROWSER)로 연다.
 * 자주 열지 않는다: 누가 화면에서 그 날짜를 볼 때만 열고, 받은 단가는 D1에 남겨 다시 열지 않는다(보통 하루 한 번).
 * 아직 안 올라왔을 때만 1시간이 지난 뒤 다시 연다([다시 조회]를 누르면 10분). 내일 단가는 낮 12시 전에는 보지 않는다. */
const STORE = 'smp_hourly_days_v1';
const MINUTE = 60000;
const FIRST_HOUR = 12;
const PAGE_AHEAD = 2;    // 홈페이지 한 장에 모레까지 7일이 나온다
const CHECKING = '확인 중';
// Match the existing working /api/smp-price request contract. No existing summary API changes.
const BROWSER_HEADERS = {
  'Accept-Language': 'ko-KR,ko;q=0.9,en;q=0.8',
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/150.0.0.0 Safari/537.36'
};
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
function dayRecord(date, hourly, maximum, minimum, weightedAverage, today, sourceDate = date) {
  const count = hourly.filter(value => value !== null).length;
  const allZero = count === 24 && hourly.every(value => value === 0) && [maximum, minimum, weightedAverage].every(value => value === 0);
  const state = count === 0 || (allZero && date >= today) ? 'unpublished' :
    count !== 24 || [maximum, minimum, weightedAverage].some(value => value === null) ? 'partial' : 'available';
  if (state === 'available' && (Math.abs(Math.max(...hourly) - maximum) > 0.011 ||
    Math.abs(Math.min(...hourly) - minimum) > 0.011 || weightedAverage < minimum - 0.011 || weightedAverage > maximum + 0.011)) {
    throw new Error('SMP summary does not match hourly prices');
  }
  return { targetDate: date, sourceDate, state, availableHours: state === 'unpublished' ? 0 : count,
    hourly: state === 'unpublished' ? Array(24).fill(null) : hourly,
    maximum: state === 'unpublished' ? null : maximum, minimum: state === 'unpublished' ? null : minimum,
    weightedAverage: state === 'unpublished' ? null : weightedAverage };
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
    // A future all-zero column is a placeholder, not 24 confirmed zero-price hours.
    return dayRecord(date, hourly, maximum, minimum, weightedAverage, today);
  });
}
export function parseEpsisDay(sourceText, targetDate, today) {
  if (!validDate(targetDate) || !validDate(today) || /<\s*(?:html|body|!doctype|script)\b/i.test(sourceText)) throw new Error('EPSIS response format mismatch');
  // Treat the provider's JavaScript response strictly as text; never eval it.
  const dates = [...sourceText.matchAll(/["']Date["']\s*:\s*["'](\d{4})\/(\d{2})\/(\d{2})["']/g)]
    .map(match => match.slice(1).join('-'));
  const fields = new Map();
  for (const match of sourceText.matchAll(/\b(c\d+)\s*=\s*textFormmat\(\s*["']([^"']*)["']\s*,/g)) {
    if (fields.has(match[1])) throw new Error('EPSIS duplicate hourly field');
    fields.set(match[1], number(match[2]));
  }
  if (!dates.length && !fields.size && /\bgridData\s*=\s*\[\s*\]\s*;/.test(sourceText) && /\bvar\s+c1\s*,/.test(sourceText)) {
    return dayRecord(targetDate, Array(24).fill(null), null, null, null, today, null);
  }
  if (dates.length !== 1 || dates[0] !== targetDate) throw new Error('EPSIS response date mismatch');
  if (fields.size !== 27 || !Array.from({length:27},(_,i)=>'c'+(i+1)).every(key=>fields.has(key))) throw new Error('EPSIS hourly fields incomplete');
  return dayRecord(targetDate, Array.from({length:24},(_,i)=>fields.get('c'+(i+1))), fields.get('c25'), fields.get('c26'), fields.get('c27'), today);
}
async function readText(url, options, signal, label) {
  const response = await fetch(url, {...options, redirect:'follow', signal});
  if (!response.ok) throw new Error(label + ' HTTP ' + response.status);
  const body = await response.text();
  if (body.length > 600000) throw new Error(label + ' response too large');
  return {response, body};
}
async function epsisDay(date, today, signal) {
  const session = await readText(EPSIS_CHART_URL, {method:'GET',headers:{Accept:'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',...BROWSER_HEADERS}}, signal, 'EPSIS session');
  const headers = session.response.headers;
  const cookies = typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : [headers.get('set-cookie') || ''];
  const cookie = cookies.map(value=>value.split(';')[0].trim()).filter(Boolean).join('; ');
  const data = await readText(EPSIS_DATA_URL, {method:'POST', headers:{
    Accept:'text/plain, text/javascript, */*; q=0.01', 'Content-Type':'application/x-www-form-urlencoded; charset=UTF-8',
    Origin:'https://epsis.kpx.or.kr', Referer:EPSIS_CHART_URL, 'X-Requested-With':'XMLHttpRequest', ...BROWSER_HEADERS,
    ...(cookie ? {Cookie:cookie} : {})
  }, body:new URLSearchParams({beginDate:date.replace(/-/g,''),endDate:date.replace(/-/g,''),selYear:'',selMonth:'',selKind:'land',locale:''}).toString()}, signal, 'EPSIS data');
  return { ...origin('epsis', date), item: parseEpsisDay(data.body,date,today) };
}
/* 홈페이지를 브라우저로 열어 표가 있는 HTML을 받는다. 그림·글꼴·스크립트는 받지 않는다. */
async function browserPage(browser, date, signal) {
  const late = new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('시간 초과')), { once: true }));
  const response = await Promise.race([browser.quickAction('content', {
    url: KPX_URL + '&issue_date=' + date, gotoOptions: { waitUntil: 'domcontentloaded', timeout: 12000 },
    rejectResourceTypes: ['image', 'stylesheet', 'font', 'media', 'script']
  }), late]);
  if (!response.ok) throw new Error('HTTP ' + response.status);
  const body = await response.json();
  if (body?.success !== true || typeof body.result !== 'string' || body.result.length > 600000) throw new Error('응답 형식이 다름');
  return body.result;
}
const iso = ms => new Date(ms).toISOString();
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
/* 날짜마다 한 줄: 받은 24시간 단가(아직 없으면 빈칸)와 홈페이지를 마지막으로 연 시각 */
const prepared = new WeakSet();
async function readRow(db, date) {
  if (!prepared.has(db)) {
    await db.prepare(`CREATE TABLE IF NOT EXISTS ${STORE} (target_date TEXT PRIMARY KEY, hourly_json TEXT, maximum REAL, minimum REAL,
      weighted_average REAL, source_kind TEXT NOT NULL DEFAULT '', collected_at TEXT NOT NULL DEFAULT '',
      checked_at TEXT NOT NULL DEFAULT '', check_note TEXT NOT NULL DEFAULT '')`).run();
    prepared.add(db);
  }
  return db.prepare(`SELECT * FROM ${STORE} WHERE target_date = ?`).bind(date).first();
}
function storedDay(row, date) {
  if (!row?.hourly_json) return null;
  const item = dayRecord(date, JSON.parse(row.hourly_json), row.maximum, row.minimum, row.weighted_average, date);
  return item.state === 'available' ? { ...origin(row.source_kind, date), item, collectedAt: row.collected_at } : null;
}
async function saveDays(db, items, sourceKind, at) {
  const ready = items.filter(item => item.state === 'available');
  if (ready.length) await db.batch(ready.map(item => db.prepare(`INSERT INTO ${STORE}
    (target_date, hourly_json, maximum, minimum, weighted_average, source_kind, collected_at) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(target_date) DO UPDATE SET hourly_json = excluded.hourly_json, maximum = excluded.maximum, minimum = excluded.minimum,
      weighted_average = excluded.weighted_average, source_kind = excluded.source_kind, collected_at = excluded.collected_at, check_note = ''
    WHERE excluded.source_kind = 'epsis' OR ${STORE}.source_kind <> 'epsis'`)   // EPSIS로 확인한 날은 홈페이지 값으로 되돌리지 않는다
    .bind(item.targetDate, JSON.stringify(item.hourly), item.maximum, item.minimum, item.weightedAverage, sourceKind, at)));
}
/* 여러 사람이 함께 열어도 홈페이지는 한 번만 연다: 마지막으로 본 뒤 시간이 지났을 때 한 요청만 차례를 얻는다. */
async function takeTurn(db, date, now, gap) {
  const result = await db.prepare(`INSERT INTO ${STORE} (target_date, checked_at, check_note) VALUES (?, ?, ?)
    ON CONFLICT(target_date) DO UPDATE SET checked_at = excluded.checked_at, check_note = excluded.check_note
    WHERE hourly_json IS NULL AND checked_at <= ?`).bind(date, iso(now), CHECKING, iso(now - gap)).run();
  return Number(result?.meta?.changes) > 0;
}
/* 오늘·내일 단가를 홈페이지에서 찾는다. 돌려주는 것: 찾은 단가(selected)와 언제 보았는지(homepage) */
async function lookAtHomepage({ db, browser, date, today, now, fresh, signal }) {
  const soon = date >= today && date <= shift(today, 1), page = soon ? shift(today, PAGE_AHEAD) : date, notes = [];
  const open = async () => {
    try {
      const { body } = await readText(KPX_URL + '&issue_date=' + encodeURIComponent(page), {
        method:'GET',headers:{Accept:'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',...BROWSER_HEADERS}
      }, signal, 'KPX homepage');
      return parseKpxPage(body, page, today);
    } catch (error) {
      if (!soon || !db || typeof browser?.quickAction !== 'function') throw error;
      notes.push(String(error?.message || error));
      return parseKpxPage(await browserPage(browser, page, signal), page, today);
    }
  };
  const pick = days => { const item = days.find(day => day.targetDate === date); if (!item) throw new Error('KPX requested day missing'); return { ...origin('kpx', date), item, days }; };
  if (!soon || !db) return { selected: pick(await open()), homepage: { state: 'checked', checkedAt: iso(now) } };
  if (date > today && !fresh && Number(iso(now + 9 * 60 * MINUTE).slice(11, 13)) < FIRST_HOUR) return { homepage: { state: 'later', checkedAt: '' } };
  if (!(await takeTurn(db, date, now, (fresh ? 10 : 60) * MINUTE))) {
    let row = await readRow(db, date);
    // 다른 사람이 막 열어 보는 중이면 그 결과를 잠깐 기다린다.
    for (let n = 0; n < 12 && row?.check_note === CHECKING && now - Date.parse(row.checked_at) < 20000; n++) { await wait(700); row = await readRow(db, date); }
    return { selected: storedDay(row, date), homepage: { state: row?.check_note ? 'failed' : 'checked', checkedAt: row?.checked_at || '' } };
  }
  let note = '';
  try {
    const selected = pick(await open());
    await saveDays(db, selected.days.filter(day => day.targetDate >= today), 'kpx', iso(now));
    return { selected, homepage: { state: 'checked', checkedAt: iso(now) } };
  } catch (error) {
    note = [...notes, String(error?.message || error)].join(' / ').slice(0, 200) || '실패';
    return { homepage: { state: 'failed', checkedAt: iso(now) }, note };
  } finally {
    await quietly(() => db.prepare(`UPDATE ${STORE} SET check_note = ? WHERE target_date = ? AND hourly_json IS NULL`).bind(note, date).run());
  }
}
/* 저장소가 잠깐 안 되어도 단가 조회는 그대로 한다. */
async function quietly(work, fallback = null) {
  try { return await work(); } catch (error) { console.error('SMP store:', String(error?.message || error)); return fallback; }
}
function origin(sourceKind, date) {
  return sourceKind === 'epsis' ? { source: '전력거래소 EPSIS', sourceKind, sourceUrl: EPSIS_CHART_URL } :
    { source: '전력거래소 계통한계가격(SMP)', sourceKind, sourceUrl: KPX_URL + '&issue_date=' + date };
}
function json(value, status = 200, cache = noStore) {
  return Response.json(value, { status, headers: { 'Cache-Control': cache, 'X-Content-Type-Options': 'nosniff' } });
}
export async function onRequestGet(context) {
  const query = new URL(context.request.url).searchParams, date = query.get('date'), fresh = query.get('fresh') === '1';
  const now = Date.now(), today = iso(now + 9 * 60 * MINUTE).slice(0, 10);
  if (!validDate(date) || date > shift(today, 31)) {
    return json({ ok: false, message: '조회 날짜는 YYYY-MM-DD 형식으로, 오늘부터 31일 이내까지 선택해 주세요.' }, 400);
  }
  const db = context.env?.DB;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    let selected = null, homepage = null;
    const failures = [], stored = db ? await quietly(async () => storedDay(await readRow(db, date), date)) : null;
    // 미리 받아 둔 내일 단가와 EPSIS로 확인이 끝난 날은 다시 묻지 않는다. 홈페이지에서 받은 단가는 그날이 되면 EPSIS로 한 번 더 확인한다.
    if (stored && (date > today || (stored.sourceKind === 'epsis' && !fresh))) selected = stored;
    if (!selected) {
      try {
        selected = await epsisDay(date,today,controller.signal);
        if (db) await quietly(() => saveDays(db, [selected.item], 'epsis', iso(now)));
      } catch (error) { failures.push('EPSIS: '+String(error?.message||error)); }
    }
    if (selected?.item.state !== 'available' && stored) selected = stored;
    // A complete EPSIS record is the same working official route used by the morning summary.
    // If unavailable, check the KPX homepage as well, including future publication columns.
    if (selected?.item.state !== 'available' && date <= shift(today, 1)) {
      try {
        const found = await lookAtHomepage({ db, browser: context.env?.BROWSER, date, today, now, fresh, signal: controller.signal });
        homepage = found.homepage; if (found.note) failures.push('KPX: '+found.note);
        if (found.selected && (!selected || found.selected.item.state === 'available' || selected.item.state === 'unpublished')) selected = found.selected;
      } catch (error) { failures.push('KPX: '+String(error?.message||error)); homepage = { state: 'failed', checkedAt: iso(now) }; }
    }
    // 아직 공개 전인 날은 EPSIS가 안 되어도 오류가 아니다.
    if (!selected && (date > shift(today, 1) || (date >= today && homepage && homepage.state !== 'failed'))) selected = { ...origin('kpx', date), item: dayRecord(date, Array(24).fill(null), null, null, null, today) };
    if (!selected) throw new Error(failures.join('; ') || 'No verified SMP source');
    const {item,source,sourceKind,sourceUrl} = selected;
    if (item.state === 'unpublished' && failures.length) console.warn('SMP unpublished:', date, failures.join('; '));
    const message = item.state === 'unpublished' ?
      (sourceKind === 'epsis' ? 'EPSIS에 선택일 자료가 없습니다. KPX 원문에서 공개 여부를 확인해 주세요.' : 'KPX 미공개 또는 전 시간대 0값입니다. 공개 여부 확인 전 계산을 보류합니다.') :
      item.state === 'partial' ? '일부 시간대 자료가 없어 감발 계산을 보류합니다.' : '';
    return json({ ok: true, date, region: 'land', regionLabel: '육지', unit: '원/kWh',
      source,sourceKind,sourceUrl,collectedAt:selected.collectedAt||iso(now),item,days:selected.days||[item],message,homepage
    }, 200, item.state === 'available' ? 'public, max-age=120, s-maxage=120' : noStore);
  } catch (error) {
    console.error('KPX hourly SMP:', String(error?.message || error));
    return json({ ok: false, message: controller.signal.aborted ?
      '전력거래소 응답 시간이 초과되었습니다. 다시 조회해 주세요.' :
      '전력거래소 시간별 SMP 자료를 확인하지 못했습니다. 원문을 확인하거나 잠시 후 다시 조회해 주세요.' }, 502);
  } finally { clearTimeout(timer); }
}
