import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { MessageId, ProjectId, ThreadId, type CommandId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../config.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as UsageLimitPauseWorker from "./UsageLimitPauseWorker.ts";

const startMs = Date.parse("2026-12-31T06:00:00.000Z");
const resetAt = "2026-12-31T06:01:00.000Z";

const activeStatuses = new Set(["preparing", "starting", "running", "waiting"]);

class TestTransientError extends Schema.TaggedError<TestTransientError>()("TestTransientError", {
  reason: Schema.String,
}) {}

interface TestCommand {
  readonly type: string;
  readonly commandId: CommandId;
  readonly threadId: ThreadId;
  readonly [key: string]: unknown;
}

interface TestRun {
  id: string;
  ordinal: number;
  status: string;
  startedAt: DateTime.Utc | null;
  completedAt: DateTime.Utc | null;
  providerInstanceId: ProviderInstanceId;
  modelSelection: { readonly instanceId: ProviderInstanceId; readonly model: string };
}

interface PauseTestState {
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  readonly runId: string;
  readonly commands: Array<TestCommand>;
  readonly attempts: Array<TestCommand>;
  runs: Array<TestRun>;
  runtimeRequests: Array<{ readonly status: string }>;
  threadProvider: string;
  usedPercent: number;
  resetsAt: string;
  checkedAt: string;
  providerReadFails: boolean;
  projectionReadFails: boolean;
  stopDispatchFails: boolean;
  resumeDispatchFails: boolean;
  mayBeLive: boolean;
  archivedAt: DateTime.Utc | null;
  deletedAt: DateTime.Utc | null;
}

const makeState = (overrides: Partial<PauseTestState> = {}): PauseTestState => {
  const threadId = ThreadId.make("thread:pause-test");
  const projectId = ProjectId.make("project:pause-test");
  const runId = "run:pause-test";
  return {
    threadId,
    projectId,
    runId,
    commands: [],
    attempts: [],
    runs: [
      {
        id: runId,
        ordinal: 1,
        status: "running",
        startedAt: DateTime.makeUnsafe(startMs),
        completedAt: null,
        providerInstanceId: ProviderInstanceId.make("dsh_nexus"),
        modelSelection: { instanceId: ProviderInstanceId.make("dsh_nexus"), model: "model" },
      },
    ],
    runtimeRequests: [],
    threadProvider: "dsh_nexus",
    usedPercent: 95,
    resetsAt: resetAt,
    checkedAt: "2026-12-31T05:59:30.000Z",
    providerReadFails: false,
    projectionReadFails: false,
    stopDispatchFails: false,
    resumeDispatchFails: false,
    mayBeLive: true,
    archivedAt: null,
    deletedAt: null,
    ...overrides,
  };
};

const makeProvider = (state: PauseTestState) =>
  ({
    instanceId: ProviderInstanceId.make("dsh_nexus"),
    driver: ProviderDriverKind.make("acpRegistry"),
    displayName: "DeepSeek Harness (Nexus)",
    enabled: true,
    usageLimits: {
      checkedAt: state.checkedAt,
      windows: [
        {
          id: "nexus-session",
          kind: "session",
          label: "5-hour",
          usedPercent: state.usedPercent,
          resetsAt: state.resetsAt,
        },
      ],
    },
  }) as unknown as ServerProvider;

const makeProjection = (state: PauseTestState) => ({
  thread: {
    id: state.threadId,
    projectId: state.projectId,
    providerInstanceId: ProviderInstanceId.make(state.threadProvider),
    archivedAt: state.archivedAt,
    deletedAt: state.deletedAt,
    lineage: { rootThreadId: state.threadId, relationshipToParent: "root" },
  },
  runs: state.runs.map((run) => ({ ...run })),
  runtimeRequests: state.runtimeRequests.map((request) => ({ ...request })),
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

const makeConfigLayer = () =>
  Effect.gen(function* () {
    const context = yield* Layer.build(
      ServerConfig.layerTest(process.cwd(), { prefix: "t3-r3code-pause-test-" }).pipe(
        Layer.provide(NodeServices.layer),
      ),
    );
    return Layer.succeed(
      ServerConfig.ServerConfig,
      Context.get(context, ServerConfig.ServerConfig),
    );
  });

const buildWorker = (
  configLayer: Layer.Layer<ServerConfig.ServerConfig>,
  state: PauseTestState,
  options: {
    readonly autoResume?: boolean;
    readonly enabled?: boolean;
  } = {},
) =>
  Effect.gen(function* () {
    const sweeps = new Map<string, Effect.Effect<void>>();
    const registry = Layer.succeed(
      ProviderRegistry.ProviderRegistry,
      ProviderRegistry.ProviderRegistry.of({
        getProviders: Effect.suspend(() =>
          state.providerReadFails
            ? Effect.fail(new TestTransientError({ reason: "transient provider read failure" }))
            : Effect.succeed([makeProvider(state)]),
        ),
      } as never),
    );
    const threads = Layer.succeed(
      ThreadManagement.ThreadManagementService,
      ThreadManagement.ThreadManagementService.of({
        dispatch: (command: TestCommand) =>
          Effect.suspend(() => {
            state.attempts.push(command);
            if (command.type === "run.interrupt") {
              if (state.stopDispatchFails) {
                return Effect.fail(new TestTransientError({ reason: "stop dispatch failure" }));
              }
              state.commands.push(command);
              const active = state.runs.findLast((run) => activeStatuses.has(run.status));
              if (active !== undefined) active.status = "interrupted";
              return Effect.succeed({ sequence: state.commands.length, storedEvents: [] });
            }
            if (state.resumeDispatchFails) {
              return Effect.fail(new TestTransientError({ reason: "resume dispatch failure" }));
            }
            state.commands.push(command);
            return Effect.succeed({ sequence: state.commands.length, storedEvents: [] });
          }),
      } as never),
    );
    const projections = Layer.succeed(
      ProjectionStore.ProjectionStoreV2,
      ProjectionStore.ProjectionStoreV2.of({
        listActiveShellIndex: () =>
          Effect.succeed([
            {
              id: state.threadId,
              projectId: state.projectId,
              lineage: { rootThreadId: state.threadId, relationshipToParent: "root" },
              mayBeLive: state.mayBeLive,
            },
          ]),
        getThreadProjection: () =>
          Effect.suspend(() =>
            state.projectionReadFails
              ? Effect.fail(new TestTransientError({ reason: "transient projection read failure" }))
              : Effect.succeed(makeProjection(state) as never),
          ),
      } as never),
    );
    const scheduler = Layer.succeed(Scheduler.Scheduler, {
      register: <E, R>(name: string, work: Effect.Effect<void, E, R>) =>
        Effect.gen(function* () {
          const context = yield* Effect.context<R>();
          sweeps.set(name, work.pipe(Effect.provideContext(context), Effect.orDie));
        }),
    } as never);
    const settings = ServerSettings.layerTest({
      usageLimitPauseEnabled: options.enabled ?? true,
      usageLimitPauseThresholdPercent: 10,
      autoResumeLimitedThreads: options.autoResume ?? true,
    });
    const layer = UsageLimitPauseWorker.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          registry,
          threads,
          projections,
          scheduler,
          settings,
          configLayer,
          NodeServices.layer,
        ),
      ),
    );
    yield* Layer.build(layer);
    const sweep = sweeps.get("usage-limit-pause");
    assert.isDefined(sweep);
    return sweep!;
  });

