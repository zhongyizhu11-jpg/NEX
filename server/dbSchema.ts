import crypto from "node:crypto";
import type { Pool, RowDataPacket } from "mysql2/promise";
import { quoteIdentifierFor } from "./dbRuntime";
import type Database from "better-sqlite3";
import type pg from "pg";
import { getDatabaseKind, getPool, getPostgresPool, getSqlite, type DatabaseKind } from "./dbRuntime";
import { OPS_TABLE_DEFS } from "./ops/opsTables";
import { IP_CHANGE_TABLE_DEFS } from "./ipChange/tables";
import { HOST_REPLACE_TABLE_DEFS } from "./hostReplace/tables";

export type ColumnType = "id" | "text" | "longtext" | "varchar" | "int" | "bigint" | "bool" | "epoch";

export type ColumnDef = {
  name: string;
  type: ColumnType;
  notNull?: boolean;
  default?: string | number | boolean | null | "now";
  length?: number;
};

export type TableDef = {
  name: string;
  columns: ColumnDef[];
  unique?: string[][];
  indexes?: string[][];
};

const c = (name: string, type: ColumnType, opts: Omit<ColumnDef, "name" | "type"> = {}): ColumnDef => ({ name, type, ...opts });

export const MIGRATION_TABLES = [
  "users",
  "hosts",
  "host_groups",
  "host_group_members",
  "tunnels",
  "tunnel_exit_nodes",
  "tunnel_hops",
  "forward_rule_tunnel_exits",
  "forward_rules",
  "forward_groups",
  "forward_group_members",
  "forward_group_events",
  "forward_rule_route_events",
  "route_path_quality_stats",
  "proxy_nodes",
  "proxy_inbounds",
  "proxy_inbound_users",
  "host_tls_inbounds",
  "rule_sni_names",
  // 转发规则的个人分组（server/ops/ruleGroupsTables.ts）：组在前，成员指向组、规则和用户
  "rule_groups",
  "rule_group_members",
  "proxy_sub_tokens",
  "proxy_node_shares",
  "proxy_sub_access_logs",
  "proxy_sub_devices",
  "proxy_sub_templates",
  "proxy_sub_sources",
  "host_metrics",
  "host_traffic_counters",
  "user_traffic_counters",
  "forward_rule_traffic_counters",
  "traffic_stats",
  "traffic_stat_buckets",
  "agent_traffic_reports",
  "tunnel_latency_stats",
  "forward_group_latency_stats",
  "latency_daily_stats",
  "host_probe_services",
  "host_probe_service_stats",
  "host_probe_service_hourly",
  "ip_geo_cache",
  "agent_tokens",
  "tcping_stats",
  "forward_tests",
  "user_host_permissions",
  "user_tunnel_permissions",
  "user_forward_group_permissions",
  "system_settings",
  "payment_orders",
  "subscription_plans",
  "subscription_plan_hosts",
  "subscription_plan_tunnels",
  "subscription_plan_forward_groups",
  "subscription_plan_proxy_nodes",
  "subscription_plan_prices",
  "subscription_plan_traffic_addons",
  "user_subscriptions",
  "user_traffic_addons",
  "balance_transactions",
  "traffic_billing_configs",
  "traffic_billing_records",
  "traffic_billing_usage",
  "traffic_billing_rule_usage",
  "user_traffic_billing_permissions",
  "redemption_codes",
  "discount_codes",
  "discount_code_plans",
  "announcements",
  "announcement_reads",
  "tickets",
  "ticket_messages",
  "plugins",
  "plugin_store_sources",
  "plugin_assets",
  "plugin_agent_states",
  "config_audit_events",
  // 朱砂主题那组运维功能里要跟着迁移走的配置表（和 server/ops/opsTables.ts 的 OPS_MIGRATION_TABLES 一致，测试盯着）
  "firewall_host_policies",
  "firewall_blocked_ips",
  "ops_agent_relay",
  "api_tokens",
  "user_passkeys",
  "referral_commissions",
  // 自动换 IP（server/ipChange/tables.ts）：云账号、每台主机的配置、更换记录
  "ip_change_cloud_accounts",
  "ip_change_host_configs",
  "ip_change_events",
  // 主机网络画像（server/ops/netProfileTables.ts）：每台主机最近一次的双栈 / 25 端口 / DNSBL 检测
  "host_network_profiles",
  // 流媒体 / AI 解锁检测的结果（server/ops/unlockTables.ts），跟着主机走
  "host_unlock_checks",
  // 节点池（server/ops/nodePoolTables.ts）：线路里一层候选用的机器分组
  "node_pools",
  // 已安装的界面主题包（server/ops/uiThemesTables.ts）：站点默认主题的样式在这里，换面板不带着就成了经典
  "ui_theme_packages",
  // 网络拓扑上手动标注的外部节点 / 连线（server/ops/topologyManualTables.ts）：节点在前，连线引用它
  "topology_manual_nodes",
  "topology_manual_links",
  // 用户每天的规则流量（server/ops/userTrafficDailyTables.ts，从流量桶汇总来的历史）
  "user_traffic_daily",
  // 商城对接（server/shopSync/tables.ts）：商城用户绑定和回调记录（幂等键），丢了会重复开通
  "shop_sync_users",
  "shop_sync_orders",
] as const;

const LAST_AUTO_TRAFFIC_RESET_BACKFILL_MARKER = "last-auto-traffic-reset-backfill-v1";

function backfillSqliteLastAutoTrafficReset(sqlite: Database.Database) {
  const migrate = sqlite.transaction(() => {
    const claimed = sqlite.prepare(
      "INSERT OR IGNORE INTO system_settings (key, value, updatedAt) VALUES (?, '1', unixepoch())",
    ).run(LAST_AUTO_TRAFFIC_RESET_BACKFILL_MARKER);
    if (claimed.changes === 0) return;
    sqlite.exec(
      'UPDATE "users" SET "lastAutoTrafficReset" = "lastTrafficReset" WHERE "lastAutoTrafficReset" IS NULL AND "lastTrafficReset" IS NOT NULL',
    );
  });
  migrate();
}

async function backfillMysqlLastAutoTrafficReset(pool: Pool) {
  const [rows] = await pool.query<any[]>(
    "SELECT `key` FROM `system_settings` WHERE `key` = ? LIMIT 1",
    [LAST_AUTO_TRAFFIC_RESET_BACKFILL_MARKER],
  );
  if (rows.length > 0) return;
  await pool.query(
    'UPDATE `users` SET `lastAutoTrafficReset` = `lastTrafficReset` WHERE `lastAutoTrafficReset` IS NULL AND `lastTrafficReset` IS NOT NULL',
  );
  await pool.execute(
    "INSERT INTO system_settings (`key`, value, updatedAt) VALUES (?, '1', UNIX_TIMESTAMP()) ON DUPLICATE KEY UPDATE `key` = `key`",
    [LAST_AUTO_TRAFFIC_RESET_BACKFILL_MARKER],
  );
}

async function backfillPostgresqlLastAutoTrafficReset(pool: pg.Pool) {
  await pool.query(
    `WITH claimed AS (
       INSERT INTO "system_settings" ("key", value, "updatedAt")
       VALUES ($1, '1', FLOOR(EXTRACT(EPOCH FROM NOW()))::INT)
       ON CONFLICT ("key") DO NOTHING
       RETURNING "key"
     )
     UPDATE "users"
     SET "lastAutoTrafficReset" = "lastTrafficReset"
     WHERE "lastAutoTrafficReset" IS NULL
       AND "lastTrafficReset" IS NOT NULL
       AND EXISTS (SELECT 1 FROM claimed)`,
    [LAST_AUTO_TRAFFIC_RESET_BACKFILL_MARKER],
  );
}

/*
  旧版本的隧道可能没有 secret，运行时会退回到从隧道/主机 id 推导的「密钥」，谁都算得出。
  每次启动把空 secret 补成随机值。这会让这些旧隧道的密钥变化，Agent 下次心跳会按新配置
  重新下发，属于预期行为。只改空值，所以重复执行是安全的。
*/
function newTunnelSecret() {
  return crypto.randomBytes(32).toString("hex");
}

function backfillSqliteTunnelSecrets(sqlite: Database.Database) {
  const rows = sqlite.prepare('SELECT "id" FROM "tunnels" WHERE "secret" IS NULL OR "secret" = \'\'').all() as Array<{ id: number }>;
  const update = sqlite.prepare('UPDATE "tunnels" SET "secret" = ? WHERE "id" = ? AND ("secret" IS NULL OR "secret" = \'\')');
  for (const row of rows) update.run(newTunnelSecret(), row.id);
}

async function backfillMysqlTunnelSecrets(pool: Pool) {
  const [rows] = await pool.query<any[]>("SELECT `id` FROM `tunnels` WHERE `secret` IS NULL OR `secret` = ''");
  for (const row of rows) {
    await pool.execute("UPDATE `tunnels` SET `secret` = ? WHERE `id` = ? AND (`secret` IS NULL OR `secret` = '')", [newTunnelSecret(), row.id]);
  }
}

async function backfillPostgresqlTunnelSecrets(pool: pg.Pool) {
  const { rows } = await pool.query('SELECT "id" FROM "tunnels" WHERE "secret" IS NULL OR "secret" = \'\'');
  for (const row of rows) {
    await pool.query('UPDATE "tunnels" SET "secret" = $1 WHERE "id" = $2 AND ("secret" IS NULL OR "secret" = \'\')', [newTunnelSecret(), row.id]);
  }
}

