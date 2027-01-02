import type {
  OrchestrationV2ExecutionNode as Node,
  OrchestrationV2ProjectedTurnItem as Row,
  OrchestrationV2ProviderTurn as ProviderTurn,
  OrchestrationV2TurnItem as Item,
} from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import { estimateTokens } from "./metrics";
import type { TurnRecord, TurnRecords } from "./studioData";
import { stringify, type Entry } from "./trajectory";

// Time a turn spends in these is waiting, not generating.
const WAITING_ITEMS = new Set<Item["type"]>([
  "command_execution",
  "file_change",
  "file_search",
  "web_search",
  "dynamic_tool",
  "subagent",
  "approval_request",
  "user_input_request",
  "compaction",
]);
const WAITING_NODES = new Set<Node["kind"]>([
  "tool_call",
  "subagent",
  "approval_request",
  "user_input_request",
]);

type Span = readonly [number, number];
type Timed = { startedAt: DateTime.Utc | null; completedAt: DateTime.Utc | null };

function span({ startedAt, completedAt }: Timed): Span | null {
  return startedAt && completedAt
    ? [DateTime.toEpochMillis(startedAt), DateTime.toEpochMillis(completedAt)]
    : null;
}

/** Milliseconds of [start, end] covered by any of the spans, so parallel tools count once. */
function covered([start, end]: Span, spans: Span[]) {
  let reached = start;
  let total = 0;
  for (const [from, to] of spans.toSorted((a, b) => a[0] - b[0])) {
    const until = Math.min(to, end);
    if (until <= reached) continue;
    total += until - Math.max(from, reached);
    reached = until;
  }
  return total;
}

/** A turn's waits by cause. Overlaps go to the person first, then compaction, then tools. */
type Waits = { user: Span[]; compaction: Span[]; tools: Span[] };

function split(whole: Span, { user, compaction, tools }: Waits) {
  const asked = covered(whole, user);
  const held = covered(whole, [...user, ...compaction]);
  const waited = covered(whole, [...user, ...compaction, ...tools]);
  return {
    generating: whole[1] - whole[0] - waited,
    tools: waited - held,
    user: asked,
    compaction: held - asked,
  };
}

const estimates = new WeakMap<Item, number>();

function generatedText(item: Item) {
  switch (item.type) {
    case "assistant_message":
    case "reasoning":
      return item.text;
    case "command_execution":
      return stringify(item.input);
    case "dynamic_tool":
      return stringify(item.input);
    case "file_change":
      return item.diffStr ?? item.newStr ?? stringify(item.changes);
    case "file_search":
      return item.pattern ?? "";
    case "subagent":
      return item.prompt;
    default:
      return "";
  }
}

function estimatedOutput(items: readonly Item[]) {
  let total = 0;
  for (const item of items) {
    let tokens = estimates.get(item);
    if (tokens === undefined) {
      tokens = estimateTokens(generatedText(item));
      estimates.set(item, tokens);
    }
    total += tokens;
  }
  return total;
}

function reportedUsage(turn: ProviderTurn) {
  const usage = turn.turnTokenUsage;
  return usage && !usage.localCommand && usage.usageStatus !== "unavailable" ? usage : null;
}

type Usage = Pick<
  NonNullable<ProviderTurn["turnTokenUsage"]>,
  "inputTokens" | "cachedInputTokens" | "outputTokens"
>;

/**
 * A finished turn's token counts: the ones T3 has, or the harness's own when they are higher.
 * A reply missing from either only makes it too low.
 */
function finalUsage(turn: ProviderTurn, record: TurnRecord | undefined): Usage | null {
  const usage = reportedUsage(turn);
  if (!record || !turn.completedAt) return usage;
  const takeInput = record.input > (usage?.inputTokens ?? 0);
  const takeOutput = record.output > (usage?.outputTokens ?? 0);
  if (!takeInput && !takeOutput) return usage;
  return {
    ...usage,
    ...(takeInput ? { inputTokens: record.input, cachedInputTokens: record.cached } : {}),
    ...(takeOutput ? { outputTokens: record.output } : {}),
  };
}

function waitKind(type: Item["type"] | Node["kind"]) {
  if (type === "approval_request" || type === "user_input_request") return "user";
  return type === "compaction" ? "compaction" : "tools";
}

const NO_NODES = {};
const NO_RECORDS = {};

type MeasuredTurns = ReturnType<typeof measureTurnsUncached>;
const measuredCache = new WeakMap<
  object,
  WeakMap<object, WeakMap<object, WeakMap<object, { truncated: boolean; result: MeasuredTurns }>>>
