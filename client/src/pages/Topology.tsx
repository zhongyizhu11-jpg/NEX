import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Crosshair, ExternalLink, LayoutGrid, ListFilter, Maximize2, Minus, Move, Network, PenLine, Plus, RefreshCw, RotateCcw, Route, Search, Waypoints, X, XCircle } from "lucide-react";
import { useLocation, useSearch } from "wouter";

import DataSectionError from "@/components/DataSectionError";
import EmptyState from "@/components/EmptyState";
import WorkspaceHeader from "@/components/WorkspaceHeader";
import { StatusDot } from "@/components/network/StatusDot";
import type { NetworkHealth } from "@shared/networkHealth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { useAuth } from "@/_core/hooks/useAuth";
import { useUiTheme } from "@/hooks/useUiTheme";
import { useIsMobile } from "@/hooks/useMobile";
import { pollingInterval } from "@/lib/polling";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import {
  TOPOLOGY_EDGE_KIND_LABELS,
  TOPOLOGY_STATUS_LABELS,
  type TopologyEdge,
  type TopologyEdgeKind,
  type TopologyGraph,
  type TopologyGroupRef,
  type TopologyNode,
  type TopologyRuleRef,
  type TopologyStatus,
  type TopologyTunnelRef,
} from "@shared/networkTopology";
import { TOPOLOGY_KIND_COLORS, TopologyCanvas, formatEdgeRate, type TopologyCanvasHandle } from "@/features/topology/TopologyCanvas";
import { MyLinesSection } from "@/features/links/MyLinesSection";
import { lineDetailHref } from "@/features/links/lineLinks";
import { layoutTopology, topologyColumnLabels } from "@/features/topology/topologyLayout";
import { LinkMetric, MONITOR_STATUS, TopologyLatencyHistory, TopologyLinkCards } from "@/features/topology/TopologyMonitor";
import { TopologyManualEditor } from "@/features/topology/TopologyManualEditor";
import "@/features/topology/topologyMonitor.css";
import {
  TOPOLOGY_EDGE_KINDS,
  filterTopology,
  parseTopologyFocus,
  topologyFocusHref,
  topologyFocusSets,
  topologyRoleText,
  topologySearchMatches,
  topologyStatusCounts,
  type TopologyFocus,
} from "@/features/topology/topologyView";

/*
  网络拓扑：按链路看整个面板 —— 入口 → 中转… → 出口 / 落地 → 目标。

  和首页地图的分工：地图按地理位置摆主机，只画主机之间的线；这一页按「流量先后」分列，
  外部目标、落地入站、入口组都画出来，点一下就知道哪些规则、隧道、转发链用着它。
  深链接 ?rule= / ?tunnel= / ?group= 打开时直接聚焦那一条的路径（规则、隧道、转发组页上的
  「查看拓扑」就是这么跳过来的）。
  「标注外部专线」：自己画上没装 Agent 的外部节点和连线（长虚线、青色），只是展示，不改任何配置
  （features/topology/TopologyManualEditor.tsx、shared/topologyManual.ts）。
*/

const KIND_STORAGE_KEY = "forwardx.topology.kinds";
const LINE_STYLE_STORAGE_KEY = "forwardx.topology.lineStyle";
const MONITOR_STATUSES: TopologyStatus[] = ["running", "degraded", "failed", "stopped"];
type NodeOffsets = Record<string, { x: number; y: number }>;

function readNodeOffsets(key: string): NodeOffsets {
  try {
    const offsets = JSON.parse(window.localStorage.getItem(key) || "{}");
    return offsets && typeof offsets === "object" ? offsets : {};
  } catch {
    return {};
  }
}

const TARGETS_STORAGE_KEY = "forwardx.topology.showTargets";
/** 两种看法：拓扑图（所有节点画在一张图上）/ 我的线路（每条转发一条链）。记住上次选的。 */
const VIEW_STORAGE_KEY = "forwardx.topology.view";
type TopologyView = "graph" | "lines";

function readStoredView(): TopologyView {
  try {
    return window.localStorage.getItem(VIEW_STORAGE_KEY) === "lines" ? "lines" : "graph";
  } catch {
    return "graph";
  }
}

/** 拓扑的四档状态借全站那一枚状态点画（components/network/StatusDot），不再自己配色 */
const STATUS_HEALTH: Record<TopologyStatus, NetworkHealth> = {
  running: "healthy",
  degraded: "degraded",
  failed: "down",
  stopped: "standby",
};

const GROUP_SECTION_BY_MODE: Record<string, string> = { chain: "chains", port: "ports", failover: "groups", entry: "entries", exit: "exits" };
const GROUP_MODE_LABELS: Record<string, string> = { chain: "转发链", port: "端口转发", failover: "转发组", entry: "入口组", exit: "出口组" };
const RULE_KIND_LABELS: Record<TopologyRuleRef["kind"], string> = { direct: "端口转发", tunnel: "隧道转发", chain: "转发链", group: "转发组", route: "线路组" };

