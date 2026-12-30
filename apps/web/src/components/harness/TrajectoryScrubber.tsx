import { useGT } from "gt-react";
import { useState } from "react";
import type { Step } from "./trajectoryRows";

const clock = (ms: number) => new Date(ms).toTimeString().slice(0, 8);
const thumbWidth = 22;

function timeline(steps: readonly Step[], cursor: string | null) {
  const times = steps.map(({ data }) => Date.parse(data.startedAt ?? data.updatedAt));
  const min = times.reduce((a, b) => Math.min(a, b), Infinity);
  const max = times.reduce((a, b) => Math.max(a, b), -Infinity);
  const at = steps.findIndex(({ row }) => row.item.id === cursor);
  // When providers batch every step with the same timestamp, scrub by event index.
  const byIndex = min === max;
  return {
    steps,
    times,
    min,
    max,
    byIndex,
    limit: byIndex ? steps.length - 1 : max - min,
    selected: at < 0 ? steps.length - 1 : at,
  };
}

type Drag = {
  pointerId: number;
  left: number;
  width: number;
  scale: ReturnType<typeof timeline>;
  offset: number;
};

function offsetAt(drag: Drag, x: number) {
  return Math.round(Math.max(0, Math.min(1, (x - drag.left) / drag.width)) * drag.scale.limit);
}

export function TrajectoryScrubber({
  steps,
  cursor,
  onSeek,
}: {
  steps: readonly Step[];
  cursor: string | null;
  onSeek: (id: string) => void;
}) {
  const gt = useGT();
  const [position, setPosition] = useState<{ id: string; time: number } | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  if (position && position.id !== cursor) setPosition(null);
  const live = timeline(steps, cursor);
  if (steps.length < 2) return null;
  // Keep the scale stable if a new event arrives while the pointer is down.
  const scale = drag?.scale ?? live;
  const { min, max, byIndex, selected, limit } = scale;
  const selectedTime = position?.id === cursor ? position.time : scale.times[selected]!;
  const offset =
    drag?.offset ?? (byIndex ? selected : Math.max(0, Math.min(limit, selectedTime - min)));
  const time = byIndex ? min : min + offset;

  // Only seek on release. Each seek reveals folded rows and scrolls the virtual list.
  function commit(value: number) {
    const wanted = byIndex ? min : min + value;
    let best = 0;
    if (byIndex) {
      const original = steps.findIndex(
        ({ row }) => row.item.id === scale.steps[value]?.row.item.id,
      );
      best = original < 0 ? Math.min(value, steps.length - 1) : original;
    } else {
      for (let i = 1; i < live.times.length; i++)
        if (Math.abs(live.times[i]! - wanted) < Math.abs(live.times[best]! - wanted)) best = i;
    }
    const id = steps[best]!.row.item.id;
    setPosition({ id, time: wanted });
    onSeek(id);
  }

  return (
    <div className="flex shrink-0 select-none items-center gap-2 px-3 py-1 font-mono text-2xs tabular-nums text-muted-foreground">
      <span>{clock(min)}</span>
      <div
        className="relative flex h-6 min-w-0 flex-1 items-center rounded-full has-[:focus-visible]:ring-inset has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring"
        dir="ltr"
      >
        <div
          className="pointer-events-none h-2 w-full rounded-full bg-foreground/20"
          style={{ paddingRight: thumbWidth }}
        >
          <div
            className="relative h-full rounded-l-full bg-foreground"
            style={{ width: (100 * offset) / limit + "%" }}
          >
            <div
              className="absolute left-full top-1/2 h-4 -translate-y-1/2 rounded-full bg-foreground shadow-sm"
              style={{ width: thumbWidth }}
            />
          </div>
        </div>
        <input
          type="range"
          aria-label={gt`Time`}
          aria-valuetext={clock(time)}
          className="absolute inset-0 m-0 h-full w-full touch-none cursor-ew-resize opacity-0"
          min={0}
          max={limit}
          value={offset}
          onPointerDown={(event) => {
            if (!event.isPrimary || event.button !== 0 || drag) return;
            event.preventDefault();
            const input = event.currentTarget;
            input.focus({ preventScroll: true });
            input.setPointerCapture(event.pointerId);
            const rect = input.getBoundingClientRect();
            const width = Math.max(1, rect.width - thumbWidth);
            const left = rect.left + thumbWidth / 2;
            const grab = event.clientX - (left + (width * offset) / limit);
            const start = {
              pointerId: event.pointerId,
              width,
              left: left + (Math.abs(grab) <= thumbWidth / 2 ? grab : 0),
              scale,
              offset,
            };
            setDrag({ ...start, offset: offsetAt(start, event.clientX) });
          }}
          onPointerMove={(event) => {
            if (drag?.pointerId !== event.pointerId) return;
            setDrag({ ...drag, offset: offsetAt(drag, event.clientX) });
          }}
          onPointerUp={(event) => {
            if (drag?.pointerId !== event.pointerId) return;
            setDrag(null);
            commit(offsetAt(drag, event.clientX));
          }}
          onLostPointerCapture={() => setDrag(null)}
          onPointerCancel={() => setDrag(null)}
          onKeyDown={(event) => {
            const delta =
              event.key === "ArrowLeft" || event.key === "ArrowDown"
                ? -1
                : event.key === "ArrowRight" || event.key === "ArrowUp"
                  ? 1
                  : 0;
            if (!delta) return;
            event.preventDefault();
            const next = steps[selected + delta];
            if (next && !drag) {
              setPosition(null);
              onSeek(next.row.item.id);
            }
          }}
          onChange={(event) => {
            if (!drag) commit(event.currentTarget.valueAsNumber);
          }}
        />
      </div>
      <span className="text-foreground">{clock(time)}</span>
      <span>{clock(max)}</span>
    </div>
  );
}
