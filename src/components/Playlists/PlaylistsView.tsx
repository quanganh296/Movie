import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Film,
  Heart,
  ListPlus,
  ListVideo,
  Play,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { MovieItem, Playlist } from '../../types';
import { formatDuration } from '../../utils/mediaUtils';

interface PlaylistsViewProps {
  movies: MovieItem[];
  playlists: Playlist[];
  onPlayMovie: (movieId: string, playlistId?: string | null) => void;
  onCreatePlaylist: (name: string, description: string, icon: string, color: string) => Playlist;
  onDeletePlaylist: (playlistId: string) => void;
  onToggleMovieInPlaylist: (playlistId: string, movieId: string) => void;
  onMoveMovieInPlaylist: (playlistId: string, movieId: string, dir: 'up' | 'down') => void;
  onDeleteMovie: (movieId: string) => void;
  onToggleFavorite: (movieId: string) => void;
  onOpenAddMovie: (targetPlaylistId?: string) => void;
}

const PLAYLIST_ICONS = ['🎬', '⭐', '🍿', '🔥', '🎓', '🌸', '🚀', '❤️', '🎧', '📺'];
const PLAYLIST_COLORS = ['#f59e0b', '#6366f1', '#ec4899', '#10b981', '#38bdf8', '#f97316'];

