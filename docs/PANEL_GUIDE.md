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
    interval: 10s          # Overrides global refresh; use `manual` to disable polling for one key
    cwd: ""                # Optional override (defaults to active session cwd)
  now: { sh: "date '+%H:%M:%S'", interval: 5s }
---
```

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
- **Sections & cards**: `:::section Title [collapsed]` ... `:::` and `:::card Title` ... `:::`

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
| **`agent:`** | `[High](agent: thinking=high, mode=plan, model=...)` | Updates model, mode, thinking level, or `meta.<k>=<v>`; also supports `agent: new <prompt>` and `agent: interrupt` |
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

## 6. Form Controls (`:::controls`)

```markdown
:::controls
- key "Label": type(args) = default when(condition) -> onChangeAction
:::
```

- `input` (`text`), `textarea` (`area`), `password` (`pwd`, `secret`), `number` (`num`, e.g. `number(1..20, step=1)`)
- `select(a=Label A | b=Label B)` (`<=4` short options render as chips; longer lists open a picker modal)
- `list(shell command)` (each output line supports `value` or `value|Label`, with an inline refresh button)
- `toggle(Label)` (boolean) or `toggle(--verbose | )` (on/off string values)
- `range(0..100, step=5)` (`slider`, also accepts `0|100|5`)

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

## 9. Validation CLI

Validate any `.panel` file using the bundled checker (shares the exact runtime parser; exits `0` on pass):

```bash
node <side-deck-plugin-dir>/scripts/check-panel.mjs path/to/file.panel
```
