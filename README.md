# SideDeck for Paseo

Markdown-superset `.panel` control decks in the Paseo Explorer sidebar with live session runtime state.

## Highlights

- **Sidebar-only `.panel` decks**: Completely decoupled from standard `.md` files. Clicking any `.panel` file in the file tree opens it in SideDeck and docks it in the Explorer sidebar; edit raw source side-by-side with live hot reload.
- **Session-bound & workspace-persistent runtime**: Every button, template (`{{agent.*}}`, `{{workspace.*}}`, `{{activeFile}}`, `{{state.*}}`, `{{data.*}}`), and shell env (`PASEO_*` / `SIDEDECK_*`) binds live to the focused session. By default (`runtime: workspace`), controls, active tabs, and generated media previews persist across chat switches via client `tab.state` L1 cache + daemon L2 storage (`runtime-state.json`); opt into per-chat isolation with `runtime: session`.
- **Single-file configuration presets (```` ```presets ````)**: Save, apply, overwrite, rename, and delete named parameter presets directly inside a hidden non-rendered ```` ```presets ```` block in the `.panel` file itself (via the header Bookmark modal or virtual CLI).
- **Bidirectional Virtual CLI (`sidedeck` tool & `/deck` slash command)**: Sessions and users share one structured CLI (`ls`, `--help`, `state`, `set`, `push`, `clear`, `run`, `refresh`, `preset`, `focus`) with smart media-slot auto-routing, `{confirm}` safety guard, and live chat-footer status sync + compact timeline cards.
- **Rich widgets & media**: Form controls (`input`, `textarea`, `password`, `number`, `select`, `list`, `toggle`, `range`), `:::metrics`, `:::if`/`:::elif`/`:::else`, collapsible `:::section`/`:::card`, multi-view `:::output` (`text`, `markdown`, `table`, `badge`, `html`, `image`, `video`, `audio`, `media` with lightbox gallery), standalone `:::image`/`:::video`/`:::audio`/`:::media`, multi-step `actions`, and sandboxed `html-frame` with CSP `allow`/`connect` origins.
- **Native Paseo session actions**: `send` / `send(queue)` / `send(interrupt)`, `insert` / `draft`, `agent` (model/mode/thinking/new/interrupt), custom `timeline` cards, and `open` (terminal/file/diff/url).
- **Cold-start & conditional agent awareness**: Projects with `*.panel` files receive a concise `appendSystemPrompt` summary, bundled authoring guide path (`docs/PANEL_GUIDE.md`), and the `sidedeck` virtual CLI tool. Workspaces without `.panel` files receive only a tiny (~80-token, toggleable) semantic routing hint — no tools attached — plus an optional one-click **Global Agent Skill (`~/.agents/skills/sidedeck`)** installer in Settings so agents recognize plain-language requests for sidebar dashboards/monitors immediately.
- **Cross-platform & zero runtime deps**: Built with React Native primitives and Paseo host UI for desktop, web, iOS, and Android.

## Documentation

- Authoring `.panel` files: [docs/PANEL_GUIDE.md](docs/PANEL_GUIDE.md) ([简体中文](docs/PANEL_GUIDE.zh-CN.md))
- Validate `.panel` syntax: `node scripts/check-panel.mjs path/to/file.panel`

## Local Development

```bash
npm install
npm run typecheck
paseo plugin install /absolute/path/to/side-deck
paseo plugin reload side-deck
```

## License

MIT
