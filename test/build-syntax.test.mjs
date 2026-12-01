import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { build, REPO_ROOT } from '../scripts/build.mjs';

function walkFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === '.git' || name === 'node_modules' || name === 'dist') continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walkFiles(full, out);
    else out.push(full);
  }
  return out;
}

test('build produces valid dist/skin.js and dist/skin.css without wildcards or raw # data URIs', () => {
  const manifest = build(REPO_ROOT);
  assert.ok(manifest.cssBytes > 1000);
  assert.ok(manifest.jsBytes > 1000);

  const css = readFileSync(join(REPO_ROOT, 'dist', 'skin.css'), 'utf8');
  const js = readFileSync(join(REPO_ROOT, 'dist', 'skin.js'), 'utf8');

  // Verify JS syntax cleanly with new Function
  assert.doesNotThrow(() => new Function(js));

  // Pitfall #2: strip CSS /* ... */ comments and ensure zero global * wildcard selectors
  const cssNoComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const hasWildcardSelector = /(^|[\s,{>+~])\*(?=[\s,{:.#\[>+~]|$)/m.test(cssNoComments);
  assert.equal(hasWildcardSelector, false, 'dist/skin.css must not contain any wildcard * selector');

  // Pitfall #4: ensure zero raw # inside data:image/svg+xml URLs
  const svgDataUris = cssNoComments.match(/data:image\/svg\+xml[^)"']+/g) || [];
  assert.ok(svgDataUris.length >= 2, 'Expected Claude starburst SVG data URIs');
  for (const uri of svgDataUris) {
    assert.equal(uri.includes('#'), false, `Unencoded # found in SVG data URI: ${uri}`);
  }
});

test('repository contains zero hardcoded personal/external workspace paths', () => {
  const files = walkFiles(REPO_ROOT);
  const badPattern = /([A-Z]:\\\\Users\\\\|\/Users\/[a-zA-Z0-9._-]+\/|D:\\)/;
  for (const f of files) {
    if (f.endsWith('build-syntax.test.mjs')) continue;
    const text = readFileSync(f, 'utf8');
    assert.equal(
      badPattern.test(text),
      false,
      `Found hardcoded personal/external path in ${f}`,
    );
  }
});
