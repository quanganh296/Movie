/**
 * CineFlow WebView Preload Bridge
 * Runs inside every embedded movie streaming website (<webview>) on PC Desktop.
 *
 * Capabilities:
 * 1. Auto-detects playing <video> elements & dominant embedded video <iframe> players.
 * 2. Cinema Focus Mode: isolates & expands the movie player cleanly to fill the top pane
 *    while preserving native video controls (play/pause/seek/quality/subtitles).
 * 3. Real-time subtitle & caption capture from:
 *    - HTML5 video.textTracks (WebVTT / TTML / native tracks)
 *    - DOM subtitle overlays (YouTube, Netflix, Bilibili, Disney+, Video.js, JWPlayer, Plyr, Artplayer, DPlayer, generic)
 * 4. Reports live playback time, duration, title, and user text selections back to the CineFlow host.
 */
const { ipcRenderer } = require('electron');

(function initCineFlowWebviewBridge() {
  if (window.__cineflowBridgeLoaded) return;
  window.__cineflowBridgeLoaded = true;

  let cinemaFocusEnabled = false;
  let hardsubMaskEnabled = false;
  let lastCaptionKey = '';
  let lastCaptionSentAt = 0;
  let lastVideoReportAt = 0;
  let lastReportedSec = -1;
  let lastReportedPlaying = null;
  let activeVideoEl = null;
  let focusedTargetEl = null;
  let hiddenSiblings = [];
  let savedInlineStyles = new Map();
  let hookedTracks = new WeakSet();
  let hookedVideos = new WeakSet();

  const FOCUS_STYLE_ID = '__cineflow_cinema_focus_css__';
  const MASK_OVERLAY_ID = '__cineflow_hardsub_mask__';
  const FOCUS_ATTR = 'data-cineflow-focused';
  const ANCESTOR_ATTR = 'data-cineflow-ancestor';

  // Common subtitle/caption DOM selectors across popular streaming sites & web players
  const CAPTION_SELECTORS = [
    // YouTube
    '.ytp-caption-window-container .ytp-caption-segment',
    '.caption-window .ytp-caption-segment',
    // Netflix
    '.player-timedtext-text-container',
    '.player-timedtext span',
    // Bilibili / Bilibili.tv
    '.bpx-player-subtitle-panel-text',
    '.subtitle-item-text',
    '.bstar-subtitle-text',
    // Disney+ / Prime / Crunchyroll / Viki / iQIYI / WeTV
    '.atvwebplayersdk-captions-text',
    '.dss-subtitle-renderer-cue',
    '.vjs-text-track-cue > div',
    '.vjs-text-track-display',
    '.jw-text-track-cue',
    '.jw-captions',
    '.plyr__caption',
    '.art-subtitle',
    '.dplayer-subtitle',
    '.shaka-text-container',
    '.iqp-subtitle',
    '.txp_subtitle',
    '.viki-subtitle',
    // Generic fallback containers
    '[class*="subtitle-text"]',
    '[class*="caption-text"]',
    '[data-purpose="captions-cue-text"]',
  ];

  // Player container selectors to keep site controls intact during Cinema Focus
  const PLAYER_WRAPPER_SELECTORS = [
    '#movie_player',
    '.html5-video-player',
    '.bpx-player-container',
    '.video-js',
    '.jwplayer',
    '.plyr',
    '.art-video-player',
    '.dplayer',
    '.shaka-video-container',
    '[data-uia="video-canvas"]',
    '.watch-video--player-view',
    '.player-container',
    '#player',
    '.video-player',
    '.box-player',
  ];

  function safeSend(channel, payload) {
    try {
      ipcRenderer.sendToHost(channel, payload);
    } catch {
      // ignore if host is unloading
    }
  }

  function cleanCaptionText(raw) {
    if (!raw) return '';
    return String(raw)
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .replace(/\s*\n\s*/g, '\n')
      .replace(/[ \t]{2,}/g, ' ')
      .trim();
  }

  function emitCaption(rawText, source, timeOverride) {
    const text = cleanCaptionText(rawText);
    if (!text || text.length < 1 || text.length > 600) return;

    const now = Date.now();
    const key = text.toLowerCase();
    if (key === lastCaptionKey && now - lastCaptionSentAt < 2500) return;
    lastCaptionKey = key;
    lastCaptionSentAt = now;

    const currentTime =
      typeof timeOverride === 'number' && Number.isFinite(timeOverride)
        ? timeOverride
        : activeVideoEl && Number.isFinite(activeVideoEl.currentTime)
          ? activeVideoEl.currentTime
          : 0;

    safeSend('cineflow:live-caption', {
      text,
      source,
      currentTime,
      timestamp: now,
    });
  }

  function findBestVideo() {
    const videos = Array.from(document.querySelectorAll('video'));
    if (videos.length === 0) return null;

    let best = null;
    let bestScore = -1;

    for (const v of videos) {
      const rect = v.getBoundingClientRect();
      const area = Math.max(0, rect.width) * Math.max(0, rect.height);
      const isPlaying = !v.paused && !v.ended && v.readyState >= 2;
      const hasDuration = Number.isFinite(v.duration) && v.duration > 10;
      const isVisible = rect.width >= 160 && rect.height >= 90;

      let score = area;
      if (isPlaying) score += 2_000_000;
      if (hasDuration) score += 500_000;
      if (v.currentTime > 0) score += 200_000;
      if (!isVisible && !isPlaying) score -= 1_000_000;

      if (score > bestScore) {
        bestScore = score;
        best = v;
      }
    }

    return best;
  }

  function findBestVideoIframe() {
    const iframes = Array.from(document.querySelectorAll('iframe'));
    let best = null;
    let bestScore = 0;

    for (const f of iframes) {
      const rect = f.getBoundingClientRect();
      if (rect.width < 320 || rect.height < 180) continue;
      const src = (f.getAttribute('src') || '').toLowerCase();
      // Skip obvious ad iframes
      if (/doubleclick|googlesyndication|adservice|amazon-adsystem|facebook\.com\/plugins|disqus|comment/i.test(src)) {
        continue;
      }
      const area = rect.width * rect.height;
      const aspect = rect.width / Math.max(1, rect.height);
      let score = area;
      if (aspect >= 1.25 && aspect <= 2.4) score += 400_000;
      if (/embed|player|stream|video|movie|watch|m3u8|hls|youtube|vimeo|dailymotion|ok\.ru|vid|hydrax|abyss|dood|filemoon|streamtape/i.test(src)) {
        score += 1_500_000;
      }
      if (f.hasAttribute('allowfullscreen') || (f.getAttribute('allow') || '').includes('fullscreen')) {
        score += 800_000;
      }
      if (score > bestScore) {
        bestScore = score;
        best = f;
      }
    }

    return best;
  }

  function hookTextTracks(video) {
    if (!video || !video.textTracks) return;

    const attachTrack = (track) => {
      if (!track || hookedTracks.has(track)) return;
      hookedTracks.add(track);

      // Keep track readable without breaking site display
      try {
        if (track.mode === 'disabled') {
          track.mode = 'hidden';
        }
      } catch {
        // ignore
      }

      const onCueChange = () => {
        try {
          const cues = track.activeCues;
          if (!cues || cues.length === 0) return;
          const texts = [];
          for (let i = 0; i < cues.length; i++) {
            const c = cues[i];
            if (c && typeof c.text === 'string' && c.text.trim()) {
              texts.push(c.text.replace(/<[^>]+>/g, '').trim());
            }
          }
          if (texts.length > 0) {
            emitCaption(texts.join('\n'), `track:${track.language || track.label || 'sub'}`, video.currentTime);
          }
        } catch {
          // ignore
        }
      };

      track.addEventListener('cuechange', onCueChange);
    };

    for (let i = 0; i < video.textTracks.length; i++) {
      attachTrack(video.textTracks[i]);
    }

    if (!hookedVideos.has(video)) {
      hookedVideos.add(video);
      try {
        video.textTracks.addEventListener('addtrack', (ev) => {
          if (ev && ev.track) attachTrack(ev.track);
        });
      } catch {
        // ignore
      }
      video.addEventListener('play', () => reportVideoState(true));
      video.addEventListener('pause', () => reportVideoState(true));
      video.addEventListener('loadedmetadata', () => reportVideoState(true));
    }
  }

  function scanDomCaptions() {
    for (const sel of CAPTION_SELECTORS) {
      let nodes;
      try {
        nodes = document.querySelectorAll(sel);
      } catch {
        continue;
      }
      if (!nodes || nodes.length === 0) continue;

      const parts = [];
      for (const node of nodes) {
        const style = window.getComputedStyle(node);
        if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
          continue;
        }
        const txt = (node.innerText || node.textContent || '').trim();
        if (txt) parts.push(txt);
      }
      if (parts.length > 0) {
        // Deduplicate nested spans
        const unique = Array.from(new Set(parts));
        const combined = unique.join(' ').trim();
        if (combined) {
          emitCaption(combined, 'dom-caption');
          return;
        }
      }
    }
  }

  function findFocusContainer() {
    const video = findBestVideo();
    if (video) {
      for (const sel of PLAYER_WRAPPER_SELECTORS) {
        const match = video.closest(sel);
        if (match && match !== document.body && match !== document.documentElement) {
          return match;
        }
      }
      // Walk up at most 3 levels to include native overlay controls if size is close to video
      const vRect = video.getBoundingClientRect();
      let candidate = video;
      let parent = video.parentElement;
      for (let depth = 0; depth < 3 && parent && parent !== document.body; depth++) {
        const pRect = parent.getBoundingClientRect();
        if (
          pRect.width > 0 &&
          pRect.height > 0 &&
          pRect.width <= Math.max(vRect.width * 1.25, vRect.width + 120) &&
          pRect.height <= Math.max(vRect.height * 1.35, vRect.height + 120)
        ) {
          candidate = parent;
          parent = parent.parentElement;
        } else {
          break;
        }
      }
      return candidate;
    }

    const iframe = findBestVideoIframe();
    if (iframe) return iframe;
    return null;
  }

  function removeCinemaFocus() {
    cinemaFocusEnabled = false;
    const styleTag = document.getElementById(FOCUS_STYLE_ID);
    if (styleTag) styleTag.remove();

    if (focusedTargetEl) {
      focusedTargetEl.removeAttribute(FOCUS_ATTR);
      focusedTargetEl = null;
    }

    document.querySelectorAll(`[${ANCESTOR_ATTR}]`).forEach((el) => {
      el.removeAttribute(ANCESTOR_ATTR);
    });

    for (const [el, prevDisplay] of savedInlineStyles.entries()) {
      try {
        el.style.display = prevDisplay;
      } catch {
        // ignore
      }
    }
    savedInlineStyles.clear();
    hiddenSiblings = [];
    safeSend('cineflow:cinema-focus-changed', { enabled: false });
  }

  function applyCinemaFocus() {
    const target = findFocusContainer();
    if (!target) {
      safeSend('cineflow:cinema-focus-changed', {
        enabled: false,
        reason: 'Chưa phát hiện khung phát video trên trang này. Hãy bấm vào một bộ phim trước.',
      });
      return false;
    }

    removeCinemaFocus();
    cinemaFocusEnabled = true;
    focusedTargetEl = target;
    target.setAttribute(FOCUS_ATTR, 'true');

    // Mark ancestors so we don't hide them and break fixed positioning/stacking contexts
    let curr = target.parentElement;
    while (curr && curr !== document.documentElement) {
      curr.setAttribute(ANCESTOR_ATTR, 'true');
      curr = curr.parentElement;
    }

    const style = document.createElement('style');
    style.id = FOCUS_STYLE_ID;
    style.textContent = `
      html, body {
        overflow: hidden !important;
        background: #000 !important;
        margin: 0 !important;
        padding: 0 !important;
      }
      [${ANCESTOR_ATTR}="true"] {
        transform: none !important;
        filter: none !important;
        perspective: none !important;
        contain: none !important;
        overflow: visible !important;
        z-index: auto !important;
      }
      [${FOCUS_ATTR}="true"] {
        position: fixed !important;
        inset: 0 !important;
        top: 0 !important;
        left: 0 !important;
        right: 0 !important;
        bottom: 0 !important;
        width: 100vw !important;
        height: 100vh !important;
        max-width: 100vw !important;
        max-height: 100vh !important;
        margin: 0 !important;
        padding: 0 !important;
        z-index: 2147483647 !important;
        background: #000 !important;
      }
      [${FOCUS_ATTR}="true"] video {
        width: 100% !important;
        height: 100% !important;
        max-width: 100vw !important;
        max-height: 100vh !important;
        object-fit: contain !important;
      }
    `;
    (document.head || document.documentElement).appendChild(style);

    safeSend('cineflow:cinema-focus-changed', { enabled: true });
    return true;
  }

  function removeHardsubMask() {
    hardsubMaskEnabled = false;
    const existing = document.getElementById(MASK_OVERLAY_ID);
    if (existing) existing.remove();
    safeSend('cineflow:hardsub-mask-changed', { enabled: false });
  }

  function applyHardsubMask() {
    removeHardsubMask();
    const target = findFocusContainer();
    if (!target) {
      safeSend('cineflow:hardsub-mask-changed', { enabled: false });
      return;
    }

    hardsubMaskEnabled = true;
    const mask = document.createElement('div');
    mask.id = MASK_OVERLAY_ID;
    mask.style.cssText =
      'position:fixed;pointer-events:none;z-index:2147483646;backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);background:linear-gradient(to top, rgba(6,8,15,0.92), rgba(6,8,15,0.72) 65%, rgba(6,8,15,0));border-radius:8px;transition:opacity 0.25s ease;';

    const syncMaskRect = () => {
      if (!hardsubMaskEnabled) return;
      const el = findFocusContainer();
      if (!el) return;
      const r = el.getBoundingClientRect();
      if (r.width < 120 || r.height < 90) {
        mask.style.opacity = '0';
        return;
      }
      // Cover the bottom subtitle strip (leaving bottom 6% clear for player scrub bar/controls!)
      const maskHeight = Math.max(36, Math.round(r.height * 0.14));
      const bottomOffset = Math.round(r.height * 0.065);
      mask.style.opacity = '1';
      mask.style.left = `${Math.round(r.left + r.width * 0.08)}px`;
      mask.style.width = `${Math.round(r.width * 0.84)}px`;
      mask.style.top = `${Math.round(r.bottom - bottomOffset - maskHeight)}px`;
      mask.style.height = `${maskHeight}px`;
    };

    (document.body || document.documentElement).appendChild(mask);
    syncMaskRect();

    const timer = window.setInterval(() => {
      if (!hardsubMaskEnabled || !document.getElementById(MASK_OVERLAY_ID)) {
        window.clearInterval(timer);
        return;
      }
      syncMaskRect();
    }, 600);

    safeSend('cineflow:hardsub-mask-changed', { enabled: true });
  }

  function reportVideoState(force = false) {
    const now = Date.now();
    if (!force && now - lastVideoReportAt < 850) return;
    lastVideoReportAt = now;

    const video = findBestVideo();
    activeVideoEl = video;
    if (video) {
      hookTextTracks(video);
    }

    const videoIframe = !video ? findBestVideoIframe() : null;
    const isPlaying = Boolean(video && !video.paused && !video.ended && video.readyState >= 2);
    const curSec = video && Number.isFinite(video.currentTime) ? Math.floor(video.currentTime) : 0;

    // Skip redundant IPC messages when playback state & integer second haven't changed (saves React re-renders!)
    if (!force && curSec === lastReportedSec && isPlaying === lastReportedPlaying) {
      return;
    }
    lastReportedSec = curSec;
    lastReportedPlaying = isPlaying;

    const hasSignificantVideo = Boolean(
      (video &&
        (isPlaying ||
          (Number.isFinite(video.duration) && video.duration > 15) ||
          video.getBoundingClientRect().width >= 300)) ||
        videoIframe
    );

    const trackCount = video && video.textTracks ? video.textTracks.length : 0;

    safeSend('cineflow:video-state', {
      hasVideo: hasSignificantVideo,
      hasDirectVideo: Boolean(video),
      hasVideoIframe: Boolean(videoIframe),
      isPlaying,
      currentTime: video && Number.isFinite(video.currentTime) ? video.currentTime : 0,
      duration: video && Number.isFinite(video.duration) ? video.duration : 0,
      title: document.title || '',
      url: window.location.href,
      trackCount,
      cinemaFocusEnabled,
      hardsubMaskEnabled,
    });
  }

  // Listen to host commands from CineFlow UI
  ipcRenderer.on('cineflow:toggle-cinema-focus', (_ev, desired) => {
    const shouldEnable = typeof desired === 'boolean' ? desired : !cinemaFocusEnabled;
    if (shouldEnable) {
      applyCinemaFocus();
    } else {
      removeCinemaFocus();
    }
  });

  ipcRenderer.on('cineflow:toggle-hardsub-mask', (_ev, desired) => {
    const shouldEnable = typeof desired === 'boolean' ? desired : !hardsubMaskEnabled;
    if (shouldEnable) {
      applyHardsubMask();
    } else {
      removeHardsubMask();
    }
  });

  ipcRenderer.on('cineflow:seek-video', (_ev, timeSec) => {
    const v = activeVideoEl || findBestVideo();
    if (v && typeof timeSec === 'number' && Number.isFinite(timeSec)) {
      v.currentTime = Math.max(0, timeSec);
    }
  });

  ipcRenderer.on('cineflow:toggle-play', () => {
    const v = activeVideoEl || findBestVideo();
    if (!v) return;
    if (v.paused) {
      v.play().catch(() => {});
    } else {
      v.pause();
    }
  });

  ipcRenderer.on('cineflow:enable-native-captions', () => {
    // Try clicking YouTube CC button or enabling hidden HTML5 text tracks
    const ytCcBtn = document.querySelector('.ytp-subtitles-button');
    if (ytCcBtn && ytCcBtn.getAttribute('aria-pressed') === 'false') {
      ytCcBtn.click();
    }
    const v = activeVideoEl || findBestVideo();
    if (v && v.textTracks && v.textTracks.length > 0) {
      for (let i = 0; i < v.textTracks.length; i++) {
        const t = v.textTracks[i];
        if (t.mode === 'disabled') {
          t.mode = 'hidden';
          break;
        }
      }
      hookTextTracks(v);
    }
  });

  // Allow user to highlight/select any phrase on the movie site to translate instantly
  document.addEventListener('mouseup', () => {
    const sel = window.getSelection ? window.getSelection().toString().trim() : '';
    if (sel && sel.length >= 2 && sel.length <= 400) {
      safeSend('cineflow:text-selected', { text: sel });
    }
  });

  // Periodic polling + MutationObserver for captions & video state
  function startObservers() {
    let captionScanTimer = null;
    const scheduleCaptionScan = () => {
      if (captionScanTimer) return;
      captionScanTimer = window.setTimeout(() => {
        captionScanTimer = null;
        scanDomCaptions();
      }, 120);
    };

    const observer = new MutationObserver(() => {
      scheduleCaptionScan();
    });

    const root = document.body || document.documentElement;
    if (root) {
      observer.observe(root, {
        childList: true,
        subtree: true,
        characterData: true,
      });
    }

    window.setInterval(() => {
      reportVideoState(false);
      scanDomCaptions();
    }, 500);

    reportVideoState(true);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startObservers, { once: true });
  } else {
    startObservers();
  }
})();
