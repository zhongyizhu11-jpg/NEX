#!/usr/bin/env node
/*
  生成「蜂巢 / 石墨 / 绽放 / 云母」四个官方主题包（themes/official/<id>/），2.3.562 起。

  照 NectarLink（github.com/thtbee/nectarlink，作者 Bee）的四套主题做：颜色、圆角、字体、阴影来自它的
  设计令牌 docs/design/tokens.json（CC-BY-4.0，上游提交 e9b5b9ff），字体是它打包的 Figtree / Instrument Serif /
  Space Mono（SIL OFL 1.1，原样取自 google/fonts）。没有用它的代码，也没有用 NectarLink 的名字和 logo。

  四套共用一个外壳（NectarLink 的样子）：桌面上左边一条 80px 的竖向导航栏，顶栏上是这一页的大标题，
  内容放在一块圆角的「台面」上。结构在 client/src/components/DashboardLayout.tsx 的 renderRail，按 id 认
  （shared/uiThemePackage.ts 的 RAIL_LAYOUT_UI_THEME_IDS）；画法全在这里生成的 theme.css 里。

  用法：
    node scripts/build-nectar-themes.mjs          生成 / 覆盖
    node scripts/build-nectar-themes.mjs --check  只比对，和仓库里的不一样就以非 0 退出（测试里用）
*/
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fontDir = path.join(root, "themes", "nectar-src", "fonts");
const outRoot = path.join(root, "themes", "official");
const check = process.argv.includes("--check");

const UPSTREAM = "NectarLink（https://github.com/thtbee/nectarlink），设计令牌 docs/design/tokens.json 以 CC-BY-4.0 授权，上游提交 e9b5b9ff";
const CJK_SANS = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei UI", "Microsoft YaHei", "Noto Sans CJK SC", "Source Han Sans SC", sans-serif';
const CJK_SERIF = '"Songti SC", "STSong", "Noto Serif CJK SC", "Source Han Serif SC", serif';

/* ── 令牌（照抄 tokens.json 里用得上的那几项） ───────────────────────────────── */

