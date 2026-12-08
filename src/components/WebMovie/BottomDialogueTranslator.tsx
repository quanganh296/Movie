import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  Copy,
  Download,
  FileUp,
  Headphones,
  Languages,
  Loader2,
  Mic,
  MicOff,
  RefreshCw,
  ScanText,
  Send,
  Sparkles,
  Subtitles,
  Trash2,
  Volume2,
  Wand2,
  X,
} from 'lucide-react';
import type {
  AppSettings,
  DetectedSubtitleTrack,
  DialogueLine,
  TranslationStyle,
} from '../../types';
import {
  LIVE_CAPTION_LANGUAGES,
  SUPPORTED_LANGUAGES,
  TRANSLATION_STYLES,
  getLanguageShortLabel,
  refineDialogueTranslation,
  type RefinedTranslationResult,
} from '../../utils/translator';
import { exportSubtitles, parseSubtitleFile } from '../../utils/subtitleParser';
import { downloadTextFile, formatDuration } from '../../utils/mediaUtils';

interface AudioControllerLike {
  isElectron: boolean;
  hasAndroidCapture?: boolean;
  hasBrowserSpeech: boolean;
  hasAiAudioKey: boolean;
  isListening: boolean;
  activeMode: string | null;
  audioLevelRef: React.MutableRefObject<number>;
  isProcessingChunk: boolean;
  modelProgress?: { status: string; file: string; progress: number; modelId: string } | null;
  detectedLang?: string;
  resetDetectedLang?: () => void;
  interimText: string;
  statusLabel: string;
  error: string | null;
  clearError: () => void;
  startSmart: () => void;
  startSystemAudio: () => void;
  startMicAiAudio: () => void;
  startBrowserSpeech: () => void;
  stop: () => void;
}

/**
 * 60fps GPU-animated 5-bar live equalizer driven via requestAnimationFrame + Ref
 * Costs ZERO React re-renders while listening to movie audio!
 */
const LiveEqualizerBars = React.memo(
  ({ levelRef }: { levelRef: React.MutableRefObject<number> }) => {
    const barRefs = useRef<Array<HTMLSpanElement | null>>([]);

    useEffect(() => {
      let rafId = 0;
      const weights = [0.55, 0.9, 1.0, 0.85, 0.5];
      let phase = 0;

      const tick = () => {
        phase += 0.22;
        const lvl = Math.max(0.12, Math.min(1, levelRef.current));
        for (let i = 0; i < 5; i++) {
          const el = barRefs.current[i];
          if (!el) continue;
          const wave = 0.65 + 0.35 * Math.sin(phase + i * 1.1);
          const scale = Math.max(0.22, Math.min(1, lvl * weights[i] * wave));
          el.style.transform = `scaleY(${scale.toFixed(2)})`;
        }
        rafId = window.requestAnimationFrame(tick);
      };

      rafId = window.requestAnimationFrame(tick);
      return () => window.cancelAnimationFrame(rafId);
    }, [levelRef]);

    return (
      <span className="inline-flex items-end gap-[2px] h-3.5 px-0.5" aria-hidden="true">
        {[0, 1, 2, 3, 4].map((idx) => (
          <span
            key={idx}
            ref={(el) => {
              barRefs.current[idx] = el;
            }}
            className="w-[2.5px] h-full rounded-full bg-amber-300 origin-bottom will-change-transform"
            style={{ transform: 'scaleY(0.3)' }}
          />
        ))}
      </span>
    );
  }
);

interface DialogueHistoryRowProps {
  line: DialogueLine;
  isActive: boolean;
  isCopied: boolean;
  canSeek: boolean;
  onSeek?: (timeSec: number) => void;
  onRetranslate: (line: DialogueLine) => void;
  onRefine: (line: DialogueLine) => void;
  onCopy: (line: DialogueLine) => void;
  activeRef?: React.RefObject<HTMLDivElement | null>;
}

const DialogueHistoryRow = React.memo<DialogueHistoryRowProps>(
  ({ line, isActive, isCopied, canSeek, onSeek, onRetranslate, onRefine, onCopy, activeRef }) => (
    <div
      ref={isActive ? activeRef : undefined}
      onClick={() => {
        if (canSeek && onSeek && line.startTime > 0) {
          onSeek(line.startTime);
        }
      }}
      className={`cf-row-in group p-2.5 rounded-xl border transition-all duration-200 ${
        canSeek && line.startTime > 0 ? 'cursor-pointer' : ''
      } ${
        isActive
          ? 'bg-amber-500/14 border-amber-500/50 shadow-sm shadow-amber-500/10'
          : 'bg-[#0e1320]/85 border-white/6 hover:border-white/15 hover:bg-[#131a2c]/90'
      }`}
    >
      <div className="flex items-center justify-between gap-2 mb-0.5">
        <div className="flex items-center gap-1.5 min-w-0">
          {line.speaker && (
            <span className="text-[10px] font-bold text-violet-300 truncate">
              [{line.speaker}]
            </span>
          )}
          {line.startTime > 0 && (
            <span className="text-[10px] font-mono text-slate-500">
              {formatDuration(line.startTime)}
            </span>
          )}
        </div>

        <div
          className="flex items-center gap-1 opacity-70 sm:opacity-0 group-hover:opacity-100 transition-opacity duration-150"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            onClick={() => onRetranslate(line)}
            className="p-1 rounded hover:bg-white/12 text-slate-400 hover:text-amber-300 cursor-pointer"
            title="Dịch lại câu này"
          >
            <RefreshCw className="w-3 h-3" />
          </button>
          <button
            onClick={() => onRefine(line)}
            className="p-1 rounded hover:bg-violet-500/25 text-slate-400 hover:text-violet-200 cursor-pointer"
            title="Phân tích & Dịch sâu hơn"
          >
            <Wand2 className="w-3 h-3" />
          </button>
          <button
            onClick={() => onCopy(line)}
            className="p-1 rounded hover:bg-white/12 text-slate-400 hover:text-white cursor-pointer"
            title="Chép"
          >
            {isCopied ? (
              <Check className="w-3 h-3 text-emerald-400" />
            ) : (
              <Copy className="w-3 h-3" />
            )}
          </button>
        </div>
      </div>

      <p className="text-[11px] text-slate-300 leading-snug">{line.originalText}</p>
      {line.isTranslating ? (
        <div className="h-3.5 w-3/4 rounded cf-shimmer-bar mt-1" />
      ) : (
        <p
          className={`cf-trans-reveal text-xs sm:text-[13px] font-bold mt-0.5 leading-snug ${
            isActive ? 'text-amber-300' : 'text-amber-200/90'
          }`}
        >
          {line.translatedText || 'Chưa dịch'}
        </p>
      )}
      {line.note && <p className="text-[10px] text-violet-300/90 mt-0.5">💡 {line.note}</p>}
    </div>
  )
);

