export type ButtonTone = "default" | "primary" | "success" | "warning" | "danger";

export type ActionStep =
  | {
      kind: "sh";
      command: string;
      cwd?: string;
      outputId?: string;
      saveAs?: string;
      pipeTo?: "timeline" | "insert" | "send" | "send-queue" | "toast";
      timeoutSec?: number;
      when?: string;
    }
  | {
      kind: "send";
      text: string;
      behavior: "queue" | "interrupt" | "default";
      when?: string;
    }
  | {
      kind: "insert";
      text: string;
      replace: boolean;
      when?: string;
    }
  | {
      kind: "agent";
      provider?: string;
      model?: string;
      mode?: string;
      thinking?: string;
      metadata?: Record<string, string | number | boolean | null>;
      newPrompt?: string;
      interrupt?: boolean;
      when?: string;
    }
  | {
      kind: "timeline";
      title: string;
      body: string;
      tone: "neutral" | "info" | "success" | "warning" | "danger";
      entryId?: string;
      when?: string;
    }
  | {
      kind: "open";
      target: "terminal" | "file" | "diff" | "url";
      arg?: string;
      when?: string;
    }
  | {
      kind: "set";
      assignments: Record<string, string>;
      when?: string;
    }
  | {
      kind: "refresh";
      targets?: string[];
      when?: string;
    }
  | {
      kind: "toast";
      message: string;
      variant?: "info" | "success" | "warning" | "error";
      when?: string;
    };

export interface ActionDef {
  id: string;
  confirm?: string;
  tone?: ButtonTone;
  steps: ActionStep[];
}

export interface ButtonDef {
  label: string;
  tone: ButtonTone;
  confirm?: string;
  actionRef?: string;
  inlineAction?: ActionStep;
}

export type ControlType =
  | "input"
  | "textarea"
  | "password"
  | "number"
  | "select"
  | "list"
  | "toggle"
  | "range"
  | "model"
  | "composer"
  | "session";

export interface ModelControlConfig {
  bindSession: boolean;
  providers?: string[];
  showThinking: boolean;
  showMode: boolean;
  showProfiles: boolean;
}

export type ComposerTargetMode = "session" | "new" | "sync" | "action";

export interface ComposerControlConfig {
  target: ComposerTargetMode;
  behavior: "queue" | "interrupt" | "default";
  showModel: boolean;
  showMode: boolean;
  showThinking: boolean;
  modelKey?: string;
  providers?: string[];
  clearOnSubmit: boolean;
  sendLabel?: string;
  minHeight?: number;
}

export type SessionGroupBy = "status" | "project" | "host" | "workspace" | "none";
export type SessionTitleMode = "title" | "workspace" | "model" | "path";
export type SessionShowFilter = "all" | "active" | "running" | "attention" | "idle";

export interface SessionControlConfig {
  groupBy: SessionGroupBy;
  titleMode: SessionTitleMode;
  show: SessionShowFilter;
  showClosed: boolean;
  hosts?: string[];
  projects?: string[];
  labels?: string[];
  showBackground: boolean;
  multi: boolean;
  inline: boolean;
  maxHeight?: number;
  openOnSelect: boolean;
}

export interface ControlOption {
  value: string;
  label: string;
}

export interface ControlDef {
  key: string;
  label: string;
  type: ControlType;
  placeholder?: string;
  defaultValue?: string | number | boolean;
  options?: ControlOption[];
  listCommand?: string;
  min?: number;
  max?: number;
  step?: number;
  onValue?: string;
  offValue?: string;
  modelConfig?: ModelControlConfig;
  composerConfig?: ComposerControlConfig;
  sessionConfig?: SessionControlConfig;
  when?: string;
  onChange?: ActionStep;
  onChangeActionRef?: string;
}

export interface MetricDef {
  label: string;
  value: string;
  tone?: string;
}

export interface DataSourceDef {
  key: string;
  command: string;
  intervalMs?: number;
  manual?: boolean;
  eager?: boolean;
  cwd?: string;
}

export type OutputViewMode =
  | "text"
  | "markdown"
  | "table"
  | "badge"
  | "html"
  | "image"
  | "video"
  | "audio"
  | "media";

export type CalloutKind =
  | "note"
  | "tip"
  | "info"
  | "warning"
  | "danger"
  | "caution"
  | "important";

export type PanelNode =
  | { type: "markdown"; content: string }
  | { type: "inline-rich"; line: string }
  | { type: "button-row"; buttons: ButtonDef[] }
  | { type: "controls"; controls: ControlDef[] }
  | { type: "metrics"; items: MetricDef[] }
  | {
      type: "conditional";
      branches: Array<{ condition: string | null; nodes: PanelNode[] }>;
    }
  | {
      type: "section";
      title: string;
      collapsed: boolean;
      variant: "section" | "card";
      nodes: PanelNode[];
    }
  | {
      type: "callout";
      kind: CalloutKind;
      title?: string;
      nodes: PanelNode[];
    }
  | {
      type: "output";
      id: string;
      title?: string;
      view: OutputViewMode;
      maxHeight?: number;
      from?: string;
      resourceDomains?: string[];
      connectDomains?: string[];
    }
  | {
      type: "media";
      kind: "image" | "video" | "audio" | "auto";
      src: string;
      title?: string;
      caption?: string;
      poster?: string;
      height?: number;
      fit: "contain" | "cover";
      loop?: boolean;
      muted?: boolean;
      autoplay?: boolean;
    }
  | {
      type: "html-frame";
      html?: string;
      src?: string;
      height?: number;
      autoHeight: boolean;
      resourceDomains?: string[];
      connectDomains?: string[];
      dataKeys?: string[];
    }
  | {
      type: "chat";
      agentExpr?: string;
      hostExpr?: string;
      title?: string;
      height?: number;
      composerControls: "all" | "none" | "hidden";
      placeholder?: string;
    };

export type PanelRuntimeScope = "workspace" | "session";

export interface PanelPresetDef {
  name: string;
  description?: string;
  values: Record<string, string | number | boolean>;
}

export interface ParsedPanel {
  meta: {
    title?: string;
    icon?: string;
    description?: string;
    refreshMs?: number;
    runtime?: PanelRuntimeScope;
  };
  initialState: Record<string, string | number | boolean>;
  dataSources: Record<string, DataSourceDef>;
  actions: Record<string, ActionDef>;
  presets: PanelPresetDef[];
  nodes: PanelNode[];
  diagnostics: string[];
}

function isManualIntervalValue(raw: string | undefined): boolean {
  if (!raw) return false;
  const trimmed = raw.trim().toLowerCase();
  return (
    trimmed === "manual" ||
    trimmed === "none" ||
    trimmed === "off" ||
    trimmed === "false" ||
    trimmed === "0"
  );
}

export function parseDurationMs(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed || trimmed === "manual" || trimmed === "none" || trimmed === "0") {
    return undefined;
  }
  const match = /^(\d+(?:\.\d+)?)\s*(ms|s|m|h)?$/.exec(trimmed);
  if (!match) return undefined;
  const num = Number(match[1]);
  const unit = match[2] ?? "s";
  if (!Number.isFinite(num) || num <= 0) return undefined;
  if (unit === "ms") return Math.max(1000, Math.round(num));
  if (unit === "s") return Math.max(1000, Math.round(num * 1000));
  if (unit === "m") return Math.round(num * 60_000);
  if (unit === "h") return Math.round(num * 3_600_000);
  return undefined;
}

function isSingleQuotedLiteral(trimmed: string): boolean {
  if (trimmed.length < 2) return false;
  const quote = trimmed[0];
  if ((quote !== '"' && quote !== "'") || trimmed[trimmed.length - 1] !== quote) {
    return false;
  }
  for (let i = 1; i < trimmed.length - 1; i += 1) {
    const ch = trimmed[i];
    if (quote === '"' && ch === "\\" && i + 1 < trimmed.length - 1) {
      i += 1;
      continue;
    }
    if (ch === quote) {
      return false;
    }
  }
  return true;
}

function isYamlBlockScalar(val: string): boolean {
  return val === "|" || val === "|-" || val === "|+" || val === ">" || val === ">-" || val === ">+";
}

function stripQuotes(raw: string): string {
  const trimmed = raw.trim();
  if (isSingleQuotedLiteral(trimmed)) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function parseScalar(raw: string): string | number | boolean {
  const trimmed = raw.trim();
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (isSingleQuotedLiteral(trimmed)) {
    return trimmed.slice(1, -1);
  }
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
    const n = Number(trimmed);
    if (Number.isFinite(n)) return n;
  }
  return trimmed;
}

function parseInlineObject(raw: string): Record<string, string> {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) return {};
  const inner = trimmed.slice(1, -1).trim();
  if (!inner) return {};

  const result: Record<string, string> = {};
  let current = "";
  let quote: string | null = null;
  const parts: string[] = [];

  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (quote) {
      if (ch === "\\" && i + 1 < inner.length) {
        current += ch + inner[i + 1];
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      current += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
    } else if (ch === ",") {
      parts.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim()) parts.push(current);

  for (const part of parts) {
    const colonIdx = part.indexOf(":");
    if (colonIdx === -1) continue;
    const key = stripQuotes(part.slice(0, colonIdx));
    const val = stripQuotes(part.slice(colonIdx + 1));
    if (key) result[key] = val;
  }
  return result;
}

