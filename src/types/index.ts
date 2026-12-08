export type NavTab = 'web-movie' | 'home' | 'player' | 'playlists' | 'settings';

export type MovieSourceType = 'direct' | 'hls' | 'youtube' | 'local';

export type AppCategory = 'streaming' | 'anime' | 'tv' | 'learning' | 'custom';

export type AppLaunchMode = 'embed' | 'external';

export type TranslationEngine = 'free-auto' | 'gemini' | 'openai';

export type TranslationStyle =
  | 'natural-cinema'
  | 'anime'
  | 'historical'
  | 'casual'
  | 'literal-study';

export type AudioCaptureEngine =
  | 'auto'
  | 'local-whisper'
  | 'gemini-audio'
  | 'whisper-api'
  | 'browser-speech';

export type SubtitleDisplayMode = 'bilingual' | 'translated' | 'original' | 'off';

export interface DialogueLine {
  id: string;
  startTime: number; // seconds
  endTime: number; // seconds
  speaker?: string;
  originalText: string;
  translatedText?: string;
  note?: string; // Idiom / cultural nuance / tone explanation
  isTranslating?: boolean;
  isLive?: boolean;
  source?: string; // 'web-track' | 'dom-caption' | 'audio-loopback' | 'mic' | 'srt' | 'manual'
}

export interface CharacterProfile {
  name: string;
  color: string;
  role?: string;
  pronounRule?: string; // e.g. 'Xưng "tôi/anh", gọi "em", giọng ấm áp'
}

export interface MovieItem {
  id: string;
  title: string;
  subtitle?: string;
  description?: string;
  sourceUrl: string;
  sourceType: MovieSourceType;
  posterUrl?: string;
  duration?: number;
  lastPosition?: number;
  genre?: string;
  year?: string;
  language?: string;
  isFavorite?: boolean;
  addedAt: number;
  dialogues: DialogueLine[];
  characters: CharacterProfile[];
}

export interface Playlist {
  id: string;
  name: string;
  description?: string;
  icon: string;
  color: string;
  movieIds: string[];
  createdAt: number;
}

export interface ExternalApp {
  id: string;
  name: string;
  url: string;
  description?: string;
  category: AppCategory;
  iconEmoji: string;
  iconUrl?: string;
  accentColor: string;
  launchMode: AppLaunchMode;
  pinned?: boolean;
  createdAt: number;
}

export interface AppSettings {
  translationEngine: TranslationEngine;
  translationStyle: TranslationStyle;
  sourceLang: string;
  targetLang: string;
  geminiApiKey: string;
  geminiModel: string;
  openaiApiKey: string;
  openaiBaseUrl: string;
  openaiModel: string;
  whisperApiUrl: string;
  whisperApiKey: string;
  whisperModel: string;
  localWhisperModel: 'tiny' | 'base' | 'small';
  audioCaptureEngine: AudioCaptureEngine;
  movieGlossary: string; // Custom character/term rules applied across web movies
  subtitleMode: SubtitleDisplayMode;
  subtitleFontSize: 'sm' | 'md' | 'lg' | 'xl';
  subtitleBgOpacity: number;
  showCharacterBadges: boolean;
  autoScrollDialogue: boolean;
  liveCaptionLang: string;
  autoTranslateLive: boolean;
  autoOpenSplitOnVideo: boolean;
  autoFocusVideoOnPlay: boolean;
  blockWebPopups: boolean;
}

export interface AppDataSnapshot {
  version: number;
  movies: MovieItem[];
  playlists: Playlist[];
  apps: ExternalApp[];
  settings: AppSettings;
}

export interface DetectedSubtitleTrack {
  url: string;
  label: string;
  mimeType: string;
  detectedAt: number;
}

export interface CompanionBroadcastPayload {
  movieTitle?: string;
  siteName?: string;
  currentLine?: {
    speaker?: string;
    originalText: string;
    translatedText?: string;
    note?: string;
    timeLabel?: string;
  } | null;
  history?: Array<{
    speaker?: string;
    originalText: string;
    translatedText?: string;
    note?: string;
    timeLabel?: string;
  }>;
  sites?: Array<{ name: string; url: string; iconEmoji: string }>;
}

export interface LocalWhisperProgress {
  status: string;
  file: string;
  progress: number;
  modelId: string;
}

