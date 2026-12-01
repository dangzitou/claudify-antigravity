# Contributing to claudify-antigravity

Thank you for your interest in contributing to **claudify-antigravity**!

## Development Workflow

Requires **Node.js >= 22.0.0** (zero npm runtime dependencies).

```bash
# 1. Build dist/skin.css and dist/skin.js + JS syntax check
npm run build

# 2. Run all unit & static guardrail tests
npm test

# 3. Run isolated headless CDP hot-reload idempotency check
npm run verify

# 4. Run full CDP DOM, font, animation & layout verification suite
npm run verify:cdp

# 5. Live hot-reload daemon for interactive CSS/JS iteration
node src/cli/index.mjs daemon
```

## Strict Guardrails (Enforced by `test/build-syntax.test.mjs`)

1. **Zero npm runtime dependencies**: Use only standard Node.js built-in modules (`node:fs`, `node:sqlite`, `node:crypto`, etc.) and browser Web APIs.
2. **Zero binary or ASAR modification**: Never modify files inside Antigravity Desktop or Claude Desktop application bundles. Never kill or force-restart a running Antigravity process.
3. **Zero proprietary assets**: Never commit commercial font files (`Anthropic Sans/Serif/Mono`), logos, or copied proprietary source/images. All SVG/pixel assets in PRs must be original MIT-compatible work.
4. **No CSS `*` wildcard selectors**: `test/build-syntax.test.mjs` fails if any global `*` selector appears in `dist/skin.css` (e.g., use explicit selectors or `:not(...)` instead).
5. **URL-encoded `#` inside SVG data URIs**: Always encode `#` as `%23` inside `data:image/svg+xml` URLs.
6. **Zero hardcoded personal or workspace paths**: Never commit machine-specific paths; discover host locations dynamically via `os.homedir()` and environment variables.
7. **Reversible UI injections**: Every DOM node or attribute injected by `src/runtime/*.js` must register cleanup with `createCleanupRegistry()` and be cleanly removed by `preset native`, `disable`, and `uninstall`.
