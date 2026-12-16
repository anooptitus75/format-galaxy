import { useEffect, useMemo, useRef, useState } from 'react';
import { CATEGORY_MAP, FORMAT_LIST } from '../data/formats';
import { useStore } from '../store';
import { FormatBadge, IconHistory, IconSearch, IconSettings, LogoMark } from './ui';

export default function TopBar() {
  const search = useStore((s) => s.search);
  const setSearch = useStore((s) => s.setSearch);
  const setPanel = useStore((s) => s.setPanel);
  const panel = useStore((s) => s.panel);
  const historyCount = useStore((s) => s.history.length);
  const uploaded = useStore((s) => s.uploaded);
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const results = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return [];
    const tokens = q.split(/\s+/);
    return FORMAT_LIST.filter((f) => {
      const hay = `${f.label} ${f.name} ${f.category} ${CATEGORY_MAP[f.category].name}`.toLowerCase();
      return tokens.every((t) => hay.includes(t));
    }).slice(0, 7);
  }, [search]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        inputRef.current?.focus();
        setOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const pick = (id: string) => {
    const s = useStore.getState();
    setOpen(false);
    setSearch('');
    s.focusFormat(id);
    if (!s.uploaded) s.selectFormat(id);
  };

  return (
    <header className="topbar glass">
      <div className="brand">
        <LogoMark size={32} />
        <div className="brand-text">
          <span className="brand-name">FORMAT GALAXY</span>
          <span className="brand-sub">UNIVERSAL CONVERSION STUDIO</span>
        </div>
      </div>

      <div className="search-wrap" ref={wrapRef}>
        <span className="search-icon">
          <IconSearch size={15} />
        </span>
        <input
          ref={inputRef}
          className="search-input"
          placeholder="Search formats…"
          value={search}
          spellCheck={false}
          onChange={(e) => {
            setSearch(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setOpen(false);
              inputRef.current?.blur();
            } else if (e.key === 'Enter' && results.length) {
              pick(results[0].id);
            }
          }}
          aria-label="Search formats"
        />
        <kbd className="search-kbd">Ctrl K</kbd>
        {open && search.trim() && (
          <div className="search-results glass-strong">
            {results.length === 0 && <div className="search-empty">No formats match “{search.trim()}”.</div>}
            {results.map((f) => (
              <button key={f.id} className="search-item" onClick={() => pick(f.id)}>
                <FormatBadge id={f.id} size={30} />
                <span className="search-item-text">
                  <span className="search-item-label">{f.label}</span>
                  <span className="search-item-name">{f.name}</span>
                </span>
                <span className="search-item-cat">{CATEGORY_MAP[f.category].name}</span>
              </button>
            ))}
            {uploaded && results.length > 0 && (
              <div className="search-note">A file is loaded — picking a format focuses it. Click its icon to convert to it.</div>
            )}
          </div>
        )}
      </div>

      <div className="top-actions">
        <button
          className={`icon-btn ${panel === 'history' ? 'active' : ''}`}
          onClick={() => setPanel(panel === 'history' ? null : 'history')}
          title="Conversion history"
        >
          <IconHistory size={16} />
          <span>History</span>
          {historyCount > 0 && <span className="count-badge">{historyCount}</span>}
        </button>
        <button
          className={`icon-btn ${panel === 'settings' ? 'active' : ''}`}
          onClick={() => setPanel(panel === 'settings' ? null : 'settings')}
          title="Settings"
        >
          <IconSettings size={16} />
          <span>Settings</span>
        </button>
      </div>
    </header>
  );
}
