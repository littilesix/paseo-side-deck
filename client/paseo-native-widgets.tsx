import {
  type PluginClientContext,
  type PluginComposer,
  type PluginPaseoApi,
  type PluginSurfaceProps,
  type PluginWorkspaceLayout,
  useComposers,
} from "@getpaseo/plugin/client";
import {
  AgentChat,
  Icon,
  Modal,
  ProviderIcon,
  TextInput,
  useToast,
} from "@getpaseo/plugin/client/ui";
import type { AgentModelDefinition, ProviderSnapshotEntry } from "@getpaseo/protocol/agent-types";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Platform, Pressable, Text, View } from "react-native";
import { interpolateTemplate, type RuntimeEvalContext } from "../shared/expr";
import type {
  ActionStep,
  ComposerControlConfig,
  ControlDef,
  ModelControlConfig,
} from "../shared/panel-parser";
import type { SideDeckTranslate } from "./messages";
import {
  findProviderAndModel,
  formatContextWindow,
  formatProviderModelId,
  parseProviderModelSelection,
  partitionProviderModels,
  type PaseoAgentProfileSummary,
  pickDefaultProviderModel,
  usePaseoProviderCatalog,
} from "./provider-catalog";
import { runtimeStore } from "./runtime-store";

type PluginTheme = PluginSurfaceProps["theme"];

const HAS_PROVIDER_ICON = Boolean(
  ProviderIcon && (typeof ProviderIcon === "function" || typeof ProviderIcon === "object"),
);
const HAS_AGENT_CHAT = Boolean(
  AgentChat && (typeof AgentChat === "function" || typeof AgentChat === "object"),
);

export interface ActiveSessionInfo {
  id: string;
  title: string | null;
  status: string;
  provider: string;
  model: string | null;
  currentModeId: string | null;
  thinkingOptionId: string | null;
  cwd: string;
}

export interface PaseoNativeEnv {
  theme: PluginTheme;
  compact: boolean;
  bucketKey: string;
  workspaceId: string;
  workspaceDir: string;
  ctx: RuntimeEvalContext;
  paseo: PluginPaseoApi;
  workspaceLayout: PluginWorkspaceLayout;
  activeAgent: ActiveSessionInfo | null;
  getComposers: PluginClientContext["composers"];
  t: SideDeckTranslate;
  onRunSteps: (actionKey: string, steps: ActionStep[]) => void;
  onRunNamedAction: (actionId: string) => void;
}

function SafeProviderIcon({
  provider,
  size = 14,
  color,
}: {
  provider?: string | null;
  size?: number;
  color: string;
}) {
  if (provider && HAS_PROVIDER_ICON) {
    return <ProviderIcon provider={provider} size={size} color={color} />;
  }
  return <Icon name="Cpu" size={size} color={color} />;
}

function getActiveComposer(
  getComposers: PluginClientContext["composers"],
  activeAgentId: string | null,
): PluginComposer | null {
  try {
    const list = getComposers(
      activeAgentId ? { agentId: activeAgentId } : { focused: true as const },
    );
    return list[0] ?? null;
  } catch {
    return null;
  }
}

export interface ModelSelectorControlProps {
  controlKey: string;
  label?: string;
  placeholder?: string;
  config: ModelControlConfig;
  value: string;
  thinkingValue?: string;
  modeValue?: string;
  compactPill?: boolean;
  onSelectChange?: (next: {
    providerModel: string;
    provider: string;
    model: string;
    thinking?: string;
    mode?: string;
  }) => void;
  env: PaseoNativeEnv;
}

