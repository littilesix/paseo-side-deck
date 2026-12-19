import type { ScalarValue } from "./contracts";
import type { PanelPresetDef } from "./panel-parser";

function needsKeyQuoting(raw: string): boolean {
  if (!raw) return true;
  if (/^\s|\s$/.test(raw)) return true;
  if (/[:#"'\\\r\n\t]/.test(raw)) return true;
  if (/^[-?:,[\]{}&*!|>%@`]/.test(raw)) return true;
  return false;
}

function needsStringValueQuoting(raw: string): boolean {
  if (!raw) return true;
  if (/^\s|\s$/.test(raw)) return true;
  if (/["'\\\r\n\t#]/.test(raw)) return true;
  if (raw.includes(": ")) return true;
  if (/^[-?:,[\]{}&*!|>%@`]/.test(raw)) return true;
  const lower = raw.toLowerCase();
  if (lower === "true" || lower === "false" || lower === "null" || lower === "~") {
    return true;
  }
  if (/^-?\d+(?:\.\d+)?$/.test(raw)) {
    return true;
  }
  return false;
}

export function formatPresetKey(key: string): string {
  return needsKeyQuoting(key) ? JSON.stringify(key) : key;
}

export function formatPresetScalar(value: ScalarValue): string {
  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : "0";
  }
  return needsStringValueQuoting(value) ? JSON.stringify(value) : value;
}

export function serializePresetsBlock(
  presets: ReadonlyArray<PanelPresetDef>,
  fence = "```",
): string {
  if (presets.length === 0) return "";
  const lines: string[] = [`${fence}presets`];
  for (const preset of presets) {
    const cleanName = preset.name.trim();
    if (!cleanName) continue;
    lines.push(`${formatPresetKey(cleanName)}:`);
    const desc = preset.description?.trim();
    if (desc) {
      lines.push(`  desc: ${formatPresetScalar(desc)}`);
    }
    const entries = Object.entries(preset.values);
    if (entries.length > 0) {
      lines.push("  values:");
      for (const [k, v] of entries) {
        if (!k.trim()) continue;
        lines.push(`    ${formatPresetKey(k.trim())}: ${formatPresetScalar(v)}`);
      }
    }
  }
  lines.push(fence);
  return lines.join("\n");
}

interface PresetBlockRange {
  startLine: number;
  endLine: number; // inclusive
  fence: string;
}

function findTopLevelPresetBlocks(lines: string[]): PresetBlockRange[] {
  const ranges: PresetBlockRange[] = [];
  let i = 0;

  // Skip YAML frontmatter
  if (lines[0]?.trim() === "---") {
    for (let j = 1; j < lines.length; j += 1) {
      if (lines[j].trim() === "---") {
        i = j + 1;
        break;
      }
    }
  }

  while (i < lines.length) {
    const trimmed = lines[i].trim();
    const fenceMatch = /^(`{3,}|~{3,})(.*)$/.exec(trimmed);
    if (!fenceMatch) {
      i += 1;
      continue;
    }

    const fence = fenceMatch[1];
    const fenceChar = fence[0];
    const fenceLen = fence.length;
    const infoLower = fenceMatch[2].trim().toLowerCase();
    const startLine = i;
    i += 1;
    while (i < lines.length) {
      const closeTrim = lines[i].trim();
      if (closeTrim.length >= fenceLen && [...closeTrim].every((ch) => ch === fenceChar)) {
        break;
      }
      i += 1;
    }
    const endLine = i < lines.length ? i : lines.length - 1;
    if (i < lines.length) i += 1;

    if (infoLower === "presets" || infoLower === "panel-presets") {
      ranges.push({ startLine, endLine, fence });
    }
  }

  return ranges;
}

/**
 * Surgically updates, inserts, or removes the hidden ```` ```presets ```` block
 * inside a `.panel` source file while keeping frontmatter, Markdown body,
 * comments, and ```` ```actions ```` blocks byte-for-byte untouched.
 */
export function upsertPresetsInPanelSource(
  source: string,
  presets: ReadonlyArray<PanelPresetDef>,
): string {
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  const hadTrailingNewline = source.endsWith("\n");
  const normalized = source.replace(/\r\n/g, "\n");
  const rawLines = normalized.split("\n");
  if (hadTrailingNewline && rawLines.length > 0 && rawLines[rawLines.length - 1] === "") {
    rawLines.pop();
  }

  const blocks = findTopLevelPresetBlocks(rawLines);
  const validPresets = presets.filter((p) => p.name.trim().length > 0);

  if (validPresets.length === 0) {
    if (blocks.length === 0) {
      return source;
    }
    const nextLines = [...rawLines];
    // Remove from bottom to top so indices remain valid
    for (let b = blocks.length - 1; b >= 0; b -= 1) {
      const { startLine, endLine } = blocks[b];
      nextLines.splice(startLine, endLine - startLine + 1);
      // Collapse duplicate blank lines around removal site
      while (
        startLine > 0 &&
        startLine < nextLines.length &&
        nextLines[startLine - 1].trim() === "" &&
        nextLines[startLine].trim() === ""
      ) {
        nextLines.splice(startLine, 1);
      }
    }
    while (nextLines.length > 0 && nextLines[nextLines.length - 1].trim() === "") {
      nextLines.pop();
    }
    const body = nextLines.join(eol);
    return hadTrailingNewline || body.length > 0 ? `${body}${eol}` : body;
  }

  if (blocks.length > 0) {
    const primary = blocks[0];
    const serialized = serializePresetsBlock(validPresets, primary.fence).split("\n");
    const nextLines = [...rawLines];
    // Remove any secondary duplicate blocks first (bottom to top)
    for (let b = blocks.length - 1; b >= 1; b -= 1) {
      const { startLine, endLine } = blocks[b];
      nextLines.splice(startLine, endLine - startLine + 1);
    }
    nextLines.splice(
      primary.startLine,
      primary.endLine - primary.startLine + 1,
      ...serialized,
    );
    const body = nextLines.join(eol);
    return hadTrailingNewline ? `${body}${eol}` : body;
  }

  // No existing block: append cleanly after a single blank line
  const nextLines = [...rawLines];
  while (nextLines.length > 0 && nextLines[nextLines.length - 1].trim() === "") {
    nextLines.pop();
  }
  if (nextLines.length > 0) {
    nextLines.push("");
  }
  nextLines.push(...serializePresetsBlock(validPresets, "```").split("\n"));
  const body = nextLines.join(eol);
  return `${body}${eol}`;
}

export function upsertPresetList(
  existing: ReadonlyArray<PanelPresetDef>,
  input: {
    name: string;
    previousName?: string;
    description?: string;
    values: Record<string, ScalarValue>;
  },
): PanelPresetDef[] {
  const cleanName = input.name.trim();
  if (!cleanName) {
    throw new Error("Preset name cannot be empty");
  }
  const cleanDesc = input.description?.trim() || undefined;
  const cleanValues: Record<string, ScalarValue> = {};
  for (const [k, v] of Object.entries(input.values)) {
    const ck = k.trim();
    if (!ck) continue;
    cleanValues[ck] = v;
  }
  const entry: PanelPresetDef = {
    name: cleanName,
    ...(cleanDesc ? { description: cleanDesc } : {}),
    values: cleanValues,
  };

  const prevName = input.previousName?.trim();
  const next: PanelPresetDef[] = [];
  let inserted = false;

  for (const item of existing) {
    if (prevName && prevName !== cleanName) {
      if (item.name === prevName) {
        next.push(entry);
        inserted = true;
        continue;
      }
      if (item.name === cleanName) {
        // Overwrite any existing preset with the target renamed name
        continue;
      }
    } else if (item.name === cleanName) {
      next.push(entry);
      inserted = true;
      continue;
    }
    next.push(item);
  }

  if (!inserted) {
    next.push(entry);
  }
  return next;
}

export function deletePresetFromList(
  existing: ReadonlyArray<PanelPresetDef>,
  name: string,
): { presets: PanelPresetDef[]; removed: boolean } {
  const target = name.trim();
  const next = existing.filter((p) => p.name !== target);
  return {
    presets: next,
    removed: next.length !== existing.length,
  };
}

export function computePresetValues(
  currentState: Record<string, ScalarValue>,
  initialState: Record<string, ScalarValue>,
  mode: "changed" | "all",
  orderedKeys?: ReadonlyArray<string>,
): Record<string, ScalarValue> {
  const keys = orderedKeys && orderedKeys.length > 0
    ? orderedKeys
    : Array.from(new Set([...Object.keys(initialState), ...Object.keys(currentState)]));

  const result: Record<string, ScalarValue> = {};
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(currentState, key)) continue;
    const val = currentState[key];
    if (mode === "all") {
      result[key] = val;
    } else {
      const hasInit = Object.prototype.hasOwnProperty.call(initialState, key);
      if (!hasInit) {
        if (val !== "" && val !== false) {
          result[key] = val;
        }
      } else if (initialState[key] !== val) {
        result[key] = val;
      }
    }
  }
  return result;
}
