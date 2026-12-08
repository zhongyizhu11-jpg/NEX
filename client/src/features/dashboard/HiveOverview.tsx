import { Activity, ArrowDownUp, ArrowRight, ArrowRightLeft, Layers3, Network, Plus, RefreshCw, Route, Server } from "lucide-react";
import type { ReactNode } from "react";

import { useMobileNav } from "@/components/ios/navigationContext";
import { systemHealthHeadline, type SystemHealth } from "@/components/SystemStatusHeader";
import { Button } from "@/components/ui/button";
import WorkspaceHeader from "@/components/WorkspaceHeader";
import { formatBytes } from "@shared/formatBytes";

import OpsHomeExtras from "@/features/ops/slots/HomeExtras";
import { rankRuleTraffic, TRAFFIC_RANK_KIND_LABELS, type TrafficBreakdown } from "./trafficRanking";

type HiveOverviewProps = {
  health?: SystemHealth;
  loading: boolean;
  isAdmin: boolean;
  canForward: boolean;
  recentBytes?: number;
  onRefresh: () => void;
  onOpen: (href: string) => void;
  attention: ReactNode;
  quickStart: ReactNode;
  traffic: ReactNode;
  account: ReactNode;
  map: ReactNode;
  breakdown?: TrafficBreakdown | null;
  breakdownError?: ReactNode;
};

export function HiveOverview({
  health, loading, isAdmin, canForward, recentBytes, onRefresh, onOpen, attention,
  quickStart, traffic, account, map, breakdown, breakdownError,
}: HiveOverviewProps) {
  const navigation = useMobileNav();
  // Topology remains in the permission-filtered overflow when Hive is active.
  const topology = navigation?.overflow.find((item) => item.path === "/topology");
  const headline = health ? systemHealthHeadline(health) : null;
  const hasResources = health && (health.hosts.total + health.links.total + health.forwards.total) > 0;
  const status = loading && !health ? "正在检查状态" : !health ? "暂时无法读取状态"
    : hasResources ? headline?.text : "等待接入资源";

  const metrics = [
    ...(isAdmin ? [{ icon: Server, label: "在线主机", value: health?.hosts.online, total: health?.hosts.total }] : []),
    { icon: Route, label: "可用链路", value: health?.links.healthy, total: health?.links.total },
    { icon: ArrowRightLeft, label: "运行规则", value: health?.forwards.running, total: health?.forwards.total },
    { icon: ArrowDownUp, label: "近 24 小时流量", value: recentBytes === undefined ? null : formatBytes(recentBytes), total: null },
  ];
  const ranking = rankRuleTraffic(breakdown, 5).items;
  const routeStages = [
    { name: "入口", icon: Layers3 },
    { name: "链路", icon: Route },
    { name: "目标", icon: Network },
  ];
  const topologyButton = (label: string) => topology && (
    <Button variant="outline" onClick={() => navigation?.navigate(topology)}><Network aria-hidden="true" />{label}</Button>
  );

  return (
    <div className="hive-overview">
      <WorkspaceHeader title="总览" description="主机、链路与转发状态" actions={
        <>
          <Button variant="outline" onClick={onRefresh}><RefreshCw aria-hidden="true" />刷新</Button>
          <Button onClick={() => onOpen("/rules")}><ArrowRight aria-hidden="true" />管理规则</Button>
        </>
      } />

      <div className="hive-overview-lead">
        <section className="hive-hero" aria-labelledby="hive-overview-title">
          <div className="hive-hero-text">
            <span className="hive-kicker"><Activity aria-hidden="true" />实时状态</span>
            <h2 id="hive-overview-title">网络运行概况</h2>
            <p data-tone={hasResources ? headline?.tone : undefined}>{status}</p>
            {topologyButton("查看网络拓扑")}
          </div>
          <ol className="hive-hero-path" aria-label="转发路径">
            {routeStages.map(({ name, icon: Icon }, index) => (
              <li key={name}>
                {index > 0 && <ArrowRight className="hive-route-arrow" aria-hidden="true" />}
                <Icon aria-hidden="true" />
                <span>{name}</span>
              </li>
            ))}
          </ol>
        </section>
        {attention}
      </div>

      <dl className="hive-overview-stats">
        {metrics.map(({ icon: Icon, label, value, total }) => (
          <div key={label} className="hive-stat">
            <Icon aria-hidden="true" />
            <div>
              <dt>{label}</dt>
              <dd>{value ?? "—"}{total == null ? null : <small> / {total}</small>}</dd>
            </div>
          </div>
        ))}
      </dl>

      {!isAdmin && account}
      {quickStart}
      <div className="hive-overview-body">
        {traffic}
        <aside className="hive-overview-side">
          <section className="hive-shortcuts">
            <h2>快捷操作</h2>
            <div>
              {canForward && <Button variant="outline" onClick={() => onOpen("/rules?create=local")}><Plus aria-hidden="true" />新建转发</Button>}
              <Button variant="outline" onClick={() => onOpen("/hosts")}><Server aria-hidden="true" />主机管理</Button>
              {topologyButton("网络拓扑")}
              {isAdmin && <Button variant="outline" onClick={() => onOpen("/tunnels")}><Route aria-hidden="true" />链路管理</Button>}
            </div>
          </section>
          <OpsHomeExtras isAdmin={isAdmin} />
        </aside>
      </div>

      {ranking.length > 0 || breakdownError ? (
        <section className="hive-rule-ranking" aria-labelledby="hive-rule-ranking-title">
          <header>
            <h2 id="hive-rule-ranking-title">转发规则 · 近 24 小时流量</h2>
            <Button variant="ghost" size="sm" onClick={() => onOpen("/rules")}>全部规则<ArrowRight aria-hidden="true" /></Button>
          </header>
          {breakdownError ?? <ul>{ranking.map((rule) => (
            <li key={rule.key}><strong>{rule.name}</strong><span>{TRAFFIC_RANK_KIND_LABELS[rule.kind]}</span><span>{formatBytes(rule.bytes)}</span></li>
          ))}</ul>}
        </section>
      ) : null}
      {map}
      {isAdmin && account}
    </div>
  );
}
