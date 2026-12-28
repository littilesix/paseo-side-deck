import type { ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnProcess, terminateProcess } from "@getpaseo/plugin/server";
import type { StreamShellEvent } from "../shared/contracts";

const MAX_CAPTURE_BYTES = 512 * 1024;
const DEFAULT_TIMEOUT_MS = 120_000;
const POSIX_SIGKILL_GRACE_MS = 1000;
const IS_WIN32 = process.platform === "win32";

// Bounded concurrency + micro-TTL single-flight cache for background `data:` polling
const MAX_CONCURRENT_POLLS = 6;
const POLL_CACHE_TTL_MS = 800;
const MAX_POLL_CACHE_ENTRIES = 64;

export interface ShellOnceResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
}

interface ActiveShellRecord {
  child: ChildProcess;
  pid: number | undefined;
  detached: boolean;
  pollSessionKeys?: Set<string>;
  cancel: () => void;
}

interface PollSubscriber {
  sessionKey: string;
  signal?: AbortSignal;
  onAbort?: () => void;
}

interface InFlightPollEntry {
  key: string;
  promise: Promise<ShellOnceResult>;
  subscribers: Set<PollSubscriber>;
  cancelRun: () => void;
  record?: ActiveShellRecord;
}

interface QueuedPollTask {
  cancelled: boolean;
  start: () => void;
  cancel: () => void;
}

const activeShells = new Set<ActiveShellRecord>();
const inFlightPolls = new Map<string, InFlightPollEntry>();
const recentPollCache = new Map<string, { result: ShellOnceResult; expiresAt: number }>();
const pollWaitQueue: QueuedPollTask[] = [];
let runningPollCount = 0;
let exitHookRegistered = false;

function ensureExitHook(): void {
  if (exitHookRegistered) return;
  exitHookRegistered = true;
  process.once("exit", () => {
    killAllActiveShells({ sync: true });
  });
}

function sendPosixGroupSignal(pid: number, signal: NodeJS.Signals): boolean {
  try {
    process.kill(-pid, signal);
    return true;
  } catch {
    return false;
  }
}

