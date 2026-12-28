import { defineRpc, defineSettings, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

export const panelScopeSchema = z.enum(["workspace", "global"]);
export type PanelScope = z.infer<typeof panelScopeSchema>;

export const scalarValueSchema = z.union([z.string(), z.number(), z.boolean()]);
export type ScalarValue = z.infer<typeof scalarValueSchema>;

export const outputChannelStateSchema = z.object({
  text: z.string(),
  running: z.boolean(),
  exitCode: z.number().nullable(),
  durationMs: z.number().nullable(),
  command: z.string(),
  updatedAt: z.number(),
});
export type OutputChannelSnapshot = z.infer<typeof outputChannelStateSchema>;

export const sessionPanelRuntimeSchema = z.object({
  state: z.record(z.string(), scalarValueSchema),
  data: z.record(z.string(), z.string()),
  outputs: z.record(z.string(), outputChannelStateSchema),
  lastOutput: z.string(),
  lastExitCode: z.number().nullable(),
  runningActions: z.record(z.string(), z.boolean()),
});
export type SessionPanelRuntimeSnapshot = z.infer<typeof sessionPanelRuntimeSchema>;

export const panelActivityActorSchema = z.enum(["agent", "user", "slash"]);
export type PanelActivityActor = z.infer<typeof panelActivityActorSchema>;

export const panelActivityStatusSchema = z.enum(["running", "success", "error"]);
export type PanelActivityStatus = z.infer<typeof panelActivityStatusSchema>;

export const panelActivitySchema = z.object({
  id: z.string(),
  sessionKey: z.string(),
  agentId: z.string().nullable(),
  panelId: z.string(),
  panelName: z.string(),
  panelPath: z.string(),
  actor: panelActivityActorSchema,
  command: z.string(),
  summary: z.string(),
  status: panelActivityStatusSchema,
  startedAt: z.number(),
  finishedAt: z.number().nullable(),
  outputId: z.string().optional(),
  focusRequested: z.boolean().optional(),
});
export type PanelActivityRecord = z.infer<typeof panelActivitySchema>;

export const focusRequestSchema = z.object({
  id: z.number(),
  panelId: z.string(),
  panelPath: z.string(),
  panelName: z.string(),
  outputId: z.string().optional(),
  requestedAt: z.number(),
});
export type FocusRequest = z.infer<typeof focusRequestSchema>;

export const runtimeMutationSchema = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("ensure-defaults"),
    defaults: z.record(z.string(), scalarValueSchema),
  }),
  z.object({
    op: z.literal("patch-state"),
    patch: z.record(z.string(), scalarValueSchema),
  }),
  z.object({
    op: z.literal("set-data"),
    key: z.string(),
    value: z.string(),
  }),
  z.object({
    op: z.literal("patch-data"),
    patch: z.record(z.string(), z.string()),
  }),
  z.object({
    op: z.literal("set-output"),
    outputId: z.string(),
    channel: outputChannelStateSchema,
  }),
  z.object({
    op: z.literal("clear-output"),
    outputId: z.string(),
  }),
  z.object({
    op: z.literal("set-last-result"),
    lastOutput: z.string(),
    lastExitCode: z.number().nullable(),
  }),
  z.object({
    op: z.literal("set-action-running"),
    actionKey: z.string(),
    running: z.boolean(),
  }),
]);
export type RuntimeMutation = z.infer<typeof runtimeMutationSchema>;

export const panelFileSchema = z.object({
  id: z.string(),
  scope: panelScopeSchema,
  name: z.string(),
  path: z.string(),
  relativePath: z.string(),
  dir: z.string(),
  content: z.string(),
  mtimeMs: z.number(),
});
export type PanelFileRecord = z.infer<typeof panelFileSchema>;

export const panelPresetSchema = z.object({
  name: z.string(),
  description: z.string().optional(),
  values: z.record(z.string(), scalarValueSchema),
});
export type PanelPresetRecord = z.infer<typeof panelPresetSchema>;

