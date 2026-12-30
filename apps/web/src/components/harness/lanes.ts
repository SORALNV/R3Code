import type { Role } from "./trajectory";
import type { Step } from "./trajectoryRows";

export const STEP_WIDTH = 14;
const MIN_WIDTH = 10;
/** The most columns drawn at once; beyond it, neighbours share one. */
const MAX_COLUMNS = 400;

/** Where each step starts on the track, as a fraction of its width, plus the end. */
export function stepEdges(steps: readonly Step[], duration: boolean) {
  const count = steps.length;
  const edges = new Float64Array(count + 1);
  if (!duration) {
    for (let i = 1; i <= count; i++) edges[i] = i / count;
    return edges;
  }
  const weights = steps.map(({ data }) => Math.max(1, data.durationMs ?? 1));
  // Short steps keep a clickable width; the rest share what is left by duration.
  const least = MIN_WIDTH / Math.max(STEP_WIDTH * count, 800);
  let total = weights.reduce((sum, weight) => sum + weight, 0);
  let free = 1;
  const narrow = new Set<number>();
  for (let found = true; found;) {
    found = false;
    for (let i = 0; i < count; i++) {
      if (narrow.has(i) || (weights[i]! / total) * free >= least) continue;
      narrow.add(i);
      total -= weights[i]!;
      free -= least;
      found = true;
    }
  }
  for (let i = 0; i < count; i++) {
    edges[i + 1] = edges[i]! + (narrow.has(i) ? least : (weights[i]! / total) * free);
  }
  return edges;
}

/** The step drawn at `at`, a fraction of the track. */
function stepAt(edges: Float64Array, at: number) {
  let low = 0;
  let high = edges.length - 2;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (edges[middle]! <= at) low = middle;
    else high = middle - 1;
  }
  return Math.max(0, low);
}

export type LaneRange = { from: number; to: number; stride: number };

/**
 * Steps to draw for the visible part of the track, with some to spare on both sides. It moves
 * in whole pages, so most scrolling leaves it unchanged.
 */
export function laneRange(edges: Float64Array, left: number, right: number): LaneRange {
  const count = edges.length - 1;
  const first = stepAt(edges, left);
  const last = stepAt(edges, right);
  let page = 16;
  while (page < last - first + 1) page *= 2;
  let stride = 1;
  while ((last - first + 1) / stride > MAX_COLUMNS) stride *= 2;
  return {
    from: Math.max(0, (Math.floor(first / page) - 0.5) * page),
    to: Math.min(count, (Math.ceil((last + 1) / page) + 0.5) * page),
    stride,
  };
}

const laneOf = (role: Role) => (role === "USER" ? 0 : role === "TOOL" ? 2 : 1);

/** One entry per column. Squeezed together, a lane shows its most telling step. */
export function laneColumns(
  steps: readonly Step[],
  { from, to, stride }: LaneRange,
  cursor: string | null,
  warned: (id: string) => boolean,
) {
  const columns: { start: number; end: number; steps: Step[] }[] = [];
  const rank = ({ data }: Step) =>
    data.id === cursor ? 3 : data.status === "failed" ? 2 : warned(data.id) ? 1 : 0;
  for (let start = from; start < Math.min(to, steps.length); start += stride) {
    const end = Math.min(start + stride, steps.length);
    const lanes: (Step | undefined)[] = [];
    for (let i = start; i < end; i++) {
      const step = steps[i]!;
      const lane = laneOf(step.role);
      const shown = lanes[lane];
      if (!shown || rank(step) > rank(shown)) lanes[lane] = step;
    }
    columns.push({ start, end, steps: lanes.filter((step) => step !== undefined) });
  }
  return columns;
}
