import { useCallback, useEffect, useRef, useState } from 'react';
import type { AppSettings, DialogueLine, LocalWhisperProgress } from '../types';
import {
  concatFloat32Arrays,
  downsampleBuffer,
  encodeMonoWav,
} from '../utils/audioWavEncoder';
import {
  transcribeAndTranslateAudio,
  transcribeAndTranslateLocalPcm,
  translateContextualDialogue,
} from '../utils/translator';
import { createId } from '../utils/mediaUtils';

export type AudioInputMode =
  | 'system-audio'
  | 'microphone'
  | 'android-speech'
  | 'browser-speech';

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
}

/**
 * 100% Free-First Real-Time Movie Audio Capture & Translator (ZERO API KEY REQUIRED!):
 * 1. PC Desktop (.exe / Electron):
 *    Captures pristine movie audio directly via Windows WASAPI Loopback (or Mic) ->
 *    Web Audio VAD -> Built-in Free Local Offline Whisper AI (no API key!) + Free Translator!
 *    (Optionally uses Gemini Audio / Whisper API only if user explicitly configured one.)
 * 2. Mobile Android (.apk / Capacitor):
 *    Uses native Android OS SpeechRecognizer bridge (window.AndroidSpeech) — 100% free, zero API key!
 * 3. Web Browser (Chrome/Edge):
 *    Uses free Browser Web Speech API — zero API key!
 */