function parseFrontmatter(
  lines: string[],
  meta: ParsedPanel["meta"],
  initialState: ParsedPanel["initialState"],
  dataSources: ParsedPanel["dataSources"],
) {
  let section: "" | "state" | "data" = "";
  let currentDataKey = "";
  let dataMultilineKey: string | null = null;
  let dataMultilineMinIndent = 0;
  let dataMultilineContentIndent: number | null = null;
  let dataMultilineLines: string[] = [];

  const flushDataMultiline = () => {
    if (dataMultilineKey && dataSources[dataMultilineKey]) {
      dataSources[dataMultilineKey].command = dataMultilineLines.join("\n").trimEnd();
    }
    dataMultilineKey = null;
    dataMultilineContentIndent = null;
    dataMultilineLines = [];
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    const indent = rawLine.length - rawLine.trimStart().length;

    if (dataMultilineKey) {
      if (!trimmed) {
        dataMultilineLines.push("");
        continue;
      }
      if (dataMultilineContentIndent === null) {
        if (indent >= dataMultilineMinIndent) {
          dataMultilineContentIndent = indent;
          dataMultilineLines.push(rawLine.slice(dataMultilineContentIndent));
          continue;
        }
        flushDataMultiline();
      } else if (indent >= dataMultilineContentIndent) {
        dataMultilineLines.push(rawLine.slice(dataMultilineContentIndent));
        continue;
      } else {
        flushDataMultiline();
      }
    }

    if (!trimmed || trimmed.startsWith("#")) continue;

    if (indent === 0) {
      section = "";
      currentDataKey = "";
      const colonIdx = trimmed.indexOf(":");
      if (colonIdx === -1) continue;
      const key = trimmed.slice(0, colonIdx).trim();
      const val = trimmed.slice(colonIdx + 1).trim();

      if (key === "state" && !val) {
        section = "state";
      } else if (key === "data" && !val) {
        section = "data";
      } else if (key === "title") {
        meta.title = stripQuotes(val);
      } else if (key === "icon") {
        meta.icon = stripQuotes(val);
      } else if (key === "description") {
        meta.description = stripQuotes(val);
      } else if (key === "refresh" || key === "interval") {
        meta.refreshMs = parseDurationMs(stripQuotes(val));
      } else if (key === "runtime" || key === "scope") {
        const mode = stripQuotes(val).toLowerCase();
        if (mode === "session" || mode === "agent") {
          meta.runtime = "session";
        } else if (mode === "workspace" || mode === "shared") {
          meta.runtime = "workspace";
        }
      }
      continue;
    }

    if (section === "state" && indent >= 2) {
      const colonIdx = trimmed.indexOf(":");
      if (colonIdx === -1) continue;
      const key = stripQuotes(trimmed.slice(0, colonIdx));
      const val = trimmed.slice(colonIdx + 1).trim();
      if (key) initialState[key] = parseScalar(val);
      continue;
    }

    if (section === "data") {
      if (indent === 2 || (indent >= 2 && !currentDataKey)) {
        const colonIdx = trimmed.indexOf(":");
        if (colonIdx === -1) continue;
        const key = stripQuotes(trimmed.slice(0, colonIdx));
        const val = trimmed.slice(colonIdx + 1).trim();
        currentDataKey = key;
        if (!val) {
          dataSources[key] = { key, command: "", intervalMs: meta.refreshMs };
        } else if (isYamlBlockScalar(val)) {
          dataSources[key] = { key, command: "", intervalMs: meta.refreshMs };
          dataMultilineKey = key;
          dataMultilineMinIndent = indent + 1;
          dataMultilineContentIndent = null;
          dataMultilineLines = [];
        } else if (val.startsWith("{") && val.endsWith("}")) {
          const obj = parseInlineObject(val);
          const hasExplicitInterval =
            Object.prototype.hasOwnProperty.call(obj, "interval") ||
            Object.prototype.hasOwnProperty.call(obj, "refresh");
          const rawInterval = obj.interval ?? obj.refresh;
          const isManual = hasExplicitInterval && isManualIntervalValue(rawInterval);
          const eager = parseBoolFlag(obj.eager ?? obj.background, false);
          dataSources[key] = {
            key,
            command: obj.sh ?? obj.cmd ?? obj.command ?? "",
            intervalMs: hasExplicitInterval
              ? parseDurationMs(rawInterval)
              : meta.refreshMs,
            ...(isManual ? { manual: true } : {}),
            ...(eager ? { eager: true } : {}),
            cwd: obj.cwd,
          };
          currentDataKey = "";
        } else {
          dataSources[key] = {
            key,
            command: stripQuotes(val),
            intervalMs: meta.refreshMs,
          };
          currentDataKey = "";
        }
      } else if (indent >= 4 && currentDataKey && dataSources[currentDataKey]) {
        const colonIdx = trimmed.indexOf(":");
        if (colonIdx === -1) continue;
        const subKey = trimmed.slice(0, colonIdx).trim();
        const rawSubVal = trimmed.slice(colonIdx + 1).trim();
        if (
          (subKey === "sh" || subKey === "cmd" || subKey === "command") &&
          isYamlBlockScalar(rawSubVal)
        ) {
          dataMultilineKey = currentDataKey;
          dataMultilineMinIndent = indent + 1;
          dataMultilineContentIndent = null;
          dataMultilineLines = [];
          continue;
        }
        const subVal = stripQuotes(rawSubVal);
        if (subKey === "sh" || subKey === "cmd" || subKey === "command") {
          dataSources[currentDataKey].command = subVal;
        } else if (subKey === "interval" || subKey === "refresh") {
          dataSources[currentDataKey].intervalMs = parseDurationMs(subVal);
          if (isManualIntervalValue(subVal)) {
            dataSources[currentDataKey].manual = true;
          } else {
            dataSources[currentDataKey].manual = false;
          }
        } else if (subKey === "eager" || subKey === "background") {
          dataSources[currentDataKey].eager = parseBoolFlag(subVal, false);
        } else if (subKey === "cwd") {
          dataSources[currentDataKey].cwd = subVal;
        }
      }
    }
  }

  flushDataMultiline();
}

export function parseInlineActionSpec(raw: string): ActionStep | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // send(queue): ... | send(interrupt): ... | send: ...
  const sendMatch = /^send(?:\((queue|interrupt|default)\))?\s*:\s*([\s\S]*)$/i.exec(trimmed);
  if (sendMatch) {
    const behavior = (sendMatch[1]?.toLowerCase() as "queue" | "interrupt" | "default") ?? "queue";
    return {
      kind: "send",
      behavior,
      text: sendMatch[2].trim(),
    };
  }

  // insert: ... | draft: ...
  const insertMatch = /^(insert|draft)\s*:\s*([\s\S]*)$/i.exec(trimmed);
  if (insertMatch) {
    return {
      kind: "insert",
      replace: insertMatch[1].toLowerCase() === "draft",
      text: insertMatch[2].trim(),
    };
  }

  // sh: command [-> #out | state.x | timeline | insert | send | toast]
  const shMatch = /^(?:sh|run|cmd)\s*:\s*([\s\S]*)$/i.exec(trimmed);
  if (shMatch) {
    let body = shMatch[1].trim();
    let outputId: string | undefined;
    let saveAs: string | undefined;
    let pipeTo: "timeline" | "insert" | "send" | "send-queue" | "toast" | undefined;

    const arrowIdx = body.lastIndexOf("->");
    if (arrowIdx !== -1) {
      const target = body.slice(arrowIdx + 2).trim();
      if (target.startsWith("#")) {
        outputId = target.slice(1).trim();
        body = body.slice(0, arrowIdx).trim();
      } else if (target.startsWith("state.")) {
        saveAs = target.slice("state.".length).trim();
        body = body.slice(0, arrowIdx).trim();
      } else if (target === "timeline") {
        pipeTo = "timeline";
        body = body.slice(0, arrowIdx).trim();
      } else if (target === "insert" || target === "draft") {
        pipeTo = "insert";
        body = body.slice(0, arrowIdx).trim();
      } else if (target === "send" || target === "send(queue)") {
        pipeTo = target === "send(queue)" ? "send-queue" : "send";
        body = body.slice(0, arrowIdx).trim();
      } else if (target === "toast") {
        pipeTo = "toast";
        body = body.slice(0, arrowIdx).trim();
      }
    }

    return {
      kind: "sh",
      command: body,
      outputId,
      saveAs,
      pipeTo,
    };
  }

  // agent: provider=..., model=..., thinking=high, mode=plan | agent: new <prompt> | agent: interrupt
  const agentMatch = /^agent\s*:\s*([\s\S]*)$/i.exec(trimmed);
  if (agentMatch) {
    const body = agentMatch[1].trim();
    if (/^interrupt$/i.test(body)) {
      return { kind: "agent", interrupt: true };
    }
    const newMatch = /^new\s+([\s\S]+)$/i.exec(body);
    if (newMatch) {
      return { kind: "agent", newPrompt: newMatch[1].trim() };
    }
    const step: Extract<ActionStep, { kind: "agent" }> = { kind: "agent" };
    const metadata: Record<string, string | number | boolean | null> = {};
    for (const part of splitTopLevel(body, ",")) {
      const pTrim = part.trim();
      if (!pTrim) continue;
      const inlineNew = /^new\s+([\s\S]+)$/i.exec(pTrim);
      if (inlineNew) {
        step.newPrompt = inlineNew[1].trim();
        continue;
      }
      const eqIdx = pTrim.indexOf("=");
      if (eqIdx === -1) continue;
      const k = pTrim.slice(0, eqIdx).trim();
      const v = stripQuotes(pTrim.slice(eqIdx + 1));
      if (k === "provider") step.provider = v;
      else if (k === "model") step.model = v;
      else if (k === "mode") step.mode = v;
      else if (k === "thinking") step.thinking = v;
      else if (k === "new" || k === "newAgent" || k === "prompt") step.newPrompt = v;
      else if (k.startsWith("meta.") || k.startsWith("metadata.")) {
        const metaKey = k.replace(/^(?:meta|metadata)\./, "");
        metadata[metaKey] = v === "null" ? null : parseScalar(v);
      }
    }
    if (Object.keys(metadata).length > 0) step.metadata = metadata;
    return step;
  }

  // timeline: body [| tone] [| title]
  const timelineMatch = /^timeline\s*:\s*([\s\S]*)$/i.exec(trimmed);
  if (timelineMatch) {
    const parts = splitTopLevel(timelineMatch[1].trim(), "|").map((p) => p.trim());
    let body = parts[0] ?? "";
    let tone: "neutral" | "info" | "success" | "warning" | "danger" = "info";
    let title = "SideDeck";
    if (parts[1] && isValidTimelineTone(parts[1])) {
      tone = parts[1];
      if (parts[2]) title = parts[2];
    } else if (parts[1]) {
      title = parts[0] ?? "SideDeck";
      body = parts[1];
      if (parts[2] && isValidTimelineTone(parts[2])) tone = parts[2];
    }
    return { kind: "timeline", title, body, tone };
  }

  // open: terminal [cmd] | file <path> | diff | url <href>
  const openMatch = /^open\s*:\s*([\s\S]*)$/i.exec(trimmed);
  if (openMatch) {
    const body = openMatch[1].trim();
    const spaceIdx = body.search(/\s/);
    const sub = (spaceIdx === -1 ? body : body.slice(0, spaceIdx)).toLowerCase();
    const arg = spaceIdx === -1 ? undefined : body.slice(spaceIdx + 1).trim();
    if (sub === "terminal" || sub === "file" || sub === "diff" || sub === "url") {
      return { kind: "open", target: sub, arg };
    }
    if (body.startsWith("http://") || body.startsWith("https://")) {
      return { kind: "open", target: "url", arg: body };
    }
    return { kind: "open", target: "file", arg: body };
  }

  // set: a=1, b=foo
  const setMatch = /^set\s*:\s*([\s\S]*)$/i.exec(trimmed);
  if (setMatch) {
    const assignments: Record<string, string> = {};
    for (const part of splitTopLevel(setMatch[1].trim(), ",")) {
      const eqIdx = part.indexOf("=");
      if (eqIdx === -1) continue;
      const key = stripQuotes(part.slice(0, eqIdx));
      const val = stripQuotes(part.slice(eqIdx + 1));
      if (key) assignments[key] = val;
    }
    return { kind: "set", assignments };
  }

  // refresh: [key1, key2]
  const refreshMatch = /^refresh\s*:\s*([\s\S]*)$/i.exec(trimmed);
  if (refreshMatch) {
    const rawTargets = refreshMatch[1]
      .split(",")
      .map((s) => stripQuotes(s))
      .filter(Boolean);
    return { kind: "refresh", targets: rawTargets.length > 0 ? rawTargets : undefined };
  }

  // toast: message [| variant]
  const toastMatch = /^toast\s*:\s*([\s\S]*)$/i.exec(trimmed);
  if (toastMatch) {
    const parts = splitTopLevel(toastMatch[1].trim(), "|").map((p) => p.trim());
    const variant = parts[1];
    return {
      kind: "toast",
      message: parts[0] ?? "",
      variant:
        variant === "success" || variant === "warning" || variant === "error" || variant === "info"
          ? variant
          : "info",
    };
  }

  return null;
}

function isValidTimelineTone(
  val: string,
): val is "neutral" | "info" | "success" | "warning" | "danger" {
  return (
    val === "neutral" ||
    val === "info" ||
    val === "success" ||
    val === "warning" ||
    val === "danger"
  );
}

