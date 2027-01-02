import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  UsageDay,
  type UsageProviderKind,
  type UsageSummary,
  type UsageSummaryInput,
} from "@t3tools/contracts/usage";
import type { EnvironmentUsageStatus } from "@t3tools/client-runtime/state/usage-selection";
import type { MergedUsage } from "@t3tools/shared/usageMerge";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { render } from "../../../test/render";
import type { StudioInsights } from "../harness/studioData";
import { UsageLoopInsights } from "./UsageLoopInsights";

const state = vi.hoisted(() => ({ insights: new Map<string, StudioInsights | null>() }));

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- isolate the render from Studio network requests to assert per-environment diagnostics and scope labels.
vi.mock("../harness/studioData", async () => {
  const Atom = await import("effect/reactivity/Atom");
  const AsyncResult = await import("effect/reactivity/AsyncResult");
  return {
    studioInsightsUrl: (environmentId: string) => `https://studio.test/${environmentId}`,
    studioInsightsAtom: (url: string) =>
      Atom.make(AsyncResult.success(state.insights.get(url) ?? null)),
  };
});

const environment = (id: string, label: string): EnvironmentUsageStatus => ({
  environmentId: EnvironmentId.make(id),
  label,
  pinned: false,
  isPending: false,
  canReadDiagnostics: true,
  accessRequests: [],
  isConnected: true,
  error: null,
  summary: {} as UsageSummary,
});

const insights = (
  title: string,
  compactions: number,
  shortCost: number,
  longCost: number,
): StudioInsights => ({
  turns: 4,
  threads: 1,
  costUsd: 10,
  cacheWriteUsd: 5,
  cacheReadUsd: 2,
  unpricedTurns: 0,
  idleGaps: [
    { key: "short", turns: 2, medianCostUsd: shortCost, cacheWriteShare: 0.5 },
    { key: "long", turns: 1, medianCostUsd: longCost, cacheWriteShare: 0.2 },
  ],
  topThreads: [
    {
      threadId: title,
      title,
      provider: "claude",
      turns: 2,
      costUsd: 10,
      cacheWriteUsd: 5,
      cacheWriteShare: 0.5,
    },
  ],
  compactions: { count: compactions, durationMs: 100, reducedTokens: 10, clusters: [] },
});

const merged: MergedUsage = {
  costUsd: 100,
  uncachedInputTokens: 0,
  cachedInputTokens: 0,
  cacheCreationTokens: 0,
  outputTokens: 0,
  reasoningTokens: 0,
  totalTokens: 0,
  records: 1,
  sessions: 1,
  providers: [],
  models: [],
  daily: [],
  hourly: [],
  costQuality: {
    providerReportedShare: 0,
    modelPricedShare: 1,
    unpricedShare: 0,
    cacheSavingsUsd: 0,
    cacheSavingsStatus: "complete",
  },
  categoryCost: { input: 10, cacheRead: 20, cacheWrite: 50, output: 20, unsplit: 0 },
  speedCost: { standard: 100, fast: 0, ultrafast: 0, premium: 0 },
  duplicateSources: [],
  contributingEnvironments: [],
  contractMismatches: [],
};

const input: UsageSummaryInput = {
  sinceDay: UsageDay.make("2027-01-01"),
  untilDay: UsageDay.make("2027-01-01"),
  timeZone: "UTC",
  resolution: "day",
};

it("shows diagnostics per environment without mixing hidden-provider totals", async () => {
  state.insights.clear();
  state.insights.set("https://studio.test/env-a", insights("Alpha", 2, 1, 3));
  state.insights.set("https://studio.test/env-b", insights("Beta", 5, 4, 12));
  const hiddenProviders = new Set<UsageProviderKind>(["codex"]);
  await using screen = await render(
    <UsageLoopInsights
      merged={merged}
      environments={[environment("env-a", "Env A"), environment("env-b", "Env B")]}
      input={input}
      hiddenProviders={hiddenProviders}
    />,
  );

  await expect.element(screen.getByRole("heading", { name: "Loop cost insights" })).toBeVisible();
  await expect.element(screen.getByText("Alpha")).toBeVisible();
  await expect.element(screen.getByText("Beta")).toBeVisible();
  expect(screen.getByText("Visible providers").all()).toHaveLength(1);
  expect(screen.getByText("All providers · ignores provider filter").all()).toHaveLength(2);
  expect(screen.getByText("$50.00").all()).toHaveLength(1);
  expect(screen.getByText("$1.00").all()).toHaveLength(1);
  expect(screen.getByText("$4.00").all()).toHaveLength(1);
  expect(screen.getByText("Env A").all()).toHaveLength(1);
  expect(screen.getByText("Env B").all()).toHaveLength(1);
});
