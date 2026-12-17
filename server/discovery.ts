import { watch, type FSWatcher } from "node:fs";
import { mkdir, readdir, readFile, realpath, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { MediaKind, PanelFileRecord } from "../shared/contracts";
import {
  getGlobalStarterPanel,
  getWorkspaceStarterPanel,
} from "../shared/syntax-guide";

const MAX_PANEL_BYTES = 512 * 1024;
const MAX_ASSET_BYTES = 2 * 1024 * 1024;
const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
const MAX_VIDEO_BYTES = 16 * 1024 * 1024;
const MAX_AUDIO_BYTES = 12 * 1024 * 1024;

const MEDIA_EXT_MAP: Record<string, { kind: MediaKind; mimeType: string; maxBytes: number }> = {
  ".png": { kind: "image", mimeType: "image/png", maxBytes: MAX_IMAGE_BYTES },
  ".jpg": { kind: "image", mimeType: "image/jpeg", maxBytes: MAX_IMAGE_BYTES },
  ".jpeg": { kind: "image", mimeType: "image/jpeg", maxBytes: MAX_IMAGE_BYTES },
  ".gif": { kind: "image", mimeType: "image/gif", maxBytes: MAX_IMAGE_BYTES },
  ".webp": { kind: "image", mimeType: "image/webp", maxBytes: MAX_IMAGE_BYTES },
  ".svg": { kind: "image", mimeType: "image/svg+xml", maxBytes: MAX_IMAGE_BYTES },
  ".bmp": { kind: "image", mimeType: "image/bmp", maxBytes: MAX_IMAGE_BYTES },
  ".avif": { kind: "image", mimeType: "image/avif", maxBytes: MAX_IMAGE_BYTES },
  ".ico": { kind: "image", mimeType: "image/x-icon", maxBytes: MAX_IMAGE_BYTES },
  ".mp4": { kind: "video", mimeType: "video/mp4", maxBytes: MAX_VIDEO_BYTES },
  ".m4v": { kind: "video", mimeType: "video/mp4", maxBytes: MAX_VIDEO_BYTES },
  ".webm": { kind: "video", mimeType: "video/webm", maxBytes: MAX_VIDEO_BYTES },
  ".mov": { kind: "video", mimeType: "video/quicktime", maxBytes: MAX_VIDEO_BYTES },
  ".ogv": { kind: "video", mimeType: "video/ogg", maxBytes: MAX_VIDEO_BYTES },
  ".mp3": { kind: "audio", mimeType: "audio/mpeg", maxBytes: MAX_AUDIO_BYTES },
  ".wav": { kind: "audio", mimeType: "audio/wav", maxBytes: MAX_AUDIO_BYTES },
  ".m4a": { kind: "audio", mimeType: "audio/mp4", maxBytes: MAX_AUDIO_BYTES },
  ".ogg": { kind: "audio", mimeType: "audio/ogg", maxBytes: MAX_AUDIO_BYTES },
  ".opus": { kind: "audio", mimeType: "audio/ogg", maxBytes: MAX_AUDIO_BYTES },
  ".aac": { kind: "audio", mimeType: "audio/aac", maxBytes: MAX_AUDIO_BYTES },
  ".flac": { kind: "audio", mimeType: "audio/flac", maxBytes: MAX_AUDIO_BYTES },
};

function expandHomePath(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed === "~") return os.homedir();
  if (trimmed.startsWith("~/")) {
    return path.join(os.homedir(), trimmed.slice(2));
  }
  return path.resolve(trimmed);
}

export function parseExtraMediaDirs(raw?: string): string[] {
  if (!raw) return [];
  return raw
    .split(/[\n,;]+/)
    .map((entry) => expandHomePath(entry))
    .filter(Boolean);
}

export function resolveGlobalPanelsDir(configuredDir?: string): string {
  const trimmed = configuredDir?.trim();
  if (!trimmed) {
    return path.join(os.homedir(), ".paseo", "panels");
  }
  if (trimmed === "~") return os.homedir();
  if (trimmed.startsWith("~/")) {
    return path.join(os.homedir(), trimmed.slice(2));
  }
  return path.resolve(trimmed);
}

function isPanelFilename(name: string): boolean {
  return name.toLowerCase().endsWith(".panel") && name.length > ".panel".length;
}

function stripPanelExt(name: string): string {
  return name.slice(0, -".panel".length);
}