const THEMES = [
  {
    id: "hive",
    name: "蜂巢",
    description: "照 NectarLink 的 Hive：炭黑底上的蜜色琥珀（深色），暖蜡色底（浅色）；页面后面一层会呼吸的六边形蜂巢网格，从左上角的 logo 那里亮起来。左边竖向导航栏、顶栏大标题。配色固定，不跟「默认配色」走。",
    fixedAccent: true,
    fonts: ["Figtree"],
    light: { primary: "#8A5100", onPrimary: "#FFFFFF", primaryContainer: "#FFDDB3", onPrimaryContainer: "#2C1600", secondaryContainer: "#F4E3CD", surface: "#FFF8F3", surfaceContainerLow: "#FCF2E9", surfaceContainer: "#F8ECE1", surfaceContainerHigh: "#F3E5D7", surfaceContainerHighest: "#EDDDCD", onSurface: "#1F1B16", onSurfaceVariant: "#5C4F43", outline: "#85766A", outlineVariant: "#DDCBBA", success: "#8A5100", warning: "#7A4A00", error: "#9E2B25", onError: "#FFFFFF" },
    dark: { primary: "#FFB95F", onPrimary: "#2C1600", primaryContainer: "#5A3A0E", onPrimaryContainer: "#FFDDB3", secondaryContainer: "#2F2A24", surface: "#121214", surfaceContainerLow: "#151517", surfaceContainer: "#1A1A1D", surfaceContainerHigh: "#212124", surfaceContainerHighest: "#29292D", onSurface: "#EDE6DD", onSurfaceVariant: "#ABA195", outline: "#8D8379", outlineVariant: "#34312D", success: "#FFB95F", warning: "#F5D58A", error: "#F0A39C", onError: "#3B0B07" },
    shape: { control: 10, card: 18, surface: 24, modal: 24, inner: 10 },
    preview: { light: { page: "#fff8f3", card: "#f8ece1", accent: "#8a5100" }, dark: { page: "#121214", card: "#1a1a1d", accent: "#ffb95f" } },
  },
  {
    id: "graphite",
    name: "石墨",
    description: "照 NectarLink 的 Graphite：档案纸米白（浅色）/ 黑曜石板（深色）的单色主题。墨黑控件带平移投影、发丝细线、淡淡的制图网格和纸纹，按钮和小标签是等宽大写，页面大标题用衬线体。左边竖向导航栏、顶栏大标题。配色固定。",
    fixedAccent: true,
    fonts: ["Figtree", "Instrument Serif", "Space Mono"],
    light: { primary: "#1A1918", onPrimary: "#F5F2EB", primaryContainer: "#E8E3D7", onPrimaryContainer: "#1A1918", secondaryContainer: "#E8E3D7", surface: "#F5F2EB", surfaceContainerLow: "#F1EDE4", surfaceContainer: "#F5F2EB", surfaceContainerHigh: "#EFEBE2", surfaceContainerHighest: "#E8E3D7", onSurface: "#1A1918", onSurfaceVariant: "#5E5A54", outline: "#4A4743", outlineVariant: "#D5CFC2", success: "#1A1918", warning: "#705516", error: "#9E2B25", onError: "#F5F2EB", buttonShadow: "3px 3px 0 #D5CFC2", grain: 0.22, grid: "rgba(74,71,67,0.06)" },
    dark: { primary: "#E8EAED", onPrimary: "#0D0D0E", primaryContainer: "#1A1A1D", onPrimaryContainer: "#E8EAED", secondaryContainer: "#1A1A1D", surface: "#0D0D0E", surfaceContainerLow: "#0B0B0C", surfaceContainer: "#0D0D0E", surfaceContainerHigh: "#141416", surfaceContainerHighest: "#1A1A1D", onSurface: "#E8EAED", onSurfaceVariant: "#9A9CA1", outline: "#7E8084", outlineVariant: "#26272A", success: "#E8EAED", warning: "#E2C47A", error: "#F0A39C", onError: "#0D0D0E", buttonShadow: "3px 3px 0 #26272A", grain: 0.12, grid: "rgba(200,208,216,0.035)" },
    shape: { control: 3, card: 4, surface: 4, modal: 6, inner: 3 },
    preview: { light: { page: "#f5f2eb", card: "#efebe2", accent: "#1a1918" }, dark: { page: "#0d0d0e", card: "#141416", accent: "#e8eaed" } },
  },
  {
    id: "bloom",
    name: "绽放",
    description: "照 NectarLink 的 Bloom（它的默认主题）：克制的 Material You，整套底色从一个种子色调出来 —— 这里的种子就是「默认配色」，没选时是蜜色。大圆角、填色卡片不描边、胶囊按钮，只在有意义的地方上色。左边竖向导航栏、顶栏大标题。",
    fixedAccent: false,
    fonts: ["Figtree"],
    light: { primary: "#8A5100", onPrimary: "#FFFFFF", primaryContainer: "#FFDDB8", onPrimaryContainer: "#2C1600", secondaryContainer: "#F3E0CB", surface: "#FFF8F3", surfaceContainerLow: "#FBF2EB", surfaceContainer: "#F5ECE4", surfaceContainerHigh: "#EFE6DE", surfaceContainerHighest: "#E9E1D9", onSurface: "#1F1B16", onSurfaceVariant: "#51453A", outline: "#837468", outlineVariant: "#D5C3B5", success: null, warning: "#7D5200", error: "#BA1A1A", onError: "#FFFFFF" },
    dark: { primary: "#FFB95F", onPrimary: "#4A2800", primaryContainer: "#693C00", onPrimaryContainer: "#FFDDB8", secondaryContainer: "#574330", surface: "#17130E", surfaceContainerLow: "#120E0A", surfaceContainer: "#241F1A", surfaceContainerHigh: "#2E2924", surfaceContainerHighest: "#39342E", onSurface: "#EBE1D9", onSurfaceVariant: "#D5C3B5", outline: "#9E8E81", outlineVariant: "#51453A", success: null, warning: "#F2C14E", error: "#FFB4AB", onError: "#690005" },
    shape: { control: 12, card: 20, surface: 28, modal: 28, inner: 12 },
    preview: { light: { page: "#fff8f3", card: "#f5ece4", accent: "#8a5100" }, dark: { page: "#17130e", card: "#241f1a", accent: "#ffb95f" } },
  },
  {
    id: "mica",
    name: "云母",
    description: "照 NectarLink 的 Fluent（Windows 11 / WinUI 3 的样子）：Mica 底上一条导航栏，页面是一整层带 8px 左上圆角和发丝描边的面板，卡片 8px 圆角、细描边、不投影，控件 4px 圆角，开关是 WinUI 的样式。强调色跟「默认配色」走（相当于系统强调色），没选时是 Windows 蓝。",
    fixedAccent: false,
    fonts: [],
    light: { primary: "#005FB8", onPrimary: "#FFFFFF", primaryContainer: "#E6EEF7", onPrimaryContainer: "#003D78", secondaryContainer: "#EAEAEA", surface: "#F3F3F3", surfaceContainerLow: "#F3F3F3", surfaceContainer: "#FBFBFB", surfaceContainerHigh: "#F9F9F9", surfaceContainerHighest: "#ECECEC", onSurface: "#1A1A1A", onSurfaceVariant: "#5D5D5D", outline: "#8A8A8A", outlineVariant: "#E5E5E5", success: "#0F7B0F", warning: "#945700", error: "#C42B1C", onError: "#FFFFFF" },
    dark: { primary: "#60CDFF", onPrimary: "#000000", primaryContainer: "#283844", onPrimaryContainer: "#CDEBFF", secondaryContainer: "#2D2D2D", surface: "#202020", surfaceContainerLow: "#202020", surfaceContainer: "#2B2B2B", surfaceContainerHigh: "#323232", surfaceContainerHighest: "#3A3A3A", onSurface: "#FFFFFF", onSurfaceVariant: "#C5C5C5", outline: "#9A9A9A", outlineVariant: "#333333", success: "#6CCB5F", warning: "#FCE100", error: "#FF99A4", onError: "#000000" },
    shape: { control: 4, card: 8, surface: 8, modal: 8, inner: 4 },
    preview: { light: { page: "#f3f3f3", card: "#fbfbfb", accent: "#005fb8" }, dark: { page: "#202020", card: "#2b2b2b", accent: "#60cdff" } },
  },
];

const FONT_FILES = {
  Figtree: { file: "Figtree.ttf", license: "OFL-Figtree.txt", weight: "300 900", style: "normal" },
  "Instrument Serif": { file: "InstrumentSerif-Regular.ttf", license: "OFL-InstrumentSerif.txt", weight: "400", style: "normal" },
  "Space Mono": { file: "SpaceMono-Regular.ttf", license: "OFL-SpaceMono.txt", weight: "400", style: "normal" },
};

/* ── 小工具 ─────────────────────────────────────────────────────────────── */

