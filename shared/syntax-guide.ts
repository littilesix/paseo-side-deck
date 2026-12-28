import type { PanelFileRecord } from "./contracts";

export function buildSideDeckColdStartHint(
  guidePath?: string | null,
  checkerPath?: string | null,
): string {
  const lines = [
    "## SideDeck (.panel Sidebar Panels)",
    "SideDeck is installed in Paseo: it renders any single `.panel` file (Markdown-superset, placed in the workspace root or `.paseo/panels/`) as a live Explorer sidebar UI with auto-refreshing metrics, task/progress tables, form controls, buttons, streaming shell logs, media previews, and session actions.",
    'When the user asks — even in plain/vague language without naming "SideDeck" or ".panel" — to create a sidebar panel, control deck, task/progress monitor, status dashboard, quick-action panel, or media preview pane for this workspace, prefer writing a declarative `.panel` file over building a custom Paseo plugin. Read the authoring guide first instead of searching the filesystem:',
  ];
  if (guidePath) {
    lines.push(`- Authoring guide: ${guidePath}`);
  }
  if (checkerPath) {
    lines.push(`- Validate after writing: \`node ${checkerPath} <path/to/file.panel>\``);
  }
  return lines.join("\n");
}

export function buildSideDeckSystemPrompt(
  projectPanels: ReadonlyArray<Pick<PanelFileRecord, "name" | "relativePath" | "path">>,
  guidePath?: string | null,
  checkerPath?: string | null,
  hasAgentTool = false,
): string {
  const fileList = projectPanels
    .map((p) => `- ${p.relativePath} (${p.path})`)
    .join("\n");

  const docLines: string[] = [];
  if (guidePath) {
    docLines.push(
      "Authoritative `.panel` authoring guide (read this file instead of inspecting plugin source code):",
      `- ${guidePath}`,
    );
  }
  if (checkerPath) {
    docLines.push(
      "Validate any `.panel` file after writing/editing:",
      `- \`node ${checkerPath} <path/to/file.panel>\``,
    );
  }

  return [
    "## SideDeck (.panel) Sidebar Support",
    "This project uses SideDeck to render interactive `.panel` files in the Paseo Explorer sidebar.",
    "Discovered project `.panel` files:",
    fileList,
    ...docLines,
    "",
    "Quick syntax summary (see the guide above for complete syntax and examples):",
    "- Optional YAML frontmatter (`---`): `title`, `icon` (Lucide name), `refresh` (e.g. `15s` or `manual`), `runtime: workspace|session` (default `workspace`: shares panel controls/tabs/outputs across chat windows in the same workspace while `{{agent.*}}` & `send:` still target the focused session; set `runtime: session` for per-session isolated controls/outputs), `state:`, `data:` (`key: cmd`, `key: { sh: cmd, interval: 10s }`, or multiline `sh: |`; supports `{{...}}` interpolation and per-key `interval: manual`).",
    "- Runtime variables (read-only per active session): `{{agent.id|title|status|model|mode|thinking|cwd}}`, `{{workspace.name|dir|branch|status}}`, `{{activeFile}}`, `{{activeFileName}}`, `{{composer.prompt}}`, `{{cwd}}`, `{{state.<key>}}`, `{{data.<key>}}`, `{{lastOutput}}`, `{{lastExitCode}}`.",
    "- Shell commands receive `PASEO_AGENT_*`, `PASEO_CWD`, `PASEO_WORKSPACE_*`, `PASEO_ACTIVE_FILE`, and `SIDEDECK_<KEY>` (prefer `\"$PASEO_CWD/...\"` over raw template interpolation for paths; `sh:` preserves `\\n`/`\\t` verbatim and includes `/usr/sbin` + `/sbin` in PATH).",
    "- Buttons (multiple on one line -> horizontal row; optional `{primary|success|warning|danger, confirm}`): `[Label](sh: <cmd> [-> #out|state.k|timeline|insert|send|send(queue)|toast])`, `send:`/`send(queue):`/`send(interrupt):`, `insert:`/`draft:`, `agent:` (`provider=`, `model=`, `mode=`, `thinking=`, `new <prompt>`), `timeline:`, `open:`, `set:`, `refresh: [k1, k2]`, `toast:`, or `[Label][actionId]` pointing to ```` ```actions ```` (multiline `|` auto-detects indentation).",
    "- Controls (`:::controls`) & Paseo-native session widgets: `input`, `textarea`, `password`, `number`, `select`, `list`, `toggle`, `range`, Paseo-native `model(bind=session|providers=...|thinking=true|mode=false)` (writes `state.<key>`, `<key>_provider`, `<key>_model`, `<key>_thinking`, `<key>_mode`), Paseo-native two-layer `session(group=status|project|host|workspace|none, title=title|workspace|model|path, show=all|active|running|attention|idle, host=..., project=..., labels=..., background=false, multi=false, inline=false, open=false)` (or single-line `:::session ...`; Layer 1 mirrors Paseo's native filter menu, Layer 2 picks concrete sessions and writes `<key>`, `<key>_title`, `<key>_host`, `<key>_workspace`, `<key>_project`, `<key>_provider`, `<key>_model`, `<key>_status`, `<key>_cwd`, `<key>_filter`), Paseo-native `composer(target=session|new|sync|action, model=true, modelKey=<k>, placeholder=\"...\")` (or single-line `:::composer ...`, supports `-> sh:...` / `-> [actionId]`), and embedded live session chat `:::chat [agent={{...}}] [host={{...}}] [height=380] [composer=all|none|hidden]`.",
    "- Blocks: `:::controls`, `:::metrics`, `:::if`/`:::elif`/`:::else`/`:::`, `:::section Title [collapsed]`, `:::card Title`, `:::session ...`, `:::composer ...`, `:::chat ...`, single-line `:::output #id [from=data.<key>] view=text|markdown|table|badge|html|image|video|audio|media [allow=\"https://...\"]`, single-line `:::image` / `:::video` / `:::audio` / `:::media` (`src=...`, supports local files & HTTPS URLs), ```` ```html-frame [height=N] [allow=\"https://...\"] [connect=\"https://...\"] ````, and hidden single-file ```` ```presets ```` (non-rendered named state presets with full CRUD).",
    ...(hasAgentTool
      ? [
          '- Live bidirectional control: You have the `sidedeck` virtual CLI tool bound to this session. When the user mentions the sidebar/panel/preview or asks to preview generated media, change a panel setting, or manage presets in plain language, proactively use `sidedeck` (never ask the user for internal tool names or `#id`s): `"<panel> --help"` to discover keys/slots/presets, `"set <key_or_label>=<val>"`, `"push [#slot] <path_or_text>"` (omitting `#slot` auto-routes images/videos/audio to the matching media slot), `"preset list|load|save|rename|delete ..."`, or `"run <action>"`.',
        ]
      : []),
    "- `.panel` files hot-reload automatically on save and only render in the SideDeck Explorer sidebar.",
  ].join("\n");
}

