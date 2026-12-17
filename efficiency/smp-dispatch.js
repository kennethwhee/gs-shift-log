(function (root) {
  'use strict';
  const M = root.GSSmpDispatchModel;
  if (!M || !root.document) return;
  const document = root.document;
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));
  const format = (value, digits = 2) => typeof value === 'number' && Number.isFinite(value) ?
    value.toLocaleString('ko-KR', { minimumFractionDigits: digits, maximumFractionDigits: digits }) : '—';
  const today = () => new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
  // 휴대폰 날짜 칸에 보이는 작은 글자: 2026-12-17 (목)
  const dateText = date => /^\d{4}-\d{2}-\d{2}$/.test(String(date || '')) ? `${date} (${'일월화수목금토'[new Date(date + 'T00:00:00Z').getUTCDay()]})` : '날짜 선택';
  const source = date => 'https://kpx.or.kr/smpInland.es?mid=a10404080100&device=pc&issue_date=' + encodeURIComponent(date);
  const SETTINGS_KEY = 'gs:smp-dispatch:settings:v3';
  let controller = null;
  root.GSSmpDispatch = { selectView: view => controller?.selectView(view), selectDate: date => controller?.selectDate(date) };
  function init() {
    const panel = document.getElementById('efficiencySmpDispatchView');
    const modal = document.getElementById('efficiencyTeamModal');
    if (!panel || !modal || panel.dataset.smpBound === 'true') return;
    panel.dataset.smpBound = 'true';
    panel.innerHTML = `<div class="smp-dispatch">
      <header class="smp-heading"><div><h3>SMP 감발 검토</h3></div>
        <a data-smp-source href="${source(today())}" target="_blank" rel="noopener noreferrer">단가 출처</a></header>
      <div class="smp-controls"><div class="smp-toolbar"><label class="smp-date-label">분석 날짜<input data-smp-date type="date" value="${today()}" min="2000-01-01" max="${M.shiftDate(today(),31)}"><span class="smp-date-text" data-smp-date-text aria-hidden="true">${dateText(today())}</span></label>
        <div class="smp-day-buttons">${[[0,'오늘'],[1,'내일'],[2,'모레']].map(([n,label]) => `<button type="button" data-smp-offset="${n}" aria-pressed="${n===0}">${label}<small>${M.shiftDate(today(),n).slice(5).replace('-','/')}</small></button>`).join('')}</div>
        <button type="button" class="smp-primary" data-smp-refresh>다시 조회</button>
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
      <div data-smp-result></div>
      <section class="smp-hourly-section" aria-labelledby="smp-hourly-title"><div class="smp-section-heading"><h4 id="smp-hourly-title">24시간 SMP <small>원/kWh</small></h4><div class="smp-summary" data-smp-summary></div></div>
        <div class="smp-hourly-grid">${[0,12].map(start => `<div class="smp-hourly-scroll"><table class="smp-hourly"><caption class="smp-sr-only">${start===0?'00:00~12:00':'12:00~24:00'} SMP와 생산원가 비교</caption><thead><tr><th scope="col"><span class="smp-long">적용 </span>시간</th><th scope="col">SMP</th><th scope="col"><span class="smp-long">원가 </span>차이</th></tr></thead><tbody data-smp-hours="${start}"></tbody></table></div>`).join('')}</div>
        <p class="smp-note">원가 차이 = SMP − 생산원가. 원가 미만 시간대는 주황색으로 표시합니다.</p>
      </section>
      <details class="smp-chart-details" open><summary>SMP 그래프</summary><div data-smp-chart></div></details>
      <details class="smp-method"><summary>계산 기준</summary><p>시간별 SMP와 생산원가, 감발·증발 소요시간을 비교해 정상운전 대비 예상 이익이 가장 큰 구간을 찾습니다. 원가 미만이어도 부하변동 손실이 더 크면 정상운전 유지로 표시합니다.</p>
        <p>당일 00:00과 24:00은 정상출력으로 두고 시작 시각을 1분 단위로 비교합니다. 여러 감발 구간은 운전시간이 겹치지 않도록 선택합니다.</p>
        <p>예상 이익은 발전출력 차이 기준입니다. 소내전력 변화, 열판매, REC, 재기동 비용은 포함하지 않습니다.</p><p>공식 단가는 전력거래소가 공개한 24시간 자료만 사용합니다. 미공개 자료나 빈 값을 0원으로 계산하지 않습니다.</p></details>
    </div>`;
    const $ = name => panel.querySelector('[data-smp-' + name + ']');
    const state = { data: null, request: null, sequence: 0, loadedDate: '', loadedAt: 0,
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
      state.data = null; state.loadedDate = '';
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
          return `<tr${low ? ' class="smp-low"' : ''}><th scope="row">${M.clock(index * 60)}<span class="smp-hour-end">~${M.clock((index + 1) * 60)}</span></th><td class="smp-price">${valid ? format(price) : '—'}</td><td${low ? ' class="smp-difference-low"' : ''}>${difference === null ? '—' : (difference > 0 ? '+' : '') + format(difference)}</td></tr>`;
        }).join('');
      });
    }
    function renderChart(calculation) {
      const item = state.data?.item;
      if (item?.state !== 'available') { $('chart').innerHTML = ''; return; }
      const cost = calculation?.parameters.cost;
      const low = Math.min(0, ...item.hourly), high = Math.max(1, ...item.hourly, cost ?? 0) * 1.12;
      const y = value => 155 - (value - low) / (high - low) * 130;
      const bars = item.hourly.map((price, index) => `<rect x="${48 + index * 36}" y="${Math.min(y(price), y(0)).toFixed(2)}" width="25" height="${Math.max(1, Math.abs(y(0) - y(price))).toFixed(2)}" rx="2" fill="${cost !== undefined && price < cost ? '#d97706' : '#4f6fea'}"><title>${index + 1}h ${format(price)}원/kWh</title></rect>`).join('');
      $('chart').innerHTML = `<figure class="smp-chart"><figcaption><strong>단가 흐름</strong>${cost !== undefined ? `<span>점선 원가 ${format(cost)}원/kWh</span>` : ''}</figcaption><svg viewBox="0 0 940 165" preserveAspectRatio="none" role="img" aria-label="${escape($('date').value)} 24시간 SMP와 생산원가 비교"><line x1="42" x2="918" y1="${y(0)}" y2="${y(0)}" stroke="#cbd5e1" vector-effect="non-scaling-stroke"/>${bars}${cost === undefined ? '' : `<line x1="42" x2="918" y1="${y(cost)}" y2="${y(cost)}" stroke="#b45309" stroke-width="1.5" stroke-dasharray="5 4" vector-effect="non-scaling-stroke"/>`}</svg><div class="smp-chart-labels" aria-hidden="true">${[0,6,12,18,24].map(hour=>`<span>${String(hour).padStart(2,'0')}시</span>`).join('')}</div></figure>`;
    }
    function render() {
      $('date-text').textContent = dateText($('date').value);
      const item = state.data?.item;
      let p, calculation;
      try { p = M.parameters(state.applied); } catch (error) {
        $('result').innerHTML = `<p class="smp-message smp-error" role="alert">${escape(error.message)}</p>`;
      }
      $('conditions').textContent = p ? `원가 ${format(p.cost)}원/kWh, 정상 ${format(p.fullOutput)}MW, 감발 ${format(p.loadPercent,1)}%` : '입력값 확인 필요';
      if (p && item?.state === 'available') {
        try { calculation = M.calculate(item.hourly, p); } catch (error) {
          $('result').innerHTML = `<p class="smp-message smp-error" role="alert">${escape(error.message)}</p>`;
        }
      } else if (p) {
        const waiting = state.request ? 'SMP를 확인하고 감발 여부를 분석하고 있습니다.' : !item ? '단가를 불러오면 감발 여부와 시간, 예상 이익이 표시됩니다.' :
          item.state === 'unpublished' ? '아직 공개된 단가가 없습니다. 감발 여부와 시간을 정할 수 없어 분석을 기다립니다.' : '일부 시간대 단가가 없습니다. 24시간 자료가 확인되면 분석할 수 있습니다.';
        $('result').innerHTML = `<section class="smp-awaiting"><strong>${state.request ? '분석 중' : !item ? '단가 확인 대기' : '공식 단가 공개 대기'}</strong><p>${waiting}</p></section>`;
      }
      if (calculation) {
        const c = calculation, selected = c.blocks.filter(b => b.selected);
        $('result').innerHTML = `<section class="smp-verdict${selected.length ? ' smp-verdict-positive' : ''}" aria-label="감발 판단과 예상 이익"><div><span>감발 판단</span><strong>${selected.length ? '계산상 감발 유리' : '정상운전 유지'}</strong><p>${selected.length ? '부하변동 손실을 반영한 결과입니다.' : c.belowCostHours ? '부하변동 손실을 반영하면 감발 이익이 없습니다. 감발 운전시간 없음.' : '생산원가보다 낮은 시간대가 없습니다. 감발 운전시간 없음.'}</p></div><div class="smp-savings"><span><span class="smp-long">정상운전 대비 </span>예상 이익</span><strong>${format(c.savings,0)}<small>원</small></strong><p>${selected.length > 1 ? selected.length+'개 구간 합계' : '부하변동 손실 차감 후'}</p></div></section>
          ${selected.length ? `<section class="smp-plans"><div class="smp-section-heading"><h4>${escape(state.loadedDate)} 감발 운전 시간</h4><span>정상 ${format(p.fullOutput)}MW, 감발 ${format(c.reducedOutput)}MW</span></div>
            <div class="smp-schedule-scroll"><table class="smp-schedule"><caption class="smp-sr-only">감발 진행, 감발 부하 유지, 증발과 정상출력 복귀, 구간별 예상 이익</caption><thead><tr><th scope="col" class="smp-phase-down">감발 진행</th><th scope="col">감발 부하 유지</th><th scope="col" class="smp-phase-up">증발 진행</th><th scope="col" class="smp-phase-up">정상출력 복귀</th><th scope="col">예상 이익</th></tr></thead><tbody>${selected.map(block=>{
              const plan=block.selected;
              return `<tr><td data-label="감발 진행" class="smp-phase-down">${M.clock(plan.downStart)}~${M.clock(plan.downEnd)}</td><td data-label="감발 부하 유지">${plan.upStart===plan.downEnd?'별도 유지 구간 없음':M.clock(plan.downEnd)+'~'+M.clock(plan.upStart)}</td><td data-label="증발 진행" class="smp-phase-up">${M.clock(plan.upStart)}~${M.clock(plan.upEnd)}</td><td data-label="정상출력 복귀" class="smp-phase-up" aria-label="${M.clock(plan.upEnd)} 정상출력 복귀">${M.clock(plan.upEnd)}</td><td data-label="예상 이익" class="smp-plan-profit">${format(plan.savings,0)}원</td></tr>`;
            }).join('')}</tbody></table></div>
            <details class="smp-calculation"><summary>이익 계산 내역</summary><div class="smp-schedule-scroll"><table class="smp-calculation-table"><thead><tr><th scope="col">운전 구간</th><th scope="col">이론 이익</th><th scope="col">부하변동 손실</th><th scope="col">예상 이익</th></tr></thead><tbody>${selected.map(block=>`<tr><th scope="row">${M.clock(block.selected.downStart)}~${M.clock(block.selected.upEnd)}</th><td>${format(block.theoreticalSavings,0)}원</td><td>${format(block.selected.transitionLoss,0)}원</td><td>${format(block.selected.savings,0)}원</td></tr>`).join('')}</tbody></table></div></details>
          </section>` : ''}
          ${c.blocks.some(b=>!b.selected) ? `<details class="smp-method"><summary>감발하지 않는 저가 구간</summary>${c.blocks.filter(b=>!b.selected).map(b=>`<p>${M.clock(b.start)}~${M.clock(b.end)}: ${b.best?.savings > 0 ? '다른 감발 구간과 운전시간이 겹쳐 제외' : b.best ? '부하변동 손실 반영 후 감발 이익 없음' : '당일 감발·증발 완료 불가'}</p>`).join('')}</details>` : ''}`;
      }
      if (state.data) {
        $('summary').innerHTML = [['최대',item.maximum],['최소',item.minimum],['가중평균',item.weightedAverage]].map(([label,value]) => `<span>${label} <strong>${format(value)}</strong></span>`).join('');
      }
      renderHours(calculation || (p ? {parameters:p} : null));
      renderChart(calculation || (p ? {parameters:p} : null));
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
    async function load(refresh = false) {
      cancel(); resetData(); render();
      const date = $('date').value;
      panel.querySelectorAll('[data-smp-offset]').forEach(button => button.setAttribute('aria-pressed', String(date === M.shiftDate(today(), Number(button.dataset.smpOffset)))));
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
        state.data = payload; state.loadedDate = date; state.loadedAt = Date.now(); state.request = null; render();
        $('source').href = $('source-mini').href = payload.sourceKind === 'epsis' ? 'https://epsis.kpx.or.kr/epsisnew/selectEkmaSmpShdChart.do?menuId=040202' : source(date);
        const time = new Date(payload.collectedAt);
        const timeLabel = Number.isFinite(time.getTime()) ? time.toLocaleString('ko-KR',{timeZone:'Asia/Seoul',hour12:false}) : '';
        $('status').textContent = `${date} ${payload.item.state === 'available' ? '공식 단가 24시간, 자동 분석 완료' : payload.item.state === 'unpublished' ? '공식 단가 미공개, 분석 대기' : '일부 단가 누락, 분석 대기'}${timeLabel ? ' / 조회 '+timeLabel : ''}`;
      } catch (error) {
        if (state.sequence !== sequence || !visible()) return;
        state.request = null; resetData(); render();
        $('status').textContent = timedOut ? '단가 조회 시간이 초과되었습니다. 다시 조회를 눌러 주세요.' : error.message || 'SMP를 불러오지 못했습니다. 다시 조회를 눌러 주세요.';
      } finally {
        root.clearTimeout(timer);
        if (state.sequence === sequence) { state.request = null; panel.removeAttribute('aria-busy'); }
      }
    }
    panel.addEventListener('click', event => {
      const button = event.target.closest('button');
      if (!button || !panel.contains(button)) return;
      if (button.hasAttribute('data-smp-offset')) { $('date').value = M.shiftDate(today(),Number(button.dataset.smpOffset)); void load(); }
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
        const time = state.savedAt ? new Date(state.savedAt).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', hour12: false }) : '';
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
      if (visible() && !state.request && (!state.data || state.loadedDate !== $('date').value || Date.now()-state.loadedAt > 120000)) void load();
    }};
    new MutationObserver(() => {
      if (!visible() && state.request) { cancel(); $('status').textContent = '조회를 중단했습니다. 메뉴를 열면 다시 분석합니다.'; }
    }).observe(modal,{attributes:true,attributeFilter:['class']});
    render(); updateConditions();
    if (visible()) void load();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded',init,{once:true});
  else init();
})(typeof globalThis === 'object' ? globalThis : this);