function splitTopLevel(input: string, sep: string): string[] {
  const parts: string[] = [];
  let current = "";
  let quote: string | null = null;
  let depth = 0;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (quote) {
      if (ch === "\\" && i + 1 < input.length) {
        current += ch + input[i + 1];
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      current += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
    } else if (ch === "(" || ch === "[" || ch === "{") {
      depth += 1;
      current += ch;
    } else if (ch === ")" || ch === "]" || ch === "}") {
      depth = Math.max(0, depth - 1);
      current += ch;
    } else if (depth === 0 && ch === sep) {
      parts.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  parts.push(current);
  return parts;
}

function parseButtonModifiers(rawMod: string): { tone: ButtonTone; confirm?: string } {
  let tone: ButtonTone = "default";
  let confirm: string | undefined;
  for (const rawPart of splitTopLevel(rawMod, ",")) {
    const part = rawPart.trim();
    if (!part) continue;
    const eqIdx = part.indexOf("=");
    if (eqIdx !== -1) {
      const k = part.slice(0, eqIdx).trim().toLowerCase();
      const v = stripQuotes(part.slice(eqIdx + 1));
      if (k === "tone" && isButtonTone(v)) tone = v;
      else if (k === "confirm") confirm = v || "确认执行此操作？";
    } else {
      const lower = part.toLowerCase();
      if (isButtonTone(lower)) tone = lower;
      else if (lower === "confirm") confirm = "确认执行此操作？";
    }
  }
  return { tone, confirm };
}

function isButtonTone(v: string): v is ButtonTone {
  return (
    v === "default" ||
    v === "primary" ||
    v === "success" ||
    v === "warning" ||
    v === "danger"
  );
}

/**
 * Try to parse a line made exclusively of one or more action buttons:
 *   [Label](sh: ...) [Label2][ref]{primary, confirm}
 * Returns null if the line contains regular markdown text outside buttons.
 */
function tryParseButtonRow(line: string, mdLinkRefs?: Set<string>): ButtonDef[] | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith("[")) return null;

  const buttons: ButtonDef[] = [];
  let i = 0;
  const len = trimmed.length;

  while (i < len) {
    while (i < len && (trimmed[i] === " " || trimmed[i] === "\t" || trimmed[i] === "|")) {
      i += 1;
    }
    if (i >= len) break;
    if (trimmed[i] !== "[") return null;

    // Parse [label]
    const closeBracket = findMatching(trimmed, i, "[", "]");
    if (closeBracket === -1) return null;
    const label = trimmed.slice(i + 1, closeBracket).trim();
    i = closeBracket + 1;

    if (i >= len) return null;

    let actionRef: string | undefined;
    let inlineAction: ActionStep | undefined;

    if (trimmed[i] === "(") {
      const closeParen = findMatching(trimmed, i, "(", ")");
      if (closeParen === -1) return null;
      const target = trimmed.slice(i + 1, closeParen).trim();
      i = closeParen + 1;
      const parsed = parseInlineActionSpec(target);
      if (!parsed) return null; // Regular markdown link like [docs](https://...), leave to Markdown!
      inlineAction = parsed;
    } else if (trimmed[i] === "[") {
      const closeRef = findMatching(trimmed, i, "[", "]");
      if (closeRef === -1) return null;
      actionRef = trimmed.slice(i + 1, closeRef).trim();
      if (!actionRef) return null;
      i = closeRef + 1;
    } else {
      return null;
    }

    // Optional {modifiers}
    let tone: ButtonTone = "default";
    let confirm: string | undefined;
    let hasModifiers = false;
    if (i < len && trimmed[i] === "{") {
      const closeBrace = findMatching(trimmed, i, "{", "}");
      if (closeBrace !== -1) {
        const mod = parseButtonModifiers(trimmed.slice(i + 1, closeBrace));
        tone = mod.tone;
        confirm = mod.confirm;
        hasModifiers = true;
        i = closeBrace + 1;
      }
    }

    // Preserve standard Markdown reference links `[text][ref]` when `[ref]: url` is defined
    if (actionRef && !hasModifiers && mdLinkRefs?.has(actionRef.toLowerCase())) {
      return null;
    }

    buttons.push({ label, tone, confirm, actionRef, inlineAction });
  }

  return buttons.length > 0 ? buttons : null;
}

