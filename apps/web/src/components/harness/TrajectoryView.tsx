import { useGT } from "gt-react";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  ActivityIcon,
  NetworkIcon,
  ChartColumnIcon,
  ChevronRightIcon,
  Clock3Icon,
  LayersIcon,
  MessagesSquareIcon,
  WrenchIcon,
} from "lucide-react";
import { LegendList, type LegendListRef } from "@legendapp/list/react";
import type { OrchestrationV2TurnItem as Item } from "@t3tools/contracts/orchestrationV2";
import { memo, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useThreadVisibleTurnItems, useThreadHistory } from "~/state/entities";
import { threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Block, EventRow, TurnLabel } from "./EventRows";
import { ExportButton } from "./ExportButton";
import { useInsights } from "./insights";
import { useZoom, ZoomButtons } from "./zoom";
import { indexTrajectory, describeItem, matches, type Entry, type EventData } from "./trajectory";
import { listRows, passes, phaseByItem, seek, type Filter, type Step } from "./trajectoryRows";
import { TrajectoryScrubber } from "./TrajectoryScrubber";

export type HarnessView = "chat" | "trajectory" | "context" | "stats" | "agents";

export function HarnessTabs({
  view,
  onChange,
}: {
  view: HarnessView;
  onChange: (value: HarnessView) => void;
}) {
  const gt = useGT();
  return (
    <div
      role="group"
      aria-label={gt`Thread view`}
      className="flex h-8 shrink-0 gap-1 overflow-x-auto [scrollbar-width:none] border-b border-border px-2 sm:gap-4 sm:px-4 text-xs"
    >
      {(
        [
          [gt`Chat`, MessagesSquareIcon, "chat"],
          [gt`Trajectory`, ActivityIcon, "trajectory"],
          [gt`Context`, LayersIcon, "context"],
          [gt`Stats`, ChartColumnIcon, "stats"],
          [gt`Agents`, NetworkIcon, "agents"],
        ] as const
      ).map(([label, Icon, value]) => {
        const selected = view === value;
        return (
          <button
            type="button"
            key={value}
            aria-pressed={selected}
            onClick={() => onChange(value)}
            className={cn(
              "flex shrink-0 items-center gap-1.5 border-b-2 px-1 font-medium",
              selected
                ? "border-foreground text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            <Icon className="size-3.5" />
            {label}
          </button>
        );
      })}
    </div>
  );
}

const STEP_WIDTH = 14;

const Swimlanes = memo(function Swimlanes({
  steps,
  duration,
  jump,
  cursor,
  warnings,
  phases,
}: {
  steps: Step[];
  duration: boolean;
  jump: (id: string) => void;
  cursor: string | null;
  warnings: ReadonlyMap<string, string>;
  phases: ReadonlyMap<string, { label: string; color: string }>;
}) {
  const gt = useGT();
  const { view, track, zoomBy, showAll } = useZoom({
    count: steps.length,
    step: STEP_WIDTH,
    inset: 16,
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep the selected event visible when scrubbing or navigating with the keyboard.
  useEffect(() => {
    if (!cursor) return;
    const node = view.current;
    const block = node?.querySelector('[aria-current="true"]');
    if (!node || !block) return;
    const lane = node.getBoundingClientRect();
    const rect = block.getBoundingClientRect();
    if (rect.right <= lane.left || rect.left >= lane.right) {
      node.scrollBy((rect.left + rect.right - lane.left - lane.right) / 2, 0);
    }
  }, [cursor, view]);
  return (
    <div className="flex shrink-0 items-start border-y border-border bg-muted/20 py-2">
      <div className="grid w-16 shrink-0 grid-rows-3 border-r border-border pl-3 font-mono text-2xs leading-6 text-muted-foreground">
        <span>{gt`Input`}</span>
        <span>{gt`Model`}</span>
        <span>{gt`Tools`}</span>
      </div>
      <div ref={view} className="min-w-0 flex-1 overflow-x-auto px-2 pb-2 [scrollbar-width:thin]">
        <div
          ref={track}
          className="relative flex h-18"
          // --zoom is set on the node itself, so zooming never re-renders thousands of blocks.
          style={{
            width: `max(100%, calc(max(100%, ${steps.length * STEP_WIDTH}px) * var(--zoom, 1)))`,
          }}
        >
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-6 h-6 border-y border-border/60"
          />
          {steps.map(({ data, role }) => (
            <div
              key={data.id}
              className="relative grid basis-0 grid-rows-3"
              style={{
                minWidth: "min(10px, calc(10px * var(--zoom, 1)))",
                flexGrow: duration ? Math.max(1, data.durationMs ?? 1) : 1,
              }}
            >
              <Block
                role={role}
                data={data}
                jump={jump}
                current={data.id === cursor}
                warning={warnings.get(data.id)}
                phase={phases.get(data.id)?.label}
              />
              {phases.size > 0 && (
                <span
                  data-phase={phases.get(data.id)?.label}
                  className={cn("absolute inset-x-0 -bottom-1.5 h-1", phases.get(data.id)?.color)}
                />
              )}
            </div>
          ))}
        </div>
      </div>
      <div className="flex h-18 shrink-0 flex-col justify-center border-l border-border px-1">
        <ZoomButtons zoomBy={zoomBy} showAll={showAll} />
      </div>
    </div>
  );
});

export function HistoryButton({
  thread,
  anchors,
}: {
  thread: ScopedThreadRef;
  anchors: ReturnType<typeof indexTrajectory>["deferred"];
}) {
  const gt = useGT();
  const history = useThreadHistory(thread);
  const load = useAtomCommand(threadEnvironment.loadEarlierHistory, { reportFailure: false });
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const lastRequest = useRef<string | null>(null);
  const anchor = anchors[0];
  const gap = history.gaps?.[0];
  const request = anchor
    ? JSON.stringify(["work", anchor.id, anchor.cursor])
    : gap
      ? JSON.stringify(["gap", gap.seamItemId, gap.cursor])
      : history.hasMoreHistory && history.historyCursor
        ? "start:" + history.historyCursor
        : null;
  const fetchMore = useStableCallback(async () => {
    if (!request || pending || history.loading) return;
    lastRequest.current = request;
    setPending(true);
    setFailed(false);
    try {
      const target = anchor
        ? { workAnchorId: anchor.id }
        : gap
          ? { gapSeamItemId: gap.seamItemId }
          : { throughStart: true };
      const result = await load({
        environmentId: thread.environmentId,
        input: { threadId: thread.threadId, ...target },
      });
      if (result._tag === "Failure" || result.value._tag === "error") setFailed(true);
    } catch {
      setFailed(true);
    }
    setPending(false);
  });

  // Each response can reveal another gap or deferred turn. Wait for a new cursor
  // before continuing so a stale page cannot trigger an endless retry loop.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Load older pages only while the history view is mounted.
  useEffect(() => {
    if (!request || pending || history.loading || history.error || failed) return;
    if (lastRequest.current !== request) void fetchMore();
  }, [request, pending, history.loading, history.error, failed, fetchMore]);

  if (!request) return null;
  return (
    <Button
      size="compact"
      variant="outline"
      disabled={pending || history.loading}
      onClick={() => void fetchMore()}
    >
      {pending || history.loading
        ? gt`Loading…`
        : failed || history.error
          ? gt`Retry history`
          : gt`Load more history`}
    </Button>
  );
}

const useFilterLabels = () => {
  const gt = useGT();
  return [
    ["all", gt`All`],
    ["thinking", gt`Thinking`],
    ["reads", gt`Reads`],
    ["search", gt`Search`],
    ["edits", gt`Edits`],
    ["shell", gt`Shell`],
    ["agents", gt`Agents`],
    ["errors", gt`Errors`],
    ["warnings", gt`Warnings`],
  ] as const satisfies readonly (readonly [Filter, string])[];
};

export function Trajectory({
  thread,
  bottom,
  focus,
}: {
  thread: ScopedThreadRef;
  bottom: number;
  /** An event to bring into view on opening. */
  focus?: string | undefined;
}) {
  const gt = useGT();
  const filterLabels = useFilterLabels();
  const [duration, setDuration] = useState(false);
  const [callsOnly, setCallsOnly] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const [details, setDetails] = useState(() => new Map<Item, { item: Item; data: EventData }>());
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set<string>());
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set<string>());
  const [cursor, setCursor] = useState<string | null>(focus ?? null);
  // The event still to be scrolled to: it may first need unfolding, unfiltering or loading.
  const [target, setTarget] = useState<string | null>(focus ?? null);
  const [flash, setFlash] = useState<string | null>(null);
  const section = useRef<HTMLElement>(null);
  const list = useRef<LegendListRef>(null);

  const onLoad = useStableCallback((row: Entry["row"], item: Item) => {
    setDetails((previous) =>
      previous.get(row.item)?.item === item
        ? previous
        : new Map(previous).set(row.item, {
            item,
            data: { ...describeItem(item), id: row.item.id },
          }),
    );
  });
  const toggle = (set: ReadonlySet<string>, id: string) => {
    const next = new Set(set);
    if (!next.delete(id)) next.add(id);
    return next;
  };
  const onToggle = useStableCallback((id: string) => {
    setCursor(id);
    setExpanded((previous) => toggle(previous, id));
  });
  const onFlashed = useStableCallback(() => setFlash(null));
  const jump = useStableCallback((id: string) => {
    setCursor(id);
    setTarget(id);
  });
  // A new event chosen outside the view becomes the pending jump, whatever was filtered.
  const [seenFocus, setSeenFocus] = useState(focus);
  if (focus !== seenFocus) {
    setSeenFocus(focus);
    if (focus) {
      setFilter("all");
      setSearch("");
      setCallsOnly(false);
      setCursor(focus);
      setTarget(focus);
    }
  }

  const rows = useThreadVisibleTurnItems(thread);
  const index = indexTrajectory(rows, { thinking: true });
  const insights = useInsights(thread);
  const warnings = new Map<string, string>();
  for (const { itemId, message } of insights.warnings) {
    const previous = warnings.get(itemId);
    warnings.set(itemId, previous ? previous + "\n" + message : message);
  }
  const phases = phaseByItem(rows, insights.phases);
  const query = search.trim().toLowerCase();
  const steps = index.entries.flatMap((entry) => {
    if (callsOnly && entry.role !== "TOOL") return [];
    const data = details.get(entry.row.item)?.data ?? describeItem(entry.row.item);
    const step = { ...entry, data };
    return passes(filter, step, warnings.has(entry.row.item.id)) && matches(entry.role, data, query)
      ? [step]
      : [];
  });
  const items = listRows(steps, {
    fold: !query && filter !== "reads" && filter !== "search",
    opened,
    reveal: cursor,
    warned: (id) => warnings.has(id),
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Scrolls the virtualized list once the chosen event has a row in it.
  useEffect(() => {
    if (!target) return;
    const at = items.findIndex((row) => row.kind === "step" && row.key === target);
    // Not loaded yet: keep waiting for history to bring it in.
    if (at < 0) return;
    const frame = requestAnimationFrame(() => {
      const scroll = () =>
        list.current?.scrollToIndex({ index: at, viewPosition: 0.5, animated: false });
      // Rows above may be measured only after the first scroll, so settle with a second one.
      void scroll()?.then(scroll);
      setFlash(target);
      setTarget(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [target, items, list]);

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    const element = event.target as HTMLElement;
    if (element.matches("input:not([type=range]), textarea, select, [contenteditable=true]"))
      return;
    const at = steps.findIndex(({ row }) => row.item.id === cursor);
    const go = (direction: 1 | -1, test: (step: Step) => boolean = () => true) => {
      let from = at;
      if (from < 0) {
        // Start from what is on screen rather than from the top of a long thread.
        const state = list.current?.getState();
        const row = items[(direction === 1 ? state?.start : state?.end) ?? -1];
        const id = row?.kind === "step" ? row.key : row?.id;
        const seen = steps.findIndex((step) => step.row.item.id === id);
        if (seen >= 0) from = seen - direction;
      }
      const step = seek(steps, from, direction, test);
      if (!step) return;
      jump(step.row.item.id);
      // Virtualization can unmount a focused row, which would end keyboard control.
      section.current?.focus({ preventScroll: true });
    };
    switch (event.key.toLowerCase()) {
      case "/":
        section.current?.querySelector<HTMLInputElement>('input[type="search"]')?.focus();
        break;
      case "j":
        go(1);
        break;
      case "k":
        go(-1);
        break;
      case "e":
        go(1, ({ data }) => data.status === "failed");
        break;
      case "w":
        go(1, ({ row }) => warnings.has(row.item.id));
        break;
      case "[":
        go(-1, ({ row }) => row.item.type === "subagent");
        break;
      case "]":
        go(1, ({ row }) => row.item.type === "subagent");
        break;
      case " ":
        // A focused control keeps its own space bar.
        if (element.closest("button, a, input") || !cursor) return;
        onToggle(cursor);
        break;
      case "escape":
        if (!cursor) return;
        if (expanded.has(cursor)) setExpanded((previous) => toggle(previous, cursor));
        else setCursor(null);
        break;
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <section
      ref={section}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      aria-label={gt`Trajectory`}
      aria-keyshortcuts="J K E W Space Escape [ ]"
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background text-xs text-foreground tabular-nums outline-none"
      style={{ marginBottom: bottom }}
    >
      <div className="flex shrink-0 flex-wrap items-center gap-2 px-3 py-2">
        <Button
          size="compact"
          variant={duration ? "secondary" : "ghost-muted"}
          aria-pressed={duration}
          onClick={() => setDuration(!duration)}
        >
          <Clock3Icon />
          {gt`Duration`}
        </Button>
        <span className="text-muted-foreground">
          {index.turns} {gt`Turns`}
        </span>
        <Button
          size="compact"
          variant={callsOnly ? "secondary" : "ghost-muted"}
          aria-pressed={callsOnly}
          onClick={() => setCallsOnly(!callsOnly)}
        >
          <WrenchIcon />
          {index.calls} {gt`Calls`}
        </Button>
        <ExportButton events={steps.map(({ turn, role, data }) => ({ turn, role, ...data }))} />
        <HistoryButton thread={thread} anchors={index.deferred} />
        <div className="ml-auto w-48 max-w-full">
          <Input
            type="search"
            size="compact"
            aria-label={gt`Search trajectory`}
            placeholder={gt`Search`}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>
      <div
        role="group"
        aria-label={gt`Filter events`}
        className="flex shrink-0 gap-1 overflow-x-auto px-3 pb-2 [scrollbar-width:none] *:shrink-0"
      >
        {filterLabels.map(([value, label]) => (
          <Button
            key={value}
            size="compact"
            variant={filter === value ? "secondary" : "ghost-muted"}
            aria-pressed={filter === value}
            onClick={() => setFilter(value)}
          >
            {label}
          </Button>
        ))}
      </div>
      <Swimlanes
        steps={steps}
        duration={duration}
        jump={jump}
        cursor={cursor}
        warnings={warnings}
        phases={phases}
      />
      <TrajectoryScrubber steps={steps} cursor={cursor} onSeek={jump} />
      {!items.length ? (
        <p className="min-h-0 flex-1 py-8 text-center text-muted-foreground">
          {query || callsOnly || filter !== "all" ? gt`No matching events` : gt`No events yet`}
        </p>
      ) : (
        <LegendList
          ref={list}
          className="min-h-0 flex-1 overscroll-contain"
          data={items}
          keyExtractor={(row) => row.key}
          getItemType={(row) => row.kind}
          estimatedItemSize={37}
          extraData={{ expanded, cursor, details, flash, insights }}
          // Follows the latest event until you scroll away from the end.
          initialScrollAtEnd={!focus}
          maintainScrollAtEnd
          maintainScrollAtEndThreshold={0.05}
          maintainVisibleContentPosition={{ data: true, size: true }}
          renderItem={({ item: row }) => {
            if (row.kind === "fold")
              return (
                <div className="grid grid-cols-[4rem_minmax(0,1fr)] border-b border-border/60">
                  <TurnLabel turn={row.turn} />
                  <button
                    type="button"
                    aria-expanded={row.open}
                    onClick={() => {
                      // Folding away the current event must also let go of it, or it reopens.
                      if (row.steps.some((step) => step.row.item.id === cursor)) setCursor(null);
                      setOpened((previous) => {
                        const next = new Set(previous);
                        if (row.open) next.delete(row.id);
                        else next.add(row.id);
                        return next;
                      });
                    }}
                    className="flex h-9 items-center gap-2 px-2 text-left text-muted-foreground hover:bg-muted/70"
                  >
                    <ChevronRightIcon className={cn("size-3 shrink-0", row.open && "rotate-90")} />
                    {gt`${{ count: row.steps.length }} reads and searches`}
                  </button>
                </div>
              );
            const { step } = row;
            const id = step.row.item.id;
            return (
              <EventRow
                row={step.row}
                item={details.get(step.row.item)?.item ?? step.row.item}
                data={step.data}
                role={step.role}
                turn={row.turn}
                environmentId={thread.environmentId}
                onLoad={onLoad}
                expanded={expanded.has(id)}
                onToggle={onToggle}
                current={cursor === id}
                warning={warnings.get(id)}
                flash={flash === id}
                onFlashed={onFlashed}
              />
            );
          }}
        />
      )}
    </section>
  );
}
