import type { OrchestrationV2TurnItem as Item } from "@t3tools/contracts/orchestrationV2";
import { useGT, useMessages } from "gt-react";
import { maskCredentials } from "~/lib/credentialMasking";
import { toolCallDiff } from "~/lib/toolCallDiff";
import { cn } from "~/lib/utils";

const MAX_LINES = 2000;

const lineColor = (line: string) =>
  line.startsWith("@@")
    ? "text-info-foreground"
    : line.startsWith("+++") || line.startsWith("---") || line.startsWith("diff ")
      ? "font-medium"
      : line.startsWith("+")
        ? "bg-success/10 text-success-foreground"
        : line.startsWith("-")
          ? "bg-error/10 text-error-foreground"
          : undefined;

/** The recorded change of a file edit, or nothing when the harness recorded no patch. */
export function TrajectoryDiff({ item }: { item: Extract<Item, { type: "file_change" }> }) {
  const gt = useGT();
  const m = useMessages();
  const diff = toolCallDiff(item, undefined, m);
  if (!diff.patch?.trim()) return null;
  const lines = maskCredentials(diff.patch).replace(/\n$/, "").split("\n");
  return (
    <div className="min-w-0 space-y-1">
      <h4 className="font-medium text-muted-foreground">{gt`Diff`}</h4>
      <pre className="max-h-80 overflow-auto rounded-md border border-border bg-background py-2 font-mono text-xs leading-relaxed">
        <code className="block w-max min-w-full">
          {lines.slice(0, MAX_LINES).map((line, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- Patch lines are positional and repeat.
            <span key={index} className={cn("block min-h-[1lh] px-3", lineColor(line))}>
              {line}
            </span>
          ))}
        </code>
      </pre>
      {(diff.truncated || lines.length > MAX_LINES) && (
        <p className="text-muted-foreground">{gt`Diff truncated`}</p>
      )}
    </div>
  );
}
