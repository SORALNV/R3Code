import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { UsageSummary, type UsageSummaryInput } from "@t3tools/contracts/usage";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";
import { useEffect } from "react";
import { readLocalStorageValue, useLocalStorage } from "~/hooks/useLocalStorage";
import { useEnvironmentQueryData, useEnvironmentQueryRefresh } from "~/state/query";
import { readPreparedConnection, usePreparedConnection } from "~/state/session";
import { r3 } from "../r3code/runtime";

const STORAGE_KEY = "r3code.studio.origin";
const PORT = "8454";
/** Until an address is saved, Studio is looked for next to the server. An empty one turns it off. */
const AUTO = "auto";

export function studioOrigin(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname.endsWith(".ts.net") && url.port === PORT
      ? url.origin
      : "";
  } catch {
    return "";
  }
}

export function resolveOrigin(saved: string, serverUrl: string | undefined) {
  if (saved !== AUTO) return studioOrigin(saved);
  if (!serverUrl || !URL.canParse(serverUrl)) return "";
  return studioOrigin("https://" + new URL(serverUrl).hostname + ":" + PORT);
}

export function useStudio(environmentId: ScopedThreadRef["environmentId"] | null) {
  const [saved, save] = useLocalStorage(STORAGE_KEY, AUTO, Schema.String);
  const connection = Option.getOrUndefined(usePreparedConnection(environmentId));
  return [resolveOrigin(saved, connection?.httpBaseUrl), save] as const;
}

export function studioUrl(origin: string, route: string, thread: ScopedThreadRef) {
  if (!r3 || !origin) return "";
  const query = new URLSearchParams({ env: thread.environmentId, q: thread.threadId });
  return origin + route + "?" + query.toString();
}

export class StudioError extends Schema.TaggedError<StudioError>()("StudioError", {
  cause: Schema.Defect(),
}) {}

export async function fetchStudio(url: string, signal: AbortSignal): Promise<unknown> {
  const response = await fetch(url, {
    headers: { "X-R3-Studio": "1" },
    signal,
    credentials: "omit",
    redirect: "error",
    referrerPolicy: "no-referrer",
  });
  if (!response.ok) throw new Error("Studio answered " + response.status);
  return response.json();
}

const Count = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0));
/** What the harness's own records say a provider turn's model calls did. Times are seconds. */
const TurnRecord = Schema.Struct({
  calls: Count,
  /** Tokens. Input includes what was cached. */
  input: Count,
  cached: Count,
  output: Count,
  /** The part of `output` that was seen being written, and how long that took. */
  streamed: Count,
  streaming: Count,
  /** Calls whose wait for the first output is known, and those waits together. */
  waits: Count,
  waited: Count,
});
export type TurnRecord = typeof TurnRecord.Type;
export type TurnRecords = Readonly<Record<string, TurnRecord>>;

const decodeRecords = Schema.decodeUnknownEffect(Schema.Record(Schema.String, TurnRecord));

const readRecords = (url: string) =>
  Effect.tryPromise({
    try: (signal) => fetchStudio(url, signal),
    catch: (cause) => new StudioError({ cause }),
  }).pipe(Effect.timeout(8_000), Effect.flatMap(decodeRecords));

/** Per-turn context overhead estimated from the harness's local session logs. */
const ContextBreakdown = Schema.Struct({
  system: Count,
  tools: Count,
  mcp: Count,
  instructions: Count,
  hooks: Count,
  compaction: Count,
  retained: Count,
});
export type ContextBreakdown = typeof ContextBreakdown.Type;
export type ContextBreakdowns = Readonly<Record<string, ContextBreakdown>>;

const decodeBreakdowns = Schema.decodeUnknownEffect(Schema.Record(Schema.String, ContextBreakdown));

const readBreakdowns = (url: string) =>
  Effect.tryPromise({
    try: (signal) => fetchStudio(url, signal),
    catch: (cause) => new StudioError({ cause }),
  }).pipe(Effect.timeout(8_000), Effect.flatMap(decodeBreakdowns));

/** For one read outside a component. Null when Studio has no answer. */
export function fetchTurnRecords(thread: ScopedThreadRef, signal: AbortSignal) {
  const saved = readLocalStorageValue(STORAGE_KEY, AUTO, Schema.String);
  const server = readPreparedConnection(thread.environmentId)?.httpBaseUrl;
  const url = studioUrl(resolveOrigin(saved, server), "/speed", thread);
  if (!url) return Promise.resolve(null);
  return Effect.runPromise(readRecords(url), { signal }).catch(() => null);
}

const recordsAtom = Atom.family((url: string) =>
  Atom.make(readRecords(url)).pipe(
    Atom.setIdleTTL(5 * 60_000),
    Atom.withLabel("r3code:turn-records"),
  ),
);

const breakdownsAtom = Atom.family((url: string) =>
  Atom.make(readBreakdowns(url)).pipe(
    Atom.setIdleTTL(5 * 60_000),
    Atom.withLabel("r3code:context-breakdowns"),
  ),
);

const decodeUsageSummary = Schema.decodeUnknownEffect(UsageSummary);

const readStudioUsage = (url: string) =>
  Effect.tryPromise({
    try: (signal) => fetchStudio(url, signal),
    catch: (cause) => new StudioError({ cause }),
  }).pipe(Effect.timeout(10_000), Effect.flatMap(decodeUsageSummary));