export interface OcrBoxRatio {
  left: number;   // 0..1
  top: number;    // 0..1
  width: number;  // 0..1
  height: number; // 0..1
}

export interface OcrProgress {
  status: string;
  progress: number;
  lang: string;
}

export interface ElectronBridgeAPI {
  isElectron: boolean;
  platform: string;
  translate: (payload: {
    text: string;
    sourceLang: string;
    targetLang: string;
    prevContextLine?: string;
  }) => Promise<{ translatedText: string; detectedLang?: string }>;
  transcribeLocalAudio: (payload: {
    samples: Float32Array;
    language: string;
    modelSize: 'tiny' | 'base' | 'small';
  }) => Promise<{ text: string; detectedLang?: string; confidence?: number }>;
  warmupLocalWhisper: (payload: { modelSize: 'tiny' | 'base' | 'small' }) => Promise<{ ready: boolean }>;
  resetDetectedLanguage: () => Promise<{ ok: boolean }>;
  captureAndOcrRegion: (payload: {
    rect: { x: number; y: number; width: number; height: number };
    language: string;
    force?: boolean;
    returnImageBase64?: boolean;
  }) => Promise<{
    text: string;
    detectedLang?: string;
    confidence?: number;
    unchanged?: boolean;
    imageBase64?: string;
  }>;
  warmupOcr: (payload: { language: string }) => Promise<{ ready: boolean }>;
  resetOcrState: () => Promise<{ ok: boolean }>;
  fetchSubtitle: (url: string) => Promise<{ text: string; contentType: string }>;
  getWebviewPreload: () => Promise<string>;
  setPopupBlocker: (enabled: boolean) => Promise<boolean>;
  openExternal: (url: string) => Promise<void>;
  getLocalAddresses: () => Promise<string[]>;
  getCompanionInfo: () => Promise<{ port: number; urls: string[]; clientCount: number }>;
  broadcastCompanion: (payload: CompanionBroadcastPayload) => Promise<{ clientCount: number }>;
  onSubtitleTrackDetected: (callback: (track: DetectedSubtitleTrack) => void) => () => void;
  onPopupBlocked: (callback: (info: { url: string }) => void) => () => void;
  onLocalWhisperProgress: (callback: (info: LocalWhisperProgress) => void) => () => void;
  onOcrProgress: (callback: (info: OcrProgress) => void) => () => void;
}

export interface AndroidSpeechBridge {
  isAvailable: () => boolean;
  start: (lang: string) => void;
  stop: () => void;
}

export interface AndroidAudioCaptureBridge {
  isAvailable: () => boolean;
  supportsInternalCapture: () => boolean;
  start: (mode: 'playback' | 'mic') => void;
  stop: () => void;
}

export interface AndroidTranslateBridge {
  isAvailable: () => boolean;
  translate: (
    reqId: string,
    text: string,
    sourceLang: string,
    targetLang: string,
    prevContextLine: string
  ) => void;
}

export interface AndroidScreenOcrBridge {
  isAvailable: () => boolean;
  setOverlayBox: (
    visible: boolean,
    leftRatio: number,
    topRatio: number,
    widthRatio: number,
    heightRatio: number
  ) => void;
  reset: () => void;
  scanRegion: (
    reqId: string,
    leftRatio: number,
    topRatio: number,
    widthRatio: number,
    heightRatio: number,
    language: string,
    force: boolean,
    returnImageBase64: boolean
  ) => void;
}

export interface AndroidBrowserBridge {
  isAvailable: () => boolean;
  loadUrl: (url: string) => void;
  setBounds: (x: number, y: number, width: number, height: number) => void;
  setVisible: (visible: boolean) => void;
  goBack: () => void;
  goForward: () => void;
  reload: () => void;
  setPopupBlocker: (enabled: boolean) => void;
  toggleCinemaFocus: (enabled: boolean) => void;
  toggleHardsubMask: (enabled: boolean) => void;
  seekVideo: (sec: number) => void;
}

declare global {
  interface Window {
    electronAPI?: ElectronBridgeAPI;
    AndroidSpeech?: AndroidSpeechBridge;
    AndroidAudioCapture?: AndroidAudioCaptureBridge;
    AndroidTranslate?: AndroidTranslateBridge;
    AndroidScreenOcr?: AndroidScreenOcrBridge;
    AndroidBrowser?: AndroidBrowserBridge;
  }
}
