import { WarningButton } from "./WorkInsights";
import { useGT } from "gt-react";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  keptProviderTurns,
  type ContextWindowSnapshot,
} from "@t3tools/client-runtime/state/context-window";
import { useState } from "react";
import {
  DatabaseIcon,
  FootprintsIcon,
  GaugeIcon,
  MessagesSquareIcon,
  WrenchIcon,
  ZapIcon,
} from "lucide-react";
import { useThreadOutline } from "~/state/entities";
import { Button } from "../ui/button";
import { Popover, PopoverTrigger, PopoverPopup } from "../ui/popover";
import { useContextData } from "./contextData";
import { PARTS } from "./contextModel";
import { partColor, partLabel, STUDIO_PARTS, usePartLabels } from "./contextParts";
import { tokenDetails } from "./metrics";
import { rate } from "./parts";
import { ProvenanceLegend, type Confidence } from "./provenance";
import { useThreadStats } from "./records";
import { SpeedDetails } from "./SpeedDetails";
import { missingValue } from "./trajectory";

type Props = { thread: ScopedThreadRef; context: ContextWindowSnapshot | null };
const count = (value: number | null | undefined) =>
  value == null ? missingValue : value.toLocaleString();
const compact = (value: number | null | undefined) =>
  value == null
    ? missingValue
    : value < 1000
      ? count(value)
      : value < 1_000_000
        ? Number((value / 1000).toFixed(1)) + "k"
        : Number((value / 1_000_000).toFixed(1)) + "M";

type Stats = ReturnType<typeof useThreadStats>;

