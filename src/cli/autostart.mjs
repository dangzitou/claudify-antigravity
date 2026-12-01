import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { REPO_ROOT } from '../../scripts/build.mjs';
import { DEFAULT_CDP_PORT } from '../daemon/cdp-client.mjs';
import { findAntigravityBinary } from '../daemon/platform.mjs';

function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function escapeVbs(str) {
  return String(str).replace(/"/g, '""');
}

function escapePsSingleQuote(str) {
  return String(str).replace(/'/g, "''");
}

function resolveWindowsDesktopDir(homeDir, useHostEnv) {
  if (useHostEnv) {
    try {
      const res = spawnSync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', "[Environment]::GetFolderPath('Desktop')"],
        { encoding: 'utf8', windowsHide: true },
      );
      if (res.status === 0 && res.stdout) {
        const resolved = res.stdout.trim();
        if (resolved) return resolved;
      }
    } catch {}
  }
  return join(homeDir, 'Desktop');
}

export function getAutostartPaths({
  homeDir = homedir(),
  platform = process.platform,
  env = process.env,
} = {}) {
  if (platform === 'darwin') {
    return {
      platform,
      servicePath: join(homeDir, 'Library', 'LaunchAgents', 'com.antigravity.claude-theme.plist'),
      launcherPath: join(homeDir, 'Applications', 'Antigravity Claude.app'),
    };
  }
  if (platform === 'win32') {
    const useHostEnv = platform === process.platform && homeDir === homedir();
    const appData = (useHostEnv && env.APPDATA) ? env.APPDATA : join(homeDir, 'AppData', 'Roaming');
    const localAppData = (useHostEnv && env.LOCALAPPDATA) ? env.LOCALAPPDATA : join(homeDir, 'AppData', 'Local');
    const desktopDir = resolveWindowsDesktopDir(homeDir, useHostEnv);
    return {
      platform,
      servicePath: join(
        appData,
        'Microsoft',
        'Windows',
        'Start Menu',
        'Programs',
        'Startup',
        'AntigravityClaudeThemeDaemon.vbs',
      ),
      launcherScriptDir: join(localAppData, 'AntigravityClaudeTheme'),
      launcherScriptPath: join(localAppData, 'AntigravityClaudeTheme', 'launch-antigravity-claude.vbs'),
      launcherPath: join(desktopDir, 'Antigravity Claude.lnk'),
      fallbackCmdPath: join(desktopDir, 'Antigravity Claude.cmd'),
      startMenuLauncherPath: join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Antigravity Claude.lnk'),
    };
  }
  return {
    platform,
    servicePath: join(homeDir, '.config', 'systemd', 'user', 'antigravity-claude-theme.service'),
    launcherPath: join(homeDir, '.local', 'share', 'applications', 'antigravity-claude.desktop'),
  };
}

function buildDarwinPlist({ nodePath, daemonScript, stateDir }) {
  const outLog = join(stateDir, 'daemon.out.log');
  const errLog = join(stateDir, 'daemon.err.log');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.antigravity.claude-theme</string>
  <key>ProgramArguments</key>
  <array>
    <string>${escapeXml(nodePath)}</string>
    <string>${escapeXml(daemonScript)}</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>${escapeXml(outLog)}</string>
  <key>StandardErrorPath</key>
  <string>${escapeXml(errLog)}</string>
</dict>
</plist>
`;
}

function buildDarwinLauncher({ launcherPath, port, appPath, skipServiceControl = false }) {
  if (existsSync(launcherPath)) {
    rmSync(launcherPath, { recursive: true, force: true });
  }
  mkdirSync(dirname(launcherPath), { recursive: true });

  const iconCandidates = [
    appPath ? join(appPath, 'Contents', 'Resources', 'icon.icns') : '',
    '/Applications/Antigravity.app/Contents/Resources/icon.icns',
  ].filter(Boolean);
  const systemIcon = iconCandidates.find((p) => existsSync(p));
  const targetArg = appPath ? `\\"${appPath}\\"` : '-a \\"Antigravity\\"';

  if (!skipServiceControl) {
    const appleScript = `do shell script "open ${targetArg} --args --remote-debugging-port=${Number(port)} --remote-allow-origins=*"`;
    const osa = spawnSync('osacompile', ['-o', launcherPath, '-e', appleScript], { encoding: 'utf8' });
    if (osa.status === 0 && existsSync(launcherPath)) {
      if (systemIcon) {
        const resDir = join(launcherPath, 'Contents', 'Resources');
        mkdirSync(resDir, { recursive: true });
        copyFileSync(systemIcon, join(resDir, 'applet.icns'));
      }
      spawnSync('xattr', ['-cr', launcherPath], { encoding: 'utf8' });
      spawnSync('codesign', ['--force', '--deep', '--sign', '-', launcherPath], { encoding: 'utf8' });
      const lsregister = '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister';
      if (existsSync(lsregister)) {
        spawnSync(lsregister, ['-f', launcherPath], { encoding: 'utf8' });
      }
      return;
    }
  }

  // Fallback for simulated tests or environments without osacompile
  const macOsDir = join(launcherPath, 'Contents', 'MacOS');
  const resDir = join(launcherPath, 'Contents', 'Resources');
  mkdirSync(macOsDir, { recursive: true });

  const shellTarget = appPath ? `"${appPath}"` : '-a "Antigravity"';
  const launchScript = `#!/bin/zsh
open ${shellTarget} --args --remote-debugging-port=${Number(port)} --remote-allow-origins=*
`;
  const launchBinPath = join(macOsDir, 'launch');
  writeFileSync(launchBinPath, launchScript, 'utf8');
  chmodSync(launchBinPath, 0o755);

  let iconEntry = '';
  if (systemIcon) {
    mkdirSync(resDir, { recursive: true });
    copyFileSync(systemIcon, join(resDir, 'icon.icns'));
    iconEntry = '\n  <key>CFBundleIconFile</key><string>icon.icns</string>';
  }

  const infoPlist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>Antigravity Claude</string>
  <key>CFBundleDisplayName</key><string>Antigravity Claude</string>
  <key>CFBundleExecutable</key><string>launch</string>
  <key>CFBundleIdentifier</key><string>com.antigravity.claude-theme.launcher</string>
  <key>CFBundleVersion</key><string>1.0.0</string>
  <key>CFBundlePackageType</key><string>APPL</string>${iconEntry}
</dict>
</plist>
`;
  writeFileSync(join(launcherPath, 'Contents', 'Info.plist'), infoPlist, 'utf8');
}

function buildWindowsStartupVbs({ nodePath, daemonScript }) {
  return [
    'Set WshShell = CreateObject("WScript.Shell")',
    `WshShell.Run """${escapeVbs(nodePath)}"" ""${escapeVbs(daemonScript)}""", 0, False`,
    '',
  ].join('\r\n');
}

function buildWindowsLauncherVbs({ nodePath, daemonScript, port, antigravityExe }) {
  const discoveredBlock = antigravityExe
    ? `If FSO.FileExists("${escapeVbs(antigravityExe)}") Then exePath = "${escapeVbs(antigravityExe)}"`
    : 'exePath = ""';

  return [
    'Set WshShell = CreateObject("WScript.Shell")',
    'Set FSO = CreateObject("Scripting.FileSystemObject")',
    `WshShell.Run """${escapeVbs(nodePath)}"" ""${escapeVbs(daemonScript)}""", 0, False`,
    discoveredBlock,
    'If exePath = "" Then',
    '  p1 = WshShell.ExpandEnvironmentStrings("%LOCALAPPDATA%\\Programs\\Antigravity\\Antigravity.exe")',
    '  p2 = WshShell.ExpandEnvironmentStrings("%LOCALAPPDATA%\\Antigravity\\Antigravity.exe")',
    '  p3 = WshShell.ExpandEnvironmentStrings("%PROGRAMFILES%\\Antigravity\\Antigravity.exe")',
    '  p4 = WshShell.ExpandEnvironmentStrings("%PROGRAMFILES(X86)%\\Antigravity\\Antigravity.exe")',
    '  If FSO.FileExists(p1) Then',
    '    exePath = p1',
    '  ElseIf FSO.FileExists(p2) Then',
    '    exePath = p2',
    '  ElseIf FSO.FileExists(p3) Then',
    '    exePath = p3',
    '  ElseIf FSO.FileExists(p4) Then',
    '    exePath = p4',
    '  Else',
    '    exePath = "Antigravity.exe"',
    '  End If',
    'End If',
    `WshShell.Run """" & exePath & """ --remote-debugging-port=${Number(port)} --remote-allow-origins=*", 1, False`,
    '',
  ].join('\r\n');
}

function createWindowsShortcuts({ shortcutPaths, launcherScriptPath, antigravityExe }) {
  const lines = ['$ws = New-Object -ComObject WScript.Shell'];
  for (const lnkPath of shortcutPaths) {
    lines.push(`$s = $ws.CreateShortcut('${escapePsSingleQuote(lnkPath)}')`);
    lines.push("$s.TargetPath = 'wscript.exe'");
    lines.push(`$s.Arguments = '//B //Nologo "${escapePsSingleQuote(launcherScriptPath)}"'`);
    lines.push("$s.Description = 'Launch Antigravity with Claude Desktop Theme'");
    if (antigravityExe) {
      lines.push(`$s.IconLocation = '${escapePsSingleQuote(antigravityExe)},0'`);
    }
    lines.push('$s.Save()');
  }
  const res = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', lines.join('; ')],
    { encoding: 'utf8', windowsHide: true },
  );
  return res.status === 0;
}

