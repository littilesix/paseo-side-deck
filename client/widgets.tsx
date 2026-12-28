import type {
  PluginClientContext,
  PluginPaseoApi,
  PluginSurfaceProps,
  PluginWorkspaceLayout,
} from "@getpaseo/plugin/client";

type PluginTheme = PluginSurfaceProps["theme"];
import {
  copyText,
  ExternalLink,
  HtmlFrame,
  type HtmlFrameCsp,
  type HtmlFrameHandle,
  Icon,
  Markdown,
  Modal,
  ScrollView,
  TextInput,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Image, Platform, Pressable, Switch, Text, View } from "react-native";
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import type {
  MediaKind,
  readPanelAssetRpc,
  readPanelMediaRpc,
  runShellRpc,
} from "../shared/contracts";
import {
  buildMediaPlayerHtml,
  detectMediaKind,
  extractHttpsOrigin,
  extractMediaSources,
  formatBytes,
  getDisplayMediaName,
  isDataMediaUrl,
  isHttpsUrl,
  isRemoteUrl,
  isSvgSource,
  normalizeConnectDomains,
  normalizeResourceDomains,
} from "../shared/media";
import {
  buildRuntimeEnv,
  evaluateExpr,
  evaluateTruthy,
  formatEvalValue,
  interpolateMarkdown,
  interpolateTemplate,
  resolvePath,
  type RuntimeEvalContext,
} from "../shared/expr";
import type {
  ActionStep,
  ButtonDef,
  ButtonTone,
  CalloutKind,
  ControlDef,
  ControlOption,
  MetricDef,
  OutputViewMode,
  PanelNode,
} from "../shared/panel-parser";
import type { SideDeckTranslate } from "./messages";
import {
  type ActiveSessionInfo,
  EmbeddedAgentChatBlock,
  ModelSelectorControl,
  NativeComposerWidget,
} from "./paseo-native-widgets";
import { SessionPickerControl } from "./session-picker";
import { type OutputChannelState, runtimeStore, type SessionPanelRuntime } from "./runtime-store";

const MONO_FONT = Platform.select({ ios: "Menlo", default: "monospace" });
// HtmlFrame is a React.forwardRef exotic component (typeof === "object"), not a plain function.
const HAS_HTML_FRAME = Boolean(
  HtmlFrame && (typeof HtmlFrame === "function" || typeof HtmlFrame === "object"),
);

export interface WidgetRenderEnv {
  theme: PluginTheme;
  compact: boolean;
  bucketKey: string;
  panelDir: string;
  workspaceId: string;
  workspaceDir: string;
  ctx: RuntimeEvalContext;
  runtime: SessionPanelRuntime;
  paseo: PluginPaseoApi;
  workspaceLayout: PluginWorkspaceLayout;
  activeAgent: ActiveSessionInfo | null;
  getComposers: PluginClientContext["composers"];
  sectionCollapsed: Readonly<Record<string, boolean>>;
  onToggleSection: (pathKey: string, nextCollapsed: boolean) => void;
  t: SideDeckTranslate;
  onTriggerButton: (btn: ButtonDef, buttonKey: string) => void;
  onRunSteps: (actionKey: string, steps: ActionStep[]) => void;
  onRunNamedAction: (actionId: string) => void;
  onRefreshData: (targetKeys?: string[]) => Promise<void>;
  runShell: (input: RpcInput<typeof runShellRpc>) => Promise<RpcOutput<typeof runShellRpc>>;
  readAsset: (
    input: RpcInput<typeof readPanelAssetRpc>,
  ) => Promise<RpcOutput<typeof readPanelAssetRpc>>;
  readMedia: (
    input: RpcInput<typeof readPanelMediaRpc>,
  ) => Promise<RpcOutput<typeof readPanelMediaRpc>>;
}

function autoDetectTone(rawValue: string, explicitTone?: string): string {
  if (explicitTone) return explicitTone.trim().toLowerCase();
  const lower = rawValue.trim().toLowerCase();
  if (
    lower === "running" ||
    lower === "initializing" ||
    lower === "active" ||
    lower === "info"
  ) {
    return "info";
  }
  if (
    lower === "idle" ||
    lower === "done" ||
    lower === "ok" ||
    lower === "pass" ||
    lower === "passed" ||
    lower === "ready" ||
    lower === "success" ||
    lower === "online"
  ) {
    return "success";
  }
  if (
    lower === "error" ||
    lower === "failed" ||
    lower === "fail" ||
    lower === "danger" ||
    lower === "offline"
  ) {
    return "danger";
  }
  if (
    lower === "needs_input" ||
    lower === "attention" ||
    lower === "waiting" ||
    lower === "warning" ||
    lower === "warn" ||
    lower === "pending"
  ) {
    return "warning";
  }
  return "neutral";
}

function toneColors(tone: string, colors: PluginTheme["colors"]): { bg: string; fg: string; border: string } {
  switch (tone) {
    case "primary":
    case "info":
      return { bg: `${colors.accent}22`, fg: colors.accent, border: `${colors.accent}55` };
    case "success":
      return {
        bg: `${colors.statusSuccess}22`,
        fg: colors.statusSuccess,
        border: `${colors.statusSuccess}55`,
      };
    case "warning":
      return {
        bg: `${colors.statusWarning}22`,
        fg: colors.statusWarning,
        border: `${colors.statusWarning}55`,
      };
    case "danger":
      return {
        bg: `${colors.statusDanger}22`,
        fg: colors.statusDanger,
        border: `${colors.statusDanger}55`,
      };
    default:
      return { bg: colors.surface2, fg: colors.foregroundMuted, border: colors.border };
  }
}

export function ToneBadge({
  label,
  tone,
  theme,
}: {
  label: string;
  tone?: string;
  theme: PluginTheme;
}) {
  const resolved = autoDetectTone(label, tone);
  const palette = toneColors(resolved, theme.colors);
  const smSize = theme.fontSize?.sm ?? 11;

  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        paddingHorizontal: 7,
        paddingVertical: 2,
        borderRadius: 999,
        backgroundColor: palette.bg,
        borderWidth: 1,
        borderColor: palette.border,
        alignSelf: "flex-start",
      }}
    >
      <Text
        style={{
          color: palette.fg,
          fontSize: Math.max(10, smSize - 1),
          fontWeight: "600",
        }}
        numberOfLines={1}
      >
        {label || "-"}
      </Text>
    </View>
  );
}

function ProgressPill({
  value,
  max,
  theme,
}: {
  value: number;
  max: number;
  theme: PluginTheme;
}) {
  const pct = max > 0 ? Math.max(0, Math.min(100, Math.round((value / max) * 100))) : 0;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, minWidth: 96, flex: 1 }}>
      <View
        style={{
          flex: 1,
          height: 6,
          borderRadius: 999,
          backgroundColor: theme.colors.surface2,
          overflow: "hidden",
        }}
      >
        <View
          style={{
            width: `${pct}%`,
            height: "100%",
            backgroundColor: theme.colors.accent,
            borderRadius: 999,
          }}
        />
      </View>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>{pct}%</Text>
    </View>
  );
}

interface InlineMdSpan {
  text: string;
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  code?: boolean;
}

