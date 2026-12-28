SideDeck 在 Paseo 右侧 Explorer 侧栏中将 Markdown 超集格式的 `.panel` 文件渲染为支持会话运行时态的交互式控制面板。

## 工作方式

SideDeck 自动扫描当前工作区（根目录、`.paseo/`、`.paseo/panels/`）和全局面板目录（默认 `~/.paseo/panels/`）下的 `.panel` 文件，监听文件保存并实时热刷新。`.panel` 文件仅在 Explorer 侧栏渲染，与标准 `.md` 文件完全解耦。在文件树中点击 `.panel` 文件会使用 SideDeck 打开并自动停靠到 Explorer 侧栏；点击面板右上角编辑图标会在主区以原生 Source 编辑器打开源码，实现边改源码边预览。

面板中的会话上下文（`{{agent.*}}`、`PASEO_CWD`、`PASEO_AGENT_*`）以及 `send:`、`insert:`、`timeline:` 动作始终实时绑定到当前聚焦的聊天窗口；而面板自身的标签页、控件值与输出预览（如刚生成的图片、视频）默认按工作区共享（`runtime: workspace`），通过客户端跨端 `tab.state` 实现刷新瞬时恢复，并持久化保存在 Paseo 插件数据目录（`plugin-data/side-deck/runtime-state.json`）中，切窗口、新开会话、刷新页面或重载插件都不会把当前视图和预览图刷丢，新会话也能直接读取当前面板里的状态与产物。若某个面板需要不同会话完全独立维护控件与日志，可在 frontmatter 显式声明 `runtime: session`。常用参数方案还可以以单文件隐藏 ```` ```presets ```` 块的形式直接保存在 `.panel` 文件内部（界面不渲染、随 Git 走），支持通过侧栏「配置预设」弹窗或虚拟 CLI 完成创建、应用、覆盖更新、重命名与删除。

当项目目录存在至少一个 `.panel` 文件时，SideDeck 会通过 `agent.open.before` 向交互式会话追加精简语法索引以及随插件分发的 `.panel` 编写指南路径（`docs/PANEL_GUIDE.md`），并开放单个 `sidedeck` 虚拟 CLI 工具，使会话可以直接查看控件、修改状态、向 `:::output` 推送文本/图片/视频或触发动作（与聊天输入框中的 `/deck` 斜杠命令共用同一套命令语法），同时将操作状态实时同步到聊天窗口底部状态条与时间线卡片。在尚无 `.panel` 文件的项目中，SideDeck 不会挂载任何工具，仅默认追加约 80 token 的极简语义路标指向 `docs/PANEL_GUIDE.md`，方便会话在用户用自然语言要求制作侧栏监控或控制面板时直接查阅文档而非盲搜磁盘（可在设置中关闭）；用户也可在设置页手动一键安装/移除 `~/.agents/skills/sidedeck/SKILL.md`。

## 设置与环境要求

无需外部账号、API 密钥或第三方运行时依赖。支持 macOS、Linux 与 Windows 上的 Paseo daemon，并适配桌面端、Web 端及 iOS / Android 移动端客户端（要求 Paseo 0.21.4 及以上）。

可在「设置 → 插件 → SideDeck」中配置：

- 项目含 `.panel` 时自动告知会话：控制存在 `*.panel` 文件时是否注入完整语法索引与面板清单（默认开启）。
- 无 `.panel` 项目中的冷启动语义路标：控制尚无 `.panel` 文件时是否注入约 80 token 的极简意图路标（默认开启，不挂载工具）。
- 全局 Agent Skill（`~/.agents/skills/sidedeck`）：设置页提供可选的手动安装 / 更新 / 移除按钮，将插件自带的 `SKILL.md` 同步到 `~/.agents/skills/sidedeck`。
- 向会话开放 `sidedeck` 虚拟 CLI 工具：控制是否在含 `.panel` 文件的项目向会话注入 `sidedeck` 工具（默认开启）。
- 将面板操作状态同步到会话窗口：控制是否在聊天底部显示实时状态条及写入紧凑时间线卡片（默认开启）。
- 全局 `.panel` 目录：自定义跨工作区面板的扫描目录（默认 `~/.paseo/panels/`）。
- 默认命令超时（秒）：控制 `sh:` 动作的默认超时时间（5 至 3600 秒，默认 120 秒）。
- 额外允许预览的本地媒体目录：可选，逗号或换行分隔；留空时仅允许预览工作区与面板目录内的本地图片与音视频。

## 能力、数据访问与限制

- 支持原生 Markdown、指标卡、行内徽章与进度条、横向按钮组、表单控件（`input`、`textarea`、`password`、`number`、`select`、`list`、`toggle`、`range`）、Paseo 原生会话控件（带 Provider 图标与思考/模式切换的 `model` 模型选择器、第一层原生筛选器 + 第二层具体会话选择的双层 `session` / `:::session` 会话选择器、支持发往当前会话/新建会话/主框同步/自定义动作的 `composer` / `:::composer` 原生聊天框、以及内嵌实时对话流 `:::chat`）、条件块（`:::if` / `:::elif` / `:::else`）、折叠分组、多视图输出区（`text`、`markdown`、`table`、`badge`、`html`、`image`、`video`、`audio`、`media`，支持 `from=data.<key>` 绑定数据源自动刷新及多图画廊）、独立媒体块（`:::image`、`:::video`、`:::audio`、`:::media`）、多步 `actions` 管道与支持 `allow`/`connect` CSP 白名单及双向 `postMessage` 通信的沙箱 `html-frame`。
- 支持会话交互动作（`send`、`send(queue)`、`send(interrupt)`、`insert`、`draft`、`agent`、`timeline`）、本机 daemon 命令执行（`sh`）、工作区跳转（`open`）、状态预设（`set`）、按字段定点刷新（`refresh`）、双向虚拟 CLI 控制（`sidedeck` 会话工具与 `/deck` 斜杠命令）以及会话窗口实时状态同步。
- 数据读取与去向：SideDeck 仅读取当前工作区、面板目录、全局面板目录或用户显式配置的额外媒体目录内的 `.panel` 文件、本地 HTML 资源与媒体文件；仅当用户或 CLI 主动增删改配置预设时，才会以原子写入方式定点更新允许目录内对应 `.panel` 文件中的隐藏 ```` ```presets ```` 块；仅当用户在设置页手动点击安装、更新或移除全局 Agent Skill 时，才会写入或删除 `~/.agents/skills/sidedeck/SKILL.md`。轻量工作态缓存在 Paseo 客户端本地 `tab.state` 中，完整运行时态持久化于 daemon 的 `plugin-data/side-deck/runtime-state.json`。远程 HTTPS 媒体链接及 `html-frame` 声明的 `allow`/`connect` 域名由客户端在 Paseo 沙箱 CSP 内直接加载。通过 `send` 按钮发送的文本、路由到 `-> send` 的命令输出、`sidedeck` 工具返回结果以及已启用的 `appendSystemPrompt` 说明（项目含 `.panel` 时的完整语法索引，或尚无 `.panel` 时的可选冷启动路标）会发往当前会话对应的模型 Provider；`timeline` 动作及 AI/CLI 变更写入的卡片保存在 Paseo 会话历史中。插件服务端不开任何网络端口或外部 Socket，不发起外部网络请求，也不下载或安装任何外部软件。
- 权限与边界：`.panel` 文件中声明的 Shell 命令（`sh:`、`data:`、`list(...)`）会在 daemon 主机上以当前 daemon 用户权限无沙箱运行；标有 `confirm` 的动作默认阻止 AI 静默触发，需经用户确认并显式传入 `--confirm`。请仅在受信任的仓库中使用 `.panel` 文件。
