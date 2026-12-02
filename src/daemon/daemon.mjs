import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  unlinkSync,
  watch,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, REPO_ROOT } from '../../scripts/build.mjs';
import { CdpClient, DEFAULT_CDP_PORT, discoverTargets } from './cdp-client.mjs';
import { loadLocalClaudeFontsBundle } from './font-bridge.mjs';
import { isMainModule } from './platform.mjs';
import { createTokenBridge } from './token-bridge.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

export function getStateDir() {
  return process.env.AG_THEME_HOME || join(homedir(), '.antigravity-claude-theme');
}

export function getStateFilePath() {
  return join(getStateDir(), 'state.json');
}

export function getPidFilePath() {
  return join(getStateDir(), 'daemon.pid');
}

export function loadState() {
  const path = getStateFilePath();
  const defaults = {
    enabled: true,
    preset: 'auto',
    host: '127.0.0.1',
    port: DEFAULT_CDP_PORT,
    updatedAt: null,
  };
  if (!existsSync(path)) return defaults;
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8'));
    return { ...defaults, ...parsed };
  } catch {
    return defaults;
  }
}

export function saveState(patch) {
  const dir = getStateDir();
  mkdirSync(dir, { recursive: true });
  const next = {
    ...loadState(),
    ...patch,
    updatedAt: new Date().toISOString(),
  };
  writeFileSync(getStateFilePath(), JSON.stringify(next, null, 2) + '\n', 'utf8');
  return next;
}

export function readBundleAssets(rootDir = REPO_ROOT) {
  const cssPath = join(rootDir, 'dist', 'skin.css');
  const jsPath = join(rootDir, 'dist', 'skin.js');
  if (!existsSync(cssPath) || !existsSync(jsPath)) {
    build(rootDir);
  }
  return {
    css: readFileSync(cssPath, 'utf8'),
    js: readFileSync(jsPath, 'utf8'),
  };
}

