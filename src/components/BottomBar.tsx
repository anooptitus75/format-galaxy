import { FORMATS } from '../data/formats';
import { formatBytes, timeAgo } from '../lib/format';
import { useStore } from '../store';
import { IconDownload } from './ui';

export default function BottomBar() {
  const queue = useStore((s) => s.queue);
  const is2D = useStore((s) => s.settings.viewMode === '2d');

  const activeCount = queue.filter((j) => j.status === 'converting' || j.status === 'queued').length;
  const summary = activeCount > 0 ? `${activeCount} processing` : queue.length > 0 ? 'Idle' : 'Queue empty';

  return (
    <section className={`bottombar glass ${is2D ? 'is2d' : ''}`}>
      <div className="queue-head">
        <div className="queue-title-wrap">
          <span className="panel-title">CONVERSION QUEUE</span>
          <span className={`queue-status ${activeCount > 0 ? 'busy' : ''}`}>
            <span className="status-dot" />
            {summary}
          </span>
        </div>
        <span className="queue-note">Recent conversions appear here with download links</span>
      </div>

      {queue.length === 0 ? (
        <div className="queue-empty">No conversions yet. Drop a file into the core to begin.</div>
      ) : (
        <div className="queue-list">
          {queue.map((j) => (
            <div key={j.clientId} className={`queue-item ${j.status}`}>
              <div className="queue-item-top">
                <span className={`q-dot ${j.status}`} />
                <span className="q-name" title={j.fileName}>
                  {j.fileName}
                </span>
                <span className="q-pair">
                  {FORMATS[j.from]?.label ?? j.from.toUpperCase()} → {FORMATS[j.to]?.label ?? j.to.toUpperCase()}
                </span>
              </div>
              <div className="queue-item-bottom">
                {j.status === 'converting' || j.status === 'queued' ? (
                  <>
                    <div className="q-bar">
                      <div className="q-bar-fill" style={{ width: `${Math.max(3, j.progress)}%` }} />
                    </div>
                    <span className="q-meta">{j.status === 'queued' ? 'Uploading…' : `${j.progress}%`}</span>
                  </>
                ) : j.status === 'done' ? (
                  <>
                    <span className="q-meta ok">
                      {j.outName} · {typeof j.sizeOut === 'number' ? formatBytes(j.sizeOut) : ''}
                    </span>
                    <span className="q-meta">{timeAgo(j.finishedAt || j.createdAt)}</span>
                    {j.downloadUrl && (
                      <a className="q-download" href={j.downloadUrl} download={j.outName} title="Download converted file">
                        <IconDownload size={13} /> Save
                      </a>
                    )}
                  </>
                ) : (
                  <span className="q-meta err" title={j.error}>
                    {j.error || 'Conversion failed'}
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
