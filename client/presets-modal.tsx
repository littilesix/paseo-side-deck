import { type PluginWorkspacePanelProps, useRpc } from "@getpaseo/plugin/client";
import { Icon, Modal, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Platform, Pressable, Text, View } from "react-native";
import {
  deletePanelPresetRpc,
  type PanelFileRecord,
  type PanelPresetRecord,
  type ScalarValue,
  savePanelPresetRpc,
} from "../shared/contracts";
import type { ControlDef, PanelNode, PanelPresetDef, ParsedPanel } from "../shared/panel-parser";
import { computePresetValues } from "../shared/presets";
import type { SideDeckTranslate } from "./messages";
import { runtimeStore } from "./runtime-store";

const MONO_FONT = Platform.select({ ios: "Menlo", default: "monospace" });

type PresetScopeMode = "changed" | "all" | "keep";

function collectControls(nodes: PanelNode[], out: ControlDef[] = [], seen = new Set<string>()): ControlDef[] {
  for (const node of nodes) {
    if (node.type === "controls") {
      for (const ctrl of node.controls) {
        if (!seen.has(ctrl.key)) {
          seen.add(ctrl.key);
          out.push(ctrl);
        }
      }
    } else if (node.type === "section" || node.type === "callout") {
      collectControls(node.nodes, out, seen);
    } else if (node.type === "conditional") {
      for (const b of node.branches) {
        collectControls(b.nodes, out, seen);
      }
    }
  }
  return out;
}

function formatCompactValue(v: ScalarValue): string {
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "number") return String(v);
  const oneLine = v.replace(/\s+/g, " ").trim();
  if (!oneLine) return '""';
  return oneLine.length > 22 ? `${oneLine.slice(0, 21)}…` : oneLine;
}

export interface PresetsModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  theme: PluginWorkspacePanelProps["theme"];
  panel: PanelFileRecord;
  parsedPanel: ParsedPanel;
  workspaceDir: string;
  bucketKey: string;
  currentState: Record<string, ScalarValue>;
  t: SideDeckTranslate;
}

