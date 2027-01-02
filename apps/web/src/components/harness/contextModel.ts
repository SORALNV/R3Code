import { turnItemNeedsDetailFetch } from "@t3tools/client-runtime/work-log/item-detail";
import type {
  OrchestrationV2ExecutionNode as Node,
  OrchestrationV2ProjectedTurnItem as Row,
  OrchestrationV2ProviderTurn as ProviderTurn,
  OrchestrationV2TurnItem as Item,
} from "@t3tools/contracts/orchestrationV2";
import { estimateTokens } from "./metrics";
import type { ContextBreakdowns, TurnRecords } from "./studioData";
import { describeItem } from "./trajectory";

/** Bottom-to-top order of a context bar. */
export const PARTS = [
  "system",
  "tools",
  "mcp",
  "instructions",
  "hooks",
  "carry",
  "handoff",
  "other",
  "reasoning",
  "user",
  "call",
  "reply",
  "result",
] as const;
export type Parts = Record<(typeof PARTS)[number], number>;

const IMAGE_TOKENS = 1600;
const MIN_SYSTEM = 2000;

/** Tokens of any tool value; images cost a flat amount rather than their base64 length. */
function valueTokens(value: unknown): number {
  if (value === null || value === undefined) return 0;
  if (typeof value === "string") {
    return value.length > 2000 && /^[A-Za-z0-9+/=]+$/.test(value.slice(0, 2000))
      ? IMAGE_TOKENS
      : estimateTokens(value);
  }
  if (typeof value !== "object") return 1;
  if (Array.isArray(value)) return value.reduce<number>((sum, part) => sum + valueTokens(part), 0);
  const record = value as Record<string, unknown>;
  if (record.type === "image" || record.type === "input_image") return IMAGE_TOKENS;
  return Object.entries(record).reduce(
    (sum, [key, part]) => sum + estimateTokens(key) + valueTokens(part),
    0,
  );
}

type Content = { handoff: number; user: number; reply: number; call: number; result: number };
const contents = new WeakMap<Item, Content>();

/** What an item adds to the context. Reasoning is not here: most harnesses hide its size. */
function content(item: Item): Content {
  let value = contents.get(item);
  if (value) return value;
  value = { handoff: 0, user: 0, reply: 0, call: 0, result: 0 };
  switch (item.type) {
    case "user_message":
      value.user = estimateTokens(item.text) + (item.attachments?.length ?? 0) * IMAGE_TOKENS;
      break;
    case "assistant_message":
      value.reply = estimateTokens(item.text);
      break;
    case "command_execution":
      value.call = valueTokens(item.input);
      value.result = valueTokens(item.output);
      break;
    case "dynamic_tool":
      value.call = valueTokens(item.input);
      value.result = valueTokens(item.output);
      break;
    case "file_change":
      value.call =
        valueTokens(item.oldStr) + valueTokens(item.newStr) || valueTokens(item.diffStr ?? null);
      break;
    case "handoff":
      value.handoff = valueTokens(item.summary);
      break;
    case "file_search":
      value.call = valueTokens(item.pattern);
      value.result = valueTokens(item.results);
      break;
    case "web_search":
      value.call = valueTokens(item.patterns);
      value.result = valueTokens(item.results);
      break;
    case "subagent":
      value.call = valueTokens(item.prompt);
      value.result = valueTokens(item.result);
      break;
    case "proposed_plan":
      value.reply = estimateTokens(item.markdown);
      break;
    case "todo_list":
      value.call =
        item.steps.reduce(
          (sum, step) => sum + estimateTokens(step.text) + estimateTokens(step.status),
          0,
        ) + valueTokens(item.explanation);
      break;
    case "user_input_request":
      value.call = valueTokens(item.questions) + valueTokens(item.questionAnswer);
      break;
  }
  contents.set(item, value);
  return value;
}

/**
 * Whether the context breakdown fetches the item's full text. File patches are fetched only when
 * their Trajectory row is opened instead of for every edit in the thread.
 */