const mix = (color, percent, other = "transparent") => `color-mix(in srgb, ${color} ${percent}%, ${other})`;

function hexToRgb(hex) {
  const value = hex.replace("#", "");
  return [0, 2, 4].map((offset) => Number.parseInt(value.slice(offset, offset + 2), 16));
}

/** 蜂巢网格的一格（尖顶六边形，宽 = √3·r，高 = 2r，横向错半格铺满）：一张 SVG，线色写死（data: 里用不了变量） */
function combSvg(lineColor) {
  const r = 14;
  const w = Math.sqrt(3) * r;
  const h = 3 * r;
  const hex = (cx, cy) => {
    const points = [];
    for (let i = 0; i < 6; i += 1) {
      const angle = (Math.PI / 3) * i - Math.PI / 2;
      points.push(`${(cx + r * Math.cos(angle)).toFixed(2)},${(cy + r * Math.sin(angle)).toFixed(2)}`);
    }
    return `<polygon points='${points.join(" ")}'/>`;
  };
  const cells = [hex(w / 2, r), hex(0, r + h / 2), hex(w, r + h / 2), hex(w / 2, r + h), hex(0, r - h / 2), hex(w, r - h / 2)].join("");
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='${w.toFixed(2)}' height='${h.toFixed(2)}'><g fill='none' stroke='${lineColor}' stroke-width='1'>${cells}</g></svg>`;
  return { url: `url("data:image/svg+xml,${encodeURIComponent(svg).replace(/'/g, "%27")}")`, size: `${w.toFixed(2)}px ${h.toFixed(2)}px` };
}

/** 石墨的纸纹：一小块 feTurbulence 噪点 */
function grainSvg(alpha) {
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 0.45 0 0 0 0 0.43 0 0 0 0 0.40 0 0 0 ${alpha} 0'/></filter><rect width='160' height='160' filter='url(%23n)'/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg).replace(/'/g, "%27").replace(/%2523/g, "%23")}")`;
}

/* ── 变量 ───────────────────────────────────────────────────────────────── */