function findMatching(str: string, startIdx: number, open: string, close: string): number {
  let depth = 0;
  let quote: string | null = null;
  for (let i = startIdx; i < str.length; i += 1) {
    const ch = str[i];
    if (quote) {
      if (ch === "\\" && i + 1 < str.length) {
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === open) depth += 1;
    else if (ch === close) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function parseBoolFlag(raw: string | undefined, fallback: boolean): boolean {
  if (raw === undefined) return fallback;
  const lower = stripQuotes(raw).trim().toLowerCase();
  if (lower === "true" || lower === "1" || lower === "yes" || lower === "on") return true;
  if (lower === "false" || lower === "0" || lower === "no" || lower === "off") return false;
  return fallback;
}

function parseProviderFilterList(raw?: string): string[] | undefined {
  if (!raw) return undefined;
  const items = stripQuotes(raw)
    .split(/[|,;\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return items.length > 0 ? Array.from(new Set(items)) : undefined;
}

function parseModelControlArgs(argsStr: string): {
  modelConfig: ModelControlConfig;
  placeholder?: string;
} {
  let bindSession = false;
  let providers: string[] | undefined;
  let showThinking = true;
  let explicitShowMode: boolean | undefined;
  let showProfiles = true;
  let placeholder: string | undefined;

  for (const rawPart of splitTopLevel(argsStr, ",")) {
    const part = rawPart.trim();
    if (!part) continue;
    const eqIdx = part.indexOf("=");
    if (eqIdx === -1) {
      const lower = stripQuotes(part).toLowerCase();
      if (lower === "session" || lower === "bind=session") {
        bindSession = true;
      } else if (lower === "mode" || lower === "modes") {
        explicitShowMode = true;
      } else if (lower === "no-thinking") {
        showThinking = false;
      } else if (lower === "no-profiles") {
        showProfiles = false;
      } else if (!placeholder) {
        placeholder = stripQuotes(part);
      }
      continue;
    }
    const k = part.slice(0, eqIdx).trim().toLowerCase();
    const v = stripQuotes(part.slice(eqIdx + 1));
    if (k === "bind") {
      bindSession = v.toLowerCase() === "session" || v.toLowerCase() === "agent";
    } else if (k === "providers" || k === "provider") {
      providers = parseProviderFilterList(v);
    } else if (k === "thinking" || k === "effort") {
      showThinking = parseBoolFlag(v, true);
    } else if (k === "mode" || k === "modes") {
      explicitShowMode = parseBoolFlag(v, false);
    } else if (k === "profiles" || k === "profile") {
      showProfiles = parseBoolFlag(v, true);
    } else if (k === "placeholder") {
      placeholder = v;
    }
  }

  return {
    modelConfig: {
      bindSession,
      providers,
      showThinking,
      showMode: explicitShowMode ?? bindSession,
      showProfiles,
    },
    placeholder,
  };
}

function parseComposerControlArgs(
  argsStr: string,
  hasCustomAction: boolean,
): {
  composerConfig: ComposerControlConfig;
  placeholder?: string;
} {
  let explicitTarget: ComposerTargetMode | undefined;
  let behavior: "queue" | "interrupt" | "default" = "queue";
  let explicitShowModel: boolean | undefined;
  let explicitShowThinking: boolean | undefined;
  let showMode = false;
  let modelKey: string | undefined;
  let providers: string[] | undefined;
  let explicitClear: boolean | undefined;
  let sendLabel: string | undefined;
  let minHeight: number | undefined;
  let placeholder: string | undefined;

  for (const rawPart of splitTopLevel(argsStr, ",")) {
    const part = rawPart.trim();
    if (!part) continue;
    const eqIdx = part.indexOf("=");
    if (eqIdx === -1) {
      const cleaned = stripQuotes(part);
      const lower = cleaned.toLowerCase();
      if (lower === "session" || lower === "new" || lower === "sync" || lower === "action") {
        explicitTarget = lower;
      } else if (lower === "queue" || lower === "interrupt") {
        behavior = lower;
      } else if (!placeholder) {
        placeholder = cleaned;
      }
      continue;
    }
    const k = part.slice(0, eqIdx).trim().toLowerCase();
    const v = stripQuotes(part.slice(eqIdx + 1));
    const vLower = v.toLowerCase();
    if (k === "target" || k === "bind") {
      if (vLower === "session" || vLower === "agent") explicitTarget = "session";
      else if (vLower === "new" || vLower === "new-agent" || vLower === "spawn") explicitTarget = "new";
      else if (vLower === "sync" || vLower === "composer") explicitTarget = "sync";
      else if (vLower === "action" || vLower === "custom") explicitTarget = "action";
    } else if (k === "behavior") {
      if (vLower === "queue" || vLower === "interrupt" || vLower === "default") {
        behavior = vLower;
      }
    } else if (k === "model" || k === "models") {
      explicitShowModel = parseBoolFlag(v, true);
    } else if (k === "thinking" || k === "effort") {
      explicitShowThinking = parseBoolFlag(v, true);
    } else if (k === "mode" || k === "modes") {
      showMode = parseBoolFlag(v, false);
    } else if (k === "modelkey" || k === "model_key") {
      modelKey = v.replace(/^state\./, "").trim() || undefined;
    } else if (k === "providers" || k === "provider") {
      providers = parseProviderFilterList(v);
    } else if (k === "clear" || k === "clearonsubmit") {
      explicitClear = parseBoolFlag(v, true);
    } else if (k === "sendlabel" || k === "submitlabel" || k === "button" || k === "send") {
      sendLabel = v || undefined;
    } else if (k === "placeholder") {
      placeholder = v;
    } else if (k === "height") {
      const n = Number(v);
      if (Number.isFinite(n) && n >= 40) minHeight = Math.round(n);
    } else if (k === "rows") {
      const n = Number(v);
      if (Number.isFinite(n) && n >= 1) minHeight = Math.max(44, Math.round(n * 22 + 16));
    }
  }

  const target: ComposerTargetMode = explicitTarget ?? (hasCustomAction ? "action" : "session");
  const showModel = explicitShowModel ?? (target === "session" || target === "new");
  const showThinking = explicitShowThinking ?? showModel;
  const clearOnSubmit = explicitClear ?? target !== "sync";

  return {
    composerConfig: {
      target,
      behavior,
      showModel,
      showMode,
      showThinking,
      modelKey,
      providers,
      clearOnSubmit,
      sendLabel,
      minHeight,
    },
    placeholder,
  };
}

function normalizeSessionGroupBy(raw?: string): SessionGroupBy {
  const v = stripQuotes(raw ?? "").trim().toLowerCase();
  if (v === "project" || v === "projects") return "project";
  if (v === "host" || v === "hosts" || v === "server") return "host";
  if (v === "workspace" || v === "workspaces" || v === "ws") return "workspace";
  if (v === "none" || v === "flat" || v === "off") return "none";
  return "status";
}

function normalizeSessionTitleMode(raw?: string): SessionTitleMode {
  const v = stripQuotes(raw ?? "").trim().toLowerCase();
  if (v === "workspace" || v === "ws" || v === "branch") return "workspace";
  if (v === "model" || v === "provider") return "model";
  if (v === "path" || v === "cwd" || v === "dir") return "path";
  return "title";
}

function normalizeSessionShowFilter(raw?: string): SessionShowFilter {
  const v = stripQuotes(raw ?? "").trim().toLowerCase();
  if (v === "active" || v === "live") return "active";
  if (v === "running" || v === "busy") return "running";
  if (v === "attention" || v === "needs_input" || v === "pending" || v === "error") {
    return "attention";
  }
  if (v === "idle" || v === "done" || v === "ready") return "idle";
  return "all";
}

function parseSessionFilterValues(raw?: string): string[] | undefined {
  if (!raw) return undefined;
  const cleaned = stripQuotes(raw).trim();
  if (!cleaned || cleaned.toLowerCase() === "all") return undefined;
  const items = cleaned
    .split(/[|,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return items.length > 0 ? Array.from(new Set(items)) : undefined;
}

function parseSessionControlArgs(argsStr: string): {
  sessionConfig: SessionControlConfig;
  placeholder?: string;
} {
  let groupBy: SessionGroupBy = "status";
  let titleMode: SessionTitleMode = "title";
  let show: SessionShowFilter = "all";
  let showClosed = false;
  let hosts: string[] | undefined;
  let projects: string[] | undefined;
  let labels: string[] | undefined;
  let showBackground = false;
  let multi = false;
  let inline = false;
  let maxHeight: number | undefined;
  let openOnSelect = false;
  let placeholder: string | undefined;

  for (const rawPart of splitTopLevel(argsStr, ",")) {
    const part = rawPart.trim();
    if (!part) continue;
    const eqIdx = part.indexOf("=");
    if (eqIdx === -1) {
      const cleaned = stripQuotes(part);
      const lower = cleaned.toLowerCase();
      if (lower === "multi" || lower === "multiple") {
        multi = true;
      } else if (lower === "inline" || lower === "list") {
        inline = true;
      } else if (lower === "background" || lower === "bg") {
        showBackground = true;
      } else if (lower === "closed") {
        showClosed = true;
      } else if (lower === "open") {
        openOnSelect = true;
      } else if (!placeholder) {
        placeholder = cleaned;
      }
      continue;
    }

    const k = part.slice(0, eqIdx).trim().toLowerCase();
    const v = stripQuotes(part.slice(eqIdx + 1));
    if (k === "group" || k === "groupby" || k === "group_by") {
      groupBy = normalizeSessionGroupBy(v);
    } else if (k === "title" || k === "titlemode" || k === "title_mode" || k === "display") {
      titleMode = normalizeSessionTitleMode(v);
    } else if (k === "show" || k === "status" || k === "filter") {
      show = normalizeSessionShowFilter(v);
    } else if (k === "closed" || k === "showclosed" || k === "includeclosed") {
      showClosed = parseBoolFlag(v, false);
    } else if (k === "host" || k === "hosts") {
      hosts = parseSessionFilterValues(v);
    } else if (k === "project" || k === "projects") {
      projects = parseSessionFilterValues(v);
    } else if (k === "label" || k === "labels" || k === "tag" || k === "tags") {
      labels = parseSessionFilterValues(v);
    } else if (k === "background" || k === "showbackground" || k === "bg") {
      showBackground = parseBoolFlag(v, false);
    } else if (k === "multi" || k === "multiple") {
      multi = parseBoolFlag(v, false);
    } else if (k === "inline") {
      inline = parseBoolFlag(v, false);
    } else if (k === "view") {
      inline = v.toLowerCase() === "list" || v.toLowerCase() === "inline";
    } else if (k === "height" || k === "maxheight") {
      const n = Number(v);
      if (Number.isFinite(n) && n >= 120) maxHeight = Math.round(n);
    } else if (k === "open" || k === "openonselect" || k === "focus") {
      openOnSelect = parseBoolFlag(v, false);
    } else if (k === "placeholder") {
      placeholder = v;
    }
  }

  return {
    sessionConfig: {
      groupBy,
      titleMode,
      show,
      showClosed,
      hosts,
      projects,
      labels,
      showBackground,
      multi,
      inline,
      maxHeight,
      openOnSelect,
    },
    placeholder,
  };
}

function parseControlLine(rawLine: string, diagnostics: string[]): ControlDef | null {
  let line = rawLine.trim();
  if (!line || line.startsWith("#")) return null;
  if (line.startsWith("- ") || line.startsWith("* ")) {
    line = line.slice(2).trim();
  }

  // Extract optional onChange/onSubmit trailing `-> action` or `-> [actionId]`
  let onChange: ActionStep | undefined;
  let onChangeActionRef: string | undefined;
  const arrowIdx = findTopLevelToken(line, "->");
  if (arrowIdx !== -1) {
    const actionStr = line.slice(arrowIdx + 2).trim();
    const refMatch = /^\[([^\]]+)\]$/.exec(actionStr);
    if (refMatch && refMatch[1].trim()) {
      onChangeActionRef = refMatch[1].trim();
      line = line.slice(0, arrowIdx).trim();
    } else {
      const parsedAction = parseInlineActionSpec(actionStr);
      if (parsedAction) {
        onChange = parsedAction;
        line = line.slice(0, arrowIdx).trim();
      }
    }
  }

  // Extract optional `when(...)` or `show(...)`
  let when: string | undefined;
  const whenMatch = /\b(?:when|show)\s*\(/.exec(line);
  if (whenMatch) {
    const openIdx = line.indexOf("(", whenMatch.index);
    const closeIdx = findMatching(line, openIdx, "(", ")");
    if (closeIdx !== -1) {
      when = line.slice(openIdx + 1, closeIdx).trim();
      line = (line.slice(0, whenMatch.index) + line.slice(closeIdx + 1)).trim();
    }
  }

  // Parse `key ["Label"]: spec [= default]`
  const colonIdx = line.indexOf(":");
  if (colonIdx === -1) {
    diagnostics.push(`Invalid control line (missing ':'): ${rawLine}`);
    return null;
  }

  const left = line.slice(0, colonIdx).trim();
  const right = line.slice(colonIdx + 1).trim();

  let key = left;
  let label = left;
  const labelMatch = /^([^\s"']+)\s+["']([^"']+)["']$/.exec(left);
  if (labelMatch) {
    key = labelMatch[1];
    label = labelMatch[2];
  }

  // Parse `type[(args)] [= default]`
  const typeMatch = /^([a-zA-Z_-]+)\s*(?:\(([\s\S]*)\))?/.exec(right);
  if (!typeMatch) {
    diagnostics.push(`Invalid control spec for "${key}": ${right}`);
    return null;
  }

  const rawType = typeMatch[1].toLowerCase();
  let argsStr = "";
  let rest = "";

  const openParenIdx = right.indexOf("(");
  if (openParenIdx !== -1 && openParenIdx <= typeMatch[1].length + 2) {
    const closeParenIdx = findMatching(right, openParenIdx, "(", ")");
    if (closeParenIdx !== -1) {
      argsStr = right.slice(openParenIdx + 1, closeParenIdx).trim();
      rest = right.slice(closeParenIdx + 1).trim();
    } else {
      argsStr = right.slice(openParenIdx + 1).trim();
      rest = "";
    }
  } else {
    rest = right.slice(typeMatch[1].length).trim();
  }

  let defaultRaw: string | undefined;
  if (rest.startsWith("=")) {
    defaultRaw = rest.slice(1).trim();
  }

  const control: ControlDef = {
    key,
    label,
    type: normalizeControlType(rawType),
    when,
    onChange,
    onChangeActionRef,
  };

  if (control.type === "input" || control.type === "textarea" || control.type === "password") {
    if (argsStr) control.placeholder = stripQuotes(argsStr);
    if (defaultRaw !== undefined) control.defaultValue = stripQuotes(defaultRaw);
  } else if (control.type === "number") {
    const rangeMatch = /^(-?\d+(?:\.\d+)?)\s*\.\.\s*(-?\d+(?:\.\d+)?)(?:\s*,\s*step\s*=\s*(\d+(?:\.\d+)?))?$/.exec(
      argsStr,
    );
    if (rangeMatch) {
      control.min = Number(rangeMatch[1]);
      control.max = Number(rangeMatch[2]);
      if (rangeMatch[3]) control.step = Number(rangeMatch[3]);
    } else if (argsStr) {
      control.placeholder = stripQuotes(argsStr);
    }
    if (defaultRaw !== undefined) {
      const n = Number(stripQuotes(defaultRaw));
      control.defaultValue = Number.isFinite(n) ? n : 0;
    }
  } else if (control.type === "range") {
    const rangeMatch = /^(-?\d+(?:\.\d+)?)\s*\.\.\s*(-?\d+(?:\.\d+)?)(?:\s*,\s*step\s*=\s*(\d+(?:\.\d+)?))?$/.exec(
      argsStr,
    );
    if (rangeMatch) {
      control.min = Number(rangeMatch[1]);
      control.max = Number(rangeMatch[2]);
      control.step = rangeMatch[3] ? Number(rangeMatch[3]) : 1;
    } else {
      const parts = argsStr.split("|").map((p) => Number(p.trim()));
      control.min = Number.isFinite(parts[0]) ? parts[0] : 0;
      control.max = Number.isFinite(parts[1]) ? parts[1] : 100;
      control.step = Number.isFinite(parts[2]) ? parts[2] : 1;
    }
    if (defaultRaw !== undefined) {
      const n = Number(stripQuotes(defaultRaw));
      control.defaultValue = Number.isFinite(n) ? n : control.min;
    } else {
      control.defaultValue = control.min ?? 0;
    }
  } else if (control.type === "select") {
    const opts = splitTopLevel(argsStr, "|")
      .map((s) => s.trim())
      .filter(Boolean)
      .map((item): ControlOption => {
        const eqIdx = item.indexOf("=");
        if (eqIdx !== -1) {
          return {
            value: stripQuotes(item.slice(0, eqIdx)),
            label: stripQuotes(item.slice(eqIdx + 1)),
          };
        }
        const cleaned = stripQuotes(item);
        return { value: cleaned, label: cleaned };
      });
    control.options = opts;
    if (defaultRaw !== undefined) {
      control.defaultValue = stripQuotes(defaultRaw);
    } else if (opts.length > 0) {
      control.defaultValue = opts[0].value;
    }
  } else if (control.type === "list") {
    control.listCommand = argsStr;
    if (defaultRaw !== undefined) control.defaultValue = stripQuotes(defaultRaw);
  } else if (control.type === "toggle") {
    if (argsStr.includes("|")) {
      const [onVal, offVal] = argsStr.split("|").map((s) => stripQuotes(s));
      control.onValue = onVal;
      control.offValue = offVal ?? "";
    } else if (argsStr) {
      control.label = stripQuotes(argsStr);
    }
    const isOnDefault =
      defaultRaw !== undefined
        ? ["true", "1", "on", "yes"].includes(stripQuotes(defaultRaw).toLowerCase())
        : false;
    if (control.onValue !== undefined) {
      control.defaultValue = isOnDefault ? control.onValue : (control.offValue ?? "");
    } else {
      control.defaultValue = isOnDefault;
    }
  } else if (control.type === "model") {
    const parsedModel = parseModelControlArgs(argsStr);
    control.modelConfig = parsedModel.modelConfig;
    if (parsedModel.placeholder) control.placeholder = parsedModel.placeholder;
    if (defaultRaw !== undefined) control.defaultValue = stripQuotes(defaultRaw);
  } else if (control.type === "composer") {
    const parsedComp = parseComposerControlArgs(
      argsStr,
      Boolean(onChange || onChangeActionRef),
    );
    control.composerConfig = parsedComp.composerConfig;
    if (parsedComp.placeholder) control.placeholder = parsedComp.placeholder;
    if (defaultRaw !== undefined) control.defaultValue = stripQuotes(defaultRaw);
  } else if (control.type === "session") {
    const parsedSession = parseSessionControlArgs(argsStr);
    control.sessionConfig = parsedSession.sessionConfig;
    if (parsedSession.placeholder) control.placeholder = parsedSession.placeholder;
    if (defaultRaw !== undefined) control.defaultValue = stripQuotes(defaultRaw);
  }

  return control;
}

function normalizeControlType(raw: string): ControlType {
  if (raw === "text" || raw === "input") return "input";
  if (raw === "area" || raw === "textarea") return "textarea";
  if (raw === "pwd" || raw === "password" || raw === "secret") return "password";
  if (raw === "num" || raw === "number") return "number";
  if (raw === "select") return "select";
  if (raw === "list") return "list";
  if (raw === "bool" || raw === "toggle" || raw === "switch") return "toggle";
  if (raw === "range" || raw === "slider") return "range";
  if (raw === "model" || raw === "model-picker" || raw === "model_picker" || raw === "llm") {
    return "model";
  }
  if (
    raw === "composer" ||
    raw === "chat-input" ||
    raw === "chat_input" ||
    raw === "prompt-box" ||
    raw === "prompt_box"
  ) {
    return "composer";
  }
  if (
    raw === "session" ||
    raw === "session-picker" ||
    raw === "session_picker" ||
    raw === "agent-picker" ||
    raw === "agent_picker" ||
    raw === "agent-select" ||
    raw === "agent_select"
  ) {
    return "session";
  }
  return "input";
}

function findTopLevelToken(input: string, needle: string): number {
  let quote: string | null = null;
  let depth = 0;
  for (let i = 0; i <= input.length - needle.length; i += 1) {
    const ch = input[i];
    if (quote) {
      if (ch === "\\" && i + 1 < input.length) {
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === "(" || ch === "[" || ch === "{") depth += 1;
    else if (ch === ")" || ch === "]" || ch === "}") depth = Math.max(0, depth - 1);
    else if (depth === 0 && input.slice(i, i + needle.length) === needle) {
      return i;
    }
  }
  return -1;
}

function parseMetricLine(rawLine: string): MetricDef | null {
  let line = rawLine.trim();
  if (!line || line.startsWith("#")) return null;
  if (line.startsWith("- ") || line.startsWith("* ")) {
    line = line.slice(2).trim();
  }
  const colonIdx = line.indexOf(":");
  if (colonIdx === -1) return null;
  const label = stripQuotes(line.slice(0, colonIdx));
  const rest = line.slice(colonIdx + 1).trim();
  return { label, value: rest };
}

function parseDomainList(raw?: string): string[] | undefined {
  if (!raw) return undefined;
  const list = raw
    .split(/[\s,]+/)
    .map((item) => stripQuotes(item).trim())
    .filter(Boolean);
  return list.length > 0 ? Array.from(new Set(list)) : undefined;
}

function extractAttrValue(rest: string, names: string[]): string | undefined {
  const pattern = new RegExp(
    `\\b(?:${names.join("|")})=(?:"([^"]*)"|'([^']*)'|(\\S+))`,
    "i",
  );
  const match = pattern.exec(rest);
  if (!match) return undefined;
  return (match[1] ?? match[2] ?? match[3])?.trim();
}

function parseOutputHeader(rest: string): {
  id: string;
  title?: string;
  view: OutputViewMode;
  maxHeight?: number;
  from?: string;
  resourceDomains?: string[];
  connectDomains?: string[];
} {
  let id = "default";
  let title: string | undefined;
  let view: OutputViewMode = "text";
  let maxHeight: number | undefined;
  let from: string | undefined;

  const idMatch = /#([a-zA-Z0-9_-]+)/.exec(rest);
  if (idMatch) id = idMatch[1];

  const viewMatch = /\bview=(text|markdown|table|badge|html|image|video|audio|media)\b/i.exec(rest);
  if (viewMatch) view = viewMatch[1].toLowerCase() as OutputViewMode;

  const heightMatch = /\bheight=(\d+)\b/i.exec(rest);
  if (heightMatch) maxHeight = Number(heightMatch[1]);

  from = extractAttrValue(rest, ["from", "source"]);
  title = extractAttrValue(rest, ["title"]);
  const resourceDomains = parseDomainList(extractAttrValue(rest, ["allow", "resources"]));
  const connectDomains = parseDomainList(extractAttrValue(rest, ["connect"]));

  return { id, title, view, maxHeight, from, resourceDomains, connectDomains };
}

function parseMediaDirective(
  kind: "image" | "video" | "audio" | "auto",
  rest: string,
  diagnostics: string[],
): Extract<PanelNode, { type: "media" }> | null {
  let src = extractAttrValue(rest, ["src", "url", "from"]);
  const title = extractAttrValue(rest, ["title"]);
  const caption = extractAttrValue(rest, ["caption", "alt"]);
  const poster = extractAttrValue(rest, ["poster"]);
  const heightRaw = extractAttrValue(rest, ["height"]);
  const fitRaw = extractAttrValue(rest, ["fit"])?.toLowerCase();
  const height = heightRaw && /^\d+$/.test(heightRaw) ? Number(heightRaw) : undefined;
  const fit: "contain" | "cover" = fitRaw === "cover" ? "cover" : "contain";

  // Remove key=value pairs so we can detect a shorthand positional src and bare boolean flags
  const withoutKv = rest
    .replace(/\b(?:src|url|from|title|caption|alt|poster|height|fit)=(?:"[^"]*"|'[^']*'|\S+)/gi, " ")
    .trim();

  const loop = /\bloop\b/i.test(withoutKv);
  const muted = /\bmuted\b/i.test(withoutKv);
  const autoplay = /\bautoplay\b/i.test(withoutKv);

  if (!src && withoutKv) {
    const cleaned = withoutKv.replace(/\b(?:loop|muted|autoplay)\b/gi, " ").trim();
    if (cleaned) {
      const quoted = /^"([^"]+)"|^'([^']+)'/.exec(cleaned);
      if (quoted) {
        src = (quoted[1] ?? quoted[2] ?? "").trim();
      } else if (cleaned.startsWith("{{")) {
        const endExpr = cleaned.indexOf("}}");
        src = endExpr !== -1 ? cleaned.slice(0, endExpr + 2).trim() : cleaned;
      } else {
        src = cleaned.split(/\s+/)[0]?.trim();
      }
    }
  }

  if (!src) {
    diagnostics.push(`:::${kind === "auto" ? "media" : kind} directive is missing src`);
    return null;
  }

  return {
    type: "media",
    kind,
    src,
    title,
    caption,
    poster,
    height,
    fit,
    loop: loop || undefined,
    muted: muted || undefined,
    autoplay: autoplay || undefined,
  };
}

function parseActionsBlock(
  lines: string[],
  actions: Record<string, ActionDef>,
  diagnostics: string[],
) {
  const STEP_SIBLING_KEY_RE =
    /^(?:output|save|cwd|timeout|when|title|tone|id|behavior)\s*:/;
  let currentAction: ActionDef | null = null;
  let currentStepObj: Record<string, string> | null = null;
  let multilineKey: string | null = null;
  let multilineMinIndent = 0;
  let multilineSiblingIndent: number | null = null;
  let multilineContentIndent: number | null = null;
  let multilineLines: string[] = [];

  const flushMultiline = () => {
    if (multilineKey && currentStepObj) {
      currentStepObj[multilineKey] = multilineLines.join("\n").trimEnd();
    }
    multilineKey = null;
    multilineSiblingIndent = null;
    multilineContentIndent = null;
    multilineLines = [];
  };

  const flushStep = () => {
    flushMultiline();
    if (!currentStepObj || !currentAction) {
      currentStepObj = null;
      return;
    }
    const step = buildStepFromRecord(currentStepObj, diagnostics);
    if (step) currentAction.steps.push(step);
    currentStepObj = null;
  };

  for (let idx = 0; idx < lines.length; idx += 1) {
    const rawLine = lines[idx];
    const trimmed = rawLine.trim();
    const indent = rawLine.length - rawLine.trimStart().length;

    if (multilineKey) {
      if (!trimmed) {
        multilineLines.push("");
        continue;
      }
      if (
        multilineSiblingIndent !== null &&
        indent === multilineSiblingIndent &&
        STEP_SIBLING_KEY_RE.test(trimmed)
      ) {
        flushMultiline();
      } else if (multilineContentIndent === null) {
        if (indent >= multilineMinIndent) {
          multilineContentIndent = indent;
          multilineLines.push(rawLine.slice(multilineContentIndent));
          continue;
        }
        flushMultiline();
      } else if (indent >= multilineContentIndent) {
        multilineLines.push(rawLine.slice(multilineContentIndent));
        continue;
      } else {
        flushMultiline();
      }
    }

    if (!trimmed || trimmed.startsWith("#")) continue;

    // Top-level action name: `review:`
    if (indent === 0) {
      flushStep();
      const colonIdx = trimmed.indexOf(":");
      if (colonIdx === -1) continue;
      const id = stripQuotes(trimmed.slice(0, colonIdx));
      currentAction = { id, steps: [] };
      actions[id] = currentAction;
      continue;
    }

    if (!currentAction) continue;

    // Action-level metadata: `confirm:`, `tone:`, `steps:`
    if (indent === 2 && !trimmed.startsWith("- ")) {
      flushStep();
      const colonIdx = trimmed.indexOf(":");
      if (colonIdx === -1) continue;
      const key = trimmed.slice(0, colonIdx).trim();
      const val = trimmed.slice(colonIdx + 1).trim();
      if (key === "confirm") currentAction.confirm = stripQuotes(val);
      else if (key === "tone" && isButtonTone(val)) currentAction.tone = val;
      continue;
    }

    // Step start: `- sh: ...` or `- when: ...`
    if (trimmed.startsWith("- ")) {
      flushStep();
      const afterDash = trimmed.slice(2).trim();
      currentStepObj = {};
      const colonIdx = afterDash.indexOf(":");
      if (colonIdx !== -1) {
        const key = afterDash.slice(0, colonIdx).trim();
        const val = afterDash.slice(colonIdx + 1).trim();
        if (isYamlBlockScalar(val)) {
          multilineKey = key;
          multilineMinIndent = indent + 1;
          multilineSiblingIndent = indent + 2;
          multilineContentIndent = null;
          multilineLines = [];
        } else {
          currentStepObj[key] = stripQuotes(val);
        }
      }
      continue;
    }

    // Step continuation property (indented under `- ...`)
    if (currentStepObj) {
      const colonIdx = trimmed.indexOf(":");
      if (colonIdx === -1) continue;
      const key = trimmed.slice(0, colonIdx).trim();
      const val = trimmed.slice(colonIdx + 1).trim();
      if (isYamlBlockScalar(val)) {
        multilineKey = key;
        multilineMinIndent = indent + 1;
        multilineSiblingIndent = indent;
        multilineContentIndent = null;
        multilineLines = [];
      } else {
        currentStepObj[key] = stripQuotes(val);
      }
    }
  }

  flushStep();
}

function buildStepFromRecord(
  rec: Record<string, string>,
  diagnostics: string[],
): ActionStep | null {
  const when = rec.when;

  if ("sh" in rec || "cmd" in rec || "run" in rec) {
    const rawCmd = rec.sh ?? rec.cmd ?? rec.run ?? "";
    const parsed = parseInlineActionSpec(`sh: ${rawCmd}`);
    if (parsed && parsed.kind === "sh") {
      if (rec.cwd) parsed.cwd = rec.cwd;
      if (rec.output) parsed.outputId = rec.output.replace(/^#/, "");
      if (rec.save) parsed.saveAs = rec.save.replace(/^state\./, "");
      if (rec.timeout) {
        const sec = Number(rec.timeout);
        if (Number.isFinite(sec) && sec > 0) parsed.timeoutSec = sec;
      }
      if (when) parsed.when = when;
      return parsed;
    }
  }

  if ("send" in rec || "send(queue)" in rec || "send(interrupt)" in rec) {
    const behavior =
      "send(interrupt)" in rec
        ? "interrupt"
        : "send(queue)" in rec
          ? "queue"
          : (rec.behavior as "queue" | "interrupt" | "default") ?? "queue";
    const text = rec["send(interrupt)"] ?? rec["send(queue)"] ?? rec.send ?? "";
    return { kind: "send", text, behavior, when };
  }

  if ("insert" in rec || "draft" in rec) {
    const replace = "draft" in rec;
    return {
      kind: "insert",
      replace,
      text: (replace ? rec.draft : rec.insert) ?? "",
      when,
    };
  }

  if ("agent" in rec) {
    const parsed = parseInlineActionSpec(`agent: ${rec.agent}`);
    if (parsed) {
      if (when) parsed.when = when;
      return parsed;
    }
  }

  if ("provider" in rec || "thinking" in rec || "mode" in rec || "model" in rec || "newAgent" in rec) {
    return {
      kind: "agent",
      provider: rec.provider,
      model: rec.model,
      mode: rec.mode,
      thinking: rec.thinking,
      newPrompt: rec.newAgent,
      when,
    };
  }

  if ("timeline" in rec) {
    const parsed = parseInlineActionSpec(`timeline: ${rec.timeline}`);
    if (parsed && parsed.kind === "timeline") {
      if (rec.title) parsed.title = rec.title;
      if (rec.tone && isValidTimelineTone(rec.tone)) parsed.tone = rec.tone;
      if (rec.id) parsed.entryId = rec.id;
      if (when) parsed.when = when;
      return parsed;
    }
  }

  if ("open" in rec) {
    const parsed = parseInlineActionSpec(`open: ${rec.open}`);
    if (parsed) {
      if (when) parsed.when = when;
      return parsed;
    }
  }

  if ("set" in rec) {
    const parsed = parseInlineActionSpec(`set: ${rec.set}`);
    if (parsed) {
      if (when) parsed.when = when;
      return parsed;
    }
  }

  if ("refresh" in rec) {
    const rawTargets = (rec.refresh ?? "")
      .split(",")
      .map((s) => stripQuotes(s))
      .filter(Boolean);
    return { kind: "refresh", targets: rawTargets.length > 0 ? rawTargets : undefined, when };
  }

  if ("toast" in rec) {
    const parsed = parseInlineActionSpec(`toast: ${rec.toast}`);
    if (parsed) {
      if (when) parsed.when = when;
      return parsed;
    }
  }

  diagnostics.push(`Unrecognized action step keys: ${Object.keys(rec).join(", ")}`);
  return null;
}

function splitPresetKeyValue(trimmed: string): { key: string; value: string } | null {
  if (!trimmed) return null;
  if (trimmed[0] === '"') {
    for (let i = 1; i < trimmed.length; i += 1) {
      if (trimmed[i] === "\\" && i + 1 < trimmed.length) {
        i += 1;
        continue;
      }
      if (trimmed[i] === '"') {
        const rest = trimmed.slice(i + 1).trimStart();
        if (!rest.startsWith(":")) return null;
        let key = trimmed.slice(1, i);
        try {
          const parsed = JSON.parse(trimmed.slice(0, i + 1));
          if (typeof parsed === "string") key = parsed;
        } catch {
          // keep slice fallback
        }
        return { key, value: rest.slice(1).trim() };
      }
    }
    return null;
  }

  if (trimmed[0] === "'") {
    for (let i = 1; i < trimmed.length; i += 1) {
      if (trimmed[i] === "'" && trimmed[i + 1] === "'") {
        i += 1;
        continue;
      }
      if (trimmed[i] === "'") {
        const rest = trimmed.slice(i + 1).trimStart();
        if (!rest.startsWith(":")) return null;
        const key = trimmed.slice(1, i).replace(/''/g, "'");
        return { key, value: rest.slice(1).trim() };
      }
    }
    return null;
  }

  const colonIdx = trimmed.indexOf(":");
  if (colonIdx <= 0) return null;
  return {
    key: trimmed.slice(0, colonIdx).trim(),
    value: trimmed.slice(colonIdx + 1).trim(),
  };
}

function parsePresetScalarValue(raw: string): string | number | boolean {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed[0] === '"' && isSingleQuotedLiteral(trimmed)) {
    try {
      const parsed = JSON.parse(trimmed);
      if (typeof parsed === "string") return parsed;
    } catch {
      // fall through
    }
    return trimmed.slice(1, -1);
  }
  if (trimmed[0] === "'" && isSingleQuotedLiteral(trimmed)) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
    const n = Number(trimmed);
    if (Number.isFinite(n)) return n;
  }
  return trimmed;
}

function parsePresetsBlock(
  lines: string[],
  presets: PanelPresetDef[],
  diagnostics: string[],
) {
  let rootIndent: number | null = null;
  let current: PanelPresetDef | null = null;
  let inValuesBlock = false;
  let valuesHeaderIndent = 0;

  let multilineTarget: { scope: "desc" } | { scope: "value"; key: string } | null = null;
  let multilineMinIndent = 0;
  let multilineContentIndent: number | null = null;
  let multilineLines: string[] = [];

  const commitMultiline = () => {
    if (!multilineTarget || !current) {
      multilineTarget = null;
      multilineLines = [];
      multilineContentIndent = null;
      return;
    }
    while (multilineLines.length > 0 && multilineLines[multilineLines.length - 1] === "") {
      multilineLines.pop();
    }
    const text = multilineLines.join("\n");
    if (multilineTarget.scope === "desc") {
      current.description = text.trim() || undefined;
    } else {
      current.values[multilineTarget.key] = text;
    }
    multilineTarget = null;
    multilineLines = [];
    multilineContentIndent = null;
  };

  const commitPreset = () => {
    commitMultiline();
    if (!current || !current.name.trim()) {
      current = null;
      inValuesBlock = false;
      return;
    }
    const idx = presets.findIndex((p) => p.name === current!.name);
    if (idx !== -1) {
      presets[idx] = current;
    } else {
      presets.push(current);
    }
    current = null;
    inValuesBlock = false;
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    const indent = rawLine.length - rawLine.trimStart().length;

    if (multilineTarget) {
      if (!trimmed) {
        multilineLines.push("");
        continue;
      }
      if (indent >= multilineMinIndent) {
        if (multilineContentIndent === null) {
          multilineContentIndent = indent;
        }
        const stripCols = Math.min(multilineContentIndent, indent);
        multilineLines.push(rawLine.slice(stripCols));
        continue;
      }
      commitMultiline();
    }

    if (!trimmed || trimmed.startsWith("#")) continue;

    if (rootIndent === null) {
      rootIndent = indent;
    }

    if (indent <= rootIndent) {
      commitPreset();
      const kv = splitPresetKeyValue(trimmed);
      if (!kv || !kv.key.trim()) {
        diagnostics.push(`Invalid preset entry in \`\`\`presets block: "${trimmed}"`);
        continue;
      }
      current = {
        name: kv.key.trim(),
        values: {},
      };
      inValuesBlock = false;
      continue;
    }

    if (!current) continue;

    if (inValuesBlock && indent <= valuesHeaderIndent) {
      inValuesBlock = false;
    }

    const kv = splitPresetKeyValue(trimmed);
    if (!kv || !kv.key.trim()) continue;

    if (inValuesBlock) {
      if (isYamlBlockScalar(kv.value)) {
        multilineTarget = { scope: "value", key: kv.key.trim() };
        multilineMinIndent = indent + 1;
        multilineContentIndent = null;
        multilineLines = [];
      } else {
        current.values[kv.key.trim()] = parsePresetScalarValue(kv.value);
      }
      continue;
    }

    const lowerKey = kv.key.trim().toLowerCase();
    if (lowerKey === "values" && !kv.value) {
      inValuesBlock = true;
      valuesHeaderIndent = indent;
      continue;
    }
    if (lowerKey === "desc" || lowerKey === "description") {
      if (isYamlBlockScalar(kv.value)) {
        multilineTarget = { scope: "desc" };
        multilineMinIndent = indent + 1;
        multilineContentIndent = null;
        multilineLines = [];
      } else {
        const parsedDesc = String(parsePresetScalarValue(kv.value)).trim();
        current.description = parsedDesc || undefined;
      }
      continue;
    }

    // Flat shorthand: allow `key: value` directly under preset name
    if (isYamlBlockScalar(kv.value)) {
      multilineTarget = { scope: "value", key: kv.key.trim() };
      multilineMinIndent = indent + 1;
      multilineContentIndent = null;
      multilineLines = [];
    } else {
      current.values[kv.key.trim()] = parsePresetScalarValue(kv.value);
    }
  }

  commitPreset();
}

function matchOpeningFence(trimmed: string): { fenceChar: "`" | "~"; fenceLen: number; info: string } | null {
  const m = /^(`{3,}|~{3,})(.*)$/.exec(trimmed);
  if (!m) return null;
  const fenceChar = m[1][0] as "`" | "~";
  const fenceLen = m[1].length;
  const info = m[2].trim();
  // CommonMark: backtick info strings cannot contain backticks
  if (fenceChar === "`" && info.includes("`")) return null;
  return { fenceChar, fenceLen, info };
}

function isClosingFence(trimmed: string, fenceChar: "`" | "~", fenceLen: number): boolean {
  if (trimmed.length < fenceLen) return false;
  for (let i = 0; i < trimmed.length; i += 1) {
    if (trimmed[i] !== fenceChar) return false;
  }
  return true;
}

function looksLikeFrontmatter(lines: string[]): boolean {
  let hasKeyValue = false;
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    // Indented lines belong to nested YAML mappings / block scalars
    if (/^\s/.test(raw)) continue;
    // Markdown headings, directives, or button rows are NOT YAML frontmatter
    if (/^(?:::|\[|!\[|>|\* |- |\d+\.\s)/.test(trimmed)) return false;
    if (/^[a-zA-Z0-9_-]+\s*:/.test(trimmed)) {
      hasKeyValue = true;
      continue;
    }
    return false;
  }
  return hasKeyValue;
}

function collectMarkdownLinkRefDefs(lines: string[]): Set<string> {
  const refs = new Set<string>();
  let activeFence: { fenceChar: "`" | "~"; fenceLen: number } | null = null;
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (activeFence) {
      if (isClosingFence(trimmed, activeFence.fenceChar, activeFence.fenceLen)) {
        activeFence = null;
      }
      continue;
    }
    const open = matchOpeningFence(trimmed);
    if (open) {
      activeFence = { fenceChar: open.fenceChar, fenceLen: open.fenceLen };
      continue;
    }
    // Standard Markdown reference link definition: `[ref]: https://...` or `[ref]: <url>`
    const refMatch = /^\s*\[([^\]]+)\]:\s*\S+/.exec(raw);
    if (refMatch) {
      refs.add(refMatch[1].trim().toLowerCase());
    }
  }
  return refs;
}

function hasInlineWidget(line: string): boolean {
  const trimmed = line.trim();
  // Never shatter Markdown table rows (`| col1 | {{badge: ...}} |`) into inline-rich nodes
  if (trimmed.startsWith("|") && trimmed.endsWith("|") && trimmed.indexOf("|", 1) !== trimmed.length - 1) {
    return false;
  }
  // Ignore widgets inside inline code spans (`{{badge: ...}}`) or escaped (`\{{badge: ...}}`)
  const withoutCode = line.replace(/`+[^`]*`+/g, "");
  return /(?<!\\)\{\{\s*(?:badge|progress|kv)\s*:/.test(withoutCode);
}

export function parsePanelDocument(source: string): ParsedPanel {
  const normalized = source.replace(/\r\n/g, "\n");
  const allLines = normalized.split("\n");

  const meta: ParsedPanel["meta"] = {};
  const initialState: ParsedPanel["initialState"] = {};
  const dataSources: ParsedPanel["dataSources"] = {};
  const actions: ParsedPanel["actions"] = {};
  const presets: PanelPresetDef[] = [];
  const diagnostics: string[] = [];

  let startIdx = 0;
  if (allLines[0]?.trim() === "---") {
    let endFrontmatter = -1;
    for (let i = 1; i < allLines.length; i += 1) {
      if (allLines[i].trim() === "---") {
        endFrontmatter = i;
        break;
      }
    }
    if (endFrontmatter !== -1 && looksLikeFrontmatter(allLines.slice(1, endFrontmatter))) {
      parseFrontmatter(
        allLines.slice(1, endFrontmatter),
        meta,
        initialState,
        dataSources,
      );
      startIdx = endFrontmatter + 1;
    }
  }

  const bodyLines = allLines.slice(startIdx);
  const mdLinkRefs = collectMarkdownLinkRefDefs(bodyLines);
  const { nodes } = parseBlockLines(
    bodyLines,
    0,
    actions,
    presets,
    initialState,
    diagnostics,
    mdLinkRefs,
  );

  validateActionRefs(nodes, actions, diagnostics);

  return {
    meta,
    initialState,
    dataSources,
    actions,
    presets,
    nodes,
    diagnostics,
  };
}

function parseComposerDirective(rest: string, indexHint: number): ControlDef {
  let working = rest.trim();
  let onChange: ActionStep | undefined;
  let onChangeActionRef: string | undefined;

  const arrowIdx = findTopLevelToken(working, "->");
  if (arrowIdx !== -1) {
    const actionStr = working.slice(arrowIdx + 2).trim();
    const refMatch = /^\[([^\]]+)\]$/.exec(actionStr);
    if (refMatch && refMatch[1].trim()) {
      onChangeActionRef = refMatch[1].trim();
      working = working.slice(0, arrowIdx).trim();
    } else {
      const parsedAction = parseInlineActionSpec(actionStr);
      if (parsedAction) {
        onChange = parsedAction;
        working = working.slice(0, arrowIdx).trim();
      }
    }
  }

  const key = extractAttrValue(working, ["key", "id"]) || `composer_${indexHint}`;
  const label = extractAttrValue(working, ["label", "title"]) ?? "";
  const placeholder = extractAttrValue(working, ["placeholder"]);
  const rawTarget = extractAttrValue(working, ["target", "bind"])?.toLowerCase();
  const rawBehavior = extractAttrValue(working, ["behavior"])?.toLowerCase();
  const rawModel = extractAttrValue(working, ["model", "models"]);
  const rawThinking = extractAttrValue(working, ["thinking", "effort"]);
  const rawMode = extractAttrValue(working, ["mode", "modes"]);
  const modelKey = extractAttrValue(working, ["modelKey", "model_key"])?.replace(/^state\./, "");
  const providers = parseProviderFilterList(extractAttrValue(working, ["providers", "provider"]));
  const rawClear = extractAttrValue(working, ["clear", "clearOnSubmit"]);
  const sendLabel = extractAttrValue(working, ["sendLabel", "submitLabel", "button", "send"]);
  const rawHeight = extractAttrValue(working, ["height"]);
  const rawRows = extractAttrValue(working, ["rows"]);

  let target: ComposerTargetMode = onChange || onChangeActionRef ? "action" : "session";
  if (rawTarget === "session" || rawTarget === "agent") target = "session";
  else if (rawTarget === "new" || rawTarget === "new-agent" || rawTarget === "spawn") target = "new";
  else if (rawTarget === "sync" || rawTarget === "composer") target = "sync";
  else if (rawTarget === "action" || rawTarget === "custom") target = "action";

  const behavior: "queue" | "interrupt" | "default" =
    rawBehavior === "interrupt" || rawBehavior === "default" ? rawBehavior : "queue";
  const showModel =
    rawModel !== undefined ? parseBoolFlag(rawModel, true) : target === "session" || target === "new";
  const showThinking =
    rawThinking !== undefined ? parseBoolFlag(rawThinking, showModel) : showModel;
  const showMode = parseBoolFlag(rawMode, false);
  const clearOnSubmit =
    rawClear !== undefined ? parseBoolFlag(rawClear, true) : target !== "sync";

  let minHeight: number | undefined;
  if (rawHeight && Number.isFinite(Number(rawHeight))) {
    minHeight = Math.max(40, Math.round(Number(rawHeight)));
  } else if (rawRows && Number.isFinite(Number(rawRows))) {
    minHeight = Math.max(44, Math.round(Number(rawRows) * 22 + 16));
  }

  return {
    key,
    label,
    type: "composer",
    placeholder,
    composerConfig: {
      target,
      behavior,
      showModel,
      showMode,
      showThinking,
      modelKey,
      providers,
      clearOnSubmit,
      sendLabel,
      minHeight,
    },
    onChange,
    onChangeActionRef,
  };
}

function parseSessionDirective(rest: string, indexHint: number): ControlDef {
  let working = rest.trim();
  let onChange: ActionStep | undefined;
  let onChangeActionRef: string | undefined;

  const arrowIdx = findTopLevelToken(working, "->");
  if (arrowIdx !== -1) {
    const actionStr = working.slice(arrowIdx + 2).trim();
    const refMatch = /^\[([^\]]+)\]$/.exec(actionStr);
    if (refMatch && refMatch[1].trim()) {
      onChangeActionRef = refMatch[1].trim();
      working = working.slice(0, arrowIdx).trim();
    } else {
      const parsedAction = parseInlineActionSpec(actionStr);
      if (parsedAction) {
        onChange = parsedAction;
        working = working.slice(0, arrowIdx).trim();
      }
    }
  }

  const key = extractAttrValue(working, ["key", "id"]) || `session_${indexHint}`;
  const label = extractAttrValue(working, ["label", "title"]) ?? "";
  const placeholder = extractAttrValue(working, ["placeholder"]);
  const groupBy = normalizeSessionGroupBy(extractAttrValue(working, ["group", "groupBy", "group_by"]));
  const titleMode = normalizeSessionTitleMode(
    extractAttrValue(working, ["titleMode", "title_mode", "display"]),
  );
  const show = normalizeSessionShowFilter(extractAttrValue(working, ["show", "status", "filter"]));
  const showClosed = parseBoolFlag(extractAttrValue(working, ["closed", "showClosed"]), false);
  const hosts = parseSessionFilterValues(extractAttrValue(working, ["host", "hosts"]));
  const projects = parseSessionFilterValues(extractAttrValue(working, ["project", "projects"]));
  const labels = parseSessionFilterValues(
    extractAttrValue(working, ["label", "labels", "tag", "tags"]),
  );
  const showBackground = parseBoolFlag(
    extractAttrValue(working, ["background", "showBackground", "bg"]),
    false,
  );
  const multi = parseBoolFlag(extractAttrValue(working, ["multi", "multiple"]), false);
  const viewAttr = extractAttrValue(working, ["view"])?.toLowerCase();
  const inline =
    viewAttr !== undefined
      ? viewAttr === "list" || viewAttr === "inline"
      : parseBoolFlag(extractAttrValue(working, ["inline"]), false);
  const rawHeight = extractAttrValue(working, ["height", "maxHeight"]);
  const maxHeight =
    rawHeight && Number.isFinite(Number(rawHeight)) && Number(rawHeight) >= 120
      ? Math.round(Number(rawHeight))
      : undefined;
  const openOnSelect = parseBoolFlag(
    extractAttrValue(working, ["open", "openOnSelect", "focus"]),
    false,
  );

  return {
    key,
    label,
    type: "session",
    placeholder,
    sessionConfig: {
      groupBy,
      titleMode,
      show,
      showClosed,
      hosts,
      projects,
      labels,
      showBackground,
      multi,
      inline,
      maxHeight,
      openOnSelect,
    },
    onChange,
    onChangeActionRef,
  };
}

function parseChatDirective(rest: string): Extract<PanelNode, { type: "chat" }> {
  const agentExpr = extractAttrValue(rest, ["agent", "agentId", "id"]);
  const hostExpr = extractAttrValue(rest, ["host", "hostId", "serverId"]);
  const title = extractAttrValue(rest, ["title"]);
  const placeholder = extractAttrValue(rest, ["placeholder"]);
  const heightRaw = extractAttrValue(rest, ["height"]);
  const height =
    heightRaw && Number.isFinite(Number(heightRaw)) && Number(heightRaw) >= 160
      ? Math.round(Number(heightRaw))
      : undefined;
  const controlsRaw = extractAttrValue(rest, ["controls", "composer"])?.toLowerCase();
  const composerControls: "all" | "none" | "hidden" =
    controlsRaw === "false" || controlsRaw === "off" || controlsRaw === "hidden"
      ? "hidden"
      : controlsRaw === "none" || controlsRaw === "minimal" || controlsRaw === "simple"
        ? "none"
        : "all";
  return {
    type: "chat",
    agentExpr,
    hostExpr,
    title,
    height,
    composerControls,
    placeholder,
  };
}

function validateActionRefs(
  nodes: PanelNode[],
  actions: Record<string, ActionDef>,
  diagnostics: string[],
) {
  for (const node of nodes) {
    if (node.type === "button-row") {
      for (const btn of node.buttons) {
        if (btn.actionRef && !Object.prototype.hasOwnProperty.call(actions, btn.actionRef)) {
          diagnostics.push(`Undefined action reference [${btn.actionRef}] on button "${btn.label}"`);
        }
      }
    } else if (node.type === "controls") {
      for (const ctrl of node.controls) {
        if (
          ctrl.onChangeActionRef &&
          !Object.prototype.hasOwnProperty.call(actions, ctrl.onChangeActionRef)
        ) {
          diagnostics.push(
            `Undefined action reference [${ctrl.onChangeActionRef}] on control "${ctrl.key}"`,
          );
        }
      }
    } else if (node.type === "conditional") {
      for (const branch of node.branches) {
        validateActionRefs(branch.nodes, actions, diagnostics);
      }
    } else if (node.type === "section" || node.type === "callout") {
      validateActionRefs(node.nodes, actions, diagnostics);
    }
  }
}

function parseBlockLines(
  lines: string[],
  startIndex: number,
  actions: Record<string, ActionDef>,
  presets: PanelPresetDef[],
  initialState: ParsedPanel["initialState"],
  diagnostics: string[],
  mdLinkRefs: Set<string>,
  stopTokens?: Set<string>,
): { nodes: PanelNode[]; nextIndex: number; stoppedBy?: string } {
  const nodes: PanelNode[] = [];
  let mdBuffer: string[] = [];
  let i = startIndex;

  const flushMd = () => {
    const text = mdBuffer.join("\n").trim();
    if (text) {
      nodes.push({ type: "markdown", content: text });
    }
    mdBuffer = [];
  };

  while (i < lines.length) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    // Check container end / branch tokens
    if (stopTokens) {
      if (trimmed === ":::" && stopTokens.has(":::")) {
        flushMd();
        return { nodes, nextIndex: i + 1, stoppedBy: ":::" };
      }
      if (trimmed === ":::else" && stopTokens.has(":::else")) {
        flushMd();
        return { nodes, nextIndex: i, stoppedBy: ":::else" };
      }
      if (/^:::elif\s+/.test(trimmed) && stopTokens.has(":::elif")) {
        flushMd();
        return { nodes, nextIndex: i, stoppedBy: ":::elif" };
      }
    }

    // Fenced code blocks (``` / ~~~ for actions, presets, html-frame, or regular markdown code blocks)
    const openFence = matchOpeningFence(trimmed);
    if (openFence) {
      const { fenceChar, fenceLen, info } = openFence;
      const infoLower = info.toLowerCase();

      if (infoLower === "actions" || infoLower === "panel-actions") {
        flushMd();
        const blockLines: string[] = [];
        i += 1;
        while (i < lines.length && !isClosingFence(lines[i].trim(), fenceChar, fenceLen)) {
          blockLines.push(lines[i]);
          i += 1;
        }
        if (i < lines.length) i += 1;
        parseActionsBlock(blockLines, actions, diagnostics);
        continue;
      }

      if (infoLower === "presets" || infoLower === "panel-presets") {
        flushMd();
        const blockLines: string[] = [];
        i += 1;
        while (i < lines.length && !isClosingFence(lines[i].trim(), fenceChar, fenceLen)) {
          blockLines.push(lines[i]);
          i += 1;
        }
        if (i < lines.length) i += 1;
        parsePresetsBlock(blockLines, presets, diagnostics);
        continue;
      }

      if (infoLower.startsWith("html-frame") || infoLower.startsWith("html!")) {
        flushMd();
        const heightMatch = /\bheight=(\d+)/i.exec(info);
        const fenceAllow = parseDomainList(extractAttrValue(info, ["allow", "resources"]));
        const fenceConnect = parseDomainList(extractAttrValue(info, ["connect"]));
        const fenceDataKeys = parseProviderFilterList(extractAttrValue(info, ["data", "needs"]));
        const blockLines: string[] = [];
        i += 1;
        while (i < lines.length && !isClosingFence(lines[i].trim(), fenceChar, fenceLen)) {
          blockLines.push(lines[i]);
          i += 1;
        }
        if (i < lines.length) i += 1;
        const body = blockLines.join("\n").trim();
        const srcMatch = /^src\s*:\s*(.+)$/i.exec(body);
        nodes.push({
          type: "html-frame",
          src: srcMatch ? stripQuotes(srcMatch[1]) : undefined,
          html: srcMatch ? undefined : body,
          height: heightMatch ? Number(heightMatch[1]) : undefined,
          autoHeight: !heightMatch,
          resourceDomains: fenceAllow,
          connectDomains: fenceConnect,
          dataKeys: fenceDataKeys,
        });
        continue;
      }

      // Regular markdown fenced block (``` or ~~~): pass through verbatim!
      mdBuffer.push(rawLine);
      i += 1;
      while (i < lines.length) {
        mdBuffer.push(lines[i]);
        if (isClosingFence(lines[i].trim(), fenceChar, fenceLen)) {
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }

    // :::controls / :::form
    if (/^:::(?:controls|form)\b/i.test(trimmed)) {
      flushMd();
      const controls: ControlDef[] = [];
      i += 1;
      while (i < lines.length && lines[i].trim() !== ":::") {
        const ctrl = parseControlLine(lines[i], diagnostics);
        if (ctrl) {
          controls.push(ctrl);
          if (
            ctrl.defaultValue !== undefined &&
            !Object.prototype.hasOwnProperty.call(initialState, ctrl.key)
          ) {
            initialState[ctrl.key] = ctrl.defaultValue;
          }
        }
        i += 1;
      }
      if (i < lines.length && lines[i].trim() === ":::") {
        i += 1;
      } else {
        diagnostics.push("Unclosed :::controls block (missing ':::')");
      }
      if (controls.length > 0) {
        nodes.push({ type: "controls", controls });
      }
      continue;
    }

    // :::metrics / :::kv
    if (/^:::(?:metrics|kv)\b/i.test(trimmed)) {
      flushMd();
      const items: MetricDef[] = [];
      i += 1;
      while (i < lines.length && lines[i].trim() !== ":::") {
        const metric = parseMetricLine(lines[i]);
        if (metric) items.push(metric);
        i += 1;
      }
      if (i < lines.length && lines[i].trim() === ":::") {
        i += 1;
      } else {
        diagnostics.push("Unclosed :::metrics block (missing ':::')");
      }
      if (items.length > 0) {
        nodes.push({ type: "metrics", items });
      }
      continue;
    }

    // :::output #id [view=...] [title=...] (always single-line leaf directive)
    const outputMatch = /^:::output\b(.*)$/i.exec(trimmed);
    if (outputMatch) {
      flushMd();
      const parsedOut = parseOutputHeader(outputMatch[1].trim());
      nodes.push({
        type: "output",
        ...parsedOut,
      });
      i += 1;
      continue;
    }

    // :::image / :::video / :::audio / :::media (always single-line leaf directive)
    const mediaMatch = /^:::(image|video|audio|media)\b(.*)$/i.exec(trimmed);
    if (mediaMatch) {
      flushMd();
      const rawKind = mediaMatch[1].toLowerCase();
      const kind: "image" | "video" | "audio" | "auto" =
        rawKind === "media" ? "auto" : (rawKind as "image" | "video" | "audio");
      const parsedMedia = parseMediaDirective(kind, mediaMatch[2].trim(), diagnostics);
      if (parsedMedia) {
        nodes.push(parsedMedia);
      }
      i += 1;
      continue;
    }

    // :::composer [key=...] [target=session|new|sync|action] [model=true] [placeholder="..."] [-> action|[id]]
    const composerMatch = /^:::composer\b(.*)$/i.exec(trimmed);
    if (composerMatch) {
      flushMd();
      const ctrl = parseComposerDirective(composerMatch[1].trim(), nodes.length + 1);
      nodes.push({ type: "controls", controls: [ctrl] });
      i += 1;
      continue;
    }

    // :::chat / :::agent-chat [agent=...] [title=...] [height=380] [controls=all|none|false]
    const chatMatch = /^:::(?:chat|agent-chat)\b(.*)$/i.exec(trimmed);
    if (chatMatch) {
      flushMd();
      nodes.push(parseChatDirective(chatMatch[1].trim()));
      i += 1;
      continue;
    }

    // Single-line :::session / :::agent-picker shorthand
    const sessionMatch = /^:::(?:session|session-picker|agent-picker)(?:\s+(.*))?$/i.exec(trimmed);
    if (sessionMatch) {
      flushMd();
      const ctrl = parseSessionDirective((sessionMatch[1] ?? "").trim(), nodes.length + 1);
      nodes.push({ type: "controls", controls: [ctrl] });
      i += 1;
      continue;
    }

    // :::if <condition>
    const ifMatch = /^:::if\s+(.+)$/i.exec(trimmed);
    if (ifMatch) {
      flushMd();
      const branches: Array<{ condition: string | null; nodes: PanelNode[] }> = [];
      let condition: string | null = ifMatch[1].trim();
      i += 1;

      let closedIf = false;
      while (i <= lines.length) {
        const res = parseBlockLines(
          lines,
          i,
          actions,
          presets,
          initialState,
          diagnostics,
          mdLinkRefs,
          new Set([":::", ":::else", ":::elif"]),
        );
        branches.push({ condition, nodes: res.nodes });
        i = res.nextIndex;

        if (res.stoppedBy === ":::elif" && i < lines.length) {
          const elifLine = lines[i].trim();
          condition = elifLine.replace(/^:::elif\s+/i, "").trim();
          i += 1;
        } else if (res.stoppedBy === ":::else" && i < lines.length) {
          condition = null;
          i += 1;
        } else {
          closedIf = res.stoppedBy === ":::";
          break;
        }
      }
      if (!closedIf) {
        diagnostics.push(`Unclosed :::if block (${ifMatch[1].trim()})`);
      }

      nodes.push({ type: "conditional", branches });
      continue;
    }

    // :::section Title [collapsed]  OR  :::card Title
    const secMatch = /^:::(section|card)\s*(.*)$/i.exec(trimmed);
    if (secMatch) {
      flushMd();
      const variant = secMatch[1].toLowerCase() as "section" | "card";
      let titleRest = secMatch[2].trim();
      let collapsed = false;
      if (/(?:\[collapsed\]|\(collapsed\)|\s+collapsed)$/i.test(titleRest)) {
        collapsed = true;
        titleRest = titleRest
          .replace(/(?:\s*\[collapsed\]|\s*\(collapsed\)|\s+collapsed)$/i, "")
          .trim();
      }
      const res = parseBlockLines(
        lines,
        i + 1,
        actions,
        presets,
        initialState,
        diagnostics,
        mdLinkRefs,
        new Set([":::"]),
      );
      if (res.stoppedBy !== ":::") {
        diagnostics.push(`Unclosed :::${variant} block (${titleRest || "Section"})`);
      }
      nodes.push({
        type: "section",
        title: titleRest || "Section",
        collapsed,
        variant,
        nodes: res.nodes,
      });
      i = res.nextIndex;
      continue;
    }

    // Common Markdown-it / VitePress callout containers: :::note / :::tip / :::info / :::warning / :::danger / :::caution / :::important
    const calloutMatch = /^:::(note|tip|info|warning|danger|caution|important)(?:\s+(.*))?$/i.exec(
      trimmed,
    );
    if (calloutMatch) {
      flushMd();
      const kind = calloutMatch[1].toLowerCase() as CalloutKind;
      const customTitle = calloutMatch[2]?.trim() || undefined;
      const res = parseBlockLines(
        lines,
        i + 1,
        actions,
        presets,
        initialState,
        diagnostics,
        mdLinkRefs,
        new Set([":::"]),
      );
      if (res.stoppedBy !== ":::") {
        diagnostics.push(`Unclosed :::${kind} block`);
      }
      nodes.push({
        type: "callout",
        kind,
        title: customTitle,
        nodes: res.nodes,
      });
      i = res.nextIndex;
      continue;
    }

    // Stray top-level ::: closing marker
    if (!stopTokens && trimmed === ":::") {
      diagnostics.push("Unexpected stray ':::' closing marker");
      i += 1;
      continue;
    }

    // Inline button row
    const btnRow = tryParseButtonRow(rawLine, mdLinkRefs);
    if (btnRow) {
      flushMd();
      nodes.push({ type: "button-row", buttons: btnRow });
      i += 1;
      continue;
    }

    // Line with inline rich widgets ({{badge: ...}} / {{progress: ...}} / {{kv: ...}})
    if (hasInlineWidget(rawLine)) {
      flushMd();
      nodes.push({ type: "inline-rich", line: rawLine });
      i += 1;
      continue;
    }

    // Standard Markdown line
    mdBuffer.push(rawLine);
    i += 1;
  }

  flushMd();
  return { nodes, nextIndex: i };
}