export function ModelSelectorControl({
  controlKey,
  label,
  placeholder,
  config,
  value,
  thinkingValue,
  modeValue,
  compactPill = false,
  onSelectChange,
  env,
}: ModelSelectorControlProps) {
  const { theme, bucketKey, paseo, workspaceDir, activeAgent, getComposers, t } = env;
  const toast = useToast();

  const effectiveCwd = activeAgent?.cwd || workspaceDir;
  const catalog = usePaseoProviderCatalog(paseo, effectiveCwd, true);

  const [pickerOpen, setPickerOpen] = useState(false);
  const [thinkingPickerOpen, setThinkingPickerOpen] = useState(false);
  const [modePickerOpen, setModePickerOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [expandedProviders, setExpandedProviders] = useState<Record<string, boolean>>({});
  const [applying, setApplying] = useState(false);

  const bindSession = config.bindSession;

  // Resolve current selection (either live active session or standalone panel state)
  const resolved = useMemo(() => {
    if (bindSession) {
      return {
        provider: activeAgent?.provider ?? "",
        model: activeAgent?.model ?? "",
        thinking: activeAgent?.thinkingOptionId ?? "",
        mode: activeAgent?.currentModeId ?? "",
      };
    }
    const parsed = parseProviderModelSelection(
      value,
      catalog.entries,
      activeAgent?.provider ?? null,
    );
    return {
      provider: parsed.provider,
      model: parsed.model,
      thinking: thinkingValue ?? "",
      mode: modeValue ?? "",
    };
  }, [
    activeAgent?.currentModeId,
    activeAgent?.model,
    activeAgent?.provider,
    activeAgent?.thinkingOptionId,
    bindSession,
    catalog.entries,
    modeValue,
    thinkingValue,
    value,
  ]);

  const { entry: currentEntry, model: currentModelDef, modes: currentModes } = useMemo(
    () => findProviderAndModel(catalog.entries, resolved.provider, resolved.model),
    [catalog.entries, resolved.model, resolved.provider],
  );

  const currentThinkingOptions = currentModelDef?.thinkingOptions ?? [];
  const effectiveThinkingId =
    resolved.thinking ||
    currentModelDef?.defaultThinkingOptionId ||
    currentThinkingOptions.find((o) => o.isDefault)?.id ||
    "";
  const currentThinkingLabel =
    currentThinkingOptions.find((o) => o.id === effectiveThinkingId)?.label ||
    effectiveThinkingId;

  const effectiveModeId = resolved.mode || currentEntry?.defaultModeId || "";
  const currentModeLabel =
    currentModes.find((m) => m.id === effectiveModeId)?.label || effectiveModeId;

  const displayModelLabel =
    currentModelDef?.label ||
    resolved.model ||
    placeholder ||
    t("modelPickerPlaceholder");
  const displayProviderLabel = currentEntry?.label || resolved.provider;

  // Filter providers for picker modal
  const filteredEntries = useMemo(() => {
    const allowSet =
      config.providers && config.providers.length > 0
        ? new Set(config.providers.map((p) => p.toLowerCase()))
        : null;

    return catalog.entries.filter((e) => {
      if (!e.enabled) return false;
      if (e.status !== "ready" && (!e.models || e.models.length === 0)) return false;
      if (allowSet && !allowSet.has(e.provider.toLowerCase())) return false;
      if (bindSession && activeAgent?.provider && e.provider !== activeAgent.provider) {
        return false;
      }
      return true;
    });
  }, [activeAgent?.provider, bindSession, catalog.entries, config.providers]);

  const filteredProfiles = useMemo(() => {
    if (!config.showProfiles || catalog.profiles.length === 0) return [];
    const allowSet =
      config.providers && config.providers.length > 0
        ? new Set(config.providers.map((p) => p.toLowerCase()))
        : null;
    const q = search.trim().toLowerCase();

    return catalog.profiles.filter((prof) => {
      if (allowSet && !allowSet.has(prof.provider.toLowerCase())) return false;
      if (bindSession && activeAgent?.provider && prof.provider !== activeAgent.provider) {
        return false;
      }
      if (!q) return true;
      return (
        prof.name.toLowerCase().includes(q) ||
        prof.provider.toLowerCase().includes(q) ||
        (prof.model ?? "").toLowerCase().includes(q)
      );
    });
  }, [activeAgent?.provider, bindSession, catalog.profiles, config.providers, config.showProfiles, search]);

  const commitSelection = useCallback(
    async (next: {
      provider: string;
      model: string;
      thinking?: string;
      mode?: string;
    }) => {
      const canonical = formatProviderModelId(next.provider, next.model);
      if (bindSession) {
        const composer = getActiveComposer(getComposers, activeAgent?.id ?? null);
        if (!composer) {
          toast.error(t("noActiveSession"));
          return;
        }
        setApplying(true);
        try {
          if (
            composer.context !== "agent" &&
            next.provider &&
            next.provider !== composer.agent.provider
          ) {
            await composer.setProvider(next.provider);
          }
          if (next.model && next.model !== activeAgent?.model) {
            await composer.setModel(next.model);
          }
          if (next.thinking && next.thinking !== activeAgent?.thinkingOptionId) {
            await composer.setThinking(next.thinking);
          }
          if (next.mode && next.mode !== activeAgent?.currentModeId) {
            await composer.setMode(next.mode);
          }
          toast.show(t("modelUpdated", { model: next.model || canonical }), {
            variant: "success",
          });
        } catch (err) {
          toast.error(
            t("actionFailed", {
              message: err instanceof Error ? err.message : String(err),
            }),
          );
          return;
        } finally {
          setApplying(false);
        }
      }

      const patch: Record<string, string | number | boolean> = {
        [controlKey]: canonical,
        [`${controlKey}_provider`]: next.provider,
        [`${controlKey}_model`]: next.model,
      };
      if (next.thinking !== undefined) {
        patch[`${controlKey}_thinking`] = next.thinking;
      }
      if (next.mode !== undefined) {
        patch[`${controlKey}_mode`] = next.mode;
      }
      runtimeStore.patchState(bucketKey, patch);
      onSelectChange?.({
        providerModel: canonical,
        provider: next.provider,
        model: next.model,
        thinking: next.thinking,
        mode: next.mode,
      });
    },
    [
      activeAgent?.currentModeId,
      activeAgent?.id,
      activeAgent?.model,
      activeAgent?.thinkingOptionId,
      bindSession,
      bucketKey,
      controlKey,
      getComposers,
      onSelectChange,
      t,
      toast,
    ],
  );

  const handlePickModel = async (entry: ProviderSnapshotEntry, modelDef: AgentModelDefinition) => {
    const nextThinking =
      modelDef.thinkingOptions?.some((o) => o.id === effectiveThinkingId)
        ? effectiveThinkingId
        : (modelDef.defaultThinkingOptionId ??
            modelDef.thinkingOptions?.find((o) => o.isDefault)?.id ??
            "");
    const nextMode =
      entry.modes?.some((m) => m.id === effectiveModeId)
        ? effectiveModeId
        : (entry.defaultModeId ?? "");

    setPickerOpen(false);
    await commitSelection({
      provider: entry.provider,
      model: modelDef.id,
      thinking: config.showThinking ? nextThinking : undefined,
      mode: config.showMode ? nextMode : undefined,
    });
  };

  const handlePickProfile = async (prof: PaseoAgentProfileSummary) => {
    const entry = catalog.entries.find((e) => e.provider === prof.provider);
    const modelId =
      prof.model ||
      entry?.models?.find((m) => m.isDefault)?.id ||
      entry?.models?.[0]?.id ||
      "";
    setPickerOpen(false);
    await commitSelection({
      provider: prof.provider,
      model: modelId,
      thinking: prof.thinkingOptionId,
      mode: prof.modeId,
    });
  };

  const handlePickThinking = async (thinkingId: string) => {
    setThinkingPickerOpen(false);
    if (bindSession) {
      const composer = getActiveComposer(getComposers, activeAgent?.id ?? null);
      if (!composer) {
        toast.error(t("noActiveSession"));
        return;
      }
      setApplying(true);
      try {
        await composer.setThinking(thinkingId);
      } catch (err) {
        toast.error(
          t("actionFailed", { message: err instanceof Error ? err.message : String(err) }),
        );
        return;
      } finally {
        setApplying(false);
      }
    }
    runtimeStore.setStateValue(bucketKey, `${controlKey}_thinking`, thinkingId);
    onSelectChange?.({
      providerModel: formatProviderModelId(resolved.provider, resolved.model),
      provider: resolved.provider,
      model: resolved.model,
      thinking: thinkingId,
      mode: effectiveModeId || undefined,
    });
  };

  const handlePickMode = async (modeId: string) => {
    setModePickerOpen(false);
    if (bindSession) {
      const composer = getActiveComposer(getComposers, activeAgent?.id ?? null);
      if (!composer) {
        toast.error(t("noActiveSession"));
        return;
      }
      setApplying(true);
      try {
        await composer.setMode(modeId);
      } catch (err) {
        toast.error(
          t("actionFailed", { message: err instanceof Error ? err.message : String(err) }),
        );
        return;
      } finally {
        setApplying(false);
      }
    }
    runtimeStore.setStateValue(bucketKey, `${controlKey}_mode`, modeId);
    onSelectChange?.({
      providerModel: formatProviderModelId(resolved.provider, resolved.model),
      provider: resolved.provider,
      model: resolved.model,
      thinking: effectiveThinkingId || undefined,
      mode: modeId,
    });
  };

  const smSize = theme.fontSize?.sm ?? 12;
  const searchLower = search.trim().toLowerCase();

  return (
    <View style={{ gap: compactPill ? 0 : 4 }}>
      {!compactPill && label ? (
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{label}</Text>
          {bindSession ? (
            <Text style={{ color: theme.colors.accent, fontSize: 10, fontWeight: "600" }}>
              {t("modelBoundSessionBadge")}
            </Text>
          ) : null}
        </View>
      ) : null}

      {/* Paseo-native pill trigger row: [ProviderIcon + Model v] [Thinking v] [Mode v] */}
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label || t("modelPickerTitle")}
          disabled={applying}
          onPress={() => {
            setSearch("");
            setPickerOpen(true);
          }}
          style={({ pressed }) => ({
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            paddingHorizontal: compactPill ? 8 : 10,
            paddingVertical: compactPill ? 5 : 7,
            borderRadius: compactPill ? 999 : 8,
            backgroundColor: compactPill ? theme.colors.surface1 : theme.colors.surface0,
            borderWidth: 1,
            borderColor: theme.colors.border,
            opacity: pressed || applying ? 0.72 : 1,
            maxWidth: compactPill ? 210 : "100%",
            flexGrow: compactPill ? 0 : 1,
          })}
        >
          {applying || (catalog.loading && !resolved.model) ? (
            <ActivityIndicator size="small" color={theme.colors.accent} />
          ) : (
            <SafeProviderIcon
              provider={resolved.provider}
              size={compactPill ? 13 : 15}
              color={theme.colors.foreground}
            />
          )}
          <Text
            style={{
              color: resolved.model ? theme.colors.foreground : theme.colors.foregroundMuted,
              fontSize: compactPill ? 11 : smSize,
              fontWeight: "600",
              flexShrink: 1,
            }}
            numberOfLines={1}
          >
            {displayModelLabel}
          </Text>
          {!compactPill && displayProviderLabel && resolved.model ? (
            <View
              style={{
                paddingHorizontal: 5,
                paddingVertical: 1,
                borderRadius: 4,
                backgroundColor: theme.colors.surface2,
              }}
            >
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>
                {displayProviderLabel}
              </Text>
            </View>
          ) : null}
          <Icon name="ChevronDown" size={12} color={theme.colors.foregroundMuted} />
        </Pressable>

        {/* Paseo-native Thinking / Effort selector pill */}
        {config.showThinking && currentThinkingOptions.length > 0 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("modelThinkingLabel")}
            disabled={applying}
            onPress={() => setThinkingPickerOpen(true)}
            style={({ pressed }) => ({
              flexDirection: "row",
              alignItems: "center",
              gap: 4,
              paddingHorizontal: 8,
              paddingVertical: compactPill ? 5 : 7,
              borderRadius: compactPill ? 999 : 8,
              backgroundColor: compactPill ? theme.colors.surface1 : theme.colors.surface0,
              borderWidth: 1,
              borderColor: theme.colors.border,
              opacity: pressed ? 0.72 : 1,
            })}
          >
            <Icon name="Brain" size={12} color={theme.colors.accent} />
            <Text
              style={{
                color: theme.colors.foreground,
                fontSize: compactPill ? 11 : smSize,
                fontWeight: "500",
              }}
              numberOfLines={1}
            >
              {currentThinkingLabel || t("modelThinkingDefault")}
            </Text>
            <Icon name="ChevronDown" size={11} color={theme.colors.foregroundMuted} />
          </Pressable>
        ) : null}

        {/* Paseo-native Mode selector pill */}
        {config.showMode && currentModes.length > 0 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("modelModeLabel")}
            disabled={applying}
            onPress={() => setModePickerOpen(true)}
            style={({ pressed }) => ({
              flexDirection: "row",
              alignItems: "center",
              gap: 4,
              paddingHorizontal: 8,
              paddingVertical: compactPill ? 5 : 7,
              borderRadius: compactPill ? 999 : 8,
              backgroundColor: compactPill ? theme.colors.surface1 : theme.colors.surface0,
              borderWidth: 1,
              borderColor: theme.colors.border,
              opacity: pressed ? 0.72 : 1,
            })}
          >
            <Icon name="Shield" size={12} color={theme.colors.foregroundMuted} />
            <Text
              style={{
                color: theme.colors.foreground,
                fontSize: compactPill ? 11 : smSize,
                fontWeight: "500",
              }}
              numberOfLines={1}
            >
              {currentModeLabel || currentModes[0].label}
            </Text>
            <Icon name="ChevronDown" size={11} color={theme.colors.foregroundMuted} />
          </Pressable>
        ) : null}
      </View>

      {/* Main Model Picker Modal (Paseo-native layout: search + profiles + provider groups + folding) */}
      <Modal
        title={label || t("modelPickerTitle")}
        icon={<Icon name="Sparkles" size={16} color={theme.colors.accent} />}
        open={pickerOpen}
        onOpenChange={setPickerOpen}
      >
        <Modal.Content contentContainerStyle={{ padding: 14, gap: 12 }}>
          {/* Search + Refresh bar */}
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <View
              style={{
                flex: 1,
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                paddingHorizontal: 9,
                paddingVertical: 6,
                borderRadius: 8,
                backgroundColor: theme.colors.surface0,
                borderWidth: 1,
                borderColor: theme.colors.border,
              }}
            >
              <Icon name="Search" size={13} color={theme.colors.foregroundMuted} />
              <TextInput
                value={search}
                onChangeText={setSearch}
                placeholder={t("modelSearchPlaceholder")}
                placeholderTextColor={theme.colors.foregroundMuted}
                style={{
                  flex: 1,
                  color: theme.colors.foreground,
                  fontSize: smSize,
                  paddingVertical: 0,
                }}
              />
              {search ? (
                <Pressable accessibilityRole="button" onPress={() => setSearch("")}>
                  <Icon name="X" size={13} color={theme.colors.foregroundMuted} />
                </Pressable>
              ) : null}
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("refresh")}
              disabled={catalog.refreshing}
              onPress={() => void catalog.refresh()}
              style={{
                padding: 8,
                borderRadius: 8,
                backgroundColor: theme.colors.surface1,
                borderWidth: 1,
                borderColor: theme.colors.border,
              }}
            >
              {catalog.refreshing ? (
                <ActivityIndicator size="small" color={theme.colors.accent} />
              ) : (
                <Icon name="RefreshCw" size={13} color={theme.colors.foregroundMuted} />
              )}
            </Pressable>
          </View>

          {bindSession && activeAgent?.provider ? (
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
              {t("modelSessionProviderLock", { provider: displayProviderLabel || activeAgent.provider })}
            </Text>
          ) : null}

          {catalog.error ? (
            <Text style={{ color: theme.colors.statusDanger, fontSize: 12 }}>
              {catalog.error}
            </Text>
          ) : null}

          {catalog.loading && filteredEntries.length === 0 ? (
            <View style={{ paddingVertical: 20, alignItems: "center", gap: 8 }}>
              <ActivityIndicator color={theme.colors.accent} />
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: smSize }}>
                {t("modelLoadingCatalog")}
              </Text>
            </View>
          ) : (
            <View style={{ gap: 12 }}>
              {/* Paseo Agent Profiles */}
              {filteredProfiles.length > 0 ? (
                <View style={{ gap: 6 }}>
                  <Text
                    style={{
                      color: theme.colors.foregroundMuted,
                      fontSize: 11,
                      fontWeight: "600",
                    }}
                  >
                    {t("modelProfilesSection")}
                  </Text>
                  <View style={{ gap: 4 }}>
                    {filteredProfiles.map((prof) => {
                      const active =
                        prof.provider === resolved.provider &&
                        (!prof.model || prof.model === resolved.model);
                      return (
                        <Pressable
                          key={prof.id}
                          accessibilityRole="button"
                          onPress={() => void handlePickProfile(prof)}
                          style={{
                            flexDirection: "row",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 8,
                            paddingHorizontal: 10,
                            paddingVertical: 8,
                            borderRadius: 8,
                            backgroundColor: active
                              ? `${theme.colors.accent}18`
                              : theme.colors.surface1,
                            borderWidth: 1,
                            borderColor: active
                              ? `${theme.colors.accent}66`
                              : theme.colors.border,
                          }}
                        >
                          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
                            <SafeProviderIcon
                              provider={prof.provider}
                              size={15}
                              color={active ? theme.colors.accent : theme.colors.foreground}
                            />
                            <View style={{ flex: 1 }}>
                              <Text
                                style={{
                                  color: theme.colors.foreground,
                                  fontSize: smSize,
                                  fontWeight: "600",
                                }}
                                numberOfLines={1}
                              >
                                {prof.name}
                              </Text>
                              <Text
                                style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}
                                numberOfLines={1}
                              >
                                {formatProviderModelId(prof.provider, prof.model ?? "")}
                                {prof.thinkingOptionId ? ` · ${prof.thinkingOptionId}` : ""}
                              </Text>
                            </View>
                          </View>
                          {active ? (
                            <Icon name="Check" size={14} color={theme.colors.accent} />
                          ) : null}
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              ) : null}

              {/* Provider-grouped models */}
              {filteredEntries.length === 0 ? (
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: smSize }}>
                  {t("modelNoProviders")}
                </Text>
              ) : (
                filteredEntries.map((entry) => {
                  const { primary, more } = partitionProviderModels(entry);
                  const matchesQuery = (m: AgentModelDefinition) => {
                    if (!searchLower) return true;
                    return (
                      m.label.toLowerCase().includes(searchLower) ||
                      m.id.toLowerCase().includes(searchLower) ||
                      (m.description ?? "").toLowerCase().includes(searchLower) ||
                      entry.provider.toLowerCase().includes(searchLower) ||
                      (entry.label ?? "").toLowerCase().includes(searchLower)
                    );
                  };

                  const matchedPrimary = primary.filter(matchesQuery);
                  const matchedMore = more.filter(matchesQuery);
                  const isExpanded = Boolean(expandedProviders[entry.provider]) || Boolean(searchLower);
                  const visibleModels = isExpanded
                    ? [...matchedPrimary, ...matchedMore]
                    : matchedPrimary;

                  if (visibleModels.length === 0 && matchedMore.length === 0) {
                    return null;
                  }

                  return (
                    <View key={entry.provider} style={{ gap: 5 }}>
                      <View
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          justifyContent: "space-between",
                          paddingHorizontal: 2,
                        }}
                      >
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                          <SafeProviderIcon
                            provider={entry.provider}
                            size={14}
                            color={theme.colors.foregroundMuted}
                          />
                          <Text
                            style={{
                              color: theme.colors.foregroundMuted,
                              fontSize: 11,
                              fontWeight: "600",
                            }}
                          >
                            {entry.label || entry.provider}
                          </Text>
                        </View>
                        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>
                          {matchedPrimary.length + matchedMore.length}
                        </Text>
                      </View>

                      <View style={{ gap: 3 }}>
                        {visibleModels.map((m) => {
                          const selected =
                            entry.provider === resolved.provider && m.id === resolved.model;
                          const ctxLabel = formatContextWindow(m.contextWindowMaxTokens);
                          return (
                            <Pressable
                              key={`${entry.provider}:${m.id}`}
                              accessibilityRole="button"
                              onPress={() => void handlePickModel(entry, m)}
                              style={({ pressed }) => ({
                                flexDirection: "row",
                                alignItems: "center",
                                justifyContent: "space-between",
                                gap: 8,
                                paddingHorizontal: 10,
                                paddingVertical: 8,
                                borderRadius: 7,
                                backgroundColor: selected
                                  ? `${theme.colors.accent}1c`
                                  : pressed
                                    ? theme.colors.surface2
                                    : theme.colors.surface1,
                                borderWidth: 1,
                                borderColor: selected
                                  ? `${theme.colors.accent}66`
                                  : "transparent",
                              })}
                            >
                              <View style={{ flex: 1, gap: 1 }}>
                                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                                  <Text
                                    style={{
                                      color: selected
                                        ? theme.colors.accent
                                        : theme.colors.foreground,
                                      fontSize: smSize,
                                      fontWeight: selected ? "600" : "500",
                                      flexShrink: 1,
                                    }}
                                    numberOfLines={1}
                                  >
                                    {m.label || m.id}
                                  </Text>
                                  {ctxLabel ? (
                                    <View
                                      style={{
                                        paddingHorizontal: 5,
                                        paddingVertical: 1,
                                        borderRadius: 4,
                                        backgroundColor: theme.colors.surface2,
                                      }}
                                    >
                                      <Text
                                        style={{
                                          color: theme.colors.foregroundMuted,
                                          fontSize: 9,
                                        }}
                                      >
                                        {ctxLabel}
                                      </Text>
                                    </View>
                                  ) : null}
                                  {m.legacy ? (
                                    <Text
                                      style={{
                                        color: theme.colors.foregroundMuted,
                                        fontSize: 9,
                                      }}
                                    >
                                      legacy
                                    </Text>
                                  ) : null}
                                </View>
                                {m.id !== m.label ? (
                                  <Text
                                    style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}
                                    numberOfLines={1}
                                  >
                                    {m.id}
                                  </Text>
                                ) : m.description ? (
                                  <Text
                                    style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}
                                    numberOfLines={1}
                                  >
                                    {m.description}
                                  </Text>
                                ) : null}
                              </View>
                              {selected ? (
                                <Icon name="Check" size={14} color={theme.colors.accent} />
                              ) : null}
                            </Pressable>
                          );
                        })}

                        {!isExpanded && matchedMore.length > 0 ? (
                          <Pressable
                            accessibilityRole="button"
                            onPress={() =>
                              setExpandedProviders((prev) => ({
                                ...prev,
                                [entry.provider]: true,
                              }))
                            }
                            style={{
                              paddingHorizontal: 10,
                              paddingVertical: 6,
                              borderRadius: 6,
                              alignItems: "center",
                            }}
                          >
                            <Text style={{ color: theme.colors.accent, fontSize: 11 }}>
                              {t("modelShowMore", { count: matchedMore.length })}
                            </Text>
                          </Pressable>
                        ) : null}
                      </View>
                    </View>
                  );
                })
              )}
            </View>
          )}
        </Modal.Content>
      </Modal>

      {/* Thinking / Effort Modal */}
      <Modal
        title={t("modelThinkingLabel")}
        icon={<Icon name="Brain" size={16} color={theme.colors.accent} />}
        open={thinkingPickerOpen}
        onOpenChange={setThinkingPickerOpen}
      >
        <Modal.Content contentContainerStyle={{ padding: 14, gap: 6 }}>
          {currentThinkingOptions.map((opt) => {
            const active = opt.id === effectiveThinkingId;
            return (
              <Pressable
                key={opt.id}
                accessibilityRole="button"
                onPress={() => void handlePickThinking(opt.id)}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  paddingHorizontal: 11,
                  paddingVertical: 9,
                  borderRadius: 8,
                  backgroundColor: active ? `${theme.colors.accent}1c` : theme.colors.surface1,
                  borderWidth: 1,
                  borderColor: active ? `${theme.colors.accent}66` : theme.colors.border,
                }}
              >
                <View style={{ flex: 1 }}>
                  <Text
                    style={{
                      color: active ? theme.colors.accent : theme.colors.foreground,
                      fontSize: smSize,
                      fontWeight: active ? "600" : "500",
                    }}
                  >
                    {opt.label}
                  </Text>
                  {opt.description ? (
                    <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
                      {opt.description}
                    </Text>
                  ) : null}
                </View>
                {active ? <Icon name="Check" size={14} color={theme.colors.accent} /> : null}
              </Pressable>
            );
          })}
        </Modal.Content>
      </Modal>

      {/* Mode Modal */}
      <Modal
        title={t("modelModeLabel")}
        icon={<Icon name="Shield" size={16} color={theme.colors.accent} />}
        open={modePickerOpen}
        onOpenChange={setModePickerOpen}
      >
        <Modal.Content contentContainerStyle={{ padding: 14, gap: 6 }}>
          {currentModes.map((mode) => {
            const active = mode.id === effectiveModeId;
            return (
              <Pressable
                key={mode.id}
                accessibilityRole="button"
                onPress={() => void handlePickMode(mode.id)}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  paddingHorizontal: 11,
                  paddingVertical: 9,
                  borderRadius: 8,
                  backgroundColor: active ? `${theme.colors.accent}1c` : theme.colors.surface1,
                  borderWidth: 1,
                  borderColor: active ? `${theme.colors.accent}66` : theme.colors.border,
                }}
              >
                <View style={{ flex: 1 }}>
                  <Text
                    style={{
                      color: active ? theme.colors.accent : theme.colors.foreground,
                      fontSize: smSize,
                      fontWeight: active ? "600" : "500",
                    }}
                  >
                    {mode.label}
                  </Text>
                  {mode.description ? (
                    <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
                      {mode.description}
                    </Text>
                  ) : null}
                </View>
                {active ? <Icon name="Check" size={14} color={theme.colors.accent} /> : null}
              </Pressable>
            );
          })}
        </Modal.Content>
      </Modal>
    </View>
  );
}

