import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  Maximize,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  RotateCcw,
  RotateCw,
  Subtitles,
  Upload,
  Volume2,
  VolumeX,
  SkipForward,
  Sparkles,
} from 'lucide-react';
import type {
  AppSettings,
  CharacterProfile,
  DialogueLine,
  MovieItem,
  SubtitleDisplayMode,
} from '../../types';
import { extractYouTubeId, formatDuration } from '../../utils/mediaUtils';

interface VideoStageProps {
  movie: MovieItem;
  settings: AppSettings;
  activeDialogue: DialogueLine | null;
  liveInterimText?: string;
  liveLatestTranslated?: { speaker: string; original: string; translated?: string } | null;
  currentTime: number;
  seekRequest: { time: number; nonce: number } | null;
  hasNextMovie?: boolean;
  onTimeUpdate: (time: number, duration: number) => void;
  onEnded?: () => void;
  onNextMovie?: () => void;
  onRelinkLocalFile?: (file: File) => void;
  onChangeSubtitleMode: (mode: SubtitleDisplayMode) => void;
}

const FONT_SIZE_CLASSES: Record<AppSettings['subtitleFontSize'], { orig: string; trans: string }> = {
  sm: { orig: 'text-xs sm:text-sm', trans: 'text-sm sm:text-base' },
  md: { orig: 'text-sm sm:text-base', trans: 'text-base sm:text-lg' },
  lg: { orig: 'text-base sm:text-lg', trans: 'text-lg sm:text-2xl' },
  xl: { orig: 'text-lg sm:text-xl', trans: 'text-xl sm:text-3xl' },
};

const MODE_LABELS: Record<SubtitleDisplayMode, string> = {
  bilingual: 'Song ngữ',
  translated: 'Chỉ dịch',
  original: 'Bản gốc',
  off: 'Tắt phụ đề',
};

const MODE_CYCLE: SubtitleDisplayMode[] = ['bilingual', 'translated', 'original', 'off'];

