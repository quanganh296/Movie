import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  EyeOff,
  ExternalLink,
  Film,
  Globe,
  GripHorizontal,
  Home,
  Info,
  Maximize2,
  Minimize2,
  PanelLeftClose,
  PanelLeftOpen,
  RotateCw,
  ShieldCheck,
  ShieldOff,
  Sparkles,
  Subtitles,
} from 'lucide-react';
import type {
  AppSettings,
  DetectedSubtitleTrack,
  DialogueLine,
  ExternalApp,
} from '../../types';
import { SiteListPanel } from './SiteListPanel';
import { BottomDialogueTranslator } from './BottomDialogueTranslator';
import { useMovieAudioTranslator } from '../../hooks/useMovieAudioTranslator';
import { useVideoScreenOcr } from '../../hooks/useVideoScreenOcr';
import {
  createId,
  extractYouTubeId,
  formatDuration,
  normalizeUrl,
} from '../../utils/mediaUtils';
import { parseSubtitleFile } from '../../utils/subtitleParser';
import {
  translateAllDialogues,
  translateContextualDialogue,
} from '../../utils/translator';

interface WebMovieWorkspaceProps {
  isVisibleTab?: boolean;
  hasExternalModal?: boolean;
  sites: ExternalApp[];
  selectedSiteId: string | null;
  settings: AppSettings;
  onSelectSiteId: (siteId: string | null) => void;
  onQuickAddSite: (name: string, url: string) => ExternalApp;
  onOpenDetailedAdd: () => void;
  onEditSite: (site: ExternalApp) => void;
  onTogglePinSite: (site: ExternalApp) => void;
  onDeleteSite: (siteId: string) => void;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onOpenSettings: () => void;
}

interface WebviewVideoState {
  hasVideo: boolean;
  hasDirectVideo: boolean;
  hasVideoIframe: boolean;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  title: string;
  url: string;
  trackCount: number;
  cinemaFocusEnabled: boolean;
  hardsubMaskEnabled?: boolean;
}

