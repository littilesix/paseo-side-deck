import {
  type PluginClientContext,
  type PluginFilePanelProps,
  type PluginWorkspaceLayout,
  type PluginWorkspacePanelProps,
  useAgent,
  useComposers,
  useFileText,
  usePaseo,
  useRpc,
  useSubscription,
  useTabState,
  useTranslation,
  useWorkspace,
  useWorkspaceLayout,
} from "@getpaseo/plugin/client";
import {
  copyText,
  Icon,
  Loading,
  Markdown,
  Modal,
  ScrollView,
  TextInput,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Platform, Pressable, Text, View } from "react-native";
import { z } from "zod";
import {
  appendTimelineRpc,
  createStarterPanelRpc,
  getPanelGuideRpc,
  listPanelsRpc,
  type PanelFileRecord,
  readPanelAssetRpc,
  readPanelFileRpc,
  readPanelMediaRpc,
  runShellRpc,
  scalarValueSchema,
  type ScalarValue,
  watchPanelsSub,
  watchRuntimeSub,
} from "../shared/contracts";
import { collectActiveDataKeys } from "../shared/active-data";
import { buildRuntimeEnv, interpolateTemplate, type RuntimeEvalContext } from "../shared/expr";
import { type ActionStep, type ButtonDef, parsePanelDocument } from "../shared/panel-parser";
import { type ActionExecutionEnv, runActionSteps } from "./action-runner";
import { messages, type SideDeckTranslate } from "./messages";
import { PresetsModal } from "./presets-modal";
import {
  getRuntimeClientId,
  type LocalCachedBucket,
  runtimeStore,
  type SessionPanelRuntime,
  usePanelRuntime,
} from "./runtime-store";
import { PanelNodeList, ToneBadge } from "./widgets";

const MONO_FONT = Platform.select({ ios: "Menlo", default: "monospace" });

export const deckParamsSchema = z.object({
  path: z.string().optional(),
});

const localCachedOutputSchema = z.object({
  text: z.string(),
  exitCode: z.number().nullable().default(0),
  command: z.string().default(""),
  updatedAt: z.number(),
});

const localCachedBucketSchema = z.object({
  state: z.record(z.string(), scalarValueSchema).default({}),
  outputs: z.record(z.string(), localCachedOutputSchema).default({}),
  updatedAt: z.number(),
});

const tabStateSchema = z.object({
  selectedPanelId: z.string().default(""),
  localCache: z.record(z.string(), localCachedBucketSchema).default({}),
});

const fileTabStateSchema = z.object({
  localCache: z.record(z.string(), localCachedBucketSchema).default({}),
});

const MAX_L1_STATE_STRING_CHARS = 1024;
const MAX_L1_OUTPUT_CHARS = 2048;
const MAX_L1_OUTPUTS_PER_BUCKET = 6;
const MAX_L1_BUCKETS = 6;
const MAX_L1_TOTAL_CHARS = 16_000;

function buildCompactLocalCachePayload(runtime: SessionPanelRuntime): {
  state: Record<string, ScalarValue>;
  outputs: LocalCachedBucket["outputs"];
  signature: string;
} {
  const compactState: Record<string, ScalarValue> = {};
  for (const [k, v] of Object.entries(runtime.state)) {
    if (typeof v === "string") {
      if (v.length <= MAX_L1_STATE_STRING_CHARS) {
        compactState[k] = v;
      }
    } else if (typeof v === "boolean") {
      compactState[k] = v;
    } else if (typeof v === "number" && Number.isFinite(v)) {
      compactState[k] = v;
    }
  }

  const completedOutputs = Object.entries(runtime.outputs)
    .filter(([, ch]) => !ch.running && ch.text.trim().length > 0 && ch.text.length <= MAX_L1_OUTPUT_CHARS)
    .sort((a, b) => b[1].updatedAt - a[1].updatedAt)
    .slice(0, MAX_L1_OUTPUTS_PER_BUCKET);

  const compactOutputs: LocalCachedBucket["outputs"] = {};
  for (const [id, ch] of completedOutputs) {
    compactOutputs[id] = {
      text: ch.text,
      exitCode: ch.exitCode,
      command: ch.command.slice(0, 240),
      updatedAt: ch.updatedAt,
    };
  }

  const signature = JSON.stringify({ state: compactState, outputs: compactOutputs });
  return { state: compactState, outputs: compactOutputs, signature };
}

function mergeLocalCacheMap(
  prev: Record<string, LocalCachedBucket>,
  bucketKey: string,
  entry: LocalCachedBucket,
): Record<string, LocalCachedBucket> {
  const entries = Object.entries({
    ...prev,
    [bucketKey]: entry,
  }).sort((a, b) => b[1].updatedAt - a[1].updatedAt);

  const bounded = entries.slice(0, MAX_L1_BUCKETS);
  let next: Record<string, LocalCachedBucket> = Object.fromEntries(bounded);
  while (bounded.length > 1 && JSON.stringify(next).length > MAX_L1_TOTAL_CHARS) {
    bounded.pop();
    next = Object.fromEntries(bounded);
  }
  return next;
}

function basename(filePath: string): string {
  if (!filePath) return "";
  const normalized = filePath.replace(/\\/g, "/");
  const idx = normalized.lastIndexOf("/");
  return idx === -1 ? normalized : normalized.slice(idx + 1);
}

function dirname(filePath: string): string {
  if (!filePath) return "";
  const normalized = filePath.replace(/\\/g, "/");
  const idx = normalized.lastIndexOf("/");
  return idx <= 0 ? "/" : normalized.slice(0, idx);
}

function stripPanelExt(name: string): string {
  return name.toLowerCase().endsWith(".panel") ? name.slice(0, -".panel".length) : name;
}

function openPanelSourceInMainPane(
  workspaceLayout: PluginWorkspaceLayout,
  panelPath: string,
  options?: { keepDeckInExplorer?: boolean; compact?: boolean },
) {
  if (options?.keepDeckInExplorer && !options?.compact) {
    try {
      workspaceLayout.open(
        { panelId: "deck", params: { path: panelPath } },
        { placement: { type: "explorer" }, intent: "reveal" },
      );
      workspaceLayout.explorer.show();
    } catch {
      // Ignore if deck panel cannot open
    }
  }

  const stBefore = workspaceLayout.get();
  const mainPaneId =
    stBefore.focusedPaneId ??
    stBefore.panes.find((p) => p.kind === "main")?.id ??
    null;

  const opened = workspaceLayout.open(
    {
      panelId: "paseo/file",
      params: { path: panelPath, lineStart: 1 },
    },
    {
      placement: mainPaneId ? { type: "pane", paneId: mainPaneId } : { type: "focused" },
      intent: "reveal",
    },
  );

  // If the file tab was living in Explorer, move it to the main pane for Source editing
  const stAfter = workspaceLayout.get();
  const openedPane = stAfter.panes.find((p) => p.id === opened.paneId);
  if (openedPane?.kind === "explorer" && mainPaneId) {
    try {
      workspaceLayout.move(opened.tabId, { type: "pane", paneId: mainPaneId });
      workspaceLayout.focus(opened.tabId);
    } catch {
      // Ignore if move fails
    }
  }

  if (options?.compact) {
    workspaceLayout.explorer.hide();
  }
}

