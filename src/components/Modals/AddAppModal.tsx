import React, { useEffect, useState } from 'react';
import { AppWindow, X } from 'lucide-react';
import type { AppCategory, AppLaunchMode, ExternalApp } from '../../types';
import { normalizeUrl } from '../../utils/mediaUtils';

interface AddAppModalProps {
  isOpen: boolean;
  editingApp?: ExternalApp | null;
  onClose: () => void;
  onSave: (app: Omit<ExternalApp, 'id' | 'createdAt'>, editingId?: string) => void;
}

const APP_EMOJIS = ['🎬', '▶️', '🌸', '📺', '🍿', '🎞️', '🌐', '🎧', '🎮', '⭐'];
const ACCENT_COLORS = ['#ef4444', '#f59e0b', '#38bdf8', '#8b5cf6', '#10b981', '#ec4899'];

const QUICK_PRESETS = [
  { name: 'YouTube', url: 'https://www.youtube.com', emoji: '▶️', color: '#ef4444', category: 'streaming' as AppCategory },
  { name: 'Netflix', url: 'https://www.netflix.com', emoji: '🎬', color: '#dc2626', category: 'streaming' as AppCategory },
  { name: 'Bilibili', url: 'https://www.bilibili.tv', emoji: '🌸', color: '#38bdf8', category: 'anime' as AppCategory },
  { name: 'Plex TV', url: 'https://watch.plex.tv', emoji: '🍿', color: '#f59e0b', category: 'tv' as AppCategory },
  { name: 'Crunchyroll', url: 'https://www.crunchyroll.com', emoji: '🔥', color: '#f97316', category: 'anime' as AppCategory },
];

