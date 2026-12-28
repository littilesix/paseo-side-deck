import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  FocusRequest,
  OutputChannelSnapshot,
  PanelActivityRecord,
  RuntimeMutation,
  ScalarValue,
  SessionPanelRuntimeSnapshot,
} from "../shared/contracts";

const MAX_SESSIONS = 64;
const MAX_PERSISTED_SESSIONS = 32;
const MAX_OUTPUT_CHARS = 128_000;
const MAX_PERSISTED_OUTPUT_CHARS = 32_000;
const MAX_ACTIVITIES = 12;

export interface RuntimeSessionEvent {
  sessionKey: string;
  revision: number;
  buckets: Record<string, SessionPanelRuntimeSnapshot>;
  activities: PanelActivityRecord[];
  focusRequest: FocusRequest | null;
}

export interface AgentActivityEvent {
  agentId: string;
  revision: number;
  activities: PanelActivityRecord[];
  focusRequest: FocusRequest | null;
}

interface SessionHubEntry {
  revision: number;
  buckets: Map<string, SessionPanelRuntimeSnapshot>;
  activities: PanelActivityRecord[];
  focusRequest: FocusRequest | null;
  touchedAt: number;
}

interface PersistedHubFile {
  version: 1;
  savedAt: number;
  sessions: Record<
    string,
    {
      touchedAt: number;
      buckets: Record<string, SessionPanelRuntimeSnapshot>;
    }
  >;
}

function resolveDefaultPersistPath(): string {
  const paseoHome = process.env.PASEO_HOME?.trim() || path.join(os.homedir(), ".paseo");
  return path.join(paseoHome, "plugin-data", "side-deck", "runtime-state.json");
}

function createEmptyBucket(): SessionPanelRuntimeSnapshot {
  return {
    state: {},
    data: {},
    outputs: {},
    lastOutput: "",
    lastExitCode: null,
    runningActions: {},
  };
}

function cloneBucket(bucket: SessionPanelRuntimeSnapshot): SessionPanelRuntimeSnapshot {
  const outputs: Record<string, OutputChannelSnapshot> = {};
  for (const [k, v] of Object.entries(bucket.outputs)) {
    outputs[k] = { ...v };
  }
  return {
    state: { ...bucket.state },
    data: { ...bucket.data },
    outputs,
    lastOutput: bucket.lastOutput,
    lastExitCode: bucket.lastExitCode,
    runningActions: { ...bucket.runningActions },
  };
}

interface SessionWatcherEntry {
  onEvent: (ev: RuntimeSessionEvent) => void;
  clientId?: string;
}

export class SideDeckRuntimeHub {
  private sessions = new Map<string, SessionHubEntry>();
  private sessionWatchers = new Map<string, Set<SessionWatcherEntry>>();
  private sessionEmptyListeners = new Set<(sessionKey: string) => void>();
  private agentActivityWatchers = new Map<string, Set<(ev: AgentActivityEvent) => void>>();
  private pendingBroadcastTimers = new Map<string, ReturnType<typeof setTimeout>>();
  // Tracks an originating clientId to skip redundant echo broadcasts when only that client mutated
  private pendingExcludeClient = new Map<string, string | null>();
  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private persistDelayMs = 0;
  private persistDirty = false;
  private readonly persistPath: string | null;
  private focusSeq = 0;
  private activitySeq = 0;

  constructor(options?: { persistPath?: string | null }) {
    this.persistPath =
      options && "persistPath" in options
        ? (options.persistPath ?? null)
        : resolveDefaultPersistPath();
    this.loadFromDisk();
  }