function tokenBlock(theme, mode) {
  const p = theme[mode];
  const dark = mode === "dark";
  const important = theme.fixedAccent ? " !important" : "";
  // 绽放：底色从强调色（「默认配色」，没选时是令牌里的蜜色）调出来；别的三套照令牌
  const primary = theme.id === "bloom" ? "var(--fx-primary-fill)" : p.primary;
  const tint = (percent, base) => (theme.id === "bloom" ? `color-mix(in oklab, ${primary} ${percent}%, ${base})` : base);
  const page = theme.id === "bloom" ? tint(dark ? 5 : 4, dark ? "#141210" : "#fffbf8") : p.surface;
  const card = theme.id === "bloom" ? tint(dark ? 9 : 9, dark ? "#1c1a17" : "#fdf8f4") : theme.id === "graphite" ? p.surface : p.surfaceContainer;
  const group = theme.id === "bloom" ? tint(dark ? 7 : 6, dark ? "#181613" : "#fefaf6") : p.surfaceContainerLow;
  const high = theme.id === "bloom" ? tint(dark ? 13 : 13, dark ? "#24211d" : "#faf3ee") : p.surfaceContainerHigh;
  const highest = theme.id === "bloom" ? tint(dark ? 17 : 17, dark ? "#2c2924" : "#f5eee8") : p.surfaceContainerHighest;
  const stage = theme.id === "graphite" ? p.surfaceContainerHigh : theme.id === "bloom" ? group : theme.id === "mica" ? (dark ? "#272727" : "#f9f9f9") : "transparent";
  const success = p.success ?? primary;
  const lines = [];
  const set = (name, value, imp = "") => lines.push(`  --${name}: ${value}${imp};`);
  set("fx-l0-page", page);
  set("fx-canvas", page);
  set("fx-l1-surface", card);
  set("fx-surface", card);
  set("fx-card-fill", card);
  set("fx-raised", high);
  set("fx-l2-group", group);
  set("fx-l3-control", theme.id === "graphite" ? p.surface : high);
  set("fx-l3-control-fill", highest);
  set("fx-sidebar", "transparent");
  set("fx-hover", mix(p.onSurface, dark ? 8 : 6));
  set("fx-pressed", mix(p.onSurface, dark ? 12 : 10));
  set("fx-stroke-weak", mix(p.outlineVariant, 70));
  set("fx-stroke-base", p.outlineVariant);
  set("fx-stroke", p.outlineVariant);
  set("fx-stroke-strong", p.outline);
  set("fx-control-stroke", p.outlineVariant);
  set("fx-card-stroke", theme.id === "bloom" ? "transparent" : theme.id === "hive" ? mix(p.outlineVariant, dark ? 90 : 80) : p.outlineVariant);
  set("fx-text", p.onSurface);
  set("fx-text-secondary", p.onSurfaceVariant);
  set("fx-text-muted", mix(p.onSurfaceVariant, 82, p.surface));
  set("fx-muted", mix(p.onSurfaceVariant, 82, p.surface));
  set("fx-text-inverse", p.surface);
  // 强调色：蜂巢、石墨固定（!important 压过「默认配色」写在 <html> 上的内联变量）；绽放、云母只给没选配色时的底
  if (theme.id !== "bloom") {
    set("fx-accent", p.primary, important);
    set("fx-accent-strong", p.primary, important);
    set("fx-accent-fill", p.primary, important);
    set("fx-primary-fill", p.primary, important);
    set("fx-primary-fill-hover", mix(p.primary, 86, p.onSurface), important);
    set("fx-on-accent", p.onPrimary, important);
    set("fx-primary-text", p.onPrimary, important);
    set("fx-accent-fill-foreground", p.onPrimary, important);
    set("fx-primary-gradient", `linear-gradient(0deg, ${p.primary}, ${p.primary})`, important);
    set("fx-primary-gradient-hover", `linear-gradient(0deg, ${mix(p.primary, 86, p.onSurface)}, ${mix(p.primary, 86, p.onSurface)})`, important);
    set("fx-accent-soft", mix(p.primary, dark ? 18 : 12), important);
    set("fx-primary-stroke", mix(p.primary, 60), important);
    set("fx-focus-ring", mix(p.primary, 45), important);
  } else {
    set("fx-accent", p.primary);
    set("fx-accent-strong", p.primary);
    set("fx-accent-fill", p.primary);
    set("fx-primary-fill", p.primary);
    set("fx-primary-fill-hover", mix(p.primary, 86, p.onSurface));
    set("fx-on-accent", p.onPrimary);
    set("fx-primary-text", p.onPrimary);
    set("fx-accent-fill-foreground", p.onPrimary);
    set("fx-primary-gradient", `linear-gradient(0deg, ${p.primary}, ${p.primary})`);
    set("fx-primary-gradient-hover", `linear-gradient(0deg, ${mix(p.primary, 86, p.onSurface)}, ${mix(p.primary, 86, p.onSurface)})`);
    set("fx-accent-soft", mix("var(--fx-primary-fill)", dark ? 18 : 12));
    set("fx-primary-stroke", mix("var(--fx-primary-fill)", 60));
  }
  set("fx-brand", primary);
  set("fx-brand-soft", theme.id === "bloom" ? mix(primary, dark ? 24 : 18) : p.primaryContainer);
  set("fx-primary-shadow", theme.id === "graphite" ? p.buttonShadow : theme.id === "hive" ? `0 0 0 0 ${mix(p.primary, 0)}` : "none", important);
  set("fx-primary-sheen", "none");
  // 状态：NectarLink 不用「红绿灯绿」—— 正常、完成用主题自己的颜色（云母例外：WinUI 有成功绿）
  set("fx-healthy", success);
  set("fx-healthy-text", success);
  set("fx-healthy-soft", mix(success, dark ? 18 : 12));
  set("fx-health-good", success);
  set("fx-network-active", success);
  set("fx-warn", p.warning);
  set("fx-warn-text", p.warning);
  set("fx-warn-soft", mix(p.warning, dark ? 18 : 12));
  set("fx-health-warning", p.warning);
  set("fx-down", p.error);
  set("fx-down-text", p.error);
  set("fx-down-fill", p.error);
  set("fx-down-soft", mix(p.error, dark ? 18 : 12));
  set("fx-health-critical", p.error);
  set("fx-network-down", p.error);
  // 阴影：绽放有一层很淡的 level1；别的平贴
  const level1 = theme.id === "bloom" ? (dark ? "0 1px 2px rgb(0 0 0 / 30%)" : "0 1px 2px rgb(0 0 0 / 6%)") : "none";
  set("fx-elevation-card", level1);
  set("fx-elevation-control", theme.id === "graphite" ? "none" : level1);
  set("fx-elevation-flat", "none");
  const popoverShadow = dark ? "0 16px 40px -12px rgb(0 0 0 / 60%), 0 0 0 1px " + p.outlineVariant : "0 16px 40px -12px rgb(0 0 0 / 18%), 0 0 0 1px " + p.outlineVariant;
  set("fx-elevation-popover", theme.id === "graphite" ? `4px 4px 0 ${p.outlineVariant}, 0 0 0 1px ${p.outline}` : popoverShadow);
  set("fx-elevation-modal", theme.id === "graphite" ? `0 30px 70px -30px rgb(0 0 0 / 35%), 0 0 0 1px ${p.outline}` : dark ? "0 32px 80px -24px rgb(0 0 0 / 70%), 0 0 0 1px " + p.outlineVariant : "0 24px 60px -20px rgb(0 0 0 / 18%), 0 1px 2px rgb(0 0 0 / 6%)");
  set("fx-glass", mix(page, 86));
  set("fx-glass-strong", mix(page, 94));
  set("fx-glass-blur", "saturate(140%) blur(12px)");
  set("fx-radius-control", `${theme.shape.control}px`);
  set("fx-radius-card", `${theme.shape.card}px`);
  set("fx-radius-surface", `${theme.shape.surface}px`);
  set("fx-radius-modal", `${theme.shape.modal}px`);
  set("fx-radius-inner", `${theme.shape.inner}px`);
  // 外壳
  set("fx-nl-stage", stage);
  set("fx-nl-rail-active-bg", theme.id === "graphite" ? p.primary : theme.id === "bloom" ? mix(primary, dark ? 30 : 20, highest) : theme.id === "mica" ? mix(p.onSurface, dark ? 9 : 6) : p.primaryContainer);
  set("fx-nl-rail-active-fg", theme.id === "graphite" ? p.onPrimary : theme.id === "hive" ? p.onPrimaryContainer : p.onSurface);
  set("fx-nl-brand-bg", theme.id === "mica" ? "transparent" : primary);
  // 图标方块（总览统计卡、各页的彩色小方块）：NectarLink「颜色只给有意义的地方」—— 除了云母，都换成主题色
  if (theme.id !== "mica") {
    for (const tone of ["sky", "violet", "teal", "orange", "pink", "green"]) set(`fx-tile-${tone}`, primary);
    set("fx-tile-text", theme.id === "bloom" ? "var(--fx-primary-text)" : p.onPrimary);
  }
  if (theme.id === "graphite") {
    set("fx-nl-grid", p.grid);
  }
  return lines.join("\n");
}