function readStoredKinds(): Set<TopologyEdgeKind> {
  try {
    const raw = window.localStorage.getItem(KIND_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const kinds = parsed.filter((kind): kind is TopologyEdgeKind => (TOPOLOGY_EDGE_KINDS as readonly string[]).includes(kind));
        // 「手动标注」是后加的一种：以前存下的筛选里没有它，除非明确关过（记成 -manual），默认打开
        if (!parsed.includes("manual") && !parsed.includes("-manual")) kinds.push("manual");
        if (kinds.length > 0) return new Set(kinds);
      }
    }
  } catch {
    // 隐私模式、存储被清：按默认全开。
  }
  return new Set(TOPOLOGY_EDGE_KINDS);
}

function readStoredBool(key: string, fallback: boolean) {
  try {
    const raw = window.localStorage.getItem(key);
    return raw === null ? fallback : raw === "1";
  } catch {
    return fallback;
  }
}

function store(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // 存不了就只在这一页生效。
  }
}

type Selection = { type: "node" | "edge"; id: string } | null;

function ResourceRow({ status, title, meta, onFocus, href, onNavigate }: {
  status: TopologyStatus;
  title: string;
  meta: string;
  onFocus: () => void;
  href: string | null;
  onNavigate: (href: string) => void;
}) {
  return (
    <li className="flex min-w-0 items-center gap-2 rounded-md px-2 py-1.5 hover:bg-muted/50">
      <StatusDot health={STATUS_HEALTH[status]} label={TOPOLOGY_STATUS_LABELS[status]} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{title}</p>
        <p className="truncate text-meta text-muted-foreground">{meta}</p>
      </div>
      <Button type="button" variant="ghost" size="sm" className="h-7 px-2" onClick={onFocus} aria-label={`聚焦 ${title}`}>
        <Crosshair className="h-3.5 w-3.5" />聚焦
      </Button>
      {href ? (
        <Button type="button" variant="ghost" size="sm" className="h-7 px-2" onClick={() => onNavigate(href)} aria-label={`打开 ${title}`}>
          <ExternalLink className="h-3.5 w-3.5" />
        </Button>
      ) : null}
    </li>
  );
}

function PanelSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-1">
      <h3 className="px-2 text-meta font-semibold text-muted-foreground">{title}</h3>
      <ul className="space-y-0.5">{children}</ul>
    </section>
  );
}

