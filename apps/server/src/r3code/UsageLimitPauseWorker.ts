import { CommandId, MessageId, RunId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2Command,
  OrchestrationV2ThreadProjection,
} from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as UsageLimitSources from "../usage/UsageLimitSources.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import { pausedProviders, type PausedProvider } from "./usageLimitPause.ts";

interface PausedThread {
  readonly providerInstanceId: string;
  readonly resetAtMs: number;
  readonly stoppedRunId: string;
}

const activeRunStatuses = new Set(["preparing", "starting", "running", "waiting"]);

const makeSweep = Effect.gen(function* () {
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const settings = yield* ServerSettings.ServerSettingsService;
  const registry = yield* Effect.serviceOption(ProviderRegistry.ProviderRegistry);
  const sources = yield* Effect.serviceOption(UsageLimitSources.UsageLimitSources);
  const pausedThreads = new Map<ThreadId, PausedThread>();
  const ignoreBefore = new Map<string, number>();

  const readProviders = Option.isSome(registry)
    ? registry.value.getProviders.pipe(Effect.orElseSucceed(() => [] as const))
    : Effect.succeed([] as const);
  const readSources = Option.isSome(sources)
    ? sources.value.current.pipe(Effect.orElseSucceed(() => [] as const))
    : Effect.succeed([] as const);

  const dispatch = (
    command: Extract<OrchestrationV2Command, { readonly threadId: ThreadId }>,
    label: string,
  ) =>
    threads.dispatch(command).pipe(
      Effect.asVoid,
      Effect.catchCause((cause) =>
        Effect.logWarning(`orchestration-v2.usage-limit-pause.${label}-failed`, {
          threadId: command.threadId,
          cause,
        }),
      ),
    );

  const resume = Effect.fn("UsageLimitPauseWorker.resume")(function* (
    threadId: ThreadId,
    tracked: PausedThread,
    projection: OrchestrationV2ThreadProjection,
  ) {
    if (
      projection.thread.archivedAt !== null ||
      projection.thread.deletedAt !== null ||
      projection.runtimeRequests.some((request) => request.status === "pending") ||
      projection.runs.some((run) => activeRunStatuses.has(run.status))
    ) {
      return;
    }
    const queued = projection.runs.some((run) => run.status === "queued");
    if (queued) {
      yield* dispatch(
        {
          type: "queue.resume",
          commandId: CommandId.make(`usage-pause-resume:${threadId}:${tracked.resetAtMs}`),
          threadId,
        },
        "resume-queue",
      );
      return;
    }
    const latest = projection.runs
      .filter((run) => run.startedAt !== null)
      .toSorted((left, right) => left.ordinal - right.ordinal)
      .at(-1);
    if (latest?.id !== tracked.stoppedRunId || latest.status !== "interrupted") return;
    const identity = `${threadId}:${tracked.stoppedRunId}:${tracked.resetAtMs}`;
    yield* dispatch(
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
  });

  return Effect.fn("UsageLimitPauseWorker.sweep")(function* () {
    const now = yield* DateTime.now;
    const nowMs = DateTime.toEpochMillis(now);
    const preferences = yield* settings.getSettings;
    const thresholdPercent = Math.max(
      0,
      Math.min(100, preferences.usageLimitPauseThresholdPercent ?? 10),
    );
    const enabled = preferences.usageLimitPauseEnabled !== false && thresholdPercent > 0;
    const paused: Map<string, PausedProvider> = enabled
      ? pausedProviders({
          providers: yield* readProviders,
          sources: yield* readSources,
          thresholdPercent,
          nowMs,
          ignoreBefore,
        })
      : new Map();

    // Release threads whose pause has ended (or that the user resumed meanwhile).
    for (const [threadId, tracked] of pausedThreads) {
      const projection = yield* projections
        .getThreadProjection(threadId)
        .pipe(Effect.orElseSucceed(() => null));
      if (projection === null) {
        pausedThreads.delete(threadId);
        continue;
      }
      if (
        projection.thread.archivedAt !== null ||
        projection.thread.deletedAt !== null ||
        projection.runs.some((run) => activeRunStatuses.has(run.status))
      ) {
        pausedThreads.delete(threadId);
        continue;
      }
      const stillLow = paused.get(tracked.providerInstanceId);
      if (stillLow !== undefined && nowMs < tracked.resetAtMs) continue;
      if (preferences.autoResumeLimitedThreads) {
        yield* resume(threadId, tracked, projection);
      }
      // Ignore a reading captured before this pause ended so stale usage cannot re-pause at once.
      ignoreBefore.set(
        tracked.providerInstanceId,
        Math.max(ignoreBefore.get(tracked.providerInstanceId) ?? 0, nowMs),
      );
      pausedThreads.delete(threadId);
    }

    if (paused.size === 0) return;
    const index = yield* projections.listActiveShellIndex().pipe(Effect.orElseSucceed(() => []));
    for (const entry of index) {
      if (!entry.mayBeLive) continue;
      const projection = yield* projections
        .getThreadProjection(entry.id)
        .pipe(Effect.orElseSucceed(() => null));
      if (
        projection === null ||
        projection.thread.archivedAt !== null ||
        projection.thread.deletedAt !== null
      ) {
        continue;
      }
      const active = projection.runs.findLast((run) => activeRunStatuses.has(run.status));
      if (!active) continue;
      const provider = paused.get(String(active.providerInstanceId));
      if (!provider) continue;
      if (pausedThreads.has(entry.id)) continue;
      const remaining = Math.round(provider.remainingPercent);
      yield* dispatch(
        {
          type: "thread.stop",
          commandId: CommandId.make(
            `usage-pause-stop:${entry.id}:${active.id}:${provider.resetAtMs}`,
          ),
          threadId: entry.id,
          reason: `Paused: ${provider.label} 5-hour limit has ${remaining}% remaining (pause threshold ${provider.thresholdPercent}%).`,
        },
        "stop",
      );
      pausedThreads.set(entry.id, {
        providerInstanceId: provider.instanceId,
        resetAtMs: provider.resetAtMs,
        stoppedRunId: String(active.id),
      });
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
