import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { UsageSummary, type UsageSummaryInput } from "@t3tools/contracts/usage";
import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";
import { useEffect } from "react";
import { readLocalStorageValue, useLocalStorage } from "~/hooks/useLocalStorage";
import { useEnvironmentQuery } from "~/state/query";
import { readPreparedConnection, usePreparedConnection } from "~/state/session";
import { r3 } from "../r3code/runtime";

const STORAGE_KEY = "r3code.studio.origin";
const ORIGINS_STORAGE_KEY = "r3code.studio.origins";
const PORT = "8454";
/** Until an address is saved, Studio is looked for next to the server. An empty one turns it off. */
export const STUDIO_AUTO = "auto";
const AUTO = STUDIO_AUTO;
const StudioOrigins = Schema.Record(Schema.String, Schema.String);
type StudioOrigins = typeof StudioOrigins.Type;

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

export function normalizeStudioSetting(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed === AUTO) return AUTO;
  if (trimmed === "") return "";
  return studioOrigin(trimmed) || null;
}

export type StudioSettingState =
  | { readonly state: "disabled"; readonly origin: ""; readonly automatic: false }
  | { readonly state: "invalid"; readonly origin: ""; readonly automatic: false }
  | { readonly state: "t3-connect"; readonly origin: ""; readonly automatic: true }
  | { readonly state: "unavailable"; readonly origin: ""; readonly automatic: true }
  | { readonly state: "configured"; readonly origin: string; readonly automatic: boolean };

function viaT3Connect(
  connection: { readonly target: { readonly _tag: string } } | null | undefined,
) {
  return connection?.target._tag === "RelayConnectionTarget";
}

export function resolveStudioSetting(
  saved: string,
  serverUrl: string | undefined,
  t3Connect = false,
): StudioSettingState {
  const setting = normalizeStudioSetting(saved);
  if (setting === "") return { state: "disabled", origin: "", automatic: false };
  if (setting === null) return { state: "invalid", origin: "", automatic: false };
  if (setting !== AUTO) return { state: "configured", origin: setting, automatic: false };
  if (t3Connect) return { state: "t3-connect", origin: "", automatic: true };
  const origin = resolveOrigin(AUTO, serverUrl);
  return origin
    ? { state: "configured", origin, automatic: true }
    : { state: "unavailable", origin: "", automatic: true };
}

function readStudioOrigins(): StudioOrigins {
  return readLocalStorageValue(ORIGINS_STORAGE_KEY, {}, StudioOrigins);
}

function readLegacyStudioSetting(): string {
  return readLocalStorageValue(STORAGE_KEY, AUTO, Schema.String);
}

export function readStudioSetting(environmentId: EnvironmentId | null): string {
  if (environmentId !== null) {
    const origins = readStudioOrigins();
    if (Object.hasOwn(origins, environmentId)) return origins[environmentId]!;
  }
  return readLegacyStudioSetting();
}

function useStudioSetting(environmentId: ScopedThreadRef["environmentId"] | null) {
  const [origins, setOrigins] = useLocalStorage(ORIGINS_STORAGE_KEY, {}, StudioOrigins);
  const [legacy, setLegacy] = useLocalStorage(STORAGE_KEY, AUTO, Schema.String);
  const connection = Option.getOrUndefined(usePreparedConnection(environmentId));
  const setting =
    environmentId !== null && Object.hasOwn(origins, environmentId)
      ? origins[environmentId]!
      : legacy;
  const resolved = resolveStudioSetting(setting, connection?.httpBaseUrl, viaT3Connect(connection));
  const save = (value: string) => {
    const normalized = normalizeStudioSetting(value);
    if (normalized === null) return;
    if (environmentId === null) setLegacy(normalized);
    else setOrigins((current) => ({ ...current, [environmentId]: normalized }));
  };
  return { setting, resolved, origin: resolved.origin, save };
}

export function useStudio(environmentId: ScopedThreadRef["environmentId"] | null) {
  const { origin, save } = useStudioSetting(environmentId);
  return [origin, save] as const;
}

export class StudioError extends Schema.TaggedError<StudioError>()("StudioError", {
  cause: Schema.Defect(),
}) {}

const StudioHealthSchema = Schema.Struct({ version: Schema.String });
const decodeStudioHealth = Schema.decodeUnknownSync(StudioHealthSchema);

export interface StudioHealth {
  /** Null when an older Studio answers the health route with 404. */
  readonly version: string | null;
}

export async function fetchStudioHealth(
  origin: string,
  signal: AbortSignal,
): Promise<StudioHealth> {
  const response = await fetch(origin + "/health", {
    headers: { "X-R3-Studio": "1" },
    signal,
    credentials: "omit",
    redirect: "error",
    referrerPolicy: "no-referrer",
    cache: "no-store",
  });
  if (response.status === 404) return { version: null };
  if (!response.ok) throw new Error("Studio health answered " + response.status);
  return { version: decodeStudioHealth(await response.json()).version };
}

const readStudioHealth = (origin: string) =>
  origin === ""
    ? Effect.succeed<StudioHealth | null>(null)
    : Effect.tryPromise({
        try: (signal) => fetchStudioHealth(origin, signal),
        catch: (cause) => new StudioError({ cause }),
      }).pipe(Effect.timeout(5_000));