function runLaunchctl(args) {
  return spawnSync('launchctl', args, { encoding: 'utf8' });
}

export function installAutostart({
  homeDir = homedir(),
  repoRoot = REPO_ROOT,
  port = DEFAULT_CDP_PORT,
  platform = process.platform,
  nodePath = process.execPath,
  stateDir,
  env = process.env,
  skipServiceControl = false,
  createLauncher = true,
} = {}) {
  const paths = getAutostartPaths({ homeDir, platform, env });
  const effectiveStateDir = stateDir || join(homeDir, '.antigravity-claude-theme');
  const daemonScript = join(repoRoot, 'src', 'daemon', 'daemon.mjs');

  mkdirSync(effectiveStateDir, { recursive: true });
  mkdirSync(dirname(paths.servicePath), { recursive: true });

  let serviceLoaded = false;
  let serviceError = null;
  let extraLaunchers = [];

  if (platform === 'darwin') {
    const appPath = findAntigravityBinary({ platform, homeDir, env });
    const plistContent = buildDarwinPlist({ nodePath, daemonScript, stateDir: effectiveStateDir });
    writeFileSync(paths.servicePath, plistContent, 'utf8');

    if (!skipServiceControl && typeof process.getuid === 'function') {
      const domain = `gui/${process.getuid()}`;
      runLaunchctl(['bootout', domain, paths.servicePath]);
      const res = runLaunchctl(['bootstrap', domain, paths.servicePath]);
      if (res.status === 0) {
        serviceLoaded = true;
      } else {
        serviceError = (res.stderr || res.stdout || `launchctl exit ${res.status}`).trim();
      }
    }

    if (createLauncher) {
      buildDarwinLauncher({ launcherPath: paths.launcherPath, port, appPath, skipServiceControl });
    }
  } else if (platform === 'win32') {
    const antigravityExe = findAntigravityBinary({ platform, homeDir, env });
    const vbs = buildWindowsStartupVbs({ nodePath, daemonScript });
    writeFileSync(paths.servicePath, vbs, 'utf8');

    if (!skipServiceControl) {
      try {
        const child = spawn(nodePath, [daemonScript], {
          detached: true,
          stdio: 'ignore',
          windowsHide: true,
        });
        child.unref();
        serviceLoaded = true;
      } catch (err) {
        serviceError = err.message;
      }
    }

    if (createLauncher) {
      mkdirSync(paths.launcherScriptDir, { recursive: true });
      const launcherVbs = buildWindowsLauncherVbs({
        nodePath,
        daemonScript,
        port,
        antigravityExe,
      });
      writeFileSync(paths.launcherScriptPath, launcherVbs, 'utf8');

      let lnkOk = false;
      if (!skipServiceControl) {
        mkdirSync(dirname(paths.launcherPath), { recursive: true });
        mkdirSync(dirname(paths.startMenuLauncherPath), { recursive: true });
        lnkOk = createWindowsShortcuts({
          shortcutPaths: [paths.launcherPath, paths.startMenuLauncherPath],
          launcherScriptPath: paths.launcherScriptPath,
          antigravityExe,
        });
        if (lnkOk) {
          extraLaunchers.push(paths.startMenuLauncherPath);
        }
      }

      if (!lnkOk) {
        mkdirSync(dirname(paths.fallbackCmdPath), { recursive: true });
        const cmd = `@echo off\r\nwscript.exe //B //Nologo "${paths.launcherScriptPath}"\r\n`;
        writeFileSync(paths.fallbackCmdPath, cmd, 'utf8');
        extraLaunchers.push(paths.fallbackCmdPath);
      }
    }
  } else {
    const serviceUnit = `[Unit]
Description=Antigravity Claude Theme CDP Hot-Reload Daemon
After=graphical-session.target

[Service]
Type=simple
ExecStart="${nodePath}" "${daemonScript}"
Restart=on-failure
RestartSec=3

[Install]
WantedBy=default.target
`;
    writeFileSync(paths.servicePath, serviceUnit, 'utf8');

    if (!skipServiceControl) {
      spawnSync('systemctl', ['--user', 'daemon-reload'], { encoding: 'utf8' });
      const res = spawnSync('systemctl', ['--user', 'enable', '--now', 'antigravity-claude-theme.service'], {
        encoding: 'utf8',
      });
      if (res.status === 0) {
        serviceLoaded = true;
      } else {
        serviceError = (res.stderr || res.stdout || `systemctl exit ${res.status}`).trim();
      }
    }

    if (createLauncher) {
      mkdirSync(dirname(paths.launcherPath), { recursive: true });
      const desktop = `[Desktop Entry]
Type=Application
Name=Antigravity Claude
Comment=Launch Antigravity with Claude Desktop Theme CDP support
Exec=antigravity --remote-debugging-port=${Number(port)} --remote-allow-origins=*
Terminal=false
Categories=Development;IDE;
`;
      writeFileSync(paths.launcherPath, desktop, 'utf8');
    }
  }

  const effectiveLauncher = !createLauncher
    ? null
    : existsSync(paths.launcherPath)
      ? paths.launcherPath
      : (paths.launcherScriptPath && existsSync(paths.launcherScriptPath))
        ? paths.launcherScriptPath
        : paths.launcherPath;

  return {
    ok: true,
    platform,
    servicePath: paths.servicePath,
    launcherPath: effectiveLauncher,
    launcherScriptPath: createLauncher ? (paths.launcherScriptPath || null) : null,
    extraLaunchers,
    serviceLoaded,
    serviceError,
  };
}

