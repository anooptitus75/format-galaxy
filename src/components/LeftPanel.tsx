import { CATEGORY_MAP, FORMATS } from '../data/formats';
import { formatBytes } from '../lib/format';
import { useStore } from '../store';
import { FormatBadge } from './ui';

export default function LeftPanel() {
  const uploaded = useStore((s) => s.uploaded);
  const source = useStore((s) => s.source);
  const dest = useStore((s) => s.dest);
  const job = useStore((s) => s.job);
  const caps = useStore((s) => s.caps);
  const resetAll = useStore((s) => s.resetAll);
  const openPicker = useStore((s) => s.openPicker);

  const sourceFmt = source ? FORMATS[source] : null;
  const targets = source ? Object.keys(caps[source] || {}) : [];
  const statusLabel = job
    ? job.status === 'done'
      ? 'Converted'
      : job.status === 'error'
        ? 'Failed'
        : 'Converting'
    : uploaded
      ? 'Ready'
      : null;

  return (
    <aside className="panel left-panel glass">
      <div className="panel-head">
        <span className="panel-title">FILE INFO</span>
        {statusLabel && <span className={`status-pill ${job?.status ?? 'ready'}`}>{statusLabel}</span>}
      </div>

      {uploaded ? (
        <>
          <div className="file-card">
            <FormatBadge id={uploaded.formatId} size={44} />
            <div className="file-card-text">
              <div className="file-name" title={uploaded.name}>
                {uploaded.name}
              </div>
              <div className="file-meta">{formatBytes(uploaded.size)}</div>
            </div>
          </div>

          <div className="panel-section">
            <div className="section-label">DETECTED FORMAT</div>
            <div className="detected">
              <FormatBadge id={uploaded.formatId} size={30} />
              <div>
                <div className="detected-label">{FORMATS[uploaded.formatId].label}</div>
                <div className="detected-name">{FORMATS[uploaded.formatId].name}</div>
              </div>
            </div>
          </div>

          <div className="kv-list">
            <div className="kv">
              <span>Category</span>
              <b>{CATEGORY_MAP[FORMATS[uploaded.formatId].category].name}</b>
            </div>
            <div className="kv">
              <span>File size</span>
              <b>{formatBytes(uploaded.size)}</b>
            </div>
            <div className="kv">
              <span>Type</span>
              <b className="mono" title={uploaded.mime}>
                {uploaded.mime.length > 24 ? uploaded.mime.slice(0, 22) + '…' : uploaded.mime}
              </b>
            </div>
            <div className="kv">
              <span>Targets available</span>
              <b>{targets.length}</b>
            </div>
          </div>

          {uploaded.formatId === 'doc' || uploaded.formatId === 'ppt' || uploaded.formatId === 'rar' || uploaded.formatId === '7z' || uploaded.formatId === 'iso' ? (
            <div className="panel-note warn">
              This legacy or proprietary format can be detected, but no conversion engine is installed for it on this system. Install LibreOffice (DOC, PPT) or 7-Zip (RAR, 7Z, ISO) to enable it.
            </div>
          ) : null}

          <div className="panel-actions">
            <button className="btn ghost small" onClick={openPicker}>
              Change file
            </button>
            <button className="btn ghost small" onClick={resetAll}>
              Remove
            </button>
          </div>
        </>
      ) : sourceFmt ? (
        <>
          <div className="panel-section">
            <div className="section-label">SELECTED FORMAT</div>
            <div className="detected">
              <FormatBadge id={sourceFmt.id} size={34} />
              <div>
                <div className="detected-label">{sourceFmt.label}</div>
                <div className="detected-name">{sourceFmt.name}</div>
              </div>
            </div>
          </div>
          <div className="kv-list">
            <div className="kv">
              <span>Category</span>
              <b>{CATEGORY_MAP[sourceFmt.category].name}</b>
            </div>
            <div className="kv">
              <span>Targets available</span>
              <b>{targets.length}</b>
            </div>
            {dest && (
              <div className="kv">
                <span>Destination</span>
                <b>{FORMATS[dest].label}</b>
              </div>
            )}
          </div>
          <div className="panel-note">
            {dest
              ? `Ready to convert ${sourceFmt.label} → ${FORMATS[dest].label}. Drop a file to begin.`
              : 'Pick a second format to create a conversion pair, or drop a file to auto-detect it.'}
          </div>
        </>
      ) : (
        <div className="panel-empty">
          <div className="empty-orb" aria-hidden="true" />
          <div className="empty-title">No file loaded</div>
          <div className="empty-text">
            Drop a file anywhere, or click a format in the galaxy to explore its conversions.
          </div>
        </div>
      )}

      <div className="panel-foot">
        Images · Audio · Video · Documents · PDF · Sheets · Slides · Archives · Data
      </div>
    </aside>
  );
}