const tables: TableDef[] = [
  {
    name: "users",
    columns: [
      c("id", "id"), c("username", "text", { notNull: true }), c("password", "text", { notNull: true }),
      c("name", "text"), c("email", "text"), c("emailVerified", "bool", { notNull: true, default: false }), c("emailVerifiedAt", "epoch"), c("displayRemark", "text"), c("avatar", "text"),
      c("avatarChangeDay", "varchar", { length: 16 }), c("avatarChangeCount", "int", { notNull: true, default: 0 }), c("role", "varchar", { length: 32, notNull: true, default: "user" }), c("accountEnabled", "bool", { notNull: true, default: true }),
      c("canAddRules", "bool", { notNull: true, default: false }), c("forwardAccessPauseReason", "varchar", { length: 64 }), c("maxRules", "int", { notNull: true, default: 0 }),
      c("maxProxyInbounds", "int", { notNull: true, default: 0 }), c("maxProxySubTokens", "int", { notNull: true, default: 0 }),
      // 可空：留空 = 跟随全局上限，0 = 一台都不许加（见 drizzle/schema.ts）。
      c("maxSelfServiceHosts", "int"),
      c("maxPorts", "int", { notNull: true, default: 0 }), c("allowedForwardTypes", "text"),
      c("allowForwardXTunnel", "bool", { notNull: true, default: false }), c("allowProxySubscription", "bool", { notNull: true, default: false }), c("gostRateLimitIn", "int", { notNull: true, default: 0 }),
      c("gostRateLimitOut", "int", { notNull: true, default: 0 }), c("maxConnections", "int", { notNull: true, default: 0 }),
      c("maxIPs", "int", { notNull: true, default: 0 }), c("balanceCents", "bigint", { notNull: true, default: 0 }),
      c("manualCanAddRules", "bool", { notNull: true, default: false }), c("manualMaxRules", "int", { notNull: true, default: 0 }),
      c("manualMaxProxyInbounds", "int", { notNull: true, default: 0 }), c("manualMaxProxySubTokens", "int", { notNull: true, default: 0 }),
      c("manualMaxPorts", "int", { notNull: true, default: 0 }), c("manualMaxConnections", "int", { notNull: true, default: 0 }),
      c("manualMaxIPs", "int", { notNull: true, default: 0 }), c("manualAllowForwardXTunnel", "bool", { notNull: true, default: false }), c("manualAllowProxySubscription", "bool", { notNull: true, default: false }),
      // 订阅设备数上限、指定模板、按用户的自定义规则（见 drizzle/schema.ts）。
      c("maxProxyDevices", "int", { notNull: true, default: 0 }), c("manualMaxProxyDevices", "int", { notNull: true, default: 0 }),
      c("proxySubTemplateId", "int", { notNull: true, default: 0 }), c("proxySubCustomRules", "longtext"),
      c("manualGostRateLimitIn", "int", { notNull: true, default: 0 }), c("manualGostRateLimitOut", "int", { notNull: true, default: 0 }),
      c("forwardBurstMbps", "int", { notNull: true, default: 0 }), c("forwardBurstSeconds", "int", { notNull: true, default: 0 }),
      c("manualTrafficLimit", "bigint", { notNull: true, default: 0 }), c("manualExpiresAt", "epoch"),
      c("trafficLimit", "bigint", { notNull: true, default: 0 }), c("trafficUsed", "bigint", { notNull: true, default: 0 }),
      c("trafficBillingResetBytes", "bigint", { notNull: true, default: 0 }),
      c("expiresAt", "epoch"), c("trafficAutoReset", "bool", { notNull: true, default: false }),
      c("trafficResetDay", "int", { notNull: true, default: 1 }), c("lastTrafficReset", "epoch"), c("lastAutoTrafficReset", "epoch"),
      c("telegramId", "text"), c("telegramUsername", "text"), c("telegramFirstName", "text"), c("telegramLastName", "text"),
      c("telegramLinkedAt", "epoch"), c("telegramLastSeenAt", "epoch"), c("telegramAnnouncementSubscribed", "bool", { notNull: true, default: false }), c("uiLayout", "varchar", { length: 16 }), c("uiPreferences", "text"), c("telegramBindCode", "text"),
      c("telegramBindCodeExpiresAt", "epoch"), c("telegramLoginCode", "text"), c("telegramLoginCodeExpiresAt", "epoch"),
      c("twoFactorEnabled", "bool", { notNull: true, default: false }), c("twoFactorSecret", "text"), c("twoFactorEnabledAt", "epoch"),
      c("googleSub", "varchar", { length: 191 }), c("googleEmail", "text"), c("googleLinkedAt", "epoch"),
      c("discordId", "varchar", { length: 32 }), c("discordUsername", "text"), c("discordEmail", "text"), c("discordLinkedAt", "epoch"),
      c("discordDmBlockedAt", "epoch"),
      // 通用 OIDC 登录（server/oidcLoginService.ts）：按 (oidcIssuer, oidcSub) 认人，两列一起建唯一索引。
      c("oidcIssuer", "varchar", { length: 191 }), c("oidcSub", "varchar", { length: 191 }), c("oidcEmail", "text"), c("oidcLinkedAt", "epoch"),
      c("browserSessionToken", "text"), c("mobileSessionToken", "text"), c("telegramSessionToken", "text"),
      c("createdAt", "epoch", { notNull: true, default: "now" }), c("updatedAt", "epoch", { notNull: true, default: "now" }),
      c("lastSignedIn", "epoch", { notNull: true, default: "now" }),
      // 邀请返利：自己的邀请码（第一次打开邀请页才生成）和邀请人（注册时绑定，见 shared/referral.ts）。
      c("inviteCode", "varchar", { length: 32 }), c("inviterId", "int"),
      // 绑定邀请人的时刻：这之前下的单不返利（老数据为空，按注册时刻算）。
      c("inviterBoundAt", "epoch"),
    ],
    unique: [["username"], ["telegramId"], ["telegramBindCode"], ["telegramLoginCode"], ["inviteCode"], ["googleSub"], ["discordId"], ["oidcIssuer", "oidcSub"]],
    indexes: [["inviterId"]],
  },
  {
    name: "auth_sessions",
    columns: [
      c("id", "id"), c("sid", "varchar", { length: 80, notNull: true }), c("userId", "int", { notNull: true }),
      c("kind", "varchar", { length: 32, notNull: true, default: "browser" }), c("expiresAt", "epoch", { notNull: true }),
      c("revokedAt", "epoch"), c("revokeReason", "varchar", { length: 64 }),
      c("createdAt", "epoch", { notNull: true, default: "now" }), c("lastSeenAt", "epoch", { notNull: true, default: "now" }),
      // 个人资料 › 已登录设备（server/ops/sessionDevices.ts）：最近一次请求的浏览器标识和来源 IP。
      c("userAgent", "varchar", { length: 512 }), c("ip", "varchar", { length: 64 }),
    ],
    unique: [["sid"]],
    indexes: [["userId"], ["userId", "kind"], ["expiresAt"]],
  },
  {
    name: "hosts",
    columns: [
      c("id", "id"), c("name", "text", { notNull: true }), c("ip", "text", { notNull: true }),
      c("rateLimitMbps", "int", { notNull: true, default: 0 }),
      // 线路带宽（Mbps）：这台机器能跑多快。负载均衡按它分连接（订阅的负载均衡组、出口组按权重、入口组排序）。0 = 没填。
      c("lineBandwidthMbps", "int", { notNull: true, default: 0 }),
      c("ipv4", "text"), c("ipv6", "text"), c("hostType", "varchar", { length: 32, notNull: true, default: "slave" }),
      c("agentToken", "text"), c("entryIp", "text"), c("tunnelEntryIp", "text"), c("osInfo", "text"), c("cpuInfo", "text"),
      c("memoryTotal", "bigint"), c("agentVersion", "text"), c("fxpVersion", "varchar", { length: 64 }),
      c("runtimeVersion", "varchar", { length: 64 }), c("agentCapabilities", "text"),
      // Agent 的发行来源（nex / forwardx，shared/agentDistribution.ts）和「这次升级要换成哪一家的 Agent」。
      c("agentDistribution", "varchar", { length: 32 }), c("agentUpgradeTargetDistribution", "varchar", { length: 32 }),
      // Agent 2.2.256 起上报：能不能开 IPv6 监听（shared/hostIpv6Listen.ts）。NULL = 没报过，按能用。
      c("ipv6ListenAvailable", "bool"),
      c("mimicAvailable", "bool"), c("mimicVersion", "text"), c("mimicStatus", "varchar", { length: 64 }),
      c("mimicMessage", "text"), c("mimicCheckedAt", "epoch"),
      c("mimicRuntimeStatus", "varchar", { length: 32 }), c("mimicRuntimeMessage", "text"), c("mimicRuntimeCheckedAt", "epoch"),
      c("agentBootId", "varchar", { length: 128 }), c("agentBootedAt", "epoch"), c("agentProcessId", "int"), c("agentProcessStartedAt", "epoch"),
      c("agentLastReceivedRevision", "bigint", { notNull: true, default: 0 }), c("agentLastAppliedRevision", "bigint", { notNull: true, default: 0 }),
      c("agentLastReceivedHash", "varchar", { length: 64 }), c("agentLastAppliedHash", "varchar", { length: 64 }),
      c("agentRecoveryStartedAt", "epoch"), c("agentRecoveryCompletedAt", "epoch"),
      c("agentRecoveryExpected", "int", { notNull: true, default: 0 }), c("agentRecoveryReady", "int", { notNull: true, default: 0 }),
      c("agentUpgradeRequested", "bool", { notNull: true, default: false }),
      c("agentUpgradeTargetVersion", "text"), c("agentUpgradeReleaseVersion", "text"), c("agentUpgradeRequestedAt", "epoch"), c("purchasedAt", "epoch"), c("stoppedAt", "epoch"),
      c("billingCycleMonths", "int", { notNull: true, default: 1 }), c("billingMonth", "int", { notNull: true, default: 1 }),
      c("billingDay", "int", { notNull: true, default: 1 }), c("expiryHandling", "varchar", { length: 24, notNull: true, default: "none" }),
      c("trafficLimit", "bigint", { notNull: true, default: 0 }), c("trafficMeasureMode", "varchar", { length: 16, notNull: true, default: "both" }),
      // 主机账本（shared/hostLedger.ts）：每期费用（分，0 = 没填）、币种、固定费用 / 按 95 值计费、95 单价（分 / Mbps / 月）。
      c("costCents", "bigint", { notNull: true, default: 0 }), c("costCurrency", "varchar", { length: 8, notNull: true, default: "CNY" }),
      c("bandwidthBilling", "varchar", { length: 16, notNull: true, default: "fixed" }), c("p95PriceCents", "bigint", { notNull: true, default: 0 }),
      c("trafficFailoverEnabled", "bool", { notNull: true, default: false }), c("trafficFailoverThresholdPercent", "int", { notNull: true, default: 100 }),
      c("trafficFailoverExcluded", "bool", { notNull: true, default: false }),
      // 节点维护（2.3.496）：从所有线路、转发组、入口组、出口组的候选里拿掉，经过它的连接先切走。
      c("maintenanceMode", "bool", { notNull: true, default: false }), c("maintenanceSince", "epoch"), c("maintenanceNote", "text"),
      c("egressShapingMode", "varchar", { length: 16, notNull: true, default: "off" }), c("egressMbps", "int", { notNull: true, default: 0 }),
      c("flowOffload", "bool", { notNull: true, default: false }),
      // 这台机器上下线要不要推 Telegram / Discord（上游 2.3.285）。只管推送，不影响离线判定、事件和故障转移。
      c("hostStatusNotifyEnabled", "bool", { notNull: true, default: true }),
      // 只放行白名单 IP 的机器：别的机器（包括它自己经公网 IP 绕回来）连不上是正常的，诊断和订阅自动隐藏不拿这个当故障。
      c("ipWhitelistOnly", "bool", { notNull: true, default: false }),
      // ===== Agent 管理（主机独立面板地址 / 流量阈值关机 / 资源告警覆盖 / 同 Token 换机接管） =====
      // 这台主机的 Agent 改连哪个面板地址（反代、不同线路）；关着或为空 = 跟随全局「面板公开地址」。
      c("agentPanelUrlEnabled", "bool", { notNull: true, default: false }), c("agentPanelUrl", "text"),
      // 流量阈值关机（默认关）：本周期用量到比例后让 Agent 关机。TriggeredAt + CycleMark 记「这个周期已经关过」，
      // CycleMark 是授权时 host_traffic_counters.resetAt（流量重置一次换一个周期）。
      c("trafficShutdownEnabled", "bool", { notNull: true, default: false }),
      c("trafficShutdownThresholdPercent", "int", { notNull: true, default: 100 }),
      c("trafficShutdownTriggeredAt", "epoch"), c("trafficShutdownCycleMark", "bigint"),
      // 资源告警的本机覆盖（JSON，见 shared/resourceAlert.ts 的 HostResourceAlertOverride）；NULL = 跟随全局。
      c("resourceAlertOverride", "text"),
      // 同 Token 换机接管：当前管理这台主机的 Agent 安装实例，和已经被接管下线的实例（JSON 数组，有上限）。
      c("agentInstallationId", "varchar", { length: 64 }), c("agentRetiredInstallationIds", "text"),
      c("agentInstallationChangedAt", "epoch"),
      c("telegramTrafficAlertEnabled", "bool", { notNull: true, default: false }), c("trafficAlertThresholdPercent", "int", { notNull: true, default: 20 }),
      c("telegramRenewalReminderEnabled", "bool", { notNull: true, default: false }), c("renewalReminderDays", "int", { notNull: true, default: 3 }),
      c("trafficAutoReset", "bool", { notNull: true, default: false }), c("trafficResetDay", "int", { notNull: true, default: 1 }),
      c("lastTrafficReset", "epoch"), c("ddnsEnabled", "bool", { notNull: true, default: false }), c("ddnsDomain", "text"),
      c("ddnsRecordType", "varchar", { length: 8, notNull: true, default: "A" }), c("ddnsIpVersion", "varchar", { length: 8, notNull: true, default: "ipv4" }),
      // 主机 DDNS 的值：primary 只发主 IP（老配置默认就是它，行为不变），all 发检测到的全部地址（shared/hostDdnsPlan）
      c("ddnsValueMode", "varchar", { length: 8, notNull: true, default: "primary" }),
      c("lastDdnsValue", "text"), c("lastDdnsAt", "epoch"), c("lastDdnsError", "text"), c("networkInterface", "text"), c("sortOrder", "int", { notNull: true, default: 0 }),
      c("geoCountryCode", "varchar", { length: 8 }), c("geoCountryName", "text"), c("geoRegion", "text"), c("geoEmoji", "varchar", { length: 16 }),
      c("geoLatitudeMicro", "int"), c("geoLongitudeMicro", "int"), c("geoUpdatedAt", "epoch"),
      // 运营商 / ASN（hostGeo.ts 定位时一起写）：geoAsn 形如 AS13335；NULL = 还没问过，"" = 问过、对方没给
      c("geoAsn", "varchar", { length: 16 }), c("geoIsp", "text"), c("geoOrg", "text"),
      // 手动指定位置的标记：自动定位见到它就绕开（hostGeo.ts）
      c("geoManual", "bool", { notNull: true, default: false }),
      // 「Agent 检测 IP」手改过：心跳不再覆盖 ip / ipv4 / ipv6（agentAddressState）
      c("addressManual", "bool", { notNull: true, default: false }),
      // Agent 2.2.255 起上报的网卡全部公网地址（JSON）和管理员挑的主 IP（空 = 没挑过），见 shared/hostPublicAddresses
      c("detectedAddresses", "text"), c("primaryIpv4", "text"), c("primaryIpv6", "text"),
      c("portRangeStart", "int"), c("portRangeEnd", "int"), c("portAllowlist", "text"),
      c("blockHttp", "bool", { notNull: true, default: false }), c("blockSocks", "bool", { notNull: true, default: false }),
      c("blockTls", "bool", { notNull: true, default: false }),
      c("isOnline", "bool", { notNull: true, default: false }),
      c("lastHeartbeat", "epoch"), c("userId", "int", { notNull: true }), c("createdAt", "epoch", { notNull: true, default: "now" }),
      c("updatedAt", "epoch", { notNull: true, default: "now" }),
    ],
    indexes: [
      ["userId"],
      ["userId", "sortOrder"],
      ["userId", "createdAt"],
      ["agentToken"],
      ["isOnline", "lastHeartbeat"],
      ["trafficFailoverExcluded"],
    ],
  },
  {
    name: "host_groups",
    columns: [
      c("id", "id"), c("name", "text", { notNull: true }), c("isEnabled", "bool", { notNull: true, default: true }),
      c("sortOrder", "int", { notNull: true, default: 0 }), c("userId", "int", { notNull: true }),
      c("createdAt", "epoch", { notNull: true, default: "now" }), c("updatedAt", "epoch", { notNull: true, default: "now" }),
    ],
    indexes: [["userId", "sortOrder"], ["userId", "createdAt"], ["isEnabled"]],
  },
  {
    name: "host_group_members",
    columns: [
      c("id", "id"), c("groupId", "int", { notNull: true }), c("hostId", "int", { notNull: true }),
      c("sortOrder", "int", { notNull: true, default: 0 }), c("createdAt", "epoch", { notNull: true, default: "now" }),
    ],
    unique: [["groupId", "hostId"]],
    indexes: [["groupId", "sortOrder"], ["hostId"]],
  },
  {
    name: "forward_rules",
    columns: [
      c("id", "id"), c("hostId", "int", { notNull: true }), c("name", "text", { notNull: true }),
      c("forwardType", "varchar", { length: 32, notNull: true, default: "iptables" }), c("protocol", "varchar", { length: 16, notNull: true, default: "both" }),
      c("gostMode", "varchar", { length: 32, notNull: true, default: "direct" }), c("gostRelayHost", "text"), c("gostRelayPort", "int"),
      c("tunnelId", "int"), c("tunnelExitPort", "int"),
      c("forwardGroupId", "int"), c("forwardGroupRuleId", "int"), c("forwardGroupMemberId", "int"),
      c("isForwardGroupTemplate", "bool", { notNull: true, default: false }),
      c("sourcePort", "int", { notNull: true }), c("targetIp", "text", { notNull: true }),
      c("targetPort", "int", { notNull: true }),
      // 端口段（shared/portRange.ts）：空 = 单端口；目标段 = targetPort 起、同样长。只有内核转发能用。
      c("sourcePortEnd", "int"),
      c("telegramErrorNotifyEnabled", "bool", { notNull: true, default: false }),
      c("blockHttp", "bool", { notNull: true, default: false }), c("blockSocks", "bool", { notNull: true, default: false }),
      c("blockTls", "bool", { notNull: true, default: false }),
      c("proxyProtocolReceive", "bool", { notNull: true, default: false }), c("proxyProtocolSend", "bool", { notNull: true, default: false }),
      c("proxyProtocolExitReceive", "bool", { notNull: true, default: false }), c("proxyProtocolExitSend", "bool", { notNull: true, default: false }),
      c("proxyProtocolVersion", "int", { notNull: true, default: 1 }),
      c("tcpFastOpen", "bool", { notNull: true, default: false }), c("zeroCopy", "bool", { notNull: true, default: false }),
      c("udpOverTcp", "bool", { notNull: true, default: false }),
      c("udpOverTcpPort", "int"),
      c("protocolBlockReason", "text"), c("isEnabled", "bool", { notNull: true, default: true }),
      c("failoverEnabled", "bool", { notNull: true, default: false }), c("failoverTargets", "text"),
      c("failoverProbeTarget", "text"),
      c("failoverSchedule", "text"),
      c("failoverMinHoldSeconds", "int", { notNull: true, default: 0 }),
      c("failoverPinnedIndex", "int"), c("failoverPinnedUntil", "epoch"),
      c("failoverPreferFastest", "bool", { notNull: true, default: false }),
      c("failoverActiveTarget", "text"), c("failoverActiveAt", "epoch"),
      c("failoverStrategy", "varchar", { length: 32, notNull: true, default: "fallback" }),
      c("failoverSeconds", "int", { notNull: true, default: 60 }), c("recoverSeconds", "int", { notNull: true, default: 120 }),
      c("autoFailback", "bool", { notNull: true, default: true }),
      c("routeMode", "varchar", { length: 24 }), c("routePaths", "text"),
      c("routeSwitchMode", "varchar", { length: 16, notNull: true, default: "smooth" }),
      c("routeFailureThreshold", "int", { notNull: true, default: 3 }),
      // routeScoreMargin 已经没人读了（线路组的延迟优先门槛固定 50 ms，见 docs/dev/scheduler-spec.md）；这个仓库从不在
      // 升级时删列（老版本回滚、迁移导入还认它），列留着、不再写。
      c("routeScoreMargin", "int", { notNull: true, default: 10 }), c("routeScoreHoldSeconds", "int", { notNull: true, default: 180 }),
      c("routePrewarmSeconds", "int", { notNull: true, default: 300 }),
      // 线路定义（分层候选，shared/routeLines.ts）和备用怎么候着（冷备 / 热备 / 聚合 / 复制）。
      c("routeLines", "text"), c("routeDelivery", "varchar", { length: 16, notNull: true, default: "cold" }),
      c("routeParentRuleId", "int"), c("routePathKey", "varchar", { length: 32 }), c("routeHopIndex", "int"),
      c("disabledByTunnel", "bool", { notNull: true, default: false }), c("disabledByGroup", "bool", { notNull: true, default: false }),
      c("disabledByUser", "bool", { notNull: true, default: false }),
      c("isRunning", "bool", { notNull: true, default: false }), c("pendingDelete", "bool", { notNull: true, default: false }),
      c("sortOrder", "int", { notNull: true, default: 0 }),
      c("proxyNodeId", "int"), c("proxyNodeVisible", "bool", { notNull: true, default: true }), c("proxyNodeName", "text"),
      c("proxyAutoGroupMember", "bool", { notNull: true, default: true }),
      // 规则专属域名（见 shared/ruleEntryDomain.ts）：entryDomainEnabled 是规则上的开关（缺省开，
      // 老规则不变）；后面几列记的是**实际发布出去的**域名和值，后缀改了、功能关了也能照着它把旧记录删掉。
      c("entryDomainEnabled", "bool", { notNull: true, default: true }),
      c("entryDomain", "varchar", { length: 255 }), c("entryDomainValue", "varchar", { length: 255 }),
      c("entryDomainAt", "epoch"), c("entryDomainError", "text"),
      // 共享 TLS 入站（shared/tlsInbound.ts）：挂在哪个入站上、按哪些 SNI 分过来（JSON 数组）。
      // 这类规则的 sourcePort 是面板分的本机回环端口，不对外。
      c("tlsInboundId", "int"), c("sniNames", "text"),
      // Shadowsocks 出口（shared/ssEgress.ts）：none | ss_host（指向落地入站）| ss_link（外部链接，egressConfigJson 加密保存）。
      c("egressType", "varchar", { length: 16, notNull: true, default: "none" }), c("egressInboundId", "int"),
      c("egressConfigJson", "text"), c("egressUdp", "bool", { notNull: true, default: false }),
      // 单条规则限额（shared/ruleLimits.ts、server/ruleLimits.ts）：限速 / 流量额度 / 到期，管理员设置。
      // quotaUsedIn/Out 是这条逻辑规则（转发组成员汇总到模板）的累计用量，第一次设额度时才初始化。
      c("rateLimitMbps", "int", { notNull: true, default: 0 }),
      c("trafficLimit", "bigint", { notNull: true, default: 0 }),
      c("trafficMode", "varchar", { length: 16, notNull: true, default: "both" }),
      c("expiresAt", "epoch"), c("ruleLimitReason", "varchar", { length: 32 }),
      c("adminManaged", "bool", { notNull: true, default: false }),
      c("quotaUsedIn", "bigint"), c("quotaUsedOut", "bigint"),
      c("userId", "int", { notNull: true }), c("createdAt", "epoch", { notNull: true, default: "now" }),
      c("updatedAt", "epoch", { notNull: true, default: "now" }),
    ],
    indexes: [["hostId"], ["hostId", "createdAt"], ["hostId", "sourcePort", "pendingDelete", "isEnabled"], ["userId"], ["userId", "sortOrder"], ["userId", "createdAt"], ["userId", "pendingDelete", "createdAt"], ["tunnelId"], ["forwardGroupId"], ["forwardGroupId", "isForwardGroupTemplate", "pendingDelete"], ["forwardGroupRuleId"], ["forwardGroupRuleId", "pendingDelete"], ["forwardGroupMemberId"], ["forwardGroupMemberId", "pendingDelete"], ["proxyNodeId"], ["userId", "proxyNodeId", "pendingDelete"], ["routeParentRuleId"], ["routeParentRuleId", "pendingDelete"], ["egressInboundId"]],
  },
  {
    /*
      待删除的规则专属域名。规则行被真正删掉（或不再需要域名、后缀改了）时，发布过的
      域名记到这里，删成功才去掉；删失败留着给定时对账重试。不进面板迁移：换库后规则
      ID 会重排，旧 ID 的清理对新库没有意义。
    */
    name: "rule_entry_domain_cleanups",
    columns: [
      c("id", "id"), c("domain", "varchar", { length: 255, notNull: true }), c("recordType", "varchar", { length: 8 }),
      c("ruleId", "int", { notNull: true }), c("attempts", "int", { notNull: true, default: 0 }), c("lastError", "text"),
      c("nextRetryAt", "epoch"), c("createdAt", "epoch", { notNull: true, default: "now" }),
      c("updatedAt", "epoch", { notNull: true, default: "now" }),
    ],
    unique: [["domain"]],
  },
  {
    // 客户端订阅的节点模板；与计费的 subscription_plans 无关，命名一律用 proxy 前缀。
    name: "proxy_nodes",
    columns: [
      c("id", "id"), c("userId", "int", { notNull: true }), c("name", "text", { notNull: true }), c("remark", "text"),
      // 对外标注：分享出去时对方看得到的那一句（remark 是自己看的，会被抹掉）。
      c("publicLabel", "text"),
      c("protocol", "varchar", { length: 32, notNull: true, default: "vless" }), c("sourceLink", "text"),
      c("address", "text", { notNull: true }), c("port", "int", { notNull: true }),
      c("uuid", "text"), c("password", "text"), c("method", "text"),
      c("alterId", "int", { notNull: true, default: 0 }), c("flow", "text"),
      c("transport", "varchar", { length: 16, notNull: true, default: "tcp" }), c("path", "text"), c("host", "text"),
      c("tls", "bool", { notNull: true, default: false }), c("sni", "text"), c("alpn", "text"), c("fingerprint", "text"),
      c("certSha256", "text"),
      c("allowInsecure", "bool", { notNull: true, default: false }),
      c("realityPublicKey", "text"), c("realityShortId", "text"),
      c("udp", "bool", { notNull: true, default: true }),
      c("obfs", "text"), c("obfsPassword", "text"),
      // Hysteria2 客户端声明的带宽（Brutal），自建节点从入站带过来，粘来的节点从配置里读。
      c("upMbps", "int", { notNull: true, default: 0 }), c("downMbps", "int", { notNull: true, default: 0 }),
      c("congestionControl", "text"), c("udpRelayMode", "text"),
      c("disableSni", "bool", { notNull: true, default: false }),
      c("snellVersion", "int", { notNull: true, default: 0 }), c("snellMode", "text"), c("xhttpMode", "text"),
      // socks5 / mieru 的用户名；Mieru 的端口段终点（0 = 单端口）与承载（TCP / UDP / BOTH）。
      c("username", "text"), c("portRangeEnd", "int", { notNull: true, default: 0 }), c("mieruTransport", "varchar", { length: 8 }),
      c("autoGroup", "varchar", { length: 16, notNull: true, default: "url-test" }), c("includeDirect", "bool", { notNull: true, default: false }), c("frontProxyId", "int", { notNull: true, default: 0 }),
      c("inboundId", "int", { notNull: true, default: 0 }), c("inboundUserId", "int", { notNull: true, default: 0 }),
      // 落地池的节点（2.3.500，server/landingPools.ts）：整个池在订阅里就这一条；poolSharedUserId > 0
      // 是分享时单独给那个人发的凭据（不进主人自己的订阅）。
      c("nodePoolId", "int", { notNull: true, default: 0 }), c("poolSharedUserId", "int", { notNull: true, default: 0 }),
      // 落地机的套餐规格与用量：带宽与总流量人填，已用由面板累加。
      c("bandwidthMbps", "int", { notNull: true, default: 0 }),
      c("trafficLimit", "bigint", { notNull: true, default: 0 }),
      c("trafficUsed", "bigint", { notNull: true, default: 0 }),
      c("trafficAutoReset", "bool", { notNull: true, default: false }),
      c("trafficResetDay", "int", { notNull: true, default: 1 }),
      c("lastTrafficReset", "epoch"),
      c("isEnabled", "bool", { notNull: true, default: true }), c("sortOrder", "int", { notNull: true, default: 0 }),
      // 外部订阅同步来的节点：来源与身份；手工填的地区。
      c("sourceId", "int", { notNull: true, default: 0 }), c("sourceKey", "text"), c("countryCode", "varchar", { length: 8 }),
      c("createdAt", "epoch", { notNull: true, default: "now" }), c("updatedAt", "epoch", { notNull: true, default: "now" }),
    ],
    /*
      inboundId 这一条不能少：派生节点的每一次读写都按它过滤 —— 保存入站、
      删除入站、主机换地址后重算、界面上列出某个端口派生了哪几条。原来没有索引，
      这些全都是整表扫描，而一个商家几百上千行节点时，删一个入站要扫一遍全表。
    */
    indexes: [["userId"], ["userId", "sortOrder"], ["trafficAutoReset"], ["inboundId"], ["sourceId"], ["nodePoolId"]],
  },
  {
    // 落地入站：面板在自己管的主机上开出来的节点。Reality 私钥只存在这张表。
    name: "proxy_inbounds",
    columns: [
      c("id", "id"), c("userId", "int", { notNull: true }), c("hostId", "int", { notNull: true }),
      c("name", "text", { notNull: true }), c("remark", "text"), c("publicLabel", "text"),
      c("protocol", "varchar", { length: 32, notNull: true, default: "vless" }),
      c("port", "int", { notNull: true }),
      c("transport", "varchar", { length: 16, notNull: true, default: "tcp" }),
      c("security", "varchar", { length: 16, notNull: true, default: "reality" }),
      c("uuid", "text"), c("password", "text"), c("method", "text"), c("flow", "text"),
      c("path", "text"), c("host", "text"), c("xhttpMode", "text"),
      c("serverName", "text"), c("alpn", "text"), c("certPath", "text"), c("keyPath", "text"), c("acmeEmail", "text"),
      c("realityPrivateKey", "text"), c("realityPublicKey", "text"),
      c("realityShortId", "text"), c("realityDest", "text"),
      c("obfs", "text"), c("obfsPassword", "text"),
      c("upMbps", "int", { notNull: true, default: 0 }), c("downMbps", "int", { notNull: true, default: 0 }),
      c("congestionControl", "text"),
      c("snellVersion", "int", { notNull: true, default: 0 }), c("snellMode", "text"),
      // Mieru（由 mita 承担，shared/mieruInbound.ts）：端口段终点（0 = 单端口）与承载（TCP / UDP / BOTH）。
      c("portRangeEnd", "int", { notNull: true, default: 0 }), c("mieruTransport", "varchar", { length: 8 }),
      c("clonedFromInboundId", "int", { notNull: true, default: 0 }),
      // 落地池的成员入站（2.3.500）：面板照池的配置开的，只读，跟着池走。
      c("nodePoolId", "int", { notNull: true, default: 0 }),
      // 普通用户靠主机授权开在别人机器上的入站：授权收回后不再下发。
      c("hostGrantRequired", "bool", { notNull: true, default: false }),
      // 一键创建的落地出口入站（给规则当 Shadowsocks 出口用，派生节点默认不进订阅）。
      c("landingEgress", "bool", { notNull: true, default: false }),
      // 分流（shared/inboundRouting.ts）：按服务 / 域名把一部分流量从别的落地出去。空 = 全部直连。
      c("routingJson", "text"),
      // 端口自己的额度与用量。计数链装在监听端口上，多用户入站分不到人头，所以记在这里。
      c("bandwidthMbps", "int", { notNull: true, default: 0 }),
      c("trafficLimit", "bigint", { notNull: true, default: 0 }), c("trafficUsed", "bigint", { notNull: true, default: 0 }),
      c("trafficAutoReset", "bool", { notNull: true, default: false }),
      c("trafficResetDay", "int", { notNull: true, default: 1 }), c("lastTrafficReset", "epoch"),
      c("isEnabled", "bool", { notNull: true, default: true }), c("sortOrder", "int", { notNull: true, default: 0 }),
      c("createdAt", "epoch", { notNull: true, default: "now" }), c("updatedAt", "epoch", { notNull: true, default: "now" }),
    ],
    indexes: [["userId"], ["hostId"], ["userId", "sortOrder"], ["hostId", "isEnabled"], ["nodePoolId"]],
  },
  {
    // 落地入站上的用户：一个入站给多个人各发一份凭据。
    name: "proxy_inbound_users",
    columns: [
      c("id", "id"), c("inboundId", "int", { notNull: true }),
      c("name", "text", { notNull: true }), c("uuid", "text"), c("password", "text"),
      c("sharedUserId", "int", { notNull: true, default: 0 }),
      c("sortOrder", "int", { notNull: true, default: 0 }),
      /*
        这一份凭据自己跑了多少（字节）。只有能按用户计数的运行时才有：目前是 Mieru（mita 的 per-user 计数，
        server/mitaTraffic.ts）。sing-box 那几个协议按端口计，分不到人头，这一列一直是 0。
        mitaCounter* 是上一次见到的 mita 累计值和它属于哪一个 mita 进程（进程换了计数从 0 重来）。
      */
      c("trafficUsed", "bigint", { notNull: true, default: 0 }),
      c("mitaCounterKey", "text"),
      c("mitaCounterUp", "bigint", { notNull: true, default: 0 }), c("mitaCounterDown", "bigint", { notNull: true, default: 0 }),
      c("createdAt", "epoch", { notNull: true, default: "now" }), c("updatedAt", "epoch", { notNull: true, default: "now" }),
    ],
    indexes: [["inboundId"], ["inboundId", "sortOrder"]],
  },
  {
    /*
      共享 TLS 入站（SNI 分流，见 shared/tlsInbound.ts）：一台主机上一个 TCP 端口，多条规则按
      ClientHello 里的 SNI 分走。allowedSni 是 JSON 数组（空 = 全部放行）。
    */
    name: "host_tls_inbounds",
    columns: [
      c("id", "id"), c("hostId", "int", { notNull: true }),
      c("name", "text", { notNull: true }), c("port", "int", { notNull: true }),
      c("isEnabled", "bool", { notNull: true, default: true }),
      c("allowedSni", "text"),
      c("rejectEmptySni", "bool", { notNull: true, default: true }),
      c("unknownSniAction", "varchar", { length: 16, notNull: true, default: "reject" }),
      c("defaultRuleId", "int"),
      c("proxyProtocol", "varchar", { length: 8, notNull: true, default: "off" }),
      c("maxHandshakes", "int", { notNull: true, default: 128 }),
      c("handshakeTimeoutSeconds", "int", { notNull: true, default: 5 }),
      c("createdAt", "epoch", { notNull: true, default: "now" }), c("updatedAt", "epoch", { notNull: true, default: "now" }),
    ],
    unique: [["hostId", "port"]],
    indexes: [["hostId"]],
  },
  {
    // 规则在共享入站上占的 SNI：同一个入站里一个名字只能归一条规则（唯一索引兜底），和规则行同一个事务里改。
    name: "rule_sni_names",
    columns: [
      c("id", "id"), c("tlsInboundId", "int", { notNull: true }),
      c("name", "varchar", { length: 253, notNull: true }),
      c("ruleId", "int", { notNull: true }),
      c("createdAt", "epoch", { notNull: true, default: "now" }),
    ],
    unique: [["tlsInboundId", "name"]],
    indexes: [["ruleId"]],
  },
  {
    // 订阅令牌：地址里带着全部节点凭据，所以令牌可单独吊销。
    name: "proxy_sub_tokens",
    columns: [
      c("id", "id"), c("userId", "int", { notNull: true }), c("name", "text", { notNull: true }),
      c("token", "varchar", { length: 64, notNull: true }),
      c("defaultFormat", "varchar", { length: 16, notNull: true, default: "base64" }),
      c("rulePreset", "varchar", { length: 24, notNull: true, default: "balanced" }),
      c("isEnabled", "bool", { notNull: true, default: true }),
      c("accessCount", "int", { notNull: true, default: 0 }), c("lastAccessAt", "epoch"),
      c("lastAccessIp", "text"), c("lastAccessUserAgent", "text"), c("expiresAt", "epoch"),
      // 被拒的那一次：光记成功回答不了「客户说更新不了」。
      c("lastFailureAt", "epoch"), c("lastFailureReason", "varchar", { length: 32 }),
      // 短链、作用域、外观选项、备注、设备数上限、模板、最近客户端（见 drizzle/schema.ts）。
      c("alias", "varchar", { length: 32 }), c("scopeJson", "longtext"), c("optionsJson", "longtext"), c("remark", "text"),
      c("maxDevices", "int", { notNull: true, default: 0 }), c("templateId", "int", { notNull: true, default: 0 }),
      c("lastClientFamily", "varchar", { length: 32 }), c("lastClientVersion", "varchar", { length: 32 }),
      c("createdAt", "epoch", { notNull: true, default: "now" }), c("updatedAt", "epoch", { notNull: true, default: "now" }),
    ],
    unique: [["token"], ["alias"]],
    indexes: [["userId"]],
  },
  {
    // 订阅拉取日志：每次一行，按保留天数清理。
    name: "proxy_sub_access_logs",
    columns: [
      c("id", "id"), c("tokenId", "int", { notNull: true }), c("userId", "int", { notNull: true }),
      c("at", "epoch", { notNull: true, default: "now" }), c("ip", "text"), c("userAgent", "text"),
      c("clientFamily", "varchar", { length: 32 }), c("clientVersion", "varchar", { length: 32 }),
      c("format", "varchar", { length: 16 }), c("profile", "bool", { notNull: true, default: false }),
      c("result", "varchar", { length: 32, notNull: true, default: "ok" }), c("hwid", "varchar", { length: 80 }),
      c("bytes", "int", { notNull: true, default: 0 }),
    ],
    indexes: [["tokenId", "at"], ["userId", "at"], ["at"]],
  },
  {
    // 订阅设备：(令牌, hwid) 唯一。
    name: "proxy_sub_devices",
    columns: [
      c("id", "id"), c("tokenId", "int", { notNull: true }), c("userId", "int", { notNull: true }),
      c("hwid", "varchar", { length: 80, notNull: true }), c("deviceOs", "varchar", { length: 64 }),
      c("osVersion", "varchar", { length: 64 }), c("model", "varchar", { length: 120 }),
      c("firstSeenAt", "epoch", { notNull: true, default: "now" }), c("lastSeenAt", "epoch", { notNull: true, default: "now" }),
      c("lastIp", "text"), c("userAgent", "text"), c("createdAt", "epoch", { notNull: true, default: "now" }),
    ],
    unique: [["tokenId", "hwid"]],
    indexes: [["userId"], ["tokenId", "lastSeenAt"]],
  },
  {
    // 订阅模板：开头部分可能很长（MySQL 上要 LONGTEXT）。
    name: "proxy_sub_templates",
    columns: [
      c("id", "id"), c("name", "text", { notNull: true }), c("target", "varchar", { length: 16, notNull: true }),
      c("prelude", "longtext", { notNull: true, default: "" }), c("customGroupsJson", "longtext"),
      // 模板里的分流规则（文本，和别处的自定义规则同一种写法）和 Loon 插件引用（JSON）；老库自动补列，空 = 没有。
      c("customRules", "longtext"), c("modulesJson", "longtext"),
      c("isDefault", "bool", { notNull: true, default: false }),
      c("createdAt", "epoch", { notNull: true, default: "now" }), c("updatedAt", "epoch", { notNull: true, default: "now" }),
    ],
    indexes: [["target"]],
  },
  {
    // 外部订阅来源。
    name: "proxy_sub_sources",
    columns: [
      c("id", "id"), c("userId", "int", { notNull: true }), c("name", "text", { notNull: true }), c("url", "text", { notNull: true }),
      c("userAgent", "text"), c("intervalSec", "int", { notNull: true, default: 21600 }),
      c("mode", "varchar", { length: 16, notNull: true, default: "import" }), c("isEnabled", "bool", { notNull: true, default: true }),
      c("lastFetchAt", "epoch"), c("lastStatus", "varchar", { length: 16, notNull: true, default: "never" }), c("lastError", "text"),
      c("upstreamUserinfo", "text"), c("nodeCount", "int", { notNull: true, default: 0 }), c("lastContentHash", "varchar", { length: 64 }),
      c("createdAt", "epoch", { notNull: true, default: "now" }), c("updatedAt", "epoch", { notNull: true, default: "now" }),
    ],
    indexes: [["userId"], ["isEnabled", "lastFetchAt"]],
  },
  {
    // 节点分享：同一个节点出现在别人的订阅里，所有权不变。
    name: "proxy_node_shares",
    columns: [
      c("id", "id"), c("nodeId", "int", { notNull: true }), c("userId", "int", { notNull: true }),
      c("source", "varchar", { length: 16, notNull: true, default: "manual" }),
      c("createdAt", "epoch", { notNull: true, default: "now" }),
    ],
    unique: [["nodeId", "userId"]],
    indexes: [["userId"], ["nodeId"]],
  },
  {
    name: "forward_groups",
    columns: [
      c("id", "id"), c("name", "text", { notNull: true }), c("remark", "text"), c("groupType", "varchar", { length: 32, notNull: true, default: "host" }),
      c("groupMode", "varchar", { length: 32, notNull: true, default: "failover" }), c("exitStrategy", "varchar", { length: 32, notNull: true, default: "round_robin" }), c("entryGroupId", "int"),
      // 负载均衡的「检测与切换」（shared/loadBalance.ts，JSON；空 = 默认值）
      c("balanceDetect", "text"),
      c("forwardType", "varchar", { length: 32, notNull: true, default: "iptables" }), c("failoverRuntimeInheritanceEnabled", "bool", { notNull: true, default: false }), c("domain", "text"),
      c("recordType", "varchar", { length: 16, notNull: true, default: "A" }), c("sourcePort", "int", { notNull: true, default: 1 }),
      c("protocol", "varchar", { length: 16, notNull: true, default: "both" }), c("targetIp", "text", { notNull: true }),
      c("targetPort", "int", { notNull: true, default: 1 }), c("rateLimitMbps", "int", { notNull: true, default: 0 }),
      c("trafficMultiplier", "int", { notNull: true, default: 100 }),
      c("proxyProtocolReceive", "bool", { notNull: true, default: false }), c("proxyProtocolSend", "bool", { notNull: true, default: false }),
      c("proxyProtocolExitReceive", "bool", { notNull: true, default: false }), c("proxyProtocolExitSend", "bool", { notNull: true, default: false }),
      c("proxyProtocolVersion", "int", { notNull: true, default: 1 }),
      c("tcpFastOpen", "bool", { notNull: true, default: false }), c("zeroCopy", "bool", { notNull: true, default: false }),
      c("udpOverTcp", "bool", { notNull: true, default: false }), c("udpOverTcpPort", "int"),
      c("failoverEnabled", "bool", { notNull: true, default: false }), c("failoverTargets", "text"),
      c("failoverStrategy", "varchar", { length: 32, notNull: true, default: "fallback" }),
      c("failoverSeconds", "int", { notNull: true, default: 60 }),
      c("recoverSeconds", "int", { notNull: true, default: 120 }), c("chinaHealthCheckEnabled", "bool", { notNull: true, default: false }), c("chinaHealthCheckTarget", "text"),
      // Probe method for member health: "tcp" connects to a port, "ping" only
      // measures ICMP latency and needs no port.
      c("chinaHealthCheckMethod", "varchar", { length: 16, notNull: true, default: "tcp" }),
      c("telegramSwitchNotifyEnabled", "bool", { notNull: true, default: false }),
      c("ddnsAutoResolveEnabled", "bool", { notNull: true, default: true }), c("autoFailback", "bool", { notNull: true, default: true }),
      // 双栈 DDNS：A / AAAA 组同时发另一族，跟着同一批成员走（server/forwardGroupDualStackDdns.ts）。默认关，老组不变。
      c("ddnsDualStack", "bool", { notNull: true, default: false }),
      // Multi-front-VPS bandwidth aggregation. Off by default so existing entry
      // groups keep publishing one equal record per healthy member.
      c("bandwidthAggregationEnabled", "bool", { notNull: true, default: false }),
      c("bandwidthAggregationStrategy", "varchar", { length: 32, notNull: true, default: "capacity" }),
      c("bandwidthAggregationSlots", "int", { notNull: true, default: 8 }),
      c("bandwidthAggregationMinMembers", "int", { notNull: true, default: 1 }),
      // 分线路解析（shared/ddnsLines.ts）：线路成员全挂时回落到默认线路还是删掉线路记录；
      // ddnsLineState 是面板在每条非默认线路上写了什么、服务商记录 ID（运行状态）。
      c("ddnsLineFallback", "varchar", { length: 16, notNull: true, default: "default" }), c("ddnsLineState", "text"),
      // 外部观察（别的机器探成员的入口端口，server/forwardGroups/）：默认开；peerObserverHostIds 是额外指定的观察主机（JSON）。
      c("peerProbeEnabled", "bool", { notNull: true, default: true }), c("peerObserverHostIds", "text"),
      c("ddnsPriorityEnabled", "bool", { notNull: true, default: false }),
      // 入口组按服务商记录权重发布；ddnsWeightState 是上一次发出去的权重（运行状态）。
      c("ddnsWeightEnabled", "bool", { notNull: true, default: false }), c("ddnsWeightState", "text"),
      c("isEnabled", "bool", { notNull: true, default: true }), c("activeMemberId", "int"), c("lastDdnsValue", "text"),
      // 成员跟着哪个节点池（2.3.497）：设了就由 server/nodePoolGroups.ts 按池里的机器同步主机成员
      c("poolId", "int"),
      c("lastDdnsAt", "epoch"), c("lastFailoverAt", "epoch"), c("lastStatus", "varchar", { length: 32, notNull: true, default: "unknown" }),
      c("lastMessage", "text"), c("sortOrder", "int", { notNull: true, default: 0 }), c("userId", "int", { notNull: true }), c("createdAt", "epoch", { notNull: true, default: "now" }),
      c("updatedAt", "epoch", { notNull: true, default: "now" }),
    ],
    indexes: [["userId"], ["userId", "sortOrder"], ["userId", "createdAt"], ["isEnabled"], ["activeMemberId"], ["entryGroupId"]],
  },
  {
    name: "forward_group_members",
    columns: [
      c("id", "id"), c("groupId", "int", { notNull: true }), c("memberType", "varchar", { length: 32, notNull: true }),
      c("hostId", "int"), c("tunnelId", "int"), c("connectHost", "text"), c("priority", "int", { notNull: true, default: 0 }), c("ruleId", "int"),
      // Declared uplink of this front VPS in Mbps (0 = unknown) and its manual
      // aggregation weight (0 = derive the weight from the strategy).
      c("bandwidthMbps", "int", { notNull: true, default: 0 }), c("aggregationWeight", "int", { notNull: true, default: 0 }),
      // 分到的运营商线路（JSON [{id,name}]，shared/ddnsLines.ts）；null = 只在默认线路。
      c("ddnsLines", "text"),
      c("isEnabled", "bool", { notNull: true, default: true }), c("healthStatus", "varchar", { length: 32, notNull: true, default: "unknown" }),
      // 线路按时间段启用（shared/memberSchedule.ts）：可用时段，和「是时段让它停的」标记。
      c("activeSchedule", "text"), c("scheduleSuspended", "bool", { notNull: true, default: false }),
      c("lastLatencyMs", "int"), c("chinaHealthStatus", "varchar", { length: 32, notNull: true, default: "unknown" }), c("chinaHealthLatencyMs", "int"), c("chinaHealthCheckedAt", "epoch"), c("failureSince", "epoch"), c("healthySince", "epoch"), c("lastCheckedAt", "epoch"),
      // 外部观察留下的状态（JSON：是否判了不可用、哪些观察点连通过它）。
      c("externalHealth", "text"),
      c("createdAt", "epoch", { notNull: true, default: "now" }), c("updatedAt", "epoch", { notNull: true, default: "now" }),
    ],
    indexes: [["groupId", "priority"], ["ruleId"], ["hostId"], ["tunnelId"]],
  },
  {
    name: "forward_group_events",
    columns: [
      c("id", "id"), c("groupId", "int", { notNull: true }), c("memberId", "int"),
      c("type", "varchar", { length: 32, notNull: true }), c("message", "text"),
      c("createdAt", "epoch", { notNull: true, default: "now" }),
    ],
    indexes: [["groupId", "createdAt"], ["createdAt", "groupId"], ["memberId"]],
  },
  {
    name: "forward_rule_route_events",
    columns: [
      c("id", "id"), c("ruleId", "int", { notNull: true }), c("kind", "varchar", { length: 24, notNull: true }),
      c("fromKey", "varchar", { length: 32 }), c("toKey", "varchar", { length: 32 }),
      c("fromLabel", "text"), c("toLabel", "text"), c("reason", "text"),
      c("score", "int"), c("latencyMs", "int"),
      // 切换时新旧两条整条链的延迟、择优切过去前领先了多久（Agent 2.2.243 起）
      c("fromChainMs", "int"), c("toChainMs", "int"), c("heldSeconds", "int"),
      c("createdAt", "epoch", { notNull: true, default: "now" }),
    ],
    indexes: [["ruleId", "createdAt"], ["createdAt"]],
  },
  {
    // 线路组每条路径的质量历史（server/routePathQualityHistory.ts）：每条路径最多一分钟一行，留 7 天。
    name: "route_path_quality_stats",
    columns: [
      c("id", "id"), c("ruleId", "int", { notNull: true }), c("pathKey", "varchar", { length: 32, notNull: true }),
      c("sampledAt", "epoch", { notNull: true, default: "now" }),
      c("latencyMs", "int"), c("lossPermille", "int", { notNull: true, default: 0 }), c("jitterMs", "int"),
      c("availabilityPermille", "int"), c("score", "int"),
    ],
    indexes: [["ruleId", "sampledAt"], ["ruleId", "pathKey", "sampledAt"], ["sampledAt"]],
  },
  {
    /*
      换隧道后旧入口的临时桥接（shared/ruleEntryBridge）：规则换到别的入口主机后，在旧入口的老端口
      上临时把流量转到规则当前的入口，等客户端刷新订阅。一条规则在一台主机上最多一条。
      runtimeTarget 记最近一次下发时的目标「地址:端口」，目标变了（规则又换了入口）就重新下发；
      isRunning 由 Agent 的状态上报写。到期即失效，调度器定期删掉。
      不进面板迁移（MIGRATION_TABLES）：它只活几个小时，而且记的是这个面板的主机、规则 id。
    */
    name: "forward_rule_entry_bridges",
    columns: [
      c("id", "id"), c("ruleId", "int", { notNull: true }), c("hostId", "int", { notNull: true }),
      c("sourcePort", "int", { notNull: true }), c("protocol", "varchar", { length: 16, notNull: true, default: "both" }),
      c("isRunning", "bool", { notNull: true, default: false }), c("runtimeTarget", "text"),
      c("createdAt", "epoch", { notNull: true, default: "now" }), c("expiresAt", "epoch", { notNull: true }),
      c("updatedAt", "epoch", { notNull: true, default: "now" }),
    ],
    unique: [["ruleId", "hostId"]],
    indexes: [["hostId", "expiresAt"], ["hostId", "sourcePort"], ["expiresAt"]],
  },
  {
    name: "tunnels",
    columns: [
      c("id", "id"), c("name", "text", { notNull: true }), c("entryGroupId", "int"), c("exitGroupId", "int"), c("entryHostId", "int", { notNull: true }),
      c("exitHostId", "int", { notNull: true }), c("mode", "varchar", { length: 32, notNull: true, default: "tls" }),
      c("relayMode", "varchar", { length: 16, notNull: true, default: "chain" }),
      c("forwardxVersion", "varchar", { length: 8, notNull: true, default: "v1" }), c("certDomain", "text"),
      c("certPem", "text"), c("certKeyPem", "text"),
      c("secret", "text"), c("listenPort", "int", { notNull: true }), c("mimicPort", "int", { notNull: true, default: 0 }),
      c("rateLimitMbps", "int", { notNull: true, default: 0 }),
      c("trafficMultiplier", "int", { notNull: true, default: 100 }),
      // Legacy columns retained for migration compatibility; runtime ignores them.
      c("trafficPaddingEnabled", "bool", { notNull: true, default: false }),
      c("trafficPaddingRatio", "int", { notNull: true, default: 0 }),
      c("trafficPaddingMaxMbps", "int", { notNull: true, default: 0 }),
      c("portRangeStart", "int"), c("portRangeEnd", "int"),
      c("networkType", "varchar", { length: 32, notNull: true, default: "public" }), c("connectHost", "text"),
      c("proxyProtocolReceive", "bool", { notNull: true, default: false }), c("proxyProtocolSend", "bool", { notNull: true, default: false }),
      c("proxyProtocolExitReceive", "bool", { notNull: true, default: false }), c("proxyProtocolExitSend", "bool", { notNull: true, default: false }),
      c("proxyProtocolVersion", "int", { notNull: true, default: 1 }),
      c("tcpFastOpen", "bool", { notNull: true, default: false }), c("udpOverTcp", "bool", { notNull: true, default: false }),
      // 链路带宽上限（Mbit/s）：入口→出口 / 出口→入口。>0 时 FXP 把发送速率整形到限速器之下。
      c("linkUpMbps", "int", { notNull: true, default: 0 }), c("linkDownMbps", "int", { notNull: true, default: 0 }),
      // 链路整形档位：auto 自动识别限速点、manual 按上面两个值、off 关（默认，2026-10-12 起）。
      c("linkShapingMode", "varchar", { length: 16, notNull: true, default: "off" }),
      // 抗丢包：NEX 隧道的 UDP 直连额外发 Reed-Solomon 纠错包，默认关。
      c("udpFec", "bool", { notNull: true, default: false }),
      // 抗丢包传输：NEX V1 隧道入口 / 中转到下一跳改走 UDP 上的 KCP + 纠错（FXP 的 loss_carrier.go），默认关。
      c("lossTolerant", "bool", { notNull: true, default: false }),
      // 内核直通：V2 隧道两端都是内核 WireGuard 时，普通规则直接 iptables DNAT 进 nexwg，不经 FXP。默认关。
      c("kernelPassthrough", "bool", { notNull: true, default: false }),
      c("multipathReplicate", "bool", { notNull: true, default: false }),
      // 单连接多路并发（shared/tunnelParallelStreams.ts）：入口把一条连接拆到 N 条并行连接，出口重组。1 = 单路。
      c("parallelStreams", "int", { notNull: true, default: 1 }),
      // NEX V3（forwardxVersion = v3，shared/forwardXV3.ts）：外层 http / ws / tls，HTTP / WS 的 Host、
      // 路径、User-Agent，TLS 的 SNI，是否多路复用（默认关）。不是 V3 的隧道这几列为空 / false。
      c("v3Transport", "varchar", { length: 8 }), c("v3Host", "text"), c("v3Path", "text"),
      c("v3UserAgent", "text"), c("v3ServerName", "text"),
      c("v3Multiplex", "bool", { notNull: true, default: false }),
      c("blockHttp", "bool", { notNull: true, default: false }), c("blockSocks", "bool", { notNull: true, default: false }),
      c("blockTls", "bool", { notNull: true, default: false }), c("loadBalanceEnabled", "bool", { notNull: true, default: false }),
      c("loadBalanceStrategy", "varchar", { length: 32, notNull: true, default: "round_robin" }),
      c("balanceDetect", "text"),
      // 负载均衡手动切换：只用这一台出口（主机 id），空 = 自动（2.3.534）
      c("balancePinHostId", "int"),
      c("isEnabled", "bool", { notNull: true, default: true }), c("disabledByGroup", "bool", { notNull: true, default: false }),
      c("isRunning", "bool", { notNull: true, default: false }),
      c("lastLatencyMs", "int"), c("lastTestStatus", "text"), c("lastTestMessage", "text"), c("lastTestAt", "epoch"), c("topologyChangedAt", "epoch"),
      c("sortOrder", "int", { notNull: true, default: 0 }), c("userId", "int", { notNull: true }), c("createdAt", "epoch", { notNull: true, default: "now" }),
      c("updatedAt", "epoch", { notNull: true, default: "now" }),
    ],
    indexes: [["entryGroupId"], ["exitGroupId"], ["entryHostId"], ["exitHostId"], ["userId"], ["userId", "sortOrder"], ["userId", "createdAt"]],
  },
  { name: "tunnel_exit_nodes", columns: [c("id", "id"), c("tunnelId", "int", { notNull: true }), c("seq", "int", { notNull: true }), c("hostId", "int", { notNull: true }), c("listenPort", "int", { notNull: true }), c("mimicPort", "int", { notNull: true, default: 0 }), c("connectHost", "text"), c("isEnabled", "bool", { notNull: true, default: true }), c("createdAt", "epoch", { notNull: true, default: "now" }), c("updatedAt", "epoch", { notNull: true, default: "now" })], unique: [["tunnelId", "seq"]], indexes: [["tunnelId"], ["hostId"], ["hostId", "listenPort"]] },
  { name: "tunnel_hops", columns: [c("id", "id"), c("tunnelId", "int", { notNull: true }), c("seq", "int", { notNull: true }), c("hostId", "int", { notNull: true }), c("listenPort", "int", { notNull: true, default: 0 }), c("mimicPort", "int", { notNull: true, default: 0 }), c("connectHost", "text")], unique: [["tunnelId", "seq"]], indexes: [["tunnelId"], ["hostId"]] },
  // FXP 报上来的链路整形状态：每条隧道、每台成员主机、每个方向一行（见 forwardx-fxp/link_shaper.go）。
  // 自动模式学到的限速点也记在这里，下发配置时作为提示值还给 FXP。
  { name: "tunnel_link_shaping", columns: [c("id", "id"), c("tunnelId", "int", { notNull: true }), c("hostId", "int", { notNull: true }), c("role", "varchar", { length: 16, notNull: true, default: "entry" }), c("direction", "varchar", { length: 8, notNull: true }), c("mode", "varchar", { length: 16, notNull: true, default: "auto" }), c("state", "varchar", { length: 16, notNull: true, default: "watching" }), c("rateMbps", "int", { notNull: true, default: 0 }), c("learnedMbps", "int", { notNull: true, default: 0 }), c("lossPermille", "int", { notNull: true, default: 0 }), c("updatedAt", "epoch", { notNull: true, default: "now" })], unique: [["tunnelId", "hostId", "direction"]], indexes: [["hostId"], ["updatedAt"]] },
  { name: "forward_rule_tunnel_exits", columns: [c("id", "id"), c("ruleId", "int", { notNull: true }), c("tunnelId", "int", { notNull: true }), c("exitNodeId", "int", { notNull: true }), c("exitSeq", "int", { notNull: true }), c("exitHostId", "int", { notNull: true }), c("tunnelExitPort", "int", { notNull: true }), c("createdAt", "epoch", { notNull: true, default: "now" }), c("updatedAt", "epoch", { notNull: true, default: "now" })], unique: [["ruleId", "exitNodeId"], ["ruleId", "exitSeq"]], indexes: [["ruleId"], ["tunnelId"], ["exitHostId"], ["exitHostId", "tunnelExitPort"]] },
  { name: "host_metrics", columns: [c("id", "id"), c("hostId", "int", { notNull: true }), c("cpuUsage", "int"), c("memoryUsage", "int"), c("memoryUsed", "bigint"), c("swapUsage", "int"), c("swapUsed", "bigint"), c("swapTotal", "bigint"), c("networkIn", "bigint"), c("networkOut", "bigint"), c("diskUsage", "int"), c("diskUsed", "bigint"), c("diskTotal", "bigint"), c("uptime", "bigint"), c("tcpConnections", "int"), c("udpConnections", "int"), c("loadAvg1", "int"), c("loadAvg5", "int"), c("loadAvg15", "int"), c("recordedAt", "epoch", { notNull: true, default: "now" })], indexes: [["hostId", "recordedAt"], ["recordedAt", "hostId"]] },
  { name: "host_traffic_counters", columns: [c("id", "id"), c("hostId", "int", { notNull: true }), c("bytesIn", "bigint", { notNull: true, default: 0 }), c("bytesOut", "bigint", { notNull: true, default: 0 }), c("lastSystemIn", "bigint"), c("lastSystemOut", "bigint"), c("lastDeltaIn", "bigint", { notNull: true, default: 0 }), c("lastDeltaOut", "bigint", { notNull: true, default: 0 }), c("lastReportedAt", "epoch"), c("resetAt", "epoch"), c("createdAt", "epoch", { notNull: true, default: "now" }), c("updatedAt", "epoch", { notNull: true, default: "now" })], unique: [["hostId"]], indexes: [["updatedAt"], ["lastReportedAt"]] },
  // 按 95 计费的主机每 5 分钟一行（server/hostRateBuckets.ts），bucketStart 是 epoch 秒，留 40 天。
  // 不进 MIGRATION_TABLES：迁到新面板后从头记，这个周期的 95 估算会标「样本不足」，不会算错。
  { name: "host_rate_buckets", columns: [c("id", "id"), c("hostId", "int", { notNull: true }), c("bucketStart", "int", { notNull: true }), c("bytesIn", "bigint", { notNull: true, default: 0 }), c("bytesOut", "bigint", { notNull: true, default: 0 }), c("coveredSeconds", "int", { notNull: true, default: 0 })], unique: [["hostId", "bucketStart"]], indexes: [["bucketStart"]] },
  // 两张计数表的 connections 从不清零，用 BIGINT（老库的升级见 BIGINT_COLUMN_UPGRADES）。
  { name: "user_traffic_counters", columns: [c("id", "id"), c("userId", "int", { notNull: true }), c("bytesIn", "bigint", { notNull: true, default: 0 }), c("bytesOut", "bigint", { notNull: true, default: 0 }), c("connections", "bigint", { notNull: true, default: 0 }), c("createdAt", "epoch", { notNull: true, default: "now" }), c("updatedAt", "epoch", { notNull: true, default: "now" })], unique: [["userId"]], indexes: [["updatedAt"]] },
  { name: "forward_rule_traffic_counters", columns: [c("id", "id"), c("ruleId", "int", { notNull: true }), c("hostId", "int", { notNull: true }), c("userId", "int", { notNull: true }), c("bytesIn", "bigint", { notNull: true, default: 0 }), c("bytesOut", "bigint", { notNull: true, default: 0 }), c("connections", "bigint", { notNull: true, default: 0 }), c("createdAt", "epoch", { notNull: true, default: "now" }), c("updatedAt", "epoch", { notNull: true, default: "now" })], unique: [["ruleId", "hostId"]], indexes: [["userId"], ["ruleId"], ["hostId"], ["updatedAt"]] },
  { name: "traffic_stats", columns: [c("id", "id"), c("ruleId", "int", { notNull: true }), c("hostId", "int", { notNull: true }), c("bytesIn", "bigint", { notNull: true, default: 0 }), c("bytesOut", "bigint", { notNull: true, default: 0 }), c("connections", "int", { notNull: true, default: 0 }), c("recordedAt", "epoch", { notNull: true, default: "now" })], indexes: [["ruleId", "recordedAt"], ["hostId", "recordedAt"], ["recordedAt", "ruleId"], ["recordedAt", "hostId"]] },
  { name: "traffic_stat_buckets", columns: [c("id", "id"), c("bucketStart", "epoch", { notNull: true }), c("bucketMinutes", "int", { notNull: true, default: 30 }), c("userId", "int", { notNull: true }), c("ruleId", "int", { notNull: true }), c("hostId", "int", { notNull: true }), c("bytesIn", "bigint", { notNull: true, default: 0 }), c("bytesOut", "bigint", { notNull: true, default: 0 }), c("connections", "int", { notNull: true, default: 0 }), c("updatedAt", "epoch", { notNull: true, default: "now" })], unique: [["bucketStart", "bucketMinutes", "ruleId", "hostId"]], indexes: [["userId", "bucketStart"], ["bucketStart", "userId"], ["bucketMinutes", "bucketStart"], ["bucketMinutes", "userId", "bucketStart"], ["bucketMinutes", "ruleId", "bucketStart"], ["bucketMinutes", "hostId", "bucketStart"], ["ruleId", "bucketStart"], ["hostId", "bucketStart"]] },
  { name: "agent_traffic_reports", columns: [c("id", "id"), c("hostId", "int", { notNull: true }), c("producerId", "varchar", { length: 128 }), c("reportId", "varchar", { length: 128, notNull: true }), c("receivedAt", "epoch", { notNull: true, default: "now" })], unique: [["hostId", "reportId"], ["hostId", "producerId"]], indexes: [["receivedAt"]] },
  { name: "tunnel_latency_stats", columns: [c("id", "id"), c("tunnelId", "int", { notNull: true }), c("seriesKey", "varchar", { length: 64 }), c("seriesLabel", "text"), c("latencyMs", "int"), c("isTimeout", "bool", { notNull: true, default: false }), c("probeCount", "int", { notNull: true, default: 1 }), c("probeSuccesses", "int", { notNull: true, default: 0 }), c("recordedAt", "epoch", { notNull: true, default: "now" })], indexes: [["tunnelId", "recordedAt"], ["tunnelId", "seriesKey", "recordedAt"], ["recordedAt", "tunnelId"]] },
  {
    name: "latency_daily_stats",
    columns: [
      c("id", "id"), c("targetType", "varchar", { length: 16, notNull: true }), c("targetId", "int", { notNull: true }), c("dayStart", "int", { notNull: true }),
      c("probeCount", "bigint", { notNull: true, default: 0 }), c("probeSuccesses", "bigint", { notNull: true, default: 0 }),
      c("latencySum", "bigint", { notNull: true, default: 0 }), c("latencyWeight", "bigint", { notNull: true, default: 0 }),
      c("minLatencyMs", "int"), c("maxLatencyMs", "int"), c("updatedAt", "int", { notNull: true, default: 0 }),
    ],
    unique: [["targetType", "targetId", "dayStart"]],
    indexes: [["dayStart", "id"]],
  },
  { name: "forward_group_latency_stats", columns: [c("id", "id"), c("groupId", "int", { notNull: true }), c("latencyMs", "int"), c("isTimeout", "bool", { notNull: true, default: false }), c("probeCount", "int", { notNull: true, default: 1 }), c("probeSuccesses", "int", { notNull: true, default: 0 }), c("recordedAt", "epoch", { notNull: true, default: "now" })], indexes: [["groupId", "recordedAt"], ["recordedAt", "groupId"]] },
  { name: "host_probe_services", columns: [c("id", "id"), c("name", "text", { notNull: true }), c("method", "varchar", { length: 16, notNull: true, default: "tcping" }), c("targetIp", "text", { notNull: true }), c("targetPort", "int"), c("addressFamily", "varchar", { length: 8, notNull: true, default: "auto" }), c("httpTimeoutSeconds", "int", { notNull: true, default: 5 }), c("httpExpectedStatus", "varchar", { length: 128, notNull: true, default: "200-399" }), c("httpSkipTlsVerify", "bool", { notNull: true, default: false }), c("hostScope", "varchar", { length: 16, notNull: true, default: "all" }), c("hostIds", "text"), c("excludeHostIds", "text"), c("intervalSeconds", "int", { notNull: true, default: 30 }), c("isEnabled", "bool", { notNull: true, default: true }), c("sortOrder", "int", { notNull: true, default: 0 }), c("userId", "int", { notNull: true }), c("createdAt", "epoch", { notNull: true, default: "now" }), c("updatedAt", "epoch", { notNull: true, default: "now" }),
    // 三网视图的运营商标签（shared/probeCarrier.ts）：ct 电信 / cu 联通 / cm 移动，空 = 不归哪一网
    c("carrier", "varchar", { length: 8 })], indexes: [["userId", "sortOrder"], ["userId", "createdAt"], ["isEnabled"], ["hostScope"]] },
  { name: "host_probe_service_stats", columns: [c("id", "id"), c("serviceId", "int", { notNull: true }), c("hostId", "int", { notNull: true }), c("latencyMs", "int"), c("isTimeout", "bool", { notNull: true, default: false }), c("probeCount", "int", { notNull: true, default: 1 }), c("probeSuccesses", "int", { notNull: true, default: 0 }), c("failure", "varchar", { length: 16 }), c("httpStatus", "int"), c("recordedAt", "epoch", { notNull: true, default: "now" })], indexes: [["serviceId", "recordedAt"], ["hostId", "recordedAt"], ["recordedAt", "serviceId"]] },
  {
    // 主机探测按小时汇总，留 30 天（server/repositories/hostProbeHourlyRepository.ts）。
    name: "host_probe_service_hourly",
    columns: [
      c("id", "id"), c("serviceId", "int", { notNull: true }), c("hostId", "int", { notNull: true }), c("hourStart", "int", { notNull: true }),
      c("probeCount", "bigint", { notNull: true, default: 0 }), c("probeSuccesses", "bigint", { notNull: true, default: 0 }),
      c("latencySum", "bigint", { notNull: true, default: 0 }), c("latencyWeight", "bigint", { notNull: true, default: 0 }),
      c("minLatencyMs", "int"), c("maxLatencyMs", "int"), c("updatedAt", "int", { notNull: true, default: 0 }),
    ],
    unique: [["serviceId", "hostId", "hourStart"]],
    indexes: [["hourStart", "id"], ["hostId", "hourStart"]],
  },
  { name: "ip_geo_cache", columns: [c("id", "id"), c("address", "varchar", { length: 253, notNull: true }), c("resolvedAddress", "varchar", { length: 64, notNull: true }), c("geoCountryCode", "varchar", { length: 8, notNull: true }), c("geoCountryName", "text"), c("geoRegion", "text"), c("geoEmoji", "varchar", { length: 16 }), c("geoLatitudeMicro", "int"), c("geoLongitudeMicro", "int"), c("geoAsn", "varchar", { length: 16 }), c("geoIsp", "text"), c("geoOrg", "text"), c("provider", "varchar", { length: 32, notNull: true, default: "ipapi.co" }), c("fetchedAt", "epoch", { notNull: true, default: "now" }), c("expiresAt", "epoch", { notNull: true })], unique: [["address"]], indexes: [["resolvedAddress"], ["expiresAt"]] },
  { name: "agent_tokens", columns: [c("id", "id"), c("token", "text", { notNull: true }), c("hostId", "int"), c("description", "text"), c("isUsed", "bool", { notNull: true, default: false }), c("sortOrder", "int", { notNull: true, default: 0 }), c("userId", "int", { notNull: true }), c("createdAt", "epoch", { notNull: true, default: "now" })], unique: [["token"]], indexes: [["userId"], ["userId", "sortOrder"]] },
  { name: "tcping_stats", columns: [c("id", "id"), c("ruleId", "int", { notNull: true }), c("hostId", "int", { notNull: true }), c("latencyMs", "int"), c("isTimeout", "bool", { notNull: true, default: false }), c("probeCount", "int", { notNull: true, default: 1 }), c("probeSuccesses", "int", { notNull: true, default: 0 }), c("healthStatus", "varchar", { length: 16 }), c("healthPending", "bool", { notNull: true, default: false }), c("recordedAt", "epoch", { notNull: true, default: "now" })], indexes: [["ruleId", "recordedAt"], ["hostId", "recordedAt"], ["recordedAt", "ruleId"], ["recordedAt", "hostId"]] },
  { name: "forward_tests", columns: [c("id", "id"), c("ruleId", "int", { notNull: true }), c("hostId", "int", { notNull: true }), c("userId", "int", { notNull: true }), c("status", "varchar", { length: 32, notNull: true, default: "pending" }), c("listenOk", "bool", { notNull: true, default: false }), c("targetReachable", "bool", { notNull: true, default: false }), c("forwardOk", "bool", { notNull: true, default: false }), c("latencyMs", "int"), c("message", "longtext"), c("requestMessage", "text"), c("batchId", "varchar", { length: 96 }), c("batchSettled", "bool", { notNull: true, default: false }), c("firstDispatchedAt", "epoch"), c("createdAt", "epoch", { notNull: true, default: "now" }), c("updatedAt", "epoch", { notNull: true, default: "now" })], indexes: [["ruleId", "createdAt"], ["hostId", "status"], ["batchId"], ["batchSettled", "batchId"], ["status", "createdAt"], ["status", "updatedAt"], ["updatedAt"]] },
  // Short-lived (72h) telemetry. Intentionally not in MIGRATION_TABLES: refId is
  // polymorphic by kind, and a migrated panel simply starts new counter streams.
  {
    name: "probe_counter_snapshots",
    columns: [
      c("id", "id"), c("kind", "varchar", { length: 16, notNull: true }),
      c("refId", "int", { notNull: true }), c("hostId", "int", { notNull: true }),
      c("probeKey", "varchar", { length: 64, notNull: true }), c("epoch", "varchar", { length: 64, notNull: true }),
      c("totalCount", "int", { notNull: true }), c("totalSuccesses", "int", { notNull: true }),
      c("batchCount", "int", { notNull: true }), c("batchSuccesses", "int", { notNull: true }),
      c("recordedAt", "epoch", { notNull: true, default: "now" }),
    ],
    unique: [["hostId", "kind", "refId", "probeKey", "epoch", "totalCount"]],
    indexes: [["kind", "refId", "recordedAt"], ["recordedAt"]],
  },
  { name: "user_host_permissions", columns: [c("id", "id"), c("userId", "int", { notNull: true }), c("hostId", "int", { notNull: true }), c("createdAt", "epoch", { notNull: true, default: "now" })], unique: [["userId", "hostId"]], indexes: [["hostId"]] },
  { name: "user_tunnel_permissions", columns: [c("id", "id"), c("userId", "int", { notNull: true }), c("tunnelId", "int", { notNull: true }), c("createdAt", "epoch", { notNull: true, default: "now" })], unique: [["userId", "tunnelId"]], indexes: [["tunnelId"]] },
  { name: "user_forward_group_permissions", columns: [c("id", "id"), c("userId", "int", { notNull: true }), c("forwardGroupId", "int", { notNull: true }), c("createdAt", "epoch", { notNull: true, default: "now" })], unique: [["userId", "forwardGroupId"]], indexes: [["forwardGroupId"]] },
  /*
    面板后台任务租约（server/panelLease.ts）：name = "background" 那一行谁拿着谁跑后台任务，name = "instance:<id>"
    是各实例的登记。expiresAt / updatedAt 是毫秒。不进 MIGRATION_TABLES：记的是这个面板进程的随机 id，
    换库 / 迁到新面板后由新进程重新抢（最多等一个 TTL）。
  */
  {
    name: "panel_leases",
    columns: [
      c("name", "varchar", { length: 128, notNull: true }), c("holder", "varchar", { length: 128, notNull: true }),
      c("expiresAt", "bigint", { notNull: true, default: 0 }), c("updatedAt", "bigint", { notNull: true, default: 0 }),
    ],
    unique: [["name"]],
  },
  /*
    非持有实例交给持有实例的活（server/panelWorkRequests.ts）：同一件事（name，如 "forward-group:12"）只留一行，
    持有者每隔几秒取走。requestedAt / nextAttemptAt 是毫秒（库的时钟）；nextAttemptAt 是正在跑（认领到期时刻）或
    失败后退避到什么时候，attempts 是失败了几次。不进 MIGRATION_TABLES：只活几秒，记的是这个面板的组 id。
  */
  {
    name: "panel_work_requests",
    columns: [
      c("name", "varchar", { length: 128, notNull: true }), c("payload", "text"),
      c("requestedAt", "bigint", { notNull: true, default: 0 }),
      c("nextAttemptAt", "bigint", { notNull: true, default: 0 }), c("attempts", "int", { notNull: true, default: 0 }),
    ],
    unique: [["name"]],
    indexes: [["requestedAt"]],
  },
  /*
    多实例共享的限流 / 锁定 / 验证码状态（server/sharedState.ts、sharedStateStore.ts）：库是 MySQL / PostgreSQL 且
    登记着别的实例（或 FORWARDX_SHARED_STATE=db）时才写，单实例和 SQLite 永远只用内存。时刻都是毫秒。
    不进 MIGRATION_TABLES：只活几分钟到一小时，迁到新面板从头数就行。
      api_rate_limit_windows  接口限流的固定窗口计数：(key, windowStart) 一行，hits 原子加一；两个窗口之前的删。
      auth_attempt_counters   登录失败 / 要验证码 / 2FA 挑战签发 / 找回密码的计数：(scope, key) 一行，
                              firstAt / lastAt 按库的时钟，最近一次在一小时之前的删。
      auth_captcha_challenges 验证码挑战、令牌和它们的 IP / 用途绑定：(kind, token) 一行，用一次就删；
                              expiresAt 是签发实例的时钟，过期一分钟后删。
  */
  {
    name: "api_rate_limit_windows",
    columns: [
      c("key", "varchar", { length: 191, notNull: true }), c("windowStart", "bigint", { notNull: true, default: 0 }),
      c("hits", "int", { notNull: true, default: 0 }),
    ],
    unique: [["key", "windowStart"]],
    indexes: [["windowStart"]],
  },
  {
    name: "auth_attempt_counters",
    columns: [
      c("scope", "varchar", { length: 32, notNull: true }), c("key", "varchar", { length: 191, notNull: true }),
      c("hits", "int", { notNull: true, default: 0 }),
      c("firstAt", "bigint", { notNull: true, default: 0 }), c("lastAt", "bigint", { notNull: true, default: 0 }),
    ],
    unique: [["scope", "key"]],
    indexes: [["lastAt"]],
  },
  {
    name: "auth_captcha_challenges",
    columns: [
      c("kind", "varchar", { length: 16, notNull: true }), c("token", "varchar", { length: 128, notNull: true }),
      c("ip", "varchar", { length: 64 }), c("purpose", "varchar", { length: 16 }), c("data", "text"),
      c("expiresAt", "bigint", { notNull: true, default: 0 }),
    ],
    unique: [["kind", "token"]],
    indexes: [["expiresAt"]],
  },
  { name: "system_settings", columns: [c("key", "varchar", { length: 191, notNull: true }), c("value", "longtext"), c("updatedAt", "epoch", { notNull: true, default: "now" })], unique: [["key"]] },
  { name: "payment_orders", columns: [c("id", "id"), c("outTradeNo", "text", { notNull: true }), c("userId", "int", { notNull: true }), c("provider", "varchar", { length: 32, notNull: true }), c("paymentType", "varchar", { length: 32, notNull: true }), c("status", "varchar", { length: 32, notNull: true, default: "pending" }), c("subject", "text", { notNull: true }), c("amountCents", "bigint", { notNull: true }), c("currency", "varchar", { length: 16, notNull: true, default: "CNY" }), c("tradeNo", "text"), c("payUrl", "text"), c("qrCode", "text"), c("orderType", "varchar", { length: 32, notNull: true, default: "balance" }), c("planId", "int"), c("planDurationDays", "int"), c("subscriptionId", "int"), c("discountCodeId", "int"), c("discountConsumed", "bool", { notNull: true, default: false }), c("stockReserved", "bool", { notNull: true, default: false }), c("discountAmountCents", "bigint", { notNull: true, default: 0 }), c("clientIp", "text"), c("rawNotify", "text"), c("expiresAt", "epoch"), c("paidAt", "epoch"), c("createdAt", "epoch", { notNull: true, default: "now" }), c("updatedAt", "epoch", { notNull: true, default: "now" })], unique: [["outTradeNo"]], indexes: [["userId", "createdAt"], ["status", "createdAt"]] },
  /*
    删除的未支付订单留一条「墓碑」（上游 2.3.298 删除未支付订单）：管理员删掉一笔待支付订单时，客户可能还停在
    收银台、随后真的付了款。网关回调回来找不到订单，以前只能记一行日志，钱就丢了。墓碑记着这笔单是谁的、
    多少钱、哪个渠道，迟到的回调对得上就把实付转入余额（和已关闭订单收到付款一样，见 server/payment.ts）。
    只在本库里用，不进备份迁移：迁移走的新面板收不到旧面板那批订单的回调。
  */
  { name: "payment_order_tombstones", columns: [c("id", "id"), c("outTradeNo", "varchar", { length: 191, notNull: true }), c("userId", "int", { notNull: true }), c("provider", "varchar", { length: 32, notNull: true }), c("orderType", "varchar", { length: 32, notNull: true, default: "balance" }), c("status", "varchar", { length: 32, notNull: true }), c("amountCents", "bigint", { notNull: true }), c("currency", "varchar", { length: 16, notNull: true, default: "CNY" }), c("tradeNo", "text"), c("deletedByUserId", "int"), c("deletedAt", "epoch", { notNull: true, default: "now" }), c("creditedAt", "epoch")], unique: [["outTradeNo"]], indexes: [["deletedAt"]] },
  { name: "subscription_plans", columns: [c("id", "id"), c("name", "text", { notNull: true }), c("description", "text"), c("priceCents", "bigint", { notNull: true, default: 0 }), c("currency", "varchar", { length: 16, notNull: true, default: "CNY" }), c("durationDays", "int", { notNull: true, default: 30 }), c("portCount", "int", { notNull: true, default: 20 }), c("trafficLimit", "bigint", { notNull: true, default: 0 }), c("rateLimitMbps", "int", { notNull: true, default: 0 }), c("maxRules", "int", { notNull: true, default: 20 }), c("maxProxyInbounds", "int", { notNull: true, default: 0 }), c("maxProxySubTokens", "int", { notNull: true, default: 0 }), c("maxConnections", "int", { notNull: true, default: 2000 }), c("maxIPs", "int", { notNull: true, default: 10 }), c("allowProxySubscription", "bool", { notNull: true, default: false }), c("isActive", "bool", { notNull: true, default: true }), c("isStoreVisible", "bool", { notNull: true, default: true }), c("dedicatedProxyPort", "bool", { notNull: true, default: false }), c("sortOrder", "int", { notNull: true, default: 0 }), c("createdAt", "epoch", { notNull: true, default: "now" }), c("updatedAt", "epoch", { notNull: true, default: "now" }), c("referralRateBps", "int", { notNull: true, default: 0 }), c("maxProxyDevices", "int", { notNull: true, default: 0 }), c("proxySubTemplateId", "int", { notNull: true, default: 0 }), c("allowExternalSubSources", "bool", { notNull: true, default: false }), c("showSubInfoNodes", "bool", { notNull: true, default: false }), c("stockLimit", "int", { notNull: true, default: 0 }), c("stockUsed", "int", { notNull: true, default: 0 })] },
  // 套餐的多周期定价：一个套餐挂一组「周期 → 价格」。空表示这个套餐只有它自己
  // 那一档（存量数据全是这样），所以升级不需要迁移任何东西。
  { name: "subscription_plan_prices", columns: [c("id", "id"), c("planId", "int", { notNull: true }), c("durationDays", "int", { notNull: true }), c("priceCents", "bigint", { notNull: true, default: 0 }), c("createdAt", "epoch", { notNull: true, default: "now" }), c("updatedAt", "epoch", { notNull: true, default: "now" })], unique: [["planId", "durationDays"]], indexes: [["planId"]] },
  { name: "subscription_plan_hosts", columns: [c("id", "id"), c("planId", "int", { notNull: true }), c("hostId", "int", { notNull: true }), c("createdAt", "epoch", { notNull: true, default: "now" })], unique: [["planId", "hostId"]] },
  { name: "subscription_plan_tunnels", columns: [c("id", "id"), c("planId", "int", { notNull: true }), c("tunnelId", "int", { notNull: true }), c("createdAt", "epoch", { notNull: true, default: "now" })], unique: [["planId", "tunnelId"]] },
  { name: "subscription_plan_proxy_nodes", columns: [c("id", "id"), c("planId", "int", { notNull: true }), c("nodeId", "int", { notNull: true }), c("createdAt", "epoch", { notNull: true, default: "now" })], unique: [["planId", "nodeId"]] },
  { name: "subscription_plan_forward_groups", columns: [c("id", "id"), c("planId", "int", { notNull: true }), c("forwardGroupId", "int", { notNull: true }), c("createdAt", "epoch", { notNull: true, default: "now" })], unique: [["planId", "forwardGroupId"]], indexes: [["forwardGroupId"]] },
  { name: "subscription_plan_traffic_addons", columns: [c("id", "id"), c("planId", "int", { notNull: true }), c("trafficBytes", "bigint", { notNull: true, default: 0 }), c("priceCents", "bigint", { notNull: true, default: 0 }), c("isActive", "bool", { notNull: true, default: true }), c("sortOrder", "int", { notNull: true, default: 0 }), c("createdAt", "epoch", { notNull: true, default: "now" }), c("updatedAt", "epoch", { notNull: true, default: "now" })], indexes: [["planId", "isActive"], ["planId", "sortOrder"]] },
  { name: "user_subscriptions", columns: [c("id", "id"), c("userId", "int", { notNull: true }), c("planId", "int", { notNull: true }), c("status", "varchar", { length: 32, notNull: true, default: "active" }), c("source", "varchar", { length: 32, notNull: true, default: "admin" }), c("paymentOrderNo", "text"), c("planSnapshot", "text"), c("durationDays", "int"), c("portRangeStart", "int"), c("portRangeEnd", "int"), c("nextTrafficResetAt", "epoch"), c("lastTrafficResetAt", "epoch"), c("userDismissedAt", "epoch"), c("adminDismissedAt", "epoch"), c("startedAt", "epoch", { notNull: true, default: "now" }), c("expiresAt", "epoch"), c("autoRenew", "bool", { notNull: true, default: false }), c("createdAt", "epoch", { notNull: true, default: "now" }), c("updatedAt", "epoch", { notNull: true, default: "now" })], indexes: [["userId", "status", "expiresAt"], ["status", "expiresAt"], ["planId"], ["paymentOrderNo"]] },
  { name: "user_traffic_addons", columns: [c("id", "id"), c("userId", "int", { notNull: true }), c("subscriptionId", "int", { notNull: true }), c("planId", "int", { notNull: true }), c("addonId", "int"), c("trafficBytes", "bigint", { notNull: true, default: 0 }), c("priceCents", "bigint", { notNull: true, default: 0 }), c("source", "varchar", { length: 32, notNull: true, default: "user" }), c("status", "varchar", { length: 32, notNull: true, default: "active" }), c("operatorUserId", "int"), c("description", "text"), c("cycleResetAt", "epoch"), c("expiresAt", "epoch"), c("expiredAt", "epoch"), c("createdAt", "epoch", { notNull: true, default: "now" }), c("updatedAt", "epoch", { notNull: true, default: "now" })], indexes: [["userId", "status", "expiresAt"], ["subscriptionId", "status"], ["addonId"]] },
  { name: "balance_transactions", columns: [c("id", "id"), c("userId", "int", { notNull: true }), c("type", "varchar", { length: 32, notNull: true }), c("amountCents", "bigint", { notNull: true }), c("balanceAfterCents", "bigint", { notNull: true }), c("description", "text"), c("operatorUserId", "int"), c("paymentOrderNo", "text"), c("redemptionCodeId", "int"), c("createdAt", "epoch", { notNull: true, default: "now" })], indexes: [["userId", "createdAt"], ["paymentOrderNo"]] },
  { name: "traffic_billing_configs", columns: [c("id", "id"), c("resourceType", "varchar", { length: 16, notNull: true }), c("resourceId", "int", { notNull: true }), c("enabled", "bool", { notNull: true, default: true }), c("requiresPermission", "bool", { notNull: true, default: false }), c("description", "text"), c("pricePerGbCents", "bigint", { notNull: true, default: 0 }), c("pricePerGbMilliCents", "bigint", { notNull: true, default: 0 }), c("multiplier", "int", { notNull: true, default: 100 }), c("stockLimit", "int", { notNull: true, default: 0 }), c("maxRulesPerUser", "int", { notNull: true, default: 0 }), c("createdAt", "epoch", { notNull: true, default: "now" }), c("updatedAt", "epoch", { notNull: true, default: "now" })], unique: [["resourceType", "resourceId"]], indexes: [["enabled"], ["requiresPermission"]] },
  { name: "traffic_billing_records", columns: [c("id", "id"), c("userId", "int", { notNull: true }), c("ruleId", "int", { notNull: true }), c("resourceType", "varchar", { length: 16, notNull: true }), c("resourceId", "int", { notNull: true }), c("bytes", "bigint", { notNull: true, default: 0 }), c("billedGb", "int", { notNull: true, default: 0 }), c("pricePerGbCents", "bigint", { notNull: true, default: 0 }), c("pricePerGbMilliCents", "bigint", { notNull: true, default: 0 }), c("multiplier", "int", { notNull: true, default: 100 }), c("amountCents", "bigint", { notNull: true, default: 0 }), c("balanceAfterCents", "bigint", { notNull: true, default: 0 }), c("createdAt", "epoch", { notNull: true, default: "now" })], indexes: [["userId", "createdAt"], ["resourceType", "resourceId", "createdAt"], ["ruleId", "createdAt"]] },
  { name: "traffic_billing_usage", columns: [c("id", "id"), c("userId", "int", { notNull: true }), c("resourceType", "varchar", { length: 16, notNull: true }), c("resourceId", "int", { notNull: true }), c("totalBytes", "bigint", { notNull: true, default: 0 }), c("billedGb", "int", { notNull: true, default: 0 }), c("pendingMilliCents", "bigint", { notNull: true, default: 0 }), c("updatedAt", "epoch", { notNull: true, default: "now" })], unique: [["userId", "resourceType", "resourceId"]], indexes: [["resourceType", "resourceId"]] },
  { name: "traffic_billing_rule_usage", columns: [c("id", "id"), c("userId", "int", { notNull: true }), c("ruleId", "int", { notNull: true }), c("resourceType", "varchar", { length: 16, notNull: true }), c("resourceId", "int", { notNull: true }), c("totalBytes", "bigint", { notNull: true, default: 0 }), c("billedGb", "int", { notNull: true, default: 0 }), c("pendingMilliCents", "bigint", { notNull: true, default: 0 }), c("settled", "bool", { notNull: true, default: false }), c("updatedAt", "epoch", { notNull: true, default: "now" })], unique: [["ruleId", "resourceType", "resourceId"]], indexes: [["userId", "resourceType", "resourceId"], ["resourceType", "resourceId"]] },
  { name: "user_traffic_billing_permissions", columns: [c("id", "id"), c("userId", "int", { notNull: true }), c("resourceType", "varchar", { length: 16, notNull: true }), c("resourceId", "int", { notNull: true }), c("createdAt", "epoch", { notNull: true, default: "now" })], unique: [["userId", "resourceType", "resourceId"]], indexes: [["userId"], ["resourceType", "resourceId"]] },
  { name: "redemption_codes", columns: [c("id", "id"), c("code", "text", { notNull: true }), c("type", "varchar", { length: 32, notNull: true }), c("planId", "int"), c("durationDays", "int"), c("amountCents", "bigint", { notNull: true, default: 0 }), c("startsAt", "epoch"), c("expiresAt", "epoch"), c("isActive", "bool", { notNull: true, default: true }), c("usedByUserId", "int"), c("usedAt", "epoch"), c("createdByUserId", "int"), c("createdAt", "epoch", { notNull: true, default: "now" }), c("updatedAt", "epoch", { notNull: true, default: "now" })], unique: [["code"]], indexes: [["isActive", "startsAt", "expiresAt", "usedAt"]] },
  { name: "discount_codes", columns: [c("id", "id"), c("code", "text", { notNull: true }), c("discountType", "varchar", { length: 32, notNull: true }), c("discountValue", "int", { notNull: true }), c("maxUses", "int", { notNull: true, default: 0 }), c("usedCount", "int", { notNull: true, default: 0 }), c("startsAt", "epoch"), c("expiresAt", "epoch"), c("isActive", "bool", { notNull: true, default: true }), c("createdByUserId", "int"), c("createdAt", "epoch", { notNull: true, default: "now" }), c("updatedAt", "epoch", { notNull: true, default: "now" })], unique: [["code"]], indexes: [["isActive", "startsAt", "expiresAt", "usedCount"]] },
  { name: "discount_code_plans", columns: [c("id", "id"), c("discountCodeId", "int", { notNull: true }), c("planId", "int", { notNull: true }), c("createdAt", "epoch", { notNull: true, default: "now" })], unique: [["discountCodeId", "planId"]], indexes: [["planId"]] },
  // 邀请返利记录：(sourceType, sourceRef) 唯一，是「同一笔钱只返一次」的幂等锁（见 creditReferralCommissionInTransaction）。
  { name: "referral_commissions", columns: [c("id", "id"), c("inviterId", "int", { notNull: true }), c("inviteeId", "int", { notNull: true }), c("sourceType", "varchar", { length: 32, notNull: true }), c("sourceRef", "varchar", { length: 128, notNull: true }), c("planId", "int"), c("planName", "text"), c("baseAmountCents", "bigint", { notNull: true, default: 0 }), c("rateBps", "int", { notNull: true, default: 0 }), c("commissionCents", "bigint", { notNull: true, default: 0 }), c("mode", "varchar", { length: 16, notNull: true, default: "first" }), c("createdAt", "epoch", { notNull: true, default: "now" })], unique: [["sourceType", "sourceRef"]], indexes: [["inviterId", "createdAt"], ["inviteeId"], ["createdAt"]] },
  // 下面这几列在 MySQL 上用 LONGTEXT：TEXT 只有 64KB，而公告正文、商店条目缓存、插件资产（上限 512KB，
  // 内置的地区白名单数据就有超过 64KB 的）、Agent 回来的 dataJson（256KB）都可能更大 —— 严格模式下
  // 写入直接报 Data too long，非严格模式下被悄悄截断。SQLite / PG 的 TEXT 没有这个上限。
  { name: "announcements", columns: [c("id", "id"), c("title", "text", { notNull: true }), c("content", "longtext", { notNull: true }), c("type", "varchar", { length: 32, notNull: true, default: "normal" }), c("targetVersion", "text"), c("isActive", "bool", { notNull: true, default: true }), c("startsAt", "epoch"), c("expiresAt", "epoch"), c("createdByUserId", "int"), c("createdAt", "epoch", { notNull: true, default: "now" }), c("updatedAt", "epoch", { notNull: true, default: "now" })], indexes: [["type", "isActive", "updatedAt"], ["type", "targetVersion", "isActive"]] },
  { name: "announcement_reads", columns: [c("id", "id"), c("announcementId", "int", { notNull: true }), c("userId", "int", { notNull: true }), c("dismissedAt", "epoch", { notNull: true, default: "now" })], unique: [["announcementId", "userId"]], indexes: [["userId", "announcementId"]] },
  /*
    工单：用户提给管理员的问题单，纯文本，没有附件。status 只有 waiting_staff（等管理员回）/
    waiting_user（管理员回过了）/ closed 三种，见 server/repositories/ticketRepository.ts。
    lastMessageAt / lastMessageByStaff 冗余记最后一条消息，列表排序和角标不用再去扫消息表。
    用户被删后工单留着（userId 悬空），界面显示「已删除用户」。
  */
  {
    name: "tickets",
    columns: [
      c("id", "id"), c("userId", "int", { notNull: true }), c("title", "varchar", { length: 128, notNull: true }),
      c("priority", "varchar", { length: 16, notNull: true, default: "medium" }),
      c("status", "varchar", { length: 32, notNull: true, default: "waiting_staff" }),
      c("lastMessageAt", "epoch", { notNull: true, default: "now" }), c("lastMessageByStaff", "bool", { notNull: true, default: false }),
      c("closedAt", "epoch"), c("createdAt", "epoch", { notNull: true, default: "now" }), c("updatedAt", "epoch", { notNull: true, default: "now" }),
    ],
    // userId + createdAt：新建频率按库里的记录数（server/ticketRateLimit.ts）。
    indexes: [["userId", "lastMessageAt"], ["status", "lastMessageAt"], ["lastMessageAt"], ["userId", "createdAt"]],
  },
  {
    name: "ticket_messages",
    columns: [
      c("id", "id"), c("ticketId", "int", { notNull: true }), c("senderId", "int"), c("isStaff", "bool", { notNull: true, default: false }),
      c("content", "longtext", { notNull: true }), c("createdAt", "epoch", { notNull: true, default: "now" }),
    ],
    // senderId + createdAt：回复频率按库里的记录数（server/ticketRateLimit.ts）。
    indexes: [["ticketId"], ["senderId", "createdAt"]],
  },
  { name: "plugins", columns: [c("id", "id"), c("pluginId", "varchar", { length: 128, notNull: true }), c("name", "text", { notNull: true }), c("version", "varchar", { length: 64, notNull: true, default: "0.0.0" }), c("description", "text"), c("author", "text"), c("homepage", "text"), c("repository", "text"), c("sourceType", "varchar", { length: 32, notNull: true, default: "github" }), c("sourceUrl", "text"), c("branch", "varchar", { length: 128 }), c("manifestPath", "text"), c("manifestJson", "text", { notNull: true }), c("permissionsJson", "text"), c("extensionPointsJson", "text"), c("status", "varchar", { length: 32, notNull: true, default: "disabled" }), c("trusted", "bool", { notNull: true, default: false }), c("installedAt", "epoch", { notNull: true, default: "now" }), c("updatedAt", "epoch", { notNull: true, default: "now" }), c("lastCheckedAt", "epoch"), c("latestVersion", "varchar", { length: 64 }), c("lastError", "text")], unique: [["pluginId"]], indexes: [["status"], ["sourceType"]] },
  { name: "plugin_store_sources", columns: [c("id", "id"), c("name", "text", { notNull: true }), c("repository", "text", { notNull: true }), c("branch", "varchar", { length: 128, notNull: true, default: "main" }), c("catalogPath", "text", { notNull: true, default: "forwardx-store.json" }), c("itemsJson", "longtext"), c("lastSyncedAt", "epoch"), c("lastError", "text"), c("createdAt", "epoch", { notNull: true, default: "now" }), c("updatedAt", "epoch", { notNull: true, default: "now" })], unique: [["repository", "branch", "catalogPath"]], indexes: [["updatedAt"]] },
  { name: "plugin_assets", columns: [c("id", "id"), c("pluginId", "varchar", { length: 128, notNull: true }), c("path", "text", { notNull: true }), c("contentType", "varchar", { length: 128 }), c("size", "int", { notNull: true, default: 0 }), c("sha256", "varchar", { length: 64 }), c("content", "longtext"), c("createdAt", "epoch", { notNull: true, default: "now" }), c("updatedAt", "epoch", { notNull: true, default: "now" })], unique: [["pluginId", "path"]], indexes: [["pluginId"]] },
  { name: "plugin_agent_states", columns: [c("id", "id"), c("pluginId", "varchar", { length: 128, notNull: true }), c("resourceViewId", "varchar", { length: 128, notNull: true }), c("hostId", "int", { notNull: true }), c("pluginVersion", "varchar", { length: 64 }), c("actionId", "varchar", { length: 128 }), c("groupId", "varchar", { length: 64 }), c("taskId", "varchar", { length: 64 }), c("status", "varchar", { length: 32, notNull: true, default: "idle" }), c("dataJson", "longtext"), c("output", "longtext"), c("error", "text"), c("startedAt", "epoch"), c("finishedAt", "epoch"), c("createdAt", "epoch", { notNull: true, default: "now" }), c("updatedAt", "epoch", { notNull: true, default: "now" })], unique: [["pluginId", "resourceViewId", "hostId"]], indexes: [["hostId"], ["pluginId", "resourceViewId"], ["groupId"]] },
  { name: "config_audit_events", columns: [c("id", "id"), c("resourceType", "varchar", { length: 32, notNull: true }), c("resourceId", "int", { notNull: true }), c("hostId", "int"), c("action", "varchar", { length: 32, notNull: true }), c("source", "varchar", { length: 64, notNull: true, default: "system" }), c("actorUserId", "int"), c("actorName", "text"), c("requestId", "varchar", { length: 64 }), c("requestPath", "text"), c("beforeJson", "text"), c("afterJson", "text"), c("diffJson", "text"), c("configHash", "varchar", { length: 64, notNull: true }), c("createdAt", "epoch", { notNull: true, default: "now" })], indexes: [["resourceType", "resourceId", "id"], ["hostId", "id"], ["actorUserId", "id"], ["action", "id"]] },
  // 第五套主题那批运维功能的表，各功能自己的文件里定义（server/ops/*Tables.ts）。
  ...OPS_TABLE_DEFS,
  ...IP_CHANGE_TABLE_DEFS,
  ...HOST_REPLACE_TABLE_DEFS,
];