function parseInlineMarkdownSpans(raw: string): InlineMdSpan[] {
  const spans: InlineMdSpan[] = [];
  // Matches `code`, ***bold+italic***, **bold**, __bold__, ~~strike~~, *italic*, or standalone _italic_
  const mdRegex =
    /`([^`\n]+)`|\*\*\*([^*]+)\*\*\*|\*\*([^*]+)\*\*|__([^_]+)__|~~([^~]+)~~|\*([^*\n]+)\*|(?<![A-Za-z0-9_])_([^_\n]+)_(?![A-Za-z0-9_])/g;
  let lastIdx = 0;
  let m: RegExpExecArray | null;
  while ((m = mdRegex.exec(raw)) !== null) {
    if (m.index > lastIdx) {
      spans.push({ text: raw.slice(lastIdx, m.index) });
    }
    if (m[1] !== undefined) {
      spans.push({ text: m[1], code: true });
    } else if (m[2] !== undefined) {
      spans.push({ text: m[2], bold: true, italic: true });
    } else if (m[3] !== undefined) {
      spans.push({ text: m[3], bold: true });
    } else if (m[4] !== undefined) {
      spans.push({ text: m[4], bold: true });
    } else if (m[5] !== undefined) {
      spans.push({ text: m[5], strike: true });
    } else if (m[6] !== undefined) {
      spans.push({ text: m[6], italic: true });
    } else if (m[7] !== undefined) {
      spans.push({ text: m[7], italic: true });
    }
    lastIdx = m.index + m[0].length;
  }
  if (lastIdx < raw.length) {
    spans.push({ text: raw.slice(lastIdx) });
  }
  return spans;
}

function InlineRichLine({ line, env }: { line: string; env: WidgetRenderEnv }) {
  const { theme, ctx } = env;
  const smSize = theme.fontSize?.sm ?? 12;
  const baseFont = theme.fontSize?.base ?? 13;

  // Support block prefixes on inline-rich lines: blockquote, task list, bullet/ordered list, headings
  let workingLine = line;
  let isBlockquote = false;
  let taskState: "checked" | "unchecked" | null = null;
  let listMarker: string | null = null;
  let headingLevel = 0;

  if (/^\s*>\s?/.test(workingLine)) {
    isBlockquote = true;
    workingLine = workingLine.replace(/^\s*>\s?/, "");
  }

  const taskMatch = /^\s*[-*+]\s+\[([ xX])\]\s+(.*)$/.exec(workingLine);
  if (taskMatch) {
    taskState = taskMatch[1].toLowerCase() === "x" ? "checked" : "unchecked";
    workingLine = taskMatch[2];
  } else {
    const bulletMatch = /^\s*[-*+]\s+(.*)$/.exec(workingLine);
    const orderedMatch = /^\s*(\d+[.)])\s+(.*)$/.exec(workingLine);
    if (bulletMatch) {
      listMarker = "•";
      workingLine = bulletMatch[1];
    } else if (orderedMatch) {
      listMarker = orderedMatch[1];
      workingLine = orderedMatch[2];
    }
  }

  const headingMatch = /^\s*(#{1,6})\s+(.*)$/.exec(workingLine);
  if (headingMatch) {
    headingLevel = headingMatch[1].length;
    workingLine = headingMatch[2];
  }

  const baseSize =
    headingLevel === 1
      ? (theme.fontSize?.xl ?? 17)
      : headingLevel === 2
        ? (theme.fontSize?.lg ?? 15)
        : headingLevel === 3
          ? baseFont + 1
          : headingLevel >= 4
            ? baseFont
            : smSize;
  const defaultWeight = headingLevel > 0 ? ("600" as const) : ("400" as const);

  const segments: Array<
    | { kind: "text"; text: string }
    | { kind: "code"; text: string }
    | { kind: "link"; label: string; href: string }
    | { kind: "badge"; label: string; tone?: string }
    | { kind: "progress"; value: number; max: number }
    | { kind: "kv"; label: string; value: string }
  > = [];

  const widgetRegex =
    /(?<!\\)\{\{\s*(badge|progress|kv)\s*:\s*([^{}]+)\}\}|`([^`]+)`|\[([^\]]+)\]\(((?:https?:\/\/|mailto:)[^)\s]+)\)/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = widgetRegex.exec(workingLine)) !== null) {
    if (match.index > lastIdx) {
      const rawText = interpolateTemplate(workingLine.slice(lastIdx, match.index), ctx).trim();
      if (rawText) segments.push({ kind: "text", text: rawText });
    }
    if (match[3] !== undefined) {
      segments.push({ kind: "code", text: interpolateTemplate(match[3], ctx) });
    } else if (match[4] !== undefined && match[5] !== undefined) {
      segments.push({
        kind: "link",
        label: interpolateTemplate(match[4], ctx),
        href: interpolateTemplate(match[5], ctx),
      });
    } else {
      const kind = match[1];
      const payload = match[2].trim();
      if (kind === "badge") {
        const [exprPart, tonePart] = payload.split("|").map((s) => s.trim());
        const evaluated = formatEvalValue(evaluateExpr(exprPart, ctx)) || exprPart;
        segments.push({ kind: "badge", label: evaluated, tone: tonePart });
      } else if (kind === "progress") {
        const [valPart, maxPart] = payload.split("/").map((s) => s.trim());
        const value = Number(evaluateExpr(valPart, ctx)) || 0;
        const max = maxPart ? Number(evaluateExpr(maxPart, ctx)) || 100 : 100;
        segments.push({ kind: "progress", value, max });
      } else if (kind === "kv") {
        const [labelPart, valPart] = payload.split("|").map((s) => s.trim());
        const val = valPart ? formatEvalValue(evaluateExpr(valPart, ctx)) : "";
        segments.push({ kind: "kv", label: labelPart, value: val });
      }
    }
    lastIdx = match.index + match[0].length;
  }

  if (lastIdx < workingLine.length) {
    const tail = interpolateTemplate(workingLine.slice(lastIdx), ctx).trim();
    if (tail) segments.push({ kind: "text", text: tail });
  }

  const row = (
    <View
      style={{
        flexDirection: "row",
        flexWrap: "wrap",
        alignItems: "center",
        gap: 6,
        marginTop: headingLevel > 0 ? 4 : 0,
        paddingLeft: listMarker || taskState ? 4 : 0,
      }}
    >
      {taskState ? (
        <Icon
          name={taskState === "checked" ? "CheckSquare" : "Square"}
          size={13}
          color={taskState === "checked" ? theme.colors.statusSuccess : theme.colors.foregroundMuted}
        />
      ) : listMarker ? (
        <Text
          style={{
            color: theme.colors.foregroundMuted,
            fontSize: baseSize,
            fontWeight: "600",
          }}
        >
          {listMarker}
        </Text>
      ) : null}

      {segments.map((seg, idx) => {
        if (seg.kind === "badge") {
          return <ToneBadge key={idx} label={seg.label} tone={seg.tone} theme={theme} />;
        }
        if (seg.kind === "progress") {
          return <ProgressPill key={idx} value={seg.value} max={seg.max} theme={theme} />;
        }
        if (seg.kind === "kv") {
          return (
            <View
              key={idx}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 4,
                paddingHorizontal: 7,
                paddingVertical: 2,
                borderRadius: 6,
                backgroundColor: theme.colors.surface1,
                borderWidth: 1,
                borderColor: theme.colors.border,
              }}
            >
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
                {seg.label}
              </Text>
              <Text style={{ color: theme.colors.foreground, fontSize: 11, fontWeight: "600" }}>
                {seg.value || "-"}
              </Text>
            </View>
          );
        }
        if (seg.kind === "code") {
          return (
            <View
              key={idx}
              style={{
                paddingHorizontal: 5,
                paddingVertical: 1,
                borderRadius: 4,
                backgroundColor: theme.colors.surface2,
              }}
            >
              <Text
                style={{
                  color: theme.colors.foreground,
                  fontSize: Math.max(11, (theme.fontSize?.code ?? 12) - 1),
                  fontFamily: MONO_FONT,
                }}
              >
                {seg.text}
              </Text>
            </View>
          );
        }
        if (seg.kind === "link") {
          return (
            <ExternalLink key={idx} href={seg.href}>
              <Text
                style={{
                  color: theme.colors.accent,
                  fontSize: baseSize,
                  textDecorationLine: "underline",
                }}
              >
                {seg.label}
              </Text>
            </ExternalLink>
          );
        }
        const mdSpans = parseInlineMarkdownSpans(seg.text);
        return (
          <Text
            key={idx}
            style={{
              color: isBlockquote ? theme.colors.foregroundMuted : theme.colors.foreground,
              fontSize: baseSize,
              fontWeight: defaultWeight,
              textDecorationLine: taskState === "checked" ? "line-through" : "none",
            }}
          >
            {mdSpans.map((sp, sIdx) => (
              <Text
                key={sIdx}
                style={{
                  fontWeight: sp.bold ? "700" : defaultWeight,
                  fontStyle: sp.italic ? "italic" : "normal",
                  fontFamily: sp.code ? MONO_FONT : undefined,
                  textDecorationLine:
                    sp.strike || taskState === "checked" ? "line-through" : "none",
                }}
              >
                {sp.text}
              </Text>
            ))}
          </Text>
        );
      })}
    </View>
  );

  if (isBlockquote) {
    return (
      <View
        style={{
          borderLeftWidth: 3,
          borderLeftColor: theme.colors.border,
          paddingLeft: 10,
          paddingVertical: 2,
        }}
      >
        {row}
      </View>
    );
  }

  return row;
}

function buttonPalette(tone: ButtonTone, colors: PluginTheme["colors"]) {
  switch (tone) {
    case "primary":
      return { bg: colors.accent, fg: colors.accentForeground, border: colors.accent };
    case "success":
      return {
        bg: `${colors.statusSuccess}22`,
        fg: colors.statusSuccess,
        border: `${colors.statusSuccess}66`,
      };
    case "warning":
      return {
        bg: `${colors.statusWarning}22`,
        fg: colors.statusWarning,
        border: `${colors.statusWarning}66`,
      };
    case "danger":
      return {
        bg: `${colors.statusDanger}22`,
        fg: colors.statusDanger,
        border: `${colors.statusDanger}66`,
      };
    default:
      return { bg: colors.surface1, fg: colors.foreground, border: colors.border };
  }
}

