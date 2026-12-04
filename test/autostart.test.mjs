import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import {
  buildDarwinLauncherAppleScript,
  buildWindowsLauncherVbs,
  getAutostartStatus,
  installAutostart,
  uninstallAutostart,
} from '../src/cli/autostart.mjs';
import { resolveUpdateState } from '../src/cli/index.mjs';
import { createMissingCdpTracker } from '../src/daemon/daemon.mjs';
import {
  findAntigravityBinary,
  findChromeBinary,
  isMainModule,
} from '../src/daemon/platform.mjs';

test('findAntigravityBinary and findChromeBinary resolve across darwin, win32, and linux', () => {
  const root = mkdtempSync(join(tmpdir(), 'ag-bin-find-'));
  try {
    const winLocal = join(root, 'LocalAppData');
    const winExe = join(winLocal, 'Programs', 'Antigravity', 'Antigravity.exe');
    const winEdge = join(root, 'PF86', 'Microsoft', 'Edge', 'Application', 'msedge.exe');
    mkdirSync(join(winLocal, 'Programs', 'Antigravity'), { recursive: true });
    mkdirSync(join(root, 'PF86', 'Microsoft', 'Edge', 'Application'), { recursive: true });
    writeFileSync(winExe, '');
    writeFileSync(winEdge, '');

    const foundAgWin = findAntigravityBinary({
      platform: 'win32',
      homeDir: root,
      env: { LOCALAPPDATA: winLocal, PROGRAMFILES: join(root, 'PF'), 'PROGRAMFILES(X86)': join(root, 'PF86') },
    });
    assert.equal(foundAgWin, winExe);

    const foundChromeWin = findChromeBinary({
      platform: 'win32',
      homeDir: root,
      env: { LOCALAPPDATA: winLocal, PROGRAMFILES: join(root, 'PF'), 'PROGRAMFILES(X86)': join(root, 'PF86') },
    });
    assert.equal(foundChromeWin, winEdge);

    const linuxAg = join(root, '.local', 'bin', 'antigravity');
    mkdirSync(join(root, '.local', 'bin'), { recursive: true });
    writeFileSync(linuxAg, '');
    const foundAgLinux = findAntigravityBinary({
      platform: 'linux',
      homeDir: root,
      env: {},
    });
    assert.equal(foundAgLinux, linuxAg);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('isMainModule handles exact matches and case-insensitive win32 checks', () => {
  const url = pathToFileURL(join(process.cwd(), 'src', 'cli', 'index.mjs')).href;
  assert.equal(isMainModule(url, join(process.cwd(), 'src', 'cli', 'index.mjs')), true);
  assert.equal(isMainModule(url, join(process.cwd(), 'SRC', 'CLI', 'INDEX.MJS'), 'win32'), true);
  assert.equal(isMainModule(url, join(process.cwd(), 'other.mjs')), false);
});

test('autostart installs and uninstalls cleanly on darwin in isolated home', () => {
  const home = mkdtempSync(join(tmpdir(), 'ag-auto-darwin-'));
  try {
    const res = installAutostart({
      homeDir: home,
      repoRoot: '/opt/antigravity-claude-theme',
      port: 9333,
      platform: 'darwin',
      nodePath: '/usr/local/bin/node',
      skipServiceControl: true,
    });
    assert.equal(res.ok, true);
    assert.equal(existsSync(res.servicePath), true);
    assert.equal(existsSync(res.launcherPath), true);

    const plist = readFileSync(res.servicePath, 'utf8');
    assert.match(plist, /com\.antigravity\.claude-theme/);
    assert.match(plist, /daemon\.mjs/);
    assert.match(plist, /<key>RunAtLoad<\/key>/);
    assert.match(plist, /<key>KeepAlive<\/key>/);

    const launchBin = join(res.launcherPath, 'Contents', 'MacOS', 'launch');
    const launchText = readFileSync(launchBin, 'utf8');
    assert.match(launchText, /--remote-debugging-port=9333/);
    assert.match(launchText, /--remote-allow-origins=\*/);
    if (process.platform !== 'win32') {
      assert.ok((statSync(launchBin).mode & 0o111) !== 0, 'launch script should be executable');
    }
    assert.equal(existsSync(join(res.launcherPath, 'Contents', 'Info.plist')), true);

    const st = getAutostartStatus({ homeDir: home, platform: 'darwin' });
    assert.equal(st.serviceInstalled, true);
    assert.equal(st.launcherInstalled, true);

    const un = uninstallAutostart({ homeDir: home, platform: 'darwin', skipServiceControl: true });
    assert.equal(un.removedService, true);
    assert.equal(un.removedLauncher, true);
    assert.equal(existsSync(res.servicePath), false);
    assert.equal(existsSync(res.launcherPath), false);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('autostart installs hidden VBS daemon + silent launcher and uninstalls cleanly on win32', () => {
  const home = mkdtempSync(join(tmpdir(), 'ag-auto-win32-'));
  try {
    const fakeLocal = join(home, 'AppData', 'Local');
    const fakeExe = join(fakeLocal, 'Programs', 'Antigravity', 'Antigravity.exe');
    mkdirSync(join(fakeLocal, 'Programs', 'Antigravity'), { recursive: true });
    writeFileSync(fakeExe, '');

    const res = installAutostart({
      homeDir: home,
      repoRoot: join(home, 'antigravity-claude-theme'),
      port: 9333,
      platform: 'win32',
      nodePath: join(home, 'nodejs', 'node.exe'),
      env: { LOCALAPPDATA: fakeLocal },
      skipServiceControl: true,
    });

    assert.equal(res.ok, true);
    assert.equal(existsSync(res.servicePath), true);
    assert.equal(existsSync(res.launcherScriptPath), true);

    const startupVbs = readFileSync(res.servicePath, 'utf8');
    assert.match(startupVbs, /CreateObject\("WScript\.Shell"\)/);
    assert.match(startupVbs, /daemon\.mjs/);
    assert.match(startupVbs, /, 0, False/);

    const launcherVbs = readFileSync(res.launcherScriptPath, 'utf8');
    assert.match(launcherVbs, /--remote-debugging-port=9333/);
    assert.match(launcherVbs, /--remote-allow-origins=\*/);
    assert.match(launcherVbs, /Antigravity\.exe/);
    assert.match(launcherVbs, /Win32_Process/);
    assert.match(launcherVbs, /MsgBox/);
    assert.match(launcherVbs, /taskkill \/IM Antigravity\.exe/);
    assert.doesNotMatch(launcherVbs, /\/F\b/i);
    assert.doesNotMatch(launcherVbs, /start "" node/);

    const st = getAutostartStatus({ homeDir: home, platform: 'win32' });
    assert.equal(st.serviceInstalled, true);
    assert.equal(st.launcherInstalled, true);

    const un = uninstallAutostart({ homeDir: home, platform: 'win32', skipServiceControl: true });
    assert.equal(un.removedService, true);
    assert.equal(un.removedLauncher, true);
    assert.equal(existsSync(res.servicePath), false);
    assert.equal(existsSync(res.launcherScriptPath), false);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('autostart installs and uninstalls cleanly on linux in isolated home', () => {
  const home = mkdtempSync(join(tmpdir(), 'ag-auto-linux-'));
  try {
    const res = installAutostart({
      homeDir: home,
      repoRoot: '/opt/antigravity-claude-theme',
      port: 9333,
      platform: 'linux',
      nodePath: 'node',
      skipServiceControl: true,
    });
    assert.equal(existsSync(res.servicePath), true);
    assert.equal(existsSync(res.launcherPath), true);
    const launcherContent = readFileSync(res.launcherPath, 'utf8');
    assert.match(launcherContent, /--remote-debugging-port=9333/);

    const un = uninstallAutostart({ homeDir: home, platform: 'linux', skipServiceControl: true });
    assert.equal(un.removedService, true);
    assert.equal(un.removedLauncher, true);
    assert.equal(existsSync(res.servicePath), false);
    assert.equal(existsSync(res.launcherPath), false);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('smart launcher generators use graceful quit prompts without force-kill', () => {
  const appleScript = buildDarwinLauncherAppleScript({
    port: 9333,
    appPath: '/Applications/Antigravity.app',
  });
  assert.match(appleScript, /nc -z 127\.0\.0\.1/);
  assert.match(appleScript, /Reopen with Theme/);
  assert.match(appleScript, /tell application "Antigravity" to quit/);
  assert.doesNotMatch(appleScript, /kill\s+-9/i);

  const vbs = buildWindowsLauncherVbs({
    nodePath: 'C:\\Program Files\\nodejs\\node.exe',
    daemonScript: 'C:\\claudify\\daemon.mjs',
    port: 9333,
    antigravityExe: 'C:\\Programs\\Antigravity\\Antigravity.exe',
  });
  assert.match(vbs, /Win32_Process/);
  assert.match(vbs, /--remote-debugging-port=9333/);
  assert.match(vbs, /MsgBox\(/);
  assert.match(vbs, /taskkill \/IM Antigravity\.exe/);
  assert.doesNotMatch(vbs, /\/F\b/i);
});

test('createMissingCdpTracker notifies once per PID after 2 consecutive misses and resets cleanly', () => {
  const tracker = createMissingCdpTracker({ requiredStreak: 2 });

  // Disabled theme or active CDP target never notifies
  assert.deepEqual(tracker.evaluate({ enabled: false, targetsCount: 0, hostPid: 123 }), { shouldNotify: false });
  assert.deepEqual(tracker.evaluate({ enabled: true, targetsCount: 1, hostPid: 123 }), { shouldNotify: false });

  // 1st miss -> waits for confirmation poll
  assert.deepEqual(tracker.evaluate({ enabled: true, targetsCount: 0, hostPid: 500 }), { shouldNotify: false });
  // 2nd consecutive miss -> notify once for PID 500
  assert.deepEqual(tracker.evaluate({ enabled: true, targetsCount: 0, hostPid: 500 }), {
    shouldNotify: true,
    hostPid: 500,
  });
  // 3rd+ miss for same PID -> do not spam
  assert.deepEqual(tracker.evaluate({ enabled: true, targetsCount: 0, hostPid: 500 }), { shouldNotify: false });

  // CDP reconnect resets state; later restart with new PID notifies again after 2 misses
  assert.deepEqual(tracker.evaluate({ enabled: true, targetsCount: 1, hostPid: 500 }), { shouldNotify: false });
  assert.deepEqual(tracker.evaluate({ enabled: true, targetsCount: 0, hostPid: 900 }), { shouldNotify: false });
  assert.deepEqual(tracker.evaluate({ enabled: true, targetsCount: 0, hostPid: 900 }), {
    shouldNotify: true,
    hostPid: 900,
  });
});

test('resolveUpdateState preserves custom settings and validates explicit overrides', () => {
  const preserved = resolveUpdateState({
    enabled: false,
    preset: 'claude-warm',
    host: '127.0.0.1',
    port: 9444,
  });
  assert.deepEqual(preserved, {
    enabled: false,
    preset: 'claude-warm',
    host: '127.0.0.1',
    port: 9444,
  });

  const overridden = resolveUpdateState(
    { enabled: true, preset: 'claude-warm', host: '127.0.0.1', port: 9444 },
    { preset: 'absolutely', port: '9333' },
  );
  assert.deepEqual(overridden, {
    enabled: true,
    preset: 'absolutely',
    host: '127.0.0.1',
    port: 9333,
  });

  assert.throws(() => resolveUpdateState({}, { preset: 'invalid-theme' }), /Invalid preset/);
});