export function useMovieAudioTranslator({
  settings,
  movieTitle,
  getCurrentTime,
  getRecentHistory,
  onLineCaptured,
}: UseMovieAudioTranslatorOptions) {
  const isElectron = Boolean(window.electronAPI?.isElectron);
  const hasLocalWhisper = Boolean(window.electronAPI?.transcribeLocalAudio);
  const hasAndroidSpeech = Boolean(window.AndroidSpeech);
  const hasBrowserSpeech = Boolean(getSpeechRecognitionCtor()) && !isElectron;

  const [isListening, setIsListening] = useState(false);
  const [activeMode, setActiveMode] = useState<AudioInputMode | null>(null);
  const [audioLevel, setAudioLevel] = useState(0); // 0..1 visual meter
  const [isProcessingChunk, setIsProcessingChunk] = useState(false);
  const [modelProgress, setModelProgress] = useState<LocalWhisperProgress | null>(null);
  const [interimText, setInterimText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [statusLabel, setStatusLabel] = useState<string>('');

  const settingsRef = useRef(settings);
  const movieTitleRef = useRef(movieTitle);
  const onLineCapturedRef = useRef(onLineCaptured);
  const getCurrentTimeRef = useRef(getCurrentTime);
  const getRecentHistoryRef = useRef(getRecentHistory);

  settingsRef.current = settings;
  movieTitleRef.current = movieTitle;
  onLineCapturedRef.current = onLineCaptured;
  getCurrentTimeRef.current = getCurrentTime;
  getRecentHistoryRef.current = getRecentHistory;

  // Cleanup refs
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const shouldRestartSpeechRef = useRef(false);
  const activeRef = useRef(false);
  const androidActiveRef = useRef(false);

  // Subscribe to Electron local Whisper model download progress (first-time setup only)
  useEffect(() => {
    if (!window.electronAPI?.onLocalWhisperProgress) return;
    return window.electronAPI.onLocalWhisperProgress((info) => {
      if (info.status === 'ready') {
        setModelProgress(null);
      } else {
        setModelProgress(info);
      }
    });
  }, []);

  const stop = useCallback(() => {
    activeRef.current = false;
    shouldRestartSpeechRef.current = false;
    setIsListening(false);
    setActiveMode(null);
    setAudioLevel(0);
    setInterimText('');
    setStatusLabel('');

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

  // Determine whether user explicitly configured a cloud audio API AND wants to use it
  const shouldUseCloudAudioApi = useCallback(() => {
    const s = settingsRef.current;
    // If user chose Free Translation mode or explicitly Local Whisper -> ALWAYS stay 100% Free!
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

  const handleRecognizedPhrase = useCallback((transcript: string, source: 'mic' | 'audio-loopback') => {
    const cleaned = transcript.trim();
    if (!cleaned) return;
    const capturedTime = getCurrentTimeRef.current ? getCurrentTimeRef.current() : 0;
    const id = createId('sp');

    translateContextualDialogue(cleaned, settingsRef.current, {
      movieTitle: movieTitleRef.current,
      recentHistory: getRecentHistoryRef.current ? getRecentHistoryRef.current() : [],
    })
      .then((translated) => {
        onLineCapturedRef.current({
          id,
          startTime: capturedTime,
          endTime: capturedTime + 4,
          originalText: cleaned,
          translatedText: translated.translatedText,
          note: translated.note,
          isLive: true,
          source,
        });
      })
      .catch(() => {
        onLineCapturedRef.current({
          id,
          startTime: capturedTime,
          endTime: capturedTime + 4,
          originalText: cleaned,
          isLive: true,
          source,
        });
      });
  }, []);

  // Listen to native Android SpeechRecognizer events when running inside CineFlow Android APK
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
          handleRecognizedPhrase(detail.text, 'mic');
        }
      } else if (detail.type === 'rms') {
        const v = Number.parseFloat(detail.text);
        if (Number.isFinite(v)) setAudioLevel(v);
      } else if (detail.type === 'error') {
        setError(detail.text || 'Lỗi nhận diện giọng nói Android.');
        stop();
      }
    };

    window.addEventListener('cineflow-android-speech', onAndroidSpeech);
    return () => window.removeEventListener('cineflow-android-speech', onAndroidSpeech);
  }, [handleRecognizedPhrase, stop]);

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
    try {
      window.AndroidSpeech.start(settingsRef.current.liveCaptionLang || 'en-US');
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
        // Fallback to native Android or Browser speech cleanly without asking for API keys!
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
          // Drop video tracks immediately — keep ONLY pristine movie audio!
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
        const processor = audioCtx.createScriptProcessor(4096, 1, 1);

        streamRef.current = stream;
        audioCtxRef.current = audioCtx;
        processorRef.current = processor;
        activeRef.current = true;

        setIsListening(true);
        setActiveMode(mode);
        setStatusLabel(
          mode === 'system-audio'
            ? useCloud
              ? 'Đang nghe âm thanh phim (PC Loopback • AI Cloud)...'
              : 'Đang nghe âm thanh phim miễn phí (PC Loopback • Không cần API)...'
            : useCloud
              ? 'Đang nghe Microphone (AI Cloud)...'
              : 'Đang nghe Microphone miễn phí (Whisper Cục Bộ)...'
        );

        // Pre-warm free local Whisper model immediately so user sees first-time download progress right away!
        if (!useCloud && window.electronAPI?.warmupLocalWhisper) {
          window.electronAPI
            .warmupLocalWhisper({ modelSize: settingsRef.current.localWhisperModel || 'tiny' })
            .catch((err: any) => {
              setError(
                err?.message ||
                  'Không thể tải bộ nghe giọng nói miễn phí (kiểm tra kết nối mạng lần đầu).'
              );
            });
        }

        let speechChunks: Float32Array[] = [];
        let speechStartedAt = 0;
        let lastVoiceAt = 0;
        let isSpeaking = false;
        let pendingJobs = 0;

        const SPEECH_RMS_THRESHOLD = mode === 'system-audio' ? 0.011 : 0.018;
        const SILENCE_FLUSH_MS = 700;
        const MAX_UTTERANCE_MS = 5800;
        const MIN_UTTERANCE_MS = 850;

        const flushUtterance = (chunksToSend: Float32Array[], sampleRate: number) => {
          if (!activeRef.current || chunksToSend.length === 0) return;
          if (pendingJobs >= 2) return;

          const merged = concatFloat32Arrays(chunksToSend);
          if (merged.length < sampleRate * 0.6) return;

          const capturedTime = getCurrentTimeRef.current ? getCurrentTimeRef.current() : 0;
          const ctxPayload = {
            movieTitle: movieTitleRef.current,
            recentHistory: getRecentHistoryRef.current ? getRecentHistoryRef.current() : [],
          };

          pendingJobs++;
          setIsProcessingChunk(true);

          const task = shouldUseCloudAudioApi()
            ? transcribeAndTranslateAudio(
                encodeMonoWav(merged, sampleRate, 16000),
                settingsRef.current,
                ctxPayload
              ).catch((cloudErr) => {
                // Graceful fallback to Free Local Whisper if cloud API fails!
                if (hasLocalWhisper) {
                  const pcm16k = downsampleBuffer(merged, sampleRate, 16000);
                  return transcribeAndTranslateLocalPcm(pcm16k, settingsRef.current, ctxPayload);
                }
                throw cloudErr;
              })
            : transcribeAndTranslateLocalPcm(
                downsampleBuffer(merged, sampleRate, 16000),
                settingsRef.current,
                ctxPayload
              );

          task
            .then((result) => {
              if (!result || !result.originalText) return;
              onLineCapturedRef.current({
                id: createId('aud'),
                startTime: capturedTime,
                endTime: capturedTime + 4,
                speaker: result.speaker,
                originalText: result.originalText,
                translatedText: result.translatedText,
                note: result.note,
                isLive: true,
                source: mode === 'system-audio' ? 'audio-loopback' : 'mic',
              });
            })
            .catch((err: any) => {
              setError(err?.message || 'Lỗi nhận diện âm thanh phim.');
            })
            .finally(() => {
              pendingJobs = Math.max(0, pendingJobs - 1);
              if (pendingJobs === 0) setIsProcessingChunk(false);
            });
        };

        processor.onaudioprocess = (ev) => {
          if (!activeRef.current) return;
          const input = ev.inputBuffer.getChannelData(0);

          let sumSq = 0;
          for (let i = 0; i < input.length; i++) {
            sumSq += input[i] * input[i];
          }
          const rms = Math.sqrt(sumSq / input.length);
          const meter = Math.min(1, rms * 10);
          setAudioLevel(meter);

          const now = Date.now();
          if (rms >= SPEECH_RMS_THRESHOLD) {
            if (!isSpeaking) {
              isSpeaking = true;
              speechStartedAt = now;
            }
            lastVoiceAt = now;
            speechChunks.push(new Float32Array(input));
          } else if (isSpeaking) {
            speechChunks.push(new Float32Array(input));
            const silenceDur = now - lastVoiceAt;
            const totalDur = now - speechStartedAt;
            if (silenceDur >= SILENCE_FLUSH_MS && totalDur >= MIN_UTTERANCE_MS) {
              const batch = speechChunks;
              speechChunks = [];
              isSpeaking = false;
              flushUtterance(batch, audioCtx.sampleRate);
            }
          }

          if (isSpeaking && now - speechStartedAt >= MAX_UTTERANCE_MS) {
            const batch = speechChunks;
            speechChunks = [];
            speechStartedAt = now;
            flushUtterance(batch, audioCtx.sampleRate);
          }
        };

        // Connect through muted GainNode so movie audio never echoes/doubles
        const silentGain = audioCtx.createGain();
        silentGain.gain.value = 0;
        source.connect(processor);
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
    [hasAndroidSpeech, hasLocalWhisper, shouldUseCloudAudioApi, startAndroidSpeech, stop]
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
    recognition.lang = settingsRef.current.liveCaptionLang || 'en-US';

    recognition.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        const transcript = (res[0]?.transcript || '').trim();
        if (!transcript) continue;
        if (res.isFinal) {
          handleRecognizedPhrase(transcript, 'mic');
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
  }, [hasAndroidSpeech, handleRecognizedPhrase, isElectron, startAndroidSpeech, startVadAudioCapture, stop]);

  // Smart default start: 100% Free-First on PC (.exe), Android (.apk), and Web!
  const startSmart = useCallback(() => {
    if (isElectron) {
      void startVadAudioCapture('system-audio');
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
    hasAndroidSpeech,
    hasBrowserSpeech,
    isElectron,
    shouldUseCloudAudioApi,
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
    hasAndroidSpeech,
    hasBrowserSpeech,
    hasAiAudioKey: shouldUseCloudAudioApi(),
    isListening,
    activeMode,
    audioLevel,
    isProcessingChunk,
    modelProgress,
    interimText,
    statusLabel,
    error,
    clearError: () => setError(null),
    startSmart,
    startSystemAudio: () => startVadAudioCapture('system-audio'),
    startMicAiAudio: () =>
      hasAndroidSpeech ? startAndroidSpeech() : startVadAudioCapture('microphone'),
    startBrowserSpeech,
    stop,
  };
}
