export interface CurvePoint {
  readonly x: number;
  readonly y: number;
}

const round = (value: number) => Math.round(value * 100) / 100;

/**
 * Gaussian-weighted average of each point with its neighbours, by distance along `x`. Turns that
 * have no speed are not points, so they never pull the trend toward zero. A `sigma` of 0 keeps
 * the values as they are.
 */
export function smoothValues(points: readonly CurvePoint[], sigma: number) {
  if (sigma <= 0 || points.length < 3) return points.map((point) => point.y);
  const reach = sigma * 3;
  return points.map((point, index) => {
    let sum = point.y;
    let weight = 1;
    const add = (other: CurvePoint) => {
      const distance = (other.x - point.x) / sigma;
      const factor = Math.exp(-0.5 * distance * distance);
      sum += other.y * factor;
      weight += factor;
    };
    for (let i = index - 1; i >= 0 && point.x - points[i]!.x <= reach; i--) add(points[i]!);
    for (let i = index + 1; i < points.length && points[i]!.x - point.x <= reach; i++) {
      add(points[i]!);
    }
    return sum / weight;
  });
}

/** How much to smooth: none for a short history, widening as the history grows. */
export const smoothingSigma = (count: number) => (count < 8 ? 0 : Math.max(1, count / 30));

/**
 * A cubic Bézier path through the points that never overshoots them (Fritsch–Carlson), so a trend
 * of speeds cannot dip below zero between two turns. `x` must increase.
 */
export function monotonePath(points: readonly CurvePoint[]) {
  const n = points.length;
  if (!n) return "";
  const at = (point: CurvePoint) => round(point.x) + " " + round(point.y);
  if (n === 1) return "M" + at(points[0]!);
  if (n === 2) return "M" + at(points[0]!) + "L" + at(points[1]!);

  const dx: number[] = [];
  const slope: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const width = points[i + 1]!.x - points[i]!.x;
    dx.push(width);
    slope.push(width ? (points[i + 1]!.y - points[i]!.y) / width : 0);
  }
  const tangent = points.map((_, i) =>
    i === 0 ? slope[0]! : i === n - 1 ? slope[n - 2]! : (slope[i - 1]! + slope[i]!) / 2,
  );
  for (let i = 0; i < n - 1; i++) {
    if (slope[i] === 0) {
      tangent[i] = 0;
      tangent[i + 1] = 0;
      continue;
    }
    const a = tangent[i]! / slope[i]!;
    const b = tangent[i + 1]! / slope[i]!;
    // A negative ratio means the curve would turn against the data; flatten it.
    if (a < 0) tangent[i] = 0;
    if (b < 0) tangent[i + 1] = 0;
    const size = a * a + b * b;
    if (size > 9) {
      const scale = 3 / Math.sqrt(size);
      tangent[i] = scale * a * slope[i]!;
      tangent[i + 1] = scale * b * slope[i]!;
    }
  }

  let path = "M" + at(points[0]!);
  for (let i = 0; i < n - 1; i++) {
    const from = points[i]!;
    const to = points[i + 1]!;
    const third = dx[i]! / 3;
    path +=
      "C" +
      at({ x: from.x + third, y: from.y + tangent[i]! * third }) +
      " " +
      at({ x: to.x - third, y: to.y - tangent[i + 1]! * third }) +
      " " +
      at(to);
  }
  return path;
}

/** A straight line through the points, for the unsmoothed speeds behind the trend. */
export const linePath = (points: readonly CurvePoint[]) =>
  points.map((point, i) => (i ? "L" : "M") + round(point.x) + " " + round(point.y)).join("");

/** Index of the position nearest `target`; `positions` must increase. */
export function nearestIndex(positions: readonly number[], target: number) {
  let low = 0;
  let high = positions.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (positions[middle]! < target) low = middle + 1;
    else high = middle;
  }
  if (low > 0 && target - positions[low - 1]! <= positions[low]! - target) return low - 1;
  return low;
}

/** The smallest 1, 2, 2.5, 5 or 10 times a power of ten that is at least `value`. */
export function niceCeiling(value: number) {
  if (!(value > 0)) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  const unit = value / power;
  return power * ([1, 1.5, 2, 2.5, 3, 4, 5, 10].find((step) => unit <= step + 1e-9) ?? 10);
}

/** The value `fraction` of the way up the sorted values. */
export function quantile(values: readonly number[], fraction: number) {
  if (!values.length) return 0;
  const sorted = values.toSorted((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(fraction * sorted.length))]!;
}
