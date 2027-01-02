import { toServerClock } from "@t3tools/client-runtime/clock";
import { keptProviderTurns } from "@t3tools/client-runtime/state/context-window";
import { createEnvironmentRpcQueryAtomFamily } from "@t3tools/client-runtime/state/runtime";
import { formatSubagentDisplayTitle } from "@t3tools/client-runtime/state/subagent-display";
import { turnItemDetailRevision } from "@t3tools/client-runtime/work-log/item-detail";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  ORCHESTRATION_V2_WS_METHODS,
  orchestrationV2SubagentDisplayStatus,
  type OrchestrationV2ProjectedTurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { formatDuration } from "@t3tools/shared/orchestrationTiming";
import { useGT } from "gt-react";
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { connectionAtomRuntime } from "~/connection/runtime";
import { useSideThreadTrigger } from "~/hooks/useSideThreadTrigger";
import { useStableCallback } from "~/hooks/useStableCallback";
import { maskCredentials } from "~/lib/credentialMasking";
import { cn } from "~/lib/utils";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { useTimelineVisibleTurnItems } from "~/state/entities";
import { useLinkedThreadOpener } from "~/state/linkedThreadView";
import { orchestrationEnvironment } from "~/state/orchestration";
import { useEnvironmentQuery } from "~/state/query";
import { Button } from "../ui/button";
import { activeQueries, useAgentTree } from "./agentsData";
import { agentSpan, isAgentActive, parallelStats, type AgentRow } from "./agentsModel";
import { compact, Tiles } from "./parts";
import { Badges, ProvenanceLegend, type Confidence } from "./provenance";
import { SourceName, useSourceInfo } from "./sources";
import { usageStats } from "./usage";
import { useZoom, ZoomButtons } from "./zoom";

const REFRESH_MS = 5_000;

const childUsage = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "r3code:agent-usage",
  tag: ORCHESTRATION_V2_WS_METHODS.getThreadProjection,
  staleTimeMs: 5_000,
});

function useStatusLabel() {
  const gt = useGT();
  return (status: ReturnType<typeof orchestrationV2SubagentDisplayStatus>) =>
    ({
      idle: gt`Idle`,
      pending: gt`Pending`,
      running: gt`Running`,
      waiting: gt`Waiting`,
      completed: gt`Completed`,
      failed: gt`Failed`,
      cancelled: gt`Cancelled`,
      interrupted: gt`Interrupted`,
    })[status];
}

