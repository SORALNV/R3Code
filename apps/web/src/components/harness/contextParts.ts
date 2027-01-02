import { useGT } from "gt-react";
import type { ContextPoint } from "./contextModel";
import type { PARTS } from "./contextModel";

export const PART_COLOR = {
  system: "bg-muted-foreground/75",
  tools: "bg-sky-500",
  mcp: "bg-indigo-500",
  instructions: "bg-emerald-600",
  hooks: "bg-rose-500",
  carry: "bg-cyan-600",
  handoff: "bg-lime-600",
  other: "bg-muted-foreground/45",
  reasoning: "bg-chart-reasoning",
  user: "bg-blue-500",
  call: "bg-chart-call",
  reply: "bg-chart-model",
  result: "bg-chart-tool",
};

export const PART_FILL: Record<keyof typeof PART_COLOR, string> = {
  system: "var(--color-muted-foreground)",
  tools: "var(--color-sky-500)",
  mcp: "var(--color-indigo-500)",
  instructions: "var(--color-emerald-600)",
  hooks: "var(--color-rose-500)",
  carry: "var(--color-cyan-600)",
  handoff: "var(--color-lime-600)",
  other: "var(--color-muted-foreground)",
  reasoning: "var(--color-chart-reasoning)",
  user: "var(--color-blue-500)",
  call: "var(--color-chart-call)",
  reply: "var(--color-chart-model)",
  result: "var(--color-chart-tool)",
};

export const PART_OPACITY: Partial<Record<keyof typeof PART_COLOR, number>> = {
  system: 0.75,
  other: 0.45,
};

export const STUDIO_PARTS = new Set<(typeof PARTS)[number]>([
  "tools",
  "mcp",
  "instructions",
  "hooks",
]);

export function partColor(part: keyof typeof PART_COLOR, point?: ContextPoint) {
  return part === "other" && point && (!point.known || point.pending)
    ? "bg-chart-unknown dark:inset-ring dark:inset-ring-white/35"
    : PART_COLOR[part];
}

export function usePartLabels() {
  const gt = useGT();
  return {
    system: gt`System / Tools`,
    systemPrompt: gt`System prompt`,
    tools: gt`Tool schemas`,
    mcp: gt`MCP tools`,
    instructions: gt`Skills & instructions`,
    hooks: gt`Hooks`,
    carry: gt`Retained after compaction`,
    handoff: gt`Handoff text`,
    other: gt`Other overhead`,
    reasoning: gt`Thinking`,
    user: gt`Your messages`,
    call: gt`Tool calls`,
    reply: gt`Replies`,
    result: gt`Tool results`,
  };
}

export function partLabel(
  part: (typeof PARTS)[number],
  labels: ReturnType<typeof usePartLabels>,
  point?: ContextPoint,
) {
  if (part === "system" && point?.hasBreakdown) return labels.systemPrompt;
  return labels[part];
}
