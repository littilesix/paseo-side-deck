import {
  type AgentToolContext,
  defineAgentTool,
  type PluginServerContext,
} from "@getpaseo/plugin/server";
import { z } from "zod";
import {
  createStarterPanel,
  deletePanelPreset,
  discoverAllPanels,
  discoverProjectPanelMetas,
  readPanelAsset,
  readPanelMedia,
  readSinglePanelFile,
  savePanelPreset,
  watchAllPanels,
} from "./server/discovery";
import {
  readPluginGuide,
  resolvePluginCheckerPath,
  resolvePluginGuidePath,
} from "./server/guide";
import { runtimeHub } from "./server/runtime-hub";
import {
  killAllActiveShells,
  killPollShellsForSession,
  runShellOnce,
  streamShellExecution,
} from "./server/shell";
import {
  getSideDeckSkillStatus,
  installSideDeckSkill,
  removeSideDeckSkill,
} from "./server/skill";
import { executeVirtualCli, type TimelineAppender } from "./server/virtual-cli";
import {
  appendTimelineRpc,
  createStarterPanelRpc,
  deletePanelPresetRpc,
  dismissAgentActivityRpc,
  execVirtualCliRpc,
  getPanelGuideRpc,
  getSkillStatusRpc,
  listPanelsRpc,
  mutateRuntimeRpc,
  readPanelAssetRpc,
  readPanelFileRpc,
  readPanelMediaRpc,
  runShellRpc,
  savePanelPresetRpc,
  sidedeckSettings,
  streamShellSub,
  syncSkillRpc,
  watchAgentActivitySub,
  watchPanelsSub,
  watchRuntimeSub,
} from "./shared/contracts";
import {
  buildSideDeckColdStartHint,
  buildSideDeckSystemPrompt,
} from "./shared/syntax-guide";

