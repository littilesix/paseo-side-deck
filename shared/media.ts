import type { MediaKind } from "./contracts";

const IMAGE_EXTS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".svg",
  ".bmp",
  ".avif",
  ".ico",
]);

const VIDEO_EXTS = new Set([".mp4", ".m4v", ".webm", ".mov", ".ogv"]);

const AUDIO_EXTS = new Set([".mp3", ".wav", ".m4a", ".ogg", ".opus", ".aac", ".flac"]);

function getExtensionFromSource(src: string): string {
  const cleaned = src.trim().split(/[?#]/)[0] ?? "";
  const dot = cleaned.lastIndexOf(".");
  if (dot === -1) return "";
  return cleaned.slice(dot).toLowerCase();
}

export function isRemoteUrl(src: string): boolean {
  return /^https?:\/\//i.test(src.trim());
}

export function isHttpsUrl(src: string): boolean {
  return /^https:\/\//i.test(src.trim());
}

export function isDataMediaUrl(src: string): boolean {
  return /^data:(?:image|video|audio)\//i.test(src.trim());
}

export function isSvgSource(src: string, mimeType?: string): boolean {
  if (mimeType?.toLowerCase().includes("svg")) return true;
  if (/^data:image\/svg\+xml/i.test(src.trim())) return true;
  return getExtensionFromSource(src) === ".svg";
}

export function detectMediaKind(
  src: string,
  preferred: "image" | "video" | "audio" | "auto" = "auto",
): MediaKind {
  const trimmed = src.trim();
  if (/^data:video\//i.test(trimmed)) return "video";
  if (/^data:audio\//i.test(trimmed)) return "audio";
  if (/^data:image\//i.test(trimmed)) return "image";

  const ext = getExtensionFromSource(trimmed);
  if (VIDEO_EXTS.has(ext)) return "video";
  if (AUDIO_EXTS.has(ext)) return "audio";
  if (IMAGE_EXTS.has(ext)) return "image";

  if (preferred !== "auto") return preferred;
  return "image";
}

export function looksLikeMediaSource(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return false;
  if (isDataMediaUrl(trimmed) || isRemoteUrl(trimmed)) return true;
  const ext = getExtensionFromSource(trimmed);
  return IMAGE_EXTS.has(ext) || VIDEO_EXTS.has(ext) || AUDIO_EXTS.has(ext);
}

export function extractMediaSources(rawText: string, maxItems = 12): string[] {
  const rawLines = rawText
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const strippedPrefix = line.replace(/^(?:media|image|video|audio|file|url|saved)\s*:\s*/i, "").trim();
      if (
        (strippedPrefix.startsWith('"') && strippedPrefix.endsWith('"')) ||
        (strippedPrefix.startsWith("'") && strippedPrefix.endsWith("'"))
      ) {
        return strippedPrefix.slice(1, -1).trim();
      }
      return strippedPrefix;
    })
    .filter(Boolean);

  if (rawLines.length === 0) return [];
  const mediaLike = rawLines.filter(looksLikeMediaSource);
  const chosen = mediaLike.length > 0 ? mediaLike : rawLines.slice(-1);
  return Array.from(new Set(chosen)).slice(0, maxItems);
}

export function extractHttpsOrigin(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!/^https:\/\//i.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function normalizeResourceDomains(entries?: readonly string[]): string[] | undefined {
  if (!entries || entries.length === 0) return undefined;
  const valid: string[] = [];
  for (const raw of entries) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (/^https:\/\/(?:\*\.)?[a-zA-Z0-9.-]+(?::\d+)?(?:\/.*)?$/.test(trimmed)) {
      valid.push(trimmed);
    }
  }
  return valid.length > 0 ? Array.from(new Set(valid)) : undefined;
}

export function normalizeConnectDomains(entries?: readonly string[]): string[] | undefined {
  if (!entries || entries.length === 0) return undefined;
  const valid: string[] = [];
  for (const raw of entries) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (/^(?:https|wss):\/\/(?:\*\.)?[a-zA-Z0-9.-]+(?::\d+)?(?:\/.*)?$/.test(trimmed)) {
      valid.push(trimmed);
    }
  }
  return valid.length > 0 ? Array.from(new Set(valid)) : undefined;
}

export function getDisplayMediaName(src: string): string {
  const trimmed = src.trim();
  if (isDataMediaUrl(trimmed)) return "embedded-media";
  const withoutQuery = trimmed.split(/[?#]/)[0] ?? trimmed;
  const parts = withoutQuery.split(/[/\\]/).filter(Boolean);
  return parts[parts.length - 1] || trimmed;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function buildMediaPlayerHtml(opts: {
  kind: "video" | "audio" | "svg";
  src: string;
  poster?: string;
  muted?: boolean;
  loop?: boolean;
  autoplay?: boolean;
  bgColor: string;
  fgColor: string;
  maxHeight?: number;
}): string {
  const safeSrc = escapeHtmlAttr(opts.src);
  const safeBg = escapeHtmlAttr(opts.bgColor);
  const safeFg = escapeHtmlAttr(opts.fgColor);

  if (opts.kind === "svg") {
    const maxH = opts.maxHeight ?? 240;
    return `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;padding:0;background:${safeBg};color:${safeFg};width:100%;height:100%;overflow:hidden;display:flex;align-items:center;justify-content:center;}
img{display:block;max-width:100%;max-height:${maxH}px;object-fit:contain;}
</style></head><body><img src="${safeSrc}" alt="svg"/></body></html>`;
  }

  if (opts.kind === "audio") {
    const attrs = [
      "controls",
      'preload="metadata"',
      opts.loop ? "loop" : "",
      opts.muted ? "muted" : "",
      opts.autoplay ? "autoplay" : "",
    ]
      .filter(Boolean)
      .join(" ");
    return `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;padding:6px 8px;background:${safeBg};color:${safeFg};box-sizing:border-box;width:100%;overflow:hidden;}
audio{display:block;width:100%;height:42px;}
</style></head><body><audio ${attrs} src="${safeSrc}"></audio></body></html>`;
  }

  const maxH = opts.maxHeight ?? 240;
  const posterAttr = opts.poster ? `poster="${escapeHtmlAttr(opts.poster)}"` : "";
  const attrs = [
    "controls",
    "playsinline",
    'preload="metadata"',
    posterAttr,
    opts.loop ? "loop" : "",
    opts.muted ? "muted" : "",
    opts.autoplay ? "autoplay" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;padding:0;background:#000;color:${safeFg};width:100%;height:100%;overflow:hidden;display:flex;align-items:center;justify-content:center;}
video{display:block;width:100%;max-height:${maxH}px;object-fit:contain;background:#000;}
</style></head><body><video ${attrs} src="${safeSrc}"></video></body></html>`;
}
