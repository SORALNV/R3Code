import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import type { OrchestrationV2ProviderTurn as ProviderTurn } from "@t3tools/contracts/orchestrationV2";
import { describeItem, type Entry, type EventData } from "./trajectory";

const estimates = new WeakMap<EventData, number>();

export function estimateTokens(text: string) {
  let quarters = 0;
  for (const char of text) quarters += char.charCodeAt(0) < 128 ? 1 : 4;
  return Math.ceil(quarters / 4);
}

export function breakdown(entries: readonly Entry[], input: number | null) {
  let conversation = 0;
  let tools = 0;
  for (const { row, role } of entries) {
    const data = describeItem(row.item);
    let tokens = estimates.get(data);
    if (tokens === undefined) {
      tokens =
        role === "TOOL"
          ? estimateTokens(data.payload) + estimateTokens(data.result)
          : estimateTokens(data.text);
      estimates.set(data, tokens);
    }
    if (role === "TOOL") tools += tokens;
    else conversation += tokens;
  }
  return {
    conversation,
    tools,
    baseline: input === null ? null : Math.max(0, input - conversation - tools),
  };
}

export function tokenDetails(
  context: ContextWindowSnapshot | null,
  turn: ProviderTurn | undefined,
) {
  const usage = turn?.turnTokenUsage;
  // A compaction or provider switch can invalidate an earlier turn's counters.
  const fallback =
    usage &&
    usage.usageStatus !== "unavailable" &&
    !usage.localCommand &&
    (!context || context.updatedAt === turn?.tokenUsage?.updatedAt)
      ? usage
      : null;
  const measuredInput = context?.lastInputTokens ?? context?.inputTokens ?? null;
  const input = measuredInput ?? fallback?.inputTokens ?? null;
  const cached =
    context?.lastInputTokens != null
      ? (context.lastCachedInputTokens ?? null)
      : (context?.cachedInputTokens ??
        (measuredInput == null ? fallback?.cachedInputTokens : null) ??
        null);
  return {
    input,
    measuredInput,
    cached,
    hitRate:
      cached !== null && input !== null && input > 0 && cached <= input
        ? (cached / input) * 100
        : null,
    output: context?.lastOutputTokens ?? context?.outputTokens ?? fallback?.outputTokens ?? null,
    reasoning:
      context?.lastReasoningOutputTokens ??
      context?.reasoningOutputTokens ??
      fallback?.reasoningTokens ??
      null,
  };
}

export function generationClock() {
  let id: string | undefined;
  let message: string | undefined;
  let previousLength = 0;
  let lastGrowth: number | undefined;
  let activeMs = 0;
  let messageMs = 0;
  let observed = false;
  let initialized = false;
  return (sample: {
    turnId: string;
    running: boolean;
    messageId: string | undefined;
    length: number;
    output: number | undefined;
    lastOutput?: number | undefined;
    now: number;
  }) => {
    const { turnId, running, messageId, length, output, now } = sample;
    if (id !== turnId) {
      id = turnId;
      activeMs = 0;
      messageMs = 0;
      previousLength = 0;
      message = undefined;
      lastGrowth = undefined;
      observed = running && (initialized || length === 0);
      initialized = true;
    }
    if (!observed) return null;
    if (message !== messageId || length < previousLength) {
      message = messageId;
      previousLength = 0;
      lastGrowth = undefined;
      messageMs = 0;
    }
    if (length > previousLength) {
      // A long gap between chunks is idle time even if no tool row arrived.
      if (lastGrowth !== undefined && now - lastGrowth <= 1500) {
        activeMs += now - lastGrowth;
        messageMs += now - lastGrowth;
      }
      lastGrowth = now;
      previousLength = length;
    }
    const tokens = output ?? sample.lastOutput;
    const elapsed = output === undefined ? messageMs : activeMs;
    return !running && tokens !== undefined && tokens > 0 && elapsed > 0
      ? (tokens * 1000) / elapsed
      : null;
  };
}