interface SideDeckCanvasProps {
  theme: PluginWorkspacePanelProps["theme"];
  compact: boolean;
  workspaceId: string;
  tabId?: string;
  panel: PanelFileRecord | null;
  subscribeShell: PluginClientContext["subscribe"];
  getComposers: PluginClientContext["composers"];
  localCache?: Record<string, LocalCachedBucket>;
  onPersistLocalCache?: (bucketKey: string, entry: LocalCachedBucket) => void;
  headerTrailing?: ReactNode;
  headerBelowSession?: ReactNode;
  emptyState?: ReactNode;
  onEditSource?: (panelPath: string) => void;
  onParsedTitle?: (title: string | null) => void;
  onFocusPanel?: (panelPath: string, panelId: string) => void;
}

/**
 * Isolated composer prompt subscriber: only mounted when a `.panel` file actually references
 * `composer.prompt`, so typing in chat triggers ZERO re-renders on normal panels.
 */
function ComposerPromptBridge({
  activeAgentId,
  onPromptChange,
}: {
  activeAgentId: string | null;
  onPromptChange: (prompt: string) => void;
}) {
  const selector = useMemo(
    () => (activeAgentId ? { agentId: activeAgentId } : { focused: true as const }),
    [activeAgentId],
  );
  const composers = useComposers(selector);
  const prompt = composers[0]?.prompt ?? "";

  useEffect(() => {
    onPromptChange(prompt);
  }, [onPromptChange, prompt]);

  return null;
}

