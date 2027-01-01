// oxlint-disable effecttsgo/node-builtin-import -- a plain test that reads one CSS source file.
import * as NodeFS from "node:fs";
import { describe, expect, it } from "vite-plus/test";

import {
  getAllCustomThemes,
  getThemeColorVariable,
  getThemeDefinition,
  type ThemeColorRole,
} from "../../themePalette";
import { R3_GRAPHITE_THEME } from "./graphiteTheme";

const graphiteCss = NodeFS.readFileSync(new URL("./graphiteTheme.css", import.meta.url), "utf8");

describe("R3 Graphite theme", () => {
  it("is a dark custom theme mapped from the J3 opaque palette", () => {
    expect(getThemeDefinition("r3-graphite")).toEqual(R3_GRAPHITE_THEME);
    expect(R3_GRAPHITE_THEME).toMatchObject({
      id: "r3-graphite",
      label: "R3 Graphite",
      appearance: "dark",
      colors: {
        canvas: "#191919",
        sidebar: "#202121",
        surface: "#252425",
        input: "#313131",
        border: "#363636",
        text: "#efefef",
        accent: "#68a9ee",
      },
    });
    expect(getAllCustomThemes().map((theme) => theme.id)).toContain("r3-graphite");
  });

  it("declares every theme role in its CSS variable block", () => {
    for (const role of Object.keys(R3_GRAPHITE_THEME.colors) as Array<ThemeColorRole>) {
      const variable = getThemeColorVariable(role);
      expect(graphiteCss).toContain(`${variable}: ${R3_GRAPHITE_THEME.colors[role]};`);
    }
  });
});