function isPosixGroupAlive(pid: number): boolean {
  try {
    process.kill(-pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code;
    return code === "EPERM";
  }
}

/**
 * Terminates a spawned shell and its entire descendant process tree.
 * - On Windows: delegates to Paseo's `terminateProcess` (`taskkill /PID <pid> /T /F`).
 * - On POSIX (macOS/Linux): sends SIGTERM to the isolated process group (`-pid`), then
 *   escalates to SIGKILL after a short grace window if any descendant in the group survives.
 */
export function terminateProcessTree(
  child: ChildProcess,
  options?: { detached?: boolean; sync?: boolean },
): void {
  const pid = child.pid;
  const detached = options?.detached ?? !IS_WIN32;
  const sync = options?.sync ?? false;

  if (IS_WIN32) {
    if (child.exitCode === null && child.signalCode === null) {
      if (sync) {
        try {
          child.kill("SIGKILL");
        } catch {
          // ignore
        }
      } else {
        void terminateProcess(child, "SIGKILL").catch(() => {});
      }
    }
    return;
  }

  if (sync) {
    if (detached && pid && pid > 0) {
      const sent = sendPosixGroupSignal(pid, "SIGKILL");
      if (!sent && child.exitCode === null && child.signalCode === null) {
        try {
          child.kill("SIGKILL");
        } catch {
          // ignore
        }
      }
    } else if (child.exitCode === null && child.signalCode === null) {
      try {
        child.kill("SIGKILL");
      } catch {
        // ignore
      }
    }
    return;
  }

  if (detached && pid && pid > 0) {
    const sentGroup = sendPosixGroupSignal(pid, "SIGTERM");
    if (!sentGroup && child.exitCode === null && child.signalCode === null) {
      try {
        child.kill("SIGTERM");
      } catch {
        // ignore
      }
    }

    const escalate = setTimeout(() => {
      if (isPosixGroupAlive(pid)) {
        sendPosixGroupSignal(pid, "SIGKILL");
      }
      if (child.exitCode === null && child.signalCode === null) {
        try {
          child.kill("SIGKILL");
        } catch {
          // ignore
        }
      }
    }, POSIX_SIGKILL_GRACE_MS);
    escalate.unref();

    child.once("close", () => {
      if (!isPosixGroupAlive(pid)) {
        clearTimeout(escalate);
      }
    });
    return;
  }

  if (child.exitCode === null && child.signalCode === null) {
    void terminateProcess(child, "SIGKILL").catch(() => {});
  }
}

function detachPollSubscriber(entry: InFlightPollEntry, sub: PollSubscriber): boolean {
  if (!entry.subscribers.delete(sub)) return false;
  if (sub.signal && sub.onAbort) {
    sub.signal.removeEventListener("abort", sub.onAbort);
  }
  if (entry.subscribers.size === 0) {
    inFlightPolls.delete(entry.key);
    entry.cancelRun();
    return true;
  }
  return false;
}

/**
 * Abort and tree-kill all queued or running `data:` poll shell processes whose only remaining
 * subscriber belongs to the disconnected `sessionKey`.
 */
export function killPollShellsForSession(sessionKey: string): number {
  let killed = 0;

  for (const entry of Array.from(inFlightPolls.values())) {
    let touched = false;
    for (const sub of Array.from(entry.subscribers)) {
      if (sub.sessionKey === sessionKey) {
        touched = true;
        if (detachPollSubscriber(entry, sub)) {
          killed += 1;
        }
      }
    }
    if (touched && entry.record?.pollSessionKeys) {
      entry.record.pollSessionKeys.delete(sessionKey);
    }
  }

  for (const rec of Array.from(activeShells)) {
    if (rec.pollSessionKeys?.has(sessionKey)) {
      rec.pollSessionKeys.delete(sessionKey);
      if (rec.pollSessionKeys.size === 0) {
        rec.cancel();
        killed += 1;
      }
    }
  }

  return killed;
}

/** Kill every active shell process tree managed by SideDeck (called on plugin dispose / process exit). */
export function killAllActiveShells(options?: { sync?: boolean }): number {
  let killed = 0;

  while (pollWaitQueue.length > 0) {
    const task = pollWaitQueue.shift();
    if (task && !task.cancelled) {
      task.cancelled = true;
      task.cancel();
      killed += 1;
    }
  }
  inFlightPolls.clear();
  recentPollCache.clear();

  for (const rec of Array.from(activeShells)) {
    if (options?.sync) {
      terminateProcessTree(rec.child, { detached: rec.detached, sync: true });
    } else {
      rec.cancel();
    }
    killed += 1;
  }
  if (options?.sync) {
    activeShells.clear();
  }
  return killed;
}

/** Diagnostic helpers for tests & health checks. */
export function getActiveShellCount(): number {
  return activeShells.size;
}

export function getPollQueueStats(): { running: number; queued: number; inFlight: number } {
  return {
    running: runningPollCount,
    queued: pollWaitQueue.length,
    inFlight: inFlightPolls.size,
  };
}

function buildPollDedupeKey(
  command: string,
  cwd: string,
  env: Record<string, string>,
): string {
  const keys = Object.keys(env).sort();
  let envSig = "";
  for (const k of keys) {
    envSig += `${k}=${env[k]}\u0000`;
  }
  return `${cwd}\u0001${command}\u0001${envSig}`;
}

function readRecentPollCache(key: string): ShellOnceResult | null {
  const hit = recentPollCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    recentPollCache.delete(key);
    return null;
  }
  return { ...hit.result };
}

function writeRecentPollCache(key: string, result: ShellOnceResult): void {
  if (result.timedOut) return;
  recentPollCache.set(key, {
    result: { ...result },
    expiresAt: Date.now() + POLL_CACHE_TTL_MS,
  });
  if (recentPollCache.size > MAX_POLL_CACHE_ENTRIES) {
    const oldest = recentPollCache.keys().next().value;
    if (oldest !== undefined) recentPollCache.delete(oldest);
  }
}

