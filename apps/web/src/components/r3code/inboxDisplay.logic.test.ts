import { describe, expect, it } from "vite-plus/test";

import { awaitsResponse, groupInboxSections, type SectionInbox } from "./inboxDisplay.logic";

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
