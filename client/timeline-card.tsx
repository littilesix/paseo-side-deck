import type { PluginTimelineItemProps } from "@getpaseo/plugin/client";
import { Icon, Markdown } from "@getpaseo/plugin/client/ui";
import { useMemo } from "react";
import { Platform, Text, View } from "react-native";
import type { SideDeckTimelineData, TimelineTone } from "../shared/contracts";

const MONO_FONT = Platform.select({ ios: "Menlo", default: "monospace" });

function resolveToneColor(
  tone: TimelineTone,
  colors: PluginTimelineItemProps["theme"]["colors"],
): string {
  switch (tone) {
    case "success":
      return colors.statusSuccess;
    case "warning":
      return colors.statusWarning;
    case "danger":
      return colors.statusDanger;
    case "info":
      return colors.accent;
    default:
      return colors.border;
  }
}

function resolveToneIcon(tone: TimelineTone): string {
  switch (tone) {
    case "success":
      return "CheckCircle2";
    case "warning":
      return "AlertTriangle";
    case "danger":
      return "XCircle";
    case "info":
      return "Sparkles";
    default:
      return "LayoutGrid";
  }
}

export function SideDeckTimelineCard({
  item,
  theme,
}: PluginTimelineItemProps<SideDeckTimelineData>) {
  const { title, body, tone, panelName, command, durationMs, exitCode } = item.data;
  const accentColor = resolveToneColor(tone, theme.colors);
  const smSize = theme.fontSize?.sm ?? 12;
  const baseSize = theme.fontSize?.base ?? 13;
  const codeSize = theme.fontSize?.code ?? 11;

  const styles = useMemo(
    () => ({
      card: {
        backgroundColor: theme.colors.surface1,
        borderColor: theme.colors.border,
        borderWidth: 1,
        borderLeftWidth: 3,
        borderLeftColor: accentColor,
        borderRadius: 8,
        padding: 10,
        gap: 6,
        marginVertical: 4,
      },
      header: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        justifyContent: "space-between" as const,
        gap: 8,
      },
      titleRow: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 6,
        flex: 1,
      },
      title: {
        color: theme.colors.foreground,
        fontSize: baseSize,
        fontWeight: "600" as const,
        flexShrink: 1,
      },
      metaRow: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 6,
      },
      pill: {
        paddingHorizontal: 6,
        paddingVertical: 2,
        borderRadius: 4,
        backgroundColor: theme.colors.surface2,
      },
      pillText: {
        color: theme.colors.foregroundMuted,
        fontSize: Math.max(10, smSize - 1),
      },
      commandBox: {
        backgroundColor: theme.colors.surface0,
        borderRadius: 5,
        paddingHorizontal: 8,
        paddingVertical: 4,
      },
      commandText: {
        color: theme.colors.foregroundMuted,
        fontSize: codeSize,
        fontFamily: MONO_FONT,
      },
    }),
    [accentColor, baseSize, codeSize, smSize, theme.colors],
  );

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <View style={styles.titleRow}>
          <Icon name={resolveToneIcon(tone)} size={14} color={accentColor} />
          <Text style={styles.title}>{title}</Text>
        </View>
        <View style={styles.metaRow}>
          {panelName ? (
            <View style={styles.pill}>
              <Text style={styles.pillText}>{panelName}</Text>
            </View>
          ) : null}
          {exitCode !== undefined && exitCode !== null ? (
            <View style={styles.pill}>
              <Text
                style={[
                  styles.pillText,
                  {
                    color:
                      exitCode === 0
                        ? theme.colors.statusSuccess
                        : theme.colors.statusDanger,
                  },
                ]}
              >
                exit {exitCode}
              </Text>
            </View>
          ) : null}
          {durationMs !== undefined ? (
            <View style={styles.pill}>
              <Text style={styles.pillText}>
                {durationMs >= 1000
                  ? `${(durationMs / 1000).toFixed(1)}s`
                  : `${durationMs}ms`}
              </Text>
            </View>
          ) : null}
        </View>
      </View>

      {command ? (
        <View style={styles.commandBox}>
          <Text style={styles.commandText} numberOfLines={2}>
            $ {command}
          </Text>
        </View>
      ) : null}

      {body ? <Markdown>{body}</Markdown> : null}
    </View>
  );
}
