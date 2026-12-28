# SideDeck `.panel` Authoring Guide

> This guide ships with the SideDeck plugin for both human authors and AI agents. `.panel` files render exclusively as interactive control decks in the Paseo Explorer sidebar, completely decoupled from standard `.md` files. Edits hot-reload automatically on save.

---

## 1. Discovery & Scope

SideDeck scans files ending with **`.panel`** (any filename such as `dev.panel`, `ops.panel`, `deploy.panel`):

| Scope | Scanned locations | Typical use |
| :--- | :--- | :--- |
| **Workspace** | `<workspace>/*.panel`, `<workspace>/.paseo/*.panel`, `<workspace>/.paseo/panels/*.panel` | Build/test shortcuts, git workflows, review prompts, service checks |
| **Global** | `~/.paseo/panels/*.panel`, `~/.paseo/*.panel` (customizable in Settings → Plugins → SideDeck) | Cross-workspace tools, personal scripts, universal prompt decks |

- **Conditional session awareness**: When a workspace contains at least one `*.panel` file, SideDeck appends a short syntax index and the path to this guide via `agent.open.before`. Workspaces without `.panel` files receive zero prompt injection.
- **File tree integration**: Clicking any `.panel` file in Paseo's file tree opens it with SideDeck and docks it into the Explorer sidebar. Click the pencil icon (`Edit .panel source`) to open the raw source in Paseo's main pane beside the live sidebar preview.

---

## 2. Optional YAML Frontmatter

```yaml
---
title: Workspace Deck      # Sidebar header title (defaults to filename)
icon: LayoutGrid           # Lucide icon name (e.g. Terminal, Rocket, FlaskConical, Wrench)
description: Short summary
refresh: 15s               # Default polling interval for data sources (ms / s / m / h, or manual)
state:                     # Default mutable state (isolated per active agent session)
  scope: Active file
  strict: true
  count: 3
data:                      # Live shell data sources -> {{data.<key>}} (supports {{...}} interpolation)
  branch: git branch --show-current 2>/dev/null || echo "-"
  dirty:
    sh: |
      git status --porcelain 2>/dev/null | wc -l | tr -d ' '
    interval: 10s          # Overrides global refresh; use `manual` to never auto-run (only via `refresh: <key>`)
    eager: false           # Default false (lazy): only runs/ticks while visible in active :::if tab & expanded :::section
    cwd: ""                # Optional override (defaults to active session cwd)
  now: { sh: "date '+%H:%M:%S'", interval: 5s }
---
```

> **Automatic lazy loading & visibility gating**: `data:` sources only fetch and tick while the SideDeck tab/Explorer is visible AND referenced by the currently active `:::if` branch or an expanded `:::section`. Inactive tabs, collapsed `[collapsed]` sections, and hidden Explorer tabs do zero background polling until opened; switching back refreshes stale sources automatically. Set `interval: manual` to disable auto-loading altogether, or `eager: true` to keep a source ticking across hidden in-panel tabs.

---

## 3. Session Runtime State: Templates & Environment Variables

SideDeck binds live to the focused agent session in the current workspace. **Clicking the same button in Session A and Session B automatically runs with each session's context, and widget values + outputs stay isolated per session.**

### 3.1 Read-Only & Mutable Template Variables (`{{expr}}`)

| Variable | Description |
| :--- | :--- |
| `{{agent.id}}` / `{{agent.title}}` | Active session ID / title |
| `{{agent.status}}` | `idle` / `running` / `initializing` / `error` / `closed` / `none` |
| `{{agent.provider}}` / `{{agent.model}}` | Active provider and model ID |
| `{{agent.mode}}` / `{{agent.thinking}}` | Active mode and thinking level |
| `{{agent.cwd}}` / `{{cwd}}` | Active session working directory (`cwd` falls back to `workspace.dir`) |
| `{{agent.backgroundWork}}` / `{{agent.requiresAttention}}` | Live background task count / attention flag |
| `{{workspace.id}}` / `{{workspace.name}}` / `{{workspace.title}}` | Workspace ID / name / title |
| `{{workspace.dir}}` / `{{workspace.branch}}` / `{{workspace.status}}` | Workspace path / branch / indicator |
| `{{workspace.diff.additions}}` / `{{workspace.diff.deletions}}` | Working diff stats |
| `{{activeFile}}` / `{{activeFileName}}` | Currently focused file path / basename in the main pane |
| `{{composer.prompt}}` | Current draft text in the active session's composer |
| `{{panel.name}}` / `{{panel.path}}` / `{{panel.dir}}` / `{{panel.scope}}` | Current `.panel` metadata |
| `{{state.<key>}}` | Mutable session-scoped widget/action state (bare `{{<key>}}` also resolves) |
| `{{data.<key>}}` | Latest output of a frontmatter `data:` source |
| `{{lastOutput}}` / `{{lastExitCode}}` | Output and exit code of the last `sh:` step |