export const WORKSPACE_STARTER_PANEL_EN = `---
title: Workspace Deck
icon: LayoutGrid
refresh: 15s
state:
  scope: Active file
  strict: true
  note: ""
data:
  git_branch: git branch --show-current 2>/dev/null || echo "-"
  dirty_count: git status --porcelain 2>/dev/null | wc -l | tr -d ' '
---

:::metrics
- Session: {{badge: agent.status}}
- Model: {{agent.model || "None"}}
- Branch: {{data.git_branch}}
- Modified: {{data.dirty_count}}
:::

### Session Actions

:::if agent.status == "running"
Session is running. Queue a follow-up without interrupting the active turn:
[Queue: Summarize on finish](send(queue): When you finish, summarize the changed files and verification results.){primary}
:::else
[Review Code][smart-review]{primary} [Insert Checklist](insert: Please verify:\\n- [ ] Edge cases and types\\n- [ ] Regression tests\\n)
:::

[High Thinking](agent: thinking=high) [Open Diff](open: diff) [Terminal](open: terminal) [Refresh](refresh:)

:::section Review Options
:::controls
- scope "Scope": select(Active file | Full diff | Latest commit) = Active file
- strict "Strict mode": toggle(Strict mode) = true
- note "Extra note": input(Optional instructions for the agent...)
:::
:::

### Local Commands & Output
The same button automatically injects each session's \`$PASEO_CWD\` and \`$PASEO_AGENT_ID\`:

[Session Context](sh: echo "Agent: $PASEO_AGENT_ID ($PASEO_AGENT_MODEL)" && echo "CWD:   $PASEO_CWD" && echo "File:  $PASEO_ACTIVE_FILE" -> #log) [Git Status](sh: git status -sb -> #log) [Log to Timeline](timeline: Checked workspace {{workspace.name}} (branch {{data.git_branch}}, modified {{data.dirty_count}}) | info)

:::output #log title="Command Output" view=text

\`\`\`actions
smart-review:
  tone: primary
  steps:
    - sh: git diff --stat
      save: diff_stat
      output: "#log"
    - send(queue): |
        Please review {{state.scope == "Active file" && activeFile ? activeFile : state.scope}} (strict={{state.strict}}).
        {{state.note ? "Extra note: " + state.note : ""}}
        Current git diff summary:
        {{state.diff_stat}}
\`\`\`
`;