function ActionButtonRow({
  buttons,
  rowKey,
  env,
}: {
  buttons: ButtonDef[];
  rowKey: string;
  env: WidgetRenderEnv;
}) {
  const { theme, ctx, runtime, onTriggerButton } = env;
  const smSize = theme.fontSize?.sm ?? 12;

  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
      {buttons.map((btn, idx) => {
        const buttonKey = `${rowKey}:btn:${idx}:${btn.actionRef ?? btn.label}`;
        const isRunning = Boolean(
          runtime.runningActions[buttonKey] ||
            (btn.actionRef && runtime.runningActions[`cli:${btn.actionRef}`]),
        );
        const label = interpolateTemplate(btn.label, ctx);
        const palette = buttonPalette(btn.tone, theme.colors);

        return (
          <Pressable
            key={buttonKey}
            accessibilityRole="button"
            accessibilityLabel={label}
            disabled={isRunning}
            onPress={() => onTriggerButton(btn, buttonKey)}
            style={({ pressed }) => ({
              flexDirection: "row",
              alignItems: "center",
              gap: 5,
              paddingHorizontal: env.compact ? 12 : 10,
              paddingVertical: env.compact ? 9 : 6,
              borderRadius: 7,
              backgroundColor: palette.bg,
              borderWidth: 1,
              borderColor: palette.border,
              opacity: isRunning ? 0.65 : pressed ? 0.8 : 1,
            })}
          >
            {isRunning ? <ActivityIndicator size="small" color={palette.fg} /> : null}
            <Text
              style={{
                color: palette.fg,
                fontSize: smSize,
                fontWeight: btn.tone === "primary" ? "600" : "500",
              }}
            >
              {label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function MetricsBlock({ items, env }: { items: MetricDef[]; env: WidgetRenderEnv }) {
  const { theme, ctx } = env;
  const smSize = theme.fontSize?.sm ?? 11;

  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
      {items.map((item, idx) => {
        const trimmedVal = item.value.trim();
        const badgeMatch = /^\{\{\s*badge\s*:\s*([^{}]+)\}\}$/.exec(trimmedVal);
        const progressMatch = /^\{\{\s*progress\s*:\s*([^{}]+)\}\}$/.exec(trimmedVal);
        let badgeLabel = "";
        let badgeTone: string | undefined;
        let progressVal = 0;
        let progressMax = 100;
        let plainValue = "";

        if (badgeMatch) {
          const [exprPart, tonePart] = badgeMatch[1].split("|").map((s) => s.trim());
          badgeLabel = formatEvalValue(evaluateExpr(exprPart, ctx)) || exprPart;
          badgeTone = tonePart;
        } else if (progressMatch) {
          const [valPart, maxPart] = progressMatch[1].split("/").map((s) => s.trim());
          progressVal = Number(evaluateExpr(valPart, ctx)) || 0;
          progressMax = maxPart ? Number(evaluateExpr(maxPart, ctx)) || 100 : 100;
        } else {
          plainValue = interpolateTemplate(item.value, ctx).trim();
        }

        const valueSpans = !badgeMatch && !progressMatch ? parseInlineMarkdownSpans(plainValue || "-") : [];

        return (
          <View
            key={idx}
            style={{
              minWidth: "46%",
              flexGrow: 1,
              flexBasis: "46%",
              backgroundColor: theme.colors.surface1,
              borderColor: theme.colors.border,
              borderWidth: 1,
              borderRadius: 8,
              paddingHorizontal: 9,
              paddingVertical: 7,
              gap: 3,
            }}
          >
            <Text
              style={{
                color: theme.colors.foregroundMuted,
                fontSize: Math.max(10, smSize - 1),
              }}
              numberOfLines={1}
            >
              {interpolateTemplate(item.label, ctx)}
            </Text>
            {badgeMatch ? (
              <ToneBadge label={badgeLabel} tone={badgeTone} theme={theme} />
            ) : progressMatch ? (
              <ProgressPill value={progressVal} max={progressMax} theme={theme} />
            ) : (
              <Text
                style={{
                  color: theme.colors.foreground,
                  fontSize: smSize + 1,
                  fontWeight: "600",
                }}
                numberOfLines={1}
              >
                {valueSpans.map((sp, sIdx) => (
                  <Text
                    key={sIdx}
                    style={{
                      fontWeight: sp.bold ? "700" : "600",
                      fontStyle: sp.italic ? "italic" : "normal",
                      fontFamily: sp.code ? MONO_FONT : undefined,
                      textDecorationLine: sp.strike ? "line-through" : "none",
                    }}
                  >
                    {sp.text}
                  </Text>
                ))}
              </Text>
            )}
          </View>
        );
      })}
    </View>
  );
}

function RangeControl({
  control,
  value,
  onChange,
  theme,
}: {
  control: ControlDef;
  value: number;
  onChange: (next: number) => void;
  theme: PluginTheme;
}) {
  const min = control.min ?? 0;
  const max = control.max ?? 100;
  const step = control.step && control.step > 0 ? control.step : 1;
  const [trackWidth, setTrackWidth] = useState(0);
  const clamped = Math.max(min, Math.min(max, Number.isFinite(value) ? value : min));
  const pct = max > min ? ((clamped - min) / (max - min)) * 100 : 0;

  const snap = (raw: number) => {
    const stepped = Math.round((raw - min) / step) * step + min;
    const fixed = Number(stepped.toFixed(4));
    return Math.max(min, Math.min(max, fixed));
  };

  return (
    <View style={{ gap: 5 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{control.label}</Text>
        <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "600" }}>
          {clamped}
        </Text>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Decrease ${control.label}`}
          onPress={() => onChange(snap(clamped - step))}
          style={{
            width: 26,
            height: 26,
            borderRadius: 6,
            backgroundColor: theme.colors.surface2,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Text style={{ color: theme.colors.foreground, fontWeight: "700" }}>-</Text>
        </Pressable>

        <Pressable
          accessibilityRole="adjustable"
          onLayout={(e) => setTrackWidth(e.nativeEvent.layout.width)}
          onPress={(e) => {
            if (trackWidth <= 0) return;
            const locX = e.nativeEvent.locationX;
            const ratio = Math.max(0, Math.min(1, locX / trackWidth));
            onChange(snap(min + ratio * (max - min)));
          }}
          style={{
            flex: 1,
            height: 24,
            justifyContent: "center",
          }}
        >
          <View
            style={{
              height: 6,
              borderRadius: 999,
              backgroundColor: theme.colors.surface2,
              overflow: "hidden",
            }}
          >
            <View
              style={{
                width: `${pct}%`,
                height: "100%",
                backgroundColor: theme.colors.accent,
                borderRadius: 999,
              }}
            />
          </View>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Increase ${control.label}`}
          onPress={() => onChange(snap(clamped + step))}
          style={{
            width: 26,
            height: 26,
            borderRadius: 6,
            backgroundColor: theme.colors.surface2,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Text style={{ color: theme.colors.foreground, fontWeight: "700" }}>+</Text>
        </Pressable>
      </View>
    </View>
  );
}

function SelectControl({
  control,
  options,
  value,
  loading,
  onRefresh,
  onChange,
  theme,
  t,
}: {
  control: ControlDef;
  options: ControlOption[];
  value: string;
  loading?: boolean;
  onRefresh?: () => void;
  onChange: (next: string) => void;
  theme: PluginTheme;
  t: SideDeckTranslate;
}) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const useChips =
    !onRefresh &&
    options.length > 0 &&
    options.length <= 4 &&
    options.every((o) => o.label.length <= 14);
  const selectedLabel =
    options.find((o) => o.value === value)?.label ?? (value || t("selectPlaceholder"));

  return (
    <View style={{ gap: 5 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{control.label}</Text>
        {onRefresh ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${t("refresh")} ${control.label}`}
            onPress={onRefresh}
            style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingVertical: 2 }}
          >
            {loading ? (
              <ActivityIndicator size="small" color={theme.colors.foregroundMuted} />
            ) : (
              <Icon name="RefreshCw" size={12} color={theme.colors.foregroundMuted} />
            )}
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>{t("refresh")}</Text>
          </Pressable>
        ) : null}
      </View>

      {useChips ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {options.map((opt) => {
            const active = opt.value === value;
            return (
              <Pressable
                key={opt.value}
                accessibilityRole="button"
                onPress={() => onChange(opt.value)}
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 5,
                  borderRadius: 6,
                  backgroundColor: active ? theme.colors.accent : theme.colors.surface2,
                  borderWidth: 1,
                  borderColor: active ? theme.colors.accent : theme.colors.border,
                }}
              >
                <Text
                  style={{
                    color: active ? theme.colors.accentForeground : theme.colors.foreground,
                    fontSize: 12,
                    fontWeight: active ? "600" : "400",
                  }}
                >
                  {opt.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : (
        <>
          <Pressable
            accessibilityRole="button"
            onPress={() => setPickerOpen(true)}
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              paddingHorizontal: 10,
              paddingVertical: 8,
              borderRadius: 7,
              backgroundColor: theme.colors.surface0,
              borderWidth: 1,
              borderColor: theme.colors.border,
            }}
          >
            <Text
              style={{
                color: value ? theme.colors.foreground : theme.colors.foregroundMuted,
                fontSize: 12,
                flex: 1,
              }}
              numberOfLines={1}
            >
              {loading ? t("loadingOptions") : selectedLabel}
            </Text>
            <Icon name="ChevronDown" size={14} color={theme.colors.foregroundMuted} />
          </Pressable>

          <Modal
            title={control.label}
            open={pickerOpen}
            onOpenChange={setPickerOpen}
          >
            <Modal.Content contentContainerStyle={{ padding: 12, gap: 6 }}>
              {options.length === 0 ? (
                <Text style={{ color: theme.colors.foregroundMuted, padding: 8 }}>
                  {t("noOptions")}
                </Text>
              ) : (
                options.map((opt) => {
                  const active = opt.value === value;
                  return (
                    <Pressable
                      key={opt.value}
                      accessibilityRole="button"
                      onPress={() => {
                        onChange(opt.value);
                        setPickerOpen(false);
                      }}
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        justifyContent: "space-between",
                        paddingHorizontal: 12,
                        paddingVertical: 10,
                        borderRadius: 8,
                        backgroundColor: active ? theme.colors.surface2 : theme.colors.surface1,
                      }}
                    >
                      <Text
                        style={{
                          color: theme.colors.foreground,
                          fontSize: 13,
                          fontWeight: active ? "600" : "400",
                          flex: 1,
                        }}
                      >
                        {opt.label}
                      </Text>
                      {active ? (
                        <Icon name="Check" size={14} color={theme.colors.accent} />
                      ) : null}
                    </Pressable>
                  );
                })
              )}
            </Modal.Content>
          </Modal>
        </>
      )}
    </View>
  );
}

function DynamicListControl({
  control,
  value,
  onChange,
  env,
}: {
  control: ControlDef;
  value: string;
  onChange: (next: string) => void;
  env: WidgetRenderEnv;
}) {
  const [options, setOptions] = useState<ControlOption[]>([]);
  const [loading, setLoading] = useState(false);
  const envRef = useRef(env);
  envRef.current = env;

  const resolvedCmd = control.listCommand ? interpolateTemplate(control.listCommand, env.ctx) : "";
  const commandUsesSessionCwd = Boolean(
    control.listCommand && /\$PASEO_CWD|\$PWD|\{\{\s*(?:cwd|agent\.)/.test(control.listCommand),
  );
  const effectiveCwd = commandUsesSessionCwd
    ? env.ctx.cwd || env.workspaceDir
    : env.workspaceDir;

  const load = async () => {
    if (!resolvedCmd.trim()) return;
    setLoading(true);
    try {
      const latestEnv = envRef.current;
      const res = await latestEnv.runShell({
        command: resolvedCmd,
        cwd: effectiveCwd,
        env: buildRuntimeEnv(latestEnv.ctx),
        timeoutMs: 15_000,
      });
      const parsed = res.stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line): ControlOption => {
          const pipeIdx = line.indexOf("|");
          if (pipeIdx !== -1) {
            return {
              value: line.slice(0, pipeIdx).trim(),
              label: line.slice(pipeIdx + 1).trim() || line.slice(0, pipeIdx).trim(),
            };
          }
          return { value: line, label: line };
        });
      setOptions(parsed);
      if (!value && parsed.length > 0) {
        onChange(parsed[0].value);
      }
    } catch {
      setOptions([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // Only re-run when the interpolated command or effective cwd actually changes
  }, [resolvedCmd, effectiveCwd]);

  return (
    <SelectControl
      control={control}
      options={options}
      value={value}
      loading={loading}
      onRefresh={() => void load()}
      onChange={onChange}
      theme={env.theme}
      t={env.t}
    />
  );
}

function ControlsBlock({ controls, env }: { controls: ControlDef[]; env: WidgetRenderEnv }) {
  const { theme, ctx, bucketKey, onRunSteps } = env;
  const [revealedPwd, setRevealedPwd] = useState<Record<string, boolean>>({});

  const visibleControls = controls.filter((c) => !c.when || evaluateTruthy(c.when, ctx));
  if (visibleControls.length === 0) return null;

  const updateValue = (ctrl: ControlDef, nextVal: string | number | boolean) => {
    runtimeStore.setStateValue(bucketKey, ctrl.key, nextVal);
    if (ctrl.onChangeActionRef) {
      env.onRunNamedAction(ctrl.onChangeActionRef);
    } else if (ctrl.onChange) {
      onRunSteps(`ctrl:${ctrl.key}`, [ctrl.onChange]);
    }
  };

  return (
    <View
      style={{
        backgroundColor: theme.colors.surface1,
        borderColor: theme.colors.border,
        borderWidth: 1,
        borderRadius: 9,
        padding: 10,
        gap: 10,
      }}
    >
      {visibleControls.map((ctrl) => {
        const rawVal = ctx.state[ctrl.key];
        const strVal = formatEvalValue(rawVal ?? ctrl.defaultValue ?? "");

        if (ctrl.type === "toggle") {
          const boolVal =
            ctrl.onValue !== undefined
              ? strVal === ctrl.onValue
              : Boolean(rawVal ?? ctrl.defaultValue ?? false);
          return (
            <View
              key={ctrl.key}
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
              }}
            >
              <Text style={{ color: theme.colors.foreground, fontSize: 12, flex: 1 }}>
                {ctrl.label}
              </Text>
              <Switch
                value={boolVal}
                onValueChange={(next) => {
                  if (ctrl.onValue !== undefined) {
                    updateValue(ctrl, next ? ctrl.onValue : (ctrl.offValue ?? ""));
                  } else {
                    updateValue(ctrl, next);
                  }
                }}
              />
            </View>
          );
        }

        if (ctrl.type === "range") {
          const numVal = Number(rawVal ?? ctrl.defaultValue ?? ctrl.min ?? 0);
          return (
            <RangeControl
              key={ctrl.key}
              control={ctrl}
              value={numVal}
              onChange={(next) => updateValue(ctrl, next)}
              theme={theme}
            />
          );
        }

        if (ctrl.type === "select") {
          return (
            <SelectControl
              key={ctrl.key}
              control={ctrl}
              options={ctrl.options ?? []}
              value={strVal}
              onChange={(next) => updateValue(ctrl, next)}
              theme={theme}
              t={env.t}
            />
          );
        }

        if (ctrl.type === "list") {
          return (
            <DynamicListControl
              key={ctrl.key}
              control={ctrl}
              value={strVal}
              onChange={(next) => updateValue(ctrl, next)}
              env={env}
            />
          );
        }

        if (ctrl.type === "model") {
          const thinkingVal = formatEvalValue(ctx.state[`${ctrl.key}_thinking`] ?? "");
          const modeVal = formatEvalValue(ctx.state[`${ctrl.key}_mode`] ?? "");
          return (
            <ModelSelectorControl
              key={ctrl.key}
              controlKey={ctrl.key}
              label={ctrl.label}
              placeholder={ctrl.placeholder}
              config={
                ctrl.modelConfig ?? {
                  bindSession: false,
                  showThinking: true,
                  showMode: false,
                  showProfiles: true,
                }
              }
              value={strVal}
              thinkingValue={thinkingVal}
              modeValue={modeVal}
              onSelectChange={() => {
                if (ctrl.onChangeActionRef) {
                  env.onRunNamedAction(ctrl.onChangeActionRef);
                } else if (ctrl.onChange) {
                  onRunSteps(`ctrl:${ctrl.key}`, [ctrl.onChange]);
                }
              }}
              env={env}
            />
          );
        }

        if (ctrl.type === "composer") {
          return (
            <NativeComposerWidget
              key={ctrl.key}
              control={ctrl}
              config={
                ctrl.composerConfig ?? {
                  target: "session",
                  behavior: "queue",
                  showModel: true,
                  showThinking: true,
                  showMode: false,
                  clearOnSubmit: true,
                }
              }
              value={strVal}
              env={env}
            />
          );
        }

        if (ctrl.type === "session") {
          const filterJson = formatEvalValue(ctx.state[`${ctrl.key}_filter`] ?? "");
          return (
            <SessionPickerControl
              key={ctrl.key}
              controlKey={ctrl.key}
              label={ctrl.label}
              placeholder={ctrl.placeholder}
              config={
                ctrl.sessionConfig ?? {
                  groupBy: "status",
                  titleMode: "title",
                  show: "all",
                  showClosed: false,
                  showBackground: false,
                  multi: false,
                  inline: false,
                  openOnSelect: false,
                }
              }
              value={strVal}
              filterJson={filterJson}
              onSelectChange={() => {
                if (ctrl.onChangeActionRef) {
                  env.onRunNamedAction(ctrl.onChangeActionRef);
                } else if (ctrl.onChange) {
                  onRunSteps(`ctrl:${ctrl.key}`, [ctrl.onChange]);
                }
              }}
              env={env}
            />
          );
        }

        if (ctrl.type === "number") {
          const numVal = Number(rawVal ?? ctrl.defaultValue ?? 0);
          const step = ctrl.step ?? 1;
          return (
            <View key={ctrl.key} style={{ gap: 4 }}>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
                {ctrl.label}
              </Text>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <TextInput
                  value={strVal}
                  keyboardType="numeric"
                  placeholder={ctrl.placeholder}
                  placeholderTextColor={theme.colors.foregroundMuted}
                  onChangeText={(txt) => {
                    const trimmed = txt.trim();
                    const parsed = Number(trimmed);
                    updateValue(
                      ctrl,
                      trimmed !== "" && Number.isFinite(parsed) ? parsed : txt,
                    );
                  }}
                  style={{
                    flex: 1,
                    paddingHorizontal: 9,
                    paddingVertical: 6,
                    borderRadius: 6,
                    backgroundColor: theme.colors.surface0,
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                    color: theme.colors.foreground,
                    fontSize: 12,
                  }}
                />
                <Pressable
                  accessibilityRole="button"
                  onPress={() => updateValue(ctrl, (Number.isFinite(numVal) ? numVal : 0) - step)}
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: 6,
                    backgroundColor: theme.colors.surface2,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text style={{ color: theme.colors.foreground, fontWeight: "700" }}>-</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => updateValue(ctrl, (Number.isFinite(numVal) ? numVal : 0) + step)}
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: 6,
                    backgroundColor: theme.colors.surface2,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text style={{ color: theme.colors.foreground, fontWeight: "700" }}>+</Text>
                </Pressable>
              </View>
            </View>
          );
        }

        const isPwd = ctrl.type === "password";
        const isArea = ctrl.type === "textarea";
        const showSecret = Boolean(revealedPwd[ctrl.key]);

        return (
          <View key={ctrl.key} style={{ gap: 4 }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
              {ctrl.label}
            </Text>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <TextInput
                value={strVal}
                multiline={isArea}
                numberOfLines={isArea ? 3 : 1}
                secureTextEntry={isPwd && !showSecret}
                placeholder={ctrl.placeholder}
                placeholderTextColor={theme.colors.foregroundMuted}
                onChangeText={(txt) => updateValue(ctrl, txt)}
                style={{
                  flex: 1,
                  paddingHorizontal: 9,
                  paddingVertical: 7,
                  minHeight: isArea ? 68 : 32,
                  borderRadius: 6,
                  backgroundColor: theme.colors.surface0,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  color: theme.colors.foreground,
                  fontSize: 12,
                  textAlignVertical: isArea ? "top" : "center",
                }}
              />
              {isPwd ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() =>
                    setRevealedPwd((prev) => ({ ...prev, [ctrl.key]: !prev[ctrl.key] }))
                  }
                  style={{
                    width: 30,
                    height: 30,
                    borderRadius: 6,
                    backgroundColor: theme.colors.surface2,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Icon
                    name={showSecret ? "EyeOff" : "Eye"}
                    size={14}
                    color={theme.colors.foregroundMuted}
                  />
                </Pressable>
              ) : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}

function SectionBlock({
  title,
  defaultCollapsed,
  variant,
  nodes,
  pathKey,
  env,
}: {
  title: string;
  defaultCollapsed: boolean;
  variant: "section" | "card";
  nodes: PanelNode[];
  pathKey: string;
  env: WidgetRenderEnv;
}) {
  const { theme, ctx, sectionCollapsed, onToggleSection } = env;
  const collapsed = sectionCollapsed[pathKey] ?? defaultCollapsed;
  const displayTitle = interpolateTemplate(title, ctx);

  if (variant === "card") {
    return (
      <View
        style={{
          backgroundColor: theme.colors.surface1,
          borderColor: theme.colors.border,
          borderWidth: 1,
          borderRadius: 9,
          padding: 10,
          gap: 8,
        }}
      >
        {displayTitle ? (
          <Text
            style={{
              color: theme.colors.foreground,
              fontSize: theme.fontSize?.sm ?? 12,
              fontWeight: "600",
            }}
          >
            {displayTitle}
          </Text>
        ) : null}
        <PanelNodeList nodes={nodes} prefix={pathKey} env={env} />
      </View>
    );
  }

  return (
    <View
      style={{
        borderColor: theme.colors.border,
        borderWidth: 1,
        borderRadius: 9,
        backgroundColor: theme.colors.surface0,
        overflow: "hidden",
      }}
    >
      <Pressable
        accessibilityRole="button"
        onPress={() => onToggleSection(pathKey, !collapsed)}
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: 10,
          paddingVertical: 8,
          backgroundColor: theme.colors.surface1,
        }}
      >
        <Text
          style={{
            color: theme.colors.foreground,
            fontSize: theme.fontSize?.sm ?? 12,
            fontWeight: "600",
          }}
        >
          {displayTitle}
        </Text>
        <Icon
          name={collapsed ? "ChevronRight" : "ChevronDown"}
          size={14}
          color={theme.colors.foregroundMuted}
        />
      </Pressable>
      {!collapsed ? (
        <View style={{ padding: 10, gap: 8 }}>
          <PanelNodeList nodes={nodes} prefix={pathKey} env={env} />
        </View>
      ) : null}
    </View>
  );
}

function parseSimpleTable(text: string): { headers: string[]; rows: string[][] } | null {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return null;

  const isTab = lines[0].includes("\t");
  const splitter = isTab
    ? /\t/
    : lines[0].includes("|")
      ? /\s*\|\s*/
      : /\s{2,}/;

  const splitRow = (line: string) =>
    line
      .replace(/^\||\|$/g, "")
      .split(splitter)
      .map((cell) => cell.trim());

  const headers = splitRow(lines[0]);
  if (headers.length < 2) return null;

  const dataLines = lines.slice(1).filter((l) => !/^[-|:\s]+$/.test(l));
  const rows = dataLines.map(splitRow);
  return { headers, rows };
}

function estimateCellWidthPx(text: string): number {
  let px = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (
      code >= 0x1100 &&
      (code <= 0x115f ||
        code === 0x2329 ||
        code === 0x232a ||
        (code >= 0x2e80 && code <= 0xa4cf && code !== 0x303f) ||
        (code >= 0xac00 && code <= 0xd7a3) ||
        (code >= 0xf900 && code <= 0xfaff) ||
        (code >= 0xfe10 && code <= 0xfe19) ||
        (code >= 0xfe30 && code <= 0xfe6f) ||
        (code >= 0xff00 && code <= 0xff60) ||
        (code >= 0xffe0 && code <= 0xffe6) ||
        code >= 0x1f300)
    ) {
      px += 12.2;
    } else if ("ilI1.,:;|!'` ".includes(ch)) {
      px += 5.2;
    } else {
      px += 7.2;
    }
  }
  return px;
}

function computeTableLayout(headers: string[], rows: string[][]): {
  colWidths: number[];
  rightAlign: boolean[];
  totalWidth: number;
} {
  const sampleRows = rows.slice(0, 60);
  const colWidths: number[] = [];
  const rightAlign: boolean[] = [];

  for (let c = 0; c < headers.length; c += 1) {
    let maxPx = estimateCellWidthPx(headers[c] ?? "") * 1.08;
    let nonEmpty = 0;
    let numericLike = 0;

    for (const row of sampleRows) {
      const cell = row[c] ?? "";
      const cellPx = estimateCellWidthPx(cell);
      if (cellPx > maxPx) maxPx = cellPx;

      const trimmed = cell.trim();
      if (trimmed && trimmed !== "-" && trimmed !== "—" && trimmed !== "–" && trimmed !== "N/A") {
        nonEmpty += 1;
        if (
          /^[+-]?\d+(?:[.,/]\d+)?(?:%|\s*(?:B|KB|MB|GB|TB|Ki|Mi|Gi|Ti|ms|s|m|h|fps))?$/i.test(
            trimmed,
          )
        ) {
          numericLike += 1;
        }
      }
    }

    const maxCap = c === 0 ? 240 : 190;
    colWidths.push(Math.max(54, Math.min(maxCap, Math.ceil(maxPx + 20))));
    rightAlign.push(nonEmpty > 0 && numericLike === nonEmpty);
  }

  const totalWidth = colWidths.reduce((sum, w) => sum + w, 0);
  return { colWidths, rightAlign, totalWidth };
}

function OutputBlock({
  id,
  title,
  view,
  maxHeight,
  from,
  resourceDomains,
  connectDomains,
  env,
}: {
  id: string;
  title?: string;
  view: OutputViewMode;
  maxHeight?: number;
  from?: string;
  resourceDomains?: string[];
  connectDomains?: string[];
  env: WidgetRenderEnv;
}) {
  const { theme, bucketKey, ctx, runtime, t, onRunSteps, onRefreshData } = env;
  const toast = useToast();
  const channel: OutputChannelState | undefined = runtime.outputs[id];

  const dataKey = from?.startsWith("data.") ? from.slice("data.".length) : undefined;
  const boundText = from ? formatEvalValue(resolvePath(ctx, from)) : undefined;
  const text = from ? (boundText ?? "") : (channel?.text ?? "");
  const running = from
    ? Boolean(dataKey && runtime.dataLoading[dataKey])
    : Boolean(channel?.running);
  const codeSize = theme.fontSize?.code ?? 11;
  const smSize = theme.fontSize?.sm ?? 12;
  const tableData = useMemo(
    () => (view === "table" && text ? parseSimpleTable(text) : null),
    [text, view],
  );
  const tableLayout = useMemo(
    () => (tableData ? computeTableLayout(tableData.headers, tableData.rows) : null),
    [tableData],
  );
  const isMediaView =
    view === "image" || view === "video" || view === "audio" || view === "media";
  const mediaItems = useMemo(
    () => (isMediaView && text ? extractMediaSources(text) : []),
    [isMediaView, text],
  );
  const htmlCsp = useMemo(() => {
    const res = normalizeResourceDomains(
      resourceDomains?.map((entry) => interpolateTemplate(entry, ctx)),
    );
    const conn = normalizeConnectDomains(
      connectDomains?.map((entry) => interpolateTemplate(entry, ctx)),
    );
    if (!res && !conn) return undefined;
    const csp: HtmlFrameCsp = {};
    if (res) csp.resourceDomains = res;
    if (conn) csp.connectDomains = conn;
    return csp;
  }, [connectDomains, ctx, resourceDomains]);
  const [htmlError, setHtmlError] = useState<string | null>(null);
  const headerIcon =
    view === "image"
      ? "Image"
      : view === "video"
        ? "Film"
        : view === "audio"
          ? "Volume2"
          : view === "media"
            ? "Sparkles"
            : from
              ? "Activity"
              : "Terminal";

  return (
    <View
      style={{
        borderColor: theme.colors.border,
        borderWidth: 1,
        borderRadius: 9,
        backgroundColor: theme.colors.surface1,
        overflow: "hidden",
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: 10,
          paddingVertical: 6,
          borderBottomWidth: 1,
          borderBottomColor: theme.colors.border,
          gap: 6,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1 }}>
          {running ? (
            <View
              style={{
                width: 14,
                height: 14,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <ActivityIndicator
                size="small"
                color={theme.colors.accent}
                style={{ transform: [{ scale: 0.7 }] }}
              />
            </View>
          ) : (
            <Icon name={headerIcon} size={13} color={theme.colors.foregroundMuted} />
          )}
          <Text
            style={{ color: theme.colors.foreground, fontSize: smSize, fontWeight: "600" }}
            numberOfLines={1}
          >
            {title || `#${id}`}
          </Text>
          {!from && channel && !running && channel.exitCode !== null ? (
            <ToneBadge
              label={
                channel.durationMs !== null
                  ? `exit ${channel.exitCode} · ${(channel.durationMs / 1000).toFixed(1)}s`
                  : `exit ${channel.exitCode}`
              }
              tone={channel.exitCode === 0 ? "success" : "danger"}
              theme={theme}
            />
          ) : null}
        </View>

        <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          {dataKey ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("refresh")}
              onPress={() => void onRefreshData([dataKey])}
              style={{ padding: env.compact ? 6 : 4 }}
            >
              <Icon name="RefreshCw" size={13} color={theme.colors.foregroundMuted} />
            </Pressable>
          ) : null}

          {!from && running ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("stop")}
              onPress={() => runtimeStore.stopOutput(bucketKey, id)}
              style={{
                paddingHorizontal: 6,
                paddingVertical: 3,
                borderRadius: 5,
                backgroundColor: `${theme.colors.statusDanger}22`,
              }}
            >
              <Text style={{ color: theme.colors.statusDanger, fontSize: 11, fontWeight: "600" }}>
                {t("stop")}
              </Text>
            </Pressable>
          ) : null}

          {text ? (
            <>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("copyOutput")}
                onPress={() => {
                  void copyText(text)
                    .then(() => toast.show(t("outputCopied"), { variant: "success" }))
                    .catch(() => toast.error(t("copyFailed")));
                }}
                style={{ padding: env.compact ? 6 : 4 }}
              >
                <Icon name="Copy" size={13} color={theme.colors.foregroundMuted} />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("insertToComposer")}
                onPress={() => {
                  onRunSteps(`out-insert:${id}`, [
                    { kind: "insert", replace: false, text: `\`\`\`\n${text.trim()}\n\`\`\`\n` },
                  ]);
                }}
                style={{ padding: env.compact ? 6 : 4 }}
              >
                <Icon name="CornerDownLeft" size={13} color={theme.colors.foregroundMuted} />
              </Pressable>
              {!from ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t("clearOutput")}
                  onPress={() => runtimeStore.clearOutput(bucketKey, id)}
                  style={{ padding: env.compact ? 6 : 4 }}
                >
                  <Icon name="Trash2" size={13} color={theme.colors.foregroundMuted} />
                </Pressable>
              ) : null}
            </>
          ) : null}
        </View>
      </View>

      <View style={{ padding: 9 }}>
        {!text && !running ? (
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
            {from ? t("waitingDataOutput", { source: from }) : t("waitingOutput", { id })}
          </Text>
        ) : view === "markdown" ? (
          <Markdown>{text}</Markdown>
        ) : view === "badge" ? (
          <ToneBadge label={text.trim()} theme={theme} />
        ) : view === "html" && HAS_HTML_FRAME ? (
          <View style={{ gap: 6 }}>
            <HtmlFrame
              html={text}
              csp={htmlCsp}
              autoHeight={{ min: 80, max: maxHeight ?? 480 }}
              onError={(err) => setHtmlError(err.message)}
              onLoad={() => setHtmlError(null)}
            />
            {htmlError ? (
              <Text style={{ color: theme.colors.statusWarning, fontSize: 11 }}>
                {t("htmlFrameCspWarning", { message: htmlError })}
              </Text>
            ) : null}
          </View>
        ) : isMediaView ? (
          running && mediaItems.length === 0 ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 6 }}>
              <ActivityIndicator size="small" color={theme.colors.accent} />
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
                {t("running")}
              </Text>
            </View>
          ) : mediaItems.length === 0 ? (
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
              {text.trim()
                ? text.trim().startsWith("<")
                  ? t("mediaNoValidSource")
                  : text.trim()
                : t("mediaEmpty")}
            </Text>
          ) : mediaItems.length > 1 &&
            (view === "image" ||
              mediaItems.every((src) => detectMediaKind(src, "auto") === "image")) ? (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {mediaItems.map((src, mIdx) => (
                <View key={`${src}:${mIdx}`} style={{ width: "48%" }}>
                  <MediaItemView
                    src={src}
                    preferredKind={view === "media" ? "auto" : view}
                    height={Math.min(maxHeight ?? 140, 180)}
                    fit="cover"
                    compactTile
                    extraResourceDomains={htmlCsp?.resourceDomains}
                    env={env}
                  />
                </View>
              ))}
            </View>
          ) : (
            <View style={{ gap: 8 }}>
              {mediaItems.map((src, mIdx) => (
                <MediaItemView
                  key={`${src}:${mIdx}`}
                  src={src}
                  preferredKind={view === "media" ? "auto" : view}
                  height={maxHeight ?? (view === "audio" ? 60 : 220)}
                  fit="contain"
                  extraResourceDomains={htmlCsp?.resourceDomains}
                  env={env}
                />
              ))}
            </View>
          )
        ) : view === "table" && tableData && tableLayout ? (
          <ScrollView horizontal showsHorizontalScrollIndicator>
            <View style={{ minWidth: tableLayout.totalWidth }}>
              <View
                style={{
                  flexDirection: "row",
                  backgroundColor: theme.colors.surface1,
                  borderBottomWidth: 1,
                  borderBottomColor: theme.colors.border,
                  borderTopLeftRadius: 5,
                  borderTopRightRadius: 5,
                }}
              >
                {tableData.headers.map((h, i) => (
                  <View
                    key={i}
                    style={{
                      width: tableLayout.colWidths[i],
                      flexShrink: 0,
                      flexGrow: 0,
                      paddingHorizontal: 8,
                      paddingVertical: 6,
                    }}
                  >
                    <Text
                      style={{
                        color: theme.colors.foregroundMuted,
                        fontSize: 11,
                        fontWeight: "600",
                        textAlign: tableLayout.rightAlign[i] ? "right" : "left",
                      }}
                    >
                      {h}
                    </Text>
                  </View>
                ))}
              </View>
              <ScrollView
                style={{ maxHeight: maxHeight ?? 260 }}
                nestedScrollEnabled
              >
                {tableData.rows.slice(0, 80).map((row, rIdx) => (
                  <View
                    key={rIdx}
                    style={{
                      flexDirection: "row",
                      backgroundColor:
                        rIdx % 2 === 1 ? `${theme.colors.surface1}66` : "transparent",
                      borderBottomWidth: rIdx < Math.min(tableData.rows.length, 80) - 1 ? 1 : 0,
                      borderBottomColor: `${theme.colors.border}55`,
                    }}
                  >
                    {tableData.headers.map((_, cIdx) => (
                      <View
                        key={cIdx}
                        style={{
                          width: tableLayout.colWidths[cIdx],
                          flexShrink: 0,
                          flexGrow: 0,
                          paddingHorizontal: 8,
                          paddingVertical: 5,
                        }}
                      >
                        <Text
                          selectable
                          style={{
                            color: theme.colors.foreground,
                            fontSize: 11,
                            lineHeight: 16,
                            fontVariant: ["tabular-nums"],
                            textAlign: tableLayout.rightAlign[cIdx] ? "right" : "left",
                          }}
                        >
                          {row[cIdx] ?? ""}
                        </Text>
                      </View>
                    ))}
                  </View>
                ))}
              </ScrollView>
            </View>
          </ScrollView>
        ) : (
          <ScrollView
            style={{ maxHeight: maxHeight ?? 240 }}
            nestedScrollEnabled
          >
            <Text
              selectable
              style={{
                color: theme.colors.foreground,
                fontSize: codeSize,
                fontFamily: MONO_FONT,
                lineHeight: codeSize + 5,
              }}
            >
              {text || t("running")}
            </Text>
          </ScrollView>
        )}
      </View>
    </View>
  );
}