  private loadFromDisk(): void {
    if (!this.persistPath || !existsSync(this.persistPath)) return;
    try {
      const raw = readFileSync(this.persistPath, "utf8");
      const parsed = JSON.parse(raw) as Partial<PersistedHubFile>;
      if (!parsed || parsed.version !== 1 || !parsed.sessions || typeof parsed.sessions !== "object") {
        return;
      }
      for (const [sessionKey, saved] of Object.entries(parsed.sessions)) {
        if (!saved || typeof saved !== "object" || !saved.buckets) continue;
        const buckets = new Map<string, SessionPanelRuntimeSnapshot>();
        for (const [panelId, b] of Object.entries(saved.buckets)) {
          if (!b || typeof b !== "object") continue;
          const outputs: Record<string, OutputChannelSnapshot> = {};
          if (b.outputs && typeof b.outputs === "object") {
            for (const [outId, ch] of Object.entries(b.outputs)) {
              if (!ch || typeof ch !== "object" || typeof ch.text !== "string") continue;
              outputs[outId] = {
                text: ch.text,
                running: false,
                exitCode: typeof ch.exitCode === "number" ? ch.exitCode : null,
                durationMs: typeof ch.durationMs === "number" ? ch.durationMs : null,
                command: typeof ch.command === "string" ? ch.command : "",
                updatedAt: typeof ch.updatedAt === "number" ? ch.updatedAt : Date.now(),
              };
            }
          }
          buckets.set(panelId, {
            state: b.state && typeof b.state === "object" ? { ...b.state } : {},
            data: b.data && typeof b.data === "object" ? { ...b.data } : {},
            outputs,
            lastOutput: typeof b.lastOutput === "string" ? b.lastOutput : "",
            lastExitCode: typeof b.lastExitCode === "number" ? b.lastExitCode : null,
            runningActions: {},
          });
        }
        if (buckets.size > 0) {
          this.sessions.set(sessionKey, {
            revision: 1,
            buckets,
            activities: [],
            focusRequest: null,
            touchedAt: typeof saved.touchedAt === "number" ? saved.touchedAt : Date.now(),
          });
        }
      }
    } catch {
      // Ignore corrupt or unreadable cache file
    }
  }

  private writeToDiskNow(): void {
    if (!this.persistPath || !this.persistDirty) return;
    this.persistDirty = false;
    try {
      const dir = path.dirname(this.persistPath);
      mkdirSync(dir, { recursive: true });

      const entries = Array.from(this.sessions.entries())
        .filter(([, entry]) => entry.buckets.size > 0)
        .sort((a, b) => b[1].touchedAt - a[1].touchedAt)
        .slice(0, MAX_PERSISTED_SESSIONS);

      const sessionsObj: PersistedHubFile["sessions"] = {};
      for (const [sessionKey, entry] of entries) {
        const bucketsObj: Record<string, SessionPanelRuntimeSnapshot> = {};
        for (const [panelId, bucket] of entry.buckets.entries()) {
          const persistedOutputs: Record<string, OutputChannelSnapshot> = {};
          for (const [outId, ch] of Object.entries(bucket.outputs)) {
            persistedOutputs[outId] = {
              text:
                ch.text.length > MAX_PERSISTED_OUTPUT_CHARS
                  ? ch.text.slice(ch.text.length - MAX_PERSISTED_OUTPUT_CHARS)
                  : ch.text,
              running: false,
              exitCode: ch.exitCode,
              durationMs: ch.durationMs,
              command: ch.command,
              updatedAt: ch.updatedAt,
            };
          }
          bucketsObj[panelId] = {
            state: { ...bucket.state },
            data: { ...bucket.data },
            outputs: persistedOutputs,
            lastOutput:
              bucket.lastOutput.length > 4096
                ? bucket.lastOutput.slice(0, 4096)
                : bucket.lastOutput,
            lastExitCode: bucket.lastExitCode,
            runningActions: {},
          };
        }
        sessionsObj[sessionKey] = {
          touchedAt: entry.touchedAt,
          buckets: bucketsObj,
        };
      }

      const payload: PersistedHubFile = {
        version: 1,
        savedAt: Date.now(),
        sessions: sessionsObj,
      };
      const tmpPath = `${this.persistPath}.tmp.${process.pid}`;
      writeFileSync(tmpPath, JSON.stringify(payload), "utf8");
      renameSync(tmpPath, this.persistPath);
    } catch {
      // Non-fatal if cache cannot be written
    }
  }

