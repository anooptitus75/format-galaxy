import { AnimatePresence, motion } from 'framer-motion';
import { FORMATS } from '../data/formats';
import { formatBytes, timeAgo } from '../lib/format';
import { useStore, type ViewMode } from '../store';
import { FormatBadge, IconClose } from './ui';

const VIEW_MODES: { id: ViewMode; label: string; hint: string }[] = [
  { id: 'auto', label: 'Auto', hint: '2D when Windows reduced motion is on' },
  { id: '3d', label: '3D', hint: 'Always use the 3D galaxy' },
  { id: '2d', label: '2D', hint: 'Always use the flat layout' },
];

export default function Drawers() {
  const panel = useStore((s) => s.panel);
  const setPanel = useStore((s) => s.setPanel);

  return (
    <AnimatePresence>
      {panel && (
        <>
          <motion.div
            key="backdrop"
            className="drawer-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={() => setPanel(null)}
          />
          <motion.aside
            key="drawer"
            className="drawer glass-strong"
            initial={{ x: 360, opacity: 0.6 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: 360, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 320, damping: 34 }}
            role="dialog"
            aria-label={panel === 'history' ? 'Conversion history' : 'Settings'}
          >
            {panel === 'history' ? <HistoryPanel /> : <SettingsPanel />}
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}

function HistoryPanel() {
  const history = useStore((s) => s.history);
  const clearHistory = useStore((s) => s.clearHistory);
  const setPanel = useStore((s) => s.setPanel);

  return (
    <>
      <div className="drawer-head">
        <div>
          <div className="drawer-title">Conversion history</div>
          <div className="drawer-sub">{history.length} saved on this device</div>
        </div>
        <button className="icon-square" onClick={() => setPanel(null)} title="Close">
          <IconClose />
        </button>
      </div>
      <div className="drawer-body">
        {history.length === 0 ? (
          <div className="drawer-empty">No conversions yet. Finished conversions are listed here.</div>
        ) : (
          <ul className="history-list">
            {history.map((h, i) => (
              <li key={`${h.at}-${i}`} className="history-item">
                <div className="history-row">
                  <FormatBadge id={h.from} size={28} />
                  <span className="history-arrow">→</span>
                  <FormatBadge id={h.to} size={28} />
                  <span className="history-file" title={h.fileName}>
                    {h.fileName}
                  </span>
                </div>
                <div className="history-meta">
                  <span>{h.outName}</span>
                  <span>{formatBytes(h.sizeOut)}</span>
                  <span>{timeAgo(h.at)}</span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      {history.length > 0 && (
        <div className="drawer-foot">
          <button className="btn ghost small" onClick={clearHistory}>
            Clear history
          </button>
        </div>
      )}
    </>
  );
}

function SettingsPanel() {
  const settings = useStore((s) => s.settings);
  const setViewMode = useStore((s) => s.setViewMode);
  const setQuality = useStore((s) => s.setQuality);
  const reduced = useStore((s) => s.systemReducedMotion);
  const setPanel = useStore((s) => s.setPanel);
  const capsLoaded = useStore((s) => s.capsLoaded);
  const caps = useStore((s) => s.caps);

  const pairCount = Object.values(caps).reduce((a, c) => a + Object.keys(c).length, 0);

  return (
    <>
      <div className="drawer-head">
        <div>
          <div className="drawer-title">Settings</div>
          <div className="drawer-sub">Interface and conversion defaults</div>
        </div>
        <button className="icon-square" onClick={() => setPanel(null)} title="Close">
          <IconClose />
        </button>
      </div>
      <div className="drawer-body">
        <div className="field">
          <div className="section-label">VIEW MODE</div>
          <div className="segmented">
            {VIEW_MODES.map((v) => (
              <button key={v.id} className={`seg-btn ${settings.viewMode === v.id ? 'active' : ''}`} onClick={() => setViewMode(v.id)} title={v.hint}>
                {v.label}
              </button>
            ))}
          </div>
          <div className="field-hint">
            {settings.viewMode === 'auto'
              ? `Auto follows Windows reduced-motion (currently ${reduced ? 'on → 2D layout' : 'off → 3D galaxy'}).`
              : VIEW_MODES.find((v) => v.id === settings.viewMode)?.hint}
          </div>
        </div>

        <div className="field">
          <div className="section-label">DEFAULT QUALITY</div>
          <div className="segmented">
            {(['high', 'balanced', 'small'] as const).map((q) => (
              <button key={q} className={`seg-btn ${settings.quality === q ? 'active' : ''}`} onClick={() => setQuality(q)}>
                {q[0].toUpperCase() + q.slice(1)}
              </button>
            ))}
          </div>
          <div className="field-hint">High (maximum quality), Balanced, or Small (smallest file). Also used for audio bitrate, video quality and image quality. You can change it per conversion.</div>
        </div>

        <div className="settings-card">
          <div className="settings-card-title">Conversion engine</div>
          <div className="kv">
            <span>API status</span>
            <b className={capsLoaded && pairCount > 0 ? 'ok' : 'err'}>{!capsLoaded ? 'Connecting…' : pairCount > 0 ? 'Online' : 'Offline'}</b>
          </div>
          <div className="kv">
            <span>Supported pairs</span>
            <b>{pairCount}</b>
          </div>
          <div className="kv">
            <span>Local engines</span>
            <b>FFmpeg · Sharp · PDF.js · Tesseract OCR · SheetJS · PDFKit · OOXML/ODF</b>
          </div>
        </div>

        <div className="settings-card">
          <div className="settings-card-title">Keyboard</div>
          <div className="kv">
            <span>Search formats</span>
            <b className="mono">Ctrl K</b>
          </div>
          <div className="kv">
            <span>Back to overview</span>
            <b className="mono">Esc</b>
          </div>
          <div className="kv">
            <span>Rotate / zoom galaxy</span>
            <b>Mouse drag / wheel</b>
          </div>
        </div>

        <div className="drawer-about">
          Format Galaxy v1.0 — files are converted on this computer and removed from the temp folder when you close the app.
        </div>
      </div>
      <div className="drawer-foot">
        <span className="mono dim">
          {Object.keys(FORMATS).length} formats · {pairCount} conversions
        </span>
      </div>
    </>
  );
}
