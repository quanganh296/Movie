import { useCallback, useRef, useState } from 'react';
import type { AppSettings, CharacterProfile, DialogueLine } from '../types';
import { translateSingleDialogue } from '../utils/translator';
import { createId } from '../utils/mediaUtils';
import { useMovieAudioTranslator } from './useMovieAudioTranslator';

export interface LiveCaptionEntry {
  id: string;
  timestamp: number;
  speaker: string;
  originalText: string;
  translatedText?: string;
}

export function useLiveCaption(
  settings: AppSettings,
  characters: CharacterProfile[],
  onCaptureFinal?: (line: DialogueLine) => void,
  getCurrentVideoTime?: () => number
) {
  const [liveSpeaker, setLiveSpeaker] = useState('Nhân vật');
  const [entries, setEntries] = useState<LiveCaptionEntry[]>([]);

  const settingsRef = useRef(settings);
  const speakerRef = useRef(liveSpeaker);
  const charsRef = useRef(characters);

  settingsRef.current = settings;
  speakerRef.current = liveSpeaker;
  charsRef.current = characters;

  const audio = useMovieAudioTranslator({
    settings,
    getCurrentTime: getCurrentVideoTime,
    getRecentHistory: () =>
      entries
        .slice(0, 6)
        .reverse()
        .map((e) => ({
          speaker: e.speaker,
          originalText: e.originalText,
          translatedText: e.translatedText,
        })),
    onLineCaptured: (line) => {
      const speaker = line.speaker || speakerRef.current.trim() || 'Nhân vật';
      const entry: LiveCaptionEntry = {
        id: line.id,
        timestamp: line.startTime,
        speaker,
        originalText: line.originalText,
        translatedText: line.translatedText,
      };
      setEntries((prev) => [entry, ...prev].slice(0, 60));
      onCaptureFinal?.({ ...line, speaker });
    },
  });

  const submitManualPhrase = useCallback(
    async (text: string) => {
      const cleaned = text.trim();
      if (!cleaned) return;

      const id = createId('live');
      const nowSec = getCurrentVideoTime ? getCurrentVideoTime() : 0;
      const speaker = speakerRef.current.trim() || 'Nhân vật';

      const newEntry: LiveCaptionEntry = {
        id,
        timestamp: nowSec,
        speaker,
        originalText: cleaned,
      };
      setEntries((prev) => [newEntry, ...prev].slice(0, 60));

      let translatedText = '';
      if (settingsRef.current.autoTranslateLive) {
        try {
          translatedText = await translateSingleDialogue(
            {
              id,
              startTime: nowSec,
              endTime: nowSec + 4,
              speaker,
              originalText: cleaned,
            },
            charsRef.current,
            settingsRef.current
          );
          setEntries((prev) =>
            prev.map((e) => (e.id === id ? { ...e, translatedText } : e))
          );
        } catch {
          // keep original if translation fails
        }
      }

      onCaptureFinal?.({
        id,
        startTime: nowSec,
        endTime: nowSec + 4,
        speaker,
        originalText: cleaned,
        translatedText,
        isLive: true,
      });
    },
    [getCurrentVideoTime, onCaptureFinal]
  );

  const clearEntries = useCallback(() => setEntries([]), []);

  return {
    isSupported: audio.isElectron || audio.hasAndroidSpeech || audio.hasBrowserSpeech,
    isListening: audio.isListening,
    interimText: audio.interimText,
    liveSpeaker,
    setLiveSpeaker,
    entries,
    error: audio.error,
    start: audio.startSmart,
    stop: audio.stop,
    clearEntries,
    submitManualPhrase,
  };
}
