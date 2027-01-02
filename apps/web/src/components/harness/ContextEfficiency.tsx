import { useGT } from "gt-react";
import { maskCredentials } from "~/lib/credentialMasking";
import { Button } from "../ui/button";
import type { ContextCall, ContextPoint } from "./contextModel";
import { efficiency } from "./efficiency";
import { Section, Tiles, compact } from "./parts";
import { ConfidenceBadge } from "./provenance";
import { callSummary } from "./turnStats";

export function ContextEfficiency({
  calls,
  openEvent,
}: {
  calls: readonly ContextCall[];
  openEvent: (id: string) => void;
}) {
  const gt = useGT();
  const usage = efficiency(calls);
  if (!calls.length) return null;
  return (
    <Section title={gt`Context efficiency · Est.`} badge={<ConfidenceBadge kind="estimated" />}>
      <Tiles
        tiles={[
          [gt`Repeated reads`, compact(usage.reread)],
          [gt`Duplicate outputs`, compact(usage.duplicates)],
          [gt`Failed outputs`, compact(usage.failed)],
          [gt`Large outputs`, compact(usage.large)],
        ]}
      />
      <p className="text-2xs text-muted-foreground">{gt`Loaded tool results in tokens. Categories overlap. Repeated reads require matching inputs and outputs. Large results start at 8k tokens.`}</p>
      {usage.reads.map(([name, entry]) => (
        <button
          type="button"
          className="flex w-full items-center gap-3 py-1 text-left hover:bg-muted"
          key={entry.id}
          onClick={() => openEvent(entry.id)}
        >
          <code className="flex-1 truncate">{name}</code>
          <span>×{entry.count}</span>
          <span>{compact(entry.tokens)} tok</span> ↗
        </button>
      ))}
    </Section>
  );
}

export function Growth({
  point,
  label,
  openEvent,
  close,
}: {
  point: ContextPoint;
  label: string;
  openEvent: (id: string) => void;
  close: () => void;
}) {
  const gt = useGT();
  const { additions, contributors } = point;
  const largest = contributors
    .toSorted((a, b) => b.call + b.result - a.call - a.result)
    .slice(0, 6);
  return (
    <div className="space-y-2 rounded-lg border border-border bg-card p-3">
      <div className="flex items-center gap-2">
        <span className="mr-auto flex items-center gap-2 font-medium">
          {label}
          <ConfidenceBadge kind="estimated" />
        </span>
        {point.itemId && (
          <Button
            size="compact"
            variant="ghost-muted"
            onClick={() => openEvent(point.itemId!)}
          >{gt`Show in trajectory`}</Button>
        )}
        <Button size="compact" variant="ghost-muted" onClick={close}>{gt`Close`}</Button>
      </div>
      <p className="text-muted-foreground">{gt`Estimated additions since the previous measurement or compaction. Net growth can differ when content is removed or hidden.`}</p>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {(
          [
            [gt`Your messages`, additions.user],
            [gt`Replies`, additions.reply],
            [gt`Tool calls`, additions.call],
            [gt`Tool results`, additions.result],
            [gt`Handoff text`, additions.handoff],
            [gt`Thinking`, point.thoughtAdded],
          ] as const
        ).map(([title, n]) =>
          n > 0 ? (
            <span key={title}>
              {title} <strong>{compact(Math.round(n))}</strong>
            </span>
          ) : null,
        )}
      </div>
      {largest.map((c) => (
        <button
          type="button"
          key={c.itemId}
          className="flex w-full gap-2 py-1 text-left hover:bg-muted"
          onClick={() => openEvent(c.itemId)}
        >
          <span className="font-mono">{c.name}</span>
          <span className="flex-1 truncate text-muted-foreground">
            {maskCredentials(callSummary(c.item)).slice(0, 200)}
          </span>
          <span>{compact(c.call + c.result)} tok</span> ↗
        </button>
      ))}
    </div>
  );
}
