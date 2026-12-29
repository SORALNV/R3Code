import type {
  OrchestrationV2ThreadProjection,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import { expect, it } from "vite-plus/test";
import { cluster, measure, rank, termsOf, tfidf, turnSamples } from "./analyticsModel";

const at = (second: number) => DateTime.makeUnsafe(second * 1000);
const run = (id: string, status: string) => ({
  id,
  status,
  startedAt: at(0),
  completedAt: at(30),
  providerInstanceId: "claude_work",
  modelSelection: { model: "model-a", options: [{ id: "effort", value: "high" }] },
});
const records = {
  runs: [run("run-1", "completed"), run("run-2", "failed"), run("run-3", "rolled_back")],
  attempts: [
    { runId: "run-1", providerTurnId: "turn-1", reason: "initial" },
    { runId: "run-1", providerTurnId: null, reason: "retry" },
  ],
  providerTurns: [
    {
      id: "turn-1",
      runAttemptId: null,
      startedAt: at(0),
      completedAt: at(30),
      turnTokenUsage: {
        usageStatus: "complete",
        inputTokens: 100,
        cachedInputTokens: 50,
        outputTokens: 60,
      },
    },
  ],
  nodes: [
    { runId: "run-1", kind: "tool_call", status: "failed", startedAt: null, completedAt: null },
  ],
} as unknown as OrchestrationV2ThreadProjection;
const items = [
  { type: "user_message", runId: "run-1", ordinal: 1, text: "fix it" },
  {
    type: "command_execution",
    runId: "run-1",
    ordinal: 2,
    input: "pnpm test",
    status: "completed",
    exitCode: 1,
  },
] as unknown as OrchestrationV2TurnItem[];

it("keeps measures that were not reported or loaded apart from zero", () => {
  const samples = turnSamples(
    { key: "t", projectKey: "p", harnessOf: () => "claudeAgent" },
    records,
    items,
  );
  expect(samples).toHaveLength(2);
  expect(samples[0]).toMatchObject({
    harness: "claudeAgent",
    effort: "high",
    tokens: 160,
    retries: 1,
    toolCalls: 1,
    failedToolCalls: 1,
    verifications: 1,
    failedVerifications: 1,
    compactions: 0,
  });
  expect(samples[1]).toMatchObject({ tokens: null, verifications: null, compactions: null });
  expect(measure(samples, "tokens")).toEqual({ value: 160, n: 1 });
  expect(measure(samples, "cache")).toEqual({ value: 50, n: 1 });
  expect(measure(samples, "failedTurns")).toEqual({ value: 50, n: 2 });
  expect(measure([], "duration")).toEqual({ value: null, n: 0 });
});

it("finds and groups related tasks, including Japanese", () => {
  const { vectors, vector } = tfidf(
    [
      "Fix the sidebar scroll bug",
      "Sidebar scroll jumps after reload",
      "論文の翻訳を改善する",
      "翻訳の品質を改善",
      "Bump the database driver",
    ].map(termsOf),
  );
  expect(rank(vector(termsOf("sidebar scroll")), vectors, 2).map((m) => m.index)).toEqual(
    expect.arrayContaining([0, 1]),
  );
  expect(cluster(vectors).map((group) => group.members)).toEqual([
    [0, 1],
    [2, 3],
  ]);
});

import { actionSignature, groupTasks, similarity } from "./taskGroups";

it("uses tool sequences only to refine a text match, not to link unrelated tasks", () => {
  const signature = actionSignature(["read", "search", "write", "test"]);
  const a = { vector: new Map([["frontend", 1]]), signature };
  const b = { vector: new Map([["sqlite", 1]]), signature };
  expect(similarity(a, a)).toBeCloseTo(1);
  expect(similarity(a, b)).toBe(0);
  expect(groupTasks([a, b, a])[0]?.members).toEqual([0, 2]);
});