type ResolvedMediaState =
  | { status: "empty" }
  | { status: "loading" }
  | { status: "error"; message: string }
  | {
      status: "too-large";
      fileName: string;
      resolvedPath: string;
      kind: MediaKind;
      sizeBytes: number;
      maxBytes: number;
    }
  | {
      status: "ready";
      uri: string;
      resolvedPath: string;
      fileName: string;
      kind: MediaKind;
      mimeType?: string;
      sizeBytes?: number;
      mtimeMs?: number;
      isRemote: boolean;
      isSvg: boolean;
    };

const MAX_MEDIA_CACHE_ITEMS = 12;
const MAX_MEDIA_CACHE_BYTES_DESKTOP = 24 * 1024 * 1024;
const MAX_MEDIA_CACHE_BYTES_COMPACT = 8 * 1024 * 1024;
const resolvedMediaCache = new Map<string, { state: ResolvedMediaState; approxBytes: number }>();
let resolvedMediaCacheBytes = 0;

function estimateMediaStateBytes(value: ResolvedMediaState): number {
  if (value.status === "ready") {
    return value.uri.length * 2;
  }
  return 256;
}

function putMediaCache(key: string, value: ResolvedMediaState, compact: boolean): void {
  const existing = resolvedMediaCache.get(key);
  if (existing) {
    resolvedMediaCacheBytes -= existing.approxBytes;
    resolvedMediaCache.delete(key);
  }
  const approxBytes = estimateMediaStateBytes(value);
  const maxBytes = compact ? MAX_MEDIA_CACHE_BYTES_COMPACT : MAX_MEDIA_CACHE_BYTES_DESKTOP;
  if (approxBytes > maxBytes) return;

  resolvedMediaCache.set(key, { state: value, approxBytes });
  resolvedMediaCacheBytes += approxBytes;

  while (
    resolvedMediaCache.size > MAX_MEDIA_CACHE_ITEMS ||
    resolvedMediaCacheBytes > maxBytes
  ) {
    const oldestKey = resolvedMediaCache.keys().next().value;
    if (oldestKey === undefined) break;
    const oldest = resolvedMediaCache.get(oldestKey);
    if (oldest) resolvedMediaCacheBytes -= oldest.approxBytes;
    resolvedMediaCache.delete(oldestKey);
  }
}

