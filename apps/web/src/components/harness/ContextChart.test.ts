import { expect, it } from "vite-plus/test";
import { buildContextChart, type ContextChartPoint } from "./ContextChart";

const point = (
  key: string,
  used: number,
  max: number | null,
  segments: ContextChartPoint["segments"],
): ContextChartPoint => ({
  key,
  label: key,
  used,
  max,
  compacted: false,
  source: { instanceId: "codex", model: "test" },
  segments,
  title: key,
  description: key,
});

const segment = (key: string, value: number) => ({
  key,
  name: key,
  value,
  color: "bg-blue-500",
  fill: "var(--color-blue-500)",
});

it("uses a unified 1M scale and keeps each model's limit line", () => {
  const chart = buildContextChart([
    point("1", 100_000, 200_000, [segment("user", 100_000)]),
    point("2", 180_000, 258_400, [segment("user", 180_000)]),
  ])!;
  expect(chart.scaleMax).toBe(1_000_000);
  expect(chart.up(0)).toBe(100);
  expect(chart.up(1_000_000)).toBe(4);
  expect(chart.limits).toEqual([200_000, 258_400]);
  expect(chart.limitPath).toContain("V");
  expect(chart.limitPath).not.toBe("");
});

it("stacks each category in order and keeps a path for every non-empty band", () => {
  const chart = buildContextChart([
    point("1", 100, 1_000_000, [segment("system", 40), segment("user", 60)]),
    point("2", 160, 1_000_000, [segment("system", 40), segment("user", 120)]),
  ])!;
  expect(chart.keys).toEqual(["system", "user"]);
  expect(chart.areas.map((area) => area.hasValue)).toEqual([true, true]);
  expect(chart.areas[1]!.upper[0]).toBeLessThan(chart.areas[0]!.upper[0]!);
  expect(chart.areas[0]!.path.endsWith("Z")).toBe(true);
  expect(chart.areas[1]!.path.endsWith("Z")).toBe(true);
});

it("extends the scale only when data exceeds 1M", () => {
  const chart = buildContextChart([
    point("1", 1_200_000, 1_000_000, [segment("user", 1_200_000)]),
  ])!;
  expect(chart.scaleMax).toBe(1_200_000);
  expect(chart.limits).toEqual([1_000_000]);
});
