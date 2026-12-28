import { evaluateTruthy, type RuntimeEvalContext } from "./expr";
import type { ActionStep, PanelNode, ParsedPanel } from "./panel-parser";

const DATA_REF_REGEX = /\bdata\.([a-zA-Z0-9_-]+)/g;

function scanTextForDataKeys(
  text: string | undefined,
  knownKeys: Readonly<Record<string, unknown>>,
  out: Set<string>,
): void {
  if (!text) return;
  DATA_REF_REGEX.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = DATA_REF_REGEX.exec(text)) !== null) {
    const k = m[1];
    if (Object.prototype.hasOwnProperty.call(knownKeys, k)) {
      out.add(k);
    }
  }
}

function scanActionStepForDataKeys(
  step: ActionStep | undefined,
  knownKeys: Readonly<Record<string, unknown>>,
  out: Set<string>,
): void {
  if (!step) return;
  if (step.when) scanTextForDataKeys(step.when, knownKeys, out);
  switch (step.kind) {
    case "sh":
      scanTextForDataKeys(step.command, knownKeys, out);
      scanTextForDataKeys(step.cwd, knownKeys, out);
      break;
    case "send":
    case "insert":
      scanTextForDataKeys(step.text, knownKeys, out);
      break;
    case "agent":
      scanTextForDataKeys(step.provider, knownKeys, out);
      scanTextForDataKeys(step.model, knownKeys, out);
      scanTextForDataKeys(step.mode, knownKeys, out);
      scanTextForDataKeys(step.thinking, knownKeys, out);
      scanTextForDataKeys(step.newPrompt, knownKeys, out);
      break;
    case "timeline":
      scanTextForDataKeys(step.title, knownKeys, out);
      scanTextForDataKeys(step.body, knownKeys, out);
      scanTextForDataKeys(step.entryId, knownKeys, out);
      break;
    case "open":
      scanTextForDataKeys(step.arg, knownKeys, out);
      break;
    case "set":
      for (const v of Object.values(step.assignments)) {
        scanTextForDataKeys(v, knownKeys, out);
      }
      break;
    case "toast":
      scanTextForDataKeys(step.message, knownKeys, out);
      break;
    case "refresh":
      break;
  }
}

/**
 * Walks ONLY the currently visible/active branches of a `.panel` AST and returns the
 * sorted list of non-manual `data:` keys that should be lazily fetched and ticked right now.
 *
 * - Inactive `:::if` / `:::elif` / `:::else` branches (e.g. other tabs) are skipped, while
 *   `data.*` referenced in branch conditions themselves stay active so conditional panels
 *   appear as soon as their trigger condition flips true.
 * - Collapsed `:::section ... [collapsed]` bodies are skipped until expanded by the user.
 * - Sources marked `interval: manual` (`def.manual === true`) are excluded from auto-loading.
 * - Sources marked `eager: true` are always included whenever the panel tab itself is visible.
 * - Transitive `data.*` references inside active `data:` commands are included automatically.
 */
