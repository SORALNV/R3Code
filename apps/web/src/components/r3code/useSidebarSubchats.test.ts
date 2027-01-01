import { describe, expect, it } from "vite-plus/test";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2AppThreadLineage } from "@t3tools/contracts/orchestrationV2";

import { arrangeTree } from "../sidebar/subchatTree";
import { deriveSubchatParents } from "./useSidebarSubchats";

const local = EnvironmentId.make("local");
const other = EnvironmentId.make("other");

const lineage = (
  parent: string | null,
  extra: Partial<OrchestrationV2AppThreadLineage> = {},
): OrchestrationV2AppThreadLineage => ({
  parentThreadId: parent === null ? null : ThreadId.make(parent),
  relationshipToParent: parent === null ? null : "fork",
  rootThreadId: ThreadId.make(parent ?? "root"),
  ...extra,
});

const entry = (environmentId: typeof local, value: OrchestrationV2AppThreadLineage) => ({
  environmentId,
  lineage: value,
});

describe("deriveSubchatParents", () => {
  it("links listed children to parents among the ordered keys", () => {
    const threadByKey = new Map([
      ["local:parent", entry(local, lineage(null))],
      ["local:child", entry(local, lineage("parent"))],
      ["local:grandchild", entry(local, lineage("child"))],
      ["local:orphan", entry(local, lineage("missing"))],
    ]);
    const parents = deriveSubchatParents(
      ["local:parent", "local:child", "local:grandchild", "local:orphan"],
      threadByKey,
    );
    expect([...parents]).toEqual([
      ["local:child", "local:parent"],
      ["local:grandchild", "local:child"],
    ]);
  });

  it("ignores subagents, side chats, workflow steps, roots and other environments", () => {
    const threadByKey = new Map([
      ["local:parent", entry(local, lineage(null))],
      ["local:subagent", entry(local, lineage("parent", { relationshipToParent: "subagent" }))],
      ["local:sidechat", entry(local, lineage("parent", { sideChat: true }))],
      ["local:step", entry(local, lineage("parent", { workflowStep: true }))],
      ["local:root", entry(local, lineage(null))],
      ["other:child", entry(other, lineage("parent"))],
      ["local:parent-self", entry(local, lineage("parent-self"))],
    ]);
    const parents = deriveSubchatParents(
      [
        "local:parent",
        "local:subagent",
        "local:sidechat",
        "local:step",
        "local:root",
        "other:child",
        "local:parent-self",
      ],
      threadByKey,
    );
    expect([...parents]).toEqual([]);
  });
});

describe("arrangeTree with derived subchats", () => {
  it("hides a collapsed parent's descendants and restores them when open", () => {
    const threadByKey = new Map([
      ["local:parent", entry(local, lineage(null))],
      ["local:child", entry(local, lineage("parent"))],
      ["local:grandchild", entry(local, lineage("child"))],
      ["local:sibling", entry(local, lineage("parent"))],
    ]);
    const keys = ["local:parent", "local:child", "local:grandchild", "local:sibling"];
    const parents = deriveSubchatParents(keys, threadByKey);
    expect([...arrangeTree(keys, parents, new Set(["local:parent"])).keys()]).toEqual([
      "local:parent",
    ]);
    const open = arrangeTree(keys, parents, new Set());
    expect(open.get("local:child")).toMatchObject({
      depth: 1,
      parent: "local:parent",
      hasChildren: true,
      rails: [1],
    });
    expect(open.get("local:grandchild")).toMatchObject({
      depth: 2,
      parent: "local:child",
      rails: [1],
    });
    expect(open.get("local:sibling")).toMatchObject({
      depth: 1,
      parent: "local:parent",
      rails: [],
    });
  });
});
