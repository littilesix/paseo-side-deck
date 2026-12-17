import { useSyncExternalStore } from "react";

export interface OutputChannelState {
  text: string;
  running: boolean;
  exitCode: number | null;
  durationMs: number | null;
  command: string;
  updatedAt: number;
}

export interface SessionPanelRuntime {
  state: Record<string, string | number | boolean>;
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

class SideDeckRuntimeStore {
  private buckets = new Map<string, SessionPanelRuntime>();
  private listeners = new Set<() => void>();
  private abortHandles = new Map<string, () => void>();

  private notify() {
    for (const listener of this.listeners) {
      listener();
    }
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

  ensureDefaults(
    bucketKey: string,
    defaults: Record<string, string | number | boolean>,
  ): void {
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
    }
  }

  setStateValue(bucketKey: string, key: string, value: string | number | boolean): void {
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
  }

  patchState(bucketKey: string, patch: Record<string, string | number | boolean>): void {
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
  }

  setDataLoading(bucketKey: string, key: string, loading: boolean): void {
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
      dataLoading: { ...cur.dataLoading, [key]: loading },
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
    this.buckets.set(bucketKey, {
      ...cur,
      data: { ...cur.data, [key]: value },
      dataLoading: { ...cur.dataLoading, [key]: false },
    });
    this.notify();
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
    if (running) next[actionKey] = true;
    else delete next[actionKey];
    this.buckets.set(bucketKey, { ...cur, runningActions: next });
    this.notify();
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
  }

  startOutput(bucketKey: string, outputId: string, command: string): void {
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
    this.notify();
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
  }

  clearOutput(bucketKey: string, outputId: string): void {
    const cur = this.buckets.get(bucketKey);
    if (!cur || !cur.outputs[outputId]) return;
    const nextOutputs = { ...cur.outputs };
    delete nextOutputs[outputId];
    this.buckets.set(bucketKey, { ...cur, outputs: nextOutputs });
    this.notify();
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
    for (const stop of this.abortHandles.values()) {
      try {
        stop();
      } catch {
        // ignore
      }
    }
    this.abortHandles.clear();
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
