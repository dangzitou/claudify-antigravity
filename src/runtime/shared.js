// shared.js — Shared DOM guards, cleanup registry, composer lookup & helpers

function markPluginEl(el) {
  if (!el || !el.setAttribute) return el;
  el.setAttribute('data-ag-plugin-ui', '1');
  el.setAttribute('data-ag-no-i18n', '1');
  return el;
}

function safeRun(label, fn) {
  try {
    return fn();
  } catch (err) {
    if (typeof console !== 'undefined' && console.warn) {
      console.warn('[ag-claude-skin]', label, err);
    }
    return undefined;
  }
}

function isElementVisible(el) {
  if (!el || !el.isConnected) return false;
  if (el.getClientRects().length === 0) return false;
  const style = window.getComputedStyle(el);
  if (!style) return false;
  if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
    return false;
  }
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function isModalOpen() {
  const dialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"]');
  for (let i = 0; i < dialogs.length; i++) {
    if (isElementVisible(dialogs[i])) return true;
  }
  return false;
}

function isSkinActive() {
  const root = document.documentElement;
  if (!root) return false;
  if (root.hasAttribute('data-ag-disabled')) return false;
  if (root.getAttribute('data-ag-preset') === 'native') return false;
  return true;
}

function syncWindowHiddenAttr() {
  const root = document.documentElement;
  if (!root) return;
  if (document.hidden) {
    root.setAttribute('data-ag-window-hidden', '1');
  } else {
    root.removeAttribute('data-ag-window-hidden');
  }
}

function syncThemeAttr() {
  const root = document.documentElement;
  const body = document.body;
  if (!root) return;
  const preset = root.getAttribute('data-ag-preset');
  if (preset === 'claude-warm') {
    root.setAttribute('data-ag-theme', 'dark');
    return;
  }
  if (preset === 'absolutely') {
    root.setAttribute('data-ag-theme', 'light');
    return;
  }
  if (
    root.classList.contains('dark') ||
    root.getAttribute('data-theme') === 'dark' ||
    root.style.colorScheme === 'dark' ||
    (body && (body.classList.contains('dark') || body.classList.contains('theme-dark') || body.classList.contains('dark-theme')))
  ) {
    root.setAttribute('data-ag-theme', 'dark');
    return;
  }
  if (
    root.getAttribute('data-theme') === 'light' ||
    root.style.colorScheme === 'light' ||
    (body && (body.classList.contains('light') || body.classList.contains('theme-light') || body.classList.contains('light-theme')))
  ) {
    root.setAttribute('data-ag-theme', 'light');
    return;
  }
  const bg = window.getComputedStyle(body || root).backgroundColor || '';
  const m = /^rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(bg);
  if (m) {
    const lum = (0.2126 * Number(m[1]) + 0.7152 * Number(m[2]) + 0.0722 * Number(m[3])) / 255;
    if (lum < 0.45) {
      root.setAttribute('data-ag-theme', 'dark');
      return;
    }
  }
  if (!root.hasAttribute('data-ag-theme')) {
    const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    root.setAttribute('data-ag-theme', prefersDark ? 'dark' : 'light');
  }
}

function findActiveComposer() {
  const selectors = [
    '.surface-composer-card',
    '.surface-composer',
    '[data-testid="agent-input-box"]',
    '[data-testid="composer"]',
    '[data-testid="chat-input-container"]',
    '.agy-composer',
    'form:has(textarea)',
  ];
  for (let i = 0; i < selectors.length; i++) {
    let nodes;
    try {
      nodes = document.querySelectorAll(selectors[i]);
    } catch {
      continue;
    }
    for (let j = 0; j < nodes.length; j++) {
      const el = nodes[j];
      if (!isElementVisible(el)) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width >= 180 && rect.height >= 32) {
        return { el, rect };
      }
    }
  }
  const inputs = document.querySelectorAll('textarea, [data-lexical-editor="true"], [contenteditable="true"].ProseMirror');
  for (let i = 0; i < inputs.length; i++) {
    const inp = inputs[i];
    if (!isElementVisible(inp)) continue;
    const container = inp.closest('.surface-composer-card, .surface-composer, [data-testid="agent-input-box"], .agy-composer, [data-testid="composer"], [data-testid="chat-input-container"], form') || inp;
    if (!isElementVisible(container)) continue;
    const rect = container.getBoundingClientRect();
    if (rect.width >= 180 && rect.height >= 32) {
      return { el: container, rect };
    }
  }
  return null;
}

