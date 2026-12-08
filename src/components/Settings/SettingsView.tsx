import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Download,
  Globe,
  Headphones,
  KeyRound,
  Languages,
  Monitor,
  RotateCcw,
  Settings,
  Smartphone,
  Sparkles,
  Subtitles,
  Upload,
  Wifi,
} from 'lucide-react';
import type {
  AppDataSnapshot,
  AppSettings,
  AudioCaptureEngine,
  ExternalApp,
  MovieItem,
  Playlist,
  SubtitleDisplayMode,
  TranslationEngine,
  TranslationStyle,
} from '../../types';
import { SUPPORTED_LANGUAGES, TRANSLATION_STYLES } from '../../utils/translator';
import { downloadTextFile } from '../../utils/mediaUtils';

interface SettingsViewProps {
  settings: AppSettings;
  movies: MovieItem[];
  playlists: Playlist[];
  apps: ExternalApp[];
  canInstallPwa?: boolean;
  onInstallPwa?: () => void;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onImportSnapshot: (snapshot: Partial<AppDataSnapshot>) => void;
  onResetAll: () => void;
}

const OPENAI_COMPATIBLE_PRESETS = [
  {
    label: 'OpenAI (GPT-4o-mini)',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
  },
  {
    label: 'Groq (Llama 3.3 70B — Siêu nhanh)',
    baseUrl: 'https://api.groq.com/openai/v1',
    model: 'llama-3.3-70b-versatile',
  },
  {
    label: 'DeepSeek (V3 — Dịch phim cực mượt)',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
  },
  {
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'google/gemini-2.5-flash',
  },
  {
    label: 'Ollama cục bộ (Offline)',
    baseUrl: 'http://localhost:11434/v1',
    model: 'qwen2.5:7b',
  },
];

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  movies,
  playlists,
  apps,
  canInstallPwa,
  onInstallPwa,
  onUpdateSettings,
  onImportSnapshot,
  onResetAll,
}) => {
  const [localIps, setLocalIps] = useState<string[]>([]);
  const [companionInfo, setCompanionInfo] = useState<{
    port: number;
    urls: string[];
    clientCount: number;
  } | null>(null);
  const [statusToast, setStatusToast] = useState<string | null>(null);
  const importRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (window.electronAPI?.getLocalAddresses) {
      window.electronAPI
        .getLocalAddresses()
        .then(setLocalIps)
        .catch(() => {});
    }
    if (window.electronAPI?.getCompanionInfo) {
      window.electronAPI
        .getCompanionInfo()
        .then(setCompanionInfo)
        .catch(() => {});
    }
  }, []);

  const flashToast = (msg: string) => {
    setStatusToast(msg);
    window.setTimeout(() => setStatusToast(null), 3500);
  };

  const handleExportBackup = () => {
    const snapshot: AppDataSnapshot = {
      version: 2,
      movies,
      playlists,
      apps,
      settings,
    };
    downloadTextFile(
      `cineflow-backup-${new Date().toISOString().slice(0, 10)}.json`,
      JSON.stringify(snapshot, null, 2),
      'application/json'
    );
    flashToast('Đã xuất tệp sao lưu toàn bộ danh sách web phim, thư viện & cài đặt!');
  };

  const handleImportBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as Partial<AppDataSnapshot>;
      onImportSnapshot(parsed);
      flashToast('Đã khôi phục dữ liệu CineFlow thành công!');
    } catch {
      flashToast('Tệp sao lưu không hợp lệ.');
    }
    e.target.value = '';
  };

  const engines: { id: TranslationEngine; title: string; desc: string; badge: string }[] = [
    {
      id: 'free-auto',
      title: 'Dịch tự động miễn phí',
      desc: '100% miễn phí KHÔNG CẦN API Key: tự dịch + tự nghe âm thanh phim bằng Whisper cục bộ (PC) & giọng nói Android (Mobile).',
      badge: 'Không cần API',
    },
    {
      id: 'gemini',
      title: 'Google Gemini AI (Chuẩn nhất)',
      desc: 'Dịch theo ngữ cảnh 6 câu trước đó, hiểu thành ngữ, xưng hô phim & nghe trực tiếp âm thanh phim!',
      badge: 'Khuyên dùng',
    },
    {
      id: 'openai',
      title: 'OpenAI / Groq / DeepSeek',
      desc: 'Hỗ trợ GPT-4o-mini, Groq Llama, DeepSeek, OpenRouter hoặc Ollama chạy offline trên PC.',
      badge: 'Linh hoạt',
    },
  ];

  return (
    <div className="max-w-4xl mx-auto space-y-6 pb-8">
      <input
        ref={importRef}
        type="file"
        accept=".json"
        className="hidden"
        onChange={handleImportBackup}
      />

      {/* Header */}
      <div>
        <h1 className="text-xl sm:text-2xl font-extrabold text-white flex items-center gap-2">
          <Settings className="w-6 h-6 text-amber-400" />
          Cài đặt Dịch Phim Chuẩn &amp; Đồng Bộ PC ↔ Mobile
        </h1>
        <p className="text-xs sm:text-sm text-slate-400 mt-0.5">
          Tùy chỉnh bộ máy AI dịch phim theo ngữ cảnh, thu âm thanh phim trên PC, tự động chia màn hình và đồng bộ điện thoại.
        </p>
      </div>

      {statusToast && (
        <div className="px-4 py-3 rounded-2xl bg-emerald-500/15 border border-emerald-500/35 text-emerald-200 text-xs sm:text-sm font-semibold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          {statusToast}
        </div>
      )}

      {/* 1. TRANSLATION ENGINE & CONTEXT STYLE */}
      <section className="p-5 rounded-2xl bg-[#0d111b] border border-white/10 space-y-4">
        <div className="flex items-center gap-2">
          <Languages className="w-5 h-5 text-violet-400" />
          <h2 className="text-base font-extrabold text-white">
            Bộ máy dịch lời thoại chuẩn ngữ cảnh
          </h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {engines.map((eng) => {
            const active = settings.translationEngine === eng.id;
            return (
              <button
                key={eng.id}
                onClick={() => onUpdateSettings({ translationEngine: eng.id })}
                className={`p-3.5 rounded-2xl border text-left transition cursor-pointer ${
                  active
                    ? 'bg-violet-500/15 border-violet-500/60 shadow-lg shadow-violet-950/30'
                    : 'bg-slate-950/60 border-white/8 hover:border-white/20'
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <span className="text-sm font-bold text-white">{eng.title}</span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                      active ? 'bg-violet-500 text-white' : 'bg-white/10 text-slate-300'
                    }`}
                  >
                    {eng.badge}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 leading-relaxed">{eng.desc}</p>
              </button>
            );
          })}
        </div>

        {/* Language Pair + Cinema Style */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1.5">
              Ngôn ngữ phim gốc
            </label>
            <select
              value={settings.sourceLang}
              onChange={(e) => onUpdateSettings({ sourceLang: e.target.value })}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-white/10 text-sm text-white"
            >
              <option value="auto">Tự động phát hiện (Auto)</option>
              {SUPPORTED_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1.5">
              Dịch sang ngôn ngữ
            </label>
            <select
              value={settings.targetLang}
              onChange={(e) => onUpdateSettings({ targetLang: e.target.value })}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-white/10 text-sm text-white"
            >
              {SUPPORTED_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1.5">
              Phong cách dịch phim
            </label>
            <select
              value={settings.translationStyle}
              onChange={(e) =>
                onUpdateSettings({ translationStyle: e.target.value as TranslationStyle })
              }
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-violet-500/35 text-sm text-violet-200"
            >
              {TRANSLATION_STYLES.map((st) => (
                <option key={st.id} value={st.id} className="bg-slate-950 text-white">
                  {st.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Custom Movie Glossary / Pronoun Rules */}
        <div>
          <label className="block text-xs font-semibold text-slate-300 mb-1">
            Quy tắc xưng hô &amp; Thuật ngữ phim (Áp dụng khi AI dịch)
          </label>
          <textarea
            rows={2}
            value={settings.movieGlossary}
            onChange={(e) => onUpdateSettings({ movieGlossary: e.target.value })}
            placeholder="VD: Main nam tên Levi xưng 'tôi', gọi cấp dưới là 'cậu'; giữ nguyên tên chiêu thức..."
            className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-white/10 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-violet-500"
          />
        </div>

        {/* API Key Config for Gemini */}
        {settings.translationEngine === 'gemini' && (
          <div className="p-4 rounded-xl bg-slate-950/90 border border-violet-500/30 space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="flex items-center gap-2 text-xs font-bold text-violet-300">
                <KeyRound className="w-4 h-4" />
                Cấu hình Google Gemini AI (Dịch siêu chuẩn + Nghe trực tiếp âm thanh phim!)
              </span>
              <span className="text-[10px] text-emerald-300 bg-emerald-500/15 px-2 py-0.5 rounded-full">
                Lấy key miễn phí tại aistudio.google.com
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-[11px] text-slate-400 mb-1">Gemini API Key</label>
                <input
                  type="password"
                  value={settings.geminiApiKey}
                  onChange={(e) => onUpdateSettings({ geminiApiKey: e.target.value })}
                  placeholder="AIza..."
                  className="w-full px-3 py-2 rounded-xl bg-white/5 border border-white/10 text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Model</label>
                <input
                  type="text"
                  value={settings.geminiModel}
                  onChange={(e) => onUpdateSettings({ geminiModel: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-white/5 border border-white/10 text-xs text-white"
                />
              </div>
            </div>
          </div>
        )}

        {/* API Key Config for OpenAI / Compatible */}
        {settings.translationEngine === 'openai' && (
          <div className="p-4 rounded-xl bg-slate-950/90 border border-violet-500/30 space-y-3">
            <div className="flex items-center gap-2 text-xs font-bold text-violet-300">
              <KeyRound className="w-4 h-4" />
              Cấu hình OpenAI / Groq / DeepSeek / Ollama
            </div>
            <div className="flex flex-wrap gap-1.5">
              {OPENAI_COMPATIBLE_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() =>
                    onUpdateSettings({ openaiBaseUrl: p.baseUrl, openaiModel: p.model })
                  }
                  className="px-2.5 py-1 rounded-lg bg-white/8 hover:bg-violet-500/25 border border-white/10 text-[11px] text-slate-200 cursor-pointer"
                >
                  {p.label}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">API Key</label>
                <input
                  type="password"
                  value={settings.openaiApiKey}
                  onChange={(e) => onUpdateSettings({ openaiApiKey: e.target.value })}
                  placeholder="sk-... hoặc gsk_..."
                  className="w-full px-3 py-2 rounded-xl bg-white/5 border border-white/10 text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Base URL</label>
                <input
                  type="text"
                  value={settings.openaiBaseUrl}
                  onChange={(e) => onUpdateSettings({ openaiBaseUrl: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-white/5 border border-white/10 text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Model</label>
                <input
                  type="text"
                  value={settings.openaiModel}
                  onChange={(e) => onUpdateSettings({ openaiModel: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-white/5 border border-white/10 text-xs text-white"
                />
              </div>
            </div>
          </div>
        )}
      </section>

      {/* 2. REAL-TIME MOVIE AUDIO CAPTURE & WEB BROWSER AUTOMATION */}
      <section className="p-5 rounded-2xl bg-[#0d111b] border border-white/10 space-y-4">
        <div className="flex items-center gap-2">
          <Headphones className="w-5 h-5 text-amber-400" />
          <h2 className="text-base font-extrabold text-white">
            Nghe trực tiếp âm thanh phim &amp; Tự động trên Trình duyệt Web
          </h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-3 p-4 rounded-xl bg-slate-950/75 border border-white/8">
            <p className="text-xs font-bold text-amber-300 flex items-center gap-1.5">
              <Headphones className="w-4 h-4" />
              Nhận diện giọng nói từ âm thanh phim
            </p>
            <select
              value={settings.audioCaptureEngine}
              onChange={(e) =>
                onUpdateSettings({ audioCaptureEngine: e.target.value as AudioCaptureEngine })
              }
              className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-white/10 text-xs text-white"
            >
              <option value="auto">Tự động (Miễn phí không cần API trước, tự dùng AI nếu có Key)</option>
              <option value="local-whisper">Whisper Cục Bộ trên PC (100% Miễn phí — Không cần API)</option>
              <option value="gemini-audio">Gemini Audio Multimodal (Cần Gemini Key)</option>
              <option value="whisper-api">Whisper API ngoài (Groq / OpenAI / Local Server)</option>
              <option value="browser-speech">Giọng nói gốc Android / Trình duyệt (Miễn phí)</option>
            </select>

            <div className="space-y-1.5 pt-1">
              <label className="block text-[11px] text-emerald-300 font-semibold">
                Mô hình Whisper miễn phí trên PC (INT8 tăng tốc — chỉ tải 1 lần, không cần API):
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ localWhisperModel: 'tiny' })}
                  className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-bold cursor-pointer ${
                    settings.localWhisperModel === 'tiny'
                      ? 'bg-emerald-500/20 border-emerald-400/60 text-emerald-200'
                      : 'bg-white/5 border-white/10 text-slate-300'
                  }`}
                >
                  ⚡ Tiny (~40MB)
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ localWhisperModel: 'base' })}
                  className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-bold cursor-pointer ${
                    (settings.localWhisperModel || 'base') === 'base'
                      ? 'bg-emerald-500/20 border-emerald-400/60 text-emerald-200'
                      : 'bg-white/5 border-white/10 text-slate-300'
                  }`}
                >
                  🎯 Base (~75MB)
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ localWhisperModel: 'small' })}
                  className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-bold cursor-pointer ${
                    settings.localWhisperModel === 'small'
                      ? 'bg-emerald-500/20 border-emerald-400/60 text-emerald-200'
                      : 'bg-white/5 border-white/10 text-slate-300'
                  }`}
                >
                  ⭐ Small Nhật/Trung (~240MB)
                </button>
              </div>
            </div>

            {settings.audioCaptureEngine === 'whisper-api' && (
              <div className="space-y-2 pt-1">
                <label className="block text-[11px] text-slate-400">
                  Whisper API Endpoint (tùy chọn nếu dùng server ngoài)
                </label>
                <input
                  type="text"
                  value={settings.whisperApiUrl}
                  onChange={(e) => onUpdateSettings({ whisperApiUrl: e.target.value })}
                  placeholder="https://api.groq.com/openai/v1/audio/transcriptions"
                  className="w-full px-2.5 py-1.5 rounded-lg bg-white/5 border border-white/10 text-[11px] text-white"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="password"
                    value={settings.whisperApiKey}
                    onChange={(e) => onUpdateSettings({ whisperApiKey: e.target.value })}
                    placeholder="Whisper API Key (tùy chọn)"
                    className="px-2.5 py-1.5 rounded-lg bg-white/5 border border-white/10 text-[11px] text-white"
                  />
                  <input
                    type="text"
                    value={settings.whisperModel}
                    onChange={(e) => onUpdateSettings({ whisperModel: e.target.value })}
                    placeholder="whisper-large-v3-turbo"
                    className="px-2.5 py-1.5 rounded-lg bg-white/5 border border-white/10 text-[11px] text-white"
                  />
                </div>
              </div>
            )}
          </div>

          <div className="space-y-3 p-4 rounded-xl bg-slate-950/75 border border-white/8">
            <p className="text-xs font-bold text-sky-300 flex items-center gap-1.5">
              <Globe className="w-4 h-4" />
              Hành vi khi bấm xem phim trên Web (PC)
            </p>
            <label className="flex items-start justify-between gap-3 text-xs text-slate-200 cursor-pointer">
              <span>
                <strong>Tự mở khung dịch phía dưới</strong> ngay khi phát hiện phim bắt đầu chiếu
              </span>
              <input
                type="checkbox"
                checked={settings.autoOpenSplitOnVideo}
                onChange={(e) => onUpdateSettings({ autoOpenSplitOnVideo: e.target.checked })}
                className="w-4 h-4 mt-0.5 accent-amber-500 shrink-0"
              />
            </label>
            <label className="flex items-start justify-between gap-3 text-xs text-slate-200 cursor-pointer">
              <span>
                <strong>Tự phóng to khung video (Chỉ chiếu phim)</strong> ở nửa màn hình trên khi phim chạy
              </span>
              <input
                type="checkbox"
                checked={settings.autoFocusVideoOnPlay}
                onChange={(e) => onUpdateSettings({ autoFocusVideoOnPlay: e.target.checked })}
                className="w-4 h-4 mt-0.5 accent-amber-500 shrink-0"
              />
            </label>
            <label className="flex items-start justify-between gap-3 text-xs text-slate-200 cursor-pointer">
              <span>
                <strong>Chặn cửa sổ quảng cáo bật lên (Popup Blocker)</strong> trên các trang web phim
              </span>
              <input
                type="checkbox"
                checked={settings.blockWebPopups}
                onChange={(e) => onUpdateSettings({ blockWebPopups: e.target.checked })}
                className="w-4 h-4 mt-0.5 accent-emerald-500 shrink-0"
              />
            </label>
          </div>
        </div>
      </section>

      {/* 3. SUBTITLE VISUAL STYLE + LIVE PREVIEW */}
      <section className="p-5 rounded-2xl bg-[#0d111b] border border-white/10 space-y-4">
        <div className="flex items-center gap-2">
          <Subtitles className="w-5 h-5 text-amber-400" />
          <h2 className="text-base font-extrabold text-white">Hiển thị phụ đề song ngữ</h2>
        </div>

        {/* Live Visual Preview */}
        <div className="rounded-2xl bg-gradient-to-br from-slate-800 via-slate-900 to-black p-6 flex flex-col items-center justify-end min-h-[120px] border border-white/10">
          <div
            className="rounded-xl px-4 py-2 text-center border border-white/10 max-w-lg"
            style={{ backgroundColor: `rgba(7, 9, 15, ${settings.subtitleBgOpacity})` }}
          >
            {settings.showCharacterBadges && (
              <span className="inline-block px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40 mb-1">
                ● Commander
              </span>
            )}
            {(settings.subtitleMode === 'bilingual' || settings.subtitleMode === 'original') && (
              <p className="text-sm text-slate-200">
                Hold on, we are almost there. Do not give up on me now.
              </p>
            )}
            {(settings.subtitleMode === 'bilingual' || settings.subtitleMode === 'translated') && (
              <p className="text-base font-bold text-amber-300">
                Cố lên, chúng ta sắp tới nơi rồi. Đừng bỏ cuộc lúc này nhé.
              </p>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1.5">Chế độ hiển thị</label>
            <div className="grid grid-cols-2 gap-1.5">
              {(
                [
                  { id: 'bilingual', label: 'Song ngữ' },
                  { id: 'translated', label: 'Chỉ bản dịch' },
                  { id: 'original', label: 'Chỉ bản gốc' },
                  { id: 'off', label: 'Ẩn phụ đề' },
                ] as { id: SubtitleDisplayMode; label: string }[]
              ).map((m) => (
                <button
                  key={m.id}
                  onClick={() => onUpdateSettings({ subtitleMode: m.id })}
                  className={`py-2 rounded-xl text-xs font-bold border transition cursor-pointer ${
                    settings.subtitleMode === m.id
                      ? 'bg-amber-500 text-slate-950 border-amber-400'
                      : 'bg-slate-950 text-slate-300 border-white/10 hover:bg-white/5'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1.5">Cỡ chữ phụ đề</label>
            <div className="grid grid-cols-4 gap-1.5">
              {(['sm', 'md', 'lg', 'xl'] as const).map((sz) => (
                <button
                  key={sz}
                  onClick={() => onUpdateSettings({ subtitleFontSize: sz })}
                  className={`py-2 rounded-xl text-xs font-bold uppercase border transition cursor-pointer ${
                    settings.subtitleFontSize === sz
                      ? 'bg-amber-500 text-slate-950 border-amber-400'
                      : 'bg-slate-950 text-slate-300 border-white/10 hover:bg-white/5'
                  }`}
                >
                  {sz}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="flex items-center justify-between text-xs font-semibold text-slate-300 mb-1.5">
              <span>Độ đậm nền phụ đề</span>
              <span className="font-mono text-amber-300">
                {Math.round(settings.subtitleBgOpacity * 100)}%
              </span>
            </label>
            <input
              type="range"
              min={0.2}
              max={0.95}
              step={0.05}
              value={settings.subtitleBgOpacity}
              onChange={(e) => onUpdateSettings({ subtitleBgOpacity: Number(e.target.value) })}
              className="cinema-slider w-full"
            />
          </div>

          <div className="space-y-2 pt-1">
            <label className="flex items-center justify-between text-xs font-semibold text-slate-200 cursor-pointer">
              <span>Hiện tên &amp; màu nhân vật trên phụ đề</span>
              <input
                type="checkbox"
                checked={settings.showCharacterBadges}
                onChange={(e) => onUpdateSettings({ showCharacterBadges: e.target.checked })}
                className="w-4 h-4 accent-amber-500"
              />
            </label>
            <label className="flex items-center justify-between text-xs font-semibold text-slate-200 cursor-pointer">
              <span>Tự động cuộn bảng lời thoại theo phim</span>
              <input
                type="checkbox"
                checked={settings.autoScrollDialogue}
                onChange={(e) => onUpdateSettings({ autoScrollDialogue: e.target.checked })}
                className="w-4 h-4 accent-amber-500"
              />
            </label>
          </div>
        </div>
      </section>

      {/* 4. MULTI-PLATFORM PC + MOBILE COMPANION */}
      <section className="p-5 rounded-2xl bg-[#0d111b] border border-white/10 space-y-4">
        <div className="flex items-center gap-2">
          <Sparkles className="w-5 h-5 text-emerald-400" />
          <h2 className="text-base font-extrabold text-white">
            Chạy trên PC &amp; Điện Thoại (Đồng bộ phụ đề qua Wi-Fi)
          </h2>
        </div>

        {/* Live PC -> Mobile Companion URL */}
        {companionInfo && companionInfo.urls.length > 0 && (
          <div className="p-4 rounded-xl bg-gradient-to-r from-emerald-500/12 to-sky-500/10 border border-emerald-500/35 space-y-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-xs font-extrabold text-emerald-300 flex items-center gap-1.5">
                <Wifi className="w-4 h-4" />
                Màn hình phụ đề trực tiếp trên Điện Thoại (PC → Mobile Live Sync)
              </span>
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-200 font-bold">
                Đang phát trực tiếp • {companionInfo.clientCount} điện thoại kết nối
              </span>
            </div>
            <p className="text-[11px] text-slate-300">
              Mở địa chỉ dưới đây trên điện thoại cùng Wi-Fi để xem lời thoại và bản dịch chuẩn đồng bộ tức thì theo thời gian thực khi bạn xem phim toàn màn hình trên PC:
            </p>
            <div className="flex flex-wrap gap-2">
              {companionInfo.urls.map((u) => (
                <button
                  key={u}
                  onClick={() => {
                    navigator.clipboard?.writeText(u).catch(() => {});
                    flashToast(`Đã sao chép địa chỉ: ${u}`);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-black/50 hover:bg-black/75 border border-emerald-500/30 text-amber-300 font-mono text-xs flex items-center gap-1.5 cursor-pointer"
                >
                  {u}
                  <Copy className="w-3.5 h-3.5 text-slate-400" />
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div className="p-4 rounded-xl bg-slate-950/70 border border-white/8 space-y-2">
            <div className="flex items-center gap-2 font-bold text-amber-300">
              <Monitor className="w-4 h-4" />
              Máy tính Windows (Electron Desktop)
            </div>
            <p className="text-slate-400 leading-relaxed">
              Chạy <code className="text-amber-200">npm run desktop:dev</code> để mở app PC với trình
              duyệt nhúng mọi trang web phim, tự bắt phụ đề web, bắt âm thanh phim Windows loopback và chặn popup. Đóng gói <code className="text-amber-200">.exe</code> bằng{' '}
              <code className="text-amber-200">npm run desktop:build</code>.
            </p>
          </div>

          <div className="p-4 rounded-xl bg-slate-950/70 border border-white/8 space-y-2">
            <div className="flex items-center gap-2 font-bold text-violet-300">
              <Smartphone className="w-4 h-4" />
              Điện thoại Android / iPhone (PWA &amp; APK)
            </div>
            <p className="text-slate-400 leading-relaxed">
              Mở địa chỉ Wi-Fi <code className="text-violet-200">http://IP:5173</code> trên điện thoại
              rồi chọn <strong>Thêm vào màn hình chính</strong> để cài như app gốc, hoặc xuất file
              Android <code className="text-violet-200">.apk</code> bằng{' '}
              <code className="text-violet-200">npm run mobile:android</code>.
            </p>
            {canInstallPwa && onInstallPwa && (
              <button
                onClick={onInstallPwa}
                className="mt-1 px-3 py-1.5 rounded-lg bg-emerald-500 text-slate-950 font-bold text-xs cursor-pointer"
              >
                Cài đặt CineFlow lên thiết bị này
              </button>
            )}
          </div>
        </div>

        {localIps.length > 0 && (
          <div className="p-3 rounded-xl bg-white/5 border border-white/10 text-xs text-slate-300 flex items-center gap-2 flex-wrap">
            <Wifi className="w-4 h-4 text-sky-400 shrink-0" />
            <span>Mở bản App đầy đủ trên Điện thoại (cùng Wi-Fi):</span>
            {localIps.map((ip) => (
              <code key={ip} className="px-2 py-0.5 rounded bg-black/50 text-sky-300 font-mono">
                http://{ip}:5173
              </code>
            ))}
          </div>
        )}
      </section>

      {/* 5. BACKUP & SYNC */}
      <section className="p-5 rounded-2xl bg-[#0d111b] border border-white/10 space-y-3">
        <h2 className="text-base font-extrabold text-white">Sao lưu &amp; Chuyển dữ liệu PC ↔ Mobile</h2>
        <p className="text-xs text-slate-400">
          Xuất toàn bộ danh sách đường dẫn trang phim, lời thoại đã dịch và cấu hình ra tệp JSON để đồng bộ nhanh giữa máy tính và điện thoại.
        </p>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            onClick={handleExportBackup}
            className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-4 h-4 text-amber-400" />
            Xuất sao lưu (.JSON)
          </button>
          <button
            onClick={() => importRef.current?.click()}
            className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer"
          >
            <Upload className="w-4 h-4 text-violet-400" />
            Nhập sao lưu (.JSON)
          </button>
          <button
            onClick={() => {
              onResetAll();
              flashToast('Đã đặt lại về dữ liệu mẫu ban đầu.');
            }}
            className="ml-auto px-4 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-xs font-bold text-rose-300 flex items-center gap-1.5 cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" />
            Khôi phục mặc định
          </button>
        </div>
      </section>
    </div>
  );
};
