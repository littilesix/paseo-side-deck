---
name: sidedeck
description: Create, edit, validate, or operate interactive Explorer sidebar panels (`.panel` files) in Paseo using the SideDeck plugin. Use whenever the user asks for a sidebar panel, control deck, task/progress monitor, live status dashboard, quick-action buttons, parameter form, or media preview pane for a workspace — even if they do not explicitly mention "SideDeck" or ".panel". Prefer a single declarative `.panel` file over building a custom Paseo plugin.
---

# SideDeck (`.panel` Sidebar Control Decks)

SideDeck turns any single `.panel` file (Markdown-superset) into an interactive sidebar UI in Paseo's Explorer with auto-refreshing metrics, progress/status tables, form controls, button rows, streaming shell output, image/video/audio previews, single-file presets, and live session actions.

## When to Use SideDeck (vs. Building a Paseo Plugin)

Use a single `.panel` file instead of scaffolding a full Paseo plugin whenever the user wants a workspace-specific:
- Task or job progress monitor (e.g., video rendering, builds, queues, background jobs)
- Status dashboard / metric cards / live tables (`data:` with `interval: 5s` + `:::metrics` / `:::output view=table`)
- Quick-action button bar or form controls for scripts, services, or media tools
- Sidebar image / video / audio preview pane (`:::output view=image|video|audio|media`)
- Paseo-native model picker (`model(...)`), two-layer session picker (`session(...)` / `:::session`), chat composer (`composer(...)` / `:::composer`), or embedded live chat (`:::chat`)
- Session shortcuts (`send:`, `send(queue):`, `insert:`, `timeline:`, `agent:`)

## Authoritative Docs & Validator (Read First — Never `grep` the Filesystem)

1. Read the bundled authoring guide before writing or editing any `.panel` file:
   - English: `docs/PANEL_GUIDE.md` (inside the installed `side-deck` plugin directory)
   - 简体中文: `docs/PANEL_GUIDE.zh-CN.md` (inside the installed `side-deck` plugin directory)
2. Validate every `.panel` file immediately after writing or editing:
   ```bash
   node <side-deck-plugin-dir>/scripts/check-panel.mjs path/to/file.panel
   ```

## Quick Authoring Workflow

1. **Choose location**: Save project panels as `<name>.panel` in the workspace root (or `.paseo/panels/<name>.panel`), or global panels in `~/.paseo/panels/<name>.panel`. SideDeck hot-reloads on save.
2. **Design for live tasks**:
   - Put polling queries in YAML frontmatter `data:` with explicit `interval: 5s` (or `interval: manual` for heavy commands). Always quote `"$PASEO_CWD"` and clear proxy env vars when curling `127.0.0.1`.
   - Use `:::metrics` for compact KPI cards, `:::output #id from=data.<key> view=table` for auto-refreshing progress tables, and `:::output #log view=text` for streaming shell commands (`-> #log`).
   - Add `{confirm="..."}` on destructive or costly buttons so neither accidental clicks nor AI calls trigger silently.
   - Keep `runtime: workspace` (the default) so switching chat tabs preserves active tabs, controls, and preview outputs.
3. **Validate**: Run `check-panel.mjs` until it exits `0` with zero errors.

## Operating Existing Panels (`sidedeck` Tool / `/deck`)

When a workspace already has `.panel` files and the `sidedeck` virtual CLI tool is available:
- `ls` — list discovered panels
- `<panel> --help [controls|outputs|actions|data|presets]` — inspect controls, slots, actions, and presets
- `<panel> set <key_or_label>=<val>` — update controls live
- `<panel> push [#outputId] <path_or_text>` — push output/media (omitting `#outputId` auto-routes images/videos/audio)
- `<panel> run <actionId> [--<key>=<val>] [--confirm]` — execute an action (`--confirm` only after explicit user approval)
- `<panel> preset list|load|save|rename|delete ...` — manage single-file hidden ```` ```presets ````