export const WebMovieWorkspace: React.FC<WebMovieWorkspaceProps> = ({
  isVisibleTab = true,
  hasExternalModal = false,
  sites,
  selectedSiteId,
  settings,
  onSelectSiteId,
  onQuickAddSite,
  onOpenDetailedAdd,
  onEditSite,
  onTogglePinSite,
  onDeleteSite,
  onUpdateSettings,
  onOpenSettings,
}) => {
  const isElectron = Boolean(window.electronAPI?.isElectron);
  const isAndroidNativeBrowser = Boolean(window.AndroidBrowser?.isAvailable?.());
  const hasNativeBrowser = isElectron || isAndroidNativeBrowser;

  const activeSite = useMemo(
    () => sites.find((s) => s.id === selectedSiteId) || sites[0] || null,
    [sites, selectedSiteId]
  );

  // Layout states
  const [showSiteListDesktop, setShowSiteListDesktop] = useState(true);
  const [showSiteDrawerMobile, setShowSiteDrawerMobile] = useState(false);
  const [showDialoguePane, setShowDialoguePane] = useState(true);
  const [topPanePercent, setTopPanePercent] = useState<number>(() =>
    typeof window !== 'undefined' && window.innerWidth < 768 ? 44 : 58
  );
  const [isDraggingSplit, setIsDraggingSplit] = useState(false);

  // Browser navigation state
  const [currentUrl, setCurrentUrl] = useState(activeSite?.url || 'https://www.youtube.com');
  const [addressDraft, setAddressDraft] = useState(activeSite?.url || 'https://www.youtube.com');
  const [pageTitle, setPageTitle] = useState(activeSite?.name || 'CineFlow Web');
  const [reloadNonce, setReloadNonce] = useState(0);
  const [webviewPreloadUrl, setWebviewPreloadUrl] = useState<string>('');
  const [blockedPopups, setBlockedPopups] = useState(0);
  const [focusMessage, setFocusMessage] = useState<string | null>(null);
  const [hideWebIframeHint, setHideWebIframeHint] = useState(false);

  // Detected video state from webview preload
  const [videoState, setVideoState] = useState<WebviewVideoState>({
    hasVideo: false,
    hasDirectVideo: false,
    hasVideoIframe: false,
    isPlaying: false,
    currentTime: 0,
    duration: 0,
    title: '',
    url: '',
    trackCount: 0,
    cinemaFocusEnabled: false,
  });

  // Subtitle / Dialogue states
  const [detectedTracks, setDetectedTracks] = useState<DetectedSubtitleTrack[]>([]);
  const [loadingTrackUrl, setLoadingTrackUrl] = useState<string | null>(null);
  const [syncedScript, setSyncedScript] = useState<DialogueLine[]>([]);
  const [scriptLabel, setScriptLabel] = useState<string | null>(null);
  const [subtitleOffset, setSubtitleOffset] = useState(0);
  const [isBatchTranslating, setIsBatchTranslating] = useState(false);
  const [batchProgress, setBatchProgress] = useState<{ done: number; total: number } | null>(null);
  const [liveHistory, setLiveHistory] = useState<DialogueLine[]>([]);

  // Refs for webview, native Android slot, split drag, HLS direct video, and async callbacks
  const topStageRef = useRef<HTMLDivElement>(null);
  const webviewContainerRef = useRef<HTMLDivElement>(null);
  const androidSlotRef = useRef<HTMLDivElement>(null);
  const webviewElRef = useRef<any>(null);
  const splitStageRef = useRef<HTMLDivElement>(null);
  const directVideoRef = useRef<HTMLVideoElement>(null);
  const [hasInnerModal, setHasInnerModal] = useState(false);
  const [ocrDragState, setOcrDragState] = useState<{
    kind: 'move' | 'resize';
    startX: number;
    startY: number;
    origBox: { left: number; top: number; width: number; height: number };
  } | null>(null);
  const settingsRef = useRef(settings);
  const videoStateRef = useRef(videoState);
  const liveHistoryRef = useRef(liveHistory);
  const pageTitleRef = useRef(pageTitle);
  const autoSplitTriggeredUrlRef = useRef<string>('');
  const autoFocusTriggeredUrlRef = useRef<string>('');
  const captionDebounceRef = useRef<number | null>(null);
  const translatingScriptIdsRef = useRef<Set<string>>(new Set());
  const audioListeningRef = useRef<boolean>(false);
  const ocrScanningRef = useRef<boolean>(false);

  settingsRef.current = settings;
  videoStateRef.current = videoState;
  liveHistoryRef.current = liveHistory;
  pageTitleRef.current = pageTitle;

  // Fetch webview preload file:// path once in Electron
  useEffect(() => {
    if (!isElectron || !window.electronAPI?.getWebviewPreload) return;
    window.electronAPI
      .getWebviewPreload()
      .then((url) => setWebviewPreloadUrl(url))
      .catch(() => {});
  }, [isElectron]);

  // Sync popup blocker setting to Electron main process / Android Native Browser
  useEffect(() => {
    if (isElectron && window.electronAPI?.setPopupBlocker) {
      window.electronAPI.setPopupBlocker(settings.blockWebPopups).catch(() => {});
    }
    if (isAndroidNativeBrowser && window.AndroidBrowser?.setPopupBlocker) {
      window.AndroidBrowser.setPopupBlocker(settings.blockWebPopups);
    }
  }, [isElectron, isAndroidNativeBrowser, settings.blockWebPopups]);

  // Native Android Top-Level WebView lifecycle (URL load, pixel bounds sync, visibility, events)
  useEffect(() => {
    if (!isAndroidNativeBrowser || !window.AndroidBrowser) return;
    window.AndroidBrowser.loadUrl(currentUrl);
  }, [isAndroidNativeBrowser, currentUrl, reloadNonce]);

  useEffect(() => {
    if (!isAndroidNativeBrowser || !window.AndroidBrowser) return;
    const shouldShow =
      isVisibleTab && !hasExternalModal && !hasInnerModal && !showSiteDrawerMobile;
    window.AndroidBrowser.setVisible(shouldShow);

    const syncBounds = () => {
      if (!shouldShow || !androidSlotRef.current || !window.AndroidBrowser) return;
      const rect = androidSlotRef.current.getBoundingClientRect();
      if (rect.width > 10 && rect.height > 10) {
        window.AndroidBrowser.setBounds(rect.left, rect.top, rect.width, rect.height);
      }
    };

    syncBounds();
    const t1 = window.setTimeout(syncBounds, 60);
    const t2 = window.setTimeout(syncBounds, 260);
    window.addEventListener('resize', syncBounds);
    window.addEventListener('orientationchange', syncBounds);

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && androidSlotRef.current) {
      ro = new ResizeObserver(syncBounds);
      ro.observe(androidSlotRef.current);
    }

    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.removeEventListener('resize', syncBounds);
      window.removeEventListener('orientationchange', syncBounds);
      ro?.disconnect();
    };
  }, [
    isAndroidNativeBrowser,
    isVisibleTab,
    hasExternalModal,
    hasInnerModal,
    showSiteDrawerMobile,
    showDialoguePane,
    topPanePercent,
    isDraggingSplit,
  ]);

  // Listen to Electron network subtitle sniffer & popup blocker notifications
  useEffect(() => {
    if (!isElectron || !window.electronAPI) return;
    const unsubSub = window.electronAPI.onSubtitleTrackDetected((track) => {
      setDetectedTracks((prev) => {
        if (prev.some((t) => t.url === track.url)) return prev;
        return [track, ...prev].slice(0, 12);
      });
    });
    const unsubPop = window.electronAPI.onPopupBlocked(() => {
      setBlockedPopups((n) => n + 1);
    });
    return () => {
      unsubSub();
      unsubPop();
    };
  }, [isElectron]);

  // Switch site when activeSite changes
  useEffect(() => {
    if (!activeSite) return;
    setCurrentUrl(activeSite.url);
    setAddressDraft(activeSite.url);
    setPageTitle(activeSite.name);
    setDetectedTracks([]);
    setBlockedPopups(0);
    setVideoState((prev) => ({
      ...prev,
      hasVideo: false,
      isPlaying: false,
      currentTime: 0,
      duration: 0,
      cinemaFocusEnabled: false,
    }));
  }, [activeSite?.id]);

  // Helper: translate a live dialogue line with rolling context and update state
  const translateAndStoreLiveLine = useCallback(
    async (lineId: string, originalText: string, speaker?: string) => {
      const recent = liveHistoryRef.current
        .filter((l) => l.id !== lineId && l.translatedText)
        .slice(0, 6)
        .reverse()
        .map((l) => ({
          speaker: l.speaker,
          originalText: l.originalText,
          translatedText: l.translatedText,
        }));

      try {
        const res = await translateContextualDialogue(
          originalText,
          settingsRef.current,
          {
            movieTitle: videoStateRef.current.title || pageTitleRef.current,
            recentHistory: recent,
          },
          speaker
        );
        setLiveHistory((prev) =>
          prev.map((item) =>
            item.id === lineId
              ? {
                  ...item,
                  translatedText: res.translatedText,
                  note: res.note || item.note,
                  isTranslating: false,
                }
              : item
          )
        );
      } catch {
        setLiveHistory((prev) =>
          prev.map((item) =>
            item.id === lineId ? { ...item, isTranslating: false } : item
          )
        );
      }
    },
    []
  );

  // Smart live DOM / WebVTT caption ingestion with streaming prefix stabilization
  const handleIncomingWebCaption = useCallback(
    (rawText: string, timeSec: number, source: string) => {
      // When user is actively listening to original movie audio (e.g. overriding bad Vietsub on a movie site),
      // ignore noisy web DOM captions unless the user manually highlighted text!
      if ((audioListeningRef.current || ocrScanningRef.current) && source !== 'selected-text') {
        return;
      }
      const cleaned = rawText.trim();
      if (!cleaned) return;

      const latest = liveHistoryRef.current[0];
      const now = Date.now();

      // Skip exact duplicate of latest line
      if (latest && latest.originalText.toLowerCase() === cleaned.toLowerCase()) {
        return;
      }

      // Check if streaming caption is incrementally expanding the latest line (common on YouTube auto-CC)
      const isIncrementalUpdate =
        latest &&
        latest.source === source &&
        cleaned.length > latest.originalText.length &&
        cleaned.toLowerCase().startsWith(latest.originalText.toLowerCase().slice(0, 18)) &&
        Math.abs((timeSec || 0) - latest.startTime) < 6;

      if (isIncrementalUpdate && latest) {
        const lineId = latest.id;
        setLiveHistory((prev) =>
          prev.map((item) =>
            item.id === lineId
              ? { ...item, originalText: cleaned, isTranslating: true }
              : item
          )
        );

        if (captionDebounceRef.current) window.clearTimeout(captionDebounceRef.current);
        const isSentenceDone = /[.?!。？！]$/.test(cleaned);
        captionDebounceRef.current = window.setTimeout(
          () => {
            void translateAndStoreLiveLine(lineId, cleaned, latest.speaker);
          },
          isSentenceDone ? 120 : 480
        );
        return;
      }

      const id = createId(`cap-${now.toString(36)}`);
      const newLine: DialogueLine = {
        id,
        startTime: timeSec || videoStateRef.current.currentTime || 0,
        endTime: (timeSec || videoStateRef.current.currentTime || 0) + 4,
        originalText: cleaned,
        isTranslating: true,
        isLive: true,
        source,
      };
      setLiveHistory((prev) => [newLine, ...prev].slice(0, 120));

      if (captionDebounceRef.current) window.clearTimeout(captionDebounceRef.current);
      const isSentenceDone = /[.?!。？！]$/.test(cleaned);
      captionDebounceRef.current = window.setTimeout(
        () => {
          void translateAndStoreLiveLine(id, cleaned);
        },
        isSentenceDone ? 80 : 320
      );
    },
    [translateAndStoreLiveLine]
  );

  // Listen to native Android top-level WebView events (URL, title, video state, captions, focus/mask)
  useEffect(() => {
    if (!isAndroidNativeBrowser) return;
    const onBrowserEv = (ev: Event) => {
      const detail = (ev as CustomEvent<any>).detail;
      if (!detail) return;
      if (detail.type === 'navigated') {
        if (detail.url) setAddressDraft(detail.url);
        if (detail.title) setPageTitle(detail.title);
      } else if (detail.type === 'title') {
        if (detail.title) setPageTitle(detail.title);
      } else if (detail.type === 'popup-blocked') {
        setBlockedPopups((n) => n + 1);
      } else if (detail.type === 'video-state') {
        setVideoState((prev) => ({
          ...prev,
          hasVideo: Boolean(detail.hasVideo),
          hasDirectVideo: Boolean(detail.hasDirectVideo),
          hasVideoIframe: Boolean(detail.hasVideoIframe),
          isPlaying: Boolean(detail.isPlaying),
          currentTime: Number(detail.currentTime) || 0,
          duration: Number(detail.duration) || 0,
          title: detail.title || prev.title,
          url: detail.url || prev.url,
          cinemaFocusEnabled: Boolean(detail.cinemaFocusEnabled),
          hardsubMaskEnabled: Boolean(detail.hardsubMaskEnabled),
        }));
      } else if (detail.type === 'caption') {
        if (detail.text) {
          handleIncomingWebCaption(detail.text, Number(detail.currentTime) || 0, 'dom-caption');
        }
      } else if (detail.type === 'focus-changed') {
        setVideoState((prev) => ({ ...prev, cinemaFocusEnabled: Boolean(detail.enabled) }));
      } else if (detail.type === 'mask-changed') {
        setVideoState((prev) => ({ ...prev, hardsubMaskEnabled: Boolean(detail.enabled) }));
      }
    };
    window.addEventListener('cineflow-android-browser', onBrowserEv);
    return () => {
      window.removeEventListener('cineflow-android-browser', onBrowserEv);
      window.AndroidBrowser?.setVisible(false);
    };
  }, [isAndroidNativeBrowser, handleIncomingWebCaption]);

  // Audio Capture & Real-time Translation Hook (PC Loopback / Mic / Browser Speech)
  const audio = useMovieAudioTranslator({
    settings,
    movieTitle: videoState.title || pageTitle,
    getCurrentTime: () => videoStateRef.current.currentTime,
    getRecentHistory: () =>
      liveHistoryRef.current
        .slice(0, 6)
        .reverse()
        .map((l) => ({
          speaker: l.speaker,
          originalText: l.originalText,
          translatedText: l.translatedText,
        })),
    onLineCaptured: (line) => {
      setLiveHistory((prev) => [line, ...prev].slice(0, 120));
      setShowDialoguePane(true);
    },
    onLineUpdated: (lineId, patch) => {
      setLiveHistory((prev) =>
        prev.map((item) => (item.id === lineId ? { ...item, ...patch } : item))
      );
    },
  });
  audioListeningRef.current = audio.isListening;

  // Real-Time Video Screen Subtitle OCR (PC Electron capturePage+Tesseract / Android PixelCopy+ML Kit / Gemini Vision)
  const screenOcr = useVideoScreenOcr({
    stageRef: topStageRef,
    settings,
    movieTitle: videoState.title || pageTitle,
    getCurrentTime: () => videoStateRef.current.currentTime,
    getRecentHistory: () =>
      liveHistoryRef.current
        .slice(0, 6)
        .reverse()
        .map((l) => ({
          speaker: l.speaker,
          originalText: l.originalText,
          translatedText: l.translatedText,
        })),
    onLineCaptured: (line) => {
      setLiveHistory((prev) => [line, ...prev].slice(0, 120));
      setShowDialoguePane(true);
    },
    onLineUpdated: (lineId, patch) => {
      setLiveHistory((prev) =>
        prev.map((item) => (item.id === lineId ? { ...item, ...patch } : item))
      );
    },
    onBeforeStart: () => {
      // Automatically turn off Hardsub Mask blur so OCR sees crisp unblurred letters!
      if (videoStateRef.current.hardsubMaskEnabled) {
        if (isAndroidNativeBrowser && window.AndroidBrowser) {
          window.AndroidBrowser.toggleHardsubMask(false);
        } else if (isElectron && webviewElRef.current) {
          try {
            webviewElRef.current.send('cineflow:toggle-hardsub-mask', false);
          } catch {
            // ignore
          }
        }
        setVideoState((prev) => ({ ...prev, hardsubMaskEnabled: false }));
      }
    },
  });
  ocrScanningRef.current = screenOcr.isScanning;

  // Smooth PC drag/resize handler for the adjustable cyan subtitle OCR scan box
  useEffect(() => {
    if (!ocrDragState) return;
    const onMove = (ev: MouseEvent) => {
      const stage = topStageRef.current;
      if (!stage) return;
      const r = stage.getBoundingClientRect();
      if (r.width < 40 || r.height < 40) return;
      const dx = (ev.clientX - ocrDragState.startX) / r.width;
      const dy = (ev.clientY - ocrDragState.startY) / r.height;
      const orig = ocrDragState.origBox;
      if (ocrDragState.kind === 'move') {
        screenOcr.setBox({
          ...orig,
          left: orig.left + dx,
          top: orig.top + dy,
        });
      } else {
        screenOcr.setBox({
          ...orig,
          width: orig.width + dx,
          height: orig.height + dy,
        });
      }
    };
    const onUp = () => setOcrDragState(null);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [ocrDragState, screenOcr.setBox]);

  // Mount native Electron <webview> cleanly with preload bridge
  useEffect(() => {
    if (!isElectron || !webviewContainerRef.current) return;
    if (!webviewPreloadUrl) return;

    const container = webviewContainerRef.current;
    container.innerHTML = '';

    const wv: any = document.createElement('webview');
    wv.setAttribute('src', currentUrl);
    wv.setAttribute('partition', 'persist:cineflow_apps');
    wv.setAttribute('preload', webviewPreloadUrl);
    wv.setAttribute('allowpopups', 'false');
    wv.style.width = '100%';
    wv.style.height = '100%';
    wv.style.border = '0';
    wv.style.background = '#000';

    const onNavigate = (e: any) => {
      if (e?.url) {
        setAddressDraft(e.url);
        window.electronAPI?.resetDetectedLanguage?.().catch(() => {});
      }
    };

    const onTitleUpdated = (e: any) => {
      if (e?.title) setPageTitle(e.title);
    };

    const onIpcMessage = (event: any) => {
      const channel = event?.channel;
      const payload = event?.args?.[0];
      if (!channel || !payload) return;

      if (channel === 'cineflow:video-state') {
        setVideoState(payload as WebviewVideoState);
        if (payload.title) setPageTitle(payload.title);

        // Auto-open split dialogue pane when a movie starts playing!
        if (
          payload.isPlaying &&
          settingsRef.current.autoOpenSplitOnVideo &&
          autoSplitTriggeredUrlRef.current !== payload.url
        ) {
          autoSplitTriggeredUrlRef.current = payload.url;
          setShowDialoguePane(true);
        }

        // Optional auto-focus movie screen when playback starts
        if (
          payload.isPlaying &&
          settingsRef.current.autoFocusVideoOnPlay &&
          !payload.cinemaFocusEnabled &&
          autoFocusTriggeredUrlRef.current !== payload.url
        ) {
          autoFocusTriggeredUrlRef.current = payload.url;
          try {
            wv.send('cineflow:toggle-cinema-focus', true);
          } catch {
            // ignore
          }
        }
      } else if (channel === 'cineflow:live-caption') {
        handleIncomingWebCaption(payload.text, payload.currentTime || 0, payload.source || 'dom-caption');
      } else if (channel === 'cineflow:cinema-focus-changed') {
        setVideoState((prev) => ({
          ...prev,
          cinemaFocusEnabled: Boolean(payload.enabled),
        }));
        if (payload.reason) {
          setFocusMessage(payload.reason);
          window.setTimeout(() => setFocusMessage(null), 4000);
        }
      } else if (channel === 'cineflow:hardsub-mask-changed') {
        setVideoState((prev) => ({
          ...prev,
          hardsubMaskEnabled: Boolean(payload.enabled),
        }));
      } else if (channel === 'cineflow:text-selected') {
        if (payload.text) {
          setShowDialoguePane(true);
          handleIncomingWebCaption(payload.text, videoStateRef.current.currentTime, 'selected-text');
        }
      }
    };

    wv.addEventListener('did-navigate', onNavigate);
    wv.addEventListener('did-navigate-in-page', onNavigate);
    wv.addEventListener('page-title-updated', onTitleUpdated);
    wv.addEventListener('ipc-message', onIpcMessage);

    container.appendChild(wv);
    webviewElRef.current = wv;

    return () => {
      wv.removeEventListener('did-navigate', onNavigate);
      wv.removeEventListener('did-navigate-in-page', onNavigate);
      wv.removeEventListener('page-title-updated', onTitleUpdated);
      wv.removeEventListener('ipc-message', onIpcMessage);
      webviewElRef.current = null;
      container.innerHTML = '';
    };
  }, [isElectron, webviewPreloadUrl, currentUrl, reloadNonce, handleIncomingWebCaption]);

  // Direct HTML5 / HLS video support when in standard Web browser mode (not Electron & not Android native WebView)
  const directYoutubeId = !hasNativeBrowser ? extractYouTubeId(currentUrl) : null;
  const isDirectVideoUrl =
    !hasNativeBrowser && /\.(mp4|webm|mov|m3u8)(\?|$|#)/i.test(currentUrl.trim());

  useEffect(() => {
    if (!isDirectVideoUrl || !directVideoRef.current) return;
    const video = directVideoRef.current;
    let hls: Hls | null = null;
    if (/\.m3u8(\?|$|#)/i.test(currentUrl) && Hls.isSupported()) {
      hls = new Hls();
      hls.loadSource(currentUrl);
      hls.attachMedia(video);
    } else {
      video.src = currentUrl;
    }
    const onTime = () => {
      setVideoState((prev) => ({
        ...prev,
        hasVideo: true,
        hasDirectVideo: true,
        isPlaying: !video.paused,
        currentTime: video.currentTime || 0,
        duration: video.duration || 0,
      }));
    };
    video.addEventListener('timeupdate', onTime);
    video.addEventListener('play', onTime);
    video.addEventListener('pause', onTime);
    return () => {
      video.removeEventListener('timeupdate', onTime);
      video.removeEventListener('play', onTime);
      video.removeEventListener('pause', onTime);
      hls?.destroy();
    };
  }, [isDirectVideoUrl, currentUrl]);

  // Auto-translate upcoming lines in syncedScript smoothly as movie plays!
  useEffect(() => {
    if (syncedScript.length === 0 || isBatchTranslating) return;
    const effTime = Math.max(0, videoState.currentTime + subtitleOffset);
    const currentIdx = syncedScript.findIndex(
      (l) => effTime >= l.startTime - 1 && effTime <= l.endTime + 1
    );
    const startIndex = currentIdx >= 0 ? currentIdx : 0;
    const windowLines = syncedScript.slice(startIndex, startIndex + 4);
    const toTranslate = windowLines.filter(
      (l) => !l.translatedText?.trim() && !translatingScriptIdsRef.current.has(l.id)
    );
    if (toTranslate.length === 0) return;

    toTranslate.forEach((line) => {
      translatingScriptIdsRef.current.add(line.id);
      const lineIdx = syncedScript.findIndex((x) => x.id === line.id);
      const prevLines = syncedScript
        .slice(Math.max(0, lineIdx - 5), lineIdx)
        .filter((x) => x.translatedText)
        .map((x) => ({
          speaker: x.speaker,
          originalText: x.originalText,
          translatedText: x.translatedText,
        }));

      translateContextualDialogue(
        line.originalText,
        settingsRef.current,
        {
          movieTitle: videoStateRef.current.title || pageTitleRef.current,
          recentHistory: prevLines,
        },
        line.speaker
      )
        .then((res) => {
          setSyncedScript((prev) =>
            prev.map((item) =>
              item.id === line.id
                ? { ...item, translatedText: res.translatedText, note: res.note || item.note }
                : item
            )
          );
        })
        .catch(() => {})
        .finally(() => {
          translatingScriptIdsRef.current.delete(line.id);
        });
    });
  }, [syncedScript, videoState.currentTime, subtitleOffset, isBatchTranslating]);

  // Broadcast live spotlight & history to PC -> Mobile LAN Companion Server
  useEffect(() => {
    if (!isElectron || !window.electronAPI?.broadcastCompanion) return;
    const effTime = Math.max(0, videoState.currentTime + subtitleOffset);
    const activeScriptLine =
      syncedScript.length > 0
        ? syncedScript.find((l) => effTime >= l.startTime && effTime <= l.endTime) || syncedScript[0]
        : null;
    const cur = activeScriptLine || liveHistory[0] || null;
    const histSource = syncedScript.length > 0 ? syncedScript.slice(0, 35) : liveHistory.slice(0, 35);

    window.electronAPI
      .broadcastCompanion({
        movieTitle: videoState.title || pageTitle || 'CineFlow PC',
        siteName: activeSite?.name || '',
        currentLine: cur
          ? {
              speaker: cur.speaker,
              originalText: cur.originalText,
              translatedText: cur.translatedText,
              note: cur.note,
              timeLabel: cur.startTime > 0 ? formatDuration(cur.startTime) : '',
            }
          : null,
        history: histSource.map((l) => ({
          speaker: l.speaker,
          originalText: l.originalText,
          translatedText: l.translatedText,
          note: l.note,
          timeLabel: l.startTime > 0 ? formatDuration(l.startTime) : '',
        })),
        sites: sites.map((s) => ({ name: s.name, url: s.url, iconEmoji: s.iconEmoji })),
      })
      .catch(() => {});
  }, [
    isElectron,
    videoState.title,
    videoState.currentTime,
    pageTitle,
    activeSite?.name,
    syncedScript,
    subtitleOffset,
    liveHistory,
    sites,
  ]);

  // Resizable Split Drag Handlers (Mouse + Touch)
  useEffect(() => {
    if (!isDraggingSplit) return;

    const handleMove = (clientY: number) => {
      const container = splitStageRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      if (rect.height <= 0) return;
      const pct = ((clientY - rect.top) / rect.height) * 100;
      setTopPanePercent(Math.max(25, Math.min(82, Math.round(pct))));
    };

    const onMouseMove = (e: MouseEvent) => handleMove(e.clientY);
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches[0]) handleMove(e.touches[0].clientY);
    };
    const onUp = () => setIsDraggingSplit(false);

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('touchmove', onTouchMove, { passive: true });
    window.addEventListener('touchend', onUp);
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onUp);
    };
  }, [isDraggingSplit]);

  // Browser actions
  const handleNavigateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const normalized = normalizeUrl(addressDraft);
    if (!normalized) return;
    setCurrentUrl(normalized);
  };

  const handleGoBack = () => {
    if (isAndroidNativeBrowser) {
      window.AndroidBrowser?.goBack();
      return;
    }
    try {
      if (webviewElRef.current?.canGoBack?.()) webviewElRef.current.goBack();
    } catch {
      // ignore
    }
  };

  const handleGoForward = () => {
    if (isAndroidNativeBrowser) {
      window.AndroidBrowser?.goForward();
      return;
    }
    try {
      if (webviewElRef.current?.canGoForward?.()) webviewElRef.current.goForward();
    } catch {
      // ignore
    }
  };

  const handleReload = () => {
    if (isAndroidNativeBrowser) {
      window.AndroidBrowser?.reload();
      return;
    }
    if (isElectron && webviewElRef.current?.reload) {
      try {
        webviewElRef.current.reload();
        return;
      } catch {
        // fallback
      }
    }
    setReloadNonce((n) => n + 1);
  };

  const handleToggleCinemaFocus = () => {
    if (isAndroidNativeBrowser) {
      const next = !videoState.cinemaFocusEnabled;
      window.AndroidBrowser?.toggleCinemaFocus(next);
      if (next) setShowDialoguePane(true);
      return;
    }
    if (!isElectron || !webviewElRef.current) {
      setFocusMessage('Tính năng Phóng to khung video web hoạt động trên bản PC Desktop & Android APK.');
      window.setTimeout(() => setFocusMessage(null), 3500);
      return;
    }
    const next = !videoState.cinemaFocusEnabled;
    try {
      webviewElRef.current.send('cineflow:toggle-cinema-focus', next);
      if (next) setShowDialoguePane(true);
    } catch {
      // ignore
    }
  };

  const handleToggleHardsubMask = () => {
    if (isAndroidNativeBrowser) {
      window.AndroidBrowser?.toggleHardsubMask(!videoState.hardsubMaskEnabled);
      return;
    }
    if (!isElectron || !webviewElRef.current) return;
    const next = !videoState.hardsubMaskEnabled;
    try {
      webviewElRef.current.send('cineflow:toggle-hardsub-mask', next);
    } catch {
      // ignore
    }
  };

  const handleEnableNativeCaptions = () => {
    if (isElectron && webviewElRef.current) {
      try {
        webviewElRef.current.send('cineflow:enable-native-captions');
      } catch {
        // ignore
      }
    }
  };

  const handleSeekWebVideo = (timeSec: number) => {
    if (isAndroidNativeBrowser) {
      window.AndroidBrowser?.seekVideo(timeSec);
      return;
    }
    if (isElectron && webviewElRef.current) {
      try {
        webviewElRef.current.send('cineflow:seek-video', timeSec);
      } catch {
        // ignore
      }
    } else if (directVideoRef.current) {
      directVideoRef.current.currentTime = timeSec;
    }
  };

  const handleLoadDetectedTrack = async (track: DetectedSubtitleTrack) => {
    if (!window.electronAPI?.fetchSubtitle) return;
    setLoadingTrackUrl(track.url);
    try {
      const { text } = await window.electronAPI.fetchSubtitle(track.url);
      const { dialogues } = parseSubtitleFile(text, track.label);
      if (dialogues.length > 0) {
        setSyncedScript(dialogues);
        setScriptLabel(track.label);
        setSubtitleOffset(0);
        setShowDialoguePane(true);
      } else {
        setFocusMessage('Tệp phụ đề bắt được chưa đúng định dạng văn bản (.vtt/.srt/timedtext).');
        window.setTimeout(() => setFocusMessage(null), 3500);
      }
    } catch (err: any) {
      setFocusMessage(err?.message || 'Không tải được phụ đề từ trang web.');
      window.setTimeout(() => setFocusMessage(null), 3500);
    } finally {
      setLoadingTrackUrl(null);
    }
  };

  const handleBatchTranslateScript = async () => {
    if (syncedScript.length === 0 || isBatchTranslating) return;
    setIsBatchTranslating(true);
    setBatchProgress({ done: 0, total: syncedScript.length });
    try {
      const map = await translateAllDialogues(
        syncedScript,
        [],
        settings,
        (done, total, partial) => {
          setBatchProgress({ done, total });
          setSyncedScript((prev) =>
            prev.map((l) => (partial[l.id] ? { ...l, translatedText: partial[l.id] } : l))
          );
        },
        true,
        videoState.title || pageTitle
      );
      setSyncedScript((prev) =>
        prev.map((l) => (map[l.id] ? { ...l, translatedText: map[l.id] } : l))
      );
    } finally {
      setIsBatchTranslating(false);
      setBatchProgress(null);
    }
  };

  const handleSubmitManualText = async (text: string, speaker?: string) => {
    const cleaned = text.trim();
    if (!cleaned) return;
    const id = createId('man');
    const newLine: DialogueLine = {
      id,
      startTime: videoState.currentTime || 0,
      endTime: (videoState.currentTime || 0) + 4,
      speaker,
      originalText: cleaned,
      isTranslating: true,
      isLive: true,
      source: 'manual',
    };
    setLiveHistory((prev) => [newLine, ...prev].slice(0, 120));
    await translateAndStoreLiveLine(id, cleaned, speaker);
  };

  const handleUpdateLineTranslation = (lineId: string, translatedText: string, note?: string) => {
    setSyncedScript((prev) =>
      prev.map((l) => (l.id === lineId ? { ...l, translatedText, note: note ?? l.note } : l))
    );
    setLiveHistory((prev) =>
      prev.map((l) =>
        l.id === lineId ? { ...l, translatedText, note: note ?? l.note, isTranslating: false } : l
      )
    );
  };

  const handleRetranslateLine = async (line: DialogueLine) => {
    handleUpdateLineTranslation(line.id, 'Đang dịch lại...', line.note);
    const res = await translateContextualDialogue(
      line.originalText,
      settings,
      {
        movieTitle: videoState.title || pageTitle,
        recentHistory: liveHistory
          .filter((x) => x.id !== line.id && x.translatedText)
          .slice(0, 6)
          .reverse()
          .map((x) => ({
            speaker: x.speaker,
            originalText: x.originalText,
            translatedText: x.translatedText,
          })),
      },
      line.speaker
    );
    handleUpdateLineTranslation(line.id, res.translatedText, res.note);
  };

  const navigateToSite = useCallback((site: ExternalApp) => {
    onSelectSiteId(site.id);
    setPageTitle(site.name);
    setAddressDraft(site.url);
    setDetectedTracks([]);
    if (site.url === currentUrl) {
      if (isAndroidNativeBrowser) {
        window.AndroidBrowser?.loadUrl(site.url);
      } else if (isElectron && webviewElRef.current?.loadURL) {
        try {
          webviewElRef.current.loadURL(site.url);
        } catch {
          setReloadNonce((n) => n + 1);
        }
      } else {
        setReloadNonce((n) => n + 1);
      }
    } else {
      setCurrentUrl(site.url);
    }
  }, [currentUrl, isAndroidNativeBrowser, isElectron, onSelectSiteId]);

  const handleOpenExternal = () => {
    if (window.electronAPI?.openExternal) {
      window.electronAPI.openExternal(addressDraft || currentUrl);
    } else {
      window.open(addressDraft || currentUrl, '_blank', 'noopener,noreferrer');
    }
  };

  return (
    <div className="relative flex h-[calc(100vh-4.6rem)] md:h-[calc(100vh-1.5rem)] rounded-2xl overflow-hidden border border-white/10 bg-[#070b14] shadow-2xl">
      {/* DESKTOP LEFT PANEL: MOVIE SITES LINK LIST */}
      {showSiteListDesktop && (
        <div className="hidden md:block w-64 lg:w-72 shrink-0 h-full">
          <SiteListPanel
            sites={sites}
            activeSiteId={activeSite?.id || null}
            onSelectSite={navigateToSite}
            onQuickAddSite={onQuickAddSite}
            onOpenDetailedAdd={onOpenDetailedAdd}
            onEditSite={onEditSite}
            onTogglePinSite={onTogglePinSite}
            onDeleteSite={onDeleteSite}
          />
        </div>
      )}

      {/* MOBILE DRAWER FOR MOVIE SITES LIST */}
      {showSiteDrawerMobile && (
        <div
          className="cf-modal-backdrop md:hidden fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex"
          onClick={() => setShowSiteDrawerMobile(false)}
        >
          <div className="cf-drawer-left w-[84%] max-w-xs h-full" onClick={(e) => e.stopPropagation()}>
            <SiteListPanel
              sites={sites}
              activeSiteId={activeSite?.id || null}
              onSelectSite={(site) => {
                onSelectSiteId(site.id);
                setCurrentUrl(site.url);
                setAddressDraft(site.url);
                setPageTitle(site.name);
              }}
              onQuickAddSite={onQuickAddSite}
              onOpenDetailedAdd={onOpenDetailedAdd}
              onEditSite={onEditSite}
              onTogglePinSite={onTogglePinSite}
              onDeleteSite={onDeleteSite}
              onCloseMobileDrawer={() => setShowSiteDrawerMobile(false)}
            />
          </div>
        </div>
      )}

      {/* MAIN RIGHT STAGE: TOP MOVIE SCREEN + BOTTOM DIALOGUE & TRANSLATION FRAME */}
      <div className="flex-1 min-w-0 flex flex-col h-full">
        {/* TOP BROWSER & CINEMA TOOLBAR */}
        <div className="px-2 py-1.5 sm:px-2.5 sm:py-2 bg-[#101626] border-b border-white/10 flex items-center gap-1 sm:gap-1.5 shrink-0 overflow-x-auto">
          {/* Toggle Site List (Desktop & Mobile) */}
          <button
            onClick={() => {
              if (window.innerWidth < 768) {
                setShowSiteDrawerMobile(true);
              } else {
                setShowSiteListDesktop((v) => !v);
              }
            }}
            className="px-2 py-1.5 rounded-xl bg-white/8 hover:bg-white/15 text-slate-200 text-xs font-bold flex items-center gap-1 cursor-pointer shrink-0"
            title="Ẩn/Hiện danh sách trang chiếu phim"
          >
            {showSiteListDesktop ? (
              <PanelLeftClose className="w-4 h-4 text-amber-400" />
            ) : (
              <PanelLeftOpen className="w-4 h-4 text-amber-400" />
            )}
            <span className="md:hidden text-[11px]">Web</span>
          </button>

          {/* Back / Forward / Reload / Site Home */}
          {hasNativeBrowser && (
            <div className="flex items-center gap-0.5 shrink-0">
              <button
                onClick={handleGoBack}
                className="p-1.5 rounded-lg hover:bg-white/12 text-slate-300 cursor-pointer"
                title="Quay lại"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={handleGoForward}
                className="p-1.5 rounded-lg hover:bg-white/12 text-slate-300 cursor-pointer"
                title="Tiến tới"
              >
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <button
            onClick={handleReload}
            className="p-1.5 rounded-lg hover:bg-white/12 text-slate-300 cursor-pointer shrink-0"
            title="Tải lại trang"
          >
            <RotateCw className="w-3.5 h-3.5" />
          </button>

          {activeSite && (
            <button
              onClick={() => navigateToSite(activeSite)}
              className="hidden sm:flex p-1.5 rounded-lg hover:bg-white/12 text-slate-300 cursor-pointer shrink-0"
              title={`Về trang chủ ${activeSite.name}`}
            >
              <Home className="w-3.5 h-3.5" />
            </button>
          )}

          {/* Editable Address Bar */}
          <form onSubmit={handleNavigateSubmit} className="flex-1 min-w-[100px] flex items-center">
            <div className="relative flex-1">
              <Globe className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={addressDraft}
                onChange={(e) => setAddressDraft(e.target.value)}
                placeholder="Nhập đường dẫn trang phim (VD: https://youtube.com)..."
                className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-slate-950 border border-white/10 text-xs text-slate-100 focus:outline-none focus:border-amber-500/70"
              />
            </div>
          </form>

          {/* Detected Movie Indicator */}
          {videoState.hasVideo && (
            <span className="hidden xl:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-emerald-500/15 border border-emerald-500/35 text-[11px] font-bold text-emerald-300 shrink-0">
              <Film className="w-3.5 h-3.5" />
              {videoState.isPlaying ? 'Đang chiếu' : 'Đã thấy phim'}
              {videoState.currentTime > 0 ? ` • ${formatDuration(videoState.currentTime)}` : ''}
            </span>
          )}

          {/* Cinema Focus Mode Toggle (Isolate Movie Screen on Top!) */}
          {hasNativeBrowser && (
            <button
              onClick={handleToggleCinemaFocus}
              className={`flex items-center gap-1.5 px-2 py-1.5 sm:px-2.5 rounded-xl text-xs font-extrabold border transition cursor-pointer shrink-0 ${
                videoState.cinemaFocusEnabled
                  ? 'bg-amber-500 text-slate-950 border-amber-400 shadow-lg shadow-amber-500/25'
                  : videoState.hasVideo
                    ? 'bg-amber-500/20 hover:bg-amber-500/30 border-amber-500/50 text-amber-300'
                    : 'bg-white/8 hover:bg-white/15 border-white/10 text-slate-300'
              }`}
              title="Phóng to riêng màn hình chiếu phim ở khung trên (ẩn thanh menu/quảng cáo trang web), giữ nguyên khung dịch thoại ở dưới"
            >
              {videoState.cinemaFocusEnabled ? (
                <>
                  <Minimize2 className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Thoát phóng to</span>
                </>
              ) : (
                <>
                  <Maximize2 className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Chỉ chiếu phim</span>
                </>
              )}
            </button>
          )}

          {/* Hardsub Mask Toggle (Cover bad burned-in Vietsub on movies without a CC off button!) */}
          {hasNativeBrowser && (
            <button
              onClick={handleToggleHardsubMask}
              className={`flex items-center gap-1 px-2 py-1.5 sm:px-2.5 rounded-xl text-xs font-bold border transition cursor-pointer shrink-0 ${
                videoState.hardsubMaskEnabled
                  ? 'bg-sky-500/25 border-sky-400/60 text-sky-200 shadow-md shadow-sky-500/15'
                  : 'bg-white/8 hover:bg-white/15 border-white/10 text-slate-300'
              }`}
              title="Làm mờ dải phụ đề Vietsub đốt cứng bị dịch sai ở đáy video (dành cho phim không có nút tắt phụ đề)"
            >
              <EyeOff className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">
                {videoState.hardsubMaskEnabled ? 'Đang che sub cũ' : 'Che sub cũ'}
              </span>
            </button>
          )}

          {/* Enable Web Native CC Shortcut */}
          {isElectron && videoState.hasDirectVideo && (
            <button
              onClick={handleEnableNativeCaptions}
              className="hidden lg:flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white/8 hover:bg-white/15 text-slate-200 text-xs font-semibold cursor-pointer shrink-0"
              title="Tự động bật phụ đề (CC) trên trình phát web để bắt lời thoại nhanh nhất"
            >
              <Subtitles className="w-3.5 h-3.5 text-sky-400" />
              Bật CC
            </button>
          )}

          {/* Popup Blocker Toggle */}
          {isElectron && (
            <button
              onClick={() => onUpdateSettings({ blockWebPopups: !settings.blockWebPopups })}
              className={`hidden sm:flex items-center gap-1 px-2 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer shrink-0 ${
                settings.blockWebPopups
                  ? 'bg-emerald-500/12 border-emerald-500/30 text-emerald-300'
                  : 'bg-white/8 border-white/10 text-slate-400'
              }`}
              title="Chặn cửa sổ quảng cáo bật lên từ trang web chiếu phim"
            >
              {settings.blockWebPopups ? (
                <ShieldCheck className="w-3.5 h-3.5" />
              ) : (
                <ShieldOff className="w-3.5 h-3.5" />
              )}
              {blockedPopups > 0 && <span className="text-[10px] font-mono">{blockedPopups}</span>}
            </button>
          )}

          {/* Show/Hide Bottom Dialogue Translator */}
          <button
            onClick={() => setShowDialoguePane((v) => !v)}
            className={`flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-extrabold border transition cursor-pointer shrink-0 ${
              showDialoguePane
                ? 'bg-violet-500/20 border-violet-500/45 text-violet-200'
                : 'bg-white/8 border-white/10 text-slate-300 hover:bg-white/15'
            }`}
            title="Ẩn/Hiện khung lời thoại & dịch phía dưới"
          >
            <Sparkles className="w-3.5 h-3.5 text-amber-400" />
            <span className="hidden sm:inline">Khung dịch</span>
            {showDialoguePane ? (
              <ChevronDown className="w-3.5 h-3.5" />
            ) : (
              <ChevronUp className="w-3.5 h-3.5" />
            )}
          </button>

          {/* Open External */}
          <button
            onClick={handleOpenExternal}
            className="p-1.5 rounded-xl bg-white/8 hover:bg-white/15 text-slate-300 cursor-pointer shrink-0"
            title="Mở trang web bằng trình duyệt ngoài"
          >
            <ExternalLink className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* TOAST / FOCUS MESSAGE / WEB-MODE HINT */}
        {focusMessage && (
          <div className="px-3 py-1.5 bg-amber-500/15 border-b border-amber-500/30 text-amber-200 text-xs flex items-center justify-between shrink-0">
            <span>{focusMessage}</span>
            <button onClick={() => setFocusMessage(null)} className="text-amber-300 font-bold cursor-pointer">
              ✕
            </button>
          </div>
        )}

        {!hasNativeBrowser && !directYoutubeId && !isDirectVideoUrl && !hideWebIframeHint && (
          <div className="px-3 py-1.5 bg-violet-500/12 border-b border-violet-500/25 flex flex-wrap items-center justify-between gap-2 text-[11px] text-violet-200 shrink-0">
            <div className="flex items-center gap-1.5 min-w-0 flex-1">
              <Info className="w-3.5 h-3.5 text-violet-400 shrink-0" />
              <span className="leading-snug">
                Trên trình duyệt Web/Mobile, một số trang như Netflix/YouTube chặn nhúng iframe. Hãy dán link video YouTube/MP4/HLS trực tiếp, hoặc chạy bản{' '}
                <strong className="text-white">CineFlow PC (Electron)</strong> để nhúng tự do mọi trang phim &amp; tự bắt phụ đề!
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                onClick={handleOpenExternal}
                className="px-2 py-0.5 rounded bg-violet-500 text-white font-bold cursor-pointer"
              >
                Mở tab ngoài ↗
              </button>
              <button
                onClick={() => setHideWebIframeHint(true)}
                className="px-1.5 py-0.5 text-slate-400 hover:text-white cursor-pointer"
              >
                Ẩn
              </button>
            </div>
          </div>
        )}

        {/* RESIZABLE SPLIT STAGE: TOP (MOVIE SCREEN) + BOTTOM (DIALOGUE & TRANSLATION FRAME) */}
        <div ref={splitStageRef} className="flex-1 min-h-0 flex flex-col relative overflow-hidden">
          {/* TOP PANE: MOVIE SCREEN / STREAMING WEBSITE */}
          <div
            ref={topStageRef}
            className={`relative bg-black w-full min-h-0 overflow-hidden ${
              isDraggingSplit ? '' : 'transition-[height] duration-200 ease-out'
            }`}
            style={{
              height: showDialoguePane ? `${topPanePercent}%` : '100%',
            }}
          >
            {isElectron ? (
              <div ref={webviewContainerRef} className="w-full h-full" />
            ) : isAndroidNativeBrowser ? (
              <div
                ref={androidSlotRef}
                className="w-full h-full bg-black flex items-center justify-center text-xs text-slate-500"
              >
                Đang tải trang phim trên trình duyệt gốc Android...
              </div>
            ) : directYoutubeId ? (
              <iframe
                key={`yt-${directYoutubeId}-${reloadNonce}`}
                src={`https://www.youtube.com/embed/${directYoutubeId}?autoplay=0&rel=0&cc_load_policy=1`}
                title={pageTitle}
                className="w-full h-full border-0 bg-black"
                allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
                allowFullScreen
              />
            ) : isDirectVideoUrl ? (
              <video
                ref={directVideoRef}
                controls
                playsInline
                className="w-full h-full bg-black object-contain"
              />
            ) : (
              <iframe
                key={`${currentUrl}-${reloadNonce}`}
                src={currentUrl}
                title={pageTitle}
                className="w-full h-full border-0 bg-slate-950"
                allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
                allowFullScreen
              />
            )}

            {/* PC Interactive Draggable/Resizable Subtitle OCR Scan Box (center is click-through so video stays playable!) */}
            {isElectron && screenOcr.isScanning && (
              <div
                className="absolute z-20 pointer-events-none border-2 border-dashed border-cyan-400/90 bg-cyan-400/[0.05] rounded-lg shadow-[0_0_0_1px_rgba(0,0,0,0.45)]"
                style={{
                  left: `${screenOcr.box.left * 100}%`,
                  top: `${screenOcr.box.top * 100}%`,
                  width: `${screenOcr.box.width * 100}%`,
                  height: `${screenOcr.box.height * 100}%`,
                }}
              >
                {/* Floating mini drag bar above the subtitle strip */}
                <div
                  onMouseDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setOcrDragState({
                      kind: 'move',
                      startX: e.clientX,
                      startY: e.clientY,
                      origBox: { ...screenOcr.box },
                    });
                  }}
                  className="pointer-events-auto absolute -top-6 left-0 flex items-center gap-1.5 px-2 py-0.5 rounded-t-md bg-cyan-500 text-slate-950 text-[10px] font-extrabold cursor-move select-none shadow-md"
                  title="Kéo thanh này để đặt khung quét chữ đúng lên dòng phụ đề trong video"
                >
                  <span>✥ Khung quét chữ</span>
                  <button
                    type="button"
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={screenOcr.scanNow}
                    className="px-1.5 py-0.2 rounded bg-slate-950/20 hover:bg-slate-950/35 text-slate-950 cursor-pointer"
                  >
                    Quét
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={screenOcr.stop}
                    className="px-1 rounded bg-slate-950/20 hover:bg-rose-600 hover:text-white cursor-pointer"
                  >
                    ✕
                  </button>
                </div>

                {/* Bottom-right corner resize handle */}
                <div
                  onMouseDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setOcrDragState({
                      kind: 'resize',
                      startX: e.clientX,
                      startY: e.clientY,
                      origBox: { ...screenOcr.box },
                    });
                  }}
                  className="pointer-events-auto absolute -bottom-1.5 -right-1.5 w-4 h-4 rounded-sm bg-cyan-400 border border-slate-950 cursor-nwse-resize shadow"
                  title="Kéo góc này để chỉnh rộng/cao khung quét chữ"
                />
              </div>
            )}

            {/* Shield overlay during split resize or OCR box drag so webview/iframe never steals mousemove */}
            {(isDraggingSplit || Boolean(ocrDragState)) && (
              <div
                className={`absolute inset-0 z-30 ${
                  isDraggingSplit
                    ? 'cursor-row-resize'
                    : ocrDragState?.kind === 'resize'
                      ? 'cursor-nwse-resize'
                      : 'cursor-move'
                }`}
              />
            )}
          </div>

          {/* DRAGGABLE RESIZE BAR */}
          {showDialoguePane && (
            <div
              onMouseDown={() => setIsDraggingSplit(true)}
              onTouchStart={() => setIsDraggingSplit(true)}
              className="h-5 bg-[#12192b] hover:bg-amber-500/20 border-y border-white/12 flex items-center justify-between px-3 cursor-row-resize select-none shrink-0 transition"
              title="Kéo lên/xuống để chỉnh tỉ lệ Màn hình phim (trên) và Khung dịch thoại (dưới)"
            >
              <span className="text-[10px] font-semibold text-slate-400 truncate max-w-[40%]">
                🎬 {videoState.title || pageTitle}
              </span>
              <div className="flex items-center gap-1 text-slate-400">
                <GripHorizontal className="w-4 h-4 text-amber-400/80" />
              </div>
              <div
                className="flex items-center gap-1"
                onMouseDown={(e) => e.stopPropagation()}
                onTouchStart={(e) => e.stopPropagation()}
              >
                {[
                  { label: '70/30', val: 70 },
                  { label: '58/42', val: 58 },
                  { label: '45/55', val: 45 },
                ].map((preset) => (
                  <button
                    key={preset.label}
                    onClick={() => setTopPanePercent(preset.val)}
                    className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-bold cursor-pointer ${
                      Math.abs(topPanePercent - preset.val) <= 3
                        ? 'bg-amber-500/25 text-amber-300'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* BOTTOM PANE: DIALOGUE & MOST ACCURATE TRANSLATION FRAME */}
          {showDialoguePane && (
            <div
              className={`w-full min-h-0 overflow-hidden ${
                isDraggingSplit ? '' : 'transition-[height] duration-200 ease-out'
              }`}
              style={{
                height: `calc(${100 - topPanePercent}% - 20px)`,
              }}
            >
              <BottomDialogueTranslator
                movieTitle={videoState.title || pageTitle}
                currentTime={videoState.currentTime}
                isVideoPlaying={videoState.isPlaying}
                settings={settings}
                onUpdateSettings={onUpdateSettings}
                syncedScript={syncedScript}
                scriptLabel={scriptLabel}
                subtitleOffset={subtitleOffset}
                onChangeOffset={(delta) => setSubtitleOffset((v) => +(v + delta).toFixed(2))}
                onLoadScriptLines={(lines, label) => {
                  setSyncedScript(lines);
                  setScriptLabel(label);
                  setSubtitleOffset(0);
                }}
                onClearScript={() => {
                  setSyncedScript([]);
                  setScriptLabel(null);
                  setSubtitleOffset(0);
                }}
                onBatchTranslateScript={handleBatchTranslateScript}
                isBatchTranslating={isBatchTranslating}
                batchProgress={batchProgress}
                liveHistory={liveHistory}
                onSubmitManualText={handleSubmitManualText}
                onUpdateLineTranslation={handleUpdateLineTranslation}
                onRetranslateLine={handleRetranslateLine}
                onClearLiveHistory={() => setLiveHistory([])}
                onSeekVideo={handleSeekWebVideo}
                detectedTracks={detectedTracks}
                onLoadDetectedTrack={handleLoadDetectedTrack}
                loadingTrackUrl={loadingTrackUrl}
                audio={audio}
                screenOcr={screenOcr}
                onOpenSettings={onOpenSettings}
                onModalVisibilityChange={setHasInnerModal}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
