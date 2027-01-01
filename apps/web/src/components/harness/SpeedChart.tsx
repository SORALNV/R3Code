import { useGT } from "gt-react";
import { useId, useState, type PointerEvent } from "react";
import { cn } from "~/lib/utils";
import { rate } from "./parts";
import { sourceSegments } from "./sourceModel";
import { SourceKey, SourceName, SourcePins, type SourceInfo } from "./sources";
import {
  linePath,
  monotonePath,
  nearestIndex,
  niceCeiling,
  quantile,
  smoothingSigma,
  smoothValues,
} from "./speedCurve";
import type { TurnPoint } from "./turnStats";
import { sumUsage } from "./usage";
import { DEFAULT_TURN_WINDOW, tickLabels, useZoom, ZoomButtons } from "./zoom";

// The plot is drawn in these units and stretched to fit, so it needs no measuring.
const WIDTH = 1000;
const HEIGHT = 100;
const NON_SCALING = { vectorEffect: "non-scaling-stroke" } as const;

/** Only while the model writes, or with the waits for it. */
export type SpeedKind = "writing" | "total";

export const speedOf = ({ usage }: Pick<TurnPoint, "usage">, kind: SpeedKind) =>
  kind === "writing" ? usage.averageWriting : usage.averageSpeed;

function buildChart(turns: readonly TurnPoint[], kind: SpeedKind) {
  const timed = turns.filter((turn) => speedOf(turn, kind) !== null);
  if (timed.length < 2) return null;
  const first = timed[0]!.number;
  const span = Math.max(1, timed.at(-1)!.number - first);
  const raw = timed.map((turn) => ({
    x: ((turn.number - first) / span) * WIDTH,
    y: speedOf(turn, kind)!,
  }));
  const sources = timed.map((turn) => turn.source);
  const positions = raw.map((point) => point.x / WIDTH);
  // A stretch starts halfway between its first turn and the one before it.
  const segments = sourceSegments(sources, (i) =>
    i === 0 ? 0 : i === timed.length ? 1 : (positions[i - 1]! + positions[i]!) / 2,
  );
  // Speeds of different models are never blended into one another.
  const trend = segments.flatMap(({ from, to }) =>
    smoothValues(
      timed.slice(from, to + 1).map((turn) => ({ x: turn.number, y: speedOf(turn, kind)! })),
      smoothingSigma(timed.length),
    ),
  );
  // A few very fast turns must not flatten the rest, so the scale follows the trend and the
  // typical turn. Anything above it stops at the top edge.
  const top = niceCeiling(
    Math.max(
      Math.max(...trend) * 1.15,
      quantile(
        raw.map((p) => p.y),
        0.95,
      ),
    ),
  );
  const up = (value: number) => HEIGHT - (Math.min(value, top) / top) * HEIGHT;
  const trendPoints = raw.map((point, i) => ({ x: point.x, y: up(trend[i]!) }));
  const curve = monotonePath(trendPoints);
  const average = speedOf({ usage: sumUsage(timed.flatMap((turn) => turn.measured)) }, kind);
  return {
    timed,
    top,
    positions,
    segments,
    trend,
    trendY: trendPoints.map((point) => point.y),
    rawY: raw.map((point) => up(point.y)),
    curve,
    area: curve + `L${WIDTH} ${HEIGHT}L0 ${HEIGHT}Z`,
    raw: linePath(raw.map((point) => ({ x: point.x, y: up(point.y) }))),
    average,
    averageY: average === null ? null : up(average),
  };
}

