import { useCallback, useEffect, useRef, useState } from 'react';
import type { AppSettings, DialogueLine, OcrBoxRatio, OcrProgress } from '../types';
import { createId } from '../utils/mediaUtils';
import {
  detectLanguageFromText,
  ocrAndTranslateImageWithGemini,
  translateContextualDialogue,
} from '../utils/translator';

const STORAGE_KEY_BOX = 'cineflow_ocr_box_v1';

const DEFAULT_OCR_BOX: OcrBoxRatio = {
  left: 0.08,
  top: 0.72,
  width: 0.84,
  height: 0.22,
};

function loadSavedBox(): OcrBoxRatio {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_BOX);
    if (!raw) return DEFAULT_OCR_BOX;
    const parsed = JSON.parse(raw);
    if (
      typeof parsed?.left === 'number' &&
      typeof parsed?.top === 'number' &&
      typeof parsed?.width === 'number' &&
      typeof parsed?.height === 'number'
    ) {
      return clampBox(parsed);
    }
  } catch {
    // ignore
  }
  return DEFAULT_OCR_BOX;
}

export function clampBox(b: OcrBoxRatio): OcrBoxRatio {
  const width = Math.max(0.16, Math.min(0.98, b.width));
  const height = Math.max(0.08, Math.min(0.65, b.height));
  const left = Math.max(0.01, Math.min(0.99 - width, b.left));
  const top = Math.max(0.02, Math.min(0.98 - height, b.top));
  return {
    left: Number(left.toFixed(3)),
    top: Number(top.toFixed(3)),
    width: Number(width.toFixed(3)),
    height: Number(height.toFixed(3)),
  };
}