export function collectActiveDataKeys(
  parsedPanel: ParsedPanel,
  ctx: RuntimeEvalContext,
  rootPrefix: string,
  collapsedSections: Readonly<Record<string, boolean>>,
): string[] {
  const dataSources = parsedPanel.dataSources;
  const allKeys = Object.keys(dataSources);
  if (allKeys.length === 0) return [];

  const active = new Set<string>();
  const scannedActions = new Set<string>();

  for (const [k, def] of Object.entries(dataSources)) {
    if (def.eager && !def.manual && def.command) {
      active.add(k);
    }
  }

  const walk = (nodes: PanelNode[], prefix: string) => {
    for (let idx = 0; idx < nodes.length; idx += 1) {
      const node = nodes[idx];
      const key = `${prefix}:${idx}:${node.type}`;

      switch (node.type) {
        case "markdown":
          scanTextForDataKeys(node.content, dataSources, active);
          break;

        case "inline-rich":
          scanTextForDataKeys(node.line, dataSources, active);
          break;

        case "metrics":
          for (const item of node.items) {
            scanTextForDataKeys(item.label, dataSources, active);
            scanTextForDataKeys(item.value, dataSources, active);
          }
          break;

        case "output":
          scanTextForDataKeys(node.title, dataSources, active);
          if (node.from) {
            scanTextForDataKeys(node.from, dataSources, active);
          }
          break;

        case "media":
          scanTextForDataKeys(node.src, dataSources, active);
          scanTextForDataKeys(node.title, dataSources, active);
          scanTextForDataKeys(node.caption, dataSources, active);
          scanTextForDataKeys(node.poster, dataSources, active);
          break;

        case "chat":
          scanTextForDataKeys(node.agentExpr, dataSources, active);
          scanTextForDataKeys(node.hostExpr, dataSources, active);
          scanTextForDataKeys(node.title, dataSources, active);
          scanTextForDataKeys(node.placeholder, dataSources, active);
          break;

        case "button-row":
          for (const btn of node.buttons) {
            scanTextForDataKeys(btn.label, dataSources, active);
            if (btn.inlineAction) {
              scanActionStepForDataKeys(btn.inlineAction, dataSources, active);
            }
            if (btn.actionRef && !scannedActions.has(btn.actionRef)) {
              scannedActions.add(btn.actionRef);
              const def = parsedPanel.actions[btn.actionRef];
              if (def) {
                for (const st of def.steps) {
                  scanActionStepForDataKeys(st, dataSources, active);
                }
              }
            }
          }
          break;

        case "controls":
          for (const ctrl of node.controls) {
            if (ctrl.when) {
              scanTextForDataKeys(ctrl.when, dataSources, active);
              if (!evaluateTruthy(ctrl.when, ctx)) continue;
            }
            scanTextForDataKeys(ctrl.label, dataSources, active);
            scanTextForDataKeys(ctrl.listCommand, dataSources, active);
            if (ctrl.onChange) {
              scanActionStepForDataKeys(ctrl.onChange, dataSources, active);
            }
            if (ctrl.onChangeActionRef && !scannedActions.has(ctrl.onChangeActionRef)) {
              scannedActions.add(ctrl.onChangeActionRef);
              const def = parsedPanel.actions[ctrl.onChangeActionRef];
              if (def) {
                for (const st of def.steps) {
                  scanActionStepForDataKeys(st, dataSources, active);
                }
              }
            }
          }
          break;

        case "html-frame":
          if (node.html) {
            scanTextForDataKeys(node.html, dataSources, active);
          }
          if (node.dataKeys) {
            for (const rawK of node.dataKeys) {
              const k = rawK.replace(/^data\./, "").trim();
              if (k && Object.prototype.hasOwnProperty.call(dataSources, k)) {
                active.add(k);
              }
            }
          }
          break;

        case "section": {
          scanTextForDataKeys(node.title, dataSources, active);
          const isCollapsed =
            node.variant === "section"
              ? (collapsedSections[key] ?? node.collapsed)
              : false;
          if (!isCollapsed) {
            walk(node.nodes, key);
          }
          break;
        }

        case "callout":
          scanTextForDataKeys(node.title, dataSources, active);
          walk(node.nodes, key);
          break;

        case "conditional": {
          for (const b of node.branches) {
            if (b.condition) {
              scanTextForDataKeys(b.condition, dataSources, active);
            }
          }
          const matched = node.branches.find(
            (b) => b.condition === null || evaluateTruthy(b.condition, ctx),
          );
          if (matched && matched.nodes.length > 0) {
            walk(matched.nodes, key);
          }
          break;
        }
      }
    }
  };

  walk(parsedPanel.nodes, rootPrefix);

  // Expand transitive `data.<other>` references inside active data source commands/cwd
  const queue = Array.from(active);
  while (queue.length > 0) {
    const curKey = queue.pop()!;
    const def = dataSources[curKey];
    if (!def) continue;
    const found = new Set<string>();
    scanTextForDataKeys(def.command, dataSources, found);
    scanTextForDataKeys(def.cwd, dataSources, found);
    for (const dep of found) {
      if (!active.has(dep) && !dataSources[dep]?.manual) {
        active.add(dep);
        queue.push(dep);
      }
    }
  }

  // Final filter: keep only non-manual sources with non-empty commands
  return Array.from(active)
    .filter((k) => {
      const def = dataSources[k];
      return Boolean(def && def.command && !def.manual);
    })
    .sort();
}