export const studioHealthAtom = Atom.family((origin: string) =>
  Atom.make(readStudioHealth(origin)).pipe(
    Atom.setIdleTTL(60_000),
    Atom.withLabel("r3code:studio-health"),
  ),
);

export type StudioStatusState =
  | "disabled"
  | "invalid"
  | "t3-connect"
  | "unavailable"
  | "checking"
  | "reachable"
  | "unreachable";

export interface StudioStatus {
  readonly state: StudioStatusState;
  readonly origin: string;
  readonly version: string | null;
}

export function useStudioStatus(environmentId: ScopedThreadRef["environmentId"] | null) {
  const studio = useStudioSetting(environmentId);
  const supported = r3 !== null;
  const healthOrigin =
    supported && studio.resolved.state === "configured" ? studio.resolved.origin : "";
  const result = useAtomValue(studioHealthAtom(healthOrigin));
  const refreshHealth = useAtomRefresh(studioHealthAtom(healthOrigin));
  let status: StudioStatus;
  if (studio.resolved.state !== "configured") {
    status = { state: studio.resolved.state, origin: "", version: null };
  } else if (!supported) {
    status = { state: "unavailable", origin: "", version: null };
  } else if (result._tag === "Failure") {
    status = { state: "unreachable", origin: studio.resolved.origin, version: null };
  } else {
    const health = AsyncResult.getOrElse(result, () => null);
    status = health
      ? { state: "reachable", origin: studio.resolved.origin, version: health.version }
      : { state: "checking", origin: studio.resolved.origin, version: null };
  }
  return { ...studio, status, refreshHealth, supported };
}

export function studioUrl(origin: string, route: string, thread: ScopedThreadRef) {
  if (!r3 || !origin) return "";
  const query = new URLSearchParams({ env: thread.environmentId, q: thread.threadId });
  return origin + route + "?" + query.toString();
}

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

function studioOriginFor(environmentId: EnvironmentId, serverUrl: string | undefined) {
  const connection = readPreparedConnection(environmentId);
  return resolveStudioSetting(readStudioSetting(environmentId), serverUrl, viaT3Connect(connection))
    .origin;
}

/** For one read outside a component. Null when Studio has no answer. */
export function fetchTurnRecords(thread: ScopedThreadRef, signal: AbortSignal) {
  const connection = readPreparedConnection(thread.environmentId);
  const origin = studioOriginFor(thread.environmentId, connection?.httpBaseUrl);
  const url = studioUrl(origin, "/speed", thread);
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

function studioQueryUrl(
  route: string,
  environmentId: EnvironmentId,
  serverUrl: string | undefined,
  input: UsageSummaryInput,
): string {
  if (!r3) return "";
  const origin = studioOriginFor(environmentId, serverUrl);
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
  return `${origin}${route}?${query.toString()}`;
}

export function studioUsageUrl(
  environmentId: EnvironmentId,
  serverUrl: string | undefined,
  input: UsageSummaryInput,
): string {
  return studioQueryUrl("/usage", environmentId, serverUrl, input);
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
  return studioQueryUrl("/insights", environmentId, serverUrl, input);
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

// The telemetry bar and a visible analysis view can subscribe to the same atom.
// Share one refresh clock per URL and stop it when neither view is mounted.
const activePolls = new Map<string, { listeners: Map<() => void, boolean>; stop: () => void }>();

function useStudioRefresh(url: string, running: boolean, refresh: () => void) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Synchronize the visible subscribers with their Studio refresh timer.
  useEffect(() => {
    if (!url) return;
    let poll = activePolls.get(url);
    if (!poll) {
      const listeners = new Map<() => void, boolean>();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const read = () => {
        clearTimeout(timer);
        if (document.visibilityState !== "visible") return;
        listeners.keys().next().value?.();
        if ([...listeners.values()].some(Boolean)) timer = setTimeout(read, LIVE_MS);
      };
      const stop = () => {
        clearTimeout(timer);
        document.removeEventListener("visibilitychange", read);
      };
      document.addEventListener("visibilitychange", read);
      timer = setTimeout(read, running ? LIVE_MS : SETTLE_MS);
      poll = { listeners, stop };
      activePolls.set(url, poll);
    }
    const listener = () => refresh();
    poll.listeners.set(listener, running);
    return () => {
      poll.listeners.delete(listener);
      if (!poll.listeners.size) {
        poll.stop();
        activePolls.delete(url);
      }
    };
  }, [url, running, refresh]);
}

/** The thread's turn records, read again as its turns run and finish. Null without Studio. */
export function useTurnRecords(thread: ScopedThreadRef, running: boolean) {
  const studio = useStudioStatus(thread.environmentId);
  const url =
    studio.status.state === "reachable" ? studioUrl(studio.status.origin, "/speed", thread) : "";
  const atom = url ? recordsAtom(url) : null;
  const query = useEnvironmentQuery(atom);
  useStudioRefresh(query.error === null ? url : "", running, query.refresh);
  return query.data;
}

/** The thread's per-turn context overhead breakdowns from Studio logs. Null without Studio. */
export function useContextBreakdowns(thread: ScopedThreadRef, running: boolean) {
  const studio = useStudioStatus(thread.environmentId);
  const url =
    studio.status.state === "reachable" ? studioUrl(studio.status.origin, "/context", thread) : "";
  const atom = url ? breakdownsAtom(url) : null;
  const query = useEnvironmentQuery(atom);
  useStudioRefresh(query.error === null ? url : "", running, query.refresh);
  return query.data;
}
