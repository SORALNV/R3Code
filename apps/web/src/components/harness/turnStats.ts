import type {
  OrchestrationV2ProjectedTurnItem as Row,
  OrchestrationV2Run as Run,
  OrchestrationV2RunAttempt as Attempt,
  OrchestrationV2TurnItem as Item,
} from "@t3tools/contracts/orchestrationV2";
import { runSource, runsOfTurns, sourceKey } from "./sourceModel";
import { describeItem, stringify, type Entry } from "./trajectory";
import { sumUsage, type MeasuredTurn } from "./usage";

const NO_TIME = { generating: 0, tools: 0, user: 0, compaction: 0 };
export type TimeSplit = typeof NO_TIME;

function addTime(total: TimeSplit, time: TimeSplit) {
  return {
    generating: total.generating + time.generating,
    tools: total.tools + time.tools,
    user: total.user + time.user,
    compaction: total.compaction + time.compaction,
  };
}

// Map.groupBy needs Safari 17.4, newer than the browsers the web app targets.
function groupBy<T, K>(values: readonly T[], key: (value: T) => K) {
  const groups = new Map<K, T[]>();
  for (const value of values) {
    const group = groups.get(key(value));
    if (group) group.push(value);
    else groups.set(key(value), [value]);
  }
  return groups;
}

const timeCache = new WeakMap<readonly MeasuredTurn[], ReturnType<typeof computeTimeTotals>>();

/** Where the measured time went. Turns whose tool timings are unknown are left out and counted. */
export function timeTotals(turns: readonly MeasuredTurn[]) {
  const cached = timeCache.get(turns);
  if (cached) return cached;
  const result = computeTimeTotals(turns);
  timeCache.set(turns, result);
  return result;
}

function computeTimeTotals(turns: readonly MeasuredTurn[]) {
  let total = NO_TIME;
  let durationMs = 0;
  let unknown = 0;
  for (const measured of turns) {
    durationMs += measured.durationMs ?? 0;
    if (measured.time) total = addTime(total, measured.time);
    else if (measured.durationMs !== null) unknown++;
  }
  return { total, durationMs, unknown };
}

/**
 * One point per user turn, numbered like the Trajectory. A run can hold several provider turns
 * (steering, retries); they add up.
 */
type TurnSeries = ReturnType<typeof computeTurnSeries>;
const seriesCache = new WeakMap<
  readonly MeasuredTurn[],
  WeakMap<readonly Run[], WeakMap<readonly Attempt[], WeakMap<readonly Row[], TurnSeries>>>
>();

export function turnSeries(
  measured: readonly MeasuredTurn[],
  runs: readonly Run[],
  attempts: readonly Attempt[],
  rows: readonly Row[],
) {
  let byRuns = seriesCache.get(measured);
  if (!byRuns) {
    byRuns = new WeakMap();
    seriesCache.set(measured, byRuns);
  }
  let byAttempts = byRuns.get(runs);
  if (!byAttempts) {
    byAttempts = new WeakMap();
    byRuns.set(runs, byAttempts);
  }
  let byRows = byAttempts.get(attempts);
  if (!byRows) {
    byRows = new WeakMap();
    byAttempts.set(attempts, byRows);
  }
  const cached = byRows.get(rows);
  if (cached) return cached;
  const result = computeTurnSeries(measured, runs, attempts, rows);
  byRows.set(rows, result);
  return result;
}

function computeTurnSeries(
  measured: readonly MeasuredTurn[],
  runs: readonly Run[],
  attempts: readonly Attempt[],
  rows: readonly Row[],
) {
  const runOf = runsOfTurns(attempts, rows);
  const firstItem = new Map<string, string>();
  const compacted = new Set<string>();
  for (const { item } of rows) {
    if (!item.runId) continue;
    if (item.type === "compaction") compacted.add(item.runId);
    if (item.type === "user_message" && !firstItem.has(item.runId)) {
      firstItem.set(item.runId, item.id);
    }
  }
  const byRun = groupBy(measured, ({ turn }) => runOf.get(turn.id));
  return userTurns(runs).map((run, index) => {
    const turns = byRun.get(run.id) ?? [];
    const time = timeTotals(turns);
    return {
      id: run.id,
      number: index + 1,
      source: runSource(run, turns.findLast(({ turn }) => turn.model)?.turn.model),
      measured: turns,
      usage: sumUsage(turns),
      durationMs: time.durationMs || null,
      time: time.durationMs && !time.unknown ? time.total : null,
      context: turns.findLast(({ turn }) => turn.tokenUsage)?.turn.tokenUsage?.usedTokens ?? null,
      compacted: compacted.has(run.id),
      /** The turn's prompt, when its history is loaded. */
      itemId: firstItem.get(run.id) ?? null,
    };
  });
}

