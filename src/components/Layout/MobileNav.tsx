import React from 'react';
import { Clapperboard, Globe, Home, ListVideo, Settings } from 'lucide-react';
import type { NavTab } from '../../types';

interface MobileNavProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
}

export const MobileNav: React.FC<MobileNavProps> = ({ activeTab, onSelectTab }) => {
  const items: { id: NavTab; label: string; icon: React.ReactNode }[] = [
    { id: 'web-movie', label: 'Web Phim', icon: <Globe className="w-5 h-5" /> },
    { id: 'player', label: 'Chiếu phim', icon: <Clapperboard className="w-5 h-5" /> },
    { id: 'home', label: 'Trang chủ', icon: <Home className="w-5 h-5" /> },
    { id: 'playlists', label: 'Danh sách', icon: <ListVideo className="w-5 h-5" /> },
    { id: 'settings', label: 'Cài đặt', icon: <Settings className="w-5 h-5" /> },
  ];

  return (
    <nav className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-[#0a0e17]/95 backdrop-blur-xl border-t border-white/10 px-2 pt-1.5 pb-safe">
      <div className="grid grid-cols-5 gap-1">
        {items.map((item) => {
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => onSelectTab(item.id)}
              className={`flex flex-col items-center justify-center py-1.5 rounded-xl transition cursor-pointer ${
                isActive ? 'text-amber-400 bg-amber-500/10' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {item.icon}
              <span className="text-[10px] font-semibold mt-0.5">{item.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
