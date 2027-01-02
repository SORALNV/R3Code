import type {
  OrchestrationV2ProjectedTurnItem as Row,
  OrchestrationV2ProviderTurn as ProviderTurn,
  OrchestrationV2Run as Run,
  OrchestrationV2RunAttempt as Attempt,
} from "@t3tools/contracts/orchestrationV2";

/** Which provider instance and model did something. */
export type Source = { readonly instanceId: string; readonly model: string };

export const sourceKey = ({ instanceId, model }: Source) => instanceId + "\n" + model;

const runOfCache = new WeakMap<readonly Attempt[], WeakMap<readonly Row[], Map<string, string>>>();

export function runsOfTurns(attempts: readonly Attempt[], rows: readonly Row[]) {
  let byRows = runOfCache.get(attempts);
  if (!byRows) {
    byRows = new WeakMap();
    runOfCache.set(attempts, byRows);
  }
  const cached = byRows.get(rows);
  if (cached) return cached;
  const runOf = new Map<string, string>();
  for (const attempt of attempts) {
    if (attempt.providerTurnId) runOf.set(attempt.providerTurnId, attempt.runId);
  }
  for (const { item } of rows) {
    if (item.runId && item.providerTurnId) runOf.set(item.providerTurnId, item.runId);
  }
  byRows.set(rows, runOf);
  return runOf;
}

export const runSource = (run: Run, model?: string): Source => ({
  instanceId: run.providerInstanceId,
  model: model ?? run.modelSelection.model,
});

/**
 * Who ran each run and each provider turn. The model is the one the harness reported, when it
 * did; what has none of its own takes its run's, so one run never looks like two models.
 */
type ThreadSources = ReturnType<typeof computeThreadSources>;
const sourcesCache = new WeakMap<
  readonly ProviderTurn[],
  WeakMap<readonly Run[], WeakMap<readonly Attempt[], WeakMap<readonly Row[], ThreadSources>>>
>();

export function threadSources(
  turns: readonly ProviderTurn[],
  runs: readonly Run[],
  attempts: readonly Attempt[],
  rows: readonly Row[],
) {
  let byRuns = sourcesCache.get(turns);
  if (!byRuns) {
    byRuns = new WeakMap();
    sourcesCache.set(turns, byRuns);
  }
  let byAttempts = byRuns.get(runs);
  if (!byAttempts) {
    byAttempts = new WeakMap();
    byRuns.set(runs, byAttempts);
  }
  let byRows = byAttempts.get(attempts);
  if (!byRows) {
    byRows = new WeakMap();
    byAttempts.set(attempts, byRows);
  }
  const cached = byRows.get(rows);
  if (cached) return cached;
  const result = computeThreadSources(turns, runs, attempts, rows);
  byRows.set(rows, result);
  return result;
}

function computeThreadSources(
  turns: readonly ProviderTurn[],
  runs: readonly Run[],
  attempts: readonly Attempt[],
  rows: readonly Row[],
) {
  const runOf = runsOfTurns(attempts, rows);
  const reported = new Map<string, string>();
  for (const turn of turns) {
    const run = runOf.get(turn.id);
    if (run && turn.model) reported.set(run, turn.model);
  }
  const byRun = new Map<string, Source>(
    runs.map((run) => [run.id, runSource(run, reported.get(run.id))]),
  );
  const byTurn = new Map<string, Source>();
  for (const turn of turns) {
    const source = byRun.get(runOf.get(turn.id) ?? "");
    if (source) byTurn.set(turn.id, turn.model ? { ...source, model: turn.model } : source);
  }
  return { byRun, byTurn };
}

export type SourceSegment = {
  readonly source: Source;
  /** Fractions of the width the entries are drawn across. */
  readonly start: number;
  readonly end: number;
  /** The first and last entry of the stretch. */
  readonly from: number;
  readonly to: number;
};

/**
 * Stretches drawn by one provider and model. `edges` holds where each entry starts, plus the end.
 * An entry nothing is known about belongs to the stretch around it.
 */
export function sourceSegments(
  sources: readonly (Source | null)[],
  edges: (index: number) => number,
): SourceSegment[] {
  const segments: SourceSegment[] = [];
  const first = sources.find((source) => source !== null);
  if (!first) return segments;
  let current: Source = first;
  let from = 0;
  for (let i = 1; i <= sources.length; i++) {
    const next: Source | null = i < sources.length ? (sources[i] ?? current) : null;
    if (next && sourceKey(next) === sourceKey(current)) continue;
    segments.push({ source: current, start: edges(from), end: edges(i), from, to: i - 1 });
    if (next) current = next;
    from = i;
  }
  return segments;
}

/** Edges of equally wide entries. */
export const evenEdges = (count: number) => (index: number) => index / count;
