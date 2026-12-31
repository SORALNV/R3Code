import { useGT } from "gt-react";
import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useStableCallback } from "~/hooks/useStableCallback";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { Block } from "./EventRows";
import { laneColumns, laneRange, STEP_WIDTH, stepEdges } from "./lanes";
import { sourceSegments, type Source } from "./sourceModel";
import { SourcePins, type SourceInfo } from "./sources";
import type { Step } from "./trajectoryRows";
import { useZoom, ZoomButtons } from "./zoom";

export const Swimlanes = memo(function Swimlanes({
  steps,
  duration,
  jump,
  cursor,
  warnings,
  phases,
  sources,
  info,
}: {
  steps: Step[];
  /** Who ran each step. */
  sources: readonly (Source | null)[];
  info: SourceInfo;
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
    startAtEnd: true,
  });
  const stickToEnd = useRef(true);
  const lastStepId = steps.at(-1)?.data.id ?? null;
  // Open on the newest input, model and tool. Steps can arrive in chunks, so keep the
  // lane pinned to the end while the user has not scrolled away from it.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Scrolls the lane once its laid-out width exists.
  useEffect(() => {
    const node = view.current;
    if (!node || steps.length === 0 || !stickToEnd.current) return;
    const frame = requestAnimationFrame(() => {
      if (stickToEnd.current) node.scrollLeft = node.scrollWidth;
    });
    return () => cancelAnimationFrame(frame);
  }, [steps.length, lastStepId, view]);
  const edges = stepEdges(steps, duration);
  const [range, setRange] = useState({ from: 0, to: 0, stride: 1 });
  const measure = useStableCallback(() => {
    const lane = view.current?.getBoundingClientRect();
    const all = track.current?.getBoundingClientRect();
    if (!lane || !all?.width) return;
    const next = laneRange(
      edges,
      (lane.left - all.left) / all.width,
      (lane.right - all.left) / all.width,
    );
    setRange((previous) =>
      previous.from === next.from && previous.to === next.to && previous.stride === next.stride
        ? previous
        : next,
    );
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Which steps are in view depends on the laid-out width and scroll position.
  useLayoutEffect(measure, [edges, measure]);
  const onScroll = useStableCallback(() => {
    const node = view.current;
    if (node) {
      stickToEnd.current = node.scrollLeft + node.clientWidth >= node.scrollWidth - 1;
    }
    measure();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Zooming resizes the track without a render, and scrolling only the DOM knows about.
  useEffect(() => {
    const node = view.current;
    if (!node || !track.current) return;
    node.addEventListener("scroll", onScroll, { passive: true });
    const stop = observeResize([node, track.current], onScroll);
    return () => {
      node.removeEventListener("scroll", onScroll);
      stop();
    };
  }, [onScroll, view, track]);

  const reveal = useStableCallback((id: string) => {
    const node = view.current;
    const content = track.current;
    const at = steps.findIndex(({ data }) => data.id === id);
    if (!node || !content || at < 0) return;
    const lane = node.getBoundingClientRect();
    const all = content.getBoundingClientRect();
    const left = all.left + edges[at]! * all.width;
    const right = all.left + edges[at + 1]! * all.width;
    if (right <= lane.left || left >= lane.right) {
      node.scrollBy((left + right - lane.left - lane.right) / 2, 0);
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep the selected event visible when scrubbing or navigating with the keyboard.
  useEffect(() => {
    if (cursor) reveal(cursor);
  }, [cursor, reveal]);

  const segments = sourceSegments(sources, (i) => edges[i]!);
  return (
    <div className="flex shrink-0 items-start border-y border-border bg-muted/20 py-2">
      <div className="mt-6 grid w-16 shrink-0 grid-rows-3 border-r border-border pl-3 font-mono text-2xs leading-6 text-muted-foreground">
        <span>{gt`Input`}</span>
        <span>{gt`Model`}</span>
        <span>{gt`Tools`}</span>
      </div>
      <div ref={view} className="min-w-0 flex-1 overflow-x-auto px-2 pb-2 [scrollbar-width:thin]">
        <div
          ref={track}
          // --zoom is set on the node itself, so pinching does not wait for a render.
          style={{
            width: `max(100%, calc(max(100%, ${steps.length * STEP_WIDTH}px) * var(--zoom, 1)))`,
          }}
        >
          <SourcePins segments={segments} info={info} className="mb-1" />
          <div className="relative h-18">
            <div
              aria-hidden
              className="pointer-events-none absolute inset-x-0 top-6 h-6 border-y border-border/60"
            />
            {laneColumns(steps, range, cursor, (id) => warnings.has(id)).map((column) => {
              const phase = phases.get(steps[column.start]!.data.id);
              return (
                <div
                  key={column.start}
                  className="absolute inset-y-0 grid grid-rows-3"
                  style={{
                    left: edges[column.start]! * 100 + "%",
                    width: (edges[column.end]! - edges[column.start]!) * 100 + "%",
                  }}
                >
                  {column.steps.map(({ data, role }) => (
                    <Block
                      key={data.id}
                      role={role}
                      data={data}
                      jump={jump}
                      current={data.id === cursor}
                      warning={warnings.get(data.id)}
                      phase={phases.get(data.id)?.label}
                    />
                  ))}
                  {phase && (
                    <span
                      data-phase={phase.label}
                      className={cn("absolute inset-x-0 -bottom-1.5 h-1", phase.color)}
                    />
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
      <div className="mt-6 flex h-18 shrink-0 flex-col justify-center border-l border-border px-1">
        <ZoomButtons zoomBy={zoomBy} showAll={showAll} />
      </div>
    </div>
  );
});
