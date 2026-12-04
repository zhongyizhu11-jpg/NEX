export type AgentTrafficStat = {
  ruleId: number;
  bytesIn?: number;
  bytesOut?: number;
  connections?: number;
};

export type AgentHostTrafficStat = {
  bytesIn?: number;
  bytesOut?: number;
};
/**
 * Monotonic real-probe counters (Agent 2.2.229+). The Agent throttles steady
 * successful reports to one per five minutes while failures are sent every
 * cycle, so summing reported samples overstates the failure rate. These
 * cumulative counters keep the suppressed attempts; the panel stores
 * snapshots and computes deltas. Independent of the current health sample.
 */
export type AgentProbeCounter = {
  probeCounterEpoch?: string;
  probeTotalCount?: number;
  probeTotalSuccesses?: number;
};

export function hasAgentProbeCounter(value: AgentProbeCounter | null | undefined): boolean {
  return !!value && typeof value.probeCounterEpoch === "string"
    && /^[a-zA-Z0-9_-]{1,64}$/.test(value.probeCounterEpoch)
    && Number.isSafeInteger(value.probeTotalCount) && Number(value.probeTotalCount) >= 1
    && Number(value.probeTotalCount) <= 1_000_000_000
    && Number.isSafeInteger(value.probeTotalSuccesses) && Number(value.probeTotalSuccesses) >= 0
    && Number(value.probeTotalSuccesses) <= Number(value.probeTotalCount);
}

export type AgentTcpingResult = AgentProbeCounter & {
  ruleId: number;
  tunnelId?: number;
  sourcePort?: number;
  targetIp?: string;
  targetPort?: number;
  method?: "tcping" | "ping" | string;
  probeKey?: string;
  topologyKey?: string;
  latencyMs?: number | null;
  isTimeout?: boolean;
  /** Number of packets/connection attempts represented by this sample. */
  probeCount?: number;
  /** Number of attempts that completed successfully. */
  probeSuccesses?: number;
  healthStatus?: "unknown" | "healthy" | "unhealthy";
  healthPending?: boolean;
  /** 探不通时是哪一种不通（shared/probeFailure）；Agent 2.2.236 起。 */
  failure?: string;
};

export type AgentTunnelTcpingResult = AgentProbeCounter & {
  tunnelId: number;
  targetIp?: string;
  targetPort?: number;
  method?: "tcp" | "tcping" | string;
  probeKey?: string;
  topologyKey?: string;
  latencyMs?: number | null;
  isTimeout?: boolean;
  probeCount?: number;
  probeSuccesses?: number;
  hopIndex?: number;
  hopCount?: number;
  seriesKey?: string | null;
  seriesLabel?: string | null;
};

export type AgentHostProbeServiceResult = {
  serviceId: number;
  targetIp?: string;
  targetPort?: number;
  probeKey?: string;
  topologyKey?: string;
  latencyMs?: number | null;
  isTimeout?: boolean;
  probeCount?: number;
  probeSuccesses?: number;
  method?: "tcping" | "ping" | "http" | string;
  /** 探不通时是哪一种不通（shared/hostProbeService）；Agent 2.2.236 起带，URL 连接检测多 http_status / tls 两种。 */
  failure?: string;
  /** URL 连接检测拿到的 HTTP 状态码（Agent 2.2.255 起）；没拿到响应就不带。 */
  httpStatus?: number;
};
export type AgentForwardGroupLatencyResult = AgentProbeCounter & {
  groupId: number;
  memberId?: number;
  probeType?: "chain" | "china" | string;
  latencyMs?: number | null;
  isTimeout?: boolean;
  probeCount?: number;
  probeSuccesses?: number;
  hopIndex?: number;
  hopCount?: number;
  method?: "tcp" | "ping" | string;
  targetIp?: string;
  targetPort?: number;
  probeKey?: string;
  topologyKey?: string;
  healthStatus?: "unknown" | "healthy" | "unhealthy";
  healthPending?: boolean;
};

export type AgentProbeCounts = {
  probeCount: number;
  probeSuccesses: number;
};

export type AgentProbeCountNormalizationOptions = {
  /**
   * Database rows created before packet counters existed contain the column
   * default (0) even for a successful sample. Keep that compatibility
   * behavior at read sites, but allow the wire ingress path to preserve an
   * explicitly reported zero-success result.
   */
  legacyZeroAsSuccess?: boolean;
};

/**
 * Normalize optional packet counters at the trust boundary.  Counters were
 * added after the original Agent protocol, therefore omitted values retain
 * the old one-sample semantics (a timeout has zero successes, otherwise one).
 */
