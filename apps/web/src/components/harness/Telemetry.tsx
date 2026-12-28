import { useGT } from "gt-react";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  keptProviderTurns,
  type ContextWindowSnapshot,
} from "@t3tools/client-runtime/state/context-window";
import { useEffect, useState } from "react";
import { GaugeIcon, WrenchIcon, MessagesSquareIcon } from "lucide-react";
import {
  useAssistantMessageText,
  useThreadHistory,
  useThreadOutline,
  useThreadVisibleTurnItems,
  useTimelineVisibleTurnItems,
} from "~/state/entities";
import { Popover, PopoverTrigger, PopoverPopup } from "../ui/popover";
import { breakdown, generationClock, tokenDetails } from "./metrics";
import { indexTrajectory, missingValue } from "./trajectory";

type Props = { thread: ScopedThreadRef; context: ContextWindowSnapshot | null };
const count = (value: number | null | undefined) =>
  value == null ? missingValue : value.toLocaleString();
const compact = (value: number | null | undefined) =>
  value == null
    ? missingValue
    : value < 1000
      ? count(value)
      : Number((value / 1000).toFixed(1)) + "k";

function useHarnessMetrics(thread: ScopedThreadRef) {
  const projection = useThreadOutline(thread)?.projection;
  const rows = useTimelineVisibleTurnItems(thread);
  const history = useThreadHistory(thread);
  const index = indexTrajectory(rows);
  const provider = projection?.thread.activeProviderThreadId;
  const turn =
    projection &&
    keptProviderTurns(projection).findLast((t) => !provider || t.providerThreadId === provider);
  const partial = history.hasMoreHistory || !!history.gaps?.length || index.deferred.length > 0;
  return { index, partial, turn, provider };
}

type Metrics = ReturnType<typeof useHarnessMetrics>;

function GenerationSpeed({
  thread,
  turn,
  index,
}: {
  thread: ScopedThreadRef;
  turn: Metrics["turn"];
  index: Metrics["index"];
}) {
  const [clock] = useState(generationClock);
  const [speed, setSpeed] = useState<{ id: string; value: number | null } | null>(null);
  const turnId = turn?.id;
  const running = turn?.status === "running" || turn?.status === "pending";
  const latest = index.entries.findLast(
    (e) => e.row.item.providerTurnId === turnId && e.role !== "USER",
  );
  const message = latest?.row.item.type === "assistant_message" ? latest.row.item : null;
  const messageId = message?.id;
  const liveText = useAssistantMessageText(message?.streaming ? thread : null, messageId);
  const length = (liveText ?? message?.text ?? "").length;
  const totals = turn?.turnTokenUsage;
  // Turn output already includes reasoning. tokenUsage describes just the last model request.
  const output =
    totals?.localCommand || totals?.usageStatus === "unavailable"
      ? undefined
      : totals?.outputTokens;
  const lastOutput = totals?.localCommand ? undefined : turn?.tokenUsage?.outputTokens;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Sample committed stream changes against the browser's monotonic clock.
  useEffect(() => {
    if (!turnId) return;
    const next = clock({
      turnId,
      running,
      messageId,
      length,
      output,
      lastOutput,
      now: performance.now(),
    });
    // oxlint-disable-next-line react/set-state-in-effect -- Publish a completed measurement only after the final text commit.
    if (!running) setSpeed({ id: turnId, value: next });
  }, [clock, turnId, running, messageId, length, output, lastOutput]);
  return !running && speed?.id === turnId && speed?.value != null ? (
    <span>{speed.value.toFixed(1)} tok/s</span>
  ) : null;
}