function getMediaCache(key: string): ResolvedMediaState | undefined {
  const entry = resolvedMediaCache.get(key);
  if (!entry) return undefined;
  // Refresh LRU recency
  resolvedMediaCache.delete(key);
  resolvedMediaCache.set(key, entry);
  return entry.state;
}

function useResolvedMedia(
  rawSrc: string,
  preferredKind: "image" | "video" | "audio" | "auto",
  env: WidgetRenderEnv,
): ResolvedMediaState {
  const trimmed = rawSrc.trim();
  const cacheKey = `${env.panelDir}::${env.workspaceDir}::${preferredKind}::${trimmed}`;
  const readMediaRef = useRef(env.readMedia);
  readMediaRef.current = env.readMedia;

  const [state, setState] = useState<ResolvedMediaState>(() => {
    if (!trimmed) return { status: "empty" };
    if (isDataMediaUrl(trimmed) || isRemoteUrl(trimmed)) {
      return {
        status: "ready",
        uri: trimmed,
        resolvedPath: trimmed,
        fileName: getDisplayMediaName(trimmed),
        kind: detectMediaKind(trimmed, preferredKind),
        isRemote: isRemoteUrl(trimmed),
        isSvg: isSvgSource(trimmed),
      };
    }
    return getMediaCache(cacheKey) ?? { status: "loading" };
  });

  useEffect(() => {
    if (!trimmed) {
      setState({ status: "empty" });
      return;
    }
    if (isDataMediaUrl(trimmed) || isRemoteUrl(trimmed)) {
      setState({
        status: "ready",
        uri: trimmed,
        resolvedPath: trimmed,
        fileName: getDisplayMediaName(trimmed),
        kind: detectMediaKind(trimmed, preferredKind),
        isRemote: isRemoteUrl(trimmed),
        isSvg: isSvgSource(trimmed),
      });
      return;
    }

    const cached = getMediaCache(cacheKey);
    const cachedReady = cached && cached.status === "ready" ? cached : undefined;
    if (cachedReady) {
      setState(cachedReady);
    } else {
      setState({ status: "loading" });
    }

    let cancelled = false;
    void readMediaRef
      .current({
        baseDir: env.panelDir,
        workspaceDir: env.workspaceDir,
        src: trimmed,
        ...(cachedReady?.mtimeMs !== undefined ? { ifMtimeMs: cachedReady.mtimeMs } : {}),
      })
      .then((res) => {
        if (cancelled) return;
        if (res.notModified && cachedReady) {
          return;
        }
        if (res.tooLarge || !res.dataUrl) {
          const next: ResolvedMediaState = {
            status: "too-large",
            fileName: res.fileName,
            resolvedPath: res.resolvedPath,
            kind: res.kind,
            sizeBytes: res.sizeBytes,
            maxBytes: res.maxBytes,
          };
          putMediaCache(cacheKey, next, env.compact);
          setState(next);
          return;
        }
        const next: ResolvedMediaState = {
          status: "ready",
          uri: res.dataUrl,
          resolvedPath: res.resolvedPath,
          fileName: res.fileName,
          kind: preferredKind === "auto" ? res.kind : preferredKind,
          mimeType: res.mimeType,
          sizeBytes: res.sizeBytes,
          mtimeMs: res.mtimeMs,
          isRemote: false,
          isSvg: isSvgSource(res.resolvedPath, res.mimeType),
        };
        putMediaCache(cacheKey, next, env.compact);
        setState(next);
      })
      .catch((err) => {
        if (!cancelled) {
          setState({
            status: "error",
            message: err instanceof Error ? err.message : String(err),
          });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [cacheKey, env.panelDir, env.workspaceDir, preferredKind, trimmed]);

  return state;
}

function MediaItemView({
  src,
  preferredKind,
  poster,
  caption,
  height,
  fit = "contain",
  loop,
  muted,
  autoplay,
  compactTile = false,
  extraResourceDomains,
  env,
}: {
  src: string;
  preferredKind: "image" | "video" | "audio" | "auto";
  poster?: string;
  caption?: string;
  height?: number;
  fit?: "contain" | "cover";
  loop?: boolean;
  muted?: boolean;
  autoplay?: boolean;
  compactTile?: boolean;
  extraResourceDomains?: readonly string[];
  env: WidgetRenderEnv;
}) {
  const { theme, t, compact, onRunSteps } = env;
  const toast = useToast();
  const resolved = useResolvedMedia(src, preferredKind, env);
  const resolvedPoster = useResolvedMedia(poster ?? "", "image", env);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [imageLoadFailed, setImageLoadFailed] = useState(false);
  const [frameError, setFrameError] = useState<string | null>(null);

  useEffect(() => {
    setImageLoadFailed(false);
    setFrameError(null);
  }, [src]);

  const openMediaTarget = (targetPath: string, remote: boolean) => {
    if (remote) {
      onRunSteps(`media-open:${targetPath}`, [{ kind: "open", target: "url", arg: targetPath }]);
    } else {
      onRunSteps(`media-open:${targetPath}`, [{ kind: "open", target: "file", arg: targetPath }]);
    }
  };

  if (resolved.status === "empty") {
    return (
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>{t("mediaEmpty")}</Text>
    );
  }

  if (resolved.status === "loading") {
    return (
      <View
        style={{
          padding: 12,
          borderRadius: 7,
          backgroundColor: theme.colors.surface0,
          borderWidth: 1,
          borderColor: theme.colors.border,
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
        }}
      >
        <ActivityIndicator size="small" color={theme.colors.accent} />
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
          {t("mediaLoading")}
        </Text>
      </View>
    );
  }

  if (resolved.status === "error") {
    return (
      <View
        style={{
          padding: 10,
          borderRadius: 7,
          backgroundColor: theme.colors.surface0,
          borderWidth: 1,
          borderColor: `${theme.colors.statusDanger}66`,
          gap: 4,
        }}
      >
        <Text style={{ color: theme.colors.statusDanger, fontSize: 11 }}>
          {t("mediaLoadFailed", { message: resolved.message })}
        </Text>
        <Text
          style={{ color: theme.colors.foregroundMuted, fontSize: 10, fontFamily: MONO_FONT }}
          numberOfLines={1}
        >
          {src}
        </Text>
      </View>
    );
  }

  if (resolved.status === "too-large") {
    return (
      <View
        style={{
          padding: 10,
          borderRadius: 7,
          backgroundColor: theme.colors.surface0,
          borderWidth: 1,
          borderColor: theme.colors.border,
          gap: 8,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Icon
            name={
              resolved.kind === "video"
                ? "Film"
                : resolved.kind === "audio"
                  ? "Volume2"
                  : "Image"
            }
            size={14}
            color={theme.colors.statusWarning}
          />
          <Text style={{ color: theme.colors.foreground, fontSize: 11, flex: 1 }}>
            {t("mediaTooLarge", {
              name: resolved.fileName,
              size: formatBytes(resolved.sizeBytes),
              limit: formatBytes(resolved.maxBytes),
            })}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          onPress={() => openMediaTarget(resolved.resolvedPath, false)}
          style={{
            alignSelf: "flex-start",
            flexDirection: "row",
            alignItems: "center",
            gap: 5,
            paddingHorizontal: 9,
            paddingVertical: 5,
            borderRadius: 6,
            backgroundColor: theme.colors.surface2,
          }}
        >
          <Icon name="ExternalLink" size={12} color={theme.colors.foreground} />
          <Text style={{ color: theme.colors.foreground, fontSize: 11, fontWeight: "500" }}>
            {t("mediaOpenExternal")}
          </Text>
        </Pressable>
      </View>
    );
  }

  const posterUri = resolvedPoster.status === "ready" ? resolvedPoster.uri : undefined;
  const mediaCsp: HtmlFrameCsp | undefined = (() => {
    const origins: string[] = [];
    const srcOrigin = extractHttpsOrigin(resolved.uri);
    if (srcOrigin) origins.push(srcOrigin);
    if (posterUri) {
      const posterOrigin = extractHttpsOrigin(posterUri);
      if (posterOrigin) origins.push(posterOrigin);
    }
    if (extraResourceDomains) {
      origins.push(...extraResourceDomains);
    }
    const normalized = normalizeResourceDomains(origins);
    return normalized ? { resourceDomains: normalized } : undefined;
  })();

  const effectiveHeight = height ?? (resolved.kind === "audio" ? 60 : 210);

  const renderFooter = () => (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 6,
        marginTop: 4,
      }}
    >
      <Text
        style={{ color: theme.colors.foregroundMuted, fontSize: 10, flex: 1 }}
        numberOfLines={1}
      >
        {caption || resolved.fileName}
        {resolved.sizeBytes !== undefined ? ` · ${formatBytes(resolved.sizeBytes)}` : ""}
      </Text>
      {!compactTile ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("copyOutput")}
            onPress={() => {
              void copyText(resolved.resolvedPath)
                .then(() => toast.show(t("mediaUrlCopied"), { variant: "success" }))
                .catch(() => toast.error(t("copyFailed")));
            }}
            style={{ padding: compact ? 5 : 3 }}
          >
            <Icon name="Copy" size={12} color={theme.colors.foregroundMuted} />
          </Pressable>
          {!isDataMediaUrl(resolved.resolvedPath) ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("mediaOpenExternal")}
              onPress={() => openMediaTarget(resolved.resolvedPath, resolved.isRemote)}
              style={{ padding: compact ? 5 : 3 }}
            >
              <Icon name="ExternalLink" size={12} color={theme.colors.foregroundMuted} />
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );

  if (resolved.kind === "image") {
    const svgHtml = resolved.isSvg
      ? buildMediaPlayerHtml({
          kind: "svg",
          src: resolved.uri,
          bgColor: theme.colors.surface0,
          fgColor: theme.colors.foreground,
          maxHeight: effectiveHeight,
        })
      : null;

    return (
      <View style={{ gap: 2 }}>
        {resolved.isSvg && svgHtml && HAS_HTML_FRAME ? (
          <View
            style={{
              borderRadius: 7,
              overflow: "hidden",
              borderWidth: 1,
              borderColor: theme.colors.border,
              backgroundColor: theme.colors.surface0,
            }}
          >
            <HtmlFrame
              html={svgHtml}
              csp={mediaCsp}
              height={effectiveHeight}
              autoHeight={false}
              onError={(err) => setFrameError(err.message)}
              onLoad={() => setFrameError(null)}
            />
          </View>
        ) : imageLoadFailed ? (
          <View
            style={{
              padding: 10,
              borderRadius: 7,
              backgroundColor: theme.colors.surface0,
              borderWidth: 1,
              borderColor: `${theme.colors.statusDanger}66`,
              gap: 6,
            }}
          >
            <Text style={{ color: theme.colors.statusDanger, fontSize: 11 }}>
              {t("mediaLoadFailed", { message: resolved.fileName })}
            </Text>
            {!isDataMediaUrl(resolved.resolvedPath) ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => openMediaTarget(resolved.resolvedPath, resolved.isRemote)}
                style={{
                  alignSelf: "flex-start",
                  paddingHorizontal: 8,
                  paddingVertical: 4,
                  borderRadius: 5,
                  backgroundColor: theme.colors.surface2,
                }}
              >
                <Text style={{ color: theme.colors.foreground, fontSize: 11 }}>
                  {t("mediaOpenExternal")}
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("mediaTapToZoom")}
            onPress={() => setLightboxOpen(true)}
            style={{
              borderRadius: 7,
              overflow: "hidden",
              borderWidth: 1,
              borderColor: theme.colors.border,
              backgroundColor: theme.colors.surface0,
            }}
          >
            <Image
              source={{ uri: resolved.uri }}
              resizeMode={fit}
              onError={() => setImageLoadFailed(true)}
              style={{
                width: "100%",
                height: effectiveHeight,
                backgroundColor: theme.colors.surface0,
              }}
            />
          </Pressable>
        )}

        {frameError ? (
          <Text style={{ color: theme.colors.statusWarning, fontSize: 10 }}>
            {t("htmlFrameCspWarning", { message: frameError })}
          </Text>
        ) : null}

        {renderFooter()}

        <Modal
          title={caption || resolved.fileName || t("mediaPreviewTitle")}
          icon={<Icon name="Image" size={16} color={theme.colors.accent} />}
          open={lightboxOpen}
          onOpenChange={setLightboxOpen}
        >
          <Modal.Content contentContainerStyle={{ padding: 14, gap: 12 }}>
            <Image
              source={{ uri: resolved.uri }}
              resizeMode="contain"
              style={{
                width: "100%",
                height: compact ? 340 : 520,
                borderRadius: 8,
                backgroundColor: theme.colors.surface0,
              }}
            />
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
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
                {resolved.resolvedPath}
              </Text>
              <View style={{ flexDirection: "row", gap: 6 }}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    void copyText(resolved.resolvedPath)
                      .then(() => toast.show(t("mediaUrlCopied"), { variant: "success" }))
                      .catch(() => toast.error(t("copyFailed")));
                  }}
                  style={{
                    paddingHorizontal: 10,
                    paddingVertical: 5,
                    borderRadius: 6,
                    backgroundColor: theme.colors.surface2,
                  }}
                >
                  <Text style={{ color: theme.colors.foreground, fontSize: 11 }}>
                    {t("copyPath")}
                  </Text>
                </Pressable>
                {!isDataMediaUrl(resolved.resolvedPath) ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      setLightboxOpen(false);
                      openMediaTarget(resolved.resolvedPath, resolved.isRemote);
                    }}
                    style={{
                      paddingHorizontal: 10,
                      paddingVertical: 5,
                      borderRadius: 6,
                      backgroundColor: theme.colors.accent,
                    }}
                  >
                    <Text
                      style={{
                        color: theme.colors.accentForeground,
                        fontSize: 11,
                        fontWeight: "600",
                      }}
                    >
                      {t("mediaOpenExternal")}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            </View>
          </Modal.Content>
        </Modal>
      </View>
    );
  }

  // Video & Audio via Paseo sandboxed HtmlFrame with automatic HTTPS CSP origin allowlist
  if (resolved.isRemote && !isHttpsUrl(resolved.uri)) {
    return (
      <View
        style={{
          padding: 10,
          borderRadius: 7,
          backgroundColor: theme.colors.surface0,
          borderWidth: 1,
          borderColor: theme.colors.border,
          gap: 8,
        }}
      >
        <Text style={{ color: theme.colors.statusWarning, fontSize: 11 }}>
          {t("mediaHttpsRequired")}
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => openMediaTarget(resolved.resolvedPath, true)}
          style={{
            alignSelf: "flex-start",
            paddingHorizontal: 9,
            paddingVertical: 5,
            borderRadius: 6,
            backgroundColor: theme.colors.surface2,
          }}
        >
          <Text style={{ color: theme.colors.foreground, fontSize: 11 }}>
            {t("mediaOpenExternal")}
          </Text>
        </Pressable>
      </View>
    );
  }

  if (!HAS_HTML_FRAME) {
    return (
      <View
        style={{
          padding: 10,
          borderRadius: 7,
          backgroundColor: theme.colors.surface0,
          borderWidth: 1,
          borderColor: theme.colors.border,
          gap: 6,
        }}
      >
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
          {t("htmlFrameUnsupported")}
        </Text>
      </View>
    );
  }

  const playerHtml = buildMediaPlayerHtml({
    kind: resolved.kind === "audio" ? "audio" : "video",
    src: resolved.uri,
    poster: posterUri,
    loop,
    muted,
    autoplay,
    bgColor: theme.colors.surface0,
    fgColor: theme.colors.foreground,
    maxHeight: effectiveHeight,
  });

  return (
    <View style={{ gap: 2 }}>
      <View
        style={{
          borderRadius: 7,
          overflow: "hidden",
          borderWidth: 1,
          borderColor: theme.colors.border,
          backgroundColor: resolved.kind === "video" ? "#000000" : theme.colors.surface0,
        }}
      >
        <HtmlFrame
          html={playerHtml}
          csp={mediaCsp}
          height={effectiveHeight}
          autoHeight={false}
          onError={(err) => setFrameError(err.message)}
          onLoad={() => setFrameError(null)}
        />
      </View>
      {frameError ? (
        <Text style={{ color: theme.colors.statusWarning, fontSize: 10 }}>
          {t("htmlFrameCspWarning", { message: frameError })}
        </Text>
      ) : null}
      {renderFooter()}
    </View>
  );
}

