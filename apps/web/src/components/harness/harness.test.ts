import { expect, it } from "vite-plus/test";
import {
  makeStreamingTimelineFixture,
  makeStreamingWorkTimelineFixture,
} from "../../test-fixtures";
import { indexTrajectory, describeItem, matches } from "./trajectory";
import { breakdown, estimateTokens, generationClock, tokenDetails } from "./metrics";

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

it("estimates visible text, clamps the residual and preserves missing counters", () => {
  const { entries } = indexTrajectory(makeStreamingTimelineFixture("日本語").visibleTurnItems);
  expect(estimateTokens("abcd日本語")).toBe(4);
  const first = breakdown(entries.slice(0, 1), 100);
  expect(first).toEqual({ conversation: 2, tools: 0, baseline: 98 });
  const full = breakdown(entries, 100);
  expect(full.tools).toBeGreaterThan(0);
  expect(full.conversation).toBe(8);
  expect(full.baseline).toBe(100 - full.tools - full.conversation);
  expect(breakdown(entries, 1).baseline).toBe(0);
  expect(breakdown(entries, null).baseline).toBeNull();
  expect(tokenDetails(null, undefined)).toEqual({
    input: null,
    measuredInput: null,
    cached: null,
    output: null,
    reasoning: null,
    hitRate: null,
  });
});

it("pairs a last-request count only with that message's growth time", () => {
  const clock = generationClock();
  const sample = { turnId: "live", running: true, output: undefined, lastOutput: 30 };
  clock({ ...sample, messageId: undefined, length: 0, now: 0 });
  clock({ ...sample, messageId: "a", length: 1, now: 10 });
  clock({ ...sample, messageId: "a", length: 20, now: 1010 });
  clock({ ...sample, messageId: "b", length: 1, now: 2010 });
  expect(clock({ ...sample, messageId: "b", length: 20, now: 2510, running: false })).toBe(60);
});

it("accumulates only adjacent growth, excluding calls and idle gaps", () => {
  const clock = generationClock();
  const tick = (now: number, length: number, messageId: string | undefined, running = true) =>
    clock({ turnId: "turn", running, messageId, length, output: 100, now });
  tick(0, 0, undefined);
  tick(100, 2, "a");
  tick(600, 10, "a");
  tick(650, 0, undefined);
  tick(850, 2, "b");
  tick(5000, 3, "b");
  tick(5500, 8, "b");
  expect(tick(10000, 8, "b", false)).toBe(100);
});

it("does not compute throughput for restored history or a partial live turn", () => {
  const sample = {
    turnId: "turn",
    messageId: "a",
    length: 50,
    output: 100,
    now: 100,
    running: false,
  };
  expect(generationClock()(sample)).toBeNull();
  const clock = generationClock();
  clock({ ...sample, running: true });
  expect(clock({ ...sample, length: 75, now: 500 })).toBeNull();
});
