# claudify-antigravity

[![CI](https://github.com/dangzitou/claudify-antigravity/actions/workflows/ci.yml/badge.svg)](https://github.com/dangzitou/claudify-antigravity/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-d97757.svg)](LICENSE)
[![Node.js >= 22](https://img.shields.io/badge/Node.js-%3E%3D22.0.0-3c873a.svg)](https://nodejs.org/)
[![Dependencies: Zero](https://img.shields.io/badge/Dependencies-Zero-blue.svg)](#quick-start)

**English** | [简体中文](README.zh-CN.md)

> **Zero-tampering runtime CDP theme** that brings Claude Desktop's warm editorial aesthetics, typography, live context & plan-quota popover, 480px token usage dashboard, thinking loaders, and Clawd pixel mascot to **Google Antigravity Desktop** — without modifying a single file inside Antigravity.

---

## Preview

**New Conversation Home — Personalized Claude-style Greeting, 480px Token Dashboard & Clawd Mascot**

![New Conversation Home Preview](docs/screenshots/home-preview.jpg)

**Active Chat — Editorial Serif Prose, Inline Code Pills & 360px Context / Quota Popover**

![Active Chat and Usage Popover Preview](docs/screenshots/chat-popover-preview.jpg)

---

## Highlights

- **Zero Binary / ASAR Tampering**: Injects CSS and runtime UI exclusively over Electron / Chromium CDP (`127.0.0.1:9333`). Official Antigravity binaries, `app.asar`, signatures, and auto-updates remain completely untouched.
- **Never Kills or Relaunches Host**: The CLI and background daemon never force-kill or restart a running Antigravity instance; code edits rebuild `dist/` and hot-reload seamlessly over CDP.
- **Zero Third-Party npm Dependencies**: Built purely with Node.js >= 22 built-in modules (`node:sqlite`, native `WebSocket`, `node:test`).
- **Light & Dark Claude V2 Palettes (`absolutely` / `claude-warm` / `auto`)**:
  - **Light (`absolutely`)**: `#FCFCFB` canvas, `#F9F9F7` sidebar, `#FFFFFF` elevated surfaces, `#F0EFEC` user bubble, `#C6613F` terracotta accent, `#1B67B2` link ink.
  - **Dark (`claude-warm`)**: `#191919` canvas, `#272624` warm charcoal sidebar, `#303030` elevated composer/popover, `#2A2A28` user bubble, `#D97757` terracotta accent, `#74ABE2` link ink, plus optical variable-font weight compensation (`wght 360` prose, `wght 530` headings, `wght 320` dark greeting).
- **Three-Tier Typography + Optional Local Font Bridge**: UI chrome (`Anthropic Sans` / system UI sans), assistant prose (`Anthropic Serif` + `Anthropic Serif Display`), code blocks & file pills (`Anthropic Mono` / `Cascadia Mono` / `SF Mono`). Zero fonts are bundled — `font-bridge.mjs` optionally bridges fonts already legally installed on the user's machine at runtime and falls back cleanly otherwise.
- **Claude-Style New-Conversation Greeting & 480px Token Dashboard**:
  - Time-of-day and weekday personalized Home greeting (`"opsz" 48` variable display weight + proportional 12-ray rounded Spark SVG + `350ms` fade-in) paired cleanly above an aligned 480px Token Usage Dashboard (`Overview` / `Models`, `All / 30d / 7d`, 26-week Sunday-start activity heatmap, book-length token equivalents, and 30-day model stacked bars via read-only SQLite analytics).
- **Bottom-Right Context Ring & 360px Usage Popover**:
  - Per-conversation isolated context window ring and expandable breakdown (`Prompt (fresh)`, `Cache read`, `Thinking`, `Response`, `Free space`, turn & session cache hit rate).
  - Live read-only Antigravity plan usage limits (`5-hour limit`, `Weekly · Gemini Models`, `Weekly · Claude & GPT` + `See all →` wired to native Usage view), falling back gracefully when offline or in headless verification.
- **Thinking Loaders & Clawd Pixel Crab Mascot**:
  - Four-state terracotta wait loader (`bounce` / `line` / `orbit` / `cross`) + smooth swirl, borderless thinking shimmer rows, and an interactive `104×72px` Clawd pixel crab mascot docked top-right on the active composer.

---

## Quick Start

### Prerequisites

- **Node.js >= 22.0.0**
- **Google Antigravity Desktop** installed locally

### 1. Clone & One-Command Setup

```bash
git clone https://github.com/dangzitou/claudify-antigravity.git
cd claudify-antigravity
npm run setup
```

Or run via CLI without mutating host files (equivalent to `node src/cli/index.mjs install --port 9333`):

```bash
node src/cli/index.mjs install --port 9333
```

`npm run setup` performs three non-invasive actions:
1. Builds `dist/skin.css` and `dist/skin.js` with syntax and CSS guardrails.
2. Registers and starts a user-level background daemon that monitors CDP port `9333` and hot-reloads changes.
3. Creates a non-invasive launcher with Antigravity's own icon that launches Antigravity with `--remote-debugging-port=9333 --remote-allow-origins=*`.

> Pass `--no-autostart` or `--no-launcher` to `install` if you prefer managing startup or launch flags yourself.

### Out-of-the-Box Platform Matrix

| Platform | Background Autostart | Non-Invasive CDP Launcher | Recommended Pin |
| :--- | :--- | :--- | :--- |
| **macOS** | `~/Library/LaunchAgents/com.antigravity.claude-theme.plist` | `~/Applications/Antigravity Claude.app` | Pin to **Dock** or Spotlight |
| **Windows** | Startup `AntigravityClaudeThemeDaemon.vbs` (hidden window) | Desktop & Start Menu `Antigravity Claude.lnk` (`launch-antigravity-claude.vbs`) | **Pin to Taskbar / Start** |
| **Linux** | `~/.config/systemd/user/antigravity-claude-theme.service` | `~/.local/share/applications/antigravity-claude.desktop` | Launch from App Menu |

### Note: After Antigravity Auto-Updates

When Antigravity's built-in updater finishes and relaunches the app on its own, it spawns without `--remote-debugging-port=9333` (because `claudify-antigravity` never patches Antigravity's binary). If the theme is enabled, the background daemon sends a single reminder notification, and clicking **Antigravity Claude** prompts to gracefully quit and reopen Antigravity with the theme restored (you can opt out of daemon notifications with `AG_THEME_NO_NOTIFY=1`).

### Updating `claudify-antigravity`

Run inside your cloned repository:

```bash
npm run update
```

This runs `git pull --ff-only`, preserves your active `preset` and `--port`, rebuilds `dist/`, refreshes your launcher and background daemon cleanly across macOS/Windows/Linux, and hot-injects the updated theme into any open Antigravity window without restarting Antigravity (use `npm run update -- --no-pull` if you already pulled manually).

---

## CLI Reference

```bash
node src/cli/index.mjs status                 # Inspect active preset, daemon PID, autostart, and live CDP targets
npm run update                                # Pull updates, preserve settings, reload daemon/launcher & hot-inject
node src/cli/index.mjs preset absolutely      # Force Light V2 theme
node src/cli/index.mjs preset claude-warm     # Force Dark V2 theme
node src/cli/index.mjs preset auto            # Follow Antigravity's light/dark mode automatically
node src/cli/index.mjs preset native          # Instantly revert to native Antigravity appearance
node src/cli/index.mjs enable                 # Re-enable theme injection
node src/cli/index.mjs disable                # Disable and cleanly remove all injected UI/CSS
node src/cli/index.mjs daemon                 # Run hot-reload daemon in foreground (developer mode)
node src/cli/index.mjs autostart status       # Check login service & launcher status
node src/cli/index.mjs autostart uninstall    # Remove login service & launcher only
node src/cli/index.mjs verify                 # Build + idempotency & zero page-error verification
node src/cli/index.mjs uninstall              # Complete removal: injected DOM/CSS, autostart, launcher & ~/.antigravity-claude-theme/
npm test                                      # Run unit tests
npm run verify:cdp                            # Run full headless/live CDP visual & layout verification suite
```

---

## Architecture

```text
claudify-antigravity/
├── .github/workflows/ci.yml     # Cross-platform build & test matrix (Linux, macOS, Windows)
├── package.json                 # Zero runtime deps, Node >= 22
├── LICENSE                      # MIT License
├── README.md                    # English documentation & disclaimers
├── README.zh-CN.md              # Simplified Chinese documentation & disclaimers
├── CONTRIBUTING.md              # Development & guardrail guidelines
├── SECURITY.md                  # Threat model & security policy
├── scripts/
│   ├── build.mjs                # Bundles dist/skin.css & dist/skin.js + JS syntax verification
│   └── verify-cdp.mjs           # End-to-end CDP DOM/layout/theme verification suite
├── src/
│   ├── cli/
│   │   ├── autostart.mjs        # macOS LaunchAgent / Windows VBS / Linux systemd + non-invasive launchers
│   │   └── index.mjs            # CLI commands (install, enable, disable, preset, daemon, verify, uninstall)
│   ├── daemon/
│   │   ├── analytics.mjs        # Pure period/heatmap/session/quota aggregation engine
│   │   ├── cdp-client.mjs       # Zero-dep CDP WebSocket client & idempotent injector
│   │   ├── daemon.mjs           # File-watching CDP hot-reload & telemetry sync daemon
│   │   ├── font-bridge.mjs      # Read-only bridge for locally installed Anthropic fonts (never bundles binaries)
│   │   ├── platform.mjs         # Cross-platform binary & path discovery helpers
│   │   └── token-bridge.mjs     # Read-only SQLite + transcript token reader
│   ├── styles/                  # 00-fonts.css .. 08-metrics-popover.css
│   └── runtime/                 # shared.js, clawd-mascot.js, wait-loader.js, home-dashboard.js, metrics-popover.js, index.js
└── test/                        # Unit tests & Antigravity DOM test harness
```

### Optional Local Anthropic Fonts

No Anthropic font binaries are included in this repository. If you already have `Anthropic Sans`, `Anthropic Serif`, or `Anthropic Mono` legitimately installed on your local workstation (for example via your own licensed Claude Desktop installation), `font-bridge.mjs` and `@font-face { src: local(...) }` detect and load them automatically; otherwise UI, prose, headings, and code smoothly fall back to standard system fonts (`PingFang SC` / `Noto Sans SC`, `Georgia` / `Songti SC`, `Cascadia Mono` / `SF Mono`).

---

## Disclaimer & Legal Notices

Please read carefully before installing or distributing **claudify-antigravity**:

1. **Non-Affiliation & Trademarks**:
   This is an independent open-source hobbyist/developer customization project licensed under the [MIT License](LICENSE). It is **not** affiliated with, sponsored by, endorsed by, or officially connected with **Anthropic PBC** or **Google LLC**. "Claude", "Anthropic", "Antigravity", "Gemini", and related names, logos, and trademarks are the property of their respective owners. Visual design tokens and layout conventions are clean-room CSS/JS re-implementations inspired by publicly observable UI aesthetics.
2. **No Proprietary Assets Bundled**:
   This repository contains **zero** proprietary source code, binaries, ASAR archives, logos, or commercial font files extracted from Anthropic or Google products. Pixel artwork (Clawd mascot) and SVG iconography (12-ray Spark) are original works created for this repository under the MIT License.
3. **Non-Invasive Runtime Operation**:
   All styling and telemetry enhancements occur exclusively in memory via Chromium DevTools Protocol (CDP) while the host application runs, plus strictly **read-only** queries against Antigravity's local SQLite state database and in-memory React/Redux view state for personal usage visualization. No host installation files are patched, and the tool never forcefully terminates host processes.
4. **Local Debug Port Security Notice**:
   The generated CDP launcher passes `--remote-debugging-port=9333` (bound to localhost) with `--remote-allow-origins=*` so the local theme daemon can attach without relaunching the app. While standard for local automation/theming, an open CDP port on `127.0.0.1` allows local processes on your machine (and pages if unguarded) to connect to DevTools targets. **Use only on trusted, single-user personal workstations**, and run `node src/cli/index.mjs uninstall` at any time to remove the launcher and debug flags completely.
5. **As-Is Warranty & Upstream Compatibility**:
   THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED (see [LICENSE](LICENSE)). Future updates to Google Antigravity Desktop may alter DOM selectors, internal state shapes, or SQLite schemas, temporarily affecting visual rules or telemetry widgets. Users are solely responsible for ensuring their usage complies with applicable software Terms of Service in their jurisdiction.

---

## Contributing & Security

- Contributions are welcome! Please read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a Pull Request.
- For security concerns or vulnerability reports, see [SECURITY.md](SECURITY.md).
- Licensed under the [MIT License](LICENSE).
