import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  createStarterPanel,
  discoverAllPanels,
  discoverProjectPanels,
  readPanelAsset,
  readPanelMedia,
  readSinglePanelFile,
  watchAllPanels,
} from "./server/discovery";
import {
  readPluginGuide,
  resolvePluginCheckerPath,
  resolvePluginGuidePath,
} from "./server/guide";
import { runShellOnce, streamShellExecution } from "./server/shell";
import {
  appendTimelineRpc,
  createStarterPanelRpc,
  getPanelGuideRpc,
  listPanelsRpc,
  readPanelAssetRpc,
  readPanelFileRpc,
  readPanelMediaRpc,
  runShellRpc,
  sidedeckSettings,
  streamShellSub,
  watchPanelsSub,
} from "./shared/contracts";
import { buildSideDeckSystemPrompt } from "./shared/syntax-guide";

export default function contribute(server: PluginServerContext) {
  const initialGuidePath = resolvePluginGuidePath();
  console.log(`[side-deck] Panel guide: ${initialGuidePath ?? "(not found)"}`);
  const settings = server.registerSettings(sidedeckSettings);
  let cachedSettings = {
    injectSystemPrompt: true,
    globalPanelsDir: "",
    defaultTimeoutSec: 120,
    extraMediaDirs: "",
  };

  const applySettings = (
    next: Awaited<ReturnType<typeof settings.read>>,
  ) => {
    if (next.status === "ready") {
      cachedSettings = next.values;
    }
  };

  void settings.read().then(applySettings).catch(() => {});
  const stopSettingsSub = settings.subscribe(applySettings);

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

  server.handle(readPanelMediaRpc, async ({ baseDir, workspaceDir, src }) => {
    return readPanelMedia({
      baseDir,
      workspaceDir,
      configuredGlobalDir: cachedSettings.globalPanelsDir,
      extraMediaDirs: cachedSettings.extraMediaDirs,
      src,
    });
  });

  server.handle(readPanelFileRpc, async ({ workspaceDir, filePath }) => {
    return readSinglePanelFile({
      workspaceDir,
      configuredGlobalDir: cachedSettings.globalPanelsDir,
      filePath,
    });
  });

  server.handle(getPanelGuideRpc, async ({ locale }) => {
    return readPluginGuide(locale);
  });

  server.handle(runShellRpc, async ({ command, cwd, env, timeoutMs }) => {
    return runShellOnce({
      command,
      cwd,
      env,
      timeoutMs: timeoutMs ?? cachedSettings.defaultTimeoutSec * 1000,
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

  // Conditionally inject concise SideDeck awareness ONLY when the project contains *.panel files
  const stopHook = server.addHook("agent.open.before", async ({ request }) => {
    if (!cachedSettings.injectSystemPrompt) return;
    if (request.background || request.purpose !== "interactive") return;
    if (!request.capabilities.appendSystemPrompt) return;
    if (!request.cwd) return;

    const projectPanels = await discoverProjectPanels(request.cwd);
    if (projectPanels.length === 0) return;

    const guidePath = resolvePluginGuidePath();
    const checkerPath = resolvePluginCheckerPath();
    return {
      ...request,
      appendSystemPrompt: [
        ...(request.appendSystemPrompt ?? []),
        buildSideDeckSystemPrompt(projectPanels, guidePath, checkerPath),
      ],
    };
  });

  return () => {
    stopHook();
    stopSettingsSub();
  };
}
