import { useAtomValue } from "@effect/atom-react";
import type { UsageProviderKind, UsageSummaryInput } from "@t3tools/contracts/usage";
import type { EnvironmentUsageStatus } from "@t3tools/client-runtime/state/usage-selection";
import type { MergedUsage } from "@t3tools/shared/usageMerge";
import { formatCount, formatPercent, formatUsd } from "@t3tools/shared/usageFormat";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { T, useGT, useLocale } from "gt-react";
import { CircleAlertIcon } from "lucide-react";

import { cn } from "~/lib/utils";
import { readPreparedConnection } from "~/state/session";
import { studioInsightsAtom, studioInsightsUrl, type StudioInsights } from "../harness/studioData";
import { PROVIDER_PRESENTATION } from "./usageProviders";

const NO_HIDDEN_PROVIDERS: ReadonlySet<UsageProviderKind> = new Set();

const insightsListAtom = Atom.family((urlsKey: string) => {
  const urls = JSON.parse(urlsKey) as readonly string[];
  return Atom.make((get) =>
    urls.map((url) => AsyncResult.getOrElse(get(studioInsightsAtom(url)), () => null)),
  ).pipe(Atom.withLabel("web-usage:loop-insights"));
});

function useInsightsList(urls: readonly string[]) {
  return useAtomValue(insightsListAtom(JSON.stringify(urls)));
}

function providerLabel(provider: string) {
  return PROVIDER_PRESENTATION[provider as UsageProviderKind]?.label ?? provider;
}

