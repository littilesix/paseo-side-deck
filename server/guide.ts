import { existsSync, readdirSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PLUGIN_MANIFEST_ID = "side-deck";
const GUIDE_EN_REL_PATH = path.join("docs", "PANEL_GUIDE.md");
const GUIDE_ZH_REL_PATH = path.join("docs", "PANEL_GUIDE.zh-CN.md");

function collectAncestors(startDir: string, maxDepth = 4): string[] {
  const dirs: string[] = [];
  let cur = path.resolve(startDir);
  for (let i = 0; i <= maxDepth; i += 1) {
    dirs.push(cur);
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return dirs;
}

function isSideDeckPluginDir(dir: string): boolean {
  const guidePath = path.join(dir, GUIDE_EN_REL_PATH);
  const manifestPath = path.join(dir, "paseo-plugin.json");
  if (!existsSync(guidePath) || !existsSync(manifestPath)) return false;
  try {
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as { id?: unknown };
    return manifest.id === PLUGIN_MANIFEST_ID;
  } catch {
    return false;
  }
}

function scanManagedInstallDirs(paseoHome: string, runtimeIds: string[]): string[] {
  const found: string[] = [];
  const pluginsRoot = path.join(paseoHome, "plugins");
  if (!existsSync(pluginsRoot)) return found;

  for (const runtimeId of runtimeIds) {
    const pluginSlotDir = path.join(pluginsRoot, runtimeId);
    if (!existsSync(pluginSlotDir)) continue;
    try {
      const revisions = readdirSync(pluginSlotDir, { withFileTypes: true });
      for (const rev of revisions) {
        if (!rev.isDirectory()) continue;
        const revPath = path.join(pluginSlotDir, rev.name);
        found.push(revPath, path.join(revPath, "checkout"));
        const nmDir = path.join(revPath, "node_modules");
        if (existsSync(nmDir)) {
          try {
            for (const pkg of readdirSync(nmDir, { withFileTypes: true })) {
              if (!pkg.isDirectory()) continue;
              const pkgPath = path.join(nmDir, pkg.name);
              if (pkg.name.startsWith("@")) {
                for (const sub of readdirSync(pkgPath, { withFileTypes: true })) {
                  if (sub.isDirectory()) found.push(path.join(pkgPath, sub.name));
                }
              } else {
                found.push(pkgPath);
              }
            }
          } catch {
            // ignore
          }
        }
      }
    } catch {
      // ignore
    }
  }
  return found;
}

function collectFromPaseoHome(): string[] {
  const paseoHome = process.env.PASEO_HOME || path.join(os.homedir(), ".paseo");
  const candidates: string[] = [];
  const managedIds = new Set<string>([PLUGIN_MANIFEST_ID]);

  const configPath = path.join(paseoHome, "config.json");
  if (existsSync(configPath)) {
    try {
      const cfg = JSON.parse(readFileSync(configPath, "utf8")) as {
        plugins?: Record<string, { source?: string; path?: string; directory?: string }>;
      };
      if (cfg.plugins && typeof cfg.plugins === "object") {
        // Check exact ID first, then any configured plugin entry (handles custom --id)
        const entries = Object.entries(cfg.plugins).sort(([a], [b]) => {
          if (a === PLUGIN_MANIFEST_ID) return -1;
          if (b === PLUGIN_MANIFEST_ID) return 1;
          return 0;
        });
        for (const [runtimeId, entry] of entries) {
          managedIds.add(runtimeId);
          if (entry && typeof entry.path === "string" && entry.path.trim()) {
            candidates.push(path.resolve(entry.path.trim()));
          }
          if (entry && typeof entry.directory === "string" && entry.directory.trim()) {
            candidates.push(path.resolve(entry.directory.trim()));
          }
        }
      }
    } catch {
      // ignore unreadable config
    }
  }

  candidates.push(path.join(paseoHome, "local-plugins", PLUGIN_MANIFEST_ID));
  candidates.push(...scanManagedInstallDirs(paseoHome, Array.from(managedIds)));
  return candidates;
}

export function resolvePluginDir(): string | null {
  const candidates: string[] = [];

  for (const envKey of ["PASEO_PLUGIN_DIR", "PASEO_PLUGIN_ROOT", "PLUGIN_DIR"]) {
    const val = process.env[envKey];
    if (val) candidates.push(...collectAncestors(val, 2));
  }

  if (process.cwd() && process.cwd() !== "/") {
    candidates.push(...collectAncestors(process.cwd(), 3));
  }

  try {
    if (typeof import.meta?.url === "string" && import.meta.url.startsWith("file:")) {
      const moduleDir = path.dirname(fileURLToPath(import.meta.url));
      candidates.push(...collectAncestors(moduleDir, 4));
    }
  } catch {
    // ignore
  }

  candidates.push(...collectFromPaseoHome());

  const visited = new Set<string>();
  for (const dir of candidates) {
    const resolved = path.resolve(dir);
    if (visited.has(resolved)) continue;
    visited.add(resolved);
    if (isSideDeckPluginDir(resolved)) {
      return resolved;
    }
  }

  return null;
}

export function resolvePluginGuidePath(locale?: string): string | null {
  const pluginDir = resolvePluginDir();
  if (!pluginDir) return null;
  if (locale && locale.toLowerCase().startsWith("zh")) {
    const zhPath = path.join(pluginDir, GUIDE_ZH_REL_PATH);
    if (existsSync(zhPath)) return zhPath;
  }
  return path.join(pluginDir, GUIDE_EN_REL_PATH);
}

export function resolvePluginCheckerPath(): string | null {
  const pluginDir = resolvePluginDir();
  if (!pluginDir) return null;
  const checkerPath = path.join(pluginDir, "scripts", "check-panel.mjs");
  return existsSync(checkerPath) ? checkerPath : null;
}

export async function readPluginGuide(locale?: string): Promise<{
  content: string;
  path: string | null;
}> {
  const guidePath = resolvePluginGuidePath(locale);
  if (!guidePath) {
    return {
      path: null,
      content: locale?.toLowerCase().startsWith("zh")
        ? "未在插件目录中找到 `docs/PANEL_GUIDE.md`。"
        : "Could not locate `docs/PANEL_GUIDE.md` in the plugin directory.",
    };
  }
  const content = await readFile(guidePath, "utf8");
  return { content, path: guidePath };
}