/** Runs in the order the Trajectory numbers them. */
function userTurns(runs: readonly Run[]) {
  return runs
    .filter((run) => run.startedAt && run.status !== "rolled_back")
    .toSorted((a, b) => a.ordinal - b.ordinal);
}

/** User turn number by provider turn id. */
export function turnNumbers(
  turns: readonly { readonly id: string }[],
  runs: readonly Run[],
  attempts: readonly Attempt[],
  rows: readonly Row[],
) {
  const byRun = new Map<string, number>(userTurns(runs).map((run, index) => [run.id, index + 1]));
  const runOf = runsOfTurns(attempts, rows);
  const numbers = new Map<string, number>();
  for (const turn of turns) {
    const number = byRun.get(runOf.get(turn.id) ?? "");
    if (number !== undefined) numbers.set(turn.id, number);
  }
  return numbers;
}

export type TurnPoint = ReturnType<typeof turnSeries>[number];

const modelStatsCache = new WeakMap<readonly TurnPoint[], ReturnType<typeof computeModelStats>>();

export function modelStats(turns: readonly TurnPoint[]) {
  const cached = modelStatsCache.get(turns);
  if (cached) return cached;
  const result = computeModelStats(turns);
  modelStatsCache.set(turns, result);
  return result;
}

function computeModelStats(turns: readonly TurnPoint[]) {
  return [...groupBy(turns, (turn) => sourceKey(turn.source))].map(([key, list]) => ({
    key,
    source: list[0]!.source,
    turns: list.length,
    usage: sumUsage(list.flatMap((turn) => turn.measured)),
  }));
}

/** What a tool call was about, in one line. */
export function callSummary(item: Item) {
  switch (item.type) {
    case "command_execution":
      return stringify(item.input);
    case "file_change":
      return item.fileName;
    case "file_search":
      return item.pattern ?? "";
    case "web_search":
      return item.patterns?.join(", ") ?? "";
    case "subagent":
      return item.title ?? item.prompt;
    case "dynamic_tool": {
      const input = item.input;
      if (typeof input !== "object" || input === null) return stringify(input);
      const named = ["command", "file_path", "filePath", "path", "pattern", "query", "url"]
        .map((key) => (input as Record<string, unknown>)[key])
        .find((value) => typeof value === "string");
      return named ?? stringify(input);
    }
    default:
      return "";
  }
}

const SLOWEST = 8;

/** This thread's loaded tool calls: the slowest ones, and totals per tool. */
type ToolStats = ReturnType<typeof computeToolStats>;
const toolStatsCache = new WeakMap<
  readonly Entry[],
  WeakMap<readonly TurnPoint[], Map<string, ToolStats>>
>();

export function toolStats(
  entries: readonly Entry[],
  threadId: string,
  turns: readonly TurnPoint[],
) {
  let byTurns = toolStatsCache.get(entries);
  if (!byTurns) {
    byTurns = new WeakMap();
    toolStatsCache.set(entries, byTurns);
  }
  let byThread = byTurns.get(turns);
  if (!byThread) {
    byThread = new Map();
    byTurns.set(turns, byThread);
  }
  const cached = byThread.get(threadId);
  if (cached) return cached;
  const result = computeToolStats(entries, threadId, turns);
  byThread.set(threadId, result);
  return result;
}

function computeToolStats(
  entries: readonly Entry[],
  threadId: string,
  turns: readonly TurnPoint[],
) {
  const numbers = new Map<string, number>(turns.map((turn) => [turn.id, turn.number]));
  const calls = entries.flatMap(({ row, role }) => {
    if (role !== "TOOL" || row.sourceThreadId !== threadId) return [];
    const data = describeItem(row.item);
    return [
      {
        id: data.id,
        turn: numbers.get(data.runId ?? "") ?? null,
        name: data.name,
        item: row.item,
        durationMs: data.durationMs,
        failed: data.status === "failed",
      },
    ];
  });
  const tools = [...groupBy(calls, (call) => call.name)]
    .map(([name, list]) => ({
      name,
      calls: list.length,
      failed: list.filter((call) => call.failed).length,
      durationMs: list.reduce((total, call) => total + (call.durationMs ?? 0), 0),
    }))
    .toSorted((a, b) => b.durationMs - a.durationMs || b.calls - a.calls);
  return {
    calls: calls.length,
    failed: tools.reduce((total, tool) => total + tool.failed, 0),
    tools,
    slowest: calls
      .filter((call) => call.durationMs !== null)
      .toSorted((a, b) => b.durationMs! - a.durationMs!)
      .slice(0, SLOWEST)
      .map(({ item, ...call }) => ({
        ...call,
        summary: callSummary(item).slice(0, 200).replace(/\s+/g, " ").trim(),
      })),
  };
}
