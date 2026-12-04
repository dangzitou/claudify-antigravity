# claudify-antigravity

[![CI](https://github.com/dangzitou/claudify-antigravity/actions/workflows/ci.yml/badge.svg)](https://github.com/dangzitou/claudify-antigravity/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-d97757.svg)](LICENSE)
[![Node.js >= 22](https://img.shields.io/badge/Node.js-%3E%3D22.0.0-3c873a.svg)](https://nodejs.org/)
[![Dependencies: Zero](https://img.shields.io/badge/Dependencies-Zero-blue.svg)](#快速开始)

[English](README.md) | **简体中文**

> **零篡改运行时 CDP 主题插件**：在不修改 Google Antigravity Desktop 安装包与任何源码文件的前提下，通过运行期 Chromium DevTools Protocol（CDP）热注入，为 Antigravity 带来 Claude Desktop 风格的温润视觉配色、排版体系、上下文与额度胶囊、首页 480px Token 用量仪表盘、思维链加载动画与 Clawd 像素螃蟹挂件。

---

## 效果预览

**新会话首页 —— Claude 风格时段问候、480px Token 仪表盘 & Clawd 像素螃蟹挂件**

![新会话首页预览](docs/screenshots/home-preview.jpg)

**对话界面 —— Anthropic Serif 排版正文、等宽代码胶囊 & 360px 上下文/官方额度浮层**

![对话界面与额度胶囊预览](docs/screenshots/chat-popover-preview.jpg)

---

## 核心特性与安全边界

- **零二进制 / ASAR 篡改**：仅通过 Electron / Chromium CDP（默认 `127.0.0.1:9333`）实时注入 CSS 与运行时 UI，**绝不修改 Antigravity 安装目录中的二进制、`app.asar`、数字签名或源码文件**，完全兼容官方自动更新。
- **绝不强杀或自动重启宿主**：CLI 与后台守护进程永远不会强杀或重启正在运行的 Antigravity；源码改动后由守护进程通过 CDP 在秒级自动热更新。
- **零第三方 npm 运行时依赖**：完全基于 Node.js >= 22 内置模块实现（原生 `WebSocket`、`node:sqlite`、`node:test`）。
- **双主题 V2 色板（`absolutely` / `claude-warm` / `auto`）**：
  - **浅色 (`absolutely`)**：画布 `#FCFCFB`、侧栏 `#F9F9F7`、浮卡与输入框 `#FFFFFF`、用户气泡 `#F0EFEC`、陶土橙 `#C6613F`、链接 `#1B67B2`。
  - **深色 (`claude-warm`)**：画布 `#191919`、侧栏 `#272624`、输入框与弹层 `#303030`、用户气泡 `#2A2A28`、陶土橙 `#D97757`、链接 `#74ABE2`，并配备暗色光学字重补偿（正文 `"wght" 360`、标题 `"wght" 530`、首页问候 `"wght" 320`）。
- **三层字体体系 + 本地字体无拷贝桥接**：UI 控件使用 `Anthropic Sans` / 系统无衬线字体，助手回复正文使用 `Anthropic Serif` / `Anthropic Serif Display`，代码与文件路径胶囊锁定 `Anthropic Mono` / `Cascadia Mono` / `SF Mono`。**仓库内不包含任何商业字体二进制文件**，若本机已合法安装对应字体，`font-bridge.mjs` 与 `local(...)` 会自动读取启用，否则平滑回退系统字体。
- **Claude 风格新会话首页问候 + 480px Token 仪表盘**：
  - 按本地时段（凌晨/清晨/上午/下午/傍晚/夜间）与星期语境匹配个性化问候短句（`"opsz" 48` 变体展示字重 + 比例 12 芒 Spark 图标 + `350ms` 淡入），紧贴其下方渲染与界面左对齐的 480px Token 仪表盘（支持 `Overview / Models`、`All / 30d / 7d`、26 周活动热力图、经典书籍字数换算、30 天模型堆叠柱状图，数据来自只读 SQLite 桥接）。
- **右下角上下文胶囊 & 360px 用量浮层**：
  - 按当前会话独立统计上下文占用（展开显示 `Prompt (fresh)`、`Cache read`、`Thinking`、`Response`、`Free space` 及单轮 / 会话缓存命中率）。
  - 直接只读同步 Antigravity 内存中的官方额度数据（`5-hour limit`、`Weekly · Gemini Models`、`Weekly · Claude & GPT`，点击 `See all →` 可联动打开原生用量面板），离线或无头测试环境下自动降级。
- **四态加载动画 & Clawd 像素螃蟹挂件**：
  - 支持 `bounce` / `line` / `orbit` / `cross` 四态陶土橙等待指示器、无边框思维链微光，以及停靠在输入框右上角、支持交互的 `104×72px` Clawd 像素螃蟹挂件。

---

## 快速开始

### 环境要求

- **Node.js >= 22.0.0**
- 本地已安装 **Google Antigravity Desktop**

### 一键配置（开机守护 + 无侵入启动器）

```bash
git clone https://github.com/dangzitou/claudify-antigravity.git
cd claudify-antigravity
npm run setup
```

以上命令等价于 `node src/cli/index.mjs install --port 9333`，会自动完成：
1. 构建并校验 `dist/skin.css` 与 `dist/skin.js`；
2. 注册并启动用户级后台守护进程（监听 `127.0.0.1:9333` 并自动热注入）；
3. 创建带 Antigravity 原版图标的无侵入启动器（启动时附带 `--remote-debugging-port=9333 --remote-allow-origins=*`）。

> 若只需手动启动调试端口而不创建自启或桌面图标，可传入 `--no-autostart` 或 `--no-launcher`。

### 各平台安装产物对照

| 平台 | 后台开机自启服务 | 无侵入 CDP 启动器 | 推荐固定方式 |
| :--- | :--- | :--- | :--- |
| **macOS** | `~/Library/LaunchAgents/com.antigravity.claude-theme.plist` | `~/Applications/Antigravity Claude.app` | 拖到 **Dock（程序坞）** 或 Spotlight 搜索 |
| **Windows** | Startup 目录 `AntigravityClaudeThemeDaemon.vbs`（静默无黑框） | 桌面与开始菜单 `Antigravity Claude.lnk`（`launch-antigravity-claude.vbs`） | 右键快捷方式 **固定到任务栏 / 开始菜单** |
| **Linux** | `~/.config/systemd/user/antigravity-claude-theme.service` | `~/.local/share/applications/antigravity-claude.desktop` | 从应用菜单启动 |

### 提示：Antigravity 自动更新重启后样式消失？

由于本项目**零篡改客户端安装包**，Antigravity 官方内置更新器在自动重启时不会附带 `--remote-debugging-port=9333`。此时后台守护进程会发送一条单次系统提醒（设置环境变量 `AG_THEME_NO_NOTIFY=1` 可关闭）；你只需点击 **Antigravity Claude** 启动器，它会自动检测无 CDP 端口并弹出确认框，一键优雅退出并带调试端口重开以恢复全部主题（绝不强杀进程）。

### 如何更新插件本身

在本地仓库目录执行一键更新命令：

```bash
npm run update
```

该命令会自动完成：`git pull --ff-only` 拉取最新源码、保留你当前自定义的 `preset` 与 `--port` 配置、重新构建 `dist/`、跨平台（macOS / Windows / Linux）平滑重启后台守护进程与刷新启动器，并立即热注入正在运行的 Antigravity（无需重启宿主；若已手动拉取代码，可追加 `-- --no-pull`）。

---

## CLI 常用命令

```bash
node src/cli/index.mjs status                 # 查看当前主题模式、守护进程、自启状态与活跃 CDP 目标
npm run update                                # 一键拉取更新、保留配置、平滑重启守护进程并热注入
node src/cli/index.mjs preset absolutely      # 强制浅色 V2
node src/cli/index.mjs preset claude-warm     # 强制深色 V2
node src/cli/index.mjs preset auto            # 跟随 Antigravity 亮/暗外观自动切换
node src/cli/index.mjs preset native          # 瞬时恢复 Antigravity 原生外观
node src/cli/index.mjs enable                 # 重新启用并热注入主题
node src/cli/index.mjs disable                # 禁用主题并清理注入节点与样式
node src/cli/index.mjs daemon                 # 前台运行文件监听热重载守护进程（开发模式）
node src/cli/index.mjs autostart status       # 查看自启服务与启动器状态
node src/cli/index.mjs autostart uninstall    # 仅移除自启服务与启动器
node src/cli/index.mjs verify                 # 执行构建 + CDP 幂等热注入 + 零报错验收
node src/cli/index.mjs uninstall              # 彻底卸载：移除注入 DOM/CSS、自启、启动器及 ~/.antigravity-claude-theme/
npm test                                      # 运行全部单元测试
npm run verify:cdp                            # 运行完整只读 CDP 视觉与布局验收套件
```

---

## 目录结构

```text
claudify-antigravity/
├── .github/workflows/ci.yml     # 跨平台 CI（Linux / macOS / Windows）
├── package.json                 # 零运行时依赖，要求 Node >= 22
├── LICENSE                      # MIT 开源协议
├── README.md                    # 英文说明与免责声明
├── README.zh-CN.md              # 简体中文说明与免责声明
├── CONTRIBUTING.md              # 贡献规范与自动化守卫规则
├── SECURITY.md                  # 安全边界与漏洞反馈说明
├── scripts/
│   ├── build.mjs                # 打包 dist/skin.css 与 dist/skin.js 并校验 JS 语法
│   └── verify-cdp.mjs           # 只读 CDP 全链路视觉/布局/内存回归验收
├── src/
│   ├── cli/
│   │   ├── autostart.mjs        # macOS / Windows / Linux 用户级自启与无侵入启动器生成
│   │   └── index.mjs            # CLI 命令入口
│   ├── daemon/
│   │   ├── analytics.mjs        # 时段、热力图、会话上下文与额度聚合纯函数引擎
│   │   ├── cdp-client.mjs       # 零依赖 CDP WebSocket 客户端与幂等注入器
│   │   ├── daemon.mjs           # 文件监听热重载与遥测同步守护进程
│   │   ├── font-bridge.mjs      # 本地已安装 Anthropic 字体只读桥接器（不打包任何字体文件）
│   │   ├── platform.mjs         # 跨平台客户端路径探测
│   │   └── token-bridge.mjs     # 本地 SQLite 只读 Token 解析器
│   ├── styles/                  # 00-fonts.css .. 08-metrics-popover.css
│   └── runtime/                 # shared.js, clawd-mascot.js, wait-loader.js, home-dashboard.js, metrics-popover.js, index.js
└── test/                        # 单元测试与本地无头 DOM 夹具
```

---

## 免责声明与合规说明

在安装、使用或二次分发 **claudify-antigravity** 前，请仔细阅读以下条款：

1. **非官方关联与商标声明**：
   本项目为基于 [MIT License](LICENSE) 开源的第三方桌面外观定制工具，**与 Anthropic PBC、Google LLC 均无任何隶属、赞助、合作或官方背书关系**。"Claude"、"Anthropic"、"Antigravity"、"Gemini" 等名称与商标均归各自权利人所有。本项目的视觉 Token 与布局规范均以独立干净的 CSS/JS 运行时方式重新实现。
2. **零商业资产与版权合规**：
   本仓库**不包含、不分发**任何来自 Anthropic 或 Google 产品的专有源码、二进制、ASAR 归档、官方 Logo 或受版权保护的商业字体文件（`Anthropic Sans` / `Anthropic Serif` / `Anthropic Mono` 等）。Clawd 像素螃蟹与首页 12 芒 Spark SVG 均为本项目按 MIT 协议原创绘制。本机如已合法拥有对应字体，仅在用户本地运行时通过只读方式加载，未安装时自动回退至开源/系统字体。
3. **纯运行时无侵入边界**：
   所有主题样式与界面增强均在宿主进程运行期间通过本地 Chromium DevTools Protocol（CDP）注入内存渲染；Token 与额度读取仅限对本地 SQLite 及页面内存视图状态进行**只读访问**，绝不篡改客户端安装包文件，亦不主动强杀宿主进程。
4. **本地 CDP 调试端口安全提示**：
   工具生成的启动器会携带 `--remote-debugging-port=9333` 与 `--remote-allow-origins=*` 以支持无重启热注入。本地开放的 CDP 调试端口允许本机同用户进程连接到 DevTools 目标，**请仅在受信任的个人单用户开发环境中使用**。如需关闭，可随时执行 `node src/cli/index.mjs uninstall` 彻底移除启动器、自启配置与调试参数。
5. **免责条款与上游变更风险**：
   本软件按“原样”（"AS IS"）依 [MIT 协议](LICENSE) 提供，不作任何明示或暗示的担保。Google Antigravity 后续版本更新可能调整 DOM 结构、内部状态字段或本地数据库格式，从而导致样式失效或数据展示异常；因使用本工具产生的一切风险与第三方软件使用条款合规责任由使用者自行承担。

---

## 参与贡献与安全反馈

- 欢迎提交 Issue 与 Pull Request，提交前请参阅 [CONTRIBUTING.md](CONTRIBUTING.md) 并确保 `npm test` 与 `npm run verify:cdp` 全部通过。
- 安全相关问题请参阅 [SECURITY.md](SECURITY.md)。
- 本项目采用 [MIT License](LICENSE) 开源。