function EnvironmentLoopInsights({
  environment,
  insights,
  hiddenProviders,
}: {
  readonly environment: EnvironmentUsageStatus;
  readonly insights: StudioInsights;
  readonly hiddenProviders: ReadonlySet<UsageProviderKind>;
}) {
  const gt = useGT();
  const locale = useLocale();
  const gaps = insights.idleGaps;
  const short = gaps.find((gap) => gap.key === "short");
  const long = gaps.find((gap) => gap.key === "long");
  const idleRatio =
    short && long && short.medianCostUsd > 0 ? long.medianCostUsd / short.medianCostUsd : null;
  const clusters = insights.compactions.clusters;
  const gapLabels = {
    short: gt`Within 5 minutes`,
    medium: gt`5–60 minutes`,
    long: gt`Over 1 hour`,
  } as const;
  const scope =
    hiddenProviders.size > 0 ? gt`All providers · ignores provider filter` : gt`All providers`;

  return (
    <div className="flex flex-col gap-3 border-t border-border/60 pt-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-xs font-medium text-foreground">{environment.label}</h3>
        <span className="text-xs text-muted-foreground">{scope}</span>
      </div>

      <div className="flex flex-col gap-1 rounded-lg border border-border/60 p-3">
        <span className="text-xs text-muted-foreground">
          <T>Compactions</T>
        </span>
        <span className="flex items-baseline gap-2">
          <span className="text-lg font-medium tabular-nums">
            {formatCount(insights.compactions.count, locale)}
          </span>
          {insights.compactions.reducedTokens > 0 ? (
            <span className="text-xs text-muted-foreground tabular-nums">
              <T>Reduced tokens</T> {formatCount(insights.compactions.reducedTokens, locale)}
            </span>
          ) : null}
        </span>
        {clusters.length > 0 ? (
          <span className="inline-flex items-center gap-1 text-xs text-warning-foreground">
            <CircleAlertIcon aria-hidden className="size-3.5 shrink-0" />
            {gt`Repeated compactions: ${clusters.length} threads`}
          </span>
        ) : null}
      </div>

      {gaps.length > 0 ? (
        <div className="flex flex-col gap-2 rounded-lg border border-border/60 p-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h4 className="text-xs font-medium text-foreground">
              <T>Median next-turn cost</T>
            </h4>
            {idleRatio !== null && idleRatio >= 2 ? (
              <span className="inline-flex items-center gap-1 text-xs text-warning-foreground">
                <CircleAlertIcon aria-hidden className="size-3.5 shrink-0" />
                {gt`Requests after an hour idle cost ${idleRatio.toFixed(1)}x more`}
              </span>
            ) : null}
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            {gaps.map((gap) => (
              <div key={gap.key} className="flex flex-col gap-0.5">
                <span className="text-xs text-muted-foreground">{gapLabels[gap.key]}</span>
                <span className="text-sm font-medium tabular-nums">
                  {formatUsd(gap.medianCostUsd, locale)}
                </span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  <T>Cache write</T> {formatPercent(gap.cacheWriteShare, undefined, locale)}
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {insights.topThreads.length > 0 ? (
        <div className="flex flex-col gap-2">
          <h4 className="text-xs font-medium text-foreground">
            <T>Threads with the most cache writes</T>
          </h4>
          <ul className="flex flex-col gap-1">
            {insights.topThreads.map((thread) => (
              <li
                key={thread.threadId}
                className="flex items-baseline justify-between gap-3 text-xs"
              >
                <span className="min-w-0 truncate text-foreground">{thread.title}</span>
                <span className="shrink-0 text-muted-foreground tabular-nums">
                  {providerLabel(thread.provider)} · {formatUsd(thread.cacheWriteUsd, locale)} ·{" "}
                  {formatPercent(thread.cacheWriteShare, undefined, locale)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {insights.unpricedTurns > 0 ? (
        <p className="text-xs text-muted-foreground">
          {gt`${formatCount(insights.unpricedTurns, locale)} turns without known rates are excluded.`}
        </p>
      ) : null}
    </div>
  );
}

export function UsageLoopInsights({
  merged,
  environments,
  input,
  hiddenProviders = NO_HIDDEN_PROVIDERS,
}: {
  readonly merged: MergedUsage;
  readonly environments: readonly EnvironmentUsageStatus[];
  readonly input: UsageSummaryInput;
  readonly hiddenProviders?: ReadonlySet<UsageProviderKind>;
}) {
  const gt = useGT();
  const locale = useLocale();
  const entries = environments.flatMap((environment) => {
    if (!environment.isConnected) return [];
    const url = studioInsightsUrl(
      environment.environmentId,
      readPreparedConnection(environment.environmentId)?.httpBaseUrl,
      input,
    );
    return url ? [{ environment, url }] : [];
  });
  const insightsList = useInsightsList(entries.map((entry) => entry.url));
  const withInsights = entries.flatMap((entry, index) => {
    const insights = insightsList[index] ?? null;
    return insights ? [{ ...entry, insights }] : [];
  });
  const cost = merged.categoryCost;
  const totalCost = merged.costUsd;
  if (totalCost <= 0 && withInsights.length === 0) return null;

  const share = (value: number) => (totalCost > 0 ? value / totalCost : 0);
  const cacheWriteShare = share(cost.cacheWrite);
  const cacheReadShare = share(cost.cacheRead);
  const cacheScope = hiddenProviders.size > 0 ? gt`Visible providers` : gt`Selected environments`;

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <h2 className="text-sm font-medium text-foreground">
          <T>Loop cost insights</T>
        </h2>
        <p className="text-xs text-muted-foreground">
          <T>API estimates from recorded turns and Studio logs.</T>
        </p>
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-xs font-medium text-foreground">
            <T>Cache costs</T>
          </h3>
          <span className="text-xs text-muted-foreground">{cacheScope}</span>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1 rounded-lg border border-border/60 p-3">
            <span className="text-xs text-muted-foreground">
              <T>Cache write</T>
            </span>
            <span className="flex items-baseline gap-2">
              <span
                className={cn(
                  "text-lg font-medium tabular-nums",
                  cacheWriteShare >= 0.2 && "text-warning-foreground",
                )}
              >
                {formatUsd(cost.cacheWrite, locale)}
              </span>
              <span className="text-xs text-muted-foreground tabular-nums">
                {formatPercent(cacheWriteShare, undefined, locale)}
              </span>
            </span>
            {cacheWriteShare >= 0.2 ? (
              <span className="text-xs text-muted-foreground">
                <T>Large context resent by loops often lands here.</T>
              </span>
            ) : null}
          </div>

          <div className="flex flex-col gap-1 rounded-lg border border-border/60 p-3">
            <span className="text-xs text-muted-foreground">
              <T>Cache read</T>
            </span>
            <span className="flex items-baseline gap-2">
              <span
                className={cn(
                  "text-lg font-medium tabular-nums",
                  cacheReadShare >= 0.4 && "text-warning-foreground",
                )}
              >
                {formatUsd(cost.cacheRead, locale)}
              </span>
              <span className="text-xs text-muted-foreground tabular-nums">
                {formatPercent(cacheReadShare, undefined, locale)}
              </span>
            </span>
            {cacheReadShare >= 0.4 ? (
              <span className="text-xs text-muted-foreground">
                <T>Cheap per token, but many reads add up.</T>
              </span>
            ) : null}
          </div>
        </div>
      </div>

      {withInsights.map(({ environment, insights }) => (
        <EnvironmentLoopInsights
          key={environment.environmentId}
          environment={environment}
          insights={insights}
          hiddenProviders={hiddenProviders}
        />
      ))}
    </section>
  );
}
