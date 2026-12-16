// FFmpeg / FFprobe helpers with progress, cancellation and stream probing.
import { spawn } from 'node:child_process';
import { AbortError, clampPct } from './exec.mjs';

export function runFfmpeg(args, { onProgress, duration = 0, signal } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new AbortError());
    const child = spawn('ffmpeg', args, { windowsHide: true });
    let stderr = '';
    let buf = '';
    let killed = false;
    const onAbort = () => {
      killed = true;
      try {
        child.kill('SIGKILL');
      } catch {
        /* ignore */
      }
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    child.stdout.on('data', (d) => {
      buf += d.toString();
      let idx;
      while ((idx = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        const m = /out_time_us=(\d+)/.exec(line);
        if (m && duration > 0 && onProgress) onProgress(clampPct((Number(m[1]) / 1e6 / duration) * 97));
      }
    });
    child.stderr.on('data', (d) => {
      stderr += d.toString();
      if (stderr.length > 20000) stderr = stderr.slice(-8000);
    });
    child.on('error', (e) => {
      signal?.removeEventListener('abort', onAbort);
      reject(new Error(`ffmpeg: ${e.code === 'ENOENT' ? 'FFmpeg is not installed or not on PATH' : e.message}`));
    });
    child.on('close', (code) => {
      signal?.removeEventListener('abort', onAbort);
      if (killed || signal?.aborted) return reject(new AbortError());
      if (code === 0) resolve();
      else reject(new Error('ffmpeg: ' + (stderr.trim().split('\n').slice(-3).join(' | ') || `exit code ${code}`)));
    });
  });
}

export function probeDuration(input) {
  return new Promise((resolve) => {
    const child = spawn('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', input], { windowsHide: true });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.on('error', () => resolve(0));
    child.on('close', () => resolve(parseFloat(out.trim()) || 0));
  });
}

export function probeHasSubtitleStream(input) {
  return new Promise((resolve) => {
    const child = spawn('ffprobe', ['-v', 'error', '-select_streams', 's', '-show_entries', 'stream=index', '-of', 'csv=p=0', input], { windowsHide: true });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.on('error', () => resolve(false));
    child.on('close', () => resolve(out.trim().length > 0));
  });
}
