import { defineRpc, defineSettings, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

export const panelScopeSchema = z.enum(["workspace", "global"]);
export type PanelScope = z.infer<typeof panelScopeSchema>;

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
  }),
  output: z.object({
    resolvedPath: z.string(),
    fileName: z.string(),
    kind: mediaKindSchema,
    mimeType: z.string(),
    sizeBytes: z.number(),
    maxBytes: z.number(),
    tooLarge: z.boolean(),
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

export const runShellRpc = defineRpc({
  name: "panels.run-shell",
  input: z.object({
    command: z.string(),
    cwd: z.string(),
    env: z.record(z.string(), z.string()),
    timeoutMs: z.number().int().positive().max(3_600_000).optional(),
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

export const sidedeckSettings = defineSettings({
  id: "sidedeck",
  scope: "host",
  version: 1,
  schema: z.object({
    injectSystemPrompt: z.boolean().default(true),
    globalPanelsDir: z.string().default(""),
    defaultTimeoutSec: z.number().int().min(5).max(3600).default(120),
    extraMediaDirs: z.string().default(""),
  }),
});
