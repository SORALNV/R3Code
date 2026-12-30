import { efficiency } from "./efficiency";
import type { ContextCall } from "./contextModel";
import type {
  OrchestrationV2ExecutionNode,
  OrchestrationV2ProjectedTurnItem,
  OrchestrationV2ProviderTurn,
} from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import { expect, it } from "vite-plus/test";
import { makeStreamingWorkTimelineFixture } from "../../test-fixtures";
import { indexTrajectory, describeItem, matches } from "./trajectory";
import { contextTimeline } from "./contextModel";
import { estimateTokens, tokenDetails } from "./metrics";
import { resolveOrigin } from "./studioData";
import { measureTurns, stepCounts, sumUsage, usageStats } from "./usage";

it("indexes visible calls once and keeps run boundaries and failures", () => {
  const fixture = makeStreamingWorkTimelineFixture("reasoning");
  const { entries, turns, calls } = indexTrajectory(fixture.visibleTurnItems);
  expect([turns, calls]).toEqual([2, 2]);
  expect(entries.map((e) => [e.turn, e.role])).toEqual([
    [1, "USER"],
    [1, "TOOL"],
    [1, "ASSISTANT"],
    [2, "USER"],
    [2, "TOOL"],
  ]);
  expect(describeItem(entries[1]!.row.item)).toMatchObject({
    status: "failed",
    exitCode: 1,
    result: "Test failed",
  });
  const read = describeItem(entries[4]!.row.item);
  for (const term of ["read_file", "tool", "index.ts", "contents"])
    expect(matches("TOOL", read, term)).toBe(true);
});

it("estimates text and preserves missing counters", () => {
  expect(estimateTokens("abcd日本語")).toBe(4);
  expect(tokenDetails(null, undefined)).toEqual({
    input: null,
    measuredInput: null,
    cached: null,
    output: null,
    reasoning: null,
    hitRate: null,
  });
});

const at = (second: number) => DateTime.makeUnsafe(second * 1000);
const providerTurn = (usage: object | undefined) =>
  ({
    id: "turn",
    startedAt: at(0),
    completedAt: at(30),
    turnTokenUsage: usage,
  }) as unknown as OrchestrationV2ProviderTurn;
const turnRow = (item: object) =>
  ({
    item: { providerTurnId: "turn", ...item },
  }) as unknown as OrchestrationV2ProjectedTurnItem;
const tool = (from: number, to: number) =>
  turnRow({ type: "command_execution", input: "", startedAt: at(from), completedAt: at(to) });

it("totals reported usage and leaves overlapping tool time out of the speed", () => {
  const turn = providerTurn({
    usageStatus: "complete",
    inputTokens: 1000,
    cachedInputTokens: 800,
    outputTokens: 500,
  });
  expect(usageStats([turn], [tool(5, 20), tool(10, 25)], null)).toMatchObject({
    estimated: false,
    total: 1500,
    uncached: 200,
    hitRate: 80,
    latestSpeed: 50,
  });
  // An approval asked from inside a tool is time waiting for you, not tool time.
  const approval = turnRow({ type: "approval_request", startedAt: at(8), completedAt: at(12) });
  expect(measureTurns([turn], [tool(5, 20), approval], null)[0]!.time).toEqual({
    generating: 15_000,
    tools: 11_000,
    user: 4_000,
    compaction: 0,
  });
  // A folded turn hides its tool timings, so it has no speed until the nodes are loaded.
  const folded = [turnRow({ type: "command_execution", input: "", deferredWork: {} })];
  expect(usageStats([turn], folded, null).latestSpeed).toBeNull();
});

it("estimates output from text for a harness that reports no usage", () => {
  const reply = turnRow({ type: "assistant_message", text: "a".repeat(120) });
  const turn = providerTurn({ usageStatus: "unavailable" });
  expect(usageStats([turn], [reply], null)).toMatchObject({
    estimated: true,
    total: null,
    hitRate: null,
    output: 30,
    latestSpeed: 1,
  });
});

it("takes the harness's own counts when T3 has none or missed some", () => {
  const reply = turnRow({ type: "assistant_message", text: "a".repeat(120) });
  const record = {
    calls: 4,
    input: 9000,
    cached: 6000,
    output: 6000,
    streamed: 6000,
    streaming: 5,
    waits: 4,
    waited: 6,
  };
  const measure = (usage: object, own = record) =>
    sumUsage(measureTurns([providerTurn(usage)], [reply], null, false, { turn: own }));
  expect(measure({ usageStatus: "unavailable" })).toMatchObject({
    estimated: false,
    input: 9000,
    output: 6000,
    latestSpeed: 200,
    latestWriting: 1200,
    averageWait: 1500,
    callOutput: 1500,
  });
  const reported = { usageStatus: "complete", inputTokens: 9500, outputTokens: 6600 };
  expect(measure(reported)).toMatchObject({ input: 9500, output: 6600, averageWriting: 1200 });
  // A few tokens in one packet are no measure of speed.
  const short = { ...record, output: 40, streamed: 40, streaming: 0.01 };
  expect(measure(reported, short).averageWriting).toBeNull();
});

