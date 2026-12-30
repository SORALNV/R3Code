import { expect, it } from "vite-plus/test";
import {
  linePath,
  monotonePath,
  nearestIndex,
  niceCeiling,
  quantile,
  smoothingSigma,
  smoothValues,
} from "./speedCurve";

const series = (values: readonly number[]) => values.map((y, x) => ({ x, y }));

it("keeps values when there is nothing to smooth", () => {
  expect(smoothValues(series([5, 50, 5]), 0)).toEqual([5, 50, 5]);
  expect(smoothValues(series([5, 50]), 2)).toEqual([5, 50]);
  expect(smoothingSigma(7)).toBe(0);
  expect(smoothingSigma(300)).toBe(10);
});

it("smooths a spike without leaving the range of the data", () => {
  const raw = [10, 10, 10, 90, 10, 10, 10, 10, 10];
  const smooth = smoothValues(series(raw), 1.5);
  expect(smooth[3]).toBeLessThan(90);
  expect(smooth[3]).toBeGreaterThan(10);
  // Averaging equal values can land a floating-point hair outside them.
  expect(Math.min(...smooth)).toBeGreaterThanOrEqual(10 - 1e-9);
  expect(Math.max(...smooth)).toBeLessThanOrEqual(90 + 1e-9);
});

it("weighs turns by distance, so a gap does not pull the trend to zero", () => {
  const points = [
    { x: 0, y: 40 },
    { x: 1, y: 40 },
    { x: 20, y: 40 },
    { x: 21, y: 40 },
  ];
  expect(smoothValues(points, 2).every((value) => Math.abs(value - 40) < 1e-9)).toBe(true);
});

it("draws a curve that never overshoots its points", () => {
  const points = series([0, 0, 100, 100, 20, 20, 60]);
  const path = monotonePath(points);
  expect(path.startsWith("M0 0C")).toBe(true);
  const numbers = path.match(/-?\d+(\.\d+)?/g)!.map(Number);
  const ys = numbers.filter((_, i) => i % 2 === 1);
  expect(Math.min(...ys)).toBeGreaterThanOrEqual(0);
  expect(Math.max(...ys)).toBeLessThanOrEqual(100);
});

it("draws short series as a point or a line", () => {
  expect(monotonePath([])).toBe("");
  expect(monotonePath(series([4]))).toBe("M0 4");
  expect(monotonePath(series([4, 8]))).toBe("M0 4L1 8");
  expect(linePath(series([1, 2, 3]))).toBe("M0 1L1 2L2 3");
});

it("finds the nearest position", () => {
  const positions = [0, 10, 20, 100];
  expect(nearestIndex(positions, -5)).toBe(0);
  expect(nearestIndex(positions, 4)).toBe(0);
  expect(nearestIndex(positions, 6)).toBe(1);
  expect(nearestIndex(positions, 59)).toBe(2);
  expect(nearestIndex(positions, 61)).toBe(3);
  expect(nearestIndex(positions, 500)).toBe(3);
  expect(nearestIndex([7], 3)).toBe(0);
});

it("rounds a scale up to a round number", () => {
  expect(niceCeiling(0)).toBe(1);
  expect(niceCeiling(73)).toBe(100);
  expect(niceCeiling(41)).toBe(50);
  expect(niceCeiling(21)).toBe(25);
  expect(niceCeiling(100)).toBe(100);
  expect(niceCeiling(7.2)).toBe(10);
  expect(quantile([1, 2, 3, 4, 100], 0.8)).toBe(100);
  expect(quantile([], 0.5)).toBe(0);
});
