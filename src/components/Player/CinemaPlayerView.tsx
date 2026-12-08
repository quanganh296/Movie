import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  Columns2,
  FileVideo,
  Heart,
  ListVideo,
  PanelBottomClose,
  PanelBottomOpen,
  Play,
  Plus,
  Rows2,
  Sparkles,
} from 'lucide-react';
import type {
  AppSettings,
  CharacterProfile,
  DialogueLine,
  MovieItem,
  Playlist,
} from '../../types';
import { VideoStage } from './VideoStage';
import { DialoguePanel } from './DialoguePanel';
import { useLiveCaption } from '../../hooks/useLiveCaption';
import { formatDuration } from '../../utils/mediaUtils';

interface CinemaPlayerViewProps {
  movie: MovieItem | null;
  movies: MovieItem[];
  activePlaylist: Playlist | null;
  settings: AppSettings;
  onSelectMovie: (movieId: string) => void;
  onToggleFavorite: (movieId: string) => void;
  onUpdateProgress: (movieId: string, position: number, duration?: number) => void;
  onRelinkLocalVideo: (movieId: string, file: File) => void;
  onImportDialogues: (
    movieId: string,
    dialogues: DialogueLine[],
    characters: CharacterProfile[]
  ) => void;
  onAddDialogue: (movieId: string, line: DialogueLine) => void;
  onUpdateDialogue: (movieId: string, lineId: string, patch: Partial<DialogueLine>) => void;
  onApplyBatchTranslation: (movieId: string, map: Record<string, string>) => void;
  onDeleteDialogue: (movieId: string, lineId: string) => void;
  onUpsertCharacter: (movieId: string, profile: CharacterProfile, prevName?: string) => void;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onOpenAddMovie: () => void;
}

