#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, unlinkSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, REPO_ROOT } from '../../scripts/build.mjs';
import { CdpClient, DEFAULT_CDP_PORT, discoverTargets, isTcpPortOpen } from '../daemon/cdp-client.mjs';
import {
  getPidFilePath,
  getStateDir,
  loadState,
  readBundleAssets,
  saveState,
  startDaemon,
  syncAllTargetsOnce,
} from '../daemon/daemon.mjs';
import { loadAnalytics } from '../daemon/token-bridge.mjs';
import { findChromeBinary as findPlatformChromeBinary, isMainModule } from '../daemon/platform.mjs';
import {
  getAutostartStatus,
  installAutostart,
  uninstallAutostart,
} from './autostart.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

function parseArgs(argv) {
  const pos = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq > 0) {
        flags[a.slice(2, eq)] = a.slice(eq + 1);
      } else {
        const key = a.slice(2);
        const next = argv[i + 1];
        if (!next || next.startsWith('--')) {
          flags[key] = true;
        } else {
          flags[key] = next;
          i += 1;
        }
      }
    } else {
      pos.push(a);
    }
  }
  return { pos, flags };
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

function getDaemonPid() {
  const p = getPidFilePath();
  if (!existsSync(p)) return 0;
  const pid = Number(readFileSync(p, 'utf8').trim());
  return isPidAlive(pid) ? pid : 0;
}

export function resolveUpdateState(currentState, flags = {}) {
  const allowed = new Set(['auto', 'absolutely', 'claude-warm', 'native']);
  const base = currentState && typeof currentState === 'object' ? currentState : {};
  const rawPreset =
    flags.preset !== undefined && flags.preset !== true
      ? String(flags.preset).trim()
      : String(base.preset || 'auto').trim();
  const preset = rawPreset || 'auto';
  if (!allowed.has(preset)) {
    throw new Error(`Invalid preset "${preset}". Choose one of: auto | absolutely | claude-warm | native`);
  }
  const rawPort = flags.port !== undefined && flags.port !== true ? flags.port : base.port;
  const port = Number(rawPort || DEFAULT_CDP_PORT);
  const rawHost = flags.host !== undefined && flags.host !== true ? flags.host : base.host;
  const host = String(rawHost || '127.0.0.1');
  const enabled = base.enabled !== false;
  return { enabled, preset, host, port };
}

async function stopDaemonAndWait(timeoutMs = 2000) {
  const pid = getDaemonPid();
  if (pid <= 0) return false;
  try {
    process.kill(pid, 'SIGTERM');
  } catch {
    return false;
  }
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!isPidAlive(pid)) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return !isPidAlive(pid);
}

function printCdpHint(port) {
  console.log('\nTo enable runtime CDP injection without modifying Antigravity binaries,');
  console.log(`launch Antigravity manually with --remote-debugging-port=${port} --remote-allow-origins=*:`);
  console.log(`  macOS:   open -a "Antigravity" --args --remote-debugging-port=${port} --remote-allow-origins=*`);
  console.log(`  Windows: Antigravity.exe --remote-debugging-port=${port} --remote-allow-origins=*`);
  console.log(`  Linux:   antigravity --remote-debugging-port=${port} --remote-allow-origins=*`);
}

export function findChromeBinary(opts) {
  return findPlatformChromeBinary(opts);
}

