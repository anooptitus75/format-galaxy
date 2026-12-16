import { create } from 'zustand';
import { FORMATS, type CategoryId } from './data/formats';
import { extensionOf } from './lib/format';

export type Quality = 'high' | 'balanced' | 'small';
export type ViewMode = 'auto' | '3d' | '2d';
export type JobStatus = 'queued' | 'converting' | 'done' | 'error' | 'cancelled';
export type OcrMode = 'auto' | 'on' | 'off';

export interface UploadedFile {
  file: File;
  name: string;
  size: number;
  mime: string;
  formatId: string;
}

export interface Job {
  id: string;
  clientId: string;
  fileName: string;
  from: string;
  to: string;
  status: JobStatus;
  progress: number;
  message?: string;
  error?: string;
  outName?: string;
  sizeOut?: number;
  sizeIn: number;
  quality: Quality;
  createdAt: number;
  finishedAt?: number;
  downloadUrl?: string;
  notes?: string[];
  steps?: { from: string; to: string; engine: string; lossy?: boolean }[];
}

export interface Settings {
  quality: Quality;
  viewMode: ViewMode;
}

export interface ConvertOptions {
  pages?: string;
  dpi?: string;
  ocr?: OcrMode;
  password?: string;
  width?: string;
  height?: string;
  fps?: string;
  bitrate?: string;
  sheet?: string;
}

export interface HistoryEntry {
  fileName: string;
  from: string;
  to: string;
  outName: string;
  sizeOut: number;
  sizeIn: number;
  at: number;
  quality: Quality;
}

export type Focus = { key: string; distance: number; nonce: number } | null;

export interface Toast {
  id: number;
  text: string;
  kind: 'info' | 'error' | 'success';
}

type Caps = Record<string, Record<string, string>>;
export interface PlanStep {
  from: string;
  to: string;
  engine: string;
  adapter?: string;
  lossy?: boolean;
  loss?: number;
  limitations?: string[];
}
export interface PairPlan {
  from: string;
  to: string;
  direct: boolean;
  totalLoss: number;
  steps: PlanStep[];
}
type CapsMeta = Record<string, Record<string, PairPlan>>;

interface State {
  caps: Caps;
  capsMeta: CapsMeta;
  capsLoaded: boolean;
  uploaded: UploadedFile | null;
  source: string | null;
  dest: string | null;
  job: Job | null;
  queue: Job[];
  history: HistoryEntry[];
  focus: Focus;
  settings: Settings;
  options: ConvertOptions;
  systemReducedMotion: boolean;
  search: string;
  panel: 'history' | 'settings' | null;
  toast: Toast | null;
  dragActive: boolean;
  pickerOpen: boolean;

  init: () => void;
  focusCategory: (id: CategoryId) => void;
  focusFormat: (id: string) => void;
  clearFocus: () => void;
  acceptFile: (file: File) => void;
  selectFormat: (id: string) => void;
  setDestination: (id: string | null) => void;
  startConversion: () => void;
  cancelJob: () => void;
  resetAll: () => void;
  setQuality: (q: Quality) => void;
  setViewMode: (v: ViewMode) => void;
  setOption: <K extends keyof ConvertOptions>(key: K, value: ConvertOptions[K]) => void;
  setSearch: (s: string) => void;
  setPanel: (p: State['panel']) => void;
  setDragActive: (b: boolean) => void;
  pushToast: (text: string, kind?: Toast['kind']) => void;
  clearHistory: () => void;
  openPicker: () => void;
  closePicker: () => void;
}

const HISTORY_KEY = 'fg.history.v1';
const SETTINGS_KEY = 'fg.settings.v1';

function loadHistory(): HistoryEntry[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed && ['high', 'balanced', 'small'].includes(parsed.quality) && ['auto', '3d', '2d'].includes(parsed.viewMode)) {
      return { quality: parsed.quality, viewMode: parsed.viewMode };
    }
  } catch {
    /* ignore */
  }
  return { quality: 'balanced', viewMode: 'auto' };
}

function persistHistory(h: HistoryEntry[]) {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(h));
  } catch {
    /* ignore */
  }
}

function persistSettings(s: Settings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {
    /* ignore */
  }
}

function buildQuery(dest: string, quality: Quality, options: ConvertOptions): string {
  const params = new URLSearchParams();
  params.set('to', dest);
  params.set('quality', quality);
  for (const [k, v] of Object.entries(options)) {
    if (v === undefined || v === null) continue;
    const s = String(v).trim();
    if (!s) continue;
    params.set(k, s);
  }
  return params.toString();
}

let toastId = 0;
let uploadFocusTimer: ReturnType<typeof setTimeout> | null = null;
let convertDelayTimer: ReturnType<typeof setTimeout> | null = null;

