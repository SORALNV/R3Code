import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { OrchestrationV2Subagent as Subagent } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import { expect, it } from "vite-plus/test";
import { agentSpan, collectAgents, mergeAgents, parallelStats, threadKeyOf } from "./agentsModel";

const at = (millis: number) => DateTime.makeUnsafe(millis);

const agent = (id: string, extra: Record<string, unknown> = {}) =>
  ({
    id,
    parentNodeId: "root-node",
    childThreadId: null,
    status: "completed",
    prompt: "",
    result: null,
    startedAt: at(0),
    completedAt: at(10),
    updatedAt: at(20),
    ...extra,
  }) as unknown as Subagent;

const root = { environmentId: "here", threadId: "root" } as unknown as ScopedThreadRef;

it("nests agents by node, child thread and linked environment without looping", () => {
  const threads: Record<string, Subagent[]> = {
    "here:root": [
      agent("nested", { parentNodeId: "native" }),
      agent("native"),
      agent("owned", { childThreadId: "child", startedAt: at(5) }),
    ],
    "here:child": [
      agent("remote", { remoteChild: { environmentId: "there", threadId: "far" } }),
      agent("cycle", { childThreadId: "root", startedAt: at(1) }),
    ],
    "there:far": [agent("deep")],
  };
  const { rows, truncated } = collectAgents(root, (ref) => threads[threadKeyOf(ref)] ?? null);
  expect(rows.map((row) => [row.agent.id, row.depth])).toEqual([
    ["native", 0],
    ["nested", 1],
    ["owned", 0],
    ["remote", 1],
    ["deep", 2],
    ["cycle", 1],
  ]);
  expect(truncated).toBe(false);
});

it("runs active agents to now and measures overlap", () => {
  expect(agentSpan(agent("a", { status: "running", completedAt: null }), 50)).toEqual([0, 50]);
  expect(agentSpan(agent("a", { startedAt: null }), 50)).toBeNull();
  expect(
    parallelStats([
      [0, 10],
      [5, 20],
      [20, 30],
    ]),
  ).toEqual({ wall: 30, parallel: 5, busy: 35, peak: 2 });
});

it("keeps a fetched body the live record left out", () => {
  const [merged] = mergeAgents(
    [agent("a", { result: "full", status: "running" })],
    [agent("a", { result: "", resultOmitted: true })],
  );
  expect(merged).toMatchObject({ result: "full", status: "completed" });
});