async function scanDirForPanels(
  dir: string,
  scope: "workspace" | "global",
  relativePrefix: string,
  seen: Set<string>,
): Promise<PanelFileRecord[]> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }

  const panelNames = entries
    .filter((entry) => (entry.isFile() || entry.isSymbolicLink()) && isPanelFilename(entry.name))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));

  const results: PanelFileRecord[] = [];
  for (const filename of panelNames) {
    const fullPath = path.resolve(dir, filename);
    if (seen.has(fullPath)) continue;

    try {
      const st = await stat(fullPath);
      if (!st.isFile() || st.size > MAX_PANEL_BYTES) continue;
      const content = await readFile(fullPath, "utf8");
      seen.add(fullPath);
      const relativePath = relativePrefix ? `${relativePrefix}/${filename}` : filename;
      results.push({
        id: `${scope}:${fullPath}`,
        scope,
        name: stripPanelExt(filename),
        path: fullPath,
        relativePath,
        dir: path.dirname(fullPath),
        content,
        mtimeMs: st.mtimeMs,
      });
    } catch {
      // Ignore transient read errors (e.g. atomic save mid-rename)
    }
  }
  return results;
}

export async function discoverProjectPanels(workspaceDir: string): Promise<PanelFileRecord[]> {
  if (!workspaceDir) return [];
  const root = path.resolve(workspaceDir);
  const seen = new Set<string>();
  const candidates: Array<{ dir: string; prefix: string }> = [
    { dir: root, prefix: "" },
    { dir: path.join(root, ".paseo"), prefix: ".paseo" },
    { dir: path.join(root, ".paseo", "panels"), prefix: ".paseo/panels" },
  ];

  const panels: PanelFileRecord[] = [];
  for (const item of candidates) {
    const found = await scanDirForPanels(item.dir, "workspace", item.prefix, seen);
    panels.push(...found);
  }
  return panels;
}

export async function discoverGlobalPanels(globalDir: string): Promise<PanelFileRecord[]> {
  const seen = new Set<string>();
  const resolvedGlobal = path.resolve(globalDir);
  const home = os.homedir();
  const displayPrefix = resolvedGlobal.startsWith(home)
    ? `~${resolvedGlobal.slice(home.length)}`
    : resolvedGlobal;

  const panels = await scanDirForPanels(resolvedGlobal, "global", displayPrefix, seen);

  // Also allow ~/.paseo/*.panel when using the default global dir
  const defaultGlobal = path.join(home, ".paseo", "panels");
  if (resolvedGlobal === defaultGlobal) {
    const extra = await scanDirForPanels(
      path.join(home, ".paseo"),
      "global",
      "~/.paseo",
      seen,
    );
    panels.push(...extra);
  }
  return panels;
}

export async function discoverAllPanels(
  workspaceDir: string,
  configuredGlobalDir?: string,
): Promise<{ panels: PanelFileRecord[]; globalDir: string }> {
  const globalDir = resolveGlobalPanelsDir(configuredGlobalDir);
  const [projectPanels, globalPanels] = await Promise.all([
    discoverProjectPanels(workspaceDir),
    discoverGlobalPanels(globalDir),
  ]);
  return {
    panels: [...projectPanels, ...globalPanels],
    globalDir,
  };
}

async function isPathWithinRoots(
  targetPath: string,
  roots: string[],
): Promise<boolean> {
  let realTarget: string;
  try {
    realTarget = await realpath(targetPath);
  } catch {
    realTarget = path.resolve(targetPath);
  }
  for (const root of roots) {
    if (!root) continue;
    let realRoot: string;
    try {
      realRoot = await realpath(root);
    } catch {
      realRoot = path.resolve(root);
    }
    if (
      realTarget === realRoot ||
      realTarget.startsWith(`${realRoot}${path.sep}`)
    ) {
      return true;
    }
  }
  return false;
}

export async function createStarterPanel(input: {
  workspaceDir: string;
  configuredGlobalDir?: string;
  scope: "workspace" | "global";
  filename?: string;
  locale?: string;
}): Promise<{ path: string; created: boolean }> {
  const globalDir = resolveGlobalPanelsDir(input.configuredGlobalDir);
  const rawName = (
    input.filename?.trim() || (input.scope === "workspace" ? "dev.panel" : "quick.panel")
  )
    .replace(/[/\\]/g, "-")
    .replace(/^\.+/, "");
  const finalName = rawName.toLowerCase().endsWith(".panel") ? rawName : `${rawName}.panel`;

  const targetDir = input.scope === "workspace" ? path.resolve(input.workspaceDir) : globalDir;
  await mkdir(targetDir, { recursive: true });
  const targetPath = path.join(targetDir, finalName);

  try {
    await stat(targetPath);
    return { path: targetPath, created: false };
  } catch {
    const template =
      input.scope === "workspace"
        ? getWorkspaceStarterPanel(input.locale)
        : getGlobalStarterPanel(input.locale);
    await writeFile(targetPath, template, "utf8");
    return { path: targetPath, created: true };
  }
}

