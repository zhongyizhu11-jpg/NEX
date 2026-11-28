import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { isRailLayoutUiTheme, OFFICIAL_UI_THEME_IDS, RAIL_LAYOUT_UI_THEME_IDS } from "../shared/uiThemePackage";

const root = path.resolve(import.meta.dirname, "..");
const css = (id: string) => fs.readFileSync(path.join(root, "themes", "official", id, "theme.css"), "utf8");

test("NectarLink 那四套主题包是脚本生成的最新版（改了令牌没重新生成会在这里失败）", () => {
  const result = spawnSync(process.execPath, [path.join(root, "scripts", "build-nectar-themes.mjs"), "--check"], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
});

test("竖向导航栏外壳只给那四套，它们都在官方主题库里、都带署名和字体许可", () => {
  assert.deepEqual([...RAIL_LAYOUT_UI_THEME_IDS], ["hive", "graphite", "bloom", "mica"]);
  for (const id of RAIL_LAYOUT_UI_THEME_IDS) {
    assert.ok((OFFICIAL_UI_THEME_IDS as readonly string[]).includes(id), id);
    assert.equal(isRailLayoutUiTheme(id), true);
    const style = css(id);
    assert.match(style, new RegExp(`html\\[data-ui-theme="${id}"\\] \\.fx-nl-rail \\{`), `${id} 要画导航栏`);
    assert.match(style, /CC-BY-4\.0/, `${id} 要写明令牌来源`);
    const dir = path.join(root, "themes", "official", id);
    assert.ok(fs.existsSync(path.join(dir, "NOTICE.txt")));
    for (const font of fs.readdirSync(dir).filter((name) => name.endsWith(".ttf"))) {
      const family = font.replace(/-Regular\.ttf$|\.ttf$/, "");
      assert.ok(fs.existsSync(path.join(dir, `OFL-${family}.txt`)), `${id}/${font} 要带 OFL 许可证`);
    }
  }
  for (const id of ["classic", "pearl", "liquid-glass", "deepspace", "gilt", "", null]) assert.equal(isRailLayoutUiTheme(id), false, String(id));
});

test("蜂巢、石墨配色固定（压过「默认配色」）；绽放、云母跟着「默认配色」走；蜂巢网格在减少动态时不动", () => {
  for (const id of ["hive", "graphite"]) assert.match(css(id), /--fx-primary-fill: #[0-9A-F]{6} !important;/, id);
  for (const id of ["bloom", "mica"]) assert.doesNotMatch(css(id), /--fx-primary-fill: [^;]*!important/, id);
  assert.match(css("bloom"), /color-mix\(in oklab, var\(--fx-primary-fill\)/, "绽放的底色从强调色调出来");
  assert.match(css("hive"), /prefers-reduced-motion: reduce\)[^}]*\{[^}]*animation: none/);
});
