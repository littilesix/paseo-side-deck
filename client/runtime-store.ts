import { useSyncExternalStore } from "react";
import type {
  RuntimeMutation,
  ScalarValue,
  SessionPanelRuntimeSnapshot,
} from "../shared/contracts";

export interface OutputChannelState {
  text: string;
  running: boolean;
  exitCode: number | null;
  durationMs: number | null;
  command: string;
  updatedAt: number;
}

export interface SessionPanelRuntime {
  state: Record<string, ScalarValue>;
  data: Record<string, string>;
  dataLoading: Record<string, boolean>;
  outputs: Record<string, OutputChannelState>;
  lastOutput: string;
  lastExitCode: number | null;
  runningActions: Record<string, boolean>;
}

const EMPTY_RUNTIME: SessionPanelRuntime = {
  state: {},
  data: {},
  dataLoading: {},
  outputs: {},
  lastOutput: "",
  lastExitCode: null,
  runningActions: {},
};

const MAX_OUTPUT_CHARS = 128_000;

export interface LocalCachedOutput {
  text: string;
  exitCode: number | null;
  command: string;
  updatedAt: number;
}

export interface LocalCachedBucket {
  state: Record<string, ScalarValue>;
  outputs: Record<string, LocalCachedOutput>;
  updatedAt: number;
}

export type RemoteRuntimeMutator = (
  sessionKey: string,
  panelId: string,
  mutation: RuntimeMutation,
  clientId: string,
) => void;

