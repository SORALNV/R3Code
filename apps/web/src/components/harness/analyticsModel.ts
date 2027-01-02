import { readStats } from "./efficiency";
import { shellText, commandStatus } from "./workTools";
import { cosine, groupTasks } from "./taskGroups";
import { keptProviderTurns } from "@t3tools/client-runtime/state/context-window";
import type {
  OrchestrationV2ProjectedTurnItem as Row,
  OrchestrationV2ThreadProjection as Projection,
  OrchestrationV2TurnItem as Item,
} from "@t3tools/contracts/orchestrationV2";
import { getModelSelectionStringOptionValue } from "@t3tools/shared/model";
import * as DateTime from "effect/DateTime";
import { checkKind } from "./workAnalysis";
import type { TurnRecords } from "./studioData";
import { measureTurns, sumUsage } from "./usage";

/** The thread a turn belongs to, as far as analytics needs it. */
export interface SampleThread {
  /** Unique across environments. */
  readonly key: string;
  readonly projectKey: string;
  readonly harnessOf: (providerInstanceId: string) => string;
}

/**
 * One finished or stopped turn. A null measure was not reported or not loaded, which is different
 * from zero and is left out of every aggregate.
 */
export interface TurnSample {
  readonly threadKey: string;
  readonly projectKey: string;
  readonly startedAt: number;
  readonly harness: string;
  readonly model: string;
  readonly effort: string;
  readonly failed: boolean;
  readonly durationMs: number | null;
  readonly tokens: number | null;
  readonly estimatedTokens: boolean;
  /** At least one turn's counts came from R3Code Studio logs. */
  readonly studio: boolean;
  readonly input: number | null;
  readonly cached: number | null;
  readonly speedTokens: number | null;
  readonly speedSeconds: number | null;
  readonly steps: number;
  readonly toolCalls: number;
  readonly failedToolCalls: number;
  readonly reads: number | null;
  readonly repeatedReads: number | null;
  readonly retries: number;
  /** Only from loaded transcript items. */
  readonly verifications: number | null;
  readonly failedVerifications: number | null;
  readonly compactions: number | null;
}

function commandFailed(item: Item) {
  const code = commandStatus(item);
  return (
    item.status === "failed" ||
    (item.type === "command_execution" && item.outputIndicatesFailure === true) ||
    (code !== undefined && code !== 0) ||
    (item.type === "dynamic_tool" &&
      !!item.output &&
      typeof item.output === "object" &&
      "isError" in item.output &&
      item.output.isError === true)
  );
}

const millis = (value: DateTime.Utc) => DateTime.toEpochMillis(value);

/**
 * `records` are the thread's complete runs, attempts, provider turns and execution nodes.
 * `items` is the server's bounded window of recent transcript items, so measures that need them
 * are null for turns the window does not fully hold.
 */
