import React, { useState } from 'react';
import { Mic, MicOff, Send, Sparkles, X } from 'lucide-react';
import type { AppSettings } from '../../types';
import { useLiveCaption } from '../../hooks/useLiveCaption';
import { LIVE_CAPTION_LANGUAGES } from '../../utils/translator';

interface FloatingCaptionBarProps {
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onClose: () => void;
}

export const FloatingCaptionBar: React.FC<FloatingCaptionBarProps> = ({
  settings,
  onUpdateSettings,
  onClose,
}) => {
  const live = useLiveCaption(settings, []);
  const [quickInput, setQuickInput] = useState('');

  const latest = live.entries[0];

  return (
    <div className="bg-slate-950/92 backdrop-blur-xl border-t border-amber-500/30 p-3 sm:px-5 shadow-2xl">
      <div className="max-w-5xl mx-auto space-y-2.5">
        {/* Top live display */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-violet-500/20 border border-violet-500/35 text-[11px] font-bold text-violet-200">
              <Sparkles className="w-3.5 h-3.5 text-amber-400" />
              Thanh Dịch Lời Thoại Nổi
            </span>

            <select
              value={settings.liveCaptionLang}
              onChange={(e) => onUpdateSettings({ liveCaptionLang: e.target.value })}
              className="px-2 py-1 rounded-lg bg-white/8 border border-white/10 text-xs text-slate-200"
            >
              {LIVE_CAPTION_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code} className="bg-slate-950">
                  {l.label}
                </option>
              ))}
            </select>

            <input
              type="text"
              value={live.liveSpeaker}
              onChange={(e) => live.setLiveSpeaker(e.target.value)}
              placeholder="Tên nhân vật..."
              className="w-28 px-2.5 py-1 rounded-lg bg-white/8 border border-white/10 text-xs text-white"
            />
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={live.isListening ? live.stop : live.start}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                live.isListening
                  ? 'bg-rose-500 text-white animate-pulse'
                  : 'bg-amber-500 hover:bg-amber-400 text-slate-950'
              }`}
            >
              {live.isListening ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
              {live.isListening ? 'Đang nghe... (Dừng)' : 'Nghe & Dịch giọng phim'}
            </button>

            <button
              onClick={onClose}
              className="p-1.5 rounded-xl bg-white/8 hover:bg-white/15 text-slate-300 cursor-pointer"
              title="Đóng thanh phụ đề nổi"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Current translated dialogue banner */}
        <div className="rounded-xl bg-black/70 border border-white/10 px-4 py-2.5 min-h-[58px] flex flex-col justify-center">
          {live.error ? (
            <p className="text-xs text-rose-300">{live.error}</p>
          ) : live.interimText ? (
            <>
              <p className="text-xs text-slate-300 italic">{live.interimText}</p>
              {latest?.translatedText && (
                <p className="text-sm font-bold text-amber-300 mt-0.5">{latest.translatedText}</p>
              )}
            </>
          ) : latest ? (
            <>
              <p className="text-xs text-slate-300">
                <span className="font-bold text-violet-300 mr-1.5">[{latest.speaker}]</span>
                {latest.originalText}
              </p>
              <p className="text-sm sm:text-base font-bold text-amber-300 mt-0.5">
                {latest.translatedText || 'Đang dịch...'}
              </p>
            </>
          ) : (
            <p className="text-xs text-slate-400 text-center">
              Bấm <strong className="text-amber-300">Nghe & Dịch giọng phim</strong> hoặc gõ lời thoại
              bên dưới để xem bản dịch ngay trên ứng dụng đang mở.
            </p>
          )}
        </div>

        {/* Quick manual translate bar */}
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!quickInput.trim()) return;
            const txt = quickInput;
            setQuickInput('');
            await live.submitManualPhrase(txt);
          }}
          className="flex items-center gap-2"
        >
          <input
            type="text"
            value={quickInput}
            onChange={(e) => setQuickInput(e.target.value)}
            placeholder="Nhập hoặc dán câu thoại nhân vật để dịch tức thì..."
            className="flex-1 px-3 py-1.5 rounded-xl bg-white/5 border border-white/10 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-500"
          />
          <button
            type="submit"
            className="px-3 py-1.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            Dịch
          </button>
        </form>
      </div>
    </div>
  );
};