function fontFaces(theme) {
  return theme.fonts.map((family) => {
    const font = FONT_FILES[family];
    return `@font-face {\n  font-family: "NL ${family}";\n  font-style: ${font.style};\n  font-weight: ${font.weight};\n  font-display: swap;\n  src: url("${font.file}") format("truetype");\n}`;
  }).join("\n");
}

function fontStacks(theme) {
  if (theme.id === "mica") {
    return [
      `  --fx-font: "Segoe UI Variable Text", "Segoe UI Variable", "Segoe UI", system-ui, -apple-system, ${CJK_SANS};`,
      `  --fx-font-display: "Segoe UI Variable Display", "Segoe UI Variable", "Segoe UI", system-ui, ${CJK_SANS};`,
      `  --fx-font-mono: "Cascadia Mono", "Cascadia Code", Consolas, ui-monospace, monospace;`,
    ].join("\n");
  }
  const lines = [`  --fx-font: "NL Figtree", ${CJK_SANS};`];
  if (theme.id === "graphite") {
    lines.push(`  --fx-font-display: "NL Instrument Serif", ${CJK_SERIF};`);
    lines.push(`  --fx-font-label: "NL Space Mono", ui-monospace, ${CJK_SANS};`);
    lines.push(`  --fx-font-mono: "NL Space Mono", ui-monospace, monospace;`);
  } else {
    lines.push(`  --fx-font-display: "NL Figtree", ${CJK_SANS};`);
  }
  return lines.join("\n");
}

/* ── 外壳（四套共用） ─────────────────────────────────────────────────────── */

function shellCss(theme) {
  const t = `html[data-ui-theme="${theme.id}"]`;
  return `
/* ── 外壳：左边竖向导航栏 + 顶栏大标题 + 台面（只在桌面；手机上 renderRail 不渲染） ───────────────── */
${t} { --fx-nl-rail: 84px; font-family: var(--fx-font); }
${t} body { background: var(--fx-l0-page); }
${t} .fx-nl-rail {
  position: fixed; inset: 0 auto 0 0; z-index: calc(var(--fx-z-sticky, 20) + 1);
  display: flex; width: var(--fx-nl-rail); flex-direction: column; align-items: center; gap: 14px;
  padding: 14px 0 14px; overflow-y: auto; overflow-x: hidden; scrollbar-width: none;
  background: var(--fx-sidebar);
}
${t} .fx-nl-rail::-webkit-scrollbar { display: none; }
${t} .fx-nl-rail-brand {
  display: grid; width: 48px; height: 48px; flex: none; place-items: center; border: 0; cursor: pointer;
  border-radius: calc(var(--fx-radius-card) * 0.75); background: var(--fx-nl-brand-bg);
}
${t} .fx-nl-rail-brand img, ${t} .fx-nl-rail-brand > div, ${t} .fx-nl-rail-brand > span { width: 28px; height: 28px; }
${t} .fx-nl-rail-items { display: flex; width: 100%; flex: 1 1 auto; flex-direction: column; align-items: center; gap: 6px; padding-top: 10px; }
${t} .fx-nl-rail-foot { display: flex; flex-direction: column; align-items: center; gap: 10px; }
${t} .fx-nl-rail-item {
  display: flex; width: 76px; flex-direction: column; align-items: center; gap: 4px; padding: 2px 0 4px;
  border: 0; background: none; cursor: pointer; color: var(--fx-text-secondary);
  font: 500 12px/1.25 var(--fx-font);
}
${t} .fx-nl-rail-icon {
  position: relative; display: grid; width: 56px; height: 34px; place-items: center;
  border-radius: var(--fx-nl-pill-radius, 17px); transition: background-color 120ms ease, color 120ms ease;
}
${t} .fx-nl-rail-item:hover .fx-nl-rail-icon { background: var(--fx-hover); }
${t} .fx-nl-rail-item:focus-visible { outline: none; }
${t} .fx-nl-rail-item:focus-visible .fx-nl-rail-icon { box-shadow: 0 0 0 2px var(--fx-focus-ring, var(--fx-primary-stroke)); }
${t} .fx-nl-rail-item[data-active] { color: var(--fx-text); font-weight: 600; }
${t} .fx-nl-rail-item[data-active] .fx-nl-rail-icon { background: var(--fx-nl-rail-active-bg); color: var(--fx-nl-rail-active-fg); }
${t} .fx-nl-rail-label { max-width: 74px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
${t} .fx-nl-rail-badge {
  position: absolute; top: -3px; right: 4px; min-width: 17px; height: 17px; padding: 0 4px;
  border-radius: 9px; background: var(--fx-down-fill); color: var(--fx-on-error, #fff);
  font: 600 10px/17px var(--fx-font); text-align: center;
}
${t} .fx-nl-rail-upgrade { color: var(--fx-primary-fill); }
${t} .fx-nl-rail-account { display: grid; padding: 2px; border: 0; border-radius: 999px; background: none; cursor: pointer; }
${t} .fx-nl-rail-account:hover { box-shadow: 0 0 0 2px var(--fx-stroke-base); }

/* 顶栏：贴在页面底色上、不要毛玻璃和底线，左边让出导航栏，标题是这一页的名字 */
@media (min-width: 768px) {
  ${t} .workspace-appbar { --fx-header-height: 64px; padding-left: var(--fx-nl-rail); border-bottom: 0; background: var(--fx-l0-page); -webkit-backdrop-filter: none; backdrop-filter: none; }
  ${t} .workspace-appbar-inner { padding-inline: 24px 18px; gap: 8px; }
  ${t} .workspace-body { padding-left: var(--fx-nl-rail); }
  ${t} .workspace-inset {
    min-height: calc(100svh - 64px); background: var(--fx-nl-stage);
    border-top-left-radius: var(--fx-nl-stage-radius, 0px);
  }
}
${t} .fx-nl-appbar-title {
  margin: 0; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  color: var(--fx-text); font: 650 25px/1.2 var(--fx-font-display, var(--fx-font)); letter-spacing: -0.02em;
}
${t} .workspace-appbar-actions { margin-left: auto; }
/* 这一页自己有大标题时顶栏不再写一遍（不然「总览 / 总览」上下两行）；页面标题放大到 NectarLink 的 display 字号 */
${t} body:has(.workspace-main .workspace-header-title) .fx-nl-appbar-title { display: none; }
@media (min-width: 768px) {
  ${t} .workspace-main .workspace-header-title { font: 650 30px/1.15 var(--fx-font-display, var(--fx-font)); letter-spacing: -0.02em; }
}
${t} :is(.fx-ov-pearl, .fx-ov-stats) .fx-summary-cell { ${theme.id === "mica" ? "" : "--fx-ovp-tone-a: var(--fx-primary-fill) !important; --fx-ovp-tone-b: var(--fx-primary-fill) !important;"} }
`;
}

