import { actionSignature } from "./taskGroups";
import { createEnvironmentRpcQueryAtomFamily } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ORCHESTRATION_V2_WS_METHODS } from "@t3tools/contracts/orchestrationV2";
import { useEffect, useRef, useState } from "react";
import { connectionAtomRuntime } from "~/connection/runtime";
import { useAtomQueryRunner } from "~/state/use-atom-query-runner";
import {
  termsOf,
  threadText,
  turnSamples,
  type SampleThread,
  type Terms,
  type TurnSample,
} from "./analyticsModel";
import { fetchTurnRecords } from "./studioData";

// Not persisted, and released soon after use: only the derived numbers and word counts are kept.
const analyticsRecords = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "r3code:analytics-records",
  tag: ORCHESTRATION_V2_WS_METHODS.getThreadProjection,
  staleTimeMs: 0,
  idleTtlMs: 1_000,
});

export interface AnalysisTarget extends SampleThread {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly title: string;
  /** Changes when the thread does, so it is read again. */
  readonly updatedAt: string;
}

export interface ThreadAnalysis {
  readonly updatedAt: string;
  readonly samples: readonly TurnSample[];
  readonly terms: Terms;
  readonly signature: Uint32Array | null;
}

const PARALLEL = 2;

/** Reads threads one request pair at a time, only when asked. Held in memory while mounted. */
export function useThreadAnalysis() {
  const run = useAtomQueryRunner(analyticsRecords, { reportFailure: false, refresh: true });
  const [results, setResults] = useState<ReadonlyMap<string, ThreadAnalysis>>(new Map());
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [failed, setFailed] = useState(0);
  const controller = useRef<AbortController | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stops reads still in flight on unmount
  useEffect(() => () => controller.current?.abort(), []);

  async function read(target: AnalysisTarget, signal: AbortSignal) {
    const input = { threadId: target.threadId };
    const environmentId = target.environmentId;
    // Two requests on purpose: asking for turn items bounds every slice in that request.
    const records = await run(
      {
        environmentId,
        input: { ...input, fields: ["runs", "attempts", "providerTurns", "nodes"] },
      },
      { signal },
    );
    if (records._tag !== "Success" || signal.aborted) return null;
    const speeds = fetchTurnRecords({ environmentId, threadId: target.threadId }, signal);
    const window = await run(
      { environmentId, input: { ...input, fields: ["turnItems"] } },
      { signal },
    );
    if (window._tag !== "Success") return null;
    const items = window.value.turnItems.filter((item) => item.threadId === target.threadId);
    return {
      updatedAt: target.updatedAt,
      samples: turnSamples(target, records.value, items, await speeds),
      terms: termsOf(threadText(target.title, items)),
      signature: actionSignature(
        items.map((item) =>
          item.type === "dynamic_tool" ? (item.toolName ?? item.type) : item.type,
        ),
      ),
    };
  }

  async function analyze(targets: readonly AnalysisTarget[]) {
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    const { signal } = current;
    const queue = [...targets];
    let done = 0;
    setFailed(0);
    setProgress({ done, total: targets.length });
    const worker = async () => {
      for (let target = queue.shift(); target && !signal.aborted; target = queue.shift()) {
        let result: ThreadAnalysis | null = null;
        try {
          result = await read(target, signal);
        } catch {
          result = null;
        }
        if (signal.aborted) return;
        const key = target.key;
        if (result) setResults((previous) => new Map(previous).set(key, result));
        else setFailed((count) => count + 1);
        done++;
        setProgress({ done, total: targets.length });
      }
    };
    await Promise.all(Array.from({ length: PARALLEL }, worker));
    if (!signal.aborted) setProgress(null);
  }

  function stop() {
    controller.current?.abort();
    setProgress(null);
  }

  return { results, progress, failed, analyze, stop };
}
