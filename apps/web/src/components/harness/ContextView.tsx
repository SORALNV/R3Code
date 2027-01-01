import { ContextEfficiency, Growth } from "./ContextEfficiency";
import { useGT } from "gt-react";
import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useState } from "react";
import { useThreadOutline } from "~/state/entities";
import { maskCredentials } from "~/lib/credentialMasking";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { ContextChart, type ContextChartPoint } from "./ContextChart";
import { useContextData } from "./contextData";
import { PARTS, type ContextCall, type ContextPoint } from "./contextModel";
import { compact, DataTable, height, markAbove, Section, Tiles } from "./parts";
import { evenEdges, sourceSegments, type Source } from "./sourceModel";
import { SourceKey, SourceName, SourcePins, useSourceInfo, type SourceInfo } from "./sources";
import { HistoryButton } from "./TrajectoryView";
import { missingValue } from "./trajectory";
import { callSummary } from "./turnStats";
import {
  COLUMN_GAP,
  columnSize,
  columnTrack,
  DEFAULT_TURN_WINDOW,
  useZoom,
  ZoomBar,
  ZoomButtons,
} from "./zoom";

const PART_COLOR = {
  system: "bg-muted-foreground/75",
  tools: "bg-sky-500",
  mcp: "bg-indigo-500",
  instructions: "bg-emerald-600",
  hooks: "bg-rose-500",
  carry: "bg-cyan-600",
  handoff: "bg-lime-600",
  other: "bg-muted-foreground/45",
  reasoning: "bg-chart-reasoning",
  user: "bg-blue-500",
  call: "bg-chart-call",
  reply: "bg-chart-model",
  result: "bg-chart-tool",
};

const PART_FILL: Record<keyof typeof PART_COLOR, string> = {
  system: "var(--color-muted-foreground)",
  tools: "var(--color-sky-500)",
  mcp: "var(--color-indigo-500)",
  instructions: "var(--color-emerald-600)",
  hooks: "var(--color-rose-500)",
  carry: "var(--color-cyan-600)",
  handoff: "var(--color-lime-600)",
  other: "var(--color-muted-foreground)",
  reasoning: "var(--color-chart-reasoning)",
  user: "var(--color-blue-500)",
  call: "var(--color-chart-call)",
  reply: "var(--color-chart-model)",
  result: "var(--color-chart-tool)",
};

const PART_OPACITY: Partial<Record<keyof typeof PART_COLOR, number>> = {
  system: 0.75,
  other: 0.45,
};

export const STUDIO_PARTS = new Set<(typeof PARTS)[number]>([
  "tools",
  "mcp",
  "instructions",
  "hooks",
]);

export function partColor(part: keyof typeof PART_COLOR, point?: ContextPoint) {
  return part === "other" && point && (!point.known || point.pending)
    ? "bg-chart-unknown dark:inset-ring dark:inset-ring-white/35"
    : PART_COLOR[part];
}

export function usePartLabels() {
  const gt = useGT();
  return {
    system: gt`System / Tools`,
    systemPrompt: gt`System prompt`,
    tools: gt`Tool schemas`,
    mcp: gt`MCP tools`,
    instructions: gt`Skills & instructions`,
    hooks: gt`Hooks`,
    carry: gt`Retained after compaction`,
    handoff: gt`Handoff text`,
    other: gt`Other overhead`,
    reasoning: gt`Thinking`,
    user: gt`Your messages`,
    call: gt`Tool calls`,
    reply: gt`Replies`,
    result: gt`Tool results`,
  };
}

export function partLabel(
  part: (typeof PARTS)[number],
  labels: ReturnType<typeof usePartLabels>,
  point?: ContextPoint,
) {
  if (part === "system" && point?.hasBreakdown) return labels.systemPrompt;
  return labels[part];
}

const percent = (value: number, total: number | null) => {
  if (!total) return missingValue;
  const ratio = value / total;
  // Never round a partial share up to 100%.
  return (ratio * 100).toFixed(ratio < 0.1 || (ratio < 1 && ratio >= 0.995) ? 1 : 0) + "%";
};