export function turnSamples(
  thread: SampleThread,
  records: Pick<Projection, "runs" | "attempts" | "providerTurns" | "nodes">,
  items: readonly Item[],
  speeds: TurnRecords | null = null,
): TurnSample[] {
  const ordered = items.toSorted((a, b) => a.ordinal - b.ordinal);
  const rows = ordered.map((item) => ({ item }) as unknown as Row);
  const turns = keptProviderTurns({
    providerTurns: records.providerTurns,
    runs: records.runs,
    attempts: records.attempts,
  });

  const runOfTurn = new Map<string, string>();
  for (const attempt of records.attempts) {
    if (attempt.providerTurnId) runOfTurn.set(attempt.providerTurnId, attempt.runId);
  }
  for (const item of ordered) {
    if (item.runId && item.providerTurnId) runOfTurn.set(item.providerTurnId, item.runId);
  }
  // The window is a suffix of the thread, so only its first turn can be cut in half.
  const firstLoaded = ordered.find((item) => item.runId)?.runId;
  const cut = !ordered.some((item) => item.runId === firstLoaded && item.type === "user_message");
  const measured = measureTurns(turns, rows, records.nodes, cut, speeds);

  const itemsOfRun = new Map<string, Item[]>();
  for (const item of ordered) {
    if (!item.runId) continue;
    const list = itemsOfRun.get(item.runId);
    if (list) list.push(item);
    else itemsOfRun.set(item.runId, [item]);
  }

  return records.runs.flatMap((run) => {
    if (!run.startedAt || run.status === "rolled_back") return [];
    if (run.status !== "completed" && run.status !== "failed" && run.status !== "interrupted") {
      return [];
    }
    const own = measured.filter(({ turn }) => runOfTurn.get(turn.id) === run.id);
    const usage = sumUsage(own);
    const reported = <T>(pick: (value: (typeof own)[number]) => T | undefined) =>
      own.length > 0 && own.every((value) => pick(value) !== undefined);
    const outputKnown =
      own.length > 0 &&
      own.every(
        (value) =>
          value.usage?.outputTokens !== undefined || (value.estimated && !value.incomplete),
      );
    const inputKnown = reported((value) => value.usage?.inputTokens);
    const cacheKnown = inputKnown && reported((value) => value.usage?.cachedInputTokens);
    const timed = own.filter((value) => value.seconds !== null);
    const nodes = records.nodes.filter((node) => node.runId === run.id);
    const tools = nodes.filter((node) => node.kind === "tool_call" || node.kind === "subagent");

    const loaded = itemsOfRun.get(run.id);
    const whole =
      loaded !== undefined &&
      !loaded.some((item) => item.deferredWork) &&
      (run.id !== firstLoaded || !cut);
    const reads = whole ? readStats(loaded) : null;
    const checks = whole
      ? loaded.filter(
          (item) =>
            checkKind(shellText(item)) !== null &&
            (commandFailed(item) || commandStatus(item) === 0),
        )
      : null;
    return [
      {
        threadKey: thread.key,
        projectKey: thread.projectKey,
        startedAt: millis(run.startedAt),
        harness: thread.harnessOf(run.providerInstanceId),
        model: own.at(-1)?.turn.model ?? run.modelSelection.model,
        effort:
          getModelSelectionStringOptionValue(run.modelSelection, "reasoningEffort") ??
          getModelSelectionStringOptionValue(run.modelSelection, "effort") ??
          "",
        failed: run.status === "failed",
        durationMs: run.completedAt ? millis(run.completedAt) - millis(run.startedAt) : null,
        tokens: inputKnown && outputKnown ? usage.input! + usage.output : null,
        estimatedTokens: usage.estimated,
        studio: own.some((value) => value.record !== undefined),
        input: cacheKnown ? usage.input : null,
        cached: cacheKnown ? usage.cached : null,
        speedTokens: timed.length ? timed.reduce((sum, value) => sum + value.output, 0) : null,
        speedSeconds: timed.length ? timed.reduce((sum, value) => sum + value.seconds!, 0) : null,
        steps: tools.length + nodes.filter((node) => node.kind === "assistant_message").length,
        toolCalls: tools.length,
        failedToolCalls: tools.filter((node) => node.status === "failed").length,
        reads: reads?.total ?? null,
        repeatedReads: reads?.repeated.size ?? null,
        retries: records.attempts.filter(
          (attempt) =>
            attempt.runId === run.id &&
            (attempt.reason === "retry" || attempt.reason === "provider_recovery"),
        ).length,
        verifications: checks ? checks.length : null,
        failedVerifications: checks ? checks.filter(commandFailed).length : null,
        compactions: whole ? loaded.filter((item) => item.type === "compaction").length : null,
      },
    ];
  });
}

export const METRIC_IDS = [
  "duration",
  "tokens",
  "steps",
  "speed",
  "cache",
  "toolErrors",
  "failedTurns",
  "verified",
  "verifyFailures",
  "repeatReads",
  "retries",
  "compactions",
] as const;
export type MetricId = (typeof METRIC_IDS)[number];

