import {
  Activity, ArrowDownUp, ArrowRight, ArrowRightLeft, Cable, ChevronRight, Layers3,
  Network, Plus, RefreshCw, Route, Server, Stethoscope, Target, TriangleAlert,
} from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "wouter";

import QueryErrorState, { failedQueryState } from "@/components/QueryErrorState";
import { useMobileNav } from "@/components/ios/navigationContext";
import { systemHealthHeadline, type SystemHealth } from "@/components/SystemStatusHeader";
import { getFormatLocale } from "@/i18n";
import { describeRuleLatency } from "@/features/rules/ruleCardProps";
import { useOpsFeatures } from "@/features/ops/useOpsFeatures";
import { pollingInterval } from "@/lib/polling";
import { trpc } from "@/lib/trpc";
import { ATTENTION_REASONS, describeAttentionRow, sortAttentionRows, summarizeHiddenAttention, type DashboardAttention } from "@shared/dashboardAttention";
import { isRecoveryEventKind } from "@shared/opsEvents";
import { formatBytes } from "@shared/formatBytes";
import { routeGroupOf } from "@shared/routeGroup";
import { attentionHref } from "./attentionLinks";
import { useHiveRules } from "./hiveRules";
import "./hiveOverview.css";

type HiveOverviewProps = {
  health?: SystemHealth;
  loading: boolean;
  refreshing: boolean;
  isAdmin: boolean;
  canForward: boolean;
  recentBytes?: number;
  onRefresh: () => void;
  quickStart: ReactNode;
  traffic: ReactNode;
  account: ReactNode;
};

function RuleLink({ children }: { children: ReactNode }) {
  return <Link href="/rules" className="hive-home-text-link"><ArrowRight aria-hidden="true" />{children}</Link>;
}

function PendingItems({ attention, loading, isAdmin }: { attention?: DashboardAttention; loading: boolean; isAdmin: boolean }) {
  const rows = sortAttentionRows(attention?.rows ?? []).slice(0, 2);
  const count = attention ? Object.values(attention.totals).reduce((sum, total) => sum + total, 0) : undefined;
  const remaining = attention && summarizeHiddenAttention(attention.totals, rows);
  const now = Date.now();
  return (
    <section className="hive-home-card" id="dashboard-attention" aria-labelledby="hive-home-attention-title">
      <header className="hive-home-card-head">
        <h2 id="hive-home-attention-title">待处理{count !== undefined && <span className="hive-home-count" title={remaining || undefined}>{count}</span>}</h2>
        <RuleLink>查看规则</RuleLink>
      </header>
      {rows.length ? (
        <ul className="hive-home-alerts">
          {rows.map((row) => {
            const { title, detail } = describeAttentionRow(row, now);
            const host = ATTENTION_REASONS[row.reason].kind === "host";
            const Icon = host ? Server : TriangleAlert;
            const href = row.reason === "forward-stalled" ? `/rules?diagnose=${row.id}` : attentionHref(row, { isAdmin });
            const content = <>
              <span className="hive-home-tile" data-tone={row.reason === "host-offline" ? "down" : "warn"}><Icon aria-hidden="true" /></span>
              <span className="hive-home-alert-copy"><strong>{title}</strong><small>{detail}</small></span>
              {href && <ChevronRight className="hive-home-chevron" aria-hidden="true" />}
            </>;
            return <li key={`${row.reason}:${row.id}`}>{href
              ? <Link href={href} className="hive-home-alert">{content}</Link>
              : <div className="hive-home-alert">{content}</div>}</li>;
          })}
        </ul>
      ) : <p className="hive-home-empty">{loading ? "正在检查待处理事项…" : attention ? "暂无待处理事项" : "暂时无法读取待处理事项"}</p>}
      {remaining && <p className="sr-only">{remaining}</p>}
    </section>
  );
}

