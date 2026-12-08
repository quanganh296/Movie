import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ExternalLink,
  Globe,
  Info,
  RotateCw,
  Subtitles,
} from 'lucide-react';
import type { AppSettings, ExternalApp } from '../../types';
import { FloatingCaptionBar } from '../Player/FloatingCaptionBar';
import { normalizeUrl } from '../../utils/mediaUtils';

interface EmbeddedAppViewerProps {
  app: ExternalApp;
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onBack: () => void;
}

export const EmbeddedAppViewer: React.FC<EmbeddedAppViewerProps> = ({
  app,
  settings,
  onUpdateSettings,
  onBack,
}) => {
  const isElectron = Boolean(window.electronAPI?.isElectron);
  const [currentUrl, setCurrentUrl] = useState(app.url);
  const [addressDraft, setAddressDraft] = useState(app.url);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [showFloatingCaption, setShowFloatingCaption] = useState(true);
  const webviewContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setCurrentUrl(app.url);
    setAddressDraft(app.url);
  }, [app.id, app.url]);

  // Mount native Electron <webview> cleanly without TypeScript JSX intrinsic errors
  useEffect(() => {
    if (!isElectron || !webviewContainerRef.current) return;
    const container = webviewContainerRef.current;
    container.innerHTML = '';

    const wv = document.createElement('webview');
    wv.setAttribute('src', currentUrl);
    wv.setAttribute('partition', 'persist:cineflow_apps');
    wv.setAttribute('allowpopups', 'true');
    wv.style.width = '100%';
    wv.style.height = '100%';
    wv.style.border = '0';
    wv.style.background = '#000';

    const onNavigate = (e: any) => {
      if (e?.url) setAddressDraft(e.url);
    };
    wv.addEventListener('did-navigate', onNavigate);
    wv.addEventListener('did-navigate-in-page', onNavigate);

    container.appendChild(wv);

    return () => {
      wv.removeEventListener('did-navigate', onNavigate);
      wv.removeEventListener('did-navigate-in-page', onNavigate);
      container.innerHTML = '';
    };
  }, [isElectron, currentUrl, reloadNonce]);

  const handleOpenExternal = () => {
    if (window.electronAPI?.openExternal) {
      window.electronAPI.openExternal(currentUrl);
    } else {
      window.open(currentUrl, '_blank', 'noopener,noreferrer');
    }
  };

  const handleNavigateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const normalized = normalizeUrl(addressDraft);
    if (!normalized) return;
    setCurrentUrl(normalized);
  };

  return (
    <div className="flex flex-col h-[calc(100vh-5.5rem)] md:h-[calc(100vh-2rem)] bg-[#0b0f1a] border border-white/10 rounded-2xl overflow-hidden shadow-2xl">
      {/* Mini App Toolbar */}
      <div className="flex flex-wrap items-center gap-2 px-3 py-2.5 bg-[#111726] border-b border-white/10">
        <button
          onClick={onBack}
          className="px-2.5 py-1.5 rounded-xl bg-white/8 hover:bg-white/15 text-xs font-bold text-slate-200 flex items-center gap-1.5 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span className="hidden sm:inline">Kho App</span>
        </button>

        <div className="flex items-center gap-1.5 text-xs font-bold text-white shrink-0">
          <span>{app.iconEmoji}</span>
          <span className="hidden sm:inline">{app.name}</span>
        </div>

        <form onSubmit={handleNavigateSubmit} className="flex-1 min-w-[160px] flex items-center gap-1.5">
          <div className="relative flex-1">
            <Globe className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={addressDraft}
              onChange={(e) => setAddressDraft(e.target.value)}
              className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-slate-950 border border-white/10 text-xs text-slate-200 focus:outline-none focus:border-amber-500/60"
            />
          </div>
          <button
            type="button"
            onClick={() => setReloadNonce((n) => n + 1)}
            className="p-1.5 rounded-xl bg-white/8 hover:bg-white/15 text-slate-300 cursor-pointer"
            title="Tải lại"
          >
            <RotateCw className="w-4 h-4" />
          </button>
        </form>

        <button
          onClick={() => setShowFloatingCaption((v) => !v)}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
            showFloatingCaption
              ? 'bg-amber-500/20 border-amber-500/45 text-amber-300'
              : 'bg-white/8 border-white/10 text-slate-300 hover:bg-white/15'
          }`}
          title="Bật/Tắt thanh dịch lời thoại nổi trên ứng dụng"
        >
          <Subtitles className="w-4 h-4" />
          <span className="hidden sm:inline">Dịch thoại nổi</span>
        </button>

        <button
          onClick={handleOpenExternal}
          className="p-1.5 sm:px-3 sm:py-1.5 rounded-xl bg-white/8 hover:bg-white/15 text-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          title="Mở bằng trình duyệt / ứng dụng ngoài"
        >
          <ExternalLink className="w-4 h-4" />
          <span className="hidden md:inline">Mở ngoài</span>
        </button>
      </div>

      {/* Helpful banner on Web/PWA mode since some sites like Netflix block browser iframes */}
      {!isElectron && (
        <div className="px-3.5 py-2 bg-violet-500/12 border-b border-violet-500/25 flex flex-wrap items-center justify-between gap-2 text-[11px] text-violet-200">
          <span className="flex items-center gap-1.5">
            <Info className="w-3.5 h-3.5 text-violet-400 shrink-0" />
            Một số trang như Netflix/YouTube chặn nhúng iframe trên trình duyệt Web. Chạy bằng bản{' '}
            <strong>CineFlow Desktop (Electron)</strong> để nhúng trực tiếp mọi trang, hoặc bấm{' '}
            <strong>Mở ngoài</strong>.
          </span>
          <button
            onClick={handleOpenExternal}
            className="px-2.5 py-1 rounded-lg bg-violet-500 hover:bg-violet-400 text-white font-bold cursor-pointer"
          >
            Mở cửa sổ ngoài ↗
          </button>
        </div>
      )}

      {/* Embedded Viewport */}
      <div className="flex-1 relative bg-black min-h-0">
        {isElectron ? (
          <div ref={webviewContainerRef} className="w-full h-full" />
        ) : (
          <iframe
            key={`${currentUrl}-${reloadNonce}`}
            src={currentUrl}
            title={app.name}
            className="w-full h-full border-0 bg-slate-950"
            allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
            allowFullScreen
          />
        )}
      </div>

      {/* Floating Live Caption & Translator Overlay */}
      {showFloatingCaption && (
        <FloatingCaptionBar
          settings={settings}
          onUpdateSettings={onUpdateSettings}
          onClose={() => setShowFloatingCaption(false)}
        />
      )}
    </div>
  );
};