const seedSettings = [
  ["storeEnabled", "false"],
  ["registrationEnabled", "true"],
  ["homepageEnabled", "true"],
  ["homepageCustomEnabled", "false"],
  ["personalizationTheme", "ink"],
  ["personalizationPageTint", "grey"],
  ["personalizationCardStyle", "edge"],
  ["personalizationUiTheme", "classic"],
  // 布局密度的站点默认（standard / compact），每个账号可在个人资料里覆盖。见 shared/personalization.ts。
  ["personalizationLayout", "standard"],
  ["lookingGlassUserEnabled", "true"],
  // 工单总开关：关掉后普通用户看不到入口、不能提交 / 回复，管理员照常处理（server/routers/tickets.ts）。
  ["ticketsEnabled", "true"],
  ["allowMultiDeviceLogin", "false"],
  ["publicHostMonitorEnabled", "false"],
  ["publicHostMonitorPath", "dev"],
  ["publicHostMonitorTitle", ""],
  ["redemptionEnabled", "true"],
  ["discountEnabled", "true"],
  ["trafficBillingEnabled", "false"],
  ["pluginsEnabled", "false"],
  ["twoFactorEnabled", "false"],
  ["ddnsTtl", "60"],
  // 规则专属域名后缀，空 = 不开（见 server/ruleEntryDomain.ts）。
  ["ruleEntryDomainSuffix", ""],
  // 换隧道后旧入口临时桥接保留的小时数，0 为关闭（shared/ruleEntryBridge）。
  ["ruleSwitchBridgeHours", "1"],
  // 邀请返利（shared/referral.ts）：默认关；开了以后默认只返首单。
  ["referralEnabled", "false"],
  ["referralMode", "first"],
  ["referralForceInvite", "false"],
] as const;

