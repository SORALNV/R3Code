import { describe, expect, it } from "vite-plus/test";

import {
  awaitsResponse,
  groupInboxSections,
  MACHINE_CLOUD_COLORS,
  machineColors,
  type SectionInbox,
} from "./inboxDisplay.logic";

describe("machineColors", () => {
  it("gives each machine a different color regardless of the order received", () => {
    const colors = machineColors(["b", "a"], {});
    expect(colors.get("a")).not.toBe(colors.get("b"));
    expect(machineColors(["a", "b"], {}).get("a")).toBe(colors.get("a"));
  });

  it("keeps the chosen color and does not give it to another machine", () => {
    const chosenColor = MACHINE_CLOUD_COLORS[0].value;
    const colors = machineColors(["a", "b"], { b: chosenColor });
    expect(colors.get("b")).toBe(chosenColor);
    expect(colors.get("a")).not.toBe(chosenColor);
  });
});

describe("awaitsResponse", () => {
  const calm = { hasPendingApprovals: false, hasPendingUserInput: false };
  it("counts approvals and questions, not calm chats", () => {
    expect(awaitsResponse(calm)).toBe(false);
    expect(awaitsResponse({ ...calm, hasPendingApprovals: true })).toBe(true);
    expect(awaitsResponse({ ...calm, hasPendingUserInput: true })).toBe(true);
    expect(awaitsResponse({ ...calm, pendingSubagentRequest: "approval" })).toBe(true);
  });
});

describe("groupInboxSections", () => {
  it("places each thread in its section and keeps a group whole at its most urgent", () => {
    const thread = (id: string, section: SectionInbox, group?: string) => ({
      id,
      section,
      ...(group ? { group: { id: group } } : {}),
    });
    const grouped = groupInboxSections(
      [
        thread("a", "read"),
        thread("b", "done"),
        thread("c", "read", "g"),
        thread("d", "needsYou", "g"),
        thread("e", "needsYou"),
      ],
      ({ section }) => section,
    );
    expect(grouped.map(({ id, threads }) => [id, threads.map((t) => t.id)])).toEqual([
      ["needsYou", ["c", "d", "e"]],
      ["done", ["b"]],
      ["read", ["a"]],
    ]);
  });
});