function SideDeckCanvas({
  theme,
  compact,
  workspaceId,
  tabId,
  panel,
  subscribeShell,
  getComposers,
  localCache,
  onPersistLocalCache,
  headerTrailing,
  headerBelowSession,
  emptyState,
  onEditSource,
  onParsedTitle,
  onFocusPanel,
}: SideDeckCanvasProps) {
  const paseo = usePaseo();
  const toast = useToast();
  const { t: rawT, locale } = useTranslation(messages);
  const t: SideDeckTranslate = useCallback(
    (key, options) =>
      (rawT as (k: string, opts?: Record<string, unknown>) => string)(key, options),
    [rawT],
  );
  const workspaceLayout = useWorkspaceLayout(workspaceId);

  const runShell = useRpc(runShellRpc);
  const readAsset = useRpc(readPanelAssetRpc);
  const readMedia = useRpc(readPanelMediaRpc);
  const appendTimeline = useRpc(appendTimelineRpc);
  const getPanelGuide = useRpc(getPanelGuideRpc);

  const [guideOpen, setGuideOpen] = useState(false);
  const [guideLoading, setGuideLoading] = useState(false);
  const [guideDoc, setGuideDoc] = useState<{ content: string; path: string | null } | null>(null);
  const [presetsOpen, setPresetsOpen] = useState(false);

  const openGuideModal = useCallback(() => {
    setGuideOpen(true);
    setGuideLoading(true);
    void getPanelGuide({ locale })
      .then((res) => {
        setGuideDoc(res);
      })
      .catch((err) => {
        setGuideDoc({
          path: null,
          content: t("guideLoadFailed", {
            message: err instanceof Error ? err.message : String(err),
          }),
        });
      })
      .finally(() => {
        setGuideLoading(false);
      });
  }, [getPanelGuide, locale, t]);

  const usesComposerPrompt = useMemo(
    () => Boolean(panel?.content && /\bcomposer\.prompt\b/.test(panel.content)),
    [panel?.content],
  );
  const usesMetadata = useMemo(
    () => Boolean(panel?.content && /\bmetadata\b/.test(panel.content)),
    [panel?.content],
  );

  const workspace = useWorkspace(workspaceId, (ws) => ({
    id: ws.id,
    name: ws.name,
    title: ws.title,
    directory: ws.directory,
    branch: ws.branch,
    status: ws.status,
    diffAdditions: ws.diffStat?.additions ?? 0,
    diffDeletions: ws.diffStat?.deletions ?? 0,
    metadata: usesMetadata ? ws.metadata : null,
  }));

  const workspaceDir = workspace?.directory ?? "";

  // Track focused agent tab & focused file tab inside main panes of this workspace
  const layoutInfo = useWorkspaceLayout(workspaceId, (state) => {
    const focusedTab = state.tabs.find((tItem) => tItem.id === state.focusedTabId) ?? null;
    let focusedAgentId: string | null = null;
    let fallbackAgentId: string | null = null;
    let activeFile = "";

    if (focusedTab?.panelId === "paseo/agent" && typeof focusedTab.params.agentId === "string") {
      focusedAgentId = focusedTab.params.agentId;
    }
    if (focusedTab?.panelId === "paseo/file" && typeof focusedTab.params.path === "string") {
      activeFile = focusedTab.params.path;
    }

    for (const pane of state.panes) {
      if (pane.kind !== "main") continue;
      const paneActive = state.tabs.find((tItem) => tItem.id === pane.activeTabId);
      if (
        !fallbackAgentId &&
        paneActive?.panelId === "paseo/agent" &&
        typeof paneActive.params.agentId === "string"
      ) {
        fallbackAgentId = paneActive.params.agentId;
      }
      if (
        !activeFile &&
        paneActive?.panelId === "paseo/file" &&
        typeof paneActive.params.path === "string"
      ) {
        activeFile = paneActive.params.path;
      }
    }

    if (!fallbackAgentId) {
      const anyAgent = state.tabs.find(
        (tItem) => tItem.panelId === "paseo/agent" && typeof tItem.params.agentId === "string",
      );
      if (anyAgent && typeof anyAgent.params.agentId === "string") {
        fallbackAgentId = anyAgent.params.agentId;
      }
    }

    let isTabVisible = true;
    if (tabId) {
      const myTab = state.tabs.find((tItem) => tItem.id === tabId);
      if (myTab) {
        if (myTab.paneId === null) {
          isTabVisible = state.focusedTabId === myTab.id || state.explorer.visible;
        } else {
          const myPane = state.panes.find((p) => p.id === myTab.paneId);
          if (!myPane) {
            isTabVisible = false;
          } else if (myPane.kind === "explorer") {
            isTabVisible = state.explorer.visible && myPane.activeTabId === myTab.id;
          } else {
            isTabVisible = myPane.activeTabId === myTab.id;
          }
        }
      }
    }

    return { focusedAgentId, fallbackAgentId, activeFile, isTabVisible };
  });

  // Sticky last-focused agent within this workspace so opening a file doesn't lose session binding
  const lastAgentRef = useRef<{ workspaceId: string; agentId: string | null }>({
    workspaceId,
    agentId: null,
  });
  if (lastAgentRef.current.workspaceId !== workspaceId) {
    lastAgentRef.current = { workspaceId, agentId: null };
  }
  if (layoutInfo.focusedAgentId) {
    lastAgentRef.current.agentId = layoutInfo.focusedAgentId;
  }

  const activeAgentId =
    layoutInfo.focusedAgentId ??
    lastAgentRef.current.agentId ??
    layoutInfo.fallbackAgentId ??
    null;

  const activeAgent = useAgent(activeAgentId ?? "", (ag) => ({
    id: ag.id,
    title: ag.title,
    status: ag.status,
    provider: ag.provider,
    model: ag.model,
    currentModeId: ag.currentModeId,
    thinkingOptionId: ag.thinkingOptionId,
    cwd: ag.cwd,
    backgroundWorkCount: ag.backgroundWork.count,
    requiresAttention: ag.requiresAttention,
    metadata: usesMetadata ? ag.metadata : null,
  }));

  const [composerPrompt, setComposerPrompt] = useState("");
  useEffect(() => {
    if (!usesComposerPrompt) {
      setComposerPrompt("");
    }
  }, [usesComposerPrompt]);

  const resolveActiveComposer = useCallback(() => {
    try {
      const list = getComposers(
        activeAgentId ? { agentId: activeAgentId } : { focused: true as const },
      );
      return list[0] ?? null;
    } catch {
      return null;
    }
  }, [activeAgentId, getComposers]);

  const parsedPanel = useMemo(
    () => (panel ? parsePanelDocument(panel.content) : null),
    [panel],
  );

  useEffect(() => {
    onParsedTitle?.(parsedPanel?.meta.title ?? null);
  }, [onParsedTitle, parsedPanel?.meta.title]);

  // Runtime scope defaults to workspace-shared so switching chat windows keeps tabs,
  // controls, and generated media/outputs intact (only read-only {{agent.*}} / send: targets change).
  // Panels may opt into strict per-session isolation with `runtime: session` in frontmatter.
  const runtimeScope = parsedPanel?.meta.runtime ?? "workspace";
  const sessionKey =
    runtimeScope === "session" && activeAgent?.id
      ? `agent:${activeAgent.id}`
      : `workspace:${workspaceId}`;
  const bucketKey = panel
    ? runtimeStore.makeKey(sessionKey, panel.id)
    : `${sessionKey}::none`;

  const runtime = usePanelRuntime(bucketKey);

  // Sync live runtime state, outputs, and focus requests from the daemon Runtime Hub
  const lastFocusIdRef = useRef<number>(0);
  const runtimeWatchInput = useMemo(
    () => ({ sessionKey, clientId: getRuntimeClientId() }),
    [sessionKey],
  );
  useSubscription(watchRuntimeSub, runtimeWatchInput, (ev) => {
    runtimeStore.applyServerSessionSnapshot(ev.sessionKey, ev.buckets);
    if (
      ev.focusRequest &&
      ev.focusRequest.id > lastFocusIdRef.current &&
      Date.now() - ev.focusRequest.requestedAt < 12_000
    ) {
      lastFocusIdRef.current = ev.focusRequest.id;
      onFocusPanel?.(ev.focusRequest.panelPath, ev.focusRequest.panelId);
    }
  });

  // Hydrate L1 client local cache (from tab.state) immediately on panel/bucket switch,
  // then fill any missing defaults so reload restores the previous tab/controls/media at 0ms.
  const localCacheRef = useRef(localCache);
  localCacheRef.current = localCache;
  const onPersistLocalCacheRef = useRef(onPersistLocalCache);
  onPersistLocalCacheRef.current = onPersistLocalCache;
  const lastSavedCacheSigRef = useRef<Record<string, string>>({});

  useEffect(() => {
    if (!parsedPanel || !panel) return;
    const cached = localCacheRef.current?.[bucketKey];
    if (cached) {
      runtimeStore.hydrateLocalCache(bucketKey, cached);
      lastSavedCacheSigRef.current[bucketKey] = JSON.stringify({
        state: cached.state,
        outputs: cached.outputs,
      });
    }
    runtimeStore.ensureDefaults(bucketKey, parsedPanel.initialState);
  }, [bucketKey, parsedPanel, panel]);

  // Debounced L1 mirror of current panel state + lightweight outputs into Paseo `tab.state`
  // (JSON serialization runs strictly inside the debounce callback, never synchronously per frame)
  useEffect(() => {
    if (!panel || !parsedPanel || !onPersistLocalCacheRef.current) return;
    const timer = setTimeout(() => {
      const latestRuntime = runtimeStore.getSnapshot(bucketKey);
      const { state: compactState, outputs: compactOutputs, signature } =
        buildCompactLocalCachePayload(latestRuntime);
      if (
        Object.keys(compactState).length === 0 &&
        Object.keys(compactOutputs).length === 0
      ) {
        return;
      }
      if (lastSavedCacheSigRef.current[bucketKey] === signature) {
        return;
      }
      lastSavedCacheSigRef.current[bucketKey] = signature;
      onPersistLocalCacheRef.current?.(bucketKey, {
        state: compactState,
        outputs: compactOutputs,
        updatedAt: Date.now(),
      });
    }, 500);
    return () => clearTimeout(timer);
  }, [bucketKey, panel, parsedPanel, runtime.outputs, runtime.state]);

  const evalCtx: RuntimeEvalContext = useMemo(() => {
    const effectiveCwd = activeAgent?.cwd || workspaceDir;
    const activeFile = layoutInfo.activeFile;
    return {
      agent: {
        id: activeAgent?.id ?? "",
        title: activeAgent?.title ?? "",
        status: activeAgent?.status ?? "none",
        provider: activeAgent?.provider ?? "",
        model: activeAgent?.model ?? "",
        mode: activeAgent?.currentModeId ?? "",
        thinking: activeAgent?.thinkingOptionId ?? "",
        cwd: activeAgent?.cwd ?? "",
        backgroundWork: activeAgent?.backgroundWorkCount ?? 0,
        requiresAttention: activeAgent?.requiresAttention ?? false,
        metadata: (activeAgent?.metadata as Record<string, unknown>) ?? {},
      },
      workspace: {
        id: workspace?.id ?? workspaceId,
        name: workspace?.name ?? "",
        title: workspace?.title ?? workspace?.name ?? "",
        dir: workspaceDir,
        branch: workspace?.branch ?? "",
        status: workspace?.status ?? "",
        diff: {
          additions: workspace?.diffAdditions ?? 0,
          deletions: workspace?.diffDeletions ?? 0,
        },
        metadata: (workspace?.metadata as Record<string, unknown>) ?? {},
      },
      composer: {
        prompt: usesComposerPrompt ? composerPrompt : "",
      },
      panel: {
        name: panel?.name ?? "",
        path: panel?.path ?? "",
        dir: panel?.dir ?? "",
        scope: panel?.scope ?? "",
      },
      activeFile,
      activeFileName: basename(activeFile),
      cwd: effectiveCwd,
      dir: workspaceDir,
      file: activeFile,
      state: runtime.state,
      data: runtime.data,
      lastOutput: runtime.lastOutput,
      lastExitCode: runtime.lastExitCode,
    };
  }, [
    activeAgent,
    composerPrompt,
    layoutInfo.activeFile,
    panel,
    runtime.data,
    runtime.lastExitCode,
    runtime.lastOutput,
    runtime.state,
    usesComposerPrompt,
    workspace,
    workspaceDir,
    workspaceId,
  ]);

  const ctxRef = useRef(evalCtx);
  ctxRef.current = evalCtx;

  // Lift :::section collapsed state per panel bucket so collapsed sections lazy-load their data:
  // sources only when expanded and pause ticking again when collapsed.
  const [sectionCollapsedByBucket, setSectionCollapsedByBucket] = useState<
    Record<string, Record<string, boolean>>
  >({});
  const sectionCollapsed = sectionCollapsedByBucket[bucketKey] ?? {};
  const handleToggleSection = useCallback(
    (pathKey: string, nextCollapsed: boolean) => {
      setSectionCollapsedByBucket((prev) => ({
        ...prev,
        [bucketKey]: {
          ...(prev[bucketKey] ?? {}),
          [pathKey]: nextCollapsed,
        },
      }));
    },
    [bucketKey],
  );

  const activeDataKeys = useMemo(() => {
    if (!parsedPanel || !panel) return [];
    return collectActiveDataKeys(parsedPanel, evalCtx, panel.id, sectionCollapsed);
  }, [evalCtx, panel, parsedPanel, sectionCollapsed]);

  const activeDataKeysRef = useRef<string[]>(activeDataKeys);
  activeDataKeysRef.current = activeDataKeys;

  const activeDataKeySig = layoutInfo.isTabVisible ? activeDataKeys.join("\u0000") : "";

  // In-flight dedupe lock + per-key fetch timestamp (prevents rapid tab-switching spam)
  const inFlightKeysRef = useRef<Set<string>>(new Set());
  const lastFetchedAtRef = useRef<Record<string, number>>({});

  const refreshData = useCallback(
    async (targetKeys?: string[]) => {
      if (!parsedPanel || !panel) return;
      const explicitTargets =
        targetKeys && targetKeys.length > 0 ? new Set(targetKeys) : null;
      const fallbackActive =
        !explicitTargets && activeDataKeysRef.current.length > 0
          ? new Set(activeDataKeysRef.current)
          : null;
      const entries = Object.entries(parsedPanel.dataSources).filter(([k, def]) => {
        if (!def.command) return false;
        if (explicitTargets) return explicitTargets.has(k);
        if (def.manual) return false;
        return fallbackActive ? fallbackActive.has(k) : true;
      });
      if (entries.length === 0) return;

      const runnable = entries.filter(([key]) => !inFlightKeysRef.current.has(`${bucketKey}::${key}`));
      if (runnable.length === 0) return;

      for (const [key] of runnable) {
        inFlightKeysRef.current.add(`${bucketKey}::${key}`);
      }
      runtimeStore.setDataLoadingBatch(
        bucketKey,
        runnable.map(([key]) => key),
        true,
      );

      await Promise.all(
        runnable.map(async ([key, def]) => {
          const lockId = `${bucketKey}::${key}`;
          try {
            const latestCtx = ctxRef.current;
            const resolvedCmd = interpolateTemplate(def.command, latestCtx).trim();
            if (!resolvedCmd) {
              runtimeStore.setDataValue(bucketKey, key, "");
              lastFetchedAtRef.current[lockId] = Date.now();
              return;
            }
            const resolvedCwd = def.cwd
              ? interpolateTemplate(def.cwd, latestCtx).trim() || latestCtx.cwd || workspaceDir
              : latestCtx.cwd || workspaceDir;
            const res = await runShell({
              command: resolvedCmd,
              cwd: resolvedCwd,
              env: buildRuntimeEnv(latestCtx),
              timeoutMs: 15_000,
              pollSessionKey: sessionKey,
            });
            const out = (res.stdout || res.stderr).trim();
            runtimeStore.setDataValue(bucketKey, key, out);
            lastFetchedAtRef.current[lockId] = Date.now();
          } catch (err) {
            runtimeStore.setDataValue(
              bucketKey,
              key,
              err instanceof Error ? `err: ${err.message}` : "err",
            );
            lastFetchedAtRef.current[lockId] = Date.now();
          } finally {
            inFlightKeysRef.current.delete(lockId);
          }
        }),
      );
    },
    [bucketKey, panel, parsedPanel, runShell, sessionKey, workspaceDir],
  );

  // Per-key lazy-load & timer reconciler:
  // - Only fetches/ticks `data:` keys referenced by the currently visible tab/branch/expanded sections.
  // - Pauses all timers when the Paseo tab or Explorer sidebar is hidden.
  // - Preserves running timers for keys that remain visible across sub-tab switches (zero reset churn).
  const activeTimersRef = useRef<
    Map<string, { intervalMs: number; timer: ReturnType<typeof setInterval> }>
  >(new Map());
  const timerBucketRef = useRef<string>("");

  useEffect(() => {
    const timers = activeTimersRef.current;

    // Switching panels/buckets resets all timers cleanly
    if (timerBucketRef.current !== bucketKey) {
      for (const entry of timers.values()) clearInterval(entry.timer);
      timers.clear();
      timerBucketRef.current = bucketKey;
    }

    if (!parsedPanel || !panel || !layoutInfo.isTabVisible) {
      for (const entry of timers.values()) clearInterval(entry.timer);
      timers.clear();
      return;
    }

    const desiredKeys = activeDataKeySig ? activeDataKeySig.split("\u0000") : [];
    const desiredSet = new Set(desiredKeys);

    // 1. Stop timers for keys that are no longer visible (inactive :::if tab or collapsed :::section)
    for (const [key, entry] of Array.from(timers.entries())) {
      const def = parsedPanel.dataSources[key];
      const nextInterval = def?.intervalMs && def.intervalMs >= 1000 && !def.manual ? def.intervalMs : 0;
      if (!desiredSet.has(key) || entry.intervalMs !== nextInterval) {
        clearInterval(entry.timer);
        timers.delete(key);
      }
    }

    // 2. Lazy-load newly visible keys (with staleness guard) & start timers for periodic keys
    const toFetchNow: string[] = [];
    const now = Date.now();
    for (const key of desiredKeys) {
      const def = parsedPanel.dataSources[key];
      if (!def || !def.command || def.manual) continue;
      const lockId = `${bucketKey}::${key}`;
      const lastFetched = lastFetchedAtRef.current[lockId];

      if (lastFetched === undefined) {
        toFetchNow.push(key);
      } else if (def.intervalMs && def.intervalMs >= 1000) {
        const staleThreshold = Math.min(def.intervalMs, 5000);
        if (now - lastFetched >= staleThreshold) {
          toFetchNow.push(key);
        }
      }

      if (def.intervalMs && def.intervalMs >= 1000 && !timers.has(key)) {
        const timer = setInterval(() => {
          void refreshData([key]);
        }, def.intervalMs);
        timers.set(key, { intervalMs: def.intervalMs, timer });
      }
    }

    if (toFetchNow.length > 0) {
      void refreshData(toFetchNow);
    }
  }, [activeDataKeySig, bucketKey, layoutInfo.isTabVisible, panel, parsedPanel, refreshData]);

  // Clear all active timers on unmount
  useEffect(() => {
    return () => {
      for (const entry of activeTimersRef.current.values()) {
        clearInterval(entry.timer);
      }
      activeTimersRef.current.clear();
    };
  }, []);

  const [pendingConfirm, setPendingConfirm] = useState<{
    title: string;
    message: string;
    actionKey: string;
    steps: ActionStep[];
  } | null>(null);

  const makeExecEnv = useCallback((): ActionExecutionEnv => {
    const liveComposer = resolveActiveComposer();
    return {
      bucketKey,
      panelName: parsedPanel?.meta.title || panel?.name || "SideDeck",
      compact,
      workspaceId,
      workspaceDir,
      activeAgentId: activeAgent?.id ?? null,
      activeAgentProvider: activeAgent?.provider ?? liveComposer?.agent.provider ?? null,
      activeAgentModel: activeAgent?.model ?? liveComposer?.agent.model ?? null,
      composer: liveComposer,
      paseo,
      workspaceLayout,
      toast,
      t,
      runShell,
      subscribeShell,
      appendTimeline,
      getContext: () => ({
        ...ctxRef.current,
        composer: { prompt: resolveActiveComposer()?.prompt ?? ctxRef.current.composer.prompt },
        state: runtimeStore.getSnapshot(bucketKey).state,
        data: runtimeStore.getSnapshot(bucketKey).data,
        lastOutput: runtimeStore.getSnapshot(bucketKey).lastOutput,
        lastExitCode: runtimeStore.getSnapshot(bucketKey).lastExitCode,
      }),
      refreshData,
    };
  }, [
    activeAgent,
    appendTimeline,
    bucketKey,
    compact,
    panel?.name,
    parsedPanel?.meta.title,
    paseo,
    refreshData,
    resolveActiveComposer,
    runShell,
    subscribeShell,
    t,
    toast,
    workspaceDir,
    workspaceId,
    workspaceLayout,
  ]);

  const runSteps = useCallback(
    (actionKey: string, steps: ActionStep[]) => {
      void runActionSteps(actionKey, steps, makeExecEnv());
    },
    [makeExecEnv],
  );

  const runNamedAction = useCallback(
    (actionId: string) => {
      if (!parsedPanel) return;
      const def = parsedPanel.actions[actionId];
      if (!def) {
        toast.error(t("undefinedAction", { id: actionId }));
        return;
      }
      if (def.confirm) {
        setPendingConfirm({
          title: actionId,
          message: def.confirm,
          actionKey: `named:${actionId}`,
          steps: def.steps,
        });
        return;
      }
      runSteps(`named:${actionId}`, def.steps);
    },
    [parsedPanel, runSteps, t, toast],
  );

  const triggerButton = useCallback(
    (btn: ButtonDef, buttonKey: string) => {
      let steps: ActionStep[] = [];
      let confirmText = btn.confirm;

      if (btn.actionRef) {
        const def = parsedPanel?.actions[btn.actionRef];
        if (!def) {
          toast.error(t("undefinedAction", { id: btn.actionRef }));
          return;
        }
        steps = def.steps;
        confirmText = confirmText ?? def.confirm;
      } else if (btn.inlineAction) {
        steps = [btn.inlineAction];
      } else {
        return;
      }

      if (confirmText) {
        setPendingConfirm({
          title: btn.label,
          message: confirmText === "确认执行此操作？" ? t("confirmDefaultMessage") : confirmText,
          actionKey: buttonKey,
          steps,
        });
        return;
      }
      runSteps(buttonKey, steps);
    },
    [parsedPanel, runSteps, t, toast],
  );

  const smSize = theme.fontSize?.sm ?? 12;
  const baseSize = theme.fontSize?.base ?? 13;
  const padding = compact ? 12 : 12;
  const iconBtnPad = compact ? 8 : 5;
  const isRefreshingAny = Object.values(runtime.dataLoading).some(Boolean);

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
      {usesComposerPrompt ? (
        <ComposerPromptBridge
          activeAgentId={activeAgentId}
          onPromptChange={setComposerPrompt}
        />
      ) : null}
      {/* Header bar */}
      <View
        style={{
          paddingHorizontal: padding,
          paddingTop: 10,
          paddingBottom: 8,
          borderBottomWidth: 1,
          borderBottomColor: theme.colors.border,
          gap: 8,
        }}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 6,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1 }}>
            <Icon
              name={parsedPanel?.meta.icon || "LayoutGrid"}
              size={15}
              color={theme.colors.accent}
            />
            <Text
              style={{
                color: theme.colors.foreground,
                fontSize: baseSize,
                fontWeight: "600",
                flexShrink: 1,
              }}
              numberOfLines={1}
            >
              {parsedPanel?.meta.title || panel?.name || t("pluginTitle")}
            </Text>
          </View>

          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            {panel ? (
              <>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("presetsButton")}
                  onPress={() => setPresetsOpen(true)}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 3,
                    paddingHorizontal: parsedPanel && parsedPanel.presets.length > 0 ? 7 : iconBtnPad,
                    paddingVertical: iconBtnPad,
                    borderRadius: 6,
                    backgroundColor:
                      parsedPanel && parsedPanel.presets.length > 0
                        ? `${theme.colors.accent}1f`
                        : theme.colors.surface1,
                  }}
                >
                  <Icon
                    name="Bookmark"
                    size={13}
                    color={
                      parsedPanel && parsedPanel.presets.length > 0
                        ? theme.colors.accent
                        : theme.colors.foregroundMuted
                    }
                  />
                  {parsedPanel && parsedPanel.presets.length > 0 ? (
                    <Text
                      style={{
                        color: theme.colors.accent,
                        fontSize: 10,
                        fontWeight: "600",
                      }}
                    >
                      {parsedPanel.presets.length}
                    </Text>
                  ) : null}
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("refreshData")}
                  onPress={() => void refreshData()}
                  style={{
                    padding: iconBtnPad,
                    borderRadius: 6,
                    backgroundColor: theme.colors.surface1,
                  }}
                >
                  {isRefreshingAny ? (
                    <ActivityIndicator size="small" color={theme.colors.foregroundMuted} />
                  ) : (
                    <Icon name="RefreshCw" size={13} color={theme.colors.foregroundMuted} />
                  )}
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("editSource")}
                  onPress={() => {
                    if (onEditSource) {
                      onEditSource(panel.path);
                    } else {
                      openPanelSourceInMainPane(workspaceLayout, panel.path, { compact });
                    }
                  }}
                  style={{
                    padding: iconBtnPad,
                    borderRadius: 6,
                    backgroundColor: theme.colors.surface1,
                  }}
                >
                  <Icon name="Pencil" size={13} color={theme.colors.foregroundMuted} />
                </Pressable>
              </>
            ) : null}
            {headerTrailing}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("openGuide")}
              onPress={openGuideModal}
              style={{
                padding: iconBtnPad,
                borderRadius: 6,
                backgroundColor: theme.colors.surface1,
              }}
            >
              <Icon name="BookOpen" size={13} color={theme.colors.foregroundMuted} />
            </Pressable>
          </View>
        </View>

        {/* Session runtime status bar */}
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 6,
            paddingHorizontal: 8,
            paddingVertical: 5,
            borderRadius: 7,
            backgroundColor: theme.colors.surface1,
            borderWidth: 1,
            borderColor: theme.colors.border,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 5, flex: 1 }}>
            <Icon name="Bot" size={12} color={theme.colors.foregroundMuted} />
            <Text
              style={{ color: theme.colors.foreground, fontSize: 11, flexShrink: 1 }}
              numberOfLines={1}
            >
              {activeAgent
                ? activeAgent.title || activeAgent.model || activeAgent.id.slice(0, 8)
                : t("noBoundSession")}
            </Text>
            {layoutInfo.activeFile ? (
              <Text
                style={{ color: theme.colors.foregroundMuted, fontSize: 10, flexShrink: 1 }}
                numberOfLines={1}
              >
                · {basename(layoutInfo.activeFile)}
              </Text>
            ) : null}
          </View>
          <ToneBadge
            label={activeAgent ? activeAgent.status : "workspace"}
            theme={theme}
          />
        </View>

        {headerBelowSession}
      </View>

      {/* Body */}
      {!panel || !parsedPanel ? (
        emptyState ?? null
      ) : (
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{ padding, gap: 10, paddingBottom: 28 }}
        >
          {parsedPanel.diagnostics.length > 0 ? (
            <View
              style={{
                padding: 8,
                borderRadius: 7,
                backgroundColor: `${theme.colors.statusWarning}1a`,
                borderWidth: 1,
                borderColor: `${theme.colors.statusWarning}55`,
                gap: 3,
              }}
            >
              {parsedPanel.diagnostics.map((d, i) => (
                <Text key={i} style={{ color: theme.colors.statusWarning, fontSize: 11 }}>
                  ⚠ {d}
                </Text>
              ))}
            </View>
          ) : null}

          <PanelNodeList
            nodes={parsedPanel.nodes}
            prefix={panel.id}
            env={{
              theme,
              compact,
              bucketKey,
              panelDir: panel.dir,
              workspaceId,
              workspaceDir,
              ctx: evalCtx,
              runtime,
              paseo,
              workspaceLayout,
              activeAgent: activeAgent
                ? {
                    id: activeAgent.id,
                    title: activeAgent.title,
                    status: activeAgent.status,
                    provider: activeAgent.provider,
                    model: activeAgent.model,
                    currentModeId: activeAgent.currentModeId,
                    thinkingOptionId: activeAgent.thinkingOptionId,
                    cwd: activeAgent.cwd,
                  }
                : null,
              getComposers,
              sectionCollapsed,
              onToggleSection: handleToggleSection,
              t,
              onTriggerButton: triggerButton,
              onRunSteps: runSteps,
              onRunNamedAction: runNamedAction,
              onRefreshData: refreshData,
              runShell,
              readAsset,
              readMedia,
            }}
          />

          <Text
            style={{
              color: theme.colors.foregroundMuted,
              fontSize: 10,
              marginTop: 6,
              textAlign: "right",
            }}
            numberOfLines={1}
          >
            {panel.relativePath}
          </Text>
        </ScrollView>
      )}

      {/* Presets modal */}
      {panel && parsedPanel ? (
        <PresetsModal
          open={presetsOpen}
          onOpenChange={setPresetsOpen}
          theme={theme}
          panel={panel}
          parsedPanel={parsedPanel}
          workspaceDir={workspaceDir}
          bucketKey={bucketKey}
          currentState={runtime.state}
          t={t}
        />
      ) : null}

      {/* Guide modal */}
      <Modal
        title={t("guideModalTitle")}
        icon={<Icon name="BookOpen" size={16} color={theme.colors.accent} />}
        open={guideOpen}
        onOpenChange={setGuideOpen}
      >
        <Modal.Content contentContainerStyle={{ padding: 16, gap: 12 }}>
          {guideDoc?.path ? (
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
                paddingHorizontal: 10,
                paddingVertical: 6,
                borderRadius: 7,
                backgroundColor: theme.colors.surface1,
                borderWidth: 1,
                borderColor: theme.colors.border,
              }}
            >
              <Text
                style={{
                  color: theme.colors.foregroundMuted,
                  fontSize: 11,
                  fontFamily: MONO_FONT,
                  flex: 1,
                }}
                numberOfLines={1}
              >
                {guideDoc.path}
              </Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  if (!guideDoc.path) return;
                  void copyText(guideDoc.path)
                    .then(() => toast.show(t("pathCopied"), { variant: "success" }))
                    .catch(() => toast.error(t("copyFailed")));
                }}
                style={{
                  paddingHorizontal: 8,
                  paddingVertical: 4,
                  borderRadius: 5,
                  backgroundColor: theme.colors.surface2,
                }}
              >
                <Text style={{ color: theme.colors.foreground, fontSize: 11 }}>
                  {t("copyPath")}
                </Text>
              </Pressable>
            </View>
          ) : null}

          {guideLoading && !guideDoc ? (
            <View style={{ paddingVertical: 24, alignItems: "center" }}>
              <ActivityIndicator color={theme.colors.accent} />
            </View>
          ) : (
            <Markdown>{guideDoc?.content ?? ""}</Markdown>
          )}
        </Modal.Content>
      </Modal>

      {/* Confirmation modal */}
      <Modal
        title={pendingConfirm?.title ?? t("confirmTitle")}
        open={Boolean(pendingConfirm)}
        onOpenChange={(open) => {
          if (!open) setPendingConfirm(null);
        }}
      >
        <Modal.Content contentContainerStyle={{ padding: 16, gap: 14 }}>
          <Text style={{ color: theme.colors.foreground, fontSize: baseSize }}>
            {pendingConfirm?.message}
          </Text>
          <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
            <Pressable
              accessibilityRole="button"
              onPress={() => setPendingConfirm(null)}
              style={{
                paddingHorizontal: 12,
                paddingVertical: 7,
                borderRadius: 6,
                backgroundColor: theme.colors.surface2,
              }}
            >
              <Text style={{ color: theme.colors.foreground, fontSize: smSize }}>
                {t("cancel")}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                const target = pendingConfirm;
                setPendingConfirm(null);
                if (target) {
                  runSteps(target.actionKey, target.steps);
                }
              }}
              style={{
                paddingHorizontal: 12,
                paddingVertical: 7,
                borderRadius: 6,
                backgroundColor: theme.colors.accent,
              }}
            >
              <Text
                style={{
                  color: theme.colors.accentForeground,
                  fontSize: smSize,
                  fontWeight: "600",
                }}
              >
                {t("confirmRun")}
              </Text>
            </Pressable>
          </View>
        </Modal.Content>
      </Modal>
    </View>
  );
}