function MediaBlock({
  node,
  env,
}: {
  node: Extract<PanelNode, { type: "media" }>;
  env: WidgetRenderEnv;
}) {
  const { theme, ctx } = env;
  const resolvedSrc = interpolateTemplate(node.src, ctx).trim();
  const resolvedTitle = node.title ? interpolateTemplate(node.title, ctx).trim() : undefined;
  const resolvedCaption = node.caption ? interpolateTemplate(node.caption, ctx).trim() : undefined;
  const resolvedPoster = node.poster ? interpolateTemplate(node.poster, ctx).trim() : undefined;
  const iconName =
    node.kind === "video"
      ? "Film"
      : node.kind === "audio"
        ? "Volume2"
        : node.kind === "image"
          ? "Image"
          : "Sparkles";

  return (
    <View
      style={{
        borderColor: theme.colors.border,
        borderWidth: 1,
        borderRadius: 9,
        backgroundColor: theme.colors.surface1,
        overflow: "hidden",
      }}
    >
      {resolvedTitle ? (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            paddingHorizontal: 10,
            paddingVertical: 6,
            borderBottomWidth: 1,
            borderBottomColor: theme.colors.border,
          }}
        >
          <Icon name={iconName} size={13} color={theme.colors.foregroundMuted} />
          <Text
            style={{
              color: theme.colors.foreground,
              fontSize: theme.fontSize?.sm ?? 12,
              fontWeight: "600",
              flex: 1,
            }}
            numberOfLines={1}
          >
            {resolvedTitle}
          </Text>
        </View>
      ) : null}
      <View style={{ padding: 9 }}>
        <MediaItemView
          src={resolvedSrc}
          preferredKind={node.kind}
          poster={resolvedPoster}
          caption={resolvedCaption}
          height={node.height}
          fit={node.fit}
          loop={node.loop}
          muted={node.muted}
          autoplay={node.autoplay}
          env={env}
        />
      </View>
    </View>
  );
}

