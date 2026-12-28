# SideDeck `.panel` 控制台编写指南

> 本指南随 SideDeck 插件一同分发，面向 **开发者与 AI Agent 共读**。所有 `.panel` 文件仅在 Paseo 右侧 **Explorer 侧栏** 渲染为交互面板，与普通 `.md` 文件完全解耦；保存文件后侧栏自动热刷新，无需重启或重载插件。

---

## 1. 文件发现位置与作用域

SideDeck 只扫描扩展名为 **`.panel`** 的文件（文件名不限，如 `dev.panel`、`ops.panel`、`home.panel`）：

| 作用域 | 自动扫描路径 | 典型用途 |
| :--- | :--- | :--- |
| **项目级（workspace）** | `<项目根目录>/*.panel`、`<项目根目录>/.paseo/*.panel`、`<项目根目录>/.paseo/panels/*.panel` | 项目构建、测试、部署、代码审查、常用会话指令 |
| **全局级（global）** | `~/.paseo/panels/*.panel`、 `~/.paseo/*.panel`（可在 Settings → Plugins → SideDeck 自定义目录） | 跨工作区通用工具、设备/家居中控、全局快捷命令 |

- **按需会话感知**：仅当项目目录存在至少一个 `*.panel` 文件时，SideDeck 才会通过 `agent.open.before` 向交互式会话注入精简索引与本指南路径；无 `.panel` 文件的项目零注入。
- **文件树点击行为**：在 Paseo 文件树中直接点击任意 `.panel` 文件（包括子目录中的），会以 SideDeck 渲染并自动停靠在右侧 Explorer 侧栏；点击面板右上角 **✏️ 编辑源码** 可在主区以原生 Source 编辑器打开源码，实现左改源码、右侧实时预览。

---

## 2. Frontmatter 配置（可选）

在文件最顶部用 `---` 包裹轻量 YAML 元数据：

```yaml
---
title: 项目控制台          # 侧栏标题（默认取文件名）
icon: LayoutGrid           # Lucide 图标名（如 Terminal / Rocket / FlaskConical / Wrench）
description: 简短说明
refresh: 15s               # data 数据源的默认轮询周期（支持 ms / s / m / h；留空或 manual 表示仅手动刷新）
state:                     # 面板默认状态变量（按当前会话独立隔离）
  scope: 当前文件
  strict: true
  count: 3
data:                      # 异步数据源（由 daemon 执行 shell，输出写入 {{data.<key>}}；支持 {{...}} 插值与多行 |）
  branch: git branch --show-current 2>/dev/null || echo "-"
  dirty:
    sh: |
      git status --porcelain 2>/dev/null | wc -l | tr -d ' '
    interval: 10s          # 覆盖默认 refresh 周期；设为 manual 则永不自动执行，仅显式 refresh:<key> 时触发
    eager: false           # 默认 false（懒加载）：仅在当前可见 :::if 子标签与已展开 :::section 内才拉取并轮询
    cwd: ""                # 可选，覆盖执行目录（默认跟随当前会话 cwd）
  now: { sh: "date '+%H:%M:%S'", interval: 5s }   # 行内对象简写同样支持
---
```

> **自动懒加载与可见性门控**：未激活的 `:::if` 子标签页、尚未展开的 `:::section ... [collapsed]` 折叠区，以及被切走/收起的 Paseo 侧栏标签页，其 `data:` 数据源默认**不执行、不轮询**；切入或展开时才立即懒加载并启动定时刷新，离开即停表。如需某个数据源仅靠按钮手动触发，设 `interval: manual`；如需跨隐藏子标签持续刷新，设 `eager: true`。

---

## 3. 运行时态：模板插值与环境变量

SideDeck 实时绑定当前工作区中聚焦的会话（Agent）。**同一个 `.panel` 的同一个按钮，在会话 A 和会话 B 点击时会自动获得各自的上下文，且控件值与命令输出按会话独立隔离。**

### 3.1 模板插值 `{{expr}}`（只读运行时上下文 + 可变态）

