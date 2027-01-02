import { groupTasks, type Profile } from "./taskGroups";
import { useEffect } from "react";
import { useZoom, ZoomButtons, columnTrack } from "./zoom";
import { useNavigate } from "@tanstack/react-router";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { PROVIDER_DISPLAY_NAMES } from "@t3tools/contracts/model";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { useGT, useMessages } from "gt-react";
import { useDeferredValue, useState, type ReactNode } from "react";
import { readArchivedThreadShells, useArchivedThreadSnapshots } from "~/lib/archivedThreadsState";
import { usePaletteThreadShells, useProjects } from "~/state/entities";
import { useEnvironmentProviders } from "~/state/environments";
import { buildThreadRouteParams } from "~/threadRoutes";
import { Button } from "../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { useThreadAnalysis, type AnalysisTarget } from "./analyticsData";
import {
  DIMENSIONS,
  dimensionValue,
  filterSamples,
  groupSamples,
  measure,
  METRIC_IDS,
  rank,
  termsOf,
  tfidf,
  trendBuckets,
  type Dimension,
  type Filters,
  type Measure,
  type MetricId,
  type TurnSample,
} from "./analyticsModel";
import { DatasetPanel } from "./DatasetPanel";
import { Studio } from "./Studio";
import { compact, DataTable, height, Section, Tiles } from "./parts";
import { Badges, ConfidenceBadge, ProvenanceLegend, type Confidence } from "./provenance";
import { missingValue } from "./trajectory";

const BATCHES = [10, 25, 50];
/** Columns in the side-by-side table. */
const COMPARED = 4;
/** Below this many turns a figure is marked as weak evidence. */
const SMALL = 5;
const MATCHES = 8;
/** The select value that filters nothing. */
const ALL = "*";

const NO_FILTERS: Record<Dimension, string | null> = {
  harness: null,
  model: null,
  effort: null,
  project: null,
};

const keyOf = (environmentId: string, id: string) => environmentId + ":" + id;

const dayStart = (value: string, addDays = 0) => {
  if (!value) return null;
  const date = new Date(value + "T00:00:00");
  date.setDate(date.getDate() + addDays);
  return date.getTime();
};

function useLabels() {
  const gt = useGT();
  const m = useMessages();
  const metric: Record<MetricId, string> = {
    duration: gt`Turn time, median`,
    tokens: gt`Tokens per turn, median`,
    steps: gt`Steps per turn, median`,
    speed: gt`Output speed`,
    cache: gt`Cache hit`,
    toolErrors: gt`Failed tool calls`,
    failedTurns: gt`Failed turns`,
    verified: gt`Turns with checks`,
    verifyFailures: gt`Failed checks and tests`,
    repeatReads: gt`Repeated reads`,
    retries: gt`Retries per 100 turns`,
    compactions: gt`Compactions per 100 turns`,
  };
  const dimension: Record<Dimension, string> = {
    harness: gt`Harness`,
    model: gt`Model`,
    effort: gt`Effort`,
    project: gt`Project`,
  };
  const format = (id: MetricId, value: number | null) => {
    if (value === null) return missingValue;
    switch (id) {
      case "duration":
        return value === 0 ? "0s" : formatDuration(value, m);
      case "tokens":
        return compact(Math.round(value));
      case "speed":
        return "≈" + value.toFixed(value < 10 ? 1 : 0) + " tok/s";
      case "repeatReads":
      case "cache":
      case "toolErrors":
      case "failedTurns":
      case "verified":
      case "verifyFailures":
        return value.toFixed(value < 10 && value > 0 ? 1 : 0) + "%";
      default:
        return String(Number(value.toFixed(1)));
    }
  };
  return { metric, dimension, format };
}

