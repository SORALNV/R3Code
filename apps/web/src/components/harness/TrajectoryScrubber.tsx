import { useGT } from "gt-react";
import type { Step } from "./trajectoryRows";

const timeOf = ({ data }: Step) => Date.parse(data.startedAt ?? data.updatedAt);
const clock = (ms: number) => new Date(ms).toLocaleTimeString();

/** A slider over wall-clock time; it picks the step closest to the chosen moment. */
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
  if (steps.length < 2) return null;
  const times = steps.map(timeOf);
  const min = times.reduce((a, b) => Math.min(a, b));
  const max = times.reduce((a, b) => Math.max(a, b));
  const at = steps.findIndex(({ row }) => row.item.id === cursor);
  const value = times[at] ?? max;
  return (
    <div className="flex shrink-0 items-center gap-2 px-3 py-1 font-mono text-2xs text-muted-foreground">
      <span>{clock(min)}</span>
      <input
        type="range"
        aria-label={gt`Time`}
        aria-valuetext={clock(value)}
        className="min-w-0 flex-1 accent-foreground"
        min={min}
        max={max}
        value={value}
        onChange={(event) => {
          const wanted = Number(event.target.value);
          // Arrow keys move by a millisecond, so step to the neighbor in that direction.
          if (at >= 0 && Math.abs(wanted - value) === 1) {
            const next = steps[at + Math.sign(wanted - value)];
            if (next) return onSeek(next.row.item.id);
          }
          let best = 0;
          for (let i = 1; i < times.length; i++)
            if (Math.abs(times[i]! - wanted) < Math.abs(times[best]! - wanted)) best = i;
          onSeek(steps[best]!.row.item.id);
        }}
      />
      <span className="text-foreground">{at >= 0 ? clock(value) : null}</span>
      <span>{clock(max)}</span>
    </div>
  );
}
