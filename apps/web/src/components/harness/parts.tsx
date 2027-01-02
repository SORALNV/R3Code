import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { useMessages } from "gt-react";
import type { ReactNode } from "react";
import { cn } from "~/lib/utils";
import { missingValue } from "./trajectory";

export const compact = (value: number) =>
  value < 1000
    ? value.toLocaleString()
    : value < 1_000_000
      ? Number((value / 1000).toFixed(1)) + "k"
      : Number((value / 1_000_000).toFixed(1)) + "M";

/** `estimated` marks a speed whose tokens were guessed from text. */
export const rate = (value: number | null | undefined, estimated = false) =>
  value === null || value === undefined || !Number.isFinite(value)
    ? missingValue
    : (estimated ? "≈" : "") +
      value.toLocaleString(undefined, { maximumFractionDigits: value < 10 ? 1 : 0 }) +
      " tok/s";

/** Formats an average wait, which may be a fraction of a second. */
export function useWait() {
  const m = useMessages();
  return (ms: number | null) => (ms === null ? missingValue : formatDuration(ms, m));
}

export function Section({
  title,
  action,
  badge,
  children,
}: {
  title: string;
  action?: ReactNode;
  badge?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className="space-y-2">
      <div className="flex min-h-6 items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h3 className="font-medium">{title}</h3>
          {badge}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

export function Tiles({ tiles }: { tiles: ReadonlyArray<readonly [string, string]> }) {
  return (
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {tiles.map(([label, value]) => (
        <div key={label} className="rounded-md border border-border bg-card px-3 py-2">
          <dt className="text-2xs text-muted-foreground">{label}</dt>
          <dd className="truncate text-lg font-semibold proportional-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export const height = (value: number, max: number) => ({
  height: (max ? (value / max) * 100 : 0) + "%",
});

/** Where a mark sits to rest on top of its bar without leaving the plot. */
export const markAbove = (value: number, max: number) =>
  `min(${height(value, max).height}, calc(100% - 0.5rem))`;

export function DataTable({
  head,
  rows,
}: {
  head: readonly string[];
  rows: ReadonlyArray<{ key: string; cells: readonly ReactNode[] }>;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full whitespace-nowrap">
        <thead>
          <tr className="border-b border-border text-2xs text-muted-foreground">
            {head.map((label, index) => (
              <th
                key={label}
                className={cn("py-1 font-normal", index ? "pl-3 text-right" : "text-left")}
              >
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key} className="border-b border-border/50">
              {row.cells.map((cell, index) => (
                <td
                  key={head[index]}
                  className={cn("py-1", index ? "pl-3 text-right" : "text-left")}
                >
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