export const VideoStage: React.FC<VideoStageProps> = ({
  movie,
  settings,
  activeDialogue,
  liveInterimText,
  liveLatestTranslated,
  currentTime,
  seekRequest,
  hasNextMovie,
  onTimeUpdate,
  onEnded,
  onNextMovie,
  onRelinkLocalFile,
  onChangeSubtitleMode,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const relinkInputRef = useRef<HTMLInputElement>(null);
  const hideTimerRef = useRef<number | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [duration, setDuration] = useState(movie.duration || 0);
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [ytRunning, setYtRunning] = useState(false);

  const youtubeId = useMemo(
    () => (movie.sourceType === 'youtube' ? extractYouTubeId(movie.sourceUrl) : null),
    [movie.sourceType, movie.sourceUrl]
  );

  // Character color lookup
  const characterColorMap = useMemo(() => {
    const map = new Map<string, CharacterProfile>();
    movie.characters.forEach((c) => map.set(c.name.toLowerCase(), c));
    return map;
  }, [movie.characters]);

  const activeCharColor = activeDialogue?.speaker
    ? characterColorMap.get(activeDialogue.speaker.toLowerCase())?.color || '#f59e0b'
    : '#f59e0b';

  // Reset error & setup video source / HLS
  useEffect(() => {
    setMediaError(null);
    setIsPlaying(false);
    setDuration(movie.duration || 0);

    if (youtubeId) return;
    const video = videoRef.current;
    if (!video) return;

    let hls: Hls | null = null;
    const src = movie.sourceUrl;

    if (!src) {
      setMediaError('Chưa có nguồn video. Hãy chọn tệp video từ máy hoặc nhập URL.');
      return;
    }

    if (movie.sourceType === 'hls' || src.toLowerCase().includes('.m3u8')) {
      if (Hls.isSupported()) {
        hls = new Hls({ enableWorker: true });
        hls.loadSource(src);
        hls.attachMedia(video);
        hls.on(Hls.Events.ERROR, (_e, data) => {
          if (data.fatal) {
            setMediaError('Không thể tải luồng HLS (.m3u8). Kiểm tra lại đường dẫn hoặc CORS nguồn phát.');
          }
        });
      } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
        video.src = src;
      } else {
        setMediaError('Trình duyệt không hỗ trợ phát định dạng HLS (.m3u8).');
      }
    } else {
      video.src = src;
    }

    if (movie.lastPosition && movie.lastPosition > 3) {
      const handleLoaded = () => {
        if (video.duration && movie.lastPosition! < video.duration - 5) {
          video.currentTime = movie.lastPosition!;
        }
      };
      video.addEventListener('loadedmetadata', handleLoaded, { once: true });
    }

    return () => {
      if (hls) {
        hls.destroy();
      }
    };
  }, [movie.id, movie.sourceUrl, movie.sourceType, youtubeId]);

  // YouTube fallback timer so user can sync dialogue script with YouTube embeds
  useEffect(() => {
    if (!youtubeId || !ytRunning) return;
    const timer = window.setInterval(() => {
      onTimeUpdate(currentTime + 0.5, duration || 3600);
    }, 500);
    return () => window.clearInterval(timer);
  }, [youtubeId, ytRunning, currentTime, duration, onTimeUpdate]);

  // External seek request (e.g. clicking a dialogue line)
  useEffect(() => {
    if (!seekRequest) return;
    if (youtubeId) {
      onTimeUpdate(seekRequest.time, duration || 3600);
      return;
    }
    const video = videoRef.current;
    if (video) {
      video.currentTime = Math.max(0, seekRequest.time);
      onTimeUpdate(video.currentTime, video.duration || duration);
    }
  }, [seekRequest]);

  // Fullscreen listener
  useEffect(() => {
    const handleFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => document.removeEventListener('fullscreenchange', handleFsChange);
  }, []);

  const revealControls = useCallback(() => {
    setShowControls(true);
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    hideTimerRef.current = window.setTimeout(() => {
      if (isPlaying) setShowControls(false);
    }, 3200);
  }, [isPlaying]);

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      video.play().catch(() => {});
    } else {
      video.pause();
    }
    revealControls();
  }, [revealControls]);

  const skipBy = useCallback(
    (delta: number) => {
      if (youtubeId) {
        onTimeUpdate(Math.max(0, currentTime + delta), duration || 3600);
        return;
      }
      const video = videoRef.current;
      if (!video) return;
      video.currentTime = Math.max(0, Math.min(video.duration || 99999, video.currentTime + delta));
      revealControls();
    },
    [youtubeId, currentTime, duration, onTimeUpdate, revealControls]
  );

  const toggleMute = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = !video.muted;
    setIsMuted(video.muted);
  }, []);

  const handleVolumeChange = (val: number) => {
    const video = videoRef.current;
    if (!video) return;
    video.volume = val;
    video.muted = val === 0;
    setVolume(val);
    setIsMuted(val === 0);
  };

  const cycleSpeed = () => {
    const speeds = [0.5, 0.75, 1, 1.25, 1.5, 2];
    const next = speeds[(speeds.indexOf(playbackRate) + 1) % speeds.length];
    setPlaybackRate(next);
    if (videoRef.current) videoRef.current.playbackRate = next;
  };

  const cycleSubtitleMode = useCallback(() => {
    const idx = MODE_CYCLE.indexOf(settings.subtitleMode);
    const next = MODE_CYCLE[(idx + 1) % MODE_CYCLE.length];
    onChangeSubtitleMode(next);
  }, [settings.subtitleMode, onChangeSubtitleMode]);

  const toggleFullscreen = useCallback(async () => {
    const el = containerRef.current;
    if (!el) return;
    try {
      if (!document.fullscreenElement) {
        await el.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // ignore
    }
  }, []);

  const togglePiP = async () => {
    const video = videoRef.current;
    if (!video || !document.pictureInPictureEnabled) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        await video.requestPictureInPicture();
      }
    } catch {
      // ignore
    }
  };

  // Keyboard shortcuts for desktop cinema experience
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')
      ) {
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        skipBy(5);
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        skipBy(-5);
      } else if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        void toggleFullscreen();
      } else if (e.key.toLowerCase() === 'm') {
        e.preventDefault();
        toggleMute();
      } else if (e.key.toLowerCase() === 'c') {
        e.preventDefault();
        cycleSubtitleMode();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [togglePlay, skipBy, toggleFullscreen, toggleMute, cycleSubtitleMode]);

  const fontClasses = FONT_SIZE_CLASSES[settings.subtitleFontSize];

  const showSubtitleBox =
    settings.subtitleMode !== 'off' &&
    (Boolean(activeDialogue) || Boolean(liveInterimText) || Boolean(liveLatestTranslated));

  return (
    <div
      ref={containerRef}
      onMouseMove={revealControls}
      onMouseLeave={() => isPlaying && setShowControls(false)}
      className="relative shrink-0 w-full aspect-video bg-black rounded-2xl overflow-hidden border border-white/10 shadow-2xl shadow-black/60 select-none group"
    >
      {/* Hidden input to re-link local video file if browser reloaded */}
      <input
        ref={relinkInputRef}
        type="file"
        accept="video/*,.mkv,.mp4,.webm,.mov"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f && onRelinkLocalFile) {
            onRelinkLocalFile(f);
            setMediaError(null);
          }
          e.target.value = '';
        }}
      />

      {youtubeId ? (
        <div className="w-full h-full relative">
          <iframe
            src={`https://www.youtube.com/embed/${youtubeId}?rel=0&modestbranding=1`}
            title={movie.title}
            className="w-full h-full border-0"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
            allowFullScreen
          />
          {/* Floating Sync Bar for YouTube subtitles */}
          <div className="absolute top-3 right-3 z-20 flex items-center gap-2 bg-slate-950/85 backdrop-blur-md border border-white/15 rounded-full px-3 py-1.5 text-xs">
            <span className="text-slate-300 font-mono">{formatDuration(currentTime)}</span>
            <button
              onClick={() => setYtRunning((v) => !v)}
              className={`px-2.5 py-0.5 rounded-full font-semibold transition ${
                ytRunning
                  ? 'bg-amber-500 text-slate-950'
                  : 'bg-white/10 text-slate-200 hover:bg-white/20'
              }`}
            >
              {ytRunning ? 'Đang chạy phụ đề' : 'Chạy đồng bộ thoại'}
            </button>
          </div>
        </div>
      ) : (
        <video
          ref={videoRef}
          poster={movie.posterUrl}
          playsInline
          onClick={togglePlay}
          onDoubleClick={toggleFullscreen}
          onPlay={() => {
            setIsPlaying(true);
            setMediaError(null);
            revealControls();
          }}
          onPause={() => {
            setIsPlaying(false);
            setShowControls(true);
          }}
          onLoadedMetadata={(e) => {
            const d = e.currentTarget.duration;
            if (Number.isFinite(d)) setDuration(d);
          }}
          onTimeUpdate={(e) => {
            const v = e.currentTarget;
            onTimeUpdate(v.currentTime, v.duration || duration);
          }}
          onEnded={() => {
            setIsPlaying(false);
            setShowControls(true);
            onEnded?.();
          }}
          onError={() => {
            if (movie.sourceType === 'local' || movie.sourceUrl.startsWith('blob:')) {
              setMediaError(
                'Tệp video cục bộ đã hết phiên sau khi tải lại trang. Hãy chọn lại tệp video từ máy của bạn để tiếp tục xem.'
              );
            } else {
              setMediaError(
                'Không thể phát nguồn video này trực tiếp. Kiểm tra kết nối mạng hoặc thử nguồn MP4/M3U8 khác.'
              );
            }
          }}
          className="w-full h-full object-contain bg-black cursor-pointer"
        />
      )}

      {/* Error State Overlay */}
      {mediaError && !youtubeId && (
        <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-slate-950/90 backdrop-blur-sm p-6 text-center">
          <div className="w-12 h-12 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center mb-3 text-amber-400">
            <Upload className="w-6 h-6" />
          </div>
          <p className="text-sm sm:text-base text-slate-200 max-w-md mb-4">{mediaError}</p>
          {onRelinkLocalFile && (
            <button
              onClick={() => relinkInputRef.current?.click()}
              className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm transition flex items-center gap-2 cursor-pointer"
            >
              <Upload className="w-4 h-4" />
              Chọn tệp video từ máy
            </button>
          )}
        </div>
      )}

      {/* BILINGUAL CHARACTER SUBTITLE OVERLAY */}
      {showSubtitleBox && (
        <div
          className={`pointer-events-none absolute inset-x-3 sm:inset-x-8 z-20 flex flex-col items-center text-center transition-all duration-200 ${
            showControls && !youtubeId ? 'bottom-16 sm:bottom-20' : 'bottom-4 sm:bottom-6'
          }`}
        >
          <div
            className="max-w-3xl rounded-2xl px-4 py-2 sm:px-5 sm:py-2.5 backdrop-blur-md border border-white/10 shadow-xl transition-all"
            style={{ backgroundColor: `rgba(7, 9, 15, ${settings.subtitleBgOpacity})` }}
          >
            {activeDialogue ? (
              <>
                {settings.showCharacterBadges && activeDialogue.speaker && (
                  <div className="flex items-center justify-center gap-1.5 mb-1">
                    <span
                      className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] sm:text-xs font-bold tracking-wide uppercase shadow"
                      style={{
                        backgroundColor: `${activeCharColor}26`,
                        color: activeCharColor,
                        border: `1px solid ${activeCharColor}66`,
                      }}
                    >
                      <span
                        className="w-1.5 h-1.5 rounded-full"
                        style={{ backgroundColor: activeCharColor }}
                      />
                      {activeDialogue.speaker}
                    </span>
                  </div>
                )}

                {(settings.subtitleMode === 'bilingual' ||
                  settings.subtitleMode === 'original') && (
                  <p
                    className={`${fontClasses.orig} text-slate-200/95 font-medium leading-snug subtitle-shadow whitespace-pre-line`}
                  >
                    {activeDialogue.originalText}
                  </p>
                )}

                {(settings.subtitleMode === 'bilingual' ||
                  settings.subtitleMode === 'translated') && (
                  <p
                    className={`${fontClasses.trans} text-amber-300 font-bold leading-snug mt-0.5 subtitle-shadow whitespace-pre-line`}
                  >
                    {activeDialogue.translatedText?.trim() ||
                      (settings.subtitleMode === 'translated' ? activeDialogue.originalText : '')}
                  </p>
                )}
              </>
            ) : liveInterimText || liveLatestTranslated ? (
              <div className="space-y-0.5">
                <div className="flex items-center justify-center gap-1.5 text-[11px] font-semibold text-violet-300 uppercase">
                  <Sparkles className="w-3 h-3" />
                  <span>Nghe & Dịch trực tiếp • {liveLatestTranslated?.speaker || 'Nhân vật'}</span>
                </div>
                <p className={`${fontClasses.orig} text-slate-200 subtitle-shadow`}>
                  {liveInterimText || liveLatestTranslated?.original}
                </p>
                {liveLatestTranslated?.translated && (
                  <p className={`${fontClasses.trans} text-amber-300 font-bold subtitle-shadow`}>
                    {liveLatestTranslated.translated}
                  </p>
                )}
              </div>
            ) : null}
          </div>
        </div>
      )}

      {/* Center Play Overlay when paused (HTML5/HLS) */}
      {!youtubeId && !isPlaying && !mediaError && (
        <button
          onClick={togglePlay}
          aria-label="Phát phim"
          className="absolute inset-0 m-auto w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-amber-500/90 hover:bg-amber-400 text-slate-950 flex items-center justify-center shadow-2xl shadow-amber-500/40 transition transform hover:scale-105 cursor-pointer z-10"
        >
          <Play className="w-8 h-8 sm:w-9 sm:h-9 fill-slate-950 ml-1" />
        </button>
      )}

      {/* Custom Cinema Controls Bar (HTML5/HLS) */}
      {!youtubeId && (
        <div
          className={`absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/95 via-black/70 to-transparent px-3 sm:px-5 pb-3 pt-10 transition-opacity duration-250 ${
            showControls || !isPlaying ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
        >
          {/* Seek Bar */}
          <div className="flex items-center gap-2.5 mb-2">
            <span className="text-[11px] sm:text-xs font-mono text-slate-300 min-w-[42px]">
              {formatDuration(currentTime)}
            </span>
            <input
              type="range"
              min={0}
              max={duration || 100}
              step={0.1}
              value={Math.min(currentTime, duration || 100)}
              onChange={(e) => {
                const t = Number(e.target.value);
                if (videoRef.current) videoRef.current.currentTime = t;
                onTimeUpdate(t, duration);
              }}
              className="cinema-slider flex-1"
            />
            <span className="text-[11px] sm:text-xs font-mono text-slate-400 min-w-[42px] text-right">
              {formatDuration(duration)}
            </span>
          </div>

          {/* Control Buttons */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1 sm:gap-2">
              <button
                onClick={togglePlay}
                className="p-2 rounded-xl hover:bg-white/15 text-white transition cursor-pointer"
                title={isPlaying ? 'Tạm dừng (Space)' : 'Phát (Space)'}
              >
                {isPlaying ? <Pause className="w-5 h-5" /> : <Play className="w-5 h-5 fill-white" />}
              </button>

              <button
                onClick={() => skipBy(-10)}
                className="p-2 rounded-xl hover:bg-white/15 text-slate-200 transition cursor-pointer hidden xs:inline-flex"
                title="Lùi 10 giây"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
              <button
                onClick={() => skipBy(10)}
                className="p-2 rounded-xl hover:bg-white/15 text-slate-200 transition cursor-pointer hidden xs:inline-flex"
                title="Tua 10 giây"
              >
                <RotateCw className="w-4 h-4" />
              </button>

              {hasNextMovie && onNextMovie && (
                <button
                  onClick={onNextMovie}
                  className="p-2 rounded-xl hover:bg-white/15 text-slate-200 transition cursor-pointer"
                  title="Phim tiếp theo trong danh sách"
                >
                  <SkipForward className="w-4 h-4" />
                </button>
              )}

              {/* Volume */}
              <div className="hidden sm:flex items-center gap-1.5 ml-1">
                <button
                  onClick={toggleMute}
                  className="p-2 rounded-xl hover:bg-white/15 text-slate-200 transition cursor-pointer"
                  title="Tắt/Bật tiếng (M)"
                >
                  {isMuted || volume === 0 ? (
                    <VolumeX className="w-4 h-4 text-rose-400" />
                  ) : (
                    <Volume2 className="w-4 h-4" />
                  )}
                </button>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={isMuted ? 0 : volume}
                  onChange={(e) => handleVolumeChange(Number(e.target.value))}
                  className="cinema-slider w-20"
                />
              </div>
            </div>

            <div className="flex items-center gap-1 sm:gap-1.5">
              {/* Quick Subtitle Mode */}
              <button
                onClick={cycleSubtitleMode}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer ${
                  settings.subtitleMode === 'off'
                    ? 'bg-white/10 text-slate-400'
                    : 'bg-amber-500/20 text-amber-300 border border-amber-500/35 hover:bg-amber-500/30'
                }`}
                title="Đổi chế độ phụ đề (Phím C)"
              >
                <Subtitles className="w-4 h-4" />
                <span className="hidden sm:inline">{MODE_LABELS[settings.subtitleMode]}</span>
              </button>

              <button
                onClick={cycleSpeed}
                className="px-2 py-1.5 rounded-xl hover:bg-white/15 text-xs font-mono font-semibold text-slate-200 transition cursor-pointer"
                title="Tốc độ phát"
              >
                {playbackRate}x
              </button>

              <button
                onClick={togglePiP}
                className="p-2 rounded-xl hover:bg-white/15 text-slate-200 transition cursor-pointer hidden sm:inline-flex"
                title="Cửa sổ nổi (Picture-in-Picture)"
              >
                <PictureInPicture2 className="w-4 h-4" />
              </button>

              <button
                onClick={toggleFullscreen}
                className="p-2 rounded-xl hover:bg-white/15 text-white transition cursor-pointer"
                title="Toàn màn hình (Phím F)"
              >
                {isFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
