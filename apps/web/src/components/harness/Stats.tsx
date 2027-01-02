import { WorkInsights } from "./WorkInsights";
import { useGT, useMessages } from "gt-react";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { useState } from "react";
import { maskCredentials } from "~/lib/credentialMasking";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { compact, DataTable, height, markAbove, rate, Section, Tiles, useWait } from "./parts";
import { Badges, ProvenanceLegend, type Confidence } from "./provenance";
import { SpeedChart, speedOf, type SpeedKind } from "./SpeedChart";
import { SpeedNote } from "./SpeedDetails";
import { useThreadStats } from "./records";
import { COLUMN_GAP, columnSize, columnTrack, useZoom, ZoomBar, ZoomButtons } from "./zoom";
import {
  modelStats,
  toolStats,
  type TimeSplit as TimeSplitTotal,
  type TurnPoint,
} from "./turnStats";
import { evenEdges, sourceSegments } from "./sourceModel";
import { SourceKey, SourceName, SourcePins, useSourceInfo, type SourceInfo } from "./sources";
import { HistoryButton } from "./HistoryButton";
import { missingValue } from "./trajectory";

// Colors follow the Trajectory lanes: model violet, tools amber, you blue.
const PHASES = ["generating", "tools", "user", "compaction"] as const;
const PHASE_COLOR = {
  generating: "bg-chart-model",
  tools: "bg-chart-tool",
  user: "bg-blue-500",
  compaction: "bg-chart-compaction",
};

function useFormats() {
  const gt = useGT();
  const m = useMessages();
  return {
    // formatDuration reads nothing as "1ms"; a wait that never happened is zero.
    duration: (ms: number | null) =>
      ms === null ? missingValue : ms === 0 ? "0s" : formatDuration(ms, m),
    output: ({ usage }: Pick<TurnPoint, "usage">) =>
      (usage.estimated ? "≈" : "") + compact(usage.output) + (usage.incomplete ? "+" : ""),
    phase: {
      generating: gt`Generating`,
      tools: gt`Tools`,
      user: gt`Waiting for you`,
      compaction: gt`Compaction`,
    },
  };
}

function TimeSplit({ total }: { total: TimeSplitTotal }) {
  const format = useFormats();
  const sum = PHASES.reduce((value, phase) => value + total[phase], 0);
  const phases = PHASES.filter((phase) => total[phase] > 0);
  return (
    <>
      <ZoomBar className="gap-0.5">
        {phases.map((phase) => (
          <span
            key={phase}
            className={PHASE_COLOR[phase]}
            style={{ flexGrow: total[phase], flexBasis: 0 }}
          />
        ))}
      </ZoomBar>
      <dl className="space-y-1">
        {phases.map((phase) => (
          <div key={phase} className="flex items-center gap-2">
            <dt className="flex flex-1 items-center gap-2">
              <span aria-hidden className={cn("size-2 rounded-sm", PHASE_COLOR[phase])} />
              {format.phase[phase]}
            </dt>
            <dd>{format.duration(total[phase])}</dd>
            <dd className="w-10 text-right text-muted-foreground">
              {Math.round((total[phase] / sum) * 100)}%
            </dd>
          </div>
        ))}
      </dl>
    </>
  );
}

