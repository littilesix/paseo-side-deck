# SideDeck for Paseo

Markdown-superset `.panel` control decks in the Paseo Explorer sidebar with live session runtime state.

## Highlights

- **Sidebar-only `.panel` decks**: Completely decoupled from standard `.md` files. Clicking any `.panel` file in the file tree opens it in SideDeck and docks it in the Explorer sidebar; edit raw source side-by-side with live hot reload.
- **Session-bound runtime**: The same `.panel` button acts differently across sessions — injecting `{{agent.*}}`, `{{workspace.*}}`, `{{activeFile}}`, `{{state.*}}`, `{{data.*}}` into templates and `PASEO_*` / `SIDEDECK_*` into shell commands, with per-session isolated widget state and logs.
- **Native Paseo session actions**: `send` / `send(queue)` / `send(interrupt)`, `insert` / `draft`, `agent` (model/mode/thinking/new/interrupt), custom `timeline` cards, `open` (terminal/file/diff/url), multi-step `actions` pipelines, and sandboxed bidirectional `html-frame` widgets.
- **Conditional agent awareness**: Only projects containing `*.panel` files receive a concise `appendSystemPrompt` summary pointing to the bundled authoring guide (`docs/PANEL_GUIDE.md`).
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
