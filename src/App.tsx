import React, { useEffect, useState } from 'react';
import { useAppState } from './hooks/useAppState';
import { Sidebar } from './components/Layout/Sidebar';
import { MobileNav } from './components/Layout/MobileNav';
import { HomeView } from './components/Home/HomeView';
import { CinemaPlayerView } from './components/Player/CinemaPlayerView';
import { PlaylistsView } from './components/Playlists/PlaylistsView';
import { WebMovieWorkspace } from './components/WebMovie/WebMovieWorkspace';
import { SettingsView } from './components/Settings/SettingsView';
import { AddMovieModal } from './components/Modals/AddMovieModal';
import { AddAppModal } from './components/Modals/AddAppModal';
import type { ExternalApp } from './types';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export const App: React.FC = () => {
  const state = useAppState();

  const [showAddMovieModal, setShowAddMovieModal] = useState(false);
  const [addMovieTargetPlaylistId, setAddMovieTargetPlaylistId] = useState<string | undefined>(
    undefined
  );

  const [showAddAppModal, setShowAddAppModal] = useState(false);
  const [editingApp, setEditingApp] = useState<ExternalApp | null>(null);

  const [deferredInstallPrompt, setDeferredInstallPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setDeferredInstallPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  const handleInstallPwa = async () => {
    if (!deferredInstallPrompt) return;
    await deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    setDeferredInstallPrompt(null);
  };

  const openAddMovie = (targetPlaylistId?: string) => {
    setAddMovieTargetPlaylistId(targetPlaylistId);
    setShowAddMovieModal(true);
  };

  const openAddApp = () => {
    setEditingApp(null);
    setShowAddAppModal(true);
  };

  const openEditApp = (app: ExternalApp) => {
    setEditingApp(app);
    setShowAddAppModal(true);
  };

  const isWebMovieTab = state.activeTab === 'web-movie';

  return (
    <div className="flex h-full min-h-screen bg-[#07090f] text-slate-100 overflow-hidden">
      {/* Desktop Left Sidebar */}
      <Sidebar
        activeTab={state.activeTab}
        onSelectTab={(tab) => state.setActiveTab(tab)}
        onOpenAddMovie={() => openAddMovie()}
        onOpenAddApp={openAddApp}
        movieCount={state.movies.length}
        playlistCount={state.playlists.length}
        appCount={state.apps.length}
        canInstallPwa={Boolean(deferredInstallPrompt)}
        onInstallPwa={handleInstallPwa}
      />

      {/* Main Content Area */}
      <main
        className={`flex-1 min-w-0 h-screen pt-safe ${
          isWebMovieTab
            ? 'overflow-hidden p-2 sm:p-3 pb-[4.2rem] md:pb-3'
            : 'overflow-y-auto px-3.5 sm:px-6 py-4 pb-24 md:pb-4'
        }`}
      >
        {/* Keep WebMovieWorkspace mounted so switching to Settings/Playlists preserves the playing web movie & translated dialogue history */}
        <div className={isWebMovieTab ? 'h-full cf-view-enter' : 'hidden'}>
          <WebMovieWorkspace
            isVisibleTab={isWebMovieTab}
            hasExternalModal={showAddMovieModal || showAddAppModal}
            sites={state.apps}
            selectedSiteId={state.openedAppId}
            settings={state.settings}
            onSelectSiteId={state.setOpenedAppId}
            onQuickAddSite={(name, url) =>
              state.addExternalApp({
                name,
                url,
                category: 'streaming',
                iconEmoji: '🎬',
                accentColor: '#f59e0b',
                launchMode: 'embed',
                pinned: true,
              })
            }
            onOpenDetailedAdd={openAddApp}
            onEditSite={openEditApp}
            onTogglePinSite={(app) => state.updateExternalApp(app.id, { pinned: !app.pinned })}
            onDeleteSite={state.deleteExternalApp}
            onUpdateSettings={state.updateSettings}
            onOpenSettings={() => state.setActiveTab('settings')}
          />
        </div>

        {state.activeTab === 'home' && (
          <div key="tab-home" className="cf-view-enter">
            <HomeView
              movies={state.movies}
              playlists={state.playlists}
              apps={state.apps}
              activeMovie={state.activeMovie}
              onPlayMovie={state.playMovie}
              onToggleFavorite={state.toggleFavoriteMovie}
              onOpenApp={state.openExternalApp}
              onNavigate={state.setActiveTab}
              onOpenAddMovie={() => openAddMovie()}
              onOpenAddApp={openAddApp}
            />
          </div>
        )}

        {state.activeTab === 'player' && (
          <div key="tab-player" className="cf-view-enter">
            <CinemaPlayerView
              movie={state.activeMovie}
              movies={state.movies}
              activePlaylist={state.activePlaylist}
              settings={state.settings}
              onSelectMovie={(movieId) => state.setActiveMovieId(movieId)}
              onToggleFavorite={state.toggleFavoriteMovie}
              onUpdateProgress={state.updateMovieProgress}
              onRelinkLocalVideo={(movieId, file) => {
                const objUrl = URL.createObjectURL(file);
                state.updateMovie(movieId, (prev) => ({
                  ...prev,
                  sourceUrl: objUrl,
                  sourceType: 'local',
                }));
              }}
              onImportDialogues={state.setMovieDialogues}
              onAddDialogue={state.appendDialogueLine}
              onUpdateDialogue={state.updateDialogueLine}
              onApplyBatchTranslation={state.applyTranslationsBatch}
              onDeleteDialogue={state.deleteDialogueLine}
              onUpsertCharacter={state.upsertCharacterProfile}
              onUpdateSettings={state.updateSettings}
              onOpenAddMovie={() => openAddMovie()}
            />
          </div>
        )}

        {state.activeTab === 'playlists' && (
          <div key="tab-playlists" className="cf-view-enter">
            <PlaylistsView
              movies={state.movies}
              playlists={state.playlists}
              onPlayMovie={state.playMovie}
              onCreatePlaylist={state.createPlaylist}
              onDeletePlaylist={state.deletePlaylist}
              onToggleMovieInPlaylist={state.toggleMovieInPlaylist}
              onMoveMovieInPlaylist={state.moveMovieInPlaylist}
              onDeleteMovie={state.deleteMovie}
              onToggleFavorite={state.toggleFavoriteMovie}
              onOpenAddMovie={openAddMovie}
            />
          </div>
        )}

        {state.activeTab === 'settings' && (
          <div key="tab-settings" className="cf-view-enter">
            <SettingsView
              settings={state.settings}
              movies={state.movies}
              playlists={state.playlists}
              apps={state.apps}
              canInstallPwa={Boolean(deferredInstallPrompt)}
              onInstallPwa={handleInstallPwa}
              onUpdateSettings={state.updateSettings}
              onImportSnapshot={state.importSnapshot}
              onResetAll={state.resetAll}
            />
          </div>
        )}
      </main>

      {/* Mobile Bottom Navigation */}
      <MobileNav activeTab={state.activeTab} onSelectTab={(tab) => state.setActiveTab(tab)} />

      {/* Modals */}
      <AddMovieModal
        isOpen={showAddMovieModal}
        playlists={state.playlists}
        defaultPlaylistId={addMovieTargetPlaylistId}
        onClose={() => setShowAddMovieModal(false)}
        onAdd={(movieData, targetPlaylistId) => {
          const created = state.addMovie(movieData, targetPlaylistId);
          state.playMovie(created.id, targetPlaylistId ?? null);
        }}
      />

      <AddAppModal
        isOpen={showAddAppModal}
        editingApp={editingApp}
        onClose={() => {
          setShowAddAppModal(false);
          setEditingApp(null);
        }}
        onSave={(appData, editingId) => {
          if (editingId) {
            state.updateExternalApp(editingId, appData);
          } else {
            const added = state.addExternalApp(appData);
            state.setOpenedAppId(added.id);
            state.setActiveTab('web-movie');
          }
        }}
      />
    </div>
  );
};

export default App;