export function Agents({
  thread,
  bottom,
  openEvent,
}: {
  thread: ScopedThreadRef;
  bottom: number;
  openEvent: (itemId: string) => void;
}) {
  const gt = useGT();
  const { rows, truncated, loading, failed, unavailable, read } = useAgentTree(thread);
  const items = useTimelineVisibleTurnItems(thread);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [clock, setClock] = useState(() => Date.now());
  const { view, track, zoomBy, showAll } = useZoom({ count: 1, step: 0 });
  const startedAtEnd = useRef(false);
  // Open on the newest agents at the bottom; the oldest are less useful on open.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Scrolls once when the asynchronous agent rows arrive.
  useEffect(() => {
    const node = view.current;
    if (!node || startedAtEnd.current || rows.length === 0) return;
    startedAtEnd.current = true;
    node.scrollTo({ top: node.scrollHeight });
  }, [rows.length, view]);

  const running = rows.filter((row) => isAgentActive(row.agent)).length;
  const tick = useStableCallback(() => {
    if (document.visibilityState === "visible") setClock(Date.now());
  });
  const refresh = useStableCallback((keys: Iterable<string>) => {
    for (const key of keys) {
      const query = read.get(key);
      if (query) appAtomRegistry.refresh(query);
    }
  });
  const poll = useStableCallback(() => {
    if (document.visibilityState === "visible") refresh(activeQueries(rows, read));
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Wall-clock timers: running bars grow and child thread records are pull-only.
  useEffect(() => {
    if (!running) return;
    tick();
    const clockTimer = setInterval(tick, 1_000);
    const pollTimer = setInterval(poll, REFRESH_MS);
    return () => {
      clearInterval(clockTimer);
      clearInterval(pollTimer);
    };
  }, [running, tick, poll]);

  const now = toServerClock(thread.environmentId, clock);
  const spans = rows.map((row) => agentSpan(row.agent, now));
  const timed = spans.filter((span) => span !== null);
  const start = timed.reduce((least, span) => Math.min(least, span[0]), Infinity);
  const length = Math.max(1, timed.reduce((most, span) => Math.max(most, span[1]), 0) - start);
  const stats = parallelStats(timed);
  const sources = new Map<string, OrchestrationV2ProjectedTurnItem>();
  for (const row of items) {
    if (row.item.type === "subagent") sources.set(row.item.subagentId, row);
  }

  const toggle = (key: string) => {
    const next = new Set(open);
    if (!next.delete(key)) next.add(key);
    setOpen(next);
  };

  const confidence: Confidence[] = [
    ...(rows.length > 0 ? (["measured"] as const) : []),
    ...(truncated || unavailable || loading ? (["partial"] as const) : []),
    ...(failed ? (["missing"] as const) : []),
  ];
  return (
    <div className="flex min-h-0 flex-1 flex-col text-xs" style={{ marginBottom: bottom }}>
      <ProvenanceLegend kinds={confidence} className="shrink-0 px-4 pt-2" />
      {timed.length > 0 && (
        <div className="shrink-0 space-y-2 px-4 py-2">
          <Tiles
            tiles={[
              [gt`Agents`, `${rows.length}${truncated ? "+" : ""}`],
              [gt`Running`, String(running)],
              [gt`Active time`, formatDuration(stats.wall)],
              [gt`Total agent time`, formatDuration(stats.busy)],
              [gt`Parallel time`, formatDuration(stats.parallel)],
              [gt`Peak parallel`, String(stats.peak)],
            ]}
          />
          <div className="flex items-center justify-end">
            <ZoomButtons zoomBy={zoomBy} showAll={showAll} />
          </div>
        </div>
      )}
      <div
        ref={view}
        className="min-h-0 flex-1 overflow-auto data-panning:cursor-grabbing [container-type:inline-size] [scrollbar-width:thin]"
      >
        {(failed || unavailable || truncated) && (
          <div className="sticky left-0 flex w-[100cqw] flex-wrap items-center gap-2 px-4 py-1 text-muted-foreground">
            {failed && (
              <>
                <span role="alert">{gt`Some agent records could not be loaded.`}</span>
                <Button size="compact" variant="outline" onClick={() => refresh(read.keys())}>
                  {gt`Retry`}
                </Button>
              </>
            )}
            {unavailable && <span>{gt`Agents on disconnected environments are not shown.`}</span>}
            {truncated && <span>{gt`Only part of this large agent tree is shown.`}</span>}
          </div>
        )}
        {rows.length === 0 ? (
          <p className="sticky left-0 w-[100cqw] px-4 py-6 text-center text-muted-foreground">
            {loading ? gt`Loading…` : failed ? "" : gt`This thread has not started any agents.`}
          </p>
        ) : (
          <div ref={track} style={{ width: "calc(100% * var(--zoom, 1))" }}>
            {timed.length > 0 && (
              <div
                aria-hidden
                className="sticky top-0 z-10 flex select-none justify-between border-b border-border bg-background font-mono text-2xs text-muted-foreground"
              >
                {[0, 0.25, 0.5, 0.75, 1].map((part) => (
                  <span key={part}>{part ? formatDuration(length * part) : "0s"}</span>
                ))}
              </div>
            )}
            <ul>
              {rows.map((row, index) => {
                const span = spans[index];
                const source =
                  row.thread.threadId === thread.threadId &&
                  row.thread.environmentId === thread.environmentId
                    ? sources.get(row.agent.id)
                    : undefined;
                return (
                  <Agent
                    key={row.key}
                    row={row}
                    root={thread}
                    open={open.has(row.key)}
                    toggle={() => toggle(row.key)}
                    left={span ? ((span[0] - start) / length) * 100 : 0}
                    width={span ? ((span[1] - span[0]) / length) * 100 : null}
                    duration={span ? span[1] - span[0] : null}
                    source={source}
                    openEvent={openEvent}
                  />
                );
              })}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}

function Agent({
  row,
  root,
  open,
  toggle,
  left,
  width,
  duration,
  source,
  openEvent,
}: {
  row: AgentRow;
  root: ScopedThreadRef;
  open: boolean;
  toggle: () => void;
  left: number;
  width: number | null;
  duration: number | null;
  source: OrchestrationV2ProjectedTurnItem | undefined;
  openEvent: (itemId: string) => void;
}) {
  const gt = useGT();
  const statusLabel = useStatusLabel();
  const { agent, depth } = row;
  const status = orchestrationV2SubagentDisplayStatus(agent);
  const title = formatSubagentDisplayTitle(
    maskCredentials(agent.title?.trim() || agent.prompt.trim().split("\n", 1)[0] || gt`Agent`),
  );
  const model = agent.executedModel ?? agent.model ?? agent.modelSelection?.model;
  const info = useSourceInfo(row.thread.environmentId);
  const color =
    status === "failed"
      ? "bg-destructive"
      : isAgentActive(agent)
        ? "bg-primary"
        : status === "completed"
          ? "bg-muted-foreground/60"
          : "bg-muted-foreground/30";
  const Chevron = open ? ChevronDownIcon : ChevronRightIcon;
  return (
    <li className="border-b border-border/50 pb-1.5">
      <button
        type="button"
        aria-expanded={open}
        onClick={toggle}
        className="sticky left-0 flex w-[100cqw] items-center gap-2 py-1.5 pr-4 text-left hover:bg-muted/40"
        style={{ paddingLeft: 16 + Math.min(depth, 8) * 16 }}
      >
        <Chevron className="size-3 shrink-0 text-muted-foreground" />
        <span aria-hidden className={cn("size-2 shrink-0 rounded-full", color)} />
        <span className="min-w-0 flex-1 truncate font-medium" dir="auto">
          {depth > 0 && <span className="sr-only">{gt`Nested level ${{ depth }}`} </span>}
          {title}
        </span>
        <span className="max-w-[40%] truncate text-muted-foreground">
          {/* A task delegated to another environment records only a placeholder driver. */}
          {agent.remoteChild ? (
            [agent.remoteChild.label, model].filter(Boolean).join(" · ")
          ) : model ? (
            <SourceName source={{ instanceId: agent.providerInstanceId, model }} info={info} />
          ) : (
            agent.driver
          )}
        </span>
        <span className="shrink-0 text-muted-foreground">{statusLabel(status)}</span>
        <span className="shrink-0 tabular-nums">
          {duration === null ? "" : formatDuration(duration)}
        </span>
      </button>
      <div aria-hidden className="relative h-2 select-none">
        {width !== null && (
          <div
            className={cn("absolute inset-y-0 min-w-0.5 rounded-sm", color)}
            style={{ left: `${left}%`, width: `${width}%` }}
          />
        )}
      </div>
      {open && <AgentDetail row={row} root={root} source={source} openEvent={openEvent} />}
    </li>
  );
}

function Body({ label, text }: { label: string; text: string }) {
  return (
    <div>
      <h4 className="text-2xs text-muted-foreground">{label}</h4>
      <pre
        className="max-h-60 overflow-auto rounded-md border border-border bg-card p-2 font-mono whitespace-pre-wrap wrap-break-word"
        dir="auto"
      >
        {maskCredentials(text)}
      </pre>
    </div>
  );
}

/** Mounted only while expanded, so bodies and usage load on demand. */
function AgentDetail({
  row,
  root,
  source,
  openEvent,
}: {
  row: AgentRow;
  root: ScopedThreadRef;
  source: OrchestrationV2ProjectedTurnItem | undefined;
  openEvent: (itemId: string) => void;
}) {
  const gt = useGT();
  const { agent, child } = row;
  const omitted = !!(agent.promptOmitted || agent.resultOmitted);
  const full = useEnvironmentQuery(
    omitted && source
      ? orchestrationEnvironment.turnItem({
          environmentId: root.environmentId,
          input: {
            threadId: source.sourceThreadId,
            itemId: source.sourceItemId,
            revision: turnItemDetailRevision(source.item),
          },
        })
      : null,
  );
  const item = full.data?.item?.type === "subagent" ? full.data.item : null;
  const prompt = item && !item.promptOmitted ? item.prompt : agent.prompt;
  const result = (item && !item.resultOmitted ? item.result : null) ?? agent.result;
  const workflow = agent.workflow;
  const metrics = [
    workflow?.totalTokens !== undefined && gt`${{ count: compact(workflow.totalTokens) }} tokens`,
    workflow?.toolCalls !== undefined && gt`${{ count: compact(workflow.toolCalls) }} tool calls`,
    workflow?.durationMs !== undefined &&
      gt`Reported duration: ${{ duration: formatDuration(workflow.durationMs) }}`,
  ].filter(Boolean);
  return (
    <div className="sticky left-0 w-[100cqw] space-y-2 px-4 pt-2 pb-1">
      {prompt && <Body label={gt`Task`} text={prompt} />}
      {agent.progress && <Body label={gt`Progress`} text={agent.progress} />}
      {result && <Body label={gt`Result`} text={result} />}
      {full.isPending && <p className="text-muted-foreground">{gt`Loading…`}</p>}
      {omitted && !item && !full.isPending && (
        <p className="text-muted-foreground">{gt`The full text is not loaded here.`}</p>
      )}
      {workflow && workflow.agents.length > 0 && (
        <ul className="space-y-0.5 text-muted-foreground">
          {workflow.agents.slice(0, 100).map((member) => (
            <li key={member.index} className="truncate">
              {[
                member.label,
                member.model,
                member.totalTokens !== undefined &&
                  gt`${{ count: compact(member.totalTokens) }} tokens`,
                member.durationMs !== undefined && formatDuration(member.durationMs),
              ]
                .filter(Boolean)
                .join(" · ")}
            </li>
          ))}
        </ul>
      )}
      {metrics.length > 0 && <p className="text-muted-foreground">{metrics.join(" · ")}</p>}
      {child && <ThreadUsage thread={child} />}
      <div className="flex flex-wrap gap-2">
        {child && <OpenThread row={row} root={root} thread={child} />}
        {source && (
          <Button size="compact" variant="outline" onClick={() => openEvent(source.item.id)}>
            {gt`Show in trajectory`}
          </Button>
        )}
      </div>
    </div>
  );
}

/** Reported token usage of the agent's whole thread, which may span several tasks. */
function ThreadUsage({ thread }: { thread: ScopedThreadRef }) {
  const gt = useGT();
  const records = useEnvironmentQuery(
    childUsage({
      environmentId: thread.environmentId,
      input: { threadId: thread.threadId, fields: ["providerTurns", "runs", "attempts", "nodes"] },
    }),
  ).data;
  if (!records) return null;
  const turns = keptProviderTurns(records);
  const usage = usageStats(turns, [], records.nodes);
  const nodes = records.nodes.filter((node) => node.status !== "rolled_back");
  const tools = nodes.filter((node) => node.kind === "tool_call" || node.kind === "subagent");
  const steps = tools.length + nodes.filter((node) => node.kind === "assistant_message").length;
  const complete =
    turns.length > 0 &&
    turns.every(
      (turn) =>
        turn.turnTokenUsage?.inputTokens != null && turn.turnTokenUsage.outputTokens != null,
    );

  return (
    <p className="text-muted-foreground">
      {gt`Steps`} {steps} · {gt`Tool calls`} {tools.length} · {gt`Errors`}{" "}
      {tools.filter((node) => node.status === "failed").length}
      {complete &&
        usage.input !== null &&
        " · " +
          gt`Agent thread usage: ${{ input: compact(usage.input) }} input, ${{ output: compact(usage.output) }} output tokens`}
      <Badges
        kinds={complete && usage.input !== null ? ["measured"] : ["measured", "missing"]}
        className="ml-1 align-middle"
      />
    </p>
  );
}

function OpenThread({
  row,
  root,
  thread,
}: {
  row: AgentRow;
  root: ScopedThreadRef;
  thread: ScopedThreadRef;
}) {
  const gt = useGT();
  const opener = useLinkedThreadOpener(
    root,
    { ...thread, label: row.agent.remoteChild?.label ?? "" },
    row.agent.title,
  );
  const trigger = useSideThreadTrigger();
  if (!opener) return null;
  return (
    <Button
      size="compact"
      variant="outline"
      {...trigger(opener.open, { panel: opener.mode === "linked" })}
    >
      {gt`Open agent thread`}
    </Button>
  );
}
