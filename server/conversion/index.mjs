// Format Galaxy – Universal any-to-any conversion engine (public API).
// Adapters register capability edges. The planner finds real conversion paths.
import fs from 'node:fs';
import images from './adapters/images.mjs';
import pdf from './adapters/pdf.mjs';
import documents from './adapters/documents.mjs';
import spreadsheets from './adapters/spreadsheets.mjs';
import presentations from './adapters/presentations.mjs';
import audio from './adapters/audio.mjs';
import video from './adapters/video.mjs';
import subtitles from './adapters/subtitles.mjs';
import archives from './adapters/archives.mjs';
import data from './adapters/data.mjs';
import { registerExternal } from './adapters/external.mjs';
import { addEdge, getEdges, buildAdjacency } from './registry/index.mjs';
import { FORMATS, normalizeFormat, isKnownFormat, outExt } from './registry/formats.mjs';
import { planConversion, planAllFrom } from './planner/index.mjs';
import { runPlan, normalizeQuality, QUALITY_PROFILES } from './pipeline/index.mjs';
import { validateOutput } from './validation/index.mjs';

const BASE_ADAPTERS = [images, pdf, documents, spreadsheets, presentations, audio, video, subtitles, archives, data];
for (const adapter of BASE_ADAPTERS) {
  adapter.register({ addEdge });
}
const externalInfo = await registerExternal({ addEdge });
const adj = buildAdjacency();

let capsCache = null;
let graphInfoCache = null;

function buildCaps() {
  const caps = {};
  for (const from of Object.keys(FORMATS)) {
    if (!adj.has(from)) continue;
    const plans = planAllFrom(from, adj);
    const targets = {};
    for (const [to, plan] of Object.entries(plans)) {
      targets[to] = plan.direct ? plan.steps[0].engine : 'pipeline';
    }
    if (Object.keys(targets).length) caps[from] = targets;
  }
  return caps;
}

/** Map of source format → { destination: engine label }. Computed from the graph. */
export function getCapabilities() {
  if (!capsCache) capsCache = buildCaps();
  return capsCache;
}

export function getGraphInfo() {
  if (graphInfoCache) return graphInfoCache;
  const caps = getCapabilities();
  const pairCount = Object.values(caps).reduce((a, c) => a + Object.keys(c).length, 0);
  const edges = getEdges();
  const nodes = new Set();
  for (const e of edges) {
    nodes.add(e.from);
    nodes.add(e.to);
  }
  graphInfoCache = {
    pairCount,
    directEdges: edges.length,
    adapters: [...new Set(edges.map((e) => e.adapter))],
    external: externalInfo,
    formats: [...nodes].sort(),
  };
  return graphInfoCache;
}

export function getPlan(from, to) {
  const f = normalizeFormat(from);
  const t = normalizeFormat(to);
  const plan = planConversion(f, t, adj);
  if (!plan) return null;
  return {
    from: f,
    to: t,
    direct: plan.direct,
    totalLoss: plan.totalLoss,
    steps: plan.steps.map((s) => ({
      from: s.from,
      to: s.to,
      engine: s.engine,
      adapter: s.adapter,
      lossy: (s.loss ?? 1) > 0,
      loss: s.loss ?? 1,
      limitations: s.limitations || [],
    })),
  };
}

export function getCapabilitiesMeta() {
  const meta = {};
  const caps = getCapabilities();
  for (const [from, targets] of Object.entries(caps)) {
    meta[from] = {};
    for (const to of Object.keys(targets)) meta[from][to] = getPlan(from, to);
  }
  return meta;
}

export function getSupportedTargets(from) {
  return Object.keys(getCapabilities()[normalizeFormat(from)] || {});
}

export function supportsConversion(from, to) {
  if (!isKnownFormat(from) || !isKnownFormat(to)) return false;
  const f = normalizeFormat(from);
  const t = normalizeFormat(to);
  return !!getCapabilities()[f]?.[t];
}

export async function convertFile({
  from,
  to,
  inputPath,
  dir,
  base,
  quality = 'balanced',
  options = {},
  signal,
  onProgress = () => {},
}) {
  const f = normalizeFormat(from);
  const t = normalizeFormat(to);
  if (!FORMATS[f]) throw new Error(`Format "${String(from).toUpperCase()}" is not supported as a source.`);
  if (!FORMATS[t]) throw new Error(`Format "${String(to).toUpperCase()}" is not supported as a destination.`);
  if (f === t) throw new Error('Source and destination formats are the same.');
  if (!inputPath || !fs.existsSync(inputPath)) throw new Error('Input file is missing.');
  const plan = planConversion(f, t, adj);
  if (!plan) throw new Error(`Conversion ${f.toUpperCase()} → ${t.toUpperCase()} is not supported on this system.`);
  const result = await runPlan({
    plan,
    inputPath,
    outputDir: dir,
    base,
    quality: normalizeQuality(quality),
    options: options || {},
    signal,
    onProgress: (p) => onProgress(Math.min(100, Math.max(0, p))),
    handlerFor: (edge) => edge.handler,
  });
  return {
    ...result,
    plan: getPlan(f, t),
  };
}

export { QUALITY_PROFILES, normalizeQuality, outExt, validateOutput, planConversion };
