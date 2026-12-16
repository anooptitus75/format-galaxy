// Conversion planner. Finds the best real path in the conversion graph.
// Direct edges win. Multi-step paths use only low-loss intermediate edges.

const MAX_STEPS = 3;
const STEP_COST = 10;
// Loss penalty per edge: none, low, medium, high.
const LOSS_COST = [0, 1, 4, 12];
// Intermediate edges must not lose more than this (low).
const MAX_INTERMEDIATE_LOSS = 1;

/**
 * Find the conversion plan from one format to another.
 * @returns {{ from, to, steps: object[], totalLoss: number, direct: boolean } | null}
 */
export function planConversion(from, to, adj) {
  if (from === to) return null;
  if (!adj.has(from)) return null;

  // Dijkstra over (format) with bounded step count. State also tracks steps
  // so a cheaper-but-longer path can win only when it has acceptable loss.
  const best = new Map(); // format -> { cost, steps }
  const queue = [{ node: from, cost: 0, steps: [] }];

  while (queue.length) {
    queue.sort((a, b) => a.cost - b.cost);
    const cur = queue.shift();
    if (cur.steps.length >= MAX_STEPS) continue;
    const prev = best.get(cur.node);
    if (prev && prev.cost <= cur.cost) continue;
    best.set(cur.node, { cost: cur.cost, steps: cur.steps });

    for (const edge of adj.get(cur.node) || []) {
      // The edge is final when its target is the requested destination.
      const isFinal = edge.to === to;
      if (!isFinal && edge.loss > MAX_INTERMEDIATE_LOSS) continue;
      if (cur.steps.some((s) => s.to === edge.to)) continue; // no cycles
      const loss = Math.max(0, Math.min(3, edge.loss ?? 1));
      const cost = cur.cost + STEP_COST + LOSS_COST[loss];
      const steps = [...cur.steps, edge];
      if (isFinal) {
        const known = best.get(to);
        if (!known || known.cost > cost) {
          best.set(to, { cost, steps });
          queue.push({ node: to, cost, steps });
        }
        continue;
      }
      const nextBest = best.get(edge.to);
      if (nextBest && nextBest.cost <= cost) continue;
      queue.push({ node: edge.to, cost, steps });
    }
  }

  const found = best.get(to);
  if (!found || !found.steps.length) return null;
  const totalLoss = found.steps.reduce((a, s) => a + Math.max(0, Math.min(3, s.loss ?? 1)), 0);
  return { from, to, steps: found.steps, totalLoss, direct: found.steps.length === 1 };
}

/** All reachable destination formats from a source, with their plans. */
export function planAllFrom(from, adj) {
  const out = {};
  const nodes = new Set();
  for (const [src, list] of adj) {
    nodes.add(src);
    for (const e of list) nodes.add(e.to);
  }
  for (const to of nodes) {
    const plan = planConversion(from, to, adj);
    if (plan) out[to] = plan;
  }
  return out;
}
