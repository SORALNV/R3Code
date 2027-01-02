import { expect, it } from "vite-plus/test";
import { isR3CodeSettingsThread } from "./settingsThread.ts";

it("never adds settings instructions based on a project's thread title", () => {
  const title = "R3Code Settings";
  expect(isR3CodeSettingsThread({ title })).toBe(false);
  expect(isR3CodeSettingsThread({ title, group: { id: "work" } })).toBe(false);
  expect(isR3CodeSettingsThread({ title: "Renamed", group: { id: "r3code-settings" } })).toBe(true);
});
