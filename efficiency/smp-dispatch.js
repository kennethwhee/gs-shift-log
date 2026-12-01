(function (root) {
  'use strict';
  const M = root.GSSmpDispatchModel;
  const E = root.GSSmpExcelImport;
  if (!M || !E || !root.document) return;
  const document = root.document;
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));
  const format = (value, digits = 2) => typeof value === 'number' && Number.isFinite(value) ?
    value.toLocaleString('ko-KR', { minimumFractionDigits: digits, maximumFractionDigits: digits }) : '—';
  const today = () => new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
  const source = date => 'https://kpx.or.kr/smpInland.es?mid=a10404080100&device=pc&issue_date=' + encodeURIComponent(date);
  let controller = null;
  root.GSSmpDispatch = { selectView: view => controller?.selectView(view) };
  function init() {
    const panel = document.getElementById('efficiencySmpDispatchView');
    const modal = document.getElementById('efficiencyTeamModal');
    if (!panel || !modal || panel.dataset.smpBound === 'true') return;
    panel.dataset.smpBound = 'true';
    panel.innerHTML = `<div class="smp-dispatch">
      <header class="smp-heading"><div><h3>SMP 감발 검토</h3><p>날짜별 SMP 엑셀을 불러와 생산원가와 비교합니다.</p></div>
        <a data-smp-source href="${source(today())}" target="_blank" rel="noopener noreferrer" hidden>KPX 원문 보기</a></header>
      <div class="smp-source-modes" role="group" aria-label="SMP 불러오기 방식"><button type="button" data-smp-mode="excel" aria-pressed="true">엑셀 불러오기</button><button type="button" data-smp-mode="web" aria-pressed="false">전력거래소 조회</button></div>
      <section class="smp-file-tools" data-smp-file-tools aria-label="SMP 엑셀 연결"><div><button type="button" data-smp-folder>폴더 연결</button><button type="button" data-smp-file>파일 선택</button><input type="file" data-smp-file-input accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden><span data-smp-file-status role="status">계통한계가격 폴더를 연결하거나 날짜별 파일을 선택하세요.</span></div><p>계통한계가격_YYYYMMDD_육지.xlsx의 24시간 단가를 가져옵니다. 파일은 이 브라우저에서 읽으며 업로드하지 않습니다.</p></section>
      <div class="smp-toolbar"><label class="smp-date-label">조회 날짜<input data-smp-date type="date" value="${today()}" min="2000-01-01" max="2099-12-31"></label>
        <div class="smp-day-buttons">${[[0,'오늘'],[1,'내일'],[2,'모레']].map(([n,label]) => `<button type="button" data-smp-offset="${n}" aria-pressed="${n===0}">${label}<small>${M.shiftDate(today(),n).slice(5).replace('-','/')}</small></button>`).join('')}</div>
        <div class="smp-navigation"><button type="button" data-smp-step="-1" aria-label="하루 이전 선택">이전</button><button type="button" data-smp-step="1" aria-label="하루 다음 선택">다음</button><button type="button" class="smp-primary" data-smp-refresh>검색</button></div>
      </div>
      <p class="smp-status" data-smp-status role="status" aria-live="polite">엑셀 연결 후 날짜를 선택하고 검색을 누르세요.</p>
      <div class="smp-summary" data-smp-summary></div>
      <section class="smp-settings" aria-labelledby="smp-settings-title"><div class="smp-section-heading"><h4 id="smp-settings-title">감발 계산 조건</h4><button type="button" data-smp-reset>엑셀 기준값</button></div>
        <div class="smp-inputs">${[
          ['cost','생산원가','원/kWh','0.01',0,10000], ['fullOutput','정상 발전출력','MW','0.01',0.01,10000],
          ['loadPercent','감발 부하','%','0.1',0.1,99.9], ['downMinutes','감발 소요시간','분',1,1,120], ['upMinutes','증발 소요시간','분',1,1,120]
        ].map(([key,label,unit,step,min,max]) => `<label>${label}<span class="smp-input-unit"><input type="number" inputmode="decimal" data-smp-param="${key}" value="${M.DEFAULTS[key]}" step="${step}" min="${min}" max="${max}" aria-label="${label} (${unit})"><span>${unit}</span></span></label>`).join('')}</div>
        <p class="smp-note">기본값은 첨부 엑셀 v4 기준입니다. 생산원가와 운전조건을 현재 값으로 변경하면 다시 계산됩니다.</p>
      </section>
      <div data-smp-result></div>
      <div data-smp-chart></div>
      <section class="smp-hourly-section"><div class="smp-section-heading"><h4>시간별 SMP</h4><span>01h = 00:00~01:00, 단위 원/kWh</span></div>
        <div class="smp-hourly-scroll"><table class="smp-hourly"><caption class="smp-sr-only">조회 날짜의 24시간 SMP와 생산원가 비교</caption><thead><tr><th scope="col">적용 시간</th><th scope="col">SMP</th><th scope="col">SMP − 원가</th><th scope="col">원가 비교</th></tr></thead><tbody data-smp-hours></tbody></table></div>
      </section>
      <details class="smp-method"><summary>계산 기준</summary><p>첨부 엑셀의 부하 차이와 선형 감발·증발 계산을 바탕으로, 실제 시간별 SMP를 적용해 시작 시각을 1분 단위로 비교합니다. 여러 저가 구간의 운전시간이 겹치지 않는 조합을 선택합니다.</p>
        <p>당일 00:00과 24:00은 정상출력으로 두고 계산합니다. 절감액은 정상운전 대비 발전출력 차이 기준이며, 소내전력 변화, 열판매, REC, 재기동 비용은 포함하지 않습니다.</p>
        <p>엑셀 검색은 첨부 파일의 매크로와 동일하게 날짜별 파일의 ‘계통한계가격’ 시트 A5:B28을 읽습니다. 해당 날짜 파일이 연결한 폴더에 있어야 합니다. 폴더 연결은 이 창을 사용하는 동안 유지됩니다.</p><p>가중평균은 엑셀 또는 전력거래소 원본에 있는 값만 표시합니다. 미래 날짜의 전 시간대가 0으로 나오면 공개 여부 확인 전 계산을 보류하며, 개별 0원 시간대는 그대로 계산합니다.</p></details>
    </div>`;
    const $ = name => panel.querySelector('[data-smp-' + name + ']');
    const state = { data: null, request: null, sequence: 0, loadedDate: '', attempted: false, mode:'excel', folder:null, file:null };
    const visible = () => modal.classList.contains('is-open') && !panel.hidden;
    const params = () => Object.fromEntries([...panel.querySelectorAll('[data-smp-param]')].map(input => [input.dataset.smpParam, input.value]));
    function cancel() {
      state.sequence++;
      state.request?.abort(); state.request = null;
      panel.removeAttribute('aria-busy');
    }
    function resetData() {
      state.data = null; state.loadedDate = ''; state.attempted = false;
      $('source').href = source($('date').value);
      $('summary').innerHTML = '';
      $('chart').innerHTML = '';
      $('result').innerHTML = '';
      renderHours(null);
    }
    function renderHours(calculation) {
      const item = state.data?.item;
      const p = calculation?.parameters;
      $('hours').innerHTML = Array.from({ length: 24 }, (_, index) => {
        const price = item?.hourly[index];
        const valid = typeof price === 'number' && Number.isFinite(price);
        const difference = valid && p ? price - p.cost : null;
        const low = difference !== null && difference < 0;
        return `<tr${low ? ' class="smp-low"' : ''}><th scope="row">${M.clock(index * 60)}~${M.clock((index + 1) * 60)} <small>${String(index + 1).padStart(2,'0')}h</small></th><td>${valid ? format(price) : '—'}</td><td>${difference === null ? '—' : (difference > 0 ? '+' : '') + format(difference)}</td><td>${difference === null ? '판단 대기' : low ? '<span class="smp-low-label">원가 미만</span>' : '원가 이상'}</td></tr>`;
      }).join('');
    }
    function renderChart(calculation) {
      const item = state.data?.item;
      if (item?.state !== 'available') { $('chart').innerHTML = ''; return; }
      const cost = calculation?.parameters.cost;
      const low = Math.min(0, ...item.hourly), high = Math.max(1, ...item.hourly, cost ?? 0) * 1.12;
      const y = value => 155 - (value - low) / (high - low) * 130;
      const bars = item.hourly.map((price, index) => `<rect x="${48 + index * 36}" y="${Math.min(y(price), y(0)).toFixed(2)}" width="25" height="${Math.max(1, Math.abs(y(0) - y(price))).toFixed(2)}" rx="2" fill="${cost !== undefined && price < cost ? '#c07420' : '#477aaf'}"><title>${index + 1}h ${format(price)}원/kWh</title></rect>`).join('');
      $('chart').innerHTML = `<figure class="smp-chart"><figcaption>시간별 가격${cost !== undefined ? '<span>청색 SMP, 주황색 원가 미만, 점선 생산원가</span>' : ''}</figcaption><svg viewBox="0 0 940 195" role="img" aria-label="${escape($('date').value)} 24시간 SMP와 생산원가 비교"><line x1="42" x2="918" y1="${y(0)}" y2="${y(0)}" stroke="#c9d5e2"/>${bars}${cost === undefined ? '' : `<line x1="42" x2="918" y1="${y(cost)}" y2="${y(cost)}" stroke="#a84737" stroke-width="1.5" stroke-dasharray="6 4"/><text x="45" y="${Math.max(14,y(cost) - 7)}" fill="#8d4032">원가 ${format(cost)}</text>`}${[0,6,12,18,24].map(hour => `<text x="${42 + hour * 36}" y="180" text-anchor="middle" fill="#586d85">${String(hour).padStart(2,'0')}시</text>`).join('')}</svg></figure>`;
    }
    function render() {
      const item = state.data?.item;
      let p, calculation;
      try { p = M.parameters(params()); } catch (error) {
        $('result').innerHTML = `<p class="smp-message smp-error" role="alert">${escape(error.message)}</p>`;
      }
      if (p && item?.state === 'available') {
        try { calculation = M.calculate(item.hourly, p); } catch (error) {
          $('result').innerHTML = `<p class="smp-message smp-error" role="alert">${escape(error.message)}</p>`;
        }
      } else if (p) {
        $('result').innerHTML = `<p class="smp-message">${!item ? '검색을 누르면 시간별 SMP와 감발 검토 결과가 표시됩니다.' : item.state === 'unpublished' ? '선택일의 단가를 확인하지 못해 감발 계산을 보류합니다.' : '24시간 자료가 모두 확인되면 감발 계산을 할 수 있습니다.'}</p>`;
      }
      if (calculation) {
        const c = calculation;
        const selectedCount = c.blocks.filter(b => b.selected).length;
        $('result').innerHTML = `<section class="smp-verdict${selectedCount ? ' smp-verdict-positive' : ''}"><div><span>계산 결과</span><strong>${selectedCount ? '계산상 감발 유리' : '정상운전 유지'}</strong><p>원가 미만 ${c.belowCostHours}시간, 감발 검토 ${selectedCount}구간</p></div><div class="smp-savings"><span>정상운전 대비 예상 절감액</span><strong>${format(c.savings,0)}<small>원</small></strong><p>발전출력 ${format(c.parameters.fullOutput)} → ${format(c.reducedOutput)} MW</p></div></section>
          ${c.blocks.length ? `<section class="smp-plans"><h4>구간별 감발 검토</h4>${c.blocks.map(block => {
            const plan = block.selected || block.best;
            const chosen = Boolean(block.selected);
            const decision = chosen ? '감발 검토' : block.best?.savings > 0 ? '다른 구간과 시간 중복, 제외' : '정상운전 유지';
            return `<article class="smp-plan${chosen ? ' is-selected' : ''}"><header><strong>${M.clock(block.start)}~${M.clock(block.end)}</strong><span>${decision}</span></header>
              <p>원가 미만 ${(block.end-block.start)/60}시간, 최저 SMP ${format(block.minimum)}원/kWh</p>
              ${chosen ? `<dl class="smp-times"><div><dt>감발</dt><dd>${M.clock(plan.downStart)}~${M.clock(plan.downEnd)}</dd></div><div><dt>감발 부하 유지</dt><dd>${plan.upStart === plan.downEnd ? '유지 구간 없음' : M.clock(plan.downEnd)+'~'+M.clock(plan.upStart)}</dd></div><div><dt>증발</dt><dd>${M.clock(plan.upStart)}~${M.clock(plan.upEnd)}</dd></div></dl>` : ''}
              ${plan ? `<details><summary>${chosen ? '예상 절감액 '+format(plan.savings,0)+'원' : '단독 검토 절감액 '+format(plan.savings,0)+'원'} 계산 내역</summary><dl class="smp-breakdown"><div><dt>이론적 감발 절감액</dt><dd>${format(block.theoreticalSavings,0)}원</dd></div><div><dt>부하변동시간 손실</dt><dd>${format(plan.transitionLoss,0)}원</dd></div><div><dt>차감 후 절감액</dt><dd>${format(plan.savings,0)}원</dd></div></dl></details>` : '<p>설정한 소요시간으로 당일 감발·증발을 완료할 수 없습니다.</p>'}</article>`;
          }).join('')}</section>` : '<p class="smp-message">생산원가보다 낮은 시간대가 없습니다.</p>'}`;
      }
      if (state.data) {
        $('summary').innerHTML = [['최대 SMP',item.maximum],['최소 SMP',item.minimum],['가중평균 SMP',item.weightedAverage]].map(([label,value]) => `<div><span>${label}</span><strong>${format(value)}<small>원/kWh</small></strong></div>`).join('');
      }
      // Invalid parameters never leave the previous cost comparison or chart line visible.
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
          !(typeof item.weightedAverage === 'number' && Number.isFinite(item.weightedAverage) || payload.sourceKind === 'excel' && item.weightedAverage === null)))) {
        throw new Error('선택한 날짜의 24시간 SMP 응답을 확인하지 못했습니다.');
      }
    }
    async function load() {
      cancel(); resetData(); render();
      const date = $('date').value;
      panel.querySelectorAll('[data-smp-offset]').forEach(button => button.setAttribute('aria-pressed', String(date === M.shiftDate(today(), Number(button.dataset.smpOffset)))));
      if (!visible()) return;
      if (!M.validDate(date) || state.mode === 'web' && date > M.shiftDate(today(),31)) { $('status').textContent = '조회 날짜를 확인해 주세요. 전력거래소 조회는 미래 31일 이내까지 선택할 수 있습니다.'; return; }
      const sequence = state.sequence, request = new AbortController();
      state.request = request; state.attempted = true;
      panel.setAttribute('aria-busy','true');
      const mode = state.mode;
      $('status').textContent = `${date} ${mode === 'excel' ? 'SMP 엑셀을 불러오는 중…' : '육지 SMP 조회 중…'}`;
      let timedOut = false;
      const timer = root.setTimeout(() => { timedOut = true; request.abort(); }, 35000);
      try {
        let payload;
        if (mode === 'excel') {
          if (!state.folder && !state.file) throw new Error('폴더 연결 또는 파일 선택 후 검색을 눌러 주세요.');
          const file = state.folder ? await E.findFile(state.folder,date) : state.file;
          payload = await E.readFile(file,date,root);
        } else {
          const response = await root.fetch('/api/smp-hourly?date=' + encodeURIComponent(date), {
            method:'GET',headers:{Accept:'application/json'},credentials:'same-origin',cache:'no-store',signal:request.signal
          });
          payload = await response.json();
          if (!response.ok || payload?.ok !== true) throw new Error(payload?.message || 'SMP를 불러오지 못했습니다.');
        }
        validate(payload,date);
        if (request.signal.aborted) throw new DOMException('Search cancelled','AbortError');
        if (state.sequence !== sequence || $('date').value !== date || !visible()) return;
        state.data = payload; state.loadedDate = date; render();
        $('source').href = payload.sourceKind === 'epsis' ? 'https://epsis.kpx.or.kr/epsisnew/selectEkmaSmpShdChart.do?menuId=040202' : source(date);
        const time = new Date(payload.collectedAt);
        const timeLabel = Number.isFinite(time.getTime()) ? time.toLocaleString('ko-KR',{timeZone:'Asia/Seoul',hour12:false}) : '';
        $('status').textContent = `${date} ${mode === 'excel' ? payload.sourceFile+' ' : payload.sourceKind === 'epsis' ? 'EPSIS ' : ''}${payload.item.state === 'available' ? '24시간 불러오기 완료' : payload.message || '자료 확인 대기'}${timeLabel ? ' · 조회 '+timeLabel : ''}`;
      } catch (error) {
        if (state.sequence !== sequence || !visible()) return;
        resetData(); render();
        $('status').textContent = timedOut ? '검색 시간이 초과되었습니다. 다시 검색해 주세요.' : error.name === 'NotAllowedError' ? '폴더 읽기 권한이 없습니다. 폴더를 다시 연결해 주세요.' : error.message || 'SMP를 불러오지 못했습니다.';
      } finally {
        root.clearTimeout(timer);
        if (state.sequence === sequence) { state.request = null; panel.removeAttribute('aria-busy'); }
      }
    }
    function pendingSearch() {
      cancel();resetData();render();
      panel.querySelectorAll('[data-smp-offset]').forEach(button=>button.setAttribute('aria-pressed',String($('date').value===M.shiftDate(today(),Number(button.dataset.smpOffset)))));
      $('status').textContent = '선택한 날짜를 불러오려면 검색을 누르세요.';
    }
    async function connectFolder() {
      if (typeof root.showDirectoryPicker !== 'function') { $('file-input').click(); return; }
      try {
        const folder = await root.showDirectoryPicker({mode:'read'});
        pendingSearch();state.folder=folder;state.file=null;
        $('file-status').textContent = folder.name+' 연결됨';
        $('status').textContent = '폴더가 연결됐습니다. 날짜를 선택하고 검색을 누르세요.';
      } catch(error) {
        if(error.name!=='AbortError')$('status').textContent='폴더를 연결하지 못했습니다. 파일 선택을 이용해 주세요.';
      }
    }
    panel.addEventListener('click', event => {
      const button = event.target.closest('button');
      if (!button || !panel.contains(button)) return;
      if (button.hasAttribute('data-smp-mode')) {
        state.mode=button.dataset.smpMode;pendingSearch();
        $('date').max=state.mode==='web'?M.shiftDate(today(),31):'2099-12-31';
        $('file-tools').hidden=state.mode!=='excel';$('source').hidden=state.mode==='excel';
        panel.querySelectorAll('[data-smp-mode]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.smpMode===state.mode)));
      }
      else if (button.hasAttribute('data-smp-folder')) void connectFolder();
      else if (button.hasAttribute('data-smp-file')) $('file-input').click();
      else if (button.hasAttribute('data-smp-offset')) { $('date').value = M.shiftDate(today(),Number(button.dataset.smpOffset)); pendingSearch(); }
      else if (button.hasAttribute('data-smp-step')) { $('date').value = M.shiftDate($('date').value,Number(button.dataset.smpStep)); pendingSearch(); }
      else if (button.hasAttribute('data-smp-refresh')) void load();
      else if (button.hasAttribute('data-smp-reset')) {
        panel.querySelectorAll('[data-smp-param]').forEach(input => { input.value = M.DEFAULTS[input.dataset.smpParam]; }); render();
      }
    });
    $('date').addEventListener('change',pendingSearch);
    $('file-input').addEventListener('change',event=>{
      const file=event.target.files?.[0];if(!file)return;
      pendingSearch();state.file=file;state.folder=null;$('file-status').textContent=file.name+' 선택됨';
      $('status').textContent='파일을 선택했습니다. 날짜를 확인하고 검색을 누르세요.';event.target.value='';
    });
    panel.querySelectorAll('[data-smp-param]').forEach(input => input.addEventListener('input',render));
    controller = { selectView(view) {
      if (view !== 'smp-dispatch') {
        if (state.request) { cancel(); $('status').textContent = '조회를 중단했습니다. 조회 버튼으로 다시 불러올 수 있습니다.'; }
        return;
      }
      // Like the workbook macro, all file reads and web requests start only from Search.
    }};
    new MutationObserver(() => {
      if (!visible() && state.request) { cancel(); state.attempted = false; $('status').textContent = '조회를 중단했습니다. 조회 버튼으로 다시 불러올 수 있습니다.'; }
    }).observe(modal,{attributes:true,attributeFilter:['class']});
    render();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded',init,{once:true});
  else init();
})(typeof globalThis === 'object' ? globalThis : this);
