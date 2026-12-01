// index.js — Entry point for Antigravity Claude Theme runtime
// Pitfall #1: idempotent cleanup of previous instance & stale DOM on every hot reload.

(function bootstrapAntigravityClaudeSkin() {
  if (window.__agClaudeSkin && typeof window.__agClaudeSkin.cleanup === 'function') {
    safeRun('prevCleanup', window.__agClaudeSkin.cleanup);
  }
  safeRun('cleanupStaleDom', cleanupStaleDom);

  const generation = (Number(window.__agSkinGeneration) || 0) + 1;
  window.__agSkinGeneration = generation;

  const registry = createCleanupRegistry();
  syncThemeAttr();
  syncWindowHiddenAttr();

  const initialData = window.__agClaudeSkinData || null;
  let clawd = null;
  let waitLoader = null;
  let dashboard = null;
  let metrics = null;

  function syncAll() {
    syncThemeAttr();
    syncWindowHiddenAttr();
    if (clawd && clawd.sync) safeRun('clawd.sync', clawd.sync);
    if (waitLoader && waitLoader.sync) safeRun('waitLoader.sync', waitLoader.sync);
    if (dashboard && dashboard.sync) safeRun('dashboard.sync', dashboard.sync);
    if (metrics && metrics.sync) safeRun('metrics.sync', metrics.sync);
  }

  function setData(payload) {
    window.__agClaudeSkinData = payload;
    if (dashboard && dashboard.setData) safeRun('dashboard.setData', function () { dashboard.setData(payload); });
    if (metrics && metrics.setData) safeRun('metrics.setData', function () { metrics.setData(payload); });
  }

  function setPreset(preset) {
    const root = document.documentElement;
    if (!root) return;
    if (!preset || preset === 'auto') {
      root.removeAttribute('data-ag-preset');
      root.removeAttribute('data-ag-disabled');
    } else if (preset === 'disabled') {
      root.setAttribute('data-ag-disabled', '1');
    } else {
      root.removeAttribute('data-ag-disabled');
      root.setAttribute('data-ag-preset', String(preset));
    }
    syncAll();
  }

  function cleanup() {
    registry.runCleanup();
    cleanupStaleDom();
    if (window.__agClaudeSkin && window.__agClaudeSkin.cleanup === cleanup) {
      try {
        delete window.__agClaudeSkin;
      } catch {
        window.__agClaudeSkin = undefined;
      }
    }
  }

  window.__agClaudeSkin = {
    version: '1.0.0',
    generation: generation,
    sync: syncAll,
    setData: setData,
    setPreset: setPreset,
    cleanup: cleanup,
  };

  clawd = safeRun('createClawdMascot', function () { return createClawdMascot(registry); }) || null;
  waitLoader = safeRun('createWaitLoader', function () { return createWaitLoader(registry); }) || null;
  dashboard = safeRun('createHomeDashboard', function () { return createHomeDashboard(registry, initialData); }) || null;
  metrics = safeRun('createMetricsPopover', function () { return createMetricsPopover(registry, initialData); }) || null;

  registry.addListener(document, 'visibilitychange', syncAll);
  registry.addListener(window, 'focus', syncAll);
  registry.addListener(window, 'blur', syncAll);

  // Pitfall #2: ignore mutations originating inside our own [data-ag-plugin-ui="1"] nodes
  let syncScheduled = false;
  function scheduleSync() {
    if (syncScheduled) return;
    syncScheduled = true;
    registry.setTimeoutTracked(function () {
      syncScheduled = false;
      syncAll();
    }, 60);
  }

  if (typeof MutationObserver !== 'undefined') {
    const mo = new MutationObserver(function (mutations) {
      let relevant = false;
      for (let i = 0; i < mutations.length; i++) {
        const m = mutations[i];
        const target = m.target;
        if (target && target.nodeType === 1 && target.closest('[data-ag-plugin-ui="1"]')) {
          continue;
        }
        if (m.type === 'attributes' && target === document.documentElement) {
          if (m.attributeName === 'data-ag-window-hidden') continue;
          relevant = true;
          break;
        }
        relevant = true;
        break;
      }
      if (relevant) scheduleSync();
    });
    mo.observe(document.documentElement, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['class', 'style', 'data-ag-preset', 'data-ag-disabled', 'data-ag-theme', 'data-theme', 'aria-modal'],
    });
    registry.onCleanup(function () {
      mo.disconnect();
    });
  }
})();