export function needsDetail(item: Item) {
  if (item.status === "running" || item.status === "pending") return false;
  if (item.type === "dynamic_tool" && item.outputExpired) return false;
  switch (item.type) {
    case "command_execution":
    case "dynamic_tool":
    case "subagent":
      return turnItemNeedsDetailFetch(item);
    case "file_change":
      // The wire projection keeps only the file metadata; the patch is fetched on demand when
      // its Trajectory row is opened instead of for every edit in the thread.
      return false;
    case "assistant_message":
    case "user_message":
      return item.textOmitted === true;
    default:
      return false;
  }
}

type Source = Pick<Row, "item" | "sourceThreadId" | "sourceItemId">;

type Call = {
  itemId: string;
  name: string;
  item: Item;
  turn: number | null;
  call: number;
  result: number;
};

type Window = {
  id: number;
  /** False once some of its items are not loaded. */
  known: boolean;
  /** True for windows that started after a compaction. */
  compacted: boolean;
  missingDetails: number;
  expired: number;
  afterSize: number | null;
  summary: number;
  sums: Content;
  /** Reasoning the harness reported for the turns in the window. */
  reasoning: number;
  calls: Call[];
};

const emptyWindow = (id: number, known: boolean, compacted = false): Window => ({
  id,
  known,
  compacted,
  missingDetails: 0,
  expired: 0,
  afterSize: null,
  summary: 0,
  sums: { handoff: 0, user: 0, reply: 0, call: 0, result: 0 },
  reasoning: 0,
  calls: [],
});

/**
 * The context after each provider turn and before each compaction. Sizes are measured by the
 * harness; what fills them is estimated from the text of every item since the last compaction.
 */
