# SideDeck promotion kit

Everything needed to launch and keep promoting SideDeck. Copy, paste, record, post — no rewriting required.

- Registry listing: https://paseo.sh/plugins/littilesix/side-deck
- GitHub: https://github.com/littilesix/paseo-side-deck
- Install: `paseo plugin add littilesix/side-deck`
- Requirement: Paseo 0.21.4+, desktop / web / iOS / Android

## 1. Positioning

**English one-liner (listing / GitHub / bio)**
> Turn Markdown into a live sidebar control deck for Paseo: buttons, model picker, chat, and metrics in one `.panel` file.

**中文一句话**
> 把 Markdown 变成 Paseo 侧栏里的实时控制台：按钮、模型切换、对话和数据面板，全写在一个 `.panel` 文件里。

**Elevator pitch (English)**
> SideDeck lets you write a sidebar control panel for your Paseo agents as a single Markdown-superset `.panel` file. Put buttons, sliders, a native model picker, session picker, chat composer, live metrics, tables and media previews in it. Save the file — the panel hot-reloads in the Explorer sidebar, wired to the focused agent session. Your agents can read and drive it too. No build step, no dependencies, works on desktop, web and phones.

**电梯演讲（中文）**
> SideDeck 让你用**一个 `.panel` 文件**给 Paseo 的 agent 写一个侧栏控制台。里面可以有按钮、滑块、原生模型切换器、会话选择器、聊天输入框、实时指标、表格和媒体预览。保存文件，侧栏立刻热更新，并且自动绑定到当前聚焦的 agent 会话。Agent 也能读写和操作它。不需要构建，没有运行时依赖，桌面、Web、手机都能用。

**Three things to repeat everywhere**
1. **One file, no build step** — a `.panel` file is Markdown; keep it in git.
2. **Live with your session** — values, buttons and outputs are wired to the focused chat and workspace.
3. **Agents can drive it** — built-in `sidedeck` tool and `/deck` commands; ask an agent to build a panel for you.

**What it is not**
- Not another fixed dashboard plugin. It is a declarative format + runtime; the panel is whatever you write.
- Not a separate app. It lives in Paseo's Explorer sidebar, on every platform Paseo runs on.

## 2. Assets

**Recorded and ready in `assets/`:** `demo.mp4` (52 s, captioned, 1592×868), `demo.gif` (10 s highlight, 960 px wide) and `demo-live-edit.gif` (10 s, edit → save → sidebar hot-reload). Drop `assets/demo.gif` at the top of the README and attach `demo.mp4` to posts. The checklist and storyboard below are kept for re-recording when the UI changes.

| Asset | Why | How |
| --- | --- | --- |
| Short GIF (6–10 s) | Best conversion on X / Reddit / README | Record editing a `.panel` file and the sidebar updating, then convert (see below). |
| 30–45 s screen recording | For X video, B站, 小红书, 视频号 | Follow the storyboard below. |
| 3–4 static screenshots | Listing, Reddit, blog | Use the example decks; hide private paths/tokens. |
| The example gallery | Lets people try without inventing a panel | Already in [`examples/`](../examples); copy to `.paseo/panels/`. |

**Demo storyboard (30–45 s, no talking needed, captions on)**
1. (0–5 s) Paseo workspace open, terminal/chat running. Caption: "I want a control panel for my Paseo agents."
2. (5–12 s) Ask the agent: *"Build me a `.panel` sidebar deck with model switching, git status and a review-my-diff button."* Show the agent writing `dev.panel`.
3. (12–20 s) Click `dev.panel` in the file tree → it docks in the Explorer sidebar. Show metrics, model picker, buttons.
4. (20–28 s) Click "Review my diff" → diff lands in chat; switch model/thinking → chat model changes. Caption: "Buttons and values are bound to the focused session."
5. (28–36 s) Edit the `.panel` source in the main pane → sidebar hot-reloads. Caption: "It's just Markdown. Edit, save, done."
6. (36–42 s) Open the same panel on the phone (or web) → same deck. Caption: "Desktop, web, iOS, Android."