export const GLOBAL_STARTER_PANEL_EN = `---
title: Global Deck
icon: Sparkles
state:
  intensity: 50
  quick_prompt: ""
---

### Global Quick Deck (available across workspaces)
Workspace: **{{workspace.name}}** · Session: {{badge: agent.status}}

[Workspace Info](sh: pwd && ls -la | head -n 12 -> #quick) [Timeline Note](timeline: SideDeck global deck ready | success)

:::controls
- quick_prompt "Quick prompt": textarea(Write an instruction to send to the active session...)
- intensity "Sample slider": range(0..100, step=5) = 50
:::

[Queue Send](send(queue): {{state.quick_prompt}}){primary} [Insert into Composer](insert: {{state.quick_prompt}})

:::output #quick title="Output" view=text
`;

export const WORKSPACE_STARTER_PANEL_ZH = `---
title: 项目控制台
icon: LayoutGrid
refresh: 15s
state:
  scope: 当前文件
  strict: true
  note: ""
data:
  git_branch: git branch --show-current 2>/dev/null || echo "-"
  dirty_count: git status --porcelain 2>/dev/null | wc -l | tr -d ' '
---

:::metrics
- 会话状态: {{badge: agent.status}}
- 模型: {{agent.model || "未选择"}}
- 分支: {{data.git_branch}}
- 未提交: {{data.dirty_count}}
:::

### 当前会话操作

:::if agent.status == "running"
当前会话运行中，可排队追加指令，避免打断当前轮次：
[📥 排队：完成后总结要点](send(queue): 当前任务完成后，请简要总结改动文件和验证结果。){primary}
:::else
[🔍 审查代码][smart-review]{primary} [📝 插入检查清单](insert: 请逐项确认：\\n- [ ] 类型与边界条件\\n- [ ] 回归测试\\n)
:::

[⚡ 高思考](agent: thinking=high) [🔀 看 Diff](open: diff) [💻 终端](open: terminal) [🔄 刷新](refresh:)

:::section 审查参数
:::controls
- scope "审查范围": select(当前文件 | 全部 Diff | 最近一次提交) = 当前文件
- strict "严格模式": toggle(严格模式) = true
- note "补充说明": input(可选，附加给会话的额外要求...)
:::
:::

### 本地命令与输出
同一按钮在不同会话下会自动携带各自 \`$PASEO_CWD\` 与 \`$PASEO_AGENT_ID\`：

[📍 查看当前上下文](sh: echo "Agent: $PASEO_AGENT_ID ($PASEO_AGENT_MODEL)" && echo "CWD:   $PASEO_CWD" && echo "File:  $PASEO_ACTIVE_FILE" -> #log) [📊 Git 状态](sh: git status -sb -> #log) [📌 写时间线](timeline: 已检查工作区 {{workspace.name}}（分支 {{data.git_branch}}，未提交 {{data.dirty_count}}） | info)

:::output #log title="命令输出" view=text

\`\`\`actions
smart-review:
  tone: primary
  steps:
    - sh: git diff --stat
      save: diff_stat
      output: "#log"
    - send(queue): |
        请帮我审查 {{state.scope == "当前文件" && activeFile ? activeFile : state.scope}}（严格模式：{{state.strict}}）。
        {{state.note ? "补充要求：" + state.note : ""}}
        当前 git diff 概览：
        {{state.diff_stat}}
\`\`\`
`;

export const GLOBAL_STARTER_PANEL_ZH = `---
title: 全局快捷板
icon: Sparkles
state:
  intensity: 50
  quick_prompt: ""
---

### 全局中控（跨工作区可用）
当前工作区：**{{workspace.name}}** · 会话：{{badge: agent.status}}

[📍 当前目录信息](sh: pwd && ls -la | head -n 12 -> #quick) [🧪 发一条时间线记录](timeline: SideDeck 全局快捷板就绪 | success)

:::controls
- quick_prompt "快捷指令": textarea(输入要发给当前会话的指令...)
- intensity "示例滑块": range(0..100, step=5) = 50
:::

[🚀 排队发送](send(queue): {{state.quick_prompt}}){primary} [📝 塞入输入框](insert: {{state.quick_prompt}})

:::output #quick title="执行输出" view=text
`;

export const WORKSPACE_STARTER_PANEL = WORKSPACE_STARTER_PANEL_EN;
export const GLOBAL_STARTER_PANEL = GLOBAL_STARTER_PANEL_EN;

export function getWorkspaceStarterPanel(locale?: string): string {
  return locale?.toLowerCase().startsWith("zh")
    ? WORKSPACE_STARTER_PANEL_ZH
    : WORKSPACE_STARTER_PANEL_EN;
}

export function getGlobalStarterPanel(locale?: string): string {
  return locale?.toLowerCase().startsWith("zh")
    ? GLOBAL_STARTER_PANEL_ZH
    : GLOBAL_STARTER_PANEL_EN;
}