export const savePanelPresetRpc = defineRpc({
  name: "panels.preset-save",
  input: z.object({
    workspaceDir: z.string(),
    panelPath: z.string(),
    name: z.string().min(1),
    previousName: z.string().optional(),
    description: z.string().optional(),
    values: z.record(z.string(), scalarValueSchema),
  }),
  output: z.object({
    ok: z.boolean(),
    presets: z.array(panelPresetSchema),
    mtimeMs: z.number(),
  }),
});

export const deletePanelPresetRpc = defineRpc({
  name: "panels.preset-delete",
  input: z.object({
    workspaceDir: z.string(),
    panelPath: z.string(),
    name: z.string().min(1),
  }),
  output: z.object({
    ok: z.boolean(),
    removed: z.boolean(),
    presets: z.array(panelPresetSchema),
    mtimeMs: z.number(),
  }),
});

export const listPanelsRpc = defineRpc({
  name: "panels.list",
  input: z.object({
    workspaceDir: z.string(),
  }),
  output: z.object({
    panels: z.array(panelFileSchema),
    globalDir: z.string(),
  }),
});

export const watchPanelsSub = defineSubscription({
  name: "panels.watch",
  input: z.object({
    workspaceDir: z.string(),
  }),
  event: z.object({
    panels: z.array(panelFileSchema),
    globalDir: z.string(),
    updatedAt: z.number(),
  }),
});

export const createStarterPanelRpc = defineRpc({
  name: "panels.create-starter",
  input: z.object({
    workspaceDir: z.string(),
    scope: panelScopeSchema,
    filename: z.string().optional(),
    locale: z.string().optional(),
  }),
  output: z.object({
    path: z.string(),
    created: z.boolean(),
  }),
});

export const mediaKindSchema = z.enum(["image", "video", "audio"]);
export type MediaKind = z.infer<typeof mediaKindSchema>;

export const readPanelAssetRpc = defineRpc({
  name: "panels.read-asset",
  input: z.object({
    baseDir: z.string(),
    workspaceDir: z.string(),
    src: z.string(),
  }),
  output: z.object({
    content: z.string(),
    resolvedPath: z.string(),
  }),
});

export const readPanelMediaRpc = defineRpc({
  name: "panels.read-media",
  input: z.object({
    baseDir: z.string(),
    workspaceDir: z.string(),
    src: z.string(),
    ifMtimeMs: z.number().optional(),
  }),
  output: z.object({
    resolvedPath: z.string(),
    fileName: z.string(),
    kind: mediaKindSchema,
    mimeType: z.string(),
    sizeBytes: z.number(),
    maxBytes: z.number(),
    tooLarge: z.boolean(),
    mtimeMs: z.number().optional(),
    notModified: z.boolean().optional(),
    dataUrl: z.string().nullable(),
  }),
});

export const readPanelFileRpc = defineRpc({
  name: "panels.read-file",
  input: z.object({
    workspaceDir: z.string(),
    filePath: z.string(),
  }),
  output: z.object({
    panel: panelFileSchema,
  }),
});

export const getPanelGuideRpc = defineRpc({
  name: "panels.get-guide",
  input: z.object({
    locale: z.string().optional(),
  }),
  output: z.object({
    content: z.string(),
    path: z.string().nullable(),
  }),
});

export const skillStatusSchema = z.object({
  installed: z.boolean(),
  upToDate: z.boolean(),
  skillPath: z.string(),
  guidePath: z.string().nullable(),
  checkerPath: z.string().nullable(),
});
export type SkillStatus = z.infer<typeof skillStatusSchema>;

export const getSkillStatusRpc = defineRpc({
  name: "panels.skill-status",
  input: z.object({}),
  output: skillStatusSchema,
});

export const syncSkillRpc = defineRpc({
  name: "panels.skill-sync",
  input: z.object({
    action: z.enum(["install", "remove"]),
  }),
  output: skillStatusSchema,
});

export const runShellRpc = defineRpc({
  name: "panels.run-shell",
  input: z.object({
    command: z.string(),
    cwd: z.string(),
    env: z.record(z.string(), z.string()),
    timeoutMs: z.number().int().positive().max(3_600_000).optional(),
    pollSessionKey: z.string().optional(),
  }),
  output: z.object({
    stdout: z.string(),
    stderr: z.string(),
    exitCode: z.number().nullable(),
    timedOut: z.boolean(),
    durationMs: z.number(),
  }),
});