function useTaskGroups(profiles: Profile[], loading: boolean) {
  type Groups = ReturnType<typeof groupTasks>;
  const [result, setResult] = useState<{ source: Profile[]; groups: Groups } | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- A clustering worker belongs to a single completed set of thread reads.
  useEffect(() => {
    if (loading || profiles.length < 25) return;
    const fallback = () =>
      setResult({ source: profiles, groups: groupTasks(profiles.slice(0, 100)).slice(0, 6) });
    try {
      const worker = new Worker(new URL("./taskGroups.worker.ts", import.meta.url), {
        type: "module",
      });
      worker.onmessage = (event: MessageEvent<Groups>) => {
        setResult({ source: profiles, groups: event.data });
        worker.terminate();
      };
      worker.onerror = () => {
        worker.terminate();
        fallback();
      };
      worker.postMessage(profiles, { transfer: [] });
      return () => worker.terminate();
    } catch {
      fallback();
    }
  }, [profiles, loading]);
  if (loading) return [];
  if (profiles.length < 25) return groupTasks(profiles).slice(0, 6);
  return result?.source === profiles ? result.groups : [];
}

function TrendChart({ count, children }: { count: number; children: ReactNode }) {
  const { view, track, zoomBy, showAll } = useZoom({ count, step: 48, startAtEnd: true });
  return (
    <>
      <div className="flex justify-end">
        <ZoomButtons zoomBy={zoomBy} showAll={showAll} />
      </div>
      <div ref={view} className="overflow-x-auto">
        <div ref={track} className="flex h-32 items-stretch" style={columnTrack(count, 48)}>
          {children}
        </div>
      </div>
    </>
  );
}