interface ScreenOcrControllerLike {
  isSupported: boolean;
  isScanning: boolean;
  isProcessingFrame: boolean;
  ocrProgress: { status: string; progress: number; lang: string } | null;
  detectedLang: string;
  error: string | null;
  clearError: () => void;
  applyPreset: (preset: 'bottom' | 'lower-mid' | 'top' | 'wide') => void;
  nudgeBox: (deltaTop: number, deltaHeight?: number) => void;
  start: () => void;
  stop: () => void;
  toggle: () => void;
  scanNow: () => void;
}

interface BottomDialogueTranslatorProps {
  movieTitle: string;
  currentTime: number;
  isVideoPlaying: boolean;
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  // Synced subtitle script (from intercepted web track or loaded .SRT/.VTT file)
  syncedScript: DialogueLine[];
  scriptLabel: string | null;
  subtitleOffset: number;
  onChangeOffset: (delta: number) => void;
  onLoadScriptLines: (lines: DialogueLine[], label: string) => void;
  onClearScript: () => void;
  onBatchTranslateScript: () => Promise<void>;
  isBatchTranslating: boolean;
  batchProgress: { done: number; total: number } | null;
  // Live captured dialogue history (from DOM captions, textTracks, Audio Loopback, Mic, Manual)
  liveHistory: DialogueLine[];
  onSubmitManualText: (text: string, speaker?: string) => Promise<void>;
  onUpdateLineTranslation: (lineId: string, translatedText: string, note?: string) => void;
  onRetranslateLine: (line: DialogueLine) => Promise<void>;
  onClearLiveHistory: () => void;
  onSeekVideo?: (timeSec: number) => void;
  // Intercepted web subtitle tracks from Electron network sniffer
  detectedTracks: DetectedSubtitleTrack[];
  onLoadDetectedTrack: (track: DetectedSubtitleTrack) => Promise<void>;
  loadingTrackUrl: string | null;
  // Audio capture controller
  audio: AudioControllerLike;
  // Video Screen Subtitle OCR controller
  screenOcr?: ScreenOcrControllerLike;
  onOpenSettings?: () => void;
  onModalVisibilityChange?: (open: boolean) => void;
}