export function getDatabaseTableDefs(): readonly TableDef[] {
  return tables;
}

type SchemaKind = "mysql" | "sqlite" | "postgresql";

const POSTGRESQL_EPOCH_NOW_SQL = "FLOOR(EXTRACT(EPOCH FROM NOW()))::INT";
const POSTGRESQL_EPOCH_NOW_DEFAULT = ` DEFAULT (${POSTGRESQL_EPOCH_NOW_SQL})`;

function defaultSql(kind: SchemaKind, value: ColumnDef["default"], columnType?: ColumnType) {
  if (value === undefined || value === null) return "";
  if (kind === "mysql" && (columnType === "text" || columnType === "longtext")) return "";
  if (value === "now") {
    if (kind === "mysql") return " DEFAULT (UNIX_TIMESTAMP())";
    // FLOOR：numeric 转 INT 是四舍五入，不加 FLOOR 时建行时刻会比应用自己算的 Math.floor(Date.now() / 1000)
    // 大 1 秒（半数情况），同一秒内「下单早于绑定」这类比较就会判反。SQLite unixepoch()、MySQL UNIX_TIMESTAMP() 都是取整。
    if (kind === "postgresql") return POSTGRESQL_EPOCH_NOW_DEFAULT;
    return " DEFAULT (unixepoch())";
  }
  if (typeof value === "boolean") {
    return kind === "postgresql" ? ` DEFAULT ${value ? "TRUE" : "FALSE"}` : ` DEFAULT ${value ? 1 : 0}`;
  }
  if (typeof value === "number") return ` DEFAULT ${value}`;
  return ` DEFAULT '${String(value).replace(/'/g, "''")}'`;
}

