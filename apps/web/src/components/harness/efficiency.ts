import type { ContextCall } from "./contextModel";
import { describeItem, stringify } from "./trajectory";
import { shellText, toolAction } from "./workTools";
import type { OrchestrationV2TurnItem as Item } from "@t3tools/contracts/orchestrationV2";

const outputs = new WeakMap<Item, string>();
function resultText(item: Item) {
  if (item.type !== "dynamic_tool") return describeItem(item).result;
  const cached = outputs.get(item);
  if (cached !== undefined) return cached;
  const text = item.outputExpired ? "" : stringify(item.output);
  outputs.set(item, text);
  return text;
}

function target(item: Item) {
  const command = shellText(item);
  if (command) return /^(?:cat|head|tail|sed -n) [^;&|<>\n]+$/.test(command) ? command : null;
  if (toolAction(item) !== "read" || item.type !== "dynamic_tool") return null;
  return stringify(item.input) || null;
}

export function readStats(items: readonly Item[]) {
  const seen = new Map<string, string>();
  const repeated = new Map<string, string>();
  let total = 0;
  for (const item of items) {
    if (item.status !== "completed") continue;
    // Treat edits, unclassified commands and delegated work as possible changes to any path.
    const name = target(item);
    if (!name) {
      if (["file_change", "command"].includes(toolAction(item)) || item.type === "subagent")
        seen.clear();
      continue;
    }
    const output = resultText(item);
    if (!output || describeItem(item).status === "failed") continue;
    total++;
    if (seen.get(name) === output) repeated.set(item.id, name);
    seen.set(name, output);
  }
  return { total, repeated };
}

export function efficiency(calls: readonly ContextCall[]) {
  const { repeated } = readStats(calls.map((c) => c.item));
  const ranking = new Map<string, { id: string; count: number; tokens: number }>();
  const seen = new Set<string>();
  let failed = 0,
    large = 0,
    duplicates = 0,
    reread = 0;
  for (const call of calls) {
    const data = describeItem(call.item);
    if (data.status === "failed") failed += call.result;
    if (call.result >= 8000) large += call.result;
    const output = resultText(call.item);
    if (output && call.result >= 128) {
      if (seen.has(output)) duplicates += call.result;
      seen.add(output);
    }
    const key = repeated.get(call.itemId);
    if (!key) continue;
    const entry = ranking.get(key) ?? { id: call.itemId, count: 0, tokens: 0 };
    entry.count++;
    entry.tokens += call.result;
    reread += call.result;
    ranking.set(key, entry);
  }
  const reads = [...ranking].toSorted((a, b) => b[1].tokens - a[1].tokens).slice(0, 10);
  return { failed, large, duplicates, reread, reads };
}
