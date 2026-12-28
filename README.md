# SideDeck for Paseo

**Turn Markdown into a live sidebar control deck for Paseo.** Write one `.panel` file — buttons, sliders, a model picker, live chat, metrics and shell actions — and SideDeck renders it in the Explorer sidebar, wired to your agents and workspace in real time.

![SideDeck demo — live sidebar control decks for Paseo](assets/demo.gif)

▶ [Watch the full 52-second demo](assets/demo.mp4) · [Live-edit GIF](assets/demo-live-edit.gif)

Desktop, web, iOS and Android. Zero runtime dependencies. No build step: a `.panel` file is a Markdown-superset document that lives in your repo and hot-reloads as you edit.

## Try it in 30 seconds

1. Install the plugin (requires Paseo 0.21.4 or later):

   ```bash
   paseo plugin add littilesix/side-deck
   ```

2. Put [`examples/hello.panel`](examples/hello.panel) into your workspace at `.paseo/panels/hello.panel` (or any path ending in `.panel`).
3. Click `hello.panel` in Paseo's file tree. It opens in the Explorer sidebar.
4. Edit the text and save — the deck hot-reloads instantly.

Or just ask your agent: *"Build me a `.panel` sidebar monitor for the test suite."* Once a workspace has `.panel` files, SideDeck hands agents the authoring guide and a `sidedeck` command-line tool automatically.

## Examples

Five ready-to-copy decks live in [`examples/`](examples/). Copy any of them to `.paseo/panels/` and click it in the file tree.

| Panel | What it shows |
| --- | --- |
| [`hello.panel`](examples/hello.panel) | Smallest useful deck: metrics, a text control, a `data:` source and a `send:` button. |
| [`model-switch.panel`](examples/model-switch.panel) | Paseo-native model, reasoning-effort and mode picker bound to the focused session. |
| [`repo-cockpit.panel`](examples/repo-cockpit.panel) | Live git data, tabbed outputs, a "review my diff" action that sends the diff to the active agent, and presets. |
| [`prompt-studio.panel`](examples/prompt-studio.panel) | Compose review / fix / test prompts from controls, native composer and one-click send buttons. |
| [`session-console.panel`](examples/session-console.panel) | Session picker, native composer, new-session launcher and an embedded live chat. |

Real-world decks people build: build/test dashboards, media generation consoles (prompt form + preview gallery), server and homelab monitors, release helpers, prompt libraries, and per-project agent cockpits.

## Why SideDeck

- **One file, no build step.** A `.panel` file is Markdown plus optional YAML frontmatter, `:::controls`, `:::metrics`, `:::output` views, `:::if` branches, button rows, and hidden ```` ```actions ```` / ```` ```presets ```` blocks. Keep it in git, review it in a PR, share it with your team.
- **Live session runtime.** Templates (`{{agent.*}}`, `{{workspace.*}}`, `{{activeFile}}`, `{{state.*}}`, `{{data.*}}`) and actions (`send:`, `insert:`, `agent:`, `timeline:`, `open:`) bind to the currently focused chat. Controls, tabs and previews persist across chat switches per workspace, or opt into per-chat isolation with `runtime: session`.
- **Paseo-native controls, not just HTML.** `model(...)` is the real provider-grouped model picker with Agent Profiles, thinking and mode pills (use `bind=session` to drive the focused chat); `session(...)` is a two-layer session picker; `composer(...)` is a native chat input that can send to the current session, start a new session, or mirror the main composer; `:::chat` embeds the live conversation.
- **Real widgets & media.** Inputs, textareas, selects, lists, toggles, ranges, tabs, collapsible sections, conditional blocks, metric cards, tables, badges, Markdown/HTML outputs, images / videos / audio with lightbox galleries, and a sandboxed `html-frame` escape hatch with CSP allowlists. Shell output can stream live into `:::output`.
- **Agents can drive it too.** When a workspace has `.panel` files, sessions get a `sidedeck` virtual CLI tool (and you get `/deck`) to read controls, set values, push text or images into outputs, run actions, and manage presets. Install the bundled skill from Settings so agents recognize "make me a sidebar panel" on their own.
- **Shell actions with guardrails.** Buttons run `sh:` commands, chain steps in named multistep `actions`, route output to a log / slot / composer / chat / timeline, and mark destructive actions `confirm` so neither clicks nor agents fire them silently.
- **Cross-platform & zero runtime deps.** Built with React Native primitives and Paseo host UI for desktop, web, iOS and Android.

## Install

Requires Paseo 0.21.4 or later.

```bash
paseo plugin add littilesix/side-deck
```

Install a local checkout instead:

```bash
git clone https://github.com/littilesix/paseo-side-deck.git
paseo plugin add /absolute/path/to/paseo-side-deck
```

After changing the plugin code: `paseo plugin reload side-deck`.

## Documentation

- Authoring guide: [docs/PANEL_GUIDE.md](docs/PANEL_GUIDE.md) · [简体中文](docs/PANEL_GUIDE.zh-CN.md)
- Examples: [examples/README.md](examples/README.md)
- Validate a panel: `node scripts/check-panel.mjs path/to/file.panel`
- Promotion kit (launch copy, demo script, checklist): [docs/promotion.md](docs/promotion.md)

中文：`.panel` 是 Markdown 超集，在 Paseo 的 Explorer 侧栏里渲染成实时控制台——写一个文件就能做出按钮、模型切换、会话选择、聊天框、指标卡、表格和媒体预览，还能让 agent 直接读写和操作它。

## Local development

```bash
npm install
npm run typecheck
paseo plugin install /absolute/path/to/side-deck
paseo plugin reload side-deck
node scripts/check-panel.mjs examples/*.panel
```

## License

MIT
