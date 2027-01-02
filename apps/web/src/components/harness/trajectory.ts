import { commandStatus } from "./workTools";
import {
  turnItemIsWithdrawnReply,
  turnItemIsWorkspacePreparation,
} from "@t3tools/client-runtime/state/turn-item-presentation";
import {
  turnItemNeedsDetailFetch,
  turnItemOutputText,
} from "@t3tools/client-runtime/work-log/item-detail";
import type {
  OrchestrationV2ProjectedTurnItem as Row,
  OrchestrationV2TurnItem as Item,
} from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";

export type Role = "USER" | "ASSISTANT" | "THINKING" | "TOOL";

function roleOf(item: Item, thinking: boolean): Role | null {
  if (turnItemIsWorkspacePreparation(item) || turnItemIsWithdrawnReply(item)) return null;
  switch (item.type) {
    case "user_message":
      return item.inputIntent === "queued_turn" && item.status === "pending" ? null : "USER";
    case "assistant_message":
      return "ASSISTANT";
    case "proposed_plan":
    case "compaction":
      return thinking ? "ASSISTANT" : null;
    case "reasoning":
      return thinking && (item.text.trim() || item.textOmitted || item.streaming)
        ? "THINKING"
        : null;
    case "command_execution":
    case "file_change":
    case "file_search":
    case "web_search":
    case "dynamic_tool":
    case "subagent":
      return "TOOL";
    default:
      return null;
  }
}

const indexedTrajectories = new WeakMap<
  readonly Row[],
  { plain?: ReturnType<typeof buildIndex>; thinking?: ReturnType<typeof buildIndex> }
>();

function buildIndex(rows: readonly Row[], thinking: boolean) {
  const turns = new Map<string, number>();
  const entries = [];
  const deferred = [];
  let calls = 0;
  let current = 0;
  for (const row of rows) {
    const { item } = row;
    if (item.deferredWork)
      deferred.push({ id: row.sourceItemId, cursor: item.deferredWork.cursor });
    const role = roleOf(item, thinking);
    if (!role) continue;
    const key = item.runId ?? (role === "USER" || !current ? item.id : null);
    if (key !== null) {
      current = turns.get(key) ?? turns.size + 1;
      turns.set(key, current);
    }
    if (role === "TOOL") calls++;
    entries.push({ row, role, turn: current });
  }
  return { entries, turns: turns.size, calls, deferred };
}

/** `thinking` adds reported reasoning; thread stats leave it out. */
export function indexTrajectory(rows: readonly Row[], { thinking = false } = {}) {
  const cached = indexedTrajectories.get(rows) ?? {};
  indexedTrajectories.set(rows, cached);
  if (thinking) return (cached.thinking ??= buildIndex(rows, true));
  return (cached.plain ??= buildIndex(rows, false));
}

function toolData(item: Item) {
  switch (item.type) {
    case "command_execution":
      return {
        name: "command",
        payload: { input: item.input },
        result: item.output,
        exitCode: item.exitCode,
      };
    case "dynamic_tool":
      return {
        name: item.toolName ?? item.title ?? item.type,
        payload: item.input,
        result: turnItemOutputText(item),
        exitCode: commandStatus(item),
      };
    case "file_change": {
      const { fileName, operation, changes, oldStr, newStr, diffStr, additions, deletions } = item;
      return {
        name: item.type,
        payload: { fileName, operation, changes, oldStr, newStr },
        result:
          diffStr ?? (additions != null || deletions != null ? { additions, deletions } : null),
      };
    }
    case "file_search":
      return {
        name: item.type,
        payload: item.pattern == null ? null : { pattern: item.pattern },
        result: item.results,
      };
    case "web_search":
      return {
        name: item.type,
        payload: item.patterns ? { patterns: item.patterns } : null,
        result: item.results,
      };
    case "subagent":
      return {
        name: item.type,
        payload: item.promptOmitted ? null : { prompt: item.prompt },
        result: item.result ?? item.progress,
      };
    default:
      return null;
  }
}

export function stringify(value: unknown, pretty = false): string {
  if (value == null) return "";
  if (typeof value !== "string") return JSON.stringify(value, null, pretty ? 2 : undefined);
  if (pretty && /^\s*[[{]/.test(value)) {
    try {
      return JSON.stringify(JSON.parse(value), null, 2);
    } catch {
      return value;
    }
  }
  return value;
}

function describe(item: Item) {
  const tool = toolData(item);
  const text =
    item.type === "assistant_message" || item.type === "user_message" || item.type === "reasoning"
      ? item.text
      : item.type === "proposed_plan"
        ? item.markdown
        : item.type === "compaction"
          ? (item.summary ?? item.title ?? item.type)
          : "";
  const start = item.startedAt;
  const end = item.completedAt;
  const duration =
    start && end ? DateTime.toEpochMillis(end) - DateTime.toEpochMillis(start) : null;
  const failed =
    item.status === "failed" ||
    (tool?.exitCode != null && tool.exitCode !== 0) ||
    (item.type === "command_execution" && item.outputIndicatesFailure) ||
    (item.type === "dynamic_tool" &&
      typeof item.output === "object" &&
      item.output !== null &&
      "isError" in item.output &&
      item.output.isError === true);
  return {
    id: item.id,
    runId: item.runId,
    type: item.type,
    streaming: (item.type === "assistant_message" || item.type === "reasoning") && item.streaming,
    status: failed ? "failed" : item.status,
    startedAt: start && DateTime.formatIso(start),
    completedAt: end && DateTime.formatIso(end),
    updatedAt: DateTime.formatIso(item.updatedAt),
    durationMs: duration !== null && duration >= 0 ? duration : null,
    text,
    name: tool?.name ?? "",
    payload: stringify(tool?.payload),
    result: stringify(tool?.result),
    exitCode: tool?.exitCode,
  };
}

/**
 * Whether expanding a row must fetch its full item. A file change only carries its patch in the
 * on-demand detail, so it is fetched when the row is opened rather than for every edit.
 */
export function itemNeedsDetailFetch(item: Item) {
  if (turnItemNeedsDetailFetch(item)) return true;
  return (
    item.type === "file_change" &&
    !item.diffStr?.trim() &&
    (item.oldStr === undefined || item.newStr === undefined)
  );
}

// Immutable projected items retain identity across updates to neighboring rows.
const descriptions = new WeakMap<Item, ReturnType<typeof describe>>();
export function describeItem(item: Item) {
  const cached = descriptions.get(item);
  if (cached) return cached;
  const data = describe(item);
  descriptions.set(item, data);
  return data;
}

export type Entry = ReturnType<typeof indexTrajectory>["entries"][number];
export type EventData = ReturnType<typeof describe>;

export function matches(role: Role, event: EventData, query: string) {
  return (
    !query ||
    [role, event.name, event.text, event.payload, event.result].some((value) =>
      value.toLowerCase().includes(query),
    )
  );
}

// oxlint-disable-next-line t3code/no-em-dash-copy -- Numeric placeholder for an unavailable counter, distinct from a reported zero.
export const missingValue = "—";