export default function TopologyPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const isMobile = useIsMobile();
  const hive = useUiTheme() === "nex-hive";
  const search = useSearch();
  const [, setLocation] = useLocation();
  const focus = useMemo(() => parseTopologyFocus(search), [search]);
  const [ownerFilter, setOwnerFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<TopologyStatus | "attention" | null>(null);
  const [lineStyle, setLineStyle] = useState<"curve" | "elbow">(() => readStoredBool(LINE_STYLE_STORAGE_KEY, false) ? "elbow" : "curve");
  const [zoom, setZoom] = useState(1);
  const [editingLayout, setEditingLayout] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const layoutKey = `forwardx.topology.positions.${user?.id ?? "guest"}.${ownerFilter}${hive ? isMobile ? ".hive-mobile" : ".hive-desktop" : ""}`;
  const storedOffsets = useMemo(() => readNodeOffsets(layoutKey), [layoutKey]);
  const [layoutEdit, setLayoutEdit] = useState<{ key: string; offsets: NodeOffsets } | null>(null);
  const offsets = layoutEdit?.key === layoutKey ? layoutEdit.offsets : storedOffsets;
  const [kinds, setKinds] = useState<Set<TopologyEdgeKind>>(readStoredKinds);
  const [showTargets, setShowTargets] = useState(() => readStoredBool(TARGETS_STORAGE_KEY, true));
  const [query, setQuery] = useState("");
  const [selection, setSelection] = useState<Selection>(null);
  const canvasRef = useRef<TopologyCanvasHandle | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
  const [view, setViewState] = useState<TopologyView>(() => focus ? "graph" : readStoredView());
  const setView = (next: TopologyView) => {
    setViewState(next);
    setSelection(null);
    try {
      window.localStorage.setItem(VIEW_STORAGE_KEY, next);
    } catch {
      // 存不了就只在这次有效
    }
  };

  const graphQuery = trpc.topology.graph.useQuery(
    isAdmin && ownerFilter !== "all" ? { userId: Number(ownerFilter) } : undefined,
    { enabled: view === "graph", refetchInterval: pollingInterval("slow"), staleTime: 10_000, placeholderData: (previous) => previous },
  );
  const graph = graphQuery.data as (TopologyGraph & { owners: Array<{ id: number; label: string }> }) | undefined;

  const filtered = useMemo(
    () => (graph ? filterTopology(graph, { kinds, showTargets }) : { nodes: [] as TopologyNode[], edges: [] as TopologyEdge[] }),
    [graph, kinds, showTargets],
  );
  const visible = useMemo(() => {
    if (!statusFilter) return filtered;
    const edges = filtered.edges.filter((edge) => statusFilter === "attention" ? edge.status === "degraded" || edge.status === "failed" : edge.status === statusFilter);
    const nodeIds = new Set(edges.flatMap((edge) => [edge.from, edge.to]));
    return { edges, nodes: filtered.nodes.filter((node) => nodeIds.has(node.id)) };
  }, [filtered, statusFilter]);
  const alignedLayout = useMemo(() => layoutTopology(visible.nodes, visible.edges, hive
    ? isMobile
      ? { nodeWidth:79, nodeHeight:36, columnGap:12, rowGap:visible.nodes.length > 12 ? 22 : 55, margin:4 }
      : { nodeWidth:145, nodeHeight:50, columnGap:69, rowGap:visible.nodes.length > 12 ? 27 : 80, margin:20 }
    : { nodeWidth:180, nodeHeight:53, columnGap:113, rowGap:27, margin:24 }), [visible, hive, isMobile]);
  const layout = useMemo(() => {
    const clampPosition = (value: number, max: number) => Math.max(0, Math.min(value, max));
    const nodes = new Map([...alignedLayout.nodes].map(([id, box]) => {
      const offset = offsets[id];
      return [id, Number.isFinite(offset?.x) && Number.isFinite(offset?.y) ? {
        ...box,
        x: clampPosition(box.x + offset.x, alignedLayout.width - box.width),
        y: clampPosition(box.y + offset.y, alignedLayout.height - box.height),
      } : box] as const;
    }));
    return { ...alignedLayout, nodes };
  }, [alignedLayout, offsets]);

  const moveNode = (id: string, x: number, y: number, commit: boolean) => {
    const box = alignedLayout.nodes.get(id);
    if (!box) return;
    const snap = (value: number) => Math.round(value / 12) * 12;
    const boundedX = Math.max(0, Math.min(alignedLayout.width - box.width, commit ? snap(x) : x));
    const boundedY = Math.max(0, Math.min(alignedLayout.height - box.height, commit ? snap(y) : y));
    setLayoutEdit((current) => {
      const next = { ...(current?.key === layoutKey ? current.offsets : storedOffsets), [id]: { x: boundedX - box.x, y: boundedY - box.y } };
      if (commit) store(layoutKey, JSON.stringify(next));
      return { key: layoutKey, offsets: next };
    });
  };
  const resetLayout = () => {
    setLayoutEdit({ key: layoutKey, offsets: {} });
    store(layoutKey, "{}");
    canvasRef.current?.fit("readable");
  };
  const nodeById = useMemo(() => new Map(visible.nodes.map((node) => [node.id, node])), [visible.nodes]);
  const columnLabels = useMemo(
    () => topologyColumnLabels(layout.layers, (id) => nodeById.get(id) || { kind: "host" }).map((label) =>
      hive && label === "中转" ? "入口 / 中转" : hive && label === "出口 / 落地" ? "出口" : label),
    [layout, nodeById, hive],
  );
  const ruleById = useMemo(() => new Map((graph?.rules || []).map((rule) => [rule.id, rule])), [graph]);
  const tunnelById = useMemo(() => new Map((graph?.tunnels || []).map((tunnel) => [tunnel.id, tunnel])), [graph]);
  const groupById = useMemo(() => new Map((graph?.groups || []).map((group) => [group.id, group])), [graph]);
  const ruleNames = useMemo(() => new Map((graph?.rules || []).map((rule) => [rule.id, rule.name])), [graph]);

  const focusSets = useMemo(() => (graph ? topologyFocusSets({ edges: visible.edges, rules: graph.rules }, focus) : null), [graph, visible.edges, focus]);
  const searchMatches = useMemo(() => (graph ? topologySearchMatches({ nodes: visible.nodes, rules: graph.rules }, query) : null), [graph, visible.nodes, query]);
  const highlight = useMemo(() => {
    if (focusSets) return focusSets;
    if (!searchMatches) return null;
    const edgeIds = new Set(visible.edges.filter((edge) => searchMatches.has(edge.from) || searchMatches.has(edge.to)).map((edge) => edge.id));
    return { nodeIds: searchMatches, edgeIds };
  }, [focusSets, searchMatches, visible.edges]);
  const counts = useMemo(() => topologyStatusCounts(filtered.edges), [filtered.edges]);

  // 聚焦的东西换了：放大到合适位置交给画布（重新适应窗口）。
  const focusType = focus?.type;
  const focusId = focus?.id;
  useEffect(() => {
    if (focusType) {
      setViewState("graph");
      setStatusFilter(null);
    }
    canvasRef.current?.fit("readable");
  }, [focusType, focusId]);

  const setFocus = (next: TopologyFocus) => {
    setLocation(topologyFocusHref(next), { replace: true });
  };
  const toggleKind = (kind: TopologyEdgeKind) => {
    setKinds((current) => {
      const next = new Set(current);
      if (next.has(kind)) next.delete(kind);
      else next.add(kind);
      if (next.size === 0) return current;
      store(KIND_STORAGE_KEY, JSON.stringify([...Array.from(next), ...(next.has("manual") ? [] : ["-manual"])]));
      return next;
    });
  };

  // 只是换一种看法（不存什么配置），所以用立即生效的开关。
  const toggleShowTargets = (checked: boolean) => {
    setShowTargets(checked);
    store(TARGETS_STORAGE_KEY, checked ? "1" : "0");
  };

  const focusLabel = (() => {
    if (!focus) return null;
    if (focus.type === "rule") return `规则 · ${ruleById.get(focus.id)?.name || `#${focus.id}`}`;
    if (focus.type === "tunnel") return `隧道 · ${tunnelById.get(focus.id)?.name || `#${focus.id}`}`;
    return `${GROUP_MODE_LABELS[groupById.get(focus.id)?.groupMode || ""] || "组"} · ${groupById.get(focus.id)?.name || `#${focus.id}`}`;
  })();

  // 线路组规则去线路详情（和线路概览、我的线路、订阅内容同一个地址），别的规则按名字在转发规则页里搜
  const ruleHref = (rule: TopologyRuleRef) => (rule.kind === "route" ? lineDetailHref(rule.id) : `/rules?q=${encodeURIComponent(rule.name)}`);
  const tunnelHref = (tunnel: TopologyTunnelRef) => (isAdmin ? `/tunnels?tab=tunnels&q=${encodeURIComponent(tunnel.name)}` : null);
  const groupHref = (group: TopologyGroupRef) => (isAdmin ? `/tunnels?tab=${GROUP_SECTION_BY_MODE[group.groupMode] || "groups"}&q=${encodeURIComponent(group.name)}` : null);

  const selectedNode = selection?.type === "node" ? nodeById.get(selection.id) : undefined;
  const initializedHiveInspector = useRef(false);
  useEffect(() => {
    if (!hive || view !== "graph" || focusType || statusFilter || !visible.edges.length || initializedHiveInspector.current) return;
    initializedHiveInspector.current = true;
    const edge = visible.edges.find((candidate) => candidate.status === "running" && candidate.tunnelId && candidate.latencyMs !== null)
      ?? visible.edges.find((candidate) => candidate.status === "running" && candidate.latencyMs !== null);
    if (edge) setSelection((current) => current ?? { type: "edge", id: edge.id });
  }, [focusType, hive, statusFilter, view, visible.edges]);
  const selectedEdge = selection?.type === "edge" ? visible.edges.find((edge) => edge.id === selection.id) : undefined;
  const panelRuleIds = selectedNode?.ruleIds || selectedEdge?.ruleIds || [];
  const panelTunnelIds = selectedNode ? selectedNode.tunnelIds : selectedEdge?.tunnelId ? [selectedEdge.tunnelId] : [];
  const panelGroupIds = selectedNode ? selectedNode.groupIds : selectedEdge?.groupId ? [selectedEdge.groupId] : [];

  const navigate = (href: string) => setLocation(href);

  const historySource = selectedEdge?.tunnelId && tunnelById.has(selectedEdge.tunnelId)
    ? { type: "tunnel" as const, id: selectedEdge.tunnelId }
    : selectedEdge?.groupId && groupById.get(selectedEdge.groupId)?.groupMode === "chain"
      ? { type: "chain" as const, id: selectedEdge.groupId }
      : null;

  const panel = selectedNode || selectedEdge ? (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden" data-testid="topology-panel">
      <div className="flex shrink-0 items-start justify-between gap-2 px-2">
        <div className="min-w-0">
          {selectedNode ? (
            <>
              <p className="truncate text-base font-semibold">{selectedNode.label}</p>
              <p className="text-meta text-muted-foreground">
                {topologyRoleText(selectedNode)}
                {selectedNode.sublabel ? ` · ${selectedNode.sublabel}` : ""}
                {selectedNode.online === null ? "" : selectedNode.online ? " · 在线" : " · 离线"}
              </p>
            </>
          ) : selectedEdge && hive ? (
            <>
              <h2 className="hive-topology-inspector-title">{nodeById.get(selectedEdge.from)?.label} → {nodeById.get(selectedEdge.to)?.label}</h2>
              <p className="hive-topology-inspector-subtitle">{TOPOLOGY_EDGE_KIND_LABELS[selectedEdge.kind]}{selectedEdge.protocol ? ` · ${selectedEdge.protocol === "both" ? "TCP + UDP" : selectedEdge.protocol.toUpperCase()}` : ""}</p>
            </>
          ) : selectedEdge ? (
            <>
              <p className="truncate text-base font-semibold">{TOPOLOGY_EDGE_KIND_LABELS[selectedEdge.kind]}{selectedEdge.label ? ` · ${selectedEdge.label}` : ""}</p>
              <p className="text-meta text-muted-foreground">
                {nodeById.get(selectedEdge.from)?.label} → {nodeById.get(selectedEdge.to)?.label}
              </p>
              <p className="text-meta text-muted-foreground">
                {TOPOLOGY_STATUS_LABELS[selectedEdge.status]}
                {selectedEdge.protocol ? ` · ${selectedEdge.protocol.toUpperCase()}` : ""}
                {selectedEdge.port ? ` · 端口 ${selectedEdge.port}` : ""}
                {selectedEdge.latencyMs !== null ? ` · ${selectedEdge.latencyMs} ms` : ""}
              </p>
            </>
          ) : null}
        </div>
        <Button type="button" variant="ghost" size="icon" className="h-8 w-8 shrink-0" aria-label="关闭详情" onClick={() => setSelection(null)}>
          <X className="h-4 w-4" />
        </Button>
      </div>
      <div className="min-h-0 space-y-3 overflow-y-auto overscroll-contain pb-2">
        {selectedEdge && hive ? (
          <div className="hive-topology-latency" data-status={selectedEdge.status}>
            <div><span>当前延迟</span><strong>{selectedEdge.latencyMs == null ? "—" : `${Math.round(selectedEdge.latencyMs)} ms`}</strong></div>
            <span className="hive-topology-chip" data-status={selectedEdge.status}><i aria-hidden="true" />{MONITOR_STATUS[selectedEdge.status]}</span>
          </div>
        ) : selectedEdge ? (
          <dl className="topology-edge-metrics mx-2 grid grid-cols-3 gap-2 rounded-lg border border-border p-2.5" data-status={selectedEdge.status}>
            <LinkMetric label="状态" value={MONITOR_STATUS[selectedEdge.status]} emphasize />
            <LinkMetric label="当前延迟" value={selectedEdge.latencyMs == null ? "—" : `${Math.round(selectedEdge.latencyMs)} ms`} />
            <LinkMetric label="实时流量" value={selectedEdge.rateBps == null ? "—" : formatEdgeRate(selectedEdge.rateBps)} />
          </dl>
        ) : null}
        {historySource ? <TopologyLatencyHistory key={`${historySource.type}:${historySource.id}`} source={historySource} hive={hive} /> : null}
        {panelRuleIds.length > 0 ? (
          <PanelSection title={`转发规则 · ${panelRuleIds.length}`}>
            {panelRuleIds.map((id) => ruleById.get(id)).filter((rule): rule is TopologyRuleRef => !!rule).map((rule) => (
              <ResourceRow
                key={`rule-${rule.id}`}
                status={rule.status}
                title={rule.name}
                meta={`${RULE_KIND_LABELS[rule.kind]}${rule.sourcePort ? ` · 入口 :${rule.sourcePort}` : ""}${rule.target ? ` → ${rule.target}` : ""}${rule.pathCount > 1 ? ` · ${rule.pathCount} 条路径` : ""} · ${TOPOLOGY_STATUS_LABELS[rule.status]}`}
                onFocus={() => setFocus({ type: "rule", id: rule.id })}
                href={ruleHref(rule)}
                onNavigate={navigate}
              />
            ))}
          </PanelSection>
        ) : null}
        {panelTunnelIds.length > 0 ? (
          <PanelSection title={`隧道 · ${panelTunnelIds.length}`}>
            {panelTunnelIds.map((id) => tunnelById.get(id)).filter((tunnel): tunnel is TopologyTunnelRef => !!tunnel).map((tunnel) => (
              <ResourceRow
                key={`tunnel-${tunnel.id}`}
                status={tunnel.status}
                title={tunnel.name}
                meta={`${tunnel.mode.toUpperCase()}${tunnel.latencyMs !== null ? ` · ${tunnel.latencyMs} ms` : ""} · ${TOPOLOGY_STATUS_LABELS[tunnel.status]}`}
                onFocus={() => setFocus({ type: "tunnel", id: tunnel.id })}
                href={tunnelHref(tunnel)}
                onNavigate={navigate}
              />
            ))}
          </PanelSection>
        ) : null}
        {panelGroupIds.length > 0 ? (
          <PanelSection title={`转发链 / 组 · ${panelGroupIds.length}`}>
            {panelGroupIds.map((id) => groupById.get(id)).filter((group): group is TopologyGroupRef => !!group).map((group) => (
              <ResourceRow
                key={`group-${group.id}`}
                status={group.status}
                title={group.name}
                meta={`${GROUP_MODE_LABELS[group.groupMode] || "组"}${group.domain ? ` · ${group.domain}` : ""} · ${TOPOLOGY_STATUS_LABELS[group.status]}`}
                onFocus={() => setFocus({ type: "group", id: group.id })}
                href={groupHref(group)}
                onNavigate={navigate}
              />
            ))}
          </PanelSection>
        ) : null}
        {selectedNode?.kind === "external" || selectedEdge?.kind === "manual" ? (
          <div className="space-y-2 px-2">
            <p className="text-meta text-muted-foreground">这是你手动标注的{selectedEdge ? "连线" : "外部节点"}，只用来展示，不对应任何转发配置，也没有探测数据。</p>
            <Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={() => setManualOpen(true)}>
              <PenLine className="h-3.5 w-3.5" />编辑标注
            </Button>
          </div>
        ) : panelRuleIds.length + panelTunnelIds.length + panelGroupIds.length === 0 ? (
          <p className="px-2 text-meta text-muted-foreground">没有规则、隧道或组经过这里。</p>
        ) : null}
      </div>
    </div>
  ) : null;

  const zoomControls = (
    <div className={cn("topology-stage-zoom flex items-center gap-0.5 rounded-lg border p-1", !hive && "absolute bottom-3 right-3")}>
                <button type="button" className="topology-stage-button" aria-label="缩小" onClick={() => canvasRef.current?.zoomBy(0.8)}><Minus className="h-4 w-4" /></button>
                {hive ? <button type="button" className="hive-topology-zoom-value" aria-label={`当前缩放 ${Math.round(zoom * 100)}%，适应画布`} onClick={() => canvasRef.current?.fit()}>{Math.round(zoom * 100)}%</button> :
                  <span className="w-11 text-center font-mono text-xs tabular-nums">{Math.round(zoom * 100)}%</span>}
                <button type="button" className="topology-stage-button" aria-label="放大" onClick={() => canvasRef.current?.zoomBy(1.25)}><Plus className="h-4 w-4" /></button>
                <button type="button" className="topology-stage-button" aria-label="适应窗口" title="适应窗口" onClick={() => canvasRef.current?.fit()}><Maximize2 className="h-4 w-4" /></button>
    </div>
  );

  const toggleLineStyle = () => {
    const style = lineStyle === "curve" ? "elbow" : "curve";
    setLineStyle(style);
    store(LINE_STYLE_STORAGE_KEY, style === "elbow" ? "1" : "0");
  };
  const statusControls = (
          <div className={cn("flex flex-wrap gap-1.5", hive && "hive-topology-statuses")} role="group" aria-label="按链路状态筛选">
            {MONITOR_STATUSES.map((status) => (
              <button key={status} type="button" data-status={status} className="topology-status-filter" aria-pressed={statusFilter === status} onClick={() => {
                setStatusFilter((current) => current === status ? null : status);
                setSelection(null);
              }}>
                <span className="topology-state" data-status={status}>{MONITOR_STATUS[status]}</span>
                <strong className="font-mono text-xs tabular-nums">{graph ? counts[status] : "—"}</strong>
              </button>
            ))}
          </div>
  );
  const owners = graph?.owners || [];

  return (
    <div className="flex min-w-0 flex-col gap-4" data-topology-monitor="">
      <WorkspaceHeader
        title="网络拓扑"
        description={hive ? undefined : "查看从入口到目标的链路、延迟和实时流量。"}
        status={hive && graph ? `${visible.nodes.length} 个节点 · ${visible.edges.length} 条连线` : undefined}
        actions={hive && view === "graph" ? <>
          <Button variant="outline" onClick={resetLayout} disabled={!visible.nodes.length}><LayoutGrid aria-hidden="true" />自动排列</Button>
          {!isMobile && <Button variant="outline" disabled={graphQuery.isFetching} onClick={() => void graphQuery.refetch()}><RefreshCw aria-hidden="true" />刷新</Button>}
        </> : undefined}
      />

      <div className={hive ? "hive-topology-control-area" : "contents"}>
      <div className={hive ? "hive-topology-primary" : "contents"}>
      <div className={cn("topology-view-tabs inline-flex h-9 w-full items-center gap-0.5 self-start rounded-md bg-[var(--fx-l3-control-fill)] p-[3px] sm:w-auto", hive && "hive-topology-tabs")} role="tablist" aria-label="怎么看" data-testid="topology-view-switch">
        {([["graph", "拓扑图"], ["lines", "我的线路"]] as const).map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={view === value}
            onClick={() => setView(value)}
            className={cn(
              "inline-flex h-full flex-1 items-center justify-center whitespace-nowrap rounded-inner px-4 text-[13px] font-medium text-muted-foreground transition-all hover:text-foreground sm:flex-none",
              view === value && "bg-[image:var(--fx-primary-gradient)] font-semibold text-[var(--fx-primary-text)] hover:text-[var(--fx-primary-text)]",
            )}
          >
            {hive && (value === "graph" ? <Network aria-hidden="true" /> : <Route aria-hidden="true" />)}{label}
          </button>
        ))}
      </div>

      {hive && view === "graph" && <button type="button" className="hive-topology-filter-toggle" aria-controls="hive-topology-advanced" aria-expanded={filtersOpen} onClick={() => setFiltersOpen((open) => !open)}><ListFilter aria-hidden="true" />全部类型</button>}
      </div>
      {hive && view === "graph" && <div className="hive-topology-quick" role="group" aria-label="快速筛选链路">
        <button type="button" className="hive-topology-chip" data-status="running" aria-pressed={statusFilter === "running"} onClick={() => { setStatusFilter((value) => value === "running" ? null : "running"); setSelection(null); }}><i aria-hidden="true" />正常 <strong className="sr-only">{graph ? counts.running : "—"}</strong></button>
        <button type="button" className="hive-topology-chip" data-status="attention" aria-pressed={statusFilter === "attention"} onClick={() => { setStatusFilter((value) => value === "attention" ? null : "attention"); setSelection(null); }}><i aria-hidden="true" />待处理 <strong className="sr-only">{graph ? counts.degraded + counts.failed : "—"}</strong></button>
        <Button variant="outline" size="sm" onClick={toggleLineStyle}><Waypoints aria-hidden="true" />{lineStyle === "curve" ? "平滑曲线" : "直角折线"}</Button>
      </div>}
      </div>

      {view === "lines" ? (
        <div className="flex flex-col gap-3">
          <div className="relative min-w-0">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              aria-label="搜索线路"
              placeholder="搜索规则名、主机、地址、落地节点"
              className="fx-search-pill w-full pr-9"
            />
            {query ? (
              <button type="button" aria-label="清空搜索" className="absolute right-2 top-1/2 inline-flex h-4 w-4 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground hover:text-foreground" onClick={() => setQuery("")}>
                <XCircle className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>
          <MyLinesSection searchQuery={query.trim().toLowerCase()} isAdmin={isAdmin} />
        </div>
      ) : (
      <>


      <div id={hive ? "hive-topology-advanced" : undefined} className={hive ? "hive-topology-filters" : "contents"} hidden={hive && !filtersOpen}>
      <div className="flex flex-col gap-2" data-testid="topology-toolbar">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {statusControls}
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            {graphQuery.dataUpdatedAt ? <span className="tabular-nums">更新于 {new Date(graphQuery.dataUpdatedAt).toLocaleTimeString()}</span> : null}
            <Button variant="outline" size="sm" className="h-8" disabled={graphQuery.isFetching} onClick={() => void graphQuery.refetch()}>
              <RefreshCw className={cn("h-3.5 w-3.5", graphQuery.isFetching && "motion-safe:animate-spin")} />刷新
            </Button>
          </div>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              aria-label="搜索节点或规则"
              placeholder="搜索主机、地址、规则名、端口"
              className="fx-search-pill w-full pr-9"
            />
            {query ? (
              <button type="button" aria-label="清空搜索" className="absolute right-2 top-1/2 inline-flex h-4 w-4 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground hover:text-foreground" onClick={() => setQuery("")}>
                <XCircle className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>
          <div className="flex items-center gap-3">
            {hive && <Button type="button" variant="outline" size="sm" aria-pressed={editingLayout} onClick={() => setEditingLayout((value) => !value)}><Move aria-hidden="true" />{editingLayout ? "完成布局" : "拖拽布局"}</Button>}
            {isAdmin ? (
              <Select value={ownerFilter} onValueChange={(value) => { setOwnerFilter(value); setSelection(null); setEditingLayout(false); }}>
                <SelectTrigger aria-label="按用户筛选" className="h-8 w-full text-xs sm:w-[170px]">
                  <SelectValue placeholder="全部用户" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">全部用户</SelectItem>
                  {owners.map((owner) => (
                    <SelectItem key={owner.id} value={String(owner.id)}>{owner.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : null}
            <Button type="button" variant="outline" size="sm" className="h-8 shrink-0 text-xs" onClick={() => setManualOpen(true)} title="画上没装 Agent 的外部节点和连线，只是展示">
              <PenLine className="h-3.5 w-3.5" />标注外部专线
            </Button>
            <label className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
              <Switch
                checked={showTargets}
                onCheckedChange={toggleShowTargets}
                aria-label="显示外部目标"
                className="switch-compact"
              />
              外部目标
            </label>
          </div>
        </div>
        <div className="fx-chip-scroller min-w-0 items-center" role="group" aria-label="连线种类">
          {TOPOLOGY_EDGE_KINDS.map((kind) => {
            const active = kinds.has(kind);
            return (
              <button key={kind} type="button" aria-pressed={active} className={cn("fx-chip", active && "fx-chip-on")} onClick={() => toggleKind(kind)}>
                <span className="inline-block h-0.5 w-3 rounded-full" style={{ background: TOPOLOGY_KIND_COLORS[kind] }} aria-hidden="true" />
                <span>{TOPOLOGY_EDGE_KIND_LABELS[kind]}</span>
              </button>
            );
          })}
        </div>
        {focusLabel ? (
          <div className="flex items-center gap-2">
            <span className="inline-flex min-w-0 items-center gap-1.5 rounded-full bg-primary/10 px-3 py-1 text-xs text-foreground">
              <Crosshair className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">聚焦：{focusLabel}</span>
              {!focusSets && graph ? <span className="text-muted-foreground">（当前筛选下看不到它）</span> : null}
            </span>
            <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => setFocus(null)}>取消聚焦</Button>
          </div>
        ) : null}
      </div>
      </div>

      <div className={cn("relative min-w-0", hive && "hive-topology-work", hive && panel && !isMobile && "hive-topology-with-detail")}>
        <div ref={stageRef} className="topology-stage overflow-hidden rounded-xl border border-border" data-testid="topology-stage">
          {!hive && visible.nodes.length > 0 ? (
            <div className="topology-stage-tools flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2">
              <span className="font-mono text-xs tabular-nums">{visible.nodes.length} 节点 · {visible.edges.length} 连线</span>
              <div className="flex flex-wrap items-center gap-1.5">
                <div className="topology-segment" role="group" aria-label="连线样式">
                  {([["curve", "平滑曲线"], ["elbow", "直角折线"]] as const).map(([style, label]) => (
                    <button type="button" key={style} aria-pressed={lineStyle === style} onClick={() => {
                      setLineStyle(style);
                      store(LINE_STYLE_STORAGE_KEY, style === "elbow" ? "1" : "0");
                    }}>{label}</button>
                  ))}
                </div>
                <button type="button" className="topology-stage-button" aria-pressed={editingLayout} onClick={() => setEditingLayout((value) => !value)}>
                  <Move className="h-3.5 w-3.5" />{editingLayout ? "完成布局" : "拖拽布局"}
                </button>
                {!hive && (editingLayout || Object.keys(offsets).length > 0) ? (
                  <button type="button" className="topology-stage-button" onClick={resetLayout}><RotateCcw className="h-3.5 w-3.5" />自动排版</button>
                ) : null}
              </div>
            </div>
          ) : null}
          {hive && visible.nodes.length > 0 && <div className="hive-topology-band"><span>入口组 → 出口目标</span>{zoomControls}</div>}
          {graphQuery.isError && !graph ? (
            <DataSectionError label="网络拓扑" error={graphQuery.error} onRetry={() => graphQuery.refetch()} retrying={graphQuery.isFetching} />
          ) : !graph ? (
            <Skeleton className="h-[60svh] w-full" />
          ) : visible.nodes.length === 0 ? (
            <EmptyState
              icon={<Network className="h-6 w-6" />}
              title="还没有可画的链路"
              description={graph.nodes.length > 0 ? "当前筛选下没有可显示的连线。" : "建好转发规则、隧道或转发链以后，这里会按入口到目标画出来。"}
              className="min-h-[50svh]"
            />
          ) : (
            <div className="relative topology-graph-body">
              <TopologyCanvas
                ref={canvasRef}
                nodes={visible.nodes}
                edges={visible.edges}
                layout={layout}
                monitor
                presentation={hive ? "hive" : undefined}
                nodeCaption={hive ? (node) => node.sublabel || topologyRoleText(node) : undefined}
                compact={hive && isMobile}
                lineStyle={lineStyle}
                onScaleChange={setZoom}
                onMoveNode={editingLayout ? moveNode : undefined}
                topInset={hive && visible.nodes.length <= 12 ? 12 : 29}
                columnLabels={columnLabels}
                highlight={highlight}
                selectedId={selection?.id || null}
                ruleNames={ruleNames}
                onSelectNode={(node) => setSelection({ type: "node", id: node.id })}
                onSelectEdge={(edge) => setSelection({ type: "edge", id: edge.id })}
                onClearSelection={() => setSelection(null)}
                className={cn("w-full", hive ? "h-[285px] md:h-[414px]" : "h-[56svh] min-h-[330px] lg:h-[min(58svh,640px)]")}
              />
              {!hive && zoomControls}
              {panel && !isMobile && !hive ? (
                <aside aria-label="拓扑详情" className="topology-monitor-detail absolute inset-y-0 right-0 z-20 flex w-[min(100%,23rem)] flex-col border-l border-border bg-card p-3 shadow-xl">
                  {panel}
                </aside>
              ) : null}
            </div>
          )}
          {graph && visible.nodes.length > 0 ? (
            <div className="topology-stage-tools flex flex-wrap gap-x-4 gap-y-1 border-t px-3 py-2 text-[11px]" data-testid="topology-legend">
              <span className="topology-state" data-status="running">正常</span>
              <span className="topology-state" data-status="degraded">告警</span>
              <span className="topology-state" data-status="failed">异常</span>
              {hive ? <span title="细虚线表示备用；长虚线表示手动标注；流动光点表示有流量">虚线 · 备用路径</span> : <><span>细虚线 · 备用</span><span>长虚线 · 手动标注</span><span>流动光点 · 有流量</span></>}
            </div>
          ) : null}
        </div>
        {panel && !isMobile && hive ? <aside className="hive-topology-inline hive-topology-inspector" aria-label="拓扑详情">{panel}</aside> : null}
      </div>
      {panel && isMobile && hive ? <aside className="hive-topology-inline" aria-label="拓扑详情">{panel}</aside> : null}
      <TopologyLinkCards
        hive={hive}
        edges={visible.edges}
        nodes={nodeById}
        selectedId={selectedEdge?.id}
        onSelect={(edge) => {
          const open = selectedEdge?.id !== edge.id;
          setSelection(open ? { type: "edge", id: edge.id } : null);
          if (open && !isMobile) stageRef.current?.scrollIntoView({ block: "nearest" });
        }}
      />

      {panel && isMobile && !hive ? (
        <div
          className="fixed inset-x-0 z-40 flex max-h-[55svh] flex-col rounded-t-2xl border-t border-border bg-card px-2 pb-3 pt-2 shadow-[0_-8px_24px_rgba(0,0,0,0.12)]"
          style={{ bottom: "var(--forwardx-mobile-bottom-inset, 0px)" }}
          role="dialog"
          aria-label="拓扑详情"
        >
          <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-muted-foreground/30" aria-hidden="true" />
          {panel}
        </div>
      ) : null}
      <TopologyManualEditor open={manualOpen} onOpenChange={setManualOpen} graphNodes={graph?.nodes || []} />
      </>
      )}
    </div>
  );
}