export function uninstallAutostart({
  homeDir = homedir(),
  platform = process.platform,
  env = process.env,
  skipServiceControl = false,
} = {}) {
  const paths = getAutostartPaths({ homeDir, platform, env });

  if (!skipServiceControl) {
    if (platform === 'darwin' && typeof process.getuid === 'function') {
      runLaunchctl(['bootout', `gui/${process.getuid()}`, paths.servicePath]);
    } else if (platform === 'linux') {
      spawnSync('systemctl', ['--user', 'disable', '--now', 'antigravity-claude-theme.service'], {
        encoding: 'utf8',
      });
    }
  }

  let removedService = false;
  if (existsSync(paths.servicePath)) {
    rmSync(paths.servicePath, { recursive: true, force: true });
    removedService = true;
  }

  let removedLauncher = false;
  const launcherTargets = [
    paths.launcherPath,
    paths.fallbackCmdPath,
    paths.startMenuLauncherPath,
    paths.launcherScriptDir,
  ].filter(Boolean);

  for (const target of launcherTargets) {
    if (existsSync(target)) {
      rmSync(target, { recursive: true, force: true });
      removedLauncher = true;
    }
  }

  return {
    ok: true,
    platform,
    removedService,
    removedLauncher,
    servicePath: paths.servicePath,
    launcherPath: paths.launcherPath,
  };
}

export function getAutostartStatus({
  homeDir = homedir(),
  platform = process.platform,
  env = process.env,
} = {}) {
  const paths = getAutostartPaths({ homeDir, platform, env });
  const launcherInstalled = Boolean(
    existsSync(paths.launcherPath) ||
    (paths.launcherScriptPath && existsSync(paths.launcherScriptPath)) ||
    (paths.fallbackCmdPath && existsSync(paths.fallbackCmdPath)),
  );
  return {
    platform,
    serviceInstalled: existsSync(paths.servicePath),
    servicePath: paths.servicePath,
    launcherInstalled,
    launcherPath: paths.launcherPath,
    ...(paths.startMenuLauncherPath ? { startMenuLauncherPath: paths.startMenuLauncherPath } : {}),
  };
}