/**
 * Isolated subscriber only mounted when a composer control uses `target=sync`,
 * keeping zero keystroke re-render overhead on normal panels.
 */
function MainComposerSyncBridge({
  activeAgentId,
  onRemotePrompt,
}: {
  activeAgentId: string | null;
  onRemotePrompt: (prompt: string) => void;
}) {
  const selector = useMemo(
    () => (activeAgentId ? { agentId: activeAgentId } : { focused: true as const }),
    [activeAgentId],
  );
  const composers = useComposers(selector);
  const prompt = composers[0]?.prompt ?? "";

  useEffect(() => {
    onRemotePrompt(prompt);
  }, [onRemotePrompt, prompt]);

  return null;
}

export interface NativeComposerWidgetProps {
  control: ControlDef;
  config: ComposerControlConfig;
  value: string;
  env: PaseoNativeEnv;
}

export function NativeComposerWidget({
  control,
  config,
  value,
  env,
}: NativeComposerWidgetProps) {
  const {
    theme,
    compact,
    bucketKey,
    workspaceId,
    workspaceDir,
    ctx,
    paseo,
    workspaceLayout,
    activeAgent,
    getComposers,
    t,
    onRunSteps,
    onRunNamedAction,
  } = env;
  const toast = useToast();

  const [focused, setFocused] = useState(false);
  const [sending, setSending] = useState(false);
  const [activeBehavior, setActiveBehavior] = useState<"queue" | "interrupt" | "default">(
    config.behavior,
  );
  const [syncedPrompt, setSyncedPrompt] = useState(value);
  const lastPushedRef = useRef<string | null>(null);

  const isSync = config.target === "sync";
  const isNewSession = config.target === "new";
  const isSession = config.target === "session";
  const isAction = config.target === "action";

  // Linked model key for standalone/new composer toolbar
  const linkedModelKey = config.modelKey || `${control.key}_model_ref`;
  const linkedModelVal = String(ctx.state[linkedModelKey] ?? "");
  const linkedThinkingVal = String(ctx.state[`${linkedModelKey}_thinking`] ?? "");
  const linkedModeVal = String(ctx.state[`${linkedModelKey}_mode`] ?? "");

  // Only read catalog inside composer if `target === "new"` needs a default fallback when none selected
  const newSessionCatalog = usePaseoProviderCatalog(
    paseo,
    activeAgent?.cwd || workspaceDir,
    isNewSession && !linkedModelVal,
  );

  // When target=sync, pull updates from the active main composer
  const handleRemotePrompt = useCallback(
    (remote: string) => {
      if (lastPushedRef.current === remote) {
        lastPushedRef.current = null;
        return;
      }
      setSyncedPrompt(remote);
      if (ctx.state[control.key] !== remote) {
        runtimeStore.setStateValue(bucketKey, control.key, remote);
      }
    },
    [bucketKey, control.key, ctx.state],
  );

  const displayText = isSync ? syncedPrompt : value;

  const handleChangeText = useCallback(
    (txt: string) => {
      if (isSync) {
        setSyncedPrompt(txt);
        const composer = getActiveComposer(getComposers, activeAgent?.id ?? null);
        if (composer) {
          lastPushedRef.current = txt;
          composer.setPrompt(txt);
        }
      }
      runtimeStore.setStateValue(bucketKey, control.key, txt);
    },
    [activeAgent?.id, bucketKey, control.key, getComposers, isSync],
  );

  const handleSubmit = useCallback(async () => {
    const trimmed = displayText.trim();
    if (!trimmed) {
      if (!isAction) {
        toast.error(t("emptySendText"));
        return;
      }
    }

    if (isAction) {
      runtimeStore.setStateValue(bucketKey, control.key, displayText);
      if (control.onChangeActionRef) {
        onRunNamedAction(control.onChangeActionRef);
      } else if (control.onChange) {
        onRunSteps(`composer:${control.key}`, [control.onChange]);
      }
      if (config.clearOnSubmit) {
        runtimeStore.setStateValue(bucketKey, control.key, "");
      }
      return;
    }

    if (isNewSession) {
      setSending(true);
      try {
        let providerModel = linkedModelVal.trim();
        let thinkingId = linkedThinkingVal.trim() || undefined;
        let modeId = linkedModeVal.trim() || undefined;

        if (!providerModel) {
          if (activeAgent?.provider && activeAgent?.model) {
            providerModel = formatProviderModelId(activeAgent.provider, activeAgent.model);
            thinkingId = thinkingId ?? activeAgent.thinkingOptionId ?? undefined;
            modeId = modeId ?? activeAgent.currentModeId ?? undefined;
          } else {
            const fallback = pickDefaultProviderModel(
              newSessionCatalog.entries,
              config.providers,
            );
            if (!fallback) {
              toast.error(t("modelNoProviders"));
              return;
            }
            providerModel = formatProviderModelId(fallback.provider, fallback.model);
            thinkingId = thinkingId ?? fallback.thinking;
            modeId = modeId ?? fallback.mode;
          }
        }

        const created = await paseo.workspaces.ref(workspaceId).agents.create({
          config: {
            provider: providerModel,
            ...(thinkingId ? { thinkingOptionId: thinkingId } : {}),
            ...(modeId ? { modeId } : {}),
          },
          prompt: trimmed,
        });
        workspaceLayout.open({
          panelId: "paseo/agent",
          params: { agentId: created.id },
        });
        if (config.clearOnSubmit) {
          runtimeStore.setStateValue(bucketKey, control.key, "");
        }
        if (compact) {
          workspaceLayout.explorer.hide();
        }
        toast.show(t("newSessionCreated"), { variant: "success" });
      } catch (err) {
        toast.error(
          t("actionFailed", { message: err instanceof Error ? err.message : String(err) }),
        );
      } finally {
        setSending(false);
      }
      return;
    }

    // `session` or `sync`: send directly to the currently focused Paseo session
    if (!activeAgent?.id) {
      toast.error(t("noActiveSessionToSend"));
      return;
    }
    setSending(true);
    try {
      const ref = paseo.agents.ref(activeAgent.id);
      if (activeBehavior === "queue") {
        await ref.send(trimmed, { activeTurnBehavior: "queue" });
      } else if (activeBehavior === "interrupt") {
        await ref.send(trimmed, { activeTurnBehavior: "interrupt" });
      } else {
        await ref.send(trimmed);
      }
      if (isSync) {
        const composer = getActiveComposer(getComposers, activeAgent.id);
        if (composer) {
          lastPushedRef.current = "";
          composer.setPrompt("");
        }
        setSyncedPrompt("");
        runtimeStore.setStateValue(bucketKey, control.key, "");
      } else if (config.clearOnSubmit) {
        runtimeStore.setStateValue(bucketKey, control.key, "");
      }
      if (compact) {
        workspaceLayout.explorer.hide();
      }
      toast.show(t("sentToSession"), { variant: "success" });
    } catch (err) {
      toast.error(
        t("actionFailed", { message: err instanceof Error ? err.message : String(err) }),
      );
    } finally {
      setSending(false);
    }
  }, [
    activeAgent?.currentModeId,
    activeAgent?.id,
    activeAgent?.model,
    activeAgent?.provider,
    activeAgent?.thinkingOptionId,
    activeBehavior,
    bucketKey,
    compact,
    config.clearOnSubmit,
    config.providers,
    control.key,
    control.onChange,
    control.onChangeActionRef,
    displayText,
    getComposers,
    isAction,
    isNewSession,
    isSync,
    linkedModeVal,
    linkedModelVal,
    linkedThinkingVal,
    newSessionCatalog.entries,
    onRunNamedAction,
    onRunSteps,
    paseo,
    t,
    toast,
    workspaceId,
    workspaceLayout,
  ]);

  const handleStopActive = useCallback(async () => {
    if (!activeAgent?.id) return;
    try {
      await paseo.agents.ref(activeAgent.id).reload();
      toast.show(t("sessionReloaded"), { variant: "info" });
    } catch (err) {
      toast.error(
        t("actionFailed", { message: err instanceof Error ? err.message : String(err) }),
      );
    }
  }, [activeAgent?.id, paseo, t, toast]);

  const smSize = theme.fontSize?.sm ?? 12;
  const baseSize = theme.fontSize?.base ?? 13;
  const agentIsRunning = activeAgent?.status === "running";
  const canSubmit = !sending && (isAction || displayText.trim().length > 0);
  const resolvedPlaceholder =
    control.placeholder ||
    (isNewSession
      ? t("composerPlaceholderNew")
      : isSync
        ? t("composerPlaceholderSync")
        : isAction
          ? t("composerPlaceholderAction")
          : t("composerPlaceholderSession"));

  const embeddedModelConfig: ModelControlConfig = useMemo(
    () => ({
      bindSession: isSession || isSync,
      providers: config.providers,
      showThinking: config.showThinking,
      showMode: config.showMode,
      showProfiles: true,
    }),
    [config.providers, config.showMode, config.showThinking, isSession, isSync],
  );

  return (
    <View style={{ gap: 4 }}>
      {isSync ? (
        <MainComposerSyncBridge
          activeAgentId={activeAgent?.id ?? null}
          onRemotePrompt={handleRemotePrompt}
        />
      ) : null}

      {control.label ? (
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
            {control.label}
          </Text>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>
            {isNewSession
              ? t("composerBadgeNew")
              : isSync
                ? t("composerBadgeSync")
                : isSession
                  ? activeAgent?.title || activeAgent?.model || t("noBoundSession")
                  : ""}
          </Text>
        </View>
      ) : null}

      {/* Paseo-native rounded composer box */}
      <View
        style={{
          borderRadius: 12,
          backgroundColor: theme.colors.surface0,
          borderWidth: 1,
          borderColor: focused ? theme.colors.accent : theme.colors.border,
          overflow: "hidden",
        }}
      >
        <TextInput
          value={displayText}
          multiline
          placeholder={resolvedPlaceholder}
          placeholderTextColor={theme.colors.foregroundMuted}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onChangeText={handleChangeText}
          onKeyPress={(ev) => {
            if (Platform.OS !== "web") return;
            const raw = ev as unknown as {
              nativeEvent?: { key?: string; metaKey?: boolean; ctrlKey?: boolean };
              preventDefault?: () => void;
            };
            if (
              raw.nativeEvent?.key === "Enter" &&
              (raw.nativeEvent.metaKey || raw.nativeEvent.ctrlKey)
            ) {
              raw.preventDefault?.();
              if (canSubmit) {
                void handleSubmit();
              }
            }
          }}
          style={{
            paddingHorizontal: 11,
            paddingTop: 10,
            paddingBottom: 6,
            minHeight: config.minHeight ?? 56,
            maxHeight: 168,
            color: theme.colors.foreground,
            fontSize: baseSize,
            lineHeight: baseSize + 6,
            textAlignVertical: "top",
          }}
        />

        {/* Paseo-native bottom composer toolbar */}
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 6,
            paddingHorizontal: 8,
            paddingVertical: 6,
            borderTopWidth: 1,
            borderTopColor: `${theme.colors.border}88`,
            backgroundColor: `${theme.colors.surface1}66`,
          }}
        >
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 5, flex: 1 }}>
            {config.showModel ? (
              <ModelSelectorControl
                controlKey={linkedModelKey}
                config={embeddedModelConfig}
                value={linkedModelVal}
                thinkingValue={linkedThinkingVal}
                modeValue={linkedModeVal}
                compactPill
                env={env}
              />
            ) : null}

            {(isSession || isSync) && agentIsRunning ? (
              <Pressable
                accessibilityRole="button"
                onPress={() =>
                  setActiveBehavior((prev) => (prev === "queue" ? "interrupt" : "queue"))
                }
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 3,
                  paddingHorizontal: 7,
                  paddingVertical: 4,
                  borderRadius: 999,
                  backgroundColor:
                    activeBehavior === "interrupt"
                      ? `${theme.colors.statusWarning}22`
                      : theme.colors.surface1,
                  borderWidth: 1,
                  borderColor:
                    activeBehavior === "interrupt"
                      ? `${theme.colors.statusWarning}66`
                      : theme.colors.border,
                }}
              >
                <Icon
                  name={activeBehavior === "interrupt" ? "Zap" : "ListEnd"}
                  size={11}
                  color={
                    activeBehavior === "interrupt"
                      ? theme.colors.statusWarning
                      : theme.colors.foregroundMuted
                  }
                />
                <Text
                  style={{
                    color:
                      activeBehavior === "interrupt"
                        ? theme.colors.statusWarning
                        : theme.colors.foregroundMuted,
                    fontSize: 10,
                    fontWeight: "600",
                  }}
                >
                  {activeBehavior === "interrupt"
                    ? t("composerInterruptMode")
                    : t("composerQueueMode")}
                </Text>
              </Pressable>
            ) : null}

            {isSync && activeAgent?.id ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("composerFocusMain")}
                onPress={() => {
                  const composer = getActiveComposer(getComposers, activeAgent.id);
                  if (composer) void composer.focus();
                }}
                style={{
                  paddingHorizontal: 7,
                  paddingVertical: 4,
                  borderRadius: 999,
                  backgroundColor: theme.colors.surface1,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                }}
              >
                <Icon name="ExternalLink" size={11} color={theme.colors.foregroundMuted} />
              </Pressable>
            ) : null}

            {!config.showModel && Platform.OS === "web" ? (
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>
                {t("composerShortcutHint")}
              </Text>
            ) : null}
          </View>

          <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
            {(isSession || isSync) && agentIsRunning ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("stop")}
                onPress={() => void handleStopActive()}
                style={{
                  width: 28,
                  height: 28,
                  borderRadius: 999,
                  backgroundColor: `${theme.colors.statusDanger}22`,
                  borderWidth: 1,
                  borderColor: `${theme.colors.statusDanger}55`,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Icon name="Square" size={11} color={theme.colors.statusDanger} />
              </Pressable>
            ) : null}

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={config.sendLabel || t("composerSend")}
              disabled={!canSubmit}
              onPress={() => void handleSubmit()}
              style={({ pressed }) => ({
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "center",
                gap: 4,
                minWidth: config.sendLabel ? undefined : 28,
                height: 28,
                paddingHorizontal: config.sendLabel ? 10 : 0,
                borderRadius: 999,
                backgroundColor: canSubmit ? theme.colors.accent : theme.colors.surface2,
                opacity: pressed ? 0.78 : 1,
              })}
            >
              {sending ? (
                <ActivityIndicator
                  size="small"
                  color={canSubmit ? theme.colors.accentForeground : theme.colors.foregroundMuted}
                />
              ) : (
                <>
                  {config.sendLabel ? (
                    <Text
                      style={{
                        color: canSubmit
                          ? theme.colors.accentForeground
                          : theme.colors.foregroundMuted,
                        fontSize: smSize - 1,
                        fontWeight: "600",
                      }}
                    >
                      {config.sendLabel}
                    </Text>
                  ) : null}
                  <Icon
                    name="ArrowUp"
                    size={14}
                    color={
                      canSubmit ? theme.colors.accentForeground : theme.colors.foregroundMuted
                    }
                  />
                </>
              )}
            </Pressable>
          </View>
        </View>
      </View>
    </View>
  );
}