function drainPollQueue(): void {
  while (runningPollCount < MAX_CONCURRENT_POLLS && pollWaitQueue.length > 0) {
    const next = pollWaitQueue.shift();
    if (!next || next.cancelled) continue;
    next.start();
  }
}

function ensureRichPath(env: Record<string, string>): Record<string, string> {
  const home = os.homedir();
  const extraDirs = [
    path.join(home, ".local", "bin"),
    path.join(home, "bin"),
    path.join(home, ".cargo", "bin"),
    "/opt/homebrew/bin",
    "/opt/homebrew/sbin",
    "/usr/local/bin",
    "/usr/local/sbin",
    "/usr/bin",
    "/bin",
    "/usr/sbin",
    "/sbin",
  ];
  const existing = (env.PATH ?? "").split(path.delimiter).filter(Boolean);
  const merged: string[] = [];
  for (const dir of [...extraDirs, ...existing]) {
    if (dir && !merged.includes(dir) && (dir.startsWith("/") ? existsSync(dir) : true)) {
      merged.push(dir);
    }
  }
  env.PATH = merged.join(path.delimiter);
  return env;
}

function buildChildEnv(extraEnv: Record<string, string>): Record<string, string> {
  const merged: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined) merged[k] = v;
  }
  ensureRichPath(merged);
  for (const [k, v] of Object.entries(extraEnv)) {
    merged[k] = v;
  }
  return merged;
}

function resolveShellInvocation(command: string): { file: string; args: string[] } {
  if (IS_WIN32) {
    return {
      file: process.env.ComSpec || "cmd.exe",
      args: ["/d", "/s", "/c", command],
    };
  }
  const preferred =
    process.env.SHELL && existsSync(process.env.SHELL)
      ? process.env.SHELL
      : existsSync("/bin/zsh")
        ? "/bin/zsh"
        : "/bin/sh";
  return {
    file: preferred,
    args: ["-c", command],
  };
}

function resolveSafeCwd(cwd: string): string {
  const trimmed = cwd.trim();
  if (trimmed && existsSync(trimmed)) return trimmed;
  return os.homedir();
}

function executeShellOnceDirect(input: {
  command: string;
  cwd: string;
  env: Record<string, string>;
  timeoutMs?: number;
  signal?: AbortSignal;
  pollSessionKeys?: Set<string>;
  onRecord?: (rec: ActiveShellRecord) => void;
}): Promise<ShellOnceResult> {
  ensureExitHook();
  const startedAt = Date.now();
  const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const invocation = resolveShellInvocation(input.command);
  const detached = !IS_WIN32;
  const child = spawnProcess(invocation.file, invocation.args, {
    cwd: resolveSafeCwd(input.cwd),
    env: buildChildEnv(input.env),
    stdio: "pipe",
    detached,
  });

  let stdout = "";
  let stderr = "";
  let timedOut = false;
  let settled = false;
  let cancelled = false;

  const cancelChild = () => {
    if (settled || cancelled) return;
    cancelled = true;
    terminateProcessTree(child, { detached });
  };

  const record: ActiveShellRecord = {
    child,
    pid: child.pid,
    detached,
    pollSessionKeys: input.pollSessionKeys,
    cancel: cancelChild,
  };
  activeShells.add(record);
  input.onRecord?.(record);

  if (input.signal?.aborted) {
    cancelChild();
  }

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (settled) return;
      timedOut = true;
      cancelChild();
    }, timeoutMs);

    const onAbort = () => {
      cancelChild();
    };
    input.signal?.addEventListener("abort", onAbort, { once: true });

    const cleanup = () => {
      clearTimeout(timer);
      input.signal?.removeEventListener("abort", onAbort);
      activeShells.delete(record);
    };

    child.stdout?.on("data", (chunk: Buffer) => {
      if (stdout.length < MAX_CAPTURE_BYTES) {
        stdout += chunk.toString("utf8").slice(0, MAX_CAPTURE_BYTES - stdout.length);
      }
    });

    child.stderr?.on("data", (chunk: Buffer) => {
      if (stderr.length < MAX_CAPTURE_BYTES) {
        stderr += chunk.toString("utf8").slice(0, MAX_CAPTURE_BYTES - stderr.length);
      }
    });

    child.on("error", (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    });

    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({
        stdout,
        stderr,
        exitCode: code,
        timedOut,
        durationMs: Date.now() - startedAt,
      });
    });
  });
}

