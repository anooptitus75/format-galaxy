import { useEffect, useRef } from 'react';
import Drawers from './components/Drawers';
import BottomBar from './components/BottomBar';
import CorePanel from './components/CorePanel';
import Fallback2D from './components/Fallback2D';
import Galaxy from './components/Galaxy';
import LeftPanel from './components/LeftPanel';
import RightPanel from './components/RightPanel';
import TopBar from './components/TopBar';
import { IconUpload } from './components/ui';
import { useIs2D, useStore } from './store';

export default function App() {
  const init = useStore((s) => s.init);
  const is2D = useIs2D();
  const dragActive = useStore((s) => s.dragActive);
  const pickerOpen = useStore((s) => s.pickerOpen);
  const closePicker = useStore((s) => s.closePicker);
  const acceptFile = useStore((s) => s.acceptFile);
  const toast = useStore((s) => s.toast);
  const focused = useStore((s) => s.focus !== null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);

  useEffect(() => {
    init();
  }, [init]);

  useEffect(() => {
    if (pickerOpen && fileInputRef.current) {
      fileInputRef.current.value = '';
      fileInputRef.current.click();
    }
  }, [pickerOpen]);

  useEffect(() => {
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types || []).includes('Files');
    const onEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth.current += 1;
      useStore.getState().setDragActive(true);
    };
    const onOver = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    };
    const onLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      if (dragDepth.current === 0) useStore.getState().setDragActive(false);
    };
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth.current = 0;
      useStore.getState().setDragActive(false);
      const f = e.dataTransfer?.files?.[0];
      if (f) useStore.getState().acceptFile(f);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        const s = useStore.getState();
        if (s.panel) s.setPanel(null);
        else s.clearFocus();
      }
    };
    window.addEventListener('dragenter', onEnter);
    window.addEventListener('dragover', onOver);
    window.addEventListener('dragleave', onLeave);
    window.addEventListener('drop', onDrop);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('dragenter', onEnter);
      window.removeEventListener('dragover', onOver);
      window.removeEventListener('dragleave', onLeave);
      window.removeEventListener('drop', onDrop);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  return (
    <div className={`app ${is2D ? 'mode-2d' : 'mode-3d'}`}>
      <div className="scene-backdrop" aria-hidden="true" />
      {!is2D && <Galaxy />}
      <div className="vignette" aria-hidden="true" />

      <div className="app-content">
        <TopBar />
        {is2D ? (
          <Fallback2D />
        ) : (
          <div className={`core-hud ${focused ? 'docked' : ''}`}>
            <CorePanel />
          </div>
        )}
        <LeftPanel />
        <RightPanel />
        <BottomBar />
        <Drawers />
      </div>

      <input
        ref={fileInputRef}
        type="file"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          closePicker();
          if (f) acceptFile(f);
        }}
      />

      {toast && (
        <div key={toast.id} className={`toast glass-strong ${toast.kind}`} role="status">
          <span className="toast-dot" />
          <span>{toast.text}</span>
        </div>
      )}

      {dragActive && (
        <div className="drop-overlay">
          <div className="drop-overlay-inner">
            <span className="drop-overlay-icon">
              <IconUpload size={30} />
            </span>
            <div className="drop-overlay-title">RELEASE TO UPLOAD</div>
            <div className="drop-overlay-sub">The core will detect the format automatically</div>
          </div>
        </div>
      )}
    </div>
  );
}