export function contextTimeline({
  turns,
  turnNumbers,
  rows,
  nodes,
  windowed,
  resolve,
  archivedOutputs,
  breakdowns,
}: {
  turns: readonly ProviderTurn[];
  /** User turn number by provider turn id. */
  turnNumbers: ReadonlyMap<string, number>;
  rows: readonly Row[];
  nodes: readonly Node[] | null;
  windowed: boolean;
  /** The full item behind a trimmed one, or undefined while it loads. */
  resolve: (item: Item) => Item | undefined;
  archivedOutputs?: ReadonlyMap<string, number> | undefined;
  breakdowns?: ContextBreakdowns | null | undefined;
}) {
  const turnOfRun = new Map<string, string>();
  const loadedNodes = new Set<string>();
  for (const { item } of rows) {
    if (item.nodeId) loadedNodes.add(item.nodeId);
    if (item.runId && item.providerTurnId && !turnOfRun.has(item.runId)) {
      turnOfRun.set(item.runId, item.providerTurnId);
    }
  }
  // A prompt is stored before its provider turn exists.
  const items = new Map<string, Source[]>();
  for (const row of rows) {
    const turnId = row.item.providerTurnId ?? turnOfRun.get(row.item.runId ?? "");
    if (!turnId) continue;
    const list = items.get(turnId);
    if (list) list.push(row);
    else items.set(turnId, [row]);
  }
  const missing = new Set<string>();
  for (const node of nodes ?? []) {
    if (
      node.providerTurnId &&
      node.status !== "rolled_back" &&
      (node.kind === "tool_call" || node.kind === "assistant_message") &&
      !loadedNodes.has(node.id)
    ) {
      missing.add(node.providerTurnId);
    }
  }

  const windows = new Map<string, Window>();
  let nextWindowId = 0;
  const unresolved: Source[] = [];
  const raw = [];
  const maxTokens = new Map<string, number>();
  const ordered = turns.toSorted(
    (a, b) => (a.startedAt?.epochMilliseconds ?? 0) - (b.startedAt?.epochMilliseconds ?? 0),
  );
  for (const turn of ordered) {
    const thread = turn.providerThreadId;
    const complete = nodes ? !missing.has(turn.id) : !windowed;
    let window = windows.get(thread) ?? emptyWindow(nextWindowId++, true);
    if (!complete) window.known = false;
    const number = turnNumbers.get(turn.id) ?? null;
    const usage = turn.tokenUsage;
    const max = usage?.maxTokens ?? maxTokens.get(thread) ?? null;
    if (max !== null) maxTokens.set(thread, max);
    const snapshot = () => ({
      turn: number,
      thread,
      max,
      threshold: usage?.autoCompactThreshold ?? null,
      windowId: window.id,
      compactedWindow: window.compacted,
      known: window.known,
      pending: window.missingDetails > 0 || window.expired > 0,
      expired: window.expired,
      missingDetails: window.missingDetails,
      afterSize: window.afterSize,
      summary: window.summary,
      sums: { ...window.sums },
      reasoning: window.reasoning,
      calls: window.calls,
      count: window.calls.length,
    });
    let promptId: string | null = null;
    let compacted = false;
    // The turn's model output, and the part of it written after its last compaction.
    let written = 0;
    let kept = 0;
    for (const row of items.get(turn.id) ?? []) {
      const { item } = row;
      if (item.type === "compaction") {
        if (item.status !== "completed") continue;
        if (item.beforeTokenCount !== undefined) {
          raw.push({
            ...snapshot(),
            key: item.id,
            kind: "compaction" as const,
            used: item.beforeTokenCount,
            after: item.afterTokenCount ?? null,
            compacted: true,
            usage: null,
            turnUsage: null,
            itemId: item.id as string | null,
          });
        }
        window = emptyWindow(nextWindowId++, complete, true);
        window.afterSize = item.afterTokenCount ?? null;
        window.summary = valueTokens(item.summary);
        compacted = true;
        kept = 0;
        continue;
      }
      if (item.type === "user_message") promptId ??= item.id;
      let full = item;
      if (needsDetail(item)) {
        const detail = resolve(item);
        if (detail && detail.type === item.type) full = detail;
        else {
          window.missingDetails++;
          unresolved.push(row);
        }
      }
      if (full.type === "dynamic_tool" && full.outputExpired) window.expired++;
      const added = content(full);
      window.sums.handoff += added.handoff;
      window.sums.user += added.user;
      window.sums.reply += added.reply;
      window.sums.call += added.call;
      const archived = archivedOutputs?.get(item.id);
      const result =
        archived &&
        (full.type === "command_execution" || full.type === "dynamic_tool") &&
        (full.output == null || needsDetail(full))
          ? Math.max(added.result, archived)
          : added.result;
      window.sums.result += result;
      written += added.reply + added.call;
      kept += added.reply + added.call;
      if (added.call || result) {
        window.calls.push({
          itemId: item.id,
          name: describeItem(full).name || full.type,
          item: full,
          turn: number,
          call: added.call,
          result,
        });
      }
    }
    const reasoning = turn.turnTokenUsage?.reasoningTokens ?? 0;
    window.reasoning += written ? (reasoning * kept) / written : reasoning;
    windows.set(thread, window);
    if (!usage) continue;
    raw.push({
      ...snapshot(),
      key: turn.id,
      kind: "turn" as const,
      used: usage.usedTokens,
      after: null,
      compacted,
      usage,
      turnUsage: turn.turnTokenUsage ?? null,
      itemId: promptId,
    });
  }

  // The system prompt and tool definitions are what stays when the loaded text is taken away.
  // The smallest such rest in the thread measures them: larger ones also carry handed-over
  // history or summaries. A tiny rest is an estimate that happens to match, not a system prompt.
  const baselines = new Map<string, number>();
  for (const point of raw) {
    if (
      !point.known ||
      point.pending ||
      point.compactedWindow ||
      point.afterSize !== null ||
      point.summary
    )
      continue;
    const { user, reply, call, result } = point.sums;
    const rest = point.used - user - reply - call - result - point.sums.handoff;
    if (rest >= MIN_SYSTEM)
      baselines.set(point.thread, Math.min(baselines.get(point.thread) ?? Infinity, rest));
  }

  // When a compaction reports neither afterTokenCount nor a summary (e.g. Codex),
  // the smallest residual above system + reasoning in that window estimates retained carry.
  const carryBaselines = new Map<number, number>();
  for (const point of raw) {
    if (
      !point.compactedWindow ||
      !point.known ||
      point.pending ||
      point.afterSize !== null ||
      point.summary
    ) {
      continue;
    }
    const system = baselines.get(point.thread) ?? 0;
    if (!system) continue;
    const { user, reply, call, result, handoff } = point.sums;
    const rest = point.used - user - reply - call - result - handoff;
    const excess = Math.max(0, rest - system - point.reasoning);
    carryBaselines.set(
      point.windowId,
      Math.min(carryBaselines.get(point.windowId) ?? Infinity, excess),
    );
  }

  // Windows share one append-only call array. Capture disjoint ranges rather
  // than copying the entire context for each chart column.
  const previous = new Map<Call[], (typeof raw)[number]>();
  const points = raw.map((entry) => {
    const prior = previous.get(entry.calls);
    previous.set(entry.calls, entry);
    const contributors = entry.calls.slice(prior?.count ?? 0, entry.count);
    const additions = { ...entry.sums };
    if (prior)
      for (const key of Object.keys(additions) as (keyof Content)[])
        additions[key] -= prior.sums[key];
    const thoughtAdded = entry.reasoning - (prior?.reasoning ?? 0);

    const {
      sums,
      reasoning,
      known,
      pending,
      windowId,
      compactedWindow,
      calls: _calls,
      count: _count,
      ...point
    } = entry;
    const breakdown = entry.kind === "turn" ? breakdowns?.[entry.key] : undefined;
    let parts: Parts | null = null;
    let trimmed = false;
    let hasBreakdown = false;
    const system = baselines.get(point.thread) ?? 0;
    const text = sums.handoff + sums.user + sums.reply + sums.call + sums.result;
    // Missing history affects the residual, not the text we can already count.
    // Never infer a system prompt from an incomplete window.
    if (
      (known && !pending) ||
      text > 0 ||
      point.summary ||
      point.afterSize ||
      reasoning ||
      system ||
      breakdown
    ) {
      if (text > point.used) {
        // The harness dropped or shortened some of it, usually old tool results.
        trimmed = true;
        const scale = point.used / text;
        parts = {
          system: 0,
          tools: 0,
          mcp: 0,
          instructions: 0,
          hooks: 0,
          carry: 0,
          handoff: sums.handoff * scale,
          other: 0,
          reasoning: 0,
          user: sums.user * scale,
          call: sums.call * scale,
          reply: sums.reply * scale,
          result: sums.result * scale,
        };
      } else {
        const rest = point.used - text;
        // Reuse only a baseline observed in a complete window of this provider thread.
        // If afterSize >= system, it includes the system prompt; otherwise (e.g. Claude
        // compactMetadata.postTokens) it measures only summary + preserved messages.
        const fixed = Math.min(rest, system);
        const rawCarry =
          point.afterSize !== null
            ? point.afterSize >= system
              ? point.afterSize - fixed
              : point.afterSize
            : point.summary || (compactedWindow ? (carryBaselines.get(windowId) ?? 0) : 0);
        const clientCarry = Math.min(rest - fixed, rawCarry);
        if (breakdown) {
          hasBreakdown = true;
          const studioCarry = breakdown.compaction + breakdown.retained;
          const carry = studioCarry > 0 ? studioCarry : clientCarry;
          const wanted =
            breakdown.system +
            breakdown.tools +
            breakdown.mcp +
            breakdown.instructions +
            breakdown.hooks +
            carry;
          if (wanted <= rest) {
            const thought = Math.min(rest - wanted, reasoning);
            parts = {
              ...sums,
              system: breakdown.system,
              tools: breakdown.tools,
              mcp: breakdown.mcp,
              instructions: breakdown.instructions,
              hooks: breakdown.hooks,
              carry,
              reasoning: thought,
              other: rest - wanted - thought,
            };
          } else {
            const scale = rest / wanted;
            parts = {
              ...sums,
              system: breakdown.system * scale,
              tools: breakdown.tools * scale,
              mcp: breakdown.mcp * scale,
              instructions: breakdown.instructions * scale,
              hooks: breakdown.hooks * scale,
              carry: carry * scale,
              reasoning: 0,
              other: 0,
            };
          }
        } else {
          const thought = Math.min(rest - fixed - clientCarry, reasoning);
          parts = {
            ...sums,
            system: fixed,
            tools: 0,
            mcp: 0,
            instructions: 0,
            hooks: 0,
            carry: clientCarry,
            reasoning: thought,
            other: rest - fixed - clientCarry - thought,
          };
        }
      }
    }
    return {
      ...point,
      known,
      pending,
      parts,
      trimmed,
      hasBreakdown,
      contributors,
      additions,
      thoughtAdded,
    };
  });
  const latest = raw.findLast((point) => point.kind === "turn");
  return {
    points,
    /** Tool calls still in the latest turn's context. */
    calls: latest ? latest.calls.slice(0, latest.count) : [],
    /** Items whose full text is still needed, newest first. */
    unresolved: unresolved.toReversed(),
  };
}