**Recording notes**
- Use sample data only (no tokens, private repo names, or customer names).
- Record at 1080p or higher, browser/app zoom ~125% so the sidebar text is readable on a phone screen.
- Keep the GIF under ~8 MB and put it at the top of the README and in the registry submission/update.

**Convert a recording to a README GIF (ffmpeg)**
```bash
ffmpeg -ss 00:00:12 -t 8 -i demo.mp4 -vf "fps=12,scale=960:-1:flags=lanczos,split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse" -loop 0 assets/demo.gif
```
Place the GIF right under the first paragraph: `![SideDeck demo](assets/demo.gif)`.

## 3. Launch posts

Post the same story in different lengths. Always link the GitHub repo or registry listing and include the one-line install command. Reply to every comment in the first 24 hours.

### Hacker News (Show HN)

**Title:** `Show HN: SideDeck – Turn Markdown into live sidebar control decks for Paseo agents`

**Text:**
> Paseo is an agentic dev environment (run coding agents in parallel workspaces, on desktop/web/mobile). I kept wanting small, project-specific control panels beside my agents — a button to send "review my diff" to the active chat, a model/thinking switch, a live status table — without writing and maintaining a whole plugin.
>
> SideDeck is the result: you write a `.panel` file (Markdown plus a few directives: metrics, controls, outputs, conditionals, button rows, hidden actions/presets), drop it in the workspace, and it renders in the Explorer sidebar. Values and actions bind to the currently focused agent session (`{{agent.model}}`, `send:`, `insert:`, `agent:` etc.). There's a native model picker, session picker, composer and embedded chat for the Paseo-native part. Shell commands run on the daemon host, destructive actions can require confirmation, and agents get a `sidedeck` CLI tool to read/update the panel.
>
> Works on desktop, web, iOS and Android; zero runtime dependencies; no build step. It's open source (MIT).
>
> Repo: https://github.com/littilesix/paseo-side-deck · Listing: https://paseo.sh/plugins/littilesix/side-deck · Install: `paseo plugin add littilesix/side-deck`
>
> Five example panels are in `examples/`. Feedback welcome — especially what blocks you from writing your first `.panel`.

### X / Twitter

**Single post:**
> Turn one Markdown file into a live sidebar control deck for your Paseo agents.
>
> Buttons, model picker, live chat, metrics, shell actions — all in a `.panel` file that hot-reloads as you edit.
>
> Free & open source, desktop/web/iOS/Android.
> `paseo plugin add littilesix/side-deck`
> https://github.com/littilesix/paseo-side-deck

**Thread (optional):**
1. Hook + GIF: "I built a way to turn Markdown into a live sidebar cockpit for Paseo agents. One `.panel` file → buttons, model picker, chat, metrics. Save → hot reload."
2. Screenshot of `prompt-studio.panel` + 2-line snippet of what a `.panel` looks like.
3. Screenshot of the agent editing it: "Your agent can write panels too. In a workspace with `.panel` files it gets the authoring guide and a `sidedeck` CLI."
4. Link + install: "Works on desktop, web, iOS, Android. Zero deps. Examples in `examples/`. `paseo plugin add littilesix/side-deck`."

### Reddit (r/ClaudeAI, r/ChatGPTCoding, r/LocalLLaMA, r/selfhosted)

Pick one or two subreddits where the angle fits; don't crosspost the same day.

**Title:** `I made SideDeck: write a sidebar control panel for your Paseo agents as one Markdown file`

**Body:**
> Paseo (paseo.sh) lets me run coding agents across projects/hosts and connect from desktop or phone. I wanted per-project control panels beside the chat — quick "review this diff / write tests" buttons, a model + thinking switch, a live status table — without writing a custom plugin each time.
>
> So I built SideDeck, a plugin where the panel is a single `.panel` file (Markdown + small directives) in your repo:
>
> - buttons and shell actions (`sh:`), chained `actions`, confirmation guards
> - live data from shell commands rendered as metrics, tables, badges, images/video/audio
> - forms, conditionals, tabs, collapsible sections
> - Paseo-native model picker, session picker, chat composer and embedded chat
> - agents can read/modify the panel via a `sidedeck` tool or `/deck` commands
> - hot reload on save, works on desktop/web/iOS/Android, MIT
>
> Repo + examples: https://github.com/littilesix/paseo-side-deck
> Listing: https://paseo.sh/plugins/littilesix/side-deck
>
> Happy to answer questions or look at what you'd want to build with it.

