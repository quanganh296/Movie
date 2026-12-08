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
  onLineUpdated?: (lineId: string, patch: Partial<DialogueLine>) => void;
}

/**
 * Low-Latency Free-First Real-Time Movie Audio Capture & Translator (ZERO API KEY REQUIRED!):
 * - PC Desktop (.exe / Electron):
 *   Windows WASAPI Loopback -> Bandpass Voice-Only Adaptive VAD (ignores movie BGM!) ->
 *   3s max chunk w/ 300ms tail overlap -> Single-Pass INT8 Local Whisper w/ True 99-Lang Auto-Detect ->
 *   Instant progressive display + Context-Aware Multi-Pool Free Translation!
 * - Mobile Android (.apk / Capacitor):
 *   Native Android OS SpeechRecognizer bridge (window.AndroidSpeech) — 100% free!
 * - Web Browser (Chrome/Edge):
 *   Free Browser Web Speech API!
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
  const hasAndroidSpeech = Boolean(window.AndroidSpeech);
  const hasBrowserSpeech = Boolean(getSpeechRecognitionCtor()) && !isElectron;

  const [isListening, setIsListening] = useState(false);
  const [activeMode, setActiveMode] = useState<AudioInputMode | null>(null);
  const [audioLevel, setAudioLevel] = useState(0);
  const [isProcessingChunk, setIsProcessingChunk] = useState(false);
  const [modelProgress, setModelProgress] = useState<LocalWhisperProgress | null>(null);
  const [detectedLang, setDetectedLang] = useState<string>('');
  const [interimText, setInterimText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [statusLabel, setStatusLabel] = useState<string>('');

  const settingsRef = useRef(settings);
  const movieTitleRef = useRef(movieTitle);
  const onLineCapturedRef = useRef(onLineCaptured);
  const onLineUpdatedRef = useRef(onLineUpdated);
  const getCurrentTimeRef = useRef(getCurrentTime);
  const getRecentHistoryRef = useRef(getRecentHistory);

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

  // Subscribe to Electron local Whisper model download progress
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

  // Reset sticky auto-detected language when user explicitly switches language setting
  useEffect(() => {
    if (settings.liveCaptionLang !== 'auto') {
      setDetectedLang('');
    }
    window.electronAPI?.resetDetectedLanguage?.().catch(() => {});
  }, [settings.liveCaptionLang]);

  const resetDetectedLang = useCallback(() => {
    setDetectedLang('');
    window.electronAPI?.resetDetectedLanguage?.().catch(() => {});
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

  // Emit original dialogue IMMEDIATELY and update translation asynchronously for lowest perceived latency
  const emitAndTranslateProgressively = useCallback(
    (
      originalText: string,
      source: 'mic' | 'audio-loopback',
      capturedTime: number,
      detectedSourceLang?: string,
      speaker?: string
    ) => {
      const cleaned = originalText.trim();
      if (!cleaned) return;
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
        // Progressive 2-step emit: show original immediately, fill translation in ~200ms!
        onLineCapturedRef.current({
          id,
          startTime: capturedTime,
          endTime: capturedTime + 4,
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

      // Single-callback fallback (for CinemaPlayerView liveCaption)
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
            endTime: capturedTime + 4,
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
            endTime: capturedTime + 4,
            speaker,
            originalText: cleaned,
            isLive: true,
            source,
          });
        });
    },
    []
  );

  // Listen to native Android SpeechRecognizer events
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
        if (Number.isFinite(v)) setAudioLevel(v);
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

        // Parallel voiceband (300Hz-3400Hz) analyzer so VAD detects dialogue pauses cleanly over movie BGM!
        const voiceFilter = audioCtx.createBiquadFilter();
        voiceFilter.type = 'bandpass';
        voiceFilter.frequency.value = 1200;
        voiceFilter.Q.value = 0.75;

        const voiceAnalyser = audioCtx.createAnalyser();
        voiceAnalyser.fftSize = 1024;
        const voiceTimeData = new Float32Array(voiceAnalyser.fftSize);
        source.connect(voiceFilter);
        voiceFilter.connect(voiceAnalyser);

        // Raw clean PCM capture processor (2048 samples ≈ 42ms frame granularity for ultra-low latency!)
        const processor = audioCtx.createScriptProcessor(2048, 1, 1);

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
              : 'Đang nghe âm thanh phim miễn phí (PC Loopback • Trễ thấp)...'
            : useCloud
              ? 'Đang nghe Microphone (AI Cloud)...'
              : 'Đang nghe Microphone miễn phí (Whisper Cục Bộ)...'
        );

        // Pre-warm local Whisper immediately so first-time download starts right away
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
        let preRollChunks: Float32Array[] = []; // ~200ms pre-roll so first syllable is never clipped!
        let speechStartedAt = 0;
        let lastVoiceAt = 0;
        let isSpeaking = false;
        let pendingJobs = 0;
        let noiseFloor = mode === 'system-audio' ? 0.008 : 0.012;

        const BASE_THRESHOLD = mode === 'system-audio' ? 0.01 : 0.015;
        const SILENCE_FLUSH_MS = 360; // Snappy pause detection!
        const MAX_UTTERANCE_MS = 3000; // Max 3.0s window -> cuts lag in half!
        const MIN_UTTERANCE_MS = 480;
        const OVERLAP_CHUNKS = 6; // ~250ms overlap carried into next chunk on max-length flush

        const flushUtterance = (chunksToSend: Float32Array[], sampleRate: number) => {
          if (!activeRef.current || chunksToSend.length === 0) return;
          if (pendingJobs >= 2) return;

          const merged = concatFloat32Arrays(chunksToSend);
          if (merged.length < sampleRate * 0.45) return;

          const capturedTime = getCurrentTimeRef.current ? getCurrentTimeRef.current() : 0;
          const srcTag: 'audio-loopback' | 'mic' =
            mode === 'system-audio' ? 'audio-loopback' : 'mic';

          pendingJobs++;
          setIsProcessingChunk(true);

          const finish = () => {
            pendingJobs = Math.max(0, pendingJobs - 1);
            if (pendingJobs === 0) setIsProcessingChunk(false);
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
                  endTime: capturedTime + 4,
                  speaker: result.speaker,
                  originalText: result.originalText,
                  translatedText: result.translatedText,
                  note: result.note,
                  isLive: true,
                  source: srcTag,
                });
              })
              .catch(async () => {
                // Fallback to free local Whisper seamlessly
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
              .finally(finish);
            return;
          }

          // 100% Free Local Whisper (PC Desktop) with progressive display!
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
            .finally(finish);
        };

        processor.onaudioprocess = (ev) => {
          if (!activeRef.current) return;
          const input = ev.inputBuffer.getChannelData(0);
          const chunkCopy = new Float32Array(input);

          // Measure voiceband RMS (filtered 300-3400Hz) for smart BGM-resistant VAD!
          voiceAnalyser.getFloatTimeDomainData(voiceTimeData);
          let vSumSq = 0;
          for (let i = 0; i < voiceTimeData.length; i++) {
            vSumSq += voiceTimeData[i] * voiceTimeData[i];
          }
          const voiceRms = Math.sqrt(vSumSq / voiceTimeData.length);
          setAudioLevel(Math.min(1, voiceRms * 12));

          // Adaptive background noise floor (tracks steady movie BGM slowly)
          if (!isSpeaking) {
            noiseFloor = noiseFloor * 0.96 + voiceRms * 0.04;
          } else {
            noiseFloor = Math.min(noiseFloor, voiceRms * 0.9 + noiseFloor * 0.1);
          }
          const dynamicThreshold = Math.max(BASE_THRESHOLD, Math.min(0.06, noiseFloor * 1.65));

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
              flushUtterance(batch, audioCtx.sampleRate);
            }
          } else {
            preRollChunks.push(chunkCopy);
            if (preRollChunks.length > 5) preRollChunks.shift();
          }

          // Force snappy flush every 3.0s during continuous dialogue, keeping 250ms tail overlap!
          if (isSpeaking && now - speechStartedAt >= MAX_UTTERANCE_MS) {
            const batch = speechChunks;
            const tail = batch.slice(-OVERLAP_CHUNKS);
            speechChunks = [...tail];
            speechStartedAt = now - 250;
            flushUtterance(batch, audioCtx.sampleRate);
          }
        };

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
    detectedLang,
    resetDetectedLang,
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
