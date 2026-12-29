/* START_CONDITION_V1: 효율팀 > 기동/정지 > CURVE > [기동 조건] (12-24)
   사용자 12-24 '현재 보일러 및 터빈 상황에 맞춰서 어떤 스타트업을 해야 하는지 제시하고, 트렌드를 분석해서 앞으로 몇 시간 뒤에 스타트업 조건이 바뀌는지 방향을'.
   - 값: 회사 PC가 DataPARC에서 읽은 1분 값(기동 커브 실제 값과 같은 요청 startup_actual_minute, 날짜 하나 = 한 건) — 최근 N일(오늘 포함)
     탭을 열면 서버에 남은 값만 읽고(GET — 회사 PC 일 없음, 휴대폰도 보임), [DataPARC에서 가져오기](PC·로그인)는 날짜마다 요청 → 처리 → 다시 읽음
   - 판단: M.conditionReport — 보일러 = Bed 온도(TAG가 없으면 Cyclone 출구 온도로 대신)·Master로 정지 시각, 터빈 = HP·IP 메탈 온도·발전량
     기준 = 15 CFBC Boiler 기동 운전지침서 Rev.3 3.4, 터빈 CTO(Siemens) 8.a·커브 N1~N6 (프로젝트 문서 claude/gs-startup-condition-sources.md)
   - [이 상황으로 새 기동 계획] → 기동 탭 상황 고르기 창(추천 상황·호기·정지 시간·온도가 들어간 채)
   - TAG 설정은 이 PC에만 저장(localStorage). 기본값 = 사용자 TAG(12-24 08:55): Bed `104/204HHC10CT901XQ01`(Combustor Bottom), 터빈 `MAA10CT045-XE01_V2`·`MAB10CT045-XE01_V2`
   - START_PICK_V1(12-24 12:12 사용자 '현재 조건을 보고 자동으로 스타트업이 선택되고 재차 확인하며 만드는 것'): 새 기동 계획 창이 쓰는 root.GSStartupCondition
     latest() = 저장된 값만 읽은 판단(2분 안에 읽었으면 그대로), fetch() = [DataPARC에서 가져오기]와 같음, 바뀔 때마다 'gs-startup-condition-change'
   - CONDITION_CALC_V1(12-24 18:10 사용자 '몇 시간 뒤 기동하면 터빈 Casing·Bed 온도를 예측해 기동 조건 + 몇 시간 뒤 정지했다가 몇 시간 뒤 기동하면'):
     [기동 조건 계산] 칸 두 개(M.startForecast · M.restartForecast — 회사 PC 일 없음, 휴대폰도 됨). 18:4x 사용자 결정으로 보일러 판단 = 정지 시간(8·48시간),
     Bed 온도는 참고(정지 1시간 안에 350℃ 아래로 떨어짐), 터빈 예측 = 과거 계획정비 3번 식는 모양(모델 COOLING)
   - CONDITION_TIMELINE_V1(12-25 07:06 사용자 '[ ]시에 정지하면 모든 start-up 조건이 각 몇시간 뒤에 start-up 조건인지 알려주는것도'):
     ② 칸 = '[날짜] [ ]시에 정지하면' → 정지 후 Hot·Warm·Cold가 각각 몇 시간부터인지 시간표(M.stopTimeline) + '정지 후 [ ]시간 뒤 기동하면' 상세.
     저장된 값이 없으면 정격 운전(Bed 800 · HP 470 · IP 435℃)으로 가정하고 그렇다고 적음 */