function columnSql(kind: SchemaKind, column: ColumnDef, forAlter = false) {
  const name = quoteIdentifierFor(kind, column.name);
  if (column.type === "id") {
    if (forAlter) return "";
    if (kind === "mysql") return `${name} BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY`;
    if (kind === "postgresql") return `${name} BIGSERIAL PRIMARY KEY`;
    return `${name} INTEGER PRIMARY KEY AUTOINCREMENT`;
  }
  const type = kind === "sqlite"
    ? (column.type === "varchar" || column.type === "text" || column.type === "longtext" ? "TEXT" : "INTEGER")
    : kind === "postgresql"
      ? ({
        text: "TEXT",
        longtext: "TEXT",
        varchar: `VARCHAR(${column.length || 191})`,
        int: "INTEGER",
        bigint: "BIGINT",
        bool: "BOOLEAN",
        epoch: "INTEGER",
      } as Record<ColumnType, string>)[column.type]
    : ({
      text: "TEXT",
      longtext: "LONGTEXT",
      varchar: `VARCHAR(${column.length || 191})`,
      int: "INT",
      bigint: "BIGINT",
      bool: "BOOLEAN",
      epoch: "INT",
    } as Record<ColumnType, string>)[column.type];
  return `${name} ${type}${column.notNull ? " NOT NULL" : ""}${defaultSql(kind, column.default, column.type)}`;
}

