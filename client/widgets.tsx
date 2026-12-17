import type { PluginSurfaceProps } from "@getpaseo/plugin/client";

type PluginTheme = PluginSurfaceProps["theme"];
import {
  copyText,
  HtmlFrame,
  type HtmlFrameHandle,
  Icon,
  Markdown,
  Modal,
  ScrollView,
  TextInput,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Platform, Pressable, Switch, Text, View } from "react-native";
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import type { readPanelAssetRpc, runShellRpc } from "../shared/contracts";
import {
  buildRuntimeEnv,
  evaluateExpr,
  evaluateTruthy,
  formatEvalValue,
  interpolateTemplate,
  resolvePath,
  type RuntimeEvalContext,
} from "../shared/expr";
import type {
  ActionStep,
  ButtonDef,
  ButtonTone,
  ControlDef,
  ControlOption,
  MetricDef,
  OutputViewMode,
  PanelNode,
} from "../shared/panel-parser";
import type { SideDeckTranslate } from "./messages";
import { type OutputChannelState, runtimeStore, type SessionPanelRuntime } from "./runtime-store";

const MONO_FONT = Platform.select({ ios: "Menlo", default: "monospace" });

export interface WidgetRenderEnv {
  theme: PluginTheme;
  compact: boolean;
  bucketKey: string;
  panelDir: string;
  workspaceDir: string;
  ctx: RuntimeEvalContext;
  runtime: SessionPanelRuntime;
  t: SideDeckTranslate;
  onTriggerButton: (btn: ButtonDef, buttonKey: string) => void;
  onRunSteps: (actionKey: string, steps: ActionStep[]) => void;
  onRunNamedAction: (actionId: string) => void;
  onRefreshData: (targetKeys?: string[]) => Promise<void>;
  runShell: (input: RpcInput<typeof runShellRpc>) => Promise<RpcOutput<typeof runShellRpc>>;
  readAsset: (
    input: RpcInput<typeof readPanelAssetRpc>,
  ) => Promise<RpcOutput<typeof readPanelAssetRpc>>;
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

function InlineRichLine({ line, env }: { line: string; env: WidgetRenderEnv }) {
  const { theme, ctx } = env;
  const baseSize = theme.fontSize?.sm ?? 12;

  const segments: Array<
    | { kind: "text"; text: string }
    | { kind: "code"; text: string }
    | { kind: "badge"; label: string; tone?: string }
    | { kind: "progress"; value: number; max: number }
    | { kind: "kv"; label: string; value: string }
  > = [];

  const widgetRegex = /\{\{\s*(badge|progress|kv)\s*:\s*([^{}]+)\}\}|`([^`]+)`/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = widgetRegex.exec(line)) !== null) {
    if (match.index > lastIdx) {
      const rawText = interpolateTemplate(line.slice(lastIdx, match.index), ctx);
      if (rawText) segments.push({ kind: "text", text: rawText });
    }
    if (match[3] !== undefined) {
      segments.push({ kind: "code", text: interpolateTemplate(match[3], ctx) });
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

  if (lastIdx < line.length) {
    const tail = interpolateTemplate(line.slice(lastIdx), ctx);
    if (tail) segments.push({ kind: "text", text: tail });
  }

  return (
    <View
      style={{
        flexDirection: "row",
        flexWrap: "wrap",
        alignItems: "center",
        gap: 6,
      }}
    >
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
        return (
          <Text key={idx} style={{ color: theme.colors.foreground, fontSize: baseSize }}>
            {seg.text}
          </Text>
        );
      })}
    </View>
  );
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
        const isRunning = Boolean(runtime.runningActions[buttonKey]);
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
        const badgeMatch = /^\{\{\s*badge\s*:\s*([^{}]+)\}\}$/.exec(item.value.trim());
        let badgeLabel = "";
        let badgeTone: string | undefined;
        let plainValue = "";

        if (badgeMatch) {
          const [exprPart, tonePart] = badgeMatch[1].split("|").map((s) => s.trim());
          badgeLabel = formatEvalValue(evaluateExpr(exprPart, ctx)) || exprPart;
          badgeTone = tonePart;
        } else {
          plainValue = interpolateTemplate(item.value, ctx).trim();
        }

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
            ) : (
              <Text
                style={{
                  color: theme.colors.foreground,
                  fontSize: smSize + 1,
                  fontWeight: "600",
                }}
                numberOfLines={1}
              >
                {plainValue || "-"}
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

  const load = async () => {
    if (!control.listCommand) return;
    setLoading(true);
    try {
      const cmd = interpolateTemplate(control.listCommand, env.ctx);
      const res = await env.runShell({
        command: cmd,
        cwd: env.ctx.cwd || env.workspaceDir,
        env: buildRuntimeEnv(env.ctx),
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
    // Reload when command template or active workspace/session changes
  }, [control.listCommand, env.ctx.cwd, env.ctx.agent.id]);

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
    if (ctrl.onChange) {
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
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  const { theme, ctx } = env;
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
        onPress={() => setCollapsed((c) => !c)}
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

  const splitter = lines[0].includes("\t")
    ? /\t+/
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

function OutputBlock({
  id,
  title,
  view,
  maxHeight,
  from,
  env,
}: {
  id: string;
  title?: string;
  view: OutputViewMode;
  maxHeight?: number;
  from?: string;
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
            <ActivityIndicator size="small" color={theme.colors.accent} />
          ) : (
            <Icon name={from ? "Activity" : "Terminal"} size={13} color={theme.colors.foregroundMuted} />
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
        ) : view === "html" && typeof HtmlFrame === "function" ? (
          <HtmlFrame html={text} autoHeight={{ min: 80, max: maxHeight ?? 480 }} />
        ) : view === "table" && tableData ? (
          <ScrollView horizontal style={{ maxHeight: maxHeight ?? 260 }}>
            <View style={{ gap: 4 }}>
              <View
                style={{
                  flexDirection: "row",
                  gap: 10,
                  borderBottomWidth: 1,
                  borderBottomColor: theme.colors.border,
                  paddingBottom: 4,
                }}
              >
                {tableData.headers.map((h, i) => (
                  <Text
                    key={i}
                    style={{
                      color: theme.colors.foregroundMuted,
                      fontSize: 11,
                      fontWeight: "600",
                      minWidth: 72,
                    }}
                  >
                    {h}
                  </Text>
                ))}
              </View>
              {tableData.rows.slice(0, 60).map((row, rIdx) => (
                <View key={rIdx} style={{ flexDirection: "row", gap: 10 }}>
                  {tableData.headers.map((_, cIdx) => (
                    <Text
                      key={cIdx}
                      style={{
                        color: theme.colors.foreground,
                        fontSize: 11,
                        minWidth: 72,
                      }}
                    >
                      {row[cIdx] ?? ""}
                    </Text>
                  ))}
                </View>
              ))}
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

function HtmlFrameWidget({
  html,
  src,
  height,
  autoHeight,
  env,
}: {
  html?: string;
  src?: string;
  height?: number;
  autoHeight: boolean;
  env: WidgetRenderEnv;
}) {
  const frameRef = useRef<HtmlFrameHandle>(null);
  const [loadedHtml, setLoadedHtml] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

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

  const postRuntimeSnapshot = () => {
    frameRef.current?.postMessage({
      type: "sidedeck:state",
      agent: env.ctx.agent,
      workspace: env.ctx.workspace,
      activeFile: env.ctx.activeFile,
      state: env.ctx.state,
      data: env.ctx.data,
    });
  };

  useEffect(() => {
    postRuntimeSnapshot();
  }, [
    env.ctx.agent.id,
    env.ctx.agent.status,
    env.ctx.agent.model,
    env.ctx.activeFile,
    env.runtime.state,
    env.runtime.data,
  ]);

  if (typeof HtmlFrame !== "function") {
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
        height={height}
        autoHeight={autoHeight ? { min: 80, max: height ?? 640 } : false}
        onLoad={postRuntimeSnapshot}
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
            const rendered = interpolateTemplate(node.content, env.ctx);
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
                env={env}
              />
            );
        }
      })}
    </>
  );
}
