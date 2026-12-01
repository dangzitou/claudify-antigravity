// font-bridge.mjs — Read-only bridge loading user-installed local Claude Desktop fonts
// Zero copyrighted font binaries are bundled or copied into this repository.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

let cachedKey = '';
let cachedBundle = null;

function hasAnthropicFontFiles(dir) {
  if (!dir || !existsSync(dir)) return false;
  try {
    const entries = readdirSync(dir);
    return entries.some((name) => /\.(ttf|woff2)$/i.test(name) && /anthropic/i.test(name));
  } catch {
    return false;
  }
}

export function findLocalClaudeFontsDir({
  platform = process.platform,
  homeDir = homedir(),
  env = process.env,
} = {}) {
  const candidates = [];
  if (env && env.AG_CLAUDE_FONTS_DIR) {
    candidates.push(env.AG_CLAUDE_FONTS_DIR);
  }
  candidates.push(join(homeDir, '.antigravity-claude-theme', 'fonts'));

  if (platform === 'darwin') {
    candidates.push('/Applications/Claude.app/Contents/Resources/fonts');
    candidates.push(join(homeDir, 'Applications', 'Claude.app', 'Contents', 'Resources', 'fonts'));
  } else if (platform === 'win32') {
    const localAppData = (env && env.LOCALAPPDATA) || join(homeDir, 'AppData', 'Local');
    const anthropicClaudeDir = join(localAppData, 'AnthropicClaude');
    if (existsSync(anthropicClaudeDir)) {
      try {
        const appDirs = readdirSync(anthropicClaudeDir)
          .filter((name) => /^app-/i.test(name))
          .sort()
          .reverse();
        for (const sub of appDirs) {
          candidates.push(join(anthropicClaudeDir, sub, 'resources', 'fonts'));
        }
      } catch {}
    }
    candidates.push(join(localAppData, 'Programs', 'Claude', 'resources', 'fonts'));
  } else {
    candidates.push(join(homeDir, '.local', 'share', 'claude', 'fonts'));
    candidates.push('/usr/lib/claude/resources/fonts');
  }

  for (const dir of candidates) {
    if (hasAnthropicFontFiles(dir)) return dir;
  }
  return null;
}

function classifyFontFaces(filename) {
  const faces = [];
  if (/AnthropicSerif.*Roman/i.test(filename)) {
    faces.push({ family: 'Anthropic Serif', style: 'normal', weight: '100 900' });
    faces.push({ family: 'Anthropic Serif Display', style: 'normal', weight: '100 900' });
  } else if (/AnthropicSerif.*Italic/i.test(filename)) {
    faces.push({ family: 'Anthropic Serif', style: 'italic', weight: '100 900' });
  } else if (/AnthropicSans.*Roman/i.test(filename)) {
    faces.push({ family: 'Anthropic Sans', style: 'normal', weight: '100 900' });
  } else if (/AnthropicSans.*Italic/i.test(filename)) {
    faces.push({ family: 'Anthropic Sans', style: 'italic', weight: '100 900' });
  }
  return faces;
}

export function loadLocalClaudeFontsBundle(opts = {}) {
  const dir = findLocalClaudeFontsDir(opts);
  if (!dir) {
    return { css: '', hash: '', count: 0, dir: null };
  }

  let files = [];
  try {
    files = readdirSync(dir)
      .filter((name) => /\.(ttf|woff2)$/i.test(name) && /anthropic/i.test(name))
      .sort();
  } catch {
    return { css: '', hash: '', count: 0, dir: null };
  }

  const statParts = [];
  for (const name of files) {
    const full = join(dir, name);
    try {
      const st = statSync(full);
      statParts.push(`${name}:${st.size}:${Math.trunc(st.mtimeMs)}`);
    } catch {}
  }

  if (statParts.length === 0) {
    return { css: '', hash: '', count: 0, dir: null };
  }

  const cacheKey = `${dir}|${statParts.join('|')}`;
  if (cachedBundle && cachedKey === cacheKey) {
    return cachedBundle;
  }

  const rules = [];
  let loadedCount = 0;

  for (const name of files) {
    const faces = classifyFontFaces(name);
    if (faces.length === 0) continue;
    const ext = name.toLowerCase().endsWith('.woff2') ? 'woff2' : 'ttf';
    const mime = ext === 'woff2' ? 'font/woff2' : 'font/ttf';
    const format = ext === 'woff2' ? 'woff2' : 'truetype';

    let b64 = '';
    try {
      b64 = readFileSync(join(dir, name)).toString('base64');
    } catch {
      continue;
    }
    if (!b64) continue;
    loadedCount += 1;

    const srcUrl = `data:${mime};base64,${b64}`;
    for (const face of faces) {
      rules.push(
        `@font-face {\n` +
        `  font-family: '${face.family}';\n` +
        `  font-style: ${face.style};\n` +
        `  font-weight: ${face.weight};\n` +
        `  font-display: swap;\n` +
        `  src: url('${srcUrl}') format('${format}');\n` +
        `}`,
      );
    }
  }

  const css = rules.join('\n');
  const hash = createHash('sha256').update(`v3|${cacheKey}`).digest('hex').slice(0, 16);
  const result = {
    css,
    hash: rules.length > 0 ? hash : '',
    count: loadedCount,
    dir,
  };

  cachedKey = cacheKey;
  cachedBundle = result;
  return result;
}
