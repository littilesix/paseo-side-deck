SideDeck renders Markdown-superset `.panel` files as live, session-aware control decks in the Paseo Explorer sidebar.

## How it works

SideDeck scans `.panel` files in the active workspace (root, `.paseo/`, and `.paseo/panels/`) and a global panels directory (`~/.paseo/panels/` by default), watches them for live hot reload, and renders them only in the Explorer sidebar so standard `.md` files remain unaffected. Clicking a `.panel` file in the file tree opens it with SideDeck and docks it into the Explorer sidebar; clicking the edit icon opens the raw `.panel` source in Paseo's built-in Source editor in the main pane.

Every template expression, control, data source, and button action binds to the currently focused agent session in the workspace. Widget state and streaming command output are isolated per session, so clicking the same button in two sessions runs with each session's working directory (`PASEO_CWD`), agent metadata (`PASEO_AGENT_*`), and panel state (`SIDEDECK_*`).

When a workspace contains at least one `.panel` file, SideDeck uses `agent.open.before` to append a short syntax summary and the local path to its bundled `.panel` authoring guide (`docs/PANEL_GUIDE.md`) to interactive sessions. Workspaces without `.panel` files receive no prompt injection.

## Setup

No external accounts, API keys, or third-party runtime dependencies are required. SideDeck runs on macOS, Linux, and Windows daemons and works on desktop, web, iOS, and Android Paseo clients (Paseo 0.21.4 or later).

Configure options under Settings → Plugins → SideDeck:

- Auto-inform sessions when project has `.panel` files: enables or disables conditional `appendSystemPrompt` injection (default: enabled).
- Global `.panel` directory: overrides `~/.paseo/panels/` for cross-workspace panels.
- Default command timeout: timeout in seconds for `sh:` actions (5 to 3600, default: 120).
- Extra allowed media directories: optional comma- or newline-separated local directories outside the workspace that `:::image`, `:::video`, and `:::audio` previews may read (default: empty).

## Capabilities, data access, and limits

- Supports Markdown text, metric cards, inline badges and progress bars, horizontal button rows, form controls (`input`, `textarea`, `password`, `number`, `select`, `list`, `toggle`, `range`), conditional blocks (`:::if` / `:::elif` / `:::else`), collapsible sections, multi-view outputs (`text`, `markdown`, `table`, `badge`, `html`, `image`, `video`, `audio`, `media`, including live `from=data.<key>` binding and multi-image galleries), standalone media blocks (`:::image`, `:::video`, `:::audio`, `:::media`), multi-step named `actions` pipelines, and sandboxed `html-frame` blocks with optional `allow`/`connect` CSP domains and `postMessage` state sync.
- Supports session actions (`send`, `send(queue)`, `send(interrupt)`, `insert`, `draft`, `agent`, `timeline`), daemon shell commands (`sh`), workspace navigation (`open`), state presets (`set`), and targeted data refresh (`refresh`).
- Data access and destination: SideDeck reads `.panel` files, `html-frame` assets, and local media files only within the active workspace, panel directory, configured global panels directory, or optional user-configured extra media directories. Remote media URLs and `html-frame` `allow`/`connect` origins load directly in the client within Paseo's sandboxed `HtmlFrame` CSP. Text sent by `send` actions, shell outputs routed via `-> send`, and the conditional `appendSystemPrompt` summary (when a workspace has `.panel` files) are forwarded to the active agent's configured provider. Timeline cards written by `timeline` actions are stored in Paseo's session history. SideDeck makes no external network requests from the daemon and never installs external software.
- Permissions and limits: Shell commands declared in `.panel` files (`sh:`, `data:`, and `list(...)`) run unsandboxed on the daemon host with the daemon user's privileges and environment. Only open `.panel` files from trusted repositories.
