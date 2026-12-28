import path from "node:path";
import type {
  PanelActivityActor,
  PanelFileRecord,
  ScalarValue,
  SideDeckTimelineData,
  TimelineTone,
} from "../shared/contracts";
import {
  buildRuntimeEnv,
  evaluateTruthy,
  interpolateTemplate,
  type RuntimeEvalContext,
} from "../shared/expr";
import { detectMediaKind, looksLikeMediaSource } from "../shared/media";
import {
  type ActionDef,
  type ActionStep,
  type ButtonDef,
  type ControlDef,
  type OutputViewMode,
  type PanelNode,
  type ParsedPanel,
  parsePanelDocument,
} from "../shared/panel-parser";
import { computePresetValues } from "../shared/presets";
import { deletePanelPreset, discoverAllPanels, savePanelPreset } from "./discovery";
import type { SideDeckRuntimeHub } from "./runtime-hub";
import { runShellOnce, streamShellExecution } from "./shell";

export interface TimelineAppender {
  appendTimeline(
    agentId: string,
    entryId: string,
    data: SideDeckTimelineData,
  ): Promise<void>;
}

export interface AgentRuntimeMeta {
  id: string;
  title?: string | null;
  status?: string;
  provider?: string;
  model?: string;
  cwd?: string;
  workspaceId?: string | null;
}

export interface ExecuteVirtualCliInput {
  command: string;
  workspaceDir: string;
  workspaceId?: string | null;
  sessionKey: string;
  agentId?: string | null;
  agentMeta?: AgentRuntimeMeta;
  activePanelId?: string;
  configuredGlobalDir?: string;
  defaultTimeoutMs: number;
  actor: PanelActivityActor;
  syncToChat: boolean;
  hub: SideDeckRuntimeHub;
  timeline?: TimelineAppender;
  signal?: AbortSignal;
}

export interface ExecuteVirtualCliResult {
  ok: boolean;
  text: string;
  structured?: Record<string, unknown>;
  panelId?: string;
  panelPath?: string;
  focusRequested?: boolean;
}

interface InlineButtonAction {
  id: string;
  label: string;
  tone: string;
  confirm?: string;
  step: ActionStep;
  uiOnly: boolean;
}

interface OutputSlotInfo {
  id: string;
  title?: string;
  view: OutputViewMode;
  from?: string;
}

interface PanelSchemaSummary {
  controls: ControlDef[];
  outputs: OutputSlotInfo[];
  inlineButtons: InlineButtonAction[];
  namedActions: Array<{ id: string; def: ActionDef; labels: string[]; uiOnly: boolean }>;
}

function isClientOnlyStep(step: ActionStep): boolean {
  return (
    step.kind === "send" ||
    step.kind === "insert" ||
    step.kind === "open" ||
    step.kind === "agent"
  );
}

function describeInlineStepBrief(step: ActionStep): string {
  if (step.kind === "set") {
    const pairs = Object.entries(step.assignments)
      .map(([k, v]) => `${k}=${v}`)
      .join(", ");
    return pairs ? `set ${pairs}` : "set";
  }
  if (step.kind === "refresh") {
    return step.targets?.length ? `refresh ${step.targets.join(",")}` : "refresh";
  }
  return step.kind;
}

const KNOWN_VERBS = new Set([
  "help",
  "-h",
  "--help",
  "ls",
  "list",
  "inspect",
  "info",
  "state",
  "get",
  "set",
  "push",
  "output",
  "show",
  "clear",
  "run",
  "exec",
  "trigger",
  "refresh",
  "preset",
  "presets",
  "focus",
  "open",
]);

export function tokenizeVirtualCli(raw: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  let tokenStarted = false;

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (quote) {
      if (ch === "\\" && quote === '"' && i + 1 < raw.length) {
        const next = raw[i + 1];
        if (next === "n") current += "\n";
        else if (next === "t") current += "\t";
        else if (next === '"' || next === "\\") current += next;
        else current += `\\${next}`;
        i += 1;
        continue;
      }
      if (ch === quote) {
        quote = null;
        continue;
      }
      current += ch;
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      tokenStarted = true;
      continue;
    }

    if (/\s/.test(ch)) {
      if (tokenStarted) {
        tokens.push(current);
        current = "";
        tokenStarted = false;
      }
      continue;
    }

    if (ch === "\\" && i + 1 < raw.length && /\s/.test(raw[i + 1])) {
      current += raw[i + 1];
      tokenStarted = true;
      i += 1;
      continue;
    }

    current += ch;
    tokenStarted = true;
  }

  if (tokenStarted) {
    tokens.push(current);
  }
  return tokens;
}

function slugifyActionLabel(label: string, fallbackIdx: number): string {
  const cleaned = label
    .replace(/[^\p{L}\p{N}_-]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
  return cleaned || `btn-${fallbackIdx}`;
}

function collectPanelSchema(parsed: ParsedPanel): PanelSchemaSummary {
  const controls: ControlDef[] = [];
  const outputs: OutputSlotInfo[] = [];
  const inlineButtons: InlineButtonAction[] = [];
  const actionLabels = new Map<string, string[]>();
  const actionConfirms = new Map<string, string>();
  const seenControls = new Set<string>();
  const seenOutputs = new Set<string>();
  const usedInlineIds = new Set<string>(Object.keys(parsed.actions));
  const seenInlineSigs = new Map<string, InlineButtonAction>();

  const walk = (nodes: PanelNode[]) => {
    for (const node of nodes) {
      if (node.type === "controls") {
        for (const ctrl of node.controls) {
          if (!seenControls.has(ctrl.key)) {
            seenControls.add(ctrl.key);
            controls.push(ctrl);
          }
        }
      } else if (node.type === "output") {
        if (!seenOutputs.has(node.id)) {
          seenOutputs.add(node.id);
          outputs.push({
            id: node.id,
            title: node.title,
            view: node.view,
            from: node.from,
          });
        }
      } else if (node.type === "button-row") {
        for (const btn of node.buttons) {
          recordButton(btn);
        }
      } else if (node.type === "section" || node.type === "callout") {
        walk(node.nodes);
      } else if (node.type === "conditional") {
        for (const b of node.branches) {
          walk(b.nodes);
        }
      }
    }
  };

  const recordButton = (btn: ButtonDef) => {
    if (btn.actionRef) {
      const list = actionLabels.get(btn.actionRef) ?? [];
      if (!list.includes(btn.label)) {
        list.push(btn.label);
      }
      actionLabels.set(btn.actionRef, list);
      if (btn.confirm && !actionConfirms.has(btn.actionRef)) {
        actionConfirms.set(btn.actionRef, btn.confirm);
      }
      return;
    }
    if (btn.inlineAction) {
      // Deduplicate identical inline buttons repeated across :::if tab branches
      const sig = `${btn.label.trim()}\u0000${JSON.stringify(btn.inlineAction)}`;
      const existing = seenInlineSigs.get(sig);
      if (existing) {
        if (btn.confirm && !existing.confirm) {
          existing.confirm = btn.confirm;
        }
        return;
      }

      const base = slugifyActionLabel(btn.label, inlineButtons.length + 1);
      let candidate = base;
      let suffix = 2;
      while (usedInlineIds.has(candidate)) {
        candidate = `${base}-${suffix}`;
        suffix += 1;
      }
      usedInlineIds.add(candidate);
      const entry: InlineButtonAction = {
        id: candidate,
        label: btn.label,
        tone: btn.tone,
        confirm: btn.confirm,
        step: btn.inlineAction,
        uiOnly: isClientOnlyStep(btn.inlineAction),
      };
      seenInlineSigs.set(sig, entry);
      inlineButtons.push(entry);
    }
  };

  walk(parsed.nodes);

  const namedActions = Object.entries(parsed.actions).map(([id, def]) => ({
    id,
    def: def.confirm ? def : actionConfirms.has(id) ? { ...def, confirm: actionConfirms.get(id) } : def,
    labels: actionLabels.get(id) ?? [],
    uiOnly: def.steps.length > 0 && def.steps.every(isClientOnlyStep),
  }));

  return { controls, outputs, inlineButtons, namedActions };
}

function matchPanelByToken(
  panels: PanelFileRecord[],
  token: string,
): PanelFileRecord | null {
  const lower = token.trim().toLowerCase();
  const stripped = lower.endsWith(".panel") ? lower.slice(0, -".panel".length) : lower;

  // Prefer workspace panels over global panels on name tie
  const ordered = [
    ...panels.filter((p) => p.scope === "workspace"),
    ...panels.filter((p) => p.scope === "global"),
  ];

  for (const p of ordered) {
    if (
      p.id.toLowerCase() === lower ||
      p.name.toLowerCase() === stripped ||
      p.relativePath.toLowerCase() === lower ||
      p.path.toLowerCase() === lower
    ) {
      return p;
    }
  }
  return null;
}

function selectDefaultPanel(
  panels: PanelFileRecord[],
  activePanelId?: string,
): PanelFileRecord | null {
  if (panels.length === 0) return null;
  if (activePanelId) {
    const found = panels.find((p) => p.id === activePanelId);
    if (found) return found;
  }
  return panels.find((p) => p.scope === "workspace") ?? panels[0] ?? null;
}

function parseScalarLoose(raw: string): ScalarValue {
  const trimmed = raw.trim();
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
    const n = Number(trimmed);
    if (Number.isFinite(n)) return n;
  }
  return trimmed;
}