| 变量 | 含义 |
| :--- | :--- |
| `{{agent.id}}` / `{{agent.title}}` | 当前聚焦会话的 ID / 标题 |
| `{{agent.status}}` | 会话状态：`idle` / `running` / `initializing` / `error` / `closed` / `none` |
| `{{agent.provider}}` / `{{agent.model}}` | Provider 与模型 ID |
| `{{agent.mode}}` / `{{agent.thinking}}` | 当前模式 / 思考档位 |
| `{{agent.cwd}}` / `{{cwd}}` | 当前会话目录（`cwd` 无会话时回退为 `workspace.dir`） |
| `{{agent.backgroundWork}}` / `{{agent.requiresAttention}}` | 后台任务数 / 是否需要关注 |
| `{{workspace.id}}` / `{{workspace.name}}` / `{{workspace.title}}` | 工作区 ID / 名称 / 标题 |
| `{{workspace.dir}}` / `{{workspace.branch}}` / `{{workspace.status}}` | 工作区目录 / Git 分支 / 状态 |
| `{{workspace.diff.additions}}` / `{{workspace.diff.deletions}}` | 工作区改动行数 |
| `{{activeFile}}` / `{{activeFileName}}` | 主区当前聚焦的文件绝对路径 / 文件名 |
| `{{composer.prompt}}` | 当前会话输入框里的草稿文本 |
| `{{panel.name}}` / `{{panel.path}}` / `{{panel.dir}}` / `{{panel.scope}}` | 当前 `.panel` 文件信息 |
| `{{state.<key>}}` | 面板控件或 `set:` / `save:` 写入的会话级状态（短写 `{{<key>}}` 也可直接命中） |
| `{{data.<key>}}` | Frontmatter `data:` 数据源最新结果 |
| `{{lastOutput}}` / `{{lastExitCode}}` | 最近一次 `sh:` 命令的标准输出与退出码（`0` 表示成功） |

### 3.2 Shell 子进程环境变量（推荐在 `sh:` 中使用）

执行 `sh:`、`data:`、`list(...)` 命令时，daemon 会自动注入以下环境变量——**路径、中文、含空格的参数优先用 `"$PASEO_..."` / `"$SIDEDECK_..."` 引用，避免 Shell 转义问题**：

- 会话与工作区：`PASEO_AGENT_ID`、`PASEO_AGENT_TITLE`、`PASEO_AGENT_STATUS`、`PASEO_AGENT_PROVIDER`、`PASEO_AGENT_MODEL`、`PASEO_AGENT_MODE`、`PASEO_AGENT_THINKING`、`PASEO_AGENT_CWD`、`PASEO_CWD`、`PASEO_WORKSPACE_ID`、`PASEO_WORKSPACE_NAME`、`PASEO_WORKSPACE_TITLE`、`PASEO_WORKSPACE_DIR`、`PASEO_WORKSPACE_BRANCH`、`PASEO_WORKSPACE_STATUS`、`PASEO_ACTIVE_FILE`、`PASEO_ACTIVE_FILE_NAME`、`PASEO_COMPOSER_PROMPT`
- 面板元信息：`PASEO_PANEL_NAME`、`PASEO_PANEL_PATH`、`PASEO_PANEL_DIR`、`PASEO_PANEL_SCOPE`
- 面板状态与数据源：
  - `state.<key>` → `SIDEDECK_<UPPER_KEY>`（非字母数字字符替换为 `_`）
  - `data.<key>` → `SIDEDECK_DATA_<UPPER_KEY>`
  - 最近输出：`SIDEDECK_LAST_OUTPUT`、`SIDEDECK_LAST_EXIT_CODE`

示例：
```markdown
[进入子目录检查](sh: cd "$PASEO_CWD/${SIDEDECK_SUBDIR:-src}" && ls -la -> #out)
```

### 3.3 表达式语法

`{{...}}`、`:::if`、`:::elif`、`when(...)`、动作 `- when:` 共享同一套安全无 `eval` 表达式求值器，支持：
- 比较与逻辑：`==`、`!=`、`>`、`>=`、`<`、`<=`、`&&`、`||`、`!`、`??`、`cond ? a : b`
- 字符串包含：`contains`（左含右）、`in`（右含左）
- 算术与拼接：`+`、`-`、`*`、`/`、`%`
- 字面量与标识符：字符串（`"..."` / `'...'`）、数字、`true` / `false` / `null`、点路径与中文键名

---

## 4. 展示组件与排版

### 4.1 标准 Markdown

