(function () {
  'use strict';

  var programNode = document.getElementById('program-data');
  if (!programNode) return;

  var PROGRAM = JSON.parse(programNode.textContent);
  var SESSION_DATES = [
    '2026-09-04',
    '2026-09-05',
    '2026-09-05',
    '2026-09-06',
    '2026-09-06',
    '2026-09-07',
    '2026-09-07'
  ];
  var STATUS_KEY = 'campori-stage-status-v1';
  var MODE_KEY = 'campori-stage-mode-v1';
  var STATUS_LABELS = {
    pending: 'Não iniciado',
    ready: 'Pronto',
    live: 'Em execução',
    done: 'Concluído'
  };
  var ACTION_LABELS = {
    pending: 'Marcar pronto',
    ready: 'Entrar no ar',
    live: 'Concluir',
    done: 'Reabrir item'
  };
  var NEXT_STATUS = {
    pending: 'ready',
    ready: 'live',
    live: 'done',
    done: 'pending'
  };

  var tabsEl = document.getElementById('day-tabs');
  var panelEl = document.getElementById('day-panel');
  var daySelect = document.getElementById('ops-day');
  var windowEl = document.getElementById('ops-window');
  var summaryEl = document.getElementById('ops-summary');
  var contextEl = document.getElementById('ops-event-context');
  var simulateEl = document.getElementById('ops-simulate');
  var timeEl = document.getElementById('ops-time');
  var timeFieldEl = document.getElementById('ops-time-field');
  var searchEl = document.getElementById('program-search');
  var filterEl = document.getElementById('program-filter');
  var countEl = document.getElementById('program-count');
  var nowButton = document.getElementById('program-now');
  var modeButton = document.getElementById('ops-mode-toggle');
  var clockEl = document.getElementById('ops-clock');
  var connectionEl = document.getElementById('ops-connection');
  var reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var state = loadJson(STATUS_KEY, {});
  var selectedSession = getDefaultSession(new Date());
  var lastMinuteKey = '';

  var announcer = document.createElement('div');
  announcer.className = 'sr-only';
  announcer.setAttribute('aria-live', 'polite');
  announcer.setAttribute('aria-atomic', 'true');
  document.body.appendChild(announcer);

  function loadJson(key, fallback) {
    try {
      var value = window.localStorage.getItem(key);
      return value ? JSON.parse(value) : fallback;
    } catch (error) {
      return fallback;
    }
  }

  function saveJson(key, value) {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
    } catch (error) {
      /* O site continua funcional mesmo quando o navegador bloqueia o armazenamento. */
    }
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function normalize(value) {
    return String(value || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
  }

  function pad(value) {
    return String(value).padStart(2, '0');
  }

  function dateKey(date) {
    return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
  }

  function timeToMinutes(value) {
    var match = /^(\d{1,2}):(\d{2})$/.exec(value || '');
    return match ? Number(match[1]) * 60 + Number(match[2]) : null;
  }

  function getDefaultSession(date) {
    var key = dateKey(date);
    var minutes = date.getHours() * 60 + date.getMinutes();
    if (key < SESSION_DATES[0]) return 0;
    if (key > SESSION_DATES[SESSION_DATES.length - 1]) return PROGRAM.length - 1;
    if (key === '2026-09-04') return 0;
    if (key === '2026-09-05') return minutes < 15 * 60 ? 1 : 2;
    if (key === '2026-09-06') return minutes < 15 * 60 ? 3 : 4;
    return minutes < 12 * 60 ? 5 : 6;
  }

  function getRecord(id) {
    var record = state[id] || {};
    return {
      status: STATUS_LABELS[record.status] ? record.status : 'pending',
      risk: Boolean(record.risk)
    };
  }

  function setRecord(id, patch) {
    var current = getRecord(id);
    state[id] = {
      status: patch.status || current.status,
      risk: typeof patch.risk === 'boolean' ? patch.risk : current.risk
    };
    if (state[id].status === 'pending' && !state[id].risk) delete state[id];
    saveJson(STATUS_KEY, state);
  }

  function itemId(sessionIndex, blockIndex) {
    return sessionIndex + '-' + blockIndex;
  }

  function getTimedGroups(sessionIndex) {
    var groups = [];
    PROGRAM[sessionIndex].blocks.forEach(function (block, blockIndex) {
      var minutes = timeToMinutes(block.t);
      if (minutes == null) return;
      var last = groups[groups.length - 1];
      var entry = {
        id: itemId(sessionIndex, blockIndex),
        blockIndex: blockIndex,
        t: block.t,
        minutes: minutes,
        block: block
      };
      if (last && last.minutes === minutes) {
        last.items.push(entry);
      } else {
        groups.push({ minutes: minutes, t: block.t, items: [entry] });
      }
    });
    return groups;
  }

  function getSessionMoment(sessionIndex) {
    var now = new Date();
    if (simulateEl.checked) {
      return {
        phase: 'active',
        minutes: timeToMinutes(timeEl.value) == null ? 0 : timeToMinutes(timeEl.value),
        simulated: true,
        now: now
      };
    }
    var today = dateKey(now);
    var sessionDate = SESSION_DATES[sessionIndex];
    return {
      phase: today < sessionDate ? 'before' : today > sessionDate ? 'after' : 'active',
      minutes: now.getHours() * 60 + now.getMinutes(),
      simulated: false,
      now: now
    };
  }

  function getWindow(sessionIndex) {
    var groups = getTimedGroups(sessionIndex);
    var moment = getSessionMoment(sessionIndex);
    if (!groups.length) return { current: null, next: null, after: null, moment: moment };
    if (moment.phase === 'before') {
      return { current: null, next: groups[0], after: groups[1] || null, moment: moment };
    }
    if (moment.phase === 'after') {
      return { current: null, next: null, after: null, moment: moment };
    }

    var previousIndex = -1;
    var nextIndex = groups.findIndex(function (group) { return group.minutes > moment.minutes; });
    groups.forEach(function (group, index) {
      if (group.minutes <= moment.minutes) previousIndex = index;
    });

    var current = null;
    if (previousIndex >= 0) {
      var candidate = groups[previousIndex];
      var statedDuration = Math.max.apply(null, candidate.items.map(function (entry) {
        return Number(entry.block.dur) || 0;
      }));
      var followingStart = groups[previousIndex + 1] ? groups[previousIndex + 1].minutes : null;
      var end = statedDuration ? candidate.minutes + statedDuration : followingStart;
      if (end == null) end = candidate.minutes + 60;
      if (moment.minutes < end) current = candidate;
    }

    var next = nextIndex >= 0 ? groups[nextIndex] : null;
    var after = nextIndex >= 0 ? groups[nextIndex + 1] || null : null;
    return { current: current, next: next, after: after, moment: moment };
  }

  function aggregateGroup(group) {
    if (!group) return { status: 'pending', risk: false };
    var records = group.items.map(function (entry) { return getRecord(entry.id); });
    var status = 'pending';
    if (records.some(function (record) { return record.status === 'live'; })) status = 'live';
    else if (records.length && records.every(function (record) { return record.status === 'done'; })) status = 'done';
    else if (records.some(function (record) { return record.status === 'ready'; })) status = 'ready';
    return {
      status: status,
      risk: records.some(function (record) { return record.risk; })
    };
  }

  function statusText(record) {
    return record.risk ? 'Em risco · ' + STATUS_LABELS[record.status] : STATUS_LABELS[record.status];
  }

  function statusClass(record) {
    return record.risk ? 'risk' : record.status;
  }

  function renderOpsCard(group, label, current, emptyTitle, emptyText) {
    if (!group) {
      return '<article class="ops-card ops-empty">' +
        '<div class="ops-card-label">' + escapeHtml(label) + '</div>' +
        '<strong>' + escapeHtml(emptyTitle) + '</strong>' +
        '<p>' + escapeHtml(emptyText) + '</p>' +
      '</article>';
    }

    var blocks = group.items.map(function (entry) { return entry.block; });
    var titles = blocks.map(function (block) { return block.title; });
    var details = blocks.map(function (block) { return block.detail; }).filter(Boolean);
    var people = blocks.map(function (block) { return block.who; }).filter(Boolean);
    var uniquePeople = people.filter(function (person, index) { return people.indexOf(person) === index; });
    var durations = blocks.map(function (block) { return Number(block.dur) || 0; }).filter(Boolean);
    var record = aggregateGroup(group);
    var chips = [];
    if (uniquePeople.length) chips.push('<span class="ops-chip">' + escapeHtml(uniquePeople.join(' · ')) + '</span>');
    if (durations.length) chips.push('<span class="ops-chip">' + Math.max.apply(null, durations) + ' min</span>');
    if (group.items.length > 1) chips.push('<span class="ops-chip state-risk">⚠ ' + group.items.length + ' itens simultâneos</span>');
    chips.push('<span class="ops-chip state-' + statusClass(record) + '">' + escapeHtml(statusText(record)) + '</span>');

    return '<article class="ops-card' + (current ? ' is-current' : '') + '">' +
      '<div class="ops-card-label"><span class="' + (current ? 'ops-live-dot' : '') + '">' + escapeHtml(label) + '</span><span>' + escapeHtml(PROGRAM[selectedSession].tab) + '</span></div>' +
      '<div class="ops-card-time">' + escapeHtml(group.t) + '</div>' +
      '<h3>' + escapeHtml(titles.join(' + ')) + '</h3>' +
      (details.length ? '<p class="ops-card-detail">' + escapeHtml(details.join(' · ')) + '</p>' : '') +
      '<div class="ops-card-meta">' + chips.join('') + '</div>' +
      '<button class="ops-card-link" type="button" data-jump-event="' + group.items[0].id + '">Ver no programa <span aria-hidden="true">→</span></button>' +
    '</article>';
  }

  function renderContext(moment) {
    if (moment.simulated) {
      contextEl.textContent = 'Modo ensaio · ' + PROGRAM[selectedSession].sub + ' às ' + timeEl.value + '. As marcações continuam sendo salvas neste aparelho.';
      return;
    }
    var today = new Date(moment.now.getFullYear(), moment.now.getMonth(), moment.now.getDate());
    var start = new Date(2026, 8, 4);
    var end = new Date(2026, 8, 7, 23, 59, 59);
    if (moment.now < start) {
      var days = Math.ceil((start.getTime() - today.getTime()) / 86400000);
      contextEl.textContent = 'Faltam ' + days + ' dia' + (days === 1 ? '' : 's') + ' para o Campori. Use “Simular horário” nos ensaios.';
    } else if (moment.now > end) {
      contextEl.textContent = 'O período oficial do evento foi encerrado. A programação segue disponível para consulta.';
    } else {
      contextEl.textContent = PROGRAM[selectedSession].sub + ' · acompanhamento pelo horário real deste aparelho.';
    }
  }

  function renderConsole() {
    var view = getWindow(selectedSession);
    var currentEmptyTitle = view.moment.phase === 'after' ? 'Sessão encerrada' : view.moment.phase === 'before' ? 'Programação ainda não iniciada' : 'Intervalo operacional';
    var currentEmptyText = view.moment.phase === 'after' ? 'Todos os horários desta sessão já passaram.' : view.moment.phase === 'before' ? 'O primeiro item aparece ao lado como próximo.' : 'Nenhum item com duração informada está em execução agora.';
    var nextEmptyTitle = view.moment.phase === 'after' ? 'Sem próximos itens' : 'Fim da sessão';
    var nextEmptyText = view.moment.phase === 'after' ? 'Selecione outra sessão ou use o modo de ensaio.' : 'Não há outro horário informado nesta sessão.';

    windowEl.innerHTML =
      renderOpsCard(view.current, 'Agora', true, currentEmptyTitle, currentEmptyText) +
      renderOpsCard(view.next, 'Próximo', false, nextEmptyTitle, nextEmptyText) +
      renderOpsCard(view.after, 'Depois', false, 'Sem item posterior', 'Este é o fim da sequência com horário informado.');
    renderContext(view.moment);
    renderSummary();
  }

  function renderSummary() {
    var counts = { ready: 0, live: 0, done: 0, risk: 0 };
    PROGRAM.forEach(function (day, sessionIndex) {
      day.blocks.forEach(function (block, blockIndex) {
        var record = getRecord(itemId(sessionIndex, blockIndex));
        if (record.status !== 'pending') counts[record.status] += 1;
        if (record.risk) counts.risk += 1;
      });
    });
    summaryEl.innerHTML =
      '<span class="summary-chip state-ready">' + counts.ready + ' prontos</span>' +
      '<span class="summary-chip state-live">' + counts.live + ' em execução</span>' +
      '<span class="summary-chip state-done">' + counts.done + ' concluídos</span>' +
      '<span class="summary-chip state-risk">' + counts.risk + ' em risco</span>';
  }

  function clockIcon() {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/></svg>';
  }

  function personIcon() {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="8" r="3.2"/><path d="M5 21c0-3.6 3.1-6 7-6s7 2.4 7 6"/></svg>';
  }

  function currentIdsForSession(sessionIndex) {
    if (sessionIndex !== selectedSession) return [];
    var group = getWindow(sessionIndex).current;
    return group ? group.items.map(function (entry) { return entry.id; }) : [];
  }

  function matchesFilter(record, filter) {
    if (filter === 'all') return true;
    if (filter === 'open') return record.status !== 'done';
    if (filter === 'risk') return record.risk;
    return record.status === filter;
  }

  function renderProgram() {
    var day = PROGRAM[selectedSession];
    var query = normalize(searchEl.value);
    var filter = filterEl.value;
    var currentIds = currentIdsForSession(selectedSession);
    var visible = [];
    var completed = 0;

    day.blocks.forEach(function (block, blockIndex) {
      var id = itemId(selectedSession, blockIndex);
      var record = getRecord(id);
      if (record.status === 'done') completed += 1;
      var haystack = normalize([block.t, block.title, block.detail, block.who].filter(Boolean).join(' '));
      if ((!query || haystack.indexOf(query) >= 0) && matchesFilter(record, filter)) {
        visible.push({ block: block, blockIndex: blockIndex, id: id, record: record });
      }
    });

    var percent = day.blocks.length ? Math.round((completed / day.blocks.length) * 100) : 0;
    var html = '<div class="day-panel-head"><div><h3>' + escapeHtml(day.title) + '</h3>' +
      '<span class="day-session-progress" style="--session-progress:' + percent + '%"><i></i></span></div>' +
      '<span>' + escapeHtml(day.sub) + ' · ' + completed + '/' + day.blocks.length + ' concluídos</span></div>';

    if (!visible.length) {
      html += '<div class="program-empty">Nenhum item corresponde à busca ou ao filtro selecionado.</div>';
    } else {
      html += '<div class="timeline">';
      visible.forEach(function (entry) {
        var block = entry.block;
        var tier = block.tier || 'normal';
        var stateClass = entry.record.risk ? 'risk' : entry.record.status;
        var itemClasses = ['t-item', tier, 'is-' + stateClass];
        if (currentIds.indexOf(entry.id) >= 0) itemClasses.push('is-now');
        var meta = [];
        if (block.who) meta.push('<span>' + personIcon() + escapeHtml(block.who) + '</span>');
        if (block.dur) meta.push('<span>' + clockIcon() + escapeHtml(block.dur) + ' min</span>');

        html += '<article class="' + itemClasses.join(' ') + '" data-event-id="' + entry.id + '">' +
          '<div class="t-time">' + escapeHtml(block.t || '—') + '</div>' +
          '<div class="t-dot-col"><div class="t-dot"></div></div>' +
          '<div class="t-body"><div class="t-copy">' +
            '<div class="t-title">' + escapeHtml(block.title) + '</div>' +
            (block.detail ? '<div class="t-detail">' + escapeHtml(block.detail) + '</div>' : '') +
            (meta.length ? '<div class="t-meta">' + meta.join('') + '</div>' : '') +
          '</div><div class="t-state">' +
            '<button class="state-action" type="button" data-action="advance" data-event-id="' + entry.id + '">' + ACTION_LABELS[entry.record.status] + '</button>' +
            '<button class="risk-toggle" type="button" data-action="risk" data-event-id="' + entry.id + '" aria-pressed="' + entry.record.risk + '" aria-label="' + (entry.record.risk ? 'Remover risco de ' : 'Marcar risco em ') + escapeHtml(block.title) + '">⚑</button>' +
            '<span class="state-badge state-' + stateClass + '">' + escapeHtml(statusText(entry.record)) + '</span>' +
          '</div></div>' +
        '</article>';
      });
      html += '</div>';
    }

    panelEl.innerHTML = html;
    panelEl.setAttribute('role', 'tabpanel');
    panelEl.setAttribute('aria-labelledby', 'day-tab-' + selectedSession);
    countEl.textContent = visible.length + ' de ' + day.blocks.length + ' itens';
  }

  function renderTabs() {
    tabsEl.innerHTML = '';
    daySelect.innerHTML = '';
    PROGRAM.forEach(function (day, index) {
      var button = document.createElement('button');
      button.className = 'day-tab' + (index === selectedSession ? ' active' : '');
      button.id = 'day-tab-' + index;
      button.type = 'button';
      button.setAttribute('role', 'tab');
      button.setAttribute('aria-selected', index === selectedSession ? 'true' : 'false');
      button.setAttribute('aria-controls', 'day-panel');
      button.tabIndex = index === selectedSession ? 0 : -1;
      button.textContent = day.tab;
      button.addEventListener('click', function () { selectSession(index); });
      tabsEl.appendChild(button);

      var option = document.createElement('option');
      option.value = String(index);
      option.textContent = day.tab + ' — ' + day.sub;
      option.selected = index === selectedSession;
      daySelect.appendChild(option);
    });
  }

  function selectSession(index, options) {
    selectedSession = Math.max(0, Math.min(PROGRAM.length - 1, Number(index) || 0));
    renderTabs();
    renderProgram();
    renderConsole();
    if (options && options.scroll) {
      document.getElementById('programacao').scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' });
    }
  }

  function announce(text) {
    announcer.textContent = '';
    window.setTimeout(function () { announcer.textContent = text; }, 30);
  }

  function jumpToItem(id) {
    var parts = id.split('-');
    selectSession(Number(parts[0]));
    window.setTimeout(function () {
      var item = panelEl.querySelector('[data-event-id="' + id + '"]');
      if (!item) return;
      item.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'center' });
      item.classList.add('is-flashed');
      window.setTimeout(function () { item.classList.remove('is-flashed'); }, 1200);
    }, 30);
  }

  function updateClock() {
    var now = new Date();
    var value = pad(now.getHours()) + ':' + pad(now.getMinutes()) + ':' + pad(now.getSeconds());
    clockEl.textContent = value;
    clockEl.dateTime = now.toISOString();
    var minuteKey = dateKey(now) + '-' + pad(now.getHours()) + ':' + pad(now.getMinutes());
    if (minuteKey !== lastMinuteKey && !simulateEl.checked) {
      lastMinuteKey = minuteKey;
      renderProgram();
      renderConsole();
    }
  }

  function updateConnection() {
    var online = navigator.onLine;
    connectionEl.classList.toggle('is-offline', !online);
    connectionEl.querySelector('span').textContent = online ? 'Online' : 'Offline';
    connectionEl.title = online ? 'Conexão disponível' : 'Sem conexão. A programação e as marcações locais continuam disponíveis.';
  }

  function applyMode(enabled, scroll) {
    document.body.classList.toggle('ops-mode', enabled);
    modeButton.setAttribute('aria-pressed', enabled ? 'true' : 'false');
    modeButton.lastChild.nodeValue = enabled ? ' Sair da operação' : ' Modo operação';
    try { window.localStorage.setItem(MODE_KEY, enabled ? '1' : '0'); } catch (error) {}
    if (scroll) {
      window.requestAnimationFrame(function () {
        document.getElementById('central-palco').scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' });
      });
    }
  }

  panelEl.addEventListener('click', function (event) {
    var button = event.target.closest('button[data-action]');
    if (!button) return;
    var id = button.getAttribute('data-event-id');
    var record = getRecord(id);
    if (button.dataset.action === 'advance') {
      var next = NEXT_STATUS[record.status];
      setRecord(id, { status: next });
      announce('Item atualizado para ' + STATUS_LABELS[next] + '.');
    } else {
      setRecord(id, { risk: !record.risk });
      announce(record.risk ? 'Risco removido.' : 'Item marcado como em risco.');
    }
    renderProgram();
    renderConsole();
  });

  windowEl.addEventListener('click', function (event) {
    var button = event.target.closest('[data-jump-event]');
    if (button) jumpToItem(button.getAttribute('data-jump-event'));
  });

  daySelect.addEventListener('change', function () { selectSession(Number(daySelect.value)); });
  searchEl.addEventListener('input', renderProgram);
  filterEl.addEventListener('change', renderProgram);
  simulateEl.addEventListener('change', function () {
    timeFieldEl.hidden = !simulateEl.checked;
    renderProgram();
    renderConsole();
  });
  timeEl.addEventListener('input', function () {
    renderProgram();
    renderConsole();
  });
  nowButton.addEventListener('click', function () {
    var index = getDefaultSession(new Date());
    selectSession(index);
    var current = getWindow(index).current;
    if (current) jumpToItem(current.items[0].id);
    else document.getElementById('central-palco').scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' });
  });
  modeButton.addEventListener('click', function () {
    applyMode(!document.body.classList.contains('ops-mode'), true);
  });
  tabsEl.addEventListener('keydown', function (event) {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    event.preventDefault();
    var delta = event.key === 'ArrowRight' ? 1 : -1;
    var next = (selectedSession + delta + PROGRAM.length) % PROGRAM.length;
    selectSession(next);
    document.getElementById('day-tab-' + next).focus();
  });
  window.addEventListener('online', updateConnection);
  window.addEventListener('offline', updateConnection);

  var initialMode = false;
  try { initialMode = window.localStorage.getItem(MODE_KEY) === '1'; } catch (error) {}
  applyMode(initialMode, false);
  renderTabs();
  renderProgram();
  renderConsole();
  updateConnection();
  updateClock();
  window.setInterval(updateClock, 1000);

  window.CamporiOps = {
    selectSession: selectSession,
    getState: function () { return JSON.parse(JSON.stringify(state)); },
    refresh: function () { renderProgram(); renderConsole(); }
  };
})();