export const AddAppModal: React.FC<AddAppModalProps> = ({
  isOpen,
  editingApp,
  onClose,
  onSave,
}) => {
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<AppCategory>('streaming');
  const [iconEmoji, setIconEmoji] = useState('🎬');
  const [accentColor, setAccentColor] = useState('#f59e0b');
  const [launchMode, setLaunchMode] = useState<AppLaunchMode>('embed');
  const [pinned, setPinned] = useState(true);

  useEffect(() => {
    if (editingApp) {
      setName(editingApp.name);
      setUrl(editingApp.url);
      setDescription(editingApp.description || '');
      setCategory(editingApp.category);
      setIconEmoji(editingApp.iconEmoji || '🎬');
      setAccentColor(editingApp.accentColor || '#f59e0b');
      setLaunchMode(editingApp.launchMode);
      setPinned(Boolean(editingApp.pinned));
    } else {
      setName('');
      setUrl('');
      setDescription('');
      setCategory('streaming');
      setIconEmoji('🎬');
      setAccentColor('#f59e0b');
      setLaunchMode('embed');
      setPinned(true);
    }
  }, [editingApp, isOpen]);

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const finalUrl = normalizeUrl(url);
    if (!name.trim() || !finalUrl) return;
    onSave(
      {
        name: name.trim(),
        url: finalUrl,
        description: description.trim() || undefined,
        category,
        iconEmoji,
        accentColor,
        launchMode,
        pinned,
      },
      editingApp?.id
    );
    onClose();
  };

  return (
    <div className="cf-modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="cf-modal-pop w-full max-w-lg rounded-3xl bg-[#0e1320] border border-white/12 shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/10 bg-[#121828]">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-violet-500/20 text-violet-400 flex items-center justify-center">
              <AppWindow className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-extrabold text-white">
                {editingApp ? 'Chỉnh sửa ứng dụng' : 'Thêm ứng dụng vào CineFlow'}
              </h2>
              <p className="text-[11px] text-slate-400">
                Gắn trang web phim, ứng dụng xem video, Anime hoặc IPTV vào thanh khởi chạy
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-xl hover:bg-white/10 text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 overflow-y-auto space-y-4">
          {!editingApp && (
            <div>
              <p className="text-[11px] font-bold text-slate-400 mb-1.5">Gợi ý thêm nhanh:</p>
              <div className="flex flex-wrap gap-1.5">
                {QUICK_PRESETS.map((p) => (
                  <button
                    key={p.name}
                    type="button"
                    onClick={() => {
                      setName(p.name);
                      setUrl(p.url);
                      setIconEmoji(p.emoji);
                      setAccentColor(p.color);
                      setCategory(p.category);
                    }}
                    className="px-2.5 py-1 rounded-lg bg-white/6 hover:bg-white/12 text-xs text-slate-200 cursor-pointer"
                  >
                    {p.emoji} {p.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Tên ứng dụng *
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="VD: Netflix, PhimHay, Anime..."
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-white/10 text-sm text-white focus:outline-none focus:border-violet-500"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">Danh mục</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as AppCategory)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-white/10 text-sm text-white"
              >
                <option value="streaming">Xem phim</option>
                <option value="anime">Anime</option>
                <option value="tv">Truyền hình / IPTV</option>
                <option value="learning">Học ngoại ngữ</option>
                <option value="custom">Tùy chỉnh</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">
              Đường dẫn URL hoặc Deep Link *
            </label>
            <input
              type="text"
              required
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://www.netflix.com hoặc link web phim..."
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-white/10 text-sm text-white focus:outline-none focus:border-violet-500"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">Mô tả ngắn</label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Ghi chú nội dung của ứng dụng này..."
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-white/10 text-sm text-white"
            />
          </div>

          {/* Launch Mode */}
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1.5">Cách mở ứng dụng</label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setLaunchMode('embed')}
                className={`p-2.5 rounded-xl border text-left transition cursor-pointer ${
                  launchMode === 'embed'
                    ? 'bg-violet-500/20 border-violet-500/60 text-white'
                    : 'bg-slate-950 border-white/10 text-slate-400'
                }`}
              >
                <p className="text-xs font-bold">Mở ngay trong App</p>
                <p className="text-[10px] opacity-80">Kèm thanh dịch lời thoại nổi</p>
              </button>
              <button
                type="button"
                onClick={() => setLaunchMode('external')}
                className={`p-2.5 rounded-xl border text-left transition cursor-pointer ${
                  launchMode === 'external'
                    ? 'bg-violet-500/20 border-violet-500/60 text-white'
                    : 'bg-slate-950 border-white/10 text-slate-400'
                }`}
              >
                <p className="text-xs font-bold">Mở trình duyệt / App ngoài</p>
                <p className="text-[10px] opacity-80">Mở tab hoặc ứng dụng gốc</p>
              </button>
            </div>
          </div>

          {/* Icon & Accent Color */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 flex-wrap">
              {APP_EMOJIS.map((em) => (
                <button
                  key={em}
                  type="button"
                  onClick={() => setIconEmoji(em)}
                  className={`w-8 h-8 rounded-lg flex items-center justify-center text-base cursor-pointer ${
                    iconEmoji === em ? 'bg-amber-500/30 ring-2 ring-amber-400' : 'bg-white/5'
                  }`}
                >
                  {em}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1.5">
              {ACCENT_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setAccentColor(c)}
                  className={`w-5 h-5 rounded-full cursor-pointer ${
                    accentColor === c ? 'ring-2 ring-white scale-110' : 'opacity-65'
                  }`}
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>
          </div>

          <label className="flex items-center gap-2 text-xs font-semibold text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={pinned}
              onChange={(e) => setPinned(e.target.checked)}
              className="w-4 h-4 accent-amber-500"
            />
            Ghim ứng dụng này ra Trang chủ để mở nhanh
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 rounded-xl bg-white/8 hover:bg-white/15 text-xs font-bold text-slate-300 cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="submit"
              className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 text-xs font-extrabold cursor-pointer"
            >
              {editingApp ? 'Lưu thay đổi' : 'Thêm vào Kho Ứng Dụng'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