function resolveControlKey(
  rawKey: string,
  schema: PanelSchemaSummary,
  parsed: ParsedPanel,
): { key: string; control?: ControlDef } {
  const clean = rawKey.replace(/^--/, "").trim();
  const snake = clean.replace(/-/g, "_");
  const lower = clean.toLowerCase();
  const snakeLower = snake.toLowerCase();
  const exact = schema.controls.find(
    (c) =>
      c.key === clean ||
      c.key === snake ||
      c.key.toLowerCase() === lower ||
      c.key.toLowerCase() === snakeLower,
  );
  if (exact) return { key: exact.key, control: exact };

  // Also match human-readable control labels (exact, then partial contains)
  const byLabel =
    schema.controls.find((c) => c.label.trim().toLowerCase() === lower) ??
    schema.controls.find(
      (c) =>
        lower.length >= 2 &&
        (c.label.toLowerCase().includes(lower) || lower.includes(c.label.trim().toLowerCase())),
    );
  if (byLabel) return { key: byLabel.key, control: byLabel };

  const stateKeys = Object.keys(parsed.initialState);
  const stateMatch = stateKeys.find(
    (k) =>
      k === clean ||
      k === snake ||
      k.toLowerCase() === lower ||
      k.toLowerCase() === snakeLower,
  );
  return { key: stateMatch ?? snake };
}

function coerceControlValue(
  rawValue: string,
  control?: ControlDef,
): { ok: true; value: ScalarValue } | { ok: false; error: string } {
  if (!control) {
    return { ok: true, value: parseScalarLoose(rawValue) };
  }

  switch (control.type) {
    case "number":
    case "range": {
      const n = Number(rawValue.trim());
      if (!Number.isFinite(n)) {
        return { ok: false, error: `Control "${control.key}" expects a number, got "${rawValue}".` };
      }
      const clamped =
        control.min !== undefined && n < control.min
          ? control.min
          : control.max !== undefined && n > control.max
            ? control.max
            : n;
      return { ok: true, value: clamped };
    }
    case "toggle": {
      const lower = rawValue.trim().toLowerCase();
      const truthy = lower === "true" || lower === "1" || lower === "yes" || lower === "on";
      const falsy = lower === "false" || lower === "0" || lower === "no" || lower === "off";
      if (control.onValue !== undefined || control.offValue !== undefined) {
        if (truthy) return { ok: true, value: control.onValue ?? "" };
        if (falsy) return { ok: true, value: control.offValue ?? "" };
        if (rawValue === control.onValue || rawValue === control.offValue) {
          return { ok: true, value: rawValue };
        }
        return {
          ok: false,
          error: `Toggle "${control.key}" accepts true/false or "${control.onValue ?? ""}" / "${control.offValue ?? ""}".`,
        };
      }
      if (truthy) return { ok: true, value: true };
      if (falsy) return { ok: true, value: false };
      return { ok: false, error: `Toggle "${control.key}" expects true/false, got "${rawValue}".` };
    }
    case "select": {
      const opts = control.options ?? [];
      if (opts.length > 0) {
        const match = opts.find(
          (o) =>
            o.value === rawValue ||
            o.label === rawValue ||
            o.value.toLowerCase() === rawValue.toLowerCase() ||
            o.label.toLowerCase() === rawValue.toLowerCase(),
        );
        if (!match) {
          const allowed = opts.map((o) => (o.label !== o.value ? `${o.value}(${o.label})` : o.value)).join(", ");
          return {
            ok: false,
            error: `Control "${control.key}" does not allow "${rawValue}". Allowed: ${allowed}`,
          };
        }
        return { ok: true, value: match.value };
      }
      return { ok: true, value: rawValue };
    }
    default:
      return { ok: true, value: rawValue };
  }
}

function assignControlValueToPatch(
  patch: Record<string, ScalarValue>,
  key: string,
  value: ScalarValue,
  control?: ControlDef,
): void {
  patch[key] = value;
  if (control?.type === "model" && typeof value === "string") {
    const trimmed = value.trim();
    const slashIdx = trimmed.indexOf("/");
    if (slashIdx > 0) {
      patch[`${key}_provider`] = trimmed.slice(0, slashIdx).trim();
      patch[`${key}_model`] = trimmed.slice(slashIdx + 1).trim();
    } else if (trimmed) {
      patch[`${key}_model`] = trimmed;
    }
  }
}

function buildServerEvalContext(
  panel: PanelFileRecord,
  workspaceDir: string,
  bucket: ReturnType<SideDeckRuntimeHub["getBucket"]>,
  agentMeta?: AgentRuntimeMeta,
): RuntimeEvalContext {
  const effectiveCwd = agentMeta?.cwd || workspaceDir || panel.dir;
  const wsName = workspaceDir ? path.basename(workspaceDir) : "";
  return {
    agent: {
      id: agentMeta?.id ?? "",
      title: agentMeta?.title ?? "",
      status: agentMeta?.status ?? (agentMeta?.id ? "running" : "none"),
      provider: agentMeta?.provider ?? "",
      model: agentMeta?.model ?? "",
      mode: "",
      thinking: "",
      cwd: agentMeta?.cwd ?? effectiveCwd,
      backgroundWork: 0,
      requiresAttention: false,
      metadata: {},
    },
    workspace: {
      id: agentMeta?.workspaceId ?? "",
      name: wsName,
      title: wsName,
      dir: workspaceDir,
      branch: "",
      status: "",
      diff: { additions: 0, deletions: 0 },
      metadata: {},
    },
    composer: { prompt: "" },
    panel: {
      name: panel.name,
      path: panel.path,
      dir: panel.dir,
      scope: panel.scope,
    },
    activeFile: "",
    activeFileName: "",
    cwd: effectiveCwd,
    dir: workspaceDir,
    file: "",
    state: { ...bucket.state },
    data: { ...bucket.data },
    lastOutput: bucket.lastOutput,
    lastExitCode: bucket.lastExitCode,
  };
}

function formatGlobalHelp(): string {
  return [
    "SideDeck Virtual CLI",
    "",
    "Usage:",
    "  ls                                           List available .panel decks",
    "  <panel> --help [section] | inspect [panel] [section]",
    "                                               Show controls, data, outputs, actions, presets (optional filter)",
    "  <panel> state                                Dump live control state and cached data",
    "  <panel> set <key=val> [key2=val2 ...]        Update controls / state in real time",
    "  <panel> push <#id> <text|path|url> [--append] [--focus|--no-focus]",
    "                                               Push text, markdown, image/video/audio to :::output #id",
    "  <panel> clear <#id>                          Clear an output channel",
    "  <panel> run <action> [--<key>=<val> ...] [--confirm]",
    "                                               Run a named action or inline button",
    "  <panel> refresh [key1 key2 ...]              Re-run data: sources on the daemon",
    "  <panel> preset list                          List saved presets stored inside the .panel file",
    "  <panel> preset load <name>                   Apply a saved preset to live controls",
    '  <panel> preset save <name> [--all] [--desc "..."] [--keys k1,k2]',
    "                                               Save or overwrite a preset inside the .panel file",
    "  <panel> preset rename <old> <new>            Rename a saved preset in the .panel file",
    "  <panel> preset delete <name>                 Delete a saved preset from the .panel file",
    "  <panel> focus                                Switch/open SideDeck to this panel",
    "",
    "Tip: Omit <panel> when a workspace has a single active panel. Use --confirm only after user approval for confirmed actions.",
  ].join("\n");
}

type InspectSection = "controls" | "data" | "outputs" | "actions" | "presets";

function parseInspectSections(args: string[]): Set<InspectSection> | null {
  if (args.length === 0) return null;
  const sections = new Set<InspectSection>();
  for (const raw of args) {
    const tok = raw.replace(/^--/, "").trim().toLowerCase();
    if (tok === "control" || tok === "controls" || tok === "ctrl" || tok === "state") {
      sections.add("controls");
    } else if (tok === "data" || tok === "datasources") {
      sections.add("data");
    } else if (tok === "output" || tok === "outputs" || tok === "out" || tok === "slots") {
      sections.add("outputs");
    } else if (tok === "action" || tok === "actions" || tok === "act" || tok === "run") {
      sections.add("actions");
    } else if (tok === "preset" || tok === "presets") {
      sections.add("presets");
    }
  }
  return sections.size > 0 ? sections : null;
}