export default function contribute(server: PluginServerContext) {
  const initialGuidePath = resolvePluginGuidePath();
  console.log(`[side-deck] Panel guide: ${initialGuidePath ?? "(not found)"}`);
  const settings = server.registerSettings(sidedeckSettings);
  let cachedSettings = {
    injectSystemPrompt: true,
    injectColdStartHint: true,
    enableAgentTool: true,
    syncAgentActivityToChat: true,
    globalPanelsDir: "",
    defaultTimeoutSec: 120,
    extraMediaDirs: "",
  };

  const makeTimelineAppender = (paseo: AgentToolContext["paseo"]): TimelineAppender => ({
    async appendTimeline(agentId, entryId, data) {
      await paseo.agents.ref(agentId).timeline.append({
        type: "plugin",
        id: entryId,
        kind: "sidedeck-entry",
        version: 1,
        data,
      });
    },
  });

  const sidedeckAgentTool = defineAgentTool({
    name: "sidedeck",
    title: "SideDeck Panel CLI",
    description:
      "Operate SideDeck (.panel) sidebar control decks bound to this session via a structured virtual CLI. " +
      "Use proactively whenever the user refers to the sidebar/right panel/preview or asks to show a generated image/video/audio or change a control in plain language (do not ask the user for internal #ids). " +
      'Commands: "ls", "<panel> --help", "<panel> state", "set <key_or_label>=<val> ...", ' +
      '"push [#outputId] <text|image_path|video_url> [--append] [--focus|--no-focus]" (omitting #outputId auto-routes images/videos/audio to the matching media preview slot), ' +
      '"clear #outputId", "run <action> [--flag=val ...] [--confirm]", "refresh [key...]", ' +
      '"preset list|load|save|rename|delete ...", "focus". ' +
      "Never pass --confirm unless the user has explicitly approved that action.",
    input: z.object({
      command: z
        .string()
        .min(1)
        .describe(
          'Virtual CLI command string, e.g. "ls", "studio --help", "studio set vol=80", "studio push #img-preview /path/to/out.png", or "studio run img-preview".',
        ),
    }),
    async execute({ command }, { agent, paseo, signal }) {
      const res = await executeVirtualCli({
        command,
        workspaceDir: agent.cwd,
        workspaceId: agent.workspaceId,
        sessionKey: `agent:${agent.id}`,
        agentId: agent.id,
        agentMeta: {
          id: agent.id,
          title: agent.title,
          provider: agent.provider,
          cwd: agent.cwd,
          workspaceId: agent.workspaceId,
          status: "running",
        },
        configuredGlobalDir: cachedSettings.globalPanelsDir,
        defaultTimeoutMs: cachedSettings.defaultTimeoutSec * 1000,
        actor: "agent",
        syncToChat: cachedSettings.syncAgentActivityToChat,
        hub: runtimeHub,
        timeline: makeTimelineAppender(paseo),
        signal,
      });
      return {
        text: res.text,
        structuredContent: res.structured,
        isError: !res.ok,
      };
    },
  });

  const applySettings = (
    next: Awaited<ReturnType<typeof settings.read>>,
  ) => {
    if (next.status === "ready") {
      cachedSettings = next.values;
    }
  };

  void settings.read().then(applySettings).catch(() => {});
  const stopSettingsSub = settings.subscribe(applySettings);
  const stopSessionEmptyHook = runtimeHub.onSessionWatchersEmpty((sessionKey) => {
    killPollShellsForSession(sessionKey);
  });

  server.handle(listPanelsRpc, async ({ workspaceDir }) => {
    return discoverAllPanels(workspaceDir, cachedSettings.globalPanelsDir);
  });

  server.handle(watchPanelsSub, ({ workspaceDir }, { push, signal }) => {
    return watchAllPanels(
      workspaceDir,
      () => cachedSettings.globalPanelsDir,
      (payload) => {
        void push(payload).catch(() => {});
      },
      signal,
    );
  });

  server.handle(createStarterPanelRpc, async ({ workspaceDir, scope, filename, locale }) => {
    return createStarterPanel({
      workspaceDir,
      configuredGlobalDir: cachedSettings.globalPanelsDir,
      scope,
      filename,
      locale,
    });
  });

  server.handle(readPanelAssetRpc, async ({ baseDir, workspaceDir, src }) => {
    return readPanelAsset({
      baseDir,
      workspaceDir,
      configuredGlobalDir: cachedSettings.globalPanelsDir,
      src,
    });
  });

  server.handle(readPanelMediaRpc, async ({ baseDir, workspaceDir, src, ifMtimeMs }) => {
    return readPanelMedia({
      baseDir,
      workspaceDir,
      configuredGlobalDir: cachedSettings.globalPanelsDir,
      extraMediaDirs: cachedSettings.extraMediaDirs,
      src,
      ifMtimeMs,
    });
  });

  server.handle(readPanelFileRpc, async ({ workspaceDir, filePath }) => {
    return readSinglePanelFile({
      workspaceDir,
      configuredGlobalDir: cachedSettings.globalPanelsDir,
      filePath,
    });
  });

  server.handle(
    savePanelPresetRpc,
    async ({ workspaceDir, panelPath, name, previousName, description, values }) => {
      return savePanelPreset({
        workspaceDir,
        configuredGlobalDir: cachedSettings.globalPanelsDir,
        panelPath,
        name,
        previousName,
        description,
        values,
      });
    },
  );

  server.handle(deletePanelPresetRpc, async ({ workspaceDir, panelPath, name }) => {
    return deletePanelPreset({
      workspaceDir,
      configuredGlobalDir: cachedSettings.globalPanelsDir,
      panelPath,
      name,
    });
  });

  server.handle(getPanelGuideRpc, async ({ locale }) => {
    return readPluginGuide(locale);
  });

  server.handle(getSkillStatusRpc, async () => {
    return getSideDeckSkillStatus();
  });

  server.handle(syncSkillRpc, async ({ action }) => {
    return action === "install" ? installSideDeckSkill() : removeSideDeckSkill();
  });

  server.handle(runShellRpc, async ({ command, cwd, env, timeoutMs, pollSessionKey }) => {
    return runShellOnce({
      command,
      cwd,
      env,
      timeoutMs: timeoutMs ?? cachedSettings.defaultTimeoutSec * 1000,
      pollSessionKey,
    });
  });

  server.handle(
    streamShellSub,
    async ({ command, cwd, env, timeoutMs }, { push, signal }) => {
      await streamShellExecution({
        command,
        cwd,
        env,
        timeoutMs: timeoutMs ?? cachedSettings.defaultTimeoutSec * 1000,
        signal,
        push,
      });
    },
  );

  server.handle(appendTimelineRpc, async ({ agentId, entryId, data }, { paseo }) => {
    await paseo.agents.ref(agentId).timeline.append({
      type: "plugin",
      id: entryId,
      kind: "sidedeck-entry",
      version: 1,
      data,
    });
    return { ok: true };
  });

  server.handle(watchRuntimeSub, ({ sessionKey, clientId }, { push, signal }) => {
    return runtimeHub.watchSession(
      sessionKey,
      (payload) => {
        void push(payload).catch(() => {});
      },
      signal,
      clientId,
    );
  });

  server.handle(mutateRuntimeRpc, async ({ sessionKey, panelId, mutation, clientId }) => {
    const revision = runtimeHub.applyMutation(sessionKey, panelId, mutation, clientId);
    return { ok: true, revision };
  });

  server.handle(
    execVirtualCliRpc,
    async (
      { workspaceDir, workspaceId, sessionKey, agentId, activePanelId, command, actor },
      { paseo },
    ) => {
      const res = await executeVirtualCli({
        command,
        workspaceDir,
        workspaceId: workspaceId ?? null,
        sessionKey,
        agentId: agentId ?? null,
        agentMeta: agentId
          ? {
              id: agentId,
              cwd: workspaceDir,
              workspaceId: workspaceId ?? null,
            }
          : undefined,
        activePanelId,
        configuredGlobalDir: cachedSettings.globalPanelsDir,
        defaultTimeoutMs: cachedSettings.defaultTimeoutSec * 1000,
        actor,
        syncToChat: cachedSettings.syncAgentActivityToChat,
        hub: runtimeHub,
        timeline: makeTimelineAppender(paseo),
      });
      return {
        ok: res.ok,
        text: res.text,
        panelId: res.panelId,
        panelPath: res.panelPath,
        focusRequested: res.focusRequested,
      };
    },
  );

  server.handle(watchAgentActivitySub, ({ agentId }, { push, signal }) => {
    return runtimeHub.watchAgentActivity(
      agentId,
      (payload) => {
        void push(payload).catch(() => {});
      },
      signal,
    );
  });

  server.handle(dismissAgentActivityRpc, async ({ agentId, activityId }) => {
    runtimeHub.dismissAgentActivity(agentId, activityId);
    return { ok: true };
  });

  // Inject full SideDeck awareness + virtual CLI tool when the project has *.panel files,
  // or a tiny (~80-token) semantic cold-start hint (no tool) when the project has no .panel files yet.
  const stopHook = server.addHook("agent.open.before", async ({ request }) => {
    if (request.background || request.purpose !== "interactive") return;
    if (!request.cwd) return;

    const canPrompt = request.capabilities.appendSystemPrompt;
    const wantFullPrompt = cachedSettings.injectSystemPrompt && canPrompt;
    const wantColdHint = cachedSettings.injectColdStartHint && canPrompt;
    const wantTool = cachedSettings.enableAgentTool && request.capabilities.tools;
    if (!wantFullPrompt && !wantColdHint && !wantTool) return;

    const projectPanels = await discoverProjectPanelMetas(request.cwd);
    if (projectPanels.length === 0) {
      if (!wantColdHint) return;
      const guidePath = resolvePluginGuidePath();
      const checkerPath = resolvePluginCheckerPath();
      return {
        ...request,
        appendSystemPrompt: [
          ...(request.appendSystemPrompt ?? []),
          buildSideDeckColdStartHint(guidePath, checkerPath),
        ],
      };
    }

    const next = { ...request };
    if (wantFullPrompt) {
      const guidePath = resolvePluginGuidePath();
      const checkerPath = resolvePluginCheckerPath();
      next.appendSystemPrompt = [
        ...(request.appendSystemPrompt ?? []),
        buildSideDeckSystemPrompt(projectPanels, guidePath, checkerPath, wantTool),
      ];
    }
    if (wantTool) {
      next.tools = [...request.tools, sidedeckAgentTool];
    }
    return next;
  });

  return () => {
    stopHook();
    stopSettingsSub();
    stopSessionEmptyHook();
    killAllActiveShells();
    runtimeHub.dispose();
  };
}