export interface EmbeddedAgentChatBlockProps {
  agentExpr?: string;
  hostExpr?: string;
  title?: string;
  height?: number;
  composerControls: "all" | "none" | "hidden";
  placeholder?: string;
  env: PaseoNativeEnv;
}

export function EmbeddedAgentChatBlock({
  agentExpr,
  hostExpr,
  title,
  height,
  composerControls,
  placeholder,
  env,
}: EmbeddedAgentChatBlockProps) {
  const { theme, ctx, activeAgent, workspaceLayout, compact, t } = env;
  const resolvedAgentId = agentExpr
    ? interpolateTemplate(agentExpr, ctx).trim()
    : (activeAgent?.id ?? "");
  const resolvedHostId = hostExpr ? interpolateTemplate(hostExpr, ctx).trim() : "";
  const displayTitle = title
    ? interpolateTemplate(title, ctx).trim()
    : (activeAgent?.title || t("chatBlockDefaultTitle"));
  const resolvedPlaceholder = placeholder
    ? interpolateTemplate(placeholder, ctx).trim()
    : undefined;
  const boxHeight = Math.max(180, Math.min(720, height ?? 380));
  const smSize = theme.fontSize?.sm ?? 12;

  const composerProp = useMemo(
    () =>
      composerControls === "hidden"
        ? (false as const)
        : {
            controls: composerControls,
            ...(resolvedPlaceholder ? { placeholder: resolvedPlaceholder } : {}),
          },
    [composerControls, resolvedPlaceholder],
  );

  return (
    <View
      style={{
        borderRadius: 10,
        borderWidth: 1,
        borderColor: theme.colors.border,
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
          <Icon name="MessageSquare" size={13} color={theme.colors.accent} />
          <Text
            style={{ color: theme.colors.foreground, fontSize: smSize, fontWeight: "600", flexShrink: 1 }}
            numberOfLines={1}
          >
            {displayTitle}
          </Text>
        </View>
        {resolvedAgentId ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("chatOpenInMain")}
            onPress={() => {
              workspaceLayout.open({
                panelId: "paseo/agent",
                params: { agentId: resolvedAgentId },
              });
              if (compact) workspaceLayout.explorer.hide();
            }}
            style={{
              padding: 4,
              borderRadius: 5,
              backgroundColor: theme.colors.surface2,
            }}
          >
            <Icon name="Maximize2" size={12} color={theme.colors.foregroundMuted} />
          </Pressable>
        ) : null}
      </View>

      {!resolvedAgentId ? (
        <View style={{ padding: 14, alignItems: "center" }}>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: smSize }}>
            {t("chatNoTargetAgent")}
          </Text>
        </View>
      ) : !HAS_AGENT_CHAT ? (
        <View style={{ padding: 14, gap: 8 }}>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: smSize }}>
            {t("chatUnsupportedHost")}
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() =>
              workspaceLayout.open({
                panelId: "paseo/agent",
                params: { agentId: resolvedAgentId },
              })
            }
            style={{
              alignSelf: "flex-start",
              paddingHorizontal: 10,
              paddingVertical: 6,
              borderRadius: 6,
              backgroundColor: theme.colors.accent,
            }}
          >
            <Text style={{ color: theme.colors.accentForeground, fontSize: smSize, fontWeight: "600" }}>
              {t("chatOpenInMain")}
            </Text>
          </Pressable>
        </View>
      ) : (
        <View style={{ height: boxHeight, backgroundColor: theme.colors.surface0 }}>
          <AgentChat
            agentId={resolvedAgentId}
            hostId={resolvedHostId || undefined}
            composer={composerProp}
          />
        </View>
      )}
    </View>
  );
}
