// oxlint-disable effecttsgo/node-builtin-import -- a plain test that reads one CSS source file.
import * as NodeFS from "node:fs";
import { describe, expect, it } from "vite-plus/test";

import {
  getAllCustomThemes,
  getThemeColorVariable,
  getThemeDefinition,
  type ThemeColorRole,
} from "../../themePalette";
import { R3_GLASS_THEME } from "./glassTheme";

const glassCss = NodeFS.readFileSync(new URL("./glassTheme.css", import.meta.url), "utf8");
const indexCss = NodeFS.readFileSync(new URL("../../index.css", import.meta.url), "utf8");
const bridgeSource = NodeFS.readFileSync(
  new URL("../../../r3code/bridge.js.in", import.meta.url),
  "utf8",
);

describe("R3 Glass theme", () => {
  it("is a dark custom theme mapped from the J3 Glass palette", () => {
    expect(getThemeDefinition("r3-glass")).toEqual(R3_GLASS_THEME);
    expect(R3_GLASS_THEME).toMatchObject({
      id: "r3-glass",
      label: "R3 Glass",
      appearance: "dark",
      colors: {
        canvas: "#33312e",
        sidebar: "#181716",
        surface: "#3e3b37",
        input: "#47443f",
        border: "#4e4b46",
        text: "#f1efec",
        accent: "#68a9ee",
      },
    });
    expect(getAllCustomThemes().map((theme) => theme.id)).toContain("r3-glass");
  });

  it("declares every theme role in its CSS variable block", () => {
    for (const role of Object.keys(R3_GLASS_THEME.colors) as Array<ThemeColorRole>) {
      const variable = getThemeColorVariable(role);
      expect(glassCss).toContain(`${variable}: ${R3_GLASS_THEME.colors[role]};`);
    }
  });

  it("keeps glass surfaces shell-scoped and falls back to opaque colors", () => {
    expect(glassCss).toContain('html[data-theme-id="r3-glass"][data-r3-shell="macos"]');
    expect(glassCss).toContain("@media not (prefers-reduced-transparency: reduce)");
    expect(glassCss).toContain(":not([data-r3-reduced-effects])");
    expect(glassCss).toContain("background: transparent !important;");
    expect(glassCss).toContain("rgba(32, 30, 27, 0.55)");
    expect(glassCss).toContain("--color-chart-model:");
    expect(bridgeSource).toContain('document.documentElement.dataset.r3Shell = "macos"');
  });

  it("keeps chart tokens outside the inline theme so utilities follow R3 overrides", () => {
    const inlineStart = indexCss.indexOf("@theme inline");
    const chartBlock = indexCss.indexOf("/* Chart tokens stay outside the inline theme");
    expect(inlineStart).toBeGreaterThan(-1);
    expect(chartBlock).toBeGreaterThan(-1);
    expect(chartBlock).toBeLessThan(inlineStart);
    expect(indexCss.slice(inlineStart)).not.toContain("--color-chart-model:");
    expect(indexCss.slice(chartBlock, inlineStart)).toMatch(/@theme\s*\{[^}]*--color-chart-model:/);
  });

  it("frosts its glass surfaces with a lighter blur that keeps the same tint", () => {
    expect(glassCss).toContain("--glass-blur: 20px;");
    expect(glassCss).toContain("--glass-saturation: 1.9;");
    expect(glassCss).toContain("--glass-opacity: 86%;");
    expect(glassCss).toContain("blur(16px) saturate(1.8) brightness(1.05)");
    expect(glassCss).toContain("--chat-composer-highlight: rgb(255 255 255 / 8%)");
    expect(glassCss).toContain("box-shadow: inset 0 1px 0 rgb(255 255 255 / 8%)");
  });
});
