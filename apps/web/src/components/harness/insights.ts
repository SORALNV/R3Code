import { useGT } from "gt-react";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { OrchestrationV2ProjectedTurnItem as Row } from "@t3tools/contracts/orchestrationV2";
import { keptProviderTurns } from "@t3tools/client-runtime/state/context-window";
import { useThreadOutline, useTimelineVisibleTurnItems } from "~/state/entities";
import { useNowAfterDeadlines } from "~/hooks/useDeadline";
import { analyzeWork, slowThreshold } from "./workAnalysis";

const NO_OUTLINE = {};

type OutlineData = {
  readonly turns: ReturnType<typeof keptProviderTurns>;
  readonly completed: ReadonlySet<string>;
};

const outlineCache = new WeakMap<object, OutlineData>();

function outlineData(outline: Parameters<typeof keptProviderTurns>[0] | undefined): OutlineData {
  const key = outline ?? NO_OUTLINE;
  const cached = outlineCache.get(key);
  if (cached) return cached;
  const result: OutlineData = {
    turns: outline ? keptProviderTurns(outline) : [],
    completed: new Set(
      outline?.runs.filter((run) => run.status === "completed").map((run) => run.id),
    ),
  };
  outlineCache.set(key, result);
  return result;
}

type Analysis = {
  readonly data: OutlineData;
  readonly deadlines: readonly number[];
  readonly running: ReadonlyArray<{ readonly itemId: string; readonly start: number }>;
  readonly positions: ReadonlyMap<string, number>;
  readonly work: ReturnType<typeof analyzeWork>;
};

const analysisCache = new WeakMap<readonly Row[], WeakMap<object, Analysis>>();

function analysisOf(
  rows: readonly Row[],
  outline: Parameters<typeof keptProviderTurns>[0] | undefined,
) {
  const key = outline ?? NO_OUTLINE;
  let byOutline = analysisCache.get(rows);
  if (!byOutline) {
    byOutline = new WeakMap();
    analysisCache.set(rows, byOutline);
  }
  const cached = byOutline.get(key);
  if (cached) return cached;
  const data = outlineData(outline);
  const deadlines: number[] = [];
  const running: { itemId: string; start: number }[] = [];
  const positions = new Map<string, number>();
  for (const [index, { item }] of rows.entries()) {
    positions.set(String(item.id), index);
    if (item.status !== "running" || !item.startedAt) continue;
    const start = item.startedAt.epochMilliseconds;
    deadlines.push(start + slowThreshold);
    running.push({ itemId: item.id, start });
  }
  // Running slow warnings are applied with the caller's clock; everything else only depends on
  // the loaded rows and thread outline, so several views can share one pass.
  const work = analyzeWork(rows, data.turns, data.completed, Number.NEGATIVE_INFINITY);
  const result: Analysis = { data, deadlines, running, positions, work };
  byOutline.set(key, result);
  return result;
}

export function useInsights(thread: ScopedThreadRef) {
  const gt = useGT();
  const rows = useTimelineVisibleTurnItems(thread);
  const outline = useThreadOutline(thread)?.projection;
  const analysis = analysisOf(rows, outline);
  const now = useNowAfterDeadlines(analysis.deadlines);
  const slow = analysis.running.flatMap(({ itemId, start }) =>
    now - start >= slowThreshold &&
    !analysis.work.warnings.some((w) => w.kind === "slow" && w.itemId === itemId)
      ? [{ itemId, kind: "slow" as const }]
      : [],
  );
  const warnings = slow.length ? [...analysis.work.warnings, ...slow] : analysis.work.warnings;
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
  return {
    ...analysis.work,
    warnings: warnings
      .map((w) => ({
        ...w,
        message: messages[w.kind],
        position: analysis.positions.get(String(w.itemId)) ?? 0,
      }))
      .sort((a, b) => a.position - b.position),
    phases: analysis.work.phases.map((sample) => ({ ...sample, ...styles[sample.phase] })),
  };
}
