import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";

export const USAGE_LIMIT_PAUSE_STATE_FILE = "r3code-usage-limit-pause.json";

export interface PausedThread {
  readonly providerInstanceId: string;
  readonly resetAtMs: number;
  readonly stoppedRunId: string;
}

export interface UsageLimitPauseState {
  readonly pausedThreads: ReadonlyMap<ThreadId, PausedThread>;
  readonly ignoreBefore: ReadonlyMap<string, number>;
}

const decodeState = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      version: Schema.Literal(1),
      pausedThreads: Schema.Array(
        Schema.Struct({
          threadId: ThreadId,
          providerInstanceId: Schema.NonEmptyString,
          resetAtMs: Schema.Finite,
          stoppedRunId: Schema.NonEmptyString,
        }),
      ),
      ignoreBefore: Schema.Record(Schema.String, Schema.Finite),
    }),
  ),
);

export const loadUsageLimitPauseState = Effect.fn("R3Code.loadUsageLimitPauseState")(function* (
  filePath: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const contents = yield* fs
    .readFileString(filePath)
    .pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(null)));
  const pausedThreads = new Map<ThreadId, PausedThread>();
  const ignoreBefore = new Map<string, number>();
  if (contents !== null) {
    const state = yield* decodeState(contents);
    for (const { threadId, ...entry } of state.pausedThreads) pausedThreads.set(threadId, entry);
    for (const [id, ms] of Object.entries(state.ignoreBefore)) ignoreBefore.set(id, ms);
  }
  return { pausedThreads, ignoreBefore };
});

export const saveUsageLimitPauseState = (filePath: string, state: UsageLimitPauseState) => {
  const contents = JSON.stringify({
    version: 1,
    pausedThreads: [...state.pausedThreads.entries()].map(([threadId, tracked]) => ({
      threadId: String(threadId),
      providerInstanceId: tracked.providerInstanceId,
      resetAtMs: tracked.resetAtMs,
      stoppedRunId: tracked.stoppedRunId,
    })),
    ignoreBefore: Object.fromEntries(state.ignoreBefore),
  });
  return writeFileStringAtomically({
    filePath,
    contents: `${contents}\n`,
  });
};
