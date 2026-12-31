import { assert, describe, it } from "@effect/vitest";
import { MessageId, ProjectId, ThreadId, type CommandId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as UsageLimitPauseWorker from "./UsageLimitPauseWorker.ts";

const startMs = Date.parse("2026-12-31T06:00:00.000Z");
const resetAt = "2026-12-31T06:01:00.000Z";

describe("UsageLimitPauseWorker", () => {
  it.effect("stops an active turn at the threshold and resumes it after reset", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(startMs);
      const threadId = ThreadId.make("thread:pause-test");
      const runId = "run:pause-test";
      const commands: Array<{ readonly type: string; readonly commandId: CommandId }> = [];
      let runStatus = "running";
      const projection = () => ({
        thread: {
          id: threadId,
          projectId: ProjectId.make("project:pause-test"),
          archivedAt: null,
          deletedAt: null,
          runtimeRequests: [],
          lineage: { rootThreadId: threadId, relationshipToParent: "root" },
        },
        runs: [
          {
            id: runId,
            ordinal: 1,
            status: runStatus,
            startedAt: DateTime.makeUnsafe(startMs),
            completedAt: null,
            providerInstanceId: "dsh_nexus",
            modelSelection: { instanceId: "dsh_nexus", model: "model" },
          },
        ],
        runtimeRequests: [],
        providerThreads: [],
        providerTurns: [],
        attempts: [],
        messages: [],
        turnItems: [],
        subagents: [],
        plans: [],
        checkpoints: [],
        checkpointScopes: [],
        contextHandoffs: [],
        contextTransfers: [],
      });
      const provider = {
        instanceId: ProviderInstanceId.make("dsh_nexus"),
        driver: ProviderDriverKind.make("acpRegistry"),
        displayName: "DeepSeek Harness (Nexus)",
        enabled: true,
        usageLimits: {
          checkedAt: "2026-12-31T05:59:30.000Z",
          windows: [
            {
              id: "nexus-session",
              kind: "session",
              label: "5-hour",
              usedPercent: 95,
              resetsAt: resetAt,
            },
          ],
        },
      } as unknown as ServerProvider;

      const registry = Layer.succeed(
        ProviderRegistry.ProviderRegistry,
        ProviderRegistry.ProviderRegistry.of({
          getProviders: Effect.succeed([provider as ServerProvider]),
        } as never),
      );
      const threads = Layer.succeed(
        ThreadManagement.ThreadManagementService,
        ThreadManagement.ThreadManagementService.of({
          dispatch: (command: { readonly type: string; readonly commandId: CommandId }) =>
            Effect.sync(() => {
              commands.push(command);
              if (command.type === "thread.stop") runStatus = "interrupted";
              return { sequence: commands.length, storedEvents: [] };
            }),
        } as never),
      );
      const projections = Layer.succeed(
        ProjectionStore.ProjectionStoreV2,
        ProjectionStore.ProjectionStoreV2.of({
          listActiveShellIndex: () =>
            Effect.succeed([
              {
                id: threadId,
                projectId: ProjectId.make("project:pause-test"),
                lineage: { rootThreadId: threadId, relationshipToParent: "root" },
                mayBeLive: true,
              },
            ]),
          getThreadProjection: () => Effect.succeed(projection() as never),
        } as never),
      );
      const sweeps = new Map<string, Effect.Effect<void>>();
      const scheduler = Layer.succeed(Scheduler.Scheduler, {
        register: <E, R>(name: string, work: Effect.Effect<void, E, R>) =>
          Effect.gen(function* () {
            const context = yield* Effect.context<R>();
            sweeps.set(name, work.pipe(Effect.provideContext(context), Effect.orDie));
          }),
      } as never);
      const settings = ServerSettings.layerTest({
        usageLimitPauseEnabled: true,
        usageLimitPauseThresholdPercent: 10,
        autoResumeLimitedThreads: true,
      });
      const layer = UsageLimitPauseWorker.layer.pipe(
        Layer.provide(Layer.mergeAll(registry, threads, projections, scheduler, settings)),
      );
      yield* Layer.build(layer);
      const sweep = sweeps.get("usage-limit-pause");
      assert.isDefined(sweep);

      yield* sweep!;
      assert.equal(commands.length, 1);
      assert.equal(commands[0]?.type, "thread.stop");
      assert.equal(runStatus, "interrupted");

      yield* TestClock.adjust("61 seconds");
      yield* sweep!;
      assert.equal(commands.length, 2);
      assert.equal(commands[1]?.type, "message.dispatch");
      const message = commands[1] as unknown as {
        readonly messageId: MessageId;
        readonly manualContinuationOfRunId: string;
        readonly text: string;
      };
      assert.equal(message.manualContinuationOfRunId, runId);
      assert.equal(message.text, "Continue where you left off.");
    }),
  );
});
