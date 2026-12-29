import type {
  OrchestrationV2ProjectedTurnItem as Row,
  OrchestrationV2ProviderTurn as Turn,
} from "@t3tools/contracts/orchestrationV2";
import { shellText, toolAction } from "./workTools";
import { describeItem } from "./trajectory";
import { estimateTokens } from "./metrics";

export type CheckKind = "test" | "build" | "lint" | "types" | "browser" | "check";
type Phase = "explore" | "hypothesis" | "plan" | "act" | "verify" | "retry" | "answer" | "thinking";
type Signal =
  | "repeat"
  | "cycle"
  | "exploring"
  | "unchecked"
  | "burst"
  | "duplicate"
  | "large"
  | "slow"
  | "growth"
  | "cache"
  | "compactions";
type Finding = { itemId: string; kind: Signal };
type Check = {
  itemId: string;
  kind: CheckKind;
  command: string;
  status: "passed" | "failed" | "running" | "unknown";
  duration: number | null;
  order: number;
  start: number | undefined;
};
type Item = Row["item"];
type Sample = { itemId: string; phase: Phase; duration: number | null };

// Only a direct invocation can provide evidence for an exit status. A pipeline,
// compound shell script, dry run or the text of a check in an echo is not proof.
export function checkKind(command: string): CheckKind | null {
  const cmd = command
    .trim()
    .replace(/^cd [^;&|\n]+&&\s*/, "")
    .replace(/^(?:[A-Za-z_]\w*=\S+\s+)+/, "");
  if (/[;&|\n`]|\$\(|--(?:dry-run|help|version)\b/.test(cmd)) return null;
  const invocation = cmd.replace(
    /^(?:pnpm|yarn|npm|bun|npx)(?:\s+(?:exec|run|--silent|-s|--filter\s+\S+|--dir\s+\S+))*\s+/,
    "",
  );
  if (/^(?:playwright test|cypress run|test:(?:e2e|browser)|e2e)\b/.test(invocation))
    return "browser";
  if (/^(?:tsc|tsgo|typecheck|type-check|check:types|mypy|pyright)(?:\s|$)/.test(invocation))
    return "types";
  if (/^(?:lint|eslint|oxlint|cargo clippy|ruff check)(?:\s|$)/.test(invocation)) return "lint";
  if (
    /^(?:cargo build|go build|swift build|vite build|vp build|next build|make build|xcodebuild build|build)(?:\s|$)/.test(
      invocation,
    )
  )
    return "build";
  if (/^(?:cargo check|vp check|check:changed|make check)(?:\s|$)/.test(invocation)) return "check";
  if (
    /^(?:pytest|python3? -m (?:pytest|unittest)|go test|cargo test|swift test|vp test|vitest|jest|node --test|make test|xcodebuild test)(?:\s|$)/.test(
      invocation,
    ) ||
    (invocation !== cmd && /^test(?:\s|$|:)/.test(invocation))
  )
    return "test";
  return null;
}

const snapshots = new WeakMap<Item, ReturnType<typeof inspect>>();
function inspect(item: Item) {
  const data = describeItem(item);
  const command = shellText(item);
  const action = toolAction(item);
  const read =
    action === "read" ||
    action === "search" ||
    item.type === "file_search" ||
    (/^(?:ls|rg|grep|cat|head|tail|find|pwd|wc|git (?:diff|show|status|log))(?:\s|$)/.test(
      command,
    ) &&
      !/[;&|>\n]/.test(command));
  const verify = command ? checkKind(command) : null;
  const edit = action === "file_change" && data.status === "completed";
  const size = data.result.length;
  // Keep only bounded previews as keys. Confirm equal payloads before reporting a duplicate.
  const fingerprint =
    size >= 1024 ? [size, data.result.slice(0, 96), data.result.slice(-96)].join("/") : "";
  return {
    data,
    command,
    read,
    verify,
    edit,
    fingerprint,
    large: size >= 8000 && estimateTokens(data.result) >= 8000,
  };
}
function cached(item: Item) {
  let value = snapshots.get(item);
  if (!value) {
    value = inspect(item);
    snapshots.set(item, value);
  }
  return value;
}

function reasoningPhase(text: string): Phase {
  const hint = text.slice(0, 500);
  if (/手戻り|やり直|失敗|retry|revert|failed/i.test(hint)) return "retry";
  if (/仮説|かもしれ|原因|hypothes|suspect|might be/i.test(hint)) return "hypothesis";
  if (/方針|計画|手順|\bplan\b|next step/i.test(hint)) return "plan";
  return "thinking";
}

export const slowThreshold = 120_000;

export function analyzeWork(
  rows: readonly Row[],
  turns: readonly Turn[],
  completed: ReadonlySet<string>,
  now: number,
) {
  const warnings: Finding[] = [];
  const phases: Sample[] = [];
  const checks: Check[] = [];
  const byTurn = new Map<string, string>();
  const outputs = new Map<string, string>();
  const warned = new Set<string>();
  const compactions: number[] = [];
  const edits = new Map<string, { id: string; order: number; end: number | undefined }>();
  const latestCheck = new Map<string, Check>();
  let lastEdit: { id: string; order: number; end: number | undefined } | undefined;
  let retries = 0,
    retryMs = 0,
    timedRetries = 0,
    retryTokens = 0,
    failures = 0,
    tools = 0;
  const files = new Set<string>();
  let previousRun: string | undefined;
  let exploring = 0,
    cycles = 0,
    shellFails = 0,
    recovery = false,
    changed = false;
  const failedCommands = new Map<string, number>();
  const recent: boolean[] = [];
  let burst = false;
  for (const [order, { item }] of rows.entries()) {
    const itemId = item.id;
    const run = item.runId ?? "";
    const warn = (kind: Signal, key: string = itemId) => {
      const id = kind + "/" + key;
      if (!warned.has(id)) {
        warnings.push({ kind, itemId });
        warned.add(id);
      }
    };
    if (
      item.providerTurnId &&
      !byTurn.has(item.providerTurnId) &&
      [
        "assistant_message",
        "command_execution",
        "dynamic_tool",
        "file_change",
        "web_search",
        "file_search",
        "subagent",
        "user_message",
      ].includes(item.type)
    )
      byTurn.set(item.providerTurnId, itemId);
    if (item.type === "compaction" && item.status === "completed") {
      const time = item.completedAt?.epochMilliseconds;
      if (time !== undefined) {
        compactions.push(time);
        const first = compactions.at(-3);
        if (first !== undefined && time >= first && time - first < 600_000)
          warn("compactions", run);
      }
      outputs.clear();
    }
    if (previousRun !== run || item.deferredWork) {
      previousRun = run;
      exploring = cycles = shellFails = 0;
      recovery = changed = burst = false;
      failedCommands.clear();
      recent.length = 0;
    }
    if (
      item.type === "reasoning" ||
      item.type === "assistant_message" ||
      item.type === "proposed_plan"
    ) {
      const phase =
        item.type === "reasoning"
          ? reasoningPhase(item.text)
          : item.type === "proposed_plan"
            ? "plan"
            : item.phase === "final_answer"
              ? "answer"
              : "thinking";
      phases.push({ itemId, phase, duration: describeItem(item).durationMs });
      continue;
    }
    if (
      ![
        "command_execution",
        "file_change",
        "file_search",
        "web_search",
        "subagent",
        "dynamic_tool",
      ].includes(item.type)
    )
      continue;
    const { data, command, read, edit, verify, fingerprint } = cached(item);
    const failed = data.status === "failed";
    const done = failed || data.status === "completed";
    const start = item.startedAt?.epochMilliseconds;
    const phase = verify ? "verify" : read ? "explore" : recovery && edit ? "retry" : "act";
    phases.push({ itemId, phase, duration: data.durationMs });
    tools++;
    if (
      (data.durationMs ?? 0) >= slowThreshold ||
      (item.status === "running" && start !== undefined && now - start >= slowThreshold)
    )
      warn("slow");
    if (verify) {
      const check: Check = {
        kind: verify,
        command,
        itemId,
        order,
        start,
        duration: data.durationMs,
        status: failed
          ? "failed"
          : data.status === "running"
            ? "running"
            : data.status === "completed" && data.exitCode === 0
              ? "passed"
              : "unknown",
      };
      checks.push(check);
      if (done) latestCheck.set(run, check);
      if (failed && changed && ++cycles === 3) warn("cycle");
      if (check.status === "passed") cycles = 0;
      changed = false;
    }
    if (!done) continue;
    if (edit) {
      lastEdit = { id: itemId, order, end: item.completedAt?.epochMilliseconds };
      edits.set(run, lastEdit);
      if (item.type === "file_change") {
        if (item.changes?.length) for (const change of item.changes) files.add(change.path);
        else files.add(item.fileName);
      }
      failedCommands.clear();
      changed = true;
      recovery = false;
    }
    if (failed) {
      failures++;
      recovery = true;
    }
    if (read && !failed) {
      if (++exploring === 10) warn("exploring");
    } else exploring = 0;
    shellFails = command && failed ? shellFails + 1 : 0;
    if (command) {
      const count = failedCommands.get(command) ?? 0;
      if (count > 0) {
        retries++;
        retryTokens += estimateTokens(command) + estimateTokens(data.result);
        if (data.durationMs !== null) {
          retryMs += data.durationMs;
          timedRetries++;
        }
      }
      if (failed) failedCommands.set(command, count + 1);
      else failedCommands.delete(command);
      if (shellFails === 3 || (failed && count === 2 && shellFails < 3)) warn("repeat");
    }
    recent.push(failed);
    if (recent.length > 6) recent.shift();
    const dense = recent.filter(Boolean).length >= 4;
    if (dense && !burst && shellFails < 3) warn("burst");
    burst = dense;
    if (cached(item).large) warn("large");
    if (fingerprint) {
      if (outputs.get(fingerprint) === data.result) warn("duplicate", fingerprint);
      else outputs.set(fingerprint, data.result);
    }
  }
  for (const [run, edit] of edits) {
    if (completed.has(run) && !afterEdit(latestCheck.get(run), edit))
      warnings.push({ itemId: edit.id, kind: "unchecked" });
  }
  const previous = new Map<string, NonNullable<Turn["tokenUsage"]>>();
  for (const turn of turns) {
    const usage = turn.tokenUsage;
    if (!usage) continue;
    const prior = previous.get(turn.providerThreadId);
    previous.set(turn.providerThreadId, usage);
    const itemId = byTurn.get(turn.id);
    if (!prior || !itemId) continue;
    if (usage.usedTokens - prior.usedTokens >= Math.max(16000, (usage.maxTokens ?? 0) * 0.2))
      warnings.push({ itemId, kind: "growth" });
    const rate = (u: typeof usage) =>
      u.inputTokens &&
      u.inputTokens >= 4096 &&
      u.cachedInputTokens !== undefined &&
      u.cachedInputTokens <= u.inputTokens
        ? u.cachedInputTokens / u.inputTokens
        : null;
    const a = rate(prior),
      b = rate(usage);
    if (a !== null && b !== null && a - b >= 0.4) warnings.push({ itemId, kind: "cache" });
  }
  return {
    warnings,
    phases,
    checks: checks.map((check) => ({ ...check, current: !lastEdit || afterEdit(check, lastEdit) })),
    lastEdit,
    retries,
    retryMs: timedRetries ? retryMs : null,
    retryTokens,
    failures,
    tools,
    files: files.size,
  };
}

function afterEdit(check: Check | undefined, edit: { order: number; end: number | undefined }) {
  return (
    !!check &&
    check.order > edit.order &&
    (check.start === undefined || edit.end === undefined || check.start >= edit.end)
  );
}
