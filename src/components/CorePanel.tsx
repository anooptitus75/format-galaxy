import { useEffect, useRef } from 'react';
import gsap from 'gsap';
import { FORMATS } from '../data/formats';
import { formatBytes } from '../lib/format';
import { useStore, type Job } from '../store';
import { IconAlert, IconArrowRight, IconCheck, IconDownload, IconUpload } from './ui';

function ProgressRing({ progress }: { progress: number }) {
  const R = 92;
  const C = 2 * Math.PI * R;
  const pct = Math.max(0, Math.min(100, progress));
  return (
    <svg className="core-ring" viewBox="0 0 220 220" aria-hidden="true">
      <circle cx="110" cy="110" r={R} className="ring-track" />
      <circle
        cx="110"
        cy="110"
        r={R}
        className="ring-progress"
        strokeDasharray={C}
        strokeDashoffset={C * (1 - pct / 100)}
        transform="rotate(-90 110 110)"
      />
    </svg>
  );
}

function SuccessView({ job }: { job: Job }) {
  const ref = useRef<HTMLDivElement>(null);
  const resetAll = useStore((s) => s.resetAll);

  useEffect(() => {
    if (!ref.current) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const ctx = gsap.context(() => {
      gsap.fromTo('.success-burst', { scale: 0.5, opacity: 0.85 }, { scale: 2.1, opacity: 0, duration: 1.15, ease: 'power2.out' });
      gsap.fromTo('.success-check', { scale: 0.3, rotate: -24, opacity: 0 }, { scale: 1, rotate: 0, opacity: 1, duration: 0.6, ease: 'back.out(2.2)' });
      gsap.fromTo('.success-info', { y: 12, opacity: 0 }, { y: 0, opacity: 1, delay: 0.18, duration: 0.45, ease: 'power2.out' });
    }, ref);
    return () => ctx.revert();
  }, [job.clientId]);

  return (
    <div className="core-view success" ref={ref}>
      <div className="success-icon">
        <span className="success-burst" />
        <span className="success-check">
          <IconCheck size={30} />
        </span>
      </div>
      <div className="success-info">
        <div className="core-kicker success-kicker">CONVERSION COMPLETE</div>
        <div className="core-title">{job.outName}</div>
        <div className="core-hint">
          {FORMATS[job.from].label} → {FORMATS[job.to].label}
          {typeof job.sizeOut === 'number' ? ` · ${formatBytes(job.sizeOut)}` : ''}
        </div>
        {job.notes && job.notes.length > 0 && (
          <div className="core-notes">
            {job.notes.slice(0, 3).map((n) => (
              <div key={n} className="core-note">
                {n}
              </div>
            ))}
          </div>
        )}
        <div className="core-actions">
          <a className="btn primary" href={job.downloadUrl} download={job.outName}>
            <IconDownload /> Download
          </a>
          <button className="btn ghost" onClick={resetAll}>
            Convert another
          </button>
        </div>
      </div>
    </div>
  );
}

export default function CorePanel({ inline = false }: { inline?: boolean }) {
  const uploaded = useStore((s) => s.uploaded);
  const job = useStore((s) => s.job);
  const openPicker = useStore((s) => s.openPicker);
  const resetAll = useStore((s) => s.resetAll);
  const startConversion = useStore((s) => s.startConversion);
  const cancelJob = useStore((s) => s.cancelJob);
  const cls = `core-panel${inline ? ' inline' : ''}`;
  const running = job && (job.status === 'queued' || job.status === 'converting');

  if (running) {
    return (
      <div className={`${cls} busy`} role="status" aria-live="polite">
        <div className="core-stage">
          <ProgressRing progress={job.progress} />
          <div className="core-center">
            <div className="core-pct">
              {job.progress}
              <span>%</span>
            </div>
            <div className="core-sub">{job.status === 'queued' ? 'UPLOADING' : 'CONVERTING'}</div>
          </div>
        </div>
        <div className="core-caption">
          {FORMATS[job.from]?.label ?? job.from.toUpperCase()} <IconArrowRight size={13} /> {FORMATS[job.to]?.label ?? job.to.toUpperCase()}
        </div>
        <div className="core-message">{job.message || 'Working…'}</div>
        <button className="btn ghost small core-cancel" onClick={cancelJob}>
          Cancel
        </button>
      </div>
    );
  }

  if (job && job.status === 'done') {
    return (
      <div className={`${cls} done`}>
        <SuccessView job={job} />
      </div>
    );
  }

  if (job && (job.status === 'error' || job.status === 'cancelled')) {
    const cancelled = job.status === 'cancelled';
    return (
      <div className={`${cls} failed`} role="alert">
        <div className="core-alert">
          <IconAlert size={24} />
        </div>
        <div className="core-title">{cancelled ? 'Conversion cancelled' : 'Conversion failed'}</div>
        <div className="core-err">{job.error}</div>
        <div className="core-actions">
          {!cancelled && (
            <button className="btn primary" onClick={startConversion}>
              Try again
            </button>
          )}
          <button className="btn ghost" onClick={resetAll}>
            New file
          </button>
        </div>
      </div>
    );
  }

  if (uploaded) {
    return (
      <button className={`${cls} core-drop waiting`} onClick={openPicker} title="Choose another file">
        <span className="pulse-dot" style={{ background: FORMATS[uploaded.formatId].accent }} />
        <span className="core-kicker">SOURCE DETECTED</span>
        <span className="core-format">{FORMATS[uploaded.formatId].label}</span>
        <span className="core-title">Select a destination format</span>
        <span className="core-hint">Click a format in the galaxy, or choose one on the right</span>
      </button>
    );
  }

  return (
    <button className={`${cls} core-drop idle`} onClick={openPicker}>
      <span className="drop-orbit" aria-hidden="true" />
      <span className="drop-icon">
        <IconUpload size={24} />
      </span>
      <span className="core-title">DROP YOUR FILE HERE</span>
      <span className="core-hint">or click to browse</span>
      <span className="core-foot">Images · Audio · Video · Docs · Data</span>
    </button>
  );
}
