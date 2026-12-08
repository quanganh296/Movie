import React from 'react';
import {
  AppWindow,
  ChevronRight,
  Film,
  Heart,
  Languages,
  ListVideo,
  Play,
  Plus,
  Sparkles,
  Users,
} from 'lucide-react';
import type { ExternalApp, MovieItem, NavTab, Playlist } from '../../types';
import { formatDuration, getFaviconUrl } from '../../utils/mediaUtils';

interface HomeViewProps {
  movies: MovieItem[];
  playlists: Playlist[];
  apps: ExternalApp[];
  activeMovie: MovieItem | null;
  onPlayMovie: (movieId: string, playlistId?: string | null) => void;
  onToggleFavorite: (movieId: string) => void;
  onOpenApp: (app: ExternalApp) => void;
  onNavigate: (tab: NavTab) => void;
  onOpenAddMovie: () => void;
  onOpenAddApp: () => void;
}

export const HomeView: React.FC<HomeViewProps> = ({
  movies,
  playlists,
  apps,
  activeMovie,
  onPlayMovie,
  onToggleFavorite,
  onOpenApp,
  onNavigate,
  onOpenAddMovie,
  onOpenAddApp,
}) => {
  const heroMovie = activeMovie || movies[0] || null;
  const pinnedApps = apps.filter((a) => a.pinned);
  const displayApps = pinnedApps.length > 0 ? pinnedApps : apps.slice(0, 6);

  return (
    <div className="space-y-7 pb-6">
      {/* Mobile Header Brand & Quick Add */}
      <div className="flex md:hidden items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-amber-400 to-violet-600 flex items-center justify-center">
            <Film className="w-5 h-5 text-slate-950" />
          </div>
          <div>
            <h1 className="text-base font-extrabold text-white leading-none">
              Cine<span className="text-amber-400">Flow</span>
            </h1>
            <p className="text-[10px] text-slate-400">Rạp phim & Dịch thoại</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={onOpenAddMovie}
            className="px-3 py-1.5 rounded-xl bg-amber-500 text-slate-950 text-xs font-bold flex items-center gap-1 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Phim
          </button>
          <button
            onClick={onOpenAddApp}
            className="px-3 py-1.5 rounded-xl bg-violet-600/25 border border-violet-500/40 text-violet-200 text-xs font-bold flex items-center gap-1 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            App
          </button>
        </div>
      </div>

      {/* HERO CINEMA SPOTLIGHT */}
      {heroMovie && (
        <section className="relative rounded-3xl overflow-hidden border border-white/10 bg-[#0d1220] shadow-2xl">
          {heroMovie.posterUrl && (
            <img
              src={heroMovie.posterUrl}
              alt={heroMovie.title}
              className="absolute inset-0 w-full h-full object-cover opacity-35 scale-105 blur-[1px]"
            />
          )}
          <div className="absolute inset-0 bg-gradient-to-r from-[#07090f] via-[#07090f]/85 to-transparent" />
          <div className="absolute inset-0 bg-gradient-to-t from-[#07090f] via-transparent to-transparent" />

          <div className="relative z-10 p-5 sm:p-8 lg:p-10 max-w-2xl space-y-4">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-500/20 border border-amber-500/35 text-amber-300 text-xs font-bold">
              <Sparkles className="w-3.5 h-3.5" />
              Sẵn sàng chiếu • {heroMovie.dialogues.length} câu thoại • {heroMovie.characters.length}{' '}
              nhân vật
            </div>

            <h2 className="text-2xl sm:text-4xl font-extrabold text-white tracking-tight leading-tight">
              {heroMovie.title}
            </h2>

            <p className="text-xs sm:text-sm text-slate-300 leading-relaxed line-clamp-3">
              {heroMovie.description ||
                'Trải nghiệm chiếu phim song ngữ với bảng lời thoại nhân vật theo thời gian thực và dịch tự động sang tiếng Việt.'}
            </p>

            {/* Character pills preview */}
            {heroMovie.characters.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {heroMovie.characters.slice(0, 5).map((c) => (
                  <span
                    key={c.name}
                    className="px-2.5 py-0.5 rounded-full text-[11px] font-bold border"
                    style={{
                      backgroundColor: `${c.color}20`,
                      borderColor: `${c.color}55`,
                      color: c.color,
                    }}
                  >
                    {c.name}
                  </span>
                ))}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <button
                onClick={() => onPlayMovie(heroMovie.id)}
                className="px-5 py-3 rounded-2xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-sm flex items-center gap-2 shadow-xl shadow-amber-500/25 transition cursor-pointer"
              >
                <Play className="w-4 h-4 fill-slate-950" />
                {heroMovie.lastPosition && heroMovie.lastPosition > 5
                  ? `Tiếp tục xem (${formatDuration(heroMovie.lastPosition)})`
                  : 'Chiếu phim ngay'}
              </button>

              <button
                onClick={onOpenAddMovie}
                className="px-4 py-3 rounded-2xl bg-white/10 hover:bg-white/15 border border-white/15 text-white font-semibold text-sm flex items-center gap-2 backdrop-blur-md transition cursor-pointer"
              >
                <Plus className="w-4 h-4 text-amber-400" />
                Mở phim từ máy / Link
              </button>
            </div>
          </div>
        </section>
      )}

      {/* QUICK LAUNCHER: ADDED APPS */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AppWindow className="w-5 h-5 text-violet-400" />
            <h3 className="text-base sm:text-lg font-extrabold text-white">
              Ứng dụng đã thêm vào CineFlow
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={onOpenAddApp}
              className="text-xs font-bold text-amber-400 hover:text-amber-300 flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Thêm app
            </button>
            <button
              onClick={() => onNavigate('web-movie')}
              className="text-xs font-semibold text-slate-400 hover:text-white flex items-center gap-0.5 cursor-pointer"
            >
              Mở trình duyệt web phim
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          {displayApps.map((app) => {
            const favicon = app.iconUrl || getFaviconUrl(app.url);
            return (
              <button
                key={app.id}
                onClick={() => onOpenApp(app)}
                className="group p-3.5 rounded-2xl bg-[#0e1320] hover:bg-[#141b2d] border border-white/8 hover:border-white/20 text-left transition flex items-center gap-3 cursor-pointer"
              >
                <div
                  className="w-11 h-11 rounded-xl shrink-0 flex items-center justify-center text-xl shadow-inner border border-white/10 overflow-hidden"
                  style={{ backgroundColor: `${app.accentColor}22` }}
                >
                  {favicon ? (
                    <img
                      src={favicon}
                      alt={app.name}
                      className="w-6 h-6 object-contain"
                      onError={(e) => {
                        e.currentTarget.style.display = 'none';
                      }}
                    />
                  ) : null}
                  <span className={favicon ? 'hidden' : ''}>{app.iconEmoji}</span>
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-white truncate group-hover:text-amber-300 transition">
                    {app.name}
                  </p>
                  <p className="text-[11px] text-slate-400 truncate">
                    {app.launchMode === 'embed' ? 'Mở trong app' : 'Mở ngoài'}
                  </p>
                </div>
              </button>
            );
          })}

          <button
            onClick={onOpenAddApp}
            className="p-3.5 rounded-2xl border border-dashed border-white/15 hover:border-amber-500/50 bg-white/[0.02] hover:bg-amber-500/5 transition flex items-center justify-center gap-2 text-xs font-bold text-slate-400 hover:text-amber-300 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Thêm ứng dụng mới
          </button>
        </div>
      </section>

      {/* MOVIE LIBRARY */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Film className="w-5 h-5 text-amber-400" />
            <h3 className="text-base sm:text-lg font-extrabold text-white">Thư viện phim của bạn</h3>
          </div>
          <button
            onClick={() => onNavigate('playlists')}
            className="text-xs font-semibold text-slate-400 hover:text-white flex items-center gap-0.5 cursor-pointer"
          >
            Quản lý danh sách
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {movies.map((movie) => {
            const progress =
              movie.duration && movie.lastPosition
                ? Math.min(100, Math.round((movie.lastPosition / movie.duration) * 100))
                : 0;
            const translatedCount = movie.dialogues.filter((d) => d.translatedText?.trim()).length;

            return (
              <div
                key={movie.id}
                className="group rounded-2xl bg-[#0e1320] border border-white/8 hover:border-amber-500/40 overflow-hidden transition shadow-lg flex flex-col"
              >
                <div
                  onClick={() => onPlayMovie(movie.id)}
                  className="relative aspect-video bg-slate-950 overflow-hidden cursor-pointer"
                >
                  {movie.posterUrl ? (
                    <img
                      src={movie.posterUrl}
                      alt={movie.title}
                      className="w-full h-full object-cover group-hover:scale-105 transition duration-300"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-slate-800 via-slate-900 to-black">
                      <Film className="w-10 h-10 text-amber-400/50" />
                    </div>
                  )}

                  <div className="absolute inset-0 bg-black/25 group-hover:bg-black/45 transition flex items-center justify-center">
                    <div className="w-12 h-12 rounded-full bg-amber-500/90 text-slate-950 flex items-center justify-center opacity-0 group-hover:opacity-100 transform scale-90 group-hover:scale-100 transition shadow-xl">
                      <Play className="w-5 h-5 fill-slate-950 ml-0.5" />
                    </div>
                  </div>

                  {movie.duration ? (
                    <span className="absolute bottom-2 right-2 px-2 py-0.5 rounded-md bg-black/80 font-mono text-[11px] text-white">
                      {formatDuration(movie.duration)}
                    </span>
                  ) : null}

                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleFavorite(movie.id);
                    }}
                    className="absolute top-2 right-2 p-1.5 rounded-full bg-black/60 hover:bg-black/80 text-white cursor-pointer"
                  >
                    <Heart
                      className={`w-4 h-4 ${
                        movie.isFavorite ? 'fill-rose-500 text-rose-500' : 'text-slate-200'
                      }`}
                    />
                  </button>

                  {progress > 0 && (
                    <div className="absolute bottom-0 inset-x-0 h-1 bg-white/15">
                      <div className="h-full bg-amber-400" style={{ width: `${progress}%` }} />
                    </div>
                  )}
                </div>

                <div className="p-3.5 flex-1 flex flex-col justify-between gap-2">
                  <div>
                    <h4
                      onClick={() => onPlayMovie(movie.id)}
                      className="text-sm font-bold text-white group-hover:text-amber-300 transition line-clamp-1 cursor-pointer"
                    >
                      {movie.title}
                    </h4>
                    <p className="text-xs text-slate-400 line-clamp-2 mt-0.5">
                      {movie.subtitle || movie.description || 'Phim trong thư viện cá nhân'}
                    </p>
                  </div>

                  <div className="flex items-center justify-between pt-2 border-t border-white/6 text-[11px] text-slate-400">
                    <span className="flex items-center gap-1">
                      <Users className="w-3.5 h-3.5 text-sky-400" />
                      {movie.characters.length} nhân vật
                    </span>
                    <span className="flex items-center gap-1 text-violet-300 font-medium">
                      <Languages className="w-3.5 h-3.5" />
                      {translatedCount}/{movie.dialogues.length} câu đã dịch
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* PLAYLISTS PREVIEW */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ListVideo className="w-5 h-5 text-emerald-400" />
            <h3 className="text-base sm:text-lg font-extrabold text-white">Danh sách phát nổi bật</h3>
          </div>
          <button
            onClick={() => onNavigate('playlists')}
            className="text-xs font-semibold text-slate-400 hover:text-white flex items-center gap-0.5 cursor-pointer"
          >
            Xem tất cả
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {playlists.map((pl) => {
            const firstMovie = pl.movieIds.map((id) => movies.find((m) => m.id === id)).find(Boolean);
            return (
              <div
                key={pl.id}
                onClick={() => {
                  if (firstMovie) {
                    onPlayMovie(firstMovie.id, pl.id);
                  } else {
                    onNavigate('playlists');
                  }
                }}
                className="p-4 rounded-2xl bg-[#0e1320] hover:bg-[#141b2d] border border-white/8 hover:border-white/20 transition cursor-pointer flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className="w-11 h-11 rounded-xl flex items-center justify-center text-xl shrink-0"
                    style={{ backgroundColor: `${pl.color}22`, border: `1px solid ${pl.color}45` }}
                  >
                    {pl.icon}
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-white truncate">{pl.name}</p>
                    <p className="text-xs text-slate-400 truncate">
                      {pl.movieIds.length} phim • {pl.description || 'Phát liên tiếp'}
                    </p>
                  </div>
                </div>
                <Play className="w-4 h-4 text-amber-400 shrink-0" />
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
};
