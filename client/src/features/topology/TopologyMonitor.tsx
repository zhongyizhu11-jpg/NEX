import { useMemo, useState } from "react";
import { ArrowRight, ChevronLeft, ChevronRight } from "lucide-react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { Button } from "@/components/ui/button";
import { countryFlagLabel } from "@/lib/flagEmojiSupport";
import { normalizeLatencyProbeCounts } from "@/lib/latencyChart";
import { trpc } from "@/lib/trpc";
import { TOPOLOGY_EDGE_KIND_LABELS, type TopologyEdge, type TopologyNode, type TopologyStatus } from "@shared/networkTopology";
import { formatEdgeRate } from "./TopologyCanvas";

export const MONITOR_STATUS: Record<TopologyStatus, string> = {
  running: "正常",
  degraded: "告警",
  failed: "异常",
  stopped: "已停用",
};

const STATUS_ORDER: Record<TopologyStatus, number> = { failed: 0, degraded: 1, running: 2, stopped: 3 };
const PAGE_SIZE = 12;

export function TopologyLinkCards({ edges, nodes, selectedId, onSelect, hive = false }: {
  edges: TopologyEdge[];
  nodes: ReadonlyMap<string, TopologyNode>;
  selectedId?: string;
  onSelect: (edge: TopologyEdge) => void;
  hive?: boolean;
}) {
  const [page, setPage] = useState(0);
  const ordered = useMemo(() => [...edges].sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || a.id.localeCompare(b.id)), [edges]);
  if (ordered.length === 0) return null;
  const pages = Math.ceil(ordered.length / PAGE_SIZE);
  const currentPage = Math.min(page, pages - 1);
  const nodeName = (id: string) => {
    const node = nodes.get(id);
    const flag = node?.country ? countryFlagLabel(node.country) : "";
    return (flag && flag.length <= 4 ? `${flag} ` : "") + (node?.label ?? id);
  };

  if (hive) return (
    <section aria-labelledby="topology-links-title" className="hive-topology-link-table">
      <header>
        <h2 id="topology-links-title">链路明细</h2>
        {pages > 1 && <div className="flex items-center gap-1 text-xs text-muted-foreground">
          <Button variant="ghost" size="icon" aria-label="上一页链路" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}><ChevronLeft aria-hidden="true" /></Button>
          <span className="tabular-nums">{currentPage + 1} / {pages}</span>
          <Button variant="ghost" size="icon" aria-label="下一页链路" disabled={currentPage === pages - 1} onClick={() => setPage(currentPage + 1)}><ChevronRight aria-hidden="true" /></Button>
        </div>}
      </header>
      <table>
        <thead><tr><th scope="col">来源 → 目标</th><th scope="col">类型</th><th scope="col">当前延迟</th><th scope="col">当前流量</th></tr></thead>
        <tbody>{ordered.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE).map((edge) => {
          const path = `${nodeName(edge.from)} → ${nodeName(edge.to)}`;
          return <tr key={edge.id} data-selected={selectedId === edge.id || undefined}>
            <th scope="row"><button type="button" title={path} aria-pressed={selectedId === edge.id} onClick={() => onSelect(edge)}>{path}</button></th>
            <td>{TOPOLOGY_EDGE_KIND_LABELS[edge.kind]}{edge.activePath === false ? " · 备用" : ""}</td>
            <td>{edge.latencyMs === null ? "—" : `${Math.round(edge.latencyMs)} ms`}</td>
            <td>{edge.rateBps === null ? "—" : formatEdgeRate(edge.rateBps)}</td>
          </tr>;
        })}</tbody>
      </table>
    </section>
  );

  return (
    <section aria-labelledby="topology-links-title" className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 id="topology-links-title" className="text-sm font-semibold">链路明细 <span className="ml-1 font-mono text-xs text-muted-foreground">{ordered.length}</span></h2>
        {pages > 1 ? (
          <div className="flex items-center gap-1 text-xs text-muted-foreground">
            <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="上一页链路" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}><ChevronLeft className="h-4 w-4" /></Button>
            <span className="font-mono tabular-nums">{currentPage + 1} / {pages}</span>
            <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="下一页链路" disabled={currentPage === pages - 1} onClick={() => setPage(currentPage + 1)}><ChevronRight className="h-4 w-4" /></Button>
          </div>
        ) : null}
      </div>
      <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
        {ordered.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE).map((edge) => {
          const from = nodeName(edge.from);
          const to = nodeName(edge.to);
          return (
            <button key={edge.id} type="button" aria-pressed={selectedId === edge.id} className="topology-link-card" data-status={edge.status} onClick={() => onSelect(edge)}>
              <span className="flex items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-1.5 text-xs font-semibold" title={`${from} → ${to}`}>
                  <span className="truncate">{from}</span><ArrowRight className="h-3 w-3 shrink-0 text-muted-foreground" /><span className="truncate">{to}</span>
                </span>
                <span className="topology-state shrink-0" data-status={edge.status}>{MONITOR_STATUS[edge.status]}</span>
              </span>
              <span className="block truncate text-[11px] text-muted-foreground">{TOPOLOGY_EDGE_KIND_LABELS[edge.kind]}{edge.activePath === false ? " · 备用" : ""}{edge.label ? ` · ${edge.label}` : ""}</span>
              <dl className="grid grid-cols-3 gap-2 border-t border-border/60 pt-2.5">
                <LinkMetric label="延迟" value={edge.latencyMs == null ? "—" : `${Math.round(edge.latencyMs)} ms`} emphasize />
                <LinkMetric label="实时流量" value={edge.rateBps == null ? "—" : formatEdgeRate(edge.rateBps)} />
                <LinkMetric label="端口" value={edge.port == null ? "—" : String(edge.port)} />
              </dl>
            </button>
          );
        })}
      </div>
    </section>
  );
}

