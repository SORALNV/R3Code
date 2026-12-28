import { useGT } from "gt-react";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  ActivityIcon,
  Clock3Icon,
  DownloadIcon,
  MessagesSquareIcon,
  WrenchIcon,
} from "lucide-react";
import { memo, useRef, useState } from "react";
import { useThreadVisibleTurnItems, useThreadHistory } from "~/state/entities";
import { threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Block, EventRow } from "./EventRows";
import { indexTrajectory, describeItem, matches, type Entry, type EventData } from "./trajectory";

export function HarnessTabs({
  active,
  onChange,
}: {
  active: boolean;
  onChange: (value: boolean) => void;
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
          [gt`Chat`, MessagesSquareIcon, false],
          [gt`Trajectory`, ActivityIcon, true],
        ] as const
      ).map(([label, Icon, isTrajectory]) => {
        const selected = active === isTrajectory;
        return (
          <button
            type="button"
            key={label}
            aria-pressed={selected}
            onClick={() => onChange(isTrajectory)}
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
  return (
    <div className="flex shrink-0 items-start border-y border-border bg-muted/20 py-2">
      <div className="grid w-16 shrink-0 grid-rows-3 border-r border-border pl-3 font-mono text-2xs leading-6 text-muted-foreground">
        <span>{gt`Input`}</span>
        <span>{gt`Model`}</span>
        <span>{gt`Tools`}</span>
      </div>
      <div className="min-w-0 flex-1 overflow-x-auto px-2 [scrollbar-width:thin]">
        <div className="flex h-18 relative" style={{ minWidth: steps.length * 14 }}>
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-6 h-6 border-y border-border/60"
          />
          {steps.map(({ data, role }) => (
            <div
              key={data.id}
              className="grid min-w-2.5 basis-0 grid-rows-3"
              style={{ flexGrow: duration ? Math.max(1, data.durationMs ?? 1) : 1 }}
            >
              <Block role={role} data={data} jump={jump} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
});

function HistoryButton({ thread, anchors }: { thread: ScopedThreadRef; anchors: string[] }) {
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

export function Trajectory({ thread, bottom }: { thread: ScopedThreadRef; bottom: number }) {
  const gt = useGT();
  const [duration, setDuration] = useState(false);
  const [callsOnly, setCallsOnly] = useState(false);
  const [search, setSearch] = useState("");
  const [details, setDetails] = useState(() => new Map<Entry["row"]["item"], EventData>());
  const onLoad = (row: Entry["row"], data: EventData) => {
    setDetails((previous) => new Map(previous).set(row.item, { ...data, id: row.item.id }));
  };
  const list = useRef<HTMLDivElement>(null);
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
  const rows = useThreadVisibleTurnItems(thread);
  const index = indexTrajectory(rows);
  const query = search.trim().toLowerCase();
  const steps = index.entries.flatMap((entry) => {
    if (callsOnly && entry.role !== "TOOL") return [];
    const data = details.get(entry.row.item) ?? describeItem(entry.row.item);
    return matches(entry.role, data, query) ? [{ ...entry, data }] : [];
  });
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
      <div className="min-h-0 flex-1 overflow-auto overscroll-contain" ref={list}>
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