### 3.2 Shell Environment Variables (Recommended for `sh:`)

All `sh:`, `data:`, and `list(...)` commands receive these environment variables on the daemon host. **Prefer `"$PASEO_CWD/..."` and `"$SIDEDECK_..."` over raw template interpolation for paths and user inputs**:

- Session & workspace: `PASEO_AGENT_ID`, `PASEO_AGENT_TITLE`, `PASEO_AGENT_STATUS`, `PASEO_AGENT_PROVIDER`, `PASEO_AGENT_MODEL`, `PASEO_AGENT_MODE`, `PASEO_AGENT_THINKING`, `PASEO_AGENT_CWD`, `PASEO_CWD`, `PASEO_WORKSPACE_ID`, `PASEO_WORKSPACE_NAME`, `PASEO_WORKSPACE_TITLE`, `PASEO_WORKSPACE_DIR`, `PASEO_WORKSPACE_BRANCH`, `PASEO_WORKSPACE_STATUS`, `PASEO_ACTIVE_FILE`, `PASEO_ACTIVE_FILE_NAME`, `PASEO_COMPOSER_PROMPT`
- Panel metadata: `PASEO_PANEL_NAME`, `PASEO_PANEL_PATH`, `PASEO_PANEL_DIR`, `PASEO_PANEL_SCOPE`
- Panel state & data:
  - `state.<key>` → `SIDEDECK_<UPPER_KEY>`
  - `data.<key>` → `SIDEDECK_DATA_<UPPER_KEY>`
  - Last command: `SIDEDECK_LAST_OUTPUT`, `SIDEDECK_LAST_EXIT_CODE`

### 3.3 Expression Syntax

Used in `{{...}}`, `:::if`, `:::elif`, `when(...)`, and action `- when:`:
- Comparisons & logic: `==`, `!=`, `>`, `>=`, `<`, `<=`, `&&`, `||`, `!`, `??`, `cond ? a : b`
- String containment: `contains`, `in`
- Arithmetic & concatenation: `+`, `-`, `*`, `/`, `%`
- Literals & paths: strings (`"..."` / `'...'`), numbers, `true` / `false` / `null`, dotted paths, and Unicode keys

---

## 4. Display & Layout Blocks

- **Standard Markdown**: Any normal Markdown lines render with Paseo's native `<Markdown>` component and support inline `{{...}}` interpolation.
- **Inline widgets** (place on one line for horizontal flow):
  - `{{badge: expr}}` or `{{badge: expr | neutral|info|primary|success|warning|danger}}` (auto-tones `running`, `idle`, `done`, `passed`, `error`, `failed`, `waiting`, `needs_input`)
  - `{{progress: value / max}}`
  - `{{kv: Label | expr}}`
- **Metric cards**:
  ```markdown
  :::metrics
  - Session: {{badge: agent.status}}
  - Branch: {{data.branch}}
  :::
  ```