export const streamShellEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("chunk"),
    stream: z.enum(["stdout", "stderr"]),
    text: z.string(),
  }),
  z.object({
    type: z.literal("done"),
    exitCode: z.number().nullable(),
    durationMs: z.number(),
    timedOut: z.boolean(),
  }),
  z.object({
    type: z.literal("error"),
    message: z.string(),
  }),
]);
export type StreamShellEvent = z.infer<typeof streamShellEventSchema>;

export const streamShellSub = defineSubscription({
  name: "panels.stream-shell",
  input: z.object({
    command: z.string(),
    cwd: z.string(),
    env: z.record(z.string(), z.string()),
    timeoutMs: z.number().int().positive().max(3_600_000).optional(),
  }),
  event: streamShellEventSchema,
});

export const timelineToneSchema = z.enum([
  "neutral",
  "info",
  "success",
  "warning",
  "danger",
]);
export type TimelineTone = z.infer<typeof timelineToneSchema>;

export const sidedeckTimelineSchema = z.object({
  title: z.string(),
  body: z.string(),
  tone: timelineToneSchema.default("neutral"),
  panelName: z.string().optional(),
  command: z.string().optional(),
  durationMs: z.number().optional(),
  exitCode: z.number().nullable().optional(),
});
export type SideDeckTimelineData = z.infer<typeof sidedeckTimelineSchema>;

export const appendTimelineRpc = defineRpc({
  name: "panels.append-timeline",
  input: z.object({
    agentId: z.string(),
    entryId: z.string(),
    data: sidedeckTimelineSchema,
  }),
  output: z.object({
    ok: z.boolean(),
  }),
});

export const watchRuntimeSub = defineSubscription({
  name: "panels.runtime-watch",
  input: z.object({
    sessionKey: z.string(),
    clientId: z.string().optional(),
  }),
  event: z.object({
    sessionKey: z.string(),
    revision: z.number(),
    buckets: z.record(z.string(), sessionPanelRuntimeSchema),
    activities: z.array(panelActivitySchema),
    focusRequest: focusRequestSchema.nullable(),
  }),
});

export const mutateRuntimeRpc = defineRpc({
  name: "panels.runtime-mutate",
  input: z.object({
    sessionKey: z.string(),
    panelId: z.string(),
    mutation: runtimeMutationSchema,
    clientId: z.string().optional(),
  }),
  output: z.object({
    ok: z.boolean(),
    revision: z.number(),
  }),
});

export const execVirtualCliRpc = defineRpc({
  name: "panels.exec-cli",
  input: z.object({
    workspaceDir: z.string(),
    workspaceId: z.string().nullable().optional(),
    sessionKey: z.string(),
    agentId: z.string().nullable().optional(),
    activePanelId: z.string().optional(),
    command: z.string(),
    actor: panelActivityActorSchema.default("slash"),
  }),
  output: z.object({
    ok: z.boolean(),
    text: z.string(),
    panelId: z.string().optional(),
    panelPath: z.string().optional(),
    focusRequested: z.boolean().optional(),
  }),
});

export const watchAgentActivitySub = defineSubscription({
  name: "panels.activity-watch",
  input: z.object({
    agentId: z.string(),
  }),
  event: z.object({
    agentId: z.string(),
    revision: z.number(),
    activities: z.array(panelActivitySchema),
    focusRequest: focusRequestSchema.nullable(),
  }),
});

export const dismissAgentActivityRpc = defineRpc({
  name: "panels.activity-dismiss",
  input: z.object({
    agentId: z.string(),
    activityId: z.string().optional(),
  }),
  output: z.object({
    ok: z.boolean(),
  }),
});

export const sidedeckSettings = defineSettings({
  id: "sidedeck",
  scope: "host",
  version: 1,
  schema: z.object({
    injectSystemPrompt: z.boolean().default(true),
    injectColdStartHint: z.boolean().default(true),
    enableAgentTool: z.boolean().default(true),
    syncAgentActivityToChat: z.boolean().default(true),
    globalPanelsDir: z.string().default(""),
    defaultTimeoutSec: z.number().int().min(5).max(3600).default(120),
    extraMediaDirs: z.string().default(""),
  }),
});
