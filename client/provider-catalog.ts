import type { PluginPaseoApi } from "@getpaseo/plugin/client";
import type {
  AgentMode,
  AgentModelDefinition,
  ProviderSnapshotEntry,
} from "@getpaseo/protocol/agent-types";
import { useCallback, useEffect, useState } from "react";

export interface PaseoAgentProfileSummary {
  id: string;
  name: string;
  icon?: string;
  color?: string;
  provider: string;
  model?: string;
  modeId?: string;
  thinkingOptionId?: string;
}

export interface ProviderCatalogState {
  entries: ProviderSnapshotEntry[];
  profiles: PaseoAgentProfileSummary[];
  loading: boolean;
  refreshing: boolean;
  error: string | null;
}

interface CachedCatalog {
  entries: ProviderSnapshotEntry[];
  profiles: PaseoAgentProfileSummary[];
  fetchedAt: number;
}

const catalogCache = new Map<string, CachedCatalog>();
const CACHE_TTL_MS = 60_000;

function extractProfilesFromConfig(rawConfig: unknown): PaseoAgentProfileSummary[] {
  if (!rawConfig || typeof rawConfig !== "object") return [];
  const cfg = rawConfig as Record<string, unknown>;
  const candidates =
    (Array.isArray(cfg.agentProfiles) ? cfg.agentProfiles : null) ??
    (cfg.daemon &&
    typeof cfg.daemon === "object" &&
    Array.isArray((cfg.daemon as Record<string, unknown>).agentProfiles)
      ? ((cfg.daemon as Record<string, unknown>).agentProfiles as unknown[])
      : null) ??
    [];

  const out: PaseoAgentProfileSummary[] = [];
  for (const item of candidates) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.id !== "string" || typeof rec.name !== "string" || typeof rec.provider !== "string") {
      continue;
    }
    out.push({
      id: rec.id,
      name: rec.name,
      icon: typeof rec.icon === "string" ? rec.icon : undefined,
      color: typeof rec.color === "string" ? rec.color : undefined,
      provider: rec.provider,
      model: typeof rec.model === "string" ? rec.model : undefined,
      modeId: typeof rec.modeId === "string" ? rec.modeId : undefined,
      thinkingOptionId:
        typeof rec.thinkingOptionId === "string" ? rec.thinkingOptionId : undefined,
    });
  }
  return out;
}

export function formatProviderModelId(provider: string, model: string): string {
  const p = provider.trim();
  const m = model.trim();
  if (!p) return m;
  if (!m) return p;
  if (m.startsWith(`${p}/`)) return m;
  return `${p}/${m}`;
}

export function parseProviderModelSelection(
  raw: string,
  entries: ReadonlyArray<ProviderSnapshotEntry>,
  fallbackProvider?: string | null,
): { provider: string; model: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { provider: fallbackProvider?.trim() ?? "", model: "" };
  }

  const slashIdx = trimmed.indexOf("/");
  if (slashIdx > 0) {
    const maybeProvider = trimmed.slice(0, slashIdx);
    const maybeModel = trimmed.slice(slashIdx + 1);
    if (entries.some((e) => e.provider === maybeProvider)) {
      return { provider: maybeProvider, model: maybeModel };
    }
  }

  // Exact match against any model ID in catalog (handles model IDs containing `/` like `mlx-serve/deepseek-...`)
  for (const entry of entries) {
    if (entry.models?.some((m) => m.id === trimmed)) {
      return { provider: entry.provider, model: trimmed };
    }
  }

  if (fallbackProvider && fallbackProvider.trim()) {
    return { provider: fallbackProvider.trim(), model: trimmed };
  }

  if (slashIdx > 0 && slashIdx < trimmed.length - 1) {
    return {
      provider: trimmed.slice(0, slashIdx),
      model: trimmed.slice(slashIdx + 1),
    };
  }

  // Matches a bare provider ID
  if (entries.some((e) => e.provider === trimmed)) {
    return { provider: trimmed, model: "" };
  }

  return { provider: "", model: trimmed };
}

export function findProviderAndModel(
  entries: ReadonlyArray<ProviderSnapshotEntry>,
  provider: string,
  modelId: string,
): {
  entry?: ProviderSnapshotEntry;
  model?: AgentModelDefinition;
  modes: AgentMode[];
} {
  const entry = entries.find((e) => e.provider === provider);
  if (!entry) return { modes: [] };
  const model = entry.models?.find((m) => m.id === modelId);
  return {
    entry,
    model,
    modes: entry.modes ?? [],
  };
}

export function formatContextWindow(tokens?: number): string | null {
  if (!tokens || !Number.isFinite(tokens) || tokens <= 0) return null;
  if (tokens >= 1_000_000) {
    const m = tokens / 1_000_000;
    return `${Number.isInteger(m) ? m : m.toFixed(1)}M`;
  }
  if (tokens >= 1_000) {
    return `${Math.round(tokens / 1_000)}K`;
  }
  return String(tokens);
}

