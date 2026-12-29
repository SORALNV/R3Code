import { useGT } from "gt-react";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { keptProviderTurns } from "@t3tools/client-runtime/state/context-window";
import { useThreadOutline, useTimelineVisibleTurnItems } from "~/state/entities";
import { useNowAfterDeadlines } from "~/hooks/useDeadline";
import { analyzeWork, slowThreshold } from "./workAnalysis";

export function useInsights(thread: ScopedThreadRef) {
  const gt = useGT();
  const rows = useTimelineVisibleTurnItems(thread);
  const outline = useThreadOutline(thread)?.projection;
  const deadlines = rows.flatMap(({ item }) =>
    item.status === "running" && item.startedAt
      ? [item.startedAt.epochMilliseconds + slowThreshold]
      : [],
  );
  const now = useNowAfterDeadlines(deadlines);
  const work = analyzeWork(
    rows,
    outline ? keptProviderTurns(outline) : [],
    new Set(outline?.runs.filter((run) => run.status === "completed").map((run) => run.id)),
    now,
  );
  const messages = {
    repeat: gt`Repeated command failures`,
    cycle: gt`Three edit and failed check cycles`,
    exploring: gt`Ten consecutive reads or searches`,
    unchecked: gt`No completed check observed after the last edit in this run`,
    burst: gt`Four errors within six calls`,
    duplicate: gt`Repeated tool output (1 KB or more)`,
    large: gt`Large tool output (about 8k tokens or more)`,
    slow: gt`Tool took at least two minutes`,
    growth: gt`Sharp increase in context usage`,
    cache: gt`Cache hit rate fell by at least 40 points`,
    compactions: gt`Three compactions within ten minutes`,
  };
  const styles = {
    explore: { label: gt`Explore`, color: "bg-blue-500" },
    hypothesis: { label: gt`Hypothesis`, color: "bg-violet-500" },
    plan: { label: gt`Plan`, color: "bg-chart-call" },
    act: { label: gt`Act`, color: "bg-chart-tool" },
    verify: { label: gt`Verify`, color: "bg-chart-cache" },
    retry: { label: gt`Rework`, color: "bg-destructive" },
    answer: { label: gt`Conclude`, color: "bg-green-500" },
    thinking: { label: gt`Other model activity`, color: "bg-muted-foreground" },
  };
  const positions = new Map(rows.map(({ item }, index) => [String(item.id), index]));
  return {
    ...work,
    warnings: work.warnings
      .map((w) => ({ ...w, message: messages[w.kind], position: positions.get(w.itemId) ?? 0 }))
      .sort((a, b) => a.position - b.position),
    phases: work.phases.map((sample) => ({ ...sample, ...styles[sample.phase] })),
  };
}