/*
 * 这两张计数表的 connections 从建号起一直累加、从不清零，INT 撑到 21 亿就溢出：之后这个
 * 用户（这条规则）的每次流量上报都报 out of range，整批上报事务一起回滚。新库直接建成
 * BIGINT；老库上的列在这里升一次。
 *
 * 只在查到当前还是 INT 这类窄整型时才改 —— MySQL 的 MODIFY 和 PG 的 ALTER TYPE 都会重写整表，
 * 不能每次启动都来一遍。这里只列真正会累加溢出的列，不做通用的「定义是 bigint 就升」，
 * 免得某张历史大表的类型漂移在某次升级时悄悄变成一次长时间锁表。
 */
const BIGINT_COLUMN_UPGRADES: ReadonlyArray<readonly [string, string]> = [
  ["user_traffic_counters", "connections"],
  ["forward_rule_traffic_counters", "connections"],
];
const NARROW_INTEGER_TYPES = new Set(["tinyint", "smallint", "mediumint", "int", "integer"]);

function bigintUpgradeTargets(rows: unknown) {
  const targets: Array<{ table: string; column: ColumnDef }> = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    const table = String((row as any)?.tableName ?? "");
    const columnName = String((row as any)?.columnName ?? "");
    if (!NARROW_INTEGER_TYPES.has(String((row as any)?.dataType ?? "").toLowerCase())) continue;
    if (!BIGINT_COLUMN_UPGRADES.some(([t, col]) => t === table && col === columnName)) continue;
    const column = tables.find((t) => t.name === table)?.columns.find((col) => col.name === columnName);
    if (column?.type === "bigint") targets.push({ table, column });
  }
  return targets;
}