function formatPanelInspect(
  panel: PanelFileRecord,
  parsed: ParsedPanel,
  schema: PanelSchemaSummary,
  bucket: ReturnType<SideDeckRuntimeHub["getBucket"]>,
  sections: Set<InspectSection> | null = null,
): string {
  const want = (s: InspectSection) => !sections || sections.has(s);
  const runnableNamed = schema.namedActions.filter((a) => !a.uiOnly);
  const runnableInline = schema.inlineButtons.filter((b) => !b.uiOnly);
  const uiOnlyActions = [
    ...schema.namedActions.filter((a) => a.uiOnly).map((a) => a.id),
    ...schema.inlineButtons.filter((b) => b.uiOnly).map((b) => `${b.id}[${b.step.kind}]`),
  ];
  const runnableActionCount = runnableNamed.length + runnableInline.length;
  const dataKeys = Object.keys(parsed.dataSources);

  const lines: string[] = [];
  lines.push(
    `Panel: ${panel.name} (${panel.scope}, ${panel.relativePath})${parsed.meta.title ? ` — ${parsed.meta.title}` : ""} [controls=${schema.controls.length} data=${dataKeys.length} outputs=${schema.outputs.length} actions=${runnableActionCount} presets=${parsed.presets.length}]`,
  );

  if (want("controls")) {
    if (schema.controls.length > 0) {
      lines.push("", "Controls (use `<panel> set key=val` or `--key=val` with `run`):");
      for (const c of schema.controls) {
        const val = bucket.state[c.key] ?? c.defaultValue ?? "";
        let meta = c.type;
        if (c.type === "select" && c.options?.length) {
          meta += `(${c.options.map((o) => o.value).join("|")})`;
        } else if (c.type === "range" || c.type === "number") {
          if (c.min !== undefined || c.max !== undefined) {
            meta += `(${c.min ?? ""}..${c.max ?? ""})`;
          }
        } else if (c.type === "model") {
          meta += c.modelConfig?.bindSession ? "(session)" : "(provider/model)";
        } else if (c.type === "composer") {
          meta += `(target=${c.composerConfig?.target ?? "session"})`;
        } else if (c.type === "session") {
          meta += c.sessionConfig?.multi ? "(multi)" : `(group=${c.sessionConfig?.groupBy ?? "status"})`;
        }
        lines.push(`  --${c.key} [${meta}] = ${JSON.stringify(val)}  # ${c.label}`);
      }
    }

    const extraStateKeys = Object.keys(bucket.state).filter(
      (k) => !schema.controls.some((c) => c.key === k),
    );
    if (extraStateKeys.length > 0) {
      lines.push("", "Extra State:");
      for (const k of extraStateKeys) {
        lines.push(`  ${k} = ${JSON.stringify(bucket.state[k])}`);
      }
    }
  }

  if (want("data") && dataKeys.length > 0) {
    lines.push("", "Data Sources (use `<panel> refresh [key]`):");
    for (const k of dataKeys) {
      const val = bucket.data[k];
      const preview = val ? val.split("\n")[0].slice(0, 80) : "(not loaded)";
      lines.push(`  data.${k} = ${JSON.stringify(preview)}`);
    }
  }

  if (want("outputs") && schema.outputs.length > 0) {
    lines.push("", "Outputs (use `<panel> push #id <value>`):");
    for (const o of schema.outputs) {
      const bind = o.from ? ` from=${o.from}` : "";
      const ch = bucket.outputs[o.id];
      const stateTag = ch?.running ? " [running]" : ch?.text ? ` [${ch.text.length} chars]` : "";
      lines.push(`  #${o.id} [view=${o.view}${bind}]${o.title ? ` — ${o.title}` : ""}${stateTag}`);
    }
  }

  if (want("actions") && (runnableActionCount > 0 || uiOnlyActions.length > 0)) {
    if (runnableActionCount > 0) {
      lines.push("", "Actions (use `<panel> run <id>`):");
      for (const a of runnableNamed) {
        const labelNote = a.labels.length > 0 ? ` (${a.labels.join(" / ")})` : "";
        const confirmNote = a.def.confirm ? " [confirm]" : "";
        lines.push(`  ${a.id}${labelNote}${confirmNote}`);
      }
      for (const b of runnableInline) {
        const confirmNote = b.confirm ? " [confirm]" : "";
        const labelNote = b.label.trim().toLowerCase() !== b.id.toLowerCase() ? ` (${b.label})` : "";
        lines.push(`  ${b.id}${labelNote} [${describeInlineStepBrief(b.step)}]${confirmNote}`);
      }
    }
    if (uiOnlyActions.length > 0) {
      lines.push(
        "",
        `UI-only Sidebar Buttons (${uiOnlyActions.length}, click in sidebar): ${uiOnlyActions.join(", ")}`,
      );
    }
  }

  if (want("presets") && parsed.presets.length > 0) {
    lines.push("", "Presets (use `<panel> preset load|save|rename|delete <name>`):");
    for (const preset of parsed.presets) {
      const keys = Object.keys(preset.values);
      const desc = preset.description ? ` — ${preset.description}` : "";
      lines.push(`  ${preset.name} (${keys.length} keys: ${keys.join(", ") || "none"})${desc}`);
    }
  }

  return lines.join("\n");
}

function summarizeInline(raw: string, maxLen = 140): string {
  const oneLine = raw.replace(/\s+/g, " ").trim();
  if (!oneLine) return "";
  return oneLine.length > maxLen ? `${oneLine.slice(0, maxLen - 1)}…` : oneLine;
}

async function syncTimelineStatus(
  input: ExecuteVirtualCliInput,
  entryId: string,
  data: SideDeckTimelineData,
): Promise<void> {
  if (!input.syncToChat || !input.agentId || !input.timeline) return;
  try {
    await input.timeline.appendTimeline(input.agentId, entryId, data);
  } catch {
    // Non-fatal if timeline append fails
  }
}

export async function executeVirtualCli(
  input: ExecuteVirtualCliInput,
): Promise<ExecuteVirtualCliResult> {
  let timelinePosted = false;
  const wrappedTimeline: TimelineAppender | undefined = input.timeline
    ? {
        async appendTimeline(agentId, entryId, data) {
          timelinePosted = true;
          await input.timeline!.appendTimeline(agentId, entryId, data);
        },
      }
    : undefined;

  const res = await executeVirtualCliInner({
    ...input,
    timeline: wrappedTimeline,
  });
  if (input.actor === "slash" && !res.ok && !timelinePosted) {
    await syncTimelineStatus(input, `sidedeck-cli-err-${Date.now()}`, {
      title: "SideDeck CLI Error",
      body: res.text,
      tone: "danger",
      panelName: res.panelPath ? path.basename(res.panelPath, ".panel") : undefined,
      command: `/deck ${input.command.trim()}`.trim(),
    });
  }
  return res;
}

