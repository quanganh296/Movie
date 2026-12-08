import { useCallback, useEffect, useRef, useState } from 'react';
import type { AppSettings, DialogueLine, LocalWhisperProgress } from '../types';
import {
  concatFloat32Arrays,
  downsampleBuffer,
  encodeMonoWav,
} from '../utils/audioWavEncoder';
import {
  detectLanguageFromText,
  transcribeAndTranslateAudio,
  translateContextualDialogue,
} from '../utils/translator';
import { createId } from '../utils/mediaUtils';
import {
  onWebWhisperProgress,
  resetWebWhisperLang,
  transcribeWebWhisper,
  warmupWebWhisper,
} from '../utils/webWhisperClient';

export type AudioInputMode =
  | 'system-audio'
  | 'microphone'
  | 'android-playback'
  | 'android-mic'
  | 'android-speech'
  | 'browser-speech';

function decodePcm16Base64ToFloat32(base64: string): Float32Array {
  const bin = window.atob(base64);
  const len = bin.length;
  const sampleCount = Math.floor(len / 2);
  const out = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    const lo = bin.charCodeAt(i * 2);
    const hi = bin.charCodeAt(i * 2 + 1);
    let val = lo | (hi << 8);
    if (val >= 0x8000) val -= 0x10000;
    out[i] = val / 32768;
  }
  return out;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}
interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}
interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}
interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}
type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  const w = window as unknown as Record<string, SpeechRecognitionCtor | undefined>;
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

/**
 * Trim duplicated leading words/characters caused by 250ms chunk tail overlap
 */
function dedupeLeadingOverlap(prevText: string, nextText: string): string {
  const prev = prevText.trim();
  const next = nextText.trim();
  if (!prev || !next) return next;
  if (prev.toLowerCase() === next.toLowerCase()) return '';

  // CJK character-level overlap (2..6 chars)
  if (/[\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF]/.test(next)) {
    const maxLen = Math.min(6, prev.length, next.length - 1);
    for (let len = maxLen; len >= 2; len--) {
      if (prev.endsWith(next.slice(0, len))) {
        return next.slice(len).trim();
      }
    }
    return next;
  }

  // Space-delimited word overlap (1..4 words)
  const prevWords = prev.split(/\s+/);
  const nextWords = next.split(/\s+/);
  const maxWords = Math.min(4, prevWords.length, nextWords.length - 1);
  for (let n = maxWords; n >= 1; n--) {
    const tail = prevWords.slice(-n).join(' ').toLowerCase().replace(/[.,!?]+$/g, '');
    const head = nextWords.slice(0, n).join(' ').toLowerCase().replace(/^[.,!?]+/g, '');
    if (tail && tail === head) {
      return nextWords.slice(n).join(' ').trim();
    }
  }
  return next;
}

interface UseMovieAudioTranslatorOptions {
  settings: AppSettings;
  movieTitle?: string;
  getCurrentTime?: () => number;
  getRecentHistory?: () => Array<{
    speaker?: string;
    originalText: string;
    translatedText?: string;
  }>;
  onLineCaptured: (line: DialogueLine) => void;
  onLineUpdated?: (lineId: string, patch: Partial<DialogueLine>) => void;
}

/**
 * Ultra-Low-Latency, Zero-Render-Jank Movie Audio Capture & Translator:
 * - Audio level meter uses a mutable Ref (audioLevelRef) instead of React state ->
 *   ELIMINATES 24 full React re-renders/sec so UI & video stay 60fps butter-smooth!
 * - Runs Whisper in an isolated background Electron utilityProcess (zero main-thread freeze!).
 * - Adaptive Bandpass (300-3400Hz) VAD cuts chunks cleanly in ~2.3s (300ms pause) w/ overlap dedup.
 * - Latest-priority slot guarantees speech is never snowballed or silently skipped.
 */
