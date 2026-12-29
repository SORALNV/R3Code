import type { OrchestrationV2ProjectedTurnItem as Row } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import { expect, it } from "vite-plus/test";
import { indexTrajectory, describeItem } from "./trajectory";
import { listRows, passes, phaseByItem, seek } from "./trajectoryRows";

const row = (id: string, item: object) =>
  ({
    item: { id, runId: "run", status: "completed", updatedAt: DateTime.makeUnsafe(0), ...item },
  }) as unknown as Row;
const tool = (id: string, toolName: string, status = "completed") =>
  row(id, { type: "dynamic_tool", toolName, input: {}, status, startedAt: null });

const rows = [
  row("think", { type: "reasoning", text: "Plan", streaming: false, startedAt: null }),
  tool("a", "Read"),
  tool("b", "Grep"),
  tool("c", "read_file"),
  tool("d", "Read", "failed"),
];
const steps = () =>
  indexTrajectory(rows, { thinking: true }).entries.map((entry) => ({
    ...entry,
    data: { ...describeItem(entry.row.item) },
  }));

it("includes thinking only when asked", () => {
  expect(indexTrajectory(rows).entries.map(({ row }) => row.item.id)).toEqual(["a", "b", "c", "d"]);
  expect(steps().map(({ role }) => role)).toEqual(["THINKING", "TOOL", "TOOL", "TOOL", "TOOL"]);
});

it("folds three successful reads and searches, leaving failures and warnings visible", () => {
  const keys = (opened: string[], warned?: string) =>
    listRows(steps(), {
      fold: true,
      opened: new Set(opened),
      warned: (id) => id === warned,
    }).map(({ key }) => key);
  expect(keys([])).toEqual(["think", "fold:a", "d"]);
  expect(keys(["a"])).toEqual(["think", "fold:a", "a", "b", "c", "d"]);
  expect(keys([], "c")).toEqual(["think", "a", "b", "c", "d"]);
  expect(
    listRows(steps(), { fold: true, opened: new Set(), reveal: "b", warned: () => false }),
  ).toHaveLength(6);
});

it("filters, carries phases forward and seeks with wrapping", () => {
  const all = steps();
  const ids = (filter: "reads" | "search" | "errors") =>
    all.filter((step) => passes(filter, step, false)).map(({ row }) => row.item.id);
  expect(ids("reads")).toEqual(["a", "c", "d"]);
  expect(ids("search")).toEqual(["b"]);
  expect(ids("errors")).toEqual(["d"]);
  expect([...phaseByItem(rows, [{ itemId: "c" }]).keys()]).toEqual(["c", "d"]);
  expect(seek(all, 4, 1, () => true)?.row.item.id).toBe("think");
  expect(seek(all, -1, -1, () => true)?.row.item.id).toBe("d");
});