/**
 * Dedicated Explorer workspace panel (`side-deck/deck`): discovers all project + global `.panel` files
 * and also responds to `params.path` when targeted from file clicks or "Edit Source".
 */
export function createSideDeckPanelComponent(
  subscribeShell: PluginClientContext["subscribe"],
  getComposers: PluginClientContext["composers"],
) {
  return function SideDeckPanel({
    theme,
    layout,
    workspaceId,
    params,
    revision,
    tab,
  }: PluginWorkspacePanelProps<z.infer<typeof deckParamsSchema>>) {
    const toast = useToast();
    const { t, locale } = useTranslation(messages);
    const workspaceLayout = useWorkspaceLayout(workspaceId);
    const listPanels = useRpc(listPanelsRpc);
    const readPanelFile = useRpc(readPanelFileRpc);
    const createStarter = useRpc(createStarterPanelRpc);

    const workspaceDir = useWorkspace(workspaceId, (ws) => ws.directory) ?? "";

    const [panels, setPanels] = useState<PanelFileRecord[]>([]);
    const [extraPanel, setExtraPanel] = useState<PanelFileRecord | null>(null);
    const [globalDir, setGlobalDir] = useState<string>("~/.paseo/panels");
    const [initialLoading, setInitialLoading] = useState(true);

    useEffect(() => {
      if (!workspaceDir) return;
      let cancelled = false;
      setInitialLoading(true);
      void listPanels({ workspaceDir })
        .then((res) => {
          if (!cancelled) {
            setPanels(res.panels);
            setGlobalDir(res.globalDir);
            setInitialLoading(false);
          }
        })
        .catch(() => {
          if (!cancelled) setInitialLoading(false);
        });
      return () => {
        cancelled = true;
      };
    }, [listPanels, workspaceDir]);

    const watchInput = useMemo(() => ({ workspaceDir }), [workspaceDir]);
    useSubscription(watchPanelsSub, watchInput, (event) => {
      setPanels(event.panels);
      setGlobalDir(event.globalDir);
      setInitialLoading(false);
    });

    const [tabState, setTabState] = useTabState(tab, tabStateSchema, {
      selectedPanelId: "",
      localCache: {},
    });
    const tabStateRef = useRef(tabState);
    tabStateRef.current = tabState;

    const setSelectedPanelId = useCallback(
      (selectedPanelId: string) => {
        if (tabStateRef.current.selectedPanelId === selectedPanelId) return;
        const next = {
          selectedPanelId,
          localCache: tabStateRef.current.localCache,
        };
        tabStateRef.current = next;
        setTabState(next);
      },
      [setTabState],
    );

    const handlePersistLocalCache = useCallback(
      (bucketKey: string, entry: LocalCachedBucket) => {
        const nextCache = mergeLocalCacheMap(tabStateRef.current.localCache, bucketKey, entry);
        const next = {
          selectedPanelId: tabStateRef.current.selectedPanelId,
          localCache: nextCache,
        };
        tabStateRef.current = next;
        setTabState(next);
      },
      [setTabState],
    );

    // When targeted with `params.path` (e.g. from file click or edit-source handoff), select that panel
    useEffect(() => {
      const targetPath = params.path?.trim();
      if (!targetPath) return;

      const match = panels.find(
        (p) => p.path === targetPath || p.relativePath === targetPath,
      );
      if (match) {
        setExtraPanel(null);
        setSelectedPanelId(match.id);
        return;
      }

      if (!workspaceDir) return;
      let cancelled = false;
      void readPanelFile({ workspaceDir, filePath: targetPath })
        .then((res) => {
          if (!cancelled) {
            setExtraPanel(res.panel);
            setSelectedPanelId(res.panel.id);
          }
        })
        .catch(() => {
          // ignore if file cannot be loaded
        });
      return () => {
        cancelled = true;
      };
    }, [params.path, revision, panels, readPanelFile, setSelectedPanelId, workspaceDir]);

    const allPanels = useMemo(() => {
      if (!extraPanel) return panels;
      if (panels.some((p) => p.id === extraPanel.id)) return panels;
      return [extraPanel, ...panels];
    }, [extraPanel, panels]);

    const selectedPanel: PanelFileRecord | null = useMemo(() => {
      if (allPanels.length === 0) return null;
      const found = allPanels.find((p) => p.id === tabState.selectedPanelId);
      return found ?? allPanels[0];
    }, [allPanels, tabState.selectedPanelId]);

    const [createModalOpen, setCreateModalOpen] = useState(false);
    const [newPanelName, setNewPanelName] = useState("dev.panel");
    const [newPanelScope, setNewPanelScope] = useState<"workspace" | "global">("workspace");
    const [creating, setCreating] = useState(false);

    const handleCreateStarter = async (
      scope: "workspace" | "global",
      filename?: string,
    ) => {
      if (!workspaceDir && scope === "workspace") {
        toast.error(t("workspaceDirUnavailable"));
        return;
      }
      setCreating(true);
      try {
        const res = await createStarter({ workspaceDir, scope, filename, locale });
        toast.show(
          res.created
            ? t("fileCreated", { name: basename(res.path) })
            : t("fileAlreadyExists", { name: basename(res.path) }),
          { variant: "success" },
        );
        setCreateModalOpen(false);
        const refreshed = await listPanels({ workspaceDir });
        setPanels(refreshed.panels);
        const createdRec = refreshed.panels.find((p) => p.path === res.path);
        if (createdRec) {
          setSelectedPanelId(createdRec.id);
        }
        openPanelSourceInMainPane(workspaceLayout, res.path, { compact: layout.compact });
      } catch (err) {
        toast.error(err instanceof Error ? err.message : t("createFailed"));
      } finally {
        setCreating(false);
      }
    };

    const smSize = theme.fontSize?.sm ?? 12;
    const iconBtnPad = layout.compact ? 8 : 5;

    const panelSwitcher =
      allPanels.length > 1 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <View style={{ flexDirection: "row", gap: 6, paddingVertical: 1 }}>
            {allPanels.map((p) => {
              const active = p.id === selectedPanel?.id;
              return (
                <Pressable
                  key={p.id}
                  accessibilityRole="button"
                  onPress={() => setSelectedPanelId(p.id)}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 4,
                    paddingHorizontal: 9,
                    paddingVertical: layout.compact ? 6 : 4,
                    borderRadius: 6,
                    backgroundColor: active ? theme.colors.accent : theme.colors.surface1,
                    borderWidth: 1,
                    borderColor: active ? theme.colors.accent : theme.colors.border,
                  }}
                >
                  <Text
                    style={{
                      color: active ? theme.colors.accentForeground : theme.colors.foregroundMuted,
                      fontSize: 10,
                      fontWeight: "600",
                    }}
                  >
                    {p.scope === "workspace" ? t("scopeWorkspace") : t("scopeGlobal")}
                  </Text>
                  <Text
                    style={{
                      color: active ? theme.colors.accentForeground : theme.colors.foreground,
                      fontSize: 11,
                      fontWeight: active ? "600" : "400",
                    }}
                  >
                    {p.name}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </ScrollView>
      ) : null;

    const emptyState =
      initialLoading && allPanels.length === 0 ? (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 8 }}>
          <ActivityIndicator color={theme.colors.accent} />
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: smSize }}>
            {t("scanningPanels")}
          </Text>
        </View>
      ) : (
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16, gap: 14 }}>
          <View
            style={{
              backgroundColor: theme.colors.surface1,
              borderColor: theme.colors.border,
              borderWidth: 1,
              borderRadius: 10,
              padding: 14,
              gap: 10,
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Icon name="LayoutGrid" size={18} color={theme.colors.accent} />
              <Text
                style={{
                  color: theme.colors.foreground,
                  fontSize: theme.fontSize?.lg ?? 15,
                  fontWeight: "600",
                }}
              >
                {t("noPanelsTitle")}
              </Text>
            </View>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: smSize, lineHeight: 18 }}>
              {t("noPanelsDesc", { globalDir })}
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 4 }}>
              <Pressable
                accessibilityRole="button"
                disabled={creating}
                onPress={() => void handleCreateStarter("workspace", "dev.panel")}
                style={{
                  paddingHorizontal: 12,
                  paddingVertical: 8,
                  borderRadius: 7,
                  backgroundColor: theme.colors.accent,
                }}
              >
                <Text
                  style={{
                    color: theme.colors.accentForeground,
                    fontSize: smSize,
                    fontWeight: "600",
                  }}
                >
                  {t("createWorkspaceStarter")}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={creating}
                onPress={() => void handleCreateStarter("global", "quick.panel")}
                style={{
                  paddingHorizontal: 12,
                  paddingVertical: 8,
                  borderRadius: 7,
                  backgroundColor: theme.colors.surface2,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                }}
              >
                <Text style={{ color: theme.colors.foreground, fontSize: smSize }}>
                  {t("createGlobalStarter")}
                </Text>
              </Pressable>
            </View>
          </View>
        </ScrollView>
      );

    return (
      <>
        <SideDeckCanvas
          theme={theme}
          compact={layout.compact}
          workspaceId={workspaceId}
          tabId={tab.id}
          panel={selectedPanel}
          getComposers={getComposers}
          localCache={tabState.localCache}
          onPersistLocalCache={handlePersistLocalCache}
          onFocusPanel={(panelPath, panelId) => {
            const match = allPanels.find(
              (p) => p.id === panelId || p.path === panelPath || p.relativePath === panelPath,
            );
            if (match && match.id !== selectedPanel?.id) {
              setSelectedPanelId(match.id);
            }
          }}
          subscribeShell={subscribeShell}
          headerTrailing={
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("newPanel")}
              onPress={() => {
                setNewPanelScope("workspace");
                setNewPanelName("dev.panel");
                setCreateModalOpen(true);
              }}
              style={{
                padding: iconBtnPad,
                borderRadius: 6,
                backgroundColor: theme.colors.surface1,
              }}
            >
              <Icon name="Plus" size={13} color={theme.colors.foregroundMuted} />
            </Pressable>
          }
          headerBelowSession={panelSwitcher}
          emptyState={emptyState}
          onEditSource={(panelPath) =>
            openPanelSourceInMainPane(workspaceLayout, panelPath, { compact: layout.compact })
          }
        />

        <Modal
          title={t("createModalTitle")}
          open={createModalOpen}
          onOpenChange={setCreateModalOpen}
        >
          <Modal.Content contentContainerStyle={{ padding: 16, gap: 12 }}>
            <View style={{ gap: 6 }}>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
                {t("scopeLabel")}
              </Text>
              <View style={{ flexDirection: "row", gap: 8 }}>
                {(["workspace", "global"] as const).map((sc) => {
                  const active = newPanelScope === sc;
                  return (
                    <Pressable
                      key={sc}
                      accessibilityRole="button"
                      onPress={() => {
                        setNewPanelScope(sc);
                        if (sc === "global" && newPanelName === "dev.panel") {
                          setNewPanelName("quick.panel");
                        } else if (sc === "workspace" && newPanelName === "quick.panel") {
                          setNewPanelName("dev.panel");
                        }
                      }}
                      style={{
                        flex: 1,
                        paddingVertical: 8,
                        borderRadius: 7,
                        alignItems: "center",
                        backgroundColor: active ? theme.colors.accent : theme.colors.surface2,
                      }}
                    >
                      <Text
                        style={{
                          color: active ? theme.colors.accentForeground : theme.colors.foreground,
                          fontSize: 12,
                          fontWeight: "600",
                        }}
                      >
                        {sc === "workspace" ? t("scopeWorkspaceBtn") : t("scopeGlobalBtn")}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <View style={{ gap: 6 }}>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
                {t("filenameLabel")}
              </Text>
              <TextInput
                value={newPanelName}
                onChangeText={setNewPanelName}
                placeholder={t("filenamePlaceholder")}
                placeholderTextColor={theme.colors.foregroundMuted}
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 8,
                  borderRadius: 7,
                  backgroundColor: theme.colors.surface0,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  color: theme.colors.foreground,
                  fontSize: 13,
                }}
              />
            </View>

            <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
              <Pressable
                accessibilityRole="button"
                onPress={() => setCreateModalOpen(false)}
                style={{
                  paddingHorizontal: 12,
                  paddingVertical: 7,
                  borderRadius: 6,
                  backgroundColor: theme.colors.surface2,
                }}
              >
                <Text style={{ color: theme.colors.foreground, fontSize: smSize }}>
                  {t("cancel")}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={creating}
                onPress={() => void handleCreateStarter(newPanelScope, newPanelName)}
                style={{
                  paddingHorizontal: 14,
                  paddingVertical: 7,
                  borderRadius: 6,
                  backgroundColor: theme.colors.accent,
                }}
              >
                <Text
                  style={{
                    color: theme.colors.accentForeground,
                    fontSize: smSize,
                    fontWeight: "600",
                  }}
                >
                  {creating ? t("creating") : t("createAndEdit")}
                </Text>
              </Pressable>
            </View>
          </Modal.Content>
        </Modal>
      </>
    );
  };
}

