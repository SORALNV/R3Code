import { keptProviderTurns } from "@t3tools/client-runtime/state/context-window";
import { createEnvironmentRpcQueryAtomFamily } from "@t3tools/client-runtime/state/runtime";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2GetThreadProjectionInput,
} from "@t3tools/contracts/orchestrationV2";
import { connectionAtomRuntime } from "~/connection/runtime";
import { useThreadHistory, useThreadOutline, useTimelineVisibleTurnItems } from "~/state/entities";
import { useEnvironmentQuery } from "~/state/query";
import { useTurnRecords } from "./studioData";
import { indexTrajectory } from "./trajectory";
import { turnSeries } from "./turnStats";
import { measureTurns, stepCounts, sumUsage } from "./usage";

const threadRecords = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "r3code:thread-records",
  tag: ORCHESTRATION_V2_WS_METHODS.getThreadProjection,
  staleTimeMs: 5_000,
});

// Execution nodes grow with every tool call, so huge threads load them only when asked.
const AUTO_NODE_TURN_LIMIT = 100;

function records(
  thread: ScopedThreadRef,
  fields: NonNullable<OrchestrationV2GetThreadProjectionInput["fields"]>,
) {
  return threadRecords({
    environmentId: thread.environmentId,
    input: { threadId: thread.threadId, fields },
  });
}

/** Fetched records cover the whole thread; loaded ones are live, so they win. */
function merge<T extends { readonly id: string }>(
  fetched: ReadonlyArray<T> | undefined,
  live: ReadonlyArray<T>,
) {
  if (!fetched) return live;
  return [...new Map([...fetched, ...live].map((value) => [value.id, value])).values()];
}

/**
 * The thread's turns, runs and execution nodes, fetched when loaded history does not hold them.
 * `detailsOpen` asks for nodes even on huge threads.
 */
export function useThreadRecords(thread: ScopedThreadRef, detailsOpen: boolean) {
  const projection = useThreadOutline(thread)?.projection;
  const rows = useTimelineVisibleTurnItems(thread);
  const history = useThreadHistory(thread);
  const index = indexTrajectory(rows);
  const windowed = history.hasMoreHistory || !!history.gaps?.length || index.deferred.length > 0;
  // Stats and Context analyze the whole thread, not only the live window.
  const full = useEnvironmentQuery(
    windowed || detailsOpen ? records(thread, ["providerTurns", "runs", "attempts"]) : null,
  ).data;
  const nodeQuery = useEnvironmentQuery(
    full && (detailsOpen || full.providerTurns.length <= AUTO_NODE_TURN_LIMIT)
      ? records(thread, ["nodes"])
      : null,
  );

  const runs = merge(full?.runs, projection?.runs ?? []);
  const attempts = merge(full?.attempts, projection?.attempts ?? []);
  const turns = keptProviderTurns({
    providerTurns: merge(full?.providerTurns, projection?.providerTurns ?? []),
    runs,
    attempts,
  });
  const speeds = useTurnRecords(
    thread,
    turns.some((turn) => turn.startedAt && !turn.completedAt),
  );
  return {
    rows,
    speeds,
    history,
    index,
    windowed,
    full,
    nodes: nodeQuery.data?.nodes ?? null,
    loadingNodes: windowed && nodeQuery.isPending,
    runs,
    attempts,
    turns,
  };
}

/** Thread-wide usage, speed and step counts. `partial` values are lower bounds. */
export function useThreadStats(thread: ScopedThreadRef, detailsOpen: boolean) {
  const { rows, speeds, history, index, windowed, full, nodes, runs, attempts, turns } =
    useThreadRecords(thread, detailsOpen);
  const rolledBack = new Set<string>(
    runs.filter((run) => run.status === "rolled_back").map((run) => run.id),
  );
  const started = runs.filter((run) => run.startedAt && run.status !== "rolled_back").length;
  const measured = measureTurns(turns, rows, nodes, history.hasMoreHistory, speeds);
  const usage = sumUsage(measured);
  return {
    index,
    usage,
    /** Each user turn with its provider and model. Built when asked: the bar needs only totals. */
    series: () => turnSeries(measured, runs, attempts, rows),
    recorded: speeds !== null,
    ...stepCounts(index.entries, nodes, thread.threadId, rolledBack),
    turns: full ? Math.max(index.turns, started) : index.turns,
    partialTurns: windowed && !full,
    partialUsage: (windowed && !full) || usage.incomplete,
    partialSteps: windowed && !nodes,
  };
}
