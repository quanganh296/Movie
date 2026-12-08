import React, { useRef, useState } from 'react';
import { FileUp, Film, Link2, Subtitles, Upload, X } from 'lucide-react';
import type { CharacterProfile, DialogueLine, MovieItem, Playlist } from '../../types';
import { detectSourceType, extractYouTubeId } from '../../utils/mediaUtils';
import { parseSubtitleFile } from '../../utils/subtitleParser';

interface AddMovieModalProps {
  isOpen: boolean;
  playlists: Playlist[];
  defaultPlaylistId?: string;
  onClose: () => void;
  onAdd: (movie: Omit<MovieItem, 'id' | 'addedAt'>, targetPlaylistId?: string) => void;
}

export const AddMovieModal: React.FC<AddMovieModalProps> = ({
  isOpen,
  playlists,
  defaultPlaylistId,
  onClose,
  onAdd,
}) => {
  const [mode, setMode] = useState<'local' | 'url'>('local');
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const [posterUrl, setPosterUrl] = useState('');
  const [genre, setGenre] = useState('');
  const [description, setDescription] = useState('');
  const [playlistId, setPlaylistId] = useState(defaultPlaylistId || '');

  const [localFileName, setLocalFileName] = useState('');
  const [localObjectUrl, setLocalObjectUrl] = useState('');
  const [subFileName, setSubFileName] = useState('');
  const [parsedDialogues, setParsedDialogues] = useState<DialogueLine[]>([]);
  const [parsedCharacters, setParsedCharacters] = useState<CharacterProfile[]>([]);

  const videoInputRef = useRef<HTMLInputElement>(null);
  const subInputRef = useRef<HTMLInputElement>(null);

  if (!isOpen) return null;

  const handleVideoFile = (file?: File) => {
    if (!file) return;
    const objUrl = URL.createObjectURL(file);
    setLocalObjectUrl(objUrl);
    setLocalFileName(file.name);
    if (!title.trim()) {
      setTitle(file.name.replace(/\.[^/.]+$/, '').replace(/[._-]+/g, ' '));
    }
  };

  const handleSubtitleFile = async (file?: File) => {
    if (!file) return;
    const content = await file.text();
    const parsed = parseSubtitleFile(content, file.name);
    setSubFileName(file.name);
    setParsedDialogues(parsed.dialogues);
    setParsedCharacters(parsed.characters);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const finalUrl = mode === 'local' ? localObjectUrl : url.trim();
    if (!finalUrl) return;

    const sourceType = mode === 'local' ? 'local' : detectSourceType(finalUrl);
    let finalPoster = posterUrl.trim();
    if (!finalPoster && sourceType === 'youtube') {
      const ytId = extractYouTubeId(finalUrl);
      if (ytId) finalPoster = `https://img.youtube.com/vi/${ytId}/hqdefault.jpg`;
    }

    onAdd(
      {
        title: title.trim() || localFileName || 'Phim mới',
        sourceUrl: finalUrl,
        sourceType,
        posterUrl: finalPoster || undefined,
        genre: genre.trim() || undefined,
        description: description.trim() || undefined,
        dialogues: parsedDialogues,
        characters: parsedCharacters,
      },
      playlistId || undefined
    );

    // Reset & close
    setTitle('');
    setUrl('');
    setPosterUrl('');
    setGenre('');
    setDescription('');
    setLocalFileName('');
    setLocalObjectUrl('');
    setSubFileName('');
    setParsedDialogues([]);
    setParsedCharacters([]);
    onClose();
  };

  return (
    <div className="cf-modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="cf-modal-pop w-full max-w-xl rounded-3xl bg-[#0e1320] border border-white/12 shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/10 bg-[#121828]">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-amber-500/20 text-amber-400 flex items-center justify-center">
              <Film className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-extrabold text-white">Thêm phim để chiếu</h2>
              <p className="text-[11px] text-slate-400">
                Chọn tệp từ thiết bị hoặc dán link MP4, HLS (.m3u8), YouTube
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
          {/* Source Mode Switcher */}
          <div className="grid grid-cols-2 gap-2 p-1 rounded-2xl bg-slate-950 border border-white/8">
            <button
              type="button"
              onClick={() => setMode('local')}
              className={`py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                mode === 'local' ? 'bg-amber-500 text-slate-950' : 'text-slate-400 hover:text-white'
              }`}
            >
              <Upload className="w-4 h-4" />
              Chọn tệp từ máy
            </button>
            <button
              type="button"
              onClick={() => setMode('url')}
              className={`py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                mode === 'url' ? 'bg-amber-500 text-slate-950' : 'text-slate-400 hover:text-white'
              }`}
            >
              <Link2 className="w-4 h-4" />
              Link Video / YouTube / HLS
            </button>
          </div>

          {mode === 'local' ? (
            <div>
              <input
                ref={videoInputRef}
                type="file"
                accept="video/*,.mp4,.mkv,.webm,.mov"
                className="hidden"
                onChange={(e) => handleVideoFile(e.target.files?.[0])}
              />
              <button
                type="button"
                onClick={() => videoInputRef.current?.click()}
                className="w-full p-5 rounded-2xl border-2 border-dashed border-white/15 hover:border-amber-500/60 bg-slate-950/60 text-center transition cursor-pointer"
              >
                <FileUp className="w-8 h-8 text-amber-400 mx-auto mb-2" />
                {localFileName ? (
                  <p className="text-sm font-bold text-amber-300 break-all">{localFileName}</p>
                ) : (
                  <>
                    <p className="text-sm font-bold text-white">Bấm để chọn tệp video</p>
                    <p className="text-xs text-slate-400 mt-0.5">Hỗ trợ MP4, WebM, MOV, MKV</p>
                  </>
                )}
              </button>
            </div>
          ) : (
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                Đường dẫn Video (MP4, .m3u8, YouTube) *
              </label>
              <input
                type="url"
                required={mode === 'url'}
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://example.com/movie.mp4 hoặc https://youtube.com/watch?v=..."
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-white/10 text-sm text-white focus:outline-none focus:border-amber-500"
              />
            </div>
          )}

          {/* Optional Subtitle File */}
          <div>
            <input
              ref={subInputRef}
              type="file"
              accept=".srt,.vtt,.ass,.ssa"
              className="hidden"
              onChange={(e) => void handleSubtitleFile(e.target.files?.[0])}
            />
            <button
              type="button"
              onClick={() => subInputRef.current?.click()}
              className="w-full px-4 py-2.5 rounded-xl bg-violet-500/12 hover:bg-violet-500/20 border border-violet-500/30 text-xs font-semibold text-violet-200 flex items-center justify-between cursor-pointer"
            >
              <span className="flex items-center gap-2 truncate">
                <Subtitles className="w-4 h-4 text-violet-400 shrink-0" />
                {subFileName
                  ? `${subFileName} (${parsedDialogues.length} câu thoại, ${parsedCharacters.length} nhân vật)`
                  : 'Đính kèm phụ đề (.SRT / .VTT / .ASS) — tùy chọn'}
              </span>
              <span className="text-violet-300 font-bold shrink-0 ml-2">Chọn tệp</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">Tên phim *</label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="VD: Interstellar (2014)"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-white/10 text-sm text-white focus:outline-none focus:border-amber-500"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">Thể loại</label>
              <input
                type="text"
                value={genre}
                onChange={(e) => setGenre(e.target.value)}
                placeholder="VD: Hành động, Anime..."
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-white/10 text-sm text-white focus:outline-none focus:border-amber-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Thêm vào danh sách
              </label>
              <select
                value={playlistId}
                onChange={(e) => setPlaylistId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-white/10 text-sm text-white"
              >
                <option value="">Chỉ lưu vào Thư viện chung</option>
                {playlists.map((pl) => (
                  <option key={pl.id} value={pl.id}>
                    {pl.icon} {pl.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Ảnh bìa Poster (URL tùy chọn)
              </label>
              <input
                type="url"
                value={posterUrl}
                onChange={(e) => setPosterUrl(e.target.value)}
                placeholder="https://..."
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-white/10 text-sm text-white"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">Mô tả ngắn</label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Ghi chú nội dung phim..."
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-white/10 text-sm text-white"
            />
          </div>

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
              disabled={mode === 'local' ? !localObjectUrl : !url.trim()}
              className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 text-xs font-extrabold cursor-pointer"
            >
              Thêm & Chiếu ngay
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