export async function launchIsolatedVerifyChrome(htmlPath) {
  const chromeBin = findChromeBinary();
  if (!chromeBin) {
    throw new Error('No Chromium/Chrome binary found for isolated headless CDP verification');
  }

  const html = readFileSync(htmlPath, 'utf8');
  const server = createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  });
  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  const { port: httpPort } = server.address();
  const pageUrl = `http://127.0.0.1:${httpPort}/antigravity-harness.html`;

  const userDataDir = join(tmpdir(), `ag-theme-cdp-${process.pid}-${Date.now()}`);
  mkdirSync(userDataDir, { recursive: true });

  const cdpPort = 19222 + Math.floor(Math.random() * 5000);
  const child = spawn(
    chromeBin,
    [
      '--headless=new',
      `--remote-debugging-port=${cdpPort}`,
      `--user-data-dir=${userDataDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-gpu',
      '--window-size=1280,860',
      pageUrl,
    ],
    { stdio: 'ignore', windowsHide: true },
  );

  const deadline = Date.now() + 10_000;
  let targets = [];
  while (Date.now() < deadline) {
    try {
      const list = await discoverTargets({ host: '127.0.0.1', port: cdpPort, timeoutMs: 600 });
      targets = list.filter((t) => String(t.url || '').includes('antigravity-harness.html'));
      if (targets.length > 0) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 120));
  }

  if (targets.length === 0) {
    try { child.kill('SIGKILL'); } catch {}
    server.close();
    rmSync(userDataDir, { recursive: true, force: true });
    throw new Error('Timed out waiting for isolated headless Chrome CDP target');
  }

  return {
    port: cdpPort,
    target: targets[0],
    cleanup() {
      try { child.kill('SIGTERM'); } catch {}
      server.close();
      setTimeout(() => {
        try { rmSync(userDataDir, { recursive: true, force: true }); } catch {}
      }, 200);
    },
  };
}

function resolveAutostartOpts(flags) {
  return {
    homeDir: String(flags.home || process.env.AG_THEME_AUTOSTART_HOME || homedir()),
    skipServiceControl: Boolean(flags['skip-service'] || process.env.AG_THEME_SKIP_SERVICE === '1'),
  };
}

async function cmdInstall(flags) {
  const port = Number(flags.port || DEFAULT_CDP_PORT);
  const host = String(flags.host || '127.0.0.1');
  const preset = String(flags.preset || 'auto');
  const manifest = build(REPO_ROOT);
  const state = saveState({ enabled: true, preset, host, port });

  let autostartRes = null;
  if (!flags['no-autostart']) {
    autostartRes = installAutostart({
      ...resolveAutostartOpts(flags),
      repoRoot: REPO_ROOT,
      port,
      stateDir: getStateDir(),
      createLauncher: !flags['no-launcher'],
    });
  }

  let syncRes = { targets: 0, injected: 0 };
  try {
    syncRes = await syncAllTargetsOnce({ host, port, state, dbPath: flags.db });
  } catch {
    syncRes = { targets: 0, injected: 0 };
  }

  const portBusyByOther = syncRes.targets === 0 ? await isTcpPortOpen({ host, port }) : false;

  console.log(`Installed configuration at ${getStateDir()}`);
  console.log(`Built dist/skin.css (${manifest.cssBytes} B) and dist/skin.js (${manifest.jsBytes} B).`);
  if (autostartRes) {
    console.log(`Autostart daemon registered: ${autostartRes.servicePath} (loaded: ${autostartRes.serviceLoaded})`);
    if (autostartRes.serviceError) {
      console.log(`  Service note: ${autostartRes.serviceError}`);
    }
    if (autostartRes.launcherPath) {
      console.log(`Zero-tampering CDP launcher created: ${autostartRes.launcherPath}`);
    }
  }
  if (portBusyByOther) {
    console.log(`WARNING: ${host}:${port} is already occupied by another process (e.g. Chrome). Re-run install with a free --port.`);
  }
  if (syncRes.injected > 0) {
    console.log(`Injected live into ${syncRes.injected} Antigravity CDP target(s) on port ${port}.`);
  } else {
    console.log(`No active CDP target found on ${host}:${port} (this is normal if Antigravity was launched without CDP).`);
    if (autostartRes?.launcherPath) {
      if (process.platform === 'win32') {
        console.log(`\nNext time, open "${autostartRes.launcherPath}" (also added to Start Menu; you can pin it to Taskbar)`);
      } else {
        console.log(`\nNext time, open "${autostartRes.launcherPath}" (you can drag it to your Dock / Desktop)`);
      }
      console.log('and the Claude Desktop theme will apply automatically on every launch.');
    } else {
      printCdpHint(port);
    }
  }
}

async function cmdUpdate(flags) {
  let pulledCommits = false;
  let beforeSha = '';
  let afterSha = '';

  if (!flags['no-pull'] && existsSync(join(REPO_ROOT, '.git'))) {
    const revBefore = spawnSync('git', ['-C', REPO_ROOT, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' });
    beforeSha = revBefore.status === 0 ? revBefore.stdout.trim() : '';

    const pull = spawnSync('git', ['-C', REPO_ROOT, 'pull', '--ff-only'], { encoding: 'utf8' });
    if (pull.stdout) process.stdout.write(pull.stdout);
    if (pull.stderr) process.stderr.write(pull.stderr);
    if (pull.status !== 0) {
      console.error('\nFailed to pull updates cleanly. Commit or stash local changes, or run "npm run update -- --no-pull".');
      process.exit(1);
    }

    const revAfter = spawnSync('git', ['-C', REPO_ROOT, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' });
    afterSha = revAfter.status === 0 ? revAfter.stdout.trim() : '';
    if (beforeSha && afterSha && beforeSha !== afterSha) {
      pulledCommits = true;
      if (!flags['post-pull']) {
        console.log(`Updated repository ${beforeSha} -> ${afterSha}; reloading with updated scripts...`);
        const forwarded = process.argv
          .slice(2)
          .filter((arg) => arg !== 'update' && arg !== '--no-pull' && arg !== '--post-pull');
        const reexec = spawnSync(
          process.execPath,
          [join(REPO_ROOT, 'src', 'cli', 'index.mjs'), 'update', '--no-pull', '--post-pull', ...forwarded],
          { stdio: 'inherit' },
        );
        process.exit(reexec.status ?? 0);
      }
    }
  }

  const current = loadState();
  let nextCfg;
  try {
    nextCfg = resolveUpdateState(current, flags);
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }

  const opts = resolveAutostartOpts(flags);
  const autostartBefore = getAutostartStatus(opts);
  const hadDaemonBefore = getDaemonPid() > 0;

  const manifest = build(REPO_ROOT);
  const state = saveState(nextCfg);

  let autostartRes = null;
  let daemonReloaded = false;
  if (!flags['no-autostart'] && (autostartBefore.serviceInstalled || autostartBefore.launcherInstalled || flags.autostart)) {
    if (hadDaemonBefore && process.platform !== 'darwin') {
      await stopDaemonAndWait();
    }
    autostartRes = installAutostart({
      ...opts,
      repoRoot: REPO_ROOT,
      port: state.port,
      stateDir: getStateDir(),
      createLauncher: !flags['no-launcher'],
    });
    daemonReloaded = Boolean(autostartRes.serviceLoaded);
  } else if (hadDaemonBefore) {
    await stopDaemonAndWait();
    const child = spawn(
      process.execPath,
      [join(REPO_ROOT, 'src', 'daemon', 'daemon.mjs')],
      { detached: true, stdio: 'ignore', windowsHide: true },
    );
    child.unref();
    daemonReloaded = true;
  }

  let syncRes = { targets: 0, injected: 0 };
  if (state.enabled) {
    try {
      syncRes = await syncAllTargetsOnce({ host: state.host, port: state.port, state, dbPath: flags.db });
    } catch {
      syncRes = { targets: 0, injected: 0 };
    }
  }

  console.log(JSON.stringify({
    ok: true,
    updated: true,
    pulledCommits,
    ...(afterSha ? { head: afterSha } : {}),
    preservedState: {
      enabled: state.enabled,
      preset: state.preset,
      host: state.host,
      port: state.port,
    },
    manifest: {
      cssBytes: manifest.cssBytes,
      jsBytes: manifest.jsBytes,
    },
    autostartRefreshed: Boolean(autostartRes),
    daemonReloaded,
    ...(autostartRes?.launcherPath ? { launcherPath: autostartRes.launcherPath } : {}),
    ...syncRes,
  }, null, 2));
}

async function cmdEnable(flags) {
  const current = loadState();
  const preset = current.preset === 'native' ? 'auto' : current.preset;
  const state = saveState({
    enabled: true,
    preset,
    host: flags.host || current.host,
    port: Number(flags.port || current.port),
  });
  build(REPO_ROOT);
  const syncRes = await syncAllTargetsOnce({
    host: state.host,
    port: state.port,
    state,
    dbPath: flags.db,
  }).catch(() => ({ targets: 0, injected: 0 }));
  console.log(JSON.stringify({ ok: true, enabled: true, preset: state.preset, ...syncRes }, null, 2));
}

async function cmdDisable(flags) {
  const current = loadState();
  const state = saveState({
    enabled: false,
    host: flags.host || current.host,
    port: Number(flags.port || current.port),
  });
  const targets = await discoverTargets({ host: state.host, port: state.port }).catch(() => []);
  let disabledCount = 0;
  for (const t of targets) {
    const client = new CdpClient(t.webSocketDebuggerUrl);
    try {
      await client.connect();
      await client.setPreset('disabled');
      disabledCount += 1;
    } catch {} finally {
      client.close();
    }
  }
  console.log(JSON.stringify({ ok: true, enabled: false, targetsUpdated: disabledCount }, null, 2));
}

async function cmdPreset(presetArg, flags) {
  const allowed = new Set(['auto', 'absolutely', 'claude-warm', 'native']);
  const preset = String(presetArg || '').trim();
  if (!allowed.has(preset)) {
    console.error(`Invalid preset "${preset}". Choose one of: auto | absolutely | claude-warm | native`);
    process.exit(1);
  }
  const current = loadState();
  const state = saveState({
    enabled: true,
    preset,
    host: flags.host || current.host,
    port: Number(flags.port || current.port),
  });
  const syncRes = await syncAllTargetsOnce({
    host: state.host,
    port: state.port,
    state,
    dbPath: flags.db,
  }).catch(() => ({ targets: 0, injected: 0 }));
  console.log(JSON.stringify({ ok: true, preset, ...syncRes }, null, 2));
}

async function cmdStatus(flags) {
  const state = loadState();
  const host = String(flags.host || state.host || '127.0.0.1');
  const port = Number(flags.port || state.port || DEFAULT_CDP_PORT);
  const targets = await discoverTargets({ host, port }).catch(() => []);
  const daemonPid = getDaemonPid();
  const autostart = getAutostartStatus(resolveAutostartOpts(flags));
  console.log(JSON.stringify({
    state,
    stateDir: getStateDir(),
    daemonRunning: daemonPid > 0,
    daemonPid: daemonPid || null,
    autostart,
    cdpReachable: targets.length > 0,
    targets: targets.map((t) => ({ id: t.id, title: t.title, url: t.url })),
  }, null, 2));
}

async function cmdAutostart(subCmd, flags) {
  const action = String(subCmd || 'status').trim();
  const opts = resolveAutostartOpts(flags);
  if (action === 'install') {
    const state = loadState();
    const port = Number(flags.port || state.port || DEFAULT_CDP_PORT);
    const res = installAutostart({
      ...opts,
      repoRoot: REPO_ROOT,
      port,
      stateDir: getStateDir(),
      createLauncher: !flags['no-launcher'],
    });
    console.log(JSON.stringify(res, null, 2));
    return;
  }
  if (action === 'uninstall') {
    const res = uninstallAutostart(opts);
    console.log(JSON.stringify(res, null, 2));
    return;
  }
  if (action === 'status') {
    console.log(JSON.stringify(getAutostartStatus(opts), null, 2));
    return;
  }
  console.error(`Unknown autostart subcommand "${action}". Use: install | uninstall | status`);
  process.exit(1);
}

async function cmdDaemon(flags) {
  const state = loadState();
  const host = String(flags.host || state.host || '127.0.0.1');
  const port = Number(flags.port || state.port || DEFAULT_CDP_PORT);

  if (flags.stop) {
    const pid = getDaemonPid();
    if (pid > 0) {
      process.kill(pid, 'SIGTERM');
      console.log(`Stopped daemon PID ${pid}.`);
    } else {
      console.log('No running theme daemon found.');
    }
    return;
  }

  if (flags.background) {
    const existing = getDaemonPid();
    if (existing > 0) {
      console.log(`Daemon already running (PID ${existing}).`);
      return;
    }
    const child = spawn(
      process.execPath,
      [join(REPO_ROOT, 'src', 'daemon', 'daemon.mjs')],
      { detached: true, stdio: 'ignore', windowsHide: true },
    );
    child.unref();
    console.log(`Started theme daemon in background (PID ${child.pid}).`);
    return;
  }

  console.log(`Starting theme hot-reload daemon on CDP ${host}:${port} (Ctrl+C to stop)...`);
  await startDaemon({ host, port, dbPath: flags.db });
}

async function cmdVerify(flags) {
  const manifest = build(REPO_ROOT);
  const assets = readBundleAssets(REPO_ROOT);
  const state = loadState();
  const host = String(flags.host || state.host || '127.0.0.1');
  const port = Number(flags.port || state.port || DEFAULT_CDP_PORT);
  const analyticsData = loadAnalytics({ dbPath: flags.db });

  let targets = await discoverTargets({ host, port }).catch(() => []);
  let mode = 'live';
  let isolated = null;

  if (targets.length === 0) {
    if (flags['live-only']) {
      console.log(JSON.stringify({ ok: false, error: `No CDP target on ${host}:${port}` }, null, 2));
      process.exit(1);
    }
    const fixturePath = join(REPO_ROOT, 'test', 'fixtures', 'antigravity-harness.html');
    isolated = await launchIsolatedVerifyChrome(fixturePath);
    targets = [isolated.target];
    mode = 'isolated-headless';
  }

  const client = new CdpClient(targets[0].webSocketDebuggerUrl);
  try {
    await client.connect();
    // First injection
    await client.injectSkin({
      css: assets.css,
      js: assets.js,
      preset: state.preset === 'native' ? 'auto' : state.preset,
      disabled: false,
      analyticsData,
    });
    // Second injection (hot-reload idempotency test)
    await client.injectSkin({
      css: assets.css,
      js: assets.js,
      preset: state.preset === 'native' ? 'auto' : state.preset,
      disabled: false,
      analyticsData,
    });

    const summary = await client.evaluate(`(function() {
      var styleEl = document.getElementById('ag-claude-skin-css');
      var dashboards = document.querySelectorAll('[data-ag-home-dashboard="1"]');
      var clawds = document.querySelectorAll('#ag-clawd-mascot');
      return {
        hasStyle: Boolean(styleEl && styleEl.textContent.length > 0),
        hasRuntime: Boolean(window.__agClaudeSkin && window.__agClaudeSkin.version),
        dashboardCount: dashboards.length,
        clawdCount: clawds.length,
      };
    })()`);

    const ok =
      Boolean(summary.hasStyle) &&
      Boolean(summary.hasRuntime) &&
      summary.dashboardCount === 1 &&
      summary.clawdCount === 1 &&
      client.pageErrors.length === 0;

    console.log(JSON.stringify({
      ok,
      mode,
      hotReload: true,
      manifest: { cssBytes: manifest.cssBytes, jsBytes: manifest.jsBytes },
      summary,
      pageErrors: client.pageErrors,
    }, null, 2));

    if (!ok) process.exitCode = 1;
  } finally {
    if (isolated) {
      await client.removeSkin();
    }
    client.close();
    if (isolated) isolated.cleanup();
  }
}

async function cmdUninstall(flags) {
  const state = loadState();
  const host = String(flags.host || state.host || '127.0.0.1');
  const port = Number(flags.port || state.port || DEFAULT_CDP_PORT);

  // Unload LaunchAgent/systemd service first so KeepAlive does not respawn the daemon
  const autostartRemoved = uninstallAutostart(resolveAutostartOpts(flags));

  const pid = getDaemonPid();
  if (pid > 0) {
    try { process.kill(pid, 'SIGTERM'); } catch {}
  }

  const targets = await discoverTargets({ host, port }).catch(() => []);
  let cleaned = 0;
  for (const t of targets) {
    const client = new CdpClient(t.webSocketDebuggerUrl);
    try {
      await client.connect();
      await client.removeSkin();
      cleaned += 1;
    } catch {} finally {
      client.close();
    }
  }

  const stateDir = getStateDir();
  if (existsSync(stateDir)) {
    rmSync(stateDir, { recursive: true, force: true });
  }
  console.log(JSON.stringify({
    ok: true,
    uninstalled: true,
    cdpCleaned: cleaned,
    removedStateDir: stateDir,
    autostartRemoved,
  }, null, 2));
}

function printHelp() {
  console.log(`claudify-antigravity CLI (zero tampering, CDP runtime injection)

Usage:
  claudify-antigravity <command> [options]

Commands:
  install [--port 9333] [--preset auto] [--no-autostart] [--no-launcher]
                                          Build assets, set up autostart + launcher, inject if CDP open
  update [--no-pull] [--port 9333] [--preset <name>]
                                          Pull latest updates, preserve settings, reload daemon/launcher & hot-inject
  autostart <install|uninstall|status>    Manage login autostart daemon & CDP launcher
  enable                                  Enable theme and inject into live targets
  disable                                 Disable theme and restore native appearance
  preset <auto|absolutely|claude-warm|native>
                                          Switch theme preset cleanly
  status                                  Show state, daemon PID, autostart, and CDP reachability
  daemon [--background] [--stop]          Start/stop file-watching CDP hot-reload daemon
  verify [--port 9333] [--live-only]      Verify build, CDP hot-reload, and zero page errors
  uninstall                               Remove injected UI, autostart/launcher, and local state`);
}

async function main() {
  const { pos, flags } = parseArgs(process.argv.slice(2));
  const cmd = pos[0] || 'help';

  switch (cmd) {
    case 'install':
      await cmdInstall(flags);
      break;
    case 'update':
      await cmdUpdate(flags);
      break;
    case 'autostart':
      await cmdAutostart(pos[1], flags);
      break;
    case 'enable':
      await cmdEnable(flags);
      break;
    case 'disable':
      await cmdDisable(flags);
      break;
    case 'preset':
      await cmdPreset(pos[1], flags);
      break;
    case 'status':
      await cmdStatus(flags);
      break;
    case 'daemon':
      await cmdDaemon(flags);
      break;
    case 'verify':
      await cmdVerify(flags);
      break;
    case 'uninstall':
      await cmdUninstall(flags);
      break;
    default:
      printHelp();
      break;
  }
}

if (isMainModule(import.meta.url)) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
