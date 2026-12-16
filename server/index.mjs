import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  getCapabilities,
  convertFile,
  getPlan,
  getCapabilitiesMeta,
  getGraphInfo,
  supportsConversion,
} from './conversion/index.mjs';
import { normalizeFormat } from './conversion/registry/formats.mjs';
import { terminateOcr } from './conversion/adapters/pdf.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const serveDist = process.argv.includes('--serve-dist');
const PORT = Number(process.env.FG_PORT || 8787);
const JOBS_DIR = path.join(os.tmpdir(), 'format-galaxy-jobs');
const MAX_CONCURRENT = 2;
const MAX_UPLOAD = '4gb';

// A fresh session starts clean: jobs from an earlier run are not reachable any more.
try {
  fs.rmSync(JOBS_DIR, { recursive: true, force: true });
} catch {
  /* ignore locked files */
}
fs.mkdirSync(JOBS_DIR, { recursive: true });
const cleanupJobs = () => {
  try {
    fs.rmSync(JOBS_DIR, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
};
process.on('exit', cleanupJobs);
const shutdown = async () => {
  await terminateOcr();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

const app = express();
const jobs = new Map();
const waiting = [];
let activeCount = 0;

app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-File-Name');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

app.get('/api/health', (req, res) => {
  res.json({ ok: true, service: 'format-galaxy', time: Date.now(), queue: { active: activeCount, waiting: waiting.length } });
});

app.get('/api/capabilities', (req, res) => {
  const out = { caps: getCapabilities(), graph: getGraphInfo() };
  if (req.query.details === '1') out.meta = getCapabilitiesMeta();
  res.json(out);
});

app.get('/api/plan', (req, res) => {
  const from = normalizeFormat(String(req.query.from || ''));
  const to = normalizeFormat(String(req.query.to || ''));
  const plan = getPlan(from, to);
  if (!plan) return res.status(404).json({ error: `No conversion path from ${from.toUpperCase() || '?'} to ${to.toUpperCase() || '?'}.` });
  res.json({ plan });
});

function parseOptions(query) {
  const options = {};
  const str = (k) => (query[k] !== undefined && String(query[k]).trim() !== '' ? String(query[k]).trim() : undefined);
  const num = (k, min, max, label) => {
    const raw = str(k);
    if (raw === undefined) return;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < min || n > max) throw new Error(`${label || k} must be a number from ${min} to ${max}.`);
    options[k] = n;
  };
  const pages = str('pages');
  if (pages) options.pages = pages;
  num('dpi', 36, 600, 'DPI');
  const ocr = str('ocr');
  if (ocr) {
    if (!['auto', 'on', 'off'].includes(ocr)) throw new Error('OCR option must be auto, on or off.');
    options.ocr = ocr;
  }
  if (str('password')) options.password = str('password');
  num('width', 16, 16384, 'Width');
  num('height', 16, 16384, 'Height');
  num('fps', 1, 120, 'Frame rate');
  num('bitrate', 32, 100000, 'Bitrate');
  num('sampleRate', 8000, 192000, 'Sample rate');
  const sheet = str('sheet');
  if (sheet) options.sheet = /^\d+$/.test(sheet) ? Number(sheet) : sheet;
  if (str('quality') && ['high', 'balanced', 'small'].includes(str('quality'))) options.quality = str('quality');
  if (str('fit')) options.fit = ['cover', 'contain', 'fill', 'inside', 'outside'].includes(str('fit')) ? str('fit') : undefined;
  return options;
}

app.post('/api/convert', express.raw({ type: '*/*', limit: MAX_UPLOAD }), (req, res) => {
  try {
    const to = normalizeFormat(String(req.query.to || ''));
    const quality = ['high', 'balanced', 'small'].includes(req.query.quality) ? req.query.quality : 'balanced';
    let options;
    try {
      options = parseOptions({ ...req.query, quality });
    } catch (e) {
      return res.status(400).json({ error: e.message });
    }
    let fileName = 'file';
    try {
      fileName = decodeURIComponent(String(req.headers['x-file-name'] || 'file'));
    } catch {
      fileName = String(req.headers['x-file-name'] || 'file');
    }
    fileName = path.basename(fileName);
    const from = normalizeFormat(path.extname(fileName).slice(1));
    if (!from || !supportsConversion(from, to)) {
      return res.status(400).json({ error: `Conversion ${from.toUpperCase() || '?'} → ${to.toUpperCase() || '?'} is not supported.` });
    }
    if (!req.body || !req.body.length) return res.status(400).json({ error: 'The file is empty.' });

    const id = crypto.randomUUID();
    const dir = path.join(JOBS_DIR, id);
    fs.mkdirSync(dir, { recursive: true });
    const base =
      path
        .basename(fileName, path.extname(fileName))
        .replace(/[^\w\- .()]+/g, '_')
        .trim()
        .slice(0, 80) || 'file';
    const inputPath = path.join(dir, `input.${from === 'heic' ? 'heic' : from}`);
    fs.writeFileSync(inputPath, req.body);
    const plan = getPlan(from, to);
    const job = {
      id,
      from,
      to,
      fileName,
      quality,
      options,
      status: 'queued',
      progress: 0,
      message: 'Queued',
      createdAt: Date.now(),
      inputPath,
      dir,
      base,
      plan: plan ? plan.steps.map((s) => ({ from: s.from, to: s.to, engine: s.engine, lossy: s.lossy })) : undefined,
      steps: [],
      notes: [],
      controller: null,
    };
    jobs.set(id, job);
    res.json({ jobId: id });
    waiting.push(job);
    pump();
  } catch (e) {
    res.status(500).json({ error: e.message || 'Unexpected server error' });
  }
});

function updateQueueMessages() {
  waiting.forEach((j, i) => {
    if (j.status === 'queued') j.message = i === 0 ? 'Queued — next' : `Queued (${i + 1} in line)`;
  });
}

function pump() {
  while (activeCount < MAX_CONCURRENT && waiting.length) {
    const job = waiting.shift();
    if (job.status === 'cancelled') continue;
    activeCount++;
    job.status = 'converting';
    job.message = job.plan && job.plan.length > 1 ? `Converting (${job.plan.length} steps)` : 'Converting';
    runJob(job).finally(() => {
      activeCount--;
      updateQueueMessages();
      pump();
    });
  }
  updateQueueMessages();
}

async function runJob(job) {
  const controller = new AbortController();
  job.controller = controller;
  try {
    const result = await convertFile({
      from: job.from,
      to: job.to,
      inputPath: job.inputPath,
      dir: job.dir,
      base: job.base,
      quality: job.quality,
      options: job.options,
      signal: controller.signal,
      onProgress: (p) => {
        job.progress = Math.max(job.progress, Math.min(99, Math.round(p)));
        if (job.plan && job.plan.length > 1) {
          const idx = Math.min(job.plan.length, Math.floor((p / 100) * job.plan.length) + 1);
          const step = job.plan[idx - 1];
          if (step) job.message = `Step ${idx}/${job.plan.length}: ${step.from.toUpperCase()} → ${step.to.toUpperCase()}`;
        }
      },
    });
    job.outPath = result.outPath;
    job.outName = result.outName;
    job.sizeOut = result.sizeOut;
    job.steps = result.steps || [];
    job.notes = result.notes || [];
    job.logs = result.logs || [];
    job.progress = 100;
    job.status = 'done';
    job.message = 'Complete';
    job.finishedAt = Date.now();
    try {
      fs.rmSync(job.inputPath, { force: true });
    } catch {
      /* ignore */
    }
  } catch (e) {
    if (e?.name === 'AbortError' || controller.signal.aborted) {
      job.status = 'cancelled';
      job.error = 'Conversion cancelled.';
      job.message = 'Cancelled';
    } else {
      console.error(`[job ${job.id}] ${job.from}->${job.to} failed:`, e.message);
      job.status = 'error';
      job.error = e.message || 'Conversion failed';
      job.message = job.error;
    }
    job.finishedAt = Date.now();
  } finally {
    job.controller = null;
  }
}

app.post('/api/jobs/:id/cancel', (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job) return res.status(404).json({ error: 'Job not found' });
  if (job.status === 'done' || job.status === 'error' || job.status === 'cancelled') return res.json({ cancelled: false, status: job.status });
  if (job.status === 'queued') {
    const idx = waiting.indexOf(job);
    if (idx >= 0) waiting.splice(idx, 1);
    job.status = 'cancelled';
    job.error = 'Conversion cancelled.';
    job.message = 'Cancelled';
    job.finishedAt = Date.now();
    updateQueueMessages();
    return res.json({ cancelled: true, status: job.status });
  }
  job.controller?.abort();
  return res.json({ cancelled: true, status: job.status });
});

app.get('/api/jobs/:id', (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job) return res.status(404).json({ error: 'Job not found' });
  const pos = waiting.indexOf(job);
  res.json({
    id: job.id,
    from: job.from,
    to: job.to,
    fileName: job.fileName,
    quality: job.quality,
    status: job.status,
    progress: job.progress,
    message: job.message,
    error: job.error,
    outName: job.outName,
    sizeOut: job.sizeOut,
    createdAt: job.createdAt,
    finishedAt: job.finishedAt,
    steps: job.steps,
    notes: job.notes,
    plan: job.plan,
    queuePosition: pos >= 0 ? pos + 1 : undefined,
  });
});

app.get('/api/jobs/:id/file', (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job || !job.outPath || !fs.existsSync(job.outPath)) return res.status(404).json({ error: 'File not found' });
  res.download(job.outPath, job.outName);
});

export function startServer({ port = PORT, serveDist: serveUi = serveDist, distDir } = {}) {
  const dist = distDir || path.join(root, 'dist');
  if (serveUi) {
    app.use(express.static(dist));
    app.use((req, res, next) => {
      if (req.method === 'GET' && !req.path.startsWith('/api')) return res.sendFile(path.join(dist, 'index.html'));
      next();
    });
  }
  return new Promise((resolve, reject) => {
    const server = app.listen(port, '127.0.0.1');
    server.once('listening', () => {
      const addr = server.address();
      const actual = addr && typeof addr === 'object' ? addr.port : port;
      console.log(`Format Galaxy API listening on http://127.0.0.1:${actual}${serveUi ? ' (serving dist)' : ''}`);
      resolve({ server, port: actual });
    });
    server.once('error', reject);
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  startServer().catch((e) => {
    console.error('Failed to start Format Galaxy API:', e.message);
    process.exit(1);
  });
}