export function normalizeAgentProbeCounts(value: {
  probeCount?: unknown;
  probeSuccesses?: unknown;
  isTimeout?: unknown;
} | null | undefined, options: AgentProbeCountNormalizationOptions = {}): AgentProbeCounts {
  const rawCount = Number(value?.probeCount);
  const probeCount = Number.isInteger(rawCount) && rawCount >= 1 && rawCount <= 1024 ? rawCount : 1;
  const rawSuccesses = Number(value?.probeSuccesses);
  const hasSuccesses = value?.probeSuccesses !== undefined && value?.probeSuccesses !== null
    && Number.isInteger(rawSuccesses);
  let probeSuccesses = hasSuccesses ? rawSuccesses : (value?.isTimeout === true ? 0 : probeCount);
  if (probeSuccesses < 0) probeSuccesses = 0;
  if (probeSuccesses > probeCount) probeSuccesses = probeCount;
  // A legacy successful row may have acquired the new DB default (0).
  // Treat it as one successful sample at database/read boundaries. The wire
  // ingress passes legacyZeroAsSuccess=false so an explicit 0 is retained.
  const legacyZeroAsSuccess = options.legacyZeroAsSuccess !== false;
  if (probeSuccesses === 0 && value?.isTimeout !== true && (!hasSuccesses || legacyZeroAsSuccess)) {
    probeSuccesses = probeCount;
  }
  return { probeCount, probeSuccesses };
}

export type SelfTestMeta =
  | {
      /** 线路编辑框的逐段测延迟：从这台机器直接测目标（不经转发运行时）。 */
      kind: "line-segment";
      targetIp: string;
      targetPort: number;
      method: "tcp" | "ping";
      hopLabel?: string;
    }
  | {
      /** Failover-group rule test, pinned at click time to the active member's runtime child rule. */
      kind: "forward-group";
      groupId: number;
      memberId: number;
      runtimeRuleId: number;
      forwardType: string;
      sourcePort: number;
      targetIp: string;
      targetPort: number;
      method: "tcp" | "ping";
      sourceLabel?: string;
      targetLabel?: string;
    }
  | {
      kind: "tunnel";
      tunnelId: number;
      targetIp?: string;
      targetPort?: number;
      wireGuardPeerId?: string;
    }
  | {
      kind: "tunnel-hop";
      tunnelId: number;
      targetIp?: string;
      targetPort?: number;
      hopLabel?: string;
      routeLabel?: string;
      batchId?: string;
      groupKey?: string;
      groupLabel?: string;
      latencyMode?: "sum" | "max" | "multi-source";
      wireGuardPeerId?: string;
    }
  | {
      kind: "forward-via-tunnel";
      tunnelId: number;
      targetIp?: string;
      targetPort?: number;
      method?: "tcp" | "ping";
      tunnelLatencyBaselineId?: number;
      entryHostId?: number;
      /** 测目标的出口（负载均衡链路：扛流量最多的那台） */
      exitHostId?: number;
      /** 测目标的不是主出口：「入口 → 出口」那一段用这台的（server/selfTestViaExit.ts），不用链路自己的样本 */
      viaActiveExit?: boolean;
      primaryExitHostId?: number;
      /** 入口现测到这台出口的那一行（line-segment）；入口真实上报里有这一段时不测 */
      entryExitTestId?: number;
      entryExitTests?: { entryHostId: number; testId: number }[];
    }
  | {
      kind: "forward-via-tunnel-entry";
      tunnelId: number;
      entryIp?: string;
      entrySourcePort?: number;
      targetIp?: string;
      targetPort?: number;
      method?: "tcp" | "ping";
    }
  | {
      kind: "forward-chain";
      groupId: number;
      entryIp?: string;
      entrySourcePort?: number;
      targetIp?: string;
      targetPort?: number;
      method?: "tcp" | "ping";
      hopLabel?: string;
      routeLabel?: string;
      batchId?: string;
      groupKey?: string;
      groupLabel?: string;
      latencyMode?: "sum" | "max" | "multi-source" | "remaining-path" | "multi-source-remaining-path";
      runtimeDependent?: boolean;
    };

export function isAgentTrafficStat(value: unknown): value is AgentTrafficStat {
  const item = value as Partial<AgentTrafficStat>;
  return !!item && Number.isFinite(Number(item.ruleId));
}

export function isAgentHostTrafficStat(value: unknown): value is AgentHostTrafficStat {
  const item = value as Partial<AgentHostTrafficStat>;
  if (!item || typeof item !== "object") return false;
  const bytesIn = item.bytesIn === undefined || Number.isFinite(Number(item.bytesIn));
  const bytesOut = item.bytesOut === undefined || Number.isFinite(Number(item.bytesOut));
  return bytesIn && bytesOut && (item.bytesIn !== undefined || item.bytesOut !== undefined);
}
export function isAgentTcpingResult(value: unknown): value is AgentTcpingResult {
  const item = value as Partial<AgentTcpingResult>;
  return validAgentProbeResult(item, "ruleId")
    && validOptionalInteger(item.tunnelId, 0)
    && validOptionalHealthDecision(item);
}