export const PlaylistsView: React.FC<PlaylistsViewProps> = ({
  movies,
  playlists,
  onPlayMovie,
  onCreatePlaylist,
  onDeletePlaylist,
  onToggleMovieInPlaylist,
  onMoveMovieInPlaylist,
  onDeleteMovie,
  onToggleFavorite,
  onOpenAddMovie,
}) => {
  const [selectedId, setSelectedId] = useState<string>('ALL');
  const [search, setSearch] = useState('');
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newIcon, setNewIcon] = useState('🎬');
  const [newColor, setNewColor] = useState('#f59e0b');
  const [pickerPlaylistId, setPickerPlaylistId] = useState<string | null>(null);

  const selectedPlaylist = useMemo(
    () => playlists.find((p) => p.id === selectedId) || null,
    [playlists, selectedId]
  );

  const displayedMovies = useMemo(() => {
    let list: MovieItem[] = [];
    if (selectedId === 'ALL') {
      list = movies;
    } else if (selectedId === 'FAV') {
      list = movies.filter((m) => m.isFavorite);
    } else if (selectedPlaylist) {
      list = selectedPlaylist.movieIds
        .map((id) => movies.find((m) => m.id === id))
        .filter((m): m is MovieItem => Boolean(m));
    }
    const q = search.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (m) =>
        m.title.toLowerCase().includes(q) ||
        (m.genre || '').toLowerCase().includes(q) ||
        (m.description || '').toLowerCase().includes(q)
    );
  }, [movies, selectedId, selectedPlaylist, search]);

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    const created = onCreatePlaylist(newName, newDesc, newIcon, newColor);
    setSelectedId(created.id);
    setNewName('');
    setNewDesc('');
    setShowCreateForm(false);
  };

  return (
    <div className="space-y-5 pb-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-white flex items-center gap-2">
            <ListVideo className="w-6 h-6 text-amber-400" />
            Danh sách phim & Thư viện
          </h1>
          <p className="text-xs sm:text-sm text-slate-400 mt-0.5">
            Tạo nhiều danh sách phát theo thể loại, sắp xếp thứ tự và phát phim tự động liên tiếp.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setShowCreateForm((v) => !v)}
            className="px-3.5 py-2 rounded-xl bg-white/8 hover:bg-white/15 border border-white/10 text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer"
          >
            <ListPlus className="w-4 h-4 text-amber-400" />
            Tạo danh sách
          </button>
          <button
            onClick={() => onOpenAddMovie(selectedPlaylist?.id)}
            className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Thêm phim mới
          </button>
        </div>
      </div>

      {/* Create Playlist Inline Panel */}
      {showCreateForm && (
        <form
          onSubmit={handleCreate}
          className="p-4 rounded-2xl bg-[#0e1424] border border-amber-500/35 space-y-3 shadow-xl"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-amber-300">Tạo danh sách phim mới</h3>
            <button
              type="button"
              onClick={() => setShowCreateForm(false)}
              className="text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              type="text"
              required
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Tên danh sách (VD: Anime Hay, Phim Hành Động...)"
              className="px-3 py-2 rounded-xl bg-slate-950 border border-white/10 text-sm text-white focus:outline-none focus:border-amber-500"
            />
            <input
              type="text"
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
              placeholder="Mô tả ngắn (tùy chọn)"
              className="px-3 py-2 rounded-xl bg-slate-950 border border-white/10 text-sm text-white focus:outline-none focus:border-amber-500"
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-xs text-slate-400 mr-1">Biểu tượng:</span>
              {PLAYLIST_ICONS.map((ic) => (
                <button
                  key={ic}
                  type="button"
                  onClick={() => setNewIcon(ic)}
                  className={`w-8 h-8 rounded-lg flex items-center justify-center text-base transition cursor-pointer ${
                    newIcon === ic ? 'bg-amber-500/30 ring-2 ring-amber-400' : 'bg-white/5 hover:bg-white/10'
                  }`}
                >
                  {ic}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              {PLAYLIST_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setNewColor(c)}
                  className={`w-6 h-6 rounded-full cursor-pointer ${
                    newColor === c ? 'ring-2 ring-white scale-110' : 'opacity-70'
                  }`}
                  style={{ backgroundColor: c }}
                />
              ))}
              <button
                type="submit"
                className="ml-2 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold cursor-pointer"
              >
                Tạo ngay
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Main Split Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left: Playlists selector */}
        <div className="lg:col-span-4 space-y-2">
          <button
            onClick={() => setSelectedId('ALL')}
            className={`w-full p-3 rounded-2xl border text-left flex items-center justify-between transition cursor-pointer ${
              selectedId === 'ALL'
                ? 'bg-amber-500/15 border-amber-500/45 text-white'
                : 'bg-[#0d111b] border-white/8 text-slate-300 hover:bg-white/5'
            }`}
          >
            <span className="flex items-center gap-3 font-bold text-sm">
              <span className="w-9 h-9 rounded-xl bg-amber-500/20 flex items-center justify-center text-amber-400">
                <Film className="w-4 h-4" />
              </span>
              Tất cả phim
            </span>
            <span className="text-xs font-mono text-slate-400">{movies.length}</span>
          </button>

          <button
            onClick={() => setSelectedId('FAV')}
            className={`w-full p-3 rounded-2xl border text-left flex items-center justify-between transition cursor-pointer ${
              selectedId === 'FAV'
                ? 'bg-rose-500/15 border-rose-500/45 text-white'
                : 'bg-[#0d111b] border-white/8 text-slate-300 hover:bg-white/5'
            }`}
          >
            <span className="flex items-center gap-3 font-bold text-sm">
              <span className="w-9 h-9 rounded-xl bg-rose-500/20 flex items-center justify-center text-rose-400">
                <Heart className="w-4 h-4" />
              </span>
              Phim yêu thích
            </span>
            <span className="text-xs font-mono text-slate-400">
              {movies.filter((m) => m.isFavorite).length}
            </span>
          </button>

          <div className="pt-2 pb-1 px-1 text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Danh sách của bạn ({playlists.length})
          </div>

          {playlists.map((pl) => {
            const isSelected = selectedId === pl.id;
            return (
              <div
                key={pl.id}
                onClick={() => setSelectedId(pl.id)}
                className={`p-3 rounded-2xl border flex items-center justify-between gap-2 transition cursor-pointer ${
                  isSelected
                    ? 'bg-[#141b2e] border-amber-500/45 text-white shadow'
                    : 'bg-[#0d111b] border-white/8 text-slate-300 hover:bg-white/5'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span
                    className="w-9 h-9 rounded-xl flex items-center justify-center text-lg shrink-0"
                    style={{ backgroundColor: `${pl.color}24` }}
                  >
                    {pl.icon}
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-bold truncate">{pl.name}</p>
                    <p className="text-[11px] text-slate-400 truncate">
                      {pl.movieIds.length} phim
                    </p>
                  </div>
                </div>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onDeletePlaylist(pl.id);
                    if (selectedId === pl.id) setSelectedId('ALL');
                  }}
                  className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/15 transition cursor-pointer"
                  title="Xóa danh sách"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            );
          })}
        </div>

        {/* Right: Movies inside selected list */}
        <div className="lg:col-span-8 space-y-3">
          <div className="p-4 rounded-2xl bg-[#0d111b] border border-white/8 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-extrabold text-white">
                {selectedId === 'ALL'
                  ? 'Tất cả phim trong thư viện'
                  : selectedId === 'FAV'
                  ? 'Phim yêu thích'
                  : `${selectedPlaylist?.icon || ''} ${selectedPlaylist?.name || ''}`}
              </h2>
              {selectedPlaylist?.description && (
                <p className="text-xs text-slate-400 mt-0.5">{selectedPlaylist.description}</p>
              )}
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {selectedPlaylist && (
                <button
                  onClick={() =>
                    setPickerPlaylistId((prev) =>
                      prev === selectedPlaylist.id ? null : selectedPlaylist.id
                    )
                  }
                  className="px-3 py-1.5 rounded-xl bg-white/8 hover:bg-white/15 text-xs font-semibold text-slate-200 cursor-pointer"
                >
                  + Chọn phim có sẵn
                </button>
              )}
              {displayedMovies.length > 0 && (
                <button
                  onClick={() =>
                    onPlayMovie(displayedMovies[0].id, selectedPlaylist ? selectedPlaylist.id : null)
                  }
                  className="px-3.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5 fill-slate-950" />
                  Phát danh sách
                </button>
              )}
            </div>
          </div>

          {/* Picker to add/remove existing library movies to this playlist */}
          {pickerPlaylistId && selectedPlaylist && pickerPlaylistId === selectedPlaylist.id && (
            <div className="p-3.5 rounded-2xl bg-slate-950 border border-violet-500/35 space-y-2">
              <div className="flex items-center justify-between text-xs font-bold text-violet-300">
                <span>Chọn phim đưa vào "{selectedPlaylist.name}"</span>
                <button
                  onClick={() => setPickerPlaylistId(null)}
                  className="text-slate-400 hover:text-white cursor-pointer"
                >
                  Đóng
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {movies.map((m) => {
                  const included = selectedPlaylist.movieIds.includes(m.id);
                  return (
                    <button
                      key={m.id}
                      onClick={() => onToggleMovieInPlaylist(selectedPlaylist.id, m.id)}
                      className={`p-2 rounded-xl border text-left text-xs font-semibold flex items-center justify-between gap-2 transition cursor-pointer ${
                        included
                          ? 'bg-violet-500/20 border-violet-500/50 text-white'
                          : 'bg-white/5 border-white/10 text-slate-400 hover:text-white'
                      }`}
                    >
                      <span className="truncate">{m.title}</span>
                      <span className="shrink-0 text-[11px] font-bold">
                        {included ? '✓ Đã thêm' : '+ Thêm'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Search */}
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm tên phim, thể loại..."
              className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-[#0d111b] border border-white/10 text-xs sm:text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-500/60"
            />
          </div>

          {/* Movie Rows */}
          {displayedMovies.length === 0 ? (
            <div className="p-10 rounded-2xl bg-[#0d111b] border border-dashed border-white/10 text-center">
              <p className="text-sm font-bold text-slate-300 mb-1">Danh sách đang trống</p>
              <p className="text-xs text-slate-500 mb-4">
                Thêm phim từ máy, dán link video hoặc chọn từ thư viện có sẵn.
              </p>
              <button
                onClick={() => onOpenAddMovie(selectedPlaylist?.id)}
                className="px-4 py-2 rounded-xl bg-amber-500 text-slate-950 text-xs font-bold cursor-pointer"
              >
                + Thêm phim ngay
              </button>
            </div>
          ) : (
            <div className="space-y-2.5">
              {displayedMovies.map((movie, idx) => (
                <div
                  key={movie.id}
                  className="p-3 rounded-2xl bg-[#0d111b] hover:bg-[#121827] border border-white/8 flex items-center gap-3 transition"
                >
                  <div
                    onClick={() =>
                      onPlayMovie(movie.id, selectedPlaylist ? selectedPlaylist.id : null)
                    }
                    className="relative w-28 sm:w-36 aspect-video rounded-xl overflow-hidden bg-slate-950 shrink-0 cursor-pointer group"
                  >
                    {movie.posterUrl ? (
                      <img
                        src={movie.posterUrl}
                        alt={movie.title}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center bg-slate-900">
                        <Film className="w-6 h-6 text-amber-400/60" />
                      </div>
                    )}
                    <div className="absolute inset-0 bg-black/35 flex items-center justify-center opacity-0 group-hover:opacity-100 transition">
                      <Play className="w-6 h-6 text-amber-400 fill-amber-400" />
                    </div>
                    {movie.duration ? (
                      <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/80 text-[10px] font-mono text-white">
                        {formatDuration(movie.duration)}
                      </span>
                    ) : null}
                  </div>

                  <div className="flex-1 min-w-0">
                    <h3
                      onClick={() =>
                        onPlayMovie(movie.id, selectedPlaylist ? selectedPlaylist.id : null)
                      }
                      className="text-sm font-bold text-white hover:text-amber-300 truncate cursor-pointer"
                    >
                      {movie.title}
                    </h3>
                    <p className="text-xs text-slate-400 truncate mt-0.5">
                      {movie.genre || 'Phim cá nhân'} • {movie.dialogues.length} lời thoại •{' '}
                      {movie.characters.length} nhân vật
                    </p>
                    <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
                      <span className="px-2 py-0.5 rounded-md bg-white/6 text-[10px] font-mono uppercase text-slate-300">
                        {movie.sourceType}
                      </span>
                      {movie.lastPosition && movie.lastPosition > 5 ? (
                        <span className="text-[10px] text-amber-300">
                          Đã xem tới {formatDuration(movie.lastPosition)}
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    {selectedPlaylist && (
                      <>
                        <button
                          disabled={idx === 0}
                          onClick={() => onMoveMovieInPlaylist(selectedPlaylist.id, movie.id, 'up')}
                          className="p-1.5 rounded-lg hover:bg-white/10 disabled:opacity-30 text-slate-400 cursor-pointer"
                          title="Đưa lên"
                        >
                          <ArrowUp className="w-4 h-4" />
                        </button>
                        <button
                          disabled={idx === displayedMovies.length - 1}
                          onClick={() =>
                            onMoveMovieInPlaylist(selectedPlaylist.id, movie.id, 'down')
                          }
                          className="p-1.5 rounded-lg hover:bg-white/10 disabled:opacity-30 text-slate-400 cursor-pointer"
                          title="Đưa xuống"
                        >
                          <ArrowDown className="w-4 h-4" />
                        </button>
                      </>
                    )}

                    <button
                      onClick={() => onToggleFavorite(movie.id)}
                      className="p-1.5 rounded-lg hover:bg-white/10 text-slate-400 cursor-pointer"
                      title="Yêu thích"
                    >
                      <Heart
                        className={`w-4 h-4 ${
                          movie.isFavorite ? 'fill-rose-500 text-rose-500' : ''
                        }`}
                      />
                    </button>

                    <button
                      onClick={() => {
                        if (selectedPlaylist) {
                          onToggleMovieInPlaylist(selectedPlaylist.id, movie.id);
                        } else {
                          onDeleteMovie(movie.id);
                        }
                      }}
                      className="p-1.5 rounded-lg hover:bg-rose-500/20 text-slate-500 hover:text-rose-400 cursor-pointer"
                      title={selectedPlaylist ? 'Bỏ khỏi danh sách này' : 'Xóa khỏi thư viện'}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
