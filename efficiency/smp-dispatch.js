(function (root) {
  'use strict';
  const M = root.GSSmpDispatchModel;
  if (!M || !root.document) return;
  const document = root.document;
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));
  const format = (value, digits = 2) => typeof value === 'number' && Number.isFinite(value) ?
    value.toLocaleString('ko-KR', { minimumFractionDigits: digits, maximumFractionDigits: digits }) : '—';
  const korea = ms => new Date(ms + 9 * 3600000).toISOString();
  const today = () => korea(Date.now()).slice(0, 10);
  const minuteNow = () => { const time = korea(Date.now()); return Number(time.slice(11, 13)) * 60 + Number(time.slice(14, 16)); };
  const shortDate = date => date.slice(5).replace('-', '/');                          // 12/29
  const shortTime = value => { const ms = Date.parse(value); return Number.isFinite(ms) ? korea(ms).slice(5, 16).replace('-', '/').replace('T', ' ') : ''; };   // 12/29 00:05
  // 휴대폰 날짜 칸에 보이는 작은 글자: 2026-12-17 (목)
  const dateText = date => /^\d{4}-\d{2}-\d{2}$/.test(String(date || '')) ? `${date} (${'일월화수목금토'[new Date(date + 'T00:00:00Z').getUTCDay()]})` : '날짜 선택';
  const source = date => 'https://kpx.or.kr/smpInland.es?mid=a10404080100&device=pc&issue_date=' + encodeURIComponent(date);
  const SETTINGS_KEY = 'gs:smp-dispatch:settings:v3';
  // 화면에는 우리말로만 알린다(브라우저가 주는 'Failed to fetch' 같은 영어 문구를 그대로 보이지 않는다).
  const explain = error => /[가-힣]/.test(error?.message || '') ? error.message :
    /^(Timeout|Abort)Error$/.test(error?.name || '') ? '단가 조회 시간이 초과되었습니다. 다시 조회를 눌러 주세요.' :
    error?.name === 'TypeError' ? '사이트에 연결하지 못했습니다. 인터넷 연결을 확인한 뒤 다시 조회를 눌러 주세요.' :
    '서버에서 단가를 받지 못했습니다. 잠시 후 다시 조회를 눌러 주세요.';
  let controller = null;
  root.GSSmpDispatch = { selectView: view => controller?.selectView(view), selectDate: date => controller?.selectDate(date) };
  function init() {
    const panel = document.getElementById('efficiencySmpDispatchView');
    const modal = document.getElementById('efficiencyTeamModal');
    if (!panel || !modal || panel.dataset.smpBound === 'true') return;
    panel.dataset.smpBound = 'true';
    panel.innerHTML = `<div class="smp-dispatch">
      <div class="smp-controls"><div class="smp-toolbar"><h3 class="smp-heading">SMP 감발 검토</h3>
        <label class="smp-date-label">분석 날짜<input data-smp-date type="date" value="${today()}" min="2000-01-01" max="${M.shiftDate(today(),31)}"><span class="smp-date-text" data-smp-date-text aria-hidden="true">${dateText(today())}</span></label>
        <div class="smp-day-buttons">${[[0,'오늘'],[1,'내일'],[2,'모레']].map(([n,label]) => `<button type="button" data-smp-offset="${n}" aria-pressed="${n===0}">${label}<small data-smp-day="${n}">${shortDate(M.shiftDate(today(),n))}</small></button>`).join('')}</div>
        <div class="smp-ahead" data-smp-ahead hidden></div>
        <button type="button" class="smp-primary" data-smp-refresh>다시 조회</button>
        <a class="smp-source" data-smp-source href="${source(today())}" target="_blank" rel="noopener noreferrer">단가 출처</a>
        <a class="smp-source-mini" data-smp-source-mini href="${source(today())}" target="_blank" rel="noopener noreferrer" aria-label="단가 출처">출처</a>
      </div>
      <details class="smp-settings"><summary>운전조건 <span data-smp-conditions></span><span class="smp-settings-action">조건 변경</span></summary>
        <div class="smp-section-heading"><h4>감발 계산 조건</h4><button type="button" data-smp-reset>기본값</button></div>
        <div class="smp-inputs">${[
          ['cost','생산원가','원/kWh','0.01',0,10000], ['fullOutput','정상 발전출력','MW','0.01',0.01,10000],
          ['loadPercent','감발 부하','%','0.1',0.1,99.9], ['downMinutes','감발 소요시간','분',1,1,120], ['upMinutes','증발 소요시간','분',1,1,120]
        ].map(([key,label,unit,step,min,max]) => `<label${key === 'downMinutes' ? ' class="smp-phase-down"' : key === 'upMinutes' ? ' class="smp-phase-up"' : ''}>${label}<span class="smp-input-unit"><input type="number" inputmode="decimal" data-smp-param="${key}" value="${M.DEFAULTS[key]}" step="${step}" min="${min}" max="${max}" aria-label="${label} (${unit})"><span>${unit}</span></span></label>`).join('')}</div>
        <div class="smp-save-row"><div class="smp-save-feedback"><strong data-smp-save-state role="status" aria-live="polite"></strong><p class="smp-note" data-smp-settings-note></p></div>
          <div class="smp-save-buttons"><button type="button" data-smp-cancel>변경 취소</button><button type="button" class="smp-primary" data-smp-save>조건 저장</button></div></div>
      </details>
      <p class="smp-status" data-smp-status role="status" aria-live="polite">날짜별 SMP를 자동으로 불러옵니다.</p>
      </div>
      <div class="smp-body"><div class="smp-result" data-smp-result></div>
      <section class="smp-hourly-section" aria-labelledby="smp-hourly-title"><div class="smp-section-heading"><h4 id="smp-hourly-title">24시간 SMP <small>원/kWh</small></h4><div class="smp-summary" data-smp-summary></div></div>
        <div class="smp-hourly-grid">${[0,12].map(start => `<div class="smp-hourly-scroll"><table class="smp-hourly"><caption class="smp-sr-only">${start===0?'00:00~12:00':'12:00~24:00'} SMP와 생산원가 비교</caption><thead><tr><th scope="col"><span class="smp-long">적용 </span>시간</th><th scope="col">SMP</th><th scope="col"><span class="smp-long">원가 </span>차이</th></tr></thead><tbody data-smp-hours="${start}"></tbody></table></div>`).join('')}</div>
        <p class="smp-note">원가 차이 = SMP − 생산원가. 원가 미만 시간대는 주황색으로 표시합니다.</p>
      </section>
      <details class="smp-chart-details" open><summary>SMP 그래프</summary><div data-smp-chart></div></details>
      <details class="smp-method"><summary>계산 기준</summary><p>시간별 SMP와 생산원가, 감발·증발 소요시간을 비교해 정상운전 대비 예상 이익이 가장 큰 구간을 찾습니다. 원가 미만이어도 부하변동 손실이 더 크면 정상운전 유지로 표시합니다.</p>
        <p>당일 00:00과 24:00은 정상출력으로 두고 시작 시각을 1분 단위로 비교합니다. 여러 감발 구간은 운전시간이 겹치지 않도록 선택합니다.</p>
        <p>예상 이익은 발전출력 차이 기준입니다. 소내전력 변화, 열판매, REC, 재기동 비용은 포함하지 않습니다.</p><p>공식 단가는 전력거래소가 공개한 24시간 자료만 사용합니다. 미공개 자료나 빈 값을 0원으로 계산하지 않습니다. 내일 단가는 전력거래소 홈페이지에 올라오면 볼 수 있고, 연휴 앞처럼 그 뒤의 단가도 올라와 있으면 날짜 단추가 더 나옵니다.</p></details>
    </div></div>`;
    const $ = name => panel.querySelector('[data-smp-' + name + ']');
    const state = { data: null, ahead: [], request: null, sequence: 0, loadedDate: '', loadedAt: 0, today: today(), failed: '',
      applied: { ...M.DEFAULTS }, hasSaved: false, savedAt: '' };
    try {
      const saved = root.localStorage?.getItem(SETTINGS_KEY);
      if (saved) {
        const stored = JSON.parse(saved);
        state.applied = M.parameters(stored); state.hasSaved = true;
        if (typeof stored.savedAt === 'string' && Number.isFinite(Date.parse(stored.savedAt))) state.savedAt = stored.savedAt;
        panel.querySelectorAll('[data-smp-param]').forEach(input => { input.value = state.applied[input.dataset.smpParam]; });
      }
    } catch (_) { /* A blocked or invalid saved preference keeps the reviewed defaults. */ }
    const visible = () => modal.classList.contains('is-open') && !panel.hidden;
    const params = () => Object.fromEntries([...panel.querySelectorAll('[data-smp-param]')].map(input => [input.dataset.smpParam, input.value]));
    function cancel() {
      state.sequence++;
      state.request?.abort(); state.request = null;
      panel.removeAttribute('aria-busy');
    }
    function resetData() {
      state.data = null; state.loadedDate = ''; state.failed = '';
      $('source').href = $('source-mini').href = source($('date').value);
      $('summary').innerHTML = '';
      $('chart').innerHTML = '';
      $('result').innerHTML = '';
      renderHours(null);
    }
    function renderHours(calculation) {
      const item = state.data?.item;
      const p = calculation?.parameters;
      panel.querySelectorAll('[data-smp-hours]').forEach(body => {
        const start = Number(body.dataset.smpHours);
        body.innerHTML = Array.from({ length: 12 }, (_, offset) => {
          const index = start + offset, price = item?.hourly[index];
          const valid = typeof price === 'number' && Number.isFinite(price);
          const difference = valid && p ? price - p.cost : null;
          const low = difference !== null && difference < 0;
          return `<tr data-hour="${index}"${low ? ' class="smp-low"' : ''}><th scope="row">${M.clock(index * 60)}<span class="smp-hour-end">~${M.clock((index + 1) * 60)}</span></th><td class="smp-price">${valid ? format(price) : '—'}</td><td${low ? ' class="smp-difference-low"' : ''}>${difference === null ? '—' : (difference > 0 ? '+' : '') + format(difference)}</td></tr>`;
        }).join('');
      });
    }
    /* 단가 흐름: 시간별 막대 + 원가 점선 + 감발 시간 + 지금. 값은 옆 표에 모두 있고, 막대에 마우스를 올리면 그 시간 값이 보인다. */
    function renderChart(calculation) {
      const item = state.data?.item;
      if (item?.state !== 'available') { $('chart').innerHTML = ''; return; }
      const cost = calculation?.parameters.cost, plans = (calculation?.blocks || []).map(block => block.selected).filter(Boolean);
      const bottom = Math.min(0, ...item.hourly), top = Math.max(1, ...item.hourly, cost ?? 0);
      const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500, 1000, 2000, 5000].find(size => (top - bottom) / size <= 5) || 10000;
      const low = Math.floor(bottom / step) * step, high = Math.ceil(top * 1.06 / step) * step;
      const size = value => (value / (high - low) * 100).toFixed(2) + '%', at = value => size(value - low), left = minute => (minute / 14.4).toFixed(3) + '%';
      const ticks = Array.from({ length: Math.round((high - low) / step) + 1 }, (_, index) => low + index * step);
      const peak = item.hourly.indexOf(Math.max(...item.hourly)), dip = item.hourly.indexOf(Math.min(...item.hourly));
      const columns = item.hourly.map((price, index) => {
        const under = cost !== undefined && price < cost, gap = cost === undefined ? '' : ` · 원가보다 ${price < cost ? '' : '+'}${format(price - cost)}`;
        return `<div class="smp-column${under ? ' smp-under' : ''}${index > 17 ? ' smp-late' : ''}"><i style="bottom:${at(Math.min(price, 0))};height:${size(Math.abs(price))}"></i>${index === peak || (index === dip && peak !== dip) ? `<b style="bottom:${at(Math.max(price, 0))}">${format(price)}</b>` : ''}<span class="smp-tip"><strong>${format(price)}원/kWh</strong>${M.clock(index * 60)}~${M.clock((index + 1) * 60)}${gap}</span></div>`;
      }).join('');
      $('chart').innerHTML = `<figure class="smp-chart" role="img" aria-label="${escape($('date').value)} 24시간 SMP와 생산원가 비교"><figcaption><strong>단가 흐름</strong>${cost === undefined ? '' : `<span>${item.hourly.some(price => price < cost) ? '<em class="smp-key"></em>원가 이상<em class="smp-key smp-under"></em>원가 미만' : ''}<em class="smp-key smp-dash"></em>원가 ${format(cost)}원/kWh</span>`}</figcaption>
        <div class="smp-plot"><div class="smp-ticks" aria-hidden="true">${ticks.map(value => `<span style="bottom:${at(value)}">${value.toLocaleString('ko-KR')}</span>`).join('')}</div>
        <div class="smp-area">${ticks.map(value => `<hr style="bottom:${at(value)}"${value === 0 ? ' class="smp-zero"' : ''}>`).join('')}${plans.map(plan => `<div class="smp-band" style="left:${left(plan.downStart)};width:${left(plan.upEnd - plan.downStart)}"><span>감발 ${M.clock(plan.downStart)}~${M.clock(plan.upEnd)}</span></div>`).join('')}
        <div class="smp-columns">${columns}</div>${cost === undefined ? '' : `<div class="smp-cost-line" style="bottom:${at(cost)}"></div>`}<div class="smp-now-line" hidden><span></span></div></div>
        <div class="smp-chart-labels" aria-hidden="true">${[0,3,6,9,12,15,18,21,24].map(hour => `<span style="left:${left(hour * 60)}">${String(hour).padStart(2,'0')}시</span>`).join('')}</div></div></figure>`;
    }
    /* 오늘 단가를 볼 때만: 표의 지금 시간 줄, 그래프의 지금 선, 감발 시작까지 남은 시간. 글자만 바꾸고 화면은 다시 그리지 않는다. */
    function showNow() {
      const live = state.data?.item?.state === 'available' && state.loadedDate === today(), minute = minuteNow();
      panel.querySelectorAll('tr[data-hour]').forEach(row => row.classList.toggle('smp-now', live && Number(row.dataset.hour) === Math.floor(minute / 60)));
      const line = panel.querySelector('.smp-now-line');
      if (line) { line.hidden = !live; line.style.left = (minute / 14.4).toFixed(3) + '%'; line.classList.toggle('smp-early', minute < 90); line.classList.toggle('smp-late', minute > 1350); line.firstElementChild.textContent = '지금 ' + M.clock(minute); }
      const when = panel.querySelector('.smp-when');
      if (when) { const [text, past] = live ? whenText(state.plans, minute) : ['']; when.textContent = text; when.hidden = !text; when.classList.toggle('smp-past', Boolean(past)); }
    }
    function whenText(plans, minute) {
      const next = plans.find(plan => plan.upEnd > minute);
      if (!next) return ['오늘 감발 시간 지남', true];
      const wait = next.downStart - minute, hours = Math.floor(wait / 60);
      if (wait <= 0) return ['지금 감발 시간'];
      return [`감발 시작까지 ${hours ? hours + '시간' : ''}${hours && wait % 60 ? ' ' : ''}${wait % 60 ? wait % 60 + '분' : ''}`];
    }
    /* 단가가 아직 없을 때: 언제 볼 수 있는지 알린다. */
    function waitingText(item) {
      const date = $('date').value, now = today();
      if (item.state !== 'unpublished') return '일부 시간대 단가가 없습니다. 24시간 자료가 확인되면 분석할 수 있습니다.';
      if (date < now) return '전력거래소에 이 날짜의 단가 자료가 없습니다.';
      if (date > M.shiftDate(now, 1)) return `단가는 보통 하루 전에 공개됩니다. ${shortDate(date)} 단가는 ${shortDate(M.shiftDate(date, -1))}에 확인할 수 있습니다.`;
      const seen = state.data?.homepage, checked = shortTime(seen?.checkedAt);
      if (seen?.state === 'failed') return `전력거래소 홈페이지를 확인하지 못했습니다. 단가 출처를 눌러 ${shortDate(date)} 단가가 올라왔는지 확인해 주세요.`;
      if (seen?.state === 'later') return `${shortDate(date)} 단가는 저녁 7시 30분이 지나면 확인합니다. 지금 확인하려면 다시 조회를 눌러 주세요.`;
      return `전력거래소가 아직 ${shortDate(date)} 단가를 올리지 않았습니다${checked ? `(${checked} 확인)` : ''}. 나중에 다시 조회를 눌러 주세요.`;
    }
    function render() {
      $('date-text').textContent = dateText($('date').value);
      const item = state.data?.item;
      state.plans = [];
      let p, calculation;
      try { p = M.parameters(state.applied); } catch (error) {
        $('result').innerHTML = `<p class="smp-message smp-error" role="alert">${escape(error.message)}</p>`;
      }
      $('conditions').textContent = p ? `원가 ${format(p.cost)}원/kWh · 정상 ${format(p.fullOutput)}MW · 감발 부하 ${format(p.loadPercent,1)}%(${format(p.fullOutput * p.loadPercent / 100)}MW) · 감발 ${p.downMinutes}분 · 증발 ${p.upMinutes}분` : '입력값 확인 필요';
      if (p && item?.state === 'available') {
        try { calculation = M.calculate(item.hourly, p); } catch (error) {
          $('result').innerHTML = `<p class="smp-message smp-error" role="alert">${escape(error.message)}</p>`;
        }
      } else if (p) {
        const [title, text] = state.request ? ['분석 중', 'SMP를 확인하고 감발 여부를 분석하고 있습니다.'] :
          state.failed ? ['단가를 불러오지 못했습니다', '감발 여부를 판단하지 않았습니다. ' + state.failed] :
          !item ? ['단가 확인 대기', '단가를 불러오면 감발 여부와 시간, 예상 이익이 표시됩니다.'] : ['공식 단가 공개 대기', waitingText(item)];
        $('result').innerHTML = `<section class="smp-awaiting${!state.request && state.failed ? ' smp-error" role="alert' : ''}"><strong>${title}</strong><p>${escape(text)}</p></section>`;
      }
      if (calculation) {
        const c = calculation, selected = c.blocks.filter(b => b.selected);
        state.plans = selected.map(b => b.selected);
        $('result').innerHTML = `<div class="smp-outcome${selected.length ? ' smp-outcome-plans' : ''}"><section class="smp-verdict${selected.length ? ' smp-verdict-positive' : ''}" aria-label="감발 판단과 예상 이익"><div><span>감발 판단${selected.length ? ' <b class="smp-when" hidden></b>' : ''}</span><strong>${selected.length ? '계산상 감발 유리' : '정상운전 유지'}</strong><p>${selected.length ? '부하변동 손실을 반영한 결과입니다.' : c.belowCostHours ? '부하변동 손실을 반영하면 감발 이익이 없습니다. 감발 운전시간 없음.' : '생산원가보다 낮은 시간대가 없습니다. 감발 운전시간 없음.'}</p></div><div class="smp-savings"><span><span class="smp-long">정상운전 대비 </span>예상 이익</span><strong>${format(c.savings,0)}<small>원</small></strong><p>${selected.length > 1 ? selected.length+'개 구간 합계' : '부하변동 손실 차감 후'}</p></div></section>
          ${selected.length ? `<section class="smp-plans"><div class="smp-section-heading"><h4>${escape(state.loadedDate)} 감발 운전 시간</h4><span>정상 ${format(p.fullOutput)}MW, 감발 ${format(c.reducedOutput)}MW</span></div>
            <div class="smp-schedule-scroll"><table class="smp-schedule"><caption class="smp-sr-only">감발 진행, 감발 부하 유지, 증발과 정상출력 복귀, 구간별 예상 이익</caption><thead><tr><th scope="col" class="smp-phase-down">감발 진행</th><th scope="col">감발 부하 유지</th><th scope="col" class="smp-phase-up">증발 진행</th><th scope="col" class="smp-phase-up">정상출력 복귀</th><th scope="col">예상 이익</th></tr></thead><tbody>${selected.map(block=>{
              const plan=block.selected;
              return `<tr><td data-label="감발 진행" class="smp-phase-down">${M.clock(plan.downStart)}~${M.clock(plan.downEnd)}</td><td data-label="감발 부하 유지">${plan.upStart===plan.downEnd?'별도 유지 구간 없음':M.clock(plan.downEnd)+'~'+M.clock(plan.upStart)}</td><td data-label="증발 진행" class="smp-phase-up">${M.clock(plan.upStart)}~${M.clock(plan.upEnd)}</td><td data-label="정상출력 복귀" class="smp-phase-up" aria-label="${M.clock(plan.upEnd)} 정상출력 복귀">${M.clock(plan.upEnd)}</td><td data-label="예상 이익" class="smp-plan-profit">${format(plan.savings,0)}원</td></tr>`;
            }).join('')}</tbody></table></div>
            <details class="smp-calculation"><summary>이익 계산 내역</summary><div class="smp-schedule-scroll"><table class="smp-calculation-table"><thead><tr><th scope="col">운전 구간</th><th scope="col">이론 이익</th><th scope="col">부하변동 손실</th><th scope="col">예상 이익</th></tr></thead><tbody>${selected.map(block=>`<tr><th scope="row">${M.clock(block.selected.downStart)}~${M.clock(block.selected.upEnd)}</th><td>${format(block.theoreticalSavings,0)}원</td><td>${format(block.selected.transitionLoss,0)}원</td><td>${format(block.selected.savings,0)}원</td></tr>`).join('')}</tbody></table></div></details>
          </section>` : ''}</div>
          ${c.blocks.some(b=>!b.selected) ? `<details class="smp-method"><summary>감발하지 않는 저가 구간</summary>${c.blocks.filter(b=>!b.selected).map(b=>`<p>${M.clock(b.start)}~${M.clock(b.end)}: ${b.best?.savings > 0 ? '다른 감발 구간과 운전시간이 겹쳐 제외' : b.best ? '부하변동 손실 반영 후 감발 이익 없음' : '당일 감발·증발 완료 불가'}</p>`).join('')}</details>` : ''}`;
      }
      if (state.data) {
        $('summary').innerHTML = [['최대',item.maximum],['최소',item.minimum],['가중평균',item.weightedAverage]].map(([label,value]) => `<span>${label} <strong>${format(value)}</strong></span>`).join('');
      }
      renderHours(calculation || (p ? {parameters:p} : null));
      renderChart(calculation || (p ? {parameters:p} : null));
      showNow();
    }
    function validate(payload, date) {
      const item = payload?.item;
      if (payload?.ok !== true || payload.date !== date || payload.region !== 'land' ||
        item?.targetDate !== date || !(item.sourceDate === date || (item.state === 'unpublished' && item.sourceDate === null)) || !['available','partial','unpublished'].includes(item.state) ||
        !Array.isArray(item.hourly) || item.hourly.length !== 24 ||
        item.hourly.some(value => value !== null && (typeof value !== 'number' || !Number.isFinite(value))) ||
        (item.state === 'available' && (item.hourly.some(value => value === null) ||
          ![item.maximum,item.minimum].every(value => typeof value === 'number' && Number.isFinite(value)) ||
          !(typeof item.weightedAverage === 'number' && Number.isFinite(item.weightedAverage))))) {
        throw new Error('선택한 날짜의 24시간 SMP 응답을 확인하지 못했습니다.');
      }
    }
    /* 자정이 지나면 오늘·내일·모레를 새 날짜로 바꾸고, '오늘'을 보던 화면은 새 오늘로 넘긴다(직접 고른 날짜는 그대로). 넘겼으면 true */
    function syncDays() {
      const now = today(), moved = state.today !== now && $('date').value === state.today;
      if (moved) $('date').value = now;
      if (state.today !== now) {
        state.today = now; $('date').max = M.shiftDate(now, 31);
        panel.querySelectorAll('[data-smp-day]').forEach(label => { label.textContent = shortDate(M.shiftDate(now, Number(label.dataset.smpDay))); });
        $('date-text').textContent = dateText($('date').value);
      }
      panel.querySelectorAll('[data-smp-offset]').forEach(button => button.setAttribute('aria-pressed', String($('date').value === M.shiftDate(now, Number(button.dataset.smpOffset)))));
      showAhead();
      return moved;
    }
    /* SMP_AHEAD_DAYS_V1: 모레 뒤의 단가도 올라와 있으면(연휴 앞) 그 날짜의 단추를 더 보여 준다. 없으면 아무것도 나오지 않는다. */
    function showAhead() {
      const now = today(), dates = state.ahead.filter(date => M.validDate(date) && date > M.shiftDate(now, 2) && date <= M.shiftDate(now, 6));
      const html = dates.map(date => `<button type="button" data-smp-go="${date}" aria-pressed="${$('date').value === date}">${dateText(date).slice(-2,-1)}<small>${shortDate(date)}</small></button>`).join('');
      if ($('ahead').innerHTML !== html) $('ahead').innerHTML = html;
      $('ahead').hidden = !dates.length;
    }
    /* 화면을 열어 둔 동안 30초마다: 날짜가 바뀌었는지와 지금 시간만 본다. 단가를 되풀이해서 조회하지는 않는다. */
    function tick() {
      if (!visible() || document.visibilityState === 'hidden') return;
      if (syncDays()) { void load(false, '날짜가 바뀌어 오늘 단가로 넘어왔습니다'); return; }
      showNow();
    }
    async function load(refresh = false, note = '') {
      cancel(); syncDays(); resetData(); render();
      const date = $('date').value;
      if (!visible()) return;
      if (!M.validDate(date) || date > M.shiftDate(today(),31)) { $('status').textContent = '분석 날짜를 확인해 주세요. 미래 날짜는 31일 이내까지 선택할 수 있습니다.'; return; }
      const sequence = state.sequence, request = new AbortController();
      state.request = request;
      panel.setAttribute('aria-busy','true');
      $('status').textContent = `${date} 공식 SMP를 불러와 분석 중…`;
      render();
      let timedOut = false;
      const timer = root.setTimeout(() => { timedOut = true; request.abort(); }, 35000);
      try {
        let payload;
        if (root.GSSmpToday) payload = await root.GSSmpToday.readDay(date, { refresh });
        else {
          const response = await root.fetch('/api/smp-hourly?date=' + encodeURIComponent(date), {
            method:'GET',headers:{Accept:'application/json'},credentials:'same-origin',cache:'no-store',signal:request.signal
          });
          payload = await response.json();
          if (!response.ok || payload?.ok !== true) throw new Error(payload?.message || 'SMP를 불러오지 못했습니다. 다시 조회를 눌러 주세요.');
        }
        validate(payload,date);
        if (request.signal.aborted) throw new DOMException('Search cancelled','AbortError');
        if (state.sequence !== sequence || $('date').value !== date || !visible()) return;
        if (Array.isArray(payload.ahead)) { state.ahead = payload.ahead.map(String); showAhead(); }
        state.data = payload; state.loadedDate = date; state.loadedAt = Date.now(); state.request = null; render();
        const time = shortTime(payload.collectedAt);
        $('status').textContent = `${date} ${payload.item.state === 'available' ? '공식 단가 24시간, 자동 분석 완료' : payload.item.state === 'unpublished' ? '공식 단가 미공개, 분석 대기' : '일부 단가 누락, 분석 대기'}${time ? ' · 조회 ' + time : ''}${note ? ' · ' + note : ''}`;
      } catch (error) {
        if (state.sequence !== sequence || !visible()) return;
        state.request = null; resetData();
        state.failed = timedOut ? '단가 조회 시간이 초과되었습니다. 다시 조회를 눌러 주세요.' : explain(error);
        render(); $('status').textContent = `${date} 단가 조회 실패`;
      } finally {
        root.clearTimeout(timer);
        if (state.sequence === sequence) { state.request = null; panel.removeAttribute('aria-busy'); }
      }
    }
    panel.addEventListener('click', event => {
      const button = event.target.closest('button');
      if (!button || !panel.contains(button)) return;
      if (button.hasAttribute('data-smp-offset')) { syncDays(); $('date').value = M.shiftDate(today(),Number(button.dataset.smpOffset)); void load(); }
      else if (button.hasAttribute('data-smp-go')) { $('date').value = button.dataset.smpGo; void load(); }
      else if (button.hasAttribute('data-smp-refresh')) void load(true);
      else if (button.hasAttribute('data-smp-reset')) {
        panel.querySelectorAll('[data-smp-param]').forEach(input => { input.value = M.DEFAULTS[input.dataset.smpParam]; }); updateConditions();
      }
      else if (button.hasAttribute('data-smp-save')) saveConditions();
      else if (button.hasAttribute('data-smp-cancel')) {
        panel.querySelectorAll('[data-smp-param]').forEach(input => { input.value = state.applied[input.dataset.smpParam]; }); updateConditions();
      }
    });
    $('date').addEventListener('change',() => { $('date-text').textContent = dateText($('date').value); void load(); });
    function settingsFeedback(label, note, kind) {
      $('save-state').textContent = label; $('save-state').dataset.state = kind;
      $('settings-note').textContent = note;
    }
    function updateConditions() {
      let draft;
      try { draft = M.parameters(params()); } catch (error) {
        $('save').disabled = false; $('cancel').disabled = false;
        settingsFeedback('입력값 확인 필요', error.message + ' 저장 전까지 기존 조건을 적용합니다.', 'error'); return;
      }
      const dirty = Object.keys(M.DEFAULTS).some(key => draft[key] !== state.applied[key]);
      $('cancel').disabled = !dirty; $('save').disabled = !dirty && Boolean(state.savedAt);
      if (dirty) settingsFeedback('변경사항 있음 · 저장 전', '조건 저장을 누르면 분석과 금일 감발 알림에 적용됩니다.', 'dirty');
      else if (state.hasSaved) {
        const time = shortTime(state.savedAt);
        settingsFeedback('저장된 조건 사용 중', '이 브라우저에서 다음 접속에도 유지됩니다.' + (time ? ' 저장 ' + time : ''), 'saved');
      } else settingsFeedback('기본 조건 사용 중', '조건을 변경한 뒤 저장하세요. 저장한 조건은 이 브라우저에 유지됩니다.', 'default');
    }
    function saveConditions() {
      let p;
      try { p = M.parameters(params()); } catch (error) {
        settingsFeedback('저장하지 못했습니다', error.message, 'error'); return;
      }
      const savedAt = new Date().toISOString();
      const serialized = JSON.stringify({ ...p, savedAt });
      try {
        const storage = root.localStorage;
        if (!storage) throw new Error('Storage unavailable');
        storage.setItem(SETTINGS_KEY, serialized);
        if (storage.getItem(SETTINGS_KEY) !== serialized) throw new Error('Stored value was not confirmed');
      } catch (_) {
        settingsFeedback('저장 실패 · 기존 조건 유지', '브라우저 저장 설정을 확인한 뒤 조건 저장을 다시 눌러 주세요.', 'error'); return;
      }
      state.applied = p; state.hasSaved = true; state.savedAt = savedAt;
      render(); updateConditions(); root.GSSmpToday?.setConditions(p);
      settingsFeedback('조건 저장 완료', '분석과 금일 감발 알림에 적용했습니다. 이 브라우저에서 다음 접속에도 유지됩니다.', 'saved');
    }
    panel.querySelectorAll('[data-smp-param]').forEach(input => input.addEventListener('input',updateConditions));
    controller = { selectDate(date) {
      if (!M.validDate(date) || $('date').value === date) return;
      cancel(); $('date').value = date; resetData(); render();
    }, selectView(view) {
      if (view !== 'smp-dispatch') {
        if (state.request) { cancel(); $('status').textContent = '조회를 중단했습니다. 메뉴를 열면 다시 분석합니다.'; }
        return;
      }
      if (!visible()) return;
      if (syncDays() || !state.request && (!state.data || state.loadedDate !== $('date').value || Date.now()-state.loadedAt > 120000)) void load();
    }};
    new MutationObserver(() => {
      if (!visible() && state.request) { cancel(); $('status').textContent = '조회를 중단했습니다. 메뉴를 열면 다시 분석합니다.'; }
    }).observe(modal,{attributes:true,attributeFilter:['class']});
    root.setInterval?.(tick, 30000);
    root.addEventListener?.('focus', tick);
    document.addEventListener?.('visibilitychange', tick);
    render(); updateConditions();
    if (visible()) void load();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded',init,{once:true});
  else init();
})(typeof globalThis === 'object' ? globalThis : this);
