import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  isOrchestrationV2WorkActive,
  orchestrationV2SubagentDisplayStatus,
  type OrchestrationV2Subagent as Subagent,
} from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";

const MAX_AGENT_THREADS = 40;
const MAX_AGENTS = 300;

export interface AgentRow {
  readonly key: string;
  readonly agent: Subagent;
  /** The thread whose records hold this agent. */
  readonly thread: ScopedThreadRef;
  /** The agent's own thread, here or on a linked environment. */
  readonly child: ScopedThreadRef | null;
  readonly depth: number;
}

export const threadKeyOf = (ref: ScopedThreadRef) => `${ref.environmentId}:${ref.threadId}`;

function childThreadOf(agent: Subagent, thread: ScopedThreadRef): ScopedThreadRef | null {
  if (agent.remoteChild) {
    const { environmentId, threadId } = agent.remoteChild;
    return { environmentId, threadId };
  }
  return agent.childThreadId
    ? { environmentId: thread.environmentId, threadId: agent.childThreadId }
    : null;
}

export const isAgentActive = (agent: Subagent) =>
  isOrchestrationV2WorkActive(orchestrationV2SubagentDisplayStatus(agent));

/** Live records win, but keep a body the live copy left out. */
export function mergeAgents(
  fetched: ReadonlyArray<Subagent>,
  live: ReadonlyArray<Subagent>,
): ReadonlyArray<Subagent> {
  const merged = new Map<string, Subagent>(fetched.map((agent) => [agent.id, agent]));
  for (const agent of live) {
    const old = merged.get(agent.id);
    let next = agent;
    if (old && next.promptOmitted && !old.promptOmitted) {
      const { promptOmitted: _, ...rest } = next;
      next = { ...rest, prompt: old.prompt };
    }
    if (old && next.resultOmitted && !old.resultOmitted) {
      const { resultOmitted: _, ...rest } = next;
      next = { ...rest, result: old.result };
    }
    merged.set(agent.id, next);
  }
  return [...merged.values()];
}

const startOf = (agent: Subagent) =>
  agent.startedAt ? DateTime.toEpochMillis(agent.startedAt) : Number.POSITIVE_INFINITY;

/**
 * Depth-first lineage of a thread's agents. An agent hangs under the agent whose node started it,
 * or under the agent whose thread recorded it. `read` returns null for a thread not yet loaded.
 */
export function collectAgents(
  root: ScopedThreadRef,
  read: (thread: ScopedThreadRef) => ReadonlyArray<Subagent> | null,
) {
  const rows: AgentRow[] = [];
  const seen = new Set<string>();
  let truncated = false;

  const visitThread = (thread: ScopedThreadRef, depth: number) => {
    const key = threadKeyOf(thread);
    if (seen.has(key)) return;
    if (seen.size >= MAX_AGENT_THREADS) {
      truncated = true;
      return;
    }
    seen.add(key);
    const agents = read(thread);
    if (!agents) return;
    const ids = new Set<string>(agents.map((agent) => agent.id));
    const children = new Map<string | null, Subagent[]>();
    for (const agent of agents.toSorted((a, b) => startOf(a) - startOf(b))) {
      const parent =
        agent.parentNodeId !== agent.id && ids.has(agent.parentNodeId) ? agent.parentNodeId : null;
      const list = children.get(parent);
      if (list) list.push(agent);
      else children.set(parent, [agent]);
    }
    const visit = (agent: Subagent, level: number) => {
      if (rows.length >= MAX_AGENTS) {
        truncated = true;
        return;
      }
      const child = childThreadOf(agent, thread);
      rows.push({ key: `${key}:${agent.id}`, agent, thread, child, depth: level });
      for (const nested of children.get(agent.id) ?? []) visit(nested, level + 1);
      if (child) visitThread(child, level + 1);
    };
    for (const agent of children.get(null) ?? []) visit(agent, depth);
  };

  visitThread(root, 0);
  return { rows, truncated };
}

/** Start and end in milliseconds; running agents reach `now`. Null before an agent starts. */
export function agentSpan(agent: Subagent, now: number): readonly [number, number] | null {
  if (!agent.startedAt) return null;
  const start = DateTime.toEpochMillis(agent.startedAt);
  const end = isOrchestrationV2WorkActive(agent.status)
    ? now
    : DateTime.toEpochMillis(agent.completedAt ?? agent.updatedAt);
  return [start, Math.max(start, end)];
}

/** `wall` is time with any agent, `parallel` with two or more, `busy` their summed time. */
export function parallelStats(spans: ReadonlyArray<readonly [number, number]>) {
  const edges = spans
    .flatMap(([start, end]) => [
      [start, 1],
      [end, -1],
    ])
    // Ends come first, so agents that only touch do not count as overlapping.
    .sort((a, b) => a[0]! - b[0]! || a[1]! - b[1]!);
  let running = 0;
  let peak = 0;
  let wall = 0;
  let parallel = 0;
  let busy = 0;
  let previous = 0;
  for (const [time, change] of edges) {
    const elapsed = time! - previous;
    if (running > 0) wall += elapsed;
    if (running > 1) parallel += elapsed;
    busy += running * elapsed;
    running += change!;
    peak = Math.max(peak, running);
    previous = time!;
  }
  return { wall, parallel, busy, peak };
}
