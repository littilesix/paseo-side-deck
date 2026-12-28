# SideDeck examples

Copy any `.panel` file into `<workspace>/.paseo/panels/` (or the workspace root) and click it in Paseo's file tree. SideDeck docks it in the Explorer sidebar and hot-reloads on every save.

| File | What it demonstrates |
| --- | --- |
| [`hello.panel`](hello.panel) | The smallest useful deck: metrics, a text control, a `data:` source and `send:` / `insert:` buttons. |
| [`model-switch.panel`](model-switch.panel) | The Paseo-native `model(...)` picker with `bind=session`, plus thinking and mode presets. |
| [`repo-cockpit.panel`](repo-cockpit.panel) | Live git data sources (`branch`, `dirty`, `summary`, `changed`, `commits`), tabbed `:::if` views, `view=table` / `view=text` outputs, a named `actions` pipeline that sends the working diff to the active session, and hidden `presets`. |
| [`prompt-studio.panel`](prompt-studio.panel) | Form controls (`select`, `textarea`), prompt composition with `send(queue):` / `insert:`, single-line `:::composer`, and presets (Bug fix / Deep code review / Write tests). |
| [`session-console.panel`](session-console.panel) | Paseo-native `:::session` picker, `:::composer` for the focused session, a new-session launcher wired to a `model(...)` control, and an embedded live `:::chat`. |

## Try them

```bash
mkdir -p .paseo/panels
cp examples/*.panel .paseo/panels/
```

Then open `hello.panel` in the file tree. A few notes:

- `repo-cockpit.panel` and `prompt-studio.panel` run git commands against the **active session's cwd** (`$PASEO_CWD`).
- `session-console.panel` uses the Paseo-native picker/composer/chat widgets.
- Validate any edit before committing:

  ```bash
  node scripts/check-panel.mjs examples/*.panel
  ```

## Make your own

Ask your agent: *"Build me a `.panel` sidebar deck that ..."*. When a workspace has `.panel` files, SideDeck injects the authoring guide path and the `sidedeck` tool automatically. The full reference is in [`docs/PANEL_GUIDE.md`](../docs/PANEL_GUIDE.md) ([简体中文](../docs/PANEL_GUIDE.zh-CN.md)).