/* ── 各套的特色 ───────────────────────────────────────────────────────────── */

function hiveCss(theme) {
  const t = `html[data-ui-theme="hive"]`;
  const [lr, lg, lb] = hexToRgb(theme.light.primary);
  const [dr, dg, db] = hexToRgb(theme.dark.primary);
  // 线色：tokens.json comb.lineAlphaLight 0.11 / lineAlphaDark 0.27
  const light = combSvg(`rgba(${lr},${lg},${lb},0.11)`);
  const dark = combSvg(`rgba(${dr},${dg},${db},0.27)`);
  return `
/* ── 蜂巢：页面后面一层六边形网格，从左上角（logo 那里）亮起来，慢慢呼吸（6s）、一圈圈脉动（4.5s） ─────────
   NectarLink 是一个着色器画的；这里用一张 SVG 网格 + 两层径向遮罩，零脚本。卡片不透明，字从不压在动的线上。
   系统要求减少动态时网格不动。 */
${t} { --fx-nl-comb: ${light.url}; --fx-nl-comb-size: ${light.size}; --fx-nl-comb-glow: 0.75; --fx-nl-stage-radius: 0px; }
html.dark${t.slice(4)} { --fx-nl-comb: ${dark.url}; --fx-nl-comb-size: ${dark.size}; --fx-nl-comb-glow: 0.7; }
${t} body::before, ${t} body::after {
  content: ""; position: fixed; inset: 0; z-index: 0; pointer-events: none;
  background-image: var(--fx-nl-comb); background-size: var(--fx-nl-comb-size);
}
/* 底层：整张网格淡淡地铺着，往右下渐隐 */
${t} body::before {
  opacity: 0.55;
  -webkit-mask-image: radial-gradient(130% 110% at 0% 0%, #000 0%, rgb(0 0 0 / 55%) 45%, transparent 85%);
  mask-image: radial-gradient(130% 110% at 0% 0%, #000 0%, rgb(0 0 0 / 55%) 45%, transparent 85%);
  animation: fx-nl-comb-breath 6s ease-in-out infinite;
}
/* 上层：从 logo 那里亮起来的一团，一圈圈往外脉动（遮罩的大小来回变；主题包里不许注册全局的自定义属性） */
${t} body::after {
  opacity: var(--fx-nl-comb-glow);
  -webkit-mask-image: radial-gradient(circle at 0 0, #000 0, rgb(0 0 0 / 70%) 30%, transparent 70%);
  mask-image: radial-gradient(circle at 0 0, #000 0, rgb(0 0 0 / 70%) 30%, transparent 70%);
  -webkit-mask-repeat: no-repeat; mask-repeat: no-repeat;
  -webkit-mask-position: 0 0; mask-position: 0 0;
  -webkit-mask-size: 520px 520px; mask-size: 520px 520px;
  animation: fx-nl-comb-pulse 4.5s ease-in-out infinite;
}
@keyframes fx-nl-comb-breath { 0%, 100% { opacity: 0.45; } 50% { opacity: 0.7; } }
@keyframes fx-nl-comb-pulse { 0%, 100% { -webkit-mask-size: 420px 420px; mask-size: 420px 420px; } 50% { -webkit-mask-size: 760px 760px; mask-size: 760px 760px; } }
@media (prefers-reduced-motion: reduce) {
  ${t} body::before, ${t} body::after { animation: none; }
}
${t} #root, ${t} .workspace-appbar, ${t} .workspace-body { position: relative; z-index: 1; }
${t} .workspace-appbar { background: transparent !important; }
/* 主按钮：蜜色实心，鼠标移上去一圈柔光；描边和焦点环是低透明度的蜜色 */
${t} [data-slot="button"][data-variant="default"]:hover, ${t} .workspace-main [data-slot="button"]:not([data-variant]):hover {
  box-shadow: 0 0 0 4px ${mix("var(--fx-primary-fill)", 18)}, 0 6px 18px -6px ${mix("var(--fx-primary-fill)", 60)};
}
`;
}

