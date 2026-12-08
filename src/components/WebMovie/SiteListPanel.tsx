import React, { useMemo, useState } from 'react';
import {
  Edit3,
  Globe,
  Pin,
  PinOff,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { ExternalApp } from '../../types';
import { getFaviconUrl, normalizeUrl } from '../../utils/mediaUtils';

interface SiteListPanelProps {
  sites: ExternalApp[];
  activeSiteId: string | null;
  onSelectSite: (site: ExternalApp) => void;
  onQuickAddSite: (name: string, url: string) => ExternalApp;
  onOpenDetailedAdd: () => void;
  onEditSite: (site: ExternalApp) => void;
  onTogglePinSite: (site: ExternalApp) => void;
  onDeleteSite: (siteId: string) => void;
  onCloseMobileDrawer?: () => void;
}

function guessSiteNameFromUrl(rawUrl: string): string {
  try {
    const u = new URL(normalizeUrl(rawUrl));
    const host = u.hostname.replace(/^www\./i, '');
    const base = host.split('.')[0] || host;
    return base.charAt(0).toUpperCase() + base.slice(1);
  } catch {
    return 'Trang phim mới';
  }
}

export const SiteListPanel: React.FC<SiteListPanelProps> = React.memo(({
  sites,
  activeSiteId,
  onSelectSite,
  onQuickAddSite,
  onOpenDetailedAdd,
  onEditSite,
  onTogglePinSite,
  onDeleteSite,
  onCloseMobileDrawer,
}) => {
  const [quickUrl, setQuickUrl] = useState('');
  const [quickName, setQuickName] = useState('');
  const [showQuickForm, setShowQuickForm] = useState(false);
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sites
      .filter((s) =>
        !q
          ? true
          : s.name.toLowerCase().includes(q) ||
            s.url.toLowerCase().includes(q) ||
            (s.description || '').toLowerCase().includes(q)
      )
      .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
  }, [sites, search]);

  const handleQuickAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const url = normalizeUrl(quickUrl);
    if (!url) return;
    const name = quickName.trim() || guessSiteNameFromUrl(url);
    const created = onQuickAddSite(name, url);
    setQuickUrl('');
    setQuickName('');
    setShowQuickForm(false);
    onSelectSite(created);
    onCloseMobileDrawer?.();
  };

  return (
    <div className="flex flex-col h-full bg-[#0b0f1a] border-r border-white/10 select-none">
      {/* Header */}
      <div className="px-3 py-2.5 border-b border-white/10 bg-[#0e1424] flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-xs font-extrabold text-white flex items-center gap-1.5 whitespace-nowrap">
            <Globe className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            Trang phim của tôi
          </h2>
          <p className="text-[10px] text-slate-400 truncate">
            Bấm link mở web &amp; tự tách khung dịch
          </p>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            onClick={() => setShowQuickForm((v) => !v)}
            className="px-2 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-[11px] flex items-center gap-1 transition cursor-pointer whitespace-nowrap"
            title="Thêm nhanh đường dẫn trang chiếu phim"
          >
            <Plus className="w-3.5 h-3.5" />
            Thêm link
          </button>
          {onCloseMobileDrawer && (
            <button
              onClick={onCloseMobileDrawer}
              className="p-1.5 rounded-lg bg-white/8 text-slate-300 md:hidden cursor-pointer"
              title="Đóng danh sách"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Inline Quick Add Link Form */}
      {showQuickForm && (
        <form
          onSubmit={handleQuickAdd}
          className="cf-slide-down p-3 border-b border-amber-500/25 bg-amber-500/[0.06] space-y-2"
        >
          <input
            type="text"
            required
            autoFocus
            value={quickUrl}
            onChange={(e) => setQuickUrl(e.target.value)}
            placeholder="Dán link web phim (VD: https://youtube.com, phim...)"
            className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-white/12 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
          />
          <input
            type="text"
            value={quickName}
            onChange={(e) => setQuickName(e.target.value)}
            placeholder="Tên gợi nhớ (bỏ trống sẽ tự lấy theo tên miền)"
            className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-white/12 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
          />
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                setShowQuickForm(false);
                onOpenDetailedAdd();
              }}
              className="text-[11px] text-violet-300 hover:text-violet-200 underline cursor-pointer"
            >
              Tùy chỉnh nâng cao...
            </button>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setShowQuickForm(false)}
                className="px-2.5 py-1 rounded-lg bg-white/8 text-[11px] text-slate-300 cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="submit"
                className="px-3 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-[11px] font-extrabold cursor-pointer"
              >
                Lưu &amp; Mở
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Search */}
      <div className="p-2.5 border-b border-white/8">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm trang web chiếu phim..."
            className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-slate-950/90 border border-white/10 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-500/60"
          />
        </div>
      </div>

      {/* Site Links List */}
      <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
        {filtered.map((site) => {
          const isActive = site.id === activeSiteId;
          const favicon = site.iconUrl || getFaviconUrl(site.url);
          let hostDisplay = site.url;
          try {
            hostDisplay = new URL(site.url).hostname.replace(/^www\./, '');
          } catch {
            // keep original
          }

          return (
            <div
              key={site.id}
              onClick={() => {
                onSelectSite(site);
                onCloseMobileDrawer?.();
              }}
              className={`group relative flex items-center gap-2.5 p-2.5 rounded-xl border transition cursor-pointer ${
                isActive
                  ? 'bg-gradient-to-r from-amber-500/20 to-violet-500/12 border-amber-500/50 shadow-md shadow-amber-500/10'
                  : 'bg-[#101626]/70 hover:bg-[#151d33] border-white/6 hover:border-white/15'
              }`}
            >
              <div
                className="w-9 h-9 rounded-xl flex items-center justify-center text-base shrink-0 border border-white/10 overflow-hidden"
                style={{ backgroundColor: `${site.accentColor}22` }}
              >
                {favicon ? (
                  <img
                    src={favicon}
                    alt={site.name}
                    className="w-5 h-5 object-contain"
                    onError={(e) => {
                      e.currentTarget.style.display = 'none';
                    }}
                  />
                ) : null}
                <span className={favicon ? 'hidden' : ''}>{site.iconEmoji}</span>
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <p
                    className={`text-xs font-bold truncate ${
                      isActive ? 'text-amber-200' : 'text-white'
                    }`}
                  >
                    {site.name}
                  </p>
                  {site.pinned && (
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0" title="Đã ghim" />
                  )}
                </div>
                <p className="text-[10px] text-slate-400 truncate">{hostDisplay}</p>
              </div>

              {/* Hover quick actions */}
              <div
                className="flex items-center gap-0.5 opacity-80 sm:opacity-0 group-hover:opacity-100 transition shrink-0"
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  onClick={() => onTogglePinSite(site)}
                  className="p-1 rounded-lg hover:bg-white/12 text-slate-400 hover:text-amber-300 cursor-pointer"
                  title={site.pinned ? 'Bỏ ghim' : 'Ghim lên đầu'}
                >
                  {site.pinned ? <PinOff className="w-3 h-3" /> : <Pin className="w-3 h-3" />}
                </button>
                <button
                  onClick={() => onEditSite(site)}
                  className="p-1 rounded-lg hover:bg-white/12 text-slate-400 hover:text-white cursor-pointer"
                  title="Sửa link"
                >
                  <Edit3 className="w-3 h-3" />
                </button>
                <button
                  onClick={() => onDeleteSite(site.id)}
                  className="p-1 rounded-lg hover:bg-rose-500/20 text-slate-400 hover:text-rose-400 cursor-pointer"
                  title="Xóa"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            </div>
          );
        })}

        {filtered.length === 0 && (
          <div className="text-center py-8 px-3 space-y-2">
            <p className="text-xs text-slate-400">Không tìm thấy trang phim nào.</p>
            <button
              onClick={() => setShowQuickForm(true)}
              className="px-3 py-1.5 rounded-lg bg-amber-500/20 border border-amber-500/40 text-amber-300 text-xs font-bold cursor-pointer"
            >
              + Thêm đường dẫn ngay
            </button>
          </div>
        )}
      </div>

      {/* Footer Tip */}
      <div className="p-2.5 border-t border-white/8 bg-[#090d17] text-[10px] text-slate-400 flex items-start gap-2">
        <Sparkles className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
        <span>
          Bấm vào bất kỳ trang phim nào, chọn phim muốn xem — <strong className="text-slate-200">màn hình trên chiếu phim</strong>,{' '}
          <strong className="text-amber-300">khung dưới tự hiển thị &amp; dịch lời thoại chuẩn</strong>.
        </span>
      </div>
    </div>
  );
});