export function LinkMetric({ label, value, emphasize = false }: { label: string; value: string; emphasize?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="truncate text-[11px] text-muted-foreground">{label}</dt>
      <dd className={`mt-1 truncate font-mono text-xs font-semibold tabular-nums ${emphasize ? "topology-metric-value" : ""}`} title={value}>{value}</dd>
    </div>
  );
}

const HISTORY_RANGES = [[0.5, "30 分钟"], [1, "1 小时"], [6, "6 小时"]] as const;
type LatencySource = { type: "tunnel" | "chain"; id: number };

export function TopologyLatencyHistory({ source, hive = false }: { source: LatencySource; hive?: boolean }) {
  const [hours, setHours] = useState<(typeof HISTORY_RANGES)[number][0]>(hive ? 1 : 0.5);
  const tunnel = trpc.tunnels.latencySeries.useQuery({ tunnelId: source.id, hours }, { enabled: source.type === "tunnel", staleTime: 30_000 });
  const chain = trpc.forwardGroups.latencySeries.useQuery({ groupId: source.id, hours }, { enabled: source.type === "chain", staleTime: 30_000 });
  const rows = source.type === "tunnel" ? tunnel.data : chain.data;
  const query = source.type === "tunnel" ? tunnel : chain;
  const samples = useMemo(() => {
    const series = (rows || []).filter((row) => !("seriesKey" in row) || row.seriesKey === "total");
    let attempted = 0;
    let succeeded = 0;
    const points = series.flatMap((row) => {
      const at = new Date(row.recordedAt).getTime();
      if (!Number.isFinite(at)) return [];
      const counts = normalizeLatencyProbeCounts(row);
      attempted += counts.probeCount;
      succeeded += counts.probeSuccesses;
      return [{ at, latency: counts.isTimeout ? null : row.latencyMs }];
    });
    const values = points.flatMap(({ latency }) => latency == null ? [] : [latency]).sort((a, b) => a - b);
    return {
      points,
      avg: values.length ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length) : null,
      p95: values[Math.ceil(values.length * 0.95) - 1] ?? null,
      failure: attempted ? (100 * (1 - succeeded / attempted)).toFixed(1) + "%" : "—",
    };
  }, [rows]);
  const formatTime = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false });

  return (
    <section className="space-y-2 px-2" aria-label="链路延迟趋势">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        {hive ? <label className="hive-topology-history-key">
          <i aria-hidden="true" />近<select aria-label="延迟时间范围" value={hours} onChange={(event) => setHours(Number(event.target.value) as typeof hours)}>
            {HISTORY_RANGES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>延迟
        </label> : <>
          <h3 className="text-xs font-semibold">{source.type === "tunnel" ? "隧道延迟趋势" : "转发链延迟趋势"}</h3>
          <div className="topology-segment" role="group" aria-label="延迟时间范围">
            {HISTORY_RANGES.map(([value, label]) => <button type="button" key={value} aria-pressed={hours === value} onClick={() => setHours(value)}>{label}</button>)}
          </div>
        </>}
      </div>
      {query.isPending ? <p className="py-4 text-xs text-muted-foreground">正在读取延迟记录</p>
        : query.isError ? <Button variant="ghost" size="sm" onClick={() => void query.refetch()}>延迟记录读取失败，重试</Button>
        : samples.points.length === 0 ? <p className="py-4 text-xs text-muted-foreground">这个时间段没有探测记录</p>
        : (
          <>
            {!hive && <dl className="grid grid-cols-3 gap-2">
              <LinkMetric label="平均延迟" value={samples.avg === null ? "—" : `${samples.avg} ms`} />
              <LinkMetric label="P95" value={samples.p95 === null ? "—" : `${Math.round(samples.p95)} ms`} />
              <LinkMetric label="探测失败率" value={samples.failure} />
            </dl>}
            <div className="h-32 min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={samples.points} margin={{ left: 0, right: 12, top: 8, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke="var(--color-border)" strokeDasharray="3 4" />
                  <XAxis type="number" dataKey="at" domain={["dataMin", "dataMax"]} tickFormatter={formatTime} tick={{ fontSize: 10, fill: "var(--muted-foreground)" }} minTickGap={22} tickCount={4} />
                  <YAxis unit="ms" width={45} tick={{ fontSize: 10, fill: "var(--muted-foreground)" }} />
                  <Tooltip labelFormatter={(label) => formatTime(Number(label))} formatter={(value) => [`${value} ms`, "延迟"]} contentStyle={{ background: "var(--color-popover)", borderColor: "var(--color-border)", borderRadius: 8, fontSize: 12 }} />
                  <Area dataKey="latency" type="monotone" stroke="var(--topology-accent)" fill="var(--topology-accent)" fillOpacity={0.13} isAnimationActive={false} connectNulls={false} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
            {hive && <dl className="hive-topology-history-stats" title={samples.avg === null ? undefined : `平均延迟 ${samples.avg} ms`}>
              <div><dt>P95</dt><dd>{samples.p95 === null ? "—" : `${Math.round(samples.p95)} ms`}</dd></div>
              <div><dt>失败率</dt><dd>{samples.failure}</dd></div>
            </dl>}
          </>
        )}
    </section>
  );
}