function graphiteCss(theme) {
  const t = `html[data-ui-theme="graphite"]`;
  return `
/* ── 石墨：纸纹 + 制图网格 + 等宽大写标注 + 衬线大标题 + 墨色平移投影按钮 ─────────────────────────────── */
${t} { --fx-nl-grain: ${grainSvg(theme.light.grain)}; --fx-nl-stage-radius: 0px; --fx-nl-pill-radius: 3px; }
html.dark${t.slice(4)} { --fx-nl-grain: ${grainSvg(theme.dark.grain)}; }
${t} body {
  background-color: var(--fx-l0-page);
  background-image: var(--fx-nl-grain), linear-gradient(var(--fx-nl-grid) 1px, transparent 1px), linear-gradient(90deg, var(--fx-nl-grid) 1px, transparent 1px);
  background-size: 160px 160px, 24px 24px, 24px 24px;
}
${t} .workspace-appbar { background: transparent !important; }
${t} .workspace-inset { background: transparent !important; border-left: 1px solid var(--fx-stroke-base); }
/* 小标签：等宽大写、加宽字距（tokens.json graphite.label：upper / 0.12em / 10.5px） */
${t} .fx-nl-rail-label,
${t} .workspace-tabs .workspace-tab,
${t} .workspace-main .fx-list-section-header,
${t} .workspace-main [data-slot="badge"],
${t} .workspace-main [data-slot="table"] th,
${t} [data-slot="button"],
${t} .workspace-appbar-search-label {
  font-family: var(--fx-font-label); text-transform: uppercase; letter-spacing: 0.12em; font-weight: 400;
}
${t} .fx-nl-rail-item { font-size: 10.5px; }
${t} [data-slot="button"] { font-size: 11.5px; }
/* 大标题：Instrument Serif */
${t} .fx-nl-appbar-title, ${t} .workspace-main .workspace-header-title { font-family: var(--fx-font-display); font-weight: 400; letter-spacing: -0.01em; }
${t} .fx-nl-appbar-title { font-size: 32px; }
@media (min-width: 768px) {
  ${t} .workspace-main .workspace-header-title { font-size: 36px; font-weight: 400; }
}
/* 卡：1px 线、不填色、不投影；左上 / 右下一对裁切角 */
${t} .workspace-main [data-slot="card"], ${t} .fx-card-face {
  background: transparent; box-shadow: none; border: 1px solid var(--fx-stroke-base);
}
${t} .workspace-main [data-slot="card"] { position: relative; }
${t} .workspace-main [data-slot="card"]::after {
  content: ""; position: absolute; inset: -5px; pointer-events: none;
  background:
    linear-gradient(var(--fx-stroke-strong), var(--fx-stroke-strong)) 0 0 / 9px 1px no-repeat,
    linear-gradient(var(--fx-stroke-strong), var(--fx-stroke-strong)) 0 0 / 1px 9px no-repeat,
    linear-gradient(var(--fx-stroke-strong), var(--fx-stroke-strong)) 100% 100% / 9px 1px no-repeat,
    linear-gradient(var(--fx-stroke-strong), var(--fx-stroke-strong)) 100% 100% / 1px 9px no-repeat;
  opacity: 0.55;
}
/* 主按钮：墨色实心 + 平移投影（tokens.json buttonShadow），按下去投影收回 */
${t} [data-slot="button"][data-variant="default"], ${t} .workspace-main [data-slot="button"]:not([data-variant]) {
  box-shadow: var(--fx-primary-shadow) !important;
}
${t} [data-slot="button"][data-variant="default"]:active { box-shadow: none !important; transform: translate(3px, 3px); }
${t} .fx-nl-rail-brand { border-radius: 3px; }
`;
}

function bloomCss() {
  const t = `html[data-ui-theme="bloom"]`;
  return `
/* ── 绽放：Material You —— 填色卡片不描边、胶囊按钮、大圆角台面；导航栏选中项一枚色调胶囊 ─────────────── */
${t} { --fx-nl-stage-radius: 28px; --fx-nl-pill-radius: 17px; }
${t} .workspace-main [data-slot="card"], ${t} .fx-card-face { border-color: transparent; }
${t} [data-slot="button"] { border-radius: 999px; }
${t} .workspace-main [data-slot="input"], ${t} .workspace-main [data-slot="select-trigger"] { border-radius: 12px; }
${t} .workspace-tabs .workspace-tab[data-state="active"] { border-radius: 999px; }
`;
}