function detectLocale() {
  const lang = String(
    document.documentElement.lang ||
      navigator.language ||
      'en',
  ).toLowerCase();
  return lang.startsWith('zh') ? 'zh-CN' : 'en';
}

function formatCompactTokens(n) {
  const v = Math.max(0, Number(n) || 0);
  if (v >= 1e9) return (v / 1e9).toFixed(2) + 'B';
  if (v >= 1e6) return (v / 1e6).toFixed(2) + 'M';
  if (v >= 1e3) return (v / 1e3).toFixed(1) + 'K';
  return String(Math.round(v));
}

function clampTooltipX(rawX, tipW, wrapW) {
  const half = Math.max(0, Number(tipW) || 0) / 2;
  const width = Math.max(0, Number(wrapW) || 0);
  if (width <= 0) return 0;
  if (width <= half * 2) return width / 2;
  const x = Number.isFinite(Number(rawX)) ? Number(rawX) : width / 2;
  return Math.min(width - half, Math.max(half, x));
}

function shouldEnableDashboardScroll(scrollH, maxH) {
  const s = Number(scrollH);
  const m = Number(maxH);
  if (!Number.isFinite(s) || !Number.isFinite(m) || m <= 0) return false;
  return s > m + 2;
}

let _cachedAgReduxStore = null;

function isTargetAgReduxStore(cand) {
  if (!cand || typeof cand !== 'object' || typeof cand.getState !== 'function') return false;
  try {
    const st = cand.getState();
    return Boolean(
      st &&
      typeof st === 'object' &&
      ('modelQuotaApi' in st || 'userStatus' in st || 'conversation' in st),
    );
  } catch {
    return false;
  }
}