export function PresetsModal({
  open,
  onOpenChange,
  theme,
  panel,
  parsedPanel,
  workspaceDir,
  bucketKey,
  currentState,
  t,
}: PresetsModalProps) {
  const toast = useToast();
  const savePreset = useRpc(savePanelPresetRpc);
  const deletePreset = useRpc(deletePanelPresetRpc);

  const [presets, setPresets] = useState<PanelPresetRecord[]>(parsedPanel.presets);
  useEffect(() => {
    setPresets(parsedPanel.presets);
  }, [parsedPanel.presets]);

  const controls = useMemo(() => collectControls(parsedPanel.nodes), [parsedPanel.nodes]);
  const controlLabelMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of controls) {
      if (c.label) map.set(c.key, c.label);
    }
    return map;
  }, [controls]);

  const orderedKeys = useMemo(
    () =>
      Array.from(
        new Set([
          ...controls.map((c) => c.key),
          ...Object.keys(parsedPanel.initialState),
        ]),
      ),
    [controls, parsedPanel.initialState],
  );

  const changedValues = useMemo(
    () => computePresetValues(currentState, parsedPanel.initialState, "changed", orderedKeys),
    [currentState, orderedKeys, parsedPanel.initialState],
  );
  const allValues = useMemo(
    () => computePresetValues(currentState, parsedPanel.initialState, "all", orderedKeys),
    [currentState, orderedKeys, parsedPanel.initialState],
  );

  const [editingOriginalName, setEditingOriginalName] = useState<string | null>(null);
  const [editingOriginalValues, setEditingOriginalValues] = useState<Record<string, ScalarValue>>({});
  const [nameInput, setNameInput] = useState("");
  const [descInput, setDescInput] = useState("");
  const [scopeMode, setScopeMode] = useState<PresetScopeMode>("changed");
  const [excludedKeys, setExcludedKeys] = useState<Record<string, boolean>>({});
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [confirmDeleteName, setConfirmDeleteName] = useState<string | null>(null);

  const resetFormToCreate = () => {
    setEditingOriginalName(null);
    setEditingOriginalValues({});
    setNameInput("");
    setDescInput("");
    setScopeMode(Object.keys(changedValues).length > 0 ? "changed" : "all");
    setExcludedKeys({});
    setConfirmDeleteName(null);
  };

  useEffect(() => {
    if (open) {
      setEditingOriginalName(null);
      setEditingOriginalValues({});
      setNameInput("");
      setDescInput("");
      setScopeMode(Object.keys(changedValues).length > 0 ? "changed" : "all");
      setExcludedKeys({});
      setConfirmDeleteName(null);
    }
  }, [open, panel.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const candidateValues: Record<string, ScalarValue> = useMemo(() => {
    if (scopeMode === "keep" && editingOriginalName) {
      return editingOriginalValues;
    }
    if (scopeMode === "changed") {
      return changedValues;
    }
    return allValues;
  }, [allValues, changedValues, editingOriginalName, editingOriginalValues, scopeMode]);

  const candidateEntries = useMemo(() => Object.entries(candidateValues), [candidateValues]);

  const selectedValues = useMemo(() => {
    const out: Record<string, ScalarValue> = {};
    for (const [k, v] of candidateEntries) {
      if (!excludedKeys[k]) {
        out[k] = v;
      }
    }
    return out;
  }, [candidateEntries, excludedKeys]);

  const selectedCount = Object.keys(selectedValues).length;
  const changedCount = Object.keys(changedValues).length;
  const allCount = Object.keys(allValues).length;
  const keepCount = Object.keys(editingOriginalValues).length;

  const handleStartEdit = (preset: PanelPresetDef) => {
    setEditingOriginalName(preset.name);
    setEditingOriginalValues({ ...preset.values });
    setNameInput(preset.name);
    setDescInput(preset.description ?? "");
    setScopeMode("keep");
    setExcludedKeys({});
    setConfirmDeleteName(null);
  };

  const handleSaveForm = async () => {
    const cleanName = nameInput.trim();
    if (!cleanName) {
      toast.error(t("presetsNameRequired"));
      return;
    }
    if (selectedCount === 0) {
      toast.error(t("presetsNoFieldsSelected"));
      return;
    }
    setBusyKey("__form__");
    try {
      const res = await savePreset({
        workspaceDir,
        panelPath: panel.path,
        name: cleanName,
        previousName: editingOriginalName ?? undefined,
        description: descInput.trim() || undefined,
        values: selectedValues,
      });
      setPresets(res.presets);
      toast.show(
        editingOriginalName
          ? t("presetsUpdated", { name: cleanName, file: panel.relativePath })
          : t("presetsSaved", { name: cleanName, file: panel.relativePath }),
        { variant: "success" },
      );
      resetFormToCreate();
    } catch (err) {
      toast.error(
        t("presetsOpFailed", {
          message: err instanceof Error ? err.message : String(err),
        }),
      );
    } finally {
      setBusyKey(null);
    }
  };

  const handleApplyPreset = (preset: PanelPresetDef) => {
    if (Object.keys(preset.values).length > 0) {
      runtimeStore.patchState(bucketKey, preset.values);
    }
    toast.show(t("presetsApplied", { name: preset.name }), { variant: "success" });
    onOpenChange(false);
  };

  const handleOverwritePreset = async (preset: PanelPresetDef) => {
    const nextVals = changedCount > 0 ? changedValues : allValues;
    if (Object.keys(nextVals).length === 0) {
      toast.error(t("presetsNoFieldsSelected"));
      return;
    }
    setBusyKey(`overwrite:${preset.name}`);
    try {
      const res = await savePreset({
        workspaceDir,
        panelPath: panel.path,
        name: preset.name,
        description: preset.description,
        values: nextVals,
      });
      setPresets(res.presets);
      toast.show(t("presetsUpdated", { name: preset.name, file: panel.relativePath }), {
        variant: "success",
      });
      if (editingOriginalName === preset.name) {
        setEditingOriginalValues({ ...nextVals });
      }
    } catch (err) {
      toast.error(
        t("presetsOpFailed", {
          message: err instanceof Error ? err.message : String(err),
        }),
      );
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeletePreset = async (preset: PanelPresetDef) => {
    if (confirmDeleteName !== preset.name) {
      setConfirmDeleteName(preset.name);
      return;
    }
    setBusyKey(`delete:${preset.name}`);
    try {
      const res = await deletePreset({
        workspaceDir,
        panelPath: panel.path,
        name: preset.name,
      });
      setPresets(res.presets);
      setConfirmDeleteName(null);
      if (editingOriginalName === preset.name) {
        resetFormToCreate();
      }
      toast.show(t("presetsDeleted", { name: preset.name }), { variant: "success" });
    } catch (err) {
      toast.error(
        t("presetsOpFailed", {
          message: err instanceof Error ? err.message : String(err),
        }),
      );
    } finally {
      setBusyKey(null);
    }
  };

  const smSize = theme.fontSize?.sm ?? 12;
  const baseSize = theme.fontSize?.base ?? 13;

  return (
    <Modal
      title={t("presetsModalTitle")}
      icon={<Icon name="Bookmark" size={16} color={theme.colors.accent} />}
      open={open}
      onOpenChange={onOpenChange}
    >
      <Modal.Content contentContainerStyle={{ padding: 16, gap: 14 }}>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, lineHeight: 16 }}>
          {t("presetsHint")}
        </Text>

        {/* Save / Edit Form */}
        <View
          style={{
            padding: 12,
            borderRadius: 9,
            backgroundColor: theme.colors.surface1,
            borderWidth: 1,
            borderColor: editingOriginalName ? theme.colors.accent : theme.colors.border,
            gap: 10,
          }}
        >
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
                color: theme.colors.foreground,
                fontSize: smSize,
                fontWeight: "600",
                flexShrink: 1,
              }}
              numberOfLines={1}
            >
              {editingOriginalName
                ? t("presetsFormEditTitle", { name: editingOriginalName })
                : t("presetsFormCreateTitle")}
            </Text>
            {editingOriginalName ? (
              <Pressable
                accessibilityRole="button"
                onPress={resetFormToCreate}
                style={{
                  paddingHorizontal: 8,
                  paddingVertical: 3,
                  borderRadius: 5,
                  backgroundColor: theme.colors.surface2,
                }}
              >
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
                  {t("presetsCancelEdit")}
                </Text>
              </Pressable>
            ) : null}
          </View>

          <View style={{ gap: 5 }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
              {t("presetsNameLabel")}
            </Text>
            <TextInput
              value={nameInput}
              onChangeText={setNameInput}
              placeholder={t("presetsNamePlaceholder")}
              placeholderTextColor={theme.colors.foregroundMuted}
              style={{
                paddingHorizontal: 10,
                paddingVertical: 7,
                borderRadius: 7,
                backgroundColor: theme.colors.surface0,
                borderWidth: 1,
                borderColor: theme.colors.border,
                color: theme.colors.foreground,
                fontSize: baseSize,
              }}
            />
          </View>

          <View style={{ gap: 5 }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
              {t("presetsDescLabel")}
            </Text>
            <TextInput
              value={descInput}
              onChangeText={setDescInput}
              placeholder={t("presetsDescPlaceholder")}
              placeholderTextColor={theme.colors.foregroundMuted}
              style={{
                paddingHorizontal: 10,
                paddingVertical: 7,
                borderRadius: 7,
                backgroundColor: theme.colors.surface0,
                borderWidth: 1,
                borderColor: theme.colors.border,
                color: theme.colors.foreground,
                fontSize: smSize,
              }}
            />
          </View>

          {/* Scope selector */}
          <View style={{ gap: 6 }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
              {t("presetsScopeLabel")}
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {editingOriginalName ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    setScopeMode("keep");
                    setExcludedKeys({});
                  }}
                  style={{
                    paddingHorizontal: 9,
                    paddingVertical: 5,
                    borderRadius: 6,
                    backgroundColor:
                      scopeMode === "keep" ? theme.colors.accent : theme.colors.surface2,
                  }}
                >
                  <Text
                    style={{
                      color:
                        scopeMode === "keep"
                          ? theme.colors.accentForeground
                          : theme.colors.foreground,
                      fontSize: 11,
                      fontWeight: scopeMode === "keep" ? "600" : "400",
                    }}
                  >
                    {t("presetsScopeKeep", { count: keepCount })}
                  </Text>
                </Pressable>
              ) : null}

              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  setScopeMode("changed");
                  setExcludedKeys({});
                }}
                style={{
                  paddingHorizontal: 9,
                  paddingVertical: 5,
                  borderRadius: 6,
                  backgroundColor:
                    scopeMode === "changed" ? theme.colors.accent : theme.colors.surface2,
                }}
              >
                <Text
                  style={{
                    color:
                      scopeMode === "changed"
                        ? theme.colors.accentForeground
                        : theme.colors.foreground,
                    fontSize: 11,
                    fontWeight: scopeMode === "changed" ? "600" : "400",
                  }}
                >
                  {t("presetsScopeChanged", { count: changedCount })}
                </Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  setScopeMode("all");
                  setExcludedKeys({});
                }}
                style={{
                  paddingHorizontal: 9,
                  paddingVertical: 5,
                  borderRadius: 6,
                  backgroundColor:
                    scopeMode === "all" ? theme.colors.accent : theme.colors.surface2,
                }}
              >
                <Text
                  style={{
                    color:
                      scopeMode === "all"
                        ? theme.colors.accentForeground
                        : theme.colors.foreground,
                    fontSize: 11,
                    fontWeight: scopeMode === "all" ? "600" : "400",
                  }}
                >
                  {t("presetsScopeAll", { count: allCount })}
                </Text>
              </Pressable>
            </View>
          </View>

          {/* Interactive field preview & toggle chips */}
          {candidateEntries.length > 0 ? (
            <View style={{ gap: 6 }}>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>
                {t("presetsFieldHint", { selected: selectedCount })}
              </Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 5 }}>
                {candidateEntries.map(([key, val]) => {
                  const included = !excludedKeys[key];
                  const displayKey = controlLabelMap.get(key) || key;
                  return (
                    <Pressable
                      key={key}
                      accessibilityRole="button"
                      onPress={() =>
                        setExcludedKeys((prev) => ({
                          ...prev,
                          [key]: !prev[key],
                        }))
                      }
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 4,
                        paddingHorizontal: 7,
                        paddingVertical: 3,
                        borderRadius: 5,
                        backgroundColor: included
                          ? `${theme.colors.accent}22`
                          : theme.colors.surface0,
                        borderWidth: 1,
                        borderColor: included
                          ? `${theme.colors.accent}66`
                          : theme.colors.border,
                        opacity: included ? 1 : 0.55,
                      }}
                    >
                      <Text
                        style={{
                          color: included ? theme.colors.accent : theme.colors.foregroundMuted,
                          fontSize: 10,
                          fontWeight: "600",
                        }}
                      >
                        {included ? "✓" : "+"}
                      </Text>
                      <Text
                        style={{
                          color: theme.colors.foreground,
                          fontSize: 10,
                          fontFamily: MONO_FONT,
                        }}
                      >
                        {displayKey}={formatCompactValue(val)}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : null}

          <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8, marginTop: 2 }}>
            <Pressable
              accessibilityRole="button"
              disabled={busyKey !== null}
              onPress={() => void handleSaveForm()}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                paddingHorizontal: 13,
                paddingVertical: 7,
                borderRadius: 6,
                backgroundColor: theme.colors.accent,
                opacity: busyKey !== null ? 0.6 : 1,
              }}
            >
              {busyKey === "__form__" ? (
                <ActivityIndicator size="small" color={theme.colors.accentForeground} />
              ) : (
                <Icon name="Save" size={13} color={theme.colors.accentForeground} />
              )}
              <Text
                style={{
                  color: theme.colors.accentForeground,
                  fontSize: smSize,
                  fontWeight: "600",
                }}
              >
                {editingOriginalName ? t("presetsUpdateBtn") : t("presetsSaveBtn")}
              </Text>
            </Pressable>
          </View>
        </View>

        {/* Saved Presets List */}
        <View style={{ gap: 8 }}>
          <Text
            style={{
              color: theme.colors.foreground,
              fontSize: smSize,
              fontWeight: "600",
            }}
          >
            {t("presetsSavedListTitle", { count: presets.length })}
          </Text>

          {presets.length === 0 ? (
            <View
              style={{
                padding: 12,
                borderRadius: 8,
                backgroundColor: theme.colors.surface1,
                borderWidth: 1,
                borderColor: theme.colors.border,
              }}
            >
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: smSize, lineHeight: 17 }}>
                {t("presetsEmpty")}
              </Text>
            </View>
          ) : (
            <View style={{ gap: 8 }}>
              {presets.map((preset) => {
                const entries = Object.entries(preset.values);
                const previewEntries = entries.slice(0, 6);
                const extraCount = entries.length - previewEntries.length;
                const isConfirmingDelete = confirmDeleteName === preset.name;
                const isOverwriting = busyKey === `overwrite:${preset.name}`;
                const isDeleting = busyKey === `delete:${preset.name}`;
                return (
                  <View
                    key={preset.name}
                    style={{
                      padding: 10,
                      borderRadius: 8,
                      backgroundColor: theme.colors.surface1,
                      borderWidth: 1,
                      borderColor:
                        editingOriginalName === preset.name
                          ? theme.colors.accent
                          : theme.colors.border,
                      gap: 7,
                    }}
                  >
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
                          color: theme.colors.foreground,
                          fontSize: baseSize,
                          fontWeight: "600",
                          flex: 1,
                        }}
                        numberOfLines={1}
                      >
                        {preset.name}
                      </Text>
                      <View
                        style={{
                          paddingHorizontal: 6,
                          paddingVertical: 2,
                          borderRadius: 4,
                          backgroundColor: theme.colors.surface2,
                        }}
                      >
                        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>
                          {t("presetsKeyCount", { count: entries.length })}
                        </Text>
                      </View>
                    </View>

                    {preset.description ? (
                      <Text
                        style={{
                          color: theme.colors.foregroundMuted,
                          fontSize: 11,
                          lineHeight: 15,
                        }}
                      >
                        {preset.description}
                      </Text>
                    ) : null}

                    {previewEntries.length > 0 ? (
                      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
                        {previewEntries.map(([k, v]) => (
                          <View
                            key={k}
                            style={{
                              paddingHorizontal: 6,
                              paddingVertical: 2,
                              borderRadius: 4,
                              backgroundColor: theme.colors.surface0,
                              borderWidth: 1,
                              borderColor: theme.colors.border,
                            }}
                          >
                            <Text
                              style={{
                                color: theme.colors.foregroundMuted,
                                fontSize: 10,
                                fontFamily: MONO_FONT,
                              }}
                            >
                              {controlLabelMap.get(k) || k}={formatCompactValue(v)}
                            </Text>
                          </View>
                        ))}
                        {extraCount > 0 ? (
                          <View
                            style={{
                              paddingHorizontal: 6,
                              paddingVertical: 2,
                              borderRadius: 4,
                              backgroundColor: theme.colors.surface0,
                            }}
                          >
                            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>
                              +{extraCount}
                            </Text>
                          </View>
                        ) : null}
                      </View>
                    ) : null}

                    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 2 }}>
                      <Pressable
                        accessibilityRole="button"
                        disabled={busyKey !== null}
                        onPress={() => handleApplyPreset(preset)}
                        style={{
                          paddingHorizontal: 10,
                          paddingVertical: 5,
                          borderRadius: 5,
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
                          {t("presetsApplyBtn")}
                        </Text>
                      </Pressable>

                      <Pressable
                        accessibilityRole="button"
                        disabled={busyKey !== null}
                        onPress={() => void handleOverwritePreset(preset)}
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 4,
                          paddingHorizontal: 9,
                          paddingVertical: 5,
                          borderRadius: 5,
                          backgroundColor: theme.colors.surface2,
                        }}
                      >
                        {isOverwriting ? (
                          <ActivityIndicator size="small" color={theme.colors.foreground} />
                        ) : (
                          <Text style={{ color: theme.colors.foreground, fontSize: 11 }}>
                            {t("presetsOverwriteBtn")}
                          </Text>
                        )}
                      </Pressable>

                      <Pressable
                        accessibilityRole="button"
                        disabled={busyKey !== null}
                        onPress={() => handleStartEdit(preset)}
                        style={{
                          paddingHorizontal: 9,
                          paddingVertical: 5,
                          borderRadius: 5,
                          backgroundColor: theme.colors.surface2,
                        }}
                      >
                        <Text style={{ color: theme.colors.foreground, fontSize: 11 }}>
                          {t("presetsEditBtn")}
                        </Text>
                      </Pressable>

                      <Pressable
                        accessibilityRole="button"
                        disabled={busyKey !== null}
                        onPress={() => void handleDeletePreset(preset)}
                        style={{
                          paddingHorizontal: 9,
                          paddingVertical: 5,
                          borderRadius: 5,
                          backgroundColor: isConfirmingDelete
                            ? theme.colors.statusDanger
                            : `${theme.colors.statusDanger}1c`,
                        }}
                      >
                        {isDeleting ? (
                          <ActivityIndicator size="small" color={theme.colors.foreground} />
                        ) : (
                          <Text
                            style={{
                              color: isConfirmingDelete
                                ? "#ffffff"
                                : theme.colors.statusDanger,
                              fontSize: 11,
                              fontWeight: isConfirmingDelete ? "600" : "500",
                            }}
                          >
                            {isConfirmingDelete
                              ? t("presetsConfirmDeleteBtn")
                              : t("presetsDeleteBtn")}
                          </Text>
                        )}
                      </Pressable>
                    </View>
                  </View>
                );
              })}
            </View>
          )}
        </View>
      </Modal.Content>
    </Modal>
  );
}