function micaCss() {
  const t = `html[data-ui-theme="mica"]`;
  return `
/* ── 云母：Mica 底 + 一整层页面（8px 左上圆角 + 发丝描边）+ WinUI 控件 ───────────────────────────────── */
${t} { --fx-nl-stage-radius: 8px; --fx-nl-pill-radius: 4px; }
/* Mica：桌面壁纸透过来的那层淡色，这里用强调色调一层很淡的渐变代替 */
${t} body {
  background:
    radial-gradient(120% 90% at 0% 0%, ${mix("var(--fx-primary-fill)", 9)} 0%, transparent 55%),
    radial-gradient(90% 80% at 100% 100%, ${mix("var(--fx-primary-fill)", 6)} 0%, transparent 60%),
    var(--fx-l0-page);
  background-attachment: fixed;
}
${t} .workspace-appbar { background: transparent !important; }
@media (min-width: 768px) {
  ${t} .workspace-inset { border-top: 1px solid var(--fx-stroke-base); border-left: 1px solid var(--fx-stroke-base); }
}
/* 导航栏选中项：淡淡一层底 + 左边一枚 3×16 的强调色胶囊 */
${t} .fx-nl-rail-item[data-active] { position: relative; }
${t} .fx-nl-rail-item[data-active]::before {
  content: ""; position: absolute; left: 2px; top: 11px; width: 3px; height: 16px; border-radius: 2px; background: var(--fx-primary-fill);
}
${t} .fx-nl-rail-item[data-active] .fx-nl-rail-icon { color: var(--fx-primary-fill); }
/* 卡片 8px、1px 描边、不投影；控件 4px */
${t} .workspace-main [data-slot="card"], ${t} .fx-card-face { box-shadow: none; border: 1px solid var(--fx-stroke-base); }
/* WinUI 开关：40×20，未开是一圈描边 + 12px 的点，鼠标移上去点变大 */
${t} [data-slot="switch"] { width: 40px; height: 20px; border: 1px solid var(--fx-stroke-strong); }
${t} [data-slot="switch"][data-state="checked"] { border-color: transparent; }
${t} [data-slot="switch"] [data-slot="switch-thumb"] { width: 12px; height: 12px; margin: 0 3px; transition: width 120ms, height 120ms, transform 120ms; }
${t} [data-slot="switch"][data-state="unchecked"] [data-slot="switch-thumb"] { background: var(--fx-text-secondary); }
${t} [data-slot="switch"]:hover [data-slot="switch-thumb"] { width: 14px; height: 14px; }
${t} [data-slot="switch"][data-state="checked"] [data-slot="switch-thumb"] { transform: translateX(19px); }
`;
}

const EXTRAS = { hive: hiveCss, graphite: graphiteCss, bloom: bloomCss, mica: micaCss };

/* ── 组装 ───────────────────────────────────────────────────────────────── */

function themeCss(theme) {
  const t = `html[data-ui-theme="${theme.id}"]`;
  return `/*
  ── 界面主题「${theme.name}」（设置 › 个性化 › 主题管理 › 官方主题库）──

  由 scripts/build-nectar-themes.mjs 生成，别手改：改那个脚本再跑一遍。

  照 ${UPSTREAM}。
  颜色、圆角、字体、阴影取自它的设计令牌；字体 Figtree / Instrument Serif / Space Mono 为 SIL OFL 1.1
  （许可证在包里的 OFL-*.txt）。没有使用 NectarLink 的代码、名字和 logo。

  ${theme.description}
*/
${fontFaces(theme)}

${t} {
${fontStacks(theme)}
${tokenBlock(theme, "light")}
}
html.dark${t.slice(4)} {
${tokenBlock(theme, "dark")}
}
/* 圆角：精简外壳在 body 上另写了一套（compact.css 的 html:root body），这里同样写在 body 上才压得过；--radius 是 shadcn 组件用的 */
${t}, ${t} body {
  --fx-radius-control: ${theme.shape.control}px;
  --fx-radius-card: ${theme.shape.card}px;
  --fx-radius-surface: ${theme.shape.surface}px;
  --fx-radius-modal: ${theme.shape.modal}px;
  --radius: ${theme.shape.card}px;
}
${shellCss(theme)}${EXTRAS[theme.id](theme)}`;
}

function themeManifest(theme) {
  return `${JSON.stringify({
    apiVersion: 1,
    id: theme.id,
    name: theme.name,
    version: "1.0.0",
    description: theme.description,
    author: "NEX",
    homepage: "https://github.com/zhongyizhu11-jpg/NEX",
    stylesheet: "theme.css",
    preview: theme.preview,
  }, null, 2)}\n`;
}

const NOTICE = `本主题照 ${UPSTREAM} 制作。

  · 颜色、圆角、字体、阴影等设计令牌：NectarLink, by Bee (https://github.com/thtbee/nectarlink),
    licensed under CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). 已改编：映射到 NEX 的界面变量，
    并按 NEX 的页面结构重新画了外壳。
  · 字体：见同目录 OFL-*.txt（SIL Open Font License 1.1）。
  · 「NectarLink」名字和 logo 不在上面的许可里，本主题没有使用。
`;

let mismatches = 0;
function emit(file, content) {
  const existing = fs.existsSync(file) ? fs.readFileSync(file) : null;
  const next = Buffer.isBuffer(content) ? content : Buffer.from(content);
  if (existing && existing.equals(next)) return;
  if (check) {
    mismatches += 1;
    console.error(`[nectar-themes] 过期：${path.relative(root, file)}`);
    return;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, next);
}

for (const theme of THEMES) {
  const dir = path.join(outRoot, theme.id);
  emit(path.join(dir, "theme.json"), themeManifest(theme));
  emit(path.join(dir, "theme.css"), themeCss(theme));
  emit(path.join(dir, "NOTICE.txt"), NOTICE);
  for (const family of theme.fonts) {
    const font = FONT_FILES[family];
    emit(path.join(dir, font.file), fs.readFileSync(path.join(fontDir, font.file)));
    emit(path.join(dir, font.license), fs.readFileSync(path.join(fontDir, font.license)));
  }
}

if (check && mismatches > 0) {
  console.error(`[nectar-themes] ${mismatches} 个文件和脚本生成的不一样：node scripts/build-nectar-themes.mjs`);
  process.exit(1);
}
if (!check) console.log(`[nectar-themes] 生成了 ${THEMES.map((theme) => theme.id).join(" / ")}`);
