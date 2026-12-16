import { CATEGORY_MAP, ENGINE_LABEL, FORMATS, type CategoryId } from '../data/formats';
import { useStore, type ConvertOptions, type OcrMode, type Quality } from '../store';
import { FormatBadge, IconArrowRight } from './ui';

const QUALITIES: { id: Quality; label: string; hint: string }[] = [
  { id: 'high', label: 'Max', hint: 'Maximum quality, larger file' },
  { id: 'balanced', label: 'Balanced', hint: 'Recommended' },
  { id: 'small', label: 'Small', hint: 'Smallest file size' },
];

const GROUP_ORDER: CategoryId[] = ['documents', 'pdf', 'images', 'spreadsheets', 'presentations', 'developer', 'audio', 'video', 'archives'];

const IMAGE_IDS = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'tiff', 'avif', 'bmp', 'ico', 'svg', 'heic'];
const VIDEO_IDS = ['mp4', 'mkv', 'avi', 'mov', 'webm', 'wmv', 'flv'];
const AUDIO_IDS = ['mp3', 'wav', 'flac', 'aac', 'm4a', 'ogg', 'opus'];
const SHEET_IDS = ['xls', 'xlsx', 'csv', 'tsv', 'ods'];

function groupTargets(targets: string[]): { category: CategoryId; items: string[] }[] {
  const groups: { category: CategoryId; items: string[] }[] = [];
  for (const category of GROUP_ORDER) {
    const items = targets.filter((t) => FORMATS[t]?.category === category);
    if (items.length) groups.push({ category, items });
  }
  const rest = targets.filter((t) => !FORMATS[t] || !GROUP_ORDER.includes(FORMATS[t].category));
  if (rest.length) groups.push({ category: 'developer', items: rest });
  return groups;
}

