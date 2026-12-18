import {
  type PluginChatFooterItemProps,
  useAgent,
  useRpc,
  useSubscription,
  useTranslation,
  useWorkspaceLayout,
} from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import {
  dismissAgentActivityRpc,
  type FocusRequest,
  type PanelActivityRecord,
  watchAgentActivitySub,
} from "../shared/contracts";
import { messages } from "./messages";

const MONO_FONT = Platform.select({ ios: "Menlo", default: "monospace" });

function formatDuration(startedAt: number, finishedAt: number | null): string {
  if (!finishedAt) return "";
  const ms = Math.max(0, finishedAt - startedAt);
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function ChatFooterWorkspaceBridge({
  workspaceId,
  focusRequest,
  onBindOpener,
}: {
  workspaceId: string;
  focusRequest: FocusRequest | null;
  onBindOpener: (fn: (panelPath: string) => void) => void;
}) {
  const workspaceLayout = useWorkspaceLayout(workspaceId);
  const { width } = useWindowDimensions();
  const lastHandledFocusRef = useRef<number>(0);

  const openPanel = useCallback(
    (panelPath: string) => {
      try {
        workspaceLayout.open(
          { panelId: "deck", params: { path: panelPath } },
          { placement: { type: "explorer" }, intent: "reveal" },
        );
        workspaceLayout.explorer.show();
      } catch {
        // Ignore if workspace layout is momentarily unavailable
      }
    },
    [workspaceLayout],
  );

  useEffect(() => {
    onBindOpener(openPanel);
  }, [onBindOpener, openPanel]);

  // Auto-open SideDeck in Explorer on wide desktop when agent pushes a focused preview
  useEffect(() => {
    if (!focusRequest) return;
    if (focusRequest.id <= lastHandledFocusRef.current) return;
    lastHandledFocusRef.current = focusRequest.id;
    // Only auto-open recent live requests (avoid jumping when reopening an older chat)
    if (Date.now() - focusRequest.requestedAt > 12_000) return;
    if (width < 768) return;
    openPanel(focusRequest.panelPath);
  }, [focusRequest, openPanel, width]);

  return null;
}

export function SideDeckChatFooter({ agentId, theme }: PluginChatFooterItemProps) {
  const { t } = useTranslation(messages);
  const dismissActivity = useRpc(dismissAgentActivityRpc);
  const workspaceId = useAgent(agentId, (ag) => ag.workspaceId);

  const [activities, setActivities] = useState<PanelActivityRecord[]>([]);
  const [focusRequest, setFocusRequest] = useState<FocusRequest | null>(null);
  const [expanded, setExpanded] = useState(false);

  const openPanelRef = useRef<((panelPath: string) => void) | null>(null);
  const bindOpener = useCallback((fn: (panelPath: string) => void) => {
    openPanelRef.current = fn;
  }, []);

  const subInput = useMemo(() => ({ agentId }), [agentId]);
  useSubscription(watchAgentActivitySub, subInput, (ev) => {
    setActivities(ev.activities);
    setFocusRequest(ev.focusRequest);
  });

  if (activities.length === 0) {
    return workspaceId ? (
      <ChatFooterWorkspaceBridge
        workspaceId={workspaceId}
        focusRequest={focusRequest}
        onBindOpener={bindOpener}
      />
    ) : null;
  }

  const latest = activities[0];
  const rest = activities.slice(1, 5);
  const accentColor =
    latest.status === "running"
      ? theme.colors.accent
      : latest.status === "error"
        ? theme.colors.statusDanger
        : theme.colors.statusSuccess;

  const actorLabel = (actor: PanelActivityRecord["actor"]): string => {
    if (actor === "agent") return t("chatFooterActorAgent");
    if (actor === "slash") return t("chatFooterActorSlash");
    return t("chatFooterActorUser");
  };

  return (
    <View style={{ paddingHorizontal: 12, paddingVertical: 4 }}>
      {workspaceId ? (
        <ChatFooterWorkspaceBridge
          workspaceId={workspaceId}
          focusRequest={focusRequest}
          onBindOpener={bindOpener}
        />
      ) : null}

      <View
        style={{
          backgroundColor: theme.colors.surface1,
          borderColor: theme.colors.border,
          borderWidth: 1,
          borderLeftWidth: 3,
          borderLeftColor: accentColor,
          borderRadius: 8,
          paddingHorizontal: 10,
          paddingVertical: 7,
          gap: 6,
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
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1 }}>
            {latest.status === "running" ? (
              <ActivityIndicator size="small" color={theme.colors.accent} />
            ) : (
              <Icon
                name={latest.status === "error" ? "XCircle" : "CheckCircle2"}
                size={14}
                color={accentColor}
              />
            )}

            <View
              style={{
                paddingHorizontal: 5,
                paddingVertical: 1,
                borderRadius: 4,
                backgroundColor: `${accentColor}20`,
              }}
            >
              <Text style={{ color: accentColor, fontSize: 10, fontWeight: "600" }}>
                {actorLabel(latest.actor)}
              </Text>
            </View>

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
                  color: theme.colors.foreground,
                  fontSize: 10,
                  fontWeight: "600",
                }}
              >
                {latest.panelName}
              </Text>
            </View>

            <Text
              style={{
                color: theme.colors.foreground,
                fontSize: theme.fontSize?.sm ?? 12,
                flex: 1,
              }}
              numberOfLines={1}
            >
              {latest.summary}
            </Text>

            {latest.finishedAt ? (
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>
                {formatDuration(latest.startedAt, latest.finishedAt)}
              </Text>
            ) : null}
          </View>

          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            {rest.length > 0 ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => setExpanded((v) => !v)}
                style={{
                  paddingHorizontal: 6,
                  paddingVertical: 3,
                  borderRadius: 5,
                  backgroundColor: theme.colors.surface2,
                }}
              >
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>
                  {expanded
                    ? t("chatFooterCollapse")
                    : t("chatFooterMoreCount", { count: rest.length })}
                </Text>
              </Pressable>
            ) : null}

            {workspaceId ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => openPanelRef.current?.(latest.panelPath)}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                  paddingHorizontal: 7,
                  paddingVertical: 3,
                  borderRadius: 5,
                  backgroundColor: theme.colors.accent,
                }}
              >
                <Icon name="LayoutGrid" size={11} color={theme.colors.accentForeground} />
                <Text
                  style={{
                    color: theme.colors.accentForeground,
                    fontSize: 10,
                    fontWeight: "600",
                  }}
                >
                  {t("chatFooterOpenPanel")}
                </Text>
              </Pressable>
            ) : null}

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("chatFooterDismiss")}
              onPress={() => {
                setExpanded(false);
                void dismissActivity({ agentId }).catch(() => {});
              }}
              style={{ padding: 4 }}
            >
              <Icon name="X" size={12} color={theme.colors.foregroundMuted} />
            </Pressable>
          </View>
        </View>

        {expanded && rest.length > 0 ? (
          <View
            style={{
              borderTopWidth: 1,
              borderTopColor: theme.colors.border,
              paddingTop: 6,
              gap: 4,
            }}
          >
            {rest.map((item) => {
              const rowColor =
                item.status === "running"
                  ? theme.colors.accent
                  : item.status === "error"
                    ? theme.colors.statusDanger
                    : theme.colors.statusSuccess;
              return (
                <Pressable
                  key={item.id}
                  accessibilityRole="button"
                  onPress={() => openPanelRef.current?.(item.panelPath)}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 6,
                  }}
                >
                  <Icon
                    name={
                      item.status === "running"
                        ? "RefreshCw"
                        : item.status === "error"
                          ? "XCircle"
                          : "CheckCircle2"
                    }
                    size={11}
                    color={rowColor}
                  />
                  <Text
                    style={{
                      color: theme.colors.foregroundMuted,
                      fontSize: 10,
                      fontFamily: MONO_FONT,
                    }}
                  >
                    [{item.panelName}]
                  </Text>
                  <Text
                    style={{
                      color: theme.colors.foregroundMuted,
                      fontSize: 11,
                      flex: 1,
                    }}
                    numberOfLines={1}
                  >
                    {item.summary}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}
      </View>
    </View>
  );
}