export interface Measure {
  /** Null when no turn in the group has the data. */
  readonly value: number | null;
  /** Turns that have the data. */
  readonly n: number;
}

function median(values: number[]) {
  if (!values.length) return null;
  const sorted = values.toSorted((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

/** `numerator / denominator` over the turns that report both, pooled rather than averaged. */
function ratio(
  samples: readonly TurnSample[],
  pick: (sample: TurnSample) => readonly [number | null, number | null],
  scale: number,
): Measure {
  let top = 0;
  let bottom = 0;
  let n = 0;
  for (const sample of samples) {
    const [a, b] = pick(sample);
    if (a === null || b === null) continue;
    top += a;
    bottom += b;
    n++;
  }
  return { value: bottom ? (top / bottom) * scale : null, n };
}

function middle(
  samples: readonly TurnSample[],
  pick: (sample: TurnSample) => number | null,
): Measure {
  const values = samples.flatMap((sample) => {
    const value = pick(sample);
    return value === null ? [] : [value];
  });
  return { value: median(values), n: values.length };
}

export function measure(samples: readonly TurnSample[], metric: MetricId): Measure {
  switch (metric) {
    case "duration":
      return middle(samples, (s) => s.durationMs);
    case "tokens":
      return middle(samples, (s) => s.tokens);
    case "steps":
      return middle(samples, (s) => s.steps);
    case "speed":
      return ratio(samples, (s) => [s.speedTokens, s.speedSeconds], 1);
    case "cache":
      return ratio(samples, (s) => [s.cached, s.input], 100);
    case "toolErrors":
      return ratio(samples, (s) => [s.failedToolCalls, s.toolCalls], 100);
    case "failedTurns":
      return ratio(samples, (s) => [s.failed ? 1 : 0, 1], 100);
    case "verified":
      return ratio(
        samples,
        (s) => [s.verifications === null ? null : Number(s.verifications > 0), 1],
        100,
      );
    case "verifyFailures":
      return ratio(samples, (s) => [s.failedVerifications, s.verifications], 100);
    case "repeatReads":
      return ratio(samples, (s) => [s.repeatedReads, s.reads], 100);
    case "retries":
      return ratio(samples, (s) => [s.retries, 1], 100);
    case "compactions":
      return ratio(samples, (s) => [s.compactions, 1], 100);
  }
}

export const DIMENSIONS = ["harness", "model", "effort", "project"] as const;
export type Dimension = (typeof DIMENSIONS)[number];

export const dimensionValue = (sample: TurnSample, dimension: Dimension) =>
  dimension === "project" ? sample.projectKey : sample[dimension];

/** Empty strings and nulls do not filter. */
export type Filters = Record<Dimension, string | null> & { from: number | null; to: number | null };

export function filterSamples(samples: readonly TurnSample[], filters: Filters) {
  return samples.filter(
    (sample) =>
      DIMENSIONS.every(
        (dimension) =>
          filters[dimension] === null || dimensionValue(sample, dimension) === filters[dimension],
      ) &&
      (filters.from === null || sample.startedAt >= filters.from) &&
      (filters.to === null || sample.startedAt < filters.to),
  );
}

/** Groups with the most turns first. */
export function groupSamples(samples: readonly TurnSample[], dimension: Dimension) {
  const groups = new Map<string, TurnSample[]>();
  for (const sample of samples) {
    const key = dimensionValue(sample, dimension);
    const group = groups.get(key);
    if (group) group.push(sample);
    else groups.set(key, [sample]);
  }
  return [...groups]
    .map(([key, list]) => ({
      key,
      samples: list,
      threads: new Set(list.map((sample) => sample.threadKey)).size,
    }))
    .toSorted((a, b) => b.samples.length - a.samples.length || a.key.localeCompare(b.key));
}

/** Local calendar buckets, oldest first. Weeks start on Monday. Empty buckets are omitted. */
export function trendBuckets(samples: readonly TurnSample[], unit: "day" | "week" | "month") {
  const buckets = new Map<number, TurnSample[]>();
  for (const sample of samples) {
    const date = new Date(sample.startedAt);
    date.setHours(0, 0, 0, 0);
    if (unit === "month") date.setDate(1);
    if (unit === "week") date.setDate(date.getDate() - ((date.getDay() + 6) % 7));
    const start = date.getTime();
    const bucket = buckets.get(start);
    if (bucket) bucket.push(sample);
    else buckets.set(start, [sample]);
  }
  return [...buckets]
    .toSorted((a, b) => a[0] - b[0])
    .map(([start, list]) => ({ start, samples: list }));
}

export type Terms = ReadonlyMap<string, number>;

const MAX_TERMS = 96;
const STOP = new Set(
  "a an and are as at be but by can do for from has have how i if in into is it its me my no not of on or our please so that the their then there these this to was we were what when which will with you your".split(
    " ",
  ),
);

/** Word counts; scripts written without spaces are split into character pairs. */
export function termsOf(text: string): Terms {
  const counts = new Map<string, number>();
  const add = (term: string) => counts.set(term, (counts.get(term) ?? 0) + 1);
  const words = text
    .toLowerCase()
    .matchAll(
      /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]+|[\p{Script=Hangul}]+|[\p{L}\p{N}_]+/gu,
    );
  for (const [word] of words) {
    if (/^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]/u.test(word)) {
      for (let i = 0; i + 1 < word.length; i++) {
        const pair = word.slice(i, i + 2);
        // Pairs of hiragana are mostly particles and endings.
        if (!/^\p{Script=Hiragana}+$/u.test(pair)) add(pair);
      }
    } else if (word.length > 1 && word.length < 40 && !STOP.has(word)) add(word);
  }
  return counts.size <= MAX_TERMS
    ? counts
    : new Map([...counts].toSorted((a, b) => b[1] - a[1]).slice(0, MAX_TERMS));
}

type Vector = ReadonlyMap<string, number>;

/** Unit-length TF-IDF vectors over the given documents. */
export function tfidf(documents: readonly Terms[]) {
  const frequency = new Map<string, number>();
  for (const terms of documents) {
    for (const term of terms.keys()) frequency.set(term, (frequency.get(term) ?? 0) + 1);
  }
  const vector = (terms: Terms): Vector => {
    const weights = new Map<string, number>();
    let square = 0;
    for (const [term, count] of terms) {
      const found = frequency.get(term) ?? 0;
      const weight = (1 + Math.log(count)) * (Math.log((1 + documents.length) / (1 + found)) + 1);
      weights.set(term, weight);
      square += weight * weight;
    }
    const length = Math.sqrt(square) || 1;
    for (const [term, weight] of weights) weights.set(term, weight / length);
    return weights;
  };
  return { vectors: documents.map(vector), vector };
}

/** Best matches first; documents sharing no term are left out. */
export function rank(query: Vector, vectors: readonly Vector[], limit: number) {
  return vectors
    .map((vector, index) => ({ index, score: cosine(query, vector) }))
    .filter((match) => match.score > 0.01)
    .toSorted((a, b) => b.score - a.score)
    .slice(0, limit);
}

export function cluster(vectors: readonly Vector[], threshold = 0.18) {
  return groupTasks(
    vectors.map((vector) => ({ vector, signature: null })),
    threshold,
  );
}

const TEXT_LIMIT = 20_000;

/** A thread's task text: its title, then what was asked and answered in the loaded window. */
export function threadText(title: string, items: readonly Item[]) {
  let text = title + "\n" + title;
  for (const type of ["user_message", "assistant_message"] as const) {
    for (const item of items) {
      if (text.length >= TEXT_LIMIT) break;
      if (item.type === type) text += "\n" + item.text.slice(0, 2_000);
    }
  }
  return text.slice(0, TEXT_LIMIT);
}
