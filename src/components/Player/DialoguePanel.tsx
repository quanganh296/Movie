import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Download,
  Edit3,
  FileUp,
  Languages,
  Loader2,
  Mic,
  MicOff,
  Plus,
  Search,
  Send,
  Sparkles,
  Trash2,
  Users,
  MessageSquareText,
} from 'lucide-react';
import type { AppSettings, CharacterProfile, DialogueLine, MovieItem } from '../../types';
import {
  CHARACTER_PALETTE,
  exportSubtitles,
  parseSubtitleFile,
  pickCharacterColor,
} from '../../utils/subtitleParser';
import {
  LIVE_CAPTION_LANGUAGES,
  translateAllDialogues,
  translateSingleDialogue,
} from '../../utils/translator';
import { createId, downloadTextFile, formatDuration } from '../../utils/mediaUtils';
import type { LiveCaptionEntry } from '../../hooks/useLiveCaption';

interface DialoguePanelProps {
  movie: MovieItem;
  settings: AppSettings;
  currentTime: number;
  activeDialogueId?: string;
  liveCaption: {
    isSupported: boolean;
    isListening: boolean;
    interimText: string;
    liveSpeaker: string;
    setLiveSpeaker: (v: string) => void;
    entries: LiveCaptionEntry[];
    error: string | null;
    start: () => void;
    stop: () => void;
    clearEntries: () => void;
    submitManualPhrase: (text: string) => Promise<void>;
  };
  onSeekTo: (time: number) => void;
  onImportDialogues: (dialogues: DialogueLine[], characters: CharacterProfile[]) => void;
  onAddDialogue: (line: DialogueLine) => void;
  onUpdateDialogue: (lineId: string, patch: Partial<DialogueLine>) => void;
  onApplyBatchTranslation: (map: Record<string, string>) => void;
  onDeleteDialogue: (lineId: string) => void;
  onUpsertCharacter: (profile: CharacterProfile, previousName?: string) => void;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
}

type PanelTab = 'script' | 'characters' | 'live';

