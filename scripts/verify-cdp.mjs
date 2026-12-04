#!/usr/bin/env node
import assert from 'node:assert/strict';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, REPO_ROOT } from './build.mjs';
import { launchIsolatedVerifyChrome } from '../src/cli/index.mjs';
import { CdpClient, DEFAULT_CDP_PORT, discoverTargets } from '../src/daemon/cdp-client.mjs';
import { readBundleAssets } from '../src/daemon/daemon.mjs';
import { isMainModule } from '../src/daemon/platform.mjs';
import { loadAnalytics } from '../src/daemon/token-bridge.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

function parseCliArgs(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) flags[k] = true;
      else {
        flags[k] = next;
        i += 1;
      }
    }
  }
  return flags;
}

const results = [];
async function check(name, fn) {
  try {
    const detail = await fn();
    results.push({ name, ok: true, detail });
    console.log(`PASS  ${name}${detail ? ` — ${detail}` : ''}`);
  } catch (err) {
    results.push({ name, ok: false, error: err.message });
    console.error(`FAIL  ${name} — ${err.message}`);
    throw err;
  }
}

async function main() {
  const flags = parseCliArgs(process.argv.slice(2));
  const host = String(flags.host || '127.0.0.1');
  const port = Number(flags.port || DEFAULT_CDP_PORT);

  build(REPO_ROOT);
  const assets = readBundleAssets(REPO_ROOT);
  const analyticsData = loadAnalytics({ dbPath: flags.db });

  let targets = await discoverTargets({ host, port }).catch(() => []);
  let isolated = null;
  let mode = 'live';
  if (targets.length === 0) {
    if (flags['live-only']) {
      throw new Error(`No CDP target found at ${host}:${port}`);
    }
    const fixturePath = join(REPO_ROOT, 'test', 'fixtures', 'antigravity-harness.html');
    isolated = await launchIsolatedVerifyChrome(fixturePath);
    targets = [isolated.target];
    mode = 'isolated-headless';
  }
  console.log(`Connected via CDP (${mode}) to ${targets[0].url}`);

  const client = new CdpClient(targets[0].webSocketDebuggerUrl);
  try {
    await client.connect();

    // Inject twice to verify hot-reload idempotency
    await client.injectSkin({
      css: assets.css,
      js: assets.js,
      preset: 'absolutely',
      disabled: false,
      analyticsData,
    });
    await client.injectSkin({
      css: assets.css,
      js: assets.js,
      preset: 'absolutely',
      disabled: false,
      analyticsData,
    });

    await check('1. Light theme (absolutely) surface colors & three-tier fonts', async () => {
      const r = await client.evaluate(`(function() {
        var rcs = getComputedStyle(document.documentElement);
        var bodyBg = getComputedStyle(document.body).backgroundColor;
        var sidebarBg = getComputedStyle(document.querySelector('.agy-sidebar')).backgroundColor;
        var uiFont = getComputedStyle(document.body).fontFamily;
        var proseFont = getComputedStyle(document.querySelector('.agy-markdown p')).fontFamily;
        var monoFont = getComputedStyle(document.querySelector('.md-code-surface')).fontFamily;
        var pillFont = getComputedStyle(document.querySelector('[data-testid="file-pill"]')).fontFamily;
        return {
          bodyBg: bodyBg,
          sidebarBg: sidebarBg,
          onyxKey: rcs.getPropertyValue('--onyx-key').trim(),
          uiFont: uiFont,
          proseFont: proseFont,
          monoFont: monoFont,
          pillFont: pillFont,
        };
      })()`);
      assert.equal(r.bodyBg, 'rgb(252, 252, 251)', `Expected #FCFCFB, got ${r.bodyBg}`);
      assert.equal(r.sidebarBg, 'rgb(249, 249, 247)', `Expected #F9F9F7, got ${r.sidebarBg}`);
      assert.equal(r.onyxKey, '#FFFFFF', `Expected --onyx-key #FFFFFF, got ${r.onyxKey}`);
      assert.match(r.uiFont, /Anthropic Sans|Noto Sans SC|system-ui/i);
      assert.doesNotMatch(r.uiFont, /Google Sans Flex/i);
      assert.match(r.proseFont, /Anthropic Serif/i);
      assert.match(r.monoFont, /Anthropic Mono/i);
      assert.match(r.pillFont, /Anthropic Mono/i);
      return `canvas=${r.bodyBg}, sidebar=${r.sidebarBg}, onyxKey=${r.onyxKey}`;
    });

    await check('2. Dark theme (claude-warm) surfaces & optical font-variation-settings', async () => {
      await client.setPreset('claude-warm');
      const r = await client.evaluate(`(function() {
        var rcs = getComputedStyle(document.documentElement);
        var bodyBg = getComputedStyle(document.body).backgroundColor;
        var sidebarBg = getComputedStyle(document.querySelector('.agy-sidebar')).backgroundColor;
        var pVar = getComputedStyle(document.querySelector('.agy-markdown p')).fontVariationSettings;
        var hVar = getComputedStyle(document.querySelector('.agy-markdown h2')).fontVariationSettings;
        var newBtnBadge = document.querySelector('[data-testid="new-conversation-button"] > span:first-child');
        var newBtnBadgeBg = newBtnBadge ? getComputedStyle(newBtnBadge).backgroundColor : null;
        return {
          bodyBg: bodyBg,
          sidebarBg: sidebarBg,
          onyxKey: rcs.getPropertyValue('--onyx-key').trim(),
          userBubble: rcs.getPropertyValue('--cds-bg-user-bubble').trim(),
          newBtnBadgeBg: newBtnBadgeBg,
          pVar: pVar,
          hVar: hVar,
        };
      })()`);
      assert.equal(r.bodyBg, 'rgb(25, 25, 25)', `Expected #191919, got ${r.bodyBg}`);
      assert.equal(r.sidebarBg, 'rgb(39, 38, 36)', `Expected #272624, got ${r.sidebarBg}`);
      assert.equal(r.onyxKey, '#3E3E3C', `Expected --onyx-key #3E3E3C, got ${r.onyxKey}`);
      assert.equal(r.userBubble, '#2A2A28', `Expected --cds-bg-user-bubble #2A2A28, got ${r.userBubble}`);
      assert.equal(r.newBtnBadgeBg, 'rgba(0, 0, 0, 0)', `Expected transparent +New icon, got ${r.newBtnBadgeBg}`);
      assert.match(r.pVar, /360/);
      assert.match(r.hVar, /530/);
      return `canvas=${r.bodyBg}, pWght=${r.pVar}, hWght=${r.hVar}`;
    });

    await check('3. User bubble box-shadow === "none", UI Sans fonts & single-border code block', async () => {
      const r = await client.evaluate(`(function() {
        document.body.setAttribute('data-view', 'chat');
        window.__agClaudeSkin.sync();
        var bubble = document.querySelector('.agy-user-bubble');
        var ta = document.querySelector('.agy-composer textarea');
        var pre = document.querySelector('.agy-markdown pre');
        var surface = document.querySelector('.md-code-surface');
        return {
          bubbleShadow: getComputedStyle(bubble).boxShadow,
          bubbleRadius: getComputedStyle(bubble).borderRadius,
          userBubbleFont: getComputedStyle(bubble).fontFamily,
          composerTextareaFont: ta ? getComputedStyle(ta).fontFamily : '',
          preBorderWidth: getComputedStyle(pre).borderTopWidth,
          surfaceBorderWidth: getComputedStyle(surface).borderTopWidth,
          surfaceRadius: getComputedStyle(surface).borderRadius,
        };
      })()`);
      assert.equal(r.bubbleShadow, 'none');
      assert.equal(r.bubbleRadius, '12px');
      assert.match(r.userBubbleFont, /Anthropic Sans|PingFang SC|Noto Sans SC|system-ui/i);
      assert.doesNotMatch(r.userBubbleFont, /Anthropic Serif/i);
      assert.match(r.composerTextareaFont, /Anthropic Sans|PingFang SC|Noto Sans SC|system-ui/i);
      assert.doesNotMatch(r.composerTextareaFont, /Anthropic Serif/i);
      assert.equal(r.preBorderWidth, '0px');
      assert.notEqual(r.surfaceBorderWidth, '0px');
      assert.equal(r.surfaceRadius, '10px');
      return `bubbleShadow=${r.bubbleShadow}, preBorder=${r.preBorderWidth}`;
    });

    await check('4. Wait loader exclusions & Clawd mascot singleton + modal hide', async () => {
      const r = await client.evaluate(`(function() {
        var activeEl = document.getElementById('active-shimmer');
        var iconSib = document.getElementById('icon-sibling-shimmer');
        var nowDoing = document.querySelector('[data-testid="feed-card-now-doing"] .animate-shimmer-text');
        var idleTxt = document.querySelector('[data-testid="idle-status-text"] .animate-shimmer-text');
        var voiceTxt = document.querySelector('[data-testid="voice-transcript-summary-pending"] .animate-shimmer-text');
        var clawd = document.getElementById('ag-clawd-mascot');
        var clawdStyle = getComputedStyle(clawd);
        var spinnerChildDisplay = getComputedStyle(document.querySelector('[data-testid="status-loading-spinner"] svg')).display;
        var visibleBeforeModal = !clawd.classList.contains('ag-clawd-hidden');

        // Hidden permanent modal must NOT hide Clawd (Pitfall #6)
        window.__agClaudeSkin.sync();
        var visibleWithHiddenModal = !clawd.classList.contains('ag-clawd-hidden');

        // Visible modal MUST hide Clawd
        var vm = document.getElementById('toggle-visible-modal');
        vm.classList.add('is-open');
        window.__agClaudeSkin.sync();
        var hiddenWithVisibleModal = clawd.classList.contains('ag-clawd-hidden');
        vm.classList.remove('is-open');
        window.__agClaudeSkin.sync();

        var overlay = document.querySelector('[data-ag-wait-overlay="1"]');
        var dot = overlay ? (overlay.querySelector('.ag-wait-lane.is-active .ag-wait-dot') || overlay.querySelector('.ag-wait-dot')) : null;
        var dotStyle = dot ? getComputedStyle(dot) : null;
        var mask = activeEl.querySelector('.shimmer-text-mask');
        var track = activeEl.querySelector('.shimmer-text-track');
        var content = activeEl.querySelector('.shimmer-text-content');
        var maskCs = mask ? getComputedStyle(mask) : null;
        var trackCs = track ? getComputedStyle(track) : null;
        var contentCs = content ? getComputedStyle(content) : null;
        var tw = document.createTreeWalker(activeEl, NodeFilter.SHOW_TEXT);
        var firstText = null;
        while (tw.nextNode()) {
          if (tw.currentNode.nodeValue && tw.currentNode.nodeValue.trim()) { firstText = tw.currentNode; break; }
        }
        var rng = document.createRange();
        rng.selectNodeContents(firstText);
        var textLeft = Math.round(rng.getBoundingClientRect().left);
        var overlayRight = overlay ? Math.round(overlay.getBoundingClientRect().right) : 0;
        var activeStyle = getComputedStyle(activeEl);

        return {
          activeTargeted: activeEl.getAttribute('data-ag-wait-target'),
          activePaddingLeft: activeStyle.paddingLeft,
          activeColor: activeStyle.color,
          activeBgSize: activeStyle.backgroundSize,
          activeBgClip: activeStyle.webkitBackgroundClip || activeStyle.backgroundClip,
          activeOverflow: activeStyle.overflowX,
          maskDisplay: maskCs ? maskCs.display : null,
          maskTransform: maskCs ? maskCs.transform : null,
          maskWillChange: maskCs ? maskCs.willChange : null,
          trackDisplay: trackCs ? trackCs.display : null,
          trackTransform: trackCs ? trackCs.transform : null,
          trackWillChange: trackCs ? trackCs.willChange : null,
          contentDisplay: contentCs ? contentCs.display : null,
          contentTransform: contentCs ? contentCs.transform : null,
          contentWillChange: contentCs ? contentCs.willChange : null,
          overlayRight: overlayRight,
          textLeft: textLeft,
          dotTextGapPx: textLeft - overlayRight,
          iconSibTargeted: iconSib.getAttribute('data-ag-wait-target'),
          nowDoingTargeted: nowDoing.getAttribute('data-ag-wait-target'),
          idleTargeted: idleTxt.getAttribute('data-ag-wait-target'),
          voiceTargeted: voiceTxt.getAttribute('data-ag-wait-target'),
          overlays: document.querySelectorAll('[data-ag-wait-overlay="1"]').length,
          hasWaitGen: Boolean(overlay && overlay.getAttribute('data-ag-wait-gen')),
          dotW: dotStyle ? dotStyle.width : null,
          dotH: dotStyle ? dotStyle.height : null,
          clawdCount: document.querySelectorAll('#ag-clawd-mascot').length,
          clawdPos: clawdStyle.position,
          clawdZ: clawdStyle.zIndex,
          clawdW: clawdStyle.width,
          clawdH: clawdStyle.height,
          spinnerChildDisplay: spinnerChildDisplay,
          visibleBeforeModal: visibleBeforeModal,
          visibleWithHiddenModal: visibleWithHiddenModal,
          hiddenWithVisibleModal: hiddenWithVisibleModal,
        };
      })()`);
      assert.equal(r.activeTargeted, '1');
      assert.equal(r.activePaddingLeft, '26px');
      assert.notEqual(r.activeColor, 'rgba(0, 0, 0, 0)');
      assert.equal(r.activeBgSize, '400% 100%');
      assert.equal(r.activeBgClip, 'text');
      assert.equal(r.activeOverflow, 'hidden');
      assert.equal(r.maskDisplay, 'contents');
      assert.equal(r.maskTransform, 'none');
      assert.equal(r.maskWillChange, 'auto');
      assert.equal(r.trackDisplay, 'contents');
      assert.equal(r.trackTransform, 'none');
      assert.equal(r.trackWillChange, 'auto');
      assert.equal(r.contentDisplay, 'contents');
      assert.equal(r.contentTransform, 'none');
      assert.equal(r.contentWillChange, 'auto');
      assert.ok(r.dotTextGapPx >= 5, `Dots collide with text: gap=${r.dotTextGapPx}px`);
      assert.equal(r.iconSibTargeted, null);
      assert.equal(r.nowDoingTargeted, null);
      assert.equal(r.idleTargeted, null);
      assert.equal(r.voiceTargeted, null);
      assert.equal(r.overlays, 1);
      assert.equal(r.hasWaitGen, true);
      assert.equal(r.dotW, '4px');
      assert.equal(r.dotH, '4px');
      assert.equal(r.clawdCount, 1);
      assert.equal(r.clawdPos, 'fixed');
      assert.equal(r.clawdZ, '25');
      assert.equal(r.clawdW, '104px');
      assert.equal(r.clawdH, '72px');
      assert.equal(r.spinnerChildDisplay, 'none');
      assert.equal(r.visibleBeforeModal, true);
      assert.equal(r.visibleWithHiddenModal, true);
      assert.equal(r.hiddenWithVisibleModal, true);
      return `clawd=${r.clawdW}x${r.clawdH}, overlays=${r.overlays}, dotTextGap=${r.dotTextGapPx}px`;
    });

    await check('5. Metrics tooltip UI font, 12px radius, row alignment & min-width', async () => {
      const r = await client.evaluate(`(function() {
        var tip = document.getElementById('ag-live-metrics-tooltip');
        var pill = document.querySelector('.ag-live-metrics-pill');
        var bar = tip.querySelector('.ag-metrics-bar');
        var cs = getComputedStyle(tip);
        var rows = Array.from(tip.querySelectorAll('.ag-metrics-row, .ag-metrics-row-split'));
        var rowChecks = rows.map(function(row) {
          var s = getComputedStyle(row);
          return { marginTop: s.marginTop, alignItems: s.alignItems, minHeight: s.minHeight };
        });
        var subLabelMinW = getComputedStyle(tip.querySelector('.ag-metrics-sublabel')).minWidth;
        var labelMinW = getComputedStyle(tip.querySelector('.ag-metrics-label')).minWidth;
        return {
          font: cs.fontFamily,
          radius: cs.borderRadius,
          padding: cs.padding,
          rowChecks: rowChecks,
          subLabelMinW: subLabelMinW,
          labelMinW: labelMinW,
          pillRadius: pill ? getComputedStyle(pill).borderRadius : null,
          barHeight: bar ? getComputedStyle(bar).height : null,
        };
      })()`);
      assert.match(r.font, /Anthropic Sans|Noto Sans SC|system-ui/i);
      assert.doesNotMatch(r.font, /Anthropic Mono|monospace/i);
      assert.equal(r.radius, '12px');
      assert.equal(r.padding, '12px 14px');
      for (const rc of r.rowChecks) {
        assert.equal(rc.marginTop, '0px');
        assert.equal(rc.alignItems, 'center');
      }
      assert.equal(r.labelMinW, '76px');
      assert.equal(r.subLabelMinW, '0px');
      if (r.pillRadius !== null) assert.equal(r.pillRadius, '9999px');
      if (r.barHeight !== null) assert.equal(r.barHeight, '4px');

      assert.ok(analyticsData.usageLimits, 'analyticsData.usageLimits must exist');
      assert.ok(analyticsData.usageLimits.fiveHour, 'usageLimits.fiveHour must exist');
      assert.ok(analyticsData.usageLimits.weeklyAll, 'usageLimits.weeklyAll must exist');

      const standaloneRes = await client.evaluate(`(function() {
        var oldPill = document.querySelector('.ag-live-metrics-pill');
        var oldTip = document.getElementById('ag-live-metrics-tooltip');
        if (oldPill) oldPill.remove();
        if (oldTip) oldTip.remove();
        window.__agClaudeSkin.sync();
        var pill = document.querySelector('.ag-live-metrics-pill');
        if (pill) pill.click();
        var tip = document.getElementById('ag-live-metrics-tooltip');
        var toggle = tip ? tip.querySelector('.ag-usage-ctx-toggle') : null;
        if (toggle) toggle.click();
        var ctxToggleBefore = tip ? tip.querySelector('.ag-usage-ctx-toggle') : null;
        var seeAllBefore = tip ? tip.querySelector('.ag-usage-see-all') : null;
        window.__agClaudeSkin.sync();
        window.__agClaudeSkin.sync();
        var ctxBtnStable = Boolean(ctxToggleBefore && tip.querySelector('.ag-usage-ctx-toggle') === ctxToggleBefore);
        var seeAllBtnStable = Boolean(seeAllBefore && tip.querySelector('.ag-usage-see-all') === seeAllBefore);
        var rect = tip ? tip.getBoundingClientRect() : null;
        var track = tip ? tip.querySelector('.ag-usage-limit-track') : null;
        var ctxTrack = tip ? tip.querySelector('.ag-usage-ctx-track') : null;
        var hasBreakdown = Boolean(tip && tip.querySelector('.ag-usage-ctx-breakdown'));
        var hasBudgetDrawer = Boolean(tip && tip.querySelector('.ag-usage-budget-drawer'));
        var text = tip ? tip.textContent : '';
        var claudePopover = tip ? tip.getAttribute('data-ag-claude-popover') : null;
        var trackH = track ? getComputedStyle(track).height : null;
        var ctxTrackH = ctxTrack ? getComputedStyle(ctxTrack).height : null;
        if (pill) pill.click();
        return {
          claudePopover: claudePopover,
          width: rect ? Math.round(rect.width) : 0,
          trackH: trackH,
          ctxTrackH: ctxTrackH,
          ctxBtnStable: ctxBtnStable,
          seeAllBtnStable: seeAllBtnStable,
          hasBreakdown: hasBreakdown,
          hasBudgetDrawer: hasBudgetDrawer,
          text: text,
        };
      })()`);
      assert.equal(standaloneRes.claudePopover, '1');
      assert.equal(standaloneRes.width, 360, `Expected 360px popover width, got ${standaloneRes.width}`);
      assert.equal(standaloneRes.trackH, '4px');
      assert.equal(standaloneRes.ctxTrackH, '4px');
      assert.equal(standaloneRes.ctxBtnStable, true, 'Expected Context window toggle button DOM identity to remain stable across sync()');
      assert.equal(standaloneRes.seeAllBtnStable, true, 'Expected See all button DOM identity to remain stable across sync()');
      assert.equal(standaloneRes.hasBreakdown, true);
      assert.equal(standaloneRes.hasBudgetDrawer, false);
      assert.match(standaloneRes.text, /Context window/);
      assert.match(standaloneRes.text, /Plan usage limits/);
      assert.match(standaloneRes.text, /5-hour limit/);
      assert.match(standaloneRes.text, /Weekly · all models/);

      return `rows=${r.rowChecks.length}, radius=${r.radius}, claudePopover=${standaloneRes.width}px`;
    });

    await check('6. Home dashboard hidden in chat view, visible & aligned in home view, heatmap col-25 tooltip unclipped', async () => {
      const hiddenInChat = await client.evaluate(`(function() {
        var dash = document.querySelector('[data-ag-home-dashboard="1"]');
        return {
          count: document.querySelectorAll('[data-ag-home-dashboard="1"]').length,
          hidden: dash.classList.contains('ag-home-hidden'),
        };
      })()`);
      assert.equal(hiddenInChat.count, 1);
      assert.equal(hiddenInChat.hidden, true);

      const homeRes = await client.evaluate(`(function() {
        document.body.setAttribute('data-view', 'home');
        window.__agClaudeSkin.sync();
        var dash = document.querySelector('[data-ag-home-dashboard="1"]');
        var greeting = document.querySelector('[data-testid="home-greeting"]');
        var dashRect = dash.getBoundingClientRect();
        var greetRect = greeting.getBoundingClientRect();
        var dashStyle = getComputedStyle(dash);
        var greetingFlexDir = getComputedStyle(greeting).flexDirection;
        var titleEl = greeting.querySelector('.home-greeting-title');
        var titleMarginTop = titleEl ? getComputedStyle(titleEl).marginTop : null;
        var titleFontFamily = titleEl ? getComputedStyle(titleEl).fontFamily : '';
        var claudeGreetAttr = greeting.getAttribute('data-ag-claude-greeting');
        var claudeGreetSpan = greeting.querySelector('.ag-claude-greeting-text');
        var claudeGreetText = claudeGreetSpan ? claudeGreetSpan.textContent.trim() : '';
        var claudeGreetStyle = claudeGreetSpan ? getComputedStyle(claudeGreetSpan) : null;
        var claudeGreetFont = claudeGreetStyle ? claudeGreetStyle.fontFamily : '';
        var claudeGreetVar = claudeGreetStyle ? claudeGreetStyle.fontVariationSettings : '';
        var suggEl = document.querySelector('[data-testid="suggested-actions-section"]');
        var suggRect = suggEl ? suggEl.getBoundingClientRect() : null;

        // Hover rightmost heatmap column (col=25)
        var rightCell = dash.querySelector('.ag-hd-cell[data-col="25"][data-row="3"]');
        rightCell.dispatchEvent(new MouseEvent('mouseenter', { bubbles: false }));
        var tip = dash.querySelector('.ag-heatmap-tip');
        var wrap = dash.querySelector('.ag-hd-heatmap-wrap');
        var tipRect = tip.getBoundingClientRect();
        var wrapRect = wrap.getBoundingClientRect();

        // Switch period & Models tab
        dash.querySelector('[data-ag-period="30d"]').click();
        dash.querySelector('[data-ag-tab="models"]').click();
        var hasChart = Boolean(dash.querySelector('.ag-hd-chart-box'));
        dash.querySelector('[data-ag-tab="overview"]').click();

        return {
          hidden: dash.classList.contains('ag-home-hidden'),
          width: Math.round(dashRect.width),
          leftDiff: Math.abs(dashRect.left - greetRect.left),
          topDiff: Math.abs(dashRect.top - (greetRect.bottom + 14)),
          dashBottom: Math.round(dashRect.bottom),
          suggTop: suggRect ? Math.round(suggRect.top) : null,
          greetingFlexDir: greetingFlexDir,
          titleMarginTop: titleMarginTop,
          titleFontFamily: titleFontFamily,
          claudeGreetAttr: claudeGreetAttr,
          claudeGreetText: claudeGreetText,
          claudeGreetFont: claudeGreetFont,
          claudeGreetVar: claudeGreetVar,
          overflowX: dashStyle.overflowX,
          tipVisible: tip.classList.contains('is-visible'),
          tipRight: tipRect.right,
          wrapRight: wrapRect.right,
          tipLeft: tipRect.left,
          wrapLeft: wrapRect.left,
          cells: dash.querySelectorAll('.ag-hd-cell').length,
          hasChart: hasChart,
          homePillPct: (function () {
            var p = document.querySelector('.ag-live-metrics-pill .ag-live-metrics-pct');
            return p ? p.textContent : null;
          })(),
        };
      })()`);
      assert.equal(homeRes.hidden, false);
      assert.equal(homeRes.width, 480);
      assert.ok(homeRes.leftDiff <= 2, `leftDiff=${homeRes.leftDiff}`);
      assert.ok(homeRes.topDiff <= 2, `topDiff=${homeRes.topDiff}`);
      assert.equal(homeRes.greetingFlexDir, 'row');
      assert.equal(homeRes.titleMarginTop, '0px');
      assert.match(homeRes.titleFontFamily, /Anthropic Serif/i);
      assert.equal(homeRes.claudeGreetAttr, '1');
      assert.ok(homeRes.claudeGreetText.length > 0, 'Expected non-empty .ag-claude-greeting-text');
      assert.match(homeRes.claudeGreetFont, /Anthropic Serif/i);
      assert.match(homeRes.claudeGreetVar, /320/);
      assert.match(homeRes.claudeGreetVar, /48/);
      assert.ok(homeRes.suggTop !== null && homeRes.suggTop >= homeRes.dashBottom + 8, `Home suggestions overlap dashboard: suggTop=${homeRes.suggTop}, dashBottom=${homeRes.dashBottom}`);
      assert.equal(homeRes.overflowX, 'visible');
      assert.equal(homeRes.tipVisible, true);
      assert.ok(homeRes.tipRight <= homeRes.wrapRight + 1, `tip clipped right: ${homeRes.tipRight} > ${homeRes.wrapRight}`);
      assert.ok(homeRes.tipLeft >= homeRes.wrapLeft - 1, `tip clipped left: ${homeRes.tipLeft} < ${homeRes.wrapLeft}`);
      assert.equal(homeRes.cells, 182);
      assert.equal(homeRes.hasChart, true);
      assert.equal(homeRes.homePillPct, '0.0%', `Expected 0.0% context on Home/new view, got ${homeRes.homePillPct}`);
      return `width=${homeRes.width}, cells=${homeRes.cells}, overflowX=${homeRes.overflowX}`;
    });

    await check('7. Global callback chaining passthrough & clean exit on native / disabled', async () => {
      const chainRes = await client.evaluate(`(function() {
        var before = window.__externalCalls.length;
        window.__ag_on_token_analytics('other_plugin_1', { hello: 1 });
        var after = window.__externalCalls.length;
        return { passedThrough: after === before + 1 && window.__externalCalls[after - 1].reqId === 'other_plugin_1' };
      })()`);
      assert.equal(chainRes.passedThrough, true);

      await client.setPreset('native');
      const nativeRes = await client.evaluate(`(function() {
        var bodyBg = getComputedStyle(document.body).backgroundColor;
        var dashHidden = document.querySelector('[data-ag-home-dashboard="1"]').classList.contains('ag-home-hidden');
        var clawdHidden = document.getElementById('ag-clawd-mascot').classList.contains('ag-clawd-hidden');
        return { bodyBg: bodyBg, dashHidden: dashHidden, clawdHidden: clawdHidden };
      })()`);
      assert.equal(nativeRes.bodyBg, 'rgb(255, 255, 255)');
      assert.equal(nativeRes.dashHidden, true);
      assert.equal(nativeRes.clawdHidden, true);

      await client.setPreset('disabled');
      await client.removeSkin();
      const cleaned = await client.evaluate(`(function() {
        return {
          style: document.getElementById('ag-claude-skin-css'),
          dash: document.querySelector('[data-ag-home-dashboard="1"]'),
          afterDash: document.querySelector('[data-ag-home-after-dash="1"]'),
          claudeGreetHost: document.querySelector('[data-ag-claude-greeting]'),
          claudeGreetSpan: document.querySelector('.ag-claude-greeting-text'),
          clawd: document.getElementById('ag-clawd-mascot'),
          runtime: window.__agClaudeSkin,
        };
      })()`);
      assert.equal(cleaned.style, null);
      assert.equal(cleaned.dash, null);
      assert.equal(cleaned.afterDash, null);
      assert.equal(cleaned.claudeGreetHost, null);
      assert.equal(cleaned.claudeGreetSpan, null);
      assert.equal(cleaned.clawd, null);
      assert.equal(cleaned.runtime, undefined);
      assert.equal(client.pageErrors.length, 0, `Page errors: ${client.pageErrors.join('; ')}`);
      return 'all injected DOM/CSS/runtime removed cleanly, 0 pageErrors';
    });

    console.log(`\nALL ${results.length} CDP VERIFICATION CHECKS PASSED.`);
  } finally {
    client.close();
    if (isolated) isolated.cleanup();
  }
}

if (isMainModule(import.meta.url)) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
