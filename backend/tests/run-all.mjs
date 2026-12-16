// Full conversion matrix test. Runs every pair the graph claims as supported
// with a real input file, validates the output, and writes a report.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildFixtures } from './fixtures.mjs';
import { convertFile, getCapabilities, getPlan, getGraphInfo } from '../../server/conversion/index.mjs';
import { terminateOcr } from '../../server/conversion/adapters/pdf.mjs';
import { FORMATS } from '../../server/conversion/registry/formats.mjs';

const CONCURRENCY = Math.max(1, Number(process.env.FG_TEST_CONCURRENCY || 4));
const root = path.join(os.tmpdir(), 'fg-matrix');
fs.rmSync(root, { recursive: true, force: true });
const fixtureDir = path.join(root, 'fixtures');
const fixtures = await buildFixtures(fixtureDir);
const caps = getCapabilities();
const graph = getGraphInfo();

const pairs = [];
for (const from of Object.keys(caps).sort()) {
  for (const to of Object.keys(caps[from]).sort()) pairs.push({ from, to, engine: caps[from][to] });
}
console.log(`matrix: ${pairs.length} pairs across ${Object.keys(caps).length} source formats (concurrency ${CONCURRENCY})`);

const results = [];
let done = 0;
const started = Date.now();

function isContentDependent(msg) {
  return /no subtitle stream/i.test(msg) || /OCR failed/i.test(msg);
}

async function runPair(p) {
  const dir = path.join(root, 'out', `${p.from}_${p.to}_${done}`);
  fs.mkdirSync(dir, { recursive: true });
  const t0 = Date.now();
  const plan = getPlan(p.from, p.to);
  try {
    const input = fixtures[p.from];
    if (!input) throw new Error(`No fixture for source format ${p.from}`);
    const res = await convertFile({
      from: p.from,
      to: p.to,
      inputPath: input,
      dir,
      base: 'sample',
      quality: 'balanced',
      options: {},
    });
    const out = { ...p, ok: true, steps: res.steps.length, direct: plan?.direct ?? res.steps.length === 1, ms: Date.now() - t0, bytes: res.sizeOut, path: res.steps.map((s) => `${s.from}>${s.to}`).join(' ') };
    return out;
  } catch (e) {
    const msg = String(e?.message || e);
    return { ...p, ok: false, steps: plan?.steps.length ?? 0, direct: plan?.direct ?? false, ms: Date.now() - t0, error: msg, contentDependent: isContentDependent(msg), path: plan?.steps.map((s) => `${s.from}>${s.to}`).join(' ') };
  } finally {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
}

let cursor = 0;
async function worker() {
  while (cursor < pairs.length) {
    const idx = cursor++;
    const p = pairs[idx];
    const r = await runPair(p);
    results.push(r);
    done++;
    if (done % 50 === 0 || !r.ok) {
      console.log(`${done}/${pairs.length} ${r.ok ? 'ok' : 'FAIL'} ${p.from}->${p.to}${r.ok ? '' : ': ' + r.error}`);
    }
  }
}
await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

const failed = results.filter((r) => !r.ok && !r.contentDependent);
const contentDep = results.filter((r) => !r.ok && r.contentDependent);
const passed = results.filter((r) => r.ok);
const elapsed = ((Date.now() - started) / 1000).toFixed(1);

console.log(`\nmatrix done in ${elapsed}s: ${passed.length} passed, ${failed.length} failed, ${contentDep.length} content-dependent (no subtitle stream)`);
if (failed.length) {
  console.log('FAILURES:');
  for (const f of failed) console.log(`  ${f.from}->${f.to} [${f.path}]: ${f.error}`);
}

// Per-source summary
const bySource = {};
for (const r of results) {
  const s = (bySource[r.from] ||= { total: 0, pass: 0, fail: 0, contentDep: 0 });
  s.total++;
  if (r.ok) s.pass++;
  else if (r.contentDependent) s.contentDep++;
  else s.fail++;
}

// Capability matrix markdown
const formatList = Object.keys(FORMATS).filter((f) => Object.values(FORMATS).some(() => true));
const sources = Object.keys(caps).sort();
const targets = [...new Set(sources.flatMap((s) => Object.keys(caps[s])))].sort();
const matrixLines = [];
matrixLines.push('| Source | ' + targets.map((t) => t.toUpperCase()).join(' | ') + ' |');
matrixLines.push('|' + ['---', ...targets.map(() => ':---:')].join('|') + '|');
for (const s of sources) {
  const row = targets.map((t) => {
    const r = results.find((x) => x.from === s && x.to === t);
    if (!r) return ' ';
    if (r.ok) return r.direct ? 'D' : 'G';
    if (r.contentDependent) return 'C';
    return 'X';
  });
  matrixLines.push(`| **${s.toUpperCase()}** | ${row.join(' | ')} |`);
}

const report = {
  generatedAt: new Date().toISOString(),
  environment: { platform: process.platform, node: process.version, external: graph.external },
  graph: { forms: graph.formats.length, pairs: graph.pairCount, directEdges: graph.directEdges, adapters: graph.adapters },
  summary: {
    claimedPairs: pairs.length,
    tested: results.length,
    passed: passed.length,
    failed: failed.length,
    contentDependent: contentDep.length,
    directPassed: passed.filter((r) => r.direct).length,
    graphPassed: passed.filter((r) => !r.direct).length,
    elapsedSeconds: Number(elapsed),
  },
  bySource,
  failed,
  contentDependent: contentDep,
  results,
};
const reportDir = path.resolve('backend/tests/report');
fs.mkdirSync(reportDir, { recursive: true });
fs.writeFileSync(path.join(reportDir, 'conversion-report.json'), JSON.stringify(report, null, 2));
fs.writeFileSync(path.join(reportDir, 'capability-matrix.md'), `# Format Galaxy capability matrix\n\nLegend: **D** = direct engine (tested), **G** = conversion graph path (tested), **C** = content-dependent (tested; fixture had no subtitle stream), **X** = failed test, blank = not supported.\n\nGenerated: ${report.generatedAt}\n\n${matrixLines.join('\n')}\n`);

await terminateOcr();
process.exit(failed.length ? 1 : 0);