>();

/**
 * Time and output of each provider turn. A finished turn without reported usage (some harnesses
 * never report it) adds an output estimate from its loaded text.
 */
export function measureTurns(
  turns: readonly ProviderTurn[],
  rows: readonly Row[],
  nodes: readonly Node[] | null,
  truncated = false,
  records: TurnRecords | null = null,
) {
  let byRows = measuredCache.get(turns);
  if (!byRows) {
    byRows = new WeakMap();
    measuredCache.set(turns, byRows);
  }
  let byNodes = byRows.get(rows);
  if (!byNodes) {
    byNodes = new WeakMap();
    byRows.set(rows, byNodes);
  }
  const nodesKey = nodes ?? NO_NODES;
  let byRecords = byNodes.get(nodesKey);
  if (!byRecords) {
    byRecords = new WeakMap();
    byNodes.set(nodesKey, byRecords);
  }
  const recordsKey = records ?? NO_RECORDS;
  const cached = byRecords.get(recordsKey);
  if (cached && cached.truncated === truncated) return cached.result;
  const result = measureTurnsUncached(turns, rows, nodes, truncated, records);
  byRecords.set(recordsKey, { truncated, result });
  return result;
}

function measureTurnsUncached(
  turns: readonly ProviderTurn[],
  rows: readonly Row[],
  nodes: readonly Node[] | null,
  truncated: boolean,
  records: TurnRecords | null,
) {
  const items = new Map<string, Item[]>();
  const waits = new Map<string, Waits>();
  const wait = (turnId: string, type: Item["type"] | Node["kind"], timed: Timed) => {
    const value = span(timed);
    if (!value) return;
    let turn = waits.get(turnId);
    if (!turn) waits.set(turnId, (turn = { user: [], compaction: [], tools: [] }));
    turn[waitKind(type)].push(value);
  };
  for (const { item } of rows) {
    if (!item.providerTurnId) continue;
    const list = items.get(item.providerTurnId);
    if (list) list.push(item);
    else items.set(item.providerTurnId, [item]);
    if (WAITING_ITEMS.has(item.type)) wait(item.providerTurnId, item.type, item);
  }
  for (const node of nodes ?? []) {
    if (node.providerTurnId && WAITING_NODES.has(node.kind)) {
      wait(node.providerTurnId, node.kind, node);
    }
  }

  // Older history cut off mid-turn leaves the first loaded turn missing tool timings.
  const cutTurn = truncated ? rows[0]?.item.providerTurnId : undefined;
  return turns.map((turn) => {
    const record = records?.[turn.id];
    const usage = finalUsage(turn, record);
    const loaded = items.get(turn.id) ?? [];
    // Loaded rows hold all of a turn's work unless history cuts into it or folds it away.
    const complete =
      loaded.length > 0 && turn.id !== cutTurn && !loaded.some((item) => item.deferredWork);
    const estimate =
      usage?.outputTokens === undefined &&
      turn.completedAt !== null &&
      !turn.turnTokenUsage?.localCommand;
    const output = estimate ? estimatedOutput(loaded) : (usage?.outputTokens ?? 0);
    const whole = span(turn);
    const time =
      whole && (complete || nodes !== null)
        ? split(whole, waits.get(turn.id) ?? { user: [], compaction: [], tools: [] })
        : null;
    // Missing tool timings or missing text would both give a wrong speed.
    const timed =
      output && time && (!estimate || complete) && time.generating >= 1000
        ? time.generating / 1000
        : null;
    return {
      turn,
      usage,
      /** What the harness's own files say, when Studio can read them. */
      record,
      output,
      estimated: estimate && output > 0,
      /** An estimate from partly loaded text, so `output` is a lower bound. */
      incomplete: estimate && !complete,
      durationMs: whole ? whole[1] - whole[0] : null,
      /** Null while the turn's tool timings are not all known. */
      time,
      /** Seconds behind `output`, or null when a speed would be wrong. */
      seconds: timed,
    };
  });
}

export type MeasuredTurn = ReturnType<typeof measureTurns>[number];

// A handful of tokens in one packet says nothing about how fast a model writes.
const MIN_STREAMED = 100;

const writingSpeed = ({ streamed, streaming }: Pick<TurnRecord, "streamed" | "streaming">) =>
  streamed >= MIN_STREAMED && streaming > 0 ? streamed / streaming : null;

