import { useAtomValue } from "@effect/atom-react";
import { createEnvironmentRpcQueryAtomFamily } from "@t3tools/client-runtime/state/runtime";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { ORCHESTRATION_V2_WS_METHODS } from "@t3tools/contracts/orchestrationV2";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { connectionAtomRuntime } from "~/connection/runtime";
import { environmentPresentations } from "~/state/presentation";
import { environmentThreadDetails } from "~/state/threads";
import {
  collectAgents,
  isAgentActive,
  mergeAgents,
  threadKeyOf,
  type AgentRow,
} from "./agentsModel";

const agentRecords = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "r3code:agent-records",
  tag: ORCHESTRATION_V2_WS_METHODS.getThreadProjection,
  staleTimeMs: 5_000,
});

const recordsOf = (thread: ScopedThreadRef) =>
  agentRecords({
    environmentId: thread.environmentId,
    input: { threadId: thread.threadId, fields: ["subagents"] },
  });

/** The thread's agents and theirs, read from each agent's own thread. */
export function useAgentTree(thread: ScopedThreadRef) {
  const { environmentId, threadId } = thread;
  // The root's live outline already carries its subagents; only child threads need a records read.
  const atom = Atom.make((get) => {
    const root = { environmentId, threadId };
    const read = new Map<string, ReturnType<typeof recordsOf>>();
    const unavailable = new Set<string>();
    let loading = false;
    let failed = false;
    const tree = collectAgents(root, (ref) => {
      const isRoot = threadKeyOf(ref) === threadKeyOf(root);
      if (isRoot) {
        const outline = get(environmentThreadDetails.threadOutlineAtom(root));
        if (!outline) loading = true;
        return outline?.projection.subagents ?? [];
      }
      if (get(environmentPresentations.connectionPhaseAtom(ref.environmentId)) !== "connected") {
        unavailable.add(ref.environmentId);
        return null;
      }
      const query = recordsOf(ref);
      read.set(threadKeyOf(ref), query);
      const result = get(query);
      const fetched = Option.getOrNull(AsyncResult.value(result))?.subagents;
      if (AsyncResult.isFailure(result)) failed = true;
      else if (!fetched) loading = true;
      return mergeAgents(fetched ?? [], []);
    });
    return { ...tree, read, loading, failed, unavailable: unavailable.size > 0 };
  });
  return useAtomValue(atom);
}

/** The queries whose answers can still change: those holding or leading to running agents. */
export function activeQueries(rows: ReadonlyArray<AgentRow>, read: ReadonlyMap<string, unknown>) {
  const keys = new Set<string>();
  for (const { agent, thread, child } of rows) {
    if (!isAgentActive(agent)) continue;
    keys.add(threadKeyOf(thread));
    if (child) keys.add(threadKeyOf(child));
  }
  return [...keys].filter((key) => read.has(key));
}
