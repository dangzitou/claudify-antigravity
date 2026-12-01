// home-dashboard.js — Home Greeting Alignment & 480px Token Usage Dashboard
// Pitfall #5: reads composer.rect (never calls composer.getBoundingClientRect).
// Pitfall #7: toggles .ag-home-dashboard--scrollable ONLY after making visible and checking scrollHeight > maxH + 2;
//             measures tip.offsetWidth after showing tip, then clamps X inside [tipW/2, wrapW - tipW/2].
// Pitfall #12: chains window.__ag_on_token_analytics by reqId prefix and restores on cleanup.

function createHomeDashboard(registry, initialData) {
  const REQ_PREFIX = 'ag_claude_skin_';
  const BOOKS_FALLBACK = {
    en: 'Your tokens equal 0.00× The Time Machine',
    zh: '你的 Token 用量相当于 0.00 本《时间机器》',
  };

  function emptyAnalytics() {
    const emptyPeriod = {
      sessions: 0,
      messages: 0,
      totalTokens: 0,
      inputTokens: 0,
      cacheReadTokens: 0,
      outputTokens: 0,
      activeDays: 0,
      peakHour: null,
      peakHourLabel: '—',
      topModel: '—',
      models: [],
      bookEn: { text: BOOKS_FALLBACK.en },
      bookZh: { text: BOOKS_FALLBACK.zh },
    };
    const heatmap = [];
    for (let col = 0; col < 26; col++) {
      for (let row = 0; row < 7; row++) {
        heatmap.push({ date: '—', col, row, tokens: 0, level: 0 });
      }
    }
    return {
      periods: { all: emptyPeriod, '30d': emptyPeriod, '7d': emptyPeriod },
      heatmap,
      dailyModels30d: { days: [], maxDailyTokens: 0, legend: [] },
      liveSession: null,
    };
  }

  let data = initialData || window.__agClaudeSkinData || emptyAnalytics();
  let activeTab = 'overview'; // 'overview' | 'models'
  let activePeriod = 'all'; // 'all' | '30d' | '7d'
  let showAllModels = false;
  let lastRenderKey = '';
  let reservedSibling = null;
  let observedScroller = null;
  let greetingHostEl = null;
  let greetingSpanEl = null;
  let wasGreetingVisible = false;
  let hasSeenInitialGreeting = false;
  let greetingVisitIndex = 0;
  let lastGreetingKey = '';

  const GREETING_DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  const GREETING_WEEKDAYS_EN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const GREETING_WEEKDAYS_ZH = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

  function getGreetingSlotIndex(hour) {
    if (hour < 5) return 0;
    if (hour < 8) return 1;
    if (hour < 12) return 2;
    if (hour < 17) return 3;
    if (hour < 21) return 4;
    return 5;
  }

  function getDayOfYear(date) {
    const start = new Date(date.getFullYear(), 0, 0);
    return Math.floor((date - start) / 86400000);
  }

  // Modeled after Claude Desktop's Mx(entries, 'chat', now) slot + weekday engine
  function pickClaudeGreeting(nowDate, firstName, isZh, visitIndex) {
    const now = nowDate instanceof Date ? nowDate : new Date();
    const hour = now.getHours();
    const dayIdx = now.getDay();
    const dayKey = GREETING_DAY_KEYS[dayIdx] || 'mon';
    const slotIdx = getGreetingSlotIndex(hour);
    const hasName = Boolean(firstName);

    const slotsEn = [
      // until: 5 (00:00–04:59)
      hasName
        ? ['Back at it, {name}', 'Still up, {name}?', 'Late night, {name}?', 'Burning the midnight oil, {name}?']
        : ['Back at it', 'Still up?', 'Burning the midnight oil?'],
      // until: 8 (05:00–07:59)
      hasName
        ? ['Early start, {name}', 'Good morning, {name}', 'Morning, {name}']
        : ['Early start', 'Good morning'],
      // until: 12 (08:00–11:59)
      hasName
        ? ['Good morning, {name}', 'Morning, {name}', 'Back at it, {name}']
        : ['Good morning', 'How can I help you today?'],
      // until: 17 (12:00–16:59)
      hasName
        ? ['Good afternoon, {name}', 'Back at it, {name}', 'What\u2019s on your mind, {name}?']
        : ['Good afternoon', 'Back at it', 'How can I help you today?'],
      // until: 21 (17:00–20:59)
      hasName
        ? ['Good evening, {name}', 'Evening, {name}', 'Back at it, {name}', 'How\u2019s your evening, {name}?']
        : ['Good evening', 'Back at it', 'How can I help you today?'],
      // until: 24 (21:00–23:59)
      hasName
        ? ['Good evening, {name}', 'Back at it, {name}', 'Winding down, {name}?', 'Still at it, {name}?']
        : ['Good evening', 'Back at it', 'Winding down?'],
    ];

    const slotsZh = [
      // until: 5
      hasName
        ? ['夜深了，{name}', '还在忙吗，{name}？', '深夜灵感时刻，{name}']
        : ['夜深了，还在忙吗？', '深夜灵感时刻'],
      // until: 8
      hasName
        ? ['早安，{name}', '起得真早，{name}']
        : ['早安', '清晨好'],
      // until: 12
      hasName
        ? ['早上好，{name}', '上午好，{name}', '{WeekdayZh}好，{name}']
        : ['早上好', '上午好，今天聊点什么？'],
      // until: 17
      hasName
        ? ['下午好，{name}', '继续推进吧，{name}', '今天想聊些什么，{name}？']
        : ['下午好', '下午好，今天想做点什么？'],
      // until: 21
      hasName
        ? ['晚上好，{name}', '傍晚好，{name}', '晚上想聊点什么，{name}？']
        : ['晚上好', '晚上好，有什么我可以帮忙的？'],
      // until: 24
      hasName
        ? ['晚上好，{name}', '今晚还在忙吗，{name}？', '继续专注，{name}']
        : ['晚上好', '今晚想聊点什么？'],
    ];

    let variants = (isZh ? slotsZh[slotIdx] : slotsEn[slotIdx]).slice();

    // Weekday overrides (matching Claude Desktop day-of-week slots)
    if (dayKey === 'mon' && (slotIdx === 2 || slotIdx === 3)) {
      if (isZh) {
        variants = (hasName ? ['周一好，{name}', '新的一周，{name}'] : ['周一好', '新的一周开始了']).concat(variants);
      } else {
        variants = (hasName ? ['Happy Monday, {name}', 'Fresh week, {name}'] : ['Happy Monday', 'Fresh week']).concat(variants);
      }
    } else if (dayKey === 'fri' && (slotIdx === 3 || slotIdx === 4)) {
      if (isZh) {
        variants = (hasName ? ['周五愉快，{name}'] : ['周五愉快']).concat(variants);
      } else {
        variants = (hasName ? ['Happy Friday, {name}'] : ['Happy Friday']).concat(variants);
      }
    } else if ((dayKey === 'sat' || dayKey === 'sun') && (slotIdx === 2 || slotIdx === 3)) {
      if (isZh) {
        variants = (hasName ? ['周末愉快，{name}', '{WeekdayZh}好，{name}'] : ['周末愉快', '{WeekdayZh}好']).concat(variants);
      } else {
        variants = (hasName
          ? ['Happy {Weekday}, {name}', 'Good weekend, {name}?']
          : ['Happy {Weekday}', 'Good weekend?']).concat(variants);
      }
    }

    const idx = Math.abs(getDayOfYear(now) + (Number(visitIndex) || 0)) % variants.length;
    const raw = variants[idx] || (isZh ? '你好' : 'How can I help you today?');
    return raw
      .replace(/\{name\}/g, firstName || '')
      .replace(/\{Weekday\}/g, GREETING_WEEKDAYS_EN[dayIdx] || 'day')
      .replace(/\{WeekdayZh\}/g, GREETING_WEEKDAYS_ZH[dayIdx] || '今天');
  }

  function readNativeGreetingText(greetingEl) {
    if (!greetingEl) return '';
    let out = '';
    const children = greetingEl.childNodes;
    for (let i = 0; i < children.length; i++) {
      const node = children[i];
      if (node.nodeType === 1) {
        if (
          (node.classList && node.classList.contains('ag-claude-greeting-text')) ||
          node.tagName === 'STYLE' ||
          node.tagName === 'SCRIPT'
        ) {
          continue;
        }
      }
      if (node.textContent) {
        out += ' ' + node.textContent;
      }
    }
    return out.replace(/\s+/g, ' ').trim();
  }

  function clearClaudeGreeting() {
    if (greetingSpanEl) {
      greetingSpanEl.remove();
      greetingSpanEl = null;
    }
    if (greetingHostEl) {
      greetingHostEl.removeAttribute('data-ag-claude-greeting');
      greetingHostEl = null;
    }
    wasGreetingVisible = false;
    lastGreetingKey = '';
  }

  function syncGreetingText(greetingEl) {
    if (!greetingEl) return;
    if (!wasGreetingVisible) {
      if (hasSeenInitialGreeting) {
        greetingVisitIndex += 1;
      } else {
        hasSeenInitialGreeting = true;
      }
      wasGreetingVisible = true;
    }

    if (greetingHostEl && greetingHostEl !== greetingEl) {
      greetingHostEl.removeAttribute('data-ag-claude-greeting');
    }
    greetingHostEl = greetingEl;
    greetingEl.setAttribute('data-ag-claude-greeting', '1');

    if (!greetingSpanEl || greetingSpanEl.parentNode !== greetingEl) {
      const existing = greetingEl.querySelector(':scope > .ag-claude-greeting-text');
      if (existing) {
        greetingSpanEl = existing;
      } else {
        greetingSpanEl = document.createElement('span');
        greetingSpanEl.className = 'ag-claude-greeting-text';
        greetingSpanEl.setAttribute('data-ag-claude-greeting-text', '1');
        markPluginEl(greetingSpanEl);
        greetingEl.appendChild(greetingSpanEl);
      }
      lastGreetingKey = '';
    }

    const now = new Date();
    const nativeText = readNativeGreetingText(greetingEl);
    const isZh = nativeText ? /[\u4e00-\u9fff]/.test(nativeText) : detectLocale() === 'zh-CN';
    const firstName = getAntigravityUserFirstName(nativeText);
    const slotIdx = getGreetingSlotIndex(now.getHours());
    const bucketKey = [
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
      slotIdx,
      firstName,
      isZh ? 'zh' : 'en',
      greetingVisitIndex,
    ].join('|');

    if (bucketKey !== lastGreetingKey) {
      lastGreetingKey = bucketKey;
      const text = pickClaudeGreeting(now, firstName, isZh, greetingVisitIndex);
      if (greetingSpanEl.textContent !== text) {
        greetingSpanEl.textContent = text;
        greetingSpanEl.classList.remove('ag-greeting-fade');
        // Restart CSS fade-in cleanly when phrase updates
        void greetingSpanEl.offsetWidth;
        greetingSpanEl.classList.add('ag-greeting-fade');
      }
    }
  }

  const card = document.createElement('section');
  card.className = 'ag-home-dashboard ag-home-hidden';
  card.setAttribute('data-ag-home-dashboard', '1');
  card.setAttribute('aria-label', 'Token usage dashboard');
  markPluginEl(card);
  document.body.appendChild(card);
  registry.onCleanup(function () {
    clearClaudeGreeting();
    clearSiblingReserve();
    detachScroller();
    card.remove();
  });

  // Pitfall #12: chain global __ag_on_token_analytics handler by reqId prefix
  const prevOnTokenAnalytics =
    typeof window.__ag_on_token_analytics === 'function' ? window.__ag_on_token_analytics : null;

  function chainedTokenHandler(reqId, payload) {
    if (reqId && String(reqId).indexOf(REQ_PREFIX) === 0) {
      if (payload && typeof payload === 'object') {
        data = payload;
        window.__agClaudeSkinData = payload;
        lastRenderKey = '';
        renderContents(true);
        syncLayout();
      }
      return;
    }
    if (prevOnTokenAnalytics) {
      return prevOnTokenAnalytics.apply(this, arguments);
    }
  }
  window.__ag_on_token_analytics = chainedTokenHandler;
  registry.onCleanup(function () {
    if (window.__ag_on_token_analytics === chainedTokenHandler) {
      if (prevOnTokenAnalytics) {
        window.__ag_on_token_analytics = prevOnTokenAnalytics;
      } else {
        try {
          delete window.__ag_on_token_analytics;
        } catch {
          window.__ag_on_token_analytics = undefined;
        }
      }
    }
  });

  function strings() {
    const isZh = detectLocale() === 'zh-CN';
    return isZh
      ? {
          overview: '概览',
          models: '模型',
          all: '全部',
          d30: '30天',
          d7: '7天',
          sessions: '会话数',
          messages: '消息数',
          totalTokens: '总 Token',
          activeDays: '活跃天数',
          peakHour: '高峰时段',
          topModel: '最常用模型',
          activity26w: '近 26 周活动',
          less: '少',
          more: '多',
          daily30d: '近 30 天模型用量',
          showMore: '展开全部',
          showLess: '收起',
          noModels: '暂无模型用量记录',
          inLabel: '输入',
          outLabel: '输出',
          tokensSuffix: 'tokens',
          isZh: true,
        }
      : {
          overview: 'Overview',
          models: 'Models',
          all: 'All',
          d30: '30d',
          d7: '7d',
          sessions: 'Sessions',
          messages: 'Messages',
          totalTokens: 'Total tokens',
          activeDays: 'Active days',
          peakHour: 'Peak hour',
          topModel: 'Top model',
          activity26w: '26-week activity',
          less: 'Less',
          more: 'More',
          daily30d: 'Last 30 days by model',
          showMore: 'Show more',
          showLess: 'Show less',
          noModels: 'No model usage recorded yet',
          inLabel: 'in',
          outLabel: 'out',
          tokensSuffix: 'tokens',
          isZh: false,
        };
  }

  function clearEl(el) {
    while (el.firstChild) el.removeChild(el.firstChild);
  }

  function makeEl(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined && text !== null) el.textContent = String(text);
    return el;
  }

  function renderHeader(t) {
    const header = makeEl('div', 'ag-hd-header');

    const tabs = makeEl('div', 'ag-hd-tabs');
    const btnOverview = makeEl('button', 'ag-hd-btn' + (activeTab === 'overview' ? ' is-active' : ''), t.overview);
    btnOverview.type = 'button';
    btnOverview.setAttribute('data-ag-tab', 'overview');
    btnOverview.addEventListener('click', function () {
      activeTab = 'overview';
      renderContents(true);
      syncLayout();
    });

    const btnModels = makeEl('button', 'ag-hd-btn' + (activeTab === 'models' ? ' is-active' : ''), t.models);
    btnModels.type = 'button';
    btnModels.setAttribute('data-ag-tab', 'models');
    btnModels.addEventListener('click', function () {
      activeTab = 'models';
      renderContents(true);
      syncLayout();
    });
    tabs.appendChild(btnOverview);
    tabs.appendChild(btnModels);
    header.appendChild(tabs);

    const periods = makeEl('div', 'ag-hd-periods');
    const periodDefs = [
      { key: 'all', label: t.all },
      { key: '30d', label: t.d30 },
      { key: '7d', label: t.d7 },
    ];
    for (let i = 0; i < periodDefs.length; i++) {
      (function (p) {
        const b = makeEl('button', 'ag-hd-btn' + (activePeriod === p.key ? ' is-active' : ''), p.label);
        b.type = 'button';
        b.setAttribute('data-ag-period', p.key);
        b.addEventListener('click', function () {
          activePeriod = p.key;
          renderContents(true);
          syncLayout();
        });
        periods.appendChild(b);
      })(periodDefs[i]);
    }
    header.appendChild(periods);

    return header;
  }

  function renderOverview(t, periodData) {
    const frag = document.createDocumentFragment();

    const kpis = makeEl('div', 'ag-hd-kpis');
    const items = [
      { label: t.sessions, val: String(periodData.sessions || 0) },
      { label: t.messages, val: Number(periodData.messages || 0).toLocaleString('en-US') },
      { label: t.totalTokens, val: formatCompactTokens(periodData.totalTokens || 0) },
      { label: t.activeDays, val: String(periodData.activeDays || 0) },
      { label: t.peakHour, val: periodData.peakHourLabel || '—' },
      { label: t.topModel, val: periodData.topModel || '—' },
    ];
    for (let i = 0; i < items.length; i++) {
      const box = makeEl('div', 'ag-hd-kpi');
      box.appendChild(makeEl('div', 'ag-hd-kpi-label', items[i].label));
      const valEl = makeEl('div', 'ag-hd-kpi-val', items[i].val);
      valEl.title = items[i].val;
      box.appendChild(valEl);
      kpis.appendChild(box);
    }
    frag.appendChild(kpis);

    // 26-week Sunday-start heatmap
    const hmWrap = makeEl('div', 'ag-hd-heatmap-wrap');
    const hmHead = makeEl('div', 'ag-hd-heatmap-head');
    hmHead.appendChild(makeEl('span', '', t.activity26w));
    const legend = makeEl('div', 'ag-hd-legend');
    legend.appendChild(makeEl('span', '', t.less));
    for (let lvl = 0; lvl <= 4; lvl++) {
      const lc = makeEl('span', 'ag-hd-legend-cell');
      lc.style.backgroundColor = 'var(--cds-heatmap-' + lvl + ')';
      legend.appendChild(lc);
    }
    legend.appendChild(makeEl('span', '', t.more));
    hmHead.appendChild(legend);
    hmWrap.appendChild(hmHead);

    const grid = makeEl('div', 'ag-hd-heatmap-grid');
    const tip = makeEl('div', 'ag-heatmap-tip');
    hmWrap.appendChild(grid);
    hmWrap.appendChild(tip);

    const cells = Array.isArray(data.heatmap) ? data.heatmap : [];
    for (let i = 0; i < cells.length; i++) {
      (function (cell) {
        const el = makeEl('div', 'ag-hd-cell');
        el.setAttribute('data-level', String(cell.level || 0));
        el.setAttribute('data-col', String(cell.col));
        el.setAttribute('data-row', String(cell.row));
        el.setAttribute('data-date', String(cell.date || ''));
        el.addEventListener('mouseenter', function () {
          const wrapRect = hmWrap.getBoundingClientRect();
          const cellRect = el.getBoundingClientRect();
          tip.textContent = cell.date + ' · ' + formatCompactTokens(cell.tokens) + ' ' + t.tokensSuffix;
          // Pitfall #7: show first so offsetWidth is non-zero, then clamp X inside wrapRect
          tip.classList.add('is-visible');
          const rawX = cellRect.left - wrapRect.left + cellRect.width / 2;
          const clampedX = clampTooltipX(rawX, tip.offsetWidth, wrapRect.width);
          tip.style.left = Math.round(clampedX) + 'px';
          tip.style.top = Math.round(cellRect.top - wrapRect.top - 26) + 'px';
        });
        el.addEventListener('mouseleave', function () {
          tip.classList.remove('is-visible');
        });
        grid.appendChild(el);
      })(cells[i]);
    }
    frag.appendChild(hmWrap);

    const footer = makeEl('div', 'ag-hd-footer');
    const bookText = t.isZh
      ? (periodData.bookZh && periodData.bookZh.text) || BOOKS_FALLBACK.zh
      : (periodData.bookEn && periodData.bookEn.text) || BOOKS_FALLBACK.en;
    footer.appendChild(makeEl('span', '', bookText));
    frag.appendChild(footer);

    return frag;
  }

  function renderModels(t, periodData) {
    const frag = document.createDocumentFragment();
    const daily = data.dailyModels30d || { days: [], maxDailyTokens: 0, legend: [] };
    const maxTok = Math.max(1, daily.maxDailyTokens || 0);

    const head = makeEl('div', 'ag-hd-heatmap-head');
    head.appendChild(makeEl('span', '', t.daily30d));
    frag.appendChild(head);

    const chartBox = makeEl('div', 'ag-hd-chart-box');
    const yaxis = makeEl('div', 'ag-hd-yaxis');
    yaxis.appendChild(makeEl('span', '', formatCompactTokens(daily.maxDailyTokens || 0)));
    yaxis.appendChild(makeEl('span', '', formatCompactTokens(Math.round((daily.maxDailyTokens || 0) / 2))));
    yaxis.appendChild(makeEl('span', '', '0'));
    chartBox.appendChild(yaxis);

    const barsCol = makeEl('div', 'ag-hd-bars-col');
    const bars = makeEl('div', 'ag-hd-bars');
    const days = Array.isArray(daily.days) ? daily.days : [];
    for (let i = 0; i < days.length; i++) {
      const day = days[i];
      const dayEl = makeEl('div', 'ag-hd-bar-day');
      dayEl.title = day.date + ': ' + formatCompactTokens(day.total || 0);
      const segs = Array.isArray(day.segments) ? day.segments : [];
      for (let s = 0; s < segs.length; s++) {
        const seg = segs[s];
        const segEl = makeEl('div', 'ag-hd-bar-seg');
        const hPct = Math.max(2, (seg.tokens / maxTok) * 100);
        segEl.style.height = hPct.toFixed(1) + '%';
        segEl.style.backgroundColor = seg.color || '#D97757';
        dayEl.appendChild(segEl);
      }
      bars.appendChild(dayEl);
    }
    barsCol.appendChild(bars);

    const xaxis = makeEl('div', 'ag-hd-xaxis');
    const firstDate = days[0] ? days[0].date.slice(5) : '';
    const midDate = days[Math.floor(days.length / 2)] ? days[Math.floor(days.length / 2)].date.slice(5) : '';
    const lastDate = days[days.length - 1] ? days[days.length - 1].date.slice(5) : '';
    xaxis.appendChild(makeEl('span', '', firstDate));
    xaxis.appendChild(makeEl('span', '', midDate));
    xaxis.appendChild(makeEl('span', '', lastDate));
    barsCol.appendChild(xaxis);

    chartBox.appendChild(barsCol);
    frag.appendChild(chartBox);

    const list = makeEl('div', 'ag-hd-model-list');
    const models = Array.isArray(periodData.models) ? periodData.models : [];
    if (models.length === 0) {
      list.appendChild(makeEl('div', 'ag-hd-kpi-label', t.noModels));
    } else {
      const visibleCount = showAllModels ? models.length : Math.min(5, models.length);
      for (let i = 0; i < visibleCount; i++) {
        const m = models[i];
        const row = makeEl('div', 'ag-hd-model-row');
        const left = makeEl('div', 'ag-hd-model-left');
        const dot = makeEl('span', 'ag-hd-model-dot');
        dot.style.backgroundColor = m.color || '#D97757';
        left.appendChild(dot);
        left.appendChild(makeEl('span', 'ag-hd-model-name', m.model));
        row.appendChild(left);

        const rightText =
          t.inLabel + ' ' + formatCompactTokens(m.inTokens) +
          ' / ' + t.outLabel + ' ' + formatCompactTokens(m.outTokens) +
          ' · ' + Number(m.sharePct || 0).toFixed(1) + '%';
        row.appendChild(makeEl('div', 'ag-hd-model-right', rightText));
        list.appendChild(row);
      }

      if (models.length > 5) {
        const toggle = makeEl('button', 'ag-hd-show-more', showAllModels ? t.showLess : t.showMore);
        toggle.type = 'button';
        toggle.addEventListener('click', function () {
          showAllModels = !showAllModels;
          renderContents(true);
          syncLayout();
        });
        list.appendChild(toggle);
      }
    }
    frag.appendChild(list);
    return frag;
  }

  function renderContents(force) {
    const t = strings();
    const key = [
      activeTab,
      activePeriod,
      showAllModels ? '1' : '0',
      t.isZh ? 'zh' : 'en',
      data.generatedAt || 0,
    ].join(':');
    if (!force && key === lastRenderKey) return;
    lastRenderKey = key;

    const periodData = (data.periods && data.periods[activePeriod]) || emptyAnalytics().periods.all;
    clearEl(card);
    card.appendChild(renderHeader(t));
    if (activeTab === 'models') {
      card.appendChild(renderModels(t, periodData));
    } else {
      card.appendChild(renderOverview(t, periodData));
    }
  }

  function tagGreetingSpacer(greetingEl) {
    const prev = greetingEl && greetingEl.previousElementSibling;
    if (prev && prev.getAttribute('aria-hidden') === 'true') {
      prev.setAttribute('data-ag-greeting-spacer', '1');
    }
  }

  function clearSiblingReserve() {
    if (!reservedSibling) return;
    reservedSibling.removeAttribute('data-ag-home-after-dash');
    reservedSibling.style.removeProperty('--ag-home-dash-reserve');
    reservedSibling = null;
  }

  function detachScroller() {
    if (!observedScroller) return;
    observedScroller.removeEventListener('scroll', syncLayout);
    observedScroller = null;
  }

  function attachScroller(el) {
    if (observedScroller === el) return;
    detachScroller();
    if (!el) return;
    observedScroller = el;
    el.addEventListener('scroll', syncLayout, { passive: true });
  }

  function hideCard() {
    card.classList.add('ag-home-hidden');
    card.classList.remove('ag-home-dashboard--scrollable');
    card.style.clipPath = '';
    card.style.visibility = '';
    card.style.pointerEvents = '';
    clearSiblingReserve();
    detachScroller();
  }

  function syncLayout() {
    if (!isSkinActive()) {
      clearClaudeGreeting();
      hideCard();
      return;
    }

    if (document.hidden || isModalOpen()) {
      hideCard();
      return;
    }

    const greeting = document.querySelector('[data-testid="home-greeting"]');
    if (!greeting || !isElementVisible(greeting)) {
      wasGreetingVisible = false;
      if (greetingHostEl && !greetingHostEl.isConnected) {
        clearClaudeGreeting();
      }
      hideCard();
      return;
    }

    syncGreetingText(greeting);
    tagGreetingSpacer(greeting);
    renderContents(false);

    const scroller = greeting.parentElement;
    attachScroller(scroller);

    const scStyle = scroller ? window.getComputedStyle(scroller) : null;
    const isScrollBox = Boolean(scStyle && (scStyle.overflowY === 'auto' || scStyle.overflowY === 'scroll'));
    const sRect = isScrollBox ? scroller.getBoundingClientRect() : null;

    const gRect = greeting.getBoundingClientRect();
    const top = Math.round(gRect.bottom + 14);
    const cardWidth = Math.min(480, Math.max(260, window.innerWidth - 32));
    const left = Math.round(
      Math.min(Math.max(16, window.innerWidth - cardWidth - 16), Math.max(16, gRect.left)),
    );

    const composer = findActiveComposer();
    const composerLimit = composer && composer.rect ? composer.rect.top - 16 : window.innerHeight - 20;
    const bottomLimit = sRect && sRect.height > 120 ? Math.min(composerLimit, sRect.bottom - 8) : composerLimit;

    const stageMaxH =
      sRect && sRect.height > 160
        ? Math.max(180, Math.floor(sRect.bottom - Math.max(sRect.top + 36, top) - 8))
        : Math.floor(bottomLimit - top);

    if (!sRect && bottomLimit - top < 140) {
      hideCard();
      return;
    }

    card.style.left = left + 'px';
    card.style.top = top + 'px';
    card.style.width = cardWidth + 'px';
    card.style.setProperty('--ag-home-max-h', Math.floor(stageMaxH) + 'px');

    // Pitfall #7: make visible first, then measure scrollHeight before conditionally adding scroll
    card.classList.remove('ag-home-dashboard--scrollable');
    card.classList.remove('ag-home-hidden');

    if (shouldEnableDashboardScroll(card.scrollHeight, stageMaxH)) {
      card.classList.add('ag-home-dashboard--scrollable');
    }

    const measuredH = Math.ceil(card.getBoundingClientRect().height || card.offsetHeight || 0);

    // Reserve flow space on native Home suggestions/cards right after greeting
    const nextEl = greeting.nextElementSibling;
    if (nextEl && nextEl.getAttribute('data-ag-plugin-ui') !== '1') {
      if (reservedSibling && reservedSibling !== nextEl) {
        clearSiblingReserve();
      }
      const rowGap = scStyle ? parseFloat(scStyle.rowGap) || 0 : 0;
      const reservePx = Math.max(0, Math.ceil(14 + measuredH + 16 - rowGap));
      nextEl.setAttribute('data-ag-home-after-dash', '1');
      nextEl.style.setProperty('--ag-home-dash-reserve', reservePx + 'px');
      reservedSibling = nextEl;
    } else if (reservedSibling) {
      clearSiblingReserve();
    }

    // Clip smoothly inside Home scroll stage bounds without breaking hover tooltips when inside bounds
    if (sRect) {
      const clipTop = Math.max(0, Math.round(sRect.top - top));
      const clipBottom = Math.max(0, Math.round(top + measuredH - sRect.bottom));
      if (top + measuredH <= sRect.top + 4 || top >= sRect.bottom - 4) {
        card.style.visibility = 'hidden';
        card.style.pointerEvents = 'none';
        card.style.clipPath = '';
      } else {
        card.style.visibility = '';
        card.style.pointerEvents = '';
        card.style.clipPath =
          clipTop > 0 || clipBottom > 0 ? 'inset(' + clipTop + 'px 0 ' + clipBottom + 'px 0)' : '';
      }
    } else {
      card.style.visibility = '';
      card.style.pointerEvents = '';
      card.style.clipPath = '';
    }
  }

  function setData(nextData) {
    if (!nextData || typeof nextData !== 'object') return;
    data = nextData;
    window.__agClaudeSkinData = nextData;
    lastRenderKey = '';
    renderContents(true);
    syncLayout();
  }

  registry.addListener(window, 'resize', syncLayout);
  registry.setIntervalTracked(syncLayout, 400);

  renderContents(true);
  syncLayout();

  return {
    sync: syncLayout,
    setData: setData,
    getElement: function () { return card; },
  };
}