function Breakdown({ thread, context, metrics }: { metrics: Metrics } & Props) {
  const gt = useGT();
  const rows = useThreadVisibleTurnItems(thread);
  const { input, measuredInput, cached, hitRate, output, reasoning } = tokenDetails(
    context,
    metrics.turn,
  );
  const estimates = (() => {
    const compacted = rows.findLastIndex(
      ({ item }) =>
        item.type === "compaction" &&
        item.status === "completed" &&
        (!metrics.provider || !item.providerThreadId || item.providerThreadId === metrics.provider),
    );
    return breakdown(indexTrajectory(rows.slice(compacted + 1)).entries, measuredInput);
  })();
  const max = context?.maxTokens || null;
  const parts = [
    [gt`System / Tools`, estimates.baseline, "bg-violet-500"],
    [gt`Conversation`, estimates.conversation, "bg-info"],
    [gt`Tool I/O`, estimates.tools, "bg-warning"],
    [gt`Free`, max ? context?.remainingTokens : null, "bg-muted-foreground/25"],
  ] as const;
  const threshold = context?.autoCompactThreshold;
  return (
    <div className="space-y-3 text-xs tabular-nums">
      <div className="flex justify-between font-medium">
        <span>{gt`Context · Est.`}</span>
        <span className="font-mono">
          {count(context?.usedTokens)} / {count(max)}
        </span>
      </div>
      <div className="flex h-2 overflow-hidden rounded-full bg-muted">
        {parts.map(([name, value, color]) => (
          <span
            key={name}
            className={color}
            style={{ width: max ? ((value ?? 0) / max) * 100 + "%" : undefined }}
          />
        ))}
      </div>
      <dl className="space-y-1.5">
        {parts.map(([name, value, color]) => (
          <div key={name} className="flex items-center gap-2">
            <dt className="flex flex-1 items-center gap-2">
              <span className={"size-2 rounded-sm " + color} />
              {name}
            </dt>
            <dd className="font-mono">{count(value)}</dd>
            <dd className="w-13 text-right font-mono text-muted-foreground">
              {value != null && max ? ((value / max) * 100).toFixed(1) + "%" : missingValue}
            </dd>
          </div>
        ))}
      </dl>
      <p className="text-2xs text-muted-foreground">
        {gt`Estimates use loaded text only. Totals may differ from reported usage.`}
      </p>
      <dl className="space-y-1.5 border-t border-border pt-3">
        {(
          [
            [gt`Input`, count(input)],
            [gt`Cached`, count(cached) + (hitRate == null ? "" : " (" + hitRate.toFixed(1) + "%)")],
            [gt`Output`, count(output)],
            [gt`Reasoning`, count(reasoning)],
          ] as const
        ).map(([label, value]) => (
          <div key={label} className="flex justify-between">
            <dt>{label}</dt>
            <dd className="font-mono">{value}</dd>
          </div>
        ))}
      </dl>
      {threshold && context ? (
        <div className="flex justify-between border-t border-border pt-2">
          <span>{gt`Until auto-compact`}</span>
          <span className="font-mono">{count(Math.max(0, threshold - context.usedTokens))}</span>
        </div>
      ) : null}
    </div>
  );
}

export function Telemetry({ thread, context, onTrajectory }: Props & { onTrajectory: () => void }) {
  const gt = useGT();
  const metrics = useHarnessMetrics(thread);
  const { index, partial } = metrics;
  const percent = context?.usedPercentage;
  return (
    <div className="flex h-7 items-center gap-3 overflow-x-auto px-1 font-mono text-2xs whitespace-nowrap text-muted-foreground tabular-nums [scrollbar-width:none]">
      <Popover>
        <PopoverTrigger>
          <span className="flex h-full items-center gap-1.5 hover:text-foreground">
            <GaugeIcon className="size-3.5" /> {gt`Ctx`} {compact(context?.usedTokens)} /{" "}
            {compact(context?.maxTokens || null)}
            {percent != null ? (
              <>
                <span>({Math.round(percent)}%)</span>
                <span className="h-1 w-12 overflow-hidden rounded-full bg-muted-foreground/20">
                  <span
                    className={percent >= 90 ? "block h-full bg-warning" : "block h-full bg-info"}
                    style={{ width: percent + "%" }}
                  />
                </span>
              </>
            ) : null}
          </span>
        </PopoverTrigger>
        <PopoverPopup side="top" align="start" width="md">
          <Breakdown thread={thread} context={context} metrics={metrics} />
        </PopoverPopup>
      </Popover>
      <GenerationSpeed thread={thread} index={index} turn={metrics.turn} />
      <button
        type="button"
        onClick={onTrajectory}
        className="ml-auto flex h-full items-center gap-1 hover:text-foreground"
      >
        <MessagesSquareIcon className="size-3" />
        {index.turns}
        {partial ? "+" : ""} {gt`turns`}
      </button>
      <button
        type="button"
        onClick={onTrajectory}
        className="flex h-full items-center gap-1 hover:text-foreground"
      >
        <WrenchIcon className="size-3" />
        {index.calls}
        {partial ? "+" : ""} {gt`tools`}
      </button>
    </div>
  );
}
