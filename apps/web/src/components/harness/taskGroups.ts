// Each signature describes the set of consecutive tool types. The keys never
// contain prompts, paths, command lines or tool output.
export function actionSignature(sequence: readonly string[]) {
  const minima = new Uint32Array(64).fill(0xffffffff);
  const seen = new Set<string>();
  for (let i = 1; i < sequence.length; i++) {
    const pair = sequence[i - 1] + " " + sequence[i];
    if (seen.has(pair)) continue;
    seen.add(pair);
    let h = 2166136261;
    for (let k = 0; k < pair.length; k++) h = Math.imul(h ^ pair.charCodeAt(k), 16777619);
    for (let j = 0; j < minima.length; j++) {
      let x = h + Math.imul(j, 0x9e3779b1);
      x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
      x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
      minima[j] = Math.min(minima[j]!, (x ^ (x >>> 16)) >>> 0);
    }
  }
  return seen.size >= 2 ? minima : null;
}

type Vector = ReadonlyMap<string, number>;
export type Profile = { vector: Vector; signature: Uint32Array | null };
export function cosine(a: Vector, b: Vector) {
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  let score = 0;
  for (const [term, w] of small) score += w * (large.get(term) ?? 0);
  return score;
}
export function similarity(a: Profile, b: Profile) {
  const shared = cosine(a.vector, b.vector);
  if (!a.signature || !b.signature || !shared) return shared;
  let matches = 0;
  for (let i = 0; i < a.signature.length; i++) if (a.signature[i] === b.signature[i]) matches++;
  return shared * 0.85 + (matches / a.signature.length) * 0.15;
}

// Seed by minimum affinity, then refine with actual representative tasks.
// Cache pair scores for the bounded set; unrelated tasks can remain singletons.
export function groupTasks(profiles: readonly Profile[], threshold = 0.18) {
  const n = profiles.length;
  const scores = new Float32Array(n * n);
  for (let i = 0; i < n; i++) {
    scores[i * n + i] = 1;
    for (let j = 0; j < i; j++)
      scores[i * n + j] = scores[j * n + i] = similarity(profiles[i]!, profiles[j]!);
  }
  const assign = (centers: number[]) => {
    const groups = centers.map(() => [] as number[]);
    for (let i = 0; i < n; i++) {
      let best = -1;
      let value = threshold;
      for (const [j, id] of centers.entries()) {
        const score = scores[i * n + id]!;
        if (score > value) {
          best = j;
          value = score;
        }
      }
      if (best === -1) {
        centers.push(i);
        groups.push([i]);
      } else groups[best]!.push(i);
    }
    return groups.filter((g) => g.length > 0);
  };
  let groups = assign([]);
  for (let pass = 0; pass < 3; pass++) {
    const centers = groups.map((g) => {
      let best = g[0]!,
        high = -1;
      for (const i of g) {
        let sum = 0;
        for (const j of g) sum += scores[i * n + j]!;
        if (sum > high) {
          best = i;
          high = sum;
        }
      }
      return best;
    });
    groups = assign(centers);
  }
  return groups
    .filter((g) => g.length > 1)
    .toSorted((a, b) => b.length - a.length)
    .map((members) => {
      const weights = new Map<string, number>();
      for (const i of members)
        for (const [term, weight] of profiles[i]!.vector)
          weights.set(term, (weights.get(term) ?? 0) + weight);
      const label = [...weights]
        .toSorted((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([term]) => term)
        .join(", ");
      return { members, label };
    });
}