function runPooledPollShell(input: {
  command: string;
  cwd: string;
  env: Record<string, string>;
  timeoutMs?: number;
  signal?: AbortSignal;
  pollSessionKey: string;
}): Promise<ShellOnceResult> {
  const safeCwd = resolveSafeCwd(input.cwd);
  const dedupeKey = buildPollDedupeKey(input.command, safeCwd, input.env);

  // 1. Short micro-TTL cache hit (multi-client burst sharing)
  const cached = readRecentPollCache(dedupeKey);
  if (cached) {
    return Promise.resolve(cached);
  }

  // 2. Single-flight dedupe: join an already queued or running identical poll
  const existing = inFlightPolls.get(dedupeKey);
  if (existing) {
    const sub: PollSubscriber = {
      sessionKey: input.pollSessionKey,
      signal: input.signal,
    };
    if (input.signal) {
      sub.onAbort = () => {
        detachPollSubscriber(existing, sub);
      };
      input.signal.addEventListener("abort", sub.onAbort, { once: true });
    }
    existing.subscribers.add(sub);
    existing.record?.pollSessionKeys?.add(input.pollSessionKey);
    return existing.promise;
  }

  // 3. Create new bounded-concurrency poll entry
  const internalAbort = new AbortController();
  let queuedTask: QueuedPollTask | null = null;
  const sessionKeys = new Set<string>([input.pollSessionKey]);

  let resolveOuter!: (res: ShellOnceResult) => void;
  let rejectOuter!: (err: unknown) => void;
  const promise = new Promise<ShellOnceResult>((resolve, reject) => {
    resolveOuter = resolve;
    rejectOuter = reject;
  });

  const entry: InFlightPollEntry = {
    key: dedupeKey,
    promise,
    subscribers: new Set(),
    cancelRun: () => {
      if (queuedTask && !queuedTask.cancelled) {
        queuedTask.cancelled = true;
        queuedTask.cancel();
      }
      internalAbort.abort();
    },
  };

  const firstSub: PollSubscriber = {
    sessionKey: input.pollSessionKey,
    signal: input.signal,
  };
  if (input.signal) {
    firstSub.onAbort = () => {
      detachPollSubscriber(entry, firstSub);
    };
    input.signal.addEventListener("abort", firstSub.onAbort, { once: true });
  }
  entry.subscribers.add(firstSub);
  inFlightPolls.set(dedupeKey, entry);

  const cleanupEntry = () => {
    inFlightPolls.delete(dedupeKey);
    for (const sub of entry.subscribers) {
      if (sub.signal && sub.onAbort) {
        sub.signal.removeEventListener("abort", sub.onAbort);
      }
    }
    entry.subscribers.clear();
  };

  const startExecution = () => {
    if (internalAbort.signal.aborted) {
      cleanupEntry();
      resolveOuter({
        stdout: "",
        stderr: "",
        exitCode: null,
        timedOut: false,
        durationMs: 0,
      });
      drainPollQueue();
      return;
    }

    runningPollCount += 1;
    void executeShellOnceDirect({
      command: input.command,
      cwd: safeCwd,
      env: input.env,
      timeoutMs: input.timeoutMs,
      signal: internalAbort.signal,
      pollSessionKeys: sessionKeys,
      onRecord: (rec) => {
        entry.record = rec;
      },
    })
      .then((res) => {
        if (!internalAbort.signal.aborted && res.exitCode === 0) {
          writeRecentPollCache(dedupeKey, res);
        }
        cleanupEntry();
        resolveOuter(res);
      })
      .catch((err) => {
        cleanupEntry();
        rejectOuter(err);
      })
      .finally(() => {
        runningPollCount = Math.max(0, runningPollCount - 1);
        drainPollQueue();
      });
  };

  if (runningPollCount < MAX_CONCURRENT_POLLS) {
    startExecution();
  } else {
    queuedTask = {
      cancelled: false,
      start: () => {
        queuedTask = null;
        startExecution();
      },
      cancel: () => {
        cleanupEntry();
        resolveOuter({
          stdout: "",
          stderr: "",
          exitCode: null,
          timedOut: false,
          durationMs: 0,
        });
      },
    };
    pollWaitQueue.push(queuedTask);
  }

  return promise;
}