async function upgradeMysqlBigintColumns(pool: Pool) {
  const [rows] = await pool.query<any[]>(
    "SELECT TABLE_NAME AS tableName, COLUMN_NAME AS columnName, DATA_TYPE AS dataType FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN (?) AND COLUMN_NAME IN (?)",
    [BIGINT_COLUMN_UPGRADES.map(([table]) => table), BIGINT_COLUMN_UPGRADES.map(([, column]) => column)],
  );
  for (const { table, column } of bigintUpgradeTargets(rows)) {
    // columnSql 带上原来的 NOT NULL DEFAULT 0，MODIFY 不会把约束弄丢。
    await pool.query(`ALTER TABLE ${quoteIdentifierFor("mysql", table)} MODIFY COLUMN ${columnSql("mysql", column, true)}`);
  }
}

async function upgradePostgresqlBigintColumns(pool: pg.Pool) {
  const result = await pool.query(
    'SELECT table_name AS "tableName", column_name AS "columnName", data_type AS "dataType" FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = ANY($1::text[]) AND column_name = ANY($2::text[])',
    [BIGINT_COLUMN_UPGRADES.map(([table]) => table), BIGINT_COLUMN_UPGRADES.map(([, column]) => column)],
  );
  for (const { table, column } of bigintUpgradeTargets(result?.rows)) {
    // PG 改类型时 NOT NULL 和 DEFAULT 原样保留。
    await pool.query(`ALTER TABLE ${quoteIdentifierFor("postgresql", table)} ALTER COLUMN ${quoteIdentifierFor("postgresql", column.name)} TYPE BIGINT`);
  }
}

/*
 * 老库里 epoch 列的默认值是没加 FLOOR 的 EXTRACT(EPOCH FROM NOW())::INT（见 defaultSql）。
 * 启动时把所有「默认当前时刻」的 epoch 列的默认值换掉；information_schema 里的默认值文本只在还是老写法时才改，重启不重复做。
 */