function RecentActivity({ enabled }: { enabled: boolean }) {
  const query = trpc.ops.events.recent.useQuery({ limit: 3 }, {
    enabled,
    refetchInterval: pollingInterval("slow"),
    staleTime: 15_000,
  });
  if (!enabled) return null;
  const failure = failedQueryState(query);
  return (
    <div className="hive-home-activity" id="activity">
      <h3><Link href="/insights?tab=events">最近动态</Link></h3>
      {failure ? <QueryErrorState compact label="最近动态" {...failure} />
        : query.data?.length ? <ul>{query.data.map((event) => {
          const time = new Date(event.createdAt);
          const tone = event.level === "crit" ? "down" : event.level === "warn" ? "warn" : isRecoveryEventKind(event.kind) ? "good" : "muted";
          return <li key={event.id}>
            <span className="hive-home-dot" data-tone={tone} aria-hidden="true" />
            <span className="sr-only">{event.level === "crit" ? "严重" : event.level === "warn" ? "警告" : "消息"}</span>
            <span>{event.message}</span>
            <time dateTime={time.toISOString()} title={time.toLocaleString(getFormatLocale())}>
              {time.toLocaleTimeString(getFormatLocale(), { hour: "2-digit", minute: "2-digit" })}
            </time>
          </li>;
        })}</ul> : <p className="hive-home-empty">{query.isLoading ? "正在读取动态…" : "暂无动态"}</p>}
    </div>
  );
}

const RULE_STATUS = { running: "运行中", pending: "待处理", error: "异常", disabled: "已停用" } as const;

