/* ARM_ROLL_COMPACT_V1 (2026-12-29)
 * 효율팀 > ARM ROLL · SCRAP BOX 현황을 한 화면으로.
 *
 * 하루 값과 교체 판단
 *  - 하루 값 = 그날 마지막 근무(N/S) 값. 일지를 나중에 고친 시각은 순서를 바꾸지 않는다.
 *  - N/S 일지에 "(다음 날 교체)"라고 적은 값은 새벽에 교체한 뒤의 값이라 다음 날 맨 앞으로 옮긴다.
 *  - 교체일은 PC·휴대폰과 같은 판단(GSArmRollBoxReplacement.findEvents)을 쓴다.
 *  - 이전 교체일을 찾으려고 조회 기간 앞 60일 일지도 함께 읽는다(/api/arm-roll-box-logs, BOX 줄만).
 *  - 2호기 SCRAP처럼 기록이 아직 없는 BOX도 카드는 늘 보인다.
 */
(function installArmRollCompact(root) {
  'use strict';

  const REQUEST_LEVEL = 50;
  const ALARM_LEVEL = 70;
  const AFTER_LEVEL = 20;
  const LOOKBACK_DAYS = 60;
  const MAX_API_DAYS = 500;
  const API_URL = '/api/arm-roll-box-logs';
  const SERIES = Object.freeze([
    { key: 'unit1-armRoll', unit: 1, role: 'BO1', target: 'armRoll', label: '1호기 ARM ROLL', short: '1호기 ARM', color: '#2f6fbf' },
    { key: 'unit1-scrap', unit: 1, role: 'BO1', target: 'scrap', label: '1호기 SCRAP', short: '1호기 SCRAP', color: '#8a55c4' },
    { key: 'unit2-armRoll', unit: 2, role: 'BO2', target: 'armRoll', label: '2호기 ARM ROLL', short: '2호기 ARM', color: '#13906a' },
    { key: 'unit2-scrap', unit: 2, role: 'BO2', target: 'scrap', label: '2호기 SCRAP', short: '2호기 SCRAP', color: '#c4558a' }
  ]);
  const LEVEL_NAME = {
    armRoll: '(?:arm\\s*[-_/]?\\s*roll|armroll)(?:\\s*box)?',
    scrap: '(?:scrap|scap)(?:\\s*[-_/]?\\s*box)?'
  };
  const WEEKDAY = ['일', '월', '화', '수', '목', '금', '토'];

  /* ---------- 날짜 ---------- */
  const toUtc = date => Date.parse(`${date}T00:00:00Z`);
  const addDays = (date, days) => new Date(toUtc(date) + days * 86400000).toISOString().slice(0, 10);
  const dayDiff = (from, to) => Math.round((toUtc(to) - toUtc(from)) / 86400000);
  const md = date => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
  const weekday = date => WEEKDAY[new Date(toUtc(date)).getUTCDay()];
  const isDate = value => /^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) && Number.isFinite(toUtc(value)) && addDays(value, 0) === value;

  /* ---------- 일지 글 (script.js와 같은 규칙) ---------- */
  const textOf = value => typeof value === 'string' ? value : value && typeof value === 'object' ? String(value.content || value.text || '') : '';
  function operationText(log) {
    const items = Array.isArray(log?.operationItems) ? log.operationItems : Array.isArray(log?.operationStatusItems) ? log.operationStatusItems : [];
    return [log?.operationStatus, log?.operationStatusContent, ...items.map(item => [item?.name, item?.content].filter(Boolean).join(' : '))]
      .map(textOf).filter(Boolean).join('\n');
  }
  function fullText(log) {
    const parts = [operationText(log)];
    for (const key of ['entries', 'tmEntries', 'handoverEntries', 'remarkEntries']) {
      for (const entry of Array.isArray(log?.[key]) ? log[key] : []) parts.push(textOf(entry));
    }
    parts.push(textOf(log?.note));
    return [...new Set(parts.filter(Boolean))].join('\n');
  }

  /* 레벨: 이름 뒤 24자 안의 마지막 "NN%" */
  function readLevel(text, target) {
    const source = String(text || '').replace(/\r\n?/g, '\n').trim();
    const pattern = new RegExp(`${LEVEL_NAME[target]}(?:\\s*(?:lv|level|레벨))?[^0-9%\\r\\n]{0,24}(\\d{1,3}(?:[.,]\\d+)?)\\s*%`, 'gi');
    const matches = [...source.matchAll(pattern)];
    for (let index = matches.length - 1; index >= 0; index -= 1) {
      const level = Number(String(matches[index][1]).replace(',', '.'));
      if (!Number.isFinite(level) || level < 0 || level > 100) continue;
      const position = matches[index].index || 0;
      const start = source.lastIndexOf('\n', position) + 1;
      const end = source.indexOf('\n', position);
      return { level: Math.round(level * 10) / 10, line: source.slice(start, end === -1 ? source.length : end).trim() };
    }
    return null;
  }

  function targetsOf(value) {
    const text = String(value || '').normalize('NFKC').toLowerCase();
    const targets = [];
    if (/(?:arm\s*[-_/]?\s*roll|armroll)(?:\s*box)?/i.test(text)) targets.push('armRoll');
    if (/(?:scrap|scap)(?:\s*[-_/]?\s*box)?/i.test(text)) targets.push('scrap');
    return targets;
  }
  const compactWords = value => String(value || '').normalize('NFKC').toLowerCase().replace(/[\u200B-\u200D\u2060\uFEFF]/g, '').replace(/[^a-z0-9가-힣]/g, '');
  function isConfirmedReplacement(value) {
    const text = compactWords(value);
    if (/교체(?:가|를)?(?:예정|필요|검토|계획|요청|협의|대기|준비중|진행중)/.test(text)) return false;
    return /교체(?:가|를)?(?:완료|함|하였음|했음|됨|되었음|실시(?!예정|요청|필요|계획|바람|할|여부|전|시)|완료됨)/.test(text);
  }
  const isRequest = value => !isConfirmedReplacement(value) && /(배차|교체(?:를)?(?:요청|예정))/.test(compactWords(value));

  /* 교체일 판단은 PC·휴대폰이 함께 쓰는 모듈을 쓴다 */
  function replacementModule() {
    const shared = root.GSArmRollBoxReplacement;
    if (shared && typeof shared.findEvents === 'function' && typeof shared.noteDate === 'function') return shared;
    throw new Error('교체일 판단 모듈(arm-roll-box-replacement-v1.js)을 불러오지 못했습니다.');
  }

  /* ---------- 일지 정리: 날짜·근무·보직마다 하나(신규 일지 우선, 같으면 나중 저장) ---------- */
  function pickLogs(logs) {
    const map = new Map();
    for (const log of Array.isArray(logs) ? logs : []) {
      const role = String(log?.role || '').trim().toUpperCase();
      const shift = /^N/i.test(String(log?.shift || '').trim()) ? 'NS' : 'DS';
      const date = String(log?.date || '').trim();
      if (!isDate(date) || (role !== 'BO1' && role !== 'BO2')) continue;
      const key = `${date}|${shift}|${role}`;
      const priority = log?.source === 'legacy' ? 1 : 2;
      const time = Date.parse(log?.updatedAt || log?.operationStatusUpdatedAt || log?.createdAt || '') || 0;
      const current = map.get(key);
      if (!current || priority > current.priority || (priority === current.priority && time >= current.time)) map.set(key, { log, role, shift, date, priority, time });
    }
    return [...map.values()].sort((first, second) => first.date.localeCompare(second.date) || first.shift.localeCompare(second.shift));
  }

  /* ---------- 분석 ---------- */
  function analyze(logs, { startDate, endDate }) {
    const shared = replacementModule();
    const picked = pickLogs(logs);
    const timeline = [];
    const textEvents = [];
    const requests = [];
    for (const item of picked) {
      const unit = item.role === 'BO2' ? 2 : 1;
      const operation = operationText(item.log);
      for (const series of SERIES.filter(entry => entry.role === item.role)) {
        const level = readLevel(operation, series.target);
        if (level) timeline.push({ seriesKey: series.key, date: item.date, shift: item.shift, level: level.level, sourceText: level.line, logId: String(item.log?.id || ''), author: String(item.log?.author || '') });
      }
      for (const sentence of fullText(item.log).split(/\n+|(?<=[.!?。])\s+/u).map(text => text.trim()).filter(Boolean)) {
        const targets = targetsOf(sentence);
        if (!targets.length) continue;
        const confirmed = isConfirmedReplacement(sentence);
        for (const target of targets) {
          const seriesKey = SERIES.find(entry => entry.unit === unit && entry.target === target).key;
          if (confirmed) textEvents.push({ target: seriesKey, baseTarget: target, unit, role: item.role, date: item.date, detectionType: 'confirmed', sourceText: sentence, logId: String(item.log?.id || ''), shift: item.shift, author: String(item.log?.author || '') });
          else if (isRequest(sentence)) requests.push({ seriesKey, date: item.date, shift: item.shift, line: sentence });
        }
      }
    }
    const allEvents = shared.findEvents({ timeline, textEvents, series: SERIES.map(({ key, target, unit, role }) => ({ key, target, unit, role })) });

    const dates = [];
    for (let date = startDate; date <= endDate; date = addDays(date, 1)) dates.push(date);
    const result = { startDate, endDate, dates, series: [] };

    for (const series of SERIES) {
      // 하루 값: N/S가 "(다음 날 교체)"로 적은 값은 다음 날 맨 앞으로
      const records = timeline.filter(record => record.seriesKey === series.key).map(record => {
        const written = record.shift === 'NS' ? shared.noteDate(record.sourceText, record.date, record.level) : '';
        const moved = Boolean(written) && written === addDays(record.date, 1);
        return { ...record, day: moved ? written : record.date, order: moved ? 0 : record.shift === 'NS' ? 2 : 1, moved };
      }).sort((first, second) => first.day.localeCompare(second.day) || first.order - second.order);
      const days = [];
      for (const record of records) {
        const last = days.at(-1);
        if (last && last.date === record.day) { last.records.push(record); last.value = record.level; }
        else days.push({ date: record.day, records: [record], value: record.level });
      }

      // 교체: 직전 값은 판단 모듈이 찾은 값, 직후 값은 교체일부터 이틀 안의 20% 이하 첫 값(없으면 비운 것으로 0)
      const events = allEvents.filter(event => event.target === series.key && event.date <= endDate).map(event => {
        const after = records.find(record => record.day >= event.date && dayDiff(event.date, record.day) <= 2 && record.level <= AFTER_LEVEL);
        const preLevel = event.preLevel === null || event.preLevel === undefined || !Number.isFinite(Number(event.preLevel)) ? null : Number(event.preLevel);
        // 일지 내용: 교체 즈음의 "교체 완료·실시" 문장 → 교체 직후 레벨 줄 → 판단 근거 순
        const said = textEvents.find(text => text.target === series.key && Math.abs(dayDiff(event.date, text.date)) <= 1);
        const source = said ? { text: said.sourceText, date: said.date, shift: said.shift }
          : after ? { text: after.sourceText, date: after.date, shift: after.shift }
            : { text: String(event.sourceText || ''), date: event.date, shift: event.shift };
        return {
          date: event.date,
          preLevel,
          postLevel: after ? after.level : 0,
          markDay: after ? after.day : event.date,
          note: String(source.text || ''),
          noteFrom: source.date ? `${md(source.date)} ${source.shift === 'NS' ? 'N/S' : 'D/S'}` : '',
          reason: event.detectionReason || 'text'
        };
      });
      events.forEach((event, index) => {
        const previous = events[index - 1];
        event.previousDate = previous?.date || '';
        event.usageDays = previous ? dayDiff(previous.date, event.date) : null;
        event.average = previous && event.preLevel !== null && event.usageDays > 0
          ? Math.round((event.preLevel - previous.postLevel) / event.usageDays * 10) / 10
          : null;
      });

      const upToEnd = days.filter(day => day.date <= endDate);
      const rows = new Map();
      upToEnd.forEach((day, index) => {
        if (day.date < startDate) return;
        const previous = upToEnd[index - 1];
        rows.set(day.date, {
          value: day.value,
          change: previous ? Math.round((day.value - previous.value) * 10) / 10 : null,
          gap: previous ? dayDiff(previous.date, day.date) : null,
          event: events.find(event => event.markDay === day.date) || null,
          shifts: day.records.map(record => `${record.moved ? `${md(record.date)} N/S` : record.shift === 'NS' ? 'N/S' : 'D/S'} ${record.level}%`).join(' · ')
        });
      });

      const lastDay = upToEnd.at(-1);
      if (!lastDay) {
        result.series.push({ ...series, empty: true, rows, events, current: null });
        continue;
      }
      const lastRecord = lastDay.records.at(-1);
      const lastEvent = [...events].reverse().find(event => event.date <= lastDay.date) || null;
      const since = lastEvent ? dayDiff(lastEvent.date, lastDay.date) : null;
      let rate = null;
      let rateBasis = '';
      if (lastEvent && since >= 3 && lastDay.value > lastEvent.postLevel) { rate = (lastDay.value - lastEvent.postLevel) / since; rateBasis = 'cycle'; }
      else if (lastEvent?.average > 0) { rate = lastEvent.average; rateBasis = 'previous'; }
      const level = lastDay.value;
      const state = level >= ALARM_LEVEL ? 'alarm' : level >= REQUEST_LEVEL ? 'request' : 'normal';
      const goal = level < REQUEST_LEVEL ? REQUEST_LEVEL : level < ALARM_LEVEL ? ALARM_LEVEL : null;
      const forecast = goal && rate > 0 ? { goal, date: addDays(lastDay.date, Math.ceil((goal - level) / rate)) } : null;
      const request = [...requests].reverse().find(item => item.seriesKey === series.key && item.date <= lastDay.date && (!lastEvent || item.date >= lastEvent.date)) || null;
      result.series.push({
        ...series, empty: false, rows, events,
        current: {
          level, state, date: lastDay.date, stale: lastDay.date < startDate,
          shift: lastRecord.moved ? 'NS' : lastRecord.shift, workDate: lastRecord.date,
          lastEvent, since, rate: rate === null ? null : Math.round(rate * 10) / 10, rateBasis, forecast, request
        }
      });
    }
    result.recordDates = dates.filter(date => result.series.some(series => series.rows.has(date)));
    return result;
  }

  /* ---------- 그리기 ---------- */
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  const number = value => Number(value).toLocaleString('ko-KR', { maximumFractionDigits: 1 });
  const pct = value => value === null || value === undefined ? '–' : `${number(value)}%`;
  const signed = value => Number(value) > 0 ? `+${value}` : `${value}`;
  const levelState = value => value >= ALARM_LEVEL ? 'alarm' : value >= REQUEST_LEVEL ? 'request' : 'normal';
  const STATE_LABEL = { normal: '정상', request: '요청', alarm: '경보', empty: '기록 없음' };

  function bar(level) {
    const width = level === null ? 0 : Math.max(0, Math.min(100, level));
    return `<div class="arc-bar"><span style="width:${width}%"></span><em style="left:${REQUEST_LEVEL}%"></em><em class="is-alarm" style="left:${ALARM_LEVEL}%"></em></div>`;
  }

  function card(series) {
    if (series.empty) {
      return `<article class="arc-card is-empty" style="--arc-color:${series.color}">
        <header><strong>${escapeHtml(series.label)}</strong><span class="arc-state is-empty">${STATE_LABEL.empty}</span></header>
        <div class="arc-level"><b>–</b><i>%</i>${bar(null)}</div>
        <p>${escapeHtml(series.role)} 운전현황에 ${series.target === 'scrap' ? 'Scrap Box' : 'Arm Roll Box'} 레벨을 적으면 표시됩니다.</p>
      </article>`;
    }
    const now = series.current;
    const facts = [];
    if (now.stale) facts.push(`${md(now.date)} 기록`);
    if (now.lastEvent) facts.push(`교체 ${md(now.lastEvent.date)} · ${now.since === 0 ? '당일' : `${now.since}일 경과`}`);
    else facts.push('교체 기록 없음');
    if (now.rate) facts.push(`${now.rateBasis === 'previous' ? '지난 주기 ' : ''}+${now.rate.toFixed(1)}%p/일`);
    const due = now.state === 'alarm' ? '<b class="arc-due is-alarm">교체 필요</b>'
      : now.forecast ? `<b class="arc-due is-${now.forecast.goal === ALARM_LEVEL ? 'alarm' : 'request'}">${now.forecast.goal}% 예상 ${md(now.forecast.date)}</b>` : '';
    const request = now.request ? `<span class="arc-request" title="${escapeHtml(now.request.line)}">${/요청|배차/.test(now.request.line) ? '요청' : '예정'} ${md(now.request.date)}</span>` : '';
    const title = `${md(now.workDate)} ${now.shift === 'NS' ? 'N/S' : 'D/S'} ${series.role} 업무일지`;
    return `<article class="arc-card is-${now.state}" style="--arc-color:${series.color}" title="${escapeHtml(title)}">
      <header><strong>${escapeHtml(series.label)}</strong>${request}<span class="arc-state is-${now.state}">${STATE_LABEL[now.state]}</span></header>
      <div class="arc-level"><b>${escapeHtml(number(now.level))}</b><i>%</i>${bar(now.level)}</div>
      <p>${facts.map(escapeHtml).join(' · ')}${due ? ` · ${due}` : ''}</p>
    </article>`;
  }

  function chart(model, width = 1000, height = 150) {
    const left = 12, right = 60, top = 8, bottom = 20;
    const dates = model.dates;
    const x = date => left + (dates.length < 2 ? 0 : dayDiff(dates[0], date) / (dates.length - 1) * (width - left - right));
    const y = level => top + (100 - level) / 100 * (height - top - bottom);
    const parts = [];
    for (const level of [0, 50, 70, 100]) {
      const cls = level === REQUEST_LEVEL ? 'is-request' : level === ALARM_LEVEL ? 'is-alarm' : '';
      parts.push(`<line class="arc-grid ${cls}" x1="${left}" x2="${width - right}" y1="${y(level)}" y2="${y(level)}"/>`);
      parts.push(`<text class="arc-axis ${cls}" x="${width - right + 6}" y="${y(level) + 4}">${level === REQUEST_LEVEL ? '50 요청' : level === ALARM_LEVEL ? '70 경보' : `${level}%`}</text>`);
    }
    const step = Math.max(1, Math.ceil(dates.length / 8));
    dates.forEach((date, index) => {
      const last = index === dates.length - 1;
      if ((index % step !== 0 && !last) || (!last && dates.length - 1 - index < step / 2)) return;
      parts.push(`<text class="arc-axis" x="${x(date)}" y="${height - 5}" text-anchor="${index === 0 ? 'start' : last ? 'end' : 'middle'}">${md(date)}</text>`);
    });
    for (const series of model.series) {
      for (const event of series.events.filter(item => item.markDay >= dates[0] && item.markDay <= dates.at(-1))) {
        const ex = x(event.markDay).toFixed(1);
        parts.push(`<line class="arc-event" x1="${ex}" x2="${ex}" y1="${top}" y2="${height - bottom}" style="stroke:${series.color}"/>`);
      }
      const points = [...series.rows.entries()];
      if (points.length > 1) parts.push(`<polyline class="arc-line" points="${points.map(([date, row]) => `${x(date).toFixed(1)},${y(row.value).toFixed(1)}`).join(' ')}" style="stroke:${series.color}"/>`);
      for (const [date, row] of points) parts.push(`<circle cx="${x(date).toFixed(1)}" cy="${y(row.value).toFixed(1)}" r="2.6" style="fill:${series.color}"><title>${escapeHtml(series.label)} ${md(date)} ${pct(row.value)}</title></circle>`);
    }
    return `<svg class="arc-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="BOX 레벨 추이">${parts.join('')}</svg>`;
  }

  function dailyTable(model) {
    if (!model.recordDates.length) return '<p class="arc-none">조회 기간에 BOX 레벨 기록이 없습니다.</p>';
    const head = model.series.map(series => `<th style="--arc-color:${series.color}">${escapeHtml(series.short)}</th>`).join('');
    const body = [...model.recordDates].reverse().map(date => {
      const cells = model.series.map(series => {
        const row = series.rows.get(date);
        if (!row) return '<td class="is-blank">–</td>';
        let note = '';
        if (row.event) note = `<span class="arc-chip">교체</span>${row.event.preLevel !== null ? `<small>직전 ${pct(row.event.preLevel)}</small>` : ''}`;
        else if (row.change === 0) note = '<small class="is-flat">–</small>';
        else if (row.change !== null) note = `<small>${signed(row.change)}${row.gap > 1 ? ` (${row.gap}일)` : ''}</small>`;
        return `<td class="is-${levelState(row.value)}" title="${escapeHtml(row.shifts)}"><b>${pct(row.value)}</b>${note}</td>`;
      }).join('');
      return `<tr><th scope="row">${md(date)} <span>${weekday(date)}</span></th>${cells}</tr>`;
    }).join('');
    return `<table class="arc-table arc-daily"><thead><tr><th>일자</th>${head}</tr></thead><tbody>${body}</tbody></table>`;
  }

  function historyTable(model) {
    const rows = model.series.flatMap(series => series.events.filter(event => event.date >= model.startDate && event.date <= model.endDate).map(event => ({ series, event })))
      .sort((first, second) => second.event.date.localeCompare(first.event.date) || first.series.key.localeCompare(second.series.key));
    if (!rows.length) return '<p class="arc-none">조회 기간에 교체 기록이 없습니다.</p>';
    const body = rows.map(({ series, event }) => `<tr>
      <th scope="row" style="--arc-color:${series.color}"><i></i>${escapeHtml(series.short)}</th>
      <td><b>${md(event.date)}</b> <span>${weekday(event.date)}</span></td>
      <td>${event.usageDays !== null ? `<b>${event.usageDays}일</b> <span>${md(event.previousDate)}부터</span>` : '<span>-</span>'}</td>
      <td class="is-${event.preLevel === null ? 'blank' : levelState(event.preLevel)}"><b>${pct(event.preLevel)}</b></td>
      <td>${event.average !== null ? `<b>${signed(event.average.toFixed(1))}</b><span>%p/일</span>` : '<span>-</span>'}</td>
      <td class="arc-note" title="${escapeHtml(`${event.noteFrom} ${series.role} · ${event.note}`)}">${escapeHtml(event.note)}</td>
    </tr>`).join('');
    return `<table class="arc-table arc-history"><thead><tr><th>BOX</th><th>교체일</th><th>사용 기간</th><th>교체 직전</th><th>일평균</th><th>일지 내용</th></tr></thead><tbody>${body}</tbody></table>`;
  }

  function render(container, model) {
    container.innerHTML = `
      <div class="arc-cards">${model.series.map(card).join('')}</div>
      <section class="arc-panel arc-trend">
        <header><h4>레벨 추이</h4><div class="arc-legend">${model.series.map(series => `<span class="${series.rows.size ? '' : 'is-off'}" style="--arc-color:${series.color}">${escapeHtml(series.short)}</span>`).join('')}<span class="is-event">교체</span></div></header>
        <div class="arc-chart-box"></div>
      </section>
      <div class="arc-split">
        <section class="arc-panel"><header><h4>날짜별 레벨</h4><small>하루 값 = N/S · 전날 대비</small></header><div class="arc-scroll">${dailyTable(model)}</div></section>
        <section class="arc-panel"><header><h4>교체 이력</h4><small>이전 교체일은 조회 기간 앞 일지까지 확인</small></header><div class="arc-scroll">${historyTable(model)}</div></section>
      </div>`;
    drawChart(container, model);
  }

  /* 차트는 실제 폭으로 그려 글자가 늘어나지 않게 하고, 폭이 바뀌면 다시 그린다 */
  function drawChart(container, model) {
    const box = container.querySelector('.arc-chart-box');
    if (!box) return;
    const width = Math.max(320, Math.floor(box.clientWidth || 1000));
    box.dataset.width = String(width);
    box.innerHTML = chart(model, width);
    container.arcModel = model;
    if (!container.arcResize && typeof ResizeObserver === 'function') {
      container.arcResize = new ResizeObserver(() => {
        const current = container.querySelector('.arc-chart-box');
        if (current && container.arcModel && current.clientWidth > 0 && Math.abs(current.clientWidth - Number(current.dataset.width || 0)) > 24) drawChart(container, container.arcModel);
      });
      container.arcResize.observe(container);
    }
  }

  /* ---------- 불러오기 ---------- */
  async function fetchLogs(from, to) {
    const headers = typeof root.getShiftLogAuthHeaders === 'function' ? root.getShiftLogAuthHeaders({ Accept: 'application/json' }) : { Accept: 'application/json' };
    const response = await fetch(`${API_URL}?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, { headers, cache: 'no-store' });
    let result = {};
    try { result = await response.json(); } catch { result = {}; }
    if (!response.ok || result.ok === false) throw new Error(result.message || `ARM ROLL BOX 일지 조회 실패 (HTTP ${response.status})`);
    return Array.isArray(result.logs) ? result.logs : [];
  }

  let loadSeq = 0;
  async function load(container) {
    const start = document.getElementById('armRollBoxStartDate')?.value;
    const end = document.getElementById('armRollBoxEndDate')?.value;
    if (!isDate(start) || !isDate(end) || start > end) return;
    const span = dayDiff(start, end) + 1;
    if (span > MAX_API_DAYS) {
      container.innerHTML = `<p class="arc-none">한 번에 ${MAX_API_DAYS}일까지 조회할 수 있습니다.</p>`;
      return;
    }
    const seq = ++loadSeq;
    container.classList.add('is-loading');
    if (!container.firstElementChild) container.innerHTML = '<p class="arc-none">업무일지를 불러오는 중입니다.</p>';
    try {
      const lookback = Math.max(0, Math.min(LOOKBACK_DAYS, MAX_API_DAYS - span));
      const logs = await fetchLogs(addDays(start, -lookback), end);
      if (seq !== loadSeq) return;
      render(container, analyze(logs, { startDate: start, endDate: end }));
    } catch (error) {
      if (seq !== loadSeq) return;
      console.error('ARM ROLL BOX 화면 오류:', error);
      container.innerHTML = `<p class="arc-none is-error">${escapeHtml(error?.message || 'ARM ROLL BOX 일지를 불러오지 못했습니다.')}</p>`;
    } finally {
      if (seq === loadSeq) container.classList.remove('is-loading');
    }
  }

  function mount() {
    const view = document.getElementById('efficiencyArmRollView');
    if (!view || view.dataset.arcMounted === '1') return;
    view.dataset.arcMounted = '1';
    view.classList.add('arc-active');
    const container = document.createElement('div');
    container.className = 'arc-root';
    container.setAttribute('aria-live', 'polite');
    (view.querySelector('.arm-roll-box-query-card') || view.querySelector('#armRollBoxDashboard') || view).after(container);
    const later = () => setTimeout(() => load(container), 60);
    let wasHidden = view.hidden;
    new MutationObserver(() => {
      if (wasHidden && !view.hidden) later();
      wasHidden = view.hidden;
    }).observe(view, { attributes: true, attributeFilter: ['hidden'] });
    view.addEventListener('click', event => {
      if (event.target.closest('#refreshArmRollBoxButton, #syncArmRollBoxFromShiftLogsButton, [data-arm-roll-box-range-days]')) later();
    });
    view.querySelector('#armRollBoxSearchForm')?.addEventListener('submit', later);
    if (!view.hidden) later();
  }

  const api = Object.freeze({ version: '20261229-v1', analyze, render, mount, SERIES, _test: { readLevel, isConfirmedReplacement, isRequest, targetsOf, pickLogs, addDays } });
  root.GSArmRollCompactV1 = api;
  if (typeof document !== 'undefined' && typeof document.getElementById === 'function') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, { once: true });
    else mount();
  }
})(typeof window !== 'undefined' ? window : globalThis);
