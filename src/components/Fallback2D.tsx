import { CATEGORIES, CATEGORY_MAP, FORMATS } from '../data/formats';
import { useStore } from '../store';
import CorePanel from './CorePanel';
import { FormatBadge, IconArrowRight } from './ui';

export default function Fallback2D() {
  const source = useStore((s) => s.source);
  const dest = useStore((s) => s.dest);
  const uploaded = useStore((s) => s.uploaded);
  const search = useStore((s) => s.search);
  const selectFormat = useStore((s) => s.selectFormat);
  const caps = useStore((s) => s.caps);

  const q = search.trim().toLowerCase();

  return (
    <div className="fallback2d">
      <section className="fb-core glass">
        <CorePanel inline />
        {source && dest && (
          <div className="fb-pair">
            <FormatBadge id={source} size={26} />
            <span>{FORMATS[source].label}</span>
            <IconArrowRight size={13} />
            <FormatBadge id={dest} size={26} />
            <span>{FORMATS[dest].label}</span>
          </div>
        )}
        <div className="fb-mode-note">2D layout · reduced motion friendly</div>
      </section>

      <div className="fb-grid">
        {CATEGORIES.map((cat) => (
          <section key={cat.id} className="fb-cat glass" style={{ borderColor: `${cat.accent}33` }}>
            <header className="fb-cat-head">
              <span className="fb-dot" style={{ background: cat.accent }} />
              <span className="fb-cat-name">{cat.name}</span>
              <span className="fb-cat-count">{cat.formats.length}</span>
            </header>
            <div className="fb-chips">
              {cat.formats.map((fid) => {
                const fmt = FORMATS[fid];
                let dim = false;
                if (q && !`${fmt.label} ${fmt.name} ${cat.name} ${fmt.category}`.toLowerCase().includes(q)) dim = true;
                if (!q && uploaded && uploaded.formatId !== fid) dim = !caps[uploaded.formatId]?.[fid];
                const cls = `fb-chip ${source === fid ? 'source' : ''} ${dest === fid ? 'dest' : ''} ${dim ? 'dim' : ''}`;
                return (
                  <button
                    key={fid}
                    className={cls}
                    onClick={() => selectFormat(fid)}
                    style={{ ['--chip-accent' as string]: cat.accent }}
                    title={`${fmt.label} — ${fmt.name} · ${CATEGORY_MAP[fmt.category].name}`}
                  >
                    <FormatBadge id={fid} size={28} />
                    <span className="fb-chip-label">{fmt.label}</span>
                  </button>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