function Select({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: ReadonlyArray<readonly [string, string]>;
  onChange: (value: string) => void;
}) {
  return (
    <label className="flex min-w-0 flex-col gap-1">
      <span className="text-2xs text-muted-foreground">{label}</span>
      <select
        className="h-7 min-w-0 rounded-md border border-border bg-background px-1.5"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        {options.map(([option, text]) => (
          <option key={option} value={option}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}

function Bars({
  rows,
}: {
  rows: ReadonlyArray<{
    key: string;
    label: string;
    /** The harnesses behind the row, drawn as their logos. */
    harnesses: readonly string[];
    measure: Measure;
    text: ReactNode;
  }>;
}) {
  const max = Math.max(0, ...rows.map((row) => row.measure.value ?? 0));
  return (
    <ul className="space-y-1">
      {rows.map((row) => (
        <li key={row.key} className="flex items-center gap-2">
          <span className="flex w-40 shrink-0 items-center gap-1.5">
            {row.harnesses.map((harness) => (
              <ProviderInstanceIcon
                key={harness}
                driverKind={ProviderDriverKind.make(harness)}
                displayName={PROVIDER_DISPLAY_NAMES[ProviderDriverKind.make(harness)] ?? harness}
                size="compact"
                className="z-auto"
              />
            ))}
            <span className="min-w-0 break-words">{row.label}</span>
          </span>
          <span className="h-3 min-w-0 flex-1">
            <span
              className="block h-full rounded-r bg-chart-model"
              style={{ width: (max ? ((row.measure.value ?? 0) / max) * 100 : 0) + "%" }}
            />
          </span>
          <span className="shrink-0">{row.text}</span>
        </li>
      ))}
    </ul>
  );
}

export function Analytics({
  thread,
  bottom,
  onNavigate,
}: {
  thread: ScopedThreadRef | null;
  bottom: number;
  onNavigate: () => void;
}) {
  const gt = useGT();
  const labels = useLabels();
  const navigate = useNavigate();
  const liveShells = usePaletteThreadShells();
  const projects = useProjects();
  const providers = useEnvironmentProviders();
  const { results, progress, failed, analyze, stop } = useThreadAnalysis();

  const [filter, setFilter] = useState(NO_FILTERS);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [archived, setArchived] = useState(false);
  const [batch, setBatch] = useState(BATCHES[0]!);
  const [dimension, setDimension] = useState<Dimension>("model");
  const [metric, setMetric] = useState<MetricId>("duration");
  const [unit, setUnit] = useState<"day" | "week" | "month">("week");
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);

  const environmentIds = archived
    ? [
        ...new Set([
          ...(thread ? [thread.environmentId] : []),
          ...liveShells.map((shell) => shell.environmentId),
        ]),
      ]
    : [];
  const archive = useArchivedThreadSnapshots(environmentIds);
  const shells = [
    ...new Map(
      [...environmentIds.flatMap((id) => readArchivedThreadShells(id)), ...liveShells].map(
        (shell) => [keyOf(shell.environmentId, shell.id), shell],
      ),
    ).values(),
  ].toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  const projectTitles = new Map<string, string>(
    projects.map((project) => [keyOf(project.environmentId, project.id), project.title]),
  );
  const harnessOf = (environmentId: ScopedThreadRef["environmentId"]) => (instanceId: string) =>
    providers.get(environmentId)?.find((provider) => provider.instanceId === instanceId)?.driver ??
    instanceId;
  const targets: AnalysisTarget[] = shells.map((shell) => ({
    key: keyOf(shell.environmentId, shell.id),
    environmentId: shell.environmentId,
    threadId: shell.id,
    title: shell.title,
    updatedAt: shell.updatedAt,
    projectKey: keyOf(shell.environmentId, shell.projectId),
    harnessOf: harnessOf(shell.environmentId),
  }));
  const titles = new Map(targets.map((target) => [target.key, target.title]));

  const filters: Filters = { ...filter, from: dayStart(from), to: dayStart(to, 1) };
  // Which threads are worth reading for these filters, judged from their shells alone.
  const candidates = targets.filter((target, index) => {
    const shell = shells[index]!;
    return (
      (filter.project === null || target.projectKey === filter.project) &&
      (filter.harness === null ||
        target.harnessOf(shell.modelSelection.instanceId) === filter.harness) &&
      (filter.model === null || shell.modelSelection.model === filter.model) &&
      (filters.from === null || Date.parse(shell.updatedAt) >= filters.from) &&
      (filters.to === null || Date.parse(shell.createdAt) < filters.to)
    );
  });
  const pending = candidates.filter(
    (target) => results.get(target.key)?.updatedAt !== target.updatedAt,
  );
  const current = thread ? keyOf(thread.environmentId, thread.threadId) : null;
  // The open thread first, so there is always something to compare against.
  const nextBatch = pending
    .toSorted((a, b) => Number(b.key === current) - Number(a.key === current))
    .slice(0, batch);

  const all: TurnSample[] = targets.flatMap((target) => results.get(target.key)?.samples ?? []);
  const samples = filterSamples(all, filters);
  const groups = groupSamples(samples, dimension);
  const sampledThreads = new Set(samples.map((sample) => sample.threadKey)).size;
  const estimatedSamples = samples.filter((sample) => sample.estimatedTokens).length;
  const studioSamples = samples.filter((sample) => sample.studio).length;
  const partialSamples = samples.filter(
    (sample) =>
      sample.verifications === null ||
      sample.compactions === null ||
      sample.reads === null ||
      sample.durationMs === null,
  ).length;
  const missingSamples = samples.filter(
    (sample) => sample.tokens === null || sample.input === null || sample.speedSeconds === null,
  ).length;
  const analyticsKinds: Confidence[] = [
    ...(samples.length ? (["measured"] as const) : []),
    ...(studioSamples ? (["studio"] as const) : []),
    ...(estimatedSamples ? (["estimated"] as const) : []),
    ...(partialSamples ? (["partial"] as const) : []),
    ...(missingSamples ? (["missing"] as const) : []),
  ];

  const nameOf = (of: Dimension, value: string) =>
    of === "project" ? (projectTitles.get(value) ?? value) : value || gt`Default`;
  const optionsFor = (of: Dimension): ReadonlyArray<readonly [string, string]> => {
    const values = new Set(all.map((sample) => dimensionValue(sample, of)));
    // Shells already know these, so they can narrow what gets analyzed.
    for (const [index, target] of targets.entries()) {
      const selection = shells[index]!.modelSelection;
      if (of === "project") values.add(target.projectKey);
      if (of === "model") values.add(selection.model);
      if (of === "harness") values.add(target.harnessOf(selection.instanceId));
    }
    return [
      [ALL, gt`All`],
      ...[...values]
        .map((value) => [value, nameOf(of, value)] as const)
        .toSorted((a, b) => a[1].localeCompare(b[1])),
    ];
  };

  const measureText = (id: MetricId, value: Measure, of: number) => (
    <span className={value.n < SMALL ? "text-muted-foreground" : undefined}>
      {labels.format(id, value.value)}
      <span className="ml-1 text-2xs text-muted-foreground">
        {value.n}/{of}
      </span>
      {value.value === null ? (
        <ConfidenceBadge kind="missing" className="ml-1 align-middle" />
      ) : value.n < of ? (
        <ConfidenceBadge kind="partial" className="ml-1 align-middle" />
      ) : null}
    </span>
  );

  // Titles of every listed thread, plus the text of the analyzed ones.
  const documents = targets.map(
    (target) => results.get(target.key)?.terms ?? termsOf(target.title),
  );
  const index = tfidf(documents);
  const currentIndex = targets.findIndex((target) => target.key === current);
  const queryVector = deferredQuery.trim()
    ? index.vector(termsOf(deferredQuery))
    : index.vectors[currentIndex];
  const matches = queryVector
    ? rank(queryVector, index.vectors, MATCHES + 1)
        .filter((match) => deferredQuery.trim() || match.index !== currentIndex)
        .slice(0, MATCHES)
    : [];
  const analyzed = targets.flatMap((target, position) =>
    results.has(target.key) ? [position] : [],
  );
  const profiles = analyzed.slice(0, 1000).map((position) => ({
    vector: index.vectors[position]!,
    signature: results.get(targets[position]!.key)?.signature ?? null,
  }));
  const tasks = useTaskGroups(profiles, progress !== null);

  const threadButton = (position: number, extra: ReactNode) => {
    const target = targets[position]!;
    return (
      <li key={target.key}>
        <button
          type="button"
          className="flex w-full items-center gap-2 border-b border-border/50 py-1 text-left hover:bg-muted"
          onClick={() => {
            onNavigate();
            void navigate({
              to: "/$environmentId/$threadId",
              params: buildThreadRouteParams(target),
            });
          }}
        >
          <span className="min-w-0 flex-1 truncate">{titles.get(target.key)}</span>
          <span className="max-w-40 shrink-0 truncate text-muted-foreground">
            {projectTitles.get(target.projectKey)}
          </span>
          {extra}
        </button>
      </li>
    );
  };

  const trend = trendBuckets(samples, unit).map((bucket) => ({
    ...bucket,
    measure: measure(bucket.samples, metric),
  }));
  const trendMax = Math.max(0, ...trend.map((bucket) => bucket.measure.value ?? 0));

  const metricSelect = (
    <Select
      label={gt`Measure`}
      value={metric}
      options={METRIC_IDS.map((id) => [id, labels.metric[id]] as const)}
      onChange={(value) => setMetric(value as MetricId)}
    />
  );

  return (
    <section
      aria-label={gt`Analytics`}
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overscroll-contain bg-background scrollbar-gutter-both text-xs text-foreground tabular-nums"
      style={{ marginBottom: bottom }}
    >
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-4">
        <Studio thread={thread} />
        <Section title={gt`Filters`}>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {DIMENSIONS.map((of) => (
              <Select
                key={of}
                label={labels.dimension[of]}
                value={filter[of] ?? ALL}
                options={optionsFor(of)}
                onChange={(value) => setFilter({ ...filter, [of]: value === ALL ? null : value })}
              />
            ))}
            {(
              [
                [gt`From`, from, setFrom],
                [gt`To`, to, setTo],
              ] as const
            ).map(([label, value, set]) => (
              <label key={label} className="flex min-w-0 flex-col gap-1">
                <span className="text-2xs text-muted-foreground">{label}</span>
                <input
                  type="date"
                  className="h-7 min-w-0 rounded-md border border-border bg-background px-1.5"
                  value={value}
                  onChange={(event) => set(event.target.value)}
                />
              </label>
            ))}
            <label className="col-span-2 flex items-center gap-2 self-end pb-1.5">
              <input
                type="checkbox"
                checked={archived}
                onChange={(event) => setArchived(event.target.checked)}
              />
              {gt`Include archived threads`}
            </label>
          </div>
          {archived && archive.isLoading && (
            <p className="text-muted-foreground">{gt`Loading archived threads…`}</p>
          )}
          {archived && archive.error && <p className="text-error">{archive.error}</p>}
          <div className="flex flex-wrap items-end gap-2">
            <Select
              label={gt`Threads per run`}
              value={String(batch)}
              options={BATCHES.map((size) => [String(size), String(size)] as const)}
              onChange={(value) => setBatch(Number(value))}
            />
            {progress ? (
              <Button size="compact" variant="outline" onClick={stop}>
                {gt`Stop (${progress.done}/${progress.total})`}
              </Button>
            ) : (
              <Button
                size="compact"
                disabled={!nextBatch.length}
                onClick={() => void analyze(nextBatch)}
              >
                {gt`Analyze ${nextBatch.length} threads`}
              </Button>
            )}
          </div>
          <p className="text-2xs text-muted-foreground">
            {gt`Analyzed ${candidates.length - pending.length} of ${candidates.length} matching threads, newest first. Threads your server has not sent to this list are not included. Results stay in memory until you leave this view.`}
          </p>
          {failed > 0 && (
            <p className="text-error">{gt`Threads that could not be read: ${failed}`}</p>
          )}
        </Section>

        <Tiles
          tiles={[
            [gt`Threads`, sampledThreads.toLocaleString()],
            [gt`Turns`, samples.length.toLocaleString()],
            [labels.metric.duration, labels.format("duration", measure(samples, "duration").value)],
            [labels.metric.cache, labels.format("cache", measure(samples, "cache").value)],
          ]}
        />
        {samples.length > 0 && <ProvenanceLegend kinds={analyticsKinds} />}
        {!samples.length && (
          <p className="py-4 text-center text-muted-foreground">
            {gt`Analyze threads to compare them.`}
          </p>
        )}

        {samples.length > 0 && (
          <>
            <Section title={gt`Comparison`} badge={<Badges kinds={analyticsKinds} />}>
              <div className="grid grid-cols-2 gap-2">
                <Select
                  label={gt`Compare by`}
                  value={dimension}
                  options={DIMENSIONS.map((of) => [of, labels.dimension[of]] as const)}
                  onChange={(value) => setDimension(value as Dimension)}
                />
                {metricSelect}
              </div>
              <Bars
                rows={groups.map((group) => {
                  const value = measure(group.samples, metric);
                  return {
                    key: group.key,
                    label: nameOf(dimension, group.key),
                    harnesses:
                      dimension === "harness" || dimension === "model"
                        ? [...new Set(group.samples.map((sample) => sample.harness))]
                        : [],
                    measure: value,
                    text: measureText(metric, value, group.samples.length),
                  };
                })}
              />
              <DataTable
                head={[
                  gt`All measures`,
                  ...groups.slice(0, COMPARED).map((group) => nameOf(dimension, group.key)),
                ]}
                rows={[
                  {
                    key: "threads",
                    cells: [
                      gt`Threads / turns`,
                      ...groups
                        .slice(0, COMPARED)
                        .map((group) => `${group.threads} / ${group.samples.length}`),
                    ],
                  },
                  ...METRIC_IDS.map((id) => ({
                    key: id,
                    cells: [
                      labels.metric[id],
                      ...groups
                        .slice(0, COMPARED)
                        .map((group) =>
                          measureText(id, measure(group.samples, id), group.samples.length),
                        ),
                    ],
                  })),
                ]}
              />
              <p className="text-2xs text-muted-foreground">
                {gt`The small numbers are turns with the data out of all turns. Figures from fewer than 5 turns are faded. Checks, tests and compactions cover only the recent history the server returns. Some token counts are estimates: ${samples.filter((sample) => sample.estimatedTokens).length} turns. Groups worked on different tasks, so differences are not proof that one is better.`}
              </p>
            </Section>

            <Section
              title={gt`Over time`}
              badge={<Badges kinds={analyticsKinds} />}
              action={
                <Button
                  size="compact"
                  variant="ghost-muted"
                  onClick={() =>
                    setUnit(unit === "day" ? "week" : unit === "week" ? "month" : "day")
                  }
                >
                  {unit === "day" ? gt`By day` : unit === "week" ? gt`By week` : gt`By month`}
                </Button>
              }
            >
              <p className="text-muted-foreground">{labels.metric[metric]}</p>
              <TrendChart count={trend.length}>
                {trend.map((bucket) => {
                  const value = bucket.measure;
                  const date = new Date(bucket.start).toLocaleDateString(undefined, {
                    month: "numeric",
                    day: "numeric",
                  });
                  const title = `${date} · ${labels.format(metric, value.value)} · ${value.n}/${bucket.samples.length}`;
                  return (
                    <Tooltip key={bucket.start}>
                      <TooltipTrigger
                        render={
                          <div
                            role="img"
                            aria-label={title}
                            className="flex min-w-0 flex-1 flex-col overflow-hidden px-px whitespace-nowrap"
                          />
                        }
                      >
                        <span className="flex min-h-0 flex-1 flex-col justify-end border-b border-border">
                          <span
                            className="rounded-t bg-chart-model"
                            style={height(value.value ?? 0, trendMax)}
                          />
                        </span>
                        <span className="text-center text-2xs text-muted-foreground">{date}</span>
                        <span className="text-center text-2xs text-muted-foreground">
                          n={value.n}
                        </span>
                      </TooltipTrigger>
                      <TooltipPopup>{title}</TooltipPopup>
                    </Tooltip>
                  );
                })}
              </TrendChart>
            </Section>
          </>
        )}

        <Section title={gt`Similar threads`}>
          <input
            type="search"
            aria-label={gt`Describe a task`}
            placeholder={gt`Describe a task, or leave empty to match this thread`}
            className="h-7 w-full rounded-md border border-border bg-background px-2"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          {matches.length ? (
            <ol>
              {matches.map((match) =>
                threadButton(
                  match.index,
                  <span className="shrink-0 text-muted-foreground">
                    {Math.round(match.score * 100)}%
                    {!results.has(targets[match.index]!.key) && " · " + gt`title only`}
                  </span>,
                ),
              )}
            </ol>
          ) : (
            <p className="text-muted-foreground">{gt`No similar threads found`}</p>
          )}
        </Section>

        {tasks.length > 0 && (
          <Section title={gt`Task groups`} badge={<ConfidenceBadge kind="estimated" />}>
            {tasks.map((task) => (
              <div key={analyzed[task.members[0]!]}>
                <h4 className="text-muted-foreground">
                  {task.label} · {task.members.length}
                </h4>
                <ul>{task.members.map((member) => threadButton(analyzed[member]!, null))}</ul>
              </div>
            ))}
            <p className="text-2xs text-muted-foreground">
              {gt`Grouped on this device by shared words, among analyzed threads only.`}
            </p>
          </Section>
        )}

        <DatasetPanel />
      </div>
    </section>
  );
}