export function partitionProviderModels(entry: ProviderSnapshotEntry): {
  primary: AgentModelDefinition[];
  more: AgentModelDefinition[];
} {
  const selectable = (entry.models ?? []).filter((m) => m.isSelectable !== false);
  if (selectable.length === 0) return { primary: [], more: [] };

  const shown = entry.shownModels?.filter(Boolean) ?? [];
  if (shown.length > 0) {
    const byId = new Map<string, AgentModelDefinition>();
    for (const m of selectable) byId.set(m.id, m);
    const primary: AgentModelDefinition[] = [];
    const seen = new Set<string>();
    for (const id of shown) {
      const m = byId.get(id);
      if (m && !seen.has(m.id)) {
        primary.push(m);
        seen.add(m.id);
      }
    }
    const more = selectable.filter((m) => !seen.has(m.id));
    if (primary.length > 0) {
      return { primary, more };
    }
  }

  const nonLegacy = selectable.filter((m) => !m.legacy);
  const legacy = selectable.filter((m) => Boolean(m.legacy));
  if (nonLegacy.length > 0) {
    return { primary: nonLegacy, more: legacy };
  }
  return { primary: selectable, more: [] };
}

export function pickDefaultProviderModel(
  entries: ReadonlyArray<ProviderSnapshotEntry>,
  providerWhitelist?: ReadonlyArray<string>,
): { provider: string; model: string; thinking?: string; mode?: string } | null {
  const allowSet =
    providerWhitelist && providerWhitelist.length > 0
      ? new Set(providerWhitelist.map((s) => s.toLowerCase()))
      : null;

  const readyEntries = entries.filter(
    (e) =>
      e.enabled &&
      e.status === "ready" &&
      (!allowSet || allowSet.has(e.provider.toLowerCase())),
  );

  for (const entry of readyEntries) {
    const { primary, more } = partitionProviderModels(entry);
    const all = [...primary, ...more];
    const picked = all.find((m) => m.isDefault) ?? primary[0] ?? all[0];
    if (picked) {
      const defaultThinking =
        picked.defaultThinkingOptionId ??
        picked.thinkingOptions?.find((o) => o.isDefault)?.id;
      return {
        provider: entry.provider,
        model: picked.id,
        thinking: defaultThinking,
        mode: entry.defaultModeId ?? undefined,
      };
    }
  }
  return null;
}

export function usePaseoProviderCatalog(
  paseo: PluginPaseoApi,
  cwd: string,
  enabled: boolean,
): ProviderCatalogState & { refresh: () => Promise<void> } {
  const cacheKey = cwd || "__default__";
  const initialCached = enabled ? catalogCache.get(cacheKey) : undefined;

  const [entries, setEntries] = useState<ProviderSnapshotEntry[]>(
    initialCached?.entries ?? [],
  );
  const [profiles, setProfiles] = useState<PaseoAgentProfileSummary[]>(
    initialCached?.profiles ?? [],
  );
  const [loading, setLoading] = useState<boolean>(
    enabled && !initialCached,
  );
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadSnapshot = useCallback(
    async (forceRefresh = false) => {
      if (!enabled) return;
      if (forceRefresh) {
        setRefreshing(true);
      } else if (!catalogCache.get(cacheKey)) {
        setLoading(true);
      }
      setError(null);
      try {
        const [rawSnap, cfgRes] = await Promise.all([
          forceRefresh
            ? paseo.providers.refresh({ cwd: cwd || undefined })
            : paseo.providers.snapshot({ cwd: cwd || undefined }),
          paseo.config.get().catch(() => null),
        ]);
        const resolvedSnap =
          "entries" in rawSnap
            ? rawSnap
            : await paseo.providers.snapshot({ cwd: cwd || undefined });
        const nextEntries = resolvedSnap.entries ?? [];
        const nextProfiles = cfgRes ? extractProfilesFromConfig(cfgRes.config) : [];
        catalogCache.set(cacheKey, {
          entries: nextEntries,
          profiles: nextProfiles,
          fetchedAt: Date.now(),
        });
        setEntries(nextEntries);
        setProfiles(nextProfiles);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [cacheKey, cwd, enabled, paseo],
  );

  useEffect(() => {
    if (!enabled) return;
    const cached = catalogCache.get(cacheKey);
    if (cached) {
      setEntries(cached.entries);
      setProfiles(cached.profiles);
      setLoading(false);
      if (Date.now() - cached.fetchedAt > CACHE_TTL_MS) {
        void loadSnapshot(false);
      }
    } else {
      void loadSnapshot(false);
    }

    let unsubscribe: (() => void) | null = null;
    try {
      unsubscribe = paseo.providers.subscribe((update) => {
        if (!update?.entries) return;
        const prev = catalogCache.get(cacheKey);
        const nextProfiles = prev?.profiles ?? [];
        catalogCache.set(cacheKey, {
          entries: update.entries,
          profiles: nextProfiles,
          fetchedAt: Date.now(),
        });
        setEntries(update.entries);
      });
    } catch {
      // Ignore if host does not support providers subscribe
    }

    return () => {
      unsubscribe?.();
    };
  }, [cacheKey, enabled, loadSnapshot, paseo]);

  const refresh = useCallback(async () => {
    await loadSnapshot(true);
  }, [loadSnapshot]);

  return { entries, profiles, loading, refreshing, error, refresh };
}