(function (root) {
  'use strict';
  const M = root.GSStartupPlanModel;
  if (!M || !root.document || !M.conditionReport) return;
  const document = root.document;
  const OIS = '/api/ois-data-requests';
  const TAG_KEY = 'gsShiftLog.startupCondition.tags.v1';
  const DAYS_KEY = 'gsShiftLog.startupCondition.days';
  const POLL_MS = 4000, WAIT_MS = 15 * 60000;
  const finite = value => typeof value === 'number' && Number.isFinite(value);
  const MODE_COLORS = { hot: '#dc2626', warm: '#d97706', cold: '#2563eb' };
  const LINE_COLORS = { unit1: '#ea580c', unit2: '#0f766e', hp: '#be123c', ip: '#7c3aed' };

  function start() {
    const shared = root.GSStartupShutdown?.shared;
    const pane = shared?.panel.querySelector('[data-ssc-root]');
    if (!shared || !pane || pane.dataset.sscBound === 'true') return Boolean(pane?.dataset.sscBound);
    pane.dataset.sscBound = 'true';
    build(shared, pane);
    return true;
  }
  if (!start()) root.addEventListener('gs-startup-shutdown-ready', start, { once: true });

  function build(shared, pane) {
    const { escape, unitLabel, isPhone } = shared;
    const unitName = unit => unit === 'unit1' ? '#1 보일러' : '#2 보일러';
    const modeName = key => M.START_MODES[key]?.name || '';
    const wallText = wall => finite(wall) ? M.wallText(wall) : '';
    const shortWall = wall => { if (!finite(wall)) return ''; const day = new Date(wall); return `${day.getUTCMonth() + 1}/${day.getUTCDate()} ${String(day.getUTCHours()).padStart(2, '0')}:${String(day.getUTCMinutes()).padStart(2, '0')}`; };
    const spanText = hours => {
      if (!finite(hours)) return '';
      if (hours < 1) return `${Math.max(1, Math.round(hours * 60))}분`;
      if (hours < 48) return `${M.format(hours, 1)}시간`;
      return `${Math.floor(hours / 24)}일 ${Math.round(hours % 24)}시간`;
    };
    const temp = value => finite(value) ? `${M.format(value, 0)}℃` : '—';
    const chip = (key, text = modeName(key)) => key ? `<span class="ssc-mode is-${key}">${escape(text)}</span>` : '';
    const readTags = () => {
      try { const saved = JSON.parse(root.localStorage?.getItem(TAG_KEY) || 'null'); return saved && M.cleanConditionTags(saved) || M.cleanConditionTags({}); }
      catch (_) { return M.cleanConditionTags({}); }
    };
    const readDays = () => { try { const value = Number(root.localStorage?.getItem(DAYS_KEY)); return [1, 2, 3, 5, 7].includes(value) ? value : 2; } catch (_) { return 2; } };
    const dayStart = wall => Math.floor(wall / 86400000) * 86400000;
    const nextHour = () => { const wall = M.nowWall(), next = Math.ceil(wall / 3600000) * 3600000; return { day: (dayStart(next) - dayStart(wall)) / 86400000, hour: (next - dayStart(next)) / 3600000 }; };
    const state = { tags: readTags(), days: readDays(), parts: [], data: null, report: null, job: null, note: '', kind: '', seq: 0, fetchSeq: 0,
      calc: { hours: 6, scope: 'plant', ...nextHour(), after: 12 } };
    let loadedAt = 0; // 저장된 값을 마지막으로 읽은 때(Date.now) — 상황 고르기 창이 2분 안이면 다시 안 읽음

    pane.innerHTML = `
      <div class="ssc">
        <div class="ssc-head">
          <div class="ssc-title"><h4>지금 기동하면 어떤 Start-up?</h4>
            <p>보일러는 정지 시간, 터빈은 HP/IP 메탈 온도로 판단합니다(Bed 온도는 참고) · 기준: CFBC Boiler 기동 운전지침서 Rev.3, 터빈 CTO(Siemens)</p></div>
          <div class="ssc-tools">
            <label>분석 기간<select data-ssc-days aria-label="분석 기간">${[[1, '오늘'], [2, '최근 2일'], [3, '최근 3일'], [5, '최근 5일'], [7, '최근 7일']]
              .map(([value, text]) => `<option value="${value}">${text}</option>`).join('')}</select></label>
            <button type="button" class="ssp-ois-fill" data-ssc-fetch>DataPARC에서 가져오기</button>
            <button type="button" data-ssc-settings aria-expanded="false" aria-controls="sscSettings">TAG 설정</button>
          </div>
        </div>
        <p class="ssc-status" data-ssc-status role="status" aria-live="polite"></p>
        <section class="ssc-settings" id="sscSettings" data-ssc-settings-box hidden aria-label="기동 조건 TAG 설정"></section>
        <section class="ssc-advice" data-ssc-advice aria-live="polite"></section>
        <div class="ssc-cards" data-ssc-cards></div>
        <section class="ssc-calc" data-ssc-calc aria-label="기동 조건 계산">
          <div class="ssc-calc-head"><h5>기동 조건 계산</h5><p>보일러 = 정지 시간 · 터빈 = HP/IP 메탈 온도 예측(과거 계획정비 3번이 식은 모양) · Bed 온도는 참고</p></div>
          <div class="ssc-calc-grid">
            <article class="ssc-calc-box">
              <h6>몇 시간 뒤 기동하면</h6>
              <div class="ssc-calc-ask"><span>지금부터</span><input type="number" inputmode="decimal" min="0" max="${M.CALC_MAX_HOURS}" step="1" value="6" data-ssc-calc-hours aria-label="몇 시간 뒤 기동"><span>시간 뒤 기동</span></div>
              <div class="ssc-calc-out" data-ssc-calc-out="start" aria-live="polite"></div>
            </article>
            <article class="ssc-calc-box">
              <h6>정지했다가 다시 기동하면</h6>
              <div class="ssc-calc-ask"><select data-ssc-calc-scope aria-label="정지할 설비"><option value="plant">Plant 전체(보일러 2대·터빈)</option><option value="unit1">#1 보일러만</option><option value="unit2">#2 보일러만</option></select>
                <select data-ssc-calc-day aria-label="정지 날짜"></select><input type="number" inputmode="numeric" min="0" max="23" step="1" value="${state.calc.hour}" data-ssc-calc-hour aria-label="정지 시"><span>시에 정지하면</span></div>
              <div class="ssc-calc-out" data-ssc-calc-out="timeline" aria-live="polite"></div>
              <div class="ssc-calc-ask is-sub"><span>정지 후</span><input type="number" inputmode="decimal" min="0" max="${M.CALC_MAX_HOURS}" step="1" value="12" data-ssc-calc-after aria-label="정지 후 몇 시간 뒤 기동"><span>시간 뒤 기동하면</span></div>
              <div class="ssc-calc-out" data-ssc-calc-out="restart" aria-live="polite"></div>
            </article>
          </div>
        </section>
        <div class="ssc-charts">
          <figure class="ssc-chart" data-ssc-chart="boiler"></figure>
          <figure class="ssc-chart" data-ssc-chart="turbine"></figure>
        </div>
        <section class="ssc-timeline" data-ssc-timeline></section>
        <details class="ssc-rules"><summary>판단 기준 보기 (보일러 기동 운전지침서 Rev.3 · 터빈 CTO)</summary>${rulesHtml()}</details>
      </div>`;
    const $ = name => pane.querySelector(`[data-ssc-${name}]`);
    $('days').value = String(state.days);

    function rulesHtml() {
      const curves = [...M.TURBINE_CURVES].sort((a, b) => a.key.localeCompare(b.key));
      return `<div class="ssc-rule-grid">
          <table class="ssc-rule"><caption>보일러 Start-up 구분 <small>15 CFBC Boiler 기동 운전지침서 Rev.3(2025-06-30) 3.4</small></caption>
            <thead><tr><th>구분</th><th>Plant 정지 시간 <small>(판단)</small></th><th>Bed Material 온도 <small>(참고)</small></th><th>HP/IP 터빈 케이싱</th></tr></thead>
            <tbody><tr><th>${chip('cold')}</th><td>48시간 넘음</td><td>350℃ 미만</td><td>HP &lt; 160, IP &lt; 200℃</td></tr>
              <tr><th>${chip('warm')}</th><td>8 ~ 48시간</td><td>350 ~ 650℃</td><td>HP 160~410, IP 200~380℃</td></tr>
              <tr><th>${chip('hot')}</th><td>8시간 이내</td><td>650℃ 넘음</td><td>HP &gt; 410, IP &gt; 380℃</td></tr></tbody></table>
          <table class="ssc-rule"><caption>터빈 기동 커브 <small>CTO 8.a — HP·IP 중 더 느린 커브 · 시간은 38 기동 지침서</small></caption>
            <thead><tr><th>커브</th><th>메탈 온도</th><th>Run-up</th><th>100% 부하</th></tr></thead>
            <tbody>${curves.map(curve => `<tr><th>${chip(curve.mode, curve.key)}</th><td>${escape(curve.when)}</td><td>${curve.runup}분</td><td>${curve.full}분${curve.done ? ` <small>(완료 ${curve.done}분)</small>` : ''}</td></tr>`).join('')}</tbody></table>
        </div>
        <p class="ssc-rule-note">보일러는 Plant 정지 시간으로 판단합니다(12-24 결정). Bed(Combustor Bottom) 온도는 2024년 이후 정지 17번 모두 정지 1시간 안에 350℃ 아래로 떨어져서
          업무일지의 실제 재기동(트립 3·4시간 뒤 Hot, 12~18시간 뒤 Warm 6번)과 맞지 않아 참고로만 보여 줍니다. Hot Start라도 Coal 투입은 Combustor 650℃ 넘을 때(33 TBN Trip 지침서).
          터빈은 HP·IP 메탈 온도로 CTO 커브를 고르고, 앞으로의 온도는 계획정비 Plant 정지 3번(2024-04-30 · 2025-05-01 · 2026-04-10)이 식은 모양으로 예측합니다
          (맞춰 보면 HP ±10℃, IP ±40℃ 안 · 48시간 넘으면 추세 연장이라 실제는 더 천천히 식을 수 있음). Bed·Cyclone 온도 예측은 Fan을 세운 자연 냉각 실적(재기동 대기·트립 등)의 모양이라
          Fan을 돌려 식히면 훨씬 빨리 식습니다. 예전 기동 절차서 엑셀(2021)의 정지 시간 기준(96·56·12시간)은 지침서로 바꿨습니다.</p>`;
    }

    /* ---------------- 값 읽기 ---------------- */
    const todayKst = () => new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
    function datesFor(days) {
      const today = Date.parse(todayKst() + 'T00:00:00Z'), out = [];
      for (let back = days - 1; back >= 0; back -= 1) out.push(new Date(today - back * 86400000).toISOString().slice(0, 10));
      return out;
    }
    const tagList = () => M.conditionTagList(state.tags);
    const waitMs = ms => new Promise(resolve => root.setTimeout(resolve, ms));
    const active = item => item?.status === 'pending' || item?.status === 'processing';
    const dayLabel = date => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
    function note(text, kind = '') { state.note = text || ''; state.kind = kind; paintStatus(); changed(); }
    function paintStatus() {
      const box = $('status'), button = $('fetch');
      box.textContent = state.note; box.dataset.state = state.kind; box.hidden = !state.note;
      button.disabled = Boolean(state.job) || !shared.signedIn() || isPhone();
      button.textContent = state.job ? '가져오는 중…' : 'DataPARC에서 가져오기';
      button.title = '분석 기간의 보일러·터빈 값을 회사 PC가 DataPARC 1분 값으로 읽어 옵니다(날짜마다 약 1~2분).\n이미 읽어 둔 지난 날짜는 다시 읽지 않고, 오늘은 10분 넘게 지났으면 새로 읽습니다.';
      $('settings').hidden = isPhone();
    }
    function coverage(dates, tags) {
      if (!state.parts.length) return [`아직 가져온 값이 없습니다${isPhone() ? ' — PC에서 가져올 수 있습니다.' : ' — [DataPARC에서 가져오기]를 누르세요.'}`, 'info'];
      const ok = new Set(), failed = new Map();
      for (const part of state.parts) for (const [tag, entry] of Object.entries(part.tags || {})) {
        if (entry?.status === 'ok') ok.add(tag); else if (!ok.has(tag)) failed.set(tag, entry?.failure || '값 없음');
      }
      const last = state.parts.map(part => String(part.collectedAt || '')).filter(Boolean).sort().pop();
      const notes = [`DataPARC 1분 값${last ? ` · ${M.wallText(Date.parse(last) + 9 * 3600000)}에 읽음` : ''}`];
      const missing = dates.filter(date => !state.parts.some(part => part.date === date));
      if (missing.length) notes.push(`${missing.map(dayLabel).join(', ')} 값 없음`);
      const bad = tags.filter(tag => !ok.has(tag));
      if (bad.length) notes.push(`못 읽은 TAG ${bad.map(tag => `${tag}${failed.get(tag) ? `(${failed.get(tag)})` : ''}`).join(', ')}`);
      return [notes.join(' · '), missing.length || bad.length ? 'warn' : 'done'];
    }
    async function loadSaved() {
      const dates = datesFor(state.days), tags = tagList(), seq = ++state.seq;
      if (!shared.signedIn()) { state.parts = []; state.data = null; analyse(); note('로그인 후 사용할 수 있습니다.', 'error'); return; }
      if (!tags.length) { state.parts = []; state.data = null; analyse(); note('TAG 설정에 TAG가 없습니다.', 'error'); return; }
      try {
        const query = new URLSearchParams({ action: 'startup_actual', dates: dates.join(','), tags: tags.join(',') });
        const payload = await shared.request(`${OIS}?${query}`);
        if (seq !== state.seq) return;
        state.parts = Array.isArray(payload.parts) ? payload.parts : [];
        state.data = state.parts.length ? M.actualMerge(state.parts) : null;
        loadedAt = Date.now();
        if (!state.job) note(...coverage(dates, tags));
      } catch (error) {
        if (seq !== state.seq) return;
        if (!state.job) note(`저장된 값을 읽지 못했습니다: ${error.message}`, 'error');
      }
      analyse();
    }
    /* 날짜마다 한 건씩 회사 PC에 요청하고 끝날 때까지 기다림. 서버가 이미 읽어 둔 결과(같은 TAG, 지난 날짜 하루 전체 · 오늘 10분 안)는 그대로 돌려준다 */
    async function readDates(dates, tags, seq, started) {
      const jobs = [];
      for (const date of dates) {
        const payload = await shared.request(OIS, { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ requestType: 'startup_actual_minute', targetDate: date, tags, stepTags: [], forceRefresh: false }) });
        if (!payload.item?.id) throw new Error('요청 번호를 받지 못했습니다.');
        jobs.push({ date, item: payload.item });
      }
      while (jobs.some(job => active(job.item)) && Date.now() - started < WAIT_MS && seq === state.fetchSeq) {
        const waiting = jobs.filter(job => active(job.item)), claimed = waiting.some(job => job.item.status === 'processing');
        note(`${claimed ? 'DataPARC 조회 중' : '회사 PC 대기'} · ${waiting.map(job => dayLabel(job.date)).join(', ')} · ${Math.round((Date.now() - started) / 1000)}초`, 'busy');
        await waitMs(POLL_MS);
        for (const job of waiting) {
          try { job.item = (await shared.request(`${OIS}?id=${encodeURIComponent(job.item.id)}&compact=1`)).item || job.item; }
          catch (error) { if (error.status === 401) throw error; } // 잠깐 끊긴 것은 다음 확인에서 다시
        }
      }
      return jobs;
    }
    /* QUICK_NOW_V1(12-29 21:15 사용자 '눌러서 조회 해봤는데 조회시간이 너무 오래걸려' — 2일치 4.5분): 새 기동 계획 창의 [지금 조건으로]는
       오늘만 먼저 읽고, 정지한 보일러의 정지 시각을 모르거나 읽은 첫날 0시 전이면 그때만 하루씩 앞 날짜(분석 기간 안)를 더 읽는다.
       [기동 조건] 탭 [DataPARC에서 가져오기]는 예전처럼 분석 기간 전체 */
    function needsEarlier(report, dayStart) {
      return Boolean(report?.boilers?.some(item => item.run?.known && item.run.running === false
        && (item.run.stoppedAt === null || item.run.stoppedAt === undefined || item.run.stoppedAt < dayStart + 60000)));
    }
    async function fetchNow({ quick = false } = {}) {
      if (state.job || isPhone() || !shared.signedIn()) return;
      const dates = datesFor(state.days), tags = tagList();
      if (!tags.length) { note('TAG 설정에 TAG가 없습니다.', 'error'); return; }
      const seq = ++state.fetchSeq, started = Date.now();
      state.job = { seq, quick: Boolean(quick) }; paintStatus();
      try {
        const first = quick ? dates.slice(-1) : dates;
        note(`값 요청 · ${first.map(dayLabel).join(', ')} · TAG ${tags.length}개`, 'busy');
        const jobs = await readDates(first, tags, seq, started);
        if (seq !== state.fetchSeq) return;
        let earliest = first[0];
        for (const date of quick ? dates.slice(0, -1).reverse() : []) { // 어제, 그제 … — 필요할 때만
          if (jobs.some(job => active(job.item) || job.item?.status !== 'complete')) break; // 못 읽은 날짜가 있으면 더 가지 않음
          await loadSaved();
          if (seq !== state.fetchSeq) return;
          if (!needsEarlier(state.report, Date.parse(`${earliest}T00:00:00Z`))) break;
          jobs.push(...await readDates([date], tags, seq, started));
          if (seq !== state.fetchSeq) return;
          earliest = date;
        }
        const late = jobs.filter(job => active(job.item)), failed = jobs.filter(job => !active(job.item) && job.item?.status !== 'complete');
        state.job = null;
        await loadSaved();
        const problems = [...late.map(job => `${dayLabel(job.date)} 회사 PC가 15분 안에 처리하지 못함`), ...failed.map(job => `${dayLabel(job.date)} ${job.item?.errorMessage || '실패'}`)];
        if (problems.length) note(`${state.note ? state.note + ' · ' : ''}${problems.join(' · ')}`, 'warn');
      } catch (error) {
        if (seq === state.fetchSeq) note(`값을 가져오지 못했습니다: ${error.message}`, 'error');
      } finally {
        if (seq === state.fetchSeq) { state.job = null; paintStatus(); }
      }
    }

    /* ---------------- 판단·그리기 ---------------- */
    function analyse() {
      state.report = state.data ? M.conditionReport(state.data, { wall: M.nowWall(), tags: state.tags }) : null;
      renderAdvice(); renderCards(); renderCalc(); renderCharts(); renderTimeline();
      changed();
    }
    /* 상황 고르기 창(startup-shutdown.js, START_PICK_V1)이 지금 조건을 쓸 때. 회사 PC 일은 fetch()만(사용자가 누를 때) */
    function snapshot() {
      return { report: state.report, note: state.note, kind: state.kind, busy: Boolean(state.job), loadedAt, canFetch: shared.signedIn() && !isPhone() };
    }
    function changed() {
      if (typeof root.CustomEvent === 'function') root.dispatchEvent(new root.CustomEvent('gs-startup-condition-change', { detail: snapshot() }));
    }
    root.GSStartupCondition = Object.freeze({
      async latest({ maxAgeMs = 120000 } = {}) {
        if (!state.job && (!state.data || Date.now() - loadedAt > maxAgeMs)) await loadSaved();
        else analyse(); // 지금 시각으로 다시(정지 몇 시간째·값이 몇 분 전인지)
        return snapshot();
      },
      fetch: options => fetchNow(options),
      snapshot
    });
    function nextChange(item) { return (item.changes || [])[0] || null; }
    const changeText = change => change ? `${escape(shortWall(change.at))} <small>(${escape(spanText(change.hours))} 뒤)</small>` : '';
    function renderAdvice() {
      const box = $('advice'), report = state.report, advice = report?.advice;
      if (!report || advice.kind === 'nodata') {
        box.className = 'ssc-advice is-empty';
        box.innerHTML = `<p>보일러·터빈 값이 아직 없습니다. ${isPhone() ? 'PC에서 [DataPARC에서 가져오기]를 누르면 여기에 판단이 나옵니다.' : '[DataPARC에서 가져오기]를 누르면 지금 상태와 앞으로 바뀌는 시각을 계산합니다.'}</p>`;
        return;
      }
      if (advice.kind === 'running') {
        box.className = 'ssc-advice is-running';
        box.innerHTML = `<p><strong>보일러 두 대 모두 운전 중</strong> — 지금 기동할 보일러가 없습니다. 보일러가 서면 정지 시간(과 터빈 메탈 온도)으로 다음 기동 구분을 계산합니다. 미리 보려면 아래 [기동 조건 계산]을 쓰세요.</p>`;
        return;
      }
      const lead = report.boilers.find(item => item.unit === advice.unit), turbine = report.turbine;
      const changes = [...(lead?.changes || []).map(change => ({ ...change, who: unitName(lead.unit) })),
        ...(advice.kind === 'plant' ? turbine.changes.map(change => ({ ...change, who: '터빈' })) : [])].sort((a, b) => a.at - b.at);
      const overallAt = at => M.startForecast(report, { hours: (at - report.end) / 3600000 }).situation; // 그때 기동하면(계산 칸과 같은 판단)
      const next = changes.find(change => overallAt(change.at + 60000) !== advice.situation);
      const title = advice.kind === 'plant' ? `Plant ${modeName(advice.situation)}` : `${unitName(advice.unit)} ${modeName(advice.situation)}`;
      const stopText = item => item?.basis === 'temp' ? `${item.source === 'bed' ? 'Bed' : 'Cyclone 출구'} ${temp(item.value)}(정지 시각 모름 — 온도로)`
        : finite(item?.stoppedHours) ? `정지 ${spanText(item.stoppedHours)}째` : finite(item?.offHours) ? `정지 ${spanText(item.offHours)} 넘음` : '';
      const detail = advice.kind === 'plant'
        ? `${unitName(advice.unit)}(Lead) ${stopText(lead)} ${modeName(advice.boiler)} · 터빈 ${advice.curve ? `${advice.curve} ${modeName(advice.turbine)}` : '메탈 온도 없음'}${advice.limitedBy === 'turbine' ? ' — 터빈 조건이 더 느려 터빈 기준' : advice.limitedBy === 'boiler' ? ' — 보일러 조건이 더 느림' : ''}`
        : `${unitName(advice.unit)} ${stopText(lead)} · 터빈 운전 중 → 기동 뒤 Tie-in${report.boilers.filter(item => item.run.running === false).length > 1 ? ' · 정지한 보일러 중 가장 늦게 선 쪽' : ''}`;
      const stale = staleText(report);
      box.className = `ssc-advice is-${advice.situation}`;
      box.innerHTML = `<div class="ssc-advice-main">
          <p class="ssc-advice-kicker">지금 기동하면 ${stale ? `<em>${escape(stale)}</em>` : ''}</p>
          <p class="ssc-advice-title">${chip(advice.situation, title)}${advice.kind === 'plant' && advice.curve ? chip(turbine.mode, `터빈 ${advice.curve}`) : ''}</p>
          <p class="ssc-advice-detail">${escape(detail)}</p>
          <p class="ssc-advice-next">${next ? `앞으로: <strong>${changeText(next)}</strong> ${escape(next.who)} ${escape(next.label)} → ${chip(overallAt(next.at + 60000))}`
            : advice.situation === 'cold' ? '앞으로: 이미 Cold Start라 더 바뀌지 않습니다.' : '앞으로: 7일 안에 구분이 바뀌지 않습니다.'}</p>
        </div>
        ${isPhone() ? '' : `<button type="button" class="ssp-primary" data-ssc-plan>이 상황으로 새 기동 계획</button>`}`;
    }
    /* 값이 오래됐으면 알림(20분 넘게 지난 값) */
    function staleText(report) {
      const ends = [...report.boilers.map(item => item.end), report.turbine.end].filter(finite);
      if (!ends.length) return '';
      const latest = Math.max(...ends), behind = (report.wall - latest) / 60000;
      return behind > 20 ? `(값 기준 ${shortWall(latest)} · ${spanText(behind / 60)} 전 — 새로 가져오세요)` : `(값 기준 ${shortWall(latest)})`;
    }
    function renderCards() {
      const box = $('cards'), report = state.report;
      if (!report) { box.innerHTML = ''; return; }
      const boilerCard = item => {
        const run = item.run, fit = item.fit;
        const status = !run.known ? '<span class="ssc-run is-unknown">상태 모름</span>'
          : run.running ? '<span class="ssc-run is-on">운전 중</span>'
            : run.stoppedAt ? `<span class="ssc-run is-off">정지 ${escape(spanText(item.stoppedHours))}째</span>`
              : `<span class="ssc-run is-off">정지(분석 기간 전부터${finite(item.offHours) ? ` · ${escape(spanText(item.offHours))} 넘음` : ''})</span>`;
        const label = item.source === 'bed' ? 'Bed 온도 <small>(Combustor Bottom · 참고)</small>' : item.source === 'cyclone' ? 'Cyclone 출구 온도 <small>(참고)</small>' : '온도';
        const next = run.running === false ? nextChange(item) : null;
        const trend = run.running ? '' : finite(fit?.rate) ? `최근 1시간 ${M.format(fit.rate, 1)}℃/h` : fit?.reason ? escape(fit.reason) : '';
        const why = item.basis === 'hours' ? `정지 시간 기준${item.byTemp && item.byTemp !== item.mode ? ` · 온도로는 ${escape(modeName(item.byTemp))}(참고)` : ''}`
          : item.basis === 'temp' ? '정지 시각을 몰라 온도로 판단 — 분석 기간을 늘려 보세요' : '';
        return `<article class="ssc-card is-${item.unit}${run.running ? ' is-running' : ''}">
            <header><h5>${unitName(item.unit)}</h5>${status}</header>
            ${item.source ? `<p class="ssc-value"><span>${label}${item.source === 'cyclone' ? ' <small title="Bed(Combustor Bottom) 온도 값이 없어 Cyclone 출구 온도로 대신 봅니다">(Bed 값 없음 — 대신)</small>' : ''}</span><b>${temp(item.value)}</b></p>`
              : '<p class="ssc-missing">온도 값이 없습니다 — [DataPARC에서 가져오기] 뒤에도 비어 있으면 TAG 설정을 확인하세요.</p>'}
            ${run.running ? '' : `<p class="ssc-modes">${chip(item.mode)}${why ? `<small>${why}</small>` : ''}</p>`}
            ${trend ? `<p class="ssc-trend">${trend}</p>` : ''}
            ${next ? `<p class="ssc-next">→ ${chip(next.to.key)} ${changeText(next)}<br><small>${escape(next.label)}</small></p>` : ''}
            ${run.stoppedAt ? `<p class="ssc-foot">정지 ${escape(shortWall(run.stoppedAt))}</p>` : ''}
          </article>`;
      };
      const t = report.turbine, run = t.run, tags = state.tags.turbine;
      const noTags = !tags.hp.length && !tags.ip.length;
      const status = !run.known ? '<span class="ssc-run is-unknown">상태 모름</span>'
        : run.running ? '<span class="ssc-run is-on">운전 중</span>' : run.stoppedAt ? `<span class="ssc-run is-off">정지 ${escape(spanText(t.stoppedHours))}째</span>` : '<span class="ssc-run is-off">정지(분석 기간 전부터)</span>';
      const next = run.running === false ? nextChange(t) : null;
      const fitText = fit => fit?.ok ? `${M.format(fit.rate, 1)}℃/h${M.fitShaky(fit) ? ' <em>흔들림</em>' : ''}` : '';
      const turbineCard = `<article class="ssc-card is-turbine${run.running ? ' is-running' : ''}">
          <header><h5>터빈</h5>${status}</header>
          ${noTags ? `<p class="ssc-missing">HP·IP 메탈 온도 TAG가 아직 없습니다 — ${isPhone() ? 'PC의 [TAG 설정]에서 넣으면' : '[TAG 설정]에 넣으면'} 터빈 커브(N1~N6)와 바뀌는 시각을 계산합니다.</p>`
            : `<p class="ssc-value two"><span>HP 메탈</span><b>${temp(t.hp.value)}</b><span>IP 메탈</span><b>${temp(t.ip.value)}</b></p>`}
          ${t.curve ? `<p class="ssc-modes">${chip(t.curve.mode, `${t.curve.key} · ${modeName(t.curve.mode)}`)}<small>Run-up ${t.curve.runup}분 · 100% 부하 ${t.curve.full}분</small></p>` : ''}
          ${!run.running && (t.hp.fit?.ok || t.ip.fit?.ok) ? `<p class="ssc-trend">HP ${fitText(t.hp.fit) || '—'} · IP ${fitText(t.ip.fit) || '—'}</p>` : ''}
          ${next ? `<p class="ssc-next">→ ${chip(next.to.mode, `${next.to.key} ${modeName(next.to.mode)}`)} ${changeText(next)}<br><small>${escape(next.label)} · 과거 계획정비 3번이 식은 모양으로 예측</small></p>` : ''}
          ${run.stoppedAt ? `<p class="ssc-foot">발전 정지 ${escape(shortWall(run.stoppedAt))}</p>` : ''}
        </article>`;
      box.innerHTML = report.boilers.map(boilerCard).join('') + turbineCard;
    }
    function renderTimeline() {
      const box = $('timeline'), report = state.report;
      const rows = [];
      if (report) {
        for (const item of report.boilers) {
          if (item.run.running !== false) continue;
          for (const change of item.changes) rows.push({ at: change.at, hours: change.hours, who: unitName(item.unit), what: change.label, to: chip(change.to.key) });
          for (const change of item.tempChanges || []) rows.push({ at: change.at, hours: change.hours, who: unitName(item.unit), what: change.label, to: `<span class="ssc-ref">참고 · 온도로는 ${escape(modeName(change.to.key))}</span>`, ref: true });
        }
        if (report.turbine.run.running === false) for (const change of report.turbine.changes) {
          rows.push({ at: change.at, hours: change.hours, who: '터빈', what: change.label, to: chip(change.to.mode, `${change.to.key} ${modeName(change.to.mode)}`) });
        }
      }
      rows.sort((a, b) => a.at - b.at);
      // 두 보일러가 같은 시각에 섰으면(정지 8·48시간이 같음) 한 줄로
      for (let index = rows.length - 1; index > 0; index -= 1) {
        const row = rows[index], before = rows[index - 1];
        if (Boolean(row.ref) === Boolean(before.ref) && row.at === before.at && row.what === before.what && row.to === before.to && /보일러$/.test(row.who) && /보일러$/.test(before.who)) { before.who = '#1·#2 보일러'; rows.splice(index, 1); }
      }
      box.innerHTML = rows.length ? `<h5>앞으로 바뀌는 시각 <small>보일러 = 정지 시간 · 터빈 = 메탈 온도 예측 · 회색 = 온도(참고)</small></h5>
          <table><thead><tr><th>예상 시각</th><th>남은 시간</th><th>대상</th><th>내용</th><th>바뀐 뒤</th></tr></thead>
          <tbody>${rows.map(row => `<tr${row.ref ? ' class="is-ref"' : ''}><td>${escape(shortWall(row.at))}</td><td>${escape(spanText(row.hours))}</td><td>${escape(row.who)}</td><td>${escape(row.what)}</td><td>${row.to}</td></tr>`).join('')}</tbody></table>`
        : report ? '<p class="ssc-none">앞으로 바뀌는 시각이 없습니다(운전 중이거나 이미 Cold).</p>' : '';
    }

    /* ---------------- 기동 조건 계산(CONDITION_CALC_V1) — 회사 PC 일 없음 ---------------- */
    function calcRows(result) {
      const boilerRow = item => {
        const name = `<th>${unitName(item.unit)}</th>`;
        if (item.state === 'nodata') return `<tr>${name}<td colspan="2" class="is-muted">값 없음</td></tr>`;
        if (item.state === 'running') return `<tr>${name}<td>운전 중</td><td class="is-temp">—</td></tr>`;
        const hours = finite(item.hours) ? `정지 ${escape(spanText(item.hours))}${item.known === false ? ' 넘음' : ''}${item.planned ? '' : '째'}` : '정지';
        const basis = item.basis === 'temp' ? ' <small>(정지 시각 모름 — 온도로)</small>' : '';
        const tempCell = finite(item.temp) ? `<span>${item.source === 'bed' ? 'Bed' : 'Cyclone'} ≈ ${escape(temp(item.temp))}</span> <small>참고</small>` : '<small>온도 없음</small>';
        return `<tr>${name}<td>${hours} → ${chip(item.mode)}${basis}</td><td class="is-temp">${tempCell}</td></tr>`;
      };
      const t = result.turbine, name = '<th>터빈</th>';
      const turbineRow = t.state === 'nodata' ? `<tr>${name}<td colspan="2" class="is-muted">값 없음</td></tr>`
        : t.state === 'running' ? `<tr>${name}<td>운전 중 → 기동 뒤 Tie-in</td><td class="is-temp">—</td></tr>`
          : `<tr>${name}<td>${finite(t.hours) ? `정지 ${escape(spanText(t.hours))}${t.planned ? '' : '째'} → ` : ''}${t.curve ? chip(t.curve.mode, `${t.curve.key} ${modeName(t.curve.mode)}`) : '<small>메탈 온도 없음</small>'}</td>
              <td class="is-temp">${finite(t.hp) || finite(t.ip) ? `<span>HP ${escape(temp(t.hp))}</span> · <span>IP ${escape(temp(t.ip))}</span>${t.extrapolated ? ' <small>(48시간 넘음 — 연장)</small>' : ''}` : '—'}</td></tr>`;
      return `<table class="ssc-calc-table"><tbody>${result.boilers.map(boilerRow).join('')}${turbineRow}</tbody></table>`;
    }
    function calcHtml(result, kind, base) {
      if (!base || result.kind === 'nodata') return `<p class="ssc-none">값이 없어 계산할 수 없습니다 — ${isPhone() ? 'PC에서 [DataPARC에서 가져오기]를 누르면' : '[DataPARC에서 가져오기]를 누르면'} 계산합니다.</p>`;
      const when = kind === 'start' ? `${shortWall(result.at)} 기동` : `정지 ${shortWall(result.stopAt)} → 기동 ${shortWall(result.at)}`;
      const behind = (base.wall - result.base) / 60000;
      const basis = !base.assumed && behind > 20 ? ` · 값 기준 ${shortWall(result.base)}부터` : '';
      if (result.kind === 'running') {
        return `<p class="ssc-calc-result"><small>${escape(when)}${escape(basis)}</small></p><p class="ssc-calc-note">${kind === 'start'
          ? '그때도 보일러 두 대 모두 운전 중이라 기동할 보일러가 없습니다 — ‘정지했다가 다시 기동하면’ 칸으로 계산하세요.' : '세울 보일러가 없습니다(정지할 설비를 확인하세요).'}</p>${calcRows(result)}`;
      }
      const title = result.kind === 'plant' ? `Plant ${modeName(result.situation)}` : `${unitName(result.unit)} ${modeName(result.situation)}`;
      const notes = [];
      if (result.limitedBy === 'turbine') notes.push(`터빈 ${result.curve}이 더 느려 터빈 기준`);
      else if (result.limitedBy === 'boiler') notes.push('보일러가 더 느려 보일러 기준');
      if (kind === 'restart' && result.scope !== 'plant') {
        const picked = result.boilers.find(item => item.unit === result.scope);
        if (picked && picked.state === 'stopped' && !picked.planned) notes.push(`${unitName(result.scope)}는 이미 정지 중 — 그 정지 시각으로 셈`);
        if (result.kind === 'plant' && result.turbine.planned) notes.push('남은 보일러가 없어 터빈도 같이 정지');
      }
      if (kind === 'restart' && result.scope === 'plant' && !result.boilers.some(item => item.planned)) notes.push('이미 모두 정지 — 정지 시각 그대로 셈');
      return `<p class="ssc-calc-result">${chip(result.situation, title)}<small>${escape(when)}${escape(basis)}</small></p>
        ${calcRows(result)}
        ${notes.length ? `<p class="ssc-calc-note">${escape(notes.join(' · '))}</p>` : ''}`;
    }
    /* CONDITION_TIMELINE_V1: '[ ]시에 정지하면' → 정지 후 Hot·Warm·Cold가 각각 몇 시간부터인지 */
    const hoursText = hours => { const tenth = Math.round(hours * 10) / 10; return `${Number.isInteger(tenth) ? tenth : tenth.toFixed(1)}시간`; };
    function timelineHtml(tl) {
      const assumed = tl.assumed ? `<p class="ssc-calc-note is-assumed">저장된 값이 없어 보일러·터빈이 정격 운전 중(Bed 800 · HP 470 · IP 435℃)이라고 보고 계산했습니다 — ${isPhone() ? 'PC에서 ' : ''}[DataPARC에서 가져오기]를 누르면 지금 값으로 계산합니다.</p>` : '';
      if (!tl.stops) return `${assumed}<p class="ssc-calc-note">${tl.scope === 'plant' ? '보일러·터빈이 이미 모두 정지 중입니다' : `${unitName(tl.scope)}는 이미 정지 중입니다`} — 위 ‘몇 시간 뒤 기동하면’으로 보세요.</p>`;
      const head = `<p class="ssc-calc-result"><small>${escape(shortWall(tl.stopAt))} 정지 → 정지 후 Start-up 조건${tl.kind === 'boiler' ? ' · 터빈 운전 중 → 기동 뒤 Tie-in' : ''}${tl.past ? ` · 마지막 값(${escape(shortWall(tl.base))})보다 앞이라 그 시각 정지로 셈` : ''}</small></p>`;
      const rows = tl.segments.map(seg => {
        const range = seg.to === null ? `${hoursText(seg.from)} 뒤부터` : seg.from === 0 ? `정지 직후 ~ ${hoursText(seg.to)}` : `${hoursText(seg.from)} ~ ${hoursText(seg.to)}`;
        const clock = `${shortWall(tl.stopAt + seg.from * 3600000)} ~${seg.to === null ? '' : ` ${shortWall(tl.stopAt + seg.to * 3600000)}`}`;
        const detail = [seg.reason, seg.curves.length ? `터빈 ${seg.curves.join(' → ')}` : ''].filter(Boolean).join(' · ');
        const picked = state.calc.after >= seg.from && (seg.to === null || state.calc.after < seg.to);
        return `<tr${picked ? ' class="is-picked"' : ''}><th>${chip(seg.situation)}</th><td>${escape(range)}</td><td class="is-clock">${escape(clock)}</td><td class="is-why">${escape(detail)}</td></tr>`;
      });
      const curves = tl.curves.length > 1 ? `<p class="ssc-calc-curves">터빈 커브: ${tl.curves.map(item => `<span>${escape(item.key)} ${item.from === 0 ? '정지 직후' : escape(hoursText(item.from))}</span>`).join(' → ')}${tl.curves.some(item => item.from > 48) ? ' <small>(48시간 넘는 값은 추세 연장)</small>' : ''}</p>` : '';
      return `${assumed}${head}<table class="ssc-calc-table is-timeline"><tbody>${rows.join('')}</tbody></table>${curves}`;
    }
    function refreshDays(wall) {
      const select = pane.querySelector('[data-ssc-calc-day]'), today = dayStart(wall);
      if (select.dataset.today === String(today)) return;
      select.dataset.today = String(today);
      const names = ['오늘', '내일', '모레'];
      select.innerHTML = Array.from({ length: 7 }, (_, index) => {
        const day = new Date(today + index * 86400000), date = `${day.getUTCMonth() + 1}/${day.getUTCDate()}`;
        return `<option value="${index}">${index < names.length ? `${names[index]}(${date})` : date}</option>`;
      }).join('');
      select.value = String(state.calc.day);
    }
    function renderCalc() {
      const report = state.report, calc = state.calc, wall = M.nowWall();
      refreshDays(wall);
      const known = Boolean(report) && finite(report.end), base = known ? report : M.typicalReport(wall);
      const stopAt = dayStart(wall) + calc.day * 86400000 + calc.hour * 3600000;
      const timeline = M.stopTimeline(known ? report : null, { stopAt, scope: calc.scope, wall });
      const start = report ? M.startForecast(report, { hours: calc.hours }) : { kind: 'nodata' };
      const restart = M.restartForecast(base, { stopIn: Math.max(0, (stopAt - base.end) / 3600000), after: calc.after, scope: calc.scope });
      pane.querySelector('[data-ssc-calc-out="start"]').innerHTML = calcHtml(start, 'start', report);
      pane.querySelector('[data-ssc-calc-out="timeline"]').innerHTML = timelineHtml(timeline);
      pane.querySelector('[data-ssc-calc-out="restart"]').innerHTML = calcHtml(restart, 'restart', base);
    }
    pane.querySelector('[data-ssc-calc]').addEventListener('input', event => {
      const field = event.target, number = field.value === '' ? 0 : Math.min(M.CALC_MAX_HOURS, Math.max(0, Number(field.value) || 0));
      if (field.matches('[data-ssc-calc-hours]')) state.calc.hours = number;
      else if (field.matches('[data-ssc-calc-day]')) state.calc.day = Math.min(6, Math.max(0, Math.floor(Number(field.value) || 0)));
      else if (field.matches('[data-ssc-calc-hour]')) { if (field.value === '') return; state.calc.hour = Math.min(23, Math.max(0, Math.floor(Number(field.value) || 0))); }
      else if (field.matches('[data-ssc-calc-after]')) state.calc.after = number;
      else if (field.matches('[data-ssc-calc-scope]')) state.calc.scope = ['plant', 'unit1', 'unit2'].includes(field.value) ? field.value : 'plant';
      else return;
      renderCalc();
    });

    /* ---------------- 그래프(시간축 선 그래프, 점선 = 예상) ---------------- */
    function thin(points, limit = 700) {
      if (points.length <= limit) return points;
      const step = Math.ceil(points.length / limit), out = [];
      for (let index = 0; index < points.length; index += step) out.push(points[index]);
      if (out[out.length - 1] !== points[points.length - 1]) out.push(points[points.length - 1]);
      return out;
    }
    function timeTicks(min, max) {
      const span = (max - min) / 3600000, step = [1, 2, 3, 6, 12, 24, 48].find(hours => span / hours <= 8) || 48;
      const first = Math.ceil(min / (step * 3600000)) * step * 3600000, out = [];
      for (let time = first; time <= max; time += step * 3600000) out.push(time);
      return out;
    }
    function chartSvg({ series, zones = [], lines = [], marks = [], now, yMax = 900, width }) {
      const W = Math.max(520, width), H = isPhone() ? 230 : 300, L = 46, R = 92, T = 14, B = 40;
      const all = series.flatMap(item => item.points.map(point => point[0]));
      if (!all.length) return '';
      const xMin = Math.min(...all), xMax = Math.max(...all, now || -Infinity);
      const xs = time => L + (time - xMin) / Math.max(1, xMax - xMin) * (W - L - R), ys = value => T + (1 - Math.min(Math.max(value, 0), yMax) / yMax) * (H - T - B);
      const out = [];
      for (const zone of zones) out.push(`<rect x="${L}" y="${ys(zone.to).toFixed(1)}" width="${W - L - R}" height="${(ys(zone.from) - ys(zone.to)).toFixed(1)}" fill="${zone.color}" opacity=".07"/>`,
        `<text x="${W - R + 6}" y="${((ys(zone.from) + ys(zone.to)) / 2 + 4).toFixed(1)}" class="ssc-zone-label" fill="${zone.color}">${escape(zone.label)}</text>`);
      for (let value = 0; value <= yMax; value += yMax > 600 ? 100 : 50) out.push(`<line x1="${L}" x2="${W - R}" y1="${ys(value).toFixed(1)}" y2="${ys(value).toFixed(1)}" class="ssc-grid"/><text x="${L - 6}" y="${(ys(value) + 4).toFixed(1)}" class="ssc-axis" text-anchor="end">${value}</text>`);
      for (const tick of timeTicks(xMin, xMax)) {
        const day = new Date(tick), label = `${String(day.getUTCHours()).padStart(2, '0')}:00`, date = `${day.getUTCMonth() + 1}/${day.getUTCDate()}`;
        out.push(`<line x1="${xs(tick).toFixed(1)}" x2="${xs(tick).toFixed(1)}" y1="${T}" y2="${H - B}" class="ssc-grid is-v"/><text x="${xs(tick).toFixed(1)}" y="${H - B + 15}" class="ssc-axis" text-anchor="middle">${label}</text>`
          + (day.getUTCHours() === 0 || tick === timeTicks(xMin, xMax)[0] ? `<text x="${xs(tick).toFixed(1)}" y="${H - B + 29}" class="ssc-axis is-date" text-anchor="middle">${date}</text>` : ''));
      }
      for (const line of lines) out.push(`<line x1="${L}" x2="${W - R}" y1="${ys(line.y).toFixed(1)}" y2="${ys(line.y).toFixed(1)}" stroke="${line.color}" class="ssc-limit"/><text x="${W - R + 6}" y="${(ys(line.y) + 4).toFixed(1)}" class="ssc-limit-label" fill="${line.color}">${escape(line.label)}</text>`);
      for (const item of series) {
        const points = thin(item.points);
        if (points.length < 2) continue;
        out.push(`<polyline points="${points.map(([time, value]) => `${xs(time).toFixed(1)},${ys(value).toFixed(1)}`).join(' ')}" fill="none" stroke="${item.color}" stroke-width="${item.dash ? 2 : 2.4}"${item.dash ? ' stroke-dasharray="6 4" opacity=".85"' : ''} stroke-linejoin="round"/>`);
      }
      if (finite(now) && now >= xMin && now <= xMax) out.push(`<line x1="${xs(now).toFixed(1)}" x2="${xs(now).toFixed(1)}" y1="${T}" y2="${H - B}" class="ssc-now"/><text x="${(xs(now) + 4).toFixed(1)}" y="${T + 11}" class="ssc-now-label">지금</text>`);
      marks.forEach((mark, index) => {
        const x = xs(mark.at), y = ys(mark.value);
        out.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4.5" fill="#fff" stroke="${mark.color}" stroke-width="2"/>`,
          `<text x="${x.toFixed(1)}" y="${(index % 2 ? y + 18 : y - 9).toFixed(1)}" class="ssc-mark-label" text-anchor="middle" fill="${mark.color}">${escape(mark.label)}</text>`); // 가까운 글자가 겹치지 않게 위·아래 번갈아
      });
      return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" preserveAspectRatio="xMidYMid meet">${out.join('')}</svg>`;
    }
    const legend = (items, dash = '예상') => `<figcaption>${items.map(item => `<span><i style="background:${item.color}"></i>${escape(item.label)}</span>`).join('')}<span class="is-dash"><i></i>${escape(dash)}</span></figcaption>`;
    function renderCharts() {
      const report = state.report, boilerBox = pane.querySelector('[data-ssc-chart="boiler"]'), turbineBox = pane.querySelector('[data-ssc-chart="turbine"]');
      const width = Math.round((boilerBox.clientWidth || pane.clientWidth || 1000));
      if (!report) { boilerBox.innerHTML = ''; turbineBox.innerHTML = ''; return; }
      // 보일러 판단은 정지 시간 — 온도 그래프의 650·350℃ 선은 지침서 Bed 기준(참고)
      const boilerLines = [{ y: M.BOILER_LIMITS.hot, color: MODE_COLORS.hot, label: '650 참고' }, { y: M.BOILER_LIMITS.warm, color: MODE_COLORS.cold, label: '350 참고' }];
      const boilerSeries = [], boilerMarks = [];
      for (const item of report.boilers) {
        if (!item.points.length) continue;
        boilerSeries.push({ points: item.points, color: LINE_COLORS[item.unit] });
        if (item.projection.length) boilerSeries.push({ points: item.projection, color: LINE_COLORS[item.unit], dash: true });
        for (const change of item.basis === 'temp' ? item.changes : item.tempChanges || []) {
          if (change.hours > 12) continue; // 점선(12시간) 밖
          const limit = change.to.key === 'warm' ? M.BOILER_LIMITS.hot : M.BOILER_LIMITS.warm;
          boilerMarks.push({ at: change.at, value: limit, color: LINE_COLORS[item.unit], label: `${item.unit === 'unit1' ? '#1' : '#2'} ${shortWall(change.at).slice(-5)} ${limit}↓` });
        }
      }
      const source = report.boilers.some(item => item.source === 'cyclone') ? ' <small>(Bed 값이 없는 호기는 Cyclone 출구 · 판단은 정지 시간, 온도는 참고)</small>' : ' <small>(Bed = Combustor Bottom · 판단은 정지 시간, 온도는 참고)</small>';
      boilerBox.innerHTML = boilerSeries.length ? `<h5>보일러 온도${source}</h5>${chartSvg({ series: boilerSeries, lines: boilerLines, marks: boilerMarks, now: report.wall, width })}${legend(report.boilers.filter(item => item.points.length).map(item => ({ color: LINE_COLORS[item.unit], label: `${unitName(item.unit)} ${item.source === 'bed' ? 'Bed' : 'Cyclone 출구'}` })), '예상(Fan을 세운 자연 냉각 실적 모양)')}`
        : '<h5>보일러 온도</h5><p class="ssc-none">보일러 온도 값이 없습니다.</p>';
      const t = report.turbine;
      const turbineSeries = [];
      if (t.hp.points.length) turbineSeries.push({ points: t.hp.points, color: LINE_COLORS.hp }, ...(t.projection.hp.length ? [{ points: t.projection.hp, color: LINE_COLORS.hp, dash: true }] : []));
      if (t.ip.points.length) turbineSeries.push({ points: t.ip.points, color: LINE_COLORS.ip }, ...(t.projection.ip.length ? [{ points: t.projection.ip, color: LINE_COLORS.ip, dash: true }] : []));
      const lines = [{ y: 410, color: LINE_COLORS.hp, label: 'HP 410 Hot' }, { y: 160, color: LINE_COLORS.hp, label: 'HP 160 Cold' }, { y: 380, color: LINE_COLORS.ip, label: 'IP 380 Hot' }, { y: 200, color: LINE_COLORS.ip, label: 'IP 200 Cold' }];
      const marks = t.changes.filter(change => change.hours <= 96).map(change => {
        const { hp, ip } = M.turbineTempsAt(t, change.hours);
        const byHp = /HP/.test(change.label);
        return { at: change.at, value: (byHp ? hp : ip) ?? hp ?? ip ?? 0, color: byHp ? LINE_COLORS.hp : LINE_COLORS.ip, label: `${shortWall(change.at).slice(-5)} → ${change.to.key}` };
      });
      turbineBox.innerHTML = turbineSeries.length ? `<h5>터빈 메탈 온도</h5>${chartSvg({ series: turbineSeries, lines, marks, now: report.wall, yMax: 600, width })}${legend([
        ...(t.hp.points.length ? [{ color: LINE_COLORS.hp, label: 'HP 메탈' }] : []), ...(t.ip.points.length ? [{ color: LINE_COLORS.ip, label: 'IP 메탈' }] : [])], '예상(과거 계획정비 3번이 식은 모양)')}`
        : `<h5>터빈 메탈 온도</h5><p class="ssc-none">${!state.tags.turbine.hp.length && !state.tags.turbine.ip.length ? 'HP·IP 메탈 온도 TAG를 넣으면 여기에 그립니다.' : '터빈 메탈 온도 값이 없습니다.'}</p>`;
    }

    /* ---------------- TAG 설정(이 PC에만) ---------------- */
    function renderSettings() {
      const box = $('settings-box');
      box.innerHTML = `<p class="ssc-settings-note">DataPARC TAG 이름(쉼표로 여러 개 = 평균). 이 PC에만 저장됩니다. Bed 온도 값이 없으면 Cyclone 출구 온도로 대신 봅니다. 비우고 저장하면 그 칸은 안 읽습니다.</p>
          <div class="ssc-settings-grid">${M.CONDITION_TAG_FIELDS.map(field => `<label>${escape(field.label)}<input type="text" autocomplete="off" spellcheck="false"
            data-ssc-tag="${field.part}.${field.key}" value="${escape((state.tags[field.part][field.key] || []).join(', '))}" placeholder="${(M.CONDITION_TAGS[field.part][field.key] || []).join(', ') || '예: TAG 이름'}"></label>`).join('')}</div>
          <p class="ssc-settings-error" data-ssc-tag-error role="alert" hidden></p>
          <div class="ssc-settings-buttons"><button type="button" data-ssc-tag-reset>기본값으로</button><button type="button" class="ssp-primary" data-ssc-tag-save>저장(이 PC)</button></div>`;
    }
    function saveSettings(reset = false) {
      const input = {};
      for (const part of ['unit1', 'unit2', 'turbine']) input[part] = {};
      if (!reset) pane.querySelectorAll('[data-ssc-tag]').forEach(field => {
        const [part, key] = field.dataset.sscTag.split('.');
        input[part][key] = field.value.split(',').map(value => value.trim()).filter(Boolean);
      });
      const tags = M.cleanConditionTags(reset ? {} : input), error = $('tag-error');
      if (!tags) { error.textContent = 'TAG 이름은 영문·숫자·_·-만, 칸마다 4개, 모두 16개까지입니다.'; error.hidden = false; return; }
      state.tags = tags;
      try { if (reset) root.localStorage?.removeItem(TAG_KEY); else root.localStorage?.setItem(TAG_KEY, JSON.stringify(tags)); } catch (_) { /* 저장 못 해도 이번 화면은 그대로 */ }
      renderSettings();
      note(reset ? 'TAG를 기본값으로 돌렸습니다.' : 'TAG를 저장했습니다(이 PC).', 'done');
      void loadSaved();
    }

    /* ---------------- 이벤트 ---------------- */
    pane.addEventListener('click', event => {
      const button = event.target.closest('button');
      if (!button || button.disabled) return;
      if (button.hasAttribute('data-ssc-fetch')) void fetchNow();
      else if (button.hasAttribute('data-ssc-settings')) {
        const box = $('settings-box'), open = box.hidden;
        if (open) renderSettings();
        box.hidden = !open; button.setAttribute('aria-expanded', String(open));
      } else if (button.hasAttribute('data-ssc-tag-save')) saveSettings();
      else if (button.hasAttribute('data-ssc-tag-reset')) saveSettings(true);
      else if (button.hasAttribute('data-ssc-plan')) openPlan(button);
    });
    $('days').addEventListener('change', event => {
      state.days = [1, 2, 3, 5, 7].includes(Number(event.target.value)) ? Number(event.target.value) : 2;
      try { root.localStorage?.setItem(DAYS_KEY, String(state.days)); } catch (_) { /* 이번만 */ }
      void loadSaved();
    });
    /* 추천 상황으로 기동 탭 상황 고르기 창을 연다(정지 시간·온도를 '조건으로 찾기'에 넣은 채) */
    function openPlan(button) {
      const report = state.report, advice = report?.advice;
      if (!advice?.situation || typeof root.GSStartupShutdown?.openStartupSituation !== 'function') return;
      const lead = report.boilers.find(item => item.unit === advice.unit);
      const reason = advice.kind === 'plant'
        ? `기동 조건 판단: Plant ${modeName(advice.situation)} (보일러 ${modeName(advice.boiler)}, 터빈 ${advice.curve || '—'})`
        : `기동 조건 판단: ${unitName(advice.unit)} ${modeName(advice.situation)} (${finite(lead?.stoppedHours) ? `정지 ${spanText(lead.stoppedHours)}` : `${lead?.source === 'bed' ? 'Bed' : 'Cyclone 출구'} ${temp(lead?.value)}`})`;
      root.GSStartupShutdown.openStartupSituation({ unit: advice.unit, returnFocus: button,
        hint: { situation: advice.situation, reason, hours: finite(lead?.stoppedHours) ? Math.round(lead.stoppedHours * 10) / 10 : null, temp: finite(lead?.value) ? Math.round(lead.value) : null } });
    }
    let shownOnce = false;
    root.addEventListener('gs-startup-shutdown-top', event => {
      if (event.detail !== 'condition') return;
      paintStatus();
      if (!shownOnce || !state.job) { shownOnce = true; void loadSaved(); }
    });
    if (root.ResizeObserver) {
      let width = 0;
      new root.ResizeObserver(() => { const now = pane.clientWidth; if (now && Math.abs(now - width) > 8 && state.report) { width = now; renderCharts(); } }).observe(pane);
    }
    paintStatus();
    analyse();
  }
})(typeof globalThis === 'object' ? globalThis : this);
