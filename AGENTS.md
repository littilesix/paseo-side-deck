# AGENTS.md · SideDeck Paseo 插件开发必读

> 精简开发上下文（避免新会话全盘扫描）。用户编写 `.panel` 控制台的完整语法手册在 [docs/PANEL_GUIDE.md](docs/PANEL_GUIDE.md)（随插件路径分发，勿与本文件混淆）。

## 1. 插件定位与核心设计红线

- **插件 ID**：`side-deck`（本地开发目录为当前插件仓库根目录）
- **产品定位**：在 Paseo 右侧 **Explorer 侧栏**渲染 `.panel`（Markdown 超集）交互式操作面板，具备**会话级运行时态**（同一 `.panel` 同一按钮在不同会话下携带各自上下文且状态隔离）。
- **必须坚守的红线**：
  1. **只认 `.panel` 后缀，绝不碰 `.md`**：不注册 `.md` 渲染器，完全解耦 Paseo 原生 Markdown。
  2. **`.panel` 视图必须只在侧栏（Explorer）展示**：
     - `addWorkspacePanel({ id: "deck", locations: ["explorer"] })` 是主入口（扫描项目 + 全局面板）。
     - `addFilePanel({ id: "panel-file", files: { extensions: ["panel"] } })` 接管文件树点击，若被 Paseo 打开在主区会自动 `workspaceLayout.move(tab.id, { type: "explorer" })` 停靠回右侧栏。
     - 编辑源码统一走 `paseo/file` + `lineStart: 1`（Paseo 原生规则会强制切换为 Source 文本编辑器），并在主区打开，避免与 `SideDeckFilePanel` 死循环。
  3. **按需注入 `appendSystemPrompt`**：`agent.open.before` 仅在项目目录（根、`.paseo/`、`.paseo/panels/`）确实存在 `*.panel` 时注入精简索引 + 动态解析出的 `docs/PANEL_GUIDE.md` 路径；无 `.panel` 文件的项目零注入。
  4. **文档随插件自身路径走**：服务端在 `plugin-process.js` 中以 `cwd=/` 运行，不能假设 `process.cwd()` 或 `import.meta.url` 是插件目录；统一由 `server/guide.ts` 通过 `PASEO_HOME`（兼容本地目录安装、自定义 `--id` 和托管安装）动态定位 `docs/PANEL_GUIDE.md`。
  5. **跨端客户端约束（桌面 / Web / 手机）**：`client/` 与 `index.client.tsx` 严禁使用 DOM/HTML 标签、`window`/`document`/`localStorage`、`className`、`onClick`，所有颜色必须取 `theme.colors.*`。
  6. **运行时边界 & RPC 命名**：`client/` 不可 import `server/` 或 `node:*`；`server/` 不可 import `client/` 或 React；所有插件 RPC / 订阅方法名必须是 **kebab-case**（如 `panels.create-starter`，驼峰会被 daemon 拒绝加载）。

## 2. 目录与文件索引

| 文件 | 职责 |
| :--- | :--- |
| [paseo-plugin.json](paseo-plugin.json) | 插件清单（`id: "side-deck"`, `requirements.paseo: ">=0.21.4"`） |
| [package.json](package.json) | 依赖与打包白名单（含 `docs/`） |
| [index.client.tsx](index.client.tsx) | 客户端注册：`addWorkspacePanel("deck")`、`addFilePanel("panel-file")`、Command Center `open-sidedeck`、`addTimelineRenderer("sidedeck-entry")`、`addSettingsScreen("general")` |
| [index.server.ts](index.server.ts) | 服务端注册：设置文档、RPC/订阅处理（`panels.*`）、`agent.open.before` 按需提示词注入 |
| [shared/contracts.ts](shared/contracts.ts) | 全部 Zod 契约（RPC、Subscription、时间线卡片、插件 Settings） |
| [shared/expr.ts](shared/expr.ts) | 无 `eval` 表达式求值器、`{{...}}` 插值、`PASEO_*` / `SIDEDECK_*` 环境变量构造 |
| [shared/panel-parser.ts](shared/panel-parser.ts) | `.panel` Markdown 超集解析器（frontmatter、按钮行、`:::controls`/`metrics`/`if`/`section`/`card`/`output`、`actions`、`html-frame`） |
| [shared/syntax-guide.ts](shared/syntax-guide.ts) | 精简 `appendSystemPrompt` 模板 + 项目/全局 starter 面板模板 |
| [server/discovery.ts](server/discovery.ts) | 项目/全局 `.panel` 扫描、热监听（`fs.watch` + 2.5s 轮询兜底）、单文件与静态资源读取 |
| [server/shell.ts](server/shell.ts) | 单次与流式 Shell 执行（超时控制、终止子进程、富 PATH 与运行时 env 注入） |
| [server/guide.ts](server/guide.ts) | 动态定位 `<pluginDir>/docs/PANEL_GUIDE.md` 并提供给 Hook 与 `panels.get-guide` RPC |
| [client/runtime-store.ts](client/runtime-store.ts) | 按 `agentId`（无会话时回退 `workspaceId`）隔离的外部状态仓库（控件值、数据源、流式输出、停止句柄） |
| [client/action-runner.ts](client/action-runner.ts) | 动作执行器（`sh`/`send`/`insert`/`draft`/`agent`/`timeline`/`open`/`set`/`refresh`/`toast` 及多步 `when` 管道） |
| [client/widgets.tsx](client/widgets.tsx) | 全部跨端 RN 控件与展示组件（含双向 `postMessage` 的 `HtmlFrameWidget`） |
| [client/sidedeck-panel.tsx](client/sidedeck-panel.tsx) | `SideDeckCanvas`、`SideDeckPanel`（Explorer 面板）与 `SideDeckFilePanel`（文件树点击自动停靠侧栏 + 内置 `📖` 指南弹窗） |
| [client/timeline-card.tsx](client/timeline-card.tsx) | 会话聊天流内的插件时间线卡片渲染器 |
| [client/settings-screen.tsx](client/settings-screen.tsx) | Settings → Plugins → SideDeck 设置页 |
| [docs/PANEL_GUIDE.md](docs/PANEL_GUIDE.md) | 随插件分发的 `.panel` 完整编写手册（改语法时务必同步更新） |
| [scripts/check-panel.mjs](scripts/check-panel.mjs) | 零依赖 `.panel` 校验 CLI（直接复用 `shared/panel-parser.ts`，退出码 0/1） |

## 3. 标准开发与验证流程

每次修改源码后，依次执行：

```bash
# 1. 类型检查
npm run typecheck

# 2. 跨端 DOM / HTML 审计（必须无命中）
grep -rnE "document\.|window\.|localStorage|navigator\.|<(div|span|p|a|button|input|textarea|select|option|form|label|img|svg|path|canvas|video|audio|ul|ol|li|h[1-6]|table|thead|tbody|tr|td|th|section|article|header|footer|main|nav|aside|pre|code|strong|em|br|hr)[ />]|</[a-z]+>|className=|onClick=" client/ index.client.tsx || echo "AUDIT_CLEAN"

# 3. 热重载插件（严禁重启 daemon）并验证就绪日志
paseo plugin reload side-deck
paseo plugin ls side-deck
paseo plugin logs side-deck | tail -n 15
```

- 校验任意 `.panel` 文件：`node scripts/check-panel.mjs <file.panel>`。
- 解析器/表达式回归验证：`node --experimental-strip-types`（注意不要在 `shared/` 里使用 TS constructor parameter properties）。
- `:::output` 是单行叶子指令，不吞后续闭合 `:::`，避免破坏外层 `:::section` / `:::if`。