export type ContextPoint = ReturnType<typeof contextTimeline>["points"][number];
export type ContextCall = ReturnType<typeof contextTimeline>["calls"][number];

export type TurnInputPoint = {
  readonly key: string;
  readonly turn: number | null;
  readonly itemId: string | null;
  readonly total: number;
  readonly cached: number | null;
  readonly written: number;
  readonly uncached: number;
};

/**
 * Input tokens and cache hits per provider turn. Runs over every turn rather than only turns with
 * a context-window snapshot, and prefers Studio's harness-log totals when T3 missed calls (such as
 * Codex compactions or ACP cached input).
 */
export function turnInputSeries({
  turns,
  turnNumbers,
  rows,
  records,
}: {
  turns: readonly ProviderTurn[];
  turnNumbers: ReadonlyMap<string, number>;
  rows: readonly Row[];
  records?: TurnRecords | null | undefined;
}): TurnInputPoint[] {
  const turnOfRun = new Map<string, string>();
  for (const { item } of rows) {
    if (item.runId && item.providerTurnId && !turnOfRun.has(item.runId)) {
      turnOfRun.set(item.runId, item.providerTurnId);
    }
  }
  const promptByTurn = new Map<string, string>();
  for (const { item } of rows) {
    if (item.type !== "user_message") continue;
    const turnId = item.providerTurnId ?? turnOfRun.get(item.runId ?? "");
    if (turnId && !promptByTurn.has(turnId)) promptByTurn.set(turnId, item.id);
  }
  const ordered = turns.toSorted(
    (a, b) => (a.startedAt?.epochMilliseconds ?? 0) - (b.startedAt?.epochMilliseconds ?? 0),
  );
  const series: TurnInputPoint[] = [];
  for (const turn of ordered) {
    if (turn.turnTokenUsage?.localCommand) continue;
    const reported =
      turn.turnTokenUsage && turn.turnTokenUsage.usageStatus !== "unavailable"
        ? turn.turnTokenUsage
        : null;
    const record = turn.completedAt ? records?.[turn.id] : undefined;
    const takeRecord = !!record && record.input > (reported?.inputTokens ?? 0);
    const total = takeRecord ? record.input : reported?.inputTokens;
    if (total === undefined || total <= 0) continue;
    const rawCached = takeRecord ? record.cached : reported?.cachedInputTokens;
    const cached = rawCached === undefined ? null : Math.min(total, Math.max(0, rawCached));
    const written = Math.min(
      Math.max(0, total - (cached ?? 0)),
      Math.max(0, reported?.cacheCreationTokens ?? 0),
    );
    const uncached = Math.max(0, total - (cached ?? 0) - written);
    series.push({
      key: turn.id,
      turn: turnNumbers.get(turn.id) ?? null,
      itemId: promptByTurn.get(turn.id) ?? null,
      total,
      cached,
      written,
      uncached,
    });
  }
  return series;
}