  private schedulePersist(urgent = true): void {
    if (!this.persistPath) return;
    this.persistDirty = true;
    const delayMs = urgent ? 450 : 5000;
    if (this.persistTimer) {
      // Upgrade a slow background timer to an urgent write if state/output changed
      if (urgent && this.persistDelayMs > delayMs) {
        clearTimeout(this.persistTimer);
        this.persistTimer = null;
      } else {
        return;
      }
    }
    this.persistDelayMs = delayMs;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      this.persistDelayMs = 0;
      this.writeToDiskNow();
    }, delayMs);
  }

  private getOrCreateSession(sessionKey: string): SessionHubEntry {
    let entry = this.sessions.get(sessionKey);
    if (!entry) {
      entry = {
        revision: 0,
        buckets: new Map(),
        activities: [],
        focusRequest: null,
        touchedAt: Date.now(),
      };
      this.sessions.set(sessionKey, entry);
      this.evictIfNeeded(sessionKey);
    } else {
      entry.touchedAt = Date.now();
    }
    return entry;
  }

  private getOrCreateBucket(
    session: SessionHubEntry,
    panelId: string,
  ): SessionPanelRuntimeSnapshot {
    let bucket = session.buckets.get(panelId);
    if (!bucket) {
      bucket = createEmptyBucket();
      session.buckets.set(panelId, bucket);
    }
    return bucket;
  }

  private evictIfNeeded(keepKey: string): void {
    if (this.sessions.size <= MAX_SESSIONS) return;
    const candidates = Array.from(this.sessions.entries())
      .filter(
        ([key]) =>
          key !== keepKey &&
          !this.sessionWatchers.has(key) &&
          !(key.startsWith("agent:") && this.agentActivityWatchers.has(key.slice("agent:".length))),
      )
      .sort((a, b) => a[1].touchedAt - b[1].touchedAt);

    while (this.sessions.size > MAX_SESSIONS && candidates.length > 0) {
      const oldest = candidates.shift();
      if (oldest) {
        this.sessions.delete(oldest[0]);
      }
    }
  }

  private buildSessionEvent(sessionKey: string): RuntimeSessionEvent {
    const entry = this.sessions.get(sessionKey);
    const buckets: Record<string, SessionPanelRuntimeSnapshot> = {};
    if (entry) {
      for (const [panelId, bucket] of entry.buckets.entries()) {
        buckets[panelId] = cloneBucket(bucket);
      }
    }
    return {
      sessionKey,
      revision: entry?.revision ?? 0,
      buckets,
      activities: entry ? entry.activities.map((a) => ({ ...a })) : [],
      focusRequest: entry?.focusRequest ? { ...entry.focusRequest } : null,
    };
  }

  private buildAgentActivityEvent(agentId: string): AgentActivityEvent {
    const sessionKey = `agent:${agentId}`;
    const entry = this.sessions.get(sessionKey);
    return {
      agentId,
      revision: entry?.revision ?? 0,
      activities: entry ? entry.activities.map((a) => ({ ...a })) : [],
      focusRequest: entry?.focusRequest ? { ...entry.focusRequest } : null,
    };
  }

  private emitNow(sessionKey: string, excludeClientId?: string | null): void {
    const pending = this.pendingBroadcastTimers.get(sessionKey);
    if (pending) {
      clearTimeout(pending);
      this.pendingBroadcastTimers.delete(sessionKey);
    }
    const effectiveExclude =
      excludeClientId !== undefined
        ? excludeClientId
        : (this.pendingExcludeClient.get(sessionKey) ?? null);
    this.pendingExcludeClient.delete(sessionKey);

    const watchers = this.sessionWatchers.get(sessionKey);
    if (watchers && watchers.size > 0) {
      let event: RuntimeSessionEvent | null = null;
      for (const w of watchers) {
        if (effectiveExclude && w.clientId === effectiveExclude) {
          continue;
        }
        if (!event) {
          event = this.buildSessionEvent(sessionKey);
        }
        try {
          w.onEvent(event);
        } catch {
          // ignore watcher errors
        }
      }
    }

    if (sessionKey.startsWith("agent:")) {
      const agentId = sessionKey.slice("agent:".length);
      const actWatchers = this.agentActivityWatchers.get(agentId);
      if (actWatchers && actWatchers.size > 0) {
        const actEvent = this.buildAgentActivityEvent(agentId);
        for (const cb of actWatchers) {
          try {
            cb(actEvent);
          } catch {
            // ignore watcher errors
          }
        }
      }
    }
  }

  private mergePendingExclude(sessionKey: string, sourceClientId?: string): string | null {
    if (!this.pendingExcludeClient.has(sessionKey)) {
      const val = sourceClientId ?? null;
      this.pendingExcludeClient.set(sessionKey, val);
      return val;
    }
    const prev = this.pendingExcludeClient.get(sessionKey) ?? null;
    const next = prev && sourceClientId && prev === sourceClientId ? prev : null;
    this.pendingExcludeClient.set(sessionKey, next);
    return next;
  }

  private scheduleEmit(sessionKey: string, immediate = true, sourceClientId?: string): void {
    const effectiveExclude = this.mergePendingExclude(sessionKey, sourceClientId);
    if (immediate) {
      this.emitNow(sessionKey, effectiveExclude);
      return;
    }
    if (this.pendingBroadcastTimers.has(sessionKey)) return;
    const timer = setTimeout(() => {
      this.pendingBroadcastTimers.delete(sessionKey);
      this.emitNow(sessionKey);
    }, 70);
    this.pendingBroadcastTimers.set(sessionKey, timer);
  }

  getBucket(sessionKey: string, panelId: string): SessionPanelRuntimeSnapshot {
    const entry = this.sessions.get(sessionKey);
    const bucket = entry?.buckets.get(panelId);
    return bucket ? cloneBucket(bucket) : createEmptyBucket();
  }

  getSnapshot(sessionKey: string): RuntimeSessionEvent {
    return this.buildSessionEvent(sessionKey);
  }

  ensureDefaults(
    sessionKey: string,
    panelId: string,
    defaults: Record<string, ScalarValue>,
    sourceClientId?: string,
  ): number {
    const session = this.getOrCreateSession(sessionKey);
    const bucket = this.getOrCreateBucket(session, panelId);
    let changed = false;
    for (const [k, v] of Object.entries(defaults)) {
      if (!Object.prototype.hasOwnProperty.call(bucket.state, k)) {
        bucket.state[k] = v;
        changed = true;
      }
    }
    if (changed) {
      session.revision += 1;
      this.scheduleEmit(sessionKey, true, sourceClientId);
      this.schedulePersist();
    }
    return session.revision;
  }

  patchState(
    sessionKey: string,
    panelId: string,
    patch: Record<string, ScalarValue>,
    sourceClientId?: string,
  ): number {
    const session = this.getOrCreateSession(sessionKey);
    const bucket = this.getOrCreateBucket(session, panelId);
    let changed = false;
    for (const [k, v] of Object.entries(patch)) {
      if (bucket.state[k] !== v) {
        bucket.state[k] = v;
        changed = true;
      }
    }
    if (changed) {
      session.revision += 1;
      this.scheduleEmit(sessionKey, true, sourceClientId);
      this.schedulePersist();
    }
    return session.revision;
  }

  setData(
    sessionKey: string,
    panelId: string,
    key: string,
    value: string,
    sourceClientId?: string,
  ): number {
    const session = this.getOrCreateSession(sessionKey);
    const bucket = this.getOrCreateBucket(session, panelId);
    if (bucket.data[key] !== value) {
      bucket.data[key] = value;
      session.revision += 1;
      // Coalesce burst data refreshes into 1 broadcast + relaxed disk write
      this.scheduleEmit(sessionKey, false, sourceClientId);
      this.schedulePersist(false);
    }
    return session.revision;
  }

  patchData(
    sessionKey: string,
    panelId: string,
    patch: Record<string, string>,
    sourceClientId?: string,
  ): number {
    const session = this.getOrCreateSession(sessionKey);
    const bucket = this.getOrCreateBucket(session, panelId);
    let changed = false;
    for (const [k, v] of Object.entries(patch)) {
      if (bucket.data[k] !== v) {
        bucket.data[k] = v;
        changed = true;
      }
    }
    if (changed) {
      session.revision += 1;
      this.scheduleEmit(sessionKey, false, sourceClientId);
      this.schedulePersist(false);
    }
    return session.revision;
  }

  startOutput(
    sessionKey: string,
    panelId: string,
    outputId: string,
    command: string,
  ): number {
    const session = this.getOrCreateSession(sessionKey);
    const bucket = this.getOrCreateBucket(session, panelId);
    bucket.outputs[outputId] = {
      text: "",
      running: true,
      exitCode: null,
      durationMs: null,
      command,
      updatedAt: Date.now(),
    };
    session.revision += 1;
    this.scheduleEmit(sessionKey, true);
    return session.revision;
  }

  appendOutput(
    sessionKey: string,
    panelId: string,
    outputId: string,
    chunk: string,
  ): number {
    const session = this.getOrCreateSession(sessionKey);
    const bucket = this.getOrCreateBucket(session, panelId);
    const prev = bucket.outputs[outputId] ?? {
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
    bucket.outputs[outputId] = {
      ...prev,
      text: nextText,
      updatedAt: Date.now(),
    };
    session.revision += 1;
    this.scheduleEmit(sessionKey, false);
    return session.revision;
  }

  finishOutput(
    sessionKey: string,
    panelId: string,
    outputId: string,
    exitCode: number | null,
    durationMs: number | null,
  ): number {
    const session = this.getOrCreateSession(sessionKey);
    const bucket = this.getOrCreateBucket(session, panelId);
    const prev = bucket.outputs[outputId];
    if (!prev) return session.revision;
    bucket.outputs[outputId] = {
      ...prev,
      running: false,
      exitCode,
      durationMs,
      updatedAt: Date.now(),
    };
    bucket.lastOutput = prev.text.trim();
    bucket.lastExitCode = exitCode;
    session.revision += 1;
    this.scheduleEmit(sessionKey, true);
    this.schedulePersist();
    return session.revision;
  }

  setOutputText(
    sessionKey: string,
    panelId: string,
    outputId: string,
    content: string,
    options?: { append?: boolean; command?: string },
  ): number {
    const session = this.getOrCreateSession(sessionKey);
    const bucket = this.getOrCreateBucket(session, panelId);
    const prev = bucket.outputs[outputId];
    let nextText = options?.append && prev?.text ? `${prev.text}\n${content}` : content;
    if (nextText.length > MAX_OUTPUT_CHARS) {
      nextText = nextText.slice(nextText.length - MAX_OUTPUT_CHARS);
    }
    bucket.outputs[outputId] = {
      text: nextText,
      running: false,
      exitCode: 0,
      durationMs: 0,
      command: options?.command ?? prev?.command ?? "sidedeck push",
      updatedAt: Date.now(),
    };
    bucket.lastOutput = nextText.trim();
    bucket.lastExitCode = 0;
    session.revision += 1;
    this.scheduleEmit(sessionKey, true);
    this.schedulePersist();
    return session.revision;
  }

  clearOutput(
    sessionKey: string,
    panelId: string,
    outputId: string,
    sourceClientId?: string,
  ): number {
    const session = this.getOrCreateSession(sessionKey);
    const bucket = this.getOrCreateBucket(session, panelId);
    if (bucket.outputs[outputId]) {
      delete bucket.outputs[outputId];
      session.revision += 1;
      this.scheduleEmit(sessionKey, true, sourceClientId);
      this.schedulePersist();
    }
    return session.revision;
  }

  setLastResult(
    sessionKey: string,
    panelId: string,
    lastOutput: string,
    lastExitCode: number | null,
    sourceClientId?: string,
  ): number {
    const session = this.getOrCreateSession(sessionKey);
    const bucket = this.getOrCreateBucket(session, panelId);
    bucket.lastOutput = lastOutput;
    bucket.lastExitCode = lastExitCode;
    session.revision += 1;
    this.scheduleEmit(sessionKey, true, sourceClientId);
    this.schedulePersist();
    return session.revision;
  }

  setActionRunning(
    sessionKey: string,
    panelId: string,
    actionKey: string,
    running: boolean,
    sourceClientId?: string,
  ): number {
    const session = this.getOrCreateSession(sessionKey);
    const bucket = this.getOrCreateBucket(session, panelId);
    if (running) {
      bucket.runningActions[actionKey] = true;
    } else {
      delete bucket.runningActions[actionKey];
    }
    session.revision += 1;
    this.scheduleEmit(sessionKey, true, sourceClientId);
    return session.revision;
  }

  applyMutation(
    sessionKey: string,
    panelId: string,
    mutation: RuntimeMutation,
    sourceClientId?: string,
  ): number {
    switch (mutation.op) {
      case "ensure-defaults":
        return this.ensureDefaults(sessionKey, panelId, mutation.defaults, sourceClientId);
      case "patch-state":
        return this.patchState(sessionKey, panelId, mutation.patch, sourceClientId);
      case "set-data":
        return this.setData(sessionKey, panelId, mutation.key, mutation.value, sourceClientId);
      case "patch-data":
        return this.patchData(sessionKey, panelId, mutation.patch, sourceClientId);
      case "set-output": {
        const session = this.getOrCreateSession(sessionKey);
        const bucket = this.getOrCreateBucket(session, panelId);
        let text = mutation.channel.text;
        if (text.length > MAX_OUTPUT_CHARS) {
          text = text.slice(text.length - MAX_OUTPUT_CHARS);
        }
        bucket.outputs[mutation.outputId] = {
          ...mutation.channel,
          text,
        };
        session.revision += 1;
        this.scheduleEmit(sessionKey, !mutation.channel.running, sourceClientId);
        if (!mutation.channel.running) {
          this.schedulePersist();
        }
        return session.revision;
      }
      case "clear-output":
        return this.clearOutput(sessionKey, panelId, mutation.outputId, sourceClientId);
      case "set-last-result":
        return this.setLastResult(
          sessionKey,
          panelId,
          mutation.lastOutput,
          mutation.lastExitCode,
          sourceClientId,
        );
      case "set-action-running":
        return this.setActionRunning(
          sessionKey,
          panelId,
          mutation.actionKey,
          mutation.running,
          sourceClientId,
        );
    }
  }

  requestFocus(
    sessionKey: string,
    target: {
      panelId: string;
      panelPath: string;
      panelName: string;
      outputId?: string;
      agentId?: string | null;
    },
  ): FocusRequest {
    this.focusSeq += 1;
    const req: FocusRequest = {
      id: this.focusSeq,
      panelId: target.panelId,
      panelPath: target.panelPath,
      panelName: target.panelName,
      outputId: target.outputId,
      requestedAt: Date.now(),
    };

    const keys = new Set<string>([sessionKey]);
    if (target.agentId) {
      keys.add(`agent:${target.agentId}`);
    }
    for (const key of keys) {
      const session = this.getOrCreateSession(key);
      session.focusRequest = req;
      session.revision += 1;
      this.scheduleEmit(key, true);
    }
    return req;
  }

  startActivity(
    input: Omit<PanelActivityRecord, "id" | "startedAt" | "finishedAt">,
  ): PanelActivityRecord {
    const activityKey = input.agentId ? `agent:${input.agentId}` : input.sessionKey;
    const session = this.getOrCreateSession(activityKey);
    this.activitySeq += 1;
    const record: PanelActivityRecord = {
      ...input,
      id: `act_${Date.now().toString(36)}_${this.activitySeq}`,
      startedAt: Date.now(),
      finishedAt: input.status === "running" ? null : Date.now(),
    };
    session.activities = [record, ...session.activities].slice(0, MAX_ACTIVITIES);
    session.revision += 1;
    this.scheduleEmit(activityKey, true);
    return record;
  }

  updateActivity(
    activityTargetKey: string,
    activityId: string,
    patch: Partial<
      Pick<
        PanelActivityRecord,
        "status" | "summary" | "finishedAt" | "outputId" | "focusRequested"
      >
    >,
  ): PanelActivityRecord | null {
    const session = this.sessions.get(activityTargetKey);
    if (!session) return null;
    const idx = session.activities.findIndex((a) => a.id === activityId);
    if (idx === -1) return null;
    const updated: PanelActivityRecord = {
      ...session.activities[idx],
      ...patch,
      finishedAt:
        patch.finishedAt !== undefined
          ? patch.finishedAt
          : patch.status && patch.status !== "running"
            ? Date.now()
            : session.activities[idx].finishedAt,
    };
    session.activities[idx] = updated;
    session.revision += 1;
    this.scheduleEmit(activityTargetKey, true);
    return updated;
  }

  dismissAgentActivity(agentId: string, activityId?: string): void {
    const sessionKey = `agent:${agentId}`;
    const session = this.sessions.get(sessionKey);
    if (!session) return;
    if (activityId) {
      session.activities = session.activities.filter((a) => a.id !== activityId);
    } else {
      session.activities = [];
    }
    session.revision += 1;
    this.scheduleEmit(sessionKey, true);
  }

  watchSession(
    sessionKey: string,
    onEvent: (ev: RuntimeSessionEvent) => void,
    signal: AbortSignal,
    clientId?: string,
  ): () => void {
    let set = this.sessionWatchers.get(sessionKey);
    if (!set) {
      set = new Set();
      this.sessionWatchers.set(sessionKey, set);
    }
    const entry: SessionWatcherEntry = { onEvent, clientId };
    set.add(entry);

    try {
      onEvent(this.buildSessionEvent(sessionKey));
    } catch {
      // ignore
    }

    const cleanup = () => {
      const cur = this.sessionWatchers.get(sessionKey);
      if (cur && cur.delete(entry)) {
        if (cur.size === 0) {
          this.sessionWatchers.delete(sessionKey);
          for (const listener of this.sessionEmptyListeners) {
            try {
              listener(sessionKey);
            } catch {
              // ignore
            }
          }
        }
      }
    };
    signal.addEventListener("abort", cleanup, { once: true });
    return cleanup;
  }

  onSessionWatchersEmpty(listener: (sessionKey: string) => void): () => void {
    this.sessionEmptyListeners.add(listener);
    return () => {
      this.sessionEmptyListeners.delete(listener);
    };
  }

  watchAgentActivity(
    agentId: string,
    onEvent: (ev: AgentActivityEvent) => void,
    signal: AbortSignal,
  ): () => void {
    let set = this.agentActivityWatchers.get(agentId);
    if (!set) {
      set = new Set();
      this.agentActivityWatchers.set(agentId, set);
    }
    set.add(onEvent);

    try {
      onEvent(this.buildAgentActivityEvent(agentId));
    } catch {
      // ignore
    }

    const cleanup = () => {
      const cur = this.agentActivityWatchers.get(agentId);
      if (cur) {
        cur.delete(onEvent);
        if (cur.size === 0) {
          this.agentActivityWatchers.delete(agentId);
        }
      }
    };
    signal.addEventListener("abort", cleanup, { once: true });
    return cleanup;
  }

  flushPersistence(): void {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    this.writeToDiskNow();
  }

  dispose(): void {
    this.flushPersistence();
    for (const timer of this.pendingBroadcastTimers.values()) {
      clearTimeout(timer);
    }
    this.pendingBroadcastTimers.clear();
    this.pendingExcludeClient.clear();
    this.sessionWatchers.clear();
    this.sessionEmptyListeners.clear();
    this.agentActivityWatchers.clear();
  }
}

export const runtimeHub = new SideDeckRuntimeHub();