/** Three measures on their own scales, one column per turn, so a turn lines up across them. */
function TurnChart({
  turns,
  info,
  open,
}: {
  turns: TurnPoint[];
  info: SourceInfo;
  open: (turn: TurnPoint) => void;
}) {
  const gt = useGT();
  const format = useFormats();
  const [hovered, setHovered] = useState<string | null>(null);
  const { view, track, zoomBy, showAll } = useZoom({
    count: turns.length,
    step: 6,
    startAtEnd: true,
  });
  const maxDuration = Math.max(0, ...turns.map((turn) => turn.durationMs ?? 0));
  const maxSpeed = Math.max(
    0,
    ...turns.map(({ usage }) => Math.max(usage.averageWriting ?? 0, usage.averageSpeed ?? 0)),
  );
  const maxContext = Math.max(0, ...turns.map((turn) => turn.context ?? 0));
  const labelEvery = turns.length > 400 ? 100 : turns.length > 60 ? 20 : turns.length > 24 ? 5 : 1;
  const figures = (turn: TurnPoint) =>
    [
      gt`Turn ${turn.number}`,
      format.duration(turn.durationMs),
      ...PHASES.flatMap((phase) => {
        const time = turn.time?.[phase];
        return time ? [format.phase[phase] + " " + format.duration(time)] : [];
      }),
      format.output(turn) + " tok",
      ...(turn.usage.averageWriting === null
        ? []
        : [gt`Output speed` + " " + rate(turn.usage.averageWriting)]),
      gt`Including waits` + " " + rate(turn.usage.averageSpeed, turn.usage.estimated),
      gt`Context` + " " + (turn.context === null ? missingValue : compact(turn.context)),
    ].join(" · ");
  const describe = (turn: TurnPoint) => info(turn.source).label + " · " + figures(turn);
  const shown = turns.find((turn) => turn.id === hovered) ?? turns.at(-1);
  const hasCompaction = turns.some((turn) => turn.compacted);
  const segments = sourceSegments(
    turns.map((turn) => turn.source),
    evenEdges(turns.length),
  );
  return (
    <div className="space-y-2">
      <p className="min-h-8 text-muted-foreground">
        {shown && (
          <>
            <SourceName source={shown.source} info={info} className="mr-2 text-foreground" />
            {figures(shown)}
          </>
        )}
      </p>
      <div className="flex justify-end">
        <ZoomButtons zoomBy={zoomBy} showAll={showAll} />
      </div>
      <div className="flex gap-2">
        <div className="mt-6 flex w-20 shrink-0 flex-col gap-3 text-2xs text-muted-foreground">
          {(
            [
              ["h-24", gt`Time`, format.duration(maxDuration)],
              ["h-14", gt`Speed`, rate(maxSpeed || null)],
              ["h-14", gt`Context`, maxContext ? compact(maxContext) : missingValue],
            ] as const
          ).map(([size, label, max]) => (
            <div key={label} className={size}>
              <div className="text-foreground">{label}</div>
              <div>{max}</div>
            </div>
          ))}
        </div>
        <div
          ref={view}
          className="min-w-0 flex-1 overflow-x-auto select-none data-panning:cursor-grabbing [scrollbar-width:thin]"
        >
          <div ref={track} style={columnTrack(turns.length, 6)}>
            <SourcePins segments={segments} info={info} className="mb-1" />
            <div className="flex">
              {turns.map((turn, index) => (
                <button
                  key={turn.id}
                  type="button"
                  aria-label={describe(turn)}
                  onPointerEnter={() => setHovered(turn.id)}
                  onFocus={() => setHovered(turn.id)}
                  onClick={() => open(turn)}
                  style={columnSize(6)}
                  className={cn(
                    "@container flex flex-1 basis-0 flex-col gap-3 hover:bg-muted focus-visible:inset-ring-2 focus-visible:inset-ring-ring",
                    COLUMN_GAP,
                  )}
                >
                  <span className="flex h-24 flex-col justify-end border-b border-border">
                    {turn.time ? (
                      <span
                        className="flex flex-col-reverse gap-px overflow-hidden rounded-t"
                        style={height(turn.durationMs ?? 0, maxDuration)}
                      >
                        {PHASES.map((phase) => (
                          <span
                            key={phase}
                            className={PHASE_COLOR[phase]}
                            style={{ flexGrow: turn.time![phase], flexBasis: 0 }}
                          />
                        ))}
                      </span>
                    ) : (
                      <span
                        className="rounded-t bg-muted-foreground/30"
                        style={height(turn.durationMs ?? 0, maxDuration)}
                      />
                    )}
                  </span>
                  <span className="relative h-14 border-b border-border">
                    <span
                      className="absolute inset-x-0 bottom-0 rounded-t bg-chart-model/35"
                      style={height(turn.usage.averageWriting ?? 0, maxSpeed)}
                    />
                    <span
                      className={cn(
                        "absolute inset-x-0 bottom-0 rounded-t",
                        PHASE_COLOR.generating,
                      )}
                      style={height(turn.usage.averageSpeed ?? 0, maxSpeed)}
                    />
                  </span>
                  <span className="relative flex h-14 flex-col justify-end border-b border-border">
                    <span
                      className="rounded-t bg-muted-foreground/50"
                      style={height(turn.context ?? 0, maxContext)}
                    />
                    {turn.compacted && (
                      <span
                        className={cn(
                          "absolute inset-x-px mb-0.5 h-1 rounded-full",
                          PHASE_COLOR.compaction,
                        )}
                        style={{ bottom: markAbove(turn.context ?? 0, maxContext) }}
                      />
                    )}
                  </span>
                  <span className="relative h-4 text-2xs text-muted-foreground">
                    <span
                      className={cn(
                        "absolute left-1/2 -translate-x-1/2",
                        index % labelEvery !== 0 && "hidden @min-[1.125rem]:inline",
                      )}
                    >
                      {turn.number}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
      <SourceKey segments={segments} info={info} />
      {turns.some((turn) => turn.usage.averageWriting !== null) && (
        <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-2xs text-muted-foreground">
          <span>{gt`Speed`}</span>
          <span className="flex items-center gap-1.5">
            <span aria-hidden className="size-2 rounded-sm bg-chart-model/35" />
            {gt`Output speed`}
          </span>
          <span className="flex items-center gap-1.5">
            <span aria-hidden className={cn("size-2 rounded-sm", PHASE_COLOR.generating)} />
            {gt`Including waits`}
          </span>
        </p>
      )}
      {hasCompaction && (
        <p className="flex items-center gap-2 text-2xs text-muted-foreground">
          <span aria-hidden className={cn("h-1 w-3 rounded-full", PHASE_COLOR.compaction)} />
          {gt`Context was compacted in this turn`}
        </p>
      )}
    </div>
  );
}

export function Stats({
  thread,
  bottom,
  openEvent,
}: {
  thread: ScopedThreadRef;
  bottom: number;
  openEvent: (itemId: string) => void;
}) {
  const gt = useGT();
  const format = useFormats();
  const [table, setTable] = useState(false);
  const wait = useWait();
  const [chosenSpeed, setChosenSpeed] = useState<SpeedKind>("writing");
  const stats = useThreadStats(thread, true);
  const { index, windowed, loadingNodes } = stats;
  const totals = stats.usage;
  const time = stats.time();
  const series = stats.series();
  const info = useSourceInfo(thread.environmentId);
  const estimated = totals.estimated || totals.incomplete;
  const sourceKinds: Confidence[] = [
    ...(totals.input !== null || totals.calls > 0 || series.some((turn) => turn.durationMs !== null)
      ? (["measured"] as const)
      : []),
    ...(stats.recorded || totals.calls > 0 ? (["studio"] as const) : []),
    ...(estimated ? (["estimated"] as const) : []),
    ...(windowed || totals.incomplete || stats.partialSteps || stats.partialTurns
      ? (["partial"] as const)
      : []),
    ...(totals.total === null ? (["missing"] as const) : []),
  ];
  const speedKinds: Confidence[] = [
    ...(stats.recorded ? (["studio"] as const) : []),
    ...(series.some((turn) => turn.usage.estimated || turn.usage.incomplete)
      ? (["estimated"] as const)
      : []),
    ...(series.some(
      (turn) => turn.usage.averageWriting === null && turn.usage.averageSpeed === null,
    )
      ? (["missing"] as const)
      : []),
    ...(sourceKinds.includes("partial") ? (["partial"] as const) : []),
  ];
  const tools = toolStats(index.entries, thread.threadId, series);
  const drawable = (kind: SpeedKind) =>
    series.filter((turn) => speedOf(turn, kind) !== null).length > 1;
  const both = drawable("writing") && drawable("total");
  const speedKind = both ? chosenSpeed : drawable("writing") ? "writing" : "total";
  const open = (turn: TurnPoint) => {
    if (turn.itemId) openEvent(turn.itemId);
  };
  return (
    <section
      aria-label={gt`Stats`}
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overscroll-contain bg-background scrollbar-gutter-both text-xs text-foreground tabular-nums"
      style={{ marginBottom: bottom }}
    >
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-4">
        {windowed && (
          <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
            <p>
              {loadingNodes
                ? gt`Loading the whole thread…`
                : gt`Tool names and slowest calls cover loaded history only.`}
            </p>
            <HistoryButton thread={thread} anchors={index.deferred} />
          </div>
        )}
        <Tiles
          tiles={[
            [gt`Working time`, format.duration(time.durationMs || null)],
            [gt`Output`, format.output({ usage: totals }) + " tok"],
            ...(totals.calls > 0
              ? ([[gt`Model calls`, totals.calls.toLocaleString()]] as const)
              : []),
            [
              gt`Cache hit`,
              totals.hitRate === null ? missingValue : Math.round(totals.hitRate) + "%",
            ],
            ...(totals.calls > 0
              ? ([[gt`Output speed`, rate(totals.averageWriting)]] as const)
              : []),
            [gt`Including waits`, rate(totals.averageSpeed, totals.estimated)],
            ...(totals.calls > 0
              ? ([
                  [gt`Wait before output`, wait(totals.averageWait)],
                  [gt`Output per call`, compact(Math.round(totals.callOutput ?? 0)) + " tok"],
                ] as const)
              : []),
          ]}
        />
        <ProvenanceLegend kinds={sourceKinds} />
        {drawable(speedKind) && (
          <Section
            title={gt`Speed over time`}
            badge={<Badges kinds={speedKinds} />}
            action={
              both && (
                <ToggleGroup
                  aria-label={gt`Speed`}
                  value={[speedKind]}
                  onValueChange={([next]) => {
                    if (next === "writing" || next === "total") setChosenSpeed(next);
                  }}
                >
                  <Toggle value="writing">{gt`Output speed`}</Toggle>
                  <Toggle value="total">{gt`Including waits`}</Toggle>
                </ToggleGroup>
              )
            }
          >
            <SpeedChart turns={series} kind={speedKind} info={info} open={open} />
            <SpeedNote
              series={series}
              recorded={stats.recorded}
              environmentId={thread.environmentId}
            />
          </Section>
        )}
        <WorkInsights thread={thread} openEvent={openEvent} partial={windowed} />
        {!series.length && (
          <p className="py-8 text-center text-muted-foreground">{gt`No events yet`}</p>
        )}
        {time.durationMs > 0 && (
          <Section
            title={gt`Where the time went`}
            badge={<Badges kinds={[...(time.unknown ? (["partial"] as const) : []), "measured"]} />}
          >
            <TimeSplit total={time.total} />
            {time.unknown > 0 && (
              <p className="text-2xs text-muted-foreground">
                {gt`Turns without tool timings are left out: ${time.unknown}`}
              </p>
            )}
          </Section>
        )}
        {series.length > 0 && (
          <Section
            title={gt`By turn`}
            badge={<Badges kinds={sourceKinds} />}
            action={
              <Button
                size="compact"
                variant="ghost-muted"
                aria-pressed={table}
                onClick={() => setTable(!table)}
              >
                {table ? gt`Show chart` : gt`Show table`}
              </Button>
            }
          >
            {table ? (
              <div className="max-h-80 overflow-y-auto">
                <DataTable
                  head={[
                    gt`Turn`,
                    gt`Model`,
                    gt`Time`,
                    format.phase.generating,
                    format.phase.tools,
                    format.phase.user,
                    gt`Output`,
                    gt`Output speed`,
                    gt`Including waits`,
                    gt`Wait before output`,
                    gt`Context`,
                  ]}
                  rows={series.map((turn) => ({
                    key: turn.id,
                    cells: [
                      <button
                        key="turn"
                        type="button"
                        className="underline-offset-2 hover:underline"
                        onClick={() => open(turn)}
                      >
                        {turn.number}
                      </button>,
                      <SourceName
                        key="model"
                        source={turn.source}
                        info={info}
                        provider={false}
                        className="max-w-48"
                      />,
                      format.duration(turn.durationMs),
                      format.duration(turn.time?.generating ?? null),
                      format.duration(turn.time?.tools ?? null),
                      format.duration(turn.time?.user ?? null),
                      format.output(turn),
                      rate(turn.usage.averageWriting),
                      rate(turn.usage.averageSpeed, turn.usage.estimated),
                      wait(turn.usage.averageWait),
                      turn.context === null ? missingValue : compact(turn.context),
                    ],
                  }))}
                />
              </div>
            ) : (
              <TurnChart turns={series} info={info} open={open} />
            )}
          </Section>
        )}
        {tools.slowest.length > 0 && (
          <Section
            title={gt`Slowest tool calls`}
            badge={<Badges kinds={["measured", ...(windowed ? (["partial"] as const) : [])]} />}
          >
            <ol>
              {tools.slowest.map((call) => (
                <li key={call.id}>
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <button
                          type="button"
                          onClick={() => openEvent(call.id)}
                          className="flex w-full items-center gap-2 border-b border-border/50 py-1 text-left hover:bg-muted"
                        />
                      }
                    >
                      <span className="w-8 shrink-0 text-muted-foreground">
                        {call.turn === null ? "" : "#" + call.turn}
                      </span>
                      <span className="max-w-32 shrink-0 truncate font-mono">{call.name}</span>
                      <span className="min-w-0 flex-1 truncate font-mono text-muted-foreground">
                        {maskCredentials(call.summary)}
                      </span>
                      {call.failed && <span className="shrink-0 text-error">{gt`Failed`}</span>}
                      <span className="shrink-0">{format.duration(call.durationMs)}</span>
                    </TooltipTrigger>
                    <TooltipPopup>
                      <div className="max-w-96 font-mono break-words">
                        {maskCredentials(call.summary || call.name)}
                      </div>
                    </TooltipPopup>
                  </Tooltip>
                </li>
              ))}
            </ol>
          </Section>
        )}
        {tools.tools.length > 0 && (
          <Section
            title={gt`Tools used`}
            badge={<Badges kinds={["measured", ...(windowed ? (["partial"] as const) : [])]} />}
          >
            <DataTable
              head={[gt`Tool`, gt`Calls`, gt`Failed`, gt`Time`]}
              rows={tools.tools.map((tool) => ({
                key: tool.name,
                cells: [
                  <span key="name" className="block max-w-64 truncate font-mono">
                    {tool.name}
                  </span>,
                  tool.calls.toLocaleString(),
                  tool.failed ? <span className="text-error">{tool.failed}</span> : 0,
                  format.duration(tool.durationMs),
                ],
              }))}
            />
            <p className="text-2xs text-muted-foreground">
              {gt`Calls that ran in parallel each count in full here.`}
            </p>
          </Section>
        )}
        {series.length > 0 && (
          <Section title={gt`Models`} badge={<Badges kinds={sourceKinds} />}>
            <DataTable
              head={[
                gt`Model`,
                gt`Turns`,
                gt`Output`,
                gt`Output speed`,
                gt`Including waits`,
                gt`Wait before output`,
                gt`Cache hit`,
              ]}
              rows={modelStats(series).map((model) => ({
                key: model.key,
                cells: [
                  <SourceName key="name" source={model.source} info={info} className="max-w-64" />,
                  model.turns.toLocaleString(),
                  format.output(model),
                  rate(model.usage.averageWriting),
                  rate(model.usage.averageSpeed, model.usage.estimated),
                  wait(model.usage.averageWait),
                  model.usage.hitRate === null
                    ? missingValue
                    : Math.round(model.usage.hitRate) + "%",
                ],
              }))}
            />
          </Section>
        )}
        <p className="text-2xs text-muted-foreground">
          {gt`A running turn is added when it finishes.`}{" "}
          {gt`Output speed counts only the time a model was writing. Including waits adds the wait before each reply. Both leave out tools and approvals.`}
        </p>
      </div>
    </section>
  );
}
