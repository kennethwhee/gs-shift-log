/* Public KPX inland SMP only. Existing /api/smp-price summary consumers are preserved. */
const KPX_URL = 'https://kpx.or.kr/smpInland.es?mid=a10404080100&device=pc';
const EPSIS_CHART_URL = 'https://epsis.kpx.or.kr/epsisnew/selectEkmaSmpShdChart.do?menuId=040202';
const EPSIS_DATA_URL = 'https://epsis.kpx.or.kr/epsisnew/selectEkmaSmpShd.ajax';
const TIMEOUT_MS = 25000;
/* SMP_DAY_AHEAD_V1 (2026-12-29)
 * EPSIS는 그날 00:20이 되어야 단가를 올린다. 내일 단가와 자정~00:20의 오늘 단가는 전력거래소 홈페이지에만 있다.
 * 이 서버가 보내는 일반 조회(fetch)는 홈페이지 방화벽이 막는다(Cloudflare가 자동으로 붙이는 IPv6 주소 머리글 때문, 200으로 차단 안내문이 온다).
 * 그래서 홈페이지에는 일반 조회를 보내지 않고 Cloudflare 브라우저(BROWSER)로만 연다.
 * 자주 열지 않는다: 누가 화면에서 그 날짜를 볼 때만 열고, 받은 단가는 D1에 남겨 다시 열지 않는다(보통 하루 한 번).
 * 아직 안 올라왔을 때만 1시간이 지난 뒤 다시 연다([다시 조회]를 누르면 10분). 내일 단가는 저녁 7시 30분부터 본다(그 전에는 [다시 조회]를 눌렀을 때만).
 * 열었는데 읽지 못했으면 10분([다시 조회]는 1분) 뒤에 다시 열 수 있다.
 * SMP_AHEAD_DAYS_V1 (2026-12-29): 홈페이지 한 장에 7일이 나온다. 오늘부터 6일 뒤까지를 한 번에 보고 단가가 올라와 있는 날은 모두 남긴다
 *   (연휴 앞에는 며칠치가 함께 올라올 수 있다). 모레부터는 내일 것과 같은 차례로 보므로 여는 횟수는 늘지 않는다.
 * SMP_TWO_SOURCES_V1 (2026-12-29): EPSIS가 한 칸을 틀리게 올린 날이 있었다(12/29 17~18시 EPSIS 121.06, 홈페이지 177.86.
 *   공개된 가중평균 130.58은 177.86일 때만 맞는다). 그래서 홈페이지 값을 쓰고, 그날 00:20 뒤에 EPSIS와 한 번 견준다.
 *   같으면 확인 끝(both), 다르면 홈페이지를 한 번 더 열어 그 값으로 끝낸다. EPSIS 값은 홈페이지를 못 읽었을 때와 지난 날짜에 쓴다. */
