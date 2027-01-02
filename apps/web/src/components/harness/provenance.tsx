import { useGT } from "gt-react";
import { cn } from "~/lib/utils";

export type Confidence = "measured" | "studio" | "estimated" | "partial" | "missing";

const TONE: Record<Confidence, string> = {
  measured: "border-success/40 bg-success/10 text-success-foreground",
  studio: "border-info/40 bg-info/10 text-info-foreground",
  estimated: "border-warning/40 bg-warning/10 text-warning-foreground",
  partial: "border-warning/40 bg-warning/10 text-warning-foreground",
  missing: "border-border bg-muted text-muted-foreground",
};

export function ConfidenceBadge({ kind, className }: { kind: Confidence; className?: string }) {
  const gt = useGT();
  const labels = {
    measured: gt`Measured`,
    studio: gt`Studio logs`,
    estimated: gt`Estimated`,
    partial: gt`Partial`,
    missing: gt`Unavailable`,
  };
  return (
    <span
      data-confidence={kind}
      className={cn(
        "inline-flex shrink-0 items-center rounded border px-1 py-px text-3xs font-medium leading-none whitespace-nowrap",
        TONE[kind],
        className,
      )}
    >
      {labels[kind]}
    </span>
  );
}

export function Badges({ kinds, className }: { kinds: readonly Confidence[]; className?: string }) {
  const unique = [...new Set(kinds)];
  if (!unique.length) return null;
  return (
    <span className={cn("inline-flex flex-wrap items-center gap-1", className)}>
      {unique.map((kind) => (
        <ConfidenceBadge key={kind} kind={kind} />
      ))}
    </span>
  );
}

export function ProvenanceLegend({
  kinds,
  className,
}: {
  kinds: readonly Confidence[];
  className?: string;
}) {
  const gt = useGT();
  const unique = [...new Set(kinds)];
  if (!unique.length) return null;
  return (
    <div
      data-slot="provenance"
      className={cn(
        "flex flex-wrap items-center gap-1.5 text-2xs text-muted-foreground",
        className,
      )}
    >
      <span>{gt`Source`}</span>
      {unique.map((kind) => (
        <ConfidenceBadge key={kind} kind={kind} />
      ))}
    </div>
  );
}