const usageCache = new WeakMap<readonly MeasuredTurn[], ReturnType<typeof sumUsageUncached>>();

/** Sums measured turns; the same figures describe a thread, a model or one turn. */
export function sumUsage(turns: readonly MeasuredTurn[]) {
  const cached = usageCache.get(turns);
  if (cached) return cached;
  const result = sumUsageUncached(turns);
  usageCache.set(turns, result);
  return result;
}

function sumUsageUncached(turns: readonly MeasuredTurn[]) {
  let estimated = false;
  let incomplete = false;
  let input: number | null = null;
  let cached: number | null = null;
  let output = 0;
  let subagents = false;
  let rateTokens = 0;
  let rateSeconds = 0;
  let latest: number | null = null;
  let latestWriting: number | null = null;
  const calls = { calls: 0, output: 0, streamed: 0, streaming: 0, waits: 0, waited: 0 };
  let latestStart = -Infinity;
  for (const measured of turns) {
    const { turn, usage, seconds, record } = measured;
    if (usage?.inputTokens !== undefined) input = (input ?? 0) + usage.inputTokens;
    if (usage?.cachedInputTokens !== undefined) cached = (cached ?? 0) + usage.cachedInputTokens;
    if (turn.turnTokenUsage?.hasSubagents) subagents = true;
    if (measured.estimated) estimated = true;
    if (measured.incomplete) incomplete = true;
    output += measured.output;
    if (record) {
      calls.calls += record.calls;
      calls.output += record.output;
      calls.streamed += record.streamed;
      calls.streaming += record.streaming;
      calls.waits += record.waits;
      calls.waited += record.waited;
    }
    if (seconds !== null) {
      rateTokens += measured.output;
      rateSeconds += seconds;
    }
    const writing = record ? writingSpeed(record) : null;
    if (!turn.startedAt || (seconds === null && writing === null)) continue;
    const start = DateTime.toEpochMillis(turn.startedAt);
    if (start >= latestStart) {
      latestStart = start;
      latest = seconds === null ? null : measured.output / seconds;
      latestWriting = writing;
    }
  }
  return {
    estimated,
    /** Some estimated turn's text is not all loaded, so `output` is a lower bound. */
    incomplete,
    input,
    cached,
    uncached: input !== null && cached !== null ? Math.max(0, input - cached) : null,
    hitRate: input && cached !== null ? Math.min(100, (cached / input) * 100) : null,
    output,
    total: input === null ? null : input + output,
    subagents,
    /** Output over all generating time, so waits for the model count too. */
    latestSpeed: latest,
    averageSpeed: rateSeconds ? rateTokens / rateSeconds : null,
    /** Output over only the time it was being written. Null when the harness does not say. */
    latestWriting,
    averageWriting: writingSpeed(calls),
    /** Model calls the harness recorded, 0 when there is no record. */
    calls: calls.calls,
    callOutput: calls.calls ? calls.output / calls.calls : null,
    /** Milliseconds from sending a call to its first output. */
    averageWait: calls.waits ? (calls.waited / calls.waits) * 1000 : null,
  };
}

export type ThreadUsage = ReturnType<typeof sumUsage>;

/** Totals and output speed over a thread's provider turns. */
export function usageStats(
  turns: readonly ProviderTurn[],
  rows: readonly Row[],
  nodes: readonly Node[] | null,
  truncated = false,
) {
  return sumUsage(measureTurns(turns, rows, nodes, truncated));
}

/**
 * A step is one assistant message or one tool call. `nodes` covers the whole thread as of when
 * it was fetched; loaded rows it does not know about are newer.
 */
export function stepCounts(
  entries: readonly Entry[],
  nodes: readonly Node[] | null,
  threadId: string,
  rolledBackRuns: ReadonlySet<string>,
) {
  let steps = 0;
  let tools = 0;
  const known = new Set<string>();
  for (const node of nodes ?? []) {
    known.add(node.id);
    if (node.runId && rolledBackRuns.has(node.runId)) continue;
    const tool = node.kind === "tool_call" || node.kind === "subagent";
    if (tool) tools++;
    if (tool || node.kind === "assistant_message") steps++;
  }
  for (const { row, role } of entries) {
    if (role === "USER") continue;
    // Inherited rows belong to the source thread's usage, not to this one's records.
    if (nodes && (row.sourceThreadId !== threadId || known.has(row.item.nodeId ?? ""))) continue;
    steps++;
    if (role === "TOOL") tools++;
  }
  return { steps, tools };
}
