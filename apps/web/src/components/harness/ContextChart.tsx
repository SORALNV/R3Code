import { useGT } from "gt-react";
import { useId, useState, type PointerEvent } from "react";
import { cn } from "~/lib/utils";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { compact } from "./parts";
import { monotonePath, nearestIndex } from "./speedCurve";
import { sourceSegments, type Source } from "./sourceModel";
import { SourceKey, SourceName, SourcePins, type SourceInfo } from "./sources";
import { missingValue } from "./trajectory";
import { DEFAULT_TURN_WINDOW, tickLabels, useZoom, ZoomButtons } from "./zoom";

const CONTEXT_CHART_MAX = 1_000_000;

const WIDTH = 1000;
const TOP = 4;
const BOTTOM = 100;
const NON_SCALING = { vectorEffect: "non-scaling-stroke" } as const;

export type ContextChartSegment = {
  readonly key: string;
  readonly name: string;
  readonly value: number;
  readonly color: string;
  readonly fill: string;
  readonly opacity?: number;
  readonly pattern?: boolean;
};

export type ContextChartPoint = {
  readonly key: string;
  readonly label: string;
  readonly used: number;
  readonly max: number | null;
  readonly compacted: boolean;
  readonly source: Source | null;
  readonly segments: readonly ContextChartSegment[];
  readonly title: string;
  readonly description: string;
  readonly note?: string | undefined;
};

type Area = {
  readonly key: string;
  readonly style: ContextChartSegment;
  readonly path: string;
  readonly hasValue: boolean;
  readonly upper: readonly number[];
  readonly lower: readonly number[];
};

export function buildContextChart(points: readonly ContextChartPoint[]) {
  if (!points.length) return null;
  const count = points.length;
  const positions = count === 1 ? [0.5] : points.map((_, index) => index / (count - 1));
  const keys: string[] = [];
  const styles = new Map<string, ContextChartSegment>();
  for (const point of points) {
    for (const segment of point.segments) {
      if (styles.has(segment.key)) continue;
      styles.set(segment.key, segment);
      keys.push(segment.key);
    }
  }
  const values = new Map(
    keys.map((key) => [
      key,
      points.map((point) => point.segments.find((segment) => segment.key === key)?.value ?? 0),
    ]),
  );
  const scaleMax = Math.max(
    CONTEXT_CHART_MAX,
    ...points.map((point) => point.used),
    ...points.map((point) => point.max ?? 0),
  );
  const up = (value: number) => BOTTOM - (Math.min(value, scaleMax) / scaleMax) * (BOTTOM - TOP);
  const xAt = (index: number) => positions[index]! * WIDTH;

  const areas: Area[] = keys.map((key, keyIndex) => {
    const upperValues = points.map((_, index) =>
      keys.slice(0, keyIndex + 1).reduce((sum, item) => sum + (values.get(item)![index] ?? 0), 0),
    );
    const lowerValues = points.map((_, index) =>
      keys.slice(0, keyIndex).reduce((sum, item) => sum + (values.get(item)![index] ?? 0), 0),
    );
    const upper = upperValues.map(up);
    const lower = lowerValues.map(up);
    const hasValue = upperValues.some((value, index) => value - lowerValues[index]! >= 0.5);
    let path = "";
    if (count >= 2 && hasValue) {
      const upperPath = monotonePath(upper.map((y, index) => ({ x: xAt(index), y })));
      const lowerPath = monotonePath(
        lower.map((y, index) => ({ x: xAt(index), y })).toReversed(),
      ).replace(/^M/, "L");
      path = upperPath + lowerPath + "Z";
    }
    return { key, style: styles.get(key)!, path, hasValue, upper, lower };
  });

  let lastMax: number | null = null;
  const rawLimits = points.map((point) => {
    if (point.max !== null) lastMax = point.max;
    return lastMax;
  });
  const firstMax = rawLimits.find((value) => value !== null) ?? null;
  const limits = firstMax === null ? null : rawLimits.map((value) => value ?? firstMax);
  let limitPath = "";
  if (limits) {
    if (count === 1) {
      limitPath = `M0 ${up(limits[0]!)}H${WIDTH}`;
    } else {
      limitPath = `M0 ${up(limits[0]!)}`;
      for (let index = 1; index < count; index++) {
        const middle = (xAt(index - 1) + xAt(index)) / 2;
        limitPath += `H${middle}V${up(limits[index]!)}`;
      }
      limitPath += `H${WIDTH}`;
    }
  }

  const ticks = [0, 0.25, 0.5, 0.75, 1].map((fraction) => ({
    fraction,
    value: scaleMax * fraction,
  }));

  return { points, positions, keys, areas, scaleMax, up, xAt, limits, limitPath, ticks };
}