export function studioUsageUrl(
  environmentId: EnvironmentId,
  serverUrl: string | undefined,
  input: UsageSummaryInput,
): string {
  if (!r3) return "";
  const saved = readLocalStorageValue(STORAGE_KEY, AUTO, Schema.String);
  const origin = resolveOrigin(saved, serverUrl);
  if (!origin) return "";
  const query = new URLSearchParams({
    env: environmentId,
    sinceDay: input.sinceDay,
    untilDay: input.untilDay,
    timeZone: input.timeZone,
    resolution: input.resolution ?? "day",
  });
  if (input.sinceTime) query.set("sinceTime", input.sinceTime);
  if (input.untilTime) query.set("untilTime", input.untilTime);
  return `${origin}/usage?${query.toString()}`;
}

export const studioUsageAtom = Atom.family((url: string) =>
  Atom.make(readStudioUsage(url)).pipe(
    Atom.setIdleTTL(5 * 60_000),
    Atom.withLabel("r3code:studio-usage"),
  ),
);

const InsightGap = Schema.Struct({
  key: Schema.Literals(["short", "medium", "long"]),
  turns: Count,
  medianCostUsd: Schema.Finite,
  cacheWriteShare: Schema.Finite,
});
const InsightThread = Schema.Struct({
  threadId: Schema.String,
  title: Schema.String,
  provider: Schema.String,
  turns: Count,
  costUsd: Schema.Finite,
  cacheWriteUsd: Schema.Finite,
  cacheWriteShare: Schema.Finite,
});
const InsightCompactionCluster = Schema.Struct({
  threadId: Schema.String,
  title: Schema.String,
  count: Count,
  startedAt: Schema.String,
  completedAt: Schema.NullOr(Schema.String),
});
const StudioInsights = Schema.Struct({
  turns: Count,
  threads: Count,
  costUsd: Schema.Finite,
  cacheWriteUsd: Schema.Finite,
  cacheReadUsd: Schema.Finite,
  unpricedTurns: Count,
  idleGaps: Schema.Array(InsightGap),
  topThreads: Schema.Array(InsightThread),
  compactions: Schema.Struct({
    count: Count,
    durationMs: Count,
    reducedTokens: Count,
    clusters: Schema.Array(InsightCompactionCluster),
  }),
});
export type StudioInsights = typeof StudioInsights.Type;

const decodeStudioInsights = Schema.decodeUnknownEffect(StudioInsights);

const readStudioInsights = (url: string) =>
  url === ""
    ? Effect.succeed(null)
    : Effect.tryPromise({
        try: (signal) => fetchStudio(url, signal),
        catch: (cause) => new StudioError({ cause }),
      }).pipe(Effect.timeout(8_000), Effect.flatMap(decodeStudioInsights));

export function studioInsightsUrl(
  environmentId: EnvironmentId,
  serverUrl: string | undefined,
  input: UsageSummaryInput,
): string {
  if (!r3) return "";
  const saved = readLocalStorageValue(STORAGE_KEY, AUTO, Schema.String);
  const origin = resolveOrigin(saved, serverUrl);
  if (!origin) return "";
  const query = new URLSearchParams({
    env: environmentId,
    sinceDay: input.sinceDay,
    untilDay: input.untilDay,
    timeZone: input.timeZone,
    resolution: input.resolution ?? "day",
  });
  if (input.sinceTime) query.set("sinceTime", input.sinceTime);
  if (input.untilTime) query.set("untilTime", input.untilTime);
  return `${origin}/insights?${query.toString()}`;
}

export const studioInsightsAtom = Atom.family((url: string) =>
  Atom.make(readStudioInsights(url)).pipe(
    Atom.setIdleTTL(5 * 60_000),
    Atom.withLabel("r3code:studio-insights"),
  ),
);

const LIVE_MS = 5_000;
// Some harnesses write a call down only after T3 has closed the turn.
const SETTLE_MS = 3_000;

/** The thread's turn records, read again as its turns run and finish. Null without Studio. */
export function useTurnRecords(thread: ScopedThreadRef, running: boolean) {
  const [origin] = useStudio(thread.environmentId);
  const url = studioUrl(origin, "/speed", thread);
  const atom = url ? recordsAtom(url) : null;
  const { refresh } = useEnvironmentQueryRefresh(atom);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Studio cannot push, so a running turn is read on a timer.
  useEffect(() => {
    if (!url) return;
    const read = () => {
      if (document.visibilityState === "visible") refresh();
    };
    read();
    const timer = running ? setInterval(read, LIVE_MS) : setTimeout(read, SETTLE_MS);
    return () => clearInterval(timer);
  }, [url, running, refresh]);
  return useEnvironmentQueryData(atom);
}

/** The thread's per-turn context overhead breakdowns from Studio logs. Null without Studio. */
export function useContextBreakdowns(thread: ScopedThreadRef, running: boolean) {
  const [origin] = useStudio(thread.environmentId);
  const url = studioUrl(origin, "/context", thread);
  const atom = url ? breakdownsAtom(url) : null;
  const { refresh } = useEnvironmentQueryRefresh(atom);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Studio cannot push, so a running turn is read on a timer.
  useEffect(() => {
    if (!url) return;
    const read = () => {
      if (document.visibilityState === "visible") refresh();
    };
    read();
    const timer = running ? setInterval(read, LIVE_MS) : setTimeout(read, SETTLE_MS);
    return () => clearInterval(timer);
  }, [url, running, refresh]);
  return useEnvironmentQueryData(atom);
}
