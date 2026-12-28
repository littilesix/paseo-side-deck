import type {
  PluginClientContext,
  PluginComposer,
  PluginPaseoApi,
  PluginWorkspaceLayout,
} from "@getpaseo/plugin/client";
import { openExternalUrl } from "@getpaseo/plugin/client";
import type { ToastApi } from "@getpaseo/plugin/client/ui";
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import {
  type appendTimelineRpc,
  type runShellRpc,
  streamShellSub,
  type TimelineTone,
} from "../shared/contracts";
import {
  buildRuntimeEnv,
  evaluateTruthy,
  interpolateTemplate,
  type RuntimeEvalContext,
} from "../shared/expr";
import type { ActionStep } from "../shared/panel-parser";
import type { SideDeckTranslate } from "./messages";
import { formatProviderModelId } from "./provider-catalog";
import { runtimeStore } from "./runtime-store";

export interface ActionExecutionEnv {
  bucketKey: string;
  panelName: string;
  compact: boolean;
  workspaceId: string;
  workspaceDir: string;
  activeAgentId: string | null;
  activeAgentProvider: string | null;
  activeAgentModel: string | null;
  composer: PluginComposer | null;
  paseo: PluginPaseoApi;
  workspaceLayout: PluginWorkspaceLayout;
  toast: ToastApi;
  t: SideDeckTranslate;
  runShell: (input: RpcInput<typeof runShellRpc>) => Promise<RpcOutput<typeof runShellRpc>>;
  subscribeShell: PluginClientContext["subscribe"];
  appendTimeline: (
    input: RpcInput<typeof appendTimelineRpc>,
  ) => Promise<RpcOutput<typeof appendTimelineRpc>>;
  getContext: () => RuntimeEvalContext;
  refreshData: (targetKeys?: string[]) => Promise<void>;
}

function summarizeText(raw: string, maxLen = 160): string {
  const cleaned = raw.trim();
  if (!cleaned) return "";
  const firstLine = cleaned.split("\n")[0] ?? cleaned;
  return firstLine.length > maxLen ? `${firstLine.slice(0, maxLen - 1)}…` : firstLine;
}

function parseScalarAssignment(raw: string): string | number | boolean {
  const trimmed = raw.trim();
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
    const n = Number(trimmed);
    if (Number.isFinite(n)) return n;
  }
  return trimmed;
}

async function runStreamingShell(
  execEnv: ActionExecutionEnv,
  input: { command: string; cwd: string; env: Record<string, string>; timeoutMs?: number },
  outputId: string,
): Promise<{ stdout: string; exitCode: number | null; durationMs: number; timedOut: boolean }> {
  const { bucketKey, subscribeShell, t } = execEnv;
  runtimeStore.startOutput(bucketKey, outputId, input.command);

  let collected = "";
  const startedAt = Date.now();

  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (result: {
      stdout: string;
      exitCode: number | null;
      durationMs: number;
      timedOut: boolean;
    }) => {
      if (settled) return;
      settled = true;
      runtimeStore.unregisterAbort(bucketKey, outputId);
      runtimeStore.finishOutput(bucketKey, outputId, result.exitCode, result.durationMs);
      resolve(result);
    };

    const handle = subscribeShell(
      streamShellSub,
      input,
      (ev) => {
        if (ev.type === "chunk") {
          collected += ev.text;
          runtimeStore.appendOutput(bucketKey, outputId, ev.text);
        } else if (ev.type === "done") {
          finish({
            stdout: collected,
            exitCode: ev.exitCode,
            durationMs: ev.durationMs,
            timedOut: ev.timedOut,
          });
        } else if (ev.type === "error") {
          runtimeStore.appendOutput(bucketKey, outputId, `\n[Error] ${ev.message}\n`);
          finish({
            stdout: collected,
            exitCode: 1,
            durationMs: Date.now() - startedAt,
            timedOut: false,
          });
        }
      },
      {
        onClosed(closed) {
          if (!settled) {
            if (closed.error) {
              runtimeStore.appendOutput(
                bucketKey,
                outputId,
                `\n[Error] ${closed.error.message}\n`,
              );
              runtimeStore.unregisterAbort(bucketKey, outputId);
              runtimeStore.finishOutput(bucketKey, outputId, 1, Date.now() - startedAt);
              settled = true;
              reject(closed.error);
            } else {
              finish({
                stdout: collected,
                exitCode: null,
                durationMs: Date.now() - startedAt,
                timedOut: false,
              });
            }
          }
        },
      },
    );

    runtimeStore.registerAbort(bucketKey, outputId, () => {
      runtimeStore.appendOutput(bucketKey, outputId, `\n${t("stoppedManually")}\n`);
      void handle.release();
      finish({
        stdout: collected,
        exitCode: 130,
        durationMs: Date.now() - startedAt,
        timedOut: false,
      });
    });
  });
}