const STORE = 'smp_hourly_days_v1';
const MINUTE = 60000;
const FIRST_LOOK = 'T19:30:00+09:00';   // 2026-12-29에 한 시간마다 지켜보니 저녁 7시에는 없고 7시 29분에는 있었다. 휴일은 더 늦을 수 있다
const PAGE_AHEAD = 6;    // 홈페이지 한 장에 7일이 나온다: 오늘부터 6일 뒤까지
const CROSS_MINUTES = 180;   // 단가가 이미 있는데 견주려고 여는 것은 급하지 않다: 못 열었으면 3시간 뒤에
const CHECKING = '확인 중', DIFFERENT = 'EPSIS와 다름';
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
  if (/Web firewall security policies/i.test(body.result)) throw new Error('홈페이지 방화벽에 막힘');
  return body.result;
}
const iso = ms => new Date(ms).toISOString();
const koreaDay = ms => iso(ms + 9 * 60 * MINUTE).slice(0, 10), firstLook = ms => Date.parse(koreaDay(ms) + FIRST_LOOK);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
/* 날짜마다 한 줄: 받은 24시간 단가(아직 없으면 빈칸)와 홈페이지를 마지막으로 연 시각.
 * source_kind — kpx: 홈페이지에서 받음, epsis: EPSIS에서만 받음, both: 두 곳을 견주어 확인이 끝남(값은 홈페이지 것) */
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
  return item.state === 'available' ? { ...origin(row.source_kind, date), kind: row.source_kind, item, collectedAt: row.collected_at } : null;
}
/* 홈페이지 값은 EPSIS 값을 바꿀 수 있고 그 반대는 아니다. 확인이 끝난 날(both)은 다시 견준 것만 바꾼다. */
const rank = column => `CASE ${column} WHEN 'both' THEN 3 WHEN 'kpx' THEN 2 WHEN 'epsis' THEN 1 ELSE 0 END`;
async function saveDays(db, items, sourceKind, at, note = '') {
  const ready = items.filter(item => item.state === 'available');
  if (ready.length) await db.batch(ready.map(item => db.prepare(`INSERT INTO ${STORE}
    (target_date, hourly_json, maximum, minimum, weighted_average, source_kind, collected_at, check_note) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(target_date) DO UPDATE SET hourly_json = excluded.hourly_json, maximum = excluded.maximum, minimum = excluded.minimum,
      weighted_average = excluded.weighted_average, source_kind = excluded.source_kind, collected_at = excluded.collected_at, check_note = excluded.check_note
    WHERE ${rank('excluded.source_kind')} >= ${rank(STORE + '.source_kind')}`)
    .bind(item.targetDate, JSON.stringify(item.hourly), item.maximum, item.minimum, item.weightedAverage, sourceKind, at, note)));
}
/* 두 곳의 단가가 다른 칸을 EPSIS 값과 함께 적는다('17~18시 121.06'). 모두 같으면 빈 글. */
function difference(epsis, page) {
  const hours = page.hourly.flatMap((value, hour) => Math.abs(value - epsis.hourly[hour]) > 0.001 ? [`${hour}~${hour + 1}시 ${epsis.hourly[hour]}`] : []);
  return hours.slice(0, 6).join(', ') + (hours.length > 6 ? ` 등 ${hours.length}칸` : '');
}
/* 여러 사람이 함께 열어도 홈페이지는 한 번만 연다: 마지막으로 본 뒤 시간이 지났을 때 한 요청만 차례를 얻는다.
 * 단가가 이미 있는 날은 다시 견줄 때(again)만 연다. */