/**
 * File panel (`addFilePanel` for `*.panel` ONLY — completely decoupled from `.md`):
 * When a user clicks any `.panel` file in the file tree, renders it as SideDeck AND
 * automatically moves the tab into the Explorer sidebar so `.panel` views stay in the sidebar.
 */
export function createSideDeckFilePanelComponent(
  subscribeShell: PluginClientContext["subscribe"],
  getComposers: PluginClientContext["composers"],
) {
  return function SideDeckFilePanel({
    theme,
    layout,
    workspaceId,
    file,
    tab,
  }: PluginFilePanelProps) {
    const { t } = useTranslation(messages);
    const workspaceLayout = useWorkspaceLayout(workspaceId);
    const workspaceDir = useWorkspace(workspaceId, (ws) => ws.directory) ?? "";
    const fileState = useFileText(file);
    const { setTitle } = tab;
    const iconBtnPad = layout.compact ? 8 : 5;

    const [fileTabState, setFileTabState] = useTabState(tab, fileTabStateSchema, {
      localCache: {},
    });
    const fileTabStateRef = useRef(fileTabState);
    fileTabStateRef.current = fileTabState;

    const handlePersistFileLocalCache = useCallback(
      (bucketKey: string, entry: LocalCachedBucket) => {
        const next = {
          localCache: mergeLocalCacheMap(fileTabStateRef.current.localCache, bucketKey, entry),
        };
        fileTabStateRef.current = next;
        setFileTabState(next);
      },
      [setFileTabState],
    );

    // Enforce sidebar-only display on desktop: if opened in a main pane, snap into Explorer!
    const myPane = useWorkspaceLayout(workspaceId, (state) => {
      const myTab = state.tabs.find((tItem) => tItem.id === tab.id);
      if (!myTab) {
        return { paneId: null as string | null, kind: null as "main" | "explorer" | null };
      }
      const pane = state.panes.find((p) => p.id === myTab.paneId);
      return {
        paneId: myTab.paneId,
        kind: pane?.kind ?? null,
      };
    });

    const attemptedPaneRef = useRef<string | null>(null);
    useEffect(() => {
      if (myPane.kind === "explorer") {
        attemptedPaneRef.current = null;
        return;
      }
      if (layout.compact) return;
      if (myPane.kind !== "main" || !myPane.paneId) return;
      if (attemptedPaneRef.current === myPane.paneId) return;
      attemptedPaneRef.current = myPane.paneId;

      try {
        workspaceLayout.move(tab.id, { type: "explorer" });
        workspaceLayout.explorer.show();
      } catch {
        // If layout refuses to move (e.g. only remaining tab in workspace), stay rendered cleanly
      }
    }, [layout.compact, myPane.kind, myPane.paneId, tab.id, workspaceLayout]);

    const handleParsedTitle = useCallback(
      (title: string | null) => {
        setTitle?.(title ? title : null);
      },
      [setTitle],
    );

    const panelRecord: PanelFileRecord | null = useMemo(() => {
      if (fileState.status !== "ready") return null;
      const inWorkspace = Boolean(
        workspaceDir &&
          (file.path === workspaceDir || file.path.startsWith(`${workspaceDir}/`)),
      );
      const scope: "workspace" | "global" = inWorkspace ? "workspace" : "global";
      const relativePath = inWorkspace
        ? file.path.slice(workspaceDir.length + 1)
        : file.name;
      return {
        id: `${scope}:${file.path}`,
        scope,
        name: stripPanelExt(file.name),
        path: file.path,
        relativePath,
        dir: dirname(file.path),
        content: fileState.text,
        mtimeMs: file.modifiedAt ? Date.parse(file.modifiedAt) || 0 : 0,
      };
    }, [file.modifiedAt, file.name, file.path, fileState, workspaceDir]);

    if (fileState.status === "loading") {
      return <Loading />;
    }

    if (fileState.status === "error") {
      return (
        <View
          style={{
            flex: 1,
            padding: 16,
            backgroundColor: theme.colors.surface0,
            justifyContent: "center",
            gap: 8,
          }}
        >
          <Text style={{ color: theme.colors.statusDanger, fontSize: theme.fontSize?.base ?? 13 }}>
            {t("cannotReadFile", { message: fileState.error.message })}
          </Text>
        </View>
      );
    }

    return (
      <SideDeckCanvas
        theme={theme}
        compact={layout.compact}
        workspaceId={workspaceId}
        tabId={tab.id}
        panel={panelRecord}
        subscribeShell={subscribeShell}
        getComposers={getComposers}
        localCache={fileTabState.localCache}
        onPersistLocalCache={handlePersistFileLocalCache}
        onParsedTitle={handleParsedTitle}
        headerTrailing={
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("openAllPanels")}
            onPress={() => {
              workspaceLayout.open(
                { panelId: "deck", params: { path: file.path } },
                { placement: { type: "explorer" }, intent: "reveal" },
              );
              workspaceLayout.explorer.show();
            }}
            style={{
              padding: iconBtnPad,
              borderRadius: 6,
              backgroundColor: theme.colors.surface1,
            }}
          >
            <Icon name="PanelsTopLeft" size={13} color={theme.colors.foregroundMuted} />
          </Pressable>
        }
        onEditSource={(panelPath) =>
          openPanelSourceInMainPane(workspaceLayout, panelPath, {
            keepDeckInExplorer: true,
            compact: layout.compact,
          })
        }
      />
    );
  };
}