function findAntigravityReduxStore() {
  if (_cachedAgReduxStore && typeof _cachedAgReduxStore.getState === 'function') {
    return _cachedAgReduxStore;
  }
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
        const directCands = [
          cur.memoizedProps && cur.memoizedProps.store,
          cur.memoizedProps && cur.memoizedProps.value && cur.memoizedProps.value.store,
          cur.stateNode && cur.stateNode.store,
        ];
        for (let d = 0; d < directCands.length; d++) {
          if (isTargetAgReduxStore(directCands[d])) {
            _cachedAgReduxStore = directCands[d];
            return _cachedAgReduxStore;
          }
        }
        let h = cur.memoizedState;
        let hi = 0;
        while (h && hi < 36) {
          const ms = h.memoizedState;
          if (ms && typeof ms === 'object') {
            const cands = [ms.store, ms.value && ms.value.store, ms];
            if (Array.isArray(ms)) {
              const flat = typeof ms.flat === 'function' ? ms.flat(2) : ms;
              for (let f = 0; f < flat.length; f++) cands.push(flat[f]);
            }
            for (let i = 0; i < cands.length; i++) {
              if (isTargetAgReduxStore(cands[i])) {
                _cachedAgReduxStore = cands[i];
                return _cachedAgReduxStore;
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

function extractFirstNameToken(rawName) {
  const trimmed = String(rawName || '').trim();
  if (!trimmed) return '';
  if (/\s/.test(trimmed)) {
    const parts = trimmed.split(/\s+/);
    return parts[0] || trimmed;
  }
  return trimmed;
}

function getAntigravityUserFirstName(nativeGreetingText) {
  try {
    const store = findAntigravityReduxStore();
    if (store && typeof store.getState === 'function') {
      const st = store.getState();
      const us = st && st.userStatus;
      if (us && typeof us === 'object') {
        const name = us.name || us.displayName;
        const first = extractFirstNameToken(name);
        if (first) return first;
      }
    }
  } catch {}
  const txt = String(nativeGreetingText || '').trim();
  if (txt) {
    const m = /^(?:Welcome back|Hello|Hi|Hey|Good to see you|Good (?:morning|afternoon|evening)),\s*([^.,!?，。！？\n]+)/i.exec(txt);
    if (m && m[1]) {
      const first = extractFirstNameToken(m[1]);
      if (first) return first;
    }
  }
  return '';
}

function cleanupStaleDom() {
  const ids = ['#ag-clawd-mascot'];
  for (let i = 0; i < ids.length; i++) {
    const nodes = document.querySelectorAll(ids[i]);
    for (let j = 0; j < nodes.length; j++) nodes[j].remove();
  }
  const selectors = [
    '[data-ag-home-dashboard="1"]',
    '[data-ag-wait-overlay="1"]',
    '[data-ag-plugin-ui="1"]',
    '.ag-claude-greeting-text',
  ];
  for (let i = 0; i < selectors.length; i++) {
    const nodes = document.querySelectorAll(selectors[i]);
    for (let j = 0; j < nodes.length; j++) {
      if (nodes[j].id === 'ag-claude-skin-css' || nodes[j].id === 'ag-claude-local-fonts') continue;
      nodes[j].remove();
    }
  }
  const waitTargets = document.querySelectorAll('[data-ag-wait-target]');
  for (let i = 0; i < waitTargets.length; i++) {
    waitTargets[i].removeAttribute('data-ag-wait-target');
    waitTargets[i].removeAttribute('data-ag-wait-id');
  }
  const greetingHosts = document.querySelectorAll('[data-ag-claude-greeting]');
  for (let i = 0; i < greetingHosts.length; i++) {
    greetingHosts[i].removeAttribute('data-ag-claude-greeting');
  }
  const spacers = document.querySelectorAll('[data-ag-greeting-spacer]');
  for (let i = 0; i < spacers.length; i++) {
    spacers[i].removeAttribute('data-ag-greeting-spacer');
  }
  const metricRows = document.querySelectorAll('[data-ag-metrics-row]');
  for (let i = 0; i < metricRows.length; i++) {
    metricRows[i].removeAttribute('data-ag-metrics-row');
  }
  if (document.documentElement) {
    document.documentElement.removeAttribute('data-ag-window-hidden');
  }
}

function createCleanupRegistry() {
  const fns = [];
  let cleaned = false;

  function onCleanup(fn) {
    if (typeof fn !== 'function') return fn;
    if (cleaned) {
      safeRun('lateCleanup', fn);
      return fn;
    }
    fns.push(fn);
    return fn;
  }

  function addListener(target, type, handler, options) {
    if (!target || !target.addEventListener) return;
    target.addEventListener(type, handler, options);
    onCleanup(function () {
      target.removeEventListener(type, handler, options);
    });
  }

  function setIntervalTracked(fn, ms) {
    const id = window.setInterval(function () {
      safeRun('interval', fn);
    }, ms);
    onCleanup(function () {
      window.clearInterval(id);
    });
    return id;
  }

  function setTimeoutTracked(fn, ms) {
    const id = window.setTimeout(function () {
      safeRun('timeout', fn);
    }, ms);
    onCleanup(function () {
      window.clearTimeout(id);
    });
    return id;
  }

  function observeResize(el, cb) {
    if (typeof ResizeObserver === 'undefined' || !el) return null;
    const ro = new ResizeObserver(function (entries) {
      safeRun('resizeObserver', function () {
        cb(entries);
      });
    });
    ro.observe(el);
    onCleanup(function () {
      ro.disconnect();
    });
    return ro;
  }

  function runCleanup() {
    if (cleaned) return;
    cleaned = true;
    while (fns.length > 0) {
      const fn = fns.pop();
      safeRun('onCleanup', fn);
    }
  }

  return {
    onCleanup,
    addListener,
    setIntervalTracked,
    setTimeoutTracked,
    observeResize,
    runCleanup,
  };
}
