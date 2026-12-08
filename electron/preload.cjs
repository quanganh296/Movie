const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  isElectron: true,
  platform: process.platform,
  translate: (payload) => ipcRenderer.invoke('cineflow:translate', payload),
  transcribeLocalAudio: (payload) => ipcRenderer.invoke('cineflow:transcribe-local', payload),
  warmupLocalWhisper: (payload) => ipcRenderer.invoke('cineflow:warmup-local-whisper', payload),
  resetDetectedLanguage: () => ipcRenderer.invoke('cineflow:reset-detected-lang'),
  fetchSubtitle: (url) => ipcRenderer.invoke('cineflow:fetch-subtitle', url),
  getWebviewPreload: () => ipcRenderer.invoke('cineflow:get-webview-preload'),
  setPopupBlocker: (enabled) => ipcRenderer.invoke('cineflow:set-popup-blocker', enabled),
  openExternal: (url) => ipcRenderer.invoke('cineflow:openExternal', url),
  getLocalAddresses: () => ipcRenderer.invoke('cineflow:getLocalAddresses'),
  getCompanionInfo: () => ipcRenderer.invoke('cineflow:getCompanionInfo'),
  broadcastCompanion: (payload) => ipcRenderer.invoke('cineflow:companion-broadcast', payload),
  onSubtitleTrackDetected: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('cineflow:subtitle-track-detected', handler);
    return () => ipcRenderer.removeListener('cineflow:subtitle-track-detected', handler);
  },
  onPopupBlocked: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('cineflow:popup-blocked', handler);
    return () => ipcRenderer.removeListener('cineflow:popup-blocked', handler);
  },
  onLocalWhisperProgress: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on('cineflow:local-whisper-progress', handler);
    return () => ipcRenderer.removeListener('cineflow:local-whisper-progress', handler);
  },
});