- **Conditionals**: `:::if <expr>` / `:::elif <expr>` / `:::else` / `:::`
- **Sections, cards & callouts**: `:::section Title [collapsed]` ... `:::`, `:::card Title` ... `:::`, and Markdown-it/VitePress callouts (`:::note` / `:::tip` / `:::info` / `:::warning` / `:::danger` / `:::caution` / `:::important [Title]` ... `:::`). Fenced code blocks (` ``` ` or `~~~`) preserve `{{...}}` verbatim; escape literal braces in prose with `\{{...}}`.

---

## 5. Buttons & Action Protocols

A line containing only buttons renders as a wrapping horizontal button row. Standard Markdown links like `[Docs](https://...)` stay normal links.

```markdown
[Button Label](protocol: payload){primary|success|warning|danger, confirm="Are you sure?"}
[Button Label][actionId]{primary}
```

| Protocol | Example | Behavior |
| :--- | :--- | :--- |
| **`sh:`** (`run:`, `cmd:`) | `[Run Tests](sh: npm test -> #log)` | Runs a shell command on the daemon host; preserves `\n`/`\t` verbatim; PATH includes `~/.local/bin`, `/opt/homebrew/bin`, `/usr/local/bin`, `/usr/bin`, `/bin`, `/usr/sbin`, `/sbin` |
| **`send:` / `send(queue):`** | `[Review](send(queue): Check {{activeFile}})` | Sends a user message to the active session (queues cleanly if busy) |
| **`send(interrupt):`** | `[Stop & Fix](send(interrupt): Focus on build){warning, confirm}` | Interrupts an active turn and sends immediately |
| **`insert:` / `draft:`** | `[Checklist](insert: - [ ] Tests\n)` | Inserts at cursor (`insert`) or replaces draft (`draft`) and focuses the composer |
| **`agent:`** | `[High](agent: thinking=high, mode=plan, provider=..., model=...)` | Updates provider (draft), model, mode, thinking level, or `meta.<k>=<v>`; also supports `agent: provider=..., thinking=high, new <prompt>` and `agent: interrupt` |
| **`timeline:`** | `[Note](timeline: Build OK \| success \| Build)` | Appends a styled plugin card to the session timeline without waking the agent |
| **`open:`** | `[Term](open: terminal npm run dev)` / `[Diff](open: diff)` / `[File](open: file README.md)` / `[Web](open: url https://paseo.sh)` | Opens a terminal, working diff, file (`.panel` opens in Source mode in the main pane), or external URL |
| **`set:`** | `[Preset](set: mode=fast, strict=false)` | Updates one or more `state` values |
| **`refresh:`** | `[Refresh](refresh:)` / `[Check](refresh: branch, dirty)` | Re-fetches all or specific comma-separated `data:` sources |
| **`toast:`** | `[Done](toast: Saved \| success)` | Displays a host toast (`info` / `success` / `warning` / `error`) |

### `sh:` Output Routing (`->`)
- `-> #outId`: streams live stdout/stderr into `:::output #outId` (with Stop, Copy, Insert into composer, Clear)
- `-> state.<key>`: captures output into `state.<key>`
- `-> timeline`: posts output, command, duration, and exit code as a session timeline card
- `-> insert`: inserts output into the active composer and focuses it
- `-> send` / `-> send(queue)`: sends output to the active session
- `-> toast`: shows first line as a toast

### Multi-Step Named Actions (```` ```actions ````)

```markdown
[Smart Review][smart-review]{primary}

```actions
smart-review:
  tone: primary
  confirm: Collect git diff and send to the active session?
  steps:
    - sh: |
        git diff --stat
      output: "#log"
      save: diff_stat
      timeout: 30
    - when: lastExitCode == 0
      send(queue): |
        Please review (strict={{state.strict}}):
        {{state.diff_stat}}
    - when: lastExitCode != 0
      timeline: "Diff failed (exit={{lastExitCode}}) | danger | Review"
```
```

Multiline `|` / `|-` / `>` blocks automatically detect indentation from the first content line.

---

## 6. Form Controls (`:::controls`) & Paseo-Native Controls

```markdown
:::controls
- key "Label": type(args) = default when(condition) -> onChangeAction
- key "Label": type(args) -> [namedActionId]
:::
```

- `input` (`text`), `textarea` (`area`), `password` (`pwd`, `secret`), `number` (`num`, e.g. `number(1..20, step=1)`)
- `select(a=Label A | b=Label B)` (`<=4` short options render as chips; longer lists open a picker modal)
- `list(shell command)` (each output line supports `value` or `value|Label`, with an inline refresh button)
- `toggle(Label)` (boolean) or `toggle(--verbose | )` (on/off string values)
- `range(0..100, step=5)` (`slider`, also accepts `0|100|5`)
- **`model(...)`** (aliases: `model-picker`, `llm`): Paseo-native model selector with provider icons, searchable provider-grouped picker, Paseo Agent Profiles quick-picks, context window badges, and inline Reasoning Effort (`thinking`) + Mode pills.
  - Standalone state mode (default): writes `"provider/model"` to `state.<key>`, plus companion keys `state.<key>_provider`, `state.<key>_model`, `state.<key>_thinking`, `state.<key>_mode` (and `SIDEDECK_<KEY>_*` env vars).
  - Live session mode (`bind=session`): reads and updates the focused Paseo session's model, reasoning effort, and mode directly via Paseo's composer API.
  - Options inside `model(...)`: `bind=session` (or `session`), `providers=codex|claude|pi`, `thinking=true|false`, `mode=true|false`, `profiles=true|false`, `placeholder="..."`.
- **`composer(...)`** (aliases: `chat-input`, `prompt-box`): Paseo-native rounded chat input box with multiline editor, `⌘/Ctrl+Enter` submit on web, embedded model/thinking/mode toolbar, Queue/Interrupt toggle + Stop button while busy, and accent Send button.
  - Target modes:
    - `target=session` (default): sends directly to the active Paseo session (`behavior=queue|interrupt`).
    - `target=new`: spawns a new Paseo session with the selected `provider/model` + `thinking` + `mode` and opens its tab (`modelKey=<key>` links to an external `model(...)` control).
    - `target=sync`: live bidirectional mirror of the active session's main composer input.
    - `target=action` (auto-selected when `-> ...` is present): triggers an inline action (`-> sh: ...`) or named action (`-> [actionId]`) on submit.
  - Options: `target=session|new|sync|action`, `behavior=queue|interrupt`, `model=true|false`, `modelKey=<key>`, `providers=...`, `thinking=true|false`, `mode=true|false`, `clear=true|false`, `send="Label"`, `height=N`, `placeholder="..."`.

- **`session(...)`** (aliases: `session-picker`, `agent-picker`, `agent-select`): Paseo-native **two-layer session picker**:
  - **Layer 1 (Filter Menu)**: Mirrors Paseo's native sidebar filter (`Group` = Status/Project/Host/Workspace/None, `Title` = Title/Workspace/Model/Directory, `Show` = All/Active/Running/Needs attention/Idle + Closed toggle, `Host` multi-select with live online indicators, `Project` multi-select with project icons, `Labels` multi-select across workspaces & agents, and `Show background workspaces` toggle).
  - **Layer 2 (Session Selector)**: Pick concrete session(s) from the Layer 1 filtered & grouped results, with search, "Current session" shortcut, live status dot + provider icon, and optional inline scrollable list (`inline=true`).
  - Writes `state.<key>` (agent ID, or comma-separated IDs when `multi=true`), plus companion keys `<key>_title`, `<key>_host`, `<key>_workspace`, `<key>_workspace_name`, `<key>_project`, `<key>_provider`, `<key>_model`, `<key>_status`, `<key>_cwd`, and `<key>_filter` (JSON filter state persisted across reloads and presets).
  - Options: `group=status|project|host|workspace|none`, `title=title|workspace|model|path`, `show=all|active|running|attention|idle`, `closed=true|false`, `host=all|current|<id>`, `project=all|current|<id|name>`, `labels=a|b`, `background=true|false`, `multi=true|false`, `inline=true|false`, `height=N`, `open=true|false`, `placeholder="..."`.

### Single-Line Shorthands: `:::session`, `:::composer` & Embedded Live Chat (`:::chat`)

All three are **single-line** directives (do not add a closing `:::`):

```markdown
:::session key=picked title="Target Session" group=status show=all
:::session key=workers title="Batch Sessions" group=project multi=true inline=true height=240

:::composer key=prompt title="Quick Prompt" target=session model=true placeholder="Ask active session..."
:::composer key=spawn title="New Specialist Session" target=new model=true mode=true send="Launch"
:::composer key=cmd title="Custom AI Runner" target=action modelKey=llm placeholder="Task..." -> [run-task]

:::chat title="Live Session" height=380 composer=all
:::chat agent="{{state.picked}}" host="{{state.picked_host}}" title="{{state.picked_title || 'Picked Chat'}}" height=340 composer=none
:::chat title="Read-only Transcript" height=300 composer=hidden
```

- `:::chat` (alias `:::agent-chat`) embeds Paseo's literal `<AgentChat />` surface (live transcript + native composer, optionally targeting a remote host via `host="{{state.picked_host}}"`) inside a sidebar card with an **Open in main pane** button. `composer=all` (default) shows the full native composer, `composer=none` hides toolbar pickers, and `composer=hidden` (or `composer=false`) hides the composer.

---

## 7. Output Views (`:::output`)

`:::output` is a **single-line** directive (do not add a closing `:::`):

```markdown
:::output #log title="Live Log" view=text height=220
:::output #report title="Report" view=markdown
:::output #services title="Services" from=data.services view=table
:::output #health title="Health" from=data.health view=badge
:::output #preview title="Widget" view=html height=180 allow="https://cdn.example.com"
:::output #img title="Latest Image" view=image height=220
:::output #vid title="Rendered Clip" view=video height=240
:::output #gallery title="Recent Renders" from=data.renders view=image height=150
```

Passing `from=data.<key>` (or `from=state.<key>`) binds the output view directly to a live data source so tables, markdown, badges, HTML, and media views update automatically on that source's `interval`.

- **`view=table` input format**: At least 2 lines — line 1 is the header (`>= 2` columns), remaining lines are rows (Markdown `|---|---|` divider lines are ignored automatically). Columns auto-detect TAB (`\t`), pipe (`|`), or 2+ spaces (`  `) as the delimiter.
- **`view=badge` input format**: Renders the trimmed string as a semantic status pill (auto-tinted for keywords like `ok`/`running`/`ready`, `warn`/`pending`, `error`/`fail`).

For `view=image`, `view=video`, `view=audio`, and `view=media`:
- Accepts HTTPS URLs, `data:` URIs, or local file paths inside the workspace, panel directory, global panels directory, or user-configured extra media directories.
- Multi-line image output renders as a 2-column thumbnail gallery; tapping any raster image opens a full-size zoom modal.
- Local inline preview caps: images up to 12 MB, audio up to 12 MB, video up to 16 MB (larger local files display a card with an Open button; HTTPS videos stream at any size).

### Standalone Media Directives (`:::image`, `:::video`, `:::audio`, `:::media`)

Single-line directives (no closing `:::`) supporting `{{...}}` interpolation in `src`, `title`, `caption`, and `poster`:

```markdown
:::image ./assets/preview.png title="Latest Render" height=220 fit=contain
:::image src="{{data.latest_img}}" caption="Branch: {{data.branch}}"
:::video src="https://example.com/demo.mp4" title="Shot Preview" height=240 poster="./thumb.jpg" muted loop
:::audio src="./voice.mp3" title="Audio Sample"
:::media src="{{state.preview_path}}" title="Auto-detected Media" height=220
```

---

## 8. Sandboxed `html-frame` Escape Hatch

````markdown
```html-frame height=180 allow="https://cdn.example.com" connect="https://api.example.com"
<div>Active model: {{agent.model}}</div>
```

```html-frame height=300
src: ./widgets/chart.html
```
````

- `allow="..."` (or `resources="..."`): space/comma-separated `https://host[:port][/path/]` origins passed to Paseo's `HtmlFrame` `csp.resourceDomains` for loading external images, videos, scripts, styles, or fonts.
- `connect="..."`: space/comma-separated `https://...` or `wss://...` origins passed to `csp.connectDomains` for `fetch` / WebSocket requests.

Local `src:` paths must reside inside the panel directory, workspace directory, or global panels directory. Bidirectional `postMessage` protocol:
1. Page sends `{ type: "sidedeck:ready" }` on load.
2. SideDeck pushes `{ type: "sidedeck:state", agent, workspace, activeFile, state, data }` on load and on every state/session change.
3. Page updates SideDeck state with `window.parent.postMessage({ type: "sidedeck:set", patch: { vol: 80 } }, "*")`.
4. Page triggers a named action with `window.parent.postMessage({ type: "sidedeck:action", action: "actionId" }, "*")`.

---

## 9. Local Storage & Single-File Configuration Presets (```` ```presets ````)

SideDeck combines two complementary storage layers:

1. **Automatic Working-State Cache (L1 + L2)**:
   - **L1 client instant cache**: Current control values and lightweight outputs (image/media paths and short text) are cached per panel in Paseo's cross-platform `tab.state` (Web local storage / native mobile storage) for 0ms restore on page refresh.
   - **L2 daemon authoritative cache**: Live state, outputs, and `data:` snapshots are persisted on the daemon in `plugin-data/side-deck/runtime-state.json` and synchronized across desktop, web, and mobile clients.
2. **Named Configuration Presets (Single-File Hidden ```` ```presets ```` Block)**:
   - Saved inside the `.panel` file itself in a hidden fenced block ```` ```presets ```` (sibling to ```` ```actions ````, never rendered in the panel body, travels cleanly with Git):

````markdown
```presets
HD Portrait:
  desc: High-quality 9:16 cover render settings
  values:
    tab: gen
    img_aspect: 9:16
    img_quality: high
Night Mode:
  values:
    vol: 30
    quiet_mode: true
```
````

   - Supports full **create, load/apply, overwrite, rename/edit fields, and delete** from both the header **Bookmark** button in the SideDeck UI and the virtual CLI (`preset list|load|save|rename|delete`).
   - Editing presets patches **only** the ```` ```presets ```` block atomically in-place, preserving frontmatter, Markdown body, comments, and ```` ```actions ```` untouched. Deleting the last preset cleanly removes the empty ```` ```presets ```` block.

---

## 10. Bidirectional Virtual CLI (`sidedeck` Tool & `/deck` Slash Command)

SideDeck keeps panel state and outputs in a daemon-side Runtime Hub synced live across desktop, web, and mobile clients and persisted to `plugin-data/side-deck/runtime-state.json`. By default (`runtime: workspace`), controls, tabs, and outputs persist across chat switches within the same workspace while `{{agent.*}}`, `$PASEO_AGENT_*`, and `send:`/`timeline:` dynamically target the focused session. Add `runtime: session` in YAML frontmatter when a panel needs isolated controls and outputs per chat session. Both the active AI session (via the `sidedeck` agent tool, injected automatically when a workspace contains `.panel` files) and users in the chat composer (via `/deck ...`) share the exact same structured virtual CLI:

```text
ls                                               List available .panel decks
<panel> --help | inspect [panel]                 Show controls, data, outputs, presets, and actions
<panel> state                                    Dump live control values and cached data
<panel> set <k=v> [k2=v2 ...]                    Update controls in real time
<panel> push <#id> <text|path|url> [--append] [--focus|--no-focus]
                                                 Push text, markdown, image/video/audio to :::output #id
<panel> clear <#id>                              Clear an output slot
<panel> run <action> [--<key>=<val> ...] [--confirm]
                                                 Run a named action or inline button
<panel> refresh [key1 key2 ...]                  Re-run data: sources on the daemon
<panel> preset list                              List saved presets in the .panel file
<panel> preset load <name>                       Apply a saved preset to live controls
<panel> preset save <name> [--all] [--desc "..."] [--keys k1,k2]
                                                 Save or update a preset in the .panel file
<panel> preset rename <old> <new>                Rename a saved preset in the .panel file
<panel> preset delete <name>                     Delete a saved preset from the .panel file
<panel> focus                                    Switch/open SideDeck to this panel
```

- **Live chat window sync**: Mutating operations update a live status strip in the chat footer (with a one-click **Open panel** button) and upsert a compact `sidedeck-entry` timeline card.
- **Safety guard**: Actions with `confirm` reject silent agent execution until the user explicitly confirms and `--confirm` is passed.

---

## 11. Validation CLI

Validate any `.panel` file using the bundled checker (shares the exact runtime parser; exits `0` on pass):

```bash
node <side-deck-plugin-dir>/scripts/check-panel.mjs path/to/file.panel
```