export async function readPanelAsset(input: {
  baseDir: string;
  workspaceDir: string;
  configuredGlobalDir?: string;
  src: string;
}): Promise<{ content: string; resolvedPath: string }> {
  const trimmed = input.src.trim();
  let resolvedPath: string;
  if (trimmed.startsWith("~/")) {
    resolvedPath = path.join(os.homedir(), trimmed.slice(2));
  } else if (path.isAbsolute(trimmed)) {
    resolvedPath = path.resolve(trimmed);
  } else {
    const candidateBase = path.resolve(input.baseDir, trimmed);
    try {
      await stat(candidateBase);
      resolvedPath = candidateBase;
    } catch {
      resolvedPath = path.resolve(input.workspaceDir, trimmed);
    }
  }

  const allowedRoots = [
    input.baseDir,
    input.workspaceDir,
    resolveGlobalPanelsDir(input.configuredGlobalDir),
    path.join(os.homedir(), ".paseo", "panels"),
  ].filter(Boolean);

  const allowed = await isPathWithinRoots(resolvedPath, allowedRoots);
  if (!allowed) {
    throw new Error(`Access denied: asset path is outside allowed panel/workspace roots`);
  }

  const st = await stat(resolvedPath);
  if (!st.isFile()) {
    throw new Error(`Asset is not a file: ${resolvedPath}`);
  }
  if (st.size > MAX_ASSET_BYTES) {
    throw new Error(`Asset exceeds ${MAX_ASSET_BYTES} bytes: ${resolvedPath}`);
  }
  const content = await readFile(resolvedPath, "utf8");
  return { content, resolvedPath };
}

export async function readPanelMedia(input: {
  baseDir: string;
  workspaceDir: string;
  configuredGlobalDir?: string;
  extraMediaDirs?: string;
  src: string;
}): Promise<{
  resolvedPath: string;
  fileName: string;
  kind: MediaKind;
  mimeType: string;
  sizeBytes: number;
  maxBytes: number;
  tooLarge: boolean;
  dataUrl: string | null;
}> {
  const trimmed = input.src.trim();
  let resolvedPath: string;
  if (trimmed.startsWith("~/")) {
    resolvedPath = path.join(os.homedir(), trimmed.slice(2));
  } else if (path.isAbsolute(trimmed)) {
    resolvedPath = path.resolve(trimmed);
  } else {
    const candidateBase = path.resolve(input.baseDir, trimmed);
    try {
      await stat(candidateBase);
      resolvedPath = candidateBase;
    } catch {
      resolvedPath = path.resolve(input.workspaceDir, trimmed);
    }
  }

  const ext = path.extname(resolvedPath).toLowerCase();
  const mediaMeta = MEDIA_EXT_MAP[ext];
  if (!mediaMeta) {
    throw new Error(`Unsupported media file extension: ${ext || "(none)"}`);
  }

  const allowedRoots = [
    input.baseDir,
    input.workspaceDir,
    resolveGlobalPanelsDir(input.configuredGlobalDir),
    path.join(os.homedir(), ".paseo", "panels"),
    ...parseExtraMediaDirs(input.extraMediaDirs),
  ].filter(Boolean);

  const allowed = await isPathWithinRoots(resolvedPath, allowedRoots);
  if (!allowed) {
    throw new Error(
      `Access denied: media path is outside allowed workspace/panel/media directories`,
    );
  }

  const st = await stat(resolvedPath);
  if (!st.isFile()) {
    throw new Error(`Media path is not a file: ${resolvedPath}`);
  }

  const fileName = path.basename(resolvedPath);
  if (st.size > mediaMeta.maxBytes) {
    return {
      resolvedPath,
      fileName,
      kind: mediaMeta.kind,
      mimeType: mediaMeta.mimeType,
      sizeBytes: st.size,
      maxBytes: mediaMeta.maxBytes,
      tooLarge: true,
      dataUrl: null,
    };
  }

  const buf = await readFile(resolvedPath);
  return {
    resolvedPath,
    fileName,
    kind: mediaMeta.kind,
    mimeType: mediaMeta.mimeType,
    sizeBytes: st.size,
    maxBytes: mediaMeta.maxBytes,
    tooLarge: false,
    dataUrl: `data:${mediaMeta.mimeType};base64,${buf.toString("base64")}`,
  };
}

