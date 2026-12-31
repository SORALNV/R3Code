import { assert, describe, it } from "@effect/vitest";
import type { UsageLimitSourceSnapshot } from "@t3tools/contracts/providerUsageLimits";
import type { ServerProvider } from "@t3tools/contracts/server";
import { pausedProviders } from "./usageLimitPause.ts";

const nowMs = Date.parse("2026-12-31T06:00:00.000Z");
const checkedAt = "2026-12-31T05:59:00.000Z";
const futureReset = "2026-12-31T08:00:00.000Z";

function provider(
  instanceId: string,
  windows: ReadonlyArray<{
    id: string;
    kind: "session" | "weekly" | "monthly" | "other";
    label: string;
    usedPercent: number;
    resetsAt?: string;
    windowDurationMins?: number;
  }>,
): ServerProvider {
  return {
    instanceId,
    driver: "codex",
    displayName: instanceId,
    enabled: true,
    usageLimits: { checkedAt, windows },
  } as unknown as ServerProvider;
}

function source(
  id: string,
  label: string,
  account: {
    id: string;
    label: string;
    providerInstanceId?: string;
    windows: ReadonlyArray<{
      id: string;
      kind: "session" | "weekly" | "monthly" | "other";
      label: string;
      usedPercent: number;
      resetsAt?: string;
    }>;
  },
): UsageLimitSourceSnapshot {
  return {
    id,
    kind: "http",
    label,
    checkedAt,
    accounts: [],
    quotaAccounts: [account],
  } as unknown as UsageLimitSourceSnapshot;
}

describe("pausedProviders", () => {
  it("pauses a 5-hour window at or below the remaining threshold", () => {
    const paused = pausedProviders({
      providers: [
        provider("codex", [
          {
            id: "primary",
            kind: "session",
            label: "Session",
            usedPercent: 90,
            resetsAt: futureReset,
            windowDurationMins: 300,
          },
        ]),
      ],
      sources: [],
      thresholdPercent: 10,
      nowMs,
    });
    assert.equal(paused.get("codex")?.remainingPercent, 10);
    assert.equal(paused.get("codex")?.resetAtMs, Date.parse(futureReset));
  });

  it("ignores weekly limits, high thresholds, stale readings and expired resets", () => {
    assert.equal(
      pausedProviders({
        providers: [
          provider("weekly", [
            {
              id: "secondary",
              kind: "weekly",
              label: "Weekly",
              usedPercent: 99,
              resetsAt: futureReset,
              windowDurationMins: 7 * 24 * 60,
            },
          ]),
        ],
        sources: [],
        thresholdPercent: 10,
        nowMs,
      }).size,
      0,
    );
    assert.equal(
      pausedProviders({
        providers: [
          provider("ok", [
            {
              id: "primary",
              kind: "session",
              label: "Session",
              usedPercent: 80,
              resetsAt: futureReset,
              windowDurationMins: 300,
            },
          ]),
        ],
        sources: [],
        thresholdPercent: 10,
        nowMs,
      }).size,
      0,
    );
    assert.equal(
      pausedProviders({
        providers: [
          provider("expired", [
            {
              id: "primary",
              kind: "session",
              label: "Session",
              usedPercent: 95,
              resetsAt: "2026-12-31T05:00:00.000Z",
              windowDurationMins: 300,
            },
          ]),
        ],
        sources: [],
        thresholdPercent: 10,
        nowMs,
      }).size,
      0,
    );
    assert.equal(
      pausedProviders({
        providers: [
          {
            ...provider("stale", [
              {
                id: "primary",
                kind: "session",
                label: "Session",
                usedPercent: 95,
                resetsAt: futureReset,
                windowDurationMins: 300,
              },
            ]),
            usageLimits: {
              checkedAt: "2026-12-31T05:00:00.000Z",
              windows: [
                {
                  id: "primary",
                  kind: "session",
                  label: "Session",
                  usedPercent: 95,
                  resetsAt: futureReset,
                  windowDurationMins: 300,
                },
              ],
            },
          },
        ],
        sources: [],
        thresholdPercent: 10,
        nowMs,
      }).size,
      0,
    );
  });

  it("maps HTTP quota sources to provider instances and honors ignoreBefore", () => {
    const nexus = source("r3code-fireworks-nexus", "Fireworks Nexus", {
      id: "fireworks-nexus",
      label: "Pro",
      providerInstanceId: "dsh_nexus",
      windows: [
        {
          id: "nexus-session",
          kind: "session",
          label: "5-hour",
          usedPercent: 95,
          resetsAt: futureReset,
        },
      ],
    });
    const paused = pausedProviders({
      providers: [],
      sources: [nexus],
      thresholdPercent: 10,
      nowMs,
    });
    assert.equal(paused.get("dsh_nexus")?.label, "Fireworks Nexus");

    const ignored = pausedProviders({
      providers: [],
      sources: [nexus],
      thresholdPercent: 10,
      nowMs,
      ignoreBefore: new Map([["dsh_nexus", Date.parse(checkedAt)]]),
    });
    assert.equal(ignored.size, 0);
  });

  it("falls back to known R3Code source ids when a quota account has no instance", () => {
    const paused = pausedProviders({
      providers: [],
      sources: [
        source("r3code-mistral-vibe", "Mistral Vibe", {
          id: "mistral-vibe",
          label: "EDU",
          windows: [
            {
              id: "vibe-session",
              kind: "session",
              label: "5-hour",
              usedPercent: 95,
              resetsAt: futureReset,
            },
          ],
        }),
      ],
      thresholdPercent: 10,
      nowMs,
    });
    assert.equal(paused.get("acpRegistry_mistral_vibe")?.remainingPercent, 5);
  });
});