所有未被识别为指令的行都按原生 Markdown 渲染（支持标题、列表、任务勾选、引用、表格、```` ``` ```` / `~~~` 代码块、引用式链接、LaTeX 与 `> [!NOTE]` 提示框；正文支持 `{{...}}` 插值，代码块内原样保留，正文如需输出字面量双花括号可用 `\{{...}}` 转义）。

### 4.2 行内展示微件

写在同一行时自动横向排列（同行可混写粗体、斜体、删除线、行内代码、链接、标题、引用与列表/任务勾选）：
- **徽章**：`{{badge: 表达式}}` 或 `{{badge: 表达式 | 色调}}`
  - 色调可选：`neutral` / `info` / `primary` / `success` / `warning` / `danger`；省略时按值自动识别（如 `running`→蓝、`idle`/`done`/`passed`→绿、`error`/`failed`→红、`waiting`/`needs_input`→黄）。
- **进度条**：`{{progress: 当前值 / 最大值}}`（如 `{{progress: state.vol / 100}}`）
- **键值胶囊**：`{{kv: 标签 | 表达式}}`（如 `{{kv: 分支 | data.branch}}`）

### 4.3 指标卡（`:::metrics`）

```markdown
:::metrics
- 会话状态: {{badge: agent.status}}
- 当前模型: {{agent.model || "未选择"}}
- 未提交数: {{data.dirty}}
- 改动行数: +{{workspace.diff.additions}} / -{{workspace.diff.deletions}}
:::
```

### 4.4 条件渲染（`:::if` / `:::elif` / `:::else` / `:::`）

```markdown
:::if agent.status == "running"
[📥 排队追加指令](send(queue): 完成后顺便跑一次 typecheck){primary}
:::elif state.mode == "review"
[🔍 开始审查][review-flow]{primary}
:::else
[📝 插入模板](insert: 请先阅读相关文件再修改。\n)
:::
```

### 4.5 折叠分组与卡片容器

```markdown
:::section 高级参数 [collapsed]
（默认折叠，点击标题栏展开；去掉 [collapsed] 则默认展开）
:::

:::card 快捷会话区
（带边框的常驻卡片容器）
:::

