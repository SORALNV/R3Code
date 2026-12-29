import type { OrchestrationV2TurnItem as Item } from "@t3tools/contracts/orchestrationV2";
import { toolAction } from "./workTools";
import type { Entry, EventData } from "./trajectory";

export type Step = Entry & { data: EventData };
export type Category = "thinking" | "reads" | "search" | "edits" | "shell" | "agents";
export type Filter = "all" | Category | "errors" | "warnings";

function categoryOf(item: Item): Category | null {
  switch (item.type) {
    case "reasoning":
      return "thinking";
    case "command_execution":
      return "shell";
    case "file_change":
      return "edits";
    case "file_search":
    case "web_search":
      return "search";
    case "subagent":
      return "agents";
    case "dynamic_tool":
      switch (toolAction(item)) {
        case "read":
          return "reads";
        case "search":
          return "search";
        case "file_change":
          return "edits";
        case "command":
          return "shell";
        default:
          return null;
      }
    default:
      return null;
  }
}

export function passes(filter: Filter, step: Step, warned: boolean) {
  if (filter === "all") return true;
  if (filter === "errors") return step.data.status === "failed";
  if (filter === "warnings") return warned;
  return categoryOf(step.row.item) === filter;
}

export type ListRow =
  | { kind: "step"; key: string; step: Step; turn: number | null }
  | { kind: "fold"; key: string; id: string; steps: Step[]; open: boolean; turn: number | null };

const FOLD_MINIMUM = 3;

/**
 * Folds runs of successful reads and searches within a turn. Warned items stay visible, and
 * `fold: false` (a search or a filter asking for them) reveals everything.
 */
export function listRows(
  steps: readonly Step[],
  {
    fold,
    opened,
    reveal,
    warned,
  }: {
    fold: boolean;
    opened: ReadonlySet<string>;
    /** A run holding this item is shown open. */
    reveal?: string | null;
    warned: (id: string) => boolean;
  },
) {
  const foldable = ({ row, data }: Step) => {
    const category = categoryOf(row.item);
    return (
      fold &&
      (category === "reads" || category === "search") &&
      data.status === "completed" &&
      !warned(row.item.id)
    );
  };
  const rows: ListRow[] = [];
  let lastTurn: number | null = null;
  const label = (turn: number) => {
    const shown = turn === lastTurn ? null : turn;
    lastTurn = turn;
    return shown;
  };
  const push = (step: Step) =>
    rows.push({ kind: "step", key: step.row.item.id, step, turn: label(step.turn) });
  for (let start = 0; start < steps.length;) {
    const first = steps[start]!;
    let end = start + 1;
    if (foldable(first))
      while (end < steps.length && steps[end]!.turn === first.turn && foldable(steps[end]!)) end++;
    const run = steps.slice(start, end);
    start = end;
    if (run.length < FOLD_MINIMUM) {
      run.forEach(push);
      continue;
    }
    const id = first.row.item.id;
    const open = opened.has(id) || run.some((step) => step.row.item.id === reveal);
    rows.push({
      kind: "fold",
      key: "fold:" + id,
      id,
      steps: run,
      open,
      turn: label(first.turn),
    });
    if (open) run.forEach(push);
  }
  return rows;
}

/** Each entry starts a phase that lasts until the next one; keyed by every item it covers. */
export function phaseByItem<Phase extends { itemId: string }>(
  items: readonly { item: { id: string } }[],
  phases: readonly Phase[],
) {
  const starts = new Map<string, Phase>(phases.map((phase) => [phase.itemId, phase]));
  const covered = new Map<string, Phase>();
  let current: Phase | undefined;
  for (const { item } of items) {
    current = starts.get(item.id) ?? current;
    if (current) covered.set(item.id, current);
  }
  return covered;
}

/** The next step after `from` (or before it, going back) that satisfies `test`, wrapping around. */
export function seek(
  steps: readonly Step[],
  from: number,
  direction: 1 | -1,
  test: (step: Step) => boolean,
) {
  const start = from < 0 ? (direction === 1 ? -1 : 0) : from;
  for (let offset = 1; offset <= steps.length; offset++) {
    const at = (((start + offset * direction) % steps.length) + steps.length) % steps.length;
    const step = steps[at]!;
    if (test(step)) return step;
  }
  return null;
}
