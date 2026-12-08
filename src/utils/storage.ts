import type { AppDataSnapshot, AppSettings, ExternalApp, MovieItem, Playlist } from '../types';
import { DEFAULT_APPS, DEFAULT_MOVIES, DEFAULT_PLAYLISTS, DEFAULT_SETTINGS } from '../data/defaults';

const STORAGE_KEY = 'cineflow_data_v2';

export function loadAppData(): AppDataSnapshot {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return {
        version: 1,
        movies: DEFAULT_MOVIES,
        playlists: DEFAULT_PLAYLISTS,
        apps: DEFAULT_APPS,
        settings: DEFAULT_SETTINGS,
      };
    }
    const parsed = JSON.parse(raw) as Partial<AppDataSnapshot>;
    const mergedSettings: AppSettings = { ...DEFAULT_SETTINGS, ...(parsed.settings || {}) };
    // Upgrade legacy v1 defaults (en-US / tiny) once to auto-detect + balanced base INT8
    if ((parsed.version || 1) < 2) {
      if (mergedSettings.liveCaptionLang === 'en-US') {
        mergedSettings.liveCaptionLang = 'auto';
      }
      if (mergedSettings.localWhisperModel === 'tiny') {
        mergedSettings.localWhisperModel = 'base';
      }
    }
    return {
      version: 2,
      movies: Array.isArray(parsed.movies) && parsed.movies.length > 0 ? parsed.movies : DEFAULT_MOVIES,
      playlists:
        Array.isArray(parsed.playlists) && parsed.playlists.length > 0 ? parsed.playlists : DEFAULT_PLAYLISTS,
      apps: Array.isArray(parsed.apps) && parsed.apps.length > 0 ? parsed.apps : DEFAULT_APPS,
      settings: mergedSettings,
    };
  } catch {
    return {
      version: 1,
      movies: DEFAULT_MOVIES,
      playlists: DEFAULT_PLAYLISTS,
      apps: DEFAULT_APPS,
      settings: DEFAULT_SETTINGS,
    };
  }
}

export function saveAppData(data: {
  movies: MovieItem[];
  playlists: Playlist[];
  apps: ExternalApp[];
  settings: AppSettings;
}): void {
  try {
    // Strip transient blob: local file URLs from persisting broken references only if needed,
    // actually keep metadata so user sees their library and can re-link local files cleanly.
    const snapshot: AppDataSnapshot = {
      version: 2,
      movies: data.movies,
      playlists: data.playlists,
      apps: data.apps,
      settings: data.settings,
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
  } catch {
    // ignore storage quota errors gracefully
  }
}

export function resetAppData(): AppDataSnapshot {
  localStorage.removeItem(STORAGE_KEY);
  return {
    version: 1,
    movies: DEFAULT_MOVIES,
    playlists: DEFAULT_PLAYLISTS,
    apps: DEFAULT_APPS,
    settings: DEFAULT_SETTINGS,
  };
}