function Legend({
  categories,
  segments,
  total,
}: {
  readonly categories: readonly Area[];
  readonly segments: readonly ContextChartSegment[];
  readonly total: number;
}) {
  const values = new Map(segments.map((segment) => [segment.key, segment]));
  return (
    // Every category with data gets the same slot on every turn. Empty slots keep
    // the graph under the pointer when a turn reports fewer categories.
    <dl className="grid auto-rows-5 grid-cols-[repeat(auto-fill,minmax(min(100%,13rem),1fr))] gap-x-4 gap-y-1">
      {categories.map(({ key }) => {
        const segment = values.get(key);
        if (!segment || segment.value < 1) {
          return (
            <div key={key} aria-hidden>
              <dt />
              <dd />
            </div>
          );
        }
        const { name, value, color } = segment;
        const ratio = total > 0 ? value / total : null;
        const share =
          ratio === null
            ? missingValue
            : (ratio * 100).toFixed(ratio < 0.1 || (ratio < 1 && ratio >= 0.995) ? 1 : 0) + "%";
        return (
          <div key={key} className="flex min-w-0 items-center gap-1.5">
            <span aria-hidden className={cn("size-2 shrink-0 rounded-sm", color)} />
            <Tooltip>
              <TooltipTrigger render={<dt className="min-w-0 truncate text-muted-foreground" />}>
                {name}
              </TooltipTrigger>
              <TooltipPopup>{name}</TooltipPopup>
            </Tooltip>
            <dd className="ms-auto shrink-0 whitespace-nowrap tabular-nums">
              {compact(Math.round(value))} <span className="text-muted-foreground">{share}</span>
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

/** Context over time as a smooth stacked area under each model's context limit. */
export function ContextChart({
  points,
  info,
  onOpen,
}: {
  points: readonly ContextChartPoint[];
  info: SourceInfo;
  onOpen: (key: string) => void;
}) {
  const gt = useGT();
  const patternId = useId();
  const [hovered, setHovered] = useState<string | null>(null);
  const { view, track, zoomBy, showAll } = useZoom({ count: 1, step: 0, startAtEnd: true });
  const chart = buildContextChart(points.slice(-DEFAULT_TURN_WINDOW));
  if (!chart) return null;
  const hoveredIndex =
    hovered === null ? -1 : chart.points.findIndex((point) => point.key === hovered);
  const index = hoveredIndex === -1 ? chart.points.length - 1 : hoveredIndex;
  const active = chart.points[index]!;
  const activeX = chart.positions[index]! * WIDTH;
  const segments = sourceSegments(
    chart.points.map((point) => point.source),
    (position) =>
      position === 0
        ? 0
        : position === chart.points.length
          ? 1
          : (chart.positions[position - 1]! + chart.positions[position]!) / 2,
  );
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (!box.width) return;
    const nearest = nearestIndex(chart.positions, (event.clientX - box.left) / box.width);
    setHovered(chart.points[nearest]!.key);
  };

  return (
    <div className="space-y-2">
      <div className="min-h-12 space-y-1">
        <p className="flex h-5 min-w-0 items-center gap-x-2">
          <Tooltip>
            <TooltipTrigger render={<span className="min-w-0 truncate tabular-nums" />}>
              {active.title}
            </TooltipTrigger>
            <TooltipPopup>{active.title}</TooltipPopup>
          </Tooltip>
          {active.source && <SourceName source={active.source} info={info} className="min-w-0" />}
        </p>
        <Legend
          categories={chart.areas.filter((area) => area.hasValue)}
          segments={active.segments}
          total={active.used}
        />
        {chart.points.some((point) => point.note) && (
          <p className="h-5 truncate text-muted-foreground">{active.note}</p>
        )}
      </div>
      <div className="flex justify-end">
        <ZoomButtons zoomBy={zoomBy} showAll={showAll} />
      </div>
      <div className="flex gap-2">
        <div className="relative mt-6 h-48 w-14 shrink-0 text-right text-2xs text-muted-foreground">
          {chart.ticks.map(({ fraction, value }) => (
            <span
              key={fraction}
              className={cn(
                "absolute right-0 whitespace-nowrap",
                fraction === 1 ? "top-0" : fraction === 0 ? "bottom-0" : "-translate-y-1/2",
              )}
              style={
                fraction === 1 || fraction === 0 ? undefined : { top: `${(1 - fraction) * 100}%` }
              }
            >
              {compact(value)}
            </span>
          ))}
        </div>
        <div
          ref={view}
          className="min-w-0 flex-1 overflow-x-auto p-2 select-none data-panning:cursor-grabbing [scrollbar-width:thin]"
        >
          <div ref={track} className="@container" style={{ width: "calc(100% * var(--zoom, 1))" }}>
            <SourcePins segments={segments} info={info} className="mb-1" />
            <div
              role="img"
              aria-label={gt`Context over time`}
              className="relative h-48 cursor-pointer touch-pan-y"
              onPointerMove={move}
              onPointerDown={move}
              onPointerLeave={() => setHovered(null)}
              onClick={() => onOpen(active.key)}
            >
              <svg
                viewBox={`0 0 ${WIDTH} ${BOTTOM}`}
                preserveAspectRatio="none"
                aria-hidden
                className="size-full overflow-visible"
              >
                <defs>
                  <pattern
                    id={patternId}
                    width="6"
                    height="6"
                    patternUnits="userSpaceOnUse"
                    patternTransform="rotate(45)"
                  >
                    <rect
                      width="6"
                      height="6"
                      fill="var(--color-muted-foreground)"
                      fillOpacity="0.12"
                    />
                    <line
                      x1="0"
                      y1="0"
                      x2="0"
                      y2="6"
                      stroke="var(--color-muted-foreground)"
                      strokeOpacity="0.5"
                      strokeWidth="2"
                    />
                  </pattern>
                </defs>
                {chart.ticks.map(({ fraction, value }) => (
                  <line
                    key={fraction}
                    x1={0}
                    x2={WIDTH}
                    y1={chart.up(value)}
                    y2={chart.up(value)}
                    className="stroke-border"
                    strokeWidth={1}
                    {...NON_SCALING}
                  />
                ))}
                {chart.points.map((point, pointIndex) =>
                  point.compacted ? (
                    <line
                      key={"compaction-" + point.key}
                      x1={chart.xAt(pointIndex)}
                      x2={chart.xAt(pointIndex)}
                      y1={TOP}
                      y2={BOTTOM}
                      className="stroke-chart-compaction"
                      strokeWidth={1}
                      strokeDasharray="3 3"
                      {...NON_SCALING}
                    />
                  ) : null,
                )}
                {chart.points.length === 1
                  ? chart.areas.map((area) =>
                      area.hasValue ? (
                        <rect
                          key={area.key}
                          x={WIDTH / 2 - 40}
                          width={80}
                          y={area.upper[0]}
                          height={Math.max(0, (area.lower[0] ?? 0) - (area.upper[0] ?? 0))}
                          fill={area.style.pattern ? `url(#${patternId})` : area.style.fill}
                          fillOpacity={area.style.opacity ?? 1}
                        />
                      ) : null,
                    )
                  : chart.areas.map((area) =>
                      area.hasValue ? (
                        <path
                          key={area.key}
                          d={area.path}
                          fill={area.style.pattern ? `url(#${patternId})` : area.style.fill}
                          fillOpacity={area.style.opacity ?? 1}
                        />
                      ) : null,
                    )}
                {chart.limitPath && (
                  <path
                    d={chart.limitPath}
                    fill="none"
                    className="stroke-foreground"
                    strokeWidth={2.5}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    {...NON_SCALING}
                  />
                )}
                <line
                  x1={activeX}
                  x2={activeX}
                  y1={TOP}
                  y2={BOTTOM}
                  className="stroke-foreground/25"
                  strokeWidth={1}
                  {...NON_SCALING}
                />
                <circle
                  cx={activeX}
                  cy={chart.up(active.used)}
                  r={3}
                  className="fill-foreground stroke-background"
                  strokeWidth={1.5}
                  {...NON_SCALING}
                />
              </svg>
            </div>
            <div aria-hidden className="relative mt-1 h-4 text-2xs text-muted-foreground">
              {tickLabels(chart.points.length).map(({ index: at, className }) => (
                <span
                  key={at}
                  className={cn(
                    "absolute top-0 whitespace-nowrap",
                    at > 0 &&
                      (at === chart.points.length - 1 ? "-translate-x-full" : "-translate-x-1/2"),
                    className,
                  )}
                  style={{ left: chart.positions[at]! * 100 + "%" }}
                >
                  {chart.points[at]!.label}
                </span>
              ))}
            </div>
          </div>
        </div>
      </div>
      <SourceKey segments={segments} info={info} />
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-2xs text-muted-foreground">
        {chart.limits && (
          <span className="flex items-center gap-1.5">
            <span aria-hidden className="h-0.5 w-4 rounded-full bg-foreground" />
            {gt`Context limit`} {compact(chart.limits.at(-1)!)}
          </span>
        )}
        {chart.points.some((point) => point.compacted) && (
          <span className="flex items-center gap-1.5">
            <span aria-hidden className="h-3 w-px border-l border-dashed border-chart-compaction" />
            {gt`Context was compacted`}
          </span>
        )}
        <span>{gt`Scale: ${compact(chart.scaleMax)} tokens`}</span>
      </div>
    </div>
  );
}