export const DialoguePanel: React.FC<DialoguePanelProps> = ({
  movie,
  settings,
  currentTime,
  activeDialogueId,
  liveCaption,
  onSeekTo,
  onImportDialogues,
  onAddDialogue,
  onUpdateDialogue,
  onApplyBatchTranslation,
  onDeleteDialogue,
  onUpsertCharacter,
  onUpdateSettings,
}) => {
  const [tab, setTab] = useState<PanelTab>('script');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedSpeaker, setSelectedSpeaker] = useState<string>('ALL');
  const [editingLineId, setEditingLineId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState({ speaker: '', originalText: '', translatedText: '' });

  // Batch translation state
  const [batchProgress, setBatchProgress] = useState<{ done: number; total: number } | null>(null);
  const [translateError, setTranslateError] = useState<string | null>(null);
  const [translatingIds, setTranslatingIds] = useState<Record<string, boolean>>({});

  // Add new dialogue quick form
  const [showAddForm, setShowAddForm] = useState(false);
  const [newLine, setNewLine] = useState({ speaker: '', originalText: '', translatedText: '' });

  // New character form
  const [newCharName, setNewCharName] = useState('');
  const [newCharRole, setNewCharRole] = useState('');
  const [newCharRule, setNewCharRule] = useState('');

  // Manual live phrase input
  const [manualLiveText, setManualLiveText] = useState('');

  const fileInputRef = useRef<HTMLInputElement>(null);
  const activeItemRef = useRef<HTMLDivElement>(null);

  const characterColorMap = useMemo(() => {
    const map = new Map<string, string>();
    movie.characters.forEach((c) => map.set(c.name.toLowerCase(), c.color));
    return map;
  }, [movie.characters]);

  const speakerCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    movie.dialogues.forEach((d) => {
      if (d.speaker) counts[d.speaker] = (counts[d.speaker] || 0) + 1;
    });
    return counts;
  }, [movie.dialogues]);

  const filteredDialogues = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return movie.dialogues.filter((line) => {
      if (selectedSpeaker !== 'ALL') {
        if ((line.speaker || '').toLowerCase() !== selectedSpeaker.toLowerCase()) return false;
      }
      if (!q) return true;
      return (
        line.originalText.toLowerCase().includes(q) ||
        (line.translatedText || '').toLowerCase().includes(q) ||
        (line.speaker || '').toLowerCase().includes(q)
      );
    });
  }, [movie.dialogues, searchQuery, selectedSpeaker]);

  const untranslatedCount = useMemo(
    () => movie.dialogues.filter((d) => !d.translatedText?.trim()).length,
    [movie.dialogues]
  );

  // Auto-scroll to currently spoken dialogue line
  useEffect(() => {
    if (tab === 'script' && settings.autoScrollDialogue && activeItemRef.current) {
      activeItemRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [activeDialogueId, tab, settings.autoScrollDialogue]);

  const handleSubtitleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const content = await file.text();
      const parsed = parseSubtitleFile(content, file.name);
      if (parsed.dialogues.length === 0) {
        setTranslateError('Không tìm thấy câu thoại hợp lệ trong tệp phụ đề này.');
      } else {
        setTranslateError(null);
        onImportDialogues(parsed.dialogues, parsed.characters);
      }
    } catch {
      setTranslateError('Không thể đọc tệp phụ đề. Hãy thử tệp .SRT, .VTT hoặc .ASS (UTF-8).');
    }
    e.target.value = '';
  };

  const handleTranslateLine = async (line: DialogueLine) => {
    setTranslateError(null);
    setTranslatingIds((prev) => ({ ...prev, [line.id]: true }));
    try {
      const translated = await translateSingleDialogue(line, movie.characters, settings);
      onUpdateDialogue(line.id, { translatedText: translated });
    } catch (err: any) {
      setTranslateError(err?.message || 'Dịch lời thoại thất bại.');
    } finally {
      setTranslatingIds((prev) => ({ ...prev, [line.id]: false }));
    }
  };

  const handleTranslateAll = async (onlyMissing: boolean) => {
    setTranslateError(null);
    const count = onlyMissing ? untranslatedCount : movie.dialogues.length;
    if (count === 0) return;

    setBatchProgress({ done: 0, total: count });
    try {
      const map = await translateAllDialogues(
        movie.dialogues,
        movie.characters,
        settings,
        (done, total, partial) => {
          setBatchProgress({ done, total });
          onApplyBatchTranslation(partial);
        },
        onlyMissing
      );
      onApplyBatchTranslation(map);
    } catch (err: any) {
      setTranslateError(err?.message || 'Lỗi khi dịch hàng loạt.');
    } finally {
      setBatchProgress(null);
    }
  };

  const handleAddManualDialogue = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLine.originalText.trim()) return;
    const id = createId('dlg');
    const start = Math.max(0, Math.floor(currentTime));
    const line: DialogueLine = {
      id,
      startTime: start,
      endTime: start + 5,
      speaker: newLine.speaker.trim() || undefined,
      originalText: newLine.originalText.trim(),
      translatedText: newLine.translatedText.trim() || undefined,
    };
    onAddDialogue(line);
    setNewLine({ speaker: newLine.speaker, originalText: '', translatedText: '' });
    setShowAddForm(false);

    // Auto-translate if user left translation blank
    if (!line.translatedText) {
      await handleTranslateLine(line);
    }
  };

  const engineBadge =
    settings.translationEngine === 'gemini' && settings.geminiApiKey
      ? 'Gemini AI'
      : settings.translationEngine === 'openai' && settings.openaiApiKey
      ? 'OpenAI'
      : 'Dịch Miễn Phí';

  return (
    <div className="flex flex-col h-full bg-[#0d111b] border border-white/10 rounded-2xl overflow-hidden shadow-xl">
      <input
        ref={fileInputRef}
        type="file"
        accept=".srt,.vtt,.ass,.ssa,.txt"
        className="hidden"
        onChange={handleSubtitleUpload}
      />

      {/* Panel Header Tabs */}
      <div className="flex items-center justify-between px-3 pt-3 pb-2 border-b border-white/10 bg-[#101624]">
        <div className="flex items-center gap-1 bg-slate-950/70 p-1 rounded-xl border border-white/5">
          <button
            onClick={() => setTab('script')}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
              tab === 'script'
                ? 'bg-amber-500 text-slate-950 shadow'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <MessageSquareText className="w-3.5 h-3.5" />
            Lời thoại ({movie.dialogues.length})
          </button>
          <button
            onClick={() => setTab('characters')}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
              tab === 'characters'
                ? 'bg-amber-500 text-slate-950 shadow'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            Nhân vật ({movie.characters.length})
          </button>
          <button
            onClick={() => setTab('live')}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
              tab === 'live'
                ? 'bg-violet-500 text-white shadow'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <Mic className={`w-3.5 h-3.5 ${liveCaption.isListening ? 'animate-pulse text-rose-300' : ''}`} />
            Nghe dịch
          </button>
        </div>

        <span className="hidden sm:inline-flex items-center gap-1 text-[11px] font-medium px-2 py-1 rounded-lg bg-violet-500/15 text-violet-300 border border-violet-500/25">
          <Sparkles className="w-3 h-3" />
          {engineBadge}
        </span>
      </div>

      {/* Error banner */}
      {translateError && (
        <div className="mx-3 mt-2.5 px-3 py-2 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-200 text-xs flex items-center justify-between gap-2">
          <span>{translateError}</span>
          <button
            onClick={() => setTranslateError(null)}
            className="text-rose-300 hover:text-white font-bold cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {/* TAB 1: DIALOGUE SCRIPT */}
      {tab === 'script' && (
        <div className="flex flex-col flex-1 min-h-0">
          {/* Quick Actions Toolbar */}
          <div className="p-3 space-y-2.5 border-b border-white/10 bg-[#0f1421]">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                onClick={() => fileInputRef.current?.click()}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/8 hover:bg-white/15 text-xs font-medium text-slate-200 transition cursor-pointer"
              >
                <FileUp className="w-3.5 h-3.5 text-amber-400" />
                Nạp SRT/VTT/ASS
              </button>

              <button
                disabled={Boolean(batchProgress) || movie.dialogues.length === 0}
                onClick={() => handleTranslateAll(untranslatedCount > 0)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 disabled:opacity-50 text-xs font-semibold text-white shadow shadow-violet-900/40 transition cursor-pointer"
              >
                {batchProgress ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Đang dịch {batchProgress.done}/{batchProgress.total}
                  </>
                ) : (
                  <>
                    <Languages className="w-3.5 h-3.5" />
                    {untranslatedCount > 0
                      ? `Dịch ${untranslatedCount} câu chưa dịch`
                      : 'Dịch lại tất cả'}
                  </>
                )}
              </button>

              <button
                onClick={() => setShowAddForm((v) => !v)}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white/8 hover:bg-white/15 text-xs font-medium text-slate-200 transition cursor-pointer"
                title="Thêm câu thoại tại thời điểm hiện tại"
              >
                <Plus className="w-3.5 h-3.5 text-emerald-400" />
                Thêm thoại
              </button>

              {movie.dialogues.length > 0 && (
                <button
                  onClick={() =>
                    downloadTextFile(
                      `${movie.title.replace(/[^\w\s-]/g, '').slice(0, 40) || 'subtitles'}_bilingual.srt`,
                      exportSubtitles(movie.dialogues, 'srt', 'bilingual')
                    )
                  }
                  className="ml-auto p-1.5 rounded-xl bg-white/5 hover:bg-white/15 text-slate-300 transition cursor-pointer"
                  title="Tải xuống phụ đề song ngữ (.SRT)"
                >
                  <Download className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Search & Character filter */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm lời thoại gốc, bản dịch hoặc nhân vật..."
                className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-slate-950/80 border border-white/10 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-amber-500/60"
              />
            </div>

            {movie.characters.length > 0 && (
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                <button
                  onClick={() => setSelectedSpeaker('ALL')}
                  className={`shrink-0 px-2.5 py-1 rounded-full text-[11px] font-semibold transition cursor-pointer ${
                    selectedSpeaker === 'ALL'
                      ? 'bg-slate-100 text-slate-950'
                      : 'bg-white/5 text-slate-300 hover:bg-white/10'
                  }`}
                >
                  Tất cả
                </button>
                {movie.characters.map((ch) => (
                  <button
                    key={ch.name}
                    onClick={() =>
                      setSelectedSpeaker((prev) => (prev === ch.name ? 'ALL' : ch.name))
                    }
                    className={`shrink-0 flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border transition cursor-pointer ${
                      selectedSpeaker === ch.name
                        ? 'ring-2 ring-white/40'
                        : 'opacity-80 hover:opacity-100'
                    }`}
                    style={{
                      backgroundColor: `${ch.color}22`,
                      borderColor: `${ch.color}55`,
                      color: ch.color,
                    }}
                  >
                    <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: ch.color }} />
                    {ch.name}
                    <span className="text-[10px] opacity-75">({speakerCounts[ch.name] || 0})</span>
                  </button>
                ))}
              </div>
            )}

            {/* Add Dialogue Quick Form */}
            {showAddForm && (
              <form
                onSubmit={handleAddManualDialogue}
                className="p-2.5 rounded-xl bg-slate-950/90 border border-amber-500/30 space-y-2"
              >
                <div className="flex items-center justify-between text-[11px] text-amber-300 font-semibold">
                  <span>Thêm lời thoại tại mốc {formatDuration(currentTime)}</span>
                  <button
                    type="button"
                    onClick={() => setShowAddForm(false)}
                    className="text-slate-400 hover:text-white cursor-pointer"
                  >
                    Đóng
                  </button>
                </div>
                <input
                  type="text"
                  value={newLine.speaker}
                  onChange={(e) => setNewLine((p) => ({ ...p, speaker: e.target.value }))}
                  placeholder="Tên nhân vật (VD: Sintel, Tony...)"
                  className="w-full px-2.5 py-1.5 rounded-lg bg-white/5 border border-white/10 text-xs text-white focus:outline-none focus:border-amber-500"
                />
                <textarea
                  rows={2}
                  required
                  value={newLine.originalText}
                  onChange={(e) => setNewLine((p) => ({ ...p, originalText: e.target.value }))}
                  placeholder="Lời thoại gốc (bỏ trống bản dịch bên dưới để hệ thống tự dịch)..."
                  className="w-full px-2.5 py-1.5 rounded-lg bg-white/5 border border-white/10 text-xs text-white focus:outline-none focus:border-amber-500"
                />
                <input
                  type="text"
                  value={newLine.translatedText}
                  onChange={(e) => setNewLine((p) => ({ ...p, translatedText: e.target.value }))}
                  placeholder="Bản dịch tiếng Việt (tùy chọn — để trống sẽ tự dịch)"
                  className="w-full px-2.5 py-1.5 rounded-lg bg-white/5 border border-white/10 text-xs text-amber-200 focus:outline-none focus:border-amber-500"
                />
                <button
                  type="submit"
                  className="w-full py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold transition cursor-pointer"
                >
                  Lưu & Dịch tự động
                </button>
              </form>
            )}
          </div>

          {/* Scrollable Dialogue Cards */}
          <div className="flex-1 overflow-y-auto p-3 space-y-2">
            {filteredDialogues.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center py-10 px-4">
                <MessageSquareText className="w-10 h-10 text-slate-600 mb-3" />
                <p className="text-sm font-semibold text-slate-300 mb-1">Chưa có lời thoại nào</p>
                <p className="text-xs text-slate-500 max-w-xs mb-4">
                  Nạp tệp phụ đề .SRT, .VTT, .ASS từ máy, thêm thủ công hoặc chuyển sang tab{' '}
                  <strong className="text-violet-300">Nghe dịch</strong> để nhận diện lời thoại trực tiếp!
                </p>
                <button
                  onClick={() => fileInputRef.current?.click()}
                  className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold cursor-pointer"
                >
                  Nạp tệp phụ đề ngay
                </button>
              </div>
            ) : (
              filteredDialogues.map((line) => {
                const isActive = line.id === activeDialogueId;
                const speakerColor = line.speaker
                  ? characterColorMap.get(line.speaker.toLowerCase()) || '#f59e0b'
                  : '#94a3b8';
                const isEditing = editingLineId === line.id;
                const isTranslating = Boolean(translatingIds[line.id]);

                return (
                  <div
                    key={line.id}
                    ref={isActive ? activeItemRef : undefined}
                    className={`rounded-xl p-3 border transition-all ${
                      isActive
                        ? 'bg-amber-500/12 border-amber-500/55 shadow-lg shadow-amber-950/30'
                        : 'bg-slate-900/60 border-white/6 hover:border-white/15 hover:bg-slate-900'
                    }`}
                  >
                    {/* Header row: Timestamp + Speaker + Actions */}
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <div className="flex items-center gap-2 min-w-0">
                        <button
                          onClick={() => onSeekTo(line.startTime)}
                          className={`px-2 py-0.5 rounded-md font-mono text-[11px] font-semibold transition cursor-pointer ${
                            isActive
                              ? 'bg-amber-500 text-slate-950'
                              : 'bg-white/8 text-slate-300 hover:bg-amber-500/25 hover:text-amber-200'
                          }`}
                          title="Nhảy đến mốc thời gian này"
                        >
                          {formatDuration(line.startTime)}
                        </button>

                        {line.speaker ? (
                          <span
                            className="truncate max-w-[140px] px-2 py-0.5 rounded-full text-[11px] font-bold border"
                            style={{
                              backgroundColor: `${speakerColor}20`,
                              borderColor: `${speakerColor}50`,
                              color: speakerColor,
                            }}
                          >
                            {line.speaker}
                          </span>
                        ) : (
                          <span className="text-[11px] text-slate-500 italic">Chưa gán nhân vật</span>
                        )}
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          onClick={() => handleTranslateLine(line)}
                          disabled={isTranslating}
                          className="p-1 rounded-lg hover:bg-violet-500/20 text-violet-300 transition cursor-pointer"
                          title="Dịch câu thoại này"
                        >
                          {isTranslating ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Languages className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <button
                          onClick={() => {
                            if (isEditing) {
                              setEditingLineId(null);
                            } else {
                              setEditingLineId(line.id);
                              setEditDraft({
                                speaker: line.speaker || '',
                                originalText: line.originalText,
                                translatedText: line.translatedText || '',
                              });
                            }
                          }}
                          className="p-1 rounded-lg hover:bg-white/10 text-slate-400 hover:text-white transition cursor-pointer"
                          title="Sửa nhân vật / bản dịch"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => onDeleteDialogue(line.id)}
                          className="p-1 rounded-lg hover:bg-rose-500/20 text-slate-500 hover:text-rose-400 transition cursor-pointer"
                          title="Xóa câu thoại"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Content or Inline Editor */}
                    {isEditing ? (
                      <div className="space-y-1.5 mt-2">
                        <input
                          type="text"
                          value={editDraft.speaker}
                          onChange={(e) =>
                            setEditDraft((d) => ({ ...d, speaker: e.target.value }))
                          }
                          placeholder="Tên nhân vật"
                          className="w-full px-2.5 py-1 rounded-lg bg-slate-950 border border-white/15 text-xs text-white"
                        />
                        <textarea
                          rows={2}
                          value={editDraft.originalText}
                          onChange={(e) =>
                            setEditDraft((d) => ({ ...d, originalText: e.target.value }))
                          }
                          className="w-full px-2.5 py-1 rounded-lg bg-slate-950 border border-white/15 text-xs text-slate-200"
                        />
                        <textarea
                          rows={2}
                          value={editDraft.translatedText}
                          onChange={(e) =>
                            setEditDraft((d) => ({ ...d, translatedText: e.target.value }))
                          }
                          placeholder="Bản dịch tiếng Việt"
                          className="w-full px-2.5 py-1 rounded-lg bg-slate-950 border border-amber-500/40 text-xs text-amber-200"
                        />
                        <div className="flex justify-end gap-1.5">
                          <button
                            onClick={() => setEditingLineId(null)}
                            className="px-2.5 py-1 rounded-lg bg-white/10 text-xs text-slate-300 cursor-pointer"
                          >
                            Hủy
                          </button>
                          <button
                            onClick={() => {
                              onUpdateDialogue(line.id, {
                                speaker: editDraft.speaker.trim() || undefined,
                                originalText: editDraft.originalText.trim(),
                                translatedText: editDraft.translatedText.trim(),
                              });
                              setEditingLineId(null);
                            }}
                            className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500 text-slate-950 text-xs font-bold cursor-pointer"
                          >
                            <Check className="w-3.5 h-3.5" />
                            Lưu
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div
                        onClick={() => onSeekTo(line.startTime)}
                        className="cursor-pointer space-y-1"
                      >
                        <p className="text-xs text-slate-300 leading-relaxed whitespace-pre-line">
                          {line.originalText}
                        </p>
                        {line.translatedText?.trim() ? (
                          <p className="text-[13px] font-semibold text-amber-300 leading-relaxed whitespace-pre-line">
                            {line.translatedText}
                          </p>
                        ) : (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleTranslateLine(line);
                            }}
                            className="inline-flex items-center gap-1 text-[11px] text-violet-300 hover:text-violet-200 underline underline-offset-2 cursor-pointer"
                          >
                            <Languages className="w-3 h-3" />
                            Chưa dịch — Bấm để dịch câu này
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* TAB 2: CHARACTER ROSTER & PRONOUN RULES */}
      {tab === 'characters' && (
        <div className="flex-1 overflow-y-auto p-3 space-y-3">
          <div className="p-3 rounded-xl bg-violet-500/10 border border-violet-500/25 text-xs text-violet-200 leading-relaxed">
            <strong className="text-violet-100">Hồ sơ nhân vật & Ngôi xưng hô:</strong> Thiết lập
            màu nhận diện cho từng nhân vật trên phụ đề và ghi chú cách xưng hô (VD:{' '}
            <em>"Xưng ta, gọi con"</em>) để AI dịch sát tính cách nhân vật nhất.
          </div>

          {movie.characters.map((char) => (
            <div
              key={char.name}
              className="p-3 rounded-xl bg-slate-900/70 border border-white/10 space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span
                    className="w-7 h-7 rounded-lg flex items-center justify-center text-xs font-extrabold text-slate-950"
                    style={{ backgroundColor: char.color }}
                  >
                    {char.name.slice(0, 2).toUpperCase()}
                  </span>
                  <div>
                    <p className="text-sm font-bold text-white">{char.name}</p>
                    <p className="text-[11px] text-slate-400">
                      {speakerCounts[char.name] || 0} câu thoại trong phim
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  {CHARACTER_PALETTE.slice(0, 6).map((c) => (
                    <button
                      key={c}
                      onClick={() => onUpsertCharacter({ ...char, color: c }, char.name)}
                      className={`w-4 h-4 rounded-full transition cursor-pointer ${
                        char.color === c ? 'ring-2 ring-white scale-110' : 'opacity-60 hover:opacity-100'
                      }`}
                      style={{ backgroundColor: c }}
                    />
                  ))}
                </div>
              </div>

              <input
                type="text"
                value={char.role || ''}
                onChange={(e) => onUpsertCharacter({ ...char, role: e.target.value }, char.name)}
                placeholder="Vai trò (VD: Nhân vật chính, Sư phụ...)"
                className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-white/10 text-xs text-slate-200 focus:outline-none focus:border-amber-500/60"
              />
              <input
                type="text"
                value={char.pronounRule || ''}
                onChange={(e) =>
                  onUpsertCharacter({ ...char, pronounRule: e.target.value }, char.name)
                }
                placeholder='Quy tắc xưng hô (VD: Xưng "anh", gọi "em", giọng ấm áp)'
                className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-white/10 text-xs text-amber-200 focus:outline-none focus:border-amber-500/60"
              />
            </div>
          ))}

          {/* Add new character */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!newCharName.trim()) return;
              onUpsertCharacter({
                name: newCharName.trim(),
                color: pickCharacterColor(movie.characters.length),
                role: newCharRole.trim() || undefined,
                pronounRule: newCharRule.trim() || undefined,
              });
              setNewCharName('');
              setNewCharRole('');
              setNewCharRule('');
            }}
            className="p-3 rounded-xl bg-slate-950/70 border border-dashed border-white/15 space-y-2"
          >
            <p className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
              <Plus className="w-3.5 h-3.5 text-amber-400" />
              Thêm nhân vật mới
            </p>
            <input
              type="text"
              required
              value={newCharName}
              onChange={(e) => setNewCharName(e.target.value)}
              placeholder="Tên nhân vật (VD: Tony Stark)"
              className="w-full px-2.5 py-1.5 rounded-lg bg-white/5 border border-white/10 text-xs text-white"
            />
            <input
              type="text"
              value={newCharRole}
              onChange={(e) => setNewCharRole(e.target.value)}
              placeholder="Vai trò (tùy chọn)"
              className="w-full px-2.5 py-1.5 rounded-lg bg-white/5 border border-white/10 text-xs text-white"
            />
            <input
              type="text"
              value={newCharRule}
              onChange={(e) => setNewCharRule(e.target.value)}
              placeholder='Quy tắc xưng hô (VD: Xưng "tôi", giọng hài hước)'
              className="w-full px-2.5 py-1.5 rounded-lg bg-white/5 border border-white/10 text-xs text-amber-200"
            />
            <button
              type="submit"
              className="w-full py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold cursor-pointer"
            >
              Thêm nhân vật
            </button>
          </form>
        </div>
      )}

      {/* TAB 3: LIVE CAPTIONS & REAL-TIME SPEECH TRANSLATION */}
      {tab === 'live' && (
        <div className="flex flex-col flex-1 min-h-0 p-3 space-y-3">
          <div className="p-3 rounded-xl bg-gradient-to-br from-violet-950/60 to-slate-950 border border-violet-500/30 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-xs font-bold text-white">Nghe & Dịch Lời Thoại Trực Tiếp</p>
                <p className="text-[11px] text-slate-400">
                  Nghe giọng nói từ phim (loa/micro) và dịch sang tiếng Việt ngay lập tức
                </p>
              </div>
              <button
                onClick={liveCaption.isListening ? liveCaption.stop : liveCaption.start}
                className={`shrink-0 flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                  liveCaption.isListening
                    ? 'bg-rose-500 hover:bg-rose-400 text-white shadow-lg shadow-rose-900/50 animate-pulse'
                    : 'bg-violet-500 hover:bg-violet-400 text-white shadow-lg shadow-violet-900/40'
                }`}
              >
                {liveCaption.isListening ? (
                  <>
                    <MicOff className="w-4 h-4" />
                    Dừng nghe
                  </>
                ) : (
                  <>
                    <Mic className="w-4 h-4" />
                    Bắt đầu nghe
                  </>
                )}
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[10px] text-slate-400 mb-1">Ngôn ngữ giọng phim</label>
                <select
                  value={settings.liveCaptionLang}
                  onChange={(e) => onUpdateSettings({ liveCaptionLang: e.target.value })}
                  className="w-full px-2 py-1.5 rounded-lg bg-slate-950 border border-white/10 text-xs text-white"
                >
                  {LIVE_CAPTION_LANGUAGES.map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[10px] text-slate-400 mb-1">Nhãn nhân vật đang nói</label>
                <input
                  type="text"
                  value={liveCaption.liveSpeaker}
                  onChange={(e) => liveCaption.setLiveSpeaker(e.target.value)}
                  placeholder="Nhân vật..."
                  className="w-full px-2.5 py-1.5 rounded-lg bg-slate-950 border border-white/10 text-xs text-white"
                />
              </div>
            </div>

            {liveCaption.error && (
              <p className="text-[11px] text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg px-2.5 py-1.5">
                {liveCaption.error}
              </p>
            )}

            {liveCaption.interimText && (
              <div className="p-2 rounded-lg bg-black/50 border border-violet-400/30 text-xs text-violet-200 italic">
                Đang nghe: "{liveCaption.interimText}"
              </div>
            )}
          </div>

          {/* Manual instant translate input */}
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!manualLiveText.trim()) return;
              const txt = manualLiveText;
              setManualLiveText('');
              await liveCaption.submitManualPhrase(txt);
            }}
            className="flex items-center gap-1.5"
          >
            <input
              type="text"
              value={manualLiveText}
              onChange={(e) => setManualLiveText(e.target.value)}
              placeholder="Gõ nhanh câu thoại nghe được để dịch ngay..."
              className="flex-1 px-3 py-2 rounded-xl bg-slate-950 border border-white/10 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-violet-500"
            />
            <button
              type="submit"
              className="p-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white cursor-pointer"
              title="Dịch & lưu vào phim"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>

          {/* Captured Live Entries */}
          <div className="flex-1 overflow-y-auto space-y-2">
            {liveCaption.entries.length === 0 ? (
              <p className="text-center text-xs text-slate-500 py-8">
                Các lời thoại nghe & dịch trực tiếp sẽ hiện ở đây và tự động hiển thị lên màn hình
                phim.
              </p>
            ) : (
              liveCaption.entries.map((entry) => (
                <div
                  key={entry.id}
                  className="p-2.5 rounded-xl bg-slate-900/70 border border-white/8 space-y-1"
                >
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-bold text-violet-300">{entry.speaker}</span>
                    <span className="font-mono text-slate-500">{formatDuration(entry.timestamp)}</span>
                  </div>
                  <p className="text-xs text-slate-300">{entry.originalText}</p>
                  <p className="text-xs font-semibold text-amber-300">
                    {entry.translatedText || 'Đang dịch...'}
                  </p>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};