const tokens = (value: number | null) => (value == null ? missingValue : count(value) + " tok");
function Rows({ rows }: { rows: ReadonlyArray<readonly [string, string]> }) {
  return (
    <dl className="space-y-1.5">
      {rows.map(([label, value]) => (
        <div key={label} className="flex justify-between gap-8">
          <dt className="text-muted-foreground">{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Usage({ stats }: { stats: Stats }) {
  const gt = useGT();
  const { usage, partialUsage, partialSteps } = stats;
  const more = partialUsage ? "+" : "";
  const kinds: Confidence[] = [
    ...(usage.input !== null || usage.calls > 0 ? (["measured"] as const) : []),
    ...(stats.recorded || usage.calls > 0 ? (["studio"] as const) : []),
    ...(usage.estimated || usage.incomplete ? (["estimated"] as const) : []),
    ...(partialUsage ? (["partial"] as const) : []),
    ...(usage.total === null ? (["missing"] as const) : []),
  ];
  const notes = [
    usage.estimated &&
      gt`Turns without reported usage add an output estimate from text. Their input is not counted.`,
    usage.subagents && gt`Subagent tokens are not included.`,
    gt`A running turn is added when it finishes.`,
  ].filter((note) => note !== false);
  return (
    <div className="space-y-2.5 text-xs tabular-nums">
      <div className="flex justify-between gap-8 border-b border-border pb-2.5 text-sm font-medium">
        <span className="flex items-center gap-2">
          <DatabaseIcon className="size-4" /> {gt`Token usage`}
        </span>
        <span>
          {usage.total === null
            ? missingValue
            : (usage.estimated ? "≈" : "") + tokens(usage.total) + more}
        </span>
      </div>
      <ProvenanceLegend kinds={kinds} />
      <Rows
        rows={[
          [gt`Cache hit`, usage.hitRate === null ? missingValue : Math.round(usage.hitRate) + "%"],
          [gt`Uncached input`, tokens(usage.uncached)],
          [gt`Cached input`, tokens(usage.cached)],
          [
            gt`Output`,
            usage.estimated
              ? "≈" + tokens(usage.output) + more
              : tokens(usage.input === null && !usage.output ? null : usage.output) + more,
          ],
        ]}
      />
      <div className="border-t border-border pt-2.5">
        <Rows
          rows={[
            [gt`Steps`, count(stats.steps) + (partialSteps ? "+" : "")],
            [gt`Tool calls`, count(stats.tools) + (partialSteps ? "+" : "")],
          ]}
        />
      </div>
      {notes.map((note) => (
        <p key={note} className="text-2xs text-muted-foreground">
          {note}
        </p>
      ))}
    </div>
  );
}

function Breakdown({ thread, context, onOpenContext }: Props & { onOpenContext: () => void }) {
  const gt = useGT();
  const labels = usePartLabels();
  const projection = useThreadOutline(thread)?.projection;
  const provider = projection?.thread.activeProviderThreadId;
  const providerTurns = projection
    ? keptProviderTurns(projection).filter((t) => !provider || t.providerThreadId === provider)
    : [];
  // While a turn is running, its usage has not arrived yet. Keep showing the last
  // completed turn's counters rather than replacing every row with a dash.
  const turn =
    providerTurns.findLast((t) => {
      const usage = t.turnTokenUsage;
      return usage && usage.usageStatus !== "unavailable" && !usage.localCommand;
    }) ?? providerTurns.at(-1);
  const { input, cached, hitRate, output, reasoning } = tokenDetails(context, turn);
  const data = useContextData(thread);
  const latest = data.points.findLast(
    (point) => point.kind === "turn" && (!provider || point.thread === provider),
  );
  // Keep the header, breakdown and free space from the same snapshot. The live context can
  // be newer than the latest finished turn while a turn is still running.
  const used = latest?.used ?? context?.usedTokens ?? null;
  const max = latest?.max ?? (context?.maxTokens || null);
  const free =
    max !== null && used !== null ? Math.max(0, max - used) : (context?.remainingTokens ?? null);
  const hasParts = latest?.parts != null;
  const parts = [
    ...(hasParts
      ? PARTS.flatMap((part) => {
          const value = latest.parts?.[part];
          if (STUDIO_PARTS.has(part) && !value) return [];
          return [
            [
              part === "other" && latest && (!latest.known || latest.pending)
                ? gt`Unknown`
                : partLabel(part, labels, latest),
              value,
              partColor(part, latest),
            ] as const,
          ];
        })
      : []),
    [gt`Free`, free, "bg-muted-foreground/10"] as const,
  ];
  const threshold = latest?.threshold ?? context?.autoCompactThreshold ?? null;
  const kinds: Confidence[] = [
    ...(used !== null || max !== null ? (["measured"] as const) : (["missing"] as const)),
    ...(latest?.hasBreakdown ? (["studio"] as const) : []),
    ...(latest?.parts && !latest.hasBreakdown ? (["estimated"] as const) : []),
    ...(latest && (!latest.known || latest.pending) ? (["partial"] as const) : []),
    ...(data.failed ? (["partial"] as const) : []),
  ];
  return (
    <div className="space-y-3 text-xs tabular-nums">
      <div className="flex justify-between font-medium">
        <span>{gt`Context · Est.`}</span>
        <span className="font-mono">
          {count(used)} / {count(max)}
        </span>
      </div>
      <ProvenanceLegend kinds={kinds} />
      <div className="flex h-2 overflow-hidden rounded-full bg-muted">
        {parts.map(([name, value, color]) => (
          <span
            key={name}
            className={color}
            style={{ width: max ? ((value ?? 0) / max) * 100 + "%" : undefined }}
          />
        ))}
      </div>
      {hasParts ? null : (
        <p className="text-muted-foreground">
          {gt`This harness has not reported a finished turn's context yet.`}
        </p>
      )}
      <dl className="space-y-1.5">
        {parts.map(([name, value, color]) => (
          <div key={name} className="flex items-center gap-2">
            <dt className="flex flex-1 items-center gap-2">
              <span className={"size-2 rounded-sm " + color} />
              {name}
            </dt>
            <dd className="font-mono">{count(value == null ? value : Math.round(value))}</dd>
            <dd className="w-13 text-right font-mono text-muted-foreground">
              {value != null && max ? ((value / max) * 100).toFixed(1) + "%" : missingValue}
            </dd>
          </div>
        ))}
      </dl>
      <Button size="compact" variant="outline" onClick={onOpenContext}>
        {gt`Show context details`}
      </Button>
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
      {threshold != null && used !== null ? (
        <div className="flex justify-between border-t border-border pt-2">
          <span>{gt`Until auto-compact`}</span>
          <span className="font-mono">{count(Math.max(0, threshold - used))}</span>
        </div>
      ) : null}
    </div>
  );
}

export function Telemetry({
  thread,
  context,
  onOpenStats,
  onToggleTrajectory,
  onOpenContext,
}: Props & {
  onOpenStats: () => void;
  onToggleTrajectory: () => void;
  onOpenContext: () => void;
}) {
  const gt = useGT();
  const [usageOpen, setUsageOpen] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);
  const [speedOpen, setSpeedOpen] = useState(false);
  const stats = useThreadStats(thread, usageOpen || speedOpen);
  const { usage } = stats;
  const spent = usage.total ?? (usage.output || null);
  // Without any reported input the number is only the estimated output.
  const outputOnly = usage.total === null;
  const speed = usage.latestWriting ?? usage.latestSpeed;
  const percent = context?.usedPercentage;
  return (
    // The timeline scrolls behind this lane, so the bar paints its own opaque
    // background; the glass theme replaces it with a solid shell color.
    <div
      data-slot="composer-telemetry"
      className="flex h-7 items-center gap-3 overflow-x-auto bg-background px-1 font-mono text-2xs whitespace-nowrap text-muted-foreground tabular-nums [scrollbar-width:none]"
    >
      <Popover open={contextOpen} onOpenChange={setContextOpen}>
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
          <Breakdown
            thread={thread}
            context={context}
            onOpenContext={() => {
              setContextOpen(false);
              onOpenContext();
            }}
          />
        </PopoverPopup>
      </Popover>
      <Popover open={usageOpen} onOpenChange={setUsageOpen}>
        <PopoverTrigger>
          <span className="flex h-full items-center gap-1.5 hover:text-foreground">
            <DatabaseIcon className="size-3" />
            {usage.estimated ? "≈" : ""}
            {compact(spent)}
            {stats.partialUsage ? "+" : ""} {outputOnly && spent !== null ? gt`tok out` : "tok"}
          </span>
        </PopoverTrigger>
        <PopoverPopup side="top" align="start" width="md">
          <Usage stats={stats} />
        </PopoverPopup>
      </Popover>
      {speed !== null && (
        <Popover open={speedOpen} onOpenChange={setSpeedOpen}>
          <PopoverTrigger>
            <span className="flex h-full items-center gap-1.5 hover:text-foreground">
              <ZapIcon className="size-3" />
              {usage.latestWriting === null
                ? gt`${rate(speed, usage.estimated)} incl. waits`
                : rate(speed)}
            </span>
          </PopoverTrigger>
          <PopoverPopup side="top" align="start" width="lg">
            <SpeedDetails
              thread={thread}
              stats={stats}
              onOpenStats={() => {
                setSpeedOpen(false);
                onOpenStats();
              }}
            />
          </PopoverPopup>
        </Popover>
      )}
      <div className="ml-auto flex h-full items-center gap-3">
        <WarningButton thread={thread} onClick={onOpenStats} />
        {(
          [
            [MessagesSquareIcon, stats.turns, stats.partialTurns, gt`turns`],
            [FootprintsIcon, stats.steps, stats.partialSteps, gt`steps`],
            [WrenchIcon, stats.tools, stats.partialSteps, gt`tools`],
          ] as const
        ).map(([Icon, value, partial, label]) => (
          <button
            key={label}
            type="button"
            onClick={onToggleTrajectory}
            className="flex h-full items-center gap-1 hover:text-foreground"
          >
            <Icon className="size-3" />
            {value.toLocaleString()}
            {partial ? "+" : ""} {label}
          </button>
        ))}
      </div>
    </div>
  );
}
