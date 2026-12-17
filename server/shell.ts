import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnProcess, terminateProcess } from "@getpaseo/plugin/server";
import type { StreamShellEvent } from "../shared/contracts";

const MAX_CAPTURE_BYTES = 512 * 1024;
const DEFAULT_TIMEOUT_MS = 120_000;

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
  if (process.platform === "win32") {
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

export async function runShellOnce(input: {
  command: string;
  cwd: string;
  env: Record<string, string>;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<{
  stdout: string;
  stderr: string;
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
}> {
  const startedAt = Date.now();
  const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const invocation = resolveShellInvocation(input.command);
  const child = spawnProcess(invocation.file, invocation.args, {
    cwd: resolveSafeCwd(input.cwd),
    env: buildChildEnv(input.env),
    stdio: "pipe",
  });

  let stdout = "";
  let stderr = "";
  let timedOut = false;
  let settled = false;

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (settled) return;
      timedOut = true;
      void terminateProcess(child);
    }, timeoutMs);

    const onAbort = () => {
      if (settled) return;
      void terminateProcess(child);
    };
    input.signal?.addEventListener("abort", onAbort, { once: true });

    const cleanup = () => {
      clearTimeout(timer);
      input.signal?.removeEventListener("abort", onAbort);
    };

    child.stdout.on("data", (chunk: Buffer) => {
      if (stdout.length < MAX_CAPTURE_BYTES) {
        stdout += chunk.toString("utf8").slice(0, MAX_CAPTURE_BYTES - stdout.length);
      }
    });

    child.stderr.on("data", (chunk: Buffer) => {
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

export async function streamShellExecution(input: {
  command: string;
  cwd: string;
  env: Record<string, string>;
  timeoutMs?: number;
  signal: AbortSignal;
  push: (event: StreamShellEvent) => Promise<void>;
}): Promise<void> {
  const startedAt = Date.now();
  const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const invocation = resolveShellInvocation(input.command);
  const child = spawnProcess(invocation.file, invocation.args, {
    cwd: resolveSafeCwd(input.cwd),
    env: buildChildEnv(input.env),
    stdio: "pipe",
  });

  let timedOut = false;
  let totalBytes = 0;
  let truncatedNoticeSent = false;

  const timer = setTimeout(() => {
    timedOut = true;
    void terminateProcess(child);
  }, timeoutMs);

  const onAbort = () => {
    void terminateProcess(child);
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

  child.stdout.on("data", (chunk: Buffer) => handleChunk("stdout", chunk));
  child.stderr.on("data", (chunk: Buffer) => handleChunk("stderr", chunk));

  await new Promise<void>((resolve) => {
    let finished = false;
    const finish = (finalEvent: StreamShellEvent) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      input.signal.removeEventListener("abort", onAbort);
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
