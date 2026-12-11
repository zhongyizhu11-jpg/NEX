import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { readRulesPageSource } from "../testing/rulesPageSource";

/**
 * 精简布局的「条状」（用户 2026-10-21 照着老版本表格样稿定的）：
 * 桌面上规则 / 主机 / 链路三个列表页就是一张表 —— 记住的卡片视图不动、回标准布局还是卡片；
 * 视图切换按钮里卡片那几档不出现。手机上没有表，页面根带 data-fx-compact-page，compact.css 把卡片栅格画成两行的列表行。
 * 守在源码上。
 */
// 规则页在渐进拆分（RulesContent 的片段搬进 features/rules/use*.ts(x)），读 Rules.tsx 要连 hook 一起读
const read = (name: string) => name === "Rules.tsx" ? readRulesPageSource() : fs.readFileSync(path.resolve(import.meta.dirname, name), "utf8");

test("转发页：精简 + 桌面强制表格（3D 图除外），视图按钮只剩表和 3D 图", () => {
  const source = read("Rules.tsx");
  assert.match(source, /const effectiveViewMode: RuleViewMode = isMobile \? "card" : hive \? hiveViewMode : compactLayout && viewMode !== "globe" \? "table" : viewMode;/);
  assert.match(source, /\.\.\.\(compactLayout \|\| hive \? \[\] : \[\s*\{ value: "compact" as const, label: "精简卡片"/);
  assert.match(source, /readStoredViewMode<RuleViewMode>\(HIVE_RULE_VIEW_MODE_STORAGE_KEY, \["table", "globe"\], "table"\)/);
  assert.match(source, /setViewMode: hive \? setHiveViewMode : setViewMode/);
  assert.match(source, /data-fx-std-page=\{compactLayout && !hive \? undefined : ""\} data-fx-compact-page=\{compactLayout && !hive \? "" : undefined\}/);
});

test("转发页手机行：地址行右端固定是延迟，没测过写「未测试」（标准卡片照旧留空）", () => {
  const source = read("Rules.tsx");
  assert.match(source, /if \(!tag && compactLayout\) \{\s*tag = <span className="fx-rule-tag" data-tone="off"[^>]*>未测试<\/span>;/);
});

test("主机页：精简 + 桌面把两档卡片都换成表，地图照旧；视图按钮只剩表和地图", () => {
  const source = read("Hosts.tsx");
  assert.match(source, /compactLayout && !isBelowMd && \(preferredViewMode === "card" \|\| preferredViewMode === "compact-card"\)\s*\? "table"/);
  assert.match(source, /\.\.\.\(compactLayout \? \[\] : \[\s*\{ value: "compact-card" as const, label: "精简卡片"/);
  assert.match(source, /data-fx-std-page=\{compactLayout \? undefined : ""\} data-fx-compact-page=\{compactLayout \? "" : undefined\}/);
});

test("主机页精简的表：七列、不冻结、1000 最小宽；行走 dense", () => {
  const source = read("Hosts.tsx");
  // 列、列宽现在按「列设置」（按账号存）出；默认的最小宽度照旧：精简 1130 列宽按 1000 / 1130 缩到 1000，标准 1340
  assert.match(source, /cn\("host-management-table w-full table-fixed", compactLayout && "fx-hosts-table-dense", hostTableFit && "host-table-fit"\)/);
  assert.match(source, /style=\{\{ minWidth: hostTableMinWidth \}\}/);
  assert.match(source, /HOST_TABLE_MIN_WIDTH_RATIO = \{ standard: 1, compact: 1000 \/ 1130 \}/);
  assert.match(source, /dense=\{compactLayout\}/);
  assert.match(source, /system: \{ content: "系统 · Agent", className: "whitespace-nowrap" \}/);
});

test("主机列表在 iPad 宽度不横滚：收窄那套列、触屏操作列 152、冻结列不透明", () => {
  const source = read("Hosts.tsx");
  assert.match(source, /const hostTableFit = useMediaQuery\("\(max-width: 1679px\)"\) && !compactLayout;/);
  assert.match(source, /compactLayout \? HOST_TABLE_COLUMNS_COMPACT : hostTableFit \? HOST_TABLE_COLUMNS_STANDARD_FIT : HOST_TABLE_COLUMNS_STANDARD/);
  assert.match(source, /key === "actions" && coarsePointer && !compactLayout \? 152/);
  const css = fs.readFileSync(path.resolve(import.meta.dirname, "../index.css"), "utf8");
  assert.match(css, /\.host-management-table\.host-table-fit \{[^}]*--host-name-w: 248px;/);
  assert.match(css, /@media \(pointer: coarse\) \{\s*\.host-management-table \{\s*--host-actions-w: 152px;/);
  assert.match(css, /\.host-table-frozen-cell \{[^}]*var\(--fx-frozen-base\)/, "冻结列底下垫实色，半透明主题也不透字");
});

test("规则表精简：入口地址写全不截（不再只写端口），列宽让给入口；24H 为零不画", () => {
  const source = read("Rules.tsx");
  assert.doesNotMatch(source, /portOnly/, "用户定的：规则信息要全，不只写端口");
  assert.match(source, /key: "entry", width: compactLayout \? 200 : 150/);
  assert.match(source, /\{hasDaily \? <div className="fx-table-daily">/);
  const css = fs.readFileSync(path.resolve(import.meta.dirname, "../styles/compact.css"), "utf8");
  assert.match(css, /\.fx-table-addr:not\(\[data-fx-std-page\] \*\) \{[^}]*white-space: normal;[^}]*overflow-wrap: anywhere;/, "药丸放不下就换行，不截");
});

test("链路页：精简 + 桌面隧道和转发链 / 组的卡片都换成表；视图按钮里没有卡片那档", () => {
  const source = read("Tunnels.tsx");
  assert.match(source, /const forceTable = !isHive && compactLayout && !isMobile;/);
  assert.match(source, /const viewMode: TunnelViewMode = isHive \? hiveTunnelViewMode : forceTable && preferredViewMode === "card" \? "table" : preferredViewMode;/);
  assert.match(source, /const chainViewMode: TunnelViewMode = isHive \? hiveChainViewMode : forceTable && preferredChainViewMode === "card" \? "table" : preferredChainViewMode;/);
  assert.match(source, /\.\.\.\(forceTable \? \[\] : \[\{ value: "card" as const, label: "卡片视图"/);
  assert.match(source, /data-fx-std-page=\{compactLayout \? undefined : ""\} data-fx-compact-page=\{compactLayout \? "" : undefined\}/);
});

test("compact.css 的条状只挂在 data-fx-compact-page 下：不碰监控页等别处的主机卡 / 卡片栅格", () => {
  const css = fs.readFileSync(path.resolve(import.meta.dirname, "../styles/compact.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  for (const hook of [".fx-rule-card", ".fx-host-card", ".standard-card-grid", ".fx-table-addr", ".fx-rules-table"]) {
    for (const line of css.split("\n").filter((row) => row.includes(hook) && row.includes("{"))) {
      assert.match(line, /html:root \[data-fx-compact-page\]/, `「${line.trim().slice(0, 80)}」没有挂在 data-fx-compact-page 下`);
    }
  }
});

test("剩下的几条：主机行不写几条转发、链路行照转发行排成两行、总览空流量图压成一行", () => {
  const css = fs.readFileSync(path.resolve(import.meta.dirname, "../styles/compact.css"), "utf8");
  assert.match(css, /\.fx-host-card:not\(\[data-fx-std-page\] \*\) \{ display: grid; grid-template-columns: minmax\(0, 1fr\) auto auto; grid-template-areas: "name name actions" "sub foot foot";/, "主机名跨两列，不被第二行的速率和转发数挤窄");
  assert.match(css, /\.fx-host-card \.fx-host-foot-links:not\(\[data-fx-std-page\] \*\) \{ display: none; \}/, "主机行不写几条转发");
  assert.match(css, /\.fx-tunnel-card \.fx-rule-card-body:not\(\[data-fx-std-page\] \*\) \{ display: grid; grid-template-columns: auto minmax\(0, 1fr\) auto auto auto; grid-template-areas: "name sub traffic actions actions" "route route route route tag";/, "链路行和转发行同一个两行网格：第二行整行给路线，右端只留延迟标签");
  assert.match(css, /\.fx-tunnel-route \[data-fx-path-edge\]:not\(\[data-fx-std-page\] \*\) \{ flex: 0 0 24px;/, "精简链路行的连线固定一小段，不铺满");
  assert.match(css, /\.standard-card-grid-compact:not\(\[data-fx-std-page\] \*\) \{ grid-template-columns: minmax\(0, 1fr\); gap: 6px;/, "转发、主机、链路列表每行一张小卡，之间留缝");
  assert.match(css, /\.standard-card-grid-compact > \*:not\(\[data-fx-std-page\] \*\) \{ border: 1px solid var\(--fx-stroke-weak\); border-radius: var\(--fx-radius-card\);/);
  assert.match(read("Tunnels.tsx"), /className="fx-rule-tag fx-tunnel-latency-tag"/);
  assert.match(read("Tunnels.tsx"), /className="fx-tunnel-bytes fx-rule-num"/);
  assert.match(css, /\[data-fx-chart="traffic"\]\[data-fx-empty\]:not\(\[data-fx-std-page\] \*\) \{ height: 40px; \}/);
  assert.match(read("Tunnels.tsx"), /<div className="fx-tunnel-meta">/);
  assert.match(fs.readFileSync(path.resolve(import.meta.dirname, "../features/dashboard/TrafficSurface.tsx"), "utf8"), /data-fx-empty=\{!chartLoading && chartData\.length === 0 \? "" : undefined\}/);
  assert.match(read("Home.tsx"), /data-fx-compact-page=\{compactLayout \? "" : undefined\}/);
});
