SideDeck 在 Paseo 右侧 Explorer 侧栏中将 Markdown 超集格式的 `.panel` 文件渲染为支持会话运行时态的交互式控制面板。

## 工作方式

SideDeck 自动扫描当前工作区（根目录、`.paseo/`、`.paseo/panels/`）和全局面板目录（默认 `~/.paseo/panels/`）下的 `.panel` 文件，监听文件保存并实时热刷新。`.panel` 文件仅在 Explorer 侧栏渲染，与标准 `.md` 文件完全解耦。在文件树中点击 `.panel` 文件会使用 SideDeck 打开并自动停靠到 Explorer 侧栏；点击面板右上角编辑图标会在主区以原生 Source 编辑器打开源码，实现边改源码边预览。

面板中的所有模板表达式、表单控件、数据源和按钮动作都实时绑定到当前工作区聚焦的会话。控件值与流式命令输出按会话独立隔离，因此同一个面板的同一个按钮在不同会话下会自动携带各自的目录（`PASEO_CWD`）、会话信息（`PASEO_AGENT_*`）与状态变量（`SIDEDECK_*`）。

仅当项目目录存在至少一个 `.panel` 文件时，SideDeck 才会通过 `agent.open.before` 向交互式会话追加精简语法索引以及随插件分发的 `.panel` 编写指南路径（`docs/PANEL_GUIDE.md`）；不含 `.panel` 文件的项目不会注入任何提示词。

## 设置与环境要求

无需外部账号、API 密钥或第三方运行时依赖。支持 macOS、Linux 与 Windows 上的 Paseo daemon，并适配桌面端、Web 端及 iOS / Android 移动端客户端（要求 Paseo 0.21.4 及以上）。

可在「设置 → 插件 → SideDeck」中配置：

- 项目含 `.panel` 时自动告知会话：控制是否启用按需 `appendSystemPrompt` 注入（默认开启）。
- 全局 `.panel` 目录：自定义跨工作区面板的扫描目录（默认 `~/.paseo/panels/`）。
- 默认命令超时（秒）：控制 `sh:` 动作的默认超时时间（5 至 3600 秒，默认 120 秒）。
- 额外允许预览的本地媒体目录：可选，逗号或换行分隔；留空时仅允许预览工作区与面板目录内的本地图片与音视频。

## 能力、数据访问与限制

- 支持原生 Markdown、指标卡、行内徽章与进度条、横向按钮组、表单控件（`input`、`textarea`、`password`、`number`、`select`、`list`、`toggle`、`range`）、条件块（`:::if` / `:::elif` / `:::else`）、折叠分组、多视图输出区（`text`、`markdown`、`table`、`badge`、`html`、`image`、`video`、`audio`、`media`，支持 `from=data.<key>` 绑定数据源自动刷新及多图画廊）、独立媒体块（`:::image`、`:::video`、`:::audio`、`:::media`）、多步 `actions` 管道与支持 `allow`/`connect` CSP 白名单及双向 `postMessage` 通信的沙箱 `html-frame`。
- 支持会话交互动作（`send`、`send(queue)`、`send(interrupt)`、`insert`、`draft`、`agent`、`timeline`）、本机 daemon 命令执行（`sh`）、工作区跳转（`open`）、状态预设（`set`）与按字段定点刷新（`refresh`）。
- 数据读取与去向：SideDeck 仅读取当前工作区、面板目录、全局面板目录或用户显式配置的额外媒体目录内的 `.panel` 文件、本地 HTML 资源与媒体文件；远程 HTTPS 媒体链接及 `html-frame` 声明的 `allow`/`connect` 域名由客户端在 Paseo 沙箱 CSP 内直接加载。通过 `send` 按钮发送的文本、路由到 `-> send` 的命令输出以及项目含 `.panel` 时的精简 `appendSystemPrompt` 说明会发往当前会话对应的模型 Provider；`timeline` 动作写入的卡片保存在 Paseo 会话历史中。插件服务端自身不发起外部网络请求，也不下载或安装任何外部软件。
- 权限与边界：`.panel` 文件中声明的 Shell 命令（`sh:`、`data:`、`list(...)`）会在 daemon 主机上以当前 daemon 用户权限无沙箱运行，请仅在受信任的仓库中使用 `.panel` 文件。
