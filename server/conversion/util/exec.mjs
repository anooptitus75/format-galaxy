// Shared helpers: child processes, cancellation, progress.
import { spawn } from 'node:child_process';

export class AbortError extends Error {
  constructor(message = 'Conversion cancelled') {
    super(message);
    this.name = 'AbortError';
  }
}

export function throwIfAborted(signal) {
  if (signal?.aborted) throw new AbortError();
}

export const clampPct = (v) => Math.max(0, Math.min(100, v));

/** Run a child process. Kills it when the signal aborts. */
export function runProcess(cmd, args, { signal, onStdout, onStderr, cwd, env } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new AbortError());
    const child = spawn(cmd, args, { windowsHide: true, cwd, env });
    let stdout = '';
    let stderr = '';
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
    child.stdout?.on('data', (d) => {
      const s = d.toString();
      if (onStdout) onStdout(s);
      else stdout += s;
    });
    child.stderr?.on('data', (d) => {
      const s = d.toString();
      stderr += s;
      if (stderr.length > 20000) stderr = stderr.slice(-8000);
      if (onStderr) onStderr(s);
    });
    child.on('error', (e) => {
      signal?.removeEventListener('abort', onAbort);
      reject(new Error(`${cmd}: ${e.code === 'ENOENT' ? 'not installed or not on PATH' : e.message}`));
    });
    child.on('close', (code) => {
      signal?.removeEventListener('abort', onAbort);
      if (killed || signal?.aborted) return reject(new AbortError());
      if (code === 0) resolve({ stdout, stderr });
      else if (code === 1 && cmd === 'ffprobe') resolve({ stdout, stderr });
      else reject(new Error(`${cmd}: ${stderr.trim().split('\n').slice(-3).join(' | ') || `exit code ${code}`}`));
    });
  });
}

/** Check whether an executable is available on PATH. */
export function commandExists(cmd) {
  return new Promise((resolve) => {
    const probe = process.platform === 'win32' ? 'where' : 'which';
    try {
      const child = spawn(probe, [cmd], { windowsHide: true, stdio: 'ignore' });
      child.on('error', () => resolve(false));
      child.on('close', (code) => resolve(code === 0));
    } catch {
      resolve(false);
    }
  });
}

/** Run async work with a simple cancellation check helper. */
export function abortable(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(new AbortError());
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(new AbortError());
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (v) => {
        signal.removeEventListener('abort', onAbort);
        resolve(v);
      },
      (e) => {
        signal.removeEventListener('abort', onAbort);
        reject(e);
      },
    );
  });
}
