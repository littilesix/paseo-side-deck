#!/usr/bin/env node
import { readFileSync } from "node:fs";
import path from "node:path";
import { parsePanelDocument } from "../shared/panel-parser.ts";

const args = process.argv.slice(2);
const jsonMode = args.includes("--json");
const files = args.filter((a) => !a.startsWith("-"));

if (files.length === 0) {
  console.error("Usage: node scripts/check-panel.mjs [--json] <file.panel> [more.panel...]");
  process.exit(2);
}

function collectStats(nodes, out) {
  for (const node of nodes) {
    if (node.type === "button-row") {
      out.buttons += node.buttons.length;
      for (const btn of node.buttons) {
        if (btn.actionRef) out.usedActions.add(btn.actionRef);
        if (btn.inlineAction?.kind === "sh" && btn.inlineAction.outputId) {
          out.targetOutputs.add(btn.inlineAction.outputId);
        }
      }
    } else if (node.type === "controls") {
      out.controls += node.controls.length;
      for (const ctrl of node.controls) {
        if (ctrl.onChangeActionRef) {
          out.usedActions.add(ctrl.onChangeActionRef);
        }
        if (ctrl.onChange?.kind === "sh" && ctrl.onChange.outputId) {
          out.targetOutputs.add(ctrl.onChange.outputId);
        }
      }
    } else if (node.type === "output") {
      out.definedOutputs.add(node.id);
    } else if (node.type === "media") {
      out.media += 1;
    } else if (node.type === "chat") {
      out.chats += 1;
    } else if (node.type === "html-frame") {
      out.htmlFrames += 1;
    } else if (node.type === "conditional") {
      for (const b of node.branches) collectStats(b.nodes, out);
    } else if (node.type === "section" || node.type === "callout") {
      collectStats(node.nodes, out);
    }
  }
}

let hasAnyError = false;
const results = [];

for (const rawFile of files) {
  const fullPath = path.resolve(rawFile);
  let source;
  try {
    source = readFileSync(fullPath, "utf8");
  } catch (err) {
    hasAnyError = true;
    const msg = err instanceof Error ? err.message : String(err);
    results.push({ file: fullPath, ok: false, errors: [`Cannot read file: ${msg}`], warnings: [] });
    continue;
  }

  const parsed = parsePanelDocument(source);
  const errors = [...parsed.diagnostics];
  const warnings = [];

  const stats = {
    buttons: 0,
    controls: 0,
    media: 0,
    chats: 0,
    htmlFrames: 0,
    usedActions: new Set(),
    definedOutputs: new Set(),
    targetOutputs: new Set(),
  };
  collectStats(parsed.nodes, stats);

  for (const [key, ds] of Object.entries(parsed.dataSources)) {
    if (!ds.command || !ds.command.trim()) {
      errors.push(`Empty command in frontmatter data.${key}`);
    }
  }

  for (const [id, act] of Object.entries(parsed.actions)) {
    if (act.steps.length === 0) {
      errors.push(`Action "${id}" has no steps`);
    }
    for (const step of act.steps) {
      if (step.kind === "sh") {
        if (!step.command.trim()) {
          errors.push(`Action "${id}" contains an empty sh step`);
        }
        if (step.outputId) stats.targetOutputs.add(step.outputId);
      }
    }
    if (!stats.usedActions.has(id) && stats.htmlFrames === 0) {
      warnings.push(`Action "${id}" is defined in \`\`\`actions but not referenced by any button`);
    }
  }

  for (const outId of stats.targetOutputs) {
    if (!stats.definedOutputs.has(outId)) {
      warnings.push(`Command writes to -> #${outId}, but no \`:::output #${outId}\` block exists`);
    }
  }

  const ok = errors.length === 0;
  if (!ok) hasAnyError = true;

  results.push({
    file: fullPath,
    ok,
    meta: parsed.meta,
    summary: {
      dataSources: Object.keys(parsed.dataSources).length,
      stateKeys: Object.keys(parsed.initialState).length,
      controls: stats.controls,
      buttons: stats.buttons,
      actions: Object.keys(parsed.actions).length,
      presets: parsed.presets.length,
      outputs: stats.definedOutputs.size,
      media: stats.media,
      chats: stats.chats,
      htmlFrames: stats.htmlFrames,
    },
    errors,
    warnings,
  });
}

if (jsonMode) {
  console.log(JSON.stringify(results, null, 2));
} else {
  for (const r of results) {
    const status = r.ok ? "OK" : "FAIL";
    console.log(`[${status}] ${r.file}`);
    if (r.summary) {
      const s = r.summary;
      console.log(
        `  title=${r.meta?.title ?? "(none)"} data=${s.dataSources} state=${s.stateKeys} controls=${s.controls} buttons=${s.buttons} actions=${s.actions} presets=${s.presets} outputs=${s.outputs} media=${s.media} chat=${s.chats} html=${s.htmlFrames}`,
      );
    }
    for (const err of r.errors) {
      console.error(`  ERROR: ${err}`);
    }
    for (const warn of r.warnings) {
      console.warn(`  WARN:  ${warn}`);
    }
  }
}

process.exit(hasAnyError ? 1 : 0);