export function HiveOverview({ health, loading, refreshing, isAdmin, canForward, recentBytes, onRefresh, quickStart, traffic, account }: HiveOverviewProps) {
  const navigation = useMobileNav();
  const topology = navigation?.overflow.find((item) => item.path === "/topology");
  const opsEnabled = useOpsFeatures();
  const { rules, featured, loading: rulesLoading, failure, refresh: refreshRules } = useHiveRules(isAdmin);
  const hasResources = health && (health.hosts.total + health.links.total + health.forwards.total) > 0;
  const attentionCount = health?.attention ? Object.values(health.attention.totals).reduce((sum, value) => sum + value, 0) : 0;
  const status = !health ? (loading ? "正在检查状态…" : "暂时无法读取状态")
    : hasResources ? (attentionCount ? `${featured ? "核心链路正常，" : ""}${attentionCount} 项需要关注。` : systemHealthHeadline(health).text) : "等待接入资源";
  const diagnosticRule = featured ?? rules.find((rule) => rule.state !== "disabled") ?? rules[0];
  const metrics = [
    ...(isAdmin ? [{ icon: Server, label: "在线主机", value: health?.hosts.online, suffix: health ? `/ ${health.hosts.total}` : null }] : []),
    { icon: Route, label: "可用链路", value: health?.links.healthy, suffix: health ? `/ ${health.links.total}` : null },
    { icon: ArrowRightLeft, label: "运行规则", value: health?.forwards.running, suffix: health ? `/ ${health.forwards.total}` : null },
    { icon: ArrowDownUp, label: "近 24 小时流量", value: recentBytes === undefined ? undefined : formatBytes(recentBytes).split(" ")[0], suffix: recentBytes === undefined ? null : formatBytes(recentBytes).split(" ")[1] },
  ];
  const stages = featured ? [
    { icon: featured.entryIsGroup ? Layers3 : Server, label: featured.entry, detail: featured.entryDetail },
    ...(featured.tunnel ? [{ icon: Cable, label: featured.tunnel, detail: "隧道" }] : []),
    { icon: featured.tunnel ? Server : Target, label: featured.destination, detail: featured.tunnel ? "出口" : "目标" },
  ] : [];

  return (
    <div className="hive-home">
      <header className="hive-home-page-head">
        <div><h1>总览</h1><p>主机、链路与转发状态</p></div>
        <div className="hive-home-actions">
          <button type="button" className="hive-home-button hive-home-refresh" disabled={refreshing} onClick={() => { onRefresh(); refreshRules(); }}><RefreshCw aria-hidden="true" />刷新</button>
          <Link className="hive-home-button hive-home-primary" href="/rules"><ArrowRight aria-hidden="true" />管理规则</Link>
        </div>
      </header>

      <div className="hive-home-columns">
        <section className="hive-home-card hive-home-hero" aria-labelledby="hive-home-hero-title">
          <div className="hive-home-hero-copy">
            <span className="hive-home-kicker"><Activity aria-hidden="true" />实时状态</span>
            <h2 id="hive-home-hero-title">网络运行概况</h2>
            <p role="status">{status}</p>
            {topology && <Link href={topology.path} className="hive-home-button"><Network aria-hidden="true" />查看网络拓扑</Link>}
          </div>
          {featured && (
            <figure className="hive-home-route">
              <figcaption>正在运行的链路</figcaption>
              <ol>
                {stages.map(({ icon: Icon, label, detail }, index) => (
                  <li key={index}>
                    {index > 0 && <ArrowRight className="hive-home-route-arrow" aria-hidden="true" />}
                    <span className="hive-home-route-node">
                      <Icon aria-hidden="true" />
                      <span><strong title={label || undefined}>{label}</strong>{detail && <small>{detail}</small>}</span>
                    </span>
                  </li>
                ))}
              </ol>
              <p className="hive-home-route-foot"><span className="hive-home-dot" data-tone="good" aria-hidden="true" />{featured.name}{featured.latency !== null && <> · 最近延迟 <RuleLatency rule={featured} /></>}</p>
            </figure>
          )}
        </section>
        <PendingItems attention={health?.attention} loading={loading} isAdmin={isAdmin} />
      </div>

      <dl className="hive-home-stats" aria-label="核心指标">
        {metrics.map(({ icon: Icon, label, value, suffix }) => (
          <div className="hive-home-card hive-home-stat" key={label}>
            <span className="hive-home-tile"><Icon aria-hidden="true" /></span>
            <div><dt>{label}</dt><dd>{value ?? "—"}{suffix && <small> {suffix}</small>}</dd></div>
          </div>
        ))}
      </dl>

      {!isAdmin && account}
      {quickStart}
      <div className="hive-home-columns">
        {traffic}
        <section className="hive-home-card" aria-labelledby="hive-home-shortcuts-title">
          <header className="hive-home-card-head"><h2 id="hive-home-shortcuts-title">快捷操作</h2></header>
          <div className="hive-home-shortcuts">
            {canForward && <Link href="/rules?create=local" className="hive-home-button"><Plus aria-hidden="true" />新建转发</Link>}
            <Link href="/hosts" className="hive-home-button"><Server aria-hidden="true" />主机管理</Link>
            {topology && <Link href={topology.path} className="hive-home-button"><Network aria-hidden="true" />网络拓扑</Link>}
            {diagnosticRule && <Link href={`/rules?diagnose=${diagnosticRule.id}`} className="hive-home-button"><Stethoscope aria-hidden="true" />延迟测试</Link>}
          </div>
          <RecentActivity enabled={isAdmin && opsEnabled} />
        </section>
      </div>

      <section className="hive-home-card" aria-labelledby="hive-home-rules-title">
        <header className="hive-home-card-head">
          <h2 id="hive-home-rules-title">常用规则</h2>
          <RuleLink>全部规则</RuleLink>
        </header>
        {failure ? <div className="hive-home-empty"><QueryErrorState compact label="规则" {...failure} /></div>
          : rules.length ? (
            <table className="hive-home-rule-table">
              <thead><tr><th scope="col">规则</th><th scope="col">路径</th><th scope="col">状态</th><th scope="col">延迟</th></tr></thead>
              <tbody>{rules.map((rule) => {
                const href = `/rules?${routeGroupOf(rule.source) ? "line" : "diagnose"}=${rule.id}`;
                return <tr key={rule.id}>
                  <th scope="row"><Link href={href} title={rule.name}>{rule.name}</Link></th>
                  <td title={rule.path || undefined}>{rule.path || "—"}</td>
                  <td><span className="hive-home-pill" data-state={rule.state} title={rule.statusTitle}><span className="hive-home-dot" aria-hidden="true" />{RULE_STATUS[rule.state]}</span></td>
                  <td><span className="hive-home-rule-tail"><RuleLatency rule={rule} /><Link href={href} aria-label={`查看 ${rule.name}`}><ChevronRight aria-hidden="true" /></Link></span></td>
                </tr>;
              })}</tbody>
            </table>
          ) : <p className="hive-home-empty">{rulesLoading ? "正在读取规则…" : "暂无转发规则"}</p>}
      </section>
      {isAdmin && account}
    </div>
  );
}

function RuleLatency({ rule }: { rule: ReturnType<typeof useHiveRules>["rules"][number] }) {
  if (rule.latency === null) return <span>—</span>;
  const { title, atLeast } = describeRuleLatency(rule.probe, rule.latency);
  return <strong title={title}>{atLeast ? "≥ " : ""}{Math.round(rule.latency)} ms</strong>;
}