it("looks for Studio next to the server until an address is saved", () => {
  const server = "https://mac.example.ts.net:8452/";
  expect(resolveOrigin("auto", server)).toBe("https://mac.example.ts.net:8454");
  expect(resolveOrigin("auto", "https://relay.example.com/")).toBe("");
  expect(resolveOrigin("", server)).toBe("");
});

it("adds only rows newer than the fetched nodes to the step count", () => {
  const nodes = [
    { id: "a", kind: "tool_call" },
    { id: "b", kind: "assistant_message" },
    { id: "c", kind: "reasoning" },
  ] as unknown as OrchestrationV2ExecutionNode[];
  const entry = (nodeId: string) =>
    ({
      role: "TOOL",
      row: { sourceThreadId: "thread", item: { nodeId } },
    }) as unknown as ReturnType<typeof indexTrajectory>["entries"][number];
  const entries = [entry("a"), entry("d")];
  expect(stepCounts(entries, nodes, "thread", new Set())).toEqual({ steps: 3, tools: 2 });
  expect(stepCounts(entries, null, "thread", new Set())).toEqual({ steps: 2, tools: 2 });
});

it("splits each turn's context and starts over at a compaction", () => {
  const turn = (id: string, second: number, usedTokens: number) =>
    ({
      id,
      providerThreadId: "harness",
      startedAt: at(second),
      tokenUsage: { usedTokens },
      turnTokenUsage: { reasoningTokens: 30 },
    }) as unknown as OrchestrationV2ProviderTurn;
  const row = (providerTurnId: string, item: object) =>
    ({
      item: { id: providerTurnId + "-item", providerTurnId, status: "completed", ...item },
    }) as unknown as OrchestrationV2ProjectedTurnItem;
  const reply = (id: string, tokens: number) =>
    row(id, { type: "assistant_message", text: "a".repeat(tokens * 4) });
  const timeline = (turns: OrchestrationV2ProviderTurn[], windowed: boolean) =>
    contextTimeline({
      turns,
      turnNumbers: new Map(),
      rows: [
        reply("one", 10),
        row("two", { type: "compaction", beforeTokenCount: 200 }),
        reply("two", 500),
      ],
      nodes: null,
      windowed,
      resolve: (item) => item,
    }).points;
  const turns = [turn("one", 0, 2100), turn("two", 1, 120)];
  const [first, before, last] = timeline(turns, false);
  expect([first!.additions.reply, before!.additions.reply, last!.additions.reply]).toEqual([
    10, 0, 500,
  ]);
  expect(first!.parts).toMatchObject({ system: 2090, reasoning: 0, other: 0, reply: 10 });
  expect(before!.parts).toMatchObject({ system: 190, reply: 10 });
  // More text than the harness counts: it dropped some, so the text is scaled to fit.
  expect([last!.trimmed, last!.parts!.reply]).toEqual([true, 120]);
  // What is left after the system prompt is thinking first, as far as the harness reported it.
  const grown = timeline([turn("one", 0, 2100), turn("two", 1, 3000)], false);
  expect(grown[2]!.parts).toMatchObject({ system: 2090, reasoning: 30, other: 380, reply: 500 });
  // A missing node must not erase known content or inflate the system estimate.
  const partial = timeline(turns, true);
  expect(partial[0]!.parts).toMatchObject({ reply: 10, system: 0, other: 2060 });
  expect(partial[1]!.parts).toMatchObject({ reply: 10, system: 0, reasoning: 30, other: 160 });
  expect(partial[2]!.parts!.reply).toBe(120);
});

it("uses a complete baseline only within its provider thread and counts retained context once", () => {
  const turns = ["a", "b", "c"].map((id, i) => ({
    id,
    providerThreadId: i === 2 ? "other" : "same",
    startedAt: at(i),
    tokenUsage: { usedTokens: i === 0 ? 3000 : 6000 },
  })) as unknown as OrchestrationV2ProviderTurn[];
  const rows = [
    { type: "compaction", afterTokenCount: 5000, summary: "short" },
    { type: "handoff", summary: "a".repeat(400) },
    { type: "assistant_message", text: "", textOmitted: true },
  ].map((item, i) => ({
    item: { ...item, id: String(i), providerTurnId: "b", status: "completed" },
  })) as unknown as OrchestrationV2ProjectedTurnItem[];
  const { points, unresolved } = contextTimeline({
    turns,
    rows,
    turnNumbers: new Map(),
    nodes: null,
    windowed: false,
    resolve: () => undefined,
  });
  expect(unresolved).toHaveLength(1);
  expect(points[1]!.parts).toMatchObject({ system: 3000, carry: 2000, handoff: 100, other: 900 });
  expect(points[2]!.parts?.system).toBe(6000);
  for (const point of points)
    expect(Object.values(point.parts!).reduce((a, b) => a + b, 0)).toBe(point.used);
});

