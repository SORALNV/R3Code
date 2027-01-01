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
    expect(glassCss).toContain("@media (prefers-reduced-transparency: no-preference)");
    expect(glassCss).toContain("background: transparent !important;");
    expect(glassCss).toContain("rgba(38, 35, 32, 0.72)");
    expect(glassCss).toContain("--color-chart-model:");
    expect(bridgeSource).toContain('document.documentElement.dataset.r3Shell = "macos"');
  });
});
