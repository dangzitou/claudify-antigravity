// metrics-popover.js — Bottom Telemetry Pill & Claude Desktop Usage Popover
// Aligns 1:1 with Claude Desktop ChatContextRing + ChatContextRingPopoverBody (Context window + 5h/Weekly limits)
// and reads real official Antigravity quota from the in-memory Redux store when running inside Antigravity Desktop.

function createMetricsPopover(registry, initialData) {
  let live = (initialData && initialData.liveSession) || null;
  let sessionsById = (initialData && initialData.sessionsById) || {};
  let usageLimits = (initialData && initialData.usageLimits) || null;
  let createdPill = false;
  let createdTooltip = false;
  let hasNativeBar = false;
  let pillEl = null;
  let tooltipEl = null;
  let openState = false;
  let pinned = false;
  let ctxExpanded = false;
  let closeTimer = 0;
  let agStore = null;
  let storeUnsub = null;
  let storeRaf = 0;
  let lastQuotaSnapKey = '';
  let lastPillRenderKey = '';
  let lastTooltipRenderKey = '';

  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem('ag-claude-usage-budgets-v1');
    }
  } catch {}

  function formatClaudeCompact(n) {
    const v = Math.max(0, Number(n) || 0);
    const stripZero = function (str) {
      return str.endsWith('.0') ? str.slice(0, -2) : str;
    };
    if (v >= 1e9) return stripZero((v / 1e9).toFixed(1)) + 'B';
    if (v >= 1e6) {
      const m = Number((v / 1e6).toFixed(1));
      return m >= 1e3 ? stripZero((v / 1e9).toFixed(1)) + 'B' : stripZero(m.toFixed(1)) + 'M';
    }
    if (v >= 1e3) {
      const k = Number((v / 1e3).toFixed(1));
      return k >= 1e3 ? stripZero((v / 1e6).toFixed(1)) + 'M' : stripZero(k.toFixed(1)) + 'k';
    }
    return String(Math.round(v));
  }

  function getSeverity(pct) {
    const v = Number(pct) || 0;
    if (v >= 90) return 'critical';
    if (v >= 75) return 'warning';
    return 'normal';
  }

  function formatResetTime(resetsAtMs, nowMs) {
    const target = Number(resetsAtMs) || 0;
    const now = Number(nowMs) || Date.now();
    if (!target || target <= now) return '';

    const resetDate = new Date(target);
    const nowDate = new Date(now);
    const sameDay =
      resetDate.getFullYear() === nowDate.getFullYear() &&
      resetDate.getMonth() === nowDate.getMonth() &&
      resetDate.getDate() === nowDate.getDate();

    try {
      if (sameDay) {
        const timeStr = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(resetDate);
        return 'Resets at ' + timeStr;
      }
      const totalMinutes = (target - now) / 60000;
      if (totalMinutes < 10080) {
        const weekStr = new Intl.DateTimeFormat(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(resetDate);
        return 'Resets ' + weekStr;
      }
      const dateStr = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(resetDate);
      return 'Resets ' + dateStr;
    } catch {
      return 'Resets soon';
    }
  }

  function parseProtoTimestampMs(ts) {
    if (!ts || typeof ts !== 'object') return null;
    try {
      if (ts.seconds === undefined || ts.seconds === null) return null;
      const sec = Number(ts.seconds);
      if (!Number.isFinite(sec) || sec <= 0) return null;
      const nanos = Number(ts.nanos) || 0;
      return Math.round(sec * 1000 + nanos / 1e6);
    } catch {
      return null;
    }
  }

  function findAntigravityStore() {
    if (agStore && typeof agStore.getState === 'function') return agStore;
    try {
      const anchors = [
        document.querySelector('[data-testid="model-selector-trigger"]'),
        document.querySelector('[data-main-content-body]'),
        document.body && document.body.firstElementChild,
      ];
      for (let a = 0; a < anchors.length; a++) {
        const el = anchors[a];
        if (!el) continue;
        const keys = Object.keys(el);
        const fKey = keys.find(function (k) { return k.indexOf('__reactFiber$') === 0; });
        if (!fKey) continue;
        let cur = el[fKey];
        let step = 0;
        while (cur && step < 96) {
          let h = cur.memoizedState;
          let hi = 0;
          while (h && hi < 36) {
            const ms = h.memoizedState;
            if (ms && typeof ms === 'object') {
              const cands = Array.isArray(ms)
                ? (typeof ms.flat === 'function' ? ms.flat(2) : ms)
                : [ms];
              for (let i = 0; i < cands.length; i++) {
                const c = cands[i];
                if (c && typeof c === 'object' && typeof c.getState === 'function') {
                  try {
                    const st = c.getState();
                    if (st && typeof st === 'object' && ('modelQuotaApi' in st || 'userStatus' in st)) {
                      agStore = c;
                      return agStore;
                    }
                  } catch {}
                }
              }
            }
            h = h.next;
            hi++;
          }
          cur = cur.return;
          step++;
        }
      }
    } catch {}
    return null;
  }

  function extractRemainingFraction(bucket) {
    if (!bucket || !bucket.remaining) return 1;
    const raw = Number(bucket.remaining.value);
    if (!Number.isFinite(raw)) return 1;
    return Math.min(1, Math.max(0, raw));
  }

  function shortenGroupName(name) {
    if (!name) return 'All models';
    if (name === 'Claude and GPT models') return 'Claude & GPT';
    return name;
  }

  function detectIsClaudeOrGptActive(activeModelName) {
    if (/claude|gpt/i.test(activeModelName || '')) return true;
    try {
      const trigger = document.querySelector('[data-testid="model-selector-trigger"]');
      const txt = trigger ? trigger.textContent || '' : '';
      if (/claude|gpt/i.test(txt)) return true;
    } catch {}
    return false;
  }

  function readAntigravityLiveQuota(activeModelName) {
    const store = findAntigravityStore();
    if (!store) return null;
    let st;
    try {
      st = store.getState();
    } catch {
      return null;
    }
    if (!st || typeof st !== 'object') return null;

    const us = st.userStatus || null;
    const planLabel =
      (us && us.userTier && (us.userTier.name || us.userTier.description)) || 'Antigravity';

    // Primary path: official modelQuotaApi.queries.all.data.groups
    const queries = st.modelQuotaApi && st.modelQuotaApi.queries;
    let quotaData = queries && queries.all && queries.all.data;
    if ((!quotaData || !Array.isArray(quotaData.groups)) && queries && typeof queries === 'object') {
      const vals = Object.values(queries);
      for (let i = 0; i < vals.length; i++) {
        if (vals[i] && vals[i].data && Array.isArray(vals[i].data.groups)) {
          quotaData = vals[i].data;
          break;
        }
      }
    }

    if (quotaData && Array.isArray(quotaData.groups) && quotaData.groups.length > 0) {
      const groups = quotaData.groups;
      const isClaudeActive = detectIsClaudeOrGptActive(activeModelName);
      let primaryIdx = groups.findIndex(function (g) {
        return isClaudeActive ? /claude|gpt/i.test(g.displayName || '') : /gemini/i.test(g.displayName || '');
      });
      if (primaryIdx < 0) primaryIdx = 0;

      const primaryGroup = groups[primaryIdx];
      const rows = [];
      let peakPct = 0;

      const pushBucketRow = function (group, bucket, title, kind) {
        if (!bucket) return;
        const frac = extractRemainingFraction(bucket);
        const usedPct = Math.min(100, Math.max(0, (1 - frac) * 100));
        const leftPct = Math.round(frac * 100);
        const resetsAtMs = parseProtoTimestampMs(bucket.resetTime);
        const severity = getSeverity(usedPct);
        if (usedPct > peakPct) peakPct = usedPct;
        rows.push({
          kind: kind,
          title: title,
          pct: usedPct,
          leftPct: leftPct,
          resetsAtMs: resetsAtMs,
          severity: severity,
          hint: (group.displayName || 'Quota') + ' \u00B7 ' + usedPct.toFixed(1) + '% used (' + leftPct + '% left)',
        });
      };

      const pBuckets = Array.isArray(primaryGroup.buckets) ? primaryGroup.buckets : [];
      const p5h = pBuckets.find(function (b) { return b.window === '5h' || /5h/i.test(b.bucketId || ''); });
      const pWeekly = pBuckets.find(function (b) { return b.window === 'weekly' || /weekly/i.test(b.bucketId || ''); });

      pushBucketRow(primaryGroup, p5h, '5-hour limit', 'session');
      pushBucketRow(primaryGroup, pWeekly, 'Weekly \u00B7 ' + shortenGroupName(primaryGroup.displayName), 'weekly_all');

      for (let i = 0; i < groups.length; i++) {
        if (i === primaryIdx) continue;
        const g = groups[i];
        const secShort = shortenGroupName(g.displayName);
        const gBuckets = Array.isArray(g.buckets) ? g.buckets : [];
        const g5h = gBuckets.find(function (b) { return b.window === '5h' || /5h/i.test(b.bucketId || ''); });
        const gWeekly = gBuckets.find(function (b) { return b.window === 'weekly' || /weekly/i.test(b.bucketId || ''); });

        if (g5h) {
          const g5hUsed = Math.min(100, Math.max(0, (1 - extractRemainingFraction(g5h)) * 100));
          if (g5hUsed > 0) {
            pushBucketRow(g, g5h, '5-hour \u00B7 ' + secShort, 'session_scoped');
          }
        }
        pushBucketRow(g, gWeekly, 'Weekly \u00B7 ' + secShort, 'weekly_scoped');
      }

      if (rows.length > 0) {
        return {
          source: 'antigravity-official',
          planLabel: planLabel,
          rows: rows,
          peakPct: peakPct,
          peakSeverity: getSeverity(peakPct),
        };
      }
    }

    // Secondary path: userStatus.cascadeModelConfigData.clientModelConfigs before modelQuotaApi populates
    const configs =
      us && us.cascadeModelConfigData && Array.isArray(us.cascadeModelConfigData.clientModelConfigs)
        ? us.cascadeModelConfigData.clientModelConfigs
        : null;
    if (configs && configs.length > 0) {
      const isClaudeActive = detectIsClaudeOrGptActive(activeModelName);
      const primaryCfg =
        configs.find(function (m) {
          return m && m.quotaInfo && (isClaudeActive ? /claude|gpt/i.test(m.modelId || m.label || '') : /gemini/i.test(m.modelId || m.label || ''));
        }) || configs.find(function (m) { return m && m.quotaInfo; });

      if (primaryCfg && primaryCfg.quotaInfo) {
        const frac = Math.min(1, Math.max(0, Number(primaryCfg.quotaInfo.remainingFraction)));
        const usedPct = Number.isFinite(frac) ? Math.min(100, Math.max(0, (1 - frac) * 100)) : 0;
        const leftPct = Math.round(100 - usedPct);
        const rows = [
          {
            kind: 'session',
            title: '5-hour limit',
            pct: usedPct,
            leftPct: leftPct,
            resetsAtMs: parseProtoTimestampMs(primaryCfg.quotaInfo.resetTime),
            severity: getSeverity(usedPct),
            hint: (isClaudeActive ? 'Claude & GPT' : 'Gemini Models') + ' \u00B7 ' + usedPct.toFixed(1) + '% used (' + leftPct + '% left)',
          },
        ];
        return {
          source: 'antigravity-model-config',
          planLabel: planLabel,
          rows: rows,
          peakPct: usedPct,
          peakSeverity: getSeverity(usedPct),
        };
      }
    }

    return null;
  }

  function buildQuotaSnapshotKey(q) {
    if (!q || !Array.isArray(q.rows)) return '';
    return q.planLabel + '|' + q.rows.map(function (r) {
      return r.kind + ':' + Math.round(r.pct * 10) + ':' + (r.resetsAtMs || 0);
    }).join(',');
  }

  function ensureStoreSubscription() {
    if (storeUnsub) return;
    const store = findAntigravityStore();
    if (!store || typeof store.subscribe !== 'function') return;
    storeUnsub = store.subscribe(function () {
      if (storeRaf) return;
      storeRaf = setTimeout(function () {
        storeRaf = 0;
        const convo = readActiveConversationState();
        const activeSession = resolveActiveSession();
        const activeName = (activeSession && activeSession.model) || readSelectedModelLabel();
        const q = readAntigravityLiveQuota(activeName);
        const nextKey = convo.mode + ':' + convo.id + ':' + activeName + '|' + buildQuotaSnapshotKey(q);
        if (nextKey !== lastQuotaSnapKey) {
          lastQuotaSnapKey = nextKey;
          renderPillAndTooltip();
          positionAndShowTooltip();
        }
      }, 250);
    });
    registry.onCleanup(function () {
      if (storeRaf) {
        clearTimeout(storeRaf);
        storeRaf = 0;
      }
      if (storeUnsub) {
        try { storeUnsub(); } catch {}
        storeUnsub = null;
      }
      agStore = null;
    });
  }

  function readSelectedModelLabel() {
    try {
      const trigger = document.querySelector('[data-testid="model-selector-trigger"]');
      const txt = trigger ? (trigger.textContent || '').replace(/\s+/g, ' ').trim() : '';
      if (txt) return txt;
    } catch {}
    return (live && live.model) || 'Claude';
  }

  function inferClientContextWindow(modelName) {
    return /gemini/i.test(modelName || '') ? 1000000 : 200000;
  }

  function readActiveConversationState() {
    const store = findAntigravityStore();
    if (store && typeof store.getState === 'function') {
      try {
        const st = store.getState();
        const cs = st && st.conversation && st.conversation.convoState;
        if (cs && typeof cs === 'object') {
          if (cs.type === 'active' && cs.cascadeId) {
            return { mode: 'active', id: String(cs.cascadeId) };
          }
          if (cs.type && cs.type !== 'active') {
            return { mode: 'new', id: '' };
          }
        }
      } catch {}
    }

    try {
      const path = (typeof window !== 'undefined' && window.location && window.location.pathname) || '';
      const m = /^\/c\/([0-9a-f-]{8,})/i.exec(path);
      if (m) return { mode: 'active', id: m[1] };
    } catch {}

    try {
      const greet = document.querySelector('[data-testid="home-greeting"]');
      if (greet && typeof isElementVisible === 'function' && isElementVisible(greet)) {
        return { mode: 'new', id: '' };
      }
    } catch {}

    if (store) return { mode: 'new', id: '' };
    return { mode: 'fallback', id: '' };
  }

  function makeEmptySession(sid, modelName) {
    const m = modelName || readSelectedModelLabel();
    return {
      sessionId: sid || '',
      model: m,
      steps: 0,
      contextTokens: 0,
      contextWindow: inferClientContextWindow(m),
      contextPct: 0,
      inputTokens: 0,
      cacheReadTokens: 0,
      outputTokens: 0,
      thinkingTokens: 0,
      responseTokens: 0,
      lastInputTokens: 0,
      lastCacheReadTokens: 0,
      lastOutputTokens: 0,
      lastThinkingTokens: 0,
      lastResponseTokens: 0,
      cacheHitRate: 0,
      lastCacheHitRate: 0,
      avgCacheHitRate: 0,
      cacheTier: 'low',
      lastCacheTier: 'low',
      isEmpty: true,
    };
  }

  function resolveActiveSession() {
    const state = readActiveConversationState();
    if (state.mode === 'fallback') {
      if (live) {
        return {
          ...live,
          isEmpty: (Number(live.contextTokens) || 0) <= 0,
        };
      }
      return makeEmptySession('', 'Claude');
    }
    if (state.mode === 'new') {
      return makeEmptySession('', readSelectedModelLabel());
    }
    const rec = sessionsById && state.id ? sessionsById[state.id] : null;
    if (rec && (Number(rec.contextTokens) || 0) > 0) {
      return {
        ...rec,
        isEmpty: false,
      };
    }
    return makeEmptySession(state.id, readSelectedModelLabel());
  }

  function resolveUsageDisplay(activeModelName) {
    const official = readAntigravityLiveQuota(activeModelName);
    if (official) {
      const convo = readActiveConversationState();
      lastQuotaSnapKey = convo.mode + ':' + convo.id + ':' + activeModelName + '|' + buildQuotaSnapshotKey(official);
      return official;
    }

    // Fallback path (headless test harness without Antigravity Redux store)
    const base = usageLimits || {
      planLabel: 'Local',
      fiveHour: { pct: 0, severity: 'normal', resetsAtMs: null },
      weeklyAll: { pct: 0, severity: 'normal', resetsAtMs: null },
      weeklyModels: [],
      peakPct: 0,
      peakSeverity: 'normal',
    };
    const fiveHour = base.fiveHour || { pct: 0, severity: 'normal', resetsAtMs: null };
    const weeklyAll = base.weeklyAll || { pct: 0, severity: 'normal', resetsAtMs: null };
    const rows = [
      {
        kind: 'session',
        title: '5-hour limit',
        pct: Math.min(100, Math.max(0, Number(fiveHour.pct) || 0)),
        resetsAtMs: fiveHour.resetsAtMs || null,
        severity: fiveHour.severity || getSeverity(fiveHour.pct),
        hint: '',
      },
      {
        kind: 'weekly_all',
        title: 'Weekly \u00B7 all models',
        pct: Math.min(100, Math.max(0, Number(weeklyAll.pct) || 0)),
        resetsAtMs: weeklyAll.resetsAtMs || null,
        severity: weeklyAll.severity || getSeverity(weeklyAll.pct),
        hint: '',
      },
    ];
    const weeklyModels = Array.isArray(base.weeklyModels) ? base.weeklyModels : [];
    if (weeklyModels.length > 1) {
      const activeScoped =
        weeklyModels.find(function (m) { return m.model === activeModelName; }) || weeklyModels[0];
      if (activeScoped && activeScoped.model && activeScoped.model !== 'Unknown') {
        rows.push({
          kind: 'weekly_scoped',
          title: 'Weekly \u00B7 ' + activeScoped.model,
          pct: Math.min(100, Math.max(0, Number(activeScoped.pct) || 0)),
          resetsAtMs: activeScoped.resetsAtMs || weeklyAll.resetsAtMs || null,
          severity: activeScoped.severity || getSeverity(activeScoped.pct),
          hint: '',
        });
      }
    }
    const peakPct = Math.max(rows[0].pct, rows[1].pct);
    return {
      source: 'local-fallback',
      planLabel: base.planLabel || 'Local',
      rows: rows,
      peakPct: peakPct,
      peakSeverity: getSeverity(peakPct),
    };
  }

  function createSvgIcon(kind, cls) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 12 12');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('class', cls);
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '1.4');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    if (kind === 'caret') {
      path.setAttribute('d', 'M4.5 2.5L8 6L4.5 9.5');
    } else {
      path.setAttribute('d', 'M2.5 6H9.5M6.5 3L9.5 6L6.5 9');
    }
    svg.appendChild(path);
    return svg;
  }

  function clearCloseTimer() {
    if (closeTimer) {
      clearTimeout(closeTimer);
      closeTimer = 0;
    }
  }

  function scheduleClose() {
    clearCloseTimer();
    if (pinned) return;
    closeTimer = setTimeout(function () {
      closeTimer = 0;
      if (!pinned) {
        openState = false;
        positionAndShowTooltip();
      }
    }, 120);
  }

  function normalizeExistingTooltip(tip) {
    if (!tip) return;
    const rows = tip.querySelectorAll('.ag-metrics-row, .ag-metrics-row-split, [data-ag-metrics-row="1"], :scope > div');
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (row.classList.contains('ag-metrics-bar') || row.classList.contains('ag-metrics-divider')) continue;
      const children = row.children;
      if (children.length >= 2) {
        row.setAttribute('data-ag-metrics-row', '1');
        if (!row.classList.contains('ag-metrics-row') && !row.classList.contains('ag-metrics-row-split')) {
          row.classList.add('ag-metrics-row');
        }
        const first = children[0];
        if (first && !first.classList.contains('ag-metrics-label') && !first.classList.contains('ag-metrics-sublabel')) {
          first.classList.add('ag-metrics-label');
        }
      }
    }
  }

  function positionPill() {
    if (!createdPill || hasNativeBar || !pillEl || !isSkinActive()) return;
    const pRect = pillEl.getBoundingClientRect();
    const pillW = Math.round(pRect.width || pillEl.offsetWidth || 0);
    const pillH = Math.round(pRect.height || pillEl.offsetHeight || 22);
    if (pillW <= 0) return;

    const mainBody = document.querySelector('[data-main-content-body]');
    const mainRect = mainBody && mainBody.getBoundingClientRect().height > 0
      ? mainBody.getBoundingClientRect()
      : { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };

    const comp = typeof findActiveComposer === 'function' ? findActiveComposer() : null;
    const compRect = comp && comp.rect
      ? comp.rect
      : (comp && typeof comp.getBoundingClientRect === 'function' ? comp.getBoundingClientRect() : null);

    let left;
    let top;
    if (compRect && compRect.height > 0 && compRect.bottom >= mainRect.bottom - 56) {
      left = Math.round(Math.min(mainRect.right - pillW - 12, Math.max(mainRect.left + 12, compRect.right - pillW)));
      top = Math.round(Math.min(mainRect.bottom - pillH - 3, compRect.bottom + 4));
    } else {
      left = Math.round(mainRect.right - pillW - 16);
      top = Math.round(mainRect.bottom - pillH - 8);
    }

    const nextLeft = left + 'px';
    const nextTop = top + 'px';
    if (pillEl.style.left !== nextLeft) pillEl.style.left = nextLeft;
    if (pillEl.style.top !== nextTop) pillEl.style.top = nextTop;
    if (pillEl.style.right !== 'auto') pillEl.style.right = 'auto';
    if (pillEl.style.bottom !== 'auto') pillEl.style.bottom = 'auto';
  }

  function buildStandaloneUi() {
    const bar = document.querySelector('[data-testid="status-bar"], .agy-status-bar, footer');
    hasNativeBar = Boolean(bar);
    pillEl = document.querySelector('.ag-live-metrics-pill');
    tooltipEl = document.querySelector('#ag-live-metrics-tooltip');

    if (!pillEl) {
      createdPill = true;
      lastPillRenderKey = '';
      pillEl = document.createElement('button');
      pillEl.type = 'button';
      pillEl.className = 'ag-live-metrics-pill';
      markPluginEl(pillEl);
      pillEl.style.position = hasNativeBar ? 'relative' : 'fixed';
      if (!hasNativeBar) {
        pillEl.style.zIndex = '22';
        document.body.appendChild(pillEl);
      } else {
        bar.appendChild(pillEl);
      }
      registry.onCleanup(function () {
        clearCloseTimer();
        if (createdPill && pillEl && pillEl.parentNode) pillEl.remove();
      });
    }

    if (!tooltipEl) {
      createdTooltip = true;
      lastTooltipRenderKey = '';
      tooltipEl = document.createElement('div');
      tooltipEl.id = 'ag-live-metrics-tooltip';
      markPluginEl(tooltipEl);
      tooltipEl.style.position = 'fixed';
      tooltipEl.style.zIndex = '40';
      tooltipEl.style.display = 'none';
      document.body.appendChild(tooltipEl);
      registry.onCleanup(function () {
        if (createdTooltip && tooltipEl && tooltipEl.parentNode) tooltipEl.remove();
      });
    } else {
      normalizeExistingTooltip(tooltipEl);
    }

    if (createdPill) {
      registry.addListener(pillEl, 'mouseenter', function () {
        clearCloseTimer();
        openState = true;
        positionAndShowTooltip();
      });
      registry.addListener(pillEl, 'mouseleave', function () {
        scheduleClose();
      });
      if (createdTooltip && tooltipEl) {
        registry.addListener(tooltipEl, 'mouseenter', function () {
          clearCloseTimer();
        });
        registry.addListener(tooltipEl, 'mouseleave', function () {
          scheduleClose();
        });
        registry.addListener(tooltipEl, 'mousedown', function (e) {
          e.stopPropagation();
          clearCloseTimer();
        });
      }
      registry.addListener(pillEl, 'click', function (e) {
        e.stopPropagation();
        clearCloseTimer();
        pinned = !pinned;
        openState = pinned;
        positionAndShowTooltip();
      });
      registry.addListener(document, 'keydown', function (e) {
        if (e.key === 'Escape' && (openState || pinned)) {
          pinned = false;
          openState = false;
          positionAndShowTooltip();
        }
      });
      registry.addListener(document, 'mousedown', function (e) {
        if (!openState && !pinned) return;
        const target = e.target;
        if (pillEl && pillEl.contains(target)) return;
        if (tooltipEl && tooltipEl.contains(target)) return;
        pinned = false;
        openState = false;
        positionAndShowTooltip();
      });
      registry.addListener(window, 'resize', function () {
        positionPill();
        positionAndShowTooltip();
      });
    }
  }

  function makeRow(labelText, valueEl, rightPairLabel, rightPairVal) {
    const row = document.createElement('div');
    row.className = rightPairLabel ? 'ag-metrics-row-split' : 'ag-metrics-row';
    row.setAttribute('data-ag-metrics-row', '1');

    const lbl = document.createElement('span');
    lbl.className = 'ag-metrics-label';
    lbl.textContent = labelText;
    row.appendChild(lbl);

    if (rightPairLabel) {
      const pair = document.createElement('span');
      pair.className = 'ag-metrics-pair';
      pair.appendChild(valueEl);

      const subLbl = document.createElement('span');
      subLbl.className = 'ag-metrics-sublabel';
      subLbl.textContent = rightPairLabel;
      pair.appendChild(subLbl);

      const subVal = document.createElement('span');
      subVal.className = 'ag-metrics-val';
      subVal.textContent = rightPairVal;
      pair.appendChild(subVal);

      row.appendChild(pair);
    } else {
      row.appendChild(valueEl);
    }
    return row;
  }

  function makeLimitRow(title, resetText, pctVal, severity, limitKind, hintTitle) {
    const row = document.createElement('div');
    row.className = 'ag-usage-limit-row';
    row.setAttribute('data-ag-limit-kind', limitKind);
    if (hintTitle) row.title = hintTitle;

    const top = document.createElement('div');
    top.className = 'ag-usage-limit-top';

    const name = document.createElement('span');
    name.className = 'ag-usage-limit-name';
    name.textContent = title;
    top.appendChild(name);

    const meta = document.createElement('span');
    meta.className = 'ag-usage-limit-meta';

    if (resetText) {
      const resetSpan = document.createElement('span');
      resetSpan.textContent = resetText;
      meta.appendChild(resetSpan);
    }

    const pctRounded = Math.round(Math.min(100, Math.max(0, Number(pctVal) || 0)));
    const pctSpan = document.createElement('span');
    pctSpan.className = 'ag-usage-limit-pct';
    pctSpan.setAttribute('data-severity', severity || getSeverity(pctRounded));
    pctSpan.textContent = pctRounded + '%';
    meta.appendChild(pctSpan);

    top.appendChild(meta);
    row.appendChild(top);

    const track = document.createElement('div');
    track.className = 'ag-usage-limit-track';
    track.setAttribute('role', 'progressbar');
    track.setAttribute('aria-label', title);
    track.setAttribute('aria-valuenow', String(pctRounded));
    track.setAttribute('aria-valuemin', '0');
    track.setAttribute('aria-valuemax', '100');

    const fill = document.createElement('div');
    fill.className = 'ag-usage-bar-fill';
    fill.setAttribute('data-usage-bar-fill', '');
    fill.setAttribute('data-severity', severity || getSeverity(pctRounded));
    fill.style.width = Math.min(100, Math.max(0, Number(pctVal) || 0)).toFixed(1) + '%';
    track.appendChild(fill);
    row.appendChild(track);

    return row;
  }

  function makeBreakdownRow(color, name, tokens, maxTokens, isFree) {
    const row = document.createElement('div');
    row.className = 'ag-usage-breakdown-row';

    const swatch = document.createElement('span');
    swatch.className = 'ag-usage-swatch';
    swatch.style.backgroundColor = color;
    swatch.setAttribute('aria-hidden', 'true');
    row.appendChild(swatch);

    const nameEl = document.createElement('span');
    nameEl.className = 'ag-usage-breakdown-name';
    nameEl.textContent = name;
    row.appendChild(nameEl);

    const tokEl = document.createElement('span');
    tokEl.className = 'ag-usage-breakdown-tok';
    tokEl.textContent = formatClaudeCompact(tokens);
    row.appendChild(tokEl);

    const pctEl = document.createElement('span');
    pctEl.className = 'ag-usage-breakdown-pct';
    if (isFree) {
      pctEl.textContent = '\u2014';
    } else {
      const pct = maxTokens > 0 ? (tokens / maxTokens) * 100 : 0;
      pctEl.textContent = pct.toFixed(1) + '%';
    }
    row.appendChild(pctEl);

    return row;
  }

  function renderPillAndTooltip() {
    if (!pillEl) return;
    if (!isSkinActive()) {
      if (createdPill) pillEl.style.display = 'none';
      if (createdTooltip && tooltipEl) tooltipEl.style.display = 'none';
      return;
    }
    if (createdPill) pillEl.style.display = '';

    const s = resolveActiveSession();
    const quota = resolveUsageDisplay(s.model);
    const fiveHourRow = quota.rows[0] || { pct: 0 };
    const weeklyRow = quota.rows[1] || { pct: 0 };
    const contextPct = Math.min(100, Math.max(0, Number(s.contextPct) || 0));
    const peakAllPct = Math.max(contextPct, Number(quota.peakPct) || 0);
    const ringSeverity = getSeverity(peakAllPct);

    if (createdPill) {
      const ringPct = contextPct > 0 ? contextPct : (Number(quota.peakPct) || 0);
      const pillKey = [
        s.sessionId || '',
        s.isEmpty ? '1' : '0',
        s.model,
        contextPct.toFixed(1),
        ringPct.toFixed(1),
        ringSeverity,
        Math.round(fiveHourRow.pct || 0),
        Math.round(weeklyRow.pct || 0),
      ].join('|');

      if (pillKey !== lastPillRenderKey || !pillEl.firstChild) {
        const r = 6;
        const c = 2 * Math.PI * r;
        const offset = c * (1 - ringPct / 100);
        while (pillEl.firstChild) pillEl.removeChild(pillEl.firstChild);

        pillEl.setAttribute(
          'aria-label',
          'View usage limits \u00B7 ' + Math.round(contextPct) + '% context \u00B7 5h ' + Math.round(fiveHourRow.pct || 0) + '% \u00B7 7d ' + Math.round(weeklyRow.pct || 0) + '%',
        );

        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('viewBox', '0 0 14 14');
        svg.setAttribute('class', 'ag-live-metrics-ring');
        svg.setAttribute('aria-hidden', 'true');

        const track = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        track.setAttribute('cx', '7');
        track.setAttribute('cy', '7');
        track.setAttribute('r', String(r));
        track.setAttribute('class', 'ag-live-metrics-ring-track');

        const fill = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        fill.setAttribute('cx', '7');
        fill.setAttribute('cy', '7');
        fill.setAttribute('r', String(r));
        fill.setAttribute('stroke-dasharray', c.toFixed(2));
        fill.setAttribute('stroke-dashoffset', offset.toFixed(2));
        fill.setAttribute('data-severity', ringSeverity);
        fill.setAttribute('class', 'ag-live-metrics-ring-fill');

        svg.appendChild(track);
        svg.appendChild(fill);
        pillEl.appendChild(svg);

        const modelSpan = document.createElement('span');
        modelSpan.textContent = s.model;
        pillEl.appendChild(modelSpan);

        const sepSpan = document.createElement('span');
        sepSpan.className = 'ag-live-metrics-sep';
        sepSpan.textContent = '\u00B7';
        pillEl.appendChild(sepSpan);

        const pctSpan = document.createElement('span');
        pctSpan.className = 'ag-live-metrics-pct';
        pctSpan.textContent = contextPct.toFixed(1) + '%';
        pillEl.appendChild(pctSpan);

        lastPillRenderKey = pillKey;
      }

      positionPill();
    }

    if (createdTooltip && tooltipEl) {
      const nowMs = Date.now();
      const ctxTokens = Math.max(0, Number(s.contextTokens) || 0);
      const ctxWindow = Math.max(1, Number(s.contextWindow) || 200000);
      const ctxRounded = Math.round(contextPct);
      const ctxSeverity = getSeverity(contextPct);
      const ctxSummary = formatClaudeCompact(ctxTokens) + ' / ' + formatClaudeCompact(ctxWindow) + ' (' + ctxRounded + '%)';

      const inTok = Math.max(0, Number(s.lastInputTokens) || 0);
      const cacheTok = Math.max(0, Number(s.lastCacheReadTokens) || 0);
      const thinkTok = Math.max(0, Number(s.lastThinkingTokens) || 0);
      let respTok = Math.max(0, Number(s.lastResponseTokens) || 0);
      const outTok = Math.max(0, Number(s.lastOutputTokens) || 0);
      if (thinkTok + respTok === 0 && outTok > 0) {
        respTok = outTok;
      }
      const freeTok = Math.max(0, ctxWindow - ctxTokens);
      const lastHitRate = Number(s.lastCacheHitRate !== undefined ? s.lastCacheHitRate : s.cacheHitRate) || 0;
      const sessionHitRate = Number(s.cacheHitRate) || 0;
      const cacheHitStr = (lastHitRate * 100).toFixed(1) + '%';
      const sessionCacheStr = (sessionHitRate * 100).toFixed(1) + '%';
      const activeCacheTier = s.lastCacheTier || s.cacheTier || 'low';

      const rowDisplays = quota.rows.map(function (r) {
        const pctNum = Math.min(100, Math.max(0, Number(r.pct) || 0));
        return {
          kind: r.kind,
          title: r.title,
          pct: pctNum,
          pctRounded: Math.round(pctNum),
          pctWidth: pctNum.toFixed(1),
          severity: r.severity || getSeverity(pctNum),
          hint: r.hint || '',
          resetText: formatResetTime(r.resetsAtMs, nowMs),
        };
      });

      const tooltipKey = [
        s.sessionId || '',
        s.isEmpty ? '1' : '0',
        quota.source || 'local-fallback',
        quota.planLabel || 'Local',
        ctxExpanded ? '1' : '0',
        ctxSummary,
        contextPct.toFixed(1),
        ctxSeverity,
        ctxExpanded && !s.isEmpty ? [inTok, cacheTok, thinkTok, respTok, freeTok, cacheHitStr, sessionCacheStr, activeCacheTier].join('/') : '',
        rowDisplays.map(function (r) {
          return [r.kind, r.title, r.resetText, r.pctRounded, r.pctWidth, r.severity, r.hint].join(':');
        }).join(';'),
      ].join('|');

      if (tooltipKey === lastTooltipRenderKey && tooltipEl.firstChild) {
        return;
      }

      tooltipEl.setAttribute('data-ag-claude-popover', '1');
      tooltipEl.setAttribute('data-ag-quota-source', quota.source || 'local-fallback');
      while (tooltipEl.firstChild) tooltipEl.removeChild(tooltipEl.firstChild);

      // Section 1: Context window
      const ctxSec = document.createElement('div');
      ctxSec.className = 'ag-usage-section';

      const ctxBtn = document.createElement('button');
      ctxBtn.type = 'button';
      ctxBtn.className = 'ag-usage-ctx-toggle';
      ctxBtn.setAttribute('aria-expanded', ctxExpanded ? 'true' : 'false');

      const ctxLbl = document.createElement('span');
      ctxLbl.textContent = 'Context window';
      ctxBtn.appendChild(ctxLbl);

      const ctxSum = document.createElement('span');
      ctxSum.className = 'ag-usage-ctx-summary';
      ctxSum.textContent = ctxSummary;
      ctxBtn.appendChild(ctxSum);

      ctxBtn.appendChild(createSvgIcon('caret', 'ag-usage-caret'));
      ctxBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        clearCloseTimer();
        ctxExpanded = !ctxExpanded;
        pinned = true;
        openState = true;
        renderPillAndTooltip();
        positionAndShowTooltip();
      });
      ctxSec.appendChild(ctxBtn);

      const ctxBarWrap = document.createElement('div');
      ctxBarWrap.className = 'ag-usage-ctx-bar-wrap';
      const ctxTrack = document.createElement('div');
      ctxTrack.className = 'ag-usage-ctx-track';
      ctxTrack.setAttribute('role', 'progressbar');
      ctxTrack.setAttribute('aria-label', 'Context window');
      ctxTrack.setAttribute('aria-valuenow', String(ctxRounded));
      ctxTrack.setAttribute('aria-valuemin', '0');
      ctxTrack.setAttribute('aria-valuemax', '100');
      const ctxFill = document.createElement('div');
      ctxFill.className = 'ag-usage-bar-fill';
      ctxFill.setAttribute('data-severity', ctxSeverity);
      ctxFill.style.width = contextPct.toFixed(1) + '%';
      ctxTrack.appendChild(ctxFill);
      ctxBarWrap.appendChild(ctxTrack);
      ctxSec.appendChild(ctxBarWrap);

      if (ctxExpanded) {
        if (s.isEmpty) {
          const emptyHint = document.createElement('div');
          emptyHint.className = 'ag-usage-empty-hint';
          emptyHint.textContent = 'Send a message to see context usage.';
          ctxSec.appendChild(emptyHint);
        } else {
          const bd = document.createElement('div');
          bd.className = 'ag-usage-ctx-breakdown';

          if (inTok > 0) bd.appendChild(makeBreakdownRow('#3987E5', 'Prompt (fresh)', inTok, ctxWindow, false));
          if (cacheTok > 0) bd.appendChild(makeBreakdownRow('#D97757', 'Cache read', cacheTok, ctxWindow, false));
          if (thinkTok > 0) bd.appendChild(makeBreakdownRow('#9B72CF', 'Thinking', thinkTok, ctxWindow, false));
          if (respTok > 0) bd.appendChild(makeBreakdownRow('#0F7E5C', 'Response', respTok, ctxWindow, false));
          bd.appendChild(makeBreakdownRow('var(--cds-chart-reference-tint)', 'Free space', freeTok, ctxWindow, true));

          const cacheMeta = document.createElement('div');
          cacheMeta.className = 'ag-usage-cache-meta';
          const cLeft = document.createElement('span');
          cLeft.textContent = 'Cache hit';
          cacheMeta.appendChild(cLeft);

          const cRight = document.createElement('span');
          cRight.className = 'ag-usage-cache-right';
          const badge = document.createElement('span');
          badge.className = 'ag-cache-badge';
          badge.setAttribute('data-tier', activeCacheTier);
          badge.textContent = cacheHitStr;
          cRight.appendChild(badge);

          const avgSpan = document.createElement('span');
          avgSpan.textContent = 'Session ' + sessionCacheStr;
          cRight.appendChild(avgSpan);
          cacheMeta.appendChild(cRight);
          bd.appendChild(cacheMeta);

          ctxSec.appendChild(bd);
        }
      }

      tooltipEl.appendChild(ctxSec);

      const divider = document.createElement('div');
      divider.className = 'ag-usage-divider';
      tooltipEl.appendChild(divider);

      // Section 2: Plan usage limits (5-hour limit & Weekly limits from official Antigravity store)
      const planSec = document.createElement('div');
      planSec.className = 'ag-usage-section';

      const planHead = document.createElement('div');
      planHead.className = 'ag-usage-plan-head';
      const planTitle = document.createElement('span');
      planTitle.textContent = 'Plan usage limits \u00B7 ' + (quota.planLabel || 'Local');
      planHead.appendChild(planTitle);

      const seeAllBtn = document.createElement('button');
      seeAllBtn.type = 'button';
      seeAllBtn.className = 'ag-usage-see-all';
      seeAllBtn.title = 'Open Antigravity Model & Usage menu';
      const seeAllText = document.createElement('span');
      seeAllText.textContent = 'See all';
      seeAllBtn.appendChild(seeAllText);
      seeAllBtn.appendChild(createSvgIcon('arrow', 'ag-usage-arrow'));
      seeAllBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        clearCloseTimer();
        pinned = false;
        openState = false;
        positionAndShowTooltip();
        const modelBtn = document.querySelector('[data-testid="model-selector-trigger"]');
        if (modelBtn && typeof modelBtn.click === 'function') {
          modelBtn.click();
        }
      });
      planHead.appendChild(seeAllBtn);
      planSec.appendChild(planHead);

      const list = document.createElement('div');
      list.className = 'ag-usage-limits-list';

      for (let i = 0; i < rowDisplays.length; i++) {
        const row = rowDisplays[i];
        list.appendChild(
          makeLimitRow(
            row.title,
            row.resetText,
            row.pct,
            row.severity,
            row.kind,
            row.hint,
          ),
        );
      }

      planSec.appendChild(list);
      tooltipEl.appendChild(planSec);
      lastTooltipRenderKey = tooltipKey;
    } else if (tooltipEl) {
      normalizeExistingTooltip(tooltipEl);
    }
  }

  function positionAndShowTooltip() {
    if (!pillEl) return;
    if (openState && isSkinActive()) {
      if (pillEl.getAttribute('data-open') !== '1') pillEl.setAttribute('data-open', '1');
    } else {
      if (pillEl.hasAttribute('data-open')) pillEl.removeAttribute('data-open');
    }
    if (!createdTooltip || !tooltipEl) return;
    if (!openState || !isSkinActive()) {
      if (tooltipEl.style.display !== 'none') tooltipEl.style.display = 'none';
      return;
    }
    const pRect = pillEl.getBoundingClientRect();
    if (tooltipEl.style.display !== 'block') tooltipEl.style.display = 'block';
    const tRect = tooltipEl.getBoundingClientRect();
    const rawLeft = pRect.right > window.innerWidth * 0.5 ? pRect.right - tRect.width : pRect.left;
    const left = Math.min(window.innerWidth - tRect.width - 12, Math.max(12, rawLeft));
    const top = Math.max(12, pRect.top - tRect.height - 8);
    const nextLeft = Math.round(left) + 'px';
    const nextTop = Math.round(top) + 'px';
    if (tooltipEl.style.left !== nextLeft) tooltipEl.style.left = nextLeft;
    if (tooltipEl.style.top !== nextTop) tooltipEl.style.top = nextTop;
  }

  function setData(nextData) {
    if (!nextData) return;
    let changed = false;
    if (nextData.liveSession) {
      live = nextData.liveSession;
      changed = true;
    }
    if (nextData.sessionsById) {
      sessionsById = nextData.sessionsById;
      changed = true;
    }
    if (nextData.usageLimits) {
      usageLimits = nextData.usageLimits;
      changed = true;
    }
    if (changed) {
      renderPillAndTooltip();
      positionAndShowTooltip();
    }
  }

  buildStandaloneUi();
  ensureStoreSubscription();
  renderPillAndTooltip();

  return {
    sync: function () {
      if (!pillEl || !pillEl.isConnected) buildStandaloneUi();
      ensureStoreSubscription();
      renderPillAndTooltip();
      positionPill();
      positionAndShowTooltip();
    },
    setData: setData,
  };
}
