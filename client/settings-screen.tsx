import {
  type PluginSurfaceProps,
  useRpc,
  useSettings,
  useTranslation,
} from "@getpaseo/plugin/client";
import {
  SettingsCard,
  SettingsInput,
  SettingsRow,
  SettingsSection,
  SettingsSwitch,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import {
  getSkillStatusRpc,
  sidedeckSettings,
  type SkillStatus,
  syncSkillRpc,
} from "../shared/contracts";
import { messages } from "./messages";

export function SideDeckSettingsScreen({ theme }: PluginSurfaceProps) {
  const { t } = useTranslation(messages);
  const settings = useSettings(sidedeckSettings);
  const toast = useToast();
  const getSkillStatus = useRpc(getSkillStatusRpc);
  const syncSkill = useRpc(syncSkillRpc);
  const [dirDraft, setDirDraft] = useState<string | null>(null);
  const [timeoutDraft, setTimeoutDraft] = useState<string | null>(null);
  const [mediaDirsDraft, setMediaDirsDraft] = useState<string | null>(null);
  const [skillStatus, setSkillStatus] = useState<SkillStatus | null>(null);
  const [skillBusy, setSkillBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void getSkillStatus({})
      .then((res) => {
        if (!cancelled) setSkillStatus(res);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [getSkillStatus]);

  const handleSyncSkill = async (action: "install" | "remove") => {
    setSkillBusy(true);
    try {
      const res = await syncSkill({ action });
      setSkillStatus(res);
      toast.show(
        action === "install"
          ? t("settingsSkillInstalledToast", { path: res.skillPath })
          : t("settingsSkillRemovedToast"),
        { variant: "success" },
      );
    } catch (err) {
      toast.error(
        t("settingsSkillOpFailed", {
          message: err instanceof Error ? err.message : String(err),
        }),
      );
    } finally {
      setSkillBusy(false);
    }
  };

  if (settings.status === "loading") {
    return (
      <View style={{ padding: 16 }}>
        <Text style={{ color: theme.colors.foregroundMuted }}>{t("settingsLoading")}</Text>
      </View>
    );
  }

  if (settings.status === "error" || settings.status === "invalid") {
    return (
      <View style={{ padding: 16, gap: 12 }}>
        <Text style={{ color: theme.colors.statusDanger }}>
          {t("settingsReadError", { error: settings.error })}
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => void settings.reset()}
          style={{
            alignSelf: "flex-start",
            paddingHorizontal: 12,
            paddingVertical: 8,
            borderRadius: 6,
            backgroundColor: theme.colors.surface2,
          }}
        >
          <Text style={{ color: theme.colors.foreground }}>{t("settingsReset")}</Text>
        </Pressable>
      </View>
    );
  }

  const { values, revision, saving } = settings;
  const effectiveDir = dirDraft ?? values.globalPanelsDir;
  const effectiveTimeout = timeoutDraft ?? String(values.defaultTimeoutSec);
  const effectiveMediaDirs = mediaDirsDraft ?? values.extraMediaDirs;

  const savePatch = async (patch: Partial<typeof values>) => {
    const ok = await settings.save({ ...values, ...patch }, revision);
    if (ok) {
      toast.show(t("settingsSaved"), { variant: "success" });
    } else {
      toast.error(settings.saveError ?? t("settingsSaveFailed"));
    }
  };

  return (
    <View style={{ gap: 16 }}>
      <SettingsSection title={t("settingsAgentSection")}>
        <SettingsCard>
          <SettingsSwitch
            label={t("settingsInjectLabel")}
            hint={t("settingsInjectHint")}
            value={values.injectSystemPrompt}
            disabled={saving}
            onValueChange={(next) => {
              void savePatch({ injectSystemPrompt: next });
            }}
          />
          <SettingsSwitch
            label={t("settingsColdStartLabel")}
            hint={t("settingsColdStartHint")}
            value={values.injectColdStartHint}
            disabled={saving}
            onValueChange={(next) => {
              void savePatch({ injectColdStartHint: next });
            }}
          />
          <SettingsSwitch
            label={t("settingsAgentToolLabel")}
            hint={t("settingsAgentToolHint")}
            value={values.enableAgentTool}
            disabled={saving}
            onValueChange={(next) => {
              void savePatch({ enableAgentTool: next });
            }}
          />
          <SettingsSwitch
            label={t("settingsSyncChatLabel")}
            hint={t("settingsSyncChatHint")}
            value={values.syncAgentActivityToChat}
            disabled={saving}
            onValueChange={(next) => {
              void savePatch({ syncAgentActivityToChat: next });
            }}
          />
          <SettingsRow
            label={t("settingsSkillLabel")}
            hint={
              skillStatus?.installed
                ? skillStatus.upToDate
                  ? t("settingsSkillHintInstalled")
                  : t("settingsSkillHintOutdated")
                : t("settingsSkillHintMissing")
            }
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              {skillStatus?.installed && !skillStatus.upToDate ? (
                <Pressable
                  accessibilityRole="button"
                  disabled={skillBusy}
                  onPress={() => void handleSyncSkill("install")}
                  style={{
                    paddingHorizontal: 11,
                    paddingVertical: 6,
                    borderRadius: 6,
                    backgroundColor: theme.colors.accent,
                    opacity: skillBusy ? 0.6 : 1,
                  }}
                >
                  <Text
                    style={{
                      color: theme.colors.accentForeground,
                      fontSize: theme.fontSize?.sm ?? 12,
                      fontWeight: "600",
                    }}
                  >
                    {t("settingsSkillUpdate")}
                  </Text>
                </Pressable>
              ) : !skillStatus?.installed ? (
                <Pressable
                  accessibilityRole="button"
                  disabled={skillBusy}
                  onPress={() => void handleSyncSkill("install")}
                  style={{
                    paddingHorizontal: 11,
                    paddingVertical: 6,
                    borderRadius: 6,
                    backgroundColor: theme.colors.accent,
                    opacity: skillBusy ? 0.6 : 1,
                  }}
                >
                  <Text
                    style={{
                      color: theme.colors.accentForeground,
                      fontSize: theme.fontSize?.sm ?? 12,
                      fontWeight: "600",
                    }}
                  >
                    {t("settingsSkillInstall")}
                  </Text>
                </Pressable>
              ) : null}
              {skillStatus?.installed ? (
                <Pressable
                  accessibilityRole="button"
                  disabled={skillBusy}
                  onPress={() => void handleSyncSkill("remove")}
                  style={{
                    paddingHorizontal: 11,
                    paddingVertical: 6,
                    borderRadius: 6,
                    backgroundColor: theme.colors.surface2,
                    opacity: skillBusy ? 0.6 : 1,
                  }}
                >
                  <Text
                    style={{
                      color: theme.colors.foreground,
                      fontSize: theme.fontSize?.sm ?? 12,
                    }}
                  >
                    {t("settingsSkillRemove")}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title={t("settingsRuntimeSection")}>
        <SettingsCard>
          <SettingsInput
            label={t("settingsGlobalDirLabel")}
            hint={t("settingsGlobalDirHint")}
            initialValue={values.globalPanelsDir}
            placeholder="~/.paseo/panels"
            disabled={saving}
            onChangeText={setDirDraft}
          />
          <SettingsInput
            label={t("settingsTimeoutLabel")}
            hint={t("settingsTimeoutHint")}
            initialValue={String(values.defaultTimeoutSec)}
            placeholder="120"
            disabled={saving}
            onChangeText={setTimeoutDraft}
          />
          <SettingsInput
            label={t("settingsExtraMediaDirsLabel")}
            hint={t("settingsExtraMediaDirsHint")}
            initialValue={values.extraMediaDirs}
            placeholder="~/Pictures, ~/Movies"
            disabled={saving}
            onChangeText={setMediaDirsDraft}
          />
          <SettingsRow label={t("settingsSaveRow")}>
            <Pressable
              accessibilityRole="button"
              disabled={saving}
              onPress={() => {
                const parsedSec = Number(effectiveTimeout.trim());
                const clamped = Number.isFinite(parsedSec)
                  ? Math.max(5, Math.min(3600, Math.round(parsedSec)))
                  : values.defaultTimeoutSec;
                setDirDraft(null);
                setTimeoutDraft(null);
                setMediaDirsDraft(null);
                void savePatch({
                  globalPanelsDir: effectiveDir.trim(),
                  defaultTimeoutSec: clamped,
                  extraMediaDirs: effectiveMediaDirs.trim(),
                });
              }}
              style={{
                paddingHorizontal: 14,
                paddingVertical: 7,
                borderRadius: 6,
                backgroundColor: theme.colors.accent,
                opacity: saving ? 0.6 : 1,
              }}
            >
              <Text
                style={{
                  color: theme.colors.accentForeground,
                  fontSize: theme.fontSize?.sm ?? 12,
                  fontWeight: "600",
                }}
              >
                {saving ? t("saving") : t("save")}
              </Text>
            </Pressable>
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>
    </View>
  );
}
