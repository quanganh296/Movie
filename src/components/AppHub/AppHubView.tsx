import React, { useMemo, useState } from 'react';
import {
  AppWindow,
  Edit3,
  ExternalLink,
  Pin,
  PinOff,
  Play,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import type { AppCategory, AppSettings, ExternalApp } from '../../types';
import { EmbeddedAppViewer } from './EmbeddedAppViewer';
import { getFaviconUrl } from '../../utils/mediaUtils';

interface AppHubViewProps {
  apps: ExternalApp[];
  openedApp: ExternalApp | null;
  settings: AppSettings;
  onOpenApp: (app: ExternalApp) => void;
  onCloseOpenedApp: () => void;
  onOpenAddApp: () => void;
  onEditApp: (app: ExternalApp) => void;
  onTogglePinApp: (app: ExternalApp) => void;
  onDeleteApp: (appId: string) => void;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
}

const CATEGORIES: { id: AppCategory | 'all'; label: string }[] = [
  { id: 'all', label: 'Tất cả' },
  { id: 'streaming', label: 'Xem phim' },
  { id: 'anime', label: 'Anime' },
  { id: 'tv', label: 'Truyền hình / IPTV' },
  { id: 'learning', label: 'Học ngoại ngữ' },
  { id: 'custom', label: 'Tùy chỉnh' },
];

export const AppHubView: React.FC<AppHubViewProps> = ({
  apps,
  openedApp,
  settings,
  onOpenApp,
  onCloseOpenedApp,
  onOpenAddApp,
  onEditApp,
  onTogglePinApp,
  onDeleteApp,
  onUpdateSettings,
}) => {
  const [category, setCategory] = useState<AppCategory | 'all'>('all');
  const [search, setSearch] = useState('');

  const filteredApps = useMemo(() => {
    const q = search.trim().toLowerCase();
    return apps
      .filter((a) => (category === 'all' ? true : a.category === category))
      .filter((a) =>
        !q
          ? true
          : a.name.toLowerCase().includes(q) ||
            a.url.toLowerCase().includes(q) ||
            (a.description || '').toLowerCase().includes(q)
      )
      .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
  }, [apps, category, search]);

  if (openedApp) {
    return (
      <EmbeddedAppViewer
        app={openedApp}
        settings={settings}
        onUpdateSettings={onUpdateSettings}
        onBack={onCloseOpenedApp}
      />
    );
  }

  return (
    <div className="space-y-5 pb-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-white flex items-center gap-2">
            <AppWindow className="w-6 h-6 text-violet-400" />
            Kho Ứng Dụng Tích Hợp
          </h1>
          <p className="text-xs sm:text-sm text-slate-400 mt-0.5">
            Thêm bất kỳ ứng dụng, trang web xem phim, Anime hay kênh IPTV nào vào CineFlow và bật
            thanh dịch lời thoại nổi ngay khi xem.
          </p>
        </div>

        <button
          onClick={onOpenAddApp}
          className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 font-extrabold text-xs sm:text-sm flex items-center justify-center gap-1.5 shadow-lg shadow-amber-500/20 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Thêm ứng dụng vào App
        </button>
      </div>

      {/* Filters & Search */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
          {CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              onClick={() => setCategory(cat.id)}
              className={`shrink-0 px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                category === cat.id
                  ? 'bg-violet-500 text-white shadow'
                  : 'bg-[#0d111b] text-slate-400 hover:text-white border border-white/8'
              }`}
            >
              {cat.label}
            </button>
          ))}
        </div>

        <div className="relative sm:w-64">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm ứng dụng..."
            className="w-full pl-9 pr-3 py-2 rounded-xl bg-[#0d111b] border border-white/10 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-violet-500"
          />
        </div>
      </div>

      {/* App Cards Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {filteredApps.map((app) => {
          const favicon = app.iconUrl || getFaviconUrl(app.url);
          return (
            <div
              key={app.id}
              className="group p-4 rounded-2xl bg-[#0e1320] hover:bg-[#131a2c] border border-white/8 hover:border-violet-500/40 transition flex flex-col justify-between gap-4 shadow-lg"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className="w-12 h-12 rounded-2xl flex items-center justify-center text-2xl shrink-0 border border-white/10 overflow-hidden"
                    style={{ backgroundColor: `${app.accentColor}22` }}
                  >
                    {favicon ? (
                      <img
                        src={favicon}
                        alt={app.name}
                        className="w-7 h-7 object-contain"
                        onError={(e) => {
                          e.currentTarget.style.display = 'none';
                        }}
                      />
                    ) : null}
                    <span className={favicon ? 'hidden' : ''}>{app.iconEmoji}</span>
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <h3 className="text-base font-extrabold text-white truncate">{app.name}</h3>
                      {app.pinned && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[10px] font-bold">
                          Ghim
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-400 truncate">{app.url}</p>
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    onClick={() => onTogglePinApp(app)}
                    className="p-1.5 rounded-lg hover:bg-white/10 text-slate-400 hover:text-amber-300 cursor-pointer"
                    title={app.pinned ? 'Bỏ ghim khỏi Trang chủ' : 'Ghim ra Trang chủ'}
                  >
                    {app.pinned ? <PinOff className="w-3.5 h-3.5" /> : <Pin className="w-3.5 h-3.5" />}
                  </button>
                  <button
                    onClick={() => onEditApp(app)}
                    className="p-1.5 rounded-lg hover:bg-white/10 text-slate-400 hover:text-white cursor-pointer"
                    title="Chỉnh sửa"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => onDeleteApp(app.id)}
                    className="p-1.5 rounded-lg hover:bg-rose-500/20 text-slate-500 hover:text-rose-400 cursor-pointer"
                    title="Xóa ứng dụng"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {app.description && (
                <p className="text-xs text-slate-400 leading-relaxed line-clamp-2">
                  {app.description}
                </p>
              )}

              <div className="flex items-center gap-2 pt-2 border-t border-white/6">
                <button
                  onClick={() => onOpenApp(app)}
                  className="flex-1 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs flex items-center justify-center gap-1.5 transition cursor-pointer"
                >
                  {app.launchMode === 'embed' ? (
                    <>
                      <Play className="w-3.5 h-3.5 fill-slate-950" />
                      Mở trong CineFlow
                    </>
                  ) : (
                    <>
                      <ExternalLink className="w-3.5 h-3.5" />
                      Mở ứng dụng
                    </>
                  )}
                </button>
                <button
                  onClick={() => {
                    if (window.electronAPI?.openExternal) {
                      window.electronAPI.openExternal(app.url);
                    } else {
                      window.open(app.url, '_blank', 'noopener,noreferrer');
                    }
                  }}
                  className="p-2 rounded-xl bg-white/8 hover:bg-white/15 text-slate-300 cursor-pointer"
                  title="Mở tab ngoài"
                >
                  <ExternalLink className="w-4 h-4" />
                </button>
              </div>
            </div>
          );
        })}

        {/* Add Card */}
        <button
          onClick={onOpenAddApp}
          className="min-h-[175px] rounded-2xl border-2 border-dashed border-white/12 hover:border-amber-500/50 bg-white/[0.015] hover:bg-amber-500/5 flex flex-col items-center justify-center gap-2 p-6 text-slate-400 hover:text-amber-300 transition cursor-pointer"
        >
          <div className="w-12 h-12 rounded-2xl bg-white/5 flex items-center justify-center">
            <Plus className="w-6 h-6" />
          </div>
          <span className="text-sm font-bold">Thêm ứng dụng / trang phim mới</span>
          <span className="text-xs text-slate-500 text-center">
            Hỗ trợ YouTube, Netflix, Anime, Web phim, IPTV...
          </span>
        </button>
      </div>
    </div>
  );
};