async function executeVirtualCliInner(
  input: ExecuteVirtualCliInput,
): Promise<ExecuteVirtualCliResult> {
  const rawCommand = input.command.trim();
  const tokens = tokenizeVirtualCli(rawCommand);

  if (tokens.length === 0 || tokens[0] === "help" || tokens[0] === "--help" || tokens[0] === "-h") {
    const text = formatGlobalHelp();
    if (input.actor === "slash") {
      await syncTimelineStatus(input, `sidedeck-cli-${Date.now()}`, {
        title: "SideDeck CLI",
        body: `\`\`\`text\n${text}\n\`\`\``,
        tone: "info",
        command: `/deck ${rawCommand || "help"}`.trim(),
      });
    }
    return { ok: true, text };
  }

  const discovered = await discoverAllPanels(input.workspaceDir, input.configuredGlobalDir);
  const panels = discovered.panels;

  if (tokens[0] === "ls" || tokens[0] === "list") {
    if (panels.length === 0) {
      const text = "No .panel files found in this workspace or global panels directory.";
      if (input.actor === "slash") {
        await syncTimelineStatus(input, `sidedeck-cli-${Date.now()}`, {
          title: "SideDeck Panels",
          body: text,
          tone: "neutral",
          command: "/deck ls",
        });
      }
      return { ok: true, text, structured: { panels: [] } };
    }
    const lines = panels.map((p) => {
      const parsed = parsePanelDocument(p.content);
      const activeMark = p.id === input.activePanelId ? " *" : "";
      const title = parsed.meta.title ? ` — ${parsed.meta.title}` : "";
      return `- ${p.name} [${p.scope}] (${p.relativePath})${title}${activeMark}`;
    });
    const text = `Available SideDeck panels (${panels.length}):\n${lines.join("\n")}`;
    if (input.actor === "slash") {
      await syncTimelineStatus(input, `sidedeck-cli-${Date.now()}`, {
        title: `SideDeck Panels (${panels.length})`,
        body: lines.join("\n"),
        tone: "info",
        command: "/deck ls",
      });
    }
    return {
      ok: true,
      text,
      structured: {
        panels: panels.map((p) => ({
          id: p.id,
          name: p.name,
          scope: p.scope,
          relativePath: p.relativePath,
          path: p.path,
        })),
      },
    };
  }

  // Parse `<panel> <verb> ...` OR `<verb> [panel] ...` OR `<panel> <actionId> ...`
  let panel: PanelFileRecord | null = null;
  let verb = "";
  let args: string[] = [];

  const firstLower = tokens[0].toLowerCase();
  if (KNOWN_VERBS.has(firstLower)) {
    verb = firstLower;
    const rest = tokens.slice(1);
    if (rest.length > 0) {
      const maybePanel = matchPanelByToken(panels, rest[0]);
      if (maybePanel) {
        panel = maybePanel;
        args = rest.slice(1);
      } else {
        panel = selectDefaultPanel(panels, input.activePanelId);
        args = rest;
      }
    } else {
      panel = selectDefaultPanel(panels, input.activePanelId);
      args = [];
    }
  } else {
    const matched = matchPanelByToken(panels, tokens[0]);
    if (matched) {
      panel = matched;
      if (tokens.length === 1) {
        verb = "inspect";
        args = [];
      } else {
        const secondLower = tokens[1].toLowerCase();
        if (KNOWN_VERBS.has(secondLower)) {
          verb = secondLower;
          args = tokens.slice(2);
        } else {
          // Shorthand `<panel> <actionId> [--flags...]`
          verb = "run";
          args = tokens.slice(1);
        }
      }
    } else {
      // Maybe omitted panel name and passed `<actionId>` directly?
      panel = selectDefaultPanel(panels, input.activePanelId);
      if (panel) {
        const parsedCheck = parsePanelDocument(panel.content);
        const schemaCheck = collectPanelSchema(parsedCheck);
        const matchesAction =
          Object.prototype.hasOwnProperty.call(parsedCheck.actions, tokens[0]) ||
          schemaCheck.inlineButtons.some((b) => b.id === tokens[0] || b.label === tokens[0]);
        if (matchesAction) {
          verb = "run";
          args = tokens;
        }
      }
      if (!verb) {
        const available = panels.map((p) => p.name).join(", ") || "(none)";
        return {
          ok: false,
          text: `Unknown command or panel "${tokens[0]}". Available panels: ${available}. Run "ls" or "help".`,
        };
      }
    }
  }

  if (!panel) {
    return {
      ok: false,
      text: "No .panel file found in this workspace. Create a .panel file first or run `ls`.",
    };
  }

  const parsed = parsePanelDocument(panel.content);
  const schema = collectPanelSchema(parsed);
  const runtimeScope = parsed.meta.runtime ?? "workspace";
  const resolvedWorkspaceId = input.workspaceId ?? input.agentMeta?.workspaceId ?? null;
  const workspaceBucketKey = resolvedWorkspaceId
    ? `workspace:${resolvedWorkspaceId}`
    : input.workspaceDir
      ? `workspace-dir:${path.resolve(input.workspaceDir)}`
      : input.sessionKey;
  const bucketSessionKey =
    runtimeScope === "session" ? input.sessionKey : workspaceBucketKey;
  const activityTargetKey = input.agentId ? `agent:${input.agentId}` : bucketSessionKey;

  input.hub.ensureDefaults(bucketSessionKey, panel.id, parsed.initialState);
  const bucket = input.hub.getBucket(bucketSessionKey, panel.id);

  // Normalize verb aliases
  if (verb === "-h" || verb === "--help" || verb === "help" || verb === "info" || verb === "inspect") {
    const sections = parseInspectSections(args);
    const text = formatPanelInspect(panel, parsed, schema, bucket, sections);
    if (input.actor === "slash") {
      await syncTimelineStatus(input, `sidedeck-cli-${Date.now()}`, {
        title: `${parsed.meta.title || panel.name} — Schema`,
        body: `\`\`\`text\n${text}\n\`\`\``,
        tone: "info",
        panelName: panel.name,
        command: `/deck ${rawCommand}`,
      });
    }
    return {
      ok: true,
      text,
      panelId: panel.id,
      panelPath: panel.path,
      structured: {
        panel: { id: panel.id, name: panel.name, title: parsed.meta.title, path: panel.path },
        state: bucket.state,
        data: bucket.data,
        controls: schema.controls.map((c) => ({
          key: c.key,
          label: c.label,
          type: c.type,
          value: bucket.state[c.key] ?? c.defaultValue ?? null,
          options: c.options,
          min: c.min,
          max: c.max,
        })),
        outputs: schema.outputs,
        actions: [
          ...schema.namedActions.map((a) => ({
            id: a.id,
            labels: a.labels,
            confirm: Boolean(a.def.confirm),
            uiOnly: a.uiOnly,
          })),
          ...schema.inlineButtons.map((b) => ({
            id: b.id,
            labels: [b.label],
            confirm: Boolean(b.confirm),
            uiOnly: b.uiOnly,
          })),
        ],
        presets: parsed.presets,
      },
    };
  }

  if (verb === "state" || verb === "get") {
    const keyFilter = args[0]?.trim();
    if (keyFilter) {
      const clean = keyFilter.replace(/^state\./, "");
      if (keyFilter.startsWith("data.")) {
        const dk = keyFilter.slice("data.".length);
        const val = bucket.data[dk];
        return {
          ok: true,
          text: val !== undefined ? val : `(data.${dk} is empty)`,
          panelId: panel.id,
          panelPath: panel.path,
          structured: { key: keyFilter, value: val ?? null },
        };
      }
      const { key } = resolveControlKey(clean, schema, parsed);
      const val = bucket.state[key];
      return {
        ok: true,
        text: `${key} = ${JSON.stringify(val ?? null)}`,
        panelId: panel.id,
        panelPath: panel.path,
        structured: { key, value: val ?? null },
      };
    }

    const payload = {
      panel: panel.name,
      state: bucket.state,
      data: bucket.data,
      outputs: Object.fromEntries(
        Object.entries(bucket.outputs).map(([id, ch]) => [
          id,
          { running: ch.running, exitCode: ch.exitCode, chars: ch.text.length, preview: summarizeInline(ch.text, 100) },
        ]),
      ),
    };
    const text = JSON.stringify(payload, null, 2);
    if (input.actor === "slash") {
      await syncTimelineStatus(input, `sidedeck-cli-${Date.now()}`, {
        title: `${parsed.meta.title || panel.name} — State`,
        body: `\`\`\`json\n${text}\n\`\`\``,
        tone: "info",
        panelName: panel.name,
        command: `/deck ${rawCommand}`,
      });
    }
    return { ok: true, text, panelId: panel.id, panelPath: panel.path, structured: payload };
  }

  if (verb === "preset" || verb === "presets") {
    const sub = (args[0] ?? "list").trim().toLowerCase();
    const rest = args.slice(1);
    const findPreset = (rawName: string) => {
      const q = rawName.trim();
      if (!q) return null;
      return (
        parsed.presets.find((p) => p.name === q) ??
        parsed.presets.find((p) => p.name.toLowerCase() === q.toLowerCase()) ??
        null
      );
    };

    if (sub === "list" || sub === "ls") {
      if (parsed.presets.length === 0) {
        const text = `No saved presets in ${panel.name}. Use \`${panel.name} preset save <name>\` to create one.`;
        if (input.actor === "slash") {
          await syncTimelineStatus(input, `sidedeck-cli-${Date.now()}`, {
            title: `${parsed.meta.title || panel.name} — Presets`,
            body: text,
            tone: "neutral",
            panelName: panel.name,
            command: `/deck ${rawCommand}`,
          });
        }
        return {
          ok: true,
          text,
          panelId: panel.id,
          panelPath: panel.path,
          structured: { panel: panel.name, presets: [] },
        };
      }
      const lines = parsed.presets.map((p) => {
        const pairs = Object.entries(p.values)
          .map(([k, v]) => `${k}=${JSON.stringify(v)}`)
          .join(", ");
        const desc = p.description ? ` — ${p.description}` : "";
        return `- ${p.name}${desc} (${Object.keys(p.values).length}): ${pairs}`;
      });
      const text = `Saved presets in ${panel.name} (${parsed.presets.length}):\n${lines.join("\n")}`;
      if (input.actor === "slash") {
        await syncTimelineStatus(input, `sidedeck-cli-${Date.now()}`, {
          title: `${parsed.meta.title || panel.name} — Presets (${parsed.presets.length})`,
          body: lines.join("\n"),
          tone: "info",
          panelName: panel.name,
          command: `/deck ${rawCommand}`,
        });
      }
      return {
        ok: true,
        text,
        panelId: panel.id,
        panelPath: panel.path,
        structured: { panel: panel.name, presets: parsed.presets },
      };
    }

    if (sub === "load" || sub === "apply" || sub === "use") {
      const targetName = rest.join(" ").trim();
      if (!targetName) {
        return {
          ok: false,
          text: `Usage: ${panel.name} preset load <name>. Available: ${parsed.presets.map((p) => p.name).join(", ") || "(none)"}`,
        };
      }
      const preset = findPreset(targetName);
      if (!preset) {
        return {
          ok: false,
          text: `Preset "${targetName}" not found in ${panel.name}. Available: ${parsed.presets.map((p) => p.name).join(", ") || "(none)"}`,
        };
      }
      const patchKeys = Object.keys(preset.values);
      if (patchKeys.length > 0) {
        input.hub.patchState(bucketSessionKey, panel.id, preset.values);
      }
      const summaryPairs = patchKeys
        .map((k) => `${k}=${JSON.stringify(preset.values[k])}`)
        .join(", ");
      const act = input.hub.startActivity({
        sessionKey: bucketSessionKey,
        agentId: input.agentId ?? null,
        panelId: panel.id,
        panelName: panel.name,
        panelPath: panel.path,
        actor: input.actor,
        command: rawCommand,
        summary: `Applied preset "${preset.name}" (${patchKeys.length} keys)`,
        status: "success",
      });
      await syncTimelineStatus(input, `sidedeck-op-${act.id}`, {
        title: `SideDeck · Preset "${preset.name}"`,
        body: summaryPairs
          ? `Applied preset \`${preset.name}\`: \`${summaryPairs}\``
          : `Applied preset \`${preset.name}\`.`,
        tone: "success",
        panelName: panel.name,
        command: rawCommand,
      });
      return {
        ok: true,
        text: `Applied preset "${preset.name}" to ${panel.name}: ${summaryPairs || "(empty)"}`,
        panelId: panel.id,
        panelPath: panel.path,
        structured: { panel: panel.name, preset },
      };
    }

    if (sub === "save" || sub === "update" || sub === "add" || sub === "create") {
      let saveMode: "changed" | "all" = "changed";
      let description: string | undefined;
      let explicitKeys: string[] | undefined;
      const explicitOverrides: Record<string, ScalarValue> = {};
      const positional: string[] = [];

      for (let i = 0; i < rest.length; i += 1) {
        const tok = rest[i];
        if (tok === "--all" || tok === "-a") {
          saveMode = "all";
          continue;
        }
        if (tok === "--changed") {
          saveMode = "changed";
          continue;
        }
        if (tok === "--desc" || tok === "--description" || tok === "-d") {
          if (i + 1 < rest.length) {
            description = rest[i + 1];
            i += 1;
          }
          continue;
        }
        if (tok.startsWith("--desc=")) {
          description = tok.slice("--desc=".length);
          continue;
        }
        if (tok.startsWith("--description=")) {
          description = tok.slice("--description=".length);
          continue;
        }
        if (tok === "--keys" || tok === "-k") {
          if (i + 1 < rest.length) {
            explicitKeys = rest[i + 1]
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean);
            i += 1;
          }
          continue;
        }
        if (tok.startsWith("--keys=")) {
          explicitKeys = tok
            .slice("--keys=".length)
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean);
          continue;
        }
        const eqIdx = tok.indexOf("=");
        if (eqIdx > 0 && positional.length > 0) {
          const { key, control } = resolveControlKey(tok.slice(0, eqIdx), schema, parsed);
          const coerced = coerceControlValue(tok.slice(eqIdx + 1), control);
          if (!coerced.ok) {
            return { ok: false, text: coerced.error };
          }
          explicitOverrides[key] = coerced.value;
          continue;
        }
        positional.push(tok);
      }

      const presetName = positional.join(" ").trim();
      if (!presetName) {
        return {
          ok: false,
          text: `Usage: ${panel.name} preset save <name> [--all] [--desc "..."] [--keys k1,k2]`,
        };
      }

      const existing = findPreset(presetName);
      const effectiveState: Record<string, ScalarValue> = {
        ...bucket.state,
        ...explicitOverrides,
      };
      const definedOrderedKeys = Array.from(
        new Set([
          ...schema.controls.map((c) => c.key),
          ...Object.keys(parsed.initialState),
        ]),
      );

      let valuesToSave: Record<string, ScalarValue>;
      if (explicitKeys && explicitKeys.length > 0) {
        const resolvedKeys = explicitKeys.map((k) => resolveControlKey(k, schema, parsed).key);
        valuesToSave = computePresetValues(effectiveState, parsed.initialState, "all", resolvedKeys);
      } else if (Object.keys(explicitOverrides).length > 0 && saveMode === "changed") {
        const diffVals = computePresetValues(
          effectiveState,
          parsed.initialState,
          "changed",
          definedOrderedKeys,
        );
        valuesToSave = { ...diffVals, ...explicitOverrides };
      } else {
        valuesToSave = computePresetValues(
          effectiveState,
          parsed.initialState,
          saveMode,
          definedOrderedKeys,
        );
        if (Object.keys(valuesToSave).length === 0) {
          valuesToSave = computePresetValues(
            effectiveState,
            parsed.initialState,
            "all",
            definedOrderedKeys,
          );
        }
      }

      const finalDesc = description !== undefined ? description : existing?.description;
      const saved = await savePanelPreset({
        workspaceDir: input.workspaceDir,
        configuredGlobalDir: input.configuredGlobalDir,
        panelPath: panel.path,
        name: existing ? existing.name : presetName,
        description: finalDesc,
        values: valuesToSave,
      });

      const savedKeys = Object.keys(valuesToSave);
      const act = input.hub.startActivity({
        sessionKey: bucketSessionKey,
        agentId: input.agentId ?? null,
        panelId: panel.id,
        panelName: panel.name,
        panelPath: panel.path,
        actor: input.actor,
        command: rawCommand,
        summary: `${existing ? "Updated" : "Saved"} preset "${existing ? existing.name : presetName}" (${savedKeys.length} keys)`,
        status: "success",
      });
      await syncTimelineStatus(input, `sidedeck-op-${act.id}`, {
        title: `SideDeck · ${existing ? "Updated" : "Saved"} Preset`,
        body: `${existing ? "Updated" : "Saved"} \`${existing ? existing.name : presetName}\` (${savedKeys.length} keys: \`${savedKeys.join(", ")}\`) in \`${panel.relativePath}\`.`,
        tone: "success",
        panelName: panel.name,
        command: rawCommand,
      });

      return {
        ok: true,
        text: `${existing ? "Updated" : "Saved"} preset "${existing ? existing.name : presetName}" in ${panel.relativePath} (${savedKeys.length} keys: ${savedKeys.join(", ") || "none"}).`,
        panelId: panel.id,
        panelPath: panel.path,
        structured: {
          panel: panel.name,
          preset: {
            name: existing ? existing.name : presetName,
            description: finalDesc,
            values: valuesToSave,
          },
          totalPresets: saved.presets.length,
        },
      };
    }

    if (sub === "rename" || sub === "mv") {
      if (rest.length < 2) {
        return {
          ok: false,
          text: `Usage: ${panel.name} preset rename <oldName> <newName>`,
        };
      }
      const oldName = rest[0].trim();
      const newName = rest.slice(1).join(" ").trim();
      const existing = findPreset(oldName);
      if (!existing) {
        return {
          ok: false,
          text: `Preset "${oldName}" not found in ${panel.name}. Available: ${parsed.presets.map((p) => p.name).join(", ") || "(none)"}`,
        };
      }
      if (!newName) {
        return { ok: false, text: "New preset name cannot be empty." };
      }
      const saved = await savePanelPreset({
        workspaceDir: input.workspaceDir,
        configuredGlobalDir: input.configuredGlobalDir,
        panelPath: panel.path,
        name: newName,
        previousName: existing.name,
        description: existing.description,
        values: existing.values,
      });
      const act = input.hub.startActivity({
        sessionKey: bucketSessionKey,
        agentId: input.agentId ?? null,
        panelId: panel.id,
        panelName: panel.name,
        panelPath: panel.path,
        actor: input.actor,
        command: rawCommand,
        summary: `Renamed preset "${existing.name}" -> "${newName}"`,
        status: "success",
      });
      await syncTimelineStatus(input, `sidedeck-op-${act.id}`, {
        title: `SideDeck · Renamed Preset`,
        body: `Renamed \`${existing.name}\` → \`${newName}\` in \`${panel.relativePath}\`.`,
        tone: "success",
        panelName: panel.name,
        command: rawCommand,
      });
      return {
        ok: true,
        text: `Renamed preset "${existing.name}" -> "${newName}" in ${panel.relativePath}.`,
        panelId: panel.id,
        panelPath: panel.path,
        structured: { panel: panel.name, presets: saved.presets },
      };
    }

    if (sub === "delete" || sub === "rm" || sub === "remove" || sub === "del") {
      const targetName = rest.join(" ").trim();
      if (!targetName) {
        return {
          ok: false,
          text: `Usage: ${panel.name} preset delete <name>`,
        };
      }
      const existing = findPreset(targetName);
      if (!existing) {
        return {
          ok: false,
          text: `Preset "${targetName}" not found in ${panel.name}. Available: ${parsed.presets.map((p) => p.name).join(", ") || "(none)"}`,
        };
      }
      const deleted = await deletePanelPreset({
        workspaceDir: input.workspaceDir,
        configuredGlobalDir: input.configuredGlobalDir,
        panelPath: panel.path,
        name: existing.name,
      });
      const act = input.hub.startActivity({
        sessionKey: bucketSessionKey,
        agentId: input.agentId ?? null,
        panelId: panel.id,
        panelName: panel.name,
        panelPath: panel.path,
        actor: input.actor,
        command: rawCommand,
        summary: `Deleted preset "${existing.name}"`,
        status: "success",
      });
      await syncTimelineStatus(input, `sidedeck-op-${act.id}`, {
        title: `SideDeck · Deleted Preset`,
        body: `Deleted preset \`${existing.name}\` from \`${panel.relativePath}\`.`,
        tone: "neutral",
        panelName: panel.name,
        command: rawCommand,
      });
      return {
        ok: true,
        text: `Deleted preset "${existing.name}" from ${panel.relativePath}.`,
        panelId: panel.id,
        panelPath: panel.path,
        structured: { panel: panel.name, removed: deleted.removed, presets: deleted.presets },
      };
    }

    return {
      ok: false,
      text: `Unknown preset subcommand "${sub}". Use: list, load <name>, save <name> [--all] [--desc "..."], rename <old> <new>, delete <name>.`,
    };
  }

  if (verb === "focus" || verb === "open") {
    input.hub.requestFocus(bucketSessionKey, {
      panelId: panel.id,
      panelPath: panel.path,
      panelName: panel.name,
      agentId: input.agentId ?? null,
    });
    const act = input.hub.startActivity({
      sessionKey: bucketSessionKey,
      agentId: input.agentId ?? null,
      panelId: panel.id,
      panelName: panel.name,
      panelPath: panel.path,
      actor: input.actor,
      command: rawCommand,
      summary: `Focused panel ${panel.name}`,
      status: "success",
      focusRequested: true,
    });
    await syncTimelineStatus(input, `sidedeck-op-${act.id}`, {
      title: `SideDeck · ${parsed.meta.title || panel.name}`,
      body: `Focused panel \`${panel.relativePath}\`.`,
      tone: "info",
      panelName: panel.name,
      command: rawCommand,
    });
    return {
      ok: true,
      text: `Focused panel "${panel.name}" (${panel.relativePath}).`,
      panelId: panel.id,
      panelPath: panel.path,
      focusRequested: true,
    };
  }

  if (verb === "set") {
    const patch: Record<string, ScalarValue> = {};
    let focus = false;
    for (let i = 0; i < args.length; i += 1) {
      const tok = args[i];
      if (tok === "--focus") {
        focus = true;
        continue;
      }
      const eq = tok.indexOf("=");
      let rawKey = "";
      let rawVal = "";
      if (eq !== -1) {
        rawKey = tok.slice(0, eq);
        rawVal = tok.slice(eq + 1);
      } else if (tok.startsWith("--") && i + 1 < args.length) {
        rawKey = tok;
        rawVal = args[i + 1];
        i += 1;
      } else if (i + 1 < args.length) {
        rawKey = tok;
        rawVal = args[i + 1];
        i += 1;
      } else {
        return {
          ok: false,
          text: `Invalid set argument "${tok}". Use key=value (e.g. "${panel.name} set img_quality=high").`,
        };
      }

      const { key, control } = resolveControlKey(rawKey, schema, parsed);
      const coerced = coerceControlValue(rawVal, control);
      if (!coerced.ok) {
        return { ok: false, text: coerced.error };
      }
      assignControlValueToPatch(patch, key, coerced.value, control);
    }

    const keys = Object.keys(patch);
    if (keys.length === 0) {
      return { ok: false, text: `Nothing to set. Usage: ${panel.name} set key=value ...` };
    }

    input.hub.patchState(bucketSessionKey, panel.id, patch);
    if (focus) {
      input.hub.requestFocus(bucketSessionKey, {
        panelId: panel.id,
        panelPath: panel.path,
        panelName: panel.name,
        agentId: input.agentId ?? null,
      });
    }

    const summaryPairs = keys.map((k) => `${k}=${JSON.stringify(patch[k])}`).join(", ");
    const act = input.hub.startActivity({
      sessionKey: bucketSessionKey,
      agentId: input.agentId ?? null,
      panelId: panel.id,
      panelName: panel.name,
      panelPath: panel.path,
      actor: input.actor,
      command: rawCommand,
      summary: `Updated ${summaryPairs}`,
      status: "success",
      focusRequested: focus,
    });
    await syncTimelineStatus(input, `sidedeck-op-${act.id}`, {
      title: `SideDeck · ${parsed.meta.title || panel.name}`,
      body: `Updated state: \`${summaryPairs}\``,
      tone: "success",
      panelName: panel.name,
      command: rawCommand,
    });

    return {
      ok: true,
      text: `Updated ${panel.name}: ${summaryPairs}`,
      panelId: panel.id,
      panelPath: panel.path,
      focusRequested: focus,
      structured: { panel: panel.name, updated: patch },
    };
  }

  if (verb === "push" || verb === "output" || verb === "show") {
    let append = false;
    let explicitFocus: boolean | null = null;
    const positional: string[] = [];

    for (const tok of args) {
      if (tok === "--append" || tok === "-a") {
        append = true;
      } else if (tok === "--focus" || tok === "-f") {
        explicitFocus = true;
      } else if (tok === "--no-focus") {
        explicitFocus = false;
      } else {
        positional.push(tok);
      }
    }

    if (positional.length === 0) {
      const slots = schema.outputs.map((o) => `#${o.id}(${o.view})`).join(", ") || "(none)";
      return {
        ok: false,
        text: `Usage: ${panel.name} push <#outputId> <content...>. Defined outputs: ${slots}`,
      };
    }

    let outputId = "default";
    let contentParts: string[];
    if (positional[0].startsWith("#")) {
      outputId = positional[0].slice(1).trim() || "default";
      contentParts = positional.slice(1);
    } else if (
      positional.length >= 2 &&
      schema.outputs.some((o) => o.id === positional[0])
    ) {
      outputId = positional[0];
      contentParts = positional.slice(1);
    } else {
      // Auto-route when #outputId is omitted: match media type (image/video/audio) to the matching :::output view!
      const candidateContent = positional.join(" ").trim();
      const firstLine = candidateContent.split("\n")[0]?.trim() ?? "";
      const matchedMediaSlot = looksLikeMediaSource(firstLine)
        ? (() => {
            const mediaKind = detectMediaKind(firstLine, "auto");
            return (
              schema.outputs.find((o) => o.view === mediaKind && !o.from) ??
              schema.outputs.find((o) => o.view === "media" && !o.from) ??
              schema.outputs.find((o) => o.view === mediaKind)
            );
          })()
        : undefined;

      if (matchedMediaSlot) {
        outputId = matchedMediaSlot.id;
        contentParts = positional;
      } else if (schema.outputs.length === 1) {
        outputId = schema.outputs[0].id;
        contentParts = positional;
      } else {
        outputId = positional[0];
        contentParts = positional.slice(1);
      }
    }

    const content = contentParts.join(" ").trim();
    if (!content) {
      return {
        ok: false,
        text: `Empty content for #${outputId}. Usage: ${panel.name} push #${outputId} <text|path|url>`,
      };
    }

    const slot = schema.outputs.find((o) => o.id === outputId);
    const isMediaSlot =
      slot?.view === "image" ||
      slot?.view === "video" ||
      slot?.view === "audio" ||
      slot?.view === "media";
    const shouldFocus = explicitFocus !== null ? explicitFocus : isMediaSlot;

    input.hub.setOutputText(bucketSessionKey, panel.id, outputId, content, {
      append,
      command: `sidedeck ${rawCommand}`,
    });
    if (shouldFocus) {
      input.hub.requestFocus(bucketSessionKey, {
        panelId: panel.id,
        panelPath: panel.path,
        panelName: panel.name,
        outputId,
        agentId: input.agentId ?? null,
      });
    }

    const preview = summarizeInline(content, 110);
    const act = input.hub.startActivity({
      sessionKey: bucketSessionKey,
      agentId: input.agentId ?? null,
      panelId: panel.id,
      panelName: panel.name,
      panelPath: panel.path,
      actor: input.actor,
      command: rawCommand,
      summary: `Pushed to #${outputId}: ${preview}`,
      status: "success",
      outputId,
      focusRequested: shouldFocus,
    });
    await syncTimelineStatus(input, `sidedeck-op-${act.id}`, {
      title: `SideDeck · #${outputId}${slot?.title ? ` (${slot.title})` : ""}`,
      body: append ? `Appended to \`#${outputId}\`: \`${preview}\`` : `Pushed to \`#${outputId}\`: \`${preview}\``,
      tone: "success",
      panelName: panel.name,
      command: rawCommand,
    });

    return {
      ok: true,
      text: `Pushed ${content.length} chars to ${panel.name} #${outputId}${slot ? ` (${slot.view})` : ""}${shouldFocus ? " [focused]" : ""}.`,
      panelId: panel.id,
      panelPath: panel.path,
      focusRequested: shouldFocus,
      structured: { panel: panel.name, outputId, view: slot?.view ?? "text", focused: shouldFocus },
    };
  }

  if (verb === "clear") {
    const rawId = args[0]?.replace(/^#/, "").trim();
    if (!rawId) {
      return { ok: false, text: `Usage: ${panel.name} clear <#outputId>` };
    }
    input.hub.clearOutput(bucketSessionKey, panel.id, rawId);
    const act = input.hub.startActivity({
      sessionKey: bucketSessionKey,
      agentId: input.agentId ?? null,
      panelId: panel.id,
      panelName: panel.name,
      panelPath: panel.path,
      actor: input.actor,
      command: rawCommand,
      summary: `Cleared #${rawId}`,
      status: "success",
      outputId: rawId,
    });
    await syncTimelineStatus(input, `sidedeck-op-${act.id}`, {
      title: `SideDeck · ${parsed.meta.title || panel.name}`,
      body: `Cleared output \`#${rawId}\`.`,
      tone: "neutral",
      panelName: panel.name,
      command: rawCommand,
    });
    return {
      ok: true,
      text: `Cleared ${panel.name} #${rawId}.`,
      panelId: panel.id,
      panelPath: panel.path,
    };
  }

  if (verb === "refresh") {
    const targetKeys = args
      .flatMap((t) => t.split(","))
      .map((s) => s.trim())
      .filter(Boolean);
    const entries = Object.entries(parsed.dataSources).filter(
      ([k, def]) => Boolean(def.command) && (targetKeys.length === 0 || targetKeys.includes(k)),
    );
    if (entries.length === 0) {
      return {
        ok: false,
        text: `No matching data sources in ${panel.name}. Defined: ${Object.keys(parsed.dataSources).join(", ") || "(none)"}`,
      };
    }

    const act = input.hub.startActivity({
      sessionKey: bucketSessionKey,
      agentId: input.agentId ?? null,
      panelId: panel.id,
      panelName: panel.name,
      panelPath: panel.path,
      actor: input.actor,
      command: rawCommand,
      summary: `Refreshing ${entries.map(([k]) => k).join(", ")}...`,
      status: "running",
    });

    const startedAt = Date.now();
    const updated: Record<string, string> = {};
    const errors: string[] = [];

    await Promise.all(
      entries.map(async ([key, def]) => {
        const curBucket = input.hub.getBucket(bucketSessionKey, panel.id);
        const ctx = buildServerEvalContext(panel, input.workspaceDir, curBucket, input.agentMeta);
        const cmd = interpolateTemplate(def.command, ctx).trim();
        if (!cmd) {
          input.hub.setData(bucketSessionKey, panel.id, key, "");
          updated[key] = "";
          return;
        }
        const cwd = def.cwd
          ? interpolateTemplate(def.cwd, ctx).trim() || ctx.cwd || input.workspaceDir
          : ctx.cwd || input.workspaceDir;
        try {
          const res = await runShellOnce({
            command: cmd,
            cwd,
            env: buildRuntimeEnv(ctx),
            timeoutMs: 15_000,
            signal: input.signal,
          });
          const val = (res.stdout || res.stderr).trim();
          input.hub.setData(bucketSessionKey, panel.id, key, val);
          updated[key] = val;
        } catch (err) {
          errors.push(`${key}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }),
    );

    const durationMs = Date.now() - startedAt;
    const ok = errors.length === 0;
    const summary = ok
      ? `Refreshed ${Object.keys(updated).join(", ")}`
      : `Refresh errors: ${errors.join("; ")}`;

    input.hub.updateActivity(activityTargetKey, act.id, {
      status: ok ? "success" : "error",
      summary,
    });
    await syncTimelineStatus(input, `sidedeck-op-${act.id}`, {
      title: `SideDeck · ${parsed.meta.title || panel.name}`,
      body: summary,
      tone: ok ? "success" : "danger",
      panelName: panel.name,
      command: rawCommand,
      durationMs,
    });

    const lines = Object.entries(updated).map(
      ([k, v]) => `  data.${k} = ${JSON.stringify(summarizeInline(v, 100))}`,
    );
    return {
      ok,
      text: `${summary}\n${lines.join("\n")}`.trim(),
      panelId: panel.id,
      panelPath: panel.path,
      structured: { updated, errors },
    };
  }

  if (verb === "run" || verb === "exec" || verb === "trigger") {
    let confirmed = false;
    let focus = false;
    const overrides: Array<{ rawKey: string; rawVal: string }> = [];
    const positional: string[] = [];

    for (let i = 0; i < args.length; i += 1) {
      const tok = args[i];
      if (tok === "--confirm" || tok === "-y") {
        confirmed = true;
        continue;
      }
      if (tok === "--focus" || tok === "-f") {
        focus = true;
        continue;
      }
      if (tok.startsWith("--")) {
        const eq = tok.indexOf("=");
        if (eq !== -1) {
          overrides.push({ rawKey: tok.slice(2, eq), rawVal: tok.slice(eq + 1) });
        } else if (i + 1 < args.length && !args[i + 1].startsWith("--")) {
          overrides.push({ rawKey: tok.slice(2), rawVal: args[i + 1] });
          i += 1;
        } else {
          overrides.push({ rawKey: tok.slice(2), rawVal: "true" });
        }
        continue;
      }
      positional.push(tok);
    }

    const actionTarget = positional[0]?.trim();
    if (!actionTarget) {
      const list = [
        ...schema.namedActions.map((a) => a.id),
        ...schema.inlineButtons.map((b) => b.id),
      ];
      return {
        ok: false,
        text: `Missing action name. Available actions in ${panel.name}: ${list.join(", ") || "(none)"}`,
      };
    }

    const namedEntry = schema.namedActions.find(
      (a) =>
        a.id === actionTarget ||
        a.id.toLowerCase() === actionTarget.toLowerCase() ||
        a.labels.some((l) => l === actionTarget),
    );
    const inlineEntry = !namedEntry
      ? schema.inlineButtons.find(
          (b) =>
            b.id === actionTarget ||
            b.id.toLowerCase() === actionTarget.toLowerCase() ||
            b.label === actionTarget,
        )
      : undefined;

    if (!namedEntry && !inlineEntry) {
      const list = [
        ...schema.namedActions.filter((a) => !a.uiOnly).map((a) => a.id),
        ...schema.inlineButtons.filter((b) => !b.uiOnly).map((b) => b.id),
      ];
      return {
        ok: false,
        text: `Action "${actionTarget}" not found in ${panel.name}. Available: ${list.join(", ") || "(none)"}`,
      };
    }

    const actionId = namedEntry ? namedEntry.id : inlineEntry!.id;
    const isUiOnly = namedEntry ? namedEntry.uiOnly : inlineEntry!.uiOnly;
    const confirmMsg = namedEntry ? namedEntry.def.confirm : inlineEntry!.confirm;
    const steps: ActionStep[] = namedEntry ? namedEntry.def.steps : [inlineEntry!.step];

    if (isUiOnly) {
      const kinds = Array.from(new Set(steps.map((s) => s.kind))).join("/");
      return {
        ok: false,
        text: `Action "${actionId}" in ${panel.name} only contains sidebar UI steps (${kinds}) and cannot be executed from the server CLI; click it in the SideDeck sidebar.`,
        panelId: panel.id,
        panelPath: panel.path,
        structured: { uiOnly: true, action: actionId },
      };
    }

    // Enforce confirmation guard for agent-initiated destructive/costly actions
    if (confirmMsg && input.actor === "agent" && !confirmed) {
      return {
        ok: false,
        text: `Action "${actionId}" in ${panel.name} requires confirmation: "${confirmMsg}". Ask the user to confirm first, then re-run with --confirm.`,
        panelId: panel.id,
        panelPath: panel.path,
        structured: { requiresConfirmation: true, action: actionId, confirmMessage: confirmMsg },
      };
    }

    // Apply any --control=val overrides first
    const appliedOverrides: Record<string, ScalarValue> = {};
    for (const ov of overrides) {
      const { key, control } = resolveControlKey(ov.rawKey, schema, parsed);
      const coerced = coerceControlValue(ov.rawVal, control);
      if (!coerced.ok) {
        return { ok: false, text: coerced.error };
      }
      assignControlValueToPatch(appliedOverrides, key, coerced.value, control);
    }
    if (Object.keys(appliedOverrides).length > 0) {
      input.hub.patchState(bucketSessionKey, panel.id, appliedOverrides);
    }

    const actionKey = `cli:${actionId}`;
    const startedAt = Date.now();
    input.hub.setActionRunning(bucketSessionKey, panel.id, actionKey, true);
    const act = input.hub.startActivity({
      sessionKey: bucketSessionKey,
      agentId: input.agentId ?? null,
      panelId: panel.id,
      panelName: panel.name,
      panelPath: panel.path,
      actor: input.actor,
      command: rawCommand,
      summary: `Running ${actionId}...`,
      status: "running",
      focusRequested: focus,
    });
    const timelineEntryId = `sidedeck-op-${act.id}`;
    await syncTimelineStatus(input, timelineEntryId, {
      title: `SideDeck · ${actionId} (running)`,
      body:
        Object.keys(appliedOverrides).length > 0
          ? `Overrides: \`${Object.entries(appliedOverrides)
              .map(([k, v]) => `${k}=${JSON.stringify(v)}`)
              .join(", ")}\``
          : "Executing action steps…",
      tone: "info",
      panelName: panel.name,
      command: rawCommand,
    });

    const stepLogs: string[] = [];
    let lastExitCode: number | null = 0;
    let lastOutputId: string | undefined;
    let shouldFocus = focus;
    let failed = false;

    try {
      for (const step of steps) {
        const curBucket = input.hub.getBucket(bucketSessionKey, panel.id);
        const ctx = buildServerEvalContext(panel, input.workspaceDir, curBucket, input.agentMeta);
        if (step.when && !evaluateTruthy(step.when, ctx)) {
          continue;
        }

        switch (step.kind) {
          case "sh": {
            const cmd = interpolateTemplate(step.command, ctx).trim();
            if (!cmd) break;
            const cwd = step.cwd
              ? interpolateTemplate(step.cwd, ctx).trim() || ctx.cwd || input.workspaceDir
              : ctx.cwd || input.workspaceDir;
            const env = buildRuntimeEnv(ctx);
            const timeoutMs = step.timeoutSec ? step.timeoutSec * 1000 : input.defaultTimeoutMs;

            let stdout = "";
            let exitCode: number | null = 0;
            let durationMs = 0;

            if (step.outputId) {
              lastOutputId = step.outputId;
              const slot = schema.outputs.find((o) => o.id === step.outputId);
              if (
                slot &&
                (slot.view === "image" ||
                  slot.view === "video" ||
                  slot.view === "audio" ||
                  slot.view === "media")
              ) {
                shouldFocus = true;
              }
              input.hub.startOutput(bucketSessionKey, panel.id, step.outputId, cmd);
              let collected = "";
              const shStart = Date.now();
              await streamShellExecution({
                command: cmd,
                cwd,
                env,
                timeoutMs,
                signal: input.signal ?? new AbortController().signal,
                push: async (ev) => {
                  if (ev.type === "chunk") {
                    collected += ev.text;
                    input.hub.appendOutput(bucketSessionKey, panel.id, step.outputId!, ev.text);
                  } else if (ev.type === "done") {
                    exitCode = ev.exitCode;
                    durationMs = ev.durationMs;
                  } else if (ev.type === "error") {
                    collected += `\n[Error] ${ev.message}\n`;
                    input.hub.appendOutput(
                      bucketSessionKey,
                      panel.id,
                      step.outputId!,
                      `\n[Error] ${ev.message}\n`,
                    );
                    exitCode = 1;
                    durationMs = Date.now() - shStart;
                  }
                },
              });
              input.hub.finishOutput(bucketSessionKey, panel.id, step.outputId, exitCode, durationMs);
              stdout = collected.trim();
            } else {
              const res = await runShellOnce({
                command: cmd,
                cwd,
                env,
                timeoutMs,
                signal: input.signal,
              });
              stdout = (res.stdout || res.stderr).trim();
              exitCode = res.exitCode;
              durationMs = res.durationMs;
              input.hub.setLastResult(bucketSessionKey, panel.id, stdout, exitCode);
            }

            lastExitCode = exitCode;
            if (step.saveAs) {
              input.hub.patchState(bucketSessionKey, panel.id, { [step.saveAs]: stdout });
            }
            if (step.pipeTo === "timeline" && input.agentId && input.timeline) {
              await input.timeline.appendTimeline(
                input.agentId,
                `sidedeck-sh-${Date.now().toString(36)}`,
                {
                  title: parsed.meta.title || panel.name,
                  body: stdout ? `\`\`\`\n${stdout.slice(0, 12000)}\n\`\`\`` : "(no output)",
                  tone: exitCode === 0 ? "success" : "danger",
                  panelName: panel.name,
                  command: cmd,
                  durationMs,
                  exitCode,
                },
              );
            }
            if (stdout) {
              stepLogs.push(stdout);
            }
            if (exitCode !== 0 && exitCode !== null) {
              failed = true;
            }
            break;
          }

          case "set": {
            const patch: Record<string, ScalarValue> = {};
            for (const [k, rawVal] of Object.entries(step.assignments)) {
              patch[k] = parseScalarLoose(interpolateTemplate(rawVal, ctx));
            }
            input.hub.patchState(bucketSessionKey, panel.id, patch);
            stepLogs.push(`set ${Object.entries(patch).map(([k, v]) => `${k}=${v}`).join(", ")}`);
            break;
          }

          case "refresh": {
            const targetSet = step.targets && step.targets.length > 0 ? new Set(step.targets) : null;
            const entries = Object.entries(parsed.dataSources).filter(
              ([k, def]) => Boolean(def.command) && (!targetSet || targetSet.has(k)),
            );
            await Promise.all(
              entries.map(async ([key, def]) => {
                const cmd = interpolateTemplate(def.command, ctx).trim();
                if (!cmd) return;
                const cwd = def.cwd
                  ? interpolateTemplate(def.cwd, ctx).trim() || ctx.cwd || input.workspaceDir
                  : ctx.cwd || input.workspaceDir;
                const res = await runShellOnce({
                  command: cmd,
                  cwd,
                  env: buildRuntimeEnv(ctx),
                  timeoutMs: 15_000,
                  signal: input.signal,
                });
                input.hub.setData(bucketSessionKey, panel.id, key, (res.stdout || res.stderr).trim());
              }),
            );
            stepLogs.push(`refreshed ${entries.map(([k]) => k).join(", ")}`);
            break;
          }

          case "timeline": {
            if (input.agentId && input.timeline) {
              const title = interpolateTemplate(step.title || panel.name, ctx).trim() || panel.name;
              const body = interpolateTemplate(step.body, ctx).trim();
              await input.timeline.appendTimeline(
                input.agentId,
                step.entryId || `sidedeck-act-${Date.now().toString(36)}`,
                {
                  title,
                  body,
                  tone: step.tone as TimelineTone,
                  panelName: panel.name,
                },
              );
              stepLogs.push(`timeline: ${title}`);
            }
            break;
          }

          case "toast": {
            const msg = interpolateTemplate(step.message, ctx).trim();
            if (msg) stepLogs.push(msg);
            break;
          }

          case "send":
          case "insert":
          case "open":
          case "agent": {
            stepLogs.push(`[skipped client-only step "${step.kind}" in server CLI mode]`);
            break;
          }
        }
      }

      if (shouldFocus) {
        input.hub.requestFocus(bucketSessionKey, {
          panelId: panel.id,
          panelPath: panel.path,
          panelName: panel.name,
          outputId: lastOutputId,
          agentId: input.agentId ?? null,
        });
      }

      const durationMs = Date.now() - startedAt;
      const combined = stepLogs.join("\n").trim();
      const preview = summarizeInline(combined, 120);
      const summary = failed
        ? `${actionId} failed (exit ${lastExitCode ?? 1})${preview ? `: ${preview}` : ""}`
        : `${actionId} completed${preview ? `: ${preview}` : ""}`;

      input.hub.updateActivity(activityTargetKey, act.id, {
        status: failed ? "error" : "success",
        summary,
        outputId: lastOutputId,
        focusRequested: shouldFocus,
      });
      await syncTimelineStatus(input, timelineEntryId, {
        title: `SideDeck · ${actionId}`,
        body: combined ? `\`\`\`\n${combined.slice(0, 2000)}\n\`\`\`` : summary,
        tone: failed ? "danger" : "success",
        panelName: panel.name,
        command: rawCommand,
        durationMs,
        exitCode: lastExitCode,
      });

      return {
        ok: !failed,
        text: combined || summary,
        panelId: panel.id,
        panelPath: panel.path,
        focusRequested: shouldFocus,
        structured: {
          panel: panel.name,
          action: actionId,
          exitCode: lastExitCode,
          durationMs,
          outputId: lastOutputId ?? null,
          overrides: appliedOverrides,
        },
      };
    } catch (err) {
      const durationMs = Date.now() - startedAt;
      const msg = err instanceof Error ? err.message : String(err);
      input.hub.updateActivity(activityTargetKey, act.id, {
        status: "error",
        summary: `${actionId} error: ${msg}`,
      });
      await syncTimelineStatus(input, timelineEntryId, {
        title: `SideDeck · ${actionId}`,
        body: `Error: ${msg}`,
        tone: "danger",
        panelName: panel.name,
        command: rawCommand,
        durationMs,
        exitCode: 1,
      });
      return {
        ok: false,
        text: `Failed to run "${actionId}": ${msg}`,
        panelId: panel.id,
        panelPath: panel.path,
      };
    } finally {
      input.hub.setActionRunning(bucketSessionKey, panel.id, actionKey, false);
    }
  }

  return {
    ok: false,
    text: `Unsupported command "${verb}". Run "help" for usage.`,
  };
}