function HtmlFrameWidget({
  html,
  src,
  height,
  autoHeight,
  resourceDomains,
  connectDomains,
  env,
}: {
  html?: string;
  src?: string;
  height?: number;
  autoHeight: boolean;
  resourceDomains?: string[];
  connectDomains?: string[];
  env: WidgetRenderEnv;
}) {
  const frameRef = useRef<HtmlFrameHandle>(null);
  const [loadedHtml, setLoadedHtml] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [frameError, setFrameError] = useState<string | null>(null);

  const csp = useMemo(() => {
    const res = normalizeResourceDomains(
      resourceDomains?.map((entry) => interpolateTemplate(entry, env.ctx)),
    );
    const conn = normalizeConnectDomains(
      connectDomains?.map((entry) => interpolateTemplate(entry, env.ctx)),
    );
    if (!res && !conn) return undefined;
    const next: HtmlFrameCsp = {};
    if (res) next.resourceDomains = res;
    if (conn) next.connectDomains = conn;
    return next;
  }, [connectDomains, env.ctx, resourceDomains]);

  useEffect(() => {
    if (!src) {
      setLoadedHtml(null);
      setLoadError(null);
      return;
    }
    let cancelled = false;
    void env
      .readAsset({
        baseDir: env.panelDir,
        workspaceDir: env.workspaceDir,
        src,
      })
      .then((res) => {
        if (!cancelled) {
          setLoadedHtml(res.content);
          setLoadError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : String(err));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [env.panelDir, env.workspaceDir, src]);

  const latestCtxRef = useRef(env.ctx);
  latestCtxRef.current = env.ctx;
  const postTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const postRuntimeSnapshot = () => {
    const cur = latestCtxRef.current;
    frameRef.current?.postMessage({
      type: "sidedeck:state",
      agent: cur.agent,
      workspace: cur.workspace,
      activeFile: cur.activeFile,
      state: cur.state,
      data: cur.data,
    });
  };

  useEffect(() => {
    if (postTimerRef.current) clearTimeout(postTimerRef.current);
    postTimerRef.current = setTimeout(() => {
      postTimerRef.current = null;
      postRuntimeSnapshot();
    }, 80);
    return () => {
      if (postTimerRef.current) {
        clearTimeout(postTimerRef.current);
        postTimerRef.current = null;
      }
    };
  }, [
    env.ctx.agent.id,
    env.ctx.agent.status,
    env.ctx.agent.model,
    env.ctx.activeFile,
    env.runtime.state,
    env.runtime.data,
  ]);

  if (!HAS_HTML_FRAME) {
    return (
      <View
        style={{
          padding: 10,
          borderRadius: 8,
          backgroundColor: env.theme.colors.surface1,
          borderWidth: 1,
          borderColor: env.theme.colors.border,
        }}
      >
        <Text style={{ color: env.theme.colors.foregroundMuted, fontSize: 12 }}>
          {env.t("htmlFrameUnsupported")}
        </Text>
      </View>
    );
  }

  if (loadError) {
    return (
      <View
        style={{
          padding: 10,
          borderRadius: 8,
          backgroundColor: env.theme.colors.surface1,
          borderWidth: 1,
          borderColor: env.theme.colors.statusDanger,
        }}
      >
        <Text style={{ color: env.theme.colors.statusDanger, fontSize: 12 }}>
          {env.t("htmlLoadFailed", { message: loadError })}
        </Text>
      </View>
    );
  }

  const rawHtml = src ? loadedHtml : html;
  if (!rawHtml) {
    return (
      <View style={{ padding: 10 }}>
        <ActivityIndicator size="small" color={env.theme.colors.foregroundMuted} />
      </View>
    );
  }

  const renderedHtml = src ? rawHtml : interpolateTemplate(rawHtml, env.ctx);

  return (
    <View
      style={{
        borderRadius: 9,
        overflow: "hidden",
        borderWidth: 1,
        borderColor: env.theme.colors.border,
      }}
    >
      <HtmlFrame
        ref={frameRef}
        html={renderedHtml}
        csp={csp}
        height={height}
        autoHeight={autoHeight ? { min: 80, max: height ?? 640 } : false}
        onLoad={() => {
          setFrameError(null);
          postRuntimeSnapshot();
        }}
        onError={(err) => setFrameError(err.message)}
        onMessage={(msg) => {
          if (!msg || typeof msg !== "object") return;
          const rec = msg as Record<string, unknown>;
          if (rec.type === "sidedeck:ready") {
            postRuntimeSnapshot();
          } else if (rec.type === "sidedeck:set" && rec.patch && typeof rec.patch === "object") {
            const safePatch: Record<string, string | number | boolean> = {};
            for (const [k, v] of Object.entries(rec.patch as Record<string, unknown>)) {
              if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
                safePatch[k] = v;
              }
            }
            runtimeStore.patchState(env.bucketKey, safePatch);
          } else if (rec.type === "sidedeck:action" && typeof rec.action === "string") {
            env.onRunNamedAction(rec.action);
          }
        }}
      />
      {frameError ? (
        <View
          style={{
            paddingHorizontal: 10,
            paddingVertical: 6,
            borderTopWidth: 1,
            borderTopColor: env.theme.colors.border,
            backgroundColor: env.theme.colors.surface1,
          }}
        >
          <Text style={{ color: env.theme.colors.statusWarning, fontSize: 11 }}>
            {env.t("htmlFrameCspWarning", { message: frameError })}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

function CalloutBlock({
  kind,
  title,
  nodes,
  pathKey,
  env,
}: {
  kind: CalloutKind;
  title?: string;
  nodes: PanelNode[];
  pathKey: string;
  env: WidgetRenderEnv;
}) {
  const { theme, ctx } = env;
  const smSize = theme.fontSize?.sm ?? 12;
  const config: Record<CalloutKind, { icon: string; color: string; defaultTitle: string }> = {
    note: { icon: "Info", color: theme.colors.accent, defaultTitle: "Note" },
    info: { icon: "Info", color: theme.colors.accent, defaultTitle: "Info" },
    tip: { icon: "Lightbulb", color: theme.colors.statusSuccess, defaultTitle: "Tip" },
    important: { icon: "Sparkles", color: theme.colors.accent, defaultTitle: "Important" },
    warning: { icon: "AlertTriangle", color: theme.colors.statusWarning, defaultTitle: "Warning" },
    caution: { icon: "AlertTriangle", color: theme.colors.statusDanger, defaultTitle: "Caution" },
    danger: { icon: "Flame", color: theme.colors.statusDanger, defaultTitle: "Danger" },
  };
  const cfg = config[kind];
  const displayTitle = title ? interpolateTemplate(title, ctx) : cfg.defaultTitle;

  return (
    <View
      style={{
        borderLeftWidth: 3,
        borderLeftColor: cfg.color,
        borderWidth: 1,
        borderColor: `${cfg.color}44`,
        backgroundColor: `${cfg.color}12`,
        borderRadius: 8,
        paddingHorizontal: 10,
        paddingVertical: 8,
        gap: 6,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Icon name={cfg.icon} size={13} color={cfg.color} />
        <Text
          style={{
            color: cfg.color,
            fontSize: smSize,
            fontWeight: "600",
          }}
        >
          {displayTitle}
        </Text>
      </View>
      <PanelNodeList nodes={nodes} prefix={pathKey} env={env} />
    </View>
  );
}

export function PanelNodeList({
  nodes,
  prefix,
  env,
}: {
  nodes: PanelNode[];
  prefix: string;
  env: WidgetRenderEnv;
}) {
  return (
    <>
      {nodes.map((node, idx) => {
        const key = `${prefix}:${idx}:${node.type}`;
        switch (node.type) {
          case "markdown": {
            const rendered = interpolateMarkdown(node.content, env.ctx);
            if (!rendered.trim()) return null;
            return (
              <View key={key}>
                <Markdown>{rendered}</Markdown>
              </View>
            );
          }
          case "inline-rich":
            return <InlineRichLine key={key} line={node.line} env={env} />;
          case "button-row":
            return <ActionButtonRow key={key} buttons={node.buttons} rowKey={key} env={env} />;
          case "controls":
            return <ControlsBlock key={key} controls={node.controls} env={env} />;
          case "metrics":
            return <MetricsBlock key={key} items={node.items} env={env} />;
          case "section":
            return (
              <SectionBlock
                key={key}
                title={node.title}
                defaultCollapsed={node.collapsed}
                variant={node.variant}
                nodes={node.nodes}
                pathKey={key}
                env={env}
              />
            );
          case "callout":
            return (
              <CalloutBlock
                key={key}
                kind={node.kind}
                title={node.title}
                nodes={node.nodes}
                pathKey={key}
                env={env}
              />
            );
          case "conditional": {
            const matched = node.branches.find(
              (b) => b.condition === null || evaluateTruthy(b.condition, env.ctx),
            );
            if (!matched || matched.nodes.length === 0) return null;
            return <PanelNodeList key={key} nodes={matched.nodes} prefix={key} env={env} />;
          }
          case "output":
            return (
              <OutputBlock
                key={key}
                id={node.id}
                title={node.title}
                view={node.view}
                maxHeight={node.maxHeight}
                from={node.from}
                resourceDomains={node.resourceDomains}
                connectDomains={node.connectDomains}
                env={env}
              />
            );
          case "media":
            return <MediaBlock key={key} node={node} env={env} />;
          case "chat":
            return (
              <EmbeddedAgentChatBlock
                key={key}
                agentExpr={node.agentExpr}
                hostExpr={node.hostExpr}
                title={node.title}
                height={node.height}
                composerControls={node.composerControls}
                placeholder={node.placeholder}
                env={env}
              />
            );
          case "html-frame":
            return (
              <HtmlFrameWidget
                key={key}
                html={node.html}
                src={node.src}
                height={node.height}
                autoHeight={node.autoHeight}
                resourceDomains={node.resourceDomains}
                connectDomains={node.connectDomains}
                env={env}
              />
            );
        }
      })}
    </>
  );
}
