import { useGT } from "gt-react";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  ActivityIcon,
  ChartColumnIcon,
  Clock3Icon,
  DownloadIcon,
  LayersIcon,
  MessagesSquareIcon,
  WrenchIcon,
} from "lucide-react";
import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useThreadVisibleTurnItems, useThreadHistory } from "~/state/entities";
import { threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Block, EventRow } from "./EventRows";
import { useZoom, ZoomButtons } from "./zoom";
import { indexTrajectory, describeItem, matches, type Entry, type EventData } from "./trajectory";

export type HarnessView = "chat" | "trajectory" | "context" | "stats";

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
      className="flex h-8 shrink-0 gap-4 border-b border-border px-4 text-xs"
    >
      {(
        [
          [gt`Chat`, MessagesSquareIcon, "chat"],
          [gt`Trajectory`, ActivityIcon, "trajectory"],
          [gt`Context`, LayersIcon, "context"],
          [gt`Stats`, ChartColumnIcon, "stats"],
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
              "flex items-center gap-1.5 border-b-2 px-1 font-medium",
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

type Step = Entry & { data: EventData };

function download(steps: readonly Step[]) {
  const events = steps.map(({ turn, role, data }) => ({ turn, role, ...data }));
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(events, null, 2)], { type: "application/json" }),
  );
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "trajectory.json";
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const STEP_WIDTH = 14;

const Swimlanes = memo(function Swimlanes({
  steps,
  duration,
  jump,
}: {
  steps: Step[];
  duration: boolean;
  jump: (id: string) => void;
}) {
  const gt = useGT();
  const { view, track, zoomBy, showAll } = useZoom({
    count: steps.length,
    step: STEP_WIDTH,
    inset: 16,
  });
  return (
    <div className="flex shrink-0 items-start border-y border-border bg-muted/20 py-2">
      <div className="grid w-16 shrink-0 grid-rows-3 border-r border-border pl-3 font-mono text-2xs leading-6 text-muted-foreground">
        <span>{gt`Input`}</span>
        <span>{gt`Model`}</span>
        <span>{gt`Tools`}</span>
      </div>
      <div ref={view} className="min-w-0 flex-1 overflow-x-auto px-2 [scrollbar-width:thin]">
        <div
          ref={track}
          className="flex h-18 relative"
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
              className="grid basis-0 grid-rows-3"
              style={{
                minWidth: "min(10px, calc(10px * var(--zoom, 1)))",
                flexGrow: duration ? Math.max(1, data.durationMs ?? 1) : 1,
              }}
            >
              <Block role={role} data={data} jump={jump} />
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

export function HistoryButton({ thread, anchors }: { thread: ScopedThreadRef; anchors: string[] }) {
  const gt = useGT();
  const history = useThreadHistory(thread);
  const load = useAtomCommand(threadEnvironment.loadEarlierHistory, { reportFailure: false });
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const gap = history.gaps?.[0];
  if (!history.hasMoreHistory && !gap && !anchors.length) return null;
  const fetchMore = async () => {
    setPending(true);
    setFailed(false);
    try {
      const targets = anchors.length
        ? anchors.slice(0, 10).map((workAnchorId) => ({ workAnchorId }))
        : [gap ? { gapSeamItemId: gap.seamItemId } : { throughStart: true }];
      for (const target of targets) {
        const result = await load({
          environmentId: thread.environmentId,
          input: { threadId: thread.threadId, ...target },
        });
        if (result._tag === "Failure" || result.value._tag === "error") {
          setFailed(true);
          break;
        }
      }
    } catch {
      setFailed(true);
    }
    setPending(false);
  };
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
  const [duration, setDuration] = useState(false);
  const [callsOnly, setCallsOnly] = useState(false);
  const [search, setSearch] = useState("");
  const [details, setDetails] = useState(() => new Map<Entry["row"]["item"], EventData>());
  const onLoad = (row: Entry["row"], data: EventData) => {
    setDetails((previous) => new Map(previous).set(row.item, { ...data, id: row.item.id }));
  };
  const list = useRef<HTMLDivElement>(null);
  const followLatest = useRef(true);
  const jump = (id: string) => {
    const target = list.current?.querySelector<HTMLElement>(
      '[data-event="' + CSS.escape(id) + '"]',
    );
    if (!target) return;
    target.scrollIntoView({
      block: "center",
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
    });
    target.animate([{ backgroundColor: "var(--accent)" }, { backgroundColor: "transparent" }], {
      duration: 1600,
    });
  };
  const showFocus = useStableCallback(() => {
    if (focus) jump(focus);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Scrolls the mounted list to the event opened from Stats.
  useEffect(() => showFocus(), [showFocus]);
  const rows = useThreadVisibleTurnItems(thread);
  const index = indexTrajectory(rows);
  const query = search.trim().toLowerCase();
  const steps = index.entries.flatMap((entry) => {
    if (callsOnly && entry.role !== "TOOL") return [];
    const data = details.get(entry.row.item) ?? describeItem(entry.row.item);
    return matches(entry.role, data, query) ? [{ ...entry, data }] : [];
  });
  // Keep the live trajectory viewport aligned with rendered events. Scrolling up
  // pauses following so history can be inspected.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Synchronizes the trajectory viewport with its rendered rows after each update.
  useLayoutEffect(() => {
    const element = list.current;
    if (element && followLatest.current) element.scrollTop = element.scrollHeight;
  });

  const updateFollowLatest = () => {
    const element = list.current;
    if (!element) return;
    followLatest.current = element.scrollHeight - element.scrollTop - element.clientHeight <= 24;
  };
  return (
    <section
      aria-label={gt`Trajectory`}
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background text-xs text-foreground tabular-nums"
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
        <Button
          size="compact"
          variant="outline"
          disabled={!steps.length}
          onClick={() => download(steps)}
        >
          <DownloadIcon />
          {gt`Export`}
        </Button>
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
      <Swimlanes steps={steps} duration={duration} jump={jump} />
      <div
        className="min-h-0 flex-1 overflow-auto overscroll-contain"
        ref={list}
        onScroll={updateFollowLatest}
      >
        {!steps.length && (
          <p className="py-8 text-center text-muted-foreground">
            {query || callsOnly ? gt`No matching events` : gt`No events yet`}
          </p>
        )}
        <div className="min-w-[30rem]">
          {steps.map(({ row, data, role, turn }, i) => (
            <EventRow
              key={row.item.id}
              row={row}
              data={data}
              role={role}
              turn={steps[i - 1]?.turn === turn ? null : turn}
              environmentId={thread.environmentId}
              onLoad={onLoad}
            />
          ))}
        </div>
      </div>
    </section>
  );
}