### 小红书

**标题：** 给 AI 编程助手做一个侧栏控制台，只需要一个 Markdown 文件

**正文：**
> 最近在折腾 Paseo（一个可以同时跑多个 coding agent 的工具，电脑、网页、手机都能用），发现了一个很爽的玩法：给每个项目写一个 `.panel` 文件，它就会变成侧栏里的「控制台」✨
>
> 一个文件里能放什么？
> ✅ 按钮：一键让 agent「审查我的改动」「写测试」「跑检查」，还能跑 shell 命令
> ✅ 模型切换器：原生模型选择、思考强度、模式，点一下就切当前会话
> ✅ 实时面板：分支状态、待办、任务进度、媒体预览
> ✅ 表单 + 条件区块 + 折叠分组 + 预设
> ✅ 甚至能直接嵌聊天框、会话选择器
>
> 最惊喜的是：agent 自己也能写这种面板。让 Claude / Codex / Pi「帮我做一个侧栏监控面板」，它写完点开就能用，保存文件侧栏还会实时刷新。
>
> 桌面、Web、iOS、Android 都能用，开源免费。
> 项目：github.com/littilesix/paseo-side-deck
> 商店搜 SideDeck 或 `paseo plugin add littilesix/side-deck`
>
> #AI编程 #Agent #开源项目 #效率工具 #Markdown

### V2EX（分享创造节点）

**标题：** SideDeck：把 Markdown 变成 AI agent 的侧栏控制台（Paseo 插件）

**正文：**
> Paseo 是一个开源的 agentic dev 环境，能在多个 workspace 里并行跑 coding agent，支持桌面、Web、iOS、Android。我给它写了个插件 SideDeck：一个 `.panel` 文件（Markdown 超集）放进项目里，点开就会停靠在 Explorer 侧栏，变成一块实时控制台。
>
> 可以写：按钮（发消息给当前会话、插入提示词、跑命令、切模型/思考强度/模式）、表单控件、`data:` 定时数据源（指标卡、表格、状态徽章、媒体预览）、条件区块、折叠分组、多步 actions、隐藏的 presets 预设块，以及 Paseo 原生的模型选择器、会话选择器、聊天输入框和内嵌聊天。保存即热重载，不需要构建。
>
> 另外当工作区有 `.panel` 文件时，agent 会自动拿到编写指南和 `sidedeck` CLI 工具，可以直接读写面板、推送图片/文本输出、运行动作。所以也可以直接跟 agent 说「帮我做一个监控测试进度的侧栏面板」。
>
> 开源（MIT），无运行时依赖。仓库有 5 个示例面板可以直接抄：hello / 模型切换 / Git 仓库驾驶舱 / 提示词工作室 / 会话控制台。
>
> GitHub：https://github.com/littilesix/paseo-side-deck
> 插件列表：https://paseo.sh/plugins/littilesix/side-deck
> 安装：`paseo plugin add littilesix/side-deck`（需 Paseo 0.21.4+）
>
> 欢迎试玩，提 issue 或建议都好 🙏

### 即刻 / 朋友圈

> 给 Paseo 写了个插件 SideDeck：一个 `.panel` 文件 = 侧栏里的实时控制台。按钮、模型切换、实时指标、内嵌聊天、shell 动作全都能写，保存即热更新，agent 还能自己给自己写面板。开源免费，桌面/Web/手机都能用 👉 github.com/littilesix/paseo-side-deck

### 掘金 / 少数派 / 公众号（文章标题备选）