type Segment = {
  key?: string;
  name: string;
  value: number;
  color: string;
  fill?: string;
  opacity?: number;
  pattern?: boolean;
};

// Every part keeps the same slot on every turn, so a turn that reports fewer
// parts never moves the chart under the pointer.
function legendSlotNames(sources: Iterable<readonly Segment[] | null | undefined>) {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const segments of sources) {
    if (!segments) continue;
    for (const segment of segments) {
      if (segment.value >= 1 && !seen.has(segment.name)) {
        seen.add(segment.name);
        names.push(segment.name);
      }
    }
  }
  return names;
}

function Legend({
  slots,
  segments,
  total,
}: {
  slots: readonly string[];
  segments: readonly Segment[];
  total: number | null;
}) {
  const values = new Map(segments.map((segment) => [segment.name, segment]));
  return (
    <dl className="grid auto-rows-5 grid-cols-[repeat(auto-fill,minmax(min(100%,13rem),1fr))] gap-x-4 gap-y-1">
      {slots.map((name) => {
        const segment = values.get(name);
        if (!segment) {
          return (
            <div key={name} aria-hidden>
              <dt />
              <dd />
            </div>
          );
        }
        return (
          <div key={name} className="flex min-w-0 items-center gap-1.5">
            <span aria-hidden className={cn("size-2 shrink-0 rounded-sm", segment.color)} />
            <Tooltip>
              <TooltipTrigger render={<dt className="min-w-0 truncate text-muted-foreground" />}>
                {name}
              </TooltipTrigger>
              <TooltipPopup>{name}</TooltipPopup>
            </Tooltip>
            <dd className="ms-auto shrink-0 whitespace-nowrap tabular-nums">
              {compact(Math.round(segment.value))}{" "}
              <span className="text-muted-foreground">{percent(segment.value, total)}</span>
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

type Column = {
  key: string;
  /** Under the column. */
  label: string;
  total: number;
  /** Bottom to top; null draws a black bar of unknown make-up. */
  segments: readonly Segment[] | null;
  marked: boolean;
  description: string;
  /** The figures shown above the chart while this column is pointed at. */
  title: string;
  /** In place of the legend when the make-up is unknown. */
  note?: string | undefined;
  source: Source | null;
};

function Columns({
  columns,
  max,
  info,
  onOpen,
}: {
  columns: readonly Column[];
  info: SourceInfo;
  max: number;
  onOpen: (key: string) => void;
}) {
  const gt = useGT();
  const [hovered, setHovered] = useState<string | null>(null);
  const { view, track, zoomBy, showAll } = useZoom({
    count: columns.length,
    step: 6,
    startAtEnd: true,
  });
  const shown = columns.find((column) => column.key === hovered) ?? columns.at(-1);
  const legendSlots = legendSlotNames(columns.map((column) => column.segments));
  const segments = sourceSegments(
    columns.map((column) => column.source),
    evenEdges(columns.length),
  );
  const labelEvery =
    columns.length > 400 ? 100 : columns.length > 60 ? 20 : columns.length > 24 ? 5 : 1;
  return (
    <div className="space-y-2">
      <div className="min-h-12 space-y-1">
        {shown && (
          <>
            <p className="flex flex-wrap items-center gap-x-2">
              <span>{shown.title}</span>
              {shown.source && <SourceName source={shown.source} info={info} />}
            </p>
            {shown.segments ? (
              <Legend
                slots={legendSlots}
                segments={shown.segments.filter((segment) => segment.value >= 1)}
                total={shown.total}
              />
            ) : (
              <p className="text-muted-foreground">{shown.note}</p>
            )}
          </>
        )}
      </div>
      <div className="flex justify-end">
        <ZoomButtons zoomBy={zoomBy} showAll={showAll} />
      </div>
      <div className="flex gap-2">
        <div className="relative mt-6 h-48 w-14 shrink-0 text-right text-2xs text-muted-foreground">
          <span className="absolute top-0 right-0">{compact(max)}</span>
          <span className="absolute top-1/2 right-0 -translate-y-1/2">{compact(max / 2)}</span>
          <span className="absolute right-0 bottom-0">0</span>
        </div>
        <div
          ref={view}
          className="min-w-0 flex-1 overflow-x-auto select-none data-panning:cursor-grabbing [scrollbar-width:thin]"
        >
          <div ref={track} style={columnTrack(columns.length, 6)}>
            <SourcePins segments={segments} info={info} className="mb-1" />
            <div className="relative flex">
              <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-48">
                <div className="absolute inset-x-0 top-0 border-t border-border/60" />
                <div className="absolute inset-x-0 top-1/2 border-t border-border/60" />
              </div>
              {columns.map((column, index) => (
                <button
                  key={column.key}
                  type="button"
                  aria-label={column.description}
                  onPointerEnter={() => setHovered(column.key)}
                  onFocus={() => setHovered(column.key)}
                  onClick={() => onOpen(column.key)}
                  style={columnSize(6)}
                  className={cn(
                    "@container flex flex-1 basis-0 flex-col hover:bg-muted focus-visible:inset-ring-2 focus-visible:inset-ring-ring",
                    COLUMN_GAP,
                    shown?.key === column.key && "bg-muted/60",
                  )}
                >
                  <span className="relative flex h-48 flex-col justify-end border-b border-border">
                    {column.segments ? (
                      <span
                        className="flex flex-col-reverse overflow-hidden rounded-t"
                        style={height(column.total, max)}
                      >
                        {column.segments.map((segment) => (
                          <span
                            key={segment.name}
                            className={segment.color}
                            style={{ flexGrow: segment.value, flexBasis: 0 }}
                          />
                        ))}
                      </span>
                    ) : (
                      <span
                        className="rounded-t border border-b-0 border-muted-foreground/50 bg-chart-unknown"
                        style={height(column.total, max)}
                      />
                    )}
                    {column.marked && (
                      <span
                        className="absolute inset-x-px mb-0.5 h-1 rounded-full bg-chart-compaction"
                        style={{ bottom: markAbove(column.total, max) }}
                      />
                    )}
                  </span>
                  <span className="relative h-4 text-2xs text-muted-foreground">
                    {column.label && (
                      <span
                        className={cn(
                          "absolute whitespace-nowrap",
                          index === 0
                            ? "left-0"
                            : index === columns.length - 1
                              ? "right-0"
                              : "left-1/2 -translate-x-1/2",
                          // Zoomed in far enough, every column has room for its number.
                          index % labelEvery !== 0 && "hidden @min-[1.125rem]:inline",
                        )}
                      >
                        {column.label}
                      </span>
                    )}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
      <SourceKey segments={segments} info={info} />
      {columns.some((column) => column.marked) && (
        <p className="flex items-center gap-2 text-2xs text-muted-foreground">
          <span aria-hidden className="h-1 w-3 rounded-full bg-chart-compaction" />
          {gt`Context was compacted`}
        </p>
      )}
    </div>
  );
}

function Toggle({
  options,
  value,
  onChange,
}: {
  options: ReadonlyArray<readonly [string, string]>;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="flex gap-1">
      {options.map(([key, label]) => (
        <Button
          key={key}
          size="compact"
          variant={value === key ? "secondary" : "ghost-muted"}
          aria-pressed={value === key}
          onClick={() => onChange(key)}
        >
          {label}
        </Button>
      ))}
    </div>
  );
}

/** Text the current context is mostly made of, by tool and by single call. */
function ToolContext({
  calls,
  used,
  openEvent,
}: {
  calls: readonly ContextCall[];
  used: number;
  openEvent: (itemId: string) => void;
}) {
  const gt = useGT();
  const tools = new Map<string, { calls: number; input: number; result: number }>();
  for (const { name, call, result } of calls) {
    const tool = tools.get(name) ?? { calls: 0, input: 0, result: 0 };
    tool.calls++;
    tool.input += call;
    tool.result += result;
    tools.set(name, tool);
  }
  const ranked = [...tools].toSorted((a, b) => b[1].input + b[1].result - a[1].input - a[1].result);
  const largest = calls.toSorted((a, b) => b.call + b.result - a.call - a.result).slice(0, 10);
  if (!calls.length) return null;
  return (
    <>
      <Section title={gt`Context used by each tool`}>
        <DataTable
          head={[gt`Tool`, gt`Calls`, gt`Input`, gt`Results`, gt`Share`]}
          rows={ranked.map(([name, tool]) => ({
            key: name,
            cells: [
              <span key="name" className="block max-w-64 truncate font-mono">
                {name}
              </span>,
              tool.calls.toLocaleString(),
              compact(tool.input),
              compact(tool.result),
              <span key="share" className="flex items-center justify-end gap-2">
                <span aria-hidden className="h-1.5 w-20 overflow-hidden rounded-full bg-muted">
                  <span
                    className={cn("block h-full", PART_COLOR.result)}
                    style={{
                      width: Math.min(100, ((tool.input + tool.result) / used) * 100) + "%",
                    }}
                  />
                </span>
                <span className="w-9">{percent(tool.input + tool.result, used)}</span>
              </span>,
            ],
          }))}
        />
      </Section>
      <Section title={gt`Largest items in the context`}>
        <ol>
          {largest.map((call) => {
            const summary = maskCredentials(callSummary(call.item))
              .slice(0, 300)
              .replace(/\s+/g, " ")
              .trim();
            return (
              <li key={call.itemId}>
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <button
                        type="button"
                        onClick={() => openEvent(call.itemId)}
                        className="flex w-full items-center gap-2 border-b border-border/50 py-1 text-left hover:bg-muted"
                      />
                    }
                  >
                    <span className="w-8 shrink-0 text-muted-foreground">
                      {call.turn === null ? "" : "#" + call.turn}
                    </span>
                    <span className="max-w-32 shrink-0 truncate font-mono">{call.name}</span>
                    <span className="min-w-0 flex-1 truncate font-mono text-muted-foreground">
                      {summary}
                    </span>
                    <span className="shrink-0">{compact(call.call + call.result)} tok</span>
                  </TooltipTrigger>
                  <TooltipPopup>
                    <div className="max-w-96 font-mono break-words">{summary || call.name}</div>
                  </TooltipPopup>
                </Tooltip>
              </li>
            );
          })}
        </ol>
      </Section>
    </>
  );
}

export function ContextView({
  thread,
  context,
  bottom,
  openEvent,
}: {
  thread: ScopedThreadRef;
  context: ContextWindowSnapshot | null;
  bottom: number;
  openEvent: (itemId: string) => void;
}) {
  const gt = useGT();
  const labels = usePartLabels();
  const [mode, setMode] = useState("parts");
  const [table, setTable] = useState(false);
  const data = useContextData(thread);
  const { points } = data;
  const info = useSourceInfo(thread.environmentId);
  const sourceOf = (point: ContextPoint) => data.sources.get(point.key) ?? null;
  const activeProviderThread = useThreadOutline(thread)?.projection.thread?.activeProviderThreadId;
  const latest = points.findLast(
    (point) =>
      point.kind === "turn" && (!activeProviderThread || point.thread === activeProviderThread),
  );
  const latestSource = latest && sourceOf(latest);
  const used = latest?.used ?? context?.usedTokens ?? null;
  const max = latest?.max ?? context?.maxTokens ?? null;
  const threshold = latest?.threshold ?? context?.autoCompactThreshold ?? null;

  const unknownLabel = (point: ContextPoint) => {
    const count = point.missingDetails;
    if (point.expired) return gt`Unknown · expired outputs: ${point.expired}`;
    if (!point.known && count) return gt`Unknown · missing history + ${count} incomplete items`;
    if (!point.known) return gt`Unknown · missing history`;
    if (count) return gt`Unknown · incomplete items: ${count}`;
    return labels.other;
  };
  const partSegments = (point: ContextPoint) =>
    point.parts &&
    PARTS.map((part) => ({
      key: part,
      name: part === "other" ? unknownLabel(point) : partLabel(part, labels, point),
      value: point.parts![part],
      color: partColor(part, point),
      fill: PART_FILL[part],
      opacity: PART_OPACITY[part] ?? 1,
      pattern: part === "other" && (!point.known || point.pending),
    }));
  const cacheSegments = ({ usage }: ContextPoint) => {
    if (usage?.inputTokens === undefined) return null;
    if (usage.cachedInputTokens === undefined) return null;
    const cached = Math.min(usage.cachedInputTokens, usage.inputTokens);
    return [
      {
        key: "cached",
        name: gt`Read from cache`,
        value: cached,
        color: "bg-chart-cache",
        fill: "var(--color-chart-cache)",
      },
      {
        key: "new",
        name: gt`New input`,
        value: usage.inputTokens - cached,
        color: "bg-blue-500",
        fill: "var(--color-blue-500)",
      },
      {
        key: "output",
        name: gt`Output`,
        value: usage.outputTokens ?? 0,
        color: "bg-chart-model",
        fill: "var(--color-chart-model)",
      },
    ];
  };
  const name = (point: ContextPoint) =>
    point.kind === "compaction"
      ? point.turn === null
        ? gt`Before compaction`
        : gt`Before compaction, turn ${point.turn}`
      : point.turn === null
        ? gt`Turn`
        : gt`Turn ${point.turn}`;
  // Growth since the point before, in the same harness thread.
  const previous = new Map<string, number>();
  const last = new Map<string, number>();
  for (const point of points) {
    const before = last.get(point.thread);
    if (before !== undefined) previous.set(point.key, before);
    last.set(point.thread, point.kind === "compaction" ? (point.after ?? 0) : point.used);
  }
  const delta = (point: ContextPoint) => {
    const before = previous.get(point.key);
    if (before === undefined || !before) return "";
    const change = point.used - before;
    return (change < 0 ? "−" : "+") + compact(Math.abs(change));
  };
  const growth = points.flatMap((point) => {
    const before = previous.get(point.key);
    return point.kind === "turn" && before && point.used > before ? [point.used - before] : [];
  });
  const compactions = data.rows.filter(
    ({ item }) => item.type === "compaction" && item.status === "completed",
  ).length;
  const partial = data.history.hasMoreHistory || !!data.history.gaps?.length;

  const unknownSegment = (point: ContextPoint) => ({
    key: "unknown",
    name: unknownLabel(point),
    value: point.used,
    color: partColor("other", point),
    fill: "var(--color-muted-foreground)",
    pattern: true,
  });
  const contextChartPoints: ContextChartPoint[] = points.map((point) => {
    const segments = mode === "parts" ? partSegments(point) : cacheSegments(point);
    const note = segments
      ? undefined
      : point.pending
        ? data.failed
          ? gt`Detail unavailable`
          : gt`Reading tool output…`
        : gt`Load more history to see what fills it.`;
    return {
      key: point.key,
      label:
        point.kind === "compaction"
          ? gt`Compaction`
          : point.turn === null
            ? gt`Turn`
            : gt`Turn ${point.turn}`,
      used: point.used,
      max: point.max,
      compacted: point.compacted,
      source: sourceOf(point),
      segments: segments ?? [unknownSegment(point)],
      title:
        name(point) +
        " · " +
        compact(point.used) +
        (point.max ? " / " + compact(point.max) : "") +
        " tok" +
        (delta(point) && " · " + delta(point)) +
        (point.after === null ? "" : " → " + compact(point.after)),
      description: name(point) + " · " + compact(point.used) + " tok",
      note,
    };
  });

  const turnInputs = data.turnInputs.map((entry) => {
    const cached = entry.cached ?? 0;
    const label = entry.turn === null ? gt`Turn` : gt`Turn ${entry.turn}`;
    return {
      entry,
      label,
      total: entry.total,
      hit: entry.cached === null ? null : percent(cached, entry.total),
      segments: [
        { name: gt`Read from cache`, value: cached, color: "bg-chart-cache" },
        { name: gt`Written to cache`, value: entry.written, color: "bg-chart-tool" },
        {
          name: gt`Uncached input`,
          value: entry.uncached,
          color: "bg-blue-500",
        },
      ],
    };
  });
  const recentInputs = turnInputs.slice(-DEFAULT_TURN_WINDOW);
  const [selected, setSelected] = useState<string | null>(null);
  const selection = points.find((p) => p.key === selected);
  const open = (key: string) => {
    const itemId =
      data.turnInputs.find((value) => value.key === key)?.itemId ??
      points.find((value) => value.key === key)?.itemId;
    if (itemId) openEvent(itemId);
  };
  const tableParts = PARTS.filter(
    (part) => !STUDIO_PARTS.has(part) || points.some((point) => (point.parts?.[part] ?? 0) > 0),
  );
  const tableHasBreakdown = points.some((point) => point.hasBreakdown);
  const latestSegments = latest && partSegments(latest);
  const latestLegendSlots = legendSlotNames(points.map((point) => partSegments(point)));
  const hit =
    latest?.usage?.inputTokens && latest.usage.cachedInputTokens !== undefined
      ? percent(latest.usage.cachedInputTokens, latest.usage.inputTokens)
      : missingValue;
  return (
    <section
      aria-label={gt`Context`}
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overscroll-contain bg-background text-xs text-foreground tabular-nums scrollbar-gutter-both"
      style={{ marginBottom: bottom }}
    >
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-4">
        {(data.windowed || data.failed || data.total > data.loaded) && (
          <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
            {data.loaded < data.requested ? (
              <p>{gt`Reading tool output… ${data.loaded} of ${data.requested}`}</p>
            ) : data.loadingNodes ? (
              <p>{gt`Loading the whole thread…`}</p>
            ) : data.windowed || data.failed || data.total > data.requested ? (
              <p>{gt`Partial estimates. Unknown includes missing history or item details. System / Tools is estimated from complete turns of the same provider thread.`}</p>
            ) : null}
            {data.total > data.requested && (
              <Button size="compact" variant="outline" onClick={data.loadMore}>
                {gt`Read more tool output`}
              </Button>
            )}
          </div>
        )}
        <Section
          title={gt`Current context`}
          action={data.windowed && <HistoryButton thread={thread} anchors={data.index.deferred} />}
        >
          <p className="flex flex-wrap items-baseline gap-2">
            <span className="text-2xl font-semibold proportional-nums">
              {used === null ? missingValue : compact(used)}
            </span>
            <span className="text-muted-foreground">
              / {max === null ? missingValue : compact(max)} tok
            </span>
            {used !== null && max !== null && <span>{percent(used, max)}</span>}
            {latestSource && (
              <SourceName source={latestSource} info={info} className="ml-auto self-center" />
            )}
          </p>
          <ZoomBar className="bg-muted">
            {latestSegments?.map((segment) => (
              <span
                key={segment.name}
                className={segment.color}
                style={{ width: (segment.value / (max ?? used ?? 1)) * 100 + "%" }}
              />
            ))}
          </ZoomBar>
          {latestSegments ? (
            <Legend
              slots={latestLegendSlots}
              segments={latestSegments.filter((segment) => segment.value >= 1)}
              total={used}
            />
          ) : (
            <p className="text-muted-foreground">
              {!latest
                ? gt`This harness has not reported a finished turn's context yet.`
                : latest.pending
                  ? data.failed
                    ? gt`Detail unavailable`
                    : gt`Reading tool output…`
                  : gt`Load more history to see what fills it.`}
            </p>
          )}
          {latest?.parts?.carry ? (
            <p className="text-2xs text-muted-foreground">
              {latest.hasBreakdown
                ? gt`Retained context comes from local session logs, falling back to compaction metadata when unavailable.`
                : latest.afterSize === null
                  ? latest.summary
                    ? gt`Retained context is estimated from the compaction summary.`
                    : gt`Retained context is inferred from the smallest post-compaction residual above System / Tools.`
                  : gt`Retained context uses the size after compaction, less System / Tools when included. It may include earlier messages.`}
            </p>
          ) : null}
          {latest?.trimmed && (
            <p className="text-2xs text-muted-foreground">
              {gt`The text adds up to more than the harness reports, so it is scaled down. Old tool results were probably dropped.`}
            </p>
          )}
        </Section>
        <Tiles
          tiles={[
            [
              threshold !== null ? gt`Until auto-compact` : gt`Free`,
              used === null || (threshold ?? max) === null
                ? missingValue
                : compact(Math.max(0, (threshold ?? max)! - used)),
            ],
            [gt`Compactions`, compactions + (partial ? "+" : "")],
            [gt`Cache hit`, hit],
            [
              gt`Growth per turn`,
              growth.length
                ? "+" + compact(Math.round(growth.reduce((a, b) => a + b, 0) / growth.length))
                : missingValue,
            ],
          ]}
        />
        {points.length > 0 && (
          <Section
            title={gt`Context over time`}
            action={
              <div className="flex gap-2">
                {!table && (
                  <Toggle
                    value={mode}
                    onChange={setMode}
                    options={[
                      ["parts", gt`Make-up`],
                      ["cache", gt`Cache`],
                    ]}
                  />
                )}
                <Button
                  size="compact"
                  variant="ghost-muted"
                  aria-pressed={table}
                  onClick={() => setTable(!table)}
                >
                  {table ? gt`Show chart` : gt`Show table`}
                </Button>
              </div>
            }
          >
            {table ? (
              <div className="max-h-96 overflow-y-auto">
                <DataTable
                  head={[
                    gt`Turn`,
                    gt`Model`,
                    gt`Context`,
                    gt`Change`,
                    ...tableParts.map((part) =>
                      part === "other"
                        ? gt`Other / Unknown`
                        : part === "system" && tableHasBreakdown
                          ? labels.systemPrompt
                          : labels[part],
                    ),
                    gt`Read from cache`,
                  ]}
                  rows={points.map((point) => ({
                    key: point.key,
                    cells: [
                      <button
                        key="turn"
                        type="button"
                        className="underline-offset-2 hover:underline"
                        onClick={() => setSelected(point.key)}
                      >
                        {name(point)}
                      </button>,
                      sourceOf(point) ? (
                        <SourceName
                          key="model"
                          source={sourceOf(point)!}
                          info={info}
                          provider={false}
                          className="max-w-48"
                        />
                      ) : (
                        missingValue
                      ),
                      compact(point.used),
                      delta(point) || missingValue,
                      ...tableParts.map((part) =>
                        point.parts ? compact(Math.round(point.parts[part])) : missingValue,
                      ),
                      point.usage?.cachedInputTokens === undefined
                        ? missingValue
                        : compact(point.usage.cachedInputTokens),
                    ],
                  }))}
                />
              </div>
            ) : (
              <ContextChart points={contextChartPoints} info={info} onOpen={setSelected} />
            )}
            {selection && (
              <Growth
                point={selection}
                label={
                  name(selection) + " · " + compact(selection.used) + " tok " + delta(selection)
                }
                openEvent={openEvent}
                close={() => setSelected(null)}
              />
            )}
          </Section>
        )}
        {turnInputs.length > 0 && (
          <Section title={gt`Input sent and cache, by turn`}>
            <Columns
              columns={recentInputs.map(({ entry, label, total, segments, hit }) => ({
                key: entry.key,
                source: data.sources.get(entry.key) ?? null,
                label: entry.turn === null ? "" : String(entry.turn),
                total,
                segments,
                marked: false,
                description: label + " · " + compact(total) + " tok",
                title:
                  label +
                  " · " +
                  compact(total) +
                  " tok" +
                  (hit ? " · " + gt`Cache hit` + " " + hit : ""),
              }))}
              max={Math.max(1, ...recentInputs.map((turn) => turn.total))}
              info={info}
              onOpen={open}
            />
          </Section>
        )}
        <ContextEfficiency calls={data.calls} openEvent={openEvent} />
        {latest && <ToolContext calls={data.calls} used={latest.used} openEvent={openEvent} />}
        <p className="text-2xs text-muted-foreground">
          {gt`Totals are what the harness reports. The make-up is estimated from the text since the last compaction and from reported thinking tokens. When R3Code Studio is connected, system prompt, tool schemas, MCP tools, instructions, hooks, and compaction carry come from local session logs; otherwise system and tool definitions are estimated from the smallest rest seen in the thread, and anything else counts as other. Subagents are not included.`}
        </p>
      </div>
    </section>
  );
}
