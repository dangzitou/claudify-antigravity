// wait-loader.js — 4-Lane Terracotta Dot Wait Loader with CCW Polar Swirl Hand-Over
// Modes: bounce (3 dots 1200ms), line (3 dots 1250ms), orbit (4 dots 2400ms), cross (3 dots 1200ms)
// Geometry, periods, curves, and CCW polar swirl transitions adapted from Nwflower/dsh-claude-style (MIT License).
// Pitfall #10: strict exclusions + generation-tagged overlays so stale loops never stack.

function createWaitLoader(registry) {
  const LANES = [
    { name: 'bounce', cls: 'is-bounce', dots: 3 },
    { name: 'line', cls: 'is-line', dots: 3 },
    { name: 'orbit', cls: 'is-orbit', dots: 4 },
    { name: 'cross', cls: 'is-cross', dots: 3 },
  ];
  const MODE_SWITCH_MS = 4800;
  const MORPH_MS = 680;
  const TARGET_SWIRL = -Math.PI * 1.15;
  const SWIRL_STEPS = 16;
  const TWO_PI = Math.PI * 2;

  const myGen = Number(window.__agSkinGeneration) || 1;
  const myGenStr = String(myGen);

  let nextId = 1;
  const overlays = new Map();
  let rafId = 0;

  function isStaleInstance() {
    return Number(window.__agSkinGeneration) !== myGen;
  }

  function purgeForeignOverlays() {
    const existing = document.querySelectorAll('[data-ag-wait-overlay="1"]');
    for (let i = 0; i < existing.length; i++) {
      if (existing[i].getAttribute('data-ag-wait-gen') !== myGenStr) {
        existing[i].remove();
      }
    }
  }

  // Exact cubic-bezier(x1, y1, x2, y2) solver via Newton-Raphson + bisection fallback
  function makeCubicBezier(x1, y1, x2, y2) {
    function sampleX(t) {
      return ((1 - 3 * x2 + 3 * x1) * t + (3 * x2 - 6 * x1)) * t * t + 3 * x1 * t;
    }
    function sampleY(t) {
      return ((1 - 3 * y2 + 3 * y1) * t + (3 * y2 - 6 * y1)) * t * t + 3 * y1 * t;
    }
    function slopeX(t) {
      return 3 * (1 - 3 * x2 + 3 * x1) * t * t + 2 * (3 * x2 - 6 * x1) * t + 3 * x1;
    }
    return function (x) {
      if (x <= 0) return 0;
      if (x >= 1) return 1;
      let t = x;
      for (let i = 0; i < 6; i++) {
        const err = sampleX(t) - x;
        if (Math.abs(err) < 1e-5) break;
        const d = slopeX(t);
        if (Math.abs(d) < 1e-6) break;
        t -= err / d;
      }
      if (t < 0 || t > 1) {
        let lo = 0;
        let hi = 1;
        t = x;
        for (let i = 0; i < 12; i++) {
          const v = sampleX(t);
          if (Math.abs(v - x) < 1e-5) break;
          if (x > v) lo = t;
          else hi = t;
          t = (lo + hi) / 2;
        }
      }
      return sampleY(Math.min(1, Math.max(0, t)));
    };
  }

  const easeDotSwirl = makeCubicBezier(0.28, 0, 0.2, 1);
  const easeHarmonic = makeCubicBezier(0.37, 0, 0.63, 1);

  function isExcludedShimmer(el) {
    if (!el || !el.classList || !el.classList.contains('animate-shimmer-text')) return true;
    const tid = el.getAttribute('data-testid') || '';
    if (
      tid === 'feed-card-now-doing' ||
      tid === 'idle-status-text' ||
      tid === 'voice-transcript-summary-pending'
    ) {
      return true;
    }
    if (
      el.closest(
        '[data-testid="feed-card-now-doing"], [data-testid="idle-status-text"], [data-testid="voice-transcript-summary-pending"], [data-ag-plugin-ui="1"]'
      )
    ) {
      return true;
    }
    const prev = el.previousElementSibling;
    if (prev) {
      const tag = String(prev.tagName || '').toUpperCase();
      if (tag === 'SVG' || tag === 'IMG') return true;
      if (!prev.textContent.trim() && prev.querySelector('svg, img')) return true;
    }
    return false;
  }

  function isInsideScrollBounds(el, rect) {
    const scroller = el.closest('[data-testid="autoscroll-viewport"], [data-testid="conversation-view"]');
    if (!scroller) return true;
    const sRect = scroller.getBoundingClientRect();
    return rect.bottom >= sRect.top + 4 && rect.top <= sRect.bottom - 4;
  }

  function createOverlayNode() {
    const box = document.createElement('div');
    box.setAttribute('data-ag-wait-overlay', '1');
    box.setAttribute('data-ag-wait-gen', myGenStr);
    box.setAttribute('data-ag-wait-mode', LANES[0].name);
    markPluginEl(box);

    const laneEls = [];
    const laneDots = [];
    for (let i = 0; i < LANES.length; i++) {
      const laneSpec = LANES[i];
      const lane = document.createElement('div');
      lane.className = 'ag-wait-lane ' + laneSpec.cls + (i === 0 ? ' is-active' : ' is-resting');
      const dots = [];
      for (let d = 0; d < laneSpec.dots; d++) {
        const dot = document.createElement('span');
        dot.className = 'ag-wait-dot';
        lane.appendChild(dot);
        dots.push(dot);
      }
      box.appendChild(lane);
      laneEls.push(lane);
      laneDots.push(dots);
    }

    document.body.appendChild(box);
    return { box, laneEls, laneDots };
  }

  function clearMorphState(rec) {
    if (rec.morphTimer) {
      window.clearTimeout(rec.morphTimer);
      rec.morphTimer = 0;
    }
    if (rec.morphAnims && rec.morphAnims.length) {
      for (let i = 0; i < rec.morphAnims.length; i++) {
        try {
          rec.morphAnims[i].cancel();
        } catch {}
      }
      rec.morphAnims.length = 0;
    }
  }

  function removeOverlay(id) {
    const rec = overlays.get(id);
    if (!rec) return;
    clearMorphState(rec);
    if (rec.box && rec.box.parentNode) rec.box.remove();
    overlays.delete(id);
  }

  function positionBox(rec, rect) {
    // Strictly inside [rect.left + 1, rect.left + 19] while text starts at rect.left + 26
    rec.box.style.left = Math.round(rect.left + 1) + 'px';
    rec.box.style.top = Math.round(rect.top + Math.max(0, (rect.height - 14) / 2)) + 'px';
  }

  function readDotPose(dot, boxRect) {
    const r = dot.getBoundingClientRect();
    const ox = dot.offsetLeft + (dot.offsetWidth || 4) / 2;
    const oy = dot.offsetTop + (dot.offsetHeight || 4) / 2;
    if (r.width > 0 && boxRect.width > 0) {
      return {
        x: (r.left + r.right) / 2 - boxRect.left,
        y: (r.top + r.bottom) / 2 - boxRect.top,
        originX: ox,
        originY: oy,
      };
    }
    return { x: ox, y: oy, originX: ox, originY: oy };
  }

  function polarOf(point, cx, cy) {
    const dx = point.x - cx;
    const dy = point.y - cy;
    return { r: Math.hypot(dx, dy), theta: Math.atan2(dy, dx) };
  }

  function ccwDelta(fromTheta, toTheta) {
    const raw = (((toTheta - fromTheta) % TWO_PI) + TWO_PI) % TWO_PI;
    const ccw = raw - TWO_PI;
    return ccw > -Math.PI / 3 ? ccw - TWO_PI : ccw;
  }

  function swirlCost(fromPose, toPose, cx, cy) {
    const p1 = polarOf(fromPose, cx, cy);
    const p2 = polarOf(toPose, cx, cy);
    return Math.abs(ccwDelta(p1.theta, p2.theta) - TARGET_SWIRL) + Math.abs(p2.r - p1.r) * 0.08;
  }

  function swirlPoint(p1, p2, delta, cx, cy, u) {
    const eTheta = easeDotSwirl(u);
    const eRadius = easeHarmonic(u);
    const radius = p1.r + (p2.r - p1.r) * eRadius;
    const angle = p1.theta + delta * eTheta;
    return {
      x: cx + radius * Math.cos(angle),
      y: cy + radius * Math.sin(angle),
    };
  }

  function pairDots(leavingLen, arrivingLen, costFn) {
    const many = Math.max(leavingLen, arrivingLen);
    const few = Math.min(leavingLen, arrivingLen);
    let best = [];
    let least = Infinity;
    const totalCodes = Math.pow(few, many);
    for (let code = 0; code < totalCodes; code++) {
      const pairs = [];
      const reached = new Set();
      let rest = code;
      for (let at = 0; at < many; at++) {
        const other = rest % few;
        rest = Math.floor(rest / few);
        reached.add(other);
        pairs.push(leavingLen >= arrivingLen ? [at, other] : [other, at]);
      }
      if (reached.size < few) continue;
      let total = 0;
      for (let i = 0; i < pairs.length; i++) {
        total += costFn(pairs[i][0], pairs[i][1]);
      }
      if (total < least) {
        least = total;
        best = pairs;
      }
    }
    return best;
  }

  function setActiveLaneClasses(rec, activeIdx, leavingIdx) {
    for (let i = 0; i < rec.laneEls.length; i++) {
      const el = rec.laneEls[i];
      el.classList.toggle('is-active', i === activeIdx);
      el.classList.toggle('is-leaving', i === leavingIdx);
      el.classList.toggle('is-resting', i !== activeIdx && i !== leavingIdx);
    }
    rec.box.setAttribute('data-ag-wait-mode', LANES[activeIdx].name);
  }

  function morphLane(rec, fromIdx, toIdx) {
    clearMorphState(rec);
    const token = ++rec.morphToken;

    const leavingDots = rec.laneDots[fromIdx];
    const arrivingDots = rec.laneDots[toIdx];
    const boxRect = rec.box.getBoundingClientRect();
    const cx = (rec.box.clientWidth || 18) / 2;
    const cy = (rec.box.clientHeight || 14) / 2;

    const leavingPoses = [];
    for (let i = 0; i < leavingDots.length; i++) {
      leavingPoses.push(readDotPose(leavingDots[i], boxRect));
    }

    setActiveLaneClasses(rec, toIdx, fromIdx);

    const arrivingPoses = [];
    for (let i = 0; i < arrivingDots.length; i++) {
      arrivingPoses.push(readDotPose(arrivingDots[i], boxRect));
    }

    const pairs = pairDots(leavingDots.length, arrivingDots.length, function (fromI, toI) {
      return swirlCost(leavingPoses[fromI], arrivingPoses[toI], cx, cy);
    });

    // Pick one lead leaving dot for each arriving dot
    const leads = new Array(arrivingDots.length).fill(0);
    for (let toI = 0; toI < arrivingDots.length; toI++) {
      let picked = -1;
      for (let p = 0; p < pairs.length; p++) {
        if (pairs[p][1] === toI) {
          picked = pairs[p][0];
          break;
        }
      }
      leads[toI] = picked >= 0 ? picked : toI % leavingDots.length;
    }

    const leadSet = new Set(leads);

    // Animate arriving dots via additive CCW polar spiral deltas decaying cleanly to 0px 0px
    for (let toI = 0; toI < arrivingDots.length; toI++) {
      const dot = arrivingDots[toI];
      if (typeof dot.animate !== 'function') continue;
      const fromPose = leavingPoses[leads[toI]];
      const toPose = arrivingPoses[toI];
      const p1 = polarOf(fromPose, cx, cy);
      const p2 = polarOf(toPose, cx, cy);
      const delta = ccwDelta(p1.theta, p2.theta);
      const frames = [];
      for (let s = 0; s <= SWIRL_STEPS; s++) {
        const u = s / SWIRL_STEPS;
        const pt = s === 0 ? fromPose : s === SWIRL_STEPS ? toPose : swirlPoint(p1, p2, delta, cx, cy, u);
        const dx = s === SWIRL_STEPS ? 0 : pt.x - toPose.x;
        const dy = s === SWIRL_STEPS ? 0 : pt.y - toPose.y;
        frames.push({
          offset: u,
          translate: dx.toFixed(2) + 'px ' + dy.toFixed(2) + 'px',
        });
      }
      try {
        rec.morphAnims.push(
          dot.animate(frames, {
            duration: MORPH_MS,
            easing: 'linear',
            composite: 'add',
          })
        );
      } catch {}
    }

    // Hide lead leaving dots immediately; swirl any spare leaving dot (4 -> 3) into its partner
    for (let fromI = 0; fromI < leavingDots.length; fromI++) {
      const dot = leavingDots[fromI];
      if (typeof dot.animate !== 'function') continue;
      if (leadSet.has(fromI)) {
        try {
          rec.morphAnims.push(
            dot.animate([{ opacity: 0 }, { opacity: 0 }], {
              duration: MORPH_MS,
              fill: 'forwards',
            })
          );
        } catch {}
        continue;
      }

      let partnerTo = 0;
      for (let p = 0; p < pairs.length; p++) {
        if (pairs[p][0] === fromI) {
          partnerTo = pairs[p][1];
          break;
        }
      }
      const fromPose = leavingPoses[fromI];
      const toPose = arrivingPoses[partnerTo];
      const p1 = polarOf(fromPose, cx, cy);
      const p2 = polarOf(toPose, cx, cy);
      const delta = ccwDelta(p1.theta, p2.theta);
      const frames = [];
      for (let s = 0; s <= SWIRL_STEPS; s++) {
        const u = s / SWIRL_STEPS;
        const pt = s === 0 ? fromPose : s === SWIRL_STEPS ? toPose : swirlPoint(p1, p2, delta, cx, cy, u);
        frames.push({
          offset: u,
          translate: (pt.x - fromPose.originX).toFixed(2) + 'px ' + (pt.y - fromPose.originY).toFixed(2) + 'px',
          opacity: u >= 0.88 ? Math.max(0, 1 - (u - 0.88) / 0.12) : 1,
        });
      }
      try {
        rec.morphAnims.push(
          dot.animate(frames, {
            duration: MORPH_MS,
            easing: 'linear',
            fill: 'forwards',
          })
        );
      } catch {}
    }

    rec.morphTimer = window.setTimeout(function () {
      rec.morphTimer = 0;
      if (isStaleInstance() || rec.morphToken !== token || !rec.box.isConnected) return;
      clearMorphState(rec);
      setActiveLaneClasses(rec, toIdx, -1);
    }, MORPH_MS);
  }

  function scanTargets() {
    if (isStaleInstance()) {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      overlays.forEach(function (_, id) {
        removeOverlay(id);
      });
      return;
    }
    purgeForeignOverlays();
    if (!isSkinActive() || document.hidden) {
      overlays.forEach(function (_, id) {
        removeOverlay(id);
      });
      return;
    }

    const activeIds = new Set();
    const candidates = document.querySelectorAll('.animate-shimmer-text');
    for (let i = 0; i < candidates.length; i++) {
      const el = candidates[i];
      if (isExcludedShimmer(el) || !isElementVisible(el)) {
        if (el.hasAttribute('data-ag-wait-target')) {
          el.removeAttribute('data-ag-wait-target');
          el.removeAttribute('data-ag-wait-id');
        }
        continue;
      }

      let id = el.getAttribute('data-ag-wait-id');
      if (!id) {
        id = 'w' + String(nextId++);
        el.setAttribute('data-ag-wait-id', id);
      }
      el.setAttribute('data-ag-wait-target', '1');
      activeIds.add(id);

      let rec = overlays.get(id);
      if (!rec) {
        const created = createOverlayNode();
        const now = performance.now();
        rec = {
          id,
          el,
          box: created.box,
          laneEls: created.laneEls,
          laneDots: created.laneDots,
          modeIdx: 0,
          nextSwitchAt: now + MODE_SWITCH_MS,
          morphAnims: [],
          morphTimer: 0,
          morphToken: 0,
        };
        overlays.set(id, rec);
      }

      const rect = el.getBoundingClientRect();
      if (!isInsideScrollBounds(el, rect)) {
        rec.box.style.display = 'none';
      } else {
        rec.box.style.display = 'block';
        positionBox(rec, rect);
      }
    }

    overlays.forEach(function (_, id) {
      if (!activeIds.has(id)) {
        removeOverlay(id);
      }
    });
  }

  function renderFrame(now) {
    rafId = 0;
    if (isStaleInstance()) {
      overlays.forEach(function (_, id) {
        removeOverlay(id);
      });
      return;
    }
    purgeForeignOverlays();
    const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!isSkinActive() || document.hidden) return;

    overlays.forEach(function (rec) {
      if (!rec.el.isConnected || !isElementVisible(rec.el)) return;
      const rect = rec.el.getBoundingClientRect();
      if (!isInsideScrollBounds(rec.el, rect)) {
        rec.box.style.display = 'none';
        return;
      }
      rec.box.style.display = 'block';
      positionBox(rec, rect);

      if (reducedMotion) {
        if (rec.modeIdx !== 0) {
          clearMorphState(rec);
          rec.modeIdx = 0;
          setActiveLaneClasses(rec, 0, -1);
        }
        rec.nextSwitchAt = now + MODE_SWITCH_MS;
        return;
      }

      if (now >= rec.nextSwitchAt) {
        const fromIdx = rec.modeIdx;
        const toIdx = (fromIdx + 1) % LANES.length;
        rec.modeIdx = toIdx;
        rec.nextSwitchAt = now + MODE_SWITCH_MS;
        morphLane(rec, fromIdx, toIdx);
      }
    });

    if (overlays.size > 0 && isSkinActive() && !document.hidden) {
      rafId = window.requestAnimationFrame(renderFrame);
    }
  }

  function ensureLoop() {
    if (isStaleInstance()) return;
    scanTargets();
    if (!isStaleInstance() && overlays.size > 0 && !rafId && isSkinActive() && !document.hidden) {
      rafId = window.requestAnimationFrame(renderFrame);
    }
  }

  registry.onCleanup(function () {
    if (rafId) window.cancelAnimationFrame(rafId);
    overlays.forEach(function (_, id) {
      removeOverlay(id);
    });
  });

  registry.setIntervalTracked(ensureLoop, 300);
  ensureLoop();

  return {
    sync: ensureLoop,
    getActiveCount: function () { return overlays.size; },
  };
}