import { analyzeWork, checkKind } from "./workAnalysis";

function work(items: object[], completed = true) {
  const rows = items.map((item, i) => ({
    item: {
      runId: "r",
      id: String(i),
      status: "completed",
      startedAt: at(i),
      completedAt: at(i + 1),
      updatedAt: at(i + 1),
      ...item,
    },
  })) as unknown as OrchestrationV2ProjectedTurnItem[];
  return analyzeWork(rows, [], new Set(completed ? ["r"] : []), 0);
}
const edit = { type: "file_change", fileName: "app.ts" };
const testCommand = { type: "command_execution", input: "pnpm test", exitCode: 0 };
it("requires evidence of a check after the edit and distinguishes a missing status", () => {
  expect(checkKind("echo pnpm test")).toBeNull();
  expect(checkKind("pnpm test || true")).toBeNull();
  expect(checkKind("cd apps/web && pnpm exec vp test run")).toBe("test");
  const result = work([testCommand, edit, { type: "subagent", prompt: "test it", result: "done" }]);
  expect(result.warnings).toContainEqual({ itemId: "1", kind: "unchecked" });
  expect(result.checks[0]?.current).toBe(false);
  expect(work([edit], false).warnings).toEqual([]);
  expect(work([edit, testCommand]).warnings).toEqual([]);
  expect(work([edit, { ...testCommand, exitCode: undefined }]).checks[0]?.status).toBe("unknown");
  expect(work([{ ...edit, completedAt: at(3) }, testCommand]).checks[0]?.current).toBe(false);
});
it("distinguishes repeated retries from edit and verify cycles and bounds warnings", () => {
  const fail = { ...testCommand, exitCode: 1 };
  const retries = work(Array.from({ length: 6 }, () => ({ ...fail })));
  expect(retries.retries).toBe(5);
  expect(retries.warnings.map((w) => w.kind)).toEqual(["repeat"]);
  const cycles = work([edit, fail, edit, fail, edit, fail]);
  expect(cycles.warnings.map((w) => w.kind)).toEqual(["cycle"]);
  expect(cycles.retries).toBe(0);
  expect(work([edit, fail, edit, fail, edit, testCommand, edit, fail]).warnings).toEqual([]);
  const reads = work(
    Array.from({ length: 12 }, () => ({
      type: "command_execution",
      input: "cat a",
      output: "x".repeat(2000),
    })),
  );
  expect(reads.warnings.map((w) => w.kind)).toEqual(["duplicate", "exploring"]);
});

it("counts only identical reads within a stable sequence and flags overlapping costs", () => {
  const calls = ["a", "a", "b", "edit", "b", "b"].map((value, i) => ({
    itemId: String(i),
    name: "Read",
    turn: 1,
    call: 10,
    result: value === "edit" ? 0 : 8000,
    item: {
      id: String(i),
      type: "dynamic_tool",
      toolName: value === "edit" ? "Edit" : "Read",
      input: { path: "f" },
      output: value,
      status: "completed",
      updatedAt: at(i),
    } as unknown as ContextCall["item"],
  }));
  expect(efficiency(calls)).toMatchObject({ large: 40000, reread: 16000, duplicates: 24000 });
});

it("uses Studio counts for expired output without overriding available results", () => {
  const turns = [
    { id: "a", providerThreadId: "same", startedAt: at(0), tokenUsage: { usedTokens: 1000 } },
  ] as unknown as OrchestrationV2ProviderTurn[];
  const rows = [{ outputExpired: true }, { output: "abcd" }].map((item, i) => ({
    item: {
      type: "dynamic_tool",
      toolName: "demo",
      updatedAt: at(i),
      status: "completed",
      providerTurnId: "a",
      id: String(i),
      ...item,
    },
  })) as unknown as OrchestrationV2ProjectedTurnItem[];
  const { points } = contextTimeline({
    turns,
    rows,
    turnNumbers: new Map(),
    nodes: null,
    windowed: false,
    resolve: () => undefined,
    archivedOutputs: new Map([
      ["0", 100],
      ["1", 800],
    ]),
  });
  expect(points[0]?.parts?.result).toBe(101);
});