export function isAgentTunnelTcpingResult(value: unknown): value is AgentTunnelTcpingResult {
  const item = value as Partial<AgentTunnelTcpingResult>;
  return validAgentProbeResult(item, "tunnelId")
    && validOptionalInteger(item.hopIndex, 0)
    && validOptionalInteger(item.hopCount, 1)
    && (item.seriesKey === undefined || item.seriesKey === null || validShortString(item.seriesKey, 64));
}

export function isAgentHostProbeServiceResult(value: unknown): value is AgentHostProbeServiceResult {
  const item = value as Partial<AgentHostProbeServiceResult>;
  return validAgentProbeResult(item, "serviceId");
}
export function isAgentForwardGroupLatencyResult(value: unknown): value is AgentForwardGroupLatencyResult {
  const item = value as Partial<AgentForwardGroupLatencyResult>;
  return validAgentProbeResult(item, "groupId")
    && validOptionalInteger(item.memberId, 1)
    && validOptionalInteger(item.hopIndex, 0)
    && validOptionalInteger(item.hopCount, 1)
    && validOptionalHealthDecision(item);
}

function validOptionalHealthDecision(item: { healthStatus?: unknown; healthPending?: unknown }) {
  return (item.healthStatus === undefined || item.healthStatus === "unknown" || item.healthStatus === "healthy" || item.healthStatus === "unhealthy")
    && (item.healthPending === undefined || typeof item.healthPending === "boolean");
}

function validShortString(value: unknown, maxLength: number) {
  return typeof value === "string" && value.length <= maxLength;
}

function validOptionalInteger(value: unknown, minimum: number) {
  return value === undefined || value === null || (Number.isInteger(Number(value)) && Number(value) >= minimum);
}

function validAgentProbeResult(item: any, idKey: string) {
  if (!item || typeof item !== "object" || Array.isArray(item)) return false;
  const id = Number(item[idKey]);
  if (!Number.isInteger(id) || id <= 0) return false;
  if (item.latencyMs !== undefined && item.latencyMs !== null && !Number.isFinite(Number(item.latencyMs))) return false;
  if (item.isTimeout !== undefined && typeof item.isTimeout !== "boolean") return false;
  // Keep these counters bounded: they are telemetry metadata, not a free-form
  // payload.  Older Agents omit them and are handled as one probe server-side.
  if (item.probeCount !== undefined && (!Number.isInteger(Number(item.probeCount)) || Number(item.probeCount) < 1 || Number(item.probeCount) > 1024)) return false;
  if (item.probeSuccesses !== undefined && (!Number.isInteger(Number(item.probeSuccesses)) || Number(item.probeSuccesses) < 0 || Number(item.probeSuccesses) > 1024)) return false;
  if (item.probeCount !== undefined && item.probeSuccesses !== undefined && Number(item.probeSuccesses) > Number(item.probeCount)) return false;
  if (item.targetPort !== undefined && (!Number.isInteger(Number(item.targetPort)) || Number(item.targetPort) < 0 || Number(item.targetPort) > 65535)) return false;
  if (item.sourcePort !== undefined && (!Number.isInteger(Number(item.sourcePort)) || Number(item.sourcePort) < 0 || Number(item.sourcePort) > 65535)) return false;
  if (item.targetIp !== undefined && !validShortString(item.targetIp, 512)) return false;
  if (item.method !== undefined && !validShortString(item.method, 32)) return false;
  if (item.probeKey !== undefined && !validShortString(item.probeKey, 1024)) return false;
  if (item.topologyKey !== undefined && !validShortString(item.topologyKey, 2048)) return false;
  if ((item.probeCounterEpoch !== undefined || item.probeTotalCount !== undefined || item.probeTotalSuccesses !== undefined)
    && !hasAgentProbeCounter(item)) return false;
  if (hasAgentProbeCounter(item)) {
    const counts = normalizeAgentProbeCounts(item, { legacyZeroAsSuccess: false });
    if (item.probeTotalCount < counts.probeCount || item.probeTotalSuccesses < counts.probeSuccesses
      || item.probeTotalCount - item.probeTotalSuccesses < counts.probeCount - counts.probeSuccesses) return false;
  }
  return true;
}

export function isSelfTestMeta(value: unknown): value is SelfTestMeta {
  const meta = value as Partial<SelfTestMeta>;
  if (!meta || typeof meta.kind !== "string") return false;
  if (meta.kind === "line-segment") return typeof (meta as any).targetIp === "string" && (meta as any).targetIp.length > 0;
  if (meta.kind === "forward-chain" || meta.kind === "forward-group") return Number.isFinite(Number((meta as any).groupId));
  return Number.isFinite(Number((meta as any).tunnelId));
}
