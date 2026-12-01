import { existsSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

function safeRealpath(p) {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
}

/**
 * Reliable ESM entry check across npm link symlinks and Windows drive-letter casing.
 */
export function isMainModule(metaUrl, argv1 = process.argv[1], platform = process.platform) {
  if (!metaUrl || !argv1) return false;
  const selfPath = safeRealpath(fileURLToPath(metaUrl));
  const argPath = safeRealpath(argv1);
  if (platform === 'win32') {
    return selfPath.toLowerCase() === argPath.toLowerCase();
  }
  return selfPath === argPath;
}

/**
 * Discover Antigravity Desktop binary/bundle path across macOS, Windows, and Linux.
 */
export function findAntigravityBinary({
  platform = process.platform,
  homeDir = homedir(),
  env = process.env,
  exists = existsSync,
} = {}) {
  const candidates = [];
  if (env.AG_APP_PATH) candidates.push(env.AG_APP_PATH);

  if (platform === 'darwin') {
    candidates.push(
      '/Applications/Antigravity.app',
      join(homeDir, 'Applications', 'Antigravity.app'),
    );
  } else if (platform === 'win32') {
    const localAppData = env.LOCALAPPDATA || join(homeDir, 'AppData', 'Local');
    const progFiles = env.PROGRAMFILES || 'C:\\Program Files';
    const progFiles86 = env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)';
    candidates.push(
      join(localAppData, 'Programs', 'Antigravity', 'Antigravity.exe'),
      join(localAppData, 'Antigravity', 'Antigravity.exe'),
      join(progFiles, 'Antigravity', 'Antigravity.exe'),
      join(progFiles86, 'Antigravity', 'Antigravity.exe'),
    );
  } else {
    candidates.push(
      '/usr/bin/antigravity',
      '/usr/local/bin/antigravity',
      join(homeDir, '.local', 'bin', 'antigravity'),
    );
  }

  return candidates.find((p) => p && exists(p)) || '';
}

/**
 * Discover Chrome/Chromium/Edge binary for isolated headless CDP verification.
 */
export function findChromeBinary({
  platform = process.platform,
  homeDir = homedir(),
  env = process.env,
  exists = existsSync,
} = {}) {
  const candidates = [];
  if (env.CHROME_BIN) candidates.push(env.CHROME_BIN);

  if (platform === 'darwin') {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    );
  } else if (platform === 'win32') {
    const localAppData = env.LOCALAPPDATA || join(homeDir, 'AppData', 'Local');
    const progFiles = env.PROGRAMFILES || 'C:\\Program Files';
    const progFiles86 = env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)';
    candidates.push(
      join(progFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      join(progFiles86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      join(progFiles86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      join(progFiles, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    );
  } else {
    candidates.push(
      '/usr/bin/google-chrome',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/usr/bin/microsoft-edge',
    );
  }

  return candidates.find((p) => p && exists(p)) || '';
}