async function repairPostgresqlEpochDefaults(pool: pg.Pool) {
  const targets: Array<[string, string]> = [];
  for (const table of tables) for (const column of table.columns) if (column.type === "epoch" && column.default === "now") targets.push([table.name, column.name]);
  if (targets.length === 0) return;
  const result = await pool.query(
    'SELECT table_name AS "tableName", column_name AS "columnName", column_default AS "columnDefault" FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = ANY($1::text[]) AND column_name = ANY($2::text[])',
    [Array.from(new Set(targets.map(([table]) => table))), Array.from(new Set(targets.map(([, column]) => column)))],
  );
  const wanted = new Set(targets.map(([table, column]) => `${table}.${column}`));
  for (const row of result?.rows || []) {
    const current = String(row.columnDefault || "");
    if (!wanted.has(`${row.tableName}.${row.columnName}`) || !/EXTRACT\(EPOCH FROM/i.test(current) || /floor/i.test(current)) continue;
    await pool.query(`ALTER TABLE ${quoteIdentifierFor("postgresql", row.tableName)} ALTER COLUMN ${quoteIdentifierFor("postgresql", row.columnName)} SET DEFAULT ${POSTGRESQL_EPOCH_NOW_SQL}`).catch(() => undefined);
  }
}

/*
 * proxy_nodes 的 (sourceId, sourceKey) 唯一索引与去重回填。
 *
 * 外部订阅同步来的节点靠 (sourceId, sourceKey) 认身份。同步串行化之前，两次同步并发跑会把同一个
 * 上游节点插成两行；同步里虽然会把多出来的当成「上游去掉的」清掉，但只有下一次同步跑到才清，
 * 中间订阅里就是重的。库里有了唯一索引，这种行根本插不进去。
 *
 * 建索引前先去重：老库里已经有重复行时，SQLite 的 CREATE UNIQUE INDEX 直接报错，面板起不来。
 * 做法是先试着建（已经有了或库里没重复行就一步完成，不扫表）；建不成再去重、再建一次。
 * 去重留 id 最小的那一行，别的行上挂着的转发规则（forward_rules.proxyNodeId）、分享
 * （proxy_node_shares）、套餐绑定（subscription_plan_proxy_nodes）都改指到留下的那一行；分享和套餐绑定
 * 有自己的唯一键（nodeId+userId / planId+nodeId），留下的那一行已经有同样一条时就删掉重复的绑定，
 * 不丢用户已经拿到的东西。索引仍然建不成（比如 MySQL 上 text 列只能按前 191 个字符建唯一键，
 * 两个只在后面不同的键撞上）只记一条警告，照样启动 —— 同步里按 (sourceId, sourceKey) 的去重还在兜底。
 *
 * 手工加的节点 sourceKey 是 NULL：三种库的唯一索引都把 NULL 当成互不相等（MySQL 的 UNIQUE 允许多个
 * NULL；PostgreSQL 默认 NULLS DISTINCT；SQLite 同样），所以不受这条索引约束，也不参与去重。
 */
function indexName(prefix: string, table: string, cols: string[]) {
  return `${prefix}_${table}_${cols.join("_")}`.slice(0, 60);
}

const PROXY_NODE_SOURCE_UNIQUE_COLUMNS = ["sourceId", "sourceKey"];
export const PROXY_NODE_SOURCE_UNIQUE_INDEX = indexName("uniq", "proxy_nodes", PROXY_NODE_SOURCE_UNIQUE_COLUMNS);

/** 建表路径用的最小查询接口：占位符统一写 ?，PostgreSQL 的实现自己换成 $n。 */
type SchemaQuery = (sql: string, params?: unknown[]) => Promise<Array<Record<string, unknown>>>;

async function dedupeProxyNodeSourceRows(kind: DatabaseKind, query: SchemaQuery): Promise<number> {
  const q = (id: string) => quoteIdentifierFor(kind, id);
  const nodes = q("proxy_nodes");
  const groups = await query(
    `SELECT ${q("sourceId")} AS ${q("sourceId")}, ${q("sourceKey")} AS ${q("sourceKey")}, MIN(${q("id")}) AS ${q("keepId")} FROM ${nodes} WHERE ${q("sourceKey")} IS NOT NULL GROUP BY ${q("sourceId")}, ${q("sourceKey")} HAVING COUNT(*) > 1`,
  );
  let removed = 0;
  for (const group of groups) {
    const keepId = Number(group.keepId);
    const duplicateRows = await query(
      `SELECT ${q("id")} AS ${q("id")} FROM ${nodes} WHERE ${q("sourceId")} = ? AND ${q("sourceKey")} = ? AND ${q("id")} <> ?`,
      [group.sourceId, group.sourceKey, keepId],
    );
    const duplicateIds = duplicateRows.map((row) => Number(row.id)).filter((id) => Number.isInteger(id) && id > 0);
    if (duplicateIds.length === 0) continue;
    const marks = duplicateIds.map(() => "?").join(", ");
    // 转发规则上没有别的唯一键，直接改指向。
    await query(`UPDATE ${q("forward_rules")} SET ${q("proxyNodeId")} = ? WHERE ${q("proxyNodeId")} IN (${marks})`, [keepId, ...duplicateIds]);
    // 分享与套餐绑定：留下的那一行已经有同一个对象的绑定时，重复的那条删掉；否则改指向。
    for (const [table, partner] of [["proxy_node_shares", "userId"], ["subscription_plan_proxy_nodes", "planId"]] as const) {
      const bindings = await query(
        `SELECT ${q("id")} AS ${q("id")}, ${q("nodeId")} AS ${q("nodeId")}, ${q(partner)} AS ${q("partner")} FROM ${q(table)} WHERE ${q("nodeId")} IN (${marks}, ?)`,
        [...duplicateIds, keepId],
      );
      const taken = new Set(bindings.filter((row) => Number(row.nodeId) === keepId).map((row) => String(row.partner)));
      for (const row of bindings) {
        if (Number(row.nodeId) === keepId) continue;
        if (taken.has(String(row.partner))) {
          await query(`DELETE FROM ${q(table)} WHERE ${q("id")} = ?`, [row.id]);
        } else {
          taken.add(String(row.partner));
          await query(`UPDATE ${q(table)} SET ${q("nodeId")} = ? WHERE ${q("id")} = ?`, [keepId, row.id]);
        }
      }
    }
    await query(`DELETE FROM ${nodes} WHERE ${q("id")} IN (${marks})`, duplicateIds);
    removed += duplicateIds.length;
  }
  return removed;
}

function isUniqueViolation(kind: DatabaseKind, error: unknown): boolean {
  const code = String((error as { code?: unknown })?.code ?? "");
  const message = String((error as { message?: unknown })?.message ?? "");
  if (kind === "postgresql") return code === "23505";
  if (kind === "mysql") return code === "ER_DUP_ENTRY" || Number((error as { errno?: unknown })?.errno) === 1062;
  return code === "SQLITE_CONSTRAINT_UNIQUE" || /UNIQUE constraint failed/i.test(message);
}

/**
 * 三种库共用的流程：试建 → 撞到重复行就去重再建 → 还不行只警告。
 * createIndex 在索引已经存在时要静默成功（SQLite / PostgreSQL 用 IF NOT EXISTS，MySQL 先查 information_schema）。
 */
async function ensureProxyNodeSourceUniqueIndex(kind: DatabaseKind, createIndex: () => Promise<void>, transaction: (work: (query: SchemaQuery) => Promise<number>) => Promise<number>) {
  try {
    await createIndex();
    return;
  } catch (error) {
    if (!isUniqueViolation(kind, error)) {
      console.warn(`[schema] proxy_nodes 唯一索引 ${PROXY_NODE_SOURCE_UNIQUE_INDEX} 没建成（不影响启动）:`, error instanceof Error ? error.message : error);
      return;
    }
  }
  try {
    const removed = await transaction((query) => dedupeProxyNodeSourceRows(kind, query));
    if (removed > 0) console.info(`[schema] proxy_nodes 按 (sourceId, sourceKey) 去重：删掉 ${removed} 行重复节点，绑定已改指到保留的那一行`);
    await createIndex();
  } catch (error) {
    console.warn(`[schema] proxy_nodes 唯一索引 ${PROXY_NODE_SOURCE_UNIQUE_INDEX} 没建成（不影响启动，同步里按身份键去重兜底）:`, error instanceof Error ? error.message : error);
  }
}

async function ensureMysqlProxyNodeSourceUniqueIndex(pool: Pool) {
  const key = mysqlKey("proxy_nodes", "uniq", PROXY_NODE_SOURCE_UNIQUE_COLUMNS);
  await ensureProxyNodeSourceUniqueIndex("mysql", async () => {
    const [rows] = await pool.query<RowDataPacket[]>(
      "SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'proxy_nodes' AND INDEX_NAME = ? LIMIT 1",
      [PROXY_NODE_SOURCE_UNIQUE_INDEX],
    );
    if (Array.isArray(rows) && rows.length > 0) return;
    await pool.query(`ALTER TABLE ${quoteIdentifierFor("mysql", "proxy_nodes")} ADD UNIQUE INDEX ${key.name} (${key.expr})`);
  }, async (work) => {
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const result = await work(async (sqlText, params = []) => {
        const [rows] = await connection.query(sqlText, params);
        return Array.isArray(rows) ? rows as Array<Record<string, unknown>> : [];
      });
      await connection.commit();
      return result;
    } catch (error) {
      await connection.rollback().catch(() => undefined);
      throw error;
    } finally {
      connection.release();
    }
  });
}

async function ensurePostgresqlProxyNodeSourceUniqueIndex(pool: pg.Pool) {
  await ensureProxyNodeSourceUniqueIndex("postgresql", async () => {
    await pool.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS ${quoteIdentifierFor("postgresql", PROXY_NODE_SOURCE_UNIQUE_INDEX)} ON ${quoteIdentifierFor("postgresql", "proxy_nodes")} (${PROXY_NODE_SOURCE_UNIQUE_COLUMNS.map((col) => quoteIdentifierFor("postgresql", col)).join(", ")})`,
    );
  }, async (work) => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const result = await work(async (sqlText, params = []) => {
        let index = 0;
        const result = await client.query(sqlText.replace(/\?/g, () => `$${++index}`), params);
        return result.rows as Array<Record<string, unknown>>;
      });
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  });
}

async function ensureSqliteProxyNodeSourceUniqueIndex(sqlite: Database.Database) {
  await ensureProxyNodeSourceUniqueIndex("sqlite", async () => {
    sqlite.exec(
      `CREATE UNIQUE INDEX IF NOT EXISTS ${quoteIdentifierFor("sqlite", PROXY_NODE_SOURCE_UNIQUE_INDEX)} ON ${quoteIdentifierFor("sqlite", "proxy_nodes")} (${PROXY_NODE_SOURCE_UNIQUE_COLUMNS.map((col) => quoteIdentifierFor("sqlite", col)).join(", ")})`,
    );
  }, async (work) => {
    // 建表阶段还没有别的连接在用这条句柄，手动 BEGIN / COMMIT 就够（better-sqlite3 的 transaction() 不接 async）。
    sqlite.exec("BEGIN");
    try {
      const result = await work(async (sqlText, params = []) => {
        const statement = sqlite.prepare(sqlText);
        if (statement.reader) return statement.all(...params) as Array<Record<string, unknown>>;
        statement.run(...params);
        return [];
      });
      sqlite.exec("COMMIT");
      return result;
    } catch (error) {
      try { sqlite.exec("ROLLBACK"); } catch { /* 事务可能已经关了 */ }
      throw error;
    }
  });
}

/*
  2.3.557 整改：负载均衡「附加：检查出口到目标」默认关，现有的链路 / 转发组也一起关（用户选的「全部默认关」）。
  2.3.556 存进去的 scope 多半是表单默认带上的 "chain"，不是用户特意选的，所以只在升级这一次把存着的 scope 去掉、
  回到默认（只看出口组）；之后用户再打开的照旧保留。
*/
const BALANCE_SCOPE_RESET_MARKER = "balance-scope-default-tunnel-v1";

/** 去掉存着的 scope；没有 scope 或者不是 JSON 返回 null（不用改）。 */
export function balanceDetectWithoutScope(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.includes("scope")) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || !("scope" in parsed)) return null;
    const rest = { ...(parsed as Record<string, unknown>) };
    delete rest.scope;
    return JSON.stringify(rest);
  } catch {
    return null;
  }
}

async function resetBalanceScopeOnce(kind: DatabaseKind, query: SchemaQuery) {
  const q = (id: string) => quoteIdentifierFor(kind, id);
  const settings = q("system_settings");
  const marked = await query(`SELECT ${q("key")} AS ${q("key")} FROM ${settings} WHERE ${q("key")} = ?`, [BALANCE_SCOPE_RESET_MARKER]);
  if (marked.length > 0) return;
  for (const table of ["tunnels", "forward_groups"]) {
    const rows = await query(`SELECT ${q("id")} AS ${q("id")}, ${q("balanceDetect")} AS ${q("balanceDetect")} FROM ${q(table)} WHERE ${q("balanceDetect")} LIKE ?`, ["%scope%"]);
    for (const row of rows) {
      const next = balanceDetectWithoutScope(row.balanceDetect);
      if (next !== null) await query(`UPDATE ${q(table)} SET ${q("balanceDetect")} = ? WHERE ${q("id")} = ?`, [next, row.id]);
    }
  }
  await query(`INSERT INTO ${settings} (${q("key")}, ${q("value")}, ${q("updatedAt")}) VALUES (?, '1', ?)`, [BALANCE_SCOPE_RESET_MARKER, Math.floor(Date.now() / 1000)]);
}

function mysqlKey(table: string, prefix: string, cols: string[]) {
  const name = quoteIdentifierFor("mysql", `${prefix}_${table}_${cols.join("_")}`.slice(0, 60));
  const expr = cols.map((col) => {
    const def = tables.find((t) => t.name === table)?.columns.find((c) => c.name === col);
    const q = quoteIdentifierFor("mysql", col);
    return def?.type === "text" || def?.type === "longtext" ? `${q}(191)` : q;
  }).join(", ");
  return { name, expr };
}

async function ensureMysqlSchema(pool: Pool) {
  for (const table of tables) {
    const columns = table.columns.map((column) => columnSql("mysql", column)).filter(Boolean);
    const unique = (table.unique || []).map((cols) => {
      const key = mysqlKey(table.name, "uniq", cols);
      return `UNIQUE KEY ${key.name} (${key.expr})`;
    });
    const indexes = (table.indexes || []).map((cols) => {
      const key = mysqlKey(table.name, "idx", cols);
      return `KEY ${key.name} (${key.expr})`;
    });
    await pool.query(
      `CREATE TABLE IF NOT EXISTS ${quoteIdentifierFor("mysql", table.name)} (${[...columns, ...unique, ...indexes].join(", ")}) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    );
    for (const column of table.columns) {
      if (column.type === "id") continue;
      await pool.query(`ALTER TABLE ${quoteIdentifierFor("mysql", table.name)} ADD COLUMN ${columnSql("mysql", column, true)}`).catch(() => undefined);
      if (column.type === "longtext") {
        const definition = columnSql("mysql", column, true);
        await pool.query(`ALTER TABLE ${quoteIdentifierFor("mysql", table.name)} MODIFY COLUMN ${definition}${column.notNull ? "" : " NULL"}`);
      }
    }
    for (const cols of [...(table.indexes || []), ...(table.unique || [])]) {
      const uniquePrefix = (table.unique || []).some((u) => u.join("|") === cols.join("|")) ? "uniq" : "idx";
      const key = mysqlKey(table.name, uniquePrefix, cols);
      await pool.query(`ALTER TABLE ${quoteIdentifierFor("mysql", table.name)} ADD ${uniquePrefix === "uniq" ? "UNIQUE " : ""}INDEX ${key.name} (${key.expr})`).catch(() => undefined);
    }
  }
  await ensureMysqlProxyNodeSourceUniqueIndex(pool);
  await upgradeMysqlBigintColumns(pool);
  for (const [key, value] of seedSettings) {
    await pool.execute(
      "INSERT INTO system_settings (`key`, value, updatedAt) VALUES (?, ?, UNIX_TIMESTAMP()) ON DUPLICATE KEY UPDATE `key` = `key`",
      [key, value],
    );
  }
  await backfillMysqlLastAutoTrafficReset(pool);
  await backfillMysqlTunnelSecrets(pool);
  await resetBalanceScopeOnce("mysql", async (sqlText, params = []) => {
    const [rows] = await pool.query(sqlText, params);
    return Array.isArray(rows) ? rows as Array<Record<string, unknown>> : [];
  });
}

async function ensurePostgresqlSchema(pool: pg.Pool) {
  for (const table of tables) {
    const columns = table.columns.map((column) => columnSql("postgresql", column)).filter(Boolean);
    const unique = (table.unique || []).map((cols) => `UNIQUE (${cols.map((col) => quoteIdentifierFor("postgresql", col)).join(", ")})`);
    await pool.query(
      `CREATE TABLE IF NOT EXISTS ${quoteIdentifierFor("postgresql", table.name)} (${[...columns, ...unique].join(", ")})`,
    );
    for (const column of table.columns) {
      if (column.type === "id") continue;
      await pool.query(`ALTER TABLE ${quoteIdentifierFor("postgresql", table.name)} ADD COLUMN ${columnSql("postgresql", column, true)}`).catch(() => undefined);
    }
    for (const cols of table.indexes || []) {
      const name = quoteIdentifierFor("postgresql", indexName("idx", table.name, cols));
      await pool.query(`CREATE INDEX IF NOT EXISTS ${name} ON ${quoteIdentifierFor("postgresql", table.name)} (${cols.map((col) => quoteIdentifierFor("postgresql", col)).join(", ")})`).catch(() => undefined);
    }
    for (const cols of table.unique || []) {
      const name = quoteIdentifierFor("postgresql", indexName("uniq", table.name, cols));
      await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS ${name} ON ${quoteIdentifierFor("postgresql", table.name)} (${cols.map((col) => quoteIdentifierFor("postgresql", col)).join(", ")})`).catch(() => undefined);
    }
  }
  await ensurePostgresqlProxyNodeSourceUniqueIndex(pool);
  await upgradePostgresqlBigintColumns(pool);
  await repairPostgresqlEpochDefaults(pool);
  for (const [key, value] of seedSettings) {
    await pool.query(
      'INSERT INTO system_settings ("key", value, "updatedAt") VALUES ($1, $2, FLOOR(EXTRACT(EPOCH FROM NOW()))::INT) ON CONFLICT ("key") DO NOTHING',
      [key, value],
    );
  }
  await backfillPostgresqlLastAutoTrafficReset(pool);
  await backfillPostgresqlTunnelSecrets(pool);
  await resetBalanceScopeOnce("postgresql", async (sqlText, params = []) => {
    let index = 0;
    const result = await pool.query(sqlText.replace(/\?/g, () => `$${++index}`), params);
    return result.rows as Array<Record<string, unknown>>;
  });
}

async function ensureSqliteSchema(sqlite: Database.Database) {
  for (const table of tables) {
    const columns = table.columns.map((column) => columnSql("sqlite", column)).filter(Boolean);
    const unique = (table.unique || []).map((cols) => `UNIQUE (${cols.map((col) => quoteIdentifierFor("sqlite", col)).join(", ")})`);
    sqlite.exec(`CREATE TABLE IF NOT EXISTS ${quoteIdentifierFor("sqlite", table.name)} (${[...columns, ...unique].join(", ")})`);
    for (const column of table.columns) {
      if (column.type === "id") continue;
      try {
        sqlite.exec(`ALTER TABLE ${quoteIdentifierFor("sqlite", table.name)} ADD COLUMN ${columnSql("sqlite", column, true)}`);
      } catch {
        // Column already exists.
      }
    }
    for (const cols of [...(table.indexes || []), ...(table.unique || [])]) {
      const uniquePrefix = (table.unique || []).some((u) => u.join("|") === cols.join("|")) ? "UNIQUE " : "";
      const indexName = quoteIdentifierFor("sqlite", `${uniquePrefix ? "uniq" : "idx"}_${table.name}_${cols.join("_")}`.slice(0, 60));
      sqlite.exec(`CREATE ${uniquePrefix}INDEX IF NOT EXISTS ${indexName} ON ${quoteIdentifierFor("sqlite", table.name)} (${cols.map((col) => quoteIdentifierFor("sqlite", col)).join(", ")})`);
    }
  }
  await ensureSqliteProxyNodeSourceUniqueIndex(sqlite);
  for (const [key, value] of seedSettings) {
    sqlite.prepare(
      "INSERT OR IGNORE INTO system_settings (key, value, updatedAt) VALUES (?, ?, unixepoch())",
    ).run(key, value);
  }
  backfillSqliteLastAutoTrafficReset(sqlite);
  backfillSqliteTunnelSecrets(sqlite);
  await resetBalanceScopeOnce("sqlite", async (sqlText, params = []) => {
    const statement = sqlite.prepare(sqlText);
    if (statement.reader) return statement.all(...params) as Array<Record<string, unknown>>;
    statement.run(...params);
    return [];
  });
}

export async function ensureDatabaseSchema(target?: Pool | pg.Pool | Database.Database) {
  if (target && "prepare" in target) {
    await ensureSqliteSchema(target as Database.Database);
    return;
  }
  if (target && "getConnection" in target) {
    await ensureMysqlSchema(target as unknown as Pool);
    return;
  }
  if (target) {
    await ensurePostgresqlSchema(target as pg.Pool);
    return;
  }
  const kind = getDatabaseKind();
  if (kind === "sqlite") {
    const sqlite = getSqlite();
    if (!sqlite) throw new Error("SQLite database is not connected");
    await ensureSqliteSchema(sqlite);
    return;
  }
  if (kind === "postgresql") {
    const pool = getPostgresPool();
    if (!pool) throw new Error("PostgreSQL database is not connected");
    await ensurePostgresqlSchema(pool);
    return;
  }
  const pool = getPool();
  if (!pool) throw new Error("MySQL database is not connected");
  await ensureMysqlSchema(pool);
}
