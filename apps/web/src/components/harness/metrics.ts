import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import type { OrchestrationV2ProviderTurn as ProviderTurn } from "@t3tools/contracts/orchestrationV2";

export function estimateTokens(text: string) {
  let quarters = 0;
  for (const char of text) quarters += char.charCodeAt(0) < 128 ? 1 : 4;
  return Math.ceil(quarters / 4);
}

export function tokenDetails(
  context: ContextWindowSnapshot | null,
  turn: ProviderTurn | undefined,
) {
  const usage = turn?.turnTokenUsage;
  const hasContextDetails =
    context != null &&
    (context.lastInputTokens != null ||
      context.lastCachedInputTokens != null ||
      context.lastOutputTokens != null ||
      context.lastReasoningOutputTokens != null ||
      context.inputTokens != null ||
      context.cachedInputTokens != null ||
      context.outputTokens != null ||
      context.reasoningOutputTokens != null);
  // A compaction or provider switch can invalidate an earlier turn's counters.
  // Providers that only report thread-level context (no per-turn tokenUsage) still
  // have their completed turn's counters in turnTokenUsage.
  const fallback =
    usage &&
    usage.usageStatus !== "unavailable" &&
    !usage.localCommand &&
    (!context || !hasContextDetails || context.updatedAt === turn?.tokenUsage?.updatedAt)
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