export const CinemaPlayerView: React.FC<CinemaPlayerViewProps> = ({
  movie,
  movies,
  activePlaylist,
  settings,
  onSelectMovie,
  onToggleFavorite,
  onUpdateProgress,
  onRelinkLocalVideo,
  onImportDialogues,
  onAddDialogue,
  onUpdateDialogue,
  onApplyBatchTranslation,
  onDeleteDialogue,
  onUpsertCharacter,
  onUpdateSettings,
  onOpenAddMovie,
}) => {
  const [currentTime, setCurrentTime] = useState(movie?.lastPosition || 0);
  const [seekRequest, setSeekRequest] = useState<{ time: number; nonce: number } | null>(null);
  const [showDialoguePanel, setShowDialoguePanel] = useState(true);
  const [layoutMode, setLayoutMode] = useState<'top-bottom' | 'side-by-side'>('top-bottom');
  const lastSavedRef = useRef(0);
  const currentTimeRef = useRef(currentTime);
  currentTimeRef.current = currentTime;

  const queueMovies = useMemo(() => {
    if (activePlaylist) {
      const mapped = activePlaylist.movieIds
        .map((id) => movies.find((m) => m.id === id))
        .filter((m): m is MovieItem => Boolean(m));
      if (mapped.length > 0) return mapped;
    }
    return movies;
  }, [activePlaylist, movies]);

  const currentIndexInQueue = useMemo(
    () => (movie ? queueMovies.findIndex((m) => m.id === movie.id) : -1),
    [queueMovies, movie]
  );

  const nextMovie =
    currentIndexInQueue >= 0 && currentIndexInQueue + 1 < queueMovies.length
      ? queueMovies[currentIndexInQueue + 1]
      : null;

  const activeDialogue = useMemo(() => {
    if (!movie) return null;
    return (
      movie.dialogues.find((d) => currentTime >= d.startTime && currentTime <= d.endTime) || null
    );
  }, [movie, currentTime]);

  const handleCaptureLiveLine = useCallback(
    (line: DialogueLine) => {
      if (movie) {
        onAddDialogue(movie.id, line);
      }
    },
    [movie, onAddDialogue]
  );

  const liveCaption = useLiveCaption(
    settings,
    movie?.characters || [],
    handleCaptureLiveLine,
    () => currentTimeRef.current
  );

  const handleTimeUpdate = useCallback(
    (t: number, duration: number) => {
      setCurrentTime(t);
      if (movie && Math.abs(t - lastSavedRef.current) >= 4) {
        lastSavedRef.current = t;
        onUpdateProgress(movie.id, t, duration);
      }
    },
    [movie, onUpdateProgress]
  );

  const handleSeekTo = useCallback((time: number) => {
    setCurrentTime(time);
    setSeekRequest({ time, nonce: Date.now() });
  }, []);

  if (!movie) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] text-center p-6">
        <FileVideo className="w-14 h-14 text-amber-400/70 mb-4" />
        <h2 className="text-xl font-bold text-white mb-2">Chưa có phim nào được chọn</h2>
        <p className="text-sm text-slate-400 mb-5 max-w-md">
          Hãy thêm phim từ máy tính/điện thoại, dán link MP4/HLS/YouTube hoặc chọn phim trong thư
          viện để bắt đầu chiếu.
        </p>
        <button
          onClick={onOpenAddMovie}
          className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-sm flex items-center gap-2 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Thêm phim đầu tiên
        </button>
      </div>
    );
  }

  const latestLive = liveCaption.entries[0]
    ? {
        speaker: liveCaption.entries[0].speaker,
        original: liveCaption.entries[0].originalText,
        translated: liveCaption.entries[0].translatedText,
      }
    : null;

  return (
    <div
      className={`flex gap-4 pb-4 ${
        layoutMode === 'side-by-side'
          ? 'flex-col lg:flex-row lg:h-[calc(100vh-2rem)] lg:pb-0'
          : 'flex-col'
      }`}
    >
      {/* TOP / LEFT STAGE COLUMN: MOVIE PLAYER */}
      <div
        className={`w-full flex flex-col min-w-0 space-y-4 ${
          layoutMode === 'side-by-side' ? 'lg:flex-1 lg:overflow-y-auto pr-0 lg:pr-1' : ''
        }`}
      >
        <VideoStage
          movie={movie}
          settings={settings}
          activeDialogue={activeDialogue}
          liveInterimText={liveCaption.interimText}
          liveLatestTranslated={liveCaption.isListening ? latestLive : null}
          currentTime={currentTime}
          seekRequest={seekRequest}
          hasNextMovie={Boolean(nextMovie)}
          onTimeUpdate={handleTimeUpdate}
          onEnded={() => {
            if (nextMovie) onSelectMovie(nextMovie.id);
          }}
          onNextMovie={() => {
            if (nextMovie) onSelectMovie(nextMovie.id);
          }}
          onRelinkLocalFile={(file) => onRelinkLocalVideo(movie.id, file)}
          onChangeSubtitleMode={(subtitleMode) => onUpdateSettings({ subtitleMode })}
        />

        {/* Movie Meta & Quick Controls */}
        <div className="p-4 rounded-2xl bg-[#0d111b] border border-white/8 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-base sm:text-lg font-extrabold text-white truncate">
                {movie.title}
              </h1>
              {movie.genre && (
                <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/25">
                  {movie.genre}
                </span>
              )}
              {movie.year && <span className="text-xs text-slate-400">{movie.year}</span>}
            </div>
            {movie.description && (
              <p className="text-xs text-slate-400 mt-1 line-clamp-2">{movie.description}</p>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => onToggleFavorite(movie.id)}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border transition cursor-pointer ${
                movie.isFavorite
                  ? 'bg-rose-500/20 border-rose-500/40 text-rose-300'
                  : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
              }`}
            >
              <Heart className={`w-4 h-4 ${movie.isFavorite ? 'fill-rose-400 text-rose-400' : ''}`} />
              Yêu thích
            </button>

            <button
              onClick={onOpenAddMovie}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-slate-200 transition cursor-pointer"
            >
              <Plus className="w-4 h-4 text-amber-400" />
              Mở phim khác
            </button>

            <button
              onClick={() =>
                setLayoutMode((m) => (m === 'top-bottom' ? 'side-by-side' : 'top-bottom'))
              }
              className="hidden lg:flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-slate-200 transition cursor-pointer"
              title="Đổi bố cục Trên-Dưới hoặc Trái-Phải"
            >
              {layoutMode === 'top-bottom' ? (
                <>
                  <Rows2 className="w-4 h-4 text-amber-400" />
                  Trên / Dưới
                </>
              ) : (
                <>
                  <Columns2 className="w-4 h-4 text-amber-400" />
                  Trái / Phải
                </>
              )}
            </button>

            <button
              onClick={() => setShowDialoguePanel((v) => !v)}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-violet-500/15 hover:bg-violet-500/25 border border-violet-500/30 text-xs font-semibold text-violet-200 transition cursor-pointer"
              title="Ẩn/Hiện khung lời thoại & dịch"
            >
              {showDialoguePanel ? (
                <PanelBottomClose className="w-4 h-4" />
              ) : (
                <PanelBottomOpen className="w-4 h-4" />
              )}
              Khung lời thoại
            </button>
          </div>
        </div>

        {/* Active Dialogue Spotlight Banner (especially great on mobile or when panel collapsed) */}
        {activeDialogue && !showDialoguePanel && (
          <div className="p-4 rounded-2xl bg-gradient-to-r from-amber-500/15 via-slate-900 to-violet-500/15 border border-amber-500/30">
            <div className="flex items-center gap-2 mb-1">
              <Sparkles className="w-4 h-4 text-amber-400" />
              <span className="text-xs font-bold text-amber-300 uppercase">
                {activeDialogue.speaker || 'Lời thoại đang phát'}
              </span>
            </div>
            <p className="text-sm text-slate-300">{activeDialogue.originalText}</p>
            {activeDialogue.translatedText && (
              <p className="text-base font-bold text-amber-300 mt-0.5">
                {activeDialogue.translatedText}
              </p>
            )}
          </div>
        )}

        {/* UP-NEXT PLAYLIST QUEUE */}
        <div className="p-4 rounded-2xl bg-[#0d111b] border border-white/8">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <ListVideo className="w-4 h-4 text-amber-400" />
              <h2 className="text-sm font-bold text-white">
                {activePlaylist ? `Danh sách đang phát: ${activePlaylist.name}` : 'Hàng chờ phim'}
              </h2>
            </div>
            <span className="text-xs text-slate-400">{queueMovies.length} phim</span>
          </div>

          <div className="flex gap-3 overflow-x-auto pb-1">
            {queueMovies.map((item) => {
              const isCurrent = item.id === movie.id;
              return (
                <button
                  key={item.id}
                  onClick={() => onSelectMovie(item.id)}
                  className={`shrink-0 w-52 text-left rounded-xl p-2 border transition cursor-pointer ${
                    isCurrent
                      ? 'bg-amber-500/15 border-amber-500/50'
                      : 'bg-slate-900/70 border-white/8 hover:border-white/20'
                  }`}
                >
                  <div className="relative aspect-video rounded-lg overflow-hidden bg-slate-950 mb-2">
                    {item.posterUrl ? (
                      <img
                        src={item.posterUrl}
                        alt={item.title}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-slate-800 to-slate-950 text-amber-400">
                        <Play className="w-6 h-6" />
                      </div>
                    )}
                    {isCurrent && (
                      <span className="absolute top-1.5 left-1.5 px-2 py-0.5 rounded-md bg-amber-500 text-slate-950 text-[10px] font-extrabold">
                        ĐANG CHIẾU
                      </span>
                    )}
                    {item.duration ? (
                      <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/80 text-[10px] font-mono text-white">
                        {formatDuration(item.duration)}
                      </span>
                    ) : null}
                  </div>
                  <p className="text-xs font-bold text-white truncate">{item.title}</p>
                  <p className="text-[11px] text-slate-400 truncate">
                    {item.dialogues.length} câu thoại • {item.characters.length} nhân vật
                  </p>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* BOTTOM / RIGHT: INTERACTIVE CHARACTER DIALOGUE & TRANSLATION FRAME */}
      {showDialoguePanel && (
        <div
          className={
            layoutMode === 'side-by-side'
              ? 'w-full lg:w-[400px] xl:w-[430px] shrink-0 h-[520px] lg:h-full'
              : 'w-full h-[460px] sm:h-[500px]'
          }
        >
          <DialoguePanel
            movie={movie}
            settings={settings}
            currentTime={currentTime}
            activeDialogueId={activeDialogue?.id}
            liveCaption={liveCaption}
            onSeekTo={handleSeekTo}
            onImportDialogues={(dialogues, characters) =>
              onImportDialogues(movie.id, dialogues, characters)
            }
            onAddDialogue={(line) => onAddDialogue(movie.id, line)}
            onUpdateDialogue={(lineId, patch) => onUpdateDialogue(movie.id, lineId, patch)}
            onApplyBatchTranslation={(map) => onApplyBatchTranslation(movie.id, map)}
            onDeleteDialogue={(lineId) => onDeleteDialogue(movie.id, lineId)}
            onUpsertCharacter={(profile, prevName) =>
              onUpsertCharacter(movie.id, profile, prevName)
            }
            onUpdateSettings={onUpdateSettings}
          />
        </div>
      )}
    </div>
  );
};
