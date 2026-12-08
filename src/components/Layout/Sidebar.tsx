import React from 'react';
import {
  Clapperboard,
  Film,
  Globe,
  Home,
  ListVideo,
  Monitor,
  Plus,
  Settings,
  Smartphone,
  Sparkles,
} from 'lucide-react';
import type { NavTab } from '../../types';

interface SidebarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  onOpenAddMovie: () => void;
  onOpenAddApp: () => void;
  movieCount: number;
  playlistCount: number;
  appCount: number;
  canInstallPwa?: boolean;
  onInstallPwa?: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  onSelectTab,
  onOpenAddMovie,
  onOpenAddApp,
  movieCount,
  playlistCount,
  appCount,
  canInstallPwa,
  onInstallPwa,
}) => {
  const isElectron = Boolean(window.electronAPI?.isElectron);

  const navItems: { id: NavTab; label: string; icon: React.ReactNode; badge?: number }[] = [
    {
      id: 'web-movie',
      label: 'Web Phim & Dịch',
      icon: <Globe className="w-5 h-5" />,
      badge: appCount,
    },
    { id: 'player', label: 'Rạp chiếu phim', icon: <Clapperboard className="w-5 h-5" /> },
    { id: 'home', label: 'Trang chủ', icon: <Home className="w-5 h-5" /> },
    {
      id: 'playlists',
      label: 'Danh sách phim',
      icon: <ListVideo className="w-5 h-5" />,
      badge: playlistCount,
    },
    { id: 'settings', label: 'Cài đặt AI & Sync', icon: <Settings className="w-5 h-5" /> },
  ];

  return (
    <aside className="hidden md:flex flex-col w-60 shrink-0 bg-[#0a0e17] border-r border-white/8 p-3.5 select-none">
      {/* Brand */}
      <div
        onClick={() => onSelectTab('web-movie')}
        className="flex items-center gap-3 px-2 py-2 mb-5 cursor-pointer group"
      >
        <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-amber-400 via-amber-500 to-violet-600 flex items-center justify-center shadow-lg shadow-amber-500/20 group-hover:scale-105 transition">
          <Film className="w-5 h-5 text-slate-950" />
        </div>
        <div>
          <h1 className="text-lg font-extrabold tracking-tight text-white leading-none">
            Cine<span className="text-amber-400">Flow</span>
          </h1>
          <p className="text-[11px] text-slate-400 mt-0.5 flex items-center gap-1">
            <Sparkles className="w-3 h-3 text-violet-400" />
            Xem &amp; Dịch Phim Chuẩn
          </p>
        </div>
      </div>

      {/* Primary Quick Actions */}
      <div className="grid grid-cols-2 gap-2 mb-5">
        <button
          onClick={onOpenAddApp}
          className="flex items-center justify-center gap-1.5 px-2.5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs shadow-lg shadow-amber-500/20 transition cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Link Web
        </button>
        <button
          onClick={onOpenAddMovie}
          className="flex items-center justify-center gap-1.5 px-2.5 py-2.5 rounded-xl bg-violet-600/25 hover:bg-violet-600/35 border border-violet-500/35 text-violet-200 font-bold text-xs transition cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          File Phim
        </button>
      </div>

      {/* Navigation */}
      <nav className="space-y-1 flex-1">
        {navItems.map((item) => {
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => onSelectTab(item.id)}
              className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-sm font-semibold transition cursor-pointer ${
                isActive
                  ? 'bg-gradient-to-r from-amber-500/18 to-violet-500/10 text-amber-300 border border-amber-500/30 shadow-inner'
                  : 'text-slate-400 hover:text-white hover:bg-white/5 border border-transparent'
              }`}
            >
              <span className="flex items-center gap-2.5 truncate">
                {item.icon}
                <span className="truncate">{item.label}</span>
              </span>
              {item.badge !== undefined && (
                <span
                  className={`px-2 py-0.5 rounded-full text-[11px] font-bold shrink-0 ${
                    isActive ? 'bg-amber-500/25 text-amber-200' : 'bg-white/8 text-slate-400'
                  }`}
                >
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* PWA Install prompt if available */}
      {canInstallPwa && onInstallPwa && (
        <button
          onClick={onInstallPwa}
          className="mb-3 w-full px-3 py-2.5 rounded-xl bg-gradient-to-r from-emerald-600/25 to-teal-600/25 border border-emerald-500/35 text-emerald-200 hover:bg-emerald-600/35 text-xs font-bold flex items-center justify-center gap-2 transition cursor-pointer"
        >
          <Smartphone className="w-4 h-4" />
          Cài App lên thiết bị
        </button>
      )}

      {/* Platform Status Footer */}
      <div className="p-3 rounded-xl bg-slate-900/80 border border-white/8 text-[11px] text-slate-400 space-y-1">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-slate-200 font-semibold">
            {isElectron ? (
              <>
                <Monitor className="w-3.5 h-3.5 text-amber-400" />
                PC Desktop App
              </>
            ) : (
              <>
                <Smartphone className="w-3.5 h-3.5 text-violet-400" />
                Web / Mobile App
              </>
            )}
          </span>
          <span className="w-2 h-2 rounded-full bg-emerald-400" />
        </div>
        <p className="text-[10px] text-slate-500">
          {appCount} trang phim • {movieCount} phim cục bộ
        </p>
      </div>
    </aside>
  );
};