export const BottomDialogueTranslator: React.FC<BottomDialogueTranslatorProps> = ({
  movieTitle,
  currentTime,
  settings,
  onUpdateSettings,
  syncedScript,
  scriptLabel,
  subtitleOffset,
  onChangeOffset,
  onLoadScriptLines,
  onClearScript,
  onBatchTranslateScript,
  isBatchTranslating,
  batchProgress,
  liveHistory,
  onSubmitManualText,
  onUpdateLineTranslation,
  onRetranslateLine,
  onClearLiveHistory,
  onSeekVideo,
  detectedTracks,
  onLoadDetectedTrack,
  loadingTrackUrl,
  audio,
  screenOcr,
  onOpenSettings,
  onModalVisibilityChange,
}) => {
  const [quickInput, setQuickInput] = useState('');
  const [showGlossaryPopover, setShowGlossaryPopover] = useState(false);
  const [glossaryDraft, setGlossaryDraft] = useState(settings.movieGlossary || '');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [refiningLine, setRefiningLine] = useState<DialogueLine | null>(null);
  const [refineLoading, setRefineLoading] = useState(false);
  const [refineResult, setRefineResult] = useState<RefinedTranslationResult | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const activeItemRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setGlossaryDraft(settings.movieGlossary || '');
  }, [settings.movieGlossary]);

  useEffect(() => {
    onModalVisibilityChange?.(Boolean(refiningLine));
  }, [refiningLine, onModalVisibilityChange]);

  const effectiveTime = Math.max(0, currentTime + subtitleOffset);

  const activeSyncedLine = useMemo(() => {
    if (syncedScript.length === 0) return null;
    return (
      syncedScript.find((l) => effectiveTime >= l.startTime && effectiveTime <= l.endTime) ||
      syncedScript.find(
        (l) => effectiveTime >= l.startTime - 0.35 && effectiveTime <= l.endTime + 0.5
      ) ||
      null
    );
  }, [syncedScript, effectiveTime]);

  const isScriptMode = syncedScript.length > 0;
  const displayList = isScriptMode ? syncedScript : liveHistory;
  const spotlightLine = isScriptMode ? activeSyncedLine || syncedScript[0] : liveHistory[0] || null;

  // Auto-scroll active script line into view
  useEffect(() => {
    if (isScriptMode && activeSyncedLine && settings.autoScrollDialogue && activeItemRef.current) {
      activeItemRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [activeSyncedLine?.id, isScriptMode, settings.autoScrollDialogue]);

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const { dialogues } = parseSubtitleFile(text, file.name);
      if (dialogues.length > 0) {
        onLoadScriptLines(dialogues, file.name);
      }
    } finally {
      e.target.value = '';
    }
  };

  const handleExportSrt = () => {
    const lines = isScriptMode ? syncedScript : [...liveHistory].reverse();
    if (lines.length === 0) return;
    const srt = exportSubtitles(lines, 'srt', 'bilingual');
    const safeName = (movieTitle || 'cineflow-sub').replace(/[^\w\s-]/g, '').trim().slice(0, 40) || 'movie';
    downloadTextFile(`${safeName}-song-ngu.srt`, srt, 'text/plain;charset=utf-8');
  };

  const handleCopy = (line: DialogueLine) => {
    const payload = line.translatedText
      ? `${line.originalText}\n${line.translatedText}`
      : line.originalText;
    navigator.clipboard?.writeText(payload).catch(() => {});
    setCopiedId(line.id);
    window.setTimeout(() => setCopiedId(null), 1500);
  };

  const handleOpenRefine = async (line: DialogueLine) => {
    setRefiningLine(line);
    setRefineResult(null);
    setRefineLoading(true);
    try {
      const recent = displayList.slice(0, 6).map((l) => ({
        speaker: l.speaker,
        originalText: l.originalText,
        translatedText: l.translatedText,
      }));
      const res = await refineDialogueTranslation(line.originalText, line.translatedText, settings, {
        movieTitle,
        recentHistory: recent,
      });
      setRefineResult(res);
    } catch (err: any) {
      setRefineResult({
        best: line.translatedText || line.originalText,
        literal: line.originalText,
        alternatives: [],
        explanation: err?.message || 'Không thể phân tích sâu lúc này.',
      });
    } finally {
      setRefineLoading(false);
    }
  };

  const hasAiEngine =
    (settings.translationEngine === 'gemini' && Boolean(settings.geminiApiKey.trim())) ||
    (settings.translationEngine === 'openai' && Boolean(settings.openaiApiKey.trim()));

  return (
    <div className="flex flex-col h-full bg-[#090d17] border-t border-amber-500/30 select-text overflow-hidden">
      <input
        ref={fileInputRef}
        type="file"
        accept=".srt,.vtt,.ass,.ssa,.xml,.ttml,.txt"
        className="hidden"
        onChange={handleImportFile}
      />

      {/* COMPACT TOOLBAR */}
      <div className="px-2.5 sm:px-3 py-1.5 sm:py-2 bg-[#0e1424] border-b border-white/10 flex items-center justify-between gap-2 shrink-0 overflow-x-auto">
        {/* Left status & capture sources */}
        <div className="flex items-center gap-1.5 shrink-0">
          <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-500/35 text-[11px] font-extrabold text-amber-300 whitespace-nowrap">
            <Sparkles className="w-3.5 h-3.5" />
            Lời Thoại &amp; Dịch Chuẩn
          </span>

          {/* Audio Capture Controls */}
          {audio.isListening ? (
            <button
              onClick={audio.stop}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-500 hover:bg-rose-400 text-white text-[11px] font-extrabold shadow-lg shadow-rose-500/25 cursor-pointer"
            >
              <MicOff className="w-3.5 h-3.5" />
              Dừng nghe
              <LiveEqualizerBars levelRef={audio.audioLevelRef} />
            </button>
          ) : (
            <div className="flex items-center gap-1">
              {audio.isElectron || audio.hasAndroidCapture ? (
                <button
                  onClick={audio.isElectron ? audio.startSystemAudio : audio.startSmart}
                  className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 text-[11px] font-extrabold transition cursor-pointer"
                  title="Bắt trực tiếp âm thanh phát ra từ phim (không làm dừng phim, không lẫn tiếng ồn)"
                >
                  <Headphones className="w-3.5 h-3.5" />
                  Nghe âm thanh phim
                </button>
              ) : (
                <button
                  onClick={audio.startSmart}
                  className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 text-[11px] font-extrabold transition cursor-pointer"
                  title="Nghe lời thoại phim qua Micro và dịch theo thời gian thực"
                >
                  <Mic className="w-3.5 h-3.5" />
                  Nghe &amp; Dịch thoại
                </button>
              )}

              {(audio.isElectron || audio.hasAndroidCapture) && (
                <button
                  onClick={audio.startMicAiAudio}
                  className="p-1.5 rounded-lg bg-white/8 hover:bg-white/15 text-slate-300 cursor-pointer"
                  title="Hoặc thu qua Microphone loa ngoài (không làm dừng phim)"
                >
                  <Mic className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}

          {/* Video Screen Subtitle OCR Toggle Button (PC & Android Mobile) */}
          {screenOcr?.isSupported && (
            <button
              onClick={screenOcr.toggle}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-extrabold border transition cursor-pointer whitespace-nowrap ${
                screenOcr.isScanning
                  ? 'bg-cyan-500 text-slate-950 border-cyan-300 shadow-lg shadow-cyan-500/25'
                  : 'bg-cyan-500/15 hover:bg-cyan-500/25 border-cyan-500/40 text-cyan-200'
              }`}
              title="Quét trực tiếp chữ phụ đề đang hiện trên màn hình video (Nhật/Trung/Hàn/Anh...) và tự động dịch sang Tiếng Việt"
            >
              <ScanText className="w-3.5 h-3.5" />
              {screenOcr.isScanning ? 'Đang quét chữ' : 'Quét chữ video'}
            </button>
          )}

          {/* Audio/Spoken language */}
          <select
            value={settings.liveCaptionLang}
            onChange={(e) => onUpdateSettings({ liveCaptionLang: e.target.value })}
            className="px-2 py-1 rounded-lg bg-slate-950 border border-white/10 text-[11px] text-slate-200 focus:outline-none focus:border-amber-500"
            title="Ngôn ngữ giọng nói trong phim (chọn Tự động tìm ngôn ngữ hoặc chọn thẳng Nhật/Trung/Hàn/Anh)"
          >
            {LIVE_CAPTION_LANGUAGES.map((l) => (
              <option key={l.code} value={l.code} className="bg-slate-950">
                {l.label}
              </option>
            ))}
          </select>

          {/* Live Auto-Detected Language Badge */}
          {settings.liveCaptionLang === 'auto' && audio.detectedLang && (
            <button
              type="button"
              onClick={() => audio.resetDetectedLang?.()}
              className="px-2 py-1 rounded-lg bg-emerald-500/18 border border-emerald-500/40 text-[10px] font-bold text-emerald-200 whitespace-nowrap cursor-pointer hover:bg-emerald-500/28"
              title="Ngôn ngữ phim vừa tự động nhận diện (bấm để nhận diện lại khi đổi phim)"
            >
              🔍 {getLanguageShortLabel(audio.detectedLang)}
            </button>
          )}

          {/* Quick Local Whisper Model Selector (PC & Android Mobile: Speed vs Japanese/Chinese Accuracy) */}
          {(audio.isElectron || audio.hasAndroidCapture) && !audio.hasAiAudioKey && (
            <select
              value={settings.localWhisperModel || 'base'}
              onChange={(e) =>
                onUpdateSettings({
                  localWhisperModel: e.target.value as 'tiny' | 'base' | 'small',
                })
              }
              className="px-2 py-1 rounded-lg bg-slate-950 border border-emerald-500/30 text-[11px] text-emerald-200 focus:outline-none focus:border-emerald-400 whitespace-nowrap"
              title="Độ chuẩn nhận diện giọng nói miễn phí (Tiny siêu tốc ~60MB, Base cân bằng ~130MB, Small chuẩn nhất cho Nhật/Trung)"
            >
              <option value="tiny" className="bg-slate-950 text-white">
                ⚡ Siêu tốc (Tiny - Anh/Nhẹ)
              </option>
              <option value="base" className="bg-slate-950 text-white">
                🎯 Cân bằng (Base)
              </option>
              <option value="small" className="bg-slate-950 text-white">
                ⭐ Chuẩn Nhật/Trung (Small)
              </option>
            </select>
          )}

          <span className="text-[10px] text-slate-500">→</span>

          {/* Target language */}
          <select
            value={settings.targetLang}
            onChange={(e) => onUpdateSettings({ targetLang: e.target.value })}
            className="px-2 py-1 rounded-lg bg-slate-950 border border-white/10 text-[11px] text-amber-300 font-semibold focus:outline-none focus:border-amber-500"
            title="Ngôn ngữ dịch ra"
          >
            {SUPPORTED_LANGUAGES.map((l) => (
              <option key={l.code} value={l.code} className="bg-slate-950 text-white">
                {l.label}
              </option>
            ))}
          </select>

          {/* Translation Style */}
          <select
            value={settings.translationStyle}
            onChange={(e) =>
              onUpdateSettings({ translationStyle: e.target.value as TranslationStyle })
            }
            className="hidden sm:block px-2 py-1 rounded-lg bg-slate-950 border border-violet-500/30 text-[11px] text-violet-200 focus:outline-none focus:border-violet-400 whitespace-nowrap"
            title="Phong cách dịch phim"
          >
            {TRANSLATION_STYLES.map((st) => (
              <option key={st.id} value={st.id} className="bg-slate-950 text-white">
                {st.short}
              </option>
            ))}
          </select>
        </div>

        {/* Right tools */}
        <div className="flex items-center gap-1.5 shrink-0">
          {/* Detected Web Subtitle Track Picker */}
          {detectedTracks.length > 0 && (
            <div className="flex items-center gap-1">
              <button
                onClick={() => onLoadDetectedTrack(detectedTracks[0])}
                disabled={Boolean(loadingTrackUrl)}
                className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/45 text-emerald-200 text-[11px] font-bold cursor-pointer"
                title={`Nạp phụ đề vừa bắt được từ trang phim: ${detectedTracks[0].label}`}
              >
                {loadingTrackUrl ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Subtitles className="w-3.5 h-3.5" />
                )}
                <span className="max-w-[130px] truncate">
                  Nạp sub web ({detectedTracks.length})
                </span>
              </button>
            </div>
          )}

          {/* Synced Script Controls */}
          {isScriptMode && (
            <div className="flex items-center gap-1 px-2 py-0.5 rounded-lg bg-violet-500/15 border border-violet-500/35 text-[11px] text-violet-200">
              <button
                onClick={() => onChangeOffset(-0.5)}
                className="px-1 hover:text-white font-mono cursor-pointer"
                title="Đẩy phụ đề sớm hơn 0.5s"
              >
                -0.5s
              </button>
              <span className="text-[10px] font-mono text-amber-300">
                {subtitleOffset >= 0 ? `+${subtitleOffset.toFixed(1)}s` : `${subtitleOffset.toFixed(1)}s`}
              </span>
              <button
                onClick={() => onChangeOffset(0.5)}
                className="px-1 hover:text-white font-mono cursor-pointer"
                title="Lùi phụ đề trễ hơn 0.5s"
              >
                +0.5s
              </button>
              <button
                onClick={onBatchTranslateScript}
                disabled={isBatchTranslating}
                className="ml-1 px-2 py-0.5 rounded bg-violet-600 hover:bg-violet-500 text-white font-bold text-[10px] flex items-center gap-1 cursor-pointer disabled:opacity-60"
              >
                {isBatchTranslating ? (
                  <>
                    <Loader2 className="w-3 h-3 animate-spin" />
                    {batchProgress ? `${batchProgress.done}/${batchProgress.total}` : 'Đang dịch...'}
                  </>
                ) : (
                  <>
                    <Languages className="w-3 h-3" />
                    Dịch cả tập
                  </>
                )}
              </button>
              <button
                onClick={onClearScript}
                className="p-0.5 hover:text-rose-300 cursor-pointer"
                title="Đóng file phụ đề đồng bộ, quay về chế độ bắt trực tiếp"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}

          <button
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center gap-1 px-2 py-1 rounded-lg bg-white/8 hover:bg-white/15 text-[11px] font-semibold text-slate-200 cursor-pointer"
            title="Tải file phụ đề .SRT / .VTT / .ASS để đồng bộ với phim đang chiếu"
          >
            <FileUp className="w-3.5 h-3.5 text-sky-400" />
            <span className="hidden md:inline">Nạp SRT/VTT</span>
          </button>

          <button
            onClick={() => setShowGlossaryPopover((v) => !v)}
            className={`flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold border transition cursor-pointer ${
              settings.movieGlossary?.trim()
                ? 'bg-violet-500/20 border-violet-500/40 text-violet-200'
                : 'bg-white/8 border-transparent hover:bg-white/15 text-slate-300'
            }`}
            title="Ghi chú tên nhân vật & quy tắc xưng hô để AI dịch chuẩn ngữ cảnh"
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">Ngữ cảnh/Xưng hô</span>
          </button>

          <button
            onClick={handleExportSrt}
            disabled={displayList.length === 0}
            className="p-1.5 rounded-lg bg-white/8 hover:bg-white/15 text-slate-300 disabled:opacity-40 cursor-pointer"
            title="Xuất toàn bộ lời thoại & bản dịch ra tệp phụ đề song ngữ .SRT"
          >
            <Download className="w-3.5 h-3.5" />
          </button>

          {!isScriptMode && liveHistory.length > 0 && (
            <button
              onClick={onClearLiveHistory}
              className="p-1.5 rounded-lg bg-white/8 hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 cursor-pointer"
              title="Xóa lịch sử lời thoại phiên này"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* OPTIONAL GLOSSARY / PRONOUN RULES BAR */}
      {showGlossaryPopover && (
        <div className="cf-slide-down px-3 py-2.5 bg-violet-950/40 border-b border-violet-500/30 flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
          <input
            type="text"
            value={glossaryDraft}
            onChange={(e) => setGlossaryDraft(e.target.value)}
            placeholder="VD: Main nam Gojo xưng tôi/thầy, học sinh gọi thầy; tên riêng giữ nguyên..."
            className="flex-1 px-3 py-1.5 rounded-lg bg-slate-950 border border-violet-500/40 text-xs text-white placeholder:text-slate-500 focus:outline-none"
          />
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => {
                onUpdateSettings({ movieGlossary: glossaryDraft.trim() });
                setShowGlossaryPopover(false);
              }}
              className="px-3 py-1.5 rounded-lg bg-violet-500 hover:bg-violet-400 text-white text-xs font-bold cursor-pointer"
            >
              Lưu quy tắc dịch
            </button>
            <button
              onClick={() => setShowGlossaryPopover(false)}
              className="px-2 py-1.5 rounded-lg bg-white/8 text-slate-300 text-xs cursor-pointer"
            >
              Đóng
            </button>
          </div>
        </div>
      )}

      {/* ACTIVE SCREEN OCR SCAN BOX CONTROL BAR (PC & ANDROID MOBILE) */}
      {screenOcr?.isScanning && (
        <div className="cf-slide-down px-3 py-1.5 bg-cyan-500/12 border-b border-cyan-500/30 text-cyan-100 text-[11px] flex flex-wrap items-center justify-between gap-2 shrink-0">
          <span className="flex items-center gap-1.5 font-semibold">
            {screenOcr.isProcessingFrame ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-cyan-300 shrink-0" />
            ) : (
              <ScanText className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
            )}
            <span>
              Đang quét chữ trong khung xanh trên video
              {screenOcr.ocrProgress &&
              screenOcr.ocrProgress.status !== 'ready' &&
              screenOcr.ocrProgress.progress < 100
                ? ` • Tải gói chữ (${screenOcr.ocrProgress.progress}%)`
                : ''}
            </span>
          </span>
          <div className="flex items-center gap-1 flex-wrap">
            <select
              value={settings.liveCaptionLang}
              onChange={(e) => onUpdateSettings({ liveCaptionLang: e.target.value })}
              className="px-1.5 py-0.5 rounded bg-slate-950/90 border border-cyan-400/40 text-[10px] font-bold text-cyan-100 focus:outline-none"
              title="Chọn đúng ngôn ngữ chữ đang hiện trên màn hình phim để quét chuẩn & nhanh nhất"
            >
              <option value="auto" className="bg-slate-950">✨ Tự động (Việt/Anh/Nhật/Trung)</option>
              <option value="ja-JP" className="bg-slate-950">🇯🇵 Chữ Nhật</option>
              <option value="zh-CN" className="bg-slate-950">🇨🇳 Chữ Trung</option>
              <option value="ko-KR" className="bg-slate-950">🇰🇷 Chữ Hàn</option>
              <option value="en-US" className="bg-slate-950">🇺🇸 Chữ Anh</option>
              <option value="vi-VN" className="bg-slate-950">🇻🇳 Tiếng Việt</option>
              <option value="th-TH" className="bg-slate-950">🇹🇭 Chữ Thái</option>
            </select>
            <button
              type="button"
              onClick={() => screenOcr.nudgeBox(-0.06, 0)}
              className="px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[10px] font-bold cursor-pointer"
              title="Đẩy khung quét lên cao hơn"
            >
              ▲ Lên
            </button>
            <button
              type="button"
              onClick={() => screenOcr.nudgeBox(0.06, 0)}
              className="px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[10px] font-bold cursor-pointer"
              title="Hạ khung quét xuống thấp hơn"
            >
              ▼ Xuống
            </button>
            <button
              type="button"
              onClick={() => screenOcr.nudgeBox(-0.02, 0.05)}
              className="px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[10px] font-bold cursor-pointer"
              title="Mở rộng chiều cao khung quét"
            >
              + Cao
            </button>
            <button
              type="button"
              onClick={() => screenOcr.nudgeBox(0.02, -0.05)}
              className="px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[10px] font-bold cursor-pointer"
              title="Thu gọn chiều cao khung quét"
            >
              - Gọn
            </button>
            <button
              type="button"
              onClick={() => screenOcr.applyPreset('bottom')}
              className="px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[10px] font-bold cursor-pointer"
              title="Đặt lại khung quét ở đáy video"
            >
              Mặc định
            </button>
            <button
              type="button"
              onClick={screenOcr.scanNow}
              className="px-2 py-0.5 rounded bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-[10px] font-extrabold cursor-pointer"
            >
              Quét ngay
            </button>
          </div>
        </div>
      )}

      {/* SCREEN OCR ERROR BANNER */}
      {screenOcr?.error && (
        <div className="px-3 py-1.5 bg-rose-500/15 border-b border-rose-500/30 text-rose-200 text-[11px] flex items-center justify-between gap-2 shrink-0">
          <span className="truncate">{screenOcr.error}</span>
          <button onClick={screenOcr.clearError} className="text-rose-300 hover:text-white cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* FIRST-TIME LOCAL WHISPER MODEL DOWNLOAD PROGRESS (100% FREE, CACHED ONCE) */}
      {audio.modelProgress && audio.modelProgress.status !== 'ready' && (
        <div className="px-3 py-1.5 bg-sky-500/15 border-b border-sky-500/30 text-sky-200 text-[11px] flex items-center justify-between gap-3 shrink-0">
          <span className="flex items-center gap-1.5 truncate">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400 shrink-0" />
            Đang tải bộ nghe giọng nói miễn phí trên máy (chỉ tải 1 lần duy nhất):{' '}
            <strong>{audio.modelProgress.progress}%</strong>
          </span>
          <div className="w-28 h-1.5 bg-black/40 rounded-full overflow-hidden shrink-0">
            <div
              className="h-full bg-sky-400 transition-all duration-200"
              style={{ width: `${Math.max(5, audio.modelProgress.progress)}%` }}
            />
          </div>
        </div>
      )}

      {/* AUDIO ERROR / STATUS BANNER */}
      {(audio.error || audio.isProcessingChunk) && (
        <div
          className={`px-3 py-1.5 text-[11px] flex items-center justify-between gap-2 border-b shrink-0 ${
            audio.error
              ? 'bg-rose-500/15 border-rose-500/30 text-rose-200'
              : 'bg-amber-500/10 border-amber-500/20 text-amber-200'
          }`}
        >
          <span className="flex items-center gap-1.5 truncate">
            {audio.error ? (
              audio.error
            ) : (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400 shrink-0" />
                Đang nghe &amp; dịch lời thoại vừa nói...
              </>
            )}
          </span>
          {audio.error && (
            <div className="flex items-center gap-2 shrink-0">
              {onOpenSettings && (
                <button
                  onClick={onOpenSettings}
                  className="px-2 py-0.5 rounded bg-white/15 hover:bg-white/25 text-white font-bold cursor-pointer"
                >
                  Cài đặt
                </button>
              )}
              <button onClick={audio.clearError} className="text-rose-300 hover:text-white cursor-pointer">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* MAIN CONTENT: SPLIT LEFT (SPOTLIGHT) + RIGHT (TRANSCRIPT HISTORY) ON WIDE PC, STACKED ON COMPACT/MOBILE */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
        {/* SPOTLIGHT: CURRENT DIALOGUE & MOST ACCURATE TRANSLATION */}
        <div className="lg:w-[54%] xl:w-[56%] p-2.5 flex flex-col justify-between gap-2 border-b lg:border-b-0 lg:border-r border-white/8 bg-gradient-to-br from-[#0d1324] via-[#090d17] to-[#101225] min-h-0 overflow-hidden shrink-0 lg:shrink">
          <div className="flex items-center justify-between gap-2 text-[10px] text-slate-400 shrink-0">
            <span className="flex items-center gap-1.5 font-semibold truncate">
              <Volume2 className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              {isScriptMode
                ? `Đang đồng bộ: ${scriptLabel} • ${formatDuration(effectiveTime)}`
                : screenOcr?.isScanning
                  ? 'Đang tự động quét chữ phụ đề trên màn hình video & dịch tức thì...'
                  : audio.isListening
                    ? audio.statusLabel
                    : 'Tự động bắt phụ đề từ màn hình phim (YouTube CC, Quét chữ video, Audio)'}
            </span>
            <span
              className={`px-2 py-0.5 rounded-full font-bold shrink-0 ${
                hasAiEngine
                  ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                  : 'bg-white/8 text-slate-300'
              }`}
            >
              {hasAiEngine
                ? settings.translationEngine === 'gemini'
                  ? 'AI Ngữ Cảnh • Gemini'
                  : 'AI Ngữ Cảnh • OpenAI'
                : 'Dịch Nhanh Miễn Phí'}
            </span>
          </div>

          {/* Primary Active Bilingual Box */}
          <div className="flex-1 min-h-0 overflow-y-auto flex flex-col justify-center rounded-xl bg-black/55 border border-amber-500/25 px-3.5 py-2 shadow-inner">
            {audio.interimText ? (
              <div className="space-y-1">
                <p className="text-xs sm:text-sm text-slate-300 italic">{audio.interimText}...</p>
                {spotlightLine?.translatedText && (
                  <p className="text-base sm:text-lg font-extrabold text-amber-300/80">
                    {spotlightLine.translatedText}
                  </p>
                )}
              </div>
            ) : spotlightLine ? (
              <div key={spotlightLine.id} className="cf-sub-glide space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {spotlightLine.speaker && (
                      <span className="px-2 py-0.5 rounded-md bg-violet-500/25 border border-violet-400/40 text-[11px] font-extrabold text-violet-200">
                        {spotlightLine.speaker}
                      </span>
                    )}
                    {spotlightLine.startTime > 0 && (
                      <span className="text-[10px] font-mono text-slate-400">
                        {formatDuration(spotlightLine.startTime)}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => handleOpenRefine(spotlightLine)}
                      className="flex items-center gap-1 px-2 py-0.5 rounded-lg bg-violet-500/20 hover:bg-violet-500/35 border border-violet-400/35 text-[10px] font-bold text-violet-200 cursor-pointer"
                      title="Phân tích thành ngữ, giải thích sắc thái và gợi ý bản dịch chuẩn hơn"
                    >
                      <Wand2 className="w-3 h-3" />
                      Dịch sâu / Giải thích
                    </button>
                    <button
                      onClick={() => handleCopy(spotlightLine)}
                      className="p-1 rounded-lg bg-white/6 hover:bg-white/15 text-slate-300 cursor-pointer"
                      title="Chép câu song ngữ"
                    >
                      {copiedId === spotlightLine.id ? (
                        <Check className="w-3 h-3 text-emerald-400" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                    </button>
                  </div>
                </div>

                {/* Original Movie Dialogue */}
                <p className="text-xs sm:text-sm text-slate-200 leading-relaxed font-medium">
                  {spotlightLine.originalText}
                </p>

                {/* Most Accurate Vietnamese Translation with silky reveal */}
                {spotlightLine.isTranslating ? (
                  <div className="space-y-1.5 py-0.5">
                    <div className="h-5 w-4/5 rounded-lg cf-shimmer-bar" />
                  </div>
                ) : (
                  <p
                    key={`${spotlightLine.id}-${spotlightLine.translatedText || ''}`}
                    className="cf-trans-reveal text-base sm:text-xl font-extrabold text-amber-300 leading-snug tracking-tight"
                  >
                    {spotlightLine.translatedText || 'Chưa dịch — bấm Dịch sâu hoặc bật tự dịch'}
                  </p>
                )}

                {/* Cultural / Idiom Context Note */}
                {spotlightLine.note && (
                  <p className="cf-slide-down text-[11px] text-violet-200 bg-violet-500/15 border border-violet-500/25 rounded-lg px-2.5 py-1">
                    💡 {spotlightLine.note}
                  </p>
                )}
              </div>
            ) : (
              <div className="text-center space-y-1.5 py-1">
                <p className="text-xs sm:text-sm font-bold text-slate-200">
                  Sẵn sàng nhận &amp; dịch lời thoại phim!
                </p>
                <p className="text-[11px] text-slate-400 max-w-lg mx-auto leading-relaxed">
                  1️⃣ Bật phụ đề (CC) trên phim đang chiếu ở màn hình trên — lời thoại tự chảy xuống đây &amp; dịch ngay.
                  <br />
                  2️⃣ Hoặc bấm <strong className="text-amber-300">Nghe âm thanh phim</strong> / <strong className="text-sky-300">Nạp SRT/VTT</strong> / dán câu thoại bên dưới.
                </p>
              </div>
            )}
          </div>

          {/* Quick Manual / Paste Dialogue Translate Bar */}
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!quickInput.trim()) return;
              const txt = quickInput;
              setQuickInput('');
              await onSubmitManualText(txt);
            }}
            className="flex items-center gap-1.5"
          >
            <input
              type="text"
              value={quickInput}
              onChange={(e) => setQuickInput(e.target.value)}
              placeholder="Dán, gõ hoặc bôi đen lời thoại trên web để dịch chuẩn tức thì..."
              className="flex-1 px-3 py-1.5 rounded-xl bg-white/5 border border-white/10 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-500/70"
            />
            <button
              type="submit"
              className="px-3 py-1.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold flex items-center gap-1 cursor-pointer shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
              Dịch
            </button>
          </form>
        </div>

        {/* RIGHT / BOTTOM LIST: SCROLLING DIALOGUE HISTORY OR FULL SCRIPT */}
        <div className="flex-1 min-h-0 flex flex-col bg-[#070b14]">
          <div className="px-3 py-1.5 border-b border-white/8 flex items-center justify-between text-[10px] font-bold text-slate-400 shrink-0">
            <span>
              {isScriptMode
                ? `Kịch bản phim (${syncedScript.length} câu — bấm để tua)`
                : `Lịch sử lời thoại (${liveHistory.length} câu)`}
            </span>
            <span className="text-emerald-300/90 font-semibold">
              {hasAiEngine ? 'AI Ngữ Cảnh' : 'Miễn phí • Không cần API'}
            </span>
          </div>

          <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
            {displayList.length === 0 ? (
              <div className="h-full flex items-center justify-center text-center p-4">
                <p className="text-[11px] text-slate-500">
                  Mọi lời thoại xuất hiện trong phim sẽ được lưu thành bảng đối chiếu song ngữ tại đây.
                </p>
              </div>
            ) : (
              displayList.map((line) => (
                <DialogueHistoryRow
                  key={line.id}
                  line={line}
                  isActive={spotlightLine?.id === line.id}
                  isCopied={copiedId === line.id}
                  canSeek={Boolean(onSeekVideo)}
                  onSeek={onSeekVideo}
                  onRetranslate={onRetranslateLine}
                  onRefine={handleOpenRefine}
                  onCopy={handleCopy}
                  activeRef={activeItemRef}
                />
              ))
            )}
          </div>
        </div>
      </div>

      {/* DEEP AI REFINE & IDIOM EXPLANATION MODAL */}
      {refiningLine && (
        <div
          className="cf-modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          onClick={() => setRefiningLine(null)}
        >
          <div
            className="cf-modal-pop w-full max-w-lg rounded-2xl bg-[#0e1424] border border-violet-500/40 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between bg-[#131b30]">
              <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
                <Wand2 className="w-4 h-4 text-amber-400" />
                Phân tích &amp; Dịch lời thoại chuẩn nhất
              </h3>
              <button
                onClick={() => setRefiningLine(null)}
                className="p-1 rounded-lg hover:bg-white/10 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3">
              <div className="p-3 rounded-xl bg-slate-950 border border-white/10">
                <p className="text-[10px] uppercase font-bold text-slate-500 mb-1">Lời thoại gốc</p>
                <p className="text-sm text-slate-100">{refiningLine.originalText}</p>
              </div>

              {refineLoading ? (
                <div className="py-8 flex flex-col items-center justify-center gap-2 text-amber-300">
                  <Loader2 className="w-6 h-6 animate-spin" />
                  <p className="text-xs font-semibold">
                    Đang phân tích ngữ cảnh, thành ngữ &amp; sắc thái nhân vật...
                  </p>
                </div>
              ) : refineResult ? (
                <div className="space-y-3">
                  <div className="p-3 rounded-xl bg-amber-500/12 border border-amber-500/40">
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="text-[10px] uppercase font-extrabold text-amber-300">
                        ⭐ Bản dịch chuẩn điện ảnh nhất
                      </span>
                      <button
                        onClick={() => {
                          onUpdateLineTranslation(
                            refiningLine.id,
                            refineResult.best,
                            refineResult.explanation
                          );
                          setRefiningLine(null);
                        }}
                        className="px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-[11px] font-extrabold cursor-pointer"
                      >
                        Áp dụng bản này
                      </button>
                    </div>
                    <p className="text-base font-extrabold text-amber-200">{refineResult.best}</p>
                  </div>

                  {refineResult.alternatives.length > 0 && (
                    <div className="space-y-1.5">
                      <p className="text-[11px] font-bold text-slate-400">Các sắc thái dịch khác:</p>
                      {refineResult.alternatives.map((alt, idx) => (
                        <button
                          key={idx}
                          onClick={() => {
                            onUpdateLineTranslation(refiningLine.id, alt, refineResult.explanation);
                            setRefiningLine(null);
                          }}
                          className="w-full text-left px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/8 text-xs text-slate-200 transition cursor-pointer"
                        >
                          {alt}
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="p-3 rounded-xl bg-violet-500/12 border border-violet-500/30 space-y-1">
                    <p className="text-[10px] uppercase font-bold text-violet-300">
                      Giải thích ngữ cảnh / Thành ngữ
                    </p>
                    <p className="text-xs text-slate-200 leading-relaxed">
                      {refineResult.explanation}
                    </p>
                    {refineResult.literal && refineResult.literal !== refineResult.best && (
                      <p className="text-[11px] text-slate-400 pt-1">
                        <strong>Nghĩa sát:</strong> {refineResult.literal}
                      </p>
                    )}
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