export async function runShellOnce(input: {
  command: string;
  cwd: string;
  env: Record<string, string>;
  timeoutMs?: number;
  signal?: AbortSignal;
  pollSessionKey?: string;
}): Promise<ShellOnceResult> {
  if (input.pollSessionKey) {
    return runPooledPollShell({
      command: input.command,
      cwd: input.cwd,
      env: input.env,
      timeoutMs: input.timeoutMs,
      signal: input.signal,
      pollSessionKey: input.pollSessionKey,
    });
  }
  return executeShellOnceDirect(input);
}

export async function streamShellExecution(input: {
  command: string;
  cwd: string;
  env: Record<string, string>;
  timeoutMs?: number;
  signal: AbortSignal;
  push: (event: StreamShellEvent) => Promise<void>;
}): Promise<void> {
  ensureExitHook();
  const startedAt = Date.now();
  const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const invocation = resolveShellInvocation(input.command);
  const detached = !IS_WIN32;
  const child = spawnProcess(invocation.file, invocation.args, {
    cwd: resolveSafeCwd(input.cwd),
    env: buildChildEnv(input.env),
    stdio: "pipe",
    detached,
  });

  let timedOut = false;
  let totalBytes = 0;
  let truncatedNoticeSent = false;
  let finished = false;
  let cancelled = false;

  const cancelChild = () => {
    if (finished || cancelled) return;
    cancelled = true;
    terminateProcessTree(child, { detached });
  };

  const record: ActiveShellRecord = {
    child,
    pid: child.pid,
    detached,
    cancel: cancelChild,
  };
  activeShells.add(record);

  if (input.signal.aborted) {
    cancelChild();
  }

  const timer = setTimeout(() => {
    timedOut = true;
    cancelChild();
  }, timeoutMs);

  const onAbort = () => {
    cancelChild();
  };
  input.signal.addEventListener("abort", onAbort, { once: true });

  const pushQueue: Promise<void>[] = [];
  const enqueue = (ev: StreamShellEvent) => {
    if (input.signal.aborted) return;
    pushQueue.push(
      input.push(ev).catch(() => {
        // Subscriber closed
      }),
    );
  };

  const handleChunk = (stream: "stdout" | "stderr", chunk: Buffer) => {
    if (totalBytes >= MAX_CAPTURE_BYTES) {
      if (!truncatedNoticeSent) {
        truncatedNoticeSent = true;
        enqueue({
          type: "chunk",
          stream: "stderr",
          text: "\n[SideDeck] Output truncated at 512 KiB.\n",
        });
      }
      return;
    }
    const text = chunk.toString("utf8");
    totalBytes += text.length;
    enqueue({ type: "chunk", stream, text });
  };

  child.stdout?.on("data", (chunk: Buffer) => handleChunk("stdout", chunk));
  child.stderr?.on("data", (chunk: Buffer) => handleChunk("stderr", chunk));

  await new Promise<void>((resolve) => {
    const finish = (finalEvent: StreamShellEvent) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      input.signal.removeEventListener("abort", onAbort);
      activeShells.delete(record);
      enqueue(finalEvent);
      void Promise.allSettled(pushQueue).then(() => resolve());
    };

    child.on("error", (err) => {
      finish({ type: "error", message: err.message || String(err) });
    });

    child.on("close", (code) => {
      finish({
        type: "done",
        exitCode: code,
        durationMs: Date.now() - startedAt,
        timedOut,
      });
    });
  });
}