async function takeTurn(db, date, now, fresh, again) {
  const ago = minutes => iso(now - minutes * MINUTE);
  // 내일 단가: 저녁 7시 30분 전에 [다시 조회]로 미리 본 것 때문에 7시 30분의 첫 확인이 늦어지지 않게 한다.
  const unseen = fresh ? ago(10) : iso(Math.max(now - 60 * MINUTE, date > koreaDay(now) ? firstLook(now) - 1 : 0));
  const result = await db.prepare(`INSERT INTO ${STORE} (target_date, checked_at, check_note) VALUES (?, ?, ?)
    ON CONFLICT(target_date) DO UPDATE SET checked_at = excluded.checked_at, check_note = excluded.check_note
    WHERE (hourly_json IS NULL OR ? = 1) AND checked_at <= CASE WHEN hourly_json IS NOT NULL THEN ? WHEN check_note = '' THEN ? ELSE ? END`)
    .bind(date, iso(now), CHECKING, again ? 1 : 0, ago(fresh ? 10 : CROSS_MINUTES), unseen, ago(fresh ? 1 : 10)).run();
  return Number(result?.meta?.changes) > 0;
}
/* 단가를 홈페이지에서 찾는다. 돌려주는 것: 찾은 단가(selected), 언제 보았는지(homepage), 이번에 직접 열었는지(opened) */
async function lookAtHomepage({ db, browser, date, today, now, fresh, again, signal }) {
  if (!db || typeof browser?.quickAction !== 'function') return { homepage: { state: 'failed', checkedAt: '' }, note: '저장소나 브라우저가 연결되지 않음' };
  if (date > today && !fresh && now < firstLook(now)) return { homepage: { state: 'later', checkedAt: '' } };
  // 모레부터는 내일 것과 함께 본다: 내일 단가를 이미 받았으면 그때 모두 본 것이라 따로 열지 않는다([다시 조회]는 연다).
  const turn = date > shift(today, 1) && !fresh ? shift(today, 1) : date;
  if (!(await takeTurn(db, turn, now, fresh, again))) {
    let row = await readRow(db, turn);
    // 다른 사람이 막 열어 보는 중이면 그 결과를 잠깐 기다린다.
    for (let n = 0; n < 12 && row?.check_note === CHECKING && now - Date.parse(row.checked_at) < 20000; n++) { await wait(700); row = await readRow(db, turn); }
    const own = storedDay(turn === date ? row : await readRow(db, date), date);
    return { selected: own?.kind === 'epsis' ? null : own,
      homepage: { state: row?.check_note && !row.check_note.startsWith(DIFFERENT) ? 'failed' : 'checked', checkedAt: row?.checked_at || '' } };
  }
  let note = '';
  try {
    const page = date < today ? date : shift(today, PAGE_AHEAD), days = parseKpxPage(await browserPage(browser, page, signal), page, today);
    const item = days.find(day => day.targetDate === date);
    if (!item) throw new Error('KPX requested day missing');
    await saveDays(db, days.filter(day => day.targetDate >= today), 'kpx', iso(now));
    return { selected: { ...origin('kpx', date), kind: 'kpx', item, days }, homepage: { state: 'checked', checkedAt: iso(now) }, opened: item.state === 'available' };
  } catch (error) {
    note = String(error?.message || error).slice(0, 200) || '실패';
    return { homepage: { state: 'failed', checkedAt: iso(now) }, note };
  } finally {
    await quietly(() => db.prepare(`UPDATE ${STORE} SET check_note = ? WHERE target_date = ? AND check_note = ?`).bind(note, turn, CHECKING).run());
  }
}
/* 저장소가 잠깐 안 되어도 단가 조회는 그대로 한다. */
async function quietly(work, fallback = null) {
  try { return await work(); } catch (error) { console.error('SMP store:', String(error?.message || error)); return fallback; }
}
function origin(kind, date) {
  return kind === 'epsis' ? { source: '전력거래소 EPSIS', sourceKind: 'epsis', sourceUrl: EPSIS_CHART_URL } :
    { source: '전력거래소 계통한계가격(SMP)', sourceKind: 'kpx', sourceUrl: KPX_URL + '&issue_date=' + date };
}
function json(value, status = 200, cache = noStore) {
  return Response.json(value, { status, headers: { 'Cache-Control': cache, 'X-Content-Type-Options': 'nosniff' } });
}
export async function onRequestGet(context) {
  const query = new URL(context.request.url).searchParams, date = query.get('date'), fresh = query.get('fresh') === '1';
  const now = Date.now(), today = koreaDay(now);
  if (!validDate(date) || date > shift(today, 31)) {
    return json({ ok: false, message: '조회 날짜는 YYYY-MM-DD 형식으로, 오늘부터 31일 이내까지 선택해 주세요.' }, 400);
  }
  const db = context.env?.DB;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    let selected = null, homepage = null;
    const failures = [], stored = db ? await quietly(async () => storedDay(await readRow(db, date), date)) : null;
    const keep = (item, kind, at, note) => db ? quietly(() => saveDays(db, [item], kind, at, note)) : null;
    const look = async again => {
      try {
        const found = await lookAtHomepage({ db, browser: context.env?.BROWSER, date, today, now, fresh, again, signal: controller.signal });
        homepage = found.homepage; if (found.note) failures.push('KPX: '+found.note);
        return found;
      } catch (error) { failures.push('KPX: '+String(error?.message||error)); homepage = { state: 'failed', checkedAt: iso(now) }; return {}; }
    };
    // 며칠 앞서 받아 둔 단가는 전날 저녁 7시 30분 뒤에 한 번 더 본다. 그 밖에 미리 받아 둔 단가와 확인이 끝난 날은 다시 묻지 않는다.
    const early = stored && date === shift(today, 1) && koreaDay(Date.parse(stored.collectedAt) || 0) < today && now >= firstLook(now);
    const settled = stored && (date > today ? !early : !fresh && (stored.kind === 'both' || (stored.kind === 'epsis' && date < today)));
    if (settled) selected = stored;
    else {
      let epsis = null, page = stored && stored.kind !== 'epsis' ? stored : null, opened = false;
      try { epsis = await epsisDay(date,today,controller.signal); } catch (error) { failures.push('EPSIS: '+String(error?.message||error)); }
      // 오늘부터 6일 뒤까지의 단가는 홈페이지에서 찾는다. 이미 받아 둔 것이 있으면 다시 열지 않는다.
      if (date >= today && date <= shift(today, PAGE_AHEAD) && (!page || early || fresh)) {
        const found = await look(Boolean(stored));
        if (found.selected?.item.state === 'available') { page = found.selected; opened = Boolean(found.opened); }
        else if (found.selected) selected = found.selected;
      }
      if (epsis?.item.state === 'available' && page) {
        let gap = difference(epsis.item, page.item);
        // 두 곳이 다르면 받아 둔 뒤에 홈페이지가 고쳐졌을 수도 있으니 한 번 더 열어 본다(막 받은 것이면 그대로).
        if (gap && !opened && now - Date.parse(page.collectedAt) >= 60 * MINUTE) {
          const found = await look(true);
          if (found.opened) { page = found.selected; opened = true; gap = difference(epsis.item, page.item); }
        } else opened = true;
        if (opened) await keep(page.item, 'both', gap && page.collectedAt || iso(now), gap ? `${DIFFERENT}: ${gap}` : '');
        if (gap) console.warn('SMP two sources differ:', date, gap);
        selected = page;
      } else if (epsis?.item.state === 'available') { await keep(epsis.item, 'epsis', iso(now)); selected = epsis; }
      else selected = page || selected || epsis;
    }
    if (selected?.item.state !== 'available' && stored) selected = stored;
    // 아직 공개 전인 날은 EPSIS가 안 되어도 오류가 아니다.
    if (!selected && (date > shift(today, 1) || (homepage && homepage.state !== 'failed'))) selected = { ...origin('kpx', date), item: dayRecord(date, Array(24).fill(null), null, null, null, today) };
    if (!selected) throw new Error(failures.join('; ') || 'No verified SMP source');
    const {item,source,sourceKind,sourceUrl} = selected;
    // 단가가 올라와 있는 앞날(내일부터): 화면이 모레 뒤의 날짜 단추를 더 보여 줄 때 쓴다.
    const ahead = db ? await quietly(async () => (await db.prepare(`SELECT target_date FROM ${STORE} WHERE target_date > ? AND hourly_json IS NOT NULL ORDER BY target_date LIMIT 10`)
      .bind(today).all()).results.map(row => row.target_date), []) : [];
    if (item.state === 'unpublished' && failures.length) console.warn('SMP unpublished:', date, failures.join('; '));
    const message = item.state === 'unpublished' ?
      (sourceKind === 'epsis' ? 'EPSIS에 선택일 자료가 없습니다. KPX 원문에서 공개 여부를 확인해 주세요.' : 'KPX 미공개 또는 전 시간대 0값입니다. 공개 여부 확인 전 계산을 보류합니다.') :
      item.state === 'partial' ? '일부 시간대 자료가 없어 감발 계산을 보류합니다.' : '';
    return json({ ok: true, date, region: 'land', regionLabel: '육지', unit: '원/kWh',
      source,sourceKind,sourceUrl,collectedAt:selected.collectedAt||iso(now),item,days:selected.days||[item],message,homepage,ahead
    }, 200, item.state === 'available' ? 'public, max-age=120, s-maxage=120' : noStore);
  } catch (error) {
    console.error('KPX hourly SMP:', String(error?.message || error));
    return json({ ok: false, message: controller.signal.aborted ?
      '전력거래소 응답 시간이 초과되었습니다. 다시 조회해 주세요.' :
      '전력거래소 시간별 SMP 자료를 확인하지 못했습니다. 원문을 확인하거나 잠시 후 다시 조회해 주세요.' }, 502);
  } finally { clearTimeout(timer); }
}