function TargetGroups({ targets, dest, disabled, onPick }: { targets: string[]; dest: string | null; disabled?: boolean; onPick: (id: string) => void }) {
  const groups = groupTargets(targets);
  return (
    <div className="target-groups">
      {groups.map((g) => (
        <div key={g.category} className="target-group">
          <div className="target-group-title">
            <span className="target-group-dot" style={{ background: CATEGORY_MAP[g.category].accent }} />
            {CATEGORY_MAP[g.category].name.toUpperCase()}
            <span className="target-group-count">{g.items.length}</span>
          </div>
          <div className="chip-grid">
            {g.items.map((t) => (
              <button
                key={t}
                className={`fmt-chip ${dest === t ? 'active' : ''}`}
                disabled={disabled}
                onClick={() => onPick(t)}
                title={`${FORMATS[t].label} — ${FORMATS[t].name}`}
              >
                <FormatBadge id={t} size={26} />
                <span>{FORMATS[t].label}</span>
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function OptionsPanel({ sourceId, dest }: { sourceId: string; dest: string | null }) {
  const options = useStore((s) => s.options);
  const setOption = useStore((s) => s.setOption);
  const running = useStore((s) => !!s.job && (s.job.status === 'queued' || s.job.status === 'converting'));
  const set = <K extends keyof ConvertOptions>(k: K, v: ConvertOptions[K]) => setOption(k, v);

  const target = dest || '';
  const isImageTarget = IMAGE_IDS.includes(target) && target !== 'heic';
  const isVideoTarget = VIDEO_IDS.includes(target);
  const isAudioTarget = AUDIO_IDS.includes(target);
  const isSheetTarget = SHEET_IDS.includes(target);
  const sourceIsPdf = sourceId === 'pdf';
  const sourceIsMedia = IMAGE_IDS.includes(sourceId) || VIDEO_IDS.includes(sourceId);
  const sourceIsVideo = VIDEO_IDS.includes(sourceId);
  const sourceIsSheet = SHEET_IDS.includes(sourceId);
  const showSize = sourceIsMedia && (isImageTarget || isVideoTarget);
  const showFps = isVideoTarget || target === 'gif';
  const showBitrate = isAudioTarget;
  const showSheet = sourceIsSheet && (target === 'csv' || target === 'tsv' || target === 'json');
  const showFormatOpts = sourceIsPdf || showSize || showFps || showBitrate || showSheet;
  if (!showFormatOpts) return null;

  return (
    <div className="field options-block">
      <div className="section-label">OPTIONS</div>
      {sourceIsPdf && (
        <>
          <div className="opt-row">
            <label className="opt-label" htmlFor="opt-pages">Pages</label>
            <input id="opt-pages" className="opt-input" placeholder="All (e.g. 1-3,5)" disabled={running} value={options.pages || ''} onChange={(e) => set('pages', e.target.value)} />
          </div>
          <div className="opt-row">
            <label className="opt-label" htmlFor="opt-dpi">DPI</label>
            <select id="opt-dpi" className="select opt-select" disabled={running} value={options.dpi || '150'} onChange={(e) => set('dpi', e.target.value)}>
              <option value="72">72 — screen</option>
              <option value="150">150 — standard</option>
              <option value="300">300 — print</option>
              <option value="600">600 — maximum</option>
            </select>
          </div>
          <div className="opt-row">
            <label className="opt-label" htmlFor="opt-ocr">OCR</label>
            <select id="opt-ocr" className="select opt-select" disabled={running} value={options.ocr || 'auto'} onChange={(e) => set('ocr', e.target.value as OcrMode)}>
              <option value="auto">Auto — scanned pages only</option>
              <option value="on">Always</option>
              <option value="off">Off</option>
            </select>
          </div>
          <div className="opt-row">
            <label className="opt-label" htmlFor="opt-password">Password</label>
            <input id="opt-password" className="opt-input" type="password" autoComplete="off" placeholder="For protected PDFs" disabled={running} value={options.password || ''} onChange={(e) => set('password', e.target.value)} />
          </div>
          <div className="field-hint">Page range and DPI apply to image, document and presentation outputs. OCR reads text from scanned pages.</div>
        </>
      )}
      {showSize && (
        <div className="opt-grid">
          <div className="opt-row">
            <label className="opt-label" htmlFor="opt-width">Width (px)</label>
            <input id="opt-width" className="opt-input" inputMode="numeric" placeholder="Original" disabled={running} value={options.width || ''} onChange={(e) => set('width', e.target.value.replace(/[^\d]/g, ''))} />
          </div>
          <div className="opt-row">
            <label className="opt-label" htmlFor="opt-height">Height (px)</label>
            <input id="opt-height" className="opt-input" inputMode="numeric" placeholder="Original" disabled={running} value={options.height || ''} onChange={(e) => set('height', e.target.value.replace(/[^\d]/g, ''))} />
          </div>
        </div>
      )}
      {showFps && (
        <div className="opt-row">
          <label className="opt-label" htmlFor="opt-fps">Frame rate</label>
          <input id="opt-fps" className="opt-input" inputMode="numeric" placeholder={target === 'gif' ? '12' : 'Original'} disabled={running} value={options.fps || ''} onChange={(e) => set('fps', e.target.value.replace(/[^\d]/g, ''))} />
        </div>
      )}
      {showBitrate && (
        <div className="opt-row">
          <label className="opt-label" htmlFor="opt-bitrate">Bitrate (kbps)</label>
          <input id="opt-bitrate" className="opt-input" inputMode="numeric" placeholder="From quality" disabled={running} value={options.bitrate || ''} onChange={(e) => set('bitrate', e.target.value.replace(/[^\d]/g, ''))} />
        </div>
      )}
      {showSheet && (
        <div className="opt-row">
          <label className="opt-label" htmlFor="opt-sheet">Sheet</label>
          <input id="opt-sheet" className="opt-input" placeholder="First (name or number)" disabled={running} value={options.sheet || ''} onChange={(e) => set('sheet', e.target.value)} />
        </div>
      )}
    </div>
  );
}

export default function RightPanel() {
  const uploaded = useStore((s) => s.uploaded);
  const source = useStore((s) => s.source);
  const dest = useStore((s) => s.dest);
  const job = useStore((s) => s.job);
  const caps = useStore((s) => s.caps);
  const capsMeta = useStore((s) => s.capsMeta);
  const settings = useStore((s) => s.settings);
  const setDestination = useStore((s) => s.setDestination);
  const setQuality = useStore((s) => s.setQuality);
  const startConversion = useStore((s) => s.startConversion);
  const openPicker = useStore((s) => s.openPicker);

  const running = !!job && (job.status === 'queued' || job.status === 'converting');
  const sourceId = uploaded ? uploaded.formatId : source;
  const engine = sourceId && dest ? caps[sourceId]?.[dest] : undefined;
  const targets = sourceId ? Object.keys(caps[sourceId] || {}) : [];
  const plan = sourceId && dest ? capsMeta[sourceId]?.[dest] : undefined;
  const limitations = plan ? [...new Set(plan.steps.flatMap((s) => s.limitations || []))].slice(0, 3) : [];

  return (
    <aside className="panel right-panel glass">
      <div className="panel-head">
        <span className="panel-title">DESTINATION</span>
        {engine && <span className="engine-pill">{ENGINE_LABEL[engine] || engine}</span>}
      </div>

      {uploaded ? (
        <>
          <div className="field">
            <label className="section-label" htmlFor="dest-select">
              CONVERT TO · {targets.length} FORMATS
            </label>
            <div className="select-wrap">
              <select
                id="dest-select"
                className="select"
                value={dest ?? ''}
                disabled={running || targets.length === 0}
                onChange={(e) => setDestination(e.target.value || null)}
              >
                <option value="">{targets.length ? 'Select a format…' : 'No targets available'}</option>
                {groupTargets(targets).map((g) => (
                  <optgroup key={g.category} label={CATEGORY_MAP[g.category].name}>
                    {g.items.map((t) => (
                      <option key={t} value={t}>
                        {FORMATS[t].label} — {FORMATS[t].name}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>
            {targets.length > 0 ? (
              <TargetGroups targets={targets} dest={dest} disabled={running} onPick={(t) => setDestination(t)} />
            ) : (
              <div className="panel-note warn">
                No conversion engine is available for {FORMATS[uploaded.formatId].label} on this system. Legacy Word/PowerPoint, RAR, 7Z and ISO files need LibreOffice or 7-Zip installed.
              </div>
            )}
            {dest && (
              <div className="pair">
                <FormatBadge id={uploaded.formatId} size={30} />
                <span className="pair-label">{FORMATS[uploaded.formatId].label}</span>
                <span className="pair-arrow">
                  <IconArrowRight size={14} />
                </span>
                <FormatBadge id={dest} size={30} />
                <span className="pair-label">{FORMATS[dest].label}</span>
                {plan && !plan.direct && <span className="plan-via">via {plan.steps.slice(0, -1).map((s) => FORMATS[s.to]?.label || s.to.toUpperCase()).join(' → ')}</span>}
              </div>
            )}
            {limitations.length > 0 && (
              <div className="limit-list">
                {limitations.map((l) => (
                  <div key={l} className="limit-item">
                    {l}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="field">
            <div className="section-label">CONVERSION QUALITY</div>
            <div className="segmented" role="group" aria-label="Conversion quality">
              {QUALITIES.map((q) => (
                <button
                  key={q.id}
                  className={`seg-btn ${settings.quality === q.id ? 'active' : ''}`}
                  disabled={running}
                  onClick={() => setQuality(q.id)}
                  title={q.hint}
                >
                  {q.label}
                </button>
              ))}
            </div>
            <div className="field-hint">{QUALITIES.find((q) => q.id === settings.quality)?.hint}</div>
          </div>

          {dest && <OptionsPanel sourceId={uploaded.formatId} dest={dest} />}

          <div className="right-actions">
            <button className="btn primary wide" disabled={!dest || running} onClick={startConversion}>
              {running ? 'Converting…' : dest ? `Convert to ${FORMATS[dest].label}` : 'Select a destination'}
            </button>
            {dest && !running && <div className="field-hint center">Picking a format in the galaxy starts the conversion automatically.</div>}
          </div>
        </>
      ) : source && dest ? (
        <>
          <div className="pair large">
            <FormatBadge id={source} size={36} />
            <span className="pair-label">{FORMATS[source].label}</span>
            <span className="pair-arrow">
              <IconArrowRight size={16} />
            </span>
            <FormatBadge id={dest} size={36} />
            <span className="pair-label">{FORMATS[dest].label}</span>
          </div>
          <div className="panel-note">
            {plan
              ? plan.direct
                ? `Direct conversion. Engine: ${ENGINE_LABEL[engine || ''] || engine}. Upload a file to run it.`
                : `Conversion path: ${[source, ...plan.steps.map((s) => s.to)].map((f) => FORMATS[f]?.label || f.toUpperCase()).join(' → ')}. Upload a file to run it.`
              : `${FORMATS[source].label} → ${FORMATS[dest].label} is not supported. Pick another pair.`}
          </div>
          <div className="field">
            <div className="section-label">CONVERSION QUALITY</div>
            <div className="segmented" role="group" aria-label="Conversion quality">
              {QUALITIES.map((q) => (
                <button key={q.id} className={`seg-btn ${settings.quality === q.id ? 'active' : ''}`} onClick={() => setQuality(q.id)} title={q.hint}>
                  {q.label}
                </button>
              ))}
            </div>
          </div>
          <button className="btn primary wide" disabled={!engine} onClick={openPicker}>
            Upload file to convert
          </button>
        </>
      ) : source ? (
        <>
          <div className="field">
            <div className="section-label">SUPPORTED TARGETS · {targets.length}</div>
            {targets.length > 0 ? (
              <TargetGroups targets={targets} dest={dest} onPick={(t) => setDestination(t)} />
            ) : (
              <div className="panel-note warn">No conversion engine is available for {FORMATS[source].label} on this system.</div>
            )}
            <div className="field-hint">Pick a target here, or click a highlighted format in the galaxy.</div>
          </div>
        </>
      ) : (
        <div className="panel-empty">
          <div className="empty-orb small" aria-hidden="true" />
          <div className="empty-title">Destination</div>
          <div className="empty-text">Upload a file to detect its format, then choose where to convert it.</div>
          <button className="btn ghost small" onClick={openPicker}>
            Choose a file
          </button>
        </div>
      )}

      {uploaded && source && targets.length > 0 && (
        <div className="panel-foot">
          {FORMATS[source].label} · {CATEGORY_MAP[FORMATS[source].category].name} · {targets.length} targets
          {plan ? ` · ${plan.steps.length} step${plan.steps.length > 1 ? 's' : ''}` : ''}
        </div>
      )}
    </aside>
  );
}