function normalizeForSimilarity(s: string): string {
  return s
    .toLowerCase()
    .replace(/[\s.,!?;:'"()\[\]{}\-—…！？。、・「」『』]+/g, '')
    .trim();
}

function isSimilarSubtitle(a: string, b: string): boolean {
  const na = normalizeForSimilarity(a);
  const nb = normalizeForSimilarity(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (na.length >= 4 && nb.length >= 4 && (na.includes(nb) || nb.includes(na))) {
    const ratio = Math.min(na.length, nb.length) / Math.max(na.length, nb.length);
    if (ratio >= 0.78) return true;
  }

  // Character bigram Dice similarity (fast & works accurately for Japanese/Chinese/Korean/Latin!)
  if (na.length < 2 || nb.length < 2) return na === nb;
  const bigramsA = new Map<string, number>();
  for (let i = 0; i < na.length - 1; i++) {
    const bg = na.slice(i, i + 2);
    bigramsA.set(bg, (bigramsA.get(bg) || 0) + 1);
  }
  let matches = 0;
  for (let i = 0; i < nb.length - 1; i++) {
    const bg = nb.slice(i, i + 2);
    const cnt = bigramsA.get(bg) || 0;
    if (cnt > 0) {
      matches++;
      bigramsA.set(bg, cnt - 1);
    }
  }
  const dice = (2 * matches) / (na.length - 1 + nb.length - 1);
  return dice >= 0.78;
}

// Native Android OCR promise bridge
let androidOcrSeq = 0;
let androidOcrListenerAttached = false;
const androidOcrPending = new Map<
  string,
  {
    resolve: (res: {
      text: string;
      detectedLang?: string;
      unchanged?: boolean;
      imageBase64?: string;
    }) => void;
    reject: (err: Error) => void;
    timer: number;
  }
>();

function callAndroidScreenOcr(
  box: OcrBoxRatio,
  language: string,
  force: boolean,
  returnImageBase64: boolean
): Promise<{
  text: string;
  detectedLang?: string;
  unchanged?: boolean;
  imageBase64?: string;
}> {
  return new Promise((resolve, reject) => {
    if (!window.AndroidScreenOcr?.isAvailable?.()) {
      reject(new Error('AndroidScreenOcr unavailable'));
      return;
    }
    if (!androidOcrListenerAttached) {
      androidOcrListenerAttached = true;
      window.addEventListener('cineflow-android-ocr', (ev: Event) => {
        const detail = (ev as CustomEvent<any>).detail;
        if (!detail?.id) return;
        const entry = androidOcrPending.get(detail.id);
        if (!entry) return;
        androidOcrPending.delete(detail.id);
        window.clearTimeout(entry.timer);
        if (detail.error) {
          entry.reject(new Error(detail.error));
        } else {
          entry.resolve({
            text: String(detail.text || ''),
            detectedLang: detail.detectedLang,
            unchanged: Boolean(detail.unchanged),
            imageBase64: detail.imageBase64,
          });
        }
      });
    }

    const reqId = `aocr_${++androidOcrSeq}_${Date.now()}`;
    const timer = window.setTimeout(() => {
      const entry = androidOcrPending.get(reqId);
      if (entry) {
        androidOcrPending.delete(reqId);
        entry.resolve({ text: '', unchanged: true });
      }
    }, 5000);

    androidOcrPending.set(reqId, { resolve, reject, timer });
    try {
      window.AndroidScreenOcr.scanRegion(
        reqId,
        box.left,
        box.top,
        box.width,
        box.height,
        language,
        force,
        returnImageBase64
      );
    } catch (err: any) {
      androidOcrPending.delete(reqId);
      window.clearTimeout(timer);
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

interface UseVideoScreenOcrOptions {
  stageRef: React.RefObject<HTMLDivElement | null>;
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
  onBeforeStart?: () => void;
}

export function useVideoScreenOcr({
  stageRef,
  settings,
  movieTitle,
  getCurrentTime,
  getRecentHistory,
  onLineCaptured,
  onLineUpdated,
  onBeforeStart,
}: UseVideoScreenOcrOptions) {
  const hasElectronOcr = Boolean(window.electronAPI?.captureAndOcrRegion);
  const hasAndroidOcr = Boolean(window.AndroidScreenOcr?.isAvailable?.());
  const isSupported = hasElectronOcr || hasAndroidOcr;

  const [isScanning, setIsScanning] = useState(false);
  const [isProcessingFrame, setIsProcessingFrame] = useState(false);
  const [ocrProgress, setOcrProgress] = useState<OcrProgress | null>(null);
  const [detectedLang, setDetectedLang] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [box, setBoxState] = useState<OcrBoxRatio>(loadSavedBox);

  const isScanningRef = useRef(false);
  const busyRef = useRef(false);
  const boxRef = useRef(box);
  const settingsRef = useRef(settings);
  const movieTitleRef = useRef(movieTitle);
  const getCurrentTimeRef = useRef(getCurrentTime);
  const getRecentHistoryRef = useRef(getRecentHistory);
  const onLineCapturedRef = useRef(onLineCaptured);
  const onLineUpdatedRef = useRef(onLineUpdated);
  const onBeforeStartRef = useRef(onBeforeStart);
  const lastEmittedTextRef = useRef('');
  const lastEmittedAtRef = useRef(0);
  const timerRef = useRef<number | null>(null);

  boxRef.current = box;
  settingsRef.current = settings;
  movieTitleRef.current = movieTitle;
  getCurrentTimeRef.current = getCurrentTime;
  getRecentHistoryRef.current = getRecentHistory;
  onLineCapturedRef.current = onLineCaptured;
  onLineUpdatedRef.current = onLineUpdated;
  onBeforeStartRef.current = onBeforeStart;

  useEffect(() => {
    if (!window.electronAPI?.onOcrProgress) return;
    return window.electronAPI.onOcrProgress((info) => {
      if (info.status === 'ready') {
        setOcrProgress(null);
      } else {
        setOcrProgress(info);
      }
    });
  }, []);

  const setBox = useCallback((next: OcrBoxRatio | ((prev: OcrBoxRatio) => OcrBoxRatio)) => {
    setBoxState((prev) => {
      const resolved = clampBox(typeof next === 'function' ? next(prev) : next);
      try {
        localStorage.setItem(STORAGE_KEY_BOX, JSON.stringify(resolved));
      } catch {
        // ignore
      }
      boxRef.current = resolved;
      window.electronAPI?.resetOcrState?.().catch(() => {});
      window.AndroidScreenOcr?.reset?.();
      return resolved;
    });
  }, []);

  // Keep native Android cyan scan box overlay synced with React state
  useEffect(() => {
    if (!hasAndroidOcr || !window.AndroidScreenOcr) return;
    window.AndroidScreenOcr.setOverlayBox(
      isScanning,
      box.left,
      box.top,
      box.width,
      box.height
    );
  }, [hasAndroidOcr, isScanning, box]);

  const applyPreset = useCallback(
    (preset: 'bottom' | 'lower-mid' | 'top' | 'wide') => {
      if (preset === 'bottom') {
        setBox({ left: 0.08, top: 0.72, width: 0.84, height: 0.22 });
      } else if (preset === 'lower-mid') {
        setBox({ left: 0.1, top: 0.56, width: 0.8, height: 0.22 });
      } else if (preset === 'top') {
        setBox({ left: 0.08, top: 0.08, width: 0.84, height: 0.22 });
      } else {
        setBox({ left: 0.04, top: 0.64, width: 0.92, height: 0.3 });
      }
    },
    [setBox]
  );

  const nudgeBox = useCallback(
    (deltaTop: number, deltaHeight = 0) => {
      setBox((prev) => ({
        ...prev,
        top: prev.top + deltaTop,
        height: prev.height + deltaHeight,
      }));
    },
    [setBox]
  );

  const emitScannedSubtitle = useCallback(
    (
      scannedText: string,
      hintLang?: string,
      preTranslated?: { translatedText: string; note?: string }
    ) => {
      const cleaned = scannedText.trim();
      if (!cleaned) return;

      const now = Date.now();
      if (
        lastEmittedTextRef.current &&
        isSimilarSubtitle(lastEmittedTextRef.current, cleaned) &&
        now - lastEmittedAtRef.current < 12000
      ) {
        return;
      }

      lastEmittedTextRef.current = cleaned;
      lastEmittedAtRef.current = now;

      const capturedTime = getCurrentTimeRef.current ? getCurrentTimeRef.current() : 0;
      const id = createId('ocr');
      const resolvedLang = detectLanguageFromText(
        cleaned,
        hintLang ||
          (settingsRef.current.liveCaptionLang !== 'auto'
            ? settingsRef.current.liveCaptionLang
            : 'auto')
      );
      if (resolvedLang && resolvedLang !== 'auto') {
        setDetectedLang(resolvedLang);
      }

      // If scanned subtitle is already in the target language (e.g. Vietsub -> Vietnamese),
      // display it crisply as-is without unnecessary re-translation!
      const targetPrefix = (settingsRef.current.targetLang || 'vi').split('-')[0].toLowerCase();
      const sourcePrefix = (resolvedLang || '').split('-')[0].toLowerCase();
      if (sourcePrefix && sourcePrefix !== 'auto' && sourcePrefix === targetPrefix) {
        onLineCapturedRef.current({
          id,
          startTime: capturedTime,
          endTime: capturedTime + 4,
          originalText: cleaned,
          translatedText: cleaned,
          isLive: true,
          source: 'screen-ocr',
        });
        return;
      }

      if (preTranslated?.translatedText) {
        onLineCapturedRef.current({
          id,
          startTime: capturedTime,
          endTime: capturedTime + 4,
          originalText: cleaned,
          translatedText: preTranslated.translatedText,
          note: preTranslated.note,
          isLive: true,
          source: 'screen-ocr',
        });
        return;
      }

      const recentHistory = getRecentHistoryRef.current ? getRecentHistoryRef.current() : [];
      if (onLineUpdatedRef.current) {
        onLineCapturedRef.current({
          id,
          startTime: capturedTime,
          endTime: capturedTime + 4,
          originalText: cleaned,
          isTranslating: true,
          isLive: true,
          source: 'screen-ocr',
        });

        translateContextualDialogue(cleaned, settingsRef.current, {
          movieTitle: movieTitleRef.current,
          detectedSourceLang: resolvedLang,
          recentHistory,
        })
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

      translateContextualDialogue(cleaned, settingsRef.current, {
        movieTitle: movieTitleRef.current,
        detectedSourceLang: resolvedLang,
        recentHistory,
      })
        .then((res) => {
          onLineCapturedRef.current({
            id,
            startTime: capturedTime,
            endTime: capturedTime + 4,
            originalText: cleaned,
            translatedText: res.translatedText,
            note: res.note,
            isLive: true,
            source: 'screen-ocr',
          });
        })
        .catch(() => {});
    },
    []
  );

  const runSingleScan = useCallback(
    async (force = false) => {
      if (busyRef.current) return;
      if (!hasElectronOcr && !hasAndroidOcr) return;

      const s = settingsRef.current;
      const useGeminiVision =
        s.translationEngine === 'gemini' && Boolean(s.geminiApiKey.trim());
      const ocrLang = s.liveCaptionLang || 'auto';

      busyRef.current = true;
      setIsProcessingFrame(true);

      try {
        let res: {
          text: string;
          detectedLang?: string;
          unchanged?: boolean;
          imageBase64?: string;
        };

        if (hasElectronOcr && window.electronAPI?.captureAndOcrRegion) {
          const el = stageRef.current;
          if (!el) return;
          const r = el.getBoundingClientRect();
          if (r.width < 40 || r.height < 40) return;

          const b = boxRef.current;
          // Inset 3px inside the cyan dashed border so capturePage gets 100% pure video pixels!
          const inset = 3;
          const rect = {
            x: Math.round(r.left + r.width * b.left) + inset,
            y: Math.round(r.top + r.height * b.top) + inset,
            width: Math.max(24, Math.round(r.width * b.width) - inset * 2),
            height: Math.max(20, Math.round(r.height * b.height) - inset * 2),
          };

          res = await window.electronAPI.captureAndOcrRegion({
            rect,
            language: ocrLang,
            force,
            returnImageBase64: useGeminiVision,
          });
        } else {
          res = await callAndroidScreenOcr(boxRef.current, ocrLang, force, useGeminiVision);
        }

        if (res.unchanged) return;

        if (useGeminiVision && res.imageBase64) {
          const recentHistory = getRecentHistoryRef.current ? getRecentHistoryRef.current() : [];
          const gemRes = await ocrAndTranslateImageWithGemini(res.imageBase64, s, {
            movieTitle: movieTitleRef.current,
            recentHistory,
          });
          if (gemRes?.originalText) {
            emitScannedSubtitle(gemRes.originalText, gemRes.detectedLang, {
              translatedText: gemRes.translatedText,
              note: gemRes.note,
            });
          }
          return;
        }

        if (res.text && res.text.trim()) {
          emitScannedSubtitle(res.text, res.detectedLang);
        }
      } catch (err: any) {
        if (force) {
          setError(err?.message || 'Lỗi quét chữ trên màn hình video.');
        }
      } finally {
        busyRef.current = false;
        setIsProcessingFrame(false);
      }
    },
    [emitScannedSubtitle, hasAndroidOcr, hasElectronOcr, stageRef]
  );

  const stop = useCallback(() => {
    isScanningRef.current = false;
    setIsScanning(false);
    setIsProcessingFrame(false);
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (hasAndroidOcr && window.AndroidScreenOcr) {
      window.AndroidScreenOcr.setOverlayBox(false, 0, 0, 0, 0);
    }
  }, [hasAndroidOcr]);

  const start = useCallback(() => {
    if (!isSupported) {
      setError('Quét chữ trực tiếp trên màn video hỗ trợ trên app PC (.exe) và Android (.apk).');
      return;
    }
    setError(null);
    onBeforeStartRef.current?.();
    lastEmittedTextRef.current = '';
    lastEmittedAtRef.current = 0;
    window.electronAPI?.resetOcrState?.().catch(() => {});
    window.AndroidScreenOcr?.reset?.();

    const s = settingsRef.current;
    const useGeminiVision = s.translationEngine === 'gemini' && Boolean(s.geminiApiKey.trim());
    if (hasElectronOcr && !useGeminiVision) {
      window.electronAPI?.warmupOcr?.({ language: s.liveCaptionLang || 'auto' }).catch(() => {});
    }

    isScanningRef.current = true;
    setIsScanning(true);

    // Run an immediate scan right away, then poll cleanly every 550ms (pixel-diff skips unchanged frames!)
    window.setTimeout(() => {
      if (isScanningRef.current) void runSingleScan(true);
    }, 180);

    if (timerRef.current) window.clearInterval(timerRef.current);
    timerRef.current = window.setInterval(() => {
      if (isScanningRef.current) {
        void runSingleScan(false);
      }
    }, 550);
  }, [hasElectronOcr, isSupported, runSingleScan]);

  const toggle = useCallback(() => {
    if (isScanningRef.current) stop();
    else start();
  }, [start, stop]);

  const scanNow = useCallback(() => {
    lastEmittedTextRef.current = '';
    void runSingleScan(true);
  }, [runSingleScan]);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
      if (hasAndroidOcr && window.AndroidScreenOcr) {
        window.AndroidScreenOcr.setOverlayBox(false, 0, 0, 0, 0);
      }
    };
  }, [hasAndroidOcr]);

  // Reset OCR language lock cleanly when user switches source language dropdown
  useEffect(() => {
    window.electronAPI?.resetOcrState?.().catch(() => {});
    window.AndroidScreenOcr?.reset?.();
  }, [settings.liveCaptionLang]);

  return {
    isSupported,
    isScanning,
    isProcessingFrame,
    ocrProgress,
    detectedLang,
    error,
    clearError: () => setError(null),
    box,
    setBox,
    applyPreset,
    nudgeBox,
    start,
    stop,
    toggle,
    scanNow,
  };
}
