import { useGT } from "gt-react";
import { useState } from "react";
import type { Step } from "./trajectoryRows";

const timeOf = ({ data }: Step) => Date.parse(data.startedAt ?? data.updatedAt);
const clock = (ms: number) => new Date(ms).toLocaleTimeString();

/** The thumb follows the pointer continuously, even between widely spaced events. */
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
  if (position && position.id !== cursor) setPosition(null);
  if (steps.length < 2) return null;
  const times = steps.map(timeOf);
  const min = times.reduce((a, b) => Math.min(a, b));
  const max = times.reduce((a, b) => Math.max(a, b));
  const at = steps.findIndex(({ row }) => row.item.id === cursor);
  const selected = at < 0 ? steps.length - 1 : at;
  const time =
    at >= 0 && position?.id === cursor
      ? Math.max(min, Math.min(max, position.time))
      : times[selected]!;
  // When providers batch every step with the same timestamp, scrub by event index.
  const byIndex = min === max;
  return (
    <div className="flex shrink-0 items-center gap-2 px-3 py-1 font-mono text-2xs text-muted-foreground">
      <span>{clock(min)}</span>
      <input
        type="range"
        aria-label={gt`Time`}
        aria-valuetext={clock(time)}
        className="min-w-0 flex-1 cursor-ew-resize accent-foreground"
        min={0}
        max={byIndex ? steps.length - 1 : max - min}
        value={byIndex ? selected : time - min}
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
          if (next) {
            setPosition(null);
            onSeek(next.row.item.id);
          }
        }}
        onChange={(event) => {
          const offset = event.currentTarget.valueAsNumber;
          const wanted = byIndex ? min : min + offset;
          let best = byIndex ? offset : 0;
          if (!byIndex) {
            for (let i = 1; i < times.length; i++)
              if (Math.abs(times[i]! - wanted) < Math.abs(times[best]! - wanted)) best = i;
          }
          const id = steps[best]!.row.item.id;
          setPosition({ id, time: wanted });
          if (id !== cursor) onSeek(id);
        }}
      />
      <span className="text-foreground">{clock(time)}</span>
      <span>{clock(max)}</span>
    </div>
  );
}