:::warning 注意事项
（兼容 Markdown-it / VitePress 风格提示容器：`:::note`、`:::tip`、`:::info`、`:::warning`、`:::danger`、`:::caution`、`:::important`）
:::
```

---

## 5. 按钮与动作协议

**一行上只放按钮时，自动渲染为横向自适应按钮组**；普通 Markdown 链接如 `[官网](https://...)` 不会误判为按钮。

语法：
```markdown
[按钮文本](动作协议: 参数){修饰符}
[按钮文本][命名动作ID]{修饰符}
```

- **可选修饰符 `{...}`**：
  - 色调：`primary`、`success`、`warning`、`danger`
  - 二次确认：`confirm` 或 `confirm="确定要执行此操作吗？"`
  - 示例：`[💥 重置缓存](sh: rm -rf .cache -> #log){danger, confirm="确定清空缓存？"}`

### 5.1 支持的动作协议一览

| 协议 | 写法示例 | 行为与前端表现 |
| :--- | :--- | :--- |
| **`sh:`**（别名 `run:` / `cmd:`） | `[跑测试](sh: npm test -> #out)` | 在 daemon 执行 Shell，自动注入 `PASEO_*` / `SIDEDECK_*`；支持尾随管道去向 `->` |
| **`send:` / `send(queue):`** | `[派活](send(queue): 请检查 {{activeFile}})` | 向当前会话发送用户消息（**默认 `queue` 排队**，前端聊天流立刻显示用户气泡并触发回复） |
| **`send(interrupt):`** | `[打断](send(interrupt): 停下来先改这个){warning, confirm}` | 打断当前进行中的轮次并立即发送 |
| **`insert:` / `draft:`** | `[插清单](insert: - [ ] 单测\n)` / `[设草稿](draft: ...)` | 向当前会话底部输入框**追加**（`insert`）或**替换**（`draft`）文本并自动聚焦，不自动发送 |
| **`agent:`** | `[高思考](agent: thinking=high, mode=plan, provider=..., model=...)` | 修改当前会话的模型 / 模式 / 思考档位 / `meta.<k>=<v>`（草稿态支持切 Provider） |
| **`agent: new`** | `[新会话](agent: provider={{state.llm}}, thinking=high, new 帮我调研 xxx)` | 按指定模型与思考档位在当前工作区新建一个 Agent 会话并打开标签 |
| **`agent: interrupt`** | `[重载中断](agent: interrupt)` | 重载并中断当前运行中的会话 |
| **`timeline:`** | `[留痕](timeline: 构建完成 | success | 构建通知)` | 往当前会话聊天流写入一张插件专属卡片（持久保存、**不唤醒 Agent**） |
| **`open:`** | `[终端](open: terminal npm run dev)` / `[文件](open: file README.md)` / `[Diff](open: diff)` / `[网页](open: url https://paseo.sh)` | 在工作区打开新终端并可选执行命令、打开文件（`.panel` 文件自动以 Source 模式在主区打开）、打开 Diff 或外部链接 |
| **`set:`** | `[预设](set: mode=fast, strict=false)` | 批量修改面板 `state` 变量（一键联动多个控件） |
| **`refresh:`** | `[刷新](refresh:)` / `[刷多个](refresh: branch, dirty)` | 手动重新拉取全部或指定（逗号分隔）的 `data:` 数据源 |
| **`toast:`** | `[提示](toast: 已完成 | success)` | 弹出轻提示（`info` / `success` / `warning` / `error`） |

> **换行与转义规则**：
> - `send:` / `insert:` / `draft:` / `timeline:` / `toast:` / `set:` 支持行内 `\n` 和 `\t` 自动转义为换行与 Tab。
> - **`sh:` / `data:` / `list(...)` 严禁自动展开 `\n` / `\t`**，所有 Shell 转义符原样交给 Shell（`printf "a\tb\n"`、`python3 -c 'print("a\nb")'` 可直接正常写）；且默认 PATH 已包含 `~/.local/bin`、`/opt/homebrew/bin`、`/usr/local/bin`、`/usr/bin`、`/bin`、`/usr/sbin`、`/sbin`。
> - 含复杂多行文本或引号时，强烈推荐使用下方的 ```` ```actions ```` 命名动作块（`|` / `|-` 多行块按首行实际缩进自动推导，兼容任意 2/4/6/8 空格缩进）。

### 5.2 `sh:` 管道输出去向（`->`）

在 `sh: <命令>` 末尾加 `-> <目标>` 可直接路由输出：
- `-> #输出ID`：**流式实时输出**到对应的 `:::output #输出ID` 区域（支持运行中点击「停止」、完成后复制/插回输入框/清空）
- `-> state.<key>`：将命令输出捕获并写入 `state.<key>`，供界面展示或后续步骤引用
- `-> timeline`：执行完成后以带命令、耗时、退出码的卡片写入当前会话时间线
- `-> insert`：将命令输出直接插入当前会话输入框并聚焦
- `-> send` / `-> send(queue)`：将命令输出直接作为消息发给当前会话
- `-> toast`：将首行输出弹 Toast 提示

### 5.3 多步命名动作管道（```` ```actions ````）

复杂逻辑、多行 Prompt、条件分支（如失败时才发给 Agent）用 ```` ```actions ```` 块声明，正文里用 `[按钮名][动作ID]` 引用：

```markdown
[🔍 智能审查][smart-review]{primary}

```actions
smart-review:
  tone: primary
  confirm: 确认收集 Diff 并发送给当前会话吗？
  steps:
    - sh: git diff --stat
      output: "#log"
      save: diff_stat
      timeout: 30
    - when: lastExitCode == 0
      send(queue): |
        请审查当前改动（严格模式：{{state.strict}}）：
        {{state.diff_stat}}
    - when: lastExitCode != 0
      timeline: "获取 Diff 失败（exit={{lastExitCode}}） | danger | 审查中止"
```
```

步骤字段速查：
- 每个 `- ...` 是一步，支持所有动作类型（`sh`、`send`、`send(queue)`、`send(interrupt)`、`insert`、`draft`、`agent`、`timeline`、`open`、`set`、`refresh`、`toast`）。
- 每步可选 `- when: <表达式>` 做条件门控（例如 `lastExitCode == 0` 或 `state.strict`）。
- `sh` 步骤额外支持 `cwd`、`output`、`save`、`timeout`（秒）。
- `timeline` 步骤额外支持 `title`、`tone`、`id`（复用同一 `id` 可原地更新已有时间线卡片）。

---

## 6. 表单控件（`:::controls`）与 Paseo 原生控件

每个控件自动绑定到 `state.<key>`，支持条件显隐 `when(表达式)` 和值变化/提交即时回调 `-> 动作` 或 `-> [命名动作ID]`：

```markdown
:::controls
- key "中文标签": 类型(参数) = 默认值 when(条件表达式) -> 变更动作
- key "中文标签": 类型(参数) -> [命名动作ID]
:::
```

| 类型 | 别名 | 写法示例 | 说明 |
| :--- | :--- | :--- | :--- |
| `input` | `text` | `- query "关键字": input(请输入...) = hello` | 单行文本输入 |
| `textarea` | `area` | `- note "备注": textarea(支持多行...)` | 多行文本输入 |
| `password` | `pwd`, `secret` | `- token "密钥": password(输入 token)` | 密文输入，带眼睛显隐切换 |
| `number` | `num` | `- count "数量": number(1..20, step=1) = 3` | 数字输入 + 加减步进按钮 |
| `select` | — | `- mode "模式": select(fast=极速 \| deep=深度) = fast` | `≤4` 个短选项渲染为切换芯片，更多选项渲染为下拉弹窗；支持 `value=显示名` |
| `list` | — | `- file "文件": list(ls -1 "$PASEO_CWD")` | 执行命令动态生成选项；输出每行支持 `value` 或 `value\|显示名`，带独立刷新按钮 |
| `toggle` | `bool`, `switch` | `- strict: toggle(严格模式) = true`<br>`- flag "详细": toggle(--verbose \| ) = true` | 传标签时存布尔 `true/false`；含 `\|` 时存 `开值`/`关值` 字符串 |
| `range` | `slider` | `- vol "音量": range(0..100, step=5) = 60` | 滑块 + 步进按钮（也兼容 `0\|100\|5`） |
| `model` | `model-picker`, `llm` | `- llm "选择模型": model(thinking=true, mode=false)`<br>`- cur "当前会话模型": model(bind=session, mode=true)` | **Paseo 原生样式模型选择器**：带 Provider 图标、搜索、Agent Profiles 快捷项、按 Provider 分组与折叠、上下文长度徽章，以及内联思考深度/模式胶囊。默认写入 `state.<key>`（`provider/model`）及 `<key>_provider` / `<key>_model` / `<key>_thinking` / `<key>_mode`；传 `bind=session` 直接读写当前活跃会话 |
| `composer` | `chat-input`, `prompt-box` | `- ask "发给会话": composer(target=session, model=true, placeholder="输入消息...")`<br>`- spawn "新建会话": composer(target=new, model=true, mode=true, send="发起")`<br>`- job "自定义提交": composer(target=action, modelKey=llm) -> [run-job]` | **Paseo 原生样式聊天输入框**：圆角多行输入框、Web 端 `⌘/Ctrl+Enter` 发送、底部内嵌模型/思考/模式工具栏、会话运行中自动显示「排队/打断」切换与「停止」按钮。支持 `target=session`（发当前会话）、`target=new`（按所选模型新建会话）、`target=sync`（与主聊天框双向实时同步）、`target=action`（触发自定义 `sh:` 或 `[actionId]`） |
| `session` | `session-picker`, `agent-picker`, `agent-select` | `- target "目标会话": session(group=status, show=all)`<br>`- batch "批量会话": session(group=project, multi=true, inline=true, height=240)` | **Paseo 原生双层会话选择器**：第一层完整复刻 Paseo 原生筛选器（分组 / 标题 / 显示 / 主机 / 项目 / 标签 / 显示后台工作区）；第二层按第一层条件实时分组筛选并选择具体会话（支持搜索、选当前会话、单选/多选、弹窗或内联列表）。自动写入 `state.<key>`（会话 ID）及 `<key>_title` / `<key>_host` / `<key>_workspace` / `<key>_workspace_name` / `<key>_project` / `<key>_provider` / `<key>_model` / `<key>_status` / `<key>_cwd` / `<key>_filter` |

`model(...)` 常用参数：`bind=session`（或 `session`）、`providers=codex|claude|pi`（限定可选 Provider）、`thinking=true|false`（默认 `true`）、`mode=true|false`（默认 `false`）、`profiles=true|false`（默认 `true`）、`placeholder="..."`。

`composer(...)` 常用参数：`target=session|new|sync|action`、`behavior=queue|interrupt`、`model=true|false`（默认 `true`）、`modelKey=<key>`（联动外部 `model(...)` 控件）、`providers=...`、`thinking=true|false`、`mode=true|false`、`clear=true|false`、`send="按钮文案"`、`height=N`、`placeholder="..."`。

`session(...)` 常用参数：`group=status|project|host|workspace|none`（默认 `status`）、`title=title|workspace|model|path`、`show=all|active|running|attention|idle`、`closed=true|false`、`host=all|current|<主机ID>`、`project=all|current|<项目ID或名称>`、`labels=tag1|tag2`、`background=true|false`（显示后台工作区）、`multi=true|false`（多选）、`inline=true|false`（第二层直接内联展开列表）、`height=N`、`open=true|false`（选中时直接打开会话标签）、`placeholder="..."`。

### 单行简写：`:::session`、`:::composer` 与内嵌原生聊天流（`:::chat`）

均为**单行指令**（不要额外写闭合 `:::`）：

```markdown
:::session key=picked title="选择会话" group=status show=all
:::session key=workers title="多选子会话" group=project multi=true inline=true height=240

:::composer key=quick title="快速对话" target=session model=true placeholder="直接给当前会话发消息..."
:::composer key=new_chat title="按指定模型开新会话" target=new model=true mode=true send="新建"
:::composer key=prompt title="自定义执行" target=action modelKey=llm placeholder="输入任务..." -> [run-task]

:::chat title="当前会话内嵌视图" height=380 composer=all
:::chat agent="{{state.picked}}" host="{{state.picked_host}}" title="{{state.picked_title || '选中会话'}}" height=340 composer=none
:::chat title="只读消息流" height=300 composer=hidden
```

- `:::chat`（别名 `:::agent-chat`）直接嵌入 Paseo 宿主原生的 `<AgentChat />` 完整聊天窗口（含消息流与原生输入框，支持通过 `host="{{state.picked_host}}"` 跨主机嵌入），右上角支持一键「在主区打开」。`composer=all`（默认）显示完整原生输入框、`composer=none` 隐藏模型工具栏、`composer=hidden`（或 `false`）隐藏底部输入框。

---

## 7. 输出展示区（`:::output`）

`:::output` 是单行指令（**不要额外写闭合 `:::`**），既可以承接按钮的 `-> #id` 流式输出，也可以通过 `from=data.<key>`（或 `from=state.<key>`）直接绑定数据源实现原地定时刷新：

```markdown
:::output #log title="实时日志" view=text height=220
:::output #report title="报告" view=markdown
:::output #tbl title="实时服务表" from=data.services view=table
:::output #status title="状态" from=data.health view=badge
:::output #card title="富文本" view=html height=180 allow="https://cdn.example.com"
:::output #img title="最新成图" view=image height=220
:::output #vid title="成片预览" view=video height=240
:::output #gallery title="近期产物" from=data.renders view=image height=150
```

- **`view=table` 输入格式**：至少 2 行（第 1 行为 `>= 2` 列的表头，后续为数据行，自动忽略 Markdown 的 `|---|---|` 分隔行）；列分隔符按优先级自动识别 `TAB (\t)`、`竖线 (|)` 或 `连续 2 个以上空格`。
- **`view=badge` 输入格式**：将去空白后的文本渲染为带语义配色的状态徽章（自动识别 `ok`/`running`/`ready`、`warn`/`pending`、`error`/`fail` 等关键词）。

- `view=text`（默认）：等宽流式滚动日志，自带停止、复制、插入输入框、清空按钮。
- `view=markdown`：使用 Paseo 原生 Markdown 渲染器展示。
- `view=table`：自动解析 Tab / `|` / 多空格分隔的表格文本。
- `view=badge`：按输出文本自动配色显示状态徽章。
- `view=html`：在安全沙箱 `<HtmlFrame>` 中渲染命令输出的 HTML（支持 `allow="https://..."` 和 `connect="https://..."` 配置外链资源白名单）。
- `view=image` / `view=video` / `view=audio` / `view=media`：将命令输出或 `from=data.<key>` 中的本地文件路径 / HTTPS URL 直接渲染为图片、视频或音频。多行图片输出会自动排成双列缩略图画廊，点击图片可弹窗放大查看。本地文件内嵌大小上限为图片/音频 12 MB、视频 16 MB（超限会显示「打开」按钮；HTTPS 远程视频不限大小）。

### 独立媒体展示指令（`:::image` / `:::video` / `:::audio` / `:::media`）

单行指令（**不要写闭合 `:::`**），`src` / `title` / `caption` / `poster` 均支持 `{{...}}` 模板插值：

```markdown
:::image ./assets/preview.png title="最新渲染" height=220 fit=contain
:::image src="{{data.latest_img}}" caption="分支：{{data.branch}}"
:::video src="https://example.com/demo.mp4" title="视频预览" height=240 poster="./thumb.jpg" muted loop
:::audio src="./voice.mp3" title="语音试听"
:::media src="{{state.preview_path}}" title="自动识别媒体" height=220
```

> 本地媒体默认允许读取工作区、面板目录与全局面板目录内的文件；如需预览工作区外的目录（如 `~/Pictures`、`~/Movies`），可在「设置 → 插件 → SideDeck → 额外允许预览的本地媒体目录」中按需添加。

---

## 8. 逃生舱：双向通信 `html-frame`

当声明式控件满足不了定制可视化/交互时，使用隔离沙箱 ```` ```html-frame ````（跨桌面/Web/移动端可用）：

### 内联 HTML 或引用外部文件
````markdown
```html-frame height=200 allow="https://cdn.example.com" connect="https://api.example.com"
<div>当前会话：{{agent.model}}</div>
```

```html-frame height=320
src: ./widgets/dashboard.html
```
````

- `allow="..."`（别名 `resources="..."`）：空格或逗号分隔的 `https://host[:port][/path/]` 白名单，透传给 Paseo `<HtmlFrame>` 的 `csp.resourceDomains`，放行外部图片、视频、音频、字体或脚本。
- `connect="..."`：空格或逗号分隔的 `https://...` / `wss://...` 白名单，透传给 `csp.connectDomains`。

### 双向 `postMessage` 协议

HTML 页面内可通过 `window.parent.postMessage` 与 SideDeck 运行时互通：

1. **握手请求同步**：页面加载完成后发送 `{ type: "sidedeck:ready" }`。
2. **接收实时状态**：监听 `window.addEventListener("message", ev => ...)`，当 `ev.data.type === "sidedeck:state"` 时，可读取：
   - `ev.data.agent`、`ev.data.workspace`、`ev.data.activeFile`、`ev.data.state`、`ev.data.data`
   - 每当会话切换、控件值变更或数据源刷新时会自动推送最新快照。
3. **反向改 SideDeck 状态**：`window.parent.postMessage({ type: "sidedeck:set", patch: { vol: 80 } }, "*")`
4. **反向触发命名动作**：`window.parent.postMessage({ type: "sidedeck:action", action: "actionId" }, "*")`

---

## 9. 本地存储与单文件配置预设（```` ```presets ````）

SideDeck 提供「双层自动状态缓存 + 单文件命名预设」两套互补存储：

1. **当下工作状态自动缓存（L1 + L2）**：
   - **L1 客户端瞬时缓存**：通过 Paseo 跨端 `tab.state`（Web 端对应浏览器本地缓存、移动端对应原生本地存储）自动保存当前控件值与轻量输出（图片/媒体路径与短文本），刷新页面 0ms 瞬时恢复，不闪回默认 Tab。
   - **L2 daemon 权威持久化**：服务端将工作区/会话状态、输出与数据源缓存持久化在 `plugin-data/side-deck/runtime-state.json`，桌面端、Web 端与移动端实时同步。
2. **命名配置预设（单文件隐藏 ```` ```presets ```` 块，支持完整增删改）**：
   - 预设直接保存在当前 `.panel` 文件的隐藏代码块 ```` ```presets ```` 中（与 ```` ```actions ```` 同级，**渲染时完全隐藏**，单文件即可随 Git 分享与版本控制）：

````markdown
```presets
高清竖图:
  desc: 适合封面与海报的高清 9:16 参数
  values:
    tab: gen
    img_aspect: 9:16
    img_quality: high
夜间播报:
  values:
    vol: 30
    quiet_mode: true
```
````

   - 支持在侧栏顶部的 **书签图标（配置预设）** 弹窗中一键**保存当前配置（仅改动项 / 全部控件 / 自由勾选字段）、应用、用当前覆盖更新、重命名/修改字段、删除**，也支持通过虚拟 CLI（`sidedeck` 工具或 `/deck`）完整操作。
   - 写回 `.panel` 时采用原子替换，**仅定点修改 ```` ```presets ```` 块**，正文、frontmatter、注释与 ```` ```actions ```` 保持逐字节无损；删除最后一个预设时自动清理空块。

---

## 10. 双向开放运行时：虚拟 CLI（`sidedeck` 工具 & `/deck` 斜杠命令）

SideDeck 在 daemon 服务端维护运行时中枢（Runtime Hub）并持久化到本地 `plugin-data/side-deck/runtime-state.json`，桌面端、Web 端与移动端实时同步。默认 `runtime: workspace` 模式下，控件、标签页和输出预览（如图片/视频）在同工作区的不同聊天窗口间共享且不随切窗重置，同时 `{{agent.*}}`、`$PASEO_AGENT_*` 和 `send:`/`timeline:` 依然实时绑定当前聚焦会话；若某个面板希望每个会话独立一套控件与日志，只需在 frontmatter 加一行 `runtime: session`。会话内的 AI（自动按需获得 `sidedeck` 工具）与人在聊天框里输入的 `/deck ...` 共用同一套结构化虚拟 CLI：

```text
ls                                               列出当前项目与全局可用 .panel
<panel> --help | inspect [panel]                 将面板结构化为 CLI 帮助（控件、数据源、输出槽、预设与动作）
<panel> state                                    读取全部控件当前值与缓存数据
<panel> set <k=v> [k2=v2 ...]                    实时修改控件值（侧栏 UI 立即同步）
<panel> push <#id> <文本|图片路径|视频链接> [--append] [--focus|--no-focus]
                                                 直接向 :::output #id 推入结果（媒体槽默认自动聚焦预览）
<panel> clear <#id>                              清空指定输出区
<panel> run <action> [--<key>=<val> ...] [--confirm]
                                                 触发命名动作或行内按钮（支持临时覆盖控件参数）
<panel> refresh [key1 key2 ...]                  按字段刷新 data: 数据源
<panel> preset list                              列出 .panel 中已保存的配置预设
<panel> preset load <名称>                       一键应用已保存的配置预设
<panel> preset save <名称> [--all] [--desc "..."] [--keys k1,k2]
                                                 将当前配置保存或更新到 .panel 的隐藏 presets 块
<panel> preset rename <旧名称> <新名称>           重命名已保存的预设
<panel> preset delete <名称>                     从 .panel 中删除指定预设
<panel> focus                                    在侧栏切到并展示该面板
```

- **会话窗口实时同步**：AI 或 `/deck` 对面板执行变更时，聊天窗口底部会实时显示 SideDeck 状态条（运行中旋转提示、完成/失败摘要与一键「查看面板」按钮），并在会话时间线写入紧凑的 `sidedeck-entry` 卡片（长耗时命令支持原地从运行中更新到完成）。
- **安全护栏**：在 `.panel` 中标了 `confirm` 的高风险动作，AI 默认无法静默执行，必须先向用户确认并显式携带 `--confirm`。

---

## 11. 语法校验与编写建议

### 一键校验 `.panel` 文件

写完或修改 `.panel` 后，直接用随插件自带的校验脚本检查语法、容器闭合、`actions` 引用和 `#outId` 匹配（与插件运行时共用同一解析器，退出码 `0` 表示通过）：

```bash
node <SideDeck插件目录>/scripts/check-panel.mjs path/to/your.panel
# 支持一次校验多个文件，也支持 --json 输出
```

### 编写建议与避坑

1. **Shell 路径与变量优先用环境变量**：写 `cd "$PASEO_CWD/sub"` 比 `cd {{cwd}}/sub` 更安全，不怕空格或特殊字符；单行命令首尾即使都是双引号（如 `"$BIN" --arg "foo"`）也会完整保留，不会被误剥引号。
2. **`:::output` 是单行指令**：写在 `:::section` 或 `:::if` 内部时，直接写 `:::output #id ...` 即可，不用给 `:::output` 单独配闭合 `:::`。
3. **复杂 Prompt / 脚本优先进 ```` ```actions ````**：正文只留 `[按钮名][actionId]`，整洁且避免括号/引号冲突；`|` / `|-` 多行块自动识别首行缩进，无需凑固定空格数。
4. **长耗时命令一定路由到 `-> #outId`**：走流式订阅推送实时输出，且随时可点右上角「停止」终止子进程。
5. **不打扰 Agent 的结果用 `-> timeline`**：适合本地状态查询、脚本执行回执；需要 Agent 接着处理再用 `send(queue):` 或 `insert:`。