async function executeStep(step: ActionStep, execEnv: ActionExecutionEnv): Promise<void> {
  const ctx = execEnv.getContext();
  const { t } = execEnv;

  if (step.when && !evaluateTruthy(step.when, ctx)) {
    return;
  }

  switch (step.kind) {
    case "set": {
      const patch: Record<string, string | number | boolean> = {};
      for (const [k, rawVal] of Object.entries(step.assignments)) {
        const rendered = interpolateTemplate(rawVal, ctx, { unescapeNewlines: true });
        patch[k] = parseScalarAssignment(rendered);
      }
      runtimeStore.patchState(execEnv.bucketKey, patch);
      return;
    }

    case "refresh": {
      await execEnv.refreshData(step.targets);
      return;
    }

    case "toast": {
      const msg = interpolateTemplate(step.message, ctx, { unescapeNewlines: true }).trim();
      if (msg) {
        execEnv.toast.show(msg, { variant: step.variant ?? "info" });
      }
      return;
    }

    case "send": {
      if (!execEnv.activeAgentId) {
        execEnv.toast.error(t("noActiveSessionToSend"));
        return;
      }
      const text = interpolateTemplate(step.text, ctx, { unescapeNewlines: true }).trim();
      if (!text) {
        execEnv.toast.error(t("emptySendText"));
        return;
      }
      const agentRef = execEnv.paseo.agents.ref(execEnv.activeAgentId);
      if (step.behavior === "queue") {
        await agentRef.send(text, { activeTurnBehavior: "queue" });
      } else if (step.behavior === "interrupt") {
        await agentRef.send(text, { activeTurnBehavior: "interrupt" });
      } else {
        await agentRef.send(text);
      }
      if (execEnv.compact) {
        execEnv.workspaceLayout.explorer.hide();
        execEnv.toast.show(t("sentToSession"), { variant: "success" });
      }
      return;
    }

    case "insert": {
      if (!execEnv.composer) {
        execEnv.toast.error(t("noActiveComposer"));
        return;
      }
      const text = interpolateTemplate(step.text, ctx, { unescapeNewlines: true });
      if (step.replace) {
        execEnv.composer.setPrompt(text);
      } else {
        execEnv.composer.insertText(text);
      }
      await execEnv.composer.focus();
      return;
    }

    case "agent": {
      if (step.newPrompt) {
        const prompt = interpolateTemplate(step.newPrompt, ctx, { unescapeNewlines: true }).trim();
        const rawProvider = step.provider
          ? interpolateTemplate(step.provider, ctx).trim()
          : (execEnv.activeAgentProvider ?? "");
        const rawModel = step.model
          ? interpolateTemplate(step.model, ctx).trim()
          : !step.provider
            ? (execEnv.activeAgentModel ?? "")
            : "";
        const thinking = step.thinking ? interpolateTemplate(step.thinking, ctx).trim() : "";
        const mode = step.mode ? interpolateTemplate(step.mode, ctx).trim() : "";

        let providerModel = "";
        if (rawProvider && rawProvider.includes("/") && !rawModel) {
          providerModel = rawProvider;
        } else if (rawProvider && rawModel) {
          providerModel = formatProviderModelId(rawProvider, rawModel);
        } else if (rawProvider) {
          providerModel = rawProvider;
        } else if (rawModel && rawModel.includes("/")) {
          providerModel = rawModel;
        } else {
          providerModel = formatProviderModelId("codex", rawModel);
        }

        const created = await execEnv.paseo.workspaces.ref(execEnv.workspaceId).agents.create({
          config: {
            provider: providerModel,
            ...(thinking ? { thinkingOptionId: thinking } : {}),
            ...(mode ? { modeId: mode } : {}),
          },
          prompt: prompt || undefined,
        });
        execEnv.workspaceLayout.open({
          panelId: "paseo/agent",
          params: { agentId: created.id },
        });
        if (execEnv.compact) {
          execEnv.workspaceLayout.explorer.hide();
        }
        execEnv.toast.show(t("newSessionCreated"), { variant: "success" });
        return;
      }

      if (step.interrupt) {
        if (!execEnv.activeAgentId) {
          execEnv.toast.error(t("noActiveSession"));
          return;
        }
        await execEnv.paseo.agents.ref(execEnv.activeAgentId).reload();
        execEnv.toast.show(t("sessionReloaded"), { variant: "info" });
        return;
      }

      if (!execEnv.composer) {
        execEnv.toast.error(t("noActiveSession"));
        return;
      }
      const changed: string[] = [];
      let targetProvider = step.provider ? interpolateTemplate(step.provider, ctx).trim() : "";
      let targetModel = step.model ? interpolateTemplate(step.model, ctx).trim() : "";
      if (targetProvider && targetProvider.includes("/") && !targetModel) {
        const slashIdx = targetProvider.indexOf("/");
        targetModel = targetProvider.slice(slashIdx + 1).trim();
        targetProvider = targetProvider.slice(0, slashIdx).trim();
      }
      if (targetProvider && execEnv.composer.context !== "agent") {
        await execEnv.composer.setProvider(targetProvider);
        changed.push(`provider=${targetProvider}`);
      }
      if (targetModel) {
        await execEnv.composer.setModel(targetModel);
        changed.push(`model=${targetModel}`);
      }
      if (step.mode) {
        const mode = interpolateTemplate(step.mode, ctx).trim();
        await execEnv.composer.setMode(mode);
        changed.push(`mode=${mode}`);
      }
      if (step.thinking) {
        const thinking = interpolateTemplate(step.thinking, ctx).trim();
        await execEnv.composer.setThinking(thinking);
        changed.push(`thinking=${thinking}`);
      }
      if (step.metadata) {
        const patch: Record<string, string | number | boolean | null> = {};
        for (const [k, v] of Object.entries(step.metadata)) {
          patch[k] = typeof v === "string" ? interpolateTemplate(v, ctx) : v;
        }
        await execEnv.composer.setMetadata(patch);
        changed.push("metadata");
      }
      if (changed.length > 0) {
        execEnv.toast.show(t("sessionUpdated", { changes: changed.join(", ") }), {
          variant: "success",
        });
      }
      return;
    }

    case "timeline": {
      if (!execEnv.activeAgentId) {
        execEnv.toast.error(t("noActiveSessionTimeline"));
        return;
      }
      const title =
        interpolateTemplate(step.title, ctx, { unescapeNewlines: true }).trim() || "SideDeck";
      const body = interpolateTemplate(step.body, ctx, { unescapeNewlines: true }).trim();
      const entryId = step.entryId
        ? interpolateTemplate(step.entryId, ctx).trim()
        : `sidedeck-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      await execEnv.appendTimeline({
        agentId: execEnv.activeAgentId,
        entryId,
        data: {
          title,
          body,
          tone: step.tone,
          panelName: execEnv.panelName,
        },
      });
      if (execEnv.compact) {
        execEnv.toast.show(t("timelineAppended"), { variant: "success" });
      }
      return;
    }

    case "open": {
      const arg = step.arg ? interpolateTemplate(step.arg, ctx).trim() : "";
      if (step.target === "terminal") {
        const term = await execEnv.paseo.workspaces.ref(execEnv.workspaceId).terminals.create({
          cwd: ctx.cwd || execEnv.workspaceDir,
          name: arg ? summarizeText(arg, 28) : "SideDeck",
        });
        execEnv.workspaceLayout.open({
          panelId: "paseo/terminal",
          params: { terminalId: term.id },
        });
        if (arg) {
          term.write(`${arg}\n`);
        }
        if (execEnv.compact) {
          execEnv.workspaceLayout.explorer.hide();
        }
        return;
      }
      if (step.target === "diff") {
        execEnv.workspaceLayout.open({ panelId: "paseo/diff" });
        if (execEnv.compact) {
          execEnv.workspaceLayout.explorer.hide();
        }
        return;
      }
      if (step.target === "file") {
        if (!arg) {
          execEnv.toast.error(t("missingFilePath"));
          return;
        }
        const isPanelFile = arg.toLowerCase().endsWith(".panel");
        const stBefore = execEnv.workspaceLayout.get();
        const mainPaneId =
          stBefore.focusedPaneId ??
          stBefore.panes.find((p) => p.kind === "main")?.id ??
          null;
        const opened = execEnv.workspaceLayout.open(
          {
            panelId: "paseo/file",
            params: isPanelFile ? { path: arg, lineStart: 1 } : { path: arg },
          },
          isPanelFile && mainPaneId
            ? { placement: { type: "pane", paneId: mainPaneId }, intent: "reveal" }
            : undefined,
        );
        if (isPanelFile && mainPaneId) {
          const stAfter = execEnv.workspaceLayout.get();
          const openedPane = stAfter.panes.find((p) => p.id === opened.paneId);
          if (openedPane?.kind === "explorer") {
            try {
              execEnv.workspaceLayout.move(opened.tabId, {
                type: "pane",
                paneId: mainPaneId,
              });
              execEnv.workspaceLayout.focus(opened.tabId);
            } catch {
              // ignore if move fails
            }
          }
        }
        if (execEnv.compact) {
          execEnv.workspaceLayout.explorer.hide();
        }
        return;
      }
      if (step.target === "url") {
        if (!arg) {
          execEnv.toast.error(t("missingUrl"));
          return;
        }
        await openExternalUrl(arg);
        return;
      }
      return;
    }

    case "sh": {
      const command = interpolateTemplate(step.command, ctx).trim();
      if (!command) return;
      const cwd = step.cwd
        ? interpolateTemplate(step.cwd, ctx).trim() || ctx.cwd || execEnv.workspaceDir
        : ctx.cwd || execEnv.workspaceDir;
      const env = buildRuntimeEnv(ctx);
      const timeoutMs = step.timeoutSec ? step.timeoutSec * 1000 : undefined;

      let combinedOutput = "";
      let exitCode: number | null = 0;
      let durationMs = 0;

      if (step.outputId) {
        const res = await runStreamingShell(
          execEnv,
          { command, cwd, env, timeoutMs },
          step.outputId,
        );
        combinedOutput = res.stdout.trim();
        exitCode = res.exitCode;
        durationMs = res.durationMs;
      } else {
        const res = await execEnv.runShell({ command, cwd, env, timeoutMs });
        combinedOutput = [res.stdout, res.stderr].filter(Boolean).join("\n").trim();
        exitCode = res.exitCode;
        durationMs = res.durationMs;
        runtimeStore.setLastResult(execEnv.bucketKey, combinedOutput, exitCode);
      }

      if (step.saveAs) {
        runtimeStore.setStateValue(execEnv.bucketKey, step.saveAs, combinedOutput);
      }

      if (step.pipeTo === "timeline") {
        if (execEnv.activeAgentId) {
          const tone: TimelineTone = exitCode === 0 ? "success" : "danger";
          const clipped =
            combinedOutput.length > 4000
              ? `${combinedOutput.slice(0, 4000)}\n…(truncated)`
              : combinedOutput;
          await execEnv.appendTimeline({
            agentId: execEnv.activeAgentId,
            entryId: `sidedeck-sh-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            data: {
              title: exitCode === 0 ? t("commandSucceeded") : t("commandFailed"),
              body: clipped ? `\`\`\`\n${clipped}\n\`\`\`` : "(no output)",
              tone,
              panelName: execEnv.panelName,
              command,
              durationMs,
              exitCode,
            },
          });
          if (execEnv.compact) {
            execEnv.toast.show(t("timelineAppended"), { variant: "success" });
          }
        } else {
          execEnv.toast.error(t("noActiveSessionTimeline"));
        }
      } else if (step.pipeTo === "insert") {
        if (execEnv.composer) {
          execEnv.composer.insertText(combinedOutput);
          await execEnv.composer.focus();
        } else {
          execEnv.toast.error(t("noActiveComposer"));
        }
      } else if (step.pipeTo === "send" || step.pipeTo === "send-queue") {
        if (execEnv.activeAgentId && combinedOutput) {
          await execEnv.paseo.agents.ref(execEnv.activeAgentId).send(combinedOutput, {
            activeTurnBehavior: step.pipeTo === "send-queue" ? "queue" : "interrupt",
          });
          if (execEnv.compact) {
            execEnv.workspaceLayout.explorer.hide();
            execEnv.toast.show(t("sentToSession"), { variant: "success" });
          }
        } else if (!execEnv.activeAgentId) {
          execEnv.toast.error(t("noActiveSession"));
        }
      } else if (step.pipeTo === "toast") {
        execEnv.toast.show(
          summarizeText(combinedOutput) ||
            (exitCode === 0 ? t("commandDone") : t("commandExited", { code: String(exitCode ?? "?") })),
          { variant: exitCode === 0 ? "success" : "error" },
        );
      } else if (!step.outputId && !step.saveAs) {
        const preview = summarizeText(combinedOutput);
        if (exitCode !== 0) {
          execEnv.toast.error(preview || t("commandExited", { code: String(exitCode ?? "?") }));
        } else if (preview) {
          execEnv.toast.show(preview, { variant: "success" });
        } else {
          execEnv.toast.show(t("commandDone"), { variant: "success" });
        }
      }
      return;
    }
  }
}

export async function runActionSteps(
  actionKey: string,
  steps: ActionStep[],
  execEnv: ActionExecutionEnv,
): Promise<void> {
  runtimeStore.setActionRunning(execEnv.bucketKey, actionKey, true);
  try {
    for (const step of steps) {
      await executeStep(step, execEnv);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    execEnv.toast.error(execEnv.t("actionFailed", { message }));
  } finally {
    runtimeStore.setActionRunning(execEnv.bucketKey, actionKey, false);
  }
}