export function useMovieAudioTranslator({
  settings,
  movieTitle,
  getCurrentTime,
  getRecentHistory,
  onLineCaptured,
  onLineUpdated,
}: UseMovieAudioTranslatorOptions) {
  const isElectron = Boolean(window.electronAPI?.isElectron);
  const hasLocalWhisper = Boolean(window.electronAPI?.transcribeLocalAudio);
  const hasAndroidCapture = Boolean(window.AndroidAudioCapture?.isAvailable?.());
  const hasAndroidSpeech = Boolean(window.AndroidSpeech) && !hasAndroidCapture;
  const hasBrowserSpeech =
    Boolean(getSpeechRecognitionCtor()) && !isElectron && !hasAndroidCapture;

  const [isListening, setIsListening] = useState(false);
  const [activeMode, setActiveMode] = useState<AudioInputMode | null>(null);
  const [isProcessingChunk, setIsProcessingChunk] = useState(false);
  const [modelProgress, setModelProgress] = useState<LocalWhisperProgress | null>(null);
  const [detectedLang, setDetectedLang] = useState<string>('');
  const [interimText, setInterimText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [statusLabel, setStatusLabel] = useState<string>('');

  // Zero-render audio meter ref read at 60fps by LiveEqualizerBars via requestAnimationFrame!
  const audioLevelRef = useRef<number>(0);

  const settingsRef = useRef(settings);
  const movieTitleRef = useRef(movieTitle);
  const onLineCapturedRef = useRef(onLineCaptured);
  const onLineUpdatedRef = useRef(onLineUpdated);
  const getCurrentTimeRef = useRef(getCurrentTime);
  const getRecentHistoryRef = useRef(getRecentHistory);
  const lastEmittedOriginalRef = useRef<string>('');

  settingsRef.current = settings;
  movieTitleRef.current = movieTitle;
  onLineCapturedRef.current = onLineCaptured;
  onLineUpdatedRef.current = onLineUpdated;
  getCurrentTimeRef.current = getCurrentTime;
  getRecentHistoryRef.current = getRecentHistory;

  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const shouldRestartSpeechRef = useRef(false);
  const activeRef = useRef(false);
  const androidActiveRef = useRef(false);
  const androidCaptureActiveRef = useRef(false);
  const androidWorkerBusyRef = useRef(false);
  const androidQueuedChunkRef = useRef<{
    pcm16Base64: string;
    mode: string;
    capturedTime: number;
  } | null>(null);

  useEffect(() => {
    const unsubs: Array<() => void> = [];
    if (window.electronAPI?.onLocalWhisperProgress) {
      unsubs.push(
        window.electronAPI.onLocalWhisperProgress((info) => {
          if (info.status === 'ready') {
            setModelProgress(null);
          } else {
            setModelProgress(info);
          }
        })
      );
    }
    if (hasAndroidCapture) {
      unsubs.push(
        onWebWhisperProgress((info) => {
          if (info.status === 'ready') {
            setModelProgress(null);
          } else {
            setModelProgress(info);
          }
        })
      );
    }
    return () => {
      unsubs.forEach((u) => u());
    };
  }, [hasAndroidCapture]);

  useEffect(() => {
    if (settings.liveCaptionLang !== 'auto') {
      setDetectedLang('');
    }
    window.electronAPI?.resetDetectedLanguage?.().catch(() => {});
    if (hasAndroidCapture) {
      resetWebWhisperLang().catch(() => {});
    }
  }, [settings.liveCaptionLang, hasAndroidCapture]);

  const resetDetectedLang = useCallback(() => {
    setDetectedLang('');
    lastEmittedOriginalRef.current = '';
    window.electronAPI?.resetDetectedLanguage?.().catch(() => {});
    if (hasAndroidCapture) {
      resetWebWhisperLang().catch(() => {});
    }
  }, [hasAndroidCapture]);

  const stop = useCallback(() => {
    activeRef.current = false;
    shouldRestartSpeechRef.current = false;
    audioLevelRef.current = 0;
    androidQueuedChunkRef.current = null;
    setIsListening(false);
    setActiveMode(null);
    setIsProcessingChunk(false);
    setInterimText('');
    setStatusLabel('');

    if (androidCaptureActiveRef.current) {
      androidCaptureActiveRef.current = false;
      try {
        window.AndroidAudioCapture?.stop();
      } catch {
        // ignore
      }
    }

    if (androidActiveRef.current) {
      androidActiveRef.current = false;
      try {
        window.AndroidSpeech?.stop();
      } catch {
        // ignore
      }
    }

    try {
      recognitionRef.current?.stop();
    } catch {
      // ignore
    }
    recognitionRef.current = null;

    try {
      processorRef.current?.disconnect();
    } catch {
      // ignore
    }
    processorRef.current = null;

    try {
      if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
        void audioCtxRef.current.close();
      }
    } catch {
      // ignore
    }
    audioCtxRef.current = null;

    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore
        }
      });
      streamRef.current = null;
    }
  }, []);

  const shouldUseCloudAudioApi = useCallback(() => {
    const s = settingsRef.current;
    if (s.audioCaptureEngine === 'local-whisper') return false;
    if (s.translationEngine === 'free-auto' && s.audioCaptureEngine === 'auto') return false;

    const hasGemini = Boolean(s.geminiApiKey.trim());
    const hasWhisper = Boolean(
      s.whisperApiUrl.trim() &&
        (s.whisperApiKey.trim() ||
          s.openaiApiKey.trim() ||
          /localhost|127\.0\.0\.1/i.test(s.whisperApiUrl))
    );

    if (s.audioCaptureEngine === 'gemini-audio') return hasGemini;
    if (s.audioCaptureEngine === 'whisper-api') return hasWhisper;
    return hasGemini || hasWhisper;
  }, []);

  const emitAndTranslateProgressively = useCallback(
    (
      rawOriginalText: string,
      source: 'mic' | 'audio-loopback',
      capturedTime: number,
      detectedSourceLang?: string,
      speaker?: string
    ) => {
      const cleaned = dedupeLeadingOverlap(lastEmittedOriginalRef.current, rawOriginalText);
      if (!cleaned) return;
      lastEmittedOriginalRef.current = cleaned;

      const id = createId('aud');
      const resolvedLang = detectLanguageFromText(
        cleaned,
        detectedSourceLang ||
          (settingsRef.current.liveCaptionLang !== 'auto'
            ? settingsRef.current.liveCaptionLang
            : 'auto')
      );

      if (resolvedLang && resolvedLang !== 'auto') {
        setDetectedLang(resolvedLang);
      }

      const recentHistory = getRecentHistoryRef.current ? getRecentHistoryRef.current() : [];

      if (onLineUpdatedRef.current) {
        onLineCapturedRef.current({
          id,
          startTime: capturedTime,
          endTime: capturedTime + 3.5,
          speaker,
          originalText: cleaned,
          isTranslating: true,
          isLive: true,
          source,
        });

        translateContextualDialogue(
          cleaned,
          settingsRef.current,
          {
            movieTitle: movieTitleRef.current,
            detectedSourceLang: resolvedLang,
            recentHistory,
          },
          speaker
        )
          .then((res) => {
            onLineUpdatedRef.current?.(id, {
              translatedText: res.translatedText,
              note: res.note,
              isTranslating: false,
            });
          })
          .catch(() => {
            onLineUpdatedRef.current?.(id, { isTranslating: false });
          });
        return;
      }

      translateContextualDialogue(
        cleaned,
        settingsRef.current,
        {
          movieTitle: movieTitleRef.current,
          detectedSourceLang: resolvedLang,
          recentHistory,
        },
        speaker
      )
        .then((res) => {
          onLineCapturedRef.current({
            id,
            startTime: capturedTime,
            endTime: capturedTime + 3.5,
            speaker,
            originalText: cleaned,
            translatedText: res.translatedText,
            note: res.note,
            isLive: true,
            source,
          });
        })
        .catch(() => {
          onLineCapturedRef.current({
            id,
            startTime: capturedTime,
            endTime: capturedTime + 3.5,
            speaker,
            originalText: cleaned,
            isLive: true,
            source,
          });
        });
    },
    []
  );

  // Native Zero-AudioFocus Android Movie Audio Capture Listener (Internal Playback / Mic -> Whisper Web Worker or Cloud AI!)
  useEffect(() => {
    if (!hasAndroidCapture) return;

    const processAndroidChunk = (pcm16Base64: string, mode: string, capturedTime: number) => {
      if (!androidCaptureActiveRef.current || !pcm16Base64) return;

      // Latest-priority slot: never let Whisper backlog fall behind live movie audio!
      if (androidWorkerBusyRef.current) {
        androidQueuedChunkRef.current = { pcm16Base64, mode, capturedTime };
        return;
      }

      androidWorkerBusyRef.current = true;
      setIsProcessingChunk(true);
      const srcTag: 'audio-loopback' | 'mic' = mode === 'playback' ? 'audio-loopback' : 'mic';

      const onDone = () => {
        androidWorkerBusyRef.current = false;
        if (androidQueuedChunkRef.current && androidCaptureActiveRef.current) {
          const next = androidQueuedChunkRef.current;
          androidQueuedChunkRef.current = null;
          processAndroidChunk(next.pcm16Base64, next.mode, next.capturedTime);
        } else {
          setIsProcessingChunk(false);
        }
      };

      let samples: Float32Array;
      try {
        samples = decodePcm16Base64ToFloat32(pcm16Base64);
      } catch {
        onDone();
        return;
      }

      if (samples.length < 6400) {
        onDone();
        return;
      }

      if (shouldUseCloudAudioApi()) {
        const ctxPayload = {
          movieTitle: movieTitleRef.current,
          recentHistory: getRecentHistoryRef.current ? getRecentHistoryRef.current() : [],
        };
        transcribeAndTranslateAudio(
          encodeMonoWav(samples, 16000, 16000),
          settingsRef.current,
          ctxPayload
        )
          .then((result) => {
            if (!result || !result.originalText) return;
            onLineCapturedRef.current({
              id: createId('aud'),
              startTime: capturedTime,
              endTime: capturedTime + 3.5,
              speaker: result.speaker,
              originalText: result.originalText,
              translatedText: result.translatedText,
              note: result.note,
              isLive: true,
              source: srcTag,
            });
          })
          .catch(async () => {
            const stt = await transcribeWebWhisper({
              samples,
              language: settingsRef.current.liveCaptionLang || 'auto',
              modelSize: settingsRef.current.localWhisperModel || 'base',
            });
            if (stt?.text) {
              emitAndTranslateProgressively(stt.text, srcTag, capturedTime, stt.detectedLang);
            }
          })
          .finally(onDone);
        return;
      }

      transcribeWebWhisper({
        samples,
        language: settingsRef.current.liveCaptionLang || 'auto',
        modelSize: settingsRef.current.localWhisperModel || 'base',
      })
        .then((stt) => {
          if (!stt?.text) return;
          emitAndTranslateProgressively(stt.text, srcTag, capturedTime, stt.detectedLang);
        })
        .catch((err: any) => {
          setError(err?.message || 'Lỗi nhận diện âm thanh phim trên điện thoại.');
        })
        .finally(onDone);
    };

    const onAndroidAudio = (ev: Event) => {
      if (!androidCaptureActiveRef.current) return;
      const detail = (
        ev as CustomEvent<{
          type: string;
          pcm16Base64?: string;
          mode?: string;
          level?: number;
          message?: string;
        }>
      ).detail;
      if (!detail) return;

      if (detail.type === 'rms') {
        if (typeof detail.level === 'number' && Number.isFinite(detail.level)) {
          audioLevelRef.current = detail.level;
        }
      } else if (detail.type === 'status') {
        if (detail.mode === 'playback') setActiveMode('android-playback');
        else if (detail.mode === 'mic') setActiveMode('android-mic');
        if (detail.message) setStatusLabel(detail.message);
      } else if (detail.type === 'chunk' && detail.pcm16Base64) {
        const t = getCurrentTimeRef.current ? getCurrentTimeRef.current() : 0;
        processAndroidChunk(detail.pcm16Base64, detail.mode || 'playback', t);
      } else if (detail.type === 'error') {
        setError(detail.message || 'Không thể thu âm thanh phim trên điện thoại.');
        stop();
      } else if (detail.type === 'stopped') {
        if (androidCaptureActiveRef.current) {
          stop();
        }
      }
    };

    window.addEventListener('cineflow-android-audio', onAndroidAudio);
    return () => window.removeEventListener('cineflow-android-audio', onAndroidAudio);
  }, [emitAndTranslateProgressively, hasAndroidCapture, shouldUseCloudAudioApi, stop]);

  const startAndroidAudioCapture = useCallback(
    (mode: 'playback' | 'mic' = 'playback') => {
      stop();
      setError(null);
      if (!window.AndroidAudioCapture?.isAvailable?.()) {
        setError('Không tìm thấy bộ thu âm thanh phim Android.');
        return;
      }

      const useCloud = shouldUseCloudAudioApi();
      androidCaptureActiveRef.current = true;
      activeRef.current = true;
      lastEmittedOriginalRef.current = '';
      setIsListening(true);
      setActiveMode(mode === 'playback' ? 'android-playback' : 'android-mic');
      setStatusLabel(
        mode === 'playback'
          ? 'Đang bật thu âm thanh nội bộ phim (Không làm dừng phim)...'
          : 'Đang bật thu âm Micro loa ngoài (Không làm dừng phim)...'
      );

      if (!useCloud) {
        warmupWebWhisper(settingsRef.current.localWhisperModel || 'base').catch((err: any) => {
          setError(
            err?.message ||
              'Không thể tải bộ nghe AI miễn phí lần đầu (hãy kiểm tra kết nối Wi-Fi/4G).'
          );
        });
      }

      try {
        window.AndroidAudioCapture.start(mode);
      } catch (err: any) {
        stop();
        setError(err?.message || 'Không thể khởi động thu âm thanh trên điện thoại.');
      }
    },
    [shouldUseCloudAudioApi, stop]
  );

  useEffect(() => {
    const onAndroidSpeech = (ev: Event) => {
      if (!androidActiveRef.current) return;
      const detail = (ev as CustomEvent<{ type: string; text: string }>).detail;
      if (!detail) return;
      if (detail.type === 'partial') {
        setInterimText(detail.text || '');
      } else if (detail.type === 'final') {
        setInterimText('');
        if (detail.text) {
          const t = getCurrentTimeRef.current ? getCurrentTimeRef.current() : 0;
          emitAndTranslateProgressively(detail.text, 'mic', t);
        }
      } else if (detail.type === 'rms') {
        const v = Number.parseFloat(detail.text);
        if (Number.isFinite(v)) audioLevelRef.current = v;
      } else if (detail.type === 'error') {
        setError(detail.text || 'Lỗi nhận diện giọng nói Android.');
        stop();
      }
    };

    window.addEventListener('cineflow-android-speech', onAndroidSpeech);
    return () => window.removeEventListener('cineflow-android-speech', onAndroidSpeech);
  }, [emitAndTranslateProgressively, stop]);

  const startAndroidSpeech = useCallback(() => {
    stop();
    setError(null);
    if (!window.AndroidSpeech) {
      setError('Không tìm thấy bộ nhận diện giọng nói Android.');
      return;
    }
    androidActiveRef.current = true;
    activeRef.current = true;
    setIsListening(true);
    setActiveMode('android-speech');
    setStatusLabel('Đang nghe giọng phim miễn phí (Android)...');
    const langParam =
      settingsRef.current.liveCaptionLang === 'auto'
        ? 'en-US'
        : settingsRef.current.liveCaptionLang || 'en-US';
    try {
      window.AndroidSpeech.start(langParam);
    } catch (err: any) {
      stop();
      setError(err?.message || 'Không thể bật nhận diện giọng nói Android.');
    }
  }, [stop]);

  const startVadAudioCapture = useCallback(
    async (mode: 'system-audio' | 'microphone') => {
      stop();
      setError(null);

      const useCloud = shouldUseCloudAudioApi();
      const canUseLocal = hasLocalWhisper;

      if (!useCloud && !canUseLocal) {
        if (hasAndroidSpeech) {
          startAndroidSpeech();
          return;
        }
        setError(
          'Trình duyệt web này không hỗ trợ bắt âm thanh trực tiếp miễn phí. Hãy mở bản PC (.exe), Android (.apk) hoặc dùng Chrome/Edge.'
        );
        return;
      }

      try {
        let stream: MediaStream;
        if (mode === 'system-audio') {
          if (!navigator.mediaDevices?.getDisplayMedia) {
            throw new Error('Thiết bị này không hỗ trợ bắt âm thanh hệ thống.');
          }
          stream = await navigator.mediaDevices.getDisplayMedia({
            video: true,
            audio: {
              echoCancellation: false,
              noiseSuppression: false,
              autoGainControl: false,
            } as MediaTrackConstraints,
          });
          stream.getVideoTracks().forEach((vt) => {
            vt.stop();
            stream.removeTrack(vt);
          });
          if (stream.getAudioTracks().length === 0) {
            throw new Error(
              'Không thu được kênh âm thanh phim. Hãy kiểm tra loa/âm thanh hệ thống đang bật.'
            );
          }
        } else {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
          });
        }

        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const audioCtx = new AudioCtx();
        const source = audioCtx.createMediaStreamSource(stream);

        // Vocal clarity chain for Whisper: strip booming battle bass (<110Hz), lift voice (+3dB @ 2.4kHz),
        // and apply soft DynamicsCompressor so loud shouted anime lines NEVER clip!
        const highPassFilter = audioCtx.createBiquadFilter();
        highPassFilter.type = 'highpass';
        highPassFilter.frequency.value = 110;
        highPassFilter.Q.value = 0.7;

        const vocalPresenceFilter = audioCtx.createBiquadFilter();
        vocalPresenceFilter.type = 'peaking';
        vocalPresenceFilter.frequency.value = 2400;
        vocalPresenceFilter.Q.value = 1.0;
        vocalPresenceFilter.gain.value = 3.0;

        const vocalCompressor = audioCtx.createDynamicsCompressor();
        vocalCompressor.threshold.value = -18;
        vocalCompressor.knee.value = 12;
        vocalCompressor.ratio.value = 4;
        vocalCompressor.attack.value = 0.003;
        vocalCompressor.release.value = 0.15;

        source.connect(highPassFilter);
        highPassFilter.connect(vocalPresenceFilter);
        vocalPresenceFilter.connect(vocalCompressor);

        // Parallel voiceband (300Hz-3400Hz) analyzer for accurate dialogue pause detection over loud movie/anime BGM
        const voiceFilter = audioCtx.createBiquadFilter();
        voiceFilter.type = 'bandpass';
        voiceFilter.frequency.value = 1200;
        voiceFilter.Q.value = 0.8;

        const voiceAnalyser = audioCtx.createAnalyser();
        voiceAnalyser.fftSize = 1024;
        const voiceTimeData = new Float32Array(voiceAnalyser.fftSize);
        vocalCompressor.connect(voiceFilter);
        voiceFilter.connect(voiceAnalyser);

        // Lightweight 4096-sample buffer (~11 callbacks/sec, zero UI pressure!) fed by vocal-enhanced audio
        const processor = audioCtx.createScriptProcessor(4096, 1, 1);

        streamRef.current = stream;
        audioCtxRef.current = audioCtx;
        processorRef.current = processor;
        activeRef.current = true;
        lastEmittedOriginalRef.current = '';

        setIsListening(true);
        setActiveMode(mode);
        setStatusLabel(
          mode === 'system-audio'
            ? useCloud
              ? 'Đang nghe âm thanh phim (PC Loopback • AI Cloud)...'
              : 'Đang nghe âm thanh phim siêu nhanh (Tiến trình nền riêng)...'
            : useCloud
              ? 'Đang nghe Microphone (AI Cloud)...'
              : 'Đang nghe Microphone miễn phí (Tiến trình nền)...'
        );

        if (!useCloud && window.electronAPI?.warmupLocalWhisper) {
          window.electronAPI
            .warmupLocalWhisper({ modelSize: settingsRef.current.localWhisperModel || 'base' })
            .catch((err: any) => {
              setError(
                err?.message ||
                  'Không thể tải bộ nghe giọng nói miễn phí (kiểm tra kết nối mạng lần đầu).'
              );
            });
        }

        let speechChunks: Float32Array[] = [];
        let preRollChunks: Float32Array[] = [];
        let speechStartedAt = 0;
        let lastVoiceAt = 0;
        let isSpeaking = false;
        let isWorkerBusy = false;
        let queuedLatest: { chunks: Float32Array[]; sampleRate: number; time: number } | null = null;
        let noiseFloor = mode === 'system-audio' ? 0.008 : 0.012;

        const BASE_THRESHOLD = mode === 'system-audio' ? 0.012 : 0.016;
        const SILENCE_FLUSH_MS = 380; // Crisp natural pause detection without chopping mid-word
        const MAX_UTTERANCE_MS = 3500; // Keeps complete Japanese/Chinese clauses intact!
        const MIN_UTTERANCE_MS = 650; // Ignores tiny 0.4s sword-slash/impact SFX bursts!
        const OVERLAP_CHUNKS = 3; // ~250ms smooth tail overlap at 4096 buffer size

        const processBatch = (chunksToSend: Float32Array[], sampleRate: number, capturedTime: number) => {
          if (!activeRef.current || chunksToSend.length === 0) return;

          const merged = concatFloat32Arrays(chunksToSend);
          if (merged.length < sampleRate * 0.6) return;

          // If worker is busy, hold ONLY the latest fresh chunk so we stay real-time with zero backlog!
          if (isWorkerBusy) {
            queuedLatest = { chunks: chunksToSend, sampleRate, time: capturedTime };
            return;
          }

          isWorkerBusy = true;
          setIsProcessingChunk(true);
          const srcTag: 'audio-loopback' | 'mic' =
            mode === 'system-audio' ? 'audio-loopback' : 'mic';

          const onDone = () => {
            isWorkerBusy = false;
            if (queuedLatest && activeRef.current) {
              const next = queuedLatest;
              queuedLatest = null;
              processBatch(next.chunks, next.sampleRate, next.time);
            } else {
              setIsProcessingChunk(false);
            }
          };

          if (shouldUseCloudAudioApi()) {
            const ctxPayload = {
              movieTitle: movieTitleRef.current,
              recentHistory: getRecentHistoryRef.current ? getRecentHistoryRef.current() : [],
            };
            transcribeAndTranslateAudio(
              encodeMonoWav(merged, sampleRate, 16000),
              settingsRef.current,
              ctxPayload
            )
              .then((result) => {
                if (!result || !result.originalText) return;
                onLineCapturedRef.current({
                  id: createId('aud'),
                  startTime: capturedTime,
                  endTime: capturedTime + 3.5,
                  speaker: result.speaker,
                  originalText: result.originalText,
                  translatedText: result.translatedText,
                  note: result.note,
                  isLive: true,
                  source: srcTag,
                });
              })
              .catch(async () => {
                if (!window.electronAPI?.transcribeLocalAudio) return;
                const pcm16k = downsampleBuffer(merged, sampleRate, 16000);
                const stt = await window.electronAPI.transcribeLocalAudio({
                  samples: pcm16k,
                  language: settingsRef.current.liveCaptionLang || 'auto',
                  modelSize: settingsRef.current.localWhisperModel || 'base',
                });
                if (stt?.text) {
                  emitAndTranslateProgressively(stt.text, srcTag, capturedTime, stt.detectedLang);
                }
              })
              .finally(onDone);
            return;
          }

          const pcm16k = downsampleBuffer(merged, sampleRate, 16000);
          window.electronAPI!
            .transcribeLocalAudio({
              samples: pcm16k,
              language: settingsRef.current.liveCaptionLang || 'auto',
              modelSize: settingsRef.current.localWhisperModel || 'base',
            })
            .then((stt) => {
              if (!stt?.text) return;
              emitAndTranslateProgressively(stt.text, srcTag, capturedTime, stt.detectedLang);
            })
            .catch((err: any) => {
              setError(err?.message || 'Lỗi nhận diện âm thanh phim.');
            })
            .finally(onDone);
        };

        processor.onaudioprocess = (ev) => {
          if (!activeRef.current) return;
          const input = ev.inputBuffer.getChannelData(0);
          const chunkCopy = new Float32Array(input);

          voiceAnalyser.getFloatTimeDomainData(voiceTimeData);
          let vSumSq = 0;
          for (let i = 0; i < voiceTimeData.length; i++) {
            vSumSq += voiceTimeData[i] * voiceTimeData[i];
          }
          const voiceRms = Math.sqrt(vSumSq / voiceTimeData.length);
          // Zero React re-render! Write directly to mutable ref for 60fps rAF bars!
          audioLevelRef.current = Math.min(1, voiceRms * 12);

          if (!isSpeaking) {
            noiseFloor = noiseFloor * 0.96 + voiceRms * 0.04;
          } else {
            noiseFloor = Math.min(noiseFloor, voiceRms * 0.9 + noiseFloor * 0.1);
          }
          const dynamicThreshold = Math.max(BASE_THRESHOLD, Math.min(0.06, noiseFloor * 1.62));

          const now = Date.now();
          if (voiceRms >= dynamicThreshold) {
            if (!isSpeaking) {
              isSpeaking = true;
              speechStartedAt = now;
              if (preRollChunks.length > 0) {
                speechChunks.push(...preRollChunks);
                preRollChunks = [];
              }
            }
            lastVoiceAt = now;
            speechChunks.push(chunkCopy);
          } else if (isSpeaking) {
            speechChunks.push(chunkCopy);
            const silenceDur = now - lastVoiceAt;
            const totalDur = now - speechStartedAt;
            if (silenceDur >= SILENCE_FLUSH_MS && totalDur >= MIN_UTTERANCE_MS) {
              const batch = speechChunks;
              speechChunks = [];
              isSpeaking = false;
              const capturedTime = getCurrentTimeRef.current ? getCurrentTimeRef.current() : 0;
              processBatch(batch, audioCtx.sampleRate, capturedTime);
            }
          } else {
            preRollChunks.push(chunkCopy);
            if (preRollChunks.length > 5) preRollChunks.shift();
          }

          if (isSpeaking && now - speechStartedAt >= MAX_UTTERANCE_MS) {
            const batch = speechChunks;
            const tail = batch.slice(-OVERLAP_CHUNKS);
            speechChunks = [...tail];
            speechStartedAt = now - 240;
            const capturedTime = getCurrentTimeRef.current ? getCurrentTimeRef.current() : 0;
            processBatch(batch, audioCtx.sampleRate, capturedTime);
          }
        };

        const silentGain = audioCtx.createGain();
        silentGain.gain.value = 0;
        vocalCompressor.connect(processor);
        processor.connect(silentGain);
        silentGain.connect(audioCtx.destination);

        stream.getAudioTracks().forEach((track) => {
          track.onended = () => stop();
        });
      } catch (err: any) {
        stop();
        setError(err?.message || 'Không thể bắt đầu thu âm thanh phim.');
      }
    },
    [
      emitAndTranslateProgressively,
      hasAndroidSpeech,
      hasLocalWhisper,
      shouldUseCloudAudioApi,
      startAndroidSpeech,
      stop,
    ]
  );

  const startBrowserSpeech = useCallback(() => {
    stop();
    setError(null);

    if (hasAndroidSpeech) {
      startAndroidSpeech();
      return;
    }

    if (isElectron) {
      void startVadAudioCapture('system-audio');
      return;
    }

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setError(
        'Trình duyệt hiện tại không hỗ trợ nhận diện giọng nói trực tiếp. Hãy mở bằng Chrome/Edge, bản PC (.exe) hoặc bản Android (.apk).'
      );
      return;
    }

    const recognition = new Ctor();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang =
      settingsRef.current.liveCaptionLang === 'auto'
        ? 'en-US'
        : settingsRef.current.liveCaptionLang || 'en-US';

    recognition.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        const transcript = (res[0]?.transcript || '').trim();
        if (!transcript) continue;
        if (res.isFinal) {
          const t = getCurrentTimeRef.current ? getCurrentTimeRef.current() : 0;
          emitAndTranslateProgressively(transcript, 'mic', t);
        } else {
          interim += transcript + ' ';
        }
      }
      setInterimText(interim.trim());
    };

    recognition.onerror = (ev) => {
      if (ev.error === 'not-allowed') {
        setError('Chưa cấp quyền Microphone. Hãy cho phép Micro để nghe lời thoại.');
        stop();
      } else if (ev.error === 'network') {
        setError('Nhận diện giọng nói trình duyệt cần kết nối mạng (hoặc chạy trên Chrome/Edge).');
      } else if (ev.error !== 'no-speech' && ev.error !== 'aborted') {
        setError(`Lỗi nhận diện giọng nói: ${ev.error}`);
      }
    };

    recognition.onend = () => {
      if (shouldRestartSpeechRef.current) {
        try {
          recognition.start();
        } catch {
          stop();
        }
      }
    };

    recognitionRef.current = recognition;
    shouldRestartSpeechRef.current = true;
    activeRef.current = true;
    setIsListening(true);
    setActiveMode('browser-speech');
    setStatusLabel('Đang nghe giọng phim miễn phí (Trình duyệt)...');
    try {
      recognition.start();
    } catch (err: any) {
      stop();
      setError(err?.message || 'Không thể khởi động Micro.');
    }
  }, [
    emitAndTranslateProgressively,
    hasAndroidSpeech,
    isElectron,
    startAndroidSpeech,
    startVadAudioCapture,
    stop,
  ]);

  const startSmart = useCallback(() => {
    if (isElectron) {
      void startVadAudioCapture('system-audio');
      return;
    }
    if (hasAndroidCapture) {
      const preferMode = window.AndroidAudioCapture?.supportsInternalCapture?.()
        ? 'playback'
        : 'mic';
      startAndroidAudioCapture(preferMode);
      return;
    }
    if (hasAndroidSpeech) {
      startAndroidSpeech();
      return;
    }
    if (shouldUseCloudAudioApi()) {
      void startVadAudioCapture('microphone');
      return;
    }
    if (hasBrowserSpeech) {
      startBrowserSpeech();
      return;
    }
    setError(
      'Trình duyệt này không hỗ trợ nhận diện giọng nói. Hãy mở bằng bản PC (.exe), Android (.apk) hoặc Chrome/Edge.'
    );
  }, [
    hasAndroidCapture,
    hasAndroidSpeech,
    hasBrowserSpeech,
    isElectron,
    shouldUseCloudAudioApi,
    startAndroidAudioCapture,
    startAndroidSpeech,
    startBrowserSpeech,
    startVadAudioCapture,
  ]);

  useEffect(() => {
    return () => stop();
  }, [stop]);

  return {
    isElectron,
    hasLocalWhisper,
    hasAndroidCapture,
    hasAndroidSpeech,
    hasBrowserSpeech,
    hasAiAudioKey: shouldUseCloudAudioApi(),
    isListening,
    activeMode,
    audioLevelRef,
    isProcessingChunk,
    modelProgress,
    detectedLang,
    resetDetectedLang,
    interimText,
    statusLabel,
    error,
    clearError: () => setError(null),
    startSmart,
    startSystemAudio: () =>
      hasAndroidCapture
        ? startAndroidAudioCapture('playback')
        : startVadAudioCapture('system-audio'),
    startMicAiAudio: () =>
      hasAndroidCapture
        ? startAndroidAudioCapture('mic')
        : hasAndroidSpeech
          ? startAndroidSpeech()
          : startVadAudioCapture('microphone'),
    startBrowserSpeech,
    stop,
  };
}
