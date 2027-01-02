import { expect, it } from "vite-plus/test";
import { isR3CodeSettingsThread, withoutSettingsOnlyScratchGroup } from "./settingsThread";

const group = (projectKey: string, isScratch: boolean, projectId = projectKey) => ({
  projectKey,
  isScratch,
  memberProjectRefs: [{ environmentId: "env", projectId }],
});
const thread = (id: string, projectId: string, title: string, groupId?: string) => ({
  id,
  environmentId: "env",
  projectId,
  title,
  group: groupId === undefined ? null : { id: groupId },
});

it("identifies the dedicated settings thread only by its stable group ID", () => {
  expect(isR3CodeSettingsThread(thread("1", "scratch", "R3Code Settings"))).toBe(false);
  expect(isR3CodeSettingsThread(thread("2", "scratch", "Renamed", "r3code-settings"))).toBe(true);
  expect(isR3CodeSettingsThread(thread("3", "scratch", "Other"))).toBe(false);
});

it("hides No project when only the settings thread lives there", () => {
  const groups = [group("scratch", true), group("work", false)];
  const threads = [thread("settings", "scratch", "R3Code Settings", "r3code-settings")];
  expect(withoutSettingsOnlyScratchGroup(groups, threads).map((entry) => entry.projectKey)).toEqual(
    ["work"],
  );
});

it("keeps No project when it has another thread, hiding only the settings thread", () => {
  const groups = [group("scratch", true), group("work", false)];
  const threads = [
    thread("settings", "scratch", "R3Code Settings", "r3code-settings"),
    thread("other", "scratch", "R3Code Settings"),
  ];
  expect(withoutSettingsOnlyScratchGroup(groups, threads).map((entry) => entry.projectKey)).toEqual(
    ["scratch", "work"],
  );
});
