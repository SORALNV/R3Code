import { useGT } from "gt-react";
import {
  turnItemDetailRevision,
  turnItemNeedsDetailFetch,
} from "@t3tools/client-runtime/work-log/item-detail";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { ChevronRightIcon } from "lucide-react";
import { memo, useEffect, useState } from "react";
import { useTurnItemDetail } from "~/state/queries";
import { cn } from "~/lib/utils";
import { Tooltip, TooltipTrigger, TooltipPopup } from "../ui/tooltip";
import {
  missingValue,
  type Entry,
  type EventData,
  type Role,
  describeItem,
  stringify,
} from "./trajectory";

const colors = {
  USER: { lane: "bg-info", badge: "bg-info/10 text-info-foreground" },
  ASSISTANT: {
    lane: "bg-violet-500",
    badge: "bg-violet-500/10 text-violet-700 dark:text-violet-300",
  },
  TOOL: { lane: "bg-warning", badge: "bg-warning/10 text-warning-foreground" },
};
const durationText = (ms: number | null) =>
  ms == null ? missingValue : ms < 1000 ? ms + " ms" : (ms / 1000).toFixed(2) + " s";
const preview = (text: string) => text.slice(0, 180).replace(/\s+/g, " ").trim();

export const Block = memo(function Block({
  data,
  role,
  jump,
}: {
  data: EventData;
  role: Role;
  jump: (id: string) => void;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        aria-label={role + " " + data.name + " · " + data.status}
        render={
          <button
            type="button"
            className={cn(
              "mx-[min(1px,10%)] h-4 min-w-0 cursor-pointer self-center rounded-sm opacity-80 hover:opacity-100 focus-visible:inset-ring-2 focus-visible:inset-ring-ring",
              role === "USER"
                ? "row-start-1"
                : role === "ASSISTANT"
                  ? "row-start-2"
                  : "row-start-3",
              data.status === "failed" ? "bg-error" : colors[role].lane,
            )}
          />
        }
        onClick={() => jump(data.id)}
      />
      <TooltipPopup>
        <div className="max-w-64 space-y-1 break-words">
          <div className="font-mono">
            {data.name || role} · {data.status} · {durationText(data.durationMs)}
          </div>
          <div className="line-clamp-3">{preview(data.text || data.payload || data.result)}</div>
        </div>
      </TooltipPopup>
    </Tooltip>
  );
});

type DetailProps = {
  row: Entry["row"];
  environmentId: ScopedThreadRef["environmentId"];
  onLoad: (row: Entry["row"], data: EventData) => void;
};

function LoadDetail({ row, environmentId, onLoad }: DetailProps) {
  const gt = useGT();
  const detail = useTurnItemDetail({
    environmentId,
    threadId: row.sourceThreadId,
    itemId: row.sourceItemId,
    revision: turnItemDetailRevision(row.item),
  });
  const item = detail.data?.item;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep resolved query results searchable and exportable after collapse.
  useEffect(() => {
    if (item && item.type === row.item.type) onLoad(row, describeItem(item));
  }, [item, row, onLoad]);
  return (
    <span className="text-muted-foreground">
      {detail.isPending ? gt`Loading…` : detail.error || (!item ? gt`Detail unavailable` : null)}
    </span>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 space-y-1">
      <h4 className="font-medium text-muted-foreground">{label}</h4>
      <pre className="max-h-80 overflow-auto rounded-md border border-border bg-background p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
        {value || missingValue}
      </pre>
    </div>
  );
}

export const EventRow = memo(function EventRow({
  row,
  role,
  data,
  turn,
  environmentId,
  onLoad,
}: DetailProps & { turn: number | null; role: Role; data: EventData }) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const failed = data.status === "failed";
  const tool = role === "TOOL";
  return (
    <div
      data-event={row.item.id}
      className="grid grid-cols-[4rem_minmax(0,1fr)] border-b border-border/60"
    >
      <span className="border-r border-border/70 pt-2.5 text-center font-mono text-2xs text-muted-foreground">
        {turn !== null ? gt`Turn ${{ turn }}` : null}
      </span>
      <div className="min-w-0">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
          className={cn(
            "flex h-9 w-full min-w-0 items-center gap-2 px-2 text-left hover:bg-muted/70",
            expanded && "bg-muted/50",
          )}
        >
          <ChevronRightIcon
            className={cn("size-3 shrink-0 text-muted-foreground", expanded && "rotate-90")}
          />
          <span
            className={cn(
              "w-17 shrink-0 rounded px-1 py-0.5 text-center font-mono text-3xs font-medium",
              failed ? "bg-error/10 text-error-foreground" : colors[role].badge,
            )}
          >
            {role}
          </span>
          {tool ? (
            <>
              <span className="max-w-[23%] truncate font-mono font-medium">{data.name}</span>
              <span className="min-w-0 flex-1 truncate font-mono text-muted-foreground">
                {preview(data.payload)}
              </span>
              <span className="min-w-0 flex-1 truncate font-mono">{preview(data.result)}</span>
            </>
          ) : (
            <span className="min-w-0 flex-1 truncate">{preview(data.text) || missingValue}</span>
          )}
          <span
            className={cn(
              "shrink-0 text-2xs text-muted-foreground",
              failed && "text-error-foreground",
            )}
          >
            {data.status}
          </span>
          <span className="w-16 shrink-0 text-right font-mono text-2xs text-muted-foreground">
            {durationText(data.durationMs)}
          </span>
        </button>
        {expanded && (
          <div className="space-y-3 bg-muted/25 p-3">
            {turnItemNeedsDetailFetch(row.item) && data === describeItem(row.item) && (
              <LoadDetail row={row} environmentId={environmentId} onLoad={onLoad} />
            )}
            {tool ? (
              <>
                <Detail label={gt`Payload`} value={stringify(data.payload, true)} />
                <Detail
                  label={
                    data.exitCode == null
                      ? gt`Result`
                      : gt`Result · exit ${{ code: data.exitCode }}`
                  }
                  value={stringify(data.result, true)}
                />
              </>
            ) : (
              <Detail label={role} value={data.text} />
            )}
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-muted-foreground">
              <span>{gt`Timing`}</span>
              <span className="font-mono">
                {data.startedAt ?? missingValue} → {data.completedAt ?? missingValue} ·{" "}
                {durationText(data.durationMs)}
              </span>
              {!data.startedAt && (
                <span className="font-mono">
                  {gt`Updated`} {data.updatedAt}
                </span>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
});
