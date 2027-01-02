import { CommandId, MessageId, RunId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2Command,
  OrchestrationV2ThreadProjection,
} from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as UsageLimitSources from "../usage/UsageLimitSources.ts";
import { pausedProviders, type PausedProvider } from "./usageLimitPause.ts";
import {
  loadUsageLimitPauseState,
  saveUsageLimitPauseState,
  USAGE_LIMIT_PAUSE_STATE_FILE,
  type PausedThread,
} from "./usageLimitPauseState.ts";

const activeRunStatuses = new Set(["preparing", "starting", "running", "waiting"]);

type ProjectionReadResult =
  | { readonly status: "ok"; readonly projection: OrchestrationV2ThreadProjection }
  | { readonly status: "missing" }
  | { readonly status: "failed" };

const makeSweep = Effect.gen(function* () {
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const settings = yield* ServerSettings.ServerSettingsService;
  const config = yield* ServerConfig.ServerConfig;
  const path = yield* Path.Path;
  const registry = yield* Effect.serviceOption(ProviderRegistry.ProviderRegistry);
  const sources = yield* Effect.serviceOption(UsageLimitSources.UsageLimitSources);
  const statePath = path.join(config.stateDir, USAGE_LIMIT_PAUSE_STATE_FILE);
  const pausedThreads = new Map<ThreadId, PausedThread>();
  const ignoreBefore = new Map<string, number>();
  let stateLoaded = false;
  let dirty = false;

  const persist = Effect.fn("UsageLimitPauseWorker.persist")(function* () {
    yield* saveUsageLimitPauseState(statePath, { pausedThreads, ignoreBefore }).pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          dirty = false;
        }),
      ),
      Effect.catchCause((cause) =>
        Effect.logWarning("orchestration-v2.usage-limit-pause.state-write-failed", {
          statePath,
          cause,
        }),
      ),
    );
  });

  const loadState = Effect.gen(function* () {
    if (stateLoaded) return true;
    const loaded = yield* loadUsageLimitPauseState(statePath).pipe(
      Effect.map((state) => ({ ok: true as const, state })),
      Effect.catchCause((cause) =>
        Effect.logWarning("orchestration-v2.usage-limit-pause.state-read-failed", {
          statePath,
          cause,
        }).pipe(Effect.as({ ok: false as const })),
      ),
    );
    if (!loaded.ok) return false;
    for (const [threadId, tracked] of loaded.state.pausedThreads) {
      pausedThreads.set(threadId, tracked);
    }
    for (const [instanceId, ms] of loaded.state.ignoreBefore) {
      ignoreBefore.set(instanceId, ms);
    }
    stateLoaded = true;
    return true;
  });

  const readProviders = Option.isSome(registry)
    ? registry.value.getProviders.pipe(
        Effect.map((providers) => ({ ok: true as const, providers })),
        Effect.catchCause((cause) =>
          Effect.logWarning("orchestration-v2.usage-limit-pause.providers-read-failed", {
            cause,
          }).pipe(Effect.as({ ok: false as const })),
        ),
      )
    : Effect.succeed({ ok: true as const, providers: [] as const });
  const readSources = Option.isSome(sources)
    ? sources.value.current.pipe(
        Effect.map((current) => ({ ok: true as const, sources: current })),
        Effect.catchCause((cause) =>
          Effect.logWarning("orchestration-v2.usage-limit-pause.sources-read-failed", {
            cause,
          }).pipe(Effect.as({ ok: false as const })),
        ),
      )
    : Effect.succeed({ ok: true as const, sources: [] as const });

  const dispatch = (
    command: Extract<OrchestrationV2Command, { readonly threadId: ThreadId }>,
    label: string,
  ) =>
    threads.dispatch(command).pipe(
      Effect.as(true),
      Effect.catchCause((cause) =>
        Effect.logWarning(`orchestration-v2.usage-limit-pause.${label}-failed`, {
          threadId: command.threadId,
          cause,
        }).pipe(Effect.as(false)),
      ),
    );

  const readProjection = (threadId: ThreadId): Effect.Effect<ProjectionReadResult> =>
    projections.getThreadProjection(threadId).pipe(
      Effect.map((projection) => ({ status: "ok" as const, projection })),
      Effect.catchTags({
        ProjectionStoreThreadNotFoundError: () => Effect.succeed({ status: "missing" as const }),
      }),
      Effect.catchCause((cause) =>
        Effect.logWarning("orchestration-v2.usage-limit-pause.projection-read-failed", {
          threadId,
          cause,
        }).pipe(Effect.as({ status: "failed" as const })),
      ),
    );

  return Effect.fn("UsageLimitPauseWorker.sweep")(function* () {
    if (!(yield* loadState)) return;
    if (dirty) yield* persist();

    const now = yield* DateTime.now;
    const nowMs = DateTime.toEpochMillis(now);
    const preferences = yield* settings.getSettings.pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("orchestration-v2.usage-limit-pause.settings-read-failed", {
          cause,
        }).pipe(Effect.as(null)),
      ),
    );
    if (preferences === null) return;
    const thresholdPercent = Math.max(
      0,
      Math.min(100, preferences.usageLimitPauseThresholdPercent ?? 10),
    );
    const enabled = preferences.usageLimitPauseEnabled !== false && thresholdPercent > 0;

    // Turning off the feature must never dispatch a delayed continuation.
    if (!enabled) {
      if (pausedThreads.size) {
        pausedThreads.clear();
        dirty = true;
        yield* persist();
      }
      return;
    }
    const providersRead = yield* readProviders;
    const sourcesRead = yield* readSources;
    // A failed reading leaves usage unknown; keep tracked pauses untouched until a later sweep.
    if (!providersRead.ok || !sourcesRead.ok) return;
    const paused: Map<string, PausedProvider> = pausedProviders({
      providers: providersRead.providers,
      sources: sourcesRead.sources,
      thresholdPercent,
      nowMs,
      ignoreBefore,
    });

    // Release threads whose pause has ended (or that the user resumed meanwhile).
    for (const [threadId, tracked] of pausedThreads) {
      const read = yield* readProjection(threadId);
      if (read.status === "failed") continue;
      if (read.status === "missing") {
        pausedThreads.delete(threadId);
        dirty = true;
        continue;
      }
      const projection = read.projection;
      if (
        String(projection.thread.id) !== String(threadId) ||
        projection.thread.archivedAt !== null ||
        projection.thread.deletedAt !== null
      ) {
        pausedThreads.delete(threadId);
        dirty = true;
        continue;
      }
      // Pending approvals are never bypassed or allowed to drop the pause record.
      if (projection.runtimeRequests.some((request) => request.status === "pending")) continue;
      const activeRuns = projection.runs.filter((run) => activeRunStatuses.has(run.status));
      if (activeRuns.length > 0) {
        // Keep a tracked run that is still settling its stop; another active run means the user moved on.
        if (activeRuns.some((run) => String(run.id) !== tracked.stoppedRunId)) {
          pausedThreads.delete(threadId);
          dirty = true;
        }
        continue;
      }
      const latest = projection.runs
        .filter(
          (run) =>
            run.status !== "queued" && !(run.status === "cancelled" && run.startedAt === null),
        )
        .toSorted((left, right) => left.ordinal - right.ordinal)
        .at(-1);
      const threadProvider = projection.thread.providerInstanceId;
      if (
        latest === undefined ||
        String(latest.id) !== tracked.stoppedRunId ||
        latest.status !== "interrupted" ||
        String(latest.providerInstanceId) !== tracked.providerInstanceId ||
        (threadProvider !== undefined && String(threadProvider) !== tracked.providerInstanceId)
      ) {
        pausedThreads.delete(threadId);
        dirty = true;
        continue;
      }
      const stillLow = paused.get(tracked.providerInstanceId);
      if (nowMs < tracked.resetAtMs || stillLow !== undefined) continue;
      if (!preferences.autoResumeLimitedThreads) {
        pausedThreads.delete(threadId);
        ignoreBefore.set(
          tracked.providerInstanceId,
          Math.max(ignoreBefore.get(tracked.providerInstanceId) ?? 0, nowMs),
        );
        dirty = true;
        continue;
      }
      const identity = `${threadId}:${tracked.providerInstanceId}:${tracked.stoppedRunId}:${tracked.resetAtMs}`;
      const queued = projection.runs.some((run) => run.status === "queued");
      const resumed = queued
        ? yield* dispatch(
            {
              type: "queue.resume",
              commandId: CommandId.make(`usage-pause-resume:${identity}`),
              threadId,
            },
            "resume-queue",
          )
        : yield* dispatch(
            {
              type: "message.dispatch",
              commandId: CommandId.make(`usage-pause-resume:${identity}`),
              threadId,
              messageId: MessageId.make(`usage-pause-resume:${identity}`),
              manualContinuationOfRunId: RunId.make(latest.id),
              text: "Continue where you left off.",
              attachments: [],
              dispatchMode: { type: "start_immediately" },
              createdBy: "agent",
              creationSource: "server",
            },
            "resume-thread",
          );
      if (!resumed) continue;
      pausedThreads.delete(threadId);
      // Ignore a reading captured before this pause ended so stale usage cannot re-pause at once.
      ignoreBefore.set(
        tracked.providerInstanceId,
        Math.max(ignoreBefore.get(tracked.providerInstanceId) ?? 0, nowMs),
      );
      dirty = true;
    }
    if (dirty) yield* persist();

    if (paused.size === 0) return;
    const indexResult = yield* projections.listActiveShellIndex().pipe(
      Effect.map((index) => ({ ok: true as const, index })),
      Effect.catchCause((cause) =>
        Effect.logWarning("orchestration-v2.usage-limit-pause.index-read-failed", { cause }).pipe(
          Effect.as({ ok: false as const }),
        ),
      ),
    );
    if (!indexResult.ok) return;
    for (const entry of indexResult.index) {
      if (!entry.mayBeLive) continue;
      if (pausedThreads.has(entry.id)) continue;
      const read = yield* readProjection(entry.id);
      if (read.status !== "ok") continue;
      const projection = read.projection;
      if (
        String(projection.thread.id) !== String(entry.id) ||
        projection.thread.archivedAt !== null ||
        projection.thread.deletedAt !== null
      ) {
        continue;
      }
      if (projection.runtimeRequests.some((request) => request.status === "pending")) continue;
      const active = projection.runs.findLast((run) => activeRunStatuses.has(run.status));
      if (active === undefined) continue;
      const provider = paused.get(String(active.providerInstanceId));
      if (provider === undefined) continue;
      const remaining = Math.round(provider.remainingPercent);
      const stopped = yield* dispatch(
        {
          // Bind to the observed run. A newer turn may already have replaced it.
          type: "run.interrupt",
          runId: active.id,
          holdQueue: true,
          commandId: CommandId.make(
            `usage-pause-stop:${entry.id}:${active.id}:${provider.resetAtMs}`,
          ),
          threadId: entry.id,
          reason: `Paused: ${provider.label} 5-hour limit has ${remaining}% remaining (pause threshold ${provider.thresholdPercent}%).`,
        },
        "stop",
      );
      if (!stopped) continue;
      pausedThreads.set(entry.id, {
        providerInstanceId: provider.instanceId,
        resetAtMs: provider.resetAtMs,
        stoppedRunId: String(active.id),
      });
      dirty = true;
      yield* persist();
    }
  });
});

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const sweep = yield* makeSweep;
    const scheduler = yield* Scheduler.Scheduler;
    yield* scheduler.register("usage-limit-pause", sweep());
  }),
);