const messageOf = (command: TestCommand) =>
  command as unknown as {
    readonly messageId: MessageId;
    readonly manualContinuationOfRunId: string;
    readonly text: string;
  };

describe("UsageLimitPauseWorker", () => {
  it.effect("stops an active turn at the threshold and resumes it after reset", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(startMs);
      const state = makeState();
      const configLayer = yield* makeConfigLayer();
      const sweep = yield* buildWorker(configLayer, state);

      yield* sweep;
      assert.equal(state.commands.length, 1);
      assert.equal(state.commands[0]?.type, "run.interrupt");
      assert.equal(state.runs[0]?.status, "interrupted");

      yield* TestClock.adjust("61 seconds");
      yield* sweep;
      assert.equal(state.commands.length, 2);
      assert.equal(state.commands[1]?.type, "message.dispatch");
      const message = messageOf(state.commands[1]!);
      assert.equal(message.manualContinuationOfRunId, state.runId);
      assert.equal(message.text, "Continue where you left off.");
    }),
  );

  it.effect("keeps tracking through pending approvals and only resumes after they resolve", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(startMs);
      const state = makeState({ runtimeRequests: [{ status: "pending" }] });
      const configLayer = yield* makeConfigLayer();
      const sweep = yield* buildWorker(configLayer, state);

      yield* sweep;
      assert.equal(state.commands.length, 0);

      state.runtimeRequests = [{ status: "resolved" }];
      yield* sweep;
      assert.equal(state.commands.length, 1);
      assert.equal(state.commands[0]?.type, "run.interrupt");

      state.runtimeRequests = [{ status: "pending" }];
      yield* TestClock.adjust("61 seconds");
      yield* sweep;
      assert.equal(state.commands.length, 1);

      state.runtimeRequests = [{ status: "resolved" }];
      yield* sweep;
      assert.equal(state.commands.length, 2);
      assert.equal(state.commands[1]?.type, "message.dispatch");
    }),
  );

  it.effect("keeps tracking across transient provider and projection read failures", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(startMs);
      const state = makeState();
      const configLayer = yield* makeConfigLayer();
      const sweep = yield* buildWorker(configLayer, state);
      yield* sweep;
      assert.equal(state.commands.length, 1);

      yield* TestClock.adjust("61 seconds");
      state.projectionReadFails = true;
      yield* sweep;
      assert.equal(state.commands.length, 1);
      state.projectionReadFails = false;

      state.providerReadFails = true;
      yield* sweep;
      assert.equal(state.commands.length, 1);
      state.providerReadFails = false;

      yield* sweep;
      assert.equal(state.commands.length, 2);
      assert.equal(state.commands[1]?.type, "message.dispatch");
    }),
  );

  it.effect("does not track a failed stop and only resumes after a successful stop", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(startMs);
      const state = makeState({ stopDispatchFails: true });
      const configLayer = yield* makeConfigLayer();
      const sweep = yield* buildWorker(configLayer, state);

      yield* sweep;
      assert.equal(state.commands.length, 0);
      state.runs[0]!.status = "interrupted";

      yield* TestClock.adjust("61 seconds");
      yield* sweep;
      assert.equal(state.commands.length, 0);

      state.runs[0]!.status = "running";
      state.stopDispatchFails = false;
      state.resetsAt = "2026-12-31T07:00:00.000Z";
      state.checkedAt = "2026-12-31T06:00:50.000Z";
      yield* sweep;
      assert.equal(state.commands.length, 1);
      assert.equal(state.commands[0]?.type, "run.interrupt");

      yield* TestClock.adjust("59 minutes");
      yield* sweep;
      assert.equal(state.commands.length, 2);
      assert.equal(state.commands[1]?.type, "message.dispatch");
    }),
  );

  it.effect("keeps tracking when resume dispatch fails and retries on a later sweep", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(startMs);
      const state = makeState();
      const configLayer = yield* makeConfigLayer();
      const sweep = yield* buildWorker(configLayer, state);
      yield* sweep;
      assert.equal(state.commands.length, 1);

      yield* TestClock.adjust("61 seconds");
      state.resumeDispatchFails = true;
      yield* sweep;
      assert.equal(state.commands.length, 1);
      assert.equal(state.attempts.length, 2);

      state.resumeDispatchFails = false;
      yield* sweep;
      assert.equal(state.commands.length, 2);
      assert.equal(state.commands[1]?.type, "message.dispatch");

      yield* sweep;
      assert.equal(state.commands.length, 2);
    }),
  );

  it.effect("never resumes an old or different run, wrong provider, or different reset", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(startMs);
      const state = makeState();
      const configLayer = yield* makeConfigLayer();
      const sweep = yield* buildWorker(configLayer, state);
      yield* sweep;
      assert.equal(state.commands.length, 1);

      state.runs.push({
        ...state.runs[0]!,
        id: "run:manual-stop",
        ordinal: 2,
        status: "completed",
        startedAt: DateTime.makeUnsafe(startMs + 10_000),
        completedAt: DateTime.makeUnsafe(startMs + 20_000),
      });
      yield* TestClock.adjust("61 seconds");
      yield* sweep;
      assert.equal(state.commands.length, 1);

      const secondState = makeState();
      const secondSweep = yield* buildWorker(yield* makeConfigLayer(), secondState);
      yield* TestClock.setTime(startMs);
      yield* secondSweep;
      assert.equal(secondState.commands.length, 1);
      secondState.runs[0]!.providerInstanceId = ProviderInstanceId.make("other_provider");
      yield* TestClock.adjust("61 seconds");
      yield* secondSweep;
      assert.equal(secondState.commands.length, 1);

      const thirdState = makeState();
      const thirdSweep = yield* buildWorker(yield* makeConfigLayer(), thirdState);
      yield* TestClock.setTime(startMs);
      yield* thirdSweep;
      assert.equal(thirdState.commands.length, 1);
      thirdState.resetsAt = "2026-12-31T08:00:00.000Z";
      thirdState.checkedAt = "2026-12-31T06:00:30.000Z";
      yield* TestClock.adjust("61 seconds");
      yield* thirdSweep;
      assert.equal(thirdState.commands.length, 1);
    }),
  );

  it.effect("does not auto-resume when auto-resume is not opted in", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(startMs);
      const state = makeState();
      const configLayer = yield* makeConfigLayer();
      const sweep = yield* buildWorker(configLayer, state, { autoResume: false });
      yield* sweep;
      assert.equal(state.commands.length, 1);

      yield* TestClock.adjust("61 seconds");
      yield* sweep;
      assert.equal(state.commands.length, 1);
    }),
  );

  it.effect("resumes queued work with queue.resume instead of starting a new message", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(startMs);
      const state = makeState();
      const configLayer = yield* makeConfigLayer();
      const sweep = yield* buildWorker(configLayer, state);
      yield* sweep;
      assert.equal(state.commands.length, 1);

      state.runs.push({
        ...state.runs[0]!,
        id: "run:queued",
        ordinal: 2,
        status: "queued",
        startedAt: null,
        completedAt: null,
      });
      yield* TestClock.adjust("61 seconds");
      yield* sweep;
      assert.equal(state.commands.length, 2);
      assert.equal(state.commands[1]?.type, "queue.resume");
    }),
  );

  it.effect("forgets prior pauses when disabled and never interrupts a different run", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(startMs);
      const state = makeState();
      const configLayer = yield* makeConfigLayer();
      const first = yield* buildWorker(configLayer, state);
      yield* first;
      assert.equal(state.commands[0]?.runId, state.runs[0]?.id);
      assert.equal(state.commands[0]?.holdQueue, true);
      const disabled = yield* buildWorker(configLayer, state, { enabled: false });
      yield* disabled;
      yield* TestClock.adjust("61 seconds");
      const reenabled = yield* buildWorker(configLayer, state);
      yield* reenabled;
      assert.equal(state.commands.length, 1);
    }),
  );

  it.effect("restores tracked pauses after a worker restart", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(startMs);
      const state = makeState();
      const configLayer = yield* makeConfigLayer();
      const firstSweep = yield* buildWorker(configLayer, state);
      yield* firstSweep;
      assert.equal(state.commands.length, 1);
      assert.equal(state.commands[0]?.type, "run.interrupt");

      const restartedSweep = yield* buildWorker(configLayer, state);
      yield* TestClock.adjust("61 seconds");
      yield* restartedSweep;
      assert.equal(state.commands.length, 2);
      assert.equal(state.commands[1]?.type, "message.dispatch");
    }),
  );
});