const RUNTIME_CLIENT_ID = `sd_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

export function getRuntimeClientId(): string {
  return RUNTIME_CLIENT_ID;
}

function shallowRecordEqual<T>(
  a: Record<string, T>,
  b: Record<string, T>,
): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const k of keysA) {
    if (!Object.prototype.hasOwnProperty.call(b, k) || a[k] !== b[k]) {
      return false;
    }
  }
  return true;
}

function outputsEqual(
  a: Record<string, OutputChannelState>,
  b: Record<string, OutputChannelState>,
): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const k of keysA) {
    const va = a[k];
    const vb = b[k];
    if (
      !vb ||
      va.text !== vb.text ||
      va.running !== vb.running ||
      va.exitCode !== vb.exitCode ||
      va.durationMs !== vb.durationMs ||
      va.command !== vb.command ||
      va.updatedAt !== vb.updatedAt
    ) {
      return false;
    }
  }
  return true;
}

function runtimeBucketEqual(a: SessionPanelRuntime, b: SessionPanelRuntime): boolean {
  return (
    a.lastOutput === b.lastOutput &&
    a.lastExitCode === b.lastExitCode &&
    shallowRecordEqual(a.state, b.state) &&
    shallowRecordEqual(a.data, b.data) &&
    shallowRecordEqual(a.runningActions, b.runningActions) &&
    outputsEqual(a.outputs, b.outputs)
  );
}

function splitBucketKey(bucketKey: string): { sessionKey: string; panelId: string } | null {
  const sep = bucketKey.indexOf("::");
  if (sep <= 0) return null;
  const sessionKey = bucketKey.slice(0, sep);
  const panelId = bucketKey.slice(sep + 2);
  if (!sessionKey || !panelId || panelId === "none") return null;
  return { sessionKey, panelId };
}

class SideDeckRuntimeStore {
  private buckets = new Map<string, SessionPanelRuntime>();
  private listeners = new Set<() => void>();
  private abortHandles = new Map<string, () => void>();
  private localRunningActions = new Map<string, Set<string>>();
  private recentlyClearedActions = new Map<string, number>();
  private recentlyClearedOutputs = new Map<string, number>();
  private knownRemoteOutputs = new Map<string, Set<string>>();
  private remoteHydratedBuckets = new Set<string>();
  private dirtyLocalBuckets = new Set<string>();
  private remoteMutator: RemoteRuntimeMutator | null = null;
  private pendingStateSync = new Map<string, { patch: Record<string, ScalarValue>; timer: ReturnType<typeof setTimeout> }>();
  private pendingDataSync = new Map<string, { patch: Record<string, string>; timer: ReturnType<typeof setTimeout> }>();
  private pendingOutputSync = new Map<string, ReturnType<typeof setTimeout>>();
  private pendingCoalescedNotify: ReturnType<typeof setTimeout> | null = null;

  setRemoteMutator(mutator: RemoteRuntimeMutator | null): void {
    this.remoteMutator = mutator;
  }

  private emitRemote(bucketKey: string, mutation: RuntimeMutation): void {
    if (!this.remoteMutator) return;
    const parts = splitBucketKey(bucketKey);
    if (!parts) return;
    try {
      this.remoteMutator(parts.sessionKey, parts.panelId, mutation, RUNTIME_CLIENT_ID);
    } catch {
      // ignore transient sync failure
    }
  }

  private scheduleStateSync(bucketKey: string, patch: Record<string, ScalarValue>): void {
    if (!this.remoteMutator) return;
    const existing = this.pendingStateSync.get(bucketKey);
    if (existing) {
      Object.assign(existing.patch, patch);
      return;
    }
    const pendingPatch = { ...patch };
    const timer = setTimeout(() => {
      this.pendingStateSync.delete(bucketKey);
      this.emitRemote(bucketKey, { op: "patch-state", patch: pendingPatch });
    }, 60);
    this.pendingStateSync.set(bucketKey, { patch: pendingPatch, timer });
  }

  private scheduleDataSync(bucketKey: string, patch: Record<string, string>): void {
    if (!this.remoteMutator) return;
    const existing = this.pendingDataSync.get(bucketKey);
    if (existing) {
      Object.assign(existing.patch, patch);
      return;
    }
    const pendingPatch = { ...patch };
    const timer = setTimeout(() => {
      this.pendingDataSync.delete(bucketKey);
      this.emitRemote(bucketKey, { op: "patch-data", patch: pendingPatch });
    }, 45);
    this.pendingDataSync.set(bucketKey, { patch: pendingPatch, timer });
  }

  private scheduleOutputSync(bucketKey: string, outputId: string, immediate = false): void {
    if (!this.remoteMutator) return;
    const syncKey = `${bucketKey}::${outputId}`;
    const existing = this.pendingOutputSync.get(syncKey);
    if (immediate) {
      if (existing) {
        clearTimeout(existing);
        this.pendingOutputSync.delete(syncKey);
      }
      const ch = this.buckets.get(bucketKey)?.outputs[outputId];
      if (ch) {
        this.emitRemote(bucketKey, { op: "set-output", outputId, channel: ch });
      }
      return;
    }
    if (existing) return;
    const timer = setTimeout(() => {
      this.pendingOutputSync.delete(syncKey);
      const ch = this.buckets.get(bucketKey)?.outputs[outputId];
      if (ch) {
        this.emitRemote(bucketKey, { op: "set-output", outputId, channel: ch });
      }
    }, 150);
    this.pendingOutputSync.set(syncKey, timer);
  }

  private notify() {
    if (this.pendingCoalescedNotify) {
      clearTimeout(this.pendingCoalescedNotify);
      this.pendingCoalescedNotify = null;
    }
    for (const listener of this.listeners) {
      listener();
    }
  }

  /** Coalesces rapid bursts (streaming stdout chunks, parallel data: finishes) to ~30fps. */
  private scheduleCoalescedNotify() {
    if (this.pendingCoalescedNotify) return;
    this.pendingCoalescedNotify = setTimeout(() => {
      this.pendingCoalescedNotify = null;
      for (const listener of this.listeners) {
        listener();
      }
    }, 32);
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  makeKey(sessionKey: string, panelId: string): string {
    return `${sessionKey}::${panelId}`;
  }

  getSnapshot(bucketKey: string): SessionPanelRuntime {
    return this.buckets.get(bucketKey) ?? EMPTY_RUNTIME;
  }

  /**
   * L1 client local cache hydration (from Paseo `tab.state`):
   * Restores last working state and lightweight outputs synchronously on reload
   * WITHOUT emitting remote mutations, so newer daemon L2 state is never clobbered.
   */
  hydrateLocalCache(bucketKey: string, cached: LocalCachedBucket | undefined): boolean {
    if (!cached) return false;
    if (this.remoteHydratedBuckets.has(bucketKey) || this.dirtyLocalBuckets.has(bucketKey)) {
      return false;
    }
    const existing = this.buckets.get(bucketKey);
    const nextState: Record<string, ScalarValue> = {
      ...(existing?.state ?? {}),
      ...cached.state,
    };
    const nextOutputs: Record<string, OutputChannelState> = {
      ...(existing?.outputs ?? {}),
    };
    for (const [outId, ch] of Object.entries(cached.outputs)) {
      if (!nextOutputs[outId]) {
        nextOutputs[outId] = {
          text: ch.text,
          running: false,
          exitCode: ch.exitCode,
          durationMs: null,
          command: ch.command,
          updatedAt: ch.updatedAt,
        };
      }
    }

    const next: SessionPanelRuntime = {
      state: nextState,
      data: existing?.data ?? {},
      dataLoading: existing?.dataLoading ?? {},
      outputs: nextOutputs,
      lastOutput: existing?.lastOutput ?? "",
      lastExitCode: existing?.lastExitCode ?? null,
      runningActions: existing?.runningActions ?? {},
    };

    if (existing && runtimeBucketEqual(existing, next)) {
      return false;
    }
    this.buckets.set(bucketKey, next);
    this.notify();
    return true;
  }

  applyServerSessionSnapshot(
    sessionKey: string,
    serverBuckets: Record<string, SessionPanelRuntimeSnapshot>,
  ): void {
    let changed = false;
    for (const [panelId, remote] of Object.entries(serverBuckets)) {
      const bucketKey = this.makeKey(sessionKey, panelId);
      this.remoteHydratedBuckets.add(bucketKey);
      const local = this.buckets.get(bucketKey);
      const pendingPatch = this.pendingStateSync.get(bucketKey)?.patch;

      const mergedState: Record<string, ScalarValue> = {
        ...(local?.state ?? {}),
        ...remote.state,
        ...(pendingPatch ?? {}),
      };
      const mergedData: Record<string, string> = {
        ...(local?.data ?? {}),
        ...remote.data,
      };
      const now = Date.now();
      const prevRemoteOutKeys = this.knownRemoteOutputs.get(bucketKey) ?? new Set<string>();
      const nextRemoteOutKeys = new Set<string>(Object.keys(remote.outputs));
      const mergedOutputs: Record<string, OutputChannelState> = {};

      for (const [outId, ch] of Object.entries(remote.outputs)) {
        const clearedAt = this.recentlyClearedOutputs.get(`${bucketKey}::${outId}`);
        if (clearedAt !== undefined) {
          if (now - clearedAt < 3000 && ch.updatedAt <= clearedAt) {
            continue;
          }
          if (now - clearedAt >= 3000) {
            this.recentlyClearedOutputs.delete(`${bucketKey}::${outId}`);
          }
        }
        const localCh = local?.outputs[outId];
        const hasLocalStream = this.abortHandles.has(`${bucketKey}::${outId}`);
        if (localCh && (hasLocalStream || localCh.updatedAt > ch.updatedAt)) {
          mergedOutputs[outId] = localCh;
        } else {
          mergedOutputs[outId] = { ...ch };
        }
      }
      if (local) {
        for (const [outId, localCh] of Object.entries(local.outputs)) {
          if (mergedOutputs[outId]) continue;
          const wasExplicitlyClearedOnServer = prevRemoteOutKeys.has(outId) && !nextRemoteOutKeys.has(outId);
          if (!wasExplicitlyClearedOnServer || this.abortHandles.has(`${bucketKey}::${outId}`)) {
            mergedOutputs[outId] = localCh;
          }
        }
      }
      this.knownRemoteOutputs.set(bucketKey, nextRemoteOutKeys);

      // Authoritative remote runningActions + currently active local actions (never resurrect finished keys)
      const mergedRunningActions: Record<string, boolean> = {};
      for (const [actKey, isRun] of Object.entries(remote.runningActions)) {
        if (!isRun) continue;
        const clearedAt = this.recentlyClearedActions.get(`${bucketKey}::${actKey}`);
        if (clearedAt !== undefined) {
          if (now - clearedAt < 3000) continue;
          this.recentlyClearedActions.delete(`${bucketKey}::${actKey}`);
        }
        mergedRunningActions[actKey] = true;
      }
      const localSet = this.localRunningActions.get(bucketKey);
      if (localSet) {
        for (const actKey of localSet) {
          mergedRunningActions[actKey] = true;
        }
      }

      const next: SessionPanelRuntime = {
        state: mergedState,
        data: mergedData,
        dataLoading: local?.dataLoading ?? {},
        outputs: mergedOutputs,
        lastOutput: remote.lastOutput || local?.lastOutput || "",
        lastExitCode: remote.lastExitCode !== null ? remote.lastExitCode : (local?.lastExitCode ?? null),
        runningActions: mergedRunningActions,
      };

      if (local && runtimeBucketEqual(local, next)) {
        continue;
      }

      this.buckets.set(bucketKey, next);
      changed = true;
    }

    if (changed) {
      this.notify();
    }
  }

  ensureDefaults(bucketKey: string, defaults: Record<string, ScalarValue>): void {
    const existing = this.buckets.get(bucketKey);
    if (!existing) {
      this.buckets.set(bucketKey, {
        ...EMPTY_RUNTIME,
        state: { ...defaults },
        data: {},
        dataLoading: {},
        outputs: {},
        runningActions: {},
      });
      this.notify();
      if (Object.keys(defaults).length > 0) {
        this.emitRemote(bucketKey, { op: "ensure-defaults", defaults });
      }
      return;
    }

    let changed = false;
    const nextState = { ...existing.state };
    for (const [k, v] of Object.entries(defaults)) {
      if (!Object.prototype.hasOwnProperty.call(nextState, k)) {
        nextState[k] = v;
        changed = true;
      }
    }
    if (changed) {
      this.buckets.set(bucketKey, { ...existing, state: nextState });
      this.notify();
      this.emitRemote(bucketKey, { op: "ensure-defaults", defaults });
    }
  }

  setStateValue(bucketKey: string, key: string, value: ScalarValue): void {
    this.dirtyLocalBuckets.add(bucketKey);
    const cur = this.buckets.get(bucketKey) ?? {
      ...EMPTY_RUNTIME,
      state: {},
      data: {},
      dataLoading: {},
      outputs: {},
      runningActions: {},
    };
    if (cur.state[key] === value) return;
    this.buckets.set(bucketKey, {
      ...cur,
      state: { ...cur.state, [key]: value },
    });
    this.notify();
    this.scheduleStateSync(bucketKey, { [key]: value });
  }

  patchState(bucketKey: string, patch: Record<string, ScalarValue>): void {
    this.dirtyLocalBuckets.add(bucketKey);
    const cur = this.buckets.get(bucketKey) ?? {
      ...EMPTY_RUNTIME,
      state: {},
      data: {},
      dataLoading: {},
      outputs: {},
      runningActions: {},
    };
    this.buckets.set(bucketKey, {
      ...cur,
      state: { ...cur.state, ...patch },
    });
    this.notify();
    this.scheduleStateSync(bucketKey, patch);
  }

  setDataLoading(bucketKey: string, key: string, loading: boolean): void {
    this.setDataLoadingBatch(bucketKey, [key], loading);
  }

  setDataLoadingBatch(bucketKey: string, keys: readonly string[], loading: boolean): void {
    if (keys.length === 0) return;
    const cur = this.buckets.get(bucketKey) ?? {
      ...EMPTY_RUNTIME,
      state: {},
      data: {},
      dataLoading: {},
      outputs: {},
      runningActions: {},
    };
    let changed = false;
    const nextLoading = { ...cur.dataLoading };
    for (const key of keys) {
      if (Boolean(nextLoading[key]) !== loading) {
        nextLoading[key] = loading;
        changed = true;
      }
    }
    if (!changed) return;
    this.buckets.set(bucketKey, {
      ...cur,
      dataLoading: nextLoading,
    });
    this.notify();
  }

  setDataValue(bucketKey: string, key: string, value: string): void {
    const cur = this.buckets.get(bucketKey) ?? {
      ...EMPTY_RUNTIME,
      state: {},
      data: {},
      dataLoading: {},
      outputs: {},
      runningActions: {},
    };
    if (cur.data[key] === value && !cur.dataLoading[key]) return;
    const dataChanged = cur.data[key] !== value;
    this.buckets.set(bucketKey, {
      ...cur,
      data: dataChanged ? { ...cur.data, [key]: value } : cur.data,
      dataLoading: { ...cur.dataLoading, [key]: false },
    });
    this.scheduleCoalescedNotify();
    if (dataChanged) {
      this.scheduleDataSync(bucketKey, { [key]: value });
    }
  }

  setActionRunning(bucketKey: string, actionKey: string, running: boolean): void {
    const cur = this.buckets.get(bucketKey) ?? {
      ...EMPTY_RUNTIME,
      state: {},
      data: {},
      dataLoading: {},
      outputs: {},
      runningActions: {},
    };
    const next = { ...cur.runningActions };
    const trackKey = `${bucketKey}::${actionKey}`;
    if (running) {
      next[actionKey] = true;
      this.recentlyClearedActions.delete(trackKey);
      let set = this.localRunningActions.get(bucketKey);
      if (!set) {
        set = new Set();
        this.localRunningActions.set(bucketKey, set);
      }
      set.add(actionKey);
    } else {
      delete next[actionKey];
      this.localRunningActions.get(bucketKey)?.delete(actionKey);
      this.recentlyClearedActions.set(trackKey, Date.now());
    }
    this.buckets.set(bucketKey, { ...cur, runningActions: next });
    this.notify();
    this.emitRemote(bucketKey, { op: "set-action-running", actionKey, running });
  }

  setLastResult(bucketKey: string, output: string, exitCode: number | null): void {
    const cur = this.buckets.get(bucketKey) ?? {
      ...EMPTY_RUNTIME,
      state: {},
      data: {},
      dataLoading: {},
      outputs: {},
      runningActions: {},
    };
    this.buckets.set(bucketKey, {
      ...cur,
      lastOutput: output,
      lastExitCode: exitCode,
    });
    this.notify();
    this.emitRemote(bucketKey, { op: "set-last-result", lastOutput: output, lastExitCode: exitCode });
  }

  startOutput(bucketKey: string, outputId: string, command: string): void {
    this.dirtyLocalBuckets.add(bucketKey);
    const cur = this.buckets.get(bucketKey) ?? {
      ...EMPTY_RUNTIME,
      state: {},
      data: {},
      dataLoading: {},
      outputs: {},
      runningActions: {},
    };
    this.buckets.set(bucketKey, {
      ...cur,
      outputs: {
        ...cur.outputs,
        [outputId]: {
          text: "",
          running: true,
          exitCode: null,
          durationMs: null,
          command,
          updatedAt: Date.now(),
        },
      },
    });
    this.notify();
    this.scheduleOutputSync(bucketKey, outputId, true);
  }

  appendOutput(bucketKey: string, outputId: string, chunk: string): void {
    const cur = this.buckets.get(bucketKey);
    if (!cur) return;
    const prev = cur.outputs[outputId] ?? {
      text: "",
      running: true,
      exitCode: null,
      durationMs: null,
      command: "",
      updatedAt: Date.now(),
    };
    let nextText = prev.text + chunk;
    if (nextText.length > MAX_OUTPUT_CHARS) {
      nextText = nextText.slice(nextText.length - MAX_OUTPUT_CHARS);
    }
    this.buckets.set(bucketKey, {
      ...cur,
      outputs: {
        ...cur.outputs,
        [outputId]: {
          ...prev,
          text: nextText,
          updatedAt: Date.now(),
        },
      },
    });
    this.scheduleCoalescedNotify();
    this.scheduleOutputSync(bucketKey, outputId, false);
  }

  finishOutput(
    bucketKey: string,
    outputId: string,
    exitCode: number | null,
    durationMs: number | null,
  ): void {
    const cur = this.buckets.get(bucketKey);
    if (!cur) return;
    const prev = cur.outputs[outputId];
    if (!prev) return;
    this.buckets.set(bucketKey, {
      ...cur,
      lastOutput: prev.text.trim(),
      lastExitCode: exitCode,
      outputs: {
        ...cur.outputs,
        [outputId]: {
          ...prev,
          running: false,
          exitCode,
          durationMs,
          updatedAt: Date.now(),
        },
      },
    });
    this.notify();
    this.scheduleOutputSync(bucketKey, outputId, true);
    this.emitRemote(bucketKey, {
      op: "set-last-result",
      lastOutput: prev.text.trim(),
      lastExitCode: exitCode,
    });
  }

  clearOutput(bucketKey: string, outputId: string): void {
    this.dirtyLocalBuckets.add(bucketKey);
    const cur = this.buckets.get(bucketKey);
    if (!cur || !cur.outputs[outputId]) return;
    const nextOutputs = { ...cur.outputs };
    delete nextOutputs[outputId];
    this.recentlyClearedOutputs.set(`${bucketKey}::${outputId}`, Date.now());
    this.buckets.set(bucketKey, { ...cur, outputs: nextOutputs });
    this.notify();
    this.emitRemote(bucketKey, { op: "clear-output", outputId });
  }

  registerAbort(bucketKey: string, outputId: string, stop: () => void): void {
    const key = `${bucketKey}::${outputId}`;
    const prev = this.abortHandles.get(key);
    if (prev) prev();
    this.abortHandles.set(key, stop);
  }

  unregisterAbort(bucketKey: string, outputId: string): void {
    this.abortHandles.delete(`${bucketKey}::${outputId}`);
  }

  stopOutput(bucketKey: string, outputId: string): void {
    const key = `${bucketKey}::${outputId}`;
    const stop = this.abortHandles.get(key);
    if (stop) {
      this.abortHandles.delete(key);
      stop();
    }
  }

  disposeAll(): void {
    for (const entry of this.pendingStateSync.values()) {
      clearTimeout(entry.timer);
    }
    this.pendingStateSync.clear();
    for (const entry of this.pendingDataSync.values()) {
      clearTimeout(entry.timer);
    }
    this.pendingDataSync.clear();
    if (this.pendingCoalescedNotify) {
      clearTimeout(this.pendingCoalescedNotify);
      this.pendingCoalescedNotify = null;
    }
    for (const timer of this.pendingOutputSync.values()) {
      clearTimeout(timer);
    }
    this.pendingOutputSync.clear();
    for (const stop of this.abortHandles.values()) {
      try {
        stop();
      } catch {
        // ignore
      }
    }
    this.abortHandles.clear();
    this.localRunningActions.clear();
    this.recentlyClearedActions.clear();
    this.recentlyClearedOutputs.clear();
    this.knownRemoteOutputs.clear();
    this.remoteHydratedBuckets.clear();
    this.dirtyLocalBuckets.clear();
  }
}

export const runtimeStore = new SideDeckRuntimeStore();

export function usePanelRuntime(bucketKey: string): SessionPanelRuntime {
  return useSyncExternalStore(
    runtimeStore.subscribe,
    () => runtimeStore.getSnapshot(bucketKey),
    () => runtimeStore.getSnapshot(bucketKey),
  );
}
