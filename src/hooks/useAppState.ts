import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  AppDataSnapshot,
  AppSettings,
  CharacterProfile,
  DialogueLine,
  ExternalApp,
  MovieItem,
  NavTab,
  Playlist,
} from '../types';
import { loadAppData, resetAppData, saveAppData } from '../utils/storage';
import { buildCharacterProfiles, pickCharacterColor } from '../utils/subtitleParser';
import { createId } from '../utils/mediaUtils';

export function useAppState() {
  const initial = useMemo(() => loadAppData(), []);

  const [movies, setMovies] = useState<MovieItem[]>(initial.movies);
  const [playlists, setPlaylists] = useState<Playlist[]>(initial.playlists);
  const [apps, setApps] = useState<ExternalApp[]>(initial.apps);
  const [settings, setSettings] = useState<AppSettings>(initial.settings);

  const [activeTab, setActiveTab] = useState<NavTab>('web-movie');
  const [activeMovieId, setActiveMovieId] = useState<string>(initial.movies[0]?.id || '');
  const [activePlaylistId, setActivePlaylistId] = useState<string | null>(initial.playlists[0]?.id || null);
  const [openedAppId, setOpenedAppId] = useState<string | null>(initial.apps[0]?.id || null);

  // Persist changes automatically
  useEffect(() => {
    saveAppData({ movies, playlists, apps, settings });
  }, [movies, playlists, apps, settings]);

  const activeMovie = useMemo(
    () => movies.find((m) => m.id === activeMovieId) || movies[0] || null,
    [movies, activeMovieId]
  );

  const activePlaylist = useMemo(
    () => (activePlaylistId ? playlists.find((p) => p.id === activePlaylistId) || null : null),
    [playlists, activePlaylistId]
  );

  const openedApp = useMemo(
    () => (openedAppId ? apps.find((a) => a.id === openedAppId) || null : null),
    [apps, openedAppId]
  );

  // --- Navigation & Play Actions ---
  const playMovie = useCallback((movieId: string, playlistId?: string | null) => {
    setActiveMovieId(movieId);
    if (playlistId !== undefined) {
      setActivePlaylistId(playlistId);
    }
    setOpenedAppId(null);
    setActiveTab('player');
  }, []);

  const openExternalApp = useCallback((app: ExternalApp) => {
    if (app.launchMode === 'external') {
      if (window.electronAPI?.openExternal) {
        window.electronAPI.openExternal(app.url);
      } else {
        window.open(app.url, '_blank', 'noopener,noreferrer');
      }
      return;
    }
    setOpenedAppId(app.id);
    setActiveTab('web-movie');
  }, []);

  // --- Movies CRUD ---
  const addMovie = useCallback(
    (movie: Omit<MovieItem, 'id' | 'addedAt'>, targetPlaylistId?: string) => {
      const id = createId('movie');
      const newMovie: MovieItem = {
        ...movie,
        id,
        addedAt: Date.now(),
        characters: buildCharacterProfiles(movie.dialogues || [], movie.characters || []),
      };
      setMovies((prev) => [newMovie, ...prev]);

      if (targetPlaylistId) {
        setPlaylists((prev) =>
          prev.map((pl) =>
            pl.id === targetPlaylistId && !pl.movieIds.includes(id)
              ? { ...pl, movieIds: [...pl.movieIds, id] }
              : pl
          )
        );
      }
      return newMovie;
    },
    []
  );

  const updateMovie = useCallback((movieId: string, updater: (prev: MovieItem) => MovieItem) => {
    setMovies((prev) => prev.map((m) => (m.id === movieId ? updater(m) : m)));
  }, []);

  const deleteMovie = useCallback(
    (movieId: string) => {
      setMovies((prev) => prev.filter((m) => m.id !== movieId));
      setPlaylists((prev) =>
        prev.map((pl) => ({ ...pl, movieIds: pl.movieIds.filter((id) => id !== movieId) }))
      );
      if (activeMovieId === movieId) {
        const remaining = movies.find((m) => m.id !== movieId);
        setActiveMovieId(remaining?.id || '');
      }
    },
    [activeMovieId, movies]
  );

  const toggleFavoriteMovie = useCallback((movieId: string) => {
    setMovies((prev) =>
      prev.map((m) => (m.id === movieId ? { ...m, isFavorite: !m.isFavorite } : m))
    );
  }, []);

  const updateMovieProgress = useCallback((movieId: string, position: number, duration?: number) => {
    setMovies((prev) =>
      prev.map((m) =>
        m.id === movieId
          ? {
              ...m,
              lastPosition: position,
              duration: duration && Number.isFinite(duration) ? duration : m.duration,
            }
          : m
      )
    );
  }, []);

  // --- Dialogues & Characters CRUD ---
  const setMovieDialogues = useCallback(
    (movieId: string, dialogues: DialogueLine[], characters?: CharacterProfile[]) => {
      setMovies((prev) =>
        prev.map((m) => {
          if (m.id !== movieId) return m;
          const nextChars = buildCharacterProfiles(dialogues, characters ?? m.characters);
          return { ...m, dialogues, characters: nextChars };
        })
      );
    },
    []
  );

  const appendDialogueLine = useCallback((movieId: string, line: DialogueLine) => {
    setMovies((prev) =>
      prev.map((m) => {
        if (m.id !== movieId) return m;
        const nextDialogues = [...m.dialogues, line].sort((a, b) => a.startTime - b.startTime);
        const nextChars = buildCharacterProfiles(nextDialogues, m.characters);
        return { ...m, dialogues: nextDialogues, characters: nextChars };
      })
    );
  }, []);

  const updateDialogueLine = useCallback(
    (movieId: string, lineId: string, patch: Partial<DialogueLine>) => {
      setMovies((prev) =>
        prev.map((m) => {
          if (m.id !== movieId) return m;
          const nextDialogues = m.dialogues.map((d) => (d.id === lineId ? { ...d, ...patch } : d));
          const nextChars = buildCharacterProfiles(nextDialogues, m.characters);
          return { ...m, dialogues: nextDialogues, characters: nextChars };
        })
      );
    },
    []
  );

  const applyTranslationsBatch = useCallback(
    (movieId: string, map: Record<string, string>) => {
      setMovies((prev) =>
        prev.map((m) => {
          if (m.id !== movieId) return m;
          return {
            ...m,
            dialogues: m.dialogues.map((d) =>
              map[d.id] !== undefined ? { ...d, translatedText: map[d.id], isTranslating: false } : d
            ),
          };
        })
      );
    },
    []
  );

  const deleteDialogueLine = useCallback((movieId: string, lineId: string) => {
    setMovies((prev) =>
      prev.map((m) =>
        m.id === movieId ? { ...m, dialogues: m.dialogues.filter((d) => d.id !== lineId) } : m
      )
    );
  }, []);

  const upsertCharacterProfile = useCallback(
    (movieId: string, profile: CharacterProfile, previousName?: string) => {
      setMovies((prev) =>
        prev.map((m) => {
          if (m.id !== movieId) return m;
          const targetName = (previousName || profile.name).toLowerCase();
          const exists = m.characters.some((c) => c.name.toLowerCase() === targetName);
          const nextChars = exists
            ? m.characters.map((c) =>
                c.name.toLowerCase() === targetName ? { ...c, ...profile } : c
              )
            : [
                ...m.characters,
                {
                  ...profile,
                  color: profile.color || pickCharacterColor(m.characters.length),
                },
              ];
          const nextDialogues =
            previousName && previousName !== profile.name
              ? m.dialogues.map((d) =>
                  d.speaker?.toLowerCase() === previousName.toLowerCase()
                    ? { ...d, speaker: profile.name }
                    : d
                )
              : m.dialogues;
          return { ...m, characters: nextChars, dialogues: nextDialogues };
        })
      );
    },
    []
  );

  // --- Playlists CRUD ---
  const createPlaylist = useCallback(
    (name: string, description = '', icon = '🎬', color = '#f59e0b') => {
      const pl: Playlist = {
        id: createId('pl'),
        name: name.trim() || 'Danh sách mới',
        description: description.trim(),
        icon,
        color,
        movieIds: [],
        createdAt: Date.now(),
      };
      setPlaylists((prev) => [pl, ...prev]);
      return pl;
    },
    []
  );

  const updatePlaylist = useCallback((playlistId: string, patch: Partial<Playlist>) => {
    setPlaylists((prev) => prev.map((pl) => (pl.id === playlistId ? { ...pl, ...patch } : pl)));
  }, []);

  const deletePlaylist = useCallback(
    (playlistId: string) => {
      setPlaylists((prev) => prev.filter((pl) => pl.id !== playlistId));
      if (activePlaylistId === playlistId) {
        setActivePlaylistId(null);
      }
    },
    [activePlaylistId]
  );

  const toggleMovieInPlaylist = useCallback((playlistId: string, movieId: string) => {
    setPlaylists((prev) =>
      prev.map((pl) => {
        if (pl.id !== playlistId) return pl;
        const exists = pl.movieIds.includes(movieId);
        return {
          ...pl,
          movieIds: exists
            ? pl.movieIds.filter((id) => id !== movieId)
            : [...pl.movieIds, movieId],
        };
      })
    );
  }, []);

  const moveMovieInPlaylist = useCallback(
    (playlistId: string, movieId: string, direction: 'up' | 'down') => {
      setPlaylists((prev) =>
        prev.map((pl) => {
          if (pl.id !== playlistId) return pl;
          const idx = pl.movieIds.indexOf(movieId);
          if (idx === -1) return pl;
          const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
          if (swapIdx < 0 || swapIdx >= pl.movieIds.length) return pl;
          const next = [...pl.movieIds];
          [next[idx], next[swapIdx]] = [next[swapIdx], next[idx]];
          return { ...pl, movieIds: next };
        })
      );
    },
    []
  );

  // --- External Apps CRUD ---
  const addExternalApp = useCallback((app: Omit<ExternalApp, 'id' | 'createdAt'>) => {
    const newApp: ExternalApp = {
      ...app,
      id: createId('app'),
      createdAt: Date.now(),
    };
    setApps((prev) => [newApp, ...prev]);
    return newApp;
  }, []);

  const updateExternalApp = useCallback((appId: string, patch: Partial<ExternalApp>) => {
    setApps((prev) => prev.map((a) => (a.id === appId ? { ...a, ...patch } : a)));
  }, []);

  const deleteExternalApp = useCallback(
    (appId: string) => {
      setApps((prev) => prev.filter((a) => a.id !== appId));
      if (openedAppId === appId) {
        setOpenedAppId(null);
      }
    },
    [openedAppId]
  );

  // --- Settings & Backup ---
  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  const importSnapshot = useCallback((snapshot: Partial<AppDataSnapshot>) => {
    if (Array.isArray(snapshot.movies) && snapshot.movies.length > 0) {
      setMovies(snapshot.movies);
      setActiveMovieId(snapshot.movies[0].id);
    }
    if (Array.isArray(snapshot.playlists)) setPlaylists(snapshot.playlists);
    if (Array.isArray(snapshot.apps)) setApps(snapshot.apps);
    if (snapshot.settings) setSettings((prev) => ({ ...prev, ...snapshot.settings }));
  }, []);

  const resetAll = useCallback(() => {
    const fresh = resetAppData();
    setMovies(fresh.movies);
    setPlaylists(fresh.playlists);
    setApps(fresh.apps);
    setSettings(fresh.settings);
    setActiveMovieId(fresh.movies[0]?.id || '');
    setActivePlaylistId(fresh.playlists[0]?.id || null);
    setOpenedAppId(null);
  }, []);

  return {
    movies,
    playlists,
    apps,
    settings,
    activeTab,
    setActiveTab,
    activeMovie,
    activeMovieId,
    setActiveMovieId,
    activePlaylist,
    activePlaylistId,
    setActivePlaylistId,
    openedApp,
    openedAppId,
    setOpenedAppId,
    playMovie,
    openExternalApp,
    addMovie,
    updateMovie,
    deleteMovie,
    toggleFavoriteMovie,
    updateMovieProgress,
    setMovieDialogues,
    appendDialogueLine,
    updateDialogueLine,
    applyTranslationsBatch,
    deleteDialogueLine,
    upsertCharacterProfile,
    createPlaylist,
    updatePlaylist,
    deletePlaylist,
    toggleMovieInPlaylist,
    moveMovieInPlaylist,
    addExternalApp,
    updateExternalApp,
    deleteExternalApp,
    updateSettings,
    importSnapshot,
    resetAll,
  };
}
