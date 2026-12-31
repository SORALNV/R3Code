import type { UsageLimitSourceSnapshot } from "@t3tools/contracts/providerUsageLimits";
import type { ServerProvider } from "@t3tools/contracts/server";

/** The 5-hour/session windows this feature watches. */
const SESSION_MINUTES = 5 * 60;
/** A stale reading cannot justify stopping a running turn. */
export const MAX_USAGE_READING_AGE_MS = 30 * 60 * 1000;

export interface PausedProvider {
  readonly instanceId: string;
  readonly label: string;
  readonly resetAtMs: number;
  readonly remainingPercent: number;
  readonly thresholdPercent: number;
  readonly checkedAtMs: number;
}

interface LowWindow {
  readonly resetAtMs: number;
  readonly remainingPercent: number;
}

function sessionWindow(window: {
  readonly kind: string;
  readonly usedPercent: number;
  readonly resetsAt?: string | undefined;
  readonly windowDurationMins?: number | undefined;
}): boolean {
  if (window.kind !== "session") return false;
  // Provider snapshots carry the duration. HTTP quota windows omit it; they are 5-hour by kind.
  if (window.windowDurationMins !== undefined && window.windowDurationMins !== SESSION_MINUTES) {
    return false;
  }
  return Number.isFinite(window.usedPercent);
}

function lowWindow(
  window: {
    readonly kind: string;
    readonly usedPercent: number;
    readonly resetsAt?: string | undefined;
    readonly windowDurationMins?: number | undefined;
  },
  thresholdPercent: number,
  nowMs: number,
): LowWindow | null {
  if (!sessionWindow(window)) return null;
  const remainingPercent = Math.max(0, Math.min(100, 100 - window.usedPercent));
  if (remainingPercent > thresholdPercent) return null;
  const resetAtMs = Date.parse(window.resetsAt ?? "");
  if (!Number.isFinite(resetAtMs) || resetAtMs <= nowMs) return null;
  return { resetAtMs, remainingPercent };
}

function providerForQuotaSource(source: UsageLimitSourceSnapshot): string | null {
  const id = `${source.id} ${source.label}`.toLowerCase();
  if (id.includes("fireworks") || id.includes("nexus")) return "dsh_nexus";
  if (id.includes("mistral") || id.includes("vibe")) return "acpRegistry_mistral_vibe";
  return null;
}

/**
 * Provider instances whose 5-hour/session window is at or below the remaining threshold.
 * A provider is paused until the latest low window resets.
 */
export function pausedProviders(input: {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly sources: ReadonlyArray<UsageLimitSourceSnapshot>;
  readonly thresholdPercent: number;
  readonly nowMs: number;
  readonly ignoreBefore?: ReadonlyMap<string, number> | undefined;
}): Map<string, PausedProvider> {
  const thresholdPercent = Math.max(0, Math.min(100, input.thresholdPercent));
  if (thresholdPercent <= 0) return new Map();
  const paused = new Map<string, PausedProvider>();
  const consider = (candidate: {
    readonly instanceId: string;
    readonly label: string;
    readonly checkedAtMs: number;
    readonly windows: ReadonlyArray<{
      readonly kind: string;
      readonly usedPercent: number;
      readonly resetsAt?: string | undefined;
      readonly windowDurationMins?: number | undefined;
    }>;
  }) => {
    if (!Number.isFinite(candidate.checkedAtMs)) return;
    if (input.nowMs - candidate.checkedAtMs > MAX_USAGE_READING_AGE_MS) return;
    const ignoreBefore = input.ignoreBefore?.get(candidate.instanceId);
    if (ignoreBefore !== undefined && candidate.checkedAtMs <= ignoreBefore) return;
    for (const window of candidate.windows) {
      const low = lowWindow(window, thresholdPercent, input.nowMs);
      if (!low) continue;
      const existing = paused.get(candidate.instanceId);
      if (
        existing &&
        existing.resetAtMs >= low.resetAtMs &&
        existing.remainingPercent <= low.remainingPercent
      ) {
        continue;
      }
      paused.set(candidate.instanceId, {
        instanceId: candidate.instanceId,
        label: candidate.label,
        resetAtMs: Math.max(existing?.resetAtMs ?? 0, low.resetAtMs),
        remainingPercent: Math.min(
          existing?.remainingPercent ?? Number.POSITIVE_INFINITY,
          low.remainingPercent,
        ),
        thresholdPercent,
        checkedAtMs: Math.max(existing?.checkedAtMs ?? 0, candidate.checkedAtMs),
      });
    }
  };

  for (const provider of input.providers) {
    if (!provider.enabled) continue;
    const limits = provider.usageLimits;
    if (!limits || limits.unavailable || limits.needsUsageAccess) continue;
    consider({
      instanceId: String(provider.instanceId),
      label: provider.displayName ?? String(provider.instanceId),
      checkedAtMs: Date.parse(limits.checkedAt),
      windows: limits.windows,
    });
  }

  for (const source of input.sources) {
    if (source.kind !== "http" || !source.quotaAccounts?.length) continue;
    const checkedAtMs = Date.parse(source.checkedAt);
    for (const account of source.quotaAccounts) {
      const instanceId = account.providerInstanceId
        ? String(account.providerInstanceId)
        : providerForQuotaSource(source);
      if (!instanceId) continue;
      consider({
        instanceId,
        label: source.label,
        checkedAtMs,
        windows: account.windows,
      });
    }
  }

  return paused;
}