/** Output speed turn by turn: a smooth trend over the faint speed of each turn. */
export function SpeedChart({
  turns,
  kind,
  info,
  open,
}: {
  turns: readonly TurnPoint[];
  kind: SpeedKind;
  info: SourceInfo;
  open: (turn: TurnPoint) => void;
}) {
  const gt = useGT();
  const gradient = useId();
  const [hovered, setHovered] = useState<string | null>(null);

  const { view, track, zoomBy, showAll } = useZoom({ count: 1, step: 0, startAtEnd: true });
  const chart = buildChart(turns.slice(-DEFAULT_TURN_WINDOW), kind);

  if (!chart) return null;
  // A live update can drop the turn under the pointer; fall back to the last point.
  const hoveredIndex = hovered === null ? -1 : chart.timed.findIndex((turn) => turn.id === hovered);
  const index = hoveredIndex === -1 ? chart.timed.length - 1 : hoveredIndex;
  const turn = chart.timed[index]!;
  const x = chart.positions[index]! * 100;
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (!box.width) return;
    const nearest = nearestIndex(chart.positions, (event.clientX - box.left) / box.width);
    setHovered(chart.timed[nearest]!.id);
  };

  return (
    <div className="space-y-2">
      <p className="flex min-h-8 flex-wrap items-center gap-x-2 text-muted-foreground">
        <span>{gt`Turn ${turn.number}`}</span>
        <SourceName source={turn.source} info={info} className="text-foreground" />
        {turn.usage.averageWriting !== null && (
          <span>{gt`Output speed` + " " + rate(turn.usage.averageWriting)}</span>
        )}
        <span>
          {gt`Including waits` + " " + rate(turn.usage.averageSpeed, turn.usage.estimated)}
        </span>
        <span>{gt`Trend` + " " + rate(chart.trend[index]!)}</span>
      </p>
      <div className="flex justify-end">
        <ZoomButtons zoomBy={zoomBy} showAll={showAll} />
      </div>
      <div className="flex gap-2">
        <div className="mt-8 mb-2 flex h-40 w-20 shrink-0 flex-col justify-between text-2xs text-muted-foreground">
          <span>{rate(chart.top)}</span>
          <span>{rate(chart.top / 2)}</span>
          <span>0</span>
        </div>
        {/* The padding keeps the dots at the edges from being clipped by the scroller. */}
        <div
          ref={view}
          className="min-w-0 flex-1 overflow-x-auto p-2 select-none data-panning:cursor-grabbing [scrollbar-width:thin]"
        >
          <div ref={track} className="@container" style={{ width: "calc(100% * var(--zoom, 1))" }}>
            <SourcePins segments={chart.segments} info={info} className="mb-1" />
            <div
              role="img"
              aria-label={gt`Speed over time`}
              className="relative h-40 cursor-pointer touch-pan-y"
              onPointerMove={move}
              onPointerDown={move}
              onPointerLeave={() => setHovered(null)}
              onClick={() => open(turn)}
            >
              <svg
                viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
                preserveAspectRatio="none"
                aria-hidden
                className="size-full overflow-visible text-chart-model"
              >
                <defs>
                  <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
                    <stop offset="0" stopColor="currentColor" stopOpacity="0.28" />
                    <stop offset="1" stopColor="currentColor" stopOpacity="0" />
                  </linearGradient>
                </defs>
                {[0, HEIGHT / 2, HEIGHT].map((y) => (
                  <line
                    key={y}
                    x1={0}
                    x2={WIDTH}
                    y1={y}
                    y2={y}
                    className="stroke-border"
                    strokeWidth={1}
                    {...NON_SCALING}
                  />
                ))}
                {chart.segments.slice(1).map((segment) => (
                  <line
                    key={segment.from}
                    x1={segment.start * WIDTH}
                    x2={segment.start * WIDTH}
                    y1={0}
                    y2={HEIGHT}
                    className="stroke-foreground/25"
                    strokeWidth={1}
                    {...NON_SCALING}
                  />
                ))}
                <path d={chart.area} fill={`url(#${gradient})`} />
                <path
                  d={chart.raw}
                  fill="none"
                  className="stroke-current"
                  strokeOpacity={0.3}
                  strokeWidth={1}
                  strokeLinejoin="round"
                  {...NON_SCALING}
                />
                {chart.averageY !== null && (
                  <line
                    x1={0}
                    x2={WIDTH}
                    y1={chart.averageY}
                    y2={chart.averageY}
                    className="stroke-muted-foreground"
                    strokeDasharray="4 4"
                    strokeWidth={1}
                    {...NON_SCALING}
                  />
                )}
                <path
                  d={chart.curve}
                  fill="none"
                  className="stroke-current"
                  strokeWidth={2.5}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  {...NON_SCALING}
                />
              </svg>
              <span
                aria-hidden
                className="pointer-events-none absolute inset-y-0 w-px bg-foreground/25"
                style={{ left: x + "%" }}
              />
              <span
                aria-hidden
                className="pointer-events-none absolute size-2 -translate-1/2 rounded-full bg-chart-model/40"
                style={{ left: x + "%", top: chart.rawY[index]! + "%" }}
              />
              <span
                aria-hidden
                className="pointer-events-none absolute size-3 -translate-1/2 rounded-full bg-chart-model ring-2 ring-background"
                style={{ left: x + "%", top: chart.trendY[index]! + "%" }}
              />
            </div>
            <div aria-hidden className="relative mt-1 h-4 text-2xs text-muted-foreground">
              {tickLabels(chart.timed.length).map(({ index: at, className }) => (
                <span
                  key={at}
                  className={cn(
                    "absolute top-0 whitespace-nowrap",
                    at > 0 &&
                      (at === chart.timed.length - 1 ? "-translate-x-full" : "-translate-x-1/2"),
                    className,
                    // Turns without a speed can push the middle label into the one at an end.
                    !className &&
                      at > 0 &&
                      at < chart.timed.length - 1 &&
                      Math.abs(chart.positions[at]! - 0.5) > 0.25 &&
                      "hidden @min-[62.5rem]:inline",
                  )}
                  style={{ left: chart.positions[at]! * 100 + "%" }}
                >
                  {gt`Turn ${chart.timed[at]!.number}`}
                </span>
              ))}
            </div>
          </div>
        </div>
      </div>
      <p className="ml-24 flex flex-wrap items-center gap-x-4 gap-y-1 text-2xs text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <span aria-hidden className="h-0.5 w-4 rounded-full bg-chart-model" />
          {gt`Trend`}
        </span>
        <span className="flex items-center gap-1.5">
          <span aria-hidden className="h-px w-4 bg-chart-model/40" />
          {gt`Each turn`}
        </span>
        {chart.average !== null && (
          <span className="flex items-center gap-1.5">
            <span aria-hidden className="w-4 border-t border-dashed border-muted-foreground" />
            {gt`Average` + " " + rate(chart.average)}
          </span>
        )}
      </p>
      <div className="ml-24">
        <SourceKey segments={chart.segments} info={info} />
      </div>
    </div>
  );
}
