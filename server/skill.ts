import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rmdir, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { SkillStatus } from "../shared/contracts";
import { resolvePluginCheckerPath, resolvePluginDir, resolvePluginGuidePath } from "./guide";

const SKILL_DIR_NAME = "sidedeck";
const MANAGED_MARKER = "<!-- managed-by: side-deck -->";

export function resolveGlobalSkillDir(): string {
  return path.join(os.homedir(), ".agents", "skills", SKILL_DIR_NAME);
}

export function resolveGlobalSkillPath(): string {
  return path.join(resolveGlobalSkillDir(), "SKILL.md");
}

export function renderSideDeckSkillContent(paths: {
  pluginDir: string | null;
  guideEnPath: string | null;
  guideZhPath: string | null;
  checkerPath: string | null;
}): string {
  const guideLines: string[] = [];
  if (paths.guideEnPath) {
    guideLines.push(`- English: \`${paths.guideEnPath}\``);
  }
  if (paths.guideZhPath && paths.guideZhPath !== paths.guideEnPath) {
    guideLines.push(`- 简体中文: \`${paths.guideZhPath}\``);
  }
  if (guideLines.length === 0) {
    guideLines.push("- Locate `docs/PANEL_GUIDE.md` inside the installed `side-deck` plugin folder.");
  }

  const checkerLine = paths.checkerPath
    ? `node "${paths.checkerPath}" <path/to/file.panel>`
    : "node <side-deck-plugin-dir>/scripts/check-panel.mjs <path/to/file.panel>";

  return [
    "---",
    "name: sidedeck",
    'description: Create, edit, validate, or operate interactive Explorer sidebar panels (`.panel` files) in Paseo using the SideDeck plugin. Use whenever the user asks for a sidebar panel, control deck, task/progress monitor, live status dashboard, quick-action buttons, parameter form, or media preview pane for a workspace — even if they do not explicitly mention "SideDeck" or ".panel". Prefer a single declarative `.panel` file over building a custom Paseo plugin.',
    "---",
    MANAGED_MARKER,
    "",
    "# SideDeck (`.panel` Sidebar Control Decks)",
    "",
    "SideDeck turns any single `.panel` file (Markdown-superset) into an interactive sidebar UI in Paseo's Explorer with auto-refreshing metrics, progress/status tables, form controls, button rows, streaming shell output, image/video/audio previews, single-file presets, and live session actions.",
    "",
    "## When to Use SideDeck (vs. Building a Paseo Plugin)",
    "",
    "Prefer a single declarative `.panel` file over scaffolding a full TypeScript Paseo plugin whenever the user asks for a workspace-specific:",
    "- Task / job progress monitor (e.g., video generation, builds, queues, background jobs)",
    "- Live status dashboard, metric cards, or auto-refreshing tables (`data:` + `interval: 5s`)",
    "- Quick-action button deck or parameter form controlling local scripts/services",
    "- Sidebar image, video, or audio preview panel (`:::output view=image|video|audio|media`)",
    "- Session shortcuts (`send:`, `send(queue):`, `insert:`, `timeline:`, `agent:`)",
    "",
    "## Authoritative Guide & Validator (Read Directly — Never `grep` the Filesystem)",
    "",
    "Read the bundled authoring guide first before writing or editing any `.panel` file:",
    ...guideLines,
    "",
    "Validate every `.panel` file immediately after writing or editing:",
    "```bash",
    checkerLine,
    "```",
    "",
    "## Quick Authoring Workflow",
    "",
    "1. Save project panels as `<name>.panel` in the workspace root (or `.paseo/panels/<name>.panel`). SideDeck hot-reloads automatically on save.",
    "2. Put live polling queries in frontmatter `data:` with `interval: 5s` (or `interval: manual` for heavy commands); use `:::metrics` and `:::output #id from=data.<key> view=table` for real-time progress tables.",
    '3. Route long-running scripts to `-> #log` for live streaming + stop button, and add `{confirm="..."}` on destructive or costly actions.',
    "4. Run the validator script above until it exits `0` with zero errors.",
    "",
    "## Operating Existing Panels (`sidedeck` Tool / `/deck`)",
    "",
    "- `ls` — list available `.panel` files",
    "- `<panel> --help [controls|outputs|actions|data|presets]` — inspect controls, slots, actions, and presets",
    "- `<panel> set <key_or_label>=<val>` — update controls live",
    "- `<panel> push [#outputId] <path_or_text>` — push output/media (omitting `#outputId` auto-routes images/videos/audio)",
    "- `<panel> run <actionId> [--<key>=<val>] [--confirm]` — trigger an action (`--confirm` only after explicit user approval)",
    "- `<panel> preset list|load|save|rename|delete ...` — manage hidden single-file ```` ```presets ````",
    "",
  ].join("\n");
}

function resolveSkillPaths() {
  const pluginDir = resolvePluginDir();
  const guideEnPath = resolvePluginGuidePath("en");
  const guideZhPath = resolvePluginGuidePath("zh-CN");
  const checkerPath = resolvePluginCheckerPath();
  return { pluginDir, guideEnPath, guideZhPath, checkerPath };
}

export async function getSideDeckSkillStatus(): Promise<SkillStatus> {
  const skillPath = resolveGlobalSkillPath();
  const paths = resolveSkillPaths();
  const expected = renderSideDeckSkillContent(paths);

  if (!existsSync(skillPath)) {
    return {
      installed: false,
      upToDate: false,
      skillPath,
      guidePath: paths.guideEnPath,
      checkerPath: paths.checkerPath,
    };
  }

  let current = "";
  try {
    current = await readFile(skillPath, "utf8");
  } catch {
    current = "";
  }

  return {
    installed: true,
    upToDate: current === expected,
    skillPath,
    guidePath: paths.guideEnPath,
    checkerPath: paths.checkerPath,
  };
}

export async function installSideDeckSkill(): Promise<SkillStatus> {
  const skillDir = resolveGlobalSkillDir();
  const skillPath = resolveGlobalSkillPath();
  const paths = resolveSkillPaths();
  const content = renderSideDeckSkillContent(paths);
  await mkdir(skillDir, { recursive: true });
  await writeFile(skillPath, content, "utf8");
  return {
    installed: true,
    upToDate: true,
    skillPath,
    guidePath: paths.guideEnPath,
    checkerPath: paths.checkerPath,
  };
}

export async function removeSideDeckSkill(): Promise<SkillStatus> {
  const skillDir = resolveGlobalSkillDir();
  const skillPath = resolveGlobalSkillPath();
  if (existsSync(skillPath)) {
    await unlink(skillPath);
  }
  if (existsSync(skillDir)) {
    try {
      const remaining = await readdir(skillDir);
      if (remaining.length === 0) {
        await rmdir(skillDir);
      }
    } catch {
      // ignore if directory is non-empty or already removed
    }
  }
  const paths = resolveSkillPaths();
  return {
    installed: false,
    upToDate: false,
    skillPath,
    guidePath: paths.guideEnPath,
    checkerPath: paths.checkerPath,
  };
}