- 《一个 Markdown 文件，给 AI Agent 做一个实时侧栏控制台》
- 《我用 30 行 Markdown 给 Claude Code / Paseo Agent 做了个控制台》
- 结构：痛点 → 30 秒 demo GIF → `.panel` 是什么（代码片段）→ 5 个示例逐个截图 → agent 怎么写面板 → 安装与进阶 → 结尾链接。

## 4. Where to post, in order

| When | Where | What |
| --- | --- | --- |
| Day 0 | Paseo community / GitHub Discussions of `getpaseo/paseo` and `getpaseo/plugins` | Show & Tell post + demo GIF. Be explicit that it is a reviewed registry plugin. |
| Day 0 | X / Twitter thread | GIF + install command; pin it. |
| Day 0 | 即刻 + 微信朋友圈 | Short post above. |
| Day 1 | Show HN | Use the Show HN template. Post 8–10 AM ET on a weekday; stay around to answer. |
| Day 1 | Reddit (one relevant subreddit) | Use the Reddit template; reply to comments. |
| Day 2 | 小红书 / V2EX | Chinese templates; add 3–4 screenshots to 小红书. |
| Day 2–3 | B站 / 视频号 (30–45 s video) | Storyboard above + voice-over or captions. |
| Day 3–7 | Paseo plugin authors and docs | In a "what I built with SideDeck" post, @ other plugin authors whose plugins it complements (usage dashboards, model switchers, monitors). Offer to write a `.panel` example for their plugin. |
| Week 2+ | Dev.to / 掘金 long-form write-up | "How I built a Markdown-superset runtime for sidebar control panels" — technical deep dive, link at top. |
| Ongoing | Every release | A short "new example / new feature" post with GIF. Add an entry in `examples/`. |

Also submit a registry update whenever a new version ships (the registry page and listing description are pinned to the reviewed revision):

1. Push the release to GitHub.
2. Open a submission issue at https://github.com/getpaseo/plugins/issues/new?template=submit-plugin.yml with the GitHub URL and the new revision.
3. Tick **Workspaces** and **Sidebar** as categories, attach the GIF/screenshots if they changed.
4. Reply promptly on the review PR.

## 5. Answering comments (quick replies)

- **"How is this different from a custom plugin?"** — A `.panel` file is declarative and takes seconds to edit; it lives in your repo, hot-reloads, and gives you Paseo-native widgets (model picker, session picker, composer, chat) without scaffolding a TypeScript project. For deep custom behavior you can still combine it with a plugin — `.panel` supports `sh:`, `html-frame` with CSP allowlists, and agents can drive both.
- **"Is it safe?"** — `.panel` files run shell commands on the daemon host with your user's permissions, like any script in your repo. SideDeck only scans `.panel` files in the workspace and your panels directory; actions marked `confirm` cannot be triggered by an agent without explicit confirmation; `html-frame` is sandboxed with CSP. Only open `.panel` files you trust.
- **"Does it work on the phone?"** — Yes, the sidebar UI is built with React Native primitives and works on desktop, web, iOS and Android.
- **"Does it need an API key / external account?"** — No. No external accounts, no network ports, no runtime dependencies.
- **"My provider doesn't support X"** — Templates/controls are provider-agnostic; the native model/session widgets simply reflect what Paseo exposes for the focused session.
- **"Can I share panels with my team?"** — Commit them to `.paseo/panels/` (or the workspace root). They travel with the repo like any other file.

## 6. Measure and improve

- **Registry listing installs** (week / month / all) on https://paseo.sh/plugins — check weekly; it is the cleanest signal.
- **GitHub stars / forks / issues** and where traffic comes from (GitHub Insights → Traffic).
- **Activation**: make sure a new user can go from install → first working panel without reading docs. `examples/hello.panel` + "ask your agent" is the intended path; if installs rise but stars/issues don't, the onboarding is still too heavy.
- **Iterate on the one-liner**: if people call it "a dashboard plugin" after reading the post, lead with "a Markdown format that turns into a sidebar control deck" instead.
- **Ask happy users for a panel contribution**: the gallery grows, and each user's post is another piece of promotion.
