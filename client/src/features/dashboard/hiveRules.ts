import { failedQueryState } from "@/components/QueryErrorState";
import { resolveForwardRuleStopReason, resolveForwardRuleVisualStatus } from "@/lib/forwardRuleStatus";
import { pollingInterval } from "@/lib/polling";
import { trpc } from "@/lib/trpc";
import { routeGroupOf } from "@shared/routeGroup";
import { timestampMillis } from "@shared/timestamp";

export function useHiveRules(isAdmin: boolean) {
  // The rules page's first entries follow the user's configured ordering.
  const list = trpc.rules.listPage.useQuery({
    page: 1, pageSize: 15, scope: isAdmin ? "all" : "self", withTrafficSummary24h: true,
  }, { refetchInterval: pollingInterval("slow") });
  const items = list.data?.items ?? [];
  const metrics = list.data && "trafficSummary24h" in list.data ? list.data.trafficSummary24h : [];
  const hosts = trpc.hosts.options.useQuery(undefined, { enabled: items.length > 0, staleTime: 60_000 });
  const tunnels = trpc.tunnels.options.useQuery(undefined, { enabled: items.some((rule) => !!rule.tunnelId), staleTime: 30_000 });
  const groups = trpc.forwardGroups.options.useQuery(undefined, { enabled: items.some((rule) => !!rule.forwardGroupId), staleTime: 30_000 });
  const rules = items.map((source) => {
    const tunnel = source.tunnelId ? tunnels.data?.find((row) => Number(row.id) === Number(source.tunnelId)) : undefined;
    const group = source.forwardGroupId ? groups.data?.find((row) => Number(row.id) === Number(source.forwardGroupId)) : undefined;
    const host = hosts.data?.find((row) => Number(row.id) === Number(source.hostId));
    const entryGroup = tunnel?.entryGroup ?? group?.entryGroup ?? (source.isForwardGroupTemplate ? group : undefined);
    const entry = entryGroup?.name || tunnel?.entryHost?.name || host?.name || null;
    const exit = tunnel?.exitGroup?.name || tunnel?.exitHost?.name || null;
    const target = String(source.targetIp || "").trim() || null;
    const probe = metrics.find((row) => Number(row.ruleId) === Number(source.id));
    const latest = probe && timestampMillis(probe.latestLatencyAt) >= timestampMillis(source.updatedAt) ? probe : undefined;
    const latency = !latest?.latestLatencyIsTimeout && typeof latest?.latestLatencyMs === "number" && Number.isFinite(latest.latestLatencyMs) && latest.latestLatencyMs >= 0
      ? latest.latestLatencyMs : null;
    const runtime = group?.ruleRuntimeStatuses?.find((row: { templateRuleId: number }) => Number(row.templateRuleId) === Number(source.id));
    const stopped = resolveForwardRuleStopReason(source);
    const visual = resolveForwardRuleVisualStatus({
      ruleEnabled: Boolean(source.isEnabled) && !stopped,
      ruleRunning: Boolean(source.isRunning),
      resourceAccessAllowed: source.resourceAccessAllowed,
      groupEnabled: group?.isEnabled !== false,
      groupConfigStatus: "available",
      runtimeStatus: runtime?.status,
      runningCount: runtime?.runningRuleCount,
      expectedCount: runtime?.expectedRuleCount,
      latestLatencyMs: latency,
      latestLatencyAt: latest?.latestLatencyAt,
      latestLatencyIsTimeout: latest?.latestLatencyIsTimeout,
      latestProbeFailure: latest?.latestProbeFailure,
      exitTargetOk: latest?.exitTargetOk,
      exitTargetNote: latest?.exitTargetNote,
    });
    const destination = tunnel ? exit : target;
    const path = entry && destination ? `${entry} → ${destination}` : null;
    const memberCount = Array.isArray(entryGroup?.members) ? entryGroup.members.length : null;
    return {
      id: Number(source.id), source, name: String(source.name || `规则 #${source.id}`),
      state: visual.state, statusTitle: stopped?.detail ?? visual.title, latency, probe: latest,
      entry, entryIsGroup: Boolean(entryGroup), entryDetail: memberCount ? `${memberCount} 台入口` : null,
      tunnel: (tunnel?.name as string | undefined) ?? null, destination, path,
      // A configured default destination is not evidence of an active failover path.
      canFeature: visual.state === "running" && Boolean(path) && !routeGroupOf(source)
        && !source.forwardGroupId && (!source.tunnelId || Boolean(tunnel?.name && exit))
        && !tunnel?.loadBalanceEnabled && !tunnel?.exitGroup,
    };
  });
  return {
    rules: rules.slice(0, 3),
    featured: rules.find((rule) => rule.canFeature && rule.tunnel) ?? rules.find((rule) => rule.canFeature),
    loading: list.isLoading,
    failure: failedQueryState(list),
    refresh: () => { void list.refetch(); },
  };
}
