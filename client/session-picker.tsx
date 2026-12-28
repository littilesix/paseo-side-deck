import {
  type AgentRef,
  type ProjectRef,
  type WorkspaceRef,
  useAgent,
  useAgents,
  useHosts,
  useProject,
  useProjects,
  useWorkspace,
  useWorkspaces,
} from "@getpaseo/plugin/client";
import {
  Icon,
  Modal,
  ProjectIcon,
  ProviderIcon,
  ScrollView,
  TextInput,
} from "@getpaseo/plugin/client/ui";
import { memo, useCallback, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type {
  SessionControlConfig,
  SessionGroupBy,
  SessionShowFilter,
  SessionTitleMode,
} from "../shared/panel-parser";
import type { PaseoNativeEnv } from "./paseo-native-widgets";
import { runtimeStore } from "./runtime-store";

const HAS_PROVIDER_ICON = Boolean(
  ProviderIcon && (typeof ProviderIcon === "function" || typeof ProviderIcon === "object"),
);
const HAS_PROJECT_ICON = Boolean(
  ProjectIcon && (typeof ProjectIcon === "function" || typeof ProjectIcon === "object"),
);

export interface SessionFilterState {
  groupBy: SessionGroupBy;
  titleMode: SessionTitleMode;
  show: SessionShowFilter;
  showClosed: boolean;
  hosts: string[];
  projects: string[];
  labels: string[];
  showBackground: boolean;
}

export interface AgentLikeForFilter {
  status: string;
  requiresAttention?: boolean;
  background?: boolean;
  title?: string | null;
  provider?: string;
  model?: string | null;
  cwd?: string;
  id: string;
}

export function extractAgentLabels(labels?: Readonly<Record<string, string>> | null): string[] {
  if (!labels) return [];
  const out: string[] = [];
  for (const [k, v] of Object.entries(labels)) {
    const key = k.trim();
    if (!key) continue;
    const val = (v ?? "").trim();
    out.push(val ? `${key}:${val}` : key);
  }
  return out;
}

export function agentMatchesShowFilter(
  agent: Pick<AgentLikeForFilter, "status" | "requiresAttention">,
  show: SessionShowFilter,
  showClosed: boolean,
): boolean {
  if (agent.status === "closed" && !showClosed) {
    return false;
  }
  switch (show) {
    case "running":
      return agent.status === "running" || agent.status === "initializing";
    case "attention":
      return Boolean(agent.requiresAttention) || agent.status === "error";
    case "active":
      return (
        agent.status === "running" ||
        agent.status === "initializing" ||
        Boolean(agent.requiresAttention) ||
        agent.status === "error"
      );
    case "idle":
      return agent.status === "idle" && !agent.requiresAttention;
    case "all":
    default:
      return true;
  }
}

export type SessionStatusBucket = "running" | "attention" | "initializing" | "idle" | "closed";

export function getAgentStatusBucket(
  agent: Pick<AgentLikeForFilter, "status" | "requiresAttention">,
): SessionStatusBucket {
  if (agent.status === "error" || agent.requiresAttention) return "attention";
  if (agent.status === "running") return "running";
  if (agent.status === "initializing") return "initializing";
  if (agent.status === "closed") return "closed";
  return "idle";
}

const STATUS_BUCKET_ORDER: Record<SessionStatusBucket, number> = {
  attention: 0,
  running: 1,
  initializing: 2,
  idle: 3,
  closed: 4,
};

function basenamePath(raw?: string | null): string {
  if (!raw) return "";
  const norm = raw.replace(/\\/g, "/").replace(/\/+$/, "");
  const idx = norm.lastIndexOf("/");
  return idx === -1 ? norm : norm.slice(idx + 1) || norm;
}

export function formatSessionPrimaryTitle(
  agent: Pick<AgentLikeForFilter, "id" | "title" | "provider" | "model" | "cwd">,
  workspaceTitle: string,
  titleMode: SessionTitleMode,
): string {
  const cleanTitle = (agent.title ?? "").trim();
  const shortId = agent.id.slice(0, 8);
  switch (titleMode) {
    case "workspace":
      return workspaceTitle || cleanTitle || basenamePath(agent.cwd) || shortId;
    case "model": {
      const m = agent.model || agent.provider || "";
      return m && cleanTitle ? `${m} · ${cleanTitle}` : m || cleanTitle || shortId;
    }
    case "path":
      return basenamePath(agent.cwd) || workspaceTitle || cleanTitle || shortId;
    case "title":
    default:
      return cleanTitle || workspaceTitle || agent.model || shortId;
  }
}

export function formatRelativeActivity(iso?: string | null): string {
  if (!iso) return "";
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d`;
}

export function buildDefaultSessionFilter(
  config: SessionControlConfig,
  currentWorkspace?: { hostId: string; projectId: string } | null,
): SessionFilterState {
  const resolvedHosts = (config.hosts ?? [])
    .map((h) => (h.toLowerCase() === "current" ? (currentWorkspace?.hostId ?? "") : h))
    .filter(Boolean);
  const resolvedProjects = (config.projects ?? [])
    .map((p) =>
      p.toLowerCase() === "current" && currentWorkspace
        ? `${currentWorkspace.hostId}::${currentWorkspace.projectId}`
        : p,
    )
    .filter(Boolean);

  return {
    groupBy: config.groupBy,
    titleMode: config.titleMode,
    show: config.show,
    showClosed: config.showClosed,
    hosts: Array.from(new Set(resolvedHosts)),
    projects: Array.from(new Set(resolvedProjects)),
    labels: config.labels ? [...config.labels] : [],
    showBackground: config.showBackground,
  };
}

export function parseSessionFilterJson(
  raw: unknown,
  fallback: SessionFilterState,
): SessionFilterState {
  if (typeof raw !== "string" || !raw.trim()) return fallback;
  try {
    const parsed = JSON.parse(raw) as Partial<SessionFilterState>;
    if (!parsed || typeof parsed !== "object") return fallback;
    const validGroups: SessionGroupBy[] = ["status", "project", "host", "workspace", "none"];
    const validTitles: SessionTitleMode[] = ["title", "workspace", "model", "path"];
    const validShows: SessionShowFilter[] = ["all", "active", "running", "attention", "idle"];
    return {
      groupBy:
        parsed.groupBy && validGroups.includes(parsed.groupBy) ? parsed.groupBy : fallback.groupBy,
      titleMode:
        parsed.titleMode && validTitles.includes(parsed.titleMode)
          ? parsed.titleMode
          : fallback.titleMode,
      show: parsed.show && validShows.includes(parsed.show) ? parsed.show : fallback.show,
      showClosed:
        typeof parsed.showClosed === "boolean" ? parsed.showClosed : fallback.showClosed,
      hosts: Array.isArray(parsed.hosts)
        ? parsed.hosts.filter((x): x is string => typeof x === "string" && x.length > 0)
        : fallback.hosts,
      projects: Array.isArray(parsed.projects)
        ? parsed.projects.filter((x): x is string => typeof x === "string" && x.length > 0)
        : fallback.projects,
      labels: Array.isArray(parsed.labels)
        ? parsed.labels.filter((x): x is string => typeof x === "string" && x.length > 0)
        : fallback.labels,
      showBackground:
        typeof parsed.showBackground === "boolean"
          ? parsed.showBackground
          : fallback.showBackground,
    };
  } catch {
    return fallback;
  }
}

export function serializeSessionFilter(filter: SessionFilterState): string {
  return JSON.stringify(filter);
}

export function parseSelectedSessionIds(raw: string, multi: boolean): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  if (!multi) return [trimmed];
  return Array.from(
    new Set(
      trimmed
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  );
}

function statusDotColor(
  status: string,
  requiresAttention: boolean,
  colors: PaseoNativeEnv["theme"]["colors"],
): string {
  if (status === "error") return colors.statusDanger;
  if (requiresAttention) return colors.statusWarning;
  if (status === "running" || status === "initializing") return colors.accent;
  if (status === "idle") return colors.statusSuccess;
  return colors.foregroundMuted;
}

function SafeProviderIcon({
  provider,
  size = 13,
  color,
}: {
  provider?: string | null;
  size?: number;
  color: string;
}) {
  if (provider && HAS_PROVIDER_ICON) {
    return <ProviderIcon provider={provider} size={size} color={color} />;
  }
  return <Icon name="Bot" size={size} color={color} />;
}

interface PickedSessionMeta {
  id: string;
  hostId: string;
  title: string;
  workspaceId: string;
  workspaceName: string;
  projectName: string;
  provider: string;
  model: string;
  status: string;
  cwd: string;
}

const SessionRowInner = memo(function SessionRowInner({
  agent,
  workspaceRef,
  titleMode,
  hostLabel,
  showHostBadge,
  selected,
  multi,
  theme,
  onPick,
}: {
  agent: {
    id: string;
    hostId: string;
    title: string | null;
    provider: string;
    model: string | null;
    status: string;
    requiresAttention: boolean;
    cwd: string;
    workspaceId: string;
    lastActivityAt: string;
  };
  workspaceRef: WorkspaceRef;
  titleMode: SessionTitleMode;
  hostLabel: string;
  showHostBadge: boolean;
  selected: boolean;
  multi: boolean;
  theme: PaseoNativeEnv["theme"];
  onPick: (meta: PickedSessionMeta) => void;
}) {
  const ws = useWorkspace(workspaceRef, (w) => ({
    title: w.title,
    name: w.name,
    branch: w.branch,
    projectDisplayName: w.projectDisplayName,
  }));

  const wsName = ws?.title || ws?.name || ws?.branch || "";
  const projectName = ws?.projectDisplayName || "";
  const primaryTitle = formatSessionPrimaryTitle(agent, wsName, titleMode);
  const relTime = formatRelativeActivity(agent.lastActivityAt);
  const dotColor = statusDotColor(agent.status, agent.requiresAttention, theme.colors);
  const smSize = theme.fontSize?.sm ?? 12;

  const subParts: string[] = [];
  if (titleMode !== "workspace" && wsName) subParts.push(wsName);
  if (projectName && projectName !== wsName) subParts.push(projectName);
  if (titleMode !== "model" && (agent.model || agent.provider)) {
    subParts.push(agent.model || agent.provider);
  }

  return (
    <Pressable
      accessibilityRole="button"
      onPress={() =>
        onPick({
          id: agent.id,
          hostId: agent.hostId,
          title: primaryTitle,
          workspaceId: agent.workspaceId,
          workspaceName: wsName,
          projectName,
          provider: agent.provider,
          model: agent.model ?? "",
          status: agent.status,
          cwd: agent.cwd,
        })
      }
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        paddingHorizontal: 9,
        paddingVertical: 7,
        borderRadius: 8,
        backgroundColor: selected
          ? `${theme.colors.accent}1c`
          : pressed
            ? theme.colors.surface2
            : theme.colors.surface1,
        borderWidth: 1,
        borderColor: selected ? `${theme.colors.accent}66` : "transparent",
      })}
    >
      {/* Status dot + ProviderIcon */}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
        <View
          style={{
            width: 7,
            height: 7,
            borderRadius: 999,
            backgroundColor: dotColor,
          }}
        />
        <SafeProviderIcon
          provider={agent.provider}
          size={14}
          color={selected ? theme.colors.accent : theme.colors.foreground}
        />
      </View>

      {/* Title & meta */}
      <View style={{ flex: 1, gap: 1 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Text
            style={{
              color: selected ? theme.colors.accent : theme.colors.foreground,
              fontSize: smSize,
              fontWeight: selected ? "600" : "500",
              flex: 1,
            }}
            numberOfLines={1}
          >
            {primaryTitle}
          </Text>
          {relTime ? (
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>
              {relTime}
            </Text>
          ) : null}
        </View>
        {subParts.length > 0 || showHostBadge ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
            {showHostBadge ? (
              <View
                style={{
                  paddingHorizontal: 4,
                  paddingVertical: 1,
                  borderRadius: 4,
                  backgroundColor: theme.colors.surface2,
                }}
              >
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 9 }}>
                  {hostLabel}
                </Text>
              </View>
            ) : null}
            <Text
              style={{ color: theme.colors.foregroundMuted, fontSize: 10, flex: 1 }}
              numberOfLines={1}
            >
              {subParts.join(" · ")}
            </Text>
          </View>
        ) : null}
      </View>

      {multi ? (
        <Icon
          name={selected ? "CheckSquare" : "Square"}
          size={14}
          color={selected ? theme.colors.accent : theme.colors.foregroundMuted}
        />
      ) : selected ? (
        <Icon name="Check" size={14} color={theme.colors.accent} />
      ) : null}
    </Pressable>
  );
});

const SessionOptionRow = memo(function SessionOptionRow({
  agentRef,
  titleMode,
  hostLabel,
  showHostBadge,
  selected,
  multi,
  theme,
  onPick,
}: {
  agentRef: AgentRef;
  titleMode: SessionTitleMode;
  hostLabel: string;
  showHostBadge: boolean;
  selected: boolean;
  multi: boolean;
  theme: PaseoNativeEnv["theme"];
  onPick: (meta: PickedSessionMeta) => void;
}) {
  const agent = useAgent(agentRef, (ag) => ({
    id: ag.id,
    hostId: ag.hostId,
    workspace: ag.workspace,
    workspaceId: ag.workspaceId,
    title: ag.title,
    provider: ag.provider,
    model: ag.model,
    status: ag.status,
    requiresAttention: ag.requiresAttention,
    cwd: ag.cwd,
    lastActivityAt: ag.lastActivityAt,
  }));

  if (!agent) return null;

  return (
    <SessionRowInner
      agent={agent}
      workspaceRef={agent.workspace}
      titleMode={titleMode}
      hostLabel={hostLabel}
      showHostBadge={showHostBadge}
      selected={selected}
      multi={multi}
      theme={theme}
      onPick={onPick}
    />
  );
});

const ProjectFilterRow = memo(function ProjectFilterRow({
  projectRef,
  hostLabel,
  showHost,
  count,
  selected,
  theme,
  onToggle,
}: {
  projectRef: ProjectRef;
  hostLabel: string;
  showHost: boolean;
  count: number;
  selected: boolean;
  theme: PaseoNativeEnv["theme"];
  onToggle: (projectKey: string) => void;
}) {
  const project = useProject(projectRef, (p) => ({
    hostId: p.hostId,
    displayName: p.displayName,
    rootPath: p.rootPath,
  }));

  if (!project) return null;
  const projectKey = `${projectRef.hostId}::${projectRef.id}`;
  const smSize = theme.fontSize?.sm ?? 12;

  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => onToggle(projectKey)}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 9,
        paddingHorizontal: 10,
        paddingVertical: 9,
        borderRadius: 8,
        backgroundColor: selected
          ? `${theme.colors.accent}18`
          : pressed
            ? theme.colors.surface2
            : theme.colors.surface1,
        borderWidth: 1,
        borderColor: selected ? `${theme.colors.accent}66` : "transparent",
      })}
    >
      {HAS_PROJECT_ICON ? (
        <ProjectIcon project={projectRef} size={16} displayName={project.displayName} />
      ) : (
        <Icon name="Folder" size={14} color={theme.colors.foregroundMuted} />
      )}
      <View style={{ flex: 1, gap: 1 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Text
            style={{
              color: selected ? theme.colors.accent : theme.colors.foreground,
              fontSize: smSize,
              fontWeight: selected ? "600" : "500",
              flexShrink: 1,
            }}
            numberOfLines={1}
          >
            {project.displayName}
          </Text>
          {showHost ? (
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>
              · {hostLabel}
            </Text>
          ) : null}
        </View>
        <Text
          style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}
          numberOfLines={1}
        >
          {project.rootPath}
        </Text>
      </View>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>{count}</Text>
      {selected ? <Icon name="Check" size={14} color={theme.colors.accent} /> : null}
    </Pressable>
  );
});

const SelectedSessionSummary = memo(function SelectedSessionSummary({
  selectedRef,
  selectedId,
  fallbackTitle,
  fallbackModel,
  fallbackProvider,
  titleMode,
  placeholder,
  theme,
}: {
  selectedRef: AgentRef | string;
  selectedId: string;
  fallbackTitle: string;
  fallbackModel: string;
  fallbackProvider: string;
  titleMode: SessionTitleMode;
  placeholder: string;
  theme: PaseoNativeEnv["theme"];
}) {
  const liveAgent = useAgent(selectedRef, (ag) => ({
    id: ag.id,
    title: ag.title,
    provider: ag.provider,
    model: ag.model,
    status: ag.status,
    requiresAttention: ag.requiresAttention,
    cwd: ag.cwd,
    workspace: ag.workspace,
  }));

  const liveWs = useWorkspace(liveAgent?.workspace ?? "", (w) => ({
    title: w.title,
    name: w.name,
    branch: w.branch,
  }));

  const smSize = theme.fontSize?.sm ?? 12;

  if (!selectedId) {
    return (
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1 }}>
        <Icon name="MessageSquare" size={14} color={theme.colors.foregroundMuted} />
        <Text
          style={{ color: theme.colors.foregroundMuted, fontSize: smSize, flex: 1 }}
          numberOfLines={1}
        >
          {placeholder}
        </Text>
      </View>
    );
  }

  const wsName = liveWs?.title || liveWs?.name || liveWs?.branch || "";
  const title = liveAgent
    ? formatSessionPrimaryTitle(liveAgent, wsName, titleMode)
    : fallbackTitle || selectedId.slice(0, 12);
  const sub = liveAgent
    ? [wsName, liveAgent.model || liveAgent.provider].filter(Boolean).join(" · ")
    : fallbackModel || fallbackProvider;
  const dotColor = liveAgent
    ? statusDotColor(liveAgent.status, liveAgent.requiresAttention, theme.colors)
    : theme.colors.foregroundMuted;

  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 7, flex: 1 }}>
      <View
        style={{
          width: 7,
          height: 7,
          borderRadius: 999,
          backgroundColor: dotColor,
        }}
      />
      <SafeProviderIcon
        provider={liveAgent?.provider || fallbackProvider}
        size={14}
        color={theme.colors.foreground}
      />
      <View style={{ flex: 1 }}>
        <Text
          style={{ color: theme.colors.foreground, fontSize: smSize, fontWeight: "600" }}
          numberOfLines={1}
        >
          {title}
        </Text>
        {sub ? (
          <Text
            style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}
            numberOfLines={1}
          >
            {sub}
          </Text>
        ) : null}
      </View>
    </View>
  );
});

type FilterMenuView = "root" | "group" | "title" | "show" | "host" | "project" | "label";

export interface SessionPickerControlProps {
  controlKey: string;
  label?: string;
  placeholder?: string;
  config: SessionControlConfig;
  value: string;
  filterJson?: string;
  onSelectChange?: () => void;
  env: PaseoNativeEnv;
}

export function SessionPickerControl(props: SessionPickerControlProps) {
  const { controlKey, label, placeholder, config, value, filterJson, env } = props;
  const { theme, compact, workspaceId, ctx, workspaceLayout, t } = env;

  const [filterModalOpen, setFilterModalOpen] = useState(false);
  const [filterSubView, setFilterSubView] = useState<FilterMenuView>("root");
  const [sessionModalOpen, setSessionModalOpen] = useState(false);

  const hosts = useHosts();
  const currentWorkspace = useWorkspace(workspaceId, (ws) => ({
    id: ws.id,
    hostId: ws.hostId,
    projectId: ws.projectId,
    projectDisplayName: ws.projectDisplayName,
  }));

  const defaultFilter = useMemo(
    () => buildDefaultSessionFilter(config, currentWorkspace),
    [config, currentWorkspace],
  );
  const filter = useMemo(
    () => parseSessionFilterJson(filterJson, defaultFilter),
    [defaultFilter, filterJson],
  );

  // Lazy-mount the 6 global collection hooks (useWorkspaces/useAgents/useProjects) ONLY when
  // inline mode is enabled or a picker/filter modal is actually open — zero background overhead when idle.
  if (config.inline || filterModalOpen || sessionModalOpen) {
    return (
      <SessionPickerLive
        {...props}
        hosts={hosts}
        currentWorkspace={currentWorkspace}
        defaultFilter={defaultFilter}
        filter={filter}
        filterModalOpen={filterModalOpen}
        setFilterModalOpen={setFilterModalOpen}
        filterSubView={filterSubView}
        setFilterSubView={setFilterSubView}
        sessionModalOpen={sessionModalOpen}
        setSessionModalOpen={setSessionModalOpen}
      />
    );
  }

  const hostLabelMap = new Map<string, string>();
  for (const h of hosts) {
    hostLabelMap.set(h.serverId, h.label || h.serverId);
  }
  const groupLabelMap: Record<SessionGroupBy, string> = {
    status: t("sessionGroupStatus"),
    project: t("sessionGroupProject"),
    host: t("sessionGroupHost"),
    workspace: t("sessionGroupWorkspace"),
    none: t("sessionGroupNone"),
  };
  const showLabelMap: Record<SessionShowFilter, string> = {
    all: t("sessionShowAll"),
    active: t("sessionShowActive"),
    running: t("sessionShowRunning"),
    attention: t("sessionShowAttention"),
    idle: t("sessionShowIdle"),
  };

  const selectedIds = parseSelectedSessionIds(value, config.multi);
  const selectedHostId = String(ctx.state[`${controlKey}_host`] ?? "");
  const selectedFallbackTitle = String(ctx.state[`${controlKey}_title`] ?? "");
  const selectedFallbackModel = String(ctx.state[`${controlKey}_model`] ?? "");
  const selectedFallbackProvider = String(ctx.state[`${controlKey}_provider`] ?? "");
  const canJumpSelected =
    !config.multi &&
    selectedIds.length === 1 &&
    (!selectedHostId || !currentWorkspace || selectedHostId === currentWorkspace.hostId);
  const smSize = theme.fontSize?.sm ?? 12;

  return (
    <View style={{ gap: 5 }}>
      {label ? (
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{label}</Text>
        </View>
      ) : null}

      <View
        style={{
          borderRadius: 10,
          backgroundColor: theme.colors.surface0,
          borderWidth: 1,
          borderColor: theme.colors.border,
          overflow: "hidden",
        }}
      >
        {/* LAYER 1: Paseo-native Filter Bar (idle compact) */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("sessionFilterTitle")}
          onPress={() => {
            setFilterSubView("root");
            setFilterModalOpen(true);
          }}
          style={({ pressed }) => ({
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 6,
            paddingHorizontal: 9,
            paddingVertical: 7,
            backgroundColor: pressed ? theme.colors.surface2 : `${theme.colors.surface1}aa`,
            borderBottomWidth: 1,
            borderBottomColor: theme.colors.border,
          })}
        >
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 5, flex: 1 }}>
            <Icon name="SlidersHorizontal" size={12} color={theme.colors.accent} />
            <Text style={{ color: theme.colors.foreground, fontSize: 11, fontWeight: "600" }}>
              {groupLabelMap[filter.groupBy]}
            </Text>
            {filter.show !== "all" ? (
              <View
                style={{
                  paddingHorizontal: 5,
                  paddingVertical: 1,
                  borderRadius: 999,
                  backgroundColor: `${theme.colors.accent}20`,
                }}
              >
                <Text style={{ color: theme.colors.accent, fontSize: 10, fontWeight: "600" }}>
                  {showLabelMap[filter.show]}
                </Text>
              </View>
            ) : null}
            {filter.hosts.length > 0 ? (
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 3,
                  paddingHorizontal: 5,
                  paddingVertical: 1,
                  borderRadius: 999,
                  backgroundColor: `${theme.colors.statusSuccess}20`,
                }}
              >
                <View
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: 999,
                    backgroundColor: theme.colors.statusSuccess,
                  }}
                />
                <Text style={{ color: theme.colors.statusSuccess, fontSize: 10, fontWeight: "600" }}>
                  {filter.hosts.length === 1
                    ? (hostLabelMap.get(filter.hosts[0]) ?? filter.hosts[0])
                    : `${t("sessionFilterHost")} ${filter.hosts.length}`}
                </Text>
              </View>
            ) : null}
            {filter.projects.length > 0 ? (
              <View
                style={{
                  paddingHorizontal: 5,
                  paddingVertical: 1,
                  borderRadius: 999,
                  backgroundColor: `${theme.colors.accent}20`,
                }}
              >
                <Text style={{ color: theme.colors.accent, fontSize: 10, fontWeight: "600" }}>
                  {`${t("sessionFilterProject")} ${filter.projects.length}`}
                </Text>
              </View>
            ) : null}
            {filter.labels.length > 0 ? (
              <View
                style={{
                  paddingHorizontal: 5,
                  paddingVertical: 1,
                  borderRadius: 999,
                  backgroundColor: `${theme.colors.accent}20`,
                }}
              >
                <Text style={{ color: theme.colors.accent, fontSize: 10, fontWeight: "600" }}>
                  {`${t("sessionFilterLabels")} ${filter.labels.length}`}
                </Text>
              </View>
            ) : null}
            {filter.showBackground ? (
              <View
                style={{
                  paddingHorizontal: 5,
                  paddingVertical: 1,
                  borderRadius: 999,
                  backgroundColor: theme.colors.surface2,
                }}
              >
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>
                  {t("sessionFilterBgShort")}
                </Text>
              </View>
            ) : null}
          </View>
          <Icon name="ChevronRight" size={13} color={theme.colors.foregroundMuted} />
        </Pressable>

        {/* LAYER 2: Compact Selected Session Trigger (idle compact) */}
        <View style={{ flexDirection: "row", alignItems: "center" }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={label || t("sessionPickerTitle")}
            onPress={() => setSessionModalOpen(true)}
            style={({ pressed }) => ({
              flex: 1,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              paddingHorizontal: 10,
              paddingVertical: 8,
              backgroundColor: pressed ? theme.colors.surface2 : "transparent",
            })}
          >
            {config.multi && selectedIds.length > 1 ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1 }}>
                <Icon name="Layers" size={14} color={theme.colors.accent} />
                <Text
                  style={{ color: theme.colors.foreground, fontSize: smSize, fontWeight: "600" }}
                >
                  {t("sessionSelectedMulti", { count: selectedIds.length })}
                </Text>
              </View>
            ) : (
              <SelectedSessionSummary
                selectedRef={selectedIds[0] ?? ""}
                selectedId={selectedIds[0] ?? ""}
                fallbackTitle={selectedFallbackTitle}
                fallbackModel={selectedFallbackModel}
                fallbackProvider={selectedFallbackProvider}
                titleMode={filter.titleMode}
                placeholder={placeholder || t("sessionPickerPlaceholder")}
                theme={theme}
              />
            )}
            <Icon name="ChevronDown" size={14} color={theme.colors.foregroundMuted} />
          </Pressable>

          {canJumpSelected ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("chatOpenInMain")}
              onPress={() => {
                workspaceLayout.open({
                  panelId: "paseo/agent",
                  params: { agentId: selectedIds[0] },
                });
                if (compact) workspaceLayout.explorer.hide();
              }}
              style={{
                paddingHorizontal: 9,
                paddingVertical: 10,
                borderLeftWidth: 1,
                borderLeftColor: theme.colors.border,
              }}
            >
              <Icon name="ExternalLink" size={13} color={theme.colors.foregroundMuted} />
            </Pressable>
          ) : null}
        </View>
      </View>
    </View>
  );
}

interface SessionPickerLiveProps extends SessionPickerControlProps {
  hosts: ReturnType<typeof useHosts>;
  currentWorkspace: {
    id: string;
    hostId: string;
    projectId: string;
    projectDisplayName: string;
  } | null;
  defaultFilter: SessionFilterState;
  filter: SessionFilterState;
  filterModalOpen: boolean;
  setFilterModalOpen: (open: boolean) => void;
  filterSubView: FilterMenuView;
  setFilterSubView: (view: FilterMenuView) => void;
  sessionModalOpen: boolean;
  setSessionModalOpen: (open: boolean) => void;
}

function SessionPickerLive({
  controlKey,
  label,
  placeholder,
  config,
  value,
  onSelectChange,
  env,
  hosts,
  currentWorkspace,
  defaultFilter,
  filter,
  filterModalOpen,
  setFilterModalOpen,
  filterSubView,
  setFilterSubView,
  sessionModalOpen,
  setSessionModalOpen,
}: SessionPickerLiveProps) {
  const { theme, compact, bucketKey, workspaceId, ctx, workspaceLayout, activeAgent, t } = env;
  const [search, setSearch] = useState("");

  const updateFilter = useCallback(
    (updater: (prev: SessionFilterState) => SessionFilterState) => {
      const next = updater(filter);
      runtimeStore.setStateValue(bucketKey, `${controlKey}_filter`, serializeSessionFilter(next));
    },
    [bucketKey, controlKey, filter],
  );

  const hostLabelMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const h of hosts) {
      map.set(h.serverId, h.label || h.serverId);
    }
    return map;
  }, [hosts]);

  const hostFilterArg = useMemo(
    () => (filter.hosts.length > 0 ? filter.hosts : undefined),
    [filter.hosts],
  );

  // Pure public-API workspace projections via Paseo's groupBy / where
  const wsProjectGroups = useWorkspaces({
    hosts: hostFilterArg,
    groupBy: (ws) => ({
      key: `${ws.hostId}::${ws.projectId}`,
      title: ws.projectDisplayName,
    }),
  });

  const wsTitleGroups = useWorkspaces({
    hosts: hostFilterArg,
    groupBy: (ws) => ({
      key: `${ws.hostId}::${ws.id}`,
      title: ws.title || ws.name || ws.branch || ws.id,
    }),
  });

  const backgroundWsRefs = useWorkspaces({
    hosts: hostFilterArg,
    where: (ws) => ws.background,
  });

  const wsLabelGroups = useWorkspaces({
    hosts: hostFilterArg,
    groupBy: (ws) => ws.labels,
  });

  const agentLabelGroups = useAgents({
    hosts: hostFilterArg,
    groupBy: (ag) => extractAgentLabels(ag.labels),
  });

  const projectRefs = useProjects({
    hosts: hostFilterArg,
  });

  const { wsKeyToProjectKey, wsKeyToProjectName, projectWsCount } = useMemo(() => {
    const toKey = new Map<string, string>();
    const toName = new Map<string, string>();
    const counts = new Map<string, number>();
    for (const g of wsProjectGroups) {
      counts.set(g.key, g.items.length);
      for (const ref of g.items) {
        const wsKey = `${ref.hostId}::${ref.id}`;
        toKey.set(wsKey, g.key);
        toName.set(wsKey, g.title || g.key);
      }
    }
    return { wsKeyToProjectKey: toKey, wsKeyToProjectName: toName, projectWsCount: counts };
  }, [wsProjectGroups]);

  const wsKeyToTitle = useMemo(() => {
    const map = new Map<string, string>();
    for (const g of wsTitleGroups) {
      map.set(g.key, g.title || g.key);
    }
    return map;
  }, [wsTitleGroups]);

  const backgroundWsSet = useMemo(() => {
    const set = new Set<string>();
    for (const ref of backgroundWsRefs) {
      set.add(`${ref.hostId}::${ref.id}`);
    }
    return set;
  }, [backgroundWsRefs]);

  const { wsKeyToLabels, allLabelsWithCount } = useMemo(() => {
    const wsMap = new Map<string, Set<string>>();
    const labelCounts = new Map<string, number>();

    for (const g of wsLabelGroups) {
      if (!g.key) continue;
      labelCounts.set(g.key, (labelCounts.get(g.key) ?? 0) + g.items.length);
      for (const ref of g.items) {
        const wsKey = `${ref.hostId}::${ref.id}`;
        let set = wsMap.get(wsKey);
        if (!set) {
          set = new Set();
          wsMap.set(wsKey, set);
        }
        set.add(g.key);
      }
    }
    for (const g of agentLabelGroups) {
      if (!g.key) continue;
      labelCounts.set(g.key, (labelCounts.get(g.key) ?? 0) + g.items.length);
    }

    const sorted = Array.from(labelCounts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => a.name.localeCompare(b.name));

    return { wsKeyToLabels: wsMap, allLabelsWithCount: sorted };
  }, [agentLabelGroups, wsLabelGroups]);

  const statusBucketLabel = useCallback(
    (bucket: SessionStatusBucket): string => {
      switch (bucket) {
        case "attention":
          return t("sessionStatusAttention");
        case "running":
          return t("sessionStatusRunning");
        case "initializing":
          return t("sessionStatusInitializing");
        case "closed":
          return t("sessionStatusClosed");
        case "idle":
        default:
          return t("sessionStatusIdle");
      }
    },
    [t],
  );

  const searchLower = search.trim().toLowerCase();

  // Layer 2: Filtered + Grouped live AgentRefs matching all Layer 1 filters + search query
  const rawAgentGroups = useAgents({
    hosts: hostFilterArg,
    where: (ag) => {
      const wsKey = `${ag.hostId}::${ag.workspaceId}`;
      if (!filter.showBackground && (ag.background || backgroundWsSet.has(wsKey))) {
        return false;
      }
      if (!agentMatchesShowFilter(ag, filter.show, filter.showClosed)) {
        return false;
      }
      if (filter.projects.length > 0) {
        const projKey = wsKeyToProjectKey.get(wsKey) ?? "";
        const projName = wsKeyToProjectName.get(wsKey) ?? "";
        const projIdOnly = projKey.includes("::") ? projKey.slice(projKey.indexOf("::") + 2) : projKey;
        const matchedProj = filter.projects.some(
          (p) =>
            p === projKey ||
            p === projIdOnly ||
            p.toLowerCase() === projName.toLowerCase(),
        );
        if (!matchedProj) return false;
      }
      if (filter.labels.length > 0) {
        const wsLabels = wsKeyToLabels.get(wsKey);
        const agLabels = extractAgentLabels(ag.labels);
        const matchedLabel = filter.labels.some(
          (lbl) => wsLabels?.has(lbl) || agLabels.includes(lbl),
        );
        if (!matchedLabel) return false;
      }
      if (searchLower) {
        const wsName = wsKeyToTitle.get(wsKey) ?? "";
        const projName = wsKeyToProjectName.get(wsKey) ?? "";
        const hostName = hostLabelMap.get(ag.hostId) ?? ag.hostId;
        const hay = `${ag.title ?? ""} ${ag.id} ${ag.provider} ${ag.model ?? ""} ${ag.cwd} ${wsName} ${projName} ${hostName}`.toLowerCase();
        if (!hay.includes(searchLower)) return false;
      }
      return true;
    },
    orderBy: ["lastActivityAt", "desc"],
    groupBy: (ag) => {
      const wsKey = `${ag.hostId}::${ag.workspaceId}`;
      switch (filter.groupBy) {
        case "project": {
          const pk = wsKeyToProjectKey.get(wsKey) ?? `${ag.hostId}::unknown`;
          return { key: pk, title: wsKeyToProjectName.get(wsKey) || t("sessionGroupUnknown") };
        }
        case "host":
          return {
            key: ag.hostId,
            title: hostLabelMap.get(ag.hostId) || ag.hostId,
          };
        case "workspace":
          return {
            key: wsKey,
            title: wsKeyToTitle.get(wsKey) || ag.workspaceId.slice(0, 8),
          };
        case "none":
          return { key: "__all__", title: "" };
        case "status":
        default: {
          const bucket = getAgentStatusBucket(ag);
          return {
            key: `${STATUS_BUCKET_ORDER[bucket]}:${bucket}`,
            title: statusBucketLabel(bucket),
          };
        }
      }
    },
  });

  const sortedGroups = useMemo(() => {
    const arr = [...rawAgentGroups];
    if (filter.groupBy === "status") {
      arr.sort((a, b) => a.key.localeCompare(b.key));
    } else if (filter.groupBy !== "none") {
      arr.sort((a, b) => (a.title ?? a.key).localeCompare(b.title ?? b.key));
    }
    return arr;
  }, [filter.groupBy, rawAgentGroups]);

  const totalMatches = useMemo(
    () => sortedGroups.reduce((acc, g) => acc + g.items.length, 0),
    [sortedGroups],
  );

  const selectedIds = useMemo(
    () => parseSelectedSessionIds(value, config.multi),
    [config.multi, value],
  );
  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedHostId = String(ctx.state[`${controlKey}_host`] ?? "");

  const primarySelectedRef = useMemo<AgentRef | string>(() => {
    const firstId = selectedIds[0] ?? "";
    if (!firstId) return "";
    for (const g of sortedGroups) {
      for (const ref of g.items) {
        if (ref.id === firstId && (!selectedHostId || ref.hostId === selectedHostId)) {
          return ref;
        }
      }
    }
    return firstId;
  }, [selectedHostId, selectedIds, sortedGroups]);

  const handlePickSession = useCallback(
    (meta: PickedSessionMeta) => {
      if (config.multi) {
        const nextSet = new Set(selectedIds);
        if (nextSet.has(meta.id)) {
          nextSet.delete(meta.id);
        } else {
          nextSet.add(meta.id);
        }
        const nextList = Array.from(nextSet);
        runtimeStore.patchState(bucketKey, {
          [controlKey]: nextList.join(","),
          [`${controlKey}_count`]: nextList.length,
          [`${controlKey}_title`]: meta.title,
          [`${controlKey}_host`]: meta.hostId,
          [`${controlKey}_workspace`]: meta.workspaceId,
          [`${controlKey}_workspace_name`]: meta.workspaceName,
          [`${controlKey}_project`]: meta.projectName,
          [`${controlKey}_provider`]: meta.provider,
          [`${controlKey}_model`]: meta.model,
          [`${controlKey}_status`]: meta.status,
          [`${controlKey}_cwd`]: meta.cwd,
        });
      } else {
        runtimeStore.patchState(bucketKey, {
          [controlKey]: meta.id,
          [`${controlKey}_title`]: meta.title,
          [`${controlKey}_host`]: meta.hostId,
          [`${controlKey}_workspace`]: meta.workspaceId,
          [`${controlKey}_workspace_name`]: meta.workspaceName,
          [`${controlKey}_project`]: meta.projectName,
          [`${controlKey}_provider`]: meta.provider,
          [`${controlKey}_model`]: meta.model,
          [`${controlKey}_status`]: meta.status,
          [`${controlKey}_cwd`]: meta.cwd,
        });
        setSessionModalOpen(false);
        if (config.openOnSelect && (!currentWorkspace || meta.hostId === currentWorkspace.hostId)) {
          workspaceLayout.open({
            panelId: "paseo/agent",
            params: { agentId: meta.id },
          });
          if (compact) workspaceLayout.explorer.hide();
        }
      }
      onSelectChange?.();
    },
    [
      bucketKey,
      compact,
      config.multi,
      config.openOnSelect,
      controlKey,
      currentWorkspace,
      onSelectChange,
      selectedIds,
      workspaceLayout,
    ],
  );

  const handleClearSelection = useCallback(() => {
    runtimeStore.patchState(bucketKey, {
      [controlKey]: "",
      [`${controlKey}_title`]: "",
      [`${controlKey}_host`]: "",
      [`${controlKey}_workspace`]: "",
      [`${controlKey}_workspace_name`]: "",
      [`${controlKey}_project`]: "",
      [`${controlKey}_provider`]: "",
      [`${controlKey}_model`]: "",
      [`${controlKey}_status`]: "",
      [`${controlKey}_cwd`]: "",
      ...(config.multi ? { [`${controlKey}_count`]: 0 } : {}),
    });
    onSelectChange?.();
  }, [bucketKey, config.multi, controlKey, onSelectChange]);

  const handlePickActiveSession = useCallback(() => {
    if (!activeAgent) return;
    handlePickSession({
      id: activeAgent.id,
      hostId: currentWorkspace?.hostId ?? "",
      title: activeAgent.title || activeAgent.model || activeAgent.id.slice(0, 8),
      workspaceId,
      workspaceName: currentWorkspace?.projectDisplayName ?? "",
      projectName: currentWorkspace?.projectDisplayName ?? "",
      provider: activeAgent.provider,
      model: activeAgent.model ?? "",
      status: activeAgent.status,
      cwd: activeAgent.cwd,
    });
  }, [activeAgent, currentWorkspace, handlePickSession, workspaceId]);

  const groupLabelMap: Record<SessionGroupBy, string> = {
    status: t("sessionGroupStatus"),
    project: t("sessionGroupProject"),
    host: t("sessionGroupHost"),
    workspace: t("sessionGroupWorkspace"),
    none: t("sessionGroupNone"),
  };

  const titleLabelMap: Record<SessionTitleMode, string> = {
    title: t("sessionTitleModeTitle"),
    workspace: t("sessionTitleModeWorkspace"),
    model: t("sessionTitleModeModel"),
    path: t("sessionTitleModePath"),
  };

  const showLabelMap: Record<SessionShowFilter, string> = {
    all: t("sessionShowAll"),
    active: t("sessionShowActive"),
    running: t("sessionShowRunning"),
    attention: t("sessionShowAttention"),
    idle: t("sessionShowIdle"),
  };

  const hasCustomFilters =
    filter.show !== "all" ||
    filter.showClosed ||
    filter.hosts.length > 0 ||
    filter.projects.length > 0 ||
    filter.labels.length > 0 ||
    filter.showBackground;

  const activeFilterCount =
    (filter.show !== "all" ? 1 : 0) +
    (filter.showClosed ? 1 : 0) +
    filter.hosts.length +
    filter.projects.length +
    filter.labels.length +
    (filter.showBackground ? 1 : 0);

  const smSize = theme.fontSize?.sm ?? 12;
  const baseSize = theme.fontSize?.base ?? 13;
  const showHostBadges = hosts.length > 1;
  const selectedFallbackTitle = String(ctx.state[`${controlKey}_title`] ?? "");
  const selectedFallbackModel = String(ctx.state[`${controlKey}_model`] ?? "");
  const selectedFallbackProvider = String(ctx.state[`${controlKey}_provider`] ?? "");
  const canJumpSelected =
    !config.multi &&
    selectedIds.length === 1 &&
    (!selectedHostId || !currentWorkspace || selectedHostId === currentWorkspace.hostId);

  const openFilterModal = (initialView: FilterMenuView = "root") => {
    setFilterSubView(initialView);
    setFilterModalOpen(true);
  };

  const toggleInList = (list: string[], item: string): string[] =>
    list.includes(item) ? list.filter((x) => x !== item) : [...list, item];

  const renderSessionListBody = (maxScrollHeight?: number) => {
    const inner = (
      <View style={{ gap: 10 }}>
        {sortedGroups.length === 0 ? (
          <View style={{ paddingVertical: 18, alignItems: "center", gap: 6 }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: smSize }}>
              {t("sessionEmptyMatches")}
            </Text>
            {hasCustomFilters ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => updateFilter(() => defaultFilter)}
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 5,
                  borderRadius: 6,
                  backgroundColor: theme.colors.surface2,
                }}
              >
                <Text style={{ color: theme.colors.accent, fontSize: 11, fontWeight: "600" }}>
                  {t("sessionFilterReset")}
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : (
          sortedGroups.map((group) => (
            <View key={group.key} style={{ gap: 4 }}>
              {filter.groupBy !== "none" ? (
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    paddingHorizontal: 3,
                  }}
                >
                  <Text
                    style={{
                      color: theme.colors.foregroundMuted,
                      fontSize: 11,
                      fontWeight: "600",
                    }}
                    numberOfLines={1}
                  >
                    {group.title || group.key}
                  </Text>
                  <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>
                    {group.items.length}
                  </Text>
                </View>
              ) : null}

              <View style={{ gap: 3 }}>
                {group.items.map((agentRef) => (
                  <SessionOptionRow
                    key={agentRef.key}
                    agentRef={agentRef}
                    titleMode={filter.titleMode}
                    hostLabel={hostLabelMap.get(agentRef.hostId) ?? agentRef.hostId}
                    showHostBadge={showHostBadges}
                    selected={selectedIdSet.has(agentRef.id)}
                    multi={config.multi}
                    theme={theme}
                    onPick={handlePickSession}
                  />
                ))}
              </View>
            </View>
          ))
        )}
      </View>
    );

    if (maxScrollHeight) {
      return (
        <ScrollView
          style={{ maxHeight: maxScrollHeight }}
          contentContainerStyle={{ padding: 8 }}
          nestedScrollEnabled
        >
          {inner}
        </ScrollView>
      );
    }
    return inner;
  };

  // Native Paseo menu row (used in Layer 1 Filter Modal root view, mirroring screenshot)
  const renderNativeFilterRow = (opts: {
    label: string;
    valueText?: string;
    greenDot?: boolean;
    badgeCount?: number;
    hasSubmenu?: boolean;
    checked?: boolean;
    onPress: () => void;
  }) => (
    <Pressable
      accessibilityRole="button"
      onPress={opts.onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        paddingHorizontal: 14,
        paddingVertical: 12,
        backgroundColor: pressed ? theme.colors.surface2 : "transparent",
      })}
    >
      <Text style={{ color: theme.colors.foreground, fontSize: baseSize, fontWeight: "400" }}>
        {opts.label}
      </Text>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        {opts.valueText ? (
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: smSize }}>
            {opts.valueText}
          </Text>
        ) : null}
        {opts.badgeCount && opts.badgeCount > 0 ? (
          <View
            style={{
              paddingHorizontal: 6,
              paddingVertical: 1,
              borderRadius: 999,
              backgroundColor: `${theme.colors.accent}22`,
            }}
          >
            <Text style={{ color: theme.colors.accent, fontSize: 10, fontWeight: "600" }}>
              {opts.badgeCount}
            </Text>
          </View>
        ) : null}
        {opts.greenDot ? (
          <View
            style={{
              width: 8,
              height: 8,
              borderRadius: 999,
              backgroundColor: theme.colors.statusSuccess,
            }}
          />
        ) : null}
        {opts.checked !== undefined ? (
          <Icon
            name={opts.checked ? "Check" : "Square"}
            size={15}
            color={opts.checked ? theme.colors.accent : theme.colors.foregroundMuted}
          />
        ) : null}
        {opts.hasSubmenu ? (
          <Icon name="ChevronRight" size={14} color={theme.colors.foregroundMuted} />
        ) : null}
      </View>
    </Pressable>
  );

  const renderFilterSubHeader = (titleText: string) => (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingBottom: 8,
        borderBottomWidth: 1,
        borderBottomColor: theme.colors.border,
      }}
    >
      <Pressable
        accessibilityRole="button"
        onPress={() => setFilterSubView("root")}
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 3,
          paddingHorizontal: 6,
          paddingVertical: 4,
          borderRadius: 6,
          backgroundColor: theme.colors.surface2,
        }}
      >
        <Icon name="ChevronLeft" size={13} color={theme.colors.foreground} />
        <Text style={{ color: theme.colors.foreground, fontSize: 11, fontWeight: "500" }}>
          {t("sessionFilterBack")}
        </Text>
      </Pressable>
      <Text style={{ color: theme.colors.foreground, fontSize: baseSize, fontWeight: "600" }}>
        {titleText}
      </Text>
    </View>
  );

  const hasOnlineHost = hosts.some((h) => h.status === "online");

  return (
    <View style={{ gap: 5 }}>
      {/* Control Label Header */}
      {label ? (
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{label}</Text>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>
            {t("sessionMatchCount", { count: totalMatches })}
          </Text>
        </View>
      ) : null}

      {/* Unified Two-Layer Control Card */}
      <View
        style={{
          borderRadius: 10,
          backgroundColor: theme.colors.surface0,
          borderWidth: 1,
          borderColor: theme.colors.border,
          overflow: "hidden",
        }}
      >
        {/* LAYER 1: Paseo-native Filter Bar */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("sessionFilterTitle")}
          onPress={() => openFilterModal("root")}
          style={({ pressed }) => ({
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 6,
            paddingHorizontal: 9,
            paddingVertical: 7,
            backgroundColor: pressed ? theme.colors.surface2 : `${theme.colors.surface1}aa`,
            borderBottomWidth: 1,
            borderBottomColor: theme.colors.border,
          })}
        >
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 5, flex: 1 }}>
            <Icon name="SlidersHorizontal" size={12} color={theme.colors.accent} />
            <Text style={{ color: theme.colors.foreground, fontSize: 11, fontWeight: "600" }}>
              {groupLabelMap[filter.groupBy]}
            </Text>
            {filter.show !== "all" ? (
              <View
                style={{
                  paddingHorizontal: 5,
                  paddingVertical: 1,
                  borderRadius: 999,
                  backgroundColor: `${theme.colors.accent}20`,
                }}
              >
                <Text style={{ color: theme.colors.accent, fontSize: 10, fontWeight: "600" }}>
                  {showLabelMap[filter.show]}
                </Text>
              </View>
            ) : null}
            {filter.hosts.length > 0 ? (
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 3,
                  paddingHorizontal: 5,
                  paddingVertical: 1,
                  borderRadius: 999,
                  backgroundColor: `${theme.colors.statusSuccess}20`,
                }}
              >
                <View
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: 999,
                    backgroundColor: theme.colors.statusSuccess,
                  }}
                />
                <Text style={{ color: theme.colors.statusSuccess, fontSize: 10, fontWeight: "600" }}>
                  {filter.hosts.length === 1
                    ? (hostLabelMap.get(filter.hosts[0]) ?? filter.hosts[0])
                    : `${t("sessionFilterHost")} ${filter.hosts.length}`}
                </Text>
              </View>
            ) : null}
            {filter.projects.length > 0 ? (
              <View
                style={{
                  paddingHorizontal: 5,
                  paddingVertical: 1,
                  borderRadius: 999,
                  backgroundColor: `${theme.colors.accent}20`,
                }}
              >
                <Text style={{ color: theme.colors.accent, fontSize: 10, fontWeight: "600" }}>
                  {`${t("sessionFilterProject")} ${filter.projects.length}`}
                </Text>
              </View>
            ) : null}
            {filter.labels.length > 0 ? (
              <View
                style={{
                  paddingHorizontal: 5,
                  paddingVertical: 1,
                  borderRadius: 999,
                  backgroundColor: `${theme.colors.accent}20`,
                }}
              >
                <Text style={{ color: theme.colors.accent, fontSize: 10, fontWeight: "600" }}>
                  {`${t("sessionFilterLabels")} ${filter.labels.length}`}
                </Text>
              </View>
            ) : null}
            {filter.showBackground ? (
              <View
                style={{
                  paddingHorizontal: 5,
                  paddingVertical: 1,
                  borderRadius: 999,
                  backgroundColor: theme.colors.surface2,
                }}
              >
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>
                  {t("sessionFilterBgShort")}
                </Text>
              </View>
            ) : null}
          </View>

          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <View
              style={{
                paddingHorizontal: 5,
                paddingVertical: 1,
                borderRadius: 999,
                backgroundColor: theme.colors.surface2,
              }}
            >
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10, fontWeight: "600" }}>
                {totalMatches}
              </Text>
            </View>
            <Icon name="ChevronRight" size={13} color={theme.colors.foregroundMuted} />
          </View>
        </Pressable>

        {/* LAYER 2: Concrete Session Picker (either compact trigger + modal OR inline grouped list) */}
        {config.inline ? (
          <View>
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                paddingHorizontal: 9,
                paddingVertical: 6,
                borderBottomWidth: 1,
                borderBottomColor: `${theme.colors.border}88`,
              }}
            >
              <Icon name="Search" size={12} color={theme.colors.foregroundMuted} />
              <TextInput
                value={search}
                onChangeText={setSearch}
                placeholder={placeholder || t("sessionSearchPlaceholder")}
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
                  <Icon name="X" size={12} color={theme.colors.foregroundMuted} />
                </Pressable>
              ) : null}
              {selectedIds.length > 0 ? (
                <Pressable accessibilityRole="button" onPress={handleClearSelection}>
                  <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10 }}>
                    {t("sessionClearSelection")}
                  </Text>
                </Pressable>
              ) : null}
            </View>
            {renderSessionListBody(config.maxHeight ?? 240)}
          </View>
        ) : (
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={label || t("sessionPickerTitle")}
              onPress={() => {
                setSearch("");
                setSessionModalOpen(true);
              }}
              style={({ pressed }) => ({
                flex: 1,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
                paddingHorizontal: 10,
                paddingVertical: 8,
                backgroundColor: pressed ? theme.colors.surface2 : "transparent",
              })}
            >
              {config.multi && selectedIds.length > 1 ? (
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1 }}>
                  <Icon name="Layers" size={14} color={theme.colors.accent} />
                  <Text
                    style={{ color: theme.colors.foreground, fontSize: smSize, fontWeight: "600" }}
                  >
                    {t("sessionSelectedMulti", { count: selectedIds.length })}
                  </Text>
                </View>
              ) : (
                <SelectedSessionSummary
                  selectedRef={primarySelectedRef}
                  selectedId={selectedIds[0] ?? ""}
                  fallbackTitle={selectedFallbackTitle}
                  fallbackModel={selectedFallbackModel}
                  fallbackProvider={selectedFallbackProvider}
                  titleMode={filter.titleMode}
                  placeholder={placeholder || t("sessionPickerPlaceholder")}
                  theme={theme}
                />
              )}
              <Icon name="ChevronDown" size={14} color={theme.colors.foregroundMuted} />
            </Pressable>

            {canJumpSelected ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("chatOpenInMain")}
                onPress={() => {
                  workspaceLayout.open({
                    panelId: "paseo/agent",
                    params: { agentId: selectedIds[0] },
                  });
                  if (compact) workspaceLayout.explorer.hide();
                }}
                style={{
                  paddingHorizontal: 9,
                  paddingVertical: 10,
                  borderLeftWidth: 1,
                  borderLeftColor: theme.colors.border,
                }}
              >
                <Icon name="ExternalLink" size={13} color={theme.colors.foregroundMuted} />
              </Pressable>
            ) : null}
          </View>
        )}
      </View>

      {/* LAYER 1 MODAL: Paseo-native Hierarchical Filter Menu (mirrors native sidebar filter) */}
      <Modal
        title={t("sessionFilterTitle")}
        icon={<Icon name="SlidersHorizontal" size={16} color={theme.colors.accent} />}
        open={filterModalOpen}
        onOpenChange={(open) => {
          setFilterModalOpen(open);
          if (!open) setFilterSubView("root");
        }}
      >
        <Modal.Content contentContainerStyle={{ padding: 14, gap: 12 }}>
          {filterSubView === "root" ? (
            <View
              style={{
                borderRadius: 12,
                backgroundColor: theme.colors.surface1,
                borderWidth: 1,
                borderColor: theme.colors.border,
                overflow: "hidden",
              }}
            >
              {/* Section 1: 分组 / 标题 / 显示 */}
              {renderNativeFilterRow({
                label: t("sessionFilterGroup"),
                valueText: groupLabelMap[filter.groupBy],
                hasSubmenu: true,
                onPress: () => setFilterSubView("group"),
              })}
              {renderNativeFilterRow({
                label: t("sessionFilterTitleMode"),
                valueText: titleLabelMap[filter.titleMode],
                hasSubmenu: true,
                onPress: () => setFilterSubView("title"),
              })}
              {renderNativeFilterRow({
                label: t("sessionFilterShow"),
                valueText:
                  filter.show !== "all" || filter.showClosed
                    ? `${showLabelMap[filter.show]}${filter.showClosed ? "+" : ""}`
                    : undefined,
                hasSubmenu: true,
                onPress: () => setFilterSubView("show"),
              })}

              {/* Divider */}
              <View style={{ height: 1, backgroundColor: theme.colors.border }} />

              {/* Section 2: 主机 / 项目 */}
              {renderNativeFilterRow({
                label: t("sessionFilterHost"),
                greenDot: filter.hosts.length > 0 || hasOnlineHost,
                badgeCount: filter.hosts.length,
                hasSubmenu: true,
                onPress: () => setFilterSubView("host"),
              })}
              {renderNativeFilterRow({
                label: t("sessionFilterProject"),
                badgeCount: filter.projects.length,
                hasSubmenu: true,
                onPress: () => setFilterSubView("project"),
              })}

              {/* Divider */}
              <View style={{ height: 1, backgroundColor: theme.colors.border }} />

              {/* Section 3: 标签 */}
              {renderNativeFilterRow({
                label: t("sessionFilterLabels"),
                badgeCount: filter.labels.length,
                hasSubmenu: true,
                onPress: () => setFilterSubView("label"),
              })}

              {/* Divider */}
              <View style={{ height: 1, backgroundColor: theme.colors.border }} />

              {/* Section 4: 显示后台工作区 */}
              {renderNativeFilterRow({
                label: t("sessionFilterShowBackground"),
                checked: filter.showBackground,
                onPress: () =>
                  updateFilter((prev) => ({ ...prev, showBackground: !prev.showBackground })),
              })}
            </View>
          ) : filterSubView === "group" ? (
            <View style={{ gap: 8 }}>
              {renderFilterSubHeader(t("sessionFilterGroup"))}
              {(["status", "project", "host", "workspace", "none"] as SessionGroupBy[]).map((g) => {
                const active = filter.groupBy === g;
                return (
                  <Pressable
                    key={g}
                    accessibilityRole="button"
                    onPress={() => {
                      updateFilter((prev) => ({ ...prev, groupBy: g }));
                      setFilterSubView("root");
                    }}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      paddingHorizontal: 11,
                      paddingVertical: 10,
                      borderRadius: 8,
                      backgroundColor: active ? `${theme.colors.accent}1c` : theme.colors.surface1,
                      borderWidth: 1,
                      borderColor: active ? `${theme.colors.accent}66` : theme.colors.border,
                    }}
                  >
                    <Text
                      style={{
                        color: active ? theme.colors.accent : theme.colors.foreground,
                        fontSize: smSize,
                        fontWeight: active ? "600" : "500",
                      }}
                    >
                      {groupLabelMap[g]}
                    </Text>
                    {active ? <Icon name="Check" size={14} color={theme.colors.accent} /> : null}
                  </Pressable>
                );
              })}
            </View>
          ) : filterSubView === "title" ? (
            <View style={{ gap: 8 }}>
              {renderFilterSubHeader(t("sessionFilterTitleMode"))}
              {(["title", "workspace", "model", "path"] as SessionTitleMode[]).map((tm) => {
                const active = filter.titleMode === tm;
                return (
                  <Pressable
                    key={tm}
                    accessibilityRole="button"
                    onPress={() => {
                      updateFilter((prev) => ({ ...prev, titleMode: tm }));
                      setFilterSubView("root");
                    }}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      paddingHorizontal: 11,
                      paddingVertical: 10,
                      borderRadius: 8,
                      backgroundColor: active ? `${theme.colors.accent}1c` : theme.colors.surface1,
                      borderWidth: 1,
                      borderColor: active ? `${theme.colors.accent}66` : theme.colors.border,
                    }}
                  >
                    <Text
                      style={{
                        color: active ? theme.colors.accent : theme.colors.foreground,
                        fontSize: smSize,
                        fontWeight: active ? "600" : "500",
                      }}
                    >
                      {titleLabelMap[tm]}
                    </Text>
                    {active ? <Icon name="Check" size={14} color={theme.colors.accent} /> : null}
                  </Pressable>
                );
              })}
            </View>
          ) : filterSubView === "show" ? (
            <View style={{ gap: 8 }}>
              {renderFilterSubHeader(t("sessionFilterShow"))}
              {(["all", "active", "running", "attention", "idle"] as SessionShowFilter[]).map(
                (sh) => {
                  const active = filter.show === sh;
                  return (
                    <Pressable
                      key={sh}
                      accessibilityRole="button"
                      onPress={() => updateFilter((prev) => ({ ...prev, show: sh }))}
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        justifyContent: "space-between",
                        paddingHorizontal: 11,
                        paddingVertical: 10,
                        borderRadius: 8,
                        backgroundColor: active
                          ? `${theme.colors.accent}1c`
                          : theme.colors.surface1,
                        borderWidth: 1,
                        borderColor: active ? `${theme.colors.accent}66` : theme.colors.border,
                      }}
                    >
                      <Text
                        style={{
                          color: active ? theme.colors.accent : theme.colors.foreground,
                          fontSize: smSize,
                          fontWeight: active ? "600" : "500",
                        }}
                      >
                        {showLabelMap[sh]}
                      </Text>
                      {active ? <Icon name="Check" size={14} color={theme.colors.accent} /> : null}
                    </Pressable>
                  );
                },
              )}
              <View style={{ height: 1, backgroundColor: theme.colors.border, marginVertical: 2 }} />
              <Pressable
                accessibilityRole="button"
                onPress={() =>
                  updateFilter((prev) => ({ ...prev, showClosed: !prev.showClosed }))
                }
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  paddingHorizontal: 11,
                  paddingVertical: 10,
                  borderRadius: 8,
                  backgroundColor: theme.colors.surface1,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                }}
              >
                <Text style={{ color: theme.colors.foreground, fontSize: smSize }}>
                  {t("sessionFilterShowClosed")}
                </Text>
                <Icon
                  name={filter.showClosed ? "CheckSquare" : "Square"}
                  size={15}
                  color={filter.showClosed ? theme.colors.accent : theme.colors.foregroundMuted}
                />
              </Pressable>
            </View>
          ) : filterSubView === "host" ? (
            <View style={{ gap: 8 }}>
              {renderFilterSubHeader(t("sessionFilterHost"))}
              <Pressable
                accessibilityRole="button"
                onPress={() => updateFilter((prev) => ({ ...prev, hosts: [] }))}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  paddingHorizontal: 11,
                  paddingVertical: 9,
                  borderRadius: 8,
                  backgroundColor:
                    filter.hosts.length === 0 ? `${theme.colors.accent}1c` : theme.colors.surface1,
                  borderWidth: 1,
                  borderColor:
                    filter.hosts.length === 0 ? `${theme.colors.accent}66` : theme.colors.border,
                }}
              >
                <Text
                  style={{
                    color:
                      filter.hosts.length === 0 ? theme.colors.accent : theme.colors.foreground,
                    fontSize: smSize,
                    fontWeight: filter.hosts.length === 0 ? "600" : "500",
                  }}
                >
                  {t("sessionFilterAllHosts")}
                </Text>
                {filter.hosts.length === 0 ? (
                  <Icon name="Check" size={14} color={theme.colors.accent} />
                ) : null}
              </Pressable>
              {hosts.map((h) => {
                const active = filter.hosts.includes(h.serverId);
                const statusColor =
                  h.status === "online"
                    ? theme.colors.statusSuccess
                    : h.status === "connecting"
                      ? theme.colors.statusWarning
                      : theme.colors.foregroundMuted;
                return (
                  <Pressable
                    key={h.serverId}
                    accessibilityRole="button"
                    onPress={() =>
                      updateFilter((prev) => ({
                        ...prev,
                        hosts: toggleInList(prev.hosts, h.serverId),
                      }))
                    }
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
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
                      <View
                        style={{
                          width: 8,
                          height: 8,
                          borderRadius: 999,
                          backgroundColor: statusColor,
                        }}
                      />
                      <Text
                        style={{
                          color: active ? theme.colors.accent : theme.colors.foreground,
                          fontSize: smSize,
                          fontWeight: active ? "600" : "500",
                          flex: 1,
                        }}
                        numberOfLines={1}
                      >
                        {h.label || h.serverId}
                      </Text>
                    </View>
                    {active ? <Icon name="Check" size={14} color={theme.colors.accent} /> : null}
                  </Pressable>
                );
              })}
            </View>
          ) : filterSubView === "project" ? (
            <View style={{ gap: 6 }}>
              {renderFilterSubHeader(t("sessionFilterProject"))}
              <Pressable
                accessibilityRole="button"
                onPress={() => updateFilter((prev) => ({ ...prev, projects: [] }))}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  paddingHorizontal: 11,
                  paddingVertical: 9,
                  borderRadius: 8,
                  backgroundColor:
                    filter.projects.length === 0
                      ? `${theme.colors.accent}1c`
                      : theme.colors.surface1,
                  borderWidth: 1,
                  borderColor:
                    filter.projects.length === 0 ? `${theme.colors.accent}66` : theme.colors.border,
                }}
              >
                <Text
                  style={{
                    color:
                      filter.projects.length === 0 ? theme.colors.accent : theme.colors.foreground,
                    fontSize: smSize,
                    fontWeight: filter.projects.length === 0 ? "600" : "500",
                  }}
                >
                  {t("sessionFilterAllProjects")}
                </Text>
                {filter.projects.length === 0 ? (
                  <Icon name="Check" size={14} color={theme.colors.accent} />
                ) : null}
              </Pressable>
              {projectRefs.length === 0 ? (
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: smSize, padding: 6 }}>
                  {t("sessionNoProjects")}
                </Text>
              ) : (
                projectRefs.map((ref) => {
                  const pk = `${ref.hostId}::${ref.id}`;
                  return (
                    <ProjectFilterRow
                      key={ref.key}
                      projectRef={ref}
                      hostLabel={hostLabelMap.get(ref.hostId) ?? ref.hostId}
                      showHost={showHostBadges}
                      count={projectWsCount.get(pk) ?? 0}
                      selected={filter.projects.includes(pk) || filter.projects.includes(ref.id)}
                      theme={theme}
                      onToggle={(key) =>
                        updateFilter((prev) => ({
                          ...prev,
                          projects: toggleInList(prev.projects, key),
                        }))
                      }
                    />
                  );
                })
              )}
            </View>
          ) : (
            <View style={{ gap: 6 }}>
              {renderFilterSubHeader(t("sessionFilterLabels"))}
              <Pressable
                accessibilityRole="button"
                onPress={() => updateFilter((prev) => ({ ...prev, labels: [] }))}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  paddingHorizontal: 11,
                  paddingVertical: 9,
                  borderRadius: 8,
                  backgroundColor:
                    filter.labels.length === 0 ? `${theme.colors.accent}1c` : theme.colors.surface1,
                  borderWidth: 1,
                  borderColor:
                    filter.labels.length === 0 ? `${theme.colors.accent}66` : theme.colors.border,
                }}
              >
                <Text
                  style={{
                    color:
                      filter.labels.length === 0 ? theme.colors.accent : theme.colors.foreground,
                    fontSize: smSize,
                    fontWeight: filter.labels.length === 0 ? "600" : "500",
                  }}
                >
                  {t("sessionFilterAllLabels")}
                </Text>
                {filter.labels.length === 0 ? (
                  <Icon name="Check" size={14} color={theme.colors.accent} />
                ) : null}
              </Pressable>
              {allLabelsWithCount.length === 0 ? (
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: smSize, padding: 6 }}>
                  {t("sessionNoLabels")}
                </Text>
              ) : (
                allLabelsWithCount.map((item) => {
                  const active = filter.labels.includes(item.name);
                  return (
                    <Pressable
                      key={item.name}
                      accessibilityRole="button"
                      onPress={() =>
                        updateFilter((prev) => ({
                          ...prev,
                          labels: toggleInList(prev.labels, item.name),
                        }))
                      }
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        justifyContent: "space-between",
                        paddingHorizontal: 11,
                        paddingVertical: 9,
                        borderRadius: 8,
                        backgroundColor: active
                          ? `${theme.colors.accent}1c`
                          : theme.colors.surface1,
                        borderWidth: 1,
                        borderColor: active ? `${theme.colors.accent}66` : theme.colors.border,
                      }}
                    >
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1 }}>
                        <Icon name="Tag" size={12} color={theme.colors.foregroundMuted} />
                        <Text
                          style={{
                            color: active ? theme.colors.accent : theme.colors.foreground,
                            fontSize: smSize,
                            fontWeight: active ? "600" : "500",
                            flex: 1,
                          }}
                          numberOfLines={1}
                        >
                          {item.name}
                        </Text>
                      </View>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
                          {item.count}
                        </Text>
                        {active ? <Icon name="Check" size={14} color={theme.colors.accent} /> : null}
                      </View>
                    </Pressable>
                  );
                })
              )}
            </View>
          )}

          {/* Footer: match summary + reset + jump to Layer 2 */}
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              paddingTop: 4,
            }}
          >
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
              {t("sessionMatchCount", { count: totalMatches })}
            </Text>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              {hasCustomFilters ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => updateFilter(() => defaultFilter)}
                  style={{
                    paddingHorizontal: 10,
                    paddingVertical: 6,
                    borderRadius: 7,
                    backgroundColor: theme.colors.surface2,
                  }}
                >
                  <Text style={{ color: theme.colors.foreground, fontSize: smSize }}>
                    {t("sessionFilterReset")}
                  </Text>
                </Pressable>
              ) : null}
              {!config.inline ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    setFilterModalOpen(false);
                    setSearch("");
                    setSessionModalOpen(true);
                  }}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 4,
                    paddingHorizontal: 11,
                    paddingVertical: 6,
                    borderRadius: 7,
                    backgroundColor: theme.colors.accent,
                  }}
                >
                  <Text
                    style={{
                      color: theme.colors.accentForeground,
                      fontSize: smSize,
                      fontWeight: "600",
                    }}
                  >
                    {t("sessionPickNow")}
                  </Text>
                  <Icon name="ArrowRight" size={13} color={theme.colors.accentForeground} />
                </Pressable>
              ) : null}
            </View>
          </View>
        </Modal.Content>
      </Modal>

      {/* LAYER 2 MODAL: Concrete Session Picker (when inline=false) */}
      {!config.inline ? (
        <Modal
          title={label || t("sessionPickerTitle")}
          icon={<Icon name="MessageSquare" size={16} color={theme.colors.accent} />}
          open={sessionModalOpen}
          onOpenChange={setSessionModalOpen}
        >
          <Modal.Content contentContainerStyle={{ padding: 14, gap: 10 }}>
            {/* Search + Layer 1 Filter shortcut */}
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
                  placeholder={t("sessionSearchPlaceholder")}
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
                accessibilityLabel={t("sessionFilterTitle")}
                onPress={() => {
                  setSessionModalOpen(false);
                  openFilterModal("root");
                }}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                  paddingHorizontal: 9,
                  paddingVertical: 7,
                  borderRadius: 8,
                  backgroundColor:
                    activeFilterCount > 0 ? `${theme.colors.accent}20` : theme.colors.surface1,
                  borderWidth: 1,
                  borderColor:
                    activeFilterCount > 0 ? `${theme.colors.accent}66` : theme.colors.border,
                }}
              >
                <Icon
                  name="SlidersHorizontal"
                  size={13}
                  color={
                    activeFilterCount > 0 ? theme.colors.accent : theme.colors.foregroundMuted
                  }
                />
                {activeFilterCount > 0 ? (
                  <Text style={{ color: theme.colors.accent, fontSize: 11, fontWeight: "600" }}>
                    {activeFilterCount}
                  </Text>
                ) : null}
              </Pressable>
            </View>

            {/* Quick actions row: Use active session / Clear */}
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
              {activeAgent ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={handlePickActiveSession}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 4,
                    paddingHorizontal: 8,
                    paddingVertical: 4,
                    borderRadius: 999,
                    backgroundColor: theme.colors.surface1,
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                  }}
                >
                  <Icon name="Crosshair" size={11} color={theme.colors.accent} />
                  <Text style={{ color: theme.colors.foreground, fontSize: 11 }}>
                    {t("sessionUseActive")}
                  </Text>
                </Pressable>
              ) : null}
              {selectedIds.length > 0 ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={handleClearSelection}
                  style={{
                    paddingHorizontal: 8,
                    paddingVertical: 4,
                    borderRadius: 999,
                    backgroundColor: theme.colors.surface1,
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                  }}
                >
                  <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
                    {t("sessionClearSelection")}
                  </Text>
                </Pressable>
              ) : null}
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, marginLeft: "auto" }}>
                {`${groupLabelMap[filter.groupBy]} · ${t("sessionMatchCount", { count: totalMatches })}`}
              </Text>
            </View>

            {renderSessionListBody()}

            {config.multi ? (
              <View style={{ flexDirection: "row", justifyContent: "flex-end", paddingTop: 4 }}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setSessionModalOpen(false)}
                  style={{
                    paddingHorizontal: 14,
                    paddingVertical: 7,
                    borderRadius: 7,
                    backgroundColor: theme.colors.accent,
                  }}
                >
                  <Text
                    style={{
                      color: theme.colors.accentForeground,
                      fontSize: smSize,
                      fontWeight: "600",
                    }}
                  >
                    {t("sessionDoneMulti", { count: selectedIds.length })}
                  </Text>
                </Pressable>
              </View>
            ) : null}
          </Modal.Content>
        </Modal>
      ) : null}
    </View>
  );
}