export async function syncAllTargetsOnce({ host = '127.0.0.1', port = DEFAULT_CDP_PORT, state, dbPath, rootDir = REPO_ROOT } = {}) {
  const cfg = state || loadState();
  const targets = await discoverTargets({ host, port });
  if (targets.length === 0) return { targets: 0, injected: 0 };

  const assets = readBundleAssets(rootDir);
  const localFonts = loadLocalClaudeFontsBundle();
  const bridge = createTokenBridge({ dbPath });
  const analyticsData = bridge.getSnapshot();

  let injected = 0;
  for (const t of targets) {
    const client = new CdpClient(t.webSocketDebuggerUrl);
    try {
      await client.connect();
      if (!cfg.enabled) {
        await client.setPreset('disabled');
      } else {
        await client.injectSkin({
          css: assets.css,
          js: assets.js,
          preset: cfg.preset,
          disabled: !cfg.enabled,
          analyticsData,
          localFontsCss: localFonts.css,
          localFontsHash: localFonts.hash,
        });
      }
      injected += 1;
    } catch {
      // Target may have closed mid-sync
    } finally {
      client.close();
    }
  }
  return { targets: targets.length, injected };
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function createMissingCdpTracker({ requiredStreak = 2 } = {}) {
  let missingStreak = 0;
  let lastNotifiedPid = 0;

  return {
    reset() {
      missingStreak = 0;
      lastNotifiedPid = 0;
    },
    evaluate({ enabled, targetsCount, hostPid }) {
      if (!enabled || Number(targetsCount) > 0) {
        missingStreak = 0;
        lastNotifiedPid = 0;
        return { shouldNotify: false };
      }
      const pid = Number(hostPid) || 0;
      if (pid <= 0) {
        missingStreak = 0;
        return { shouldNotify: false };
      }
      missingStreak += 1;
      if (missingStreak >= requiredStreak && pid !== lastNotifiedPid) {
        lastNotifiedPid = pid;
        return { shouldNotify: true, hostPid: pid };
      }
      return { shouldNotify: false };
    },
  };
}

function findRunningAntigravityPid(platform = process.platform) {
  try {
    if (platform === 'darwin') {
      const res = spawnSync('pgrep', ['-f', '/Antigravity\\.app/Contents/MacOS/Antigravity'], { encoding: 'utf8' });
      if (res.status === 0 && res.stdout) {
        const pid = Number(res.stdout.trim().split(/\s+/)[0]);
        return Number.isInteger(pid) && pid > 0 ? pid : 0;
      }
    } else if (platform === 'linux') {
      const res = spawnSync('pgrep', ['-x', 'antigravity'], { encoding: 'utf8' });
      if (res.status === 0 && res.stdout) {
        const pid = Number(res.stdout.trim().split(/\s+/)[0]);
        return Number.isInteger(pid) && pid > 0 ? pid : 0;
      }
    }
  } catch {}
  return 0;
}

function sendMissingCdpNotification({ port, platform = process.platform }) {
  const cdpPort = Number(port) || DEFAULT_CDP_PORT;
  try {
    if (platform === 'darwin') {
      const script = `display notification "Antigravity restarted without CDP port ${cdpPort}. Open Antigravity Claude to restore the theme." with title "Claudify Antigravity"`;
      spawnSync('osascript', ['-e', script], { encoding: 'utf8' });
    } else if (platform === 'linux') {
      spawnSync(
        'notify-send',
        [
          'Claudify Antigravity',
          `Antigravity restarted without CDP port ${cdpPort}. Reopen with CDP to restore the theme.`,
        ],
        { encoding: 'utf8' },
      );
    }
  } catch {}
}

export async function startDaemon(options = {}) {
  const rootDir = options.rootDir || REPO_ROOT;
  const state = loadState();
  const host = options.host || state.host || '127.0.0.1';
  const port = Number(options.port || state.port || DEFAULT_CDP_PORT);
  const dbPath = options.dbPath || '';

  mkdirSync(getStateDir(), { recursive: true });
  const pidPath = getPidFilePath();
  if (existsSync(pidPath)) {
    const existingPid = Number(readFileSync(pidPath, 'utf8').trim());
    if (existingPid > 0 && existingPid !== process.pid && isPidAlive(existingPid)) {
      if (!options.quiet) {
        console.log(`[daemon] already running (PID ${existingPid}); exiting duplicate instance.`);
      }
      return { shutdown() {}, ensureConnectionsAndSync: async () => {}, alreadyRunning: true };
    }
  }
  writeFileSync(pidPath, String(process.pid), 'utf8');

  const bridge = createTokenBridge({ dbPath, cacheMs: 3000 });
  const missingCdpTracker = createMissingCdpTracker({ requiredStreak: 2 });
  const clients = new Map(); // targetId -> { client, wsUrl }
  let assets = readBundleAssets(rootDir);
  let stopped = false;

  async function ensureConnectionsAndSync(forceJs = false) {
    if (stopped) return;
    const currentState = loadState();
    const targetHost = options.host || currentState.host || host;
    const targetPort = Number(options.port || currentState.port || port);
    let targets = [];
    try {
      targets = await discoverTargets({ host: targetHost, port: targetPort });
    } catch {
      targets = [];
    }

    if (
      currentState.enabled &&
      targets.length === 0 &&
      options.notifyOnMissingCdp !== false &&
      process.env.AG_THEME_NO_NOTIFY !== '1'
    ) {
      const hostPid = findRunningAntigravityPid();
      const decision = missingCdpTracker.evaluate({
        enabled: currentState.enabled,
        targetsCount: targets.length,
        hostPid,
      });
      if (decision.shouldNotify) {
        sendMissingCdpNotification({ port: targetPort });
        if (!options.quiet) {
          console.log(
            `[daemon] detected Antigravity (PID ${decision.hostPid}) running without CDP port ${targetPort}; sent user notification`,
          );
        }
      }
    } else {
      missingCdpTracker.evaluate({
        enabled: currentState.enabled,
        targetsCount: targets.length,
        hostPid: 0,
      });
    }

    const activeIds = new Set(targets.map((t) => t.id));
    for (const [id, entry] of clients.entries()) {
      if (!activeIds.has(id)) {
        entry.client.close();
        clients.delete(id);
      }
    }

    const analytics = bridge.getSnapshot();
    const localFonts = loadLocalClaudeFontsBundle();

    for (const t of targets) {
      let entry = clients.get(t.id);
      const isNew = !entry;
      if (!entry) {
        const client = new CdpClient(t.webSocketDebuggerUrl);
        try {
          await client.connect();
          entry = { client, wsUrl: t.webSocketDebuggerUrl };
          clients.set(t.id, entry);
          if (!options.quiet) {
            console.log(`[daemon] attached CDP target ${t.id} (${t.title || t.url}) on ${targetHost}:${targetPort}`);
          }
        } catch (err) {
          if (!options.quiet) {
            console.error(`[daemon] connect failed for ${t.id}: ${err.message}`);
          }
          client.close();
          continue;
        }
      }
      try {
        if (!currentState.enabled) {
          await entry.client.setPreset('disabled');
        } else if (isNew || forceJs) {
          await entry.client.injectSkin({
            css: assets.css,
            js: assets.js,
            preset: currentState.preset,
            disabled: false,
            analyticsData: analytics,
            localFontsCss: localFonts.css,
            localFontsHash: localFonts.hash,
          });
          if (!options.quiet && isNew) {
            console.log(`[daemon] injected Claude theme (preset=${currentState.preset}) into ${t.id}`);
          }
        } else {
          await entry.client.pushAnalytics(analytics);
        }
      } catch (err) {
        if (!options.quiet) {
          console.error(`[daemon] sync error on ${t.id}: ${err.message}`);
        }
        entry.client.close();
        clients.delete(t.id);
      }
    }
  }

  let debounceTimer = null;
  const watchers = [];
  const watchDirs = [join(rootDir, 'src', 'styles'), join(rootDir, 'src', 'runtime')];

  function scheduleRebuild() {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(async () => {
      try {
        build(rootDir);
        assets = readBundleAssets(rootDir);
        await ensureConnectionsAndSync(true);
        if (!options.quiet) {
          console.log(`[daemon] hot-reloaded ${clients.size} CDP target(s) at ${new Date().toLocaleTimeString()}`);
        }
      } catch (err) {
        console.error('[daemon] hot-reload failed:', err.message);
      }
    }, 250);
  }

  for (const dir of watchDirs) {
    if (existsSync(dir)) {
      watchers.push(watch(dir, { recursive: false }, scheduleRebuild));
    }
  }
  // Watch directory instead of single file so atomic rewrites/Windows EPERM stay reliable
  if (existsSync(getStateDir())) {
    watchers.push(watch(getStateDir(), { recursive: false }, (_eventType, filename) => {
      if (!filename || filename === 'state.json') {
        ensureConnectionsAndSync(true).catch(() => {});
      }
    }));
  }

  const pollTimer = setInterval(() => {
    ensureConnectionsAndSync(false).catch(() => {});
  }, 4000);

  await ensureConnectionsAndSync(true);

  function shutdown() {
    if (stopped) return;
    stopped = true;
    clearInterval(pollTimer);
    if (debounceTimer) clearTimeout(debounceTimer);
    for (const w of watchers) {
      try { w.close(); } catch {}
    }
    for (const [, entry] of clients.entries()) {
      entry.client.close();
    }
    clients.clear();
    try {
      if (existsSync(getPidFilePath()) && readFileSync(getPidFilePath(), 'utf8').trim() === String(process.pid)) {
        unlinkSync(getPidFilePath());
      }
    } catch {}
  }

  process.on('SIGINT', () => {
    shutdown();
    process.exit(0);
  });
  process.on('SIGTERM', () => {
    shutdown();
    process.exit(0);
  });

  return { shutdown, ensureConnectionsAndSync };
}

if (isMainModule(import.meta.url)) {
  startDaemon().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