export const useStore = create<State>((set, get) => ({
  caps: {},
  capsMeta: {},
  capsLoaded: false,
  uploaded: null,
  source: null,
  dest: null,
  job: null,
  queue: [],
  history: [],
  focus: null,
  settings: { quality: 'balanced', viewMode: 'auto' },
  options: {},
  systemReducedMotion: false,
  search: '',
  panel: null,
  toast: null,
  dragActive: false,
  pickerOpen: false,

  init: () => {
    set({ history: loadHistory(), settings: loadSettings() });
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const apply = () => set({ systemReducedMotion: mq.matches });
    apply();
    mq.addEventListener?.('change', apply);
    fetch('/api/capabilities?details=1')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('Capabilities unavailable'))))
      .then((data) => set({ caps: data.caps || {}, capsMeta: data.meta || {}, capsLoaded: true }))
      .catch(() => {
        set({ capsLoaded: true });
        get().pushToast('Conversion server is offline. Start it with "npm run dev".', 'error');
      });
  },

  focusCategory: (id) => set({ focus: { key: `cat:${id}`, distance: 7.2, nonce: Date.now() } }),
  focusFormat: (id) => set({ focus: { key: `fmt:${id}`, distance: 6.6, nonce: Date.now() } }),
  clearFocus: () => set({ focus: null }),

  acceptFile: (file) => {
    const s = get();
    if (s.job && (s.job.status === 'queued' || s.job.status === 'converting')) {
      s.pushToast('A conversion is in progress. Wait for it to finish first.', 'info');
      return;
    }
    const ext = extensionOf(file.name);
    const formatId = FORMATS[ext] ? ext : null;
    if (!formatId) {
      s.pushToast(`Format not detected for "${file.name}".`, 'error');
      return;
    }
    if (convertDelayTimer) clearTimeout(convertDelayTimer);
    if (uploadFocusTimer) clearTimeout(uploadFocusTimer);
    set({
      uploaded: { file, name: file.name, size: file.size, mime: file.type || 'application/octet-stream', formatId },
      source: formatId,
      dest: null,
      job: null,
      options: {},
      focus: { key: `fmt:${formatId}`, distance: 6.8, nonce: Date.now() },
    });
    const targetCount = Object.keys(s.caps[formatId] || {}).length;
    if (s.capsLoaded && targetCount === 0) {
      s.pushToast(`${FORMATS[formatId].label} cannot be converted on this system. No engine is available for this source format.`, 'error');
    } else {
      s.pushToast(`${FORMATS[formatId].label} detected. ${targetCount} destination formats are available.`, 'info');
    }
    uploadFocusTimer = setTimeout(() => {
      const cur = get();
      if (cur.uploaded?.file === file && cur.source === formatId && !cur.dest && !cur.job) {
        set({ focus: null });
      }
    }, 2400);
  },

  selectFormat: (id) => {
    const s = get();
    if (!FORMATS[id]) return;
    if (s.job && (s.job.status === 'queued' || s.job.status === 'converting')) {
      s.pushToast('Conversion in progress…', 'info');
      return;
    }
    if (s.uploaded) {
      if (id === s.uploaded.formatId) {
        s.pushToast(`${FORMATS[id].label} is the source format. Pick a different destination.`, 'info');
        return;
      }
      const targets = s.caps[s.uploaded.formatId] || {};
      if (!targets[id]) {
        s.pushToast(`${FORMATS[s.uploaded.formatId].label} → ${FORMATS[id].label} is not supported. Pick a highlighted format.`, 'error');
        return;
      }
      s.setDestination(id);
      return;
    }
    // explore mode: pick a pair of formats
    if (!s.source) {
      set({ source: id, dest: null });
      return;
    }
    if (id === s.source) {
      set({ source: null, dest: null });
      return;
    }
    if (id === s.dest) {
      set({ dest: null });
      return;
    }
    set({ dest: id });
  },

  setDestination: (id) => {
    if (convertDelayTimer) clearTimeout(convertDelayTimer);
    if (!id) {
      set({ dest: null });
      return;
    }
    set({ dest: id });
    const s = get();
    if (s.uploaded && s.caps[s.uploaded.formatId]?.[id]) {
      set({ focus: { key: `fmt:${id}`, distance: 6.8, nonce: Date.now() } });
      convertDelayTimer = setTimeout(() => {
        const cur = get();
        if (cur.dest === id && cur.uploaded && (!cur.job || cur.job.status === 'done' || cur.job.status === 'error' || cur.job.status === 'cancelled')) {
          get().startConversion();
        }
      }, 800);
    }
  },

  startConversion: () => {
    const s = get();
    const { uploaded, dest, settings, options } = s;
    if (!uploaded || !dest) return;
    if (s.job && (s.job.status === 'queued' || s.job.status === 'converting')) return;
    if (!s.caps[uploaded.formatId]?.[dest]) {
      s.pushToast(`${FORMATS[uploaded.formatId].label} → ${FORMATS[dest].label} is not supported.`, 'error');
      return;
    }
    const clientId = `job-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const initial: Job = {
      id: '',
      clientId,
      fileName: uploaded.name,
      from: uploaded.formatId,
      to: dest,
      status: 'queued',
      progress: 0,
      message: 'Uploading',
      sizeIn: uploaded.size,
      quality: settings.quality,
      createdAt: Date.now(),
    };
    set({ job: initial, queue: [initial, ...s.queue].slice(0, 24) });

    const update = (patch: Partial<Job>) => {
      const cur = get().job;
      if (!cur || cur.clientId !== clientId) return;
      const next = { ...cur, ...patch };
      set({ job: next, queue: get().queue.map((q) => (q.clientId === clientId ? next : q)) });
    };

    const fail = (message: string) => {
      update({ status: 'error', error: message, message, finishedAt: Date.now() });
      get().pushToast(message, 'error');
    };

    fetch(`/api/convert?${buildQuery(dest, settings.quality, options)}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-File-Name': encodeURIComponent(uploaded.name),
      },
      body: uploaded.file,
    })
      .then(async (r) => {
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data.error || `Server error ${r.status}`);
        return data.jobId as string;
      })
      .then((jobId) => {
        update({ id: jobId, status: 'queued', message: 'Queued', progress: 1 });
        const poll = async () => {
          const cur = get().job;
          if (!cur || cur.clientId !== clientId) return;
          try {
            const r = await fetch(`/api/jobs/${jobId}`);
            if (!r.ok) throw new Error('Job status unavailable');
            const j = await r.json();
            if (j.status === 'done') {
              update({
                status: 'done',
                progress: 100,
                message: 'Complete',
                outName: j.outName,
                sizeOut: j.sizeOut,
                finishedAt: j.finishedAt || Date.now(),
                downloadUrl: `/api/jobs/${jobId}/file`,
                notes: j.notes || [],
                steps: j.steps || [],
              });
              const entry: HistoryEntry = {
                fileName: uploaded.name,
                from: uploaded.formatId,
                to: dest,
                outName: j.outName,
                sizeOut: j.sizeOut,
                sizeIn: uploaded.size,
                at: Date.now(),
                quality: settings.quality,
              };
              const history = [entry, ...get().history].slice(0, 40);
              set({ history });
              persistHistory(history);
              get().pushToast(`Converted to ${FORMATS[dest].label}`, 'success');
            } else if (j.status === 'error') {
              fail(j.error || 'Conversion failed');
            } else if (j.status === 'cancelled') {
              update({ status: 'cancelled', error: j.error || 'Conversion cancelled.', message: 'Cancelled', finishedAt: Date.now() });
            } else {
              update({
                status: j.status === 'converting' ? 'converting' : 'queued',
                progress: Math.max(1, j.progress || 0),
                message: j.message || (j.status === 'queued' ? 'Queued' : 'Converting'),
                steps: j.plan || undefined,
              });
              setTimeout(poll, j.status === 'queued' ? 450 : 280);
            }
          } catch (e) {
            fail(e instanceof Error ? e.message : 'Connection lost');
          }
        };
        poll();
      })
      .catch((e) => fail(e instanceof Error ? e.message : 'Conversion request failed'));
  },

  cancelJob: () => {
    const job = get().job;
    if (!job || !job.id || (job.status !== 'queued' && job.status !== 'converting')) return;
    fetch(`/api/jobs/${job.id}/cancel`, { method: 'POST' }).catch(() => {
      /* ignore */
    });
  },

  resetAll: () => {
    if (convertDelayTimer) clearTimeout(convertDelayTimer);
    const s = get();
    if (s.job && (s.job.status === 'queued' || s.job.status === 'converting')) {
      s.pushToast('Wait for the conversion to finish before starting a new file.', 'info');
      return;
    }
    set({ uploaded: null, source: null, dest: null, job: null, focus: null, search: '', options: {} });
  },

  setQuality: (quality) => {
    const settings = { ...get().settings, quality };
    set({ settings });
    persistSettings(settings);
  },

  setViewMode: (viewMode) => {
    const settings = { ...get().settings, viewMode };
    set({ settings });
    persistSettings(settings);
  },

  setOption: (key, value) => set({ options: { ...get().options, [key]: value } }),

  setSearch: (search) => set({ search }),
  setPanel: (panel) => set({ panel }),
  setDragActive: (dragActive) => set({ dragActive }),

  pushToast: (text, kind = 'info') => {
    const id = ++toastId;
    set({ toast: { id, text, kind } });
    setTimeout(() => {
      if (get().toast?.id === id) set({ toast: null });
    }, 4200);
  },

  clearHistory: () => {
    set({ history: [] });
    persistHistory([]);
  },

  openPicker: () => set({ pickerOpen: true }),
  closePicker: () => set({ pickerOpen: false }),
}));

export const useIs2D = () =>
  useStore((s) => s.settings.viewMode === '2d' || (s.settings.viewMode === 'auto' && s.systemReducedMotion));
