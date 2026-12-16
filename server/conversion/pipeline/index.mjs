// Pipeline executor. Runs each step of a plan in a private work folder,
// reports progress and validates the final output.

import fs from 'node:fs';
import path from 'node:path';
import { planConversion } from '../planner/index.mjs';
import { validateOutput } from '../validation/index.mjs';
import { outExt, normalizeFormat } from '../registry/formats.mjs';
import { AbortError, throwIfAborted, clampPct } from '../util/exec.mjs';

export const QUALITY_PROFILES = {
  high: { id: 'high', label: 'Maximum Quality', imageQuality: 95, audioBitrate: 320, crf: 18 },
  balanced: { id: 'balanced', label: 'Balanced', imageQuality: 85, audioBitrate: 192, crf: 23 },
  small: { id: 'small', label: 'Small File Size', imageQuality: 72, audioBitrate: 128, crf: 28 },
};

export function normalizeQuality(q) {
  if (QUALITY_PROFILES[q]) return q;
  return 'balanced';
}

/**
 * Run a conversion plan.
 * handlerFor(edge) returns the adapter handler function.
 */
export async function runPlan({
  plan,
  inputPath,
  outputDir,
  base,
  quality = 'balanced',
  options = {},
  signal,
  onProgress = () => {},
  handlerFor,
}) {
  throwIfAborted(signal);
  fs.mkdirSync(outputDir, { recursive: true });
  const workDir = fs.mkdtempSync(path.join(outputDir, '.work-'));
  const cleanup = () => {
    try {
      fs.rmSync(workDir, { recursive: true, force: true });
    } catch {
      /* ignore locked files */
    }
  };

  const stepsInfo = [];
  const notes = [];
  const logs = [];
  const totalSteps = plan.steps.length;
  let currentInput = inputPath;
  let currentFrom = plan.from;
  let finalOutput = null;

  try {
    for (let i = 0; i < totalSteps; i++) {
      throwIfAborted(signal);
      const edge = plan.steps[i];
      const isLast = i === totalSteps - 1;
      const to = normalizeFormat(edge.to);
      const stepDir = path.join(workDir, `step-${i + 1}`);
      fs.mkdirSync(stepDir, { recursive: true });
      const stepOutput = isLast ? path.join(outputDir, `${base}.${outExt(to)}`) : path.join(stepDir, `step-${i + 1}.${outExt(to)}`);
      if (isLast) finalOutput = stepOutput;

      const started = Date.now();
      const handler = handlerFor(edge);
      if (!handler) throw new Error(`No handler for ${edge.from} → ${edge.to}`);

      const stepBase = isLast ? base : `${base}-step${i + 1}`;
      const stepCtx = {
        from: normalizeFormat(currentFrom),
        to,
        inputPath: currentInput,
        outputPath: stepOutput,
        workDir: stepDir,
        base: stepBase,
        originalName: base,
        quality: normalizeQuality(quality),
        qualityProfile: QUALITY_PROFILES[normalizeQuality(quality)],
        options,
        signal,
        notes,
        logs,
        edge,
        onProgress: (p) => {
          const within = clampPct(p);
          onProgress(clampPct(((i + within / 100) / totalSteps) * 99));
        },
        log: (msg) => {
          logs.push(`[${new Date().toISOString()}] ${msg}`);
        },
      };

      const label = `${normalizeFormat(currentFrom).toUpperCase()} → ${to.toUpperCase()}`;
      onProgress(clampPct((i / totalSteps) * 99));
      try {
        await handler(stepCtx);
      } catch (e) {
        if (e?.name === 'AbortError') throw e;
        const err = new Error(`Step ${i + 1}/${totalSteps} (${label}) failed: ${e.message}`);
        err.cause = e;
        throw err;
      }
      throwIfAborted(signal);

      // Validate every intermediate step too: a broken intermediate must stop the pipeline.
      const vErr = validateOutput(stepOutput, to === 'gz' ? 'gz' : to);
      if (vErr) throw new Error(`Step ${i + 1}/${totalSteps} (${label}) produced an invalid file: ${vErr}`);
      const size = fs.statSync(stepOutput).size;

      stepsInfo.push({
        index: i + 1,
        from: normalizeFormat(currentFrom),
        to,
        engine: edge.engine,
        adapter: edge.adapter,
        lossy: (edge.loss ?? 1) > 0,
        loss: edge.loss ?? 1,
        handler: edge.handlerName || undefined,
        sizeOut: size,
        ms: Date.now() - started,
      });
      logs.push(`[${new Date().toISOString()}] step ${i + 1}: ${label} via ${edge.engine} (${size} bytes, ${Date.now() - started} ms)`);

      currentInput = stepOutput;
      currentFrom = to;
      onProgress(clampPct(((i + 1) / totalSteps) * 99));
    }

    // Final validation on the destination file.
    const finalErr = validateOutput(finalOutput, normalizeFormat(plan.to));
    if (finalErr) throw new Error(`Output validation failed: ${finalErr}`);
    onProgress(100);

    return {
      outPath: finalOutput,
      outName: path.basename(finalOutput),
      sizeOut: fs.statSync(finalOutput).size,
      steps: stepsInfo,
      notes,
      logs,
    };
  } catch (e) {
    cleanupFinal(finalOutput);
    if (e instanceof AbortError || e?.name === 'AbortError') throw new AbortError();
    throw e;
  } finally {
    cleanup();
  }
}

function cleanupFinal(p) {
  if (!p) return;
  try {
    if (fs.existsSync(p)) fs.rmSync(p, { force: true });
  } catch {
    /* ignore */
  }
}

export { planConversion };