export async function readSinglePanelFile(input: {
  workspaceDir: string;
  configuredGlobalDir?: string;
  filePath: string;
}): Promise<{ panel: PanelFileRecord }> {
  const trimmed = input.filePath.trim();
  const resolvedPath = path.isAbsolute(trimmed)
    ? path.resolve(trimmed)
    : path.resolve(input.workspaceDir || os.homedir(), trimmed);

  if (!isPanelFilename(path.basename(resolvedPath))) {
    throw new Error(`Only .panel files can be loaded by SideDeck`);
  }

  const allowedRoots = [
    input.workspaceDir,
    resolveGlobalPanelsDir(input.configuredGlobalDir),
    path.join(os.homedir(), ".paseo"),
  ].filter(Boolean);

  const allowed = await isPathWithinRoots(resolvedPath, allowedRoots);
  if (!allowed) {
    throw new Error(`Access denied: panel path is outside allowed workspace/global panel roots`);
  }

  const st = await stat(resolvedPath);
  if (!st.isFile()) {
    throw new Error(`Panel path is not a file: ${resolvedPath}`);
  }
  if (st.size > MAX_PANEL_BYTES) {
    throw new Error(`Panel file exceeds ${MAX_PANEL_BYTES} bytes: ${resolvedPath}`);
  }
  const content = await readFile(resolvedPath, "utf8");
  const base = path.basename(resolvedPath);
  const name = stripPanelExt(base);
  const resolvedWs = input.workspaceDir ? path.resolve(input.workspaceDir) : "";
  const inWorkspace = Boolean(
    resolvedWs &&
      (resolvedPath === resolvedWs || resolvedPath.startsWith(`${resolvedWs}${path.sep}`)),
  );
  const scope: "workspace" | "global" = inWorkspace ? "workspace" : "global";
  const relativePath = inWorkspace
    ? path.relative(resolvedWs, resolvedPath).split(path.sep).join("/")
    : resolvedPath;

  return {
    panel: {
      id: `${scope}:${resolvedPath}`,
      scope,
      name,
      path: resolvedPath,
      relativePath,
      dir: path.dirname(resolvedPath),
      content,
      mtimeMs: st.mtimeMs,
    },
  };
}

function fingerprintPanels(panels: PanelFileRecord[]): string {
  return panels
    .map((p) => `${p.id}|${p.mtimeMs}|${p.content.length}|${p.relativePath}`)
    .join("\n");
}

export function watchAllPanels(
  workspaceDir: string,
  getConfiguredGlobalDir: () => string | undefined,
  onUpdate: (payload: { panels: PanelFileRecord[]; globalDir: string; updatedAt: number }) => void,
  signal: AbortSignal,
): () => void {
  let closed = false;
  let lastFingerprint = "";
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  const watchers = new Map<string, FSWatcher>();

  const getCandidateDirs = (): string[] => {
    const globalDir = resolveGlobalPanelsDir(getConfiguredGlobalDir());
    const dirs = [globalDir, path.join(os.homedir(), ".paseo")];
    if (workspaceDir) {
      const root = path.resolve(workspaceDir);
      dirs.push(root, path.join(root, ".paseo"), path.join(root, ".paseo", "panels"));
    }
    return Array.from(new Set(dirs));
  };

  const syncWatchers = () => {
    if (closed) return;
    const dirs = getCandidateDirs();
    for (const dir of dirs) {
      if (watchers.has(dir)) continue;
      try {
        const w = watch(dir, { persistent: false }, (_eventType, filename) => {
          if (
            !filename ||
            isPanelFilename(String(filename)) ||
            String(filename) === ".paseo" ||
            String(filename) === "panels"
          ) {
            scheduleRefresh();
          }
        });
        w.on("error", () => {
          try {
            w.close();
          } catch {
            // ignore
          }
          watchers.delete(dir);
        });
        watchers.set(dir, w);
      } catch {
        // Directory does not exist yet; periodic check will pick it up if created later
      }
    }
  };

  const emitIfChanged = async (force = false) => {
    if (closed) return;
    syncWatchers();
    try {
      const result = await discoverAllPanels(workspaceDir, getConfiguredGlobalDir());
      const fp = fingerprintPanels(result.panels);
      if (force || fp !== lastFingerprint) {
        lastFingerprint = fp;
        if (!closed) {
          onUpdate({
            panels: result.panels,
            globalDir: result.globalDir,
            updatedAt: Date.now(),
          });
        }
      }
    } catch {
      // Ignore transient discovery errors
    }
  };

  const scheduleRefresh = () => {
    if (closed) return;
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      void emitIfChanged(false);
    }, 120);
  };

  syncWatchers();
  void emitIfChanged(true);

  const pollTimer = setInterval(() => {
    void emitIfChanged(false);
  }, 2500);

  const cleanup = () => {
    if (closed) return;
    closed = true;
    if (debounceTimer) clearTimeout(debounceTimer);
    clearInterval(pollTimer);
    for (const watcher of watchers.values()) {
      try {
        watcher.close();
      } catch {
        // ignore
      }
    }
    watchers.clear();
  };

  signal.addEventListener("abort", cleanup, { once: true });
  return cleanup;
}
