// Conversion graph registry. Adapters register capability edges here.

const adapters = [];
const edges = [];
const seen = new Set();

export function registerAdapter(adapter) {
  adapters.push(adapter);
}

export function addEdge(edge) {
  const key = `${edge.from}->${edge.to}`;
  if (seen.has(key)) return;
  if (edge.from === edge.to) return;
  seen.add(key);
  edges.push({
    engine: 'unknown',
    adapter: 'unknown',
    loss: 1,
    limitations: [],
    ...edge,
  });
}

export const reg = { addEdge };

export function getAdapters() {
  return adapters;
}

export function getEdges() {
  return edges;
}

export function buildAdjacency() {
  const adj = new Map();
  for (const e of edges) {
    if (!adj.has(e.from)) adj.set(e.from, []);
    adj.get(e.from).push(e);
  }
  return adj;
}

export function resetRegistry() {
  adapters.length = 0;
  edges.length = 0;
  seen.clear();
}
